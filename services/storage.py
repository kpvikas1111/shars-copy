import hashlib
import json
import os
import re
import secrets
import shutil
import sqlite3
import tempfile
import urllib.request
from datetime import datetime

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SEED_DB_PATH = os.path.join(BASE_DIR, "data", "portal_state.json")
RUNTIME_DB_PATH = "/tmp/vasista_portal_state.json" if os.environ.get("VERCEL") else SEED_DB_PATH
VAULT_SEED_PATH = os.path.join(BASE_DIR, "vault_seed.json")

_VAULT_BASE = os.path.join(tempfile.gettempdir(), "vasista_master_vault") if os.environ.get("VERCEL") else os.path.join(BASE_DIR, "data")
VAULT_DB_PATH = os.path.join(_VAULT_BASE, "vasista_vault.db")
VAULT_SNAP_DIR = os.path.join(_VAULT_BASE, "snapshots")

DEFAULT_MASTER_PASS = os.environ.get("VASISTA_ADMIN_PASS", "7676")

ALL_PERMISSION_KEYS = [
    "view_tickets",
    "reply_tickets",
    "edit_colleges",
    "delete_colleges",
    "edit_prices",
    "use_ocr",
    "edit_settings",
    "view_logs",
    "manage_roles",
]


def now_str() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def mask_phone(phone: str) -> str:
    digits = re.sub(r"\D", "", str(phone or ""))
    if len(digits) >= 10:
        last10 = digits[-10:]
        return f"+91 {last10[:2]}****{last10[-4:]}"
    return "Hidden"


def safe_public_settings(settings: dict) -> dict:
    return {k: v for k, v in settings.items() if k not in {"master_password", "token_version"}}


def _num(val, default: float = 0.0) -> float:
    try:
        if val is None or val == "":
            return float(default)
        return float(str(val).replace(",", "").strip())
    except Exception:
        return float(default)


def to_bool(val, default: bool = True) -> bool:
    if val is None:
        return default
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)):
        return val != 0
    s = str(val).strip().lower()
    if s in {"false", "0", "no", "off", "hidden", "hide"}:
        return False
    if s in {"true", "1", "yes", "on", "visible", "show"}:
        return True
    return default


def parse_duration_years(raw_c: dict) -> int:
    for key in ("duration_years", "years", "duration"):
        val = raw_c.get(key)
        if val is not None and str(val).strip():
            m = re.search(r"(\d+)", str(val))
            if m:
                n = int(m.group(1))
                if 1 <= n <= 10:
                    return n
    return 4


def compute_course_metrics(course: dict) -> dict:
    return normalize_course(course)


def normalize_course(raw_c: dict, idx: int = 0, default_stream: str = "Engineering & Technology") -> dict:
    c = dict(raw_c or {})
    years = parse_duration_years(c)
    name = str(c.get("name") or c.get("course_name") or c.get("branch") or f"Course {idx + 1}").strip()
    stream = str(c.get("stream") or c.get("category") or default_stream).strip()
    quota = str(c.get("quota_type") or "Management Quota (2026-27 Structure)").strip()
    eligibility = str(c.get("eligibility") or "10+2 PCM (Min 45%)").strip()
    notes = str(c.get("notes") or "").strip()

    yr_fee = max(0, int(_num(c.get("year_wise_fee") if c.get("year_wise_fee") is not None else (c.get("annual_fee") or c.get("yearly_fee") or c.get("fee") or 0))))
    our_yr_fee = max(0, int(_num(c.get("our_year_wise_fee") if c.get("our_year_wise_fee") is not None else (c.get("our_annual_fee") if c.get("our_annual_fee") is not None else yr_fee))))
    tot_pkg = max(0, int(_num(c.get("total_package") if c.get("total_package") is not None else (c.get("package_fee") or c.get("regular_fee") or (yr_fee * years)))))
    our_pkg = max(0, int(_num(c.get("our_total_package") if c.get("our_total_package") is not None else (c.get("offer_fee") if c.get("offer_fee") is not None else (c.get("discounted_fee") if c.get("discounted_fee") is not None else (c.get("our_fee") if c.get("our_fee") is not None else (our_yr_fee * years)))))))

    disc_amt = max(0, tot_pkg - our_pkg)
    disc_pct = round((disc_amt / tot_pkg) * 100, 1) if tot_pkg > 0 else 0.0
    cid = str(c.get("id") or f"crs-{secrets.token_hex(3)}")

    return {
        "id": cid,
        "name": name,
        "course_name": name,
        "branch": name,
        "stream": stream,
        "category": stream,
        "quota_type": quota,
        "duration": f"{years} Years",
        "duration_years": years,
        "year_wise_fee": yr_fee,
        "annual_fee": yr_fee,
        "our_year_wise_fee": our_yr_fee,
        "our_annual_fee": our_yr_fee,
        "total_package": tot_pkg,
        "our_total_package": our_pkg,
        "offer_fee": our_pkg,
        "discount_amount": disc_amt,
        "discount_pct": disc_pct,
        "eligibility": eligibility,
        "notes": notes,
        "hidden": bool(c.get("hidden", False)),
    }


