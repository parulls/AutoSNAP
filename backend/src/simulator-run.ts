import { randomUUID } from "node:crypto";
import type { DatabaseService, RecordRow } from "./database.service";
import type { Operator } from "./accounts";
import { decrypt, redact } from "./security";
import { jsonDocumentError } from "./json-limit";
import { inspectPdfProvenance, pdfContentSha256, pdfEvidenceFingerprint, validateAspiDownloadPdf } from "./aspi-evidence";
import { ASPI_SERVICE_NAME_MAX, buildClientSimulatorServiceName, buildSimulatorActivityEvidence, clientSimulatorDispatchOutcome, clientSimulatorServiceLabel, evaluateClientSimulator, normalizeClientSimulatorComponent, officialActivityId, type ClientSimulatorFormInput, type ClientSimulatorPortalResult } from "./aspi-client-simulator";
import { finalOutcome, isHttpResponse } from "./test-evaluation";
import { DUPLICATE_BASELINE_FAILED, DUPLICATE_EXTERNAL_ID_ASPI_MISMATCH, clientSimulatorScenario, corruptSignature, duplicateBaselineSucceeded, duplicateExternalIdAllowed, mintClientSimulatorExternalId, replacementAccessToken, resolveProviderClientId, resolveScenarioExpectation, unknownPartnerId } from "./client-simulator-scenarios";
import {
  aspiSignatureTarget,
  getXSignatureAccessTokenFunction,
  getXSignatureServiceFunction,
  hitApiSignature,
  joinProviderUrl,
  normalizeEndpointPath,
  resolveSignerUrl,
  snapUtilityKind,
  snapUtilityRequest,
  normalizeHitApiPrivateKey,
  ensureFutureTimestamp,
  minifyJsonBody,
  normalizeSignatureMode,
  type SignatureMode,
  type TimestampConfig,
} from "./simulator-signing";

const value=(row:RecordRow|undefined,key:string)=>String(row?.data[key]??"");
const methods=new Set(["GET","POST","PUT","PATCH","DELETE"]);

export type SimulatorOverrides={
  partnerId?:string;externalId?:string;deviceId?:string;channelId?:string;
  body?:string;timestamp?:string;includeMillis?:boolean;offsetMinutes?:number;
  regenerateExternalId?:boolean;expectedHttpStatus?:string|number|null;expectedCode?:string|null;
  expectedMessage?:string|null;method?:string;path?:string;scenarioName?:string;
};

function timestampConfig(provider:RecordRow,overrides:SimulatorOverrides):TimestampConfig{
  const raw=provider.data.timestampConfig;
  const base=raw&&typeof raw==="object"&&!Array.isArray(raw)?raw as Record<string,unknown>:{};
  return {
    offsetMinutes:overrides.offsetMinutes??Number(base.offsetMinutes??420),
    includeMillis:overrides.includeMillis??base.includeMillis===true,
  };
}

function encodingOf(raw:unknown,fallback:"base64"|"hex"):"base64"|"hex"{
  return raw==="hex"||raw==="base64"?raw:fallback;
}

function signatureHitError(kind:"auth"|"service",raw:string,httpStatus:number|null,response:unknown){
  let target=raw;
  try{const url=new URL(raw);target=`${url.host}${url.pathname}`;}catch{/* keep the raw value */}
  const body=response&&typeof response==="object"?response as Record<string,unknown>:{};
  const code=typeof body.responseCode==="string"?body.responseCode:"";
  const message=typeof body.responseMessage==="string"?body.responseMessage:"";
  const detail=[code,message].filter(Boolean).join(" ");
  const label=kind==="auth"?"Signature Authentication":"Signature Service";
  if(httpStatus===401||httpStatus===403)return `${label} ditolak ${target} (HTTP ${httpStatus}${detail?` ${detail}`:""}). Server menolak akses.`;
  if(httpStatus===400)return `${label} ditolak ${target} (HTTP 400${detail?` ${detail}`:""}). Periksa Client Secret, Access Token, EndpointUrl (path API Service), dan Request Body yang ditandatangani.`;
  return `${label} tidak mengembalikan signature (HTTP ${httpStatus??"-"} ${target}${detail?` ${detail}`:""}).`;
}

function signatureAuthMaterial(provider:RecordRow){
  const dedicated=decrypt(value(provider,"signatureAuthPrivateKey")).trim();
  if(!dedicated)throw {error:"Private Key Signature Authentication belum diisi untuk mode HIT_API.",status:400};
  let related="";
  try{related=decrypt(value(provider,"privateKey"));}catch{related="";}
  try{return normalizeHitApiPrivateKey(dedicated,related);}catch(error){
    const message=error&&typeof error==="object"&&"error" in error?String((error as {error:unknown}).error):"";
    throw {error:message||"Private Key Signature Authentication harus base64 RSA satu baris yang utuh.",status:400};
  }
}

