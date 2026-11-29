import test from 'node:test';
import assert from 'node:assert/strict';
import {answerAiQuestion,getAiQuestionStatus} from '../server/ai-question-service';
import {GeminiRequestError,generateKurooniAnswer,type AiConversationTurn,type GeminiAnswer,kurooniSystemInstruction} from '../server/kurooni-character';

const visitorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222';
const input=(questionId:string,question='黒木の鳥居について教えて')=>({visitor_id:visitorId,session_id:sessionId,question_id:questionId,question_text:question,history:[{role:'user',text:'鬼って本当にいたの？'},{role:'model',text:'昔話ではいろんな鬼が伝えられているんだよ。'}],language:'ja'});
const generated:GeminiAnswer={text:'黒木の鳥居は木の皮を残した形で、自然の姿を感じられるんだよ。',modelName:'gemini-test',inputTokens:22,outputTokens:18};

test('system instruction preserves Kurooni voice and factual care',()=>{
  assert.match(kurooniSystemInstruction,/一人称は「ぼく」/);
  assert.match(kurooniSystemInstruction,/事実と伝承を区別/);
  assert.match(kurooniSystemInstruction,/外部検索やGroundingを使用せず/);
});

test('Gemini request keeps its key server-side and limits context to recent turns',async()=>{
  let requestUrl='',requestInit:RequestInit|undefined;
  const response=await generateKurooniAnswer('質問だよ',Array.from({length:10},(_,index)=>({role:index%2?'model':'user',text:`turn-${index}`} as AiConversationTurn)),{
    apiKey:'test-only-key',model:'gemini-test',fetcher:async(url,init)=>{requestUrl=String(url);requestInit=init;return new Response(JSON.stringify({candidates:[{content:{parts:[{text:'回答だよ'}]}}],usageMetadata:{promptTokenCount:19,candidatesTokenCount:8}}),{status:200,headers:{'content-type':'application/json'}})}
  });
  assert.match(requestUrl,/models\/gemini-test:generateContent$/);
  assert.equal(new Headers(requestInit?.headers).get('x-goog-api-key'),'test-only-key');
  const payload=JSON.parse(String(requestInit?.body));assert.equal(payload.contents.length,11);assert.equal(payload.contents[0].parts[0].text,'turn-0');assert.equal(payload.contents.at(-1).parts[0].text,'質問だよ');
  assert.equal(payload.tools,undefined);assert.equal(response.text,'回答だよ');assert.equal(response.inputTokens,19);assert.equal(response.outputTokens,8);
});

test('sanitizes fetch TypeError diagnostics and identifies network cause and phase',async()=>{
  const apiKey='test-only-secret-key',question='private test question',events:Array<{phase:string;fields:Record<string,unknown>}>=[];
  const cause=Object.assign(new Error(`DNS error for ${question} https://example.test/path?key=${apiKey}`),{code:'ENOTFOUND'});
  await assert.rejects(generateKurooniAnswer(question,[],{
    apiKey,fetcher:async()=>{throw new TypeError(`fetch failed ${apiKey}`,{cause})},
    onDiagnostic:event=>events.push({phase:event.phase,fields:event.fields})
  }),error=>error instanceof GeminiRequestError&&error.responseStatus==='api_error');
  const event=events.find(item=>item.phase==='gemini.fetch');
  assert.ok(event);assert.equal(event.fields.errorName,'TypeError');assert.equal(event.fields.causeName,'Error');assert.equal(event.fields.causeCode,'ENOTFOUND');
  const serialized=JSON.stringify(events);assert.equal(serialized.includes(apiKey),false);assert.equal(serialized.includes(question),false);assert.equal(serialized.includes('example.test'),false);
});

test('answers directly through the Gemini service with recent conversation and no database',async()=>{
  let callCount=0,receivedHistory:AiConversationTurn[]=[],receivedOptions:{language?:string;timeoutMs?:number}|undefined;
  const result=await answerAiQuestion(input('33333333-3333-4333-8333-333333333333'),{
    requestId:'local-check',
    generate:async(_question,history,options)=>{callCount++;receivedHistory=history;receivedOptions=options;return generated}
  });
  assert.equal(result.status,200);assert.equal(result.body.answer,generated.text);assert.equal(result.body.question_id,'33333333-3333-4333-8333-333333333333');
  assert.equal(callCount,1);assert.deepEqual(receivedHistory,input('id').history);assert.equal(receivedOptions?.language,'ja');assert.equal(receivedOptions?.timeoutMs,25_000);
});

test('rejects invalid and overlong questions before Gemini request',async()=>{
  let calls=0;const generate=async()=>{calls++;return generated};
  const invalid=await answerAiQuestion({}, {generate});
  const empty=await answerAiQuestion(input('44444444-4444-4444-8444-444444444444','   '),{generate});
  const long=await answerAiQuestion(input('55555555-5555-4555-8555-555555555555','あ'.repeat(2001)),{generate});
  assert.equal(invalid.status,400);assert.equal(empty.status,400);assert.equal(long.status,400);assert.equal(calls,0);
});

test('returns safe status codes when Gemini fails and does not persist questions',async()=>{
  const quota=await answerAiQuestion(input('66666666-6666-4666-8666-666666666666'),{generate:async()=>{throw new GeminiRequestError('quota_exceeded')}});
  const invalidKey=await answerAiQuestion(input('77777777-7777-4777-8777-777777777777'),{generate:async()=>{throw new GeminiRequestError('invalid_api_key')}});
  assert.equal(quota.status,429);assert.equal(quota.body.error,'quota_exceeded');
  assert.equal(invalidKey.status,502);assert.equal(invalidKey.body.error,'invalid_api_key');
});

test('status endpoint remains available without database and reports that answers are not saved',async()=>{
  const status=await getAiQuestionStatus({visitor_id:visitorId,session_id:sessionId,question_id:'88888888-8888-4888-8888-888888888888'});
  assert.equal(status.status,404);assert.equal(status.body.error,'answer_not_saved');
});
