(function () {
  if (window.__VCS_MODULAR_COMMAND_CENTER_V9__) return;
  window.__VCS_MODULAR_COMMAND_CENTER_V9__ = true;

  let currentTab = 1; // 1..7, 8 (CRM), 13 (Analytics), 14 (Bulk/Staging), 15 (Permanent DB Vault)
  let wsState = null;
  let crmData = null;
  let analyticsData = null;
  let stagingData = null;
  let vaultInspectorData = null;

  let activeVaultTable = "clients_crm";
  let customVaultSql = "";
  let crmViewMode = "kanban";
  let selectedLeadMobile = null;
  let draggedMobile = null;
  let isApplying = false;

  function esc(str) {
    return String(str === null || str === undefined ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function intVal(v) {
    return parseInt(v || "0", 10) || 0;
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
        body: JSON.stringify({ source: "mcc_v9" })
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
      t.style.cssText = "position:fixed;top:18px;right:18px;z-index:100000;padding:11px 16px;border-radius:10px;font-family:system-ui,sans-serif;font-size:13px;font-weight:700;box-shadow:0 12px 30px rgba(0,0,0,0.5);transition:opacity 0.2s ease;";
      document.body.appendChild(t);
    }
    t.style.background = isError ? "#450a0a" : "#064e3b";
    t.style.border = isError ? "1px solid #f87171" : "1px solid #34d399";
    t.style.color = isError ? "#fecaca" : "#ecfdf5";
    t.textContent = msg;
    t.style.opacity = "1";
    clearTimeout(window.__vcsMccToastTimer);
    window.__vcsMccToastTimer = setTimeout(() => { t.style.opacity = "0"; }, 4200);
  }

  function injectStyles() {
    if (document.getElementById("vcs-mcc-v9-css")) return;
    const st = document.createElement("style");
    st.id = "vcs-mcc-v9-css";
    st.textContent = `
      .vmcc-panel {
        background: linear-gradient(145deg, #0b1120 0%, #111827 100%);
        border: 1.5px solid rgba(212, 175, 55, 0.55);
        border-radius: 16px;
        padding: 18px 20px;
        color: #f8fafc;
        font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.45);
        margin: 14px 0;
        box-sizing: border-box;
      }
      .vmcc-hdr { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; padding-bottom:12px; border-bottom:1px solid #1e293b; margin-bottom:14px; }
      .vmcc-title { font-size:16.5px; font-weight:800; color:#fde68a; margin:0; }
      .vmcc-sub { font-size:12px; color:#94a3b8; margin-top:2px; }
      .vmcc-box { background:#0f172a; border:1px solid #1e293b; border-radius:12px; padding:13px; }
      .vmcc-grid-4 { display:grid; grid-template-columns:repeat(auto-fit,minmax(185px,1fr)); gap:10px; }
      .vmcc-grid-2 { display:grid; grid-template-columns:repeat(auto-fit,minmax(290px,1fr)); gap:12px; }
      .vmcc-lbl { display:block; font-size:10.5px; font-weight:700; color:#94a3b8; text-transform:uppercase; letter-spacing:0.4px; margin-bottom:4px; }
      .vmcc-inp, .vmcc-sel, .vmcc-txt { width:100%; box-sizing:border-box; background:#070b14; color:#f8fafc; border:1px solid #334155; border-radius:8px; padding:8px 10px; font-size:12.5px; outline:none; }
      .vmcc-inp:focus, .vmcc-sel:focus, .vmcc-txt:focus { border-color:#d4af37; }
      .vmcc-gold { background:linear-gradient(135deg,#d4af37 0%,#b48a1e 100%); color:#090d16; border:none; border-radius:8px; padding:8px 14px; font-size:12.5px; font-weight:800; cursor:pointer; }
      .vmcc-green { background:#10b981; color:#042f2e; border:none; border-radius:8px; padding:8px 14px; font-size:12.5px; font-weight:800; cursor:pointer; }
      .vmcc-ghost { background:#1e293b; color:#e2e8f0; border:1px solid #334155; border-radius:8px; padding:7px 12px; font-size:12px; font-weight:700; cursor:pointer; }
      .vmcc-ghost.active { border-color:#d4af37; background:rgba(212,175,55,0.22); color:#fde68a; }
      .vmcc-danger { background:rgba(239,68,68,0.16); color:#fca5a5; border:1px solid rgba(239,68,68,0.45); border-radius:8px; padding:7px 12px; font-size:12px; font-weight:700; cursor:pointer; }
      .vmcc-table { width:100%; border-collapse:collapse; font-size:12px; }
      .vmcc-table th { text-align:left; color:#94a3b8; font-size:11px; padding:8px 10px; border-bottom:1px solid #1e293b; white-space:nowrap; }
      .vmcc-table td { padding:7px 10px; border-bottom:1px solid #162033; vertical-align:middle; max-width:260px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .vmcc-kanban { display:grid; grid-template-columns:repeat(7, minmax(215px, 1fr)); gap:10px; overflow-x:auto; padding-bottom:8px; }
      .vmcc-kcol { background:#090e1a; border:1px solid #1e293b; border-radius:12px; padding:9px; min-height:330px; }
      .vmcc-kcol.drag-over { border-color:#d4af37; background:#131c31; }
      .vmcc-kcard { background:#162033; border:1px solid #263349; border-radius:10px; padding:9px 10px; margin-bottom:8px; cursor:grab; }
      .vmcc-kcard.selected { border-color:#d4af37; background:#1e293b; }
      .vmcc-kcard.overdue { border-left:4px solid #ef4444; }
    `;
    document.head.appendChild(st);
  }

  function unblockStuckLoaders() {
    document.querySelectorAll("[id*='load' i], [class*='load' i], [id*='spinner' i], [class*='spinner' i]").forEach((el) => {
      if (el.closest("#vcs-max-ticketing-mount") || el.closest("#vcs-mcc-dynamic-host")) return;
      const st = window.getComputedStyle(el);
      if ((st.position === "fixed" || st.position === "absolute") && parseInt(st.zIndex || "0", 10) >= 50) {
        el.style.setProperty("display", "none", "important");
      }
    });
    if (window.location.pathname.includes("/admin")) {
      document.querySelectorAll("[id*='admin' i], [class*='admin' i]").forEach((el) => {
        if (/Vasista Modular Admin Workspace/i.test(el.textContent || "") && window.getComputedStyle(el).display === "none") {
          el.style.setProperty("display", "block", "important");
        }
      });
    }
  }

  function tagInnermostModuleCard(headingRegex, modNum) {
    const nodes = Array.from(document.querySelectorAll("h1, h2, h3, h4, strong, div, span"));
    for (const h of nodes) {
      if (h.children.length > 2) continue;
      if (!headingRegex.test((h.textContent || "").trim())) continue;
      let card = h.parentElement;
      while (card && card !== document.body) {
        const parent = card.parentElement;
        if (!parent || parent === document.body) break;
        if (/Vasista Modular Admin Workspace|1\.\s*Overview/i.test(parent.textContent || "")) {
          if (!/Vasista Modular Admin Workspace|1\.\s*Overview/i.test(card.textContent || "")) {
            card.dataset.vcsNativeModule = String(modNum);
          }
          break;
        }
        card = parent;
      }
    }
  }

  function ensureExtendedModuleTabs() {
    const tab7Btn = Array.from(document.querySelectorAll("button, a, [role='tab']")).find((b) =>
      /7\.\s*Audit Logs/i.test((b.textContent || "").trim())
    );
    if (!tab7Btn || !tab7Btn.parentElement) return;
    const bar = tab7Btn.parentElement;
    bar.style.flexWrap = "wrap";
    bar.style.gap = "8px";

    const extraTabs = [
      { id: 8, label: "🎯 8. Lead & Student CRM" },
      { id: 13, label: "📈 13. Search & Conversion Analytics" },
      { id: 14, label: "📦 14. Bulk Data & Staging" },
      { id: 15, label: "🗄️ 15. Permanent Database Vault" },
    ];

    extraTabs.forEach((et) => {
      if (bar.querySelector(`[data-vmcc-ext-tab="${et.id}"]`)) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = tab7Btn.className || "";
      btn.setAttribute("data-vmcc-ext-tab", String(et.id));
      btn.textContent = et.label;
      btn.style.cssText = "background:#162033;color:#e2e8f0;border:1px solid #334155;border-radius:12px;padding:9px 14px;font-size:13px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:6px;";
      btn.addEventListener("click", () => {
        currentTab = et.id;
        applyTabIsolation();
        if (et.id === 8) loadCrmData();
        if (et.id === 13) loadAnalyticsData();
        if (et.id === 14) loadStagingData();
        if (et.id === 15) loadVaultInspectorData();
      });
      bar.appendChild(btn);
    });
  }

  function applyTabIsolation() {
    if (isApplying) return;
    isApplying = true;
    try {
      ensureExtendedModuleTabs();
      tagInnermostModuleCard(/Ticket System Integration/i, 2);
      tagInnermostModuleCard(/Unified Admin Course,\s*Fee/i, 3);
      tagInnermostModuleCard(/Admin OCR Year-Wise Fee Extractor/i, 4);

      document.querySelectorAll("[data-vcs-native-module]").forEach((node) => {
        if (/Vasista Modular Admin Workspace|1\.\s*Overview/i.test(node.textContent || "")) return;
        const modNum = parseInt(node.dataset.vcsNativeModule, 10);
        node.style.setProperty("display", modNum === currentTab ? "block" : "none", "important");
      });

      document.querySelectorAll("button, a, [role='tab']").forEach((btn) => {
        const txt = (btn.textContent || "").trim();
        const m = txt.match(/([1-8]|13|14|15)\.\s*(Overview|Ticket Desk|Colleges|OCR|Portal Content|Security|Audit Logs|Lead|Search|Bulk|Permanent)/i);
        if (m) {
          const idx = parseInt(m[1], 10);
          if (!btn.dataset.vmccTabBound) {
            btn.dataset.vmccTabBound = "1";
            btn.addEventListener("click", () => {
              currentTab = idx;
              applyTabIsolation();
              if (idx === 15) loadVaultInspectorData();
            });
          }
          if (idx === currentTab) {
            btn.style.setProperty("border", "1.5px solid #d4af37", "important");
            btn.style.setProperty("background", "rgba(212, 175, 55, 0.24)", "important");
            btn.style.setProperty("color", "#fde68a", "important");
            btn.style.setProperty("font-weight", "800", "important");
          } else {
            btn.style.removeProperty("border");
            btn.style.removeProperty("background");
            btn.style.removeProperty("color");
          }
        }
      });

      renderDynamicSlot();
    } finally {
      isApplying = false;
    }
  }

  function renderDynamicSlot() {
    injectStyles();
    let host = document.getElementById("vcs-mcc-dynamic-host");
    if (!host) {
      const anchor = document.querySelector("[data-vcs-native-module]");
      if (!anchor || !anchor.parentElement) return;
      host = document.createElement("div");
      host.id = "vcs-mcc-dynamic-host";
      anchor.parentElement.insertBefore(host, anchor);
    }

    if (currentTab === 2 || currentTab === 3) {
      host.innerHTML = "";
      return;
    }

    const ov = (wsState && wsState.overview) || {};
    const pc = (wsState && wsState.portal_content) || {};
    const rb = (wsState && wsState.rbac) || {};
    const logs = (wsState && wsState.audit_logs) || [];
    const vi = vaultInspectorData || {};

    // =========================================================================
    // MODULE 1: OVERVIEW + PERMANENT DATABASE LOCATION CARD
    // =========================================================================
    if (currentTab === 1) {
      host.innerHTML = `
        <div class="vmcc-panel">
          <div class="vmcc-hdr">
            <div>
              <h3 class="vmcc-title">📊 1. Command Center Overview &amp; Permanent Unified Vault</h3>
              <div class="vmcc-sub">Last Synced: ${esc(ov.last_synced_at || "Active")} • All client CRM profiles, tickets, colleges &amp; fees unified in one permanent database</div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="vmcc-ghost" data-jump="15">🗄️ Open Database Inspector (Tab 15)</button>
              <button type="button" id="vmccSyncAllBtn" class="vmcc-gold">🔄 Sync All Modules</button>
            </div>
          </div>

          <div class="vmcc-box" style="border-color:rgba(16,185,129,0.45);margin-bottom:12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
              <div>
                <div class="vmcc-lbl" style="color:#6ee7b7;">🗄️ PERMANENT DATABASE STORAGE LOCATION (ACTIVE &amp; MIRRORED)</div>
                <div style="font-family:monospace;font-size:12.5px;color:#fde68a;font-weight:700;">${esc(vi.db_file_path || "C:\\Projects\\shars-copy\\data\\vcs_permanent_vault.db")}</div>
                <div style="font-size:11.5px;color:#94a3b8;margin-top:3px;">Size: <strong>${vi.db_size_kb || "—"} KB</strong> • Mirrored to <code>data/catalog.json</code>, <code>data/portal_state.json</code> &amp; <code>data/tickets.db</code></div>
              </div>
              <div style="display:flex;gap:8px;">
                <button type="button" class="vmcc-green" data-jump="15">Inspect Live Tables &amp; Rows →</button>
                <a href="/api/admin/vault-download" class="vmcc-ghost" style="text-decoration:none;">⬇ Download .db</a>
              </div>
            </div>
          </div>

          <div class="vmcc-grid-4" style="margin-bottom:12px;">
            <div class="vmcc-box" style="cursor:pointer;" data-jump="3"><div class="vmcc-lbl">Colleges &amp; Courses</div><div style="font-size:20px;font-weight:800;color:#fde68a;">${ov.colleges_count || 0} / ${ov.courses_count || 0}</div></div>
            <div class="vmcc-box" style="cursor:pointer;" data-jump="2"><div class="vmcc-lbl">Active Tickets</div><div style="font-size:20px;font-weight:800;color:#6ee7b7;">${ov.tickets_total || 0} <span style="font-size:12px;color:#fbbf24;">(${ov.tickets_needs_reply || 0} new)</span></div></div>
            <div class="vmcc-box" style="cursor:pointer;" data-jump="8"><div class="vmcc-lbl">Module 8 • Student CRM</div><div style="font-size:15px;font-weight:800;color:#93c5fd;margin-top:4px;">Kanban &amp; Routing →</div></div>
            <div class="vmcc-box" style="cursor:pointer;" data-jump="13"><div class="vmcc-lbl">Module 13 • Search Intent</div><div style="font-size:15px;font-weight:800;color:#fde68a;margin-top:4px;">0-Result &amp; Conversions →</div></div>
          </div>

          <div class="vmcc-grid-4">
            <button type="button" class="vmcc-ghost" data-jump="8">🎯 8. Lead &amp; Student CRM</button>
            <button type="button" class="vmcc-ghost" data-jump="13">📈 13. Search &amp; Conversion Analytics</button>
            <button type="button" class="vmcc-ghost" data-jump="14">📦 14. Bulk Data &amp; Staging</button>
            <button type="button" class="vmcc-ghost" data-jump="15">🗄️ 15. Permanent Database Vault</button>
          </div>
        </div>
      `;
    }
    // =========================================================================
    // MODULE 4: ISOLATED OCR AUTO-UPDATER
    // =========================================================================
    else if (currentTab === 4) {
      host.innerHTML = `
        <div class="vmcc-panel" style="margin-bottom:8px;">
          <div class="vmcc-hdr" style="border:none;padding:0;margin:0;">
            <div>
              <h3 class="vmcc-title">📷 4. OCR Auto-Updater (Isolated Module)</h3>
              <div class="vmcc-sub">Extract fee screenshots below or send scraped rows into Module 14 Staging Sandbox for side-by-side fee diff review.</div>
            </div>
            <button type="button" class="vmcc-ghost" data-jump="14">Open Staging Diff Queue (Module 14) →</button>
          </div>
        </div>
      `;
    }
    // =========================================================================
    // MODULE 5: PORTAL CONTENT & THEMES
    // =========================================================================
    else if (currentTab === 5) {
      host.innerHTML = `
        <div class="vmcc-panel">
          <div class="vmcc-hdr">
            <div>
              <h3 class="vmcc-title">🎨 5. Portal Content, Bengaluru Offices &amp; Royal Theme</h3>
              <div class="vmcc-sub">Stored permanently in unified vault and synced to User Dashboard.</div>
            </div>
            <button type="button" id="vmccSavePcBtn" class="vmcc-gold">💾 Save Portal Content</button>
          </div>
          <div class="vmcc-grid-2">
            <div><label class="vmcc-lbl">Brand Name</label><input id="vmccPcBrand" class="vmcc-inp" value="${esc(pc.brand_name || "VASISTA CAREER SOLUTIONS")}" /></div>
            <div><label class="vmcc-lbl">WhatsApp Number</label><input id="vmccPcWa" class="vmcc-inp" value="${esc(pc.whatsapp_number || "8431825871")}" /></div>
            <div><label class="vmcc-lbl">Jayanagar Office (560011)</label><input id="vmccPcJay" class="vmcc-inp" value="${esc(pc.jayanagar_address || "")}" /></div>
            <div><label class="vmcc-lbl">Sanjaynagar Office (560094)</label><input id="vmccPcSan" class="vmcc-inp" value="${esc(pc.sanjaynagar_address || "")}" /></div>
          </div>
        </div>
      `;
    }
    // =========================================================================
    // MODULE 6: SECURITY & STAFF RBAC
    // =========================================================================
    else if (currentTab === 6) {
      host.innerHTML = `
        <div class="vmcc-panel">
          <div class="vmcc-hdr">
            <div>
              <h3 class="vmcc-title">🔐 6. Security, Staff RBAC &amp; Permanent Cloud Database</h3>
              <div class="vmcc-sub">Super Admin: ${esc(rb.super_admin || "Vikas Vasista (Founder)")} • Unified Permanent Vault Active</div>
            </div>
            <button type="button" class="vmcc-gold" data-jump="15">Inspect Permanent Database →</button>
          </div>
          <div class="vmcc-box" style="font-size:12.5px;color:#cbd5e1;line-height:1.5;">
            <strong>Single Permanent Database (<code>${esc(vi.db_file_path || "data/vcs_permanent_vault.db")}</code>):</strong> Stores all deduplicated student CRM profiles, private counselor call logs, college &amp; fee masters, search analytics, staging queues, and point-in-time snapshots in one unified database mirrored to Git JSON files.
          </div>
        </div>
      `;
    }
    // =========================================================================
    // MODULE 7: AUDIT LOGS
    // =========================================================================
    else if (currentTab === 7) {
      host.innerHTML = `
        <div class="vmcc-panel">
          <div class="vmcc-hdr">
            <div>
              <h3 class="vmcc-title">📜 7. Real-Time Audit Logs (${logs.length})</h3>
              <div class="vmcc-sub">Complete history of CRM updates, fee edits, staging approvals, and snapshot rollbacks.</div>
            </div>
          </div>
          <div class="vmcc-box" style="max-height:360px;overflow-y:auto;">
            ${logs.map((l) => `<div style="padding:7px 0;border-bottom:1px solid #1e293b;font-size:12.5px;"><strong style="color:#fde68a;">[${esc(l.module)}]</strong> <strong>${esc(l.action)}</strong> — ${esc(l.details)} <span style="color:#94a3b8;">(${esc(l.timestamp)})</span></div>`).join("") || "No audit events recorded yet."}
          </div>
        </div>
      `;
    }
    // =========================================================================
    // MODULE 8: LEAD & STUDENT CRM PIPELINE
    // =========================================================================
    else if (currentTab === 8) {
      const crm = crmData || { stages: ["New Inquiry", "Counseling Scheduled", "Visited Office", "Docs Verified", "Seat Blocked", "Admitted", "Dropped"], call_outcomes: [], leads: [], routing_rules: {}, duplicate_count: 0, overdue_count: 0 };
      const leads = crm.leads || [];
      const rules = crm.routing_rules || {};
      if (!selectedLeadMobile && leads.length > 0) selectedLeadMobile = leads[0].mobile;
      const activeLead = leads.find((l) => l.mobile === selectedLeadMobile) || leads[0] || null;

      let pipelineBody = "";
      if (crmViewMode === "kanban") {
        pipelineBody = `
          <div class="vmcc-kanban">
            ${crm.stages.map((stName) => {
              const stLeads = leads.filter((l) => l.stage === stName);
              return `
                <div class="vmcc-kcol" data-drop-stage="${esc(stName)}">
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;padding-bottom:6px;border-bottom:1px solid #1e293b;">
                    <span style="font-size:11.5px;font-weight:800;color:#fde68a;">${esc(stName)}</span>
                    <span style="background:#1e293b;color:#cbd5e1;padding:1px 7px;border-radius:999px;font-size:11px;">${stLeads.length}</span>
                  </div>
                  ${stLeads.map((ld) => `
                    <div class="vmcc-kcard ${activeLead && activeLead.mobile === ld.mobile ? "selected" : ""} ${ld.sla_overdue ? "overdue" : ""}" draggable="true" data-drag-mob="${esc(ld.mobile)}">
                      <div style="font-weight:800;font-size:12.5px;color:#fff;">${esc(ld.name)}</div>
                      <div style="font-size:11px;color:#6ee7b7;">📱 +91 ${esc(ld.mobile)}</div>
                      <div style="font-size:11px;color:#94a3b8;margin-top:2px;">${esc(ld.branch)} • ${esc(ld.stream)}</div>
                      <div style="font-size:10.5px;color:#93c5fd;margin-top:2px;">👤 ${esc(ld.counselor)}</div>
                      <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:5px;">
                        ${ld.sla_overdue ? `<span style="background:rgba(239,68,68,0.2);color:#fca5a5;padding:1px 6px;border-radius:999px;font-size:10px;font-weight:800;">⏰ SLA Overdue</span>` : ""}
                        ${intVal(ld.duplicate_flagged) === 1 ? `<span style="background:rgba(245,158,11,0.2);color:#fde68a;padding:1px 6px;border-radius:999px;font-size:10px;font-weight:800;">🔁 ${ld.inquiry_count}x Repeat Merged</span>` : ""}
                      </div>
                    </div>
                  `).join("") || `<div style="font-size:11px;color:#475569;text-align:center;padding:18px 4px;">Drop lead here</div>`}
                </div>
              `;
            }).join("")}
          </div>
        `;
      } else {
        pipelineBody = `
          <div class="vmcc-box" style="overflow-x:auto;">
            <table class="vmcc-table">
              <thead><tr><th>Student &amp; Mobile</th><th>Office &amp; Stream</th><th>Stage</th><th>Counselor</th><th>Call Outcome</th><th>SLA / Repeat Flags</th></tr></thead>
              <tbody>
                ${leads.map((ld) => `
                  <tr style="cursor:pointer;" data-select-mob="${esc(ld.mobile)}">
                    <td><strong>${esc(ld.name)}</strong><br><span style="color:#6ee7b7;font-size:11px;">+91 ${esc(ld.mobile)}</span></td>
                    <td>${esc(ld.branch)}<br><span style="color:#94a3b8;font-size:11px;">${esc(ld.stream)} • ${esc(ld.preferred_college || "-")}</span></td>
                    <td><span style="background:#1e293b;color:#fde68a;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;">${esc(ld.stage)}</span></td>
                    <td>${esc(ld.counselor)}</td>
                    <td>${esc(ld.call_outcome)}</td>
                    <td>${ld.sla_overdue ? "⏰ Overdue " : ""}${intVal(ld.duplicate_flagged) === 1 ? `🔁 ${ld.inquiry_count}x Merged` : "OK"}</td>
                  </tr>
                `).join("") || `<tr><td colspan="6" style="text-align:center;color:#94a3b8;">No student leads yet. Tickets automatically populate this CRM pipeline.</td></tr>`}
              </tbody>
            </table>
          </div>
        `;
      }

      const inspectorHtml = activeLead ? `
        <div class="vmcc-grid-2" style="margin-top:12px;">
          <div class="vmcc-box">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <span style="font-size:14px;font-weight:800;color:#fde68a;">Lead Profile: ${esc(activeLead.name)} (+91 ${esc(activeLead.mobile)})</span>
              ${intVal(activeLead.duplicate_flagged) === 1 ? `<button type="button" id="vmccAckDupBtn" class="vmcc-ghost" style="font-size:11px;">✓ Acknowledge ${activeLead.inquiry_count}x Merged Tickets</button>` : ""}
            </div>
            <div style="font-size:11.5px;color:#94a3b8;margin-bottom:8px;">Merged Tickets: <strong>${esc((activeLead.ticket_codes_list || []).join(", ") || "Direct Lead")}</strong></div>
            <div class="vmcc-grid-2" style="margin-bottom:8px;">
              <div>
                <label class="vmcc-lbl">Funnel Stage</label>
                <select id="vmccCrmStage" class="vmcc-sel">${crm.stages.map((s) => `<option value="${esc(s)}" ${activeLead.stage === s ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>
              </div>
              <div>
                <label class="vmcc-lbl">Assigned Counselor</label>
                <select id="vmccCrmCounselor" class="vmcc-sel">
                  ${["Vikas Vasista (Founder)", "Senior Counselor - Jayanagar", "Senior Counselor - Sanjaynagar"].map((c) => `<option value="${esc(c)}" ${activeLead.counselor === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
                </select>
              </div>
              <div>
                <label class="vmcc-lbl">Call Outcome Tag</label>
                <select id="vmccCrmOutcome" class="vmcc-sel">${(crm.call_outcomes || []).map((o) => `<option value="${esc(o)}" ${activeLead.call_outcome === o ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>
              </div>
              <div>
                <label class="vmcc-lbl">Next Follow-Up Reminder</label>
                <input id="vmccCrmFollowup" class="vmcc-inp" type="datetime-local" value="${esc((activeLead.next_followup_at || "").replace(" ", "T").slice(0, 16))}" />
              </div>
            </div>
            <button type="button" id="vmccSaveLeadBtn" class="vmcc-gold">💾 Update CRM Stage &amp; Timer</button>
          </div>

          <div class="vmcc-box">
            <div class="vmcc-lbl" style="color:#fca5a5;">🔒 PRIVATE COUNSELOR INTERNAL NOTES &amp; CALL LOGS (HIDDEN FROM PUBLIC TRACKER)</div>
            <div style="max-height:140px;overflow-y:auto;background:#070b14;border:1px solid #1e293b;border-radius:8px;padding:8px;margin-bottom:8px;">
              ${(activeLead.internal_notes || []).map((n) => `
                <div style="padding:5px 0;border-bottom:1px solid #162033;font-size:12px;">
                  <strong style="color:#fde68a;">${esc(n.author)}</strong> ${n.call_outcome ? `[${esc(n.call_outcome)}]` : ""}: ${esc(n.note_text)}
                  <div style="font-size:10px;color:#64748b;">${esc(n.created_at)}</div>
                </div>
              `).join("") || `<div style="color:#64748b;font-size:12px;">No internal counselor notes yet for this student.</div>`}
            </div>
            <div style="display:flex;gap:8px;">
              <input id="vmccPrivateNoteInp" class="vmcc-inp" placeholder="Add private call note (never shown to student)..." />
              <button type="button" id="vmccAddPrivateNoteBtn" class="vmcc-green">Log Note</button>
            </div>
          </div>
        </div>
      ` : "";

      host.innerHTML = `
        <div class="vmcc-panel">
          <div class="vmcc-hdr">
            <div>
              <h3 class="vmcc-title">🎯 8. Lead &amp; Student CRM Pipeline (Jayanagar 560011 &amp; Sanjaynagar 560094)</h3>
              <div class="vmcc-sub">Drag-and-drop Kanban funnel, smart pincode/stream routing, SLA overdue timers, repeat-mobile merger, and private counselor call logs.</div>
            </div>
            <div style="display:flex;gap:7px;align-items:center;">
              <span style="font-size:11.5px;color:#fca5a5;font-weight:700;">⏰ Overdue: ${crm.overdue_count || 0}</span>
              <span style="font-size:11.5px;color:#fde68a;font-weight:700;">🔁 Merged Duplicates: ${crm.duplicate_count || 0}</span>
              <button type="button" id="vmccToggleCrmView" class="vmcc-ghost">${crmViewMode === "kanban" ? "☰ Switch to List View" : "◫ Switch to Kanban Board"}</button>
            </div>
          </div>

          <div class="vmcc-box" style="margin-bottom:12px;">
            <div class="vmcc-lbl" style="color:#fde68a;">SMART LEAD ROUTING RULES (AUTO-ASSIGNS INCOMING TICKETS)</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:8px;align-items:end;">
              <div>
                <label class="vmcc-lbl">Routing Strategy</label>
                <select id="vmccRouteMode" class="vmcc-sel">
                  <option value="office_and_stream" ${rules.mode === "office_and_stream" ? "selected" : ""}>Office Pincode + Stream</option>
                  <option value="round_robin" ${rules.mode === "round_robin" ? "selected" : ""}>Round-Robin Load Balance</option>
                </select>
              </div>
              <div>
                <label class="vmcc-lbl">Jayanagar (560011) Lead</label>
                <input id="vmccRouteJay" class="vmcc-inp" value="${esc(rules.pincode_560011_counselor || "Senior Counselor - Jayanagar")}" />
              </div>
              <div>
                <label class="vmcc-lbl">Sanjaynagar (560094) Lead</label>
                <input id="vmccRouteSan" class="vmcc-inp" value="${esc(rules.pincode_560094_counselor || "Senior Counselor - Sanjaynagar")}" />
              </div>
              <div>
                <label class="vmcc-lbl">SLA Alert Threshold (Hours)</label>
                <input id="vmccRouteSla" class="vmcc-inp" type="number" min="1" value="${esc(rules.sla_hours || 2)}" />
              </div>
              <button type="button" id="vmccSaveRoutingBtn" class="vmcc-gold">Save Routing Rules</button>
            </div>
          </div>

          ${pipelineBody}
          ${inspectorHtml}
        </div>
      `;
    }
    // =========================================================================
    // MODULE 13: SEARCH INTENT & CONVERSION ANALYTICS
    // =========================================================================
    else if (currentTab === 13) {
      const an = analyticsData || { zero_result_searches: [], college_ranking: [], heatmap: { streams: [], budgets: [], matrix: {} }, branch_scorecard: {}, counselor_scorecard: [] };
      const hm = an.heatmap || { streams: [], budgets: [], matrix: {} };
      const bScore = an.branch_scorecard || {};

      host.innerHTML = `
        <div class="vmcc-panel">
          <div class="vmcc-hdr">
            <div>
              <h3 class="vmcc-title">📈 13. Search Intent &amp; Conversion Analytics</h3>
              <div class="vmcc-sub">Live student search intelligence, zero-result keyword gaps, college conversion ratios, stream/budget demand, and branch scorecards.</div>
            </div>
            <button type="button" id="vmccRefreshAnalyticsBtn" class="vmcc-ghost">🔄 Refresh Analytics</button>
          </div>

          <div class="vmcc-grid-2" style="margin-bottom:12px;">
            <div class="vmcc-box">
              <div class="vmcc-lbl" style="color:#fca5a5;">ZERO-RESULT SEARCH TRACKER (MISSING COLLEGES / BRANCHES STUDENTS SEARCHED)</div>
              <table class="vmcc-table">
                <thead><tr><th>Searched Keyword</th><th>Hits</th><th>Last Searched</th><th>Action</th></tr></thead>
                <tbody>
                  ${(an.zero_result_searches || []).map((z) => `
                    <tr>
                      <td style="font-weight:700;color:#fde68a;">"${esc(z.sample_query)}"</td>
                      <td>${z.search_hits}</td>
                      <td style="color:#94a3b8;font-size:11px;">${esc(z.last_searched)}</td>
                      <td><button type="button" class="vmcc-gold" style="padding:3px 8px;font-size:11px;" data-jump="3">+ Add in Colleges</button></td>
                    </tr>
                  `).join("") || `<tr><td colspan="4" style="color:#94a3b8;">No zero-result searches recorded yet. Public directory searches automatically log here.</td></tr>`}
                </tbody>
              </table>
            </div>

            <div class="vmcc-box">
              <div class="vmcc-lbl" style="color:#6ee7b7;">MOST-VIEWED COLLEGES &amp; CONVERSION-TO-TICKET RATIO</div>
              <table class="vmcc-table">
                <thead><tr><th>College</th><th>Views</th><th>Fee Clicks</th><th>Tickets</th><th>Conv %</th></tr></thead>
                <tbody>
                  ${(an.college_ranking || []).slice(0, 8).map((c) => `
                    <tr>
                      <td style="font-weight:700;color:#fff;">${esc(c.display_name)}</td>
                      <td>${c.views}</td>
                      <td>${c.fee_clicks}</td>
                      <td style="color:#fde68a;font-weight:700;">${c.ticket_conversions}</td>
                      <td style="color:#6ee7b7;font-weight:800;">${c.conversion_ratio}%</td>
                    </tr>
                  `).join("") || `<tr><td colspan="5" style="color:#94a3b8;">No college view telemetry yet.</td></tr>`}
                </tbody>
              </table>
            </div>
          </div>

          <div class="vmcc-grid-2">
            <div class="vmcc-box">
              <div class="vmcc-lbl" style="color:#93c5fd;">BUDGET &amp; STREAM DEMAND HEATMAP</div>
              <table class="vmcc-table">
                <thead>
                  <tr><th>Stream</th>${(hm.budgets || []).map((b) => `<th>${esc(b)}</th>`).join("")}</tr>
                </thead>
                <tbody>
                  ${(hm.streams || []).map((st) => `
                    <tr>
                      <td style="font-weight:700;color:#fde68a;">${esc(st)}</td>
                      ${(hm.budgets || []).map((b) => {
                        const val = (hm.matrix && hm.matrix[st] && hm.matrix[st][b]) || 0;
                        const bg = val > 0 ? "background:rgba(212,175,55,0.22);color:#fde68a;font-weight:800;" : "color:#64748b;";
                        return `<td style="${bg}">${val}</td>`;
                      }).join("")}
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>

            <div class="vmcc-box">
              <div class="vmcc-lbl" style="color:#fde68a;">BRANCH &amp; COUNSELOR PERFORMANCE SCORECARD</div>
              <table class="vmcc-table">
                <thead><tr><th>Office / Counselor</th><th>Tickets</th><th>Show-Up Rate</th><th>Closures</th></tr></thead>
                <tbody>
                  ${Object.entries(bScore).map(([bName, s]) => `
                    <tr style="background:rgba(16,185,129,0.08);">
                      <td style="font-weight:800;color:#6ee7b7;">🏢 ${esc(bName)}</td>
                      <td>${s.ticket_volume}</td>
                      <td>${s.show_up_rate}%</td>
                      <td>${s.admitted_count} (${s.closure_rate}%)</td>
                    </tr>
                  `).join("")}
                  ${(an.counselor_scorecard || []).map((cs) => `
                    <tr>
                      <td style="color:#e2e8f0;">👤 ${esc(cs.counselor)}</td>
                      <td>${cs.tickets}</td>
                      <td>${cs.show_up_rate}%</td>
                      <td>${cs.admitted} (${cs.closure_rate}%)</td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;
    }
    // =========================================================================
    // MODULE 14: BULK DATA, VERSIONING & STAGING PIPELINE
    // =========================================================================
    else if (currentTab === 14) {
      const stg = stagingData || { staging_queue: [], snapshots: [], scheduled_jobs: [] };
      const pendingBatches = (stg.staging_queue || []).filter((b) => b.status === "Pending Review");

      host.innerHTML = `
        <div class="vmcc-panel">
          <div class="vmcc-hdr">
            <div>
              <h3 class="vmcc-title">📦 14. Bulk Data, Versioning &amp; Staging Pipeline</h3>
              <div class="vmcc-sub">Side-by-side Staging Diff Sandbox, 5-column CSV Bulk Importer/Exporter, Point-in-Time Snapshot Rollback &amp; Scheduled Publish/Archive.</div>
            </div>
            <div style="display:flex;gap:8px;">
              <a href="/api/admin/bulk-csv/export" class="vmcc-ghost" style="text-decoration:none;">⬇ Export 5-Col CSV Matrix</a>
              <button type="button" id="vmccCreateSnapBtn" class="vmcc-gold">📸 Create Restore Snapshot</button>
            </div>
          </div>

          <div class="vmcc-box" style="margin-bottom:12px;">
            <div class="vmcc-lbl" style="color:#fde68a;">1. STAGING / DRAFT SANDBOX — PENDING REVIEW QUEUE (${pendingBatches.length})</div>
            ${pendingBatches.length === 0
              ? `<div style="font-size:12.5px;color:#94a3b8;padding:8px 0;">No pending batches in staging. Upload a CSV below with "Hold in Staging" to inspect Old Fee vs. New Fee diffs before pushing live.</div>`
              : pendingBatches.map((b) => `
                  <div style="background:#070b14;border:1px solid #334155;border-radius:10px;padding:10px;margin-bottom:8px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                      <div><strong style="color:#fde68a;">${esc(b.batch_title)}</strong> • Target: <strong>${esc(b.college_key)}</strong> (${esc(b.source_type)})</div>
                      <div style="display:flex;gap:6px;">
                        <button type="button" class="vmcc-green" style="padding:5px 10px;font-size:11.5px;" data-approve-batch="${b.id}">✓ Approve &amp; Push Live</button>
                        <button type="button" class="vmcc-danger" style="padding:5px 10px;font-size:11.5px;" data-discard-batch="${b.id}">Discard</button>
                      </div>
                    </div>
                    <table class="vmcc-table">
                      <thead><tr><th>Course</th><th>Type</th><th>Old Base Fee</th><th>New Base Fee</th><th>Old Offer Fee</th><th>New Offer Fee</th></tr></thead>
                      <tbody>
                        ${(b.diffs || []).map((df) => `
                          <tr>
                            <td>${esc(df.course_name)}</td>
                            <td><span style="color:#93c5fd;font-size:11px;font-weight:700;">${esc(df.change_type)}</span></td>
                            <td style="color:#94a3b8;">₹${Number(df.old_base_fee || 0).toLocaleString("en-IN")}</td>
                            <td style="color:#fde68a;font-weight:700;">₹${Number(df.new_base_fee || 0).toLocaleString("en-IN")}</td>
                            <td style="color:#94a3b8;">₹${Number(df.old_offer_fee || 0).toLocaleString("en-IN")}</td>
                            <td style="color:#6ee7b7;font-weight:800;">₹${Number(df.new_offer_fee || 0).toLocaleString("en-IN")}</td>
                          </tr>
                        `).join("")}
                      </tbody>
                    </table>
                  </div>
                `).join("")
            }
          </div>

          <div class="vmcc-box" style="margin-bottom:12px;">
            <div class="vmcc-lbl" style="color:#6ee7b7;">2. CSV BULK IMPORTER (5-COLUMN SCHEMA VALIDATED: College, Course, Duration, Base Yearly Fee, Our Offer Yearly Fee)</div>
            <textarea id="vmccBulkCsvText" class="vmcc-txt" rows="4" placeholder="College,Course,Duration,Base Yearly Fee,Our Offer Yearly Fee&#10;BMSIT,B.E. Computer Science & Engineering,4,750000,720000&#10;RVCE,B.E. Artificial Intelligence & ML,4,1100000,1050000"></textarea>
            <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
              <button type="button" id="vmccStageCsvBtn" class="vmcc-gold">Hold in Staging Sandbox (Review Diff First)</button>
              <button type="button" id="vmccDirectCsvBtn" class="vmcc-green">Validate &amp; Publish Directly Live</button>
            </div>
          </div>

          <div class="vmcc-grid-2">
            <div class="vmcc-box">
              <div class="vmcc-lbl" style="color:#93c5fd;">3. POINT-IN-TIME SNAPSHOT ROLLBACK (${(stg.snapshots || []).length})</div>
              <div style="max-height:190px;overflow-y:auto;">
                ${(stg.snapshots || []).map((sn) => `
                  <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid #1e293b;font-size:12px;">
                    <div><strong>${esc(sn.snapshot_label)}</strong><br><span style="color:#94a3b8;font-size:10.5px;">${esc(sn.created_at)}</span></div>
                    <button type="button" class="vmcc-ghost" style="padding:4px 9px;font-size:11px;" data-restore-snap="${sn.id}">↺ Restore</button>
                  </div>
                `).join("") || `<div style="color:#94a3b8;font-size:12px;">Click "Create Restore Snapshot" above to save a rollback checkpoint.</div>`}
              </div>
            </div>

            <div class="vmcc-box">
              <div class="vmcc-lbl" style="color:#fde68a;">4. SCHEDULED PUBLISH &amp; ACADEMIC-YEAR ARCHIVE</div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
                <select id="vmccSchedType" class="vmcc-sel">
                  <option value="archive_year">Auto-Archive Expired Academic Year</option>
                  <option value="publish_live">Scheduled Midnight Go-Live</option>
                </select>
                <input id="vmccSchedCollege" class="vmcc-inp" value="ALL" placeholder="College Key or ALL" />
                <input id="vmccSchedYear" class="vmcc-inp" value="2026-27" placeholder="Academic Year (e.g. 2026-27)" />
                <input id="vmccSchedTime" class="vmcc-inp" type="datetime-local" value="${new Date().toISOString().slice(0, 16)}" />
              </div>
              <button type="button" id="vmccAddSchedBtn" class="vmcc-gold">Schedule Automation Job</button>
              <div style="margin-top:8px;max-height:95px;overflow-y:auto;font-size:11.5px;">
                ${(stg.scheduled_jobs || []).map((j) => `<div style="padding:4px 0;border-bottom:1px solid #1e293b;"><strong>${esc(j.job_type)}</strong> • ${esc(j.college_key)} (${esc(j.academic_year)}) — <span style="color:#6ee7b7;">${esc(j.status)}</span> @ ${esc(j.execute_at)}</div>`).join("")}
              </div>
            </div>
          </div>
        </div>
      `;
    }
    // =========================================================================
    // MODULE 15: PERMANENT DATABASE VAULT EXPLORER
    // =========================================================================
    else if (currentTab === 15) {
      const tables = vi.tables || [];
      const mirrors = vi.mirror_files || [];
      const cols = vi.columns || [];
      const rows = vi.rows || [];

      host.innerHTML = `
        <div class="vmcc-panel">
          <div class="vmcc-hdr">
            <div>
              <h3 class="vmcc-title">🗄️ 15. Permanent Unified Database Vault &amp; Live Table Explorer</h3>
              <div class="vmcc-sub">Exact disk storage path, mirrored Git JSON files, live record inspector &amp; read-only SQL query console.</div>
            </div>
            <div style="display:flex;gap:8px;">
              <button type="button" id="vmccRefreshVaultBtn" class="vmcc-ghost">🔄 Refresh Tables</button>
              <a href="/api/admin/vault-download" class="vmcc-gold" style="text-decoration:none;">⬇ Download vcs_permanent_vault.db</a>
            </div>
          </div>

          <div class="vmcc-grid-2" style="margin-bottom:12px;">
            <div class="vmcc-box" style="border-color:rgba(16,185,129,0.45);">
              <div class="vmcc-lbl" style="color:#6ee7b7;">PRIMARY UNIFIED SQLITE DATABASE FILE</div>
              <div style="font-family:monospace;font-size:13px;color:#fde68a;font-weight:800;word-break:break-all;">${esc(vi.db_file_path || "C:\\Projects\\shars-copy\\data\\vcs_permanent_vault.db")}</div>
              <div style="font-size:12px;color:#cbd5e1;margin-top:6px;">Disk Size: <strong>${vi.db_size_kb || 0} KB</strong> • Journal Mode: <strong>WAL (Crash-Safe)</strong></div>
            </div>
            <div class="vmcc-box">
              <div class="vmcc-lbl" style="color:#93c5fd;">AUTOMATIC GIT &amp; LOCAL MIRROR FILES</div>
              ${mirrors.map((m) => `
                <div style="font-size:11.5px;padding:3px 0;border-bottom:1px solid #1e293b;">
                  <strong style="color:#e2e8f0;">${esc(m.label)}:</strong> <span style="font-family:monospace;color:#94a3b8;">${esc(m.path)}</span> (${m.size_kb} KB)
                </div>
              `).join("") || `<div style="font-size:12px;color:#94a3b8;">Loading mirror files...</div>`}
            </div>
          </div>

          <div class="vmcc-box" style="margin-bottom:12px;">
            <div class="vmcc-lbl" style="color:#fde68a;">SELECT DATABASE TABLE TO INSPECT LIVE RECORDS</div>
            <div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:6px;">
              ${tables.map((tb) => `
                <button type="button" class="vmcc-ghost ${vi.active_table === tb.table && !customVaultSql ? "active" : ""}" data-vault-table="${esc(tb.table)}">
                  ${esc(tb.table)} <span style="background:#070b14;color:#fde68a;padding:1px 6px;border-radius:999px;font-size:10.5px;margin-left:4px;">${tb.rows}</span>
                </button>
              `).join("")}
            </div>
          </div>

          <div class="vmcc-box" style="margin-bottom:12px;">
            <div class="vmcc-lbl" style="color:#93c5fd;">READ-ONLY SQL INSPECTOR (SELECT QUERIES)</div>
            <div style="display:flex;gap:8px;">
              <input id="vmccVaultSqlInp" class="vmcc-inp" style="font-family:monospace;" value="${esc(customVaultSql)}" placeholder="e.g. SELECT mobile, name, branch, stage, counselor FROM clients_crm" />
              <button type="button" id="vmccRunVaultSqlBtn" class="vmcc-gold">Run Query</button>
              ${customVaultSql ? `<button type="button" id="vmccClearVaultSqlBtn" class="vmcc-ghost">Clear</button>` : ""}
            </div>
            ${vi.query_error ? `<div style="color:#fca5a5;font-size:12px;margin-top:6px;">Error: ${esc(vi.query_error)}</div>` : ""}
          </div>

          <div class="vmcc-box" style="overflow-x:auto;max-height:380px;">
            <div class="vmcc-lbl" style="margin-bottom:8px;">SHOWING ${rows.length} RECORD(S) FROM: <span style="color:#fde68a;">${esc(customVaultSql || vi.active_table || "clients_crm")}</span></div>
            <table class="vmcc-table">
              <thead>
                <tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>
              </thead>
              <tbody>
                ${rows.map((r) => `
                  <tr>${cols.map((c) => `<td title="${esc(r[c])}">${esc(r[c])}</td>`).join("")}</tr>
                `).join("") || `<tr><td colspan="${Math.max(cols.length, 1)}" style="text-align:center;color:#94a3b8;">No rows in this table yet.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    bindDynamicEvents();
  }

  function bindDynamicEvents() {
    document.querySelectorAll("[data-jump]").forEach((el) => {
      el.addEventListener("click", () => {
        currentTab = parseInt(el.getAttribute("data-jump"), 10);
        applyTabIsolation();
        if (currentTab === 8) loadCrmData();
        if (currentTab === 13) loadAnalyticsData();
        if (currentTab === 14) loadStagingData();
        if (currentTab === 15) loadVaultInspectorData();
      });
    });

    const syncAllBtn = document.getElementById("vmccSyncAllBtn");
    if (syncAllBtn) {
      syncAllBtn.addEventListener("click", async () => {
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/sync/all", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: "{}" });
        const d = await r.json();
        if (d && d.ok) { wsState = d.workspace; loadVaultInspectorData(); showToast("All modules & permanent vault synced!"); renderDynamicSlot(); }
      });
    }

    const savePcBtn = document.getElementById("vmccSavePcBtn");
    if (savePcBtn) {
      savePcBtn.addEventListener("click", async () => {
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/admin/portal-content", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({
            brand_name: document.getElementById("vmccPcBrand").value,
            whatsapp_number: document.getElementById("vmccPcWa").value,
            jayanagar_address: document.getElementById("vmccPcJay").value,
            sanjaynagar_address: document.getElementById("vmccPcSan").value
          })
        });
        const d = await r.json();
        if (d && d.ok) { wsState = d.workspace; showToast("Portal content saved to permanent vault!"); }
      });
    }

    // Module 8 Events
    const toggleCrmBtn = document.getElementById("vmccToggleCrmView");
    if (toggleCrmBtn) {
      toggleCrmBtn.addEventListener("click", () => {
        crmViewMode = crmViewMode === "kanban" ? "list" : "kanban";
        renderDynamicSlot();
      });
    }

    document.querySelectorAll("[data-drag-mob]").forEach((card) => {
      card.addEventListener("click", () => {
        selectedLeadMobile = card.getAttribute("data-drag-mob");
        renderDynamicSlot();
      });
      card.addEventListener("dragstart", () => {
        draggedMobile = card.getAttribute("data-drag-mob");
      });
    });

    document.querySelectorAll("[data-drop-stage]").forEach((col) => {
      col.addEventListener("dragover", (e) => { e.preventDefault(); col.classList.add("drag-over"); });
      col.addEventListener("dragleave", () => col.classList.remove("drag-over"));
      col.addEventListener("drop", async (e) => {
        e.preventDefault();
        col.classList.remove("drag-over");
        const targetStage = col.getAttribute("data-drop-stage");
        if (!draggedMobile || !targetStage) return;
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/admin/crm/update", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({ mobile: draggedMobile, stage: targetStage })
        });
        const d = await r.json();
        if (d && d.ok) { crmData = d.crm; showToast(`Moved lead to ${targetStage}`); renderDynamicSlot(); }
      });
    });

    document.querySelectorAll("[data-select-mob]").forEach((row) => {
      row.addEventListener("click", () => {
        selectedLeadMobile = row.getAttribute("data-select-mob");
        renderDynamicSlot();
      });
    });

    const saveLeadBtn = document.getElementById("vmccSaveLeadBtn");
    if (saveLeadBtn && selectedLeadMobile) {
      saveLeadBtn.addEventListener("click", async () => {
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/admin/crm/update", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({
            mobile: selectedLeadMobile,
            stage: document.getElementById("vmccCrmStage").value,
            counselor: document.getElementById("vmccCrmCounselor").value,
            call_outcome: document.getElementById("vmccCrmOutcome").value,
            next_followup_at: document.getElementById("vmccCrmFollowup").value.replace("T", " ")
          })
        });
        const d = await r.json();
        if (d && d.ok) { crmData = d.crm; showToast("Lead stage & follow-up SLA timer updated!"); renderDynamicSlot(); }
      });
    }

    const ackDupBtn = document.getElementById("vmccAckDupBtn");
    if (ackDupBtn && selectedLeadMobile) {
      ackDupBtn.addEventListener("click", async () => {
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/admin/crm/update", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({ mobile: selectedLeadMobile, clear_duplicate: true })
        });
        const d = await r.json();
        if (d && d.ok) { crmData = d.crm; showToast("Merged duplicate history confirmed."); renderDynamicSlot(); }
      });
    }

    const addNoteBtn = document.getElementById("vmccAddPrivateNoteBtn");
    if (addNoteBtn && selectedLeadMobile) {
      addNoteBtn.addEventListener("click", async () => {
        const noteTxt = document.getElementById("vmccPrivateNoteInp").value.trim();
        if (!noteTxt) return;
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/admin/crm/note", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({
            mobile: selectedLeadMobile,
            note_text: noteTxt,
            call_outcome: document.getElementById("vmccCrmOutcome").value
          })
        });
        const d = await r.json();
        if (d && d.ok) { crmData = d.crm; showToast("Private counselor call note logged!"); renderDynamicSlot(); }
      });
    }

    const saveRouteBtn = document.getElementById("vmccSaveRoutingBtn");
    if (saveRouteBtn) {
      saveRouteBtn.addEventListener("click", async () => {
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/admin/crm/routing", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({
            mode: document.getElementById("vmccRouteMode").value,
            pincode_560011_counselor: document.getElementById("vmccRouteJay").value,
            pincode_560094_counselor: document.getElementById("vmccRouteSan").value,
            sla_hours: Number(document.getElementById("vmccRouteSla").value || 2)
          })
        });
        const d = await r.json();
        if (d && d.ok) { crmData = d.crm; showToast("Smart lead routing rules saved!"); renderDynamicSlot(); }
      });
    }

    // Module 13 Events
    const refAnBtn = document.getElementById("vmccRefreshAnalyticsBtn");
    if (refAnBtn) refAnBtn.addEventListener("click", () => loadAnalyticsData(true));

    // Module 14 Events
    const stageCsvBtn = document.getElementById("vmccStageCsvBtn");
    if (stageCsvBtn) {
      stageCsvBtn.addEventListener("click", async () => {
        const csvTxt = document.getElementById("vmccBulkCsvText").value;
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/admin/bulk-csv/import", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({ csv_text: csvTxt, hold_in_staging: true })
        });
        const d = await r.json();
        if (d && d.ok) { stagingData = d.staging; showToast("CSV validated & placed in Staging Sandbox!"); renderDynamicSlot(); }
        else showToast((d && d.error) || "CSV validation error", true);
      });
    }

    const directCsvBtn = document.getElementById("vmccDirectCsvBtn");
    if (directCsvBtn) {
      directCsvBtn.addEventListener("click", async () => {
        const csvTxt = document.getElementById("vmccBulkCsvText").value;
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/admin/bulk-csv/import", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({ csv_text: csvTxt, hold_in_staging: false })
        });
        const d = await r.json();
        if (d && d.ok) { stagingData = d.staging; showToast("CSV validated & published live!"); renderDynamicSlot(); }
        else showToast((d && d.error) || "CSV validation error", true);
      });
    }

    document.querySelectorAll("[data-approve-batch]").forEach((b) => {
      b.addEventListener("click", async () => {
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/admin/staging/decide", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({ batch_id: b.getAttribute("data-approve-batch"), approve: true })
        });
        const d = await r.json();
        if (d && d.ok) { stagingData = d.staging; showToast("Staging batch approved & pushed live!"); renderDynamicSlot(); }
      });
    });

    document.querySelectorAll("[data-discard-batch]").forEach((b) => {
      b.addEventListener("click", async () => {
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/admin/staging/decide", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({ batch_id: b.getAttribute("data-discard-batch"), approve: false })
        });
        const d = await r.json();
        if (d && d.ok) { stagingData = d.staging; showToast("Staging batch discarded."); renderDynamicSlot(); }
      });
    });

    const createSnapBtn = document.getElementById("vmccCreateSnapBtn");
    if (createSnapBtn) {
      createSnapBtn.addEventListener("click", async () => {
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/admin/snapshots/create", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({ label: "Manual Checkpoint " + new Date().toLocaleTimeString() })
        });
        const d = await r.json();
        if (d && d.ok) { stagingData = d.staging; showToast("Point-in-time snapshot saved!"); renderDynamicSlot(); }
      });
    }

    document.querySelectorAll("[data-restore-snap]").forEach((b) => {
      b.addEventListener("click", async () => {
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/admin/snapshots/restore", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({ snapshot_id: b.getAttribute("data-restore-snap") })
        });
        const d = await r.json();
        if (d && d.ok) { stagingData = d.staging; showToast("Restored state from point-in-time snapshot!"); renderDynamicSlot(); }
      });
    });

    const addSchedBtn = document.getElementById("vmccAddSchedBtn");
    if (addSchedBtn) {
      addSchedBtn.addEventListener("click", async () => {
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/admin/scheduled-jobs", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({
            job_type: document.getElementById("vmccSchedType").value,
            college_key: document.getElementById("vmccSchedCollege").value,
            academic_year: document.getElementById("vmccSchedYear").value,
            execute_at: document.getElementById("vmccSchedTime").value.replace("T", " ") + ":00"
          })
        });
        const d = await r.json();
        if (d && d.ok) { stagingData = d.staging; showToast("Scheduled publish/archive job saved!"); renderDynamicSlot(); }
      });
    }

    // Module 15 Permanent Database Vault Events
    const refVaultBtn = document.getElementById("vmccRefreshVaultBtn");
    if (refVaultBtn) refVaultBtn.addEventListener("click", () => loadVaultInspectorData(true));

    document.querySelectorAll("[data-vault-table]").forEach((tbBtn) => {
      tbBtn.addEventListener("click", () => {
        activeVaultTable = tbBtn.getAttribute("data-vault-table");
        customVaultSql = "";
        loadVaultInspectorData();
      });
    });

    const runSqlBtn = document.getElementById("vmccRunVaultSqlBtn");
    if (runSqlBtn) {
      runSqlBtn.addEventListener("click", () => {
        customVaultSql = document.getElementById("vmccVaultSqlInp").value.trim();
        loadVaultInspectorData();
      });
    }

    const clearSqlBtn = document.getElementById("vmccClearVaultSqlBtn");
    if (clearSqlBtn) {
      clearSqlBtn.addEventListener("click", () => {
        customVaultSql = "";
        loadVaultInspectorData();
      });
    }
  }

  async function loadWorkspace() {
    const csrf = await ensureAdminSession();
    try {
      const r = await fetch("/api/admin/workspace?_t=" + Date.now(), { credentials: "same-origin", headers: { "X-CSRF-Token": csrf } });
      const d = await r.json();
      if (d && d.ok) { wsState = d.workspace; applyTabIsolation(); }
    } catch (_) {}
  }

  async function loadCrmData() {
    const csrf = await ensureAdminSession();
    const r = await fetch("/api/admin/crm?_t=" + Date.now(), { credentials: "same-origin", headers: { "X-CSRF-Token": csrf } });
    const d = await r.json();
    if (d && d.ok) { crmData = d.crm; renderDynamicSlot(); }
  }

  async function loadAnalyticsData(toastFlag) {
    const csrf = await ensureAdminSession();
    const r = await fetch("/api/admin/analytics?_t=" + Date.now(), { credentials: "same-origin", headers: { "X-CSRF-Token": csrf } });
    const d = await r.json();
    if (d && d.ok) { analyticsData = d.analytics; if (toastFlag) showToast("Analytics refreshed."); renderDynamicSlot(); }
  }

  async function loadStagingData() {
    const csrf = await ensureAdminSession();
    const r = await fetch("/api/admin/staging?_t=" + Date.now(), { credentials: "same-origin", headers: { "X-CSRF-Token": csrf } });
    const d = await r.json();
    if (d && d.ok) { stagingData = d.staging; renderDynamicSlot(); }
  }

  async function loadVaultInspectorData(toastFlag) {
    try {
      const csrf = await ensureAdminSession();
      let r = await fetch("/api/admin/vault-inspector?_t=" + Date.now(), {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify({ table: activeVaultTable, sql: customVaultSql })
      });
      if (r.status === 403) {
        const freshCsrf = await ensureAdminSession();
        r = await fetch("/api/admin/vault-inspector?_t=" + Date.now(), {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": freshCsrf },
          body: JSON.stringify({ table: activeVaultTable, sql: customVaultSql })
        });
      }
      const d = await r.json();
      if (d && d.ok) {
        vaultInspectorData = d.inspector;
        if (toastFlag) showToast("Permanent Database synced & refreshed (" + (d.inspector.active_table || activeVaultTable) + ").");
        renderDynamicSlot();
      } else if (toastFlag) {
        showToast((d && d.error) || "Failed to load database table.", true);
      }
    } catch (err) {
      if (toastFlag) showToast("Network error syncing database panel.", true);
    }
  }

  // Event delegation so table pills, SQL buttons & sync always fire reliably even during live re-renders
  document.addEventListener("click", (e) => {
    const tbBtn = e.target && e.target.closest("[data-vault-table]");
    if (tbBtn) {
      e.preventDefault();
      e.stopPropagation();
      activeVaultTable = tbBtn.getAttribute("data-vault-table");
      customVaultSql = "";
      loadVaultInspectorData(true);
      return;
    }
    const refBtn = e.target && e.target.closest("#vmccRefreshVaultBtn");
    if (refBtn) {
      e.preventDefault();
      loadVaultInspectorData(true);
      return;
    }
    const sqlBtn = e.target && e.target.closest("#vmccRunVaultSqlBtn");
    if (sqlBtn) {
      e.preventDefault();
      const inp = document.getElementById("vmccVaultSqlInp");
      customVaultSql = inp ? inp.value.trim() : "";
      loadVaultInspectorData(true);
      return;
    }
    const clrBtn = e.target && e.target.closest("#vmccClearVaultSqlBtn");
    if (clrBtn) {
      e.preventDefault();
      customVaultSql = "";
      loadVaultInspectorData(true);
      return;
    }
  }, true);

  setInterval(() => {
    if (!document.hidden && currentTab === 15) {
      const sqlInp = document.getElementById("vmccVaultSqlInp");
      if (sqlInp && document.activeElement === sqlInp) return;
      loadVaultInspectorData(false);
    }
  }, 4000);

  function boot() {
    unblockStuckLoaders();
    applyTabIsolation();
    loadWorkspace();
    loadVaultInspectorData();
    setInterval(() => {
      ensureExtendedModuleTabs();
    }, 800);
  }

  if (document.readyState === "loading") window.addEventListener("DOMContentLoaded", boot);
  else boot();
})();


