import { useEffect, useState } from "react";

// Pick two colours from an album cover: an accent for the controls and a
// contrasting highlight for the ring around the record. Works on a 24x24
// copy of the image, so it is cheap even on a Pi 3B+.

export const DEFAULT_COVER_COLORS = {
  accent: "#f0a04b",
  onAccent: "#1a0f06",
  highlight: "#f4efe8"
};

const cache = new Map();

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function hsl(h, s, l) {
  return `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;
}

function hueDistance(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

export function paletteFromPixels(data) {
  // 12 hue buckets, weighted by saturation so greys and near-blacks lose.
  const buckets = Array.from({ length: 12 }, () => ({ w: 0, h: 0, s: 0, l: 0 }));
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    if (s < 0.25 || l < 0.15 || l > 0.9) continue;
    const weight = s * (1 - Math.abs(l - 0.5));
    const b = buckets[Math.floor(h / 30) % 12];
    b.w += weight;
    b.h += h * weight;
    b.s += s * weight;
    b.l += l * weight;
  }
  const ranked = buckets
    .filter((b) => b.w > 0)
    .map((b) => ({ w: b.w, h: b.h / b.w, s: b.s / b.w, l: b.l / b.w }))
    .sort((a, b) => b.w - a.w);
  if (!ranked.length) return DEFAULT_COVER_COLORS;

  const main = ranked[0];
  // Keep the accent bright enough to read on the dark side of the screen.
  const accentL = Math.min(0.62, Math.max(0.5, main.l));
  const accentS = Math.max(0.6, main.s);
  const second = ranked.find((b) => hueDistance(b.h, main.h) > 40);
  const highlight = second
    ? hsl(second.h, Math.max(0.6, second.s), Math.min(0.72, Math.max(0.58, second.l)))
    : DEFAULT_COVER_COLORS.highlight;

  // Yellows and light greens are bright: put dark text/icons on them.
  const lightHue = main.h >= 40 && main.h <= 170;
  return {
    accent: hsl(main.h, accentS, accentL),
    onAccent: lightHue ? "#1a0f06" : "#ffffff",
    highlight
  };
}

function extract(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, size, size);
        resolve(paletteFromPixels(ctx.getImageData(0, 0, size, size).data));
      } catch (_error) {
        // The image host didn't allow reading pixels: keep the defaults.
        resolve(DEFAULT_COVER_COLORS);
      }
    };
    img.onerror = () => resolve(DEFAULT_COVER_COLORS);
    // Read pixels from a same-origin copy (via the kiosk server) so the
    // browser allows it. Data URLs (demo mode) are used as they are.
    img.src = url.startsWith("https://") ? `/api/cover?url=${encodeURIComponent(url)}` : url;
  });
}

export function useCoverColors(url) {
  const [colors, setColors] = useState(() => (url && cache.get(url)) || DEFAULT_COVER_COLORS);
  useEffect(() => {
    if (!url) {
      setColors(DEFAULT_COVER_COLORS);
      return undefined;
    }
    if (cache.has(url)) {
      setColors(cache.get(url));
      return undefined;
    }
    let alive = true;
    extract(url).then((result) => {
      cache.set(url, result);
      if (alive) setColors(result);
    });
    return () => {
      alive = false;
    };
  }, [url]);
  return colors;
}
