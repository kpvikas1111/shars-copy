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





let portalState = { settings: {}, colleges: [] };
try {
    const rawJsonEl = document.getElementById("initial-portal-data");
    if (rawJsonEl) portalState = JSON.parse(rawJsonEl.textContent);
} catch (e) {}

let currentStream = "All";
let discountChart = null;
let adminToken = sessionStorage.getItem("vasista_admin_token") || "";
let adminData = null;
let uploadedPhotoBase64 = "";
let cachedUserTickets = [];

const ALL_PERM_KEYS = [
    "view_tickets", "reply_tickets", "edit_colleges", "delete_colleges",
    "edit_prices", "use_ocr", "edit_settings", "view_logs", "manage_roles"
];

function esc(str) {
    return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function inr(num) {
    return "₹" + Number(num || 0).toLocaleString("en-IN");
}

function waDigits() {
    const raw = (portalState.settings && portalState.settings.whatsapp_number) || "918431825871";
    return raw.replace(/\D/g, "") || "918431825871";
}

function hydrateBrandAndFormOptions() {
    const s = portalState.settings || {};
    if (document.getElementById("brandTitleText")) document.getElementById("brandTitleText").textContent = s.consultancy_name || "Vasista Career Solutions";
    if (document.getElementById("brandTaglineText")) document.getElementById("brandTaglineText").textContent = s.tagline || "Direct Management Quota & Merit Fee Consultancy — Bengaluru";
    if (document.getElementById("viewHeading") && currentStream === "All") document.getElementById("viewHeading").textContent = s.hero_title || "Partner Colleges & Fee Structures";
    if (document.getElementById("viewSubtitle")) document.getElementById("viewSubtitle").textContent = s.hero_subtitle || "";
    if (document.getElementById("topWaText")) document.getElementById("topWaText").textContent = s.whatsapp_number || "+91 8431825871";
    if (document.getElementById("topWaLink")) document.getElementById("topWaLink").href = `https://wa.me/${waDigits()}?text=${encodeURIComponent("Hello Vasista Career Solutions, I would like admission and fee guidance.")}`;
    if (document.getElementById("officeJayAddr")) document.getElementById("officeJayAddr").textContent = s.office_jayanagar || "";
    if (document.getElementById("officeJayHours")) document.getElementById("officeJayHours").textContent = "Timings: " + (s.office_jayanagar_hours || "");
    if (document.getElementById("officeSanAddr")) document.getElementById("officeSanAddr").textContent = s.office_sanjaynagar || "";
    if (document.getElementById("officeSanHours")) document.getElementById("officeSanHours").textContent = "Timings: " + (s.office_sanjaynagar_hours || "");
    if (document.getElementById("officeWaNum")) document.getElementById("officeWaNum").textContent = s.whatsapp_number || "+91 8431825871";

    const sel = document.getElementById("vInterestSelect");
    if (sel) {
        const opts = ['<option value="General Admission Counseling">General Admission Counseling</option>'];
        (portalState.colleges || []).forEach(col => {
            opts.push(`<option value="${esc(col.name)} — All Branches">${esc(col.name)} — All Branches</option>`);
            (col.courses || []).forEach(crs => {
                opts.push(`<option value="${esc(col.name)} — ${esc(crs.name)}">${esc(col.name)} — ${esc(crs.name)}</option>`);
            });
        });
        sel.innerHTML = opts.join("");
    }
}

// ============================================================================
// 1. STEALTH ADMIN UNLOCK & LOGIN
// ============================================================================
function revealAdminEntrance(openLoginImmediately = true) {
    sessionStorage.setItem("vasista_admin_unlocked", "1");
    const btn = document.getElementById("adminNavBtn");
    if (btn) {
        btn.classList.remove("admin-stealth-hidden");
        btn.removeAttribute("aria-hidden");
    }
    if (openLoginImmediately) handleAdminNavClick();
}

function handleAdminNavClick() {
    if (adminToken) {
        switchView("admin");
        loadAdminDashboard();
    } else {
        const errEl = document.getElementById("adminLoginError");
        if (errEl) errEl.style.display = "none";
        openModal("adminLoginModal");
        setTimeout(() => document.getElementById("adminPassInp")?.focus(), 80);
    }
}

function lockAndHideAdmin() {
    adminToken = "";
    adminData = null;
    sessionStorage.removeItem("vasista_admin_token");
    sessionStorage.removeItem("vasista_admin_unlocked");
    const btn = document.getElementById("adminNavBtn");
    if (btn) {
        btn.classList.add("admin-stealth-hidden");
        btn.setAttribute("aria-hidden", "true");
    }
    switchView("All");
}

async function submitAdminLogin(e) {
    e.preventDefault();
    const errEl = document.getElementById("adminLoginError");
    if (errEl) errEl.style.display = "none";

    const username = (document.getElementById("adminUserInp").value || "superadmin").trim();
    const password = document.getElementById("adminPassInp").value.trim();
    const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (!res.ok) {
        if (errEl) {
            errEl.textContent = data.error || "Invalid credentials";
            errEl.style.display = "block";
        } else {
            alert(data.error || "Invalid credentials");
        }
        return;
    }
    adminToken = data.token;
    sessionStorage.setItem("vasista_admin_token", adminToken);
    closeModal("adminLoginModal");
    document.getElementById("adminPassInp").value = "";
    switchView("admin");
    loadAdminDashboard();
}

// ============================================================================
// 2. PUBLIC VIEWS & 5-COLUMN FEE POP-UP
// ============================================================================
function switchView(view) {
    document.querySelectorAll(".menu-btn").forEach(b => b.classList.toggle("active", b.dataset.view === view));
    document.querySelectorAll(".view-pane").forEach(p => p.classList.remove("active"));

    if (view === "tickets") {
        document.getElementById("ticketsView").classList.add("active");
        refreshMyTickets(true, false);
    } else if (view === "offices") {
        document.getElementById("officesView").classList.add("active");
    } else if (view === "admin") {
        if (!adminToken) {
            openModal("adminLoginModal");
            document.getElementById("catalogView").classList.add("active");
            return;
        }
        document.getElementById("adminView").classList.add("active");
    } else {
        currentStream = view;
        document.getElementById("viewHeading").textContent =
            view === "All" ? ((portalState.settings && portalState.settings.hero_title) || "Partner Colleges & Fee Structures") : `${view} Colleges & Management Fee Packages`;
        document.getElementById("catalogView").classList.add("active");
        renderColleges();
    }
}

function renderColleges() {
    const grid = document.getElementById("collegeGrid");
    const q = (document.getElementById("globalSearch")?.value || "").toLowerCase().trim();
    const list = (portalState.colleges || []).filter(col => {
        if (currentStream !== "All" && col.stream !== currentStream) return false;
        if (!q) return true;
        const hay = `${col.name} ${col.stream} ${col.location} ${col.accreditation} ${(col.courses || []).map(c => c.name).join(" ")}`.toLowerCase();
        return hay.includes(q);
    });

    if (!list.length) {
        grid.innerHTML = `<div class="section-card"><p class="muted">No matching colleges currently visible in this category. More colleges will be published soon.</p></div>`;
        return;
    }

    grid.innerHTML = list.map(col => {
        const firstCrs = (col.courses || [])[0];
        const previewHtml = firstCrs
            ? `<span>From <strong>${inr(firstCrs.our_total_package)}</strong> <s class="muted">${inr(firstCrs.total_package)}</s></span>
               <span class="disc-pill">${firstCrs.discount_pct}% OFF</span>`
            : `<span class="muted">View Fee Details</span>`;

        return `
            <article class="college-card" onclick="openCollegeModal('${esc(col.id)}')">
                <img src="${esc(col.photo)}" alt="${esc(col.name)}" class="college-photo" onerror="this.src='https://images.unsplash.com/photo-1541339907198-e08756dedf3f?auto=format&fit=crop&w=900&q=80'">
                <div class="college-body">
                    <span class="stream-chip">${esc(col.stream)} • ${(col.courses || []).length} Courses</span>
                    <h3>${esc(col.name)}</h3>
                    <p class="muted">📍 ${esc(col.location)}</p>
                    <p class="muted">🏅 ${esc(col.accreditation)}</p>
                    <p class="muted">${esc(col.details)}</p>
                    <div class="price-preview">${previewHtml}</div>
                </div>
            </article>
        `;
    }).join("");
}

function openCollegeModal(collegeId) {
    const col = (portalState.colleges || []).find(c => c.id === collegeId);
    if (!col) return;

    document.getElementById("collegeModalHeader").innerHTML = `
        <span class="stream-chip">${esc(col.stream)}</span>
        <h2 style="margin:6px 0;">${esc(col.name)}</h2>
        <p class="muted">📍 ${esc(col.location)} • ${esc(col.accreditation)}</p>
        <p style="font-size:0.86rem; margin-top:6px;">${esc(col.details)}</p>
    `;

    const courses = col.courses || [];
    document.getElementById("collegeFeeBody").innerHTML = courses.map(c => {
        const waText = encodeURIComponent(
            `Hello Vasista Career Solutions, I am interested in ${col.name} — ${c.name}. Year-Wise: ${inr(c.year_wise_fee)}, Regular Package: ${inr(c.total_package)}, Our Package: ${inr(c.our_total_package)} (${c.discount_pct}% OFF).`
        );
        return `
            <tr>
                <td><strong>${esc(c.name)}</strong><br><small class="muted">${esc(c.duration)}</small></td>
                <td>${inr(c.year_wise_fee)}</td>
                <td><s>${inr(c.total_package)}</s></td>
                <td><strong>${inr(c.our_total_package)}</strong></td>
                <td><span class="disc-pill">${c.discount_pct}% OFF</span></td>
                <td>${inr(c.discount_amount)}</td>
                <td><a href="https://wa.me/${waDigits()}?text=${waText}" target="_blank" rel="noopener" class="wa-pill">💬 Enquire</a></td>
            </tr>
        `;
    }).join("");

    openModal("collegeModal");

    const ctx = document.getElementById("discountChart").getContext("2d");
    if (discountChart) discountChart.destroy();
    discountChart = new Chart(ctx, {
        type: "bar",
        data: {
            labels: courses.map(c => c.name.slice(0, 26)),
            datasets: [{
                label: "Course Discount Percentage (%)",
                data: courses.map(c => c.discount_pct),
                backgroundColor: "rgba(99, 102, 241, 0.82)",
                borderRadius: 6
            }]
        },
        options: {
            plugins: { legend: { display: false } },
            scales: { y: { beginAtZero: true, max: 50, ticks: { callback: v => v + "%" } } }
        }
    });
}

function openModal(id) { document.getElementById(id)?.classList.add("open"); }
function closeModal(id) { document.getElementById(id)?.classList.remove("open"); }

// ============================================================================
// 3. ENHANCED ACTIVE STUDENT TICKET MODULE & REAL-TIME ADMIN POP-UP SYNC
// ============================================================================
function getSavedTicketIds() {
    try { return JSON.parse(localStorage.getItem("vasista_ticket_ids") || "[]"); }
    catch { return []; }
}

function saveTicketId(id) {
    const ids = getSavedTicketIds();
    const up = String(id).toUpperCase();
    if (!ids.includes(up)) {
        ids.unshift(up);
        localStorage.setItem("vasista_ticket_ids", JSON.stringify(ids.slice(0, 30)));
    }
    updateTicketCounters(ids.length);
}

function updateTicketCounters(count) {
    const b1 = document.getElementById("ticketBadge");
    const b2 = document.getElementById("heroTicketCount");
    if (b1) b1.textContent = count;
    if (b2) b2.textContent = count;
}

function openVisitModal(branch = "") {
    if (branch) {
        const sel = document.getElementById("mVisitBranch");
        if (sel) sel.value = branch;
    }
    openModal("visitModal");
}

function showTicketPopupCard(t, isNewlyUpdated = true) {
    const badgeEl = document.getElementById("replyPopupBadge");
    const titleEl = document.getElementById("replyPopupTitle");
    const bodyEl = document.getElementById("replyPopupBody");
    const waBtn = document.getElementById("replyPopupWaBtn");

    const statusLabel = t.status || "Open";
    if (badgeEl) {
        badgeEl.textContent = isNewlyUpdated
            ? `LIVE ADMIN UPDATE • STATUS: ${statusLabel.toUpperCase()}`
            : `DIGITAL OFFICE VISIT PASS • ${statusLabel.toUpperCase()}`;
    }
    if (titleEl) {
        if (statusLabel === "Completed") titleEl.textContent = "✅ Office Visit Completed!";
        else if (statusLabel === "Cancelled") titleEl.textContent = "⚠️ Office Visit Ticket Cancelled";
        else if (statusLabel === "Replied" || t.admin_reply) titleEl.textContent = "🎉 Counselor Slot & Reply Confirmed!";
        else titleEl.textContent = "🎫 Active Office Visit Pass";
    }

    const counselorLine = t.assigned_to && t.assigned_to !== "Unassigned"
        ? `<div><strong>Assigned Counselor:</strong> ${esc(t.assigned_to)}</div>`
        : `<div><strong>Assigned Counselor:</strong> Desk Allocation In Progress</div>`;

    const timingLine = t.visit_timing
        ? `<div><strong>Scheduled Timings:</strong> <span style="color:#4ade80; font-weight:700;">${esc(t.visit_timing)}</span></div>`
        : `<div><strong>Scheduled Timings:</strong> Awaiting slot confirmation</div>`;

    const replyLine = t.admin_reply
        ? `<div style="margin-top:8px; padding-top:8px; border-top:1px solid var(--border);"><strong>Counselor Instructions:</strong><br>${esc(t.admin_reply)}</div>`
        : `<div style="margin-top:8px; color:var(--muted);"><em>Our counselor will update your exact visiting slot shortly. Keep this tab open for live pop-up notification.</em></div>`;

    if (bodyEl) {
        bodyEl.innerHTML = `
            <div><strong>Ticket ID:</strong> ${esc(t.id)} • <span class="status-badge status-${esc(statusLabel)}">${esc(statusLabel)}</span></div>
            <div><strong>Student:</strong> ${esc(t.name)} (${esc(t.percentage)}) • ${esc(t.phone)}</div>
            <div><strong>Branch:</strong> ${esc(t.branch)}</div>
            <div><strong>Program Interest:</strong> ${esc(t.interest)}</div>
            ${counselorLine}
            ${timingLine}
            ${replyLine}
        `;
    }

    if (waBtn) {
        const waMsg = encodeURIComponent(
            `Hello Vasista Career Solutions, regarding my Visit Ticket ${t.id} (${t.name}) at ${t.branch}${t.visit_timing ? ` — Slot: ${t.visit_timing}` : ""}.`
        );
        waBtn.href = `https://wa.me/${waDigits()}?text=${waMsg}`;
    }

    openModal("replyPopupModal");
}

function openTicketPassById(tid) {
    const found = cachedUserTickets.find(x => x.id === tid);
    if (found) showTicketPopupCard(found, false);
}

async function createTicketPayload(name, percentage, phone, branch, interest) {
    const res = await fetch("/api/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, percentage, phone, branch, interest })
    });
    const data = await res.json();
    if (!res.ok) {
        alert(data.error || "Could not create ticket");
        return false;
    }
    const tkt = data.ticket;
    saveTicketId(tkt.id);

    // Mark initial creation timestamp as seen so only subsequent Admin updates trigger the "Updated" pop-up
    const seenUpdates = JSON.parse(localStorage.getItem("vasista_seen_updates") || "{}");
    seenUpdates[tkt.id] = tkt.updated_at || tkt.created_at;
    localStorage.setItem("vasista_seen_updates", JSON.stringify(seenUpdates));

    switchView("tickets");
    await refreshMyTickets(false, false);
    showTicketPopupCard(tkt, false);
    return true;
}

