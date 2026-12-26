import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ChevronLeft,
  Disc3,
  Power,
  Heart,
  Home,
  Library,
  ListMusic,
  ListOrdered,
  Loader2,
  LogIn,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  X,
  Speaker
} from "lucide-react";
import "./styles.css";
import "./touch.css";
import {
  applyVirtualKey,
  usePrefersVirtualKeyboard,
  VirtualKeyboard
} from "./virtualKeyboard.jsx";
import { readDemoMode } from "./demoMode.js";
import { DeviceIcon } from "./turntable.jsx";
import { Turntable } from "./turntable.jsx";
import { SearchScreen } from "./searchScreen.jsx";
import { rememberSearch } from "./recentSearches.js";
import { usePressFeedback } from "./pressFeedback.js";
import {
  AddProfileScreen,
  ProfileRailButton,
  ProfilesScreen,
  ProfileToast,
  demoProfiles
} from "./profiles.jsx";
import "./profiles.css";
import { DevicePicker, demoBluetooth, demoDevices, demoNearby } from "./devicePicker.jsx";
import { demoLyrics } from "./lyrics.jsx";

const REFRESH_PLAYING_MS = 15000;
const REFRESH_IDLE_MS = 30000;
// Screen dimmed while playing / black while paused: nobody is looking, so ask
// Spotify much less often. A tap refreshes straight away.
const REFRESH_DIMMED_MS = 30000;
const REFRESH_BLACK_MS = 300000;
const PROGRESS_DRIFT_MS = 2500;
const BROWSE_TIMEOUT_MS = 30000;
const NOW_FOCUS_TIMEOUT_MS = 15000;
const DEVICE_HINT_INITIAL_MS = 10000;
const DEVICE_HINT_VISIBLE_MS = 14000;
// Playing: dim after 1 min idle. Paused/stopped: go black after 1 min idle.
const DIM_TIMEOUT_MS = 60000;
// With lyrics open the screen stays bright, but not forever.
const LYRICS_AWAKE_MAX_MS = 30 * 60000;
const BLACK_TIMEOUT_MS = 60000;
const WAKE_SHIELD_MS = 450;
const INTERACT_MOVE_THROTTLE_MS = 400;

