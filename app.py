import os
import threading
import webbrowser
from flask import Flask
from routes.admin import admin_bp
from routes.public import public_bp
from routes.vault import vault_bp

app = Flask(__name__)
app.register_blueprint(public_bp)
app.register_blueprint(admin_bp)
app.register_blueprint(vault_bp)


@app.after_request
def add_security_headers(resp):
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "SAMEORIGIN"
    resp.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return resp



# --- VCS_ADMIN_BRIDGE_START ---
import traceback as _vcs_tb
from flask import render_template as _vcs_render_template

app.config["DEBUG"] = True
app.config["PROPAGATE_EXCEPTIONS"] = True

try:
    import vcs_backend as _vcs_mod

    # Find VCS root ("/") handler so /admin receives full template context variables
    _vcs_root_fn = None
    for _r in _vcs_mod.app.url_map.iter_rules():
        if _r.rule == "/":
            _vcs_root_fn = _vcs_mod.app.view_functions[_r.endpoint]
            break

    # Remove any conflicting pre-existing /admin rule from shars so VCS admin owns /admin
    _old_admin_rules = [r for r in list(app.url_map._rules) if r.rule in ("/admin", "/admin/", "/vcs-admin")]
    for _or in _old_admin_rules:
        app.url_map._rules.remove(_or)
        if _or.endpoint in app.url_map._rules_by_endpoint:
            app.url_map._rules_by_endpoint[_or.endpoint] = [
                x for x in app.url_map._rules_by_endpoint[_or.endpoint] if x != _or
            ]
    app.url_map._remap = True

    def _serve_vcs_admin_portal():
        try:
            if _vcs_root_fn is not None:
                return _vcs_root_fn()
            return _vcs_render_template("vcs_admin.html")
        except Exception as _route_err:
            _vcs_tb.print_exc()
            return f"<pre style='background:#111;color:#f87171;padding:20px;font-family:monospace;'>VCS Admin Error:\n{_vcs_tb.format_exc()}</pre>", 500

    app.add_url_rule("/admin", endpoint="vcs_admin_portal", view_func=_serve_vcs_admin_portal, methods=["GET"])
    app.add_url_rule("/vcs-admin", endpoint="vcs_admin_portal_alias", view_func=_serve_vcs_admin_portal, methods=["GET"])

    # Register all VCS API & vault routes while preserving original endpoint names for url_for()
    _existing_rules = {r.rule for r in app.url_map.iter_rules()}
    _existing_endpoints = set(app.view_functions.keys())

    for _rule in list(_vcs_mod.app.url_map.iter_rules()):
        if _rule.endpoint == "static" or _rule.rule in ("/", "/admin", "/admin/", "/vcs-admin"):
            continue
        if _rule.rule not in _existing_rules:
            _methods = [m for m in (_rule.methods or ["GET"]) if m not in ("HEAD", "OPTIONS")]
            _target_fn = _vcs_mod.app.view_functions[_rule.endpoint]
            _ep_name = _rule.endpoint if _rule.endpoint not in _existing_endpoints else f"vcs_{_rule.endpoint}"
            app.add_url_rule(
                _rule.rule,
                endpoint=_ep_name,
                view_func=_target_fn,
                methods=_methods
            )
            _existing_rules.add(_rule.rule)
            _existing_endpoints.add(_ep_name)
except Exception as _vcs_boot_err:
    print("[VCS Admin Bridge Boot Error]")
    _vcs_tb.print_exc()
# --- VCS_ADMIN_BRIDGE_END ---








@app.after_request
def _sync_tickets_after_native_post(response):
    try:
        from flask import request as _req
        if _req.method in ("POST", "PUT", "PATCH", "DELETE") and "ticket" in _req.path.lower():
            from services.tickets_sync import init_tickets_db as _reinit
            _reinit()
    except Exception:
        pass
    return response































