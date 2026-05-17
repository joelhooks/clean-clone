import fs from 'fs';
import { execFileSync } from 'child_process';

const DB = 'clean-clone.sqlite';
const CSV = process.argv[2] ?? '/Users/joel/Downloads/Barbara_hiphop.csv';
const JOB_ID = process.argv[3] ?? 'manual-' + crypto.randomUUID();
const SOURCE_NAME = process.argv[4] ?? 'Workout Rap (barbara)';

const q = (s) => String(s ?? '').replaceAll("'", "''");
const sql = (statement) => execFileSync('sqlite3', [DB, statement], { encoding: 'utf8' }).trim();

function parseCsv(input) {
  const rows = []; let row = []; let field = ''; let quoted = false;
  input = input.replace(/^\uFEFF/, '').trim();
  for (let i = 0; i < input.length; i++) {
    const c = input[i], n = input[i + 1];
    if (quoted) { if (c === '"' && n === '"') { field += '"'; i++; } else if (c === '"') quoted = false; else field += c; continue; }
    if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  row.push(field.replace(/\r$/, '')); rows.push(row);
  return rows.filter((r) => r.some((f) => f.trim()));
}

function tracksFromCsv(path) {
  const rows = parseCsv(fs.readFileSync(path, 'utf8'));
  const headers = rows[0].map((h) => h.trim());
  const ix = (name) => headers.indexOf(name);
  return rows.slice(1).map((r) => ({
    id: (r[ix('Track URI')] || '').split(':').pop(),
    uri: r[ix('Track URI')],
    name: r[ix('Track Name')],
    explicit: String(r[ix('Explicit')]).toLowerCase() === 'true',
    duration_ms: Number(r[ix('Duration (ms)')]) || 0,
    artists: String(r[ix('Artist Name(s)')] || '').split(';').map((name) => ({ name: name.trim() })).filter((a) => a.name),
    album: { name: r[ix('Album Name')] || '' }
  })).filter((t) => t.id && t.uri && t.name);
}

class SpotifyRateLimitError extends Error {
  constructor(url, retryAfter, body) {
    super(`Spotify rate limited ${url}; Retry-After=${retryAfter ?? 'unknown'}; body=${body}`);
    this.name = 'SpotifyRateLimitError';
    this.retryAfter = retryAfter;
  }
}

async function spotifyFetch(token, url, init = {}) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000), headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init.headers } });
  const text = await response.text();
  if (response.status === 429) throw new SpotifyRateLimitError(url, response.headers.get('Retry-After'), text);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText} from ${url}: ${text}`);
  return text ? JSON.parse(text) : null;
}

const stripVersionNoise = (title) => title.replace(/\s*\([^)]*(explicit|clean|radio edit|edited|remaster|deluxe|bonus)[^)]*\)/gi, '').replace(/\s*-\s*(explicit|clean|radio edit|edited version|\d{4} remaster|remastered).*/gi, '').trim();
const stripFeatureCredit = (title) => title.replace(/\s*\((feat\.|featuring|with)[^)]*\)/gi, '').replace(/\s+(feat\.|featuring|with)\s+.*$/i, '').trim();
const normalizeTitle = (title) => stripVersionNoise(title).toLowerCase().trim();
function scoreCandidate(source, candidate, searchRank = 9) {
  const sourceName = normalizeTitle(source.name);
  const candidateName = normalizeTitle(candidate.name);
  const sourceAlbum = normalizeTitle(source.album.name);
  const candidateAlbum = normalizeTitle(candidate.album.name);
  const sameTitle = sourceName === candidateName ? 70 : sourceName.includes(candidateName) || candidateName.includes(sourceName) ? 35 : 0;
  const sameArtist = candidate.artists.some((artist) => normalizeTitle(artist.name) === normalizeTitle(source.artists[0]?.name ?? '')) ? 35 : 0;
  const sameAlbum = sourceAlbum && candidateAlbum && sourceAlbum === candidateAlbum ? 20 : 0;
  const durationPenalty = Math.min(35, Math.abs(source.duration_ms - candidate.duration_ms) / 1000);
  const cleanTitleBoost = /clean|radio edit|edited|amended/i.test(candidate.name + ' ' + candidate.album.name) ? 25 : 0;
  const searchRankBoost = Math.max(0, 10 - searchRank);
  const sourceIsRemix = /remix|live|instrumental/i.test(source.name + ' ' + source.album.name);
  const badVersionPenalty = !sourceIsRemix && /remix|live|instrumental|karaoke|tribute|sped up|slowed|nightcore|re-record/i.test(candidate.name + ' ' + candidate.album.name) ? 75 : 0;
  const badTitlePenalty = /commentary|interlude|skit/i.test(candidate.name) && !/commentary|interlude|skit/i.test(source.name) ? 40 : 0;
  return sameTitle + sameArtist + sameAlbum + cleanTitleBoost + searchRankBoost - durationPenalty - badVersionPenalty - badTitlePenalty;
}
async function findClean(token, source) {
  const artist = source.artists[0]?.name ?? '';
  const queries = [
    `track:${source.name} artist:${artist}`,
    `track:${stripVersionNoise(source.name)} artist:${artist}`,
    `track:${stripFeatureCredit(source.name)} artist:${artist}`,
    `${stripVersionNoise(source.name)} ${artist} clean`,
    `${stripVersionNoise(source.name)} ${artist} radio edit`
  ];
  const seen = new Map();
  for (const query of [...new Set(queries.map((item) => item.trim()).filter(Boolean))]) {
    const result = await spotifyFetch(token, `https://api.spotify.com/v1/search?${new URLSearchParams({ type: 'track', limit: '10', q: query })}`);
    for (const [rank, candidate] of result.tracks.items.entries()) {
      if (candidate.explicit) continue;
      const score = scoreCandidate(source, candidate, rank);
      const previous = seen.get(candidate.id);
      if (!previous || score > previous.score) seen.set(candidate.id, { candidate, score });
    }
  }
  return [...seen.values()].sort((a, b) => b.score - a.score)[0] ?? null;
}

