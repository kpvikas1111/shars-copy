(function () {
  if (window.__VCS_ADMIN_MAX_V2_LOADED__) return;
  window.__VCS_ADMIN_MAX_V2_LOADED__ = true;

  const CHANNEL_NAME = "vcs_tickets_live_sync";
  const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL_NAME) : null;

  // 5 Dedicated, Non-Overlapping Modules:
  // "tickets" | "ocr" | "catalog" | "settings" | "vault"
  let activeModule = "tickets";
  let ticketViewMode = "split"; // "split" | "table"
  let allTickets = [];
  let selectedTicketId = null;

  // Multi-dimensional Ticket Filters
  let filterStatus = "ALL";
  let filterBranch = "ALL";
  let filterCounselor = "ALL";
  let filterSchedule = "ALL";
  let searchQuery = "";

  let showAddTicketModal = false;
  let draftAdminReplies = {};
  let currentRev = 0;
  let lastHash = "";
  let isSyncing = false;

  // Isolated Auto OCR Pre-Publish Staging State
  let ocrRawInput = "";
  let ocrStagedRows = [];

  let moduleData = {
    settings: {
      announcement: "",
      whatsapp: "8431825871",
      jayanagar_address: "",
      sanjaynagar_address: "",
      office_hours: ""
    },
    colleges: []
  };

  function getAdminCsrf() {
    const meta = document.querySelector('meta[name="vcs-admin-csrf"]');
    return meta ? meta.getAttribute("content") || "" : "";
  }

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function broadcastSync(kind, extra) {
    try {
      if (bc) bc.postMessage(Object.assign({ type: kind || "tickets_updated", ts: Date.now() }, extra || {}));
      localStorage.setItem("vcs_tickets_sync_ping", String(Date.now()));
    } catch (_) {}
  }

  function statusPillStyle(status) {
    const s = String(status || "Pending").toLowerCase();
    if (s === "confirmed") return "background:rgba(16,185,129,0.18);color:#6ee7b7;border:1px solid rgba(16,185,129,0.45);";
    if (s === "rescheduled") return "background:rgba(59,130,246,0.18);color:#93c5fd;border:1px solid rgba(59,130,246,0.45);";
    if (s === "completed") return "background:rgba(148,163,184,0.18);color:#cbd5e1;border:1px solid rgba(148,163,184,0.35);";
    if (s === "cancelled") return "background:rgba(239,68,68,0.18);color:#fca5a5;border:1px solid rgba(239,68,68,0.45);";
    return "background:rgba(245,158,11,0.18);color:#fde68a;border:1px solid rgba(245,158,11,0.45);";
  }

  // Strictly quarantine native/legacy blocks so:
  // 1) Duplicate/broken native "Ticket System Integration & Counselor Scheduler" is removed
  // 2) Auto OCR tools ONLY appear when activeModule === "ocr"
  function isolateNativeAdminModules() {
    const shell = document.getElementById("vcs-admin-shell");
    if (!shell) return;

    let bucket = document.getElementById("vcs-native-quarantine-bucket");
    if (!bucket) {
      bucket = document.createElement("div");
      bucket.id = "vcs-native-quarantine-bucket";
      bucket.style.display = "none";
      document.body.appendChild(bucket);
    }

    Array.from(document.body.children).forEach((el) => {
      if (el === shell || el === bucket || el.tagName === "SCRIPT" || el.tagName === "STYLE" || el.tagName === "LINK") return;
      const txt = (el.textContent || "").trim();
      const idCls = (el.id + " " + el.className).toLowerCase();

      // Remove broken/repetitive native ticket widgets completely
      if (/ticket system integration|counselor scheduler|check your ticket status|one-to-one ticket|no student visit tickets match/i.test(txt)) {
        el.remove();
        return;
      }

      // Classify native elements so OCR NEVER leaks into other modules
      if (/ocr|extract fee|fee sheet|unified admin course.*ocr/i.test(idCls + " " + txt.slice(0, 260))) {
        el.dataset.vcsNativeMod = "ocr";
      } else if (/college|course|package|discount/i.test(idCls + " " + txt.slice(0, 200))) {
        el.dataset.vcsNativeMod = "catalog";
      } else if (/vault|backup|export|sqlite/i.test(idCls + " " + txt.slice(0, 200))) {
        el.dataset.vcsNativeMod = "vault";
      } else {
        el.dataset.vcsNativeMod = "settings";
      }
      bucket.appendChild(el);
    });

    // Also hide any nested OCR badges/buttons inside non-OCR native containers
    bucket.querySelectorAll("[id*='ocr' i], [class*='ocr' i]").forEach((ocrNode) => {
      ocrNode.style.display = activeModule === "ocr" ? "" : "none";
    });

    const slot = document.getElementById("vcs-native-module-slot");
    Array.from(bucket.children).forEach((child) => {
      if (slot && child.dataset.vcsNativeMod === activeModule) {
        child.style.display = "block";
        slot.appendChild(child);
      } else {
        child.style.display = "none";
        bucket.appendChild(child);
      }
    });
  }

  async function loadAllTickets(forceRender) {
    if (isSyncing) return;
    isSyncing = true;
    try {
      const revParam = forceRender ? 0 : currentRev;
      const res = await fetch("/api/tickets?all=1&rev=" + encodeURIComponent(revParam) + "&_t=" + Date.now(), {
        credentials: "same-origin",
        cache: "no-store",
        headers: { "X-CSRF-Token": getAdminCsrf() }
      });
      const data = await res.json();
      if (!data || !data.ok) return;

      if (typeof data.rev === "number") {
        currentRev = data.rev;
      }
      if (data.unchanged && !forceRender) {
        return;
      }

      if (Array.isArray(data.tickets)) {
        const hash = JSON.stringify(data.tickets);
        const activeEl = document.activeElement;
        const isEditingMeta = activeEl && activeEl.closest("#vcs-admin-shell") &&
          (activeEl.classList.contains("vcs-tkt-meta-field") ||
           activeEl.id === "vcs-adm-search-inp" ||
           activeEl.closest("#vcs-module-panel-body[data-mod='ocr']") ||
           activeEl.closest("#vcs-module-panel-body[data-mod='catalog']") ||
           activeEl.closest("#vcs-module-panel-body[data-mod='settings']"));

        if ((hash !== lastHash && !isEditingMeta) || forceRender) {
          lastHash = hash;
          allTickets = data.tickets;
          if (!selectedTicketId && allTickets.length > 0) {
            const waiting = allTickets.find((t) => t.last_sender === "client" && !["Completed", "Cancelled"].includes(t.status));
            selectedTicketId = String((waiting || allTickets[0]).id);
          }
          renderShell();
        }
      }
    } catch (err) {
      console.warn("Admin sync retry:", err);
    } finally {
      isSyncing = false;
    }
  }

  async function loadPortalModules() {
    try {
      const res = await fetch("/api/admin/portal-module?_t=" + Date.now(), {
        credentials: "same-origin",
        headers: { "X-CSRF-Token": getAdminCsrf() }
      });
      const data = await res.json();
      if (data && data.ok) {
        moduleData.settings = Object.assign(moduleData.settings, data.settings || {});
        if (Array.isArray(data.colleges)) {
          moduleData.colleges = data.colleges;
        }
        renderShell();
      }
    } catch (_) {}
  }

  function injectStyles() {
    if (document.getElementById("vcs-admin-max-styles")) return;
    const style = document.createElement("style");
    style.id = "vcs-admin-max-styles";
    style.textContent = `
      body {
        background: #060a12 !important;
        color: #f8fafc !important;
        margin: 0;
        padding: 0;
        font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      }
      #vcs-admin-shell {
        max-width: 1420px;
        margin: 0 auto;
        padding: 14px 18px 32px 18px;
      }
      .vcs-topbar {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 12px;
        background: linear-gradient(135deg, #0f172a 0%, #172033 100%);
        border: 1px solid rgba(212, 175, 55, 0.5);
        border-radius: 14px;
        padding: 14px 18px;
        margin-bottom: 12px;
        box-shadow: 0 12px 32px rgba(0,0,0,0.45);
      }
      .vcs-nav-tabs {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 14px;
        background: #0f172a;
        padding: 8px;
        border-radius: 12px;
        border: 1px solid #1e293b;
      }
      .vcs-mod-tab {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 9px 15px;
        border-radius: 9px;
        border: 1px solid transparent;
        background: transparent;
        color: #94a3b8;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
        transition: all 0.15s ease;
      }
      .vcs-mod-tab:hover { background: #1e293b; color: #f8fafc; }
      .vcs-mod-tab.active {
        background: linear-gradient(135deg, rgba(212,175,55,0.24) 0%, rgba(180,138,30,0.14) 100%);
        border-color: #d4af37;
        color: #fde68a;
      }
      .vcs-filter-bar {
        background: #0f172a;
        border: 1px solid #1e293b;
        border-radius: 12px;
        padding: 12px 14px;
        margin-bottom: 12px;
      }
      .vcs-filter-grid {
        display: grid;
        grid-template-columns: 1.5fr 1fr 1fr 1fr 1fr auto;
        gap: 8px;
        align-items: end;
      }
      @media (max-width: 1120px) {
        .vcs-filter-grid { grid-template-columns: 1fr 1fr; }
      }
      .vcs-split-desk {
        display: grid;
        grid-template-columns: 390px 1fr;
        gap: 14px;
        align-items: start;
      }
      @media (max-width: 960px) {
        .vcs-split-desk { grid-template-columns: 1fr; }
      }
      .vcs-pane {
        background: #0f172a;
        border: 1px solid #1e293b;
        border-radius: 14px;
        padding: 14px;
      }
      .vcs-queue-item {
        background: #162032;
        border: 1px solid #263349;
        border-radius: 10px;
        padding: 11px 12px;
        margin-bottom: 8px;
        cursor: pointer;
        transition: all 0.14s ease;
      }
      .vcs-queue-item:hover { border-color: rgba(212, 175, 55, 0.55); }
      .vcs-queue-item.selected {
        background: #1e293b;
        border-color: #d4af37;
        box-shadow: 0 0 0 1px rgba(212, 175, 55, 0.35);
      }
      .vcs-queue-item.waiting { border-left: 3.5px solid #f59e0b; }
      .vcs-inp, .vcs-sel, .vcs-txt {
        background: #080d18;
        color: #f8fafc;
        border: 1px solid #334155;
        border-radius: 8px;
        padding: 8px 10px;
        font-size: 13px;
        width: 100%;
        box-sizing: border-box;
        outline: none;
      }
      .vcs-inp:focus, .vcs-sel:focus, .vcs-txt:focus { border-color: #d4af37; }
      .vcs-gold-btn {
        background: linear-gradient(135deg, #d4af37 0%, #b48a1e 100%);
        color: #090d16;
        border: none;
        border-radius: 8px;
        padding: 8px 14px;
        font-size: 13px;
        font-weight: 800;
        cursor: pointer;
        white-space: nowrap;
      }
      .vcs-emerald-btn {
        background: #10b981;
        color: #042f2e;
        border: none;
        border-radius: 8px;
        padding: 8px 15px;
        font-size: 13px;
        font-weight: 800;
        cursor: pointer;
        white-space: nowrap;
      }
      .vcs-ghost-btn {
        background: #1e293b;
        color: #e2e8f0;
        border: 1px solid #334155;
        border-radius: 8px;
        padding: 7px 12px;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
      }
      .vcs-danger-btn {
        background: rgba(239, 68, 68, 0.14);
        color: #fca5a5;
        border: 1px solid rgba(239, 68, 68, 0.4);
        border-radius: 8px;
        padding: 7px 11px;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
      }
      .vcs-pill-filter {
        padding: 4px 10px;
        border-radius: 999px;
        font-size: 11.5px;
        font-weight: 700;
        background: #1e293b;
        border: 1px solid #334155;
        color: #cbd5e1;
        cursor: pointer;
      }
      .vcs-pill-filter.active {
        background: rgba(212, 175, 55, 0.22);
        border-color: #d4af37;
        color: #fde68a;
      }
      .vcs-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 12.5px;
      }
      .vcs-table th {
        text-align: left;
        color: #94a3b8;
        font-size: 11px;
        text-transform: uppercase;
        padding: 8px 10px;
        border-bottom: 1px solid #1e293b;
      }
      .vcs-table td {
        padding: 9px 10px;
        border-bottom: 1px solid #162032;
        color: #e2e8f0;
      }
      .vcs-table tr:hover td { background: #162032; }
    `;
    document.head.appendChild(style);
  }

  function getFilteredTickets() {
    const q = searchQuery.trim().toLowerCase();
    const todayStr = new Date().toISOString().slice(0, 10);

    return allTickets.filter((t) => {
      if (filterStatus === "NEEDS_REPLY") {
        if (!(t.last_sender === "client" && !["Completed", "Cancelled"].includes(t.status))) return false;
      } else if (filterStatus !== "ALL" && t.status !== filterStatus) {
        return false;
      }

      if (filterBranch !== "ALL") {
        const b = String(t.branch || "").toLowerCase();
        if (!b.includes(filterBranch.toLowerCase())) return false;
      }

      if (filterCounselor !== "ALL") {
        const c = String(t.counselor || "Vikas Vasista (Founder)").toLowerCase();
        if (!c.includes(filterCounselor.toLowerCase())) return false;
      }

      if (filterSchedule !== "ALL") {
        const vd = String(t.visit_date || "").trim();
        if (filterSchedule === "TODAY" && vd !== todayStr) return false;
        if (filterSchedule === "UPCOMING" && (!vd || vd < todayStr)) return false;
        if (filterSchedule === "UNSCHEDULED" && vd !== "") return false;
      }

      if (!q) return true;
      return (
        String(t.mobile || "").toLowerCase().includes(q) ||
        String(t.name || "").toLowerCase().includes(q) ||
        String(t.ticket_code || "").toLowerCase().includes(q) ||
        String(t.college || "").toLowerCase().includes(q) ||
        String(t.course || "").toLowerCase().includes(q) ||
        String(t.branch || "").toLowerCase().includes(q) ||
        String(t.counselor || "").toLowerCase().includes(q)
      );
    });
  }

  function renderChatThread(t) {
    const msgs = Array.isArray(t.messages) ? t.messages : [];
    if (msgs.length === 0) {
      return `<div style="text-align:center;padding:30px 12px;color:#64748b;font-size:13px;">No chat messages yet on ${esc(t.ticket_code)}. Type a live reply below to alert ${esc(t.name)} immediately.</div>`;
    }
    return msgs.map((m) => {
      const isAdmin = m.sender_role === "admin";
      if (isAdmin) {
        return `
          <div style="display:flex;flex-direction:column;align-items:flex-end;margin-bottom:9px;">
            <div style="max-width:82%;background:linear-gradient(135deg,rgba(16,185,129,0.22),rgba(5,150,105,0.16));border:1px solid rgba(16,185,129,0.45);color:#ecfdf5;border-radius:12px 12px 2px 12px;padding:8px 12px;font-size:13px;line-height:1.45;">
              <div>${esc(m.message)}</div>
              <div style="font-size:10.5px;color:#6ee7b7;margin-top:3px;text-align:right;">${esc(m.sender_name || "Counsellor Desk")} • ${esc(m.created_at || "")}</div>
            </div>
          </div>
        `;
      }
      return `
        <div style="display:flex;flex-direction:column;align-items:flex-start;margin-bottom:9px;">
          <div style="max-width:82%;background:#1e293b;border:1px solid #334155;color:#f8fafc;border-radius:12px 12px 12px 2px;padding:8px 12px;font-size:13px;line-height:1.45;">
            <div style="font-size:10.5px;font-weight:800;color:#fde68a;margin-bottom:2px;">${esc(m.sender_name || t.name || "Student")} (+91 ${esc(t.mobile)})</div>
            <div>${esc(m.message)}</div>
            <div style="font-size:10.5px;color:#94a3b8;margin-top:3px;text-align:right;">${esc(m.created_at || "")}</div>
          </div>
        </div>
      `;
    }).join("");
  }

  async function sendAdminLiveReply(tid, inpEl, btnEl) {
    const text = (inpEl ? inpEl.value : draftAdminReplies[tid] || "").trim();
    if (!text) return;

    if (inpEl) inpEl.disabled = true;
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = "Sending...";
    }

    try {
      const res = await fetch("/api/tickets/reply", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": getAdminCsrf()
        },
        body: JSON.stringify({ id: tid, message: text })
      });
      if (res.ok) {
        delete draftAdminReplies[tid];
        if (inpEl) inpEl.value = "";
        broadcastSync("tickets_updated", { ticket_id: tid, alert: "New reply from Counsellor Desk" });
        await loadAllTickets(true);
      } else {
        if (inpEl) inpEl.disabled = false;
        if (btnEl) {
          btnEl.disabled = false;
          btnEl.textContent = "Send Live Reply";
        }
      }
    } catch (_) {
      if (inpEl) inpEl.disabled = false;
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = "Send Live Reply";
      }
    }
  }

  function exportTicketsCsv(rows) {
    const headers = ["Ticket Code", "Student Name", "Mobile", "Branch", "Counselor", "College", "Course", "Visit Date", "Visit Slot", "Status", "Last Reply", "Created At"];
    const lines = [headers.join(",")];
    rows.forEach((t) => {
      const vals = [
        t.ticket_code, t.name, t.mobile, t.branch, t.counselor, t.college, t.course, t.visit_date, t.visit_slot, t.status, t.admin_reply, t.created_at
      ].map((v) => `"${String(v || "").replace(/"/g, '""')}"`);
      lines.push(vals.join(","));
    });
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "vcs-tickets-" + new Date().toISOString().slice(0, 10) + ".csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function renderTicketsModule() {
    const filtered = getFilteredTickets();
    if (filtered.length > 0 && !filtered.some((t) => String(t.id) === String(selectedTicketId))) {
      selectedTicketId = String(filtered[0].id);
    }
    const activeTicket = filtered.find((t) => String(t.id) === String(selectedTicketId)) || filtered[0] || null;

    const needsReplyCount = allTickets.filter(
      (t) => t.last_sender === "client" && !["Completed", "Cancelled"].includes(t.status)
    ).length;

    const counts = {
      ALL: allTickets.length,
      NEEDS_REPLY: needsReplyCount,
      Pending: allTickets.filter((t) => t.status === "Pending").length,
      Confirmed: allTickets.filter((t) => t.status === "Confirmed").length,
      Rescheduled: allTickets.filter((t) => t.status === "Rescheduled").length,
      Completed: allTickets.filter((t) => t.status === "Completed").length,
      Cancelled: allTickets.filter((t) => t.status === "Cancelled").length
    };

    const filterPills = ["ALL", "NEEDS_REPLY", "Pending", "Confirmed", "Rescheduled", "Completed", "Cancelled"].map((st) => {
      const label = st === "ALL" ? "All Tickets" : (st === "NEEDS_REPLY" ? "Open (Needs Reply)" : st);
      return `<button type="button" class="vcs-pill-filter ${filterStatus === st ? "active" : ""}" data-filter-st="${st}">${label} (${counts[st] || 0})</button>`;
    }).join("");

    const hasActiveFilters = filterStatus !== "ALL" || filterBranch !== "ALL" || filterCounselor !== "ALL" || filterSchedule !== "ALL" || searchQuery.trim() !== "";

    const filterBarHtml = `
      <div class="vcs-filter-bar">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">${filterPills}</div>
          <div style="display:flex;gap:6px;align-items:center;">
            <button type="button" class="vcs-ghost-btn" id="vcsToggleViewModeBtn">${ticketViewMode === "split" ? "⊞ Switch to Table View" : "◫ Switch to Split Live Chat"}</button>
            <button type="button" class="vcs-ghost-btn" id="vcsExportTicketsCsvBtn">⬇ Export CSV</button>
            <button type="button" class="vcs-gold-btn" id="vcsOpenAddTicketBtn">+ New Ticket</button>
          </div>
        </div>

        <div class="vcs-filter-grid">
          <div>
            <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:3px;">SEARCH TICKET ID, STUDENT, MOBILE, OR COLLEGE</label>
            <input id="vcs-adm-search-inp" class="vcs-inp" type="search" value="${esc(searchQuery)}" placeholder="e.g. 8431825871, TKT-2026, BMSIT..." />
          </div>
          <div>
            <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:3px;">STATUS</label>
            <select id="vcsFilterStatusSel" class="vcs-sel">
              <option value="ALL" ${filterStatus === "ALL" ? "selected" : ""}>All Statuses (${counts.ALL})</option>
              <option value="NEEDS_REPLY" ${filterStatus === "NEEDS_REPLY" ? "selected" : ""}>Open / Needs Reply (${counts.NEEDS_REPLY})</option>
              <option value="Pending" ${filterStatus === "Pending" ? "selected" : ""}>Pending (${counts.Pending})</option>
              <option value="Confirmed" ${filterStatus === "Confirmed" ? "selected" : ""}>Confirmed (${counts.Confirmed})</option>
              <option value="Rescheduled" ${filterStatus === "Rescheduled" ? "selected" : ""}>Rescheduled (${counts.Rescheduled})</option>
              <option value="Completed" ${filterStatus === "Completed" ? "selected" : ""}>Completed (${counts.Completed})</option>
              <option value="Cancelled" ${filterStatus === "Cancelled" ? "selected" : ""}>Cancelled (${counts.Cancelled})</option>
            </select>
          </div>
          <div>
            <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:3px;">BENGALURU BRANCH</label>
            <select id="vcsFilterBranchSel" class="vcs-sel">
              <option value="ALL" ${filterBranch === "ALL" ? "selected" : ""}>All Branches</option>
              <option value="Jayanagar" ${filterBranch === "Jayanagar" ? "selected" : ""}>Jayanagar (Near Metro)</option>
              <option value="Sanjaynagar" ${filterBranch === "Sanjaynagar" ? "selected" : ""}>Sanjaynagar Office</option>
              <option value="Online" ${filterBranch === "Online" ? "selected" : ""}>Online 1-to-1 Call</option>
            </select>
          </div>
          <div>
            <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:3px;">ASSIGNED COUNSELOR</label>
            <select id="vcsFilterCounselorSel" class="vcs-sel">
              <option value="ALL" ${filterCounselor === "ALL" ? "selected" : ""}>All Counselors</option>
              <option value="Vikas Vasista" ${filterCounselor === "Vikas Vasista" ? "selected" : ""}>Vikas Vasista (Founder)</option>
              <option value="Jayanagar" ${filterCounselor === "Jayanagar" ? "selected" : ""}>Senior Counselor - Jayanagar</option>
              <option value="Sanjaynagar" ${filterCounselor === "Sanjaynagar" ? "selected" : ""}>Senior Counselor - Sanjaynagar</option>
            </select>
          </div>
          <div>
            <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:3px;">VISIT SCHEDULE</label>
            <select id="vcsFilterScheduleSel" class="vcs-sel">
              <option value="ALL" ${filterSchedule === "ALL" ? "selected" : ""}>All Dates</option>
              <option value="TODAY" ${filterSchedule === "TODAY" ? "selected" : ""}>Today's Visits</option>
              <option value="UPCOMING" ${filterSchedule === "UPCOMING" ? "selected" : ""}>Upcoming Visits</option>
              <option value="UNSCHEDULED" ${filterSchedule === "UNSCHEDULED" ? "selected" : ""}>Unscheduled</option>
            </select>
          </div>
          <div>
            <button type="button" id="vcsResetFiltersBtn" class="vcs-ghost-btn" style="${hasActiveFilters ? "border-color:#d4af37;color:#fde68a;" : ""}">
              Reset (${filtered.length}/${allTickets.length})
            </button>
          </div>
        </div>
      </div>
    `;

    const addModalHtml = showAddTicketModal ? `
      <div class="vcs-pane" style="border-color:#d4af37;margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <span style="font-weight:800;color:#fde68a;font-size:14px;">+ Create &amp; Assign New Student Ticket</span>
          <button type="button" class="vcs-ghost-btn" id="vcsCloseAddTicketBtn">Close</button>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:8px;margin-bottom:8px;">
          <input id="vcsAdmNewMobile" class="vcs-inp" type="tel" value="${esc(searchQuery.replace(/\D/g, "").slice(0, 10))}" placeholder="10-Digit Mobile *" />
          <input id="vcsAdmNewName" class="vcs-inp" type="text" placeholder="Student Name *" />
          <select id="vcsAdmNewBranch" class="vcs-sel">
            <option value="Jayanagar (Near Metro Station)">Jayanagar (Near Metro Station)</option>
            <option value="Sanjaynagar Office">Sanjaynagar Office</option>
            <option value="Online 1-to-1 Call">Online 1-to-1 Call</option>
          </select>
          <select id="vcsAdmNewCounselor" class="vcs-sel">
            <option value="Vikas Vasista (Founder)">Vikas Vasista (Founder)</option>
            <option value="Senior Counselor - Jayanagar">Senior Counselor - Jayanagar</option>
            <option value="Senior Counselor - Sanjaynagar">Senior Counselor - Sanjaynagar</option>
          </select>
          <input id="vcsAdmNewCollege" class="vcs-inp" type="text" placeholder="Preferred College (e.g. BMSIT)" />
          <input id="vcsAdmNewCourse" class="vcs-inp" type="text" placeholder="Course (e.g. B.E. CSE)" />
          <input id="vcsAdmNewDate" class="vcs-inp" type="date" />
          <input id="vcsAdmNewSlot" class="vcs-inp" type="text" placeholder="Time Slot (e.g. 11:30 AM)" />
        </div>
        <div style="display:flex;gap:8px;">
          <input id="vcsAdmNewNotes" class="vcs-inp" type="text" placeholder="Initial query / counselling note..." />
          <button type="button" id="vcsAdmCreateSubmit" class="vcs-gold-btn">Create &amp; Sync Live</button>
        </div>
      </div>
    ` : "";

    let detailPaneHtml = `
      <div class="vcs-pane" style="text-align:center;padding:42px 20px;color:#94a3b8;">
        <div style="font-size:15px;font-weight:700;color:#e2e8f0;margin-bottom:6px;">No tickets match the current filter</div>
        <div style="font-size:13px;margin-bottom:14px;">Click <strong>Reset</strong> to view all ${allTickets.length} tickets, or click <strong>+ New Ticket</strong> to create one immediately.</div>
        <div style="display:flex;gap:8px;justify-content:center;">
          <button type="button" class="vcs-ghost-btn" id="vcsEmptyResetBtn">Reset All Filters</button>
          <button type="button" class="vcs-gold-btn" id="vcsEmptyCreateBtn">+ Create Ticket Now</button>
        </div>
      </div>
    `;

    if (activeTicket) {
      const tid = String(activeTicket.id);
      const draftMsg = draftAdminReplies[tid] || "";
      const waText = encodeURIComponent(
        `Namaste ${activeTicket.name}, your Vasista Career Solutions ticket ${activeTicket.ticket_code} (${activeTicket.status}) is scheduled at ${activeTicket.branch || "Jayanagar"} ${activeTicket.visit_date ? "on " + activeTicket.visit_date : ""} ${activeTicket.visit_slot || ""}.`
      );
      detailPaneHtml = `
        <div class="vcs-pane" data-active-tid="${esc(tid)}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;padding-bottom:12px;border-bottom:1px solid #1e293b;margin-bottom:12px;">
            <div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span style="font-size:17px;font-weight:800;color:#fde68a;">${esc(activeTicket.ticket_code)}</span>
                <span style="font-size:16px;font-weight:700;color:#ffffff;">${esc(activeTicket.name)}</span>
                <span style="padding:2px 9px;border-radius:999px;font-size:11px;font-weight:700;${statusPillStyle(activeTicket.status)}">${esc(activeTicket.status)}</span>
                ${activeTicket.verified ? `<span style="font-size:11px;font-weight:700;color:#6ee7b7;background:rgba(16,185,129,0.14);border:1px solid rgba(16,185,129,0.4);padding:2px 8px;border-radius:999px;">🔒 SHA-256 Verified</span>` : ""}
              </div>
              <div style="font-size:12.5px;color:#cbd5e1;margin-top:5px;">
                <strong>Mobile:</strong> <a href="tel:+91${esc(activeTicket.mobile)}" style="color:#6ee7b7;text-decoration:none;font-weight:700;">+91 ${esc(activeTicket.mobile)}</a>
                &nbsp;|&nbsp; <strong>Counselor:</strong> <span style="color:#fde68a;">${esc(activeTicket.counselor || "Vikas Vasista (Founder)")}</span>
                &nbsp;|&nbsp; <strong>Created:</strong> ${esc(activeTicket.created_at || "")}
              </div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;">
              <a href="https://wa.me/91${esc(activeTicket.mobile)}?text=${waText}" target="_blank" rel="noopener" class="vcs-ghost-btn" style="text-decoration:none;color:#6ee7b7;">WhatsApp Ticket ↗</a>
              <button type="button" class="vcs-danger-btn" id="vcsActiveDeleteBtn">Delete</button>
            </div>
          </div>

          <!-- Full Ticket Scheduler & Access Controls -->
          <div style="background:#162032;border:1px solid #263349;border-radius:12px;padding:12px;margin-bottom:12px;">
            <div style="font-size:11px;font-weight:800;color:#fde68a;margin-bottom:8px;letter-spacing:0.4px;">
              FULL TICKET ACCESS, COUNSELOR ASSIGNMENT &amp; SLOT SCHEDULER
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:8px;margin-bottom:8px;">
              <div>
                <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:3px;">STATUS</label>
                <select id="vcsActiveStatusSel" class="vcs-sel vcs-tkt-meta-field">
                  ${["Pending", "Confirmed", "Rescheduled", "Completed", "Cancelled"].map((s) =>
                    `<option value="${s}" ${activeTicket.status === s ? "selected" : ""}>${s}</option>`
                  ).join("")}
                </select>
              </div>
              <div>
                <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:3px;">ASSIGNED COUNSELOR</label>
                <select id="vcsActiveCounselorSel" class="vcs-sel vcs-tkt-meta-field">
                  ${["Vikas Vasista (Founder)", "Senior Counselor - Jayanagar", "Senior Counselor - Sanjaynagar"].map((c) =>
                    `<option value="${c}" ${(activeTicket.counselor || "Vikas Vasista (Founder)") === c ? "selected" : ""}>${c}</option>`
                  ).join("")}
                </select>
              </div>
              <div>
                <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:3px;">BENGALURU BRANCH</label>
                <select id="vcsActiveBranchSel" class="vcs-sel vcs-tkt-meta-field">
                  ${["Jayanagar (Near Metro Station)", "Sanjaynagar Office", "Online 1-to-1 Call"].map((b) =>
                    `<option value="${b}" ${(activeTicket.branch || "").includes(b.split(" ")[0]) ? "selected" : ""}>${b}</option>`
                  ).join("")}
                </select>
              </div>
              <div>
                <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:3px;">VISIT DATE</label>
                <input id="vcsActiveDateInp" class="vcs-inp vcs-tkt-meta-field" type="date" value="${esc(activeTicket.visit_date || "")}" />
              </div>
              <div>
                <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:3px;">TIME SLOT</label>
                <input id="vcsActiveSlotInp" class="vcs-inp vcs-tkt-meta-field" type="text" value="${esc(activeTicket.visit_slot || "")}" placeholder="e.g. 11:30 AM" />
              </div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr 1fr auto;gap:8px;align-items:end;">
              <div>
                <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:3px;">STUDENT NAME</label>
                <input id="vcsActiveNameInp" class="vcs-inp vcs-tkt-meta-field" type="text" value="${esc(activeTicket.name || "")}" />
              </div>
              <div>
                <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:3px;">PREFERRED COLLEGE</label>
                <input id="vcsActiveCollegeInp" class="vcs-inp vcs-tkt-meta-field" type="text" value="${esc(activeTicket.college || "")}" placeholder="e.g. BMSIT / RVCE" />
              </div>
              <div>
                <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:3px;">COURSE</label>
                <input id="vcsActiveCourseInp" class="vcs-inp vcs-tkt-meta-field" type="text" value="${esc(activeTicket.course || "")}" placeholder="e.g. B.E. CSE" />
              </div>
              <button type="button" id="vcsActiveSaveMetaBtn" class="vcs-gold-btn">Save &amp; Push Live Alert</button>
            </div>
          </div>

          <!-- Live Two-Way Conversation -->
          <div style="background:#080d18;border:1px solid #1e293b;border-radius:12px;padding:12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;font-weight:700;color:#94a3b8;margin-bottom:8px;">
              <span>LIVE TWO-WAY CHAT WITH STUDENT (TRIGGERS INSTANT POP-UP ON USER DASHBOARD)</span>
              <span style="color:#10b981;">● 1.5s Live Sync Active</span>
            </div>
            <div id="vcsAdminActiveThread" style="height:230px;overflow-y:auto;padding-right:4px;margin-bottom:10px;">
              ${renderChatThread(activeTicket)}
            </div>

            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
              <button type="button" class="vcs-pill-filter vcs-quick-preset" data-preset="Confirmed! Please visit our Jayanagar office (Near Metro Station) with 10th & 12th marks cards.">✓ Confirm Jayanagar Visit</button>
              <button type="button" class="vcs-pill-filter vcs-quick-preset" data-preset="Confirmed! Please visit our Sanjaynagar office at your scheduled slot.">✓ Confirm Sanjaynagar Visit</button>
              <button type="button" class="vcs-pill-filter vcs-quick-preset" data-preset="Vikas Vasista will call you shortly to discuss exact management quota package & scholarship options.">📞 Founder Callback</button>
              <button type="button" class="vcs-pill-filter vcs-quick-preset" data-preset="Your visit slot and counselor assignment have been updated on your ticket.">🗓️ Slot Updated</button>
            </div>

            <div style="display:flex;gap:8px;">
              <input
                type="text"
                id="vcsAdminLiveReplyInput"
                class="vcs-inp"
                data-ticket-id="${esc(tid)}"
                value="${esc(draftMsg)}"
                placeholder="Write a live message to ${esc(activeTicket.name)} (press Enter to send immediately)..."
              />
              <button type="button" id="vcsAdminLiveReplyBtn" class="vcs-emerald-btn" data-ticket-id="${esc(tid)}">
                Send Live Reply
              </button>
            </div>
          </div>
        </div>
      `;
    }

    if (ticketViewMode === "table") {
      const tableRows = filtered.length === 0
        ? `<tr><td colspan="9" style="text-align:center;padding:24px;color:#94a3b8;">No tickets match the current filters.</td></tr>`
        : filtered.map((t) => `
          <tr style="cursor:pointer;" data-open-row-tid="${esc(t.id)}">
            <td style="font-weight:800;color:#fde68a;">${esc(t.ticket_code)}</td>
            <td><strong>${esc(t.name)}</strong><br><span style="color:#6ee7b7;font-size:11.5px;">+91 ${esc(t.mobile)}</span></td>
            <td>${esc(t.branch || "Jayanagar")}</td>
            <td>${esc(t.counselor || "Vikas Vasista")}</td>
            <td>${esc(t.college || "-")}<br><span style="color:#94a3b8;font-size:11.5px;">${esc(t.course || "")}</span></td>
            <td>${esc(t.visit_date || "Unscheduled")}<br><span style="color:#94a3b8;font-size:11.5px;">${esc(t.visit_slot || "")}</span></td>
            <td><span style="padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;${statusPillStyle(t.status)}">${esc(t.status)}</span></td>
            <td style="max-width:200px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(t.admin_reply || t.notes || "-")}</td>
            <td><button type="button" class="vcs-gold-btn" style="padding:5px 10px;font-size:11.5px;">Open Chat</button></td>
          </tr>
        `).join("");

      return `
        ${filterBarHtml}
        ${addModalHtml}
        <div class="vcs-pane" style="overflow-x:auto;">
          <table class="vcs-table">
            <thead>
              <tr>
                <th>Ticket ID</th>
                <th>Student &amp; Mobile</th>
                <th>Branch</th>
                <th>Counselor</th>
                <th>College / Course</th>
                <th>Visit Slot</th>
                <th>Status</th>
                <th>Latest Note</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>
      `;
    }

    const queueHtml = filtered.length === 0
      ? `<div style="padding:20px;text-align:center;color:#94a3b8;font-size:13px;">No student visit tickets match the current filter.</div>`
      : filtered.map((t) => {
          const isSel = activeTicket && String(t.id) === String(activeTicket.id);
          const isWaiting = t.last_sender === "client" && !["Completed", "Cancelled"].includes(t.status);
          const msgs = Array.isArray(t.messages) ? t.messages : [];
          const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1].message : (t.notes || "No messages yet");
          return `
            <div class="vcs-queue-item ${isSel ? "selected" : ""} ${isWaiting ? "waiting" : ""}" data-select-tid="${esc(t.id)}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px;">
                <div style="display:flex;align-items:center;gap:6px;">
                  <span style="font-weight:800;color:#fde68a;font-size:13px;">${esc(t.ticket_code)}</span>
                  <span style="font-weight:700;font-size:13px;color:#f8fafc;">${esc(t.name)}</span>
                </div>
                <span style="padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:700;${statusPillStyle(t.status)}">${esc(t.status)}</span>
              </div>
              <div style="font-size:11.5px;color:#6ee7b7;margin-bottom:3px;">
                📱 +91 ${esc(t.mobile)} &nbsp;•&nbsp; <span style="color:#94a3b8;">${esc(t.branch || "Jayanagar")}</span>
              </div>
              <div style="font-size:11px;color:#93c5fd;margin-bottom:4px;">
                👤 ${esc(t.counselor || "Vikas Vasista (Founder)")} ${t.visit_date ? " • 📅 " + esc(t.visit_date) : ""}
              </div>
              <div style="font-size:12px;color:#cbd5e1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                ${isWaiting ? `<span style="color:#fbbf24;font-weight:800;">● Needs Reply: </span>` : ""}${esc(lastMsg)}
              </div>
            </div>
          `;
        }).join("");

    return `
      ${filterBarHtml}
      ${addModalHtml}
      <div class="vcs-split-desk">
        <div class="vcs-pane">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <span style="font-size:12px;font-weight:800;color:#fde68a;">TICKET QUEUE (${filtered.length})</span>
            <span style="font-size:11px;color:#94a3b8;">Click any ticket to manage</span>
          </div>
          <div style="max-height:520px;overflow-y:auto;padding-right:2px;">${queueHtml}</div>
        </div>
        <div>${detailPaneHtml}</div>
      </div>
    `;
  }

  function renderIsolatedOcrModule() {
    const stagedHtml = ocrStagedRows.length === 0
      ? `<div style="color:#94a3b8;font-size:12.5px;padding:10px 0;">Paste raw fee structure text or use the native OCR extractor below to stage parsed courses before publishing to the User Dashboard.</div>`
      : ocrStagedRows.map((r, idx) => `
        <div style="display:grid;grid-template-columns:1.4fr 1.1fr 1fr 1fr 0.8fr auto;gap:8px;align-items:center;background:#162032;padding:8px 10px;border-radius:9px;border:1px solid #263349;margin-bottom:7px;" data-ocr-idx="${idx}">
          <input class="vcs-inp vcs-ocr-col" value="${esc(r.name)}" placeholder="College Name" />
          <input class="vcs-inp vcs-ocr-crs" value="${esc(r.courses)}" placeholder="Course / Branch" />
          <input class="vcs-inp vcs-ocr-yr" value="${esc(r.year_fee)}" placeholder="Base Year-Wise Fee (₹/yr)" />
          <input class="vcs-inp vcs-ocr-pkg" value="${esc(r.package_fee)}" placeholder="Independent Total Package" />
          <input class="vcs-inp vcs-ocr-disc" value="${esc(r.discount)}" placeholder="Discount" />
          <button type="button" class="vcs-danger-btn vcs-ocr-del" data-ocr-idx="${idx}">Remove</button>
        </div>
      `).join("");

    return `
      <div class="vcs-pane" style="border-color:rgba(212,175,55,0.45);">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
          <div>
            <div style="font-size:16px;font-weight:800;color:#fde68a;">📄 Dedicated Auto OCR Fee Sheet Extractor (Isolated Module)</div>
            <div style="font-size:12px;color:#94a3b8;">Only visible in this module. Keeps Total Offer Package Fees strictly independent of Base Year-Wise Fees with pre-publish editing.</div>
          </div>
          ${ocrStagedRows.length > 0 ? `<button type="button" id="vcsPublishOcrBtn" class="vcs-emerald-btn">✓ Publish Staged Courses to Catalog &amp; User Dashboard</button>` : ""}
        </div>

        <div style="background:#080d18;border:1px solid #1e293b;border-radius:10px;padding:12px;margin-bottom:12px;">
          <label style="font-size:11px;font-weight:700;color:#94a3b8;display:block;margin-bottom:6px;">
            PASTE EXTRACTED OCR FEE TEXT / BROCHURE LINES (FORMAT: College | Course | Year Fee | Total Package | Discount)
          </label>
          <textarea id="vcsOcrRawText" class="vcs-txt" rows="4" placeholder="Example:&#10;BMSIT | B.E. CSE | ₹3,50,000/yr | ₹16,50,000 Total Package | ₹1,00,000 Scholarship&#10;RVCE | B.E. ISE | ₹5,00,000/yr | ₹28,00,000 Total Package | Merit Waiver">${esc(ocrRawInput)}</textarea>
          <div style="display:flex;gap:8px;margin-top:8px;">
            <button type="button" id="vcsParseOcrTextBtn" class="vcs-gold-btn">⚡ Auto-Parse into Pre-Publish Staging</button>
            <button type="button" id="vcsClearOcrBtn" class="vcs-ghost-btn">Clear</button>
          </div>
        </div>

        <div id="vcsOcrStagedWrap">${stagedHtml}</div>
        <div id="vcs-native-module-slot" style="margin-top:14px;"></div>
      </div>
    `;
  }

  function renderCatalogModule() {
    const cols = Array.isArray(moduleData.colleges) ? moduleData.colleges : [];
    const rowsHtml = cols.length === 0
      ? `<div style="color:#94a3b8;font-size:13px;padding:12px 0;">No custom college cards added yet. Add a college below or publish from the Auto OCR module.</div>`
      : cols.map((c, idx) => `
        <div style="display:grid;grid-template-columns:1.4fr 1fr 1.1fr 0.9fr 1fr 0.8fr auto auto;gap:8px;align-items:center;background:#162032;padding:9px 11px;border-radius:10px;border:1px solid #263349;margin-bottom:8px;" data-col-idx="${idx}">
          <input class="vcs-inp vcs-col-name" value="${esc(c.name)}" placeholder="College Name" />
          <input class="vcs-inp vcs-col-loc" value="${esc(c.location)}" placeholder="Location" />
          <input class="vcs-inp vcs-col-courses" value="${esc(c.courses)}" placeholder="Courses" />
          <input class="vcs-inp vcs-col-yr" value="${esc(c.year_fee || "")}" placeholder="Year-Wise Fee" />
          <input class="vcs-inp vcs-col-fee" value="${esc(c.package_fee)}" placeholder="Total Package Fee" />
          <input class="vcs-inp vcs-col-disc" value="${esc(c.discount)}" placeholder="Discount" />
          <label style="font-size:12px;color:#cbd5e1;display:flex;align-items:center;gap:4px;white-space:nowrap;cursor:pointer;">
            <input type="checkbox" class="vcs-col-vis" ${c.visible !== false ? "checked" : ""} /> Visible
          </label>
          <button type="button" class="vcs-danger-btn vcs-col-del" data-col-idx="${idx}">Remove</button>
        </div>
      `).join("");

    return `
      <div class="vcs-pane">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
          <div>
            <div style="font-size:15px;font-weight:800;color:#fde68a;">🎓 Colleges, Courses &amp; Fee Packages Module</div>
            <div style="font-size:12px;color:#94a3b8;">Manage college cards, year-wise vs independent total package fees, and User Dashboard visibility.</div>
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" id="vcsAddCollegeRowBtn" class="vcs-ghost-btn">+ Add College</button>
            <button type="button" id="vcsSaveCatalogBtn" class="vcs-gold-btn">Save &amp; Sync Catalog</button>
          </div>
        </div>
        <div id="vcsCatalogRowsWrap">${rowsHtml}</div>
        <div id="vcs-native-module-slot"></div>
      </div>
    `;
  }

  function renderSettingsModule() {
    const s = moduleData.settings || {};
    return `
      <div class="vcs-pane">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
          <div>
            <div style="font-size:15px;font-weight:800;color:#fde68a;">🏛️ Offices, Banners &amp; Portal Settings Module</div>
            <div style="font-size:12px;color:#94a3b8;">Centralized control for Bengaluru office addresses, WhatsApp support, and live announcement banner.</div>
          </div>
          <button type="button" id="vcsSaveSettingsBtn" class="vcs-gold-btn">Save &amp; Sync Settings</button>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
          <div style="grid-column:1/-1;">
            <label style="font-size:11.5px;color:#94a3b8;display:block;margin-bottom:4px;">LIVE ANNOUNCEMENT BANNER (USER DASHBOARD)</label>
            <input id="vcsSetAnnouncement" class="vcs-inp" value="${esc(s.announcement)}" />
          </div>
          <div>
            <label style="font-size:11.5px;color:#94a3b8;display:block;margin-bottom:4px;">PRIMARY WHATSAPP / HELPLINE NUMBER</label>
            <input id="vcsSetWhatsapp" class="vcs-inp" value="${esc(s.whatsapp)}" />
          </div>
          <div>
            <label style="font-size:11.5px;color:#94a3b8;display:block;margin-bottom:4px;">COUNSELLING HOURS</label>
            <input id="vcsSetHours" class="vcs-inp" value="${esc(s.office_hours)}" />
          </div>
          <div>
            <label style="font-size:11.5px;color:#94a3b8;display:block;margin-bottom:4px;">JAYANAGAR BRANCH ADDRESS</label>
            <input id="vcsSetJayanagar" class="vcs-inp" value="${esc(s.jayanagar_address)}" />
          </div>
          <div>
            <label style="font-size:11.5px;color:#94a3b8;display:block;margin-bottom:4px;">SANJAYNAGAR BRANCH ADDRESS</label>
            <input id="vcsSetSanjaynagar" class="vcs-inp" value="${esc(s.sanjaynagar_address)}" />
          </div>
        </div>
        <div id="vcs-native-module-slot" style="margin-top:14px;"></div>
      </div>
    `;
  }

  function renderVaultModule() {
    const verifiedCount = allTickets.filter((t) => t.verified).length;
    return `
      <div class="vcs-pane">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
          <div>
            <div style="font-size:15px;font-weight:800;color:#fde68a;">🔐 Data Vault, Integrity &amp; Live Sync Health</div>
            <div style="font-size:12px;color:#94a3b8;">SQLite WAL + JSON atomic mirror status, HMAC-SHA256 verification, and full state backup.</div>
          </div>
          <button type="button" id="vcsExportBackupBtn" class="vcs-gold-btn">Download Full JSON Backup</button>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:14px;">
          <div style="background:#162032;border:1px solid #263349;border-radius:10px;padding:12px;">
            <div style="font-size:11px;color:#94a3b8;">ATOMIC SYNC REVISION</div>
            <div style="font-size:22px;font-weight:800;color:#fde68a;margin-top:4px;">rev #${esc(currentRev)}</div>
          </div>
          <div style="background:#162032;border:1px solid #263349;border-radius:10px;padding:12px;">
            <div style="font-size:11px;color:#94a3b8;">SHA-256 VERIFIED TICKETS</div>
            <div style="font-size:22px;font-weight:800;color:#6ee7b7;margin-top:4px;">${verifiedCount} / ${allTickets.length}</div>
          </div>
          <div style="background:#162032;border:1px solid #263349;border-radius:10px;padding:12px;">
            <div style="font-size:11px;color:#94a3b8;">SESSION &amp; CSRF PROTECTION</div>
            <div style="font-size:15px;font-weight:800;color:#6ee7b7;margin-top:8px;">● HttpOnly + CSRF Active</div>
          </div>
        </div>
        <div id="vcs-native-module-slot"></div>
      </div>
    `;
  }

  function renderShell() {
    injectStyles();

    const activeEl = document.activeElement;
    let focusedReplyTid = null;
    let selStart = null;
    let selEnd = null;
    if (activeEl && activeEl.id === "vcsAdminLiveReplyInput") {
      focusedReplyTid = activeEl.getAttribute("data-ticket-id");
      draftAdminReplies[focusedReplyTid] = activeEl.value;
      selStart = activeEl.selectionStart;
      selEnd = activeEl.selectionEnd;
    }

    let shell = document.getElementById("vcs-admin-shell");
    if (!shell) {
      shell = document.createElement("div");
      shell.id = "vcs-admin-shell";
      document.body.prepend(shell);
    }

    const needsReplyCount = allTickets.filter(
      (t) => t.last_sender === "client" && !["Completed", "Cancelled"].includes(t.status)
    ).length;

    let moduleBodyHtml = "";
    if (activeModule === "tickets") moduleBodyHtml = renderTicketsModule();
    else if (activeModule === "ocr") moduleBodyHtml = renderIsolatedOcrModule();
    else if (activeModule === "catalog") moduleBodyHtml = renderCatalogModule();
    else if (activeModule === "settings") moduleBodyHtml = renderSettingsModule();
    else moduleBodyHtml = renderVaultModule();

    shell.innerHTML = `
      <header class="vcs-topbar">
        <div>
          <div style="font-size:18px;font-weight:800;color:#fde68a;letter-spacing:0.2px;">
            Vasista Career Solutions • Admin Command Center (Max Edition)
          </div>
          <div style="font-size:12px;color:#94a3b8;margin-top:2px;">
            Full-access live ticketing with multi-filters, isolated Auto OCR module, and instant User Dashboard pop-up sync.
          </div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <span style="font-size:12px;font-weight:700;color:#6ee7b7;background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.35);padding:5px 10px;border-radius:999px;">
            ● Live Synced (rev #${esc(currentRev)})
          </span>
          <a href="/" target="_blank" rel="noopener" class="vcs-ghost-btn" style="text-decoration:none;">Open User Dashboard ↗</a>
          <button type="button" class="vcs-ghost-btn" id="vcsGlobalSyncBtn">↻ Sync Now</button>
        </div>
      </header>

      <nav class="vcs-nav-tabs" aria-label="Admin Modules">
        <button type="button" class="vcs-mod-tab ${activeModule === "tickets" ? "active" : ""}" data-mod-tab="tickets">
          <span>🎫 Ticketing System &amp; Live Chat</span>
          <span style="background:#1e293b;padding:2px 7px;border-radius:999px;font-size:11px;">${allTickets.length}</span>
          ${needsReplyCount > 0 ? `<span style="background:#f59e0b;color:#090d16;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:800;">${needsReplyCount} Needs Reply</span>` : ""}
        </button>
        <button type="button" class="vcs-mod-tab ${activeModule === "ocr" ? "active" : ""}" data-mod-tab="ocr">
          <span>📄 Auto OCR Extractor</span>
        </button>
        <button type="button" class="vcs-mod-tab ${activeModule === "catalog" ? "active" : ""}" data-mod-tab="catalog">
          <span>🎓 Colleges &amp; Fee Catalog</span>
          <span style="background:#1e293b;padding:2px 7px;border-radius:999px;font-size:11px;">${(moduleData.colleges || []).length}</span>
        </button>
        <button type="button" class="vcs-mod-tab ${activeModule === "settings" ? "active" : ""}" data-mod-tab="settings">
          <span>🏛️ Offices &amp; Banners</span>
        </button>
        <button type="button" class="vcs-mod-tab ${activeModule === "vault" ? "active" : ""}" data-mod-tab="vault">
          <span>🔐 Vault &amp; Sync</span>
        </button>
      </nav>

      <main id="vcs-module-panel-body" data-mod="${activeModule}">
        ${moduleBodyHtml}
      </main>
    `;

    isolateNativeAdminModules();

    const threadBox = document.getElementById("vcsAdminActiveThread");
    if (threadBox) {
      threadBox.scrollTop = threadBox.scrollHeight;
    }

    // Top-level module tabs
    shell.querySelectorAll("[data-mod-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeModule = btn.getAttribute("data-mod-tab");
        renderShell();
      });
    });

    document.getElementById("vcsGlobalSyncBtn").addEventListener("click", () => {
      loadAllTickets(true);
      loadPortalModules();
    });

    // Module 1: Ticketing System (Max Version)
    if (activeModule === "tickets") {
      const sInp = document.getElementById("vcs-adm-search-inp");
      if (sInp) {
        sInp.addEventListener("input", (e) => {
          searchQuery = e.target.value;
          renderShell();
          const restored = document.getElementById("vcs-adm-search-inp");
          if (restored) {
            restored.focus();
            restored.setSelectionRange(restored.value.length, restored.value.length);
          }
        });
      }

      shell.querySelectorAll("[data-filter-st]").forEach((btn) => {
        btn.addEventListener("click", () => {
          filterStatus = btn.getAttribute("data-filter-st");
          renderShell();
        });
      });

      const stSel = document.getElementById("vcsFilterStatusSel");
      if (stSel) stSel.addEventListener("change", () => { filterStatus = stSel.value; renderShell(); });

      const brSel = document.getElementById("vcsFilterBranchSel");
      if (brSel) brSel.addEventListener("change", () => { filterBranch = brSel.value; renderShell(); });

      const coSel = document.getElementById("vcsFilterCounselorSel");
      if (coSel) coSel.addEventListener("change", () => { filterCounselor = coSel.value; renderShell(); });

      const scSel = document.getElementById("vcsFilterScheduleSel");
      if (scSel) scSel.addEventListener("change", () => { filterSchedule = scSel.value; renderShell(); });

      const resetAllFilters = () => {
        filterStatus = "ALL";
        filterBranch = "ALL";
        filterCounselor = "ALL";
        filterSchedule = "ALL";
        searchQuery = "";
        renderShell();
      };

      const resetBtn = document.getElementById("vcsResetFiltersBtn");
      if (resetBtn) resetBtn.addEventListener("click", resetAllFilters);

      const emptyResetBtn = document.getElementById("vcsEmptyResetBtn");
      if (emptyResetBtn) emptyResetBtn.addEventListener("click", resetAllFilters);

      const emptyCreateBtn = document.getElementById("vcsEmptyCreateBtn");
      if (emptyCreateBtn) emptyCreateBtn.addEventListener("click", () => { showAddTicketModal = true; renderShell(); });

      const toggleViewBtn = document.getElementById("vcsToggleViewModeBtn");
      if (toggleViewBtn) {
        toggleViewBtn.addEventListener("click", () => {
          ticketViewMode = ticketViewMode === "split" ? "table" : "split";
          renderShell();
        });
      }

      const expCsvBtn = document.getElementById("vcsExportTicketsCsvBtn");
      if (expCsvBtn) {
        expCsvBtn.addEventListener("click", () => exportTicketsCsv(getFilteredTickets()));
      }

      shell.querySelectorAll("[data-select-tid]").forEach((item) => {
        item.addEventListener("click", () => {
          selectedTicketId = item.getAttribute("data-select-tid");
          renderShell();
        });
      });

      shell.querySelectorAll("[data-open-row-tid]").forEach((row) => {
        row.addEventListener("click", () => {
          selectedTicketId = row.getAttribute("data-open-row-tid");
          ticketViewMode = "split";
          renderShell();
        });
      });

      const openAdd = document.getElementById("vcsOpenAddTicketBtn");
      if (openAdd) openAdd.addEventListener("click", () => { showAddTicketModal = !showAddTicketModal; renderShell(); });

      const closeAdd = document.getElementById("vcsCloseAddTicketBtn");
      if (closeAdd) closeAdd.addEventListener("click", () => { showAddTicketModal = false; renderShell(); });

      const createSubmit = document.getElementById("vcsAdmCreateSubmit");
      if (createSubmit) {
        createSubmit.addEventListener("click", async () => {
          createSubmit.disabled = true;
          createSubmit.textContent = "Creating...";
          const payload = {
            mobile: document.getElementById("vcsAdmNewMobile").value,
            name: document.getElementById("vcsAdmNewName").value,
            branch: document.getElementById("vcsAdmNewBranch").value,
            counselor: document.getElementById("vcsAdmNewCounselor").value,
            college: document.getElementById("vcsAdmNewCollege").value,
            course: document.getElementById("vcsAdmNewCourse").value,
            visit_date: document.getElementById("vcsAdmNewDate").value,
            visit_slot: document.getElementById("vcsAdmNewSlot").value,
            notes: document.getElementById("vcsAdmNewNotes").value
          };
          const res = await fetch("/api/tickets", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": getAdminCsrf() },
            body: JSON.stringify(payload)
          });
          const data = await res.json();
          if (res.ok && data.ok) {
            showAddTicketModal = false;
            filterStatus = "ALL";
            searchQuery = "";
            if (data.ticket && data.ticket.id) selectedTicketId = String(data.ticket.id);
            broadcastSync("tickets_updated", { ticket_id: selectedTicketId, alert: "New counselling ticket scheduled" });
            await loadAllTickets(true);
          } else {
            createSubmit.disabled = false;
            createSubmit.textContent = "Create & Sync Live";
          }
        });
      }

      const replyInp = document.getElementById("vcsAdminLiveReplyInput");
      const replyBtn = document.getElementById("vcsAdminLiveReplyBtn");
      if (replyInp && replyBtn) {
        const tid = replyInp.getAttribute("data-ticket-id");
        replyInp.addEventListener("input", () => { draftAdminReplies[tid] = replyInp.value; });
        replyInp.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            sendAdminLiveReply(tid, replyInp, replyBtn);
          }
        });
        replyBtn.addEventListener("click", () => sendAdminLiveReply(tid, replyInp, replyBtn));

        shell.querySelectorAll(".vcs-quick-preset").forEach((pBtn) => {
          pBtn.addEventListener("click", () => {
            const presetText = pBtn.getAttribute("data-preset") || "";
            replyInp.value = presetText;
            draftAdminReplies[tid] = presetText;
            replyInp.focus();
          });
        });
      }

      const saveMetaBtn = document.getElementById("vcsActiveSaveMetaBtn");
      if (saveMetaBtn && selectedTicketId) {
        saveMetaBtn.addEventListener("click", async () => {
          saveMetaBtn.disabled = true;
          saveMetaBtn.textContent = "Pushing Live...";
          const payload = {
            id: selectedTicketId,
            status: document.getElementById("vcsActiveStatusSel").value,
            counselor: document.getElementById("vcsActiveCounselorSel").value,
            branch: document.getElementById("vcsActiveBranchSel").value,
            visit_date: document.getElementById("vcsActiveDateInp").value,
            visit_slot: document.getElementById("vcsActiveSlotInp").value.trim(),
            name: document.getElementById("vcsActiveNameInp").value.trim(),
            college: document.getElementById("vcsActiveCollegeInp").value.trim(),
            course: document.getElementById("vcsActiveCourseInp").value.trim()
          };
          await fetch("/api/tickets/update", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": getAdminCsrf() },
            body: JSON.stringify(payload)
          });
          broadcastSync("tickets_updated", { ticket_id: selectedTicketId, alert: "Ticket status & slot updated" });
          await loadAllTickets(true);
        });
      }

      const delBtn = document.getElementById("vcsActiveDeleteBtn");
      if (delBtn && selectedTicketId) {
        delBtn.addEventListener("click", async () => {
          delBtn.disabled = true;
          const deletedId = selectedTicketId;
          await fetch("/api/tickets/delete", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": getAdminCsrf() },
            body: JSON.stringify({ id: deletedId })
          });
          delete draftAdminReplies[deletedId];
          selectedTicketId = null;
          broadcastSync("tickets_updated");
          await loadAllTickets(true);
        });
      }
    }

    // Module 2: Dedicated Auto OCR Extractor
    if (activeModule === "ocr") {
      const rawBox = document.getElementById("vcsOcrRawText");
      if (rawBox) {
        rawBox.addEventListener("input", () => { ocrRawInput = rawBox.value; });
      }
      const parseBtn = document.getElementById("vcsParseOcrTextBtn");
      if (parseBtn) {
        parseBtn.addEventListener("click", () => {
          const lines = (rawBox ? rawBox.value : ocrRawInput).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
          const parsed = [];
          lines.forEach((line) => {
            const parts = line.split("|").map((p) => p.trim());
            if (parts.length >= 2) {
              parsed.push({
                name: parts[0] || "",
                courses: parts[1] || "B.E. / B.Tech",
                year_fee: parts[2] || "",
                package_fee: parts[3] || "",
                discount: parts[4] || ""
              });
            }
          });
          if (parsed.length > 0) {
            ocrStagedRows = parsed;
            renderShell();
          }
        });
      }
      const clearOcr = document.getElementById("vcsClearOcrBtn");
      if (clearOcr) {
        clearOcr.addEventListener("click", () => {
          ocrRawInput = "";
          ocrStagedRows = [];
          renderShell();
        });
      }
      shell.querySelectorAll(".vcs-ocr-del").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.getAttribute("data-ocr-idx"));
          ocrStagedRows.splice(idx, 1);
          renderShell();
        });
      });
      const pubOcrBtn = document.getElementById("vcsPublishOcrBtn");
      if (pubOcrBtn) {
        pubOcrBtn.addEventListener("click", async () => {
          pubOcrBtn.disabled = true;
          pubOcrBtn.textContent = "Publishing...";
          const staged = Array.from(shell.querySelectorAll("[data-ocr-idx]")).map((row) => ({
            name: row.querySelector(".vcs-ocr-col").value.trim(),
            location: "Bengaluru",
            courses: row.querySelector(".vcs-ocr-crs").value.trim(),
            year_fee: row.querySelector(".vcs-ocr-yr").value.trim(),
            package_fee: row.querySelector(".vcs-ocr-pkg").value.trim(),
            discount: row.querySelector(".vcs-ocr-disc").value.trim(),
            visible: true
          })).filter((c) => c.name);

          const mergedColleges = (moduleData.colleges || []).concat(staged);
          const res = await fetch("/api/admin/portal-module", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": getAdminCsrf() },
            body: JSON.stringify({ colleges: mergedColleges })
          });
          const data = await res.json();
          if (data && data.ok) {
            moduleData.colleges = data.colleges || mergedColleges;
            ocrStagedRows = [];
            ocrRawInput = "";
            broadcastSync("portal_updated");
            activeModule = "catalog";
            renderShell();
          }
        });
      }
    }

    // Module 3: Colleges & Fee Catalog
    if (activeModule === "catalog") {
      const addColBtn = document.getElementById("vcsAddCollegeRowBtn");
      if (addColBtn) {
        addColBtn.addEventListener("click", () => {
          moduleData.colleges.push({
            name: "",
            location: "Bengaluru",
            courses: "B.E. CSE / ISE / ECE",
            year_fee: "",
            package_fee: "",
            discount: "",
            visible: true
          });
          renderShell();
        });
      }

      shell.querySelectorAll(".vcs-col-del").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.getAttribute("data-col-idx"));
          moduleData.colleges.splice(idx, 1);
          renderShell();
        });
      });

      const saveCatBtn = document.getElementById("vcsSaveCatalogBtn");
      if (saveCatBtn) {
        saveCatBtn.addEventListener("click", async () => {
          saveCatBtn.disabled = true;
          saveCatBtn.textContent = "Syncing...";
          const rows = Array.from(shell.querySelectorAll("[data-col-idx]")).map((row) => ({
            name: row.querySelector(".vcs-col-name").value.trim(),
            location: row.querySelector(".vcs-col-loc").value.trim(),
            courses: row.querySelector(".vcs-col-courses").value.trim(),
            year_fee: row.querySelector(".vcs-col-yr").value.trim(),
            package_fee: row.querySelector(".vcs-col-fee").value.trim(),
            discount: row.querySelector(".vcs-col-disc").value.trim(),
            visible: row.querySelector(".vcs-col-vis").checked
          })).filter((c) => c.name);

          const res = await fetch("/api/admin/portal-module", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": getAdminCsrf() },
            body: JSON.stringify({ colleges: rows })
          });
          const data = await res.json();
          if (data && data.ok) {
            moduleData.colleges = data.colleges || rows;
            broadcastSync("portal_updated");
          }
          saveCatBtn.disabled = false;
          saveCatBtn.textContent = "✓ Synced to User Dashboard";
          setTimeout(() => { if (saveCatBtn) saveCatBtn.textContent = "Save & Sync Catalog"; }, 1800);
        });
      }
    }

    // Module 4: Offices & Banners
    if (activeModule === "settings") {
      const saveSetBtn = document.getElementById("vcsSaveSettingsBtn");
      if (saveSetBtn) {
        saveSetBtn.addEventListener("click", async () => {
          saveSetBtn.disabled = true;
          saveSetBtn.textContent = "Syncing...";
          const settingsPayload = {
            announcement: document.getElementById("vcsSetAnnouncement").value.trim(),
            whatsapp: document.getElementById("vcsSetWhatsapp").value.trim(),
            office_hours: document.getElementById("vcsSetHours").value.trim(),
            jayanagar_address: document.getElementById("vcsSetJayanagar").value.trim(),
            sanjaynagar_address: document.getElementById("vcsSetSanjaynagar").value.trim()
          };
          const res = await fetch("/api/admin/portal-module", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": getAdminCsrf() },
            body: JSON.stringify({ settings: settingsPayload })
          });
          const data = await res.json();
          if (data && data.ok) {
            moduleData.settings = data.settings || settingsPayload;
            broadcastSync("portal_updated");
          }
          saveSetBtn.disabled = false;
          saveSetBtn.textContent = "✓ Synced to User Dashboard";
          setTimeout(() => { if (saveSetBtn) saveSetBtn.textContent = "Save & Sync Settings"; }, 1800);
        });
      }
    }

    // Module 5: Vault & Backup
    if (activeModule === "vault") {
      const expBtn = document.getElementById("vcsExportBackupBtn");
      if (expBtn) {
        expBtn.addEventListener("click", () => {
          const blob = new Blob([JSON.stringify({ rev: currentRev, tickets: allTickets, modules: moduleData }, null, 2)], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "vcs-backup-" + new Date().toISOString().slice(0, 10) + ".json";
          a.click();
          URL.revokeObjectURL(url);
        });
      }
    }

    if (focusedReplyTid) {
      const restored = document.getElementById("vcsAdminLiveReplyInput");
      if (restored) {
        restored.focus();
        if (typeof selStart === "number" && typeof selEnd === "number") {
          restored.setSelectionRange(selStart, selEnd);
        }
      }
    }
  }

  if (bc) {
    bc.onmessage = (ev) => {
      if (ev && ev.data && ev.data.type === "tickets_updated") {
        loadAllTickets(false);
      }
    };
  }
  window.addEventListener("storage", (e) => {
    if (e.key === "vcs_tickets_sync_ping") {
      loadAllTickets(false);
    }
  });

  window.addEventListener("DOMContentLoaded", () => {
    loadAllTickets(true);
    loadPortalModules();

    // Keep late-rendered native blocks quarantined to their proper modules
    const obs = new MutationObserver(() => isolateNativeAdminModules());
    obs.observe(document.body, { childList: true });

    setInterval(() => {
      if (!document.hidden) loadAllTickets(false);
    }, 1500);
  });
})();
