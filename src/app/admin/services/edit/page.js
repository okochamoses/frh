"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ImagePlus, Plus, X } from "lucide-react";
import { merriweather } from "@/app/fonts";
import { Button } from "@/components/ui/button";
import ServiceThumb from "@/components/admin/ServiceThumb";
import { auth } from "@/lib/firebase/config";
import { saveCatalogueItems } from "@/lib/firebase/catalogueService";
import { uploadServicePhoto } from "@/lib/firebase/servicePhotos";
import { CATEGORIES, slugify } from "@/lib/booking/catalogue";
import { MAX_DESCRIPTION, formForLook, itemsForLook } from "@/lib/booking/catalogueEdits";
import { useCatalogueItems } from "@/lib/booking/useCatalogue";

/**
 * Edits one hairstyle — `?look={lookId}` — or creates one — `?new=1`.
 *
 * A query string rather than a `[lookId]` route: a static export can only
 * pre-render the looks that existed at build time, and the point of this page
 * is adding ones that didn't. Saving writes straight to the live catalogue.
 */
export default function AdminServiceEditPage() {
  return (
    <Suspense fallback={<p className="text-sm text-stone-500">Loading…</p>}>
      <Editor />
    </Suspense>
  );
}

const inputClass = "w-full rounded-md border border-stone-300 px-3 py-2 text-base sm:text-sm";
const errorClass = "mt-1 text-xs text-red-600";

function minutesLabel(raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return [h ? `${h} h` : null, m ? `${m} min` : null].filter(Boolean).join(" ");
}

