#!/usr/bin/env node
/**
 * Refresh the public Invidious seed list.
 *
 * Public instances are volatile: they disappear, disable `/api/v1`, or hide
 * behind Cloudflare. A browser-side request needs BOTH a working API and
 * `Access-Control-Allow-Origin`, so plain uptime is not enough.
 *
 * Usage:
 *   npm run probe:instances
 *
 * Prints a table plus a ready-to-paste `VITE_INVIDIOUS_INSTANCES=` line.
 */

const SEED = ["https://yt.chocolatemoo53.com"];
const SAMPLE_VIDEO = "jNQXAC9IVRw"; // "Me at the zoo" — always public
const TIMEOUT_MS = 8_000;
const FIELDS = "videoId,title,formatStreams,adaptiveFormats";

/**
 * Invidious proxies media through its own `/videoplayback`, which rejects
 * non-browser user agents with 403. Real browsers send their own UA, and the
 * backend job already sets a Chrome UA, so this only matters for this script.
 */
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

function normalize(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

async function getJson(url, timeoutMs = TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json", "user-agent": BROWSER_UA },
    });
    const text = await response.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    return { response, body };
  } finally {
    clearTimeout(timer);
  }
}

async function registryInstances() {
  try {
    const { response, body } = await getJson(
      "https://api.invidious.io/instances.json?sort_by=type,users",
      6_000
    );
    if (!response.ok || !Array.isArray(body)) return [];
    const hosts = [];
    for (const row of body) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const [host, meta] = row;
      if (!meta || typeof meta !== "object") continue;
      if (meta.type !== "https") continue;
      if (meta.monitor?.down === true) continue;
      // `cors: true` is what makes a browser request possible.
      if (meta.cors !== true) continue;
      const uri = normalize(typeof meta.uri === "string" ? meta.uri : `https://${host}`);
      if (isHttpUrl(uri)) hosts.push(uri);
    }
    return hosts;
  } catch {
    return [];
  }
}

async function probe(instance) {
  const started = Date.now();
  const endpoint = `${instance}/api/v1/videos/${SAMPLE_VIDEO}?fields=${FIELDS}&local=true`;
  const result = {
    instance,
    ok: false,
    status: null,
    cors: null,
    progressive: 0,
    adaptive: 0,
    error: null,
    ms: 0,
  };

  try {
    const { response, body } = await getJson(endpoint);
    result.status = response.status;
    result.cors = response.headers.get("access-control-allow-origin");

    if (!response.ok) {
      result.error = body?.error || `HTTP ${response.status}`;
      return result;
    }
    if (!body || typeof body.videoId !== "string") {
      result.error = body?.error || "invalid payload";
      return result;
    }

    result.progressive = Array.isArray(body.formatStreams) ? body.formatStreams.length : 0;
    result.adaptive = Array.isArray(body.adaptiveFormats) ? body.adaptiveFormats.length : 0;
    result.title = body.title ?? null;

    const stream = (body.adaptiveFormats || [])[0] || (body.formatStreams || [])[0];
    if (stream?.url) {
      result.streamHost = new URL(stream.url).hostname;
      try {
        const media = await fetch(stream.url, {
          headers: { Range: "bytes=0-0", "user-agent": BROWSER_UA },
        });
        result.mediaStatus = media.status;
        result.mediaCors = media.headers.get("access-control-allow-origin");
      } catch (error) {
        result.mediaError = String(error).slice(0, 80);
      }
    }

    result.ok = Boolean(result.cors) && (result.progressive + result.adaptive) > 0;
    return result;
  } catch (error) {
    result.error = String(error).slice(0, 120);
    return result;
  } finally {
    result.ms = Date.now() - started;
  }
}

function fmt(value) {
  const text = value === null || value === undefined || value === "" ? "—" : String(value);
  return text.length > 34 ? `${text.slice(0, 33)}…` : text;
}

async function main() {
  const extra = normalize(process.env.VITE_INVIDIOUS_INSTANCES)
    .split(",")
    .map(normalize)
    .filter((value) => value && isHttpUrl(value));

  const discovered = await registryInstances();
  const pool = [...new Set([...extra, ...SEED, ...discovered])];

  if (!pool.length) {
    console.error("No candidate instances found.");
    process.exitCode = 1;
    return;
  }

  console.log(`Probing ${pool.length} instance(s)…\n`);

  const results = [];
  for (const instance of pool) {
    const result = await probe(instance);
    results.push(result);
    const mark = result.ok ? "OK  " : "FAIL";
    console.log(
      `${mark} ${fmt(instance).padEnd(36)} ${String(result.status ?? "—").padEnd(4)} ` +
        `cors=${fmt(result.cors).padEnd(4)} prog=${result.progressive} adap=${result.adaptive} ` +
        `${result.ms}ms ${result.error ? `· ${fmt(result.error)}` : ""}`
    );
  }

  const usable = results.filter((result) => result.ok).map((result) => result.instance);
  console.log("\nUsable for browser-side requests:");

  if (!usable.length) {
    console.log("  (none — every tier will fall back to the backend)");
    process.exitCode = 1;
  } else {
    for (const instance of usable) console.log(`  ${instance}`);
    console.log(`\nVITE_INVIDIOUS_INSTANCES=${usable.join(",")}`);
  }

  const media = results.find((result) => result.ok && result.streamHost);
  if (media) {
    console.log(
      `\nProxied media check: ${media.streamHost} → HTTP ${media.mediaStatus ?? "—"}, ` +
        `Access-Control-Allow-Origin: ${media.mediaCors ?? "none"}` +
        (media.mediaError ? ` · ${media.mediaError}` : "")
    );
  }
}

void main();
