import {aspiDownloadFixture} from "./aspi-download-fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const {DatabaseService}=require("../backend/dist/database.service.js");
const {createAccount}=require("../backend/dist/accounts.js");
const {AutoSnapController}=require("../backend/dist/app.js");
const {RunEvidenceService}=require("../backend/dist/run-evidence.js");
const {pdfAccountLease}=require("../backend/dist/aspi-session-manager.js");
const {sha256}=require("../backend/dist/security.js");
const {randomUUID}=require("node:crypto");

test("proses ulang bukti writes the same live testing log and does not resend the API",async()=>{
  process.env.NODE_ENV="test";process.env.AUTOSNAP_TEST_PGLITE="memory://";process.env.AUTOSNAP_ENCRYPTION_KEY=Buffer.alloc(32).toString("base64");
  const db=new DatabaseService();await db.onModuleInit();
  try{
    const adminId=await createAccount(db,{username:"log-admin",email:"log-admin@example.test",password:"history-password-123"},"admin",true);
    const now=new Date().toISOString();
    const activityId="aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeee11";
    const evaluation={mode:"HTTP_ONLY",snapValidationPerformed:false,outcome:"COMPLETED",stage:"evaluation",stageLabel:"Validasi HTTP",detail:"HTTP 200 sesuai expected 200.",suggestion:"",httpValidation:{expectedStatus:200,actualStatus:200,performed:true,matches:true,source:"target_api"}};
    const evidence={version:1,phase:"INCOMPLETE",retryCount:0,accountHash:sha256("snap-log@example.test"),beforeIds:[],operations:[{key:"op-0",path:"/api/v1.0/balance-inquiry",service:"balance",attempts:0,pdfReady:false,activity:{activityId,service:"balance",timestamp:now,downloadUrl:"https://apidevportal.aspi-indonesia.or.id/sandboxactivity/downloadreportactivity"}}]};
    await db.query("INSERT INTO autosnap_records(id,kind,name,parent_id,data,created_at,updated_at) VALUES('snap-log','snap_user','SNAP',null,$1::jsonb,$2,$2)",[JSON.stringify({email:"snap-log@example.test",password:"fixture"}),now]);
    const runId=randomUUID();
    await db.query("INSERT INTO autosnap_runs(id,operator_id,client_id,project_id,environment_id,user_id,service_id,endpoint_id,mode,status,http_status,response_code,expected_code,duration_ms,notes,request_json,response_json,created_at) VALUES($1,$2,'c','p','e','snap-log','s','ep','portal','COMPLETED',200,'2001100',null,10,'open',$3::jsonb,'{}'::jsonb,$4)",[runId,adminId,JSON.stringify({evaluation,evidence,outcome:"COMPLETED",progressLog:[{stage:"evidence",status:"failed",detail:"awal",at:now}]}),now]);
    let calls=0;
    const portal={collectEvidence:async input=>{calls++;assert.equal(input.leaseHeld,true);return input.operations.map(item=>({key:item.key,path:item.path,activity:item.activity,pdf:aspiDownloadFixture("live-log"),attempts:1}));}};
    const controller=new AutoSnapController(db,null,portal,null,new RunEvidenceService(db,portal));
    controller.user=async()=>({id:adminId,role:"admin",username:"log-admin",name:"Admin",privileges:[]});
    controller.enforceRateLimit=async()=>{};
    const progressId=randomUUID();
    const res={code:200,status(code){this.code=code;return this;},json(body){return {status:this.code,body};}};
    const result=await controller.action({body:{action:"retryAspiEvidence",id:runId,progressId},headers:{}},res);
    assert.equal(result.status,200,JSON.stringify(result.body));
    assert.equal(result.body.status,"PASSED");
    assert.equal(result.body.progressId,progressId);
    assert.equal(calls,1);
    const progress=await db.one("SELECT user_id,status,stage,steps FROM autosnap_test_progress WHERE id=$1",[progressId]);
    assert.equal(progress.user_id,adminId);
    assert.equal(progress.stage,"finished");
    assert.equal(progress.status,"completed");
    const steps=progress.steps;
    assert.ok(steps.some(step=>step.stage==="pdf_reprocessing"&&/tidak dijalankan ulang/i.test(step.detail)));
    assert.ok(steps.some(step=>step.stage==="pdf_store"&&step.status==="completed"));
    assert.equal(steps.at(-1).stage,"finished");
    const saved=await db.one("SELECT request_json FROM autosnap_runs WHERE id=$1",[runId]);
    assert.equal(saved.request_json.progressLog[0].detail,"awal");
    assert.ok(saved.request_json.progressLog.some(step=>step.stage==="pdf_reprocessing"));
    const user={id:"snap-log",kind:"snap_user",data:{email:"snap-log@example.test"}};
    await db.query("INSERT INTO autosnap_automation_leases(key,owner,expires_at,heartbeat_at) VALUES($1,'holder',$2,$3)",[pdfAccountLease(user),new Date(Date.now()+10*60_000).toISOString(),now]);
    const blockedId=randomUUID();
    await db.query("INSERT INTO autosnap_runs(id,operator_id,client_id,project_id,environment_id,user_id,service_id,endpoint_id,mode,status,http_status,response_code,expected_code,duration_ms,notes,request_json,response_json,created_at) VALUES($1,$2,'c','p','e','snap-log','s','ep','portal','COMPLETED',200,'2001100',null,10,'blocked',$3::jsonb,'{}'::jsonb,$4)",[blockedId,adminId,JSON.stringify({evaluation,evidence,outcome:"COMPLETED"}),now]);
    const blockedProgress=randomUUID();
    const blocked=await controller.action({body:{action:"retryAspiEvidence",id:blockedId,progressId:blockedProgress},headers:{}},res);
    assert.equal(blocked.status,200,JSON.stringify(blocked.body));
    assert.equal(blocked.body.processing,true);
    assert.equal(calls,1,"a held account lease must not open a second PDF download");
    const blockedLog=await db.one("SELECT status,stage,steps FROM autosnap_test_progress WHERE id=$1",[blockedProgress]);
    assert.equal(blockedLog.stage,"finished");
    assert.match(blockedLog.steps.at(-1).detail,/sedang dipakai|tidak dijalankan ulang/i);
  }finally{await db.onModuleDestroy();}
});

