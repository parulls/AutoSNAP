"use client";

import { useEffect, useRef, useState } from "react";
import type { Api, HistoryFilters, Run } from "./model";
import type { HistoryRange } from "./history-period";

export type FocusPage = "Dev Site Client" | "Client Simulator" | "API Workspace";

export type WorkspaceFocus = {
  token: number;
  page: FocusPage;
  range: HistoryRange;
  filters: HistoryFilters;
  runId?: string;
};

export function moduleForRun(mode: string): FocusPage {
  if (mode === "client_sim") return "Client Simulator";
  if (mode === "api_workspace") return "API Workspace";
  return "Dev Site Client";
}

export function useHistoryFocus(focus: WorkspaceFocus | null | undefined, page: FocusPage, apply: (focus: WorkspaceFocus) => void) {
  const seen = useRef(0);
  const [pendingRunId, setPendingRunId] = useState<string | null>(null);
  useEffect(() => {
    if (!focus || focus.page !== page || seen.current === focus.token) return;
    seen.current = focus.token;
    apply(focus);
    setPendingRunId(focus.runId ?? null);
  }, [apply, focus, page]);
  return { pendingRunId, stamp: focus?.token ?? 0 };
}

export function useFocusedRun(pendingId: string | null, stamp: number, runs: Run[], loading: boolean, api: Api, open: (run: Run) => void) {
  const done = useRef("");
  useEffect(() => {
    if (!pendingId) return;
    const mark = `${stamp}:${pendingId}`;
    if (done.current === mark) return;
    const found = runs.find(run => run.id === pendingId);
    if (found) {
      done.current = mark;
      open(found);
      return;
    }
    if (loading) return;
    let stop = false;
    void api("getRun", { id: pendingId }).then(data => {
      if (stop || !data.run || typeof data.run !== "object") return;
      open(data.run as Run);
    }).catch(() => undefined).finally(() => { done.current = mark; });
    return () => { stop = true; };
  }, [api, loading, open, pendingId, runs, stamp]);
}