async function withTimeout(label, promise, ms = 20_000) {
  let timeout;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      })
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

function ensureJob(total) {
  const existing = sql(`select id from cloneJob where id='${q(JOB_ID)}' limit 1`);
  const userId = sql("select id from user order by updatedAt desc limit 1");
  const now = Math.floor(Date.now() / 1000);
  if (!existing) sql(`insert into cloneJob (id,userId,sourcePlaylistId,sourcePlaylistName,status,totalTracks,copiedCount,replacedCount,unresolvedCount,createdAt,updatedAt) values ('${q(JOB_ID)}','${q(userId)}','csv:${q(JOB_ID)}','${q(SOURCE_NAME)}','processing-tracks',${total},0,0,0,${now},${now})`);
  else sql(`update cloneJob set sourcePlaylistName='${q(SOURCE_NAME)}', status='processing-tracks', error=null, totalTracks=${total}, updatedAt=${now} where id='${q(JOB_ID)}'`);
}

function existingRows() {
  const out = sql(`select sourceTrackId,status,targetTrackId from cloneJobTrack where jobId='${q(JOB_ID)}'`);
  const map = new Map();
  if (!out) return map;
  for (const line of out.split('\n')) {
    const [sourceTrackId, status, targetTrackId] = line.split('|');
    map.set(sourceTrackId, { status, targetTrackId });
  }
  return map;
}

function record(track, artist, status, target, score, notes) {
  sql(`insert into cloneJobTrack (id,jobId,sourceTrackId,sourceName,sourceArtist,sourceExplicit,targetTrackId,targetName,targetArtist,status,score,notes,createdAt) values ('${crypto.randomUUID()}','${q(JOB_ID)}','${q(track.id)}','${q(track.name)}','${q(artist)}',${track.explicit ? 1 : 0},${target ? `'${q(target.id)}'` : 'null'},${target ? `'${q(target.name)}'` : 'null'},${target ? `'${q(target.artists.map((a) => a.name).join(', '))}'` : 'null'},'${status}',${score ?? 'null'},${notes ? `'${q(notes)}'` : 'null'},${Math.floor(Date.now() / 1000)})`);
}

