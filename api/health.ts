const headers={'content-type':'application/json; charset=utf-8','cache-control':'no-store'};
export const GET=()=>{const now=new Date();return new Response(JSON.stringify({ok:true,server_time:now.toISOString(),tour_date:new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now)}),{headers})};
