import { applyAudioTrack } from "./invidious";
import type { MediaType, VideoInfo } from "./types";

/**
 * On-device download path.
 *
 * Public Invidious instances proxy media through their own host (`?local=true`)
 * but sign each stream URL to the requesting IP and reject datacenter ranges.
 * That means our server can never download a stream that *this browser*
 * resolved — the request must come from the same IP. So the browser fetches
 * both adaptive streams itself and merges them locally with ffmpeg.wasm.
 *
 * The engine (~31 MB, single-threaded) is only downloaded the first time a
 * user starts a download that needs a merge or an MP3 encode, and is cached by
 * the browser afterwards.
 */

const CORE_VERSION = "0.12.6";
/**
 * The ESM build is required: ffmpeg.wasm runs its worker as a module worker,
 * where `importScripts` is unavailable. The UMD bundle would silently fail to
 * expose `createFFmpegCore`, so only the ESM artifacts are listed.
 */
const CORE_MIRRORS = [
  `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${CORE_VERSION}/dist/esm`,
  `https://unpkg.com/@ffmpeg/core@${CORE_VERSION}/dist/esm`,
];

export interface ClientDownloadParams {
  type: MediaType;
  height: number;
  quality: string;
  format: string;
  /** Audio track/language to download. Defaults to the video's default track. */
  audioTrackId?: string | null;
}

export interface ClientDownloadProgress {
  percent: number;
  phase: string;
  speed: string | null;
  eta: string | null;
}

export interface ClientDownloadResult {
  blob: Blob;
  filename: string;
  sizeBytes: number;
  mime: string;
}

export class ClientDownloadError extends Error {
  status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "ClientDownloadError";
    this.status = status;
  }
}

/* -------------------------------------------------------------------------- */
/* Formatting helpers                                                          */
/* -------------------------------------------------------------------------- */

/**
 * TypeScript 5.7+ parameterises `Uint8Array` over `ArrayBufferLike`, which
 * includes `SharedArrayBuffer`; the DOM `BlobPart` type only accepts
 * `ArrayBuffer`. A runtime `Uint8Array` is always a valid blob part.
 */
function blobPart(view: Uint8Array): BlobPart {
  return view as unknown as BlobPart;
}

function sanitizeFilename(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return cleaned || "video";
}

function humanBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value >= 10 || exponent === 0 ? Math.round(value) : value.toFixed(1)} ${units[exponent]}`;
}

function humanEta(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 6 * 3600) return null;
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return minutes > 0 ? `${minutes}m ${rest}s` : `${rest}s`;
}

/* -------------------------------------------------------------------------- */
/* ffmpeg.wasm engine                                                          */
/* -------------------------------------------------------------------------- */

type EngineModule = import("@ffmpeg/ffmpeg").FFmpeg;

let engine: EngineModule | null = null;
let enginePromise: Promise<EngineModule> | null = null;

async function loadEngine(signal: AbortSignal, onProgress: (pct: number) => void): Promise<EngineModule> {
  if (engine?.loaded) return engine;
  if (signal.aborted) throw new ClientDownloadError("Download cancelled.");

  if (!enginePromise) {
    enginePromise = (async () => {
      const { FFmpeg } = await import("@ffmpeg/ffmpeg");

      let lastError: unknown = null;
      for (const base of CORE_MIRRORS) {
        if (signal.aborted) throw new ClientDownloadError("Download cancelled.");
        try {
          onProgress(0.15);
          const instance = new FFmpeg();
          // Direct CDN URLs (rather than blob: copies) keep HTTP caching intact,
          // so the ~30 MB engine is only transferred once.
          await instance.load({
            coreURL: `${base}/ffmpeg-core.js`,
            wasmURL: `${base}/ffmpeg-core.wasm`,
          });
          onProgress(1);
          engine = instance;
          return instance;
        } catch (error) {
          lastError = error;
        }
      }

      throw new ClientDownloadError(
        `Couldn't load the on-device media engine (${lastError instanceof Error ? lastError.message : "network error"}). A network filter, ad-blocker, or Content-Security-Policy may be blocking cdn.jsdelivr.net / unpkg.com.`
      );
    })();
  }

  try {
    return await enginePromise;
  } catch (error) {
    enginePromise = null;
    throw error;
  }
}

/* -------------------------------------------------------------------------- */
/* Stream transfer                                                             */
/* -------------------------------------------------------------------------- */

interface TransferOptions {
  signal: AbortSignal;
  label: string;
  /** Progress percent this transfer starts at. */
  from: number;
  /** Progress percent this transfer ends at. */
  to: number;
  onProgress: (progress: ClientDownloadProgress) => void;
}

