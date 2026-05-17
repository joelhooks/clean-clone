#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const playlistId='1bsntDgwSRhbjIbtgPLYwY';
const report=process.argv[2];
if(!report){console.error('usage: node scripts/restore-clean-exact-duplicate-kept-copies.mjs <removal-report.csv>');process.exit(1)}
function parseCsv(text){const rows=[];let row=[],field='',q=false;for(let i=0;i<text.length;i++){const c=text[i],n=text[i+1];if(q){if(c==='"'&&n==='"'){field+='"';i++;}else if(c==='"')q=false;else field+=c;}else{if(c==='"')q=true;else if(c===','){row.push(field);field='';}else if(c==='\n'){row.push(field);rows.push(row);row=[];field='';}else if(c!=='\r')field+=c;}}if(field||row.length){row.push(field);rows.push(row)}const h=rows.shift();return rows.filter(r=>r.some(Boolean)).map(r=>Object.fromEntries(h.map((x,i)=>[x,r[i]??''])))}
function sqlite(q){return execFileSync('sqlite3',['clean-clone.sqlite',q],{encoding:'utf8'}).trim()}
async function sf(tok,url,init={}){const r=await fetch(url,{...init,headers:{Authorization:`Bearer ${tok}`,'Content-Type':'application/json',...(init.headers||{})}});const txt=await r.text();if(!r.ok)throw new Error(`${r.status} ${txt}`);return txt?JSON.parse(txt):null}
async function items(tok){const out=[];let url=`https://api.spotify.com/v1/playlists/${playlistId}/items?limit=100&fields=items(item(uri,name)),next`;while(url){const p=await sf(tok,url);for(const e of p.items||[])if(e.item?.uri)out.push(e.item);url=p.next}return out}
const tok=sqlite("select accessToken from account where providerId='spotify' order by updatedAt desc limit 1");
const rows=parseCsv(readFileSync(report,'utf8')).filter(r=>r.why==='exact duplicate URI');
const desired=[...new Set(rows.map(r=>r.uri).filter(Boolean))];
const before=await items(tok);const present=new Set(before.map(i=>i.uri));
const toRestore=desired.filter(u=>!present.has(u));
for(let i=0;i<toRestore.length;i+=100) await sf(tok,`https://api.spotify.com/v1/playlists/${playlistId}/items`,{method:'POST',body:JSON.stringify({uris:toRestore.slice(i,i+100)})});
writeFileSync(`reports/clean-duplicate-restore-${Date.now()}.csv`,'uri\n'+toRestore.map(u=>`"${u}"`).join('\n')+'\n');
const after=await items(tok);
console.log(JSON.stringify({desired:desired.length,toRestore:toRestore.length,before:before.length,after:after.length},null,2));
