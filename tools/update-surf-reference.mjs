import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
export const sources={yodoe:395,nawakawa:393,daikoku:390,ishiwaki:387};
const plain=s=>s.replace(/<[^>]*>/g,'').trim();
export function parseForecast(html) {
 const base=html.match(/datetime="(\d{4}-\d{2}-\d{2})"/)?.[1];
 if(!base) throw Error('Missing dated forecast');
 let day=null;const rows=[];
 for(const m of html.matchAll(/<tr\b[^>]*class="wave_tr[^\"]*"[^>]*>([\s\S]*?)<\/tr>/g)) {
  const row=m[1];const date=row.match(/class="dey[^\"]*">(\d+)月(\d+)日/);
  if(date){const candidates=[-1,0,1].map(n=>`${Number(base.slice(0,4))+n}-${date[1].padStart(2,'0')}-${date[2].padStart(2,'0')}`);day=candidates.sort((a,b)=>Math.abs(Date.parse(a)-Date.parse(base))-Math.abs(Date.parse(b)-Date.parse(base)))[0];continue;}
  if(!day)continue;
  const cells=[...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map(x=>x[1]);
  if(cells.length!==15)throw Error('Forecast table layout changed');
  const hour=Number(plain(cells[0]));const wave=plain(cells[7]).match(/^([\d.]+) m \/ ([\d.]+) s$/);
  const wind=Number(plain(cells[5]));
  if(!wave||!Number.isInteger(hour)||hour<0||hour>23||!Number.isFinite(wind))throw Error('Invalid forecast values');
  const windType=cells[6].match(/class="offtext">([^<]+)</)?.[1]??'';
  rows.push({time:`${day}T${String(hour).padStart(2,'0')}:00`,wave:Number(wave[1]),period:Number(wave[2]),wind,windType});
 }
 if(rows.length<24||new Set(rows.map(x=>x.time)).size!==rows.length)throw Error('Incomplete or duplicate forecast');
 return rows;
}
const POINTS=[
{id:'yodoe',name:'淀江',coast:'北〜北北西',lat:35.4589,lon:133.424},
{id:'hirata',name:'平田',coast:'北',lat:35.478665,lon:133.435534},
{id:'nawakawa',name:'名和川',coast:'北〜北北東',lat:35.5071,lon:133.487},
{id:'daikoku',name:'大黒',coast:'北',lat:35.5211,lon:133.611},
{id:'tohaku',name:'東伯',coast:'北',lat:35.5063461,lon:133.7040119},
{id:'ishiwaki',name:'石脇',coast:'北〜北北西',lat:35.5175,lon:133.95}
];
const OPTIONAL={m:['sea_surface_temperature','sea_level_height_msl'],w:['temperature_2m','precipitation','weather_code','is_day']};
const FIELD_GROUPS={
 m:['wave_height','wave_direction','wave_period','swell_wave_height','swell_wave_direction','swell_wave_period'],
 w:['wind_speed_10m','wind_direction_10m']
};
export function validForecast(data,kind){
 const h=data?.hourly;
 return Array.isArray(h?.time)&&h.time.length>0&&FIELD_GROUPS[kind].every(k=>Array.isArray(h[k])&&h[k].length===h.time.length)&&h[FIELD_GROUPS[kind][0]].some(Number.isFinite);
}
export async function fetchForecast(p,kind){
 const q=new URLSearchParams({latitude:p.lat,longitude:p.lon,hourly:[...FIELD_GROUPS[kind],...OPTIONAL[kind]].join(','),forecast_days:'4',timezone:'Asia/Tokyo'});
 if(kind==='m')q.set('cell_selection','sea');else q.set('wind_speed_unit','kmh');
 const endpoint=(kind==='m'?'https://marine-api.open-meteo.com/v1/marine?':'https://api.open-meteo.com/v1/forecast?');
 let error;
 for(let i=0;i<2;i++){
  try{
   if(i===1)q.set('hourly',FIELD_GROUPS[kind].join(','));
   const r=await fetch(endpoint+q,{signal:AbortSignal.timeout(15000)});
   if(!r.ok)throw Error('HTTP '+r.status);
   const data=await r.json();
   if(!validForecast(data,kind))throw Error('Invalid or empty forecast');
   return {data,fetchedAt:new Date().toISOString()};
  }catch(e){error=e;if(i===0)await new Promise(r=>setTimeout(r,1000));}
 }
 throw error;
}
async function snapshot(){
 const points={};
 // Limit concurrent requests to two, each independent.
 for(const p of POINTS){
  const pair=await Promise.allSettled(['m','w'].map(k=>fetchForecast(p,k)));
  points[p.id]={};
  ['m','w'].forEach((k,i)=>{
   if(pair[i].status==='fulfilled'){
    points[p.id][k]=pair[i].value;
    console.log('Open-Meteo',p.id,k,pair[i].value.data.hourly.time.length,'hours');
   }else console.error('Open-Meteo',p.id,k,pair[i].reason.message);
  });
 }
 return points;
}
async function main(){
 const forecastPromise=snapshot();
 const points={};let failures=0;
 for(const [id,spot] of Object.entries(sources)){
  const url=`https://www.surf-life.blue/surf/spots/${encodeURIComponent('鳥取県')}/${spot}/`;
  try{const r=await fetch(url,{signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(`HTTP ${r.status}`);
   const rows=parseForecast(await r.text());points[id]={url,fetchedAt:new Date().toISOString(),rows};console.log(id,rows.length);
  }catch(e){failures++;points[id]={url,error:'取得失敗',rows:[]};console.error(id,e.message);}
 }
 const dir=new URL('../data/',import.meta.url);await mkdir(dir,{recursive:true});
 await writeFile(new URL('surf-reference.json',dir),JSON.stringify({version:1,generatedAt:new Date().toISOString(),points,forecast:await forecastPromise})+'\n');
 if(failures)process.exitCode=1;
}
if(process.argv[1]===fileURLToPath(import.meta.url))await main();
