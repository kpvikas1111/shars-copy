(function () {
  if (window.__VCS_MOBILE_CARD_SYNC_LOADED__) return;
  window.__VCS_MOBILE_CARD_SYNC_LOADED__ = true;

  const STORAGE_MOBILE_KEY = "vcs_active_mobile";
  const CHANNEL_NAME = "vcs_tickets_live_sync";
  const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL_NAME) : null;

  let activeMobile = normalizeMobile(localStorage.getItem(STORAGE_MOBILE_KEY) || "");
  let userCsrfToken = "";
  let currentRev = 0;
  let lastTicketsHash = "";
  let cachedTickets = [];
  let activeFilter = "all";
  let draftReplies = {};
  let isFetching = false;
  let typingTimer = null;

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
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function statusBadge(status) {
    const s = String(status || "Pending").toLowerCase();
    if (s === "confirmed") return "background:#dcfce7;color:#166534;border:1px solid #86efac;";
    if (s === "rescheduled") return "background:#dbeafe;color:#1e40af;border:1px solid #93c5fd;";
    if (s === "completed") return "background:#f3f4f6;color:#374151;border:1px solid #d1d5db;";
    if (s === "cancelled") return "background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;";
    return "background:#fef3c7;color:#92400e;border:1px solid #fcd34d;";
  }

  function broadcastSync() {
    try {
      if (bc) bc.postMessage({ type: "tickets_updated", ts: Date.now(), mobile: activeMobile });
      localStorage.setItem("vcs_tickets_sync_ping", String(Date.now()));
    } catch (_) {}
  }

  function findTicketStatusCard() {
    const headings = document.querySelectorAll("h1, h2, h3, h4");
    for (const h of headings) {
      if (/check your ticket status/i.test(h.textContent || "")) {
        return h.closest("section, article, form, div.card, div[class*='card'], div[class*='ticket'], div");
      }
    }
    return null;
  }

  function ensureCardUI() {
    const card = findTicketStatusCard();
    if (!card) return;

    const oldFab = document.getElementById("vcs-ticket-fab");
    if (oldFab) oldFab.remove();

    for (const p of card.querySelectorAll("p")) {
      if (/Ticket ID/i.test(p.textContent || "") || /4-digit PIN/i.test(p.textContent || "")) {
        p.textContent = "Enter your 10-digit Mobile Number to view your current & past tickets and chat live with our Counsellor Desk.";
      }
    }

    const existingInputs = Array.from(card.querySelectorAll("input"));
    const sampleInputClass = existingInputs.length > 0 ? existingInputs[0].className : "";
    const existingButtons = Array.from(card.querySelectorAll("button, input[type='submit']"));
    const sampleBtn = existingButtons.find((b) => !b.id.startsWith("vcs")) || existingButtons[0];
    const sampleBtnClass = sampleBtn ? sampleBtn.className : "";

    const pinInput = existingInputs.find((inp) =>
      inp.id !== "vcsMobileLookupInput" &&
      (/pin/i.test(inp.name || "") || /pin/i.test(inp.id || "") || /••••/.test(inp.placeholder || "") || inp.type === "password")
    );
    if (pinInput) {
      const pinWrap = pinInput.closest("div") || pinInput.parentElement;
      if (pinWrap && pinWrap !== card) {
        pinWrap.remove();
      } else {
        pinInput.remove();
      }
    }

    let mobileInput = document.getElementById("vcsMobileLookupInput");
    if (!mobileInput) {
      const idInput = Array.from(card.querySelectorAll("input")).find((inp) =>
        /ticket/i.test(inp.name || "") || /ticket/i.test(inp.id || "") || /TKT-/i.test(inp.placeholder || "")
      ) || card.querySelector("input");

      if (idInput) {
        const idWrap = idInput.closest("div") || idInput.parentElement;
        if (idWrap && idWrap !== card) {
          if (idWrap.parentElement) {
            idWrap.parentElement.style.display = "block";
            idWrap.parentElement.style.gridTemplateColumns = "1fr";
          }
          idWrap.style.width = "100%";
          idWrap.innerHTML = `
            <label for="vcsMobileLookupInput" style="display:flex;justify-content:space-between;align-items:center;font-weight:700;margin-bottom:6px;font-size:0.9rem;color:#1f2937;">
              <span>Mobile Number</span>
              <span style="font-size:11px;font-weight:600;color:#059669;">🔒 E2E Live Session</span>
            </label>
            <input
              id="vcsMobileLookupInput"
              name="mobile"
              type="tel"
              inputmode="numeric"
              maxlength="14"
              autocomplete="tel"
              placeholder="Enter 10-digit mobile number (e.g. 8431825871)"
              class="${esc(sampleInputClass)}"
              style="width:100%;box-sizing:border-box;"
            />
          `;
        }
      }
      mobileInput = document.getElementById("vcsMobileLookupInput");
    }

    if (mobileInput && !mobileInput.dataset.vcsBound) {
      mobileInput.dataset.vcsBound = "1";
      if (activeMobile && !mobileInput.value) {
        mobileInput.value = activeMobile;
      }

      mobileInput.addEventListener("input", () => {
        clearTimeout(typingTimer);
        const norm = normalizeMobile(mobileInput.value);
        if (isValidMobile(norm) && norm !== activeMobile) {
          typingTimer = setTimeout(() => handleLookupSubmit(), 250);
        }
      });

      mobileInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          handleLookupSubmit();
        }
      });
    }

    let viewBtn = document.getElementById("vcsViewTicketsBtn");
    if (!viewBtn) {
      Array.from(card.querySelectorAll("button, input[type='submit']")).forEach((b) => {
        if (/view ticket updates/i.test(b.textContent || b.value || "") && b.id !== "vcsViewTicketsBtn") {
          b.remove();
        }
      });

      viewBtn = document.createElement("button");
      viewBtn.id = "vcsViewTicketsBtn";
      viewBtn.type = "button";
      viewBtn.textContent = "View Ticket Updates";
      if (sampleBtnClass) {
        viewBtn.className = sampleBtnClass;
      }
      viewBtn.style.cssText = "display:block;width:100%;margin-top:12px;padding:12px 18px;border-radius:10px;border:1.5px solid #1c1917;background:#ffffff;color:#1c1917;font-weight:700;font-size:15px;cursor:pointer;transition:all 0.15s ease;";
      viewBtn.addEventListener("mouseenter", () => {
        viewBtn.style.background = "#1c1917";
        viewBtn.style.color = "#ffffff";
      });
      viewBtn.addEventListener("mouseleave", () => {
        viewBtn.style.background = "#ffffff";
        viewBtn.style.color = "#1c1917";
      });
      viewBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        handleLookupSubmit();
      });

      const inputContainer = mobileInput ? (mobileInput.closest("div") || mobileInput.parentElement) : card;
      inputContainer.insertAdjacentElement("afterend", viewBtn);
    }

    if (!document.getElementById("vcsMobileTicketResults")) {
      const resultsBox = document.createElement("div");
      resultsBox.id = "vcsMobileTicketResults";
      resultsBox.style.marginTop = "16px";
      viewBtn.insertAdjacentElement("afterend", resultsBox);
      if (cachedTickets.length > 0 && isValidMobile(activeMobile)) {
        renderTicketList(cachedTickets);
      }
    }

    const parentForm = card.closest("form") || card.querySelector("form");
    if (parentForm && !parentForm.dataset.vcsFormBound) {
      parentForm.dataset.vcsFormBound = "1";
      parentForm.addEventListener("submit", (e) => {
        if (document.activeElement === mobileInput || card.contains(document.activeElement)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          handleLookupSubmit();
        }
      }, true);
    }
  }

  async function establishSignedMobileSession(mobile) {
    const res = await fetch("/api/tickets/session", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mobile })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error((data && data.error) || "Unable to verify mobile session.");
    }
    userCsrfToken = data.csrf_token || "";
    return data;
  }

  async function handleLookupSubmit() {
    ensureCardUI();
    const mobileInput = document.getElementById("vcsMobileLookupInput");
    const raw = mobileInput ? mobileInput.value : activeMobile;
    const norm = normalizeMobile(raw);

    if (!isValidMobile(norm)) {
      renderMessage("Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9).", true);
      if (mobileInput) mobileInput.focus();
      return;
    }

    activeMobile = norm;
    if (mobileInput) mobileInput.value = activeMobile;
    localStorage.setItem(STORAGE_MOBILE_KEY, activeMobile);
    currentRev = 0;
    lastTicketsHash = "";
    renderMessage("Verifying session & loading live ticket thread for +91 " + activeMobile + "...", false);

    try {
      await establishSignedMobileSession(activeMobile);
      await fetchAndRenderTickets(false);
    } catch (err) {
      renderMessage(err.message || "Session verification failed.", true);
    }
  }

  function renderMessage(msg, isError) {
    ensureCardUI();
    const resultsBox = document.getElementById("vcsMobileTicketResults");
    if (!resultsBox) return;
    resultsBox.innerHTML = `
      <div style="padding:12px 14px;border-radius:10px;font-size:13.5px;line-height:1.45;${
        isError
          ? "background:#fef2f2;color:#991b1b;border:1px solid #fecaca;"
          : "background:#f8fafc;color:#334155;border:1px solid #e2e8f0;"
      }">
        ${esc(msg)}
      </div>
    `;
  }

  async function fetchAndRenderTickets(silent) {
    if (!isValidMobile(activeMobile) || isFetching) return;
    isFetching = true;

    try {
      if (!userCsrfToken) {
        await establishSignedMobileSession(activeMobile);
      }

      const url = "/api/tickets?mobile=" + encodeURIComponent(activeMobile) +
        "&rev=" + encodeURIComponent(currentRev) + "&_t=" + Date.now();
      const res = await fetch(url, {
        credentials: "same-origin",
        cache: "no-store",
        headers: userCsrfToken ? { "X-CSRF-Token": userCsrfToken } : {}
      });

      if (res.status === 401 || res.status === 403) {
        await establishSignedMobileSession(activeMobile);
        isFetching = false;
        return fetchAndRenderTickets(silent);
      }

      const data = await res.json();
      if (!data || !data.ok) {
        if (!silent) renderMessage((data && data.error) || "Unable to fetch tickets.", true);
        return;
      }

      if (typeof data.rev === "number") {
        currentRev = data.rev;
      }

      if (data.unchanged && silent) {
        return;
      }

      const tickets = Array.isArray(data.tickets) ? data.tickets : [];
      cachedTickets = tickets;
      const hash = JSON.stringify(tickets);
      if (hash === lastTicketsHash && silent) return;
      lastTicketsHash = hash;

      renderTicketList(tickets);
    } catch (err) {
      if (!silent) renderMessage("Connection error while checking tickets. Please try again.", true);
    } finally {
      isFetching = false;
    }
  }

  function renderThreadHtml(t) {
    const msgs = Array.isArray(t.messages) ? t.messages : [];
    if (msgs.length === 0) {
      return `<div style="font-size:12px;color:#78716c;font-style:italic;padding:6px 4px;">No messages yet. Send a live message below to connect with our Counsellor Desk.</div>`;
    }
    return msgs.map((m) => {
      const isAdmin = m.sender_role === "admin";
      if (isAdmin) {
        return `
          <div style="display:flex;flex-direction:column;align-items:flex-start;margin-bottom:7px;">
            <div style="max-width:86%;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;border-radius:12px 12px 12px 3px;padding:7px 11px;font-size:12.5px;line-height:1.4;">
              <div style="font-size:10.5px;font-weight:800;color:#047857;margin-bottom:2px;">Counsellor Desk</div>
              <div>${esc(m.message)}</div>
              <div style="font-size:10px;color:#059669;opacity:0.8;margin-top:3px;text-align:right;">${esc(m.created_at || "")}</div>
            </div>
          </div>
        `;
      }
      return `
        <div style="display:flex;flex-direction:column;align-items:flex-end;margin-bottom:7px;">
          <div style="max-width:86%;background:#1c1917;color:#ffffff;border-radius:12px 12px 3px 12px;padding:7px 11px;font-size:12.5px;line-height:1.4;">
            <div>${esc(m.message)}</div>
            <div style="font-size:10px;color:#d6d3d1;margin-top:3px;text-align:right;">You • ${esc(m.created_at || "")}</div>
          </div>
        </div>
      `;
    }).join("");
  }

  async function sendClientReply(ticketId, inputEl, sendBtn) {
    const text = (inputEl ? inputEl.value : draftReplies[ticketId] || "").trim();
    if (!text) return;

    if (inputEl) inputEl.disabled = true;
    if (sendBtn) {
      sendBtn.disabled = true;
      sendBtn.textContent = "Sending...";
    }

    try {
      const res = await fetch("/api/tickets/reply", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": userCsrfToken
        },
        body: JSON.stringify({ id: ticketId, message: text })
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        delete draftReplies[ticketId];
        if (inputEl) inputEl.value = "";
        broadcastSync();
        currentRev = 0;
        lastTicketsHash = "";
        await fetchAndRenderTickets(false);
      } else {
        if (inputEl) inputEl.disabled = false;
        if (sendBtn) {
          sendBtn.disabled = false;
          sendBtn.textContent = "Send";
        }
        alert((data && data.error) || "Unable to send reply.");
      }
    } catch (_) {
      if (inputEl) inputEl.disabled = false;
      if (sendBtn) {
        sendBtn.disabled = false;
        sendBtn.textContent = "Send";
      }
    }
  }

  function renderTicketList(tickets) {
    ensureCardUI();
    const resultsBox = document.getElementById("vcsMobileTicketResults");
    if (!resultsBox) return;

    // Preserve active reply input focus & cursor position before updating DOM
    const activeEl = document.activeElement;
    let focusedTicketId = null;
    let selStart = null;
    let selEnd = null;
    if (activeEl && activeEl.classList && activeEl.classList.contains("vcs-client-reply-inp")) {
      focusedTicketId = activeEl.getAttribute("data-ticket-id");
      draftReplies[focusedTicketId] = activeEl.value;
      selStart = activeEl.selectionStart;
      selEnd = activeEl.selectionEnd;
    }

    const currentList = tickets.filter((t) => ["Pending", "Confirmed", "Rescheduled"].includes(t.status));
    const oldList = tickets.filter((t) => ["Completed", "Cancelled"].includes(t.status));

    let visibleList = tickets;
    if (activeFilter === "current") visibleList = currentList;
    if (activeFilter === "old") visibleList = oldList;

    if (tickets.length === 0) {
      resultsBox.innerHTML = `
        <div style="padding:16px;border-radius:12px;background:#fafaf9;border:1px dashed #d6d3d1;text-align:center;">
          <div style="font-weight:700;color:#1c1917;font-size:14px;margin-bottom:4px;">
            No old or current tickets found for +91 ${esc(activeMobile)}
          </div>
          <div style="font-size:13px;color:#57534e;margin-bottom:10px;">
            Raise a 1-to-1 office visit or counselling ticket using this number and chat live with our Counsellor Desk.
          </div>
          <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;">
            <button type="button" id="vcsQuickRaiseToggleBtn" style="background:#1c1917;color:#ffffff;border:none;border-radius:8px;padding:7px 14px;font-size:12.5px;font-weight:700;cursor:pointer;">
              + Book Visit / Create Ticket Now
            </button>
            <button type="button" id="vcsClearSessionBtn" style="background:none;border:1px solid #d6d3d1;color:#57534e;border-radius:8px;padding:7px 12px;font-size:12px;cursor:pointer;">
              Switch Number
            </button>
          </div>
          <div id="vcsQuickRaiseBox" style="display:none;margin-top:12px;text-align:left;"></div>
        </div>
      `;
      bindSessionControls();
      return;
    }

    const itemsHtml = visibleList.length === 0
      ? `<div style="padding:14px;text-align:center;color:#78716c;font-size:13px;background:#fafaf9;border-radius:10px;">No tickets in this tab.</div>`
      : visibleList.map((t) => {
          const isCurrent = ["Pending", "Confirmed", "Rescheduled"].includes(t.status);
          const isCancelled = t.status === "Cancelled";
          const categoryTag = isCurrent
            ? `<span style="font-size:10.5px;font-weight:700;color:#1d4ed8;background:#eff6ff;border:1px solid #bfdbfe;padding:2px 7px;border-radius:999px;">Current</span>`
            : `<span style="font-size:10.5px;font-weight:700;color:#57534e;background:#f5f5f4;border:1px solid #e7e5e4;padding:2px 7px;border-radius:999px;">Past / Closed</span>`;

          const verifiedPill = t.verified
            ? `<span title="SHA-256 Tamper-Evident Verified" style="font-size:10.5px;font-weight:700;color:#047857;background:#ecfdf5;border:1px solid #a7f3d0;padding:2px 7px;border-radius:999px;">✓ Verified</span>`
            : "";

          const repliedAlert = t.last_sender === "admin" && !isCancelled
            ? `<span style="font-size:10.5px;font-weight:700;color:#065f46;background:#d1fae5;border:1px solid #6ee7b7;padding:2px 7px;border-radius:999px;">● Counsellor Replied</span>`
            : "";

          const savedDraft = draftReplies[String(t.id)] || "";
          const replyComposerHtml = !isCancelled
            ? `
              <div style="display:flex;gap:6px;margin-top:8px;">
                <input
                  type="text"
                  class="vcs-client-reply-inp"
                  data-ticket-id="${esc(t.id)}"
                  value="${esc(savedDraft)}"
                  placeholder="Write a live reply to Counsellor Desk..."
                  style="flex:1;padding:8px 11px;border:1px solid #d6d3d1;border-radius:8px;font-size:12.5px;color:#1c1917;background:#ffffff;outline:none;"
                />
                <button
                  type="button"
                  class="vcs-client-reply-btn"
                  data-ticket-id="${esc(t.id)}"
                  style="background:#1c1917;color:#ffffff;border:none;border-radius:8px;padding:8px 14px;font-size:12.5px;font-weight:700;cursor:pointer;white-space:nowrap;"
                >
                  Send
                </button>
              </div>
            `
            : `<div style="margin-top:8px;font-size:11.5px;color:#991b1b;font-style:italic;">This ticket is closed/cancelled.</div>`;

          return `
            <div style="background:#ffffff;border:1px solid #e7e5e4;border-radius:12px;padding:13px 15px;margin-bottom:12px;box-shadow:0 2px 6px rgba(0,0,0,0.04);">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:6px;">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <span style="font-weight:800;color:#1c1917;font-size:14px;">${esc(t.ticket_code)}</span>
                  <span style="font-size:13px;color:#57534e;">• ${esc(t.name)}</span>
                  ${categoryTag}
                  ${verifiedPill}
                  ${repliedAlert}
                </div>
                <span style="padding:3px 10px;border-radius:999px;font-size:11.5px;font-weight:700;${statusBadge(t.status)}">
                  ${esc(t.status)}
                </span>
              </div>

              <div style="font-size:12.5px;color:#44403c;display:grid;grid-template-columns:1fr 1fr;gap:4px 12px;margin-bottom:8px;">
                <div><strong>Office:</strong> ${esc(t.branch || "Jayanagar")}</div>
                <div><strong>Slot:</strong> ${esc(t.visit_date || "Flexible")} ${esc(t.visit_slot || "")}</div>
                ${t.college ? `<div><strong>College:</strong> ${esc(t.college)}</div>` : ""}
                ${t.course ? `<div><strong>Course:</strong> ${esc(t.course)}</div>` : ""}
              </div>

              <div style="background:#fafaf9;border:1px solid #e7e5e4;border-radius:10px;padding:9px 10px;">
                <div style="font-size:11px;font-weight:700;color:#57534e;margin-bottom:6px;display:flex;justify-content:space-between;">
                  <span>LIVE TICKET CONVERSATION</span>
                  <span style="color:#059669;">● Real-time</span>
                </div>
                <div class="vcs-client-thread-scroll" data-thread-id="${esc(t.id)}" style="max-height:210px;overflow-y:auto;padding-right:2px;">
                  ${renderThreadHtml(t)}
                </div>
                ${replyComposerHtml}
              </div>

              <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#a8a29e;">
                <span>Last activity: ${esc(t.updated_at || t.created_at)}</span>
                ${isCurrent
                  ? `<button type="button" class="vcs-inline-cancel-btn" data-id="${esc(t.id)}" style="background:none;border:1px solid #fecaca;color:#b91c1c;border-radius:6px;padding:3px 9px;font-size:11.5px;font-weight:600;cursor:pointer;">Cancel Ticket</button>`
                  : ""}
              </div>
            </div>
          `;
        }).join("");

    const tabStyle = (isActive) => isActive
      ? "padding:5px 11px;border-radius:999px;font-size:12px;font-weight:700;background:#1c1917;color:#ffffff;border:1px solid #1c1917;cursor:pointer;"
      : "padding:5px 11px;border-radius:999px;font-size:12px;font-weight:600;background:#f5f5f4;color:#44403c;border:1px solid #e7e5e4;cursor:pointer;";

    resultsBox.innerHTML = `
      <div style="border-top:1px solid #e7e5e4;padding-top:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:10px;font-size:12.5px;color:#44403c;">
          <span>Mobile: <strong>+91 ${esc(activeMobile)}</strong></span>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span style="color:#059669;font-weight:700;">● Two-Way Live Sync</span>
            <button type="button" id="vcsQuickRaiseToggleBtn" style="background:#1c1917;color:#ffffff;border:none;border-radius:6px;padding:3px 9px;font-size:11.5px;font-weight:700;cursor:pointer;">+ New Ticket</button>
            <button type="button" id="vcsClearSessionBtn" style="background:none;border:1px solid #d6d3d1;color:#57534e;border-radius:6px;padding:3px 8px;font-size:11px;cursor:pointer;">Lock</button>
          </div>
        </div>

        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
          <button type="button" data-vcs-tab="all" style="${tabStyle(activeFilter === "all")}">All (${tickets.length})</button>
          <button type="button" data-vcs-tab="current" style="${tabStyle(activeFilter === "current")}">Current (${currentList.length})</button>
          <button type="button" data-vcs-tab="old" style="${tabStyle(activeFilter === "old")}">Old / Past (${oldList.length})</button>
        </div>

        <div id="vcsQuickRaiseBox" style="display:none;margin-bottom:12px;"></div>
        ${itemsHtml}
      </div>
    `;

    // Scroll each message thread smoothly to the latest message
    resultsBox.querySelectorAll(".vcs-client-thread-scroll").forEach((box) => {
      box.scrollTop = box.scrollHeight;
    });

    bindSessionControls();

    resultsBox.querySelectorAll("[data-vcs-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeFilter = btn.getAttribute("data-vcs-tab");
        renderTicketList(cachedTickets);
      });
    });

    // Bind live client reply inputs & send buttons
    resultsBox.querySelectorAll(".vcs-client-reply-inp").forEach((inp) => {
      const tid = inp.getAttribute("data-ticket-id");
      inp.addEventListener("input", () => {
        draftReplies[tid] = inp.value;
      });
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          const btn = resultsBox.querySelector(`.vcs-client-reply-btn[data-ticket-id="${tid}"]`);
          sendClientReply(tid, inp, btn);
        }
      });
    });

    resultsBox.querySelectorAll(".vcs-client-reply-btn").forEach((btn) => {
      const tid = btn.getAttribute("data-ticket-id");
      btn.addEventListener("click", () => {
        const inp = resultsBox.querySelector(`.vcs-client-reply-inp[data-ticket-id="${tid}"]`);
        sendClientReply(tid, inp, btn);
      });
    });

    resultsBox.querySelectorAll(".vcs-inline-cancel-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const tid = btn.getAttribute("data-id");
        btn.disabled = true;
        btn.textContent = "Cancelling...";
        try {
          const res = await fetch("/api/tickets/cancel", {
            method: "POST",
            credentials: "same-origin",
            headers: {
              "Content-Type": "application/json",
              "X-CSRF-Token": userCsrfToken
            },
            body: JSON.stringify({ id: tid })
          });
          if (res.ok) {
            broadcastSync();
            currentRev = 0;
            lastTicketsHash = "";
            await fetchAndRenderTickets(false);
          } else {
            btn.disabled = false;
            btn.textContent = "Cancel Ticket";
          }
        } catch (_) {
          btn.disabled = false;
          btn.textContent = "Cancel Ticket";
        }
      });
    });

    // Restore focus & selection if user was mid-typing when a sync arrived
    if (focusedTicketId) {
      const restored = resultsBox.querySelector(`.vcs-client-reply-inp[data-ticket-id="${focusedTicketId}"]`);
      if (restored) {
        restored.focus();
        if (typeof selStart === "number" && typeof selEnd === "number") {
          restored.setSelectionRange(selStart, selEnd);
        }
      }
    }
  }

  function bindSessionControls() {
    const lockBtn = document.getElementById("vcsClearSessionBtn");
    if (lockBtn) {
      lockBtn.addEventListener("click", async () => {
        activeMobile = "";
        userCsrfToken = "";
        currentRev = 0;
        lastTicketsHash = "";
        cachedTickets = [];
        draftReplies = {};
        localStorage.removeItem(STORAGE_MOBILE_KEY);
        const mobileInput = document.getElementById("vcsMobileLookupInput");
        if (mobileInput) mobileInput.value = "";
        await fetch("/api/tickets/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
        const resultsBox = document.getElementById("vcsMobileTicketResults");
        if (resultsBox) resultsBox.innerHTML = "";
      });
    }

    const raiseToggle = document.getElementById("vcsQuickRaiseToggleBtn");
    const raiseBox = document.getElementById("vcsQuickRaiseBox");
    if (raiseToggle && raiseBox) {
      raiseToggle.addEventListener("click", () => {
        if (raiseBox.style.display === "block") {
          raiseBox.style.display = "none";
          return;
        }
        raiseBox.style.display = "block";
        raiseBox.innerHTML = `
          <div style="background:#fafaf9;border:1px solid #d6d3d1;border-radius:10px;padding:12px;">
            <div style="font-weight:700;font-size:13px;color:#1c1917;margin-bottom:8px;">Book 1-to-1 Office Visit (+91 ${esc(activeMobile)})</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
              <input id="vcsQrName" type="text" placeholder="Student Full Name *" style="padding:7px 9px;border:1px solid #d6d3d1;border-radius:7px;font-size:12.5px;" />
              <select id="vcsQrBranch" style="padding:7px 9px;border:1px solid #d6d3d1;border-radius:7px;font-size:12.5px;">
                <option value="Jayanagar (Near Metro Station)">Jayanagar Office</option>
                <option value="Sanjaynagar Office">Sanjaynagar Office</option>
                <option value="Online 1-to-1 Call">Online 1-to-1 Call</option>
              </select>
              <input id="vcsQrCollege" type="text" placeholder="Preferred College (e.g. RVCE)" style="padding:7px 9px;border:1px solid #d6d3d1;border-radius:7px;font-size:12.5px;" />
              <input id="vcsQrCourse" type="text" placeholder="Course (e.g. B.E. CSE)" style="padding:7px 9px;border:1px solid #d6d3d1;border-radius:7px;font-size:12.5px;" />
              <input id="vcsQrDate" type="date" style="padding:7px 9px;border:1px solid #d6d3d1;border-radius:7px;font-size:12.5px;" />
              <select id="vcsQrSlot" style="padding:7px 9px;border:1px solid #d6d3d1;border-radius:7px;font-size:12.5px;">
                <option value="10:30 AM - 12:00 PM">10:30 AM - 12:00 PM</option>
                <option value="12:00 PM - 02:00 PM">12:00 PM - 02:00 PM</option>
                <option value="02:30 PM - 04:30 PM">02:30 PM - 04:30 PM</option>
                <option value="04:30 PM - 06:30 PM">04:30 PM - 06:30 PM</option>
              </select>
            </div>
            <input id="vcsQrNotes" type="text" placeholder="Initial message / query..." style="width:100%;box-sizing:border-box;padding:7px 9px;border:1px solid #d6d3d1;border-radius:7px;font-size:12.5px;margin-bottom:8px;" />
            <button type="button" id="vcsQrSubmitBtn" style="width:100%;background:#1c1917;color:#ffffff;border:none;border-radius:8px;padding:8px 12px;font-size:13px;font-weight:700;cursor:pointer;">
              Submit Ticket &amp; Sync to Admin Panel
            </button>
          </div>
        `;

        document.getElementById("vcsQrSubmitBtn").addEventListener("click", async () => {
          const btn = document.getElementById("vcsQrSubmitBtn");
          btn.disabled = true;
          btn.textContent = "Submitting...";
          const payload = {
            mobile: activeMobile,
            name: (document.getElementById("vcsQrName").value || "").trim() || "Student",
            branch: document.getElementById("vcsQrBranch").value,
            college: (document.getElementById("vcsQrCollege").value || "").trim(),
            course: (document.getElementById("vcsQrCourse").value || "").trim(),
            visit_date: document.getElementById("vcsQrDate").value,
            visit_slot: document.getElementById("vcsQrSlot").value,
            notes: (document.getElementById("vcsQrNotes").value || "").trim()
          };
          const res = await fetch("/api/tickets", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          const data = await res.json();
          if (res.ok && data.ok) {
            if (data.csrf_token) userCsrfToken = data.csrf_token;
            broadcastSync();
            currentRev = 0;
            lastTicketsHash = "";
            activeFilter = "all";
            await fetchAndRenderTickets(false);
          } else {
            btn.disabled = false;
            btn.textContent = "Submit Ticket & Sync to Admin Panel";
          }
        });
      });
    }
  }

  document.addEventListener("submit", (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.querySelector("#vcsMobileLookupInput")) return;

    const phoneField = form.querySelector("input[name*='mobile' i], input[name*='phone' i], input[id*='mobile' i], input[id*='phone' i], input[type='tel']");
    const isTicketBooking = /ticket|visit|counselling|appointment|book/i.test(form.id + " " + form.className + " " + form.action + " " + form.textContent);

    if (phoneField && isTicketBooking) {
      const mob = normalizeMobile(phoneField.value);
      if (isValidMobile(mob)) {
        activeMobile = mob;
        localStorage.setItem(STORAGE_MOBILE_KEY, activeMobile);
        const mobileInput = document.getElementById("vcsMobileLookupInput");
        if (mobileInput) mobileInput.value = activeMobile;

        const fd = new FormData(form);
        const payload = {
          mobile: mob,
          name: fd.get("name") || fd.get("student_name") || "Student",
          college: fd.get("college") || fd.get("preferred_college") || "",
          course: fd.get("course") || fd.get("preferred_course") || "",
          branch: fd.get("branch") || fd.get("office") || "Jayanagar (Near Metro Station)",
          visit_date: fd.get("visit_date") || fd.get("date") || "",
          visit_slot: fd.get("visit_slot") || fd.get("slot") || "",
          notes: fd.get("notes") || fd.get("query") || fd.get("message") || ""
        };
        fetch("/api/tickets", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        }).then((r) => r.json()).then((d) => {
          if (d && d.csrf_token) userCsrfToken = d.csrf_token;
          broadcastSync();
          currentRev = 0;
          setTimeout(() => fetchAndRenderTickets(false), 300);
        }).catch(() => {});
      }
    }
  }, true);

  if (bc) {
    bc.onmessage = (ev) => {
      if (ev && ev.data && ev.data.type === "tickets_updated") {
        fetchAndRenderTickets(true);
      }
    };
  }
  window.addEventListener("storage", (e) => {
    if (e.key === "vcs_tickets_sync_ping") {
      fetchAndRenderTickets(true);
    }
  });

  window.addEventListener("DOMContentLoaded", () => {
    ensureCardUI();

    const card = findTicketStatusCard();
    if (card && typeof MutationObserver !== "undefined") {
      const obs = new MutationObserver(() => {
        if (!document.getElementById("vcsMobileLookupInput") || !document.getElementById("vcsViewTicketsBtn")) {
          ensureCardUI();
        }
      });
      obs.observe(card, { childList: true, subtree: true });
    }

    if (isValidMobile(activeMobile)) {
      establishSignedMobileSession(activeMobile)
        .then(() => fetchAndRenderTickets(false))
        .catch(() => {});
    }

    // Fast 1.5s lightweight rev poll for real-time two-way chat
    setInterval(() => {
      if (!document.hidden && isValidMobile(activeMobile)) {
        fetchAndRenderTickets(true);
      }
    }, 1500);
  });
})();

