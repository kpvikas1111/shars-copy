// === BEGIN VASISTA_CACHE_RESET_V4 ===
(function () {
    const TARGET_VER = "2027_28_TOP15_MGMT_CLEAN_V4";
    try {
        if (localStorage.getItem("vasista_data_ver") !== TARGET_VER) {
            const keepKeys = ["vasista_admin_token", "vasista_user_token", "theme"];
            Object.keys(localStorage).forEach(k => {
                if (!keepKeys.includes(k)) localStorage.removeItem(k);
            });
            localStorage.setItem("vasista_data_ver", TARGET_VER);
        }
    } catch (_) {}
})();
// === END VASISTA_CACHE_RESET_V4 ===
let portalState = { settings: {}, colleges: [] };
try {
    const rawJsonEl = document.getElementById("initial-portal-data");
    if (rawJsonEl) portalState = JSON.parse(rawJsonEl.textContent);
} catch (e) {}

let currentStream = "All";
let discountChart = null;
let adminToken = sessionStorage.getItem("vasista_admin_token") || "";
let adminData = null;
let uploadedPhotoBase64 = "";
let cachedUserTickets = [];

const ALL_PERM_KEYS = [
    "view_tickets", "reply_tickets", "edit_colleges", "delete_colleges",
    "edit_prices", "use_ocr", "edit_settings", "view_logs", "manage_roles"
];

function esc(str) {
    return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function inr(num) {
    return "₹" + Number(num || 0).toLocaleString("en-IN");
}

function waDigits() {
    const raw = (portalState.settings && portalState.settings.whatsapp_number) || "918431825871";
    return raw.replace(/\D/g, "") || "918431825871";
}

function hydrateBrandAndFormOptions() {
    const s = portalState.settings || {};
    if (document.getElementById("brandTitleText")) document.getElementById("brandTitleText").textContent = s.consultancy_name || "Vasista Career Solutions";
    if (document.getElementById("brandTaglineText")) document.getElementById("brandTaglineText").textContent = s.tagline || "Direct Management Quota & Merit Fee Consultancy — Bengaluru";
    if (document.getElementById("viewHeading") && currentStream === "All") document.getElementById("viewHeading").textContent = s.hero_title || "Partner Colleges & Fee Structures";
    if (document.getElementById("viewSubtitle")) document.getElementById("viewSubtitle").textContent = s.hero_subtitle || "";
    if (document.getElementById("topWaText")) document.getElementById("topWaText").textContent = s.whatsapp_number || "+91 8431825871";
    if (document.getElementById("topWaLink")) document.getElementById("topWaLink").href = `https://wa.me/${waDigits()}?text=${encodeURIComponent("Hello Vasista Career Solutions, I would like admission and fee guidance.")}`;
    if (document.getElementById("officeJayAddr")) document.getElementById("officeJayAddr").textContent = s.office_jayanagar || "";
    if (document.getElementById("officeJayHours")) document.getElementById("officeJayHours").textContent = "Timings: " + (s.office_jayanagar_hours || "");
    if (document.getElementById("officeSanAddr")) document.getElementById("officeSanAddr").textContent = s.office_sanjaynagar || "";
    if (document.getElementById("officeSanHours")) document.getElementById("officeSanHours").textContent = "Timings: " + (s.office_sanjaynagar_hours || "");
    if (document.getElementById("officeWaNum")) document.getElementById("officeWaNum").textContent = s.whatsapp_number || "+91 8431825871";

    const sel = document.getElementById("vInterestSelect");
    if (sel) {
        const opts = ['<option value="General Admission Counseling">General Admission Counseling</option>'];
        (portalState.colleges || []).forEach(col => {
            opts.push(`<option value="${esc(col.name)} — All Branches">${esc(col.name)} — All Branches</option>`);
            (col.courses || []).forEach(crs => {
                opts.push(`<option value="${esc(col.name)} — ${esc(crs.name)}">${esc(col.name)} — ${esc(crs.name)}</option>`);
            });
        });
        sel.innerHTML = opts.join("");
    }
}

// ============================================================================
// 1. STEALTH ADMIN UNLOCK & LOGIN
// ============================================================================
function revealAdminEntrance(openLoginImmediately = true) {
    sessionStorage.setItem("vasista_admin_unlocked", "1");
    const btn = document.getElementById("adminNavBtn");
    if (btn) {
        btn.classList.remove("admin-stealth-hidden");
        btn.removeAttribute("aria-hidden");
    }
    if (openLoginImmediately) handleAdminNavClick();
}

function handleAdminNavClick() {
    if (adminToken) {
        switchView("admin");
        loadAdminDashboard();
    } else {
        const errEl = document.getElementById("adminLoginError");
        if (errEl) errEl.style.display = "none";
        openModal("adminLoginModal");
        setTimeout(() => document.getElementById("adminPassInp")?.focus(), 80);
    }
}

function lockAndHideAdmin() {
    adminToken = "";
    adminData = null;
    sessionStorage.removeItem("vasista_admin_token");
    sessionStorage.removeItem("vasista_admin_unlocked");
    const btn = document.getElementById("adminNavBtn");
    if (btn) {
        btn.classList.add("admin-stealth-hidden");
        btn.setAttribute("aria-hidden", "true");
    }
    switchView("All");
}

async function submitAdminLogin(e) {
    e.preventDefault();
    const errEl = document.getElementById("adminLoginError");
    if (errEl) errEl.style.display = "none";

    const username = (document.getElementById("adminUserInp").value || "superadmin").trim();
    const password = document.getElementById("adminPassInp").value.trim();
    const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (!res.ok) {
        if (errEl) {
            errEl.textContent = data.error || "Invalid credentials";
            errEl.style.display = "block";
        } else {
            alert(data.error || "Invalid credentials");
        }
        return;
    }
    adminToken = data.token;
    sessionStorage.setItem("vasista_admin_token", adminToken);
    closeModal("adminLoginModal");
    document.getElementById("adminPassInp").value = "";
    switchView("admin");
    loadAdminDashboard();
}

// ============================================================================
// 2. PUBLIC VIEWS & 5-COLUMN FEE POP-UP
// ============================================================================
function switchView(view) {
    document.querySelectorAll(".menu-btn").forEach(b => b.classList.toggle("active", b.dataset.view === view));
    document.querySelectorAll(".view-pane").forEach(p => p.classList.remove("active"));

    if (view === "tickets") {
        document.getElementById("ticketsView").classList.add("active");
        refreshMyTickets(true, false);
    } else if (view === "offices") {
        document.getElementById("officesView").classList.add("active");
    } else if (view === "admin") {
        if (!adminToken) {
            openModal("adminLoginModal");
            document.getElementById("catalogView").classList.add("active");
            return;
        }
        document.getElementById("adminView").classList.add("active");
    } else {
        currentStream = view;
        document.getElementById("viewHeading").textContent =
            view === "All" ? ((portalState.settings && portalState.settings.hero_title) || "Partner Colleges & Fee Structures") : `${view} Colleges & Management Fee Packages`;
        document.getElementById("catalogView").classList.add("active");
        renderColleges();
    }
}

function renderColleges() {
    const grid = document.getElementById("collegeGrid");
    const q = (document.getElementById("globalSearch")?.value || "").toLowerCase().trim();
    const list = (portalState.colleges || []).filter(col => {
        if (currentStream !== "All" && col.stream !== currentStream) return false;
        if (!q) return true;
        const hay = `${col.name} ${col.stream} ${col.location} ${col.accreditation} ${(col.courses || []).map(c => c.name).join(" ")}`.toLowerCase();
        return hay.includes(q);
    });

    if (!list.length) {
        grid.innerHTML = `<div class="section-card"><p class="muted">No matching colleges currently visible in this category. More colleges will be published soon.</p></div>`;
        return;
    }

    grid.innerHTML = list.map(col => {
        const firstCrs = (col.courses || [])[0];
        const previewHtml = firstCrs
            ? `<span>From <strong>${inr(firstCrs.our_total_package)}</strong> <s class="muted">${inr(firstCrs.total_package)}</s></span>
               <span class="disc-pill">${firstCrs.discount_pct}% OFF</span>`
            : `<span class="muted">View Fee Details</span>`;

        return `
            <article class="college-card" onclick="openCollegeModal('${esc(col.id)}')">
                <img src="${esc(col.photo)}" alt="${esc(col.name)}" class="college-photo" onerror="this.src='https://images.unsplash.com/photo-1541339907198-e08756dedf3f?auto=format&fit=crop&w=900&q=80'">
                <div class="college-body">
                    <span class="stream-chip">${esc(col.stream)} • ${(col.courses || []).length} Courses</span>
                    <h3>${esc(col.name)}</h3>
                    <p class="muted">📍 ${esc(col.location)}</p>
                    <p class="muted">🏅 ${esc(col.accreditation)}</p>
                    <p class="muted">${esc(col.details)}</p>
                    <div class="price-preview">${previewHtml}</div>
                </div>
            </article>
        `;
    }).join("");
}

function openCollegeModal(collegeId) {
    const col = (portalState.colleges || []).find(c => c.id === collegeId);
    if (!col) return;

    document.getElementById("collegeModalHeader").innerHTML = `
        <span class="stream-chip">${esc(col.stream)}</span>
        <h2 style="margin:6px 0;">${esc(col.name)}</h2>
        <p class="muted">📍 ${esc(col.location)} • ${esc(col.accreditation)}</p>
        <p style="font-size:0.86rem; margin-top:6px;">${esc(col.details)}</p>
    `;

    const courses = col.courses || [];
    document.getElementById("collegeFeeBody").innerHTML = courses.map(c => {
        const waText = encodeURIComponent(
            `Hello Vasista Career Solutions, I am interested in ${col.name} — ${c.name}. Year-Wise: ${inr(c.year_wise_fee)}, Regular Package: ${inr(c.total_package)}, Our Package: ${inr(c.our_total_package)} (${c.discount_pct}% OFF).`
        );
        return `
            <tr>
                <td><strong>${esc(c.name)}</strong><br><small class="muted">${esc(c.duration)}</small></td>
                <td>${inr(c.year_wise_fee)}</td>
                <td><s>${inr(c.total_package)}</s></td>
                <td><strong>${inr(c.our_total_package)}</strong></td>
                <td><span class="disc-pill">${c.discount_pct}% OFF</span></td>
                <td>${inr(c.discount_amount)}</td>
                <td><a href="https://wa.me/${waDigits()}?text=${waText}" target="_blank" rel="noopener" class="wa-pill">💬 Enquire</a></td>
            </tr>
        `;
    }).join("");

    openModal("collegeModal");

    const ctx = document.getElementById("discountChart").getContext("2d");
    if (discountChart) discountChart.destroy();
    discountChart = new Chart(ctx, {
        type: "bar",
        data: {
            labels: courses.map(c => c.name.slice(0, 26)),
            datasets: [{
                label: "Course Discount Percentage (%)",
                data: courses.map(c => c.discount_pct),
                backgroundColor: "rgba(99, 102, 241, 0.82)",
                borderRadius: 6
            }]
        },
        options: {
            plugins: { legend: { display: false } },
            scales: { y: { beginAtZero: true, max: 50, ticks: { callback: v => v + "%" } } }
        }
    });
}

function openModal(id) { document.getElementById(id)?.classList.add("open"); }
function closeModal(id) { document.getElementById(id)?.classList.remove("open"); }

// ============================================================================
// 3. ENHANCED ACTIVE STUDENT TICKET MODULE & REAL-TIME ADMIN POP-UP SYNC
// ============================================================================
function getSavedTicketIds() {
    try { return JSON.parse(localStorage.getItem("vasista_ticket_ids") || "[]"); }
    catch { return []; }
}

function saveTicketId(id) {
    const ids = getSavedTicketIds();
    const up = String(id).toUpperCase();
    if (!ids.includes(up)) {
        ids.unshift(up);
        localStorage.setItem("vasista_ticket_ids", JSON.stringify(ids.slice(0, 30)));
    }
    updateTicketCounters(ids.length);
}

function updateTicketCounters(count) {
    const b1 = document.getElementById("ticketBadge");
    const b2 = document.getElementById("heroTicketCount");
    if (b1) b1.textContent = count;
    if (b2) b2.textContent = count;
}

function openVisitModal(branch = "") {
    if (branch) {
        const sel = document.getElementById("mVisitBranch");
        if (sel) sel.value = branch;
    }
    openModal("visitModal");
}

function showTicketPopupCard(t, isNewlyUpdated = true) {
    const badgeEl = document.getElementById("replyPopupBadge");
    const titleEl = document.getElementById("replyPopupTitle");
    const bodyEl = document.getElementById("replyPopupBody");
    const waBtn = document.getElementById("replyPopupWaBtn");

    const statusLabel = t.status || "Open";
    if (badgeEl) {
        badgeEl.textContent = isNewlyUpdated
            ? `LIVE ADMIN UPDATE • STATUS: ${statusLabel.toUpperCase()}`
            : `DIGITAL OFFICE VISIT PASS • ${statusLabel.toUpperCase()}`;
    }
    if (titleEl) {
        if (statusLabel === "Completed") titleEl.textContent = "✅ Office Visit Completed!";
        else if (statusLabel === "Cancelled") titleEl.textContent = "⚠️ Office Visit Ticket Cancelled";
        else if (statusLabel === "Replied" || t.admin_reply) titleEl.textContent = "🎉 Counselor Slot & Reply Confirmed!";
        else titleEl.textContent = "🎫 Active Office Visit Pass";
    }

    const counselorLine = t.assigned_to && t.assigned_to !== "Unassigned"
        ? `<div><strong>Assigned Counselor:</strong> ${esc(t.assigned_to)}</div>`
        : `<div><strong>Assigned Counselor:</strong> Desk Allocation In Progress</div>`;

    const timingLine = t.visit_timing
        ? `<div><strong>Scheduled Timings:</strong> <span style="color:#4ade80; font-weight:700;">${esc(t.visit_timing)}</span></div>`
        : `<div><strong>Scheduled Timings:</strong> Awaiting slot confirmation</div>`;

    const replyLine = t.admin_reply
        ? `<div style="margin-top:8px; padding-top:8px; border-top:1px solid var(--border);"><strong>Counselor Instructions:</strong><br>${esc(t.admin_reply)}</div>`
        : `<div style="margin-top:8px; color:var(--muted);"><em>Our counselor will update your exact visiting slot shortly. Keep this tab open for live pop-up notification.</em></div>`;

    if (bodyEl) {
        bodyEl.innerHTML = `
            <div><strong>Ticket ID:</strong> ${esc(t.id)} • <span class="status-badge status-${esc(statusLabel)}">${esc(statusLabel)}</span></div>
            <div><strong>Student:</strong> ${esc(t.name)} (${esc(t.percentage)}) • ${esc(t.phone)}</div>
            <div><strong>Branch:</strong> ${esc(t.branch)}</div>
            <div><strong>Program Interest:</strong> ${esc(t.interest)}</div>
            ${counselorLine}
            ${timingLine}
            ${replyLine}
        `;
    }

    if (waBtn) {
        const waMsg = encodeURIComponent(
            `Hello Vasista Career Solutions, regarding my Visit Ticket ${t.id} (${t.name}) at ${t.branch}${t.visit_timing ? ` — Slot: ${t.visit_timing}` : ""}.`
        );
        waBtn.href = `https://wa.me/${waDigits()}?text=${waMsg}`;
    }

    openModal("replyPopupModal");
}

function openTicketPassById(tid) {
    const found = cachedUserTickets.find(x => x.id === tid);
    if (found) showTicketPopupCard(found, false);
}

async function createTicketPayload(name, percentage, phone, branch, interest) {
    const res = await fetch("/api/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, percentage, phone, branch, interest })
    });
    const data = await res.json();
    if (!res.ok) {
        alert(data.error || "Could not create ticket");
        return false;
    }
    const tkt = data.ticket;
    saveTicketId(tkt.id);

    // Mark initial creation timestamp as seen so only subsequent Admin updates trigger the "Updated" pop-up
    const seenUpdates = JSON.parse(localStorage.getItem("vasista_seen_updates") || "{}");
    seenUpdates[tkt.id] = tkt.updated_at || tkt.created_at;
    localStorage.setItem("vasista_seen_updates", JSON.stringify(seenUpdates));

    switchView("tickets");
    await refreshMyTickets(false, false);
    showTicketPopupCard(tkt, false);
    return true;
}

