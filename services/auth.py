import hashlib
import hmac
import os
import time
from flask import jsonify, request
from services.storage import load_state

SECRET_KEY = os.environ.get("VASISTA_SECRET", "vasista-career-solutions-hmac-2026")
VAULT_USER = os.environ.get("VASISTA_VAULT_USER", "vault")
VAULT_PASS = os.environ.get("VASISTA_VAULT_PASS", "6767")
VAULT_SIGNING_SECRET = os.environ.get("VASISTA_VAULT_SECRET", "vasista_career_vault_hmac_key_local_dev").encode("utf-8")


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


def make_vault_token(username: str) -> str:
    u = str(username or "").strip().lower()
    exp = int(time.time()) + 7200  # 2-hour session expiry
    payload = f"vault:{u}:{exp}"
    sig = hmac.new(VAULT_SIGNING_SECRET, f"{payload}:{VAULT_PASS}".encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{u}:{exp}:{sig}"


def _verify_vault_token(tok: str) -> bool:
    parts = str(tok or "").strip().split(":")
    if len(parts) != 3:
        return False
    u, exp_str, sig = parts
    if u != VAULT_USER:
        return False
    try:
        if int(exp_str) < int(time.time()):
            return False
    except ValueError:
        return False
    expected = hmac.new(VAULT_SIGNING_SECRET, f"vault:{u}:{exp_str}:{VAULT_PASS}".encode("utf-8"), hashlib.sha256).hexdigest()
    return hmac.compare_digest(sig, expected)


def is_vault_authenticated(req) -> bool:
    hdr_tok = str(req.headers.get("X-Vault-Token") or "").strip()
    if hdr_tok and _verify_vault_token(hdr_tok):
        return True
    ck_tok = str(req.cookies.get("vasista_vault_token") or "").strip()
    if ck_tok and _verify_vault_token(ck_tok):
        return True
    hdr_usr = str(req.headers.get("X-Vault-User") or "").strip().lower()
    hdr_pwd = str(req.headers.get("X-Vault-Passcode") or "").strip()
    if hdr_usr == VAULT_USER and hdr_pwd == VAULT_PASS:
        return True
    return False
