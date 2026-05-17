#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const PLAYLISTS = {
  big: '4dNuJGjKm4SHV0GgOccN3t',
  clean: '1bsntDgwSRhbjIbtgPLYwY',
};

function sqlQuote(value) { return `'${String(value).replaceAll("'", "''")}'`; }
function sqlite(query) { return execFileSync('sqlite3', ['clean-clone.sqlite', query], { encoding: 'utf8' }).trim(); }
function loadEnv() {
  const env = {};
  for (const line of readFileSync('.env', 'utf8').split(/\n/)) {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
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
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`refresh failed: ${res.status} ${json.error || 'unknown_error'}`);
  const expiresAt = Date.now() + (json.expires_in ?? 3600) * 1000;
  sqlite(`update account set accessToken=${sqlQuote(json.access_token)}, accessTokenExpiresAt=${expiresAt}, updatedAt=${Date.now()} where providerId='spotify'`);
  return json.access_token;
}
async function spotifyFetch(token, url) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const text = await res.text();
  if (res.status === 429) throw new Error(`rate limited; Retry-After=${res.headers.get('Retry-After')}`);
  if (!res.ok) throw new Error(`${res.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}
async function getItems(token, playlistId) {
  const rows = [];
  let url = `https://api.spotify.com/v1/playlists/${playlistId}/items?limit=100&additional_types=track&fields=items(added_at,item(id,uri,name,explicit,duration_ms,artists(name),album(name))),next,total`;
  while (url) {
    const page = await spotifyFetch(token, url);
    for (const entry of page.items || []) {
      const t = entry.item;
      if (!t?.uri) continue;
      rows.push({
        id: t.id,
        uri: t.uri,
        name: t.name,
        artist: (t.artists || []).map(a => a.name).join(';'),
        album: t.album?.name || '',
        explicit: String(Boolean(t.explicit)),
        duration_ms: String(t.duration_ms || ''),
        added_at: entry.added_at || '',
      });
    }
    url = page.next;
  }
  return rows;
}
function csvEscape(v) { return `"${String(v ?? '').replaceAll('"', '""')}"`; }
const token = await getValidAccessToken();
for (const [name, id] of Object.entries(PLAYLISTS)) {
  const rows = await getItems(token, id);
  const out = `reports/current-${name}-playlist.csv`;
  const headers = ['id','uri','name','artist','album','explicit','duration_ms','added_at'];
  writeFileSync(out, headers.join(',') + '\n' + rows.map(r => headers.map(h => csvEscape(r[h])).join(',')).join('\n') + '\n');
  console.log(JSON.stringify({ name, id, count: rows.length, out }));
}
