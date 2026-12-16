import copy
import csv
import io
import json
import os
import re
import shutil
import sqlite3
import threading
import urllib.request
from datetime import datetime, timezone

from services.tickets_sync import (
    BASE_DIR,
    REPO_CATALOG_PATH,
    REPO_DATA_DIR,
    REPO_STATE_PATH,
    _get_writable_paths,
    is_valid_mobile,
    list_tickets,
    normalize_mobile,
    sanitize_text,
)

_VAULT_LOCK = threading.RLock()
REPO_VAULT_DB = os.path.join(REPO_DATA_DIR, "vcs_permanent_vault.db")

CRM_STAGES = (
    "New Inquiry",
    "Counseling Scheduled",
    "Visited Office",
    "Docs Verified",
    "Seat Blocked",
    "Admitted",
    "Dropped",
)

CALL_OUTCOMES = (
    "Pending First Call",
    "Interested",
    "Call Back",
    "Budget Mismatch",
    "Not Reachable",
)



def _parse_duration(val, default=4):
    if val is None or isinstance(val, bool):
        return default
    if isinstance(val, (int, float)):
        v = int(float(val))
        return v if v > 0 else default
    m = re.search(r"(\d+(?:\.\d+)?)", str(val))
    if m:
        try:
            v = int(float(m.group(1)))
            return v if v > 0 else default
        except Exception:
            pass
    return default


def _parse_money(val, default=0.0):
    if val is None or isinstance(val, bool):
        return float(default)
    if isinstance(val, (int, float)):
        return float(val)
    cleaned = re.sub(r"[^\d.\-]", "", str(val))
    if not cleaned or cleaned in ("-", ".", "-."):
        return float(default)
    try:
        return float(cleaned)
    except Exception:
        return float(default)


def _now_iso():
    return datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S")


def _get_vault_db_path():
    try:
        os.makedirs(REPO_DATA_DIR, exist_ok=True)
        probe = os.path.join(REPO_DATA_DIR, ".vault_probe")
        with open(probe, "w", encoding="utf-8") as f:
            f.write("ok")
        os.remove(probe)
        return REPO_VAULT_DB
    except Exception:
        tmp_dir = "/tmp/vcs_permanent_vault"
        os.makedirs(tmp_dir, exist_ok=True)
        tmp_db = os.path.join(tmp_dir, "vcs_permanent_vault.db")
        if os.path.isfile(REPO_VAULT_DB) and not os.path.isfile(tmp_db):
            shutil.copy2(REPO_VAULT_DB, tmp_db)
        return tmp_db


