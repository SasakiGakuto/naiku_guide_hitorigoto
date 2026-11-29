import {GeminiRequestError,generateKurooniAnswer,type AiConversationTurn,type GeminiAnswer} from './kurooni-character.js';

export type AiQuestionResponse={status:number;body:Record<string,unknown>};
export type AiQuestionDiagnostics={requestId?:string};
type AiQuestionOptions=AiQuestionDiagnostics&{generate?:typeof generateKurooniAnswer};

const diagnosticLog=(level:'log'|'error',requestId:string,phase:string,fields:Record<string,unknown>={})=>{
  const entry={feature:'ai-question',requestId,phase,...fields};
  if(level==='error')console.error(entry);else console.log(entry);
};
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const messageForStatus=(status:string)=>status==='quota_exceeded'
  ?'ごめんね。今はちょっとお話しできないみたいなんだ。少し時間を置いて、また聞いてみてね'
  :'ごめんね。今はうまく答えられないみたいなんだ。少し時間を置いて、もう一度聞いてみてね';
const failureStatus=(error:unknown)=>error instanceof GeminiRequestError?error.responseStatus:'api_error';
const httpStatusFor=(status:string)=>status==='quota_exceeded'?429:status==='missing_api_key'?503:status==='invalid_api_key'?502:status==='timeout'?504:502;

export async function answerAiQuestion(body:unknown,options:AiQuestionOptions={}):Promise<AiQuestionResponse>{
  const requestId=options.requestId??'untracked';
  if(!body||typeof body!=='object')return{status:400,body:{error:'invalid_request'}};
  const input=body as Record<string,unknown>,visitorId=input.visitor_id,sessionId=input.session_id,questionId=input.question_id,question=typeof input.question_text==='string'?input.question_text.trim():'';
  if(typeof visitorId!=='string'||!uuidPattern.test(visitorId)||typeof sessionId!=='string'||!uuidPattern.test(sessionId)||typeof questionId!=='string'||!uuidPattern.test(questionId))return{status:400,body:{error:'invalid_request'}};
  if(!question||question.length>2000)return{status:400,body:{error:'invalid_question',message:question?'質問は2,000文字以内で入力してね。':'質問を入力してね。'}};
  const language=input.language==='en'||input.language==='zh'?input.language:'ja';
  const history:AiConversationTurn[]=(Array.isArray(input.history)?input.history:[]).slice(-20).flatMap((turn):AiConversationTurn[]=>{
    if(!turn||typeof turn!=='object')return[];
    const item=turn as Record<string,unknown>;
    if((item.role!=='user'&&item.role!=='model')||typeof item.text!=='string')return[];
    const text=item.text.trim().slice(0,2000);return text?[{role:item.role,text}]:[];
  });

  const generate=options.generate??generateKurooniAnswer;
  diagnosticLog('log',requestId,'gemini.generate_answer',{event:'started'});
  const started=Date.now();
  try{
    const answer:GeminiAnswer=await generate(question,history,{
      language,
      timeoutMs:25_000,
      onDiagnostic:event=>diagnosticLog(event.level,requestId,event.phase,event.fields)
    });
    diagnosticLog('log',requestId,'gemini.generate_answer',{event:'completed',httpStatus:200,durationMs:Date.now()-started});
    return{status:200,body:{question_id:questionId,answer:answer.text,model:answer.modelName,input_tokens:answer.inputTokens,output_tokens:answer.outputTokens}};
  }catch(error){
    const status=failureStatus(error),httpStatus=httpStatusFor(status);
    diagnosticLog('error',requestId,'gemini.generate_answer',{event:'failed',errorName:error instanceof Error?error.name:'UnknownError',errorCode:status,httpStatus,durationMs:Date.now()-started});
    return{status:httpStatus,body:{error:status,message:messageForStatus(status)}};
  }
}

export async function getAiQuestionStatus(query:Record<string,unknown>):Promise<AiQuestionResponse>{
  const {visitor_id:visitorId,session_id:sessionId,question_id:questionId}=query;
  if(typeof visitorId!=='string'||!uuidPattern.test(visitorId)||typeof sessionId!=='string'||!uuidPattern.test(sessionId)||typeof questionId!=='string'||!uuidPattern.test(questionId))return{status:400,body:{error:'invalid_request'}};
  return{status:404,body:{status:'failed',error:'answer_not_saved',message:'前回の回答は保存されていないため、もう一度質問してね。'}};
}
