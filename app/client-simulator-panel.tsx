"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Api, HistoryFilters, Item, Run, State } from "./model";
import HistoryFilter from "./history-filter";
import { rangeForPeriod } from "./history-period";
import { operatorLabel, useHistory } from "./use-history";
import { can } from "./privileges";
import TestingProgress, { type TestProgress } from "./testing-progress";
import PdfPreview from "./pdf-preview";
import UiIcon from "./ui-icon";
import ModalBackButton from "./modal-back";
import { fetchState } from "./api-client";
import { buildClientSimulatorServiceName, thrownMessage } from "./client-simulator-name";
import { CLIENT_SIMULATOR_SCENARIOS, clientSimulatorScenario, presentScenarioExpectation } from "./client-simulator-scenarios";
import { evidencePdfFilenameForRun } from "./evidence-filename";
import EvaluationNotice from "./evaluation-notice";
import OptionalFields from "./optional-fields";
import Button from "./button";
import IconButton from "./icon-button";
import { HistoryPager, HistoryToolbar, ResultSummary, pdfCountsOf } from "./testing-shared";
import { useFocusedRun, useHistoryFocus, type WorkspaceFocus } from "./workspace-focus";

const value=(row:Item|undefined,key:string)=>String(row?.data[key]??"");
const fieldValue=(row:Item|undefined,key:string)=>value(row,key).trim();
const object=(entry:unknown):entry is Record<string,unknown>=>!!entry&&typeof entry==="object"&&!Array.isArray(entry);
/** Service override wins when non-empty; otherwise inherit from penyedia Master Data. */
const headerFrom=(provider:Item|undefined,service:Item|undefined,key:string)=>fieldValue(service,key)||fieldValue(provider,key);

