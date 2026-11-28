// Hanyu Pinyin -> Chinese characters, using the pinyin-ime package's engine
// and its Google Pinyin dictionary. The dictionary is large (~4 MB, ~100 MB
// in memory once indexed), so it is only loaded the first time 中 is used.

let enginePromise = null;

export function loadPinyinEngine() {
  if (!enginePromise) {
    enginePromise = Promise.all([
      import("pinyin-ime"),
      // Served as a static file (copied by scripts/copy-pinyin-dict.mjs).
      import(/* @vite-ignore */ new URL("/pinyin/google_pinyin_dict.js", window.location.origin).href)
    ])
      .then(([lib, dictModule]) => lib.createPinyinEngine(dictModule.dict))
      .catch((error) => {
        enginePromise = null;
        throw error;
      });
  }
  return enginePromise;
}

const MAX_CANDIDATES = 30;

export function pinyinCandidates(engine, buffer) {
  if (!engine || !buffer) return [];
  const seen = new Set();
  const out = [];
  for (const item of engine.getCandidates(buffer).candidates || []) {
    if (seen.has(item.word)) continue;
    seen.add(item.word);
    out.push(item);
    if (out.length >= MAX_CANDIDATES) break;
  }
  return out;
}