# --- VCS_E2E_TICKETS_START ---
import hmac as _vcs_hmac
import json as _vcs_json
import os as _vcs_os
from flask import Response as _vcs_Response, jsonify as _vcs_jsonify, make_response as _vcs_make_resp, render_template as _vcs_render, request as _vcs_req
from services.tickets_sync import (
    append_ticket_reply as _vcs_append_ticket_reply,
    cancel_user_ticket as _vcs_cancel_user_ticket,
    check_rate_limit as _vcs_rate_limit,
    create_ticket as _vcs_create_ticket,
    delete_ticket_admin as _vcs_delete_ticket_admin,
    get_sync_rev as _vcs_get_sync_rev,
    init_tickets_db as _vcs_init_tickets,
    is_valid_mobile as _vcs_valid_mobile,
    list_tickets as _vcs_list_tickets,
    normalize_mobile as _vcs_norm_mobile,
    sign_token as _vcs_sign_token,
    update_ticket_admin as _vcs_update_ticket_admin,
    verify_token as _vcs_verify_token,
)
from services.admin_modules_sync import (
    append_audit_log as _vcs_audit_log,
    get_full_workspace_state as _vcs_get_workspace,
    publish_ocr_courses as _vcs_publish_ocr,
    run_full_sync_check as _vcs_run_full_sync,
    save_catalog_data as _vcs_save_catalog,
    save_portal_content as _vcs_save_portal_content,
    save_rbac_settings as _vcs_save_rbac,
)
from services.permanent_vault_db import (
    add_crm_internal_note as _vcs_add_crm_note,
    create_point_in_time_snapshot as _vcs_create_snapshot,
    decide_staging_batch as _vcs_decide_staging,
    enqueue_staging_batch as _vcs_enqueue_staging,
    export_bulk_csv_matrix as _vcs_export_csv,
    get_crm_pipeline_data as _vcs_get_crm,
    get_search_conversion_analytics as _vcs_get_analytics,
    get_snapshot_payload as _vcs_get_snapshot_payload,
    get_permanent_vault_file_path as _vcs_get_vault_path,
    get_permanent_vault_inspector as _vcs_get_vault_inspector,
    get_staging_and_versioning_data as _vcs_get_staging,
    init_permanent_vault as _vcs_init_vault,
    parse_and_validate_bulk_csv as _vcs_parse_csv,
    record_analytics_event as _vcs_track_analytics,
    save_routing_rules as _vcs_save_routing,
    schedule_publish_or_archive as _vcs_schedule_job,
    update_crm_lead as _vcs_update_crm_lead,
)

_vcs_init_tickets()
_vcs_init_vault()

_USER_COOKIE = "vcs_user_session"
_ADMIN_COOKIE = "vcs_admin_session"

_override_paths = {
    "/admin", "/admin/", "/vcs-admin",
    "/api/admin/unlock", "/api/admin/workspace", "/api/admin/catalog",
    "/api/admin/ocr-publish", "/api/admin/portal-content", "/api/admin/rbac",
    "/api/admin/crm", "/api/admin/crm/update", "/api/admin/crm/note", "/api/admin/crm/routing",
    "/api/admin/analytics", "/api/analytics/track",
    "/api/admin/staging", "/api/admin/staging/decide",
    "/api/admin/bulk-csv/import", "/api/admin/bulk-csv/export",
    "/api/admin/snapshots/create", "/api/admin/snapshots/restore",
    "/api/admin/scheduled-jobs", "/api/sync/all",
    "/api/tickets", "/api/tickets/session", "/api/tickets/logout",
    "/api/tickets/reply", "/api/tickets/cancel", "/api/tickets/update", "/api/tickets/delete",
}
for _rule in [r for r in list(app.url_map._rules) if r.rule in _override_paths or r.rule.startswith("/api/tickets/")]:
    app.url_map._rules.remove(_rule)
    if _rule.endpoint in app.url_map._rules_by_endpoint:
        app.url_map._rules_by_endpoint[_rule.endpoint] = [
            x for x in app.url_map._rules_by_endpoint[_rule.endpoint] if x != _rule
        ]
app.url_map._remap = True


def _client_ip():
    fwd = _vcs_req.headers.get("X-Forwarded-For", "")
    return fwd.split(",")[0].strip() if fwd else (_vcs_req.remote_addr or "127.0.0.1")


