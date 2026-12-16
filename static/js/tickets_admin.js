(function () {
  if (window.__VCS_ADMIN_TICKET_DESK_LOADED__) return;
  window.__VCS_ADMIN_TICKET_DESK_LOADED__ = true;

  const CHANNEL_NAME = "vcs_tickets_live_sync";
  const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL_NAME) : null;

  let allTickets = [];
  let filterStatus = "ALL";
  let searchQuery = "";
  let showAddForm = false;
  let draftAdminReplies = {};
  let currentRev = 0;
  let lastHash = "";
  let isSyncing = false;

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

  function broadcastSync() {
    try {
      if (bc) bc.postMessage({ type: "tickets_updated", ts: Date.now() });
      localStorage.setItem("vcs_tickets_sync_ping", String(Date.now()));
    } catch (_) {}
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
        const isEditingMeta = activeEl && activeEl.closest("#vcs-admin-ticket-desk") &&
          (activeEl.classList.contains("vcs-adm-date") ||
           activeEl.classList.contains("vcs-adm-slot") ||
           activeEl.classList.contains("vcs-adm-status") ||
           activeEl.id === "vcs-adm-search-inp");

        if ((hash !== lastHash && !isEditingMeta) || forceRender) {
          lastHash = hash;
          allTickets = data.tickets;
          renderDesk();
        }
      }
    } catch (err) {
      console.warn("Admin ticket sync retry:", err);
    } finally {
      isSyncing = false;
    }
  }

  function injectAdminStyles() {
    if (document.getElementById("vcs-admin-ticket-styles")) return;
    const style = document.createElement("style");
    style.id = "vcs-admin-ticket-styles";
    style.textContent = `
      #vcs-admin-ticket-desk {
        margin: 18px auto 26px auto;
        max-width: 1280px;
        background: #0f172a;
        color: #f8fafc;
        border: 1.5px solid rgba(212, 175, 55, 0.55);
        border-radius: 16px;
        padding: 18px 20px;
        box-shadow: 0 18px 45px rgba(0, 0, 0, 0.45);
        font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
        position: relative;
        z-index: 9999;
      }
      .vcs-adm-top {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 12px;
        padding-bottom: 12px;
        border-bottom: 1px solid #1e293b;
        margin-bottom: 14px;
      }
      .vcs-adm-kpis {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .vcs-adm-pill {
        padding: 5px 11px;
        border-radius: 999px;
        font-size: 12px;
        font-weight: 700;
        background: #1e293b;
        border: 1px solid #334155;
        color: #cbd5e1;
        cursor: pointer;
      }
      .vcs-adm-pill.active {
        background: rgba(212, 175, 55, 0.18);
        border-color: #d4af37;
        color: #fde68a;
      }
      .vcs-adm-search {
        background: #1e293b;
        color: #f8fafc;
        border: 1px solid #334155;
        border-radius: 10px;
        padding: 8px 12px;
        font-size: 13px;
        min-width: 240px;
        outline: none;
      }
      .vcs-adm-search:focus { border-color: #d4af37; }
      .vcs-adm-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(380px, 1fr));
        gap: 14px;
      }
      .vcs-adm-card {
        background: #1e293b;
        border: 1px solid #334155;
        border-radius: 12px;
        padding: 14px;
        display: flex;
        flex-direction: column;
        gap: 9px;
      }
      .vcs-adm-card.needs-reply {
        border-color: #f59e0b;
        box-shadow: 0 0 0 1px rgba(245, 158, 11, 0.35);
      }
      .vcs-adm-inp, .vcs-adm-sel {
        background: #0f172a;
        color: #f8fafc;
        border: 1px solid #334155;
        border-radius: 8px;
        padding: 6px 9px;
        font-size: 12.5px;
        width: 100%;
        box-sizing: border-box;
      }
      .vcs-adm-save {
        background: linear-gradient(135deg, #d4af37 0%, #b48a1e 100%);
        color: #0f172a;
        border: none;
        border-radius: 8px;
        padding: 7px 13px;
        font-size: 12.5px;
        font-weight: 800;
        cursor: pointer;
      }
      .vcs-adm-chat-send {
        background: #10b981;
        color: #064e3b;
        border: none;
        border-radius: 8px;
        padding: 7px 13px;
        font-size: 12.5px;
        font-weight: 800;
        cursor: pointer;
        white-space: nowrap;
      }
      .vcs-adm-del {
        background: rgba(239, 68, 68, 0.14);
        color: #fca5a5;
        border: 1px solid rgba(239, 68, 68, 0.4);
        border-radius: 8px;
        padding: 7px 11px;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
      }
    `;
    document.head.appendChild(style);
  }

  function mountContainer() {
    injectAdminStyles();
    let desk = document.getElementById("vcs-admin-ticket-desk");
    if (!desk) {
      desk = document.createElement("section");
      desk.id = "vcs-admin-ticket-desk";
      const anchor = document.querySelector("main, .admin-container, .container, body");
      if (anchor && anchor !== document.body) {
        anchor.prepend(desk);
      } else {
        document.body.prepend(desk);
      }
    }
    return desk;
  }

  function renderAdminThreadHtml(t) {
    const msgs = Array.isArray(t.messages) ? t.messages : [];
    if (msgs.length === 0) {
      return `<div style="font-size:11.5px;color:#64748b;font-style:italic;padding:6px;">No messages yet. Send a live message to the student below.</div>`;
    }
    return msgs.map((m) => {
      const isAdmin = m.sender_role === "admin";
      if (isAdmin) {
        return `
          <div style="display:flex;flex-direction:column;align-items:flex-end;margin-bottom:6px;">
            <div style="max-width:86%;background:rgba(16,185,129,0.18);border:1px solid rgba(16,185,129,0.45);color:#ecfdf5;border-radius:10px 10px 2px 10px;padding:6px 10px;font-size:12px;line-height:1.4;">
              <div>${esc(m.message)}</div>
              <div style="font-size:10px;color:#6ee7b7;margin-top:2px;text-align:right;">Counsellor • ${esc(m.created_at || "")}</div>
            </div>
          </div>
        `;
      }
      return `
        <div style="display:flex;flex-direction:column;align-items:flex-start;margin-bottom:6px;">
          <div style="max-width:86%;background:#1e293b;border:1px solid #475569;color:#f8fafc;border-radius:10px 10px 10px 2px;padding:6px 10px;font-size:12px;line-height:1.4;">
            <div style="font-size:10px;font-weight:800;color:#fde68a;margin-bottom:2px;">${esc(m.sender_name || t.name || "Student")}</div>
            <div>${esc(m.message)}</div>
            <div style="font-size:10px;color:#94a3b8;margin-top:2px;text-align:right;">${esc(m.created_at || "")}</div>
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
        broadcastSync();
        await loadAllTickets(true);
      } else {
        if (inpEl) inpEl.disabled = false;
        if (btnEl) {
          btnEl.disabled = false;
          btnEl.textContent = "Send Reply";
        }
      }
    } catch (_) {
      if (inpEl) inpEl.disabled = false;
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = "Send Reply";
      }
    }
  }

  function renderDesk() {
    const desk = mountContainer();

    // Preserve active admin live reply input focus & cursor across sync ticks
    const activeEl = document.activeElement;
    let focusedReplyTid = null;
    let selStart = null;
    let selEnd = null;
    if (activeEl && activeEl.classList && activeEl.classList.contains("vcs-adm-live-reply-inp")) {
      focusedReplyTid = activeEl.getAttribute("data-ticket-id");
      draftAdminReplies[focusedReplyTid] = activeEl.value;
      selStart = activeEl.selectionStart;
      selEnd = activeEl.selectionEnd;
    }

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

    const statuses = ["ALL", "NEEDS_REPLY", "Pending", "Confirmed", "Rescheduled", "Completed", "Cancelled"];
    const pillsHtml = statuses.map((st) => {
      const label = st === "ALL" ? "All" : (st === "NEEDS_REPLY" ? "Needs Reply" : st);
      return `
        <button type="button" class="vcs-adm-pill ${filterStatus === st ? "active" : ""}" data-filter-st="${st}">
          ${label} (${counts[st] || 0})
        </button>
      `;
    }).join("");

    const addFormHtml = showAddForm ? `
      <div style="background:#1e293b;border:1px solid #d4af37;border-radius:12px;padding:14px;margin-bottom:14px;">
        <div style="font-size:13.5px;font-weight:800;color:#fde68a;margin-bottom:10px;">+ Create Ticket for Student Mobile Number</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin-bottom:8px;">
          <input id="vcsAdmNewMobile" class="vcs-adm-inp" type="tel" placeholder="10-Digit Mobile *" />
          <input id="vcsAdmNewName" class="vcs-adm-inp" type="text" placeholder="Student Name *" />
          <select id="vcsAdmNewBranch" class="vcs-adm-sel">
            <option value="Jayanagar (Near Metro Station)">Jayanagar Office</option>
            <option value="Sanjaynagar Office">Sanjaynagar Office</option>
            <option value="Online 1-to-1 Call">Online 1-to-1 Call</option>
          </select>
          <input id="vcsAdmNewCollege" class="vcs-adm-inp" type="text" placeholder="College (e.g. BMSIT, RVCE)" />
          <input id="vcsAdmNewCourse" class="vcs-adm-inp" type="text" placeholder="Course (e.g. CSE)" />
          <input id="vcsAdmNewDate" class="vcs-adm-inp" type="date" />
          <input id="vcsAdmNewSlot" class="vcs-adm-inp" type="text" placeholder="Time Slot (e.g. 11:30 AM)" />
        </div>
        <div style="display:flex;gap:8px;">
          <input id="vcsAdmNewNotes" class="vcs-adm-inp" type="text" placeholder="Initial notes / counselling details..." />
          <button type="button" id="vcsAdmCreateSubmit" class="vcs-adm-save" style="white-space:nowrap;">Create &amp; Sync</button>
        </div>
      </div>
    ` : "";

    const cardsHtml = filtered.length === 0
      ? `<div style="grid-column:1/-1;text-align:center;padding:24px;color:#94a3b8;background:#1e293b;border-radius:12px;">No tickets match the current filter.</div>`
      : filtered.map((t) => {
          const isClientWaiting = t.last_sender === "client" && !["Completed", "Cancelled"].includes(t.status);
          const draftMsg = draftAdminReplies[String(t.id)] || "";
          return `
            <div class="vcs-adm-card ${isClientWaiting ? "needs-reply" : ""}" data-ticket-id="${esc(t.id)}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <span style="font-weight:800;color:#fde68a;font-size:14px;">${esc(t.ticket_code)}</span>
                  <span style="font-size:13px;font-weight:700;">${esc(t.name)}</span>
                  ${t.verified ? `<span style="font-size:10px;color:#6ee7b7;" title="SHA-256 Verified">🔒</span>` : ""}
                  ${isClientWaiting ? `<span style="font-size:10px;font-weight:800;color:#fef3c7;background:rgba(245,158,11,0.22);border:1px solid #f59e0b;padding:2px 7px;border-radius:999px;">● Client Replied</span>` : ""}
                </div>
                <a href="tel:+91${esc(t.mobile)}" style="font-size:12px;font-weight:800;color:#6ee7b7;text-decoration:none;background:rgba(16,185,129,0.12);padding:3px 9px;border-radius:999px;">
                  📱 +91 ${esc(t.mobile)}
                </a>
              </div>

              <div style="font-size:12px;color:#cbd5e1;">
                <strong>Branch:</strong> ${esc(t.branch)} &nbsp;|&nbsp;
                <strong>College:</strong> ${esc(t.college || "Any")} (${esc(t.course || "General")})
              </div>

              <div style="background:#0f172a;border:1px solid #334155;border-radius:10px;padding:8px 10px;">
                <div style="font-size:10.5px;font-weight:700;color:#94a3b8;margin-bottom:6px;display:flex;justify-content:space-between;">
                  <span>LIVE TWO-WAY CONVERSATION</span>
                  <span style="color:#6ee7b7;">● Synced to User</span>
                </div>
                <div class="vcs-adm-thread-scroll" style="max-height:190px;overflow-y:auto;padding-right:2px;margin-bottom:8px;">
                  ${renderAdminThreadHtml(t)}
                </div>
                <div style="display:flex;gap:6px;">
                  <input
                    type="text"
                    class="vcs-adm-inp vcs-adm-live-reply-inp"
                    data-ticket-id="${esc(t.id)}"
                    value="${esc(draftMsg)}"
                    placeholder="Reply live to student (press Enter to send)..."
                  />
                  <button type="button" class="vcs-adm-chat-send" data-ticket-id="${esc(t.id)}">Send Reply</button>
                </div>
              </div>

              <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;">
                <div>
                  <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:2px;">STATUS</label>
                  <select class="vcs-adm-sel vcs-adm-status">
                    ${["Pending", "Confirmed", "Rescheduled", "Completed", "Cancelled"].map((s) =>
                      `<option value="${s}" ${t.status === s ? "selected" : ""}>${s}</option>`
                    ).join("")}
                  </select>
                </div>
                <div>
                  <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:2px;">DATE</label>
                  <input class="vcs-adm-inp vcs-adm-date" type="date" value="${esc(t.visit_date || "")}" />
                </div>
                <div>
                  <label style="font-size:10.5px;color:#94a3b8;display:block;margin-bottom:2px;">TIME SLOT</label>
                  <input class="vcs-adm-inp vcs-adm-slot" type="text" value="${esc(t.visit_slot || "")}" placeholder="e.g. 11:00 AM" />
                </div>
              </div>

              <div style="display:flex;justify-content:space-between;align-items:center;margin-top:2px;">
                <span style="font-size:11px;color:#64748b;">${esc(t.updated_at || t.created_at)}</span>
                <div style="display:flex;gap:6px;">
                  <button type="button" class="vcs-adm-del">Delete</button>
                  <button type="button" class="vcs-adm-save">Update Slot / Status</button>
                </div>
              </div>
            </div>
          `;
        }).join("");

    desk.innerHTML = `
      <div class="vcs-adm-top">
        <div>
          <div style="font-size:16px;font-weight:800;color:#fde68a;display:flex;align-items:center;gap:8px;">
            <span>🔒 E2E Two-Way Live Ticketing &amp; Office-Visit Queue</span>
          </div>
          <div style="font-size:12px;color:#94a3b8;margin-top:2px;">
            Real-time bidirectional chat &amp; status sync between Student Dashboard and Admin Desk.
          </div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <input id="vcs-adm-search-inp" class="vcs-adm-search" type="search" value="${esc(searchQuery)}" placeholder="Search mobile, name, ticket ID..." />
          <button type="button" class="vcs-adm-save" id="vcs-adm-toggle-add">+ New Ticket</button>
          <button type="button" class="vcs-adm-pill" id="vcs-adm-refresh-btn">↻ Sync</button>
        </div>
      </div>

      ${addFormHtml}
      <div class="vcs-adm-kpis" style="margin-bottom:14px;">${pillsHtml}</div>
      <div class="vcs-adm-grid">${cardsHtml}</div>
    `;

    desk.querySelectorAll(".vcs-adm-thread-scroll").forEach((box) => {
      box.scrollTop = box.scrollHeight;
    });

    const sInp = document.getElementById("vcs-adm-search-inp");
    if (sInp) {
      sInp.addEventListener("input", (e) => {
        searchQuery = e.target.value;
        renderDesk();
        const restored = document.getElementById("vcs-adm-search-inp");
        if (restored) {
          restored.focus();
          restored.setSelectionRange(restored.value.length, restored.value.length);
        }
      });
    }

    document.getElementById("vcs-adm-toggle-add").addEventListener("click", () => {
      showAddForm = !showAddForm;
      renderDesk();
    });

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
        if (res.ok) {
          showAddForm = false;
          broadcastSync();
          await loadAllTickets(true);
        } else {
          createSubmit.disabled = false;
          createSubmit.textContent = "Create & Sync";
        }
      });
    }

    document.getElementById("vcs-adm-refresh-btn").addEventListener("click", () => loadAllTickets(true));

    desk.querySelectorAll("[data-filter-st]").forEach((btn) => {
      btn.addEventListener("click", () => {
        filterStatus = btn.getAttribute("data-filter-st");
        renderDesk();
      });
    });

    // Bind live admin chat inputs & send buttons
    desk.querySelectorAll(".vcs-adm-live-reply-inp").forEach((inp) => {
      const tid = inp.getAttribute("data-ticket-id");
      inp.addEventListener("input", () => {
        draftAdminReplies[tid] = inp.value;
      });
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          const btn = desk.querySelector(`.vcs-adm-chat-send[data-ticket-id="${tid}"]`);
          sendAdminLiveReply(tid, inp, btn);
        }
      });
    });

    desk.querySelectorAll(".vcs-adm-chat-send").forEach((btn) => {
      const tid = btn.getAttribute("data-ticket-id");
      btn.addEventListener("click", () => {
        const inp = desk.querySelector(`.vcs-adm-live-reply-inp[data-ticket-id="${tid}"]`);
        sendAdminLiveReply(tid, inp, btn);
      });
    });

    desk.querySelectorAll(".vcs-adm-card").forEach((card) => {
      const tid = card.getAttribute("data-ticket-id");
      const saveBtn = card.querySelector(".vcs-adm-save");
      const delBtn = card.querySelector(".vcs-adm-del");

      saveBtn.addEventListener("click", async () => {
        saveBtn.disabled = true;
        saveBtn.textContent = "Syncing...";
        const pendingReply = (draftAdminReplies[tid] || "").trim();
        const payload = {
          id: tid,
          status: card.querySelector(".vcs-adm-status").value,
          visit_date: card.querySelector(".vcs-adm-date").value,
          visit_slot: card.querySelector(".vcs-adm-slot").value.trim()
        };
        if (pendingReply) {
          payload.admin_reply = pendingReply;
        }
        await fetch("/api/tickets/update", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": getAdminCsrf()
          },
          body: JSON.stringify(payload)
        });
        delete draftAdminReplies[tid];
        broadcastSync();
        await loadAllTickets(true);
      });

      delBtn.addEventListener("click", async () => {
        delBtn.disabled = true;
        await fetch("/api/tickets/delete", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": getAdminCsrf()
          },
          body: JSON.stringify({ id: tid })
        });
        delete draftAdminReplies[tid];
        broadcastSync();
        await loadAllTickets(true);
      });
    });

    if (focusedReplyTid) {
      const restored = desk.querySelector(`.vcs-adm-live-reply-inp[data-ticket-id="${focusedReplyTid}"]`);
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
    setInterval(() => {
      if (!document.hidden) loadAllTickets(false);
    }, 1500);
  });
})();
