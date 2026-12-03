"use client";



import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Api, HistoryFilters, Item, Run, State } from "./model";
import OptionalFields from "./optional-fields";
import DynamicRequestFields from "./dynamic-request-fields";
import EvaluationNotice from "./evaluation-notice";
import UiIcon from "./ui-icon";
import PdfPreview from "./pdf-preview";
import HistoryFilter from "./history-filter";
import {rangeForPeriod} from "./history-period";
import {operatorLabel,useHistory} from "./use-history";
import TestingProgress, {type TestProgress} from "./testing-progress";
import {ApiError} from "./api-client";
import {can} from "./privileges";
import {linkDevSite,sentHeaderField,fieldOf} from "./dev-site-link";
import { evidencePdfFilenameForRun, evidenceZipFilename } from "./evidence-filename";
import ModalBackButton from "./modal-back";
import Button from "./button";
import IconButton from "./icon-button";
import { EvidenceChoice, HistoryPager, HistoryToolbar, ResultSummary, object, pdfCountsOf, reprocessOf } from "./testing-shared";
import { useFocusedRun, useHistoryFocus, type WorkspaceFocus } from "./workspace-focus";

const value=(row:Item|undefined,key:string)=>String(row?.data[key]??"");
type Props={state:State;api:Api;reload:()=>Promise<void>;setError:(s:string)=>void;setNotice:(s:string)=>void;variant?:"dev_site"|"simulator";focus?:WorkspaceFocus|null};
type TestingError={stage:string;summary:string;technical:string;outcome:string;httpStatus:string;suggestion:string};
// RPC parameter keys keep path, query and header inputs independent.
function parameterKey(location:string,name:string){
  return location+":"+(location==="header"?name.toLowerCase():name);
}
const progressStages=[{key:"preparing",label:"Menyiapkan pengujian"},{key:"signature_auth",label:"Memeriksa tanda tangan autentikasi"},{key:"access_token",label:"Mengambil akses token"},{key:"signature_service",label:"Menyiapkan tanda tangan layanan"},{key:"customer_token",label:"Mengambil token nasabah"},{key:"registration",label:"Mendaftarkan permintaan"},{key:"api_request",label:"Mengirim permintaan ke layanan"},{key:"evaluation",label:"Memeriksa hasil respons"},{key:"evidence",label:"Menyiapkan bukti PDF ASPI"},{key:"pdf_reprocessing",label:"Mengambil ulang bukti PDF"},{key:"finished",label:"Pengujian selesai"}];

