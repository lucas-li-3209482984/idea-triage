"""HTTP server and REST API for Idea Atlas & Roadmap Forge (zero external dependencies)."""

from __future__ import annotations

import glob
import json
import mimetypes
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import time
import traceback
from datetime import date, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

BASE_DIR = Path(__file__).parent
STATIC_DIR = BASE_DIR / "static"
sys.path.insert(0, str(BASE_DIR))

from analyzer import (
    VALID_WORKBENCH_MODES,
    analyze_offline,
    analyze_with_gemini,
    analyze_with_openai,
    chunk_raw_dump,
    load_api_config,
    normalize_idea_dict,
    public_api_status,
    run_workbench_llm,
    run_workbench_offline,
    save_env_local,
    test_provider_connection,
)
from app_db import (
    DEFAULT_DB_PATH,
    VALID_NOTE_TYPES,
    add_idea_note,
    aggregate_skills,
    compute_related_ideas,
    delete_idea_note,
    delete_workbench_run,
    export_markdown,
    get_all_note_counts,
    get_conn,
    get_notes_for_idea,
    init_db,
    insert_idea,
    list_workbench_runs,
    save_workbench_run,
    serialize_idea,
    update_idea_note,
)
from seed_data import CANONICAL_SKILLS, CATEGORIES, RAW_SAMPLE_DUMP

VALID_STATUSES = ("inbox", "next_up", "in_progress", "parked", "done")


class BadRequestError(ValueError):
    """Raised on malformed JSON bodies or invalid path parameters (returns HTTP 400)."""


