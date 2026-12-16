import hashlib
import os
import secrets
import sqlite3
from datetime import datetime
from flask import Flask, jsonify, make_response, request

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "data", "one_to_one_tickets.db")
SALT = "vasista_1to1_session_salt_2026"


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_one_to_one_db():
    with get_db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS visit_tickets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ticket_id TEXT UNIQUE NOT NULL,
                owner_token TEXT NOT NULL,
                contact_hash TEXT NOT NULL,
                access_pin TEXT NOT NULL,
                student_name TEXT NOT NULL,
                percentage REAL NOT NULL,
                contact_masked TEXT NOT NULL,
                branch TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'Pending Counselor Slot',
                admin_reply TEXT DEFAULT '',
                visiting_slot TEXT DEFAULT '',
                reply_seen INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                replied_at TEXT DEFAULT ''
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_owner_token ON visit_tickets(owner_token)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_ticket_id ON visit_tickets(ticket_id)")


def hash_contact(phone: str) -> str:
    digits = "".join(ch for ch in str(phone) if ch.isdigit())[-10:]
    return hashlib.sha256(f"{SALT}:{digits}".encode("utf-8")).hexdigest()


def mask_contact(phone: str) -> str:
    digits = "".join(ch for ch in str(phone) if ch.isdigit())[-10:]
    if len(digits) < 4:
        return "******"
    return f"******{digits[-4:]}"


def get_or_create_owner_token(req) -> str:
    token = (
        req.headers.get("X-User-Session")
        or req.cookies.get("vasista_user_session")
        or ""
    ).strip()
    if len(token) >= 24:
        return token
    return secrets.token_urlsafe(32)


def create_isolated_app():
    """Standalone Flask app demonstrating strict 1-to-1 session scheduling isolation."""
    init_one_to_one_db()
    app = Flask(__name__)

    @app.route("/api/v2/tickets", methods=["POST"])
    def book_office_visit():
        data = request.get_json(silent=True) or {}
        name = (data.get("name") or "").strip()
        contact = "".join(ch for ch in str(data.get("contact") or "") if ch.isdigit())
        branch = (data.get("branch") or "Jayanagar Metro Station (560011)").strip()
        try:
            pct = float(data.get("percentage", 0))
        except (TypeError, ValueError):
            pct = 0.0

        if not name or len(contact) != 10 or not (35.0 <= pct <= 100.0):
            return jsonify({"ok": False, "error": "Invalid name, 10-digit mobile, or percentage (35-100)."}), 400

        owner_token = get_or_create_owner_token(request)
        ticket_id = f"TKT-2026-{secrets.randbelow(9000) + 1000}"
        access_pin = f"{secrets.randbelow(9000) + 1000}"
        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

        with get_db() as conn:
            conn.execute(
                """
                INSERT INTO visit_tickets
                (ticket_id, owner_token, contact_hash, access_pin, student_name, percentage,
                 contact_masked, branch, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending Counselor Slot', ?)
                """,
                (ticket_id, owner_token, hash_contact(contact), access_pin,
                 name, pct, mask_contact(contact), branch, now)
            )

        resp = make_response(jsonify({
            "ok": True,
            "ticket_id": ticket_id,
            "access_pin": access_pin,
            "owner_token": owner_token,
            "branch": branch,
            "message": "Appointment scheduled privately for your browser session."
        }), 201)
        resp.set_cookie("vasista_user_session", owner_token, httponly=True, samesite="Lax", max_age=86400 * 30)
        return resp

    @app.route("/api/v2/my-tickets", methods=["GET"])
    def get_my_tickets():
        owner_token = get_or_create_owner_token(request)
        with get_db() as conn:
            rows = conn.execute(
                """
                SELECT ticket_id, student_name, percentage, contact_masked, branch,
                       status, admin_reply, visiting_slot, reply_seen, created_at, replied_at
                FROM visit_tickets
                WHERE owner_token = ?
                ORDER BY id DESC
                """,
                (owner_token,)
            ).fetchall()

        tickets = [dict(r) for r in rows]
        resp = make_response(jsonify({"ok": True, "count": len(tickets), "tickets": tickets}), 200)
        resp.set_cookie("vasista_user_session", owner_token, httponly=True, samesite="Lax", max_age=86400 * 30)
        return resp

    @app.route("/api/v2/tickets/recover", methods=["POST"])
    def recover_ticket_to_new_device():
        data = request.get_json(silent=True) or {}
        tid = (data.get("ticket_id") or "").strip().upper()
        pin = (data.get("access_pin") or "").strip()
        contact = "".join(ch for ch in str(data.get("contact") or "") if ch.isdigit())

        if not tid or not pin or len(contact) != 10:
            return jsonify({"ok": False, "error": "Ticket ID, 10-digit mobile, and 4-digit PIN are required."}), 400

        new_owner_token = get_or_create_owner_token(request)
        with get_db() as conn:
            row = conn.execute(
                "SELECT id FROM visit_tickets WHERE ticket_id = ? AND access_pin = ? AND contact_hash = ?",
                (tid, pin, hash_contact(contact))
            ).fetchone()
            if not row:
                return jsonify({"ok": False, "error": "Verification failed. Ticket details do not match."}), 403

            conn.execute("UPDATE visit_tickets SET owner_token = ? WHERE id = ?", (new_owner_token, row["id"]))

        resp = make_response(jsonify({"ok": True, "message": f"Ticket {tid} securely linked to this session."}), 200)
        resp.set_cookie("vasista_user_session", new_owner_token, httponly=True, samesite="Lax", max_age=86400 * 30)
        return resp

    @app.route("/api/v2/admin/tickets", methods=["GET"])
    def admin_list_all_tickets():
        if request.headers.get("X-Admin-Key") != "vasista2026":
            return jsonify({"ok": False, "error": "Unauthorized"}), 401
        with get_db() as conn:
            rows = conn.execute("SELECT * FROM visit_tickets ORDER BY id DESC").fetchall()
        return jsonify({"ok": True, "count": len(rows), "tickets": [dict(r) for r in rows]}), 200

    @app.route("/api/v2/admin/tickets/<ticket_id>/reply", methods=["POST"])
    def admin_reply_ticket(ticket_id):
        if request.headers.get("X-Admin-Key") != "vasista2026":
            return jsonify({"ok": False, "error": "Unauthorized"}), 401
        data = request.get_json(silent=True) or {}
        reply_text = (data.get("admin_reply") or "").strip()
        slot_text = (data.get("visiting_slot") or "").strip()
        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        with get_db() as conn:
            cur = conn.execute(
                """
                UPDATE visit_tickets
                SET status = 'Confirmed - Timings Sent',
                    admin_reply = ?,
                    visiting_slot = ?,
                    reply_seen = 0,
                    replied_at = ?
                WHERE ticket_id = ?
                """,
                (reply_text, slot_text, now, ticket_id.upper())
            )
            if cur.rowcount == 0:
                return jsonify({"ok": False, "error": "Ticket not found"}), 404
        return jsonify({"ok": True, "ticket_id": ticket_id.upper()}), 200

    return app


