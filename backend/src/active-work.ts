const calls = new Map<string, Set<AbortController>>();

/** Tracks an in-flight API Workspace call so logout can stop it. */
export function beginWorkspaceCall(userId: string) {
  const controller = new AbortController();
  let set = calls.get(userId);
  if (!set) calls.set(userId, set = new Set());
  set.add(controller);
  return {
    signal: controller.signal,
    get cancelled() { return controller.signal.aborted; },
    finish() {
      set!.delete(controller);
      if (!set!.size) calls.delete(userId);
    },
  };
}

export function cancelWorkspaceCalls(userId: string) {
  for (const controller of calls.get(userId) ?? []) controller.abort();
}
