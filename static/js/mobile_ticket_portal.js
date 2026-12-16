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
  let isFetching = false;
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

  function transformNativeCard() {
    const card = findTicketStatusCard();
    if (!card) return;

    const oldFab = document.getElementById("vcs-ticket-fab");
    if (oldFab) oldFab.remove();

    const paragraphs = card.querySelectorAll("p");
    for (const p of paragraphs) {
      if (/Ticket ID/i.test(p.textContent || "") || /4-digit PIN/i.test(p.textContent || "")) {
        p.textContent = "Protected end-to-end session: enter your 10-digit Mobile Number to load and sync your live ticket updates.";
      }
    }

    const existingInputs = Array.from(card.querySelectorAll("input"));
    const sampleClass = existingInputs.length > 0 ? existingInputs[0].className : "";
    const sampleStyle = existingInputs.length > 0 ? existingInputs[0].getAttribute("style") || "" : "";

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
            <label for="vcsMobileLookupInput" style="display:flex;justify-content:space-between;align-items:center;font-weight:700;margin-bottom:6px;font-size:0.9rem;color:#1f2937;">
              <span>Mobile Number</span>
              <span style="font-size:11px;font-weight:600;color:#059669;">🔒 Session-Protected</span>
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
          <label for="vcsMobileLookupInput" style="display:flex;justify-content:space-between;align-items:center;font-weight:700;margin-bottom:6px;font-size:0.9rem;color:#1f2937;">
            <span>Mobile Number</span>
            <span style="font-size:11px;font-weight:600;color:#059669;">🔒 Session-Protected</span>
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

    const buttons = Array.from(card.querySelectorAll("button, input[type='submit']"));
    const viewBtn = buttons.find((b) => /view ticket updates/i.test(b.textContent || b.value || "")) || buttons[0];

    if (viewBtn) {
      const cleanBtn = viewBtn.cloneNode(true);
      cleanBtn.type = "button";
      viewBtn.parentNode.replaceChild(cleanBtn, viewBtn);

      cleanBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        handleLookupSubmit();
      });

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
    currentRev = 0;
    lastTicketsHash = "";
    renderMessage("Verifying encrypted session & syncing tickets for +91 " + activeMobile + "...", false);

    try {
      await establishSignedMobileSession(activeMobile);
      await fetchAndRenderTickets(false);
    } catch (err) {
      renderMessage(err.message || "Session verification failed.", true);
    }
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

      // Fast-path: zero DOM changes if server revision is unchanged
      if (data.unchanged && silent) {
        return;
      }

      const tickets = Array.isArray(data.tickets) ? data.tickets : [];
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

  function renderTicketList(tickets) {
    if (!resultsBox) resultsBox = document.getElementById("vcsMobileTicketResults");
    if (!resultsBox) return;

    if (tickets.length === 0) {
      resultsBox.innerHTML = `
        <div style="padding:14px 16px;border-radius:12px;background:#fafaf9;border:1px dashed #d6d3d1;text-align:center;">
          <div style="font-weight:700;color:#1c1917;font-size:14px;margin-bottom:4px;">
            No tickets found for +91 ${esc(activeMobile)}
          </div>
          <div style="font-size:13px;color:#57534e;margin-bottom:8px;">
            Book an office visit or 1-to-1 counselling slot using this mobile number and it will sync here automatically.
          </div>
          <button type="button" id="vcsClearSessionBtn" style="background:none;border:1px solid #d6d3d1;color:#57534e;border-radius:6px;padding:4px 10px;font-size:11.5px;cursor:pointer;">
            Lock / Switch Mobile Number
          </button>
        </div>
      `;
      bindSessionLockButton();
      return;
    }

    const itemsHtml = tickets.map((t) => {
      const verifiedPill = t.verified
        ? `<span title="SHA-256 Tamper-Evident Verified" style="font-size:10.5px;font-weight:700;color:#047857;background:#ecfdf5;border:1px solid #a7f3d0;padding:2px 7px;border-radius:999px;">✓ Verified</span>`
        : "";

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
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span style="font-weight:800;color:#1c1917;font-size:14px;">${esc(t.ticket_code)}</span>
              <span style="font-size:13px;color:#57534e;">• ${esc(t.name)}</span>
              ${verifiedPill}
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
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:10px;font-size:12.5px;color:#44403c;">
          <span>Showing <strong>${tickets.length}</strong> ticket(s) for <strong>+91 ${esc(activeMobile)}</strong></span>
          <div style="display:flex;align-items:center;gap:8px;">
            <span style="color:#059669;font-weight:700;">● E2E Synced</span>
            <button type="button" id="vcsClearSessionBtn" style="background:none;border:1px solid #d6d3d1;color:#57534e;border-radius:6px;padding:2px 8px;font-size:11px;cursor:pointer;">Lock</button>
          </div>
        </div>
        ${itemsHtml}
      </div>
    `;

    bindSessionLockButton();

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
  }

  function bindSessionLockButton() {
    const lockBtn = document.getElementById("vcsClearSessionBtn");
    if (!lockBtn) return;
    lockBtn.addEventListener("click", async () => {
      activeMobile = "";
      userCsrfToken = "";
      currentRev = 0;
      lastTicketsHash = "";
      localStorage.removeItem(STORAGE_MOBILE_KEY);
      if (mobileInput) mobileInput.value = "";
      await fetch("/api/tickets/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
      if (resultsBox) resultsBox.innerHTML = "";
    });
  }

  // Intercept native ticket booking forms so they sync immediately into SQLite + signed mobile session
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
          setTimeout(() => fetchAndRenderTickets(false), 350);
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
    transformNativeCard();
    if (isValidMobile(activeMobile)) {
      establishSignedMobileSession(activeMobile)
        .then(() => fetchAndRenderTickets(false))
        .catch(() => {});
    }
    setInterval(() => {
      if (!document.hidden && isValidMobile(activeMobile)) {
        fetchAndRenderTickets(true);
      }
    }, 3000);
  });
})();