def _connect_vault():
    db_path = _get_vault_db_path()
    conn = sqlite3.connect(db_path, timeout=20, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA busy_timeout=20000;")
    except Exception:
        pass
    return conn


def init_permanent_vault():
    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            # 1. Unified Permanent Client & CRM Lead Table (1 row per unique 10-digit mobile)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS clients_crm (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    mobile TEXT UNIQUE NOT NULL,
                    name TEXT NOT NULL,
                    email TEXT DEFAULT '',
                    branch TEXT DEFAULT 'Jayanagar (560011)',
                    office_pincode TEXT DEFAULT '560011',
                    stream TEXT DEFAULT 'Engineering',
                    preferred_college TEXT DEFAULT '',
                    preferred_course TEXT DEFAULT '',
                    budget_bracket TEXT DEFAULT '2L - 5L / yr',
                    stage TEXT DEFAULT 'New Inquiry',
                    counselor TEXT DEFAULT 'Vikas Vasista (Founder)',
                    call_outcome TEXT DEFAULT 'Pending First Call',
                    next_followup_at TEXT DEFAULT '',
                    ticket_codes TEXT DEFAULT '[]',
                    inquiry_count INTEGER DEFAULT 1,
                    duplicate_flagged INTEGER DEFAULT 0,
                    last_touch_at TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
            """)

            # 2. Private Counselor Internal Notes & Call Logs (NEVER exposed to public tracker)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS crm_internal_notes (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    mobile TEXT NOT NULL,
                    ticket_code TEXT DEFAULT '',
                    author TEXT NOT NULL,
                    call_outcome TEXT DEFAULT '',
                    note_text TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
            """)

            # 3. Permanent Colleges & Courses Master Store
            conn.execute("""
                CREATE TABLE IF NOT EXISTS colleges_master (
                    college_key TEXT PRIMARY KEY,
                    display_name TEXT NOT NULL,
                    stream TEXT DEFAULT 'Engineering',
                    location TEXT DEFAULT 'Bengaluru',
                    photo_url TEXT DEFAULT '',
                    highlight TEXT DEFAULT '2027-28 Admissions Open',
                    academic_year TEXT DEFAULT '2027-28',
                    publish_status TEXT DEFAULT 'live',
                    publish_at TEXT DEFAULT '',
                    views_count INTEGER DEFAULT 0,
                    fee_clicks_count INTEGER DEFAULT 0,
                    updated_at TEXT NOT NULL
                )
            """)

            conn.execute("""
                CREATE TABLE IF NOT EXISTS courses_master (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    college_key TEXT NOT NULL,
                    course_name TEXT NOT NULL,
                    stream TEXT DEFAULT 'Engineering & Technology',
                    quota TEXT DEFAULT 'Management Quota (2027-28 Structure)',
                    duration INTEGER DEFAULT 4,
                    base_yearly_fee REAL DEFAULT 0,
                    base_total_package REAL DEFAULT 0,
                    offer_yearly_fee REAL DEFAULT 0,
                    our_total_package REAL DEFAULT 0,
                    discount_percent REAL DEFAULT 0,
                    discount_amount REAL DEFAULT 0,
                    eligibility TEXT DEFAULT '10+2 PCM (Min 45%) | Management Quota',
                    remarks TEXT DEFAULT '',
                    academic_year TEXT DEFAULT '2027-28',
                    status TEXT DEFAULT 'live',
                    updated_at TEXT NOT NULL
                )
            """)

            # 4. Smart Lead Routing Rules
            conn.execute("""
                CREATE TABLE IF NOT EXISTS routing_rules (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    mode TEXT DEFAULT 'office_and_stream',
                    pincode_560011_counselor TEXT DEFAULT 'Senior Counselor - Jayanagar',
                    pincode_560094_counselor TEXT DEFAULT 'Senior Counselor - Sanjaynagar',
                    medical_counselor TEXT DEFAULT 'Vikas Vasista (Founder)',
                    management_counselor TEXT DEFAULT 'Vikas Vasista (Founder)',
                    round_robin_index INTEGER DEFAULT 0,
                    auto_merge_duplicates INTEGER DEFAULT 1,
                    sla_hours INTEGER DEFAULT 2,
                    updated_at TEXT NOT NULL
                )
            """)
            conn.execute("""
                INSERT OR IGNORE INTO routing_rules (id, updated_at)
                VALUES (1, ?)
            """, (_now_iso(),))

            # 5. Search Intent & Conversion Analytics Events
            conn.execute("""
                CREATE TABLE IF NOT EXISTS search_analytics (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_type TEXT NOT NULL,
                    query_text TEXT DEFAULT '',
                    college_key TEXT DEFAULT '',
                    stream TEXT DEFAULT '',
                    budget_bracket TEXT DEFAULT '',
                    results_count INTEGER DEFAULT 0,
                    created_at TEXT NOT NULL
                )
            """)

            # 6. Staging / Draft Sandbox Queue (Pending Review before Live Push)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS staging_queue (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    batch_title TEXT NOT NULL,
                    source_type TEXT NOT NULL,
                    college_key TEXT NOT NULL,
                    diff_payload TEXT NOT NULL,
                    status TEXT DEFAULT 'Pending Review',
                    created_at TEXT NOT NULL
                )
            """)

            # 7. Point-in-Time Snapshot Rollback Store
            conn.execute("""
                CREATE TABLE IF NOT EXISTS vault_snapshots (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    snapshot_label TEXT NOT NULL,
                    created_by TEXT DEFAULT 'Super Admin',
                    catalog_json TEXT NOT NULL,
                    state_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
            """)

            # 8. Scheduled Publish & Archive Jobs
            conn.execute("""
                CREATE TABLE IF NOT EXISTS scheduled_jobs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    job_type TEXT NOT NULL,
                    college_key TEXT NOT NULL,
                    academic_year TEXT DEFAULT '2027-28',
                    execute_at TEXT NOT NULL,
                    payload_json TEXT DEFAULT '{}',
                    status TEXT DEFAULT 'Scheduled',
                    created_at TEXT NOT NULL
                )
            """)

            conn.commit()
            _seed_from_existing_files_and_tickets(conn)
        finally:
            conn.close()


def _infer_pincode_and_branch(raw_branch):
    b = str(raw_branch or "").lower()
    if "sanjay" in b or "560094" in b:
        return "560094", "Sanjaynagar Office (560094)"
    if "online" in b:
        return "560011", "Online 1-to-1 Call"
    return "560011", "Jayanagar Office (560011)"


def _infer_stream(course_text):
    c = str(course_text or "").lower()
    if any(k in c for k in ("mbbs", "bds", "bams", "nursing", "pharm", "med")):
        return "Medical"
    if any(k in c for k in ("mba", "bba", "pgdm", "management")):
        return "Management"
    if any(k in c for k in ("bcom", "mcom", "ca", "commerce")):
        return "Commerce"
    return "Engineering"


def _map_ticket_status_to_crm_stage(t_status):
    s = str(t_status or "").lower()
    if s == "confirmed":
        return "Counseling Scheduled"
    if s == "completed":
        return "Visited Office"
    if s == "cancelled":
        return "Dropped"
    return "New Inquiry"


def apply_smart_routing(conn, branch_text, stream_text):
    rule = conn.execute("SELECT * FROM routing_rules WHERE id = 1").fetchone()
    if not rule:
        return "Vikas Vasista (Founder)"
    mode = rule["mode"] or "office_and_stream"
    pool = [
        "Vikas Vasista (Founder)",
        rule["pincode_560011_counselor"] or "Senior Counselor - Jayanagar",
        rule["pincode_560094_counselor"] or "Senior Counselor - Sanjaynagar",
    ]
    if mode == "round_robin":
        idx = int(rule["round_robin_index"] or 0) % len(pool)
        conn.execute("UPDATE routing_rules SET round_robin_index = ? WHERE id = 1", (idx + 1,))
        return pool[idx]

    st = str(stream_text or "").lower()
    if "med" in st and rule["medical_counselor"]:
        return rule["medical_counselor"]
    if "manag" in st and rule["management_counselor"]:
        return rule["management_counselor"]

    pin, _ = _infer_pincode_and_branch(branch_text)
    if pin == "560094":
        return rule["pincode_560094_counselor"] or "Senior Counselor - Sanjaynagar"
    return rule["pincode_560011_counselor"] or "Senior Counselor - Jayanagar"


def sync_ticket_into_crm(ticket_dict):
    """Called whenever a ticket is created or updated so CRM stays 100% unified & deduplicated."""
    init_permanent_vault()
    mob = normalize_mobile(ticket_dict.get("mobile"))
    if not is_valid_mobile(mob):
        return None

    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            now = _now_iso()
            tcode = sanitize_text(ticket_dict.get("ticket_code") or "", 40)
            name = sanitize_text(ticket_dict.get("name") or "Student", 80) or "Student"
            pin, branch_label = _infer_pincode_and_branch(ticket_dict.get("branch"))
            stream = _infer_stream(ticket_dict.get("course"))
            college = sanitize_text(ticket_dict.get("college") or "", 120)
            course = sanitize_text(ticket_dict.get("course") or "", 80)
            t_status = sanitize_text(ticket_dict.get("status") or "Pending", 30)

            existing = conn.execute("SELECT * FROM clients_crm WHERE mobile = ?", (mob,)).fetchone()
            if existing is None:
                assigned_counselor = sanitize_text(ticket_dict.get("counselor") or "", 80)
                if not assigned_counselor:
                    assigned_counselor = apply_smart_routing(conn, branch_label, stream)
                codes = [tcode] if tcode else []
                stage = _map_ticket_status_to_crm_stage(t_status)
                conn.execute("""
                    INSERT INTO clients_crm
                    (mobile, name, branch, office_pincode, stream, preferred_college, preferred_course, stage, counselor, ticket_codes, inquiry_count, duplicate_flagged, last_touch_at, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)
                """, (mob, name, branch_label, pin, stream, college, course, stage, assigned_counselor, json.dumps(codes), now, now, now))
            else:
                try:
                    codes = json.loads(existing["ticket_codes"] or "[]")
                except Exception:
                    codes = []
                is_new_tkt = bool(tcode and tcode not in codes)
                if is_new_tkt:
                    codes.append(tcode)
                inq_count = max(len(codes), int(existing["inquiry_count"] or 1))
                dup_flag = 1 if inq_count > 1 else 0
                counselor = sanitize_text(ticket_dict.get("counselor") or existing["counselor"] or "Vikas Vasista (Founder)", 80)
                conn.execute("""
                    UPDATE clients_crm
                    SET name = ?,
                        branch = ?,
                        office_pincode = ?,
                        preferred_college = COALESCE(NULLIF(?, ''), preferred_college),
                        preferred_course = COALESCE(NULLIF(?, ''), preferred_course),
                        counselor = ?,
                        ticket_codes = ?,
                        inquiry_count = ?,
                        duplicate_flagged = ?,
                        updated_at = ?
                    WHERE mobile = ?
                """, (name, branch_label, pin, college, course, counselor, json.dumps(codes), inq_count, dup_flag, now, mob))

            conn.commit()
            row = conn.execute("SELECT * FROM clients_crm WHERE mobile = ?", (mob,)).fetchone()
            return dict(row) if row else None
        finally:
            conn.close()


def _seed_from_existing_files_and_tickets(conn):
    # Seed colleges_master & courses_master from catalog.json if empty
    cnt = conn.execute("SELECT COUNT(*) AS c FROM courses_master").fetchone()["c"]
    if cnt == 0:
        _, _, active_cat_path, _ = _get_writable_paths()
        cat_data = {}
        for p in (active_cat_path, REPO_CATALOG_PATH, r"C:\Projects\vasista-career-solutions\data\catalog.json", r"C:\Projects\shars\data\catalog.json"):
            if os.path.isfile(p):
                try:
                    with open(p, "r", encoding="utf-8") as f:
                        cat_data = json.load(f)
                    if cat_data:
                        break
                except Exception:
                    pass
        cols = cat_data.get("colleges", {}) if isinstance(cat_data, dict) else {}
        now = _now_iso()
        items = cols.items() if isinstance(cols, dict) else [(c.get("id") or c.get("name"), c) for c in cols if isinstance(c, dict)]
        for ckey, cval in items:
            if not isinstance(cval, dict):
                continue
            key_clean = sanitize_text(ckey, 80)
            if not key_clean:
                continue
            conn.execute("""
                INSERT OR IGNORE INTO colleges_master
                (college_key, display_name, stream, location, photo_url, highlight, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            """, (
                key_clean,
                sanitize_text(cval.get("name") or key_clean, 120),
                sanitize_text(cval.get("stream") or "Engineering", 60),
                sanitize_text(cval.get("location") or "Bengaluru", 160),
                sanitize_text(cval.get("photo") or cval.get("image") or "", 240),
                sanitize_text(cval.get("highlight") or "2027-28 Admissions Open", 120),
                now,
            ))
            for crs in cval.get("courses", []):
                if not isinstance(crs, dict):
                    continue
                dur = _parse_duration(crs.get("duration"), 4)
                by = _parse_money(crs.get("base_yearly_fee") or crs.get("base_fee"), 0.0)
                oy = _parse_money(crs.get("offer_yearly_fee") or crs.get("our_offer_yr"), by)
                conn.execute("""
                    INSERT INTO courses_master
                    (college_key, course_name, stream, quota, duration, base_yearly_fee, base_total_package, offer_yearly_fee, our_total_package, discount_percent, discount_amount, eligibility, remarks, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (
                    key_clean,
                    sanitize_text(crs.get("name") or "B.E. Course", 120),
                    sanitize_text(crs.get("stream") or "Engineering & Technology", 80),
                    sanitize_text(crs.get("quota") or "Management Quota (2027-28 Structure)", 80),
                    dur,
                    by,
                    _parse_money(crs.get("base_total_package"), by * dur),
                    oy,
                    _parse_money(crs.get("our_total_package"), oy * dur),
                    _parse_money(crs.get("discount_percent"), 0.0),
                    _parse_money(crs.get("discount_amount"), 0.0),
                    sanitize_text(crs.get("eligibility") or "10+2 PCM (Min 45%) | Management Quota", 120),
                    sanitize_text(crs.get("remarks") or "", 140),
                    now,
                ))
        conn.commit()

    # Sync existing tickets into clients_crm
    try:
        tix, _ = list_tickets(mobile=None)
        for t in tix:
            sync_ticket_into_crm(t)
    except Exception:
        pass


def persist_catalog_into_vault(catalog_dict):
    """Mirrors catalog.json edits directly into colleges_master & courses_master."""
    init_permanent_vault()
    if not isinstance(catalog_dict, dict):
        return
    cols = catalog_dict.get("colleges", {})
    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            now = _now_iso()
            items = cols.items() if isinstance(cols, dict) else [(c.get("id") or c.get("name"), c) for c in cols if isinstance(c, dict)]
            for ckey, cval in items:
                if not isinstance(cval, dict):
                    continue
                key_clean = sanitize_text(ckey, 80)
                if not key_clean:
                    continue
                conn.execute("""
                    INSERT INTO colleges_master (college_key, display_name, stream, location, photo_url, highlight, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(college_key) DO UPDATE SET
                        display_name = excluded.display_name,
                        stream = excluded.stream,
                        location = excluded.location,
                        photo_url = excluded.photo_url,
                        highlight = excluded.highlight,
                        updated_at = excluded.updated_at
                """, (
                    key_clean,
                    sanitize_text(cval.get("name") or key_clean, 120),
                    sanitize_text(cval.get("stream") or "Engineering", 60),
                    sanitize_text(cval.get("location") or "Bengaluru", 160),
                    sanitize_text(cval.get("photo") or cval.get("image") or "", 240),
                    sanitize_text(cval.get("highlight") or "2027-28 Admissions Open", 120),
                    now,
                ))
                conn.execute("DELETE FROM courses_master WHERE college_key = ? AND status = 'live'", (key_clean,))
                for crs in cval.get("courses", []):
                    if not isinstance(crs, dict):
                        continue
                    dur = _parse_duration(crs.get("duration"), 4)
                    by = _parse_money(crs.get("base_yearly_fee") or crs.get("base_fee"), 0.0)
                    oy = _parse_money(crs.get("offer_yearly_fee") or crs.get("our_offer_yr"), by)
                    conn.execute("""
                        INSERT INTO courses_master
                        (college_key, course_name, stream, quota, duration, base_yearly_fee, base_total_package, offer_yearly_fee, our_total_package, discount_percent, discount_amount, eligibility, remarks, status, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', ?)
                    """, (
                        key_clean,
                        sanitize_text(crs.get("name") or "B.E. Course", 120),
                        sanitize_text(crs.get("stream") or "Engineering & Technology", 80),
                        sanitize_text(crs.get("quota") or "Management Quota (2027-28 Structure)", 80),
                        dur,
                        by,
                        _parse_money(crs.get("base_total_package"), by * dur),
                        oy,
                        _parse_money(crs.get("our_total_package"), oy * dur),
                        _parse_money(crs.get("discount_percent"), 0.0),
                        _parse_money(crs.get("discount_amount"), 0.0),
                        sanitize_text(crs.get("eligibility") or "10+2 PCM (Min 45%) | Management Quota", 120),
                        sanitize_text(crs.get("remarks") or "", 140),
                        now,
                    ))
            conn.commit()
        finally:
            conn.close()


# ==============================================================================
# MODULE 8: Lead & Student CRM Pipeline Functions
# ==============================================================================
def get_crm_pipeline_data():
    init_permanent_vault()
    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            rule_row = conn.execute("SELECT * FROM routing_rules WHERE id = 1").fetchone()
            sla_hours = int(rule_row["sla_hours"] or 2) if rule_row else 2
            now_dt = datetime.now(timezone.utc).astimezone()

            leads_raw = conn.execute("SELECT * FROM clients_crm ORDER BY updated_at DESC").fetchall()
            leads = []
            for r in leads_raw:
                d = dict(r)
                try:
                    d["ticket_codes_list"] = json.loads(d.get("ticket_codes") or "[]")
                except Exception:
                    d["ticket_codes_list"] = []

                # Compute SLA overdue alert (> sla_hours untouched while in New Inquiry)
                is_overdue = False
                try:
                    touch_dt = datetime.strptime(d["last_touch_at"], "%Y-%m-%d %H:%M:%S").astimezone()
                    elapsed_hrs = (now_dt - touch_dt).total_seconds() / 3600.0
                    if d["stage"] == "New Inquiry" and elapsed_hrs > sla_hours:
                        is_overdue = True
                except Exception:
                    pass
                d["sla_overdue"] = is_overdue

                notes = conn.execute(
                    "SELECT id, ticket_code, author, call_outcome, note_text, created_at FROM crm_internal_notes WHERE mobile = ? ORDER BY id DESC",
                    (d["mobile"],),
                ).fetchall()
                d["internal_notes"] = [dict(n) for n in notes]
                leads.append(d)

            return {
                "stages": list(CRM_STAGES),
                "call_outcomes": list(CALL_OUTCOMES),
                "leads": leads,
                "routing_rules": dict(rule_row) if rule_row else {},
                "duplicate_count": sum(1 for x in leads if int(x.get("duplicate_flagged") or 0) == 1),
                "overdue_count": sum(1 for x in leads if x.get("sla_overdue")),
            }
        finally:
            conn.close()


def update_crm_lead(mobile, payload):
    init_permanent_vault()
    mob = normalize_mobile(mobile)
    if not is_valid_mobile(mob):
        raise ValueError("Valid 10-digit mobile number is required.")

    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            row = conn.execute("SELECT * FROM clients_crm WHERE mobile = ?", (mob,)).fetchone()
            if not row:
                raise LookupError("Client profile not found.")
            now = _now_iso()
            updates = ["last_touch_at = ?", "updated_at = ?"]
            vals = [now, now]

            if payload.get("stage") in CRM_STAGES:
                updates.append("stage = ?")
                vals.append(payload["stage"])
            if payload.get("counselor"):
                updates.append("counselor = ?")
                vals.append(sanitize_text(payload["counselor"], 80))
            if payload.get("branch"):
                pin, br = _infer_pincode_and_branch(payload["branch"])
                updates.extend(["branch = ?", "office_pincode = ?"])
                vals.extend([br, pin])
            if payload.get("stream"):
                updates.append("stream = ?")
                vals.append(sanitize_text(payload["stream"], 40))
            if payload.get("budget_bracket"):
                updates.append("budget_bracket = ?")
                vals.append(sanitize_text(payload["budget_bracket"], 40))
            if payload.get("call_outcome") in CALL_OUTCOMES:
                updates.append("call_outcome = ?")
                vals.append(payload["call_outcome"])
            if "next_followup_at" in payload:
                updates.append("next_followup_at = ?")
                vals.append(sanitize_text(payload.get("next_followup_at") or "", 40))
            if payload.get("clear_duplicate"):
                updates.append("duplicate_flagged = 0")

            vals.append(mob)
            conn.execute(f"UPDATE clients_crm SET {', '.join(updates)} WHERE mobile = ?", vals)
            conn.commit()
            return get_crm_pipeline_data()
        finally:
            conn.close()


def add_crm_internal_note(mobile, note_text, call_outcome="", author="Super Admin", ticket_code=""):
    init_permanent_vault()
    mob = normalize_mobile(mobile)
    clean_note = sanitize_text(note_text, 600)
    if not is_valid_mobile(mob) or not clean_note:
        raise ValueError("Valid mobile and note text are required.")

    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            now = _now_iso()
            conn.execute("""
                INSERT INTO crm_internal_notes (mobile, ticket_code, author, call_outcome, note_text, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
            """, (mob, sanitize_text(ticket_code, 40), sanitize_text(author, 60), sanitize_text(call_outcome, 40), clean_note, now))

            if call_outcome in CALL_OUTCOMES:
                conn.execute(
                    "UPDATE clients_crm SET call_outcome = ?, last_touch_at = ?, updated_at = ? WHERE mobile = ?",
                    (call_outcome, now, now, mob),
                )
            else:
                conn.execute(
                    "UPDATE clients_crm SET last_touch_at = ?, updated_at = ? WHERE mobile = ?",
                    (now, now, mob),
                )
            conn.commit()
            return get_crm_pipeline_data()
        finally:
            conn.close()


def save_routing_rules(payload):
    init_permanent_vault()
    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            now = _now_iso()
            conn.execute("""
                UPDATE routing_rules
                SET mode = ?,
                    pincode_560011_counselor = ?,
                    pincode_560094_counselor = ?,
                    medical_counselor = ?,
                    management_counselor = ?,
                    sla_hours = ?,
                    updated_at = ?
                WHERE id = 1
            """, (
                sanitize_text(payload.get("mode") or "office_and_stream", 40),
                sanitize_text(payload.get("pincode_560011_counselor") or "Senior Counselor - Jayanagar", 80),
                sanitize_text(payload.get("pincode_560094_counselor") or "Senior Counselor - Sanjaynagar", 80),
                sanitize_text(payload.get("medical_counselor") or "Vikas Vasista (Founder)", 80),
                sanitize_text(payload.get("management_counselor") or "Vikas Vasista (Founder)", 80),
                max(1, int(payload.get("sla_hours") or 2)),
                now,
            ))
            conn.commit()
            return get_crm_pipeline_data()
        finally:
            conn.close()


# ==============================================================================
# MODULE 13: Search Intent & Conversion Analytics Functions
# ==============================================================================
def record_analytics_event(payload):
    init_permanent_vault()
    ev_type = sanitize_text(payload.get("event_type") or "search", 40)
    q_text = sanitize_text(payload.get("query_text") or "", 120)
    ckey = sanitize_text(payload.get("college_key") or "", 80)
    stream = sanitize_text(payload.get("stream") or "", 40)
    budget = sanitize_text(payload.get("budget_bracket") or "", 40)
    res_cnt = int(payload.get("results_count") or 0)

    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            now = _now_iso()
            conn.execute("""
                INSERT INTO search_analytics (event_type, query_text, college_key, stream, budget_bracket, results_count, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            """, (ev_type, q_text, ckey, stream, budget, res_cnt, now))

            if ckey:
                if ev_type == "college_view":
                    conn.execute("UPDATE colleges_master SET views_count = views_count + 1 WHERE college_key = ?", (ckey,))
                elif ev_type == "fee_click":
                    conn.execute("UPDATE colleges_master SET fee_clicks_count = fee_clicks_count + 1 WHERE college_key = ?", (ckey,))
            conn.commit()
            return True
        finally:
            conn.close()


def get_search_conversion_analytics():
    init_permanent_vault()
    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            # 1. Zero-Result Search Tracker
            zero_rows = conn.execute("""
                SELECT LOWER(TRIM(query_text)) AS keyword,
                       MAX(query_text) AS sample_query,
                       COUNT(*) AS search_hits,
                       MAX(created_at) AS last_searched
                FROM search_analytics
                WHERE event_type = 'search' AND results_count = 0 AND TRIM(query_text) != ''
                GROUP BY LOWER(TRIM(query_text))
                ORDER BY search_hits DESC, last_searched DESC
                LIMIT 25
            """).fetchall()

            # 2. Most-Viewed Colleges & Conversion-to-Ticket Ratio
            cols = conn.execute("SELECT * FROM colleges_master ORDER BY views_count DESC, fee_clicks_count DESC").fetchall()
            leads = conn.execute("SELECT * FROM clients_crm").fetchall()

            college_ranking = []
            for c in cols:
                ck = c["college_key"]
                dname = c["display_name"]
                views = int(c["views_count"] or 0)
                fclicks = int(c["fee_clicks_count"] or 0)
                t_conversions = sum(
                    1 for ld in leads
                    if ck.lower() in str(ld["preferred_college"] or "").lower()
                    or dname.lower() in str(ld["preferred_college"] or "").lower()
                )
                denom = max(views, fclicks, 1)
                conv_pct = round((t_conversions / denom) * 100.0, 1) if (views > 0 or fclicks > 0) else (100.0 if t_conversions > 0 else 0.0)
                college_ranking.append({
                    "college_key": ck,
                    "display_name": dname,
                    "stream": c["stream"],
                    "views": views,
                    "fee_clicks": fclicks,
                    "ticket_conversions": t_conversions,
                    "conversion_ratio": conv_pct,
                })

            # 3. Budget & Stream Demand Heatmap
            streams = ["Engineering", "Medical", "Management", "Commerce"]
            budgets = ["< 2L / yr", "2L - 5L / yr", "5L - 10L / yr", "> 10L / yr"]
            heatmap = {st: {b: 0 for b in budgets} for st in streams}
            for ld in leads:
                st = ld["stream"] if ld["stream"] in heatmap else "Engineering"
                bg = ld["budget_bracket"] if ld["budget_bracket"] in heatmap[st] else "2L - 5L / yr"
                heatmap[st][bg] += 1
            ev_demands = conn.execute("SELECT stream, budget_bracket FROM search_analytics WHERE stream != '' OR budget_bracket != ''").fetchall()
            for ev in ev_demands:
                st = ev["stream"] if ev["stream"] in heatmap else "Engineering"
                bg = ev["budget_bracket"] if ev["budget_bracket"] in heatmap[st] else "2L - 5L / yr"
                heatmap[st][bg] += 1

            # 4. Branch & Counselor Performance Scorecard (Jayanagar 560011 vs Sanjaynagar 560094)
            branches_stats = {}
            for b_label in ("Jayanagar Office (560011)", "Sanjaynagar Office (560094)"):
                b_leads = [x for x in leads if x["branch"] == b_label]
                total_l = len(b_leads)
                visited = sum(1 for x in b_leads if x["stage"] in ("Visited Office", "Docs Verified", "Seat Blocked", "Admitted"))
                admitted = sum(1 for x in b_leads if x["stage"] == "Admitted")
                branches_stats[b_label] = {
                    "ticket_volume": total_l,
                    "show_up_count": visited,
                    "show_up_rate": round((visited / total_l) * 100.0, 1) if total_l else 0.0,
                    "admitted_count": admitted,
                    "closure_rate": round((admitted / total_l) * 100.0, 1) if total_l else 0.0,
                }

            counselor_names = sorted({x["counselor"] or "Vikas Vasista (Founder)" for x in leads} | {
                "Vikas Vasista (Founder)",
                "Senior Counselor - Jayanagar",
                "Senior Counselor - Sanjaynagar",
            })
            counselor_scorecard = []
            for cname in counselor_names:
                c_leads = [x for x in leads if (x["counselor"] or "Vikas Vasista (Founder)") == cname]
                tot = len(c_leads)
                vis = sum(1 for x in c_leads if x["stage"] in ("Visited Office", "Docs Verified", "Seat Blocked", "Admitted"))
                adm = sum(1 for x in c_leads if x["stage"] == "Admitted")
                counselor_scorecard.append({
                    "counselor": cname,
                    "tickets": tot,
                    "show_up_rate": round((vis / tot) * 100.0, 1) if tot else 0.0,
                    "admitted": adm,
                    "closure_rate": round((adm / tot) * 100.0, 1) if tot else 0.0,
                })

            return {
                "zero_result_searches": [dict(z) for z in zero_rows],
                "college_ranking": college_ranking,
                "heatmap": {"streams": streams, "budgets": budgets, "matrix": heatmap},
                "branch_scorecard": branches_stats,
                "counselor_scorecard": counselor_scorecard,
            }
        finally:
            conn.close()


# ==============================================================================
# MODULE 14: Bulk Data, Versioning & Staging Pipeline Functions
# ==============================================================================
def get_staging_and_versioning_data():
    init_permanent_vault()
    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            _run_due_scheduled_jobs(conn)
            staging = conn.execute("SELECT * FROM staging_queue ORDER BY id DESC LIMIT 40").fetchall()
            snaps = conn.execute("SELECT id, snapshot_label, created_by, created_at FROM vault_snapshots ORDER BY id DESC LIMIT 30").fetchall()
            jobs = conn.execute("SELECT * FROM scheduled_jobs ORDER BY id DESC LIMIT 30").fetchall()
            staging_list = []
            for s in staging:
                d = dict(s)
                try:
                    d["diffs"] = json.loads(d.get("diff_payload") or "[]")
                except Exception:
                    d["diffs"] = []
                staging_list.append(d)
            return {
                "staging_queue": staging_list,
                "snapshots": [dict(x) for x in snaps],
                "scheduled_jobs": [dict(x) for x in jobs],
            }
        finally:
            conn.close()


def enqueue_staging_batch(batch_title, source_type, college_key, proposed_courses):
    init_permanent_vault()
    ck = sanitize_text(college_key, 80)
    if not ck or not isinstance(proposed_courses, list) or len(proposed_courses) == 0:
        raise ValueError("College key and proposed courses are required for staging.")

    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            existing_rows = conn.execute(
                "SELECT course_name, base_yearly_fee, offer_yearly_fee, duration FROM courses_master WHERE LOWER(college_key) = LOWER(?) AND status = 'live'",
                (ck,),
            ).fetchall()
            old_map = {r["course_name"].strip().lower(): dict(r) for r in existing_rows}

            diffs = []
            for item in proposed_courses:
                cname = sanitize_text(item.get("name") or item.get("course_name") or "", 120)
                if not cname:
                    continue
                new_base = _parse_money(item.get("base_yearly_fee"), 0.0)
                new_offer = _parse_money(item.get("offer_yearly_fee"), new_base)
                dur = _parse_duration(item.get("duration"), 4)
                prev = old_map.get(cname.lower())
                diffs.append({
                    "course_name": cname,
                    "duration": dur,
                    "old_base_fee": float(prev["base_yearly_fee"]) if prev else 0,
                    "new_base_fee": new_base,
                    "old_offer_fee": float(prev["offer_yearly_fee"]) if prev else 0,
                    "new_offer_fee": new_offer,
                    "change_type": "UPDATE" if prev else "NEW COURSE",
                })

            now = _now_iso()
            conn.execute("""
                INSERT INTO staging_queue (batch_title, source_type, college_key, diff_payload, status, created_at)
                VALUES (?, ?, ?, ?, 'Pending Review', ?)
            """, (sanitize_text(batch_title, 120), sanitize_text(source_type, 40), ck, json.dumps(diffs), now))
            conn.commit()
            return get_staging_and_versioning_data()
        finally:
            conn.close()


def decide_staging_batch(batch_id, approve=True):
    init_permanent_vault()
    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            row = conn.execute("SELECT * FROM staging_queue WHERE id = ?", (int(batch_id),)).fetchone()
            if not row:
                raise LookupError("Staging batch not found.")
            if not approve:
                conn.execute("UPDATE staging_queue SET status = 'Discarded' WHERE id = ?", (int(batch_id),))
                conn.commit()
                return get_staging_and_versioning_data(), None

            diffs = json.loads(row["diff_payload"] or "[]")
            courses_to_publish = [
                {
                    "name": d["course_name"],
                    "duration": d.get("duration", 4),
                    "base_yearly_fee": d["new_base_fee"],
                    "offer_yearly_fee": d["new_offer_fee"],
                    "remarks": f"Approved from Staging ({row['batch_title']})",
                }
                for d in diffs
            ]
            conn.execute("UPDATE staging_queue SET status = 'Published Live' WHERE id = ?", (int(batch_id),))
            conn.commit()
            return get_staging_and_versioning_data(), {"college_key": row["college_key"], "courses": courses_to_publish}
        finally:
            conn.close()


def parse_and_validate_bulk_csv(csv_text):
    """Validates 5-column matrix: College, Course, Duration, Base Yearly Fee, Our Offer Yearly Fee"""
    reader = csv.reader(io.StringIO(str(csv_text or "").strip()))
    valid_by_college = {}
    errors = []
    row_num = 0
    for cols in reader:
        row_num += 1
        if not cols or all(not c.strip() for c in cols):
            continue
        if row_num == 1 and "college" in cols[0].lower():
            continue
        if len(cols) < 5:
            errors.append(f"Row {row_num}: Expected 5 columns (College, Course, Duration, Base Yearly Fee, Our Offer Yearly Fee), found {len(cols)}.")
            continue
        college = sanitize_text(cols[0], 80)
        course = sanitize_text(cols[1], 120)
        try:
            dur = int(float(re.sub(r"[^\d.]", "", cols[2]) or "4"))
            base_fee = float(re.sub(r"[^\d.]", "", cols[3]) or "0")
            offer_fee = float(re.sub(r"[^\d.]", "", cols[4]) or str(base_fee))
        except Exception:
            errors.append(f"Row {row_num}: Invalid numeric values for Duration or Fee.")
            continue
        if not college or not course or base_fee <= 0:
            errors.append(f"Row {row_num}: College, Course, and positive Base Yearly Fee are required.")
            continue
        valid_by_college.setdefault(college, []).append({
            "name": course,
            "duration": dur,
            "base_yearly_fee": round(base_fee),
            "offer_yearly_fee": round(offer_fee),
        })
    return valid_by_college, errors


def export_bulk_csv_matrix():
    init_permanent_vault()
    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            buf = io.StringIO()
            w = csv.writer(buf)
            w.writerow(["College", "Course", "Duration", "Base Yearly Fee", "Our Offer Yearly Fee"])
            rows = conn.execute(
                "SELECT college_key, course_name, duration, base_yearly_fee, offer_yearly_fee FROM courses_master WHERE status = 'live' ORDER BY college_key, id"
            ).fetchall()
            for r in rows:
                w.writerow([r["college_key"], r["course_name"], r["duration"], int(r["base_yearly_fee"]), int(r["offer_yearly_fee"])])
            return buf.getvalue()
        finally:
            conn.close()


def create_point_in_time_snapshot(label, catalog_obj, state_obj, actor="Super Admin"):
    init_permanent_vault()
    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            now = _now_iso()
            conn.execute("""
                INSERT INTO vault_snapshots (snapshot_label, created_by, catalog_json, state_json, created_at)
                VALUES (?, ?, ?, ?, ?)
            """, (
                sanitize_text(label or f"Snapshot {now}", 100),
                sanitize_text(actor, 60),
                json.dumps(catalog_obj, ensure_ascii=False),
                json.dumps(state_obj, ensure_ascii=False),
                now,
            ))
            conn.commit()
            return get_staging_and_versioning_data()
        finally:
            conn.close()


def get_snapshot_payload(snapshot_id):
    init_permanent_vault()
    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            row = conn.execute("SELECT * FROM vault_snapshots WHERE id = ?", (int(snapshot_id),)).fetchone()
            if not row:
                raise LookupError("Snapshot not found.")
            return {
                "label": row["snapshot_label"],
                "catalog": json.loads(row["catalog_json"]),
                "state": json.loads(row["state_json"]),
            }
        finally:
            conn.close()


def schedule_publish_or_archive(job_type, college_key, academic_year, execute_at, payload_obj=None):
    init_permanent_vault()
    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            now = _now_iso()
            conn.execute("""
                INSERT INTO scheduled_jobs (job_type, college_key, academic_year, execute_at, payload_json, status, created_at)
                VALUES (?, ?, ?, ?, ?, 'Scheduled', ?)
            """, (
                sanitize_text(job_type, 40),
                sanitize_text(college_key, 80),
                sanitize_text(academic_year or "2027-28", 20),
                sanitize_text(execute_at or now, 32),
                json.dumps(payload_obj or {}, ensure_ascii=False),
                now,
            ))
            _run_due_scheduled_jobs(conn)
            conn.commit()
            return get_staging_and_versioning_data()
        finally:
            conn.close()


def _run_due_scheduled_jobs(conn):
    now = _now_iso()
    due = conn.execute("SELECT * FROM scheduled_jobs WHERE status = 'Scheduled' AND execute_at <= ?", (now,)).fetchall()
    for job in due:
        jtype = job["job_type"]
        ck = job["college_key"]
        ay = job["academic_year"]
        if jtype == "archive_year":
            if ck.upper() == "ALL":
                conn.execute("UPDATE courses_master SET status = 'archived' WHERE academic_year = ?", (ay,))
            else:
                conn.execute("UPDATE courses_master SET status = 'archived' WHERE LOWER(college_key) = LOWER(?) AND academic_year = ?", (ck, ay))
        elif jtype == "publish_live":
            conn.execute("UPDATE colleges_master SET publish_status = 'live', academic_year = ? WHERE LOWER(college_key) = LOWER(?)", (ay, ck))
        conn.execute("UPDATE scheduled_jobs SET status = 'Executed' WHERE id = ?", (job["id"],))


def get_permanent_vault_file_path():
    init_permanent_vault()
    return os.path.abspath(_get_vault_db_path())




def force_reconcile_permanent_vault():
    """Re-syncs latest catalog.json and tickets.db into vcs_permanent_vault.db immediately."""
    init_permanent_vault()
    _, _, active_cat_path, _ = _get_writable_paths()
    cat_data = {}
    for p in (active_cat_path, REPO_CATALOG_PATH, r"C:\Projects\vasista-career-solutions\data\catalog.json", r"C:\Projects\shars\data\catalog.json"):
        if os.path.isfile(p):
            try:
                with open(p, "r", encoding="utf-8") as f:
                    cat_data = json.load(f)
                if cat_data:
                    break
            except Exception:
                pass
    if cat_data:
        persist_catalog_into_vault(cat_data)

    try:
        tix, _ = list_tickets(mobile=None)
        for t in tix:
            sync_ticket_into_crm(t)
    except Exception:
        pass


def get_permanent_vault_inspector(table_name="clients_crm", custom_sql=""):
    init_permanent_vault()
    db_file = os.path.abspath(_get_vault_db_path())
    db_size_kb = round(os.path.getsize(db_file) / 1024.0, 2) if os.path.isfile(db_file) else 0.0

    allowed_tables = [
        "clients_crm",
        "colleges_master",
        "courses_master",
        "crm_internal_notes",
        "routing_rules",
        "search_analytics",
        "staging_queue",
        "vault_snapshots",
        "scheduled_jobs",
    ]
    selected = table_name if table_name in allowed_tables else "clients_crm"

    with _VAULT_LOCK:
        conn = _connect_vault()
        try:
            table_counts = []
            for t in allowed_tables:
                cnt = conn.execute(f"SELECT COUNT(*) AS c FROM {t}").fetchone()["c"]
                table_counts.append({"table": t, "rows": int(cnt)})

            # Also include tickets count from tickets.db
            tix_list, _ = list_tickets(mobile=None)
            table_counts.append({"table": "tickets (live_sync)", "rows": len(tix_list)})

            columns = []
            rows = []
            query_error = ""

            sql_clean = str(custom_sql or "").strip()
            if sql_clean:
                if not re.match(r"^SELECT\b", sql_clean, flags=re.IGNORECASE) or ";" in sql_clean.rstrip(";"):
                    query_error = "Only single read-only SELECT statements are permitted in the Admin SQL Viewer."
                else:
                    try:
                        cur = conn.execute(sql_clean.rstrip(";"))
                        columns = [d[0] for d in (cur.description or [])]
                        rows = [dict(r) for r in cur.fetchmany(200)]
                    except Exception as qe:
                        query_error = str(qe)
            elif table_name == "tickets (live_sync)":
                columns = ["id", "ticket_code", "name", "mobile", "branch", "college", "course", "status", "counselor", "visit_date", "visit_slot", "updated_at"]
                rows = [{k: t.get(k, "") for k in columns} for t in tix_list[:200]]
                selected = "tickets (live_sync)"
            else:
                cur = conn.execute(f"SELECT * FROM {selected} ORDER BY rowid DESC LIMIT 200")
                columns = [d[0] for d in (cur.description or [])]
                rows = [dict(r) for r in cur.fetchall()]

            mirror_files = []
            for label, rel_p in (
                ("Colleges & Fees JSON Mirror", os.path.join(REPO_DATA_DIR, "catalog.json")),
                ("Portal Content & Audit JSON", os.path.join(REPO_DATA_DIR, "portal_state.json")),
                ("Live Tickets SQLite Store", os.path.join(REPO_DATA_DIR, "tickets.db")),
            ):
                abs_p = os.path.abspath(rel_p)
                exists = os.path.isfile(abs_p)
                sz = round(os.path.getsize(abs_p) / 1024.0, 2) if exists else 0.0
                mirror_files.append({"label": label, "path": abs_p, "exists": exists, "size_kb": sz})

            return {
                "db_file_path": db_file,
                "db_size_kb": db_size_kb,
                "mirror_files": mirror_files,
                "tables": table_counts,
                "active_table": selected,
                "columns": columns,
                "rows": rows,
                "query_error": query_error,
            }
        finally:
            conn.close()
