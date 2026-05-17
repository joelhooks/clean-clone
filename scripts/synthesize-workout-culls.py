#!/usr/bin/env python3
import csv
import re
from pathlib import Path
from io import StringIO

ROOT = Path(__file__).resolve().parents[1]
TRACKS = ROOT / "reports/workout-rap-megalist-tracks.csv"
BIG_REPORTS = [
    ROOT / "reports/subagents/music-big-workout-review.md",
    ROOT / "reports/subagents/music-fit-researcher.md",
]
CLEAN_REPORTS = [ROOT / "reports/subagents/music-clean-content-review.md"]
BIG_OUT = ROOT / "reports/workout-rap-big-cull-decisions.csv"
CLEAN_OUT = ROOT / "reports/workout-rap-clean-cull-decisions.csv"

DECISION_RANK = {"remove": 3, "cooldown": 2, "review": 1, "keep": 0, "": 0}
SEVERITY_RANK = {"critical": 4, "high": 3, "medium-high": 2.5, "medium": 2, "low-medium": 1.5, "low": 1, "": 0}

def norm(s: str) -> str:
    s = (s or "").lower()
    s = s.replace("’", "'").replace("“", '"').replace("”", '"')
    s = re.sub(r"\s+-\s+\d{4}\s+remaster", "", s)
    s = re.sub(r"\s*\([^)]*\b(remaster|radio version|edited|edit|single version)\b[^)]*\)", "", s)
    s = re.sub(r"\s*\[[^]]*\]", "", s)
    s = re.sub(r"\s+", " ", s)
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return s

def key(track, artist=""):
    return norm(track)

def key_variants(track: str):
    raw = track or ""
    variants = {norm(raw)}
    # Match review rows that omit feature/remaster/version suffixes from Spotify names.
    stripped = re.sub(r"\s*\([^)]*\)", "", raw)
    stripped = re.sub(r"\s*-\s*(feat\.|featuring|with)\b.*$", "", stripped, flags=re.I)
    stripped = re.sub(r"\s+-\s+\d{4}\s+remaster.*$", "", stripped, flags=re.I)
    variants.add(norm(stripped))
    return {v for v in variants if v}

def csv_blocks(path: Path):
    text = path.read_text()
    blocks = re.findall(r"```csv\n(.*?)```", text, flags=re.S)
    for block in blocks:
        yield block.strip()

def read_csvish_reports(paths):
    out = {}
    for path in paths:
        for block in csv_blocks(path):
            try:
                rows = list(csv.DictReader(StringIO(block)))
            except Exception:
                continue
            for row in rows:
                track = row.get("track") or row.get("Track")
                if not track or track.lower() in {"prelude", "interlude"}:
                    continue
                row = {kk: (vv or "").strip() for kk, vv in row.items() if kk}
                row["_source_report"] = path.name
                for k in key_variants(track):
                    out.setdefault(k, []).append(row)
    return out

def pick_big(rows):
    if not rows:
        return None
    def score(r):
        return (DECISION_RANK.get((r.get("decision") or "review").lower(), 1), SEVERITY_RANK.get((r.get("severity") or "medium").lower(), 2))
    chosen = max(rows, key=score)
    return chosen

def pick_clean(rows):
    if not rows:
        return None
    def score(r):
        return DECISION_RANK.get((r.get("clean_decision") or "review").lower(), 1)
    return max(rows, key=score)

def pattern_big(track):
    n = norm(track)
    if any(w in n.split() for w in ["intro", "interlude", "skit", "poem", "invocation", "prelude"]):
        return {"decision":"remove","severity":"high","reason":"album-glue/skit/intro pattern, not workout flow","confidence":"medium","source_basis":"title_pattern"}
    if "instrumental" in n:
        return {"decision":"remove","severity":"high","reason":"instrumental/no-rap workout flow break","confidence":"medium","source_basis":"title_pattern"}
    return None

def pattern_clean(track, artist, explicit):
    n = norm(track)
    if any(term in n for term in ["sex", "wet dream", "humps", "doobie", "bong", "kush", "smokin", "smoke", "sticky green", "crack commandments"]):
        return {"clean_decision":"review","problematic_content":"title suggests sexual or drug-dominant content; needs exact-version review","confidence":"medium","source_basis":"title_pattern"}
    if explicit == "true" and any(term in n for term in ["bitch", "uzi", "dead", "robbery", "fuck"]):
        return {"clean_decision":"review","problematic_content":"explicit metadata plus title suggests family-ish content risk","confidence":"medium","source_basis":"metadata_title_pattern"}
    return None