async function submitVisitTicket(e) {
    e.preventDefault();
    const ok = await createTicketPayload(
        document.getElementById("vName").value,
        document.getElementById("vPct").value,
        document.getElementById("vPhone").value,
        document.getElementById("vBranch").value,
        document.getElementById("vInterestSelect").value
    );
    if (ok) e.target.reset();
}

async function submitModalVisit(e) {
    e.preventDefault();
    const ok = await createTicketPayload(
        document.getElementById("mVisitName").value,
        document.getElementById("mVisitPct").value,
        document.getElementById("mVisitPhone").value,
        document.getElementById("mVisitBranch").value,
        "B.M.S. College of Engineering (BMSCE) — Quick Pop-Up"
    );
    if (ok) {
        closeModal("visitModal");
        e.target.reset();
    }
}

async function lookupTicketByInput(e) {
    e.preventDefault();
    const q = (document.getElementById("tktLookupInput")?.value || "").trim();
    if (!q) return;
    const res = await fetch("/api/tickets/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q })
    });
    const data = await res.json();
    const found = data.tickets || [];
    if (!found.length) {
        alert("No active ticket found matching that Ticket ID or Mobile Number.");
        return;
    }
    found.forEach(t => saveTicketId(t.id));
    document.getElementById("tktLookupInput").value = "";
    await refreshMyTickets(true, true);
}

