import {postResearch} from '../server/research-api.js';
export const config={maxDuration:10};
export const POST=(request:Request)=>postResearch(request,'session');
