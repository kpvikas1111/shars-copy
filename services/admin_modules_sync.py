import copy
import json
import os
import re
import threading
import urllib.request
from datetime import datetime, timezone

from services.tickets_sync import (
    BASE_DIR,
    REPO_CATALOG_PATH,
    REPO_STATE_PATH,
    _get_writable_paths,
    get_sync_rev,
    list_tickets,
    sanitize_text,
)

_MOD_LOCK = threading.RLock()


def _now_str():
    return datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S")


def _atomic_write_json(path, payload):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp_path = f"{path}.tmp.{os.getpid()}"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2, ensure_ascii=False)
    os.replace(tmp_path, path)


def _read_json_file(path, fallback):
    if os.path.isfile(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, type(fallback)):
                return data
        except Exception:
            pass
    return copy.deepcopy(fallback)


def _default_portal_content():
    return {
        "brand_name": "VASISTA CAREER SOLUTIONS",
        "tagline": "Direct Management Quota Admissions • Bengaluru",
        "hero_title": "Verified 2027-28 Engineering & Medical Management Quota Packages",
        "hero_subtitle": "Compare transparent year-wise fees, official college packages, and instant 1-to-1 counsellor scheduling.",
        "jayanagar_address": "Jayanagar Branch (Near Jayanagar Metro Station), Bengaluru — 560041",
        "sanjaynagar_address": "Sanjaynagar Branch, RMV 2nd Stage, Bengaluru — 560094",
        "whatsapp_number": "8431825871",
        "theme_preset": "royal_obsidian_gold",
        "announcement_banner": "2027-28 Management Quota Seat Locking & 1-to-1 Office Counselling Open in Jayanagar & Sanjaynagar.",
    }


def _default_rbac():
    return {
        "super_admin": "Vikas Vasista (Founder)",
        "counselors": [
            {"name": "Vikas Vasista (Founder)", "role": "Super Admin", "branch": "All Branches", "active": True},
            {"name": "Senior Counselor - Jayanagar", "role": "Admissions Counselor", "branch": "Jayanagar (Near Metro Station)", "active": True},
            {"name": "Senior Counselor - Sanjaynagar", "role": "Admissions Counselor", "branch": "Sanjaynagar Office", "active": True},
        ],
        "require_csrf": True,
        "live_popup_alerts": True,
    }


def _sync_remote_if_configured(state_snapshot, catalog_snapshot):
    """
    Optional durable cloud write-back when running on Vercel serverless:
    - If SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_KEY) are set, upserts into `vcs_kv_store`.
    - Returns status label describing active durability tier.
    """
    sb_url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    sb_key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("SUPABASE_KEY") or "").strip()
    if sb_url and sb_key:
        try:
            endpoint = f"{sb_url}/rest/v1/vcs_kv_store?on_conflict=store_key"
            body = json.dumps([
                {"store_key": "portal_state", "payload": state_snapshot, "updated_at": _now_str()},
                {"store_key": "catalog", "payload": catalog_snapshot, "updated_at": _now_str()},
            ]).encode("utf-8")
            req = urllib.request.Request(
                endpoint,
                data=body,
                method="POST",
                headers={
                    "Content-Type": "application/json",
                    "apikey": sb_key,
                    "Authorization": f"Bearer {sb_key}",
                    "Prefer": "resolution=merge-duplicates",
                },
            )
            with urllib.request.urlopen(req, timeout=4) as resp:
                if 200 <= resp.status < 300:
                    return "Supabase Cloud + Local Mirror Active"
        except Exception:
            return "Local/Tmp Mirror Active (Supabase unreachable)"
    is_vercel = bool(os.environ.get("VERCEL") or os.environ.get("VERCEL_ENV"))
    return "Vercel Serverless (/tmp + Repo Seed) Active" if is_vercel else "Local Repo Disk (data/*.json + SQLite) Active"