def normalize_college(raw_col: dict, idx: int = 0) -> dict:
    col = dict(raw_col or {})
    cid = str(col.get("id") or f"col-{secrets.token_hex(3)}")
    stream = str(col.get("stream") or col.get("category") or "Engineering").strip()
    courses = [normalize_course(c, i, stream) for i, c in enumerate(col.get("courses", []))]
    return {
        "id": cid,
        "name": str(col.get("name") or f"College {idx + 1}").strip(),
        "short_name": str(col.get("short_name") or "").strip(),
        "stream": stream,
        "category": stream,
        "academic_year": str(col.get("academic_year") or "2027-28").strip(),
        "location": str(col.get("location") or "Bengaluru").strip(),
        "accreditation": str(col.get("accreditation") or "").strip(),
        "rating": float(_num(col.get("rating"), 4.5)),
        "placement_highlight": str(col.get("placement_highlight") or "").strip(),
        "details": str(col.get("details") or col.get("description") or "").strip(),
        "description": str(col.get("description") or col.get("details") or "").strip(),
        "image_url": str(col.get("image_url") or col.get("photo") or "").strip(),
        "photo": str(col.get("photo") or col.get("image_url") or "").strip(),
        "visible": to_bool(col.get("visible"), default=True),
        "courses": courses,
    }


def default_roles_and_staff():
    roles = {
        "Super Admin": {k: True for k in ALL_PERMISSION_KEYS},
        "Admissions Counselor": {
            "view_tickets": True,
            "reply_tickets": True,
            "edit_colleges": False,
            "delete_colleges": False,
            "edit_prices": False,
            "use_ocr": False,
            "edit_settings": False,
            "view_logs": False,
            "manage_roles": False,
        },
        "Catalog & Fee Manager": {
            "view_tickets": False,
            "reply_tickets": False,
            "edit_colleges": True,
            "delete_colleges": False,
            "edit_prices": True,
            "use_ocr": True,
            "edit_settings": False,
            "view_logs": False,
            "manage_roles": False,
        },
    }
    staff = [
        {
            "username": "superadmin",
            "password": DEFAULT_MASTER_PASS,
            "full_name": "Director — Vasista Career Solutions",
            "role": "Super Admin",
            "branch": "All Branches",
            "active": True,
        }
    ]
    return roles, staff


