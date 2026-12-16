import hmac
import re
import secrets
from urllib.parse import quote
from flask import Blueprint, jsonify, render_template, request
from services.storage import append_log, load_state, mask_phone, now_str, safe_public_settings, save_state

public_bp = Blueprint("public", __name__)


def _extract_budget_inr(text: str):
    m = re.search(r"(?:under|below|within|max|budget|upto|up to)?\s*(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(lakhs?|lacs?|l\b|k\b|crores?|cr\b)?", text, re.I)
    if not m:
        return None
    val = float(m.group(1))
    unit = (m.group(2) or "").lower()
    if unit.startswith("l") or (not unit and 1 <= val <= 90):
        return int(val * 100000)
    if unit == "k":
        return int(val * 1000)
    if unit.startswith("c"):
        return int(val * 10000000)
    return int(val)


@public_bp.route("/")
def index():
    state = load_state()
    public_colleges = [c for c in state.get("colleges", []) if c.get("visible", True)]
    return render_template(
        "index.html",
        settings=safe_public_settings(state["settings"]),
        colleges=public_colleges,
    )


@public_bp.route("/api/public/state", methods=["GET"])
def api_public_state():
    state = load_state()
    public_colleges = [c for c in state.get("colleges", []) if c.get("visible", True)]
    return jsonify({
        "settings": safe_public_settings(state["settings"]),
        "colleges": public_colleges,
    })


@public_bp.route("/api/tickets", methods=["POST"])
def create_ticket():
    data = request.get_json(silent=True) or {}
    name = str(data.get("name", "")).strip()[:80]
    pct_raw = str(data.get("percentage", "")).replace("%", "").strip()
    phone_digits = re.sub(r"\D", "", str(data.get("phone", "")))
    if phone_digits.startswith("91") and len(phone_digits) == 12:
        phone_digits = phone_digits[2:]

    branch = str(data.get("branch", "Jayanagar Metro Station (Near Dosa Camp) — 560011")).strip()[:120]
    interest = str(data.get("interest", "General Admissions")).strip()[:120]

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

    owner_token = (
        request.headers.get("X-User-Session")
        or request.cookies.get("vasista_user_session")
        or ""
    ).strip()
    if len(owner_token) < 24:
        owner_token = secrets.token_urlsafe(24)
    access_pin = f"{secrets.randbelow(9000) + 1000}"

    ticket = {
        "id": tkt_id,
        "name": name,
        "percentage": formatted_pct,
        "phone": formatted_phone,
        "branch": branch,
        "interest": interest,
        "status": "Open",
        "assigned_to": "Unassigned",
        "owner_token": owner_token,
        "access_pin": access_pin,
        "created_at": ts,
        "updated_at": ts,
        "admin_reply": "",
        "visit_timing": "",
        "replied_at": "",
        "replied_by": "",
    }
    state.setdefault("tickets", []).insert(0, ticket)
    append_log(state, "student", "TICKET_CREATED", f"{tkt_id} by {name} ({formatted_pct}) -> {branch}", "Student")
    save_state(state)
    public_ticket = {k: v for k, v in ticket.items() if k != "owner_token"}
    resp = jsonify({"ticket": public_ticket, "owner_token": owner_token, "access_pin": access_pin})
    resp.set_cookie("vasista_user_session", owner_token, httponly=True, samesite="Lax", path="/")
    return resp


@public_bp.route("/api/tickets/lookup", methods=["POST"])
def lookup_tickets():
    data = request.get_json(silent=True) or {}
    owner_token = (
        request.headers.get("X-User-Session")
        or request.cookies.get("vasista_user_session")
        or str(data.get("owner_token") or "")
    ).strip()
    req_tid = str(data.get("ticket_id") or data.get("query") or "").strip().upper()
    req_pin = str(data.get("access_pin") or data.get("pin") or "").strip()

    state = load_state()
    matched = []
    for t in state.get("tickets", []):
        t_owner = str(t.get("owner_token") or "").strip()
        t_pin = str(t.get("access_pin") or "").strip()
        tid_up = str(t.get("id", "")).upper()

        by_owner = bool(owner_token and t_owner and hmac.compare_digest(owner_token, t_owner))
        by_pin = bool(req_tid and req_pin and req_tid == tid_up and t_pin and hmac.compare_digest(req_pin, t_pin))
        if by_owner or by_pin:
            safe_t = {k: v for k, v in t.items() if k not in {"owner_token", "access_pin"}}
            safe_t["phone"] = mask_phone(t.get("phone", ""))
            matched.append(safe_t)

    return jsonify({"tickets": matched})


