"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { merriweather } from "@/app/fonts";
import { Button } from "@/components/ui/button";
import snapshot from "@/data/services.json";
import { auth } from "@/lib/firebase/config";
import { readLegacyPrices, setUpCatalogue } from "@/lib/firebase/catalogueService";
import { CATEGORIES, buildLooks } from "@/lib/booking/catalogue";
import { itemsForSetUp } from "@/lib/booking/catalogueEdits";
import { useCatalogueItems } from "@/lib/booking/useCatalogue";
import ServiceThumb from "@/components/admin/ServiceThumb";

const ngn = (n) => `₦${Number(n).toLocaleString("en-US")}`;

/**
 * Every hairstyle on the menu, hidden ones included, grouped the way the
 * booking page groups them. Tapping one opens its editor.
 *
 * The first visit after this ships finds no catalogue in Firestore yet, and
 * offers the one-time set-up that copies the current menu into it.
 */
export default function AdminServicesPage() {
  const { status, items } = useCatalogueItems();
  const [search, setSearch] = useState("");

  const looks = useMemo(() => (items ? buildLooks(items, { includeHidden: true }) : []), [items]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return term ? looks.filter((look) => look.ownText.includes(term)) : looks;
  }, [looks, search]);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className={`${merriweather.className} text-2xl font-bold text-stone-900`}>Hairstyles</h1>
        {status === "ready" && (
          <Button asChild size="sm" className="h-10 px-4">
            <Link href="/admin/services/edit?new=1">
              <Plus aria-hidden="true" />
              New hairstyle
            </Link>
          </Button>
        )}
      </div>

      {status === "loading" && <p className="text-sm text-stone-500">Loading…</p>}
      {status === "error" && <p className="text-sm text-red-600">Couldn&apos;t load the hairstyles.</p>}
      {status === "missing" && <SetUpCard />}

      {status === "ready" && (
        <>
          <input
            type="search"
            placeholder="Search hairstyles…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="mb-6 w-full rounded-md border border-stone-300 px-3 py-2 text-sm sm:w-72"
          />

          {CATEGORIES.map((category) => {
            const inCategory = visible.filter((look) => look.category === category.id);
            if (inCategory.length === 0) return null;
            return (
              <section key={category.id} className="mb-8">
                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">{category.label}</h2>
                <ul className="divide-y divide-stone-100 overflow-hidden rounded-lg border border-stone-200 bg-white">
                  {inCategory.map((look) => (
                    <li key={look.id}>
                      <LookRow look={look} />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}

          {visible.length === 0 && <p className="text-sm text-stone-500">No hairstyles match.</p>}
        </>
      )}
    </div>
  );
}

function LookRow({ look }) {
  const hidden = look.options.filter((o) => !o.active).length;
  const allHidden = hidden === look.options.length;
  const sizes = look.options.length;

  return (
    <Link
      href={`/admin/services/edit?look=${encodeURIComponent(look.slug)}`}
      className="flex items-center gap-3 px-3 py-3 hover:bg-stone-50"
    >
      <ServiceThumb src={look.image} name={look.name} dim={allHidden} />
      <div className="min-w-0 flex-1">
        <p className={`truncate text-sm font-medium ${allHidden ? "text-stone-400" : "text-stone-900"}`}>{look.name}</p>
        <p className="text-xs text-stone-500">
          {sizes > 1 ? `${sizes} sizes · from ${ngn(look.minPrice)}` : ngn(look.minPrice)}
        </p>
      </div>
      {allHidden ? (
        <Badge>Hidden</Badge>
      ) : hidden > 0 ? (
        <Badge>{hidden} hidden</Badge>
      ) : null}
    </Link>
  );
}

function Badge({ children }) {
  return (
    <span className="shrink-0 rounded-full border border-stone-200 bg-stone-50 px-2 py-0.5 text-xs text-stone-500">
      {children}
    </span>
  );
}

/**
 * The one-time copy of the bundled menu into Firestore. Until it runs the
 * site keeps showing the bundled menu, so nothing breaks while it waits.
 */
function SetUpCard() {
  const [state, setState] = useState({ busy: false, error: null });
  const looks = useMemo(() => buildLooks(snapshot, { includeHidden: true }).length, []);

  const handleSetUp = async () => {
    setState({ busy: true, error: null });
    try {
      const legacy = await readLegacyPrices();
      await setUpCatalogue(itemsForSetUp(snapshot, legacy), auth.currentUser?.email);
      // The subscription picks the new catalogue up and swaps this card out.
    } catch (err) {
      console.error("[admin/services] set-up failed:", err);
      setState({ busy: false, error: err.message || "Couldn't set up. Please try again." });
    }
  };

  return (
    <div className="max-w-lg rounded-lg border border-stone-200 bg-white p-5">
      <h2 className="text-base font-semibold text-stone-900">Set up hairstyle editing</h2>
      <p className="mt-2 text-sm text-stone-600">
        This copies today&apos;s menu — {looks} hairstyles, {snapshot.length} prices — into an editable list, keeping any
        prices you&apos;ve changed. You only do this once. The website keeps showing the current menu until then.
      </p>
      {state.error && <p className="mt-3 text-sm text-red-600">{state.error}</p>}
      <Button type="button" className="mt-4 h-10" disabled={state.busy} onClick={handleSetUp}>
        {state.busy ? "Setting up…" : "Set up hairstyles"}
      </Button>
    </div>
  );
}