function buildStepperHtml(t) {
    const st = t.status || "Open";
    if (st === "Cancelled") {
        return `
            <div class="stepper-row">
                <div class="step-node done">✅ 1. Submitted</div>
                <div class="step-node">2. Counselor</div>
                <div class="step-node">3. Slot</div>
                <div class="step-node active-step" style="color:#fca5a5;">❌ Cancelled</div>
            </div>
        `;
    }
    const hasCounselor = t.assigned_to && t.assigned_to !== "Unassigned";
    const isReplied = st === "Replied" || st === "Completed" || !!t.admin_reply || !!t.visit_timing;
    const isCompleted = st === "Completed";

    return `
        <div class="stepper-row">
            <div class="step-node done">✅ 1. Ticket Raised</div>
            <div class="step-node ${hasCounselor || isReplied ? "done" : "active-step"}">
                ${hasCounselor || isReplied ? "✅" : "⏳"} 2. ${hasCounselor ? esc(t.assigned_to) : "Assigning Desk"}
            </div>
            <div class="step-node ${isReplied ? "done" : ""}">
                ${isReplied ? "✅" : "🕒"} 3. ${t.visit_timing ? esc(t.visit_timing) : "Slot Confirmation"}
            </div>
            <div class="step-node ${isCompleted ? "done" : (isReplied ? "active-step" : "")}">
                ${isCompleted ? "🎉" : "🏛️"} 4. ${isCompleted ? "Visit Completed" : "In-Person Visit"}
            </div>
        </div>
    `;
}