function App() {
  const demoMode = useMemo(
    () => readDemoMode(window.location.search),
    []
  );
  const isDemo = demoMode !== null;
  const [config, setConfig] = useState(null);
  const [player, setPlayer] = useState(null);
  const [view, setView] = useState("library");
  const [query, setQuery] = useState("");
  const [home, setHome] = useState(null);
  const [searchResults, setSearchResults] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailStack, setDetailStack] = useState([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const { error, showError, clearError, dismissError } = useErrorToast();
  const [lastInteraction, setLastInteraction] = useState(Date.now());
  const [now, setNow] = useState(Date.now());
  const playerRefreshId = useRef(0);
  const refreshTimersRef = useRef([]);
  const lastPlaybackAtRef = useRef(0);
  const wasPlayingRef = useRef(false);

  const item = player?.item || null;

  const [lyrics, setLyrics] = useState(null);
  const [lyricsOpen, setLyricsOpen] = useState(() => new URLSearchParams(window.location.search).get("lyricsOpen") === "1");
  // Second tap on Lyrics fills the whole screen with them.
  const [lyricsFull, setLyricsFull] = useState(() => new URLSearchParams(window.location.search).get("lyricsFull") === "1");
  const lyricsOpenRef = useRef(lyricsOpen);
  lyricsOpenRef.current = lyricsOpen;
  // Lyrics for the playing song (one lookup per track; the server caches them).
  // While someone has lyrics open, a song change shows a "loading" panel
  // instead of nothing, so the record doesn't flash up (and the screen doesn't
  // dim) for the second it takes to fetch the next song's words.
  const lyricsKey = item?.id || item?.uri || "";
  useEffect(() => {
    if (isDemo) return undefined;
    setLyrics(lyricsKey && lyricsOpenRef.current ? { loading: true } : null);
    if (!lyricsKey || !item?.name) return undefined;
    let cancelled = false;
    const params = new URLSearchParams({
      id: lyricsKey,
      track: item.name,
      artist: item.artists?.[0]?.name || item.show?.name || "",
      album: item.album?.name || "",
      duration: String(item.duration_ms || 0)
    });
    api(`/api/lyrics?${params}`)
      .then((data) => {
        if (cancelled) return;
        const found = data?.lyrics;
        if (found?.synced?.length || found?.plain) {
          setLyrics(found);
        } else {
          setLyrics(null);
          // No words for this song: drop out of full screen so it doesn't pop
          // back by itself on a later song.
          setLyricsFull(false);
        }
      })
      .catch(() => { if (!cancelled) setLyrics(null); });
    return () => { cancelled = true; };
  }, [lyricsKey, isDemo]);
  const albumImage = largestImage(item?.album?.images || item?.images || []);
  const artistImage = largestImage(item?.artists?.[0]?.images || []);
  const backdropImage = artistImage || albumImage;

  const isPlaying = Boolean(player?.is_playing);
  const hasPlayback = Boolean(item);
  const progress = useProgress(player, now);
  const idleFor = Date.now() - lastInteraction;
  const blackedOut = !isPlaying && idleFor > BLACK_TIMEOUT_MS;
  // While dimmed or black, the first touch only wakes the screen. The shield
  // stays up briefly after waking so that touch can't press what's underneath.
  usePressFeedback();
  useEffect(() => {
    // On the Pi (opened with ?kiosk=1) there is no mouse: hide the cursor.
    if (new URLSearchParams(window.location.search).has("kiosk")) {
      document.documentElement.classList.add("is-kiosk");
    }
  }, []);
  const [powerStep, setPowerStep] = useState(null); // null | "confirm" | "off"
  const shutDown = async () => {
    setPowerStep("off");
    if (isDemo) return;
    try {
      await api("/api/system/shutdown", { method: "POST", body: JSON.stringify({ confirm: true }) });
    } catch (apiError) {
      setPowerStep(null);
      showError(`Couldn't shut down: ${apiError.message}`);
    }
  };
  const [wakeHold, setWakeHold] = useState(false);
  const wakeTimerRef = useRef(null);

  // ----- Family profiles -----
  const [profiles, setProfiles] = useState([]);
  const [maxProfiles, setMaxProfiles] = useState(5);
  const [profileScreen, setProfileScreen] = useState(null); // null | "who" | "add"
  const [switchingId, setSwitchingId] = useState(null);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [nearby, setNearby] = useState({ speakers: [], profileName: "" });
  const [kioskPending, setKioskPending] = useState(null);
  const demoLyricsData = useMemo(() => (isDemo ? demoLyrics(new URLSearchParams(window.location.search).get("lyrics") || "synced") : null), [isDemo]);
  // Lyrics on screen: someone is reading along, so keep it bright. The
  // spinning record on its own still dims after a minute.
  // Capped at 30 min without a touch so a forgotten screen doesn't stay bright all night.
  // Leaving the now-playing screen ends full-screen lyrics.
  const prevViewRef = useRef(view);
  useEffect(() => {
    if (prevViewRef.current === "now" && view !== "now") setLyricsFull(false);
    prevViewRef.current = view;
  }, [view]);
  const lyricsShowing = view === "now" && hasPlayback && lyricsOpen && Boolean(isDemo ? demoLyricsData : lyrics)
    && idleFor < LYRICS_AWAKE_MAX_MS;
  const dimmed = isPlaying && !lyricsShowing && idleFor > DIM_TIMEOUT_MS;
  const [devices, setDevices] = useState([]);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [movingTo, setMovingTo] = useState(null);
  const [profileToast, setProfileToast] = useState(null); // { profile, text }
  const profileToastTimer = useRef(null);
  const profileIdsBeforeAdd = useRef(null);
  const activeProfile = profiles.find((profile) => profile.active) || null;

  const flashProfileToast = useCallback((profile, text) => {
    clearTimeout(profileToastTimer.current);
    setProfileToast({ profile, text });
    profileToastTimer.current = setTimeout(() => setProfileToast(null), 3500);
  }, []);
  useEffect(() => () => clearTimeout(profileToastTimer.current), []);

  const loadProfiles = useCallback(async () => {
    if (isDemo) return null;
    try {
      const data = await api("/api/profiles");
      setProfiles(data?.profiles || []);
      if (data?.max) setMaxProfiles(data.max);
      return data?.profiles || [];
    } catch (_error) {
      return null;
    }
  }, [isDemo]);
  const showWakeShield = dimmed || blackedOut || wakeHold;


  const cancelScheduledRefreshes = useCallback(() => {
    refreshTimersRef.current.forEach((timer) => clearTimeout(timer));
    refreshTimersRef.current = [];
  }, []);

  const refreshPlayer = useCallback(async (syncEpoch) => {
    if (isDemo) return;
    const requestId = syncEpoch ?? ++playerRefreshId.current;
    try {
      const state = await api("/api/player/state");
      if (requestId !== playerRefreshId.current) return;
      setPlayer((current) => {
        const next = mergePlayerState(current, state, lastPlaybackAtRef.current);
        if (next?.item || next?.is_playing) {
          lastPlaybackAtRef.current = Date.now();
        }
        return next;
      });
      clearError();
    } catch (apiError) {
      if (requestId !== playerRefreshId.current) return;
      // Background checks shouldn't pop up rate-limit messages on an idle
      // screen; the screen keeps showing the last known state, and anything
      // you tap still reports the wait.
      if (/rate limit/i.test(apiError.message || "")) return;
      showError(apiError.message);
    }
  }, [clearError, isDemo, showError]);

  const schedulePlayerRefresh = useCallback((delays = [0]) => {
    if (isDemo) return;
    cancelScheduledRefreshes();
    const syncEpoch = ++playerRefreshId.current;
    delays.forEach((delay) => {
      const timer = setTimeout(() => {
        refreshTimersRef.current = refreshTimersRef.current.filter((id) => id !== timer);
        refreshPlayer(syncEpoch);
      }, delay);
      refreshTimersRef.current.push(timer);
    });
  }, [cancelScheduledRefreshes, isDemo, refreshPlayer]);

  const loadHome = useCallback(async () => {
    if (home || !config?.authenticated || isDemo) return;
    setLoading(true);
    try {
      setHome(await api("/api/browse/home"));
      clearError();
    } catch (apiError) {
      showError(apiError.message);
    } finally {
      setLoading(false);
    }
  }, [clearError, config?.authenticated, home, isDemo, showError]);

  useEffect(() => {
    if (isDemo) {
      setConfig({ configured: true, authenticated: true, deviceName: "Living-room speaker", deviceHint: { enabled: true, intervalMs: 300000 } });
      setHome(demoHome());
      // ?demo&playing=1 shows the library with something playing (rail shows Speaker + Playing).
      const demoPlaying = new URLSearchParams(window.location.search).get("playing") === "1";
      setPlayer(demoMode === "now" || demoPlaying ? demoPlayer() : null);
      setView(demoMode === "now" ? "now" : "library");
      setProfiles(demoProfiles());
      return;
    }
    api("/api/config").then(setConfig).catch((apiError) => showError(apiError.message));
    refreshPlayer();
  }, [demoMode, isDemo, refreshPlayer, showError]);

  useEffect(() => {
    if (config?.authenticated) loadProfiles();
    else if (!isDemo) setProfiles([]);
  }, [config?.authenticated, isDemo, loadProfiles]);

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  const pollMs = blackedOut
    ? REFRESH_BLACK_MS
    : dimmed
      ? REFRESH_DIMMED_MS
      : isPlaying ? REFRESH_PLAYING_MS : REFRESH_IDLE_MS;
  useEffect(() => {
    const interval = setInterval(refreshPlayer, pollMs);
    return () => clearInterval(interval);
  }, [pollMs, refreshPlayer]);

  // Coming back from dimmed/black: catch up immediately.
  const wasAsleep = useRef(false);
  useEffect(() => {
    const asleep = dimmed || blackedOut;
    if (wasAsleep.current && !asleep) refreshPlayer();
    wasAsleep.current = asleep;
  }, [dimmed, blackedOut, refreshPlayer]);


  useEffect(() => {
    if (isDemo) return undefined;
    const source = new EventSource("/api/events");
    const refreshFromSpotify = (delays = [600, 1800]) =>
      schedulePlayerRefresh(delays);
    const refreshFromLocalPlayer = (event) => {
      let payload = null;
      try {
        payload = JSON.parse(event.data)?.payload || null;
      } catch (_error) {
        payload = null;
      }
      setPlayer((current) => {
        const hinted = applyLocalPlayerHint(current, payload);
        if (hinted?.item || hinted?.is_playing) {
          lastPlaybackAtRef.current = Date.now();
        }
        return hinted;
      });
      if (localPlayerShouldShowNow(payload)) {
        setView("now");
        setLastInteraction(Date.now());
      }
      refreshFromSpotify(localPlayerRefreshDelays(payload));
    };
    source.addEventListener("connect-device", refreshFromLocalPlayer);
    source.addEventListener("raspotify", refreshFromLocalPlayer);
    source.addEventListener("player-state", (event) => {
      try {
        const state = JSON.parse(event.data)?.payload ?? null;
        setPlayer((current) => {
          const next = mergePlayerState(current, state, lastPlaybackAtRef.current);
          if (next?.item || next?.is_playing) {
            lastPlaybackAtRef.current = Date.now();
          }
          return next;
        });
        if (state?.item || state?.is_playing) {
          setView("now");
          setLastInteraction(Date.now());
        }
      } catch (_error) {
      }
    });
    source.addEventListener("player-command", () => refreshFromSpotify([400, 1200]));
    source.addEventListener("auth", () => {
      api("/api/config").then(setConfig).catch(() => {});
      refreshFromSpotify();
    });
    source.addEventListener("profiles", () => loadProfiles());
    source.onerror = () => refreshFromSpotify([800, 2000]);
    return () => {
      cancelScheduledRefreshes();
      source.close();
    };
  }, [cancelScheduledRefreshes, isDemo, loadProfiles, schedulePlayerRefresh]);

  useEffect(() => {
    if (view === "library") loadHome();
  }, [loadHome, view]);

  useEffect(() => {
    if (isDemo) return undefined;
    if (hasPlayback || isPlaying) return undefined;
    const timeout = setTimeout(() => {
      setView((current) => (current === "now" ? "library" : current));
    }, 2000);
    return () => clearTimeout(timeout);
  }, [hasPlayback, isDemo, isPlaying]);

  useEffect(() => {
    if (view === "now" || !isPlaying) return;
    const timeout = setTimeout(() => setView("now"), BROWSE_TIMEOUT_MS);
    return () => clearTimeout(timeout);
  }, [view, isPlaying, lastInteraction]);

  useEffect(() => {
    if (wasPlayingRef.current && !isPlaying && view === "now") {
      setLastInteraction(Date.now());
    }
    wasPlayingRef.current = isPlaying;
  }, [isPlaying, view]);

  useScrollGestures();

  const interact = useCallback(() => setLastInteraction(Date.now()), []);

  const lastInteractMove = useRef(0);
  const interactOnMove = useCallback(() => {
    const t = Date.now();
    if (t - lastInteractMove.current < INTERACT_MOVE_THROTTLE_MS) return;
    lastInteractMove.current = t;
    setLastInteraction(t);
  }, []);

  const goHome = useCallback(() => {
    interact();
    setView("library");
    setSearchOpen(false);
    setDetail(null);
    setDetailStack([]);
    setSearchResults(null);
    setQuery("");
    loadHome();
  }, [interact, loadHome]);

  // ----- Play on (device picker) -----
  // Demo: ?bt=1 shows the Bluetooth parts as if the player were set up for them.
  const demoBt = isDemo && new URLSearchParams(window.location.search).get("bt") === "1";
  const loadDevices = async () => {
    if (isDemo) {
      const pending = demoBt && new URLSearchParams(window.location.search).get("kiosk") === "pending";
      setDevices(demoDevices(player, config?.deviceName, { bluetooth: demoBt && !pending }));
      setKioskPending(pending ? { name: "Kiosk 01", speaker: "Bose SoundLink" } : null);
      return;
    }
    setDevicesLoading(true);
    try {
      const data = await api("/api/devices");
      setDevices(data?.devices || []);
      setKioskPending(data?.kioskPending || null);
    } catch (apiError) {
      showError(`Couldn't list devices: ${apiError.message}`);
    } finally {
      setDevicesLoading(false);
    }
  };
  // Spotify speakers on the Wi-Fi this profile hasn't linked yet. Takes a few
  // seconds (it listens on the network), so it fills in after the main list.
  const nearbySeq = useRef(0);
  const loadNearby = async (fresh = false) => {
    const seq = ++nearbySeq.current; // only the newest answer counts
    if (isDemo) {
      setNearby({ speakers: demoNearby(), profileName: activeProfile?.name || "" });
      return;
    }
    try {
      const data = await api(`/api/devices/nearby${fresh ? "?fresh=1" : ""}`);
      if (seq === nearbySeq.current) setNearby({ speakers: data?.speakers || [], profileName: data?.profileName || "" });
    } catch (_error) {
      if (seq === nearbySeq.current) setNearby({ speakers: [], profileName: "" });
    }
  };
  const openDevices = async () => {
    interact();
    setDevicesOpen(true);
    setNearby({ speakers: [], profileName: "" }); // may belong to another profile
    loadNearby();
    await loadDevices();
  };
  const bluetoothApi = useMemo(() => {
    if (demoBt) return demoBluetooth();
    if (!config?.bluetooth) return null;
    const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body || {}) });
    return {
      scan: async () => (await post("/api/bluetooth/scan"))?.devices || [],
      pair: async (address) => (await post("/api/bluetooth/pair", { address }))?.device,
      connect: async (address) => (await post("/api/bluetooth/connect", { address }))?.device
    };
  }, [demoBt, config?.bluetooth]);

  const moveToDevice = async (device) => {
    interact();
    if (device.is_active) {
      setDevicesOpen(false);
      return;
    }
    if (isDemo) {
      setPlayer((current) => current && { ...current, device: { ...current.device, name: device.name, type: device.type } });
      setDevicesOpen(false);
      return;
    }
    setMovingTo(device.id);
    try {
      await api("/api/devices/transfer", { method: "POST", body: JSON.stringify({ id: device.id }) });
      setPlayer((current) => current && { ...current, device: { ...current.device, id: device.id, name: device.name, type: device.type } });
      setDevicesOpen(false);
      schedulePlayerRefresh([1200, 4000]);
    } catch (apiError) {
      showError(`Couldn't move the music: ${apiError.message}`);
    } finally {
      setMovingTo(null);
    }
  };

  // Everything on screen belonged to the previous listener.
  const resetForNewListener = useCallback(() => {
    playerRefreshId.current += 1;
    setPlayer(null);
    setHome(null);
    setSearchResults(null);
    setDetail(null);
    setDetailStack([]);
    setQuery("");
    setSearchOpen(false);
    setView("library");
    schedulePlayerRefresh([300]);
  }, [schedulePlayerRefresh]);

  const openProfiles = () => {
    interact();
    setProfileScreen("who");
    loadProfiles();
  };

  const selectProfile = async (profile) => {
    interact();
    if (profile.active) {
      setProfileScreen(null);
      return;
    }
    if (isDemo) {
      setProfiles((list) => list.map((p) => ({ ...p, active: p.id === profile.id })));
      setProfileScreen(null);
      flashProfileToast(profile, `Now listening as ${profile.name}`);
      return;
    }
    setSwitchingId(profile.id);
    try {
      const data = await api(`/api/profiles/${encodeURIComponent(profile.id)}/activate`, { method: "POST" });
      setProfiles(data?.profiles || []);
      setProfileScreen(null);
      resetForNewListener();
      flashProfileToast(profile, `Now listening as ${profile.name}`);
    } catch (apiError) {
      showError(`Couldn't switch: ${apiError.message}`);
    } finally {
      setSwitchingId(null);
    }
  };

  const removeProfile = async (profile) => {
    interact();
    setProfileToast(null);
    if (isDemo) {
      setProfiles((list) => {
        const rest = list.filter((p) => p.id !== profile.id);
        if (profile.active && rest.length) rest[0] = { ...rest[0], active: true };
        return rest;
      });
      return;
    }
    try {
      const data = await api(`/api/profiles/${encodeURIComponent(profile.id)}`, { method: "DELETE" });
      const list = data?.profiles || [];
      setProfiles(list);
      if (profile.active) {
        resetForNewListener();
        const next = list.find((p) => p.active);
        if (next) flashProfileToast(next, `Now listening as ${next.name}`);
        else setProfileScreen(null);
        api("/api/config").then(setConfig).catch(() => {});
      }
    } catch (apiError) {
      showError(`Couldn't remove: ${apiError.message}`);
    }
  };

  const openAddProfile = () => {
    interact();
    profileIdsBeforeAdd.current = new Set(profiles.map((p) => p.id));
    setProfileScreen("add");
    if (isDemo) {
      // Pretend someone signs in a few seconds later.
      setTimeout(() => {
        const added = { id: `child-${Date.now()}`, name: "Child 3", image: null, active: false };
        setProfiles((list) => (list.length < 5 ? [...list, added] : list));
      }, 4000);
    }
  };

  const pollForNewProfile = useCallback(() => {
    loadProfiles();
  }, [loadProfiles]);

  // While "Add a family member" is open, go back as soon as someone new appears.
  useEffect(() => {
    if (profileScreen !== "add" || !profileIdsBeforeAdd.current) return;
    const added = profiles.find((p) => !profileIdsBeforeAdd.current.has(p.id));
    if (!added) return;
    profileIdsBeforeAdd.current = null;
    setProfileScreen("who");
    flashProfileToast(added, `${added.name} was added`);
    if (added.active) resetForNewListener();
  }, [flashProfileToast, profileScreen, profiles, resetForNewListener]);

  const backFromDetail = useCallback(() => {
    interact();
    if (detailStack.length) {
      const stack = [...detailStack];
      const previous = stack.pop();
      setDetailStack(stack);
      setDetail(previous);
      return;
    }
    setView("library");
    setDetail(null);
  }, [detailStack, interact]);

  const openNowPlaying = () => {
    interact();
    setSearchOpen(false);
    if (hasPlayback) setView("now");
  };

  const openSearch = () => {
    interact();
    setView("library");
    setSearchOpen(true);
    loadHome();
  };

  const fetchSuggestions = useCallback(async (text) => {
    const data = isDemo
      ? demoSearch(text)
      : await api(`/api/search?q=${encodeURIComponent(text)}&type=artist,track`);
    const artistItems = (data?.artists?.items || [])
      .filter(Boolean)
      .slice(0, 4)
      .map((artist) => ({ text: artist.name, kind: "artist" }));
    const trackItems = (data?.tracks?.items || [])
      .filter(Boolean)
      .slice(0, 6)
      .map((track) => {
        const by = track.artists?.[0]?.name;
        return {
          text: by ? `${track.name} · ${by}` : track.name,
          search: by ? `${track.name} ${by}` : track.name,
          kind: "track"
        };
      });
    return [...artistItems, ...trackItems];
  }, [isDemo]);

  const runSearch = async (eventOrText) => {
    if (typeof eventOrText !== "string") eventOrText?.preventDefault?.();
    interact();
    const nextQuery = (typeof eventOrText === "string" ? eventOrText : query).trim();
    if (!nextQuery) {
      setSearchResults(null);
      setView("library");
      setSearchOpen(false);
      return;
    }
    setLoading(true);
    setDetail(null);
    try {
      setSearchResults(
        isDemo
          ? demoSearch(nextQuery)
          : await api(`/api/search?q=${encodeURIComponent(nextQuery)}`)
      );
      setView("library");
      setSearchOpen(false);
      rememberSearch(nextQuery);
      clearError();
    } catch (apiError) {
      showError(apiError.message);
    } finally {
      setLoading(false);
    }
  };

  const openDetail = useCallback(async (kind, id, options = {}) => {
    interact();
    setLoading(true);
    try {
      const data = isDemo ? demoDetail(kind, id) : await api(`/api/${kind}/${id}`);
      if (options.push && detail) {
        setDetailStack((stack) => [...stack, detail]);
      } else if (!options.push) {
        setDetailStack([]);
      }
      setDetail({ kind, data });
      setView("detail");
      clearError();
    } catch (apiError) {
      showError(apiError.message);
    } finally {
      setLoading(false);
    }
  }, [clearError, detail, interact, isDemo, showError]);

  const command = async (url, body, method = "POST") => {
    interact();
    if (isDemo) {
      setPlayer((current) =>
        applyPlayerOptimistic(demoCommand(current, url, body), url, body)
      );
      if (shouldOpenNowPlaying(url)) setView("now");
      return;
    }

    const snapshot = player;
    setPlayer((current) => applyPlayerOptimistic(current, url, body));
    if (shouldOpenNowPlaying(url)) setView("now");

    try {
      await api(url, {
        method,
        body: body ? JSON.stringify(body) : undefined
      });
      schedulePlayerRefresh([400, 1200]);
      clearError();
    } catch (apiError) {
      setPlayer(snapshot);
      showError(apiError.message);
      schedulePlayerRefresh([600]);
    }
  };

  const playTrack = useCallback(async (track) => {
    if (!track?.uri) return;
    interact();
    if (isDemo) {
      setPlayer((current) =>
        applyPlayerOptimistic(demoCommand(current, "/api/player/play", { uri: track.uri }), "/api/player/play", { uri: track.uri })
      );
      setView("now");
      return;
    }
    const snapshot = player;
    setPlayer((current) =>
      current ? { ...current, item: track, is_playing: true } : current
    );
    setView("now");
    try {
      await api("/api/player/play", {
        method: "PUT",
        body: JSON.stringify({ uri: track.uri })
      });
      schedulePlayerRefresh([400, 1200]);
      clearError();
    } catch (apiError) {
      setPlayer(snapshot);
      showError(apiError.message);
      schedulePlayerRefresh([600]);
    }
  }, [clearError, interact, isDemo, player, schedulePlayerRefresh, showError]);

  const toggleSaved = async () => {
    const trackId = item?.id;
    if (!trackId || item?.type === "episode") return;
    interact();
    if (isDemo) {
      setPlayer((current) =>
        current?.item
          ? { ...current, item: { ...current.item, saved: !current.item.saved } }
          : current
      );
      return;
    }

    const snapshot = player;
    const nextSaved = !item?.saved;
    setPlayer((current) =>
      current?.item
        ? { ...current, item: { ...current.item, saved: nextSaved } }
        : current
    );

    try {
      await api(`/api/tracks/${trackId}/saved`, {
        method: nextSaved ? "PUT" : "DELETE"
      });
      clearError();
    } catch (apiError) {
      setPlayer(snapshot);
      showError(apiError.message);
    }
  };

  const sections = useMemo(
    () => buildSections(home, searchResults),
    [home, searchResults]
  );
  const showSideControls = view !== "now" || !hasPlayback;
  const nowFocusMode =
    view === "now" &&
    hasPlayback &&
    isPlaying &&
    idleFor > NOW_FOCUS_TIMEOUT_MS;
  const deviceName = config?.deviceName || player?.device?.name || "Spotify";
  const pageTransition = usePageTransition(view);

  const wake = (event) => {
    event.preventDefault();
    event.stopPropagation();
    setWakeHold(true);
    clearTimeout(wakeTimerRef.current);
    wakeTimerRef.current = setTimeout(() => setWakeHold(false), WAKE_SHIELD_MS);
    interact();
    // Waking the screen checks Spotify straight away (one request), so a
    // pause or song change made on another device shows at once.
    if (!isDemo) refreshPlayer();
  };

  return (
    <main
      className={`app ${dimmed ? "is-dimmed" : ""} ${lyricsShowing && lyricsFull ? "is-lyrics-full" : ""} ${nowFocusMode ? "is-now-focused" : ""} ${showSideControls ? "browseShell" : "nowShell"}`}
      onPointerDown={interact}
      onPointerMove={interactOnMove}
    >
      {backdropImage ? (
        <BlendImage
          className="backdrop"
          imageKey={`${item?.id || "track"}-${backdropImage.url}`}
          src={backdropImage.url}
        />
      ) : null}
      <div className="shade" />

      {showSideControls ? (
        <SideControls
          key="side-rail"
          hasPlayback={hasPlayback}
          searchActive={Boolean(searchResults)}
          searchOpen={searchOpen}
          onHome={goHome}
          onSearch={openSearch}
          onNow={openNowPlaying}
          onDevices={openDevices}
          profile={activeProfile}
          showProfile={Boolean(config?.authenticated)}
          onProfiles={openProfiles}
        />
      ) : null}

      {searchOpen ? (
        <SearchScreen
          query={query}
          setQuery={setQuery}
          onSubmit={runSearch}
          onClose={() => setSearchOpen(false)}
          fetchSuggestions={fetchSuggestions}
        />
      ) : null}

      {!config?.configured ? <SetupPanel envFile={config?.envFile} /> : null}
      {config?.configured && !config?.authenticated ? <LoginPanel /> : null}
      {error ? <Toast message={error} onDismiss={dismissError} /> : null}
      {loading ? <Loader2 className="spinner" size={20} /> : null}

      <div className="pageStack">
        {view === "now" && hasPlayback ? (
          <PageLayer transition={pageTransition}>
            <Turntable
              item={item}
              player={player}
              progress={progress}
              onCommand={command}
              onSearch={openSearch}
              onLibrary={goHome}
              onDevices={openDevices}
              homeDeviceName={config?.deviceName}
              lyrics={isDemo ? demoLyricsData : lyrics}
              lyricsOpen={lyricsOpen}
              lyricsFull={lyricsFull}
              onToggleLyrics={() => {
                interact();
                if (lyricsOpen) setLyricsFull(true);
                else setLyricsOpen(true);
              }}
              onCloseLyrics={() => { interact(); setLyricsOpen(false); setLyricsFull(false); }}
            />
          </PageLayer>
        ) : null}

        {view === "library" ? (
          <PageLayer transition={pageTransition}>
            <LibraryView
              sections={sections}
              query={query}
              onEditSearch={openSearch}
              searchActive={Boolean(searchResults)}
              authenticated={Boolean(config?.authenticated)}
              onPlay={command}
              onDetail={openDetail}
            />
          </PageLayer>
        ) : null}

        {view === "detail" ? (
          <PageLayer transition={pageTransition}>
            <Detail
              detail={detail}
              onPlay={command}
              onBack={backFromDetail}
              onDetail={(kind, id) => openDetail(kind, id, { push: true })}
            />
          </PageLayer>
        ) : null}
      </div>

      {devicesOpen ? (
        <DevicePicker
          devices={devices}
          loading={devicesLoading}
          busyId={movingTo}
          onPick={moveToDevice}
          onBack={() => { interact(); setDevicesOpen(false); }}
          nearby={nearby.speakers}
          kioskPending={kioskPending}
          profileName={nearby.profileName}
          onCheckNearby={async () => { interact(); await Promise.all([loadDevices(), loadNearby(true)]); }}
          onRefresh={() => { loadDevices(); loadNearby(); }}
          bluetooth={bluetoothApi}
        />
      ) : null}
      {profileScreen === "who" ? (
        <ProfilesScreen
          profiles={profiles}
          max={maxProfiles}
          busyId={switchingId}
          toast={profileToast}
          onSelect={selectProfile}
          onAdd={openAddProfile}
          onRemove={removeProfile}
          onBack={() => { interact(); setProfileScreen(null); }}
          onPower={() => { interact(); setPowerStep("confirm"); }}
        />
      ) : null}
      {profileScreen === "add" ? (
        <AddProfileScreen
          max={maxProfiles}
          sshHint={config?.sshHint}
          toast={profileToast}
          onPoll={pollForNewProfile}
          onCancel={() => { interact(); profileIdsBeforeAdd.current = null; setProfileScreen("who"); }}
        />
      ) : null}
      {profileToast && !profileScreen ? <ProfileToast profile={profileToast.profile} text={profileToast.text} /> : null}

      {powerStep ? (
        <PowerOverlay step={powerStep} onCancel={() => setPowerStep(null)} onConfirm={shutDown} />
      ) : null}

      {showWakeShield ? (
        <button
          type="button"
          className={`wakeShield ${blackedOut ? "is-black" : ""}`}
          aria-label="Wake display"
          onPointerDown={wake}
          onClick={(event) => event.preventDefault()}
        />
      ) : null}
    </main>
  );
}

