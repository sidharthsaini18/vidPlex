import { api, ApiError } from "./api";
import {
  discoverInvidiousInstances,
  extractYouTubeId,
  fetchBackendInvidiousPayload,
  fetchFromInstances,
  InvidiousError,
  resetInvidiousHealth,
  toVideoInfo,
} from "./invidious";
import type { SourceAttempt, SourceTier, VideoInfo } from "./types";

export type { SourceTier };

/* -------------------------------------------------------------------------- */
/* Public contracts                                                            */
/* -------------------------------------------------------------------------- */

export interface ClientResolveResult {
  info: VideoInfo;
  via: SourceTier;
  /** Instance hostname that answered, for the browser tiers. */
  instance?: string;
  /** Every failed step, in the order they were tried. */
  attempts: SourceAttempt[];
}

export type ClientSourceFailure = "not_youtube" | "all_instances_failed" | "backend_failed";

export class ClientSourceError extends Error {
  code: string;
  status: number;
  reason: ClientSourceFailure;
  attempts: SourceAttempt[];

  constructor(
    message: string,
    reason: ClientSourceFailure,
    attempts: SourceAttempt[] = [],
    code = "client_source_failed",
    status = 0
  ) {
    super(message);
    this.name = "ClientSourceError";
    this.reason = reason;
    this.attempts = attempts;
    this.code = code;
    this.status = status;
  }
}

interface FetchInfoOptions {
  /** Checked between tiers. The in-flight request is not interrupted. */
  signal?: AbortSignal;
}

/* -------------------------------------------------------------------------- */
/* Configuration                                                               */
/* -------------------------------------------------------------------------- */

const ENV = (import.meta.env || {}) as Record<string, string | undefined>;

const ALL_TIERS: SourceTier[] = ["invidious", "backend_proxy", "backend"];

/**
 * Browser-first by default. `backend` (yt-dlp on our own IP) is deliberately
 * last: that is the tier that trips YouTube's datacenter bot checks.
 */
const DEFAULT_ORDER: SourceTier[] = ["invidious", "backend_proxy", "backend"];

function tierOrder(): SourceTier[] {
  const raw = (ENV.VITE_CLIENT_SOURCE_ORDER || "").trim();
  if (!raw) return DEFAULT_ORDER;
  const parsed = raw
    .split(",")
    .map((value) => value.trim())
    .filter((value): value is SourceTier => ALL_TIERS.includes(value as SourceTier));
  return parsed.length ? parsed : DEFAULT_ORDER;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 60;

/* -------------------------------------------------------------------------- */
/* Small helpers                                                               */
/* -------------------------------------------------------------------------- */

interface CacheEntry {
  at: number;
  result: ClientResolveResult;
}

const cache = new Map<string, CacheEntry>();

function remember(videoId: string, result: ClientResolveResult): void {
  cache.set(videoId, { at: Date.now(), result });
  if (cache.size <= CACHE_MAX) return;
  const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
  if (oldest) cache.delete(oldest[0]);
}

function hostOf(instance: string | undefined): string | undefined {
  if (!instance) return undefined;
  try {
    return new URL(instance).hostname;
  } catch {
    return instance;
  }
}

function describe(error: unknown): string {
  if (error instanceof InvidiousError) return error.message;
  if (error instanceof ApiError) return error.message;
  if (error instanceof ClientSourceError) return error.message;
  if (error instanceof Error && error.message) return error.message.slice(0, 160);
  return "Request failed";
}

function pushAttempt(
  attempts: SourceAttempt[],
  tier: SourceTier,
  error: unknown,
  startedAt: number
): void {
  attempts.push({
    tier,
    message: describe(error),
    ms: Date.now() - startedAt,
  });
}

function cancellation(): ClientSourceError {
  return new ClientSourceError("Analysis cancelled.", "all_instances_failed", [], "cancelled", 0);
}

/* -------------------------------------------------------------------------- */
/* Tiers                                                                       */
/* -------------------------------------------------------------------------- */

async function viaInvidious(
  videoId: string,
  url: string,
  attempts: SourceAttempt[]
): Promise<ClientResolveResult> {
  const info = await fetchFromInstances(videoId, url, {
    onAttempt: (attempt) =>
      attempts.push({
        tier: "invidious",
        instance: hostOf(attempt.instance),
        message: attempt.message,
        ms: attempt.ms,
      }),
  });
  info.via = "invidious";
  return {
    info,
    via: "invidious",
    instance: hostOf(info.sourceInstance),
    attempts,
  };
}

async function viaBackendProxy(
  videoId: string,
  url: string,
  attempts: SourceAttempt[]
): Promise<ClientResolveResult> {
  const payload = await fetchBackendInvidiousPayload(videoId);
  const info = toVideoInfo(payload, url);
  info.via = "backend_proxy";
  return { info, via: "backend_proxy", attempts };
}

async function viaBackend(url: string, attempts: SourceAttempt[]): Promise<ClientResolveResult> {
  const info = await api.info(url);
  info.source = info.source || "backend";
  info.via = "backend";
  return { info, via: "backend", attempts };
}

/* -------------------------------------------------------------------------- */
/* Public service                                                              */
/* -------------------------------------------------------------------------- */

export const clientYoutubeService = {
  /**
   * Resolve YouTube metadata with the user's own IP first.
   *
   * Order: public Invidious instance(s) → our instance proxy → yt-dlp on our
   * server. Non-YouTube links go straight to the backend because Invidious
   * only serves YouTube.
   */
  async fetchInfo(rawUrl: string, options: FetchInfoOptions = {}): Promise<ClientResolveResult> {
    const url = rawUrl.trim();
    const attempts: SourceAttempt[] = [];
    const videoId = extractYouTubeId(url);

    if (!videoId) {
      const startedAt = Date.now();
      try {
        return await viaBackend(url, attempts);
      } catch (error) {
        pushAttempt(attempts, "backend", error, startedAt);
        throw new ClientSourceError(describe(error), "backend_failed", attempts, "extract_failed", 422);
      }
    }

    const cached = cache.get(videoId);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
      return { ...cached.result, attempts: [] };
    }

    for (const tier of tierOrder()) {
      if (options.signal?.aborted) throw cancellation();

      const startedAt = Date.now();
      try {
        let result: ClientResolveResult;
        if (tier === "invidious") {
          result = await viaInvidious(videoId, url, attempts);
        } else if (tier === "backend_proxy") {
          result = await viaBackendProxy(videoId, url, attempts);
        } else {
          result = await viaBackend(url, attempts);
        }

        if (result.via !== "backend") remember(videoId, result);
        return result;
      } catch (error) {
        pushAttempt(attempts, tier, error, startedAt);
      }
    }

    throw new ClientSourceError(
      attempts.length
        ? `No source could read this video (${attempts.length} attempt${
            attempts.length === 1 ? "" : "s"
          } failed).`
        : "No source could read this video.",
      "all_instances_failed",
      attempts,
      "extract_failed",
      422
    );
  },

  /** Clear cached metadata and instance health, forcing a fresh probe. */
  resetHealth(): void {
    cache.clear();
    resetInvidiousHealth();
  },

  /** Warm the instance registry in the background. Best-effort, never throws. */
  prefetchHealth(): void {
    void discoverInvidiousInstances().catch(() => {
      /* discovery is optional */
    });
  },
};
