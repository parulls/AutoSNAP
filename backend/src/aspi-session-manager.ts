import { Injectable, Optional } from "@nestjs/common";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseService, type RecordRow } from "./database.service";
import { randomUUID } from "node:crypto";
import { decrypt, sha256 } from "./security";
import { AspiAutomationError } from "./aspi-types";

const value=(row:RecordRow,key:string)=>String(row.data[key]??"");
/** Desktop viewport for ASPI html2pdf capture. Override with AUTOSNAP_PDF_VIEWPORT_WIDTH/HEIGHT/SCALE. */
export function aspiPdfViewport(){
  const width=Math.max(800,Number(process.env.AUTOSNAP_PDF_VIEWPORT_WIDTH??1920)||1920);
  const height=Math.max(600,Number(process.env.AUTOSNAP_PDF_VIEWPORT_HEIGHT??1080)||1080);
  const deviceScaleFactor=Math.min(2,Math.max(1,Number(process.env.AUTOSNAP_PDF_DEVICE_SCALE??1)||1));
  return {width,height,deviceScaleFactor};
}
/** One portal login per SNAP user. The host is ignored so two environments cannot open two sessions for the same account. */
export function aspiAccountLease(user:{data?:Record<string,unknown>},_environment?:string){
  void _environment;
  const data=user.data??{};
  const identity=String(data.email??data.username??"").trim().toLowerCase();
  return sha256(`snap-user:${identity}`).slice(0,24);
}
export function pdfAccountLease(user:{data?:Record<string,unknown>},environment?:string){
  return aspiAccountLease(user,environment);
}
@Injectable()
export class AspiSessionManager{
  private leases=new Set<string>();
  constructor(@Optional() private readonly db?:DatabaseService){}
  async getAuthenticatedContext(user:RecordRow,environment:string,validate:(page:Page)=>Promise<boolean>,signal?:AbortSignal,options?:{leaseHeld?:boolean}){
    signal?.throwIfAborted();
    const lease=aspiAccountLease(user,environment);
    // Evidence retry already holds this account row. Re-inserting it would fail
    // against our own lock and report a false "sedang digunakan" error.
    const leaseHeld=options?.leaseHeld===true;
    if(this.leases.has(lease))throw new AspiAutomationError("ASPI_SESSION_BUSY","Sesi ASPI untuk akun dan environment ini sedang digunakan pengujian lain.");
    this.leases.add(lease);let context:BrowserContext|undefined;
    const owner=randomUUID();
    const abort=()=>{void context?.close().catch(()=>undefined);};
    signal?.addEventListener("abort",abort,{once:true});
    const release=async()=>{
      signal?.removeEventListener("abort",abort);
      try{await context?.close().catch(()=>undefined);}
      finally{
        this.leases.delete(lease);
        if(!leaseHeld)await this.db?.query("DELETE FROM autosnap_automation_leases WHERE key=$1 AND owner=$2",[lease,owner]);
      }
    };
    try{
      const now=new Date(),leaseDuration=process.env.VERCEL?330000:6*60_000;
      if(this.db&&!leaseHeld){
        // A crashed process must not keep the account locked until expires_at.
        // Heartbeat older than three minutes can be taken over.
        const stale=new Date(now.getTime()-180000).toISOString();
        const acquired=await this.db.one("INSERT INTO autosnap_automation_leases (key,owner,expires_at,heartbeat_at) VALUES ($1,$2,$3,$4) ON CONFLICT (key) DO UPDATE SET owner=EXCLUDED.owner,expires_at=EXCLUDED.expires_at,heartbeat_at=EXCLUDED.heartbeat_at WHERE autosnap_automation_leases.expires_at<$5 OR COALESCE(autosnap_automation_leases.heartbeat_at,autosnap_automation_leases.expires_at)<$6 RETURNING owner",[lease,owner,new Date(now.getTime()+leaseDuration).toISOString(),now.toISOString(),now.toISOString(),stale]);
        if(!acquired)throw new AspiAutomationError("ASPI_SESSION_BUSY","Akun ASPI sedang digunakan pengujian lain. Tunggu hingga selesai.");
      }
      context=await this.openContext(lease);signal?.throwIfAborted();const page=context.pages()[0]??await context.newPage();

      const sessionValid = await validate(page);

      if (!sessionValid) {
        let validAfterLogin = false;
        let lastError: unknown;
        for (let attempt = 0; attempt < 3 && !validAfterLogin; attempt++) {
          signal?.throwIfAborted();
          try {
            await this.loginIfRequired(page, user);
            validAfterLogin = await validate(page);
            if (!validAfterLogin) {
              await new Promise<void>(resolve => setTimeout(resolve, 1500));
              validAfterLogin = await validate(page);
            }
          } catch (error) {
            lastError = error;
            if (signal?.aborted) throw error;
            if (error instanceof AspiAutomationError && error.outcome === "AUTH_INTERACTION_REQUIRED") throw error;
            await new Promise<void>(resolve => setTimeout(resolve, 1000));
          }
        }
        if (!validAfterLogin) {
          if (lastError instanceof AspiAutomationError) throw lastError;
          throw new AspiAutomationError(
            "AUTH_SESSION_EXPIRED",
            "Login ASPI selesai, tetapi halaman tujuan belum dapat diakses."
          );
        }
      }
      signal?.throwIfAborted();
      const beat=()=>leaseHeld
        ?this.db?.query("UPDATE autosnap_automation_leases SET heartbeat_at=$1,expires_at=$2 WHERE key=$3",[new Date().toISOString(),new Date(Date.now()+leaseDuration).toISOString(),lease])
        :this.db?.query("UPDATE autosnap_automation_leases SET heartbeat_at=$1,expires_at=$2 WHERE key=$3 AND owner=$4",[new Date().toISOString(),new Date(Date.now()+leaseDuration).toISOString(),lease,owner]);
      return {context,page,release,beat};
    }catch(error){await release().catch(()=>undefined);throw error;}
  }
  async validateSession(page:Page,validate:(page:Page)=>Promise<boolean>){return validate(page);}
  async invalidateSession(context:BrowserContext){await context.clearCookies();}
  private async openContext(lease:string){
    if(process.env.VERCEL){
      const {default:serverlessChromium}=await import("@sparticuz/chromium");
      const profile=join(tmpdir(),"autosnap-browser",lease);mkdirSync(profile,{recursive:true,mode:0o700});
      // Viewport/scale affect ASPI html2pdf layout (html2canvas). Prefer desktop defaults closer to a maximized Firefox window.
      const {width,height,deviceScaleFactor}=aspiPdfViewport();
      return chromium.launchPersistentContext(profile,{executablePath:await serverlessChromium.executablePath(),headless:true,acceptDownloads:true,viewport:{width,height},deviceScaleFactor,args:serverlessChromium.args});
    }
    const configured=process.env.AUTOSNAP_CHROME_PATH?.trim(),candidates=[configured,"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe","C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"].filter(Boolean) as string[],executablePath=candidates.find(existsSync);
    if(!executablePath)throw new AspiAutomationError("AUTOMATION_ERROR","Google Chrome tidak ditemukan. Isi AUTOSNAP_CHROME_PATH.");
    const root=process.env.AUTOSNAP_PORTAL_PROFILE_DIR?.trim()||join(process.cwd(),".autosnap-browser-profile"),profile=join(root,lease);mkdirSync(profile,{recursive:true,mode:0o700});
    const {width,height,deviceScaleFactor}=aspiPdfViewport();
    return chromium.launchPersistentContext(profile,{executablePath,headless:true,acceptDownloads:true,viewport:{width,height},deviceScaleFactor,args:["--disable-blink-features=AutomationControlled"]});
  }
  async loginIfRequired(page:Page,user:RecordRow){
    const signIn=page.getByRole("link",{name:/sign in|login|masuk/i}).or(page.getByRole("button",{name:/sign in|login|masuk/i})).first();
    if(await signIn.count()&&await signIn.isVisible()){const href=await signIn.getAttribute("href");if(href)await page.goto(new URL(href,page.url()).toString(),{waitUntil:"domcontentloaded",timeout:60000});else await signIn.click();}
    const email=value(user,"email")||value(user,"username"),password=value(user,"password")?decrypt(value(user,"password")):"",emailInput=page.locator('input[type="email"],input[name*="email" i],input[name*="username" i]').first(),passwordInput=page.locator('input[type="password"]').first();
    const authTimeout=Math.max(100,Number(process.env.AUTOSNAP_PORTAL_AUTH_TIMEOUT_MS??30000));
    await emailInput.or(passwordInput).waitFor({state:"visible",timeout:authTimeout}).catch(()=>undefined);
    if(!await emailInput.count()||!await passwordInput.count())throw new AspiAutomationError("AUTH_SESSION_EXPIRED","Sesi ASPI tidak valid dan form login resmi tidak ditemukan.");
    await emailInput.fill(email);await passwordInput.fill(password);
    const interactive=page.locator('iframe[src*="recaptcha" i],.g-recaptcha,input[name*="captcha" i],input[name*="otp" i]').first();
    if(await interactive.count()&&await interactive.isVisible().catch(()=>false))throw new AspiAutomationError("AUTH_INTERACTION_REQUIRED","Login ASPI memerlukan CAPTCHA, OTP, MFA, atau verifikasi interaktif. Siapkan sesi secara sah sebelum menjalankan headless.");
    const submit=page.locator('form button[type="submit"],form input[type="submit"]').first();if(!await submit.count())throw new AspiAutomationError("AUTH_SESSION_EXPIRED","Tombol submit login ASPI tidak ditemukan.");
    await Promise.all([page.waitForNavigation({waitUntil:"domcontentloaded",timeout:60000}),submit.click()]).catch(()=>undefined);
    await page.waitForURL(url=>!String(url).includes("/sign-in"),{timeout:8000}).catch(()=>undefined);
    if(page.url().includes("/sign-in"))throw new AspiAutomationError("AUTH_SESSION_EXPIRED","Login ASPI ditolak. Periksa kredensial dan aktivasi akun.");
  }

