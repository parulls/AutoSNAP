import { transactionSession, type DbSession, type DatabaseService } from "./database.service";
import { assertAssignablePrivileges, normalizedPrivileges, privilegeKeys, type PrivilegeKey } from "./privileges";
import { replaceServiceGrants } from "./api-service-store";

type Actor = { id: string; role: string; privileges?: unknown };
function fail(error: string, status = 400): never {
  throw { error, status };
}

export type RoleView = {
  id: string;
  name: string;
  description: string;
  system: boolean;
  privileges: PrivilegeKey[];
  serviceIds: string[];
  allServices: boolean;
};

function slug(name: string) {
  const base = name.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").toLowerCase().slice(0, 32);
  if (!/^[a-z][a-z0-9_]{1,31}$/.test(base) || base === "admin" || base === "petugas" || base === "tester") return "";
  return base;
}

async function serviceIdsOf(db: DbSession, roleId: string) {
  const rows = await db.query<{ service_id: string }>("SELECT service_id FROM autosnap_role_services WHERE role_id=$1 ORDER BY service_id", [roleId]);
  return rows.map(row => row.service_id);
}

function view(row: { id: string; name: string; description: string; system: boolean; privileges: unknown }, serviceIds: string[]): RoleView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    system: row.system,
    privileges: row.id === "admin" ? [...privilegeKeys] : normalizedPrivileges(row.privileges, row.id),
    serviceIds: row.id === "admin" ? [] : serviceIds,
    allServices: row.id === "admin",
  };
}

export async function listRoles(db: DatabaseService): Promise<RoleView[]> {
  const roles = await db.query<{ id: string; name: string; description: string; system: boolean; privileges: unknown }>("SELECT id,name,description,system,privileges FROM autosnap_roles ORDER BY system DESC, name");
  const links = await db.query<{ role_id: string; service_id: string }>("SELECT role_id,service_id FROM autosnap_role_services");
  return roles.map(role => view(role, links.filter(link => link.role_id === role.id).map(link => link.service_id)));
}

export async function roleById(db: DbSession, id: string) {
  const role = await db.one<{ id: string; name: string; description: string; system: boolean; privileges: unknown }>("SELECT id,name,description,system,privileges FROM autosnap_roles WHERE id=$1", [id]);
  if (!role) fail("Peran tidak ditemukan.", 404);
  return view(role, await serviceIdsOf(db, role.id));
}

/** Copies the role's menus onto the user. Service grants follow the role, except Admin who can run every service. */
export async function applyRoleAccess(db: DbSession, userId: string, roleId: string, actor: Actor) {
  return db.transaction(async query => {
    const session = transactionSession(query);
    await query("SELECT id FROM autosnap_roles WHERE id=$1 FOR SHARE", [roleId]);
    const role = await roleById(session, roleId);
    if (role.id === "admin" && actor.role !== "admin") fail("Hanya admin yang boleh menetapkan peran Admin.", 403);
    if (actor.role !== "admin") assertAssignablePrivileges(actor, role.privileges);
    await query("UPDATE autosnap_users SET role=$1,privileges=$2::jsonb WHERE id=$3", [role.id, JSON.stringify(role.privileges), userId]);
    await writeServiceAccess(session, userId, role, actor.id);
    return role;
  });
}

/** Admin clears individual grants. A role without API Workspace leaves existing grants untouched. */
async function writeServiceAccess(db: DbSession, userId: string, role: RoleView, actorId: string) {
  if (role.allServices) {
    await replaceServiceGrants(db, userId, [], actorId);
    return;
  }
  if (!role.privileges.includes("api_workspace")) return;
  await replaceServiceGrants(db, userId, role.serviceIds, actorId);
}

async function syncMembers(db: DbSession, role: RoleView, actorId: string) {
  const users = await db.query<{ id: string }>("SELECT id FROM autosnap_users WHERE role=$1 ORDER BY id FOR UPDATE", [role.id]);
  for (const user of users) {
    await db.query("UPDATE autosnap_users SET privileges=$1::jsonb WHERE id=$2", [JSON.stringify(role.privileges), user.id]);
    await writeServiceAccess(db, user.id, role, actorId);
  }
}

