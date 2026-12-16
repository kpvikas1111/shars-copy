(function () {
  // 1. Scroll-triggered reveal (100ms, no bounce)
  const revealEls = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window && revealEls.length) {
    const revObs = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("in-view");
            revObs.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08 }
    );
    revealEls.forEach((el) => revObs.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add("in-view"));
  }

  // 2. Scroll-triggered stat counter
  const statsBand = document.getElementById("statsBand");
  if (statsBand && "IntersectionObserver" in window) {
    let counted = false;
    const statObs = new IntersectionObserver(
      (entries) => {
        if (counted || !entries[0].isIntersecting) return;
        counted = true;
        statsBand.querySelectorAll("[data-count]").forEach((el) => {
          const target = Number(el.dataset.count || 0);
          const prefix = el.dataset.prefix || "";
          const suffix = el.dataset.suffix || "";
          const duration = 900;
          const start = performance.now();
          function tick(now) {
            const p = Math.min(1, (now - start) / duration);
            const eased = 1 - Math.pow(1 - p, 3);
            const val = Math.round(target * eased);
            el.textContent = prefix + val.toLocaleString("en-IN") + suffix;
            if (p < 1) requestAnimationFrame(tick);
          }
          requestAnimationFrame(tick);
        });
        statObs.disconnect();
      },
      { threshold: 0.25 }
    );
    statObs.observe(statsBand);
  }

  // 3. College Search, Stream Filter & Click-to-Open Modal
  let collegesList = [];
  try {
    collegesList = JSON.parse(document.getElementById("collegesData").textContent || "[]");
  } catch (e) {}

  const searchEl = document.getElementById("collegeSearch");
  const filterBtns = document.querySelectorAll(".pill-btn[data-stream]");
  const sideStreamBtns = document.querySelectorAll("[data-side-stream]");
  const budgetBtns = document.querySelectorAll("[data-budget]");
  const jumpBtns = document.querySelectorAll("[data-jump-college]");
  const collegeTiles = document.querySelectorAll(".college-tile");
  const emptySearchEl = document.getElementById("emptySearch");
  const filterStatusEl = document.getElementById("filterStatus");
  let activeStream = "All";
  let activeBudget = 0;

  function getCoursePkg(crs) {
    const pkg = Number(crs.our_total_package ?? crs.offer_fee ?? 0);
    if (pkg > 0) return pkg;
    const yr = Number(crs.our_year_wise_fee ?? crs.our_annual_fee ?? crs.year_wise_fee ?? 0);
    const yrs = Number(crs.duration_years ?? 4);
    return yr > 0 ? yr * yrs : 0;
  }

  function collegeMatchesBudget(colId, budget) {
    if (!budget) return true;
    const col = collegesList.find((c) => c.id === colId);
    if (!col) return true;
    const courses = (col.courses || []).filter((c) => !c.hidden);
    return courses.some((crs) => {
      const p = getCoursePkg(crs);
      return p > 0 && p <= budget;
    });
  }

  function syncStreamButtons(streamVal) {
    filterBtns.forEach((b) => b.classList.toggle("active", (b.dataset.stream || "All") === streamVal));
    sideStreamBtns.forEach((b) => b.classList.toggle("active", (b.dataset.sideStream || "All") === streamVal));
  }

  function syncBudgetButtons(budgetVal) {
    budgetBtns.forEach((b) => b.classList.toggle("active", Number(b.dataset.budget || 0) === budgetVal));
  }

  function applyFilters() {
    const q = (searchEl ? searchEl.value : "").trim().toLowerCase();
    let visibleCount = 0;
    collegeTiles.forEach((tile) => {
      const stream = (tile.dataset.stream || "").toLowerCase();
      const text = (tile.dataset.search || "").toLowerCase();
      const streamMatch = activeStream === "All" || stream.includes(activeStream.toLowerCase());
      const queryMatch = !q || text.includes(q);
      const budgetMatch = collegeMatchesBudget(tile.dataset.collegeId, activeBudget);
      const show = streamMatch && queryMatch && budgetMatch;
      tile.style.display = show ? "" : "none";
      if (show) visibleCount += 1;
    });
    if (filterStatusEl) {
      const parts = [];
      if (activeStream !== "All") parts.push(activeStream);
      if (activeBudget > 0) parts.push("Under ₹" + (activeBudget / 100000) + "L");
      if (q) parts.push('"' + q + '"');
      filterStatusEl.textContent = parts.length
        ? `Showing ${visibleCount} college(s) for ${parts.join(" · ")}`
        : `Showing all ${visibleCount} partner college(s)`;
    }
    if (emptySearchEl) {
      emptySearchEl.style.display = visibleCount === 0 && collegeTiles.length > 0 ? "block" : "none";
    }
  }

  if (searchEl) searchEl.addEventListener("input", applyFilters);
  filterBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      activeStream = btn.dataset.stream || "All";
      syncStreamButtons(activeStream);
      applyFilters();
    });
  });
  sideStreamBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      activeStream = btn.dataset.sideStream || "All";
      syncStreamButtons(activeStream);
      applyFilters();
    });
  });
  budgetBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      activeBudget = Number(btn.dataset.budget || 0);
      syncBudgetButtons(activeBudget);
      applyFilters();
    });
  });
  applyFilters();
  jumpBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const cid = btn.dataset.jumpCollege;
      const tile = document.querySelector(`.college-tile[data-college-id="${cid}"]`);
      openCollegeModal(cid, tile ? tile.dataset.collegeImg : "");
    });
  });

  // Modal Elements
  const modal = document.getElementById("collegeModal");
  const modalCloseBtn = document.getElementById("modalCloseBtn");
  const modalCloseBtn2 = document.getElementById("modalCloseBtn2");
  const modalBookBtn = document.getElementById("modalBookBtn");
  let activeModalCollegeName = "";

  function fmtInr(n) {
    return "₹" + Number(n || 0).toLocaleString("en-IN");
  }

  function openCollegeModal(colId, fallbackImg) {
    const col = collegesList.find((c) => c.id === colId);
    if (!col || !modal) return;
    activeModalCollegeName = col.name || "";

    document.getElementById("modalStreamTag").textContent = col.stream || "Engineering";
    document.getElementById("modalYearTag").textContent = col.academic_year ? "Academic Year " + col.academic_year : "";
    document.getElementById("modalRatingTag").textContent = col.rating ? col.rating + " / 5 Rating" : "";
    document.getElementById("modalCollegeName").textContent = col.name || "";
    document.getElementById("modalLocation").textContent = col.location || "Bengaluru";
    document.getElementById("modalAccreditation").textContent = col.accreditation || "";
    document.getElementById("modalPlacement").textContent = col.placement_highlight ? "Placements: " + col.placement_highlight : "";
    document.getElementById("modalDesc").textContent = col.details || col.description || "Verified partner institution in Bengaluru.";
    const imgEl = document.getElementById("modalCollegeImg");
    imgEl.src = fallbackImg || "/static/images/campus/campus-1.jpg";
    imgEl.alt = (col.name || "College") + " campus";

    const tbody = document.getElementById("modalFeeBody");
    tbody.innerHTML = "";
    const courses = (col.courses || []).filter((c) => !c.hidden);
    if (!courses.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 8;
      td.textContent = "No branches currently listed for this college.";
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      courses.forEach((crs) => {
        const yr = Number(crs.year_wise_fee ?? crs.annual_fee ?? 0);
        const ourYr = Number(crs.our_year_wise_fee ?? crs.our_annual_fee ?? yr);
        const pkg = Number(crs.total_package ?? 0);
        const ourPkg = Number(crs.our_total_package ?? crs.offer_fee ?? 0);
        const saved = pkg > ourPkg ? pkg - ourPkg : 0;
        const pct = pkg > 0 && saved > 0 ? Math.round((saved / pkg) * 100) : 0;
        const quotaInfo = [crs.quota_type, crs.eligibility].filter(Boolean).join(" · ");

        const tr = document.createElement("tr");
        if (activeBudget > 0 && ourPkg > activeBudget) {
          tr.className = "row-dim";
        }
        const cells = [
          { text: crs.name || crs.course_name || "Course", bold: true, sub: crs.notes || "" },
          { text: quotaInfo || "Management Quota", muted: true },
          { text: crs.duration || "4 Years" },
          { text: fmtInr(yr), num: true },
          { text: fmtInr(ourYr), num: true },
          { text: fmtInr(pkg), num: true, strike: saved > 0 },
          { text: fmtInr(ourPkg), num: true, offer: true },
          { text: saved > 0 ? "Save " + fmtInr(saved) + (pct ? ` (${pct}%)` : "") : "Standard", num: true, badge: saved > 0 },
        ];
        cells.forEach((cell) => {
          const td = document.createElement("td");
          if (cell.num) td.className = "num";
          if (cell.bold) {
            const st = document.createElement("strong");
            st.textContent = cell.text;
            td.appendChild(st);
            if (cell.sub) {
              const sm = document.createElement("div");
              sm.style.fontSize = "0.78rem";
              sm.style.color = "var(--ink-muted)";
              sm.textContent = cell.sub;
              td.appendChild(sm);
            }
          } else if (cell.muted) {
            td.style.fontSize = "0.8rem";
            td.style.color = "var(--ink-muted)";
            td.textContent = cell.text;
          } else if (cell.strike) {
            const sp = document.createElement("span");
            sp.className = "fee-strike";
            sp.textContent = cell.text;
            td.appendChild(sp);
          } else if (cell.offer) {
            const sp = document.createElement("span");
            sp.className = "fee-offer";
            sp.textContent = cell.text;
            td.appendChild(sp);
          } else if (cell.badge) {
            const sp = document.createElement("span");
            sp.className = "save-badge";
            sp.textContent = cell.text;
            td.appendChild(sp);
          } else {
            td.textContent = cell.text;
          }
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
    }

    modal.classList.add("open");
    document.body.style.overflow = "hidden";
  }

  function closeCollegeModal() {
    if (!modal) return;
    modal.classList.remove("open");
    document.body.style.overflow = "";
  }

  collegeTiles.forEach((tile) => {
    tile.addEventListener("click", () => {
      openCollegeModal(tile.dataset.collegeId, tile.dataset.collegeImg);
    });
  });

  if (modalCloseBtn) modalCloseBtn.addEventListener("click", closeCollegeModal);
  if (modalCloseBtn2) modalCloseBtn2.addEventListener("click", closeCollegeModal);
  if (modal) {
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeCollegeModal();
    });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modal && modal.classList.contains("open")) {
      closeCollegeModal();
    }
  });
  if (modalBookBtn) {
    modalBookBtn.addEventListener("click", () => {
      const sel = document.getElementById("visitInterest");
      if (sel && activeModalCollegeName) sel.value = activeModalCollegeName;
      closeCollegeModal();
      const visitSec = document.getElementById("visit");
      if (visitSec) visitSec.scrollIntoView({ behavior: "smooth" });
    });
  }

  // 4. Book Office Visit Form
  const visitForm = document.getElementById("visitForm");
  const visitMsg = document.getElementById("visitMsg");

  function showAlert(el, ok, html) {
    if (!el) return;
    el.className = "alert show " + (ok ? "ok" : "err");
    el.innerHTML = html;
  }

  if (visitForm) {
    visitForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const payload = {
        name: document.getElementById("visitName").value.trim(),
        percentage: document.getElementById("visitPct").value.trim(),
        phone: document.getElementById("visitPhone").value.trim(),
        branch: document.getElementById("visitBranch").value,
        interest: document.getElementById("visitInterest").value.trim(),
      };
      try {
        const res = await fetch("/api/tickets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          showAlert(visitMsg, false, data.error || "Could not create ticket.");
          return;
        }
        const t = data.ticket || {};
        showAlert(
          visitMsg,
          true,
          `<strong>Visit Ticket Created: ${t.id}</strong><br>Your private 4-digit PIN is <strong>${data.access_pin}</strong>. Save this PIN to check counselor updates from any device.`
        );
        visitForm.reset();
        loadSessionTickets();
      } catch (err) {
        showAlert(visitMsg, false, "Network error. Please try again.");
      }
    });
  }

  // 5. Ticket Lookup
  const lookupForm = document.getElementById("lookupForm");
  const ticketResults = document.getElementById("ticketResults");

  function renderTickets(tickets) {
    if (!ticketResults) return;
    if (!tickets || !tickets.length) {
      ticketResults.innerHTML = '<p style="font-size:0.88rem;color:var(--ink-muted);margin-top:14px;">No tickets found for this session or PIN.</p>';
      return;
    }
    ticketResults.innerHTML = "";
    tickets.forEach((t) => {
      const box = document.createElement("div");
      box.className = "ticket-item";
      const isConfirmed = String(t.status || "").toLowerCase().includes("confirm");
      box.innerHTML = `
        <div class="ticket-head">
          <strong></strong>
          <span class="status-pill ${isConfirmed ? "confirmed" : ""}"></span>
        </div>
        <div class="ticket-meta" style="font-size:0.85rem;color:var(--ink-muted);"></div>
      `;
      box.querySelector("strong").textContent = `${t.id} — ${t.name}`;
      box.querySelector(".status-pill").textContent = t.status || "Open";
      const meta = box.querySelector(".ticket-meta");
      const lines = [`Branch: ${t.branch || "-"}`, `Interest: ${t.interest || "-"}`];
      if (t.visit_timing) lines.push(`Slot: ${t.visit_timing}`);
      if (t.admin_reply) lines.push(`Counselor Note: ${t.admin_reply}`);
      meta.textContent = lines.join(" | ");
      ticketResults.appendChild(box);
    });
  }

  async function loadSessionTickets() {
    try {
      const res = await fetch("/api/tickets/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (res.ok && data.tickets && data.tickets.length) renderTickets(data.tickets);
    } catch (e) {}
  }

  if (lookupForm) {
    lookupForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const ticket_id = document.getElementById("lookupId").value.trim();
      const access_pin = document.getElementById("lookupPin").value.trim();
      try {
        const res = await fetch("/api/tickets/lookup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ticket_id, access_pin }),
        });
        const data = await res.json();
        renderTickets(data.tickets || []);
      } catch (err) {}
    });
  }

  loadSessionTickets();

  // 6. Quiet Assistant Drawer
  const chatToggle = document.getElementById("chatToggle");
  const chatDrawer = document.getElementById("chatDrawer");
  const chatClose = document.getElementById("chatClose");
  const chatForm = document.getElementById("chatForm");
  const chatInput = document.getElementById("chatInput");
  const chatBody = document.getElementById("chatBody");

  if (chatToggle && chatDrawer) {
    chatToggle.addEventListener("click", () => chatDrawer.classList.toggle("open"));
  }
  if (chatClose && chatDrawer) {
    chatClose.addEventListener("click", () => chatDrawer.classList.remove("open"));
  }
  if (chatForm && chatInput && chatBody) {
    chatForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = chatInput.value.trim();
      if (!msg) return;
      const uDiv = document.createElement("div");
      uDiv.className = "chat-msg user";
      uDiv.textContent = msg;
      chatBody.appendChild(uDiv);
      chatInput.value = "";
      chatBody.scrollTop = chatBody.scrollHeight;

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: msg }),
        });
        const data = await res.json();
        const bDiv = document.createElement("div");
        bDiv.className = "chat-msg bot";
        bDiv.innerHTML = data.reply || "Please contact our Bengaluru desk for details.";
        chatBody.appendChild(bDiv);
        chatBody.scrollTop = chatBody.scrollHeight;
      } catch (err) {}
    });
  }
})();
