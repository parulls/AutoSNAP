import {createRequire as __createRequireHttp} from "node:module";
const __requireHttp=__createRequireHttp(import.meta.url);
const {RunEvidenceService}=__requireHttp("../backend/dist/run-evidence.js");
import assert from "node:assert/strict";
import test from "node:test";
import {configureBalanceExpectation} from "./balance-expectation-fixture.mjs";
import {createRequire} from "node:module";
import {generateKeyPairSync,randomBytes} from "node:crypto";
const require=createRequire(import.meta.url);
const {DatabaseService}=require("../backend/dist/database.service.js");
const {saveConnection}=require("../backend/dist/connection.js");
const {AutoSnapController}=require("../backend/dist/app.js");
const {RunEngine}=require("../backend/dist/run-engine.js");
const {encrypt}=require("../backend/dist/security.js");
const {request}=require("playwright-core");

test("Dev Site drafts and endpoint-first services run with the right owner and preserve history",async()=>{
  process.env.NODE_ENV="test";process.env.AUTOSNAP_TEST_PGLITE="memory://";process.env.AUTOSNAP_ENCRYPTION_KEY=randomBytes(32).toString("base64");
  process.env.AUTOSNAP_RECAPTCHA_SITE_KEY="test-site";process.env.AUTOSNAP_RECAPTCHA_SECRET_KEY="test-secret";process.env.AUTOSNAP_RECAPTCHA_HOSTNAMES="localhost";
  const savedFetch=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>({success:true,hostname:"localhost"})});
  const db=new DatabaseService();await db.onModuleInit();
  const engine=new RunEngine(),controller=new AutoSnapController(db, engine, null, null, new RunEvidenceService(db, null));
  let session="";
  const invoke=async(action,payload={})=>{
    const req={headers:{cookie:session},hostname:"localhost",body:{action,...payload}};
    const res={code:200,status(n){this.code=n;return this;},json(body){return {status:this.code,body};},cookie(k,v){session=k+"="+v;}};
    return controller.action(req,res);
  };
  try{
    await invoke("setup",{username:"admin-dev",email:"admin-dev@example.test",password:"long-password-123",recaptchaToken:"test-token"});
    for (const data of [{}, { email: "invalid", password: "dummy" }, { email: "qa@example.test" }]) {
      assert.equal((await invoke("save", {kind:"snap_user",name:"QA",data})).status,400);
    }
    const user=(await invoke("save",{kind:"snap_user",name:"Mentor",data:{email:"mentor@example.test",password:"dummy-password"}})).body;
    const other=(await invoke("save",{kind:"snap_user",name:"User berbeda",data:{email:"other@example.test",password:"dummy-password"}})).body;
    const previous = await db.one("SELECT data FROM autosnap_records WHERE id=$1",[user.id]);
    assert.notEqual(previous.data.password,"dummy-password");
    assert.equal((await invoke("save",{id:user.id,kind:"snap_user",name:"Mentor QA",data:{email:"mentor@example.test",password:""}})).status,200);
    const edited = await db.one("SELECT data FROM autosnap_records WHERE id=$1",[user.id]);
    assert.equal(edited.data.password,previous.data.password);
    const connection=await saveConnection(db,{name:"Dev Site belum lengkap",userId:user.id,environment:{mode:"live"}});
    const environment=await db.one("SELECT * FROM autosnap_records WHERE id=$1",[connection.id]);
    assert.equal(environment.data.mode,"portal","saveConnection always forces ASPI Sandbox");
    assert.equal(environment.data.executionMode,"portal");
    const client=await db.one("SELECT * FROM autosnap_records WHERE id=$1",[connection.clientId]);
    assert.equal(client.data.channelId,"95221");assert.equal(client.partner_id,null);
    const savedEndpoint=await invoke("save",{kind:"endpoint",name:"Saldo Bank Sumut",data:{method:"POST",path:"/api/v1.0/balance-inquiry",portalUrl:"https://apidevportal.aspi-indonesia.or.id/api-services/informasi-saldo"}});
    const endpointId=savedEndpoint.body.id;
    assert.equal((await invoke("save",{kind:"service",name:"Saldo tanpa endpoint",data:{module:"Informasi Saldo",code:"11"}})).status,400);
    const savedService=await invoke("save",{kind:"service",name:"Informasi Saldo",parentId:endpointId,data:{module:"Informasi Saldo",code:"11",requestBody:JSON.stringify({accountNo:"1234567890"})}});
    await configureBalanceExpectation(db,savedService.body.id);
    const input={clientId:connection.clientId,projectId:connection.projectId,environmentId:connection.id,userId:user.id,serviceId:savedService.body.id,endpointId,body:JSON.stringify({accountNo:"1234567890"})};
    let hitCount=0;engine.hit=async()=>{hitCount++;throw Error("Must not reach the network for an incomplete draft");};
    const blocked=await invoke("run",input);
    assert.equal(blocked.status,400);assert.match(blocked.body.error,/browser ASPI|Client ID|Private Key/);assert.equal(hitCount,0);
    await saveConnection(db,{environmentId:connection.id,userId:user.id,client:{clientId:"client-qa",clientSecret:"secret",privateKey:"fake-for-stub-only"},environment:{mode:"mock"}});
    const forced=await db.one("SELECT * FROM autosnap_records WHERE id=$1",[connection.id]);
    assert.equal(forced.data.mode,"portal","mock/live are rejected on save for Dev Site");
    // Legacy mock rows remain runnable for history continuity when mode is set outside the form.
    await db.query("UPDATE autosnap_records SET data=data || '{\"mode\":\"mock\",\"executionMode\":\"mock\"}'::jsonb WHERE id=$1",[connection.id]);
    engine.hit=async(args)=>{assert.equal(args.authFlow,"token_b2b","legacy manual token configuration must not bypass Security");return {status:200,body:{responseCode:"2001100",responseMessage:"Successful"},request:{method:args.method,path:args.path}};};
    const result=await invoke("run",input);assert.equal(result.status,200);assert.equal(result.body.status,"PASSED");
    assert.equal((await invoke("run",{...input,userId:other.id})).status,400);
    const customBody=JSON.stringify({accountNo:"9876543210"});
    await invoke("save",{kind:"service",id:savedService.body.id,name:"Saldo baru",parentId:endpointId,data:{requestBody:customBody}});
    const service=await db.one("SELECT * FROM autosnap_records WHERE id=$1",[savedService.body.id]);
    assert.equal(service.data.requestBody,customBody);
    assert.equal((await invoke("delete",{id:user.id})).status,409,"linked User SNAP cannot be deleted");
    assert.equal((await invoke("delete",{id:connection.id})).status,200);
    assert.equal(await db.one("SELECT id FROM autosnap_records WHERE id=$1",[connection.clientId]),null,"hidden client is cleaned up");
    assert.ok(await db.one("SELECT id FROM autosnap_runs WHERE id=$1",[result.body.id]),"history survives removing the target");
    await db.upgradeDevSiteModel();
    const migrated=await db.one("SELECT * FROM autosnap_records WHERE id='seed-service-10'");
    assert.equal(migrated.parent_id,"seed-endpoint-10");
    const seedEndpoint=await db.one("SELECT * FROM autosnap_records WHERE id='seed-endpoint-10'");
    assert.equal(seedEndpoint.parent_id,null);
    assert.equal(JSON.parse(migrated.data.requestBody).accountNo,"2000100101");
  }finally{globalThis.fetch=savedFetch;await db.onModuleDestroy();}
});