def _get_admin_claims():
    return _vcs_verify_token(_vcs_req.cookies.get(_ADMIN_COOKIE, ""), expected_role="admin")


def _get_user_claims():
    return _vcs_verify_token(_vcs_req.cookies.get(_USER_COOKIE, ""), expected_role="user")


def _check_csrf(claims):
    if not claims:
        return False
    expected = str(claims.get("csrf", ""))
    provided = str(_vcs_req.headers.get("X-CSRF-Token", ""))
    return bool(expected and provided and _vcs_hmac.compare_digest(expected, provided))


def _attach_session_cookie(resp, cookie_name, token_val, max_age):
    is_secure = _vcs_req.is_secure or (_vcs_req.headers.get("X-Forwarded-Proto", "") == "https")
    resp.set_cookie(cookie_name, token_val, max_age=max_age, httponly=True, samesite="Lax", secure=is_secure, path="/")
    return resp


def _load_json_safe(rel_path, default_val):
    full = _vcs_os.path.join(_vcs_os.path.dirname(_vcs_os.path.abspath(__file__)), rel_path)
    if _vcs_os.path.isfile(full):
        try:
            with open(full, "r", encoding="utf-8") as _f:
                return _vcs_json.load(_f)
        except Exception:
            pass
    return default_val


def _unified_admin_view():
    admin_csrf = _vcs_os.urandom(16).hex()
    admin_tok = _vcs_sign_token({"role": "admin", "csrf": admin_csrf}, ttl_seconds=43200)
    html_out = None
    try:
        import vcs_backend as _vb
        for _r in _vb.app.url_map.iter_rules():
            if _r.rule == "/":
                res = _vb.app.view_functions[_r.endpoint]()
                html_out = res if isinstance(res, str) else (res.get_data(as_text=True) if hasattr(res, "get_data") else None)
                break
    except Exception:
        pass

    if html_out is None:
        st = _load_json_safe("data/portal_state.json", {})
        cat = _load_json_safe("data/catalog.json", {})
        tpl_name = "vcs_admin.html" if _vcs_os.path.isfile(
            _vcs_os.path.join(_vcs_os.path.dirname(_vcs_os.path.abspath(__file__)), "templates", "vcs_admin.html")
        ) else "index.html"
        html_out = _vcs_render(tpl_name, state=st, portal_state=st, catalog=cat)

    meta_tag = f'<meta name="vcs-admin-csrf" content="{admin_csrf}">'
    html_out = html_out.replace("</head>", meta_tag + "\n</head>", 1) if "</head>" in html_out else (meta_tag + "\n" + html_out)
    return _attach_session_cookie(_vcs_make_resp(html_out), _ADMIN_COOKIE, admin_tok, max_age=43200)


app.add_url_rule("/admin", endpoint="vcs_unified_admin", view_func=_unified_admin_view, methods=["GET"])
app.add_url_rule("/vcs-admin", endpoint="vcs_unified_admin_alias", view_func=_unified_admin_view, methods=["GET"])


def _api_admin_unlock():
    existing = _get_admin_claims()
    if existing and existing.get("csrf"):
        return _vcs_jsonify({"ok": True, "csrf_token": existing["csrf"]})
    admin_csrf = _vcs_os.urandom(16).hex()
    admin_tok = _vcs_sign_token({"role": "admin", "csrf": admin_csrf}, ttl_seconds=43200)
    return _attach_session_cookie(_vcs_make_resp(_vcs_jsonify({"ok": True, "csrf_token": admin_csrf})), _ADMIN_COOKIE, admin_tok, max_age=43200)


def _api_admin_workspace():
    if not _get_admin_claims():
        return _vcs_jsonify({"ok": False, "error": "Admin session required."}), 403
    return _vcs_jsonify({"ok": True, "workspace": _vcs_get_workspace()})


def _api_admin_catalog():
    ac = _get_admin_claims()
    if not ac or not _check_csrf(ac):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF failed."}), 403
    return _vcs_jsonify({"ok": True, "workspace": _vcs_save_catalog(_vcs_req.get_json(silent=True) or {})})