async function submitVisitTicket(e) {
    e.preventDefault();
    const ok = await createTicketPayload(
        document.getElementById("vName").value,
        document.getElementById("vPct").value,
        document.getElementById("vPhone").value,
        document.getElementById("vBranch").value,
        document.getElementById("vInterestSelect").value
    );
    if (ok) e.target.reset();
}

async function submitModalVisit(e) {
    e.preventDefault();
    const ok = await createTicketPayload(
        document.getElementById("mVisitName").value,
        document.getElementById("mVisitPct").value,
        document.getElementById("mVisitPhone").value,
        document.getElementById("mVisitBranch").value,
        "B.M.S. College of Engineering (BMSCE) — Quick Pop-Up"
    );
    if (ok) {
        closeModal("visitModal");
        e.target.reset();
    }
}

async function lookupTicketByInput(e) {
    e.preventDefault();
    const q = (document.getElementById("tktLookupInput")?.value || "").trim();
    if (!q) return;
    const res = await fetch("/api/tickets/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q })
    });
    const data = await res.json();
    const found = data.tickets || [];
    if (!found.length) {
        alert("No active ticket found matching that Ticket ID or Mobile Number.");
        return;
    }
    found.forEach(t => saveTicketId(t.id));
    document.getElementById("tktLookupInput").value = "";
    await refreshMyTickets(true, true);
}

function buildStepperHtml(t) {
    const st = t.status || "Open";
    if (st === "Cancelled") {
        return `
            <div class="stepper-row">
                <div class="step-node done">✅ 1. Submitted</div>
                <div class="step-node">2. Counselor</div>
                <div class="step-node">3. Slot</div>
                <div class="step-node active-step" style="color:#fca5a5;">❌ Cancelled</div>
            </div>
        `;
    }
    const hasCounselor = t.assigned_to && t.assigned_to !== "Unassigned";
    const isReplied = st === "Replied" || st === "Completed" || !!t.admin_reply || !!t.visit_timing;
    const isCompleted = st === "Completed";

    return `
        <div class="stepper-row">
            <div class="step-node done">✅ 1. Ticket Raised</div>
            <div class="step-node ${hasCounselor || isReplied ? "done" : "active-step"}">
                ${hasCounselor || isReplied ? "✅" : "⏳"} 2. ${hasCounselor ? esc(t.assigned_to) : "Assigning Desk"}
            </div>
            <div class="step-node ${isReplied ? "done" : ""}">
                ${isReplied ? "✅" : "🕒"} 3. ${t.visit_timing ? esc(t.visit_timing) : "Slot Confirmation"}
            </div>
            <div class="step-node ${isCompleted ? "done" : (isReplied ? "active-step" : "")}">
                ${isCompleted ? "🎉" : "🏛️"} 4. ${isCompleted ? "Visit Completed" : "In-Person Visit"}
            </div>
        </div>
    `;
}

async function refreshMyTickets(triggerPopupCheck = true, showManualFeedback = false) {
    const ids = getSavedTicketIds();
    updateTicketCounters(ids.length);

    const syncLabel = document.getElementById("ticketSyncTimestamp");
    if (syncLabel) {
        syncLabel.textContent = `🟢 Live Sync Active • Last checked at ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
    }

    if (!ids.length) {
        const box = document.getElementById("myTicketsList");
        if (box) box.innerHTML = `<p class="muted" style="margin-top:10px;">No active tickets on this device yet. Submit the form above or track an existing ticket by Mobile Number / Ticket ID.</p>`;
        const topAlert = document.getElementById("topTicketAlertBtn");
        if (topAlert) topAlert.style.display = "none";
        return;
    }

    const res = await fetch("/api/tickets/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticket_ids: ids })
    });
    const data = await res.json();
    const list = data.tickets || [];
    cachedUserTickets = list;
    updateTicketCounters(list.length);

    const activeUpdatedCount = list.filter(t => t.status === "Replied" || t.status === "Completed").length;
    const topAlert = document.getElementById("topTicketAlertBtn");
    const topAlertTxt = document.getElementById("topTicketAlertText");
    if (topAlert && topAlertTxt) {
        if (activeUpdatedCount > 0) {
            topAlert.style.display = "inline-flex";
            topAlertTxt.textContent = `${activeUpdatedCount} Confirmed Visit Ticket${activeUpdatedCount > 1 ? "s" : ""}`;
        } else {
            topAlert.style.display = "none";
        }
    }

    const box = document.getElementById("myTicketsList");
    if (box) {
        box.innerHTML = list.map(t => {
            const st = t.status || "Open";
            const waMsg = encodeURIComponent(
                `Hello Vasista Career Solutions, confirming my Visit Ticket ${t.id} (${t.name}) at ${t.branch}${t.visit_timing ? ` — Slot: ${t.visit_timing}` : ""}.`
            );
            const hasAdminDetails = t.admin_reply || t.visit_timing || (t.assigned_to && t.assigned_to !== "Unassigned") || st !== "Open";

            return `
                <div class="ticket-item status-${esc(st.toLowerCase())}">
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                        <div>
                            <strong>${esc(t.id)}</strong> • ${esc(t.name)} (${esc(t.percentage)}) • 📞 ${esc(t.phone)}
                        </div>
                        <span class="status-badge status-${esc(st)}">${esc(st)}</span>
                    </div>

                    <p class="muted" style="margin-top:6px;">
                        📍 <strong>Branch:</strong> ${esc(t.branch)} &nbsp;|&nbsp; 🎓 <strong>Program:</strong> ${esc(t.interest)}
                    </p>

                    ${buildStepperHtml(t)}

                    ${hasAdminDetails ? `
                        <div class="counselor-reply-banner">
                            <div>👤 <strong>Assigned Counselor:</strong> ${esc(t.assigned_to || "Admissions Desk")}</div>
                            ${t.visit_timing ? `<div>🕒 <strong>Visiting Slot:</strong> <strong>${esc(t.visit_timing)}</strong></div>` : ""}
                            ${t.admin_reply ? `<div style="margin-top:4px;">💬 <strong>Counselor Message:</strong> ${esc(t.admin_reply)}</div>` : ""}
                        </div>
                    ` : `<p class="muted" style="margin-top:6px;">⏳ Your ticket is active in our queue. You will get a live Pop-Up alert as soon as a counselor assigns your slot.</p>`}

                    <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;">
                        <button type="button" class="primary-btn" style="padding:7px 13px; font-size:0.82rem;" onclick="openTicketPassById('${esc(t.id)}')">🎫 View Digital Visit Pass</button>
                        <a href="https://wa.me/${waDigits()}?text=${waMsg}" target="_blank" rel="noopener" class="wa-pill">💬 WhatsApp Desk</a>
                    </div>
                </div>
            `;
        }).join("");
    }

    if (triggerPopupCheck) {
        const seenUpdates = JSON.parse(localStorage.getItem("vasista_seen_updates") || "{}");
        let popped = false;
        for (const t of list) {
            const stamp = t.updated_at || t.replied_at || "";
            const isUpdatedByAdmin = (t.status && t.status !== "Open") || !!t.admin_reply || !!t.visit_timing || (t.assigned_to && t.assigned_to !== "Unassigned");
            if (isUpdatedByAdmin && stamp && seenUpdates[t.id] !== stamp) {
                seenUpdates[t.id] = stamp;
                localStorage.setItem("vasista_seen_updates", JSON.stringify(seenUpdates));
                showTicketPopupCard(t, true);
                popped = true;
                break;
            }
        }
        if (!popped && showManualFeedback) {
            alert("Your tickets are synced and up to date!");
        }
    }
}

function launchSelectedWhatsApp() {
    const topic = document.querySelector('input[name="waTopic"]:checked')?.value || "Admissions Inquiry";
    window.open(`https://wa.me/${waDigits()}?text=${encodeURIComponent("Hello Vasista Career Solutions, I need help with: " + topic)}`, "_blank", "noopener");
}

// ============================================================================
// 4. MODULAR ADMIN PANEL CONTROLLER (7 SEPARATE MODULES)
// ============================================================================
function switchAdminModule(modId) {
    document.querySelectorAll(".mod-tab").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.mod === modId);
    });
    document.querySelectorAll(".admin-mod-pane").forEach(pane => {
        pane.classList.toggle("active", pane.id === modId);
    });
}

async function syncPublicCatalog() {
    const res = await fetch("/api/public/state");
    const data = await res.json();
    portalState = data;
    document.documentElement.setAttribute("data-theme", data.settings.theme || "premium");
    hydrateBrandAndFormOptions();
    renderColleges();
}

async function loadAdminDashboard() {
    if (!adminToken) return;
    const res = await fetch("/api/admin/dashboard", {
        headers: { "X-Admin-Token": adminToken }
    });
    if (!res.ok) {
        lockAndHideAdmin();
        return;
    }
    adminData = await res.json();
    const p = adminData.user.permissions || {};
    const isSuper = adminData.user.role === "Super Admin";

    document.getElementById("adminUserBanner").textContent =
        `Signed in as ${adminData.user.username} • Role: ${adminData.user.role}`;

    document.getElementById("tabBtnTickets").style.display = (isSuper || p.view_tickets || p.reply_tickets) ? "inline-flex" : "none";
    document.getElementById("tabBtnColleges").style.display = (isSuper || p.edit_colleges || p.edit_prices) ? "inline-flex" : "none";
    document.getElementById("tabBtnOcr").style.display = (isSuper || p.use_ocr) ? "inline-flex" : "none";
    document.getElementById("tabBtnCms").style.display = (isSuper || p.edit_settings) ? "inline-flex" : "none";
    document.getElementById("tabBtnSecurity").style.display = (isSuper || p.manage_roles) ? "inline-flex" : "none";
    document.getElementById("tabBtnLogs").style.display = (isSuper || p.view_logs) ? "inline-flex" : "none";
    document.getElementById("btnExportBackup").style.display = (isSuper || p.manage_roles) ? "inline-flex" : "none";

    renderAdminOverview();
    renderAdminTickets();
    renderAdminColleges();
    populateCmsAndSecurityForms();
    renderAdminRbac();
    renderAdminLogs();
}

function renderAdminOverview() {
    const cols = adminData?.colleges || [];
    const tkts = adminData?.tickets || [];
    const staff = adminData?.staff || [];
    const shownCount = cols.filter(c => c.visible !== false).length;
    const hiddenCount = cols.length - shownCount;
    const totalCourses = cols.reduce((acc, c) => acc + (c.courses || []).length, 0);
    const openTkts = tkts.filter(t => t.status === "Open").length;
    const repliedTkts = tkts.filter(t => t.status === "Replied" || t.status === "Completed").length;
    const activeStaff = staff.filter(s => s.active !== false).length;

    document.getElementById("adminOpenTktBadge").textContent = openTkts;

    document.getElementById("adminKpiGrid").innerHTML = `
        <div class="kpi-card"><div class="kpi-label">SHOWN COLLEGES</div><div class="kpi-num">${shownCount}</div><div class="muted">${hiddenCount} hidden in vault</div></div>
        <div class="kpi-card"><div class="kpi-label">ACTIVE COURSES</div><div class="kpi-num">${totalCourses}</div><div class="muted">5-column fee structures</div></div>
        <div class="kpi-card"><div class="kpi-label">OPEN TICKETS</div><div class="kpi-num">${openTkts}</div><div class="muted">${repliedTkts} scheduled / replied</div></div>
        <div class="kpi-card"><div class="kpi-label">ACTIVE STAFF</div><div class="kpi-num">${activeStaff}</div><div class="muted">RBAC role-protected</div></div>
        <div class="kpi-card"><div class="kpi-label">PII PROTECTION</div><div class="kpi-num">${adminData?.settings?.mask_student_pii ? "ON" : "OFF"}</div><div class="muted">Session TTL: ${adminData?.settings?.session_hours || 12}h</div></div>
    `;
}

