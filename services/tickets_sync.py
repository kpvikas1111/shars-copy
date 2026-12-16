import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import sqlite3
import threading
import time
from datetime import datetime, timezone

_LOCK = threading.RLock()
_RATE_BUCKETS = {}
_LAST_JSON_MTIME = 0.0

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO_DATA_DIR = os.path.join(BASE_DIR, "data")
REPO_DB_PATH = os.path.join(REPO_DATA_DIR, "one_to_one_tickets.db")
REPO_STATE_PATH = os.path.join(REPO_DATA_DIR, "portal_state.json")
ROOT_STATE_PATH = os.path.join(BASE_DIR, "portal_state.json")
SECRET_KEY_PATH = os.path.join(REPO_DATA_DIR, ".ticket_hmac_secret")

ALLOWED_STATUSES = ("Pending", "Confirmed", "Rescheduled", "Completed", "Cancelled")


def _get_writable_paths():
    try:
        os.makedirs(REPO_DATA_DIR, exist_ok=True)
        probe = os.path.join(REPO_DATA_DIR, ".write_probe")
        with open(probe, "w", encoding="utf-8") as f:
            f.write("ok")
        os.remove(probe)
        return REPO_DB_PATH, REPO_STATE_PATH, SECRET_KEY_PATH
    except Exception:
        tmp_dir = "/tmp/vcs_tickets_secure"
        os.makedirs(tmp_dir, exist_ok=True)
        tmp_db = os.path.join(tmp_dir, "one_to_one_tickets.db")
        tmp_state = os.path.join(tmp_dir, "portal_state.json")
        tmp_secret = os.path.join(tmp_dir, ".ticket_hmac_secret")
        if os.path.isfile(REPO_DB_PATH) and not os.path.isfile(tmp_db):
            shutil.copy2(REPO_DB_PATH, tmp_db)
        if os.path.isfile(REPO_STATE_PATH) and not os.path.isfile(tmp_state):
            shutil.copy2(REPO_STATE_PATH, tmp_state)
        if os.path.isfile(SECRET_KEY_PATH) and not os.path.isfile(tmp_secret):
            shutil.copy2(SECRET_KEY_PATH, tmp_secret)
        return tmp_db, tmp_state, tmp_secret


def get_signing_secret():
    env_secret = os.environ.get("VCS_TICKET_SECRET", "").strip()
    if len(env_secret) >= 32:
        return env_secret.encode("utf-8")
    _, _, secret_path = _get_writable_paths()
    with _LOCK:
        if os.path.isfile(secret_path):
            try:
                with open(secret_path, "r", encoding="utf-8") as f:
                    val = f.read().strip()
                if len(val) >= 32:
                    return val.encode("utf-8")
            except Exception:
                pass
        new_secret = secrets.token_hex(32)
        try:
            with open(secret_path, "w", encoding="utf-8") as f:
                f.write(new_secret)
        except Exception:
            pass
        return new_secret.encode("utf-8")


# --- Cryptographic Session Tokens & Ticket Integrity ---

