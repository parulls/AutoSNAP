"use client";

import Button from "./button";
import { FormEvent, useCallback, useEffect, useState } from "react";
import type { Api } from "./model";
import { privilegeOptions } from "./privileges";
import DataTable from "./data-table";
import IconButton from "./icon-button";
import PaginationBar, { PageSizeSelect } from "./pagination-bar";
import UiIcon from "./ui-icon";
import ModalBackButton from "./modal-back";

type Role = { id: string; name: string; description: string; system: boolean; privileges: string[]; serviceIds: string[]; allServices: boolean };
type ServiceOption = { id: string; name: string; method: string; active: boolean };

function RoleDetail({ role, services, onClose }: { role: Role; services: ServiceOption[]; onClose: () => void }) {
  const menus = role.privileges.map(key => privilegeOptions.find(item => item.key === key)?.label ?? key);
  const serviceLines = role.allServices
    ? [{ key: "all", label: "Semua service" }]
    : role.privileges.includes("api_workspace")
      ? (role.serviceIds.length
        ? role.serviceIds.map(id => {
          const item = services.find(service => service.id === id);
          return { key: id, label: item ? `${item.method} ${item.name}${item.active ? "" : " · Nonaktif"}` : "Service tidak tersedia" };
        })
        : [{ key: "none", label: "Tidak ada service" }])
      : [{ key: "unused", label: "Peran ini tidak memakai API Workspace" }];
  return <div className="modal-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="card edit-modal" role="dialog" aria-modal="true" aria-labelledby="role-detail-title" onClick={event => event.stopPropagation()}>
      <div className="modal-header">
        <ModalBackButton onClick={onClose} />
        <div><h2 id="role-detail-title">Detail peran</h2><p>{role.name}</p></div>
        <button type="button" className="close-button" aria-label="Tutup" onClick={onClose}><UiIcon name="close" /></button>
      </div>
      <div className="modal-body">
        <section className="detail-summary" aria-label="Informasi peran">
          <dl>
            <dt>Nama</dt><dd>{role.name}</dd>
            <dt>Jenis</dt><dd>{role.system ? "Sistem" : "Kustom"}</dd>
            <dt>Deskripsi</dt><dd>{role.description || "-"}</dd>
            <dt>Menu</dt><dd><div className="privilege-list">{menus.map(label => <span key={label}>{label}</span>)}</div></dd>
            <dt>Service API</dt><dd><div className="privilege-list">{serviceLines.map(item => <span key={item.key}>{item.label}</span>)}</div></dd>
          </dl>
        </section>
      </div>
      <div className="modal-footer"><button type="button" className="primary-button" onClick={onClose}>Tutup</button></div>
    </div>
  </div>;
}

