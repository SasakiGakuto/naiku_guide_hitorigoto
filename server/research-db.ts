import {existsSync,mkdirSync,readFileSync} from 'node:fs';
import path from 'node:path';
import dailyUtterances from '../src/daily-utterances.json' with { type: 'json' };

export type DbResult={rows:Record<string,unknown>[];rowsAffected:number};
export type ResearchStore={execute:(sql:string,args?:unknown[])=>Promise<DbResult>;close?:()=>void};
export type ApiResult={status:number;body:unknown};

export function createTursoStore(databaseUrl:string,authToken:string,fetcher:typeof fetch=fetch):ResearchStore{
  const endpoint=new URL(databaseUrl.replace(/^libsql:/,'https:'));
  endpoint.pathname=`${endpoint.pathname.replace(/\/$/,'')}/v2/pipeline`;
  const encodeValue=(value:unknown)=>value===null||value===undefined?{type:'null'}:typeof value==='boolean'?{type:'integer',value:value?'1':'0'}:typeof value==='number'?Number.isSafeInteger(value)?{type:'integer',value:String(value)}:{type:'float',value}:{type:'text',value:String(value)};
  const decodeValue=(value:any):unknown=>value?.type==='null'?null:value?.type==='integer'?Number(value.value):value?.type==='float'?value.value:value?.type==='blob'?value.base64:value?.value;
  return{execute:async(sql,args=[])=>{
    const response=await fetcher(endpoint,{method:'POST',headers:{authorization:`Bearer ${authToken}`,'content-type':'application/json'},body:JSON.stringify({baton:null,requests:[{type:'execute',stmt:{sql,...(args.length?{args:args.map(encodeValue)}:{})}},{type:'close'}]})});
    if(!response.ok)throw new Error(`Turso request failed with HTTP ${response.status}`);
    const payload=await response.json() as {results?:Array<{type:string;error?:{message?:string};response?:{result?:{cols?:Array<{name:string}>;rows?:unknown[][];affected_row_count?:string|number}}}>};
    const executed=payload.results?.[0];if(!executed||executed.type==='error')throw new Error(executed?.error?.message||'Turso query failed');
    const result=executed.response?.result;if(!result)throw new Error('Turso query returned no result');
    const columns=result.cols?.map(column=>column.name??'')??[];
    const rows=(result.rows??[]).map(row=>Object.fromEntries(columns.map((name,index)=>[name,decodeValue(row[index])])));
    return{rows,rowsAffected:Number(result.affected_row_count??0)};
  }};
}

const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const knownEvents=new Set(['session_started','utterance_shown','daily_utterance_shown','daily_utterance_deferred','detail_opened','detail_returned','external_link_click','sulky_shown','sulky_check','manual_location_changed','return_guidance_started','return_warning_shown','train_changed','station_returned','session_finished','gps_fix','gps_error','shared_area_entered','shared_area_exited','shared_area_utterance_due','exploration_area_enter','exploration_area_exit','exploration_start','spot_discovered','spot_utterance_shown','debug_manual']);
const safeJson=(value:unknown)=>JSON.stringify(value??null);

export async function migrateResearchStore(store:ResearchStore){
  await store.execute(`CREATE TABLE IF NOT EXISTS sessions(session_id TEXT PRIMARY KEY,route_id TEXT,train_time TEXT,train_direction TEXT,started_at TEXT,status TEXT DEFAULT 'guiding',finished_at TEXT,visitor_id TEXT,arrival_mode TEXT NOT NULL DEFAULT 'train')`);
  await store.execute(`CREATE TABLE IF NOT EXISTS event_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,session_id TEXT,event_type TEXT,timestamp TEXT,spot_id TEXT,topic_id TEXT,emotion TEXT,utterance_id TEXT,candidate_emotions TEXT,selection_weights TEXT,notification_played INTEGER,arrival_method TEXT,payload TEXT,visitor_id TEXT,dedupe_key TEXT)`);
  await store.execute('CREATE INDEX IF NOT EXISTS idx_events_session ON event_logs(session_id)');
  await store.execute('CREATE TABLE IF NOT EXISTS daily_utterances(id TEXT PRIMARY KEY,text TEXT NOT NULL,category TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,weight REAL NOT NULL DEFAULT 1)');
  for(const [table,column,definition] of [['sessions','train_direction','TEXT'],['sessions','visitor_id','TEXT'],['sessions','arrival_mode',"TEXT NOT NULL DEFAULT 'train'"],['event_logs','visitor_id','TEXT'],['event_logs','dedupe_key','TEXT']] as const){
    const cols=await store.execute(`PRAGMA table_info(${table})`);
    if(!cols.rows.some(row=>row.name===column))try{await store.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)}catch(error){const refreshed=await store.execute(`PRAGMA table_info(${table})`);if(!refreshed.rows.some(row=>row.name===column))throw error}
  }
  await store.execute('CREATE INDEX IF NOT EXISTS idx_sessions_visitor ON sessions(visitor_id)');
  await store.execute('CREATE INDEX IF NOT EXISTS idx_events_visitor_session ON event_logs(visitor_id,session_id)');
  await store.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_events_dedupe_key ON event_logs(dedupe_key) WHERE dedupe_key IS NOT NULL');
  for(const sql of [
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_event_unique_utterance ON event_logs(session_id,event_type,utterance_id) WHERE utterance_id IS NOT NULL AND event_type IN ('utterance_shown','daily_utterance_shown','spot_utterance_shown','sulky_shown')",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_event_unique_discovery ON event_logs(session_id,spot_id) WHERE event_type='spot_discovered' AND spot_id IS NOT NULL",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_event_unique_session_finish ON event_logs(session_id) WHERE event_type='session_finished'",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_event_unique_return_guidance ON event_logs(session_id) WHERE event_type='return_guidance_started'"
  ])try{await store.execute(sql)}catch(error){console.warn({feature:'research-log',phase:'legacy-dedup-index',errorName:error instanceof Error?error.name:'UnknownError'})}
  for(const item of dailyUtterances as Array<{id:string;text:string;category:string;enabled:boolean;weight:number}>){
    await store.execute('INSERT OR IGNORE INTO daily_utterances(id,text,category,enabled,weight) VALUES(?,?,?,?,?)',[item.id,item.text,item.category,Number(item.enabled),item.weight]);
  }
}