async function refreshMyTickets(triggerPopupCheck = true, showManualFeedback = false) {
    const ids = getSavedTicketIds();
    updateTicketCounters(ids.length);

    const syncLabel = document.getElementById("ticketSyncTimestamp");
    if (syncLabel) {
        syncLabel.textContent = `🟢 Live Sync Active • Last checked at ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
    }

    if (!ids.length) {
        const box = document.getElementById("myTicketsList");
        if (box) box.innerHTML = `<p class="muted" style="margin-top:10px;">No active tickets on this device yet. Submit the form above or track an existing ticket by Mobile Number / Ticket ID.</p>`;
        const topAlert = document.getElementById("topTicketAlertBtn");
        if (topAlert) topAlert.style.display = "none";
        return;
    }

    const res = await fetch("/api/tickets/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticket_ids: ids })
    });
    const data = await res.json();
    const list = data.tickets || [];
    cachedUserTickets = list;
    updateTicketCounters(list.length);

    const activeUpdatedCount = list.filter(t => t.status === "Replied" || t.status === "Completed").length;
    const topAlert = document.getElementById("topTicketAlertBtn");
    const topAlertTxt = document.getElementById("topTicketAlertText");
    if (topAlert && topAlertTxt) {
        if (activeUpdatedCount > 0) {
            topAlert.style.display = "inline-flex";
            topAlertTxt.textContent = `${activeUpdatedCount} Confirmed Visit Ticket${activeUpdatedCount > 1 ? "s" : ""}`;
        } else {
            topAlert.style.display = "none";
        }
    }

    const box = document.getElementById("myTicketsList");
    if (box) {
        box.innerHTML = list.map(t => {
            const st = t.status || "Open";
            const waMsg = encodeURIComponent(
                `Hello Vasista Career Solutions, confirming my Visit Ticket ${t.id} (${t.name}) at ${t.branch}${t.visit_timing ? ` — Slot: ${t.visit_timing}` : ""}.`
            );
            const hasAdminDetails = t.admin_reply || t.visit_timing || (t.assigned_to && t.assigned_to !== "Unassigned") || st !== "Open";

            return `
                <div class="ticket-item status-${esc(st.toLowerCase())}">
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                        <div>
                            <strong>${esc(t.id)}</strong> • ${esc(t.name)} (${esc(t.percentage)}) • 📞 ${esc(t.phone)}
                        </div>
                        <span class="status-badge status-${esc(st)}">${esc(st)}</span>
                    </div>

                    <p class="muted" style="margin-top:6px;">
                        📍 <strong>Branch:</strong> ${esc(t.branch)} &nbsp;|&nbsp; 🎓 <strong>Program:</strong> ${esc(t.interest)}
                    </p>

                    ${buildStepperHtml(t)}

                    ${hasAdminDetails ? `
                        <div class="counselor-reply-banner">
                            <div>👤 <strong>Assigned Counselor:</strong> ${esc(t.assigned_to || "Admissions Desk")}</div>
                            ${t.visit_timing ? `<div>🕒 <strong>Visiting Slot:</strong> <strong>${esc(t.visit_timing)}</strong></div>` : ""}
                            ${t.admin_reply ? `<div style="margin-top:4px;">💬 <strong>Counselor Message:</strong> ${esc(t.admin_reply)}</div>` : ""}
                        </div>
                    ` : `<p class="muted" style="margin-top:6px;">⏳ Your ticket is active in our queue. You will get a live Pop-Up alert as soon as a counselor assigns your slot.</p>`}

                    <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;">
                        <button type="button" class="primary-btn" style="padding:7px 13px; font-size:0.82rem;" onclick="openTicketPassById('${esc(t.id)}')">🎫 View Digital Visit Pass</button>
                        <a href="https://wa.me/${waDigits()}?text=${waMsg}" target="_blank" rel="noopener" class="wa-pill">💬 WhatsApp Desk</a>
                    </div>
                </div>
            `;
        }).join("");
    }

    if (triggerPopupCheck) {
        const seenUpdates = JSON.parse(localStorage.getItem("vasista_seen_updates") || "{}");
        let popped = false;
        for (const t of list) {
            const stamp = t.updated_at || t.replied_at || "";
            const isUpdatedByAdmin = (t.status && t.status !== "Open") || !!t.admin_reply || !!t.visit_timing || (t.assigned_to && t.assigned_to !== "Unassigned");
            if (isUpdatedByAdmin && stamp && seenUpdates[t.id] !== stamp) {
                seenUpdates[t.id] = stamp;
                localStorage.setItem("vasista_seen_updates", JSON.stringify(seenUpdates));
                showTicketPopupCard(t, true);
                popped = true;
                break;
            }
        }
        if (!popped && showManualFeedback) {
            alert("Your tickets are synced and up to date!");
        }
    }
}

function launchSelectedWhatsApp() {
    const topic = document.querySelector('input[name="waTopic"]:checked')?.value || "Admissions Inquiry";
    window.open(`https://wa.me/${waDigits()}?text=${encodeURIComponent("Hello Vasista Career Solutions, I need help with: " + topic)}`, "_blank", "noopener");
}

// ============================================================================
// 4. MODULAR ADMIN PANEL CONTROLLER (7 SEPARATE MODULES)
// ============================================================================
function switchAdminModule(modId) {
    document.querySelectorAll(".mod-tab").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.mod === modId);
    });
    document.querySelectorAll(".admin-mod-pane").forEach(pane => {
        pane.classList.toggle("active", pane.id === modId);
    });
}

async function syncPublicCatalog() {
    const res = await fetch("/api/public/state");
    const data = await res.json();
    portalState = data;
    document.documentElement.setAttribute("data-theme", data.settings.theme || "premium");
    hydrateBrandAndFormOptions();
    renderColleges();
}

async function loadAdminDashboard() {
    if (!adminToken) return;
    const res = await fetch("/api/admin/dashboard", {
        headers: { "X-Admin-Token": adminToken }
    });
    if (!res.ok) {
        lockAndHideAdmin();
        return;
    }
    adminData = await res.json();
    const p = adminData.user.permissions || {};
    const isSuper = adminData.user.role === "Super Admin";

    document.getElementById("adminUserBanner").textContent =
        `Signed in as ${adminData.user.username} • Role: ${adminData.user.role}`;

    document.getElementById("tabBtnTickets").style.display = (isSuper || p.view_tickets || p.reply_tickets) ? "inline-flex" : "none";
    document.getElementById("tabBtnColleges").style.display = (isSuper || p.edit_colleges || p.edit_prices) ? "inline-flex" : "none";
    document.getElementById("tabBtnOcr").style.display = (isSuper || p.use_ocr) ? "inline-flex" : "none";
    document.getElementById("tabBtnCms").style.display = (isSuper || p.edit_settings) ? "inline-flex" : "none";
    document.getElementById("tabBtnSecurity").style.display = (isSuper || p.manage_roles) ? "inline-flex" : "none";
    document.getElementById("tabBtnLogs").style.display = (isSuper || p.view_logs) ? "inline-flex" : "none";
    document.getElementById("btnExportBackup").style.display = (isSuper || p.manage_roles) ? "inline-flex" : "none";

    renderAdminOverview();
    renderAdminTickets();
    renderAdminColleges();
    populateCmsAndSecurityForms();
    renderAdminRbac();
    renderAdminLogs();
}

function renderAdminOverview() {
    const cols = adminData?.colleges || [];
    const tkts = adminData?.tickets || [];
    const staff = adminData?.staff || [];
    const shownCount = cols.filter(c => c.visible !== false).length;
    const hiddenCount = cols.length - shownCount;
    const totalCourses = cols.reduce((acc, c) => acc + (c.courses || []).length, 0);
    const openTkts = tkts.filter(t => t.status === "Open").length;
    const repliedTkts = tkts.filter(t => t.status === "Replied" || t.status === "Completed").length;
    const activeStaff = staff.filter(s => s.active !== false).length;

    document.getElementById("adminOpenTktBadge").textContent = openTkts;

    document.getElementById("adminKpiGrid").innerHTML = `
        <div class="kpi-card"><div class="kpi-label">SHOWN COLLEGES</div><div class="kpi-num">${shownCount}</div><div class="muted">${hiddenCount} hidden in vault</div></div>
        <div class="kpi-card"><div class="kpi-label">ACTIVE COURSES</div><div class="kpi-num">${totalCourses}</div><div class="muted">5-column fee structures</div></div>
        <div class="kpi-card"><div class="kpi-label">OPEN TICKETS</div><div class="kpi-num">${openTkts}</div><div class="muted">${repliedTkts} scheduled / replied</div></div>
        <div class="kpi-card"><div class="kpi-label">ACTIVE STAFF</div><div class="kpi-num">${activeStaff}</div><div class="muted">RBAC role-protected</div></div>
        <div class="kpi-card"><div class="kpi-label">PII PROTECTION</div><div class="kpi-num">${adminData?.settings?.mask_student_pii ? "ON" : "OFF"}</div><div class="muted">Session TTL: ${adminData?.settings?.session_hours || 12}h</div></div>
    `;
}

