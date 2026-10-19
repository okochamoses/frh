#!/usr/bin/env node
/**
 * Snapshots the live service catalogue into `src/data/services.json`.
 *
 * The salon edits its menu in Firestore (`catalogue/services`, from
 * /admin/services), and every page swaps those edits in once it loads. But
 * the static export renders the menu at build time — the services page, the
 * menu sections, what a search engine reads — from this file. Run before a
 * deploy build so those match what the salon has published.
 *
 * Reads through the public REST API with the web app's own key: the
 * catalogue is publicly readable, so no service account is needed. Never
 * fails the build: if the catalogue isn't set up yet or can't be reached, the
 * file already in the repo stands and the live swap covers the difference.
 *
 *   npm run catalogue:pull
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = resolve(root, "src/data/services.json");

for (const file of [".env.production.local", ".env.local"]) {
  const path = resolve(root, file);
  if (existsSync(path)) process.loadEnvFile(path); // never overrides what CI already set
}

const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;

function skip(reason) {
  console.warn(`[catalogue:pull] ${reason} — keeping src/data/services.json as it is.`);
  process.exit(0);
}

if (process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR === "true") skip("emulator build");
if (!projectId || !apiKey) skip("no Firebase project configured");

/** Firestore's REST encoding (`{stringValue: "x"}`…) to plain JSON. */
function decode(value) {
  if ("nullValue" in value) return null;
  if ("booleanValue" in value) return value.booleanValue;
  if ("integerValue" in value) return Number(value.integerValue);
  if ("doubleValue" in value) return value.doubleValue;
  if ("stringValue" in value) return value.stringValue;
  if ("timestampValue" in value) return value.timestampValue;
  if ("arrayValue" in value) return (value.arrayValue.values ?? []).map(decode);
  if ("mapValue" in value) {
    return Object.fromEntries(Object.entries(value.mapValue.fields ?? {}).map(([k, v]) => [k, decode(v)]));
  }
  return null;
}

const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/catalogue/services?key=${apiKey}`;

let response;
try {
  response = await fetch(url, { headers: { Referer: "https://www.flourishrootshair.com/" } });
} catch (err) {
  skip(`couldn't reach Firestore (${err.message})`);
}
if (response.status === 404) skip("the catalogue hasn't been set up yet");
if (!response.ok) skip(`Firestore answered ${response.status}`);

const document = await response.json();
const map = document.fields?.items ? decode(document.fields.items) : {};
const items = Object.entries(map)
  .map(([id, item]) => ({ id, ...item }))
  .filter((item) => typeof item.title === "string" && Number.isFinite(item.price) && Number.isFinite(item.duration))
  .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

if (items.length === 0) skip("the catalogue is empty");

const next = `${JSON.stringify(items, null, 2)}\n`;
if (readFileSync(target, "utf8") === next) {
  console.log(`[catalogue:pull] ${items.length} services, unchanged.`);
} else {
  writeFileSync(target, next);
  console.log(`[catalogue:pull] wrote ${items.length} services to src/data/services.json.`);
}