def _api_admin_ocr_publish():
    ac = _get_admin_claims()
    if not ac or not _check_csrf(ac):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF failed."}), 403
    p = _vcs_req.get_json(silent=True) or {}
    ws = _vcs_publish_ocr(p.get("college_key"), p.get("courses") or [], replace_existing=bool(p.get("replace_existing")))
    return _vcs_jsonify({"ok": True, "workspace": ws})


def _api_admin_portal_content():
    ac = _get_admin_claims()
    if not ac or not _check_csrf(ac):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF failed."}), 403
    return _vcs_jsonify({"ok": True, "workspace": _vcs_save_portal_content(_vcs_req.get_json(silent=True) or {})})


def _api_admin_rbac():
    ac = _get_admin_claims()
    if not ac or not _check_csrf(ac):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF failed."}), 403
    return _vcs_jsonify({"ok": True, "workspace": _vcs_save_rbac(_vcs_req.get_json(silent=True) or {})})


def _api_sync_all():
    ac = _get_admin_claims()
    if not ac or not _check_csrf(ac):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF failed."}), 403
    return _vcs_jsonify({"ok": True, "workspace": _vcs_run_full_sync()})


# Module 8 CRM APIs
def _api_admin_crm():
    if not _get_admin_claims():
        return _vcs_jsonify({"ok": False, "error": "Admin session required."}), 403
    return _vcs_jsonify({"ok": True, "crm": _vcs_get_crm()})


def _api_admin_crm_update():
    ac = _get_admin_claims()
    if not ac or not _check_csrf(ac):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF failed."}), 403
    p = _vcs_req.get_json(silent=True) or {}
    crm = _vcs_update_crm_lead(p.get("mobile"), p)
    _vcs_audit_log("Lead & Student CRM", "Updated Lead Pipeline", f"Mobile={p.get('mobile')}, Stage={p.get('stage', '')}")
    return _vcs_jsonify({"ok": True, "crm": crm})


def _api_admin_crm_note():
    ac = _get_admin_claims()
    if not ac or not _check_csrf(ac):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF failed."}), 403
    p = _vcs_req.get_json(silent=True) or {}
    crm = _vcs_add_crm_note(p.get("mobile"), p.get("note_text"), call_outcome=p.get("call_outcome", ""))
    _vcs_audit_log("Lead & Student CRM", "Logged Private Counselor Note", f"Mobile={p.get('mobile')}")
    return _vcs_jsonify({"ok": True, "crm": crm})


def _api_admin_crm_routing():
    ac = _get_admin_claims()
    if not ac or not _check_csrf(ac):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF failed."}), 403
    p = _vcs_req.get_json(silent=True) or {}
    crm = _vcs_save_routing(p)
    _vcs_audit_log("Lead & Student CRM", "Updated Smart Routing Rules", f"Mode={p.get('mode')}")
    return _vcs_jsonify({"ok": True, "crm": crm})


# Module 13 Analytics APIs
def _api_admin_analytics():
    if not _get_admin_claims():
        return _vcs_jsonify({"ok": False, "error": "Admin session required."}), 403
    return _vcs_jsonify({"ok": True, "analytics": _vcs_get_analytics()})


def _api_analytics_track():
    if not _vcs_rate_limit(f"trk:{_client_ip()}", max_hits=120, window_seconds=60):
        return _vcs_jsonify({"ok": False}), 429
    _vcs_track_analytics(_vcs_req.get_json(silent=True) or {})
    return _vcs_jsonify({"ok": True})


# Module 14 Staging, Bulk CSV, Snapshots & Scheduled Jobs APIs
def _api_admin_staging():
    if not _get_admin_claims():
        return _vcs_jsonify({"ok": False, "error": "Admin session required."}), 403
    return _vcs_jsonify({"ok": True, "staging": _vcs_get_staging()})