// ============================================================================
// MODULE 2: TICKET DESK & VISIT SCHEDULER
// ============================================================================
function renderAdminTickets() {
    const box = document.getElementById("adminTicketsList");
    const statusFilter = document.getElementById("tktFilterStatus")?.value || "ALL";
    const branchFilter = document.getElementById("tktFilterBranch")?.value || "ALL";
    const searchQ = (document.getElementById("tktFilterSearch")?.value || "").toLowerCase().trim();
    const staffList = (adminData?.staff || []).filter(s => s.active !== false);
    const isSuper = adminData?.user?.role === "Super Admin";

    const filtered = (adminData?.tickets || []).filter(t => {
        if (statusFilter !== "ALL" && t.status !== statusFilter) return false;
        if (branchFilter !== "ALL" && !(t.branch || "").toLowerCase().includes(branchFilter.toLowerCase())) return false;
        if (searchQ) {
            const hay = `${t.id} ${t.name} ${t.phone} ${t.interest} ${t.assigned_to}`.toLowerCase();
            if (!hay.includes(searchQ)) return false;
        }
        return true;
    });

    if (!filtered.length) {
        box.innerHTML = `<p class="muted">No student visit tickets match the current filter.</p>`;
        return;
    }

    box.innerHTML = filtered.map(t => {
        const cleanDigits = String(t.phone || "").replace(/\D/g, "");
        const waButton = cleanDigits.length >= 10
            ? `<a href="https://wa.me/${cleanDigits}?text=${encodeURIComponent(`Hello ${t.name}, regarding your Vasista Career Solutions visit ticket ${t.id} (${t.branch}): ${t.visit_timing || "Please confirm your visit slot."}`)}" target="_blank" rel="noopener" class="wa-pill">📲 WhatsApp Student</a>`
            : "";

        return `
            <div class="ticket-item">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                    <div>
                        <strong>${esc(t.id)}</strong> — ${esc(t.name)} | Marks: <strong>${esc(t.percentage)}</strong> | 📞 <strong>${esc(t.phone)}</strong>
                        <span class="status-badge status-${esc(t.status)}">${esc(t.status)}</span>
                    </div>
                    <div style="display:flex; gap:8px; align-items:center;">
                        ${waButton}
                        ${isSuper ? `<button type="button" class="danger-btn" style="padding:5px 10px;" onclick="deleteAdminTicket('${esc(t.id)}')">🗑️</button>` : ""}
                    </div>
                </div>
                <p class="muted" style="margin-top:4px;">Branch: ${esc(t.branch)} | Course: ${esc(t.interest)} | Submitted: ${esc(t.created_at)}</p>

                <div class="form-grid" style="margin-top:10px;">
                    <div>
                        <label>Ticket Status</label>
                        <select id="tStat-${esc(t.id)}">
                            <option value="Open" ${t.status === "Open" ? "selected" : ""}>Open</option>
                            <option value="Replied" ${t.status === "Replied" ? "selected" : ""}>Replied (Trigger Pop-Up)</option>
                            <option value="Completed" ${t.status === "Completed" ? "selected" : ""}>Completed Visit</option>
                            <option value="Cancelled" ${t.status === "Cancelled" ? "selected" : ""}>Cancelled</option>
                        </select>
                    </div>
                    <div>
                        <label>Assign Employee Counselor</label>
                        <select id="tAssign-${esc(t.id)}">
                            <option value="Unassigned">Unassigned</option>
                            ${staffList.map(s => `<option value="${esc(s.full_name)}" ${t.assigned_to === s.full_name ? "selected" : ""}>${esc(s.full_name)} (${esc(s.role)})</option>`).join("")}
                        </select>
                    </div>
                    <div>
                        <label>Scheduled Visiting Slot / Timings</label>
                        <input type="text" id="tTime-${esc(t.id)}" value="${esc(t.visit_timing || "Tomorrow, 11:30 AM")}" placeholder="e.g., Tomorrow, 11:30 AM">
                    </div>
                    <div>
                        <label>Counselor Reply Message (Shown in Student Pop-Up)</label>
                        <input type="text" id="tMsg-${esc(t.id)}" value="${esc(t.admin_reply || "")}" placeholder="Enter instructions & desk details...">
                    </div>
                </div>

                <div class="tpl-chips">
                    <button type="button" class="tpl-chip" onclick="applyTicketTemplate('${esc(t.id)}', 'Slot confirmed at Jayanagar Desk 1. Please bring 10th & 12th marks cards for merit concession review.')">⚡ Jayanagar Slot Confirmed</button>
                    <button type="button" class="tpl-chip" onclick="applyTicketTemplate('${esc(t.id)}', 'Slot confirmed at Sanjay Nagar Office. Senior Admission Counselor assigned for direct quota breakdown.')">⚡ Sanjay Nagar Slot Confirmed</button>
                    <button type="button" class="tpl-chip" onclick="applyTicketTemplate('${esc(t.id)}', 'Eligible for Merit-cum-Management fee concession. Visit office to lock your seat package.')">⚡ Merit Concession Approved</button>
                </div>

                <button type="button" class="primary-btn" style="margin-top:10px;" onclick="saveTicketUpdate('${esc(t.id)}')">📨 Save &amp; Push Live Update to User Panel</button>
            </div>
        `;
    }).join("");
}

function applyTicketTemplate(tid, msg) {
    const inp = document.getElementById(`tMsg-${tid}`);
    const stat = document.getElementById(`tStat-${tid}`);
    if (inp) inp.value = msg;
    if (stat) stat.value = "Replied";
}

async function saveTicketUpdate(tid) {
    const res = await fetch(`/api/admin/tickets/${tid}/update`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({
            status: document.getElementById(`tStat-${tid}`).value,
            assigned_to: document.getElementById(`tAssign-${tid}`).value,
            visit_timing: document.getElementById(`tTime-${tid}`).value,
            admin_reply: document.getElementById(`tMsg-${tid}`).value
        })
    });
    const data = await res.json();
    if (!res.ok) {
        alert(data.error || "Failed to update ticket");
        return;
    }
    loadAdminDashboard();
    refreshMyTickets(false, false);
    alert(`Ticket ${tid} updated! The User Panel will reflect this update and pop up automatically.`);
}

async function deleteAdminTicket(tid) {
    if (!confirm(`Delete ticket ${tid} permanently?`)) return;
    const res = await fetch(`/api/admin/tickets/${tid}`, {
        method: "DELETE",
        headers: { "X-Admin-Token": adminToken }
    });
    if (res.ok) loadAdminDashboard();
}

// ============================================================================
// MODULE 3 & 4: COLLEGES, COURSES, INLINE FEE EDITOR & OCR
// ============================================================================
function handlePhotoUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement("canvas");
            const scale = Math.min(1, 800 / img.width);
            canvas.width = img.width * scale;
            canvas.height = img.height * scale;
            canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
            uploadedPhotoBase64 = canvas.toDataURL("image/jpeg", 0.78);
        };
        img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
}

function resetCollegeForm() {
    document.getElementById("editColId").value = "";
    document.getElementById("collegeFormTitle").textContent = "➕ Add / Edit Institution & Photo";
    document.getElementById("adminCollegeForm").reset();
    uploadedPhotoBase64 = "";
}

function startEditCollege(cid) {
    const col = (adminData?.colleges || []).find(c => c.id === cid);
    if (!col) return;
    document.getElementById("editColId").value = col.id;
    document.getElementById("collegeFormTitle").textContent = `✏️ Editing Institution: ${col.name}`;
    document.getElementById("colName").value = col.name;
    document.getElementById("colStream").value = col.stream;
    document.getElementById("colLocation").value = col.location;
    document.getElementById("colAccred").value = col.accreditation;
    document.getElementById("colDetails").value = col.details;
    document.getElementById("colPhotoUrl").value = (col.photo || "").startsWith("http") ? col.photo : "";
    document.getElementById("colVisible").value = String(col.visible !== false);
    uploadedPhotoBase64 = "";
    document.getElementById("adminCollegeFormSection").scrollIntoView({ behavior: "smooth" });
}

