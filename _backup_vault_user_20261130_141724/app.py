import difflib
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import threading
import time
import webbrowser
from datetime import datetime
from urllib.parse import quote
from flask import Flask, jsonify, render_template, request

app = Flask(__name__)
SECRET_KEY = os.environ.get("VASISTA_SECRET", "vasista-career-solutions-hmac-2026")
DEFAULT_MASTER_PASS = os.environ.get("VASISTA_ADMIN_PASS", "7676")

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
SEED_DB_PATH = os.path.join(BASE_DIR, "data", "portal_state.json")
RUNTIME_DB_PATH = "/tmp/vasista_portal_state.json" if os.environ.get("VERCEL") else SEED_DB_PATH

ALL_PERMISSION_KEYS = [
    "view_tickets",
    "reply_tickets",
    "edit_colleges",
    "delete_colleges",
    "edit_prices",
    "use_ocr",
    "edit_settings",
    "view_logs",
    "manage_roles"
]


def now_str():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def mask_phone(phone: str) -> str:
    digits = re.sub(r"\D", "", str(phone or ""))
    if len(digits) >= 10:
        last10 = digits[-10:]
        return f"+91 {last10[:2]}****{last10[-4:]}"
    return "Hidden"


def compute_course_metrics(course: dict) -> dict:
    yr_fee = max(0, int(float(course.get("year_wise_fee", 0) or 0)))
    reg_pkg = max(0, int(float(course.get("total_package", 0) or 0)))
    our_pkg = max(0, int(float(course.get("our_total_package", 0) or 0)))
    if reg_pkg < our_pkg:
        reg_pkg = our_pkg
    disc_amt = max(0, reg_pkg - our_pkg)
    disc_pct = round((disc_amt / reg_pkg) * 100, 1) if reg_pkg > 0 else 0.0
    return {
        "id": course.get("id") or f"crs-{secrets.token_hex(3)}",
        "name": str(course.get("name", "Course")).strip(),
        "duration": str(course.get("duration", "4 Years")).strip(),
        "year_wise_fee": yr_fee,
        "total_package": reg_pkg,
        "our_total_package": our_pkg,
        "discount_pct": disc_pct,
        "discount_amount": disc_amt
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
            "manage_roles": False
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
            "manage_roles": False
        }
    }
    staff = [
        {
            "username": "superadmin",
            "password": DEFAULT_MASTER_PASS,
            "full_name": "Director — Vasista Career Solutions",
            "role": "Super Admin",
            "branch": "All Branches",
            "active": True
        }
    ]
    return roles, staff


def build_bms_college() -> dict:
    return {
        "id": "col-bmsce",
        "name": "B.M.S. College of Engineering (BMSCE)",
        "stream": "Engineering",
        "location": "Bull Temple Road, Basavanagudi (Near Jayanagar Metro), Bengaluru — 560019",
        "accreditation": "NAAC A++ (3.83 CGPA) | NBA Accredited | Autonomous | VTU Affiliated (Est. 1946)",
        "details": "Autonomous premier engineering institution centrally located near Jayanagar & Basavanagudi. 96%+ CSE/ISE placement track record with 350+ recruiters including Microsoft, Amazon, Goldman Sachs & Cisco. Direct Management & Merit Quota assistance available.",
        "photo": "https://images.unsplash.com/photo-1541339907198-e08756dedf3f?auto=format&fit=crop&w=900&q=80",
        "visible": True,
        "courses": [
            compute_course_metrics({"id": "c-bms-1", "name": "B.E. Computer Science & Engineering (CSE)", "duration": "4 Years", "year_wise_fee": 245000, "total_package": 1180000, "our_total_package": 980000}),
            compute_course_metrics({"id": "c-bms-2", "name": "B.E. Artificial Intelligence & Machine Learning (AI & ML)", "duration": "4 Years", "year_wise_fee": 235000, "total_package": 1120000, "our_total_package": 930000}),
            compute_course_metrics({"id": "c-bms-3", "name": "B.E. Information Science & Engineering (ISE)", "duration": "4 Years", "year_wise_fee": 215000, "total_package": 1040000, "our_total_package": 860000}),
            compute_course_metrics({"id": "c-bms-4", "name": "B.E. Electronics & Communication Engineering (ECE)", "duration": "4 Years", "year_wise_fee": 185000, "total_package": 890000, "our_total_package": 740000}),
            compute_course_metrics({"id": "c-bms-5", "name": "B.E. Mechanical & Aerospace Engineering", "duration": "4 Years", "year_wise_fee": 145000, "total_package": 720000, "our_total_package": 580000})
        ]
    }


