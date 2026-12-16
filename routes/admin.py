import re
import secrets
from flask import Blueprint, jsonify, request
from services.auth import make_token, require_permission
from services.ocr import ocr_parse_lines
from services.storage import (
    ALL_PERMISSION_KEYS,
    DEFAULT_MASTER_PASS,
    append_log,
    load_state,
    mask_phone,
    normalize_college,
    normalize_course,
    now_str,
    safe_public_settings,
    save_state,
)

admin_bp = Blueprint("admin", __name__)


@admin_bp.route("/api/admin/login", methods=["POST"])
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
                "permissions": perms,
            },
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
                    "permissions": perms,
                },
            })

    return jsonify({"error": "Invalid credentials or suspended account."}), 401


@admin_bp.route("/api/admin/dashboard", methods=["GET"])
def admin_dashboard():
    token = request.headers.get("X-Admin-Token", "")
    state = load_state()
    from services.auth import verify_token
    user = verify_token(token, state)
    if not user:
        return jsonify({"error": "Unauthorized or expired session."}), 401

    perms = state.get("roles", {}).get(user["role"], {})
    is_super = user["role"] == "Super Admin"
    mask_pii = bool(state.get("settings", {}).get("mask_student_pii", False)) and not is_super

    tickets = []
    if is_super or perms.get("view_tickets"):
        for t in state.get("tickets", []):
            t_copy = {k: v for k, v in t.items() if k not in {"owner_token", "access_pin"}}
            if mask_pii:
                t_copy["phone"] = mask_phone(t_copy.get("phone", ""))
            tickets.append(t_copy)

    staff_safe = [
        {"username": s["username"], "full_name": s.get("full_name", s["username"]), "role": s.get("role", "Admissions Counselor"), "branch": s.get("branch", "All Branches"), "active": s.get("active", True)}
        for s in state.get("staff", [])
    ]

    return jsonify({
        "user": {"username": user["username"], "role": user["role"], "permissions": perms},
        "settings": safe_public_settings(state["settings"]),
        "colleges": state.get("colleges", []),
        "tickets": tickets,
        "roles": state.get("roles", {}) if (is_super or perms.get("manage_roles")) else {},
        "staff": staff_safe if (is_super or perms.get("manage_roles")) else [],
        "logs": state.get("logs", []) if (is_super or perms.get("view_logs")) else [],
    })


@admin_bp.route("/api/admin/settings", methods=["POST"])
def update_settings():
    user, state, err = require_permission("edit_settings")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    for key in ["consultancy_name", "tagline", "hero_title", "hero_subtitle", "theme", "whatsapp_number", "office_jayanagar", "office_jayanagar_hours", "office_sanjaynagar", "office_sanjaynagar_hours"]:
        if key in data and str(data[key]).strip():
            state["settings"][key] = str(data[key]).strip()
    append_log(state, user["username"], "SETTINGS_UPDATED", "Updated portal settings", user["role"])
    save_state(state)
    return jsonify({"settings": safe_public_settings(state["settings"])})


@admin_bp.route("/api/admin/security", methods=["POST"])
def update_security():
    user, state, err = require_permission("manage_roles")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    if "mask_student_pii" in data:
        state["settings"]["mask_student_pii"] = bool(data["mask_student_pii"])
    if "session_hours" in data:
        state["settings"]["session_hours"] = max(1, min(72, int(data["session_hours"])))
    if str(data.get("new_master_password", "")).strip():
        state["settings"]["master_password"] = str(data["new_master_password"]).strip()
        for s in state.get("staff", []):
            if s.get("username") == "superadmin":
                s["password"] = state["settings"]["master_password"]
    if data.get("revoke_all_sessions"):
        state["settings"]["token_version"] = int(state["settings"].get("token_version", 1)) + 1
    append_log(state, user["username"], "SECURITY_UPDATED", "Updated security settings", user["role"])
    save_state(state)
    return jsonify({"ok": True})


