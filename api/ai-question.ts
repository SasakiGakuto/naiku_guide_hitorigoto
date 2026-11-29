import {randomUUID} from 'node:crypto';
import {answerAiQuestion,getAiQuestionStatus} from '../server/ai-question-service.js';

export const config={maxDuration:60};
const log=(level:'log'|'error',requestId:string,phase:string,fields:Record<string,unknown>={})=>{
  const entry={feature:'ai-question',requestId,phase,...fields};
  if(level==='error')console.error(entry);else console.log(entry);
};
const failureFields=(error:unknown,httpStatus:number)=>({event:'failed',errorName:error instanceof Error?error.name:'UnknownError',httpStatus});
const jsonHeaders={'content-type':'application/json; charset=utf-8','cache-control':'no-store'};

export async function GET(request:Request):Promise<Response>{
  const requestId=randomUUID();log('log',requestId,'GET.start',{event:'started'});
  try{
    const url=new URL(request.url),query={visitor_id:url.searchParams.get('visitor_id'),session_id:url.searchParams.get('session_id'),question_id:url.searchParams.get('question_id')};
    const result=await getAiQuestionStatus(query);
    log('log',requestId,'GET.finish',{event:'completed',httpStatus:result.status,errorCode:result.body.error});
    return new Response(JSON.stringify(result.body),{status:result.status,headers:jsonHeaders});
  }catch(error){
    log('error',requestId,'GET.handler',failureFields(error,503));
    return new Response(JSON.stringify({error:'service_unavailable'}),{status:503,headers:jsonHeaders});
  }
}

export async function POST(request:Request):Promise<Response>{
  const requestId=randomUUID();log('log',requestId,'POST.start',{event:'started'});
  if(!request.headers.get('content-type')?.toLowerCase().includes('application/json')){
    log('error',requestId,'POST.content_type',{event:'rejected',errorName:'InvalidContentType',httpStatus:415});
    return new Response(JSON.stringify({error:'invalid_content_type'}),{status:415,headers:jsonHeaders});
  }
  try{
    const text=await request.text();
    if(text.length>64*1024){
      log('error',requestId,'POST.body_size',{event:'rejected',errorName:'RequestTooLarge',httpStatus:413});
      return new Response(JSON.stringify({error:'request_too_large'}),{status:413,headers:jsonHeaders});
    }
    const body=JSON.parse(text) as unknown;
    const result=await answerAiQuestion(body,{requestId});
    log(result.status>=500?'error':'log',requestId,result.status>=500?'POST.service_response':'POST.finish',{
      event:'completed',httpStatus:result.status,errorName:result.status>=500?'AiQuestionResponseError':undefined,
      errorCode:result.status>=400?result.body.error:undefined
    });
    return new Response(JSON.stringify(result.body),{status:result.status,headers:jsonHeaders});
  }catch(error){
    log('error',requestId,'POST.handler',failureFields(error,503));
    return new Response(JSON.stringify({error:'service_unavailable',message:'ごめんね。今はちょっとお話しできないみたいなんだ。少し時間を置いて、また聞いてみてね'}),{status:503,headers:jsonHeaders});
  }
}
