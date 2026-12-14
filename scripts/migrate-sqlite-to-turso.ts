import {existsSync,mkdirSync,readFileSync} from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import {getResearchStore,migrateResearchStore,type ResearchStore} from '../server/research-db.js';

const envFile=path.resolve('.env');
if(existsSync(envFile))for(const line of readFileSync(envFile,'utf8').split(/\r?\n/)){const match=line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);if(match&&process.env[match[1]]===undefined)process.env[match[1]]=match[2].replace(/^(['"])(.*)\1$/,'$2')}
if(!process.env.TURSO_DATABASE_URL||!process.env.TURSO_AUTH_TOKEN)throw new Error('Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN before running the migration.');
process.env.USE_TURSO_DATABASE='true';
const sourcePath=path.resolve(process.env.SQLITE_SOURCE||path.join(process.env.DATA_DIR||'data','ooe-navi.sqlite'));
if(!existsSync(sourcePath))throw new Error(`SQLite source does not exist: ${sourcePath}`);
const source=new Database(sourcePath,{fileMustExist:true});
const sourceStore:ResearchStore={execute:async(sql,args=[])=>{
  const statement=source.prepare(sql);
  if(/^\s*(SELECT|PRAGMA)\b/i.test(sql))return{rows:statement.all(...args) as Record<string,unknown>[],rowsAffected:0};
  const result=statement.run(...args);return{rows:[],rowsAffected:result.changes};
}};
const target=await getResearchStore();
await migrateResearchStore(sourceStore);
await migrateResearchStore(target);

async function copyTable(table:'sessions'|'event_logs'|'daily_utterances',replaceDaily=false){
  const rows=(await sourceStore.execute(`SELECT * FROM ${table}`)).rows;
  for(const row of rows){
    const columns=Object.keys(row),marks=columns.map(()=>'?').join(','),names=columns.map(name=>`"${name}"`).join(',');
    await target.execute(`INSERT OR ${replaceDaily?'REPLACE':'IGNORE'} INTO ${table}(${names}) VALUES(${marks})`,columns.map(name=>row[name]??null));
  }
  return rows;
}
try{
  const sessions=await copyTable('sessions'),events=await copyTable('event_logs'),daily=await copyTable('daily_utterances',true);
  const targetSessions=await target.execute('SELECT session_id FROM sessions'),targetEvents=await target.execute('SELECT id,session_id FROM event_logs');
  const sessionIds=new Set(targetSessions.rows.map(row=>String(row.session_id)));
  const eventSessionIds=new Set(targetEvents.rows.map(row=>String(row.session_id)));
  const missingSessions=[...new Set(sessions.map(row=>String(row.session_id)))].filter(id=>!sessionIds.has(id));
  const missingEventSessions=[...new Set(events.map(row=>String(row.session_id)))].filter(id=>!eventSessionIds.has(id));
  const eventKeys=new Set(targetEvents.rows.map(row=>`${row.session_id}:${row.id}`));
  const missingEvents=events.map(row=>`${row.session_id}:${row.id}`).filter(key=>!eventKeys.has(key));
  const counts={sessions:{source:sessions.length,target:targetSessions.rows.length,missing_ids:missingSessions},event_logs:{source:events.length,target:targetEvents.rows.length,missing_event_ids:missingEvents,missing_session_ids:missingEventSessions},daily_utterances:{source:daily.length,target:(await target.execute('SELECT id FROM daily_utterances')).rows.length}};
  console.log(JSON.stringify(counts,null,2));
  if(missingSessions.length||missingEventSessions.length||missingEvents.length)process.exitCode=1;
}finally{source.close()}
