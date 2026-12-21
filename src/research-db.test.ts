import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import Database from 'better-sqlite3';
import {createEvent,createLocalResearchStore,createSession,createTursoStore,getDailyUtterances,migrateResearchStore,type ResearchStore} from '../server/research-db.js';
import {postResearch} from '../server/research-api.js';

const visitor='d8963db0-ef58-481f-8ca3-714e9f6f1cbf';
const session='f03c75d8-2cd3-46bc-92bc-10fc2658b68c';
function memoryStore(){
  const db=new Database(':memory:');
  const store:ResearchStore={execute:async(sql,args=[])=>{
    const statement=db.prepare(sql);
    if(/^\s*(SELECT|PRAGMA)\b/i.test(sql))return{rows:statement.all(...args) as Record<string,unknown>[],rowsAffected:0};
    const result=statement.run(...args);return{rows:[],rowsAffected:result.changes};
  }};
  return{db,store};
}

test('research schema migration is repeatable and daily utterances are seeded once',async()=>{
  const {db,store}=memoryStore();
  try{
    await migrateResearchStore(store);await migrateResearchStore(store);
    const utterances=await getDailyUtterances(store);
    assert.equal(utterances.status,200);
    assert.ok(Array.isArray(utterances.body)&&utterances.body.length>0);
    assert.equal((await store.execute('SELECT COUNT(*) AS count FROM daily_utterances')).rows[0].count,(utterances.body as unknown[]).length);
  }finally{db.close()}
});

test('local SQLite keeps a session and event after closing and reopening the database',async()=>{
  const directory=mkdtempSync(path.join(tmpdir(),'ooe-research-'));
  try{
    const first=await createLocalResearchStore(directory);
    await createSession({visitor_id:visitor,session_id:session,route_id:'course-1',started_at:'2026-12-14T01:00:00.000Z'},first);
    await createEvent({visitor_id:visitor,session_id:session,event_type:'spot_discovered',spot_id:'M02'},first);
    first.close?.();
    const reopened=await createLocalResearchStore(directory);
    try{
      assert.equal((await reopened.execute('SELECT visitor_id FROM sessions WHERE session_id=?',[session])).rows[0].visitor_id,visitor);
      assert.equal((await reopened.execute('SELECT COUNT(*) AS count FROM event_logs WHERE session_id=?',[session])).rows[0].count,1);
    }finally{reopened.close?.()}
  }finally{
    const target=path.resolve(directory),tempRoot=path.resolve(tmpdir());
    if(!target.startsWith(`${tempRoot}${path.sep}`))throw new Error('Refusing to remove test data outside the temporary directory');
    rmSync(target,{recursive:true,force:true});
  }
});

test('Turso adapter sends authenticated Hrana statements and decodes SQLite rows',async()=>{
  let requestUrl='';let requestInit:RequestInit|undefined;
  const fakeFetch:typeof fetch=async(input,init)=>{
    requestUrl=String(input);requestInit=init;
    return new Response(JSON.stringify({results:[{type:'ok',response:{type:'execute',result:{cols:[{name:'id'},{name:'enabled'}],rows:[[{type:'integer',value:'12'},{type:'integer',value:'1'}]],affected_row_count:'1'}}},{type:'ok',response:{type:'close'}}]}),{status:200});
  };
  const store=createTursoStore('libsql://example-org.turso.io','token-secret',fakeFetch);
  const result=await store.execute('SELECT ? AS id, ? AS enabled',[12,true]);
  assert.equal(requestUrl,'https://example-org.turso.io/v2/pipeline');
  assert.equal(new Headers(requestInit?.headers).get('authorization'),'Bearer token-secret');
  const payload=JSON.parse(String(requestInit?.body));
  assert.deepEqual(payload.requests[0].stmt.args,[{type:'integer',value:'12'},{type:'integer',value:'1'}]);
  assert.equal(payload.requests[1].type,'close');
  assert.deepEqual(result.rows,[{id:12,enabled:1}]);assert.equal(result.rowsAffected,1);
});

