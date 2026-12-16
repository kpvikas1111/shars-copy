import csv
import io
import json
import re
from flask import Blueprint, Response, jsonify, render_template, request
import openpyxl
from openpyxl.styles import Font, PatternFill
from services.auth import VAULT_PASS, VAULT_USER, is_vault_authenticated, make_vault_token
from services.storage import (
    list_snapshots,
    load_vault_colleges,
    normalize_college,
    normalize_course,
    restore_snapshot,
    save_vault_colleges,
    to_bool,
    visible_projection,
)

vault_bp = Blueprint("vault", __name__)


def _require_vault_auth():
    if not is_vault_authenticated(request):
        return jsonify({"ok": False, "auth_required": True, "error": "Vault locked. Please sign in."}), 401
    return None


@vault_bp.route("/vault-manager", methods=["GET"])
@vault_bp.route("/vault", methods=["GET"])
def page_vault_manager():
    return render_template("vault_manager.html")


@vault_bp.route("/api/vault/auth-status", methods=["GET"])
def api_vault_auth_status():
    authed = is_vault_authenticated(request)
    return jsonify({"ok": True, "authenticated": authed, "username": VAULT_USER if authed else ""})


@vault_bp.route("/api/vault/login", methods=["POST"])
def api_vault_login():
    body = request.get_json(force=True, silent=True) or {}
    if not isinstance(body, dict):
        body = {}
    usr = str(body.get("username") or request.headers.get("X-Vault-User") or "").strip().lower()
    pwd = str(body.get("password") or body.get("passcode") or request.headers.get("X-Vault-Passcode") or "").strip()
    if usr != VAULT_USER or pwd != VAULT_PASS:
        return jsonify({"ok": False, "error": "Invalid vault credentials."}), 401
    tok = make_vault_token(VAULT_USER)
    resp = jsonify({"ok": True, "authenticated": True, "username": VAULT_USER, "token": tok, "message": "Vault unlocked."})
    resp.set_cookie("vasista_vault_token", tok, httponly=True, samesite="Lax", path="/")
    return resp


@vault_bp.route("/api/vault/logout", methods=["POST"])
def api_vault_logout():
    resp = jsonify({"ok": True, "authenticated": False, "message": "Vault locked."})
    resp.delete_cookie("vasista_vault_token", path="/")
    return resp


@vault_bp.route("/api/vault/live-state", methods=["GET"])
def api_vault_live_state():
    cols = load_vault_colleges()
    return jsonify({"ok": True, "colleges": visible_projection(cols)})


@vault_bp.route("/api/vault/data", methods=["GET"])
def api_vault_data():
    err = _require_vault_auth()
    if err:
        return err
    cols = load_vault_colleges()
    return jsonify({
        "ok": True,
        "colleges": cols,
        "snapshots": list_snapshots(),
    })


@vault_bp.route("/api/vault/save-college", methods=["POST"])
def api_vault_save_college():
    err = _require_vault_auth()
    if err:
        return err
    body = request.get_json(silent=True) or {}
    col_data = body.get("college") or body
    norm_col = normalize_college(col_data)
    cols = load_vault_colleges()
    idx = next((i for i, c in enumerate(cols) if c.get("id") == norm_col["id"]), None)
    if idx is not None:
        cols[idx] = norm_col
    else:
        cols.append(norm_col)
    res = save_vault_colleges(cols, reason=f"Saved {norm_col['name']}")
    return jsonify({"ok": True, "college": norm_col, "colleges": res["colleges"]})


@vault_bp.route("/api/vault/toggle-hide", methods=["POST"])
def api_vault_toggle_hide():
    err = _require_vault_auth()
    if err:
        return err
    body = request.get_json(silent=True) or {}
    cid = str(body.get("id") or body.get("college_id") or "").strip()
    cols = load_vault_colleges()
    target = next((c for c in cols if c.get("id") == cid), None)
    if not target:
        return jsonify({"ok": False, "error": "College not found."}), 404
    target["visible"] = not to_bool(target.get("visible"), default=True)
    res = save_vault_colleges(cols, reason=f"Toggled visibility for {target['name']}")
    return jsonify({"ok": True, "college": target, "colleges": res["colleges"]})


@vault_bp.route("/api/vault/delete-college", methods=["POST"])
def api_vault_delete_college():
    err = _require_vault_auth()
    if err:
        return err
    body = request.get_json(silent=True) or {}
    cid = str(body.get("id") or body.get("college_id") or "").strip()
    cols = load_vault_colleges()
    filtered = [c for c in cols if c.get("id") != cid]
    if len(filtered) == len(cols):
        return jsonify({"ok": False, "error": "College not found."}), 404
    res = save_vault_colleges(filtered, reason=f"Deleted college {cid}")
    return jsonify({"ok": True, "colleges": res["colleges"]})


