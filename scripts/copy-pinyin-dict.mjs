// Copy the Chinese pinyin dictionary into public/ as a plain static file.
// Bundling this 4 MB file through Vite runs a Pi 3B+ out of memory, so the
// app loads it at runtime instead (see src/pinyin.js).
import fs from "node:fs";
import path from "node:path";

const src = path.resolve("node_modules", "pinyin-ime", "dist", "dictionary", "google_pinyin_dict.js");
const outDir = path.resolve("public", "pinyin");
fs.mkdirSync(outDir, { recursive: true });
const text = fs.readFileSync(src, "utf8").replace(/\/\/# sourceMappingURL=.*$/gm, "");
fs.writeFileSync(path.join(outDir, "google_pinyin_dict.js"), text);
console.log("Copied pinyin dictionary to public/pinyin/");