  /** Safe-stage renew only (open session / activity / PDF). Never re-Execute a target API. */
  async renewSessionIfExpired(page:Page,user:RecordRow,opts:{maxAttempts?:number;logger?:{log:(message:string)=>void}}= {}){
    const maxAttempts=Math.min(3,Math.max(1,opts.maxAttempts??2));
    let lastError:unknown;
    for(let attempt=1;attempt<=maxAttempts;attempt++){
      try{
        const onSignIn=page.url().includes("/sign-in")||!!(await page.locator('input[type="password"]').count());
        if(!onSignIn){
          const signIn=page.getByRole("link",{name:/sign in|login|masuk/i}).or(page.getByRole("button",{name:/sign in|login|masuk/i})).first();
          if(!(await signIn.count())||!(await signIn.isVisible().catch(()=>false))){
            await page.goto("https://apidevportal.aspi-indonesia.or.id/",{waitUntil:"domcontentloaded",timeout:60000}).catch(()=>undefined);
          }
        }
        await this.loginIfRequired(page,user);
        opts.logger?.log("ASPI session renewed");
        return true;
      }catch(error){
        lastError=error;
      }
    }
    if(lastError instanceof AspiAutomationError)throw lastError;
    throw new AspiAutomationError("AUTH_SESSION_EXPIRED","Sesi ASPI tidak dapat diperbarui untuk tahap bukti.");
  }

  isAuthExpiredError(error:unknown){
    const message=error instanceof Error?error.message:String(error??"");
    const outcome=error instanceof AspiAutomationError?error.outcome:"";
    return /ASPI_AUTH_EXPIRED|AUTH_SESSION_EXPIRED|sign-in|login|sesi/i.test(`${outcome} ${message}`);
  }
}