async function resolveAccessTokenSignature(provider:RecordRow,mode:SignatureMode,clientKey:string,timestamp:string,portal?:{user:RecordRow;gateway?:ClientSimulatorGateway}){
  if(mode==="NONE")return {signature:"",httpStatus:null as number|null,response:null as unknown,mode};
  if(mode==="FUNCTION"){
    const privateKey=decrypt(value(provider,"privateKey"));
    if(!privateKey.trim())throw {error:"Private Key PEM belum diisi. Isi key pada Penyedia Client Simulator untuk memakai Function Signature Access Token.",status:400};
    const encoding=encodingOf(provider.data.rsaEncoding,"base64");
    return {signature:getXSignatureAccessTokenFunction(privateKey,clientKey,timestamp,encoding),httpStatus:null,response:null,mode};
  }
  const url=resolveSignerUrl(value(provider,"signatureAccessTokenUrl"),value(provider,"baseUrl"));
  if(!url)throw {error:"Endpoint Signature Authentication (HIT_API) wajib diisi.",status:400};
  const signaturePrivateKey=signatureAuthMaterial(provider);
  if(aspiSignatureTarget(url,"auth")){
    if(!portal?.user||!portal.gateway?.hitAspiSignature)throw {error:"Signature Authentication ASPI membutuhkan sesi portal. Jalankan dari Client Simulator.",status:400};
    const hit=await portal.gateway.hitAspiSignature(portal.user,{kind:"auth",timestamp,clientKey,privateKey:signaturePrivateKey});
    return {signature:hit.signature,httpStatus:hit.httpStatus,response:hit.response,mode};
  }
  if(snapUtilityKind(url)==="auth"){
    const request=snapUtilityRequest("auth",{timestamp,clientKey,privateKey:signaturePrivateKey});
    const hit=await hitApiSignature({url,headers:request.headers,body:request.body});
    if(!hit.signature)throw {error:signatureHitError("auth",url,hit.httpStatus,hit.response),status:502};
    return {signature:hit.signature,httpStatus:hit.httpStatus,response:hit.response,mode};
  }
  const body:Record<string,unknown>={clientKey,timestamp,privateKey:signaturePrivateKey,stringToSign:`${clientKey}|${timestamp}`};
  const hit=await hitApiSignature({url,body,headers:{"X-CLIENT-KEY":clientKey}});
  if(!hit.signature)throw {error:signatureHitError("auth",url,hit.httpStatus,hit.response),status:502};
  return {signature:hit.signature,httpStatus:hit.httpStatus,response:hit.response,mode};
}

async function resolveServiceSignature(provider:RecordRow,mode:SignatureMode,input:{method:string;relative:string;token:string;body:string;timestamp:string},portal?:{user:RecordRow;gateway?:ClientSimulatorGateway}){
  if(mode==="NONE")return {signature:"",httpStatus:null as number|null,response:null as unknown,mode};
  if(mode==="FUNCTION"){
    const secret=decrypt(value(provider,"clientSecret"));
    const encoding=encodingOf(provider.data.hmacEncoding,"hex");
    return {signature:getXSignatureServiceFunction(secret,input.method,input.relative,input.token,input.body,input.timestamp,encoding),httpStatus:null,response:null,mode};
  }
  const url=resolveSignerUrl(value(provider,"signatureServiceUrl"),value(provider,"baseUrl"));
  if(!url)throw {error:"Endpoint Signature Service (HIT_API) wajib diisi.",status:400};
  const secret=decrypt(value(provider,"clientSecret"));
  if(!secret)throw {error:"Signature Service membutuhkan Client Secret penyedia.",status:400};
  if(aspiSignatureTarget(url,"service")){
    if(!portal?.user||!portal.gateway?.hitAspiSignature)throw {error:"Signature Service ASPI membutuhkan sesi portal. Jalankan dari Client Simulator.",status:400};
    const hit=await portal.gateway.hitAspiSignature(portal.user,{kind:"service",timestamp:input.timestamp,clientSecret:secret,method:input.method,endpoint:input.relative,accessToken:input.token,bodyText:input.body});
    if(!hit.signature)throw {error:signatureHitError("service",url,hit.httpStatus,hit.response),status:502};
    return {signature:hit.signature,httpStatus:hit.httpStatus,response:hit.response,mode};
  }
  if(snapUtilityKind(url)==="auth"){
    throw {error:"URL Signature Service mengarah ke signature-auth. Gunakan endpoint signature-service.",status:400};
  }
  const request=snapUtilityRequest("service",{timestamp:input.timestamp,clientSecret:secret,method:input.method,endpoint:input.relative,accessToken:input.token,bodyText:input.body});
  const hit=await hitApiSignature({url,headers:request.headers,body:request.body});
  if(!hit.signature)throw {error:signatureHitError("service",url,hit.httpStatus,hit.response),status:502};
  return {signature:hit.signature,httpStatus:hit.httpStatus,response:hit.response,mode};
}

function fetchFailure(url:string,error:unknown){
  const cause=(error as {cause?:{code?:string;message?:string}}).cause;
  const code=cause?.code??"";
  const detail=cause?.message||(error as Error).message||"network error";
  if(/CERT|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|SELF_SIGNED/.test(code))return `Gagal menghubungi ${url}: sertifikat TLS tidak dipercaya (${code}).`;
  return `Gagal menghubungi ${url}: ${detail}${code?` (${code})`:""}`;
}

async function httpJson(url:string,method:string,headers:Record<string,string>,body:string|undefined,timeoutMs=15000){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
    const response=await fetch(url,{method,headers,body:method==="GET"||method==="HEAD"?undefined:body,signal:controller.signal,redirect:"manual"});
    const text=await response.text();
    let json:unknown=text;
    try{json=JSON.parse(text);}catch{/* keep text */}
    return {httpStatus:response.status,body:json,headers:Object.fromEntries(response.headers.entries())};
  }catch(error){
    if((error as Error)?.name==="AbortError")throw {error:"Request timeout.",status:504};
    throw {error:fetchFailure(url,error),status:502};
  }finally{clearTimeout(timer);}
}

