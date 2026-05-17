#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const dryRun = process.argv.includes('--dry-run');
const PLAYLISTS = { clean: '1bsntDgwSRhbjIbtgPLYwY', big: '4dNuJGjKm4SHV0GgOccN3t' };
function parseCsv(text){const rows=[];let row=[],field='',q=false;for(let i=0;i<text.length;i++){const c=text[i],n=text[i+1];if(q){if(c==='"'&&n==='"'){field+='"';i++;}else if(c==='"')q=false;else field+=c;}else{if(c==='"')q=true;else if(c===','){row.push(field);field='';}else if(c==='\n'){row.push(field);rows.push(row);row=[];field='';}else if(c!=='\r')field+=c;}}if(field||row.length){row.push(field);rows.push(row)}const h=rows.shift();return rows.filter(r=>r.some(Boolean)).map(r=>Object.fromEntries(h.map((x,i)=>[x,r[i]??''])))}
function esc(v){return `"${String(v??'').replaceAll('"','""')}"`;}
function sqlQuote(v){return `'${String(v).replaceAll("'","''")}'`;}
function sqlite(q){return execFileSync('sqlite3',['clean-clone.sqlite',q],{encoding:'utf8'}).trim();}
function loadEnv(){const env={};for(const line of readFileSync('.env','utf8').split(/\n/)){const m=line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);if(m)env[m[1]]=m[2].replace(/^["']|["']$/g,'');}return env;}
async function token(){const existing=sqlite("select accessToken from account where providerId='spotify' order by updatedAt desc limit 1");if(existing){const r=await fetch('https://api.spotify.com/v1/me',{headers:{Authorization:`Bearer ${existing}`}});if(r.ok)return existing;}const env=loadEnv();const refreshToken=sqlite("select refreshToken from account where providerId='spotify' order by updatedAt desc limit 1");const r=await fetch('https://accounts.spotify.com/api/token',{method:'POST',headers:{Authorization:`Basic ${Buffer.from(`${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`).toString('base64')}`,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',refresh_token:refreshToken})});const j=await r.json();if(!r.ok)throw new Error(`refresh failed ${r.status} ${j.error||''}`);sqlite(`update account set accessToken=${sqlQuote(j.access_token)}, accessTokenExpiresAt=${Date.now()+(j.expires_in??3600)*1000}, updatedAt=${Date.now()} where providerId='spotify'`);return j.access_token;}
async function sf(tok,url,init={}){const r=await fetch(url,{...init,headers:{Authorization:`Bearer ${tok}`,'Content-Type':'application/json',...(init.headers||{})}});const txt=await r.text();if(r.status===429)throw new Error(`rate limited retry-after=${r.headers.get('Retry-After')}`);if(!r.ok)throw new Error(`${r.status} ${txt}`);return txt?JSON.parse(txt):null;}
async function items(tok,pid){const out=[];let url=`https://api.spotify.com/v1/playlists/${pid}/items?limit=100&additional_types=track&fields=items(item(uri,name,artists(name))),next,total`;while(url){const p=await sf(tok,url);for(const e of p.items||[])if(e.item?.uri)out.push(e.item);url=p.next;}return out;}
const clean=parseCsv(readFileSync('reports/deep-clean-cull-decisions.csv','utf8'));
const big=parseCsv(readFileSync('reports/deep-big-cull-decisions.csv','utf8'));
const cleanBad=/(sexual|misogyny|drugs?|alcohol|violence|gun|crime|self-harm|display-title|slurs?|profanity|horrorcore|bleeped_clean_edit)/i;
const bigBad=/(\blong\b|\b5:|nearly 5|\b4:|duration_ms|mellow|reflective|smooth|headphone|jazz|story|storytelling|low workout|likely drags|not aggressive|pacing question|flow tax|mid-tempo|too soft|too quirky|too cypher|genre switch|questionable|less immediate)/i;
const bigKeep=/party classic|hit energy|aggressive but|modern trap bump|can bump|weird lane|could work|party\/?R&B|classic but maybe|maybe jars/i;
const cleanMap=new Map();
for(const r of clean){if(r.decision==='review' && cleanBad.test(`${r.issue_category} ${r.reason}`)) cleanMap.set(r.uri,{...r,why:'final clean auto-review risky content/bleep/title'});}
const bigMap=new Map();
for(const r of big){const text=r.reason||''; if(r.decision==='review' && bigBad.test(text) && !bigKeep.test(text)) bigMap.set(r.uri,{...r,why:'final BIG auto-review workout drag'});}
const tok=await token();
for(const mode of ['clean','big']){
 const pid=PLAYLISTS[mode], map=mode==='clean'?cleanMap:bigMap;
 const before=await items(tok,pid);
 const removals=before.filter(i=>map.has(i.uri)).map(i=>({uri:i.uri,name:i.name,artist:(i.artists||[]).map(a=>a.name).join(';'),...map.get(i.uri)}));
 const report=`reports/final-auto-${mode}-spotify-removals-${Date.now()}.csv`;
 const headers=['uri','name','artist','why','decision','confidence','issue_category','reason'];
 writeFileSync(report,headers.join(',')+'\n'+removals.map(r=>headers.map(h=>esc(r[h])).join(',')).join('\n')+'\n');
 if(!dryRun){for(let i=0;i<removals.length;i+=100)await sf(tok,`https://api.spotify.com/v1/playlists/${pid}/items`,{method:'DELETE',body:JSON.stringify({items:removals.slice(i,i+100).map(r=>({uri:r.uri}))})});}
 const after=dryRun?before:await items(tok,pid);
 console.log(JSON.stringify({mode,dryRun,candidates:map.size,before:before.length,matchedRemovals:removals.length,after:after.length,report},null,2));
}
