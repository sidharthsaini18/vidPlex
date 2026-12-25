import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { api, ApiError } from "../lib/api";
import { clientYoutubeService, ClientSourceError } from "../lib/clientYoutubeService";
import {
  ClientDownloadError,
  disposeClientEngine,
  downloadInBrowser,
  requiresOnDeviceDownload,
  type ClientDownloadProgress,
} from "../lib/clientDownload";
import { useStore } from "../lib/store";
import { isLikelyUrl } from "../lib/format";
import { applyAudioTrack, fetchInvidiousVideo } from "../lib/invidious";
import type { DownloadJob, MediaType, SourceAttempt, VideoInfo } from "../lib/types";

export type DownloaderStage =
  | "idle"
  | "fetching"
  | "ready"
  | "starting"
  | "downloading"
  | "processing"
  | "completed"
  | "error";

export interface DownloadParams {
  type: MediaType;
  height: number;
  quality: string;
  format: string;
  /** Selected audio language/track id. */
  audioTrackId?: string | null;
}

/** Compact, human-readable summary of failed tiers for the error card. */
function attemptSummary(attempts: SourceAttempt[]): string {
  return attempts
    .slice(0, 3)
    .map((attempt) => {
      const who =
        attempt.tier === "invidious"
          ? attempt.instance || "public instance"
          : attempt.tier === "backend_proxy"
            ? "backup proxy"
            : "our server";
      return `${who}: ${attempt.message.slice(0, 70)}`;
    })
    .join(" · ");
}

