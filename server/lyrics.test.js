import fs from "node:fs/promises";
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
        { trackName: "Song", artistName: "Band", duration: 260, syncedLyrics: "[00:01.00]Wrong" },
        { trackName: "Song", artistName: "Band", duration: 201, plainLyrics: "Plain only" },
        { trackName: "Song (Live)", artistName: "Band", duration: 199, syncedLyrics: "[00:02.00]Right" }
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

  it("doesn't take another song's lyrics from search", async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes("/get?")) return json({}, 404);
      return json([
        { trackName: "Songbird", artistName: "Band", duration: 200, syncedLyrics: "[00:01.00]Wrong title" },
        { trackName: "Song", artistName: "Someone Else", duration: 200, syncedLyrics: "[00:01.00]Wrong artist" }
      ]);
    });
    const svc = new LyricsService({ cachePath: cachePath(), fetchImpl });
    expect(await svc.get(song)).toBeNull();
  });

  it("doesn't match everything when the title is only brackets", async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes("/get?")) return json({}, 404);
      return json([{ trackName: "Totally different", artistName: "Band", duration: 200, plainLyrics: "Nope" }]);
    });
    const svc = new LyricsService({ cachePath: cachePath(), fetchImpl });
    expect(await svc.get({ ...song, id: "intro", track: "(Intro)" })).toBeNull();
  });

  it("keeps both songs when two are looked up at once", async () => {
    const file = cachePath();
    const fetchImpl = vi.fn(async () => json({ plainLyrics: "Words" }));
    const svc = new LyricsService({ cachePath: file, fetchImpl });
    await Promise.all([svc.get(song), svc.get({ ...song, id: "t2", track: "Other" })]);
    const cache = await svc.load();
    expect(Object.keys(cache).sort()).toEqual(["t1", "t2"]);
  });

  it("copes with a cache file that holds null", async () => {
    const file = cachePath();
    await fs.writeFile(file, "null");
    const fetchImpl = vi.fn(async () => json({ plainLyrics: "Words" }));
    const svc = new LyricsService({ cachePath: file, fetchImpl });
    expect(await svc.get(song)).toEqual({ plain: "Words" });
  });
});
