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
from flask import jsonify as _vcs_jsonify, make_response as _vcs_make_resp, render_template as _vcs_render, request as _vcs_req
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
    get_full_workspace_state as _vcs_get_workspace,
    publish_ocr_courses as _vcs_publish_ocr,
    run_full_sync_check as _vcs_run_full_sync,
    save_catalog_data as _vcs_save_catalog,
    save_portal_content as _vcs_save_portal_content,
    save_rbac_settings as _vcs_save_rbac,
)

_vcs_init_tickets()

_USER_COOKIE = "vcs_user_session"
_ADMIN_COOKIE = "vcs_admin_session"

_override_paths = {
    "/admin", "/admin/", "/vcs-admin",
    "/api/admin/unlock", "/api/admin/workspace", "/api/admin/catalog",
    "/api/admin/ocr-publish", "/api/admin/portal-content", "/api/admin/rbac",
    "/api/sync/all",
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
    if fwd:
        return fwd.split(",")[0].strip()
    return _vcs_req.remote_addr or "127.0.0.1"


def _get_admin_claims():
    raw = _vcs_req.cookies.get(_ADMIN_COOKIE, "")
    return _vcs_verify_token(raw, expected_role="admin")


def _get_user_claims():
    raw = _vcs_req.cookies.get(_USER_COOKIE, "")
    return _vcs_verify_token(raw, expected_role="user")


def _check_csrf(claims):
    if not claims:
        return False
    expected = str(claims.get("csrf", ""))
    provided = str(_vcs_req.headers.get("X-CSRF-Token", ""))
    return bool(expected and provided and _vcs_hmac.compare_digest(expected, provided))


def _attach_session_cookie(resp, cookie_name, token_val, max_age):
    is_secure = _vcs_req.is_secure or (_vcs_req.headers.get("X-Forwarded-Proto", "") == "https")
    resp.set_cookie(
        cookie_name,
        token_val,
        max_age=max_age,
        httponly=True,
        samesite="Lax",
        secure=is_secure,
        path="/",
    )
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
                if isinstance(res, str):
                    html_out = res
                elif hasattr(res, "get_data"):
                    html_out = res.get_data(as_text=True)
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
    if "</head>" in html_out:
        html_out = html_out.replace("</head>", meta_tag + "\n</head>", 1)
    else:
        html_out = meta_tag + "\n" + html_out

    resp = _vcs_make_resp(html_out)
    return _attach_session_cookie(resp, _ADMIN_COOKIE, admin_tok, max_age=43200)


app.add_url_rule("/admin", endpoint="vcs_unified_admin", view_func=_unified_admin_view, methods=["GET"])
app.add_url_rule("/vcs-admin", endpoint="vcs_unified_admin_alias", view_func=_unified_admin_view, methods=["GET"])


def _api_admin_unlock():
    existing = _get_admin_claims()
    if existing and existing.get("csrf"):
        return _vcs_jsonify({"ok": True, "csrf_token": existing["csrf"]})
    admin_csrf = _vcs_os.urandom(16).hex()
    admin_tok = _vcs_sign_token({"role": "admin", "csrf": admin_csrf}, ttl_seconds=43200)
    resp = _vcs_make_resp(_vcs_jsonify({"ok": True, "csrf_token": admin_csrf}))
    return _attach_session_cookie(resp, _ADMIN_COOKIE, admin_tok, max_age=43200)


def _api_admin_workspace():
    admin_claims = _get_admin_claims()
    if not admin_claims:
        return _vcs_jsonify({"ok": False, "error": "Admin session required."}), 403
    return _vcs_jsonify({"ok": True, "workspace": _vcs_get_workspace()})


def _api_admin_catalog():
    admin_claims = _get_admin_claims()
    if not admin_claims or not _check_csrf(admin_claims):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF validation failed."}), 403
    payload = _vcs_req.get_json(silent=True) or {}
    try:
        ws = _vcs_save_catalog(payload)
        return _vcs_jsonify({"ok": True, "workspace": ws})
    except ValueError as ve:
        return _vcs_jsonify({"ok": False, "error": str(ve)}), 400


def _api_admin_ocr_publish():
    admin_claims = _get_admin_claims()
    if not admin_claims or not _check_csrf(admin_claims):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF validation failed."}), 403
    payload = _vcs_req.get_json(silent=True) or {}
    try:
        ws = _vcs_publish_ocr(
            payload.get("college_key"),
            payload.get("courses") or [],
            replace_existing=bool(payload.get("replace_existing")),
        )
        return _vcs_jsonify({"ok": True, "workspace": ws})
    except ValueError as ve:
        return _vcs_jsonify({"ok": False, "error": str(ve)}), 400


def _api_admin_portal_content():
    admin_claims = _get_admin_claims()
    if not admin_claims or not _check_csrf(admin_claims):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF validation failed."}), 403
    payload = _vcs_req.get_json(silent=True) or {}
    try:
        ws = _vcs_save_portal_content(payload)
        return _vcs_jsonify({"ok": True, "workspace": ws})
    except ValueError as ve:
        return _vcs_jsonify({"ok": False, "error": str(ve)}), 400


def _api_admin_rbac():
    admin_claims = _get_admin_claims()
    if not admin_claims or not _check_csrf(admin_claims):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF validation failed."}), 403
    payload = _vcs_req.get_json(silent=True) or {}
    try:
        ws = _vcs_save_rbac(payload)
        return _vcs_jsonify({"ok": True, "workspace": ws})
    except ValueError as ve:
        return _vcs_jsonify({"ok": False, "error": str(ve)}), 400


def _api_sync_all():
    admin_claims = _get_admin_claims()
    if not admin_claims or not _check_csrf(admin_claims):
        return _vcs_jsonify({"ok": False, "error": "Admin CSRF validation failed."}), 403
    ws = _vcs_run_full_sync()
    return _vcs_jsonify({"ok": True, "workspace": ws})


def _api_tickets_session():
    if not _vcs_rate_limit(f"sess:{_client_ip()}", max_hits=40, window_seconds=60):
        return _vcs_jsonify({"ok": False, "error": "Too many verification attempts. Please wait a minute."}), 429
    payload = _vcs_req.get_json(silent=True) or {}
    mob = _vcs_norm_mobile(payload.get("mobile"))
    if not _vcs_valid_mobile(mob):
        return _vcs_jsonify({"ok": False, "error": "Enter a valid 10-digit Indian mobile number."}), 400
    user_csrf = _vcs_os.urandom(16).hex()
    tok = _vcs_sign_token({"role": "user", "mobile": mob, "csrf": user_csrf}, ttl_seconds=86400 * 7)
    resp = _vcs_make_resp(_vcs_jsonify({"ok": True, "mobile": mob, "csrf_token": user_csrf}))
    return _attach_session_cookie(resp, _USER_COOKIE, tok, max_age=86400 * 7)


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

        if not admin_claims:
            if not user_claims or user_claims.get("mobile") != req_mobile:
                return _vcs_jsonify({"ok": False, "error": "Session not verified for this mobile number."}), 403

        latest_rev = _vcs_get_sync_rev()
        if client_rev > 0 and client_rev == latest_rev:
            return _vcs_jsonify({"ok": True, "unchanged": True, "rev": latest_rev})

        tickets, rev = _vcs_list_tickets(mobile=req_mobile)
        return _vcs_jsonify({"ok": True, "tickets": tickets, "count": len(tickets), "rev": rev})

    if not _vcs_rate_limit(f"create:{_client_ip()}", max_hits=25, window_seconds=300):
        return _vcs_jsonify({"ok": False, "error": "Rate limit reached. Please wait before submitting another ticket."}), 429

    payload = _vcs_req.get_json(silent=True) or {}
    try:
        created, rev = _vcs_create_ticket(payload)
        user_csrf = _vcs_os.urandom(16).hex()
        tok = _vcs_sign_token({"role": "user", "mobile": created["mobile"], "csrf": user_csrf}, ttl_seconds=86400 * 7)
        resp = _vcs_make_resp(_vcs_jsonify({"ok": True, "ticket": created, "rev": rev, "csrf_token": user_csrf}), 201)
        return _attach_session_cookie(resp, _USER_COOKIE, tok, max_age=86400 * 7)
    except ValueError as ve:
        return _vcs_jsonify({"ok": False, "error": str(ve)}), 400
    except Exception as ex:
        return _vcs_jsonify({"ok": False, "error": str(ex)}), 500


def _api_tickets_reply():
    if not _vcs_rate_limit(f"reply:{_client_ip()}", max_hits=60, window_seconds=60):
        return _vcs_jsonify({"ok": False, "error": "Too many messages sent quickly. Please wait a moment."}), 429
    payload = _vcs_req.get_json(silent=True) or {}
    tid = payload.get("id") or payload.get("ticket_code")
    msg = payload.get("message") or ""
    if not tid:
        return _vcs_jsonify({"ok": False, "error": "Missing ticket id."}), 400
    admin_claims = _get_admin_claims()
    user_claims = _get_user_claims()
    try:
        if admin_claims and _check_csrf(admin_claims):
            updated, rev = _vcs_append_ticket_reply(tid, msg, sender_role="admin")
            return _vcs_jsonify({"ok": True, "ticket": updated, "rev": rev})
        if user_claims and _check_csrf(user_claims):
            updated, rev = _vcs_append_ticket_reply(tid, msg, sender_role="client", owner_mobile=user_claims["mobile"])
            return _vcs_jsonify({"ok": True, "ticket": updated, "rev": rev})
        return _vcs_jsonify({"ok": False, "error": "Invalid or expired security token."}), 403
    except PermissionError as pe:
        return _vcs_jsonify({"ok": False, "error": str(pe)}), 403
    except LookupError as le:
        return _vcs_jsonify({"ok": False, "error": str(le)}), 404
    except ValueError as ve:
        return _vcs_jsonify({"ok": False, "error": str(ve)}), 400


def _api_tickets_cancel_user():
    user_claims = _get_user_claims()
    if not user_claims or not _check_csrf(user_claims):
        return _vcs_jsonify({"ok": False, "error": "Invalid or expired user security token."}), 403
    payload = _vcs_req.get_json(silent=True) or {}
    tid = payload.get("id") or payload.get("ticket_code")
    if not tid:
        return _vcs_jsonify({"ok": False, "error": "Missing ticket id."}), 400
    try:
        updated, rev = _vcs_cancel_user_ticket(tid, user_claims["mobile"])
        return _vcs_jsonify({"ok": True, "ticket": updated, "rev": rev})
    except PermissionError as pe:
        return _vcs_jsonify({"ok": False, "error": str(pe)}), 403
    except LookupError as le:
        return _vcs_jsonify({"ok": False, "error": str(le)}), 404
    except ValueError as ve:
        return _vcs_jsonify({"ok": False, "error": str(ve)}), 400


def _api_tickets_update_admin():
    admin_claims = _get_admin_claims()
    if not admin_claims or not _check_csrf(admin_claims):
        return _vcs_jsonify({"ok": False, "error": "Admin authorization or CSRF check failed."}), 403
    payload = _vcs_req.get_json(silent=True) or {}
    tid = payload.get("id") or payload.get("ticket_code")
    if not tid:
        return _vcs_jsonify({"ok": False, "error": "Missing ticket id."}), 400
    try:
        updated, rev = _vcs_update_ticket_admin(tid, payload)
        return _vcs_jsonify({"ok": True, "ticket": updated, "rev": rev})
    except LookupError as le:
        return _vcs_jsonify({"ok": False, "error": str(le)}), 404
    except ValueError as ve:
        return _vcs_jsonify({"ok": False, "error": str(ve)}), 400


def _api_tickets_delete_admin():
    admin_claims = _get_admin_claims()
    if not admin_claims or not _check_csrf(admin_claims):
        return _vcs_jsonify({"ok": False, "error": "Admin authorization or CSRF check failed."}), 403
    payload = _vcs_req.get_json(silent=True) or {}
    tid = payload.get("id") or payload.get("ticket_code")
    if not tid:
        return _vcs_jsonify({"ok": False, "error": "Missing ticket id."}), 400
    deleted, rev = _vcs_delete_ticket_admin(tid)
    return _vcs_jsonify({"ok": True, "deleted": deleted, "rev": rev})


app.add_url_rule("/api/admin/unlock", endpoint="vcs_api_admin_unlock", view_func=_api_admin_unlock, methods=["POST"])
app.add_url_rule("/api/admin/workspace", endpoint="vcs_api_admin_workspace", view_func=_api_admin_workspace, methods=["GET"])
app.add_url_rule("/api/admin/catalog", endpoint="vcs_api_admin_catalog", view_func=_api_admin_catalog, methods=["POST"])
app.add_url_rule("/api/admin/ocr-publish", endpoint="vcs_api_admin_ocr_publish", view_func=_api_admin_ocr_publish, methods=["POST"])
app.add_url_rule("/api/admin/portal-content", endpoint="vcs_api_admin_portal_content", view_func=_api_admin_portal_content, methods=["POST"])
app.add_url_rule("/api/admin/rbac", endpoint="vcs_api_admin_rbac", view_func=_api_admin_rbac, methods=["POST"])
app.add_url_rule("/api/sync/all", endpoint="vcs_api_sync_all", view_func=_api_sync_all, methods=["POST"])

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
            if "mobile_ticket_portal.js" not in html:
                inject_tags.append('<script src="/static/js/mobile_ticket_portal.js?v=max4" defer></script>')
            if "tickets_admin.js" not in html:
                inject_tags.append('<script src="/static/js/tickets_admin.js?v=max4" defer></script>')
            if "modular_command_center.js" not in html:
                inject_tags.append('<script src="/static/js/modular_command_center.js?v=max4" defer></script>')
            if inject_tags:
                block = "\n" + "\n".join(inject_tags) + "\n"
                if "</body>" in html:
                    html = html.replace("</body>", block + "</body>", 1)
                else:
                    html += block
                response.set_data(html)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    except Exception:
        pass
    return response
# --- VCS_E2E_TICKETS_END ---


if __name__ == "__main__":
    if not os.environ.get("VERCEL"):
        threading.Timer(1.2, lambda: webbrowser.open("http://127.0.0.1:5000")).start()
    app.run(debug=False, port=5000)