// __VCS_PORTAL_MODULE_SYNC__
(function () {
  async function syncPortalSettingsToUserUi() {
    try {
      const res = await fetch("/api/portal-modules?_t=" + Date.now(), { cache: "no-store" });
      const data = await res.json();
      if (!data || !data.ok || !data.settings) return;
      const s = data.settings;
      if (s.announcement) {
        document.querySelectorAll("[data-vcs-announcement], .announcement-bar, .top-banner").forEach((el) => {
          el.textContent = s.announcement;
        });
      }
      if (s.whatsapp) {
        document.querySelectorAll("a[href*='wa.me/']").forEach((a) => {
          a.href = a.href.replace(/wa\.me\/91\d{10}/, "wa.me/91" + s.whatsapp);
        });
      }
    } catch (_) {}
  }

  if (typeof BroadcastChannel !== "undefined") {
    const modBc = new BroadcastChannel("vcs_tickets_live_sync");
    modBc.onmessage = (ev) => {
      if (ev && ev.data && ev.data.type === "portal_updated") {
        syncPortalSettingsToUserUi();
      }
    };
  }
  window.addEventListener("DOMContentLoaded", syncPortalSettingsToUserUi);
})();

// __VCS_LIVE_POPUP_SYNC_V2__
(function () {
  function showStudentLiveAlert(msgText) {
    let toast = document.getElementById("vcs-student-live-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "vcs-student-live-toast";
      toast.style.cssText = "position:fixed;bottom:20px;right:20px;z-index:99999;max-width:360px;background:linear-gradient(135deg,#0f172a,#1e293b);border:1.5px solid #d4af37;color:#f8fafc;padding:13px 16px;border-radius:12px;box-shadow:0 16px 40px rgba(0,0,0,0.55);font-family:system-ui,sans-serif;font-size:13px;line-height:1.45;transition:opacity 0.25s ease;";
      document.body.appendChild(toast);
    }
    toast.innerHTML = `<div style="font-weight:800;color:#fde68a;margin-bottom:3px;">🔔 Live Counsellor Update</div><div>${String(msgText || "Your counselling ticket was updated.")}</div>`;
    toast.style.opacity = "1";
    clearTimeout(window.__vcsToastTimer);
    window.__vcsToastTimer = setTimeout(() => {
      if (toast) toast.style.opacity = "0";
    }, 6000);
  }

  async function syncPortalSettingsToUserUi() {
    try {
      const res = await fetch("/api/portal-modules?_t=" + Date.now(), { cache: "no-store" });
      const data = await res.json();
      if (!data || !data.ok || !data.settings) return;
      const s = data.settings;
      if (s.announcement) {
        document.querySelectorAll("[data-vcs-announcement], .announcement-bar, .top-banner").forEach((el) => {
          el.textContent = s.announcement;
        });
      }
      if (s.whatsapp) {
        document.querySelectorAll("a[href*='wa.me/']").forEach((a) => {
          a.href = a.href.replace(/wa\.me\/91\d{10}/, "wa.me/91" + s.whatsapp);
        });
      }
    } catch (_) {}
  }

  if (typeof BroadcastChannel !== "undefined") {
    const modBc = new BroadcastChannel("vcs_tickets_live_sync");
    modBc.onmessage = (ev) => {
      if (!ev || !ev.data) return;
      if (ev.data.type === "portal_updated") {
        syncPortalSettingsToUserUi();
      } else if (ev.data.type === "tickets_updated" && ev.data.alert) {
        showStudentLiveAlert(ev.data.alert);
      }
    };
  }
  window.addEventListener("DOMContentLoaded", syncPortalSettingsToUserUi);
})();