def build_bms_college() -> dict:
    return normalize_college({
        "id": "col-bmsce",
        "name": "B.M.S. College of Engineering (BMSCE)",
        "short_name": "BMSCE",
        "stream": "Engineering",
        "location": "Bull Temple Road, Basavanagudi (Near Jayanagar Metro), Bengaluru — 560019",
        "accreditation": "NAAC A++ (3.83 CGPA) | NBA Accredited | Autonomous | VTU Affiliated (Est. 1946)",
        "details": "Autonomous premier engineering institution near Jayanagar & Basavanagudi. Direct Management & Merit Quota assistance available.",
        "visible": True,
        "courses": [
            {"id": "c-bms-1", "name": "B.E. Computer Science & Engineering (CSE)", "duration_years": 4, "year_wise_fee": 245000, "our_year_wise_fee": 245000, "total_package": 1180000, "our_total_package": 980000},
            {"id": "c-bms-2", "name": "B.E. Artificial Intelligence & Machine Learning (AI & ML)", "duration_years": 4, "year_wise_fee": 235000, "our_year_wise_fee": 235000, "total_package": 1120000, "our_total_package": 930000},
            {"id": "c-bms-3", "name": "B.E. Information Science & Engineering (ISE)", "duration_years": 4, "year_wise_fee": 215000, "our_year_wise_fee": 215000, "total_package": 1040000, "our_total_package": 860000},
            {"id": "c-bms-4", "name": "B.E. Electronics & Communication Engineering (ECE)", "duration_years": 4, "year_wise_fee": 185000, "our_year_wise_fee": 185000, "total_package": 890000, "our_total_package": 740000},
            {"id": "c-bms-5", "name": "B.E. Mechanical & Aerospace Engineering", "duration_years": 4, "year_wise_fee": 145000, "our_year_wise_fee": 145000, "total_package": 720000, "our_total_package": 580000},
        ],
    })


def default_state() -> dict:
    roles, staff = default_roles_and_staff()
    return {
        "settings": {
            "consultancy_name": "Vasista Career Solutions",
            "tagline": "Direct Management Quota & Merit Fee Consultancy — Bengaluru",
            "hero_title": "Transparent College Fees & Admissions Guidance",
            "hero_subtitle": "Compare official annual fees against Vasista Career Solutions packages across top Bengaluru colleges.",
            "theme": "editorial",
            "whatsapp_number": "+91 8431825871",
            "office_jayanagar": "Near Dosa Camp, Jayanagara Metro Station, 4th Block, Jayanagar, Bengaluru, Karnataka — 560011",
            "office_jayanagar_hours": "Monday – Saturday, 9:30 AM to 7:00 PM",
            "office_sanjaynagar": "80 Feet Road, Sanjay Nagara, RMV 2nd Stage, Bengaluru, Karnataka — 560094",
            "office_sanjaynagar_hours": "Monday – Saturday, 9:30 AM to 7:00 PM",
            "mask_student_pii": False,
            "session_hours": 12,
            "token_version": 1,
            "master_password": DEFAULT_MASTER_PASS,
        },
        "colleges": [build_bms_college()],
        "roles": roles,
        "staff": staff,
        "tickets": [],
        "logs": [
            {"time": now_str(), "actor": "system", "role": "System", "action": "INIT", "detail": "Vasista Career Solutions portal initialized"}
        ],
    }


def load_state() -> dict:
    if os.environ.get("VERCEL") and not os.path.exists(RUNTIME_DB_PATH) and os.path.exists(SEED_DB_PATH):
        try:
            shutil.copyfile(SEED_DB_PATH, RUNTIME_DB_PATH)
        except Exception:
            pass

    if not os.path.exists(RUNTIME_DB_PATH):
        state = default_state()
        save_state(state)
        return state

    try:
        with open(RUNTIME_DB_PATH, "r", encoding="utf-8-sig") as f:
            state = json.load(f)
    except Exception:
        state = default_state()
        save_state(state)
        return state

    changed = False
    base = default_state()
    if not isinstance(state.get("settings"), dict):
        state["settings"] = base["settings"]
        changed = True
    else:
        for k, v in base["settings"].items():
            if k not in state["settings"] or state["settings"][k] in (None, ""):
                state["settings"][k] = v
                changed = True

    if not isinstance(state.get("colleges"), list):
        state["colleges"] = base["colleges"]
        changed = True

    default_roles, default_staff = default_roles_and_staff()
    if not isinstance(state.get("roles"), dict) or "Super Admin" not in state["roles"]:
        state["roles"] = default_roles
        changed = True
    else:
        for r_name, r_perms in state["roles"].items():
            for pk in ALL_PERMISSION_KEYS:
                if pk not in r_perms:
                    r_perms[pk] = (r_name == "Super Admin")
                    changed = True

    if not isinstance(state.get("staff"), list) or len(state["staff"]) == 0:
        state["staff"] = default_staff
        changed = True
    else:
        for s in state["staff"]:
            if "branch" not in s:
                s["branch"] = "All Branches"
                changed = True
            if "active" not in s:
                s["active"] = True
                changed = True

    for t in state.setdefault("tickets", []):
        if "assigned_to" not in t:
            t["assigned_to"] = "Unassigned"
            changed = True
        if "updated_at" not in t:
            t["updated_at"] = t.get("replied_at") or t.get("created_at") or now_str()
            changed = True

    state.setdefault("logs", [])
    if changed:
        save_state(state)
    return state


