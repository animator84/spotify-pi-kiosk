import crypto from "node:crypto";
import { spawn } from "node:child_process";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config, spotifyScopes } from "./config.js";
import { EventBus } from "./eventBus.js";
import { SpotifyClient, SpotifyError, spotifyErrorMessage } from "./spotifyClient.js";
import { TokenStore } from "./tokenStore.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const events = new EventBus();
const tokenStore = new TokenStore(config.tokenStorePath);
const spotify = new SpotifyClient({ config: config.spotify, tokenStore });
const authStates = new Set();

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
      envFile: path.join(process.cwd(), ".env")
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/auth/login", (_req, res) => {
  if (!spotify.configured) {
    res.status(400).send("Spotify client credentials are not configured.");
    return;
  }
  const state = crypto.randomBytes(16).toString("hex");
  authStates.add(state);
  const params = new URLSearchParams({
    response_type: "code",
    client_id: config.spotify.clientId,
    scope: spotifyScopes.join(" "),
    redirect_uri: config.spotify.redirectUri,
    state
  });
  res.redirect(`https://accounts.spotify.com/authorize?${params}`);
});

app.get("/api/auth/callback", async (req, res, next) => {
  try {
    const { code, state, error } = req.query;
    if (error) throw new Error(String(error));
    if (!code || !state || !authStates.has(String(state))) {
      res.status(400).send("Invalid Spotify authentication callback.");
      return;
    }
    authStates.delete(String(state));
    await spotify.exchangeCode(String(code));
    events.emit("auth", { authenticated: true });
    res.redirect("/");
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/logout", async (_req, res, next) => {
  try {
    await tokenStore.clear();
    events.emit("auth", { authenticated: false });
    res.json({ ok: true });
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
  const status = error instanceof SpotifyError ? error.status || 500 : 500;
  console.error(error);
  res.status(status).json({
    error: spotifyErrorMessage(error),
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
    if (authenticated) return spotify.syncConnectToken();
    return false;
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