def run_one_to_one_verification():
    if os.path.exists(DB_PATH):
        os.remove(DB_PATH)

    app = create_isolated_app()
    user_a = app.test_client()
    user_b = app.test_client()
    stranger = app.test_client()
    admin = app.test_client()

    # Step 1: User A clicks link and schedules Jayanagar visit
    res_a = user_a.post("/api/v2/tickets", json={
        "name": "Rahul Sharma",
        "percentage": 88.5,
        "contact": "9876543210",
        "branch": "Near Dosa Camp, Jayanagara Metro Station, Bengaluru - 560011"
    }).get_json()

    # Step 2: User B clicks same link in another session and schedules Sanjay Nagar visit
    res_b = user_b.post("/api/v2/tickets", json={
        "name": "Ananya Rao",
        "percentage": 92.0,
        "contact": "9123456789",
        "branch": "80 Feet Road, Sanjay Nagara, Bengaluru - 560094"
    }).get_json()

    # Step 3: Admin replies individually to User A and User B
    admin.post(
        f"/api/v2/admin/tickets/{res_a['ticket_id']}/reply",
        headers={"X-Admin-Key": "vasista2026"},
        json={
            "visiting_slot": "Tomorrow at 11:00 AM — Desk 2 (Jayanagar)",
            "admin_reply": "Hello Rahul, bring your 12th marks card for BMSCE fee concession counseling."
        }
    )
    admin.post(
        f"/api/v2/admin/tickets/{res_b['ticket_id']}/reply",
        headers={"X-Admin-Key": "vasista2026"},
        json={
            "visiting_slot": "Friday at 3:30 PM — Cabin 1 (Sanjay Nagar)",
            "admin_reply": "Hello Ananya, Senior Medical Counselor will meet you at our Sanjay Nagar office."
        }
    )

    # Step 4: Verify strict 1-to-1 visibility
    view_a = user_a.get("/api/v2/my-tickets").get_json()
    view_b = user_b.get("/api/v2/my-tickets").get_json()
    view_stranger = stranger.get("/api/v2/my-tickets").get_json()
    view_admin = admin.get("/api/v2/admin/tickets", headers={"X-Admin-Key": "vasista2026"}).get_json()

    assert view_a["count"] == 1 and view_a["tickets"][0]["student_name"] == "Rahul Sharma"
    assert "Ananya" not in str(view_a)
    assert view_b["count"] == 1 and view_b["tickets"][0]["student_name"] == "Ananya Rao"
    assert "Rahul" not in str(view_b)
    assert view_stranger["count"] == 0
    assert view_admin["count"] == 2

    print("\n--- ONE-TO-ONE SESSION SCHEDULING VERIFICATION PASSED ---")
    print(f"[USER A SESSION] Sees ONLY {view_a['count']} ticket -> {view_a['tickets'][0]['ticket_id']} | {view_a['tickets'][0]['student_name']} | Reply: {view_a['tickets'][0]['visiting_slot']}")
    print(f"[USER B SESSION] Sees ONLY {view_b['count']} ticket -> {view_b['tickets'][0]['ticket_id']} | {view_b['tickets'][0]['student_name']} | Reply: {view_b['tickets'][0]['visiting_slot']}")
    print(f"[NEW VISITOR]    Sees {view_stranger['count']} tickets (Zero cross-user leakage)")
    print(f"[ADMIN PORTAL]   Sees all {view_admin['count']} tickets for counselor assignment")
    print(f"[SQLITE DB]      Initialized cleanly at: {DB_PATH}")


if __name__ == "__main__":
    run_one_to_one_verification()