export async function saveRole(db: DatabaseService, input: Record<string, unknown>, actor: Actor) {
  if (actor.role !== "admin") fail("Hanya admin yang boleh mengubah peran.", 403);
  const name = String(input.name ?? "").trim().replace(/\s+/g, " ");
  if (!name || name.length > 40) fail("Nama peran wajib diisi, maksimal 40 karakter.");
  const description = String(input.description ?? "").trim().slice(0, 200);
  const requestedId = String(input.id ?? "").trim().toLowerCase();
  const existing = requestedId ? await db.one<{ id: string; system: boolean }>("SELECT id,system FROM autosnap_roles WHERE id=$1", [requestedId]) : null;
  if (requestedId && !existing) fail("Peran tidak ditemukan.", 404);
  const privileges = existing?.id === "admin" ? [...privilegeKeys] : normalizedPrivileges(input.privileges, "petugas");
  if (!privileges.length) fail("Pilih minimal satu menu.");
  const serviceIds = existing?.id === "admin" || !Array.isArray(input.serviceIds) ? [] : [...new Set(input.serviceIds.map(id => String(id ?? "").trim()).filter(Boolean))];
  if (serviceIds.length > 200) fail("Jumlah API Service terlalu banyak.");
  if (serviceIds.some(id => !/^[0-9a-f-]{36}$/i.test(id))) fail("API Service tidak ditemukan.");
  if (serviceIds.length && !privileges.includes("api_workspace")) fail("Aktifkan menu API Workspace sebelum menetapkan service.");
  if (serviceIds.length) {
    const found = await db.query<{ id: string }>("SELECT id FROM autosnap_api_services WHERE id = ANY($1::text[])", [serviceIds]);
    if (found.length !== serviceIds.length) fail("API Service tidak ditemukan.");
  }
  const now = new Date().toISOString();
  const id = existing?.id ?? slug(name);
  if (!id) fail("Nama peran sudah dipakai oleh peran bawaan.");
  return db.transaction(async query => {
    if (!existing) {
      // Serialize creators before counting, including the three seeded system roles.
      await query("SELECT id FROM autosnap_roles WHERE id='admin' FOR UPDATE");
      const [count] = await query<{ total: number }>("SELECT COUNT(*)::int AS total FROM autosnap_roles");
      if (count.total >= 5) fail("Maksimal lima peran termasuk peran sistem.", 409);
      const [taken] = await query("SELECT id FROM autosnap_roles WHERE id=$1 OR LOWER(name)=LOWER($2)", [id, name]);
      if (taken) fail("Nama peran sudah digunakan.", 409);
      await query("INSERT INTO autosnap_roles (id,name,description,privileges,system,created_at,updated_at) VALUES ($1,$2,$3,$4::jsonb,FALSE,$5,$5)", [id, name, description, JSON.stringify(privileges), now]);
    } else {
      const [duplicate] = await query("SELECT id FROM autosnap_roles WHERE LOWER(name)=LOWER($1) AND id<>$2", [name, id]);
      if (duplicate) fail("Nama peran sudah digunakan.", 409);
      await query("UPDATE autosnap_roles SET name=$1,description=$2,privileges=$3::jsonb,updated_at=$4 WHERE id=$5", [id === "admin" ? "Admin" : name, description, JSON.stringify(privileges), now, id]);
    }
    if (id !== "admin") {
      await query("DELETE FROM autosnap_role_services WHERE role_id=$1", [id]);
      for (const serviceId of serviceIds) await query("INSERT INTO autosnap_role_services (role_id,service_id) VALUES ($1,$2)", [id, serviceId]);
    }
    const session = transactionSession(query);
    const saved = await roleById(session, id);
    await syncMembers(session, saved, actor.id);
    return saved;
  });
}

export async function deleteRole(db: DatabaseService, input: Record<string, unknown>, actor: Actor) {
  if (actor.role !== "admin") fail("Hanya admin yang boleh menghapus peran.", 403);
  const id = String(input.id ?? "").trim().toLowerCase();
  const role = await db.one<{ id: string; system: boolean; name: string }>("SELECT id,system,name FROM autosnap_roles WHERE id=$1", [id]);
  if (!role) fail("Peran tidak ditemukan.", 404);
  if (role.system) fail("Peran bawaan tidak dapat dihapus.", 409);
  const used = await db.one<{ n: string }>("SELECT COUNT(*)::text AS n FROM autosnap_users WHERE role=$1", [id]);
  if (Number(used?.n ?? 0) > 0) fail("Pindahkan pengguna ke peran lain sebelum menghapus.", 409);
  await db.query("DELETE FROM autosnap_roles WHERE id=$1", [id]);
  return { ok: true };
}
