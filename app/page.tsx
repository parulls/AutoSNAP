"use client";

import { useEffect, useRef, useState } from "react";
import { api, fetchState } from "./api-client";
import type { WorkspaceFocus } from "./workspace-focus";
import AuthScreen from "./auth-screen";
import MasterData from "./master-data";
import Testing from "./testing-panel";
import ClientSimulatorPanel from "./client-simulator-panel";
import UserManagement from "./user-management";
import ApiWorkspacePanel from "./api-workspace";
import type { State } from "./model";
import UiIcon from "./ui-icon";
import Dashboard from "./dashboard";
import { can } from "./privileges";
import ModalBackButton from "./modal-back";

type Page="Dashboard"|"Dev Site Client"|"Client Simulator"|"Master Data"|"User Management"|"API Workspace";
const empty:State={records:[],runs:[],scenarios:[],operators:[]};
const pages:{label:Page;icon:"dashboard"|"testing"|"simulator"|"data"|"users"|"workspace"}[]=[{label:"Dashboard",icon:"dashboard"},{label:"Dev Site Client",icon:"testing"},{label:"Client Simulator",icon:"simulator"},{label:"API Workspace",icon:"workspace"},{label:"Master Data",icon:"data"},{label:"User Management",icon:"users"}];
export default function Home(){
  const [state,setState]=useState<State>(empty),[loading,setLoading]=useState(true),[page,setPage]=useState<Page>("Dashboard");
  const [error,setError]=useState(""),[notice,setNotice]=useState(""),[sidebarOpen,setSidebarOpen]=useState(true),[profileOpen,setProfileOpen]=useState(false),[masterFocus,setMasterFocus]=useState<{kind:"sim_provider";providerId?:string;token:number}|null>(null);
  const [logoutOpen,setLogoutOpen]=useState(false),[loggingOut,setLoggingOut]=useState(false),[bootError,setBootError]=useState(""),[bootAttempt,setBootAttempt]=useState(0);
  const [focus,setFocus]=useState<WorkspaceFocus|null>(null);
  const profile = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!profileOpen) return;
    const dismiss = (event: PointerEvent | FocusEvent) => {
      if (event.target instanceof Node && !profile.current?.contains(event.target)) setProfileOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [profileOpen]);
  async function reload(){setState(await fetchState());}
  useEffect(()=>{
    const controller=new AbortController();
    const timer=window.setTimeout(()=>controller.abort(),20_000);
    let cancelled=false;
    fetchState(controller.signal).then(next=>{if(!cancelled){setState(next);setBootError("");}}).catch(e=>{
      if(cancelled)return;
      const name=(e as Error).name;
      setBootError(name==="AbortError"?"Server belum menjawab dalam 20 detik. Periksa apakah AutoSNAP sedang berjalan, lalu coba lagi.":(e as Error).message);
    }).finally(()=>{window.clearTimeout(timer);if(!cancelled)setLoading(false);});
    return()=>{cancelled=true;controller.abort();window.clearTimeout(timer);};
  },[bootAttempt]);
  async function confirmLogout(){
    if(loggingOut)return;
    setLoggingOut(true);
    try{
      await api("logout");
      setLogoutOpen(false);
      setProfileOpen(false);
      setState(empty);
      await reload();
      setNotice("");
      setError("");
    }catch(e){
      setError((e as Error).message);
    }finally{
      setLoggingOut(false);
    }
  }
  if(loading)return <div className="auth-screen"><span className="loading-spinner" role="status" aria-label="Memuat AutoSNAP"/></div>;
  if(!state.user&&bootError)return <div className="auth-screen"><div className="card boot-card"><h1>AutoSNAP belum dapat dimuat</h1><p>{bootError}</p><button type="button" className="primary-button" onClick={()=>{setBootError("");setLoading(true);setBootAttempt(value=>value+1);}}>Coba lagi</button></div></div>;
  if(!state.user)return <>{error&&<div className="form-error" role="alert">{error}</div>}<AuthScreen key={state.setupRequired?"setup":"login"} state={state} api={api} reload={reload}/></>;
  const moduleOf:Record<Page,"dashboard"|"dev_site"|"client_simulator"|"master_data"|"user_management"|"api_workspace">={Dashboard:"dashboard","Dev Site Client":"dev_site","Client Simulator":"client_simulator","Master Data":"master_data","User Management":"user_management","API Workspace":"api_workspace"};
  const allowedPages=pages.filter(entry=>can(state.user,moduleOf[entry.label]));
  const visiblePage=allowedPages.some(entry=>entry.label===page)?page:allowedPages[0]?.label;
  const common={state,api,reload,setError,setNotice};
  return <div className={`app-shell${sidebarOpen?"":" sidebar-collapsed"}`}>
    <aside className="sidebar" aria-label="Sidebar">
      <div className="sidebar-header"><span className="workspace-label"><span className="brand-mark" aria-hidden="true"/>AutoSNAP</span><button className="sidebar-toggle" aria-label={sidebarOpen?"Tutup sidebar":"Buka sidebar"} aria-expanded={sidebarOpen} title={sidebarOpen?"Tutup sidebar":"Buka sidebar"} onClick={()=>setSidebarOpen(value=>!value)}><UiIcon name="menu"/></button></div>
      <nav aria-label="Navigasi utama">{allowedPages.map(entry=><button key={entry.label} title={entry.label} aria-label={entry.label} aria-current={entry.label===visiblePage?"page":undefined} className={entry.label===visiblePage?"active":""} onClick={()=>{setFocus(null);setPage(entry.label);setError("");setNotice("");}}><UiIcon name={entry.icon}/><span className="nav-label">{entry.label}</span></button>)}</nav>
    </aside>
    <main className="main-content">
      <header className="topbar"><div className="topbar-title"><div><div className="breadcrumb">Workspace <span>/</span> {visiblePage??"Tidak ada akses"}</div><h1>{visiblePage??"Tidak ada akses menu"}</h1></div></div><div className="profile-menu" ref={profile} onKeyDown={event => {
        if (event.key === "Escape" && profileOpen) {
          setProfileOpen(false);
          profile.current?.querySelector("button")?.focus();
        }
      }}><button className="profile-trigger" aria-label={`Menu akun ${state.user.username}`} aria-expanded={profileOpen} onClick={()=>setProfileOpen(value=>!value)}><span className="avatar">{state.user.username.slice(0,2).toUpperCase()}</span><span><strong>{state.user.username}</strong><small>{state.user.roleName||(state.user.role==="admin"?"Admin":state.user.role==="petugas"?"Petugas":state.user.role)}</small></span></button>{profileOpen&&<div className="profile-dropdown">{allowedPages.some(entry=>entry.label==="User Management")&&<button onClick={()=>{setPage("User Management");setProfileOpen(false);}}>Ubah password</button>}<button className="danger-action" onClick={()=>{setProfileOpen(false);setLogoutOpen(true);}}><UiIcon name="logout"/>Keluar</button></div>}</div></header>
      {error&&<div className="form-error" role="alert">{error}<button aria-label="Tutup pesan kesalahan" onClick={()=>setError("")}>×</button></div>}
      {notice&&<div className="form-notice" role="status">{notice}<button aria-label="Tutup pemberitahuan" onClick={()=>setNotice("")}>×</button></div>}
      {visiblePage==="Dashboard"&&<Dashboard state={state} api={api} reload={reload} openModule={next=>{setFocus(next);setPage(next.page);setError("");setNotice("");}}/>}
      {visiblePage==="Master Data"&&<MasterData key={masterFocus?.token??"master"} {...common} initialKind={masterFocus?.kind??"snap_user"} initialProviderId={masterFocus?.providerId??""}/>}
      {visiblePage==="Dev Site Client"&&<Testing {...common} variant="dev_site" focus={focus}/>}
      {visiblePage==="Client Simulator"&&<ClientSimulatorPanel {...common} focus={focus} onOpenMasterData={can(state.user,"master_data")?(providerId)=>{setMasterFocus({kind:"sim_provider",providerId,token:Date.now()});setPage("Master Data");}:undefined}/>}
      {visiblePage==="User Management"&&<UserManagement {...common}/>}
      {visiblePage==="API Workspace"&&<ApiWorkspacePanel {...common} focus={focus}/>}
    </main>
    {logoutOpen&&<div className="modal-backdrop confirm" onClick={event=>{if(event.target===event.currentTarget&&!loggingOut)setLogoutOpen(false);}}>
      <div className="card edit-modal modal-md" role="dialog" aria-modal="true" aria-labelledby="logout-title" onClick={event=>event.stopPropagation()}>
        <div className="modal-header">
          <ModalBackButton onClick={()=>setLogoutOpen(false)} disabled={loggingOut} />
          <div><h2 id="logout-title">Keluar dari AutoSNAP?</h2><p>Pengujian yang masih berjalan akan dihentikan.</p></div>
          <button type="button" className="close-button" aria-label="Tutup" title="Tutup" disabled={loggingOut} onClick={()=>setLogoutOpen(false)}><UiIcon name="close"/></button>
        </div>
        <div className="modal-body"><p>Sesi Anda akan diakhiri. Pengujian Dev Site, Client Simulator, dan API Workspace yang masih berjalan untuk akun ini dihentikan. Request yang sudah terkirim tidak dapat ditarik kembali.</p></div>
        <div className="modal-footer">
          <button type="button" className="secondary-button" disabled={loggingOut} onClick={()=>setLogoutOpen(false)}>Batal</button>
          <button type="button" className="danger-button" disabled={loggingOut} onClick={()=>void confirmLogout()}>{loggingOut?"Keluar…":"Keluar"}</button>
        </div>
      </div>
    </div>}
  </div>;
}