def sign_token(payload_dict, ttl_seconds=86400 * 7):
    data = dict(payload_dict)
    data["exp"] = int(time.time()) + int(ttl_seconds)
    data["nonce"] = secrets.token_hex(8)
    raw = json.dumps(data, separators=(",", ":"), sort_keys=True).encode("utf-8")
    b64 = raw.hex()
    sig = hmac.new(get_signing_secret(), b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def verify_token(token_str, expected_role=None):
    if not token_str or "." not in str(token_str):
        return None
    try:
        b64, sig = str(token_str).split(".", 1)
        expected_sig = hmac.new(get_signing_secret(), b64.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected_sig):
            return None
        data = json.loads(bytes.fromhex(b64).decode("utf-8"))
        if int(data.get("exp", 0)) < int(time.time()):
            return None
        if expected_role and data.get("role") != expected_role:
            return None
        return data
    except Exception:
        return None


def compute_ticket_integrity(ticket_row):
    canonical = "|".join([
        str(ticket_row.get("ticket_code", "")),
        str(ticket_row.get("mobile", "")),
        str(ticket_row.get("name", "")),
        str(ticket_row.get("branch", "")),
        str(ticket_row.get("visit_date", "")),
        str(ticket_row.get("visit_slot", "")),
        str(ticket_row.get("status", "")),
        str(ticket_row.get("admin_reply", "")),
    ]).encode("utf-8")
    return hmac.new(get_signing_secret(), canonical, hashlib.sha256).hexdigest()[:24]


# --- Rate Limiting & Input Sanitization ---

def check_rate_limit(bucket_key, max_hits=15, window_seconds=60):
    now = time.time()
    with _LOCK:
        hits = [t for t in _RATE_BUCKETS.get(bucket_key, []) if (now - t) < window_seconds]
        if len(hits) >= max_hits:
            _RATE_BUCKETS[bucket_key] = hits
            return False
        hits.append(now)
        _RATE_BUCKETS[bucket_key] = hits
        return True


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


def sanitize_text(value, max_len=200):
    if value is None:
        return ""
    s = str(value)
    # Strip HTML tags and null/control characters to prevent Stored XSS
    s = re.sub(r"<[^>]*>", "", s)
    s = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s[:max_len]


def _now_iso():
    return datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S")


def _connect():
    db_path, _, _ = _get_writable_paths()
    conn = sqlite3.connect(db_path, timeout=15, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA busy_timeout=15000;")
    except Exception:
        pass
    return conn


def _bump_rev(conn):
    conn.execute("INSERT OR IGNORE INTO vcs_sync_meta (k, v) VALUES ('rev', 1)")
    conn.execute("UPDATE vcs_sync_meta SET v = v + 1 WHERE k = 'rev'")


def get_sync_rev():
    init_tickets_db()
    with _LOCK:
        conn = _connect()
        try:
            _absorb_json_tickets(conn)
            row = conn.execute("SELECT v FROM vcs_sync_meta WHERE k = 'rev'").fetchone()
            return int(row["v"]) if row else 1
        finally:
            conn.close()


def init_tickets_db():
    with _LOCK:
        conn = _connect()
        try:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS vcs_sync_meta (
                    k TEXT PRIMARY KEY,
                    v INTEGER NOT NULL DEFAULT 1
                )
            """)
            conn.execute("INSERT OR IGNORE INTO vcs_sync_meta (k, v) VALUES ('rev', 1)")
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
                    integrity_hash TEXT DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
            """)
            # Schema migration if integrity_hash column wasn't present on older DBs
            cols = [c[1] for c in conn.execute("PRAGMA table_info(vcs_tickets)").fetchall()]
            if "integrity_hash" not in cols:
                conn.execute("ALTER TABLE vcs_tickets ADD COLUMN integrity_hash TEXT DEFAULT ''")

            conn.execute("CREATE INDEX IF NOT EXISTS idx_vcs_tickets_mobile ON vcs_tickets(mobile)")
            conn.commit()
            _absorb_json_tickets(conn)
        finally:
            conn.close()


def _absorb_json_tickets(conn):
    """Sync any tickets created via native shars routes into SQLite (O(1) mtime-guarded)."""
    global _LAST_JSON_MTIME
    _, state_path, _ = _get_writable_paths()
    candidate_paths = [p for p in (state_path, REPO_STATE_PATH, ROOT_STATE_PATH) if os.path.isfile(p)]
    if not candidate_paths:
        return

    newest_mtime = max(os.path.getmtime(p) for p in candidate_paths)
    if newest_mtime <= _LAST_JSON_MTIME:
        return

    inserted_any = False
    for p in candidate_paths:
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
                mob = normalize_mobile(item.get("mobile") or item.get("phone") or item.get("student_phone") or "")
                if not is_valid_mobile(mob):
                    continue
                code = sanitize_text(item.get("ticket_code") or item.get("ticket_id") or item.get("code") or f"TKT-2026-{1000 + idx}", 40)
                now = _now_iso()
                row_data = {
                    "ticket_code": code,
                    "mobile": mob,
                    "name": sanitize_text(item.get("name") or item.get("student_name") or "Student", 80) or "Student",
                    "college": sanitize_text(item.get("college") or item.get("preferred_college") or "", 120),
                    "course": sanitize_text(item.get("course") or item.get("preferred_course") or "", 80),
                    "branch": sanitize_text(item.get("branch") or item.get("office") or "Jayanagar (Near Metro Station)", 80),
                    "visit_date": sanitize_text(item.get("visit_date") or item.get("date") or "", 30),
                    "visit_slot": sanitize_text(item.get("visit_slot") or item.get("slot") or "", 40),
                    "notes": sanitize_text(item.get("notes") or item.get("query") or item.get("message") or "", 600),
                    "admin_reply": sanitize_text(item.get("admin_reply") or item.get("reply") or "", 600),
                    "status": sanitize_text(item.get("status") or "Pending", 24),
                }
                if row_data["status"] not in ALLOWED_STATUSES:
                    row_data["status"] = "Pending"
                ihash = compute_ticket_integrity(row_data)
                cur = conn.execute("""
                    INSERT OR IGNORE INTO vcs_tickets
                    (ticket_code, mobile, name, college, course, branch, visit_date, visit_slot, notes, admin_reply, status, integrity_hash, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (
                    row_data["ticket_code"], row_data["mobile"], row_data["name"],
                    row_data["college"], row_data["course"], row_data["branch"],
                    row_data["visit_date"], row_data["visit_slot"], row_data["notes"],
                    row_data["admin_reply"], row_data["status"], ihash,
                    sanitize_text(item.get("created_at") or now, 32),
                    sanitize_text(item.get("updated_at") or now, 32),
                ))
                if cur.rowcount > 0:
                    inserted_any = True
        except Exception:
            pass

    if inserted_any:
        _bump_rev(conn)
    conn.commit()
    _LAST_JSON_MTIME = max(os.path.getmtime(p) for p in candidate_paths)


def _mirror_to_json(all_tickets):
    global _LAST_JSON_MTIME
    _, state_path, _ = _get_writable_paths()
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
                _LAST_JSON_MTIME = max(_LAST_JSON_MTIME, os.path.getmtime(path))
        except Exception:
            pass


def _attach_verification(row_dict):
    d = dict(row_dict)
    expected = compute_ticket_integrity(d)
    stored = d.get("integrity_hash") or ""
    d["verified"] = bool(stored and hmac.compare_digest(stored, expected))
    return d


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
            rev_row = conn.execute("SELECT v FROM vcs_sync_meta WHERE k = 'rev'").fetchone()
            rev = int(rev_row["v"]) if rev_row else 1
            return [_attach_verification(r) for r in rows], rev
        finally:
            conn.close()


def create_ticket(payload):
    init_tickets_db()
    mobile = normalize_mobile(payload.get("mobile") or payload.get("phone") or payload.get("student_phone"))
    if not is_valid_mobile(mobile):
        raise ValueError("Please enter a valid 10-digit Indian mobile number (starting with 6-9).")

    name = sanitize_text(payload.get("name") or payload.get("student_name") or "Student", 80) or "Student"
    college = sanitize_text(payload.get("college") or payload.get("preferred_college") or "", 120)
    course = sanitize_text(payload.get("course") or payload.get("preferred_course") or "", 80)
    branch = sanitize_text(payload.get("branch") or payload.get("office") or "Jayanagar (Near Metro Station)", 80)
    visit_date = sanitize_text(payload.get("visit_date") or payload.get("date") or payload.get("preferred_date") or "", 30)
    visit_slot = sanitize_text(payload.get("visit_slot") or payload.get("slot") or payload.get("time_slot") or "", 40)
    notes = sanitize_text(payload.get("notes") or payload.get("query") or payload.get("message") or "", 600)
    now = _now_iso()

    with _LOCK:
        conn = _connect()
        try:
            cur = conn.execute("SELECT COALESCE(MAX(id), 1000) AS max_id FROM vcs_tickets")
            next_num = int(cur.fetchone()["max_id"]) + 1
            ticket_code = f"TKT-2026-{next_num}"

            row_payload = {
                "ticket_code": ticket_code,
                "mobile": mobile,
                "name": name,
                "branch": branch,
                "visit_date": visit_date,
                "visit_slot": visit_slot,
                "status": "Pending",
                "admin_reply": "",
            }
            ihash = compute_ticket_integrity(row_payload)

            conn.execute("""
                INSERT INTO vcs_tickets
                (ticket_code, mobile, name, college, course, branch, visit_date, visit_slot, notes, admin_reply, status, integrity_hash, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'Pending', ?, ?, ?)
            """, (ticket_code, mobile, name, college, course, branch, visit_date, visit_slot, notes, ihash, now, now))
            _bump_rev(conn)
            conn.commit()

            created = _attach_verification(conn.execute("SELECT * FROM vcs_tickets WHERE ticket_code = ?", (ticket_code,)).fetchone())
            all_rows = [_attach_verification(r) for r in conn.execute("SELECT * FROM vcs_tickets ORDER BY id DESC").fetchall()]
            _mirror_to_json(all_rows)
            rev = int(conn.execute("SELECT v FROM vcs_sync_meta WHERE k = 'rev'").fetchone()["v"])
            return created, rev
        finally:
            conn.close()


def cancel_user_ticket(ticket_id, owner_mobile):
    init_tickets_db()
    norm_mob = normalize_mobile(owner_mobile)
    if not is_valid_mobile(norm_mob):
        raise PermissionError("Unauthorized mobile session.")

    with _LOCK:
        conn = _connect()
        try:
            id_str = sanitize_text(ticket_id, 40)
            where_col = "id = ?" if id_str.isdigit() else "ticket_code = ?"
            where_val = int(id_str) if id_str.isdigit() else id_str

            row = conn.execute(f"SELECT * FROM vcs_tickets WHERE {where_col}", (where_val,)).fetchone()
            if not row:
                raise LookupError("Ticket not found.")
            if normalize_mobile(row["mobile"]) != norm_mob:
                raise PermissionError("You can only cancel tickets belonging to your verified mobile number.")
            if row["status"] in ("Completed", "Cancelled"):
                raise ValueError(f"Ticket is already {row['status']}.")

            updated_dict = dict(row)
            updated_dict["status"] = "Cancelled"
            ihash = compute_ticket_integrity(updated_dict)

            conn.execute(
                f"UPDATE vcs_tickets SET status = 'Cancelled', integrity_hash = ?, updated_at = ? WHERE {where_col}",
                (ihash, _now_iso(), where_val)
            )
            _bump_rev(conn)
            conn.commit()

            final_row = _attach_verification(conn.execute(f"SELECT * FROM vcs_tickets WHERE {where_col}", (where_val,)).fetchone())
            all_rows = [_attach_verification(r) for r in conn.execute("SELECT * FROM vcs_tickets ORDER BY id DESC").fetchall()]
            _mirror_to_json(all_rows)
            rev = int(conn.execute("SELECT v FROM vcs_sync_meta WHERE k = 'rev'").fetchone()["v"])
            return final_row, rev
        finally:
            conn.close()


def update_ticket_admin(ticket_id, payload):
    init_tickets_db()
    field_limits = {
        "name": 80,
        "college": 120,
        "course": 80,
        "branch": 80,
        "visit_date": 30,
        "visit_slot": 40,
        "notes": 600,
        "admin_reply": 600,
        "status": 24,
    }

    with _LOCK:
        conn = _connect()
        try:
            id_str = sanitize_text(ticket_id, 40)
            where_col = "id = ?" if id_str.isdigit() else "ticket_code = ?"
            where_val = int(id_str) if id_str.isdigit() else id_str

            existing = conn.execute(f"SELECT * FROM vcs_tickets WHERE {where_col}", (where_val,)).fetchone()
            if not existing:
                raise LookupError(f"Ticket '{ticket_id}' not found.")

            merged = dict(existing)
            updates = []
            values = []

            for field, max_len in field_limits.items():
                if field in payload and payload[field] is not None:
                    clean_val = sanitize_text(payload[field], max_len)
                    if field == "status" and clean_val not in ALLOWED_STATUSES:
                        raise ValueError(f"Invalid status '{clean_val}'.")
                    merged[field] = clean_val
                    updates.append(f"{field} = ?")
                    values.append(clean_val)

            if not updates:
                raise ValueError("No valid fields provided for update.")

            ihash = compute_ticket_integrity(merged)
            updates.append("integrity_hash = ?")
            values.append(ihash)
            updates.append("updated_at = ?")
            values.append(_now_iso())
            values.append(where_val)

            conn.execute(f"UPDATE vcs_tickets SET {', '.join(updates)} WHERE {where_col}", values)
            _bump_rev(conn)
            conn.commit()

            updated = _attach_verification(conn.execute(f"SELECT * FROM vcs_tickets WHERE {where_col}", (where_val,)).fetchone())
            all_rows = [_attach_verification(r) for r in conn.execute("SELECT * FROM vcs_tickets ORDER BY id DESC").fetchall()]
            _mirror_to_json(all_rows)
            rev = int(conn.execute("SELECT v FROM vcs_sync_meta WHERE k = 'rev'").fetchone()["v"])
            return updated, rev
        finally:
            conn.close()


def delete_ticket_admin(ticket_id):
    init_tickets_db()
    with _LOCK:
        conn = _connect()
        try:
            id_str = sanitize_text(ticket_id, 40)
            if id_str.isdigit():
                cur = conn.execute("DELETE FROM vcs_tickets WHERE id = ?", (int(id_str),))
            else:
                cur = conn.execute("DELETE FROM vcs_tickets WHERE ticket_code = ?", (id_str,))
            if cur.rowcount > 0:
                _bump_rev(conn)
            conn.commit()
            all_rows = [_attach_verification(r) for r in conn.execute("SELECT * FROM vcs_tickets ORDER BY id DESC").fetchall()]
            _mirror_to_json(all_rows)
            rev = int(conn.execute("SELECT v FROM vcs_sync_meta WHERE k = 'rev'").fetchone()["v"])
            return cur.rowcount > 0, rev
        finally:
            conn.close()