function updateJob(status, copied, replaced, unresolved, extra = '') {
  sql(`update cloneJob set status='${status}', copiedCount=${copied}, replacedCount=${replaced}, unresolvedCount=${unresolved}, updatedAt=${Math.floor(Date.now() / 1000)} ${extra} where id='${q(JOB_ID)}'`);
}

const tracks = tracksFromCsv(CSV);
ensureJob(tracks.length);
const writeToken = sql("select accessToken from account where providerId='spotify' order by updatedAt desc limit 1");
await spotifyFetch(writeToken, 'https://api.spotify.com/v1/me');
let targetId = sql(`select targetPlaylistId from cloneJob where id='${q(JOB_ID)}'`);
let targetUrl = sql(`select targetPlaylistUrl from cloneJob where id='${q(JOB_ID)}'`);
if (!targetId) {
  const playlist = await spotifyFetch(writeToken, 'https://api.spotify.com/v1/me/playlists', { method: 'POST', body: JSON.stringify({ name: `${SOURCE_NAME} - Clean`, description: `Clean clone generated from “${SOURCE_NAME}”. Explicit tracks are replaced when a clean match is found.`, public: false }) });
  targetId = playlist.id; targetUrl = playlist.external_urls.spotify;
  sql(`update cloneJob set targetPlaylistId='${q(targetId)}', targetPlaylistUrl='${q(targetUrl)}' where id='${q(JOB_ID)}'`);
}
const existing = existingRows();
const selected = [];
let copied = 0, replaced = 0, unresolved = 0;
for (const [index, track] of tracks.entries()) {
  const prev = existing.get(track.id);
  if (prev) {
    if (prev.status === 'copied') copied++;
    if (prev.status === 'replaced') replaced++;
    if (prev.status === 'unresolved') unresolved++;
    if ((prev.status === 'copied' || prev.status === 'replaced') && prev.targetTrackId) selected.push(`spotify:track:${prev.targetTrackId}`);
    if ((copied + replaced + unresolved) % 25 === 0) console.log(`resumed ${copied + replaced + unresolved}/${tracks.length}`, { copied, replaced, unresolved });
    continue;
  }
  const artist = track.artists.map((a) => a.name).join(', ');
  console.log(`processing ${index + 1}/${tracks.length}: ${track.name}`);
  if (!track.explicit) { copied++; selected.push(track.uri); record(track, artist, 'copied', track, null, null); }
  else {
    let replacement = null;
    try {
      replacement = await withTimeout(`search ${track.name}`, findClean(writeToken, track));
    } catch (error) {
      if (error instanceof SpotifyRateLimitError) {
        const message = error.message;
        updateJob('paused', copied, replaced, unresolved, `, error='${q(message)}'`);
        console.log(`rate limited at ${index + 1}/${tracks.length}: ${track.name}`);
        console.log(message);
        process.exit(75);
      }
      unresolved++;
      record(track, artist, 'unresolved', null, null, error instanceof Error ? error.message : String(error));
      console.log(`unresolved ${index + 1}/${tracks.length}: ${track.name} (${error instanceof Error ? error.message : String(error)})`);
      updateJob('processing-tracks', copied, replaced, unresolved);
      continue;
    }
    if (replacement && replacement.score > 35) { replaced++; selected.push(replacement.candidate.uri); record(track, artist, 'replaced', replacement.candidate, replacement.score, null); }
    else { unresolved++; record(track, artist, 'unresolved', null, replacement?.score ?? null, 'No clean candidate cleared the confidence threshold.'); }
  }
  const processed = copied + replaced + unresolved;
  updateJob('processing-tracks', copied, replaced, unresolved);
  if (processed % 10 === 0 || processed === tracks.length) console.log(`${processed}/${tracks.length}`, { copied, replaced, unresolved });
}
for (let i = 0; i < selected.length; i += 100) await spotifyFetch(writeToken, `https://api.spotify.com/v1/playlists/${targetId}/items`, { method: 'POST', body: JSON.stringify({ uris: selected.slice(i, i + 100) }) });
updateJob('completed', copied, replaced, unresolved);
console.log(JSON.stringify({ jobId: JOB_ID, targetUrl, total: tracks.length, copied, replaced, unresolved }, null, 2));
