import React, { useEffect, useRef } from "react";

// Scrolling lyrics for the record deck. `lyrics` is { synced: [{ t, text }] }
// (t in ms) or { plain: "line\nline" }; synced lines follow the song and can be
// tapped to jump there.
export function LyricsPanel({ lyrics, progress, onSeek }) {
  const listRef = useRef(null);
  const loading = Boolean(lyrics?.loading);
  const synced = lyrics?.synced;
  let current = -1;
  if (synced) {
    for (let i = 0; i < synced.length; i += 1) {
      if (synced[i].t <= progress) current = i;
      else break;
    }
  }

  useEffect(() => {
    if (!synced || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-line="${Math.max(current, 0)}"]`);
    if (el) {
      const list = listRef.current;
      list.scrollTo({ top: el.offsetTop - list.clientHeight * 0.42 + el.clientHeight / 2, behavior: "smooth" });
    }
  }, [current, synced]);

  if (loading) {
    return (
      <div className="lyPanel is-loading" ref={listRef}>
        <p className="lyLoading">♪</p>
      </div>
    );
  }
  if (synced) {
    return (
      <div className="lyPanel is-synced" ref={listRef}>
        <div className="lyPad" />
        {synced.map((line, i) => (
          <button
            key={i}
            type="button"
            data-line={i}
            className={`lyLine ${i === current ? "is-now" : ""} ${i < current ? "is-past" : ""}`}
            onClick={() => onSeek?.(line.t)}
          >
            <span className="lyText">{line.text || "♪"}</span>
          </button>
        ))}
        <div className="lyPad" />
      </div>
    );
  }
  return (
    <div className="lyPanel is-plain" ref={listRef}>
      <p className="lyNote">These lyrics aren't timed — swipe to scroll</p>
      {String(lyrics?.plain || "").split("\n").map((line, i) => (
        <p key={i} className="lyPlainLine">{line || "\u00a0"}</p>
      ))}
    </div>
  );
}

// Original placeholder lines for demo mode (not a real song).
export function demoLyrics(kind) {
  const lines = [
    "Streetlights humming soft and low",
    "Coffee cooling by the window",
    "Every record that we know",
    "Spins a little slower now",
    "",
    "Hold the moment, let it ring",
    "Brass and piano, everything",
    "Midnight hums the songs we sing",
    "Round and round and round",
    "",
    "Turn it down, the city sleeps",
    "Count the stars the river keeps",
    "One more chorus, then we leave",
    "Round and round and round"
  ];
  if (kind === "none") return null;
  if (kind === "plain") return { plain: lines.join("\n") };
  return { synced: lines.map((text, i) => ({ t: 150000 + i * 4200, text })) };
}
