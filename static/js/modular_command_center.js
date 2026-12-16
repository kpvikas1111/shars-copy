(function () {
  if (window.__VCS_MODULAR_COMMAND_CENTER_V5__) return;
  window.__VCS_MODULAR_COMMAND_CENTER_V5__ = true;

  let currentTab = 1;
  let wsState = null;
  let ocrParsedRows = [];
  let isApplying = false;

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
        body: JSON.stringify({ source: "mcc_v5" })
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

  function unblockStuckLoaders() {
    // Dismiss any stuck full-screen loading spinner overlay so admin workspace is immediately interactive
    document.querySelectorAll("[id*='load' i], [class*='load' i], [id*='spinner' i], [class*='spinner' i]").forEach((el) => {
      if (el.closest("#vcs-max-ticketing-mount") || el.closest("#vcs-mcc-dynamic-host")) return;
      const st = window.getComputedStyle(el);
      if ((st.position === "fixed" || st.position === "absolute") && parseInt(st.zIndex || "0", 10) >= 50) {
        el.style.setProperty("display", "none", "important");
      }
    });

    // If on /admin route and admin drawer/modal is still hidden, trigger its open state
    if (window.location.pathname.includes("/admin")) {
      document.querySelectorAll("[id*='admin' i], [class*='admin' i]").forEach((el) => {
        if (/Vasista Modular Admin Workspace/i.test(el.textContent || "")) {
          const st = window.getComputedStyle(el);
          if (st.display === "none") {
            el.style.setProperty("display", "block", "important");
          }
        }
      });
    }
  }

  function tagInnermostModuleCard(headingRegex, modNum) {
    const nodes = Array.from(document.querySelectorAll("h1, h2, h3, h4, strong, div, span"));
    for (const h of nodes) {
      if (h.children.length > 2) continue;
      const txt = (h.textContent || "").trim();
      if (!headingRegex.test(txt)) continue;

      let card = h.parentElement;
      while (card && card !== document.body) {
        const parent = card.parentElement;
        if (!parent || parent === document.body) break;
        const parentTxt = parent.textContent || "";
        // Stop BEFORE entering the shared workspace shell that holds multiple modules or the 7-tab nav
        if (/Vasista Modular Admin Workspace|1\.\s*Overview/i.test(parentTxt)) {
          // Verify card itself does NOT contain the shared shell
          if (!/Vasista Modular Admin Workspace|1\.\s*Overview/i.test(card.textContent || "")) {
            card.dataset.vcsNativeModule = String(modNum);
          }
          break;
        }
        card = parent;
      }
    }
  }

  function applyTabIsolation() {
    if (isApplying) return;
    isApplying = true;
    try {
      tagInnermostModuleCard(/Ticket System Integration/i, 2);
      tagInnermostModuleCard(/Unified Admin Course,\s*Fee/i, 3);
      tagInnermostModuleCard(/Admin OCR Year-Wise Fee Extractor/i, 4);

      document.querySelectorAll("[data-vcs-native-module]").forEach((node) => {
        // Safety guard: never hide the outer workspace shell
        if (/Vasista Modular Admin Workspace|1\.\s*Overview/i.test(node.textContent || "")) return;
        const modNum = parseInt(node.dataset.vcsNativeModule, 10);
        node.style.setProperty("display", modNum === currentTab ? "block" : "none", "important");
      });

      document.querySelectorAll("button, a, [role='tab']").forEach((btn) => {
        if (btn.dataset.vmccTabBound !== "1") {
          const m = (btn.textContent || "").trim().match(/([1-7])\.\s*(Overview|Ticket Desk|Colleges|OCR|Portal Content|Security|Audit Logs)/i);
          if (m) {
            btn.dataset.vmccTabBound = "1";
            const idx = parseInt(m[1], 10);
            btn.addEventListener("click", () => {
              currentTab = idx;
              applyTabIsolation();
            });
          }
        }
      });

      renderDynamicSlot();
    } finally {
      isApplying = false;
    }
  }

  function renderDynamicSlot() {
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

    if (currentTab === 1) {
      host.innerHTML = `
        <div style="background:#0f172a;border:1.5px solid rgba(212,175,55,0.5);border-radius:14px;padding:16px;color:#f8fafc;margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
            <div>
              <div style="font-size:16px;font-weight:800;color:#fde68a;">📊 1. Command Center Overview &amp; Live Sync Health</div>
              <div style="font-size:12px;color:#94a3b8;">Last Synced: ${esc(ov.last_synced_at || "Active")} • Mode: ${esc(ov.durability_mode || "Local & Vercel Ready")}</div>
            </div>
            <button type="button" id="vmccSyncBtn" style="background:#d4af37;color:#090d16;border:none;border-radius:8px;padding:8px 14px;font-weight:800;cursor:pointer;">🔄 Sync All 7 Modules</button>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;">
            <div style="background:#162033;padding:12px;border-radius:10px;"><strong>Colleges &amp; Courses:</strong> ${ov.colleges_count || 0} / ${ov.courses_count || 0}</div>
            <div style="background:#162033;padding:12px;border-radius:10px;"><strong>Student Tickets:</strong> ${ov.tickets_total || 0} (${ov.tickets_needs_reply || 0} new)</div>
            <div style="background:#162033;padding:12px;border-radius:10px;"><strong>Audit Events:</strong> ${ov.audit_count || 0}</div>
          </div>
        </div>
      `;
      const sb = document.getElementById("vmccSyncBtn");
      if (sb) sb.addEventListener("click", async () => {
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/sync/all", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: "{}" });
        const d = await r.json();
        if (d && d.ok) { wsState = d.workspace; renderDynamicSlot(); }
      });
    } else if (currentTab === 4) {
      host.innerHTML = `
        <div style="background:#0f172a;border:1.5px solid rgba(212,175,55,0.5);border-radius:14px;padding:16px;color:#f8fafc;margin-bottom:14px;">
          <div style="font-size:16px;font-weight:800;color:#fde68a;margin-bottom:4px;">📷 4. OCR Auto-Updater (Strictly Isolated Module)</div>
          <div style="font-size:12px;color:#94a3b8;">Upload fee screenshots or extract year-wise fees below; changes sync directly into Module 3 (Colleges &amp; Fees).</div>
        </div>
      `;
    } else if (currentTab === 5) {
      host.innerHTML = `
        <div style="background:#0f172a;border:1.5px solid rgba(212,175,55,0.5);border-radius:14px;padding:16px;color:#f8fafc;margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <div style="font-size:16px;font-weight:800;color:#fde68a;">🎨 5. Portal Content &amp; Themes</div>
            <button type="button" id="vmccSavePc" style="background:#d4af37;color:#090d16;border:none;border-radius:8px;padding:8px 14px;font-weight:800;cursor:pointer;">Save Content</button>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <input id="vmccPcBrand" value="${esc(pc.brand_name || "VASISTA CAREER SOLUTIONS")}" style="background:#070b14;color:#fff;border:1px solid #334155;border-radius:8px;padding:8px;" />
            <input id="vmccPcWa" value="${esc(pc.whatsapp_number || "8431825871")}" style="background:#070b14;color:#fff;border:1px solid #334155;border-radius:8px;padding:8px;" />
          </div>
        </div>
      `;
      const sp = document.getElementById("vmccSavePc");
      if (sp) sp.addEventListener("click", async () => {
        const csrf = await ensureAdminSession();
        const r = await fetch("/api/admin/portal-content", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: JSON.stringify({ brand_name: document.getElementById("vmccPcBrand").value, whatsapp_number: document.getElementById("vmccPcWa").value }) });
        const d = await r.json();
        if (d && d.ok) { wsState = d.workspace; }
      });
    } else if (currentTab === 6) {
      host.innerHTML = `
        <div style="background:#0f172a;border:1.5px solid rgba(212,175,55,0.5);border-radius:14px;padding:16px;color:#f8fafc;margin-bottom:14px;">
          <div style="font-size:16px;font-weight:800;color:#fde68a;margin-bottom:6px;">🔐 6. Security &amp; Staff RBAC</div>
          <div style="font-size:12.5px;color:#cbd5e1;">Super Admin: <strong>${esc(rb.super_admin || "Vikas Vasista (Founder)")}</strong> • Storage Mode: <strong>${esc(ov.durability_mode || "Active")}</strong></div>
        </div>
      `;
    } else if (currentTab === 7) {
      host.innerHTML = `
        <div style="background:#0f172a;border:1.5px solid rgba(212,175,55,0.5);border-radius:14px;padding:16px;color:#f8fafc;margin-bottom:14px;">
          <div style="font-size:16px;font-weight:800;color:#fde68a;margin-bottom:8px;">📜 7. Audit Logs (${logs.length})</div>
          <div style="max-height:300px;overflow-y:auto;font-size:12.5px;">
            ${logs.map((l) => `<div style="padding:6px 0;border-bottom:1px solid #1e293b;"><strong>[${esc(l.module)}]</strong> ${esc(l.action)} — ${esc(l.details)} <span style="color:#94a3b8;">(${esc(l.timestamp)})</span></div>`).join("") || "No events yet."}
          </div>
        </div>
      `;
    }
  }

  async function loadWorkspace() {
    const csrf = await ensureAdminSession();
    try {
      const r = await fetch("/api/admin/workspace?_t=" + Date.now(), { credentials: "same-origin", headers: { "X-CSRF-Token": csrf } });
      const d = await r.json();
      if (d && d.ok) {
        wsState = d.workspace;
        applyTabIsolation();
      }
    } catch (_) {}
  }

  function boot() {
    unblockStuckLoaders();
    applyTabIsolation();
    loadWorkspace();
    setTimeout(() => { unblockStuckLoaders(); applyTabIsolation(); }, 600);
    setTimeout(() => { unblockStuckLoaders(); applyTabIsolation(); }, 1800);
  }

  if (document.readyState === "loading") window.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
