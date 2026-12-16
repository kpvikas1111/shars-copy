/* === BEGIN VASISTA_INDEPENDENT_OCR_STUDIO_V1 === */
(function () {
  if (window.__vasistaIndependentOcrV1Installed) return;
  window.__vasistaIndependentOcrV1Installed = true;

  function toInt(v, defVal) {
    if (v === null || v === undefined || v === "") return defVal || 0;
    const n = Number(String(v).replace(/[^\d.-]/g, ""));
    return Number.isFinite(n) ? Math.max(0, Math.round(n)) : (defVal || 0);
  }

  function fmtINR(n) {
    const val = toInt(n, 0);
    return "₹" + val.toLocaleString("en-IN");
  }

  function esc(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // Parse up to 2 yearly fee numbers per line from OCR text: [College Yearly Fee, Our Yearly Fee]
  function parseLineYearlyFees(lineText) {
    const found = [];
    if (!lineText) return found;
    const lakhRe = /(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(?:lakhs?|lacs?|lpa)\b/gi;
    let m;
    while ((m = lakhRe.exec(lineText)) !== null) {
      const val = Math.round(parseFloat(m[1]) * 100000);
      if (val >= 10000) found.push(val);
    }
    if (found.length) return found;

    const numRe = /(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{2,3})+|\d{5,8})(?:\.\d+)?/gi;
    while ((m = numRe.exec(lineText)) !== null) {
      const val = parseInt(m[1].replace(/,/g, ""), 10);
      if (val >= 1990 && val <= 2099) continue; // skip year labels like 2026, 2027
      if (val >= 10000 && val <= 50000000) found.push(val);
    }
    return found;
  }

  // Intercept OCR extract API responses so every extracted course preserves:
  // 1) College Yearly Fee (from image)
  // 2) Our Yearly Fee (from image 2nd fee column, or extracted yearly fee)
  // 3) College Total Package (independent, user-decided, starts at 0 unless explicitly present)
  // 4) Our Total Package (independent, user-decided, starts at 0 unless explicitly present)
  const rawFetch = window.fetch;
  if (typeof rawFetch === "function") {
    window.fetch = function (input, init) {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      const isOcrExtract = url.includes("/api/") && url.toLowerCase().includes("ocr") && !url.toLowerCase().includes("publish");

      return rawFetch.call(this, input, init).then(async (resp) => {
        if (!isOcrExtract || !resp.ok) return resp;
        try {
          const ctype = (resp.headers.get("content-type") || "").toLowerCase();
          if (!ctype.includes("application/json")) return resp;
          const data = await resp.clone().json();
          const list = Array.isArray(data.courses)
            ? data.courses
            : (data.extracted && Array.isArray(data.extracted.courses) ? data.extracted.courses : null);

          if (list) {
            const rawOcrText = String(data.raw_text || data.ocr_text || data.text || "");
            const rawLines = rawOcrText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

            const normalized = list.map((c, idx) => {
              const baseYr = toInt(c.year_wise_fee ?? c.annual_fee ?? c.fee, 0);
              let ourYr = toInt(c.our_year_wise_fee, 0);

              // Check matching raw OCR line for a 2nd fee value ("Our Fee" in image)
              const cNameLow = String(c.name || "").toLowerCase().slice(0, 12);
              const matchedLine = rawLines.find((ln) => cNameLow && ln.toLowerCase().includes(cNameLow)) || rawLines[idx] || "";
              const lineNums = parseLineYearlyFees(matchedLine);
              if (lineNums.length >= 2) {
                ourYr = lineNums[1];
              } else if (!ourYr) {
                ourYr = baseYr;
              }

              // Keep College Total Package & Our Total Package completely independent from Yearly Fee
              const collegeTotPkg = toInt(c.explicit_total_package, 0);
              const ourTotPkg = toInt(c.explicit_our_total_package, 0);

              return Object.assign({}, c, {
                duration_years: Math.max(1, Math.min(6, toInt(c.duration_years, 4))),
                year_wise_fee: baseYr,
                annual_fee: baseYr,
                our_year_wise_fee: ourYr,
                total_package: collegeTotPkg,
                regular_fee: collegeTotPkg,
                our_total_package: ourTotPkg,
                our_fee: ourTotPkg
              });
            });

            if (Array.isArray(data.courses)) data.courses = normalized;
            if (data.extracted && Array.isArray(data.extracted.courses)) data.extracted.courses = normalized;
            window.__vasistaLatestOcrCourses = normalized;

            // Enhance any rendered OCR review panel with independent Total Package controls
            setTimeout(() => enhanceOcrStagingUi(normalized), 120);

            return new Response(JSON.stringify(data), {
              status: resp.status,
              statusText: resp.statusText,
              headers: resp.headers
            });
          }
        } catch (_) {}
        return resp;
      });
    };
  }

  function enhanceOcrStagingUi(courses) {
    // Find OCR staging container if mounted in Admin Panel
    const host =
      document.getElementById("ocrReviewBody") ||
      document.getElementById("ocrStagingContainer") ||
      document.getElementById("ocrExtractedCoursesBox") ||
      document.querySelector("[data-ocr-review-list]");
    if (!host || !Array.isArray(courses)) return;

    function recalcSummary(c) {
      const colTot = toInt(c.total_package, 0);
      const ourTot = toInt(c.our_total_package, 0);
      const colYr = toInt(c.year_wise_fee, 0);
      const ourYr = toInt(c.our_year_wise_fee, 0);

      if (colTot > 0) {
        c.discount_amount = Math.max(0, colTot - ourTot);
        c.discount_pct = Math.round((c.discount_amount / colTot) * 1000) / 10;
      } else if (colYr > 0) {
        c.discount_amount = Math.max(0, colYr - ourYr);
        c.discount_pct = Math.round((c.discount_amount / colYr) * 1000) / 10;
      } else {
        c.discount_amount = 0;
        c.discount_pct = 0;
      }
    }

    function renderEditor() {
      courses.forEach(recalcSummary);
      host.innerHTML = `
        <div style="background:rgba(56,189,248,0.1);border:1px solid rgba(56,189,248,0.35);border-radius:10px;padding:10px 14px;margin-bottom:12px;font-size:0.82rem;color:#e0f2fe;">
          <strong>Independent Pricing Mode Active:</strong>
          <strong>College Yearly Fee</strong> and <strong>Our Yearly Fee</strong> are fetched from your image.
          <strong>College Total Package</strong> and <strong>Our Total Package</strong> are completely independent—enter your own final package prices below before publishing.
        </div>
        ${courses.map((c, idx) => `
          <div style="background:#0b1120;border:1px solid #1e293b;border-radius:12px;padding:14px;margin-bottom:12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;border-bottom:1px solid #1e293b;padding-bottom:8px;">
              <strong style="color:#38bdf8;font-size:0.9rem;">#${idx + 1} — ${esc(c.name || "Course")}</strong>
              <button type="button" data-ocr-del="${idx}" style="background:rgba(239,68,68,0.2);color:#fca5a5;border:1px solid rgba(239,68,68,0.4);padding:4px 9px;border-radius:6px;cursor:pointer;font-size:0.75rem;font-weight:700;">✕ Remove</button>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;">
              <div style="grid-column:span 2;">
                <label style="display:block;font-size:0.73rem;color:#94a3b8;margin-bottom:4px;">Course / Branch Name</label>
                <input type="text" data-ocr-idx="${idx}" data-ocr-fld="name" value="${esc(c.name)}" style="width:100%;padding:7px 9px;border-radius:7px;border:1px solid #334155;background:#020617;color:#fff;">
              </div>
              <div>
                <label style="display:block;font-size:0.73rem;color:#94a3b8;margin-bottom:4px;">Duration (Years)</label>
                <input type="number" min="1" max="6" data-ocr-idx="${idx}" data-ocr-fld="duration_years" value="${toInt(c.duration_years, 4)}" style="width:100%;padding:7px 9px;border-radius:7px;border:1px solid #334155;background:#020617;color:#fff;">
              </div>
              <div>
                <label style="display:block;font-size:0.73rem;color:#94a3b8;margin-bottom:4px;">College Yearly Fee (₹/yr — From Image)</label>
                <input type="number" step="5000" data-ocr-idx="${idx}" data-ocr-fld="year_wise_fee" value="${toInt(c.year_wise_fee, 0)}" style="width:100%;padding:7px 9px;border-radius:7px;border:1px solid #334155;background:#020617;color:#fff;">
              </div>
              <div>
                <label style="display:block;font-size:0.73rem;color:#38bdf8;margin-bottom:4px;">Our Yearly Fee (₹/yr — From Image)</label>
                <input type="number" step="5000" data-ocr-idx="${idx}" data-ocr-fld="our_year_wise_fee" value="${toInt(c.our_year_wise_fee, 0)}" style="width:100%;padding:7px 9px;border-radius:7px;border:1px solid #38bdf8;background:#020617;color:#fff;">
              </div>
              <div>
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                  <label style="font-size:0.73rem;color:#fbbf24;font-weight:700;">College Total Package (₹ — Independent)</label>
                  <button type="button" data-ocr-mul-col="${idx}" title="Optional: Fill Yearly × Years" style="background:#1e293b;color:#cbd5e1;border:1px solid #334155;border-radius:5px;padding:1px 6px;font-size:0.66rem;cursor:pointer;">= Yr×Yrs</button>
                </div>
                <input type="number" step="5000" placeholder="Enter College Total Package" data-ocr-idx="${idx}" data-ocr-fld="total_package" value="${toInt(c.total_package, 0)}" style="width:100%;padding:7px 9px;border-radius:7px;border:1px solid #f59e0b;background:#020617;color:#fff;font-weight:700;">
              </div>
              <div>
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                  <label style="font-size:0.73rem;color:#34d399;font-weight:700;">Our Total Package (₹ — Independent)</label>
                  <button type="button" data-ocr-mul-our="${idx}" title="Optional: Fill Our Yearly × Years" style="background:#1e293b;color:#cbd5e1;border:1px solid #334155;border-radius:5px;padding:1px 6px;font-size:0.66rem;cursor:pointer;">= OurYr×Yrs</button>
                </div>
                <input type="number" step="5000" placeholder="Enter Our Total Package" data-ocr-idx="${idx}" data-ocr-fld="our_total_package" value="${toInt(c.our_total_package, 0)}" style="width:100%;padding:7px 9px;border-radius:7px;border:1px solid #10b981;background:#020617;color:#fff;font-weight:700;">
              </div>
              <div>
                <label style="display:block;font-size:0.73rem;color:#94a3b8;margin-bottom:4px;">Package Savings / Discount</label>
                <div style="padding:7px 9px;border-radius:7px;border:1px solid #1e293b;background:#020617;color:#34d399;font-size:0.82rem;font-weight:700;">
                  ${fmtINR(c.discount_amount)} (${c.discount_pct}%)
                </div>
              </div>
            </div>
          </div>
        `).join("")}
        <div style="margin-top:10px;background:#020617;border:1px solid #334155;border-radius:12px;padding:12px;">
          <strong style="display:block;font-size:0.82rem;color:#38bdf8;margin-bottom:8px;">👁️ Live User Dashboard Preview (Exact Values That Will Publish)</strong>
          <div style="overflow-x:auto;">
            <table style="width:100%;border-collapse:collapse;font-size:0.8rem;text-align:left;">
              <thead>
                <tr style="border-bottom:1px solid #1e293b;color:#94a3b8;">
                  <th style="padding:6px;">Course</th>
                  <th style="padding:6px;">College / Yr</th>
                  <th style="padding:6px;">Our Fee / Yr</th>
                  <th style="padding:6px;">College Total Package</th>
                  <th style="padding:6px;">Our Total Package</th>
                  <th style="padding:6px;">Savings</th>
                </tr>
              </thead>
              <tbody>
                ${courses.map((c) => `
                  <tr style="border-bottom:1px solid #0f172a;">
                    <td style="padding:6px;font-weight:600;color:#f8fafc;">${esc(c.name)}</td>
                    <td style="padding:6px;color:#cbd5e1;">${fmtINR(c.year_wise_fee)}/yr</td>
                    <td style="padding:6px;color:#38bdf8;font-weight:700;">${fmtINR(c.our_year_wise_fee)}/yr</td>
                    <td style="padding:6px;color:#fbbf24;font-weight:700;">${toInt(c.total_package, 0) > 0 ? fmtINR(c.total_package) : "—"}</td>
                    <td style="padding:6px;color:#34d399;font-weight:700;">${toInt(c.our_total_package, 0) > 0 ? fmtINR(c.our_total_package) : "—"}</td>
                    <td style="padding:6px;color:#34d399;">${fmtINR(c.discount_amount)} (${c.discount_pct}%)</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      `;

      // Bind independent field inputs (changing Yearly Fee NEVER changes Total Package, and vice versa)
      host.querySelectorAll("input[data-ocr-idx]").forEach((inp) => {
        inp.addEventListener("input", () => {
          const i = parseInt(inp.getAttribute("data-ocr-idx"), 10);
          const fld = inp.getAttribute("data-ocr-fld");
          if (!courses[i]) return;
          if (fld === "name") {
            courses[i].name = inp.value;
          } else if (fld === "duration_years") {
            courses[i].duration_years = Math.max(1, Math.min(6, toInt(inp.value, 4)));
          } else if (fld === "year_wise_fee") {
            const v = toInt(inp.value, 0);
            courses[i].year_wise_fee = v;
            courses[i].annual_fee = v;
          } else if (fld === "our_year_wise_fee") {
            courses[i].our_year_wise_fee = toInt(inp.value, 0);
          } else if (fld === "total_package") {
            const v = toInt(inp.value, 0);
            courses[i].total_package = v;
            courses[i].regular_fee = v;
          } else if (fld === "our_total_package") {
            const v = toInt(inp.value, 0);
            courses[i].our_total_package = v;
            courses[i].our_fee = v;
          }
          window.__vasistaLatestOcrCourses = courses;
        });
        inp.addEventListener("change", renderEditor);
      });

      // Optional 1-click helper buttons (only run if user explicitly clicks them)
      host.querySelectorAll("button[data-ocr-mul-col]").forEach((btn) => {
        btn.onclick = () => {
          const i = parseInt(btn.getAttribute("data-ocr-mul-col"), 10);
          if (!courses[i]) return;
          const v = toInt(courses[i].year_wise_fee, 0) * toInt(courses[i].duration_years, 4);
          courses[i].total_package = v;
          courses[i].regular_fee = v;
          renderEditor();
        };
      });

      host.querySelectorAll("button[data-ocr-mul-our]").forEach((btn) => {
        btn.onclick = () => {
          const i = parseInt(btn.getAttribute("data-ocr-mul-our"), 10);
          if (!courses[i]) return;
          const v = toInt(courses[i].our_year_wise_fee, 0) * toInt(courses[i].duration_years, 4);
          courses[i].our_total_package = v;
          courses[i].our_fee = v;
          renderEditor();
        };
      });

      host.querySelectorAll("button[data-ocr-del]").forEach((btn) => {
        btn.onclick = () => {
          const i = parseInt(btn.getAttribute("data-ocr-del"), 10);
          courses.splice(i, 1);
          renderEditor();
        };
      });
    }

    renderEditor();
  }
})();
/* === END VASISTA_INDEPENDENT_OCR_STUDIO_V1 === */

/* === BEGIN VASISTA_CLIENT_VAULT_SYNC === */
(function () {
  if (window.__vasistaVaultClientSyncInstalled) return;
  window.__vasistaVaultClientSyncInstalled = true;

  let lastAppliedHash = null;
  let isSyncInFlight = false;
  let lastClickedAdminBtnLabel = "";

  function clearStaleLocalStorage() {
    try {
      Object.keys(localStorage).forEach((k) => {
        const low = k.toLowerCase();
        if (
          (low.includes("vasista") || low.includes("portal") || low.includes("college") || low.includes("state")) &&
          !low.includes("sync_ping")
        ) {
          localStorage.removeItem(k);
        }
      });
    } catch (_) {}
  }

  clearStaleLocalStorage();

  function escHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showAutoSyncToast(msg) {
    let toast = document.getElementById("vasistaLiveSyncToast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "vasistaLiveSyncToast";
      toast.style.cssText = "position:fixed;bottom:18px;left:18px;z-index:99998;background:#0f172a;color:#34d399;border:1px solid rgba(16,185,129,0.45);padding:9px 14px;border-radius:10px;font-size:0.8rem;font-weight:700;box-shadow:0 10px 28px rgba(0,0,0,0.45);transition:opacity 0.25s;pointer-events:none;";
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.style.opacity = "1";
    clearTimeout(window.__vasistaToastTimer);
    window.__vasistaToastTimer = setTimeout(() => {
      if (toast) toast.style.opacity = "0";
    }, 3200);
  }

  function ensureAdminReceiptModal() {
    if (document.getElementById("vasistaAdminReceiptModal")) return;
    const style = document.createElement("style");
    style.textContent = `
      #vasistaAdminReceiptModal { position:fixed; inset:0; background:rgba(2,6,23,0.78); backdrop-filter:blur(4px); display:none; align-items:center; justify-content:center; z-index:99999; padding:16px; font-family:'Segoe UI',system-ui,sans-serif; }
      #vasistaAdminReceiptModal.open { display:flex; }
      #vasistaAdminReceiptModal .v-card { width:100%; max-width:560px; background:#0f172a; color:#f8fafc; border:1px solid #334155; border-radius:16px; box-shadow:0 24px 60px rgba(0,0,0,0.65); overflow:hidden; }
      #vasistaAdminReceiptModal .v-head { padding:14px 18px; background:#1e293b; display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #334155; }
      #vasistaAdminReceiptModal .v-body { padding:18px; max-height:70vh; overflow-y:auto; font-size:0.88rem; line-height:1.5; }
      #vasistaAdminReceiptModal .v-box { background:#020617; border:1px solid #1e293b; border-radius:10px; padding:11px 13px; margin:10px 0; }
      #vasistaAdminReceiptModal .v-box h4 { margin:0 0 6px; font-size:0.76rem; text-transform:uppercase; letter-spacing:0.04em; color:#38bdf8; }
      #vasistaAdminReceiptModal ul { margin:0; padding-left:18px; color:#e2e8f0; }
      #vasistaAdminReceiptModal li { margin-bottom:4px; }
      #vasistaAdminReceiptModal .v-foot { padding:12px 18px; background:#0b1120; border-top:1px solid #1e293b; display:flex; justify-content:flex-end; gap:8px; }
      #vasistaAdminReceiptModal .v-btn { padding:7px 14px; border-radius:8px; border:none; font-weight:700; font-size:0.8rem; cursor:pointer; background:#2563eb; color:#fff; }
      #vasistaAdminReceiptModal .v-btn-ghost { background:#1e293b; color:#f8fafc; border:1px solid #334155; }
    `;
    document.head.appendChild(style);

    const wrap = document.createElement("div");
    wrap.id = "vasistaAdminReceiptModal";
    wrap.innerHTML = `
      <div class="v-card">
        <div class="v-head">
          <strong id="vAdminModalTitle">✅ Admin Action & Auto-Sync Receipt</strong>
          <button type="button" class="v-btn v-btn-ghost" id="vAdminModalCloseTop">✕ Close</button>
        </div>
        <div class="v-body">
          <div id="vAdminModalSummary" style="font-weight:600;"></div>
          <div class="v-box">
            <h4>📝 What Changed</h4>
            <ul id="vAdminModalChanges"></ul>
          </div>
          <div class="v-box">
            <h4>📍 Where It Auto-Synced</h4>
            <ul id="vAdminModalTargets"></ul>
          </div>
        </div>
        <div class="v-foot">
          <a class="v-btn v-btn-ghost" href="/vault-manager" target="_blank" style="text-decoration:none;">🗄️ Open Vault Manager ↗</a>
          <button type="button" class="v-btn" id="vAdminModalCloseOk">OK, Got It</button>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    wrap.addEventListener("click", (e) => {
      if (e.target === wrap) wrap.classList.remove("open");
    });
    document.getElementById("vAdminModalCloseTop").onclick = () => wrap.classList.remove("open");
    document.getElementById("vAdminModalCloseOk").onclick = () => wrap.classList.remove("open");
  }

  window.showVasistaAdminReceipt = function ({ title, ok = true, summary, changes = [], targets = [] }) {
    ensureAdminReceiptModal();
    document.getElementById("vAdminModalTitle").textContent = (ok ? "✅ " : "⚠️ ") + (title || "Admin Update");
    document.getElementById("vAdminModalSummary").textContent = summary || "";
    document.getElementById("vAdminModalChanges").innerHTML = (changes.length ? changes : ["Action completed successfully."])
      .map((x) => `<li>${escHtml(x)}</li>`).join("");
    const defaultTargets = [
      "Master Vault SQLite DB + vault_seed.json + portal_state.json",
      "Cloud KV Multi-Device Sync (when connected)",
      "Admin Panel & Live User Dashboard (Updated smoothly in-place)"
    ];
    document.getElementById("vAdminModalTargets").innerHTML = (targets.length ? targets : defaultTargets)
      .map((x) => `<li>${escHtml(x)}</li>`).join("");
    document.getElementById("vasistaAdminReceiptModal").classList.add("open");
  };

  document.addEventListener("click", (ev) => {
    const btn = ev.target && ev.target.closest ? ev.target.closest("button, [role='button'], input[type='submit']") : null;
    if (!btn) return;
    const label = (btn.innerText || btn.value || btn.getAttribute("title") || "").replace(/\s+/g, " ").trim();
    if (label && label.length <= 60) {
      lastClickedAdminBtnLabel = label;
    }
  }, true);

  function filterVisibleColleges(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter((c) => c && !c.hidden)
      .map((c) =>
        Object.assign({}, c, {
          courses: (Array.isArray(c.courses) ? c.courses : []).filter((crs) => crs && !crs.hidden)
        })
      );
  }

  function scrubPayloadColleges(obj) {
    if (!obj || typeof obj !== "object") return false;
    let modified = false;
    if (Array.isArray(obj.colleges)) {
      obj.colleges = filterVisibleColleges(obj.colleges);
      modified = true;
    }
    for (const k of Object.keys(obj)) {
      if (k !== "colleges" && obj[k] && typeof obj[k] === "object") {
        if (scrubPayloadColleges(obj[k])) modified = true;
      }
    }
    return modified;
  }

  function applyCollegesInPlace(visibleColleges) {
    if (!Array.isArray(visibleColleges)) return;
    clearStaleLocalStorage();

    try {
      if (typeof state === "object" && state && Array.isArray(state.colleges)) {
        state.colleges = visibleColleges;
      }
    } catch (_) {}
    if (window.portalState && Array.isArray(window.portalState.colleges)) {
      window.portalState.colleges = visibleColleges;
    }
    if (window.APP_STATE && Array.isArray(window.APP_STATE.colleges)) {
      window.APP_STATE.colleges = visibleColleges;
    }

    const renderFns = ["renderAll", "renderDashboard", "renderColleges", "renderPortal", "refreshUI", "initPortal"];
    for (const fnName of renderFns) {
      if (typeof window[fnName] === "function") {
        try {
          window[fnName]();
          return;
        } catch (_) {}
      }
    }
  }

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function (input, init) {
      let url = typeof input === "string" ? input : input && input.url ? input.url : "";
      const method = ((init && init.method) || (input && input.method) || "GET").toUpperCase();
      const isApi = url && url.includes("/api/") && !url.includes("/api/vault/");

      if (isApi) {
        const sep = url.includes("?") ? "&" : "?";
        const freshUrl = url + sep + "_vts=" + Date.now();
        const nextInit = Object.assign({}, init || {}, { cache: "no-store" });
        const nextInput = typeof input === "string" ? freshUrl : new Request(freshUrl, input);

        return origFetch.call(this, nextInput, nextInit).then(async (resp) => {
          try {
            const ctype = (resp.headers.get("content-type") || "").toLowerCase();
            if (ctype.includes("application/json")) {
              const clone = resp.clone();
              const data = await clone.json();

              if (method !== "GET" && resp.ok && (url.includes("/api/admin/") || url.includes("/api/state") || url.includes("/api/sync/"))) {
                const st = (data && data.state && typeof data.state === "object") ? data.state : data;
                const visCols = Array.isArray(st && st.colleges) ? filterVisibleColleges(st.colleges) : null;
                const changes = [
                  `Button / Action: ${lastClickedAdminBtnLabel || method + " " + url.split("?")[0]}`,
                  data && data.message ? data.message : "Database, vault_seed.json & portal_state.json updated"
                ];
                if (visCols) {
                  const totalCourses = visCols.reduce((acc, c) => acc + ((c.courses && c.courses.length) || 0), 0);
                  changes.push(`Live Portfolio Synced: ${visCols.length} Visible Colleges • ${totalCourses} Visible Courses`);
                }
                window.showVasistaAdminReceipt({
                  title: "Admin Panel Auto-Synced Everywhere",
                  ok: true,
                  summary: (data && data.message) || `Executed '${lastClickedAdminBtnLabel || "Admin Update"}' and synced across all views.`,
                  changes: changes
                });
                try {
                  localStorage.setItem("vasista_sync_ping_v15", JSON.stringify({ ts: Date.now() }));
                } catch (_) {}
              }

              if (scrubPayloadColleges(data)) {
                return new Response(JSON.stringify(data), {
                  status: resp.status,
                  statusText: resp.statusText,
                  headers: resp.headers
                });
              }
            }
          } catch (_) {}
          return resp;
        });
      }
      return origFetch.call(this, input, init);
    };
  }

  async function syncWithVaultSmooth(forceApply, showNotice) {
    if (isSyncInFlight) return;
    const activeTag = (document.activeElement && document.activeElement.tagName) || "";
    if (!forceApply && ["INPUT", "TEXTAREA", "SELECT"].includes(activeTag)) return;

    isSyncInFlight = true;
    try {
      const res = await origFetch("/api/vault/live-state?_vts=" + Date.now(), { cache: "no-store" });
      if (!res.ok) return;
      const info = await res.json();
      if (!info || !info.ok || !info.vault_hash) return;

      if (lastAppliedHash === null) {
        lastAppliedHash = info.vault_hash;
        if (forceApply && Array.isArray(info.colleges)) {
          applyCollegesInPlace(info.colleges);
        }
        return;
      }

      if (forceApply || info.vault_hash !== lastAppliedHash) {
        lastAppliedHash = info.vault_hash;
        if (Array.isArray(info.colleges)) {
          applyCollegesInPlace(info.colleges);
          if (showNotice) {
            showAutoSyncToast(`🔄 Auto-synced (${info.visible_colleges} visible colleges)`);
          }
        }
      }
    } catch (_) {
    } finally {
      isSyncInFlight = false;
    }
  }

  setTimeout(() => syncWithVaultSmooth(false, false), 1000);
  setInterval(() => {
    if (document.visibilityState === "visible") {
      syncWithVaultSmooth(false, true);
    }
  }, 4000);

  window.addEventListener("storage", (ev) => {
    if (ev && ev.key === "vasista_sync_ping_v15") {
      syncWithVaultSmooth(true, true);
    }
  });

  try {
    const bc = new BroadcastChannel("vasista_vault_sync_v15");
    bc.onmessage = (ev) => {
      if (ev && ev.data && ev.data.type === "VAULT_UPDATED") {
        syncWithVaultSmooth(true, true);
      }
    };
  } catch (_) {}

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      syncWithVaultSmooth(false, true);
    }
  });
})();
/* === END VASISTA_CLIENT_VAULT_SYNC === */





