import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clipboard,
  Copy,
  Download,
  FileAudio,
  FileVideo,
  Languages,
  Link2,
  Loader2,
  RotateCcw,
  Smartphone,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import toast from "react-hot-toast";
import { useDownloader } from "../../hooks/useDownloader";
import { useStore } from "../../lib/store";
import { defaultAudioTrackId } from "../../lib/invidious";
import { onAnalyze } from "../../lib/events";
import { cn, formatBytes, formatDuration, qualityLabel } from "../../lib/format";
import type { MediaType, VideoInfo } from "../../lib/types";
import { PlatformIcon } from "../ui/PlatformIcon";
import { VideoPreviewSkeleton } from "../ui/Skeleton";

const STANDARD_HEIGHTS = [360, 480, 720, 1080, 1440, 2160];

function defaultHeightFor(info: VideoInfo, preferred: number) {
  const heights = [...info.heights].filter((h) => h > 0).sort((a, b) => a - b);
  if (!heights.length) return 0;
  const below = heights.filter((h) => h <= preferred);
  return below.length ? below[below.length - 1] : heights[heights.length - 1];
}

export function Downloader() {
  const {
    stage,
    info,
    job,
    error,
    fetchInfo,
    start,
    cancel,
    reset,
    retry,
    redownload,
  } = useDownloader();
  const { history, clearHistory, settings, updateSettings } = useStore();

  const [url, setUrl] = useState("");
  const [type, setType] = useState<MediaType>("video");
  const [height, setHeight] = useState(1080);
  const [bitrate, setBitrate] = useState(320);
  const [audioFormat, setAudioFormat] = useState<"mp3" | "m4a">("mp3");
  const [audioTrackId, setAudioTrackId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const infoIdRef = useRef<string | null>(null);

  const busy =
    stage === "fetching" ||
    stage === "starting" ||
    stage === "downloading" ||
    stage === "processing";
  const completed = stage === "completed";

  const scrollResultsIntoView = () => {
    window.setTimeout(() => {
      resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 80);
  };

  useEffect(() => {
    return onAnalyze((nextUrl) => {
      setUrl(nextUrl);
      fetchInfo(nextUrl);
      scrollResultsIntoView();
    });
  }, [fetchInfo]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const rawTarget =
      params.get("analyze") || params.get("url") || params.get("text") || "";
    if (!rawTarget) return;

    // Android share sheets often send title + URL in ?text=; extract the first http(s) link.
    const urlMatch = rawTarget.match(/https?:\/\/\S+/i);
    const pending = (urlMatch ? urlMatch[0] : rawTarget).trim();
    if (!pending) return;

    setUrl(pending);
    fetchInfo(pending);
    window.history.replaceState({}, "", `${window.location.pathname}${window.location.hash}`);
    scrollResultsIntoView();
  }, [fetchInfo]);

  useEffect(() => {
    if (!info) {
      infoIdRef.current = null;
      setAudioTrackId(null);
      return;
    }
    const isNewVideo = infoIdRef.current !== info.id;
    infoIdRef.current = info.id;
    const tracks = info.audioTracks || [];
    setAudioTrackId((current) => {
      if (!isNewVideo && current && tracks.some((track) => track.id === current)) {
        return current;
      }
      const preferred = settings.preferredAudioLanguage?.trim().toLowerCase();
      if (isNewVideo && preferred && tracks.length > 1) {
        const base = preferred.split("-")[0];
        const trackCodes = tracks.map((track) => ({
          track,
          code: (track.language || track.id).toLowerCase(),
        }));
        const match =
          trackCodes.find(({ code }) => code === preferred)?.track ||
          trackCodes.find(({ code }) => code.split("-")[0] === base)?.track;
        if (match) return match.id;
      }
      return defaultAudioTrackId(info);
    });
  }, [info, settings.preferredAudioLanguage]);

  useEffect(() => {
    if (!info) return;
    const preferred = defaultHeightFor(info, settings.defaultQuality);
    const hasVideo = info.heights.some((h) => h > 0) || info.heights.includes(0);
    if (!hasVideo || settings.defaultFormat === "audio") {
      setType(hasVideo ? settings.defaultFormat : "audio");
    } else {
      setType("video");
    }
    setHeight(preferred);
  }, [info, settings.defaultFormat, settings.defaultQuality]);

  const selectedFormat = useMemo(
    () => info?.formats.find((format) => format.height === height) || null,
    [info, height]
  );

  const qualityOptions = useMemo(() => {
    if (!info) return [];
    if (info.heights.includes(0) && info.heights.length === 1) {
      return [
        {
          height: 0,
          label: "Source",
          filesize: info.formats[0]?.filesize || null,
          available: true,
        },
      ];
    }
    const extras = info.heights.filter((h) => h > 0 && !STANDARD_HEIGHTS.includes(h));
    const heights = [...extras, ...STANDARD_HEIGHTS].sort((a, b) => a - b);
    return heights.map((h) => {
      const format = info.formats.find((item) => item.height === h);
      return {
        height: h,
        label: qualityLabel(h),
        filesize: format?.filesize || null,
        available: Boolean(format),
      };
    });
  }, [info]);

  const audioSize = useMemo(() => {
    if (!info?.duration) return null;
    return Math.round((bitrate * 1000 * info.duration) / 8);
  }, [bitrate, info?.duration]);

  const estimatedSize = type === "video" ? selectedFormat?.filesize || null : audioSize;
  const downloadLabel =
    type === "video"
      ? height === 0
        ? "Source MP4"
        : `${qualityLabel(height)} MP4`
      : `${audioFormat.toUpperCase()} · ${bitrate} kbps`;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    inputRef.current?.blur();
    fetchInfo(url);
    scrollResultsIntoView();
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        toast.error("Your clipboard is empty.");
        return;
      }
      const trimmed = text.trim();
      setUrl(trimmed);
      inputRef.current?.blur();
      toast.success("Link pasted");
      fetchInfo(trimmed);
      scrollResultsIntoView();
    } catch {
      toast.error("Clipboard blocked. Paste manually.");
      inputRef.current?.focus();
    }
  };

  const audioTracks = info?.audioTracks || [];
  const selectedAudioTrack =
    audioTracks.find((track) => track.id === audioTrackId) ||
    audioTracks.find((track) => track.audioIsDefault) ||
    audioTracks[0] ||
    null;

  const handleAudioTrackChange = (id: string) => {
    setAudioTrackId(id);
    const track = audioTracks.find((item) => item.id === id);
    const language = track?.language || track?.id || null;
    if (language) updateSettings({ preferredAudioLanguage: language });
  };

  const handleDownload = () => {
    if (!info) return;
    start({
      type,
      height: type === "video" ? height : 0,
      quality:
        type === "video"
          ? height === 0
            ? "Source"
            : qualityLabel(height)
          : `${bitrate} kbps`,
      format: type === "video" ? "mp4" : audioFormat,
      audioTrackId: selectedAudioTrack?.id || audioTrackId || null,
    });
  };

  const handleCopy = async () => {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(info.url);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy link");
    }
  };

  const handleNew = () => {
    reset();
    setUrl("");
    inputRef.current?.focus();
  };

  const progress = completed
    ? 100
    : Math.max(job?.progress || 0, stage === "processing" ? 92 : 0);
  const showPreview = info && stage !== "idle" && stage !== "fetching";
  const recentItems = history.slice(0, 3);

  return (
    <section id="downloader" className="space-y-4">
      {/* Crisp Value Headline + Feature Pills */}
      <div className="space-y-3">
        <div className="space-y-1.5">
          <h1 className="text-[24px] font-semibold tracking-[-0.03em] text-[#f4f4f6] sm:text-[30px]">
            Save videos &amp; audio in any quality
          </h1>
          <p className="text-[13px] leading-relaxed text-[#8e94a0] sm:text-[14px]">
            Paste any public link to extract MP4 resolutions, MP3/M4A audio, and multiple audio languages.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { icon: Zap, label: "Instant Fetch" },
            { icon: Languages, label: "Multi-Audio" },
            { icon: Smartphone, label: "Installable PWA" },
          ].map(({ icon: Icon, label }) => (
            <span
              key={label}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#13151a]/80 px-2.5 py-1 text-[11px] font-medium text-[#8e94a0] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
            >
              <Icon className="h-3 w-3 text-[#6366f1]" />
              {label}
            </span>
          ))}
        </div>
      </div>

      {/* Link Input Form */}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-white/[0.09] bg-[#13151a]/90 p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_20px_50px_-24px_rgba(0,0,0,0.85)] backdrop-blur-xl transition-all duration-200 focus-within:border-[#6366f1] focus-within:ring-2 focus-within:ring-[#6366f1]/20"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5">
            <Link2 className="h-4 w-4 shrink-0 text-[#8e94a0]" />
            <input
              ref={inputRef}
              type="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="Paste video link (YouTube, TikTok, Instagram, X…)"
              className="h-12 w-full min-w-0 bg-transparent text-[14px] text-[#f4f4f6] placeholder:text-[#5a606b] focus:outline-none sm:text-[15px]"
              aria-label="Video URL"
              autoComplete="off"
              spellCheck={false}
            />
            {url && !busy && (
              <button
                type="button"
                onClick={() => {
                  setUrl("");
                  inputRef.current?.focus();
                }}
                className="grid h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-xl text-[#8e94a0] transition hover:bg-white/[0.06] hover:text-[#f4f4f6]"
                aria-label="Clear URL"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePaste}
              disabled={busy}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0b0c0e] px-3.5 text-[13px] font-medium text-[#f4f4f6] transition hover:bg-[#1a1d24] active:scale-[0.98] disabled:opacity-50"
            >
              <Clipboard className="h-3.5 w-3.5 text-[#8e94a0]" />
              Paste
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#6366f1] px-4 text-[13px] font-semibold text-white transition hover:bg-[#5558e6] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 sm:flex-none"
            >
              {stage === "fetching" ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Extracting…
                </>
              ) : (
                <>
                  Extract
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </div>
        </div>
      </form>

      {/* Results Anchor */}
      <div ref={resultsRef} className="space-y-4">
        {/* Error (no info) */}
        <AnimatePresence mode="wait">
          {error && !info && (
            <motion.div
              key="error-card"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="rounded-2xl border border-rose-500/25 bg-rose-500/[0.06] p-4"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-[#f4f4f6]">
                    Couldn&apos;t extract that link
                  </p>
                  <p className="mt-0.5 text-[12px] leading-relaxed text-[#8e94a0]">{error}</p>
                </div>
              </div>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={retry}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#13151a] px-3.5 text-[13px] font-medium text-[#f4f4f6] transition hover:bg-[#1a1d24] active:scale-[0.98]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Try again
                </button>
                <button
                  type="button"
                  onClick={handleNew}
                  className="inline-flex min-h-[44px] items-center rounded-xl px-3.5 text-[13px] font-medium text-[#8e94a0] transition hover:bg-white/[0.05] hover:text-[#f4f4f6] active:scale-[0.98]"
                >
                  Dismiss
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Loading Skeleton */}
        {stage === "fetching" && <VideoPreviewSkeleton />}

        {/* Result Card */}
        <AnimatePresence mode="wait">
          {showPreview && info && (
            <motion.div
              key={info.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              className="rounded-2xl border border-white/[0.09] bg-[#13151a]/90 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_20px_50px_-24px_rgba(0,0,0,0.85)] backdrop-blur-xl sm:p-5"
            >
            {/* Media Header */}
            <div className="flex flex-col gap-3.5 sm:flex-row sm:items-start">
              <div className="relative aspect-video w-full shrink-0 overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b0c0e] sm:w-44">
                {info.thumbnail ? (
                  <img
                    src={info.thumbnail}
                    alt={info.title}
                    className="h-full w-full object-cover"
                    loading="lazy"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <PlatformIcon platform={info.platform} size={32} />
                  </div>
                )}
                {info.durationLabel && (
                  <span className="absolute bottom-2 right-2 rounded-md bg-black/80 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white">
                    {info.durationLabel}
                  </span>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-[#8e94a0]">
                    <PlatformIcon platform={info.platform} size={13} />
                    <span className="truncate">{info.channel || info.platform}</span>
                    {info.duration > 0 && (
                      <>
                        <span>·</span>
                        <span className="shrink-0 tabular-nums">{formatDuration(info.duration)}</span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="grid h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-xl text-[#8e94a0] transition hover:bg-white/[0.06] hover:text-[#f4f4f6]"
                    aria-label="Copy source link"
                  >
                    <Copy className="h-4 w-4" />
                  </button>
                </div>

                <h2 className="mt-1 line-clamp-2 text-[15px] font-semibold leading-snug text-[#f4f4f6] sm:text-[16px]">
                  {info.title}
                </h2>

                {info.isLive && (
                  <span className="mt-2 inline-block rounded-md border border-rose-500/25 bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-300">
                    Live stream
                  </span>
                )}
              </div>
            </div>

            {/* Format Segmented Toggle */}
            <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-xl border border-white/[0.08] bg-[#0b0c0e] p-1">
              {(
                [
                  { id: "video" as MediaType, label: "Video · MP4", icon: FileVideo },
                  { id: "audio" as MediaType, label: "Audio · MP3/M4A", icon: FileAudio },
                ] as const
              ).map((option) => {
                const Icon = option.icon;
                const active = type === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setType(option.id)}
                    disabled={busy}
                    className={cn(
                      "flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-3 text-[13px] font-medium transition",
                      active
                        ? "bg-[#6366f1] text-white"
                        : "text-[#8e94a0] hover:text-[#f4f4f6]",
                      busy && "cursor-not-allowed opacity-60"
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{option.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Quality or Audio Bitrate Chips */}
            <div className="mt-4">
              {type === "video" ? (
                <div>
                  <div className="mb-2 flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-[#8e94a0]">
                    <span>Resolution</span>
                    {estimatedSize ? (
                      <span className="tabular-nums text-[#8e94a0]">
                        ≈ {formatBytes(estimatedSize)}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-none sm:flex-wrap">
                    {qualityOptions.map((option) => {
                      const active = height === option.height;
                      return (
                        <button
                          key={option.height}
                          type="button"
                          onClick={() => option.available && setHeight(option.height)}
                          disabled={!option.available || busy}
                          className={cn(
                            "flex min-h-[44px] shrink-0 flex-col items-center justify-center rounded-xl border px-3.5 py-1.5 text-center transition",
                            active
                              ? "border-[#6366f1] bg-[#6366f1]/15 text-[#f4f4f6]"
                              : option.available
                                ? "border-white/[0.08] bg-[#0b0c0e] text-[#8e94a0] hover:border-white/[0.16] hover:text-[#f4f4f6]"
                                : "cursor-not-allowed border-white/[0.04] bg-[#0b0c0e]/50 text-[#5a606b] opacity-50",
                            busy && "cursor-not-allowed"
                          )}
                        >
                          <span className="text-[13px] font-semibold tabular-nums">
                            {option.label}
                          </span>
                          {option.available && option.filesize ? (
                            <span className="text-[10px] tabular-nums text-[#8e94a0]">
                              {formatBytes(option.filesize)}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium uppercase tracking-wider text-[#8e94a0]">
                      Format &amp; Bitrate
                    </span>
                    <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#0b0c0e] p-0.5">
                      {(["mp3", "m4a"] as const).map((format) => (
                        <button
                          key={format}
                          type="button"
                          onClick={() => setAudioFormat(format)}
                          disabled={busy}
                          className={cn(
                            "min-h-[36px] min-w-[48px] rounded-md px-2.5 text-[11px] font-semibold uppercase transition",
                            audioFormat === format
                              ? "bg-[#6366f1] text-white"
                              : "text-[#8e94a0] hover:text-[#f4f4f6]"
                          )}
                        >
                          {format}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      { value: 320, label: "320 kbps" },
                      { value: 192, label: "192 kbps" },
                      { value: 128, label: "128 kbps" },
                    ].map((option) => {
                      const active = bitrate === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => setBitrate(option.value)}
                          disabled={busy}
                          className={cn(
                            "min-h-[44px] rounded-xl border px-2 text-[13px] font-semibold tabular-nums transition",
                            active
                              ? "border-[#6366f1] bg-[#6366f1]/15 text-[#f4f4f6]"
                              : "border-white/[0.08] bg-[#0b0c0e] text-[#8e94a0] hover:border-white/[0.16] hover:text-[#f4f4f6]"
                          )}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Audio Language Selector (when multiple tracks exist) */}
            {audioTracks.length > 1 && (
              <div className="mt-4 border-t border-white/[0.06] pt-3.5">
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[#8e94a0]">
                  <Languages className="h-3.5 w-3.5 text-[#6366f1]" />
                  <span>Audio language</span>
                </div>
                <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-none sm:flex-wrap">
                  {audioTracks.map((track) => {
                    const active = audioTrackId === track.id;
                    return (
                      <button
                        key={track.id}
                        type="button"
                        onClick={() => handleAudioTrackChange(track.id)}
                        disabled={busy}
                        aria-pressed={active}
                        className={cn(
                          "inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-medium transition",
                          active
                            ? "border-[#6366f1] bg-[#6366f1]/15 text-[#f4f4f6]"
                            : "border-white/[0.08] bg-[#0b0c0e] text-[#8e94a0] hover:border-white/[0.16] hover:text-[#f4f4f6]",
                          busy && "cursor-not-allowed opacity-60"
                        )}
                      >
                        <span>{track.displayName}</span>
                        {active && <Check className="h-3.5 w-3.5 text-[#6366f1]" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Primary Download / Progress / Completed / Error */}
            <div className="mt-4 border-t border-white/[0.06] pt-4">
              {busy ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#6366f1]" />
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-[#f4f4f6]">
                          {stage === "starting"
                            ? "Starting download…"
                            : job?.phase || "Downloading"}
                        </p>
                        {(job?.speed || job?.eta) && (
                          <p className="text-[11px] tabular-nums text-[#8e94a0]">
                            {job?.speed ? `${job.speed}` : ""}
                            {job?.speed && job?.eta ? " · " : ""}
                            {job?.eta ? `ETA ${job.eta}` : ""}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="shrink-0 text-[15px] font-semibold tabular-nums text-[#f4f4f6]">
                      {Math.round(progress)}%
                    </span>
                  </div>

                  <div className="h-2 overflow-hidden rounded-full bg-[#0b0c0e]">
                    <div
                      className="h-full rounded-full bg-[#6366f1] transition-all duration-300"
                      style={{ width: `${Math.max(4, progress)}%` }}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={cancel}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#0b0c0e] text-[13px] font-medium text-[#f4f4f6] transition hover:bg-[#1a1d24]"
                  >
                    <X className="h-4 w-4" />
                    Cancel
                  </button>
                </div>
              ) : stage === "error" && error ? (
                <div className="space-y-3">
                  <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/25 bg-rose-500/[0.06] p-3">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-[#f4f4f6]">Download failed</p>
                      <p className="mt-0.5 text-[12px] text-[#8e94a0]">{error}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={retry}
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#6366f1] px-4 text-[14px] font-semibold text-white transition hover:bg-[#5558e6]"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Try again
                  </button>
                </div>
              ) : completed && job ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-[#f4f4f6]">
                        {job.filename || "File ready"}
                      </p>
                      <p className="text-[11px] tabular-nums text-[#8e94a0]">
                        {formatBytes(job.sizeBytes)} · Saved to device
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={redownload}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#6366f1] px-3 text-[13px] font-semibold text-white transition hover:bg-[#5558e6]"
                    >
                      <Download className="h-4 w-4" />
                      Save again
                    </button>
                    <button
                      type="button"
                      onClick={handleNew}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#0b0c0e] px-3 text-[13px] font-medium text-[#f4f4f6] transition hover:bg-[#1a1d24]"
                    >
                      New link
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#6366f1] px-4 text-[14px] font-semibold text-white transition hover:bg-[#5558e6] active:scale-[0.99]"
                >
                  <Download className="h-4 w-4 shrink-0" />
                  <span>Download {downloadLabel}</span>
                  {estimatedSize ? (
                    <span className="text-[12px] font-normal text-white/80">
                      · ≈ {formatBytes(estimatedSize)}
                    </span>
                  ) : null}
                </button>
              )}
            </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Tiny Recent Links Strip (max 3 items, only when idle) */}
      {stage === "idle" && recentItems.length > 0 && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#13151a] p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[#8e94a0]">
              Recent
            </span>
            <button
              type="button"
              onClick={clearHistory}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-[#8e94a0] transition hover:bg-white/[0.05] hover:text-[#f4f4f6]"
            >
              <Trash2 className="h-3 w-3" />
              Clear
            </button>
          </div>
          <div className="divide-y divide-white/[0.06]">
            {recentItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setUrl(item.url);
                  fetchInfo(item.url);
                  scrollResultsIntoView();
                }}
                className="flex min-h-[44px] w-full items-center justify-between gap-3 py-2 text-left transition hover:opacity-80"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <PlatformIcon platform={item.platform} size={14} />
                  <span className="truncate text-[13px] font-medium text-[#f4f4f6]">
                    {item.title}
                  </span>
                </div>
                <span className="shrink-0 rounded-md border border-white/[0.08] bg-[#0b0c0e] px-2 py-0.5 text-[11px] font-medium text-[#8e94a0]">
                  {item.quality}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
