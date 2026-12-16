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