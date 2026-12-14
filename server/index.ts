import {randomUUID} from 'node:crypto';
import express from 'express';
import cors from 'cors';
import {existsSync,readFileSync} from 'node:fs';
import path from 'node:path';
import {answerAiQuestion,getAiQuestionStatus} from './ai-question-service.js';
import {createEvent,createSession,getDailyUtterances,getResearchStore} from './research-db.js';

const localEnvFile=path.resolve('.env');
if(existsSync(localEnvFile))for(const line of readFileSync(localEnvFile,'utf8').split(/\r?\n/)){const match=line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);if(match&&process.env[match[1]]===undefined)process.env[match[1]]=match[2].replace(/^(['"])(.*)\1$/,'$2')}

const app=express();
const port=Number(process.env.PORT||3001);
app.use(cors());
app.use(express.json({limit:'64kb'}));
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const japanDate=(date:Date)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
const researchRoute=(handler:(body:unknown,store:Awaited<ReturnType<typeof getResearchStore>>)=>Promise<{status:number;body:unknown}>)=>(q:express.Request,r:express.Response)=>{void getResearchStore().then(store=>handler(q.body,store)).then(result=>r.status(result.status).json(result.body)).catch(error=>{console.error({feature:'research-log',phase:q.path,errorName:error instanceof Error?error.name:'UnknownError',httpStatus:503});r.status(503).json({error:'research_storage_unavailable'})})};
app.get('/api/daily-utterances',(_q,r)=>{void getResearchStore().then(getDailyUtterances).then(result=>r.status(result.status).json(result.body)).catch(error=>{console.error({feature:'research-log',phase:'daily-utterances',errorName:error instanceof Error?error.name:'UnknownError',httpStatus:503});r.status(503).json({error:'research_storage_unavailable'})})});
app.get('/api/health',(_q,r)=>{const now=new Date();r.json({ok:true,server_time:now.toISOString(),tour_date:japanDate(now)})});

app.post('/api/ai-question',async(q,r)=>{try{const result=await answerAiQuestion(q.body,{requestId:randomUUID()});r.status(result.status).json(result.body)}catch(error){console.error({feature:'ai-question',phase:'express.POST',errorName:error instanceof Error?error.name:'UnknownError',httpStatus:503});r.status(503).json({error:'service_unavailable',message:'ごめんね。今はちょっとお話しできないみたいなんだ。少し時間を置いて、また聞いてみてね'})}});
app.get('/api/ai-question',async(q,r)=>{try{const result=await getAiQuestionStatus(q.query);r.status(result.status).json(result.body)}catch(error){console.error({feature:'ai-question',phase:'express.GET',errorName:error instanceof Error?error.name:'UnknownError',httpStatus:503});r.status(503).json({error:'service_unavailable'})}});

app.post('/api/sessions',researchRoute(createSession));
app.post('/api/events',researchRoute(createEvent));

app.get('/api/admin/events.csv',(q,r)=>{void getResearchStore().then(async store=>{
  const token=process.env.ADMIN_TOKEN;
  if(!token||q.query.token!==token)return r.status(404).send('Not found');
  const rows=(await store.execute('SELECT * FROM event_logs ORDER BY id')).rows;
  const headers=rows.length?Object.keys(rows[0]):['id','visitor_id','session_id','event_type','timestamp'];
  const cell=(v:unknown)=>`"${String(v??'').replaceAll('"','""')}"`;
  r.setHeader('Content-Type','text/csv; charset=utf-8');
  r.setHeader('Content-Disposition','attachment; filename="ooe-events.csv"');
  r.write('\uFEFF'+headers.map(cell).join(',')+'\r\n');
  for(const row of rows)r.write(headers.map(h=>cell(row[h])).join(',')+'\r\n');
  r.end();
}).catch(error=>{console.error({feature:'research-log',phase:'admin-export',errorName:error instanceof Error?error.name:'UnknownError',httpStatus:503});r.status(503).send('Research storage unavailable')})});


const dist=path.resolve('dist');
if(existsSync(dist)){app.use(express.static(dist));app.get('*',(q,r)=>r.sendFile(path.join(dist,'index.html')))}
app.listen(port,'0.0.0.0',()=>console.log(`大江案内鬼くろおにくん API: http://localhost:${port}`));