function Editor() {
  const params = useSearchParams();
  const router = useRouter();
  const lookParam = params.get("look");
  const isNew = params.get("new") === "1";
  const { status, items } = useCatalogueItems();

  const [form, setForm] = useState(null); // null until loaded; "missing" when the look doesn't exist
  const [errors, setErrors] = useState(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null); // {kind, text}
  const [upload, setUpload] = useState(null); // {progress} | {error}
  const fileInput = useRef(null);

  // Build the form once, from the catalogue as it stood when the page opened.
  // Later snapshots (including this page's own saves) don't reset what's being typed.
  useEffect(() => {
    if (form !== null || status !== "ready") return;
    if (isNew) {
      setForm(formForLook(null));
      return;
    }
    const rows = items.filter((item) => item.lookId === lookParam);
    setForm(rows.length > 0 ? formForLook(rows) : "missing");
  }, [form, status, items, isNew, lookParam]);

  if (status === "loading" || (status === "ready" && form === null)) {
    return <p className="text-sm text-stone-500">Loading…</p>;
  }
  if (status === "missing") {
    return (
      <p className="text-sm text-stone-600">
        Hairstyles haven&apos;t been set up yet.{" "}
        <Link href="/admin/services" className="underline">
          Set them up first
        </Link>
        .
      </p>
    );
  }
  if (status === "error") return <p className="text-sm text-red-600">Couldn&apos;t load the hairstyles.</p>;
  if (form === "missing") {
    return (
      <p className="text-sm text-stone-600">
        That hairstyle doesn&apos;t exist.{" "}
        <Link href="/admin/services" className="underline">
          Back to hairstyles
        </Link>
      </p>
    );
  }

  const update = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setNotice(null);
  };
  const updateVariant = (i, patch) => {
    setForm((f) => ({ ...f, variants: f.variants.map((v, j) => (j === i ? { ...v, ...patch } : v)) }));
    setNotice(null);
  };
  const addVariant = () =>
    setForm((f) => ({ ...f, variants: [...f.variants, { itemId: null, label: "", price: "", duration: "", active: true }] }));
  const removeVariant = (i) => setForm((f) => ({ ...f, variants: f.variants.filter((_, j) => j !== i) }));

  const handlePhoto = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUpload({ progress: 0 });
    try {
      const folder = form.lookId ?? (slugify(form.name) || "new-style");
      const url = await uploadServicePhoto(file, folder, (progress) => setUpload({ progress }));
      update({ image: url });
      setUpload(null);
    } catch (err) {
      console.error("[admin/services] photo upload failed:", err);
      setUpload({ error: err.message || "Upload failed. Please try again." });
    }
  };

  const handleSave = async () => {
    const result = itemsForLook(form, items);
    setErrors(result.errors);
    if (result.errors) {
      setNotice({ kind: "error", text: "Check the highlighted fields." });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      await saveCatalogueItems(result.items, auth.currentUser?.email);
      // Re-read the form from what was written, so new sizes gain their ids
      // and a second save updates them instead of adding them again.
      setForm(formForLook(result.items));
      setNotice({ kind: "ok", text: "Saved — it's live on the site now." });
      if (isNew) router.replace(`/admin/services/edit?look=${encodeURIComponent(result.items[0].lookId)}`);
    } catch (err) {
      console.error("[admin/services] save failed:", err);
      setNotice({ kind: "error", text: "Couldn't save. Please try again." });
    } finally {
      setSaving(false);
    }
  };

  const multi = form.variants.length > 1;
  const e = errors ?? { variants: [] };

  return (
    <div className="max-w-2xl">
      <Link href="/admin/services" className="mb-4 inline-flex items-center gap-1 text-sm text-stone-500 hover:text-stone-900">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Hairstyles
      </Link>
      <h1 className={`${merriweather.className} mb-6 text-2xl font-bold text-stone-900`}>
        {form.lookId ? form.name || "Hairstyle" : "New hairstyle"}
      </h1>

      <section className="mb-6 rounded-lg border border-stone-200 bg-white p-4">
        <div className="flex items-center gap-4">
          <ServiceThumb src={form.image} name={form.name || "?"} size={96} />
          <div className="flex flex-col items-start gap-2">
            <input ref={fileInput} type="file" accept="image/*" className="hidden" onChange={handlePhoto} />
            <Button
              type="button"
              variant="outline"
              className="h-10"
              disabled={upload?.progress !== undefined}
              onClick={() => fileInput.current?.click()}
            >
              <ImagePlus aria-hidden="true" />
              {form.image ? "Replace photo" : "Add photo"}
            </Button>
            {form.image && upload?.progress === undefined && (
              <button type="button" onClick={() => update({ image: null })} className="text-xs text-stone-500 underline">
                Remove photo
              </button>
            )}
            {upload?.progress !== undefined && (
              <p className="text-xs text-stone-500">Uploading… {Math.round(upload.progress * 100)}%</p>
            )}
            {upload?.error && <p className={errorClass}>{upload.error}</p>}
          </div>
        </div>
      </section>

      <section className="mb-6 space-y-4 rounded-lg border border-stone-200 bg-white p-4">
        <div>
          <label htmlFor="look-name" className="mb-1 block text-sm font-medium text-stone-900">
            Name
          </label>
          <input
            id="look-name"
            value={form.name}
            onChange={(ev) => update({ name: ev.target.value })}
            placeholder="e.g. Knotless braids"
            className={`${inputClass} ${e.name ? "border-red-400" : ""}`}
          />
          {e.name && <p className={errorClass}>{e.name}</p>}
        </div>

        <div>
          <label htmlFor="look-category" className="mb-1 block text-sm font-medium text-stone-900">
            Category
          </label>
          <select
            id="look-category"
            value={form.category}
            onChange={(ev) => update({ category: ev.target.value })}
            className={`${inputClass} bg-white ${e.category ? "border-red-400" : ""}`}
          >
            {CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          {e.category && <p className={errorClass}>{e.category}</p>}
        </div>

        <div>
          <label htmlFor="look-description" className="mb-1 block text-sm font-medium text-stone-900">
            Description
          </label>
          <textarea
            id="look-description"
            rows={4}
            value={form.description}
            maxLength={MAX_DESCRIPTION}
            onChange={(ev) => update({ description: ev.target.value })}
            className={`${inputClass} ${e.description ? "border-red-400" : ""}`}
          />
          <p className="mt-1 text-xs text-stone-500">
            What&apos;s included, and anything that changes the price. Deposits and payment are explained at checkout,
            so leave those out.
          </p>
          {e.description && <p className={errorClass}>{e.description}</p>}
        </div>
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">
          {multi ? "Sizes and lengths" : "Price and time"}
        </h2>
        <ul className="space-y-3">
          {form.variants.map((v, i) => {
            const ve = e.variants?.[i] ?? {};
            return (
              <li key={v.itemId ?? `new-${i}`} className="rounded-lg border border-stone-200 bg-white p-4">
                {multi && (
                  <div className="mb-3">
                    <label htmlFor={`v-label-${i}`} className="mb-1 block text-sm font-medium text-stone-900">
                      Size or length
                    </label>
                    <input
                      id={`v-label-${i}`}
                      value={v.label}
                      onChange={(ev) => updateVariant(i, { label: ev.target.value })}
                      placeholder="e.g. Medium"
                      className={`${inputClass} ${ve.label ? "border-red-400" : ""}`}
                    />
                    {ve.label && <p className={errorClass}>{ve.label}</p>}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor={`v-price-${i}`} className="mb-1 block text-sm font-medium text-stone-900">
                      Price
                    </label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400">₦</span>
                      <input
                        id={`v-price-${i}`}
                        inputMode="numeric"
                        value={v.price}
                        onChange={(ev) => updateVariant(i, { price: ev.target.value })}
                        className={`${inputClass} pl-7 tabular-nums ${ve.price ? "border-red-400" : ""}`}
                      />
                    </div>
                    {ve.price && <p className={errorClass}>{ve.price}</p>}
                  </div>
                  <div>
                    <label htmlFor={`v-duration-${i}`} className="mb-1 block text-sm font-medium text-stone-900">
                      Minutes
                    </label>
                    <input
                      id={`v-duration-${i}`}
                      inputMode="numeric"
                      value={v.duration}
                      onChange={(ev) => updateVariant(i, { duration: ev.target.value })}
                      className={`${inputClass} tabular-nums ${ve.duration ? "border-red-400" : ""}`}
                    />
                    {ve.duration ? (
                      <p className={errorClass}>{ve.duration}</p>
                    ) : (
                      minutesLabel(v.duration) && <p className="mt-1 text-xs text-stone-500">{minutesLabel(v.duration)}</p>
                    )}
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between gap-3">
                  <label className="flex min-h-11 items-center gap-2 text-sm text-stone-700">
                    <input
                      type="checkbox"
                      checked={v.active}
                      onChange={(ev) => updateVariant(i, { active: ev.target.checked })}
                      className="h-4 w-4"
                    />
                    Bookable online
                  </label>
                  {!v.itemId && form.variants.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeVariant(i)}
                      className="flex min-h-11 items-center gap-1 text-sm text-stone-500 hover:text-stone-900"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                      Remove
                    </button>
                  )}
                </div>
                {v.title && <p className="mt-1 text-xs text-stone-400">Booking name: {v.title.trim()}</p>}
              </li>
            );
          })}
        </ul>
        <Button type="button" variant="outline" className="mt-3 h-10" onClick={addVariant}>
          <Plus aria-hidden="true" />
          Add a size or length
        </Button>
        {e.form && <p className={errorClass}>{e.form}</p>}
      </section>

      {/* Sits above the phone tab bar while scrolling, at the foot of the page on desktop. */}
      <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] -mx-4 flex items-center justify-between gap-3 border-t border-stone-200 bg-stone-100/95 px-4 py-3 backdrop-blur md:bottom-0 md:mx-0 md:px-0">
        <p className={`text-sm ${notice?.kind === "error" ? "text-red-600" : "text-green-700"}`} role="status">
          {notice?.text ?? ""}
        </p>
        <Button type="button" className="h-11 px-6" disabled={saving || upload?.progress !== undefined} onClick={handleSave}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
    </div>
  );
}
