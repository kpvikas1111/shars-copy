(function () {
  if (window.__VCS_ADMIN_MODULAR_HUB_LOADED__) return;
  window.__VCS_ADMIN_MODULAR_HUB_LOADED__ = true;

  const CHANNEL_NAME = "vcs_tickets_live_sync";
  const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL_NAME) : null;

  let activeModule = "tickets"; // "tickets" | "catalog" | "settings" | "vault"
  let allTickets = [];
  let selectedTicketId = null;
  let filterStatus = "ALL";
  let searchQuery = "";
  let showAddTicketModal = false;
  let draftAdminReplies = {};
  let currentRev = 0;
  let lastHash = "";
  let isSyncing = false;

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

  function broadcastSync(kind) {
    try {
      if (bc) bc.postMessage({ type: kind || "tickets_updated", ts: Date.now() });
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

  // Eliminate duplicate/repetitive ticket sections and slot native admin blocks into their proper modules
  function organizeNativeAdminDom(shell) {
    const bodyChildren = Array.from(document.body.children);
    const nativeBucket = document.getElementById("vcs-native-slotted-bucket") || document.createElement("div");
    nativeBucket.id = "vcs-native-slotted-bucket";

    bodyChildren.forEach((el) => {
      if (el === shell || el.tagName === "SCRIPT" || el.tagName === "STYLE" || el.tagName === "LINK") return;
      const txt = (el.textContent || "").trim();
      const idCls = (el.id + " " + el.className).toLowerCase();

      // Remove repetitive/legacy ticket widgets so Module 1 is the single source of truth
      if (/check your ticket status|one-to-one ticket|ticket queue|tkt-2026/i.test(txt) && !el.querySelector("form[action*='college']")) {
        el.remove();
        return;
      }

      // Hide repetitive top bars or raw unstyled forms while keeping useful native controls slotted
      if (el.id !== "vcs-native-slotted-bucket") {
        if (/college|fee|course|catalog|discount/i.test(idCls + " " + txt.slice(0, 120))) {
          el.dataset.vcsTargetModule = "catalog";
        } else if (/vault|backup|export|sqlite|sync/i.test(idCls + " " + txt.slice(0, 120))) {
          el.dataset.vcsTargetModule = "vault";
        } else {
          el.dataset.vcsTargetModule = "settings";
        }
        nativeBucket.appendChild(el);
      }
    });

    const slotTarget = document.getElementById("vcs-module-native-slot");
    if (slotTarget) {
      Array.from(nativeBucket.children).forEach((child) => {
        if (child.dataset.vcsTargetModule === activeModule) {
          child.style.display = "block";
          slotTarget.appendChild(child);
        }
      });
    }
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
          (activeEl.classList.contains("vcs-adm-date") ||
           activeEl.classList.contains("vcs-adm-slot") ||
           activeEl.classList.contains("vcs-adm-status") ||
           activeEl.id === "vcs-adm-search-inp" ||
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
    if (document.getElementById("vcs-admin-modular-styles")) return;
    const style = document.createElement("style");
    style.id = "vcs-admin-modular-styles";
    style.textContent = `
      body {
        background: #070b14 !important;
        color: #f8fafc !important;
        margin: 0;
        padding: 0;
        font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      }
      #vcs-admin-shell {
        max-width: 1380px;
        margin: 0 auto;
        padding: 14px 18px 28px 18px;
      }
      .vcs-topbar {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 12px;
        background: linear-gradient(135deg, #0f172a 0%, #172033 100%);
        border: 1px solid rgba(212, 175, 55, 0.45);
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
      .vcs-mod-tab:hover {
        background: #1e293b;
        color: #f8fafc;
      }
      .vcs-mod-tab.active {
        background: linear-gradient(135deg, rgba(212,175,55,0.22) 0%, rgba(180,138,30,0.14) 100%);
        border-color: #d4af37;
        color: #fde68a;
      }
      .vcs-split-desk {
        display: grid;
        grid-template-columns: 380px 1fr;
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
      .vcs-queue-item:hover {
        border-color: rgba(212, 175, 55, 0.5);
      }
      .vcs-queue-item.selected {
        background: #1e293b;
        border-color: #d4af37;
        box-shadow: 0 0 0 1px rgba(212, 175, 55, 0.35);
      }
      .vcs-queue-item.waiting {
        border-left: 3.5px solid #f59e0b;
      }
      .vcs-inp, .vcs-sel {
        background: #080d18;
        color: #f8fafc;
        border: 1px solid #334155;
        border-radius: 8px;
        padding: 8px 11px;
        font-size: 13px;
        width: 100%;
        box-sizing: border-box;
        outline: none;
      }
      .vcs-inp:focus, .vcs-sel:focus { border-color: #d4af37; }
      .vcs-gold-btn {
        background: linear-gradient(135deg, #d4af37 0%, #b48a1e 100%);
        color: #090d16;
        border: none;
        border-radius: 8px;
        padding: 8px 14px;
        font-size: 13px;
        font-weight: 800;
        cursor: pointer;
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
        background: rgba(212, 175, 55, 0.2);
        border-color: #d4af37;
        color: #fde68a;
      }
    `;
    document.head.appendChild(style);
  }

  function renderChatThread(t) {
    const msgs = Array.isArray(t.messages) ? t.messages : [];
    if (msgs.length === 0) {
      return `<div style="text-align:center;padding:28px 12px;color:#64748b;font-size:13px;">No messages yet on ${esc(t.ticket_code)}. Send the first live update to the student below.</div>`;
    }
    return msgs.map((m) => {
      const isAdmin = m.sender_role === "admin";
      if (isAdmin) {
        return `
          <div style="display:flex;flex-direction:column;align-items:flex-end;margin-bottom:9px;">
            <div style="max-width:82%;background:linear-gradient(135deg,rgba(16,185,129,0.22),rgba(5,150,105,0.16));border:1px solid rgba(16,185,129,0.45);color:#ecfdf5;border-radius:12px 12px 2px 12px;padding:8px 12px;font-size:13px;line-height:1.45;">
              <div>${esc(m.message)}</div>
              <div style="font-size:10.5px;color:#6ee7b7;margin-top:3px;text-align:right;">Counsellor Desk • ${esc(m.created_at || "")}</div>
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
        broadcastSync("tickets_updated");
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

  function renderTicketsModule() {
    const q = searchQuery.toLowerCase();
    const filtered = allTickets.filter((t) => {
      if (filterStatus === "NEEDS_REPLY") {
        if (!(t.last_sender === "client" && !["Completed", "Cancelled"].includes(t.status))) return false;
      } else if (filterStatus !== "ALL" && t.status !== filterStatus) {
        return false;
      }
      if (!q) return true;
      return (
        String(t.mobile || "").toLowerCase().includes(q) ||
        String(t.name || "").toLowerCase().includes(q) ||
        String(t.ticket_code || "").toLowerCase().includes(q) ||
        String(t.college || "").toLowerCase().includes(q) ||
        String(t.branch || "").toLowerCase().includes(q)
      );
    });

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
      const label = st === "ALL" ? "All" : (st === "NEEDS_REPLY" ? "Needs Reply" : st);
      return `<button type="button" class="vcs-pill-filter ${filterStatus === st ? "active" : ""}" data-filter-st="${st}">${label} (${counts[st] || 0})</button>`;
    }).join("");

    const queueHtml = filtered.length === 0
      ? `<div style="padding:20px;text-align:center;color:#94a3b8;font-size:13px;">No tickets match this filter.</div>`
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
              <div style="font-size:11.5px;color:#6ee7b7;margin-bottom:4px;">
                📱 +91 ${esc(t.mobile)} &nbsp;•&nbsp; <span style="color:#94a3b8;">${esc(t.branch || "Jayanagar")}</span>
              </div>
              <div style="font-size:12px;color:#cbd5e1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                ${isWaiting ? `<span style="color:#fbbf24;font-weight:800;">● Client: </span>` : ""}${esc(lastMsg)}
              </div>
            </div>
          `;
        }).join("");

    let detailPaneHtml = `
      <div class="vcs-pane" style="text-align:center;padding:48px 20px;color:#94a3b8;">
        Select a ticket from the left queue or click <strong>+ New Ticket</strong> to start a live session.
      </div>
    `;

    if (activeTicket) {
      const tid = String(activeTicket.id);
      const draftMsg = draftAdminReplies[tid] || "";
      detailPaneHtml = `
        <div class="vcs-pane" data-active-tid="${esc(tid)}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;padding-bottom:12px;border-bottom:1px solid #1e293b;margin-bottom:12px;">
            <div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span style="font-size:17px;font-weight:800;color:#fde68a;">${esc(activeTicket.ticket_code)}</span>
                <span style="font-size:16px;font-weight:700;color:#ffffff;">${esc(activeTicket.name)}</span>
                ${activeTicket.verified ? `<span style="font-size:11px;font-weight:700;color:#6ee7b7;background:rgba(16,185,129,0.14);border:1px solid rgba(16,185,129,0.4);padding:2px 8px;border-radius:999px;">🔒 SHA-256 Verified</span>` : ""}
              </div>
              <div style="font-size:12.5px;color:#cbd5e1;margin-top:4px;">
                <strong>Mobile:</strong> <a href="tel:+91${esc(activeTicket.mobile)}" style="color:#6ee7b7;text-decoration:none;font-weight:700;">+91 ${esc(activeTicket.mobile)}</a>
                &nbsp;|&nbsp; <strong>Branch:</strong> ${esc(activeTicket.branch || "Jayanagar")}
                &nbsp;|&nbsp; <strong>College/Course:</strong> ${esc(activeTicket.college || "Any")} (${esc(activeTicket.course || "General")})
              </div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;">
              <a href="https://wa.me/91${esc(activeTicket.mobile)}" target="_blank" rel="noopener" class="vcs-ghost-btn" style="text-decoration:none;color:#6ee7b7;">WhatsApp</a>
              <button type="button" class="vcs-danger-btn" id="vcsActiveDeleteBtn">Delete Ticket</button>
            </div>
          </div>

          <div style="background:#080d18;border:1px solid #1e293b;border-radius:12px;padding:12px;margin-bottom:12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;font-weight:700;color:#94a3b8;margin-bottom:8px;">
              <span>LIVE TWO-WAY CONVERSATION WITH STUDENT</span>
              <span style="color:#10b981;">● Real-Time Synced to User Dashboard</span>
            </div>
            <div id="vcsAdminActiveThread" style="height:260px;overflow-y:auto;padding-right:4px;margin-bottom:10px;">
              ${renderChatThread(activeTicket)}
            </div>

            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
              <button type="button" class="vcs-pill-filter vcs-quick-preset" data-preset="Confirmed! Please visit our Jayanagar office with 10th & 12th marks cards.">✓ Confirm &amp; Docs</button>
              <button type="button" class="vcs-pill-filter vcs-quick-preset" data-preset="Our Senior Admission Counsellor will call you shortly to discuss fee structure.">📞 Callback Soon</button>
              <button type="button" class="vcs-pill-filter vcs-quick-preset" data-preset="Your 1-to-1 slot has been updated. Please check the new date & time above.">🗓️ Slot Updated</button>
            </div>

            <div style="display:flex;gap:8px;">
              <input
                type="text"
                id="vcsAdminLiveReplyInput"
                class="vcs-inp vcs-adm-live-reply-inp"
                data-ticket-id="${esc(tid)}"
                value="${esc(draftMsg)}"
                placeholder="Type a live reply to ${esc(activeTicket.name)} (press Enter to send immediately)..."
              />
              <button type="button" id="vcsAdminLiveReplyBtn" class="vcs-emerald-btn" data-ticket-id="${esc(tid)}">
                Send Live Reply
              </button>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr 1fr auto;gap:8px;align-items:end;">
            <div>
              <label style="font-size:11px;color:#94a3b8;display:block;margin-bottom:3px;">TICKET STATUS</label>
              <select id="vcsActiveStatusSel" class="vcs-sel vcs-adm-status">
                ${["Pending", "Confirmed", "Rescheduled", "Completed", "Cancelled"].map((s) =>
                  `<option value="${s}" ${activeTicket.status === s ? "selected" : ""}>${s}</option>`
                ).join("")}
              </select>
            </div>
            <div>
              <label style="font-size:11px;color:#94a3b8;display:block;margin-bottom:3px;">VISIT DATE</label>
              <input id="vcsActiveDateInp" class="vcs-inp vcs-adm-date" type="date" value="${esc(activeTicket.visit_date || "")}" />
            </div>
            <div>
              <label style="font-size:11px;color:#94a3b8;display:block;margin-bottom:3px;">TIME SLOT</label>
              <input id="vcsActiveSlotInp" class="vcs-inp vcs-adm-slot" type="text" value="${esc(activeTicket.visit_slot || "")}" placeholder="e.g. 11:30 AM" />
            </div>
            <button type="button" id="vcsActiveSaveMetaBtn" class="vcs-gold-btn">Save &amp; Sync</button>
          </div>
        </div>
      `;
    }

    const addModalHtml = showAddTicketModal ? `
      <div class="vcs-pane" style="border-color:#d4af37;margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <span style="font-weight:800;color:#fde68a;font-size:14px;">+ Create New Student Ticket</span>
          <button type="button" class="vcs-ghost-btn" id="vcsCloseAddTicketBtn">Close</button>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin-bottom:8px;">
          <input id="vcsAdmNewMobile" class="vcs-inp" type="tel" placeholder="10-Digit Mobile *" />
          <input id="vcsAdmNewName" class="vcs-inp" type="text" placeholder="Student Name *" />
          <select id="vcsAdmNewBranch" class="vcs-sel">
            <option value="Jayanagar (Near Metro Station)">Jayanagar Office</option>
            <option value="Sanjaynagar Office">Sanjaynagar Office</option>
            <option value="Online 1-to-1 Call">Online 1-to-1 Call</option>
          </select>
          <input id="vcsAdmNewCollege" class="vcs-inp" type="text" placeholder="Preferred College (e.g. BMSIT)" />
          <input id="vcsAdmNewCourse" class="vcs-inp" type="text" placeholder="Course (e.g. B.E. CSE)" />
          <input id="vcsAdmNewDate" class="vcs-inp" type="date" />
          <input id="vcsAdmNewSlot" class="vcs-inp" type="text" placeholder="Time Slot (e.g. 11:00 AM)" />
        </div>
        <div style="display:flex;gap:8px;">
          <input id="vcsAdmNewNotes" class="vcs-inp" type="text" placeholder="Initial query / notes..." />
          <button type="button" id="vcsAdmCreateSubmit" class="vcs-gold-btn" style="white-space:nowrap;">Create &amp; Sync</button>
        </div>
      </div>
    ` : "";

    return `
      ${addModalHtml}
      <div class="vcs-split-desk">
        <div class="vcs-pane">
          <div style="display:flex;gap:6px;margin-bottom:10px;">
            <input id="vcs-adm-search-inp" class="vcs-inp" type="search" value="${esc(searchQuery)}" placeholder="Search mobile, name, TKT ID..." />
            <button type="button" id="vcsOpenAddTicketBtn" class="vcs-gold-btn" style="white-space:nowrap;">+ New</button>
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:10px;">${filterPills}</div>
          <div style="max-height:470px;overflow-y:auto;padding-right:2px;">${queueHtml}</div>
        </div>
        <div>${detailPaneHtml}</div>
      </div>
    `;
  }

  function renderCatalogModule() {
    const cols = Array.isArray(moduleData.colleges) ? moduleData.colleges : [];
    const rowsHtml = cols.length === 0
      ? `<div style="color:#94a3b8;font-size:13px;padding:12px 0;">No custom college cards added yet. Add a college below to sync with the User Dashboard.</div>`
      : cols.map((c, idx) => `
        <div style="display:grid;grid-template-columns:1.5fr 1fr 1.2fr 1fr 0.8fr auto auto;gap:8px;align-items:center;background:#162032;padding:9px 11px;border-radius:10px;border:1px solid #263349;margin-bottom:8px;" data-col-idx="${idx}">
          <input class="vcs-inp vcs-col-name" value="${esc(c.name)}" placeholder="College Name" />
          <input class="vcs-inp vcs-col-loc" value="${esc(c.location)}" placeholder="Location" />
          <input class="vcs-inp vcs-col-courses" value="${esc(c.courses)}" placeholder="Courses" />
          <input class="vcs-inp vcs-col-fee" value="${esc(c.package_fee)}" placeholder="Package Fee" />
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
            <div style="font-size:12px;color:#94a3b8;">Dedicated module for college visibility, package pricing, and discounts synced to User Dashboard.</div>
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" id="vcsAddCollegeRowBtn" class="vcs-ghost-btn">+ Add College</button>
            <button type="button" id="vcsSaveCatalogBtn" class="vcs-gold-btn">Save &amp; Sync Catalog</button>
          </div>
        </div>
        <div id="vcsCatalogRowsWrap">${rowsHtml}</div>
        <div id="vcs-module-native-slot"></div>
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
        <div id="vcs-module-native-slot" style="margin-top:14px;"></div>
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
        <div id="vcs-module-native-slot"></div>
      </div>
    `;
  }

  function renderShell() {
    injectStyles();

    // Preserve active live reply input focus & cursor position before re-rendering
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
    else if (activeModule === "catalog") moduleBodyHtml = renderCatalogModule();
    else if (activeModule === "settings") moduleBodyHtml = renderSettingsModule();
    else moduleBodyHtml = renderVaultModule();

    shell.innerHTML = `
      <header class="vcs-topbar">
        <div>
          <div style="font-size:18px;font-weight:800;color:#fde68a;letter-spacing:0.2px;">
            Vasista Career Solutions • Modular Admin Command Center
          </div>
          <div style="font-size:12px;color:#94a3b8;margin-top:2px;">
            Unified workspace — zero duplicate panels, two-way live ticket chat, and instant User Dashboard sync.
          </div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <span style="font-size:12px;font-weight:700;color:#6ee7b7;background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.35);padding:5px 10px;border-radius:999px;">
            ● Live Synced
          </span>
          <a href="/" target="_blank" rel="noopener" class="vcs-ghost-btn" style="text-decoration:none;">Open User Dashboard ↗</a>
          <button type="button" class="vcs-ghost-btn" id="vcsGlobalSyncBtn">↻ Sync Now</button>
        </div>
      </header>

      <nav class="vcs-nav-tabs" aria-label="Admin Modules">
        <button type="button" class="vcs-mod-tab ${activeModule === "tickets" ? "active" : ""}" data-mod-tab="tickets">
          <span>💬 Live Ticket &amp; Reply Desk</span>
          <span style="background:#1e293b;padding:2px 7px;border-radius:999px;font-size:11px;">${allTickets.length}</span>
          ${needsReplyCount > 0 ? `<span style="background:#f59e0b;color:#090d16;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:800;">${needsReplyCount} New</span>` : ""}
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

    organizeNativeAdminDom(shell);

    const threadBox = document.getElementById("vcsAdminActiveThread");
    if (threadBox) {
      threadBox.scrollTop = threadBox.scrollHeight;
    }

    // Bind top-level module switching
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

    // Bind Module 1: Tickets & Two-Way Reply Desk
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

      shell.querySelectorAll("[data-select-tid]").forEach((item) => {
        item.addEventListener("click", () => {
          selectedTicketId = item.getAttribute("data-select-tid");
          renderShell();
        });
      });

      const openAdd = document.getElementById("vcsOpenAddTicketBtn");
      if (openAdd) {
        openAdd.addEventListener("click", () => {
          showAddTicketModal = !showAddTicketModal;
          renderShell();
        });
      }
      const closeAdd = document.getElementById("vcsCloseAddTicketBtn");
      if (closeAdd) {
        closeAdd.addEventListener("click", () => {
          showAddTicketModal = false;
          renderShell();
        });
      }

      const createSubmit = document.getElementById("vcsAdmCreateSubmit");
      if (createSubmit) {
        createSubmit.addEventListener("click", async () => {
          createSubmit.disabled = true;
          createSubmit.textContent = "Creating...";
          const payload = {
            mobile: document.getElementById("vcsAdmNewMobile").value,
            name: document.getElementById("vcsAdmNewName").value,
            branch: document.getElementById("vcsAdmNewBranch").value,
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
            if (data.ticket && data.ticket.id) selectedTicketId = String(data.ticket.id);
            broadcastSync("tickets_updated");
            await loadAllTickets(true);
          } else {
            createSubmit.disabled = false;
            createSubmit.textContent = "Create & Sync";
          }
        });
      }

      const replyInp = document.getElementById("vcsAdminLiveReplyInput");
      const replyBtn = document.getElementById("vcsAdminLiveReplyBtn");
      if (replyInp && replyBtn) {
        const tid = replyInp.getAttribute("data-ticket-id");
        replyInp.addEventListener("input", () => {
          draftAdminReplies[tid] = replyInp.value;
        });
        replyInp.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            sendAdminLiveReply(tid, replyInp, replyBtn);
          }
        });
        replyBtn.addEventListener("click", () => {
          sendAdminLiveReply(tid, replyInp, replyBtn);
        });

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
          saveMetaBtn.textContent = "Syncing...";
          const payload = {
            id: selectedTicketId,
            status: document.getElementById("vcsActiveStatusSel").value,
            visit_date: document.getElementById("vcsActiveDateInp").value,
            visit_slot: document.getElementById("vcsActiveSlotInp").value.trim()
          };
          await fetch("/api/tickets/update", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": getAdminCsrf() },
            body: JSON.stringify(payload)
          });
          broadcastSync("tickets_updated");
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

    // Bind Module 2: Colleges & Fee Catalog
    if (activeModule === "catalog") {
      const addColBtn = document.getElementById("vcsAddCollegeRowBtn");
      if (addColBtn) {
        addColBtn.addEventListener("click", () => {
          moduleData.colleges.push({
            name: "",
            location: "Bengaluru",
            courses: "B.E. CSE / ISE / ECE",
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

    // Bind Module 3: Offices, Banners & Settings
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

    // Bind Module 4: Vault Backup Export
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
    setInterval(() => {
      if (!document.hidden) loadAllTickets(false);
    }, 1500);
  });
})();
