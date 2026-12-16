import json
import os
import re
import shutil
import sqlite3
import threading
from datetime import datetime, timezone

_LOCK = threading.RLock()

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO_DATA_DIR = os.path.join(BASE_DIR, "data")
REPO_DB_PATH = os.path.join(REPO_DATA_DIR, "one_to_one_tickets.db")
REPO_STATE_PATH = os.path.join(REPO_DATA_DIR, "portal_state.json")
ROOT_STATE_PATH = os.path.join(BASE_DIR, "portal_state.json")


def _get_writable_paths():
    try:
        os.makedirs(REPO_DATA_DIR, exist_ok=True)
        probe = os.path.join(REPO_DATA_DIR, ".write_probe")
        with open(probe, "w", encoding="utf-8") as f:
            f.write("ok")
        os.remove(probe)
        return REPO_DB_PATH, REPO_STATE_PATH
    except Exception:
        tmp_dir = "/tmp/vcs_tickets_data"
        os.makedirs(tmp_dir, exist_ok=True)
        tmp_db = os.path.join(tmp_dir, "one_to_one_tickets.db")
        tmp_state = os.path.join(tmp_dir, "portal_state.json")
        if os.path.isfile(REPO_DB_PATH) and not os.path.isfile(tmp_db):
            shutil.copy2(REPO_DB_PATH, tmp_db)
        if os.path.isfile(REPO_STATE_PATH) and not os.path.isfile(tmp_state):
            shutil.copy2(REPO_STATE_PATH, tmp_state)
        return tmp_db, tmp_state


def normalize_mobile(raw_mobile):
    digits = re.sub(r"\D", "", str(raw_mobile or ""))
    if len(digits) > 10 and digits.startswith("91"):
        digits = digits[-10:]
    elif len(digits) > 10 and digits.startswith("0"):
        digits = digits[-10:]
    return digits


def is_valid_mobile(mobile):
    m = normalize_mobile(mobile)
    return bool(re.match(r"^[6-9]\d{9}$", m))


def _now_iso():
    return datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S")


