#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], n = text[i + 1];
    if (q) {
      if (c === '"' && n === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else {
      if (c === '"') q = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (c !== '\r') field += c;
    }
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const h = rows.shift();
  return rows.filter(r => r.some(Boolean)).map(r => Object.fromEntries(h.map((x, i) => [x, r[i] ?? ''])));
}
function csvBlocks(path) {
  const text = readFileSync(path, 'utf8');
  const blocks = [...text.matchAll(/```csv\n([\s\S]*?)```/g)].map(m => m[1].trim());
  return blocks.length ? blocks.flatMap(parseCsv) : parseCsv(text);
}
function esc(v) { return `"${String(v ?? '').replaceAll('"', '""')}"`; }
function sqlQuote(v) { return `'${String(v).replaceAll("'", "''")}'`; }
function sqlite(q) { return execFileSync('sqlite3', ['clean-clone.sqlite', q], { encoding: 'utf8' }).trim(); }
function loadEnv() {
  const env = {};
  for (const line of readFileSync('.env', 'utf8').split(/\n/)) {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}
async function token() {
  const existing = sqlite("select accessToken from account where providerId='spotify' order by updatedAt desc limit 1");
  if (existing) {
    const r = await fetch('https://api.spotify.com/v1/me', { headers: { Authorization: `Bearer ${existing}` } });
    if (r.ok) return existing;
  }
  const env = loadEnv();
  const refreshToken = sqlite("select refreshToken from account where providerId='spotify' order by updatedAt desc limit 1");
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`refresh failed ${r.status} ${j.error || ''}`);
  sqlite(`update account set accessToken=${sqlQuote(j.access_token)}, accessTokenExpiresAt=${Date.now() + (j.expires_in ?? 3600) * 1000}, updatedAt=${Date.now()} where providerId='spotify'`);
  return j.access_token;
}
async function sf(tok, url, init = {}) {
  const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const txt = await r.text();
  if (r.status === 429) throw new Error(`rate limited retry-after=${r.headers.get('Retry-After')}`);
  if (!r.ok) throw new Error(`${r.status} ${txt}`);
  return txt ? JSON.parse(txt) : null;
}
function validUri(uri) { return /^spotify:track:[A-Za-z0-9]{22}$/.test(uri || ''); }
function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
const currentClean = parseCsv(readFileSync('reports/current-clean-playlist.csv', 'utf8'));
const cleanLookup = new Map(currentClean.map(r => [norm(`${r.name} ${r.artist}`), r.uri]));
function repairUri(row) {
  if (validUri(row.uri)) return row;
  const guessed = cleanLookup.get(norm(`${row.track} ${row.artist}`)) || cleanLookup.get(norm(row.track));
  return guessed ? { ...row, uri: guessed } : row;
}
function uniqueUris(rows) {
  const seen = new Set(), out = [];
  for (const raw of rows) {
    const r = repairUri(raw);
    if (!validUri(r.uri) || seen.has(r.uri)) continue;
    seen.add(r.uri); out.push(r);
  }
  return out;
}
const big = csvBlocks('reports/subagents/derived-big-classifier.md');
const clean = csvBlocks('reports/subagents/derived-clean-gym-classifier.md');
const specs = [
  { name: 'Workout Rap: Heavy', existingId: '7vpPXFTpQi0RdzV7o9GoqD', rows: big.filter(r => r.category === 'Heavy'), description: 'Hard/aggressive/high-intensity rap for heavy sets. Generated from cleaned BIG workout list.' },
  { name: 'Workout Rap: Bounce', existingId: '4lbCtG6onqkOIqiHcYtsd5', rows: big.filter(r => r.category === 'Bounce'), description: 'Fun rhythmic party/cardio rap that moves. Generated from cleaned BIG workout list.' },
  { name: 'Workout Rap: Clean Gym', rows: clean.filter(r => r.category === 'Clean Gym'), description: 'Clean-ish, not bleep-torture, workout-useful rap. Generated after strict clean culls.' },
  { name: 'Workout Rap: Weird Mode', rows: big.filter(r => r.category === 'Weird Mode'), description: 'Left-field, experimental, abrasive, weird rap that still works in motion.' },
  { name: 'Workout Rap: Classics That Still Hit', rows: big.filter(r => r.category === 'Classics That Still Hit'), description: 'Canonical classics that survived the gym-usefulness filter.' },
];
const tok = await token();
const reportRows = [];
for (const spec of specs) {
  const rows = uniqueUris(spec.rows);
  const playlist = spec.existingId
    ? { id: spec.existingId, external_urls: { spotify: `https://open.spotify.com/playlist/${spec.existingId}` } }
    : await sf(tok, 'https://api.spotify.com/v1/me/playlists', {
        method: 'POST', body: JSON.stringify({ name: spec.name, description: spec.description, public: false })
      });
  const uris = rows.map(r => r.uri);
  if (uris.length) {
    await sf(tok, `https://api.spotify.com/v1/playlists/${playlist.id}/items`, { method: 'PUT', body: JSON.stringify({ uris: uris.slice(0, 100) }) });
    for (let i = 100; i < uris.length; i += 100) {
      await sf(tok, `https://api.spotify.com/v1/playlists/${playlist.id}/items`, { method: 'POST', body: JSON.stringify({ uris: uris.slice(i, i + 100) }) });
    }
  }
  for (const r of rows) reportRows.push({ playlist: spec.name, playlist_id: playlist.id, playlist_url: playlist.external_urls.spotify, ...r });
  console.log(JSON.stringify({ name: spec.name, id: playlist.id, url: playlist.external_urls.spotify, tracks: rows.length }));
}
const headers = ['playlist','playlist_id','playlist_url','category','track','artist','uri','reason','confidence'];
writeFileSync(`reports/derived-workout-playlists-${Date.now()}.csv`, headers.join(',') + '\n' + reportRows.map(r => headers.map(h => esc(r[h])).join(',')).join('\n') + '\n');