const BLEND_MS = 650;

function BlendImage({ src, imageKey, className = "", alt = "" }) {
  const [layers, setLayers] = useState(() =>
    src ? [{ key: imageKey ?? src, src }] : []
  );

  useLayoutEffect(() => {
    if (!src) {
      setLayers([]);
      return;
    }
    const key = imageKey ?? src;
    setLayers((prev) => {
      const last = prev[prev.length - 1];
      if (last?.key === key) return prev;
      return [...prev.slice(-1), { key, src }];
    });
  }, [imageKey, src]);

  useEffect(() => {
    if (layers.length < 2) return undefined;
    const outgoingKey = layers[0].key;
    const timer = setTimeout(() => {
      setLayers((prev) => prev.filter((layer) => layer.key !== outgoingKey));
    }, BLEND_MS);
    return () => clearTimeout(timer);
  }, [layers]);

  if (!layers.length) return null;

  return (
    <div className={`blendStack ${className}`.trim()} aria-hidden={!alt}>
      {layers.map((layer, index) => {
        const isTop = index === layers.length - 1;
        const role = layers.length > 1 ? (isTop ? "in" : "out") : "hold";
        return (
          <img
            key={layer.key}
            className={`blendLayer blendLayer--${role}`}
            src={layer.src}
            alt={isTop ? alt : ""}
            draggable={false}
          />
        );
      })}
    </div>
  );
}

