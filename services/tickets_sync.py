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
_LAST_SCAN_SIG = ""

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO_DATA_DIR = os.path.join(BASE_DIR, "data")
REPO_DB_PATH = os.path.join(REPO_DATA_DIR, "one_to_one_tickets.db")
REPO_STATE_PATH = os.path.join(REPO_DATA_DIR, "portal_state.json")
REPO_CATALOG_PATH = os.path.join(REPO_DATA_DIR, "catalog.json")
ROOT_STATE_PATH = os.path.join(BASE_DIR, "portal_state.json")
VAULT_SEED_PATH = os.path.join(BASE_DIR, "vault_seed.json")
SECRET_KEY_PATH = os.path.join(REPO_DATA_DIR, ".ticket_hmac_secret")

ALLOWED_STATUSES = ("Pending", "Confirmed", "Rescheduled", "Completed", "Cancelled")
PHONE_KEYS = ("mobile", "phone", "phone_number", "mobile_number", "whatsapp", "student_phone", "student_mobile", "contact", "contact_number")
CODE_KEYS = ("ticket_code", "ticket_id", "id", "code", "reference_id", "booking_id")


def _get_writable_paths():
    try:
        os.makedirs(REPO_DATA_DIR, exist_ok=True)
        probe = os.path.join(REPO_DATA_DIR, ".write_probe")
        with open(probe, "w", encoding="utf-8") as f:
            f.write("ok")
        os.remove(probe)
        return REPO_DB_PATH, REPO_STATE_PATH, REPO_CATALOG_PATH, SECRET_KEY_PATH
    except Exception:
        tmp_dir = "/tmp/vcs_tickets_secure"
        os.makedirs(tmp_dir, exist_ok=True)
        tmp_db = os.path.join(tmp_dir, "one_to_one_tickets.db")
        tmp_state = os.path.join(tmp_dir, "portal_state.json")
        tmp_cat = os.path.join(tmp_dir, "catalog.json")
        tmp_secret = os.path.join(tmp_dir, ".ticket_hmac_secret")
        for src, dst in (
            (REPO_DB_PATH, tmp_db),
            (REPO_STATE_PATH, tmp_state),
            (REPO_CATALOG_PATH, tmp_cat),
            (SECRET_KEY_PATH, tmp_secret),
        ):
            if os.path.isfile(src) and not os.path.isfile(dst):
                shutil.copy2(src, dst)
        return tmp_db, tmp_state, tmp_cat, tmp_secret


def get_signing_secret():
    env_secret = os.environ.get("VCS_TICKET_SECRET", "").strip()
    if len(env_secret) >= 32:
        return env_secret.encode("utf-8")
    _, _, _, secret_path = _get_writable_paths()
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


def compute_ticket_integrity(ticket_row, msg_count=0):
    canonical = "|".join([
        str(ticket_row.get("ticket_code", "")),
        str(ticket_row.get("mobile", "")),
        str(ticket_row.get("name", "")),
        str(ticket_row.get("branch", "")),
        str(ticket_row.get("counselor", "")),
        str(ticket_row.get("visit_date", "")),
        str(ticket_row.get("visit_slot", "")),
        str(ticket_row.get("status", "")),
        str(ticket_row.get("admin_reply", "")),
        str(int(msg_count or 0)),
    ]).encode("utf-8")
    return hmac.new(get_signing_secret(), canonical, hashlib.sha256).hexdigest()[:24]


def check_rate_limit(bucket_key, max_hits=60, window_seconds=60):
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


def sanitize_text(value, max_len=600):
    if value is None:
        return ""
    s = str(value)
    s = re.sub(r"<[^>]*>", "", s)
    s = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s[:max_len]


def _now_iso():
    return datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S")


