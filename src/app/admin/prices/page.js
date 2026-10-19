"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { merriweather } from "@/app/fonts";
import { Button } from "@/components/ui/button";
import { auth } from "@/lib/firebase/config";
import { saveCatalogueField } from "@/lib/firebase/catalogueService";
import { CATEGORIES, buildLooks } from "@/lib/booking/catalogue";
import { parseNaira } from "@/lib/booking/catalogueEdits";
import { useCatalogueItems } from "@/lib/booking/useCatalogue";

/**
 * Every price on the menu in one grid, for changing several at once. Each
 * hairstyle's own page (/admin/services) edits the same prices one style at
 * a time. Saving writes only the prices that changed, and they apply to new
 * bookings straight away; existing bookings keep the price they were made at.
 */
export default function AdminPricesPage() {
  const { status, items } = useCatalogueItems();
  const [draft, setDraft] = useState({}); // itemId -> input string
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState(null); // {kind, text}
  const [saving, setSaving] = useState(false);

  const looks = useMemo(() => (items ? buildLooks(items, { includeHidden: true }) : []), [items]);
  const saved = useMemo(() => Object.fromEntries((items ?? []).map((item) => [item.id, item.price])), [items]);

  // Start from the stored prices; keep any box being edited when another
  // admin's save arrives.
  useEffect(() => {
    if (!items) return;
    setDraft((d) => {
      const next = {};
      for (const item of items) next[item.id] = d[item.id] ?? String(item.price);
      return next;
    });
  }, [items]);

  const { changes, invalid } = useMemo(() => {
    const changes = {};
    const invalid = new Set();
    for (const [id, raw] of Object.entries(draft)) {
      const n = parseNaira(raw);
      if (n === null) invalid.add(id);
      else if (n !== saved[id]) changes[id] = n;
    }
    return { changes, invalid };
  }, [draft, saved]);

  const dirty = Object.keys(changes).length > 0;

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return term ? looks.filter((look) => look.ownText.includes(term)) : looks;
  }, [looks, search]);

  const handleSave = async () => {
    if (invalid.size > 0) {
      setNotice({ kind: "error", text: "Prices must be whole naira amounts." });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      await saveCatalogueField("price", changes, auth.currentUser?.email);
      setNotice({ kind: "ok", text: "Prices saved." });
    } catch (err) {
      console.error("[admin/prices] save failed:", err);
      setNotice({ kind: "error", text: "Couldn't save. Please try again." });
    } finally {
      setSaving(false);
    }
  };

  if (status === "loading") return <p className="text-sm text-stone-500">Loading…</p>;
  if (status === "error") return <p className="text-sm text-red-600">Couldn&apos;t load prices.</p>;
  if (status === "missing") {
    return (
      <div>
        <h1 className={`${merriweather.className} mb-4 text-2xl font-bold text-stone-900`}>Prices</h1>
        <p className="text-sm text-stone-600">
          Prices are edited with the hairstyles now.{" "}
          <Link href="/admin/services" className="underline">
            Set up hairstyles
          </Link>{" "}
          first.
        </p>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className={`${merriweather.className} text-2xl font-bold text-stone-900`}>Prices</h1>
        <input
          type="search"
          placeholder="Search services…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full rounded-md border border-stone-300 px-3 py-2 text-sm sm:w-64"
        />
      </div>

      <p className="mb-6 text-sm text-stone-500">
        Changes apply to new bookings as soon as they&apos;re saved; existing bookings keep the price they were made at.
      </p>

      {CATEGORIES.map((category) => {
        const inCategory = visible.filter((look) => look.category === category.id);
        if (inCategory.length === 0) return null;
        return (
          <section key={category.id} className="mb-8">
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">{category.label}</h2>
            <ul className="divide-y divide-stone-100 overflow-hidden rounded-lg border border-stone-200 bg-white">
              {inCategory.flatMap((look) =>
                look.options.map((o) => {
                  const value = draft[o.itemId] ?? "";
                  const bad = invalid.has(o.itemId);
                  const changed = o.itemId in changes;
                  return (
                    <li key={o.itemId} className="flex items-center justify-between gap-3 px-4 py-2">
                      <span className={`min-w-0 text-sm ${o.active ? "text-stone-900" : "text-stone-400"}`}>
                        {o.name}
                        {!o.active && <span className="ml-2 text-xs">(hidden)</span>}
                      </span>
                      <div className="relative w-32 shrink-0">
                        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-stone-400">₦</span>
                        <input
                          inputMode="numeric"
                          aria-label={`Price for ${o.name}`}
                          value={value}
                          onChange={(e) => setDraft((d) => ({ ...d, [o.itemId]: e.target.value }))}
                          className={`w-full rounded-md border py-1.5 pl-6 pr-2 text-base tabular-nums sm:text-sm ${
                            bad ? "border-red-400 bg-red-50" : changed ? "border-amber-400 bg-amber-50" : "border-stone-300"
                          }`}
                        />
                      </div>
                    </li>
                  );
                })
              )}
            </ul>
          </section>
        );
      })}

      <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] -mx-4 flex items-center justify-between gap-3 border-t border-stone-200 bg-stone-100/95 px-4 py-3 backdrop-blur md:bottom-0 md:mx-0 md:px-0">
        <p className={`text-sm ${notice?.kind === "error" ? "text-red-600" : "text-green-700"}`} role="status">
          {notice?.text ?? (dirty ? `${Object.keys(changes).length} unsaved` : "")}
        </p>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={!dirty || saving}
            onClick={() => setDraft(Object.fromEntries(Object.entries(saved).map(([id, p]) => [id, String(p)])))}
          >
            Discard
          </Button>
          <Button type="button" className="h-11 px-6" disabled={!dirty || saving} onClick={handleSave}>
            {saving ? "Saving…" : "Save prices"}
          </Button>
        </div>
      </div>
    </div>
  );
}
