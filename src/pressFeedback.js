import { useEffect } from "react";

// Visible feedback for every tap: the touched button gets .is-pressed the
// moment the finger lands and keeps it for at least MIN_MS, so even a quick
// tap shows a flash of colour (CSS :active alone is often too brief on a
// touchscreen to see).
//
// Each finger (pointerId) and each button is tracked separately, so fast
// typing with overlapping taps can't leave a key lit.
const MIN_MS = 220;
const SAFETY_MS = 4000; // never leave a button lit longer than this

export function usePressFeedback() {
  useEffect(() => {
    const byPointer = new Map(); // pointerId -> { el, downAt }
    const timers = new Map(); // el -> timeout id

    const schedule = (el, wait) => {
      clearTimeout(timers.get(el));
      timers.set(
        el,
        setTimeout(() => {
          timers.delete(el);
          el.classList.remove("is-pressed");
        }, wait)
      );
    };

    const onDown = (event) => {
      const el = event.target instanceof Element ? event.target.closest("button, a[href]") : null;
      if (!el || el.disabled || el.classList.contains("wakeShield")) return;
      byPointer.set(event.pointerId, { el, downAt: performance.now() });
      el.classList.add("is-pressed");
      schedule(el, SAFETY_MS);
    };

    const onUp = (event) => {
      const press = byPointer.get(event.pointerId);
      if (!press) return;
      byPointer.delete(event.pointerId);
      const stillHeld = [...byPointer.values()].some((p) => p.el === press.el);
      if (stillHeld) return;
      schedule(press.el, Math.max(0, MIN_MS - (performance.now() - press.downAt)));
    };

    const clearAll = () => {
      byPointer.clear();
      for (const [el, id] of timers) {
        clearTimeout(id);
        el.classList.remove("is-pressed");
      }
      timers.clear();
    };

    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("pointercancel", onUp, true);
    window.addEventListener("blur", clearAll);
    return () => {
      clearAll();
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onUp, true);
      window.removeEventListener("blur", clearAll);
    };
  }, []);
}