document.addEventListener("DOMContentLoaded", () => {
    const STORAGE_KEY = "vasista_career_portal_v3";
    const TOKEN_KEY = "vasista_admin_session_token";
    const API_BASE = window.location.protocol === "file:" ? "http://127.0.0.1:5000" : "";

    const FALLBACK_CATALOG = {
        settings: {
            consultancyName: "Vasista Career Solutions",
            tagline: "Premier Management Quota & Direct Admission Consultancy Portal",
            theme: "theme-luxury",
            whatsappNumber: "918431825871",
            whatsappDisplay: "+91 8431825871",
            email: "admissions@vasistacareers.in",
            branch1Name: "Head Office — Jayanagar Branch",
            branch1Address: "Near Dosa Camp, Jayanagara Metro Station, 4th Block, Jayanagar, Bengaluru, Karnataka - 560011",
            branch2Name: "North Bengaluru Office — Sanjay Nagar Branch",
            branch2Address: "80 Feet Road, Sanjay Nagara, RMV 2nd Stage, Bengaluru, Karnataka - 560094",
            officeHours: "Mon - Sat: 9:30 AM - 7:30 PM"
        },
        streams: ["Engineering", "Medical", "Commerce", "Management"],
        colleges: [
            {
                id: "col-101",
                hidden: false,
                name: "BMS Institute of Technology & Management",
                stream: "Engineering",
                location: "Yelahanka, Bengaluru",
                accreditation: "NAAC A+ | NBA Accredited | VTU Affiliated",
                photo: "https://images.unsplash.com/photo-1562774053-701939374585?auto=format&fit=crop&w=900&q=80",
                highlights: "Top placement track record with 48 LPA highest package, dedicated AI/ML & Robotics centers, and transparent management quota counseling.",
                admissionDetails: "Eligibility: 10+2 PCM (Min 45%). Direct management seat blocking available with installment fee support.",
                courses: [
                    { name: "B.E. Computer Science & Engineering", duration: "4 Years", yearWiseFee: 120000, regularTotal: 480000, ourTotal: 360000, seatsLeft: 4 },
                    { name: "B.E. Artificial Intelligence & ML", duration: "4 Years", yearWiseFee: 112500, regularTotal: 450000, ourTotal: 340000, seatsLeft: 3 },
                    { name: "B.E. Electronics & Communication", duration: "4 Years", yearWiseFee: 87500, regularTotal: 350000, ourTotal: 265000, seatsLeft: 6 }
                ]
            },
            {
                id: "col-102",
                hidden: false,
                name: "Ramaiah Institute of Technology (MSRIT)",
                stream: "Engineering",
                location: "MSR Nagar, Bengaluru",
                accreditation: "Autonomous | NAAC A+ | NIRF Top 75",
                photo: "https://images.unsplash.com/photo-1541339907198-e08756dedf3f?auto=format&fit=crop&w=900&q=80",
                highlights: "Premier autonomous engineering campus in central-north Bengaluru with Fortune-500 campus recruitment and consultancy fee waivers.",
                admissionDetails: "Eligibility: 10+2 PCM. Direct consultancy documentation & seat confirmation within 24 hours.",
                courses: [
                    { name: "B.E. Information Science & Engg", duration: "4 Years", yearWiseFee: 137500, regularTotal: 550000, ourTotal: 425000, seatsLeft: 2 },
                    { name: "B.E. Mechanical Engineering", duration: "4 Years", yearWiseFee: 80000, regularTotal: 320000, ourTotal: 230000, seatsLeft: 5 }
                ]
            },
            {
                id: "col-103",
                hidden: false,
                name: "Kempegowda Institute of Medical Sciences (KIMS)",
                stream: "Medical",
                location: "Banashankari, Bengaluru",
                accreditation: "NMC Approved | RGUHS Affiliated",
                photo: "https://images.unsplash.com/photo-1519494026892-80bbd2d6fd0d?auto=format&fit=crop&w=900&q=80",
                highlights: "1,100-bed multi-specialty teaching hospital with extensive clinical rotations and end-to-end NEET/Management quota guidance.",
                admissionDetails: "Eligibility: NEET Qualified + 10+2 PCB. Complete NRI & Management quota fee structuring.",
                courses: [
                    { name: "MBBS (Medicine & Surgery)", duration: "5.5 Years", yearWiseFee: 336000, regularTotal: 1850000, ourTotal: 1490000, seatsLeft: 2 },
                    { name: "B.Sc. Nursing & Allied Health", duration: "4 Years", yearWiseFee: 55000, regularTotal: 220000, ourTotal: 165000, seatsLeft: 7 }
                ]
            },
            {
                id: "col-104",
                hidden: false,
                name: "St. Joseph's College of Commerce (Autonomous)",
                stream: "Commerce",
                location: "Brigade Road, Bengaluru",
                accreditation: "NAAC A++ | Autonomous",
                photo: "https://images.unsplash.com/photo-1523050854058-8df90110c9f1?auto=format&fit=crop&w=900&q=80",
                highlights: "Leading commerce & finance institution with Big-4 campus placements and integrated ACCA/CA coaching tracks.",
                admissionDetails: "Eligibility: 10+2 in any stream. Direct management seat assistance with zero hidden capitation.",
                courses: [
                    { name: "B.Com (International Accounting & Finance)", duration: "3 Years", yearWiseFee: 61600, regularTotal: 185000, ourTotal: 138000, seatsLeft: 5 },
                    { name: "BBA (Strategic Finance & Analytics)", duration: "3 Years", yearWiseFee: 70000, regularTotal: 210000, ourTotal: 155000, seatsLeft: 4 }
                ]
            },
            {
                id: "col-105",
                hidden: false,
                name: "Christ School of Business & Management",
                stream: "Management",
                location: "Hosur Road, Bengaluru",
                accreditation: "NAAC A+ | Deemed University",
                photo: "https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=900&q=80",
                highlights: "Executive management programs with corporate mentorship, global immersion, and Vasista partner fee concessions.",
                admissionDetails: "Eligibility: Graduation with 50%+. Fast-track profile evaluation and seat reservation.",
                courses: [
                    { name: "MBA (Finance, Marketing & Analytics)", duration: "2 Years", yearWiseFee: 245000, regularTotal: 490000, ourTotal: 375000, seatsLeft: 3 },
                    { name: "PGDM Global Leadership", duration: "2 Years", yearWiseFee: 220000, regularTotal: 440000, ourTotal: 330000, seatsLeft: 4 }
                ]
            }
        ]
    };

    function parseServerCatalog() {
        try {
            const el = document.getElementById("serverCatalogJson");
            if (!el) return null;
            const raw = el.textContent.trim();
            if (!raw || raw.startsWith("{{")) return null;
            return JSON.parse(raw);
        } catch {
            return null;
        }
    }

    function loadInitialCatalog() {
        try {
            const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
            if (saved && saved.settings && Array.isArray(saved.colleges) && saved.settings.branch1Address) {
                return saved;
            }
        } catch {}
        return parseServerCatalog() || FALLBACK_CATALOG;
    }

    let catalog = loadInitialCatalog();
    let adminToken = sessionStorage.getItem(TOKEN_KEY) || "";
    let activeStream = "All";
    let activeModalCollege = null;
    let selectedModalCourseIdx = 0;
    let pendingOcrCourses = [];
    let calcChart = null;
    let modalChart = null;

    function esc(str) {
        return String(str ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function formatINR(num) {
        return "₹" + Math.round(Number(num || 0)).toLocaleString("en-IN");
    }

    function getDiscountStats(regTotal, ourTotal) {
        const reg = Number(regTotal || 0);
        const our = Number(ourTotal || 0);
        const amount = Math.max(0, reg - our);
        const pct = reg > 0 ? (amount / reg) * 100 : 0;
        return { amount, pct };
    }

    function compressImageFile(file, callback) {
        const reader = new FileReader();
        reader.onload = ev => {
            const img = new Image();
            img.onload = () => {
                const maxW = 900;
                const scale = Math.min(1, maxW / img.width);
                const canvas = document.createElement("canvas");
                canvas.width = Math.round(img.width * scale);
                canvas.height = Math.round(img.height * scale);
                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                callback(canvas.toDataURL("image/jpeg", 0.82));
            };
            img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
    }

    function persistState() {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(catalog));
        if (adminToken) {
            fetch(`${API_BASE}/api/catalog/save`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-Admin-Token": adminToken
                },
                body: JSON.stringify(catalog)
            }).catch(() => {});
        }
    }

    function getVisibleColleges() {
        return (catalog.colleges || []).filter(c => !c.hidden);
    }

    // 1. THEME MODES & SETTINGS SYNC
    function applyThemeAndBranding() {
        const currentTheme = catalog.settings.theme || "theme-luxury";
        document.body.className = currentTheme;
        document.getElementById("brandTitle").textContent = catalog.settings.consultancyName;
        document.getElementById("brandTagline").textContent = catalog.settings.tagline;
        document.getElementById("headerWaDisplay").textContent = catalog.settings.whatsappDisplay || ("+" + catalog.settings.whatsappNumber);

        document.getElementById("branch1Title").textContent = catalog.settings.branch1Name;
        document.getElementById("branch1AddrText").textContent = catalog.settings.branch1Address;
        document.getElementById("branch2Title").textContent = catalog.settings.branch2Name;
        document.getElementById("branch2AddrText").textContent = catalog.settings.branch2Address;
        document.getElementById("officeHoursText").textContent = catalog.settings.officeHours;
        document.getElementById("officeWaText").textContent = catalog.settings.whatsappDisplay || ("+" + catalog.settings.whatsappNumber);
        document.getElementById("officeEmailText").textContent = catalog.settings.email;

        document.getElementById("adminBranch1Addr").value = catalog.settings.branch1Address;
        document.getElementById("adminBranch2Addr").value = catalog.settings.branch2Address;
        document.getElementById("adminWhatsappNum").value = catalog.settings.whatsappNumber;
        document.getElementById("adminEmailInput").value = catalog.settings.email;

        document.querySelectorAll(".swatch-btn, .mode-pill").forEach(btn => {
            const t = btn.dataset.theme || btn.dataset.quickTheme;
            btn.classList.toggle("active", t === currentTheme);
        });
    }

    document.querySelectorAll(".mode-pill").forEach(btn => {
        btn.addEventListener("click", () => {
            catalog.settings.theme = btn.dataset.quickTheme;
            applyThemeAndBranding();
            localStorage.setItem(STORAGE_KEY, JSON.stringify(catalog));
        });
    });

    // 2. MENU-DRIVEN STREAM NAVIGATION
    function renderStreamMenu() {
        const menuEl = document.getElementById("streamMenuList");
        const streamIcons = { "All": "🏛️", "Engineering": "⚙️", "Medical": "🩺", "Commerce": "📊", "Management": "💼" };
        const items = ["All", ...(catalog.streams || [])];
        menuEl.innerHTML = items.map(st => `
            <button type="button" class="nav-item stream-filter-btn ${activeStream === st ? "active" : ""}" data-stream="${esc(st)}">
                <span class="nav-icon">${streamIcons[st] || "🎓"}</span>
                <span>${st === "All" ? "All Streams Dashboard" : esc(st) + " Colleges"}</span>
            </button>
        `).join("");

        menuEl.querySelectorAll(".stream-filter-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                activeStream = btn.dataset.stream;
                switchView("catalog-view");
                renderStreamMenu();
                renderCollegeGrid();
                document.getElementById("sideMenu").classList.remove("open");
            });
        });
    }

    function switchView(viewId) {
        document.querySelectorAll(".view-pane").forEach(v => v.classList.remove("active"));
        const targetPane = document.getElementById(viewId);
        if (targetPane) targetPane.classList.add("active");
        document.querySelectorAll(".nav-item[data-nav]").forEach(btn => {
            btn.classList.toggle("active", btn.dataset.nav === viewId);
        });
        if (viewId === "calculator-view") {
            populatePresetDropdowns();
            updateCalculatorGraph();
        }
    }

    document.querySelectorAll("[data-nav]").forEach(btn => {
        btn.addEventListener("click", () => {
            switchView(btn.dataset.nav);
            document.getElementById("sideMenu").classList.remove("open");
        });
    });

    document.getElementById("sidebarToggle").addEventListener("click", () => {
        document.getElementById("sideMenu").classList.toggle("open");
    });

    // 3. E-COMMERCE COLLEGE GRID
    function renderCollegeGrid() {
        const query = document.getElementById("globalSearchInput").value.toLowerCase().trim();
        const sortBy = document.getElementById("sortSelect").value;
        const visibleCols = getVisibleColleges();

        const totalCourses = visibleCols.reduce((sum, c) => sum + (c.courses ? c.courses.length : 0), 0);
        document.getElementById("statColleges").textContent = visibleCols.length;
        document.getElementById("statCourses").textContent = totalCourses;

        let filtered = visibleCols.filter(col => {
            const matchStream = activeStream === "All" || col.stream.toLowerCase() === activeStream.toLowerCase();
            const matchText = !query ||
                col.name.toLowerCase().includes(query) ||
                col.location.toLowerCase().includes(query) ||
                (col.courses || []).some(cr => cr.name.toLowerCase().includes(query));
            return matchStream && matchText;
        });

        if (sortBy === "price-low") {
            filtered.sort((a, b) => {
                const minA = Math.min(...(a.courses || []).map(x => x.ourTotal), Infinity);
                const minB = Math.min(...(b.courses || []).map(x => x.ourTotal), Infinity);
                return minA - minB;
            });
        } else if (sortBy === "courses") {
            filtered.sort((a, b) => (b.courses || []).length - (a.courses || []).length);
        }

        document.getElementById("activeStreamHeading").textContent =
            activeStream === "All" ? `All Active Colleges (${filtered.length})` : `${activeStream} Colleges (${filtered.length})`;

        const grid = document.getElementById("collegeGrid");
        if (!filtered.length) {
            grid.innerHTML = `<div class="panel-card"><p>No visible colleges match this filter.</p></div>`;
            return;
        }

        grid.innerHTML = filtered.map(col => {
            const courseRowsHtml = (col.courses || []).slice(0, 3).map(cr => {
                const { amount, pct } = getDiscountStats(cr.regularTotal, cr.ourTotal);
                return `
                    <div class="card-course-row">
                        <div class="cc-left">
                            <strong>${esc(cr.name)}</strong>
                            <small>Year-Wise: ${formatINR(cr.yearWiseFee)}/yr • Total: <del>${formatINR(cr.regularTotal)}</del></small>
                        </div>
                        <div class="cc-right">
                            <strong>Our Total: ${formatINR(cr.ourTotal)}</strong>
                            <span class="course-disc-chip">${pct.toFixed(1)}% OFF (Save ${formatINR(amount)})</span>
                        </div>
                    </div>
                `;
            }).join("");

            return `
                <article class="college-card" data-col-id="${esc(col.id)}">
                    <div class="card-img-wrap">
                        <img src="${esc(col.photo)}" alt="${esc(col.name)}">
                        <span class="stream-badge">${esc(col.stream)}</span>
                        <span class="accred-badge">${esc(col.accreditation)}</span>
                    </div>
                    <div class="card-content">
                        <h4>${esc(col.name)}</h4>
                        <p class="card-loc">📍 ${esc(col.location)} • ${(col.courses || []).length} Course(s)</p>
                        <div class="card-course-list">
                            ${courseRowsHtml}
                        </div>
                        <button type="button" class="view-fees-btn">Inspect Full Fee Table & WhatsApp Quote →</button>
                    </div>
                </article>
            `;
        }).join("");

        grid.querySelectorAll(".college-card").forEach(card => {
            card.addEventListener("click", () => openCollegeModal(card.dataset.colId));
        });
    }

    document.getElementById("globalSearchInput").addEventListener("input", renderCollegeGrid);
    document.getElementById("sortSelect").addEventListener("change", renderCollegeGrid);

    // 4. COLLEGE DETAIL MODAL
    function openCollegeModal(colId) {
        const col = getVisibleColleges().find(c => c.id === colId);
        if (!col) return;
        activeModalCollege = col;
        selectedModalCourseIdx = 0;

        document.getElementById("modalColImg").src = col.photo;
        document.getElementById("modalColStream").textContent = col.stream;
        document.getElementById("modalColName").textContent = col.name;
        document.getElementById("modalColMeta").textContent = `📍 ${col.location}  |  🏅 ${col.accreditation}`;
        document.getElementById("modalColHighlights").textContent = col.highlights;
        document.getElementById("modalColAdmission").textContent = col.admissionDetails || "Direct management quota seat counseling available at Jayanagar & Sanjay Nagar branches.";

        renderModalCourses();
        renderModalChart();
        document.getElementById("collegeModal").classList.remove("hidden");
    }

    function renderModalCourses() {
        const tbody = document.getElementById("modalCoursesBody");
        tbody.innerHTML = (activeModalCollege.courses || []).map((cr, idx) => {
            const { amount, pct } = getDiscountStats(cr.regularTotal, cr.ourTotal);
            const isSel = idx === selectedModalCourseIdx;
            return `
                <tr style="${isSel ? "background: rgba(212,175,55,0.12);" : ""}">
                    <td>
                        <strong>${esc(cr.name)}</strong><br>
                        <small class="muted-text">${esc(cr.duration)} • ${cr.seatsLeft || 4} seats left</small>
                    </td>
                    <td><strong>${formatINR(cr.yearWiseFee)}</strong>/yr</td>
                    <td><del style="color:#ef4444">${formatINR(cr.regularTotal)}</del></td>
                    <td><strong style="color:var(--success)">${formatINR(cr.ourTotal)}</strong></td>
                    <td><span class="disc-badge">${pct.toFixed(1)}% OFF</span></td>
                    <td><strong style="color:var(--success)">${formatINR(amount)}</strong></td>
                    <td>
                        <button type="button" class="btn-primary select-course-btn" data-idx="${idx}" style="padding:5px 9px;font-size:0.74rem;">
                            ${isSel ? "Selected ✓" : "Select"}
                        </button>
                    </td>
                </tr>
            `;
        }).join("");

        tbody.querySelectorAll(".select-course-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                selectedModalCourseIdx = parseInt(btn.dataset.idx);
                renderModalCourses();
            });
        });
    }

    function renderModalChart() {
        if (typeof Chart === "undefined") return;
        const ctx = document.getElementById("modalFeeChart").getContext("2d");
        if (modalChart) modalChart.destroy();
        const courses = activeModalCollege.courses || [];
        modalChart = new Chart(ctx, {
            type: "bar",
            data: {
                labels: courses.map(c => c.name.slice(0, 18) + "..."),
                datasets: [{
                    label: "Course Discount (%)",
                    data: courses.map(c => Number(getDiscountStats(c.regularTotal, c.ourTotal).pct.toFixed(1))),
                    backgroundColor: ["#d4af37", "#10b981", "#3b82f6", "#8b5cf6"],
                    borderRadius: 6
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: { y: { beginAtZero: true, max: 50 } }
            }
        });
    }

    document.getElementById("closeModalBtn").addEventListener("click", () => {
        document.getElementById("collegeModal").classList.add("hidden");
    });

    function buildWhatsAppUrl(messageText) {
        const cleanPhone = String(catalog.settings.whatsappNumber || "918431825871").replace(/\D/g, "");
        return `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(messageText)}`;
    }

    document.getElementById("modalActionBtn").addEventListener("click", () => {
        if (!activeModalCollege) return;
        const course = activeModalCollege.courses[selectedModalCourseIdx] || activeModalCollege.courses[0];
        const { amount, pct } = getDiscountStats(course.regularTotal, course.ourTotal);
        const channel = document.querySelector("input[name='modalChannel']:checked").value;

        if (channel === "whatsapp") {
            const msg =
                `Hello Vasista Career Solutions! I want to inquire about:\n` +
                `• College: ${activeModalCollege.name}\n` +
                `• Course: ${course.name} (${course.duration})\n` +
                `• Year-Wise Fee: ${formatINR(course.yearWiseFee)}/yr\n` +
                `• Regular Total Package: ${formatINR(course.regularTotal)}\n` +
                `• Vasista Our Total Package: ${formatINR(course.ourTotal)}\n` +
                `• Discount: ${pct.toFixed(1)}% OFF (Save ${formatINR(amount)})`;
            window.open(buildWhatsAppUrl(msg), "_blank");
        } else {
            document.getElementById("collegeModal").classList.add("hidden");
            switchView("office-view");
        }
    });

    // 5. INTERACTIVE FEE & DISCOUNT GRAPH CALCULATOR
    function populatePresetDropdowns() {
        const presetSel = document.getElementById("calcPresetSelect");
        const inqSel = document.getElementById("inqCourseSelect");
        const options = [];
        getVisibleColleges().forEach(col => {
            (col.courses || []).forEach(cr => {
                const payload = `${cr.yearWiseFee}|${cr.regularTotal}|${cr.ourTotal}`;
                const label = `${col.name} — ${cr.name}`;
                options.push(`<option value="${payload}" data-label="${esc(label)}">${esc(label)}</option>`);
            });
        });
        presetSel.innerHTML = options.join("");
        inqSel.innerHTML = options.join("");
    }

    document.getElementById("calcPresetSelect").addEventListener("change", e => {
        const [yr, reg, our] = e.target.value.split("|").map(Number);
        document.getElementById("calcYearInput").value = yr;
        document.getElementById("calcRegularInput").value = reg;
        document.getElementById("calcOurInput").value = our;
        updateCalculatorGraph();
    });

    function updateCalculatorGraph() {
        const yr = parseFloat(document.getElementById("calcYearInput").value) || 0;
        const reg = parseFloat(document.getElementById("calcRegularInput").value) || 0;
        const our = parseFloat(document.getElementById("calcOurInput").value) || 0;
        const { amount, pct } = getDiscountStats(reg, our);

        document.getElementById("calcYearDisplay").textContent = formatINR(yr) + "/yr";
        document.getElementById("calcRegDisplay").textContent = formatINR(reg);
        document.getElementById("calcOurDisplay").textContent = formatINR(our);
        document.getElementById("calcPctDisplay").textContent = pct.toFixed(1) + "% OFF";
        document.getElementById("calcAmtDisplay").textContent = formatINR(amount);

        if (typeof Chart === "undefined") return;
        const ctx = document.getElementById("discountComparisonChart").getContext("2d");
        if (calcChart) calcChart.destroy();
        calcChart = new Chart(ctx, {
            type: "bar",
            data: {
                labels: ["Year-Wise Fee (₹)", "Total Package (₹)", "Our Total Package (₹)", "Discount Amount (₹)"],
                datasets: [{
                    label: `Course Discount: ${pct.toFixed(1)}%`,
                    data: [yr, reg, our, amount],
                    backgroundColor: ["#6366f1", "#ef4444", "#2563eb", "#10b981"],
                    borderRadius: 8
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    title: { display: true, text: `Course Fee Breakdown & ${pct.toFixed(1)}% Discount` }
                }
            }
        });
    }

    ["calcYearInput", "calcRegularInput", "calcOurInput"].forEach(id => {
        document.getElementById(id).addEventListener("input", updateCalculatorGraph);
    });

    // 6. OFFICE INQUIRY & WHATSAPP API (+91 8431825871)
    document.getElementById("submitInquiryBtn").addEventListener("click", () => {
        const name = document.getElementById("inqName").value.trim() || "Student";
        const courseOpt = document.getElementById("inqCourseSelect");
        const label = courseOpt.options[courseOpt.selectedIndex]?.dataset.label || "Admission Inquiry";
        const [yr, reg, our] = (courseOpt.value || "0|0|0").split("|").map(Number);
        const { amount, pct } = getDiscountStats(reg, our);
        const channel = document.querySelector("input[name='contactChannel']:checked").value;
        const fb = document.getElementById("inquiryFeedback");

        if (channel === "whatsapp") {
            const msg =
                `Hello Vasista Career Solutions (${catalog.settings.whatsappDisplay}), my name is ${name}.\n` +
                `• Course: ${label}\n` +
                `• Year-Wise Fee: ${formatINR(yr)}/yr\n` +
                `• Total Package: ${formatINR(reg)}\n` +
                `• Our Total Package: ${formatINR(our)}\n` +
                `• Discount: ${pct.toFixed(1)}% OFF (Save ${formatINR(amount)})`;
            window.open(buildWhatsAppUrl(msg), "_blank");
            fb.textContent = `✅ Connected to WhatsApp API (${catalog.settings.whatsappDisplay}) with your fee breakdown!`;
        } else if (channel === "visit_jayanagar") {
            fb.textContent = `✅ Walk-in counseling noted for ${name} at Jayanagar Head Office (${catalog.settings.branch1Address}).`;
        } else {
            fb.textContent = `✅ Walk-in counseling noted for ${name} at Sanjay Nagar Branch (${catalog.settings.branch2Address}).`;
        }
        fb.classList.remove("hidden");
    });

    // 7. ADMIN CONTROL STUDIO (WITH SERVER + LOCAL RESILIENCE)
    function refreshAdminUI() {
        const allColOptions = (catalog.colleges || []).map(c =>
            `<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.stream)}) ${c.hidden ? "[HIDDEN]" : ""}</option>`
        ).join("");
        document.getElementById("adminCourseColSelect").innerHTML = allColOptions;
        document.getElementById("newColStream").innerHTML = (catalog.streams || [])
            .map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join("");

        const dir = document.getElementById("adminCollegeList");
        dir.innerHTML = (catalog.colleges || []).map(c => `
            <div class="dir-card">
                <div class="dir-top">
                    <div>
                        <strong>${esc(c.name)}</strong>
                        <small class="muted-text" style="display:block;margin:0;">${esc(c.stream)} • ${(c.courses || []).length} course(s)</small>
                    </div>
                    <span class="vis-badge ${c.hidden ? "hidden-st" : "shown"}">${c.hidden ? "HIDDEN" : "SHOWN"}</span>
                </div>
                <div class="dir-actions">
                    <button type="button" class="dir-btn toggle-vis-btn" data-id="${esc(c.id)}">
                        ${c.hidden ? "👁️ Show College" : "🙈 Hide College"}
                    </button>
                    <label class="photo-upload-label">
                        📷 Upload New Photo
                        <input type="file" accept="image/*" class="replace-photo-input" data-id="${esc(c.id)}">
                    </label>
                    <button type="button" class="dir-btn danger del-col-btn" data-id="${esc(c.id)}">Delete</button>
                </div>
            </div>
        `).join("");

        dir.querySelectorAll(".toggle-vis-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                const target = catalog.colleges.find(x => x.id === btn.dataset.id);
                if (target) {
                    target.hidden = !target.hidden;
                    persistState();
                    syncAllUI();
                }
            });
        });

        dir.querySelectorAll(".replace-photo-input").forEach(inp => {
            inp.addEventListener("change", e => {
                const file = e.target.files[0];
                const target = catalog.colleges.find(x => x.id === inp.dataset.id);
                if (file && target) {
                    compressImageFile(file, dataUrl => {
                        target.photo = dataUrl;
                        persistState();
                        syncAllUI();
                        alert(`Updated custom photo for ${target.name}!`);
                    });
                }
            });
        });

        dir.querySelectorAll(".del-col-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                if (confirm("Delete this college permanently?")) {
                    catalog.colleges = catalog.colleges.filter(x => x.id !== btn.dataset.id);
                    persistState();
                    syncAllUI();
                }
            });
        });

        renderAdminSelectedCollegeCourses();
    }

    function renderAdminSelectedCollegeCourses() {
        const colId = document.getElementById("adminCourseColSelect").value;
        const col = catalog.colleges.find(c => c.id === colId);
        const listEl = document.getElementById("adminExistingCoursesList");
        if (!col) {
            listEl.innerHTML = "";
            return;
        }
        listEl.innerHTML = (col.courses || []).map((cr, idx) => {
            const { amount, pct } = getDiscountStats(cr.regularTotal, cr.ourTotal);
            return `
                <div class="mini-cr-row">
                    <span><strong>${esc(cr.name)}</strong> • Yr: ${formatINR(cr.yearWiseFee)} | Total: ${formatINR(cr.regularTotal)} | Our: ${formatINR(cr.ourTotal)} (${pct.toFixed(1)}% / ${formatINR(amount)})</span>
                    <button type="button" class="dir-btn danger del-cr-btn" data-idx="${idx}">✕</button>
                </div>
            `;
        }).join("");

        listEl.querySelectorAll(".del-cr-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                col.courses.splice(parseInt(btn.dataset.idx), 1);
                persistState();
                syncAllUI();
            });
        });
    }

    document.getElementById("adminCourseColSelect").addEventListener("change", renderAdminSelectedCollegeCourses);

    function updateAdminCoursePreview() {
        const reg = parseFloat(document.getElementById("newCourseRegTotal").value) || 0;
        const our = parseFloat(document.getElementById("newCourseOurTotal").value) || 0;
        const { amount, pct } = getDiscountStats(reg, our);
        document.getElementById("liveCoursePreviewStrip").textContent =
            `Live Calculation → Discount %: ${pct.toFixed(1)}% OFF  |  Discount Amount: ${formatINR(amount)}`;
    }
    ["newCourseRegTotal", "newCourseOurTotal"].forEach(id => {
        document.getElementById(id).addEventListener("input", updateAdminCoursePreview);
    });

    async function unlockAdminSession() {
        const password = document.getElementById("adminPasswordInput").value.trim();
        if (password === "vasista2026") {
            try {
                const res = await fetch(`${API_BASE}/api/admin/login`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ password })
                });
                const data = await res.json();
                adminToken = data.token || "local-admin-verified";
            } catch {
                adminToken = "local-admin-verified";
            }
            sessionStorage.setItem(TOKEN_KEY, adminToken);
            document.getElementById("adminLockBox").classList.add("hidden");
            document.getElementById("adminWorkspace").classList.remove("hidden");
            refreshAdminUI();
        } else {
            alert("Incorrect Admin Password. Use: vasista2026");
        }
    }

    document.getElementById("adminUnlockBtn").addEventListener("click", unlockAdminSession);
    document.getElementById("adminPasswordInput").addEventListener("keydown", e => {
        if (e.key === "Enter") unlockAdminSession();
    });

    document.getElementById("adminLockBtn").addEventListener("click", () => {
        adminToken = "";
        sessionStorage.removeItem(TOKEN_KEY);
        document.getElementById("adminWorkspace").classList.add("hidden");
        document.getElementById("adminLockBox").classList.remove("hidden");
        document.getElementById("adminPasswordInput").value = "";
    });

    document.querySelectorAll(".swatch-btn").forEach(btn => {
        btn.addEventListener("click", () => {
            catalog.settings.theme = btn.dataset.theme;
            applyThemeAndBranding();
            persistState();
        });
    });

    document.getElementById("addStreamBtn").addEventListener("click", () => {
        const val = document.getElementById("newStreamInput").value.trim();
        if (val && !catalog.streams.includes(val)) {
            catalog.streams.push(val);
            document.getElementById("newStreamInput").value = "";
            persistState();
            syncAllUI();
        }
    });

    document.getElementById("saveSettingsBtn").addEventListener("click", () => {
        catalog.settings.branch1Address = document.getElementById("adminBranch1Addr").value.trim();
        catalog.settings.branch2Address = document.getElementById("adminBranch2Addr").value.trim();
        const waDigits = document.getElementById("adminWhatsappNum").value.replace(/\D/g, "") || "918431825871";
        catalog.settings.whatsappNumber = waDigits;
        catalog.settings.whatsappDisplay = "+" + waDigits.slice(0, 2) + " " + waDigits.slice(2);
        catalog.settings.email = document.getElementById("adminEmailInput").value.trim();
        persistState();
        applyThemeAndBranding();
        alert("Saved Website Style Mode, Office Addresses & WhatsApp API settings!");
    });

    document.getElementById("addCollegeBtn").addEventListener("click", () => {
        const name = document.getElementById("newColName").value.trim();
        const stream = document.getElementById("newColStream").value;
        const location = document.getElementById("newColLocation").value.trim() || "Bengaluru";
        const accreditation = document.getElementById("newColAccred").value.trim() || "UGC / AICTE Approved";
        const isHidden = document.getElementById("newColVisibility").value === "hidden";
        const highlights = document.getElementById("newColHighlights").value.trim() || "Direct management quota seat counseling available.";
        const fileInput = document.getElementById("newColPhotoFile");
        const urlInput = document.getElementById("newColPhotoUrl").value.trim();

        if (!name) return alert("Please enter a college name.");

        const finalizeCreate = (photoSrc) => {
            catalog.colleges.unshift({
                id: "col-" + Date.now(),
                hidden: isHidden,
                name,
                stream,
                location,
                accreditation,
                photo: photoSrc || "https://images.unsplash.com/photo-1562774053-701939374585?auto=format&fit=crop&w=900&q=80",
                highlights,
                admissionDetails: "Contact Jayanagar (560011) or Sanjay Nagar (560094) branch for direct admission guidance.",
                courses: [
                    { name: `${stream} Flagship Program`, duration: "4 Years", yearWiseFee: 100000, regularTotal: 400000, ourTotal: 310000, seatsLeft: 5 }
                ]
            });
            document.getElementById("newColName").value = "";
            document.getElementById("newColPhotoFile").value = "";
            persistState();
            syncAllUI();
            alert(`College "${name}" created (${isHidden ? "Hidden" : "Shown"})!`);
        };

        if (fileInput.files && fileInput.files[0]) {
            compressImageFile(fileInput.files[0], finalizeCreate);
        } else {
            finalizeCreate(urlInput);
        }
    });

    document.getElementById("addCourseBtn").addEventListener("click", () => {
        const colId = document.getElementById("adminCourseColSelect").value;
        const name = document.getElementById("newCourseName").value.trim();
        const duration = document.getElementById("newCourseDuration").value.trim() || "4 Years";
        const yearWiseFee = parseInt(document.getElementById("newCourseYearFee").value);
        const regularTotal = parseInt(document.getElementById("newCourseRegTotal").value);
        const ourTotal = parseInt(document.getElementById("newCourseOurTotal").value);

        if (!name || !yearWiseFee || !regularTotal || !ourTotal) {
            return alert("Please enter Course Name, Year-Wise Fee, Total Package, and Our Total Package.");
        }
        const col = catalog.colleges.find(c => c.id === colId);
        if (col) {
            col.courses.push({ name, duration, yearWiseFee, regularTotal, ourTotal, seatsLeft: 4 });
            document.getElementById("newCourseName").value = "";
            persistState();
            syncAllUI();
            alert(`Added "${name}" to ${col.name}!`);
        }
    });

    function clientParseFeeText(rawText) {
        const lines = rawText.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        const extracted = [];
        lines.forEach(line => {
            const matches = [...line.matchAll(/(?:₹|rs\.?|inr)?\s*(\d[\d,]{3,9})/gi)];
            const nums = matches.map(m => parseInt(m[1].replace(/,/g, ""), 10)).filter(n => n >= 10000);
            if (nums.length) {
                let cleanName = line.replace(/(?:₹|rs\.?|inr)?\s*\d[\d,]{3,9}/gi, "").replace(/[-:|/]+/g, " ").trim();
                if (cleanName.length < 3) cleanName = `Program Option ${extracted.length + 1}`;
                const years = /b\.com|bba|bca|b\.sc/i.test(cleanName) ? 3 : (/mba|pgdm|m\.tech/i.test(cleanName) ? 2 : 4);
                let yearWise, regularTotal, ourTotal;
                if (nums.length >= 3) {
                    const s = nums.slice(0, 3).sort((a, b) => a - b);
                    [yearWise, ourTotal, regularTotal] = s;
                } else if (nums.length === 2) {
                    regularTotal = Math.max(nums[0], nums[1]);
                    ourTotal = Math.min(nums[0], nums[1]);
                    yearWise = Math.round(regularTotal / years);
                } else {
                    regularTotal = nums[0];
                    ourTotal = Math.round((regularTotal * 0.78) / 1000) * 1000;
                    yearWise = Math.round(regularTotal / years);
                }
                extracted.push({ name: cleanName.slice(0, 60), duration: `${years} Years`, yearWiseFee: yearWise, regularTotal, ourTotal, seatsLeft: 4 });
            }
        });
        return extracted;
    }

    document.getElementById("feeImageInput").addEventListener("change", async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const statusBox = document.getElementById("ocrStatusBox");
        const previewList = document.getElementById("ocrPreviewList");
        const applyBtn = document.getElementById("applyOcrBtn");

        statusBox.classList.remove("hidden");
        statusBox.textContent = "⏳ Scanning fee structure image with AI OCR...";
        previewList.innerHTML = "";
        applyBtn.classList.add("hidden");

        try {
            if (typeof Tesseract === "undefined") {
                statusBox.textContent = "⚠️ OCR library still loading from CDN. Wait 3 seconds and select the image again.";
                return;
            }
            const result = await Tesseract.recognize(file, "eng");
            try {
                const res = await fetch(`${API_BASE}/api/parse-fee-text`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ text: result.data.text })
                });
                const parsed = await res.json();
                pendingOcrCourses = parsed.courses || [];
            } catch {
                pendingOcrCourses = clientParseFeeText(result.data.text);
            }

            if (!pendingOcrCourses.length) {
                statusBox.textContent = "⚠️ No numeric fee rows detected. Upload a clearer fee chart image.";
                return;
            }
            statusBox.textContent = `✅ Extracted ${pendingOcrCourses.length} course(s):`;
            previewList.innerHTML = pendingOcrCourses.map(c => {
                const { amount, pct } = getDiscountStats(c.regularTotal, c.ourTotal);
                return `<div class="ocr-item"><strong>${esc(c.name)}</strong> • Yr: ${formatINR(c.yearWiseFee)} | Total: ${formatINR(c.regularTotal)} | Our: ${formatINR(c.ourTotal)} (${pct.toFixed(1)}% / ${formatINR(amount)})</div>`;
            }).join("");
            applyBtn.classList.remove("hidden");
        } catch {
            statusBox.textContent = "❌ OCR scan failed. Please try a high-contrast PNG/JPG.";
        }
    });

    document.getElementById("applyOcrBtn").addEventListener("click", () => {
        const colId = document.getElementById("adminCourseColSelect").value;
        const col = catalog.colleges.find(c => c.id === colId);
        if (col && pendingOcrCourses.length) {
            col.courses = pendingOcrCourses;
            persistState();
            syncAllUI();
            alert(`Auto-updated ${col.name} with scanned course fees!`);
            document.getElementById("applyOcrBtn").classList.add("hidden");
        }
    });

    // 8. BOTTOM-RIGHT FLOATING AI CHATBOT (WITH OFFLINE FALLBACK)
    const chatPopup = document.getElementById("chatWindow");
    const chatMessages = document.getElementById("chatMessages");

    document.getElementById("chatLauncherBtn").addEventListener("click", () => chatPopup.classList.toggle("hidden"));
    document.getElementById("chatCloseBtn").addEventListener("click", () => chatPopup.classList.add("hidden"));

    function localChatFallback(text) {
        const q = text.toLowerCase();
        if (q.includes("office") || q.includes("address") || q.includes("jayanagar") || q.includes("sanjay")) {
            return `📍 <strong>1. ${esc(catalog.settings.branch1Name)}:</strong> ${esc(catalog.settings.branch1Address)}<br><br>📍 <strong>2. ${esc(catalog.settings.branch2Name)}:</strong> ${esc(catalog.settings.branch2Address)}`;
        }
        const cols = getVisibleColleges().filter(c => q.includes(c.stream.toLowerCase()) || c.name.toLowerCase().includes(q));
        if (cols.length) {
            return "🎓 Active colleges:<ul>" + cols.map(c => `<li><strong>${esc(c.name)}</strong> (${esc(c.stream)})</li>`).join("") + "</ul>Click any card for full fee structures!";
        }
        return `👋 Ask me about Engineering, Medical, Commerce, Management courses, or WhatsApp us at <strong>${esc(catalog.settings.whatsappDisplay)}</strong>.`;
    }

    async function sendChat(text) {
        if (!text.trim()) return;
        chatMessages.innerHTML += `<div class="chat-msg user">${esc(text)}</div>`;
        chatMessages.scrollTop = chatMessages.scrollHeight;

        let replyHtml = "";
        try {
            const res = await fetch(`${API_BASE}/api/chat`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ message: text, catalog })
            });
            const data = await res.json();
            replyHtml = data.reply;
        } catch {
            replyHtml = localChatFallback(text);
        }
        chatMessages.innerHTML += `<div class="chat-msg bot">${replyHtml}</div>`;
        chatMessages.scrollTop = chatMessages.scrollHeight;
    }

    document.getElementById("chatForm").addEventListener("submit", e => {
        e.preventDefault();
        const inp = document.getElementById("chatInput");
        sendChat(inp.value);
        inp.value = "";
    });

    document.querySelectorAll(".c-chip").forEach(chip => {
        chip.addEventListener("click", () => sendChat(chip.dataset.q));
    });

    function syncAllUI() {
        applyThemeAndBranding();
        renderStreamMenu();
        renderCollegeGrid();
        populatePresetDropdowns();
        refreshAdminUI();
    }

    syncAllUI();
});