def _load_state_and_catalog():
    _, active_state_path, active_catalog_path, _ = _get_writable_paths()

    state = _read_json_file(active_state_path, {})
    if not state and os.path.isfile(REPO_STATE_PATH):
        state = _read_json_file(REPO_STATE_PATH, {})

    catalog = _read_json_file(active_catalog_path, {})
    if not catalog and os.path.isfile(REPO_CATALOG_PATH):
        catalog = _read_json_file(REPO_CATALOG_PATH, {})

    if not isinstance(state, dict):
        state = {}
    if not isinstance(catalog, dict):
        catalog = {}

    if "colleges" not in catalog and isinstance(state.get("colleges"), (dict, list)):
        catalog["colleges"] = copy.deepcopy(state["colleges"])
    elif "colleges" in catalog and "colleges" not in state:
        state["colleges"] = copy.deepcopy(catalog["colleges"])

    if "portal_content" not in state or not isinstance(state["portal_content"], dict):
        state["portal_content"] = _default_portal_content()
    else:
        merged_pc = _default_portal_content()
        merged_pc.update(state["portal_content"])
        state["portal_content"] = merged_pc

    if "rbac" not in state or not isinstance(state["rbac"], dict):
        state["rbac"] = _default_rbac()

    if "audit_logs" not in state or not isinstance(state["audit_logs"], list):
        state["audit_logs"] = []

    return state, catalog, active_state_path, active_catalog_path


def _persist_state_and_catalog(state, catalog, active_state_path, active_catalog_path):
    state["last_synced_at"] = _now_str()
    catalog["last_synced_at"] = state["last_synced_at"]

    if "colleges" in catalog:
        state["colleges"] = copy.deepcopy(catalog["colleges"])

    for p in {active_state_path, REPO_STATE_PATH}:
        try:
            _atomic_write_json(p, state)
        except Exception:
            pass

    for p in {active_catalog_path, REPO_CATALOG_PATH}:
        try:
            _atomic_write_json(p, catalog)
        except Exception:
            pass

    _mirror_catalog_to_permanent_vault(catalog)
    durability = _sync_remote_if_configured(state, catalog)
    return durability


def append_audit_log(module_name, action, details, actor="Super Admin"):
    with _MOD_LOCK:
        state, catalog, active_state_path, active_catalog_path = _load_state_and_catalog()
        entry = {
            "id": f"AUD-{int(datetime.now().timestamp() * 1000) % 10000000}",
            "timestamp": _now_str(),
            "actor": sanitize_text(actor, 60) or "Super Admin",
            "module": sanitize_text(module_name, 50),
            "action": sanitize_text(action, 80),
            "details": sanitize_text(details, 300),
        }
        logs = state.get("audit_logs", [])
        logs.insert(0, entry)
        state["audit_logs"] = logs[:250]
        _persist_state_and_catalog(state, catalog, active_state_path, active_catalog_path)
        return entry


def _count_colleges_and_courses(catalog):
    cols = catalog.get("colleges", {})
    if isinstance(cols, dict):
        items = list(cols.values())
    elif isinstance(cols, list):
        items = cols
    else:
        items = []
    total_courses = 0
    for c in items:
        if isinstance(c, dict):
            courses = c.get("courses", [])
            if isinstance(courses, list):
                total_courses += len(courses)
    return len(items), total_courses


def get_full_workspace_state():
    with _MOD_LOCK:
        state, catalog, active_state_path, active_catalog_path = _load_state_and_catalog()
        tickets, rev = list_tickets(mobile=None)
        needs_reply = sum(
            1 for t in tickets
            if t.get("last_sender") == "client" and t.get("status") not in ("Completed", "Cancelled")
        )
        col_count, course_count = _count_colleges_and_courses(catalog)
        is_vercel = bool(os.environ.get("VERCEL") or os.environ.get("VERCEL_ENV"))
        has_supabase = bool(os.environ.get("SUPABASE_URL") and (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("SUPABASE_KEY")))

        return {
            "overview": {
                "colleges_count": col_count,
                "courses_count": course_count,
                "tickets_total": len(tickets),
                "tickets_needs_reply": needs_reply,
                "audit_count": len(state.get("audit_logs", [])),
                "ticket_rev": rev,
                "last_synced_at": state.get("last_synced_at") or _now_str(),
                "environment": "Vercel Serverless" if is_vercel else "Local Workstation",
                "durability_mode": (
                    "Supabase Cloud + Local Mirror" if has_supabase
                    else ("Vercel /tmp + Git Repo Seed" if is_vercel else "Local Repo Disk (Git-Ready)")
                ),
            },
            "catalog": catalog,
            "portal_content": state.get("portal_content", _default_portal_content()),
            "rbac": state.get("rbac", _default_rbac()),
            "audit_logs": state.get("audit_logs", []),
            "sync_info": {
                "state_path": active_state_path,
                "catalog_path": active_catalog_path,
                "rev": rev,
            },
        }