export async function createSession(body:unknown,store:ResearchStore):Promise<ApiResult>{
  const x=body as Record<string,any>|null;
  if(!x||!uuidPattern.test(x.session_id||'')||!uuidPattern.test(x.visitor_id||'')||typeof x.route_id!=='string'||!x.route_id.trim()||x.route_id.length>100)return{status:400,body:{error:'valid visitor_id, session_id, and route_id are required'}};
  const arrivalMode=x.arrival_mode??'train';
  if(!['train','car','bicycle','other'].includes(arrivalMode))return{status:400,body:{error:'arrival_mode must be train, car, bicycle, or other'}};
  await store.execute('INSERT OR IGNORE INTO sessions(session_id,route_id,train_time,train_direction,started_at,status,visitor_id,arrival_mode) VALUES(?,?,?,?,?,?,?,?)',[x.session_id,x.route_id,x.train_time??null,x.train_direction??null,x.started_at??new Date().toISOString(),'active',x.visitor_id,arrivalMode]);
  const row=(await store.execute('SELECT visitor_id FROM sessions WHERE session_id=?',[x.session_id])).rows[0] as {visitor_id:string|null}|undefined;
  if(row?.visitor_id&&row.visitor_id!==x.visitor_id)return{status:409,body:{error:'session belongs to a different visitor'}};
  if(!row?.visitor_id)await store.execute('UPDATE sessions SET visitor_id=? WHERE session_id=? AND visitor_id IS NULL',[x.visitor_id,x.session_id]);
  return{status:200,body:{ok:true}};
}

const scrubSensitive=(value:unknown):unknown=>{
  if(Array.isArray(value))return value.map(scrubSensitive);
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value as Record<string,unknown>).filter(([key])=>!/(?:^|_)(?:lat|lon|lng|latitude|longitude|coordinates?|coords)(?:_|$)|^(?:question|answer|question_text|answer_text|history|prompt|transcript|conversation)$/i.test(key)).map(([key,item])=>[key,scrubSensitive(item)]));
  return value;
};