// === BEGIN VASISTA_FULL_SYNC_V5 ===
(function () {
    if (window.__VASISTA_SYNC_ENGINE_INSTALLED__) return;
    window.__VASISTA_SYNC_ENGINE_INSTALLED__ = true;

    let isApplyingState = false;
    let syncChannel = null;
    try {
        syncChannel = new BroadcastChannel("vasista_portal_sync_v5");
    } catch (_) {}

    function fmtINR(v) {
        return "₹" + Math.round(Number(v) || 0).toLocaleString("en-IN");
    }

    function esc(s) {
        return String(s || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function numVal(v, fallback) {
        if (v === null || v === undefined || v === "") return fallback;
        const cleaned = String(v).replace(/,/g, "").replace(/₹/g, "").trim();
        const n = Number(cleaned);
        return Number.isFinite(n) ? n : fallback;
    }

    function parseYears(c) {
        for (const k of ["duration_years", "years"]) {
            const y = parseInt(c[k], 10);
            if (y >= 1 && y <= 6) return y;
        }
        const m = String(c.duration || "4").match(/(\d+)/);
        if (m) {
            const y = parseInt(m[1], 10);
            if (y >= 1 && y <= 6) return y;
        }
        return 4;
    }

    // Identical normalization logic to app.py so every view sees exact matching fields
    function normalizeCourse(rawC, idx, defaultStream) {
        const c = Object.assign({}, rawC || {});
        const years = parseYears(c);
        const name = String(c.name || c.course_name || c.branch || c.title || `Course ${idx + 1}`).trim();
        const stream = String(c.stream || c.category || defaultStream || "Engineering & Technology").trim();
        const quotaType = String(c.quota_type || "Management Quota (2026-27 Structure)").trim();

        let yrRaw = numVal(c.year_wise_fee, -1);
        if (yrRaw < 0) yrRaw = numVal(c.annual_fee, -1);
        if (yrRaw < 0) yrRaw = numVal(c.fee, -1);
        if (yrRaw < 0) yrRaw = numVal(c.yearly_fee, -1);

        let totRaw = numVal(c.total_package, -1);
        if (totRaw < 0) totRaw = numVal(c.regular_fee, -1);
        if (totRaw < 0) totRaw = numVal(c.package_fee, -1);

        let yrFee = 0;
        let totPkg = 0;
        if (yrRaw >= 0 && totRaw < 0) {
            yrFee = Math.round(yrRaw);
            totPkg = yrFee * years;
        } else if (totRaw >= 0 && yrRaw < 0) {
            totPkg = Math.round(totRaw);
            yrFee = Math.round(totPkg / years);
        } else if (yrRaw >= 0 && totRaw >= 0) {
            yrFee = Math.round(yrRaw);
            totPkg = totRaw > 0 ? Math.round(totRaw) : (yrFee * years);
        }

        let ourTotRaw = numVal(c.our_total_package, -1);
        if (ourTotRaw < 0) ourTotRaw = numVal(c.our_fee, -1);
        if (ourTotRaw < 0) ourTotRaw = numVal(c.discounted_fee, -1);
        if (ourTotRaw < 0) ourTotRaw = numVal(c.offer_fee, -1);

        let ourYrRaw = numVal(c.our_year_wise_fee, -1);
        if (ourYrRaw < 0) ourYrRaw = numVal(c.our_annual_fee, -1);

        let ourPkg = totPkg;
        let ourYr = yrFee;
        if (ourTotRaw >= 0) {
            ourPkg = Math.round(ourTotRaw);
            ourYr = Math.round(ourPkg / years);
        } else if (ourYrRaw >= 0) {
            ourYr = Math.round(ourYrRaw);
            ourPkg = ourYr * years;
        }

        const discAmt = Math.max(0, totPkg - ourPkg);
        const discPct = totPkg > 0 ? Math.round((discAmt / totPkg) * 1000) / 10 : 0;

        return Object.assign(c, {
            id: String(c.id || `crs_${idx}_${Date.now()}`),
            name,
            course_name: name,
            branch: name,
            stream,
            category: stream,
            quota_type: quotaType,
            duration: `${years} Years`,
            duration_years: years,
            years,
            year_wise_fee: yrFee,
            annual_fee: yrFee,
            fee: yrFee,
            yearly_fee: yrFee,
            total_package: totPkg,
            regular_fee: totPkg,
            package_fee: totPkg,
            our_total_package: ourPkg,
            our_fee: ourPkg,
            discounted_fee: ourPkg,
            offer_fee: ourPkg,
            our_year_wise_fee: ourYr,
            our_annual_fee: ourYr,
            discount_pct: discPct,
            discount_percent: discPct,
            discount_amount: discAmt,
            eligibility: String(c.eligibility || "10+2 PCM (Min 45%) | Management Quota").trim(),
            notes: String(c.notes || "").trim()
        });
    }

    function normalizeState(rawState) {
        const st = Object.assign({ academic_year: "2027-28", colleges: [], audit_logs: [] }, rawState || {});
        st.academic_year = "2027-28";
        if (!Array.isArray(st.colleges)) st.colleges = []; /* VASISTA_HIDE_FILTER_V7 */ st.colleges = st.colleges.filter(c => c && !c.hidden).map(c => Object.assign({}, c, { courses: (Array.isArray(c.courses) ? c.courses : []).filter(crs => crs && !crs.hidden) }));
        st.colleges = st.colleges.map((col, idx) => {
            const c = Object.assign({}, col || {});
            const stream = String(c.stream || c.category || "Engineering & Technology").trim();
            const img = String(c.image_url || c.photo || "").trim();
            c.id = String(c.id || `col_${idx + 1}`);
            c.name = String(c.name || `College ${idx + 1}`).trim();
            c.stream = stream;
            c.category = stream;
            c.academic_year = "2027-28";
            if (img) {
                c.image_url = img;
                c.photo = img;
            }
            const rawCourses = Array.isArray(c.courses) ? c.courses : [];
            c.courses = rawCourses.map((rc, rIdx) => normalizeCourse(rc, rIdx, stream));
            return c;
        });
        return st;
    }

    // Two-way field editor helper (used by both Unified Admin Course Editor & OCR Editor)
    function applyCourseFieldChange(course, field, rawValue) {
        const years = parseYears(course);
        if (["name", "stream", "quota_type", "eligibility", "notes"].includes(field)) {
            course[field] = rawValue;
            return normalizeCourse(course, 0, course.stream);
        }

        const num = Math.max(0, Number(rawValue) || 0);
        if (field === "duration_years") {
            const ny = Math.max(1, Math.min(6, Math.round(num) || 1));
            course.duration_years = ny;
            course.years = ny;
            course.duration = `${ny} Years`;
            course.total_package = course.year_wise_fee * ny;
            course.our_total_package = course.our_year_wise_fee * ny;
        } else if (field === "year_wise_fee") {
            const yr = Math.round(num);
            const wasUnDiscounted = course.our_total_package === course.total_package;
            course.year_wise_fee = yr;
            course.total_package = yr * years;
            if (wasUnDiscounted) {
                course.our_total_package = course.total_package;
                course.our_year_wise_fee = yr;
            }
        } else if (field === "total_package") {
            const tot = Math.round(num);
            const wasUnDiscounted = course.our_total_package === course.total_package;
            course.total_package = tot;
            course.year_wise_fee = Math.round(tot / years);
            if (wasUnDiscounted) {
                course.our_total_package = tot;
                course.our_year_wise_fee = course.year_wise_fee;
            }
        } else if (field === "our_year_wise_fee") {
            const ourYr = Math.round(num);
            course.our_year_wise_fee = ourYr;
            course.our_total_package = ourYr * years;
        } else if (field === "our_total_package") {
            const ourTot = Math.round(num);
            course.our_total_package = ourTot;
            course.our_year_wise_fee = Math.round(ourTot / years);
        } else if (field === "discount_pct") {
            const pct = Math.max(0, Math.min(100, num));
            const discAmt = Math.round(course.total_package * (pct / 100));
            course.our_total_package = Math.max(0, course.total_package - discAmt);
            course.our_year_wise_fee = Math.round(course.our_total_package / years);
        } else if (field === "discount_amount") {
            const damt = Math.max(0, Math.min(course.total_package, Math.round(num)));
            course.our_total_package = Math.max(0, course.total_package - damt);
            course.our_year_wise_fee = Math.round(course.our_total_package / years);
        }

        return normalizeCourse(course, 0, course.stream);
    }

    const VasistaSync = {
        state: null,

        applyStateEverywhere(rawState, opts = {}) {
            if (isApplyingState) return;
            isApplyingState = true;
            try {
                const norm = normalizeState(rawState);
                this.state = norm;

                // Update all global state references used across native app.js
                window.PORTAL_STATE = norm;
                window.portalState = norm;
                window.state = norm;
                if (Array.isArray(window.colleges)) {
                    window.colleges.splice(0, window.colleges.length, ...norm.colleges);
                }

                // Sync any localStorage state keys so stale cache never overrides backend
                try {
                    Object.keys(localStorage).forEach(k => {
                        const v = localStorage.getItem(k);
                        if (v && v.startsWith("{") && v.includes('"colleges"')) {
                            localStorage.setItem(k, JSON.stringify(norm));
                        }
                    });
                } catch (_) {}

                // Re-render native User Dashboard & Admin Panel views if functions exist
                const nativeRenderers = [
                    "renderAll",
                    "renderColleges",
                    "renderUserDashboard",
                    "renderAdminColleges",
                    "renderAdminDashboard",
                    "updateDashboard",
                    "renderPortal"
                ];
                for (const fnName of nativeRenderers) {
                    if (typeof window[fnName] === "function") {
                        try { window[fnName](norm); } catch (_) {}
                    }
                }

                // Refresh our custom Admin & User UI modules
                enhanceUserCollegeCards(norm.colleges);
                refreshUnifiedAdminEditor(norm.colleges, opts.selectCollegeId);
                refreshOcrCollegeDropdown(norm.colleges, opts.selectCollegeId);

                // Broadcast to other open tabs
                if (!opts.fromBroadcast) {
                    if (syncChannel) {
                        try { syncChannel.postMessage({ type: "STATE_UPDATED", state: norm, selectCollegeId: opts.selectCollegeId }); } catch (_) {}
                    }
                    try {
                        localStorage.setItem("vasista_sync_ping_v5", JSON.stringify({ ts: Date.now(), selectCollegeId: opts.selectCollegeId || "" }));
                    } catch (_) {}
                }
            } finally {
                isApplyingState = false;
            }
        },

        async pullFromServer(opts = {}) {
            try {
                const r = await originalFetch(`/api/sync/state?_ts=${Date.now()}`, { cache: "no-store" });
                if (r.ok && (r.headers.get("content-type") || "").includes("json")) {
                    const d = await r.json();
                    if (d && d.ok && d.state) {
                        this.applyStateEverywhere(d.state, opts);
                        return d.state;
                    }
                }
            } catch (_) {}

            try {
                const r2 = await originalFetch(`/api/state?_ts=${Date.now()}`, { cache: "no-store" });
                if (r2.ok && (r2.headers.get("content-type") || "").includes("json")) {
                    const d2 = await r2.json();
                    const st = d2.state || d2;
                    if (st && Array.isArray(st.colleges)) {
                        this.applyStateEverywhere(st, opts);
                        return st;
                    }
                }
            } catch (_) {}
            return this.state;
        }
    };
    window.VasistaSync = VasistaSync;

    // Intercept fetch() so native /api/state & /api/admin/* calls stay normalized & synced
    const originalFetch = window.fetch.bind(window);
    window.fetch = async function (input, init) {
        const url = typeof input === "string" ? input : (input && input.url ? input.url : "");
        const method = ((init && init.method) || (typeof input !== "string" && input && input.method) || "GET").toUpperCase();

        let finalInput = input;
        let finalInit = init;
        if (url.includes("/api/state") && method === "GET") {
            const sep = url.includes("?") ? "&" : "?";
            finalInput = `${url}${sep}_ts=${Date.now()}`;
            finalInit = Object.assign({}, init || {}, { cache: "no-store" });
        }

        const response = await originalFetch(finalInput, finalInit);

        try {
            if (url.includes("/api/") && response.ok && (response.headers.get("content-type") || "").includes("json")) {
                const clone = response.clone();
                clone.json().then(data => {
                    if (!data) return;
                    const st = Array.isArray(data.colleges) ? data : (data.state && Array.isArray(data.state.colleges) ? data.state : null);
                    if (st) {
                        VasistaSync.applyStateEverywhere(st, { selectCollegeId: data.college && data.college.id });
                    } else if (method !== "GET" && (url.includes("/api/admin/") || url.includes("/api/state"))) {
                        VasistaSync.pullFromServer();
                    }
                }).catch(() => {});
            }
        } catch (_) {}

        return response;
    };

    if (syncChannel) {
        syncChannel.onmessage = (ev) => {
            if (ev.data && ev.data.type === "STATE_UPDATED" && ev.data.state) {
                VasistaSync.applyStateEverywhere(ev.data.state, { fromBroadcast: true, selectCollegeId: ev.data.selectCollegeId });
            }
        };
    }
    window.addEventListener("storage", (e) => {
        if (e.key === "vasista_sync_ping_v5") {
            VasistaSync.pullFromServer({ fromBroadcast: true });
        }
    });

    // -----------------------------------------------------------------
    // USER DASHBOARD CAMPUS PHOTO & LIVE PRICE ENHANCER
    // -----------------------------------------------------------------
    function enhanceUserCollegeCards(colleges) {
        if (!Array.isArray(colleges) || !colleges.length) return;
        document.querySelectorAll(".college-card, .card, [data-college-id]").forEach(card => {
            if (card.closest("#vasistaUnifiedCourseEditor") || card.closest("#vasistaOcrStudioPanel")) return;
            const titleEl = card.querySelector("h2, h3, h4, .college-name, .card-title");
            if (!titleEl) return;
            const tText = (titleEl.textContent || "").trim().toLowerCase();
            const match = colleges.find(c =>
                (c.short_name && tText.includes(c.short_name.toLowerCase())) ||
                tText.includes((c.name || "").split("—")[0].trim().toLowerCase())
            );
            if (!match) return;

            if (!card.querySelector(".vasista-campus-banner") && !card.querySelector("img") && (match.image_url || match.photo)) {
                const wrap = document.createElement("div");
                wrap.className = "vasista-campus-banner";
                wrap.style.cssText = "width:100%;height:175px;overflow:hidden;border-radius:10px;margin-bottom:12px;position:relative;background:#0f172a;";
                wrap.innerHTML = `
                    <img src="${esc(match.image_url || match.photo)}" alt="${esc(match.name)}"
                         style="width:100%;height:100%;object-fit:cover;display:block;"
                         onerror="this.style.display='none'">
                    <span style="position:absolute;top:10px;right:10px;background:rgba(15,23,42,0.86);color:#38bdf8;padding:4px 10px;border-radius:999px;font-size:0.72rem;font-weight:700;border:1px solid rgba(56,189,248,0.4);">
                        2027-28 Admissions • Mgmt Quota
                    </span>
                `;
                card.insertBefore(wrap, card.firstChild);
            }
        });
    }

    // -----------------------------------------------------------------
    // ADMIN PANEL VISIBILITY CHECK (STRICTLY ADMIN ONLY)
    // -----------------------------------------------------------------
    function isVisible(el) {
        if (!el) return false;
        const st = window.getComputedStyle(el);
        return st.display !== "none" && st.visibility !== "hidden" && el.offsetParent !== null;
    }

    function findAdminContainer() {
        const selectors = [
            "#adminPanel", "#adminDashboard", "#adminView",
            ".admin-panel", ".admin-dashboard", ".admin-studio",
            "[data-view='admin']", "[data-role-view='admin']"
        ];
        for (const s of selectors) {
            const el = document.querySelector(s);
            if (isVisible(el)) return el;
        }
        const markers = Array.from(document.querySelectorAll("h1, h2, h3, h4, .section-title, .card-title"))
            .filter(el => isVisible(el) && /\b(admin\s*(panel|dashboard|studio|console)|audit\s*logs?|role[\s-]*based|rbac|manage\s*colleges)\b/i.test(el.textContent || ""));
        if (markers.length) {
            const box = markers[0].closest("section, .tab-pane, .view-section, .dashboard-section, .container, main");
            if (box && isVisible(box)) return box;
        }
        return null;
    }

    // -----------------------------------------------------------------
    // UNIFIED ADMIN COURSE, OCR & OFFER PRICE SYNC EDITOR
    // -----------------------------------------------------------------
    let activeEditorCollege = null;

    function renderUnifiedCourseCards() {
        const host = document.getElementById("vsUnifiedCourseCards");
        if (!host || !activeEditorCollege) return;

        document.getElementById("vsEdColName").value = activeEditorCollege.name || "";
        document.getElementById("vsEdColStream").value = activeEditorCollege.stream || "Engineering & Technology";
        document.getElementById("vsEdColLoc").value = activeEditorCollege.location || "";
        document.getElementById("vsEdColPhoto").value = activeEditorCollege.image_url || activeEditorCollege.photo || "";
        document.getElementById("vsEdColPlacement").value = activeEditorCollege.placement_highlight || "";
        const prev = document.getElementById("vsEdPhotoPreview");
        if (prev) prev.src = activeEditorCollege.image_url || activeEditorCollege.photo || "";

        const courses = activeEditorCollege.courses || [];
        host.innerHTML = courses.map((rawC, idx) => {
            const c = normalizeCourse(rawC, idx, activeEditorCollege.stream);
            courses[idx] = c;
            return `
                <div class="vs-course-card" data-vs-card="${idx}">
                    <div class="vs-course-card-head">
                        <strong style="color:#38bdf8;font-size:0.86rem;">Course #${idx + 1}: ${esc(c.name)}</strong>
                        <div style="display:flex;gap:6px;">
                            <button type="button" class="vs-btn vs-btn-ghost vs-btn-sm" data-vs-dup="${idx}">⧉ Duplicate</button>
                            <button type="button" class="vs-btn vs-btn-danger vs-btn-sm" data-vs-del="${idx}">✕ Remove</button>
                        </div>
                    </div>
                    <div class="vs-edit-grid">
                        <div style="grid-column: span 2;">
                            <label>Course / Branch Name</label>
                            <input type="text" data-cidx="${idx}" data-field="name" value="${esc(c.name)}">
                        </div>
                        <div>
                            <label>Stream / Department</label>
                            <input type="text" data-cidx="${idx}" data-field="stream" value="${esc(c.stream)}">
                        </div>
                        <div>
                            <label>Quota Category</label>
                            <input type="text" data-cidx="${idx}" data-field="quota_type" value="${esc(c.quota_type)}">
                        </div>
                        <div>
                            <label>Duration (Years)</label>
                            <input type="number" min="1" max="6" data-cidx="${idx}" data-field="duration_years" value="${c.duration_years}">
                        </div>
                        <div>
                            <label>Base Year-Wise Fee (₹/yr)</label>
                            <input type="number" min="0" step="5000" data-cidx="${idx}" data-field="year_wise_fee" value="${c.year_wise_fee}">
                        </div>
                        <div>
                            <label>Base Total Package (₹)</label>
                            <input type="number" min="0" step="5000" data-cidx="${idx}" data-field="total_package" value="${c.total_package}">
                        </div>
                        <div>
                            <label style="color:#38bdf8;">Our Offer / Yr (₹/yr)</label>
                            <input type="number" min="0" step="5000" data-cidx="${idx}" data-field="our_year_wise_fee" value="${c.our_year_wise_fee}" style="border-color:#38bdf8;">
                        </div>
                        <div>
                            <label style="color:#34d399;">Our Total Package (₹)</label>
                            <input type="number" min="0" step="5000" data-cidx="${idx}" data-field="our_total_package" value="${c.our_total_package}" style="border-color:#10b981;font-weight:700;">
                        </div>
                        <div>
                            <label>Discount (%)</label>
                            <input type="number" min="0" max="100" step="0.1" data-cidx="${idx}" data-field="discount_pct" value="${c.discount_pct}">
                        </div>
                        <div>
                            <label>Discount Amount (₹)</label>
                            <input type="number" min="0" step="5000" data-cidx="${idx}" data-field="discount_amount" value="${c.discount_amount}">
                        </div>
                        <div>
                            <label>Eligibility</label>
                            <input type="text" data-cidx="${idx}" data-field="eligibility" value="${esc(c.eligibility)}">
                        </div>
                        <div style="grid-column: span 2;">
                            <label>Fee Notes / Remarks</label>
                            <input type="text" data-cidx="${idx}" data-field="notes" value="${esc(c.notes)}">
                        </div>
                    </div>
                </div>
            `;
        }).join("");

        host.querySelectorAll("input").forEach(inp => {
            inp.addEventListener("input", (e) => {
                const i = parseInt(e.target.dataset.cidx, 10);
                const field = e.target.dataset.field;
                const updated = applyCourseFieldChange(activeEditorCollege.courses[i], field, e.target.value);
                activeEditorCollege.courses[i] = updated;

                // Update sibling inputs in place without losing cursor focus
                const card = host.querySelector(`.vs-course-card[data-vs-card="${i}"]`);
                if (card) {
                    const titleStrong = card.querySelector(".vs-course-card-head strong");
                    if (titleStrong) titleStrong.textContent = `Course #${i + 1}: ${updated.name}`;
                    const syncFields = [
                        "duration_years", "year_wise_fee", "total_package",
                        "our_year_wise_fee", "our_total_package", "discount_pct", "discount_amount"
                    ];
                    syncFields.forEach(sf => {
                        if (sf === field) return;
                        const targetInp = card.querySelector(`input[data-field="${sf}"]`);
                        if (targetInp) targetInp.value = updated[sf];
                    });
                }
            });
        });

        host.querySelectorAll("button[data-vs-dup]").forEach(btn => {
            btn.addEventListener("click", (e) => {
                const i = parseInt(e.target.dataset.vsDup, 10);
                const copy = JSON.parse(JSON.stringify(activeEditorCollege.courses[i]));
                copy.id = `crs_copy_${Date.now()}`;
                copy.name = `${copy.name} (Copy)`;
                activeEditorCollege.courses.splice(i + 1, 0, normalizeCourse(copy, i + 1, activeEditorCollege.stream));
                renderUnifiedCourseCards();
            });
        });

        host.querySelectorAll("button[data-vs-del]").forEach(btn => {
            btn.addEventListener("click", (e) => {
                const i = parseInt(e.target.dataset.vsDel, 10);
                activeEditorCollege.courses.splice(i, 1);
                renderUnifiedCourseCards();
            });
        });
    }

    function refreshUnifiedAdminEditor(colleges, preferredCollegeId) {
        const sel = document.getElementById("vsEdCollegeSelect");
        if (!sel || !Array.isArray(colleges) || !colleges.length) return;
        const targetId = preferredCollegeId || sel.value || String(colleges[0].id);

        sel.innerHTML = colleges.map(c =>
            `<option value="${esc(c.id)}">${esc(c.name)} (${(c.courses || []).length} courses)</option>`
        ).join("") + `<option value="__new__">+ Add / Create New College...</option>`;

        if (targetId === "__new__" || colleges.some(c => String(c.id) === String(targetId))) {
            sel.value = String(targetId);
        } else {
            sel.value = String(colleges[0].id);
        }

        const chosen = colleges.find(c => String(c.id) === String(sel.value)) || colleges[0];
        if (chosen) {
            activeEditorCollege = JSON.parse(JSON.stringify(chosen));
            renderUnifiedCourseCards();
        }
    }

    // -----------------------------------------------------------------
    // ADMIN OCR STUDIO (STRICTLY ADMIN ONLY + SYNCED WITH ALL COURSES)
    // -----------------------------------------------------------------
    const ocrDraft = {
        collegeId: "",
        collegeMeta: { name: "", stream: "Engineering & Technology", location: "Bengaluru, Karnataka", rating: 4.5 },
        feeMode: "year_wise",
        mergeMode: "merge",
        courses: []
    };

    function refreshOcrCollegeDropdown(colleges, preferredCollegeId) {
        const sel = document.getElementById("vsOcrCollegeSelect");
        if (!sel || !Array.isArray(colleges)) return;
        const prev = preferredCollegeId || sel.value;
        sel.innerHTML = colleges.map(c =>
            `<option value="${esc(c.id)}">${esc(c.name)} (${(c.courses || []).length} courses)</option>`
        ).join("") + `<option value="__new__">+ Add / Create New College...</option>`;

        if (prev && (prev === "__new__" || colleges.some(c => String(c.id) === String(prev)))) {
            sel.value = String(prev);
        } else if (colleges.length) {
            sel.value = String(colleges[0].id);
        }
        ocrDraft.collegeId = sel.value;
        const match = colleges.find(c => String(c.id) === String(sel.value));
        if (match) {
            ocrDraft.collegeMeta = {
                name: match.name || "",
                stream: match.stream || "Engineering & Technology",
                location: match.location || "Bengaluru, Karnataka",
                rating: match.rating || 4.5
            };
        }
    }

    function renderOcrReviewCards() {
        const panel = document.getElementById("vsOcrReviewPanel");
        const cardsHost = document.getElementById("vsOcrCards");
        const prevBody = document.getElementById("vsOcrPreviewBody");
        if (!panel || !cardsHost) return;
        panel.style.display = "block";

        cardsHost.innerHTML = ocrDraft.courses.map((rawC, idx) => {
            const c = normalizeCourse(rawC, idx, ocrDraft.collegeMeta.stream);
            ocrDraft.courses[idx] = c;
            return `
                <div class="vs-course-card" data-ocr-card="${idx}">
                    <div class="vs-course-card-head">
                        <strong style="color:#38bdf8;font-size:0.85rem;">OCR Course #${idx + 1}: ${esc(c.name)}</strong>
                        <div style="display:flex;gap:6px;">
                            <button type="button" class="vs-btn vs-btn-ghost vs-btn-sm" data-ocr-dup="${idx}">⧉ Duplicate</button>
                            <button type="button" class="vs-btn vs-btn-danger vs-btn-sm" data-ocr-del="${idx}">✕ Remove</button>
                        </div>
                    </div>
                    <div class="vs-edit-grid">
                        <div style="grid-column: span 2;">
                            <label>Course / Branch Name</label>
                            <input type="text" data-oidx="${idx}" data-field="name" value="${esc(c.name)}">
                        </div>
                        <div>
                            <label>Stream</label>
                            <input type="text" data-oidx="${idx}" data-field="stream" value="${esc(c.stream)}">
                        </div>
                        <div>
                            <label>Duration (Years)</label>
                            <input type="number" min="1" max="6" data-oidx="${idx}" data-field="duration_years" value="${c.duration_years}">
                        </div>
                        <div>
                            <label>Base Year-Wise Fee (₹/yr)</label>
                            <input type="number" min="0" step="5000" data-oidx="${idx}" data-field="year_wise_fee" value="${c.year_wise_fee}">
                        </div>
                        <div>
                            <label>Base Total Package (₹)</label>
                            <input type="number" min="0" step="5000" data-oidx="${idx}" data-field="total_package" value="${c.total_package}">
                        </div>
                        <div>
                            <label style="color:#38bdf8;">Our Offer / Yr (₹/yr)</label>
                            <input type="number" min="0" step="5000" data-oidx="${idx}" data-field="our_year_wise_fee" value="${c.our_year_wise_fee}" style="border-color:#38bdf8;">
                        </div>
                        <div>
                            <label style="color:#34d399;">Our Total Package (₹)</label>
                            <input type="number" min="0" step="5000" data-oidx="${idx}" data-field="our_total_package" value="${c.our_total_package}" style="border-color:#10b981;font-weight:700;">
                        </div>
                        <div>
                            <label>Discount (%)</label>
                            <input type="number" min="0" max="100" step="0.1" data-oidx="${idx}" data-field="discount_pct" value="${c.discount_pct}">
                        </div>
                        <div>
                            <label>Discount Amount (₹)</label>
                            <input type="number" min="0" step="5000" data-oidx="${idx}" data-field="discount_amount" value="${c.discount_amount}">
                        </div>
                        <div>
                            <label>Eligibility</label>
                            <input type="text" data-oidx="${idx}" data-field="eligibility" value="${esc(c.eligibility)}">
                        </div>
                        <div>
                            <label>Notes</label>
                            <input type="text" data-oidx="${idx}" data-field="notes" value="${esc(c.notes)}">
                        </div>
                    </div>
                </div>
            `;
        }).join("");

        const updatePreviewTable = () => {
            if (!prevBody) return;
            prevBody.innerHTML = ocrDraft.courses.map(c => `
                <tr>
                    <td><strong>${esc(c.name)}</strong> (${c.duration_years} Yrs)</td>
                    <td>${fmtINR(c.year_wise_fee)}/yr</td>
                    <td><s>${fmtINR(c.total_package)}</s></td>
                    <td><strong style="color:#38bdf8;">${fmtINR(c.our_total_package)}</strong></td>
                    <td><span class="vs-badge">${c.discount_pct}% OFF</span></td>
                </tr>
            `).join("");
        };
        updatePreviewTable();

        cardsHost.querySelectorAll("input").forEach(inp => {
            inp.addEventListener("input", (e) => {
                const i = parseInt(e.target.dataset.oidx, 10);
                const field = e.target.dataset.field;
                const updated = applyCourseFieldChange(ocrDraft.courses[i], field, e.target.value);
                ocrDraft.courses[i] = updated;
                const card = cardsHost.querySelector(`.vs-course-card[data-ocr-card="${i}"]`);
                if (card) {
                    const head = card.querySelector(".vs-course-card-head strong");
                    if (head) head.textContent = `OCR Course #${i + 1}: ${updated.name}`;
                    ["duration_years", "year_wise_fee", "total_package", "our_year_wise_fee", "our_total_package", "discount_pct", "discount_amount"].forEach(sf => {
                        if (sf === field) return;
                        const ti = card.querySelector(`input[data-field="${sf}"]`);
                        if (ti) ti.value = updated[sf];
                    });
                }
                updatePreviewTable();
            });
        });

        cardsHost.querySelectorAll("button[data-ocr-dup]").forEach(btn => {
            btn.addEventListener("click", (e) => {
                const i = parseInt(e.target.dataset.ocrDup, 10);
                const copy = JSON.parse(JSON.stringify(ocrDraft.courses[i]));
                copy.id = `ocr_copy_${Date.now()}`;
                copy.name = `${copy.name} (Copy)`;
                ocrDraft.courses.splice(i + 1, 0, normalizeCourse(copy, i + 1, ocrDraft.collegeMeta.stream));
                renderOcrReviewCards();
            });
        });

        cardsHost.querySelectorAll("button[data-ocr-del]").forEach(btn => {
            btn.addEventListener("click", (e) => {
                const i = parseInt(e.target.dataset.ocrDel, 10);
                ocrDraft.courses.splice(i, 1);
                renderOcrReviewCards();
            });
        });
    }

    async function loadScriptUrl(src) {
        return new Promise((resolve, reject) => {
            const s = document.createElement("script");
            s.src = src;
            s.onload = resolve;
            s.onerror = reject;
            document.head.appendChild(s);
        });
    }

    async function runOcrExtraction() {
        const statusEl = document.getElementById("vsOcrStatus");
        const fileInp = document.getElementById("vsOcrFileInput");
        const rawInp = document.getElementById("vsOcrRawText");
        const sel = document.getElementById("vsOcrCollegeSelect");
        const btn = document.getElementById("vsOcrExtractBtn");

        if (sel) ocrDraft.collegeId = sel.value;
        let text = (rawInp ? rawInp.value : "").trim();
        const file = fileInp && fileInp.files ? fileInp.files[0] : null;

        if (!file && !text) {
            if (statusEl) statusEl.textContent = "⚠️ Select a fee image or paste fee lines first.";
            return;
        }

        if (btn) btn.disabled = true;
        try {
            if (file) {
                if (statusEl) statusEl.textContent = "⏳ Reading image via OCR...";
                if (!window.Tesseract) {
                    try { await loadScriptUrl("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js"); }
                    catch (_) { await loadScriptUrl("https://unpkg.com/tesseract.js@5/dist/tesseract.min.js"); }
                }
                const res = await window.Tesseract.recognize(file, "eng", {
                    logger: m => {
                        if (statusEl && m.status === "recognizing text") {
                            statusEl.textContent = `⏳ Scanning fee screenshot: ${Math.round((m.progress || 0) * 100)}%`;
                        }
                    }
                });
                text = (res?.data?.text || "").trim();
                if (rawInp) rawInp.value = text;
            }

            const resp = await originalFetch("/api/admin/ocr/preview", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ college_id: ocrDraft.collegeId, raw_text: text })
            });
            const data = await resp.json();
            ocrDraft.courses = (data && Array.isArray(data.courses) && data.courses.length)
                ? data.courses.map((c, i) => normalizeCourse(c, i, ocrDraft.collegeMeta.stream))
                : [normalizeCourse({ name: "Extracted B.E. Program", duration_years: 4, year_wise_fee: 500000, our_total_package: 2000000 }, 0, ocrDraft.collegeMeta.stream)];

            renderOcrReviewCards();
            if (statusEl) statusEl.textContent = `✅ Extracted ${ocrDraft.courses.length} course(s). Edit any field below and click Publish & Sync.`;
        } catch (err) {
            if (statusEl) statusEl.textContent = "❌ " + (err.message || "OCR extraction failed.");
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    function mountAdminSyncTools() {
        const adminHost = findAdminContainer();
        let editorBox = document.getElementById("vasistaUnifiedCourseEditor");
        let ocrBox = document.getElementById("vasistaOcrStudioPanel");

        // Strictly remove both Admin tools when viewing the User Dashboard
        if (!adminHost) {
            if (editorBox) editorBox.remove();
            if (ocrBox) ocrBox.remove();
            return;
        }

        const colleges = (VasistaSync.state && VasistaSync.state.colleges) || [];

        if (!editorBox) {
            editorBox = document.createElement("section");
            editorBox.id = "vasistaUnifiedCourseEditor";
            editorBox.className = "vs-sync-panel";
            editorBox.innerHTML = `
                <div class="vs-sync-header">
                    <div>
                        <h3 style="margin:0;">🔄 Unified Admin Course, Fee & Our Package Sync Studio (2027-28)</h3>
                        <small style="opacity:0.85;">Single source of truth: edits here or in OCR sync automatically across <strong>User Dashboard</strong>, <strong>Admin Panel</strong>, and <strong>OCR Extractor</strong>.</small>
                    </div>
                    <span class="vs-badge">Live 2-Way Sync Active</span>
                </div>

                <div class="vs-grid">
                    <div class="vs-field">
                        <label>Select College (All Normal & OCR Courses Synced)</label>
                        <select id="vsEdCollegeSelect"></select>
                    </div>
                    <div class="vs-field">
                        <label>Campus Photo URL / Path</label>
                        <div style="display:flex;gap:8px;align-items:center;">
                            <input type="text" id="vsEdColPhoto">
                            <img id="vsEdPhotoPreview" style="width:56px;height:36px;object-fit:cover;border-radius:6px;border:1px solid #475569;">
                        </div>
                    </div>
                </div>

                <div class="vs-grid">
                    <div class="vs-field">
                        <label>College Display Name</label>
                        <input type="text" id="vsEdColName">
                    </div>
                    <div class="vs-field">
                        <label>Stream / Category</label>
                        <input type="text" id="vsEdColStream">
                    </div>
                    <div class="vs-field">
                        <label>Location</label>
                        <input type="text" id="vsEdColLoc">
                    </div>
                    <div class="vs-field">
                        <label>Placement Highlight</label>
                        <input type="text" id="vsEdColPlacement">
                    </div>
                </div>

                <div style="display:flex;justify-content:space-between;align-items:center;margin:10px 0 6px 0;">
                    <strong style="font-size:0.88rem;color:#facc15;">✏️ Editable Courses & Offer Package Prices</strong>
                    <button type="button" id="vsEdAddCourseBtn" class="vs-btn vs-btn-ghost vs-btn-sm">+ Add New Course</button>
                </div>

                <div id="vsUnifiedCourseCards" class="vs-course-cards"></div>

                <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
                    <button type="button" id="vsEdSaveSyncBtn" class="vs-btn vs-btn-save">💾 Save & Sync All Courses & Prices Everywhere</button>
                    <button type="button" id="vsEdForcePullBtn" class="vs-btn vs-btn-ghost">🔄 Refresh Sync Now</button>
                    <span id="vsEdStatus" style="font-size:0.84rem;font-weight:600;"></span>
                </div>
            `;
            adminHost.appendChild(editorBox);

            document.getElementById("vsEdCollegeSelect").addEventListener("change", (e) => {
                const val = e.target.value;
                const list = (VasistaSync.state && VasistaSync.state.colleges) || [];
                if (val === "__new__") {
                    activeEditorCollege = {
                        id: "__new__",
                        name: "New Engineering College — 2027-28 Admissions",
                        stream: "Engineering & Technology",
                        location: "Bengaluru, Karnataka",
                        image_url: "/static/images/colleges/rvce.svg",
                        placement_highlight: "2027-28 Admissions Open",
                        courses: [normalizeCourse({ name: "B.E. Computer Science & Engineering (CSE)", duration_years: 4, year_wise_fee: 500000, our_total_package: 2000000 }, 0, "Engineering & Technology")]
                    };
                } else {
                    const found = list.find(c => String(c.id) === String(val));
                    if (found) activeEditorCollege = JSON.parse(JSON.stringify(found));
                }
                renderUnifiedCourseCards();
            });

            document.getElementById("vsEdColPhoto").addEventListener("input", (e) => {
                if (!activeEditorCollege) return;
                activeEditorCollege.image_url = e.target.value;
                activeEditorCollege.photo = e.target.value;
                const prev = document.getElementById("vsEdPhotoPreview");
                if (prev) prev.src = e.target.value;
            });
            document.getElementById("vsEdColName").addEventListener("input", (e) => { if (activeEditorCollege) activeEditorCollege.name = e.target.value; });
            document.getElementById("vsEdColStream").addEventListener("input", (e) => { if (activeEditorCollege) activeEditorCollege.stream = e.target.value; });
            document.getElementById("vsEdColLoc").addEventListener("input", (e) => { if (activeEditorCollege) activeEditorCollege.location = e.target.value; });
            document.getElementById("vsEdColPlacement").addEventListener("input", (e) => { if (activeEditorCollege) activeEditorCollege.placement_highlight = e.target.value; });

            document.getElementById("vsEdAddCourseBtn").addEventListener("click", () => {
                if (!activeEditorCollege) return;
                activeEditorCollege.courses.push(normalizeCourse({
                    name: "New Engineering Branch",
                    duration_years: 4,
                    year_wise_fee: 400000,
                    our_total_package: 1600000
                }, activeEditorCollege.courses.length, activeEditorCollege.stream));
                renderUnifiedCourseCards();
            });

            document.getElementById("vsEdForcePullBtn").addEventListener("click", async () => {
                const st = document.getElementById("vsEdStatus");
                if (st) st.textContent = "⏳ Re-syncing from server...";
                await VasistaSync.pullFromServer({ selectCollegeId: activeEditorCollege && activeEditorCollege.id });
                if (st) st.innerHTML = `<span style="color:#34d399;">✅ Synced with server!</span>`;
            });

            document.getElementById("vsEdSaveSyncBtn").addEventListener("click", async () => {
                const st = document.getElementById("vsEdStatus");
                if (!activeEditorCollege) return;
                if (st) st.textContent = "⏳ Saving & syncing across User Dashboard & Admin Panel...";
                try {
                    const resp = await originalFetch("/api/admin/colleges/update-offer", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            college_id: activeEditorCollege.id,
                            college: activeEditorCollege
                        })
                    });
                    const d = await resp.json();
                    if (!d.ok) throw new Error(d.error || "Save failed");
                    if (d.state) {
                        VasistaSync.applyStateEverywhere(d.state, { selectCollegeId: d.college && d.college.id });
                    }
                    if (st) st.innerHTML = `<span style="color:#34d399;">✅ ${esc(d.message)}</span>`;
                } catch (err) {
                    if (st) st.textContent = "❌ " + (err.message || "Error syncing courses.");
                }
            });

            if (colleges.length) refreshUnifiedAdminEditor(colleges);
        }

        if (!ocrBox) {
            ocrBox = document.createElement("section");
            ocrBox.id = "vasistaOcrStudioPanel";
            ocrBox.className = "vs-sync-panel";
            ocrBox.innerHTML = `
                <div class="vs-sync-header">
                    <div>
                        <h3 style="margin:0;">📄 Admin OCR Year-Wise Fee Extractor & Sync Publisher</h3>
                        <small style="opacity:0.85;">Extracts screenshot fees as <strong>Year-Wise Fees</strong>, lets you edit every field, and syncs directly into the Unified Course Editor & User Dashboard.</small>
                    </div>
                    <span class="vs-badge">Admin Only • Auto-Syncs Courses</span>
                </div>

                <div class="vs-grid">
                    <div class="vs-field">
                        <label>1. Target College</label>
                        <select id="vsOcrCollegeSelect"></select>
                        <input type="text" id="vsOcrNewColName" placeholder="Enter new college name" style="display:none;margin-top:6px;">
                    </div>
                    <div class="vs-field">
                        <label>2. Upload Fee Screenshot (JPG / PNG / WebP)</label>
                        <input type="file" id="vsOcrFileInput" accept="image/*">
                    </div>
                </div>

                <div class="vs-field" style="margin-bottom:10px;">
                    <label>3. Extracted / Optional Fee Text</label>
                    <textarea id="vsOcrRawText" rows="2" placeholder="Example: B.E. Computer Science - 4 Years - ₹6,50,000"></textarea>
                </div>

                <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
                    <button type="button" id="vsOcrExtractBtn" class="vs-btn vs-btn-primary">🔍 Extract Year-Wise Fee Data</button>
                    <span id="vsOcrStatus" style="font-size:0.84rem;color:#38bdf8;font-weight:600;"></span>
                </div>

                <div id="vsOcrReviewPanel" style="display:none;margin-top:14px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                        <strong style="color:#facc15;font-size:0.88rem;">✏️ Editable OCR Courses & Prices (Before Syncing)</strong>
                        <button type="button" id="vsOcrAddRowBtn" class="vs-btn vs-btn-ghost vs-btn-sm">+ Add Row</button>
                    </div>
                    <div id="vsOcrCards" class="vs-course-cards"></div>
                    <div class="vs-preview-box">
                        <strong style="font-size:0.84rem;color:#facc15;">👁️ Live Sync Preview</strong>
                        <div class="vs-table-wrap">
                            <table class="vs-table">
                                <thead>
                                    <tr>
                                        <th>Course</th>
                                        <th>Year-Wise Fee</th>
                                        <th>Base Total</th>
                                        <th>Our Total Package</th>
                                        <th>Discount</th>
                                    </tr>
                                </thead>
                                <tbody id="vsOcrPreviewBody"></tbody>
                            </table>
                        </div>
                    </div>
                    <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
                        <select id="vsOcrMergeMode" style="padding:8px 10px;border-radius:8px;background:#020617;color:#fff;border:1px solid rgba(148,163,184,0.4);">
                            <option value="merge">Merge / Update Matching Courses</option>
                            <option value="replace">Replace College Courses</option>
                        </select>
                        <button type="button" id="vsOcrPublishBtn" class="vs-btn vs-btn-save">🚀 Confirm & Sync to Admin & User Dashboard</button>
                        <span id="vsOcrPubStatus" style="font-size:0.84rem;font-weight:600;"></span>
                    </div>
                </div>
            `;
            adminHost.appendChild(ocrBox);

            document.getElementById("vsOcrCollegeSelect").addEventListener("change", (e) => {
                ocrDraft.collegeId = e.target.value;
                const newInp = document.getElementById("vsOcrNewColName");
                if (newInp) newInp.style.display = e.target.value === "__new__" ? "block" : "none";
            });
            document.getElementById("vsOcrExtractBtn").addEventListener("click", runOcrExtraction);
            document.getElementById("vsOcrAddRowBtn").addEventListener("click", () => {
                ocrDraft.courses.push(normalizeCourse({ name: "New OCR Program", duration_years: 4, year_wise_fee: 450000, our_total_package: 1800000 }, ocrDraft.courses.length, ocrDraft.collegeMeta.stream));
                renderOcrReviewCards();
            });
            document.getElementById("vsOcrPublishBtn").addEventListener("click", async () => {
                const pubSt = document.getElementById("vsOcrPubStatus");
                const mergeMode = document.getElementById("vsOcrMergeMode").value;
                const customName = document.getElementById("vsOcrNewColName").value.trim();
                if (ocrDraft.collegeId === "__new__") {
                    ocrDraft.collegeMeta.name = customName;
                }
                if (pubSt) pubSt.textContent = "⏳ Syncing OCR courses across Admin & User Dashboard...";
                try {
                    const resp = await originalFetch("/api/admin/ocr/publish", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            college_id: ocrDraft.collegeId,
                            college_meta: ocrDraft.collegeMeta,
                            fee_mode: "year_wise",
                            merge_mode: mergeMode,
                            courses: ocrDraft.courses
                        })
                    });
                    const d = await resp.json();
                    if (!d.ok) throw new Error(d.error || "Publish failed");
                    if (d.state) {
                        VasistaSync.applyStateEverywhere(d.state, { selectCollegeId: d.college && d.college.id });
                    }
                    if (pubSt) pubSt.innerHTML = `<span style="color:#34d399;">✅ ${esc(d.message)}</span>`;
                } catch (err) {
                    if (pubSt) pubSt.textContent = "❌ " + (err.message || "Error publishing OCR data.");
                }
            });

            if (colleges.length) refreshOcrCollegeDropdown(colleges);
        }
    }

    async function bootUnifiedSync() {
        await VasistaSync.pullFromServer();
        mountAdminSyncTools();
        document.addEventListener("click", () => setTimeout(mountAdminSyncTools, 100));
        window.addEventListener("hashchange", mountAdminSyncTools);
        const obs = new MutationObserver(() => {
            mountAdminSyncTools();
            if (VasistaSync.state && VasistaSync.state.colleges) {
                enhanceUserCollegeCards(VasistaSync.state.colleges);
            }
        });
        obs.observe(document.body, { childList: true, subtree: true });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", bootUnifiedSync);
    } else {
        bootUnifiedSync();
    }
})();
// === END VASISTA_FULL_SYNC_V5 ===