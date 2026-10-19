/**
 * Cloud Storage, for the photos the admin uploads to the catalogue.
 *
 * Kept out of config.js so only the admin's bundle carries the Storage SDK;
 * the public site only ever reads the photos, by URL.
 */

import { connectStorageEmulator, getStorage } from "firebase/storage";
import app, { EMULATOR_HOST, USE_EMULATOR } from "./config";

const STORAGE_EMULATOR_PORT = Number(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_EMULATOR_PORT || 9199);

export const storage = getStorage(app);

if (USE_EMULATOR && !app.__storageEmulatorConnected) {
  connectStorageEmulator(storage, EMULATOR_HOST, STORAGE_EMULATOR_PORT);
  app.__storageEmulatorConnected = true;
}

/**
 * The public URL of an object in the default bucket. storage.rules lets
 * anyone read service photos, so the plain `?alt=media` form works without
 * the per-object token `getDownloadURL` adds — which is what lets
 * src/lib/uploadedImages.js derive one width's URL from another's.
 */
export function storagePublicUrl(path) {
  const host = USE_EMULATOR ? `http://${EMULATOR_HOST}:${STORAGE_EMULATOR_PORT}` : "https://firebasestorage.googleapis.com";
  return `${host}/v0/b/${app.options.storageBucket}/o/${encodeURIComponent(path)}?alt=media`;
}
