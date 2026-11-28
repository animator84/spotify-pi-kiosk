import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Delete, Search, X } from "lucide-react";
import { applyVirtualKey, usePrefersVirtualKeyboard } from "./virtualKeyboard.jsx";
import "./searchScreen.css";

// Search is case-insensitive, so there is no shift key: fewer, bigger keys.
const LETTERS = [
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
  ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
  ["z", "x", "c", "v", "b", "n", "m", "backspace"],
  ["123", "space", "search"]
];

const NUMBERS = [
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
  ["-", "'", "&", ".", ",", "!", "?", "(", ")"],
  ["#", "/", ":", "+", "@", "$", "%", "backspace"],
  ["abc", "space", "search"]
];

function keyLabel(key) {
  if (key === "123") return "123";
  if (key === "abc") return "ABC";
  if (key === "space") return "space";
  return key;
}

export function SearchScreen({ query, setQuery, onSubmit, onClose }) {
  const [numbers, setNumbers] = useState(false);
  const inputRef = useRef(null);
  const blockOsKeyboard = usePrefersVirtualKeyboard();
  const rows = numbers ? NUMBERS : LETTERS;

  useEffect(() => {
    if (!blockOsKeyboard) inputRef.current?.focus({ preventScroll: true });
  }, [blockOsKeyboard]);

  const press = useCallback(
    (key) => {
      if (key === "123") return setNumbers(true);
      if (key === "abc") return setNumbers(false);
      if (key === "search") return onSubmit();
      setQuery((current) => applyVirtualKey(current, key));
    },
    [onSubmit, setQuery]
  );

  const canSearch = query.trim().length > 0;

  return (
    <form
      className="ss"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="ssBar">
        <button type="button" className="ssIconBtn" onClick={onClose} aria-label="Close search">
          <ArrowLeft size={28} strokeWidth={2.2} />
        </button>
        <label className="ssField">
          <Search size={24} strokeWidth={2.2} aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            readOnly={blockOsKeyboard}
            inputMode="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            aria-label="Search Spotify"
            placeholder="Songs, artists, albums"
            onChange={(event) => {
              if (!blockOsKeyboard) setQuery(event.target.value);
            }}
            onFocus={(event) => {
              if (blockOsKeyboard) event.target.blur();
            }}
          />
          {query ? (
            <button
              type="button"
              className="ssClear"
              aria-label="Clear"
              onPointerDown={(event) => {
                event.preventDefault();
                setQuery("");
              }}
            >
              <X size={22} strokeWidth={2.4} />
            </button>
          ) : null}
        </label>
      </div>

      <div className="ssKeys" role="group" aria-label="On-screen keyboard">
        {rows.map((row, rowIndex) => (
          <div className={`ssRow ssRow--${rowIndex}`} key={`${numbers ? "n" : "l"}${rowIndex}`}>
            {row.map((key) => {
              const cls = ["ssKey"];
              if (key === "space") cls.push("ssKey--space");
              if (key === "backspace") cls.push("ssKey--back");
              if (key === "123" || key === "abc") cls.push("ssKey--mode");
              if (key === "search") cls.push("ssKey--go");
              const disabled = key === "search" && !canSearch;
              return (
                <button
                  key={key}
                  type="button"
                  className={cls.join(" ")}
                  disabled={disabled}
                  aria-label={key === "backspace" ? "Backspace" : key === "search" ? "Search" : keyLabel(key)}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    if (!disabled) press(key);
                  }}
                >
                  {key === "backspace" ? <Delete size={30} strokeWidth={2} /> : null}
                  {key === "search" ? (
                    <>
                      <Search size={24} strokeWidth={2.4} />
                      <span>Search</span>
                    </>
                  ) : null}
                  {key !== "backspace" && key !== "search" ? <span>{keyLabel(key)}</span> : null}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </form>
  );
}
