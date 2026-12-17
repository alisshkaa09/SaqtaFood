"use client";

import { useMemo, useRef, useState } from "react";
import { api, errorMessage, useApi } from "@/lib/api";
import { decisionKey, type Decision } from "./day-tools";

type Part = Partial<Pick<Decision, "quantity" | "done">>;
type Place = Pick<Decision, "date" | "product_id" | "location_id">;

/** People's corrections of the plan. They appear at once; quick taps on + are sent as one request. */
export function useDecisions(enabled: boolean) {
  const saved = useApi<Decision[]>(enabled ? "/analysis/plans" : null);
  const [edits, setEdits] = useState<Record<string, Decision>>({});
  const [error, setError] = useState("");
  const waiting = useRef(new Map<string, { part: Part; timer: ReturnType<typeof setTimeout> }>());
  const sending = useRef(new Map<string, Promise<void>>());
  const decisions = useMemo(() => {
    const all = new Map((saved.data ?? []).map((row) => [decisionKey(row), row]));
    for (const row of Object.values(edits)) all.set(decisionKey(row), row);
    return all;
  }, [saved.data, edits]);

  function decide(place: Place, part: Part) {
    const key = decisionKey(place), before = decisions.get(key);
    const { date, product_id, location_id } = place;
    setError("");
    setEdits((all) => ({ ...all, [key]: { ...(all[key] ?? before ?? { date, product_id, location_id, quantity: null, done: false }), ...part } }));
    const queued = waiting.current.get(key);
    if (queued) clearTimeout(queued.timer);
    const merged = { ...queued?.part, ...part };
    const send = () => {
      waiting.current.delete(key);
      // One after another, so a slow early request cannot overwrite a later one.
      const next = (sending.current.get(key) ?? Promise.resolve()).then(async () => {
        try {
          await api("/analysis/plans", { method: "PUT", body: JSON.stringify({ date, product_id, location_id, ...merged }) });
        } catch (reason) {
          setError(errorMessage(reason));
          setEdits((all) => { const rest = { ...all }; delete rest[key]; return rest; });
          saved.reload();
        }
      });
      sending.current.set(key, next);
    };
    waiting.current.set(key, { part: merged, timer: setTimeout(send, "done" in part ? 0 : 450) });
  }
  return { decisions, decide, error };
}
export type Decide = ReturnType<typeof useDecisions>["decide"];
