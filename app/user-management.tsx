"use client";

import { FormEvent, useEffect, useState } from "react";
import type { Api, Operator, State } from "./model";
import PasswordInput from "./password-input";
import { can, normalizePrivileges, privilegeOptions } from "./privileges";
import UiIcon from "./ui-icon";
import IconButton from "./icon-button";
import DataTable from "./data-table";
import PaginationBar, { PageSizeSelect } from "./pagination-bar";
import RoleManager from "./role-manager";
import ModalBackButton from "./modal-back";

export default function UserManagement({ state, api, reload, setError, setNotice }: { state: State; api: Api; reload: () => Promise<void>; setError: (s: string) => void; setNotice: (s: string) => void }) {
  const [target, setTarget] = useState<Operator | "new" | null>(null);
  const [detail, setDetail] = useState<Operator | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Operator | null>(null);
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const [form, setForm] = useState({ name: "", username: "", email: "", password: "", currentPassword: "", role: "petugas" });
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<Operator[]>([]);
  const [listBusy, setListBusy] = useState(false);
  const [listError, setListError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [listToken, setListToken] = useState(0);
  const [panel, setPanel] = useState<"users" | "roles">("users");
  const [roles, setRoles] = useState<{ id: string; name: string }[]>([]);
  const [passwordOnly, setPasswordOnly] = useState(false);
  const [insight, setInsight] = useState<Record<string, unknown> | null>(null);
  const [insightError, setInsightError] = useState("");

  const canManageUsers = can(state.user, "user_management");
  const canCreate = canManageUsers, canUpdate = canManageUsers, canDelete = canManageUsers;
  const isAdmin = state.user?.role === "admin";
  const assignableRoles = roles.filter((role) => isAdmin || role.id !== "admin");
  const roleLabel = (user: Operator) => user.roleName || roles.find((role) => role.id === user.role)?.name || (user.role === "admin" ? "Admin" : user.role === "petugas" ? "Petugas" : user.role);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setListBusy(true);
      void api("listUsers", {
        page,
        pageSize,
        search,
        role: roleFilter || undefined,
        active: statusFilter || undefined,
      }).then((result) => {
        if (!active) return;
        setItems(Array.isArray(result.items) ? result.items as Operator[] : []);
        setTotal(Number(result.total ?? 0));
        setListError("");
        setListBusy(false);
      }).catch((error) => {
        if (!active) return;
        setListError((error as Error).message);
        setItems([]);
        setTotal(0);
        setListBusy(false);
      });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [api, page, pageSize, search, roleFilter, statusFilter, listToken]);

  useEffect(() => {
    if (!detail) { setInsight(null); return; }
    let active = true;
    setInsight(null);
    setInsightError("");
    void api("userInsight", { id: detail.id }).then(data => { if (active) setInsight(data); }).catch(error => { if (active) setInsightError((error as Error).message); });
    return () => { active = false; };
  }, [api, detail]);

  useEffect(() => {
    if (!canManageUsers) return;
    const timer = window.setTimeout(() => {
      void api("roleList").then((result) => {
        setRoles(Array.isArray(result.roles) ? (result.roles as { id: string; name: string }[]) : []);
      }).catch(() => setRoles([]));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [api, canManageUsers, listToken]);

  async function refreshPage() {
    if (refreshing || busy) return;
    setRefreshing(true); setError(""); setNotice("");
    try {
      await reload();
      setListToken((token) => token + 1);
      setNotice("Daftar pengguna diperbarui.");
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  function open(user: Operator | "new", password = false) {
    setTarget(user); setDetail(null); setPasswordOnly(password); setModalError(""); setError("");
    const role = user === "new" ? "petugas" : user.role;
    setForm({
      name: user === "new" ? "" : user.name,
      username: user === "new" ? "" : user.username,
      email: user === "new" ? "" : user.email ?? "",
      password: "",
      currentPassword: "",
      role,
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setModalError(""); setError("");
    try {
      const payload = passwordOnly
        ? { id: target && target !== "new" ? target.id : undefined, password: form.password, currentPassword: form.currentPassword }
        : { id: target && target !== "new" ? target.id : undefined, username: form.username, email: form.email, name: form.name, role: form.role, ...(target === "new" ? { password: form.password } : {}) };
      await api(target === "new" ? "userCreate" : "userUpdate", payload);
      setTarget(null);
      setNotice(passwordOnly ? "Password diperbarui." : target === "new" ? "Akun dibuat." : "Akun diperbarui.");
      await reload();
      setListToken((token) => token + 1);
    } catch (e) {
      setModalError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function change(user: Operator, action: "active" | "delete") {
    setBusy(true); setError(""); setPendingDelete(null);
    try {
      await api(action === "delete" ? "userDelete" : "userUpdate", { id: user.id, ...(action === "active" ? { active: !user.active } : {}) });
      await reload();
      setListToken((token) => token + 1);
      setNotice(action === "delete" ? "Akun dihapus." : "Akun diperbarui.");
      if (detail?.id === user.id) setDetail(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function revokeSessions(user: Operator) {
    setBusy(true); setError("");
    try {
      await api("userRevokeSessions", { id: user.id });
      setNotice(`Sesi ${user.username} diakhiri.`);
      setListToken(token => token + 1);
      const data = await api("userInsight", { id: user.id });
      setInsight(data);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card master-card">
      <div className="section-header master-toolbar">
        <div><h2>User Management</h2></div>
      </div>
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={panel === "users"} className={panel === "users" ? "active" : ""} onClick={() => setPanel("users")}>Kelola User</button>
        <button type="button" role="tab" aria-selected={panel === "roles"} className={panel === "roles" ? "active" : ""} onClick={() => setPanel("roles")}>Kelola Role</button>
      </div>
      {panel === "roles" ? <RoleManager api={api} isAdmin={isAdmin} setNotice={setNotice} /> : <>

      <DataTable
        columns={["USER", "EMAIL", "ROLE", "STATUS", "AKSI"]}
        busy={listBusy}
        error={listError}
        empty={search || roleFilter || statusFilter ? "Tidak ada pengguna yang cocok." : "Belum ada akun."}
        hasRows={items.length > 0}
        search={
          <div className="toolbar-row">
            <label className="form-field grow">
              <span>Cari</span>
              <input aria-label="Cari pengguna" value={search} onChange={(e) => { setPage(1); setSearch(e.target.value); }} placeholder="Username, email, atau nama" />
            </label>
            <label className="form-field">
              <span>Peran</span>
              <select aria-label="Filter peran" value={roleFilter} onChange={(e) => { setPage(1); setRoleFilter(e.target.value); }}>
                <option value="">Semua peran</option>
                {(roles.length ? roles : [{ id: "admin", name: "Admin" }, { id: "petugas", name: "Petugas" }]).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
              </select>
            </label>
            <label className="form-field">
              <span>Status</span>
              <select aria-label="Filter status akun" value={statusFilter} onChange={(e) => { setPage(1); setStatusFilter(e.target.value); }}>
                <option value="">Semua status</option>
                <option value="true">Aktif</option>
                <option value="false">Nonaktif</option>
              </select>
            </label>
            <PageSizeSelect pageSize={pageSize} busy={listBusy || refreshing} onPageSizeChange={(size) => { setPage(1); setPageSize(size); }} />
            <div className="toolbar-actions">
              <IconButton action="refresh" disabled={refreshing || listBusy || busy} onClick={() => void refreshPage()} title={refreshing ? "Memuat..." : "Refresh"} aria-label={refreshing ? "Memuat" : "Refresh"} />
              {canCreate && <IconButton action="add" tone="primary" disabled={busy || refreshing} onClick={() => open("new")} label="Tambah Akun" title="Tambah Akun" aria-label="Tambah Akun" />}
            </div>
          </div>
        }
        footer={<PaginationBar page={page} pageSize={pageSize} total={total} busy={listBusy || refreshing} onPageChange={setPage} />}
      >
        {items.map((user) => (
          <tr key={user.id}>
            <td>
              <strong>{user.username}</strong>
              {user.id === state.user?.id && <span className="cell-caption">Akun Anda</span>}
            </td>
            <td>{user.email || "—"}</td>
            <td>{roleLabel(user)}</td>
            <td><span className={`status-badge ${user.active ? "passed" : "skipped"}`}>{user.active ? "Aktif" : "Menunggu aktivasi / nonaktif"}</span></td>
            <td>
              <div className="inline-actions">
                <IconButton action="detail" disabled={busy} onClick={() => setDetail(user)} />
                {(canUpdate || user.id === state.user?.id) && <IconButton action="edit" disabled={busy} onClick={() => open(user)} />}
                {(canUpdate || user.id === state.user?.id) && <IconButton action="password" disabled={busy} onClick={() => open(user, true)} />}
                {canUpdate && isAdmin && user.id !== state.user?.id && (
                  <IconButton action={user.active ? "disable" : "enable"} tone={user.active ? "danger" : "success"} disabled={busy} onClick={() => void change(user, "active")} />
                )}
                {canDelete && user.id !== state.user?.id && (
                  <IconButton action="delete" tone="danger" disabled={busy} onClick={() => setPendingDelete(user)} />
                )}
              </div>
            </td>
          </tr>
        ))}
      </DataTable>

      {detail && (
        <div className="modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget) setDetail(null); }}>
          <div className="card edit-modal" role="dialog" aria-modal="true" aria-labelledby="user-detail-title" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <ModalBackButton onClick={() => setDetail(null)} />
              <div><h2 id="user-detail-title">Detail Akun</h2><p>{detail.username}</p></div>
              <button type="button" className="close-button" aria-label="Tutup" title="Tutup" onClick={() => setDetail(null)}><UiIcon name="close" /></button>
            </div>
            <div className="modal-body account-insight">
              <section className="detail-summary" aria-label="Informasi akun">
                <dl>
                  <dt>Username</dt><dd>{detail.username}</dd>
                  <dt>Email</dt><dd>{detail.email || "—"}</dd>
                  <dt>Nama</dt><dd>{detail.name || "—"}</dd>
                  <dt>Peran</dt><dd>{roleLabel(detail)}</dd>
                  <dt>Status</dt><dd><span className={`status-badge ${detail.active ? "passed" : "skipped"}`}>{detail.active ? "Aktif" : "Menunggu aktivasi / nonaktif"}</span></dd>
                  <dt>Privilege</dt><dd><div className="privilege-list">{normalizePrivileges(detail.privileges, detail.role).map((key) => <span key={key}>{privilegeOptions.find((item) => item.key === key)?.label ?? key}</span>)}</div></dd>
                </dl>
              </section>
              {insightError && <p className="field-error" role="alert">{insightError}</p>}
              {!insight && !insightError && <p className="helper">Memuat aktivitas akun…</p>}
              {insight && <AccountInsight insight={insight} onRevoke={detail.id === state.user?.id ? undefined : () => void revokeSessions(detail)} busy={busy} />}
            </div>
            <div className="modal-footer">
              {(canUpdate || detail.id === state.user?.id) && <IconButton action="edit" onClick={() => open(detail)} />}
              {(canUpdate || detail.id === state.user?.id) && <IconButton action="password" onClick={() => open(detail, true)} />}
              <button type="button" className="primary-button" onClick={() => setDetail(null)}>Tutup</button>
            </div>
          </div>
        </div>
      )}

      {pendingDelete && (
        <div className={`modal-backdrop ${target || detail ? "confirm" : "nested"}`} onClick={(event) => { if (event.target === event.currentTarget && !busy) setPendingDelete(null); }}>
          <div className="card edit-modal modal-md" role="dialog" aria-modal="true" aria-labelledby="delete-user-title" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <ModalBackButton onClick={() => setPendingDelete(null)} disabled={busy} />
              <div><h2 id="delete-user-title">Konfirmasi Hapus</h2><p>{pendingDelete.username}</p></div>
              <button type="button" className="close-button" aria-label="Tutup" disabled={busy} onClick={() => setPendingDelete(null)}><UiIcon name="close" /></button>
            </div>
            <div className="modal-body"><p>Hapus akun {pendingDelete.username}? Tindakan ini tidak dapat dibatalkan.</p></div>
            <div className="modal-footer">
              <button type="button" className="secondary-button" disabled={busy} onClick={() => setPendingDelete(null)}>Batal</button>
              <button type="button" className="danger-button" disabled={busy} onClick={() => void change(pendingDelete, "delete")}>{busy ? "Menghapus..." : "Konfirmasi"}</button>
            </div>
          </div>
        </div>
      )}

      {target && (
        <div className={`modal-backdrop${detail ? " nested" : ""}`}>
          <form className="card edit-modal" onSubmit={save} role="dialog" aria-modal="true">
            <div className="modal-header">
              <ModalBackButton onClick={() => { setTarget(null); setModalError(""); }} disabled={busy} />
              <div><h2>{passwordOnly ? "Ganti password" : target === "new" ? "Tambah akun" : "Edit akun"}</h2></div>
              <button type="button" className="close-button" aria-label="Tutup" title="Tutup" disabled={busy} onClick={() => { setTarget(null); setModalError(""); }}><UiIcon name="close" /></button>
            </div>
            <div className="modal-body">
              {modalError && <div className="form-error" role="alert">{modalError}</div>}
              <div className="form-grid">
                {passwordOnly ? <>
                  {target !== "new" && target.id === state.user?.id && <label className="form-field wide"><span>Password saat ini *</span><PasswordInput required autoComplete="current-password" value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} /></label>}
                  <label className="form-field wide"><span>Password baru *</span><PasswordInput required minLength={12} maxLength={256} autoComplete="new-password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} /></label>
                </> : <>
                  <label className="form-field"><span>Nama</span><input maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
                  <label className="form-field"><span>Username *</span><input required minLength={3} maxLength={40} autoComplete="off" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></label>
                  <label className="form-field wide"><span>Email *</span><input type="email" required maxLength={254} autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
                  {(target === "new" || isAdmin) && <label className="form-field"><span>Peran *</span><select required aria-label="Peran" value={form.role} disabled={target !== "new" && target.id === state.user?.id} onChange={(e) => setForm({ ...form, role: e.target.value })}>{(assignableRoles.length ? assignableRoles : [{ id: "petugas", name: "Petugas" }]).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select></label>}
                  {target === "new" && <label className="form-field wide"><span>Password *</span><PasswordInput required minLength={12} maxLength={256} autoComplete="new-password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} /></label>}
                </>}
              </div>
              <p className="helper form-footnote">* wajib diisi</p>
            </div>
            <div className="modal-footer">
              <button type="button" className="secondary-button" disabled={busy} onClick={() => { setTarget(null); setModalError(""); }}>Batal</button>
              <button className="primary-button" disabled={busy}>{busy ? "Menyimpan..." : "Simpan"}</button>
            </div>
          </form>
        </div>
      )}
      </>}
    </section>
  );
}

const auditLabel: Record<string, string> = {
  user_create: "Membuat akun",
  user_update: "Mengubah akun",
  user_delete: "Menghapus akun",
  user_revoke_sessions: "Mengakhiri sesi",
  role_save: "Menyimpan peran",
};

function modeLabel(mode: string) {
  if (mode === "client_sim") return "Client Simulator";
  if (mode === "api_workspace") return "API Workspace";
  if (mode === "mock") return "Mock";
  return "Dev Site";
}

function AccountInsight({ insight, onRevoke, busy }: { insight: Record<string, unknown>; onRevoke?: () => void; busy: boolean }) {
  const summary = insight.summary && typeof insight.summary === "object" ? insight.summary as Record<string, number> : {};
  const services = Array.isArray(insight.services) ? insight.services as Array<{ name?: string; mode?: string; total?: number }> : [];
  const sessions = Array.isArray(insight.sessions) ? insight.sessions as Array<{ expiresAt?: string }> : [];
  const audit = Array.isArray(insight.audit) ? insight.audit as Array<{ created_at?: string; action?: string; actor_name?: string; actor_username?: string; detail?: { roleFrom?: string; roleTo?: string } }> : [];
  const counts = [
    ["Total", summary.total], ["Dev Site", summary.dev], ["Simulator", summary.simulator], ["Workspace", summary.workspace],
    ["PASSED", summary.passed], ["FAILED", summary.failed], ["COMPLETED", summary.completed], ["Error", summary.errors], ["Dibatalkan", summary.cancelled], ["Berjalan", summary.running],
  ];
  return <div className="account-insight">
    <section>
      <h3>Pengujian yang pernah dijalankan</h3>
      <div className="insight-counts">{counts.map(([label, value]) => <span key={String(label)}><small>{label}</small><strong>{value ?? 0}</strong></span>)}</div>
      {services.length > 0 ? <ul className="insight-services">{services.map(item => <li key={`${item.mode}-${item.name}`}>{item.name} <small>{modeLabel(String(item.mode ?? ""))} · {item.total}</small></li>)}</ul> : <p className="helper">Belum ada pengujian tercatat untuk akun ini.</p>}
    </section>
    <section>
      <div className="section-header"><div><h3>Sesi yang masih masuk</h3><p>{sessions.length ? `${sessions.length} sesi aktif` : "Tidak ada sesi aktif."}</p></div>{onRevoke && sessions.length > 0 && <button type="button" className="danger-button" disabled={busy} onClick={onRevoke}>{busy ? "Mengakhiri…" : "Akhiri sesi"}</button>}</div>
      {sessions.length > 0 && <ul className="insight-services">{sessions.map(item => <li key={item.expiresAt}>Berlaku sampai {item.expiresAt ? new Date(item.expiresAt).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) : "—"}</li>)}</ul>}
    </section>
    <section>
      <h3>Jejak perubahan akun</h3>
      {audit.length ? <ul className="insight-services">{audit.map(item => <li key={`${item.created_at}-${item.action}`}>{auditLabel[item.action ?? ""] ?? item.action} <small>{item.actor_name} (@{item.actor_username}) · {item.created_at ? new Date(item.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) : ""}{item.detail?.roleFrom && item.detail.roleFrom !== item.detail.roleTo ? ` · peran ${item.detail.roleFrom} menjadi ${item.detail.roleTo}` : ""}</small></li>)}</ul> : <p className="helper">Belum ada jejak perubahan untuk akun ini.</p>}
    </section>
  </div>;
}
