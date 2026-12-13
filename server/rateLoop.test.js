import { describe, expect, it } from "vitest";
import { SpotifyClient } from "./spotifyClient.js";

// A family member's account: nothing playing, and the player's speaker isn't
// in their device list.
function otherAccountClient(cacheId = "main-user-speaker") {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (calls.length > 200) throw new Error("runaway: over 200 requests");
    const u = String(url);
    const json = u.includes("/me/player/devices") ? { devices: [{ id: "phone", name: "Phone", type: "Smartphone" }] } : null;
    return { ok: true, status: json ? 200 : 204, headers: { get: () => null }, text: async () => (json ? JSON.stringify(json) : "") };
  };
  const tokenStore = { read: async () => ({ access_token: "a", refresh_token: "r", expires_at: Date.now() + 3600e3 }), write: async () => {} };
  const client = new SpotifyClient({ config: { clientId: "x", clientSecret: "y", deviceName: "Kiosk", deviceCachePath: "" }, tokenStore, fetchImpl });
  client.readDeviceCache = async () => (cacheId ? { id: cacheId } : null);
  client.saveDeviceCache = async () => {};
  return { client, calls };
}

describe("an account that can't see the speaker", () => {
  it("doesn't loop on Spotify when nothing is playing", async () => {
    const { client, calls } = otherAccountClient();
    await client.getState();
    expect(calls.length).toBeLessThan(5);
  }, 20000);
});

describe("polling an account that can't see the speaker", () => {
  it("only looks for the speaker once every couple of minutes", async () => {
    const { client, calls } = otherAccountClient(null);
    await client.getState();
    const first = calls.length;
    await client.getState();
    await client.getState();
    expect(calls.length - first).toBe(2); // just the player state each time
  });
});

describe("device cache", () => {
  it("keeps a separate speaker id for each profile", async () => {
    const fs = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "kiosk-"));
    let active = "parent";
    const tokenStore = { read: async () => null, active: async () => ({ id: active }) };
    const client = new SpotifyClient({ config: { deviceCachePath: path.join(dir, "d.json") }, tokenStore });
    await client.saveDeviceCache({ id: "spk-parent", name: "Kiosk" });
    active = "child";
    expect(await client.readDeviceCache()).toBeNull();
    await client.saveDeviceCache({ id: "spk-child", name: "Kiosk" });
    active = "parent";
    expect((await client.readDeviceCache()).id).toBe("spk-parent");
  });
});