async function saveCollegeForm(e) {
    e.preventDefault();
    const urlVal = (document.getElementById("colPhotoUrl").value || "").trim();
    const payload = {
        id: document.getElementById("editColId").value || null,
        name: document.getElementById("colName").value,
        stream: document.getElementById("colStream").value,
        location: document.getElementById("colLocation").value,
        accreditation: document.getElementById("colAccred").value,
        details: document.getElementById("colDetails").value,
        visible: document.getElementById("colVisible").value === "true"
    };
    if (uploadedPhotoBase64) payload.photo = uploadedPhotoBase64;
    else if (urlVal) payload.photo = urlVal;

    const res = await fetch("/api/admin/colleges", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
        alert(data.error || "Failed to save college");
        return;
    }
    resetCollegeForm();
    await syncPublicCatalog();
    loadAdminDashboard();
}

async function toggleCollegeVis(cid) {
    const res = await fetch(`/api/admin/colleges/${cid}/toggle`, {
        method: "POST",
        headers: { "X-Admin-Token": adminToken }
    });
    if (res.ok) {
        await syncPublicCatalog();
        loadAdminDashboard();
    }
}

async function removeCollege(cid) {
    if (!confirm("Delete this college permanently?")) return;
    const res = await fetch(`/api/admin/colleges/${cid}`, {
        method: "DELETE",
        headers: { "X-Admin-Token": adminToken }
    });
    if (res.ok) {
        await syncPublicCatalog();
        loadAdminDashboard();
    } else {
        const d = await res.json();
        alert(d.error || "Delete failed");
    }
}

function renderAdminColleges() {
    const box = document.getElementById("adminCollegesList");
    const ocrSel = document.getElementById("ocrCollegeSelect");
    const cols = adminData?.colleges || [];
    ocrSel.innerHTML = cols.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");

    box.innerHTML = cols.map(col => `
        <div class="admin-col-item">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <div>
                    <strong>${esc(col.name)}</strong> (${esc(col.stream)})
                    <span class="stream-chip">${col.visible !== false ? "Shown on User Portal" : "Hidden from User Portal"}</span>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                    <button type="button" class="secondary-btn" onclick="startEditCollege('${esc(col.id)}')">✏️ Edit Details/Photo</button>
                    <button type="button" class="secondary-btn" onclick="toggleCollegeVis('${esc(col.id)}')">👁️ ${col.visible !== false ? "Hide" : "Unhide / Show"}</button>
                    <button type="button" class="danger-btn" onclick="removeCollege('${esc(col.id)}')">🗑️ Delete</button>
                </div>
            </div>
            <div class="table-scroll">
                <table class="fee-table" id="tbl-${esc(col.id)}">
                    <thead>
                        <tr>
                            <th>Course Name</th>
                            <th>Duration</th>
                            <th>Year-Wise Fee</th>
                            <th>Posted Total Package</th>
                            <th>Our Total Package</th>
                            <th>Discount</th>
                            <th>Remove</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${(col.courses || []).map(crs => `
                            <tr>
                                <td><input type="text" class="c-name" value="${esc(crs.name)}"></td>
                                <td><input type="text" class="c-dur" value="${esc(crs.duration)}" style="width:90px;"></td>
                                <td><input type="number" class="c-yr" value="${crs.year_wise_fee}" style="width:110px;"></td>
                                <td><input type="number" class="c-reg" value="${crs.total_package}" style="width:120px;"></td>
                                <td><input type="number" class="c-our" value="${crs.our_total_package}" style="width:120px;"></td>
                                <td><span class="disc-pill">${crs.discount_pct}% (${inr(crs.discount_amount)})</span></td>
                                <td><button type="button" class="danger-btn" style="padding:5px 9px;" onclick="this.closest('tr').remove()">✕</button></td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button type="button" class="secondary-btn" onclick="appendEmptyCourseRow('${esc(col.id)}')">➕ Add Course Row</button>
                <button type="button" class="primary-btn" onclick="saveInlinePrices('${esc(col.id)}')">💾 Save Course &amp; Posted Prices</button>
            </div>
        </div>
    `).join("");
}

function appendEmptyCourseRow(cid) {
    const tbody = document.querySelector(`#tbl-${cid} tbody`);
    if (!tbody) return;
    const tr = document.createElement("tr");
    tr.innerHTML = `
        <td><input type="text" class="c-name" placeholder="New Course Name"></td>
        <td><input type="text" class="c-dur" value="4 Years" style="width:90px;"></td>
        <td><input type="number" class="c-yr" value="150000" style="width:110px;"></td>
        <td><input type="number" class="c-reg" value="700000" style="width:120px;"></td>
        <td><input type="number" class="c-our" value="590000" style="width:120px;"></td>
        <td><span class="muted">Auto</span></td>
        <td><button type="button" class="danger-btn" style="padding:5px 9px;" onclick="this.closest('tr').remove()">✕</button></td>
    `;
    tbody.appendChild(tr);
}

async function saveInlinePrices(cid) {
    const rows = document.querySelectorAll(`#tbl-${cid} tbody tr`);
    const courses = Array.from(rows).map(tr => ({
        name: tr.querySelector(".c-name").value.trim(),
        duration: tr.querySelector(".c-dur").value.trim() || "4 Years",
        year_wise_fee: tr.querySelector(".c-yr").value,
        total_package: tr.querySelector(".c-reg").value,
        our_total_package: tr.querySelector(".c-our").value
    })).filter(c => c.name);

    const res = await fetch(`/api/admin/colleges/${cid}/courses`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({ courses })
    });
    if (res.ok) {
        await syncPublicCatalog();
        loadAdminDashboard();
        alert("Course & Posted Prices updated live on User Dashboard!");
    } else {
        const d = await res.json();
        alert(d.error || "Failed to update prices");
    }
}

async function runOcrImageScan(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const statusEl = document.getElementById("ocrStatus");
    statusEl.textContent = "Scanning fee structure image with Tesseract OCR...";
    try {
        const result = await Tesseract.recognize(file, "eng");
        document.getElementById("ocrTextArea").value = result.data.text || "";
        statusEl.textContent = "OCR scan complete! Review lines below and click Auto-Update Website Courses.";
    } catch (err) {
        statusEl.textContent = "OCR scan failed; you can paste fee lines manually.";
    }
}

async function importOcrCourses() {
    const res = await fetch("/api/admin/ocr-import", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({
            college_id: document.getElementById("ocrCollegeSelect").value,
            default_discount_pct: document.getElementById("ocrDefaultDisc").value,
            ocr_text: document.getElementById("ocrTextArea").value
        })
    });
    const data = await res.json();
    if (!res.ok) {
        alert(data.error || "OCR Import failed");
        return;
    }
    await syncPublicCatalog();
    loadAdminDashboard();
    alert(`Auto-updated ${data.imported_count} course(s) on the live portal!`);
}

