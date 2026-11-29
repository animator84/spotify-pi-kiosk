import fs from "node:fs/promises";
import path from "node:path";

// Family profiles: several Spotify accounts signed in on one player, one of
// them active. Stored in data/profiles.json next to the old tokens.json.
//
// read()/write()/clear() behave like the old single-account TokenStore, but
// for the active profile, so SpotifyClient doesn't need to know about
// profiles.

export const MAX_PROFILES = 5; // Spotify development-mode apps allow 5 users

export class ProfileStore {
  constructor(filePath, legacyTokenPath = null) {
    this.filePath = filePath;
    this.legacyTokenPath = legacyTokenPath;
    this.state = null;
  }

  async load() {
    if (this.state) return this.state;
    try {
      this.state = JSON.parse(await fs.readFile(this.filePath, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      this.state = { version: 1, activeId: null, profiles: [] };
      await this.migrateLegacy();
    }
    if (!Array.isArray(this.state.profiles)) this.state.profiles = [];
    return this.state;
  }

  // One-time move of a single-account tokens.json into the first profile.
  async migrateLegacy() {
    if (!this.legacyTokenPath) return;
    let tokens = null;
    try {
      tokens = JSON.parse(await fs.readFile(this.legacyTokenPath, "utf8"));
    } catch (_error) {
      return;
    }
    if (!tokens?.refresh_token) return;
    this.state.profiles.push({ id: "legacy", spotifyId: null, name: null, image: null, tokens });
    this.state.activeId = "legacy";
    await this.save();
    await fs.rename(this.legacyTokenPath, `${this.legacyTokenPath}.migrated`).catch(() => {});
  }

  async save() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    const tmp = `${this.filePath}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    await fs.rename(tmp, this.filePath);
  }

  async active() {
    const state = await this.load();
    return state.profiles.find((p) => p.id === state.activeId) || null;
  }

  // ----- TokenStore interface (active profile) -----
  async read() {
    return (await this.active())?.tokens || null;
  }

  async write(tokens) {
    const state = await this.load();
    let profile = await this.active();
    if (!profile) {
      profile = { id: `p${Date.now()}`, spotifyId: null, name: null, image: null, tokens: null };
      state.profiles.push(profile);
      state.activeId = profile.id;
    }
    profile.tokens = tokens;
    await this.save();
  }

  async writeFor(id, tokens) {
    const state = await this.load();
    const profile = state.profiles.find((p) => p.id === id);
    if (!profile) return;
    profile.tokens = tokens;
    await this.save();
  }

  // "Log out" removes the active profile.
  async clear() {
    const state = await this.load();
    if (state.activeId) await this.remove(state.activeId);
  }

  // ----- Profiles -----
  async list() {
    const state = await this.load();
    return state.profiles.map((p) => ({
      id: p.id,
      name: p.name || "Spotify account",
      image: p.image || null,
      active: p.id === state.activeId
    }));
  }

  // Add a profile or refresh an existing one (matched by Spotify user id).
  async upsert({ spotifyId, name, image, tokens }, { activate = false } = {}) {
    const state = await this.load();
    let profile =
      state.profiles.find((p) => p.spotifyId && p.spotifyId === spotifyId) ||
      state.profiles.find((p) => !p.spotifyId && p.id === state.activeId && activate);
    const isNew = !profile;
    if (isNew && state.profiles.length >= MAX_PROFILES) {
      const error = new Error(`This player already has ${MAX_PROFILES} profiles. Remove one first.`);
      error.code = "TOO_MANY_PROFILES";
      throw error;
    }
    if (isNew) {
      profile = { id: spotifyId || `p${Date.now()}` };
      state.profiles.push(profile);
    }
    Object.assign(profile, { spotifyId, name, image, tokens });
    if (activate || !state.activeId) state.activeId = profile.id;
    await this.save();
    return { profile, isNew };
  }

  async setInfo(id, { spotifyId, name, image }) {
    const state = await this.load();
    const profile = state.profiles.find((p) => p.id === id);
    if (!profile) return;
    // The same account may have been added again before its details were known.
    state.profiles = state.profiles.filter((p) => p === profile || !spotifyId || p.spotifyId !== spotifyId);
    Object.assign(profile, { spotifyId, name, image });
    await this.save();
  }

  async activate(id) {
    const state = await this.load();
    if (!state.profiles.some((p) => p.id === id)) throw new Error("No such profile");
    state.activeId = id;
    await this.save();
  }

  async remove(id) {
    const state = await this.load();
    state.profiles = state.profiles.filter((p) => p.id !== id);
    if (state.activeId === id) state.activeId = state.profiles[0]?.id || null;
    await this.save();
  }
}