function pad(n:number){return String(n).padStart(2,"0");}
function buildTimestamp(offsetMinutes:number,includeMillis:boolean,at=new Date()){
  const local=new Date(at.getTime()+offsetMinutes*60_000);
  const ms=includeMillis?`.${String(local.getUTCMilliseconds()).padStart(3,"0")}`:"";
  const sign=offsetMinutes>=0?"+":"-",abs=Math.abs(offsetMinutes);
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth()+1)}-${pad(local.getUTCDate())}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}${ms}${sign}${pad(Math.floor(abs/60))}:${pad(abs%60)}`;
}

export default function ClientSimulatorPanel({state,api,reload,setError,setNotice,onOpenMasterData,focus=null}:{state:State;api:Api;reload:()=>Promise<void>;setError:(s:string)=>void;setNotice:(s:string)=>void;onOpenMasterData?:(providerId?:string)=>void;focus?:WorkspaceFocus|null}){
  const providers=state.records.filter(r=>r.kind==="sim_provider");
  const allServices=state.records.filter(r=>r.kind==="sim_service");
  const snapUsers=state.records.filter(r=>r.kind==="snap_user");
  const canViewAll=can(state.user,"history","view_all");
  const [providerId,setProviderId]=useState(""),[serviceId,setServiceId]=useState(""),[snapUserId,setSnapUserId]=useState(""),[scenarioId,setScenarioId]=useState(""),[scenarioAttempted,setScenarioAttempted]=useState(false),[confirmDuplicate,setConfirmDuplicate]=useState(false);
  const [customDraft,setCustomDraft]=useState({scenarioName:"",method:"POST",path:"",expectedHttpStatus:"",expectedCode:"",expectedMessage:""});
  const provider=providers.find(p=>p.id===providerId);
  const services=allServices.filter(s=>s.parentId===providerId);
  const service=services.find(s=>s.id===serviceId);
  const tsCfg=object(provider?.data.timestampConfig)?provider!.data.timestampConfig as {offsetMinutes?:number;includeMillis?:boolean}:{};
  const offsetMinutes=Number(tsCfg.offsetMinutes??420),defaultMillis=tsCfg.includeMillis===true;
  const [includeMillis,setIncludeMillis]=useState(defaultMillis);
  const [timestamp,setTimestamp]=useState(()=>buildTimestamp(offsetMinutes,defaultMillis,new Date(Date.now()+120_000)));
  const [body,setBody]=useState("{}");
  const [partnerId,setPartnerId]=useState(""),[externalId,setExternalId]=useState(""),[deviceId,setDeviceId]=useState(""),[channelId,setChannelId]=useState("");
  const [headerTouched,setHeaderTouched]=useState({partnerId:false,deviceId:false,channelId:false,externalId:false,body:false});
  const appliedDefaults=useRef({partnerId:"",deviceId:"",channelId:"",externalId:"",body:"{}"});
  const [busy,setBusy]=useState(false),[running,setRunning]=useState(false),[refreshing,setRefreshing]=useState(false),[progress,setProgress]=useState<TestProgress|null>(null),[progressKind,setProgressKind]=useState<"test"|"evidence">("test");
  const [fieldErrors,setFieldErrors]=useState<Record<string,string>>({});
  const clearFieldError=(key:string)=>setFieldErrors(prev=>{if(!prev[key])return prev;const next={...prev};delete next[key];return next;});
  const [progressWarning,setProgressWarning]=useState("");
  const [syncRunId,setSyncRunId]=useState("");
  const [recoveredRun,setRecoveredRun]=useState<Run|null>(null);
  const progressIdRef=useRef("");
  const [resultId,setResultId]=useState<string|null>(null);
  const [historyRange,setHistoryRange]=useState(()=>rangeForPeriod("today"));
  const [historyFilters,setHistoryFilters]=useState<HistoryFilters>({scope:canViewAll?"all":"mine"});
  const [historyQuery,setHistoryQuery]=useState(""),[offset,setOffset]=useState(0),[pageSize,setPageSize]=useState(20);
  const [selectedRun,setSelectedRun]=useState<Run|null>(null),[downloadingId,setDownloadingId]=useState(""),[preview,setPreview]=useState<{runId:string;activityId:string;fileName:string;confirmCrossUser?:boolean}|null>(null),[testingError,setTestingError]=useState<{summary:string;technical:string;suggestion:string}|null>(null),[reprocessingId,setReprocessingId]=useState("");
  const confirmCrossUser=(run:Run,action:string)=>{
    if(!run.operator_id||run.operator_id===state.user?.id)return true;
    if(!canViewAll){setError("Anda tidak berwenang mengakses History pengguna lain.");return false;}
    return window.confirm(`${action} milik ${operatorLabel(run).text}. Tindakan akan dicatat pada audit log. Lanjutkan?`);
  };
  const retryLock=useRef(false);
  const formLocked=running||refreshing||!!reprocessingId;
  useEffect(()=>{
    if(!selectedRun&&!testingError)return;
    function onKey(event:KeyboardEvent){
      if(event.key!=="Escape"||running)return;
      if(preview){setPreview(null);return;}
      setSelectedRun(null);setTestingError(null);
    }
    window.addEventListener("keydown",onKey);
    return ()=>window.removeEventListener("keydown",onKey);
  },[selectedRun,testingError,preview,running]);
  const historyData=useHistory(api,historyRange,"simulator",historyQuery,offset,pageSize,state.runs,historyFilters);
  const applyFocus=useCallback((next:WorkspaceFocus)=>{setHistoryRange(next.range);setHistoryFilters(current=>({...current,...next.filters}));setOffset(0);},[]);
  const opened=useHistoryFocus(focus,"Client Simulator",applyFocus);
  useFocusedRun(opened.pendingRunId,opened.stamp,historyData.runs,historyData.loading,api,setSelectedRun);

  function defaultsFrom(p:Item|undefined,s:Item|undefined){
    return {
      partnerId:headerFrom(p,s,"partnerId"),
      externalId:fieldValue(s,"externalId"),
      deviceId:headerFrom(p,s,"deviceId"),
      channelId:headerFrom(p,s,"channelId"),
      body:fieldValue(s,"defaultBody")||fieldValue(s,"requestBody")||"{}",
    };
  }
  const masterDefaults=defaultsFrom(provider,serviceId?service:undefined);
  const shownPartnerId=headerTouched.partnerId?partnerId:masterDefaults.partnerId;
  const shownExternalId=headerTouched.externalId?externalId:masterDefaults.externalId;
  const shownDeviceId=headerTouched.deviceId?deviceId:masterDefaults.deviceId;
  const shownChannelId=headerTouched.channelId?channelId:masterDefaults.channelId;
  const shownBody=headerTouched.body?body:masterDefaults.body;
  function applyTimestampDefaults(p:Item|undefined){
    const cfg=object(p?.data.timestampConfig)?p!.data.timestampConfig as {offsetMinutes?:number;includeMillis?:boolean}:{};
    const millis=cfg.includeMillis===true;
    const offset=Number(cfg.offsetMinutes??420);
    setIncludeMillis(millis);
    setTimestamp(()=>buildTimestamp(offset,millis,new Date(Date.now()+120_000)));
  }
  function loadDefaults(p:Item|undefined,s:Item|undefined){
    const next=defaultsFrom(p,s);
    applyTimestampDefaults(p);
    setPartnerId(next.partnerId);
    setExternalId(next.externalId);
    setDeviceId(next.deviceId);
    setChannelId(next.channelId);
    setBody(next.body);
    appliedDefaults.current=next;
    setHeaderTouched({partnerId:false,deviceId:false,channelId:false,externalId:false,body:false});
    setCustomDraft({
      scenarioName:s?.name?`Lainnya - ${s.name}`:"Lainnya",
      method:value(s,"method")||"POST",
      path:value(s,"path")||value(s,"serviceUrl")||"",
      expectedHttpStatus:String(s?.data.expectedHttpStatus??""),
      expectedCode:String(s?.data.expectedCode??s?.data.expectedSnapCode??""),
      expectedMessage:String(s?.data.expectedMessage??""),
    });
  }
  function resetRequest(){
    if(running)return;
    setScenarioId("");setScenarioAttempted(false);setConfirmDuplicate(false);loadDefaults(provider,service);
  }
  function snapUserLabel(user:Item){
    const name=user.name.trim().replace(/\s*\([^)]*@[^)]*\)\s*/g,"").trim();
    if(name&&!name.includes("@"))return name;
    return "Nama User SNAP belum diisi";
  }

  function pollProgress(id:string) {
    let active=true, busy=false, failures=0, lastUpdate="";
    setProgressWarning("");
    const timer=window.setInterval(async()=>{
      if(!active||busy)return;
      busy=true;
      try{
        const next=await api("getProgress",{id}) as unknown as TestProgress;
        if(!active)return;
        failures=0;
        lastUpdate=new Date().toLocaleTimeString("id-ID",{timeZone:"Asia/Jakarta"});
        setProgress(next);
        setProgressWarning("");
      }catch{
        if(active && ++failures>=3)setProgressWarning("Koneksi progres terganggu. "+(lastUpdate?"Pembaruan terakhir "+lastUpdate+" WIB.":"Menunggu pembaruan pertama."));
      }finally{busy=false;}
    },700);
    return ()=>{active=false;window.clearInterval(timer);};
  }

  async function syncResult(id:string) {
    historyData.refresh();
    try {
      await reload();
      setSyncRunId("");
    } catch {
      setSyncRunId(id);
    }
  }

  async function run(event:FormEvent){
    event.preventDefault();
    if(formLocked||busy)return;
    setScenarioAttempted(true);
    const nextErrors:Record<string,string>={};
    if(!snapUserId)nextErrors.snapUserId="Pilih User SNAP terlebih dahulu.";
    if(!providerId||!provider)nextErrors.providerId="Pilih Penyedia Client Simulator terlebih dahulu.";
    if(!serviceId||!service)nextErrors.serviceId="Pilih API Service terlebih dahulu.";
    const chosen=clientSimulatorScenario(scenarioId);
    if(!chosen)nextErrors.scenarioId="Pilih skenario pengujian terlebih dahulu.";
    if(chosen?.id==="DUPLICATE_EXTERNAL_ID"&&!confirmDuplicate)nextErrors.confirmDuplicate="Konfirmasi diperlukan sebelum baseline bank dan uji duplikat lewat ASPI.";
    const scenarioLabel=chosen?.id==="CUSTOM"?(customDraft.scenarioName.trim()||chosen.label):chosen?.label??"";
    if(provider&&service&&chosen){
      try{buildClientSimulatorServiceName(provider.name,service.name,scenarioLabel);}catch(error){nextErrors.scenarioId=thrownMessage(error);}
    }
    if(chosen?.id==="CUSTOM"){
      const method=(customDraft.method||"POST").toUpperCase();
      const path=customDraft.path.trim();
      const http=Number(customDraft.expectedHttpStatus);
      if(!customDraft.scenarioName.trim())nextErrors.customScenarioName="Nama Skenario wajib diisi.";
      if(!["GET","POST","PUT","PATCH","DELETE","HEAD"].includes(method))nextErrors.customMethod="Method HTTP tidak valid.";
      if(!path.startsWith("/")||path.startsWith("//"))nextErrors.customPath="Service Endpoint harus diawali /.";
      if(!(Number.isInteger(http)&&http>=100&&http<=599))nextErrors.customHttp="Expected HTTP Status wajib 100-599.";
      if(customDraft.expectedCode.trim()&&!/^\d{7}$/.test(customDraft.expectedCode.trim()))nextErrors.customCode="Expected SNAP Code harus 7 digit.";
    }
    if(provider){
      if(!shownChannelId.trim())nextErrors.channelId="CHANNEL-ID wajib diisi. Form ASPI mengirim header ini.";
      if(!shownDeviceId.trim())nextErrors.deviceId="X-DEVICE-ID wajib diisi. Bank Sumut menolak request tanpa header ini.";
      if(!shownPartnerId.trim())nextErrors.partnerId="X-PARTNER-ID wajib diisi pada penyedia atau API Service.";
    }
    if(service&&shownBody.trim()){
      try{JSON.parse(shownBody);}catch{nextErrors.body="Request Body harus berupa JSON yang valid.";}
    }
    if(Object.keys(nextErrors).length){setFieldErrors(nextErrors);setError("");return;}
    if(!chosen)return;
    setFieldErrors({});
    const progressId=crypto.randomUUID();
    progressIdRef.current=progressId;
    setBusy(true);setRunning(true);setProgressKind("test");setResultId(null);setError("");setProgress({status:"queued",stage:"preparing",steps:[]});
    const stopPolling=pollProgress(progressId);
    try{
      const response=await api("runClientSimulator",{
        progressId,providerId,serviceId,snapUserId,scenarioId,confirmDuplicateExternalId:confirmDuplicate,
        overrides:{
          partnerId:shownPartnerId,externalId:shownExternalId,deviceId:shownDeviceId,channelId:shownChannelId,body:shownBody,timestamp,includeMillis,offsetMinutes,
          regenerateExternalId:scenarioId!=="DUPLICATE_EXTERNAL_ID"&&!shownExternalId.trim(),
          ...(chosen.id==="CUSTOM"?{
            scenarioName:scenarioLabel,
            method:customDraft.method.toUpperCase(),
            path:customDraft.path.trim(),
            expectedHttpStatus:Number(customDraft.expectedHttpStatus),
            expectedCode:customDraft.expectedCode.trim()||null,
            expectedMessage:customDraft.expectedMessage.trim()||null,
          }:{}),
        },
      });
      stopPolling();
      try{setProgress(await api("getProgress",{id:progressId}) as unknown as TestProgress);}catch{/* the modal already has the last poll */}
      setNotice(`${String(response.activityName??"Client Simulator")} · ${String(response.status??"")} · PDF ${response.pdfReady?"tersimpan":"belum tersimpan"}`);
      setResultId(String(response.id??""));
      await syncResult(String(response.id));
    }catch(e){
      stopPolling();
      try{setProgress(await api("getProgress",{id:progressId}) as unknown as TestProgress);}catch{/* keep the last visible log */}
      setError((e as Error).message);
    }finally{stopPolling();setRunning(false);setBusy(false);}
  }

  async function refreshPage(){
    if(running||refreshing||reprocessingId)return;
    setRefreshing(true);setResultId(null);setSelectedRun(null);setTestingError(null);setError("");setNotice("");
    try{
      // Reload Master Data + History + PDF status. Never re-run the API request.
      const next=await fetchState();
      await reload();
      historyData.refresh();
      const nextProvider=next.records.find(item=>item.id===providerId&&item.kind==="sim_provider");
      const nextService=next.records.find(item=>item.id===serviceId&&item.kind==="sim_service"&&item.parentId===providerId);
      if(nextProvider){
        applyTimestampDefaults(nextProvider);
        const nextDefaults=defaultsFrom(nextProvider,nextService);
        if(!headerTouched.partnerId||partnerId===appliedDefaults.current.partnerId)setPartnerId(nextDefaults.partnerId);
        if(!headerTouched.externalId||externalId===appliedDefaults.current.externalId)setExternalId(nextDefaults.externalId);
        if(!headerTouched.deviceId||deviceId===appliedDefaults.current.deviceId)setDeviceId(nextDefaults.deviceId);
        if(!headerTouched.channelId||channelId===appliedDefaults.current.channelId)setChannelId(nextDefaults.channelId);
        if(!headerTouched.body||body===appliedDefaults.current.body)setBody(nextDefaults.body);
        appliedDefaults.current=nextDefaults;
      }
    }finally{setRefreshing(false);}
  }

  const joinEndpoint=(baseRaw:string,pathRaw:string)=>{
    const base=baseRaw.trim().replace(/\/$/,"");
    const path=pathRaw.trim();
    if(!path)return base||"-";
    if(/^https?:\/\//i.test(path))return path;
    if(!base)return path;
    return `${base}${path.startsWith("/")?path:`/${path}`}`;
  };
  const accessTokenUri=provider?joinEndpoint(value(provider,"baseUrl"),value(provider,"accessTokenUrl")||"/api/v1.0/access-token/b2b"):"-";
  const serviceUri=provider&&service?joinEndpoint(value(provider,"baseUrl"),value(service,"path")||value(service,"serviceUrl")):"-";

  function countsOf(run:Run){return pdfCountsOf(run);}
  function officialActivity(value:string){return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)||/^\d{4,18}$/.test(value);}
  function pendingEvidence(run:Run){return pdfsOf(run).filter(item=>officialActivity(item.activityId)&&!item.pdfReady);}
  async function retryEvidence(run:Run,activityId:string){
    if(retryLock.current||running||!!reprocessingId||!officialActivity(activityId))return;
    if(!confirmCrossUser(run,"Proses ulang bukti"))return;
    retryLock.current=true;
    const progressId=crypto.randomUUID();
    progressIdRef.current=progressId;
    setProgressKind("evidence");
    setSelectedRun(null);setPreview(null);setTestingError(null);setError("");setNotice("");
    setReprocessingId(`${run.id}:${activityId}`);
    setProgress({status:"queued",stage:"pdf_reprocessing",steps:[]});
    const stopPolling=pollProgress(progressId);
    try{
      const result=await api("retryAspiEvidence",{id:run.id,activityId,progressId,confirmCrossUser:run.operator_id!==state.user?.id});
      stopPolling();
      try{setProgress(await api("getProgress",{id:progressId}) as unknown as TestProgress);}catch{/* keep the last poll */}
      const stored=Number(result.stored??0),required=Number(result.required??0);
      if(result.status==="CANCELLED")setNotice("Pengambilan bukti dibatalkan. Transaksi tidak dikirim ulang.");
      else setNotice(result.status==="FAILED"?`PDF ${stored}/${required} tersimpan. Status tetap FAILED karena validasi sebelumnya gagal.`:`Bukti PDF ${stored}/${required}. Status pengujian tetap ${String(result.status??run.status)}. Transaksi tidak dikirim ulang.`);
      await syncResult(run.id);
    }catch(error){
      const message=(error as Error).message;
      let logged=false;
      try{const current=await api("getProgress",{id:progressId}) as unknown as TestProgress;setProgress(current);logged=current.steps.length>0;}catch{logged=false;}
      if(!logged)setProgress(current=>({status:"failed",stage:"finished",steps:[...(current?.steps??[]),{stage:"pdf_reprocessing",status:"failed",detail:message,at:new Date().toISOString()}]}));
      setError(message);
    }finally{stopPolling();retryLock.current=false;setReprocessingId("");}
  }
  function pdfsOf(run:Run){
    const request=object(run.request)?run.request:null;
    return request&&Array.isArray(request.aspiActivities)?request.aspiActivities.filter(object).map(item=>({activityId:String(item.activityId??""),service:String(item.service??"ASPI"),fileName:evidencePdfFilenameForRun(request,item),pdfReady:item.pdfReady===true})).filter(item=>item.activityId):[];
  }
  async function downloadPdf(run:Run,activityId:string,fileName:string){
    if(!confirmCrossUser(run,"Unduh PDF"))return;
    setDownloadingId(`${run.id}:${activityId}`);setError("");
    try{
      const response=await fetch("/api/autosnap",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"downloadAspiActivityPdf",id:run.id,activityId,confirmCrossUser:run.operator_id!==state.user?.id}),signal:AbortSignal.timeout(1000000)});
      if(!response.ok){const error=await response.json().catch(()=>({error:`HTTP ${response.status}`}));throw Error(String(error.error));}
      const type=response.headers.get("content-type")??"";
      if(/json|html/i.test(type))throw Error("File yang diterima bukan PDF resmi ASPI yang valid.");
      const bytes=new Uint8Array(await response.arrayBuffer());
      const header=String.fromCharCode(...bytes.slice(0,5));
      if(bytes.length<5||header!=="%PDF-")throw Error("File yang diterima bukan PDF resmi ASPI yang valid.");
      const blob=new Blob([bytes],{type:"application/pdf"}),url=URL.createObjectURL(blob),link=document.createElement("a");
      link.href=url;link.download=fileName;document.body.appendChild(link);link.click();link.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),60000);
    }catch(e){setError((e as Error).message);}finally{setDownloadingId("");}
  }
  function openPdfPreview(run:Run,activityId:string,fileName:string){
    if(!confirmCrossUser(run,"Preview PDF"))return;
    setPreview({runId:run.id,activityId,fileName,confirmCrossUser:run.operator_id!==state.user?.id});
  }
  function downloadJson(run:Run){
    const blob=new Blob([JSON.stringify({request:run.request,response:run.response},null,2)],{type:"application/json"});
    const url=URL.createObjectURL(blob);
    const a=document.createElement("a");a.href=url;a.download=`${String(object(run.request)?run.request.activityName??run.id:run.id)}.json`;a.click();URL.revokeObjectURL(url);
  }

  const selectedScenario=clientSimulatorScenario(scenarioId);
  let aspiServiceName="";
  let scenarioError="";
  const scenarioLabel=selectedScenario?.id==="CUSTOM"?(customDraft.scenarioName.trim()||selectedScenario.label):selectedScenario?.label??"";
  if(provider&&service&&selectedScenario){
    try{aspiServiceName=buildClientSimulatorServiceName(provider.name,service.name,scenarioLabel);}catch(error){scenarioError=thrownMessage(error);}
  }else if(scenarioAttempted&&!selectedScenario)scenarioError="Pilih skenario pengujian terlebih dahulu.";
  const expectation=selectedScenario&&service?presentScenarioExpectation(selectedScenario.id,service.data,selectedScenario.id==="CUSTOM"?customDraft:null):null;
  const historyRuns=historyData.runs.filter(r=>r.mode==="client_sim");
  // Session-only: Hasil Testing never falls back to History.
  const latest=resultId?historyRuns.find(run=>run.id===resultId)??(recoveredRun?.id===resultId?recoveredRun:null)??state.runs.find(run=>run.id===resultId&&run.mode==="client_sim")??null:null;
  return <div className="testing-page">
    <form className="card test-form" noValidate onSubmit={run}>
      <div className="section-header"><div><h2>Form Testing</h2></div><IconButton action="refresh" busy={refreshing} disabled={formLocked} onClick={()=>refreshPage().catch(error=>setError((error as Error).message))} label={refreshing?"Memuat...":"Refresh"}/></div>
      <div className="form-grid">
        <label className="form-field"><span>User SNAP *</span><select required aria-label="User SNAP" aria-invalid={fieldErrors.snapUserId?true:undefined} disabled={formLocked} value={snapUserId} onChange={e=>{setSnapUserId(e.target.value);clearFieldError("snapUserId");}}><option value="">Pilih User SNAP</option>{snapUsers.map(user=><option key={user.id} value={user.id}>{snapUserLabel(user)}</option>)}</select>{fieldErrors.snapUserId&&<small className="field-error" role="alert">{fieldErrors.snapUserId}</small>}</label>
        <label className="form-field"><span>Penyedia Client Simulator *</span><select required aria-label="Penyedia Client Simulator" aria-invalid={fieldErrors.providerId?true:undefined} disabled={formLocked} value={providerId} onChange={e=>{const id=e.target.value;const nextProvider=providers.find(x=>x.id===id);setProviderId(id);setServiceId("");loadDefaults(nextProvider,undefined);clearFieldError("providerId");clearFieldError("serviceId");clearFieldError("channelId");clearFieldError("deviceId");clearFieldError("partnerId");}}><option value="">Pilih penyedia</option>{providers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>{fieldErrors.providerId&&<small className="field-error" role="alert">{fieldErrors.providerId}</small>}</label>
        <label className="form-field"><span>API Service *</span><select required aria-label="API Service" aria-invalid={fieldErrors.serviceId?true:undefined} disabled={formLocked||!providerId||!services.length} value={serviceId} onChange={e=>{const id=e.target.value;const nextProvider=providers.find(x=>x.id===providerId);const nextService=services.find(s=>s.id===id);setServiceId(id);loadDefaults(nextProvider,nextService);clearFieldError("serviceId");clearFieldError("body");}}><option value="">{services.length?"Pilih service":"Belum ada service"}</option>{services.map(s=><option key={s.id} value={s.id}>{s.name} - {value(s,"method")||"POST"} {value(s,"path")||value(s,"serviceUrl")}</option>)}</select>{fieldErrors.serviceId&&<small className="field-error" role="alert">{fieldErrors.serviceId}</small>}</label>
        <label className="form-field"><span>Skenario Pengujian *</span><select aria-required="true" aria-label="Skenario Pengujian" aria-invalid={(fieldErrors.scenarioId||scenarioError)?true:undefined} disabled={formLocked} value={scenarioId} onChange={e=>{const next=e.target.value;setScenarioId(next);setConfirmDuplicate(false);clearFieldError("scenarioId");clearFieldError("confirmDuplicate");if(next==="CUSTOM"){loadDefaults(provider,service);}}}>
          <option value="">Pilih Skenario</option>
          {CLIENT_SIMULATOR_SCENARIOS.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
        </select>{(fieldErrors.scenarioId||scenarioError)&&<small className="field-error" role="alert">{fieldErrors.scenarioId||scenarioError}</small>}</label>
        <label className="form-field wide">
          <span>Nama layanan di portal ASPI</span>
          <input readOnly aria-label="Nama layanan di portal ASPI" value={aspiServiceName} placeholder="Terisi otomatis setelah penyedia, API Service, dan skenario dipilih"/>
          <small className="helper">Dipakai untuk mencocokkan hasil di portal ASPI. Nama disusun otomatis dari pilihan di atas.</small>
        </label>
      </div>
      {provider&&!services.length&&<p className="helper">Penyedia ini belum mempunyai API Service. Tambahkan lewat Master Data → Detail Penyedia.{onOpenMasterData&&<> <Button variant="text" onClick={()=>onOpenMasterData(provider.id)}>Buka Detail Penyedia</Button></>}</p>}
      {scenarioId==="CUSTOM"&&service&&<>
        <h3>Konfigurasi lainnya</h3>
        <div className="form-grid">
          <div className="form-row-name-code">
            <label className="form-field"><span>Nama Skenario *</span><input aria-label="Nama Skenario" aria-invalid={fieldErrors.customScenarioName?true:undefined} disabled={formLocked} maxLength={120} value={customDraft.scenarioName} onChange={e=>{setCustomDraft(old=>({...old,scenarioName:e.target.value}));clearFieldError("customScenarioName");}}/>{fieldErrors.customScenarioName&&<small className="field-error" role="alert">{fieldErrors.customScenarioName}</small>}</label>
            <label className="form-field"><span>Expected HTTP Status *</span><input aria-label="Expected HTTP Status Lainnya" aria-invalid={fieldErrors.customHttp?true:undefined} inputMode="numeric" maxLength={3} disabled={formLocked} value={customDraft.expectedHttpStatus} onChange={e=>{setCustomDraft(old=>({...old,expectedHttpStatus:e.target.value}));clearFieldError("customHttp");}} placeholder="200"/>{fieldErrors.customHttp&&<small className="field-error" role="alert">{fieldErrors.customHttp}</small>}</label>
          </div>
          <div className="form-row-method-url">
            <label className="form-field"><span>HTTP Method *</span><select aria-label="HTTP Method Lainnya" aria-invalid={fieldErrors.customMethod?true:undefined} disabled={formLocked} value={customDraft.method} onChange={e=>{setCustomDraft(old=>({...old,method:e.target.value}));clearFieldError("customMethod");}}><option>GET</option><option>POST</option><option>PUT</option><option>PATCH</option><option>DELETE</option><option>HEAD</option></select>{fieldErrors.customMethod&&<small className="field-error" role="alert">{fieldErrors.customMethod}</small>}</label>
            <label className="form-field"><span>Service Endpoint *</span><input aria-label="Service Endpoint Lainnya" aria-invalid={fieldErrors.customPath?true:undefined} disabled={formLocked} value={customDraft.path} onChange={e=>{setCustomDraft(old=>({...old,path:e.target.value}));clearFieldError("customPath");}} placeholder="/api/v1.0/..."/>{fieldErrors.customPath&&<small className="field-error" role="alert">{fieldErrors.customPath}</small>}</label>
          </div>
          <OptionalFields title="Ekspektasi body opsional">
          <label className="form-field field-compact"><span>Expected SNAP Code</span><input aria-label="Expected SNAP Code Lainnya" aria-invalid={fieldErrors.customCode?true:undefined} inputMode="numeric" maxLength={7} disabled={formLocked} value={customDraft.expectedCode} onChange={e=>{setCustomDraft(old=>({...old,expectedCode:e.target.value}));clearFieldError("customCode");}} placeholder="200xxxx"/>{fieldErrors.customCode&&<small className="field-error" role="alert">{fieldErrors.customCode}</small>}</label>
          <label className="form-field wide"><span>Expected Response Message</span><input aria-label="Expected Response Message Lainnya" disabled={formLocked} value={customDraft.expectedMessage} onChange={e=>setCustomDraft(old=>({...old,expectedMessage:e.target.value}))}/></label>
          </OptionalFields>
        </div>
      </>}
      {expectation&&scenarioId!=="CUSTOM"&&<section aria-label="Expected Result"><h3>Expected Result</h3><dl className="expected-result"><div><dt>HTTP Status</dt><dd>{expectation.http}</dd></div><div><dt>SNAP Code</dt><dd>{expectation.code||`${expectation.pattern} · opsional`}</dd></div><div><dt>Response Message</dt><dd>{expectation.message||"-"}</dd></div></dl><p className="helper">{selectedScenario?selectedScenario.summary:"Pilih skenario pengujian terlebih dahulu."}</p></section>}
      {expectation&&scenarioId==="CUSTOM"&&<section aria-label="Expected Result"><h3>Expected Result</h3><dl className="expected-result"><div><dt>HTTP Status</dt><dd>{expectation.http??"-"}</dd></div><div><dt>SNAP Code</dt><dd>{expectation.code||"opsional"}</dd></div><div><dt>Response Message</dt><dd>{expectation.message||"-"}</dd></div></dl><p className="helper">{selectedScenario?.summary}</p></section>}
      {!selectedScenario&&<p className="helper">Pilih skenario pengujian terlebih dahulu.</p>}
      {provider&&<>
        <h3>Konfigurasi request</h3>
        <div className="form-grid">
          <label className="form-field"><span>Access Token URI</span><input readOnly value={accessTokenUri}/></label>
          <label className="form-field"><span>Service URI</span><input readOnly aria-label="Service URI" value={scenarioId==="CUSTOM"?(provider&&customDraft.path?`${value(provider,"baseUrl").replace(/\/$/,"")}${customDraft.path}`:"Isi Service Endpoint di atas"):(service?serviceUri:"Pilih API Service")}/></label>
          <OptionalFields title="Override header dan timestamp">
          <div className="timestamp-field wide">
            <label className="form-field"><span>X-TIMESTAMP</span><input disabled={formLocked} value={timestamp} onChange={e=>setTimestamp(e.target.value)} spellCheck={false}/></label>
            <div className="timestamp-controls">
              <div className="timestamp-buttons">
                <Button variant="secondary" size="sm" disabled={formLocked} onClick={()=>setTimestamp(t=>{try{const d=Date.parse(t);return buildTimestamp(offsetMinutes,includeMillis,new Date((Number.isFinite(d)?d:Date.now())-60_000));}catch{return buildTimestamp(offsetMinutes,includeMillis,new Date(Date.now()-60_000));}})}>-1 Menit</Button>
                <Button variant="secondary" size="sm" disabled={formLocked} onClick={()=>setTimestamp(t=>{const d=Date.parse(t);return buildTimestamp(offsetMinutes,includeMillis,new Date((Number.isFinite(d)?d:Date.now())+60_000));})}>+1 Menit</Button>
                <IconButton action="reset" size="sm" label="Reset timestamp ke waktu sekarang" disabled={formLocked} onClick={()=>setTimestamp(buildTimestamp(offsetMinutes,includeMillis,new Date(Date.now()+120_000)))} />
              </div>
              <label className="timestamp-millis"><input type="checkbox" disabled={formLocked} checked={includeMillis} onChange={e=>{setIncludeMillis(e.target.checked);setTimestamp(buildTimestamp(offsetMinutes,e.target.checked,new Date(Date.now()+120_000)));}}/><span>Milidetik</span></label>
            </div>
          </div>

          <label className="form-field"><span>X-PARTNER-ID</span><input aria-label="X-PARTNER-ID" aria-invalid={fieldErrors.partnerId?true:undefined} disabled={formLocked} value={shownPartnerId} onChange={e=>{setHeaderTouched(old=>({...old,partnerId:true}));setPartnerId(e.target.value);clearFieldError("partnerId");}}/>{fieldErrors.partnerId&&<small className="field-error" role="alert">{fieldErrors.partnerId}</small>}</label>
          <label className="form-field"><span>X-EXTERNAL-ID</span><input aria-label="X-EXTERNAL-ID" readOnly={scenarioId==="DUPLICATE_EXTERNAL_ID"} disabled={formLocked||scenarioId==="DUPLICATE_EXTERNAL_ID"} value={scenarioId==="DUPLICATE_EXTERNAL_ID"?"Dibuat otomatis saat dijalankan":shownExternalId} onChange={e=>{setHeaderTouched(old=>({...old,externalId:true}));setExternalId(e.target.value);}} placeholder="Kosongkan untuk generate otomatis" title={scenarioId==="DUPLICATE_EXTERNAL_ID"?"Baseline bank lalu request ASPI memakai External ID yang sama.":undefined}/></label>
          <label className="form-field"><span>X-DEVICE-ID</span><input aria-label="X-DEVICE-ID" aria-invalid={fieldErrors.deviceId?true:undefined} disabled={formLocked} value={shownDeviceId} onChange={e=>{setHeaderTouched(old=>({...old,deviceId:true}));setDeviceId(e.target.value);clearFieldError("deviceId");}}/>{fieldErrors.deviceId&&<small className="field-error" role="alert">{fieldErrors.deviceId}</small>}</label>
          <label className="form-field field-compact"><span>CHANNEL-ID</span><input aria-label="CHANNEL-ID" aria-invalid={fieldErrors.channelId?true:undefined} disabled={formLocked} value={shownChannelId} onChange={e=>{setHeaderTouched(old=>({...old,channelId:true}));setChannelId(e.target.value);clearFieldError("channelId");}}/>{fieldErrors.channelId&&<small className="field-error" role="alert">{fieldErrors.channelId}</small>}</label>
          </OptionalFields>
          {service&&<label className="form-field wide"><span>Request Body (JSON)</span><textarea className="code-editor" aria-label="Request Body (JSON)" aria-invalid={fieldErrors.body?true:undefined} rows={8} spellCheck={false} disabled={formLocked} value={shownBody} onChange={e=>{setHeaderTouched(old=>({...old,body:true}));setBody(e.target.value);clearFieldError("body");}}/>{fieldErrors.body&&<small className="field-error" role="alert">{fieldErrors.body}</small>}</label>}
        </div>
        {scenarioId==="DUPLICATE_EXTERNAL_ID"&&<div className="wide"><label className="check-row"><input type="checkbox" checked={confirmDuplicate} disabled={formLocked} onChange={e=>{setConfirmDuplicate(e.target.checked);clearFieldError("confirmDuplicate");}}/><span>Konfirmasi *<small className="helper">Satu baseline ke bank, lalu satu request ASPI dengan External ID yang sama.</small></span></label>{fieldErrors.confirmDuplicate&&<small className="field-error" role="alert">{fieldErrors.confirmDuplicate}</small>}</div>}
        {(scenarioId==="INVALID_ACCESS_TOKEN"||scenarioId==="INVALID_SIGNATURE"||scenarioId==="UNKNOWN_CLIENT")&&<p className="helper">Mutasi hanya pada request API Service.</p>}
      </>}
      {(fieldErrors.partnerId||fieldErrors.deviceId||fieldErrors.channelId)&&<p className="field-error" role="alert">{[fieldErrors.partnerId,fieldErrors.deviceId,fieldErrors.channelId].filter(Boolean).join(" ")}</p>}
      <div className="form-actions"><IconButton action="reset" label="Reset Body" disabled={formLocked||busy} onClick={()=>{resetRequest();clearFieldError("body");}} /><IconButton action="run" type="submit" busy={busy||!!reprocessingId} disabled={formLocked||busy} label="Jalankan Testing" /></div>
      {!snapUsers.length&&<p className="helper">Belum ada User SNAP. Tambahkan di Master Data beserta email dan password portal ASPI.</p>}
      {!providers.length&&<p className="helper">Belum ada Penyedia. Tambahkan di Master Data → Penyedia Client Simulator.</p>}
    </form>

    <ResultSummary latest={latest} notice={<EvaluationNotice run={latest}/>} actions={latest?<div className="inline-actions">
        <IconButton action="detail" size="sm" onClick={()=>setSelectedRun(latest)}/>
        {pdfsOf(latest).some(item=>item.pdfReady)&&<IconButton action="preview" size="sm" onClick={()=>{const evidence=pdfsOf(latest).find(item=>item.pdfReady);if(evidence)openPdfPreview(latest,evidence.activityId,evidence.fileName);}}/>}
        {pendingEvidence(latest).map(item=><Button variant="secondary" size="sm" key={item.activityId} busy={reprocessingId===`${latest.id}:${item.activityId}`} disabled={formLocked||reprocessingId===`${latest.id}:${item.activityId}`} onClick={()=>void retryEvidence(latest,item.activityId)}>Proses Ulang Bukti</Button>)}
      </div>:undefined}/>

    {syncRunId&&<p role="status">Hasil run {syncRunId} sudah tersimpan. Pembaruan tampilan gagal. <Button variant="text" onClick={async()=>{
      try{
        const {run}=await api("getRun",{id:syncRunId});
        setRecoveredRun(run as Run);
        setSelectedRun(run as Run);
        setSyncRunId("");
        historyData.refresh();
      }catch(error){setError("Hasil tersimpan belum dapat dimuat. "+(error as Error).message);}
    }}>Muat ulang hasil</Button></p>}
    {progress&&<TestingProgress connectionWarning={progressWarning} product="Client Simulator" kind={progressKind} progress={progress} running={running||!!reprocessingId} formReady={!running&&!reprocessingId} onCancel={async()=>{await api("cancelRun",{id:progressIdRef.current});}} onClose={()=>setProgress(null)} onRetryEvidence={undefined}/>}

    <section className="card history-card">
      <div className="section-header"><div><h2>History Testing</h2></div>
        <HistoryToolbar query={historyQuery} onQuery={value=>{setHistoryQuery(value);setOffset(0);}} loading={historyData.loading} placeholder="Cari penyedia, service, status..."/>
      </div>
      <HistoryFilter value={historyRange} onChange={range=>{setHistoryRange(range);setOffset(0);}} filters={historyFilters} onFiltersChange={next=>{setHistoryFilters(next);setOffset(0);}} isAdmin={canViewAll} pageSize={pageSize} pageSizeBusy={historyData.loading} onPageSizeChange={size=>{setPageSize(size);setOffset(0);}}/>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="History Testing Client Simulator" aria-busy={historyData.loading}><table><thead><tr><th>WAKTU</th>{canViewAll&&<th>PELAKSANA</th>}<th>SERVICE / PENYEDIA</th><th>STATUS</th><th>HTTP / PDF</th><th>DURASI</th><th>AKSI</th></tr></thead>
        <tbody>{historyRuns.map(run=>{
          const name=object(run.request)?String(run.request.activityName??""):"";
          const pdf=countsOf(run);
          const evidence=pdfsOf(run).find(item=>item.pdfReady&&officialActivity(item.activityId));
          return <tr key={run.id}>
            <td>{new Date(run.created_at).toLocaleString("id-ID",{timeZone:"Asia/Jakarta"})}</td>
            {canViewAll&&<td>{run.operator?.name??"-"}</td>}
            <td>{name||run.notes||run.id}<span className="cell-caption">{pdfsOf(run).filter(item=>officialActivity(item.activityId)).map(item=>item.activityId).join(", ")||(run.mode==="client_sim"?"Activity ID belum tersedia":run.mode)}</span></td>
            <td><span className={`status-badge ${run.status.toLowerCase()}`}>{run.status}</span>{pdf.required>0&&pdf.ready<pdf.required&&<span className="cell-caption">Bukti belum lengkap</span>}</td>
            <td>{run.http_status??"-"} / {pdf.required?`${pdf.ready}/${pdf.required}`:"-"}</td>
            <td>{run.duration_ms??0} ms</td>
            <td><div className="inline-actions">
              <IconButton action="detail" size="sm" onClick={()=>setSelectedRun(run)}/>
              {evidence&&<IconButton action="preview" size="sm" disabled={!!downloadingId} onClick={()=>openPdfPreview(run,evidence.activityId,evidence.fileName)}/>}
              {evidence&&<IconButton action="download" size="sm" busy={downloadingId===`${run.id}:${evidence.activityId}`} disabled={downloadingId===`${run.id}:${evidence.activityId}`} onClick={()=>void downloadPdf(run,evidence.activityId,evidence.fileName)} label={downloadingId===`${run.id}:${evidence.activityId}`?"Mengunduh...":"Download PDF"}/>}
              {pendingEvidence(run).map(item=><Button variant="secondary" size="sm" key={item.activityId} busy={reprocessingId===`${run.id}:${item.activityId}`} disabled={running||reprocessingId===`${run.id}:${item.activityId}`} onClick={()=>void retryEvidence(run,item.activityId)}>Proses Ulang Bukti</Button>)}
            </div></td>
          </tr>;
        })}</tbody>
      </table>{!historyRuns.length&&<p className="empty-note">{historyData.loading?"Memuat history…":"Belum ada history yang cocok."}</p>}</div>
      <HistoryPager offset={offset} pageSize={pageSize} total={historyData.total} loading={historyData.loading} onOffset={setOffset}/>
    </section>

    {preview&&<PdfPreview runId={preview.runId} activityId={preview.activityId} fileName={preview.fileName} confirmCrossUser={preview.confirmCrossUser===true} onClose={()=>setPreview(null)}/>}
    {testingError&&<div className="modal-backdrop error-layer"><section className="card edit-modal error-dialog" role="alertdialog" aria-modal="true" aria-labelledby="sim-error-title"><div className="modal-header"><ModalBackButton onClick={()=>setTestingError(null)}/><div><h2 id="sim-error-title">{testingError.summary}</h2></div><button type="button" className="close-button" aria-label="Tutup dialog" title="Tutup dialog" onClick={()=>setTestingError(null)}><UiIcon name="close"/></button></div><div className="modal-body"><dl><div><dt>Penjelasan</dt><dd>{testingError.technical}</dd></div><div><dt>Saran</dt><dd>{testingError.suggestion}</dd></div></dl></div><div className="modal-footer"><Button variant="secondary" onClick={()=>setTestingError(null)}>Tutup</Button></div></section></div>}
    {selectedRun&&<ClientSimulatorDetailModal
      run={selectedRun}
      running={running}
      reprocessingId={reprocessingId}
      downloadingId={downloadingId}
      onClose={()=>setSelectedRun(null)}
      onRetryEvidence={(activityId)=>void retryEvidence(selectedRun,activityId)}
      onPreview={(activityId,fileName)=>openPdfPreview(selectedRun,activityId,fileName)}
      onDownloadPdf={(activityId,fileName)=>void downloadPdf(selectedRun,activityId,fileName)}
      onDownloadJson={()=>downloadJson(selectedRun)}
      pdfs={pdfsOf(selectedRun)}
      pending={pendingEvidence(selectedRun)}
      counts={countsOf(selectedRun)}
      officialActivity={officialActivity}
    />}
  </div>;
}


function ClientSimulatorDetailModal({run,running,reprocessingId,downloadingId,onClose,onRetryEvidence,onPreview,onDownloadPdf,onDownloadJson,pdfs,pending,counts,officialActivity}:{run:Run;running:boolean;reprocessingId:string;downloadingId:string;onClose:()=>void;onRetryEvidence:(activityId:string)=>void;onPreview:(activityId:string,fileName:string)=>void;onDownloadPdf:(activityId:string,fileName:string)=>void;onDownloadJson:()=>void;pdfs:Array<{activityId:string;service:string;fileName:string;pdfReady:boolean}>;pending:Array<{activityId:string;service:string;fileName:string;pdfReady:boolean}>;counts:{ready:number;required:number};officialActivity:(value:string)=>boolean}){
  const request=object(run.request)?run.request:null;
  const identity=request&&object(request.identity)?request.identity:null;
  const title=String(request?.aspiServiceName??request?.activityName??run.notes??run.id);
  const external=request&&object(request.idempotency)?String(request.idempotency.externalId??""):"";
  const baseline=request&&object(request.baseline)?request.baseline:request&&Array.isArray(request.steps)?request.steps.find(step=>object(step)&&(step.stage==="duplicate_baseline"||step.stage==="duplicate_seed")):null;
  const baselineHttp=object(baseline)?baseline.httpStatus:null;
  const baselineCode=object(baseline)?String(baseline.responseCode??""):"";
  const errors=request&&Array.isArray(request.evidenceErrors)?request.evidenceErrors:[];
  const activityIds=pdfs.filter(item=>officialActivity(item.activityId)).map(item=>item.activityId);
  return createPortal(<div className="modal-backdrop" onClick={event=>{if(event.target===event.currentTarget)onClose();}}><div className="card edit-modal run-modal detail-modal" role="dialog" aria-modal="true" aria-labelledby="sim-detail-title" onClick={event=>event.stopPropagation()}>
    <div className="modal-header"><ModalBackButton onClick={onClose}/><div><h2 id="sim-detail-title">Detail</h2><p>{title}</p></div><button type="button" className="close-button" aria-label="Tutup" onClick={onClose}><UiIcon name="close"/></button></div>
    <div className="modal-body">
      <EvaluationNotice run={run}/>
      <section className="detail-summary" aria-label="Ringkasan pengujian">
        <dl>
          <dt>Status</dt><dd><span className={`status-badge ${run.status.toLowerCase()}`}>{run.status}</span></dd>
          <dt>Skenario</dt><dd>{String(request?.scenarioName??identity?.scenarioName??"-")}</dd>
          <dt>API Service</dt><dd>{String(identity?.serviceName??(request&&object(request.service)?request.service.name:"-"))}</dd>
          <dt>Service Name ASPI</dt><dd>{String(request?.aspiServiceName??request?.activityName??"-")}</dd>
          <dt>HTTP / SNAP</dt><dd>{run.http_status??"-"}{run.response_code?` / ${run.response_code}`:""}</dd>
          {external?<><dt>X-EXTERNAL-ID</dt><dd>{external}</dd></>:null}
          {baseline?<><dt>Baseline bank</dt><dd>HTTP {baselineHttp==null?"-":String(baselineHttp)}{baselineCode?` / ${baselineCode}`:""}{request?.baselinePhase?` (${String(request.baselinePhase)})`:""}</dd></>:null}
          <dt>PDF</dt><dd>{counts.ready}/{counts.required||0}{counts.required>counts.ready?" - belum lengkap":""}</dd>
          {activityIds.length?<><dt>Activity ID</dt><dd>{activityIds.join(", ")}</dd></>:null}
        </dl>
      </section>
      {errors.length>0&&<div className="validation-box"><strong>Bukti belum tersedia</strong><p>{errors.map(item=>typeof item==="string"?item:object(item)?String(item.error??""):"").filter(Boolean).join(" · ")}</p></div>}
      <details className="json-fold" open><summary>Request JSON</summary><pre className="snippet-code">{JSON.stringify(run.request,null,2)}</pre></details>
      <details className="json-fold" open><summary>Response JSON</summary><pre className="snippet-code">{JSON.stringify(run.response,null,2)}</pre></details>
    </div>
    <div className="modal-footer"><div className="inline-actions">{pending.map(item=><Button variant="secondary" size="sm" key={item.activityId} busy={reprocessingId===`${run.id}:${item.activityId}`} disabled={running||!!reprocessingId} onClick={()=>onRetryEvidence(item.activityId)}>Proses Ulang Bukti</Button>)}{pdfs.filter(item=>item.pdfReady&&officialActivity(item.activityId)).map(item=><IconButton action="preview" size="sm" key={`pv-${item.activityId}`} disabled={!!downloadingId} onClick={()=>onPreview(item.activityId,item.fileName)}/>)}{pdfs.filter(item=>item.pdfReady&&officialActivity(item.activityId)).map(item=><IconButton action="download" size="sm" key={`dl-${item.activityId}`} busy={downloadingId===`${run.id}:${item.activityId}`} disabled={downloadingId===`${run.id}:${item.activityId}`} onClick={()=>onDownloadPdf(item.activityId,item.fileName)} label={downloadingId===`${run.id}:${item.activityId}`?"Mengunduh...":"Download PDF"}/>)}</div><Button variant="secondary" onClick={onClose}>Tutup</Button><Button onClick={onDownloadJson}>Download JSON</Button></div>
  </div></div>, document.body);
}
