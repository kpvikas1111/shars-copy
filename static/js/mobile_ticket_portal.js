(function () {
  if (window.__VCS_MOBILE_CARD_SYNC_LOADED__) return;
  window.__VCS_MOBILE_CARD_SYNC_LOADED__ = true;

  const STORAGE_MOBILE_KEY = "vcs_active_mobile";
  const CHANNEL_NAME = "vcs_tickets_live_sync";
  const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL_NAME) : null;

  let activeMobile = normalizeMobile(localStorage.getItem(STORAGE_MOBILE_KEY) || "");
  let lastTicketsHash = "";
  let resultsBox = null;
  let mobileInput = null;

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

  function transformNativeCard() {
    const card = findTicketStatusCard();
    if (!card) return;

    // Remove any old floating widget pill if present
    const oldFab = document.getElementById("vcs-ticket-fab");
    if (oldFab) oldFab.remove();

    // Update subtitle copy cleanly
    const paragraphs = card.querySelectorAll("p");
    for (const p of paragraphs) {
      if (/Ticket ID/i.test(p.textContent || "") || /4-digit PIN/i.test(p.textContent || "")) {
        p.textContent = "Active session tickets load automatically, or enter your 10-digit Mobile Number to view updates.";
      }
    }

    // Grab existing input class so our Mobile Number input matches the exact theme styling
    const existingInputs = Array.from(card.querySelectorAll("input"));
    const sampleClass = existingInputs.length > 0 ? existingInputs[0].className : "";
    const sampleStyle = existingInputs.length > 0 ? existingInputs[0].getAttribute("style") || "" : "";

    // Find the grid/row container holding Ticket ID + 4-Digit PIN
    const pinInput = existingInputs.find((inp) =>
      /pin/i.test(inp.name || "") ||
      /pin/i.test(inp.id || "") ||
      /••••/.test(inp.placeholder || "") ||
      inp.type === "password"
    );
    const idInput = existingInputs.find((inp) =>
      /ticket/i.test(inp.name || "") ||
      /ticket/i.test(inp.id || "") ||
      /TKT-/i.test(inp.placeholder || "")
    );

    if (idInput && pinInput) {
      const idWrapper = idInput.closest("div") || idInput.parentElement;
      const pinWrapper = pinInput.closest("div") || pinInput.parentElement;
      const rowContainer = idWrapper && pinWrapper && idWrapper.parentElement === pinWrapper.parentElement
        ? idWrapper.parentElement
        : idWrapper;

      if (rowContainer) {
        rowContainer.style.display = "block";
        rowContainer.style.gridTemplateColumns = "1fr";
        rowContainer.innerHTML = `
          <div style="width:100%;">
            <label for="vcsMobileLookupInput" style="display:block;font-weight:700;margin-bottom:6px;font-size:0.9rem;color:#1f2937;">
              Mobile Number
            </label>
            <input
              id="vcsMobileLookupInput"
              name="mobile"
              type="tel"
              inputmode="numeric"
              maxlength="14"
              autocomplete="tel"
              placeholder="Enter 10-digit mobile number (e.g. 9876543210)"
              class="${esc(sampleClass)}"
              style="${esc(sampleStyle)};width:100%;box-sizing:border-box;"
            />
          </div>
        `;
      }
    } else if (!document.getElementById("vcsMobileLookupInput") && existingInputs.length > 0) {
      const firstWrap = existingInputs[0].closest("div") || existingInputs[0].parentElement;
      if (firstWrap) {
        firstWrap.innerHTML = `
          <label for="vcsMobileLookupInput" style="display:block;font-weight:700;margin-bottom:6px;font-size:0.9rem;color:#1f2937;">
            Mobile Number
          </label>
          <input
            id="vcsMobileLookupInput"
            name="mobile"
            type="tel"
            inputmode="numeric"
            maxlength="14"
            placeholder="Enter 10-digit mobile number (e.g. 9876543210)"
            class="${esc(sampleClass)}"
            style="${esc(sampleStyle)};width:100%;box-sizing:border-box;"
          />
        `;
      }
    }

    mobileInput = document.getElementById("vcsMobileLookupInput");
    if (mobileInput && activeMobile) {
      mobileInput.value = activeMobile;
    }

    // Bind the native "View Ticket Updates" button
    const buttons = Array.from(card.querySelectorAll("button, input[type='submit']"));
    const viewBtn = buttons.find((b) => /view ticket updates/i.test(b.textContent || b.value || "")) || buttons[0];

    if (viewBtn) {
      // Clone button to strip legacy PIN/Ticket-ID event listeners cleanly
      const cleanBtn = viewBtn.cloneNode(true);
      cleanBtn.type = "button";
      viewBtn.parentNode.replaceChild(cleanBtn, viewBtn);

      cleanBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        handleLookupSubmit();
      });

      // Create results mount area directly below the button inside the same card
      resultsBox = document.getElementById("vcsMobileTicketResults");
      if (!resultsBox) {
        resultsBox = document.createElement("div");
        resultsBox.id = "vcsMobileTicketResults";
        resultsBox.style.marginTop = "16px";
        cleanBtn.parentNode.insertBefore(resultsBox, cleanBtn.nextSibling);
      }
    }

    if (mobileInput) {
      mobileInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          handleLookupSubmit();
        }
      });
    }

    // Intercept parent form submit if wrapped in <form>
    const parentForm = card.closest("form") || card.querySelector("form");
    if (parentForm) {
      parentForm.addEventListener("submit", (e) => {
        if (document.activeElement === mobileInput || card.contains(document.activeElement)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          handleLookupSubmit();
        }
      }, true);
    }
  }

  async function handleLookupSubmit() {
    if (!mobileInput) mobileInput = document.getElementById("vcsMobileLookupInput");
    const raw = mobileInput ? mobileInput.value : activeMobile;
    const norm = normalizeMobile(raw);

    if (!isValidMobile(norm)) {
      renderMessage("Please enter a valid 10-digit mobile number (starting with 6, 7, 8, or 9).", true);
      if (mobileInput) mobileInput.focus();
      return;
    }

    activeMobile = norm;
    localStorage.setItem(STORAGE_MOBILE_KEY, activeMobile);
    lastTicketsHash = "";
    await fetchAndRenderTickets(false);
  }

  function renderMessage(msg, isError) {
    if (!resultsBox) resultsBox = document.getElementById("vcsMobileTicketResults");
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
    if (!isValidMobile(activeMobile)) return;
    if (!silent) {
      renderMessage("Loading live ticket updates for +91 " + activeMobile + "...", false);
    }

    try {
      const res = await fetch("/api/tickets?mobile=" + encodeURIComponent(activeMobile) + "&_t=" + Date.now(), {
        cache: "no-store"
      });
      const data = await res.json();
      if (!data || !data.ok) {
        if (!silent) renderMessage((data && data.error) || "Unable to fetch tickets.", true);
        return;
      }

      const tickets = Array.isArray(data.tickets) ? data.tickets : [];
      const hash = JSON.stringify(tickets);
      if (hash === lastTicketsHash && silent) return;
      lastTicketsHash = hash;

      renderTicketList(tickets);
    } catch (err) {
      if (!silent) renderMessage("Connection error while checking tickets. Please try again.", true);
    }
  }

  function renderTicketList(tickets) {
    if (!resultsBox) resultsBox = document.getElementById("vcsMobileTicketResults");
    if (!resultsBox) return;

    if (tickets.length === 0) {
      resultsBox.innerHTML = `
        <div style="padding:14px 16px;border-radius:12px;background:#fafaf9;border:1px dashed #d6d3d1;text-align:center;">
          <div style="font-weight:700;color:#1c1917;font-size:14px;margin-bottom:4px;">
            No tickets found for +91 ${esc(activeMobile)}
          </div>
          <div style="font-size:13px;color:#57534e;">
            Book an office visit or 1-to-1 counselling slot using this mobile number and it will appear here instantly.
          </div>
        </div>
      `;
      return;
    }

    const itemsHtml = tickets.map((t) => {
      const replyHtml = t.admin_reply
        ? `<div style="margin-top:8px;padding:9px 12px;border-radius:8px;background:#ecfdf5;border-left:3px solid #10b981;color:#065f46;font-size:13px;">
             <strong>Counsellor Update:</strong> ${esc(t.admin_reply)}
           </div>`
        : `<div style="margin-top:6px;font-size:12px;color:#78716c;font-style:italic;">
             Awaiting counsellor confirmation — any Admin Panel update syncs here automatically.
           </div>`;

      return `
        <div style="background:#ffffff;border:1px solid #e7e5e4;border-radius:12px;padding:13px 15px;margin-bottom:10px;box-shadow:0 2px 6px rgba(0,0,0,0.04);">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:6px;">
            <div>
              <span style="font-weight:800;color:#1c1917;font-size:14px;">${esc(t.ticket_code)}</span>
              <span style="font-size:13px;color:#57534e;margin-left:6px;">• ${esc(t.name)}</span>
            </div>
            <span style="padding:3px 10px;border-radius:999px;font-size:11.5px;font-weight:700;${statusBadge(t.status)}">
              ${esc(t.status)}
            </span>
          </div>
          <div style="font-size:12.5px;color:#44403c;display:grid;grid-template-columns:1fr 1fr;gap:4px 12px;">
            <div><strong>Office:</strong> ${esc(t.branch || "Jayanagar")}</div>
            <div><strong>Slot:</strong> ${esc(t.visit_date || "Flexible")} ${esc(t.visit_slot || "")}</div>
            ${t.college ? `<div><strong>College:</strong> ${esc(t.college)}</div>` : ""}
            ${t.course ? `<div><strong>Course:</strong> ${esc(t.course)}</div>` : ""}
          </div>
          ${t.notes ? `<div style="margin-top:6px;font-size:12.5px;color:#292524;background:#fafaf9;padding:6px 10px;border-radius:6px;"><strong>Note:</strong> ${esc(t.notes)}</div>` : ""}
          ${replyHtml}
          <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#a8a29e;">
            <span>Last synced: ${esc(t.updated_at || t.created_at)}</span>
            ${t.status !== "Cancelled" && t.status !== "Completed"
              ? `<button type="button" class="vcs-inline-cancel-btn" data-id="${esc(t.id)}" style="background:none;border:1px solid #fecaca;color:#b91c1c;border-radius:6px;padding:3px 9px;font-size:11.5px;font-weight:600;cursor:pointer;">Cancel Ticket</button>`
              : ""}
          </div>
        </div>
      `;
    }).join("");

    resultsBox.innerHTML = `
      <div style="border-top:1px solid #e7e5e4;padding-top:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-size:12.5px;color:#44403c;">
          <span>Showing <strong>${tickets.length}</strong> ticket(s) for <strong>+91 ${esc(activeMobile)}</strong></span>
          <span style="color:#059669;font-weight:700;">● Live Synced</span>
        </div>
        ${itemsHtml}
      </div>
    `;

    resultsBox.querySelectorAll(".vcs-inline-cancel-btn").forEach((btn) => {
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
        lastTicketsHash = "";
        await fetchAndRenderTickets(false);
      });
    });
  }

  // Intercept any native ticket-booking form submission on the page so mobile number auto-syncs
  document.addEventListener("submit", async (e) => {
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
        if (mobileInput) mobileInput.value = activeMobile;

        // Also mirror directly to /api/tickets so Admin Panel sees it immediately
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
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        }).then(() => {
          broadcastSync();
          setTimeout(() => fetchAndRenderTickets(false), 350);
        }).catch(() => {});
      }
    }
  }, true);

  // Instant cross-tab sync when Admin Panel updates a ticket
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
    transformNativeCard();
    if (isValidMobile(activeMobile)) {
      fetchAndRenderTickets(false);
    }
    setInterval(() => {
      if (!document.hidden && isValidMobile(activeMobile)) {
        fetchAndRenderTickets(true);
      }
    }, 3500);
  });
})();
