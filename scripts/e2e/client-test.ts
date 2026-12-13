import { toVideoInfo } from "/src/lib/invidious";
import { downloadInBrowser } from "/src/lib/clientDownload";
import type { VideoInfo } from "/src/lib/types";

interface Probe {
  done: boolean;
  steps: string[];
  result?: Record<string, unknown>;
  error?: string;
}

const win = window as unknown as { __clientTest: Probe };
win.__clientTest = { done: false, steps: [] };

const log = (message: string) => {
  win.__clientTest.steps.push(message);
  const node = document.getElementById("log");
  if (node) node.textContent += `${message}\n`;
};

const progressLog: string[] = [];

(async () => {
  try {
    const response = await fetch(
      "https://yt.chocolatemoo53.com/api/v1/videos/jNQXAC9IVRw?local=true",
      { headers: { accept: "application/json" } }
    );
    if (!response.ok) throw new Error(`metadata HTTP ${response.status}`);
    const payload = await response.json();
    const info: VideoInfo = toVideoInfo(
      payload,
      "https://www.youtube.com/watch?v=jNQXAC9IVRw",
      "https://yt.chocolatemoo53.com"
    );
    info.via = "invidious";

    const height = [...info.heights].sort((a, b) => a - b)[0];
    log(`heights=${info.heights.join(",")} via=${info.via} formats=${info.formats.length}`);

    const onProgress = (event: { percent: number; phase: string }) => {
      const line = `${Math.round(event.percent)}% ${event.phase}`;
      if (progressLog[progressLog.length - 1] !== line) progressLog.push(line);
    };

    const video = await downloadInBrowser(
      info,
      { type: "video", height, quality: `${height}p`, format: "mp4" },
      new AbortController().signal,
      onProgress
    );
    const videoHead = new Uint8Array(await video.blob.slice(0, 16).arrayBuffer());
    const videoMagic = String.fromCharCode(...videoHead.slice(4, 8));
    log(`video ${video.sizeBytes} bytes magic=${videoMagic}`);
    if (videoMagic !== "ftyp") throw new Error(`video is not MP4 (magic ${videoMagic})`);

    const audio = await downloadInBrowser(
      info,
      { type: "audio", height: 0, quality: "128 kbps", format: "mp3" },
      new AbortController().signal,
      onProgress
    );
    const audioHead = new Uint8Array(await audio.blob.slice(0, 4).arrayBuffer());
    log(
      `audio ${audio.sizeBytes} bytes header=${[...audioHead].map((b) => b.toString(16)).join(" ")}`
    );

    win.__clientTest.result = {
      video: { name: video.filename, size: video.sizeBytes, mime: video.mime, magic: videoMagic },
      audio: {
        name: audio.filename,
        size: audio.sizeBytes,
        mime: audio.mime,
        header: [...audioHead],
      },
      progress: progressLog.slice(-6),
    };
  } catch (error) {
    win.__clientTest.error = error instanceof Error ? error.message : String(error);
    log(`ERR ${win.__clientTest.error}`);
  } finally {
    win.__clientTest.done = true;
  }
})();