// ============================================================================
// MODULE 5 & 6: PORTAL CMS SETTINGS, SECURITY HARDENING & EMPLOYEE RBAC
// ============================================================================
function populateCmsAndSecurityForms() {
    const s = adminData?.settings || {};
    if (document.getElementById("cmsBrandName")) document.getElementById("cmsBrandName").value = s.consultancy_name || "";
    if (document.getElementById("cmsTagline")) document.getElementById("cmsTagline").value = s.tagline || "";
    if (document.getElementById("cmsHeroTitle")) document.getElementById("cmsHeroTitle").value = s.hero_title || "";
    if (document.getElementById("cmsHeroSub")) document.getElementById("cmsHeroSub").value = s.hero_subtitle || "";
    if (document.getElementById("cmsWhatsapp")) document.getElementById("cmsWhatsapp").value = s.whatsapp_number || "";
    if (document.getElementById("cmsJayAddr")) document.getElementById("cmsJayAddr").value = s.office_jayanagar || "";
    if (document.getElementById("cmsJayHours")) document.getElementById("cmsJayHours").value = s.office_jayanagar_hours || "";
    if (document.getElementById("cmsSanAddr")) document.getElementById("cmsSanAddr").value = s.office_sanjaynagar || "";
    if (document.getElementById("cmsSanHours")) document.getElementById("cmsSanHours").value = s.office_sanjaynagar_hours || "";

    if (document.getElementById("secMaskPii")) document.getElementById("secMaskPii").value = String(!!s.mask_student_pii);
    if (document.getElementById("secSessionHours")) document.getElementById("secSessionHours").value = s.session_hours || 12;
}

async function savePortalTheme(theme) {
    const res = await fetch("/api/admin/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({ theme })
    });
    if (res.ok) {
        document.documentElement.setAttribute("data-theme", theme);
        await syncPublicCatalog();
        loadAdminDashboard();
    } else {
        const d = await res.json();
        alert(d.error || "Permission denied");
    }
}

async function savePortalContentSettings(e) {
    e.preventDefault();
    const res = await fetch("/api/admin/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({
            consultancy_name: document.getElementById("cmsBrandName").value,
            tagline: document.getElementById("cmsTagline").value,
            hero_title: document.getElementById("cmsHeroTitle").value,
            hero_subtitle: document.getElementById("cmsHeroSub").value,
            whatsapp_number: document.getElementById("cmsWhatsapp").value,
            office_jayanagar: document.getElementById("cmsJayAddr").value,
            office_jayanagar_hours: document.getElementById("cmsJayHours").value,
            office_sanjaynagar: document.getElementById("cmsSanAddr").value,
            office_sanjaynagar_hours: document.getElementById("cmsSanHours").value
        })
    });
    const data = await res.json();
    if (!res.ok) {
        alert(data.error || "Failed to update settings");
        return;
    }
    await syncPublicCatalog();
    loadAdminDashboard();
    alert("Portal content, office addresses, and WhatsApp settings published live!");
}

async function saveSecuritySettings(e) {
    e.preventDefault();
    const res = await fetch("/api/admin/security", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({
            mask_student_pii: document.getElementById("secMaskPii").value === "true",
            session_hours: document.getElementById("secSessionHours").value,
            new_master_password: document.getElementById("secNewMasterPass").value
        })
    });
    const data = await res.json();
    if (!res.ok) {
        alert(data.error || "Failed to update security settings");
        return;
    }
    document.getElementById("secNewMasterPass").value = "";
    loadAdminDashboard();
    alert("Security policies saved successfully!");
}

async function revokeAllSessions() {
    if (!confirm("Force log out all other active admin & staff sessions immediately?")) return;
    const res = await fetch("/api/admin/security", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({ revoke_all_sessions: true })
    });
    const data = await res.json();
    if (res.ok && data.new_token) {
        adminToken = data.new_token;
        sessionStorage.setItem("vasista_admin_token", adminToken);
        loadAdminDashboard();
        alert("All other sessions have been invalidated!");
    }
}

function renderAdminRbac() {
    const roles = adminData?.roles || {};
    const roleNames = Object.keys(roles);
    if (!roleNames.length) return;

    document.getElementById("roleSelect").innerHTML = roleNames
        .filter(r => r !== "Super Admin")
        .map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join("");
    document.getElementById("staffRoleSelect").innerHTML = roleNames
        .map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join("");
    populateRoleCheckboxes();

    const tbody = document.getElementById("staffTableBody");
    tbody.innerHTML = (adminData.staff || []).map(s => {
        const isRoot = s.username.toLowerCase() === "superadmin";
        return `
            <tr>
                <td><strong>${esc(s.full_name)}</strong></td>
                <td>${esc(s.username)}</td>
                <td>
                    ${isRoot ? `<strong>Super Admin</strong>` : `
                        <select onchange="updateStaffMember('${esc(s.username)}', {role: this.value})">
                            ${roleNames.map(r => `<option value="${esc(r)}" ${s.role === r ? "selected" : ""}>${esc(r)}</option>`).join("")}
                        </select>
                    `}
                </td>
                <td>${esc(s.branch || "All Branches")}</td>
                <td><span class="stream-chip">${s.active !== false ? "Active" : "Suspended"}</span></td>
                <td>
                    ${isRoot ? `<span class="muted">Primary Owner</span>` : `
                        <div style="display:flex; gap:6px; flex-wrap:wrap;">
                            <button type="button" class="secondary-btn" style="padding:5px 9px;" onclick="resetStaffPassword('${esc(s.username)}')">🔑 Reset Pwd</button>
                            <button type="button" class="secondary-btn" style="padding:5px 9px;" onclick="updateStaffMember('${esc(s.username)}', {active: ${s.active === false}})">${s.active !== false ? "⏸️ Suspend" : "▶️ Activate"}</button>
                            <button type="button" class="danger-btn" style="padding:5px 9px;" onclick="removeStaffMember('${esc(s.username)}')">✕</button>
                        </div>
                    `}
                </td>
            </tr>
        `;
    }).join("");
}

function populateRoleCheckboxes() {
    const rName = document.getElementById("roleSelect").value;
    const perms = (adminData?.roles || {})[rName] || {};
    document.getElementById("rolePermsGrid").innerHTML = ALL_PERM_KEYS.map(k => `
        <label><input type="checkbox" id="perm-${k}" ${perms[k] ? "checked" : ""}> ${k}</label>
    `).join("");
}

function promptNewRole() {
    const name = prompt("Enter new employee role title (e.g., Branch Manager - Jayanagar):");
    if (!name || !name.trim()) return;
    const clean = name.trim();
    const sel = document.getElementById("roleSelect");
    const opt = document.createElement("option");
    opt.value = clean;
    opt.textContent = clean;
    sel.appendChild(opt);
    sel.value = clean;
    document.getElementById("rolePermsGrid").innerHTML = ALL_PERM_KEYS.map(k => `
        <label><input type="checkbox" id="perm-${k}"> ${k}</label>
    `).join("");
}

async function saveRolePermissions() {
    const role_name = document.getElementById("roleSelect").value;
    const permissions = {};
    ALL_PERM_KEYS.forEach(k => { permissions[k] = !!document.getElementById(`perm-${k}`)?.checked; });
    const res = await fetch("/api/admin/roles", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({ role_name, permissions })
    });
    if (res.ok) {
        alert(`Permissions saved for role '${role_name}'!`);
        loadAdminDashboard();
    }
}