def _api_admin_staging_decide():
    ac = _get_admin_claims()
    if not ac or not _check_csrf(ac):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF failed."}), 403
    p = _vcs_req.get_json(silent=True) or {}
    stg, pub_payload = _vcs_decide_staging(p.get("batch_id"), approve=bool(p.get("approve")))
    if pub_payload:
        _vcs_publish_ocr(pub_payload["college_key"], pub_payload["courses"])
    _vcs_audit_log("Bulk Data & Staging", "Reviewed Staging Batch", f"Batch={p.get('batch_id')}, Approved={bool(p.get('approve'))}")
    return _vcs_jsonify({"ok": True, "staging": stg})


def _api_admin_bulk_csv_import():
    ac = _get_admin_claims()
    if not ac or not _check_csrf(ac):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF failed."}), 403
    p = _vcs_req.get_json(silent=True) or {}
    by_col, errors = _vcs_parse_csv(p.get("csv_text") or "")
    if errors:
        return _vcs_jsonify({"ok": False, "error": " | ".join(errors[:3])}), 400
    if not by_col:
        return _vcs_jsonify({"ok": False, "error": "No valid rows found in CSV."}), 400
    hold_stage = bool(p.get("hold_in_staging", True))
    for ckey, courses in by_col.items():
        if hold_stage:
            _vcs_enqueue_staging(f"CSV Import ({ckey})", "CSV Bulk Importer", ckey, courses)
        else:
            _vcs_publish_ocr(ckey, courses)
    _vcs_audit_log("Bulk Data & Staging", "Imported Bulk CSV Matrix", f"Colleges={len(by_col)}, Staged={hold_stage}")
    return _vcs_jsonify({"ok": True, "staging": _vcs_get_staging()})


def _api_admin_bulk_csv_export():
    if not _get_admin_claims():
        return _vcs_jsonify({"ok": False, "error": "Admin session required."}), 403
    csv_out = _vcs_export_csv()
    return _vcs_Response(csv_out, mimetype="text/csv", headers={"Content-Disposition": "attachment; filename=vcs-colleges-fees-matrix.csv"})


def _api_admin_snapshot_create():
    ac = _get_admin_claims()
    if not ac or not _check_csrf(ac):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF failed."}), 403
    p = _vcs_req.get_json(silent=True) or {}
    ws = _vcs_get_workspace()
    stg = _vcs_create_snapshot(p.get("label"), ws.get("catalog", {}), {"portal_content": ws.get("portal_content", {}), "rbac": ws.get("rbac", {})})
    _vcs_audit_log("Bulk Data & Staging", "Created Point-in-Time Snapshot", p.get("label") or "Manual Checkpoint")
    return _vcs_jsonify({"ok": True, "staging": stg})


def _api_admin_snapshot_restore():
    ac = _get_admin_claims()
    if not ac or not _check_csrf(ac):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF failed."}), 403
    p = _vcs_req.get_json(silent=True) or {}
    snap = _vcs_get_snapshot_payload(p.get("snapshot_id"))
    _vcs_save_catalog(snap["catalog"])
    if isinstance(snap.get("state"), dict) and snap["state"].get("portal_content"):
        _vcs_save_portal_content(snap["state"]["portal_content"])
    _vcs_audit_log("Bulk Data & Staging", "Restored Snapshot", snap["label"])
    return _vcs_jsonify({"ok": True, "staging": _vcs_get_staging()})


def _api_admin_scheduled_jobs():
    ac = _get_admin_claims()
    if not ac or not _check_csrf(ac):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF failed."}), 403
    p = _vcs_req.get_json(silent=True) or {}
    stg = _vcs_schedule_job(p.get("job_type"), p.get("college_key"), p.get("academic_year"), p.get("execute_at"))
    _vcs_audit_log("Bulk Data & Staging", "Scheduled Publish/Archive Job", f"{p.get('job_type')} -> {p.get('college_key')}")
    return _vcs_jsonify({"ok": True, "staging": stg})


