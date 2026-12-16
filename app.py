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
from flask import render_template as _vcs_render_template, request as _vcs_request

@app.route("/admin", methods=["GET"], endpoint="vcs_admin_portal")
@app.route("/vcs-admin", methods=["GET"], endpoint="vcs_admin_portal_alias")
def _serve_vcs_admin_portal():
    return _vcs_render_template("vcs_admin.html")

try:
    import vcs_backend as _vcs_mod
    _existing_rules = {r.rule for r in app.url_map.iter_rules()}
    for _rule in list(_vcs_mod.app.url_map.iter_rules()):
        if _rule.endpoint == "static" or _rule.rule in ("/", "/admin", "/vcs-admin"):
            continue
        if _rule.rule not in _existing_rules:
            _methods = [m for m in (_rule.methods or ["GET"]) if m not in ("HEAD", "OPTIONS")]
            _target_fn = _vcs_mod.app.view_functions[_rule.endpoint]
            app.add_url_rule(
                _rule.rule,
                endpoint=f"vcs_bridge_{_rule.endpoint}",
                view_func=_target_fn,
                methods=_methods
            )
            _existing_rules.add(_rule.rule)
except Exception as _vcs_err:
    print(f"[VCS Admin Bridge Warning] {_vcs_err}")
# --- VCS_ADMIN_BRIDGE_END ---


if __name__ == "__main__":
    if not os.environ.get("VERCEL"):
        threading.Timer(1.2, lambda: webbrowser.open("http://127.0.0.1:5000")).start()
    app.run(debug=False, port=5000)