@vault_bp.route("/api/vault/push-to-site", methods=["POST"])
def api_vault_push_to_site():
    err = _require_vault_auth()
    if err:
        return err
    cols = load_vault_colleges()
    res = save_vault_colleges(cols, reason="Manual Force-Sync to Main Website")
    return jsonify({"ok": True, "colleges": res["colleges"], "message": "Synced visible colleges to main site."})


@vault_bp.route("/api/vault/restore-snapshot", methods=["POST"])
def api_vault_restore_snapshot():
    err = _require_vault_auth()
    if err:
        return err
    body = request.get_json(silent=True) or {}
    fname = body.get("file") or body.get("filename") or ""
    res = restore_snapshot(fname)
    if not res:
        return jsonify({"ok": False, "error": "Snapshot not found."}), 404
    return jsonify({"ok": True, "colleges": res["colleges"]})


@vault_bp.route("/api/vault/export", methods=["GET"])
def api_vault_export():
    err = _require_vault_auth()
    if err:
        return err
    fmt = (request.args.get("format") or "json").lower()
    cols = load_vault_colleges()
    if fmt == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["college_id", "college_name", "stream", "location", "visible", "course_name", "year_wise_fee", "our_year_wise_fee", "total_package", "our_total_package"])
        for col in cols:
            for crs in col.get("courses", []):
                writer.writerow([col["id"], col["name"], col["stream"], col["location"], col["visible"], crs["name"], crs["year_wise_fee"], crs["our_year_wise_fee"], crs["total_package"], crs["our_total_package"]])
        return Response(buf.getvalue(), mimetype="text/csv", headers={"Content-Disposition": "attachment; filename=vasista_vault.csv"})
    return Response(json.dumps({"colleges": cols}, indent=2, ensure_ascii=False), mimetype="application/json", headers={"Content-Disposition": "attachment; filename=vasista_vault.json"})


@vault_bp.route("/api/vault/import", methods=["POST"])
def api_vault_import():
    err = _require_vault_auth()
    if err:
        return err
    body = request.get_json(silent=True) or {}
    incoming = body.get("colleges", [])
    mode = body.get("mode", "merge")
    if not isinstance(incoming, list):
        return jsonify({"ok": False, "error": "Invalid colleges payload."}), 400
    norm_in = [normalize_college(c, i) for i, c in enumerate(incoming)]
    if mode == "replace":
        final_cols = norm_in
    else:
        existing = {c["id"]: c for c in load_vault_colleges()}
        for c in norm_in:
            existing[c["id"]] = c
        final_cols = list(existing.values())
    res = save_vault_colleges(final_cols, reason=f"Imported ({mode})")
    return jsonify({"ok": True, "colleges": res["colleges"]})


EXCEL_HEADERS = [
    "college_name",
    "short_name",
    "stream",
    "location",
    "visible",
    "course_name",
    "duration_years",
    "college_annual_fee",
    "our_annual_fee",
    "college_total_package",
    "our_total_package",
]