export default function RoleManager({ api, isAdmin, setNotice }: { api: Api; isAdmin: boolean; setNotice: (message: string) => void }) {
  const [roles, setRoles] = useState<Role[]>([]);
  const [services, setServices] = useState<ServiceOption[]>([]);
  const [serviceSearch,setServiceSearch]=useState("");
  const [servicePage,setServicePage]=useState(1);
  const [serviceTotal,setServiceTotal]=useState(0);
  const [selectedServices,setSelectedServices]=useState<ServiceOption[]>([]);
  const [editing, setEditing] = useState<Role | "new" | null>(null);
  const [form, setForm] = useState({ name: "", description: "", privileges: ["dashboard"] as string[], serviceIds: [] as string[] });
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Role | null>(null);
  const [detail, setDetail] = useState<Role | null>(null);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("");
  const [menu, setMenu] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const load = useCallback(async () => {
    const roleData=await api("roleList");
    setRoles(Array.isArray(roleData.roles) ? roleData.roles as Role[] : []);
  }, [api]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      void load()
        .catch(cause => { if (active) setError((cause as Error).message); })
        .finally(() => { if (active) setLoading(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [load]);

  useEffect(()=>{
    if(!editing&&!detail)return;
    let active=true;
    const timer=window.setTimeout(()=>{
      const selectedIds=detail?.serviceIds ?? (editing&&editing!=="new"?editing.serviceIds:[]);
      void api("workspaceGrantState",{page:servicePage,pageSize:20,search:serviceSearch,selectedIds}).then(result=>{
        if(!active)return;
        setServices((result.services??[]) as ServiceOption[]);
        setSelectedServices((result.selectedServices??result.services??[]) as ServiceOption[]);
        setServiceTotal(Number(result.total??(result.services as ServiceOption[])?.length??0));
        if(result.page)setServicePage(Number(result.page));
      }).catch(cause=>{if(active)setError((cause as Error).message);});
    },150);
    return ()=>{active=false;window.clearTimeout(timer);};
  },[api,editing,detail,servicePage,serviceSearch]);

  async function refresh() {
    if (refreshing || busy) return;
    setRefreshing(true);
    setError("");
    try {
      await load();
      setNotice("Daftar peran diperbarui.");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  function open(role: Role | "new") {
    setServiceSearch("");
    setServicePage(1);
    setEditing(role);
    setError("");
    setForm(role === "new"
      ? { name: "", description: "", privileges: ["dashboard", "api_workspace"], serviceIds: [] }
      : { name: role.name, description: role.description, privileges: [...role.privileges], serviceIds: [...role.serviceIds] });
  }

  function togglePrivilege(key: string) {
    setForm(current => ({ ...current, privileges: current.privileges.includes(key) ? current.privileges.filter(item => item !== key) : [...current.privileges, key] }));
  }

  function toggleService(id: string) {
    setForm(current => {
      const serviceIds = current.serviceIds.includes(id) ? current.serviceIds.filter(item => item !== id) : [...current.serviceIds, id];
      const privileges = serviceIds.length && !current.privileges.includes("api_workspace") ? [...current.privileges, "api_workspace"] : current.privileges;
      return { ...current, serviceIds, privileges };
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form.name.trim()) { setError("Nama peran wajib diisi."); return; }
    if (!form.privileges.length) { setError("Pilih minimal satu menu."); return; }
    setBusy(true); setError("");
    try {
      await api("roleSave", { id: editing && editing !== "new" ? editing.id : undefined, ...form });
      setEditing(null);
      await load();
      setNotice("Peran disimpan. Menu dan service diterapkan ke pengguna peran ini.");
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  async function remove(role: Role) {
    setBusy(true); setError("");
    try {
      await api("roleDelete", { id: role.id });
      setPending(null);
      await load();
      setNotice("Peran dihapus.");
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  const atRoleLimit = roles.length >= 5;
  const locked = editing && editing !== "new" && editing.id === "admin";
  const filtered = roles.filter(role => {
    const text = `${role.name} ${role.description ?? ""}`.toLowerCase();
    if (search.trim() && !text.includes(search.trim().toLowerCase())) return false;
    if (kind === "system" && !role.system) return false;
    if (kind === "custom" && role.system) return false;
    if (menu && !role.privileges.includes(menu)) return false;
    return true;
  });
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const rows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return <>
    {error && !editing && <p className="form-error" role="alert">{error}</p>}
    {isAdmin && atRoleLimit && <p className="helper">Batas lima peran tercapai. Anda masih dapat mengedit peran yang ada.</p>}
    <DataTable
      columns={["PERAN", "MENU", "SERVICE", "AKSI"]}
      busy={loading || refreshing}
      hasRows={rows.length > 0}
      empty={search || kind || menu ? "Tidak ada peran yang cocok." : "Belum ada peran."}
      footer={<PaginationBar page={currentPage} pageSize={pageSize} total={filtered.length} busy={loading || refreshing} onPageChange={setPage} />}
      search={<div className="toolbar-row">
        <label className="form-field grow">
          <span>Cari</span>
          <input aria-label="Cari peran" value={search} autoComplete="off" onChange={event => { setPage(1); setSearch(event.target.value); }} placeholder="Nama atau deskripsi" />
        </label>
        <label className="form-field">
          <span>Jenis</span>
          <select aria-label="Filter jenis peran" value={kind} onChange={event => { setPage(1); setKind(event.target.value); }}>
            <option value="">Semua jenis</option>
            <option value="system">Sistem</option>
            <option value="custom">Kustom</option>
          </select>
        </label>
        <label className="form-field">
          <span>Menu</span>
          <select aria-label="Filter menu peran" value={menu} onChange={event => { setPage(1); setMenu(event.target.value); }}>
            <option value="">Semua menu</option>
            {privilegeOptions.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
        </label>
        <PageSizeSelect pageSize={pageSize} busy={loading || refreshing} onPageSizeChange={size => { setPage(1); setPageSize(size); }} />
        <div className="toolbar-actions">
          <IconButton action="refresh" disabled={refreshing || loading || busy} onClick={() => void refresh()} title={refreshing ? "Memuat..." : "Refresh"} aria-label={refreshing ? "Memuat" : "Refresh"} />
          {isAdmin && <IconButton action="add" tone="primary" disabled={busy || refreshing || loading || atRoleLimit} label="Tambah peran" title={atRoleLimit ? "Maksimal lima peran" : "Tambah peran"} aria-label="Tambah peran" onClick={() => open("new")} />}
        </div>
      </div>}
    >
      {rows.map(role => <tr key={role.id}>
        <td><strong>{role.name}</strong>{role.description && <span className="cell-caption">{role.description}</span>}</td>
        <td>{role.privileges.length}</td>
        <td>{role.allServices ? "Semua" : role.serviceIds.length}</td>
        <td><div className="inline-actions">
          <IconButton action="detail" disabled={busy} onClick={() => { setSelectedServices([]); setDetail(role); }} />
          {isAdmin && <IconButton action="edit" disabled={busy} onClick={() => open(role)} />}
          {isAdmin && !role.system && <IconButton action="delete" tone="danger" disabled={busy} onClick={() => setPending(role)} />}
        </div></td>
      </tr>)}
    </DataTable>

    {detail && <RoleDetail role={detail} services={selectedServices} onClose={() => setDetail(null)} />}

    {editing && <div className={`modal-backdrop${detail ? " nested" : ""}`}><form className="card edit-modal" onSubmit={save} role="dialog" aria-modal="true">
      <div className="modal-header"><ModalBackButton onClick={() => setEditing(null)} disabled={busy} /><div><h2>{editing === "new" ? "Tambah peran" : `Edit peran - ${editing.name}`}</h2></div><button type="button" className="close-button" aria-label="Tutup" disabled={busy} onClick={() => setEditing(null)}><UiIcon name="close" /></button></div>
      <div className="modal-body">
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="form-grid">
          <label className="form-field"><span>Nama *</span><input required maxLength={40} value={form.name} disabled={!!locked} onChange={event => setForm({ ...form, name: event.target.value })} /></label>
          <label className="form-field wide"><span>Deskripsi</span><input maxLength={200} value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} /></label>
        </div>
        <fieldset className="privilege-field"><legend>Menu</legend><div className="privilege-options">
          {privilegeOptions.map(item => <label key={item.key}><input type="checkbox" checked={form.privileges.includes(item.key)} disabled={!!locked || (item.key === "api_workspace" && form.serviceIds.length > 0)} onChange={() => togglePrivilege(item.key)} /><span>{item.label}</span></label>)}
        </div></fieldset>
        <fieldset className="privilege-field"><legend>Service API</legend>
          {locked ? <p className="helper">Admin dapat menguji seluruh service.</p> : <><label className="form-field"><span>Cari service untuk peran</span><input type="search" value={serviceSearch} onChange={event=>{setServiceSearch(event.target.value);setServicePage(1);}} /></label>
          <small>{form.serviceIds.length} service dipilih</small><div className="privilege-options service-access-options">
            {services.map(item => <label key={item.id}><input type="checkbox" checked={form.serviceIds.includes(item.id)} onChange={() => toggleService(item.id)} /><span>{item.method} {item.name}{item.active ? "" : " · Nonaktif"}</span></label>)}
            {!services.length && <span>Service tidak ditemukan.</span>}
          </div><PaginationBar page={servicePage} pageSize={20} total={serviceTotal} onPageChange={setServicePage}/></>}
        </fieldset>
        <p className="helper form-footnote">* wajib diisi</p>
      </div>
      <div className="modal-footer"><button type="button" className="secondary-button" disabled={busy} onClick={() => setEditing(null)}>Batal</button><Button type="submit" busy={busy}>Simpan</Button></div>
    </form></div>}

    {pending && <div className="modal-backdrop confirm"><div className="card edit-modal modal-md" role="dialog" aria-modal="true"><div className="modal-header"><ModalBackButton onClick={() => setPending(null)} /><div><h2>Konfirmasi Hapus</h2><p>{pending.name}</p></div><button type="button" className="close-button" aria-label="Tutup" onClick={() => setPending(null)}><UiIcon name="close" /></button></div><div className="modal-body"><p>Hapus peran {pending.name}?</p></div><div className="modal-footer"><button type="button" className="secondary-button" onClick={() => setPending(null)}>Batal</button><button type="button" className="danger-button" disabled={busy} onClick={() => void remove(pending)}>Konfirmasi</button></div></div></div>}
  </>;
}