@public_bp.route("/api/chat", methods=["POST"])
def api_chat():
    payload = request.get_json(silent=True) or {}
    raw_msg = (payload.get("message") or "").strip()
    msg = raw_msg.lower()

    state = load_state()
    visible_colleges = [c for c in state.get("colleges", []) if c.get("visible", True)]
    wa_digits = re.sub(r"\D", "", state["settings"].get("whatsapp_number", "918431825871")) or "918431825871"
    wa_link = f"https://wa.me/{wa_digits}?text={quote('Hello Vasista Career Solutions, I need guidance regarding: ' + (raw_msg or 'Admissions & Fees'))}"

    first_col_name = visible_colleges[0]["name"] if visible_colleges else "our partner colleges"

    if not raw_msg:
        return jsonify({
            "reply": f"Welcome to <strong>Vasista Career Solutions</strong>. Ask about {first_col_name} fees, budget options, or book an office visit.",
            "actions": [
                {"type": "menu", "view": "All", "label": "Browse Colleges"},
                {"type": "ticket_modal", "label": "Book Office Visit"},
                {"type": "office_view", "label": "Bangalore Offices"},
            ],
            "suggestions": ["Show college fees", "Engineering fees under 10 lakh", "Office address & timings"],
        })

    if re.search(r"\b(tkt-\d{4}-\d+)\b", msg) or any(k in msg for k in ["my ticket", "ticket status", "reply status", "visit status", "appointment status"]):
        return jsonify({
            "reply": "To protect student privacy, open the <strong>Office Visit & Tickets</strong> panel and enter your Ticket ID and 4-digit PIN (or use your active browser session).",
            "actions": [
                {"type": "ticket_modal", "label": "Open Office-Visit Form"},
                {"type": "my_tickets", "label": "Open Ticket Module"},
            ],
            "suggestions": ["Book Jayanagar office visit", "Book Sanjay Nagar office visit", "Connect on WhatsApp"],
        })

    if any(k in msg for k in ["address", "location", "office", "branch", "jayanagar", "jayanagara", "dosa camp", "sanjay", "contact", "phone", "whatsapp", "timing", "visit"]):
        return jsonify({
            "reply": (
                "<strong>Vasista Career Solutions — Bengaluru Offices:</strong><br>"
                f"1. <strong>Jayanagar:</strong> {state['settings']['office_jayanagar']}<br>"
                f"2. <strong>Sanjay Nagar:</strong> {state['settings']['office_sanjaynagar']}<br>"
                f"<strong>WhatsApp Desk:</strong> {state['settings']['whatsapp_number']}"
            ),
            "actions": [
                {"type": "ticket_modal", "label": "Book Office Visit"},
                {"type": "whatsapp", "url": wa_link, "label": "WhatsApp Desk"},
            ],
            "suggestions": ["Book office visit now", "Show college fees"],
        })

    budget_inr = _extract_budget_inr(msg)
    matches = []
    for col in visible_colleges:
        for crs in col.get("courses", []):
            if crs.get("hidden"):
                continue
            cname = str(crs.get("name") or crs.get("course_name") or "")
            our_pkg = int(crs.get("our_total_package") or crs.get("offer_fee") or 0)
            if budget_inr and our_pkg > budget_inr:
                continue
            if any(tok in (col.get("name", "") + " " + cname).lower() for tok in msg.split() if len(tok) > 2) or budget_inr:
                matches.append((col.get("short_name") or col.get("name"), cname, our_pkg))

    if matches:
        lines = [f"• <strong>{col_n}</strong> — {crs_n}: ₹{pkg:,} total package" for col_n, crs_n, pkg in matches[:5]]
        return jsonify({
            "reply": "Here are matching options:<br>" + "<br>".join(lines),
            "actions": [
                {"type": "ticket_modal", "label": "Book Office Visit"},
                {"type": "whatsapp", "url": wa_link, "label": "Ask on WhatsApp"},
            ],
            "suggestions": ["Book Jayanagar office visit", "Office address & timings"],
        })

    return jsonify({
        "reply": f"We currently list <strong>{len(visible_colleges)}</strong> partner institution(s). Ask about a specific branch, budget (e.g. 'under 10 lakh'), or book a free counseling visit.",
        "actions": [
            {"type": "ticket_modal", "label": "Book Office Visit"},
            {"type": "whatsapp", "url": wa_link, "label": "WhatsApp Desk"},
        ],
        "suggestions": ["Show college fees", "Engineering fees under 10 lakh", "Office address & timings"],
    })