// ============================================================================
// MODULE 2: TICKET DESK & VISIT SCHEDULER
// ============================================================================
function renderAdminTickets() {
    const box = document.getElementById("adminTicketsList");
    const statusFilter = document.getElementById("tktFilterStatus")?.value || "ALL";
    const branchFilter = document.getElementById("tktFilterBranch")?.value || "ALL";
    const searchQ = (document.getElementById("tktFilterSearch")?.value || "").toLowerCase().trim();
    const staffList = (adminData?.staff || []).filter(s => s.active !== false);
    const isSuper = adminData?.user?.role === "Super Admin";

    const filtered = (adminData?.tickets || []).filter(t => {
        if (statusFilter !== "ALL" && t.status !== statusFilter) return false;
        if (branchFilter !== "ALL" && !(t.branch || "").toLowerCase().includes(branchFilter.toLowerCase())) return false;
        if (searchQ) {
            const hay = `${t.id} ${t.name} ${t.phone} ${t.interest} ${t.assigned_to}`.toLowerCase();
            if (!hay.includes(searchQ)) return false;
        }
        return true;
    });

    if (!filtered.length) {
        box.innerHTML = `<p class="muted">No student visit tickets match the current filter.</p>`;
        return;
    }

    box.innerHTML = filtered.map(t => {
        const cleanDigits = String(t.phone || "").replace(/\D/g, "");
        const waButton = cleanDigits.length >= 10
            ? `<a href="https://wa.me/${cleanDigits}?text=${encodeURIComponent(`Hello ${t.name}, regarding your Vasista Career Solutions visit ticket ${t.id} (${t.branch}): ${t.visit_timing || "Please confirm your visit slot."}`)}" target="_blank" rel="noopener" class="wa-pill">📲 WhatsApp Student</a>`
            : "";

        return `
            <div class="ticket-item">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                    <div>
                        <strong>${esc(t.id)}</strong> — ${esc(t.name)} | Marks: <strong>${esc(t.percentage)}</strong> | 📞 <strong>${esc(t.phone)}</strong>
                        <span class="status-badge status-${esc(t.status)}">${esc(t.status)}</span>
                    </div>
                    <div style="display:flex; gap:8px; align-items:center;">
                        ${waButton}
                        ${isSuper ? `<button type="button" class="danger-btn" style="padding:5px 10px;" onclick="deleteAdminTicket('${esc(t.id)}')">🗑️</button>` : ""}
                    </div>
                </div>
                <p class="muted" style="margin-top:4px;">Branch: ${esc(t.branch)} | Course: ${esc(t.interest)} | Submitted: ${esc(t.created_at)}</p>

                <div class="form-grid" style="margin-top:10px;">
                    <div>
                        <label>Ticket Status</label>
                        <select id="tStat-${esc(t.id)}">
                            <option value="Open" ${t.status === "Open" ? "selected" : ""}>Open</option>
                            <option value="Replied" ${t.status === "Replied" ? "selected" : ""}>Replied (Trigger Pop-Up)</option>
                            <option value="Completed" ${t.status === "Completed" ? "selected" : ""}>Completed Visit</option>
                            <option value="Cancelled" ${t.status === "Cancelled" ? "selected" : ""}>Cancelled</option>
                        </select>
                    </div>
                    <div>
                        <label>Assign Employee Counselor</label>
                        <select id="tAssign-${esc(t.id)}">
                            <option value="Unassigned">Unassigned</option>
                            ${staffList.map(s => `<option value="${esc(s.full_name)}" ${t.assigned_to === s.full_name ? "selected" : ""}>${esc(s.full_name)} (${esc(s.role)})</option>`).join("")}
                        </select>
                    </div>
                    <div>
                        <label>Scheduled Visiting Slot / Timings</label>
                        <input type="text" id="tTime-${esc(t.id)}" value="${esc(t.visit_timing || "Tomorrow, 11:30 AM")}" placeholder="e.g., Tomorrow, 11:30 AM">
                    </div>
                    <div>
                        <label>Counselor Reply Message (Shown in Student Pop-Up)</label>
                        <input type="text" id="tMsg-${esc(t.id)}" value="${esc(t.admin_reply || "")}" placeholder="Enter instructions & desk details...">
                    </div>
                </div>

                <div class="tpl-chips">
                    <button type="button" class="tpl-chip" onclick="applyTicketTemplate('${esc(t.id)}', 'Slot confirmed at Jayanagar Desk 1. Please bring 10th & 12th marks cards for merit concession review.')">⚡ Jayanagar Slot Confirmed</button>
                    <button type="button" class="tpl-chip" onclick="applyTicketTemplate('${esc(t.id)}', 'Slot confirmed at Sanjay Nagar Office. Senior Admission Counselor assigned for direct quota breakdown.')">⚡ Sanjay Nagar Slot Confirmed</button>
                    <button type="button" class="tpl-chip" onclick="applyTicketTemplate('${esc(t.id)}', 'Eligible for Merit-cum-Management fee concession. Visit office to lock your seat package.')">⚡ Merit Concession Approved</button>
                </div>

                <button type="button" class="primary-btn" style="margin-top:10px;" onclick="saveTicketUpdate('${esc(t.id)}')">📨 Save &amp; Push Live Update to User Panel</button>
            </div>
        `;
    }).join("");
}

function applyTicketTemplate(tid, msg) {
    const inp = document.getElementById(`tMsg-${tid}`);
    const stat = document.getElementById(`tStat-${tid}`);
    if (inp) inp.value = msg;
    if (stat) stat.value = "Replied";
}

async function saveTicketUpdate(tid) {
    const res = await fetch(`/api/admin/tickets/${tid}/update`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({
            status: document.getElementById(`tStat-${tid}`).value,
            assigned_to: document.getElementById(`tAssign-${tid}`).value,
            visit_timing: document.getElementById(`tTime-${tid}`).value,
            admin_reply: document.getElementById(`tMsg-${tid}`).value
        })
    });
    const data = await res.json();
    if (!res.ok) {
        alert(data.error || "Failed to update ticket");
        return;
    }
    loadAdminDashboard();
    refreshMyTickets(false, false);
    alert(`Ticket ${tid} updated! The User Panel will reflect this update and pop up automatically.`);
}

async function deleteAdminTicket(tid) {
    if (!confirm(`Delete ticket ${tid} permanently?`)) return;
    const res = await fetch(`/api/admin/tickets/${tid}`, {
        method: "DELETE",
        headers: { "X-Admin-Token": adminToken }
    });
    if (res.ok) loadAdminDashboard();
}

// ============================================================================
// MODULE 3 & 4: COLLEGES, COURSES, INLINE FEE EDITOR & OCR
// ============================================================================
function handlePhotoUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement("canvas");
            const scale = Math.min(1, 800 / img.width);
            canvas.width = img.width * scale;
            canvas.height = img.height * scale;
            canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
            uploadedPhotoBase64 = canvas.toDataURL("image/jpeg", 0.78);
        };
        img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
}

function resetCollegeForm() {
    document.getElementById("editColId").value = "";
    document.getElementById("collegeFormTitle").textContent = "➕ Add / Edit Institution & Photo";
    document.getElementById("adminCollegeForm").reset();
    uploadedPhotoBase64 = "";
}

function startEditCollege(cid) {
    const col = (adminData?.colleges || []).find(c => c.id === cid);
    if (!col) return;
    document.getElementById("editColId").value = col.id;
    document.getElementById("collegeFormTitle").textContent = `✏️ Editing Institution: ${col.name}`;
    document.getElementById("colName").value = col.name;
    document.getElementById("colStream").value = col.stream;
    document.getElementById("colLocation").value = col.location;
    document.getElementById("colAccred").value = col.accreditation;
    document.getElementById("colDetails").value = col.details;
    document.getElementById("colPhotoUrl").value = (col.photo || "").startsWith("http") ? col.photo : "";
    document.getElementById("colVisible").value = String(col.visible !== false);
    uploadedPhotoBase64 = "";
    document.getElementById("adminCollegeFormSection").scrollIntoView({ behavior: "smooth" });
}

async function saveCollegeForm(e) {
    e.preventDefault();
    const urlVal = (document.getElementById("colPhotoUrl").value || "").trim();
    const payload = {
        id: document.getElementById("editColId").value || null,
        name: document.getElementById("colName").value,
        stream: document.getElementById("colStream").value,
        location: document.getElementById("colLocation").value,
        accreditation: document.getElementById("colAccred").value,
        details: document.getElementById("colDetails").value,
        visible: document.getElementById("colVisible").value === "true"
    };
    if (uploadedPhotoBase64) payload.photo = uploadedPhotoBase64;
    else if (urlVal) payload.photo = urlVal;

    const res = await fetch("/api/admin/colleges", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
        alert(data.error || "Failed to save college");
        return;
    }
    resetCollegeForm();
    await syncPublicCatalog();
    loadAdminDashboard();
}

async function toggleCollegeVis(cid) {
    const res = await fetch(`/api/admin/colleges/${cid}/toggle`, {
        method: "POST",
        headers: { "X-Admin-Token": adminToken }
    });
    if (res.ok) {
        await syncPublicCatalog();
        loadAdminDashboard();
    }
}

async function removeCollege(cid) {
    if (!confirm("Delete this college permanently?")) return;
    const res = await fetch(`/api/admin/colleges/${cid}`, {
        method: "DELETE",
        headers: { "X-Admin-Token": adminToken }
    });
    if (res.ok) {
        await syncPublicCatalog();
        loadAdminDashboard();
    } else {
        const d = await res.json();
        alert(d.error || "Delete failed");
    }
}

function renderAdminColleges() {
    const box = document.getElementById("adminCollegesList");
    const ocrSel = document.getElementById("ocrCollegeSelect");
    const cols = adminData?.colleges || [];
    ocrSel.innerHTML = cols.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");

    box.innerHTML = cols.map(col => `
        <div class="admin-col-item">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <div>
                    <strong>${esc(col.name)}</strong> (${esc(col.stream)})
                    <span class="stream-chip">${col.visible !== false ? "Shown on User Portal" : "Hidden from User Portal"}</span>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                    <button type="button" class="secondary-btn" onclick="startEditCollege('${esc(col.id)}')">✏️ Edit Details/Photo</button>
                    <button type="button" class="secondary-btn" onclick="toggleCollegeVis('${esc(col.id)}')">👁️ ${col.visible !== false ? "Hide" : "Unhide / Show"}</button>
                    <button type="button" class="danger-btn" onclick="removeCollege('${esc(col.id)}')">🗑️ Delete</button>
                </div>
            </div>
            <div class="table-scroll">
                <table class="fee-table" id="tbl-${esc(col.id)}">
                    <thead>
                        <tr>
                            <th>Course Name</th>
                            <th>Duration</th>
                            <th>Year-Wise Fee</th>
                            <th>Posted Total Package</th>
                            <th>Our Total Package</th>
                            <th>Discount</th>
                            <th>Remove</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${(col.courses || []).map(crs => `
                            <tr>
                                <td><input type="text" class="c-name" value="${esc(crs.name)}"></td>
                                <td><input type="text" class="c-dur" value="${esc(crs.duration)}" style="width:90px;"></td>
                                <td><input type="number" class="c-yr" value="${crs.year_wise_fee}" style="width:110px;"></td>
                                <td><input type="number" class="c-reg" value="${crs.total_package}" style="width:120px;"></td>
                                <td><input type="number" class="c-our" value="${crs.our_total_package}" style="width:120px;"></td>
                                <td><span class="disc-pill">${crs.discount_pct}% (${inr(crs.discount_amount)})</span></td>
                                <td><button type="button" class="danger-btn" style="padding:5px 9px;" onclick="this.closest('tr').remove()">✕</button></td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button type="button" class="secondary-btn" onclick="appendEmptyCourseRow('${esc(col.id)}')">➕ Add Course Row</button>
                <button type="button" class="primary-btn" onclick="saveInlinePrices('${esc(col.id)}')">💾 Save Course &amp; Posted Prices</button>
            </div>
        </div>
    `).join("");
}

function appendEmptyCourseRow(cid) {
    const tbody = document.querySelector(`#tbl-${cid} tbody`);
    if (!tbody) return;
    const tr = document.createElement("tr");
    tr.innerHTML = `
        <td><input type="text" class="c-name" placeholder="New Course Name"></td>
        <td><input type="text" class="c-dur" value="4 Years" style="width:90px;"></td>
        <td><input type="number" class="c-yr" value="150000" style="width:110px;"></td>
        <td><input type="number" class="c-reg" value="700000" style="width:120px;"></td>
        <td><input type="number" class="c-our" value="590000" style="width:120px;"></td>
        <td><span class="muted">Auto</span></td>
        <td><button type="button" class="danger-btn" style="padding:5px 9px;" onclick="this.closest('tr').remove()">✕</button></td>
    `;
    tbody.appendChild(tr);
}

async function saveInlinePrices(cid) {
    const rows = document.querySelectorAll(`#tbl-${cid} tbody tr`);
    const courses = Array.from(rows).map(tr => ({
        name: tr.querySelector(".c-name").value.trim(),
        duration: tr.querySelector(".c-dur").value.trim() || "4 Years",
        year_wise_fee: tr.querySelector(".c-yr").value,
        total_package: tr.querySelector(".c-reg").value,
        our_total_package: tr.querySelector(".c-our").value
    })).filter(c => c.name);

    const res = await fetch(`/api/admin/colleges/${cid}/courses`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({ courses })
    });
    if (res.ok) {
        await syncPublicCatalog();
        loadAdminDashboard();
        alert("Course & Posted Prices updated live on User Dashboard!");
    } else {
        const d = await res.json();
        alert(d.error || "Failed to update prices");
    }
}