// __VCS_LIVE_POPUP_SYNC_V3__
(function () {
  function showStudentLiveAlert(msgText) {
    let toast = document.getElementById("vcs-student-live-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "vcs-student-live-toast";
      toast.style.cssText = "position:fixed;bottom:20px;right:20px;z-index:99999;max-width:370px;background:linear-gradient(135deg,#0f172a,#1e293b);border:1.5px solid #d4af37;color:#f8fafc;padding:13px 16px;border-radius:12px;box-shadow:0 16px 40px rgba(0,0,0,0.55);font-family:system-ui,sans-serif;font-size:13px;line-height:1.45;transition:opacity 0.25s ease;";
      document.body.appendChild(toast);
    }
    toast.innerHTML = `<div style="font-weight:800;color:#fde68a;margin-bottom:3px;">🔔 Live Counsellor Update</div><div>${String(msgText || "Your counselling ticket was updated.")}</div>`;
    toast.style.opacity = "1";
    clearTimeout(window.__vcsToastTimer);
    window.__vcsToastTimer = setTimeout(() => {
      if (toast) toast.style.opacity = "0";
    }, 6500);
  }

  if (typeof BroadcastChannel !== "undefined") {
    const modBc = new BroadcastChannel("vcs_tickets_live_sync");
    modBc.onmessage = (ev) => {
      if (ev && ev.data && ev.data.type === "tickets_updated" && ev.data.alert) {
        showStudentLiveAlert(ev.data.alert);
      }
    };
  }
})();