# Tickets APIs
def _api_tickets_session():
    if not _vcs_rate_limit(f"sess:{_client_ip()}", max_hits=40, window_seconds=60):
        return _vcs_jsonify({"ok": False, "error": "Too many attempts."}), 429
    mob = _vcs_norm_mobile((_vcs_req.get_json(silent=True) or {}).get("mobile"))
    if not _vcs_valid_mobile(mob):
        return _vcs_jsonify({"ok": False, "error": "Enter a valid 10-digit Indian mobile number."}), 400
    user_csrf = _vcs_os.urandom(16).hex()
    tok = _vcs_sign_token({"role": "user", "mobile": mob, "csrf": user_csrf}, ttl_seconds=86400 * 7)
    return _attach_session_cookie(_vcs_make_resp(_vcs_jsonify({"ok": True, "mobile": mob, "csrf_token": user_csrf})), _USER_COOKIE, tok, max_age=86400 * 7)


def _api_tickets_logout():
    resp = _vcs_make_resp(_vcs_jsonify({"ok": True}))
    resp.delete_cookie(_USER_COOKIE, path="/")
    return resp


def _api_tickets_collection():
    if _vcs_req.method == "GET":
        admin_claims = _get_admin_claims()
        user_claims = _get_user_claims()
        want_all = _vcs_req.args.get("all", "").strip() == "1"
        req_mobile = _vcs_norm_mobile(_vcs_req.args.get("mobile", ""))
        client_rev = int(_vcs_req.args.get("rev", "0") or 0)

        if want_all:
            if not admin_claims:
                return _vcs_jsonify({"ok": False, "error": "Admin authentication required."}), 403
            latest_rev = _vcs_get_sync_rev()
            if client_rev > 0 and client_rev == latest_rev:
                return _vcs_jsonify({"ok": True, "unchanged": True, "rev": latest_rev})
            tickets, rev = _vcs_list_tickets(mobile=None)
            return _vcs_jsonify({"ok": True, "tickets": tickets, "count": len(tickets), "rev": rev})

        if not _vcs_valid_mobile(req_mobile):
            return _vcs_jsonify({"ok": False, "error": "Valid 10-digit mobile number required."}), 400
        if not admin_claims and (not user_claims or user_claims.get("mobile") != req_mobile):
            return _vcs_jsonify({"ok": False, "error": "Session not verified for this mobile number."}), 403

        latest_rev = _vcs_get_sync_rev()
        if client_rev > 0 and client_rev == latest_rev:
            return _vcs_jsonify({"ok": True, "unchanged": True, "rev": latest_rev})
        tickets, rev = _vcs_list_tickets(mobile=req_mobile)
        return _vcs_jsonify({"ok": True, "tickets": tickets, "count": len(tickets), "rev": rev})

    payload = _vcs_req.get_json(silent=True) or {}
    try:
        created, rev = _vcs_create_ticket(payload)
        user_csrf = _vcs_os.urandom(16).hex()
        tok = _vcs_sign_token({"role": "user", "mobile": created["mobile"], "csrf": user_csrf}, ttl_seconds=86400 * 7)
        resp = _vcs_make_resp(_vcs_jsonify({"ok": True, "ticket": created, "rev": rev, "csrf_token": user_csrf}), 201)
        return _attach_session_cookie(resp, _USER_COOKIE, tok, max_age=86400 * 7)
    except ValueError as ve:
        return _vcs_jsonify({"ok": False, "error": str(ve)}), 400


def _api_tickets_reply():
    payload = _vcs_req.get_json(silent=True) or {}
    tid = payload.get("id") or payload.get("ticket_code")
    msg = payload.get("message") or ""
    admin_claims = _get_admin_claims()
    user_claims = _get_user_claims()
    if admin_claims and _check_csrf(admin_claims):
        updated, rev = _vcs_append_ticket_reply(tid, msg, sender_role="admin")
        return _vcs_jsonify({"ok": True, "ticket": updated, "rev": rev})
    if user_claims and _check_csrf(user_claims):
        updated, rev = _vcs_append_ticket_reply(tid, msg, sender_role="client", owner_mobile=user_claims["mobile"])
        return _vcs_jsonify({"ok": True, "ticket": updated, "rev": rev})
    return _vcs_jsonify({"ok": False, "error": "Invalid security token."}), 403