// "isn't linked to … Spotify yet" is a how-to, not a failure: calmer style.
const isHintMessage = (message) => /isn.t linked to .*Spotify/.test(String(message || ""));

function Toast({ message, onDismiss }) {
  return (
    <div className={`toast ${isHintMessage(message) ? "is-hint" : ""}`} role="alert">
      <span>{message}</span>
      <button type="button" className="toastDismiss" onClick={onDismiss} aria-label="Dismiss">
        <X size={16} />
      </button>
    </div>
  );
}

function useErrorToast() {
  const [error, setError] = useState("");
  const dismissTimer = useRef(null);
  const lastShownRef = useRef({ message: "", at: 0 });

  // Called after any request that worked. A message that only just appeared
  // stays up long enough to read (the status check runs within a second of
  // most taps, so clearing straight away hid messages almost instantly).
  // Once a message is off screen, the same message may show again straight away.
  const hide = useCallback(() => {
    lastShownRef.current = { message: "", at: 0 };
    setError("");
  }, []);

  const clearError = useCallback(() => {
    const { message, at } = lastShownRef.current;
    if (!message) return;
    const minimum = isHintMessage(message) ? 15000 : 6000;
    const left = minimum - (Date.now() - at);
    clearTimeout(dismissTimer.current);
    if (left <= 0) {
      hide();
      return;
    }
    dismissTimer.current = setTimeout(hide, left);
  }, [hide]);

  // The X button: the person has read it, so close now.
  const dismissError = useCallback(() => {
    clearTimeout(dismissTimer.current);
    hide();
  }, [hide]);

  const showError = useCallback((message) => {
    if (!message) return;
    const now = Date.now();
    if (
      message === lastShownRef.current.message &&
      now - lastShownRef.current.at < 8000
    ) {
      return;
    }
    lastShownRef.current = { message, at: now };
    setError(message);
    clearTimeout(dismissTimer.current);
    dismissTimer.current = setTimeout(hide, isHintMessage(message) ? 25000 : 8000);
  }, [hide]);

  useEffect(() => () => clearTimeout(dismissTimer.current), []);

  return { error, showError, clearError, dismissError };
}

function PageLayer({ transition, children }) {
  return <div className={`pageLayer pageLayer--${transition}`}>{children}</div>;
}

function usePageTransition(view) {
  const prevViewRef = useRef(view);
  const [transition, setTransition] = useState("fade");

  useLayoutEffect(() => {
    const prev = prevViewRef.current;
    if (prev !== view) {
      setTransition(pageTransitionName(prev, view));
      prevViewRef.current = view;
    }
  }, [view]);

  return transition;
}

function pageTransitionName(from, to) {
  if (to === "detail") return "from-right";
  if (from === "detail") return "from-left";
  if (to === "now") return "from-bottom";
  if (from === "now") return "from-top";
  return "fade";
}

function PowerOverlay({ step, onCancel, onConfirm }) {
  if (step === "off") {
    return (
      <div className="powerOverlay is-off" role="status">
        <Power size={48} />
        <h2>Shutting down…</h2>
        <p>When the screen shows “No Signal” (about 15 seconds), it’s safe to unplug.</p>
        <p className="powerHint">To turn it back on, unplug it and plug it back in.</p>
      </div>
    );
  }
  return (
    <div className="powerOverlay" role="dialog" aria-modal="true" aria-label="Shut down">
      <Power size={44} />
      <h2>Shut down the player?</h2>
      <p>The music on your speaker keeps playing. You can unplug the player once it’s off.</p>
      <div className="powerActions">
        <button type="button" className="powerCancel" onClick={onCancel}>Cancel</button>
        <button type="button" className="powerConfirm" onClick={onConfirm}>Shut down</button>
      </div>
    </div>
  );
}

function SideControls({ hasPlayback, searchActive, searchOpen, onHome, onSearch, onNow, onDevices, profile, showProfile, onProfiles }) {
  return (
    <nav className="sideRail" aria-label="Library controls">
      {showProfile ? <ProfileRailButton profile={profile} onOpen={onProfiles} /> : null}
      <button
        className={`railButton primary ${searchActive ? "active" : ""}`}
        onClick={onHome}
        aria-label={searchActive ? "Home" : "Library"}
      >
        {searchActive ? <Home size={34} /> : <ListMusic size={34} />}
        <span className="railLabel">{searchActive ? "Home" : "Library"}</span>
      </button>
      <button
        className={`railButton ${searchOpen ? "active" : ""}`}
        onClick={onSearch}
        aria-label="Search"
      >
        <Search size={34} />
        <span className="railLabel">Search</span>
      </button>
      {/* Always there, so linking a speaker works even before anything plays. */}
      <button className="railButton speakerRailButton" onClick={onDevices} aria-label="Speaker: choose where the music plays">
        <DeviceIcon type="Speaker" size={30} />
        <span className="railLabel">Speaker</span>
      </button>
      {hasPlayback ? (
        <button className="railButton nowRailButton" onClick={onNow} aria-label="Now playing">
          <Disc3 size={34} />
          <span className="railLabel">Playing</span>
        </button>
      ) : null}
    </nav>
  );
}

function SearchOverlay({ query, setQuery, onSubmit, onClose }) {
  const inputRef = useRef(null);
  const blockOsKeyboard = usePrefersVirtualKeyboard();
  const scrollSnapshotRef = useRef(null);

  useLayoutEffect(() => {
    const libraryScroll = document.querySelector(".libraryScroll");
    scrollSnapshotRef.current = {
      windowX: window.scrollX,
      windowY: window.scrollY,
      libraryScrollTop: libraryScroll?.scrollTop ?? 0
    };
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;

    return () => {
      const snapshot = scrollSnapshotRef.current;
      if (!snapshot) return;
      window.scrollTo(snapshot.windowX, snapshot.windowY);
      if (libraryScroll) libraryScroll.scrollTop = snapshot.libraryScrollTop;
    };
  }, []);

  useEffect(() => {
    if (blockOsKeyboard) return;
    inputRef.current?.focus({ preventScroll: true });
  }, [blockOsKeyboard]);

  const handleVirtualKey = useCallback(
    (key, options) => {
      setQuery((current) => applyVirtualKey(current, key, options));
    },
    [setQuery]
  );

  const submitFromKeyboard = useCallback(() => {
    onSubmit();
  }, [onSubmit]);

  return (
    <form className="searchOverlay" onSubmit={onSubmit}>
      <button
        type="button"
        className="searchBackdrop"
        aria-label="Close search"
        onClick={onClose}
      />
      <div className="searchSheet">
        <div className="searchSheetHeader">
          <div className="searchField">
            <Search size={18} strokeWidth={1.5} aria-hidden />
            <input
              ref={inputRef}
              value={query}
              readOnly={blockOsKeyboard}
              inputMode="search"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              aria-label="Search Spotify"
              onChange={(event) => {
                if (!blockOsKeyboard) setQuery(event.target.value);
              }}
              onFocus={(event) => {
                if (blockOsKeyboard) event.target.blur();
              }}
              placeholder="Search Spotify"
            />
          </div>
          <button type="button" className="searchClose" onClick={onClose} title="Close">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>
        <VirtualKeyboard onKey={handleVirtualKey} onSearch={submitFromKeyboard} />
      </div>
    </form>
  );
}