// __VCS_ANALYTICS_TELEMETRY_V1__
(function () {
  function sendTelemetry(payload) {
    try {
      fetch("/api/analytics/track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        keepalive: true
      }).catch(() => {});
    } catch (_) {}
  }

  let searchTimer = null;
  document.addEventListener("input", (e) => {
    const inp = e.target;
    if (!inp || inp.tagName !== "INPUT") return;
    if (inp.closest("#vcs-max-ticketing-mount") || inp.closest("#vcs-mcc-dynamic-host")) return;
    const ph = (inp.placeholder || "").toLowerCase();
    if (ph.includes("search") || ph.includes("college") || ph.includes("branch") || ph.includes("course")) {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        const q = (inp.value || "").trim();
        if (q.length < 3) return;
        const visibleCards = Array.from(document.querySelectorAll("[data-college], .college-card, article")).filter(
          (c) => window.getComputedStyle(c).display !== "none"
        ).length;
        sendTelemetry({ event_type: "search", query_text: q, results_count: visibleCards });
      }, 900);
    }
  });

  document.addEventListener("click", (e) => {
    const btn = e.target && e.target.closest("button, a, [data-college]");
    if (!btn || btn.closest("#vcs-max-ticketing-mount") || btn.closest("#vcs-mcc-dynamic-host")) return;
    const txt = (btn.textContent || "").trim();
    const cKey = btn.getAttribute("data-college") || "";
    if (/fee|package|structure|view details/i.test(txt) || cKey) {
      sendTelemetry({
        event_type: /fee|package|structure/i.test(txt) ? "fee_click" : "college_view",
        college_key: cKey || txt.slice(0, 40)
      });
    }
  });
})();