async function fetchStream(url: string, options: TransferOptions): Promise<Blob> {
  const { signal, label, from, to, onProgress } = options;

  let response: Response;
  try {
    response = await fetch(url, {
      signal,
      mode: "cors",
      credentials: "omit",
      cache: "no-store",
      redirect: "follow",
    });
  } catch (error) {
    if (signal.aborted) throw new ClientDownloadError("Download cancelled.");
    throw new ClientDownloadError(
      "Couldn't reach the media host. The stream link may have expired — analyze the link again and retry."
    );
  }

  if (!response.ok) {
    throw new ClientDownloadError(
      `The media host refused the download (HTTP ${response.status}). Try another quality or analyze the link again.`,
      response.status
    );
  }

  const total = Number(response.headers.get("content-length")) || 0;
  const mime = response.headers.get("content-type") || "application/octet-stream";
  const reader = response.body?.getReader();

  if (!reader) {
    const blob = await response.blob();
    onProgress({ percent: to, phase: label, speed: null, eta: null });
    return blob;
  }

  const chunks: BlobPart[] = [];
  let loaded = 0;
  let lastTick = Date.now();
  let lastLoaded = 0;
  let speed: number | null = null;

  const report = (percent: number) => {
    const now = Date.now();
    const elapsedSeconds = (now - lastTick) / 1000;
    if (elapsedSeconds >= 0.4) {
      const delta = loaded - lastLoaded;
      speed = delta / elapsedSeconds;
      lastTick = now;
      lastLoaded = loaded;
    }
    const eta =
      total > 0 && speed && speed > 0 && loaded < total ? humanEta((total - loaded) / speed) : null;
    onProgress({
      percent,
      phase: label,
      speed: speed && speed > 0 ? `${humanBytes(speed)}/s` : null,
      eta,
    });
  };

  while (true) {
    if (signal.aborted) {
      await reader.cancel().catch(() => undefined);
      throw new ClientDownloadError("Download cancelled.");
    }

    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(blobPart(value));
      loaded += value.byteLength;
      const ratio = total > 0 ? Math.min(loaded / total, 1) : 0;
      report(from + (to - from) * ratio);
    }
  }

  if (total > 0 && loaded < total) {
    throw new ClientDownloadError(
      "The media host cut the transfer short. Try again — instance links can be rate limited."
    );
  }

  onProgress({ percent: to, phase: label, speed: speed ? `${humanBytes(speed)}/s` : null, eta: null });
  return new Blob(chunks, { type: mime });
}

/* -------------------------------------------------------------------------- */
/* ffmpeg operations                                                           */
/* -------------------------------------------------------------------------- */

const ffInputVideo = "input-video.mp4";
const ffInputAudio = "input-audio.m4a";
const ffOutput = "output.bin";

async function mergeTracks(
  video: Blob,
  audio: Blob,
  signal: AbortSignal,
  onProgress: (progress: ClientDownloadProgress) => void
): Promise<Blob> {
  onProgress({ percent: 72, phase: "Preparing media engine", speed: null, eta: null });
  const ff = await loadEngine(signal, (ratio) => {
    onProgress({
      percent: 72 + Math.round(ratio * 8),
      phase: "Preparing media engine",
      speed: null,
      eta: null,
    });
  });

  if (signal.aborted) throw new ClientDownloadError("Download cancelled.");

  onProgress({ percent: 82, phase: "Merging video and audio on your device", speed: null, eta: null });

  try {
    await ff.writeFile(ffInputVideo, new Uint8Array(await video.arrayBuffer()));
    await ff.writeFile(ffInputAudio, new Uint8Array(await audio.arrayBuffer()));

    const code = await ff.exec(
      [
        "-i",
        ffInputVideo,
        "-i",
        ffInputAudio,
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-c",
        "copy",
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
        ffOutput,
      ],
      -1,
      { signal }
    );

    if (code !== 0) {
      throw new ClientDownloadError(
        "The on-device merge failed. Try a lower quality, or use M4A for audio-only."
      );
    }

    const data = await ff.readFile(ffOutput);
    if (typeof data === "string") {
      throw new ClientDownloadError("The on-device merge produced no file.");
    }

    const blob = new Blob([blobPart(data)], { type: "video/mp4" });
    if (!blob.size) throw new ClientDownloadError("The on-device merge produced an empty file.");
    return blob;
  } finally {
    await Promise.all(
      [ffInputVideo, ffInputAudio, ffOutput].map((name) =>
        ff.deleteFile(name).catch(() => undefined)
      )
    );
  }
}

