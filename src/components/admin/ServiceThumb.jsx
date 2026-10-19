import imageLoader from "@/lib/imageLoader";

/** A hairstyle's photo as a small square, or its initial when it has none. */
export default function ServiceThumb({ src, name, dim = false, size = 48 }) {
  return (
    <span
      className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-stone-100 ${dim ? "opacity-50" : ""}`}
      style={{ width: size, height: size }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageLoader({ src, width: size * 2 > 128 ? 256 : 128 })}
          alt=""
          className="h-full w-full object-cover"
          loading="lazy"
        />
      ) : (
        <span className="text-lg font-bold text-stone-400">{name.charAt(0)}</span>
      )}
    </span>
  );
}
