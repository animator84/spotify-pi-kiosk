#!/usr/bin/env node
// Smoke test: opens every demo screen in a real (headless) Chrome/Chromium and
// fails if any of them comes up blank. Catches crashes that unit tests and the
// build can't see, like a screen that throws as soon as it renders.
//
//   npm run build && npm run smoke
//
// Set CHROME=/path/to/chrome if it isn't found automatically.
import { spawn, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

const PORT = 4939;
const SCREENS = [
  { query: "demo=library", expect: ["class=\"app "] },
  { query: "demo=library&playing=1", expect: ["speakerRailButton", "nowRailButton"] },
  { query: "demo=now", expect: ["class=\"tt ", "ttDeck"] },
  { query: "demo=now&lyricsOpen=1", expect: ["is-lyrics", "lyLine"] },
  { query: "demo=now&lyricsOpen=1&lyrics=plain", expect: ["is-lyrics", "lyPanel"] },
  { query: "demo=now&lyricsOpen=1&lyricsFull=1", expect: ["lyFull", "lyFullBar", "lyLine"] },
  { query: "demo=now&lyricsOpen=1&lyricsFull=1&lyrics=plain", expect: ["lyFull", "lyPlainLine"] }
];

const chrome = [
  process.env.CHROME,
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
].find((p) => p && existsSync(p));
if (!chrome) {
  console.error("smoke: no Chrome/Chromium found (set CHROME=...)");
  process.exit(1);
}
if (!existsSync("dist/index.html")) {
  console.error("smoke: run `npm run build` first");
  process.exit(1);
}

const server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort"], {
  stdio: "ignore"
});
const stop = () => { try { server.kill(); } catch { /* already gone */ } };
process.on("exit", stop);

async function waitForServer() {
  for (let i = 0; i < 50; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/`);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("preview server didn't start");
}

await waitForServer();
let failed = 0;
for (const screen of SCREENS) {
  const url = `http://127.0.0.1:${PORT}/?${screen.query}`;
  let dom = "";
  try {
    dom = execFileSync(chrome, [
      "--headless=new", "--no-sandbox", "--disable-gpu", "--window-size=1024,600",
      "--virtual-time-budget=5000", "--dump-dom", url
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 30000 });
  } catch (error) {
    dom = error.stdout || "";
  }
  const missing = screen.expect.filter((s) => !dom.includes(s));
  const blankRoot = /<div id="root">\s*<\/div>/.test(dom);
  if (blankRoot || missing.length) {
    failed += 1;
    console.log(`FAIL ${screen.query}${blankRoot ? " (blank page: the app crashed)" : ""}${missing.length ? ` missing: ${missing.join(", ")}` : ""}`);
  } else {
    console.log(`ok   ${screen.query}`);
  }
}
stop();
process.exit(failed ? 1 : 0);