def _create_sqlite_backup(db_path: Path, prefix: str = "ideas", keep: int = 12) -> dict[str, Any]:
    backup_dir = db_path.parent / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now().strftime("%Y%m%d-%H%M%S")
    dest = backup_dir / f"{prefix}-{ts}.db"
    src_conn = sqlite3.connect(str(db_path))
    dst_conn = sqlite3.connect(str(dest))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()
    snaps = sorted(backup_dir.glob(f"{prefix}-*.db"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in snaps[keep:]:
        try:
            old.unlink()
        except OSError:
            pass
    return {
        "filename": dest.name,
        "size_kb": round(dest.stat().st_size / 1024, 1),
        "created_at": datetime.fromtimestamp(dest.stat().st_mtime).strftime("%Y-%m-%d %H:%M:%S"),
    }


def _list_sqlite_backups(db_path: Path, prefix: str = "ideas") -> list[dict[str, Any]]:
    backup_dir = db_path.parent / "backups"
    if not backup_dir.is_dir():
        return []
    snaps = sorted(backup_dir.glob(f"{prefix}-*.db"), key=lambda p: p.stat().st_mtime, reverse=True)
    return [
        {
            "filename": p.name,
            "size_kb": round(p.stat().st_size / 1024, 1),
            "created_at": datetime.fromtimestamp(p.stat().st_mtime).strftime("%Y-%m-%d %H:%M:%S"),
        }
        for p in snaps
    ]


def _parse_idea_id(raw: str) -> int:
    try:
        iid = int(raw)
        if iid <= 0:
            raise ValueError
        return iid
    except (TypeError, ValueError):
        raise BadRequestError(f"Invalid idea ID: {raw!r}") from None


def _norm_step_text(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]", "", str(text or "").lower())).strip()


def _step_tokens(text: str) -> set[str]:
    return {t for t in _norm_step_text(text).split() if len(t) >= 3}


def _merge_reanalyzed_roadmap(old_roadmap: dict[str, Any], new_roadmap: dict[str, Any]) -> dict[str, Any]:
    """Non-destructively carry over completed (`done: True`) steps when re-analyzing an idea."""
    old_done: list[tuple[int, dict[str, Any]]] = []
    for p_idx, ph in enumerate(old_roadmap.get("phases") or []):
        for st in ph.get("steps") or []:
            if st.get("done") and str(st.get("text", "")).strip():
                old_done.append((p_idx, st))

    if not old_done:
        return new_roadmap

    merged = json.loads(json.dumps(new_roadmap))
    phases = merged.get("phases") or []
    if not phases:
        return merged

    used_new_ids: set[str] = set()
    all_new_steps: list[dict[str, Any]] = []
    for ph in phases:
        for st in ph.get("steps") or []:
            all_new_steps.append(st)
            used_new_ids.add(str(st.get("id", "")))

    matched_old_indices: set[int] = set()

    # Pass 1: exact normalized text match
    for idx, (_p_idx, old_st) in enumerate(old_done):
        old_norm = _norm_step_text(old_st["text"])
        for new_st in all_new_steps:
            if not new_st.get("done") and _norm_step_text(new_st.get("text", "")) == old_norm:
                new_st["done"] = True
                matched_old_indices.add(idx)
                break

    # Pass 2: high token overlap (>= 60%) for lightly rephrased steps
    for idx, (_p_idx, old_st) in enumerate(old_done):
        if idx in matched_old_indices:
            continue
        old_toks = _step_tokens(old_st["text"])
        if len(old_toks) < 2:
            continue
        best_step = None
        best_sim = 0.0
        for new_st in all_new_steps:
            if new_st.get("done"):
                continue
            new_toks = _step_tokens(new_st.get("text", ""))
            if not new_toks:
                continue
            sim = len(old_toks & new_toks) / max(len(old_toks | new_toks), 1)
            if sim >= 0.6 and sim > best_sim:
                best_sim = sim
                best_step = new_st
        if best_step is not None:
            best_step["done"] = True
            matched_old_indices.add(idx)

    # Pass 3: preserve any unmatched completed steps so user progress is never lost
    preserved_counter = 1
    for idx, (p_idx, old_st) in enumerate(old_done):
        if idx in matched_old_indices:
            continue
        target_phase = phases[min(p_idx, len(phases) - 1)]
        cand_id = str(old_st.get("id") or f"done_{preserved_counter}")
        while cand_id in used_new_ids:
            cand_id = f"preserved_done_{preserved_counter}"
            preserved_counter += 1
        used_new_ids.add(cand_id)
        target_phase.setdefault("steps", []).insert(
            0,
            {"id": cand_id, "text": str(old_st["text"]).strip(), "done": True},
        )

    return merged


def _get_settings(conn, base_dir: Path) -> dict[str, Any]:
    rows = conn.execute("SELECT key, value FROM settings").fetchall()
    raw = {r["key"]: r["value"] for r in rows}
    return {
        "preferred_provider": raw.get("preferred_provider", "openai"),
        "theme": raw.get("theme", "dark"),
        "onboarding_dismissed": raw.get("onboarding_dismissed", "false") == "true",
        "api": public_api_status(base_dir),
    }


def _record_audit(
    conn,
    action: str,
    provider: str,
    model: str,
    items_count: int,
    latency_ms: int,
    status: str = "ok",
    error_msg: str = "",
) -> None:
    conn.execute(
        """
        INSERT INTO audit_log (action, provider, model, items_count, latency_ms, status, error_msg)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (action, provider, model, items_count, latency_ms, status, error_msg[:400]),
    )


def _find_git_executable() -> str | None:
    """Locate git CLI via PATH or GitHub Desktop's bundled installation."""
    found = shutil.which("git")
    if found:
        return found
    local_app_data = os.environ.get("LOCALAPPDATA", "")
    if local_app_data:
        pattern = str(Path(local_app_data) / "GitHubDesktop" / "app-*" / "resources" / "app" / "git" / "cmd" / "git.exe")
        matches = sorted(glob.glob(pattern), reverse=True)
        for m in matches:
            if Path(m).is_file():
                return m
    return None


def _run_readonly_git(git_exe: str, repo_path: Path, args: list[str], timeout: float = 5.0) -> str | None:
    """Execute a strictly read-only git command with a short timeout."""
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = subprocess.run(
            [git_exe, "-C", str(repo_path), *args],
            capture_output=True,
            text=True,
            timeout=timeout,
            encoding="utf-8",
            errors="replace",
            creationflags=creationflags,
        )
        if proc.returncode != 0:
            return None
        return proc.stdout
    except (subprocess.TimeoutExpired, OSError, ValueError):
        return None


def _inspect_git_repo(repo_path: Path) -> dict[str, Any]:
    """Return strictly read-only git branch, dirty count, and latest 3 commits."""
    if not (repo_path / ".git").exists():
        return {"is_repo": False}
    git_exe = _find_git_executable()
    if not git_exe:
        return {
            "is_repo": True,
            "git_available": False,
            "branch": "",
            "dirty_count": 0,
            "commits": [],
        }
    branch_out = _run_readonly_git(git_exe, repo_path, ["rev-parse", "--abbrev-ref", "HEAD"])
    branch = (branch_out or "").strip()

    status_out = _run_readonly_git(git_exe, repo_path, ["status", "--porcelain"])
    dirty_count = sum(1 for ln in (status_out or "").splitlines() if ln.strip())

    log_out = _run_readonly_git(git_exe, repo_path, ["log", "-n", "3", "--pretty=format:%h|%cs|%s"])
    commits: list[dict[str, str]] = []
    for ln in (log_out or "").splitlines():
        if not ln.strip():
            continue
        parts = ln.split("|", 2)
        if len(parts) == 3:
            commits.append({"hash": parts[0].strip(), "date": parts[1].strip(), "subject": parts[2].strip()})
        elif len(parts) == 2:
            commits.append({"hash": parts[0].strip(), "date": parts[1].strip(), "subject": ""})

    return {
        "is_repo": True,
        "git_available": True,
        "branch": branch,
        "dirty_count": dirty_count,
        "commits": commits,
    }


def _resolve_analysis_provider(
    requested_provider: str,
    base_dir: Path,
    preferred_provider: str = "openai",
) -> tuple[str, str, str]:
    """Resolve effective provider, model name, and optional fallback notice."""
    cfg = load_api_config(base_dir)
    choice = (requested_provider or "auto").lower().strip()
    notice = ""

    if choice == "auto":
        if preferred_provider == "gemini" and cfg["gemini_key"]:
            choice = "gemini"
        elif preferred_provider == "openai" and cfg["openai_key"]:
            choice = "openai"
        elif cfg["openai_key"]:
            choice = "openai"
        elif cfg["gemini_key"]:
            choice = "gemini"
        else:
            choice = "offline"
            notice = "No OpenAI or Gemini API key set yet — analyzed instantly with Offline Smart Mode. Add a key in Settings anytime to deep-enrich!"

    if choice == "openai":
        if not cfg["openai_key"]:
            raise ValueError("OpenAI key is not set. Add OPENAI_API_KEY in Settings → API Setup or switch to Offline mode.")
        return "openai", cfg["openai_model"], notice

    if choice == "gemini":
        if not cfg["gemini_key"]:
            raise ValueError("Gemini key is not set. Add GEMINI_API_KEY in Settings → API Setup or switch to Offline mode.")
        return "gemini", cfg["gemini_model"], notice

    return "offline", "heuristic-v1", notice


def _run_analysis(
    raw_text: str,
    requested_provider: str,
    base_dir: Path,
    preferred_provider: str = "openai",
    existing_idea: dict[str, Any] | None = None,
) -> tuple[list[dict[str, Any]], str, str, int, str]:
    """Dispatch analysis across OpenAI, Gemini, or Offline with clean fallback notice."""
    cfg = load_api_config(base_dir)
    choice, model, notice = _resolve_analysis_provider(requested_provider, base_dir, preferred_provider=preferred_provider)

    t0 = time.monotonic()
    if choice == "openai":
        items = analyze_with_openai(raw_text, cfg["openai_key"], cfg["openai_model"], cfg["openai_base_url"], existing_idea=existing_idea)
        return items, "openai", model, int((time.monotonic() - t0) * 1000), notice

    if choice == "gemini":
        items = analyze_with_gemini(raw_text, cfg["gemini_key"], cfg["gemini_model"], existing_idea=existing_idea)
        return items, "gemini", model, int((time.monotonic() - t0) * 1000), notice

    items = analyze_offline(raw_text)
    return items, "offline", model, int((time.monotonic() - t0) * 1000), notice


def make_handler(db_path: Path = DEFAULT_DB_PATH, base_dir: Path = BASE_DIR):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            pass

        def _send_json(self, payload: Any, status: int = 200) -> None:
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def _start_ndjson_stream(self) -> None:
            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True

        def _write_ndjson_event(self, payload: dict[str, Any]) -> bool:
            try:
                line = (json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8")
                self.wfile.write(line)
                self.wfile.flush()
                return True
            except (BrokenPipeError, ConnectionResetError, OSError):
                return False

        def _send_text(self, text: str, content_type: str = "text/markdown; charset=utf-8", filename: str | None = None) -> None:
            data = text.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            if filename:
                self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def _read_json(self) -> dict[str, Any]:
            raw_len = self.headers.get("Content-Length") or "0"
            try:
                length = int(raw_len)
                if length < 0:
                    raise ValueError
            except ValueError:
                raise BadRequestError("Invalid Content-Length header.") from None
            if length == 0:
                return {}
            body = self.rfile.read(length).decode("utf-8", errors="replace")
            if not body.strip():
                return {}
            try:
                data = json.loads(body)
            except json.JSONDecodeError as exc:
                raise BadRequestError(f"Invalid JSON body: {exc.msg}") from None
            if not isinstance(data, dict):
                raise BadRequestError("JSON request body must be an object.")
            return data

        def _serve_static(self, path: str) -> None:
            rel = path.lstrip("/")
            if not rel or rel == "/":
                rel = "index.html"
            target = (STATIC_DIR / rel).resolve()
            if not str(target).startswith(str(STATIC_DIR.resolve())) or not target.is_file():
                # Return real 404 for missing static assets with extensions so SW never caches HTML as 200
                if Path(rel).suffix:
                    self._send_json({"error": "Asset not found"}, 404)
                    return
                target = (STATIC_DIR / "index.html").resolve()
                if not target.is_file():
                    self._send_json({"error": "Not found"}, 404)
                    return
            mime, _ = mimetypes.guess_type(str(target))
            data = target.read_bytes()
            self.send_response(200)
            is_text = (mime or "").startswith(("text/", "application/javascript", "application/json"))
            self.send_header("Content-Type", f"{mime}; charset=utf-8" if is_text else (mime or "application/octet-stream"))
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:
            try:
                parsed = urlparse(self.path)
                path = unquote(parsed.path)
                qs = parse_qs(parsed.query)

                if not path.startswith("/api/"):
                    self._serve_static(path)
                    return

                if path.startswith("/api/ideas/") and path.endswith("/repo-status"):
                    parts = path.strip("/").split("/")
                    if len(parts) != 4 or parts[0] != "api" or parts[1] != "ideas":
                        self._send_json({"error": "Endpoint not found"}, 404)
                        return
                    iid = _parse_idea_id(parts[2])
                    with get_conn(db_path) as conn:
                        row = conn.execute("SELECT local_path FROM ideas WHERE id = ?", (iid,)).fetchone()
                    if not row:
                        self._send_json({"error": "Idea not found"}, 404)
                        return
                    lp = str(row["local_path"] or "").strip()
                    if not lp:
                        self._send_json({"linked": False, "exists": False})
                        return
                    p = Path(lp).expanduser()
                    if not p.exists() or not p.is_dir():
                        self._send_json({"linked": True, "path": lp, "exists": False, "message": "Folder not found on disk"})
                        return
                    try:
                        entries = [e for e in p.iterdir() if not e.name.startswith(".")]
                    except OSError as exc:
                        self._send_json({"linked": True, "path": str(p), "exists": False, "message": f"Cannot read folder: {exc}"})
                        return
                    file_count = sum(1 for e in entries if e.is_file())
                    dir_count = sum(1 for e in entries if e.is_dir())
                    has_readme = any(e.name.lower().startswith("readme") for e in entries)
                    has_tests = any("test" in e.name.lower() for e in entries)
                    latest_mtime = max((e.stat().st_mtime for e in entries), default=p.stat().st_mtime)
                    git_info = _inspect_git_repo(p)
                    self._send_json(
                        {
                            "linked": True,
                            "path": str(p),
                            "exists": True,
                            "files": file_count,
                            "folders": dir_count,
                            "has_readme": has_readme,
                            "has_tests": has_tests,
                            "last_modified": datetime.fromtimestamp(latest_mtime).strftime("%Y-%m-%d %H:%M"),
                            "git": git_info,
                        }
                    )
                    return

                with get_conn(db_path) as conn:
                    if path == "/api/health":
                        self._send_json({"status": "ok", "app": "idea-triage"})
                        return

                    if path.startswith("/api/ideas/") and path.endswith("/notes"):
                        parts = path.strip("/").split("/")
                        if len(parts) != 4 or parts[0] != "api" or parts[1] != "ideas" or parts[3] != "notes":
                            self._send_json({"error": "Endpoint not found"}, 404)
                            return
                        iid = _parse_idea_id(parts[2])
                        exists = conn.execute("SELECT id FROM ideas WHERE id = ?", (iid,)).fetchone()
                        if not exists:
                            self._send_json({"error": "Idea not found"}, 404)
                            return
                        self._send_json({"notes": get_notes_for_idea(conn, iid)})
                        return

                    if path == "/api/workbench/runs":
                        self._send_json({"runs": list_workbench_runs(conn, limit=30)})
                        return

                    if path == "/api/bootstrap":
                        note_counts = get_all_note_counts(conn)
                        rows = conn.execute("SELECT * FROM ideas ORDER BY pinned DESC, id ASC").fetchall()
                        ideas = [serialize_idea(r, notes_count=note_counts.get(int(r["id"]), 0)) for r in rows]
                        settings = _get_settings(conn, base_dir)
                        skills = aggregate_skills(ideas)
                        related = compute_related_ideas(ideas)
                        audits = [dict(r) for r in conn.execute("SELECT * FROM audit_log ORDER BY id DESC LIMIT 25").fetchall()]
                        runs = list_workbench_runs(conn, limit=20)
                        self._send_json(
                            {
                                "ideas": ideas,
                                "categories": CATEGORIES,
                                "canonical_skills": CANONICAL_SKILLS,
                                "skills": skills,
                                "related_ideas": {str(k): v for k, v in related.items()},
                                "settings": settings,
                                "audit": audits,
                                "workbench_runs": runs,
                                "sample_dump": RAW_SAMPLE_DUMP,
                            }
                        )
                        return

                    if path == "/api/ideas":
                        note_counts = get_all_note_counts(conn)
                        rows = conn.execute("SELECT * FROM ideas ORDER BY pinned DESC, id ASC").fetchall()
                        ideas = [serialize_idea(r, notes_count=note_counts.get(int(r["id"]), 0)) for r in rows]
                        cat = qs.get("category", [None])[0]
                        status_f = qs.get("status", [None])[0]
                        q = (qs.get("q", [""])[0] or "").strip().lower()
                        if cat and cat != "all":
                            ideas = [i for i in ideas if i["category"] == cat]
                        if status_f and status_f != "all":
                            ideas = [i for i in ideas if i["status"] == status_f]
                        if q:
                            ideas = [
                                i for i in ideas
                                if q in i["title"].lower()
                                or q in i["original_text"].lower()
                                or q in i["summary"].lower()
                                or any(q in s["name"].lower() for s in i["skills"])
                            ]
                        self._send_json({"ideas": ideas})
                        return

                    if path == "/api/settings":
                        self._send_json(_get_settings(conn, base_dir))
                        return

                    if path == "/api/backups":
                        self._send_json({"backups": _list_sqlite_backups(db_path, "ideas")})
                        return

                    if path == "/api/audit":
                        rows = [dict(r) for r in conn.execute("SELECT * FROM audit_log ORDER BY id DESC LIMIT 30").fetchall()]
                        self._send_json({"audit": rows})
                        return

                    if path == "/api/export.json":
                        rows = conn.execute("SELECT * FROM ideas ORDER BY id ASC").fetchall()
                        ideas = [serialize_idea(r, notes=get_notes_for_idea(conn, int(r["id"]))) for r in rows]
                        runs = list_workbench_runs(conn, limit=None)
                        # Explicitly exclude any API keys from backups!
                        payload = {
                            "app": "idea-triage",
                            "exported_at": date.today().isoformat(),
                            "ideas_count": len(ideas),
                            "ideas": ideas,
                            "workbench_runs": runs,
                        }
                        self._send_text(
                            json.dumps(payload, indent=2, ensure_ascii=False),
                            content_type="application/json; charset=utf-8",
                            filename="idea-atlas-backup.json",
                        )
                        return

                    if path == "/api/export.md":
                        rows = conn.execute("SELECT * FROM ideas ORDER BY pinned DESC, id ASC").fetchall()
                        ideas = [serialize_idea(r, notes=get_notes_for_idea(conn, int(r["id"]))) for r in rows]
                        md = export_markdown(ideas)
                        self._send_text(md, content_type="text/markdown; charset=utf-8", filename="idea-atlas-roadmaps.md")
                        return

                self._send_json({"error": "Endpoint not found"}, 404)
            except BadRequestError as exc:
                self._send_json({"error": str(exc)}, 400)
            except Exception as exc:
                traceback.print_exc()
                self._send_json({"error": str(exc)}, 500)

        def do_POST(self) -> None:
            try:
                path = unquote(urlparse(self.path).path)
                body = self._read_json()

                if path == "/api/backup":
                    info = _create_sqlite_backup(db_path, "ideas", keep=12)
                    self._send_json({"backup": info, "backups": _list_sqlite_backups(db_path, "ideas")}, 201)
                    return

                if path == "/api/analyze/stream":
                    raw_text = str(body.get("raw_text", "")).strip()
                    if not raw_text:
                        self._send_json({"error": "Paste at least one idea first."}, 400)
                        return
                    try:
                        max_per_chunk = max(1, min(10, int(body.get("max_per_chunk", 4))))
                    except (TypeError, ValueError):
                        max_per_chunk = 4

                    with get_conn(db_path) as conn:
                        settings = _get_settings(conn, base_dir)
                    req_provider = str(body.get("provider", "auto"))

                    try:
                        used_provider, used_model, notice = _resolve_analysis_provider(
                            req_provider, base_dir, preferred_provider=settings["preferred_provider"]
                        )
                    except Exception as err:
                        with get_conn(db_path) as conn:
                            _record_audit(conn, "analyze_stream", req_provider, "", 0, 0, status="error", error_msg=str(err))
                        self._send_json({"error": str(err)}, 400)
                        return

                    chunks = chunk_raw_dump(raw_text, max_per_chunk=max_per_chunk)
                    if not chunks:
                        self._send_json({"error": "Paste at least one idea first."}, 400)
                        return

                    self._start_ndjson_stream()
                    total_chunks = len(chunks)
                    if not self._write_ndjson_event(
                        {
                            "event": "start",
                            "total_chunks": total_chunks,
                            "provider": used_provider,
                            "model": used_model,
                            "notice": notice,
                        }
                    ):
                        return

                    total_ideas = 0
                    total_ms = 0
                    errors: list[str] = []
                    client_open = True

                    for i, chunk_text in enumerate(chunks):
                        # Run network/LLM call strictly OUTSIDE any SQLite lock
                        try:
                            chunk_ideas, chunk_provider, chunk_model, chunk_ms, _ = _run_analysis(
                                chunk_text,
                                used_provider,
                                base_dir,
                                preferred_provider=settings["preferred_provider"],
                            )
                            used_provider = chunk_provider
                            used_model = chunk_model
                            total_ideas += len(chunk_ideas)
                            total_ms += chunk_ms
                            client_open = self._write_ndjson_event(
                                {
                                    "event": "chunk",
                                    "index": i,
                                    "total_chunks": total_chunks,
                                    "ideas": chunk_ideas,
                                    "latency_ms": chunk_ms,
                                }
                            )
                        except Exception as err:
                            err_str = str(err)
                            errors.append(f"Batch {i + 1}: {err_str}")
                            client_open = self._write_ndjson_event(
                                {
                                    "event": "chunk_error",
                                    "index": i,
                                    "total_chunks": total_chunks,
                                    "error": err_str,
                                }
                            )
                        if not client_open:
                            break

                    audit_status = "ok" if (total_ideas > 0 or not errors) else "error"
                    with get_conn(db_path) as conn:
                        _record_audit(
                            conn,
                            "analyze_stream",
                            used_provider,
                            used_model,
                            total_ideas,
                            total_ms,
                            status=audit_status,
                            error_msg="; ".join(errors),
                        )

                    if client_open:
                        self._write_ndjson_event(
                            {
                                "event": "done",
                                "total_ideas": total_ideas,
                                "provider_used": used_provider,
                                "model_used": used_model,
                                "latency_ms": total_ms,
                                "errors": errors,
                            }
                        )
                    return

                if path == "/api/analyze":
                    raw_text = str(body.get("raw_text", "")).strip()
                    if not raw_text:
                        self._send_json({"error": "Paste at least one idea first."}, 400)
                        return
                    with get_conn(db_path) as conn:
                        settings = _get_settings(conn, base_dir)
                    req_provider = str(body.get("provider", "auto"))
                    save_now = bool(body.get("save_immediately", False))

                    # Run network/LLM analysis OUTSIDE any SQLite transaction
                    try:
                        ideas, used_provider, used_model, ms, notice = _run_analysis(
                            raw_text, req_provider, base_dir, preferred_provider=settings["preferred_provider"]
                        )
                    except Exception as err:
                        with get_conn(db_path) as conn:
                            _record_audit(conn, "analyze_dump", req_provider, "", 0, 0, status="error", error_msg=str(err))
                        self._send_json({"error": str(err)}, 400)
                        return

                    saved_ids: list[int] = []
                    with get_conn(db_path) as conn:
                        _record_audit(conn, "analyze_dump", used_provider, used_model, len(ideas), ms, status="ok")
                        if save_now and ideas:
                            cur = conn.execute(
                                "INSERT INTO dumps (raw_text, provider_used, ideas_count) VALUES (?, ?, ?)",
                                (raw_text, used_provider, len(ideas)),
                            )
                            dump_id = cur.lastrowid
                            for idea in ideas:
                                saved_ids.append(insert_idea(conn, idea, dump_id=dump_id, source=used_provider))

                    self._send_json(
                        {
                            "ideas": ideas,
                            "provider_used": used_provider,
                            "model_used": used_model,
                            "latency_ms": ms,
                            "notice": notice,
                            "saved_ids": saved_ids,
                        }
                    )
                    return

                if path == "/api/ideas/bulk":
                    raw_ideas = body.get("ideas", [])
                    raw_text = str(body.get("raw_text", "")).strip()
                    provider_used = str(body.get("provider_used", "offline"))
                    if not isinstance(raw_ideas, list) or not raw_ideas:
                        self._send_json({"error": "No ideas provided to save."}, 400)
                        return
                    with get_conn(db_path) as conn:
                        cur = conn.execute(
                            "INSERT INTO dumps (raw_text, provider_used, ideas_count) VALUES (?, ?, ?)",
                            (raw_text or "(manual/staged save)", provider_used, len(raw_ideas)),
                        )
                        dump_id = cur.lastrowid
                        created = []
                        for item in raw_ideas:
                            if not isinstance(item, dict):
                                continue
                            norm = normalize_idea_dict(item, source=item.get("analysis_source") or provider_used)
                            norm["user_notes"] = str(item.get("user_notes") or "")
                            status = str(item.get("status") or "inbox")
                            if status not in VALID_STATUSES:
                                status = "inbox"
                            pinned = 1 if item.get("pinned") else 0
                            iid = insert_idea(conn, norm, dump_id=dump_id, source=norm["analysis_source"], status=status, pinned=pinned)
                            row = conn.execute("SELECT * FROM ideas WHERE id = ?", (iid,)).fetchone()
                            created.append(serialize_idea(row))
                    if not created:
                        self._send_json({"error": "No valid idea objects provided."}, 400)
                        return
                    self._send_json({"created": created, "count": len(created)}, 201)
                    return

                if path == "/api/import":
                    raw_ideas = body.get("ideas")
                    skip_duplicates = bool(body.get("skip_duplicates", True))
                    if not isinstance(raw_ideas, list) or not raw_ideas:
                        self._send_json({"error": "Backup JSON must contain a non-empty 'ideas' list."}, 400)
                        return
                    with get_conn(db_path) as conn:
                        existing_titles = {
                            str(r["title"]).strip().lower()
                            for r in conn.execute("SELECT title FROM ideas").fetchall()
                        }
                        cur = conn.execute(
                            "INSERT INTO dumps (raw_text, provider_used, ideas_count) VALUES (?, 'json_import', 0)",
                            ("(json backup import)",),
                        )
                        dump_id = cur.lastrowid
                        imported: list[dict[str, Any]] = []
                        skipped = 0
                        for item in raw_ideas:
                            if not isinstance(item, dict):
                                continue
                            norm = normalize_idea_dict(item, source=str(item.get("analysis_source") or "offline"))
                            title_key = norm["title"].strip().lower()
                            if skip_duplicates and title_key in existing_titles:
                                skipped += 1
                                continue
                            norm["user_notes"] = str(item.get("user_notes") or "")
                            status = str(item.get("status") or "inbox").strip()
                            if status not in VALID_STATUSES:
                                status = "inbox"
                            pinned = 1 if item.get("pinned") else 0
                            iid = insert_idea(
                                conn,
                                norm,
                                dump_id=dump_id,
                                source=norm["analysis_source"],
                                status=status,
                                pinned=pinned,
                                local_path=str(item.get("local_path") or ""),
                                created_at=str(item.get("created_at") or "") or None,
                                updated_at=str(item.get("updated_at") or "") or None,
                            )
                            # Restore attached timestamped notes in chronological order
                            raw_notes = item.get("notes") or []
                            if isinstance(raw_notes, list):
                                for n in reversed(raw_notes):
                                    if isinstance(n, dict) and str(n.get("content", "")).strip():
                                        nt = str(n.get("note_type") or "note").strip().lower()
                                        if nt not in VALID_NOTE_TYPES:
                                            nt = "note"
                                        conn.execute(
                                            "INSERT INTO idea_notes (idea_id, note_type, content, created_at) VALUES (?, ?, ?, COALESCE(?, datetime('now')))",
                                            (iid, nt, str(n["content"]).strip()[:4000], str(n.get("created_at") or "") or None),
                                        )
                            existing_titles.add(title_key)
                            row = conn.execute("SELECT * FROM ideas WHERE id = ?", (iid,)).fetchone()
                            imported.append(serialize_idea(row, notes_count=len(get_notes_for_idea(conn, iid))))
                        # Restore workbench runs if present (skip duplicates by created_at + mode + headline)
                        restored_runs = 0
                        raw_runs = body.get("workbench_runs") or []
                        if isinstance(raw_runs, list):
                            existing_run_keys = {
                                (r["created_at"], r["mode"], str(r["prompt"] or ""))
                                for r in conn.execute("SELECT created_at, mode, prompt FROM workbench_runs").fetchall()
                            }
                            for rr in reversed(raw_runs):
                                if not isinstance(rr, dict) or not isinstance(rr.get("result"), dict):
                                    continue
                                rkey = (str(rr.get("created_at") or ""), str(rr.get("mode") or "compare"), str(rr.get("prompt") or ""))
                                if rkey in existing_run_keys:
                                    continue
                                conn.execute(
                                    """
                                    INSERT INTO workbench_runs (mode, prompt, extra_notes, idea_ids_json, provider, model, result_json, created_at)
                                    VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))
                                    """,
                                    (
                                        rkey[1] if rkey[1] in VALID_WORKBENCH_MODES else "compare",
                                        rkey[2][:2000],
                                        str(rr.get("extra_notes") or "")[:6000],
                                        json.dumps(rr.get("idea_ids") or []),
                                        str(rr.get("provider") or "offline"),
                                        str(rr.get("model") or ""),
                                        json.dumps(rr["result"], ensure_ascii=False),
                                        rkey[0] or None,
                                    ),
                                )
                                existing_run_keys.add(rkey)
                                restored_runs += 1
                        conn.execute("UPDATE dumps SET ideas_count = ? WHERE id = ?", (len(imported), dump_id))
                        _record_audit(conn, "import_backup", "json_import", "", len(imported), 0, status="ok")
                    self._send_json({"imported": len(imported), "skipped": skipped, "runs_restored": restored_runs, "ideas": imported})
                    return

                if path.startswith("/api/ideas/") and path.endswith("/notes"):
                    parts = path.strip("/").split("/")
                    if len(parts) != 4 or parts[0] != "api" or parts[1] != "ideas" or parts[3] != "notes":
                        self._send_json({"error": "Endpoint not found"}, 404)
                        return
                    iid = _parse_idea_id(parts[2])
                    content = str(body.get("content", "")).strip()
                    if not content:
                        self._send_json({"error": "Note content cannot be empty."}, 400)
                        return
                    note_type = str(body.get("note_type", "note")).strip().lower()
                    if note_type not in VALID_NOTE_TYPES:
                        note_type = "note"
                    with get_conn(db_path) as conn:
                        exists = conn.execute("SELECT id FROM ideas WHERE id = ?", (iid,)).fetchone()
                        if not exists:
                            self._send_json({"error": "Idea not found"}, 404)
                            return
                        note = add_idea_note(conn, iid, content, note_type=note_type)
                        notes = get_notes_for_idea(conn, iid)
                    self._send_json({"note": note, "notes": notes, "notes_count": len(notes)}, 201)
                    return

                if path == "/api/workbench/run":
                    mode = str(body.get("mode", "compare")).strip().lower()
                    if mode not in VALID_WORKBENCH_MODES:
                        self._send_json({"error": f"Invalid workbench mode: {mode!r}"}, 400)
                        return
                    raw_ids = body.get("idea_ids") or []
                    if not isinstance(raw_ids, list):
                        self._send_json({"error": "idea_ids must be a list of integers."}, 400)
                        return
                    idea_ids: list[int] = []
                    for x in raw_ids[:20]:
                        idea_ids.append(_parse_idea_id(str(x)))
                    user_prompt = str(body.get("prompt", "")).strip()
                    extra_notes = str(body.get("extra_notes", "")).strip()
                    req_provider = str(body.get("provider", "auto")).strip().lower()
                    if not idea_ids and not extra_notes:
                        self._send_json({"error": "Select at least one idea or paste extra notes to evaluate."}, 400)
                        return

                    with get_conn(db_path) as conn:
                        settings = _get_settings(conn, base_dir)
                        selected: list[dict[str, Any]] = []
                        if idea_ids:
                            placeholders = ",".join("?" for _ in idea_ids)
                            rows = conn.execute(
                                f"SELECT * FROM ideas WHERE id IN ({placeholders}) ORDER BY pinned DESC, id ASC",
                                idea_ids,
                            ).fetchall()
                            for r in rows:
                                rid = int(r["id"])
                                selected.append(serialize_idea(r, notes=get_notes_for_idea(conn, rid)))

                    try:
                        used_provider, used_model, notice = _resolve_analysis_provider(
                            req_provider, base_dir, preferred_provider=settings["preferred_provider"]
                        )
                    except Exception as err:
                        with get_conn(db_path) as conn:
                            _record_audit(conn, f"workbench_{mode}", req_provider, "", len(selected), 0, status="error", error_msg=str(err))
                        self._send_json({"error": str(err)}, 400)
                        return

                    cfg = load_api_config(base_dir)
                    t0 = time.monotonic()
                    try:
                        # Network/LLM call strictly OUTSIDE SQLite lock
                        if used_provider == "openai":
                            result = run_workbench_llm(
                                selected, mode, user_prompt, extra_notes,
                                "openai", cfg["openai_key"], cfg["openai_model"], cfg["openai_base_url"],
                            )
                        elif used_provider == "gemini":
                            result = run_workbench_llm(
                                selected, mode, user_prompt, extra_notes,
                                "gemini", cfg["gemini_key"], cfg["gemini_model"],
                            )
                        else:
                            result = run_workbench_offline(selected, mode, user_prompt, extra_notes)
                        latency_ms = int((time.monotonic() - t0) * 1000)
                    except Exception as err:
                        latency_ms = int((time.monotonic() - t0) * 1000)
                        with get_conn(db_path) as conn:
                            _record_audit(conn, f"workbench_{mode}", used_provider, used_model, len(selected), latency_ms, status="error", error_msg=str(err))
                        self._send_json({"error": str(err)}, 400)
                        return

                    with get_conn(db_path) as conn:
                        run_row = save_workbench_run(
                            conn, mode, user_prompt, extra_notes,
                            [int(i["id"]) for i in selected],
                            used_provider, used_model, result,
                        )
                        _record_audit(conn, f"workbench_{mode}", used_provider, used_model, len(selected), latency_ms, status="ok")

                    self._send_json({"run": run_row, "notice": notice, "latency_ms": latency_ms}, 201)
                    return

                if path == "/api/workbench/save-roadmap":
                    run_id = _parse_idea_id(str(body.get("run_id", "")))
                    with get_conn(db_path) as conn:
                        row = conn.execute("SELECT * FROM workbench_runs WHERE id = ?", (run_id,)).fetchone()
                        if not row:
                            self._send_json({"error": "Workbench run not found"}, 404)
                            return
                        result = json.loads(row["result_json"] or "{}")
                        phases_in = result.get("synthesized_phases") or []
                        phases_out = []
                        for idx, ph in enumerate(phases_in, start=1):
                            steps = [
                                {"id": f"wb{run_id}p{idx}s{s_idx}", "text": str(st).strip(), "done": False}
                                for s_idx, st in enumerate(ph.get("steps") or [], start=1)
                                if str(st).strip()
                            ]
                            titles_note = ", ".join(ph.get("idea_titles") or [])
                            phases_out.append(
                                {
                                    "phase_num": idx,
                                    "title": ph.get("title") or f"Phase {idx}",
                                    "duration": ph.get("duration") or "1–2 weeks",
                                    "goal": ph.get("goal") or (f"Covers: {titles_note}" if titles_note else ""),
                                    "deliverable": f"Shipped milestone ({titles_note})" if titles_note else "Milestone complete",
                                    "steps": steps or [{"id": f"wb{run_id}p{idx}s1", "text": ph.get("goal") or "Complete phase deliverable", "done": False}],
                                }
                            )
                        title = str(body.get("title") or result.get("headline") or "Synthesized Multi-Idea Roadmap").strip()[:140]
                        norm = normalize_idea_dict(
                            {
                                "title": title,
                                "original_text": row["prompt"] or f"Synthesized from workbench run #{run_id}",
                                "summary": result.get("executive_summary") or "Combined execution plan across multiple Idea Atlas notes.",
                                "category": "Career & Life Strategy",
                                "item_type": "Research & Strategy",
                                "difficulty_score": 5,
                                "usefulness_score": 9,
                                "industry_relevancy_score": 8,
                                "roadmap": {
                                    "first_15_min": result.get("recommended_next_15_min") or "Pick the Phase 1 quick win and start.",
                                    "phases": phases_out,
                                    "pitfalls": result.get("blind_spots") or [],
                                    "definition_of_done": "Synthesized phases completed with concrete shipped artifacts.",
                                },
                            },
                            source=row["provider"] or "offline",
                        )
                        norm["user_notes"] = str(result.get("answer_markdown") or "")[:3000]
                        iid = insert_idea(conn, norm, source=norm["analysis_source"], status="next_up", pinned=1)
                        created_row = conn.execute("SELECT * FROM ideas WHERE id = ?", (iid,)).fetchone()
                        created_idea = serialize_idea(created_row, notes_count=0)
                    self._send_json({"idea": created_idea}, 201)
                    return

                if path.startswith("/api/ideas/") and path.endswith("/reanalyze"):
                    parts = path.strip("/").split("/")
                    if len(parts) != 4 or parts[0] != "api" or parts[1] != "ideas" or parts[3] != "reanalyze":
                        self._send_json({"error": "Endpoint not found"}, 404)
                        return
                    iid = _parse_idea_id(parts[2])
                    with get_conn(db_path) as conn:
                        row = conn.execute("SELECT * FROM ideas WHERE id = ?", (iid,)).fetchone()
                        if not row:
                            self._send_json({"error": "Idea not found"}, 404)
                            return
                        existing = serialize_idea(row, notes=get_notes_for_idea(conn, iid))
                        settings = _get_settings(conn, base_dir)

                    req_provider = str(body.get("provider", "auto"))
                    # Run network/LLM analysis OUTSIDE any SQLite transaction
                    try:
                        ideas, used_provider, used_model, ms, notice = _run_analysis(
                            existing["original_text"] or existing["title"],
                            req_provider,
                            base_dir,
                            preferred_provider=settings["preferred_provider"],
                            existing_idea=existing,
                        )
                    except Exception as err:
                        with get_conn(db_path) as conn:
                            _record_audit(conn, "reanalyze_one", req_provider, "", 0, 0, status="error", error_msg=str(err))
                        self._send_json({"error": str(err)}, 400)
                        return

                    upgraded = ideas[0]
                    merged_roadmap = _merge_reanalyzed_roadmap(existing.get("roadmap") or {}, upgraded.get("roadmap") or {})

                    with get_conn(db_path) as conn:
                        conn.execute(
                            """
                            UPDATE ideas
                            SET title = ?, summary = ?, category = ?, item_type = ?,
                                difficulty_score = ?, entry_level = ?, est_time = ?, difficulty_rationale = ?,
                                usefulness_score = ?, industry_relevancy_score = ?, relevancy_verdict = ?, relevancy_rationale = ?,
                                skills_json = ?, roadmap_json = ?, analysis_source = ?, updated_at = datetime('now')
                            WHERE id = ?
                            """,
                            (
                                upgraded["title"],
                                upgraded["summary"],
                                upgraded["category"],
                                upgraded["item_type"],
                                upgraded["difficulty_score"],
                                upgraded["entry_level"],
                                upgraded["est_time"],
                                upgraded["difficulty_rationale"],
                                upgraded["usefulness_score"],
                                upgraded["industry_relevancy_score"],
                                upgraded["relevancy_verdict"],
                                upgraded["relevancy_rationale"],
                                json.dumps(upgraded["skills"], ensure_ascii=False),
                                json.dumps(merged_roadmap, ensure_ascii=False),
                                used_provider,
                                iid,
                            ),
                        )
                        _record_audit(conn, "reanalyze_one", used_provider, used_model, 1, ms, status="ok")
                        updated_row = conn.execute("SELECT * FROM ideas WHERE id = ?", (iid,)).fetchone()
                        n_cnt = len(get_notes_for_idea(conn, iid))
                        updated_serialized = serialize_idea(updated_row, notes_count=n_cnt)

                    self._send_json(
                        {
                            "idea": updated_serialized,
                            "provider_used": used_provider,
                            "notice": notice,
                        }
                    )
                    return

                if path == "/api/ideas/batch-enrich":
                    cfg = load_api_config(base_dir)
                    with get_conn(db_path) as conn:
                        settings = _get_settings(conn, base_dir)
                        total_offline = conn.execute(
                            "SELECT COUNT(*) FROM ideas WHERE analysis_source = 'offline'"
                        ).fetchone()[0]
                        rows = conn.execute(
                            "SELECT * FROM ideas WHERE analysis_source = 'offline' ORDER BY id ASC LIMIT 8"
                        ).fetchall()
                        targets = [serialize_idea(r, notes=get_notes_for_idea(conn, int(r["id"]))) for r in rows]

                    req_provider = str(body.get("provider", settings["preferred_provider"]))
                    if req_provider == "openai" and not cfg["openai_key"]:
                        self._send_json({"error": "Configure your OpenAI key in Settings first."}, 400)
                        return
                    if req_provider == "gemini" and not cfg["gemini_key"]:
                        self._send_json({"error": "Configure your Gemini key in Settings first."}, 400)
                        return
                    if not targets:
                        self._send_json({"enriched": 0, "errors": [], "message": "No offline-estimated ideas left to upgrade."})
                        return

                    enriched_cnt = 0
                    errors: list[str] = []
                    for ex in targets:
                        try:
                            # Network call OUTSIDE SQLite lock
                            res, used_p, used_m, ms, _ = _run_analysis(
                                ex["original_text"] or ex["title"], req_provider, base_dir, existing_idea=ex
                            )
                            up = res[0]
                            merged_rm = _merge_reanalyzed_roadmap(ex.get("roadmap") or {}, up.get("roadmap") or {})
                            with get_conn(db_path) as conn:
                                conn.execute(
                                    """
                                    UPDATE ideas
                                    SET title = ?, summary = ?, category = ?, item_type = ?,
                                        difficulty_score = ?, entry_level = ?, est_time = ?, difficulty_rationale = ?,
                                        usefulness_score = ?, industry_relevancy_score = ?, relevancy_verdict = ?, relevancy_rationale = ?,
                                        skills_json = ?, roadmap_json = ?, analysis_source = ?, updated_at = datetime('now')
                                    WHERE id = ?
                                    """,
                                    (
                                        up["title"], up["summary"], up["category"], up["item_type"],
                                        up["difficulty_score"], up["entry_level"], up["est_time"], up["difficulty_rationale"],
                                        up["usefulness_score"], up["industry_relevancy_score"], up["relevancy_verdict"], up["relevancy_rationale"],
                                        json.dumps(up["skills"], ensure_ascii=False),
                                        json.dumps(merged_rm, ensure_ascii=False),
                                        used_p,
                                        ex["id"],
                                    ),
                                )
                                _record_audit(conn, "batch_enrich", used_p, used_m, 1, ms, status="ok")
                            enriched_cnt += 1
                        except Exception as e:
                            errors.append(f"#{ex['id']} ({ex['title']}): {e}")
                            with get_conn(db_path) as conn:
                                _record_audit(conn, "batch_enrich", req_provider, "", 0, 0, status="error", error_msg=str(e))
                    remaining = max(0, int(total_offline) - enriched_cnt)
                    self._send_json({"enriched": enriched_cnt, "remaining_offline": remaining, "errors": errors})
                    return

                if path == "/api/settings/test-key":
                    cfg = load_api_config(base_dir)
                    provider = str(body.get("provider", "openai")).lower()
                    key = str(body.get("api_key") or "").strip()
                    # Network call OUTSIDE SQLite lock
                    if provider == "openai":
                        key = key or cfg["openai_key"]
                        model = str(body.get("model") or cfg["openai_model"])
                        base_url = str(body.get("base_url") or cfg["openai_base_url"])
                        res = test_provider_connection("openai", key, model, base_url)
                    else:
                        key = key or cfg["gemini_key"]
                        model = str(body.get("model") or cfg["gemini_model"])
                        res = test_provider_connection("gemini", key, model)
                    with get_conn(db_path) as conn:
                        _record_audit(
                            conn,
                            "test_connection",
                            provider,
                            res.get("model", ""),
                            0,
                            res.get("latency_ms", 0),
                            status="ok" if res.get("ok") else "error",
                            error_msg="" if res.get("ok") else res.get("message", ""),
                        )
                    self._send_json(res)
                    return

                self._send_json({"error": "Endpoint not found"}, 404)
            except BadRequestError as exc:
                self._send_json({"error": str(exc)}, 400)
            except Exception as exc:
                traceback.print_exc()
                self._send_json({"error": str(exc)}, 500)

        def do_PUT(self) -> None:
            try:
                path = unquote(urlparse(self.path).path)
                body = self._read_json()

                with get_conn(db_path) as conn:
                    if path == "/api/settings":
                        for k in ("preferred_provider", "theme", "onboarding_dismissed"):
                            if k in body:
                                v = body[k]
                                val = "true" if v is True else ("false" if v is False else str(v))
                                conn.execute(
                                    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                                    (k, val),
                                )
                        env_updates: dict[str, str | None] = {}
                        for env_k in ("OPENAI_API_KEY", "OPENAI_MODEL", "OPENAI_BASE_URL", "GEMINI_API_KEY", "GEMINI_MODEL"):
                            if env_k in body:
                                env_updates[env_k] = body[env_k]
                        if env_updates:
                            save_env_local(base_dir, env_updates)
                        self._send_json(_get_settings(conn, base_dir))
                        return

                    if path.startswith("/api/notes/"):
                        parts = path.strip("/").split("/")
                        if len(parts) != 3 or parts[0] != "api" or parts[1] != "notes":
                            self._send_json({"error": "Endpoint not found"}, 404)
                            return
                        nid = _parse_idea_id(parts[2])
                        content = str(body.get("content", "")).strip()
                        if not content:
                            self._send_json({"error": "Note content cannot be empty."}, 400)
                            return
                        raw_nt = body.get("note_type")
                        note_type = None if raw_nt is None else str(raw_nt).strip().lower()
                        if note_type is not None and note_type not in VALID_NOTE_TYPES:
                            note_type = "note"
                        updated = update_idea_note(conn, nid, content, note_type=note_type)
                        if not updated:
                            self._send_json({"error": "Note not found"}, 404)
                            return
                        notes = get_notes_for_idea(conn, int(updated["idea_id"]))
                        self._send_json({"note": updated, "notes": notes, "notes_count": len(notes)})
                        return

                    if path.startswith("/api/ideas/"):
                        parts = path.strip("/").split("/")
                        if len(parts) != 3 or parts[0] != "api" or parts[1] != "ideas":
                            self._send_json({"error": "Endpoint not found"}, 404)
                            return
                        iid = _parse_idea_id(parts[2])
                        row = conn.execute("SELECT * FROM ideas WHERE id = ?", (iid,)).fetchone()
                        if not row:
                            self._send_json({"error": "Idea not found"}, 404)
                            return

                        existing = serialize_idea(row)
                        roadmap = existing["roadmap"]
                        if "toggle_step_id" in body:
                            target_sid = str(body["toggle_step_id"])
                            new_done = bool(body.get("done", True))
                            for ph in roadmap.get("phases") or []:
                                for st in ph.get("steps") or []:
                                    if st.get("id") == target_sid:
                                        st["done"] = new_done
                        elif "roadmap" in body and isinstance(body["roadmap"], dict):
                            roadmap = body["roadmap"]

                        merged_input = {
                            "title": body.get("title", existing["title"]),
                            "original_text": existing["original_text"],
                            "summary": body.get("summary", existing["summary"]),
                            "category": body.get("category", existing["category"]),
                            "item_type": body.get("item_type", existing["item_type"]),
                            "difficulty_score": body.get("difficulty_score", existing["difficulty_score"]),
                            "entry_level": body.get("entry_level", existing["entry_level"]),
                            "est_time": body.get("est_time", existing["est_time"]),
                            "difficulty_rationale": body.get("difficulty_rationale", existing["difficulty_rationale"]),
                            "usefulness_score": body.get("usefulness_score", existing["usefulness_score"]),
                            "industry_relevancy_score": body.get("industry_relevancy_score", existing["industry_relevancy_score"]),
                            "relevancy_verdict": body.get("relevancy_verdict", existing["relevancy_verdict"]),
                            "relevancy_rationale": body.get("relevancy_rationale", existing["relevancy_rationale"]),
                            "skills": body.get("skills", existing["skills"]),
                            "roadmap": roadmap,
                        }
                        # Keep existing category if an invalid category was supplied
                        if str(merged_input["category"]).strip() not in CATEGORIES:
                            merged_input["category"] = existing["category"]
                        if not str(merged_input["title"] or "").strip():
                            merged_input["title"] = existing["title"]

                        norm = normalize_idea_dict(merged_input, source=existing["analysis_source"])
                        status = str(body.get("status", existing["status"])).strip()
                        if status not in VALID_STATUSES:
                            status = existing["status"]
                        pinned = 1 if body.get("pinned", existing["pinned"]) else 0
                        notes = str(body.get("user_notes", existing["user_notes"] or ""))
                        local_path = str(body.get("local_path", existing.get("local_path") or "")).strip()[:400]

                        conn.execute(
                            """
                            UPDATE ideas
                            SET title = ?, summary = ?, category = ?, item_type = ?,
                                difficulty_score = ?, entry_level = ?, est_time = ?, difficulty_rationale = ?,
                                usefulness_score = ?, industry_relevancy_score = ?, relevancy_verdict = ?, relevancy_rationale = ?,
                                skills_json = ?, roadmap_json = ?, status = ?, pinned = ?, user_notes = ?, local_path = ?,
                                updated_at = datetime('now')
                            WHERE id = ?
                            """,
                            (
                                norm["title"],
                                norm["summary"],
                                norm["category"],
                                norm["item_type"],
                                norm["difficulty_score"],
                                norm["entry_level"],
                                norm["est_time"],
                                norm["difficulty_rationale"],
                                norm["usefulness_score"],
                                norm["industry_relevancy_score"],
                                norm["relevancy_verdict"],
                                norm["relevancy_rationale"],
                                json.dumps(norm["skills"], ensure_ascii=False),
                                json.dumps(norm["roadmap"], ensure_ascii=False),
                                status,
                                pinned,
                                notes,
                                local_path,
                                iid,
                            ),
                        )
                        updated = conn.execute("SELECT * FROM ideas WHERE id = ?", (iid,)).fetchone()
                        n_cnt = len(get_notes_for_idea(conn, iid))
                        self._send_json({"idea": serialize_idea(updated, notes_count=n_cnt)})
                        return

                self._send_json({"error": "Endpoint not found"}, 404)
            except BadRequestError as exc:
                self._send_json({"error": str(exc)}, 400)
            except Exception as exc:
                traceback.print_exc()
                self._send_json({"error": str(exc)}, 500)

        def do_DELETE(self) -> None:
            try:
                path = unquote(urlparse(self.path).path)
                if path.startswith("/api/notes/"):
                    parts = path.strip("/").split("/")
                    if len(parts) != 3 or parts[0] != "api" or parts[1] != "notes":
                        self._send_json({"error": "Endpoint not found"}, 404)
                        return
                    nid = _parse_idea_id(parts[2])
                    with get_conn(db_path) as conn:
                        deleted = delete_idea_note(conn, nid)
                    self._send_json({"deleted": bool(deleted)})
                    return
                if path.startswith("/api/workbench/runs/"):
                    parts = path.strip("/").split("/")
                    if len(parts) != 4 or parts[0] != "api" or parts[1] != "workbench" or parts[2] != "runs":
                        self._send_json({"error": "Endpoint not found"}, 404)
                        return
                    rid = _parse_idea_id(parts[3])
                    with get_conn(db_path) as conn:
                        deleted = delete_workbench_run(conn, rid)
                    self._send_json({"deleted": bool(deleted)})
                    return
                if path.startswith("/api/ideas/"):
                    parts = path.strip("/").split("/")
                    if len(parts) != 3 or parts[0] != "api" or parts[1] != "ideas":
                        self._send_json({"error": "Endpoint not found"}, 404)
                        return
                    iid = _parse_idea_id(parts[2])
                    with get_conn(db_path) as conn:
                        cur = conn.execute("DELETE FROM ideas WHERE id = ?", (iid,))
                        deleted = bool(cur.rowcount and cur.rowcount > 0)
                    self._send_json({"deleted": deleted}, 200 if deleted else 404)
                    return
                self._send_json({"error": "Endpoint not found"}, 404)
            except BadRequestError as exc:
                self._send_json({"error": str(exc)}, 400)
            except Exception as exc:
                traceback.print_exc()
                self._send_json({"error": str(exc)}, 500)

    return Handler


def run_server(port: int = 8762, db_path: Path = DEFAULT_DB_PATH) -> None:
    init_db(db_path)
    server = ThreadingHTTPServer(("127.0.0.1", port), make_handler(db_path, BASE_DIR))
    print(f"Idea Atlas & Roadmap Forge running at http://127.0.0.1:{port} (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
    finally:
        server.server_close()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8762
    run_server(port)