export default function TestingPanel({state,api,reload,setError,setNotice,variant="dev_site",focus=null}:Props){
  const records=state.records,activeServices=records.filter(item=>{
    if(item.kind!=="service")return false;
    if(object(item.data.config)&&item.data.config.reviewed===true)return true;
    const caps=object(item.data.capabilities)?item.data.capabilities:null;
    return caps?.allowUnreviewed===true||(!caps&&value(item,"code")==="11");
  });
  const [endpointId,setEndpointId]=useState(""),[serviceId,setServiceId]=useState(""),[userId,setUserId]=useState(""),[siteId,setSiteId]=useState("");
  const [testType,setTestType]=useState<"positive"|"invalid_access_token">("positive");
  const sitesPreview=records.filter(item=>item.kind==="environment"&&value(item,"category")==="Dev Site");
  const selectedSitePreview=sitesPreview.find(item=>item.id===siteId);
  const linkedServiceIds=Array.isArray(selectedSitePreview?.data.linkedServiceIds)?selectedSitePreview!.data.linkedServiceIds.map(String):[];
  const linkedOrAll=(list:Item[])=>!linkedServiceIds.length?list:list.filter(item=>linkedServiceIds.includes(item.id));
  const endpoints=records.filter(item=>item.kind==="endpoint"&&!item.parentId&&linkedOrAll(activeServices).some(service=>service.parentId===item.id));
  const endpoint=endpoints.find(item=>item.id===endpointId);
  const services=linkedOrAll(activeServices).filter(item=>item.parentId===endpoint?.id);
  // Derive the service from the endpoint without syncing via useEffect (avoids setState-in-effect).
  const resolvedServiceId=!endpointId?"":(services.some(item=>item.id===serviceId)?serviceId:(services[0]?.id??""));
  const service=services.find(item=>item.id===resolvedServiceId);
  const config=object(service?.data.config)?service.data.config:null;
  const [parameters,setParameters]=useState<Record<string,string>>({});
  const template=records.find(item=>item.kind==="template"&&item.parentId===endpoint?.id),users=records.filter(item=>item.kind==="snap_user"),user=users.find(item=>item.id===userId);
  const sites=records.filter(item=>item.kind==="environment"&&value(item,"category")==="Dev Site"&&(variant==="simulator"?value(item,"mode")==="mock":value(item,"mode")!=="mock")&&!!user&&value(item,"defaultUserId")===user.id);
  const site=sites.find(item=>item.id===siteId),linked=linkDevSite(records,site),project=linked.project,client=linked.client;
  const bodyContext=`${endpointId}|${resolvedServiceId}|${siteId}`,[draft,setDraft]=useState<{context:string;text:string}|null>(null);
  const defaultBody=typeof service?.data.requestBody==="string"?service.data.requestBody:value(template,"body");
  const bodyMethod=value(endpoint,"method");
  const body=["GET","HEAD"].includes(bodyMethod)||config?.requestBodyMode==="none"?"":draft?.context===bodyContext?draft.text:defaultBody;
  const canViewAll=can(state.user,"history","view_all");
  const [historyRange,setHistoryRange]=useState(()=>rangeForPeriod("today"));
  const [historyFilters,setHistoryFilters]=useState<HistoryFilters>({scope:canViewAll?"all":"mine"});
  const [resultId,setResultId]=useState<string|null>(null),[refreshing,setRefreshing]=useState(false);
  const [running,setRunning]=useState(false),[progress,setProgress]=useState<TestProgress|null>(null),[progressKind,setProgressKind]=useState<"test"|"evidence">("test"),[testingError,setTestingError]=useState<TestingError|null>(null),[selectedRun,setSelectedRun]=useState<Run|null>(null),[evidenceRun,setEvidenceRun]=useState<Run|null>(null),[downloadingId,setDownloadingId]=useState(""),[historyQuery,setHistoryQuery]=useState(""),[offset,setOffset]=useState(0),[pageSize,setPageSize]=useState(20);
  const [reprocessingId,setReprocessingId]=useState("");
  const [fieldErrors,setFieldErrors]=useState<Record<string,string>>({});
  const clearFieldError=(key:string)=>setFieldErrors(prev=>{if(!prev[key])return prev;const next={...prev};delete next[key];return next;});
  const [preview,setPreview]=useState<{runId:string;evidence:EvidenceChoice;confirmCrossUser?:boolean}|null>(null);
  const [busyUserIds,setBusyUserIds]=useState<string[]>([]);
  const refreshAspiBusy=useRef<(()=>Promise<void>)|null>(null);
  const busyPollEpoch=useRef(0);
  useEffect(()=>{
    if(variant!=="dev_site")return;
    let stop=false;
    const idle=!running&&!reprocessingId;
    const load=async()=>{
      const epoch=++busyPollEpoch.current;
      try{
        const result=await api("aspiBusy");
        // Ignore stale in-flight polls so an older "busy" response cannot re-lock after unlock.
        if(!stop&&epoch===busyPollEpoch.current)setBusyUserIds(Array.isArray(result.busyUserIds)?result.busyUserIds.map(String):[]);
      }catch{
        // On poll failure while idle, drop only this selection so a stale busy list cannot lock the form forever.
        if(!stop&&idle&&userId&&epoch===busyPollEpoch.current)setBusyUserIds(current=>current.filter(id=>id!==userId));
      }
    };
    refreshAspiBusy.current=load;
    void load();
    const timer=window.setInterval(()=>void load(),2000);
    return ()=>{stop=true;window.clearInterval(timer);};
  },[variant,api,running,reprocessingId,userId]);
  const activeProgressId=useRef(""),reprocessLock=useRef(false);
  const lastStage=useRef("preparing"),canDownloadEvidence=can(state.user,"dev_site");
  const nameOf=(run:Run,key:"environment"|"service")=>{const context=object(run.request)&&object(run.request.context)?run.request.context:{};return String(context[key]??records.find(row=>row.id===run[`${key}_id` as keyof Run])?.name??"-");};
  const historyData=useHistory(api,historyRange,variant==="simulator"?"simulator":"dev_site",historyQuery,offset,pageSize,state.runs,historyFilters),history=historyData.runs;
  const applyFocus=useCallback((next:WorkspaceFocus)=>{setHistoryRange(next.range);setHistoryFilters(current=>({...current,...next.filters}));setOffset(0);},[setHistoryRange,setHistoryFilters,setOffset]);
  const opened=useHistoryFocus(variant==="dev_site"?focus:null,"Dev Site Client",applyFocus);
  useFocusedRun(opened.pendingRunId,opened.stamp,history,historyData.loading,api,setSelectedRun);
  const confirmCrossUser=(run:Run,action:string)=>{
    if(!run.operator_id||run.operator_id===state.user?.id)return true;
    if(!canViewAll){setError("Anda tidak berwenang mengubah History pengguna lain.");return false;}
    return window.confirm(`${action} milik ${operatorLabel(run).text}. Tindakan akan dicatat pada audit log. Lanjutkan?`);
  };
  const latest=state.runs.find(run=>run.id===resultId&&run.environment_id===site?.id&&run.service_id===service?.id&&run.endpoint_id===endpoint?.id&&run.user_id===user?.id);
  const effectiveMethod=value(endpoint,"method")||"POST";
  const sendsBody=!["GET","HEAD"].includes(effectiveMethod)&&config?.requestBodyMode!=="none";
  let bodyHint="";
  if(sendsBody&&!body.trim()&&config?.requestBodyMode!=="optional")bodyHint="Template request belum tersedia. Isi body sesuai dokumentasi.";
  else if(body.trim()){
    try{if(!object(JSON.parse(body)))bodyHint="Body bukan object JSON. Tetap dapat dikirim untuk uji Invalid Field Format (400xx01).";}
    catch{bodyHint="Body JSON tidak valid. Tetap dapat dikirim untuk uji Invalid Field Format (400xx01).";}
  }
  const missing:string[]=[];
  const configuredWorkflow=object(config?.workflow)?config.workflow:null;
  if(site&&value(site,"mode")==="portal"&&config?.authFlow!=="none"){for(const [key,label] of [["clientId","Client ID"],...(configuredWorkflow?.token==="provided"?[["accessToken","Access token tersimpan"]]:[["privateKey","Private Key"]]),...(configuredWorkflow?.signature!=="none"?[["clientSecret","Client Secret"]]:[])])if(!fieldOf(client,key))missing.push(label);if(!client?.partnerId&&!fieldOf(client,"clientId"))missing.push("X-PARTNER-ID");}
  if(endpoint&&!value(endpoint,"path"))missing.push("Path endpoint");
  if(endpoint&&value(site,"mode")==="portal"&&!value(endpoint,"portalUrl"))missing.push("URL Aplikasi Pengujian ASPI pada Endpoint");
  if(config?.authFlow==="unknown")missing.push("Autentikasi endpoint belum ditinjau");
  if(sendsBody&&!body.trim()&&config?.requestBodyMode!=="optional")missing.push("Request Body");
  const negativeConfigured=!!service&&config?.authFlow!=="none";
  const ready=!!endpoint&&!!service&&!!user&&!!site&&!missing.length;
  const accountBusy=variant==="dev_site"&&!!userId&&busyUserIds.includes(userId);
  const ownProcessActive=running||!!reprocessingId;
  const formLocked=ownProcessActive||accountBusy;
  const formReady=!formLocked;
  const applyBusyFromResult=(result:Record<string,unknown>)=>{
    busyPollEpoch.current+=1;
    if(Array.isArray(result.busyUserIds))setBusyUserIds(result.busyUserIds.map(String));
    else if(result.aspiReady===true||result.formReady===true)setBusyUserIds(current=>userId?current.filter(id=>id!==userId):current);
  };
  const endOwnProcess=()=>{setRunning(false);setReprocessingId("");activeProgressId.current="";};
  const pdfsOf=(run:Run):EvidenceChoice[]=>{
    const request=object(run.request)?run.request:null;
    if(!request)return [];
    const activities=Array.isArray(request.aspiActivities)?request.aspiActivities.filter(object):[];
    const evidence=object(request.evidence)?request.evidence:null;
    const operations=evidence&&Array.isArray(evidence.operations)?evidence.operations.filter(object):[];
    if(!operations.length)return activities.map(item=>({activityId:String(item.activityId??""),service:String(item.service??"ASPI"),fileName:evidencePdfFilenameForRun(request,item),pdfReady:item.pdfReady===true,rowKey:String(item.activityId??"")})).filter(item=>item.activityId);
    return operations.map((op,index)=>{
      const linked=object(op.activity)?op.activity:null;
      const activityId=String(linked?.activityId??"");
      const stored=activities.find(item=>activityId&&String(item.activityId??"")===activityId)||activities.find(item=>String(item.key??"")&&String(item.key)===String(op.key??""));
      const service=String(stored?.service??linked?.service??op.service??op.path??"ASPI");
      const source={...(stored??{}),activityId,service,path:op.path,key:op.key};
      return {rowKey:String(op.key??`${index}:${String(op.path??service)}`),activityId,service,fileName:evidencePdfFilenameForRun(request,source),pdfReady:(stored?.pdfReady===true||op.pdfReady===true)&&!!activityId};
    });
  };

  async function run(event:FormEvent){
    event.preventDefault();
    if(formLocked)return;
    const nextErrors:Record<string,string>={};
    if(!user)nextErrors.userId="Pilih User SNAP.";
    if(!site)nextErrors.siteId="Pilih Dev Site Client.";
    if(!endpoint)nextErrors.endpointId="Pilih Dev Site Endpoint.";
    else if(!service)nextErrors.endpointId="Dev Site Endpoint ini belum memiliki API Service.";
    for(const p of requestParameters){
      if(!p.required)continue;
      const key=parameterKey(String(p.in),String(p.name));
      if(!(parameters[key]??"").trim())nextErrors[key]=`Parameter ${String(p.name)} wajib diisi.`;
    }
    if(service&&sendsBody){
      if(config?.requestBodyMode!=="optional"&&!body.trim())nextErrors.body="Request Body wajib diisi.";
      else if(body.trim()){try{JSON.parse(body);}catch{nextErrors.body="Request Body harus berupa JSON yang valid.";}}
    }
    if(Object.keys(nextErrors).length){setFieldErrors(nextErrors);setError("");return;}
    if(!ready){if(missing.length)setError(`Lengkapi konfigurasi Master Data: ${missing.join(", ")}.`);return;}
    setFieldErrors({});
    setRunning(true);setProgressKind("test");setResultId(null);setError("");setNotice("");setTestingError(null);lastStage.current="preparing";
    const progressId=crypto.randomUUID();activeProgressId.current=progressId;setProgress({status:"queued",stage:"preparing",steps:[]});
    let polling=true,pollBusy=false,unlocked=false;
    const timer=setInterval(async()=>{if(!polling||pollBusy)return;pollBusy=true;try{const next=await api("getProgress",{id:progressId}) as unknown as TestProgress;if(polling){lastStage.current=next.stage;setProgress(next);}}catch{}finally{pollBusy=false;}},700);
    const unlockForm=async(result?:Record<string,unknown>)=>{
      if(unlocked)return;unlocked=true;
      polling=false;clearInterval(timer);
      if(result)applyBusyFromResult(result);
      else await refreshAspiBusy.current?.().catch(()=>undefined);
      // Unlock immediately after backend finished - do not wait for reload()/history refresh.
      endOwnProcess();
    };
    try{
      const result=await api("run",{progressId,clientId:client?.id,projectId:project?.id,environmentId:site?.id,userId:user?.id,serviceId:service?.id,endpointId:endpoint?.id,useCase:"B2B",testType,body,parameterValues:parameters,pdfScreen:{width:Math.round(window.innerWidth),height:Math.round(window.innerHeight),deviceScaleFactor:window.devicePixelRatio||1}});
      try{const current=await api("getProgress",{id:progressId}) as unknown as TestProgress;lastStage.current=current.stage;setProgress(current);}catch{}
      await unlockForm(result);
      await reload();setResultId(String(result.id??""));
      if(["FAILED","AUTOMATION_ERROR","VALIDATION_ERROR"].includes(String(result.status))){const response=object(result.response)?result.response:{};setTestingError({stage:String(result.failedStage??lastStage.current),summary:"Pengujian tidak berhasil.",technical:String(response.error??result.notes??"HTTP tidak sesuai expected."),outcome:String(result.outcome??result.status??"FAILED"),httpStatus:result.httpStatus===null||result.httpStatus===undefined?"Tidak ada":String(result.httpStatus),suggestion:result.httpStatus===null||result.httpStatus===undefined?"Periksa tahap gagal, sesi ASPI, dan konfigurasi Master Data lalu coba Lanjutkan Testing.":"Periksa expected HTTP status pada detail History."});}
      else setNotice(`${result.status} · HTTP ${result.httpStatus??"-"}`);
    }catch(error){
      const timeout=error instanceof ApiError&&(error.code==="UPSTREAM_TIMEOUT"||error.status===504);
      const outcome=timeout?"TIMEOUT":error instanceof ApiError?error.code:error instanceof TypeError?"NETWORK_ERROR":"AUTOMATION_ERROR";
      const busy=outcome==="ASPI_SESSION_BUSY";
      // A proxy timeout says nothing about whether the target API already ran.
      // Refresh saved History, but never resend the test automatically.
      try{const current=await api("getProgress",{id:progressId}) as unknown as TestProgress;lastStage.current=current.stage;setProgress(current);}catch{}
      if(timeout)setProgress(current=>current?{...current,status:"unknown"}:null);
      await unlockForm();
      await reload().catch(()=>undefined);historyData.refresh();
      setTestingError({stage:busy?"pdf_reprocessing":lastStage.current,summary:busy?"Sesi ASPI sedang dipakai.":timeout?"Waktu tunggu habis; status proses belum dapat dipastikan.":"Proses testing tidak dapat diselesaikan.",technical:(error as Error).message,outcome,httpStatus:"Tidak ada",suggestion:busy?"Tunggu hingga pengambilan bukti pada akun ASPI ini selesai. Pengujian baru tidak dijalankan.":timeout?"Periksa History Testing. Jika PDF sudah tersimpan, status di history tetap berlaku dan tidak perlu diunduh ulang.":outcome==="VALIDATION_ERROR"?"Periksa input yang disebutkan.":"Periksa tahap yang gagal pada detail History sebelum mencoba kembali."});
    }
    finally{
      await unlockForm();
    }
  }
  async function refreshPage(){
    if(ownProcessActive||refreshing)return;
    setRefreshing(true);setResultId(null);setSelectedRun(null);setEvidenceRun(null);setTestingError(null);setError("");setNotice("");
    try{
      // Reload Master Data, History, and PDF status. Clear Hasil Testing for this view session.
      await reload();
      historyData.refresh();
    }finally{setRefreshing(false);}
  }
  async function saveDownload(response:Response,fileName:string){if(!response.ok){const error=await response.json().catch(()=>({error:`HTTP ${response.status}`}));throw Error(String(error.error));}const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download=fileName;document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),60000);}
  const showDownloadError=(summary:string,error:unknown)=>{setEvidenceRun(null);setTestingError({stage:"download_evidence",summary,technical:(error as Error).message,outcome:"NETWORK_ERROR",httpStatus:"Tidak ada",suggestion:"Coba ulangi unduhan dari History Testing."});};
  async function downloadPdf(run:Run,evidence:EvidenceChoice){
    if(!confirmCrossUser(run,"Unduh PDF"))return;
    setDownloadingId(`${run.id}:${evidence.activityId}`);setTestingError(null);
    try{await saveDownload(await fetch("/api/autosnap",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"downloadAspiActivityPdf",id:run.id,activityId:evidence.activityId,confirmCrossUser:run.operator_id!==state.user?.id}),signal:AbortSignal.timeout(1000000)}),evidence.fileName);}
    catch(error){showDownloadError("PDF gagal diunduh.",error);}
    finally{setDownloadingId("");}
  }
  async function downloadEvidenceZip(run:Run){
    if(!confirmCrossUser(run,"Unduh ZIP bukti"))return;
    setDownloadingId(`${run.id}:zip`);setTestingError(null);
    try{await saveDownload(await fetch("/api/autosnap",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"downloadAspiActivitiesZip",id:run.id,confirmCrossUser:run.operator_id!==state.user?.id}),signal:AbortSignal.timeout(60000)}),evidenceZipFilename(run.created_at,"Dev Site Client"));}
    catch(error){showDownloadError("ZIP gagal diunduh.",error);}
    finally{setDownloadingId("");}
  }
  async function retryEvidence(run:Run){
    if(reprocessLock.current||ownProcessActive)return;
    if(accountBusy){setNotice("Sesi ASPI ini sedang dipakai untuk pengambilan bukti. Proses yang sedang berjalan ditampilkan; API tidak dijalankan ulang.");return;}
    if(!confirmCrossUser(run,"Proses ulang bukti"))return;
    reprocessLock.current=true;
    const progressId=crypto.randomUUID();
    activeProgressId.current=progressId;
    lastStage.current="pdf_reprocessing";
    setProgressKind("evidence");
    setSelectedRun(null);setEvidenceRun(null);setTestingError(null);setNotice("");setError("");
    setReprocessingId(run.id);
    setProgress({status:"queued",stage:"pdf_reprocessing",steps:[]});
    let polling=true,pollBusy=false;
    const timer=setInterval(async()=>{
      if(!polling||pollBusy)return;
      pollBusy=true;
      try{const next=await api("getProgress",{id:progressId}) as unknown as TestProgress;if(polling){lastStage.current=next.stage;setProgress(next);}}catch{/* the row appears after the server accepts the retry */}
      finally{pollBusy=false;}
    },700);
    const rememberFailure=(message:string)=>{
      setProgress(current=>({status:"failed",stage:"finished",steps:[...(current?.steps??[]),{stage:"pdf_reprocessing",status:"failed",detail:message,at:new Date().toISOString()}]}));
    };
    try{
      const result=await api("retryAspiEvidence",{id:run.id,progressId,confirmCrossUser:run.operator_id!==state.user?.id,pdfScreen:{width:Math.round(window.innerWidth),height:Math.round(window.innerHeight),deviceScaleFactor:window.devicePixelRatio||1}});
      try{const current=await api("getProgress",{id:progressId}) as unknown as TestProgress;lastStage.current=current.stage;setProgress(current);}catch{/* keep the last poll */}
      applyBusyFromResult(result);
      const stored=Number(result.stored??0),required=Number(result.required??0);
      if(result.status==="CANCELLED")setNotice("Pengambilan bukti dibatalkan. Request API tidak dijalankan ulang.");
      else if(result.processing===true)setNotice("Proses bukti sedang berjalan. PDF yang sudah tersimpan tetap aman. Request API tidak dijalankan ulang.");
      else if(result.status==="PASSED")setNotice(`Bukti lengkap. Status PASSED. ${stored}/${required} PDF.`);
      else if(result.status==="FAILED")setNotice(`PDF ${stored}/${required} tersimpan. Status tetap FAILED karena validasi HTTP sebelumnya gagal.`);
      else {const reasons=Array.isArray(result.missing)?result.missing.flatMap(item=>object(item)&&item.error?[String(item.error)]:[]).slice(0,2):[];setNotice(`Bukti: ${String(result.status)}. ${stored}/${required} PDF.${reasons.length?` ${reasons.join(" ")}`:""}`);}
      await reload();historyData.refresh();
    }catch(error){
      const message=(error as Error).message;
      let logged=false;
      try{const current=await api("getProgress",{id:progressId}) as unknown as TestProgress;lastStage.current=current.stage;setProgress(current);logged=current.steps.length>0;}catch{logged=false;}
      if(!logged)rememberFailure(message);
      if(/sedang diproses/i.test(message)){setNotice("Proses bukti sedang berjalan. Tidak ada proses duplikat dan API tidak dijalankan ulang.");await reload();historyData.refresh();}
      else setError(message);
    }finally{
      polling=false;clearInterval(timer);
      reprocessLock.current=false;
      await refreshAspiBusy.current?.().catch(()=>undefined);
      setReprocessingId("");
    }
  }
  async function resumeRun(run:Run){
    const reprocess=reprocessOf(run);
    if(reprocess.requireMutatingConfirm&&!window.confirm("Eksekusi ulang API berpotensi menduplikasi transaksi/aktivitas. Lanjutkan pada history yang sama?"))return;
    if(!confirmCrossUser(run,"Lanjutkan Testing"))return;
    setReprocessingId(run.id);setTestingError(null);
    try{
      const result=await api("resumeTesting",{id:run.id,confirmMutatingRetry:reprocess.requireMutatingConfirm===true,confirmCrossUser:run.operator_id!==state.user?.id});
      applyBusyFromResult(result);
      setReprocessingId("");
      setNotice(`Resume: ${String(result.status)} · HTTP ${String(result.httpStatus??"-")}`);
      await reload();historyData.refresh();
    }
    catch(error){setTestingError({stage:"api_request",summary:"Lanjutkan Testing gagal.",technical:(error as Error).message,outcome:"AUTOMATION_ERROR",httpStatus:"Tidak ada",suggestion:"Periksa checkpoint dan jangan mengulang transaksi yang sudah berhasil."});}
    finally{
      await refreshAspiBusy.current?.().catch(()=>undefined);
      setReprocessingId("");
    }
  }
  const stored=(key:string)=>client?sentHeaderField(client,site,key):"";
  const pickEndpoint=(id:string)=>{
    setEndpointId(id);
    const nextServices=linkedOrAll(activeServices).filter(item=>item.parentId===id);
    setServiceId(nextServices[0]?.id??"");
    setParameters({});
    setDraft(null);
  };
  const partnerHeader=fieldOf(client,"partnerIdSource")==="custom"?client?.partnerId||stored("partnerId")||"Dari Master Data Dev Site Client":stored("clientId")||client?.partnerId||"Mengikuti Client ID di Master Data";
  const optional=(key:string)=>stored(key)||"Belum diisi di Master Data; tidak dikirim";
  const headers: [string,string][] = site ? [
    ["Content-Type","application/json"],
    ["Authorization",value(site,"mode")==="mock"?"Simulasi lokal":"Otomatis dari API Keamanan"],
    ["X-TIMESTAMP","Waktu eksekusi; sama dengan waktu pada signature"],
    ["X-SIGNATURE","Dihitung otomatis untuk request ini"],
    ["X-PARTNER-ID",partnerHeader],
    ["X-EXTERNAL-ID","Angka unik otomatis setiap request"],
    ["CHANNEL-ID",client?stored("channelId")||"95221":"Client Dev Site tidak terhubung; tidak dikirim"],
    ["X-DEVICE-ID",optional("deviceId")],
    ["ORIGIN",optional("origin")],
    ["X-IP-ADDRESS",optional("ipAddress")],
    ["X-LATITUDE",optional("latitude")],
    ["X-LONGITUDE",optional("longitude")],
  ] : [];

  const bodyEditor = <label className="form-field wide">
          <span>Request Body{config?.requestBodyMode !== "optional" ? " *" : ""}</span>
          <textarea
            aria-label="Request Body"
            aria-invalid={fieldErrors.body ? true : undefined}
            required={config?.requestBodyMode!=="optional"}
            disabled={formLocked}
            className="code-editor"
            rows={8}
            spellCheck={false}
            value={body}
            onChange={event=>{setDraft({context:bodyContext,text:event.target.value});clearFieldError("body");}}
          />
          {fieldErrors.body&&<small className="field-error" role="alert">{fieldErrors.body}</small>}
          {bodyHint&&<small className="helper">{bodyHint}</small>}
        </label>;
  const requestParameters = Array.isArray(config?.parameters) ? config.parameters.filter(object).filter(p=>p.in!=="header"||!["content-type","authorization","authorization-customer","x-timestamp","x-signature","x-partner-id","x-external-id","channel-id","x-device-id"].includes(String(p.name).toLowerCase())) : [];
  const parameterFields = (required: boolean) => requestParameters.filter(p => !!p.required === required).map(p => {const key=parameterKey(String(p.in),String(p.name));return <label key={key} className="form-field"><span>{String(p.name)} ({String(p.in)}){p.required?" *":""}</span><input required={!!p.required} aria-invalid={fieldErrors[key]?true:undefined} disabled={formLocked} value={parameters[key]??""} onChange={e=>{setParameters(old=>({...old,[key]:e.target.value}));clearFieldError(key);}}/>{fieldErrors[key]&&<small className="field-error" role="alert">{fieldErrors[key]}</small>}<small className="helper">{String(p.description??"")}</small></label>;});

  return <div className="testing-page">
    <form className="card test-form" noValidate onSubmit={run}><div className="section-header"><div><h2>Form Testing</h2></div><IconButton action="refresh" busy={refreshing} disabled={ownProcessActive||refreshing} onClick={()=>refreshPage().catch(error=>setError((error as Error).message))} label={refreshing?"Memuat...":"Refresh"}/></div>{variant==="dev_site"&&formLocked&&<p className="helper" role="status"><span className="button-spinner" aria-hidden="true"/> {ownProcessActive?"Pengujian/bukti sedang berlangsung. Form dikunci sampai proses milik Anda selesai.":"Akun ASPI ini sedang dipakai proses lain. Form dikunci sampai sesi tersebut dilepas."}</p>}<div className="form-grid">
      <Select label="User SNAP" value={userId} options={users} error={fieldErrors.userId} onChange={id=>{setUserId(id);setSiteId("");clearFieldError("userId");clearFieldError("siteId");}} disabled={formLocked}/><Select label="Dev Site Client" value={siteId} options={sites} error={fieldErrors.siteId} onChange={id=>{setSiteId(id);setDraft(null);clearFieldError("siteId");clearFieldError("body");}} disabled={formLocked||!user}/><Select label="Dev Site Endpoint" value={endpointId} options={endpoints} error={fieldErrors.endpointId} onChange={id=>{pickEndpoint(id);clearFieldError("endpointId");clearFieldError("body");}} disabled={formLocked}/>
      <label className="form-field"><span>Jenis pengujian *</span><select required aria-label="Jenis pengujian" disabled={formLocked} value={testType} onChange={event=>setTestType(event.target.value as "positive"|"invalid_access_token")}><option value="positive">Positif</option>{negativeConfigured&&<option value="invalid_access_token">Negatif - Access Token tidak valid</option>}</select></label><label className="form-field"><span>Content-Type</span><input disabled={formLocked} readOnly value={site?"application/json":""}/></label><label className="form-field field-compact"><span>CHANNEL-ID</span><input disabled={formLocked} readOnly value={site&&client?stored("channelId")||"95221":""} placeholder="Dari Dev Site Client"/><small className="helper">Diatur melalui Master Data.</small></label>
      {service && sendsBody && (config?.requestBodyMode === "optional"
        ? <OptionalFields title="Request body opsional">{bodyEditor}</OptionalFields> : bodyEditor)}
    </div>{config&&<div className="form-grid"><p className="helper wide">Autentikasi: {String(config.authFlow)} · Expected HTTP {String(config.expectedHttpStatus??"belum diisi")} · SNAP {String(config.expectedCode??"belum diisi")}</p>{parameterFields(true)}{requestParameters.some(p => !p.required) && <OptionalFields title="Parameter opsional">{parameterFields(false)}</OptionalFields>}{sendsBody&&object(config.requestSchema)&&<DynamicRequestFields schema={config.requestSchema} body={body} onChange={text=>{setDraft({context:bodyContext,text});clearFieldError("body");}} disabled={formLocked}/>}</div>}{site&&<div className="connection-summary"></div>}{site&&<details className="header-details"><summary>Header otomatis</summary><dl>{headers.filter(([key])=>config?.authFlow!=="none"||["Content-Type","CHANNEL-ID","X-DEVICE-ID","ORIGIN","X-IP-ADDRESS","X-LATITUDE","X-LONGITUDE"].includes(key)).map(([key,entry])=><div key={key}><dt>{key}</dt><dd>{entry}</dd></div>)}</dl></details>}{service&&missing.length>0&&<div className="validation-box"><strong>Konfigurasi belum lengkap</strong><p>{missing.join(", ")}.</p></div>}{(!users.length||!endpoints.length)&&<p className="helper">Lengkapi User SNAP, Dev Site Client, dan Dev Site Endpoint di Master Data.</p>}<div className="form-actions"><IconButton action="reset" label="Reset Body" disabled={formLocked} onClick={()=>{setDraft(null);clearFieldError("body");}} /><IconButton action="run" type="submit" busy={ownProcessActive} disabled={formLocked} label={formLocked&&!ownProcessActive?"Akun ASPI sedang dipakai proses lain":"Jalankan Testing"} /></div></form>
    <ResultSummary latest={latest} notice={<EvaluationNotice run={latest}/>} actions={latest?<div className="inline-actions"><IconButton action="detail" size="sm" label="Detail Testing" onClick={()=>setSelectedRun(latest)}/>{canDownloadEvidence&&pdfsOf(latest).length>0&&<IconButton action="download" size="sm" onClick={()=>setEvidenceRun(latest)}/>}{reprocessOf(latest).retryEvidence&&<Button variant="secondary" size="sm" disabled={formLocked} onClick={()=>void retryEvidence(latest)}>Proses Ulang Bukti</Button>}{reprocessOf(latest).resumeTesting&&<Button variant="secondary" size="sm" disabled={formLocked} onClick={()=>void resumeRun(latest)}>Lanjutkan Testing</Button>}</div>:undefined}/>
    <section className="card history-card"><div className="section-header"><div><h2>History Testing</h2><p>{historyData.total} hasil pada periode terpilih{canViewAll&&historyFilters.scope!=="mine"?" · seluruh pengguna":""}.</p></div><HistoryToolbar query={historyQuery} onQuery={value=>{setHistoryQuery(value);setOffset(0);}} loading={historyData.loading} placeholder="Cari Dev Site, service, status, atau pengguna..."/></div><HistoryFilter value={historyRange} onChange={range=>{setHistoryRange(range);setOffset(0);}} filters={historyFilters} onFiltersChange={next=>{setHistoryFilters(next);setOffset(0);}} isAdmin={canViewAll} pageSize={pageSize} pageSizeBusy={historyData.loading} onPageSizeChange={size=>{setPageSize(size);setOffset(0);}}/>{historyData.error&&<p className="field-error" role="alert">{historyData.error}</p>}<div className="table-wrap" tabIndex={0} role="region" aria-label="History Testing Dev Site" aria-busy={historyData.loading}><table><thead><tr><th>WAKTU</th>{canViewAll&&<th>PELAKSANA</th>}<th>SERVICE / DEV SITE</th><th>STATUS</th><th>HTTP / PDF</th><th>DURASI</th><th>AKSI</th></tr></thead><tbody>{history.map(run=>{const pdf=pdfCountsOf(run),reprocess=reprocessOf(run),actor=operatorLabel(run);return <tr key={run.id}><td>{new Date(run.created_at).toLocaleString("id-ID",{timeZone:"Asia/Jakarta"})}</td>{canViewAll&&<td><span>{actor.text}</span></td>}<td>{nameOf(run,"service")}<span className="cell-caption">{nameOf(run,"environment")} · {run.mode==="portal"?"ASPI Sandbox":run.mode==="live"?"Live Bank Sumut":"Mock Lokal"}</span></td><td><span className={`status-badge ${run.status.toLowerCase()}`}>{run.status}</span></td><td>{run.http_status??"-"} / {pdf.required?`${pdf.ready}/${pdf.required}`:"-"}</td><td>{run.duration_ms??0} ms</td><td><div className="inline-actions"><IconButton action="detail" size="sm" onClick={()=>setSelectedRun(run)}/>{canDownloadEvidence&&<IconButton action="download" size="sm" disabled={!pdfsOf(run).length||!!downloadingId} onClick={()=>setEvidenceRun(run)}/>}{reprocess.retryEvidence&&<Button variant="secondary" size="sm" disabled={formLocked} onClick={()=>void retryEvidence(run)}>Proses Ulang Bukti</Button>}{reprocess.resumeTesting&&<Button variant="secondary" size="sm" disabled={formLocked} onClick={()=>void resumeRun(run)}>Lanjutkan</Button>}</div></td></tr>;})}</tbody></table>{!history.length&&<p className="empty-note">{historyData.loading?"Memuat history…":"Belum ada history yang cocok."}</p>}</div><HistoryPager offset={offset} pageSize={pageSize} total={historyData.total} loading={historyData.loading} onOffset={setOffset}/></section>
    {preview&&<PdfPreview runId={preview.runId} activityId={preview.evidence.activityId} fileName={preview.evidence.fileName} confirmCrossUser={preview.confirmCrossUser===true} onClose={()=>setPreview(null)}/>}
    {progress&&<TestingProgress kind={progressKind} progress={progress} running={ownProcessActive} formReady={formReady} accountBusy={accountBusy} onCancel={async()=>{await api("cancelRun",{id:activeProgressId.current});}} onClose={()=>setProgress(null)} onRetryEvidence={formReady&&latest&&reprocessOf(latest).retryEvidence?()=>retryEvidence(latest):undefined}/>} {testingError&&<ErrorDialog error={testingError} onClose={()=>setTestingError(null)}/>} {selectedRun&&(()=>{const request=object(selectedRun.request)?selectedRun.request:null;const context=request&&object(request.context)?request.context:null;const title=String(context?.service??selectedRun.notes??selectedRun.id);const pdf=pdfCountsOf(selectedRun);return createPortal(<div className="modal-backdrop" onClick={event=>{if(event.target===event.currentTarget)setSelectedRun(null);}}><div className="card edit-modal run-modal detail-modal" role="dialog" aria-modal="true" aria-labelledby="dev-detail-title" onClick={event=>event.stopPropagation()}><div className="modal-header"><ModalBackButton onClick={()=>setSelectedRun(null)}/><div><h2 id="dev-detail-title">Detail Testing</h2><p>{title}</p></div><CloseButton onClick={()=>setSelectedRun(null)}/></div><div className="modal-body"><EvaluationNotice run={selectedRun}/><section className="detail-summary" aria-label="Ringkasan pengujian"><dl><dt>Status</dt><dd><span className={`status-badge ${selectedRun.status.toLowerCase()}`}>{selectedRun.status}</span></dd><dt>Pelaksana</dt><dd>{operatorLabel(selectedRun).text}</dd><dt>API Service</dt><dd>{String(context?.service??"-")}</dd><dt>Dev Site</dt><dd>{String(context?.environment??"-")}</dd><dt>HTTP / SNAP</dt><dd>{selectedRun.http_status??"-"}{selectedRun.response_code?` / ${selectedRun.response_code}`:""}</dd><dt>PDF</dt><dd>{pdf.ready}/{pdf.required||0}{pdf.required>pdf.ready?" - belum lengkap":""}</dd></dl></section><ReprocessHistory run={selectedRun}/><details className="json-fold" open><summary>Request JSON</summary><pre className="snippet-code">{JSON.stringify(selectedRun.request,null,2)}</pre></details><details className="json-fold" open><summary>Response JSON</summary><pre className="snippet-code">{JSON.stringify(selectedRun.response,null,2)}</pre></details></div><div className="modal-footer"><div className="inline-actions">{reprocessOf(selectedRun).retryEvidence&&<Button variant="secondary" disabled={formLocked} onClick={()=>void retryEvidence(selectedRun)}>Proses Ulang Bukti</Button>}{reprocessOf(selectedRun).resumeTesting&&<Button variant="secondary" disabled={formLocked} onClick={()=>void resumeRun(selectedRun)}>Lanjutkan Testing</Button>}</div><Button variant="secondary" onClick={()=>setSelectedRun(null)}>Tutup</Button></div></div></div>, document.body);})()} {evidenceRun&&<EvidenceDownloadDialog pdfs={pdfsOf(evidenceRun)} downloadingId={downloadingId} runId={evidenceRun.id} onClose={()=>setEvidenceRun(null)} onView={evidence=>{if(!confirmCrossUser(evidenceRun,"Preview PDF"))return;setPreview({runId:evidenceRun.id,evidence,confirmCrossUser:evidenceRun.operator_id!==state.user?.id});}} onDownload={evidence=>downloadPdf(evidenceRun,evidence)} onZip={()=>downloadEvidenceZip(evidenceRun)}/>}
  </div>;
}

