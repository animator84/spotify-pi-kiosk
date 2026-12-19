import { describe, expect, it, vi } from "vitest";
import { SpotifyClient, SpotifyError, spotifyErrorMessage } from "./spotifyClient.js";

describe("SpotifyClient", () => {
  it("refreshes expired tokens and preserves the refresh token", async () => {
    const store = memoryStore({
      refresh_token: "refresh",
      access_token: "old",
      expires_at: 1
    });
    const fetchImpl = vi.fn(async (url, options = {}) => {
      if (String(url).includes("accounts.spotify.com")) {
        return response({ access_token: "new", expires_in: 3600 });
      }
      if (String(url).includes("/me/player/devices")) {
        return response({ devices: [{ id: "pi-device", name: "raspotify (lofthub)" }] });
      }
      if (String(url).includes("/me/player/pause") && options.method === "PUT") {
        return response(null, 204);
      }
      return response(null, 204);
    });
    const client = new SpotifyClient({
      config: config(),
      tokenStore: store,
      fetchImpl
    });

    await client.pause();

    expect(store.value.access_token).toBe("new");
    expect(store.value.refresh_token).toBe("refresh");
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining("/me/player/pause?device_id=pi-device"),
      expect.objectContaining({ method: "PUT" })
    );
  });

  it("transfers playback before starting a track on the Pi", async () => {
    const calls = [];
    const store = memoryStore({
      refresh_token: "refresh",
      access_token: "access",
      expires_at: Date.now() + 100000
    });
    const fetchImpl = vi.fn(async (url, options = {}) => {
      calls.push({ url: String(url), options });
      if (String(url).includes("/me/player/devices")) {
        return response({ devices: [{ id: "pi-device", name: "raspotify (lofthub)" }] });
      }
      return response(null, 204);
    });
    const client = new SpotifyClient({
      config: config(),
      tokenStore: store,
      fetchImpl
    });

    await client.play({ uri: "spotify:track:123" });

    expect(calls.some((call) => call.url.endsWith("/me/player"))).toBe(true);
    expect(calls.some((call) => call.url.includes("/me/player/play?device_id=pi-device"))).toBe(true);
  });

  it("adds artist images to playback state for the backdrop", async () => {
    const store = memoryStore({
      refresh_token: "refresh",
      access_token: "access",
      expires_at: Date.now() + 100000
    });
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes("/me/player/devices")) {
        return response({ devices: [{ id: "pi-device", name: "raspotify (lofthub)" }] });
      }
      if (/\/me\/player\?/.test(String(url))) {
        return response({
          item: {
            artists: [{ id: "artist-1", name: "Sinatra" }],
            album: { images: [{ url: "https://album.jpg", width: 640 }] }
          }
        });
      }
      if (String(url).includes("/artists/artist-1")) {
        return response({
          images: [{ url: "https://artist.jpg", width: 640 }]
        });
      }
      return response(null, 204);
    });
    const client = new SpotifyClient({
      config: config(),
      tokenStore: store,
      fetchImpl
    });

    const state = await client.getState();

    expect(state.item.artists[0].images[0].url).toBe("https://artist.jpg");
    // The state check never names a device (a speaker id the account can't
    // see made it fail with "Device not found").
    expect(fetchImpl.mock.calls.some(([callUrl]) =>
      /\/me\/player\?.*device_id/.test(String(callUrl))
    )).toBe(false);
  });

  it("targets pause commands at the Pi device", async () => {
    const store = memoryStore({
      refresh_token: "refresh",
      access_token: "access",
      expires_at: Date.now() + 100000,
      deviceCachePath: ""
    });
    const fetchImpl = vi.fn(async (url, options = {}) => {
      if (String(url).includes("/me/player/devices")) {
        return response({ devices: [{ id: "pi-device", name: "raspotify (lofthub)" }] });
      }
      if (String(url).includes("/me/player/pause") && options.method === "PUT") {
        return response(null, 204);
      }
      return response(null, 204);
    });
    const client = new SpotifyClient({
      config: config(),
      tokenStore: store,
      fetchImpl
    });

    await client.pause();

    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining("/me/player/pause?device_id=pi-device"),
      expect.objectContaining({ method: "PUT" })
    );
  });
});

function config() {
  return {
    clientId: "id",
    clientSecret: "secret",
    redirectUri: "http://127.0.0.1/callback",
    deviceName: "raspotify (lofthub)",
    deviceCachePath: "",
    connectTokenPath: ""
  };
}

function memoryStore(value) {
  return {
    value,
    async read() {
      return this.value;
    },
    async write(next) {
      this.value = next;
    }
  };
}

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body ? JSON.stringify(body) : "")
  };
}

describe("artistDetail", () => {
  it("loads albums and top tracks together", async () => {
    const fetchImpl = vi.fn(async (url) => {
      const path = String(url);
      if (path.endsWith("/artists/a1")) {
        return response({ id: "a1", name: "Sinatra", uri: "spotify:artist:a1", images: [] });
      }
      if (path.includes("/artists/a1/albums")) {
        return response({
          items: [
            { id: "al-1", name: "Cycles", uri: "spotify:album:al-1" },
            { id: "al-1", name: "Cycles", uri: "spotify:album:al-1" }
          ]
        });
      }
      if (path.includes("/artists/a1/top-tracks")) {
        return response({
          tracks: [{ id: "t-1", name: "My Way", uri: "spotify:track:t-1" }]
        });
      }
      return response(null, 404);
    });
    const client = new SpotifyClient({
      config: { ...config(), market: "US" },
      tokenStore: memoryStore({
        refresh_token: "refresh",
        access_token: "access",
        expires_at: Date.now() + 100000
      }),
      fetchImpl
    });

    const detail = await client.artistDetail("a1");

    expect(detail.name).toBe("Sinatra");
    expect(detail.albums).toHaveLength(1);
    expect(detail.topTracks).toHaveLength(1);
  });
});

