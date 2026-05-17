#!/usr/bin/env python3
import csv, re
from pathlib import Path
from io import StringIO
from collections import defaultdict, Counter
ROOT=Path(__file__).resolve().parents[1]
SUB=ROOT/'reports/subagents'
OUT_CLEAN=ROOT/'reports/deep-clean-cull-decisions.csv'
OUT_BIG=ROOT/'reports/deep-big-cull-decisions.csv'
OUT_DUPES=ROOT/'reports/deep-duplicate-version-decisions.csv'
SUMMARY=ROOT/'reports/deep-audit-summary.md'

def norm(s):
    return re.sub(r'[^a-z0-9]+',' ',(s or '').lower()).strip()

def csv_blocks_or_plain(path):
    text=path.read_text()
    blocks=re.findall(r'```csv\n(.*?)```',text,re.S)
    if blocks: return blocks
    # collect consecutive CSV-ish lines after header
    lines=[l for l in text.splitlines() if l.count(',')>=5 and not l.startswith('#')]
    return ['\n'.join(lines)] if lines else []

def parse_csvish(path):
    rows=[]
    for block in csv_blocks_or_plain(path):
        try:
            rows += list(csv.DictReader(StringIO(block.strip())))
        except Exception:
            pass
    clean=[]
    for r in rows:
        rr={k.strip(): (v or '').strip() for k,v in r.items() if k}
        if rr.get('track') and rr.get('track')!='track': clean.append(rr)
    return clean

def load_playlist(name):
    return list(csv.DictReader(open(ROOT/f'reports/current-{name}-playlist.csv')))

clean_playlist=load_playlist('clean')
big_playlist=load_playlist('big')
by_clean={(norm(r['name']),norm(r['artist'])): r for r in clean_playlist}
by_big={(norm(r['name']),norm(r['artist'])): r for r in big_playlist}
uri_clean={r['uri']:r for r in clean_playlist}
uri_big={r['uri']:r for r in big_playlist}

clean_rows=[]
for source in ['deep-clean-bleep-audit.md','deep-clean-content-audit.md']:
    for r in parse_csvish(SUB/source):
        uri=r.get('uri','')
        if uri and uri in uri_clean: base=uri_clean[uri]
        else: base=by_clean.get((norm(r.get('track')),norm(r.get('artist'))),{})
        if not base and uri: base={'uri':uri,'name':r.get('track',''),'artist':r.get('artist','')}
        if not base: continue
        issue=r.get('issue_category') or ('bleeped_clean_edit' if source.startswith('deep-clean-bleep') else 'content')
        decision=(r.get('decision') or 'review').lower()
        clean_rows.append({
            'decision':decision,'track':base.get('name') or r.get('track',''),'artist':base.get('artist') or r.get('artist',''),'uri':base.get('uri') or uri,
            'issue_category':issue,'reason':r.get('reason',''),'confidence':(r.get('confidence') or 'medium').lower(),'source_report':source,'source_basis':r.get('source_basis','')
        })
# de-dupe by uri+issue, strongest decision wins
rank={'remove':2,'review':1,'keep':0}
merged={}
for r in clean_rows:
    k=(r['uri'] or norm(r['track']+r['artist']), r['issue_category'])
    if k not in merged or rank.get(r['decision'],1)>rank.get(merged[k]['decision'],1): merged[k]=r
clean_rows=list(merged.values())

big_rows=[]
for r in parse_csvish(SUB/'deep-big-workout-audit.md'):
    uri=r.get('uri','')
    if uri and uri in uri_big: base=uri_big[uri]
    else: base=by_big.get((norm(r.get('track')),norm(r.get('artist'))),{})
    if not base and uri: base={'uri':uri,'name':r.get('track',''),'artist':r.get('artist','')}
    if not base: continue
    big_rows.append({'decision':(r.get('decision') or 'review').lower(),'track':base.get('name') or r.get('track',''),'artist':base.get('artist') or r.get('artist',''),'uri':base.get('uri') or uri,'reason':r.get('reason',''),'confidence':(r.get('confidence') or 'medium').lower(),'source_report':'deep-big-workout-audit.md','source_basis':r.get('source_basis','')})
# de-dupe big by uri strongest
m={}
for r in big_rows:
    k=r['uri'] or norm(r['track']+r['artist'])
    if k not in m or rank.get(r['decision'],1)>rank.get(m[k]['decision'],1): m[k]=r
big_rows=list(m.values())