async function encodeMp3(
  source: Blob,
  bitrate: number,
  signal: AbortSignal,
  onProgress: (progress: ClientDownloadProgress) => void
): Promise<Blob> {
  onProgress({ percent: 70, phase: "Preparing media engine", speed: null, eta: null });
  const ff = await loadEngine(signal, (ratio) => {
    onProgress({
      percent: 70 + Math.round(ratio * 10),
      phase: "Preparing media engine",
      speed: null,
      eta: null,
    });
  });

  if (signal.aborted) throw new ClientDownloadError("Download cancelled.");

  onProgress({ percent: 82, phase: `Encoding MP3 at ${bitrate} kbps`, speed: null, eta: null });

  try {
    await ff.writeFile(ffInputAudio, new Uint8Array(await source.arrayBuffer()));

    const code = await ff.exec(
      [
        "-i",
        ffInputAudio,
        "-vn",
        "-c:a",
        "libmp3lame",
        "-b:a",
        `${Math.max(96, bitrate)}k`,
        "-f",
        "mp3",
        ffOutput,
      ],
      -1,
      { signal }
    );

    if (code !== 0) {
      throw new ClientDownloadError(
        "MP3 encoding failed on this device. Choose M4A instead — it needs no re-encode."
      );
    }

    const data = await ff.readFile(ffOutput);
    if (typeof data === "string") {
      throw new ClientDownloadError("MP3 encoding produced no file.");
    }

    const blob = new Blob([blobPart(data)], { type: "audio/mpeg" });
    if (!blob.size) throw new ClientDownloadError("MP3 encoding produced an empty file.");
    return blob;
  } finally {
    await Promise.all(
      [ffInputAudio, ffOutput].map((name) => ff.deleteFile(name).catch(() => undefined))
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                  */
/* -------------------------------------------------------------------------- */

export async function downloadInBrowser(
  sourceInfo: VideoInfo,
  params: ClientDownloadParams,
  signal: AbortSignal,
  onProgress: (progress: ClientDownloadProgress) => void
): Promise<ClientDownloadResult> {
  const info = params.audioTrackId
    ? applyAudioTrack(sourceInfo, params.audioTrackId)
    : sourceInfo;
  const title = sanitizeFilename(info.title);

  if (params.type === "audio") {
    const bitrate = Number.parseInt(params.quality, 10) || 192;
    const audioFormat =
      info.audioFormats.find(
        (format) => format.format === params.format && format.url && format.bitrate === bitrate
      ) ||
      info.audioFormats.find((format) => format.format === params.format && format.url) ||
      info.audioFormats.find((format) => format.url);

    const audioUrl = audioFormat?.url;
    if (!audioUrl) {
      throw new ClientDownloadError("This source didn't provide an audio stream. Try another video.");
    }

    if (params.format === "m4a") {
      const blob = await fetchStream(audioUrl, {
        signal,
        label: "Downloading audio track",
        from: 5,
        to: 100,
        onProgress,
      });
      return {
        blob,
        filename: `${title}.m4a`,
        sizeBytes: blob.size,
        mime: blob.type || "audio/mp4",
      };
    }

    const source = await fetchStream(audioUrl, {
      signal,
      label: "Downloading audio track",
      from: 5,
      to: 70,
      onProgress,
    });
    const mp3 = await encodeMp3(source, bitrate, signal, onProgress);
    return { blob: mp3, filename: `${title}.mp3`, sizeBytes: mp3.size, mime: "audio/mpeg" };
  }

  const format =
    info.formats.find((item) => item.height === params.height) || info.formats[0] || null;
  if (!format) {
    throw new ClientDownloadError("This source didn't provide a video stream. Try another link.");
  }

  const videoUrl = format.streamUrl || format.url;
  if (!videoUrl) {
    throw new ClientDownloadError("This quality has no downloadable stream. Pick another quality.");
  }

  if (!format.requiresMerge || !format.audioStreamUrl) {
    const blob = await fetchStream(videoUrl, {
      signal,
      label: "Downloading video",
      from: 5,
      to: 100,
      onProgress,
    });
    return {
      blob,
      filename: `${title} - ${format.quality}.mp4`,
      sizeBytes: blob.size,
      mime: blob.type || "video/mp4",
    };
  }

  const video = await fetchStream(videoUrl, {
    signal,
    label: "Downloading video track",
    from: 5,
    to: 55,
    onProgress,
  });
  const audio = await fetchStream(format.audioStreamUrl, {
    signal,
    label: "Downloading audio track",
    from: 55,
    to: 70,
    onProgress,
  });

  const merged = await mergeTracks(video, audio, signal, onProgress);
  return {
    blob: merged,
    filename: `${title} - ${format.quality}.mp4`,
    sizeBytes: merged.size,
    mime: "video/mp4",
  };
}

/**
 * True when the browser must fetch and mux the media itself.
 *
 * Only the `invidious` tier qualifies: it ran in this browser, so the stream
 * URLs are signed to this IP and this browser is the only client that can fetch
 * them. The `backend_proxy` tier used the server's IP, so its streams belong to
 * a server job, not this tab.
 */
export function requiresOnDeviceDownload(info: VideoInfo | null): boolean {
  return info?.via === "invidious" && info.source === "invidious";
}

/** Free the wasm worker. Called when the app unmounts. */
export function disposeClientEngine(): void {
  try {
    engine?.terminate();
  } catch {
    /* already gone */
  }
  engine = null;
  enginePromise = null;
}
