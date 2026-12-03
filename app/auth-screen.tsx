"use client";

import Script from "next/script";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { Api, State } from "./model";
import Button from "./button";
import PasswordInput from "./password-input";

declare global {
  interface Window {
    grecaptcha?: {
      render?: (container: HTMLElement, options: Record<string, unknown>) => number;
      reset?: (widgetId?: number) => void;
    };
  }
}

function RecaptchaV2({siteKey,onChange,resetKey}:{siteKey:string;onChange:(token:string)=>void;resetKey:number}){
  const container=useRef<HTMLDivElement>(null),widgetId=useRef<number|undefined>(undefined);
  const [loadError,setLoadError]=useState("");
  const render=useCallback(()=>{
    if(widgetId.current!==undefined)return true;
    const api=window.grecaptcha;
    if(!container.current||typeof api?.render!=="function")return false;
    try{
      widgetId.current=api.render(container.current,{
        sitekey:siteKey,theme:"light",
        callback:(token:string)=>{setLoadError("");onChange(token);},
        "expired-callback":()=>{onChange("");setLoadError("Verifikasi kedaluwarsa. Centang kembali reCAPTCHA.");},
        "error-callback":()=>{onChange("");setLoadError("Google reCAPTCHA gagal memverifikasi. Periksa koneksi atau hubungi administrator jika ada pesan kunci/domain tidak valid.");}
      });
      setLoadError("");
    }catch{
      onChange("");setLoadError("reCAPTCHA tidak dapat ditampilkan. Hubungi administrator untuk memeriksa kunci v2 dan domain situs.");
    }
    return true;
  },[siteKey,onChange]);
  useEffect(()=>{
    let attempts=0,timer:ReturnType<typeof setTimeout>;
    const waitUntilReady=()=>{
      if(render())return;
      if(++attempts>=150){setLoadError("Google reCAPTCHA gagal dimuat. Periksa koneksi, VPN, atau pemblokir iklan.");return;}
      timer=setTimeout(waitUntilReady,100);
    };
    waitUntilReady();return()=>clearTimeout(timer);
  },[render]);
  useEffect(()=>{
    const reset=window.grecaptcha?.reset;
    if(widgetId.current!==undefined&&typeof reset==="function"){reset(widgetId.current);onChange("");}
  },[resetKey,onChange]);
  return <>
    <Script id="autosnap-recaptcha-v2" src="https://www.google.com/recaptcha/api.js?render=explicit&hl=id" strategy="afterInteractive" onReady={()=>{render();}} onError={()=>{onChange("");setLoadError("Skrip Google reCAPTCHA tidak dapat dimuat. Periksa koneksi, VPN, atau pemblokir iklan.");}}/>
    <div className="recaptcha-wrap" ref={container}/>
    {loadError&&<div className="captcha-config-error" role="alert">{loadError}</div>}
  </>;
}

export default function AuthScreen({state,api,reload}:{state:State;api:Api;reload:()=>Promise<void>}){
  type Mode="login"|"register";
  const [mode,setMode]=useState<Mode>("login"),[recaptchaToken,setRecaptchaToken]=useState("");
  const [resetKey,setResetKey]=useState(0),[form,setForm]=useState({username:"",email:"",password:"",setupToken:""});
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const signup=!!state.setupRequired||mode==="register",needsCaptcha=signup,configured=!!state.recaptchaConfigured&&!!state.recaptchaSiteKey;
  const captchaChange=useCallback((token:string)=>setRecaptchaToken(token),[]);
  function changeMode(next:Mode){setMode(next);setError("");setNotice("");setRecaptchaToken("");setResetKey(value=>value+1);setForm(old=>({...old,password:""}));}
  async function submit(event:FormEvent){
    event.preventDefault();setError("");setNotice("");setBusy(true);
    try{
      const result=await api(state.setupRequired?"setup":mode==="register"?"register":"login",{...form,recaptchaToken});
      if(mode==="register"&&!state.setupRequired){changeMode("login");setNotice(String(result.message));}else await reload();
      setForm(old=>({...old,password:""}));setRecaptchaToken("");
    }catch(e){setError((e as Error).message);if(needsCaptcha){setRecaptchaToken("");setResetKey(value=>value+1);}}
    finally{setBusy(false);}
  }
  const title=state.setupRequired?"Siapkan akun admin":mode==="register"?"Buat akun":"Selamat datang";
  const description=state.setupRequired?"Daftarkan administrator pertama.":mode==="register"?"Daftar untuk mulai menggunakan AutoSNAP.":"Masuk untuk melanjutkan pengujian.";
  return <div className="auth-screen"><div className="auth-layout">
    <section className="auth-intro" aria-label="Tentang AutoSNAP">
      <div className="auth-story"><span className="intro-eyebrow">SNAP API AUTOMATION</span><h2>Uji API SNAP.<br/>Lebih terarah.</h2><p>Kelola pengujian dan history dalam satu workspace.</p></div>
    </section>
    <form className="card auth-card" onSubmit={submit} aria-busy={busy}>
    <div className="auth-form-heading"><span className="intro-eyebrow">WORKSPACE AUTOSNAP</span><h1>{title}</h1><p>{description}</p></div>
    {error&&<div className="form-error" role="alert">{error}</div>}{notice&&<div className="form-notice" role="status">{notice}</div>}
    <label>Username AutoSNAP *<input required autoComplete="username" maxLength={signup?40:120} value={form.username} onChange={e=>setForm({...form,username:e.target.value})}/></label>
    {signup&&<label>Email AutoSNAP *<input type="email" required autoComplete="email" maxLength={254} value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/></label>}
    <label>Password *<PasswordInput required minLength={signup?12:1} maxLength={256} autoComplete={signup?"new-password":"current-password"} value={form.password} onChange={e=>setForm({...form,password:e.target.value})}/></label>
    {signup&&<small className="helper">Password minimal 12 dan maksimal 256 karakter.</small>}
    <p className="helper form-footnote">* wajib diisi</p>
    {needsCaptcha&&<>
      <div className="captcha-field"><strong>Verifikasi keamanan</strong>
        {configured?<RecaptchaV2 key={mode} siteKey={state.recaptchaSiteKey!} onChange={captchaChange} resetKey={resetKey}/>:<div className="captcha-config-error" role="alert">Google reCAPTCHA belum dikonfigurasi oleh administrator server.</div>}
      </div></>}
    {state.setupRequired&&state.setupTokenRequired&&<label>Setup token *<PasswordInput required autoComplete="off" value={form.setupToken} onChange={e=>setForm({...form,setupToken:e.target.value})}/></label>}
    <Button type="submit" busy={busy} disabled={busy||(needsCaptcha&&(!configured||!recaptchaToken))}>{signup?"Daftar":"Masuk"}</Button>
    {!state.setupRequired&&<div className="auth-links">{mode==="login"?<Button variant="text" disabled={busy} onClick={()=>changeMode("register")}>Belum punya akun? Daftar</Button>:<Button variant="text" disabled={busy} onClick={()=>changeMode("login")}>Kembali ke halaman masuk</Button>}</div>}
  </form></div></div>;
}
