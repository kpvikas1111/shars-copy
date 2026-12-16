(function () {
  let vaultColleges = [];
  let activeId = "";

  const lockScreen = document.getElementById("vaultLockScreen");
  const appShell = document.getElementById("vaultAppShell");
  const loginMsg = document.getElementById("vaultLoginMsg");
  const statusEl = document.getElementById("globalStatus");

  function setStatus(msg) {
    if (statusEl) statusEl.textContent = msg;
  }

  function authHeaders() {
    return { "Content-Type": "application/json" };
  }

  function showUnlocked(username) {
    lockScreen.classList.add("hidden");
    appShell.style.display = "block";
    document.getElementById("vaultPathHint").textContent = "Signed in as " + (username || "vault");
  }

  function showLocked(msg) {
    appShell.style.display = "none";
    lockScreen.classList.remove("hidden");
    if (msg) {
      loginMsg.textContent = msg;
      loginMsg.className = "lock-msg err";
    }
  }

  async function checkAuth() {
    try {
      const res = await fetch("/api/vault/auth-status", { headers: authHeaders() });
      const d = await res.json();
      if (d.authenticated) {
        showUnlocked(d.username);
        await loadVaultData();
      } else {
        showLocked();
      }
    } catch (e) {
      showLocked("Could not reach server.");
    }
  }

  async function doLogin() {
    const username = document.getElementById("vLoginUser").value.trim();
    const password = document.getElementById("vLoginPass").value.trim();
    try {
      const res = await fetch("/api/vault/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const d = await res.json();
      if (!res.ok || !d.ok) {
        showLocked(d.error || "Invalid credentials.");
        return;
      }
      showUnlocked(d.username);
      await loadVaultData();
    } catch (e) {
      showLocked("Login request failed.");
    }
  }

  async function doLogout() {
    await fetch("/api/vault/logout", { method: "POST", headers: authHeaders() });
    showLocked();
  }

  async function loadVaultData() {
    const res = await fetch("/api/vault/data", { headers: authHeaders() });
    if (res.status === 401) {
      showLocked("Session expired. Please sign in.");
      return;
    }
    const d = await res.json();
    vaultColleges = d.colleges || [];
    if (!activeId && vaultColleges.length) activeId = vaultColleges[0].id;
    renderCollegeList();
    renderSnapshots(d.snapshots || []);
    renderActiveCollege();
    setStatus("Vault loaded (" + vaultColleges.length + " colleges).");
  }

  function renderCollegeList() {
    const listEl = document.getElementById("collegeList");
    document.getElementById("vaultCountLabel").textContent = "Colleges (" + vaultColleges.length + ")";
    listEl.innerHTML = "";
    if (!vaultColleges.length) {
      const p = document.createElement("p");
      p.textContent = "No colleges yet.";
      p.style.color = "var(--ink-muted)";
      listEl.appendChild(p);
      return;
    }
    vaultColleges.forEach((c) => {
      const item = document.createElement("div");
      item.className = "col-item" + (c.id === activeId ? " active" : "");
      item.addEventListener("click", () => {
        activeId = c.id;
        renderCollegeList();
        renderActiveCollege();
      });
      const left = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = c.short_name || c.name;
      const sub = document.createElement("div");
      sub.style.fontSize = "0.75rem";
      sub.style.color = "var(--ink-muted)";
      sub.textContent = (c.courses || []).length + " courses";
      left.appendChild(title);
      left.appendChild(sub);

      const badge = document.createElement("span");
      badge.className = "badge " + (c.visible ? "badge-visible" : "badge-hidden");
      badge.textContent = c.visible ? "Visible" : "Hidden";

      item.appendChild(left);
      item.appendChild(badge);
      listEl.appendChild(item);
    });
  }

  function renderSnapshots(snaps) {
    const el = document.getElementById("snapshotList");
    el.innerHTML = "";
    if (!snaps.length) {
      el.textContent = "No snapshots yet.";
      return;
    }
    snaps.forEach((s) => {
      const row = document.createElement("div");
      row.className = "snap-item";
      const info = document.createElement("div");
      info.textContent = (s.updated_at || "") + " — " + (s.reason || "Snapshot");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-secondary btn-sm";
      btn.textContent = "Restore";
      btn.addEventListener("click", async () => {
        const res = await fetch("/api/vault/restore-snapshot", {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ file: s.file }),
        });
        if (res.ok) {
          await loadVaultData();
          setStatus("Restored snapshot: " + s.file);
        }
      });
      row.appendChild(info);
      row.appendChild(btn);
      el.appendChild(row);
    });
  }

  function getActiveCollege() {
    return vaultColleges.find((c) => c.id === activeId) || null;
  }

  function renderActiveCollege() {
    const col = getActiveCollege();
    if (!col) return;
    document.getElementById("fName").value = col.name || "";
    document.getElementById("fShort").value = col.short_name || "";
    document.getElementById("fStream").value = col.stream || "Engineering";
    document.getElementById("fLoc").value = col.location || "";
    document.getElementById("fRating").value = col.rating || 4.5;
    document.getElementById("fPhoto").value = col.image_url || col.photo || "";
    document.getElementById("fDesc").value = col.description || col.details || "";

    const banner = document.getElementById("collegeVisibilityBanner");
    const visTitle = document.getElementById("visBannerTitle");
    const visBtn = document.getElementById("toggleCollegeHideBtn");
    if (col.visible) {
      banner.className = "vis-banner visible";
      visTitle.textContent = "Visible on Public Site";
      visBtn.textContent = "Hide College";
    } else {
      banner.className = "vis-banner hidden";
      visTitle.textContent = "Hidden from Public Site";
      visBtn.textContent = "Show College";
    }

    renderCourses(col);
  }

  function renderCourses(col) {
    const box = document.getElementById("courseCards");
    box.innerHTML = "";
    (col.courses || []).forEach((crs, idx) => {
      const card = document.createElement("div");
      card.className = "course-card" + (crs.hidden ? " is-hidden" : "");

      const head = document.createElement("div");
      head.className = "course-head";
      const hTitle = document.createElement("strong");
      hTitle.textContent = crs.name || "Course " + (idx + 1);
      const hBtns = document.createElement("div");
      hBtns.style.display = "flex";
      hBtns.style.gap = "6px";

      const hideBtn = document.createElement("button");
      hideBtn.type = "button";
      hideBtn.className = "btn btn-amber btn-sm";
      hideBtn.textContent = crs.hidden ? "Unhide" : "Hide";
      hideBtn.addEventListener("click", () => {
        crs.hidden = !crs.hidden;
        renderCourses(col);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-danger btn-sm";
      delBtn.textContent = "Remove";
      delBtn.addEventListener("click", () => {
        col.courses.splice(idx, 1);
        renderCourses(col);
      });

      hBtns.appendChild(hideBtn);
      hBtns.appendChild(delBtn);
      head.appendChild(hTitle);
      head.appendChild(hBtns);
      card.appendChild(head);

      const grid = document.createElement("div");
      grid.className = "grid";

      const fields = [
        { key: "name", label: "Course Name", type: "text" },
        { key: "duration_years", label: "Years", type: "number" },
        { key: "year_wise_fee", label: "College Annual Fee", type: "number" },
        { key: "our_year_wise_fee", label: "Vasista Annual Fee", type: "number" },
        { key: "total_package", label: "College Total Package", type: "number" },
        { key: "our_total_package", label: "Vasista Total Package", type: "number" },
      ];

      fields.forEach((f) => {
        const wrap = document.createElement("div");
        const lbl = document.createElement("label");
        lbl.textContent = f.label;
        const inp = document.createElement("input");
        inp.type = f.type;
        inp.value = crs[f.key] != null ? crs[f.key] : "";
        inp.addEventListener("input", () => {
          crs[f.key] = f.type === "number" ? Number(inp.value || 0) : inp.value;
          if (f.key === "name") hTitle.textContent = inp.value || "Course";
        });
        wrap.appendChild(lbl);
        wrap.appendChild(inp);
        grid.appendChild(wrap);
      });

      card.appendChild(grid);
      box.appendChild(card);
    });
  }

  function collectActiveCollege() {
    const col = getActiveCollege();
    if (!col) return null;
    col.name = document.getElementById("fName").value.trim();
    col.short_name = document.getElementById("fShort").value.trim();
    col.stream = document.getElementById("fStream").value.trim();
    col.location = document.getElementById("fLoc").value.trim();
    col.rating = Number(document.getElementById("fRating").value || 4.5);
    const photo = document.getElementById("fPhoto").value.trim();
    col.image_url = photo;
    col.photo = photo;
    const desc = document.getElementById("fDesc").value.trim();
    col.description = desc;
    col.details = desc;
    return col;
  }

  document.getElementById("vLoginBtn").addEventListener("click", doLogin);
  document.getElementById("vLoginPass").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); doLogin(); }
  });
  document.getElementById("lockVaultBtn").addEventListener("click", doLogout);

  document.getElementById("newCollegeBtn").addEventListener("click", () => {
    const id = "col-" + Date.now();
    vaultColleges.unshift({
      id,
      name: "New Partner College",
      short_name: "NEW",
      stream: "Engineering",
      location: "Bengaluru",
      visible: false,
      courses: [],
    });
    activeId = id;
    renderCollegeList();
    renderActiveCollege();
    setStatus("New draft college created. Click Save & Sync to persist.");
  });

  document.getElementById("addCourseBtn").addEventListener("click", () => {
    const col = getActiveCollege();
    if (!col) return;
    col.courses = col.courses || [];
    col.courses.push({
      id: "crs-" + Date.now(),
      name: "New Branch",
      duration_years: 4,
      year_wise_fee: 0,
      our_year_wise_fee: 0,
      total_package: 0,
      our_total_package: 0,
      hidden: false,
    });
    renderCourses(col);
  });

  document.getElementById("saveCollegeBtn").addEventListener("click", async () => {
    const col = collectActiveCollege();
    if (!col) return;
    const res = await fetch("/api/vault/save-college", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ college: col }),
    });
    if (res.ok) {
      await loadVaultData();
      setStatus("Saved and synced: " + col.name);
    }
  });

  document.getElementById("toggleCollegeHideBtn").addEventListener("click", async () => {
    const col = getActiveCollege();
    if (!col) return;
    const res = await fetch("/api/vault/toggle-hide", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ id: col.id }),
    });
    if (res.ok) await loadVaultData();
  });

  document.getElementById("deleteCollegeBtn").addEventListener("click", async () => {
    const col = getActiveCollege();
    if (!col || !confirm("Delete " + col.name + "?")) return;
    const res = await fetch("/api/vault/delete-college", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ id: col.id }),
    });
    if (res.ok) {
      activeId = "";
      await loadVaultData();
    }
  });

  document.getElementById("pushSiteBtn").addEventListener("click", async () => {
    const res = await fetch("/api/vault/push-to-site", { method: "POST", headers: authHeaders() });
    if (res.ok) setStatus("Synced visible colleges to public portal.");
  });

  document.getElementById("sampleExcelBtn").addEventListener("click", () => {
    window.location.href = "/api/vault/sample-excel";
  });
  document.getElementById("exportJsonBtn").addEventListener("click", () => {
    window.location.href = "/api/vault/export?format=json";
  });
  document.getElementById("exportCsvBtn").addEventListener("click", () => {
    window.location.href = "/api/vault/export?format=csv";
  });

  document.getElementById("importBtn").addEventListener("click", async () => {
    const fileEl = document.getElementById("importFile");
    const file = fileEl.files[0];
    if (!file) {
      setStatus("Please choose an Excel (.xlsx), CSV, or JSON file first.");
      return;
    }
    const mode = document.getElementById("importMode").value;
    const fname = file.name.toLowerCase();

    if (fname.endsWith(".xlsx") || fname.endsWith(".xlsm") || fname.endsWith(".csv")) {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("mode", mode);
      const res = await fetch("/api/vault/import-excel", {
        method: "POST",
        body: fd,
      });
      const d = await res.json();
      if (res.ok && d.ok) {
        fileEl.value = "";
        await loadVaultData();
        setStatus(d.message || "Excel imported and synced to public portal.");
      } else {
        setStatus("Import failed: " + (d.error || "Unknown error"));
      }
      return;
    }

    const text = await file.text();
    const parsed = JSON.parse(text);
    const colleges = Array.isArray(parsed) ? parsed : (parsed.colleges || []);
    const res = await fetch("/api/vault/import", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ colleges, mode }),
    });
    if (res.ok) {
      fileEl.value = "";
      await loadVaultData();
      setStatus("JSON imported and synced to public portal.");
    }
  });

  checkAuth();
})();
