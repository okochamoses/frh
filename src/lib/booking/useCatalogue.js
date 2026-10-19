"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { getCatalogueVersion, markCatalogueLive, setCatalogueItems, subscribeCatalogue } from "./catalogue";
import { subscribeCatalogueDoc } from "@/lib/firebase/catalogueService";

/**
 * Keeps the catalogue live: swaps the build-time snapshot for the salon's
 * current items as soon as they load, and again on every edit. Mount once per
 * page tree. Until the admin has set the catalogue up there is nothing to
 * swap in, and the snapshot stands.
 */
export function CatalogueSync() {
  useEffect(
    () =>
      subscribeCatalogueDoc(
        (items) => (items?.length ? setCatalogueItems(items) : markCatalogueLive()),
        () => markCatalogueLive()
      ),
    []
  );
  return null;
}

/**
 * Re-renders the caller whenever the catalogue changes. The return value is
 * only useful as a memo dependency.
 */
export function useCatalogueVersion() {
  return useSyncExternalStore(subscribeCatalogue, getCatalogueVersion, () => 0);
}

/**
 * The raw catalogue for the admin, hidden items included:
 * `{status: "loading" | "ready" | "missing" | "error", items}`. "missing"
 * means it has not been set up yet.
 */
export function useCatalogueItems() {
  const [state, setState] = useState({ status: "loading", items: null });
  useEffect(
    () =>
      subscribeCatalogueDoc(
        (items) => setState(items ? { status: "ready", items } : { status: "missing", items: null }),
        () => setState({ status: "error", items: null })
      ),
    []
  );
  return state;
}