export function useDownloader() {
  const { addHistory, settings } = useStore();
  const [stage, setStage] = useState<DownloaderStage>("idle");
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [job, setJob] = useState<DownloadJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sourceUrl, setSourceUrl] = useState("");
  const [attempts, setAttempts] = useState<SourceAttempt[]>([]);

  const pollTimer = useRef<number | null>(null);
  const requestId = useRef(0);
  const lastParams = useRef<DownloadParams | null>(null);
  const retryCount = useRef(0);
  const completedJob = useRef<string | null>(null);
  const clientAbort = useRef<AbortController | null>(null);
  const clientBlob = useRef<{ url: string; filename: string } | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimer.current !== null) {
      window.clearTimeout(pollTimer.current);
      pollTimer.current = null;
    }
  }, []);

  const revokeClientBlob = useCallback(() => {
    if (!clientBlob.current) return;
    try {
      URL.revokeObjectURL(clientBlob.current.url);
    } catch {
      /* already revoked */
    }
    clientBlob.current = null;
  }, []);

  useEffect(() => {
    return () => {
      stopPolling();
      clientAbort.current?.abort();
      if (clientBlob.current) URL.revokeObjectURL(clientBlob.current.url);
      disposeClientEngine();
    };
  }, [stopPolling]);

  const triggerBrowserDownload = useCallback((target: DownloadJob) => {
    if (!target.downloadUrl) return;
    try {
      const anchor = document.createElement("a");
      anchor.href = api.fileUrl(target.downloadUrl);
      anchor.download = target.filename || "download";
      anchor.rel = "noopener";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch {
      toast.error("The file is ready, but your browser blocked the download. Use “Save file”.");
    }
  }, []);

  const completeJob = useCallback(
    (finished: DownloadJob, meta: VideoInfo, params: DownloadParams) => {
      if (completedJob.current === finished.id) return;
      completedJob.current = finished.id;

      if (settings.saveHistory) {
        addHistory({
          url: meta.url,
          title: meta.title,
          thumbnail: meta.thumbnail,
          platform: meta.platform,
          type: params.type,
          quality: params.quality,
          format: params.format,
          sizeBytes: finished.sizeBytes || 0,
          duration: meta.duration,
          channel: meta.channel,
          status: "completed",
        });
      }

      toast.success(
        `${params.type === "audio" ? "Audio" : "Video"} ready — saving ${finished.filename || "your file"}`,
        { duration: 5000 }
      );

      if (settings.autoDownload) {
        window.setTimeout(() => triggerBrowserDownload(finished), 250);
      }
    },
    [addHistory, settings.autoDownload, settings.saveHistory, triggerBrowserDownload]
  );

  /**
   * Download and mux in this browser.
   *
   * Required whenever metadata came from the `invidious` tier: those stream
   * URLs are signed to the visitor's IP and the instance refuses datacenter
   * ranges, so the server cannot fetch them on the browser's behalf.
   */
  const runOnDevice = useCallback(
    async (meta: VideoInfo, params: DownloadParams) => {
      const controller = new AbortController();
      clientAbort.current = controller;
      const startedAt = Date.now();
      const jobId = `client_${startedAt}`;

      const publish = (progress: ClientDownloadProgress, processing: boolean) => {
        const snapshot: DownloadJob = {
          id: jobId,
          status: processing ? "processing" : "downloading",
          progress: progress.percent,
          speed: progress.speed,
          eta: progress.eta,
          phase: progress.phase,
          title: meta.title,
          type: params.type,
          quality: params.quality,
          format: params.format,
          sizeBytes: null,
          filename: null,
          error: null,
          createdAt: startedAt,
          completedAt: null,
          downloadUrl: null,
        };
        setJob(snapshot);
        setStage(processing ? "processing" : "downloading");
      };

      try {
        const result = await downloadInBrowser(meta, params, controller.signal, (progress) => {
          const processing = /merging|encoding|preparing media engine/i.test(progress.phase);
          publish(progress, processing);
        });

        const url = URL.createObjectURL(result.blob);
        clientBlob.current = { url, filename: result.filename };

        const finished: DownloadJob = {
          id: jobId,
          status: "completed",
          progress: 100,
          speed: null,
          eta: null,
          phase: "Completed",
          title: meta.title,
          type: params.type,
          quality: params.quality,
          format: params.format,
          sizeBytes: result.sizeBytes,
          filename: result.filename,
          error: null,
          createdAt: startedAt,
          completedAt: Date.now(),
          downloadUrl: url,
        };
        setJob(finished);
        setStage("completed");
        completeJob(finished, meta, params);
      } catch (error) {
        // `cancel()` already restored the UI; don't flash an error card after it.
        if (controller.signal.aborted) return;
        throw error;
      } finally {
        if (clientAbort.current === controller) clientAbort.current = null;
      }
    },
    [completeJob]
  );

  const poll = useCallback(
    (id: string, meta: VideoInfo, params: DownloadParams) => {
      stopPolling();
      const tick = async () => {
        try {
          const latest = await api.job(id);
          setJob(latest);
          retryCount.current = 0;

          if (latest.status === "completed") {
            setStage("completed");
            completeJob(latest, meta, params);
            return;
          }
          if (latest.status === "failed") {
            setStage("error");
            setError(latest.error || "The download failed. Please try again.");
            toast.error(latest.error || "The download failed.");
            return;
          }
          setStage(latest.status === "processing" ? "processing" : "downloading");
          pollTimer.current = window.setTimeout(tick, 900);
        } catch (err) {
          retryCount.current += 1;
          if (retryCount.current >= 4) {
            setStage("error");
            setError(err instanceof ApiError ? err.message : "Lost connection to the download service.");
            return;
          }
          pollTimer.current = window.setTimeout(tick, 1500 * retryCount.current);
        }
      };
      pollTimer.current = window.setTimeout(tick, 600);
    },
    [completeJob, stopPolling]
  );

  const fetchInfo = useCallback(
    async (rawUrl: string) => {
      const url = rawUrl.trim();
      if (!isLikelyUrl(url)) {
        setStage("error");
        setError("Paste a valid link that starts with https://");
        toast.error("That doesn't look like a valid link.");
        return;
      }

      stopPolling();
      const current = ++requestId.current;
      setSourceUrl(url);
      setStage("fetching");
      setError(null);
      setInfo(null);
      setJob(null);
      setAttempts([]);
      completedJob.current = null;

      try {
        const result = await clientYoutubeService.fetchInfo(url);
        if (current !== requestId.current) return;

        setInfo(result.info);
        setAttempts(result.attempts);
        setStage("ready");

        const lane =
          result.via === "invidious"
            ? result.instance
              ? `${result.instance} (your browser)`
              : "a public instance (your browser)"
            : result.via === "backend_proxy"
              ? "the backup proxy"
              : "our server";
        toast.success(`Found ${result.info.platform} video via ${lane}.`, { duration: 3200 });
      } catch (err) {
        if (current !== requestId.current) return;

        const failures = err instanceof ClientSourceError ? err.attempts : [];
        const base = err instanceof Error ? err.message : "We couldn't read that link.";
        const detail = attemptSummary(failures);
        const message = detail ? `${base} ${detail}` : base;

        setAttempts(failures);
        setError(message);
        setStage("error");
        toast.error(base);
      }
    },
    [stopPolling]
  );

  const start = useCallback(
    async (params: DownloadParams) => {
      if (!info) return;

      stopPolling();
      clientAbort.current?.abort();
      revokeClientBlob();
      lastParams.current = params;
      setStage("starting");
      setError(null);
      setJob(null);
      completedJob.current = null;

      try {
        const audioTrackId = params.audioTrackId || info.selectedAudioTrackId || null;
        let activeInfo = applyAudioTrack(info, audioTrackId);
        const usingFallback = info.source === "invidious";

        // Invidious stream signatures expire. Refresh long-lived metadata just
        // before starting so the backend receives a usable URL.
        const stale =
          !info.streamsFetchedAt || Date.now() - info.streamsFetchedAt > 15 * 60 * 1000;
        if (usingFallback && stale) {
          toast.loading("Refreshing stream links…", { id: "invidious-refresh" });
          try {
            const refreshed = await fetchInvidiousVideo(info.id, info.url);
            refreshed.via = info.via === "backend_proxy" ? "backend_proxy" : "invidious";
            activeInfo = applyAudioTrack(refreshed, audioTrackId);
            setInfo(activeInfo);
          } catch {
            /* Keep the existing metadata and let the backend try it. */
          } finally {
            toast.dismiss("invidious-refresh");
          }
        }

        const activeAudioTrack =
          activeInfo.audioTracks?.find((track) => track.id === activeInfo.selectedAudioTrackId) ||
          null;

        // Instance-resolved streams belong to this browser's IP; mux them here.
        // If the instance refuses the stream (e.g. HTTP 403 / expired signature),
        // refresh the stream URLs once and retry; if it still fails, fall back
        // to a server-side yt-dlp job instead of leaving the user stuck.
        let forceServerFallback = false;
        if (requiresOnDeviceDownload(activeInfo)) {
          try {
            await runOnDevice(activeInfo, params);
            return;
          } catch (deviceError) {
            if (deviceError instanceof ClientDownloadError && deviceError.message === "Download cancelled.") {
              return;
            }
            const status = deviceError instanceof ClientDownloadError ? deviceError.status : undefined;
            const streamRejected =
              status === 403 ||
              status === 404 ||
              status === 410 ||
              status === 429 ||
              (deviceError instanceof ClientDownloadError &&
                /couldn't reach the media host|cut the transfer short/i.test(deviceError.message));

            if (!streamRejected) throw deviceError;

            // Step 1: refresh stream URLs once (if we didn't already refresh above) and retry on-device.
            if (!stale) {
              toast.loading("Stream link expired — refreshing…", { id: "invidious-refresh" });
              try {
                const refreshed = await fetchInvidiousVideo(info.id, info.url);
                refreshed.via = "invidious";
                const refreshedInfo = applyAudioTrack(refreshed, audioTrackId);
                setInfo(refreshedInfo);
                await runOnDevice(refreshedInfo, params);
                return;
              } catch (retryError) {
                if (retryError instanceof ClientDownloadError && retryError.message === "Download cancelled.") {
                  return;
                }
                /* Fall through to server fallback */
              } finally {
                toast.dismiss("invidious-refresh");
              }
            }

            // Step 2: fall back to server-side yt-dlp (no Invidious streams sent).
            forceServerFallback = true;
            toast("Direct stream blocked (403) — switching to server download…", {
              id: "server-fallback",
              icon: "🔄",
            });
          }
        }

        const useFallbackStreams = usingFallback && !forceServerFallback;
        const selectedVideo =
          useFallbackStreams && params.type === "video"
            ? activeInfo.formats.find((format) => format.height === params.height) || null
            : null;
        const selectedAudio =
          useFallbackStreams && params.type === "audio"
            ? activeInfo.audioFormats.find(
                (format) =>
                  format.format === params.format &&
                  (params.format === "m4a" ||
                    format.bitrate === Number.parseInt(params.quality, 10))
              ) ||
              activeInfo.audioFormats.find((format) => format.format === params.format) ||
              null
            : null;
        const streams: { video?: string | null; audio?: string | null } | undefined = useFallbackStreams
          ? params.type === "video"
            ? {
                video: selectedVideo?.streamUrl || null,
                audio: selectedVideo?.audioStreamUrl || null,
              }
            : { audio: selectedAudio?.url || null }
          : undefined;

        if (useFallbackStreams && !(params.type === "video" ? streams?.video : streams?.audio)) {
          throw new Error(
            "The backup source didn't provide a stream for that quality. Pick another option and try again."
          );
        }

        const started = await api.startDownload({
          url: activeInfo.url,
          title: activeInfo.title,
          thumbnail: activeInfo.thumbnail,
          platform: activeInfo.platform,
          type: params.type,
          height: params.type === "video" ? params.height : 0,
          quality: params.quality,
          format: params.format,
          direct: activeInfo.direct,
          duration: activeInfo.duration,
          streams,
          audioTrackId: activeInfo.selectedAudioTrackId || null,
          audioLanguage: activeAudioTrack?.language || null,
        });
        setJob(started);
        setStage("downloading");
        poll(started.id, activeInfo, params);
      } catch (err) {
        const message =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "We couldn't start that download.";
        setError(message);
        setStage("error");
        toast.error(message);
      }
    },
    [info, poll, revokeClientBlob, runOnDevice, stopPolling]
  );

  const cancel = useCallback(async () => {
    if (clientAbort.current) {
      clientAbort.current.abort();
      clientAbort.current = null;
      setJob(null);
      setStage(info ? "ready" : "idle");
      toast("Download cancelled.", { icon: "⏹" });
      return;
    }

    if (!job) return;
    stopPolling();
    try {
      await api.cancel(job.id);
      toast("Download cancelled.", { icon: "⏹" });
    } catch {
      /* session may already be gone */
    }
    setJob(null);
    setStage(info ? "ready" : "idle");
  }, [info, job, stopPolling]);

  const reset = useCallback(() => {
    stopPolling();
    clientAbort.current?.abort();
    clientAbort.current = null;
    revokeClientBlob();
    requestId.current += 1;
    setStage("idle");
    setInfo(null);
    setJob(null);
    setError(null);
    setSourceUrl("");
    setAttempts([]);
    completedJob.current = null;
  }, [revokeClientBlob, stopPolling]);

  const retry = useCallback(() => {
    if (lastParams.current) {
      start(lastParams.current);
    } else if (sourceUrl) {
      fetchInfo(sourceUrl);
    }
  }, [fetchInfo, sourceUrl, start]);

  const redownload = useCallback(() => {
    if (job?.downloadUrl) {
      triggerBrowserDownload(job);
      toast.success("Saving your file again.");
    } else if (lastParams.current) {
      start(lastParams.current);
    }
  }, [job, start, triggerBrowserDownload]);

  return {
    stage,
    info,
    job,
    error,
    sourceUrl,
    attempts,
    via: info?.via ?? null,
    fetchInfo,
    start,
    cancel,
    reset,
    retry,
    redownload,
    triggerBrowserDownload,
  };
}