function SetupPanel({ envFile }) {
  const envPath = envFile || ".env";
  return (
    <section className="setupPanel">
      <h1>Spotify setup needed</h1>
      <p>
        Fill in <code>{envPath}</code> with your Spotify client ID and secret, then restart the server.
      </p>
    </section>
  );
}

function LoginPanel() {
  return (
    <section className="setupPanel">
      <h1>Connect Spotify</h1>
      <p>Authorize the Spotify Premium account for this stereo.</p>
      <a className="loginLink" href="/api/auth/login"><LogIn size={15} /> Login with Spotify</a>
    </section>
  );
}

function QueueOverlay({ open, items, onClose, onPlayTrack }) {
  return (
    <div
      className={`queueOverlay ${open ? "is-open" : ""}`}
      aria-hidden={!open}
    >
      <button
        type="button"
        className="queueBackdrop"
        aria-label="Close queue"
        tabIndex={open ? 0 : -1}
        onClick={onClose}
      />
      <aside className="queueDrawer" aria-label="Up next">
        <div className="queueDrawerHeader">
          <div>
            <p className="queueDrawerEyebrow">Queue</p>
            <h2>Up next</h2>
          </div>
          <button type="button" className="queueClose" onClick={onClose} title="Close">
            <X size={18} />
          </button>
        </div>
        <div className="queueDrawerList">
          {!items.length ? (
            <p className="queueDrawerEmpty">Nothing queued</p>
          ) : null}
          {items.map((track, index) => {
            const art = largestImage(track.album?.images || track.images || []);
            return (
              <button
                key={`${track.id || track.uri}-${index}`}
                type="button"
                className="queueRow"
                onClick={() => onPlayTrack(track)}
                title={`Play ${track.name}`}
              >
                <span className="queueIndex">{index + 1}</span>
                {art
                  ? <img className="queueArt" src={art.url} alt="" draggable={false} />
                  : <div className="queueArt emptyCover" />
                }
                <div className="queueMeta">
                  <strong>{track.name}</strong>
                  <small>{artists(track)}</small>
                </div>
              </button>
            );
          })}
        </div>
      </aside>
    </div>
  );
}

function normalizeQueueEntries(data, currentId) {
  const seen = new Set();
  const items = [];
  for (const track of data?.queue || []) {
    if (!track?.id || seen.has(track.id)) continue;
    if (currentId && track.id === currentId) continue;
    seen.add(track.id);
    items.push(track);
    if (items.length >= 15) break;
  }
  return items;
}

function NowPlaying({
  item,
  image,
  player,
  progress,
  isDemo,
  isPlaying,
  focused,
  deviceName,
  deviceHintEnabled,
  deviceHintIntervalMs,
  onCommand,
  onPlayTrack,
  onToggleSaved,
  onLibrary
}) {
  const duration = item?.duration_ms || 0;
  const repeat = player?.repeat_state || "off";
  const saved = Boolean(item?.saved);
  const canSave = item?.type !== "episode" && Boolean(item?.id);
  const contextLabel = contextName(player, item);
  const remoteVolume = player?.device?.volume_percent ?? 50;
  const [volumeValue, setVolumeValue] = useState(remoteVolume);
  const [volumeVisible, setVolumeVisible] = useState(true);
  const [queueOpen, setQueueOpen] = useState(false);
  const [queueItems, setQueueItems] = useState([]);
  const volumeTimer = useRef(null);
  const lastCommittedVolume = useRef(remoteVolume);
  const focusActive = Boolean(focused && !queueOpen);
  const [deviceHintVisible, setDeviceHintVisible] = useState(false);

  useEffect(() => {
    if (!focusActive || !deviceHintEnabled) {
      setDeviceHintVisible(false);
      return undefined;
    }
    let hideTimer;
    const showHint = () => {
      setDeviceHintVisible(true);
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => setDeviceHintVisible(false), DEVICE_HINT_VISIBLE_MS);
    };
    const initial = setTimeout(showHint, DEVICE_HINT_INITIAL_MS);
    const interval = setInterval(showHint, deviceHintIntervalMs);
    return () => {
      clearTimeout(initial);
      clearTimeout(hideTimer);
      clearInterval(interval);
    };
  }, [deviceHintEnabled, deviceHintIntervalMs, focusActive]);

  useEffect(() => {
    setVolumeValue(remoteVolume);
    lastCommittedVolume.current = remoteVolume;
  }, [remoteVolume]);

  const showVolume = useCallback(() => {
    setVolumeVisible(true);
    if (volumeTimer.current) clearTimeout(volumeTimer.current);
    volumeTimer.current = setTimeout(() => setVolumeVisible(false), 3000);
  }, []);

  useEffect(() => {
    showVolume();
    return () => {
      if (volumeTimer.current) clearTimeout(volumeTimer.current);
    };
  }, [showVolume]);

  const refreshQueue = useCallback(async () => {
    if (isDemo) {
      setQueueItems(demoQueue(item?.id));
      return;
    }
    try {
      const data = await api("/api/player/queue");
      setQueueItems(normalizeQueueEntries(data, item?.id));
    } catch (_error) {
      setQueueItems([]);
    }
  }, [isDemo, item?.id]);

  useEffect(() => {
    refreshQueue();
    const interval = setInterval(refreshQueue, isPlaying ? 30000 : 60000);
    return () => clearInterval(interval);
  }, [refreshQueue, isPlaying, item?.id]);

  useEffect(() => {
    if (queueOpen) refreshQueue();
  }, [queueOpen, refreshQueue]);

  const playQueueTrack = useCallback((track) => {
    if (!track?.uri) return;
    setQueueOpen(false);
    onPlayTrack(track);
  }, [onPlayTrack]);

  const commitVolume = useCallback((value = volumeValue) => {
    const percent = Math.max(0, Math.min(100, Math.round(Number(value))));
    setVolumeValue(percent);
    if (percent === lastCommittedVolume.current) {
      showVolume();
      return;
    }
    lastCommittedVolume.current = percent;
    onCommand("/api/player/volume", { percent });
    showVolume();
  }, [onCommand, showVolume, volumeValue]);

  return (
    <section
      className={`nowPlaying ${focusActive ? "is-focused" : ""}`}
      onPointerMove={showVolume}
      onPointerDown={showVolume}
    >
      <div className={`volumeStrip ${volumeVisible ? "is-visible" : ""}`}>
        <div className="volumeIcon">
          <Volume2 size={14} />
        </div>
        <input
          aria-label="Volume"
          type="range"
          min="0"
          max="100"
          value={volumeValue}
          style={{ "--volume-percent": `${volumeValue}%` }}
          onChange={(event) => {
            setVolumeValue(Number(event.currentTarget.value));
            showVolume();
          }}
          onPointerUp={(event) => commitVolume(event.currentTarget.value)}
          onKeyUp={(event) => commitVolume(event.currentTarget.value)}
          onBlur={(event) => commitVolume(event.currentTarget.value)}
        />
      </div>

      <div className="nowHeader">
        <button className="menuMark" onClick={onLibrary} title="Library">
          <ListMusic size={18} />
        </button>
        <div className="nowContext">
          <p>Playing from {contextLabel.type}</p>
          <strong title={contextLabel.name}>{contextLabel.name}</strong>
        </div>
        <button
          type="button"
          className={`queueToggle ${queueOpen ? "active" : ""}`}
          onClick={() => setQueueOpen((open) => !open)}
          title="Queue"
          aria-label="Queue"
          aria-expanded={queueOpen}
        >
          <ListOrdered size={18} />
        </button>
      </div>

      <div className="nowHero">
        <div className="nowHeroInner">
          {image ? (
            <BlendImage
              className="cover"
              imageKey={item?.id || image.url}
              src={image.url}
              alt={item?.name || ""}
            />
          ) : (
            <div className="cover emptyCover" />
          )}
          <div className="nowTrackInfo" key={item?.id || item?.name}>
            <h1 title={item?.name}>{item?.name}</h1>
            <p title={artists(item)}>{artists(item)}</p>
            <small title={item?.album?.name || readableType(item)}>
              {item?.album?.name || readableType(item)}
            </small>
          </div>
        </div>
      </div>

      <QueueOverlay
        open={queueOpen}
        items={queueItems}
        onClose={() => setQueueOpen(false)}
        onPlayTrack={playQueueTrack}
      />

      <DeviceConnectHint
        deviceName={deviceName}
        visible={focusActive && deviceHintVisible}
      />

      <div className="nowControls">
        <div className="rangeRow">
          <span>{formatMs(progress)}</span>
          <input
            aria-label="Seek"
            type="range"
            min="0"
            max={duration || 1}
            value={Math.min(progress, duration || 1)}
            onChange={(event) =>
              onCommand("/api/player/seek", { positionMs: Number(event.target.value) })
            }
          />
          <span>{formatMs(duration)}</span>
        </div>

        <div className="controlRow">
          <button
            className={`smallGlyph ${saved ? "active" : ""}`}
            onClick={onToggleSaved}
            disabled={!canSave}
            title={saved ? "Remove from Liked Songs" : "Save to Liked Songs"}
          >
            <Heart size={16} fill={saved ? "currentColor" : "none"} />
          </button>
          <button
            className={`smallGlyph ${player?.shuffle_state ? "active" : ""}`}
            onClick={() => onCommand("/api/player/shuffle", { state: !player?.shuffle_state })}
            title="Shuffle"
          >
            <Shuffle size={16} />
          </button>
          <button onClick={() => onCommand("/api/player/previous")} title="Previous">
            <SkipBack size={22} />
          </button>
          <button
            className="centerPlay"
            onClick={() =>
              player?.is_playing
                ? onCommand("/api/player/pause", null, "PUT")
                : onCommand("/api/player/play", {}, "PUT")
            }
            title={player?.is_playing ? "Pause" : "Play"}
          >
            {player?.is_playing ? <Pause size={20} /> : <Play size={22} />}
          </button>
          <button onClick={() => onCommand("/api/player/next")} title="Next">
            <SkipForward size={22} />
          </button>
          <button
            className={`smallGlyph ${repeat !== "off" ? "active" : ""}`}
            onClick={() => onCommand("/api/player/repeat", { state: nextRepeat(repeat) })}
            title="Repeat"
          >
            {repeat === "track" ? <Repeat1 size={16} /> : <Repeat size={16} />}
          </button>
        </div>
      </div>
    </section>
  );
}