def save_state(state: dict) -> None:
    os.makedirs(os.path.dirname(RUNTIME_DB_PATH), exist_ok=True)
    with open(RUNTIME_DB_PATH, "w", encoding="utf-8") as f:
        json.dump(state, f, indent=2, ensure_ascii=False)


def append_log(state: dict, actor: str, action: str, detail: str, role: str = "Staff") -> None:
    state.setdefault("logs", []).insert(0, {
        "time": now_str(),
        "actor": actor,
        "role": role,
        "action": action,
        "detail": detail,
    })
    state["logs"] = state["logs"][:300]


# --- Optional Upstash KV + SQLite Vault Storage ---
def kv_creds():
    url = (os.environ.get("KV_REST_API_URL") or os.environ.get("UPSTASH_REDIS_REST_URL") or "").strip().rstrip("/")
    tok = (os.environ.get("KV_REST_API_TOKEN") or os.environ.get("UPSTASH_REDIS_REST_TOKEN") or "").strip()
    return url, tok


def kv_pull():
    url, tok = kv_creds()
    if not url or not tok:
        return None
    try:
        req = urllib.request.Request(f"{url}/get/vasista_master_vault_v1", headers={"Authorization": f"Bearer {tok}"})
        with urllib.request.urlopen(req, timeout=4) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            raw = body.get("result")
            if raw:
                parsed = json.loads(raw) if isinstance(raw, str) else raw
                if isinstance(parsed, list) and len(parsed) > 0:
                    return parsed
    except Exception:
        pass
    return None


def kv_push(colleges: list) -> bool:
    url, tok = kv_creds()
    if not url or not tok:
        return False
    try:
        payload = json.dumps(colleges, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(
            f"{url}/set/vasista_master_vault_v1",
            data=payload,
            method="POST",
            headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=4) as resp:
            return resp.status < 300
    except Exception:
        return False


def _init_vault_db():
    os.makedirs(VAULT_SNAP_DIR, exist_ok=True)
    with sqlite3.connect(VAULT_DB_PATH) as conn:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS vault_store (id INTEGER PRIMARY KEY CHECK (id = 1), colleges_json TEXT NOT NULL, updated_at TEXT NOT NULL)"
        )


def load_vault_colleges() -> list:
    _init_vault_db()
    kv_cols = kv_pull()
    if kv_cols:
        return [normalize_college(c, i) for i, c in enumerate(kv_cols)]

    with sqlite3.connect(VAULT_DB_PATH) as conn:
        row = conn.execute("SELECT colleges_json FROM vault_store WHERE id = 1").fetchone()
        if row:
            try:
                parsed = json.loads(row[0])
                if isinstance(parsed, list) and parsed:
                    return [normalize_college(c, i) for i, c in enumerate(parsed)]
            except Exception:
                pass

    if os.path.exists(VAULT_SEED_PATH):
        try:
            with open(VAULT_SEED_PATH, "r", encoding="utf-8-sig") as f:
                seed = json.load(f)
            cols = seed.get("colleges", []) if isinstance(seed, dict) else []
            if cols:
                norm = [normalize_college(c, i) for i, c in enumerate(cols)]
                save_vault_colleges(norm, reason="Seeded from vault_seed.json", push_site=False)
                return norm
        except Exception:
            pass

    state_cols = load_state().get("colleges", [])
    norm = [normalize_college(c, i) for i, c in enumerate(state_cols)]
    save_vault_colleges(norm, reason="Seeded from portal state", push_site=False)
    return norm