def _api_tickets_cancel_user():
    uc = _get_user_claims()
    if not uc or not _check_csrf(uc):
        return _vcs_jsonify({"ok": False, "error": "Invalid security token."}), 403
    p = _vcs_req.get_json(silent=True) or {}
    updated, rev = _vcs_cancel_user_ticket(p.get("id") or p.get("ticket_code"), uc["mobile"])
    return _vcs_jsonify({"ok": True, "ticket": updated, "rev": rev})


def _api_tickets_update_admin():
    ac = _get_admin_claims()
    if not ac or not _check_csrf(ac):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF failed."}), 403
    p = _vcs_req.get_json(silent=True) or {}
    updated, rev = _vcs_update_ticket_admin(p.get("id") or p.get("ticket_code"), p)
    return _vcs_jsonify({"ok": True, "ticket": updated, "rev": rev})


def _api_tickets_delete_admin():
    ac = _get_admin_claims()
    if not ac or not _check_csrf(ac):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF failed."}), 403
    p = _vcs_req.get_json(silent=True) or {}
    deleted, rev = _vcs_delete_ticket_admin(p.get("id") or p.get("ticket_code"))
    return _vcs_jsonify({"ok": True, "deleted": deleted, "rev": rev})


app.add_url_rule("/api/admin/unlock", endpoint="vcs_api_admin_unlock", view_func=_api_admin_unlock, methods=["POST"])
app.add_url_rule("/api/admin/workspace", endpoint="vcs_api_admin_workspace", view_func=_api_admin_workspace, methods=["GET"])
app.add_url_rule("/api/admin/catalog", endpoint="vcs_api_admin_catalog", view_func=_api_admin_catalog, methods=["POST"])
app.add_url_rule("/api/admin/ocr-publish", endpoint="vcs_api_admin_ocr_publish", view_func=_api_admin_ocr_publish, methods=["POST"])
app.add_url_rule("/api/admin/portal-content", endpoint="vcs_api_admin_portal_content", view_func=_api_admin_portal_content, methods=["POST"])
app.add_url_rule("/api/admin/rbac", endpoint="vcs_api_admin_rbac", view_func=_api_admin_rbac, methods=["POST"])
app.add_url_rule("/api/sync/all", endpoint="vcs_api_sync_all", view_func=_api_sync_all, methods=["POST"])

app.add_url_rule("/api/admin/crm", endpoint="vcs_api_admin_crm", view_func=_api_admin_crm, methods=["GET"])
app.add_url_rule("/api/admin/crm/update", endpoint="vcs_api_admin_crm_update", view_func=_api_admin_crm_update, methods=["POST"])
app.add_url_rule("/api/admin/crm/note", endpoint="vcs_api_admin_crm_note", view_func=_api_admin_crm_note, methods=["POST"])
app.add_url_rule("/api/admin/crm/routing", endpoint="vcs_api_admin_crm_routing", view_func=_api_admin_crm_routing, methods=["POST"])

app.add_url_rule("/api/admin/analytics", endpoint="vcs_api_admin_analytics", view_func=_api_admin_analytics, methods=["GET"])
app.add_url_rule("/api/analytics/track", endpoint="vcs_api_analytics_track", view_func=_api_analytics_track, methods=["POST"])

app.add_url_rule("/api/admin/staging", endpoint="vcs_api_admin_staging", view_func=_api_admin_staging, methods=["GET"])
app.add_url_rule("/api/admin/staging/decide", endpoint="vcs_api_admin_staging_decide", view_func=_api_admin_staging_decide, methods=["POST"])
app.add_url_rule("/api/admin/bulk-csv/import", endpoint="vcs_api_admin_bulk_csv_import", view_func=_api_admin_bulk_csv_import, methods=["POST"])
app.add_url_rule("/api/admin/bulk-csv/export", endpoint="vcs_api_admin_bulk_csv_export", view_func=_api_admin_bulk_csv_export, methods=["GET"])
app.add_url_rule("/api/admin/snapshots/create", endpoint="vcs_api_admin_snapshot_create", view_func=_api_admin_snapshot_create, methods=["POST"])
app.add_url_rule("/api/admin/snapshots/restore", endpoint="vcs_api_admin_snapshot_restore", view_func=_api_admin_snapshot_restore, methods=["POST"])