async function hireStaffMember(e) {
    e.preventDefault();
    const res = await fetch("/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({
            full_name: document.getElementById("staffFullName").value,
            username: document.getElementById("staffUsername").value,
            password: document.getElementById("staffPassword").value,
            role: document.getElementById("staffRoleSelect").value,
            branch: document.getElementById("staffBranchSelect").value
        })
    });
    const data = await res.json();
    if (!res.ok) {
        alert(data.error || "Could not create employee");
        return;
    }
    e.target.reset();
    loadAdminDashboard();
    alert("Employee login account created!");
}

async function updateStaffMember(uname, patch) {
    const res = await fetch(`/api/admin/staff/${encodeURIComponent(uname)}/update`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify(patch)
    });
    if (res.ok) loadAdminDashboard();
}

function resetStaffPassword(uname) {
    const pwd = prompt(`Enter new password for employee '${uname}' (min 4 chars):`);
    if (!pwd || pwd.trim().length < 4) return;
    updateStaffMember(uname, { new_password: pwd.trim() });
    alert(`Password updated for '${uname}'.`);
}

async function removeStaffMember(uname) {
    if (!confirm(`Remove employee account '${uname}' permanently?`)) return;
    const res = await fetch(`/api/admin/staff/${encodeURIComponent(uname)}`, {
        method: "DELETE",
        headers: { "X-Admin-Token": adminToken }
    });
    if (res.ok) loadAdminDashboard();
}

async function downloadPortalBackup() {
    const res = await fetch("/api/admin/export", { headers: { "X-Admin-Token": adminToken } });
    if (!res.ok) return;
    const data = await res.json();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vasista-portal-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
}

// ============================================================================
// MODULE 7: AUDIT LOGS
// ============================================================================
function renderAdminLogs() {
    const tbody = document.getElementById("adminLogsBody");
    tbody.innerHTML = (adminData?.logs || []).map(l => `
        <tr>
            <td>${esc(l.time)}</td>
            <td><strong>${esc(l.actor)}</strong></td>
            <td><span class="muted">${esc(l.role || "Staff")}</span></td>
            <td><span class="stream-chip">${esc(l.action)}</span></td>
            <td>${esc(l.detail)}</td>
        </tr>
    `).join("");
}

async function clearAuditLogs() {
    if (!confirm("Clear audit log history?")) return;
    const res = await fetch("/api/admin/logs/clear", {
        method: "POST",
        headers: { "X-Admin-Token": adminToken }
    });
    if (res.ok) loadAdminDashboard();
}

// ============================================================================
// 5. MENU-AWARE & POP-UP-LINKED AI CHATBOT CONTROLLER
// ============================================================================
function toggleVasistaChat(forceState) {
    const box = document.getElementById("vasistaChatBox");
    if (!box) return;
    if (typeof forceState === "boolean") box.classList.toggle("open", forceState);
    else box.classList.toggle("open");
}

function sendQuickChat(text) {
    const input = document.getElementById("vasistaChatInput");
    if (input) {
        input.value = text;
        submitVasistaChat(new Event("submit"));
    }
}

function executeChatAction(act) {
    if (!act || !act.type) return;
    if (act.type === "menu") switchView(act.view || "All");
    else if (act.type === "college_modal" && act.college_id) openCollegeModal(act.college_id);
    else if (act.type === "ticket_modal") openVisitModal(act.branch || "");
    else if (act.type === "my_tickets") switchView("tickets");
    else if (act.type === "office_view") switchView("offices");
    else if (act.type === "whatsapp" && act.url) window.open(act.url, "_blank", "noopener");
}

async function submitVasistaChat(e) {
    e.preventDefault();
    const input = document.getElementById("vasistaChatInput");
    const feed = document.getElementById("vasistaChatMessages");
    const chipsBox = document.getElementById("vasistaChatChips");
    const text = (input.value || "").trim();
    if (!text) return;

    if (text.toLowerCase() === "/admin" || text.toLowerCase() === "unlock admin") {
        input.value = "";
        toggleVasistaChat(false);
        revealAdminEntrance(true);
        return;
    }

    const userDiv = document.createElement("div");
    userDiv.className = "chat-msg user";
    userDiv.textContent = text;
    feed.appendChild(userDiv);
    input.value = "";
    feed.scrollTop = feed.scrollHeight;

    try {
        const res = await fetch("/api/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message: text })
        });
        const data = await res.json();

        const botDiv = document.createElement("div");
        botDiv.className = "chat-msg bot";
        botDiv.innerHTML = data.reply || "How can I assist you with college admissions today?";

        if (Array.isArray(data.actions) && data.actions.length > 0) {
            const actRow = document.createElement("div");
            actRow.className = "chat-action-row";
            data.actions.forEach(act => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "chat-act-btn";
                btn.textContent = act.label;
                btn.addEventListener("click", () => executeChatAction(act));
                actRow.appendChild(btn);
            });
            botDiv.appendChild(actRow);
        }

        feed.appendChild(botDiv);
        feed.scrollTop = feed.scrollHeight;

        if (chipsBox && Array.isArray(data.suggestions) && data.suggestions.length > 0) {
            chipsBox.innerHTML = "";
            data.suggestions.forEach(sug => {
                const cBtn = document.createElement("button");
                cBtn.type = "button";
                cBtn.textContent = sug;
                cBtn.addEventListener("click", () => sendQuickChat(sug));
                chipsBox.appendChild(cBtn);
            });
        }
    } catch (err) {
        const errDiv = document.createElement("div");
        errDiv.className = "chat-msg bot";
        errDiv.textContent = "⚠️ Connection issue. Ensure Flask is running or reach us on WhatsApp at +91 8431825871.";
        feed.appendChild(errDiv);
    }
}

// ============================================================================
// 6. BOOTSTRAP & SECRET ADMIN UNLOCK TRIGGERS
// ============================================================================
document.addEventListener("DOMContentLoaded", () => {
    hydrateBrandAndFormOptions();
    renderColleges();
    refreshMyTickets(true, false);

    // Poll every 5s and on tab focus so Admin updates pop up on the User Panel immediately
    setInterval(() => refreshMyTickets(true, false), 5000);
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) refreshMyTickets(true, false);
    });

    const params = new URLSearchParams(window.location.search);
    if (params.get("admin") === "1" || params.get("unlock") === "admin") {
        window.history.replaceState({}, document.title, window.location.pathname);
        revealAdminEntrance(true);
    } else if (sessionStorage.getItem("vasista_admin_unlocked") === "1") {
        revealAdminEntrance(false);
    }

    document.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.altKey) && e.shiftKey && e.key.toLowerCase() === "a") {
            e.preventDefault();
            revealAdminEntrance(true);
        }
    });

    const logo = document.getElementById("brandLogoTap");
    if (logo) {
        let taps = 0;
        let timer = null;
        logo.addEventListener("click", () => {
            taps++;
            clearTimeout(timer);
            timer = setTimeout(() => { taps = 0; }, 2500);
            if (taps >= 5) {
                taps = 0;
                revealAdminEntrance(true);
            }
        });
    }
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