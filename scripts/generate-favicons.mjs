/**
 * One-shot raster favicons from public/favicon.svg (Groovle brand mark).
 * Browsers still auto-request /favicon.ico; SVG alone is unreliable in Chrome tabs.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";
import pngToIco from "png-to-ico";

const root = resolve(import.meta.dirname, "..");
const svgPath = resolve(root, "public", "favicon.svg");
const svg = readFileSync(svgPath);

// Square canvas on theme background so the wide faceplate reads clearly at 16–32px.
const bg = { r: 233, g: 220, b: 194, alpha: 1 };

async function raster(size) {
  return sharp(svg).resize(size, size, { fit: "contain", background: bg }).png().toBuffer();
}

const png16 = await raster(16);
const png32 = await raster(32);
const png180 = await raster(180);

writeFileSync(resolve(root, "public", "favicon.ico"), await pngToIco([png16, png32]));
writeFileSync(resolve(root, "public", "favicon-32.png"), png32);
writeFileSync(resolve(root, "public", "apple-touch-icon.png"), png180);

// Reddit/Twitter/Facebook crawlers reject SVG og:image — rasterize the 1200×630 card.
const ogSvg = readFileSync(resolve(root, "public", "og-image.svg"));
writeFileSync(resolve(root, "public", "og-image.png"), await sharp(ogSvg).png().toBuffer());

console.log(
  "Generated public/favicon.ico, favicon-32.png, apple-touch-icon.png, og-image.png"
);