test('sessions and events retain their visitor/session and duplicate discoveries are ignored without storing coordinates',async()=>{
  const {db,store}=memoryStore();
  try{
    await migrateResearchStore(store);
    assert.equal((await createSession({visitor_id:visitor,session_id:session,route_id:'course-1',train_time:'18:00',arrival_mode:'bicycle',started_at:'2026-12-14T01:00:00.000Z'},store)).status,200);
    assert.equal((await store.execute('SELECT arrival_mode FROM sessions WHERE session_id=?',[session])).rows[0].arrival_mode,'bicycle');
    const event={visitor_id:visitor,session_id:session,event_type:'spot_discovered',spot_id:'M01',question_spot_id:'M02',lat:35.4,lon:135.1,discovered_at:'2026-12-14T01:05:00.000Z'};
    const replays=await Promise.all([createEvent(event,store),createEvent(event,store)]);
    assert.deepEqual(replays.map(result=>result.status),[200,200]);
    const records=await store.execute('SELECT visitor_id,session_id,payload FROM event_logs WHERE event_type=?',['spot_discovered']);
    assert.equal(records.rows.length,1);
    assert.equal(records.rows[0].visitor_id,visitor);assert.equal(records.rows[0].session_id,session);
    const payload=JSON.parse(String(records.rows[0].payload));assert.equal(payload.question_spot_id,'M02');assert.equal('lat' in payload,false);assert.equal('lon' in payload,false);
    await createEvent({visitor_id:visitor,session_id:session,event_type:'gps_fix',lat:35.4,lon:135.1},store);
    assert.equal((await store.execute('SELECT COUNT(*) AS count FROM event_logs')).rows[0].count,1);
    assert.equal((await createEvent({...event,visitor_id:'4c357ef5-01ab-4ba9-9688-3bb7c8e403a1'},store)).status,403);
  }finally{db.close()}
});

test('legacy duplicate events stay intact and later replays are still ignored',async()=>{
  const {db,store}=memoryStore();
  try{
    db.exec(`CREATE TABLE sessions(session_id TEXT PRIMARY KEY,route_id TEXT,train_time TEXT,started_at TEXT,status TEXT DEFAULT 'guiding',finished_at TEXT,visitor_id TEXT);
      CREATE TABLE event_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,session_id TEXT,event_type TEXT,timestamp TEXT,spot_id TEXT,topic_id TEXT,emotion TEXT,utterance_id TEXT,candidate_emotions TEXT,selection_weights TEXT,notification_played INTEGER,arrival_method TEXT,payload TEXT,visitor_id TEXT);
      INSERT INTO sessions(session_id,route_id,visitor_id) VALUES('${session}','course-1','${visitor}');
      INSERT INTO event_logs(session_id,event_type,spot_id) VALUES('${session}','spot_discovered','M01'),('${session}','spot_discovered','M01');`);
    await migrateResearchStore(store);
    await createEvent({visitor_id:visitor,session_id:session,event_type:'spot_discovered',spot_id:'M01'},store);
    assert.equal((await store.execute('SELECT COUNT(*) AS count FROM event_logs WHERE event_type=?',['spot_discovered'])).rows[0].count,2);
  }finally{db.close()}
});

test('Vercel research API reports missing Turso configuration as unavailable',async()=>{
  const saved={vercel:process.env.VERCEL,url:process.env.TURSO_DATABASE_URL,token:process.env.TURSO_AUTH_TOKEN};
  process.env.VERCEL='1';delete process.env.TURSO_DATABASE_URL;delete process.env.TURSO_AUTH_TOKEN;
  try{
    const response=await postResearch(new Request('https://example.test/api/events',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({visitor_id:visitor,session_id:session,event_type:'session_started'})}),'event');
    assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'research_storage_unavailable'});
  }finally{
    if(saved.vercel===undefined)delete process.env.VERCEL;else process.env.VERCEL=saved.vercel;
    if(saved.url===undefined)delete process.env.TURSO_DATABASE_URL;else process.env.TURSO_DATABASE_URL=saved.url;
    if(saved.token===undefined)delete process.env.TURSO_AUTH_TOKEN;else process.env.TURSO_AUTH_TOKEN=saved.token;
  }
});
