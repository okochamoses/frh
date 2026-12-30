"use client";

import { useEffect, useMemo, useState } from "react";
import { merriweather } from "@/app/fonts";
import { Button } from "@/components/ui/button";
import { formatWat } from "@/lib/booking/schedule";
import { subscribeNewsletter, syncKit } from "@/lib/firebase/adminService";
import { isMember, kitNote, numbersToStopTexting, sourceLabel, standing } from "@/lib/newsletter";
import { displayMobile } from "@/lib/phone";

const CARD = "rounded-xl border border-stone-200 bg-white p-4 shadow-sm md:p-5";

function syncSummary({ added, left, remaining }) {
  const parts = [
    added && `${added} added to Kit`,
    left && `${left} unsubscribed in Kit and taken off here`,
    remaining && `${remaining} still to send, so sync again in a minute`,
  ].filter(Boolean);
  return parts.length ? `${parts.join(". ")}.` : "Everything already matches.";
}

/**
 * The newsletter list: who said yes, whose number can come off the Thursday
 * text, and whether Kit, which sends the emails, has the same people.
 */
export default function AdminNewsletterPage() {
  const [people, setPeople] = useState(null);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState(null);

  useEffect(
    () =>
      subscribeNewsletter(setPeople, (err) => {
        console.error("Admin newsletter subscription error:", err);
        setError("Couldn't load the newsletter list.");
      }),
    []
  );

  const members = useMemo(() => (people ?? []).filter(isMember).length, [people]);
  const numbers = useMemo(() => numbersToStopTexting(people ?? []), [people]);
  const usingKit = (people ?? []).some((s) => s.kitId);

  const copyNumbers = async () => {
    try {
      await navigator.clipboard.writeText(numbers.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Couldn't copy the numbers. Try again, or select them from the list below.");
    }
  };

  const sync = async () => {
    setSyncing(true);
    setSyncResult(null);
    try {
      setSyncResult({ text: syncSummary(await syncKit()) });
    } catch (err) {
      setSyncResult({ failed: true, text: err.message });
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div>
      <h1 className={`${merriweather.className} mb-6 text-2xl font-bold text-stone-900`}>Newsletter</h1>

      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}
      {!error && people === null && <p className="text-sm text-stone-500">Loading…</p>}

      {people !== null && (
        <>
          <div className="mb-6 grid gap-4 md:grid-cols-2">
            <section className={CARD} aria-labelledby="stop-texting">
              <h2 id="stop-texting" className="font-semibold text-stone-900">
                Stop texting: {numbers.length}
              </h2>
              <p className="mt-1 text-sm text-stone-500">
                These people chose email, or asked us to stop. Take them off the Thursday SMS once the Thursday email
                is running.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-4"
                disabled={numbers.length === 0}
                onClick={copyNumbers}
              >
                {copied ? "Copied" : "Copy numbers"}
              </Button>
            </section>

            <section className={CARD} aria-labelledby="kit">
              <h2 id="kit" className="font-semibold text-stone-900">
                On the newsletter: {members}
              </h2>
              <p className="mt-1 text-sm text-stone-500">
                {usingKit
                  ? "New members go to Kit by themselves. Sync if someone looks out of place."
                  : "Nobody has been sent to Kit yet. Once it's connected, sync to send everyone over."}
              </p>
              <Button type="button" variant="outline" size="sm" className="mt-4" disabled={syncing} onClick={sync}>
                {syncing ? "Syncing…" : "Sync with Kit"}
              </Button>
              {syncResult && (
                <p role="status" className={`mt-3 text-sm ${syncResult.failed ? "text-red-600" : "text-stone-700"}`}>
                  {syncResult.text}
                </p>
              )}
            </section>
          </div>

          {people.length === 0 ? (
            <p className="text-sm text-stone-500">Nobody has signed up yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm">
              <table className="min-w-full divide-y divide-stone-200 text-sm">
                <thead className="bg-stone-50 text-left text-xs uppercase tracking-wider text-stone-500">
                  <tr>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Phone</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Kit</th>
                    <th className="px-4 py-3">Came from</th>
                    <th className="px-4 py-3">Signed up</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {people.map((s) => (
                    <tr key={s.email}>
                      <td className="px-4 py-3">{s.email}</td>
                      <td className="px-4 py-3">{s.name || "—"}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {s.mobileNumber ? displayMobile(s.mobileNumber) : "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">{standing(s)}</td>
                      <td className="whitespace-nowrap px-4 py-3">{kitNote(s) ?? "—"}</td>
                      <td className="whitespace-nowrap px-4 py-3">{sourceLabel(s)}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {formatWat(s.consentAt ?? s.subscribedAt, { withTime: false }) ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
