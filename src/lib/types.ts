export type MediaType = "video" | "audio";

/**
 * Where a piece of metadata came from, in browser-first order:
 *
 * - `invidious`     — this browser talked straight to a public instance.
 * - `backend_proxy` — this browser asked our server to reach an instance.
 * - `backend`       — our server ran yt-dlp against the source site.
 */
export type SourceTier = "invidious" | "backend_proxy" | "backend";

/** One failed attempt in the client-first resolution chain. */
export interface SourceAttempt {
  tier: SourceTier;
  instance?: string;
  message: string;
  ms: number;
}

/** One selectable audio track/language returned by the source. */
export interface AudioTrack {
  id: string;
  displayName: string;
  audioIsDefault: boolean;
  /** Best-effort BCP-47 language code parsed from the track id. */
  language?: string | null;
  /** Best audio-only URL for this track (AAC/M4A preferred). */
  url?: string | null;
  /** Best any-codec audio URL for this track, used when AAC isn't available. */
  fallbackUrl?: string | null;
  bitrate?: number | null;
  filesize?: number | null;
}

export interface VideoFormat {
  formatId: string | null;
  height: number;
  quality: string;
  ext: string;
  fps: number | null;
  codec: string | null;
  filesize: number | null;
  hasAudio: boolean;
  /** Direct media URL when the metadata came from an Invidious instance. */
  url?: string | null;
  /** Video-only URL for adaptive renditions (merged server-side). */
  streamUrl?: string | null;
  /** Audio-only URL paired with `streamUrl` when a merge is required. */
  audioStreamUrl?: string | null;
  container?: string;
  requiresMerge?: boolean;
  /** Audio track whose URL is currently wired into `audioStreamUrl`. */
  audioTrackId?: string | null;
}

export interface AudioFormat {
  format: "mp3" | "m4a";
  quality: string;
  bitrate: number;
  filesize: number | null;
  /** Direct audio stream URL when the metadata came from Invidious. */
  url?: string | null;
  container?: string;
  /** Audio track whose URL is currently wired into `url`. */
  audioTrackId?: string | null;
}

export interface VideoInfo {
  id: string;
  url: string;
  title: string;
  description: string;
  thumbnail: string;
  platform: string;
  channel: string;
  channelUrl: string | null;
  duration: number;
  durationLabel: string;
  viewCount: number | null;
  uploadDate: string | null;
  isLive: boolean;
  formats: VideoFormat[];
  heights: number[];
  audioFormats: AudioFormat[];
  /** Every distinct audio track/language available for this video. */
  audioTracks?: AudioTrack[];
  /** Currently selected audio track id (defaults to `audioIsDefault`). */
  selectedAudioTrackId?: string | null;
  extractor: string;
  direct?: boolean;
  cached?: boolean;
  /** Which extractor produced this metadata. */
  source?: "backend" | "invidious" | "piped";
  /** Which tier of the client-first chain served this metadata. */
  via?: SourceTier;
  /** Invidious host that served the payload, when applicable. */
  sourceInstance?: string;
  /** True when the primary yt-dlp extractor was blocked and a fallback was used. */
  fallback?: boolean;
  /** Epoch ms when the Invidious stream URLs were resolved. */
  streamsFetchedAt?: number;
}

export type JobStatus =
  | "queued"
  | "downloading"
  | "processing"
  | "completed"
  | "failed"
  | "cancelled";

export interface DownloadJob {
  id: string;
  status: JobStatus;
  progress: number;
  speed: string | null;
  eta: string | null;
  phase: string;
  title: string;
  type: MediaType;
  quality: string;
  format: string;
  sizeBytes: number | null;
  filename: string | null;
  error: string | null;
  createdAt: number;
  completedAt: number | null;
  downloadUrl: string | null;
}

export interface HistoryItem {
  id: string;
  url: string;
  title: string;
  thumbnail: string;
  platform: string;
  type: MediaType;
  quality: string;
  format: string;
  sizeBytes: number;
  duration: number;
  createdAt: number;
  status: "completed" | "failed";
  favorite: boolean;
  channel?: string;
}

export interface PlatformStat {
  name: string;
  count: number;
}

export interface Settings {
  defaultQuality: number;
  defaultFormat: MediaType;
  autoDownload: boolean;
  notifications: boolean;
  saveHistory: boolean;
  /** Last audio language the user picked, reused when a video offers it. */
  preferredAudioLanguage?: string | null;
}

export interface StatsPayload {
  totalDownloads: number;
  activeUsers: number;
  platforms: number;
  avgSpeedMbps: number;
  realDownloads: number;
  realBytes: number;
  last24h: number;
  activeJobs: number;
  uptime: number;
}

export interface RecentItem {
  id: string;
  title: string;
  thumbnail: string;
  platform: string;
  quality: string;
  format: string;
  sizeBytes: number;
  status: string;
  createdAt: number;
  sample?: boolean;
}

export interface HealthPayload {
  status: "operational" | "degraded";
  checks: { server: boolean; ffmpeg: boolean; ytdlp: boolean; version: string | null };
  uptime: number;
  activeJobs: number;
  timestamp: number;
}
