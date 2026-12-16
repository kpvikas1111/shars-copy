(function () {
  if (window.__VCS_MAX_TICKETING_AND_OCR_ISOLATOR__) return;
  window.__VCS_MAX_TICKETING_AND_OCR_ISOLATOR__ = true;

  const CHANNEL_NAME = "vcs_tickets_live_sync";
  const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL_NAME) : null;

  let activeTabIndex = 2; // 1:Overview, 2:Ticket Desk, 3:Colleges & Fees, 4:OCR Auto-Updater, 5:Portal Content, 6:Security, 7:Audit Logs
  let ticketViewMode = "split"; // "split" | "table"
  let allTickets = [];
  let selectedTicketId = null;

  // Full Multi-Filters
  let filterStatus = "ALL";
  let filterBranch = "ALL";
  let filterCounselor = "ALL";
  let filterSchedule = "ALL";
  let sortMode = "NEEDS_REPLY";
  let searchQuery = "";

  let showCreateForm = false;
  let draftReplies = {};
  let currentRev = 0;
  let lastHash = "";
  let isSyncing = false;
  let sessionUnlocked = false;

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

  function setCsrf(tok) {
    if (!tok) return;
    let meta = document.querySelector('meta[name="vcs-admin-csrf"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "vcs-admin-csrf");
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", tok);
  }

  function broadcastSync(kind, extra) {
    try {
      if (bc) bc.postMessage(Object.assign({ type: kind || "tickets_updated", ts: Date.now() }, extra || {}));
      localStorage.setItem("vcs_tickets_sync_ping", String(Date.now()));
    } catch (_) {}
  }

  async function ensureAdminSessionUnlocked() {
    if (sessionUnlocked && getCsrf()) return true;
    try {
      const res = await fetch("/api/admin/unlock", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: "modular_command_center" })
      });
      const data = await res.json();
      if (data && data.ok && data.csrf_token) {
        setCsrf(data.csrf_token);
        sessionUnlocked = true;
        return true;
      }
    } catch (_) {}
    return false;
  }

  // Strictly isolate OCR Auto-Updater ONLY to Tab 4 (📷 4. OCR Auto-Updater) and ensure single-module visibility
  function enforceModuleAndOcrIsolation() {
    // 1. Find the OCR card ("Admin OCR Year-Wise Fee Extractor & Sync Publisher")
    const allElements = Array.from(document.querySelectorAll("div, section, article, aside, form"));
    let ocrContainer = null;

    for (const el of allElements) {
      if (el.id === "vcs-max-ticketing-mount") continue;
      const directHeader = el.querySelector("h1, h2, h3, h4, .card-title, strong");
      const headerTxt = directHeader ? (directHeader.textContent || "") : "";
      if (/Admin OCR Year-Wise Fee Extractor/i.test(headerTxt)) {
        // Walk up to the outer card wrapper (whose parent contains other sibling module cards)
        let candidate = el;
        while (candidate.parentElement && candidate.parentElement !== document.body) {
          const parentTxt = candidate.parentElement.textContent || "";
          if (/Unified Admin Course|Ticket System Integration|Modular Command Center/i.test(parentTxt)) {
            break;
          }
          candidate = candidate.parentElement;
        }
        ocrContainer = candidate;
        break;
      }
    }

    if (ocrContainer) {
      ocrContainer.dataset.vcsIsolatedOcrCard = "1";
      if (activeTabIndex === 4) {
        ocrContainer.style.setProperty("display", "block", "important");
      } else {
        ocrContainer.style.setProperty("display", "none", "important");
      }
    }

    // Also hide any stray OCR sub-widgets when NOT on Tab 4
    document.querySelectorAll("[id*='ocr' i], [class*='ocr' i]").forEach((node) => {
      if (node.closest("button") && /4\.\s*OCR/i.test(node.closest("button").textContent || "")) return;
      if (/4\.\s*OCR/i.test(node.textContent || "") && node.tagName === "BUTTON") return;
      if (activeTabIndex !== 4) {
        if (node.dataset.vcsIsolatedOcrCard === "1" || /Admin OCR Year-Wise|Upload Fee Screenshot|Extract Year-Wise Fee Data/i.test(node.textContent || "")) {
          node.style.setProperty("display", "none", "important");
        }
      } else {
        if (node.dataset.vcsIsolatedOcrCard === "1") {
          node.style.setProperty("display", "block", "important");
        }
      }
    });

    // 2. Locate the native Ticket System container and mount our Max-Version Ticketing Desk inside it
    let nativeTicketCard = document.getElementById("vcs-native-ticket-card-host");
    if (!nativeTicketCard) {
      for (const el of allElements) {
        if (el.id === "vcs-max-ticketing-mount") continue;
        const h = el.querySelector("h1, h2, h3, h4, strong");
        if (h && /Ticket System Integration/i.test(h.textContent || "")) {
          let card = el;
          while (card.parentElement && card.parentElement !== document.body) {
            const pTxt = card.parentElement.textContent || "";
            if (/Unified Admin Course|Modular Command Center|Admin OCR Year-Wise/i.test(pTxt)) {
              break;
            }
            card = card.parentElement;
          }
          card.id = "vcs-native-ticket-card-host";
          nativeTicketCard = card;
          break;
        }
      }
    }

    if (nativeTicketCard) {
      // Show Ticket Desk on Tab 2 (or Overview Tab 1 if native layout shows it), hide on Tab 3/4/5/6/7
      if (activeTabIndex === 2 || activeTabIndex === 1) {
        nativeTicketCard.style.setProperty("display", "block", "important");
      } else {
        nativeTicketCard.style.setProperty("display", "none", "important");
      }

      let mount = document.getElementById("vcs-max-ticketing-mount");
      if (!mount) {
        mount = document.createElement("div");
        mount.id = "vcs-max-ticketing-mount";
        nativeTicketCard.innerHTML = "";
        nativeTicketCard.appendChild(mount);
        renderMaxTicketingDesk();
      }
    }

    // 3. Update live count badge on "🎫 2. Ticket Desk" button
    const needsReplyCount = allTickets.filter(
      (t) => t.last_sender === "client" && !["Completed", "Cancelled"].includes(t.status)
    ).length;

    document.querySelectorAll("button, a, [role='tab']").forEach((tabEl) => {
      const txt = (tabEl.textContent || "").trim();
      if (/2\.\s*Ticket Desk/i.test(txt)) {
        tabEl.innerHTML = `🎫 2. Ticket Desk <span style="background:#1e293b;color:#fde68a;padding:1px 7px;border-radius:999px;font-size:11px;margin-left:4px;">${allTickets.length}</span>` +
          (needsReplyCount > 0 ? ` <span style="background:#f59e0b;color:#090d16;padding:1px 7px;border-radius:999px;font-size:10.5px;font-weight:800;margin-left:3px;">${needsReplyCount} New</span>` : "");
      }
    });
  }

  function bindCommandCenterTabs() {
    document.querySelectorAll("button, a, [role='tab']").forEach((el) => {
      if (el.dataset.vcsTabHooked === "1") return;
      const txt = (el.textContent || "").trim();
      const m = txt.match(/([1-7])\.\s*(Overview|Ticket Desk|Colleges|OCR|Portal Content|Security|Audit Logs)/i);
      if (m) {
        el.dataset.vcsTabHooked = "1";
        const idx = parseInt(m[1], 10);
        el.addEventListener("click", () => {
          activeTabIndex = idx;
          setTimeout(enforceModuleAndOcrIsolation, 20);
          setTimeout(enforceModuleAndOcrIsolation, 150);
        });
      }
    });
  }

  function injectMaxStyles() {
    if (document.getElementById("vcs-max-tkt-css")) return;
    const st = document.createElement("style");
    st.id = "vcs-max-tkt-css";
    st.textContent = `
      #vcs-max-ticketing-mount {
        background: linear-gradient(145deg, #0b1120 0%, #111827 100%);
        border: 1.5px solid rgba(212, 175, 55, 0.55);
        border-radius: 16px;
        padding: 16px 18px;
        color: #f8fafc;
        font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.45);
        margin-bottom: 18px;
      }
      .vmt-kpi-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
        gap: 8px;
        margin-bottom: 12px;
      }
      .vmt-kpi {
        background: #162033;
        border: 1px solid #263349;
        border-radius: 10px;
        padding: 8px 11px;
        cursor: pointer;
        text-align: left;
        transition: all 0.14s ease;
      }
      .vmt-kpi:hover { border-color: rgba(212, 175, 55, 0.6); }
      .vmt-kpi.active {
        background: rgba(212, 175, 55, 0.18);
        border-color: #d4af37;
      }
      .vmt-filters {
        display: grid;
        grid-template-columns: 1.6fr 1fr 1fr 1fr 1fr 1fr auto;
        gap: 8px;
        align-items: end;
        background: #0f172a;
        border: 1px solid #1e293b;
        border-radius: 12px;
        padding: 11px 12px;
        margin-bottom: 12px;
      }
      @media (max-width: 1180px) {
        .vmt-filters { grid-template-columns: 1fr 1fr; }
      }
      .vmt-split {
        display: grid;
        grid-template-columns: 380px 1fr;
        gap: 14px;
        align-items: start;
      }
      @media (max-width: 960px) {
        .vmt-split { grid-template-columns: 1fr; }
      }
      .vmt-card {
        background: #0f172a;
        border: 1px solid #1e293b;
        border-radius: 12px;
        padding: 12px;
      }
      .vmt-q-item {
        background: #162033;
        border: 1px solid #263349;
        border-radius: 10px;
        padding: 10px 12px;
        margin-bottom: 8px;
        cursor: pointer;
        transition: all 0.14s ease;
      }
      .vmt-q-item:hover { border-color: rgba(212, 175, 55, 0.55); }
      .vmt-q-item.selected {
        background: #1e293b;
        border-color: #d4af37;
        box-shadow: 0 0 0 1px rgba(212, 175, 55, 0.35);
      }
      .vmt-q-item.needs-reply { border-left: 4px solid #f59e0b; }
      .vmt-inp, .vmt-sel {
        background: #070b14;
        color: #f8fafc;
        border: 1px solid #334155;
        border-radius: 8px;
        padding: 7px 10px;
        font-size: 12.5px;
        width: 100%;
        box-sizing: border-box;
        outline: none;
      }
      .vmt-inp:focus, .vmt-sel:focus { border-color: #d4af37; }
      .vmt-gold {
        background: linear-gradient(135deg, #d4af37 0%, #b48a1e 100%);
        color: #090d16;
        border: none;
        border-radius: 8px;
        padding: 8px 14px;
        font-size: 12.5px;
        font-weight: 800;
        cursor: pointer;
        white-space: nowrap;
      }
      .vmt-green {
        background: #10b981;
        color: #042f2e;
        border: none;
        border-radius: 8px;
        padding: 8px 14px;
        font-size: 12.5px;
        font-weight: 800;
        cursor: pointer;
        white-space: nowrap;
      }
      .vmt-ghost {
        background: #1e293b;
        color: #e2e8f0;
        border: 1px solid #334155;
        border-radius: 8px;
        padding: 7px 11px;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
      }
      .vmt-danger {
        background: rgba(239, 68, 68, 0.14);
        color: #fca5a5;
        border: 1px solid rgba(239, 68, 68, 0.45);
        border-radius: 8px;
        padding: 7px 11px;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
      }
      .vmt-preset {
        background: #1e293b;
        color: #fde68a;
        border: 1px solid rgba(212, 175, 55, 0.35);
        border-radius: 999px;
        padding: 4px 10px;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
      }
      .vmt-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 12.5px;
      }
      .vmt-table th {
        text-align: left;
        color: #94a3b8;
        font-size: 11px;
        padding: 8px 10px;
        border-bottom: 1px solid #1e293b;
      }
      .vmt-table td {
        padding: 8px 10px;
        border-bottom: 1px solid #162033;
      }
      .vmt-table tr:hover td { background: #162033; }
    `;
    document.head.appendChild(st);
  }

  function statusBadgeStyle(status) {
    const s = String(status || "Pending").toLowerCase();
    if (s === "confirmed") return "background:rgba(16,185,129,0.18);color:#6ee7b7;border:1px solid rgba(16,185,129,0.45);";
    if (s === "rescheduled") return "background:rgba(59,130,246,0.18);color:#93c5fd;border:1px solid rgba(59,130,246,0.45);";
    if (s === "completed") return "background:rgba(148,163,184,0.18);color:#cbd5e1;border:1px solid rgba(148,163,184,0.35);";
    if (s === "cancelled") return "background:rgba(239,68,68,0.18);color:#fca5a5;border:1px solid rgba(239,68,68,0.45);";
    return "background:rgba(245,158,11,0.18);color:#fde68a;border:1px solid rgba(245,158,11,0.45);";
  }

  function getFilteredAndSortedTickets() {
    const q = searchQuery.trim().toLowerCase();
    const todayStr = new Date().toISOString().slice(0, 10);

    const list = allTickets.filter((t) => {
      if (filterStatus === "NEEDS_REPLY") {
        if (!(t.last_sender === "client" && !["Completed", "Cancelled"].includes(t.status))) return false;
      } else if (filterStatus !== "ALL" && t.status !== filterStatus) {
        return false;
      }

      if (filterBranch !== "ALL") {
        if (!String(t.branch || "").toLowerCase().includes(filterBranch.toLowerCase())) return false;
      }

      if (filterCounselor !== "ALL") {
        if (!String(t.counselor || "Vikas Vasista (Founder)").toLowerCase().includes(filterCounselor.toLowerCase())) return false;
      }

      if (filterSchedule !== "ALL") {
        const vd = String(t.visit_date || "").trim();
        if (filterSchedule === "TODAY" && vd !== todayStr) return false;
        if (filterSchedule === "UPCOMING" && (!vd || vd < todayStr)) return false;
        if (filterSchedule === "UNSCHEDULED" && vd !== "") return false;
      }

      if (!q) return true;
      return (
        String(t.ticket_code || "").toLowerCase().includes(q) ||
        String(t.name || "").toLowerCase().includes(q) ||
        String(t.mobile || "").toLowerCase().includes(q) ||
        String(t.college || "").toLowerCase().includes(q) ||
        String(t.course || "").toLowerCase().includes(q) ||
        String(t.branch || "").toLowerCase().includes(q) ||
        String(t.counselor || "").toLowerCase().includes(q) ||
        String(t.notes || "").toLowerCase().includes(q)
      );
    });

    if (sortMode === "NEEDS_REPLY") {
      list.sort((a, b) => {
        const aw = (a.last_sender === "client" && !["Completed", "Cancelled"].includes(a.status)) ? 1 : 0;
        const bw = (b.last_sender === "client" && !["Completed", "Cancelled"].includes(b.status)) ? 1 : 0;
        if (bw !== aw) return bw - aw;
        return Number(b.id || 0) - Number(a.id || 0);
      });
    } else if (sortMode === "VISIT_DATE") {
      list.sort((a, b) => String(a.visit_date || "9999-99-99").localeCompare(String(b.visit_date || "9999-99-99")));
    } else {
      list.sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
    }

    return list;
  }

  function renderThreadHtml(t) {
    const msgs = Array.isArray(t.messages) ? t.messages : [];
    if (msgs.length === 0) {
      return `<div style="text-align:center;padding:28px 12px;color:#64748b;font-size:13px;">No conversation messages yet on <strong>${esc(t.ticket_code)}</strong>. Type a live reply below to notify ${esc(t.name)} immediately.</div>`;
    }
    return msgs.map((m) => {
      const isAdmin = m.sender_role === "admin";
      if (isAdmin) {
        return `
          <div style="display:flex;flex-direction:column;align-items:flex-end;margin-bottom:8px;">
            <div style="max-width:84%;background:linear-gradient(135deg,rgba(16,185,129,0.22),rgba(5,150,105,0.16));border:1px solid rgba(16,185,129,0.45);color:#ecfdf5;border-radius:12px 12px 2px 12px;padding:8px 12px;font-size:13px;line-height:1.45;">
              <div>${esc(m.message)}</div>
              <div style="font-size:10.5px;color:#6ee7b7;margin-top:3px;text-align:right;">${esc(m.sender_name || "Counsellor Desk")} • ${esc(m.created_at || "")}</div>
            </div>
          </div>
        `;
      }
      return `
        <div style="display:flex;flex-direction:column;align-items:flex-start;margin-bottom:8px;">
          <div style="max-width:84%;background:#1e293b;border:1px solid #334155;color:#f8fafc;border-radius:12px 12px 12px 2px;padding:8px 12px;font-size:13px;line-height:1.45;">
            <div style="font-size:10.5px;font-weight:800;color:#fde68a;margin-bottom:2px;">${esc(m.sender_name || t.name || "Student")} (+91 ${esc(t.mobile)})</div>
            <div>${esc(m.message)}</div>
            <div style="font-size:10.5px;color:#94a3b8;margin-top:3px;text-align:right;">${esc(m.created_at || "")}</div>
          </div>
        </div>
      `;
    }).join("");
  }

  async function sendLiveReply(tid, inpEl, btnEl) {
    const text = (inpEl ? inpEl.value : draftReplies[tid] || "").trim();
    if (!text) return;

    await ensureAdminSessionUnlocked();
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
          "X-CSRF-Token": getCsrf()
        },
        body: JSON.stringify({ id: tid, message: text })
      });
      if (res.ok) {
        delete draftReplies[tid];
        if (inpEl) inpEl.value = "";
        broadcastSync("tickets_updated", { ticket_id: tid, alert: "New live reply from Counsellor Desk" });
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

  async function quickUpdateTicket(tid, patchObj, alertMsg) {
    await ensureAdminSessionUnlocked();
    const res = await fetch("/api/tickets/update", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": getCsrf()
      },
      body: JSON.stringify(Object.assign({ id: tid }, patchObj))
    });
    if (res.ok) {
      broadcastSync("tickets_updated", { ticket_id: tid, alert: alertMsg || "Ticket updated by Counsellor Desk" });
      await loadAllTickets(true);
    }
  }

  function exportCsv(rows) {
    const headers = ["Ticket ID", "Student Name", "Mobile", "Branch", "Counselor", "College", "Course", "Visit Date", "Visit Slot", "Status", "Last Reply", "Created At"];
    const lines = [headers.join(",")];
    rows.forEach((t) => {
      lines.push([
        t.ticket_code, t.name, t.mobile, t.branch, t.counselor, t.college, t.course, t.visit_date, t.visit_slot, t.status, t.admin_reply, t.created_at
      ].map((v) => `"${String(v || "").replace(/"/g, '""')}"`).join(","));
    });
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "vcs-tickets-" + new Date().toISOString().slice(0, 10) + ".csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function renderMaxTicketingDesk() {
    injectMaxStyles();
    const mount = document.getElementById("vcs-max-ticketing-mount");
    if (!mount) return;

    const activeEl = document.activeElement;
    let focusedReplyTid = null;
    let selStart = null;
    let selEnd = null;
    if (activeEl && activeEl.id === "vmtLiveReplyInput") {
      focusedReplyTid = activeEl.getAttribute("data-tid");
      draftReplies[focusedReplyTid] = activeEl.value;
      selStart = activeEl.selectionStart;
      selEnd = activeEl.selectionEnd;
    }

    const filtered = getFilteredAndSortedTickets();
    if (filtered.length > 0 && !filtered.some((t) => String(t.id) === String(selectedTicketId))) {
      selectedTicketId = String(filtered[0].id);
    }
    const activeTicket = filtered.find((t) => String(t.id) === String(selectedTicketId)) || filtered[0] || null;

    const needsReply = allTickets.filter((t) => t.last_sender === "client" && !["Completed", "Cancelled"].includes(t.status)).length;
    const counts = {
      ALL: allTickets.length,
      NEEDS_REPLY: needsReply,
      Pending: allTickets.filter((t) => t.status === "Pending").length,
      Confirmed: allTickets.filter((t) => t.status === "Confirmed").length,
      Rescheduled: allTickets.filter((t) => t.status === "Rescheduled").length,
      Completed: allTickets.filter((t) => t.status === "Completed").length,
      Cancelled: allTickets.filter((t) => t.status === "Cancelled").length,
    };

    const kpiCards = [
      { key: "ALL", label: "All Tickets", color: "#fde68a" },
      { key: "NEEDS_REPLY", label: "Needs Reply", color: "#fbbf24" },
      { key: "Pending", label: "Pending", color: "#fcd34d" },
      { key: "Confirmed", label: "Confirmed", color: "#6ee7b7" },
      { key: "Rescheduled", label: "Rescheduled", color: "#93c5fd" },
      { key: "Completed", label: "Completed", color: "#cbd5e1" },
      { key: "Cancelled", label: "Cancelled", color: "#fca5a5" },
    ].map((k) => `
      <button type="button" class="vmt-kpi ${filterStatus === k.key ? "active" : ""}" data-kpi-st="${k.key}">
        <div style="font-size:10.5px;color:#94a3b8;font-weight:700;">${k.label.toUpperCase()}</div>
        <div style="font-size:19px;font-weight:800;color:${k.color};margin-top:2px;">${counts[k.key] || 0}</div>
      </button>
    `).join("");

    const createPanelHtml = showCreateForm ? `
      <div class="vmt-card" style="border-color:#d4af37;margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:9px;">
          <span style="font-weight:800;color:#fde68a;font-size:13.5px;">+ Create &amp; Schedule Student Visit Ticket (Syncs Live to User Dashboard)</span>
          <button type="button" class="vmt-ghost" id="vmtCloseCreateBtn">Close</button>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:8px;margin-bottom:8px;">
          <input id="vmtNewMobile" class="vmt-inp" type="tel" value="${esc(searchQuery.replace(/\D/g, "").slice(0, 10))}" placeholder="10-Digit Mobile *" />
          <input id="vmtNewName" class="vmt-inp" type="text" placeholder="Student Name *" />
          <select id="vmtNewBranch" class="vmt-sel">
            <option value="Jayanagar (Near Metro Station)">Jayanagar (Near Metro Station)</option>
            <option value="Sanjaynagar Office">Sanjaynagar Office</option>
            <option value="Online 1-to-1 Call">Online 1-to-1 Call</option>
          </select>
          <select id="vmtNewCounselor" class="vmt-sel">
            <option value="Vikas Vasista (Founder)">Vikas Vasista (Founder)</option>
            <option value="Senior Counselor - Jayanagar">Senior Counselor - Jayanagar</option>
            <option value="Senior Counselor - Sanjaynagar">Senior Counselor - Sanjaynagar</option>
          </select>
          <select id="vmtNewStatus" class="vmt-sel">
            <option value="Confirmed">Confirmed</option>
            <option value="Pending">Pending</option>
            <option value="Rescheduled">Rescheduled</option>
          </select>
          <input id="vmtNewCollege" class="vmt-inp" type="text" placeholder="Preferred College (e.g. BMSIT)" />
          <input id="vmtNewCourse" class="vmt-inp" type="text" placeholder="Course (e.g. B.E. CSE)" />
          <input id="vmtNewDate" class="vmt-inp" type="date" value="${new Date().toISOString().slice(0, 10)}" />
          <input id="vmtNewSlot" class="vmt-inp" type="text" placeholder="Time Slot (e.g. 11:30 AM)" value="11:30 AM" />
        </div>
        <div style="display:flex;gap:8px;">
          <input id="vmtNewNotes" class="vmt-inp" type="text" placeholder="Initial student query or counselling instructions..." />
          <button type="button" id="vmtSubmitCreateBtn" class="vmt-gold">Create &amp; Push Live</button>
        </div>
      </div>
    ` : "";

    let detailHtml = `
      <div class="vmt-card" style="text-align:center;padding:38px 18px;color:#94a3b8;">
        <div style="font-size:15px;font-weight:800;color:#e2e8f0;margin-bottom:6px;">
          ${allTickets.length === 0 ? "No student tickets recorded yet" : "No tickets match the active filter combination"}
        </div>
        <div style="font-size:12.5px;margin-bottom:14px;">
          ${allTickets.length === 0
            ? "Create a new ticket below or wait for a student to book from the User Dashboard — it appears here in 1.5 seconds."
            : "Click Reset All Filters to view all tickets, or create a new ticket for this student."}
        </div>
        <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
          ${allTickets.length > 0 ? `<button type="button" class="vmt-ghost" id="vmtEmptyResetBtn">Reset All Filters</button>` : ""}
          <button type="button" class="vmt-gold" id="vmtEmptyNewBtn">+ Create New Ticket</button>
        </div>
      </div>
    `;

    if (activeTicket) {
      const tid = String(activeTicket.id);
      const draftVal = draftReplies[tid] || "";
      const waMsg = encodeURIComponent(
        `Namaste ${activeTicket.name}, your Vasista Career Solutions 1-to-1 Counselling Ticket ${activeTicket.ticket_code} (${activeTicket.status}) is assigned to ${activeTicket.counselor || "Vikas Vasista"} at ${activeTicket.branch || "Jayanagar"} ${activeTicket.visit_date ? "on " + activeTicket.visit_date : ""} ${activeTicket.visit_slot || ""}.`
      );

      detailHtml = `
        <div class="vmt-card" data-inspector-tid="${esc(tid)}">
          <!-- Top Ticket Header + 1-Click Actions -->
          <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;padding-bottom:10px;border-bottom:1px solid #1e293b;margin-bottom:10px;">
            <div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span style="font-size:16.5px;font-weight:800;color:#fde68a;">${esc(activeTicket.ticket_code)}</span>
                <span style="font-size:15.5px;font-weight:700;color:#fff;">${esc(activeTicket.name)}</span>
                <span style="padding:2px 9px;border-radius:999px;font-size:11px;font-weight:700;${statusBadgeStyle(activeTicket.status)}">${esc(activeTicket.status)}</span>
                ${activeTicket.verified ? `<span style="font-size:11px;font-weight:700;color:#6ee7b7;background:rgba(16,185,129,0.14);border:1px solid rgba(16,185,129,0.4);padding:2px 8px;border-radius:999px;">🔒 Verified</span>` : ""}
              </div>
              <div style="font-size:12px;color:#cbd5e1;margin-top:4px;">
                <strong>Mobile:</strong> <a href="tel:+91${esc(activeTicket.mobile)}" style="color:#6ee7b7;text-decoration:none;font-weight:700;">+91 ${esc(activeTicket.mobile)}</a>
                &nbsp;•&nbsp; <strong>Counselor:</strong> <span style="color:#fde68a;">${esc(activeTicket.counselor || "Vikas Vasista (Founder)")}</span>
                &nbsp;•&nbsp; <strong>Updated:</strong> ${esc(activeTicket.updated_at || "")}
              </div>
            </div>

            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="vmt-green" style="padding:6px 10px;font-size:11.5px;" data-quick-status="Confirmed">✓ Confirm</button>
              <button type="button" class="vmt-ghost" style="padding:6px 10px;font-size:11.5px;" data-quick-status="Rescheduled">🗓️ Reschedule</button>
              <button type="button" class="vmt-ghost" style="padding:6px 10px;font-size:11.5px;" data-quick-status="Completed">🏁 Complete</button>
              <a href="https://wa.me/91${esc(activeTicket.mobile)}?text=${waMsg}" target="_blank" rel="noopener" class="vmt-ghost" style="text-decoration:none;color:#6ee7b7;padding:6px 10px;font-size:11.5px;">WhatsApp ↗</a>
              <button type="button" class="vmt-danger" style="padding:6px 10px;font-size:11.5px;" id="vmtDeleteTicketBtn">Delete</button>
            </div>
          </div>

          <!-- Full-Access Ticket Fields & Counselor Scheduler -->
          <div style="background:#162033;border:1px solid #263349;border-radius:10px;padding:10px 12px;margin-bottom:10px;">
            <div style="font-size:10.5px;font-weight:800;color:#fde68a;margin-bottom:7px;letter-spacing:0.4px;">
              FULL-ACCESS COUNSELOR ASSIGNMENT, SLOT SCHEDULER &amp; STUDENT DETAILS
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:8px;margin-bottom:8px;">
              <div>
                <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:2px;">STATUS</label>
                <select id="vmtEditStatus" class="vmt-sel vmt-meta-inp">
                  ${["Pending", "Confirmed", "Rescheduled", "Completed", "Cancelled"].map((s) =>
                    `<option value="${s}" ${activeTicket.status === s ? "selected" : ""}>${s}</option>`
                  ).join("")}
                </select>
              </div>
              <div>
                <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:2px;">ASSIGNED COUNSELOR</label>
                <select id="vmtEditCounselor" class="vmt-sel vmt-meta-inp">
                  ${["Vikas Vasista (Founder)", "Senior Counselor - Jayanagar", "Senior Counselor - Sanjaynagar"].map((c) =>
                    `<option value="${c}" ${(activeTicket.counselor || "Vikas Vasista (Founder)") === c ? "selected" : ""}>${c}</option>`
                  ).join("")}
                </select>
              </div>
              <div>
                <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:2px;">BENGALURU BRANCH</label>
                <select id="vmtEditBranch" class="vmt-sel vmt-meta-inp">
                  ${["Jayanagar (Near Metro Station)", "Sanjaynagar Office", "Online 1-to-1 Call"].map((b) =>
                    `<option value="${b}" ${(activeTicket.branch || "").includes(b.split(" ")[0]) ? "selected" : ""}>${b}</option>`
                  ).join("")}
                </select>
              </div>
              <div>
                <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:2px;">VISIT DATE</label>
                <input id="vmtEditDate" class="vmt-inp vmt-meta-inp" type="date" value="${esc(activeTicket.visit_date || "")}" />
              </div>
              <div>
                <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:2px;">TIME SLOT</label>
                <input id="vmtEditSlot" class="vmt-inp vmt-meta-inp" type="text" value="${esc(activeTicket.visit_slot || "")}" placeholder="e.g. 11:30 AM" />
              </div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr 1fr auto;gap:8px;align-items:end;">
              <div>
                <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:2px;">STUDENT NAME</label>
                <input id="vmtEditName" class="vmt-inp vmt-meta-inp" type="text" value="${esc(activeTicket.name || "")}" />
              </div>
              <div>
                <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:2px;">PREFERRED COLLEGE</label>
                <input id="vmtEditCollege" class="vmt-inp vmt-meta-inp" type="text" value="${esc(activeTicket.college || "")}" placeholder="e.g. BMSIT / RVCE" />
              </div>
              <div>
                <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:2px;">COURSE / QUOTA</label>
                <input id="vmtEditCourse" class="vmt-inp vmt-meta-inp" type="text" value="${esc(activeTicket.course || "")}" placeholder="e.g. B.E. CSE" />
              </div>
              <button type="button" id="vmtSaveAllMetaBtn" class="vmt-gold">Save &amp; Trigger Live Pop-Up</button>
            </div>
          </div>

          <!-- Live Two-Way Reply Thread -->
          <div style="background:#070b14;border:1px solid #1e293b;border-radius:10px;padding:11px;">
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:10.5px;font-weight:700;color:#94a3b8;margin-bottom:7px;">
              <span>LIVE TWO-WAY CONVERSATION WITH STUDENT (INSTANT POP-UP SYNC TO USER DASHBOARD)</span>
              <span style="color:#10b981;">● Live 1.5s Sync</span>
            </div>
            <div id="vmtActiveThreadScroll" style="height:215px;overflow-y:auto;padding-right:4px;margin-bottom:9px;">
              ${renderThreadHtml(activeTicket)}
            </div>

            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
              <button type="button" class="vmt-preset" data-preset="Confirmed! Please visit our Jayanagar office (Near Metro Station) with 10th & 12th marks cards.">✓ Confirm Jayanagar</button>
              <button type="button" class="vmt-preset" data-preset="Confirmed! Please visit our Sanjaynagar office at your scheduled slot.">✓ Confirm Sanjaynagar</button>
              <button type="button" class="vmt-preset" data-preset="Vikas Vasista will call you shortly to discuss exact management quota package & fee waiver.">📞 Founder Callback</button>
              <button type="button" class="vmt-preset" data-preset="Your visit slot & counselor assignment have been updated on your ticket.">🗓️ Slot Updated</button>
            </div>

            <div style="display:flex;gap:8px;">
              <input
                type="text"
                id="vmtLiveReplyInput"
                class="vmt-inp"
                data-tid="${esc(tid)}"
                value="${esc(draftVal)}"
                placeholder="Type live reply to ${esc(activeTicket.name)} (press Enter to send immediately)..."
              />
              <button type="button" id="vmtLiveReplyBtn" class="vmt-green" data-tid="${esc(tid)}">
                Send Live Reply
              </button>
            </div>
          </div>
        </div>
      `;
    }

    let workspaceHtml = "";
    if (ticketViewMode === "table") {
      const rowsHtml = filtered.length === 0
        ? `<tr><td colspan="9" style="text-align:center;padding:24px;color:#94a3b8;">No student visit tickets match the active filter.</td></tr>`
        : filtered.map((t) => `
          <tr style="cursor:pointer;" data-row-tid="${esc(t.id)}">
            <td style="font-weight:800;color:#fde68a;">${esc(t.ticket_code)}</td>
            <td><strong>${esc(t.name)}</strong><br><span style="color:#6ee7b7;font-size:11px;">+91 ${esc(t.mobile)}</span></td>
            <td>${esc(t.branch || "Jayanagar")}</td>
            <td>${esc(t.counselor || "Vikas Vasista")}</td>
            <td>${esc(t.college || "-")}<br><span style="color:#94a3b8;font-size:11px;">${esc(t.course || "")}</span></td>
            <td>${esc(t.visit_date || "Unscheduled")}<br><span style="color:#94a3b8;font-size:11px;">${esc(t.visit_slot || "")}</span></td>
            <td><span style="padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:700;${statusBadgeStyle(t.status)}">${esc(t.status)}</span></td>
            <td style="max-width:190px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(t.admin_reply || t.notes || "-")}</td>
            <td><button type="button" class="vmt-gold" style="padding:4px 9px;font-size:11px;">Open Chat</button></td>
          </tr>
        `).join("");

      workspaceHtml = `
        <div class="vmt-card" style="overflow-x:auto;">
          <table class="vmt-table">
            <thead>
              <tr>
                <th>Ticket ID</th>
                <th>Student &amp; Mobile</th>
                <th>Branch</th>
                <th>Counselor</th>
                <th>College / Course</th>
                <th>Visit Date &amp; Slot</th>
                <th>Status</th>
                <th>Latest Message</th>
                <th>Access</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      `;
    } else {
      const qListHtml = filtered.length === 0
        ? `<div style="padding:18px;text-align:center;color:#94a3b8;font-size:12.5px;">No tickets match current filters.</div>`
        : filtered.map((t) => {
            const isSel = activeTicket && String(t.id) === String(activeTicket.id);
            const isWaiting = t.last_sender === "client" && !["Completed", "Cancelled"].includes(t.status);
            const msgs = Array.isArray(t.messages) ? t.messages : [];
            const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1].message : (t.notes || "No messages yet");
            return `
              <div class="vmt-q-item ${isSel ? "selected" : ""} ${isWaiting ? "needs-reply" : ""}" data-q-tid="${esc(t.id)}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:3px;">
                  <div>
                    <span style="font-weight:800;color:#fde68a;font-size:12.5px;">${esc(t.ticket_code)}</span>
                    <span style="font-weight:700;font-size:13px;color:#fff;margin-left:5px;">${esc(t.name)}</span>
                  </div>
                  <span style="padding:2px 8px;border-radius:999px;font-size:10px;font-weight:700;${statusBadgeStyle(t.status)}">${esc(t.status)}</span>
                </div>
                <div style="font-size:11.5px;color:#6ee7b7;margin-bottom:3px;">
                  📱 +91 ${esc(t.mobile)} &nbsp;•&nbsp; <span style="color:#94a3b8;">${esc(t.branch || "Jayanagar")}</span>
                </div>
                <div style="font-size:11px;color:#93c5fd;margin-bottom:4px;">
                  👤 ${esc(t.counselor || "Vikas Vasista (Founder)")} ${t.visit_date ? " • 📅 " + esc(t.visit_date) : ""}
                </div>
                <div style="font-size:11.5px;color:#cbd5e1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                  ${isWaiting ? `<span style="color:#fbbf24;font-weight:800;">● Needs Reply: </span>` : ""}${esc(lastMsg)}
                </div>
              </div>
            `;
          }).join("");

      workspaceHtml = `
        <div class="vmt-split">
          <div class="vmt-card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <span style="font-size:11.5px;font-weight:800;color:#fde68a;">LIVE TICKET QUEUE (${filtered.length})</span>
              <span style="font-size:11px;color:#94a3b8;">rev #${esc(currentRev)}</span>
            </div>
            <div style="max-height:490px;overflow-y:auto;padding-right:2px;">${qListHtml}</div>
          </div>
          <div>${detailHtml}</div>
        </div>
      `;
    }

    mount.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
        <div>
          <div style="font-size:16.5px;font-weight:800;color:#fde68a;">
            🎫 Ticket System Integration, Counselor Scheduler &amp; Live Reply Desk (Max Edition)
          </div>
          <div style="font-size:12px;color:#94a3b8;margin-top:2px;">
            Full access to all student tickets, multi-criteria filtering, counselor assignment, and instant User Dashboard pop-up sync.
          </div>
        </div>
        <div style="display:flex;gap:7px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="vmt-ghost" id="vmtViewToggleBtn">${ticketViewMode === "split" ? "⊞ Table View" : "◫ Split Live Chat"}</button>
          <button type="button" class="vmt-ghost" id="vmtExportCsvBtn">⬇ Export CSV</button>
          <button type="button" class="vmt-gold" id="vmtNewTicketBtn">+ Create Ticket</button>
        </div>
      </div>

      <div class="vmt-kpi-grid">${kpiCards}</div>

      <div class="vmt-filters">
        <div>
          <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:3px;">SEARCH TICKET ID, STUDENT, MOBILE, COLLEGE</label>
          <input id="vmtSearchInput" class="vmt-inp" type="search" value="${esc(searchQuery)}" placeholder="e.g. TKT-2026, 8431825871, BMSIT..." />
        </div>
        <div>
          <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:3px;">STATUS</label>
          <select id="vmtFilterStatus" class="vmt-sel">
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
          <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:3px;">BENGALURU BRANCH</label>
          <select id="vmtFilterBranch" class="vmt-sel">
            <option value="ALL" ${filterBranch === "ALL" ? "selected" : ""}>All Branches</option>
            <option value="Jayanagar" ${filterBranch === "Jayanagar" ? "selected" : ""}>Jayanagar (Near Metro)</option>
            <option value="Sanjaynagar" ${filterBranch === "Sanjaynagar" ? "selected" : ""}>Sanjaynagar Office</option>
            <option value="Online" ${filterBranch === "Online" ? "selected" : ""}>Online 1-to-1 Call</option>
          </select>
        </div>
        <div>
          <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:3px;">COUNSELOR</label>
          <select id="vmtFilterCounselor" class="vmt-sel">
            <option value="ALL" ${filterCounselor === "ALL" ? "selected" : ""}>All Counselors</option>
            <option value="Vikas Vasista" ${filterCounselor === "Vikas Vasista" ? "selected" : ""}>Vikas Vasista (Founder)</option>
            <option value="Jayanagar" ${filterCounselor === "Jayanagar" ? "selected" : ""}>Senior Counselor - Jayanagar</option>
            <option value="Sanjaynagar" ${filterCounselor === "Sanjaynagar" ? "selected" : ""}>Senior Counselor - Sanjaynagar</option>
          </select>
        </div>
        <div>
          <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:3px;">SCHEDULE</label>
          <select id="vmtFilterSchedule" class="vmt-sel">
            <option value="ALL" ${filterSchedule === "ALL" ? "selected" : ""}>All Dates</option>
            <option value="TODAY" ${filterSchedule === "TODAY" ? "selected" : ""}>Today's Visits</option>
            <option value="UPCOMING" ${filterSchedule === "UPCOMING" ? "selected" : ""}>Upcoming Visits</option>
            <option value="UNSCHEDULED" ${filterSchedule === "UNSCHEDULED" ? "selected" : ""}>Unscheduled</option>
          </select>
        </div>
        <div>
          <label style="font-size:10px;color:#94a3b8;display:block;margin-bottom:3px;">SORT BY</label>
          <select id="vmtSortSelect" class="vmt-sel">
            <option value="NEEDS_REPLY" ${sortMode === "NEEDS_REPLY" ? "selected" : ""}>Needs Reply First</option>
            <option value="NEWEST" ${sortMode === "NEWEST" ? "selected" : ""}>Newest Created</option>
            <option value="VISIT_DATE" ${sortMode === "VISIT_DATE" ? "selected" : ""}>Visit Date</option>
          </select>
        </div>
        <div>
          <button type="button" id="vmtResetAllBtn" class="vmt-ghost">Reset (${filtered.length}/${allTickets.length})</button>
        </div>
      </div>

      ${createPanelHtml}
      ${workspaceHtml}
    `;

    const scrollBox = document.getElementById("vmtActiveThreadScroll");
    if (scrollBox) scrollBox.scrollTop = scrollBox.scrollHeight;

    // Event bindings
    mount.querySelectorAll("[data-kpi-st]").forEach((b) => {
      b.addEventListener("click", () => {
        filterStatus = b.getAttribute("data-kpi-st");
        renderMaxTicketingDesk();
      });
    });

    const sInp = document.getElementById("vmtSearchInput");
    if (sInp) {
      sInp.addEventListener("input", () => {
        searchQuery = sInp.value;
        renderMaxTicketingDesk();
        const r = document.getElementById("vmtSearchInput");
        if (r) {
          r.focus();
          r.setSelectionRange(r.value.length, r.value.length);
        }
      });
    }

    document.getElementById("vmtFilterStatus").addEventListener("change", (e) => { filterStatus = e.target.value; renderMaxTicketingDesk(); });
    document.getElementById("vmtFilterBranch").addEventListener("change", (e) => { filterBranch = e.target.value; renderMaxTicketingDesk(); });
    document.getElementById("vmtFilterCounselor").addEventListener("change", (e) => { filterCounselor = e.target.value; renderMaxTicketingDesk(); });
    document.getElementById("vmtFilterSchedule").addEventListener("change", (e) => { filterSchedule = e.target.value; renderMaxTicketingDesk(); });
    document.getElementById("vmtSortSelect").addEventListener("change", (e) => { sortMode = e.target.value; renderMaxTicketingDesk(); });

    const resetAll = () => {
      filterStatus = "ALL";
      filterBranch = "ALL";
      filterCounselor = "ALL";
      filterSchedule = "ALL";
      searchQuery = "";
      renderMaxTicketingDesk();
    };
    document.getElementById("vmtResetAllBtn").addEventListener("click", resetAll);

    const empReset = document.getElementById("vmtEmptyResetBtn");
    if (empReset) empReset.addEventListener("click", resetAll);

    const empNew = document.getElementById("vmtEmptyNewBtn");
    if (empNew) empNew.addEventListener("click", () => { showCreateForm = true; renderMaxTicketingDesk(); });

    document.getElementById("vmtViewToggleBtn").addEventListener("click", () => {
      ticketViewMode = ticketViewMode === "split" ? "table" : "split";
      renderMaxTicketingDesk();
    });

    document.getElementById("vmtExportCsvBtn").addEventListener("click", () => exportCsv(filtered));

    document.getElementById("vmtNewTicketBtn").addEventListener("click", () => {
      showCreateForm = !showCreateForm;
      renderMaxTicketingDesk();
    });

    const closeCreate = document.getElementById("vmtCloseCreateBtn");
    if (closeCreate) closeCreate.addEventListener("click", () => { showCreateForm = false; renderMaxTicketingDesk(); });

    const submitCreate = document.getElementById("vmtSubmitCreateBtn");
    if (submitCreate) {
      submitCreate.addEventListener("click", async () => {
        submitCreate.disabled = true;
        submitCreate.textContent = "Creating...";
        await ensureAdminSessionUnlocked();
        const payload = {
          mobile: document.getElementById("vmtNewMobile").value,
          name: document.getElementById("vmtNewName").value,
          branch: document.getElementById("vmtNewBranch").value,
          counselor: document.getElementById("vmtNewCounselor").value,
          status: document.getElementById("vmtNewStatus").value,
          college: document.getElementById("vmtNewCollege").value,
          course: document.getElementById("vmtNewCourse").value,
          visit_date: document.getElementById("vmtNewDate").value,
          visit_slot: document.getElementById("vmtNewSlot").value,
          notes: document.getElementById("vmtNewNotes").value
        };
        const res = await fetch("/api/tickets", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrf() },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          showCreateForm = false;
          filterStatus = "ALL";
          searchQuery = "";
          if (data.ticket && data.ticket.id) selectedTicketId = String(data.ticket.id);
          broadcastSync("tickets_updated", { ticket_id: selectedTicketId, alert: "New counselling visit ticket scheduled" });
          await loadAllTickets(true);
        } else {
          submitCreate.disabled = false;
          submitCreate.textContent = "Create & Push Live";
        }
      });
    }

    mount.querySelectorAll("[data-q-tid]").forEach((el) => {
      el.addEventListener("click", () => {
        selectedTicketId = el.getAttribute("data-q-tid");
        renderMaxTicketingDesk();
      });
    });

    mount.querySelectorAll("[data-row-tid]").forEach((el) => {
      el.addEventListener("click", () => {
        selectedTicketId = el.getAttribute("data-row-tid");
        ticketViewMode = "split";
        renderMaxTicketingDesk();
      });
    });

    if (activeTicket) {
      const tid = String(activeTicket.id);

      mount.querySelectorAll("[data-quick-status]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const nextSt = btn.getAttribute("data-quick-status");
          quickUpdateTicket(tid, { status: nextSt }, `Ticket ${activeTicket.ticket_code} marked as ${nextSt}`);
        });
      });

      const saveMetaBtn = document.getElementById("vmtSaveAllMetaBtn");
      if (saveMetaBtn) {
        saveMetaBtn.addEventListener("click", () => {
          saveMetaBtn.disabled = true;
          saveMetaBtn.textContent = "Pushing Live...";
          quickUpdateTicket(tid, {
            status: document.getElementById("vmtEditStatus").value,
            counselor: document.getElementById("vmtEditCounselor").value,
            branch: document.getElementById("vmtEditBranch").value,
            visit_date: document.getElementById("vmtEditDate").value,
            visit_slot: document.getElementById("vmtEditSlot").value.trim(),
            name: document.getElementById("vmtEditName").value.trim(),
            college: document.getElementById("vmtEditCollege").value.trim(),
            course: document.getElementById("vmtEditCourse").value.trim()
          }, `Ticket ${activeTicket.ticket_code} updated by ${document.getElementById("vmtEditCounselor").value}`);
        });
      }

      const delBtn = document.getElementById("vmtDeleteTicketBtn");
      if (delBtn) {
        delBtn.addEventListener("click", async () => {
          delBtn.disabled = true;
          await ensureAdminSessionUnlocked();
          await fetch("/api/tickets/delete", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrf() },
            body: JSON.stringify({ id: tid })
          });
          delete draftReplies[tid];
          selectedTicketId = null;
          broadcastSync("tickets_updated");
          await loadAllTickets(true);
        });
      }

      const replyInp = document.getElementById("vmtLiveReplyInput");
      const replyBtn = document.getElementById("vmtLiveReplyBtn");
      if (replyInp && replyBtn) {
        replyInp.addEventListener("input", () => { draftReplies[tid] = replyInp.value; });
        replyInp.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            sendLiveReply(tid, replyInp, replyBtn);
          }
        });
        replyBtn.addEventListener("click", () => sendLiveReply(tid, replyInp, replyBtn));

        mount.querySelectorAll(".vmt-preset").forEach((pBtn) => {
          pBtn.addEventListener("click", () => {
            const pTxt = pBtn.getAttribute("data-preset") || "";
            replyInp.value = pTxt;
            draftReplies[tid] = pTxt;
            replyInp.focus();
          });
        });
      }
    }

    if (focusedReplyTid) {
      const restored = document.getElementById("vmtLiveReplyInput");
      if (restored) {
        restored.focus();
        if (typeof selStart === "number" && typeof selEnd === "number") {
          restored.setSelectionRange(selStart, selEnd);
        }
      }
    }
  }

  async function loadAllTickets(forceRender) {
    if (isSyncing) return;
    isSyncing = true;
    try {
      await ensureAdminSessionUnlocked();
      const revParam = forceRender ? 0 : currentRev;
      const res = await fetch("/api/tickets?all=1&rev=" + encodeURIComponent(revParam) + "&_t=" + Date.now(), {
        credentials: "same-origin",
        cache: "no-store",
        headers: { "X-CSRF-Token": getCsrf() }
      });
      if (res.status === 403) {
        sessionUnlocked = false;
        await ensureAdminSessionUnlocked();
        return;
      }
      const data = await res.json();
      if (!data || !data.ok) return;

      if (typeof data.rev === "number") currentRev = data.rev;
      if (data.unchanged && !forceRender) return;

      if (Array.isArray(data.tickets)) {
        const hash = JSON.stringify(data.tickets);
        const activeEl = document.activeElement;
        const isEditingMeta = activeEl && activeEl.closest("#vcs-max-ticketing-mount") &&
          (activeEl.classList.contains("vmt-meta-inp") || activeEl.id === "vmtSearchInput");

        if ((hash !== lastHash && !isEditingMeta) || forceRender) {
          lastHash = hash;
          allTickets = data.tickets;
          if (!selectedTicketId && allTickets.length > 0) {
            const waiting = allTickets.find((t) => t.last_sender === "client" && !["Completed", "Cancelled"].includes(t.status));
            selectedTicketId = String((waiting || allTickets[0]).id);
          }
          enforceModuleAndOcrIsolation();
          renderMaxTicketingDesk();
        }
      }
    } catch (_) {
    } finally {
      isSyncing = false;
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
    if (e.key === "vcs_tickets_sync_ping") loadAllTickets(false);
  });

  function boot() {
    bindCommandCenterTabs();
    enforceModuleAndOcrIsolation();
    loadAllTickets(true);

    const obs = new MutationObserver(() => {
      bindCommandCenterTabs();
      enforceModuleAndOcrIsolation();
    });
    obs.observe(document.body, { childList: true, subtree: true });

    setInterval(() => {
      if (!document.hidden) loadAllTickets(false);
    }, 1500);
  }

  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
