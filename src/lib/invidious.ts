import { formatDuration, qualityLabel } from "./format";
import type { AudioFormat, AudioTrack, VideoFormat, VideoInfo } from "./types";

/* -------------------------------------------------------------------------- */
/* Invidious payload types                                                     */
/* -------------------------------------------------------------------------- */

export interface InvidiousThumbnail {
  quality?: string;
  url: string;
  width?: number;
  height?: number;
}

/**
 * Shape shared by `formatStreams` and `adaptiveFormats`.
 *
 * Invidious versions differ slightly: some send `qualityLabel`, some only
 * `quality`, and older builds omit `fps`/`resolution` entirely. Everything
 * except `url` is therefore optional.
 */
export interface InvidiousStream {
  url: string;
  itag?: string;
  type?: string;
  quality?: string;
  qualityLabel?: string;
  bitrate?: string;
  fps?: number;
  container?: string;
  encoding?: string;
  audioQuality?: string;
  audioSampleRate?: number;
  audioChannels?: number;
  /** Multi-language audio track metadata. Multiple streams can share one track. */
  audioTrack?: {
    id: string;
    displayName: string;
    audioIsDefault: boolean;
  };
  resolution?: string;
  size?: string;
  clen?: string;
  init?: string;
  index?: string;
  isDash?: boolean;
  isHLS?: boolean;
  local?: boolean;
  projectionType?: string;
}

export interface InvidiousVideo {
  type?: string;
  title: string;
  videoId: string;
  videoThumbnails?: InvidiousThumbnail[];
  description?: string;
  published?: number;
  publishedText?: string;
  viewCount?: number;
  likeCount?: number;
  lengthSeconds?: number;
  author?: string;
  authorId?: string;
  authorUrl?: string;
  authorThumbnails?: InvidiousThumbnail[];
  liveNow?: boolean;
  isUpcoming?: boolean;
  hlsUrl?: string | null;
  dashUrl?: string | null;
  formatStreams?: InvidiousStream[];
  adaptiveFormats?: InvidiousStream[];
}

interface InvidiousApiError {
  error?: string;
  identifier?: string;
}

interface InstanceRegistryEntry {
  type?: string;
  uri?: string;
  api?: boolean | null;
  cors?: boolean | null;
  monitor?: { down?: boolean | null } | null;
}

/* -------------------------------------------------------------------------- */
/* Errors                                                                      */
/* -------------------------------------------------------------------------- */

export type InvidiousErrorCode =
  | "invalid_video_id"
  | "no_instances"
  | "all_failed"
  | "instance_failed"
  | "invalid_payload"
  | "no_streams";

export interface InvidiousAttempt {
  instance: string;
  message: string;
  status?: number;
}

export class InvidiousError extends Error {
  code: InvidiousErrorCode;
  attempts: InvidiousAttempt[];

  constructor(message: string, code: InvidiousErrorCode, attempts: InvidiousAttempt[] = []) {
    super(message);
    this.name = "InvidiousError";
    this.code = code;
    this.attempts = attempts;
  }
}

/* -------------------------------------------------------------------------- */
/* Instance configuration                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Public Invidious deployments are volatile: instances disappear, disable
 * their API, or put Cloudflare in front of it. This list is only a seed. The
 * service also discovers API-enabled instances from api.invidious.io and
 * remembers which hosts recently failed, so dead entries stop costing time
 * after one attempt.
 *
 * Probed 2026-12-13 from a datacenter IP against `GET /api/v1/videos/:id`:
 *
 *   yt.chocolatemoo53.com     200, `Access-Control-Allow-Origin: *`   ← usable
 *   inv.nadeko.net            403 "Endpoint disabled", no CORS
 *   invidious.nerdvpn.de      403 "access_denied", no CORS
 *   invidious.tiekoetter.com  403, no CORS
 *   vid.priv.au               DNS NXDOMAIN
 *
 * Only the first host is seeded. If it dies, discovery (and the backend tiers)
 * take over. Re-run `npm run probe:instances` to refresh this list.
 *
 * Override at build time with:
 *   VITE_INVIDIOUS_INSTANCES=https://one.example,https://two.example
 */
const DEFAULT_INSTANCES = ["https://yt.chocolatemoo53.com"];

const ENV = (import.meta.env || {}) as Record<string, string | undefined>;
const API_BASE = (ENV.VITE_API_BASE || "").replace(/\/$/, "");
const PROXY_BASE =
  (ENV.VITE_INVIDIOUS_PROXY || "").replace(/\/$/, "") || `${API_BASE}/api/invidious/videos`;