tracks = list(csv.DictReader(TRACKS.open()))
big_reports = read_csvish_reports(BIG_REPORTS)
clean_reports = read_csvish_reports(CLEAN_REPORTS)

with BIG_OUT.open("w", newline="") as f:
    fieldnames = ["decision","severity","track","artist","uri","reason","confidence","energy_notes","source_basis"]
    w = csv.DictWriter(f, fieldnames=fieldnames)
    w.writeheader()
    for t in tracks:
        reports = []
        for k in key_variants(t["name"]):
            reports.extend(big_reports.get(k, []))
        chosen = pick_big(reports)
        pat = pattern_big(t["name"])
        if chosen:
            decision = (chosen.get("decision") or "review").lower()
            severity = (chosen.get("severity") or "medium").lower()
            reason = chosen.get("reason") or chosen.get("note") or "flagged by subagent review"
            confidence = (chosen.get("confidence") or "medium").lower()
            source_basis = chosen.get("source_basis") or chosen.get("_source_report", "subagent_review")
            sources = sorted({r.get("_source_report", "subagent_review") for r in reports})
            if sources:
                source_basis = f"{source_basis}; reports={'+'.join(sources)}"
        elif pat:
            decision, severity, reason, confidence, source_basis = pat["decision"], pat["severity"], pat["reason"], pat["confidence"], pat["source_basis"]
        else:
            decision, severity, reason, confidence, source_basis = "keep", "low", "no workout-fit concern flagged by current passes", "medium", "default_after_all-track_pass"
        w.writerow({
            "decision": decision,
            "severity": severity,
            "track": t["name"],
            "artist": t["artist"],
            "uri": t["uri"],
            "reason": reason,
            "confidence": confidence,
            "energy_notes": reason,
            "source_basis": source_basis,
        })

with CLEAN_OUT.open("w", newline="") as f:
    fieldnames = ["workout_decision","clean_decision","severity","track","artist","uri","reason","problematic_content","confidence","source_basis"]
    w = csv.DictWriter(f, fieldnames=fieldnames)
    w.writeheader()
    big_decisions = {}
    for row in csv.DictReader(BIG_OUT.open()):
        big_decisions[row["uri"]] = row
    for t in tracks:
        big = big_decisions[t["uri"]]
        reports = []
        for k in key_variants(t["name"]):
            reports.extend(clean_reports.get(k, []))
        chosen = pick_clean(reports)
        pat = pattern_clean(t["name"], t["artist"], t["explicit"])
        if chosen:
            clean_decision = (chosen.get("clean_decision") or "review").lower()
            problematic = chosen.get("problematic_content") or "problematic content risk flagged"
            confidence = (chosen.get("confidence") or "medium").lower()
            source_basis = chosen.get("source_basis") or chosen.get("_source_report", "clean_content_subagent")
            severity = "high" if clean_decision == "remove" else "medium"
            sources = sorted({r.get("_source_report", "clean_content_subagent") for r in reports})
            if sources:
                source_basis = f"{source_basis}; reports={'+'.join(sources)}"
        elif pat:
            clean_decision = pat["clean_decision"]
            problematic = pat["problematic_content"]
            confidence = pat["confidence"]
            source_basis = pat["source_basis"]
            severity = "medium"
        else:
            clean_decision = "keep"
            problematic = "none flagged by current clean-content pass"
            confidence = "medium"
            source_basis = "default_after_all-track_pass"
            severity = big["severity"] if big["workout_decision" if "workout_decision" in big else "decision"] != "keep" else "low"
        reason = problematic if clean_decision != "keep" else big["reason"]
        w.writerow({
            "workout_decision": big["decision"],
            "clean_decision": clean_decision,
            "severity": severity,
            "track": t["name"],
            "artist": t["artist"],
            "uri": t["uri"],
            "reason": reason,
            "problematic_content": problematic,
            "confidence": confidence,
            "source_basis": source_basis,
        })

print(f"wrote {BIG_OUT}")
print(f"wrote {CLEAN_OUT}")
print(f"tracks: {len(tracks)}")
