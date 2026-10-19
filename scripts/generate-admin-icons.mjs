#!/usr/bin/env node
/**
 * Renders the admin app's home-screen icons from `public/logo.svg`.
 *
 * The admin installs as its own app (public/admin/manifest.webmanifest), so it
 * needs square PNGs the logo SVG can't stand in for: Android wants 192 and
 * 512, a "maskable" 512 whose mark sits inside the circle a launcher may crop
 * to, and iOS reads a 180 apple-touch-icon and ignores the manifest's icons.
 * iOS also fills transparency with black, so every icon is drawn on an opaque
 * ground.
 *
 * Run by hand after the logo changes: `node scripts/generate-admin-icons.mjs`.
 */

import { readFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(root, "public/admin/icons");

// Brand obsidian ground, cream mark — `--color-surface-obsidian` and
// `--color-surface-cream` in src/app/(site)/v2.css.
const GROUND = "#2b211a";
const MARK = "#f1ece4";

const logo = readFileSync(resolve(root, "public/logo.svg"), "utf8").replace(/fill="#000"/g, `fill="${MARK}"`);

// `scale` is the logo's width as a share of the icon. Maskable icons must keep
// their mark inside the central 80% circle, so theirs is smaller.
const ICONS = [
  { file: "icon-192.png", size: 192, scale: 0.7 },
  { file: "icon-512.png", size: 512, scale: 0.7 },
  { file: "maskable-512.png", size: 512, scale: 0.52 },
  { file: "apple-touch-icon.png", size: 180, scale: 0.66 },
];

mkdirSync(outDir, { recursive: true });

for (const { file, size, scale } of ICONS) {
  const markWidth = Math.round(size * scale);
  const mark = await sharp(Buffer.from(logo), { density: 300 }).resize({ width: markWidth }).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: GROUND } })
    .composite([{ input: mark, gravity: "center" }])
    .png()
    .toFile(resolve(outDir, file));
  console.log(`public/admin/icons/${file}`);
}
