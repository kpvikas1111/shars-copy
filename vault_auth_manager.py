import os
import hmac
import hashlib
from flask import request, jsonify, render_template, send_from_directory

_ADMIN_PASS     = "7676"
_VAULT_USER     = "vault"
_VAULT_PASS     = "6767"
_SIGNING_SECRET = b"vasista_career_vault_hmac_key_vault_6767_7676"


def make_vault_token(username):
    u = str(username or "").strip().lower()
    sig = hmac.new(
        _SIGNING_SECRET,
        f"vault:{u}:{_VAULT_PASS}".encode("utf-8"),
        hashlib.sha256
    ).hexdigest()
    return f"{u}:{sig}"


def is_vault_authenticated(req):
    expected = make_vault_token(_VAULT_USER)
    hdr_tok = str(req.headers.get("X-Vault-Token") or "").strip()
    if hdr_tok and hmac.compare_digest(hdr_tok, expected):
        return True
    ck_tok = str(req.cookies.get("vasista_vault_token") or "").strip()
    if ck_tok and hmac.compare_digest(ck_tok, expected):
        return True
    hdr_usr = str(req.headers.get("X-Vault-User") or "").strip().lower()
    hdr_pwd = str(req.headers.get("X-Vault-Passcode") or "").strip()
    if hdr_usr == _VAULT_USER and hdr_pwd == _VAULT_PASS:
        return True
    return False


def render_vault_manager_page():
    base_dir = os.path.dirname(os.path.abspath(__file__))
    tpl_dir = os.path.join(base_dir, "templates")
    try:
        return render_template("vault_manager.html")
    except Exception:
        return send_from_directory(tpl_dir, "vault_manager.html")


def init_vault_manager(app):
    target_paths = {"/vault-manager", "/vault", "/valut-manager", "/valut"}
    existing_paths = set()

    for rule in list(app.url_map.iter_rules()):
        if rule.rule in target_paths:
            existing_paths.add(rule.rule)
            app.view_functions[rule.endpoint] = render_vault_manager_page

    for idx, p in enumerate(sorted(target_paths - existing_paths)):
        app.add_url_rule(
            p,
            endpoint=f"clean_vault_manager_page_{idx}",
            view_func=render_vault_manager_page,
            methods=["GET"]
        )

    def _priority_guard():
        path = (request.path or "").strip()

        if path == "/api/vault/auth-status":
            authed = is_vault_authenticated(request)
            return jsonify({
                "ok": True,
                "authenticated": authed,
                "username": _VAULT_USER if authed else ""
            })

        if path == "/api/vault/login":
            body = request.get_json(force=True, silent=True) or {}
            if not isinstance(body, dict):
                body = {}
            if not body and request.form:
                body = dict(request.form)
            usr = str(body.get("username") or request.headers.get("X-Vault-User") or "").strip().lower()
            pwd = str(body.get("password") or body.get("passcode") or request.headers.get("X-Vault-Passcode") or "").strip()
            if usr != _VAULT_USER or pwd != _VAULT_PASS:
                return jsonify({
                    "ok": False,
                    "error": "Invalid credentials. Use username 'vault' and passcode '6767'."
                }), 401
            tok = make_vault_token(_VAULT_USER)
            resp = jsonify({
                "ok": True,
                "authenticated": True,
                "username": _VAULT_USER,
                "token": tok,
                "message": "Vault unlocked successfully."
            })
            resp.set_cookie("vasista_vault_token", tok, httponly=True, samesite="Lax", path="/")
            return resp

        if path == "/api/vault/logout":
            resp = jsonify({"ok": True, "authenticated": False, "message": "Vault locked."})
            resp.delete_cookie("vasista_vault_token", path="/")
            return resp

        if path.startswith("/api/vault/") and path != "/api/vault/live-state":
            if not is_vault_authenticated(request):
                return jsonify({
                    "ok": False,
                    "auth_required": True,
                    "error": "Vault locked. Enter username 'vault' and passcode '6767'."
                }), 401

        if request.method == "POST" and ("login" in path.lower() and "/api/vault/" not in path.lower()):
            body = request.get_json(force=True, silent=True) or {}
            if not isinstance(body, dict):
                body = {}
            if not body and request.form:
                body = dict(request.form)
            pwd = str(body.get("password") or body.get("passcode") or body.get("admin_password") or "").strip()
            if pwd and pwd != _ADMIN_PASS:
                return jsonify({"ok": False, "error": "Invalid Admin passcode."}), 401

    app.before_request_funcs.setdefault(None, []).insert(0, _priority_guard)

    @app.after_request
    def _no_cache_vault(response):
        p = (request.path or "").lower()
        if p.startswith("/vault") or p.startswith("/valut") or p.startswith("/api/vault/"):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
            response.headers["Pragma"] = "no-cache"
        return response