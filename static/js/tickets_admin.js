(function () {
  if (window.__VCS_MAX_TICKETING_V5__) return;
  window.__VCS_MAX_TICKETING_V5__ = true;

  const CHANNEL_NAME = "vcs_tickets_live_sync";
  const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL_NAME) : null;

  let ticketViewMode = "split";
  let allTickets = [];
  let selectedTicketId = null;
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
        body: JSON.stringify({ source: "ticket_desk_v5" })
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

  function findInnermostCardByHeading(regex) {
    const headings = Array.from(document.querySelectorAll("h1, h2, h3, h4, strong, div, span"));
    for (const h of headings) {
      if (h.children.length > 2) continue;
      const txt = (h.textContent || "").trim();
      if (!regex.test(txt)) continue;
      let card = h.parentElement;
      while (card && card !== document.body) {
        const cTxt = card.textContent || "";
        if (/Vasista Modular Admin Workspace|1\.\s*Overview|Unified Admin Course|Admin OCR Year-Wise/i.test(cTxt)) {
          break;
        }
        if (card.parentElement && /Vasista Modular Admin Workspace|1\.\s*Overview|Unified Admin Course|Admin OCR Year-Wise/i.test(card.parentElement.textContent || "")) {
          return card;
        }
        card = card.parentElement;
      }
    }
    return null;
  }

  function mountTicketDeskOnce() {
    if (document.getElementById("vcs-max-ticketing-mount")) return true;
    const hostCard = findInnermostCardByHeading(/Ticket System Integration/i);
    if (!hostCard) return false;
    hostCard.dataset.vcsNativeModule = "2";
    const mount = document.createElement("div");
    mount.id = "vcs-max-ticketing-mount";
    hostCard.innerHTML = "";
    hostCard.appendChild(mount);
    renderMaxTicketingDesk();
    return true;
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
        margin-bottom: 16px;
      }
      .vmt-kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(115px, 1fr)); gap: 8px; margin-bottom: 12px; }
      .vmt-kpi { background: #162033; border: 1px solid #263349; border-radius: 10px; padding: 8px 10px; cursor: pointer; text-align: left; }
      .vmt-kpi.active { background: rgba(212, 175, 55, 0.2); border-color: #d4af37; }
      .vmt-filters { display: grid; grid-template-columns: 1.5fr 1fr 1fr 1fr 1fr 1fr auto; gap: 8px; align-items: end; background: #0f172a; border: 1px solid #1e293b; border-radius: 12px; padding: 10px 12px; margin-bottom: 12px; }
      @media (max-width: 1180px) { .vmt-filters { grid-template-columns: 1fr 1fr; } }
      .vmt-split { display: grid; grid-template-columns: 360px 1fr; gap: 14px; align-items: start; }
      @media (max-width: 960px) { .vmt-split { grid-template-columns: 1fr; } }
      .vmt-card { background: #0f172a; border: 1px solid #1e293b; border-radius: 12px; padding: 12px; }
      .vmt-q-item { background: #162033; border: 1px solid #263349; border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; cursor: pointer; }
      .vmt-q-item.selected { background: #1e293b; border-color: #d4af37; }
      .vmt-q-item.needs-reply { border-left: 4px solid #f59e0b; }
      .vmt-inp, .vmt-sel { background: #070b14; color: #f8fafc; border: 1px solid #334155; border-radius: 8px; padding: 7px 10px; font-size: 12.5px; width: 100%; box-sizing: border-box; }
      .vmt-gold { background: linear-gradient(135deg, #d4af37 0%, #b48a1e 100%); color: #090d16; border: none; border-radius: 8px; padding: 8px 13px; font-size: 12.5px; font-weight: 800; cursor: pointer; }
      .vmt-green { background: #10b981; color: #042f2e; border: none; border-radius: 8px; padding: 8px 13px; font-size: 12.5px; font-weight: 800; cursor: pointer; }
      .vmt-ghost { background: #1e293b; color: #e2e8f0; border: 1px solid #334155; border-radius: 8px; padding: 7px 11px; font-size: 12px; font-weight: 700; cursor: pointer; }
      .vmt-danger { background: rgba(239, 68, 68, 0.14); color: #fca5a5; border: 1px solid rgba(239, 68, 68, 0.45); border-radius: 8px; padding: 7px 11px; font-size: 12px; font-weight: 700; cursor: pointer; }
      .vmt-preset { background: #1e293b; color: #fde68a; border: 1px solid rgba(212, 175, 55, 0.35); border-radius: 999px; padding: 4px 10px; font-size: 11px; font-weight: 700; cursor: pointer; }
      .vmt-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
      .vmt-table th { text-align: left; color: #94a3b8; font-size: 11px; padding: 8px 10px; border-bottom: 1px solid #1e293b; }
      .vmt-table td { padding: 8px 10px; border-bottom: 1px solid #162033; }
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
      if (filterBranch !== "ALL" && !String(t.branch || "").toLowerCase().includes(filterBranch.toLowerCase())) return false;
      if (filterCounselor !== "ALL" && !String(t.counselor || "Vikas Vasista (Founder)").toLowerCase().includes(filterCounselor.toLowerCase())) return false;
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
        String(t.branch || "").toLowerCase().includes(q)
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
      return `<div style="text-align:center;padding:24px 12px;color:#64748b;font-size:13px;">No messages yet on <strong>${esc(t.ticket_code)}</strong>. Send a live reply below.</div>`;
    }
    return msgs.map((m) => {
      if (m.sender_role === "admin") {
        return `<div style="display:flex;flex-direction:column;align-items:flex-end;margin-bottom:8px;">
          <div style="max-width:84%;background:rgba(16,185,129,0.2);border:1px solid rgba(16,185,129,0.45);color:#ecfdf5;border-radius:12px 12px 2px 12px;padding:8px 12px;font-size:13px;">
            <div>${esc(m.message)}</div>
            <div style="font-size:10.5px;color:#6ee7b7;margin-top:3px;text-align:right;">${esc(m.sender_name || "Counsellor Desk")} • ${esc(m.created_at || "")}</div>
          </div>
        </div>`;
      }
      return `<div style="display:flex;flex-direction:column;align-items:flex-start;margin-bottom:8px;">
        <div style="max-width:84%;background:#1e293b;border:1px solid #334155;color:#f8fafc;border-radius:12px 12px 12px 2px;padding:8px 12px;font-size:13px;">
          <div style="font-size:10.5px;font-weight:800;color:#fde68a;margin-bottom:2px;">${esc(m.sender_name || t.name || "Student")} (+91 ${esc(t.mobile)})</div>
          <div>${esc(m.message)}</div>
          <div style="font-size:10.5px;color:#94a3b8;margin-top:3px;text-align:right;">${esc(m.created_at || "")}</div>
        </div>
      </div>`;
    }).join("");
  }

  async function sendLiveReply(tid, inpEl, btnEl) {
    const text = (inpEl ? inpEl.value : draftReplies[tid] || "").trim();
    if (!text) return;
    await ensureAdminSessionUnlocked();
    if (inpEl) inpEl.disabled = true;
    if (btnEl) { btnEl.disabled = true; btnEl.textContent = "Sending..."; }
    try {
      const res = await fetch("/api/tickets/reply", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrf() },
        body: JSON.stringify({ id: tid, message: text })
      });
      if (res.ok) {
        delete draftReplies[tid];
        if (inpEl) inpEl.value = "";
        broadcastSync("tickets_updated", { ticket_id: tid, alert: "New live reply from Counsellor Desk" });
        await loadAllTickets(true);
      }
    } finally {
      if (inpEl) inpEl.disabled = false;
      if (btnEl) { btnEl.disabled = false; btnEl.textContent = "Send Live Reply"; }
    }
  }

  async function quickUpdateTicket(tid, patchObj, alertMsg) {
    await ensureAdminSessionUnlocked();
    const res = await fetch("/api/tickets/update", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrf() },
      body: JSON.stringify(Object.assign({ id: tid }, patchObj))
    });
    if (res.ok) {
      broadcastSync("tickets_updated", { ticket_id: tid, alert: alertMsg || "Ticket updated by Counsellor Desk" });
      await loadAllTickets(true);
    }
  }

  function renderMaxTicketingDesk() {
    injectMaxStyles();
    const mount = document.getElementById("vcs-max-ticketing-mount");
    if (!mount) return;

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
        <div style="font-size:18px;font-weight:800;color:${k.color};margin-top:2px;">${counts[k.key] || 0}</div>
      </button>
    `).join("");

    const createPanelHtml = showCreateForm ? `
      <div class="vmt-card" style="border-color:#d4af37;margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <span style="font-weight:800;color:#fde68a;font-size:13px;">+ Create &amp; Schedule Student Visit Ticket</span>
          <button type="button" class="vmt-ghost" id="vmtCloseCreateBtn">Close</button>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin-bottom:8px;">
          <input id="vmtNewMobile" class="vmt-inp" type="tel" placeholder="10-Digit Mobile *" />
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
          <input id="vmtNewCollege" class="vmt-inp" type="text" placeholder="Preferred College (e.g. BMSIT)" />
          <input id="vmtNewCourse" class="vmt-inp" type="text" placeholder="Course (e.g. B.E. CSE)" />
          <input id="vmtNewDate" class="vmt-inp" type="date" value="${new Date().toISOString().slice(0, 10)}" />
          <input id="vmtNewSlot" class="vmt-inp" type="text" value="11:30 AM" />
        </div>
        <div style="display:flex;gap:8px;">
          <input id="vmtNewNotes" class="vmt-inp" type="text" placeholder="Initial student query or notes..." />
          <button type="button" id="vmtSubmitCreateBtn" class="vmt-gold">Create &amp; Push Live</button>
        </div>
      </div>
    ` : "";

    let detailHtml = `
      <div class="vmt-card" style="text-align:center;padding:34px 16px;color:#94a3b8;">
        <div style="font-size:14.5px;font-weight:800;color:#e2e8f0;margin-bottom:6px;">No tickets match the active filter</div>
        <button type="button" class="vmt-gold" id="vmtEmptyNewBtn">+ Create New Ticket</button>
      </div>
    `;

    if (activeTicket) {
      const tid = String(activeTicket.id);
      detailHtml = `
        <div class="vmt-card">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding-bottom:10px;border-bottom:1px solid #1e293b;margin-bottom:10px;">
            <div>
              <span style="font-size:16px;font-weight:800;color:#fde68a;">${esc(activeTicket.ticket_code)}</span>
              <span style="font-size:15px;font-weight:700;color:#fff;margin-left:6px;">${esc(activeTicket.name)}</span>
              <span style="padding:2px 9px;border-radius:999px;font-size:11px;font-weight:700;margin-left:6px;${statusBadgeStyle(activeTicket.status)}">${esc(activeTicket.status)}</span>
              <div style="font-size:12px;color:#cbd5e1;margin-top:4px;">📱 +91 ${esc(activeTicket.mobile)} • 👤 ${esc(activeTicket.counselor || "Vikas Vasista (Founder)")}</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="vmt-green" style="padding:6px 10px;font-size:11.5px;" data-quick-status="Confirmed">✓ Confirm</button>
              <button type="button" class="vmt-ghost" style="padding:6px 10px;font-size:11.5px;" data-quick-status="Rescheduled">🗓️ Reschedule</button>
              <button type="button" class="vmt-ghost" style="padding:6px 10px;font-size:11.5px;" data-quick-status="Completed">🏁 Complete</button>
              <button type="button" class="vmt-danger" style="padding:6px 10px;font-size:11.5px;" id="vmtDeleteTicketBtn">Delete</button>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;margin-bottom:10px;">
            <select id="vmtEditStatus" class="vmt-sel vmt-meta-inp">
              ${["Pending", "Confirmed", "Rescheduled", "Completed", "Cancelled"].map((s) => `<option value="${s}" ${activeTicket.status === s ? "selected" : ""}>${s}</option>`).join("")}
            </select>
            <select id="vmtEditCounselor" class="vmt-sel vmt-meta-inp">
              ${["Vikas Vasista (Founder)", "Senior Counselor - Jayanagar", "Senior Counselor - Sanjaynagar"].map((c) => `<option value="${c}" ${(activeTicket.counselor || "") === c ? "selected" : ""}>${c}</option>`).join("")}
            </select>
            <select id="vmtEditBranch" class="vmt-sel vmt-meta-inp">
              ${["Jayanagar (Near Metro Station)", "Sanjaynagar Office", "Online 1-to-1 Call"].map((b) => `<option value="${b}" ${(activeTicket.branch || "").includes(b.split(" ")[0]) ? "selected" : ""}>${b}</option>`).join("")}
            </select>
            <input id="vmtEditDate" class="vmt-inp vmt-meta-inp" type="date" value="${esc(activeTicket.visit_date || "")}" />
            <input id="vmtEditSlot" class="vmt-inp vmt-meta-inp" type="text" value="${esc(activeTicket.visit_slot || "")}" placeholder="Slot" />
            <button type="button" id="vmtSaveAllMetaBtn" class="vmt-gold">Save &amp; Push Pop-Up</button>
          </div>

          <div style="background:#070b14;border:1px solid #1e293b;border-radius:10px;padding:10px;">
            <div id="vmtActiveThreadScroll" style="height:200px;overflow-y:auto;margin-bottom:8px;">${renderThreadHtml(activeTicket)}</div>
            <div style="display:flex;gap:8px;">
              <input type="text" id="vmtLiveReplyInput" class="vmt-inp" data-tid="${esc(tid)}" value="${esc(draftReplies[tid] || "")}" placeholder="Type live reply to ${esc(activeTicket.name)}..." />
              <button type="button" id="vmtLiveReplyBtn" class="vmt-green" data-tid="${esc(tid)}">Send Live Reply</button>
            </div>
          </div>
        </div>
      `;
    }

    const qListHtml = filtered.length === 0
      ? `<div style="padding:16px;text-align:center;color:#94a3b8;font-size:12.5px;">No tickets match current filters.</div>`
      : filtered.map((t) => {
          const isSel = activeTicket && String(t.id) === String(activeTicket.id);
          const isWaiting = t.last_sender === "client" && !["Completed", "Cancelled"].includes(t.status);
          return `<div class="vmt-q-item ${isSel ? "selected" : ""} ${isWaiting ? "needs-reply" : ""}" data-q-tid="${esc(t.id)}">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span style="font-weight:800;color:#fde68a;font-size:12.5px;">${esc(t.ticket_code)} • ${esc(t.name)}</span>
              <span style="padding:2px 8px;border-radius:999px;font-size:10px;font-weight:700;${statusBadgeStyle(t.status)}">${esc(t.status)}</span>
            </div>
            <div style="font-size:11.5px;color:#6ee7b7;margin-top:3px;">📱 +91 ${esc(t.mobile)} • ${esc(t.branch || "Jayanagar")}</div>
          </div>`;
        }).join("");

    mount.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
        <div style="font-size:16px;font-weight:800;color:#fde68a;">🎫 2. Ticket System Integration, Counselor Scheduler &amp; Live Reply Desk</div>
        <button type="button" class="vmt-gold" id="vmtNewTicketBtn">+ Create Ticket</button>
      </div>
      <div class="vmt-kpi-grid">${kpiCards}</div>
      <div class="vmt-filters">
        <input id="vmtSearchInput" class="vmt-inp" type="search" value="${esc(searchQuery)}" placeholder="Search Ticket ID, Name, Mobile..." />
        <select id="vmtFilterStatus" class="vmt-sel">
          <option value="ALL" ${filterStatus === "ALL" ? "selected" : ""}>All Statuses (${counts.ALL})</option>
          <option value="NEEDS_REPLY" ${filterStatus === "NEEDS_REPLY" ? "selected" : ""}>Needs Reply (${counts.NEEDS_REPLY})</option>
          <option value="Pending" ${filterStatus === "Pending" ? "selected" : ""}>Pending</option>
          <option value="Confirmed" ${filterStatus === "Confirmed" ? "selected" : ""}>Confirmed</option>
          <option value="Rescheduled" ${filterStatus === "Rescheduled" ? "selected" : ""}>Rescheduled</option>
          <option value="Completed" ${filterStatus === "Completed" ? "selected" : ""}>Completed</option>
          <option value="Cancelled" ${filterStatus === "Cancelled" ? "selected" : ""}>Cancelled</option>
        </select>
        <select id="vmtFilterBranch" class="vmt-sel">
          <option value="ALL" ${filterBranch === "ALL" ? "selected" : ""}>All Branches</option>
          <option value="Jayanagar" ${filterBranch === "Jayanagar" ? "selected" : ""}>Jayanagar</option>
          <option value="Sanjaynagar" ${filterBranch === "Sanjaynagar" ? "selected" : ""}>Sanjaynagar</option>
          <option value="Online" ${filterBranch === "Online" ? "selected" : ""}>Online Call</option>
        </select>
        <select id="vmtFilterCounselor" class="vmt-sel">
          <option value="ALL" ${filterCounselor === "ALL" ? "selected" : ""}>All Counselors</option>
          <option value="Vikas Vasista" ${filterCounselor === "Vikas Vasista" ? "selected" : ""}>Vikas Vasista</option>
          <option value="Jayanagar" ${filterCounselor === "Jayanagar" ? "selected" : ""}>Counselor Jayanagar</option>
          <option value="Sanjaynagar" ${filterCounselor === "Sanjaynagar" ? "selected" : ""}>Counselor Sanjaynagar</option>
        </select>
        <select id="vmtFilterSchedule" class="vmt-sel">
          <option value="ALL" ${filterSchedule === "ALL" ? "selected" : ""}>All Dates</option>
          <option value="TODAY" ${filterSchedule === "TODAY" ? "selected" : ""}>Today</option>
          <option value="UPCOMING" ${filterSchedule === "UPCOMING" ? "selected" : ""}>Upcoming</option>
          <option value="UNSCHEDULED" ${filterSchedule === "UNSCHEDULED" ? "selected" : ""}>Unscheduled</option>
        </select>
        <select id="vmtSortSelect" class="vmt-sel">
          <option value="NEEDS_REPLY" ${sortMode === "NEEDS_REPLY" ? "selected" : ""}>Needs Reply First</option>
          <option value="NEWEST" ${sortMode === "NEWEST" ? "selected" : ""}>Newest First</option>
          <option value="VISIT_DATE" ${sortMode === "VISIT_DATE" ? "selected" : ""}>Visit Date</option>
        </select>
        <button type="button" id="vmtResetAllBtn" class="vmt-ghost">Reset</button>
      </div>
      ${createPanelHtml}
      <div class="vmt-split">
        <div class="vmt-card" style="max-height:460px;overflow-y:auto;">${qListHtml}</div>
        <div>${detailHtml}</div>
      </div>
    `;

    mount.querySelectorAll("[data-kpi-st]").forEach((b) => b.addEventListener("click", () => { filterStatus = b.getAttribute("data-kpi-st"); renderMaxTicketingDesk(); }));
    const sInp = document.getElementById("vmtSearchInput");
    if (sInp) sInp.addEventListener("input", () => { searchQuery = sInp.value; renderMaxTicketingDesk(); });
    document.getElementById("vmtFilterStatus").addEventListener("change", (e) => { filterStatus = e.target.value; renderMaxTicketingDesk(); });
    document.getElementById("vmtFilterBranch").addEventListener("change", (e) => { filterBranch = e.target.value; renderMaxTicketingDesk(); });
    document.getElementById("vmtFilterCounselor").addEventListener("change", (e) => { filterCounselor = e.target.value; renderMaxTicketingDesk(); });
    document.getElementById("vmtFilterSchedule").addEventListener("change", (e) => { filterSchedule = e.target.value; renderMaxTicketingDesk(); });
    document.getElementById("vmtSortSelect").addEventListener("change", (e) => { sortMode = e.target.value; renderMaxTicketingDesk(); });
    document.getElementById("vmtResetAllBtn").addEventListener("click", () => { filterStatus = "ALL"; filterBranch = "ALL"; filterCounselor = "ALL"; filterSchedule = "ALL"; searchQuery = ""; renderMaxTicketingDesk(); });
    document.getElementById("vmtNewTicketBtn").addEventListener("click", () => { showCreateForm = !showCreateForm; renderMaxTicketingDesk(); });
    const empNew = document.getElementById("vmtEmptyNewBtn");
    if (empNew) empNew.addEventListener("click", () => { showCreateForm = true; renderMaxTicketingDesk(); });
    const closeCr = document.getElementById("vmtCloseCreateBtn");
    if (closeCr) closeCr.addEventListener("click", () => { showCreateForm = false; renderMaxTicketingDesk(); });
    const subCr = document.getElementById("vmtSubmitCreateBtn");
    if (subCr) subCr.addEventListener("click", async () => {
      await ensureAdminSessionUnlocked();
      const res = await fetch("/api/tickets", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrf() },
        body: JSON.stringify({
          mobile: document.getElementById("vmtNewMobile").value,
          name: document.getElementById("vmtNewName").value,
          branch: document.getElementById("vmtNewBranch").value,
          counselor: document.getElementById("vmtNewCounselor").value,
          college: document.getElementById("vmtNewCollege").value,
          course: document.getElementById("vmtNewCourse").value,
          visit_date: document.getElementById("vmtNewDate").value,
          visit_slot: document.getElementById("vmtNewSlot").value,
          notes: document.getElementById("vmtNewNotes").value
        })
      });
      if (res.ok) { showCreateForm = false; await loadAllTickets(true); }
    });

    mount.querySelectorAll("[data-q-tid]").forEach((el) => el.addEventListener("click", () => { selectedTicketId = el.getAttribute("data-q-tid"); renderMaxTicketingDesk(); }));

    if (activeTicket) {
      const tid = String(activeTicket.id);
      mount.querySelectorAll("[data-quick-status]").forEach((b) => b.addEventListener("click", () => quickUpdateTicket(tid, { status: b.getAttribute("data-quick-status") })));
      const saveMeta = document.getElementById("vmtSaveAllMetaBtn");
      if (saveMeta) saveMeta.addEventListener("click", () => quickUpdateTicket(tid, {
        status: document.getElementById("vmtEditStatus").value,
        counselor: document.getElementById("vmtEditCounselor").value,
        branch: document.getElementById("vmtEditBranch").value,
        visit_date: document.getElementById("vmtEditDate").value,
        visit_slot: document.getElementById("vmtEditSlot").value
      }));
      const delBtn = document.getElementById("vmtDeleteTicketBtn");
      if (delBtn) delBtn.addEventListener("click", async () => {
        await ensureAdminSessionUnlocked();
        await fetch("/api/tickets/delete", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrf() }, body: JSON.stringify({ id: tid }) });
        selectedTicketId = null;
        await loadAllTickets(true);
      });
      const rInp = document.getElementById("vmtLiveReplyInput");
      const rBtn = document.getElementById("vmtLiveReplyBtn");
      if (rInp && rBtn) {
        rInp.addEventListener("input", () => { draftReplies[tid] = rInp.value; });
        rInp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); sendLiveReply(tid, rInp, rBtn); } });
        rBtn.addEventListener("click", () => sendLiveReply(tid, rInp, rBtn));
      }
    }
  }

  async function loadAllTickets(forceRender) {
    if (isSyncing) return;
    isSyncing = true;
    try {
      await ensureAdminSessionUnlocked();
      const res = await fetch("/api/tickets?all=1&rev=" + (forceRender ? 0 : currentRev) + "&_t=" + Date.now(), {
        credentials: "same-origin",
        cache: "no-store",
        headers: { "X-CSRF-Token": getCsrf() }
      });
      const data = await res.json();
      if (data && data.ok && Array.isArray(data.tickets)) {
        currentRev = data.rev || currentRev;
        const h = JSON.stringify(data.tickets);
        if (h !== lastHash || forceRender) {
          lastHash = h;
          allTickets = data.tickets;
          mountTicketDeskOnce();
          renderMaxTicketingDesk();
        }
      }
    } catch (_) {
    } finally {
      isSyncing = false;
    }
  }

  function boot() {
    let tries = 0;
    const initTimer = setInterval(() => {
      tries += 1;
      if (mountTicketDeskOnce() || tries > 20) clearInterval(initTimer);
    }, 300);
    loadAllTickets(true);
    setInterval(() => { if (!document.hidden) loadAllTickets(false); }, 2500);
  }

  if (document.readyState === "loading") window.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
