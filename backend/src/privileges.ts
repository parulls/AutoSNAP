/** Module access. A granted module includes every feature in that module. */
export const privilegeKeys=[
  "dashboard",
  "dev_site",
  "client_simulator",
  "master_data",
  "user_management",
  "history_all",
  "api_workspace",
  "workspace_sensitive_response",
] as const;
export type PrivilegeKey=typeof privilegeKeys[number];
export type AccountRole="admin"|"petugas"|string;
export type ModuleName="dashboard"|"dev_site"|"client_simulator"|"master_data"|"user_management"|"history"|"api_workspace";
export type ModuleAction="view"|"create"|"update"|"delete"|"run"|"evidence"|"manage"|"view_all";

const defaultPrivileges:PrivilegeKey[]=["dashboard","dev_site","client_simulator"];

/** Old CRUD and split keys keep the module they already unlocked. */
const legacyModule:Record<string,PrivilegeKey>={
  dashboard:"dashboard",
  dev_site:"dev_site",
  dev_site_evidence:"dev_site",
  client_simulator:"client_simulator",
  client_simulator_manage:"client_simulator",
  master_data:"master_data",
  master_data_create:"master_data",
  master_data_update:"master_data",
  master_data_delete:"master_data",
  user_management:"user_management",
  user_management_create:"user_management",
  user_management_update:"user_management",
  user_management_delete:"user_management",
  history_all:"history_all",
  api_workspace:"api_workspace",
  workspace_sensitive_response:"workspace_sensitive_response",
};

/** `tester` remains the legacy stored value for petugas. Other ids are roles from autosnap_roles. */
export function normalizeRole(role:unknown):string|null{
  if(typeof role!=="string")return null;
  const value=role.trim().toLowerCase();
  if(value==="admin")return "admin";
  if(value==="petugas"||value==="tester")return "petugas";
  if(/^[a-z][a-z0-9_]{1,39}$/.test(value))return value;
  return null;
}
export function assertAccountRole(role:string|null):asserts role is string{
  if(!role)throw {error:"Peran akun tidak valid.",status:400};
}

export function normalizedPrivileges(value:unknown,role:string):PrivilegeKey[]{
  if(role==="admin")return [...privilegeKeys];
  if(!Array.isArray(value))return [...defaultPrivileges];
  const keys:PrivilegeKey[]=[];
  for(const entry of value){
    const granted=typeof entry==="string"?legacyModule[entry]:undefined;
    if(granted&&!keys.includes(granted))keys.push(granted);
  }
  return keys;
}

export function hasPrivilege(user:{role:string;privileges?:unknown},key:PrivilegeKey){
  if(user.role==="admin")return true;
  const role=normalizeRole(user.role)??"petugas";
  return normalizedPrivileges(user.privileges,role).includes(key);
}

/** Any action on a module is allowed once that module privilege is held. History Semua Pengguna stays separate. */
export function can(user:{role:string;privileges?:unknown},module:ModuleName,action:ModuleAction="view"){
  if(user.role==="admin")return true;
  const role=normalizeRole(user.role)??"petugas";
  const keys=normalizedPrivileges(user.privileges,role);
  if(module==="history"){
    if(action==="view_all")return keys.includes("history_all");
    return keys.includes("dashboard")||keys.includes("dev_site")||keys.includes("client_simulator")||keys.includes("api_workspace")||keys.includes("history_all");
  }
  return keys.includes(module);
}

/** Prevent privilege escalation: assignees may only receive privileges the actor already holds (admins exempt). */
export function assertAssignablePrivileges(actor:{role:string;privileges?:unknown},requested:unknown){
  const next=normalizedPrivileges(requested,"petugas");
  if(normalizeRole(actor.role)==="admin")return next;
  const allowed=new Set(normalizedPrivileges(actor.privileges,"petugas"));
  if(next.some(key=>!allowed.has(key)))throw {error:"Tidak dapat memberikan privilege yang tidak Anda miliki.",status:403};
  return next;
}

export const privilegeLabels:Record<PrivilegeKey,string>={
  dashboard:"Dashboard",
  dev_site:"Dev Site Client",
  client_simulator:"Client Simulator",
  master_data:"Master Data",
  user_management:"User Management",
  history_all:"History Semua Pengguna",
  api_workspace:"API Workspace",
  workspace_sensitive_response:"Lihat kredensial pada response langsung API Workspace",
};