const FIELDS = [
  "type",
  "title",
  "videoId",
  "videoThumbnails",
  "description",
  "published",
  "publishedText",
  "viewCount",
  "likeCount",
  "lengthSeconds",
  "author",
  "authorId",
  "authorUrl",
  "authorThumbnails",
  "liveNow",
  "isUpcoming",
  "hlsUrl",
  "dashUrl",
  "formatStreams",
  "adaptiveFormats",
].join(",");

const REQUEST_TIMEOUT_MS = 6_500;
const PROXY_TIMEOUT_MS = 15_000;
const TOTAL_BUDGET_MS = 24_000;
const HEALTH_TTL_MS = 10 * 60 * 1000;
const DISCOVERY_TTL_MS = 6 * 60 * 60 * 1000;
const HEALTH_KEY = "vidplex:invidious:health:v1";
const DISCOVERY_KEY = "vidplex:invidious:instances:v1";
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/* -------------------------------------------------------------------------- */
/* Small storage / URL helpers                                                 */
/* -------------------------------------------------------------------------- */

function safeStorageGet(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    /* privacy mode / quota exceeded */
  }
}

function normalizeInstance(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function uniqueInstances(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const instance = normalizeInstance(value);
    if (!instance || !isHttpUrl(instance)) continue;
    const key = instance.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(instance);
  }
  return result;
}

function instanceHost(instance: string): string {
  try {
    return new URL(instance).hostname;
  } catch {
    return instance;
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message.slice(0, 160);
  return "Request failed";
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
  init: RequestInit = {},
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort();
  externalSignal?.addEventListener("abort", abort);
  try {
    return await fetch(url, {
      ...init,
      cache: "no-store",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(init.headers || {}),
      },
    });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", abort);
  }
}

/* -------------------------------------------------------------------------- */
/* Instance health + discovery                                                 */
/* -------------------------------------------------------------------------- */

type HealthMap = Record<string, number>;

