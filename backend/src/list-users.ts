import type { DatabaseService } from "./database.service";
import { can, normalizeRole, normalizedPrivileges } from "./privileges";

type Viewer = { id: string; role: string; privileges?: unknown };

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function toPublic(row: {
  id: string;
  username: string;
  email: string;
  name: string;
  role: string;
  role_name?: string;
  active: boolean;
  privileges: unknown;
  created_at: string;
}) {
  const role = normalizeRole(row.role) ?? "petugas";
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    name: row.name,
    role,
    roleName: row.role_name || (role === "admin" ? "Admin" : role === "petugas" ? "Petugas" : role),
    active: row.active,
    privileges: normalizedPrivileges(row.privileges, role),
    createdAt: row.created_at,
  };
}

/** Server-side User Management list with search, filters, and pagination (POST listUsers). */
export async function listUsers(db: DatabaseService, viewer: Viewer, input: Record<string, unknown>) {
  const canList = can(viewer, "user_management");
  const page = Math.max(1, Number(input.page) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(input.pageSize) || 20));
  if (!Number.isInteger(page) || !Number.isInteger(pageSize) || page > 100000) throw { status: 400, error: "Parameter halaman tidak valid." };

  const search = String(input.search ?? "").trim().slice(0, 120);
  const roleFilter = String(input.role ?? "").trim().toLowerCase();
  if (roleFilter && !/^[a-z][a-z0-9_]{0,39}$/.test(roleFilter)) throw { status: 400, error: "Filter peran tidak valid." };
  const activeRaw = String(input.active ?? "").trim().toLowerCase();
  if (activeRaw && activeRaw !== "true" && activeRaw !== "false" && activeRaw !== "1" && activeRaw !== "0") {
    throw { status: 400, error: "Filter status tidak valid." };
  }
  const activeFilter = activeRaw === "" ? null : activeRaw === "true" || activeRaw === "1";

  const params: unknown[] = [];
  const clauses: string[] = [];

  if (!canList) {
    params.push(viewer.id);
    clauses.push(`id=$${params.length}`);
  }

  if (search) {
    params.push(`%${escapeLike(search.toLowerCase())}%`);
    const i = params.length;
    clauses.push(`(LOWER(username) LIKE $${i} ESCAPE '\\' OR LOWER(COALESCE(email,'')) LIKE $${i} ESCAPE '\\' OR LOWER(COALESCE(name,'')) LIKE $${i} ESCAPE '\\')`);
  }

  if (roleFilter) {
    params.push(roleFilter === "tester" ? "petugas" : roleFilter);
    clauses.push(`role=$${params.length}`);
  }

  if (activeFilter !== null) {
    params.push(activeFilter);
    clauses.push(`active=$${params.length}`);
  }

  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const countRows = await db.query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM autosnap_users ${where}`, params);
  const total = Number(countRows[0]?.total ?? 0);
  const offset = (page - 1) * pageSize;
  params.push(pageSize, offset);
  const rows = await db.query<{
    id: string;
    username: string;
    email: string;
    name: string;
    role: string;
    role_name: string;
    active: boolean;
    privileges: unknown;
    created_at: string;
  }>(
    `SELECT id, username, email, name, role, active, privileges, created_at,
       COALESCE((SELECT name FROM autosnap_roles WHERE id = CASE WHEN LOWER(autosnap_users.role)='tester' THEN 'petugas' ELSE LOWER(autosnap_users.role) END), role) AS role_name
     FROM autosnap_users ${where}
     ORDER BY created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  return {
    items: rows.map(toPublic),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}