def _connect():
    db_path, _, _, _ = _get_writable_paths()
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
            _harvest_all_sources(conn)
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
                    counselor TEXT DEFAULT 'Vikas Vasista (Founder)',
                    visit_date TEXT DEFAULT '',
                    visit_slot TEXT DEFAULT '',
                    notes TEXT DEFAULT '',
                    admin_reply TEXT DEFAULT '',
                    status TEXT DEFAULT 'Pending',
                    last_sender TEXT DEFAULT 'client',
                    integrity_hash TEXT DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
            """)
            cols = [c[1] for c in conn.execute("PRAGMA table_info(vcs_tickets)").fetchall()]
            if "integrity_hash" not in cols:
                conn.execute("ALTER TABLE vcs_tickets ADD COLUMN integrity_hash TEXT DEFAULT ''")
            if "last_sender" not in cols:
                conn.execute("ALTER TABLE vcs_tickets ADD COLUMN last_sender TEXT DEFAULT 'client'")
            if "counselor" not in cols:
                conn.execute("ALTER TABLE vcs_tickets ADD COLUMN counselor TEXT DEFAULT 'Vikas Vasista (Founder)'")

            conn.execute("""
                CREATE TABLE IF NOT EXISTS vcs_ticket_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ticket_code TEXT NOT NULL,
                    sender_role TEXT NOT NULL,
                    sender_name TEXT NOT NULL,
                    message TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_vcs_tickets_mobile ON vcs_tickets(mobile)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_vcs_msg_code ON vcs_ticket_messages(ticket_code)")

            _backfill_legacy_threads(conn)
            conn.commit()
            _harvest_all_sources(conn)
        finally:
            conn.close()


def _backfill_legacy_threads(conn):
    tickets = conn.execute("SELECT * FROM vcs_tickets").fetchall()
    for t in tickets:
        code = t["ticket_code"]
        cnt = conn.execute("SELECT COUNT(*) AS c FROM vcs_ticket_messages WHERE ticket_code = ?", (code,)).fetchone()["c"]
        if cnt == 0:
            if (t["notes"] or "").strip():
                conn.execute(
                    "INSERT INTO vcs_ticket_messages (ticket_code, sender_role, sender_name, message, created_at) VALUES (?, 'client', ?, ?, ?)",
                    (code, t["name"] or "Student", t["notes"].strip(), t["created_at"])
                )
            if (t["admin_reply"] or "").strip():
                conn.execute(
                    "INSERT INTO vcs_ticket_messages (ticket_code, sender_role, sender_name, message, created_at) VALUES (?, 'admin', 'Counsellor Desk', ?, ?)",
                    (code, t["admin_reply"].strip(), t["updated_at"] or t["created_at"])
                )
                conn.execute("UPDATE vcs_tickets SET last_sender = 'admin' WHERE ticket_code = ?", (code,))


def _extract_ticket_dicts_recursive(node, found):
    if isinstance(node, list):
        for item in node:
            _extract_ticket_dicts_recursive(item, found)
    elif isinstance(node, dict):
        has_phone = any(k in node and normalize_mobile(node.get(k)) for k in PHONE_KEYS)
        looks_like_ticket = has_phone and (
            any(k in node for k in CODE_KEYS) or
            any(k in node for k in ("visit_date", "visit_slot", "slot", "date", "status", "student_name", "name", "branch", "office", "notes", "query"))
        )
        if looks_like_ticket:
            found.append(node)
        for v in node.values():
            if isinstance(v, (dict, list)):
                _extract_ticket_dicts_recursive(v, found)


def _normalize_status_val(raw_st):
    s = sanitize_text(raw_st or "Pending", 30).lower()
    if s in ("confirmed", "approved", "accepted", "scheduled"):
        return "Confirmed"
    if s in ("rescheduled", "shifted", "moved"):
        return "Rescheduled"
    if s in ("completed", "closed", "done", "visited", "resolved"):
        return "Completed"
    if s in ("cancelled", "canceled", "rejected"):
        return "Cancelled"
    return "Pending"