function readHealth(): HealthMap {
  const raw = safeStorageGet(HEALTH_KEY);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const now = Date.now();
    const result: HealthMap = {};
    for (const [host, timestamp] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof timestamp === "number" && now - timestamp < HEALTH_TTL_MS) {
        result[host] = timestamp;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeHealth(health: HealthMap): void {
  safeStorageSet(HEALTH_KEY, JSON.stringify(health));
}

function markInstanceFailed(instance: string): void {
  const health = readHealth();
  health[instanceHost(instance)] = Date.now();
  writeHealth(health);
}

function markInstanceHealthy(instance: string): void {
  const health = readHealth();
  const host = instanceHost(instance);
  if (host in health) {
    delete health[host];
    writeHealth(health);
  }
}

function orderInstances(instances: string[]): string[] {
  const health = readHealth();
  return [...instances].sort((a, b) => {
    const aFailed = instanceHost(a) in health;
    const bFailed = instanceHost(b) in health;
    if (aFailed === bFailed) return 0;
    return aFailed ? 1 : -1;
  });
}

function readDiscoveryCache(): string[] | null {
  const raw = safeStorageGet(DISCOVERY_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { at?: number; instances?: unknown };
    if (!parsed || typeof parsed.at !== "number" || Date.now() - parsed.at > DISCOVERY_TTL_MS) {
      return null;
    }
    if (!Array.isArray(parsed.instances)) return null;
    return uniqueInstances(parsed.instances.filter((item): item is string => typeof item === "string"));
  } catch {
    return null;
  }
}

let discoveryPromise: Promise<string[]> | null = null;

/**
 * Pull the live instance registry. Only instances that explicitly advertise
 * both `api` and `cors` are useful for a browser-side request.
 */
export async function discoverInvidiousInstances(): Promise<string[]> {
  if (discoveryPromise) return discoveryPromise;

  const cached = readDiscoveryCache();
  if (cached) return cached;

  const promise = (async () => {
    try {
      const response = await fetchWithTimeout(
        "https://api.invidious.io/instances.json?sort_by=type,users",
        5_000
      );
      if (!response.ok) return [];
      const payload: unknown = await response.json();
      if (!Array.isArray(payload)) return [];

      const instances: string[] = [];
      for (const row of payload) {
        if (!Array.isArray(row) || row.length < 2) continue;
        const [host, meta] = row as [unknown, InstanceRegistryEntry];
        if (typeof host !== "string" || !meta || typeof meta !== "object") continue;
        if (meta.type !== "https") continue;
        if (meta.api !== true || meta.cors !== true) continue;
        if (meta.monitor?.down === true) continue;
        const uri = typeof meta.uri === "string" ? meta.uri : `https://${host}`;
        if (isHttpUrl(uri)) instances.push(uri);
      }

      const unique = uniqueInstances(instances);
      if (unique.length) {
        safeStorageSet(DISCOVERY_KEY, JSON.stringify({ at: Date.now(), instances: unique }));
      }
      return unique;
    } catch {
      return [];
    }
  })();

  discoveryPromise = promise;
  void promise.finally(() => {
    if (discoveryPromise === promise) discoveryPromise = null;
  });
  return promise;
}

/* -------------------------------------------------------------------------- */
/* YouTube URL helpers                                                         */
/* -------------------------------------------------------------------------- */

const YOUTUBE_HOSTS = [
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
];

export function isYouTubeUrl(raw: string): boolean {
  try {
    const url = new URL(raw.trim());
    const host = url.hostname.toLowerCase();
    return YOUTUBE_HOSTS.some((allowed) => host === allowed);
  } catch {
    return false;
  }
}

export function extractYouTubeId(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.some((allowed) => host === allowed)) return null;

  if (host === "youtu.be" || host === "www.youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0] || "";
    return YOUTUBE_ID_RE.test(id) ? id : null;
  }

  const queryId = url.searchParams.get("v");
  if (queryId && YOUTUBE_ID_RE.test(queryId)) return queryId;

  const parts = url.pathname.split("/").filter(Boolean);
  const marker = parts.findIndex((part) => ["shorts", "embed", "live", "v"].includes(part));
  if (marker >= 0) {
    const id = parts[marker + 1] || "";
    if (YOUTUBE_ID_RE.test(id)) return id;
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/* Fetching + normalization                                                    */
/* -------------------------------------------------------------------------- */

function isInvidiousVideo(value: unknown): value is InvidiousVideo {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<InvidiousVideo> & InvidiousApiError;
  if (typeof candidate.error === "string") return false;
  if (typeof candidate.videoId !== "string" || !candidate.videoId) return false;
  if (typeof candidate.title !== "string" || !candidate.title) return false;
  return Array.isArray(candidate.adaptiveFormats) || Array.isArray(candidate.formatStreams);
}

interface InstanceFetchOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

async function fetchFromInstance(
  instance: string,
  videoId: string,
  options: InstanceFetchOptions = {}
): Promise<InvidiousVideo> {
  const endpoint = `${instance}/api/v1/videos/${encodeURIComponent(videoId)}?fields=${FIELDS}&local=true`;
  const response = await fetchWithTimeout(
    endpoint,
    options.timeoutMs ?? REQUEST_TIMEOUT_MS,
    {},
    options.signal
  );
  if (!response.ok) {
    let detail = "";
    try {
      const payload = (await response.json()) as InvidiousApiError;
      detail = typeof payload?.error === "string" ? payload.error : "";
    } catch {
      /* non-JSON error page */
    }
    throw new InvidiousError(
      `HTTP ${response.status}${detail ? ` — ${detail.slice(0, 120)}` : ""}`,
      "instance_failed",
      [{ instance, message: `HTTP ${response.status}`, status: response.status }]
    );
  }

  const payload: unknown = await response.json();
  if (!isInvidiousVideo(payload)) {
    throw new InvidiousError("The instance returned an invalid video payload.", "invalid_payload", [
      { instance, message: "Invalid payload" },
    ]);
  }
  return payload;
}

/**
 * Ask our own server to reach an instance. Used as the second tier: it costs a
 * cheap HTTP hop (no yt-dlp) and still avoids the YouTube bot check that the
 * datacenter IP trips up.
 */
export async function fetchBackendInvidiousPayload(videoId: string): Promise<InvidiousVideo> {
  const endpoint = `${PROXY_BASE}/${encodeURIComponent(videoId)}`;
  const response = await fetchWithTimeout(endpoint, PROXY_TIMEOUT_MS);
  if (!response.ok) {
    throw new InvidiousError(`The backup proxy returned HTTP ${response.status}.`, "instance_failed", [
      { instance: "backend-proxy", message: `HTTP ${response.status}`, status: response.status },
    ]);
  }
  const payload: unknown = await response.json();
  if (!isInvidiousVideo(payload)) {
    throw new InvidiousError("The backup proxy returned an invalid payload.", "invalid_payload", [
      { instance: "backend-proxy", message: "Invalid payload" },
    ]);
  }
  return payload;
}

function numberValue(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function streamHeight(stream: InvidiousStream): number {
  const label = stream.qualityLabel || stream.quality || "";
  const match = label.match(/(\d{3,4})\s*p/i);
  if (match) return Number(match[1]);

  if (stream.resolution) {
    const height = Number(stream.resolution.split("x").at(-1));
    if (Number.isFinite(height) && height > 0) return height;
  }

  const size = stream.size || "";
  const sizeMatch = size.match(/\d+\s*x\s*(\d+)/i);
  if (sizeMatch) return Number(sizeMatch[1]);
  return 0;
}

function codecOf(stream: InvidiousStream): string | null {
  if (stream.encoding) return stream.encoding;
  const match = stream.type?.match(/codecs="([^"]+)"/i);
  return match?.[1] || null;
}

function isMp4Video(stream: InvidiousStream): boolean {
  return Boolean(stream.url) && /^video\/mp4/i.test(stream.type || "");
}

function isMuxedVideo(stream: InvidiousStream): boolean {
  return Boolean(stream.url) && /^video\//i.test(stream.type || "");
}

function isAudio(stream: InvidiousStream): boolean {
  return Boolean(stream.url) && /^audio\//i.test(stream.type || "");
}

function bitrateOf(stream: InvidiousStream | null | undefined): number {
  return numberValue(stream?.bitrate);
}

function bestVideoAt(streams: InvidiousStream[], height: number): InvidiousStream | null {
  const candidates = streams.filter((stream) => streamHeight(stream) === height);
  if (!candidates.length) return null;
  const score = (stream: InvidiousStream) => {
    const encoding = String(stream.encoding || stream.type || "").toLowerCase();
    let value = bitrateOf(stream) / 1000;
    if (encoding.includes("avc1") || encoding.includes("h264")) value += 5_000;
    if (encoding.includes("av01")) value += 2_000;
    if (encoding.includes("vp9")) value += 1_000;
    return value;
  };
  return [...candidates].sort((a, b) => score(b) - score(a))[0] || null;
}

const DEFAULT_AUDIO_TRACK_KEY = "__default__";

/**
 * Pull a BCP-47-ish language code out of a track id such as `en`, `en-US`,
 * `pt-BR`, `en-orig`, or `name:english`. Returns null when it can't tell.
 */
export function languageCodeFromTrack(value: string | undefined | null): string | null {
  if (!value) return null;
  const raw = value
    .trim()
    .replace(/^name:/i, "")
    .replace(/[-_](orig|original|dub|dubbed|default|main)(?:[-_.].*)?$/i, "");
  const match = raw.match(
    /^([A-Za-z]{2,3})(?:[-_]([A-Za-z]{2}|[A-Za-z]{4}|\d{3})(?![A-Za-z]))?/
  );
  if (!match) return null;
  return match[2] ? `${match[1]}-${match[2]}` : match[1];
}

const LANGUAGE_NAMES: Record<string, string> = {
  ar: "Arabic",
  de: "German",
  en: "English",
  es: "Spanish",
  fr: "French",
  hi: "Hindi",
  id: "Indonesian",
  it: "Italian",
  ja: "Japanese",
  ko: "Korean",
  pt: "Portuguese",
  ru: "Russian",
  tr: "Turkish",
  vi: "Vietnamese",
  zh: "Chinese",
};

/** Human-readable language name for a code, e.g. `de-DE` → "German (Germany)". */
export function audioLanguageDisplayName(code: string): string {
  const raw = code.trim();
  if (!raw) return "";
  try {
    const display = new Intl.DisplayNames(["en"], { type: "language" }).of(raw);
    if (display) return display;
  } catch {
    /* fall through to the built-in table */
  }
  const base = raw.split(/[-_]/)[0].toLowerCase();
  return LANGUAGE_NAMES[base] || raw.toUpperCase();
}

interface AudioTrackMeta {
  id: string;
  displayName: string;
  audioIsDefault: boolean;
  language: string | null;
  /** True when the payload carried real `audioTrack` metadata. */
  explicit: boolean;
}

interface XtagsAudioInfo {
  language: string | null;
  original: boolean;
}

/**
 * Some Invidious builds omit `audioTrack` from adaptiveFormats but still keep
 * YouTube's `xtags` hint in the stream URL:
 *   ?...&xtags=acont%3Doriginal%3Alang%3Den-US
 *   ?...&xtags=acont%3Ddubbed-auto%3Alang%3Dde-DE
 * Parsing this is the difference between a single merged "Default" track and
 * a working language picker on multi-language videos.
 */
function parseXtagsAudioInfo(url: string | undefined): XtagsAudioInfo | null {
  if (!url) return null;
  try {
    const xtags = new URL(url).searchParams.get("xtags");
    if (!xtags) return null;
    let language: string | null = null;
    let acont: string | null = null;
    for (const part of xtags.split(":")) {
      const separator = part.indexOf("=");
      if (separator <= 0) continue;
      const key = part.slice(0, separator).trim().toLowerCase();
      const value = part.slice(separator + 1).trim();
      if (!value) continue;
      if (key === "lang") language = value;
      if (key === "acont") acont = value.toLowerCase();
    }
    if (!language && !acont) return null;
    return { language, original: acont === "original" };
  } catch {
    return null;
  }
}

function resolveAudioTrackMeta(stream: InvidiousStream): AudioTrackMeta | null {
  const meta = stream.audioTrack;
  if (meta && (meta.id?.trim() || meta.displayName?.trim())) {
    const id =
      meta.id?.trim() || `name:${(meta.displayName || "").trim().toLowerCase()}`;
    const language = languageCodeFromTrack(id) || languageCodeFromTrack(meta.displayName);
    return {
      id,
      displayName:
        meta.displayName?.trim() || audioLanguageDisplayName(language || id) || id,
      audioIsDefault: Boolean(meta.audioIsDefault),
      language,
      explicit: true,
    };
  }

  const fromUrl = parseXtagsAudioInfo(stream.url);
  if (fromUrl?.language) {
    const language = fromUrl.language;
    const name = audioLanguageDisplayName(language) || language;
    return {
      id: language,
      displayName: fromUrl.original ? `${name} (Original)` : name,
      audioIsDefault: fromUrl.original,
      language: languageCodeFromTrack(language) || language,
      explicit: false,
    };
  }
  return null;
}

function audioTrackKey(stream: InvidiousStream): string {
  return resolveAudioTrackMeta(stream)?.id || DEFAULT_AUDIO_TRACK_KEY;
}

function bestAudioIn(streams: InvidiousStream[], preferAac: boolean): InvidiousStream | null {
  if (!streams.length) return null;
  const aac = streams.filter((stream) => /^audio\/mp4/i.test(stream.type || ""));
  const pool = preferAac && aac.length ? aac : streams;
  return [...pool].sort((a, b) => bitrateOf(b) - bitrateOf(a))[0] || null;
}

function defaultTrackOf(tracks: AudioTrack[]): AudioTrack | null {
  if (!tracks.length) return null;
  return (
    tracks.find((track) => track.audioIsDefault) ||
    tracks.find(
      (track) => /original/i.test(track.displayName) || /-orig(?:$|[-_.])/i.test(track.id)
    ) ||
    tracks[0] ||
    null
  );
}

/** Build the deduplicated track list (one entry per audio track/language). */
function buildAudioTracks(streams: InvidiousStream[]): AudioTrack[] {
  interface Group {
    id: string;
    displayName: string;
    audioIsDefault: boolean;
    language: string | null;
    explicit: boolean;
    streams: InvidiousStream[];
  }
  const groups = new Map<string, Group>();

  for (const stream of streams) {
    if (!isAudio(stream)) continue;
    const resolved = resolveAudioTrackMeta(stream);
    const key = resolved?.id || DEFAULT_AUDIO_TRACK_KEY;
    const existing = groups.get(key);
    if (existing) {
      if (resolved?.audioIsDefault) existing.audioIsDefault = true;
      if (resolved?.explicit && !existing.explicit) {
        existing.displayName = resolved.displayName;
        existing.language = resolved.language;
        existing.explicit = true;
      }
      existing.streams.push(stream);
      continue;
    }
    groups.set(key, {
      id: key,
      displayName:
        resolved?.displayName || (key === DEFAULT_AUDIO_TRACK_KEY ? "Default" : key),
      audioIsDefault: resolved?.audioIsDefault ?? key === DEFAULT_AUDIO_TRACK_KEY,
      language:
        resolved?.language ||
        languageCodeFromTrack(key) ||
        languageCodeFromTrack(resolved?.displayName),
      explicit: resolved?.explicit || false,
      streams: [stream],
    });
  }

  return [...groups.values()].map((group) => {
    const aac = bestAudioIn(group.streams, true);
    const any = bestAudioIn(group.streams, false);
    const chosen = aac || any;
    return {
      id: group.id,
      displayName: group.displayName,
      audioIsDefault: group.audioIsDefault,
      language: group.language,
      url: chosen?.url || null,
      fallbackUrl: any?.url || null,
      bitrate: bitrateOf(chosen) || null,
      filesize: numberValue(chosen?.clen) || null,
    };
  });
}

/**
 * Point every adaptive video format and audio-only option at one audio track.
 * The raw track list carries every track's URL, so switching languages never
 * needs a network round-trip or re-analysis.
 */
export function applyAudioTrack(info: VideoInfo, trackId?: string | null): VideoInfo {
  const tracks = Array.isArray(info.audioTracks) ? info.audioTracks : [];
  if (!tracks.length) return info;

  const selected =
    tracks.find((track) => track.id === trackId) || defaultTrackOf(tracks) || tracks[0];
  if (!selected) return info;

  const audioUrl = selected.url || selected.fallbackUrl || null;
  const m4aUrl = selected.url || selected.fallbackUrl || null;
  const mp3Url = selected.fallbackUrl || selected.url || null;

  return {
    ...info,
    selectedAudioTrackId: selected.id,
    formats: info.formats.map((format) =>
      format.requiresMerge && audioUrl
        ? { ...format, audioStreamUrl: audioUrl, audioTrackId: selected.id }
        : format
    ),
    audioFormats: info.audioFormats.map((format) => {
      const url = format.format === "m4a" ? m4aUrl : mp3Url;
      return url ? { ...format, url, audioTrackId: selected.id } : format;
    }),
  };
}

/** Default track id for the selector, preferring `audioIsDefault`, then original. */
export function defaultAudioTrackId(info: VideoInfo | null | undefined): string | null {
  if (!info) return null;
  const tracks = Array.isArray(info.audioTracks) ? info.audioTracks : [];
  return defaultTrackOf(tracks)?.id || info.selectedAudioTrackId || null;
}

function isExpiredStream(stream: InvidiousStream): boolean {
  try {
    const expire = Number(new URL(stream.url).searchParams.get("expire"));
    if (!Number.isFinite(expire) || expire <= 0) return false;
    // Reject URLs that expire within the next minute. Invidious instances can
    // serve cached payloads with already-dead googlevideo signatures.
    return expire * 1000 < Date.now() + 60_000;
  } catch {
    return true;
  }
}

function thumbnailFor(payload: InvidiousVideo): string {
  const thumbnails = Array.isArray(payload.videoThumbnails) ? payload.videoThumbnails : [];
  const best = [...thumbnails]
    .filter((thumbnail) => typeof thumbnail?.url === "string" && thumbnail.url)
    .sort((a, b) => numberValue(b.width) - numberValue(a.width))[0];
  if (best?.url) return best.url;
  return payload.videoId
    ? `https://i.ytimg.com/vi/${encodeURIComponent(payload.videoId)}/maxresdefault.jpg`
    : "";
}

function uploadDateOf(payload: InvidiousVideo): string | null {
  if (typeof payload.published === "number" && payload.published > 0) {
    return new Date(payload.published * 1000).toISOString().slice(0, 10);
  }
  return null;
}

function absoluteChannelUrl(instance: string | undefined, value: string | undefined): string | null {
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (!instance) return value;
  return `${instance}${value.startsWith("/") ? "" : "/"}${value}`;
}

/**
 * Convert an Invidious payload into the exact `VideoInfo` shape used by the
 * VidPlex UI and the existing `/api/download` contract.
 *
 * We only surface MP4 video streams because the backend merges them with AAC
 * audio into an MP4. WebM/VP9-only renditions are deliberately skipped so the
 * browser never receives a file it cannot play.
 */
export function toVideoInfo(
  payload: InvidiousVideo,
  originalUrl: string,
  instance?: string
): VideoInfo {
  const adaptive = (Array.isArray(payload.adaptiveFormats) ? payload.adaptiveFormats : []).filter(
    (stream) => !isExpiredStream(stream)
  );
  const muxed = (Array.isArray(payload.formatStreams) ? payload.formatStreams : []).filter(
    (stream) => !isExpiredStream(stream)
  );
  const audio = adaptive.filter(isAudio);
  const progressive = muxed.filter(isMuxedVideo);
  const mp4Video = adaptive.filter(isMp4Video);

  // Group streams by audioTrack.id and pick exactly one track for every
  // format/audio option so a multi-language video never mixes tracks.
  const audioTracks = buildAudioTracks(audio);
  const selectedTrack = defaultTrackOf(audioTracks);
  const selectedAudioStreams = selectedTrack
    ? audio.filter((stream) => audioTrackKey(stream) === selectedTrack.id)
    : audio;
  const aacAudio = bestAudioIn(selectedAudioStreams, true);
  const anyAudio = bestAudioIn(selectedAudioStreams, false);
  const mergeAudio = aacAudio || anyAudio;

  const heights = [
    ...new Set(
      [...mp4Video, ...progressive]
        .map((stream) => streamHeight(stream))
        .filter((height) => height > 0)
    ),
  ].sort((a, b) => b - a);

  const formats: VideoFormat[] = [];
  for (const height of heights) {
    const adaptiveVideo = bestVideoAt(mp4Video, height);
    const muxedVideo = bestVideoAt(progressive, height);
    const useAdaptive = Boolean(adaptiveVideo && mergeAudio);
    const chosen = useAdaptive ? adaptiveVideo : muxedVideo || adaptiveVideo;
    if (!chosen) continue;

    const selectedAudio = useAdaptive ? mergeAudio : null;
    if (!selectedAudio && !muxedVideo) continue;

    const videoBytes = numberValue(chosen.clen);
    const audioBytes = selectedAudio ? numberValue(selectedAudio.clen) : 0;
    const filesize = videoBytes + audioBytes || numberValue(chosen.size) || null;

    formats.push({
      formatId: chosen.itag || null,
      height,
      quality: qualityLabel(height),
      ext: "mp4",
      fps: numberValue(chosen.fps) || null,
      codec: codecOf(chosen),
      filesize,
      hasAudio: Boolean(muxedVideo || selectedAudio),
      url: chosen.url,
      streamUrl: chosen.url,
      audioStreamUrl: selectedAudio?.url || null,
      container: "mp4",
      requiresMerge: Boolean(selectedAudio),
      audioTrackId: selectedTrack?.id || null,
    });
  }

  if (!formats.length) {
    throw new InvidiousError(
      payload.liveNow
        ? "This is a live stream, which the backup source cannot download."
        : "The backup source returned no downloadable MP4 streams for this video.",
      "no_streams"
    );
  }

  const seconds = numberValue(payload.lengthSeconds);
  const audioBitrate = Math.max(96, Math.round(bitrateOf(aacAudio) / 1000) || 128);
  const estimatedAudioBytes = (kbps: number) =>
    seconds > 0 ? Math.round((kbps * 1000 * seconds) / 8) : null;

  const mp3Source = anyAudio || aacAudio;
  const audioFormats: AudioFormat[] = [
    {
      format: "mp3",
      quality: "320 kbps",
      bitrate: 320,
      filesize: estimatedAudioBytes(320),
      url: mp3Source?.url || null,
      container: "mp3",
      audioTrackId: selectedTrack?.id || null,
    },
    {
      format: "mp3",
      quality: "192 kbps",
      bitrate: 192,
      filesize: estimatedAudioBytes(192),
      url: mp3Source?.url || null,
      container: "mp3",
      audioTrackId: selectedTrack?.id || null,
    },
    {
      format: "mp3",
      quality: "128 kbps",
      bitrate: 128,
      filesize: estimatedAudioBytes(128),
      url: mp3Source?.url || null,
      container: "mp3",
      audioTrackId: selectedTrack?.id || null,
    },
    {
      format: "m4a",
      quality: `${audioBitrate} kbps`,
      bitrate: audioBitrate,
      filesize: numberValue(aacAudio?.clen) || estimatedAudioBytes(audioBitrate),
      url: aacAudio?.url || anyAudio?.url || null,
      container: "m4a",
      audioTrackId: selectedTrack?.id || null,
    },
  ];

  const sourceInstance = instance ? normalizeInstance(instance) : undefined;

  const baseInfo: VideoInfo = {
    id: payload.videoId,
    url: originalUrl,
    title: String(payload.title || "Untitled video").slice(0, 240),
    description: String(payload.description || "").slice(0, 400),
    thumbnail: thumbnailFor(payload),
    platform: "YouTube",
    channel: String(payload.author || "").slice(0, 160),
    channelUrl: absoluteChannelUrl(sourceInstance, payload.authorUrl),
    duration: seconds,
    durationLabel: formatDuration(seconds),
    viewCount: numberValue(payload.viewCount) || null,
    uploadDate: uploadDateOf(payload),
    isLive: Boolean(payload.liveNow),
    formats,
    heights: formats.map((format) => format.height),
    audioFormats,
    audioTracks,
    selectedAudioTrackId: selectedTrack?.id || null,
    extractor: "invidious",
    direct: false,
    source: "invidious",
    fallback: true,
    sourceInstance,
    streamsFetchedAt: Date.now(),
  };

  return applyAudioTrack(baseInfo, selectedTrack?.id);
}

/**
 * Ordered seed pool: configured instances first, with hosts that already
 * succeeded in this browser ahead of hosts that failed recently. Failed hosts
 * are demoted but never dropped, so a recovered instance can still be retried.
 */
function seedInstances(): string[] {
  const seeds = uniqueInstances(
    (ENV.VITE_INVIDIOUS_INSTANCES || DEFAULT_INSTANCES.join(","))
      .split(",")
      .map(normalizeInstance)
  );
  if (!seeds.length) return [];
  const ordered = orderInstances(seeds);
  const healthy = ordered.filter((instance) => !(instanceHost(instance) in readHealth()));
  return healthy.length ? healthy : ordered;
}

export interface InvidiousAttemptEvent {
  instance: string;
  message: string;
  ms: number;
}

export interface InvidiousFetchOptions {
  /** Per-request deadline. */
  timeoutMs?: number;
  /** Overall deadline for the whole fan-out. */
  budgetMs?: number;
  /** Called once per failed host, in completion order. */
  onAttempt?: (attempt: InvidiousAttemptEvent) => void;
}

/** How many instance requests may run at the same time. */
const MAX_INFLIGHT = 2;

/**
 * Resolve metadata by racing the health-ordered instance pool, two at a time.
 * The first usable payload wins and every other request is aborted. Discovery
 * runs in parallel and is merged only once the seed pool is exhausted, so the
 * common path stays fast.
 *
 * This function never talks to our own backend. Backend tiers live in
 * `clientYoutubeService`, which keeps the precedence explicit.
 */
export async function fetchFromInstances(
  videoId: string,
  originalUrl = `https://www.youtube.com/watch?v=${videoId}`,
  options: InvidiousFetchOptions = {}
): Promise<VideoInfo> {
  if (!YOUTUBE_ID_RE.test(videoId)) {
    throw new InvidiousError("That video ID is not valid.", "invalid_video_id");
  }

  const seeds = seedInstances();
  if (!seeds.length) {
    throw new InvidiousError("No Invidious instances are configured.", "no_instances");
  }

  const budgetMs = options.budgetMs ?? TOTAL_BUDGET_MS;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const discovery = discoverInvidiousInstances();
  const startedAt = Date.now();

  const failures: InvidiousAttempt[] = [];
  const tried = new Set<string>();
  const controllers = new Set<AbortController>();

  let pool = orderInstances(seeds);
  let index = 0;
  let inflight = 0;
  let exhausted = false;
  let discovered = false;
  let settled = false;
  let pumping = false;

  return new Promise<VideoInfo>((resolve, reject) => {
    const stopAll = () => {
      for (const controller of controllers) controller.abort();
      controllers.clear();
    };

    const settle = (run: () => void) => {
      if (settled) return;
      settled = true;
      stopAll();
      run();
    };

    const fail = () =>
      settle(() =>
        reject(
          new InvidiousError(
            failures.length
              ? `All browser sources failed (${failures.length} attempt${failures.length === 1 ? "" : "s"}).`
              : "No browser source was reachable.",
            failures.length ? "all_failed" : "no_instances",
            failures
          )
        )
      );

    const launch = (instance: string) => {
      const controller = new AbortController();
      controllers.add(controller);
      inflight += 1;
      const attemptStarted = Date.now();

      void (async () => {
        try {
          const payload = await fetchFromInstance(instance, videoId, {
            timeoutMs,
            signal: controller.signal,
          });
          const info = toVideoInfo(payload, originalUrl, instance);
          markInstanceHealthy(instance);
          settle(() => resolve(info));
        } catch (error) {
          // A sibling instance won and this request was aborted. That is not a
          // failure, so do not poison the health cache with it.
          if (settled) return;
          markInstanceFailed(instance);
          const entry: InvidiousAttempt = {
            instance,
            message: errorMessage(error),
            status: (error as InvidiousError)?.attempts?.[0]?.status,
          };
          failures.push(entry);
          if (!settled) {
            options.onAttempt?.({ instance, message: entry.message, ms: Date.now() - attemptStarted });
          }
        } finally {
          controllers.delete(controller);
          inflight -= 1;
          if (!settled) pump();
        }
      })();
    };

    const nextInstance = async (): Promise<string | null> => {
      while (index < pool.length) {
        const instance = pool[index++];
        if (!instance) continue;
        const key = instanceHost(instance).toLowerCase();
        if (tried.has(key)) continue;
        tried.add(key);
        return instance;
      }

      if (!discovered) {
        discovered = true;
        try {
          const extra = await discovery;
          pool = orderInstances(uniqueInstances([...pool, ...extra]));
        } catch {
          /* discovery is best-effort */
        }
        if (index < pool.length) return nextInstance();
      }

      exhausted = true;
      return null;
    };

    function pump(): void {
      if (settled || pumping) return;
      pumping = true;

      void (async () => {
        try {
          while (!settled && inflight < MAX_INFLIGHT && Date.now() - startedAt < budgetMs) {
            const instance = await nextInstance();
            if (settled || !instance) break;
            launch(instance);
          }
        } finally {
          pumping = false;
          if (!settled && inflight === 0 && (exhausted || Date.now() - startedAt >= budgetMs)) {
            fail();
          }
        }
      })();
    }

    pump();
  });
}

/** Backwards-compatible alias for the sequential-style name. */
export const fetchInvidiousVideo = fetchFromInstances;

/** Forget cached instance health and discovery, forcing a fresh probe. */
export function resetInvidiousHealth(): void {
  safeStorageSet(HEALTH_KEY, "{}");
  safeStorageSet(DISCOVERY_KEY, "{}");
  discoveryPromise = null;
}