def write_rows(path, rows, fields):
    with open(path,'w',newline='') as f:
        w=csv.DictWriter(f,fields); w.writeheader(); w.writerows(rows)
write_rows(OUT_CLEAN, sorted(clean_rows,key=lambda r:(-rank.get(r['decision'],1),r['track'])), ['decision','track','artist','uri','issue_category','reason','confidence','source_report','source_basis'])
write_rows(OUT_BIG, sorted(big_rows,key=lambda r:(-rank.get(r['decision'],1),r['track'])), ['decision','track','artist','uri','reason','confidence','source_report','source_basis'])

# Duplicate/version machine findings from current CSVs
version_flags=re.compile(r'\b(live|radio|edit|edited|clean album|instrumental|screwed|remix|remastered|soundtrack)\b',re.I)
dupe_rows=[]
for pname, rows in [('clean',clean_playlist),('big',big_playlist)]:
    c=defaultdict(list)
    for r in rows: c[r['uri']].append(r)
    for uri,rs in c.items():
        if len(rs)>1:
            dupe_rows.append({'playlist':pname,'action':'remove_exact_duplicate','group_key':uri,'tracks':'; '.join(f"{x['name']} — {x['artist']}" for x in rs),'uris':uri,'reason':f'exact same URI appears {len(rs)} times; keep one','confidence':'high'})
    c=defaultdict(list)
    for r in rows: c[(norm(r['name']),norm(r['artist']))].append(r)
    for k,rs in c.items():
        uris=sorted({x['uri'] for x in rs})
        if len(uris)>1:
            dupe_rows.append({'playlist':pname,'action':'review_or_remove_duplicate_version','group_key':' / '.join(k),'tracks':'; '.join(f"{x['name']} [{x['album']}]" for x in rs),'uris':';'.join(uris),'reason':'same track/artist appears with multiple Spotify URIs/versions; keep best canonical version','confidence':'high'})
    for r in rows:
        if version_flags.search(r['name']+' '+r.get('album','')):
            dupe_rows.append({'playlist':pname,'action':'review_version_quality','group_key':norm(r['name']+' '+r['artist']),'tracks':f"{r['name']} — {r['artist']} [{r['album']}]",'uris':r['uri'],'reason':'version marker suggests live/radio/edit/instrumental/screwed/remix/remaster/soundtrack quality issue','confidence':'medium'})
write_rows(OUT_DUPES, dupe_rows, ['playlist','action','group_key','tracks','uris','reason','confidence'])

lines=['# Deep Playlist Audit Summary','', 'No Spotify mutation performed. This is the second-pass AI/research/version audit after the first cull.', '', '## Output files', f'- `{OUT_CLEAN.relative_to(ROOT)}`', f'- `{OUT_BIG.relative_to(ROOT)}`', f'- `{OUT_DUPES.relative_to(ROOT)}`', '', '## Counts', f'- Clean deep decisions: `{dict(Counter(r["decision"] for r in clean_rows))}`', f'- BIG deep decisions: `{dict(Counter(r["decision"] for r in big_rows))}`', f'- Duplicate/version findings: `{len(dupe_rows)}`', '', '## Clean: high-confidence removals', '']
for r in sorted([x for x in clean_rows if x['decision']=='remove' and 'high' in x['confidence']], key=lambda x:x['track'])[:80]:
    lines.append(f"- {r['track']} — {r['artist']} — {r['issue_category']}: {r['reason']}")
lines += ['', '## BIG: high-confidence removals', '']
for r in sorted([x for x in big_rows if x['decision']=='remove' and 'high' in x['confidence']], key=lambda x:x['track'])[:100]:
    lines.append(f"- {r['track']} — {r['artist']} — {r['reason']}")
lines += ['', '## Recommended next approval gates', '', '- Clean sharper axe: remove `deep-clean-cull-decisions.csv decision=remove`.', '- Clean bleep-quality axe: remove `issue_category=bleeped_clean_edit decision=remove` even if content is otherwise acceptable.', '- BIG sharper axe: remove `deep-big-cull-decisions.csv decision=remove`, but consider reviewing medium-confidence classics first.', '- Dedupe/version cleanup: remove exact duplicate URIs automatically; review non-exact version conflicts before mutation.']
SUMMARY.write_text('\n'.join(lines)+'\n')
print(OUT_CLEAN); print(OUT_BIG); print(OUT_DUPES); print(SUMMARY)
