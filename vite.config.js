import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      {
        // Keep pinyin-ime's 4 MB dictionary out of the bundle (see src/pinyin.js).
        find: /^pinyin-ime\/dictionary\/google_pinyin_dict$/,
        replacement: fileURLToPath(new URL("./src/pinyinDictStub.js", import.meta.url))
      }
    ]
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:4928"
    }
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.js"]
  }
});
