import fs from "node:fs/promises";
import path from "node:path";
import {
  collectionContextName,
  normalizeContextType,
  parseSpotifyUri,
  readableContextType
} from "./contextLabel.js";
import { pickDevice } from "./deviceMatch.js";
import { syncConnectAccessToken } from "./connectTokenSync.js";

const SPOTIFY_API = "https://api.spotify.com/v1";
const SPOTIFY_ACCOUNTS = "https://accounts.spotify.com/api/token";
const DEVICE_LOOKUP_ATTEMPTS = 5;
const DEVICE_LOOKUP_DELAY_MS = 400;
// How long the last-seen playing device is trusted for commands.
const ACTIVE_DEVICE_TTL_MS = 10 * 60 * 1000;
// After a status check finds no speaker on this account, don't look again on
// every poll: accounts that have never used the speaker can't see it, and
// asking each poll burns the app's shared Spotify rate limit.
const DEVICE_MISS_TTL_MS = 2 * 60 * 1000;

export class SpotifyError extends Error {
  constructor(message, response, body) {
    super(message);
    this.name = "SpotifyError";
    this.status = response?.status;
    this.body = body;
  }
}

function isDeviceNotFound(error) {
  return error instanceof SpotifyError && error.status === 404 &&
    /device not found/i.test(error.body?.error?.message || error.message || "");
}

export function spotifyErrorMessage(error) {
  if (error?.code === "SPEAKER_NOT_LINKED") return error.message;
  if (!(error instanceof SpotifyError)) {
    return error?.message || "Unexpected error";
  }
  const spotifyMessage = error.body?.error?.message;
  if (spotifyMessage) {
    if (error.status === 429) return `Spotify rate limit: ${spotifyMessage}`;
    return spotifyMessage;
  }
  return error.message || "Spotify API request failed";
}

export class SpotifyClient {
  constructor({ config, tokenStore, fetchImpl = globalThis.fetch }) {
    this.config = config;
    this.tokenStore = tokenStore;
    this.fetch = fetchImpl;
    this.contextLabelCache = new Map();
    this.artistImageCache = new Map();
    this.trackSavedCache = new Map();
    this.rateLimitedUntil = 0;
  }

  get configured() {
    return Boolean(this.config.clientId && this.config.clientSecret);
  }

  async isAuthenticated() {
    const tokens = await this.tokenStore.read();
    return Boolean(tokens?.refresh_token);
  }

  async exchangeCode(code) {
    const tokens = await this.exchangeCodeTokens(code);
    await this.tokenStore.write(tokens);
    await this.syncConnectToken();
    return tokens;
  }

