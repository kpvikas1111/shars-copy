(function () {
  if (window.__VCS_USER_TICKET_WIDGET_LOADED__) return;
  window.__VCS_USER_TICKET_WIDGET_LOADED__ = true;

  const STORAGE_MOBILE_KEY = "vcs_verified_mobile";
  const STORAGE_NAME_KEY = "vcs_verified_name";
  const CHANNEL_NAME = "vcs_tickets_live_sync";

  let verifiedMobile = (localStorage.getItem(STORAGE_MOBILE_KEY) || "").replace(/\D/g, "").slice(-10);
  let verifiedName = localStorage.getItem(STORAGE_NAME_KEY) || "";
  let userTickets = [];
  let activeTab = "list";
  let pollTimer = null;
  let lastSnapshotHash = "";

  const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL_NAME) : null;

  function normalizeMobile(val) {
    let d = String(val || "").replace(/\D/g, "");
    if (d.length > 10 && d.startsWith("91")) d = d.slice(-10);
    if (d.length > 10 && d.startsWith("0")) d = d.slice(-10);
    return d;
  }

  function isValidMobile(val) {
    return /^[6-9]\d{9}$/.test(normalizeMobile(val));
  }

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function statusBadgeStyle(status) {
    const s = String(status || "Pending").toLowerCase();
    if (s === "confirmed") return "background:#064e3b;color:#6ee7b7;border:1px solid #10b981;";
    if (s === "rescheduled") return "background:#1e3a8a;color:#93c5fd;border:1px solid #3b82f6;";
    if (s === "completed") return "background:#1f2937;color:#d1d5db;border:1px solid #6b7280;";
    if (s === "cancelled") return "background:#7f1d1d;color:#fca5a5;border:1px solid #ef4444;";
    return "background:#78350f;color:#fcd34d;border:1px solid #f59e0b;";
  }

  function broadcastSync() {
    try {
      if (bc) bc.postMessage({ type: "tickets_updated", ts: Date.now(), mobile: verifiedMobile });
      localStorage.setItem("vcs_tickets_sync_ping", String(Date.now()));
    } catch (_) {}
  }

  async function fetchUserTickets(silent) {
    if (!isValidMobile(verifiedMobile)) return;
    try {
      const res = await fetch("/api/tickets?mobile=" + encodeURIComponent(verifiedMobile) + "&_t=" + Date.now(), {
        cache: "no-store"
      });
      const data = await res.json();
      if (data && data.ok && Array.isArray(data.tickets)) {
        const hash = JSON.stringify(data.tickets);
        if (hash !== lastSnapshotHash || !silent) {
          lastSnapshotHash = hash;
          userTickets = data.tickets;
          if (!verifiedName && userTickets.length > 0 && userTickets[0].name) {
            verifiedName = userTickets[0].name;
            localStorage.setItem(STORAGE_NAME_KEY, verifiedName);
          }
          updateFloatingBadge();
          renderModalBody();
        }
      }
    } catch (err) {
      if (!silent) console.warn("Ticket sync retry:", err);
    }
  }

  function updateFloatingBadge() {
    const badge = document.getElementById("vcs-fab-ticket-count");
    if (!badge) return;
    if (isValidMobile(verifiedMobile) && userTickets.length > 0) {
      badge.textContent = String(userTickets.length);
      badge.style.display = "inline-flex";
    } else {
      badge.style.display = "none";
    }
  }

  function injectStyles() {
    if (document.getElementById("vcs-user-ticket-styles")) return;
    const style = document.createElement("style");
    style.id = "vcs-user-ticket-styles";
    style.textContent = `
      #vcs-ticket-fab {
        position: fixed;
        right: 20px;
        bottom: 22px;
        z-index: 2147483000;
        display: inline-flex;
        align-items: center;
        gap: 9px;
        background: linear-gradient(135deg, #111827 0%, #1e293b 100%);
        color: #f8fafc;
        border: 1.5px solid #d4af37;
        border-radius: 999px;
        padding: 11px 18px;
        font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
        font-size: 13.5px;
        font-weight: 700;
        letter-spacing: 0.2px;
        cursor: pointer;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35), 0 0 0 1px rgba(212, 175, 55, 0.25);
        transition: transform 0.18s ease, box-shadow 0.18s ease;
      }
      #vcs-ticket-fab:hover {
        transform: translateY(-2px);
        box-shadow: 0 14px 32px rgba(0, 0, 0, 0.45), 0 0 0 2px rgba(212, 175, 55, 0.45);
      }
      #vcs-fab-ticket-count {
        display: none;
        align-items: center;
        justify-content: center;
        min-width: 20px;
        height: 20px;
        padding: 0 6px;
        border-radius: 999px;
        background: #d4af37;
        color: #0f172a;
        font-size: 11px;
        font-weight: 800;
      }
      #vcs-ticket-backdrop {
        position: fixed;
        inset: 0;
        z-index: 2147483500;
        background: rgba(2, 6, 23, 0.72);
        backdrop-filter: blur(5px);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 16px;
        font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      }
      #vcs-ticket-backdrop.open { display: flex; }
      #vcs-ticket-dialog {
        width: 100%;
        max-width: 660px;
        max-height: 90vh;
        background: #0f172a;
        color: #f8fafc;
        border: 1.5px solid rgba(212, 175, 55, 0.55);
        border-radius: 16px;
        box-shadow: 0 25px 60px rgba(0, 0, 0, 0.65);
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }
      .vcs-tk-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 15px 20px;
        background: linear-gradient(90deg, #0f172a 0%, #1e293b 100%);
        border-bottom: 1px solid rgba(212, 175, 55, 0.25);
      }
      .vcs-tk-title {
        font-size: 16px;
        font-weight: 800;
        color: #f8fafc;
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .vcs-tk-close {
        background: rgba(255,255,255,0.08);
        border: 1px solid rgba(255,255,255,0.15);
        color: #e2e8f0;
        width: 32px;
        height: 32px;
        border-radius: 8px;
        font-size: 18px;
        cursor: pointer;
      }
      .vcs-tk-close:hover { background: rgba(239, 68, 68, 0.25); border-color: #ef4444; }
      #vcs-tk-body {
        padding: 18px 20px;
        overflow-y: auto;
        flex: 1;
      }
      .vcs-tk-input, .vcs-tk-select, .vcs-tk-textarea {
        width: 100%;
        box-sizing: border-box;
        background: #1e293b;
        color: #f8fafc;
        border: 1px solid #334155;
        border-radius: 10px;
        padding: 10px 12px;
        font-size: 14px;
        outline: none;
        transition: border-color 0.15s;
      }
      .vcs-tk-input:focus, .vcs-tk-select:focus, .vcs-tk-textarea:focus {
        border-color: #d4af37;
      }
      .vcs-tk-btn-gold {
        background: linear-gradient(135deg, #d4af37 0%, #b48a1e 100%);
        color: #0f172a;
        border: none;
        border-radius: 10px;
        padding: 11px 18px;
        font-size: 14px;
        font-weight: 800;
        cursor: pointer;
      }
      .vcs-tk-btn-gold:hover { filter: brightness(1.07); }
      .vcs-tk-btn-ghost {
        background: #1e293b;
        color: #cbd5e1;
        border: 1px solid #334155;
        border-radius: 8px;
        padding: 6px 12px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }
      .vcs-tk-btn-ghost:hover { border-color: #d4af37; color: #fff; }
      .vcs-tk-tabs {
        display: flex;
        gap: 8px;
        margin-bottom: 14px;
        border-bottom: 1px solid #1e293b;
        padding-bottom: 10px;
      }
      .vcs-tk-tab {
        padding: 7px 14px;
        border-radius: 8px;
        border: 1px solid #334155;
        background: #1e293b;
        color: #94a3b8;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
      }
      .vcs-tk-tab.active {
        background: rgba(212, 175, 55, 0.16);
        border-color: #d4af37;
        color: #fde68a;
      }
      .vcs-tk-card {
        background: #1e293b;
        border: 1px solid #334155;
        border-radius: 12px;
        padding: 14px;
        margin-bottom: 12px;
      }
      .vcs-live-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #10b981;
        display: inline-block;
        box-shadow: 0 0 8px #10b981;
      }
      .vcs-grid-2 {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 10px;
      }
      @media (max-width: 560px) {
        .vcs-grid-2 { grid-template-columns: 1fr; }
      }
    `;
    document.head.appendChild(style);
  }

  function ensureShell() {
    injectStyles();
    if (!document.getElementById("vcs-ticket-fab")) {
      const fab = document.createElement("button");
      fab.id = "vcs-ticket-fab";
      fab.type = "button";
      fab.innerHTML = `<span>🎟️ My Tickets / Book Visit</span><span id="vcs-fab-ticket-count">0</span>`;
      fab.addEventListener("click", () => openTicketModal());
      document.body.appendChild(fab);
    }
    if (!document.getElementById("vcs-ticket-backdrop")) {
      const backdrop = document.createElement("div");
      backdrop.id = "vcs-ticket-backdrop";
      backdrop.innerHTML = `
        <div id="vcs-ticket-dialog" role="dialog" aria-modal="true">
          <div class="vcs-tk-header">
            <div class="vcs-tk-title">
              <span>🎟️ Vasista Ticket &amp; 1-to-1 Counselling Desk</span>
            </div>
            <button type="button" class="vcs-tk-close" id="vcs-tk-close-btn" title="Close">&times;</button>
          </div>
          <div id="vcs-tk-body"></div>
        </div>
      `;
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) closeTicketModal();
      });
      document.body.appendChild(backdrop);
      document.getElementById("vcs-tk-close-btn").addEventListener("click", closeTicketModal);
    }
  }

  function openTicketModal(defaultTab) {
    ensureShell();
    if (defaultTab) activeTab = defaultTab;
    const backdrop = document.getElementById("vcs-ticket-backdrop");
    backdrop.classList.add("open");
    renderModalBody();
    if (isValidMobile(verifiedMobile)) {
      fetchUserTickets(false);
    }
  }

  function closeTicketModal() {
    const backdrop = document.getElementById("vcs-ticket-backdrop");
    if (backdrop) backdrop.classList.remove("open");
  }

  function renderModalBody() {
    const body = document.getElementById("vcs-tk-body");
    if (!body) return;

    // Gate: Require 10-digit Mobile Number first
    if (!isValidMobile(verifiedMobile)) {
      body.innerHTML = `
        <div style="padding:12px 4px;">
          <div style="background:rgba(212,175,55,0.1);border:1px solid rgba(212,175,55,0.35);border-radius:12px;padding:16px;margin-bottom:16px;">
            <div style="font-size:15px;font-weight:800;color:#fde68a;margin-bottom:6px;">Enter Your Mobile Number to Open Tickets</div>
            <div style="font-size:13px;color:#cbd5e1;line-height:1.45;">
              View your live office-visit tickets, check counsellor confirmations, or raise a new 1-to-1 admission ticket synced directly with our Admin Desk.
            </div>
          </div>
          <form id="vcs-mobile-gate-form">
            <label style="display:block;font-size:12px;font-weight:700;color:#94a3b8;margin-bottom:6px;">MOBILE NUMBER (10 DIGITS) *</label>
            <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px;">
              <span style="background:#1e293b;border:1px solid #334155;border-radius:10px;padding:10px 12px;font-size:14px;font-weight:700;color:#d4af37;">+91</span>
              <input id="vcs-gate-mobile-input" class="vcs-tk-input" type="tel" inputmode="numeric" maxlength="14" placeholder="e.g. 8431825871" required />
            </div>
            <div id="vcs-gate-error" style="color:#fca5a5;font-size:12.5px;min-height:18px;margin-bottom:10px;"></div>
            <button type="submit" class="vcs-tk-btn-gold" style="width:100%;">Access My Tickets &amp; Book Visit →</button>
          </form>
        </div>
      `;

      const form = document.getElementById("vcs-mobile-gate-form");
      const inp = document.getElementById("vcs-gate-mobile-input");
      setTimeout(() => inp && inp.focus(), 50);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const errBox = document.getElementById("vcs-gate-error");
        const norm = normalizeMobile(inp.value);
        if (!isValidMobile(norm)) {
          errBox.textContent = "Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.";
          return;
        }
        verifiedMobile = norm;
        localStorage.setItem(STORAGE_MOBILE_KEY, verifiedMobile);
        lastSnapshotHash = "";
        await fetchUserTickets(false);
        activeTab = userTickets.length > 0 ? "list" : "new";
        renderModalBody();
      });
      return;
    }

    // Unlocked View: Live Synced User Ticket Dashboard
    const ticketsHtml = userTickets.length === 0
      ? `<div style="text-align:center;padding:28px 14px;background:#1e293b;border-radius:12px;border:1px dashed #334155;">
           <div style="font-size:15px;font-weight:700;color:#e2e8f0;margin-bottom:6px;">No tickets found for +91 ${esc(verifiedMobile)}</div>
           <div style="font-size:13px;color:#94a3b8;margin-bottom:14px;">Book an office visit or 1-to-1 admission counselling slot now.</div>
           <button type="button" class="vcs-tk-btn-gold" id="vcs-empty-new-btn">+ Create First Ticket</button>
         </div>`
      : userTickets.map((t) => {
          const replyBlock = t.admin_reply
            ? `<div style="margin-top:10px;padding:10px 12px;border-radius:8px;background:rgba(16,185,129,0.12);border-left:3px solid #10b981;">
                 <div style="font-size:11px;font-weight:800;color:#6ee7b7;text-transform:uppercase;margin-bottom:3px;">Admin / Counsellor Update</div>
                 <div style="font-size:13px;color:#ecfdf5;line-height:1.4;">${esc(t.admin_reply)}</div>
               </div>`
            : `<div style="margin-top:8px;font-size:12px;color:#94a3b8;font-style:italic;">Awaiting counsellor confirmation — updates appear here automatically.</div>`;

          return `
            <div class="vcs-tk-card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
                <div style="display:flex;align-items:center;gap:8px;">
                  <span style="font-weight:800;color:#fde68a;font-size:14px;">${esc(t.ticket_code)}</span>
                  <span style="font-size:12px;color:#cbd5e1;">• ${esc(t.name)}</span>
                </div>
                <span style="padding:3px 10px;border-radius:999px;font-size:11.5px;font-weight:800;${statusBadgeStyle(t.status)}">${esc(t.status)}</span>
              </div>
              <div style="font-size:12.5px;color:#cbd5e1;display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                <div><strong style="color:#94a3b8;">Branch:</strong> ${esc(t.branch || "Jayanagar")}</div>
                <div><strong style="color:#94a3b8;">Slot:</strong> ${esc(t.visit_date || "Flexible")} ${esc(t.visit_slot || "")}</div>
                ${t.college ? `<div><strong style="color:#94a3b8;">College:</strong> ${esc(t.college)}</div>` : ""}
                ${t.course ? `<div><strong style="color:#94a3b8;">Course:</strong> ${esc(t.course)}</div>` : ""}
              </div>
              ${t.notes ? `<div style="margin-top:8px;font-size:12.5px;color:#e2e8f0;background:#0f172a;padding:8px 10px;border-radius:8px;"><strong>Query:</strong> ${esc(t.notes)}</div>` : ""}
              ${replyBlock}
              <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#64748b;">
                <span>Updated: ${esc(t.updated_at || t.created_at)}</span>
                ${t.status !== "Cancelled" && t.status !== "Completed"
                  ? `<button type="button" class="vcs-tk-btn-ghost vcs-user-cancel-btn" data-id="${esc(t.id)}" style="color:#fca5a5;border-color:rgba(239,68,68,0.4);">Cancel Ticket</button>`
                  : ""}
              </div>
            </div>
          `;
        }).join("");

    const newFormHtml = `
      <form id="vcs-new-ticket-form">
        <div class="vcs-grid-2" style="margin-bottom:10px;">
          <div>
            <label style="display:block;font-size:11.5px;font-weight:700;color:#94a3b8;margin-bottom:4px;">STUDENT NAME *</label>
            <input id="vcs-f-name" class="vcs-tk-input" type="text" value="${esc(verifiedName)}" placeholder="Enter full name" required />
          </div>
          <div>
            <label style="display:block;font-size:11.5px;font-weight:700;color:#94a3b8;margin-bottom:4px;">OFFICE / MODE *</label>
            <select id="vcs-f-branch" class="vcs-tk-select">
              <option value="Jayanagar (Near Metro Station)">Jayanagar Office (Near Metro Station)</option>
              <option value="Sanjaynagar Office">Sanjaynagar Office</option>
              <option value="Online 1-to-1 Video / Call">Online 1-to-1 Video / Call</option>
            </select>
          </div>
        </div>
        <div class="vcs-grid-2" style="margin-bottom:10px;">
          <div>
            <label style="display:block;font-size:11.5px;font-weight:700;color:#94a3b8;margin-bottom:4px;">PREFERRED COLLEGE</label>
            <input id="vcs-f-college" class="vcs-tk-input" type="text" placeholder="e.g. RVCE, BMSCE, MSRIT, PESU..." />
          </div>
          <div>
            <label style="display:block;font-size:11.5px;font-weight:700;color:#94a3b8;margin-bottom:4px;">COURSE / BRANCH</label>
            <input id="vcs-f-course" class="vcs-tk-input" type="text" placeholder="e.g. B.E. CSE, AI & ML, ECE..." />
          </div>
        </div>
        <div class="vcs-grid-2" style="margin-bottom:10px;">
          <div>
            <label style="display:block;font-size:11.5px;font-weight:700;color:#94a3b8;margin-bottom:4px;">PREFERRED DATE</label>
            <input id="vcs-f-date" class="vcs-tk-input" type="date" />
          </div>
          <div>
            <label style="display:block;font-size:11.5px;font-weight:700;color:#94a3b8;margin-bottom:4px;">TIME SLOT</label>
            <select id="vcs-f-slot" class="vcs-tk-select">
              <option value="10:30 AM - 12:00 PM">10:30 AM - 12:00 PM</option>
              <option value="12:00 PM - 02:00 PM">12:00 PM - 02:00 PM</option>
              <option value="02:30 PM - 04:30 PM">02:30 PM - 04:30 PM</option>
              <option value="04:30 PM - 06:30 PM">04:30 PM - 06:30 PM</option>
            </select>
          </div>
        </div>
        <div style="margin-bottom:12px;">
          <label style="display:block;font-size:11.5px;font-weight:700;color:#94a3b8;margin-bottom:4px;">QUERY / FEE PACKAGE NOTES</label>
          <textarea id="vcs-f-notes" class="vcs-tk-textarea" rows="2" placeholder="Mention quota query, rank, or preferred fee discussion..."></textarea>
        </div>
        <div id="vcs-form-msg" style="font-size:12.5px;min-height:18px;margin-bottom:8px;color:#fca5a5;"></div>
        <button type="submit" class="vcs-tk-btn-gold" style="width:100%;">Submit Ticket &amp; Sync Now</button>
      </form>
    `;

    body.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;background:#1e293b;padding:10px 14px;border-radius:10px;margin-bottom:12px;border:1px solid #334155;">
        <div style="display:flex;align-items:center;gap:8px;font-size:13px;">
          <span class="vcs-live-dot"></span>
          <span>Mobile: <strong style="color:#fde68a;">+91 ${esc(verifiedMobile)}</strong></span>
          <span style="font-size:11px;color:#6ee7b7;background:rgba(16,185,129,0.12);padding:2px 7px;border-radius:999px;">Live Synced</span>
        </div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="vcs-tk-btn-ghost" id="vcs-refresh-now-btn">↻ Refresh</button>
          <button type="button" class="vcs-tk-btn-ghost" id="vcs-switch-mobile-btn">Switch Number</button>
        </div>
      </div>

      <div class="vcs-tk-tabs">
        <button type="button" class="vcs-tk-tab ${activeTab === "list" ? "active" : ""}" id="vcs-tab-list">My Tickets (${userTickets.length})</button>
        <button type="button" class="vcs-tk-tab ${activeTab === "new" ? "active" : ""}" id="vcs-tab-new">+ Book Visit / New Ticket</button>
      </div>

      ${activeTab === "list" ? ticketsHtml : newFormHtml}
    `;

    document.getElementById("vcs-refresh-now-btn").addEventListener("click", () => fetchUserTickets(false));
    document.getElementById("vcs-switch-mobile-btn").addEventListener("click", () => {
      verifiedMobile = "";
      userTickets = [];
      lastSnapshotHash = "";
      localStorage.removeItem(STORAGE_MOBILE_KEY);
      updateFloatingBadge();
      renderModalBody();
    });
    document.getElementById("vcs-tab-list").addEventListener("click", () => {
      activeTab = "list";
      renderModalBody();
    });
    document.getElementById("vcs-tab-new").addEventListener("click", () => {
      activeTab = "new";
      renderModalBody();
    });

    const emptyNewBtn = document.getElementById("vcs-empty-new-btn");
    if (emptyNewBtn) {
      emptyNewBtn.addEventListener("click", () => {
        activeTab = "new";
        renderModalBody();
      });
    }

    document.querySelectorAll(".vcs-user-cancel-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const tid = btn.getAttribute("data-id");
        btn.disabled = true;
        btn.textContent = "Cancelling...";
        await fetch("/api/tickets/update", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: tid, status: "Cancelled" })
        });
        broadcastSync();
        await fetchUserTickets(false);
      });
    });

    const newForm = document.getElementById("vcs-new-ticket-form");
    if (newForm) {
      newForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const msgEl = document.getElementById("vcs-form-msg");
        const nameVal = document.getElementById("vcs-f-name").value.trim();
        verifiedName = nameVal;
        localStorage.setItem(STORAGE_NAME_KEY, verifiedName);

        const payload = {
          mobile: verifiedMobile,
          name: nameVal,
          branch: document.getElementById("vcs-f-branch").value,
          college: document.getElementById("vcs-f-college").value.trim(),
          course: document.getElementById("vcs-f-course").value.trim(),
          visit_date: document.getElementById("vcs-f-date").value,
          visit_slot: document.getElementById("vcs-f-slot").value,
          notes: document.getElementById("vcs-f-notes").value.trim()
        };

        try {
          const res = await fetch("/api/tickets", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            msgEl.textContent = (data && data.error) || "Could not create ticket.";
            return;
          }
          broadcastSync();
          activeTab = "list";
          lastSnapshotHash = "";
          await fetchUserTickets(false);
        } catch (err) {
          msgEl.textContent = "Network error while creating ticket.";
        }
      });
    }
  }

  // Intercept any existing ticket/visit buttons on the shars theme
  document.addEventListener("click", (e) => {
    const trigger = e.target.closest("[data-open-ticket], #openTicketBtn, .open-ticket-btn, a[href='#tickets']");
    if (trigger) {
      e.preventDefault();
      openTicketModal();
    }
  });

  // Cross-tab instant sync listener (when Admin Panel updates a ticket in another tab)
  if (bc) {
    bc.onmessage = (ev) => {
      if (ev && ev.data && ev.data.type === "tickets_updated") {
        fetchUserTickets(true);
      }
    };
  }
  window.addEventListener("storage", (e) => {
    if (e.key === "vcs_tickets_sync_ping") {
      fetchUserTickets(true);
    }
  });

  window.openVcsTicketModal = openTicketModal;

  window.addEventListener("DOMContentLoaded", () => {
    ensureShell();
    if (isValidMobile(verifiedMobile)) {
      fetchUserTickets(true);
    }
    pollTimer = setInterval(() => {
      if (!document.hidden && isValidMobile(verifiedMobile)) {
        fetchUserTickets(true);
      }
    }, 4000);
  });
})();
