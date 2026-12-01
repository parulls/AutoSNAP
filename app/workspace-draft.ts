export type WorkspaceDraft = {
  headers: Record<string, string>;
  params: Record<string, string>;
  body: string;
  scenarioId: string;
};

const storageKey = "autosnap.workspace.drafts";

function readAll(): Record<string, Record<string, WorkspaceDraft>> {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey) ?? "{}") as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, Record<string, WorkspaceDraft>> : {};
  } catch {
    return {};
  }
}

export function readDraft(userId: string, serviceId: string): WorkspaceDraft | null {
  if (!userId || !serviceId || typeof localStorage === "undefined") return null;
  const draft = readAll()[userId]?.[serviceId];
  if (!draft || typeof draft.body !== "string" || typeof draft.scenarioId !== "string") return null;
  return {
    headers: draft.headers && typeof draft.headers === "object" ? draft.headers : {},
    params: draft.params && typeof draft.params === "object" ? draft.params : {},
    body: draft.body,
    scenarioId: draft.scenarioId,
  };
}

export function writeDraft(userId: string, serviceId: string, draft: WorkspaceDraft) {
  if (!userId || !serviceId || typeof localStorage === "undefined") return;
  const all = readAll();
  all[userId] = { ...(all[userId] ?? {}), [serviceId]: draft };
  try { localStorage.setItem(storageKey, JSON.stringify(all)); } catch { /* the browser quota is full; the form still works for this visit */ }
}

export function clearDraft(userId: string, serviceId: string) {
  if (!userId || !serviceId || typeof localStorage === "undefined") return;
  const all = readAll();
  if (!all[userId]) return;
  delete all[userId][serviceId];
  try { localStorage.setItem(storageKey, JSON.stringify(all)); } catch { /* ignore quota */ }
}