@admin_bp.route("/api/admin/colleges", methods=["POST"])
def add_or_update_college():
    user, state, err = require_permission("edit_colleges")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    cid = str(data.get("id") or "").strip()
    colleges = state.setdefault("colleges", [])
    existing = next((c for c in colleges if c.get("id") == cid), None) if cid else None
    new_col = normalize_college(data)
    if existing:
        if not new_col["courses"]:
            new_col["courses"] = existing.get("courses", [])
        idx = colleges.index(existing)
        colleges[idx] = new_col
        append_log(state, user["username"], "COLLEGE_UPDATED", new_col["name"], user["role"])
    else:
        colleges.append(new_col)
        append_log(state, user["username"], "COLLEGE_ADDED", new_col["name"], user["role"])
    save_state(state)
    return jsonify({"college": new_col})


@admin_bp.route("/api/admin/colleges/<cid>/toggle", methods=["POST"])
def toggle_college_visibility(cid):
    user, state, err = require_permission("edit_colleges")
    if err:
        return err
    col = next((c for c in state.get("colleges", []) if c.get("id") == cid), None)
    if not col:
        return jsonify({"error": "College not found."}), 404
    col["visible"] = not col.get("visible", True)
    append_log(state, user["username"], "COLLEGE_VISIBILITY", f"{col['name']} -> {'Visible' if col['visible'] else 'Hidden'}", user["role"])
    save_state(state)
    return jsonify({"college": col})


@admin_bp.route("/api/admin/colleges/<cid>", methods=["DELETE"])
def delete_college(cid):
    user, state, err = require_permission("delete_colleges")
    if err:
        return err
    before = len(state.get("colleges", []))
    state["colleges"] = [c for c in state.get("colleges", []) if c.get("id") != cid]
    if len(state["colleges"]) == before:
        return jsonify({"error": "College not found."}), 404
    append_log(state, user["username"], "COLLEGE_DELETED", cid, user["role"])
    save_state(state)
    return jsonify({"ok": True})


@admin_bp.route("/api/admin/colleges/<cid>/courses", methods=["POST"])
def save_college_courses(cid):
    user, state, err = require_permission("edit_prices")
    if err:
        return err
    col = next((c for c in state.get("colleges", []) if c.get("id") == cid), None)
    if not col:
        return jsonify({"error": "College not found."}), 404
    data = request.get_json(silent=True) or {}
    col["courses"] = [normalize_course(c, i, col.get("stream", "Engineering")) for i, c in enumerate(data.get("courses", []))]
    append_log(state, user["username"], "COURSES_UPDATED", f"{col['name']} ({len(col['courses'])} courses)", user["role"])
    save_state(state)
    return jsonify({"college": col})


@admin_bp.route("/api/admin/tickets/<tid>/update", methods=["POST"])
def update_ticket_admin(tid):
    user, state, err = require_permission("reply_tickets")
    if err:
        return err
    tkt = next((t for t in state.get("tickets", []) if t.get("id") == tid), None)
    if not tkt:
        return jsonify({"error": "Ticket not found."}), 404
    data = request.get_json(silent=True) or {}
    for field in ("status", "assigned_to", "admin_reply", "visit_timing"):
        if field in data:
            tkt[field] = str(data[field]).strip()
    tkt["replied_at"] = now_str()
    tkt["updated_at"] = now_str()
    tkt["replied_by"] = user["username"]
    append_log(state, user["username"], "TICKET_UPDATED", f"{tid} -> {tkt['status']}", user["role"])
    save_state(state)
    return jsonify({"ticket": {k: v for k, v in tkt.items() if k not in {"owner_token", "access_pin"}}})


@admin_bp.route("/api/admin/tickets/<tid>", methods=["DELETE"])
def delete_ticket_admin(tid):
    user, state, err = require_permission("reply_tickets")
    if err:
        return err
    state["tickets"] = [t for t in state.get("tickets", []) if t.get("id") != tid]
    append_log(state, user["username"], "TICKET_DELETED", tid, user["role"])
    save_state(state)
    return jsonify({"ok": True})


