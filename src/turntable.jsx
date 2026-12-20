import React, { useEffect, useRef, useState } from "react";
import {
  Laptop,
  ListMusic,
  MicVocal,
  Smartphone,
  Speaker,
  Tv,
  Minus,
  Pause,
  Play,
  Plus,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Maximize2,
  X
} from "lucide-react";
import { useCoverColors } from "./coverColors.js";
import "./turntable.css";
import { LyricsPanel } from "./lyrics.jsx";

export function DeviceIcon({ type, size = 28 }) {
  const t = String(type || "").toLowerCase();
  if (t === "computer") return <Laptop size={size} strokeWidth={2.2} />;
  if (t === "smartphone" || t === "tablet") return <Smartphone size={size} strokeWidth={2.2} />;
  if (t === "tv" || t === "castvideo") return <Tv size={size} strokeWidth={2.2} />;
  return <Speaker size={size} strokeWidth={2.2} />;
}

const VOLUME_STEP = 5;
const VOLUME_SEND_DELAY_MS = 500;

function formatMs(ms) {
  const total = Math.max(0, Math.floor((ms || 0) / 1000));
  const m = Math.floor(total / 60);
  const s = String(total % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function pickImage(images) {
  const list = [...(images || [])].sort((a, b) => (a.width || 0) - (b.width || 0));
  // Smallest image that is still sharp on a ~150px label.
  return list.find((img) => (img.width || 0) >= 300) || list[list.length - 1] || null;
}

export function Turntable({ item, player, progress, onCommand, onSearch, onLibrary, onDevices, homeDeviceName, lyrics, lyricsOpen, lyricsFull, onToggleLyrics, onCloseLyrics }) {
  const isPlaying = Boolean(player?.is_playing);
  const shuffleOn = Boolean(player?.shuffle_state);
  const duration = item?.duration_ms || 0;
  const art = pickImage(item?.album?.images || item?.images);
  const colors = useCoverColors(art?.url);
  const artist = item?.artists?.map((a) => a.name).join(", ") || item?.show?.name || "";

  const deviceName = player?.device?.name || "";
  const awayFromHome = Boolean(deviceName && homeDeviceName && deviceName !== homeDeviceName);
  const remoteVolume = player?.device?.volume_percent;
  const supportsVolume = player?.device?.supports_volume !== false;
  const [volume, setVolume] = useState(remoteVolume ?? 50);
  const sendTimer = useRef(null);
  const pending = useRef(false);

  useEffect(() => {
    if (!pending.current && typeof remoteVolume === "number") setVolume(remoteVolume);
  }, [remoteVolume]);

  useEffect(() => () => clearTimeout(sendTimer.current), []);

  const sendVolumeNow = (value) => {
    clearTimeout(sendTimer.current);
    pending.current = false;
    onCommand("/api/player/volume", { percent: value });
  };

  // Drag (or tap) anywhere on the bar. The level follows the finger and is
  // sent to the speaker once, when the finger lifts.
  const barRef = useRef(null);
  const dragging = useRef(false);
  const [isDragging, setIsDragging] = useState(false);
  const levelFromPointer = (event) => {
    const rect = barRef.current.getBoundingClientRect();
    const ratio = (rect.bottom - event.clientY) / rect.height;
    return Math.max(0, Math.min(100, Math.round(ratio * 100)));
  };
  const onBarDown = (event) => {
    if (!supportsVolume) return;
    event.preventDefault();
    dragging.current = true;
    setIsDragging(true);
    pending.current = true;
    clearTimeout(sendTimer.current);
    try { barRef.current.setPointerCapture(event.pointerId); } catch (_error) {}
    setVolume(levelFromPointer(event));
  };
  const onBarMove = (event) => {
    if (!dragging.current) return;
    setVolume(levelFromPointer(event));
  };
  const onBarUp = (event) => {
    if (!dragging.current) return;
    dragging.current = false;
    setIsDragging(false);
    const value = levelFromPointer(event);
    setVolume(value);
    sendVolumeNow(value);
  };

  const nudgeVolume = (delta) => {
    setVolume((current) => {
      const next = Math.max(0, Math.min(100, current + delta));
      pending.current = true;
      clearTimeout(sendTimer.current);
      sendTimer.current = setTimeout(() => {
        pending.current = false;
        onCommand("/api/player/volume", { percent: next });
      }, VOLUME_SEND_DELAY_MS);
      return next;
    });
  };

  // Seek: drag (or tap) the progress bar. The thumb and time follow the
  // finger; the new position is sent once, when the finger lifts.
  const seekRef = useRef(null);
  const seeking = useRef(false);
  const [seekMs, setSeekMs] = useState(null);
  const [isSeeking, setIsSeeking] = useState(false);
  const seekHold = useRef(null);
  const msFromPointer = (event) => {
    const rect = (event.currentTarget || seekRef.current).getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    return Math.round(ratio * duration);
  };
  const onSeekDown = (event) => {
    if (!duration) return;
    event.preventDefault();
    seeking.current = true;
    setIsSeeking(true);
    clearTimeout(seekHold.current);
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch (_error) {}
    setSeekMs(msFromPointer(event));
  };
  const onSeekMove = (event) => {
    if (seeking.current) setSeekMs(msFromPointer(event));
  };
  const onSeekUp = (event) => {
    if (!seeking.current) return;
    seeking.current = false;
    setIsSeeking(false);
    const value = msFromPointer(event);
    setSeekMs(value);
    onCommand("/api/player/seek", { positionMs: value });
    // Keep showing the new spot briefly so a slow refresh can't make it jump back.
    seekHold.current = setTimeout(() => setSeekMs(null), 1500);
  };
  const onSeekCancel = () => {
    seeking.current = false;
    setIsSeeking(false);
    setSeekMs(null);
  };
  useEffect(() => () => clearTimeout(seekHold.current), []);
  useEffect(() => {
    // A song change can remove the bar mid-drag; don't leave it "held".
    seeking.current = false;
    setIsSeeking(false);
    setSeekMs(null);
  }, [item?.id]);
  const shownMs = seekMs ?? progress;
  const shownPct = duration ? Math.min(100, (shownMs / duration) * 100) : 0;

  const togglePlay = () =>
    isPlaying
      ? onCommand("/api/player/pause", null, "PUT")
      : onCommand("/api/player/play", {}, "PUT");

  return (
    <section
      className={`tt ${isPlaying ? "is-playing" : ""} ${art ? "has-art" : ""} ${lyricsOpen && lyrics ? "is-lyrics" : ""}`}
      style={{
        "--tt-accent": colors.accent,
        "--tt-on-accent": colors.onAccent,
        "--tt-highlight": colors.highlight
      }}
    >
      {art ? (
        <div
          key={art.url}
          className="ttBackdrop"
          style={{ backgroundImage: `url("${art.url}")` }}
          aria-hidden="true"
        />
      ) : null}
      <div className="ttShade" aria-hidden="true" />
      <div className={`ttDeck ${lyricsOpen && lyrics ? "is-lyrics" : ""}`}>
        {lyricsOpen && lyrics && !lyricsFull ? (
          <LyricsPanel lyrics={lyrics} progress={progress} onSeek={(ms) => onCommand("/api/player/seek", { positionMs: ms })} />
        ) : null}
        {lyrics ? (
          <button
            type="button"
            className={`lyButton ${lyricsOpen ? "is-on" : ""}`}
            onClick={onToggleLyrics}
            aria-label={lyricsOpen ? "Lyrics: full screen" : "Lyrics"}
          >
            <MicVocal size={24} strokeWidth={2.2} />
            <span>Lyrics</span>
            {lyricsOpen ? <span className="lyNext" aria-hidden="true"><Maximize2 size={18} strokeWidth={2.6} /></span> : null}
          </button>
        ) : null}
        <div className="ttDeckInner">
        <div className="ttDiscShadow" />
        <div className="ttDisc">
          <div className="ttGrooves" />
          <div className="ttLabel">
            {art ? <img src={art.url} alt="" draggable="false" /> : <div className="ttLabelEmpty" />}
            <div className="ttSpindle" />
          </div>
        </div>
        <div className="ttSheen" aria-hidden="true" />
        <div className="ttArmBase" aria-hidden="true" />
        <div className="ttArm" aria-hidden="true">
          <div className="ttArmRod" />
          <div className="ttArmHead" />
        </div>
        </div>
      </div>

      {lyricsOpen && lyricsFull && lyrics ? (
        <div className="lyFull" role="dialog" aria-modal="true" aria-label="Lyrics">
          <div className="lyFullHead">
            {art ? <img src={art.url} alt="" draggable="false" /> : null}
            <div className="lyFullHeadText">
              <div className="lyFullTitle">{item?.name}</div>
              <div className="lyFullArtist">{artist}</div>
            </div>
          </div>
          <div className="lyFullLyrics">
            <LyricsPanel lyrics={lyrics} progress={progress} onSeek={(ms) => onCommand("/api/player/seek", { positionMs: ms })} />
          </div>
          <div className="lyFullBar">
            <button type="button" className="lyButton is-on lyFullClose" onClick={onCloseLyrics}>
              <X size={22} strokeWidth={2.4} />
              <span>Close lyrics</span>
            </button>
            <button type="button" className="lyFullBtn" onClick={() => onCommand("/api/player/previous")} aria-label="Previous song">
              <SkipBack size={28} fill="currentColor" />
            </button>
            <button type="button" className="lyFullBtn is-play" onClick={togglePlay} aria-label={isPlaying ? "Pause" : "Play"}>
              {isPlaying ? <Pause size={30} fill="currentColor" /> : <Play size={30} fill="currentColor" />}
            </button>
            <button type="button" className="lyFullBtn" onClick={() => onCommand("/api/player/next")} aria-label="Next song">
              <SkipForward size={28} fill="currentColor" />
            </button>
            <span className="lyFullTime">{formatMs(shownMs)}</span>
            <div
              className={`ttSeek lyFullSeek ${isSeeking ? "is-dragging" : ""}`}
            role="slider"
            tabIndex={0}
            aria-label="Song position"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration / 1000)}
            aria-valuenow={Math.round(shownMs / 1000)}
            aria-valuetext={formatMs(shownMs)}
            onPointerDown={onSeekDown}
            onPointerMove={onSeekMove}
            onPointerUp={onSeekUp}
            onPointerCancel={onSeekCancel}
            >
              <div className="ttTrack">
                <div className="ttFill" style={{ width: `${shownPct}%` }} />
                <div className="ttThumb" style={{ left: `${shownPct}%` }} />
              </div>
            </div>
            <span className="lyFullTime">{formatMs(duration)}</span>
          </div>
        </div>
      ) : null}

      <div className="ttInfo">
        <div className="ttTopRow">
          <button className="ttSquare" onClick={onSearch} aria-label="Search">
            <Search size={28} strokeWidth={2.2} />
          </button>
          <button className="ttSquare" onClick={onLibrary} aria-label="Library">
            <ListMusic size={28} strokeWidth={2.2} />
          </button>
          <button
            className={`ttSquare ${awayFromHome ? "is-on" : ""}`}
            onClick={onDevices}
            aria-label={`Playing on ${deviceName}. Choose a device`}
          >
            <DeviceIcon type={player?.device?.type} />
          </button>
          <div className="ttSpacer" />
          <button
            className={`ttSquare ${shuffleOn ? "is-on" : ""}`}
            onClick={() => onCommand("/api/player/shuffle", { state: !shuffleOn })}
            aria-label="Shuffle"
            aria-pressed={shuffleOn}
          >
            <Shuffle size={28} strokeWidth={2.2} />
          </button>
        </div>

        <div className="ttText" key={item?.id || item?.name}>
          <h1 className="ttTitle">{item?.name || "Nothing playing"}</h1>
          <p className="ttArtist">{artist}</p>
          {deviceName ? (
            <button className={`ttDevice ${awayFromHome ? "is-away" : ""}`} onClick={onDevices}>
              <DeviceIcon type={player?.device?.type} size={16} />
              <span>{deviceName}</span>
            </button>
          ) : null}
        </div>

        <div className="ttProgress">
          <div
            ref={seekRef}
            className={`ttSeek ${isSeeking ? "is-dragging" : ""}`}
            role="slider"
            tabIndex={0}
            aria-label="Song position"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration / 1000)}
            aria-valuenow={Math.round(shownMs / 1000)}
            aria-valuetext={formatMs(shownMs)}
            onPointerDown={onSeekDown}
            onPointerMove={onSeekMove}
            onPointerUp={onSeekUp}
            onPointerCancel={onSeekCancel}
          >
            <div className="ttTrack">
              <div className="ttFill" style={{ width: `${shownPct}%` }} />
              <div className="ttThumb" style={{ left: `${shownPct}%` }} />
            </div>
          </div>
          <div className="ttTimes">
            <span>{formatMs(shownMs)}</span>
            <span>{formatMs(duration)}</span>
          </div>
        </div>

        <div className="ttControls">
          <button className="ttRound" onClick={() => onCommand("/api/player/previous")} aria-label="Previous song">
            <SkipBack size={30} fill="currentColor" />
          </button>
          <button className="ttPlay" onClick={togglePlay} aria-label={isPlaying ? "Pause" : "Play"}>
            {isPlaying ? <Pause size={48} fill="currentColor" /> : <Play size={48} fill="currentColor" />}
          </button>
          <button className="ttRound" onClick={() => onCommand("/api/player/next")} aria-label="Next song">
            <SkipForward size={30} fill="currentColor" />
          </button>
        </div>
      </div>

      <div className={`ttVolume ${supportsVolume ? "" : "is-disabled"}`}>
        <button className="ttVolBtn" onClick={() => nudgeVolume(VOLUME_STEP)} disabled={!supportsVolume} aria-label="Volume up">
          <Plus size={28} strokeWidth={2.6} />
        </button>
        <div
          ref={barRef}
          className={`ttVolBar ${isDragging ? "is-dragging" : ""}`}
          role="slider"
          aria-label="Volume"
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={volume}
          onPointerDown={onBarDown}
          onPointerMove={onBarMove}
          onPointerUp={onBarUp}
          onPointerCancel={onBarUp}
        >
          <div className="ttVolTrack">
            <div className="ttVolFill" style={{ height: `${volume}%` }} />
          </div>
          <div className="ttVolThumb" style={{ bottom: `${volume}%` }} />
        </div>
        <div className="ttVolText">{volume}%</div>
        <button className="ttVolBtn" onClick={() => nudgeVolume(-VOLUME_STEP)} disabled={!supportsVolume} aria-label="Volume down">
          <Minus size={28} strokeWidth={2.6} />
        </button>
      </div>
    </section>
  );
}
