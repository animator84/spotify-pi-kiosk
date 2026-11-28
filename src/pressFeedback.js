import { useEffect } from "react";

// Visible feedback for every tap: the touched button gets .is-pressed the
// moment the finger lands and keeps it for at least MIN_MS, so even a quick
// tap shows a flash of colour (CSS :active alone is often too brief on a
// touchscreen to see).
const MIN_MS = 220;

export function usePressFeedback() {
  useEffect(() => {
    let current = null;
    let downAt = 0;
    let timer = null;

    const release = () => {
      const el = current;
      if (!el) return;
      current = null;
      const wait = Math.max(0, MIN_MS - (performance.now() - downAt));
      clearTimeout(timer);
      timer = setTimeout(() => el.classList.remove("is-pressed"), wait);
    };

    const onDown = (event) => {
      const el = event.target instanceof Element ? event.target.closest("button, a[href]") : null;
      if (!el || el.disabled || el.classList.contains("wakeShield")) return;
      if (current && current !== el) current.classList.remove("is-pressed");
      clearTimeout(timer);
      current = el;
      downAt = performance.now();
      el.classList.add("is-pressed");
    };

    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointerup", release, true);
    document.addEventListener("pointercancel", release, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointerup", release, true);
      document.removeEventListener("pointercancel", release, true);
    };
  }, []);
}
