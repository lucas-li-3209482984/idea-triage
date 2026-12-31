"""SQLite persistence, seeding, skill aggregation, and Markdown export for Idea Atlas."""

from __future__ import annotations

import contextlib
import json
import sqlite3
from collections import defaultdict
from datetime import date
from pathlib import Path
from typing import Any, Iterator

from seed_data import CANONICAL_SKILLS, CATEGORIES, RAW_SAMPLE_DUMP, SEEDED_IDEAS

DEFAULT_DB_PATH = Path(__file__).parent / "data" / "ideas.db"
_CANONICAL_SKILL_SET = set(CANONICAL_SKILLS)


@contextlib.contextmanager
def get_conn(db_path: Path = DEFAULT_DB_PATH) -> Iterator[sqlite3.Connection]:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 15000;")
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: Path = DEFAULT_DB_PATH, seed_demo: bool = True) -> None:
    with get_conn(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS dumps (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                raw_text TEXT NOT NULL,
                provider_used TEXT NOT NULL DEFAULT 'curated_seed',
                ideas_count INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS ideas (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                dump_id INTEGER REFERENCES dumps(id) ON DELETE SET NULL,
                title TEXT NOT NULL,
                original_text TEXT NOT NULL DEFAULT '',
                summary TEXT NOT NULL DEFAULT '',
                category TEXT NOT NULL DEFAULT 'AI & Prompt Systems',
                item_type TEXT NOT NULL DEFAULT 'Build Project',
                difficulty_score INTEGER NOT NULL DEFAULT 5,
                entry_level TEXT NOT NULL DEFAULT 'Beginner',
                est_time TEXT NOT NULL DEFAULT '1 weekend',
                difficulty_rationale TEXT NOT NULL DEFAULT '',
                usefulness_score INTEGER NOT NULL DEFAULT 6,
                industry_relevancy_score INTEGER NOT NULL DEFAULT 5,
                relevancy_verdict TEXT NOT NULL DEFAULT 'Strong Personal QoL',
                relevancy_rationale TEXT NOT NULL DEFAULT '',
                skills_json TEXT NOT NULL DEFAULT '[]',
                roadmap_json TEXT NOT NULL DEFAULT '{}',
                status TEXT NOT NULL DEFAULT 'inbox', -- inbox | next_up | in_progress | parked | done
                pinned INTEGER NOT NULL DEFAULT 0,
                analysis_source TEXT NOT NULL DEFAULT 'curated_seed',
                user_notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS audit_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                action TEXT NOT NULL,
                provider TEXT NOT NULL,
                model TEXT NOT NULL DEFAULT '',
                items_count INTEGER NOT NULL DEFAULT 0,
                latency_ms INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'ok',
                error_msg TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS idea_notes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
                note_type TEXT NOT NULL DEFAULT 'note', -- note | research | question | update | decision
                content TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE INDEX IF NOT EXISTS idx_idea_notes_idea_id ON idea_notes(idea_id);

            CREATE TABLE IF NOT EXISTS workbench_runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                mode TEXT NOT NULL DEFAULT 'compare', -- compare | evaluate | synthesize_roadmap | custom
                prompt TEXT NOT NULL DEFAULT '',
                extra_notes TEXT NOT NULL DEFAULT '',
                idea_ids_json TEXT NOT NULL DEFAULT '[]',
                provider TEXT NOT NULL DEFAULT 'offline',
                model TEXT NOT NULL DEFAULT '',
                result_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            """
        )

        cols = {r["name"] for r in conn.execute("PRAGMA table_info(ideas)").fetchall()}
        if "local_path" not in cols:
            conn.execute("ALTER TABLE ideas ADD COLUMN local_path TEXT NOT NULL DEFAULT ''")

        defaults = {
            "preferred_provider": "openai",
            "theme": "dark",
            "onboarding_dismissed": "false",
        }
        for k, v in defaults.items():
            conn.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (k, v))

        if seed_demo:
            cnt = conn.execute("SELECT COUNT(*) FROM ideas").fetchone()[0]
            if cnt == 0:
                _seed_initial_dump(conn)

        _migrate_curated_seed_skills(conn)


def _migrate_curated_seed_skills(conn: sqlite3.Connection) -> None:
    """Upgrade legacy non-canonical skill names on existing curated_seed rows without touching user ideas or progress."""
    by_orig = {idea["original_text"]: idea["skills"] for idea in SEEDED_IDEAS}
    by_title = {idea["title"]: idea["skills"] for idea in SEEDED_IDEAS}
    rows = conn.execute(
        "SELECT id, title, original_text, skills_json FROM ideas WHERE analysis_source = 'curated_seed'"
    ).fetchall()
    for row in rows:
        target = by_orig.get(row["original_text"]) or by_title.get(row["title"])
        if not target:
            continue
        try:
            current = json.loads(row["skills_json"] or "[]")
        except (TypeError, ValueError):
            current = []
        needs_upgrade = (not current) or any(
            not isinstance(sk, dict)
            or str(sk.get("name", "")).strip() not in _CANONICAL_SKILL_SET
            or "`" in str(sk.get("name", ""))
            for sk in current
        )
        if needs_upgrade:
            conn.execute(
                "UPDATE ideas SET skills_json = ?, updated_at = datetime('now') WHERE id = ?",
                (json.dumps(target, ensure_ascii=False), row["id"]),
            )


def _seed_initial_dump(conn: sqlite3.Connection) -> None:
    cur = conn.execute(
        "INSERT INTO dumps (raw_text, provider_used, ideas_count) VALUES (?, 'curated_seed', ?)",
        (RAW_SAMPLE_DUMP, len(SEEDED_IDEAS)),
    )
    dump_id = cur.lastrowid
    for idx, idea in enumerate(SEEDED_IDEAS):
        # Pin the top two showcase demo ideas by default
        pinned = 1 if idx < 2 else 0
        status = "next_up" if pinned or idx == 2 else "inbox"
        insert_idea(conn, idea, dump_id=dump_id, source="curated_seed", status=status, pinned=pinned)

    conn.execute(
        """
        INSERT INTO audit_log (action, provider, model, items_count, latency_ms, status, error_msg)
        VALUES ('seed_import', 'curated_seed', 'curated-v1', ?, 0, 'ok', '')
        """,
        (len(SEEDED_IDEAS),),
    )


def insert_idea(
    conn: sqlite3.Connection,
    idea: dict[str, Any],
    dump_id: int | None = None,
    source: str | None = None,
    status: str = "inbox",
    pinned: int = 0,
    local_path: str | None = None,
    created_at: str | None = None,
    updated_at: str | None = None,
) -> int:
    lp = str(local_path if local_path is not None else (idea.get("local_path") or "")).strip()[:400]
    cur = conn.execute(
        """
        INSERT INTO ideas (
            dump_id, title, original_text, summary, category, item_type,
            difficulty_score, entry_level, est_time, difficulty_rationale,
            usefulness_score, industry_relevancy_score, relevancy_verdict, relevancy_rationale,
            skills_json, roadmap_json, status, pinned, analysis_source, user_notes, local_path,
            created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))
        """,
        (
            dump_id,
            idea["title"],
            idea.get("original_text", ""),
            idea.get("summary", ""),
            idea.get("category", "AI & Prompt Systems"),
            idea.get("item_type", "Build Project"),
            int(idea.get("difficulty_score", 5)),
            idea.get("entry_level", "Beginner"),
            idea.get("est_time", "1 weekend"),
            idea.get("difficulty_rationale", ""),
            int(idea.get("usefulness_score", 6)),
            int(idea.get("industry_relevancy_score", 5)),
            idea.get("relevancy_verdict", "Strong Personal QoL"),
            idea.get("relevancy_rationale", ""),
            json.dumps(idea.get("skills", []), ensure_ascii=False),
            json.dumps(idea.get("roadmap", {}), ensure_ascii=False),
            status,
            pinned,
            source or idea.get("analysis_source", "offline"),
            idea.get("user_notes", ""),
            lp,
            created_at or None,
            updated_at or None,
        ),
    )
    return int(cur.lastrowid)


def _safe_url(url: str) -> str:
    u = str(url or "").strip()
    if u.lower().startswith(("https://", "http://")):
        return u
    return ""


def _md_link_url(url: str) -> str:
    safe = _safe_url(url)
    if not safe:
        return ""
    return safe.replace("(", "%28").replace(")", "%29").replace(" ", "%20")


def serialize_idea(
    row: sqlite3.Row,
    notes_count: int = 0,
    notes: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    try:
        roadmap = json.loads(row["roadmap_json"] or "{}")
    except (TypeError, ValueError):
        roadmap = {}
    if not isinstance(roadmap, dict):
        roadmap = {}
    try:
        skills = json.loads(row["skills_json"] or "[]")
    except (TypeError, ValueError):
        skills = []
    if not isinstance(skills, list):
        skills = []
    total_steps = 0
    done_steps = 0
    for ph in roadmap.get("phases") or []:
        for st in ph.get("steps") or []:
            total_steps += 1
            if st.get("done"):
                done_steps += 1
    use = int(row["usefulness_score"])
    ind = int(row["industry_relevancy_score"])
    diff = int(row["difficulty_score"])
    # Sweet-spot ROI score (higher usefulness + relevancy, penalized gently by steep difficulty)
    roi = round((use * 0.65 + ind * 0.55) - (diff * 0.35), 2)
    out = {
        "id": row["id"],
        "dump_id": row["dump_id"],
        "title": row["title"],
        "original_text": row["original_text"],
        "summary": row["summary"],
        "category": row["category"],
        "item_type": row["item_type"],
        "difficulty_score": diff,
        "entry_level": row["entry_level"],
        "est_time": row["est_time"],
        "difficulty_rationale": row["difficulty_rationale"],
        "usefulness_score": use,
        "industry_relevancy_score": ind,
        "relevancy_verdict": row["relevancy_verdict"],
        "relevancy_rationale": row["relevancy_rationale"],
        "skills": skills,
        "roadmap": roadmap,
        "status": row["status"],
        "pinned": bool(row["pinned"]),
        "analysis_source": row["analysis_source"],
        "user_notes": row["user_notes"],
        "local_path": row["local_path"] if "local_path" in row.keys() and row["local_path"] else "",
        "roi_score": roi,
        "notes_count": int(notes_count),
        "progress": {
            "done": done_steps,
            "total": total_steps,
            "pct": round((done_steps / total_steps) * 100) if total_steps else 0,
        },
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }
    if notes is not None:
        out["notes"] = notes
        out["notes_count"] = len(notes)
    return out


VALID_NOTE_TYPES = ("note", "research", "question", "update", "decision")


def get_all_note_counts(conn: sqlite3.Connection) -> dict[int, int]:
    rows = conn.execute("SELECT idea_id, COUNT(*) AS cnt FROM idea_notes GROUP BY idea_id").fetchall()
    return {int(r["idea_id"]): int(r["cnt"]) for r in rows}


def get_notes_for_idea(conn: sqlite3.Connection, idea_id: int) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT id, idea_id, note_type, content, created_at FROM idea_notes WHERE idea_id = ? ORDER BY id DESC",
        (int(idea_id),),
    ).fetchall()
    return [dict(r) for r in rows]


def get_notes_grouped_by_idea(conn: sqlite3.Connection) -> dict[int, list[dict[str, Any]]]:
    rows = conn.execute(
        "SELECT id, idea_id, note_type, content, created_at FROM idea_notes ORDER BY id DESC"
    ).fetchall()
    grouped: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        grouped[int(r["idea_id"])].append(dict(r))
    return grouped


def add_idea_note(
    conn: sqlite3.Connection,
    idea_id: int,
    content: str,
    note_type: str = "note",
) -> dict[str, Any]:
    nt = str(note_type or "note").strip().lower()
    if nt not in VALID_NOTE_TYPES:
        nt = "note"
    text = str(content or "").strip()
    cur = conn.execute(
        "INSERT INTO idea_notes (idea_id, note_type, content) VALUES (?, ?, ?)",
        (int(idea_id), nt, text[:4000]),
    )
    conn.execute("UPDATE ideas SET updated_at = datetime('now') WHERE id = ?", (int(idea_id),))
    row = conn.execute(
        "SELECT id, idea_id, note_type, content, created_at FROM idea_notes WHERE id = ?",
        (int(cur.lastrowid),),
    ).fetchone()
    return dict(row)


def update_idea_note(
    conn: sqlite3.Connection,
    note_id: int,
    content: str,
    note_type: str | None = None,
) -> dict[str, Any] | None:
    existing = conn.execute(
        "SELECT id, idea_id, note_type, content, created_at FROM idea_notes WHERE id = ?",
        (int(note_id),),
    ).fetchone()
    if not existing:
        return None
    text = str(content or "").strip()
    if not text:
        raise ValueError("Note content cannot be empty.")
    if note_type is None or not str(note_type).strip():
        nt = str(existing["note_type"])
    else:
        cand = str(note_type).strip().lower()
        nt = cand if cand in VALID_NOTE_TYPES else "note"
    conn.execute(
        "UPDATE idea_notes SET note_type = ?, content = ? WHERE id = ?",
        (nt, text[:4000], int(note_id)),
    )
    conn.execute("UPDATE ideas SET updated_at = datetime('now') WHERE id = ?", (int(existing["idea_id"]),))
    row = conn.execute(
        "SELECT id, idea_id, note_type, content, created_at FROM idea_notes WHERE id = ?",
        (int(note_id),),
    ).fetchone()
    return dict(row) if row else None


def delete_idea_note(conn: sqlite3.Connection, note_id: int) -> int:
    row = conn.execute("SELECT idea_id FROM idea_notes WHERE id = ?", (int(note_id),)).fetchone()
    if not row:
        return 0
    cur = conn.execute("DELETE FROM idea_notes WHERE id = ?", (int(note_id),))
    conn.execute("UPDATE ideas SET updated_at = datetime('now') WHERE id = ?", (int(row["idea_id"]),))
    return int(cur.rowcount or 0)


def save_workbench_run(
    conn: sqlite3.Connection,
    mode: str,
    prompt: str,
    extra_notes: str,
    idea_ids: list[int],
    provider: str,
    model: str,
    result: dict[str, Any],
) -> dict[str, Any]:
    cur = conn.execute(
        """
        INSERT INTO workbench_runs (mode, prompt, extra_notes, idea_ids_json, provider, model, result_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            mode,
            str(prompt or "")[:2000],
            str(extra_notes or "")[:6000],
            json.dumps([int(i) for i in idea_ids]),
            provider,
            model,
            json.dumps(result, ensure_ascii=False),
        ),
    )
    row = conn.execute("SELECT * FROM workbench_runs WHERE id = ?", (int(cur.lastrowid),)).fetchone()
    return serialize_workbench_run(row)


def serialize_workbench_run(row: sqlite3.Row) -> dict[str, Any]:
    try:
        idea_ids = json.loads(row["idea_ids_json"] or "[]")
    except (TypeError, ValueError):
        idea_ids = []
    try:
        result = json.loads(row["result_json"] or "{}")
    except (TypeError, ValueError):
        result = {}
    return {
        "id": int(row["id"]),
        "mode": row["mode"],
        "prompt": row["prompt"],
        "extra_notes": row["extra_notes"],
        "idea_ids": idea_ids,
        "provider": row["provider"],
        "model": row["model"],
        "result": result,
        "created_at": row["created_at"],
    }


def list_workbench_runs(conn: sqlite3.Connection, limit: int | None = 20) -> list[dict[str, Any]]:
    if limit is None:
        rows = conn.execute("SELECT * FROM workbench_runs ORDER BY id DESC").fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM workbench_runs ORDER BY id DESC LIMIT ?",
            (max(1, min(200, int(limit))),),
        ).fetchall()
    return [serialize_workbench_run(r) for r in rows]