async function runOcrImageScan(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const statusEl = document.getElementById("ocrStatus");
    statusEl.textContent = "Scanning fee structure image with Tesseract OCR...";
    try {
        const result = await Tesseract.recognize(file, "eng");
        document.getElementById("ocrTextArea").value = result.data.text || "";
        statusEl.textContent = "OCR scan complete! Review lines below and click Auto-Update Website Courses.";
    } catch (err) {
        statusEl.textContent = "OCR scan failed; you can paste fee lines manually.";
    }
}

async function importOcrCourses() {
    const res = await fetch("/api/admin/ocr-import", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({
            college_id: document.getElementById("ocrCollegeSelect").value,
            default_discount_pct: document.getElementById("ocrDefaultDisc").value,
            ocr_text: document.getElementById("ocrTextArea").value
        })
    });
    const data = await res.json();
    if (!res.ok) {
        alert(data.error || "OCR Import failed");
        return;
    }
    await syncPublicCatalog();
    loadAdminDashboard();
    alert(`Auto-updated ${data.imported_count} course(s) on the live portal!`);
}

// ============================================================================
// MODULE 5 & 6: PORTAL CMS SETTINGS, SECURITY HARDENING & EMPLOYEE RBAC
// ============================================================================
function populateCmsAndSecurityForms() {
    const s = adminData?.settings || {};
    if (document.getElementById("cmsBrandName")) document.getElementById("cmsBrandName").value = s.consultancy_name || "";
    if (document.getElementById("cmsTagline")) document.getElementById("cmsTagline").value = s.tagline || "";
    if (document.getElementById("cmsHeroTitle")) document.getElementById("cmsHeroTitle").value = s.hero_title || "";
    if (document.getElementById("cmsHeroSub")) document.getElementById("cmsHeroSub").value = s.hero_subtitle || "";
    if (document.getElementById("cmsWhatsapp")) document.getElementById("cmsWhatsapp").value = s.whatsapp_number || "";
    if (document.getElementById("cmsJayAddr")) document.getElementById("cmsJayAddr").value = s.office_jayanagar || "";
    if (document.getElementById("cmsJayHours")) document.getElementById("cmsJayHours").value = s.office_jayanagar_hours || "";
    if (document.getElementById("cmsSanAddr")) document.getElementById("cmsSanAddr").value = s.office_sanjaynagar || "";
    if (document.getElementById("cmsSanHours")) document.getElementById("cmsSanHours").value = s.office_sanjaynagar_hours || "";

    if (document.getElementById("secMaskPii")) document.getElementById("secMaskPii").value = String(!!s.mask_student_pii);
    if (document.getElementById("secSessionHours")) document.getElementById("secSessionHours").value = s.session_hours || 12;
}

async function savePortalTheme(theme) {
    const res = await fetch("/api/admin/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({ theme })
    });
    if (res.ok) {
        document.documentElement.setAttribute("data-theme", theme);
        await syncPublicCatalog();
        loadAdminDashboard();
    } else {
        const d = await res.json();
        alert(d.error || "Permission denied");
    }
}

async function savePortalContentSettings(e) {
    e.preventDefault();
    const res = await fetch("/api/admin/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({
            consultancy_name: document.getElementById("cmsBrandName").value,
            tagline: document.getElementById("cmsTagline").value,
            hero_title: document.getElementById("cmsHeroTitle").value,
            hero_subtitle: document.getElementById("cmsHeroSub").value,
            whatsapp_number: document.getElementById("cmsWhatsapp").value,
            office_jayanagar: document.getElementById("cmsJayAddr").value,
            office_jayanagar_hours: document.getElementById("cmsJayHours").value,
            office_sanjaynagar: document.getElementById("cmsSanAddr").value,
            office_sanjaynagar_hours: document.getElementById("cmsSanHours").value
        })
    });
    const data = await res.json();
    if (!res.ok) {
        alert(data.error || "Failed to update settings");
        return;
    }
    await syncPublicCatalog();
    loadAdminDashboard();
    alert("Portal content, office addresses, and WhatsApp settings published live!");
}

async function saveSecuritySettings(e) {
    e.preventDefault();
    const res = await fetch("/api/admin/security", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({
            mask_student_pii: document.getElementById("secMaskPii").value === "true",
            session_hours: document.getElementById("secSessionHours").value,
            new_master_password: document.getElementById("secNewMasterPass").value
        })
    });
    const data = await res.json();
    if (!res.ok) {
        alert(data.error || "Failed to update security settings");
        return;
    }
    document.getElementById("secNewMasterPass").value = "";
    loadAdminDashboard();
    alert("Security policies saved successfully!");
}

async function revokeAllSessions() {
    if (!confirm("Force log out all other active admin & staff sessions immediately?")) return;
    const res = await fetch("/api/admin/security", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({ revoke_all_sessions: true })
    });
    const data = await res.json();
    if (res.ok && data.new_token) {
        adminToken = data.new_token;
        sessionStorage.setItem("vasista_admin_token", adminToken);
        loadAdminDashboard();
        alert("All other sessions have been invalidated!");
    }
}

function renderAdminRbac() {
    const roles = adminData?.roles || {};
    const roleNames = Object.keys(roles);
    if (!roleNames.length) return;

    document.getElementById("roleSelect").innerHTML = roleNames
        .filter(r => r !== "Super Admin")
        .map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join("");
    document.getElementById("staffRoleSelect").innerHTML = roleNames
        .map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join("");
    populateRoleCheckboxes();

    const tbody = document.getElementById("staffTableBody");
    tbody.innerHTML = (adminData.staff || []).map(s => {
        const isRoot = s.username.toLowerCase() === "superadmin";
        return `
            <tr>
                <td><strong>${esc(s.full_name)}</strong></td>
                <td>${esc(s.username)}</td>
                <td>
                    ${isRoot ? `<strong>Super Admin</strong>` : `
                        <select onchange="updateStaffMember('${esc(s.username)}', {role: this.value})">
                            ${roleNames.map(r => `<option value="${esc(r)}" ${s.role === r ? "selected" : ""}>${esc(r)}</option>`).join("")}
                        </select>
                    `}
                </td>
                <td>${esc(s.branch || "All Branches")}</td>
                <td><span class="stream-chip">${s.active !== false ? "Active" : "Suspended"}</span></td>
                <td>
                    ${isRoot ? `<span class="muted">Primary Owner</span>` : `
                        <div style="display:flex; gap:6px; flex-wrap:wrap;">
                            <button type="button" class="secondary-btn" style="padding:5px 9px;" onclick="resetStaffPassword('${esc(s.username)}')">🔑 Reset Pwd</button>
                            <button type="button" class="secondary-btn" style="padding:5px 9px;" onclick="updateStaffMember('${esc(s.username)}', {active: ${s.active === false}})">${s.active !== false ? "⏸️ Suspend" : "▶️ Activate"}</button>
                            <button type="button" class="danger-btn" style="padding:5px 9px;" onclick="removeStaffMember('${esc(s.username)}')">✕</button>
                        </div>
                    `}
                </td>
            </tr>
        `;
    }).join("");
}

function populateRoleCheckboxes() {
    const rName = document.getElementById("roleSelect").value;
    const perms = (adminData?.roles || {})[rName] || {};
    document.getElementById("rolePermsGrid").innerHTML = ALL_PERM_KEYS.map(k => `
        <label><input type="checkbox" id="perm-${k}" ${perms[k] ? "checked" : ""}> ${k}</label>
    `).join("");
}

function promptNewRole() {
    const name = prompt("Enter new employee role title (e.g., Branch Manager - Jayanagar):");
    if (!name || !name.trim()) return;
    const clean = name.trim();
    const sel = document.getElementById("roleSelect");
    const opt = document.createElement("option");
    opt.value = clean;
    opt.textContent = clean;
    sel.appendChild(opt);
    sel.value = clean;
    document.getElementById("rolePermsGrid").innerHTML = ALL_PERM_KEYS.map(k => `
        <label><input type="checkbox" id="perm-${k}"> ${k}</label>
    `).join("");
}

async function saveRolePermissions() {
    const role_name = document.getElementById("roleSelect").value;
    const permissions = {};
    ALL_PERM_KEYS.forEach(k => { permissions[k] = !!document.getElementById(`perm-${k}`)?.checked; });
    const res = await fetch("/api/admin/roles", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({ role_name, permissions })
    });
    if (res.ok) {
        alert(`Permissions saved for role '${role_name}'!`);
        loadAdminDashboard();
    }
}

async function hireStaffMember(e) {
    e.preventDefault();
    const res = await fetch("/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({
            full_name: document.getElementById("staffFullName").value,
            username: document.getElementById("staffUsername").value,
            password: document.getElementById("staffPassword").value,
            role: document.getElementById("staffRoleSelect").value,
            branch: document.getElementById("staffBranchSelect").value
        })
    });
    const data = await res.json();
    if (!res.ok) {
        alert(data.error || "Could not create employee");
        return;
    }
    e.target.reset();
    loadAdminDashboard();
    alert("Employee login account created!");
}

async function updateStaffMember(uname, patch) {
    const res = await fetch(`/api/admin/staff/${encodeURIComponent(uname)}/update`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify(patch)
    });
    if (res.ok) loadAdminDashboard();
}

function resetStaffPassword(uname) {
    const pwd = prompt(`Enter new password for employee '${uname}' (min 4 chars):`);
    if (!pwd || pwd.trim().length < 4) return;
    updateStaffMember(uname, { new_password: pwd.trim() });
    alert(`Password updated for '${uname}'.`);
}

async function removeStaffMember(uname) {
    if (!confirm(`Remove employee account '${uname}' permanently?`)) return;
    const res = await fetch(`/api/admin/staff/${encodeURIComponent(uname)}`, {
        method: "DELETE",
        headers: { "X-Admin-Token": adminToken }
    });
    if (res.ok) loadAdminDashboard();
}

async function downloadPortalBackup() {
    const res = await fetch("/api/admin/export", { headers: { "X-Admin-Token": adminToken } });
    if (!res.ok) return;
    const data = await res.json();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vasista-portal-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
}

// ============================================================================
// MODULE 7: AUDIT LOGS
// ============================================================================
function renderAdminLogs() {
    const tbody = document.getElementById("adminLogsBody");
    tbody.innerHTML = (adminData?.logs || []).map(l => `
        <tr>
            <td>${esc(l.time)}</td>
            <td><strong>${esc(l.actor)}</strong></td>
            <td><span class="muted">${esc(l.role || "Staff")}</span></td>
            <td><span class="stream-chip">${esc(l.action)}</span></td>
            <td>${esc(l.detail)}</td>
        </tr>
    `).join("");
}

async function clearAuditLogs() {
    if (!confirm("Clear audit log history?")) return;
    const res = await fetch("/api/admin/logs/clear", {
        method: "POST",
        headers: { "X-Admin-Token": adminToken }
    });
    if (res.ok) loadAdminDashboard();
}

// ============================================================================
// 5. MENU-AWARE & POP-UP-LINKED AI CHATBOT CONTROLLER
// ============================================================================
function toggleVasistaChat(forceState) {
    const box = document.getElementById("vasistaChatBox");
    if (!box) return;
    if (typeof forceState === "boolean") box.classList.toggle("open", forceState);
    else box.classList.toggle("open");
}

function sendQuickChat(text) {
    const input = document.getElementById("vasistaChatInput");
    if (input) {
        input.value = text;
        submitVasistaChat(new Event("submit"));
    }
}

function executeChatAction(act) {
    if (!act || !act.type) return;
    if (act.type === "menu") switchView(act.view || "All");
    else if (act.type === "college_modal" && act.college_id) openCollegeModal(act.college_id);
    else if (act.type === "ticket_modal") openVisitModal(act.branch || "");
    else if (act.type === "my_tickets") switchView("tickets");
    else if (act.type === "office_view") switchView("offices");
    else if (act.type === "whatsapp" && act.url) window.open(act.url, "_blank", "noopener");
}

