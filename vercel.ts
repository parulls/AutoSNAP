// A single repository, with explicitly different frontend/backend deployments.
export const config=process.env.AUTOSNAP_DEPLOYMENT_ROLE==="api"?{
  framework:"express",
  buildCommand:"npm run build:backend",
  regions:["sin1"],
  functions:{"server.ts":{
    maxDuration:300,
    includeFiles:"{app/scenario-catalog.json,app/snap-spec-catalog.json,migrations/**,node_modules/@sparticuz/chromium/bin/**}",
  }},
}:{framework:"nextjs",buildCommand:"npm run build",regions:["sin1"]};
