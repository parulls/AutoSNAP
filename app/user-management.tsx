"use client";

import { FormEvent, useEffect, useState } from "react";
import type { Api, Operator, State } from "./model";
import PasswordInput from "./password-input";
import { can, normalizePrivileges, privilegeOptions } from "./privileges";
import UiIcon from "./ui-icon";
import IconButton from "./icon-button";
import DataTable from "./data-table";
import PaginationBar, { PageSizeSelect } from "./pagination-bar";

export default function UserManagement({ state, api, reload, setError, setNotice }: { state: State; api: Api; reload: () => Promise<void>; setError: (s: string) => void; setNotice: (s: string) => void }) {
  const [target, setTarget] = useState<Operator | "new" | null>(null);
  const [detail, setDetail] = useState<Operator | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Operator | null>(null);
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const [form, setForm] = useState({ username: "", email: "", password: "", currentPassword: "", role: "petugas", privileges: ["dashboard", "dev_site", "client_simulator"] as string[] });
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
  const [serviceOptions, setServiceOptions] = useState<{ id: string; name: string; method: string; category: string; active: boolean }[]>([]);
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [serviceAccessReady, setServiceAccessReady] = useState(false);

  const canManageUsers = can(state.user, "user_management");
  const canCreate = canManageUsers, canUpdate = canManageUsers, canDelete = canManageUsers;
  const isAdmin = state.user?.role === "admin";
  const held = normalizePrivileges(state.user?.privileges, state.user?.role);
  const assignable = isAdmin ? privilegeOptions : privilegeOptions.filter((item) => held.includes(item.key));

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

  function open(user: Operator | "new") {
    setTarget(user); setDetail(null); setModalError(""); setError("");
    const role = user === "new" || user.role !== "admin" ? "petugas" : "admin";
    setForm({
      username: user === "new" ? "" : user.username,
      email: user === "new" ? "" : user.email ?? "",
      password: "",
      currentPassword: "",
      role,
      privileges: user === "new" ? ["dashboard", "dev_site", "client_simulator"] : normalizePrivileges(user.privileges, role),
    });
    setServiceIds([]);
    setServiceAccessReady(false);
    if (!canManageUsers) return;
    void api("workspaceGrantState", { userId: user === "new" ? undefined : user.id }).then((data) => {
      setServiceOptions(Array.isArray(data.services) ? data.services as { id: string; name: string; method: string; category: string; active: boolean }[] : []);
      setServiceIds(Array.isArray(data.grantedIds) ? data.grantedIds as string[] : []);
      setServiceAccessReady(true);
    }).catch((error) => setModalError((error as Error).message));
  }

  function toggleService(id: string) {
    setServiceIds((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      setForm((account) => account.privileges.includes("api_workspace")
        ? account
        : { ...account, privileges: [...account.privileges, "api_workspace"] });
      return [...current, id];
    });
  }

  function togglePrivilege(key: string) {
    setForm((current) => ({
      ...current,
      privileges: current.privileges.includes(key) ? current.privileges.filter((item) => item !== key) : [...current.privileges, key],
    }));
  }

  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setModalError(""); setError("");
    try {
      await api(target === "new" ? "userCreate" : "userUpdate", { ...form, ...(serviceAccessReady ? { serviceIds } : {}), id: target && target !== "new" ? target.id : undefined });
      setTarget(null);
      setNotice(target === "new" ? (form.role === "admin" ? "Akun admin dibuat." : "Akun petugas dibuat.") : "Akun berhasil diperbarui.");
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

  const showPrivilegeEditor = canUpdate && form.role !== "admin" && (target === "new" || (target && target.id !== state.user?.id) || isAdmin);
  const showServiceAccess = canUpdate && !!target && (target === "new" || target.id !== state.user?.id || isAdmin);

  return (
    <section className="card master-card">
      <div className="section-header master-toolbar">
        <div>
          <h2>User AutoSNAP</h2>
          <p>Kelola akun AutoSNAP dengan pencarian, filter, dan pagination server-side.</p>
        </div>
        <IconButton action="refresh" disabled={refreshing || listBusy || busy} onClick={() => void refreshPage()} title={refreshing ? "Memuat..." : "Refresh"} aria-label={refreshing ? "Memuat" : "Refresh"} />
      </div>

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
                <option value="admin">Admin</option>
                <option value="petugas">Petugas</option>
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
            {canCreate && <IconButton action="add" tone="primary" disabled={busy || refreshing} onClick={() => open("new")} label="Tambah Akun" title="Tambah Akun" aria-label="Tambah Akun" />}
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
            <td>{user.role === "admin" ? "Admin" : "Petugas"}</td>
            <td><span className={`status-badge ${user.active ? "passed" : "skipped"}`}>{user.active ? "Aktif" : "Menunggu aktivasi / nonaktif"}</span></td>
            <td>
              <div className="inline-actions">
                <IconButton action="detail" disabled={busy} onClick={() => setDetail(user)} />
                {(canUpdate || user.id === state.user?.id) && <IconButton action="edit" disabled={busy} onClick={() => open(user)} label="Kelola" title="Kelola" />}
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
              <div><h2 id="user-detail-title">Detail Akun</h2><p>{detail.username}</p></div>
              <button type="button" className="close-button" aria-label="Tutup" title="Tutup" onClick={() => setDetail(null)}><UiIcon name="close" /></button>
            </div>
            <div className="modal-body">
              <section className="detail-summary" aria-label="Informasi akun">
                <dl>
                  <dt>Username</dt><dd>{detail.username}</dd>
                  <dt>Email</dt><dd>{detail.email || "—"}</dd>
                  <dt>Peran</dt><dd>{detail.role === "admin" ? "Admin" : "Petugas"}</dd>
                  <dt>Status</dt><dd><span className={`status-badge ${detail.active ? "passed" : "skipped"}`}>{detail.active ? "Aktif" : "Menunggu aktivasi / nonaktif"}</span></dd>
                  <dt>Privilege</dt><dd><div className="privilege-list">{normalizePrivileges(detail.privileges, detail.role).map((key) => <span key={key}>{privilegeOptions.find((item) => item.key === key)?.label ?? key}</span>)}</div></dd>
                </dl>
              </section>
            </div>
            <div className="modal-footer">
              {(canUpdate || detail.id === state.user?.id) && <button type="button" className="secondary-button" onClick={() => open(detail)}>Kelola</button>}
              <button type="button" className="primary-button" onClick={() => setDetail(null)}>Tutup</button>
            </div>
          </div>
        </div>
      )}

      {pendingDelete && (
        <div className={`modal-backdrop ${target || detail ? "confirm" : "nested"}`} onClick={(event) => { if (event.target === event.currentTarget && !busy) setPendingDelete(null); }}>
          <div className="card edit-modal modal-md" role="dialog" aria-modal="true" aria-labelledby="delete-user-title" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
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
              <div><h2>{target === "new" ? "Tambah Akun" : `Kelola Akun — ${target.username}`}</h2></div>
              <button type="button" className="close-button" aria-label="Tutup" title="Tutup" disabled={busy} onClick={() => { setTarget(null); setModalError(""); }}><UiIcon name="close" /></button>
            </div>
            <div className="modal-body">
              {modalError && <div className="form-error" role="alert">{modalError}</div>}
              <div className="form-grid">
                {target === "new" && (
                  <>
                    <label className="form-field"><span>Username AutoSNAP *</span><input required minLength={3} maxLength={40} autoComplete="off" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></label>
                    {isAdmin && (
                      <label className="form-field">
                        <span>Peran</span>
                        <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                          <option value="petugas">Petugas</option>
                          <option value="admin">Admin</option>
                        </select>
                      </label>
                    )}
                  </>
                )}
                <label className="form-field wide"><span>Email AutoSNAP *</span><input type="email" required maxLength={254} autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
                {showPrivilegeEditor && (
                  <fieldset className="privilege-field wide">
                    <legend>Privilege</legend>
                    <div className="privilege-options">
                      {assignable.map((item) => (
                        <label key={item.key}>
                          <input type="checkbox" checked={form.privileges.includes(item.key)} disabled={item.key === "api_workspace" && serviceIds.length > 0} onChange={() => togglePrivilege(item.key)} />
                          <span>{item.label}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
                {showServiceAccess && (
                  <fieldset className="privilege-field wide">
                    <legend>API Service Access</legend>
                    <div className="privilege-options service-access-options">
                      {serviceOptions.map((item) => (
                        <label key={item.id}>
                          <input type="checkbox" checked={serviceIds.includes(item.id)} onChange={() => toggleService(item.id)} />
                          <span>{item.method} {item.name}{item.active ? "" : " · Nonaktif"}</span>
                        </label>
                      ))}
                      {!serviceOptions.length && <span>Belum ada service.</span>}
                    </div>
                    {!!serviceIds.length && <p className="helper compact">Privilege API Workspace aktif otomatis selama service ditetapkan.</p>}
                  </fieldset>
                )}
                {target !== "new" && target.id === state.user?.id && (
                  <label className="form-field wide"><span>Password saat ini *</span><PasswordInput required autoComplete="current-password" value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} /></label>
                )}
                <label className="form-field wide">
                  <span>{target === "new" ? "Password *" : "Password baru"}</span>
                  <PasswordInput required={target === "new"} {...(form.password || target === "new" ? { minLength: 12 } : {})} maxLength={256} autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
                </label>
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
    </section>
  );
}
