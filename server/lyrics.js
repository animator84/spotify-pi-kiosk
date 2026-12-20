import fs from "node:fs/promises";
import path from "node:path";

// Lyrics from LRCLIB (https://lrclib.net): free, no key, often time-synced.
// Results are cached on disk per Spotify track, misses included (retried after a week).

const LRCLIB = "https://lrclib.net/api";
const USER_AGENT = "spotify-pi-kiosk (https://github.com/animator84/spotify-pi-kiosk)";
const MISS_RETRY_MS = 7 * 24 * 3600 * 1000;
const MAX_ENTRIES = 1500;

export function parseLrc(text) {
  const lines = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    if (!stamps.length) continue;
    const words = raw.replace(/\[[^\]]*\]/g, "").replace(/<\d+:\d+(?:\.\d+)?>/g, "").replace(/\s+/g, " ").trim();
    for (const m of stamps) {
      const t = Math.round((Number(m[1]) * 60 + Number(m[2].replace(":", "."))) * 1000);
      lines.push({ t, text: words });
    }
  }
  return lines.sort((a, b) => a.t - b.t);
}

function toResult(record) {
  if (!record) return null;
  if (record.instrumental) return { instrumental: true };
  const synced = parseLrc(record.syncedLyrics);
  if (synced.length) return { synced };
  if (record.plainLyrics && record.plainLyrics.trim()) return { plain: record.plainLyrics.trim() };
  return null;
}

const norm = (s) => String(s || "").toLowerCase().normalize("NFKC").replace(/\s*[([].*?[)\]]\s*/g, " ").replace(/\s+-\s+.*$/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// Titles must match exactly once tidied up ("Song" is not "Songbird"). If
// tidying leaves nothing (a title like "(Intro)"), compare the raw text.
const sameText = (a, b) => {
  const na = norm(a); const nb = norm(b);
  if (!na || !nb) return String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
  return na === nb;
};
// Artists: one name containing the other is enough ("Beyoncé" / "Beyoncé, JAY-Z").
const sameArtist = (a, b) => {
  const na = norm(a); const nb = norm(b);
  if (!na || !nb) return false;
  return na.includes(nb) || nb.includes(na);
};

export class LyricsService {
  constructor({ cachePath, fetchImpl = fetch } = {}) {
    this.cachePath = cachePath;
    this.fetch = fetchImpl;
    this.cache = null;
    this.inflight = new Map();
    this.saveTimer = null;
  }

  // Reads the cache file once; lookups that arrive together share the read so
  // none of them ends up writing into a throwaway copy.
  load() {
    if (!this.loading) {
      this.loading = fs.readFile(this.cachePath, "utf8")
        .then((text) => JSON.parse(text))
        .catch(() => null)
        .then((data) => {
          this.cache = data && typeof data === "object" && !Array.isArray(data) ? data : {};
          return this.cache;
        });
    }
    return this.loading;
  }

  scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(async () => {
      const keys = Object.keys(this.cache);
      if (keys.length > MAX_ENTRIES) {
        keys.sort((a, b) => (this.cache[a].at || 0) - (this.cache[b].at || 0));
        for (const k of keys.slice(0, keys.length - MAX_ENTRIES)) delete this.cache[k];
      }
      try {
        await fs.mkdir(path.dirname(this.cachePath), { recursive: true });
        await fs.writeFile(this.cachePath, JSON.stringify(this.cache));
      } catch (_error) {
        // best effort
      }
    }, 2000);
  }

  async request(endpoint, params) {
    const url = `${LRCLIB}/${endpoint}?${new URLSearchParams(params)}`;
    const response = await this.fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(8000)
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`LRCLIB answered ${response.status}`);
    return response.json();
  }

  async lookup({ track, artist, album, durationMs }) {
    const duration = Math.round((durationMs || 0) / 1000);
    // 1. exact match (fast, uses title + artist + album + length)
    if (duration) {
      const exact = await this.request("get", { track_name: track, artist_name: artist, album_name: album || "", duration });
      const result = toResult(exact);
      if (result) return result;
    }
    // 2. search and pick the closest in length, preferring timed lyrics
    const list = (await this.request("search", { track_name: track, artist_name: artist })) || [];
    const candidates = list
      .filter((r) => sameText(r.trackName, track) && sameArtist(r.artistName, artist))
      .filter((r) => !duration || !r.duration || Math.abs(r.duration - duration) <= 4)
      .sort((a, b) => Number(Boolean(b.syncedLyrics)) - Number(Boolean(a.syncedLyrics))
        || Math.abs((a.duration || 0) - duration) - Math.abs((b.duration || 0) - duration));
    for (const r of candidates) {
      const result = toResult(r);
      if (result) return result;
    }
    return null;
  }

  async get({ id, track, artist, album, durationMs }) {
    if (!track || !artist) return null;
    const cache = await this.load();
    const key = id || `${norm(artist)}|${norm(track)}|${Math.round((durationMs || 0) / 1000)}`;
    const hit = cache[key];
    if (hit && (hit.lyrics || Date.now() - hit.at < MISS_RETRY_MS)) return hit.lyrics;
    if (this.inflight.has(key)) return this.inflight.get(key);
    const job = (async () => {
      try {
        const lyrics = await this.lookup({ track, artist, album, durationMs });
        cache[key] = { at: Date.now(), lyrics };
        this.scheduleSave();
        return lyrics;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, job);
    return job;
  }
}
