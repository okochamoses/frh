/**
 * Service photos uploaded from /admin/services.
 *
 * The admin's browser resizes each photo before uploading it, once per width
 * below, to `services/{lookId}/{stamp}/{width}.{webp|jpg}` in Storage. The
 * catalogue stores only the widest one's URL; the others differ by nothing
 * but the width in the file name, so the image loader and `srcSet`s can
 * derive any of them from it — the same job `public/_img` does for photos
 * shipped in the repo.
 *
 * Every width is always written (a small original is stored at its own size
 * under the larger names), so a derived URL never points at nothing.
 */

export const UPLOAD_WIDTHS = [384, 640, 828, 1080, 1600];

// `…/o/services%2Fbraids%2F1712345678%2F1600.webp?alt=media`
const UPLOADED = /^(https?:\/\/[^?#]+%2F)(\d+)\.(webp|jpg)\?alt=media$/;

export function isUploadedImage(src) {
  return typeof src === "string" && UPLOADED.test(src);
}

/** The URL of `src` at the smallest uploaded width that covers `width`. */
export function uploadedVariant(src, width) {
  const match = typeof src === "string" ? src.match(UPLOADED) : null;
  if (!match) return src;
  const chosen = UPLOAD_WIDTHS.find((w) => w >= width) ?? UPLOAD_WIDTHS[UPLOAD_WIDTHS.length - 1];
  return `${match[1]}${chosen}.${match[3]}?alt=media`;
}