export async function createEvent(body:unknown,store:ResearchStore):Promise<ApiResult>{
  const x=body as Record<string,any>|null;
  if(!x||!uuidPattern.test(x.session_id||'')||!uuidPattern.test(x.visitor_id||'')||typeof x.event_type!=='string')return{status:400,body:{error:'valid visitor_id, session_id, and event_type are required'}};
  if(x.event_type.length>80||['spot_id','topic_id','emotion','utterance_id','daily_utterance_id','timestamp','clicked_at','arrival_method'].some(key=>x[key]!=null&&typeof x[key]!=='string'))return{status:400,body:{error:'invalid event fields'}};
  if(!knownEvents.has(x.event_type)||/question|answer|ai_/i.test(x.event_type))return{status:400,body:{error:'unsupported event_type'}};
  // GPS fixes are intentionally not part of the research dataset; store only arrivals/area transitions.
  if(x.event_type==='gps_fix')return{status:200,body:{ok:true,recorded:false}};
  const owner=(await store.execute('SELECT visitor_id FROM sessions WHERE session_id=?',[x.session_id])).rows[0] as {visitor_id:string|null}|undefined;
  if(owner?.visitor_id&&owner.visitor_id!==x.visitor_id)return{status:403,body:{error:'visitor does not own this session'}};
  if(owner&&!owner.visitor_id)await store.execute('UPDATE sessions SET visitor_id=? WHERE session_id=? AND visitor_id IS NULL',[x.visitor_id,x.session_id]);
  const utteranceId=x.utterance_id||x.daily_utterance_id;
  const dedupeKey=x.event_type==='spot_discovered'&&typeof x.spot_id==='string'?`discovery:${x.session_id}:${x.spot_id}`:
    x.event_type==='session_finished'||x.event_type==='return_guidance_started'?`${x.event_type}:${x.session_id}`:
    ['utterance_shown','daily_utterance_shown','spot_utterance_shown','sulky_shown'].includes(x.event_type)&&utteranceId?`utterance:${x.session_id}:${x.event_type}:${utteranceId}`:null;
  const duplicateQuery=x.event_type==='spot_discovered'&&typeof x.spot_id==='string'?{sql:'SELECT id FROM event_logs WHERE session_id=? AND event_type=? AND spot_id=? LIMIT 1',args:[x.session_id,x.event_type,x.spot_id]}:
    x.event_type==='session_finished'||x.event_type==='return_guidance_started'?{sql:'SELECT id FROM event_logs WHERE session_id=? AND event_type=? LIMIT 1',args:[x.session_id,x.event_type]}:
    ['utterance_shown','daily_utterance_shown','spot_utterance_shown','sulky_shown'].includes(x.event_type)&&utteranceId?{sql:'SELECT id FROM event_logs WHERE session_id=? AND event_type=? AND utterance_id=? LIMIT 1',args:[x.session_id,x.event_type,utteranceId]}:undefined;
  if(duplicateQuery&&(await store.execute(duplicateQuery.sql,duplicateQuery.args)).rows.length){
    if(x.event_type==='session_finished')await store.execute('UPDATE sessions SET status="ended",finished_at=? WHERE session_id=? AND visitor_id=?',[x.finished_at||x.timestamp||new Date().toISOString(),x.session_id,x.visitor_id]);
    return{status:200,body:{ok:true}};
  }
  const data=scrubSensitive(x) as Record<string,any>;
  await store.execute(`INSERT OR IGNORE INTO event_logs(visitor_id,session_id,event_type,timestamp,spot_id,topic_id,emotion,utterance_id,candidate_emotions,selection_weights,notification_played,arrival_method,payload,dedupe_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[
    x.visitor_id,x.session_id,x.event_type,x.timestamp||x.clicked_at||new Date().toISOString(),x.spot_id||null,x.topic_id||null,x.emotion||null,utteranceId||null,safeJson(x.candidate_emotions||[]),safeJson(x.selection_weights||{}),x.notification_played==null?null:Number(Boolean(x.notification_played)),x.arrival_method||null,safeJson(data),dedupeKey
  ]);
  if(x.event_type==='train_changed')await store.execute('UPDATE sessions SET train_time=?,train_direction=? WHERE session_id=? AND visitor_id=?',[x.new_train||null,x.train_direction||null,x.session_id,x.visitor_id]);
  if(x.event_type==='session_finished')await store.execute('UPDATE sessions SET status="ended",finished_at=? WHERE session_id=? AND visitor_id=?',[x.finished_at||x.timestamp||new Date().toISOString(),x.session_id,x.visitor_id]);
  return{status:200,body:{ok:true}};
}

export async function getDailyUtterances(store:ResearchStore):Promise<ApiResult>{
  const rows=await store.execute('SELECT id,text,category,enabled,weight FROM daily_utterances WHERE enabled=1 ORDER BY id');
  return{status:200,body:rows.rows.map(row=>({...row,enabled:Boolean(row.enabled)}))};
}

let researchStorePromise:Promise<ResearchStore>|undefined;
export function getResearchStore():Promise<ResearchStore>{
  researchStorePromise??=createResearchStore();
  return researchStorePromise;
}

async function createResearchStore():Promise<ResearchStore>{
  if(process.env.VERCEL==='1'||process.env.USE_TURSO_DATABASE==='true'){
    if(!process.env.TURSO_DATABASE_URL||!process.env.TURSO_AUTH_TOKEN)throw new Error('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are required for the persistent production database');
    const store=createTursoStore(process.env.TURSO_DATABASE_URL,process.env.TURSO_AUTH_TOKEN);
    await migrateResearchStore(store);
    return store;
  }
  const envFile=path.resolve('.env');
  if(existsSync(envFile))for(const line of readFileSync(envFile,'utf8').split(/\r?\n/)){const match=line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);if(match&&process.env[match[1]]===undefined)process.env[match[1]]=match[2].replace(/^(['"])(.*)\1$/,'$2')}
  return createLocalResearchStore(path.resolve(process.env.DATA_DIR||'data'));
}

export async function createLocalResearchStore(dataDir:string):Promise<ResearchStore>{
  mkdirSync(dataDir,{recursive:true});
  const {default:Database}=await import('better-sqlite3');
  const db=new Database(path.join(dataDir,'ooe-navi.sqlite'));db.pragma('journal_mode = WAL');
  const store:ResearchStore={execute:async(sql,args=[])=>{
    const statement=db.prepare(sql);
    if(/^\s*(SELECT|PRAGMA)\b/i.test(sql))return{rows:statement.all(...args) as Record<string,unknown>[],rowsAffected:0};
    const result=statement.run(...args);return{rows:[],rowsAffected:result.changes};
  },close:()=>db.close()};
  await migrateResearchStore(store);
  return store;
}

