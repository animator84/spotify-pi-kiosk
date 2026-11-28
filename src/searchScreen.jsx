import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Clock, Delete, Mic2, Music, Search, X } from "lucide-react";
import { usePrefersVirtualKeyboard } from "./virtualKeyboard.jsx";
import { loadPinyinEngine, pinyinCandidates } from "./pinyin.js";
import { readRecentSearches, readSavedInputMode, saveInputMode } from "./recentSearches.js";
import "./searchScreen.css";

// Search is case-insensitive, so there is no shift key: fewer, bigger keys.
const LETTERS = [
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
  ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
  ["z", "x", "c", "v", "b", "n", "m", "backspace"],
  ["123", "lang", "space", "search"]
];

const NUMBERS = [
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
  ["-", "'", "&", ".", ",", "!", "?", "(", ")"],
  ["#", "/", ":", "+", "@", "$", "%", "backspace"],
  ["abc", "lang", "space", "search"]
];

const SUGGEST_DELAY_MS = 700;
const SUGGEST_MIN_CHARS = 2;

export function SearchScreen({ query, setQuery, onSubmit, onClose, fetchSuggestions }) {
  const [numbers, setNumbers] = useState(false);
  const [mode, setMode] = useState(readSavedInputMode);
  const [buffer, setBuffer] = useState("");
  const [engine, setEngine] = useState(null);
  const [engineState, setEngineState] = useState("idle");
  const [remote, setRemote] = useState({ q: "", items: [] });
  const [recent] = useState(readRecentSearches);
  const cacheRef = useRef(new Map());
  const requestRef = useRef(0);
  const inputRef = useRef(null);
  const blockOsKeyboard = usePrefersVirtualKeyboard();
  const rows = numbers ? NUMBERS : LETTERS;
  const zh = mode === "zh";

  useEffect(() => {
    if (!blockOsKeyboard) inputRef.current?.focus({ preventScroll: true });
  }, [blockOsKeyboard]);

  // Load the pinyin dictionary the first time Chinese input is used.
  useEffect(() => {
    if (!zh || engine || engineState === "loading") return;
    setEngineState("loading");
    loadPinyinEngine()
      .then((loaded) => {
        setEngine(loaded);
        setEngineState("ready");
      })
      .catch(() => setEngineState("error"));
  }, [zh, engine, engineState]);

  const candidates = useMemo(
    () => (zh && engine ? pinyinCandidates(engine, buffer) : []),
    [zh, engine, buffer]
  );

  // Autocomplete from Spotify, once typing pauses. Cached per query.
  const trimmed = query.trim();
  useEffect(() => {
    if (buffer || trimmed.length < SUGGEST_MIN_CHARS || !fetchSuggestions) return undefined;
    const key = trimmed.toLowerCase();
    if (cacheRef.current.has(key)) {
      setRemote({ q: key, items: cacheRef.current.get(key) });
      return undefined;
    }
    const id = ++requestRef.current;
    const timer = setTimeout(async () => {
      try {
        const items = await fetchSuggestions(trimmed);
        cacheRef.current.set(key, items);
        if (id === requestRef.current) setRemote({ q: key, items });
      } catch (_error) {
        // Suggestions are optional; a failed lookup just shows none.
      }
    }, SUGGEST_DELAY_MS);
    return () => clearTimeout(timer);
  }, [buffer, trimmed, fetchSuggestions]);

  const suggestions = useMemo(() => {
    const lower = trimmed.toLowerCase();
    const recents = recent
      .filter((text) => !lower || (text.toLowerCase().startsWith(lower) && text.toLowerCase() !== lower))
      .slice(0, lower ? 3 : 10)
      .map((text) => ({ text, kind: "recent" }));
    const live = lower && remote.q === lower ? remote.items : [];
    const seen = new Set(recents.map((s) => s.text.toLowerCase()));
    const merged = [...recents];
    for (const item of live) {
      const k = item.text.toLowerCase();
      if (seen.has(k) || k === lower) continue;
      seen.add(k);
      merged.push(item);
    }
    return merged.slice(0, 12);
  }, [recent, remote, trimmed]);

  const submit = useCallback(
    (text) => {
      const finalText = text ?? query + buffer;
      setBuffer("");
      setQuery(finalText);
      if (finalText.trim()) onSubmit(finalText);
    },
    [buffer, onSubmit, query, setQuery]
  );

  // Hold backspace to keep deleting: one character at a time after a short
  // pause, then whole words once it has been held for a while.
  const bufferRef = useRef(buffer);
  bufferRef.current = buffer;
  const repeatRef = useRef({ delay: null, interval: null, startedAt: 0 });

  const deleteBack = (wholeWord) => {
    if (bufferRef.current) {
      setBuffer((current) => (wholeWord ? "" : current.slice(0, -1)));
      return;
    }
    setQuery((current) => {
      if (!wholeWord) return current.slice(0, -1);
      const trimmedEnd = current.replace(/\s+$/, "");
      // Latin words end at a space; for Chinese, remove one character.
      const lastChar = trimmedEnd.slice(-1);
      if (/[\u3400-\u9fff]/.test(lastChar)) return trimmedEnd.slice(0, -1);
      const cut = trimmedEnd.lastIndexOf(" ");
      return cut === -1 ? "" : trimmedEnd.slice(0, cut + 1);
    });
  };

  const stopRepeat = () => {
    clearTimeout(repeatRef.current.delay);
    clearInterval(repeatRef.current.interval);
    repeatRef.current.delay = null;
    repeatRef.current.interval = null;
  };

  const startRepeat = () => {
    stopRepeat();
    deleteBack(false);
    repeatRef.current.startedAt = performance.now();
    repeatRef.current.delay = setTimeout(() => {
      repeatRef.current.interval = setInterval(() => {
        const held = performance.now() - repeatRef.current.startedAt;
        deleteBack(held > 1600);
      }, 90);
    }, 450);
  };

  useEffect(() => stopRepeat, []);

  const pickCandidate = (item) => {
    setQuery((current) => current + item.word);
    setBuffer((current) => current.slice(item.matchedLength || current.length));
  };

  const toggleMode = () => {
    const next = zh ? "en" : "zh";
    if (buffer) {
      setQuery((current) => current + buffer);
      setBuffer("");
    }
    setMode(next);
    saveInputMode(next);
  };

  const press = (key) => {
    if (key === "123") return setNumbers(true);
    if (key === "abc") return setNumbers(false);
    if (key === "lang") return toggleMode();
    if (key === "search") return submit();
    if (key === "backspace") {
      if (buffer) setBuffer((current) => current.slice(0, -1));
      else setQuery((current) => current.slice(0, -1));
      return;
    }
    if (key === "space") {
      if (buffer && candidates.length) pickCandidate(candidates[0]);
      else if (buffer) {
        setQuery((current) => current + buffer + " ");
        setBuffer("");
      } else setQuery((current) => `${current} `);
      return;
    }
    if (zh && !numbers && /^[a-z]$/.test(key)) {
      setBuffer((current) => current + key);
      return;
    }
    if (buffer) {
      setQuery((current) => current + buffer + key);
      setBuffer("");
      return;
    }
    setQuery((current) => current + key);
  };

  const canSearch = (query + buffer).trim().length > 0;

  return (
    <form
      className="ss"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="ssBar">
        <button type="button" className="ssIconBtn" onClick={onClose} aria-label="Close search">
          <ArrowLeft size={28} strokeWidth={2.2} />
        </button>
        <label className="ssField">
          <Search size={24} strokeWidth={2.2} aria-hidden="true" />
          {blockOsKeyboard ? (
            <span className="ssText" aria-label="Search Spotify">
              {query || buffer ? (
                <>
                  <span>{query}</span>
                  <span className="ssBuffer">{buffer}</span>
                  <span className="ssCaret" aria-hidden="true" />
                </>
              ) : (
                <span className="ssPlaceholder">{zh ? "输入拼音 · Songs, artists" : "Songs, artists, albums"}</span>
              )}
            </span>
          ) : (
            <input
              ref={inputRef}
              value={query}
              inputMode="search"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              aria-label="Search Spotify"
              placeholder="Songs, artists, albums"
              onChange={(event) => setQuery(event.target.value)}
            />
          )}
          {query || buffer ? (
            <button
              type="button"
              className="ssClear"
              aria-label="Clear"
              onPointerDown={(event) => {
                event.preventDefault();
                setQuery("");
                setBuffer("");
              }}
            >
              <X size={22} strokeWidth={2.4} />
            </button>
          ) : null}
        </label>
      </div>

      <div className="ssStrip" aria-live="polite">
        {zh && buffer ? (
          <>
            <span className="ssPinyin">{buffer}</span>
            {engineState === "loading" ? <span className="ssHint">加载中… Loading Chinese</span> : null}
            {engineState === "error" ? <span className="ssHint">Chinese input couldn't load</span> : null}
            {candidates.map((item, index) => (
              <button
                key={`${item.word}-${index}`}
                type="button"
                className="ssChip ssChip--hanzi"
                onClick={() => pickCandidate(item)}
              >
                {item.word}
              </button>
            ))}
          </>
        ) : suggestions.length ? (
          suggestions.map((item) => (
            <button
              key={`${item.kind}-${item.text}`}
              type="button"
              className="ssChip"
              onClick={() => submit(item.search || item.text)}
            >
              {item.kind === "recent" ? <Clock size={18} aria-hidden="true" /> : null}
              {item.kind === "artist" ? <Mic2 size={18} aria-hidden="true" /> : null}
              {item.kind === "track" ? <Music size={18} aria-hidden="true" /> : null}
              <span>{item.text}</span>
            </button>
          ))
        ) : (
          <span className="ssHint">
            {zh && engineState === "loading"
              ? "加载中… Loading Chinese input"
              : zh
                ? "Type pinyin, e.g. zhoujielun → 周杰伦"
                : "Suggestions appear as you type"}
          </span>
        )}
      </div>

      <div className="ssKeys" role="group" aria-label="On-screen keyboard">
        {rows.map((row, rowIndex) => (
          <div className="ssRow" key={`${numbers ? "n" : "l"}${rowIndex}`}>
            {row.map((key) => {
              const cls = ["ssKey"];
              if (key === "space") cls.push("ssKey--space");
              if (key === "backspace") cls.push("ssKey--back");
              if (key === "123" || key === "abc" || key === "lang") cls.push("ssKey--mode");
              if (key === "lang" && zh) cls.push("is-on");
              if (key === "search") cls.push("ssKey--go");
              const disabled = key === "search" && !canSearch;
              const label =
                key === "lang" ? (zh ? "中" : "EN")
                  : key === "123" ? "123"
                    : key === "abc" ? "ABC"
                      : key === "space" ? (zh && buffer ? "选定 select" : "space")
                        : key;
              return (
                <button
                  key={key}
                  type="button"
                  className={cls.join(" ")}
                  disabled={disabled}
                  aria-label={
                    key === "backspace" ? "Backspace"
                      : key === "search" ? "Search"
                        : key === "lang" ? (zh ? "Chinese input on. Switch to English" : "Switch to Chinese pinyin input")
                          : label
                  }
                  onPointerDown={(event) => {
                    event.preventDefault();
                    if (disabled) return;
                    if (key === "backspace") {
                      try { event.currentTarget.setPointerCapture(event.pointerId); } catch (_error) {}
                      startRepeat();
                      return;
                    }
                    press(key);
                  }}
                  onPointerUp={key === "backspace" ? stopRepeat : undefined}
                  onPointerCancel={key === "backspace" ? stopRepeat : undefined}
                  onLostPointerCapture={key === "backspace" ? stopRepeat : undefined}
                  onContextMenu={(event) => event.preventDefault()}
                >
                  {key === "backspace" ? <Delete size={30} strokeWidth={2} /> : null}
                  {key === "search" ? (
                    <>
                      <Search size={24} strokeWidth={2.4} />
                      <span>Search</span>
                    </>
                  ) : null}
                  {key !== "backspace" && key !== "search" ? <span>{label}</span> : null}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </form>
  );
}
