import type { DatabaseService } from "./database.service";
import { ApiServiceStore } from "./api-service-store";
import { workspaceError } from "./api-workspace-core";

type Actor = { id: string; role: string; privileges?: unknown };
type Input = Record<string, unknown>;

/**
 * Thin application facade for the managed API Service workflow.
 * Collection, environment, and arbitrary-script actions were intentionally removed:
 * every executable request must come from an Admin-managed service and a backend grant.
 */
export class ApiWorkspace {
  constructor(private readonly db: DatabaseService, private readonly http: typeof fetch = globalThis.fetch) {}

  run(action: string, input: Input, user: Actor) {
    const store = new ApiServiceStore(this.db, this.http);
    if (action === "workspaceCatalog") return store.catalog(user);
    if (action === "workspaceAdminList") return store.adminList(input);
    if (action === "workspaceGrantState") return store.grantState(input);
    if (action === "workspaceAdminSave") return store.save(input, user);
    if (action === "workspaceAdminDuplicate") return store.duplicate(input, user);
    if (action === "workspaceAdminDelete") return store.remove(input, user);
    if (action === "workspaceAdminImport") return store.importPostman(input, user);
    if (action === "workspaceExecute") return store.execute(input, user);
    throw workspaceError("Aksi API Workspace tidak dikenal.", 404);
  }
}