def _upsert_external_record(conn, d, fallback_idx):
    mob = ""
    for pk in PHONE_KEYS:
        if d.get(pk):
            cand = normalize_mobile(d.get(pk))
            if is_valid_mobile(cand):
                mob = cand
                break
    if not mob:
        return False

    raw_code = ""
    for ck in CODE_KEYS:
        val = str(d.get(ck) or "").strip()
        if val and not val.isdigit():
            raw_code = sanitize_text(val, 40)
            break
    if not raw_code:
        num_id = str(d.get("id") or "").strip()
        raw_code = f"TKT-2026-{num_id}" if num_id.isdigit() else f"TKT-OLD-{mob[-4:]}-{fallback_idx}"

    now = _now_iso()
    name = sanitize_text(d.get("name") or d.get("student_name") or d.get("full_name") or "Student", 80) or "Student"
    college = sanitize_text(d.get("college") or d.get("preferred_college") or d.get("institute") or "", 120)
    course = sanitize_text(d.get("course") or d.get("preferred_course") or d.get("program") or "", 80)
    branch = sanitize_text(d.get("branch") or d.get("office") or d.get("center") or "Jayanagar (Near Metro Station)", 80)
    counselor = sanitize_text(d.get("counselor") or d.get("assigned_counselor") or "Vikas Vasista (Founder)", 80)
    visit_date = sanitize_text(d.get("visit_date") or d.get("date") or d.get("preferred_date") or "", 30)
    visit_slot = sanitize_text(d.get("visit_slot") or d.get("slot") or d.get("time_slot") or d.get("time") or "", 40)
    notes = sanitize_text(d.get("notes") or d.get("query") or d.get("message") or d.get("remarks") or "", 600)
    admin_reply = sanitize_text(d.get("admin_reply") or d.get("reply") or d.get("admin_note") or d.get("counsellor_note") or "", 600)
    status = _normalize_status_val(d.get("status"))
    created_at = sanitize_text(d.get("created_at") or d.get("timestamp") or now, 32)
    updated_at = sanitize_text(d.get("updated_at") or created_at, 32)

    existing = conn.execute("SELECT * FROM vcs_tickets WHERE ticket_code = ?", (raw_code,)).fetchone()
    if existing is None:
        last_sender = "admin" if admin_reply else "client"
        msg_cnt = (1 if notes else 0) + (1 if admin_reply else 0)
        ihash = compute_ticket_integrity({
            "ticket_code": raw_code,
            "mobile": mob,
            "name": name,
            "branch": branch,
            "counselor": counselor,
            "visit_date": visit_date,
            "visit_slot": visit_slot,
            "status": status,
            "admin_reply": admin_reply,
        }, msg_count=msg_cnt)
        conn.execute("""
            INSERT INTO vcs_tickets
            (ticket_code, mobile, name, college, course, branch, counselor, visit_date, visit_slot, notes, admin_reply, status, last_sender, integrity_hash, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (raw_code, mob, name, college, course, branch, counselor, visit_date, visit_slot, notes, admin_reply, status, last_sender, ihash, created_at, updated_at))
        if notes:
            conn.execute(
                "INSERT INTO vcs_ticket_messages (ticket_code, sender_role, sender_name, message, created_at) VALUES (?, 'client', ?, ?, ?)",
                (raw_code, name, notes, created_at)
            )
        if admin_reply:
            conn.execute(
                "INSERT INTO vcs_ticket_messages (ticket_code, sender_role, sender_name, message, created_at) VALUES (?, 'admin', 'Counsellor Desk', ?, ?)",
                (raw_code, admin_reply, updated_at)
            )
        return True
    return False


def _harvest_all_sources(conn):
    global _LAST_SCAN_SIG
    _, state_path, _, _ = _get_writable_paths()
    json_files = [p for p in (state_path, REPO_STATE_PATH, ROOT_STATE_PATH, VAULT_SEED_PATH) if os.path.isfile(p)]

    sig_parts = [f"{p}:{os.path.getmtime(p)}" for p in json_files]
    tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()]
    sig_parts.append(f"tables:{','.join(sorted(tables))}")
    scan_sig = "|".join(sig_parts)

    if scan_sig == _LAST_SCAN_SIG:
        return

    changed = False
    for tbl in tables:
        if tbl in ("vcs_tickets", "vcs_ticket_messages", "vcs_sync_meta", "sqlite_sequence"):
            continue
        try:
            cols = [c[1] for c in conn.execute(f"PRAGMA table_info({tbl})").fetchall()]
            if any(k in cols for k in PHONE_KEYS):
                rows = conn.execute(f"SELECT * FROM {tbl}").fetchall()
                for idx, row in enumerate(rows, start=1):
                    if _upsert_external_record(conn, dict(row), idx):
                        changed = True
        except Exception:
            pass

    for jf in json_files:
        try:
            with open(jf, "r", encoding="utf-8") as f:
                payload = json.load(f)
            discovered = []
            _extract_ticket_dicts_recursive(payload, discovered)
            for idx, item in enumerate(discovered, start=1):
                if _upsert_external_record(conn, item, idx):
                    changed = True
        except Exception:
            pass

    if changed:
        _bump_rev(conn)
    conn.commit()
    _LAST_SCAN_SIG = scan_sig


def _mirror_to_json(all_tickets):
    global _LAST_SCAN_SIG
    _, state_path, _, _ = _get_writable_paths()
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
    _LAST_SCAN_SIG = ""


def _attach_thread_and_verification(conn, row_dict):
    d = dict(row_dict)
    d["counselor"] = d.get("counselor") or "Vikas Vasista (Founder)"
    msgs = conn.execute(
        "SELECT id, sender_role, sender_name, message, created_at FROM vcs_ticket_messages WHERE ticket_code = ? ORDER BY id ASC",
        (d["ticket_code"],)
    ).fetchall()
    d["messages"] = [dict(m) for m in msgs]
    expected = compute_ticket_integrity(d, msg_count=len(d["messages"]))
    stored = d.get("integrity_hash") or ""
    d["verified"] = bool(stored and hmac.compare_digest(stored, expected))
    st = str(d.get("status") or "Pending")
    d["is_current"] = st in ("Pending", "Confirmed", "Rescheduled")
    return d


def list_tickets(mobile=None):
    init_tickets_db()
    with _LOCK:
        conn = _connect()
        try:
            _harvest_all_sources(conn)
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
            return [_attach_thread_and_verification(conn, r) for r in rows], rev
        finally:
            conn.close()


def create_ticket(payload):
    init_tickets_db()
    mobile = ""
    for pk in PHONE_KEYS:
        if payload.get(pk):
            cand = normalize_mobile(payload.get(pk))
            if is_valid_mobile(cand):
                mobile = cand
                break
    if not is_valid_mobile(mobile):
        raise ValueError("Please enter a valid 10-digit Indian mobile number (starting with 6-9).")

    name = sanitize_text(payload.get("name") or payload.get("student_name") or "Student", 80) or "Student"
    college = sanitize_text(payload.get("college") or payload.get("preferred_college") or "", 120)
    course = sanitize_text(payload.get("course") or payload.get("preferred_course") or "", 80)
    branch = sanitize_text(payload.get("branch") or payload.get("office") or "Jayanagar (Near Metro Station)", 80)
    counselor = sanitize_text(payload.get("counselor") or "Vikas Vasista (Founder)", 80)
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

            msg_count = 1 if notes else 0
            row_payload = {
                "ticket_code": ticket_code,
                "mobile": mobile,
                "name": name,
                "branch": branch,
                "counselor": counselor,
                "visit_date": visit_date,
                "visit_slot": visit_slot,
                "status": "Pending",
                "admin_reply": "",
            }
            ihash = compute_ticket_integrity(row_payload, msg_count=msg_count)

            conn.execute("""
                INSERT INTO vcs_tickets
                (ticket_code, mobile, name, college, course, branch, counselor, visit_date, visit_slot, notes, admin_reply, status, last_sender, integrity_hash, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'Pending', 'client', ?, ?, ?)
            """, (ticket_code, mobile, name, college, course, branch, counselor, visit_date, visit_slot, notes, ihash, now, now))

            if notes:
                conn.execute(
                    "INSERT INTO vcs_ticket_messages (ticket_code, sender_role, sender_name, message, created_at) VALUES (?, 'client', ?, ?, ?)",
                    (ticket_code, name, notes, now)
                )

            _bump_rev(conn)
            conn.commit()

            created = _attach_thread_and_verification(conn, conn.execute("SELECT * FROM vcs_tickets WHERE ticket_code = ?", (ticket_code,)).fetchone())
            all_rows = [_attach_thread_and_verification(conn, r) for r in conn.execute("SELECT * FROM vcs_tickets ORDER BY id DESC").fetchall()]
            _mirror_to_json(all_rows)
            rev = int(conn.execute("SELECT v FROM vcs_sync_meta WHERE k = 'rev'").fetchone()["v"])
            return created, rev
        finally:
            conn.close()


def append_ticket_reply(ticket_id, message_text, sender_role, owner_mobile=None):
    init_tickets_db()
    clean_msg = sanitize_text(message_text, 600)
    if not clean_msg:
        raise ValueError("Please enter a message before sending.")

    with _LOCK:
        conn = _connect()
        try:
            id_str = sanitize_text(ticket_id, 40)
            where_col = "id = ?" if id_str.isdigit() else "ticket_code = ?"
            where_val = int(id_str) if id_str.isdigit() else id_str

            row = conn.execute(f"SELECT * FROM vcs_tickets WHERE {where_col}", (where_val,)).fetchone()
            if not row:
                raise LookupError("Ticket not found.")

            if sender_role == "client":
                norm_mob = normalize_mobile(owner_mobile)
                if not is_valid_mobile(norm_mob) or normalize_mobile(row["mobile"]) != norm_mob:
                    raise PermissionError("You can only reply to tickets belonging to your verified mobile number.")
                if row["status"] == "Cancelled":
                    raise ValueError("Cannot reply to a cancelled ticket. Please open a new ticket.")
                sender_name = row["name"] or "Student"
            else:
                sender_role = "admin"
                sender_name = row["counselor"] or "Counsellor Desk"

            now = _now_iso()
            code = row["ticket_code"]

            conn.execute(
                "INSERT INTO vcs_ticket_messages (ticket_code, sender_role, sender_name, message, created_at) VALUES (?, ?, ?, ?, ?)",
                (code, sender_role, sender_name, clean_msg, now)
            )

            msg_cnt = conn.execute("SELECT COUNT(*) AS c FROM vcs_ticket_messages WHERE ticket_code = ?", (code,)).fetchone()["c"]
            merged = dict(row)
            merged["last_sender"] = sender_role
            if sender_role == "admin":
                merged["admin_reply"] = clean_msg
            elif merged["status"] == "Completed":
                merged["status"] = "Pending"

            ihash = compute_ticket_integrity(merged, msg_count=msg_cnt)
            conn.execute(
                f"UPDATE vcs_tickets SET admin_reply = ?, status = ?, last_sender = ?, integrity_hash = ?, updated_at = ? WHERE {where_col}",
                (merged["admin_reply"], merged["status"], sender_role, ihash, now, where_val)
            )

            _bump_rev(conn)
            conn.commit()

            updated = _attach_thread_and_verification(conn, conn.execute(f"SELECT * FROM vcs_tickets WHERE {where_col}", (where_val,)).fetchone())
            all_rows = [_attach_thread_and_verification(conn, r) for r in conn.execute("SELECT * FROM vcs_tickets ORDER BY id DESC").fetchall()]
            _mirror_to_json(all_rows)
            rev = int(conn.execute("SELECT v FROM vcs_sync_meta WHERE k = 'rev'").fetchone()["v"])
            return updated, rev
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

            now = _now_iso()
            code = row["ticket_code"]
            conn.execute(
                "INSERT INTO vcs_ticket_messages (ticket_code, sender_role, sender_name, message, created_at) VALUES (?, 'client', ?, 'Ticket cancelled by student.', ?)",
                (code, row["name"] or "Student", now)
            )
            msg_cnt = conn.execute("SELECT COUNT(*) AS c FROM vcs_ticket_messages WHERE ticket_code = ?", (code,)).fetchone()["c"]

            updated_dict = dict(row)
            updated_dict["status"] = "Cancelled"
            ihash = compute_ticket_integrity(updated_dict, msg_count=msg_cnt)

            conn.execute(
                f"UPDATE vcs_tickets SET status = 'Cancelled', last_sender = 'client', integrity_hash = ?, updated_at = ? WHERE {where_col}",
                (ihash, now, where_val)
            )
            _bump_rev(conn)
            conn.commit()

            final_row = _attach_thread_and_verification(conn, conn.execute(f"SELECT * FROM vcs_tickets WHERE {where_col}", (where_val,)).fetchone())
            all_rows = [_attach_thread_and_verification(conn, r) for r in conn.execute("SELECT * FROM vcs_tickets ORDER BY id DESC").fetchall()]
            _mirror_to_json(all_rows)
            rev = int(conn.execute("SELECT v FROM vcs_sync_meta WHERE k = 'rev'").fetchone()["v"])
            return final_row, rev
        finally:
            conn.close()


def update_ticket_admin(ticket_id, payload):
    init_tickets_db()
    field_limits = {
        "name": 80,
        "mobile": 15,
        "college": 120,
        "course": 80,
        "branch": 80,
        "counselor": 80,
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

            now = _now_iso()
            code = existing["ticket_code"]
            merged = dict(existing)
            updates = []
            values = []

            for field, max_len in field_limits.items():
                if field in payload and payload[field] is not None:
                    clean_val = sanitize_text(payload[field], max_len)
                    if field == "mobile":
                        clean_val = normalize_mobile(clean_val)
                        if not is_valid_mobile(clean_val):
                            raise ValueError("Invalid 10-digit mobile number.")
                    if field == "status" and clean_val not in ALLOWED_STATUSES:
                        raise ValueError(f"Invalid status '{clean_val}'.")
                    merged[field] = clean_val
                    updates.append(f"{field} = ?")
                    values.append(clean_val)

            if not updates:
                raise ValueError("No valid fields provided for update.")

            new_reply = sanitize_text(payload.get("admin_reply") or "", 600)
            if new_reply and new_reply != (existing["admin_reply"] or "").strip():
                conn.execute(
                    "INSERT INTO vcs_ticket_messages (ticket_code, sender_role, sender_name, message, created_at) VALUES (?, 'admin', ?, ?, ?)",
                    (code, merged.get("counselor") or "Counsellor Desk", new_reply, now)
                )
                merged["last_sender"] = "admin"
                updates.append("last_sender = ?")
                values.append("admin")

            msg_cnt = conn.execute("SELECT COUNT(*) AS c FROM vcs_ticket_messages WHERE ticket_code = ?", (code,)).fetchone()["c"]
            ihash = compute_ticket_integrity(merged, msg_count=msg_cnt)
            updates.append("integrity_hash = ?")
            values.append(ihash)
            updates.append("updated_at = ?")
            values.append(now)
            values.append(where_val)

            conn.execute(f"UPDATE vcs_tickets SET {', '.join(updates)} WHERE {where_col}", values)
            _bump_rev(conn)
            conn.commit()

            updated = _attach_thread_and_verification(conn, conn.execute(f"SELECT * FROM vcs_tickets WHERE {where_col}", (where_val,)).fetchone())
            all_rows = [_attach_thread_and_verification(conn, r) for r in conn.execute("SELECT * FROM vcs_tickets ORDER BY id DESC").fetchall()]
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
            where_col = "id = ?" if id_str.isdigit() else "ticket_code = ?"
            where_val = int(id_str) if id_str.isdigit() else id_str
            row = conn.execute(f"SELECT ticket_code FROM vcs_tickets WHERE {where_col}", (where_val,)).fetchone()
            if row:
                conn.execute("DELETE FROM vcs_ticket_messages WHERE ticket_code = ?", (row["ticket_code"],))
            cur = conn.execute(f"DELETE FROM vcs_tickets WHERE {where_col}", (where_val,))
            if cur.rowcount > 0:
                _bump_rev(conn)
            conn.commit()
            all_rows = [_attach_thread_and_verification(conn, r) for r in conn.execute("SELECT * FROM vcs_tickets ORDER BY id DESC").fetchall()]
            _mirror_to_json(all_rows)
            rev = int(conn.execute("SELECT v FROM vcs_sync_meta WHERE k = 'rev'").fetchone()["v"])
            return cur.rowcount > 0, rev
        finally:
            conn.close()


# --- Modular Portal Settings & Catalog Sync (Synced with User Dashboard) ---

def get_portal_modules():
    _, state_path, cat_path, _ = _get_writable_paths()
    state = {}
    catalog = {}
    for p in (state_path, REPO_STATE_PATH):
        if os.path.isfile(p):
            try:
                with open(p, "r", encoding="utf-8") as f:
                    state = json.load(f)
                break
            except Exception:
                pass
    for p in (cat_path, REPO_CATALOG_PATH):
        if os.path.isfile(p):
            try:
                with open(p, "r", encoding="utf-8") as f:
                    catalog = json.load(f)
                break
            except Exception:
                pass

    colleges = []
    if isinstance(catalog, dict) and isinstance(catalog.get("colleges"), list):
        colleges = catalog["colleges"]
    elif isinstance(state, dict) and isinstance(state.get("colleges"), list):
        colleges = state["colleges"]

    settings = state.get("portal_settings") if isinstance(state.get("portal_settings"), dict) else {}
    merged_settings = {
        "announcement": sanitize_text(settings.get("announcement") or state.get("announcement") or "2027-28 Management Quota & Direct Admissions Open — Jayanagar & Sanjaynagar Offices", 240),
        "whatsapp": normalize_mobile(settings.get("whatsapp") or state.get("whatsapp") or "8431825871") or "8431825871",
        "jayanagar_address": sanitize_text(settings.get("jayanagar_address") or "Jayanagar 4th Block, Near Jayanagar Metro Station, Bengaluru", 180),
        "sanjaynagar_address": sanitize_text(settings.get("sanjaynagar_address") or "Sanjaynagar Main Road, Near RMV 2nd Stage, Bengaluru", 180),
        "office_hours": sanitize_text(settings.get("office_hours") or "Mon - Sun: 09:30 AM - 07:30 PM", 80),
    }

    return {
        "settings": merged_settings,
        "colleges": colleges,
        "rev": get_sync_rev(),
    }


def save_portal_modules(payload):
    _, state_path, cat_path, _ = _get_writable_paths()
    with _LOCK:
        state = {}
        for p in (state_path, REPO_STATE_PATH):
            if os.path.isfile(p):
                try:
                    with open(p, "r", encoding="utf-8") as f:
                        state = json.load(f)
                    break
                except Exception:
                    pass
        if not isinstance(state, dict):
            state = {}

        if isinstance(payload.get("settings"), dict):
            s = payload["settings"]
            clean_s = {
                "announcement": sanitize_text(s.get("announcement") or "", 240),
                "whatsapp": normalize_mobile(s.get("whatsapp") or "8431825871") or "8431825871",
                "jayanagar_address": sanitize_text(s.get("jayanagar_address") or "", 180),
                "sanjaynagar_address": sanitize_text(s.get("sanjaynagar_address") or "", 180),
                "office_hours": sanitize_text(s.get("office_hours") or "", 80),
            }
            state["portal_settings"] = clean_s
            state["announcement"] = clean_s["announcement"]
            state["whatsapp"] = clean_s["whatsapp"]

        if isinstance(payload.get("colleges"), list):
            clean_cols = []
            for idx, c in enumerate(payload["colleges"], start=1):
                if not isinstance(c, dict):
                    continue
                name = sanitize_text(c.get("name") or c.get("title") or "", 120)
                if not name:
                    continue
                clean_cols.append({
                    "id": sanitize_text(c.get("id") or f"col-{idx}", 40),
                    "name": name,
                    "location": sanitize_text(c.get("location") or "Bengaluru", 80),
                    "courses": sanitize_text(c.get("courses") or c.get("course") or "B.E. / B.Tech", 120),
                    "year_fee": sanitize_text(c.get("year_fee") or "", 60),
                    "package_fee": sanitize_text(c.get("package_fee") or c.get("fee") or "", 60),
                    "discount": sanitize_text(c.get("discount") or "", 40),
                    "visible": bool(c.get("visible", True)),
                })
            state["colleges"] = clean_cols
            for cp in {cat_path, REPO_CATALOG_PATH}:
                try:
                    cat_obj = {}
                    if os.path.isfile(cp):
                        with open(cp, "r", encoding="utf-8") as f:
                            cat_obj = json.load(f)
                    if not isinstance(cat_obj, dict):
                        cat_obj = {}
                    cat_obj["colleges"] = clean_cols
                    os.makedirs(os.path.dirname(cp), exist_ok=True)
                    with open(cp, "w", encoding="utf-8") as f:
                        json.dump(cat_obj, f, indent=2, ensure_ascii=False)
                except Exception:
                    pass

        for sp in {state_path, REPO_STATE_PATH}:
            try:
                os.makedirs(os.path.dirname(sp), exist_ok=True)
                with open(sp, "w", encoding="utf-8") as f:
                    json.dump(state, f, indent=2, ensure_ascii=False)
            except Exception:
                pass

        conn = _connect()
        try:
            _bump_rev(conn)
            conn.commit()
        finally:
            conn.close()

        return get_portal_modules()