function DeviceConnectHint({ deviceName, visible }) {
  return (
    <div
      className={`deviceHint ${visible ? "is-visible" : ""}`}
      role="status"
      aria-live="polite"
      aria-hidden={!visible}
    >
      <div className="deviceHintScreen">
        <div className="deviceHintMark">
          <Speaker size={40} strokeWidth={1.25} />
        </div>
        <p className="deviceHintEyebrow">Spotify Connect</p>
        <h1 className="deviceHintTitle">Connect from the Spotify app</h1>
        <p className="deviceHintDevice">
          <span>Device</span>
          <strong>{deviceName}</strong>
        </p>
        <ul className="deviceHintSteps">
          <li>
            <span className="deviceHintStepNum">1</span>
            <span className="deviceHintStepText">
              Open Spotify on your phone or computer
            </span>
          </li>
          <li>
            <span className="deviceHintStepNum">2</span>
            <span className="deviceHintStepText">
              Tap the speaker icon at the bottom of the player
            </span>
          </li>
          <li>
            <span className="deviceHintStepNum">3</span>
            <span className="deviceHintStepText">
              Choose <em>{deviceName}</em> to play here
            </span>
          </li>
        </ul>
      </div>
    </div>
  );
}

function LibraryView({ sections, query, onEditSearch, searchActive, authenticated, onPlay, onDetail }) {
  return (
    <section className="libraryView">
      <div className="libraryScroll">
        {searchActive ? (
          <button type="button" className="resultsBar" onClick={onEditSearch}>
            <Search size={24} strokeWidth={2.2} aria-hidden="true" />
            <span className="resultsQuery">{query}</span>
            <span className="resultsEdit">Edit</span>
          </button>
        ) : null}
        {!authenticated ? <EmptyLibrary /> : null}
        {authenticated && !sections.length ? (
          <EmptyState searchActive={searchActive} />
        ) : null}
        {sections.map((section) => (
          <MediaSection
            key={section.title}
            section={section}
            onPlay={onPlay}
            onDetail={onDetail}
          />
        ))}
      </div>
    </section>
  );
}

function EmptyLibrary() {
  return (
    <div className="readyHero">
      <div className="placeholderDisc"><Disc3 size={44} /></div>
      <div>
        <p>Spotify Kiosk</p>
        <h1>Ready to play</h1>
        <span>Log in, search, or connect from Spotify.</span>
      </div>
    </div>
  );
}

function EmptyState({ searchActive }) {
  return (
    <div className="readyHero small">
      <div className="placeholderDisc"><Library size={34} /></div>
      <div>
        <p>{searchActive ? "No results" : "Library"}</p>
        <h1>{searchActive ? "Try another search" : "Ready to play"}</h1>
      </div>
    </div>
  );
}

function MediaSection({ section, onPlay, onDetail }) {
  if (section.layout === "list") {
    return (
      <div className="section">
        <div className="sectionHeader"><h2>{section.title}</h2></div>
        <div className="bigList">
          {section.items.map((item, index) => (
            <BigTrackRow
              key={`${section.title}-${item.id || item.uri || index}`}
              track={item.track || item}
              onPlay={onPlay}
            />
          ))}
        </div>
      </div>
    );
  }
  const isWide = section.layout === "wide";
  return (
    <div className={`section ${isWide ? "wideSection" : ""}`}>
      <div className="sectionHeader"><h2>{section.title}</h2></div>
      <div className={`rail ${isWide ? "wideRail" : ""}`} data-scroll="x">
        {section.items.map((item, index) => (
          <MediaTile
            key={`${section.title}-${item.id || item.uri || item.played_at || index}`}
            item={item}
            compact={isWide}
            onPlay={onPlay}
            onDetail={onDetail}
          />
        ))}
      </div>
    </div>
  );
}

function Detail({ detail, onPlay, onBack, onDetail }) {
  if (!detail) return null;
  if (detail.kind === "artists") {
    return (
      <ArtistDetail
        data={detail.data}
        onPlay={onPlay}
        onBack={onBack}
        onDetail={onDetail}
      />
    );
  }
  return (
    <CollectionDetail
      detail={detail}
      onPlay={onPlay}
      onBack={onBack}
    />
  );
}

function CollectionDetail({ detail, onPlay, onBack }) {
  const data = detail.data;
  const image = largestImage(data.images || data.album?.images || []);
  const uri = data.uri;
  const tracks = detail.kind === "playlists"
    ? data.songList || data.tracks?.items?.map((row) => row.track).filter(Boolean) || []
    : detail.kind === "albums"
      ? data.tracks?.items || []
      : [];
  const songsHidden = detail.kind === "playlists" && data.songsHidden;
  const count = detail.kind === "playlists" ? data.songTotal ?? tracks.length : tracks.length;
  return (
    <section className="detail">
      <div className="detailHero">
        <button className="backButton" onClick={onBack} title="Back">
          <ChevronLeft size={30} strokeWidth={2.4} />
        </button>
        {image
          ? <img src={image.url} alt="" draggable={false} />
          : <div className="tileArt" />
        }
        <div>
          <p className="eyebrow">{detail.kind.replace(/s$/, "")}</p>
          <h1>{data.name}</h1>
          <p>
            {artists(data) || data.owner?.display_name || readableType(data)}
            {count ? ` · ${count} songs` : ""}
          </p>
          <button
            className="primaryAction"
            onClick={() => onPlay("/api/player/play", { contextUri: uri }, "PUT")}
          >
            <Play size={22} fill="currentColor" /> Play
          </button>
        </div>
      </div>
      {songsHidden ? (
        <p className="songsHidden">
          Spotify only lets this player list the songs of playlists you created
          or collaborate on. Tap Play to play the whole playlist.
        </p>
      ) : null}
      <div className="trackList">
        {tracks.map((track, index) => (
          <BigTrackRow
            key={`${track.id || track.uri}-${index}`}
            track={detail.kind === "albums" ? { ...track, album: data } : track}
            contextUri={uri}
            onPlay={onPlay}
          />
        ))}
      </div>
    </section>
  );
}