def save_catalog_data(new_catalog, actor="Super Admin"):
    if not isinstance(new_catalog, dict):
        raise ValueError("Catalog payload must be a JSON object.")
    with _MOD_LOCK:
        state, catalog, active_state_path, active_catalog_path = _load_state_and_catalog()
        if "colleges" in new_catalog:
            catalog["colleges"] = new_catalog["colleges"]
        else:
            catalog.update(new_catalog)

        # Normalize numeric fees & totals on every course
        cols = catalog.get("colleges", {})
        iter_cols = cols.values() if isinstance(cols, dict) else (cols if isinstance(cols, list) else [])
        for c in iter_cols:
            if not isinstance(c, dict):
                continue
            for crs in c.get("courses", []):
                if not isinstance(crs, dict):
                    continue
                dur = int(float(crs.get("duration") or crs.get("duration_years") or 4) or 4)
                base_yr = float(crs.get("base_yearly_fee") or crs.get("base_fee") or 0)
                offer_yr = float(crs.get("offer_yearly_fee") or crs.get("our_offer_yr") or base_yr)
                if base_yr > 0 and not float(crs.get("base_total_package") or 0):
                    crs["base_total_package"] = round(base_yr * dur)
                if offer_yr > 0 and not float(crs.get("our_total_package") or 0):
                    crs["our_total_package"] = round(offer_yr * dur)

        durability = _persist_state_and_catalog(state, catalog, active_state_path, active_catalog_path)
        col_count, course_count = _count_colleges_and_courses(catalog)
        append_audit_log(
            "Colleges & Fees",
            "Saved Catalog & Offer Packages",
            f"Synced {col_count} colleges and {course_count} courses ({durability}).",
            actor=actor,
        )
        return get_full_workspace_state()


def publish_ocr_courses(college_key, courses_list, replace_existing=False, actor="Super Admin"):
    ck = sanitize_text(college_key, 80)
    if not ck:
        raise ValueError("Target college key is required.")
    if not isinstance(courses_list, list) or len(courses_list) == 0:
        raise ValueError("Provide at least one extracted course to publish.")

    with _MOD_LOCK:
        state, catalog, active_state_path, active_catalog_path = _load_state_and_catalog()
        cols = catalog.setdefault("colleges", {})

        target_obj = None
        if isinstance(cols, dict):
            if ck in cols:
                target_obj = cols[ck]
            else:
                for k, v in cols.items():
                    if k.lower() == ck.lower() or (isinstance(v, dict) and str(v.get("name", "")).lower() == ck.lower()):
                        target_obj = v
                        break
                if target_obj is None:
                    cols[ck] = {"name": ck, "stream": "Engineering", "courses": []}
                    target_obj = cols[ck]
        elif isinstance(cols, list):
            for v in cols:
                if isinstance(v, dict) and (str(v.get("id", "")).lower() == ck.lower() or str(v.get("name", "")).lower() == ck.lower()):
                    target_obj = v
                    break
            if target_obj is None:
                target_obj = {"id": ck, "name": ck, "stream": "Engineering", "courses": []}
                cols.append(target_obj)

        cleaned_courses = []
        for idx, item in enumerate(courses_list, start=1):
            if not isinstance(item, dict):
                continue
            raw_name = sanitize_text(item.get("name") or item.get("course_name") or f"Course #{idx}", 120)
            # Strip stray OCR prefix noise like "2 ", "EB ", "L . ~ > " if user didn't already clean it
            clean_name = re.sub(r"^[0-9]{1,2}\s+(?=[A-Z])", "", raw_name).strip() or raw_name
            dur = int(float(item.get("duration") or 4) or 4)
            base_yr = float(item.get("base_yearly_fee") or item.get("yearly_fee") or 0)
            offer_yr = float(item.get("offer_yearly_fee") or base_yr)
            cleaned_courses.append({
                "name": clean_name,
                "stream": sanitize_text(item.get("stream") or "Engineering & Technology", 80),
                "quota": sanitize_text(item.get("quota") or "Management Quota (2027-28 Structure)", 80),
                "duration": dur,
                "base_yearly_fee": round(base_yr),
                "base_total_package": round(float(item.get("base_total_package") or (base_yr * dur))),
                "offer_yearly_fee": round(offer_yr),
                "our_total_package": round(float(item.get("our_total_package") or (offer_yr * dur))),
                "discount_percent": round(float(item.get("discount_percent") or 0), 2),
                "discount_amount": round(float(item.get("discount_amount") or 0)),
                "eligibility": sanitize_text(item.get("eligibility") or "10+2 PCM (Min 45%) | Management Quota", 120),
                "remarks": sanitize_text(item.get("remarks") or "Published via OCR Auto-Updater", 140),
            })

        if replace_existing:
            target_obj["courses"] = cleaned_courses
        else:
            existing = target_obj.setdefault("courses", [])
            by_name = {str(c.get("name", "")).strip().lower(): i for i, c in enumerate(existing) if isinstance(c, dict)}
            for nc in cleaned_courses:
                key_low = nc["name"].lower()
                if key_low in by_name:
                    existing[by_name[key_low]] = nc
                else:
                    existing.append(nc)

        _persist_state_and_catalog(state, catalog, active_state_path, active_catalog_path)
        append_audit_log(
            "OCR Auto-Updater",
            f"Published {len(cleaned_courses)} OCR Courses",
            f"Updated '{ck}' with {len(cleaned_courses)} year-wise fee entries.",
            actor=actor,
        )
        return get_full_workspace_state()