def visible_projection(vault_cols: list) -> list:
    out = []
    for col in vault_cols:
        if not to_bool(col.get("visible"), default=True):
            continue
        c_copy = dict(col)
        c_copy["courses"] = [crs for crs in col.get("courses", []) if not to_bool(crs.get("hidden"), default=False)]
        out.append(c_copy)
    return out


def save_vault_colleges(colleges: list, reason: str = "Manual Save", push_site: bool = True) -> dict:
    _init_vault_db()
    norm = [normalize_college(c, i) for i, c in enumerate(colleges)]
    now = now_str()
    payload_str = json.dumps(norm, indent=2, ensure_ascii=False)
    with sqlite3.connect(VAULT_DB_PATH) as conn:
        conn.execute(
            "INSERT OR REPLACE INTO vault_store (id, colleges_json, updated_at) VALUES (1, ?, ?)",
            (payload_str, now),
        )

    snap_name = f"snap_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
    snap_path = os.path.join(VAULT_SNAP_DIR, snap_name)
    with open(snap_path, "w", encoding="utf-8") as f:
        json.dump({"updated_at": now, "reason": reason, "colleges": norm}, f, indent=2, ensure_ascii=False)

    # Keep latest 25 snapshots
    snaps = sorted([s for s in os.listdir(VAULT_SNAP_DIR) if s.endswith(".json")], reverse=True)
    for old in snaps[25:]:
        try:
            os.remove(os.path.join(VAULT_SNAP_DIR, old))
        except Exception:
            pass

    if not os.environ.get("VERCEL"):
        v_hash = hashlib.sha256(payload_str.encode("utf-8")).hexdigest()[:16]
        with open(VAULT_SEED_PATH, "w", encoding="utf-8") as f:
            json.dump({
                "updated_ts": datetime.now().timestamp(),
                "last_synced": now,
                "reason": reason,
                "vault_hash": v_hash,
                "total_colleges": len(norm),
                "visible_colleges": len([c for c in norm if c.get("visible", True)]),
                "colleges": norm,
            }, f, indent=2, ensure_ascii=False)

    if push_site:
        state = load_state()
        state["colleges"] = visible_projection(norm)
        save_state(state)

    kv_ok = kv_push(norm)
    return {"colleges": norm, "kv_synced": kv_ok, "updated_at": now}


def list_snapshots() -> list:
    _init_vault_db()
    snaps = []
    for fname in sorted(os.listdir(VAULT_SNAP_DIR), reverse=True)[:20]:
        if not fname.endswith(".json"):
            continue
        fpath = os.path.join(VAULT_SNAP_DIR, fname)
        try:
            with open(fpath, "r", encoding="utf-8") as f:
                data = json.load(f)
            snaps.append({
                "file": fname,
                "updated_at": data.get("updated_at", ""),
                "reason": data.get("reason", "Snapshot"),
                "count": len(data.get("colleges", [])),
            })
        except Exception:
            pass
    return snaps


def restore_snapshot(fname: str):
    safe_name = os.path.basename(str(fname or ""))
    fpath = os.path.join(VAULT_SNAP_DIR, safe_name)
    if not safe_name.endswith(".json") or not os.path.exists(fpath):
        return None
    with open(fpath, "r", encoding="utf-8") as f:
        data = json.load(f)
    cols = data.get("colleges", [])
    return save_vault_colleges(cols, reason=f"Restored {safe_name}")