@vault_bp.route("/api/vault/sample-excel", methods=["GET"])
def api_vault_sample_excel():
    err = _require_vault_auth()
    if err:
        return err
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Colleges & Fees"

    header_fill = PatternFill(start_color="1E3A5F", end_color="1E3A5F", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")

    ws.append(EXCEL_HEADERS)
    for col_idx in range(1, len(EXCEL_HEADERS) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font

    sample_rows = [
        ["B.M.S. College of Engineering (BMSCE)", "BMSCE", "Engineering", "Basavanagudi, Bengaluru", "TRUE", "Computer Science & Engineering", 4, 245000, 225000, 1180000, 980000],
        ["B.M.S. College of Engineering (BMSCE)", "BMSCE", "Engineering", "Basavanagudi, Bengaluru", "TRUE", "Electronics & Communication Engineering", 4, 185000, 175000, 890000, 740000],
        ["R.V. College of Engineering (RVCE)", "RVCE", "Engineering", "Mysore Road, Bengaluru", "TRUE", "Computer Science & Engineering", 4, 275000, 250000, 1350000, 1100000],
    ]
    for row in sample_rows:
        ws.append(row)

    for col in ws.columns:
        max_len = max(len(str(c.value or "")) for c in col)
        ws.column_dimensions[col[0].column_letter].width = min(max_len + 4, 42)

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return Response(
        buf.getvalue(),
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=vasista_colleges_sample.xlsx"},
    )


def _slugify_id(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", str(name or "").lower()).strip("-")
    return f"col-{slug[:28]}" if slug else "col-imported"


@vault_bp.route("/api/vault/import-excel", methods=["POST"])
def api_vault_import_excel():
    err = _require_vault_auth()
    if err:
        return err

    up = request.files.get("file")
    if not up or not up.filename:
        return jsonify({"ok": False, "error": "Please select an .xlsx or .csv file."}), 400

    mode = (request.form.get("mode") or "merge").strip().lower()
    fname = up.filename.lower()

    rows_dicts = []
    try:
        if fname.endswith((".xlsx", ".xlsm")):
            wb = openpyxl.load_workbook(io.BytesIO(up.read()), data_only=True)
            ws = wb.active
            raw_rows = list(ws.iter_rows(values_only=True))
            if len(raw_rows) < 2:
                return jsonify({"ok": False, "error": "Excel sheet has no data rows."}), 400
            headers = [str(h or "").strip().lower().replace(" ", "_") for h in raw_rows[0]]
            for r in raw_rows[1:]:
                if not any(v is not None and str(v).strip() for v in r):
                    continue
                rows_dicts.append({headers[i]: r[i] for i in range(min(len(headers), len(r)))})
        elif fname.endswith(".csv"):
            text = up.read().decode("utf-8-sig")
            reader = csv.DictReader(io.StringIO(text))
            for r in reader:
                rows_dicts.append({str(k or "").strip().lower().replace(" ", "_"): v for k, v in r.items()})
        else:
            return jsonify({"ok": False, "error": "Unsupported file type. Upload .xlsx or .csv."}), 400
    except Exception as exc:
        return jsonify({"ok": False, "error": f"Could not parse file: {exc}"}), 400

    if not rows_dicts:
        return jsonify({"ok": False, "error": "No valid rows found in file."}), 400

    grouped = {}
    for idx, r in enumerate(rows_dicts):
        col_name = str(r.get("college_name") or r.get("college") or "").strip()
        if not col_name:
            continue
        key = col_name.lower()
        if key not in grouped:
            grouped[key] = {
                "id": str(r.get("college_id") or "").strip() or _slugify_id(col_name),
                "name": col_name,
                "short_name": str(r.get("short_name") or "").strip(),
                "stream": str(r.get("stream") or "Engineering").strip(),
                "location": str(r.get("location") or "Bengaluru").strip(),
                "visible": to_bool(r.get("visible"), default=True),
                "courses": [],
            }
        crs_name = str(r.get("course_name") or r.get("course") or r.get("branch") or "").strip()
        if crs_name:
            grouped[key]["courses"].append(normalize_course({
                "name": crs_name,
                "stream": grouped[key]["stream"],
                "duration_years": r.get("duration_years") or r.get("years") or 4,
                "year_wise_fee": r.get("college_annual_fee") or r.get("year_wise_fee") or r.get("annual_fee") or 0,
                "our_year_wise_fee": r.get("our_annual_fee") or r.get("our_year_wise_fee") or 0,
                "total_package": r.get("college_total_package") or r.get("total_package") or 0,
                "our_total_package": r.get("our_total_package") or r.get("offer_fee") or 0,
            }, idx=idx, default_stream=grouped[key]["stream"]))

    imported_cols = [normalize_college(c, i) for i, c in enumerate(grouped.values())]
    if not imported_cols:
        return jsonify({"ok": False, "error": "No valid college rows found."}), 400

    if mode == "replace":
        final_cols = imported_cols
    else:
        existing = load_vault_colleges()
        by_name = {c["name"].strip().lower(): c for c in existing}
        by_id = {c["id"]: c for c in existing}
        for ic in imported_cols:
            match = by_name.get(ic["name"].strip().lower()) or by_id.get(ic["id"])
            if match:
                ic["id"] = match["id"]
                if not ic.get("image_url") and match.get("image_url"):
                    ic["image_url"] = match["image_url"]
                    ic["photo"] = match["photo"]
                idx = existing.index(match)
                existing[idx] = ic
            else:
                existing.append(ic)
        final_cols = existing

    res = save_vault_colleges(final_cols, reason=f"Excel Import ({len(imported_cols)} college(s), {mode})")
    return jsonify({
        "ok": True,
        "imported_count": len(imported_cols),
        "colleges": res["colleges"],
        "message": f"Imported {len(imported_cols)} college(s) from Excel and synced to the public portal.",
    })
