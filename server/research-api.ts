import {createEvent,createSession,getDailyUtterances,getResearchStore} from './research-db.js';

const headers={'content-type':'application/json; charset=utf-8','cache-control':'no-store'};
export async function readBody(request:Request):Promise<{body?:unknown;error?:Response}>{
  if(!request.headers.get('content-type')?.toLowerCase().includes('application/json'))return{error:new Response(JSON.stringify({error:'invalid_content_type'}),{status:415,headers})};
  const text=await request.text();if(text.length>64*1024)return{error:new Response(JSON.stringify({error:'request_too_large'}),{status:413,headers})};
  try{return{body:JSON.parse(text)}}catch{return{error:new Response(JSON.stringify({error:'invalid_json'}),{status:400,headers})}}
}
export async function postResearch(request:Request,kind:'session'|'event'):Promise<Response>{
  try{const parsed=await readBody(request);if(parsed.error)return parsed.error;const store=await getResearchStore(),result=kind==='session'?await createSession(parsed.body,store):await createEvent(parsed.body,store);return new Response(JSON.stringify(result.body),{status:result.status,headers})}
  catch(error){console.error({feature:'research-log',phase:`vercel.${kind}`,errorName:error instanceof Error?error.name:'UnknownError',httpStatus:503});return new Response(JSON.stringify({error:'research_storage_unavailable'}),{status:503,headers})}
}
export async function dailyUtterances():Promise<Response>{
  try{const result=await getDailyUtterances(await getResearchStore());return new Response(JSON.stringify(result.body),{status:result.status,headers})}
  catch(error){console.error({feature:'research-log',phase:'vercel.daily-utterances',errorName:error instanceof Error?error.name:'UnknownError',httpStatus:503});return new Response(JSON.stringify({error:'research_storage_unavailable'}),{status:503,headers})}
}