def delete_workbench_run(conn: sqlite3.Connection, run_id: int) -> int:
    cur = conn.execute("DELETE FROM workbench_runs WHERE id = ?", (int(run_id),))
    return int(cur.rowcount or 0)


def aggregate_skills(ideas: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Aggregate technical skills across all ideas so the user sees highest-leverage skills."""
    buckets: dict[str, dict[str, Any]] = {}
    for idea in ideas:
        for sk in idea.get("skills", []):
            raw_name = str(sk.get("name", "")).strip()
            if not raw_name:
                continue
            key = raw_name.lower()
            if key not in buckets:
                buckets[key] = {
                    "name": raw_name,
                    "count": 0,
                    "core_count": 0,
                    "idea_ids": [],
                    "idea_titles": [],
                    "avg_industry": [],
                    "sample_why": sk.get("why", ""),
                    "details": [],
                }
            detail = str(sk.get("detail", "")).strip()
            if detail and detail not in buckets[key]["details"] and len(buckets[key]["details"]) < 5:
                buckets[key]["details"].append(detail)
            if idea["id"] not in buckets[key]["idea_ids"]:
                buckets[key]["count"] += 1
                if sk.get("level") == "core":
                    buckets[key]["core_count"] += 1
                buckets[key]["idea_ids"].append(idea["id"])
                buckets[key]["idea_titles"].append(idea["title"])
                buckets[key]["avg_industry"].append(idea["industry_relevancy_score"])

    out = []
    for b in buckets.values():
        avg_i = round(sum(b["avg_industry"]) / len(b["avg_industry"]), 1) if b["avg_industry"] else 0
        out.append(
            {
                "name": b["name"],
                "count": b["count"],
                "core_count": b["core_count"],
                "idea_ids": b["idea_ids"],
                "idea_titles": b["idea_titles"],
                "avg_industry": avg_i,
                "sample_why": b["sample_why"],
                "details": b["details"],
            }
        )
    out.sort(key=lambda x: (-x["count"], -x["core_count"], -x["avg_industry"], x["name"].lower()))
    return out


def compute_related_ideas(ideas: list[dict[str, Any]], max_related: int = 6) -> dict[int, list[dict[str, Any]]]:
    """Compute cross-project synergy links for ideas sharing >= 1 core canonical skill."""
    core_by_id: dict[int, dict[str, str]] = {}
    for idea in ideas:
        core_map: dict[str, str] = {}
        for sk in idea.get("skills", []):
            name = str(sk.get("name", "")).strip()
            if name and str(sk.get("level", "core")).lower() == "core":
                core_map[name.lower()] = name
        core_by_id[int(idea["id"])] = core_map

    related: dict[int, list[dict[str, Any]]] = {}
    for a in ideas:
        aid = int(a["id"])
        core_a = core_by_id[aid]
        matches: list[dict[str, Any]] = []
        if core_a:
            for b in ideas:
                bid = int(b["id"])
                if bid == aid:
                    continue
                core_b = core_by_id[bid]
                shared_keys = core_a.keys() & core_b.keys()
                if shared_keys:
                    matches.append(
                        {
                            "id": bid,
                            "title": b["title"],
                            "category": b["category"],
                            "difficulty_score": b["difficulty_score"],
                            "roi_score": b.get("roi_score", 0),
                            "shared_skills": sorted(core_a[k] for k in shared_keys),
                        }
                    )
        matches.sort(key=lambda m: (-len(m["shared_skills"]), -float(m["roi_score"]), m["id"]))
        related[aid] = matches[:max_related]
    return related


def export_markdown(ideas: list[dict[str, Any]]) -> str:
    """Export the entire Idea Atlas as a clean, readable Markdown Roadmap Book."""
    lines = [
        "# Personal Idea Atlas & Project Roadmaps",
        f"_Exported on {date.today().isoformat()} — {len(ideas)} organized ideas_\n",
    ]
    by_cat: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for idea in ideas:
        by_cat[idea["category"]].append(idea)

    ordered_cats = list(CATEGORIES) + [c for c in by_cat.keys() if c not in CATEGORIES]
    for cat in ordered_cats:
        items = by_cat.get(cat, [])
        if not items:
            continue
        lines.append(f"\n---\n\n## {cat} ({len(items)})\n")
        for idea in items:
            rm = idea.get("roadmap") or {}
            lines.append(f"### {idea['title']}")
            lines.append(
                f"- **Type:** {idea['item_type']} | **Status:** `{idea['status']}` | "
                f"**Difficulty:** {idea['difficulty_score']}/10 ({idea['entry_level']}, {idea['est_time']}) | "
                f"**Personal Value:** {idea['usefulness_score']}/10 | **Industry Relevancy:** {idea['industry_relevancy_score']}/10 ({idea['relevancy_verdict']})"
            )
            lines.append(f"- **Summary:** {idea['summary']}")
            lines.append(f"- **First 15 Minutes:** {rm.get('first_15_min', '')}")
            if idea.get("skills"):
                sk_parts = []
                for s in idea["skills"]:
                    detail = f" — {s['detail']}" if s.get("detail") else ""
                    sk_parts.append(f"{s['name']}{detail} ({s['level']})")
                lines.append(f"- **Skills Needed:** {'; '.join(sk_parts)}")
            if rm.get("recommended_stack"):
                lines.append(f"- **Stack / Parts:** {', '.join(rm['recommended_stack'])}")
            lines.append("\n**Roadmap:**")
            for ph in rm.get("phases") or []:
                deliverable = f" | Deliverable: {ph['deliverable']}" if ph.get("deliverable") else ""
                lines.append(
                    f"\n- **Phase {ph['phase_num']}: {ph['title']}** ({ph.get('duration', '')}) — _{ph.get('goal', '')}_{deliverable}"
                )
                for st in ph.get("steps") or []:
                    mark = "x" if st.get("done") else " "
                    lines.append(f"  - [{mark}] {st['text']}")
            if rm.get("similar_projects"):
                lines.append("\n**Similar Public Projects:**")
                for sp in rm["similar_projects"]:
                    safe_u = _md_link_url(sp.get("url", ""))
                    link = f"[{sp['name']}]({safe_u})" if safe_u else sp["name"]
                    lines.append(f"- {link} ({sp.get('kind', '')}) — {sp.get('takeaway', '')}")
            if rm.get("learning_resources"):
                lines.append("\n**Courses & Docs:**")
                for lr in rm["learning_resources"]:
                    safe_u = _md_link_url(lr.get("url", ""))
                    link = f"[{lr['title']}]({safe_u})" if safe_u else lr["title"]
                    lines.append(f"- {link} ({lr.get('provider', '')}) — {lr.get('why', '')}")
            if rm.get("pitfalls"):
                lines.append("\n**Common Pitfalls:**")
                for pit in rm["pitfalls"]:
                    lines.append(f"- {pit}")
            if rm.get("definition_of_done"):
                lines.append(f"\n**Definition of Done:** {rm['definition_of_done']}")
            notes = str(idea.get("user_notes") or "").strip()
            if notes:
                lines.append("\n**Personal Notes:**")
                for note_ln in notes.splitlines():
                    lines.append(f"> {note_ln}" if note_ln.strip() else ">")
            note_log = idea.get("notes") or []
            if note_log:
                lines.append("\n**Note Log:**")
                for n in note_log:
                    ntag = str(n.get("note_type", "note")).upper()
                    nts = str(n.get("created_at", ""))
                    lines.append(f"- **[{ntag}]** ({nts})")
                    for nl in str(n.get("content", "")).splitlines():
                        lines.append(f"  > {nl}" if nl.strip() else "  >")
            orig = str(idea.get("original_text") or "").strip()
            if orig:
                lines.append("\n**Original Raw Note:**")
                for orig_ln in orig.splitlines():
                    lines.append(f"> {orig_ln}" if orig_ln.strip() else ">")
            lines.append("")
    return "\n".join(lines)
