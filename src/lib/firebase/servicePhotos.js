/**
 * Uploads a service photo from the admin, already resized.
 *
 * There is no image server behind a static export, so the browser does the
 * job `npm run images:variants` does for photos in the repo: it draws the
 * photo once per width in UPLOAD_WIDTHS and uploads each, under
 * `services/{lookId}/{stamp}/{width}.{ext}`. A new upload always gets a new
 * stamp, so a replaced photo never overwrites one a cached page still shows.
 */

import { ref, uploadBytes } from "firebase/storage";
import { storage, storagePublicUrl } from "./storage";
import { UPLOAD_WIDTHS } from "@/lib/uploadedImages";

const QUALITY = 0.82;

function toBlob(canvas, type) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, QUALITY));
}

/**
 * Draws `bitmap` at `width` (never upscaled: a small original is stored at
 * its own size under the larger names, so every width's file exists).
 * WebP where the browser can encode it, JPEG where it can't — older Safari
 * hands back a PNG when asked for WebP, and a PNG photo is several times
 * the size.
 */
async function encode(bitmap, width, preferWebp) {
  const w = Math.min(width, bitmap.width);
  const h = Math.round((bitmap.height * w) / bitmap.width);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);

  if (preferWebp) {
    const webp = await toBlob(canvas, "image/webp");
    if (webp?.type === "image/webp") return { blob: webp, ext: "webp" };
  }
  const jpeg = await toBlob(canvas, "image/jpeg");
  if (!jpeg) throw new Error("This browser couldn't process the photo.");
  return { blob: jpeg, ext: "jpg" };
}

/**
 * Resizes and uploads `file`, calling `onProgress(fraction)` as each width
 * lands. Resolves to the widest copy's public URL — the value to store as an
 * item's `image`.
 */
export async function uploadServicePhoto(file, lookId, onProgress) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("That file isn't a photo this browser can open. Try a JPEG or PNG.");
  }

  const stamp = Date.now();
  let preferWebp = true;
  let url = null;
  try {
    for (const [i, width] of UPLOAD_WIDTHS.entries()) {
      const { blob, ext } = await encode(bitmap, width, preferWebp);
      preferWebp = ext === "webp"; // every width in one format, so they share a URL pattern
      const path = `services/${lookId}/${stamp}/${width}.${ext}`;
      await uploadBytes(ref(storage, path), blob, {
        contentType: blob.type,
        cacheControl: "public, max-age=31536000, immutable",
      });
      url = storagePublicUrl(path);
      onProgress?.((i + 1) / UPLOAD_WIDTHS.length);
    }
  } finally {
    bitmap.close?.();
  }
  return url;
}
