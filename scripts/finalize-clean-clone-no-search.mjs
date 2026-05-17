import fs from 'fs';
import { execFileSync } from 'child_process';
const DB='clean-clone.sqlite';
const CSV=process.argv[2]??'/Users/joel/Downloads/Barbara_hiphop.csv';
const JOB_ID=process.argv[3]??'637d11e5-f8bd-484d-9c9c-e392948424a3';
const q=s=>String(s??'').replaceAll("'","''");
const sql=s=>execFileSync('sqlite3',[DB,s],{encoding:'utf8'}).trim();
function parseCsv(input){const rows=[];let row=[];let field='';let quoted=false;input=input.replace(/^\uFEFF/,'').trim();for(let i=0;i<input.length;i++){const c=input[i],n=input[i+1];if(quoted){if(c==='"'&&n==='"'){field+='"';i++}else if(c==='"')quoted=false;else field+=c;continue}if(c==='"')quoted=true;else if(c===','){row.push(field);field=''}else if(c==='\n'){row.push(field.replace(/\r$/,''));rows.push(row);row=[];field=''}else field+=c}row.push(field.replace(/\r$/,''));rows.push(row);return rows.filter(r=>r.some(f=>f.trim()))}
const rows=parseCsv(fs.readFileSync(CSV,'utf8')); const h=rows[0].map(x=>x.trim()); const ix=n=>h.indexOf(n);
const tracks=rows.slice(1).map(r=>({id:(r[ix('Track URI')]||'').split(':').pop(),uri:r[ix('Track URI')],name:r[ix('Track Name')],explicit:String(r[ix('Explicit')]).toLowerCase()==='true',artists:String(r[ix('Artist Name(s)')]||'').split(';').map(name=>({name:name.trim()})).filter(a=>a.name)})).filter(t=>t.id&&t.uri&&t.name);
function existingRows(){const out=sql(`select sourceTrackId,status,targetTrackId from cloneJobTrack where jobId='${q(JOB_ID)}'`); const m=new Map(); if(!out)return m; for(const line of out.split('\n')){const [sourceTrackId,status,targetTrackId]=line.split('|');m.set(sourceTrackId,{status,targetTrackId})} return m}
function record(track,artist,status,targetId=null,targetName=null,targetArtist=null,notes=null){sql(`insert into cloneJobTrack (id,jobId,sourceTrackId,sourceName,sourceArtist,sourceExplicit,targetTrackId,targetName,targetArtist,status,score,notes,createdAt) values ('${crypto.randomUUID()}','${q(JOB_ID)}','${q(track.id)}','${q(track.name)}','${q(artist)}',${track.explicit?1:0},${targetId?`'${q(targetId)}'`:'null'},${targetName?`'${q(targetName)}'`:'null'},${targetArtist?`'${q(targetArtist)}'`:'null'},'${status}',null,${notes?`'${q(notes)}'`:'null'},${Math.floor(Date.now()/1000)})`)}
async function spotifyFetch(token,url,init={},attempt=0){const r=await fetch(url,{...init,signal:AbortSignal.timeout(30000),headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',...init.headers}}); const text=await r.text(); if(r.status===429){const retry=r.headers.get('Retry-After'); throw new Error(`Spotify rate limited ${url}; Retry-After=${retry}; body=${text}`)} if(!r.ok) throw new Error(`${r.status} ${r.statusText} ${url}: ${text}`); return text?JSON.parse(text):null}
let existing=existingRows();
for(const [i,track] of tracks.entries()){
 if(existing.has(track.id)) continue;
 const artist=track.artists.map(a=>a.name).join(', ');
 if(track.explicit) record(track,artist,'unresolved',null,null,null,'Skipped after Spotify search rate limit; no search attempted.');
 else record(track,artist,'copied',track.id,track.name,artist,null);
 if((i+1)%25===0) console.log(`filled through ${i+1}/${tracks.length}`);
}
existing=existingRows();
const selected=[]; let copied=0,replaced=0,unresolved=0;
for(const track of tracks){const row=existing.get(track.id); if(!row) continue; if(row.status==='copied') copied++; if(row.status==='replaced') replaced++; if(row.status==='unresolved') unresolved++; if((row.status==='copied'||row.status==='replaced')&&row.targetTrackId) selected.push(`spotify:track:${row.targetTrackId}`)}
const deduped=[...new Set(selected)];
const token=sql("select accessToken from account where providerId='spotify' order by updatedAt desc limit 1");
const playlistId=sql(`select targetPlaylistId from cloneJob where id='${q(JOB_ID)}'`);
console.log('adding',deduped.length,'tracks to',playlistId,{copied,replaced,unresolved});
for(let i=0;i<deduped.length;i+=100){console.log(`add batch ${i/100+1}/${Math.ceil(deduped.length/100)}`); await spotifyFetch(token,`https://api.spotify.com/v1/playlists/${playlistId}/items`,{method:'POST',body:JSON.stringify({uris:deduped.slice(i,i+100)})})}
sql(`update cloneJob set status='completed', copiedCount=${copied}, replacedCount=${replaced}, unresolvedCount=${unresolved}, error=null, updatedAt=${Math.floor(Date.now()/1000)} where id='${q(JOB_ID)}'`);
console.log(JSON.stringify({jobId:JOB_ID,playlistId,total:tracks.length,copied,replaced,unresolved,added:deduped.length},null,2));
