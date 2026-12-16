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



# --- VCS_UNIFIED_TICKETS_AND_ADMIN_START ---
import json as _vcs_json
import os as _vcs_os
from flask import jsonify as _vcs_jsonify, render_template as _vcs_render, request as _vcs_req
from services.tickets_sync import (
    init_tickets_db as _vcs_init_tickets,
    list_tickets as _vcs_list_tickets,
    create_ticket as _vcs_create_ticket,
    update_ticket as _vcs_update_ticket,
    delete_ticket as _vcs_delete_ticket,
)

_vcs_init_tickets()

# Override any legacy conflicting routes for /admin and /api/tickets*
_override_paths = {"/admin", "/admin/", "/vcs-admin", "/api/tickets", "/api/tickets/update", "/api/tickets/delete"}
for _rule in [r for r in list(app.url_map._rules) if r.rule in _override_paths or r.rule.startswith("/api/tickets/")]:
    app.url_map._rules.remove(_rule)
    if _rule.endpoint in app.url_map._rules_by_endpoint:
        app.url_map._rules_by_endpoint[_rule.endpoint] = [
            x for x in app.url_map._rules_by_endpoint[_rule.endpoint] if x != _rule
        ]
app.url_map._remap = True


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
    # Try vcs_backend root handler first if available; gracefully fall back to direct template render
    try:
        import vcs_backend as _vb
        for _r in _vb.app.url_map.iter_rules():
            if _r.rule == "/":
                return _vb.app.view_functions[_r.endpoint]()
    except Exception:
        pass

    st = _load_json_safe("data/portal_state.json", {})
    cat = _load_json_safe("data/catalog.json", {})
    if _vcs_os.path.isfile(_vcs_os.path.join(_vcs_os.path.dirname(_vcs_os.path.abspath(__file__)), "templates", "vcs_admin.html")):
        return _vcs_render("vcs_admin.html", state=st, portal_state=st, catalog=cat)
    return _vcs_render("index.html", state=st, portal_state=st, catalog=cat)


app.add_url_rule("/admin", endpoint="vcs_unified_admin", view_func=_unified_admin_view, methods=["GET"])
app.add_url_rule("/vcs-admin", endpoint="vcs_unified_admin_alias", view_func=_unified_admin_view, methods=["GET"])


def _api_tickets_collection():
    if _vcs_req.method == "GET":
        mobile = _vcs_req.args.get("mobile", "").strip()
        tickets = _vcs_list_tickets(mobile=mobile if mobile else None)
        return _vcs_jsonify({"ok": True, "tickets": tickets, "count": len(tickets)})

    payload = _vcs_req.get_json(silent=True) or {}
    try:
        created = _vcs_create_ticket(payload)
        return _vcs_jsonify({"ok": True, "ticket": created}), 201
    except ValueError as ve:
        return _vcs_jsonify({"ok": False, "error": str(ve)}), 400
    except Exception as ex:
        return _vcs_jsonify({"ok": False, "error": str(ex)}), 500


def _api_tickets_update():
    payload = _vcs_req.get_json(silent=True) or {}
    tid = payload.get("id") or payload.get("ticket_code")
    if not tid:
        return _vcs_jsonify({"ok": False, "error": "Missing ticket id."}), 400
    try:
        updated = _vcs_update_ticket(tid, payload)
        return _vcs_jsonify({"ok": True, "ticket": updated})
    except LookupError as le:
        return _vcs_jsonify({"ok": False, "error": str(le)}), 404
    except Exception as ex:
        return _vcs_jsonify({"ok": False, "error": str(ex)}), 500


def _api_tickets_delete():
    payload = _vcs_req.get_json(silent=True) or {}
    tid = payload.get("id") or payload.get("ticket_code")
    if not tid:
        return _vcs_jsonify({"ok": False, "error": "Missing ticket id."}), 400
    deleted = _vcs_delete_ticket(tid)
    return _vcs_jsonify({"ok": True, "deleted": deleted})


app.add_url_rule("/api/tickets", endpoint="vcs_api_tickets", view_func=_api_tickets_collection, methods=["GET", "POST"])
app.add_url_rule("/api/tickets/update", endpoint="vcs_api_tickets_update", view_func=_api_tickets_update, methods=["POST", "PATCH"])
app.add_url_rule("/api/tickets/delete", endpoint="vcs_api_tickets_delete", view_func=_api_tickets_delete, methods=["POST", "DELETE"])
# --- VCS_UNIFIED_TICKETS_AND_ADMIN_END ---



# --- VCS_MOBILE_LOOKUP_SYNC_HOOK ---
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


if __name__ == "__main__":
    if not os.environ.get("VERCEL"):
        threading.Timer(1.2, lambda: webbrowser.open("http://127.0.0.1:5000")).start()
    app.run(debug=False, port=5000)
