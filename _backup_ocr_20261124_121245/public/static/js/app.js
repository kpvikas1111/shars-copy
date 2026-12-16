document.addEventListener("DOMContentLoaded", () => {
    const STORAGE_KEY = "vasista_career_portal_v3";
    const TOKEN_KEY = "vasista_admin_session_token";
    const API_BASE = window.location.protocol === "file:" ? "http://127.0.0.1:5000" : "";

    const FALLBACK_CATALOG = {
        settings: {
            consultancyName: "Vasista Career Solutions",
            tagline: "Premier Management Quota & Direct Admission Consultancy Portal",
            theme: "theme-luxury",
            whatsappNumber: "918431825871",
            whatsappDisplay: "+91 8431825871",
            email: "admissions@vasistacareers.in",
            branch1Name: "Head Office — Jayanagar Branch",
            branch1Address: "Near Dosa Camp, Jayanagara Metro Station, 4th Block, Jayanagar, Bengaluru, Karnataka - 560011",
            branch2Name: "North Bengaluru Office — Sanjay Nagar Branch",
            branch2Address: "80 Feet Road, Sanjay Nagara, RMV 2nd Stage, Bengaluru, Karnataka - 560094",
            officeHours: "Mon - Sat: 9:30 AM - 7:30 PM"
        },
        streams: ["Engineering", "Medical", "Commerce", "Management"],
        colleges: [
            {
                id: "col-101",
                hidden: false,
                name: "BMS Institute of Technology & Management",
                stream: "Engineering",
                location: "Yelahanka, Bengaluru",
                accreditation: "NAAC A+ | NBA Accredited | VTU Affiliated",
                photo: "https://images.unsplash.com/photo-1562774053-701939374585?auto=format&fit=crop&w=900&q=80",
                highlights: "Top placement track record with 48 LPA highest package, dedicated AI/ML & Robotics centers, and transparent management quota counseling.",
                admissionDetails: "Eligibility: 10+2 PCM (Min 45%). Direct management seat blocking available with installment fee support.",
                courses: [
                    { name: "B.E. Computer Science & Engineering", duration: "4 Years", yearWiseFee: 120000, regularTotal: 480000, ourTotal: 360000, seatsLeft: 4 },
                    { name: "B.E. Artificial Intelligence & ML", duration: "4 Years", yearWiseFee: 112500, regularTotal: 450000, ourTotal: 340000, seatsLeft: 3 },
                    { name: "B.E. Electronics & Communication", duration: "4 Years", yearWiseFee: 87500, regularTotal: 350000, ourTotal: 265000, seatsLeft: 6 }
                ]
            },
            {
                id: "col-102",
                hidden: false,
                name: "Ramaiah Institute of Technology (MSRIT)",
                stream: "Engineering",
                location: "MSR Nagar, Bengaluru",
                accreditation: "Autonomous | NAAC A+ | NIRF Top 75",
                photo: "https://images.unsplash.com/photo-1541339907198-e08756dedf3f?auto=format&fit=crop&w=900&q=80",
                highlights: "Premier autonomous engineering campus in central-north Bengaluru with Fortune-500 campus recruitment and consultancy fee waivers.",
                admissionDetails: "Eligibility: 10+2 PCM. Direct consultancy documentation & seat confirmation within 24 hours.",
                courses: [
                    { name: "B.E. Information Science & Engg", duration: "4 Years", yearWiseFee: 137500, regularTotal: 550000, ourTotal: 425000, seatsLeft: 2 },
                    { name: "B.E. Mechanical Engineering", duration: "4 Years", yearWiseFee: 80000, regularTotal: 320000, ourTotal: 230000, seatsLeft: 5 }
                ]
            },
            {
                id: "col-103",
                hidden: false,
                name: "Kempegowda Institute of Medical Sciences (KIMS)",
                stream: "Medical",
                location: "Banashankari, Bengaluru",
                accreditation: "NMC Approved | RGUHS Affiliated",
                photo: "https://images.unsplash.com/photo-1519494026892-80bbd2d6fd0d?auto=format&fit=crop&w=900&q=80",
                highlights: "1,100-bed multi-specialty teaching hospital with extensive clinical rotations and end-to-end NEET/Management quota guidance.",
                admissionDetails: "Eligibility: NEET Qualified + 10+2 PCB. Complete NRI & Management quota fee structuring.",
                courses: [
                    { name: "MBBS (Medicine & Surgery)", duration: "5.5 Years", yearWiseFee: 336000, regularTotal: 1850000, ourTotal: 1490000, seatsLeft: 2 },
                    { name: "B.Sc. Nursing & Allied Health", duration: "4 Years", yearWiseFee: 55000, regularTotal: 220000, ourTotal: 165000, seatsLeft: 7 }
                ]
            },
            {
                id: "col-104",
                hidden: false,
                name: "St. Joseph's College of Commerce (Autonomous)",
                stream: "Commerce",
                location: "Brigade Road, Bengaluru",
                accreditation: "NAAC A++ | Autonomous",
                photo: "https://images.unsplash.com/photo-1523050854058-8df90110c9f1?auto=format&fit=crop&w=900&q=80",
                highlights: "Leading commerce & finance institution with Big-4 campus placements and integrated ACCA/CA coaching tracks.",
                admissionDetails: "Eligibility: 10+2 in any stream. Direct management seat assistance with zero hidden capitation.",
                courses: [
                    { name: "B.Com (International Accounting & Finance)", duration: "3 Years", yearWiseFee: 61600, regularTotal: 185000, ourTotal: 138000, seatsLeft: 5 },
                    { name: "BBA (Strategic Finance & Analytics)", duration: "3 Years", yearWiseFee: 70000, regularTotal: 210000, ourTotal: 155000, seatsLeft: 4 }
                ]
            },
            {
                id: "col-105",
                hidden: false,
                name: "Christ School of Business & Management",
                stream: "Management",
                location: "Hosur Road, Bengaluru",
                accreditation: "NAAC A+ | Deemed University",
                photo: "https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=900&q=80",
                highlights: "Executive management programs with corporate mentorship, global immersion, and Vasista partner fee concessions.",
                admissionDetails: "Eligibility: Graduation with 50%+. Fast-track profile evaluation and seat reservation.",
                courses: [
                    { name: "MBA (Finance, Marketing & Analytics)", duration: "2 Years", yearWiseFee: 245000, regularTotal: 490000, ourTotal: 375000, seatsLeft: 3 },
                    { name: "PGDM Global Leadership", duration: "2 Years", yearWiseFee: 220000, regularTotal: 440000, ourTotal: 330000, seatsLeft: 4 }
                ]
            }
        ]
    };

    function parseServerCatalog() {
        try {
            const el = document.getElementById("serverCatalogJson");
            if (!el) return null;
            const raw = el.textContent.trim();
            if (!raw || raw.startsWith("{{")) return null;
            return JSON.parse(raw);
        } catch {
            return null;
        }
    }

    function loadInitialCatalog() {
        try {
            const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
            if (saved && saved.settings && Array.isArray(saved.colleges) && saved.settings.branch1Address) {
                return saved;
            }
        } catch {}
        return parseServerCatalog() || FALLBACK_CATALOG;
    }

    let catalog = loadInitialCatalog();
    let adminToken = sessionStorage.getItem(TOKEN_KEY) || "";
    let activeStream = "All";
    let activeModalCollege = null;
    let selectedModalCourseIdx = 0;
    let pendingOcrCourses = [];
    let calcChart = null;
    let modalChart = null;

    function esc(str) {
        return String(str ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function formatINR(num) {
        return "₹" + Math.round(Number(num || 0)).toLocaleString("en-IN");
    }

    function getDiscountStats(regTotal, ourTotal) {
        const reg = Number(regTotal || 0);
        const our = Number(ourTotal || 0);
        const amount = Math.max(0, reg - our);
        const pct = reg > 0 ? (amount / reg) * 100 : 0;
        return { amount, pct };
    }

    function compressImageFile(file, callback) {
        const reader = new FileReader();
        reader.onload = ev => {
            const img = new Image();
            img.onload = () => {
                const maxW = 900;
                const scale = Math.min(1, maxW / img.width);
                const canvas = document.createElement("canvas");
                canvas.width = Math.round(img.width * scale);
                canvas.height = Math.round(img.height * scale);
                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                callback(canvas.toDataURL("image/jpeg", 0.82));
            };
            img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
    }

    function persistState() {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(catalog));
        if (adminToken) {
            fetch(`${API_BASE}/api/catalog/save`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-Admin-Token": adminToken
                },
                body: JSON.stringify(catalog)
            }).catch(() => {});
        }
    }

    function getVisibleColleges() {
        return (catalog.colleges || []).filter(c => !c.hidden);
    }

    // 1. THEME MODES & SETTINGS SYNC
    function applyThemeAndBranding() {
        const currentTheme = catalog.settings.theme || "theme-luxury";
        document.body.className = currentTheme;
        document.getElementById("brandTitle").textContent = catalog.settings.consultancyName;
        document.getElementById("brandTagline").textContent = catalog.settings.tagline;
        document.getElementById("headerWaDisplay").textContent = catalog.settings.whatsappDisplay || ("+" + catalog.settings.whatsappNumber);

        document.getElementById("branch1Title").textContent = catalog.settings.branch1Name;
        document.getElementById("branch1AddrText").textContent = catalog.settings.branch1Address;
        document.getElementById("branch2Title").textContent = catalog.settings.branch2Name;
        document.getElementById("branch2AddrText").textContent = catalog.settings.branch2Address;
        document.getElementById("officeHoursText").textContent = catalog.settings.officeHours;
        document.getElementById("officeWaText").textContent = catalog.settings.whatsappDisplay || ("+" + catalog.settings.whatsappNumber);
        document.getElementById("officeEmailText").textContent = catalog.settings.email;

        document.getElementById("adminBranch1Addr").value = catalog.settings.branch1Address;
        document.getElementById("adminBranch2Addr").value = catalog.settings.branch2Address;
        document.getElementById("adminWhatsappNum").value = catalog.settings.whatsappNumber;
        document.getElementById("adminEmailInput").value = catalog.settings.email;

        document.querySelectorAll(".swatch-btn, .mode-pill").forEach(btn => {
            const t = btn.dataset.theme || btn.dataset.quickTheme;
            btn.classList.toggle("active", t === currentTheme);
        });
    }

    document.querySelectorAll(".mode-pill").forEach(btn => {
        btn.addEventListener("click", () => {
            catalog.settings.theme = btn.dataset.quickTheme;
            applyThemeAndBranding();
            localStorage.setItem(STORAGE_KEY, JSON.stringify(catalog));
        });
    });

    // 2. MENU-DRIVEN STREAM NAVIGATION
    function renderStreamMenu() {
        const menuEl = document.getElementById("streamMenuList");
        const streamIcons = { "All": "🏛️", "Engineering": "⚙️", "Medical": "🩺", "Commerce": "📊", "Management": "💼" };
        const items = ["All", ...(catalog.streams || [])];
        menuEl.innerHTML = items.map(st => `
            <button type="button" class="nav-item stream-filter-btn ${activeStream === st ? "active" : ""}" data-stream="${esc(st)}">
                <span class="nav-icon">${streamIcons[st] || "🎓"}</span>
                <span>${st === "All" ? "All Streams Dashboard" : esc(st) + " Colleges"}</span>
            </button>
        `).join("");

        menuEl.querySelectorAll(".stream-filter-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                activeStream = btn.dataset.stream;
                switchView("catalog-view");
                renderStreamMenu();
                renderCollegeGrid();
                document.getElementById("sideMenu").classList.remove("open");
            });
        });
    }

    function switchView(viewId) {
        document.querySelectorAll(".view-pane").forEach(v => v.classList.remove("active"));
        const targetPane = document.getElementById(viewId);
        if (targetPane) targetPane.classList.add("active");
        document.querySelectorAll(".nav-item[data-nav]").forEach(btn => {
            btn.classList.toggle("active", btn.dataset.nav === viewId);
        });
        if (viewId === "calculator-view") {
            populatePresetDropdowns();
            updateCalculatorGraph();
        }
    }

    document.querySelectorAll("[data-nav]").forEach(btn => {
        btn.addEventListener("click", () => {
            switchView(btn.dataset.nav);
            document.getElementById("sideMenu").classList.remove("open");
        });
    });

    document.getElementById("sidebarToggle").addEventListener("click", () => {
        document.getElementById("sideMenu").classList.toggle("open");
    });

    // 3. E-COMMERCE COLLEGE GRID
    function renderCollegeGrid() {
        const query = document.getElementById("globalSearchInput").value.toLowerCase().trim();
        const sortBy = document.getElementById("sortSelect").value;
        const visibleCols = getVisibleColleges();

        const totalCourses = visibleCols.reduce((sum, c) => sum + (c.courses ? c.courses.length : 0), 0);
        document.getElementById("statColleges").textContent = visibleCols.length;
        document.getElementById("statCourses").textContent = totalCourses;

        let filtered = visibleCols.filter(col => {
            const matchStream = activeStream === "All" || col.stream.toLowerCase() === activeStream.toLowerCase();
            const matchText = !query ||
                col.name.toLowerCase().includes(query) ||
                col.location.toLowerCase().includes(query) ||
                (col.courses || []).some(cr => cr.name.toLowerCase().includes(query));
            return matchStream && matchText;
        });

        if (sortBy === "price-low") {
            filtered.sort((a, b) => {
                const minA = Math.min(...(a.courses || []).map(x => x.ourTotal), Infinity);
                const minB = Math.min(...(b.courses || []).map(x => x.ourTotal), Infinity);
                return minA - minB;
            });
        } else if (sortBy === "courses") {
            filtered.sort((a, b) => (b.courses || []).length - (a.courses || []).length);
        }

        document.getElementById("activeStreamHeading").textContent =
            activeStream === "All" ? `All Active Colleges (${filtered.length})` : `${activeStream} Colleges (${filtered.length})`;

        const grid = document.getElementById("collegeGrid");
        if (!filtered.length) {
            grid.innerHTML = `<div class="panel-card"><p>No visible colleges match this filter.</p></div>`;
            return;
        }

        grid.innerHTML = filtered.map(col => {
            const courseRowsHtml = (col.courses || []).slice(0, 3).map(cr => {
                const { amount, pct } = getDiscountStats(cr.regularTotal, cr.ourTotal);
                return `
                    <div class="card-course-row">
                        <div class="cc-left">
                            <strong>${esc(cr.name)}</strong>
                            <small>Year-Wise: ${formatINR(cr.yearWiseFee)}/yr • Total: <del>${formatINR(cr.regularTotal)}</del></small>
                        </div>
                        <div class="cc-right">
                            <strong>Our Total: ${formatINR(cr.ourTotal)}</strong>
                            <span class="course-disc-chip">${pct.toFixed(1)}% OFF (Save ${formatINR(amount)})</span>
                        </div>
                    </div>
                `;
            }).join("");

            return `
                <article class="college-card" data-col-id="${esc(col.id)}">
                    <div class="card-img-wrap">
                        <img src="${esc(col.photo)}" alt="${esc(col.name)}">
                        <span class="stream-badge">${esc(col.stream)}</span>
                        <span class="accred-badge">${esc(col.accreditation)}</span>
                    </div>
                    <div class="card-content">
                        <h4>${esc(col.name)}</h4>
                        <p class="card-loc">📍 ${esc(col.location)} • ${(col.courses || []).length} Course(s)</p>
                        <div class="card-course-list">
                            ${courseRowsHtml}
                        </div>
                        <button type="button" class="view-fees-btn">Inspect Full Fee Table & WhatsApp Quote →</button>
                    </div>
                </article>
            `;
        }).join("");

        grid.querySelectorAll(".college-card").forEach(card => {
            card.addEventListener("click", () => openCollegeModal(card.dataset.colId));
        });
    }

    document.getElementById("globalSearchInput").addEventListener("input", renderCollegeGrid);
    document.getElementById("sortSelect").addEventListener("change", renderCollegeGrid);

    // 4. COLLEGE DETAIL MODAL
    function openCollegeModal(colId) {
        const col = getVisibleColleges().find(c => c.id === colId);
        if (!col) return;
        activeModalCollege = col;
        selectedModalCourseIdx = 0;

        document.getElementById("modalColImg").src = col.photo;
        document.getElementById("modalColStream").textContent = col.stream;
        document.getElementById("modalColName").textContent = col.name;
        document.getElementById("modalColMeta").textContent = `📍 ${col.location}  |  🏅 ${col.accreditation}`;
        document.getElementById("modalColHighlights").textContent = col.highlights;
        document.getElementById("modalColAdmission").textContent = col.admissionDetails || "Direct management quota seat counseling available at Jayanagar & Sanjay Nagar branches.";

        renderModalCourses();
        renderModalChart();
        document.getElementById("collegeModal").classList.remove("hidden");
    }

    function renderModalCourses() {
        const tbody = document.getElementById("modalCoursesBody");
        tbody.innerHTML = (activeModalCollege.courses || []).map((cr, idx) => {
            const { amount, pct } = getDiscountStats(cr.regularTotal, cr.ourTotal);
            const isSel = idx === selectedModalCourseIdx;
            return `
                <tr style="${isSel ? "background: rgba(212,175,55,0.12);" : ""}">
                    <td>
                        <strong>${esc(cr.name)}</strong><br>
                        <small class="muted-text">${esc(cr.duration)} • ${cr.seatsLeft || 4} seats left</small>
                    </td>
                    <td><strong>${formatINR(cr.yearWiseFee)}</strong>/yr</td>
                    <td><del style="color:#ef4444">${formatINR(cr.regularTotal)}</del></td>
                    <td><strong style="color:var(--success)">${formatINR(cr.ourTotal)}</strong></td>
                    <td><span class="disc-badge">${pct.toFixed(1)}% OFF</span></td>
                    <td><strong style="color:var(--success)">${formatINR(amount)}</strong></td>
                    <td>
                        <button type="button" class="btn-primary select-course-btn" data-idx="${idx}" style="padding:5px 9px;font-size:0.74rem;">
                            ${isSel ? "Selected ✓" : "Select"}
                        </button>
                    </td>
                </tr>
            `;
        }).join("");

        tbody.querySelectorAll(".select-course-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                selectedModalCourseIdx = parseInt(btn.dataset.idx);
                renderModalCourses();
            });
        });
    }

    function renderModalChart() {
        if (typeof Chart === "undefined") return;
        const ctx = document.getElementById("modalFeeChart").getContext("2d");
        if (modalChart) modalChart.destroy();
        const courses = activeModalCollege.courses || [];
        modalChart = new Chart(ctx, {
            type: "bar",
            data: {
                labels: courses.map(c => c.name.slice(0, 18) + "..."),
                datasets: [{
                    label: "Course Discount (%)",
                    data: courses.map(c => Number(getDiscountStats(c.regularTotal, c.ourTotal).pct.toFixed(1))),
                    backgroundColor: ["#d4af37", "#10b981", "#3b82f6", "#8b5cf6"],
                    borderRadius: 6
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: { y: { beginAtZero: true, max: 50 } }
            }
        });
    }

    document.getElementById("closeModalBtn").addEventListener("click", () => {
        document.getElementById("collegeModal").classList.add("hidden");
    });

    function buildWhatsAppUrl(messageText) {
        const cleanPhone = String(catalog.settings.whatsappNumber || "918431825871").replace(/\D/g, "");
        return `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(messageText)}`;
    }

    document.getElementById("modalActionBtn").addEventListener("click", () => {
        if (!activeModalCollege) return;
        const course = activeModalCollege.courses[selectedModalCourseIdx] || activeModalCollege.courses[0];
        const { amount, pct } = getDiscountStats(course.regularTotal, course.ourTotal);
        const channel = document.querySelector("input[name='modalChannel']:checked").value;

        if (channel === "whatsapp") {
            const msg =
                `Hello Vasista Career Solutions! I want to inquire about:\n` +
                `• College: ${activeModalCollege.name}\n` +
                `• Course: ${course.name} (${course.duration})\n` +
                `• Year-Wise Fee: ${formatINR(course.yearWiseFee)}/yr\n` +
                `• Regular Total Package: ${formatINR(course.regularTotal)}\n` +
                `• Vasista Our Total Package: ${formatINR(course.ourTotal)}\n` +
                `• Discount: ${pct.toFixed(1)}% OFF (Save ${formatINR(amount)})`;
            window.open(buildWhatsAppUrl(msg), "_blank");
        } else {
            document.getElementById("collegeModal").classList.add("hidden");
            switchView("office-view");
        }
    });

    // 5. INTERACTIVE FEE & DISCOUNT GRAPH CALCULATOR
    function populatePresetDropdowns() {
        const presetSel = document.getElementById("calcPresetSelect");
        const inqSel = document.getElementById("inqCourseSelect");
        const options = [];
        getVisibleColleges().forEach(col => {
            (col.courses || []).forEach(cr => {
                const payload = `${cr.yearWiseFee}|${cr.regularTotal}|${cr.ourTotal}`;
                const label = `${col.name} — ${cr.name}`;
                options.push(`<option value="${payload}" data-label="${esc(label)}">${esc(label)}</option>`);
            });
        });
        presetSel.innerHTML = options.join("");
        inqSel.innerHTML = options.join("");
    }

    document.getElementById("calcPresetSelect").addEventListener("change", e => {
        const [yr, reg, our] = e.target.value.split("|").map(Number);
        document.getElementById("calcYearInput").value = yr;
        document.getElementById("calcRegularInput").value = reg;
        document.getElementById("calcOurInput").value = our;
        updateCalculatorGraph();
    });

    function updateCalculatorGraph() {
        const yr = parseFloat(document.getElementById("calcYearInput").value) || 0;
        const reg = parseFloat(document.getElementById("calcRegularInput").value) || 0;
        const our = parseFloat(document.getElementById("calcOurInput").value) || 0;
        const { amount, pct } = getDiscountStats(reg, our);

        document.getElementById("calcYearDisplay").textContent = formatINR(yr) + "/yr";
        document.getElementById("calcRegDisplay").textContent = formatINR(reg);
        document.getElementById("calcOurDisplay").textContent = formatINR(our);
        document.getElementById("calcPctDisplay").textContent = pct.toFixed(1) + "% OFF";
        document.getElementById("calcAmtDisplay").textContent = formatINR(amount);

        if (typeof Chart === "undefined") return;
        const ctx = document.getElementById("discountComparisonChart").getContext("2d");
        if (calcChart) calcChart.destroy();
        calcChart = new Chart(ctx, {
            type: "bar",
            data: {
                labels: ["Year-Wise Fee (₹)", "Total Package (₹)", "Our Total Package (₹)", "Discount Amount (₹)"],
                datasets: [{
                    label: `Course Discount: ${pct.toFixed(1)}%`,
                    data: [yr, reg, our, amount],
                    backgroundColor: ["#6366f1", "#ef4444", "#2563eb", "#10b981"],
                    borderRadius: 8
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    title: { display: true, text: `Course Fee Breakdown & ${pct.toFixed(1)}% Discount` }
                }
            }
        });
    }

    ["calcYearInput", "calcRegularInput", "calcOurInput"].forEach(id => {
        document.getElementById(id).addEventListener("input", updateCalculatorGraph);
    });

    // 6. OFFICE INQUIRY & WHATSAPP API (+91 8431825871)
    document.getElementById("submitInquiryBtn").addEventListener("click", () => {
        const name = document.getElementById("inqName").value.trim() || "Student";
        const courseOpt = document.getElementById("inqCourseSelect");
        const label = courseOpt.options[courseOpt.selectedIndex]?.dataset.label || "Admission Inquiry";
        const [yr, reg, our] = (courseOpt.value || "0|0|0").split("|").map(Number);
        const { amount, pct } = getDiscountStats(reg, our);
        const channel = document.querySelector("input[name='contactChannel']:checked").value;
        const fb = document.getElementById("inquiryFeedback");

        if (channel === "whatsapp") {
            const msg =
                `Hello Vasista Career Solutions (${catalog.settings.whatsappDisplay}), my name is ${name}.\n` +
                `• Course: ${label}\n` +
                `• Year-Wise Fee: ${formatINR(yr)}/yr\n` +
                `• Total Package: ${formatINR(reg)}\n` +
                `• Our Total Package: ${formatINR(our)}\n` +
                `• Discount: ${pct.toFixed(1)}% OFF (Save ${formatINR(amount)})`;
            window.open(buildWhatsAppUrl(msg), "_blank");
            fb.textContent = `✅ Connected to WhatsApp API (${catalog.settings.whatsappDisplay}) with your fee breakdown!`;
        } else if (channel === "visit_jayanagar") {
            fb.textContent = `✅ Walk-in counseling noted for ${name} at Jayanagar Head Office (${catalog.settings.branch1Address}).`;
        } else {
            fb.textContent = `✅ Walk-in counseling noted for ${name} at Sanjay Nagar Branch (${catalog.settings.branch2Address}).`;
        }
        fb.classList.remove("hidden");
    });

    // 7. ADMIN CONTROL STUDIO (WITH SERVER + LOCAL RESILIENCE)
    function refreshAdminUI() {
        const allColOptions = (catalog.colleges || []).map(c =>
            `<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.stream)}) ${c.hidden ? "[HIDDEN]" : ""}</option>`
        ).join("");
        document.getElementById("adminCourseColSelect").innerHTML = allColOptions;
        document.getElementById("newColStream").innerHTML = (catalog.streams || [])
            .map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join("");

        const dir = document.getElementById("adminCollegeList");
        dir.innerHTML = (catalog.colleges || []).map(c => `
            <div class="dir-card">
                <div class="dir-top">
                    <div>
                        <strong>${esc(c.name)}</strong>
                        <small class="muted-text" style="display:block;margin:0;">${esc(c.stream)} • ${(c.courses || []).length} course(s)</small>
                    </div>
                    <span class="vis-badge ${c.hidden ? "hidden-st" : "shown"}">${c.hidden ? "HIDDEN" : "SHOWN"}</span>
                </div>
                <div class="dir-actions">
                    <button type="button" class="dir-btn toggle-vis-btn" data-id="${esc(c.id)}">
                        ${c.hidden ? "👁️ Show College" : "🙈 Hide College"}
                    </button>
                    <label class="photo-upload-label">
                        📷 Upload New Photo
                        <input type="file" accept="image/*" class="replace-photo-input" data-id="${esc(c.id)}">
                    </label>
                    <button type="button" class="dir-btn danger del-col-btn" data-id="${esc(c.id)}">Delete</button>
                </div>
            </div>
        `).join("");

        dir.querySelectorAll(".toggle-vis-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                const target = catalog.colleges.find(x => x.id === btn.dataset.id);
                if (target) {
                    target.hidden = !target.hidden;
                    persistState();
                    syncAllUI();
                }
            });
        });

        dir.querySelectorAll(".replace-photo-input").forEach(inp => {
            inp.addEventListener("change", e => {
                const file = e.target.files[0];
                const target = catalog.colleges.find(x => x.id === inp.dataset.id);
                if (file && target) {
                    compressImageFile(file, dataUrl => {
                        target.photo = dataUrl;
                        persistState();
                        syncAllUI();
                        alert(`Updated custom photo for ${target.name}!`);
                    });
                }
            });
        });

        dir.querySelectorAll(".del-col-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                if (confirm("Delete this college permanently?")) {
                    catalog.colleges = catalog.colleges.filter(x => x.id !== btn.dataset.id);
                    persistState();
                    syncAllUI();
                }
            });
        });

        renderAdminSelectedCollegeCourses();
    }

    function renderAdminSelectedCollegeCourses() {
        const colId = document.getElementById("adminCourseColSelect").value;
        const col = catalog.colleges.find(c => c.id === colId);
        const listEl = document.getElementById("adminExistingCoursesList");
        if (!col) {
            listEl.innerHTML = "";
            return;
        }
        listEl.innerHTML = (col.courses || []).map((cr, idx) => {
            const { amount, pct } = getDiscountStats(cr.regularTotal, cr.ourTotal);
            return `
                <div class="mini-cr-row">
                    <span><strong>${esc(cr.name)}</strong> • Yr: ${formatINR(cr.yearWiseFee)} | Total: ${formatINR(cr.regularTotal)} | Our: ${formatINR(cr.ourTotal)} (${pct.toFixed(1)}% / ${formatINR(amount)})</span>
                    <button type="button" class="dir-btn danger del-cr-btn" data-idx="${idx}">✕</button>
                </div>
            `;
        }).join("");

        listEl.querySelectorAll(".del-cr-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                col.courses.splice(parseInt(btn.dataset.idx), 1);
                persistState();
                syncAllUI();
            });
        });
    }

    document.getElementById("adminCourseColSelect").addEventListener("change", renderAdminSelectedCollegeCourses);

    function updateAdminCoursePreview() {
        const reg = parseFloat(document.getElementById("newCourseRegTotal").value) || 0;
        const our = parseFloat(document.getElementById("newCourseOurTotal").value) || 0;
        const { amount, pct } = getDiscountStats(reg, our);
        document.getElementById("liveCoursePreviewStrip").textContent =
            `Live Calculation → Discount %: ${pct.toFixed(1)}% OFF  |  Discount Amount: ${formatINR(amount)}`;
    }
    ["newCourseRegTotal", "newCourseOurTotal"].forEach(id => {
        document.getElementById(id).addEventListener("input", updateAdminCoursePreview);
    });

    async function unlockAdminSession() {
        const password = document.getElementById("adminPasswordInput").value.trim();
        if (password === "vasista2026") {
            try {
                const res = await fetch(`${API_BASE}/api/admin/login`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ password })
                });
                const data = await res.json();
                adminToken = data.token || "local-admin-verified";
            } catch {
                adminToken = "local-admin-verified";
            }
            sessionStorage.setItem(TOKEN_KEY, adminToken);
            document.getElementById("adminLockBox").classList.add("hidden");
            document.getElementById("adminWorkspace").classList.remove("hidden");
            refreshAdminUI();
        } else {
            alert("Incorrect Admin Password. Use: vasista2026");
        }
    }

    document.getElementById("adminUnlockBtn").addEventListener("click", unlockAdminSession);
    document.getElementById("adminPasswordInput").addEventListener("keydown", e => {
        if (e.key === "Enter") unlockAdminSession();
    });

    document.getElementById("adminLockBtn").addEventListener("click", () => {
        adminToken = "";
        sessionStorage.removeItem(TOKEN_KEY);
        document.getElementById("adminWorkspace").classList.add("hidden");
        document.getElementById("adminLockBox").classList.remove("hidden");
        document.getElementById("adminPasswordInput").value = "";
    });

    document.querySelectorAll(".swatch-btn").forEach(btn => {
        btn.addEventListener("click", () => {
            catalog.settings.theme = btn.dataset.theme;
            applyThemeAndBranding();
            persistState();
        });
    });

    document.getElementById("addStreamBtn").addEventListener("click", () => {
        const val = document.getElementById("newStreamInput").value.trim();
        if (val && !catalog.streams.includes(val)) {
            catalog.streams.push(val);
            document.getElementById("newStreamInput").value = "";
            persistState();
            syncAllUI();
        }
    });

    document.getElementById("saveSettingsBtn").addEventListener("click", () => {
        catalog.settings.branch1Address = document.getElementById("adminBranch1Addr").value.trim();
        catalog.settings.branch2Address = document.getElementById("adminBranch2Addr").value.trim();
        const waDigits = document.getElementById("adminWhatsappNum").value.replace(/\D/g, "") || "918431825871";
        catalog.settings.whatsappNumber = waDigits;
        catalog.settings.whatsappDisplay = "+" + waDigits.slice(0, 2) + " " + waDigits.slice(2);
        catalog.settings.email = document.getElementById("adminEmailInput").value.trim();
        persistState();
        applyThemeAndBranding();
        alert("Saved Website Style Mode, Office Addresses & WhatsApp API settings!");
    });

    document.getElementById("addCollegeBtn").addEventListener("click", () => {
        const name = document.getElementById("newColName").value.trim();
        const stream = document.getElementById("newColStream").value;
        const location = document.getElementById("newColLocation").value.trim() || "Bengaluru";
        const accreditation = document.getElementById("newColAccred").value.trim() || "UGC / AICTE Approved";
        const isHidden = document.getElementById("newColVisibility").value === "hidden";
        const highlights = document.getElementById("newColHighlights").value.trim() || "Direct management quota seat counseling available.";
        const fileInput = document.getElementById("newColPhotoFile");
        const urlInput = document.getElementById("newColPhotoUrl").value.trim();

        if (!name) return alert("Please enter a college name.");

        const finalizeCreate = (photoSrc) => {
            catalog.colleges.unshift({
                id: "col-" + Date.now(),
                hidden: isHidden,
                name,
                stream,
                location,
                accreditation,
                photo: photoSrc || "https://images.unsplash.com/photo-1562774053-701939374585?auto=format&fit=crop&w=900&q=80",
                highlights,
                admissionDetails: "Contact Jayanagar (560011) or Sanjay Nagar (560094) branch for direct admission guidance.",
                courses: [
                    { name: `${stream} Flagship Program`, duration: "4 Years", yearWiseFee: 100000, regularTotal: 400000, ourTotal: 310000, seatsLeft: 5 }
                ]
            });
            document.getElementById("newColName").value = "";
            document.getElementById("newColPhotoFile").value = "";
            persistState();
            syncAllUI();
            alert(`College "${name}" created (${isHidden ? "Hidden" : "Shown"})!`);
        };

        if (fileInput.files && fileInput.files[0]) {
            compressImageFile(fileInput.files[0], finalizeCreate);
        } else {
            finalizeCreate(urlInput);
        }
    });

    document.getElementById("addCourseBtn").addEventListener("click", () => {
        const colId = document.getElementById("adminCourseColSelect").value;
        const name = document.getElementById("newCourseName").value.trim();
        const duration = document.getElementById("newCourseDuration").value.trim() || "4 Years";
        const yearWiseFee = parseInt(document.getElementById("newCourseYearFee").value);
        const regularTotal = parseInt(document.getElementById("newCourseRegTotal").value);
        const ourTotal = parseInt(document.getElementById("newCourseOurTotal").value);

        if (!name || !yearWiseFee || !regularTotal || !ourTotal) {
            return alert("Please enter Course Name, Year-Wise Fee, Total Package, and Our Total Package.");
        }
        const col = catalog.colleges.find(c => c.id === colId);
        if (col) {
            col.courses.push({ name, duration, yearWiseFee, regularTotal, ourTotal, seatsLeft: 4 });
            document.getElementById("newCourseName").value = "";
            persistState();
            syncAllUI();
            alert(`Added "${name}" to ${col.name}!`);
        }
    });

    function clientParseFeeText(rawText) {
        const lines = rawText.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        const extracted = [];
        lines.forEach(line => {
            const matches = [...line.matchAll(/(?:₹|rs\.?|inr)?\s*(\d[\d,]{3,9})/gi)];
            const nums = matches.map(m => parseInt(m[1].replace(/,/g, ""), 10)).filter(n => n >= 10000);
            if (nums.length) {
                let cleanName = line.replace(/(?:₹|rs\.?|inr)?\s*\d[\d,]{3,9}/gi, "").replace(/[-:|/]+/g, " ").trim();
                if (cleanName.length < 3) cleanName = `Program Option ${extracted.length + 1}`;
                const years = /b\.com|bba|bca|b\.sc/i.test(cleanName) ? 3 : (/mba|pgdm|m\.tech/i.test(cleanName) ? 2 : 4);
                let yearWise, regularTotal, ourTotal;
                if (nums.length >= 3) {
                    const s = nums.slice(0, 3).sort((a, b) => a - b);
                    [yearWise, ourTotal, regularTotal] = s;
                } else if (nums.length === 2) {
                    regularTotal = Math.max(nums[0], nums[1]);
                    ourTotal = Math.min(nums[0], nums[1]);
                    yearWise = Math.round(regularTotal / years);
                } else {
                    regularTotal = nums[0];
                    ourTotal = Math.round((regularTotal * 0.78) / 1000) * 1000;
                    yearWise = Math.round(regularTotal / years);
                }
                extracted.push({ name: cleanName.slice(0, 60), duration: `${years} Years`, yearWiseFee: yearWise, regularTotal, ourTotal, seatsLeft: 4 });
            }
        });
        return extracted;
    }

    document.getElementById("feeImageInput").addEventListener("change", async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const statusBox = document.getElementById("ocrStatusBox");
        const previewList = document.getElementById("ocrPreviewList");
        const applyBtn = document.getElementById("applyOcrBtn");

        statusBox.classList.remove("hidden");
        statusBox.textContent = "⏳ Scanning fee structure image with AI OCR...";
        previewList.innerHTML = "";
        applyBtn.classList.add("hidden");

        try {
            if (typeof Tesseract === "undefined") {
                statusBox.textContent = "⚠️ OCR library still loading from CDN. Wait 3 seconds and select the image again.";
                return;
            }
            const result = await Tesseract.recognize(file, "eng");
            try {
                const res = await fetch(`${API_BASE}/api/parse-fee-text`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ text: result.data.text })
                });
                const parsed = await res.json();
                pendingOcrCourses = parsed.courses || [];
            } catch {
                pendingOcrCourses = clientParseFeeText(result.data.text);
            }

            if (!pendingOcrCourses.length) {
                statusBox.textContent = "⚠️ No numeric fee rows detected. Upload a clearer fee chart image.";
                return;
            }
            statusBox.textContent = `✅ Extracted ${pendingOcrCourses.length} course(s):`;
            previewList.innerHTML = pendingOcrCourses.map(c => {
                const { amount, pct } = getDiscountStats(c.regularTotal, c.ourTotal);
                return `<div class="ocr-item"><strong>${esc(c.name)}</strong> • Yr: ${formatINR(c.yearWiseFee)} | Total: ${formatINR(c.regularTotal)} | Our: ${formatINR(c.ourTotal)} (${pct.toFixed(1)}% / ${formatINR(amount)})</div>`;
            }).join("");
            applyBtn.classList.remove("hidden");
        } catch {
            statusBox.textContent = "❌ OCR scan failed. Please try a high-contrast PNG/JPG.";
        }
    });

    document.getElementById("applyOcrBtn").addEventListener("click", () => {
        const colId = document.getElementById("adminCourseColSelect").value;
        const col = catalog.colleges.find(c => c.id === colId);
        if (col && pendingOcrCourses.length) {
            col.courses = pendingOcrCourses;
            persistState();
            syncAllUI();
            alert(`Auto-updated ${col.name} with scanned course fees!`);
            document.getElementById("applyOcrBtn").classList.add("hidden");
        }
    });

    // 8. BOTTOM-RIGHT FLOATING AI CHATBOT (WITH OFFLINE FALLBACK)
    const chatPopup = document.getElementById("chatWindow");
    const chatMessages = document.getElementById("chatMessages");

    document.getElementById("chatLauncherBtn").addEventListener("click", () => chatPopup.classList.toggle("hidden"));
    document.getElementById("chatCloseBtn").addEventListener("click", () => chatPopup.classList.add("hidden"));

    function localChatFallback(text) {
        const q = text.toLowerCase();
        if (q.includes("office") || q.includes("address") || q.includes("jayanagar") || q.includes("sanjay")) {
            return `📍 <strong>1. ${esc(catalog.settings.branch1Name)}:</strong> ${esc(catalog.settings.branch1Address)}<br><br>📍 <strong>2. ${esc(catalog.settings.branch2Name)}:</strong> ${esc(catalog.settings.branch2Address)}`;
        }
        const cols = getVisibleColleges().filter(c => q.includes(c.stream.toLowerCase()) || c.name.toLowerCase().includes(q));
        if (cols.length) {
            return "🎓 Active colleges:<ul>" + cols.map(c => `<li><strong>${esc(c.name)}</strong> (${esc(c.stream)})</li>`).join("") + "</ul>Click any card for full fee structures!";
        }
        return `👋 Ask me about Engineering, Medical, Commerce, Management courses, or WhatsApp us at <strong>${esc(catalog.settings.whatsappDisplay)}</strong>.`;
    }

    async function sendChat(text) {
        if (!text.trim()) return;
        chatMessages.innerHTML += `<div class="chat-msg user">${esc(text)}</div>`;
        chatMessages.scrollTop = chatMessages.scrollHeight;

        let replyHtml = "";
        try {
            const res = await fetch(`${API_BASE}/api/chat`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ message: text, catalog })
            });
            const data = await res.json();
            replyHtml = data.reply;
        } catch {
            replyHtml = localChatFallback(text);
        }
        chatMessages.innerHTML += `<div class="chat-msg bot">${replyHtml}</div>`;
        chatMessages.scrollTop = chatMessages.scrollHeight;
    }

    document.getElementById("chatForm").addEventListener("submit", e => {
        e.preventDefault();
        const inp = document.getElementById("chatInput");
        sendChat(inp.value);
        inp.value = "";
    });

    document.querySelectorAll(".c-chip").forEach(chip => {
        chip.addEventListener("click", () => sendChat(chip.dataset.q));
    });

    function syncAllUI() {
        applyThemeAndBranding();
        renderStreamMenu();
        renderCollegeGrid();
        populatePresetDropdowns();
        refreshAdminUI();
    }

    syncAllUI();
});