async function submitVasistaChat(e) {
    e.preventDefault();
    const input = document.getElementById("vasistaChatInput");
    const feed = document.getElementById("vasistaChatMessages");
    const chipsBox = document.getElementById("vasistaChatChips");
    const text = (input.value || "").trim();
    if (!text) return;

    if (text.toLowerCase() === "/admin" || text.toLowerCase() === "unlock admin") {
        input.value = "";
        toggleVasistaChat(false);
        revealAdminEntrance(true);
        return;
    }

    const userDiv = document.createElement("div");
    userDiv.className = "chat-msg user";
    userDiv.textContent = text;
    feed.appendChild(userDiv);
    input.value = "";
    feed.scrollTop = feed.scrollHeight;

    try {
        const res = await fetch("/api/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message: text })
        });
        const data = await res.json();

        const botDiv = document.createElement("div");
        botDiv.className = "chat-msg bot";
        botDiv.innerHTML = data.reply || "How can I assist you with college admissions today?";

        if (Array.isArray(data.actions) && data.actions.length > 0) {
            const actRow = document.createElement("div");
            actRow.className = "chat-action-row";
            data.actions.forEach(act => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "chat-act-btn";
                btn.textContent = act.label;
                btn.addEventListener("click", () => executeChatAction(act));
                actRow.appendChild(btn);
            });
            botDiv.appendChild(actRow);
        }

        feed.appendChild(botDiv);
        feed.scrollTop = feed.scrollHeight;

        if (chipsBox && Array.isArray(data.suggestions) && data.suggestions.length > 0) {
            chipsBox.innerHTML = "";
            data.suggestions.forEach(sug => {
                const cBtn = document.createElement("button");
                cBtn.type = "button";
                cBtn.textContent = sug;
                cBtn.addEventListener("click", () => sendQuickChat(sug));
                chipsBox.appendChild(cBtn);
            });
        }
    } catch (err) {
        const errDiv = document.createElement("div");
        errDiv.className = "chat-msg bot";
        errDiv.textContent = "⚠️ Connection issue. Ensure Flask is running or reach us on WhatsApp at +91 8431825871.";
        feed.appendChild(errDiv);
    }
}

// ============================================================================
// 6. BOOTSTRAP & SECRET ADMIN UNLOCK TRIGGERS
// ============================================================================
document.addEventListener("DOMContentLoaded", () => {
    hydrateBrandAndFormOptions();
    renderColleges();
    refreshMyTickets(true, false);

    // Poll every 5s and on tab focus so Admin updates pop up on the User Panel immediately
    setInterval(() => refreshMyTickets(true, false), 5000);
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) refreshMyTickets(true, false);
    });

    const params = new URLSearchParams(window.location.search);
    if (params.get("admin") === "1" || params.get("unlock") === "admin") {
        window.history.replaceState({}, document.title, window.location.pathname);
        revealAdminEntrance(true);
    } else if (sessionStorage.getItem("vasista_admin_unlocked") === "1") {
        revealAdminEntrance(false);
    }

    document.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.altKey) && e.shiftKey && e.key.toLowerCase() === "a") {
            e.preventDefault();
            revealAdminEntrance(true);
        }
    });

    const logo = document.getElementById("brandLogoTap");
    if (logo) {
        let taps = 0;
        let timer = null;
        logo.addEventListener("click", () => {
            taps++;
            clearTimeout(timer);
            timer = setTimeout(() => { taps = 0; }, 2500);
            if (taps >= 5) {
                taps = 0;
                revealAdminEntrance(true);
            }
        });
    }
});