function ArtistDetail({ data, onPlay, onBack, onDetail }) {
  const image = largestImage(data.images || []);
  const albums = data.albums || [];
  const topTracks = data.topTracks || [];
  const genres = data.genres?.slice(0, 3).join(" · ");

  return (
    <section className="detail">
      <div className="detailHero">
        <button className="backButton" onClick={onBack} title="Back">
          <ChevronLeft size={30} strokeWidth={2.4} />
        </button>
        {image
          ? <img src={image.url} alt="" draggable={false} />
          : <div className="tileArt" />
        }
        <div>
          <p className="eyebrow">Artist</p>
          <h1>{data.name}</h1>
          {genres ? <p>{genres}</p> : null}
          {data.uri ? (
            <button
              className="primaryAction"
              onClick={() => onPlay("/api/player/play", { contextUri: data.uri }, "PUT")}
            >
              <Play size={22} fill="currentColor" /> Play artist
            </button>
          ) : null}
        </div>
      </div>

      {albums.length ? (
        <div className="detailSection">
          <h2 className="detailSectionHeader">Albums & singles</h2>
          <div className="rail" data-scroll="x">
            {albums.map((album) => (
              <MediaTile
                key={album.id}
                item={album}
                onPlay={onPlay}
                onDetail={onDetail}
              />
            ))}
          </div>
        </div>
      ) : null}

      {topTracks.length ? (
        <div className="detailSection">
          <h2 className="detailSectionHeader">Popular</h2>
          <div className="trackList">
            {topTracks.map((track) => (
              <BigTrackRow
                key={track.id || track.uri}
                track={track}
                subtitle={track.album?.name || artists(track)}
                onPlay={onPlay}
              />
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function BigTrackRow({ track, subtitle, contextUri, onPlay }) {
  const image = smallestUsableImage(track.album?.images || track.images || []);
  // Inside a playlist or album, start at this song and carry on through the
  // rest of the playlist/album; elsewhere, play just the song.
  const body = contextUri
    ? { contextUri, offset: { uri: track.uri } }
    : { uri: track.uri };
  return (
    <button
      type="button"
      className="bigRow"
      onClick={() => onPlay("/api/player/play", body, "PUT")}
    >
      {image
        ? <img className="bigRowArt" src={image.url} alt="" draggable={false} />
        : <div className="bigRowArt" />
      }
      <span className="bigRowText">
        <span className="bigRowTitle">{track.name}</span>
        <span className="bigRowSub">{subtitle || artists(track)}</span>
      </span>
      <span className="bigRowPlay" aria-hidden="true"><Play size={22} fill="currentColor" /></span>
    </button>
  );
}

function smallestUsableImage(images) {
  const list = [...(images || [])].sort((a, b) => (a.width || 0) - (b.width || 0));
  return list.find((img) => (img.width || 0) >= 64) || list[list.length - 1] || null;
}

function MediaTile({ item, compact, onPlay, onDetail }) {
  const media = item.track || item;
  const image = largestImage(media.album?.images || media.images || []);
  const type = media.type || "track";
  const open = () => {
    if (type === "track" && media.uri) {
      onPlay("/api/player/play", { uri: media.uri }, "PUT");
      return;
    }
    if (media.id && (type === "album" || type === "playlist" || type === "artist")) {
      onDetail(`${type}s`, media.id);
      return;
    }
    if (media.uri) {
      onPlay("/api/player/play", { contextUri: media.uri }, "PUT");
    }
  };
  return (
    <button type="button" className={`tile ${compact ? "compactTile" : ""}`} onClick={open}>
      {image
        ? <img className="tileArt" src={image.url} alt="" draggable={false} />
        : <div className="tileArt" />
      }
      <span title={media.name}>{media.name}</span>
      <small>{artists(media) || media.owner?.display_name || readableType(media) || type}</small>
    </button>
  );
}

function buildSections(home, searchResults) {
  const sections = [];
  if (searchResults) {
    addSection(sections, "Songs", searchResults.tracks?.items, { layout: "list" });
    addSection(sections, "Albums", searchResults.albums?.items);
    addSection(sections, "Artists", searchResults.artists?.items);
    addSection(sections, "Playlists", searchResults.playlists?.items?.filter(Boolean));
    return sections;
  }
  addSection(sections, "Your Playlists", home?.playlists?.items);
  addSection(sections, "Recently Played", home?.recent?.items);
  addSection(sections, "Top Tracks", home?.topTracks?.items);
  addSection(sections, "Top Artists", home?.topArtists?.items);
  return sections;
}

function addSection(sections, title, items = [], options = {}) {
  const cleaned = items?.filter(Boolean) || [];
  if (cleaned.length) sections.push({ title, items: cleaned, ...options });
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    ...options
  });
  const text = await response.text();
  const json = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(json?.error || response.statusText);
  return json;
}

const SCROLL_GESTURE_LOCK_PX = 10;
const SCROLL_AXIS_DOMINANCE = 1.2;
const VERTICAL_SCROLL_SELECTOR = ".libraryScroll, .detail, .queueDrawerList";

function useScrollGestures() {
  useEffect(() => {
    let gesture = null;
    let suppressClickUntil = 0;

    const findVerticalScroller = (target) => target.closest(VERTICAL_SCROLL_SELECTOR);
    const findHorizontalScroller = (target) => target.closest('[data-scroll="x"]');

    const releaseGesture = (event) => {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      if (gesture.captured && gesture.activeScroller) {
        try {
          gesture.activeScroller.releasePointerCapture(event.pointerId);
        } catch (_error) {
        }
      }
      gesture = null;
    };

    const onPointerDown = (event) => {
      if (event.button > 0) return;
      const verticalScroller = findVerticalScroller(event.target);
      if (!verticalScroller) return;
      const horizontalScroller = findHorizontalScroller(event.target);
      gesture = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        verticalScroller,
        horizontalScroller,
        verticalTop: verticalScroller.scrollTop,
        horizontalLeft: horizontalScroller?.scrollLeft ?? 0,
        mode: null,
        activeScroller: null,
        captured: false,
        moved: false
      };
    };

    const onPointerMove = (event) => {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      const dx = event.clientX - gesture.x;
      const dy = event.clientY - gesture.y;

      if (!gesture.mode) {
        if (Math.hypot(dx, dy) < SCROLL_GESTURE_LOCK_PX) return;
        if (Math.abs(dy) >= Math.abs(dx) * SCROLL_AXIS_DOMINANCE) {
          gesture.mode = "vertical";
          gesture.activeScroller = gesture.verticalScroller;
        } else if (gesture.horizontalScroller && Math.abs(dx) >= Math.abs(dy) * SCROLL_AXIS_DOMINANCE) {
          gesture.mode = "horizontal";
          gesture.activeScroller = gesture.horizontalScroller;
        } else {
          return;
        }
        try {
          gesture.activeScroller.setPointerCapture(event.pointerId);
          gesture.captured = true;
        } catch (_error) {
        }
      }

      gesture.moved = true;
      if (gesture.mode === "vertical") {
        gesture.verticalScroller.scrollTop = gesture.verticalTop - dy;
        event.preventDefault();
        return;
      }
      if (gesture.mode === "horizontal") {
        gesture.horizontalScroller.scrollLeft = gesture.horizontalLeft - dx;
        event.preventDefault();
      }
    };

    const finish = (event) => {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      if (gesture.moved) suppressClickUntil = Date.now() + 120;
      releaseGesture(event);
    };

    const onClick = (event) => {
      if (Date.now() > suppressClickUntil) return;
      if (event.target.closest(".tile, .trackRow, .queueRow, button, a")) return;
      event.preventDefault();
      event.stopPropagation();
    };

    const onWheel = (event) => {
      const horizontalScroller = findHorizontalScroller(event.target);
      if (!horizontalScroller) return;
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        horizontalScroller.scrollLeft += event.deltaX;
        event.preventDefault();
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("pointermove", onPointerMove, { passive: false });
    document.addEventListener("pointercancel", finish);
    document.addEventListener("pointerup", finish);
    document.addEventListener("click", onClick, true);
    document.addEventListener("wheel", onWheel, { passive: false, capture: true });
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointercancel", finish);
      document.removeEventListener("pointerup", finish);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("wheel", onWheel, true);
    };
  }, []);
}

function useProgress(player, now) {
  const baseRef = useRef(0);
  const anchorRef = useRef(Date.now());
  const trackIdRef = useRef(null);
  const playingRef = useRef(false);

  const serverProgress = player?.progress_ms ?? 0;
  const trackId = player?.item?.id ?? null;
  const playing = Boolean(player?.is_playing);

  useLayoutEffect(() => {
    if (trackId !== trackIdRef.current) {
      trackIdRef.current = trackId;
      baseRef.current = serverProgress;
      anchorRef.current = Date.now();
      playingRef.current = playing;
      return;
    }

    if (playing !== playingRef.current) {
      playingRef.current = playing;
      baseRef.current = serverProgress;
      anchorRef.current = Date.now();
      return;
    }

    if (!playing) {
      baseRef.current = serverProgress;
      return;
    }

    const estimated = baseRef.current + (Date.now() - anchorRef.current);
    if (Math.abs(serverProgress - estimated) >= PROGRESS_DRIFT_MS) {
      baseRef.current = serverProgress;
      anchorRef.current = Date.now();
    }
  }, [trackId, playing, serverProgress]);

  if (!playing) return serverProgress;
  return baseRef.current + (now - anchorRef.current);
}

function largestImage(images) {
  return [...(images || [])].sort((a, b) => (b.width || 0) - (a.width || 0))[0] || null;
}

function artists(item) {
  return item?.artists?.map((a) => a.name).join(", ") || "";
}

function readableType(item) {
  if (!item) return "";
  return item.type ? item.type[0].toUpperCase() + item.type.slice(1) : "";
}

function contextName(player, item) {
  if (player?.context_label?.name) {
    return player.context_label;
  }

  const type = readableContextType(player?.context?.type);
  if (type === "album" && item?.album?.name) {
    return { type: "album", name: item.album.name };
  }
  if (type === "artist") {
    const name = artists(item);
    if (name) return { type: "artist", name };
  }
  if (type === "playlist") {
    return { type: "playlist", name: "Playlist" };
  }
  if (type === "podcast") {
    return { type: "podcast", name: item?.name || "Podcast" };
  }
  if (type === "your library") {
    return { type: "your library", name: "Liked Songs" };
  }

  return { type: type || "Spotify", name: player?.device?.name || "Spotify" };
}

function readableContextType(type) {
  if (type === "playlist_v2") return "playlist";
  if (type === "show") return "podcast";
  if (type === "collection") return "your library";
  return type || "Spotify";
}

function formatMs(ms = 0) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function nextRepeat(state) {
  if (state === "off") return "context";
  if (state === "context") return "track";
  return "off";
}

function shouldOpenNowPlaying(url) {
  return url.endsWith("/player/play");
}

function localPlayerRefreshDelays(payload) {
  const name = payload?.PLAYER_EVENT;
  if (name === "changed" || name === "change" || name === "track_changed") {
    return [400, 1200, 2500];
  }
  if (name === "playing" || name === "paused" || name === "stopped" || name === "start" || name === "stop") {
    return [500, 1500];
  }
  return [700, 1800];
}

function localPlayerShouldShowNow(payload) {
  const name = payload?.PLAYER_EVENT;
  return (
    name === "playing" ||
    name === "start" ||
    name === "started" ||
    name === "changed" ||
    name === "change" ||
    name === "track_changed" ||
    name === "preloading"
  );
}

function applyLocalPlayerHint(player, payload) {
  const event = payload?.PLAYER_EVENT;
  if (!event) return player;

  const base = player
    ? {
        ...player,
        item: player.item ? { ...player.item } : player.item,
        device: player.device ? { ...player.device } : player.device
      }
    : {
        is_playing: false,
        progress_ms: 0,
        item: null,
        shuffle_state: false,
        repeat_state: "off"
      };

  const positionMs = Number(payload.POSITION_MS);
  const progress_ms = Number.isFinite(positionMs) ? positionMs : base.progress_ms || 0;

  if (event === "playing" || event === "start" || event === "started") {
    return { ...base, is_playing: true, progress_ms };
  }
  if (event === "paused" || event === "pause") {
    return { ...base, is_playing: false, progress_ms };
  }
  if (event === "stopped" || event === "stop") {
    return { ...base, is_playing: false, progress_ms };
  }
  if (event === "changed" || event === "change" || event === "track_changed" || event === "preloading") {
    return { ...base, is_playing: true, progress_ms };
  }
  if (event === "volume_set") {
    const volume = Number(payload.VOLUME);
    if (!Number.isFinite(volume) || !base.device) return base;
    return {
      ...base,
      device: { ...base.device, volume_percent: Math.max(0, Math.min(100, volume)) }
    };
  }
  return base;
}

function mergePlayerState(current, incoming, lastPlaybackAt) {
  if (incoming?.item) return incoming;
  if (incoming?.is_playing) return incoming;
  const graceMs = 8000;
  if (current?.item && Date.now() - lastPlaybackAt < graceMs) {
    return current;
  }
  return incoming;
}

function applyPlayerOptimistic(player, url, body) {
  if (!player) return player;
  const next = { ...player, device: player.device ? { ...player.device } : undefined };

  if (url.includes("/pause")) {
    next.is_playing = false;
    return next;
  }
  if (url.endsWith("/player/play")) {
    next.is_playing = true;
    return next;
  }
  if (url.includes("/shuffle")) {
    next.shuffle_state = Boolean(body?.state);
    return next;
  }
  if (url.includes("/repeat")) {
    next.repeat_state = body?.state || "off";
    return next;
  }
  if (url.includes("/seek")) {
    next.progress_ms = Number(body?.positionMs) || 0;
    return next;
  }
  if (url.includes("/volume") && next.device) {
    next.device.volume_percent = safeVolumePercent(body?.percent);
    return next;
  }
  return next;
}

function safeVolumePercent(value) {
  const int = Number(value);
  if (!Number.isFinite(int)) return 50;
  return Math.max(0, Math.min(100, Math.round(int)));
}

function demoCommand(current, url, body) {
  const base = { ...demoPlayer(), ...current };
  if (url.includes("/pause")) return { ...base, is_playing: false };
  if (url.endsWith("/player/play") && body?.uri) {
    const track = findDemoTrackByUri(body.uri);
    return { ...base, item: track, is_playing: true };
  }
  if (url.endsWith("/player/play")) return { ...base, is_playing: true };
  if (url.includes("/shuffle")) return { ...base, shuffle_state: Boolean(body?.state) };
  if (url.includes("/repeat")) {
    return { ...base, repeat_state: body?.state || nextRepeat(base.repeat_state || "off") };
  }
  if (url.includes("/seek")) return { ...base, progress_ms: Number(body?.positionMs) || 0 };
  if (url.includes("/volume")) {
    return {
      ...base,
      device: { ...base.device, volume_percent: safeVolumePercent(body?.percent) }
    };
  }
  return base;
}

function findDemoTrackByUri(uri) {
  const tracks = [demoPlayer().item, ...demoQueue(null)];
  return tracks.find((track) => track.uri === uri) || demoPlayer().item;
}

function demoDetail(kind, id) {
  if (kind === "artists") return demoArtistDetail(id);
  if (kind === "albums") return demoAlbumDetail(id);
  if (kind === "playlists") {
    const playlist =
      demoHome().playlists.items.find((item) => item.id === id) ||
      demoHome().playlists.items[0];
    return {
      ...playlist,
      tracks: { items: demoQueue(null).map((track) => ({ track })) }
    };
  }
  return demoArtistDetail(id);
}

function demoAlbumItem(id, name, artist, year, colors) {
  return {
    id,
    name,
    type: "album",
    uri: `spotify:album:${id}`,
    release_date: year,
    artists: [{ name: artist }],
    images: [demoImage(name, colors)]
  };
}

function demoArtistDetail(id) {
  const artist =
    demoHome().topArtists.items.find((item) => item.id === id) ||
    demoArtist("artist-2", "Frank Sinatra", ["#091821", "#b08148", "#221927"]);
  const artistName = artist.name;
  const albums = [
    demoAlbumItem("album-cycles", "Cycles", artistName, "1968", ["#051b24", "#b4834f", "#22192a"]),
    demoAlbumItem("album-dream", "Dream", artistName, "1999", ["#142830", "#6a9ab0", "#ddd5c8"]),
    demoAlbumItem("album-pretty", "Pretty World", artistName, "2000", ["#1a3a52", "#8cb4d8", "#f0e6d8"])
  ];
  const topTracks = [
    demoTrack("sinatra-1", "My Way Of Life", artistName, "Cycles", "1968", ["#051b24", "#b4834f", "#22192a"]),
    demoTrack("sinatra-2", "Fly Me To The Moon", artistName, "It Might as Well Be Swing", "1964", ["#1a2744", "#c9a24d", "#22192a"]),
    demoTrack("sinatra-3", "The Way You Look Tonight", artistName, "Sinatra Sings...", "1962", ["#241018", "#9d7d5c", "#e8dfd0"])
  ];
  return {
    ...artist,
    genres: ["jazz", "vocal jazz", "swing"],
    albums,
    topTracks
  };
}

function demoAlbumDetail(id) {
  const artistDetail = demoArtistDetail("artist-2");
  const album = artistDetail.albums.find((item) => item.id === id) || artistDetail.albums[0];
  const tracks = artistDetail.topTracks.map((track) => ({
    ...track,
    album: { name: album.name, images: album.images }
  }));
  return { ...album, tracks: { items: tracks } };
}

function demoQueue(currentId) {
  const tracks = [
    demoTrack("q1", "Wave", "Lisa Ono", "Pretty World", "2000", ["#1a3a52", "#8cb4d8", "#f0e6d8"]),
    demoTrack("q2", "Dindi", "Lisa Ono", "Pretty World", "2000", ["#2a1f3d", "#9a7ab8", "#e8dfd0"]),
    demoTrack("q3", "Tea for Two", "Lisa Ono", "Dream", "1999", ["#142830", "#6a9ab0", "#ddd5c8"]),
    demoTrack("q4", "Sway", "Lisa Ono", "Dream", "1999", ["#301820", "#c07070", "#efe8dc"])
  ];
  return tracks.filter((track) => track.id !== currentId);
}

function demoPlayer() {
  const artistColors = ["#091821", "#b08148", "#221927"];
  return {
    is_playing: true,
    progress_ms: 174000,
    shuffle_state: true,
    repeat_state: "off",
    context: { type: "playlist", uri: "spotify:playlist:demo-jazz" },
    context_label: { type: "playlist", name: "Late Night Jazz" },
    device: new URLSearchParams(window.location.search).get("on") === "computer"
      ? { name: "Living-room PC", type: "Computer", volume_percent: 68 }
      : { name: "Living-room speaker", type: "Speaker", volume_percent: 68 },
    item: {
      ...demoTrack("demo-way", "My Way Of Life", "Frank Sinatra", "Cycles", "1968", ["#051b24", "#b4834f", "#22192a"]),
      saved: false,
      artists: [{
        name: "Frank Sinatra",
        images: [demoImage("Frank Sinatra", artistColors)]
      }]
    }
  };
}

function demoSearch(query) {
  const home = demoHome();
  const q = query.toLowerCase();
  const tracks = [...home.recent.items.map((row) => row.track), ...home.topTracks.items];
  const match = (text) => String(text || "").toLowerCase().includes(q);
  const hit = tracks.filter((t) => match(t.name) || t.artists?.some((a) => match(a.name)));
  return {
    tracks: { items: hit.length ? hit : tracks },
    albums: { items: tracks.map((t) => t.album).filter(Boolean).slice(0, 4) },
    artists: { items: home.topArtists.items },
    playlists: { items: home.playlists.items }
  };
}

function demoHome() {
  const owner = "MostOriginalIGN";
  const playlists = [
    demoPlaylist("playlist-chill", "Chill Vibes", owner, ["#2a3d5c", "#6b8cae", "#d4e4f0"]),
    demoPlaylist("playlist-late-night", "Late Night Jazz", owner, ["#1a1a2e", "#16213e", "#0f3460"]),
    demoPlaylist("playlist-favorites", "Favorites", owner, ["#3d2c29", "#7d5a50", "#c9a88c"]),
    demoPlaylist("playlist-road-trip", "Road Trip", owner, ["#2d5016", "#7cb342", "#fff59d"]),
    demoPlaylist("playlist-workout", "Workout Mix", owner, ["#1a1a1a", "#e53935", "#ff7043"])
  ];
  const recentTracks = [
    demoRecent("recent-1", "Vacations", "Next Exit", "Changes", "2024", ["#bad5d8", "#6c422c", "#141216"]),
    demoRecent("recent-2", "Laufey", "From The Start", "Bewitched", "2023", ["#ead0b0", "#45312b", "#111"]),
    demoRecent("recent-3", "The Marias", "No One Noticed", "Submarine", "2024", ["#95b6e9", "#231b2c", "#eef2d9"]),
    demoRecent("recent-4", "Bryant Barnes", "Adore You", "Vanity", "2024", ["#1c1b1c", "#785c47", "#cbbda6"]),
    demoRecent("recent-5", "beabadoobee", "Beaches", "This Is How Tomorrow Moves", "2024", ["#c7e4ef", "#5f7a84", "#f4f0d7"])
  ];
  const topTracks = [
    demoTrack("top-1", "Discover Weekly", "Spotify", "Your shortcut to hidden gems", "2026", ["#ff543d", "#111", "#a25bfd"]),
    demoTrack("top-2", "Daily Mix 01", "Bryant Barnes, Rocco", "Made For", "2026", ["#262018", "#6a795d", "#32e7d3"]),
    demoTrack("top-3", "Daily Mix 02", "d4vd, The Marias", "Made For", "2026", ["#f4f2e6", "#252a22", "#d7ff42"]),
    demoTrack("top-4", "Daily Mix 03", "LE SSERAFIM, NMIXX", "Made For", "2026", ["#cfedf2", "#ff523d", "#8bcae1"]),
    demoTrack("top-5", "Daily Mix 04", "Anthony Lazaro, Laufey", "Made For", "2026", ["#171717", "#db8bb8", "#efefef"])
  ];
  const artistsList = [
    demoArtist("artist-1", "Laufey", ["#a78be4", "#2b2541", "#f1d1b6"]),
    demoArtist("artist-2", "Frank Sinatra", ["#091821", "#b08148", "#221927"]),
    demoArtist("artist-3", "The Marias", ["#a8d1df", "#1f2630", "#f4e8d6"]),
    demoArtist("artist-4", "KATSEYE", ["#3450c9", "#f5d09b", "#111"])
  ];
  return {
    playlists: { items: playlists },
    recent: { items: recentTracks },
    topTracks: { items: topTracks },
    topArtists: { items: artistsList }
  };
}

function demoRecent(id, artist, name, album, year, colors) {
  return { played_at: id, track: demoTrack(id, name, artist, album, year, colors) };
}

function demoTrack(id, name, artist, album, year, colors) {
  return {
    id, name, type: "track",
    uri: `spotify:track:${id}`,
    duration_ms: 187000,
    artists: [{ name: artist }],
    album: { name: album, release_date: year, images: [demoImage(name, colors)] }
  };
}

function demoPlaylist(id, name, owner, colors) {
  return {
    id, name, type: "playlist",
    uri: `spotify:playlist:${id}`,
    owner: { display_name: owner },
    images: [demoImage(name, colors)]
  };
}

function demoArtist(id, name, colors) {
  return {
    id, name, type: "artist",
    uri: `spotify:artist:${id}`,
    images: [demoImage(name, colors)]
  };
}

function demoImage(label, [a, b, c]) {
  const short = label.split(" ").slice(0, 2).join(" ");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${a}"/><stop offset=".55" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient></defs><rect width="300" height="300" fill="url(#g)"/><circle cx="236" cy="58" r="74" fill="rgba(255,255,255,.1)"/><circle cx="62" cy="236" r="88" fill="rgba(0,0,0,.14)"/><text x="22" y="248" font-family="Arial, sans-serif" font-size="30" font-weight="700" fill="white">${escapeSvg(short)}</text></svg>`;
  return {
    url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    width: 300, height: 300
  };
}

function escapeSvg(value) {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&apos;"
  })[char]);
}

createRoot(document.getElementById("root")).render(<App />);