test("client simulator proses ulang bukti streams the testing log without pressing Send",async()=>{
  process.env.NODE_ENV="test";process.env.AUTOSNAP_TEST_PGLITE="memory://";process.env.AUTOSNAP_ENCRYPTION_KEY=Buffer.alloc(32).toString("base64");
  const db=new DatabaseService();await db.onModuleInit();
  try{
    const adminId=await createAccount(db,{username:"sim-log",email:"sim-log@example.test",password:"history-password-123"},"admin",true);
    const now=new Date().toISOString();
    const activityId="aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeee22";
    const evaluation={mode:"HTTP_ONLY",snapValidationPerformed:false,outcome:"COMPLETED",stage:"evaluation",stageLabel:"Validasi HTTP",detail:"HTTP 200",suggestion:"",httpValidation:{expectedStatus:200,actualStatus:200,performed:true,matches:true,source:"target_api"}};
    await db.query("INSERT INTO autosnap_records(id,kind,name,parent_id,data,created_at,updated_at) VALUES('snap-sim','snap_user','SNAP',null,$1::jsonb,$2,$2)",[JSON.stringify({email:"snap-sim@example.test",password:"fixture"}),now]);
    const runId=randomUUID();
    const request={evaluation,outcome:"COMPLETED",pdfCounts:{ready:0,required:1},aspiActivities:[{activityId,service:"Balance Inquiry",pdfReady:false,timestamp:now,downloadUrl:"https://apidevportal.aspi-indonesia.or.id/sandboxactivity/downloadreportactivity"}]};
    await db.query("INSERT INTO autosnap_runs(id,operator_id,client_id,project_id,environment_id,user_id,service_id,endpoint_id,mode,status,http_status,response_code,expected_code,duration_ms,notes,request_json,response_json,created_at) VALUES($1,$2,'c','p','e','snap-sim','s','ep','client_sim','COMPLETED',200,'2001100',null,10,'open',$3::jsonb,'{}'::jsonb,$4)",[runId,adminId,JSON.stringify(request),now]);
    let sends=0;
    const portal={
      collectEvidence:async()=>{throw new Error("Dev Site evidence must not run for Client Simulator");},
      redownloadClientSimulatorActivity:async(_user,id)=>{
        sends++;
        assert.equal(id,activityId);
        return {activity:{activityId,service:"Balance Inquiry",timestamp:now,downloadUrl:"https://apidevportal.aspi-indonesia.or.id/sandboxactivity/downloadreportactivity"},pdf:aspiDownloadFixture("sim-log")};
      },
    };
    const controller=new AutoSnapController(db,null,portal,null,new RunEvidenceService(db,portal));
    controller.user=async()=>({id:adminId,role:"admin",username:"sim-log",name:"Admin",privileges:[]});
    controller.enforceRateLimit=async()=>{};
    const progressId=randomUUID();
    const res={code:200,status(code){this.code=code;return this;},json(body){return {status:this.code,body};}};
    const result=await controller.action({body:{action:"retryAspiEvidence",id:runId,activityId,progressId},headers:{}},res);
    assert.equal(result.status,200,JSON.stringify(result.body));
    assert.equal(result.body.progressId,progressId);
    assert.equal(sends,1);
    const progress=await db.one("SELECT status,stage,steps FROM autosnap_test_progress WHERE id=$1",[progressId]);
    assert.equal(progress.stage,"finished");
    assert.equal(progress.status,"completed");
    assert.ok(progress.steps.some(step=>step.stage==="pdf_download"&&/tidak dikirim ulang/i.test(step.detail)));
    assert.ok(progress.steps.some(step=>step.stage==="pdf_store"&&step.status==="completed"));
    const saved=await db.one("SELECT request_json FROM autosnap_runs WHERE id=$1",[runId]);
    assert.ok(saved.request_json.progressLog.some(step=>step.stage==="finished"));
  }finally{await db.onModuleDestroy();}
});