function ReprocessHistory({run}:{run:Run}){
  const request=object(run.request)?run.request:{};
  const audit=Array.isArray(request.reprocessAudit)?request.reprocessAudit.filter(object):[];
  const missing=Array.isArray(request.evidenceErrors)?request.evidenceErrors.filter(object):[];
  const log=Array.isArray(request.progressLog)?request.progressLog.filter(object):[];
  const lines=[
    ...log.map(entry=>({at:String(entry.at??""),text:`[${String(entry.status??"").toUpperCase()}] ${String(entry.stage??"")} - ${String(entry.detail??"")}`})),
    ...audit.map(entry=>{
      const actor=entry.actorUsername?` oleh ${String(entry.actorName??entry.actorUsername)}${entry.crossUser?" (lintas pengguna)":""}`:"";
      return {at:String(entry.at??""),text:`[RETRY ${String(entry.result??"")}] ${String(entry.priorStatus??"-")} -> ${String(entry.statusAfter??"-")}${actor} - ${String(entry.note??entry.priorDetail??"")}`};
    }),
  ].sort((a,b)=>a.at.localeCompare(b.at));
  return <>
    {missing.length>0&&<div className="validation-box"><strong>Bukti yang belum tersedia</strong><p>{missing.map(item=>`${String(item.path??item.key??"PDF")}: ${String(item.error??"belum tersedia")}`).join(" · ")}</p></div>}
    <h3>Log pengujian</h3>
    <pre className="testing-terminal">{lines.length?lines.map(entry=>`[${entry.at}] ${entry.text}`).join("\n"):"Log belum tersedia untuk history ini."}</pre>
  </>;
}
function ErrorDialog({error,onClose}:{error:TestingError;onClose:()=>void}){return <div className="modal-backdrop error-layer"><section className="card edit-modal error-dialog" role="alertdialog" aria-modal="true" aria-labelledby="testing-error-title"><div className="modal-header"><ModalBackButton onClick={onClose}/><div><h2 id="testing-error-title">{error.summary}</h2></div><CloseButton onClick={onClose}/></div><div className="modal-body"><dl><div><dt>Tahap</dt><dd>{progressStages.find(item=>item.key===error.stage)?.label??error.stage}</dd></div><div><dt>Hasil</dt><dd>{error.outcome}</dd></div><div><dt>Kode HTTP</dt><dd>{error.httpStatus}</dd></div><div><dt>Penjelasan</dt><dd>{error.technical}</dd></div><div><dt>Saran</dt><dd>{error.suggestion}</dd></div></dl></div><div className="modal-footer"><Button variant="secondary" onClick={onClose}>Tutup</Button></div></section></div>;}
function EvidenceDownloadDialog({pdfs,downloadingId,onClose,onDownload,onView,onZip}:{pdfs:EvidenceChoice[];downloadingId:string;runId:string;onClose:()=>void;onDownload:(evidence:EvidenceChoice)=>void;onView:(evidence:EvidenceChoice)=>void;onZip:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null),busy=!!downloadingId;
  useEffect(()=>{const node=dialog.current;node?.showModal();return()=>node?.close();},[]);
  const ready=pdfs.filter(item=>item.pdfReady&&item.activityId).length;
  return <dialog ref={dialog} onCancel={event=>{if(busy)event.preventDefault();else onClose();}} aria-labelledby="evidence-dialog-title" className="edit-modal app-dialog evidence-dialog">
    <div className="modal-header"><ModalBackButton onClick={onClose} disabled={busy}/><div><h2 id="evidence-dialog-title">PDF resmi ASPI</h2><p>{ready}/{pdfs.length||0} PDF untuk API yang di-hit</p></div><CloseButton onClick={onClose} disabled={busy}/></div>
    <div className="modal-body">
      {pdfs.map(item=><div key={item.rowKey||item.activityId||item.fileName} className="evidence-row"><span className="min-w-0 text-sm">{item.fileName}{!item.pdfReady&&<span className="block text-slate-500">PDF belum tersedia</span>}</span><div className="inline-actions"><IconButton action="preview" size="sm" disabled={busy||!item.pdfReady} onClick={()=>onView(item)}/><IconButton action="download" size="sm" disabled={busy||!item.pdfReady} onClick={()=>onDownload(item)}/></div></div>)}
      {!pdfs.length&&<p className="helper">Belum ada bukti PDF untuk pengujian ini.</p>}
      {busy&&<p role="status" className="helper">Menyiapkan unduhan…</p>}
    </div>
    <div className="modal-footer"><Button disabled={busy||!pdfs.length||pdfs.some(item=>!item.pdfReady)} onClick={onZip}>Unduh semua (.zip)</Button></div>
  </dialog>;
}
function Select({label,value,options,onChange,disabled=false,error=""}:{label:string;value:string;options:Item[];onChange:(id:string)=>void;disabled?:boolean;error?:string}){return <label className="form-field"><span>{label} *</span><select aria-label={label} aria-invalid={error?true:undefined} required value={value} disabled={disabled} onChange={event=>onChange(event.target.value)}><option value="">Pilih {label}</option>{options.map(item=><option key={item.id} value={item.id}>{item.name}{item.kind==="endpoint"?` - ${[String(item.data.method??"POST"),String(item.data.path??"")].filter(Boolean).join(" ")}`:""}</option>)}</select>{error&&<small className="field-error" role="alert">{error}</small>}</label>;}
function CloseButton({onClick,disabled=false}:{onClick:()=>void;disabled?:boolean}){return <button type="button" className="close-button" title="Tutup dialog" aria-label="Tutup dialog" disabled={disabled} onClick={onClick}><UiIcon name="close"/></button>;}