  // Swap an authorization code for tokens without storing them
  // (used when adding a family profile).
  async exchangeCodeTokens(code) {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: this.config.redirectUri
    });
    return this.normalizeTokens(await this.tokenRequest(body));
  }

  // The Spotify profile (id, name, picture) behind an access token.
  async fetchMe(accessToken) {
    if (this.rateLimitedUntil > Date.now()) throw new SpotifyError("Spotify rate limit: waiting");
    const response = await this.fetch(`${SPOTIFY_API}/me`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    const json = await readJson(response);
    if (!response.ok) throw new SpotifyError("Could not read the Spotify profile", response, json);
    const images = [...(json?.images || [])].sort((a, b) => (a.width || 0) - (b.width || 0));
    const image = images.find((img) => (img.width || 0) >= 120) || images[images.length - 1] || null;
    return { spotifyId: json.id, name: json.display_name || json.id, image: image?.url || null };
  }

  // Forget anything cached for the previous account after a profile switch.
  clearUserCaches() {
    this.homeCache = null;
    this.lastPlayback = null;
    this.deviceMissAt = 0;
    this.contextLabelCache.clear();
    this.trackSavedCache.clear();
  }

  async refresh() {
    // Remember whose tokens these are, so a profile switch mid-refresh
    // can't store one account's tokens under another.
    const owner = this.tokenStore.active ? (await this.tokenStore.active())?.id : null;
    const current = await this.tokenStore.read();
    if (!current?.refresh_token) {
      throw new SpotifyError("Spotify account is not authenticated");
    }
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: current.refresh_token
    });
    const next = await this.tokenRequest(body);
    const tokens = this.normalizeTokens({
      ...next,
      refresh_token: next.refresh_token || current.refresh_token
    });
    if (owner && this.tokenStore.writeFor) await this.tokenStore.writeFor(owner, tokens);
    else await this.tokenStore.write(tokens);
    return tokens;
  }

  async tokenRequest(body) {
    if (!this.configured) {
      throw new SpotifyError("Spotify client credentials are not configured");
    }
    const response = await this.fetch(SPOTIFY_ACCOUNTS, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(
          `${this.config.clientId}:${this.config.clientSecret}`
        ).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body
    });
    const json = await readJson(response);
    if (!response.ok) {
      throw new SpotifyError("Spotify token request failed", response, json);
    }
    return json;
  }

  normalizeTokens(tokens) {
    return {
      ...tokens,
      expires_at: Date.now() + Number(tokens.expires_in || 3600) * 1000 - 60000
    };
  }

  async accessToken() {
    const tokens = await this.tokenStore.read();
    if (!tokens?.refresh_token) {
      throw new SpotifyError("Spotify account is not authenticated");
    }
    if (!tokens.access_token || Date.now() > Number(tokens.expires_at || 0)) {
      return (await this.refresh()).access_token;
    }
    return tokens.access_token;
  }

  async request(path, options = {}, retry = true) {
    // While Spotify has asked us to back off, don't send anything: every
    // extra request during the wait can extend it.
    const waitMs = this.rateLimitedUntil - Date.now();
    if (waitMs > 0) {
      throw new SpotifyError("Spotify rate limit", { status: 429 }, {
        error: { message: `too many requests, retrying in ${Math.ceil(waitMs / 1000)}s` }
      });
    }
    const token = await this.accessToken();
    const headers = {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    };
    const response = await this.fetch(`${SPOTIFY_API}${path}`, {
      ...options,
      headers
    });
    if (response.status === 401 && retry) {
      await this.refresh();
      return this.request(path, options, false);
    }
    if (response.status === 429) {
      const retryAfter = Number(response.headers?.get?.("retry-after"));
      const seconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 30;
      this.rateLimitedUntil = Date.now() + Math.min(seconds, 3600) * 1000;
      console.warn(`Spotify rate limit on ${path.split("?")[0]}; pausing for ${seconds}s`);
    }
    if (response.status === 204) return null;
    const json = await readJson(response);
    if (!response.ok) {
      throw new SpotifyError("Spotify API request failed", response, json);
    }
    return json;
  }

  async getQueue() {
    return this.request("/me/player/queue");
  }

  async getState() {
    let deviceId = await this.resolveDeviceId();
    let state = await this.requestPlayerState(deviceId);
    this.rememberPlayback(state);
    if (state === null && Date.now() - (this.deviceMissAt || 0) > DEVICE_MISS_TTL_MS) {
      // One quick look only: this runs on every poll.
      const device = await this.getTargetDevice({ allowWake: false, attempts: 1, checkState: false });
      if (!device?.id) this.deviceMissAt = Date.now();
      const nextId = device?.id || null;
      if (nextId && nextId !== deviceId) {
        deviceId = nextId;
        state = await this.requestPlayerState(deviceId);
      }
    }
    const labeled = await this.withContextLabel(state);
    // (The "liked" check was dropped: Spotify removed /me/tracks/contains for
    // development-mode apps, and every poll was spending a request on it.)
    return this.withArtistImages(labeled);
  }

  // Reads what the account is playing. (No device_id: Spotify's player-state
  // endpoint doesn't need one, and a speaker id this account can't see made the
  // status checks fail with a red "Device not found".)
  async requestPlayerState(_deviceId) {
    const params = new URLSearchParams({
      additional_types: "track,episode"
    });
    return this.request(`/me/player?${params}`);
  }

  async resolveDeviceId() {
    const cached = await this.readDeviceCache();
    if (cached?.id) return cached.id;
    if (Date.now() - (this.deviceMissAt || 0) < DEVICE_MISS_TTL_MS) return null;
    const device = await this.getTargetDevice({ allowWake: false, attempts: 1, checkState: false });
    if (!device?.id) this.deviceMissAt = Date.now();
    return device?.id || null;
  }

  // Whatever device the account is playing on right now (the computer, a
  // phone, the speaker...), as seen by the last state check. Controls go
  // there; only when nothing is playing do they go to the configured speaker.
  rememberPlayback(state) {
    this.lastPlayback = state?.device?.id && state.device.is_active !== false
      ? { device: state.device, at: Date.now() }
      : null;
  }

  activeDevice() {
    const last = this.lastPlayback;
    if (!last || Date.now() - last.at > ACTIVE_DEVICE_TTL_MS) return null;
    return last.device;
  }

  async playerRequest(path, options = {}) {
    const active = this.activeDevice();
    if (active) {
      const separator = path.includes("?") ? "&" : "?";
      try {
        return await this.request(
          `${path}${separator}${new URLSearchParams({ device_id: active.id })}`,
          options
        );
      } catch (error) {
        // That device has gone away: fall back to the speaker.
        if (!(error instanceof SpotifyError) || error.status !== 404) throw error;
        this.lastPlayback = null;
      }
    }
    return this.homeRequest(path, options);
  }

  async homeRequest(path, options = {}) {
    let deviceId = await this.resolveDeviceId();
    if (!deviceId) {
      const device = await this.getTargetDevice({ allowWake: true });
      deviceId = device?.id || null;
    }
    if (!deviceId) throw await this.speakerNotLinkedError();
    const params = new URLSearchParams({ device_id: deviceId });
    const separator = path.includes("?") ? "&" : "?";
    return this.toSpeaker(() => this.request(`${path}${separator}${params}`, options));
  }

  // Runs a request aimed at the speaker. If this account can't reach it
  // ("Device not found"), forget the saved id and explain how to link it.
  async toSpeaker(send) {
    try {
      return await send();
    } catch (error) {
      if (!isDeviceNotFound(error)) throw error;
      await this.forgetDeviceCache();
      throw await this.speakerNotLinkedError();
    }
  }

  // Spotify only lists a speaker for accounts that have connected to it from
  // a Spotify app. Say what to do instead of "device not found".
  async speakerNotLinkedError() {
    const profile = this.tokenStore.active ? await this.tokenStore.active() : null;
    const name = profile?.name && profile.name !== "Spotify account" ? profile.name : null;
    const speaker = this.config.deviceName || "speaker";
    const error = new SpotifyError(
      name
        ? `The ${speaker} isn't linked to ${name}'s Spotify yet. On a phone signed in to Spotify as ${name}, play any song and pick the ${speaker} once. Then try again here.`
        : `The ${speaker} isn't linked to this Spotify account yet. On a phone signed in to this account, play any song in Spotify and pick the ${speaker} once. Then try again here.`
    );
    error.status = 404;
    error.code = "SPEAKER_NOT_LINKED";
    return error;
  }

  async withTrackSaved(state) {
    const id = state?.item?.id;
    if (!id || state.item.type === "episode") return state;

    let saved = this.trackSavedCache.get(id);
    if (saved === undefined) {
      try {
        const result = await this.request(
          `/me/tracks/contains?ids=${encodeURIComponent(id)}`
        );
        saved = Boolean(result?.[0]);
        this.trackSavedCache.set(id, saved);
      } catch (_error) {
        return state;
      }
    }

    return { ...state, item: { ...state.item, saved } };
  }

  async isTrackSaved(id) {
    if (this.trackSavedCache.has(id)) {
      return this.trackSavedCache.get(id);
    }
    const result = await this.request(
      `/me/tracks/contains?ids=${encodeURIComponent(id)}`
    );
    const saved = Boolean(result?.[0]);
    this.trackSavedCache.set(id, saved);
    return saved;
  }

  saveTrack(id) {
    this.trackSavedCache.set(id, true);
    return this.request(`/me/tracks?ids=${encodeURIComponent(id)}`, {
      method: "PUT"
    });
  }

  removeTrack(id) {
    this.trackSavedCache.set(id, false);
    return this.request(`/me/tracks?ids=${encodeURIComponent(id)}`, {
      method: "DELETE"
    });
  }

  async withArtistImages(state) {
    const artistId = state?.item?.artists?.[0]?.id;
    if (!artistId) return state;

    let images = this.artistImageCache.get(artistId);
    if (!images) {
      try {
        const artist = await this.artist(artistId);
        images = artist?.images || null;
        if (images?.length) this.artistImageCache.set(artistId, images);
      } catch (_error) {
        images = null;
      }
      if (!images?.length) this.artistImageCache.set(artistId, []);
    }

    if (!images?.length) return state;
    const artists = state.item.artists.map((artist, index) =>
      index === 0 ? { ...artist, images } : artist
    );
    return { ...state, item: { ...state.item, artists } };
  }

  async withContextLabel(state) {
    if (!state?.context?.uri) return state;
    const label = await this.resolveContextLabel(state.context);
    return label ? { ...state, context_label: label } : state;
  }

  async resolveContextLabel(context) {
    const uri = context?.uri;
    if (!uri) return null;
    if (this.contextLabelCache.has(uri)) {
      return this.contextLabelCache.get(uri);
    }

    const type = readableContextType(context.type);
    let name = collectionContextName(uri);

    if (!name) {
      const resource = parseSpotifyUri(uri);
      const kind = normalizeContextType(resource?.kind || context.type);
      try {
        if (kind === "playlist" && resource?.id) {
          name = (await this.request(
            `/playlists/${encodeURIComponent(resource.id)}?fields=name`
          ))?.name;
        } else if (kind === "album" && resource?.id) {
          name = (await this.album(resource.id))?.name;
        } else if (kind === "artist" && resource?.id) {
          name = (await this.artist(resource.id))?.name;
        }
      } catch (_error) {
        name = null;
      }
    }

    if (!name) {
      // Remember the miss too, so a context we can't name isn't looked up on
      // every poll.
      this.contextLabelCache.set(uri, null);
      return null;
    }
    const label = { type, name };
    this.contextLabelCache.set(uri, label);
    return label;
  }

  async getDevices() {
    return this.request("/me/player/devices");
  }

  // Every Spotify Connect device the account can see, for the "Play on" screen.
  async listDevices() {
    const devices = (await this.getDevices())?.devices || [];
    const home = pickDevice(devices, this.config.deviceName);
    return devices.map((device) => ({
      id: device.id,
      name: device.name,
      type: device.type,
      is_active: Boolean(device.is_active),
      is_restricted: Boolean(device.is_restricted),
      volume_percent: device.volume_percent,
      home: Boolean(home && home.id === device.id)
    }));
  }

  // Move playback to the chosen device, keeping it playing.
  async transferTo(id) {
    const devices = (await this.getDevices())?.devices || [];
    const device = devices.find((d) => d.id === id);
    if (!device) throw new SpotifyError("That device isn't available any more. Open Spotify on it and try again.");
    try {
      await this.request("/me/player", {
        method: "PUT",
        body: JSON.stringify({ device_ids: [device.id], play: true })
      });
    } catch (error) {
      if (isDeviceNotFound(error)) throw new SpotifyError(`${device.name} didn't answer. Open Spotify on it (or pick it once from a phone signed in to this account) and try again.`);
      throw error;
    }
    this.lastPlayback = { device: { ...device, is_active: true }, at: Date.now() };
    const home = pickDevice([device], this.config.deviceName);
    if (home?.id) await this.saveDeviceCache(home);
    return { id: device.id, name: device.name, type: device.type };
  }

  async getTargetDevice({
    allowWake = true,
    attempts = DEVICE_LOOKUP_ATTEMPTS,
    checkState = true
  } = {}) {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const data = await this.getDevices();
      const device = pickDevice(data?.devices, this.config.deviceName);
      if (device?.id) {
        this.deviceMissAt = 0;
        await this.saveDeviceCache(device);
        return device;
      }
      if (attempt < attempts - 1) {
        await sleep(DEVICE_LOOKUP_DELAY_MS);
      }
    }

    // Read the raw player state here, not getState(): getState() calls back
    // into this method, and for an account that can't see the speaker the
    // two kept calling each other until Spotify rate-limited the app.
    if (checkState) {
      const state = await this.requestPlayerState(null);
      const fromState = pickDevice(
        state?.device ? [state.device] : [],
        this.config.deviceName
      );
      if (fromState?.id) {
        await this.saveDeviceCache(fromState);
        return fromState;
      }
    }

    const cached = await this.readDeviceCache();
    if (cached?.id) {
      return cached;
    }

    if (allowWake) {
      const woke = await this.syncConnectToken();
      if (woke) {
        return this.getTargetDevice({ allowWake: false });
      }
    }

    return null;
  }

  async transferToDevice({ play = false } = {}) {
    let device = await this.getTargetDevice();
    if (!device?.id) throw await this.speakerNotLinkedError();

    try {
      await this.request("/me/player", {
        method: "PUT",
        body: JSON.stringify({ device_ids: [device.id], play })
      });
      await this.saveDeviceCache(device);
      return device;
    } catch (error) {
      if (!(error instanceof SpotifyError) || error.status !== 404) {
        throw error;
      }
      await this.forgetDeviceCache();
      device = await this.getTargetDevice({ allowWake: true });
      if (!device?.id) throw await this.speakerNotLinkedError();
      const retry = device;
      await this.toSpeaker(() => this.request("/me/player", {
        method: "PUT",
        body: JSON.stringify({ device_ids: [retry.id], play })
      }));
      await this.saveDeviceCache(device);
      return device;
    }
  }

  async syncConnectToken() {
    try {
      const token = await this.accessToken();
      return syncConnectAccessToken(token, this.config.connectTokenPath);
    } catch (_error) {
      return false;
    }
  }

  // The speaker's id is kept per profile: each Spotify account sees its
  // own device list, so one account's cached id is wrong for another.
  async profileKey() {
    if (!this.tokenStore.active) return "default";
    return (await this.tokenStore.active())?.id || "default";
  }

  async readDeviceCacheFile() {
    try {
      const body = await fs.readFile(this.config.deviceCachePath, "utf8");
      const cached = JSON.parse(body);
      // Older files held one device for whichever account saved it; ignore.
      return cached?.byProfile ? cached : { byProfile: {} };
    } catch (error) {
      if (error.code === "ENOENT") return { byProfile: {} };
      throw error;
    }
  }

  async readDeviceCache() {
    if (!this.config.deviceCachePath) return null;
    const file = await this.readDeviceCacheFile();
    const cached = file.byProfile[await this.profileKey()];
    return cached?.id ? cached : null;
  }

  async forgetDeviceCache() {
    if (!this.config.deviceCachePath) return;
    const file = await this.readDeviceCacheFile();
    const key = await this.profileKey();
    if (!file.byProfile[key]) return;
    delete file.byProfile[key];
    try {
      await fs.writeFile(this.config.deviceCachePath, JSON.stringify(file, null, 2), { mode: 0o600 });
    } catch (_error) {
      // best effort
    }
  }

  async saveDeviceCache(device) {
    if (!this.config.deviceCachePath || !device?.id) return;
    const file = await this.readDeviceCacheFile();
    file.byProfile[await this.profileKey()] = {
      id: device.id,
      name: device.name,
      saved_at: Date.now()
    };
    await fs.mkdir(path.dirname(this.config.deviceCachePath), {
      recursive: true,
      mode: 0o700
    });
    await fs.writeFile(
      this.config.deviceCachePath,
      JSON.stringify(file, null, 2),
      { mode: 0o600 }
    );
  }

  async play({ uri, contextUri, offset, positionMs } = {}) {
    const payload = {};
    if (contextUri) payload.context_uri = contextUri;
    if (uri) payload.uris = [uri];
    if (offset) payload.offset = offset;
    if (Number.isFinite(positionMs)) payload.position_ms = positionMs;
    // Keep playing wherever the music already is (computer, phone...).
    const active = this.activeDevice();
    if (active) {
      try {
        await this.request(`/me/player/play?device_id=${encodeURIComponent(active.id)}`, {
          method: "PUT",
          body: JSON.stringify(payload)
        });
        return active;
      } catch (error) {
        if (!(error instanceof SpotifyError) || error.status !== 404) throw error;
        this.lastPlayback = null;
      }
    }
    const device = await this.transferToDevice({ play: false });
    await this.toSpeaker(() => this.request(`/me/player/play?device_id=${encodeURIComponent(device.id)}`, {
      method: "PUT",
      body: JSON.stringify(payload)
    }));
    return device;
  }

  pause() {
    return this.playerRequest("/me/player/pause", { method: "PUT" });
  }

  next() {
    return this.playerRequest("/me/player/next", { method: "POST" });
  }

  previous() {
    return this.playerRequest("/me/player/previous", { method: "POST" });
  }

  seek(positionMs) {
    return this.playerRequest(`/me/player/seek?position_ms=${positionMs}`, {
      method: "PUT"
    });
  }

  shuffle(state) {
    return this.playerRequest(`/me/player/shuffle?state=${Boolean(state)}`, {
      method: "PUT"
    });
  }

  repeat(state) {
    return this.playerRequest(
      `/me/player/repeat?state=${encodeURIComponent(state)}`,
      { method: "PUT" }
    );
  }

  volume(percent) {
    return this.playerRequest(`/me/player/volume?volume_percent=${percent}`, {
      method: "PUT"
    });
  }

  // The home screen (playlists, recently played, top tracks/artists) changes
  // slowly, so it is kept for 10 minutes. Browser restarts and screen
  // changes then cost no Spotify requests.
  async browseHome() {
    const HOME_TTL_MS = 10 * 60 * 1000;
    if (this.homeCache && Date.now() - this.homeCache.at < HOME_TTL_MS) {
      return this.homeCache.data;
    }
    const data = await this.fetchHome();
    this.homeCache = { at: Date.now(), data };
    return data;
  }

  async fetchHome() {
    const [playlists, recent, topTracks, topArtists] = await Promise.all([
      this.request("/me/playlists?limit=20"),
      this.request("/me/player/recently-played?limit=12"),
      this.request("/me/top/tracks?limit=12&time_range=medium_term"),
      this.request("/me/top/artists?limit=12&time_range=medium_term")
    ]);
    return { playlists, recent, topTracks, topArtists };
  }

  search(query, type = "track,album,playlist,artist", limit = 10) {
    const params = new URLSearchParams({ q: query, type, limit: String(limit) });
    return this.request(`/search?${params}`);
  }

  // Since Spotify's February 2026 changes, a playlist's songs are under
  // "items" (each row's song under "item"), and only for playlists the
  // signed-in user owns or collaborates on. Older responses used
  // "tracks"/"track"; both shapes are handled. Returns the playlist plus
  // songList (up to MAX_PLAYLIST_SONGS) and songsHidden when Spotify won't
  // share the songs.
  async playlist(id) {
    const MAX_PLAYLIST_SONGS = 300;
    const playlistId = encodeURIComponent(id);
    const data = await this.request(`/playlists/${playlistId}`);
    let page = data?.items && !Array.isArray(data.items) ? data.items : data?.tracks;
    if (!page?.items) {
      // Not embedded: ask the items endpoint directly (403 if not allowed).
      page = await this.request(`/playlists/${playlistId}/items?limit=50`).catch(() => null);
    }
    const rows = [...(page?.items || [])];
    let next = page?.next || null;
    let pages = 0;
    while (next && rows.length < MAX_PLAYLIST_SONGS && pages < 5) {
      pages += 1;
      const path = next.startsWith(SPOTIFY_API) ? next.slice(SPOTIFY_API.length) : null;
      if (!path) break;
      try {
        const more = await this.request(path);
        rows.push(...(more?.items || []));
        next = more?.next || null;
      } catch (_error) {
        break;
      }
    }
    const songList = rows
      .map((row) => row?.item || row?.track)
      .filter((song) => song && song.uri && !song.is_local)
      .slice(0, MAX_PLAYLIST_SONGS);
    const total = page?.total ?? null;
    return {
      ...data,
      songList,
      songTotal: total,
      songsHidden: songList.length === 0 && total !== 0
    };
  }

  album(id) {
    return this.request(`/albums/${encodeURIComponent(id)}`);
  }

  artist(id) {
    return this.request(`/artists/${encodeURIComponent(id)}`);
  }

  async artistDetail(id) {
    const market = encodeURIComponent(this.config.market || "US");
    const artistId = encodeURIComponent(id);
    // Top tracks was removed for development-mode apps in February 2026, and
    // albums may be limited: don't let either break the artist page.
    const [artist, albums, topTracks] = await Promise.all([
      this.artist(id),
      this.request(
        `/artists/${artistId}/albums?include_groups=album,single&limit=10&market=${market}`
      ).catch(() => null),
      this.request(`/artists/${artistId}/top-tracks?market=${market}`).catch(() => null)
    ]);
    return {
      ...artist,
      albums: dedupeById(albums?.items || []),
      topTracks: topTracks?.tracks || []
    };
  }
}

function dedupeById(items) {
  const seen = new Set();
  return items.filter((item) => {
    if (!item?.id || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

async function readJson(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (_error) {
    return { raw: text };
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