def _connect():
    db_path, _ = _get_writable_paths()
    conn = sqlite3.connect(db_path, timeout=15, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
    except Exception:
        pass
    return conn


def init_tickets_db():
    with _LOCK:
        conn = _connect()
        try:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS vcs_tickets (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ticket_code TEXT UNIQUE NOT NULL,
                    mobile TEXT NOT NULL,
                    name TEXT NOT NULL,
                    college TEXT DEFAULT '',
                    course TEXT DEFAULT '',
                    branch TEXT DEFAULT 'Jayanagar (Near Metro Station)',
                    visit_date TEXT DEFAULT '',
                    visit_slot TEXT DEFAULT '',
                    notes TEXT DEFAULT '',
                    admin_reply TEXT DEFAULT '',
                    status TEXT DEFAULT 'Pending',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_vcs_tickets_mobile ON vcs_tickets(mobile)")
            conn.commit()
            _absorb_json_tickets(conn)
        finally:
            conn.close()


def _absorb_json_tickets(conn):
    """Pull any tickets written by native shars routes into SQLite so both stay 100% synced."""
    _, state_path = _get_writable_paths()
    for p in (state_path, REPO_STATE_PATH, ROOT_STATE_PATH):
        if not os.path.isfile(p):
            continue
        try:
            with open(p, "r", encoding="utf-8") as f:
                st = json.load(f)
            if not isinstance(st, dict):
                continue
            raw_list = []
            for key in ("one_to_one_tickets", "tickets", "bookings", "appointments"):
                if isinstance(st.get(key), list):
                    raw_list.extend(st[key])
            for idx, item in enumerate(raw_list, start=1):
                if not isinstance(item, dict):
                    continue
                mob = normalize_mobile(item.get("mobile") or item.get("phone") or item.get("student_phone") or item.get("contact") or "")
                if not mob:
                    continue
                code = str(item.get("ticket_code") or item.get("ticket_id") or item.get("code") or f"TKT-2026-{1000 + idx}")
                now = _now_iso()
                conn.execute("""
                    INSERT OR IGNORE INTO vcs_tickets
                    (ticket_code, mobile, name, college, course, branch, visit_date, visit_slot, notes, admin_reply, status, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (
                    code,
                    mob,
                    str(item.get("name") or item.get("student_name") or "Student"),
                    str(item.get("college") or item.get("preferred_college") or ""),
                    str(item.get("course") or item.get("preferred_course") or ""),
                    str(item.get("branch") or item.get("office") or "Jayanagar (Near Metro Station)"),
                    str(item.get("visit_date") or item.get("date") or item.get("preferred_date") or ""),
                    str(item.get("visit_slot") or item.get("slot") or item.get("time_slot") or ""),
                    str(item.get("notes") or item.get("query") or item.get("message") or ""),
                    str(item.get("admin_reply") or item.get("reply") or item.get("admin_note") or ""),
                    str(item.get("status") or "Pending"),
                    str(item.get("created_at") or now),
                    str(item.get("updated_at") or now),
                ))
            conn.commit()
        except Exception:
            pass


def _mirror_to_json(all_tickets):
    """Mirror live SQLite rows back into portal_state.json for native shars routes/templates."""
    _, state_path = _get_writable_paths()
    enriched = []
    for t in all_tickets:
        row = dict(t)
        row["ticket_id"] = row.get("ticket_code")
        row["phone"] = row.get("mobile")
        row["student_name"] = row.get("name")
        enriched.append(row)

    for path in {state_path, REPO_STATE_PATH}:
        try:
            data = {}
            if os.path.isfile(path):
                with open(path, "r", encoding="utf-8") as f:
                    data = json.load(f)
            if isinstance(data, dict):
                data["one_to_one_tickets"] = enriched
                data["tickets"] = enriched
                os.makedirs(os.path.dirname(path), exist_ok=True)
                with open(path, "w", encoding="utf-8") as f:
                    json.dump(data, f, indent=2, ensure_ascii=False)
        except Exception:
            pass


def list_tickets(mobile=None):
    init_tickets_db()
    with _LOCK:
        conn = _connect()
        try:
            _absorb_json_tickets(conn)
            if mobile:
                norm = normalize_mobile(mobile)
                rows = conn.execute(
                    "SELECT * FROM vcs_tickets WHERE mobile = ? ORDER BY id DESC",
                    (norm,)
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM vcs_tickets ORDER BY id DESC"
                ).fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()


def create_ticket(payload):
    init_tickets_db()
    mobile = normalize_mobile(payload.get("mobile") or payload.get("phone") or payload.get("student_phone"))
    if not is_valid_mobile(mobile):
        raise ValueError("Please enter a valid 10-digit Indian mobile number (starting with 6-9).")

    name = str(payload.get("name") or payload.get("student_name") or "").strip() or "Student"
    college = str(payload.get("college") or payload.get("preferred_college") or "").strip()
    course = str(payload.get("course") or payload.get("preferred_course") or "").strip()
    branch = str(payload.get("branch") or payload.get("office") or "Jayanagar (Near Metro Station)").strip()
    visit_date = str(payload.get("visit_date") or payload.get("date") or payload.get("preferred_date") or "").strip()
    visit_slot = str(payload.get("visit_slot") or payload.get("slot") or payload.get("time_slot") or "").strip()
    notes = str(payload.get("notes") or payload.get("query") or payload.get("message") or "").strip()
    now = _now_iso()

    with _LOCK:
        conn = _connect()
        try:
            cur = conn.execute("SELECT COALESCE(MAX(id), 1000) AS max_id FROM vcs_tickets")
            next_num = int(cur.fetchone()["max_id"]) + 1
            ticket_code = f"TKT-2026-{next_num}"

            conn.execute("""
                INSERT INTO vcs_tickets
                (ticket_code, mobile, name, college, course, branch, visit_date, visit_slot, notes, admin_reply, status, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'Pending', ?, ?)
            """, (ticket_code, mobile, name, college, course, branch, visit_date, visit_slot, notes, now, now))
            conn.commit()

            created = dict(conn.execute("SELECT * FROM vcs_tickets WHERE ticket_code = ?", (ticket_code,)).fetchone())
            all_rows = [dict(r) for r in conn.execute("SELECT * FROM vcs_tickets ORDER BY id DESC").fetchall()]
            _mirror_to_json(all_rows)
            return created
        finally:
            conn.close()


def update_ticket(ticket_id, payload):
    init_tickets_db()
    allowed_fields = ("name", "college", "course", "branch", "visit_date", "visit_slot", "notes", "admin_reply", "status")
    updates = []
    values = []

    for field in allowed_fields:
        if field in payload and payload[field] is not None:
            updates.append(f"{field} = ?")
            values.append(str(payload[field]).strip())

    if not updates:
        raise ValueError("No valid fields provided for update.")

    updates.append("updated_at = ?")
    values.append(_now_iso())

    with _LOCK:
        conn = _connect()
        try:
            id_str = str(ticket_id).strip()
            if id_str.isdigit():
                where_clause = "id = ?"
                values.append(int(id_str))
            else:
                where_clause = "ticket_code = ?"
                values.append(id_str)

            cur = conn.execute(f"UPDATE vcs_tickets SET {', '.join(updates)} WHERE {where_clause}", values)
            conn.commit()
            if cur.rowcount == 0:
                raise LookupError(f"Ticket '{ticket_id}' not found.")

            row = conn.execute(f"SELECT * FROM vcs_tickets WHERE {where_clause}", (values[-1],)).fetchone()
            updated = dict(row)
            all_rows = [dict(r) for r in conn.execute("SELECT * FROM vcs_tickets ORDER BY id DESC").fetchall()]
            _mirror_to_json(all_rows)
            return updated
        finally:
            conn.close()


def delete_ticket(ticket_id):
    init_tickets_db()
    with _LOCK:
        conn = _connect()
        try:
            id_str = str(ticket_id).strip()
            if id_str.isdigit():
                cur = conn.execute("DELETE FROM vcs_tickets WHERE id = ?", (int(id_str),))
            else:
                cur = conn.execute("DELETE FROM vcs_tickets WHERE ticket_code = ?", (id_str,))
            conn.commit()
            all_rows = [dict(r) for r in conn.execute("SELECT * FROM vcs_tickets ORDER BY id DESC").fetchall()]
            _mirror_to_json(all_rows)
            return cur.rowcount > 0
        finally:
            conn.close()