test("custom token path is used and failed Security does not send Balance Inquiry",async()=>{
  process.env.AUTOSNAP_ENCRYPTION_KEY=randomBytes(32).toString("base64");
  process.env.AUTOSNAP_ALLOWED_HOSTS="bank.example";
  const {privateKey}=generateKeyPairSync("rsa",{modulusLength:2048,privateKeyEncoding:{type:"pkcs8",format:"pem"},publicKeyEncoding:{type:"spki",format:"pem"}});
  const client={id:"client",partner_id:"client-key",data:{clientId:"client-key",clientSecret:encrypt("secret"),privateKey:encrypt(privateKey),channelId:"95221"}};
  const calls=[],saved=request.newContext;
  request.newContext=async()=>({fetch:async(url,options)=>{calls.push({url,...options});return {status:()=>401,text:async()=>JSON.stringify({responseCode:"4017300"}),headers:()=>({})};},dispose:async()=>{}});
  try{
    const result=await new RunEngine().hit({baseUrl:"https://bank.example",path:"/bank/v1/balance",method:"POST",body:{accountNo:"1234567890"},client,user:null,scenarioId:null,externalId:"123",extraHeaders:{},authFlow:"token_b2b",tokenPath:"/bank/security/token"});
    assert.equal(calls.length,1);assert.equal(calls[0].url,"https://bank.example/bank/security/token");
    assert.equal(result.status,null,"Balance Inquiry tidak menghasilkan HTTP status karena tidak pernah dikirim");
    assert.equal(result.body.prerequisiteHttpStatus,401,"status 401 berasal dari prerequisite Security");
    assert.match(result.body.error,/API target tidak dikirim/);
    assert.equal(result.request.steps[0].name,"Access Token B2B");
    assert.equal(calls[0].headers["Content-Type"],"application/json");
  }finally{request.newContext=saved;}
});