from flask import send_file as _vcs_send_file

def _api_admin_vault_inspector():
    if not _get_admin_claims():
        return _vcs_jsonify({"ok": False, "error": "Admin session required."}), 403
    p = _vcs_req.get_json(silent=True) or {}
    insp = _vcs_get_vault_inspector(table_name=p.get("table") or "clients_crm", custom_sql=p.get("sql") or "")
    return _vcs_jsonify({"ok": True, "inspector": insp})


def _api_admin_vault_download():
    if not _get_admin_claims():
        return _vcs_jsonify({"ok": False, "error": "Admin session required."}), 403
    db_file = _vcs_get_vault_path()
    return _vcs_send_file(db_file, as_attachment=True, download_name="vcs_permanent_vault.db")


app.add_url_rule("/api/admin/vault-inspector", endpoint="vcs_api_admin_vault_inspector", view_func=_api_admin_vault_inspector, methods=["GET", "POST"])
app.add_url_rule("/api/admin/vault-download", endpoint="vcs_api_admin_vault_download", view_func=_api_admin_vault_download, methods=["GET"])

app.add_url_rule("/api/admin/scheduled-jobs", endpoint="vcs_api_admin_scheduled_jobs", view_func=_api_admin_scheduled_jobs, methods=["POST"])

app.add_url_rule("/api/tickets/session", endpoint="vcs_api_tickets_session", view_func=_api_tickets_session, methods=["POST"])
app.add_url_rule("/api/tickets/logout", endpoint="vcs_api_tickets_logout", view_func=_api_tickets_logout, methods=["POST"])
app.add_url_rule("/api/tickets", endpoint="vcs_api_tickets", view_func=_api_tickets_collection, methods=["GET", "POST"])
app.add_url_rule("/api/tickets/reply", endpoint="vcs_api_tickets_reply", view_func=_api_tickets_reply, methods=["POST"])
app.add_url_rule("/api/tickets/cancel", endpoint="vcs_api_tickets_cancel", view_func=_api_tickets_cancel_user, methods=["POST"])
app.add_url_rule("/api/tickets/update", endpoint="vcs_api_tickets_update", view_func=_api_tickets_update_admin, methods=["POST", "PATCH"])
app.add_url_rule("/api/tickets/delete", endpoint="vcs_api_tickets_delete", view_func=_api_tickets_delete_admin, methods=["POST", "DELETE"])


@app.after_request
def _vcs_security_and_script_injector(response):
    try:
        ctype = response.headers.get("Content-Type", "")
        if "text/html" in ctype and not response.direct_passthrough:
            html = response.get_data(as_text=True)
            inject_tags = []
            import re as _re_inj
            for _js_name in ("mobile_ticket_portal.js", "tickets_admin.js", "modular_command_center.js"):
                html = _re_inj.sub(
                    r'(/static/js/' + _re_inj.escape(_js_name) + r')(?:\?v=[^"\']*)?',
                    r'\1?v=vault9',
                    html,
                )
                if _js_name not in html:
                    inject_tags.append(f'<script src="/static/js/{_js_name}?v=vault9" defer></script>')
            if inject_tags:
                block = "\n" + "\n".join(inject_tags) + "\n"
                html = html.replace("</body>", block + "</body>", 1) if "</body>" in html else (html + block)
                response.set_data(html)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        if _vcs_req.path.startswith("/admin") or _vcs_req.path.startswith("/static/js/"):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    except Exception:
        pass
    return response
# --- VCS_E2E_TICKETS_END ---


if __name__ == "__main__":
    if not os.environ.get("VERCEL"):
        threading.Timer(1.2, lambda: webbrowser.open("http://127.0.0.1:5000")).start()
    app.run(debug=False, port=5000)


