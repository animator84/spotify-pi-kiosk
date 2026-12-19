import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { LyricsService, parseLrc } from "./lyrics.js";

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

describe("parseLrc", () => {
  it("reads timed lines, including lines with several stamps", () => {
    const lines = parseLrc("[00:12.50]Hello\n[01:02.00][01:30.25]Chorus\nno stamp\n[00:20.00]");
    expect(lines).toEqual([
      { t: 12500, text: "Hello" },
      { t: 20000, text: "" },
      { t: 62000, text: "Chorus" },
      { t: 90250, text: "Chorus" }
    ]);
  });
});

describe("LyricsService", () => {
  const cachePath = () => path.join(os.tmpdir(), `lyrics-${Math.random()}.json`);
  const song = { id: "t1", track: "Song", artist: "Band", album: "LP", durationMs: 200000 };

  it("uses the exact match and caches it", async () => {
    const fetchImpl = vi.fn(async () => json({ syncedLyrics: "[00:01.00]Hi", plainLyrics: "Hi" }));
    const svc = new LyricsService({ cachePath: cachePath(), fetchImpl });
    expect(await svc.get(song)).toEqual({ synced: [{ t: 1000, text: "Hi" }] });
    await svc.get(song);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(String(fetchImpl.mock.calls[0][0])).toContain("/api/get?");
  });

  it("falls back to search, preferring timed lyrics of the right length", async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes("/get?")) return json({}, 404);
      return json([
        { trackName: "Song", duration: 260, syncedLyrics: "[00:01.00]Wrong" },
        { trackName: "Song", duration: 201, plainLyrics: "Plain only" },
        { trackName: "Song (Live)", duration: 199, syncedLyrics: "[00:02.00]Right" }
      ]);
    });
    const svc = new LyricsService({ cachePath: cachePath(), fetchImpl });
    expect(await svc.get(song)).toEqual({ synced: [{ t: 2000, text: "Right" }] });
  });

  it("remembers songs with no lyrics instead of asking again", async () => {
    const fetchImpl = vi.fn(async (url) => (String(url).includes("/get?") ? json({}, 404) : json([])));
    const svc = new LyricsService({ cachePath: cachePath(), fetchImpl });
    expect(await svc.get(song)).toBeNull();
    expect(await svc.get(song)).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(2);   // one get + one search, then cached
  });
});
