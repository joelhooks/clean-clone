#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parse } from 'node:path';

const PLAYLISTS = {
  big: { id: '4dNuJGjKm4SHV0GgOccN3t', decisions: 'reports/workout-rap-big-cull-decisions.csv' },
  clean: { id: '1bsntDgwSRhbjIbtgPLYwY', decisions: 'reports/workout-rap-clean-cull-decisions.csv' },
};

const mode = process.argv[2];
const dryRun = process.argv.includes('--dry-run');
if (!PLAYLISTS[mode]) {
  console.error('Usage: node scripts/apply-cull-removals.mjs <big|clean> [--dry-run]');
  process.exit(1);
}

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], n = text[i + 1];
    if (inQuotes) {
      if (c === '"' && n === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else {
      if (c === '"') inQuotes = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (c !== '\r') field += c;
    }
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const headers = rows.shift();
  return rows.filter(r => r.length && r.some(Boolean)).map(r => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ''])));
}

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/\s+-\s+\d{4}\s+remaster.*$/i, '')
    .replace(/\s*\([^)]*\b(remaster|radio version|edited|edit|single version)\b[^)]*\)/ig, '')
    .replace(/\s+/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function shouldRemove(row) {
  if (mode === 'big') return row.decision === 'remove' || row.decision === 'cooldown';
  return row.clean_decision === 'remove' || row.workout_decision === 'remove' || row.workout_decision === 'cooldown';
}

function sqlQuote(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function sqlite(query) {
  return execFileSync('sqlite3', ['clean-clone.sqlite', query], { encoding: 'utf8' }).trim();
}

function loadEnv() {
  const env = {};
  for (const line of readFileSync('.env', 'utf8').split(/\n/)) {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!m) continue;
    env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return env;
}

async function getValidAccessToken() {
  const existing = sqlite("select accessToken from account where providerId='spotify' order by updatedAt desc limit 1");
  if (existing) {
    const probe = await fetch('https://api.spotify.com/v1/me', { headers: { Authorization: `Bearer ${existing}` } });
    if (probe.ok) return existing;
  }

  const env = loadEnv();
  const refreshToken = sqlite("select refreshToken from account where providerId='spotify' order by updatedAt desc limit 1");
  const basic = Buffer.from(`${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`).toString('base64');
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken });
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`refresh failed: ${res.status} ${json.error || 'unknown_error'}`);
  const accessToken = json.access_token;
  const expiresAt = Date.now() + (json.expires_in ?? 3600) * 1000;
  sqlite(`update account set accessToken=${sqlQuote(accessToken)}, accessTokenExpiresAt=${expiresAt}, updatedAt=${Date.now()} where providerId='spotify'`);
  return accessToken;
}

async function spotifyFetch(token, url, init = {}) {
  const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const text = await res.text();
  if (res.status === 429) throw new Error(`rate limited; Retry-After=${res.headers.get('Retry-After')}`);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${text}`);
  return text ? JSON.parse(text) : null;
}

async function getPlaylistItems(token, playlistId) {
  const items = [];
  let url = `https://api.spotify.com/v1/playlists/${playlistId}/items?limit=100&additional_types=track&fields=items(item(id,uri,name,artists(name))),next,total`;
  while (url) {
    const page = await spotifyFetch(token, url);
    for (const entry of page.items || []) if (entry.item?.uri) items.push(entry.item);
    url = page.next;
  }
  return items;
}

const cfg = PLAYLISTS[mode];
const decisions = parseCsv(readFileSync(cfg.decisions, 'utf8')).filter(shouldRemove);
const uriSet = new Set(decisions.map(r => r.uri).filter(Boolean));
const nameSet = new Set(decisions.map(r => norm(r.track)).filter(Boolean));
const decisionByName = new Map(decisions.map(r => [norm(r.track), r]));

const token = await getValidAccessToken();
const before = await getPlaylistItems(token, cfg.id);
const removals = before
  .filter(item => uriSet.has(item.uri) || nameSet.has(norm(item.name)))
  .map(item => ({ uri: item.uri, name: item.name, artist: (item.artists || []).map(a => a.name).join(';'), decision: decisionByName.get(norm(item.name)) || decisions.find(r => r.uri === item.uri) || {} }));

const out = `reports/${mode === 'big' ? 'workout-rap-big' : 'workout-rap-clean'}-spotify-removals-${Date.now()}.csv`;
const csv = ['uri,name,artist,decision,clean_decision,workout_decision,reason'].concat(removals.map(r => [
  r.uri, r.name, r.artist, r.decision.decision || '', r.decision.clean_decision || '', r.decision.workout_decision || '', r.decision.reason || r.decision.problematic_content || ''
].map(v => `"${String(v).replaceAll('"', '""')}"`).join(','))).join('\n');
writeFileSync(out, csv + '\n');

if (!dryRun) {
  for (let i = 0; i < removals.length; i += 100) {
    await spotifyFetch(token, `https://api.spotify.com/v1/playlists/${cfg.id}/items`, {
      method: 'DELETE',
      body: JSON.stringify({ items: removals.slice(i, i + 100).map(r => ({ uri: r.uri })) }),
    });
  }
}
const after = dryRun ? before : await getPlaylistItems(token, cfg.id);
console.log(JSON.stringify({ mode, playlistId: cfg.id, dryRun, decisions: decisions.length, before: before.length, matchedRemovals: removals.length, after: after.length, report: out }, null, 2));
