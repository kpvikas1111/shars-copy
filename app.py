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


if __name__ == "__main__":
    if not os.environ.get("VERCEL"):
        threading.Timer(1.2, lambda: webbrowser.open("http://127.0.0.1:5000")).start()
    app.run(debug=False, port=5000)