@admin_bp.route("/api/admin/ocr-import", methods=["POST"])
@admin_bp.route("/api/admin/ocr/preview", methods=["POST"])
@admin_bp.route("/api/ocr/extract-independent", methods=["POST"])
def ocr_import_fees():
    data = request.get_json(silent=True) or {}
    raw_text = str(data.get("raw_text") or data.get("ocr_text") or data.get("text") or "").strip()
    stream = str(data.get("stream") or "Engineering & Technology").strip()
    courses = ocr_parse_lines(raw_text, default_stream=stream)
    return jsonify({
        "ok": True,
        "courses": courses,
        "message": f"Extracted {len(courses)} valid course(s).",
    })


@admin_bp.route("/api/admin/roles", methods=["POST"])
def update_roles():
    user, state, err = require_permission("manage_roles")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    if isinstance(data.get("roles"), dict):
        state["roles"] = data["roles"]
        state["roles"]["Super Admin"] = {k: True for k in ALL_PERMISSION_KEYS}
        append_log(state, user["username"], "ROLES_UPDATED", "Updated role permissions", user["role"])
        save_state(state)
    return jsonify({"roles": state["roles"]})


@admin_bp.route("/api/admin/staff", methods=["POST"])
def add_staff():
    user, state, err = require_permission("manage_roles")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    uname = str(data.get("username") or "").strip().lower()
    pwd = str(data.get("password") or "").strip()
    if len(uname) < 3 or len(pwd) < 4:
        return jsonify({"error": "Username (>=3 chars) and password (>=4 chars) required."}), 400
    if any(s.get("username") == uname for s in state.get("staff", [])):
        return jsonify({"error": "Username already exists."}), 400
    member = {
        "username": uname,
        "password": pwd,
        "full_name": str(data.get("full_name") or uname).strip(),
        "role": str(data.get("role") or "Admissions Counselor").strip(),
        "branch": str(data.get("branch") or "All Branches").strip(),
        "active": True,
    }
    state.setdefault("staff", []).append(member)
    append_log(state, user["username"], "STAFF_ADDED", uname, user["role"])
    save_state(state)
    return jsonify({"ok": True})


@admin_bp.route("/api/admin/staff/<uname>/update", methods=["POST"])
def update_staff_member(uname):
    user, state, err = require_permission("manage_roles")
    if err:
        return err
    member = next((s for s in state.get("staff", []) if s.get("username") == uname), None)
    if not member:
        return jsonify({"error": "Staff member not found."}), 404
    data = request.get_json(silent=True) or {}
    for k in ("full_name", "role", "branch"):
        if k in data:
            member[k] = str(data[k]).strip()
    if "active" in data:
        member["active"] = bool(data["active"])
    if str(data.get("password") or "").strip():
        member["password"] = str(data["password"]).strip()
    append_log(state, user["username"], "STAFF_UPDATED", uname, user["role"])
    save_state(state)
    return jsonify({"ok": True})


@admin_bp.route("/api/admin/staff/<uname>", methods=["DELETE"])
def delete_staff_member(uname):
    user, state, err = require_permission("manage_roles")
    if err:
        return err
    if uname == "superadmin":
        return jsonify({"error": "Cannot delete superadmin."}), 400
    state["staff"] = [s for s in state.get("staff", []) if s.get("username") != uname]
    append_log(state, user["username"], "STAFF_DELETED", uname, user["role"])
    save_state(state)
    return jsonify({"ok": True})


@admin_bp.route("/api/admin/logs/clear", methods=["POST"])
def clear_logs():
    user, state, err = require_permission("view_logs")
    if err:
        return err
    state["logs"] = [{"time": now_str(), "actor": user["username"], "role": user["role"], "action": "LOGS_CLEARED", "detail": "Audit log cleared"}]
    save_state(state)
    return jsonify({"ok": True})