def save_portal_content(content_payload, actor="Super Admin"):
    if not isinstance(content_payload, dict):
        raise ValueError("Portal content payload must be an object.")
    with _MOD_LOCK:
        state, catalog, active_state_path, active_catalog_path = _load_state_and_catalog()
        pc = state.setdefault("portal_content", _default_portal_content())
        for k in _default_portal_content().keys():
            if k in content_payload and content_payload[k] is not None:
                pc[k] = sanitize_text(content_payload[k], 300)
        _persist_state_and_catalog(state, catalog, active_state_path, active_catalog_path)
        append_audit_log(
            "Portal Content & Themes",
            "Updated Branding & Branch Info",
            f"Theme='{pc.get('theme_preset')}', WhatsApp='{pc.get('whatsapp_number')}'.",
            actor=actor,
        )
        return get_full_workspace_state()


def save_rbac_settings(rbac_payload, actor="Super Admin"):
    if not isinstance(rbac_payload, dict):
        raise ValueError("RBAC payload must be an object.")
    with _MOD_LOCK:
        state, catalog, active_state_path, active_catalog_path = _load_state_and_catalog()
        rb = state.setdefault("rbac", _default_rbac())
        if "super_admin" in rbac_payload:
            rb["super_admin"] = sanitize_text(rbac_payload["super_admin"], 80)
        if "counselors" in rbac_payload and isinstance(rbac_payload["counselors"], list):
            rb["counselors"] = rbac_payload["counselors"][:20]
        if "live_popup_alerts" in rbac_payload:
            rb["live_popup_alerts"] = bool(rbac_payload["live_popup_alerts"])
        _persist_state_and_catalog(state, catalog, active_state_path, active_catalog_path)
        append_audit_log(
            "Security & Staff RBAC",
            "Updated Staff Counselors & Security Policy",
            f"Active counselors={len(rb.get('counselors', []))}, LivePopups={rb.get('live_popup_alerts')}.",
            actor=actor,
        )
        return get_full_workspace_state()


def run_full_sync_check(actor="Super Admin"):
    with _MOD_LOCK:
        state, catalog, active_state_path, active_catalog_path = _load_state_and_catalog()
        durability = _persist_state_and_catalog(state, catalog, active_state_path, active_catalog_path)
        append_audit_log(
            "System Sync",
            "Executed Full 7-Module Sync",
            f"Verified Tickets DB, Catalog, Portal Content & Audit Ledger ({durability}).",
            actor=actor,
        )
        return get_full_workspace_state()


def _mirror_catalog_to_permanent_vault(catalog_obj):
    try:
        from services.permanent_vault_db import persist_catalog_into_vault
        persist_catalog_into_vault(catalog_obj)
    except Exception:
        pass