function joinUrl(base:string,path:string){
  return joinProviderUrl(base,path);
}

export type AspiSignatureHit={
  kind:"auth"|"service";
  timestamp:string;
  clientKey?:string;
  privateKey?:string;
  clientSecret?:string;
  method?:string;
  endpoint?:string;
  accessToken?:string;
  bodyText?:string;
};
export type ClientSimulatorGateway={
  submit(user:RecordRow,form:ClientSimulatorFormInput):Promise<ClientSimulatorPortalResult>;
  hitAspiSignature?(user:RecordRow,input:AspiSignatureHit):Promise<{signature:string;httpStatus:number|null;response:unknown}>;
};

export async function runClientSimulator(db:DatabaseService,records:RecordRow[],operator:Operator,input:Record<string,unknown>,gateway?:ClientSimulatorGateway,onProgress?:(stage:string,status:"running"|"completed"|"failed",detail?:string)=>Promise<void>,signal?:AbortSignal){
  let stage="preparing";
  const report=async(next:string,status:"running"|"completed"|"failed",detail="")=>{stage=next;await onProgress?.(next,status,detail);};
  const cancelled=()=>signal?.aborted?Promise.reject({error:"Pengujian dibatalkan pengguna.",status:499}):undefined;
  const provider=records.find(row=>row.id===input.providerId&&row.kind==="sim_provider");
  const service=records.find(row=>row.id===input.serviceId&&row.kind==="sim_service");
  if(!provider)throw {error:"Penyedia Client Simulator tidak ditemukan.",status:404};
  if(!service||service.parent_id!==provider.id)throw {error:"API Service tidak milik penyedia yang dipilih.",status:400};
  const providerName=normalizeClientSimulatorComponent(provider.name,"Nama penyedia");
  const registeredServiceName=normalizeClientSimulatorComponent(service.name,"Nama service");
  const scenario=clientSimulatorScenario(input.scenarioId);
  const overrides=(input.overrides&&typeof input.overrides==="object"&&!Array.isArray(input.overrides)?input.overrides:{}) as SimulatorOverrides;
  const customName=String(overrides.scenarioName??"").trim();
  const scenarioName=scenario.id==="CUSTOM"
    ?normalizeClientSimulatorComponent(customName||scenario.label,"Nama skenario")
    :scenario.label;
  const expectation=resolveScenarioExpectation(scenario,service.data,scenario.id==="CUSTOM"?overrides:null);
  const aspiServiceName=buildClientSimulatorServiceName(providerName,registeredServiceName,scenarioName);
  const expectedHttp=expectation.expectedHttp;
  const expectedCode=expectation.expectedCode;
  const expectedMessage=expectation.expectedMessage;
  const method=String((scenario.id==="CUSTOM"&&overrides.method?overrides.method:service.data.method)??"POST").toUpperCase();
  if(!methods.has(method))throw {error:"Method HTTP service tidak valid.",status:400};
  const relative=String((scenario.id==="CUSTOM"&&overrides.path?overrides.path:service.data.path??service.data.serviceUrl)??"").trim();
  if(!relative.startsWith("/")||relative.startsWith("//"))throw {error:"Service URL harus relative path diawali /.",status:400};
  const baseUrl=value(provider,"baseUrl");
  try{if(new URL(baseUrl).protocol!=="https:")throw new Error();}catch{throw {error:"Base URL penyedia wajib HTTPS.",status:400};}

  const clientId=resolveProviderClientId(provider.data);
  if(!clientId)throw {error:"Client ID penyedia wajib diisi.",status:400};

  const tsConfig=timestampConfig(provider,overrides);
  const timestampMode=scenario.id==="CUSTOM"||scenario.mutation!=="NONE"?"negative":"positive";
  const timestamp=ensureFutureTimestamp(tsConfig,overrides.timestamp,timestampMode);
  const partnerId=overrides.partnerId?.trim()||value(service,"partnerId")||value(provider,"partnerId");
  if(!partnerId)throw {error:"X-PARTNER-ID wajib diisi pada penyedia atau API Service. Tidak memakai Client ID sebagai pengganti.",status:400};
  const channelId=overrides.channelId?.trim()||value(service,"channelId")||value(provider,"channelId")||"";
  const deviceId=overrides.deviceId?.trim()||value(service,"deviceId")||value(provider,"deviceId")||"";
  let externalId=overrides.externalId?.trim()||value(service,"externalId")||"";
  const externalDay=timestamp.slice(0,10);
  const duplicateReuse=scenario.mutation==="EXTERNAL_ID_REUSE";
  if(duplicateReuse){
    if(input.confirmDuplicateExternalId!==true)throw {error:"Konfirmasi diperlukan sebelum menjalankan baseline bank dan uji duplikat lewat ASPI.",status:400};
    if(!duplicateExternalIdAllowed(baseUrl,provider.data.allowDuplicateExternalId===true,provider.data.environmentType))throw {error:"Skenario X-EXTERNAL-ID duplikat hanya diizinkan pada environment sandbox atau pengujian.",status:400};
    externalId=mintClientSimulatorExternalId();
  }else if(!externalId||overrides.regenerateExternalId===true){
    externalId=mintClientSimulatorExternalId();
  }
  const claimedExternal=await db.query("INSERT INTO autosnap_external_ids (environment_id,external_id,day) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING external_id",[provider.id,externalId,externalDay]);
  if(!claimedExternal.length)throw {error:"X-EXTERNAL-ID sudah dipakai pada hari ini. Buat pengujian baru agar ID tidak bertabrakan.",status:409};

  const bodyText=typeof overrides.body==="string"?overrides.body:typeof service.data.defaultBody==="string"?service.data.defaultBody:typeof service.data.requestBody==="string"?String(service.data.requestBody):"{}";
  const bodyTooLarge=jsonDocumentError(bodyText,"JSON");
  if(bodyTooLarge)throw {error:bodyTooLarge,status:413};
  if(bodyText.includes("replaced_in_prescript"))throw {error:"Request body masih berisi placeholder replaced_in_prescript. Ganti dengan nilai aktual sebelum menjalankan pengujian.",status:400};
  if(!channelId.trim())throw {error:"CHANNEL-ID wajib diisi untuk form Client Simulator ASPI.",status:400};
  const requireDeviceId=service.data.requireDeviceId!==undefined?service.data.requireDeviceId!==false:provider.data.requireDeviceId!==false;
  if(requireDeviceId&&!deviceId.trim())throw {error:"X-DEVICE-ID wajib diisi pada penyedia atau API Service.",status:400};
  const minified=method==="GET"||method==="HEAD"?"":minifyJsonBody(bodyText||"{}");

  const accessMode=normalizeSignatureMode(provider.data.signatureAccessTokenMode??"FUNCTION");
  const serviceMode=normalizeSignatureMode(provider.data.signatureServiceMode??"FUNCTION");
  const snapUser=records.find(row=>row.id===input.snapUserId&&row.kind==="snap_user");
  if(!snapUser)throw {error:"Pilih User SNAP untuk login ke portal ASPI.",status:400};
  if(!value(snapUser,"email")&&!value(snapUser,"username"))throw {error:"User SNAP belum punya email login portal ASPI.",status:400};
  if(!value(snapUser,"password"))throw {error:"User SNAP belum punya password portal ASPI.",status:400};
  const signer={user:snapUser,gateway};
  const signatureAuthUrl=accessMode==="HIT_API"?resolveSignerUrl(value(provider,"signatureAccessTokenUrl"),baseUrl):"";
  const signatureServiceUrl=serviceMode==="HIT_API"?resolveSignerUrl(value(provider,"signatureServiceUrl"),baseUrl):"";
  const accessViaAspi=accessMode==="HIT_API"&&!!aspiSignatureTarget(signatureAuthUrl,"auth");
  const serviceViaAspi=serviceMode==="HIT_API"&&!!aspiSignatureTarget(signatureServiceUrl,"service");
  const steps:Record<string,unknown>[]=[];
  const runId=randomUUID();
  const activityName=aspiServiceName;
  const openedAt=new Date().toISOString();
  const started=Date.now();
  let durable=false;
  let dispatch:"NOT_SENT"|"SEND_STARTED"="NOT_SENT";
  let baselinePhase:string|null=duplicateReuse?"BASELINE_NOT_SENT":null;
  const identity={providerId:provider.id,providerName,serviceId:service.id,serviceName:registeredServiceName,scenarioId:scenario.id,scenarioName,aspiServiceName};
  const evaluationPolicy={expectedHttp,expectedCode,expectedMessage,mutation:scenario.mutation};
  const customConfig=scenario.id==="CUSTOM"?{scenarioName,method,path:relative,expectedHttp,expectedCode,expectedMessage,headers:{partnerId,channelId,deviceId}}:null;
  try{
  await db.query(
    `INSERT INTO autosnap_runs (id,operator_id,client_id,project_id,environment_id,user_id,service_id,endpoint_id,scenario_id,mode,status,http_status,response_code,expected_code,duration_ms,request_json,response_json,notes,created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17::jsonb,$18,$19)`,
    [runId,operator.id,provider.id,provider.id,provider.id,snapUser.id,service.id,provider.id,scenario.id,"client_sim","RUNNING",null,null,expectedCode,0,JSON.stringify({mode:"client_sim",progressId:typeof input.progressId==="string"?input.progressId:null,activityName,aspiServiceName,scenarioId:scenario.id,scenarioName,identity,evaluationPolicy,customConfig,scenario:{id:scenario.id,label:scenario.label,mutation:scenario.mutation,mutationApplied:false},dispatch,baselinePhase:duplicateReuse?"BASELINE_NOT_SENT":null,aspiPhase:"ASPI_NOT_SENT",idempotency:{externalId,serviceId:service.id,partnerId,timestamp},body:redact(JSON.parse(minified||"{}")),operator:{id:operator.id,name:operator.name,username:operator.username,role:operator.role}}),JSON.stringify({}),`${activityName}. Send belum dikirim.`,openedAt]
  );
  durable=true;

  await cancelled();
  await report("signature_auth","running",accessViaAspi?`${aspiServiceName} - Signature Authentication lewat halaman Keamanan ASPI`:`${aspiServiceName} - Signature Access Token ${accessMode}`);
  const accessSign=await resolveAccessTokenSignature(provider,accessMode,clientId,timestamp,signer);
  steps.push({stage:"signature_access_token",mode:accessSign.mode,httpStatus:accessSign.httpStatus,response:accessSign.response,ok:true});
  await report("signature_auth","completed",`Signature Access Token ${accessSign.mode}`);

  let accessToken="";
  const tokenPath=normalizeEndpointPath(value(provider,"accessTokenUrl")||"/api/v1.0/access-token/b2b",baseUrl);
  const tokenUrl=joinUrl(baseUrl,tokenPath);
  if(accessMode!=="NONE"||value(provider,"accessTokenUrl")){
    const tokenHeaders:Record<string,string>={"Content-Type":"application/json","X-TIMESTAMP":timestamp,"X-CLIENT-KEY":clientId};
    if(accessSign.signature)tokenHeaders["X-SIGNATURE"]=accessSign.signature;
    const tokenPayload={grantType:"client_credentials",additionalInfo:{}};
    const tokenBody=JSON.stringify(tokenPayload);
    await report("access_token","running",accessSign.signature?`${tokenUrl} - X-SIGNATURE dari Signature Authentication`:`${tokenUrl}`);
    const tokenResult=await httpJson(tokenUrl,"POST",tokenHeaders,tokenBody);
    steps.push({stage:"access_token",uri:tokenUrl,httpStatus:tokenResult.httpStatus,request:{headers:redact(tokenHeaders),body:tokenPayload},response:redact(tokenResult.body)});
    const tokenBodyObj=tokenResult.body&&typeof tokenResult.body==="object"?tokenResult.body as Record<string,unknown>:{};
    accessToken=String(tokenBodyObj.accessToken??tokenBodyObj.access_token??"");
    const tokenCode=String(tokenBodyObj.responseCode??"");
    if(tokenResult.httpStatus<200||tokenResult.httpStatus>=300||(tokenCode&&!tokenCode.startsWith("2"))||!accessToken){
      const code=String(tokenBodyObj.responseCode??"");
      const message=String(tokenBodyObj.responseMessage??"");
      throw {error:`Access Token ditolak (HTTP ${tokenResult.httpStatus}${code?` ${code}`:""}${message?`: ${message}`:""}).`,status:502};
    }
    await report("access_token","completed",`HTTP ${tokenResult.httpStatus} ${String(tokenBodyObj.responseCode??"")}`.trim());
  }else{
    steps.push({stage:"access_token",skipped:true,reason:"Mode NONE tanpa Access Token URL"});
    await report("access_token","completed","Access Token tidak diminta.");
  }

  const signedBody=minified||"{}";
  const serviceUrl=joinUrl(baseUrl,relative);
  const origin=value(provider,"origin"),ipAddress=value(provider,"ipAddress"),latitude=value(provider,"latitude"),longitude=value(provider,"longitude");
  const buildServiceHeaders=(stamp:string,signature:string,token:string,partner:string)=>{
    const headers:Record<string,string>={
      "Content-Type":"application/json",
      "X-TIMESTAMP":stamp,
      "X-PARTNER-ID":partner,
      "X-EXTERNAL-ID":externalId,
      "X-SIGNATURE":signature,
      "CHANNEL-ID":channelId,
    };
    if(token)headers.Authorization=`Bearer ${token}`;
    if(deviceId)headers["X-DEVICE-ID"]=deviceId;
    if(origin)headers.ORIGIN=origin;
    if(ipAddress)headers["X-IP-ADDRESS"]=ipAddress;
    if(latitude)headers["X-LATITUDE"]=latitude;
    if(longitude)headers["X-LONGITUDE"]=longitude;
    return headers;
  };

  let aspiTimestamp=timestamp;
  if(duplicateReuse){
    await report("signature_service","running",`${method} ${relative} - signature baseline langsung ke bank`);
    const baselineSign=await resolveServiceSignature(provider,serviceMode,{method,relative,token:accessToken,body:signedBody,timestamp},signer);
    steps.push({stage:"signature_service",mode:baselineSign.mode,httpStatus:baselineSign.httpStatus,response:baselineSign.response,ok:true,purpose:"duplicate_baseline"});
    if(!baselineSign.signature)throw {error:"X-SIGNATURE kosong untuk baseline External ID. Isi Client Secret dengan mode FUNCTION, atau URL signature HIT_API.",status:400};
    await report("signature_service","completed",`Signature Service ${baselineSign.mode} - baseline`);
    const baselineHeaders=buildServiceHeaders(timestamp,baselineSign.signature,accessToken,partnerId);
    await cancelled();
    baselinePhase="BASELINE_SEND_STARTED";
    await db.query("UPDATE autosnap_runs SET notes=$1, request_json=request_json || $2::jsonb WHERE id=$3",[`${activityName}. Baseline External ID sedang dikirim langsung ke bank.`,JSON.stringify({baselinePhase,idempotency:{externalId,serviceId:service.id,partnerId,timestamp}}),runId]);
    await report("api_request","running",`${serviceUrl} - baseline bank X-EXTERNAL-ID ${externalId}`);
    let baselineResult:{httpStatus:number;body:unknown};
    try{
      baselineResult=await httpJson(serviceUrl,method,baselineHeaders,method==="GET"||method==="HEAD"?undefined:signedBody);
    }catch(error){
      baselinePhase="BASELINE_UNKNOWN";
      await db.query("UPDATE autosnap_runs SET status=$1, notes=$2, request_json=request_json || $3::jsonb WHERE id=$4",["AUTOMATION_ERROR",`${activityName}. Baseline External ID status tidak pasti setelah pengiriman dimulai.`,JSON.stringify({baselinePhase,outcome:"AUTOMATION_ERROR"}),runId]).catch(()=>undefined);
      throw error;
    }
    const baselineBody=baselineResult.body&&typeof baselineResult.body==="object"&&!Array.isArray(baselineResult.body)?baselineResult.body as Record<string,unknown>:{};
    const baselineCode=String(baselineBody.responseCode??"");
    const baselineOk=duplicateBaselineSucceeded(baselineResult.httpStatus,baselineCode,service.data);
    steps.push({stage:"duplicate_baseline",uri:serviceUrl,httpStatus:baselineResult.httpStatus,responseCode:baselineCode,responseMessage:String(baselineBody.responseMessage??""),externalId,request:{headers:redact(baselineHeaders),body:redact(JSON.parse(signedBody||"{}"))},response:redact(baselineResult.body),ok:baselineOk});
    if(!baselineOk){
      baselinePhase="BASELINE_FAILED";
      await db.query("UPDATE autosnap_runs SET status=$1, http_status=$2, response_code=$3, notes=$4, request_json=request_json || $5::jsonb WHERE id=$6",["FAILED",baselineResult.httpStatus,baselineCode||null,`${activityName}. ${DUPLICATE_BASELINE_FAILED}`,JSON.stringify({baselinePhase,steps}),runId]).catch(()=>undefined);
      await report("api_request","failed",`Baseline gagal HTTP ${baselineResult.httpStatus}${baselineCode?` ${baselineCode}`:""}`);
      throw {error:`${DUPLICATE_BASELINE_FAILED} HTTP ${baselineResult.httpStatus}${baselineCode?` ${baselineCode}`:""}${baselineBody.responseMessage?`: ${String(baselineBody.responseMessage)}`:""}.`,status:502};
    }
    baselinePhase="BASELINE_SUCCEEDED";
    await db.query("UPDATE autosnap_runs SET notes=$1, request_json=request_json || $2::jsonb WHERE id=$3",[`${activityName}. Baseline sukses. External ID terkunci di bank.`,JSON.stringify({baselinePhase,steps}),runId]);
    await report("api_request","completed",`Baseline HTTP ${baselineResult.httpStatus}${baselineCode?` ${baselineCode}`:""}. External ID ${externalId} terkunci.`);
    aspiTimestamp=ensureFutureTimestamp(tsConfig,undefined,"positive",new Date(Date.now()+60_000));
  }

  await report("signature_service","running",serviceViaAspi?`${method} ${relative} - Signature Service lewat halaman Keamanan ASPI`:`${method} ${relative}`);
  let sentToken=accessToken;
  if(scenario.mutation==="ACCESS_TOKEN")sentToken=replacementAccessToken(accessToken);
  // HIT_API / ASPI signature-service validates AccessToken. Negative token mutation must not break signing.
  // Invalid token is applied only on the Client Simulator API Service request.
  const remoteSigning=serviceMode==="HIT_API"||serviceViaAspi;
  const signingToken=scenario.mutation==="ACCESS_TOKEN"&&remoteSigning?accessToken:sentToken;
  const serviceSign=await resolveServiceSignature(provider,serviceMode,{method,relative,token:signingToken,body:signedBody,timestamp:aspiTimestamp},signer);
  steps.push({stage:"signature_service",mode:serviceSign.mode,httpStatus:serviceSign.httpStatus,response:serviceSign.response,ok:true,purpose:duplicateReuse?"aspi_duplicate":"service"});
  await report("signature_service","completed",scenario.mutation==="ACCESS_TOKEN"&&remoteSigning?`Signature Service ${serviceSign.mode} - token valid untuk signing; token invalid hanya ke API Service`:`Signature Service ${serviceSign.mode}`);
  if(!serviceSign.signature)throw {error:"X-SIGNATURE kosong. Isi Client Secret dengan mode FUNCTION, atau URL signature HIT_API.",status:400};
  let sentSignature=serviceSign.signature;
  if(scenario.mutation==="ACCESS_TOKEN"&&remoteSigning){
    const secret=decrypt(value(provider,"clientSecret"));
    if(!secret)throw {error:"Skenario Access Token Invalid membutuhkan Client Secret agar X-SIGNATURE bisa dihitung untuk token invalid tanpa mengirim token palsu ke signature-service bank.",status:400};
    sentSignature=getXSignatureServiceFunction(secret,method,relative,sentToken,signedBody,aspiTimestamp,encodingOf(provider.data.hmacEncoding,"hex"));
  }else if(scenario.mutation==="SIGNATURE")sentSignature=corruptSignature(serviceSign.signature);
  const sentPartner=scenario.mutation==="PARTNER_ID"?unknownPartnerId(partnerId,String(service.data.unknownPartnerId??"")):partnerId;
  steps.push({stage:"scenario_mutation",mutation:scenario.mutation,applied:true,remoteSigningProtected:scenario.mutation==="ACCESS_TOKEN"&&remoteSigning,duplicateBaseline:duplicateReuse});
  if(!gateway)throw {error:"Sesi portal ASPI tidak tersedia pada server ini.",status:500};

  const serviceHeaders=buildServiceHeaders(aspiTimestamp,sentSignature,sentToken,sentPartner);
  await cancelled();
  dispatch="SEND_STARTED";
  const aspiPhase="ASPI_SEND_STARTED";
  await db.query("UPDATE autosnap_runs SET notes=$1, request_json=request_json || $2::jsonb WHERE id=$3",[`${activityName}. Send ASPI sudah dimulai. Jika proses terputus, transaksi mungkin sudah terkirim dan tidak boleh dikirim ulang.`,JSON.stringify({dispatch,aspiPhase,baselinePhase}),runId]);
  await report("api_request","running",duplicateReuse?`${aspiServiceName} - request kedua External ID sama lewat ASPI`:`${aspiServiceName} - mengisi form ASPI lalu menunggu Download.`);
  const portal=await gateway.submit(snapUser,{
    serviceName:aspiServiceName,
    uri:serviceUrl,
    method,
    contentType:"application/json",
    timestamp:aspiTimestamp,
    signature:sentSignature,
    partnerId:sentPartner,
    externalId,
    channelId,
    body:signedBody,
    authorization:sentToken?`Bearer ${sentToken}`:undefined,
    deviceId:deviceId||undefined,
    clientKey:clientId||undefined,
    origin:origin||undefined,
    ipAddress:ipAddress||undefined,
    latitude:latitude||undefined,
    longitude:longitude||undefined,
  });
  steps.push({stage:"aspi_client_simulator",form:"https://apidevportal.aspi-indonesia.or.id/client-simulator",activityPage:"https://apidevportal.aspi-indonesia.or.id/client-simulator-activity",externalId,duplicateBaseline:duplicateReuse});
  steps.push(...portal.steps.map(step=>redact(step) as Record<string,unknown>));
  if(duplicateReuse){
    const aspiSend=portal.steps.find(step=>step&&typeof step==="object"&&(step as {stage?:string}).stage==="aspi_send") as {sentExternalId?:string;formExternalId?:string;expectedExternalId?:string}|undefined;
    const sent=String(aspiSend?.sentExternalId??aspiSend?.formExternalId??"").trim();
    if(sent&&sent!==externalId){
      throw {error:`${DUPLICATE_EXTERNAL_ID_ASPI_MISMATCH} Baseline=${externalId}. Form/ASPI=${sent}.`,status:502};
    }
    if(!sent){
      steps.push({stage:"duplicate_aspi_warning",externalId,detail:"Playwright tidak menangkap header X-EXTERNAL-ID outbound; nilai form tetap diverifikasi saat pengisian."});
    }
  }

  const responseObj=portal.response&&typeof portal.response==="object"&&!Array.isArray(portal.response)?portal.response as Record<string,unknown>:{};
  const responseCode=String(responseObj.responseCode??"");
  const responseMessage=String(responseObj.responseMessage??"");
  const httpSource=portal.httpSource??(isHttpResponse(portal.httpStatus)?"target_api":"unavailable");
  const httpStatus=httpSource==="target_api"&&isHttpResponse(portal.httpStatus)?portal.httpStatus:null;
  const evaluation=evaluateClientSimulator({httpStatus,responseCode,responseMessage,expectedHttp,expectedCode,expectedMessage,httpSource});
  const activity=portal.activity;
  const portalService=activity?clientSimulatorServiceLabel([],activity.serviceSource==="portal"?[activity.service]:[activity.service]):{service:"",serviceSource:"unavailable" as const};
  const evidenceServiceName=(activity?.serviceSource==="portal"&&activity.service?activity.service:portalService.service)||aspiServiceName;
  const serviceSource=evidenceServiceName===aspiServiceName&&portalService.serviceSource!=="portal"?"autosnap_snapshot":"portal";
  let status=finalOutcome(evaluation.evaluation,false);
  const now=new Date().toISOString();
  let pdfReady=false;
  let pdfError=portal.pdfError;
  const officialId=officialActivityId(activity?.activityId);
  const evidence=officialId?buildSimulatorActivityEvidence({runId,activityId:officialId,serviceId:service.id,serviceName:evidenceServiceName,scenarioName,savedAt:activity?.timestamp||null,downloadUrl:activity?.downloadUrl||null,pdfReady:false,evidenceStatus:portal.pdf?"DOWNLOADING":pdfError?"FAILED":"PENDING"}):null;
  const aspiActivities=evidence?[{...evidence,service:evidence.serviceName,serviceSource,timestamp:activity?.timestamp??"",authenticity:undefined as string|undefined}]:[];
  const requestJson={
    mode:"client_sim",
    activityName,
    aspiServiceName,
    provider:{id:provider.id,name:providerName},
    service:{id:service.id,name:registeredServiceName,method,path:relative},
    snapUser:{id:snapUser.id,name:snapUser.name},
    scenarioId:scenario.id,
    scenarioName,
    scenario:{id:scenario.id,label:scenario.label,mutation:scenario.mutation,mutationApplied:true},
    customConfig:customConfig?{...customConfig,headers:{...customConfig.headers,externalId}}:null,
    identity,
    evaluationPolicy,
    actual:{httpStatus,responseCode,responseMessage,httpSource},
    timestamp:aspiTimestamp,
    headers:redact(serviceHeaders),
    dispatch:"SENT",
    baselinePhase,
    aspiPhase:"ASPI_SENT",
    idempotency:{externalId,serviceId:service.id,partnerId,timestamp:aspiTimestamp,baselineTimestamp:duplicateReuse?timestamp:undefined},
    baseline:duplicateReuse?steps.find(step=>step.stage==="duplicate_baseline")??null:null,
    body:redact(JSON.parse(signedBody)),
    uris:{accessToken:tokenUrl,service:serviceUrl,form:"https://apidevportal.aspi-indonesia.or.id/client-simulator",activity:"https://apidevportal.aspi-indonesia.or.id/client-simulator-activity"},
    steps,
    overrides:redact(overrides),
    operator:{id:operator.id,name:operator.name,username:operator.username,role:operator.role},
    outcome:status,
    evaluation:evaluation.evaluation,
    aspiActivities,
    evidenceErrors:pdfError?[pdfError]:[] as string[],
    pdfCounts:{ready:0,required:1},
    reprocess:{retryEvidence:Boolean(officialId)&&!portal.pdf,resumeTesting:false,requireMutatingConfirm:false},
  };
  const noteFor=(ready:boolean,problem:string|null)=>!activity?`${activityName}. ${problem||"Hasil tidak masuk ke Client Simulator Activity."}`:(problem&&!ready?`${activityName}. ${problem}`:activityName);
  await db.query(
    `UPDATE autosnap_runs SET status=$1,http_status=$2,response_code=$3,expected_code=$4,duration_ms=$5,request_json=$6::jsonb,response_json=$7::jsonb,notes=$8 WHERE id=$9`,
    [status,httpStatus,responseCode||null,expectedCode,Date.now()-started,JSON.stringify(requestJson),JSON.stringify(redact(portal.response)),noteFor(false,pdfError),runId]
  );
  if(portal.pdf&&activity){
    try{
      const pdf=validateAspiDownloadPdf(portal.pdf);
      const hash=pdfContentSha256(pdf);
      const fingerprint=pdfEvidenceFingerprint(pdf);
      const provenance=inspectPdfProvenance(pdf);
      await db.query(
        `INSERT INTO autosnap_evidence_pdfs(
           run_id,activity_id,service,pdf_data,byte_size,content_sha256,content_fingerprint,
           verification_status,pdf_producer,source_url,downloaded_at,created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'CAPTURED',$8,$9,$10,$10)
         ON CONFLICT (run_id, activity_id) DO UPDATE SET
           service=EXCLUDED.service, pdf_data=EXCLUDED.pdf_data, byte_size=EXCLUDED.byte_size,
           content_sha256=EXCLUDED.content_sha256, content_fingerprint=EXCLUDED.content_fingerprint,
           verification_status='CAPTURED', pdf_producer=EXCLUDED.pdf_producer, source_url=EXCLUDED.source_url, downloaded_at=EXCLUDED.downloaded_at`,
        [runId,activity.activityId,evidenceServiceName.slice(0,ASPI_SERVICE_NAME_MAX),pdf,pdf.length,hash,fingerprint,provenance.producer||null,activity.downloadUrl,now]
      );
      pdfReady=true;
      pdfError=null;
      if(aspiActivities[0]){aspiActivities[0].pdfReady=true;aspiActivities[0].evidenceStatus="CAPTURED";aspiActivities[0].authenticity="aspi-html2pdf-download";}
      requestJson.evidenceErrors=[];
      requestJson.pdfCounts.ready=1;
      requestJson.reprocess.retryEvidence=false;
      status=finalOutcome(evaluation.evaluation,true);
      requestJson.outcome=status;
      requestJson.evaluation={...evaluation.evaluation,outcome:status,detail:status==="PASSED"?evaluation.evaluation.detail.replace(/Pengumpulan bukti PDF belum selesai\.?/,"Bukti PDF lengkap."):evaluation.evaluation.detail,suggestion:status==="PASSED"?"":evaluation.evaluation.suggestion};
      await db.query("UPDATE autosnap_runs SET status=$1, request_json=$2::jsonb, notes=$3 WHERE id=$4",[status,JSON.stringify(requestJson),noteFor(true,null),runId]);
    }catch(error){
      pdfError=error instanceof Error?error.message:"PDF berhasil diterima tetapi gagal disimpan. Status evidence belum lengkap.";
      requestJson.evidenceErrors=[pdfError];
      requestJson.reprocess.retryEvidence=Boolean(officialId);
      if(aspiActivities[0])aspiActivities[0].evidenceStatus="FAILED";
      await db.query("UPDATE autosnap_runs SET request_json=$1::jsonb, notes=$2 WHERE id=$3",[JSON.stringify(requestJson),noteFor(false,pdfError),runId]);
    }
  }
  const evaluationStep=status==="FAILED"||status==="AUTOMATION_ERROR"||status==="VALIDATION_ERROR"?"failed":"completed";
  await report("evaluation",evaluationStep,`${status} - ${requestJson.evaluation.detail}`);
  if(pdfReady)await report("pdf_store","completed","PDF resmi ASPI tersimpan.");
  else if(pdfError)await report("pdf_store","failed",pdfError);
  return {ok:true,id:runId,status,httpStatus,responseCode,matched:evaluation.matched,activityName,pdfReady,pdfError,aspiActivities,steps:requestJson.steps,request:redact(requestJson),response:redact(portal.response),notes:noteFor(pdfReady,pdfError)};
  }catch(error){
    const message=error instanceof Error?error.message:error&&typeof error==="object"&&"error" in error?String((error as {error:unknown}).error):"Client Simulator gagal.";
    if(durable){
      if(baselinePhase==="BASELINE_FAILED"||baselinePhase==="BASELINE_UNKNOWN"){
        await db.query("UPDATE autosnap_runs SET notes=$1, duration_ms=$2, request_json=request_json || $3::jsonb WHERE id=$4",[message,Date.now()-started,JSON.stringify({baselinePhase,dispatch}),runId]).catch(()=>undefined);
      }else{
        const outcome=clientSimulatorDispatchOutcome(dispatch,signal?.aborted===true);
        await db.query("UPDATE autosnap_runs SET status=$1, notes=$2, duration_ms=$3, request_json=request_json || $4::jsonb WHERE id=$5",[outcome,message,Date.now()-started,JSON.stringify({dispatch,outcome,baselinePhase}),runId]).catch(()=>undefined);
      }
    }
    await onProgress?.(stage,"failed",message).catch(()=>undefined);
    throw error;
  }
}