describe("spotifyErrorMessage", () => {
  it("returns Spotify API messages for clients", () => {
    const error = new SpotifyError("Spotify API request failed", { status: 403 }, {
      error: { status: 403, message: "Player command failed: Restriction violated" }
    });
    expect(spotifyErrorMessage(error)).toBe("Player command failed: Restriction violated");
  });

  it("prefixes rate limit errors", () => {
    const error = new SpotifyError("Spotify API request failed", { status: 429 }, {
      error: { status: 429, message: "API rate limit exceeded" }
    });
    expect(spotifyErrorMessage(error)).toBe("Spotify rate limit: API rate limit exceeded");
  });
});

describe("following the device that is playing", () => {
  function setup({ goneDevice = null } = {}) {
    const calls = [];
    const fetchImpl = vi.fn(async (url, options = {}) => {
      const u = String(url);
      calls.push({ url: u, options });
      if (u.includes("/me/player/devices")) {
        return response({
          devices: [
            { id: "pi-device", name: "raspotify (lofthub)", type: "Speaker" },
            { id: "pc", name: "My PC", type: "Computer", is_active: true }
          ]
        });
      }
      if (goneDevice && u.includes(`device_id=${goneDevice}`)) {
        return response({ error: { status: 404, message: "Device not found" } }, 404);
      }
      if (/\/me\/player\?/.test(u) && !options.method) {
        return response({ is_playing: true, device: { id: "pc", name: "My PC", type: "Computer", is_active: true } });
      }
      return response(null, 204);
    });
    const client = new SpotifyClient({
      config: config(),
      tokenStore: memoryStore({ refresh_token: "r", access_token: "a", expires_at: Date.now() + 100000 }),
      fetchImpl
    });
    return { client, calls };
  }

  it("sends controls to the computer when the computer is playing", async () => {
    const { client, calls } = setup();
    await client.getState();
    await client.next();
    expect(calls.some((c) => c.url.includes("/me/player/next?device_id=pc"))).toBe(true);
  });

  it("starts a song on the computer instead of moving it to the speaker", async () => {
    const { client, calls } = setup();
    await client.getState();
    await client.play({ uri: "spotify:track:1" });
    expect(calls.some((c) => c.url.includes("/me/player/play?device_id=pc"))).toBe(true);
    expect(calls.some((c) => c.url.endsWith("/me/player") && c.options.method === "PUT")).toBe(false);
  });

  it("falls back to the speaker when that device has gone", async () => {
    const { client, calls } = setup({ goneDevice: "pc" });
    await client.getState();
    await client.pause();
    expect(calls.some((c) => c.url.includes("/me/player/pause?device_id=pi-device"))).toBe(true);
  });

  it("lists devices and marks the player's own speaker", async () => {
    const { client } = setup();
    const devices = await client.listDevices();
    expect(devices.find((d) => d.home).id).toBe("pi-device");
    expect(devices.find((d) => d.is_active).id).toBe("pc");
  });
});

describe("speaker not linked to a profile", () => {
  it("explains how to link the speaker, by profile name", async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes("/me/player/devices")) return response({ devices: [{ id: "pc", name: "My PC", type: "Computer" }] });
      return response(null, 204);
    });
    const store = memoryStore({ refresh_token: "r", access_token: "a", expires_at: Date.now() + 100000 });
    store.active = async () => ({ id: "kid", name: "Child 1" });
    const client = new SpotifyClient({ config: config(), tokenStore: store, fetchImpl });
    await expect(client.play({ uri: "spotify:track:1" })).rejects.toMatchObject({
      code: "SPEAKER_NOT_LINKED",
      message: expect.stringContaining("isn't linked to Child 1's Spotify yet")
    });
  });
});

describe("speaker id this profile can't reach", () => {
  it("forgets the saved id and explains instead of 'Device not found'", async () => {
    const os = await import("node:os"); const pth = await import("node:path"); const fsp = await import("node:fs/promises");
    const cachePath = pth.join(os.tmpdir(), `dev-${Math.random()}.json`);
    await fsp.writeFile(cachePath, JSON.stringify({ byProfile: { kid: { id: "old-speaker", name: "raspotify (lofthub)" } } }));
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes("device_id=old-speaker")) return response({ error: { status: 404, message: "Device not found" } }, 404);
      if (String(url).includes("/me/player/devices")) return response({ devices: [] });
      return response(null, 204);
    });
    const store = memoryStore({ refresh_token: "r", access_token: "a", expires_at: Date.now() + 100000 });
    store.active = async () => ({ id: "kid", name: "Miya" });
    const client = new SpotifyClient({ config: { ...config(), deviceCachePath: cachePath }, tokenStore: store, fetchImpl });
    await expect(client.pause()).rejects.toMatchObject({ code: "SPEAKER_NOT_LINKED" });
    const saved = JSON.parse(await fsp.readFile(cachePath, "utf8"));
    expect(saved.byProfile.kid).toBeUndefined();
  });
});
