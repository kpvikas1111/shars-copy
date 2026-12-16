(function () {
  if (window.__VCS_MODULAR_COMMAND_CENTER_V4__) return;
  window.__VCS_MODULAR_COMMAND_CENTER_V4__ = true;

  let currentTab = 1; // 1:Overview, 2:Ticket Desk, 3:Colleges & Fees, 4:OCR Auto-Updater, 5:Portal Content, 6:Security & RBAC, 7:Audit Logs
  let wsState = null;
  let ocrParsedRows = [];

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getCsrf() {
    const meta = document.querySelector('meta[name="vcs-admin-csrf"]');
    return meta ? (meta.getAttribute("content") || "") : "";
  }

  async function ensureAdminSession() {
    if (getCsrf()) return getCsrf();
    try {
      const res = await fetch("/api/admin/unlock", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: "modular_command_center_v4" })
      });
      const data = await res.json();
      if (data && data.ok && data.csrf_token) {
        let meta = document.querySelector('meta[name="vcs-admin-csrf"]');
        if (!meta) {
          meta = document.createElement("meta");
          meta.setAttribute("name", "vcs-admin-csrf");
          document.head.appendChild(meta);
        }
        meta.setAttribute("content", data.csrf_token);
        return data.csrf_token;
      }
    } catch (_) {}
    return "";
  }

  function showToast(msg, isError) {
    let t = document.getElementById("vcs-mcc-toast");
    if (!t) {
      t = document.createElement("div");
      t.id = "vcs-mcc-toast";
      t.style.cssText = "position:fixed;top:18px;right:18px;z-index:100000;padding:11px 16px;border-radius:10px;font-family:system-ui,sans-serif;font-size:13px;font-weight:700;box-shadow:0 12px 30px rgba(0,0,0,0.45);transition:opacity 0.2s ease;";
      document.body.appendChild(t);
    }
    t.style.background = isError ? "#450a0a" : "#064e3b";
    t.style.border = isError ? "1px solid #f87171" : "1px solid #34d399";
    t.style.color = isError ? "#fecaca" : "#ecfdf5";
    t.textContent = msg;
    t.style.opacity = "1";
    clearTimeout(window.__vcsMccToastTimer);
    window.__vcsMccToastTimer = setTimeout(() => { t.style.opacity = "0"; }, 4000);
  }

  function injectAlignedStyles() {
    if (document.getElementById("vcs-mcc-aligned-css")) return;
    const st = document.createElement("style");
    st.id = "vcs-mcc-aligned-css";
    st.textContent = `
      .vmcc-panel {
        background: linear-gradient(145deg, #0b1120 0%, #111827 100%);
        border: 1.5px solid rgba(212, 175, 55, 0.5);
        border-radius: 16px;
        padding: 18px 20px;
        color: #f8fafc;
        font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.42);
        margin: 14px 0;
        box-sizing: border-box;
      }
      .vmcc-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 10px;
        padding-bottom: 12px;
        border-bottom: 1px solid #1e293b;
        margin-bottom: 14px;
      }
      .vmcc-title {
        font-size: 16.5px;
        font-weight: 800;
        color: #fde68a;
        margin: 0;
      }
      .vmcc-sub {
        font-size: 12px;
        color: #94a3b8;
        margin-top: 2px;
      }
      .vmcc-grid-4 {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
        gap: 10px;
      }
      .vmcc-grid-2 {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
        gap: 12px;
      }
      .vmcc-box {
        background: #0f172a;
        border: 1px solid #1e293b;
        border-radius: 12px;
        padding: 13px 14px;
      }
      .vmcc-lbl {
        display: block;
        font-size: 10.5px;
        font-weight: 700;
        color: #94a3b8;
        text-transform: uppercase;
        letter-spacing: 0.4px;
        margin-bottom: 4px;
      }
      .vmcc-inp, .vmcc-sel, .vmcc-txt {
        width: 100%;
        box-sizing: border-box;
        background: #070b14;
        color: #f8fafc;
        border: 1px solid #334155;
        border-radius: 8px;
        padding: 8px 11px;
        font-size: 13px;
        outline: none;
      }
      .vmcc-inp:focus, .vmcc-sel:focus, .vmcc-txt:focus {
        border-color: #d4af37;
      }
      .vmcc-btn-gold {
        background: linear-gradient(135deg, #d4af37 0%, #b48a1e 100%);
        color: #090d16;
        border: none;
        border-radius: 8px;
        padding: 9px 15px;
        font-size: 12.5px;
        font-weight: 800;
        cursor: pointer;
      }
      .vmcc-btn-green {
        background: #10b981;
        color: #042f2e;
        border: none;
        border-radius: 8px;
        padding: 9px 15px;
        font-size: 12.5px;
        font-weight: 800;
        cursor: pointer;
      }
      .vmcc-btn-ghost {
        background: #1e293b;
        color: #e2e8f0;
        border: 1px solid #334155;
        border-radius: 8px;
        padding: 8px 13px;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
      }
      .vmcc-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 12.5px;
      }
      .vmcc-table th {
        text-align: left;
        color: #94a3b8;
        font-size: 11px;
        padding: 8px 10px;
        border-bottom: 1px solid #1e293b;
      }
      .vmcc-table td {
        padding: 8px 10px;
        border-bottom: 1px solid #162033;
        vertical-align: middle;
      }
      /* Clean up alignment of native Colleges & Fees card when active in Tab 3 */
      [data-vcs-native-module="3"] input,
      [data-vcs-native-module="3"] select,
      [data-vcs-native-module="3"] textarea {
        box-sizing: border-box !important;
        border-radius: 8px !important;
      }
    `;
    document.head.appendChild(st);
  }

  function classifyAndIsolateNativeCards() {
    const candidates = Array.from(document.querySelectorAll("div, section, article, form"));

    for (const el of candidates) {
      if (el.closest("#vcs-mcc-dynamic-host") || el.closest("#vcs-max-ticketing-mount")) continue;
      const heading = el.querySelector("h1, h2, h3, h4, strong");
      if (!heading) continue;
      const hTxt = (heading.textContent || "").trim();

      // Identify the outer module card wrapper
      let card = el;
      while (card.parentElement && card.parentElement !== document.body) {
        const parentTxt = card.parentElement.textContent || "";
        if (/VASISTA CAREER SOLUTIONS|Modular Admin Workspace|1\.\s*Overview/i.test(parentTxt) &&
            card.parentElement.children.length > 1) {
          break;
        }
        card = card.parentElement;
      }

      if (/Ticket System Integration/i.test(hTxt) || card.id === "vcs-native-ticket-card-host") {
        card.dataset.vcsNativeModule = "2";
      } else if (/Unified Admin Course,\s*Fee/i.test(hTxt)) {
        card.dataset.vcsNativeModule = "3";
      } else if (/Admin OCR Year-Wise Fee Extractor/i.test(hTxt)) {
        card.dataset.vcsNativeModule = "4";
      }
    }

    // Apply strict single-module visibility: ONLY active tab's module is visible!
    document.querySelectorAll("[data-vcs-native-module]").forEach((node) => {
      const modNum = parseInt(node.dataset.vcsNativeModule, 10);
      if (modNum === currentTab) {
        node.style.setProperty("display", "block", "important");
      } else {
        node.style.setProperty("display", "none", "important");
      }
    });

    // Double-check OCR never leaks into Tab 1, 2, 3, 5, 6, 7
    if (currentTab !== 4) {
      document.querySelectorAll("[id*='ocr' i], [class*='ocr' i]").forEach((el) => {
        if (el.closest("button") || el.tagName === "BUTTON") return;
        if (/Admin OCR Year-Wise|Upload Fee Screenshot|Extract Year-Wise Fee Data/i.test(el.textContent || "")) {
          el.style.setProperty("display", "none", "important");
        }
      });
    }

    // Style active tab button clearly
    document.querySelectorAll("button, a, [role='tab']").forEach((btn) => {
      const txt = (btn.textContent || "").trim();
      const m = txt.match(/([1-7])\.\s*(Overview|Ticket Desk|Colleges|OCR|Portal Content|Security|Audit Logs)/i);
      if (m) {
        const idx = parseInt(m[1], 10);
        if (idx === currentTab) {
          btn.style.setProperty("border", "1.5px solid #d4af37", "important");
          btn.style.setProperty("background", "rgba(212, 175, 55, 0.22)", "important");
          btn.style.setProperty("color", "#fde68a", "important");
          btn.style.setProperty("font-weight", "800", "important");
        } else {
          btn.style.removeProperty("border");
          btn.style.removeProperty("background");
          btn.style.removeProperty("color");
        }
      }
    });

    renderDynamicModuleSlot();
  }

  function ensureDynamicHost() {
    let host = document.getElementById("vcs-mcc-dynamic-host");
    if (host) return host;

    // Place right after the 7-tab navigation bar or alongside native module cards
    const anchor = document.querySelector("[data-vcs-native-module='2'], [data-vcs-native-module='3'], [data-vcs-native-module='4']");
    host = document.createElement("div");
    host.id = "vcs-mcc-dynamic-host";
    if (anchor && anchor.parentElement) {
      anchor.parentElement.insertBefore(host, anchor);
    } else {
      const adminRoot = Array.from(document.querySelectorAll("div, section")).find((el) =>
        /Vasista Modular Admin Workspace/i.test(el.textContent || "")
      );
      if (adminRoot) adminRoot.appendChild(host);
    }
    return host;
  }

  function parseFeeTextLines(rawText) {
    const lines = String(rawText || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const out = [];
    for (const line of lines) {
      // Extract fee number (e.g., 6,50,000 or 650000)
      const numMatch = line.match(/(?:₹|Rs\.?|INR)?\s*([0-9][0-9,]{3,})/i);
      const feeVal = numMatch ? parseInt(numMatch[1].replace(/,/g, ""), 10) : 0;
      const durMatch = line.match(/(\d)\s*(?:yr|year|years)/i);
      const dur = durMatch ? parseInt(durMatch[1], 10) : 4;
      let courseName = line
        .replace(/(?:₹|Rs\.?|INR)?\s*[0-9][0-9,]{3,}/gi, "")
        .replace(/\b\d\s*(?:yr|year|years)\b/gi, "")
        .replace(/[-–|:]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!courseName) courseName = "B.E. Computer Science & Engineering";
      out.push({
        name: courseName,
        duration: dur,
        base_yearly_fee: feeVal,
        offer_yearly_fee: feeVal,
        stream: "Engineering & Technology",
        quota: "Management Quota (2027-28 Structure)"
      });
    }
    return out;
  }

  function renderDynamicModuleSlot() {
    injectAlignedStyles();
    const host = ensureDynamicHost();
    if (!host) return;

    // Tabs 2 and 3 use their dedicated mounted cards; Tab 4 gets enhanced OCR workspace if native OCR is hidden or supplementary
    if (currentTab === 2 || currentTab === 3) {
      host.innerHTML = "";
      return;
    }

    const ov = (wsState && wsState.overview) || {};
    const pc = (wsState && wsState.portal_content) || {};
    const rb = (wsState && wsState.rbac) || {};
    const logs = (wsState && wsState.audit_logs) || [];
    const colsObj = (wsState && wsState.catalog && wsState.catalog.colleges) || {};
    const collegeNames = Array.isArray(colsObj)
      ? colsObj.map((c) => c.name || c.id).filter(Boolean)
      : Object.keys(colsObj);
    if (collegeNames.length === 0) collegeNames.push("BMSIT", "RVCE", "BMSCE", "MSRIT");

    if (currentTab === 1) {
      host.innerHTML = `
        <div class="vmcc-panel">
          <div class="vmcc-header">
            <div>
              <h3 class="vmcc-title">📊 1. Command Center Overview &amp; Live Sync Health</h3>
              <div class="vmcc-sub">Real-time operational metrics across all 7 modules • Last Synced: ${esc(ov.last_synced_at || "Just now")}</div>
            </div>
            <button type="button" class="vmcc-btn-gold" id="vmccRunFullSyncBtn">🔄 Sync All 7 Modules Now</button>
          </div>

          <div class="vmcc-grid-4" style="margin-bottom:14px;">
            <div class="vmcc-box" style="cursor:pointer;" data-jump-tab="3">
              <div class="vmcc-lbl">Colleges &amp; Courses</div>
              <div style="font-size:21px;font-weight:800;color:#fde68a;">${ov.colleges_count || 0} <span style="font-size:12px;color:#94a3b8;">Colleges</span> • ${ov.courses_count || 0} <span style="font-size:12px;color:#94a3b8;">Courses</span></div>
            </div>
            <div class="vmcc-box" style="cursor:pointer;" data-jump-tab="2">
              <div class="vmcc-lbl">Active Student Tickets</div>
              <div style="font-size:21px;font-weight:800;color:#6ee7b7;">${ov.tickets_total || 0} <span style="font-size:12px;color:#fbbf24;">(${ov.tickets_needs_reply || 0} Needs Reply)</span></div>
            </div>
            <div class="vmcc-box" style="cursor:pointer;" data-jump-tab="7">
              <div class="vmcc-lbl">Audit Ledger Events</div>
              <div style="font-size:21px;font-weight:800;color:#93c5fd;">${ov.audit_count || 0} <span style="font-size:12px;color:#94a3b8;">Recorded</span></div>
            </div>
            <div class="vmcc-box" style="cursor:pointer;" data-jump-tab="6">
              <div class="vmcc-lbl">Persistence &amp; Vercel Sync</div>
              <div style="font-size:13px;font-weight:800;color:#34d399;margin-top:4px;">● ${esc(ov.durability_mode || "Local Repo Disk (Git-Ready)")}</div>
            </div>
          </div>

          <div class="vmcc-box">
            <div class="vmcc-lbl" style="margin-bottom:8px;">MODULAR WORKSPACE DIRECTORY (EACH MODULE STORES &amp; ISOLATES ITS OWN FEATURES)</div>
            <div class="vmcc-grid-4">
              <button type="button" class="vmcc-btn-ghost" data-jump-tab="2">🎫 2. Open Ticket Desk</button>
              <button type="button" class="vmcc-btn-ghost" data-jump-tab="3">🏫 3. Manage Colleges &amp; Fees</button>
              <button type="button" class="vmcc-btn-ghost" data-jump-tab="4">📷 4. Open OCR Auto-Updater</button>
              <button type="button" class="vmcc-btn-ghost" data-jump-tab="5">🎨 5. Edit Portal Content &amp; Themes</button>
            </div>
          </div>
        </div>
      `;
    } else if (currentTab === 4) {
      const previewRowsHtml = ocrParsedRows.length === 0
        ? ""
        : `
          <div class="vmcc-box" style="margin-top:12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <span class="vmcc-lbl" style="color:#fde68a;margin:0;">EXTRACTED YEAR-WISE COURSES READY TO PUBLISH (${ocrParsedRows.length})</span>
              <button type="button" class="vmcc-btn-green" id="vmccPublishOcrBtn">✓ Publish Directly to Target College</button>
            </div>
            <table class="vmcc-table">
              <thead>
                <tr>
                  <th>Course / Branch Name</th>
                  <th>Duration (Yrs)</th>
                  <th>Base Year-Wise Fee (₹/yr)</th>
                  <th>Our Offer / Yr (₹/yr)</th>
                </tr>
              </thead>
              <tbody>
                ${ocrParsedRows.map((r, i) => `
                  <tr>
                    <td><input class="vmcc-inp" data-ocr-idx="${i}" data-ocr-field="name" value="${esc(r.name)}" /></td>
                    <td style="width:95px;"><input class="vmcc-inp" type="number" data-ocr-idx="${i}" data-ocr-field="duration" value="${esc(r.duration)}" /></td>
                    <td style="width:165px;"><input class="vmcc-inp" type="number" data-ocr-idx="${i}" data-ocr-field="base_yearly_fee" value="${esc(r.base_yearly_fee)}" /></td>
                    <td style="width:165px;"><input class="vmcc-inp" type="number" data-ocr-idx="${i}" data-ocr-field="offer_yearly_fee" value="${esc(r.offer_yearly_fee)}" /></td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        `;

      host.innerHTML = `
        <div class="vmcc-panel">
          <div class="vmcc-header">
            <div>
              <h3 class="vmcc-title">📷 4. Dedicated OCR Auto-Updater &amp; Year-Wise Fee Publisher</h3>
              <div class="vmcc-sub">Isolated module: parse fee screenshots or text lines and publish straight into Module 3 (Colleges &amp; Fees).</div>
            </div>
            <span style="font-size:11.5px;font-weight:800;color:#6ee7b7;background:rgba(16,185,129,0.15);border:1px solid rgba(16,185,129,0.4);padding:4px 10px;border-radius:999px;">Module 4 Isolated</span>
          </div>

          <div class="vmcc-grid-2">
            <div>
              <label class="vmcc-lbl">1. Target College</label>
              <select id="vmccOcrTargetCollege" class="vmcc-sel">
                ${collegeNames.map((cn) => `<option value="${esc(cn)}">${esc(cn)}</option>`).join("")}
              </select>
            </div>
            <div>
              <label class="vmcc-lbl">2. Quick Parse Fee Lines (or use native screenshot extractor below)</label>
              <div style="display:flex;gap:8px;">
                <input id="vmccOcrRawLine" class="vmcc-inp" placeholder="e.g. B.E. Computer Science - 4 Years - ₹6,50,000" />
                <button type="button" class="vmcc-btn-gold" id="vmccParseOcrLineBtn">Parse Line</button>
              </div>
            </div>
          </div>
          ${previewRowsHtml}
        </div>
      `;
    } else if (currentTab === 5) {
      host.innerHTML = `
        <div class="vmcc-panel">
          <div class="vmcc-header">
            <div>
              <h3 class="vmcc-title">🎨 5. Portal Content, Bengaluru Branches &amp; Royal Theme Studio</h3>
              <div class="vmcc-sub">Changes save to the unified state store and sync across User Dashboard &amp; Vercel.</div>
            </div>
            <button type="button" class="vmcc-btn-gold" id="vmccSavePortalContentBtn">💾 Save Portal Content &amp; Theme</button>
          </div>

          <div class="vmcc-grid-2" style="margin-bottom:10px;">
            <div>
              <label class="vmcc-lbl">Consultancy Brand Title</label>
              <input id="vmccPcBrand" class="vmcc-inp" value="${esc(pc.brand_name || "")}" />
            </div>
            <div>
              <label class="vmcc-lbl">Official WhatsApp Desk Number</label>
              <input id="vmccPcWhatsapp" class="vmcc-inp" value="${esc(pc.whatsapp_number || "8431825871")}" />
            </div>
            <div>
              <label class="vmcc-lbl">Hero Headline</label>
              <input id="vmccPcHeroTitle" class="vmcc-inp" value="${esc(pc.hero_title || "")}" />
            </div>
            <div>
              <label class="vmcc-lbl">Royal Theme Palette</label>
              <select id="vmccPcTheme" class="vmcc-sel">
                <option value="royal_obsidian_gold" ${pc.theme_preset === "royal_obsidian_gold" ? "selected" : ""}>Royal Obsidian &amp; 24K Gold</option>
                <option value="emerald_imperial" ${pc.theme_preset === "emerald_imperial" ? "selected" : ""}>Imperial Emerald &amp; Gold</option>
                <option value="sapphire_luxury" ${pc.theme_preset === "sapphire_luxury" ? "selected" : ""}>Midnight Sapphire &amp; Champagne</option>
              </select>
            </div>
            <div>
              <label class="vmcc-lbl">Jayanagar Office Address</label>
              <input id="vmccPcJayanagar" class="vmcc-inp" value="${esc(pc.jayanagar_address || "")}" />
            </div>
            <div>
              <label class="vmcc-lbl">Sanjaynagar Office Address</label>
              <input id="vmccPcSanjaynagar" class="vmcc-inp" value="${esc(pc.sanjaynagar_address || "")}" />
            </div>
          </div>
          <div>
            <label class="vmcc-lbl">Live Announcement Ticker</label>
            <input id="vmccPcBanner" class="vmcc-inp" value="${esc(pc.announcement_banner || "")}" />
          </div>
        </div>
      `;
    } else if (currentTab === 6) {
      const counselors = Array.isArray(rb.counselors) ? rb.counselors : [];
      host.innerHTML = `
        <div class="vmcc-panel">
          <div class="vmcc-header">
            <div>
              <h3 class="vmcc-title">🔐 6. Security, Staff RBAC &amp; Vercel Cloud Persistence</h3>
              <div class="vmcc-sub">HMAC-signed cookies, CSRF protection, counselor assignments, and Git/Vercel sync status.</div>
            </div>
            <button type="button" class="vmcc-btn-gold" id="vmccSaveRbacBtn">💾 Save RBAC &amp; Security Policy</button>
          </div>

          <div class="vmcc-grid-2" style="margin-bottom:12px;">
            <div class="vmcc-box">
              <div class="vmcc-lbl">Super Admin Owner</div>
              <input id="vmccRbacSuper" class="vmcc-inp" value="${esc(rb.super_admin || "Vikas Vasista (Founder)")}" />
              <label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:12.5px;color:#cbd5e1;cursor:pointer;">
                <input id="vmccRbacPopups" type="checkbox" ${rb.live_popup_alerts !== false ? "checked" : ""} />
                Trigger Live Pop-Up Alerts on Student Dashboard when Counselors reply
              </label>
            </div>
            <div class="vmcc-box">
              <div class="vmcc-lbl">End-to-End Git &amp; Vercel Storage Status</div>
              <div style="font-size:13px;font-weight:800;color:#6ee7b7;margin-bottom:4px;">● ${esc(ov.durability_mode || "Local Repo Disk (Git-Ready)")}</div>
              <div style="font-size:11.5px;color:#94a3b8;line-height:1.45;">
                Local edits write atomically to <code>data/portal_state.json</code>, <code>data/catalog.json</code>, and <code>data/one_to_one_tickets.db</code> for Git &amp; Vercel deployments. Set <code>SUPABASE_URL</code> + <code>SUPABASE_SERVICE_ROLE_KEY</code> in Vercel Env Vars for permanent cloud write-back across serverless cold starts.
              </div>
            </div>
          </div>

          <div class="vmcc-box">
            <div class="vmcc-lbl" style="margin-bottom:6px;">ACTIVE ADMISSIONS COUNSELORS &amp; BRANCH ASSIGNMENTS</div>
            <table class="vmcc-table">
              <thead>
                <tr><th>Counselor Name</th><th>Role</th><th>Assigned Bengaluru Branch</th></tr>
              </thead>
              <tbody>
                ${counselors.map((c) => `
                  <tr>
                    <td style="font-weight:700;color:#fde68a;">${esc(c.name)}</td>
                    <td>${esc(c.role)}</td>
                    <td>${esc(c.branch)}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (currentTab === 7) {
      host.innerHTML = `
        <div class="vmcc-panel">
          <div class="vmcc-header">
            <div>
              <h3 class="vmcc-title">📜 7. Real-Time Modular Audit Logs (${logs.length})</h3>
              <div class="vmcc-sub">Immutable ledger tracking every Course edit, OCR publish, Ticket update, Portal change, and Sync run.</div>
            </div>
            <button type="button" class="vmcc-btn-ghost" id="vmccRefreshLogsBtn">🔄 Refresh Logs</button>
          </div>
          <div class="vmcc-box" style="max-height:420px;overflow-y:auto;">
            ${logs.length === 0
              ? `<div style="text-align:center;padding:24px;color:#94a3b8;">No audit events recorded yet. Click "Sync All 7 Modules Now" in Overview or update any module to log an event.</div>`
              : `<table class="vmcc-table">
                  <thead><tr><th>Timestamp</th><th>Module</th><th>Action</th><th>Details</th><th>Actor</th></tr></thead>
                  <tbody>
                    ${logs.map((l) => `
                      <tr>
                        <td style="color:#94a3b8;white-space:nowrap;">${esc(l.timestamp)}</td>
                        <td><span style="background:#1e293b;color:#fde68a;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;">${esc(l.module)}</span></td>
                        <td style="font-weight:700;color:#fff;">${esc(l.action)}</td>
                        <td style="color:#cbd5e1;">${esc(l.details)}</td>
                        <td style="color:#6ee7b7;">${esc(l.actor)}</td>
                      </tr>
                    `).join("")}
                  </tbody>
                </table>`
            }
          </div>
        </div>
      `;
    }

    bindDynamicEvents();
  }

  function bindDynamicEvents() {
    document.querySelectorAll("[data-jump-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentTab = parseInt(btn.getAttribute("data-jump-tab"), 10);
        classifyAndIsolateNativeCards();
      });
    });

    const syncBtn = document.getElementById("vmccRunFullSyncBtn");
    if (syncBtn) {
      syncBtn.addEventListener("click", async () => {
        syncBtn.disabled = true;
        syncBtn.textContent = "Syncing...";
        const csrf = await ensureAdminSession();
        const res = await fetch("/api/sync/all", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({})
        });
        const data = await res.json();
        if (data && data.ok) {
          wsState = data.workspace;
          showToast("All 7 modules synced & verified!");
          renderDynamicModuleSlot();
        }
      });
    }

    const parseOcrBtn = document.getElementById("vmccParseOcrLineBtn");
    if (parseOcrBtn) {
      parseOcrBtn.addEventListener("click", () => {
        const raw = (document.getElementById("vmccOcrRawLine").value || "").trim();
        if (!raw) return;
        const parsed = parseFeeTextLines(raw);
        ocrParsedRows = ocrParsedRows.concat(parsed);
        document.getElementById("vmccOcrRawLine").value = "";
        renderDynamicModuleSlot();
      });
    }

    document.querySelectorAll("[data-ocr-idx]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const idx = parseInt(inp.getAttribute("data-ocr-idx"), 10);
        const fld = inp.getAttribute("data-ocr-field");
        if (ocrParsedRows[idx]) {
          ocrParsedRows[idx][fld] = inp.type === "number" ? Number(inp.value || 0) : inp.value;
        }
      });
    });

    const pubOcrBtn = document.getElementById("vmccPublishOcrBtn");
    if (pubOcrBtn) {
      pubOcrBtn.addEventListener("click", async () => {
        pubOcrBtn.disabled = true;
        const collegeKey = document.getElementById("vmccOcrTargetCollege").value;
        const csrf = await ensureAdminSession();
        const res = await fetch("/api/admin/ocr-publish", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({ college_key: collegeKey, courses: ocrParsedRows })
        });
        const data = await res.json();
        if (data && data.ok) {
          wsState = data.workspace;
          ocrParsedRows = [];
          showToast(`Published extracted courses to ${collegeKey} & synced!`);
          renderDynamicModuleSlot();
        } else {
          pubOcrBtn.disabled = false;
          showToast((data && data.error) || "Failed to publish OCR courses.", true);
        }
      });
    }

    const savePcBtn = document.getElementById("vmccSavePortalContentBtn");
    if (savePcBtn) {
      savePcBtn.addEventListener("click", async () => {
        savePcBtn.disabled = true;
        const csrf = await ensureAdminSession();
        const res = await fetch("/api/admin/portal-content", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({
            brand_name: document.getElementById("vmccPcBrand").value,
            whatsapp_number: document.getElementById("vmccPcWhatsapp").value,
            hero_title: document.getElementById("vmccPcHeroTitle").value,
            theme_preset: document.getElementById("vmccPcTheme").value,
            jayanagar_address: document.getElementById("vmccPcJayanagar").value,
            sanjaynagar_address: document.getElementById("vmccPcSanjaynagar").value,
            announcement_banner: document.getElementById("vmccPcBanner").value
          })
        });
        const data = await res.json();
        if (data && data.ok) {
          wsState = data.workspace;
          showToast("Portal Content & Royal Theme saved and synced!");
          renderDynamicModuleSlot();
        }
      });
    }

    const saveRbacBtn = document.getElementById("vmccSaveRbacBtn");
    if (saveRbacBtn) {
      saveRbacBtn.addEventListener("click", async () => {
        saveRbacBtn.disabled = true;
        const csrf = await ensureAdminSession();
        const res = await fetch("/api/admin/rbac", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({
            super_admin: document.getElementById("vmccRbacSuper").value,
            live_popup_alerts: document.getElementById("vmccRbacPopups").checked
          })
        });
        const data = await res.json();
        if (data && data.ok) {
          wsState = data.workspace;
          showToast("Security & Staff RBAC settings saved!");
          renderDynamicModuleSlot();
        }
      });
    }

    const refLogsBtn = document.getElementById("vmccRefreshLogsBtn");
    if (refLogsBtn) {
      refLogsBtn.addEventListener("click", () => loadWorkspaceState(true));
    }
  }

  async function loadWorkspaceState(showFeedback) {
    try {
      const csrf = await ensureAdminSession();
      const res = await fetch("/api/admin/workspace?_t=" + Date.now(), {
        credentials: "same-origin",
        headers: { "X-CSRF-Token": csrf }
      });
      const data = await res.json();
      if (data && data.ok) {
        wsState = data.workspace;
        if (showFeedback) showToast("Workspace state & audit logs refreshed.");
        renderDynamicModuleSlot();
      }
    } catch (_) {}
  }

  function hookTopButtonsAndTabs() {
    document.querySelectorAll("button, a, [role='tab']").forEach((el) => {
      if (el.dataset.vmccHooked === "1") return;
      const txt = (el.textContent || "").trim();

      const tabMatch = txt.match(/([1-7])\.\s*(Overview|Ticket Desk|Colleges|OCR|Portal Content|Security|Audit Logs)/i);
      if (tabMatch) {
        el.dataset.vmccHooked = "1";
        const idx = parseInt(tabMatch[1], 10);
        el.addEventListener("click", () => {
          currentTab = idx;
          setTimeout(classifyAndIsolateNativeCards, 15);
          setTimeout(classifyAndIsolateNativeCards, 120);
        });
      } else if (/Sync Modules/i.test(txt)) {
        el.dataset.vmccHooked = "1";
        el.addEventListener("click", async () => {
          const csrf = await ensureAdminSession();
          const res = await fetch("/api/sync/all", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
            body: JSON.stringify({})
          });
          const data = await res.json();
          if (data && data.ok) {
            wsState = data.workspace;
            showToast("All 7 modules synced across local & cloud stores!");
            classifyAndIsolateNativeCards();
          }
        });
      }
    });
  }

  function boot() {
    hookTopButtonsAndTabs();
    classifyAndIsolateNativeCards();
    loadWorkspaceState(false);

    const obs = new MutationObserver(() => {
      hookTopButtonsAndTabs();
      classifyAndIsolateNativeCards();
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
