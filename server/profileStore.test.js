import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_PROFILES, ProfileStore } from "./profileStore.js";

async function tempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "profiles-"));
}

describe("ProfileStore", () => {
  it("moves an old single-account tokens.json into the first profile", async () => {
    const dir = await tempDir();
    const legacy = path.join(dir, "tokens.json");
    await fs.writeFile(legacy, JSON.stringify({ refresh_token: "r1", access_token: "a1" }));
    const store = new ProfileStore(path.join(dir, "profiles.json"), legacy);
    expect((await store.read()).refresh_token).toBe("r1");
    expect(await store.list()).toEqual([{ id: "legacy", name: "Spotify account", image: null, active: true }]);
    await expect(fs.access(legacy)).rejects.toThrow();
  });

  it("adds, switches and removes profiles", async () => {
    const dir = await tempDir();
    const store = new ProfileStore(path.join(dir, "profiles.json"));
    await store.upsert({ spotifyId: "mum", name: "Mum", image: null, tokens: { refresh_token: "m" } }, { activate: true });
    const { isNew } = await store.upsert({ spotifyId: "kid", name: "Kid", image: null, tokens: { refresh_token: "k" } });
    expect(isNew).toBe(true);
    expect((await store.read()).refresh_token).toBe("m"); // adding doesn't switch

    await store.activate("kid");
    expect((await store.read()).refresh_token).toBe("k");

    // Signing in again refreshes the same profile instead of duplicating it.
    await store.upsert({ spotifyId: "kid", name: "Kiddo", image: null, tokens: { refresh_token: "k2" } });
    expect((await store.list()).map((p) => p.name)).toEqual(["Mum", "Kiddo"]);

    await store.remove("kid");
    expect((await store.active()).id).toBe("mum");

    const reloaded = new ProfileStore(path.join(dir, "profiles.json"));
    expect((await reloaded.read()).refresh_token).toBe("m");
  });

  it("keeps refreshed tokens with the profile that owned them", async () => {
    const dir = await tempDir();
    const store = new ProfileStore(path.join(dir, "profiles.json"));
    await store.upsert({ spotifyId: "a", name: "A", tokens: { refresh_token: "a" } }, { activate: true });
    await store.upsert({ spotifyId: "b", name: "B", tokens: { refresh_token: "b" } });
    await store.activate("b");
    await store.writeFor("a", { refresh_token: "a2" });
    expect((await store.read()).refresh_token).toBe("b");
    await store.activate("a");
    expect((await store.read()).refresh_token).toBe("a2");
  });

  it("refuses more than the Spotify development-mode limit", async () => {
    const dir = await tempDir();
    const store = new ProfileStore(path.join(dir, "profiles.json"));
    for (let i = 0; i < MAX_PROFILES; i += 1) {
      await store.upsert({ spotifyId: `u${i}`, name: `U${i}`, tokens: { refresh_token: "x" } });
    }
    await expect(
      store.upsert({ spotifyId: "extra", name: "Extra", tokens: { refresh_token: "x" } })
    ).rejects.toMatchObject({ code: "TOO_MANY_PROFILES" });
  });
});