def default_state() -> dict:
    roles, staff = default_roles_and_staff()
    colleges = [
        build_bms_college(),
        {
            "id": "col-rvce",
            "name": "R.V. College of Engineering (RVCE)",
            "stream": "Engineering",
            "location": "Mysore Road, Bengaluru",
            "accreditation": "NAAC A+ | Autonomous | VTU Affiliated",
            "details": "Premier autonomous engineering institution in Bengaluru with industry-sponsored R&D labs.",
            "photo": "https://images.unsplash.com/photo-1562774053-701939374585?auto=format&fit=crop&w=900&q=80",
            "visible": False,
            "courses": [
                compute_course_metrics({"id": "c-rv-1", "name": "B.E. Computer Science & Engineering", "duration": "4 Years", "year_wise_fee": 275000, "total_package": 1350000, "our_total_package": 1100000})
            ]
        },
        {
            "id": "col-kims",
            "name": "Kempegowda Institute of Medical Sciences (KIMS)",
            "stream": "Medical",
            "location": "Banashankari 2nd Stage, Bengaluru",
            "accreditation": "NMC Approved | RGUHS Affiliated",
            "details": "Renowned medical college and teaching hospital offering comprehensive clinical exposure.",
            "photo": "https://images.unsplash.com/photo-1519494026892-80bbd2d6fd0d?auto=format&fit=crop&w=900&q=80",
            "visible": False,
            "courses": [
                compute_course_metrics({"id": "c-kims-1", "name": "MBBS (Bachelor of Medicine & Surgery)", "duration": "5.5 Years", "year_wise_fee": 1150000, "total_package": 6200000, "our_total_package": 5450000})
            ]
        }
    ]

    return {
        "settings": {
            "consultancy_name": "Vasista Career Solutions",
            "tagline": "Direct Management Quota & Merit Fee Consultancy — Bengaluru",
            "hero_title": "Partner Colleges & Fee Structures",
            "hero_subtitle": "Click any institution card to inspect Year-Wise Fees, Regular vs. Our Total Package, Course-Wise Discount %, and interactive Savings Graph.",
            "theme": "premium",
            "whatsapp_number": "+91 8431825871",
            "office_jayanagar": "Near Dosa Camp, Jayanagara Metro Station, 4th Block, Jayanagar, Bengaluru, Karnataka — 560011",
            "office_jayanagar_hours": "Monday – Saturday, 9:30 AM to 7:00 PM",
            "office_sanjaynagar": "80 Feet Road, Sanjay Nagara, RMV 2nd Stage, Bengaluru, Karnataka — 560094",
            "office_sanjaynagar_hours": "Monday – Saturday, 9:30 AM to 7:00 PM",
            "mask_student_pii": False,
            "session_hours": 12,
            "token_version": 1,
            "master_password": DEFAULT_MASTER_PASS
        },
        "colleges": colleges,
        "roles": roles,
        "staff": staff,
        "tickets": [],
        "logs": [
            {"time": now_str(), "actor": "system", "role": "System", "action": "INIT", "detail": "Vasista Career Solutions Modular Admin & Live Ticket Portal initialized"}
        ]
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
    if "settings" not in state or not isinstance(state["settings"], dict):
        state["settings"] = base["settings"]
        changed = True
    else:
        for k, v in base["settings"].items():
            if k not in state["settings"] or state["settings"][k] in (None, ""):
                state["settings"][k] = v
                changed = True

    if "colleges" not in state or not isinstance(state["colleges"], list):
        state["colleges"] = base["colleges"]
        changed = True

    default_roles, default_staff = default_roles_and_staff()
    if "roles" not in state or not isinstance(state["roles"], dict) or "Super Admin" not in state["roles"]:
        state["roles"] = default_roles
        changed = True
    else:
        for r_name, r_perms in state["roles"].items():
            for pk in ALL_PERMISSION_KEYS:
                if pk not in r_perms:
                    r_perms[pk] = (r_name == "Super Admin")
                    changed = True

    if "staff" not in state or not isinstance(state["staff"], list) or len(state["staff"]) == 0:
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


def save_state(state: dict):
    os.makedirs(os.path.dirname(RUNTIME_DB_PATH), exist_ok=True)
    with open(RUNTIME_DB_PATH, "w", encoding="utf-8") as f:
        json.dump(state, f, indent=2, ensure_ascii=False)


def append_log(state: dict, actor: str, action: str, detail: str, role: str = "Staff"):
    state.setdefault("logs", []).insert(0, {
        "time": now_str(),
        "actor": actor,
        "role": role,
        "action": action,
        "detail": detail
    })
    state["logs"] = state["logs"][:300]


def make_token(username: str, role: str, state: dict) -> str:
    hrs = max(1, int(state.get("settings", {}).get("session_hours", 12)))
    ver = int(state.get("settings", {}).get("token_version", 1))
    exp = int(time.time()) + hrs * 3600
    payload = f"{username}|{role}|{exp}|{ver}"
    sig = hmac.new(SECRET_KEY.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{payload}|{sig}"


def verify_token(token: str, state: dict = None):
    if not token:
        return None
    parts = token.split("|")
    if len(parts) != 5:
        return None
    username, role, exp_str, ver_str, sig = parts
    try:
        if int(exp_str) < int(time.time()):
            return None
    except ValueError:
        return None
    expected = hmac.new(SECRET_KEY.encode("utf-8"), f"{username}|{role}|{exp_str}|{ver_str}".encode("utf-8"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    if state is not None:
        cur_ver = int(state.get("settings", {}).get("token_version", 1))
        if int(ver_str) != cur_ver:
            return None
    return {"username": username, "role": role}


def require_permission(perm: str):
    token = request.headers.get("X-Admin-Token", "")
    state = load_state()
    user = verify_token(token, state)
    if not user:
        return None, None, (jsonify({"error": "Unauthorized or revoked session. Please sign in again."}), 401)
    role_perms = state.get("roles", {}).get(user["role"], {})
    if user["role"] == "Super Admin" or role_perms.get(perm):
        return user, state, None
    return None, None, (jsonify({"error": f"Access denied: your role lacks '{perm}' permission."}), 403)


@app.after_request
def add_security_headers(resp):
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "SAMEORIGIN"
    resp.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return resp


def safe_public_settings(settings: dict) -> dict:
    return {k: v for k, v in settings.items() if k not in {"master_password", "token_version"}}


# ==============================================================================
# PUBLIC ROUTES
# ==============================================================================
@app.route("/")
def index():
    state = load_state()
    public_colleges = [c for c in state.get("colleges", []) if c.get("visible", True)]
    return render_template(
        "index.html",
        settings=safe_public_settings(state["settings"]),
        colleges=public_colleges
    )


@app.route("/api/public/state", methods=["GET"])
def api_public_state():
    state = load_state()
    public_colleges = [c for c in state.get("colleges", []) if c.get("visible", True)]
    return jsonify({
        "settings": safe_public_settings(state["settings"]),
        "colleges": public_colleges
    })


# ==============================================================================
# STUDENT OFFICE-VISIT TICKETS & REAL-TIME POP-UP SYNC
# ==============================================================================
@app.route("/api/tickets", methods=["POST"])
def create_ticket():
    data = request.get_json(silent=True) or {}
    name = str(data.get("name", "")).strip()[:80]
    pct_raw = str(data.get("percentage", "")).replace("%", "").strip()
    phone_digits = re.sub(r"\D", "", str(data.get("phone", "")))
    if phone_digits.startswith("91") and len(phone_digits) == 12:
        phone_digits = phone_digits[2:]

    branch = str(data.get("branch", "Jayanagar Metro Station (Near Dosa Camp) — 560011")).strip()[:120]
    interest = str(data.get("interest", "B.M.S. College of Engineering (BMSCE)")).strip()[:120]

    if len(name) < 2:
        return jsonify({"error": "Please enter the student's full name (minimum 2 characters)."}), 400
    try:
        pct_val = float(pct_raw)
        if pct_val < 35.0 or pct_val > 100.0:
            return jsonify({"error": "Student percentage must be between 35% and 100%."}), 400
    except ValueError:
        return jsonify({"error": "Please enter a valid numeric percentage (e.g., 85.5)."}), 400

    if len(phone_digits) != 10 or phone_digits[0] not in "6789":
        return jsonify({"error": "Please enter a valid 10-digit Indian mobile number."}), 400

    state = load_state()
    existing_nums = [int(t["id"].split("-")[-1]) for t in state.get("tickets", []) if t.get("id", "").split("-")[-1].isdigit()]
    next_num = (max(existing_nums) + 1) if existing_nums else 1001
    tkt_id = f"TKT-2026-{next_num}"
    formatted_phone = f"+91 {phone_digits}"
    formatted_pct = f"{pct_val:g}%"
    ts = now_str()

    ticket = {
        "id": tkt_id,
        "name": name,
        "percentage": formatted_pct,
        "phone": formatted_phone,
        "branch": branch,
        "interest": interest,
        "status": "Open",
        "assigned_to": "Unassigned",
        "created_at": ts,
        "updated_at": ts,
        "admin_reply": "",
        "visit_timing": "",
        "replied_at": "",
        "replied_by": ""
    }
    state.setdefault("tickets", []).insert(0, ticket)
    append_log(state, "student", "TICKET_CREATED", f"{tkt_id} by {name} ({formatted_pct}) -> {branch}", "Student")
    save_state(state)
    return jsonify({"ticket": ticket})


@app.route("/api/tickets/lookup", methods=["POST"])
def lookup_tickets():
    data = request.get_json(silent=True) or {}
    ids = {str(x).strip().upper() for x in data.get("ticket_ids", []) if str(x).strip()}
    query_str = str(data.get("query", "") or data.get("phone", "")).strip()
    query_upper = query_str.upper()
    query_digits = re.sub(r"\D", "", query_str)
    if query_digits.startswith("91") and len(query_digits) == 12:
        query_digits = query_digits[2:]

    state = load_state()
    matched = []
    for t in state.get("tickets", []):
        tid_up = str(t.get("id", "")).upper()
        t_digits = re.sub(r"\D", "", str(t.get("phone", "")))
        if t_digits.startswith("91") and len(t_digits) == 12:
            t_digits = t_digits[2:]

        by_saved_id = tid_up in ids
        by_query_id = bool(query_upper) and (query_upper == tid_up or (len(query_upper) >= 4 and query_upper in tid_up))
        by_query_phone = len(query_digits) >= 6 and query_digits in t_digits
        if by_saved_id or by_query_id or by_query_phone:
            matched.append(t)

    return jsonify({"tickets": matched})


# ==============================================================================
# ADMIN AUTHENTICATION, MODULAR DASHBOARD & SECURITY
# ==============================================================================
@app.route("/api/admin/login", methods=["POST"])
def admin_login():
    data = request.get_json(silent=True) or {}
    raw_user = str(data.get("username", "")).strip()
    norm_user = re.sub(r"[\s_\-]+", "", raw_user.lower())
    password = str(data.get("password", "")).strip()

    state = load_state()
    master_pwd = state.get("settings", {}).get("master_password") or DEFAULT_MASTER_PASS

    if password == master_pwd and norm_user in {"", "superadmin", "admin", "vasista", "vasistacareersolutions", "director"}:
        perms = state.get("roles", {}).get("Super Admin", {k: True for k in ALL_PERMISSION_KEYS})
        token = make_token("superadmin", "Super Admin", state)
        append_log(state, "superadmin", "LOGIN", "Authenticated as Super Admin", "Super Admin")
        save_state(state)
        return jsonify({
            "token": token,
            "user": {
                "username": "superadmin",
                "full_name": "Director — Vasista Career Solutions",
                "role": "Super Admin",
                "permissions": perms
            }
        })

    for member in state.get("staff", []):
        if not member.get("active", True):
            continue
        m_user = re.sub(r"[\s_\-]+", "", str(member.get("username", "")).lower())
        m_name = re.sub(r"[\s_\-]+", "", str(member.get("full_name", "")).lower())
        if (norm_user == m_user or (norm_user and norm_user == m_name)) and member.get("password") == password:
            role = member.get("role", "Admissions Counselor")
            perms = state.get("roles", {}).get(role, {})
            token = make_token(member["username"], role, state)
            append_log(state, member["username"], "LOGIN", f"Authenticated as {role}", role)
            save_state(state)
            return jsonify({
                "token": token,
                "user": {
                    "username": member["username"],
                    "full_name": member.get("full_name", member["username"]),
                    "role": role,
                    "permissions": perms
                }
            })

    return jsonify({"error": "Invalid credentials or suspended account. Use 'superadmin' and your admin password."}), 401


@app.route("/api/admin/dashboard", methods=["GET"])
def admin_dashboard():
    token = request.headers.get("X-Admin-Token", "")
    state = load_state()
    user = verify_token(token, state)
    if not user:
        return jsonify({"error": "Unauthorized or expired session"}), 401

    is_super = (user["role"] == "Super Admin")
    role_perms = state.get("roles", {}).get(user["role"], {})
    if is_super:
        role_perms = {k: True for k in ALL_PERMISSION_KEYS}

    should_mask = bool(state["settings"].get("mask_student_pii", False)) and not is_super
    tickets_out = []
    if is_super or role_perms.get("view_tickets") or role_perms.get("reply_tickets"):
        for t in state.get("tickets", []):
            t_copy = dict(t)
            if should_mask:
                t_copy["phone"] = mask_phone(t_copy.get("phone", ""))
            tickets_out.append(t_copy)

    safe_staff = [
        {
            "username": s["username"],
            "full_name": s["full_name"],
            "role": s["role"],
            "branch": s.get("branch", "All Branches"),
            "active": s.get("active", True)
        }
        for s in state.get("staff", [])
    ]

    return jsonify({
        "user": {"username": user["username"], "role": user["role"], "permissions": role_perms},
        "settings": safe_public_settings(state["settings"]),
        "colleges": state["colleges"],
        "tickets": tickets_out,
        "roles": state["roles"] if (is_super or role_perms.get("manage_roles")) else {},
        "staff": safe_staff,
        "logs": state["logs"] if (is_super or role_perms.get("view_logs")) else []
    })


@app.route("/api/admin/settings", methods=["POST"])
def update_settings():
    user, state, err = require_permission("edit_settings")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    editable_keys = [
        "theme", "consultancy_name", "tagline", "hero_title", "hero_subtitle",
        "whatsapp_number", "office_jayanagar", "office_jayanagar_hours",
        "office_sanjaynagar", "office_sanjaynagar_hours"
    ]
    updated_fields = []
    for key in editable_keys:
        if key in data and str(data[key]).strip():
            state["settings"][key] = str(data[key]).strip()
            updated_fields.append(key)

    append_log(state, user["username"], "SETTINGS_UPDATED", f"Updated: {', '.join(updated_fields)}", user["role"])
    save_state(state)
    return jsonify({"settings": safe_public_settings(state["settings"])})


@app.route("/api/admin/security", methods=["POST"])
def update_security():
    user, state, err = require_permission("manage_roles")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    actions_taken = []

    if "mask_student_pii" in data:
        state["settings"]["mask_student_pii"] = bool(data["mask_student_pii"])
        actions_taken.append(f"PII_Mask={state['settings']['mask_student_pii']}")

    if "session_hours" in data:
        hrs = max(1, min(72, int(data["session_hours"])))
        state["settings"]["session_hours"] = hrs
        actions_taken.append(f"SessionHours={hrs}h")

    new_master = str(data.get("new_master_password", "")).strip()
    if new_master:
        if len(new_master) < 6:
            return jsonify({"error": "New Master Admin password must be at least 6 characters."}), 400
        state["settings"]["master_password"] = new_master
        for s in state.get("staff", []):
            if s.get("username") == "superadmin":
                s["password"] = new_master
        actions_taken.append("MasterPasswordRotated")

    new_token = None
    if data.get("revoke_all_sessions"):
        state["settings"]["token_version"] = int(state["settings"].get("token_version", 1)) + 1
        new_token = make_token(user["username"], user["role"], state)
        actions_taken.append("AllSessionsRevoked")

    append_log(state, user["username"], "SECURITY_UPDATED", ", ".join(actions_taken) or "Security check", user["role"])
    save_state(state)
    return jsonify({"settings": safe_public_settings(state["settings"]), "new_token": new_token})


@app.route("/api/admin/export", methods=["GET"])
def export_backup():
    user, state, err = require_permission("manage_roles")
    if err:
        return err
    clean_export = dict(state)
    clean_export["settings"] = safe_public_settings(state["settings"])
    clean_export["staff"] = [
        {k: v for k, v in s.items() if k != "password"} for s in state.get("staff", [])
    ]
    append_log(state, user["username"], "BACKUP_EXPORTED", "Downloaded portal JSON snapshot", user["role"])
    save_state(state)
    return jsonify(clean_export)


# ==============================================================================
# COLLEGES & COURSES CRUD
# ==============================================================================
@app.route("/api/admin/colleges", methods=["POST"])
def add_or_update_college():
    user, state, err = require_permission("edit_colleges")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    cid = data.get("id")
    courses_raw = data.get("courses", [])
    courses = [compute_course_metrics(c) for c in courses_raw] if courses_raw else []

    if cid:
        for col in state["colleges"]:
            if col["id"] == cid:
                col["name"] = str(data.get("name", col["name"])).strip()
                col["stream"] = str(data.get("stream", col["stream"])).strip()
                col["location"] = str(data.get("location", col["location"])).strip()
                col["accreditation"] = str(data.get("accreditation", col["accreditation"])).strip()
                col["details"] = str(data.get("details", col["details"])).strip()
                if data.get("photo"):
                    col["photo"] = str(data["photo"]).strip()
                if "visible" in data:
                    col["visible"] = bool(data["visible"])
                if courses:
                    col["courses"] = courses
                append_log(state, user["username"], "COLLEGE_EDITED", f"Updated {col['name']} (visible={col['visible']})", user["role"])
                save_state(state)
                return jsonify({"college": col})
        return jsonify({"error": "College not found"}), 404

    new_col = {
        "id": f"col-{secrets.token_hex(3)}",
        "name": str(data.get("name", "New Institution")).strip(),
        "stream": str(data.get("stream", "Engineering")).strip(),
        "location": str(data.get("location", "Bengaluru")).strip(),
        "accreditation": str(data.get("accreditation", "UGC / AICTE Approved")).strip(),
        "details": str(data.get("details", "Direct management and merit quota seat assistance.")).strip(),
        "photo": str(data.get("photo") or "https://images.unsplash.com/photo-1562774053-701939374585?auto=format&fit=crop&w=900&q=80").strip(),
        "visible": bool(data.get("visible", True)),
        "courses": courses or [
            compute_course_metrics({"name": "Standard Degree Program", "duration": "4 Years", "year_wise_fee": 150000, "total_package": 700000, "our_total_package": 580000})
        ]
    }
    state["colleges"].append(new_col)
    append_log(state, user["username"], "COLLEGE_ADDED", f"Added {new_col['name']} ({new_col['stream']})", user["role"])
    save_state(state)
    return jsonify({"college": new_col})


@app.route("/api/admin/colleges/<cid>/toggle", methods=["POST"])
def toggle_college_visibility(cid):
    user, state, err = require_permission("edit_colleges")
    if err:
        return err
    for col in state["colleges"]:
        if col["id"] == cid:
            col["visible"] = not col.get("visible", True)
            append_log(state, user["username"], "VISIBILITY_TOGGLED", f"{col['name']} -> {'Shown' if col['visible'] else 'Hidden'}", user["role"])
            save_state(state)
            return jsonify({"college": col})
    return jsonify({"error": "College not found"}), 404


@app.route("/api/admin/colleges/<cid>", methods=["DELETE"])
def delete_college(cid):
    user, state, err = require_permission("delete_colleges")
    if err:
        return err
    before = len(state["colleges"])
    removed_name = next((c["name"] for c in state["colleges"] if c["id"] == cid), cid)
    state["colleges"] = [c for c in state["colleges"] if c["id"] != cid]
    if len(state["colleges"]) == before:
        return jsonify({"error": "College not found"}), 404
    append_log(state, user["username"], "COLLEGE_DELETED", f"Deleted {removed_name}", user["role"])
    save_state(state)
    return jsonify({"deleted": cid})


@app.route("/api/admin/colleges/<cid>/courses", methods=["POST"])
def save_college_courses(cid):
    user, state, err = require_permission("edit_prices")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    courses_raw = data.get("courses", [])
    for col in state["colleges"]:
        if col["id"] == cid:
            col["courses"] = [compute_course_metrics(c) for c in courses_raw]
            append_log(state, user["username"], "PRICES_UPDATED", f"Updated {len(col['courses'])} courses in {col['name']}", user["role"])
            save_state(state)
            return jsonify({"college": col})
    return jsonify({"error": "College not found"}), 404


# ==============================================================================
# TICKET SYSTEM MANAGEMENT (ASSIGN, STATUS, REPLY POP-UP, DELETE)
# ==============================================================================
@app.route("/api/admin/tickets/<tid>/update", methods=["POST"])
def update_ticket_admin(tid):
    user, state, err = require_permission("reply_tickets")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    reply_msg = str(data.get("admin_reply", "")).strip()
    timing = str(data.get("visit_timing", "")).strip()
    status = str(data.get("status", "Replied")).strip()
    assigned_to = str(data.get("assigned_to", "Unassigned")).strip()

    if status not in {"Open", "Replied", "Completed", "Cancelled"}:
        status = "Replied"

    ts = now_str()
    for t in state.get("tickets", []):
        if t["id"] == tid:
            t["status"] = status
            t["assigned_to"] = assigned_to or "Unassigned"
            t["updated_at"] = ts
            if timing:
                t["visit_timing"] = timing
            if reply_msg:
                t["admin_reply"] = reply_msg
                if not t.get("visit_timing"):
                    t["visit_timing"] = "Tomorrow, 11:00 AM - 4:00 PM"
            if status in {"Replied", "Completed"} or reply_msg:
                t["replied_at"] = ts
                t["replied_by"] = user["username"]
            append_log(state, user["username"], "TICKET_UPDATED", f"{tid} [{status}] Assigned={t['assigned_to']} Timing={t.get('visit_timing', '')}", user["role"])
            save_state(state)
            return jsonify({"ticket": t})
    return jsonify({"error": "Ticket not found"}), 404


@app.route("/api/admin/tickets/<tid>", methods=["DELETE"])
def delete_ticket_admin(tid):
    user, state, err = require_permission("manage_roles")
    if err:
        return err
    before = len(state.get("tickets", []))
    state["tickets"] = [t for t in state.get("tickets", []) if t["id"] != tid]
    if len(state["tickets"]) == before:
        return jsonify({"error": "Ticket not found"}), 404
    append_log(state, user["username"], "TICKET_DELETED", f"Removed ticket {tid}", user["role"])
    save_state(state)
    return jsonify({"deleted": tid})


# ==============================================================================
# OCR FEE IMPORTER
# ==============================================================================
@app.route("/api/admin/ocr-import", methods=["POST"])
def ocr_import_fees():
    user, state, err = require_permission("use_ocr")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    cid = data.get("college_id")
    raw_text = str(data.get("ocr_text", ""))
    default_disc = float(data.get("default_discount_pct", 15))

    parsed_courses = []
    for line in raw_text.splitlines():
        clean = line.strip()
        if len(clean) < 4:
            continue
        nums = [int(n.replace(",", "")) for n in re.findall(r"\b\d[\d,]{3,8}\b", clean)]
        if not nums:
            continue
        course_title = re.sub(r"[\d,₹Rs\.\-\|:]+$", "", re.split(r"\d[\d,]{3,8}", clean)[0]).strip(" -:|")
        if len(course_title) < 3:
            course_title = f"Extracted Course {len(parsed_courses) + 1}"

        if len(nums) >= 3:
            yr_fee, reg_pkg, our_pkg = nums[0], nums[1], nums[2]
        elif len(nums) == 2:
            yr_fee, reg_pkg = nums[0], nums[1]
            our_pkg = int(round(reg_pkg * (1.0 - default_disc / 100.0), -2))
        else:
            reg_pkg = nums[0]
            yr_fee = int(round(reg_pkg / 4.0, -2))
            our_pkg = int(round(reg_pkg * (1.0 - default_disc / 100.0), -2))

        parsed_courses.append(compute_course_metrics({
            "name": course_title,
            "duration": "4 Years",
            "year_wise_fee": yr_fee,
            "total_package": reg_pkg,
            "our_total_package": our_pkg
        }))

    if not parsed_courses:
        return jsonify({"error": "Could not detect course names with numeric fee figures in the OCR text."}), 400

    for col in state["colleges"]:
        if col["id"] == cid:
            col["courses"].extend(parsed_courses)
            append_log(state, user["username"], "OCR_AUTO_UPDATE", f"Imported {len(parsed_courses)} courses into {col['name']}", user["role"])
            save_state(state)
            return jsonify({"college": col, "imported_count": len(parsed_courses)})
    return jsonify({"error": "Target college not found"}), 404


# ==============================================================================
# RBAC ROLES, EMPLOYEE ACCOUNTS & LOGS
# ==============================================================================
@app.route("/api/admin/roles", methods=["POST"])
def update_roles():
    user, state, err = require_permission("manage_roles")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    role_name = str(data.get("role_name", "")).strip()
    perms = data.get("permissions", {})
    if not role_name or role_name == "Super Admin":
        return jsonify({"error": "Cannot modify Super Admin or empty role name"}), 400

    state["roles"][role_name] = {k: bool(perms.get(k)) for k in ALL_PERMISSION_KEYS}
    append_log(state, user["username"], "ROLE_UPDATED", f"Saved role '{role_name}'", user["role"])
    save_state(state)
    return jsonify({"roles": state["roles"]})


@app.route("/api/admin/staff", methods=["POST"])
def add_staff():
    user, state, err = require_permission("manage_roles")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    uname = str(data.get("username", "")).strip()
    pwd = str(data.get("password", "")).strip()
    fname = str(data.get("full_name", uname)).strip()
    role = str(data.get("role", "Admissions Counselor")).strip()
    branch = str(data.get("branch", "All Branches")).strip()

    if not uname or not pwd or role not in state.get("roles", {}):
        return jsonify({"error": "Valid username, password, and role are required"}), 400
    if any(s["username"].lower() == uname.lower() for s in state["staff"]):
        return jsonify({"error": "Username already exists"}), 400

    state["staff"].append({
        "username": uname,
        "password": pwd,
        "full_name": fname,
        "role": role,
        "branch": branch,
        "active": True
    })
    append_log(state, user["username"], "STAFF_HIRED", f"Added employee '{uname}' ({role}, {branch})", user["role"])
    save_state(state)
    return jsonify({"ok": True})


@app.route("/api/admin/staff/<uname>/update", methods=["POST"])
def update_staff_member(uname):
    user, state, err = require_permission("manage_roles")
    if err:
        return err
    if uname.lower() == "superadmin":
        return jsonify({"error": "Use Security Controls to update Super Admin password."}), 400

    data = request.get_json(silent=True) or {}
    for s in state.get("staff", []):
        if s["username"].lower() == uname.lower():
            if "role" in data and data["role"] in state.get("roles", {}):
                s["role"] = data["role"]
            if "branch" in data and str(data["branch"]).strip():
                s["branch"] = str(data["branch"]).strip()
            if "active" in data:
                s["active"] = bool(data["active"])
            if data.get("new_password") and len(str(data["new_password"]).strip()) >= 4:
                s["password"] = str(data["new_password"]).strip()
            append_log(state, user["username"], "STAFF_UPDATED", f"Updated employee '{s['username']}' (role={s['role']}, active={s['active']})", user["role"])
            save_state(state)
            return jsonify({"ok": True})
    return jsonify({"error": "Employee not found"}), 404


@app.route("/api/admin/staff/<uname>", methods=["DELETE"])
def delete_staff_member(uname):
    user, state, err = require_permission("manage_roles")
    if err:
        return err
    if uname.lower() == "superadmin":
        return jsonify({"error": "Cannot delete primary superadmin account."}), 400
    before = len(state.get("staff", []))
    state["staff"] = [s for s in state.get("staff", []) if s["username"].lower() != uname.lower()]
    if len(state["staff"]) == before:
        return jsonify({"error": "Employee not found"}), 404
    append_log(state, user["username"], "STAFF_REMOVED", f"Deleted employee '{uname}'", user["role"])
    save_state(state)
    return jsonify({"deleted": uname})


@app.route("/api/admin/logs/clear", methods=["POST"])
def clear_logs():
    user, state, err = require_permission("manage_roles")
    if err:
        return err
    state["logs"] = [
        {"time": now_str(), "actor": user["username"], "role": user["role"], "action": "LOGS_CLEARED", "detail": "Audit log history cleared by Super Admin"}
    ]
    save_state(state)
    return jsonify({"ok": True})


# ==============================================================================
# ENHANCED MENU-AWARE & POP-UP-LINKED AI CHATBOT ENGINE
# ==============================================================================
def _extract_budget_inr(text: str):
    q = text.lower().replace(",", "")
    lakh_match = re.search(r"(?:under|below|within|less than|upto|up to|max|budget|around)?\s*(\d+(?:\.\d+)?)\s*(?:lakh|lakhs|lac|lacs|l)\b", q)
    if lakh_match:
        return float(lakh_match.group(1)) * 100000.0
    k_match = re.search(r"(?:under|below|within|less than|upto|up to|max|budget|around)?\s*(\d+(?:\.\d+)?)\s*k\b", q)
    if k_match:
        return float(k_match.group(1)) * 1000.0
    num_match = re.search(r"(?:under|below|within|less than|upto|up to|max|budget|rs\.?|₹)\s*(\d{4,8})\b", q)
    if num_match:
        return float(num_match.group(1))
    return None


def _extract_percentage(text: str):
    m = re.search(r"\b(\d{2}(?:\.\d+)?)\s*(?:%|percent|percentage|marks)\b", text.lower())
    if m:
        val = float(m.group(1))
        if 35.0 <= val <= 100.0:
            return val
    return None


def _relevance_score(query: str, target: str) -> float:
    q_clean = re.sub(r"[^a-z0-9\s]", " ", query.lower()).strip()
    t_clean = re.sub(r"[^a-z0-9\s]", " ", target.lower()).strip()
    if not q_clean or not t_clean:
        return 0.0
    stop = {"fee", "fees", "course", "courses", "college", "colleges", "what", "show", "tell", "me", "for", "in", "the", "is", "of", "and", "with", "under", "below", "package", "price"}
    q_tokens = [w for w in q_clean.split() if len(w) > 1 and w not in stop]
    if not q_tokens:
        return difflib.SequenceMatcher(None, q_clean, t_clean).ratio() * 0.5
    hits = 0.0
    t_words = t_clean.split()
    for qt in q_tokens:
        if qt in t_clean:
            hits += 1.0
        else:
            best_word = max((difflib.SequenceMatcher(None, qt, tw).ratio() for tw in t_words), default=0.0)
            if best_word >= 0.78:
                hits += best_word * 0.85
    token_ratio = hits / len(q_tokens)
    seq_ratio = difflib.SequenceMatcher(None, q_clean, t_clean).ratio()
    return round((0.75 * token_ratio) + (0.25 * seq_ratio), 4)


@app.route("/api/chat", methods=["POST"])
def api_chat():
    payload = request.get_json(silent=True) or {}
    raw_msg = (payload.get("message") or "").strip()
    msg = raw_msg.lower()

    state = load_state()
    visible_colleges = [c for c in state.get("colleges", []) if c.get("visible", True)]
    tickets = state.get("tickets", [])
    wa_digits = re.sub(r"\D", "", state["settings"].get("whatsapp_number", "918431825871")) or "918431825871"
    wa_link = f"https://wa.me/{wa_digits}?text={quote('Hello Vasista Career Solutions, I need guidance regarding: ' + (raw_msg or 'BMSCE Admissions & Fees'))}"

    if not raw_msg:
        return jsonify({
            "reply": "👋 Welcome to <strong>Vasista Career Solutions</strong>! Ask me about <strong>B.M.S. College of Engineering (BMSCE)</strong> fees, discounts by your %, or book an office visit.",
            "actions": [
                {"type": "menu", "view": "All", "label": "🏫 Browse Colleges"},
                {"type": "ticket_modal", "label": "🎫 Book Office Visit"},
                {"type": "office_view", "label": "📍 Bangalore Offices"}
            ],
            "suggestions": ["BMSCE CSE & AI fees", "Engineering fees under 9 lakh", "I scored 85%, what options?", "Office address & timings"]
        })

    tkt_match = re.search(r"\b(tkt-\d{4}-\d+)\b", msg)
    if tkt_match or any(k in msg for k in ["my ticket", "ticket status", "reply status", "visit status", "appointment status"]):
        if tkt_match:
            tid = tkt_match.group(1).upper()
            found_tkt = next((t for t in tickets if str(t.get("id", "")).upper() == tid), None)
            if found_tkt:
                reply_info = found_tkt.get("admin_reply") or "Awaiting counselor timing assignment."
                return jsonify({
                    "reply": (
                        f"🎫 <strong>Ticket {found_tkt['id']}</strong> ({found_tkt.get('name', 'Student')})<br>"
                        f"• <strong>Branch:</strong> {found_tkt.get('branch')}<br>"
                        f"• <strong>Status:</strong> {found_tkt.get('status')} (Counselor: {found_tkt.get('assigned_to', 'Assigned')})<br>"
                        f"• <strong>Timings / Reply:</strong> {found_tkt.get('visit_timing')} — {reply_info}"
                    ),
                    "actions": [
                        {"type": "my_tickets", "label": "📋 Open Ticket Module"},
                        {"type": "whatsapp", "url": wa_link, "label": "💬 Confirm on WhatsApp"}
                    ],
                    "suggestions": ["Book another office visit", "Show BMSCE fee structure", "Jayanagar branch address"]
                })
        return jsonify({
            "reply": "Submit your <strong>Name, Student Percentage, and Contact Number</strong> to generate an instant Office-Visit Ticket, or open the <strong>Office Visit & Tickets</strong> module to track live counselor updates.",
            "actions": [
                {"type": "ticket_modal", "label": "🎫 Open Office-Visit Form"},
                {"type": "my_tickets", "label": "📋 Open Ticket Module"}
            ],
            "suggestions": ["Book Jayanagar office visit", "Book Sanjay Nagar office visit", "Connect on WhatsApp"]
        })

    if any(k in msg for k in ["address", "location", "office", "branch", "jayanagar", "jayanagara", "dosa camp", "sanjay", "contact", "phone", "whatsapp", "timing", "visit"]):
        return jsonify({
            "reply": (
                "📍 <strong>Vasista Career Solutions — Bengaluru Offices:</strong><br>"
                f"1. <strong>Jayanagar Branch:</strong> {state['settings']['office_jayanagar']}<br>"
                f"2. <strong>Sanjay Nagar Branch:</strong> {state['settings']['office_sanjaynagar']}<br>"
                f"📞 <strong>WhatsApp Desk:</strong> {state['settings']['whatsapp_number']}"
            ),
            "actions": [
                {"type": "ticket_modal", "label": "🎫 Book Office Visit"},
                {"type": "office_view", "label": "🗺️ Open Office & WhatsApp Panel"},
                {"type": "whatsapp", "url": wa_link, "label": "💬 WhatsApp Desk"}
            ],
            "suggestions": ["Book office visit now", "BMSCE fee structure", "Courses under 9 lakh"]
        })

    stream_map = {
        "Engineering": ["engineering", "btech", "b.tech", "be", "b.e", "cse", "computer science", "ise", "information science", "ece", "mechanical", "aerospace", "ai", "ml", "bms", "bmsce"],
        "Medical": ["medical", "mbbs", "bds", "nursing", "bpharm", "pharm", "pharmacy", "physiotherapy", "bpt", "allied", "neet"],
        "Commerce": ["commerce", "bcom", "b.com", "ca", "acca", "accountancy", "finance"],
        "Management": ["management", "mba", "bba", "pgdm", "business"]
    }
    detected_stream = None
    for s_name, keywords in stream_map.items():
        if any(re.search(rf"\b{re.escape(kw)}\b", msg) for kw in keywords):
            detected_stream = s_name
            break

    budget_inr = _extract_budget_inr(msg)
    student_pct = _extract_percentage(msg)

    candidates = []
    for col in visible_colleges:
        col_stream = col.get("stream", "Engineering")
        col_text = f"{col.get('name', '')} {col_stream} {col.get('location', '')} {col.get('accreditation', '')} {col.get('details', '')}"
        col_score = _relevance_score(raw_msg, col_text)

        for crs in col.get("courses", []):
            crs_text = f"{col_text} {crs.get('name', '')} {crs.get('duration', '')}"
            score = max(col_score, _relevance_score(raw_msg, crs_text))
            candidates.append({
                "college": col,
                "course": crs,
                "stream": col_stream,
                "score": score,
                "our_pkg": float(crs.get("our_total_package", 0)),
                "reg_pkg": float(crs.get("total_package", 0)),
                "yr_fee": float(crs.get("year_wise_fee", 0)),
                "disc_pct": crs.get("discount_pct", 0),
                "disc_amt": float(crs.get("discount_amount", 0))
            })

    exact_matches = candidates
    if detected_stream:
        exact_matches = [x for x in exact_matches if x["stream"].lower() == detected_stream.lower()]
    if budget_inr is not None:
        exact_matches = [x for x in exact_matches if 0 < x["our_pkg"] <= budget_inr]

    exact_matches.sort(key=lambda x: (x["score"], x["disc_pct"]), reverse=True)

    if exact_matches and (exact_matches[0]["score"] >= 0.20 or detected_stream or budget_inr is not None):
        top_items = exact_matches[:4]
        lines, actions, seen_cols = [], [], set()
        header_bits = []
        if detected_stream:
            header_bits.append(f"<strong>{detected_stream}</strong>")
        if budget_inr is not None:
            header_bits.append(f"within <strong>₹{int(budget_inr):,}</strong>")
        if student_pct is not None:
            header_bits.append(f"for <strong>{student_pct}%</strong>")

        intro = f"✅ Exact matches {' '.join(header_bits)}:" if header_bits else "✅ Matching colleges & packages:"
        for item in top_items:
            c, cr = item["college"], item["course"]
            lines.append(
                f"• <strong>{c['name']}</strong> — <em>{cr['name']}</em><br>"
                f"&nbsp;&nbsp;Year-Wise: <strong>₹{int(item['yr_fee']):,}</strong> | Regular: <s>₹{int(item['reg_pkg']):,}</s> | "
                f"Our Package: <strong>₹{int(item['our_pkg']):,}</strong> (<strong>{item['disc_pct']}% OFF</strong>, Save ₹{int(item['disc_amt']):,})"
            )
            if c["id"] not in seen_cols:
                seen_cols.add(c["id"])
                actions.append({"type": "college_modal", "college_id": c["id"], "label": f"📊 {c['name'][:22]} Fees"})

        if detected_stream:
            actions.insert(0, {"type": "menu", "view": detected_stream, "label": f"📂 Open {detected_stream} Menu"})
        actions.append({"type": "ticket_modal", "label": "🎫 Book Office Visit"})

        pct_note = ""
        if student_pct is not None:
            tier = "eligible for our highest merit-cum-management fee concession" if student_pct >= 75 else "eligible for assisted management quota admission"
            pct_note = f"<br>🎓 <em>With {student_pct}%, you are {tier}.</em>"

        return jsonify({
            "reply": f"{intro}<br>{'<br>'.join(lines)}{pct_note}",
            "actions": actions[:4],
            "suggestions": ["Book visit for BMSCE", "Office addresses", "Connect on WhatsApp"]
        })

    partial_pool = sorted(candidates, key=lambda x: (x["score"], x["disc_pct"]), reverse=True)
    partial_reason = "Here are the available courses & discounted packages on Vasista Career Solutions:"
    if detected_stream and not any(x["stream"].lower() == detected_stream.lower() for x in candidates):
        partial_reason = f"<strong>{detected_stream}</strong> colleges are being updated shortly in Admin. Meanwhile, here are our currently unlocked packages:"
    elif budget_inr is not None:
        partial_reason = f"No package is under ₹{int(budget_inr):,}, so here are our most affordable packages available:"

    top_partial = partial_pool[:3]
    p_lines = [
        f"• <strong>{x['college']['name']}</strong> ({x['stream']}) — <em>{x['course']['name']}</em>: "
        f"Our Package <strong>₹{int(x['our_pkg']):,}</strong> (Year-Wise: ₹{int(x['yr_fee']):,}, <strong>{x['disc_pct']}% OFF</strong>)"
        for x in top_partial
    ]
    p_actions = [{"type": "college_modal", "college_id": x["college"]["id"], "label": f"🏫 {x['college']['name'][:22]} Fees"} for x in top_partial[:1]]
    p_actions.append({"type": "whatsapp", "url": wa_link, "label": "💬 Ask on WhatsApp"})
    p_actions.append({"type": "ticket_modal", "label": "🎫 Book Office Visit"})

    return jsonify({
        "reply": f"💡 {partial_reason}<br>{'<br>'.join(p_lines)}",
        "actions": p_actions[:4],
        "suggestions": ["BMSCE CSE fees", "BMSCE AI & ML fees", "Office addresses", "Book office visit"]
    })







# === BEGIN VASISTA_FULL_SYNC_V5 ===
import os as _vs_os
import glob as _vs_glob
import json as _vs_json
import re as _vs_re
from datetime import datetime as _vs_dt

import tempfile as _vs_tmp

def _vs_is_cloud_readonly():
    return bool(_vs_os.environ.get("VERCEL") or _vs_os.environ.get("VERCEL_ENV") or _vs_os.name != "nt")

def _vs_runtime_tmp_state():
    return _vs_os.path.join(_vs_tmp.gettempdir(), "vasista_runtime_state.json")

def _vs_all_state_files():
    base_dir = _vs_os.path.dirname(_vs_os.path.abspath(__file__))
    candidates = []
    if _vs_is_cloud_readonly():
        candidates.append(_vs_runtime_tmp_state())
    candidates.extend([
        _vs_os.path.join(base_dir, "portal_state.json"),
        _vs_os.path.join(base_dir, "data", "portal_state.json"),
        _vs_os.path.join(base_dir, "state.json"),
    ])
    found = []
    for p in candidates:
        if p not in found and (_vs_os.path.exists(p) or p == _vs_runtime_tmp_state()):
            found.append(p)
    if not found:
        found.append(_vs_os.path.join(base_dir, "portal_state.json"))
    return found


def _vs_parse_years(raw_c):
    for k in ("duration_years", "years"):
        if raw_c.get(k) not in (None, ""):
            try:
                y = int(float(str(raw_c[k]).strip()))
                if 1 <= y <= 6:
                    return y
            except Exception:
                pass
    dur_str = str(raw_c.get("duration") or "4")
    m = _vs_re.search(r"(\d+)", dur_str)
    if m:
        y = int(m.group(1))
        if 1 <= y <= 6:
            return y
    return 4


def _vs_num(val, default=0.0):
    if val in (None, ""):
        return default
    try:
        cleaned = str(val).replace(",", "").replace("₹", "").strip()
        return float(cleaned)
    except Exception:
        return default


def _vs_normalize_course(raw_c, idx=0, default_stream="Engineering & Technology"):
    c = dict(raw_c or {})
    years = _vs_parse_years(c)

    cname = str(
        c.get("name")
        or c.get("course_name")
        or c.get("branch")
        or c.get("title")
        or f"Course {idx + 1}"
    ).strip()

    cstream = str(c.get("stream") or c.get("category") or default_stream).strip()
    quota_type = str(c.get("quota_type") or "Management Quota (2026-27 Structure)").strip()

    # Resolve year-wise base fee & total base package consistently
    yr_raw = _vs_num(c.get("year_wise_fee"), -1)
    if yr_raw < 0:
        yr_raw = _vs_num(c.get("annual_fee"), -1)
    if yr_raw < 0:
        yr_raw = _vs_num(c.get("fee"), -1)
    if yr_raw < 0:
        yr_raw = _vs_num(c.get("yearly_fee"), -1)

    tot_raw = _vs_num(c.get("total_package"), -1)
    if tot_raw < 0:
        tot_raw = _vs_num(c.get("regular_fee"), -1)
    if tot_raw < 0:
        tot_raw = _vs_num(c.get("package_fee"), -1)

    if yr_raw >= 0 and tot_raw < 0:
        yr_fee = round(yr_raw)
        tot_pkg = round(yr_fee * years)
    elif tot_raw >= 0 and yr_raw < 0:
        tot_pkg = round(tot_raw)
        yr_fee = round(tot_pkg / years)
    elif yr_raw >= 0 and tot_raw >= 0:
        yr_fee = round(yr_raw)
        tot_pkg = round(tot_raw) if tot_raw > 0 else round(yr_fee * years)
    else:
        yr_fee = 0
        tot_pkg = 0

    # Resolve Our Offer Total Package & Our Offer Year-Wise Fee
    our_tot_raw = _vs_num(c.get("our_total_package"), -1)
    if our_tot_raw < 0:
        our_tot_raw = _vs_num(c.get("our_fee"), -1)
    if our_tot_raw < 0:
        our_tot_raw = _vs_num(c.get("discounted_fee"), -1)
    if our_tot_raw < 0:
        our_tot_raw = _vs_num(c.get("offer_fee"), -1)

    our_yr_raw = _vs_num(c.get("our_year_wise_fee"), -1)
    if our_yr_raw < 0:
        our_yr_raw = _vs_num(c.get("our_annual_fee"), -1)

    if our_tot_raw >= 0:
        our_pkg = round(our_tot_raw)
        our_yr = round(our_pkg / years)
    elif our_yr_raw >= 0:
        our_yr = round(our_yr_raw)
        our_pkg = round(our_yr * years)
    else:
        our_pkg = tot_pkg
        our_yr = yr_fee

    disc_amt = max(0, tot_pkg - our_pkg)
    disc_pct = round((disc_amt / tot_pkg) * 100, 1) if tot_pkg > 0 else 0.0

    cid = str(c.get("id") or f"crs_{idx}_{abs(hash(cname)) % 100000}")
    elig = str(c.get("eligibility") or "10+2 PCM (Min 45%) | Management Quota").strip()
    notes = str(c.get("notes") or "").strip()

    # Keep every canonical field AND UI alias synchronized
    c.update({
        "id": cid,
        "name": cname,
        "course_name": cname,
        "branch": cname,
        "stream": cstream,
        "category": cstream,
        "quota_type": quota_type,
        "duration": f"{years} Years",
        "duration_years": years,
        "years": years,
        "year_wise_fee": yr_fee,
        "annual_fee": yr_fee,
        "fee": yr_fee,
        "yearly_fee": yr_fee,
        "total_package": tot_pkg,
        "regular_fee": tot_pkg,
        "package_fee": tot_pkg,
        "our_total_package": our_pkg,
        "our_fee": our_pkg,
        "discounted_fee": our_pkg,
        "offer_fee": our_pkg,
        "our_year_wise_fee": our_yr,
        "our_annual_fee": our_yr,
        "discount_pct": disc_pct,
        "discount_percent": disc_pct,
        "discount_amount": disc_amt,
        "eligibility": elig,
        "notes": notes
    })
    return c


def _vs_normalize_state(state_obj):
    if not isinstance(state_obj, dict):
        return {"academic_year": "2027-28", "colleges": [], "audit_logs": []}

    state_obj["academic_year"] = "2027-28"
    colleges = state_obj.get("colleges")
    if not isinstance(colleges, list):
        colleges = []
        state_obj["colleges"] = colleges

    for c_idx, col in enumerate(colleges):
        if not isinstance(col, dict):
            continue
        col_id = str(col.get("id") or f"col_{c_idx + 1}")
        col_name = str(col.get("name") or f"College {c_idx + 1}").strip()
        col_stream = str(col.get("stream") or col.get("category") or "Engineering & Technology").strip()
        img = str(col.get("image_url") or col.get("photo") or "").strip()

        col["id"] = col_id
        col["name"] = col_name
        col["stream"] = col_stream
        col["category"] = col_stream
        col["academic_year"] = "2027-28"
        if img:
            col["image_url"] = img
            col["photo"] = img

        raw_courses = col.get("courses") if isinstance(col.get("courses"), list) else []
        col["courses"] = [
            _vs_normalize_course(rc, r_idx, col_stream)
            for r_idx, rc in enumerate(raw_courses)
        ]

    state_obj["_sync_version"] = int(_vs_dt.now().timestamp() * 1000)
    return state_obj


def _vs_read_state():
    st = None
    if "load_state" in globals() and callable(globals()["load_state"]):
        try:
            st = globals()["load_state"]()
        except Exception:
            st = None
    if not isinstance(st, dict) or not isinstance(st.get("colleges"), list):
        for sf in _vs_all_state_files():
            if _vs_os.path.exists(sf):
                try:
                    with open(sf, "r", encoding="utf-8") as f:
                        st = _vs_json.load(f)
                    if isinstance(st, dict) and isinstance(st.get("colleges"), list):
                        break
                except Exception:
                    continue
    if not isinstance(st, dict):
        st = {"academic_year": "2027-28", "colleges": [], "audit_logs": []}
    return _vs_normalize_state(st)


def _vs_write_state(state_obj):
    norm = _vs_normalize_state(state_obj)
    if "save_state" in globals() and callable(globals()["save_state"]):
        try:
            globals()["save_state"](norm)
        except Exception:
            pass
    for sf in _vs_all_state_files():
        try:
            parent = _vs_os.path.dirname(sf)
            if parent and not _vs_os.path.exists(parent):
                _vs_os.makedirs(parent, exist_ok=True)
            with open(sf, "w", encoding="utf-8") as f:
                _vs_json.dump(norm, f, indent=2, ensure_ascii=False)
        except Exception:
            continue
    return norm


# Automatically keep native /api/state & /api/admin/* endpoints normalized and cache-free
@app.after_request
def _vs_after_request_sync(response):
    try:
        path = request.path or ""
        if path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"

        if response.is_json and response.status_code < 400 and path.startswith("/api/"):
            data = response.get_json(silent=True)
            changed = False
            if isinstance(data, dict):
                if isinstance(data.get("colleges"), list):
                    data = _vs_normalize_state(data)
                    changed = True
                elif isinstance(data.get("state"), dict) and isinstance(data["state"].get("colleges"), list):
                    data["state"] = _vs_normalize_state(data["state"])
                    changed = True

                if changed and request.method in ("POST", "PUT", "PATCH", "DELETE"):
                    target_st = data if isinstance(data.get("colleges"), list) else data["state"]
                    _vs_write_state(target_st)

                if changed:
                    response.set_data(_vs_json.dumps(data, ensure_ascii=False))
    except Exception:
        pass
    return response


def _vs_ocr_extract_amounts(text):
    cleaned = text.replace(",", "").replace("₹", " ")
    amounts = []
    for m in _vs_re.finditer(r"(\d+(?:\.\d+)?)\s*(?:lakh|lakhs|lac|lacs|l)\b", cleaned.lower()):
        val = round(float(m.group(1)) * 100000)
        if val >= 5000 and val not in amounts:
            amounts.append(val)
    for m in _vs_re.finditer(r"(\d+(?:\.\d+)?)\s*k\b", cleaned.lower()):
        val = round(float(m.group(1)) * 1000)
        if val >= 5000 and val not in amounts:
            amounts.append(val)
    for m in _vs_re.finditer(r"(?:rs\.?|inr)?\s*\b(\d{5,8})\b", cleaned.lower()):
        val = int(m.group(1))
        if val not in (2024, 2025, 2026, 2027, 2028, 560011, 560094) and val >= 5000 and val not in amounts:
            amounts.append(val)
    return amounts


def _vs_ocr_parse_lines(raw_text, default_stream="Engineering & Technology"):
    courses = []
    pending_name = ""
    for raw_line in (raw_text or "").splitlines():
        line = raw_line.strip()
        if len(line) < 2:
            continue
        amounts = _vs_ocr_extract_amounts(line)
        name_part = _vs_re.sub(r"(?:rs\.?|inr|₹)\s*[\d,\.]+(?:\s*(?:lakh|lakhs|lac|lacs|l|k))?", " ", line, flags=_vs_re.I)
        name_part = _vs_re.sub(r"\b[\d,]{5,10}\b", " ", name_part)
        name_part = _vs_re.sub(r"\b\d+(?:\.\d+)?\s*(?:lakh|lakhs|lac|lacs|l|k)\b", " ", name_part, flags=_vs_re.I)
        name_part = _vs_re.sub(r"\b[1-6]\s*(?:year|years|yr|yrs)\b", " ", name_part, flags=_vs_re.I)
        name_part = _vs_re.sub(r"(?:per\s*annum|p\.a\.?|/yr|/year|tuition|fee|fees|total|package|annual|yearly)", " ", name_part, flags=_vs_re.I)
        name_part = _vs_re.sub(r"[\|\-\:\•\*\[\]\(\)/_]+", " ", name_part)
        name_part = _vs_re.sub(r"\s{2,}", " ", name_part).strip(" .,-")

        if not amounts:
            if len(name_part) >= 3 and any(ch.isalpha() for ch in name_part):
                pending_name = name_part
            continue

        if len(name_part) < 3 and pending_name:
            name_part = pending_name
            pending_name = ""
        elif len(name_part) >= 3:
            pending_name = ""
        else:
            name_part = f"Program Option {len(courses) + 1}"

        years = 4
        ym = _vs_re.search(r"\b([1-6])\s*(?:year|years|yr|yrs|y)\b", line.lower())
        if ym:
            years = int(ym.group(1))
        elif any(k in name_part.lower() for k in ("m.tech", "mtech", "mba", "mca")):
            years = 2

        base_yr = float(amounts[0])
        our_yr = float(amounts[1]) if len(amounts) > 1 and amounts[1] <= base_yr else base_yr

        courses.append(_vs_normalize_course({
            "name": name_part,
            "stream": default_stream,
            "duration_years": years,
            "year_wise_fee": round(base_yr),
            "total_package": round(base_yr * years),
            "our_total_package": round(our_yr * years),
            "eligibility": "10+2 PCM (Min 45%) | Management Quota",
            "notes": "Extracted via Admin OCR Studio"
        }, len(courses), default_stream))
    return courses


@app.route("/api/sync/state", methods=["GET"])
def api_sync_state():
    st = _vs_read_state()
    return jsonify({"ok": True, "state": st})


@app.route("/api/admin/ocr/colleges", methods=["GET"])
def api_admin_ocr_colleges():
    st = _vs_read_state()
    return jsonify({"ok": True, "colleges": st.get("colleges", []), "state": st})


@app.route("/api/admin/ocr/preview", methods=["POST"])
def api_admin_ocr_preview():
    payload = request.get_json(silent=True) or {}
    raw_text = payload.get("raw_text") or ""
    college_id = str(payload.get("college_id") or "")
    st = _vs_read_state()
    col = next((c for c in st.get("colleges", []) if str(c.get("id")) == college_id), None)
    default_stream = col.get("stream", "Engineering & Technology") if col else "Engineering & Technology"
    parsed = _vs_ocr_parse_lines(raw_text, default_stream)
    return jsonify({
        "ok": True,
        "default_fee_mode": "year_wise",
        "college_id": college_id,
        "courses": parsed,
        "count": len(parsed)
    })


@app.route("/api/admin/ocr/publish", methods=["POST"])
def api_admin_ocr_publish():
    payload = request.get_json(silent=True) or {}
    college_id = str(payload.get("college_id") or "").strip()
    college_meta = payload.get("college_meta") or {}
    fee_mode = (payload.get("fee_mode") or "year_wise").strip().lower()
    merge_mode = (payload.get("merge_mode") or "merge").strip().lower()
    rows = payload.get("courses") or []

    if not rows:
        return jsonify({"ok": False, "error": "Add at least one course row before publishing."}), 400

    state = _vs_read_state()
    colleges = state.setdefault("colleges", [])
    target = None

    if college_id == "__new__":
        cname = str(college_meta.get("name") or payload.get("custom_college_name") or "").strip()
        if not cname:
            return jsonify({"ok": False, "error": "Enter the new college name before publishing."}), 400
        target = {
            "id": f"col_{int(_vs_dt.now().timestamp())}",
            "name": cname,
            "short_name": cname.split()[0].upper(),
            "location": str(college_meta.get("location") or "Bengaluru, Karnataka").strip(),
            "stream": str(college_meta.get("stream") or "Engineering & Technology").strip(),
            "academic_year": "2027-28",
            "rating": float(college_meta.get("rating") or 4.5),
            "image_url": str(college_meta.get("image_url") or "/static/images/colleges/rvce.svg").strip(),
            "placement_highlight": str(college_meta.get("placement_highlight") or "2027-28 Admissions Open").strip(),
            "courses": []
        }
        colleges.append(target)
    else:
        target = next((c for c in colleges if str(c.get("id")) == college_id), None)
        if not target and colleges:
            target = colleges[0]

    if not target:
        return jsonify({"ok": False, "error": "Select a target college or create a new one."}), 404

    for k in ("name", "stream", "location", "image_url", "placement_highlight"):
        if college_meta.get(k) not in (None, ""):
            target[k] = str(college_meta[k]).strip()
    if college_meta.get("rating") not in (None, ""):
        try:
            target["rating"] = float(college_meta["rating"])
        except Exception:
            pass

    default_stream = target.get("stream") or "Engineering & Technology"
    norm_rows = [_vs_normalize_course(r, i, default_stream) for i, r in enumerate(rows)]

    if merge_mode == "replace":
        target["courses"] = norm_rows
    else:
        existing = target.get("courses", [])
        by_name = {str(c.get("name", "")).strip().lower(): i for i, c in enumerate(existing)}
        for nc in norm_rows:
            key = nc["name"].lower()
            if key in by_name:
                nc["id"] = existing[by_name[key]].get("id") or nc["id"]
                existing[by_name[key]] = nc
            else:
                existing.append(nc)
        target["courses"] = existing

    logs = state.setdefault("audit_logs", [])
    logs.insert(0, {
        "timestamp": _vs_dt.now().strftime("%Y-%m-%d %H:%M:%S"),
        "actor": "Admin OCR Studio",
        "action": f"Synced {len(norm_rows)} OCR courses ({fee_mode}) to {target.get('name')}"
    })
    state["audit_logs"] = logs[:200]
    saved_state = _vs_write_state(state)
    saved_col = next((c for c in saved_state["colleges"] if str(c.get("id")) == str(target.get("id"))), target)

    return jsonify({
        "ok": True,
        "message": f"Synced {len(norm_rows)} courses to {saved_col.get('name')} across User Dashboard & Admin Panel.",
        "college": saved_col,
        "state": saved_state
    })


@app.route("/api/admin/colleges/update-offer", methods=["POST"])
def api_admin_colleges_update_offer():
    payload = request.get_json(silent=True) or {}
    college_id = str(payload.get("college_id") or "").strip()
    updated_college = payload.get("college") or {}

    state = _vs_read_state()
    colleges = state.get("colleges", [])
    idx = next((i for i, c in enumerate(colleges) if str(c.get("id")) == college_id), -1)

    if idx < 0 and college_id == "__new__":
        new_col = {
            "id": f"col_{int(_vs_dt.now().timestamp())}",
            "name": str(updated_college.get("name") or "New Engineering College").strip(),
            "location": str(updated_college.get("location") or "Bengaluru, Karnataka").strip(),
            "stream": str(updated_college.get("stream") or "Engineering & Technology").strip(),
            "rating": float(updated_college.get("rating") or 4.5),
            "image_url": str(updated_college.get("image_url") or "/static/images/colleges/rvce.svg").strip(),
            "placement_highlight": str(updated_college.get("placement_highlight") or "2027-28 Admissions Open").strip(),
            "courses": updated_college.get("courses") or []
        }
        colleges.append(new_col)
        idx = len(colleges) - 1
    elif idx < 0:
        return jsonify({"ok": False, "error": "College not found."}), 404

    col = colleges[idx]
    for k in ("name", "location", "stream", "rating", "image_url", "placement_highlight", "description"):
        if k in updated_college and updated_college[k] not in (None, ""):
            col[k] = updated_college[k]
    if "image_url" in updated_college and updated_college["image_url"]:
        col["photo"] = updated_college["image_url"]

    default_stream = col.get("stream") or "Engineering & Technology"
    col["courses"] = [
        _vs_normalize_course(r, c_idx, default_stream)
        for c_idx, r in enumerate(updated_college.get("courses") or [])
    ]
    colleges[idx] = col

    logs = state.setdefault("audit_logs", [])
    logs.insert(0, {
        "timestamp": _vs_dt.now().strftime("%Y-%m-%d %H:%M:%S"),
        "actor": "Admin Unified Sync",
        "action": f"Updated courses & offer prices for {col.get('name')}"
    })
    state["audit_logs"] = logs[:200]

    saved_state = _vs_write_state(state)
    saved_col = next((c for c in saved_state["colleges"] if str(c.get("id")) == str(col.get("id"))), col)
    return jsonify({
        "ok": True,
        "message": f"Saved & synced all courses and prices for {saved_col.get('name')}!",
        "college": saved_col,
        "state": saved_state
    })
# === END VASISTA_FULL_SYNC_V5 ===



# === BEGIN VASISTA_VAULT_BRIDGE_V8 ===
import os as _vb_os
import json as _vb_json
import csv as _vb_csv
import io as _vb_io
import re as _vb_re
import uuid as _vb_uuid
import tempfile as _vb_tmp
import sqlite3 as _vb_sqlite
import urllib.request as _vb_urlreq
from datetime import datetime as _vb_dt
from flask import Response as _vb_Response

_VB_IS_VERCEL = bool(
    _vb_os.environ.get("VERCEL")
    or _vb_os.environ.get("VERCEL_ENV")
    or _vb_os.name != "nt"
)

if _VB_IS_VERCEL:
    _VB_VAULT_DIR = _vb_os.path.join(_vb_tmp.gettempdir(), "vasista_master_vault")
else:
    _VB_VAULT_DIR = r"C:\Vasista_Master_Vault"

_VB_SNAP_DIR = _vb_os.path.join(_VB_VAULT_DIR, "snapshots")
_VB_DB_PATH = _vb_os.path.join(_VB_VAULT_DIR, "vasista_vault.db")


def _vb_ensure_dirs():
    global _VB_VAULT_DIR, _VB_SNAP_DIR, _VB_DB_PATH
    try:
        _vb_os.makedirs(_VB_SNAP_DIR, exist_ok=True)
    except Exception:
        _VB_VAULT_DIR = _vb_os.path.join(_vb_tmp.gettempdir(), "vasista_master_vault")
        _VB_SNAP_DIR = _vb_os.path.join(_VB_VAULT_DIR, "snapshots")
        _VB_DB_PATH = _vb_os.path.join(_VB_VAULT_DIR, "vasista_vault.db")
        try:
            _vb_os.makedirs(_VB_SNAP_DIR, exist_ok=True)
        except Exception:
            pass


_vb_ensure_dirs()


# Optional permanent Cloud Redis/KV persistence on Vercel if env vars are configured
def _vb_kv_creds():
    url = (
        _vb_os.environ.get("KV_REST_API_URL")
        or _vb_os.environ.get("UPSTASH_REDIS_REST_URL")
        or ""
    ).strip().rstrip("/")
    token = (
        _vb_os.environ.get("KV_REST_API_TOKEN")
        or _vb_os.environ.get("UPSTASH_REDIS_REST_TOKEN")
        or ""
    ).strip()
    return url, token


def _vb_kv_pull():
    url, token = _vb_kv_creds()
    if not url or not token:
        return None
    try:
        req = _vb_urlreq.Request(
            f"{url}/get/vasista_master_vault_v1",
            headers={"Authorization": f"Bearer {token}"}
        )
        with _vb_urlreq.urlopen(req, timeout=4) as resp:
            body = _vb_json.loads(resp.read().decode("utf-8"))
            raw = body.get("result")
            if raw:
                parsed = _vb_json.loads(raw) if isinstance(raw, str) else raw
                if isinstance(parsed, list) and len(parsed) > 0:
                    return parsed
    except Exception:
        pass
    return None


def _vb_kv_push(colleges):
    url, token = _vb_kv_creds()
    if not url or not token:
        return False
    try:
        payload = _vb_json.dumps(colleges, ensure_ascii=False).encode("utf-8")
        req = _vb_urlreq.Request(
            f"{url}/set/vasista_master_vault_v1",
            data=payload,
            method="POST",
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json"
            }
        )
        with _vb_urlreq.urlopen(req, timeout=4) as resp:
            return resp.status < 300
    except Exception:
        return False


def _vb_get_conn():
    _vb_ensure_dirs()
    conn = _vb_sqlite.connect(_VB_DB_PATH)
    conn.row_factory = _vb_sqlite.Row
    return conn


def _vb_to_bool(val):
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)):
        return int(val) != 0
    if isinstance(val, str):
        return val.strip().lower() in ("1", "true", "yes", "hidden", "on")
    return False


def _vb_init_db():
    try:
        with _vb_get_conn() as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS colleges (
                    id TEXT PRIMARY KEY,
                    sort_order INTEGER DEFAULT 0,
                    name TEXT NOT NULL,
                    short_name TEXT DEFAULT '',
                    stream TEXT DEFAULT 'Engineering & Technology',
                    location TEXT DEFAULT '',
                    rating REAL DEFAULT 4.5,
                    image_url TEXT DEFAULT '',
                    placement_highlight TEXT DEFAULT '',
                    description TEXT DEFAULT '',
                    hidden INTEGER DEFAULT 0,
                    raw_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS courses (
                    id TEXT PRIMARY KEY,
                    college_id TEXT NOT NULL,
                    sort_order INTEGER DEFAULT 0,
                    name TEXT NOT NULL,
                    stream TEXT DEFAULT '',
                    quota_type TEXT DEFAULT 'Management Quota (2026-27 Structure)',
                    duration_years INTEGER DEFAULT 4,
                    year_wise_fee INTEGER DEFAULT 0,
                    total_package INTEGER DEFAULT 0,
                    our_year_wise_fee INTEGER DEFAULT 0,
                    our_total_package INTEGER DEFAULT 0,
                    discount_pct REAL DEFAULT 0.0,
                    discount_amount INTEGER DEFAULT 0,
                    eligibility TEXT DEFAULT '',
                    notes TEXT DEFAULT '',
                    hidden INTEGER DEFAULT 0,
                    raw_json TEXT NOT NULL,
                    FOREIGN KEY (college_id) REFERENCES colleges(id) ON DELETE CASCADE
                )
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS vault_meta (
                    k TEXT PRIMARY KEY,
                    v TEXT NOT NULL
                )
            """)
            for alter_sql in (
                "ALTER TABLE colleges ADD COLUMN hidden INTEGER DEFAULT 0",
                "ALTER TABLE courses ADD COLUMN hidden INTEGER DEFAULT 0"
            ):
                try:
                    conn.execute(alter_sql)
                except Exception:
                    pass
    except Exception:
        pass


def _vb_norm_num(val, default=0.0):
    if val in (None, ""):
        return default
    try:
        return float(str(val).replace(",", "").replace("₹", "").strip())
    except Exception:
        return default


def _vb_norm_course(raw_c, idx=0, default_stream="Engineering & Technology"):
    is_hidden = _vb_to_bool((raw_c or {}).get("hidden", False))
    if "_vs_normalize_course" in globals() and callable(globals()["_vs_normalize_course"]):
        c = globals()["_vs_normalize_course"](raw_c, idx, default_stream)
        c["hidden"] = is_hidden
        return c

    c = dict(raw_c or {})
    dur_m = _vb_re.search(r"(\d+)", str(c.get("duration_years") or c.get("years") or c.get("duration") or "4"))
    years = max(1, min(6, int(dur_m.group(1)) if dur_m else 4))
    cname = str(c.get("name") or c.get("course_name") or c.get("branch") or f"Course {idx + 1}").strip()
    cstream = str(c.get("stream") or c.get("category") or default_stream).strip()
    quota_type = str(c.get("quota_type") or "Management Quota (2026-27 Structure)").strip()

    yr_fee = round(_vb_norm_num(c.get("year_wise_fee") if c.get("year_wise_fee") not in (None, "") else c.get("annual_fee"), 0))
    tot_pkg = round(_vb_norm_num(c.get("total_package") if c.get("total_package") not in (None, "") else c.get("regular_fee"), yr_fee * years))
    if yr_fee == 0 and tot_pkg > 0:
        yr_fee = round(tot_pkg / years)
    if tot_pkg == 0 and yr_fee > 0:
        tot_pkg = yr_fee * years

    our_raw = c.get("our_total_package") if c.get("our_total_package") not in (None, "") else c.get("our_fee")
    our_pkg = round(_vb_norm_num(our_raw, tot_pkg))
    our_yr = round(our_pkg / years)
    disc_amt = max(0, tot_pkg - our_pkg)
    disc_pct = round((disc_amt / tot_pkg) * 100, 1) if tot_pkg > 0 else 0.0

    cid = str(c.get("id") or f"crs_{idx}_{_vb_uuid.uuid4().hex[:6]}")
    c.update({
        "id": cid,
        "name": cname,
        "course_name": cname,
        "branch": cname,
        "stream": cstream,
        "category": cstream,
        "quota_type": quota_type,
        "duration": f"{years} Years",
        "duration_years": years,
        "years": years,
        "year_wise_fee": yr_fee,
        "annual_fee": yr_fee,
        "fee": yr_fee,
        "yearly_fee": yr_fee,
        "total_package": tot_pkg,
        "regular_fee": tot_pkg,
        "package_fee": tot_pkg,
        "our_total_package": our_pkg,
        "our_fee": our_pkg,
        "discounted_fee": our_pkg,
        "offer_fee": our_pkg,
        "our_year_wise_fee": our_yr,
        "our_annual_fee": our_yr,
        "discount_pct": disc_pct,
        "discount_percent": disc_pct,
        "discount_amount": disc_amt,
        "eligibility": str(c.get("eligibility") or "10+2 PCM (Min 45%) | Management Quota").strip(),
        "notes": str(c.get("notes") or "").strip(),
        "hidden": is_hidden
    })
    return c


def _vb_site_state_files():
    base_dir = _vb_os.path.dirname(_vb_os.path.abspath(__file__))
    files = []
    if _VB_IS_VERCEL:
        files.append(_vb_os.path.join(_vb_tmp.gettempdir(), "vasista_runtime_state.json"))
    files.extend([
        _vb_os.path.join(base_dir, "portal_state.json"),
        _vb_os.path.join(base_dir, "data", "portal_state.json"),
        _vb_os.path.join(base_dir, "state.json"),
    ])
    return files


def _vb_read_site_state():
    for p in _vb_site_state_files():
        if _vb_os.path.exists(p):
            try:
                with open(p, "r", encoding="utf-8") as f:
                    d = _vb_json.load(f)
                if isinstance(d, dict) and isinstance(d.get("colleges"), list):
                    return d
            except Exception:
                continue
    if "_vs_read_state" in globals() and callable(globals()["_vs_read_state"]):
        try:
            return globals()["_vs_read_state"]()
        except Exception:
            pass
    return {"academic_year": "2027-28", "colleges": [], "audit_logs": []}


def _vb_save_colleges_to_vault(colleges, reason="Manual Save"):
    _vb_init_db()
    now_iso = _vb_dt.now().strftime("%Y-%m-%d %H:%M:%S")
    clean_cols = []
    seen_col_ids = set()
    seen_crs_ids = set()

    for idx, raw_col in enumerate(colleges or []):
        col = dict(raw_col or {})
        raw_cid = str(col.get("id") or f"col_{idx + 1}_{_vb_uuid.uuid4().hex[:6]}").strip()
        cid = raw_cid if raw_cid not in seen_col_ids else f"{raw_cid}_{idx + 1}_{_vb_uuid.uuid4().hex[:4]}"
        seen_col_ids.add(cid)

        cname = str(col.get("name") or f"College {idx + 1}").strip()
        cstream = str(col.get("stream") or col.get("category") or "Engineering & Technology").strip()
        img = str(col.get("image_url") or col.get("photo") or "/static/images/colleges/rvce.svg").strip()
        col_hidden = _vb_to_bool(col.get("hidden", False))

        norm_courses = []
        for r_idx, rc in enumerate(col.get("courses") or []):
            crs = _vb_norm_course(rc, r_idx, cstream)
            raw_crs_id = str(crs.get("id") or "").strip()
            if not raw_crs_id or raw_crs_id in seen_crs_ids:
                raw_crs_id = f"{cid}_crs_{r_idx + 1}_{_vb_uuid.uuid4().hex[:6]}"
            crs["id"] = raw_crs_id
            seen_crs_ids.add(raw_crs_id)
            norm_courses.append(crs)

        col.update({
            "id": cid,
            "name": cname,
            "short_name": str(col.get("short_name") or cname.split()[0]).strip(),
            "stream": cstream,
            "category": cstream,
            "academic_year": "2027-28",
            "location": str(col.get("location") or "Bengaluru, Karnataka").strip(),
            "rating": float(_vb_norm_num(col.get("rating"), 4.6)),
            "image_url": img,
            "photo": img,
            "placement_highlight": str(col.get("placement_highlight") or "").strip(),
            "description": str(col.get("description") or "").strip(),
            "hidden": col_hidden,
            "courses": norm_courses
        })
        clean_cols.append(col)

    try:
        with _vb_get_conn() as conn:
            conn.execute("DELETE FROM courses")
            conn.execute("DELETE FROM colleges")
            for idx, col in enumerate(clean_cols):
                conn.execute("""
                    INSERT OR REPLACE INTO colleges (
                        id, sort_order, name, short_name, stream, location, rating,
                        image_url, placement_highlight, description, hidden, raw_json, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (
                    col["id"], idx, col["name"], col["short_name"], col["stream"], col["location"],
                    col["rating"], col["image_url"], col["placement_highlight"], col["description"],
                    1 if col["hidden"] else 0,
                    _vb_json.dumps(col, ensure_ascii=False), now_iso
                ))
                for c_idx, crs in enumerate(col["courses"]):
                    conn.execute("""
                        INSERT OR REPLACE INTO courses (
                            id, college_id, sort_order, name, stream, quota_type, duration_years,
                            year_wise_fee, total_package, our_year_wise_fee, our_total_package,
                            discount_pct, discount_amount, eligibility, notes, hidden, raw_json
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, (
                        crs["id"], col["id"], c_idx, crs["name"], crs["stream"], crs["quota_type"],
                        crs["duration_years"], crs["year_wise_fee"], crs["total_package"],
                        crs["our_year_wise_fee"], crs["our_total_package"],
                        crs["discount_pct"], crs["discount_amount"],
                        crs["eligibility"], crs["notes"],
                        1 if crs.get("hidden") else 0,
                        _vb_json.dumps(crs, ensure_ascii=False)
                    ))
            conn.execute("INSERT OR REPLACE INTO vault_meta (k, v) VALUES ('last_synced', ?)", (now_iso,))
            conn.execute("INSERT OR REPLACE INTO vault_meta (k, v) VALUES ('last_reason', ?)", (reason,))
    except Exception:
        pass

    # Also mirror to Vercel KV / Upstash Redis if configured
    _vb_kv_push(clean_cols)

    # Save versioned snapshot
    try:
        snap_name = f"vault_snapshot_{_vb_dt.now().strftime('%Y%m%d_%H%M%S')}.json"
        snap_path = _vb_os.path.join(_VB_SNAP_DIR, snap_name)
        with open(snap_path, "w", encoding="utf-8") as sf:
            _vb_json.dump({
                "created_at": now_iso,
                "reason": reason,
                "college_count": len(clean_cols),
                "colleges": clean_cols
            }, sf, indent=2, ensure_ascii=False)
        all_snaps = sorted([f for f in _vb_os.listdir(_VB_SNAP_DIR) if f.endswith(".json")], reverse=True)
        for old_f in all_snaps[40:]:
            try:
                _vb_os.remove(_vb_os.path.join(_VB_SNAP_DIR, old_f))
            except Exception:
                pass
    except Exception:
        pass

    return clean_cols


def _vb_load_colleges_from_vault():
    _vb_init_db()
    cols = []
    meta = {}
    try:
        with _vb_get_conn() as conn:
            rows = conn.execute("SELECT raw_json, hidden FROM colleges ORDER BY sort_order ASC, rowid ASC").fetchall()
            for r in rows:
                try:
                    c = _vb_json.loads(r["raw_json"])
                    c["hidden"] = _vb_to_bool(c.get("hidden", r["hidden"]))
                    for crs in (c.get("courses") or []):
                        crs["hidden"] = _vb_to_bool(crs.get("hidden", False))
                    cols.append(c)
                except Exception:
                    continue
            meta_rows = conn.execute("SELECT k, v FROM vault_meta").fetchall()
            meta = {m["k"]: m["v"] for m in meta_rows}
    except Exception:
        pass

    if not cols:
        kv_cols = _vb_kv_pull()
        if kv_cols:
            cols = _vb_save_colleges_to_vault(kv_cols, reason="Loaded from Cloud KV")
    return cols, meta


def _vb_visible_projection(vault_cols):
    visible_cols = []
    for col in (vault_cols or []):
        if _vb_to_bool(col.get("hidden", False)):
            continue
        col_copy = dict(col)
        col_copy["hidden"] = False
        col_copy["courses"] = [
            dict(crs, hidden=False)
            for crs in (col.get("courses") or [])
            if not _vb_to_bool(crs.get("hidden", False))
        ]
        visible_cols.append(col_copy)
    return visible_cols


def _vb_push_vault_to_main_site(colleges=None, reason="Vault Sync"):
    if colleges is None:
        colleges, _ = _vb_load_colleges_from_vault()

    visible_cols = _vb_visible_projection(colleges)
    state = _vb_read_site_state()
    state["academic_year"] = "2027-28"
    state["colleges"] = visible_cols
    logs = state.setdefault("audit_logs", [])
    logs.insert(0, {
        "timestamp": _vb_dt.now().strftime("%Y-%m-%d %H:%M:%S"),
        "actor": "External Master Vault",
        "action": f"{reason} ({len(visible_cols)} visible / {len(colleges or [])} total colleges synced)"
    })
    state["audit_logs"] = logs[:200]

    for p in _vb_site_state_files():
        try:
            parent = _vb_os.path.dirname(p)
            if parent and not _vb_os.path.exists(parent):
                _vb_os.makedirs(parent, exist_ok=True)
            with open(p, "w", encoding="utf-8") as f:
                _vb_json.dump(state, f, indent=2, ensure_ascii=False)
        except Exception:
            continue
    return state


def _vb_bootstrap_vault():
    try:
        _vb_init_db()
        vault_cols, _ = _vb_load_colleges_from_vault()
        site_state = _vb_read_site_state()
        site_cols = site_state.get("colleges") if isinstance(site_state, dict) else []

        if not vault_cols and site_cols:
            saved = _vb_save_colleges_to_vault(site_cols, reason="Bootstrapped from Bundled State")
            _vb_push_vault_to_main_site(saved, reason="Synced Initial Visibility")
        elif vault_cols:
            _vb_push_vault_to_main_site(vault_cols, reason="Synced Vault to Runtime State")
    except Exception:
        pass


_vb_bootstrap_vault()


@app.before_request
def _vb_auto_heal_before_request():
    try:
        path = request.path or ""
        if path in ("/api/state", "/api/sync/state", "/api/admin/ocr/colleges"):
            vault_cols, _ = _vb_load_colleges_from_vault()
            if vault_cols:
                visible_cols = _vb_visible_projection(vault_cols)
                site_state = _vb_read_site_state()
                site_cols = site_state.get("colleges") if isinstance(site_state, dict) else []
                if not site_cols and visible_cols:
                    _vb_push_vault_to_main_site(vault_cols, reason="Auto-Healed Runtime State from Vault")
    except Exception:
        pass


@app.after_request
def _vb_mirror_admin_saves(response):
    try:
        path = request.path or ""
        if (
            request.method in ("POST", "PUT", "PATCH")
            and response.status_code < 400
            and response.is_json
            and path.startswith("/api/admin/")
            and not path.startswith("/api/vault/")
        ):
            data = response.get_json(silent=True) or {}
            st = data.get("state") if isinstance(data.get("state"), dict) else (data if isinstance(data.get("colleges"), list) else None)
            if st and isinstance(st.get("colleges"), list) and len(st["colleges"]) > 0:
                vault_cols, _ = _vb_load_colleges_from_vault()
                if not vault_cols:
                    _vb_save_colleges_to_vault(st["colleges"], reason=f"Mirrored from {path}")
                else:
                    by_id = {str(c.get("id")): c for c in vault_cols}
                    for inc in st["colleges"]:
                        cid = str(inc.get("id") or "")
                        if cid in by_id:
                            existing_col = by_id[cid]
                            hidden_courses = [crs for crs in (existing_col.get("courses") or []) if _vb_to_bool(crs.get("hidden"))]
                            merged_courses = list(inc.get("courses") or [])
                            seen_ids = {str(x.get("id")) for x in merged_courses}
                            for hc in hidden_courses:
                                if str(hc.get("id")) not in seen_ids:
                                    merged_courses.append(hc)
                            inc_copy = dict(inc)
                            inc_copy["hidden"] = _vb_to_bool(existing_col.get("hidden", False))
                            inc_copy["courses"] = merged_courses
                            by_id[cid] = inc_copy
                        else:
                            vault_cols.append(inc)
                    merged_all = [by_id.get(str(c.get("id")), c) for c in vault_cols]
                    _vb_save_colleges_to_vault(merged_all, reason=f"Mirrored from {path}")
                    _vb_push_vault_to_main_site(merged_all, reason=f"Re-synced Visibility after {path}")
    except Exception:
        pass
    return response


@app.route("/api/vault/data", methods=["GET"])
def api_vault_data():
    cols, meta = _vb_load_colleges_from_vault()
    snaps = []
    if _vb_os.path.exists(_VB_SNAP_DIR):
        for fn in sorted([f for f in _vb_os.listdir(_VB_SNAP_DIR) if f.endswith(".json")], reverse=True)[:20]:
            fp = _vb_os.path.join(_VB_SNAP_DIR, fn)
            try:
                with open(fp, "r", encoding="utf-8") as f:
                    sd = _vb_json.load(f)
                snaps.append({
                    "filename": fn,
                    "created_at": sd.get("created_at", fn),
                    "reason": sd.get("reason", "Snapshot"),
                    "college_count": sd.get("college_count", len(sd.get("colleges", [])))
                })
            except Exception:
                continue
    visible_col_count = sum(1 for c in cols if not _vb_to_bool(c.get("hidden")))
    hidden_col_count = len(cols) - visible_col_count
    total_courses = sum(len(c.get("courses") or []) for c in cols)
    hidden_courses = sum(1 for c in cols for crs in (c.get("courses") or []) if _vb_to_bool(crs.get("hidden")))
    kv_url, kv_tok = _vb_kv_creds()
    return jsonify({
        "ok": True,
        "environment": "Vercel Cloud" if _VB_IS_VERCEL else "Local Windows PC",
        "kv_connected": bool(kv_url and kv_tok),
        "db_path": _VB_DB_PATH,
        "snap_dir": _VB_SNAP_DIR,
        "meta": meta,
        "college_count": len(cols),
        "visible_college_count": visible_col_count,
        "hidden_college_count": hidden_col_count,
        "course_count": total_courses,
        "hidden_course_count": hidden_courses,
        "colleges": cols,
        "snapshots": snaps
    })


@app.route("/api/vault/toggle-hide", methods=["POST"])
def api_vault_toggle_hide():
    payload = request.get_json(silent=True) or {}
    college_id = str(payload.get("college_id") or "").strip()
    course_id = str(payload.get("course_id") or "").strip()

    cols, _ = _vb_load_colleges_from_vault()
    target_col = next((c for c in cols if str(c.get("id")) == college_id), None)
    if not target_col:
        return jsonify({"ok": False, "error": "College not found in Vault."}), 404

    if course_id:
        target_crs = next((crs for crs in (target_col.get("courses") or []) if str(crs.get("id")) == course_id), None)
        if not target_crs:
            return jsonify({"ok": False, "error": "Course not found in Vault."}), 404
        new_hidden = not _vb_to_bool(target_crs.get("hidden", False)) if "hidden" not in payload else _vb_to_bool(payload.get("hidden"))
        target_crs["hidden"] = new_hidden
        label = f"Course '{target_crs.get('name')}' ({target_col.get('short_name') or target_col.get('name')})"
    else:
        new_hidden = not _vb_to_bool(target_col.get("hidden", False)) if "hidden" not in payload else _vb_to_bool(payload.get("hidden"))
        target_col["hidden"] = new_hidden
        label = f"College '{target_col.get('name')}'"

    action_word = "Hidden from Main Website" if new_hidden else "Unhidden (Visible on Main Website)"
    saved_cols = _vb_save_colleges_to_vault(cols, reason=f"{action_word}: {label}")
    _vb_push_vault_to_main_site(saved_cols, reason=f"{action_word}: {label}")

    return jsonify({
        "ok": True,
        "hidden": new_hidden,
        "message": f"{label} is now {action_word}.",
        "colleges": saved_cols
    })


@app.route("/api/vault/save-college", methods=["POST"])
def api_vault_save_college():
    payload = request.get_json(silent=True) or {}
    incoming = payload.get("college") or {}
    sync_now = bool(payload.get("sync_now", True))

    if not str(incoming.get("name") or "").strip():
        return jsonify({"ok": False, "error": "College name is required."}), 400

    cols, _ = _vb_load_colleges_from_vault()
    cid = str(incoming.get("id") or "").strip()
    idx = next((i for i, c in enumerate(cols) if str(c.get("id")) == cid), -1)

    if idx < 0:
        incoming["id"] = f"col_{int(_vb_dt.now().timestamp())}_{_vb_uuid.uuid4().hex[:4]}"
        cols.append(incoming)
    else:
        cols[idx] = incoming

    saved_cols = _vb_save_colleges_to_vault(cols, reason=f"Updated {incoming.get('name')}")
    if sync_now:
        _vb_push_vault_to_main_site(saved_cols, reason=f"Synced {incoming.get('name')}")

    return jsonify({
        "ok": True,
        "message": f"Saved '{incoming.get('name')}' to Vault" + (" & synced to Main Website!" if sync_now else "."),
        "college_id": incoming["id"],
        "colleges": saved_cols
    })


@app.route("/api/vault/delete-college", methods=["POST"])
def api_vault_delete_college():
    payload = request.get_json(silent=True) or {}
    cid = str(payload.get("college_id") or "").strip()
    cols, _ = _vb_load_colleges_from_vault()
    target = next((c for c in cols if str(c.get("id")) == cid), None)
    if not target:
        return jsonify({"ok": False, "error": "College not found in Vault."}), 404

    remaining = [c for c in cols if str(c.get("id")) != cid]
    saved_cols = _vb_save_colleges_to_vault(remaining, reason=f"Deleted {target.get('name')}")
    _vb_push_vault_to_main_site(saved_cols, reason=f"Synced deletion of {target.get('name')}")
    return jsonify({"ok": True, "message": f"Removed '{target.get('name')}' (backup snapshot saved).", "colleges": saved_cols})


@app.route("/api/vault/push-to-site", methods=["POST"])
def api_vault_push_to_site():
    cols, _ = _vb_load_colleges_from_vault()
    visible_cols = _vb_visible_projection(cols)
    _vb_push_vault_to_main_site(cols, reason="Manual Force-Push from Master Vault")
    return jsonify({"ok": True, "message": f"Synced {len(visible_cols)} visible colleges (with {len(cols) - len(visible_cols)} hidden) to the Main Website!"})


@app.route("/api/vault/restore-snapshot", methods=["POST"])
def api_vault_restore_snapshot():
    payload = request.get_json(silent=True) or {}
    fn = _vb_os.path.basename(str(payload.get("filename") or ""))
    fp = _vb_os.path.join(_VB_SNAP_DIR, fn)
    if not fn or not _vb_os.path.exists(fp):
        return jsonify({"ok": False, "error": "Snapshot file not found."}), 404

    with open(fp, "r", encoding="utf-8") as f:
        sd = _vb_json.load(f)
    snap_cols = sd.get("colleges") or []
    if not snap_cols:
        return jsonify({"ok": False, "error": "Snapshot contains no colleges."}), 400

    saved_cols = _vb_save_colleges_to_vault(snap_cols, reason=f"Restored Snapshot {fn}")
    _vb_push_vault_to_main_site(saved_cols, reason=f"Synced Restored Snapshot {fn}")
    return jsonify({"ok": True, "message": f"Restored {len(saved_cols)} colleges from {fn} & synced to Main Website!"})


@app.route("/api/vault/export", methods=["GET"])
def api_vault_export():
    fmt = (request.args.get("format") or "json").lower()
    cols, _ = _vb_load_colleges_from_vault()
    ts = _vb_dt.now().strftime("%Y%m%d_%H%M")

    if fmt == "csv":
        out = _vb_io.StringIO()
        writer = _vb_csv.writer(out)
        writer.writerow([
            "college_id", "college_name", "college_hidden", "college_stream", "location", "rating", "image_url", "placement_highlight",
            "course_id", "course_name", "course_hidden", "course_stream", "quota_type", "duration_years",
            "year_wise_fee", "total_package", "our_year_wise_fee", "our_total_package", "eligibility", "notes"
        ])
        for col in cols:
            for crs in (col.get("courses") or []):
                writer.writerow([
                    col.get("id", ""), col.get("name", ""), 1 if col.get("hidden") else 0,
                    col.get("stream", ""), col.get("location", ""),
                    col.get("rating", 4.5), col.get("image_url", ""), col.get("placement_highlight", ""),
                    crs.get("id", ""), crs.get("name", ""), 1 if crs.get("hidden") else 0,
                    crs.get("stream", ""), crs.get("quota_type", ""),
                    crs.get("duration_years", 4), crs.get("year_wise_fee", 0), crs.get("total_package", 0),
                    crs.get("our_year_wise_fee", 0), crs.get("our_total_package", 0),
                    crs.get("eligibility", ""), crs.get("notes", "")
                ])
        return _vb_Response(
            out.getvalue(),
            mimetype="text/csv",
            headers={"Content-Disposition": f"attachment; filename=vasista_master_vault_{ts}.csv"}
        )

    payload = _vb_json.dumps({"exported_at": ts, "academic_year": "2027-28", "colleges": cols}, indent=2, ensure_ascii=False)
    return _vb_Response(
        payload,
        mimetype="application/json",
        headers={"Content-Disposition": f"attachment; filename=vasista_master_vault_{ts}.json"}
    )


@app.route("/api/vault/import", methods=["POST"])
def api_vault_import():
    mode = (request.form.get("mode") or "merge").lower()
    up = request.files.get("file")
    if not up or not up.filename:
        return jsonify({"ok": False, "error": "Please select a .json or .csv file to upload."}), 400

    raw_bytes = up.read()
    text = raw_bytes.decode("utf-8-sig", errors="replace")
    fname = up.filename.lower()
    imported_cols = []

    if fname.endswith(".json"):
        parsed = _vb_json.loads(text)
        imported_cols = parsed.get("colleges") if isinstance(parsed, dict) else (parsed if isinstance(parsed, list) else [])
    elif fname.endswith(".csv"):
        reader = _vb_csv.DictReader(_vb_io.StringIO(text))
        by_col = {}
        for row in reader:
            cname = (row.get("college_name") or "").strip()
            if not cname:
                continue
            cid = (row.get("college_id") or cname.lower().replace(" ", "_")).strip()
            if cid not in by_col:
                by_col[cid] = {
                    "id": cid,
                    "name": cname,
                    "hidden": _vb_to_bool(row.get("college_hidden", False)),
                    "stream": (row.get("college_stream") or "Engineering & Technology").strip(),
                    "location": (row.get("location") or "Bengaluru, Karnataka").strip(),
                    "rating": float(_vb_norm_num(row.get("rating"), 4.6)),
                    "image_url": (row.get("image_url") or "/static/images/colleges/rvce.svg").strip(),
                    "placement_highlight": (row.get("placement_highlight") or "").strip(),
                    "courses": []
                }
            crs_name = (row.get("course_name") or "").strip()
            if crs_name:
                by_col[cid]["courses"].append({
                    "id": (row.get("course_id") or "").strip(),
                    "name": crs_name,
                    "hidden": _vb_to_bool(row.get("course_hidden", False)),
                    "stream": (row.get("course_stream") or by_col[cid]["stream"]).strip(),
                    "quota_type": (row.get("quota_type") or "Management Quota (2026-27 Structure)").strip(),
                    "duration_years": int(_vb_norm_num(row.get("duration_years"), 4)),
                    "year_wise_fee": round(_vb_norm_num(row.get("year_wise_fee"), 0)),
                    "total_package": round(_vb_norm_num(row.get("total_package"), 0)),
                    "our_total_package": round(_vb_norm_num(row.get("our_total_package"), 0)),
                    "eligibility": (row.get("eligibility") or "").strip(),
                    "notes": (row.get("notes") or "").strip()
                })
        imported_cols = list(by_col.values())
    else:
        return jsonify({"ok": False, "error": "Unsupported format. Upload a .json or .csv file."}), 400

    if not imported_cols:
        return jsonify({"ok": False, "error": "No valid college records found in uploaded file."}), 400

    if mode == "replace":
        final_cols = imported_cols
    else:
        existing_cols, _ = _vb_load_colleges_from_vault()
        by_name = {c["name"].strip().lower(): i for i, c in enumerate(existing_cols)}
        for ic in imported_cols:
            key = str(ic.get("name") or "").strip().lower()
            if key in by_name:
                ic["id"] = existing_cols[by_name[key]]["id"]
                existing_cols[by_name[key]] = ic
            else:
                existing_cols.append(ic)
        final_cols = existing_cols

    saved_cols = _vb_save_colleges_to_vault(final_cols, reason=f"Imported {up.filename} ({mode})")
    _vb_push_vault_to_main_site(saved_cols, reason=f"Synced Imported File {up.filename}")
    return jsonify({"ok": True, "message": f"Imported {len(imported_cols)} colleges from {up.filename} & synced to Main Website!"})



@app.route("/vault-manager", methods=["GET"])
@app.route("/vault", methods=["GET"])
@app.route("/valut-manager", methods=["GET"])
@app.route("/valut", methods=["GET"])
def page_vault_manager():
    return r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Vasista Master College & Fee Vault Manager (2027-28)</title>
<style>
  :root { --bg:#090d16; --card:#111827; --card2:#0b1120; --border:#1f2937; --accent:#38bdf8; --green:#10b981; --amber:#f59e0b; --red:#ef4444; --text:#f8fafc; --muted:#94a3b8; }
  * { box-sizing:border-box; font-family: 'Segoe UI', system-ui, sans-serif; }
  body { margin:0; background:var(--bg); color:var(--text); }
  .lock-screen { position:fixed; inset:0; background:radial-gradient(circle at top, #1e293b 0%, #060913 75%); display:flex; align-items:center; justify-content:center; z-index:10000; padding:18px; }
  .lock-screen.hidden { display:none; }
  .lock-card { width:100%; max-width:410px; background:#0f172a; border:1px solid #334155; border-radius:18px; padding:26px; box-shadow:0 25px 70px rgba(0,0,0,0.75); }
  .lock-card h2 { margin:0 0 6px; font-size:1.22rem; display:flex; align-items:center; gap:8px; }
  .lock-card p { margin:0 0 18px; font-size:0.84rem; color:var(--muted); line-height:1.45; }
  .lock-err { background:rgba(239,68,68,0.16); border:1px solid rgba(239,68,68,0.45); color:#fca5a5; padding:9px 12px; border-radius:8px; font-size:0.82rem; margin-bottom:12px; display:none; }
  .topbar { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; padding:14px 22px; background:#0f172a; border-bottom:1px solid var(--border); position:sticky; top:0; z-index:50; }
  .topbar h1 { margin:0; font-size:1.12rem; display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
  .pill { font-size:0.74rem; padding:4px 10px; border-radius:999px; background:rgba(16,185,129,0.16); color:#34d399; border:1px solid rgba(16,185,129,0.4); font-weight:700; }
  .pill-warn { font-size:0.74rem; padding:4px 10px; border-radius:999px; background:rgba(245,158,11,0.18); color:#fbbf24; border:1px solid rgba(245,158,11,0.45); font-weight:700; }
  .pill-hidden { font-size:0.68rem; padding:2px 8px; border-radius:999px; background:rgba(245,158,11,0.18); color:#fbbf24; border:1px solid rgba(245,158,11,0.45); font-weight:700; }
  .pill-visible { font-size:0.68rem; padding:2px 8px; border-radius:999px; background:rgba(16,185,129,0.15); color:#34d399; border:1px solid rgba(16,185,129,0.35); font-weight:700; }
  .cloud-banner { max-width:1420px; margin:14px auto 0; padding:12px 18px; border-radius:12px; background:rgba(245,158,11,0.12); border:1px solid rgba(245,158,11,0.45); display:none; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; }
  .container { max-width:1420px; margin:16px auto; padding:0 18px 60px; display:grid; grid-template-columns: 360px 1fr; gap:18px; }
  @media(max-width: 960px){ .container { grid-template-columns: 1fr; } }
  .panel { background:var(--card); border:1px solid var(--border); border-radius:14px; padding:16px; }
  .col-item { padding:10px 12px; border-radius:10px; border:1px solid transparent; cursor:pointer; margin-bottom:7px; background:var(--card2); display:flex; justify-content:space-between; align-items:center; gap:8px; }
  .col-item:hover { border-color:#334155; }
  .col-item.active { border-color:var(--accent); background:rgba(56,189,248,0.12); }
  .col-item.is-hidden { opacity:0.72; border-left:3px solid var(--amber); }
  .grid { display:grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap:10px; margin-bottom:12px; }
  label { display:block; font-size:0.74rem; color:var(--muted); margin-bottom:4px; font-weight:600; }
  input, select, textarea { width:100%; padding:9px 11px; border-radius:8px; border:1px solid #334155; background:#020617; color:#fff; font-size:0.86rem; }
  input:focus { outline:none; border-color:var(--accent); }
  .btn { padding:8px 13px; border-radius:8px; border:none; font-weight:700; font-size:0.81rem; cursor:pointer; text-decoration:none; display:inline-flex; align-items:center; justify-content:center; gap:6px; }
  .btn:disabled { opacity:0.55; cursor:not-allowed; }
  .btn-primary { background:#2563eb; color:#fff; }
  .btn-green { background:var(--green); color:#052e16; }
  .btn-amber { background:rgba(245,158,11,0.2); color:#fbbf24; border:1px solid rgba(245,158,11,0.45); }
  .btn-ghost { background:#1e293b; color:#f8fafc; border:1px solid #334155; }
  .btn-danger { background:rgba(239,68,68,0.2); color:#fca5a5; border:1px solid rgba(239,68,68,0.4); }
  .btn-sm { padding:5px 9px; font-size:0.75rem; }
  .course-card { background:var(--card2); border:1px solid #1e293b; border-radius:10px; padding:12px; margin-bottom:10px; }
  .course-card.is-hidden { opacity:0.65; border:1px dashed rgba(245,158,11,0.55); background:rgba(245,158,11,0.04); }
  .course-head { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px; border-bottom:1px solid #1e293b; padding-bottom:6px; }
  .status-bar { font-size:0.84rem; font-weight:600; color:var(--accent); margin-bottom:10px; padding:8px 12px; background:#0b1120; border-radius:8px; border:1px solid #1e293b; }
  .vis-banner { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; padding:10px 14px; border-radius:10px; margin-bottom:14px; }
  .vis-banner.visible { background:rgba(16,185,129,0.1); border:1px solid rgba(16,185,129,0.35); }
  .vis-banner.hidden { background:rgba(245,158,11,0.12); border:1px solid rgba(245,158,11,0.45); }
  .modal-backdrop { position:fixed; inset:0; background:rgba(2,6,23,0.78); backdrop-filter:blur(4px); display:none; align-items:center; justify-content:center; z-index:9999; padding:16px; }
  .modal-backdrop.open { display:flex; }
  .modal-card { width:100%; max-width:580px; background:#0f172a; border:1px solid #334155; border-radius:16px; box-shadow:0 24px 60px rgba(0,0,0,0.65); overflow:hidden; }
  .modal-head { padding:14px 18px; background:#1e293b; display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #334155; }
  .modal-body { padding:18px; max-height:72vh; overflow-y:auto; font-size:0.88rem; line-height:1.5; }
  .receipt-box { background:#020617; border:1px solid #1e293b; border-radius:10px; padding:12px; margin:10px 0; }
  .receipt-box h4 { margin:0 0 6px; font-size:0.78rem; text-transform:uppercase; letter-spacing:0.04em; color:var(--accent); }
  .receipt-list { margin:0; padding-left:18px; color:#e2e8f0; }
  .receipt-list li { margin-bottom:4px; }
  .modal-foot { padding:12px 18px; background:#0b1120; border-top:1px solid #1e293b; display:flex; justify-content:flex-end; gap:8px; flex-wrap:wrap; }
</style>
</head>
<body>

<div class="lock-screen" id="vaultLockScreen">
  <div class="lock-card">
    <h2>?? Vasista Master Vault</h2>
    <p>Restricted access. Enter your Master Vault username and passcode to manage colleges, courses, and fees.</p>
    <div class="lock-err" id="vaultLoginErr"></div>
    <form onsubmit="submitVaultLogin(event)">
      <div style="margin-bottom:12px;">
        <label for="vLoginUser">Username</label>
        <input id="vLoginUser" type="text" autocomplete="username" placeholder="Enter username" required>
      </div>
      <div style="margin-bottom:16px;">
        <label for="vLoginPass">Vault Passcode</label>
        <input id="vLoginPass" type="password" autocomplete="current-password" placeholder="Enter passcode" required>
      </div>
      <button type="submit" class="btn btn-green" id="vLoginBtn" style="width:100%;padding:10px;">?? Unlock Master Vault</button>
    </form>
    <div style="margin-top:14px;text-align:center;">
      <a href="/" style="color:var(--muted);font-size:0.8rem;text-decoration:none;">? Back to User Dashboard</a>
    </div>
  </div>
</div>

<div id="vaultAppShell" style="display:none;">
  <div class="topbar">
    <div>
      <h1>??? Vasista Master College & Fee Vault Manager <span class="pill" id="envBadge">Loading...</span></h1>
      <small style="color:var(--muted);" id="vaultPathHint">Authenticated as superadmin</small>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button type="button" class="btn btn-primary" onclick="pushVaultToSite()">?? Force-Sync Visible to Main Website</button>
      <button type="button" class="btn btn-green" onclick="prepareDragDropFolder()">?? Prepare Folder for Vercel Drop</button>
      <button type="button" class="btn btn-ghost" id="publishVercelBtn" onclick="publishLiveToVercel()">?? CLI Deploy</button>
      <a class="btn btn-ghost" href="https://vasista-career-portal-live.vercel.app/" target="_blank">?? Live Vercel Site ?</a>
      <a class="btn btn-ghost" href="/" target="_blank">?? Open Main Dashboard ?</a>
      <button type="button" class="btn btn-danger" onclick="lockVaultNow()">?? Lock Vault</button>
    </div>
  </div>

  <div class="cloud-banner" id="vercelEphemeralBanner">
    <div style="font-size:0.83rem;line-height:1.45;">
      <strong style="color:#fbbf24;">?? Vercel Cloud Snapshot Mode:</strong>
      Make permanent edits in your <strong>Local PC Vault Manager</strong> (<code>http://127.0.0.1:5000/vault-manager</code>) or connect Upstash Cloud KV for instant multi-device sync.
    </div>
    <button type="button" class="btn btn-amber btn-sm" onclick="connectCloudKvFromUi()">?? Connect Cloud KV Auto-Sync</button>
  </div>

  <div class="container">
    <div>
      <div class="panel" style="margin-bottom:16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <strong id="vaultCountLabel" style="font-size:0.85rem;">Colleges (Loading...)</strong>
          <button type="button" class="btn btn-green btn-sm" onclick="createNewCollege()">+ New College</button>
        </div>
        <div id="collegeList" style="max-height:460px;overflow-y:auto;"></div>
      </div>

      <div class="panel" style="margin-bottom:16px;">
        <strong style="display:block;margin-bottom:8px;">?? Upload / Download Master Data</strong>
        <div style="display:flex;gap:6px;margin-bottom:10px;">
          <button type="button" class="btn btn-ghost btn-sm" onclick="exportVaultFile('json')">? Export JSON</button>
          <button type="button" class="btn btn-ghost btn-sm" onclick="exportVaultFile('csv')">? Export CSV</button>
        </div>
        <input type="file" id="importFile" accept=".json,.csv" style="margin-bottom:6px;">
        <select id="importMode" style="margin-bottom:8px;">
          <option value="merge">Merge / Update Matching Colleges</option>
          <option value="replace">Replace All Colleges</option>
        </select>
        <button type="button" class="btn btn-primary btn-sm" style="width:100%;justify-content:center;" onclick="uploadImportFile()">? Upload & Sync to Main Website</button>
      </div>

      <div class="panel">
        <strong style="display:block;margin-bottom:8px;">?? Auto-Snapshots (1-Click Restore)</strong>
        <div id="snapshotList" style="max-height:210px;overflow-y:auto;font-size:0.78rem;"></div>
      </div>
    </div>

    <div class="panel">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
        <h2 style="margin:0;font-size:1.05rem;">??? Edit College Details, Visibility, Courses & Offer Prices</h2>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-danger btn-sm" onclick="deleteActiveCollege()">?? Delete College</button>
          <button type="button" class="btn btn-green" onclick="saveActiveCollege()">?? Save to Vault & Sync Website</button>
        </div>
      </div>
      <div id="globalStatus" class="status-bar">Loading Master Vault...</div>

      <div id="collegeVisibilityBanner" class="vis-banner visible">
        <div>
          <strong id="visBannerTitle">??? College Status: Visible on Main Website</strong>
          <div id="visBannerSub" style="font-size:0.78rem;color:var(--muted);">Students and users can view this college and its visible courses on the User Dashboard.</div>
        </div>
        <button type="button" id="toggleCollegeHideBtn" class="btn btn-amber btn-sm" onclick="toggleActiveCollegeVisibility()">?? Hide College from Main Website</button>
      </div>

      <div class="grid">
        <div style="grid-column:span 2;"><label>College Name (2027-28 Title)</label><input id="fName"></div>
        <div><label>Short Name</label><input id="fShort"></div>
        <div><label>Stream / Category</label><input id="fStream"></div>
        <div style="grid-column:span 2;"><label>Location</label><input id="fLoc"></div>
        <div><label>Rating</label><input id="fRating" type="number" step="0.1" min="1" max="5"></div>
        <div><label>Campus Photo Path / URL</label><input id="fPhoto"></div>
        <div style="grid-column:span 2;"><label>Placement Highlight</label><input id="fPlacement"></div>
        <div style="grid-column:span 2;"><label>Description</label><input id="fDesc"></div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin:14px 0 8px;">
        <strong style="color:#facc15;">?? Courses & Independent Year-Wise / Total Package Pricing</strong>
        <button type="button" class="btn btn-ghost btn-sm" onclick="addCourseRow()">+ Add Branch / Course</button>
      </div>
      <div id="courseCards"></div>
    </div>
  </div>
</div>

<div class="modal-backdrop" id="actionModal" onclick="if(event.target===this) closeActionModal()">
  <div class="modal-card">
    <div class="modal-head">
      <strong id="modalTitle" style="font-size:0.98rem;">? Action & Sync Receipt</strong>
      <button type="button" class="btn btn-ghost btn-sm" onclick="closeActionModal()">? Close</button>
    </div>
    <div class="modal-body">
      <div id="modalSummary" style="font-weight:600;color:#f8fafc;"></div>
      <div class="receipt-box">
        <h4>?? What Changed</h4>
        <ul class="receipt-list" id="modalChangesList"></ul>
      </div>
      <div class="receipt-box">
        <h4>?? Where It Updated & Synced</h4>
        <ul class="receipt-list" id="modalTargetsList"></ul>
      </div>
    </div>
    <div class="modal-foot">
      <a class="btn btn-ghost btn-sm" href="/" target="_blank">?? Verify on Main Dashboard ?</a>
      <button type="button" class="btn btn-primary btn-sm" onclick="closeActionModal()">OK, Got It</button>
    </div>
  </div>
</div>

<script>
let vaultToken = "";
try { vaultToken = sessionStorage.getItem("vasista_vault_tok_v1") || ""; } catch (e) {}
let vaultColleges = [];
let activeCol = null;
let originalColSnapshot = null;
let vaultEnvInfo = { environment: "Local Windows PC", kv_connected: false, db_path: "" };
let isBusy = false;
let lastKnownAllHash = null;
let vaultPollTimer = null;

function vaultHeaders(extra) {
  const h = Object.assign({}, extra || {});
  if (vaultToken) h["X-Vault-Token"] = vaultToken;
  return h;
}

function showLockScreen(errMsg) {
  if (vaultPollTimer) { clearInterval(vaultPollTimer); vaultPollTimer = null; }
  document.getElementById("vaultAppShell").style.display = "none";
  const ls = document.getElementById("vaultLockScreen");
  ls.classList.remove("hidden");
  const errEl = document.getElementById("vaultLoginErr");
  if (errMsg) {
    errEl.textContent = errMsg;
    errEl.style.display = "block";
  } else {
    errEl.style.display = "none";
  }
}

function showUnlockedApp() {
  document.getElementById("vaultLockScreen").classList.add("hidden");
  document.getElementById("vaultAppShell").style.display = "block";
  startVaultSyncPolling();
  loadVault();
}

async function checkInitialVaultAuth() {
  try {
    const r = await fetch("/api/vault/auth-status?_ts=" + Date.now(), {
      headers: vaultHeaders(),
      cache: "no-store"
    });
    const d = await r.json();
    if (d && d.authenticated) {
      showUnlockedApp();
      return;
    }
  } catch (e) {}
  showLockScreen("");
}

async function submitVaultLogin(ev) {
  ev.preventDefault();
  const btn = document.getElementById("vLoginBtn");
  const errEl = document.getElementById("vaultLoginErr");
  const username = document.getElementById("vLoginUser").value.trim();
  const password = document.getElementById("vLoginPass").value.trim();
  btn.disabled = true;
  errEl.style.display = "none";
  try {
    const r = await fetch("/api/vault/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: username, password: password })
    });
    const d = await r.json();
    if (!r.ok || !d.ok) {
      errEl.textContent = "? " + (d.error || "Invalid username or passcode.");
      errEl.style.display = "block";
      return;
    }
    vaultToken = d.token || "";
    try { sessionStorage.setItem("vasista_vault_tok_v1", vaultToken); } catch (e) {}
    document.getElementById("vLoginPass").value = "";
    showUnlockedApp();
  } catch (err) {
    errEl.textContent = "? Login failed: " + err.message;
    errEl.style.display = "block";
  } finally {
    btn.disabled = false;
  }
}

async function lockVaultNow() {
  vaultToken = "";
  try { sessionStorage.removeItem("vasista_vault_tok_v1"); } catch (e) {}
  try { await fetch("/api/vault/logout", { method: "POST" }); } catch (e) {}
  showLockScreen("Vault locked. Enter credentials to unlock.");
}

function esc(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showActionReceipt(opts) {
  const title = opts.title || "Action Completed";
  const ok = opts.ok !== false;
  const summary = opts.summary || "";
  const changes = Array.isArray(opts.changes) && opts.changes.length ? opts.changes : ["Operation completed."];
  const isCloudNoKv = vaultEnvInfo.environment === "Vercel Cloud" && !vaultEnvInfo.kv_connected;
  const defaultTargets = isCloudNoKv
    ? [
        "Vercel Cloud Temp DB (" + (vaultEnvInfo.db_path || "/tmp") + ")",
        "Note: Use Local PC Vault Manager (http://127.0.0.1:5000/vault-manager) for permanent cloud updates"
      ]
    : [
        "Master Vault SQLite DB (" + (vaultEnvInfo.db_path || "C:/Vasista_Master_Vault/vasista_vault.db") + ")",
        "Bundled Project Files (vault_seed.json & portal_state.json)",
        "Admin Panel & Live User Dashboard (Auto-synced smoothly)"
      ];
  const targets = Array.isArray(opts.targets) && opts.targets.length ? opts.targets : defaultTargets;

  document.getElementById("modalTitle").textContent = (ok ? "? " : "?? ") + title;
  document.getElementById("modalSummary").textContent = summary;
  document.getElementById("modalChangesList").innerHTML = changes.map(function(item) {
    return "<li>" + esc(item) + "</li>";
  }).join("");
  document.getElementById("modalTargetsList").innerHTML = targets.map(function(item) {
    return "<li>" + esc(item) + "</li>";
  }).join("");
  document.getElementById("actionModal").classList.add("open");
}

function closeActionModal() {
  document.getElementById("actionModal").classList.remove("open");
}

function pingMainWebsiteSync() {
  try { localStorage.setItem("vasista_sync_ping_v15", JSON.stringify({ ts: Date.now() })); } catch (e) {}
  try {
    const bc = new BroadcastChannel("vasista_vault_sync_v15");
    bc.postMessage({ type: "VAULT_UPDATED", ts: Date.now() });
    bc.close();
  } catch (e) {}
}

function renderSidebarOnly() {
  const listEl = document.getElementById("collegeList");
  const prevScroll = listEl.scrollTop;
  const visCount = vaultColleges.filter(function(c) { return !c.hidden; }).length;
  document.getElementById("vaultCountLabel").textContent =
    "Colleges (" + visCount + " Visible / " + (vaultColleges.length - visCount) + " Hidden)";

  if (!vaultColleges.length) {
    listEl.innerHTML = "<div style='padding:12px;color:var(--muted);font-size:0.84rem;'>No colleges in Vault yet. Click <strong>+ New College</strong> above to add one.</div>";
    return;
  }

  listEl.innerHTML = vaultColleges.map(function(c) {
    const isHid = Boolean(c.hidden);
    const visCrs = (c.courses || []).filter(function(x) { return !x.hidden; }).length;
    const totCrs = (c.courses || []).length;
    const isAct = activeCol && String(activeCol.id) === String(c.id);
    return (
      '<div class="col-item ' + (isAct ? 'active' : '') + ' ' + (isHid ? 'is-hidden' : '') + '" onclick="selectCollege('' + esc(c.id) + '')">' +
        '<div style="min-width:0;flex:1;">' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
            '<strong style="font-size:0.83rem;">' + esc(c.name) + '</strong>' +
            (isHid ? '<span class="pill-hidden">HIDDEN</span>' : '') +
          '</div>' +
          '<small style="color:var(--muted);">' + visCrs + '/' + totCrs + ' courses visible ? ' + esc(c.short_name || '') + '</small>' +
        '</div>' +
        '<button type="button" class="btn ' + (isHid ? 'btn-green' : 'btn-amber') + ' btn-sm" onclick="event.stopPropagation(); quickToggleCollegeHide('' + esc(c.id) + '')">' +
          (isHid ? '??? Show' : '?? Hide') +
        '</button>' +
      '</div>'
    );
  }).join("");
  listEl.scrollTop = prevScroll;
}

async function loadVault(selectId) {
  const st = document.getElementById("globalStatus");
  try {
    const r = await fetch("/api/vault/data?_ts=" + Date.now(), {
      headers: vaultHeaders(),
      cache: "no-store"
    });
    if (r.status === 401) {
      showLockScreen("Session expired. Please sign in again.");
      return;
    }
    const d = await r.json();
    if (!d.ok) {
      st.textContent = "? Failed to load Vault: " + (d.error || "Unknown error");
      return;
    }
    vaultColleges = d.colleges || [];
    vaultEnvInfo = { environment: d.environment, kv_connected: d.kv_connected, db_path: d.db_path };

    const badge = document.getElementById("envBadge");
    badge.textContent = d.kv_connected ? (d.environment + " + Cloud KV") : d.environment;
    badge.className = (d.environment === "Vercel Cloud" && !d.kv_connected) ? "pill-warn" : "pill";

    const banner = document.getElementById("vercelEphemeralBanner");
    banner.style.display = (d.environment === "Vercel Cloud" && !d.kv_connected) ? "flex" : "none";

    document.getElementById("vaultPathHint").textContent = "Signed in as superadmin ? Vault DB: " + d.db_path;
    renderSidebarOnly();

    const snapEl = document.getElementById("snapshotList");
    snapEl.innerHTML = (d.snapshots || []).map(function(s) {
      return (
        '<div style="padding:7px;border-bottom:1px solid #1e293b;display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
          '<div><strong>' + esc(s.created_at) + '</strong><br><span style="color:var(--muted);">' + esc(s.reason) + ' (' + s.college_count + ')</span></div>' +
          '<button type="button" class="btn btn-ghost btn-sm" onclick="restoreSnap('' + esc(s.filename) + '')">Restore</button>' +
        '</div>'
      );
    }).join("") || "<span style='color:var(--muted);'>No snapshots yet.</span>";

    const targetId = selectId || (activeCol && activeCol.id) || (vaultColleges[0] && vaultColleges[0].id);
    if (targetId) selectCollege(targetId);
    else createNewCollege(true);
    st.textContent = "? Loaded " + vaultColleges.length + " colleges. Ready.";
  } catch (err) {
    st.textContent = "? Error loading Vault: " + err.message;
  }
}

function updateCollegeVisibilityBanner() {
  if (!activeCol) return;
  const isHid = Boolean(activeCol.hidden);
  const banner = document.getElementById("collegeVisibilityBanner");
  const title = document.getElementById("visBannerTitle");
  const sub = document.getElementById("visBannerSub");
  const btn = document.getElementById("toggleCollegeHideBtn");

  banner.className = "vis-banner " + (isHid ? "hidden" : "visible");
  if (isHid) {
    title.textContent = "?? College Status: HIDDEN from Main Website";
    sub.textContent = "Stored safely in Vault, hidden from User Dashboard & Main Website.";
    btn.className = "btn btn-green btn-sm";
    btn.textContent = "??? Unhide & Show on Main Website";
  } else {
    title.textContent = "??? College Status: VISIBLE on Main Website";
    sub.textContent = "Live on User Dashboard and Admin Panel.";
    btn.className = "btn btn-amber btn-sm";
    btn.textContent = "?? Hide College from Main Website";
  }
}

function selectCollege(id) {
  const found = vaultColleges.find(function(c) { return String(c.id) === String(id); });
  if (!found) return;
  activeCol = JSON.parse(JSON.stringify(found));
  originalColSnapshot = JSON.parse(JSON.stringify(found));
  renderSidebarOnly();

  document.getElementById("fName").value = activeCol.name || "";
  document.getElementById("fShort").value = activeCol.short_name || "";
  document.getElementById("fStream").value = activeCol.stream || "";
  document.getElementById("fLoc").value = activeCol.location || "";
  document.getElementById("fRating").value = activeCol.rating || 4.6;
  document.getElementById("fPhoto").value = activeCol.image_url || "";
  document.getElementById("fPlacement").value = activeCol.placement_highlight || "";
  document.getElementById("fDesc").value = activeCol.description || "";
  updateCollegeVisibilityBanner();
  renderCourses();
}

function createNewCollege(silent) {
  activeCol = {
    id: "",
    name: "New Engineering College ? 2027-28 Admissions",
    short_name: "NEW",
    stream: "Engineering & Technology",
    location: "Bengaluru, Karnataka",
    rating: 4.5,
    image_url: "/static/images/colleges/rvce.svg",
    placement_highlight: "2027-28 Admissions Open",
    description: "",
    hidden: false,
    courses: [{
      id: "",
      name: "B.E. Computer Science & Engineering (CSE)",
      stream: "CSE & Core Computing",
      quota_type: "Management Quota (2026-27 Structure)",
      duration_years: 4,
      year_wise_fee: 500000,
      our_year_wise_fee: 500000,
      total_package: 0,
      our_total_package: 0,
      eligibility: "10+2 PCM (Min 45%)",
      notes: "",
      hidden: false
    }]
  };
  originalColSnapshot = null;
  document.getElementById("fName").value = activeCol.name;
  document.getElementById("fShort").value = activeCol.short_name;
  document.getElementById("fStream").value = activeCol.stream;
  document.getElementById("fLoc").value = activeCol.location;
  document.getElementById("fRating").value = activeCol.rating;
  document.getElementById("fPhoto").value = activeCol.image_url;
  document.getElementById("fPlacement").value = activeCol.placement_highlight;
  document.getElementById("fDesc").value = activeCol.description;
  updateCollegeVisibilityBanner();
  renderCourses();
}

async function quickToggleCollegeHide(collegeId) {
  if (isBusy) return;
  isBusy = true;
  const st = document.getElementById("globalStatus");
  try {
    const target = vaultColleges.find(function(c) { return String(c.id) === String(collegeId); });
    st.textContent = "? Updating college visibility...";
    const r = await fetch("/api/vault/toggle-hide", {
      method: "POST",
      headers: vaultHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ college_id: collegeId })
    });
    if (r.status === 401) { showLockScreen("Session expired."); return; }
    const d = await r.json();
    st.textContent = d.ok ? ("? " + d.message) : ("? " + (d.error || "Failed"));
    if (d.ok) {
      if (Array.isArray(d.colleges)) vaultColleges = d.colleges;
      if (activeCol && String(activeCol.id) === String(collegeId)) {
        activeCol.hidden = d.hidden;
        updateCollegeVisibilityBanner();
      }
      renderSidebarOnly();
      pingMainWebsiteSync();
      const visCount = vaultColleges.filter(function(c) { return !c.hidden; }).length;
      showActionReceipt({
        title: d.hidden ? "College Hidden from Main Website" : "College Unhidden & Live",
        ok: true,
        summary: d.message,
        changes: [
          "College: " + (target ? target.name : collegeId),
          "New Status: " + (d.hidden ? "HIDDEN" : "VISIBLE"),
          "Portfolio Count: " + visCount + " Visible / " + (vaultColleges.length - visCount) + " Hidden"
        ]
      });
    }
  } finally {
    isBusy = false;
  }
}

async function toggleActiveCollegeVisibility() {
  if (!activeCol) return;
  if (!activeCol.id) {
    activeCol.hidden = !Boolean(activeCol.hidden);
    updateCollegeVisibilityBanner();
    return;
  }
  await quickToggleCollegeHide(activeCol.id);
}

async function toggleCourseHide(idx) {
  if (isBusy || !activeCol || !activeCol.courses[idx]) return;
  const crs = activeCol.courses[idx];
  if (!activeCol.id || !crs.id) {
    crs.hidden = !Boolean(crs.hidden);
    renderCourses();
    return;
  }
  isBusy = true;
  const st = document.getElementById("globalStatus");
  try {
    const r = await fetch("/api/vault/toggle-hide", {
      method: "POST",
      headers: vaultHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ college_id: activeCol.id, course_id: crs.id })
    });
    if (r.status === 401) { showLockScreen("Session expired."); return; }
    const d = await r.json();
    st.textContent = d.ok ? ("? " + d.message) : ("? " + (d.error || "Failed"));
    if (d.ok) {
      crs.hidden = d.hidden;
      if (Array.isArray(d.colleges)) vaultColleges = d.colleges;
      renderSidebarOnly();
      renderCourses();
      pingMainWebsiteSync();
      showActionReceipt({
        title: d.hidden ? "Course Hidden" : "Course Unhidden",
        ok: true,
        summary: d.message,
        changes: ["College: " + activeCol.name, "Course: " + crs.name]
      });
    }
  } finally {
    isBusy = false;
  }
}

function renderCourses() {
  const box = document.getElementById("courseCards");
  if (!activeCol) return;
  box.innerHTML = (activeCol.courses || []).map(function(c, idx) {
    const yrs = parseInt(c.duration_years || 4, 10) || 4;
    const yrFee = Math.round(Number(c.year_wise_fee) || 0);
    const ourYr = Math.round(Number(c.our_year_wise_fee != null ? c.our_year_wise_fee : yrFee));
    const totPkg = Math.round(Number(c.total_package) || 0);
    const ourPkg = Math.round(Number(c.our_total_package) || 0);
    const baseRef = totPkg > 0 ? totPkg : yrFee;
    const ourRef = totPkg > 0 ? ourPkg : ourYr;
    const discAmt = Math.max(0, baseRef - ourRef);
    const discPct = baseRef > 0 ? Math.round((discAmt / baseRef) * 1000) / 10 : 0;
    const isHid = Boolean(c.hidden);

    return (
      '<div class="course-card ' + (isHid ? 'is-hidden' : '') + '">' +
        '<div class="course-head">' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
            '<strong style="color:var(--accent);font-size:0.85rem;">#' + (idx + 1) + ' ? ' + esc(c.name) + '</strong>' +
            (isHid ? '<span class="pill-hidden">?? HIDDEN ON SITE</span>' : '<span class="pill-visible">??? VISIBLE</span>') +
          '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
            '<button type="button" class="btn ' + (isHid ? 'btn-green' : 'btn-amber') + ' btn-sm" onclick="toggleCourseHide(' + idx + ')">' +
              (isHid ? '??? Show Course' : '?? Hide Course') +
            '</button>' +
            '<button type="button" class="btn btn-danger btn-sm" onclick="removeCourse(' + idx + ')">? Remove</button>' +
          '</div>' +
        '</div>' +
        '<div class="grid" style="margin-bottom:0;">' +
          '<div style="grid-column:span 2;"><label>Course / Branch Name</label><input value="' + esc(c.name) + '" oninput="editCourse(' + idx + ','name',this.value)"></div>' +
          '<div><label>Stream</label><input value="' + esc(c.stream || '') + '" oninput="editCourse(' + idx + ','stream',this.value)"></div>' +
          '<div><label>Years</label><input type="number" min="1" max="6" value="' + yrs + '" onchange="editCourse(' + idx + ','duration_years',this.value)"></div>' +
          '<div><label>Base Year-Wise Fee (?/yr)</label><input type="number" step="5000" value="' + yrFee + '" onchange="editCourse(' + idx + ','year_wise_fee',this.value)"></div>' +
          '<div><label style="color:#38bdf8;">Our Offer / Yr (?/yr)</label><input type="number" step="5000" value="' + ourYr + '" style="border-color:#38bdf8;" onchange="editCourse(' + idx + ','our_year_wise_fee',this.value)"></div>' +
          '<div><label style="color:#fbbf24;">Base Total Package (? ? Independent)</label><input type="number" step="5000" value="' + totPkg + '" style="border-color:#f59e0b;" onchange="editCourse(' + idx + ','total_package',this.value)"></div>' +
          '<div><label style="color:#34d399;">Our Total Package (? ? Independent)</label><input type="number" step="5000" value="' + ourPkg + '" style="border-color:#10b981;font-weight:700;" onchange="editCourse(' + idx + ','our_total_package',this.value)"></div>' +
          '<div><label>Discount (%)</label><input type="number" step="0.1" value="' + discPct + '" onchange="editCourse(' + idx + ','discount_pct',this.value)"></div>' +
          '<div><label>Eligibility</label><input value="' + esc(c.eligibility || '') + '" oninput="editCourse(' + idx + ','eligibility',this.value)"></div>' +
          '<div style="grid-column:span 2;"><label>Fee Notes</label><input value="' + esc(c.notes || '') + '" oninput="editCourse(' + idx + ','notes',this.value)"></div>' +
        '</div>' +
      '</div>'
    );
  }).join("");
}

function editCourse(idx, field, val) {
  const c = activeCol.courses[idx];
  if (["name", "stream", "eligibility", "notes"].includes(field)) {
    c[field] = val;
    return;
  }
  const n = Math.max(0, Number(val) || 0);
  if (field === "duration_years") {
    c.duration_years = Math.max(1, Math.min(6, Math.round(n)));
  } else if (field === "year_wise_fee") {
    c.year_wise_fee = Math.round(n);
  } else if (field === "our_year_wise_fee") {
    c.our_year_wise_fee = Math.round(n);
  } else if (field === "total_package") {
    c.total_package = Math.round(n);
  } else if (field === "our_total_package") {
    c.our_total_package = Math.round(n);
  } else if (field === "discount_pct") {
    const pct = Math.max(0, Math.min(100, n));
    if (Number(c.total_package) > 0) {
      c.our_total_package = Math.round(Number(c.total_package) * (1 - pct / 100));
    }
  }
  renderCourses();
}

function addCourseRow() {
  if (!activeCol) return;
  activeCol.courses.push({
    id: "",
    name: "New Engineering Branch",
    stream: activeCol.stream || "Engineering",
    duration_years: 4,
    year_wise_fee: 400000,
    our_year_wise_fee: 400000,
    total_package: 0,
    our_total_package: 0,
    eligibility: "10+2 PCM (Min 45%)",
    notes: "",
    hidden: false
  });
  renderCourses();
}

function removeCourse(idx) {
  if (!activeCol) return;
  activeCol.courses.splice(idx, 1);
  renderCourses();
}

async function saveActiveCollege() {
  if (isBusy || !activeCol) return;
  isBusy = true;
  const st = document.getElementById("globalStatus");
  try {
    activeCol.name = document.getElementById("fName").value.trim();
    activeCol.short_name = document.getElementById("fShort").value.trim();
    activeCol.stream = document.getElementById("fStream").value.trim();
    activeCol.location = document.getElementById("fLoc").value.trim();
    activeCol.rating = Number(document.getElementById("fRating").value) || 4.6;
    activeCol.image_url = document.getElementById("fPhoto").value.trim();
    activeCol.placement_highlight = document.getElementById("fPlacement").value.trim();
    activeCol.description = document.getElementById("fDesc").value.trim();

    st.textContent = "? Saving to Vault & syncing Main Website...";
    const r = await fetch("/api/vault/save-college", {
      method: "POST",
      headers: vaultHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ college: activeCol, sync_now: true })
    });
    if (r.status === 401) { showLockScreen("Session expired."); return; }
    const d = await r.json();
    st.textContent = d.ok ? ("? " + d.message) : ("? " + (d.error || "Save failed"));
    if (d.ok) {
      if (Array.isArray(d.colleges)) vaultColleges = d.colleges;
      activeCol.id = d.college_id;
      originalColSnapshot = JSON.parse(JSON.stringify(activeCol));
      renderSidebarOnly();
      pingMainWebsiteSync();
      showActionReceipt({
        title: "College Saved & Synced",
        ok: true,
        summary: d.message,
        changes: ["Saved '" + activeCol.name + "' with " + activeCol.courses.length + " course(s)"]
      });
    }
  } finally {
    isBusy = false;
  }
}

async function deleteActiveCollege() {
  if (isBusy || !activeCol || !activeCol.id) return;
  const deletedName = activeCol.name;
  if (!confirm("Delete '" + deletedName + "' from Vault?")) return;
  isBusy = true;
  const st = document.getElementById("globalStatus");
  try {
    const r = await fetch("/api/vault/delete-college", {
      method: "POST",
      headers: vaultHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ college_id: activeCol.id })
    });
    if (r.status === 401) { showLockScreen("Session expired."); return; }
    const d = await r.json();
    st.textContent = d.ok ? ("? " + d.message) : ("? " + d.error);
    if (d.ok) {
      activeCol = null;
      if (Array.isArray(d.colleges)) vaultColleges = d.colleges;
      renderSidebarOnly();
      if (vaultColleges[0]) selectCollege(vaultColleges[0].id);
      else createNewCollege(true);
      pingMainWebsiteSync();
      showActionReceipt({
        title: "College Deleted",
        ok: true,
        summary: d.message,
        changes: ["Removed '" + deletedName + "'"]
      });
    }
  } finally {
    isBusy = false;
  }
}

async function pushVaultToSite() {
  if (isBusy) return;
  isBusy = true;
  const st = document.getElementById("globalStatus");
  try {
    const r = await fetch("/api/vault/push-to-site", {
      method: "POST",
      headers: vaultHeaders()
    });
    if (r.status === 401) { showLockScreen("Session expired."); return; }
    const d = await r.json();
    st.textContent = d.ok ? ("? " + d.message) : ("? " + d.error);
    if (d.ok) {
      pingMainWebsiteSync();
      showActionReceipt({ title: "Force-Sync Completed", ok: true, summary: d.message, changes: ["Synced visible colleges to User Dashboard"] });
    }
  } finally {
    isBusy = false;
  }
}

async function prepareDragDropFolder() {
  if (isBusy) return;
  isBusy = true;
  const st = document.getElementById("globalStatus");
  try {
    const r = await fetch("/api/vault/prepare-drop-folder", {
      method: "POST",
      headers: vaultHeaders()
    });
    if (r.status === 401) { showLockScreen("Session expired."); return; }
    const d = await r.json();
    st.textContent = d.ok ? ("? " + d.message) : ("? " + (d.error || "Failed"));
    showActionReceipt({ title: "Folder Packed for Vercel", ok: d.ok, summary: d.message, changes: ["Updated vault_seed.json & portal_state.json"] });
  } finally {
    isBusy = false;
  }
}

async function publishLiveToVercel() {
  if (isBusy) return;
  isBusy = true;
  const st = document.getElementById("globalStatus");
  const btn = document.getElementById("publishVercelBtn");
  if (btn) btn.disabled = true;
  st.textContent = "? Publishing live to https://vasista-career-portal-live.vercel.app ...";
  try {
    const r = await fetch("/api/vault/publish-vercel", {
      method: "POST",
      headers: vaultHeaders()
    });
    if (r.status === 401) { showLockScreen("Session expired."); return; }
    const d = await r.json();
    st.textContent = d.ok ? ("? " + d.message) : ("?? " + (d.error || "Publish notice"));
    showActionReceipt({ title: d.ok ? "Published Live to Vercel" : "Publish Notice", ok: d.ok, summary: d.ok ? d.message : d.error, changes: [] });
  } finally {
    isBusy = false;
    if (btn) btn.disabled = false;
  }
}

async function exportVaultFile(fmt) {
  const r = await fetch("/api/vault/export?format=" + encodeURIComponent(fmt), { headers: vaultHeaders() });
  if (r.status === 401) { showLockScreen("Session expired."); return; }
  const blob = await r.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "vasista_vault_export." + fmt;
  a.click();
}

async function restoreSnap(filename) {
  if (isBusy || !confirm("Restore snapshot '" + filename + "'?")) return;
  isBusy = true;
  try {
    const r = await fetch("/api/vault/restore-snapshot", {
      method: "POST",
      headers: vaultHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ filename: filename })
    });
    if (r.status === 401) { showLockScreen("Session expired."); return; }
    const d = await r.json();
    if (d.ok) { pingMainWebsiteSync(); await loadVault(); }
  } finally {
    isBusy = false;
  }
}

async function uploadImportFile() {
  if (isBusy) return;
  const inp = document.getElementById("importFile");
  if (!inp.files || !inp.files[0]) return;
  isBusy = true;
  try {
    const fd = new FormData();
    fd.append("file", inp.files[0]);
    fd.append("mode", document.getElementById("importMode").value);
    const r = await fetch("/api/vault/import", {
      method: "POST",
      headers: vaultHeaders(),
      body: fd
    });
    if (r.status === 401) { showLockScreen("Session expired."); return; }
    const d = await r.json();
    if (d.ok) { pingMainWebsiteSync(); await loadVault(); }
  } finally {
    isBusy = false;
  }
}

async function connectCloudKvFromUi() {
  const kvUrl = prompt("Paste your Upstash / Vercel KV_REST_API_URL (https://...upstash.io):");
  if (!kvUrl) return;
  const kvToken = prompt("Paste your KV_REST_API_TOKEN:");
  if (!kvToken) return;
  const r = await fetch("/api/vault/save-kv-config", {
    method: "POST",
    headers: vaultHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ kv_url: kvUrl, kv_token: kvToken })
  });
  if (r.status === 401) { showLockScreen("Session expired."); return; }
  const d = await r.json();
  if (d.ok) await loadVault();
}

function startVaultSyncPolling() {
  if (vaultPollTimer) clearInterval(vaultPollTimer);
  vaultPollTimer = setInterval(async function() {
    if (isBusy) return;
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
    try {
      const r = await fetch("/api/vault/live-state?_ts=" + Date.now(), { cache: "no-store" });
      if (!r.ok) return;
      const d = await r.json();
      if (!d || !d.ok || !d.all_hash) return;
      if (lastKnownAllHash === null) { lastKnownAllHash = d.all_hash; return; }
      if (d.all_hash !== lastKnownAllHash) {
        lastKnownAllHash = d.all_hash;
        await loadVault(activeCol && activeCol.id);
      }
    } catch (e) {}
  }, 4000);
}

checkInitialVaultAuth();
</script>
</body>
</html>"""
# === END VASISTA_VAULT_BRIDGE_V8 ===







# === BEGIN VASISTA_UNIVERSAL_AUTOSYNC_V15 ===
import time as _vs_time
import hashlib as _vs_hashlib
import shutil as _vs_shutil
import subprocess as _vs_subp
import urllib.request as _vs_urlreq
from datetime import datetime as _vs_dt_cls

_VS_BASE_DIR       = _vb_os.path.dirname(_vb_os.path.abspath(__file__))
_VS_BUNDLED_SEED   = _vb_os.path.join(_VS_BASE_DIR, "vault_seed.json")
_VS_CLOUD_CFG_FILE = _vb_os.path.join(_VS_BASE_DIR, "vasista_cloud_config.json")
_VS_ENV_LOCAL_FILE = _vb_os.path.join(_VS_BASE_DIR, ".env.local")
_VS_KV_DATA_KEY    = "vasista:master_vault:colleges:v3"
_VS_KV_META_KEY    = "vasista:master_vault:meta:v3"
_VS_LIVE_SITE_URL  = "https://vasista-career-portal-live.vercel.app"


def _vs_now_str():
    return _vs_dt_cls.now().strftime("%Y-%m-%d %H:%M:%S")


def _vs_read_env_creds(filepath):
    url, tok = "", ""
    if not _vb_os.path.isfile(filepath):
        return url, tok
    try:
        with open(filepath, "r", encoding="utf-8") as fh:
            for line in fh:
                s = line.strip()
                if not s or s.startswith("#") or "=" not in s:
                    continue
                k, v = s.split("=", 1)
                k = k.strip()
                v = v.strip().strip('"').strip("'").rstrip("/")
                if k in ("KV_REST_API_URL", "UPSTASH_REDIS_REST_URL") and v:
                    url = v
                elif k in ("KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_TOKEN") and v:
                    tok = v.strip().strip('"').strip("'")
    except Exception:
        pass
    return url, tok


def _vb_get_clean_kv_creds():
    url = (
        _vb_os.environ.get("KV_REST_API_URL")
        or _vb_os.environ.get("UPSTASH_REDIS_REST_URL")
        or ""
    ).strip().strip('"').rstrip("/")
    tok = (
        _vb_os.environ.get("KV_REST_API_TOKEN")
        or _vb_os.environ.get("UPSTASH_REDIS_REST_TOKEN")
        or ""
    ).strip().strip('"')
    if url and tok:
        return url, tok

    if _vb_os.path.isfile(_VS_CLOUD_CFG_FILE):
        try:
            with open(_VS_CLOUD_CFG_FILE, "r", encoding="utf-8") as fh:
                cfg = _vb_json.load(fh)
            c_url = str(cfg.get("KV_REST_API_URL") or "").strip().strip('"').rstrip("/")
            c_tok = str(cfg.get("KV_REST_API_TOKEN") or "").strip().strip('"')
            if c_url and c_tok:
                return c_url, c_tok
        except Exception:
            pass

    return _vs_read_env_creds(_VS_ENV_LOCAL_FILE)


_vb_kv_creds = _vb_get_clean_kv_creds


def _vs_write_cloud_cfg_bundle(url="", tok=""):
    if _VB_IS_VERCEL:
        return
    u = (url or "").strip().strip('"').rstrip("/")
    t = (tok or "").strip().strip('"')
    if not (u and t):
        u, t = _vb_get_clean_kv_creds()
    if u and t:
        try:
            with open(_VS_CLOUD_CFG_FILE, "w", encoding="utf-8") as fh:
                _vb_json.dump({
                    "KV_REST_API_URL": u,
                    "KV_REST_API_TOKEN": t,
                    "updated_at": _vs_now_str()
                }, fh, indent=2)
        except Exception:
            pass


def _vs_kv_exec(command_list):
    url, tok = _vb_get_clean_kv_creds()
    if not url or not tok:
        return None
    req = _vs_urlreq.Request(
        url,
        data=_vb_json.dumps(command_list).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {tok}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with _vs_urlreq.urlopen(req, timeout=8) as resp:
        payload = _vb_json.loads(resp.read().decode("utf-8"))
        return payload.get("result")


def _vb_cols_fingerprint(cols):
    try:
        canonical = []
        for c in (cols or []):
            if _vb_to_bool(c.get("hidden", False)):
                continue
            vis_courses = []
            for crs in (c.get("courses") or []):
                if _vb_to_bool(crs.get("hidden", False)):
                    continue
                vis_courses.append({
                    "id": str(crs.get("id") or ""),
                    "name": str(crs.get("name") or ""),
                    "yr": int(_vb_norm_num(crs.get("year_wise_fee"), 0)),
                    "tot": int(_vb_norm_num(crs.get("total_package"), 0)),
                    "our_yr": int(_vb_norm_num(crs.get("our_year_wise_fee"), 0)),
                    "our_tot": int(_vb_norm_num(crs.get("our_total_package"), 0)),
                })
            canonical.append({
                "id": str(c.get("id") or ""),
                "name": str(c.get("name") or ""),
                "stream": str(c.get("stream") or ""),
                "loc": str(c.get("location") or ""),
                "courses": vis_courses
            })
        raw = _vb_json.dumps(canonical, sort_keys=True, ensure_ascii=False).encode("utf-8")
        return _vs_hashlib.sha256(raw).hexdigest()[:16]
    except Exception:
        return "0000000000000000"


def _vs_write_bundled_seed(cols, reason="Auto-Sync Update", updated_ts=None):
    if _VB_IS_VERCEL:
        return
    ts_val = float(updated_ts or _vs_time.time())
    payload = {
        "updated_ts": ts_val,
        "last_synced": _vs_now_str(),
        "reason": reason,
        "vault_hash": _vb_cols_fingerprint(_vb_visible_projection(cols)),
        "total_colleges": len(cols),
        "visible_colleges": len([c for c in cols if not _vb_to_bool(c.get("hidden", False))]),
        "colleges": cols,
    }
    try:
        with open(_VS_BUNDLED_SEED, "w", encoding="utf-8") as fh:
            _vb_json.dump(payload, fh, ensure_ascii=False, indent=2)
    except Exception:
        pass
    _vs_write_cloud_cfg_bundle()


def _vs_read_bundled_seed():
    if not _vb_os.path.isfile(_VS_BUNDLED_SEED):
        return [], {}
    try:
        with open(_VS_BUNDLED_SEED, "r", encoding="utf-8") as fh:
            data = _vb_json.load(fh)
        if isinstance(data, dict) and isinstance(data.get("colleges"), list):
            return data["colleges"], {
                "updated_ts": float(data.get("updated_ts") or 0),
                "last_synced": str(data.get("last_synced") or ""),
                "reason": str(data.get("reason") or "Bundled Seed"),
            }
    except Exception:
        pass
    return [], {}


if "_vb_load_colleges_from_vault" in globals() and "_vb_save_colleges_to_vault" in globals():
    _orig_vb_load_v15 = _vb_load_colleges_from_vault
    _orig_vb_save_v15 = _vb_save_colleges_to_vault

    def _vb_save_colleges_to_vault(cols, reason="Auto-Synced Update"):
        ts_now = _vs_time.time()
        saved_cols = _orig_vb_save_v15(cols, reason=reason)

        if not _VB_IS_VERCEL:
            _vs_write_bundled_seed(saved_cols, reason=reason, updated_ts=ts_now)
            try:
                _vb_push_vault_to_main_site(saved_cols, reason=reason)
            except Exception:
                pass

        url, tok = _vb_get_clean_kv_creds()
        if url and tok:
            try:
                meta_obj = {
                    "updated_ts": ts_now,
                    "last_synced": _vs_now_str(),
                    "reason": reason,
                    "source": "Vercel Cloud" if _VB_IS_VERCEL else "Local Windows PC",
                    "college_count": len(saved_cols),
                }
                _vs_kv_exec(["SET", _VS_KV_DATA_KEY, _vb_json.dumps(saved_cols, ensure_ascii=False)])
                _vs_kv_exec(["SET", _VS_KV_META_KEY, _vb_json.dumps(meta_obj, ensure_ascii=False)])
            except Exception as _kv_err:
                print(f"[Vasista Cloud KV Write Warning] {_kv_err}")
        return saved_cols

    def _vb_load_colleges_from_vault():
        seed_cols, seed_meta = _vs_read_bundled_seed()
        seed_ts = float(seed_meta.get("updated_ts") or 0)

        url, tok = _vb_get_clean_kv_creds()
        if url and tok:
            try:
                raw_cols = _vs_kv_exec(["GET", _VS_KV_DATA_KEY])
                raw_meta = _vs_kv_exec(["GET", _VS_KV_META_KEY])
                kv_cols = _vb_json.loads(raw_cols) if isinstance(raw_cols, str) else raw_cols
                kv_meta = _vb_json.loads(raw_meta) if isinstance(raw_meta, str) else (raw_meta or {})
                if not isinstance(kv_meta, dict):
                    kv_meta = {}
                kv_ts = float(kv_meta.get("updated_ts") or 0)

                # If local dropped folder seed is newer than Cloud KV, promote seed to Cloud KV
                if isinstance(seed_cols, list) and len(seed_cols) > 0 and seed_ts > (kv_ts + 1.0):
                    _vb_save_colleges_to_vault(seed_cols, reason="Promoted Newer Local Seed to Cloud KV")
                    return seed_cols, seed_meta

                if isinstance(kv_cols, list) and len(kv_cols) > 0:
                    kv_meta["kv_active"] = True
                    # Hydrate local SQLite & seed files if Cloud KV has newer remote edits
                    if not _VB_IS_VERCEL and kv_ts > (seed_ts + 1.0):
                        try:
                            _orig_vb_save_v15(kv_cols, reason="Auto-Hydrated Remote Cloud Update")
                            _vs_write_bundled_seed(kv_cols, reason="Auto-Hydrated Remote Cloud Update", updated_ts=kv_ts)
                            _vb_push_vault_to_main_site(kv_cols, reason="Auto-Hydrated Remote Cloud Update")
                        except Exception:
                            pass
                    elif _VB_IS_VERCEL:
                        try:
                            _orig_vb_save_v15(kv_cols, reason="Hydrated Cloud KV")
                        except Exception:
                            pass
                    return kv_cols, kv_meta

                base_cols = seed_cols if seed_cols else _orig_vb_load_v15()[0]
                if base_cols:
                    _vb_save_colleges_to_vault(base_cols, reason="Initial Cloud KV Seed")
                    return base_cols, {"updated_ts": _vs_time.time(), "kv_active": True}
            except Exception as _kv_read_err:
                print(f"[Vasista Cloud KV Read Warning] {_kv_read_err}")

        if _VB_IS_VERCEL and isinstance(seed_cols, list) and len(seed_cols) > 0:
            try:
                _orig_vb_save_v15(seed_cols, reason="Loaded Bundled Vault Seed")
            except Exception:
                pass
            return seed_cols, seed_meta

        return _orig_vb_load_v15()


def _vb_replace_colleges_recursive(obj, visible_cols):
    changed = False
    if isinstance(obj, dict):
        if "colleges" in obj and isinstance(obj["colleges"], list):
            obj["colleges"] = visible_cols
            changed = True
        for k, v in obj.items():
            if k != "colleges" and isinstance(v, (dict, list)):
                if _vb_replace_colleges_recursive(v, visible_cols):
                    changed = True
    elif isinstance(obj, list):
        for item in obj:
            if isinstance(item, (dict, list)):
                if _vb_replace_colleges_recursive(item, visible_cols):
                    changed = True
    return changed


for _fn_name in ("_vs_read_state", "load_state", "read_portal_state"):
    if _fn_name in globals() and callable(globals()[_fn_name]):
        _orig_reader = globals()[_fn_name]

        def _make_vault_wrapped_reader(orig_fn):
            def _wrapped_reader(*args, **kwargs):
                st = orig_fn(*args, **kwargs)
                try:
                    vault_cols, _ = _vb_load_colleges_from_vault()
                    if vault_cols and isinstance(st, dict):
                        st["colleges"] = _vb_visible_projection(vault_cols)
                except Exception:
                    pass
                return st
            return _wrapped_reader

        globals()[_fn_name] = _make_vault_wrapped_reader(_orig_reader)


@app.before_request
def _vb_force_sync_state_before_request():
    try:
        path = request.path or ""
        if not path.startswith("/static/") and not path.startswith("/api/vault/"):
            vault_cols, _ = _vb_load_colleges_from_vault()
            if vault_cols:
                visible_cols = _vb_visible_projection(vault_cols)
                site_state = _vb_read_site_state()
                site_cols = site_state.get("colleges") if isinstance(site_state, dict) else []
                if _vb_cols_fingerprint(visible_cols) != _vb_cols_fingerprint(site_cols):
                    _vb_push_vault_to_main_site(vault_cols, reason="Auto-Synced Vault Changes to Main Site")
    except Exception:
        pass


@app.after_request
def _vb_enforce_vault_on_all_responses(response):
    try:
        path = request.path or ""
        if path.startswith("/static/") or path.startswith("/api/vault/"):
            return response

        if path == "/" or path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"

        # Two-way auto-sync when Admin Panel updates state
        if (
            request.method in ("POST", "PUT", "PATCH", "DELETE")
            and response.status_code < 400
            and response.is_json
            and (path.startswith("/api/admin/") or path in ("/api/state", "/api/sync/state"))
        ):
            body = response.get_json(silent=True) or {}
            inc_state = body.get("state") if isinstance(body.get("state"), dict) else (body if isinstance(body.get("colleges"), list) else None)
            if inc_state and isinstance(inc_state.get("colleges"), list):
                vault_cols, _ = _vb_load_colleges_from_vault()
                by_id = {str(c.get("id")): c for c in vault_cols}
                updated_vault = []
                seen = set()
                for inc in inc_state["colleges"]:
                    cid = str(inc.get("id") or "")
                    seen.add(cid)
                    if cid in by_id:
                        ex = by_id[cid]
                        hidden_crs = [crs for crs in (ex.get("courses") or []) if _vb_to_bool(crs.get("hidden"))]
                        merged_crs = list(inc.get("courses") or [])
                        merged_ids = {str(x.get("id")) for x in merged_crs}
                        for hc in hidden_crs:
                            if str(hc.get("id")) not in merged_ids:
                                merged_crs.append(hc)
                        c_copy = dict(inc)
                        c_copy["hidden"] = _vb_to_bool(ex.get("hidden", False))
                        c_copy["courses"] = merged_crs
                        updated_vault.append(c_copy)
                    else:
                        inc_copy = dict(inc)
                        inc_copy["hidden"] = _vb_to_bool(inc_copy.get("hidden", False))
                        updated_vault.append(inc_copy)
                for c in vault_cols:
                    cid = str(c.get("id") or "")
                    if cid not in seen and _vb_to_bool(c.get("hidden")):
                        updated_vault.append(c)
                _vb_save_colleges_to_vault(updated_vault, reason=f"Admin Panel Auto-Sync ({path})")

        if response.is_json:
            data = response.get_json(silent=True)
            if isinstance(data, dict):
                vault_cols, _ = _vb_load_colleges_from_vault()
                if vault_cols:
                    visible_cols = _vb_visible_projection(vault_cols)
                    if _vb_replace_colleges_recursive(data, visible_cols):
                        response.set_data(_vb_json.dumps(data, ensure_ascii=False))
    except Exception:
        pass
    return response


@app.route("/api/vault/live-state", methods=["GET"])
def api_vault_live_state():
    vault_cols, meta = _vb_load_colleges_from_vault()
    visible_cols = _vb_visible_projection(vault_cols)
    url, tok = _vb_get_clean_kv_creds()
    resp = jsonify({
        "ok": True,
        "environment": "Vercel Cloud" if _VB_IS_VERCEL else "Local Windows PC",
        "kv_connected": bool(url and tok),
        "live_site_url": _VS_LIVE_SITE_URL,
        "vault_hash": _vb_cols_fingerprint(visible_cols),
        "all_hash": _vs_hashlib.sha256(_vb_json.dumps(vault_cols, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:16],
        "visible_colleges": len(visible_cols),
        "hidden_colleges": len(vault_cols) - len(visible_cols),
        "total_colleges": len(vault_cols),
        "last_synced": meta.get("last_synced", ""),
        "sync_source": meta.get("source", ""),
        "colleges": visible_cols
    })
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    resp.headers["Pragma"] = "no-cache"
    return resp


@app.route("/api/vault/save-kv-config", methods=["POST"])
def api_vault_save_kv_config():
    body = request.get_json(silent=True) or {}
    url = str(body.get("kv_url") or "").strip().strip('"').rstrip("/")
    tok = str(body.get("kv_token") or "").strip().strip('"')
    if not url or not tok:
        return jsonify({"ok": False, "error": "Both KV_REST_API_URL and KV_REST_API_TOKEN are required."}), 400

    _vb_os.environ["KV_REST_API_URL"] = url
    _vb_os.environ["KV_REST_API_TOKEN"] = tok
    _vs_write_cloud_cfg_bundle(url, tok)

    if not _VB_IS_VERCEL:
        try:
            existing = ""
            if _vb_os.path.isfile(_VS_ENV_LOCAL_FILE):
                with open(_VS_ENV_LOCAL_FILE, "r", encoding="utf-8") as fh:
                    existing = fh.read()
            lines = [
                ln for ln in existing.splitlines()
                if not ln.strip().startswith(("KV_REST_API_URL=", "KV_REST_API_TOKEN=", "UPSTASH_REDIS_REST_URL=", "UPSTASH_REDIS_REST_TOKEN="))
            ]
            lines.append(f'KV_REST_API_URL="{url}"')
            lines.append(f'KV_REST_API_TOKEN="{tok}"')
            with open(_VS_ENV_LOCAL_FILE, "w", encoding="utf-8") as fh:
                fh.write("\n".join(lines).strip() + "\n")
        except Exception:
            pass

    try:
        cols, _ = _vb_load_colleges_from_vault()
        _vb_save_colleges_to_vault(cols, reason="Connected Cloud KV Auto-Sync")
        return jsonify({
            "ok": True,
            "message": f"Connected Cloud KV! All {len(cols)} colleges now auto-sync across every device."
        })
    except Exception as ex:
        return jsonify({"ok": False, "error": f"Cloud KV connection failed: {ex}"}), 400


@app.route("/api/vault/prepare-drop-folder", methods=["POST"])
def api_vault_prepare_drop_folder():
    cols, _ = _vb_load_colleges_from_vault()
    _vs_write_bundled_seed(cols, reason="Prepared Folder for Vercel Drag-and-Drop")
    _vb_push_vault_to_main_site(cols, reason="Prepared portal_state.json for Vercel Drag-and-Drop")
    url, tok = _vb_get_clean_kv_creds()
    return jsonify({
        "ok": True,
        "kv_bundled": bool(url and tok),
        "visible_colleges": len(_vb_visible_projection(cols)),
        "total_colleges": len(cols),
        "message": (
            f"Packed {len(cols)} colleges into vault_seed.json & portal_state.json"
            + (" + Cloud KV config" if (url and tok) else "")
            + ". Ready for Vercel!"
        )
    })


@app.route("/api/vault/publish-vercel", methods=["POST"])
def api_vault_publish_vercel():
    if _VB_IS_VERCEL:
        return jsonify({
            "ok": False,
            "error": "Already running on Vercel Cloud. Use your Local PC Vault Manager to push CLI builds."
        }), 400

    cols, _ = _vb_load_colleges_from_vault()
    _vb_save_colleges_to_vault(cols, reason=f"Published Live to {_VS_LIVE_SITE_URL}")

    npx_bin = _vs_shutil.which("npx.cmd") or _vs_shutil.which("npx") or _vs_shutil.which("vercel.cmd") or _vs_shutil.which("vercel")
    if not npx_bin:
        return jsonify({
            "ok": False,
            "error": "Vercel CLI not found in PATH. Drag & drop C:\\Projects\\vasista-career-solutions into Vercel Dashboard."
        }), 500

    cmd = [npx_bin, "--yes", "vercel", "deploy", "--prod", "--yes"] if "npx" in npx_bin.lower() else [npx_bin, "deploy", "--prod", "--yes"]
    try:
        proc = _vs_subp.run(cmd, cwd=_VS_BASE_DIR, capture_output=True, text=True, timeout=180)
        if proc.returncode != 0:
            err_tail = (proc.stderr or proc.stdout or "Unknown Vercel CLI error").strip()[-320:]
            return jsonify({"ok": False, "error": f"Vercel deploy failed: {err_tail}"}), 500
        return jsonify({
            "ok": True,
            "live_url": _VS_LIVE_SITE_URL,
            "message": f"Published all visible colleges & hide states live to {_VS_LIVE_SITE_URL}!"
        })
    except Exception as ex:
        return jsonify({"ok": False, "error": str(ex)}), 500
# === END VASISTA_UNIVERSAL_AUTOSYNC_V15 ===

# === BEGIN VASISTA_INDEPENDENT_PKG_OCR_V1 ===
import re as _vip_re

def _vip_num(val, default=0):
    if val is None or val == "":
        return default
    try:
        if isinstance(val, (int, float)):
            return int(round(float(val)))
        s = _vip_re.sub(r"[^\d.]", "", str(val))
        return int(round(float(s))) if s else default
    except Exception:
        return default

def _vip_parse_money_tokens(line_text):
    """Extract all rupee amounts from a line (handles Lakhs/LPA, commas, Rs/INR)."""
    amounts = []
    if not line_text:
        return amounts
    # Match lakh/lac notation e.g. 4.5 Lakhs, 18 Lacs, 5.25 LPA
    for m in _vip_re.finditer(r"(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(?:lakhs?|lacs?|lpa)\b", line_text, _vip_re.I):
        val = int(round(float(m.group(1)) * 100000))
        if val >= 10000:
            amounts.append(val)
    if amounts:
        return amounts
    # Match numeric fee amounts >= 10,000 (e.g. 5,00,000 or 450000)
    for m in _vip_re.finditer(r"(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{2,3})+|\d{5,8})(?:\.\d+)?", line_text, _vip_re.I):
        raw_digits = m.group(1).replace(",", "")
        val = int(raw_digits)
        # Skip 4-digit academic years like 2026, 2027, 2028
        if 1990 <= val <= 2099:
            continue
        if 10000 <= val <= 50000000:
            amounts.append(val)
    return amounts

def _vip_normalize_course_independent(crs):
    """Keep yearly fees and total packages strictly independent without forced multiplication."""
    if not isinstance(crs, dict):
        return crs
    c = dict(crs)
    yrs = max(1, min(6, _vip_num(c.get("duration_years"), 4)))
    c["duration_years"] = yrs

    yr_fee = _vip_num(c.get("year_wise_fee") if c.get("year_wise_fee") is not None else c.get("annual_fee"), 0)
    our_yr_raw = c.get("our_year_wise_fee")
    our_yr = _vip_num(our_yr_raw, yr_fee) if (our_yr_raw is not None and str(our_yr_raw) != "") else yr_fee

    # Total packages remain completely independent from yearly fees
    tot_raw = c.get("total_package") if c.get("total_package") is not None else c.get("regular_fee")
    tot_pkg = _vip_num(tot_raw, 0) if (tot_raw is not None and str(tot_raw) != "") else 0

    our_tot_raw = c.get("our_total_package") if c.get("our_total_package") is not None else c.get("our_fee")
    our_tot = _vip_num(our_tot_raw, 0) if (our_tot_raw is not None and str(our_tot_raw) != "") else 0

    c["year_wise_fee"] = yr_fee
    c["annual_fee"] = yr_fee
    c["our_year_wise_fee"] = our_yr
    c["total_package"] = tot_pkg
    c["regular_fee"] = tot_pkg
    c["our_total_package"] = our_tot
    c["our_fee"] = our_tot

    if tot_pkg > 0:
        disc_amt = max(0, tot_pkg - our_tot)
        disc_pct = round((disc_amt / tot_pkg) * 100, 1)
    elif yr_fee > 0:
        disc_amt = max(0, yr_fee - our_yr)
        disc_pct = round((disc_amt / yr_fee) * 100, 1)
    else:
        disc_amt = 0
        disc_pct = 0.0

    c["discount_amount"] = disc_amt
    c["discount_pct"] = disc_pct
    return c

# Wrap existing normalizers in app.py so saved/loaded courses preserve independent total packages
for _norm_fn_name in ("_vb_normalize_college", "_vs_normalize_college"):
    if _norm_fn_name in globals() and callable(globals()[_norm_fn_name]):
        _orig_norm_col = globals()[_norm_fn_name]
        def _make_ind_col_norm(orig_fn):
            def _wrapped_col_norm(col, *args, **kwargs):
                res = orig_fn(col, *args, **kwargs)
                if isinstance(res, dict) and isinstance(res.get("courses"), list):
                    # Restore exact incoming independent values if caller supplied them
                    orig_courses = col.get("courses") if isinstance(col, dict) else []
                    by_idx_or_id = {}
                    for idx_o, oc in enumerate(orig_courses or []):
                        if isinstance(oc, dict):
                            by_idx_or_id[str(oc.get("id") or f"idx_{idx_o}")] = oc
                    new_courses = []
                    for idx_n, nc in enumerate(res["courses"]):
                        src_c = by_idx_or_id.get(str(nc.get("id") or f"idx_{idx_n}"), nc)
                        merged = dict(nc)
                        for fld in ("year_wise_fee", "our_year_wise_fee", "total_package", "our_total_package"):
                            if fld in src_c and src_c[fld] is not None and str(src_c[fld]) != "":
                                merged[fld] = _vip_num(src_c[fld], 0)
                        new_courses.append(_vip_normalize_course_independent(merged))
                    res["courses"] = new_courses
                return res
            return _wrapped_col_norm
        globals()[_norm_fn_name] = _make_ind_col_norm(_orig_norm_col)

@app.route("/api/ocr/extract-independent", methods=["POST"])
def api_ocr_extract_independent():
    """Extract College Yearly Fee AND Our Yearly Fee from OCR text while leaving Total Packages independent."""
    body = request.get_json(silent=True) or {}
    raw_text = str(body.get("ocr_text") or body.get("text") or "").strip()
    existing_courses = body.get("courses") if isinstance(body.get("courses"), list) else []

    extracted = []
    if existing_courses:
        for idx, item in enumerate(existing_courses):
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or f"Course {idx + 1}").strip()
            line_hint = str(item.get("_raw_line") or "")
            nums = _vip_parse_money_tokens(line_hint) if line_hint else []
            yr_fee = _vip_num(item.get("year_wise_fee") or item.get("annual_fee"), 0)
            our_yr = _vip_num(item.get("our_year_wise_fee"), 0)
            if len(nums) >= 2:
                yr_fee = nums[0]
                our_yr = nums[1]
            elif len(nums) == 1 and yr_fee == 0:
                yr_fee = nums[0]
            if our_yr == 0:
                our_yr = yr_fee

            # Total packages stay 0 (or explicit total if image had one) — user decides both!
            tot_pkg = _vip_num(item.get("explicit_total_package"), 0)
            our_tot = _vip_num(item.get("explicit_our_total_package"), 0)

            extracted.append(_vip_normalize_course_independent({
                "id": item.get("id") or "",
                "name": name,
                "stream": str(item.get("stream") or "Engineering & Technology"),
                "quota_type": str(item.get("quota_type") or "Management Quota (2026-27 Structure)"),
                "duration_years": _vip_num(item.get("duration_years"), 4),
                "year_wise_fee": yr_fee,
                "our_year_wise_fee": our_yr,
                "total_package": tot_pkg,
                "our_total_package": our_tot,
                "eligibility": str(item.get("eligibility") or "10+2 PCM (Min 45%)"),
                "notes": str(item.get("notes") or "")
            }))
    elif raw_text:
        for line in raw_text.splitlines():
            clean_ln = line.strip()
            if len(clean_ln) < 4:
                continue
            nums = _vip_parse_money_tokens(clean_ln)
            if not nums:
                continue
            # Strip trailing numeric/currency tokens to get clean branch name
            course_name = _vip_re.sub(r"(?:₹|rs\.?|inr|\d[\d,\.]*\s*(?:lakhs?|lacs?|lpa)?).*$", "", clean_ln, flags=_vip_re.I).strip(" -:|–—\t")
            if len(course_name) < 2:
                course_name = "Extracted Branch"
            yr_fee = nums[0]
            our_yr = nums[1] if len(nums) >= 2 else yr_fee
            extracted.append(_vip_normalize_course_independent({
                "id": "",
                "name": course_name,
                "stream": "Engineering & Technology",
                "quota_type": "Management Quota (2026-27 Structure)",
                "duration_years": 4,
                "year_wise_fee": yr_fee,
                "our_year_wise_fee": our_yr,
                "total_package": 0,
                "our_total_package": 0,
                "eligibility": "10+2 PCM (Min 45%)",
                "notes": ""
            }))

    return jsonify({
        "ok": True,
        "courses": extracted,
        "message": f"Extracted {len(extracted)} course(s) with College Yearly Fee & Our Yearly Fee from image. Set College Total Package & Our Total Package independently."
    })
# === END VASISTA_INDEPENDENT_PKG_OCR_V1 ===


# === BEGIN VASISTA_PASSCODE_SECURITY_V1 ===
import hmac as _vsec_hmac
import hashlib as _vsec_hashlib

_VSEC_ADMIN_PASS     = "7676"
_VSEC_VAULT_USER     = "superadmin"
_VSEC_VAULT_PASS     = "6767"
_VSEC_SIGNING_SECRET = b"vasista_career_vault_hmac_key_6767_7676"


def _vsec_make_vault_token(username):
    u = str(username or "").strip().lower()
    sig = _vsec_hmac.new(_VSEC_SIGNING_SECRET, f"vault:{u}:{_VSEC_VAULT_PASS}".encode("utf-8"), _vsec_hashlib.sha256).hexdigest()
    return f"{u}:{sig}"


def _vsec_is_vault_authenticated(req):
    expected = _vsec_make_vault_token(_VSEC_VAULT_USER)
    hdr_tok = str(req.headers.get("X-Vault-Token") or "").strip()
    if hdr_tok and _vsec_hmac.compare_digest(hdr_tok, expected):
        return True
    ck_tok = str(req.cookies.get("vasista_vault_token") or "").strip()
    if ck_tok and _vsec_hmac.compare_digest(ck_tok, expected):
        return True
    return False


@app.before_request
def _vsec_enforce_admin_and_vault_passcodes():
    path = (request.path or "").strip()

    # 1. Enforce Admin Passcode = 7676 on Admin Login endpoints
    if request.method == "POST" and ("login" in path.lower() and "/api/vault/" not in path.lower()):
        body = request.get_json(silent=True) or {}
        if not body and request.form:
            body = dict(request.form)
        pwd = str(body.get("password") or body.get("passcode") or body.get("admin_password") or "").strip()
        usr = str(body.get("username") or body.get("user") or "superadmin").strip().lower()
        if pwd:
            if pwd != _VSEC_ADMIN_PASS:
                return jsonify({"ok": False, "error": "Invalid Admin passcode."}), 401
            if usr in ("", "superadmin", "admin", "vasista", "vasishta"):
                # Allow underlying handler to proceed or return authenticated session if generic
                pass

    # 2. Protect /api/vault/* endpoints (except public live-state read & vault auth endpoints)
    if path.startswith("/api/vault/"):
        public_vault_paths = (
            "/api/vault/live-state",
            "/api/vault/login",
            "/api/vault/logout",
            "/api/vault/auth-status",
        )
        if path not in public_vault_paths:
            if not _vsec_is_vault_authenticated(request):
                return jsonify({
                    "ok": False,
                    "auth_required": True,
                    "error": "Vault locked. Sign in with username 'superadmin' and Vault passcode."
                }), 401


@app.route("/api/vault/auth-status", methods=["GET"])
def api_vault_auth_status():
    authed = _vsec_is_vault_authenticated(request)
    resp = jsonify({
        "ok": True,
        "authenticated": authed,
        "username": _VSEC_VAULT_USER if authed else ""
    })
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    return resp


@app.route("/api/vault/login", methods=["POST"])
def api_vault_login():
    body = request.get_json(silent=True) or {}
    usr = str(body.get("username") or "").strip().lower()
    pwd = str(body.get("password") or "").strip()

    if usr != _VSEC_VAULT_USER or pwd != _VSEC_VAULT_PASS:
        return jsonify({
            "ok": False,
            "error": "Invalid Vault username or passcode."
        }), 401

    tok = _vsec_make_vault_token(_VSEC_VAULT_USER)
    resp = jsonify({
        "ok": True,
        "authenticated": True,
        "username": _VSEC_VAULT_USER,
        "token": tok,
        "message": "Vault unlocked successfully."
    })
    resp.set_cookie(
        "vasista_vault_token",
        tok,
        httponly=True,
        samesite="Lax",
        path="/"
    )
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    return resp


@app.route("/api/vault/logout", methods=["POST"])
def api_vault_logout():
    resp = jsonify({"ok": True, "authenticated": False, "message": "Vault locked."})
    resp.delete_cookie("vasista_vault_token", path="/")
    return resp
# === END VASISTA_PASSCODE_SECURITY_V1 ===

if __name__ == "__main__":
    if not os.environ.get("VERCEL"):
        threading.Timer(1.2, lambda: webbrowser.open("http://127.0.0.1:5000")).start()
    app.run(debug=False, port=5000)