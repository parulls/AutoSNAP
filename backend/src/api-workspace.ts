import type { DatabaseService } from "./database.service";
import { ApiServiceStore } from "./api-service-store";
import { workspaceError } from "./api-workspace-core";

type Actor = { id: string; role: string; privileges?: unknown };
type Input = Record<string, unknown>;

/**
 * Thin application facade for the managed API Service workflow.
 * HTTP services and value-producing functions share the catalog and per-entry grants.
 */
export class ApiWorkspace {
  constructor(private readonly db: DatabaseService, private readonly http: typeof fetch = globalThis.fetch) {}

  run(action: string, input: Input, user: Actor) {
    const store = new ApiServiceStore(this.db, this.http);
    if (action === "workspaceCatalog") return store.catalog(user);
    if (action === "workspaceAdminList") return store.adminList(input);
    if (action === "workspaceGrantState") return store.grantState(input);
    if (action === "workspaceAdminSave") return store.save(input, user);
    if (action === "workspaceAdminDelete") return store.remove(input, user);
    if (action === "workspaceFunctionRun") return store.executeFunction(input,user);
    if (action === "workspaceExecute") return store.execute(input, user);
    throw workspaceError("Aksi API Workspace tidak dikenal.", 404);
  }
}
