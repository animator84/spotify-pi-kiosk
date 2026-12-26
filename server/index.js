import crypto from "node:crypto";
import os from "node:os";
import { spawn } from "node:child_process";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config, spotifyScopes } from "./config.js";
import { EventBus } from "./eventBus.js";
import { SpotifyClient, SpotifyError, spotifyErrorMessage } from "./spotifyClient.js";
import { MAX_PROFILES, ProfileStore } from "./profileStore.js";
import { LyricsService } from "./lyrics.js";
import { LanSpeakerFinder, unlinkedSpeakers } from "./lanSpeakers.js";
import { Bluetooth, BluetoothError } from "./bluetooth.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const events = new EventBus();
// Family profiles live next to the old single-account tokens file, which is
// migrated into the first profile automatically.
const tokenStore = new ProfileStore(
  path.join(path.dirname(config.tokenStorePath), "profiles.json"),
  config.tokenStorePath
);
const spotify = new SpotifyClient({ config: config.spotify, tokenStore });
const lyricsService = new LyricsService({ cachePath: path.join(path.dirname(config.tokenStorePath), "lyrics-cache.json") });
const authStates = new Map(); // state -> "login" or "add"
const lanSpeakers = new LanSpeakerFinder();
const bluetooth = new Bluetooth();


app.use(express.json({ limit: "256kb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, configured: spotify.configured });
});

app.get("/api/config", async (_req, res, next) => {
  try {
    res.json({
      configured: spotify.configured,
      authenticated: await spotify.isAuthenticated(),
      deviceName: config.spotify.deviceName,
      deviceHint: config.deviceHint,
      bluetooth: config.bluetooth.enabled,
      envFile: path.join(process.cwd(), ".env"),
      // Shown on the "Add a family member" screen so the SSH command is
      // ready to copy.
      sshHint: { user: os.userInfo().username, address: lanAddress() || os.hostname() }
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/auth/login", (req, res) => {
  if (!spotify.configured) {
    res.status(400).send("Spotify client credentials are not configured.");
    return;
  }
  const adding = Boolean(req.query.add);
  const state = crypto.randomBytes(16).toString("hex");
  authStates.set(state, adding ? "add" : "login");
  const params = new URLSearchParams({
    response_type: "code",
    client_id: config.spotify.clientId,
    scope: spotifyScopes.join(" "),
    redirect_uri: config.spotify.redirectUri,
    state
  });
  // Let a family member pick their own account instead of reusing the last one.
  if (adding) params.set("show_dialog", "true");
  res.redirect(`https://accounts.spotify.com/authorize?${params}`);
});

// Shortcut for adding a family member from a computer: open
// http://127.0.0.1:4928/add (through the SSH tunnel) in a private window.
app.get("/add", (_req, res) => res.redirect("/api/auth/login?add=1"));

app.get("/api/auth/callback", async (req, res, next) => {
  try {
    const { code, state, error } = req.query;
    if (error) throw new Error(String(error));
    if (!code || !state || !authStates.has(String(state))) {
      res.status(400).send("Invalid Spotify authentication callback.");
      return;
    }
    const mode = authStates.get(String(state));
    authStates.delete(String(state));
    const tokens = await spotify.exchangeCodeTokens(String(code));
    const me = await spotify.fetchMe(tokens.access_token);
    // Signing in on the player itself makes that account active; adding a
    // family member from another computer leaves the current listener alone
    // (unless there was nobody signed in yet).
    const hadActive = Boolean(await tokenStore.active());
    const activate = mode !== "add" || !hadActive;
    const { profile, isNew } = await tokenStore.upsert({ ...me, tokens }, { activate });
    if (activate) {
      spotify.clearUserCaches();
      await spotify.syncConnectToken();
      if (config.bluetooth.enabled) restartKioskPlayer();
    }
    events.emit("profiles", { id: profile.id });
    events.emit("auth", { authenticated: true });
    if (mode === "add") {
      const name = escapeHtml(profile.name);
      res.type("html").send(simplePage(
        isNew ? `${name} was added` : `${name} is signed in again`,
        "Their profile is now on the player. You can close this window."
      ));
      return;
    }
    res.redirect("/");
  } catch (error) {
    if (error.code === "TOO_MANY_PROFILES") {
      res.status(400).type("html").send(simplePage("Too many profiles", escapeHtml(error.message)));
      return;
    }
    next(error);
  }
});

// Signs the current listener out and removes their profile.
app.post("/api/auth/logout", async (_req, res, next) => {
  try {
    await tokenStore.clear();
    spotify.clearUserCaches();
    if (config.bluetooth.enabled) {
      await spotify.syncConnectToken();
      restartKioskPlayer();
    }
    events.emit("profiles", {});
    events.emit("auth", { authenticated: await spotify.isAuthenticated() });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// ----- Family profiles -----
app.get("/api/profiles", async (_req, res, next) => {
  try {
    // Fill in the name and picture of a migrated account the first time.
    const active = await tokenStore.active();
    if (active && !active.spotifyId && active.tokens?.refresh_token) {
      try {
        await tokenStore.setInfo(active.id, await spotify.fetchMe(await spotify.accessToken()));
      } catch (_error) {
        // Try again next time.
      }
    }
    res.json({ profiles: await tokenStore.list(), max: MAX_PROFILES });
  } catch (error) {
    next(error);
  }
});

app.post("/api/profiles/:id/activate", async (req, res, next) => {
  try {
    await tokenStore.activate(String(req.params.id));
    spotify.clearUserCaches();
    await spotify.syncConnectToken();
    // The kiosk's own player (for Bluetooth speakers) signs in as whoever is
    // listening; it picks up the new account when it restarts.
    if (config.bluetooth.enabled) restartKioskPlayer();
    events.emit("profiles", { id: req.params.id });
    res.json({ profiles: await tokenStore.list() });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/profiles/:id", async (req, res, next) => {
  try {
    await tokenStore.remove(String(req.params.id));
    spotify.clearUserCaches();
    events.emit("profiles", {});
    events.emit("auth", { authenticated: await spotify.isAuthenticated() });
    res.json({ profiles: await tokenStore.list() });
  } catch (error) {
    next(error);
  }
});

app.get("/api/player/state", route(async () => spotify.getState()));
app.get("/api/player/queue", route(async () => {
  try {
    return await spotify.getQueue();
  } catch (error) {
    if (error instanceof SpotifyError && (error.status === 404 || error.status === 403)) {
      return { queue: [] };
    }
    throw error;
  }
}));
app.put("/api/player/transfer-to-device", route(async () => spotify.transferToDevice()));
app.put("/api/player/transfer-to-pi", route(async () => spotify.transferToDevice()));
// Lyrics for the playing song (LRCLIB). Answers { lyrics: null } when none are found.
app.get("/api/lyrics", async (req, res) => {
  try {
    const lyrics = await lyricsService.get({
      id: String(req.query.id || ""),
      track: String(req.query.track || ""),
      artist: String(req.query.artist || ""),
      album: String(req.query.album || ""),
      durationMs: Number(req.query.duration) || 0
    });
    res.json({ lyrics });
  } catch (error) {
    res.json({ lyrics: null, error: error.message });
  }
});

app.get("/api/devices", route(async () => {
  const devices = await spotify.listDevices();
  const kioskName = config.bluetooth.kioskDeviceName.toLowerCase();
  if (!config.bluetooth.enabled || !kioskName) return { devices };
  // The kiosk's own player plays through the connected Bluetooth speaker.
  const speaker = await bluetooth.connectedSpeaker();
  const hasKiosk = devices.some((d) => d.name.toLowerCase() === kioskName);
  return {
    devices: devices.map((d) => (d.name.toLowerCase() === kioskName ? { ...d, kiosk: true, bluetooth: speaker ? speaker.name : null } : d)),
    // A speaker is connected, but Spotify doesn't list this player's own
    // Spotify for this account yet (not signed in, or still starting).
    kioskPending: !hasKiosk && speaker ? { name: config.bluetooth.kioskDeviceName, speaker: speaker.name } : null
  };
}));

// Spotify speakers on the Wi-Fi that this profile can't use yet (Spotify only
// lists speakers an account has already played on).
app.get("/api/devices/nearby", route(async (req) => {
  const [devices, found] = await Promise.all([
    spotify.listDevices().catch(() => null),
    lanSpeakers.find({ fresh: req.query.fresh === "1" })
  ]);
  // Without the account's own list we can't tell what's unlinked: say nothing
  // rather than call every speaker "not linked".
  if (!devices) return { profileName: "", speakers: [] };
  const exclude = config.bluetooth.kioskDeviceName ? [config.bluetooth.kioskDeviceName] : [];
  const profile = tokenStore.active ? await tokenStore.active().catch(() => null) : null;
  return {
    profileName: profile?.name || "",
    speakers: unlinkedSpeakers(found, devices, { exclude }).map(({ name, type }) => ({ name, type }))
  };
}));

// ---------- Bluetooth speakers (only when set up with deploy/setup-bluetooth.sh)
function bluetoothRoute(handler) {
  return route(async (req) => {
    if (!config.bluetooth.enabled) throw new BluetoothError("Bluetooth speakers aren't set up on this player.", 404);
    return handler(req);
  });
}
app.get("/api/bluetooth", bluetoothRoute(async () => ({ devices: await bluetooth.list() })));
app.post("/api/bluetooth/scan", bluetoothRoute(async () => ({ devices: await bluetooth.scan() })));
app.post("/api/bluetooth/pair", bluetoothRoute(async (req) => ({ device: await bluetooth.pair(req.body?.address) })));
app.post("/api/bluetooth/connect", bluetoothRoute(async (req) => ({ device: await bluetooth.connect(req.body?.address) })));
app.post("/api/bluetooth/forget", bluetoothRoute(async (req) => bluetooth.forget(req.body?.address)));
app.post("/api/devices/transfer", route(async (req) => spotify.transferTo(String(req.body?.id || "")), true));
app.put("/api/player/play", route(async (req) => spotify.play(req.body || {}), true));
app.put("/api/player/pause", route(async () => spotify.pause(), true));
app.post("/api/player/next", route(async () => spotify.next(), true));
app.post("/api/player/previous", route(async () => spotify.previous(), true));
app.post("/api/player/seek", route(async (req) => spotify.seek(safeInt(req.body.positionMs)), true));
app.post("/api/player/shuffle", route(async (req) => spotify.shuffle(req.body.state), true));
app.post("/api/player/repeat", route(async (req) => spotify.repeat(req.body.state), true));
app.post("/api/player/volume", route(async (req) => spotify.volume(safeVolume(req.body.percent)), true));

app.put("/api/tracks/:id/saved", route(async (req) => spotify.saveTrack(req.params.id)));
app.delete("/api/tracks/:id/saved", route(async (req) => spotify.removeTrack(req.params.id)));

app.get("/api/browse/home", route(async () => spotify.browseHome()));
// Safe shutdown from the touchscreen. The server only listens on 127.0.0.1,
// so only the Pi itself can call this. update.sh installs a sudoers rule
// that allows exactly "systemctl poweroff" for this user.
app.post("/api/system/shutdown", (req, res) => {
  if (req.body?.confirm !== true) return res.status(400).json({ error: "Not confirmed" });
  res.json({ ok: true });
  setTimeout(() => {
    const child = spawn("sudo", ["-n", "/usr/bin/systemctl", "poweroff"], { stdio: "ignore" });
    child.on("error", (error) => console.error("Shutdown failed:", error.message));
    child.on("exit", (code) => {
      if (code) console.error(`Shutdown command exited with ${code}`);
    });
  }, 1500);
});

// Restart Raspotify so it signs in with the active profile. setup-bluetooth.sh
// installs a sudoers rule that allows exactly this command.
function restartKioskPlayer() {
  const child = spawn("sudo", ["-n", "/usr/bin/systemctl", "restart", "raspotify.service"], { stdio: "ignore" });
  child.on("error", (error) => console.error("Couldn't restart Raspotify:", error.message));
  child.on("exit", (code) => { if (code) console.error(`Raspotify restart exited with ${code}`); });
}

// Same-origin copy of a Spotify cover image, so the screen can read its
// colours. Only Spotify's image hosts are allowed.
const COVER_HOSTS = /^(i\.scdn\.co|mosaic\.scdn\.co|image-cdn-[a-z0-9-]+\.spotifycdn\.com|[a-z0-9-]+\.spotifycdn\.com)$/i;
app.get("/api/cover", async (req, res) => {
  let target;
  try {
    target = new URL(String(req.query.url || ""));
  } catch (_error) {
    return res.status(400).end();
  }
  if (target.protocol !== "https:" || !COVER_HOSTS.test(target.hostname)) {
    return res.status(400).end();
  }
  try {
    const upstream = await fetch(target, { signal: AbortSignal.timeout(8000) });
    const type = upstream.headers.get("content-type") || "";
    if (!upstream.ok || !type.startsWith("image/")) return res.status(502).end();
    const body = Buffer.from(await upstream.arrayBuffer());
    if (body.length > 2_000_000) return res.status(502).end();
    res.set("Content-Type", type);
    res.set("Cache-Control", "public, max-age=86400");
    res.send(body);
  } catch (_error) {
    res.status(502).end();
  }
});

app.get("/api/search", route(async (req) => spotify.search(String(req.query.q || ""), String(req.query.type || "track,album,playlist,artist"))));
app.get("/api/playlists/:id", route(async (req) => spotify.playlist(req.params.id)));
app.get("/api/albums/:id", route(async (req) => spotify.album(req.params.id)));
app.get("/api/artists/:id", route(async (req) => spotify.artistDetail(req.params.id)));

async function handleConnectDeviceEvent(req, res, next) {
  if (!isLocalRequest(req)) {
    res.status(403).json({ error: "Connect device events are only accepted locally." });
    return;
  }
  try {
    const body = req.body || {};
    if (body.PLAYER_EVENT) {
      console.log(`connect-device event: ${body.PLAYER_EVENT}`);
    }
    events.emit("connect-device", body);
    events.emit("raspotify", body);
    if (shouldSyncPlayerState(body.PLAYER_EVENT)) {
      try {
        const state = await spotify.getState();
        events.emit("player-state", state);
      } catch (error) {
        console.error("connect-device player-state sync failed:", error.message);
      }
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
}

app.post("/api/connect-device/event", handleConnectDeviceEvent);
app.post("/api/raspotify/event", handleConnectDeviceEvent);

function shouldSyncPlayerState(event) {
  return (
    event === "changed" ||
    event === "change" ||
    event === "track_changed" ||
    event === "playing" ||
    event === "paused" ||
    event === "stopped" ||
    event === "start" ||
    event === "stop" ||
    event === "started" ||
    event === "preloading"
  );
}

app.get("/api/events", (req, res) => {
  const disconnect = events.connect(res);
  req.on("close", disconnect);
});

if (process.env.NODE_ENV !== "development") {
  const dist = path.join(__dirname, "..", "dist");
  app.use(express.static(dist));
  app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

app.use((error, _req, res, _next) => {
  const status = error instanceof SpotifyError || error instanceof BluetoothError ? error.status || 500 : 500;
  console.error(error);
  res.status(status).json({
    error: spotifyErrorMessage(error),
    code: error.code || undefined,
    details: process.env.NODE_ENV === "development" ? error.body || null : null
  });
});

function isLocalRequest(req) {
  const address = req.socket?.remoteAddress || "";
  return (
    address === "127.0.0.1" ||
    address === "::1" ||
    address === "::ffff:127.0.0.1"
  );
}

app.listen(config.port, config.host, () => {
  console.log(`Spotify kiosk listening on http://${config.host}:${config.port}`);
  spotify.isAuthenticated().then((authenticated) => {
    if (!authenticated) return false;
    // After a reboot Raspotify may have started with an expired token; give it
    // a fresh one and restart it once.
    return spotify.syncConnectToken().then((written) => {
      if (written && config.bluetooth.enabled) restartKioskPlayer();
      return written;
    });
  }).catch(() => {});
});

function route(handler, emitPlayer = false) {
  return async (req, res, next) => {
    try {
      const data = await handler(req);
      if (emitPlayer) events.emit("player-command", {});
      res.json(data ?? { ok: true });
    } catch (error) {
      next(error);
    }
  };
}

function safeInt(value) {
  const int = Number(value);
  if (!Number.isFinite(int) || int < 0) return 0;
  return Math.round(int);
}

function safeVolume(value) {
  const int = safeInt(value);
  return Math.max(0, Math.min(100, int));
}

function escapeHtml(text) {
  const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(text).replace(/[&<>"']/g, (c) => map[c]);
}

function simplePage(title, body) {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#141210;color:#f4efe8;font-family:system-ui,sans-serif">
<div style="max-width:480px;padding:32px;text-align:center"><h1 style="font-size:28px">${title}</h1><p style="font-size:18px;opacity:.8">${body}</p></div></body>`;
}

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const entry of list || []) {
      if (entry.family === "IPv4" && !entry.internal) return entry.address;
    }
  }
  return null;
}
