// Recent searches, kept in this browser only (the Pi's kiosk Chromium).
const KEY = "kiosk.recentSearches";
const MAX = 20;

export function readRecentSearches() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(list) ? list.filter((x) => typeof x === "string") : [];
  } catch (_error) {
    return [];
  }
}

export function rememberSearch(text) {
  const clean = String(text || "").trim();
  if (!clean) return;
  try {
    const list = readRecentSearches().filter((x) => x.toLowerCase() !== clean.toLowerCase());
    list.unshift(clean);
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch (_error) {
  }
}

export function readSavedInputMode() {
  try {
    return localStorage.getItem("kiosk.inputMode") === "zh" ? "zh" : "en";
  } catch (_error) {
    return "en";
  }
}

export function saveInputMode(mode) {
  try {
    localStorage.setItem("kiosk.inputMode", mode);
  } catch (_error) {
  }
}