// === BEGIN VASISTA_OCR_REVIEW_V2 ===
(function () {
    let collegesCatalog = [];
    const ocrDraftState = {
        collegeId: "",
        collegeMeta: {
            name: "",
            stream: "Engineering & Management",
            location: "Bengaluru, Karnataka",
            rating: 4.5
        },
        feeMode: "year_wise",
        mergeMode: "merge",
        courses: []
    };

    function formatINR(num) {
        const n = Math.round(Number(num) || 0);
        return "₹" + n.toLocaleString("en-IN");
    }

    function escapeHtml(str) {
        return String(str || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function isVisibleElement(el) {
        if (!el) return false;
        const style = window.getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden" && el.offsetParent !== null;
    }

    // Locate the Admin Panel host ONLY (never User Dashboard / storefront)
    function findVisibleAdminHost() {
        const explicitSelectors = [
            "#adminSectionOcr",
            "#ocrSection",
            ".ocr-section",
            "#adminPanel",
            "#adminDashboard",
            "#adminView",
            ".admin-panel",
            ".admin-dashboard",
            ".admin-studio",
            "[data-view='admin']",
            "[data-role-view='admin']"
        ];
        for (const sel of explicitSelectors) {
            const el = document.querySelector(sel);
            if (isVisibleElement(el)) return el;
        }

        // Detect active Admin tab/view via visible Admin-specific headings or controls
        const pathIsAdmin = /\/admin\b/i.test(window.location.pathname) || /#admin\b/i.test(window.location.hash);
        const hasAdminSession = Boolean(
            sessionStorage.getItem("vasista_admin_token") ||
            localStorage.getItem("vasista_admin_token") ||
            sessionStorage.getItem("admin_logged_in") === "true"
        );

        const adminMarkers = Array.from(document.querySelectorAll("h1, h2, h3, h4, .section-title, .card-title"))
            .filter(el => isVisibleElement(el) && /\b(admin\s*(panel|dashboard|studio|console)|audit\s*logs?|role[\s-]*based|rbac|manage\s*colleges)\b/i.test(el.textContent || ""));

        if (adminMarkers.length > 0) {
            const container = adminMarkers[0].closest("section, .tab-pane, .view-section, .dashboard-section, .container, main");
            if (container && isVisibleElement(container)) return container;
        }

        if (pathIsAdmin && hasAdminSession) {
            const mainEl = document.querySelector("main, .container");
            if (isVisibleElement(mainEl)) return mainEl;
        }

        return null;
    }

    function normalizeCourseRow(row, feeMode) {
        const years = Math.max(1, parseInt(row.duration_years, 10) || 4);
        const baseInput = Math.max(0, Number(row.input_base_fee) || 0);
        const ourInput = (row.input_our_fee === "" || row.input_our_fee === null || row.input_our_fee === undefined)
            ? baseInput
            : Math.max(0, Number(row.input_our_fee) || 0);

        let yearWiseFee = 0;
        let totalPackage = 0;
        let ourTotalPackage = 0;

        if (feeMode === "total_package") {
            totalPackage = Math.round(baseInput);
            ourTotalPackage = Math.round(ourInput);
            yearWiseFee = Math.round(totalPackage / years);
        } else {
            yearWiseFee = Math.round(baseInput);
            totalPackage = Math.round(baseInput * years);
            ourTotalPackage = Math.round(ourInput * years);
        }

        const discountAmount = Math.max(0, totalPackage - ourTotalPackage);
        const discountPct = totalPackage > 0
            ? Math.round((discountAmount / totalPackage) * 1000) / 10
            : 0;

        row.duration_years = years;
        row.year_wise_fee = yearWiseFee;
        row.total_package = totalPackage;
        row.our_total_package = ourTotalPackage;
        row.discount_amount = discountAmount;
        row.discount_pct = discountPct;
        return row;
    }

    // Two-way recalculation when Admin edits ANY fee or discount field directly
    function handleCourseFieldEdit(idx, field, rawValue) {
        const row = ocrDraftState.courses[idx];
        if (!row) return;
        const isTotal = ocrDraftState.feeMode === "total_package";

        if (field === "name" || field === "stream" || field === "eligibility" || field === "notes") {
            row[field] = rawValue;
            renderUserPreviewOnly();
            return;
        }

        const num = Math.max(0, Number(rawValue) || 0);

        if (field === "duration_years") {
            row.duration_years = Math.max(1, Math.min(6, Math.round(num) || 1));
            normalizeCourseRow(row, ocrDraftState.feeMode);
        } else if (field === "input_base_fee") {
            row.input_base_fee = Math.round(num);
            if ((Number(row.input_our_fee) || 0) === 0) {
                row.input_our_fee = row.input_base_fee;
            }
            normalizeCourseRow(row, ocrDraftState.feeMode);
        } else if (field === "input_our_fee") {
            row.input_our_fee = Math.round(num);
            normalizeCourseRow(row, ocrDraftState.feeMode);
        } else if (field === "year_wise_fee") {
            const yr = Math.round(num);
            row.year_wise_fee = yr;
            row.total_package = yr * row.duration_years;
            row.input_base_fee = isTotal ? row.total_package : yr;
            row.our_total_package = Math.min(row.our_total_package, row.total_package);
            row.input_our_fee = isTotal ? row.our_total_package : Math.round(row.our_total_package / row.duration_years);
            row.discount_amount = Math.max(0, row.total_package - row.our_total_package);
            row.discount_pct = row.total_package > 0 ? Math.round((row.discount_amount / row.total_package) * 1000) / 10 : 0;
        } else if (field === "total_package") {
            const tot = Math.round(num);
            row.total_package = tot;
            row.year_wise_fee = Math.round(tot / row.duration_years);
            row.input_base_fee = isTotal ? tot : row.year_wise_fee;
            row.our_total_package = Math.min(row.our_total_package, tot);
            row.input_our_fee = isTotal ? row.our_total_package : Math.round(row.our_total_package / row.duration_years);
            row.discount_amount = Math.max(0, tot - row.our_total_package);
            row.discount_pct = tot > 0 ? Math.round((row.discount_amount / tot) * 1000) / 10 : 0;
        } else if (field === "our_total_package") {
            const ourTot = Math.round(num);
            row.our_total_package = ourTot;
            row.input_our_fee = isTotal ? ourTot : Math.round(ourTot / row.duration_years);
            row.discount_amount = Math.max(0, row.total_package - ourTot);
            row.discount_pct = row.total_package > 0 ? Math.round((row.discount_amount / row.total_package) * 1000) / 10 : 0;
        } else if (field === "discount_pct") {
            const pct = Math.max(0, Math.min(100, num));
            row.discount_pct = pct;
            row.discount_amount = Math.round(row.total_package * (pct / 100));
            row.our_total_package = Math.max(0, row.total_package - row.discount_amount);
            row.input_our_fee = isTotal ? row.our_total_package : Math.round(row.our_total_package / row.duration_years);
        } else if (field === "discount_amount") {
            const damt = Math.max(0, Math.min(row.total_package, Math.round(num)));
            row.discount_amount = damt;
            row.our_total_package = Math.max(0, row.total_package - damt);
            row.input_our_fee = isTotal ? row.our_total_package : Math.round(row.our_total_package / row.duration_years);
            row.discount_pct = row.total_package > 0 ? Math.round((damt / row.total_package) * 1000) / 10 : 0;
        }

        // Sync sibling inputs inside the same course card without losing focus on the active input
        const card = document.querySelector(`.ocr-v2-course-card[data-card-idx="${idx}"]`);
        if (card) {
            const syncMap = {
                duration_years: row.duration_years,
                input_base_fee: row.input_base_fee,
                input_our_fee: row.input_our_fee,
                year_wise_fee: row.year_wise_fee,
                total_package: row.total_package,
                our_total_package: row.our_total_package,
                discount_pct: row.discount_pct,
                discount_amount: row.discount_amount
            };
            Object.keys(syncMap).forEach(k => {
                if (k === field) return;
                const inp = card.querySelector(`input[data-field="${k}"]`);
                if (inp) inp.value = syncMap[k];
            });
        }
        renderUserPreviewOnly();
    }

    function parseYearWiseClientSide(rawText) {
        const inferYears = (name, line) => {
            const m = line.toLowerCase().match(/\b([1-6])\s*(?:year|years|yr|yrs|y)\b/);
            if (m) return parseInt(m[1], 10);
            const c = name.toLowerCase();
            if (/mbbs|b\.arch|barch|pharm\.d|ballb|bba llb/.test(c)) return 5;
            if (/b\.tech|btech|b\.e\b|engineering|bpt|b\.pharm|bpharm|nursing/.test(c)) return 4;
            if (/mba|pgdm|m\.tech|mtech|mca|m\.com|mcom|m\.sc|msc/.test(c)) return 2;
            if (/b\.com|bcom|bba|bca|b\.sc|bsc|b\.a\b/.test(c)) return 3;
            return 4;
        };

        const extractAmounts = (text) => {
            const cleaned = text.replace(/,/g, "").replace(/₹/g, " ");
            const out = [];
            let m;
            const lakhRe = /(\d+(?:\.\d+)?)\s*(?:lakh|lakhs|lac|lacs|l)\b/gi;
            while ((m = lakhRe.exec(cleaned)) !== null) {
                const v = Math.round(parseFloat(m[1]) * 100000);
                if (v >= 5000 && !out.includes(v)) out.push(v);
            }
            const kRe = /(\d+(?:\.\d+)?)\s*k\b/gi;
            while ((m = kRe.exec(cleaned)) !== null) {
                const v = Math.round(parseFloat(m[1]) * 1000);
                if (v >= 5000 && !out.includes(v)) out.push(v);
            }
            const numRe = /(?:rs\.?|inr)?\s*\b(\d{5,8})\b/gi;
            while ((m = numRe.exec(cleaned)) !== null) {
                const v = parseInt(m[1], 10);
                if (![2024, 2025, 2026, 2027, 560011, 560094].includes(v) && v >= 5000 && !out.includes(v)) {
                    out.push(v);
                }
            }
            return out;
        };

        const courses = [];
        let pendingName = "";
        for (const rawLine of (rawText || "").split(/\r?\n/)) {
            const line = rawLine.trim();
            if (line.length < 2) continue;
            const amounts = extractAmounts(line);

            let namePart = line
                .replace(/(?:rs\.?|inr|₹)\s*[\d,\.]+(?:\s*(?:lakh|lakhs|lac|lacs|l|k))?/gi, " ")
                .replace(/\b[\d,]{5,10}\b/g, " ")
                .replace(/\b\d+(?:\.\d+)?\s*(?:lakh|lakhs|lac|lacs|l|k)\b/gi, " ")
                .replace(/\b[1-6]\s*(?:year|years|yr|yrs)\b/gi, " ")
                .replace(/(?:per\s*annum|p\.a\.?|\/yr|\/year|tuition|fee|fees|total|package|annual|yearly)/gi, " ")
                .replace(/[\|\-\:\•\*\[\]\(\)\/_]+/g, " ")
                .replace(/\s{2,}/g, " ")
                .trim();

            if (!amounts.length) {
                if (namePart.length >= 3 && /[a-zA-Z]/.test(namePart)) {
                    pendingName = namePart;
                }
                continue;
            }

            if (namePart.length < 3 && pendingName) {
                namePart = pendingName;
                pendingName = "";
            } else if (namePart.length >= 3) {
                pendingName = "";
            } else {
                namePart = `Program Option ${courses.length + 1}`;
            }

            const years = inferYears(namePart, line);
            const baseYr = amounts[0];
            const ourYr = (amounts.length > 1 && amounts[1] <= baseYr) ? amounts[1] : baseYr;
            courses.push(normalizeCourseRow({
                name: namePart,
                stream: ocrDraftState.collegeMeta.stream || "General",
                duration_years: years,
                input_base_fee: baseYr,
                input_our_fee: ourYr,
                eligibility: "10+2 / Entrance Merit",
                notes: ""
            }, "year_wise"));
        }
        return courses;
    }

    async function preprocessImageForOcr(file) {
        return new Promise((resolve) => {
            const img = new Image();
            const url = URL.createObjectURL(file);
            img.onload = () => {
                try {
                    const scale = img.width < 1200 ? 2 : 1.5;
                    const canvas = document.createElement("canvas");
                    canvas.width = Math.round(img.width * scale);
                    canvas.height = Math.round(img.height * scale);
                    const ctx = canvas.getContext("2d");
                    ctx.fillStyle = "#ffffff";
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    ctx.filter = "grayscale(100%) contrast(155%) brightness(108%)";
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                    URL.revokeObjectURL(url);
                    resolve(canvas);
                } catch (e) {
                    URL.revokeObjectURL(url);
                    resolve(file);
                }
            };
            img.onerror = () => {
                URL.revokeObjectURL(url);
                resolve(file);
            };
            img.src = url;
        });
    }

    function loadScriptUrl(src) {
        return new Promise((resolve, reject) => {
            const s = document.createElement("script");
            s.src = src;
            s.onload = resolve;
            s.onerror = reject;
            document.head.appendChild(s);
        });
    }

    async function ensureTesseractLoaded() {
        if (window.Tesseract) return window.Tesseract;
        try {
            await loadScriptUrl("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js");
        } catch (_) {
            await loadScriptUrl("https://unpkg.com/tesseract.js@5/dist/tesseract.min.js");
        }
        if (!window.Tesseract) {
            throw new Error("OCR engine could not be downloaded. Paste the fee text into Box 3 below and click Extract.");
        }
        return window.Tesseract;
    }

    function syncSelectedCollegeMeta(collegeId) {
        const found = collegesCatalog.find(c => String(c.id) === String(collegeId));
        if (found) {
            ocrDraftState.collegeMeta = {
                name: found.name || "",
                stream: found.stream || "Engineering & Management",
                location: found.location || "Bengaluru, Karnataka",
                rating: found.rating || 4.5
            };
        } else if (collegeId === "__new__") {
            ocrDraftState.collegeMeta = {
                name: document.getElementById("ocrV2CustomCollege")?.value.trim() || "New College",
                stream: "Engineering & Management",
                location: "Bengaluru, Karnataka",
                rating: 4.5
            };
        }
    }

    async function populateCollegeDropdown() {
        const sel = document.getElementById("ocrV2CollegeSelect");
        if (!sel) return;
        const prev = sel.value;
        let list = [];

        try {
            const r = await fetch("/api/admin/ocr/colleges");
            if (r.ok && (r.headers.get("content-type") || "").includes("json")) {
                const d = await r.json();
                if (d && Array.isArray(d.colleges) && d.colleges.length > 0) {
                    list = d.colleges;
                }
            }
        } catch (_) {}

        if (!list.length) {
            const memCols = (window.PORTAL_STATE && window.PORTAL_STATE.colleges)
                || (window.portalState && window.portalState.colleges)
                || (window.state && window.state.colleges)
                || [];
            if (memCols.length) {
                list = memCols.map((c, i) => ({
                    id: c.id || String(i),
                    name: c.name,
                    stream: c.stream || "General",
                    location: c.location || "Bengaluru, Karnataka",
                    rating: c.rating || 4.5
                }));
            }
        }

        collegesCatalog = list;
        let optionsHtml = list.map(c =>
            `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}${c.stream ? " (" + escapeHtml(c.stream) + ")" : ""}</option>`
        ).join("");
        optionsHtml += `<option value="__new__">+ Add / Create New College...</option>`;

        sel.innerHTML = optionsHtml;
        if (prev && (prev === "__new__" || list.some(c => String(c.id) === String(prev)))) {
            sel.value = prev;
        } else if (list.length > 0) {
            sel.value = String(list[0].id);
        }

        const customWrap = document.getElementById("ocrV2CustomCollegeWrap");
        if (customWrap) customWrap.style.display = sel.value === "__new__" ? "block" : "none";

        ocrDraftState.collegeId = sel.value;
        syncSelectedCollegeMeta(sel.value);
    }

    function renderPrePublishReview() {
        const panel = document.getElementById("ocrV2PrePublishPanel");
        const cardsHost = document.getElementById("ocrV2EditableCards");
        if (!panel || !cardsHost) return;

        panel.style.display = "block";
        const isTotal = ocrDraftState.feeMode === "total_package";

        // Populate Editable College Metadata Bar
        const mName = document.getElementById("ocrV2MetaName");
        const mStream = document.getElementById("ocrV2MetaStream");
        const mLoc = document.getElementById("ocrV2MetaLocation");
        const mRating = document.getElementById("ocrV2MetaRating");
        if (mName) mName.value = ocrDraftState.collegeMeta.name || "";
        if (mStream) mStream.value = ocrDraftState.collegeMeta.stream || "";
        if (mLoc) mLoc.value = ocrDraftState.collegeMeta.location || "";
        if (mRating) mRating.value = ocrDraftState.collegeMeta.rating ?? 4.5;

        // Render Full Editable Cards for Every Extracted Course Row
        cardsHost.innerHTML = ocrDraftState.courses.map((row, idx) => {
            normalizeCourseRow(row, ocrDraftState.feeMode);
            return `
                <div class="ocr-v2-course-card" data-card-idx="${idx}">
                    <div class="ocr-v2-course-card-head">
                        <strong style="color:#38bdf8;font-size:0.86rem;">Course #${idx + 1} — Full Editable Parameters</strong>
                        <div style="display:flex;gap:6px;">
                            <button type="button" class="ocr-v2-btn ocr-v2-btn-ghost ocr-v2-btn-sm" data-dup="${idx}">⧉ Duplicate</button>
                            <button type="button" class="ocr-v2-btn ocr-v2-btn-danger ocr-v2-btn-sm" data-del="${idx}">✕ Remove</button>
                        </div>
                    </div>
                    <div class="ocr-v2-edit-grid">
                        <div style="grid-column: span 2;">
                            <label>Course / Program Name</label>
                            <input type="text" data-idx="${idx}" data-field="name" value="${escapeHtml(row.name)}">
                        </div>
                        <div>
                            <label>Stream / Department</label>
                            <input type="text" data-idx="${idx}" data-field="stream" value="${escapeHtml(row.stream || "")}">
                        </div>
                        <div>
                            <label>Duration (Years)</label>
                            <input type="number" min="1" max="6" data-idx="${idx}" data-field="duration_years" value="${row.duration_years}">
                        </div>
                        <div>
                            <label>${isTotal ? "Extracted Total Fee (₹)" : "Extracted Year-Wise Fee (₹)"}</label>
                            <input type="number" min="0" step="500" data-idx="${idx}" data-field="input_base_fee" value="${row.input_base_fee}">
                        </div>
                        <div>
                            <label>${isTotal ? "Our Offer Total Fee (₹)" : "Our Offer Year-Wise Fee (₹)"}</label>
                            <input type="number" min="0" step="500" data-idx="${idx}" data-field="input_our_fee" value="${row.input_our_fee}">
                        </div>
                        <div>
                            <label>Final Year-Wise Fee (₹/yr)</label>
                            <input type="number" min="0" step="500" data-idx="${idx}" data-field="year_wise_fee" value="${row.year_wise_fee}">
                        </div>
                        <div>
                            <label>Final Total Package (₹)</label>
                            <input type="number" min="0" step="500" data-idx="${idx}" data-field="total_package" value="${row.total_package}">
                        </div>
                        <div>
                            <label>Final Our Total Package (₹)</label>
                            <input type="number" min="0" step="500" data-idx="${idx}" data-field="our_total_package" value="${row.our_total_package}">
                        </div>
                        <div>
                            <label>Discount Percentage (%)</label>
                            <input type="number" min="0" max="100" step="0.1" data-idx="${idx}" data-field="discount_pct" value="${row.discount_pct}">
                        </div>
                        <div>
                            <label>Discount Amount (₹)</label>
                            <input type="number" min="0" step="500" data-idx="${idx}" data-field="discount_amount" value="${row.discount_amount}">
                        </div>
                        <div>
                            <label>Eligibility / Entrance Exam</label>
                            <input type="text" data-idx="${idx}" data-field="eligibility" value="${escapeHtml(row.eligibility || "")}" placeholder="e.g., KCET / COMEDK / Merit">
                        </div>
                        <div style="grid-column: span 2;">
                            <label>Quota / Scholarship / Custom Notes</label>
                            <input type="text" data-idx="${idx}" data-field="notes" value="${escapeHtml(row.notes || "")}" placeholder="e.g., Hostel optional, Early-bird seat lock available">
                        </div>
                    </div>
                </div>
            `;
        }).join("");

        cardsHost.querySelectorAll("input").forEach(inp => {
            inp.addEventListener("input", (e) => {
                const i = parseInt(e.target.dataset.idx, 10);
                const field = e.target.dataset.field;
                handleCourseFieldEdit(i, field, e.target.value);
            });
        });

        cardsHost.querySelectorAll("button[data-dup]").forEach(btn => {
            btn.addEventListener("click", (e) => {
                const i = parseInt(e.target.dataset.dup, 10);
                const copy = JSON.parse(JSON.stringify(ocrDraftState.courses[i]));
                copy.name = copy.name + " (Copy)";
                ocrDraftState.courses.splice(i + 1, 0, copy);
                renderPrePublishReview();
            });
        });

        cardsHost.querySelectorAll("button[data-del]").forEach(btn => {
            btn.addEventListener("click", (e) => {
                const i = parseInt(e.target.dataset.del, 10);
                ocrDraftState.courses.splice(i, 1);
                renderPrePublishReview();
            });
        });

        renderUserPreviewOnly();
    }

    function renderUserPreviewOnly() {
        const previewBody = document.getElementById("ocrV2UserPreviewBody");
        const previewHeader = document.getElementById("ocrV2PreviewCollegeTitle");
        if (!previewBody) return;

        const isTotal = ocrDraftState.feeMode === "total_package";
        if (previewHeader) {
            previewHeader.textContent = `👁️ Pre-Publish Verification — How "${ocrDraftState.collegeMeta.name || "Target College"}" Will Render on User Dashboard (${isTotal ? "Total Package Mode" : "Year-Wise Fee Mode"})`;
        }

        previewBody.innerHTML = ocrDraftState.courses.map(row => `
            <tr>
                <td>
                    <strong>${escapeHtml(row.name)}</strong> <small>(${row.duration_years} Yrs)</small>
                    ${row.eligibility ? `<br><small style="color:#94a3b8;">Eligibility: ${escapeHtml(row.eligibility)}</small>` : ""}
                    ${row.notes ? `<br><small style="color:#38bdf8;">${escapeHtml(row.notes)}</small>` : ""}
                </td>
                <td>${formatINR(row.year_wise_fee)}/yr</td>
                <td><s>${formatINR(row.total_package)}</s></td>
                <td><strong style="color:#38bdf8;">${formatINR(row.our_total_package)}</strong></td>
                <td><span class="ocr-v2-badge">${row.discount_pct}% OFF</span></td>
                <td>Save ${formatINR(row.discount_amount)}</td>
            </tr>
        `).join("");
    }

    function shutScannerWindow(summaryText) {
        const body = document.getElementById("ocrV2ScannerBody");
        const shutBar = document.getElementById("ocrV2ScannerShutBar");
        const shutMsg = document.getElementById("ocrV2ShutSummary");
        if (body) body.style.display = "none";
        if (shutBar) shutBar.style.display = "flex";
        if (shutMsg) shutMsg.textContent = summaryText || "Fee structure extracted as Year-Wise fees. Edit any value below before publishing.";
    }

    function reopenScannerWindow() {
        const body = document.getElementById("ocrV2ScannerBody");
        const shutBar = document.getElementById("ocrV2ScannerShutBar");
        if (body) body.style.display = "block";
        if (shutBar) shutBar.style.display = "none";
    }

    async function handleOcrExtract() {
        const statusEl = document.getElementById("ocrV2Status");
        const fileInp = document.getElementById("ocrV2FileInput");
        const rawInp = document.getElementById("ocrV2RawText");
        const sel = document.getElementById("ocrV2CollegeSelect");
        const extractBtn = document.getElementById("ocrV2ExtractBtn");

        if (sel) {
            ocrDraftState.collegeId = sel.value;
            syncSelectedCollegeMeta(sel.value);
        }

        let extractedText = (rawInp ? rawInp.value : "").trim();
        const file = fileInp && fileInp.files ? fileInp.files[0] : null;

        if (!file && !extractedText) {
            if (statusEl) statusEl.textContent = "⚠️ Please choose an image in Step 2 or paste fee text in Box 3 first.";
            return;
        }

        if (extractBtn) extractBtn.disabled = true;
        try {
            if (file) {
                if (statusEl) statusEl.textContent = "⏳ Upscaling screenshot & loading OCR reader...";
                const processedImg = await preprocessImageForOcr(file);
                const Tesseract = await ensureTesseractLoaded();
                const res = await Tesseract.recognize(processedImg, "eng", {
                    logger: m => {
                        if (statusEl) {
                            if (m.status === "recognizing text") {
                                statusEl.textContent = `⏳ Scanning fee image: ${Math.round((m.progress || 0) * 100)}%`;
                            } else {
                                statusEl.textContent = `⏳ ${m.status || "Reading image"}...`;
                            }
                        }
                    }
                });
                extractedText = (res?.data?.text || "").trim();
                if (rawInp) rawInp.value = extractedText;
            }

            if (!extractedText) {
                throw new Error("No text could be read from that image. Paste the fee lines in Box 3 and click Extract.");
            }

            let parsedCourses = [];
            try {
                const resp = await fetch("/api/admin/ocr/preview", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        college_id: ocrDraftState.collegeId,
                        raw_text: extractedText
                    })
                });
                if (resp.ok && (resp.headers.get("content-type") || "").includes("json")) {
                    const data = await resp.json();
                    if (data.ok && Array.isArray(data.courses)) {
                        parsedCourses = data.courses;
                    }
                }
            } catch (_) {}

            if (!parsedCourses.length) {
                parsedCourses = parseYearWiseClientSide(extractedText);
            }

            ocrDraftState.feeMode = "year_wise";
            ocrDraftState.courses = parsedCourses.length > 0
                ? parsedCourses.map(c => normalizeCourseRow({
                    stream: ocrDraftState.collegeMeta.stream || "General",
                    eligibility: "10+2 / Entrance Merit",
                    notes: "",
                    ...c
                }, "year_wise"))
                : [normalizeCourseRow({
                    name: "Extracted Program (Edit Name)",
                    stream: ocrDraftState.collegeMeta.stream || "General",
                    duration_years: 4,
                    input_base_fee: 150000,
                    input_our_fee: 135000,
                    eligibility: "10+2 / Entrance Merit",
                    notes: ""
                }, "year_wise")];

            const yrRadio = document.querySelector('input[name="ocrV2FeeMode"][value="year_wise"]');
            if (yrRadio) yrRadio.checked = true;

            shutScannerWindow(`✅ Retrieved ${ocrDraftState.courses.length} course row(s) as Year-Wise fees for ${ocrDraftState.collegeMeta.name}.`);
            renderPrePublishReview();
            if (statusEl) statusEl.textContent = "";
        } catch (err) {
            if (statusEl) statusEl.textContent = "❌ " + (err.message || "OCR extraction error.");
        } finally {
            if (extractBtn) extractBtn.disabled = false;
        }
    }

    async function handlePublishOcrToDashboard() {
        const pubStatus = document.getElementById("ocrV2PublishStatus");
        if (ocrDraftState.collegeId === "__new__" && !ocrDraftState.collegeMeta.name.trim()) {
            if (pubStatus) pubStatus.textContent = "⚠️ Enter the College Name before publishing.";
            return;
        }
        if (!ocrDraftState.courses.length) {
            if (pubStatus) pubStatus.textContent = "⚠️ Add at least one course row before publishing.";
            return;
        }

        if (pubStatus) pubStatus.textContent = "⏳ Publishing edited fee structure to User Dashboard...";
        try {
            const resp = await fetch("/api/admin/ocr/publish", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    college_id: ocrDraftState.collegeId,
                    college_meta: ocrDraftState.collegeMeta,
                    fee_mode: ocrDraftState.feeMode,
                    merge_mode: ocrDraftState.mergeMode,
                    courses: ocrDraftState.courses
                })
            });

            if (!resp.ok || !(resp.headers.get("content-type") || "").includes("json")) {
                throw new Error("Restart Flask (Ctrl+C then 'python app.py') to activate /api/admin/ocr/publish.");
            }

            const data = await resp.json();
            if (!data.ok) {
                throw new Error(data.error || "Publish failed.");
            }

            if (pubStatus) {
                pubStatus.innerHTML = `<span style="color:#34d399;font-weight:700;">✅ ${escapeHtml(data.message)}</span>`;
            }

            await populateCollegeDropdown();
            if (data.state && window.PORTAL_STATE) {
                window.PORTAL_STATE = data.state;
            }
            if (typeof loadPortalState === "function") await loadPortalState();
            else if (typeof fetchState === "function") await fetchState();
            else if (typeof renderColleges === "function") renderColleges();
        } catch (err) {
            if (pubStatus) pubStatus.textContent = "❌ " + (err.message || "Error publishing OCR fees.");
        }
    }

    function buildStudioElement() {
        const studio = document.createElement("section");
        studio.id = "vasistaOcrStudioPanel";
        studio.className = "ocr-v2-studio";
        studio.innerHTML = `
            <div class="ocr-v2-header">
                <div>
                    <h3 style="margin:0;">📄 Admin OCR Year-Wise Fee Extractor & Full Pre-Publish Editor</h3>
                    <small style="opacity:0.85;">Admin-only studio: extracts fees as <strong>Year-Wise Fees</strong> by default and lets you edit every college & course field before publishing.</small>
                </div>
                <span class="ocr-v2-badge">Admin Only • Default: Year-Wise Mode</span>
            </div>

            <div id="ocrV2ScannerShutBar" class="ocr-v2-scanner-shut" style="display:none;">
                <span id="ocrV2ShutSummary" style="font-size:0.85rem;font-weight:600;">✅ Fee data retrieved from image.</span>
                <button type="button" id="ocrV2ReopenBtn" class="ocr-v2-btn ocr-v2-btn-ghost">🔄 Re-Open Image Scanner</button>
            </div>

            <div id="ocrV2ScannerBody">
                <div class="ocr-v2-grid">
                    <div class="ocr-v2-field">
                        <label for="ocrV2CollegeSelect">1. Select Target College</label>
                        <select id="ocrV2CollegeSelect"><option value="">Loading colleges...</option></select>
                        <div id="ocrV2CustomCollegeWrap" style="display:none;margin-top:8px;">
                            <input type="text" id="ocrV2CustomCollege" placeholder="Enter new college name">
                        </div>
                    </div>
                    <div class="ocr-v2-field">
                        <label for="ocrV2FileInput">2. Upload Fee Structure Image (JPG / PNG / WebP)</label>
                        <input type="file" id="ocrV2FileInput" accept="image/*">
                    </div>
                </div>
                <div class="ocr-v2-field" style="margin-bottom:10px;">
                    <label for="ocrV2RawText">3. Extracted / Optional Fee Text (Auto-filled from image)</label>
                    <textarea id="ocrV2RawText" rows="3" placeholder="Example: B.Tech Computer Science - 4 Years - ₹1,85,000 (Discounted: ₹1,60,000)"></textarea>
                </div>
                <div class="ocr-v2-action-bar">
                    <button type="button" id="ocrV2ExtractBtn" class="ocr-v2-btn ocr-v2-btn-primary">🔍 Extract Year-Wise Fee Data</button>
                    <span id="ocrV2Status" style="font-size:0.84rem;color:#38bdf8;font-weight:600;"></span>
                </div>
            </div>

            <div id="ocrV2PrePublishPanel" class="ocr-v2-review-panel" style="display:none;">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
                    <h4 style="margin:0;">✏️ Step 2: Full Editable Controls (College Details & Every Extracted Course Field)</h4>
                    <button type="button" id="ocrV2AddRowBtn" class="ocr-v2-btn ocr-v2-btn-ghost">+ Add New Course</button>
                </div>

                <div class="ocr-v2-college-editor">
                    <div style="font-size:0.78rem;font-weight:700;color:#facc15;margin-bottom:8px;">🏛️ Editable Target College Details</div>
                    <div class="ocr-v2-edit-grid">
                        <div style="grid-column: span 2;">
                            <label>College Name</label>
                            <input type="text" id="ocrV2MetaName">
                        </div>
                        <div>
                            <label>Primary Stream / Category</label>
                            <input type="text" id="ocrV2MetaStream">
                        </div>
                        <div>
                            <label>Location / City</label>
                            <input type="text" id="ocrV2MetaLocation">
                        </div>
                        <div>
                            <label>Rating (1.0 - 5.0)</label>
                            <input type="number" id="ocrV2MetaRating" min="1" max="5" step="0.1">
                        </div>
                    </div>
                </div>

                <div id="ocrV2EditableCards" class="ocr-v2-course-cards"></div>

                <div class="ocr-v2-user-preview">
                    <div id="ocrV2PreviewCollegeTitle" style="font-weight:700;font-size:0.88rem;margin-bottom:8px;color:#facc15;">
                        👁️ Pre-Publish Verification Preview
                    </div>
                    <div class="ocr-v2-table-wrap" style="margin:0;">
                        <table class="ocr-v2-table">
                            <thead>
                                <tr>
                                    <th>Course & Eligibility</th>
                                    <th>Year-Wise Fee</th>
                                    <th>Total Package</th>
                                    <th>Our Total Package</th>
                                    <th>Discount %</th>
                                    <th>Discount Amount</th>
                                </tr>
                            </thead>
                            <tbody id="ocrV2UserPreviewBody"></tbody>
                        </table>
                    </div>
                </div>

                <div class="ocr-v2-mode-box">
                    <span style="font-size:0.85rem;font-weight:700;">Before Publishing — Confirm Fee Basis:</span>
                    <label class="ocr-v2-radio">
                        <input type="radio" name="ocrV2FeeMode" value="year_wise" checked>
                        <span>📅 Year-Wise Fee (Each Year — Default)</span>
                    </label>
                    <label class="ocr-v2-radio">
                        <input type="radio" name="ocrV2FeeMode" value="total_package">
                        <span>📦 Total Package (Full Course)</span>
                    </label>
                    <select id="ocrV2MergeMode" style="padding:6px 10px;border-radius:8px;background:#0f172a;color:#fff;border:1px solid rgba(148,163,184,0.4);">
                        <option value="merge">Update / Merge Matching Courses</option>
                        <option value="replace">Replace College Courses</option>
                    </select>
                </div>

                <div class="ocr-v2-actions">
                    <button type="button" id="ocrV2PublishBtn" class="ocr-v2-btn ocr-v2-btn-publish">🚀 Confirm & Publish to User Dashboard</button>
                    <span id="ocrV2PublishStatus" style="font-size:0.84rem;align-self:center;"></span>
                </div>
            </div>
        `;
        return studio;
    }

    function wireStudioEvents() {
        document.getElementById("ocrV2CollegeSelect")?.addEventListener("change", (e) => {
            const customWrap = document.getElementById("ocrV2CustomCollegeWrap");
            if (customWrap) customWrap.style.display = e.target.value === "__new__" ? "block" : "none";
            ocrDraftState.collegeId = e.target.value;
            syncSelectedCollegeMeta(e.target.value);
            if (ocrDraftState.courses.length) renderPrePublishReview();
        });

        document.getElementById("ocrV2CustomCollege")?.addEventListener("input", (e) => {
            ocrDraftState.collegeMeta.name = e.target.value.trim() || "New College";
            const mName = document.getElementById("ocrV2MetaName");
            if (mName) mName.value = ocrDraftState.collegeMeta.name;
            if (ocrDraftState.courses.length) renderUserPreviewOnly();
        });

        document.getElementById("ocrV2MetaName")?.addEventListener("input", (e) => {
            ocrDraftState.collegeMeta.name = e.target.value;
            renderUserPreviewOnly();
        });
        document.getElementById("ocrV2MetaStream")?.addEventListener("input", (e) => {
            ocrDraftState.collegeMeta.stream = e.target.value;
        });
        document.getElementById("ocrV2MetaLocation")?.addEventListener("input", (e) => {
            ocrDraftState.collegeMeta.location = e.target.value;
        });
        document.getElementById("ocrV2MetaRating")?.addEventListener("input", (e) => {
            ocrDraftState.collegeMeta.rating = Number(e.target.value) || 4.5;
        });

        document.getElementById("ocrV2ExtractBtn")?.addEventListener("click", handleOcrExtract);
        document.getElementById("ocrV2ReopenBtn")?.addEventListener("click", reopenScannerWindow);

        document.getElementById("ocrV2AddRowBtn")?.addEventListener("click", () => {
            ocrDraftState.courses.push(normalizeCourseRow({
                name: "New Program",
                stream: ocrDraftState.collegeMeta.stream || "General",
                duration_years: 4,
                input_base_fee: 100000,
                input_our_fee: 90000,
                eligibility: "10+2 / Entrance Merit",
                notes: ""
            }, ocrDraftState.feeMode));
            renderPrePublishReview();
        });

        document.querySelectorAll('input[name="ocrV2FeeMode"]').forEach(radio => {
            radio.addEventListener("change", (e) => {
                ocrDraftState.feeMode = e.target.value;
                ocrDraftState.courses.forEach(r => normalizeCourseRow(r, ocrDraftState.feeMode));
                renderPrePublishReview();
            });
        });

        document.getElementById("ocrV2MergeMode")?.addEventListener("change", (e) => {
            ocrDraftState.mergeMode = e.target.value;
        });

        document.getElementById("ocrV2PublishBtn")?.addEventListener("click", handlePublishOcrToDashboard);
    }

    // Strict Admin-only visibility controller: removes/hides on User Dashboard, mounts only in Admin Panel
    function syncAdminOcrStudioVisibility() {
        const adminHost = findVisibleAdminHost();
        let studio = document.getElementById("vasistaOcrStudioPanel");

        if (!adminHost) {
            if (studio) {
                studio.remove();
            }
            return;
        }

        if (!studio) {
            studio = buildStudioElement();
            adminHost.appendChild(studio);
            wireStudioEvents();
            populateCollegeDropdown();
        } else if (studio.parentElement !== adminHost) {
            adminHost.appendChild(studio);
        }
    }

    function initAdminOnlyObserver() {
        syncAdminOcrStudioVisibility();
        document.addEventListener("click", () => setTimeout(syncAdminOcrStudioVisibility, 80));
        window.addEventListener("hashchange", syncAdminOcrStudioVisibility);
        window.addEventListener("popstate", syncAdminOcrStudioVisibility);
        const obs = new MutationObserver(() => syncAdminOcrStudioVisibility());
        obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initAdminOnlyObserver);
    } else {
        initAdminOnlyObserver();
    }
})();
// === END VASISTA_OCR_REVIEW_V2 ===
// === BEGIN VASISTA_MGMT_2027_ADMIN ===
(function () {
    let cachedColleges = [];
    let activeCollege = null;

    function fmtINR(v) {
        return "₹" + Math.round(Number(v) || 0).toLocaleString("en-IN");
    }

    function esc(s) {
        return String(s || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function isVisible(el) {
        if (!el) return false;
        const st = window.getComputedStyle(el);
        return st.display !== "none" && st.visibility !== "hidden" && el.offsetParent !== null;
    }

    function findAdminContainer() {
        const selectors = [
            "#adminPanel", "#adminDashboard", "#adminView",
            ".admin-panel", ".admin-dashboard", ".admin-studio",
            "[data-view='admin']", "[data-role-view='admin']"
        ];
        for (const s of selectors) {
            const el = document.querySelector(s);
            if (isVisible(el)) return el;
        }
        const markers = Array.from(document.querySelectorAll("h1, h2, h3, h4, .section-title, .card-title"))
            .filter(el => isVisible(el) && /\b(admin\s*(panel|dashboard|studio|console)|audit\s*logs?|role[\s-]*based|rbac|manage\s*colleges)\b/i.test(el.textContent || ""));
        if (markers.length) {
            const box = markers[0].closest("section, .tab-pane, .view-section, .dashboard-section, .container, main");
            if (box && isVisible(box)) return box;
        }
        return null;
    }

    // Inject Campus Photos onto User Dashboard College Cards if not already rendered
    function enhanceUserCollegePhotos() {
        const cols = (window.PORTAL_STATE && window.PORTAL_STATE.colleges)
            || (window.state && window.state.colleges)
            || cachedColleges;
        if (!cols || !cols.length) return;

        document.querySelectorAll(".college-card, .card, [data-college-id]").forEach(card => {
            if (card.querySelector(".vasista-campus-banner") || card.querySelector("img")) return;
            const titleEl = card.querySelector("h2, h3, h4, .college-name, .card-title");
            if (!titleEl) return;
            const tText = (titleEl.textContent || "").trim().toLowerCase();
            const match = cols.find(c =>
                tText.includes((c.short_name || "").toLowerCase()) ||
                tText.includes((c.name || "").split("—")[0].trim().toLowerCase())
            );
            if (match && (match.image_url || match.photo)) {
                const wrap = document.createElement("div");
                wrap.className = "vasista-campus-banner";
                wrap.style.cssText = "width:100%;height:175px;overflow:hidden;border-radius:10px;margin-bottom:12px;position:relative;background:#0f172a;";
                wrap.innerHTML = `
                    <img src="${esc(match.image_url || match.photo)}" alt="${esc(match.name)}"
                         style="width:100%;height:100%;object-fit:cover;display:block;"
                         onerror="this.style.display='none'">
                    <span style="position:absolute;top:10px;right:10px;background:rgba(15,23,42,0.85);color:#38bdf8;padding:4px 10px;border-radius:999px;font-size:0.72rem;font-weight:700;border:1px solid rgba(56,189,248,0.4);">
                        2027-28 Admissions • Mgmt Quota
                    </span>
                `;
                card.insertBefore(wrap, card.firstChild);
            }
        });
    }

    async function loadCollegesList() {
        try {
            const r = await fetch("/api/admin/ocr/colleges");
            if (r.ok) {
                const d = await r.json();
                if (d.ok && Array.isArray(d.colleges)) {
                    cachedColleges = d.colleges;
                }
            }
        } catch (_) {}

        try {
            const r2 = await fetch("/api/state");
            if (r2.ok) {
                const s = await r2.json();
                const fullCols = s.colleges || (s.state && s.state.colleges) || [];
                if (fullCols.length) cachedColleges = fullCols;
            }
        } catch (_) {}

        if (!cachedColleges.length && window.PORTAL_STATE && Array.isArray(window.PORTAL_STATE.colleges)) {
            cachedColleges = window.PORTAL_STATE.colleges;
        }
    }

    function renderOfferEditorRows() {
        const tbody = document.getElementById("m27OfferTbody");
        if (!tbody || !activeCollege) return;

        document.getElementById("m27ColName").value = activeCollege.name || "";
        document.getElementById("m27ColLoc").value = activeCollege.location || "";
        document.getElementById("m27ColPhoto").value = activeCollege.image_url || activeCollege.photo || "";
        document.getElementById("m27ColPlacement").value = activeCollege.placement_highlight || "";
        const imgPrev = document.getElementById("m27PhotoPreview");
        if (imgPrev) imgPrev.src = activeCollege.image_url || activeCollege.photo || "";

        tbody.innerHTML = (activeCollege.courses || []).map((c, idx) => {
            const yrs = parseInt(String(c.duration || "4"), 10) || 4;
            const yrFee = Number(c.year_wise_fee) || 0;
            const totPkg = Number(c.total_package) || (yrFee * yrs);
            const ourPkg = Number(c.our_total_package ?? totPkg);
            const ourYr = Math.round(ourPkg / yrs);
            const discAmt = Math.max(0, totPkg - ourPkg);
            const discPct = totPkg > 0 ? Math.round((discAmt / totPkg) * 1000) / 10 : 0;

            return `
                <tr>
                    <td>
                        <input type="text" data-cidx="${idx}" data-field="name" value="${esc(c.name)}" style="min-width:200px;">
                        <small style="display:block;color:#94a3b8;margin-top:3px;">${esc(c.notes || "")}</small>
                    </td>
                    <td style="width:70px;"><input type="number" min="1" max="6" data-cidx="${idx}" data-field="years" value="${yrs}"></td>
                    <td><input type="number" step="5000" data-cidx="${idx}" data-field="year_wise_fee" value="${yrFee}"></td>
                    <td><strong>${fmtINR(totPkg)}</strong></td>
                    <td><input type="number" step="5000" data-cidx="${idx}" data-field="our_yr_fee" value="${ourYr}" style="border-color:#38bdf8;"></td>
                    <td><input type="number" step="5000" data-cidx="${idx}" data-field="our_total_package" value="${ourPkg}" style="border-color:#10b981;font-weight:700;"></td>
                    <td><span style="color:#34d399;font-weight:700;">${discPct}%</span><br><small>Save ${fmtINR(discAmt)}</small></td>
                </tr>
            `;
        }).join("");

        tbody.querySelectorAll("input").forEach(inp => {
            inp.addEventListener("input", (e) => {
                const i = parseInt(e.target.dataset.cidx, 10);
                const f = e.target.dataset.field;
                const course = activeCollege.courses[i];
                if (!course) return;

                const yrs = parseInt(String(course.duration || "4"), 10) || 4;
                if (f === "name") {
                    course.name = e.target.value;
                    return;
                }
                const val = Math.max(0, Number(e.target.value) || 0);
                if (f === "years") {
                    const ny = Math.max(1, Math.min(6, Math.round(val)));
                    course.duration = `${ny} Years`;
                    course.total_package = (Number(course.year_wise_fee) || 0) * ny;
                    course.our_total_package = course.total_package;
                } else if (f === "year_wise_fee") {
                    course.year_wise_fee = Math.round(val);
                    course.total_package = course.year_wise_fee * yrs;
                    if ((Number(course.our_total_package) || 0) === 0) course.our_total_package = course.total_package;
                } else if (f === "our_yr_fee") {
                    course.our_total_package = Math.round(val) * yrs;
                } else if (f === "our_total_package") {
                    course.our_total_package = Math.round(val);
                }
                renderOfferEditorRows();
            });
        });
    }

    async function mountAdminOfferManager() {
        const adminHost = findAdminContainer();
        let box = document.getElementById("vasistaMgmt2027Manager");

        if (!adminHost) {
            if (box) box.remove();
            return;
        }
        if (box) return;

        await loadCollegesList();
        if (!cachedColleges.length) return;
        activeCollege = JSON.parse(JSON.stringify(cachedColleges[0]));

        box = document.createElement("section");
        box.id = "vasistaMgmt2027Manager";
        box.className = "ocr-v2-studio";
        box.innerHTML = `
            <div class="ocr-v2-header">
                <div>
                    <h3 style="margin:0;">🏛️ 2027-28 Top 15 Colleges — Management Quota & Our Package Price Editor</h3>
                    <small style="opacity:0.85;">Base fees show <strong>2027-28 Management Quota Year-Wise Fees</strong>. Enter your custom <strong>Our Year-Wise Offer</strong> or <strong>Our Total Package Price</strong> below and save.</small>
                </div>
                <span class="ocr-v2-badge">2027-28 Intake • 2027-28 Mgmt Fees</span>
            </div>

            <div class="ocr-v2-grid">
                <div class="ocr-v2-field">
                    <label>Select Engineering College (Top 15)</label>
                    <select id="m27CollegeSelect">
                        ${cachedColleges.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}
                    </select>
                </div>
                <div class="ocr-v2-field">
                    <label>Campus Photo URL / Path</label>
                    <div style="display:flex;gap:8px;align-items:center;">
                        <input type="text" id="m27ColPhoto" value="${esc(activeCollege.image_url || "")}">
                        <img id="m27PhotoPreview" src="${esc(activeCollege.image_url || "")}" style="width:58px;height:38px;object-fit:cover;border-radius:6px;border:1px solid #475569;">
                    </div>
                </div>
            </div>

            <div class="ocr-v2-grid">
                <div class="ocr-v2-field">
                    <label>College Display Title (2027-28)</label>
                    <input type="text" id="m27ColName" value="${esc(activeCollege.name || "")}">
                </div>
                <div class="ocr-v2-field">
                    <label>Campus Location</label>
                    <input type="text" id="m27ColLoc" value="${esc(activeCollege.location || "")}">
                </div>
                <div class="ocr-v2-field">
                    <label>Placement Highlight</label>
                    <input type="text" id="m27ColPlacement" value="${esc(activeCollege.placement_highlight || "")}">
                </div>
            </div>

            <div class="ocr-v2-table-wrap">
                <table class="ocr-v2-table">
                    <thead>
                        <tr>
                            <th>Branch / Course</th>
                            <th>Yrs</th>
                            <th>2027-28 Mgmt Fee/Yr (₹)</th>
                            <th>Mgmt Total Package</th>
                            <th style="color:#38bdf8;">Our Offer / Yr (₹)</th>
                            <th style="color:#34d399;">Our Total Package (₹)</th>
                            <th>Discount</th>
                        </tr>
                    </thead>
                    <tbody id="m27OfferTbody"></tbody>
                </table>
            </div>

            <div class="ocr-v2-actions">
                <button type="button" id="m27SaveBtn" class="ocr-v2-btn ocr-v2-btn-publish">💾 Save Our Package Prices to Live Portal</button>
                <span id="m27Status" style="font-size:0.84rem;align-self:center;"></span>
            </div>
        `;

        adminHost.appendChild(box);
        renderOfferEditorRows();

        document.getElementById("m27CollegeSelect")?.addEventListener("change", (e) => {
            const found = cachedColleges.find(c => String(c.id) === String(e.target.value));
            if (found) {
                activeCollege = JSON.parse(JSON.stringify(found));
                renderOfferEditorRows();
            }
        });

        document.getElementById("m27ColPhoto")?.addEventListener("input", (e) => {
            activeCollege.image_url = e.target.value;
            const prev = document.getElementById("m27PhotoPreview");
            if (prev) prev.src = e.target.value;
        });
        document.getElementById("m27ColName")?.addEventListener("input", (e) => { activeCollege.name = e.target.value; });
        document.getElementById("m27ColLoc")?.addEventListener("input", (e) => { activeCollege.location = e.target.value; });
        document.getElementById("m27ColPlacement")?.addEventListener("input", (e) => { activeCollege.placement_highlight = e.target.value; });

        document.getElementById("m27SaveBtn")?.addEventListener("click", async () => {
            const st = document.getElementById("m27Status");
            if (st) st.textContent = "⏳ Saving Our Package Prices...";
            try {
                const resp = await fetch("/api/admin/colleges/update-offer", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        college_id: activeCollege.id,
                        college: activeCollege
                    })
                });
                const d = await resp.json();
                if (!d.ok) throw new Error(d.error || "Save failed");
                if (st) st.innerHTML = `<span style="color:#34d399;font-weight:700;">✅ ${esc(d.message)}</span>`;
                await loadCollegesList();
                if (d.state && window.PORTAL_STATE) window.PORTAL_STATE = d.state;
                if (typeof loadPortalState === "function") await loadPortalState();
                else if (typeof fetchState === "function") await fetchState();
                else if (typeof renderColleges === "function") renderColleges();
            } catch (err) {
                if (st) st.textContent = "❌ " + (err.message || "Error saving package prices.");
            }
        });
    }

    function boot2027PortalEnhancements() {
        loadCollegesList().then(() => enhanceUserCollegePhotos());
        mountAdminOfferManager();
        document.addEventListener("click", () => setTimeout(() => {
            mountAdminOfferManager();
            enhanceUserCollegePhotos();
        }, 120));
        const obs = new MutationObserver(() => {
            mountAdminOfferManager();
            enhanceUserCollegePhotos();
        });
        obs.observe(document.body, { childList: true, subtree: true });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", boot2027PortalEnhancements);
    } else {
        boot2027PortalEnhancements();
    }
})();
// === END VASISTA_MGMT_2027_ADMIN ===