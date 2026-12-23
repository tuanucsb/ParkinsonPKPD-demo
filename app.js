(function () {
  "use strict";

  const STORAGE_SANDBOX = "parkinson_pkpd_demo_sandbox_v1";
  const STORAGE_CHECKPOINTS = "parkinson_pkpd_demo_checkpoints_v1";
  const IDB_NAME = "ParkinsonPKPDDemoDB";
  const IDB_STORE = "demo_state";

  let appData = null;
  let activeStageIdx = 0;
  let activeReplayDay = 14;
  let replayTimer = null;
  let activeGenotypeIdx = 1; // LRRK2 Asian EOPD default
  let savedCheckpoints = [];
  let mpcAnimTimer = null;

  // =========================================================================
  // 1. DARK MODE TOGGLE (SYSTEM-AWARE TWO-STATE OVERRIDE)
  // =========================================================================
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  const darkMql = window.matchMedia("(prefers-color-scheme: dark)");

  function isDarkRendered() {
    const metaVal = schemeMeta ? schemeMeta.content : "light dark";
    if (metaVal === "dark") return true;
    if (metaVal === "light") return false;
    return darkMql.matches;
  }

  function applyStoredScheme(val) {
    if (!schemeMeta) return;
    schemeMeta.content = val || "light dark";
    redrawAllVisibleCanvases();
  }

  document.getElementById("theme-toggle")?.addEventListener("click", () => {
    const currentlyDark = isDarkRendered();
    const target = currentlyDark ? "light" : "dark";
    const sysScheme = darkMql.matches ? "dark" : "light";

    if (target === sysScheme) {
      try { localStorage.removeItem("color-scheme"); } catch {}
      applyStoredScheme("light dark");
    } else {
      try { localStorage.setItem("color-scheme", target); } catch {}
      applyStoredScheme(target);
    }
  });

  window.addEventListener("storage", (e) => {
    if (e.key === "color-scheme") {
      applyStoredScheme(e.newValue ?? "light dark");
    }
  });

  darkMql.addEventListener("change", () => {
    redrawAllVisibleCanvases();
  });

  // =========================================================================
  // 2. ACCESSIBLE TABS (FOCUSGROUP + HIDDEN="UNTIL-FOUND" + BEFOREMATCH)
  // =========================================================================
  const tablist = document.querySelector(".tablist");
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const panelsStack = document.querySelector(".tabpanels-stack");
  const panels = Array.from(document.querySelectorAll('[role="tabpanel"]'));

  function selectTab(selectedTab, moveFocus = false) {
    const targetPanelId = selectedTab.id.replace(/^tab-/, "panel-");
    tabs.forEach((tab) => {
      const isSel = tab === selectedTab;
      tab.setAttribute("aria-selected", String(isSel));
      tab.toggleAttribute("focusgroupstart", isSel);
      if (!Object.hasOwn(HTMLElement.prototype, "focusGroup")) {
        tab.tabIndex = isSel ? 0 : -1;
      }
    });

    panels.forEach((panel) => {
      const isMatch = panel.id === targetPanelId;
      if (isMatch) {
        panel.removeAttribute("hidden");
      } else {
        panel.setAttribute("hidden", "until-found");
      }
    });

    try {
      selectedTab.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" });
    } catch {
      selectedTab.scrollIntoView({ block: "nearest", inline: "nearest" });
    }

    if (moveFocus) selectedTab.focus();
    requestAnimationFrame(redrawAllVisibleCanvases);
  }

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => selectTab(tab, false));
  });

  if (!Object.hasOwn(HTMLElement.prototype, "focusGroup") && tablist) {
    tabs.forEach((t) => {
      t.tabIndex = t.getAttribute("aria-selected") === "true" ? 0 : -1;
    });
    tablist.addEventListener("keydown", (e) => {
      const idx = tabs.indexOf(document.activeElement);
      if (idx < 0) return;
      let nextIdx = -1;
      if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
      else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === "Home") nextIdx = 0;
      else if (e.key === "End") nextIdx = tabs.length - 1;
      if (nextIdx >= 0) {
        e.preventDefault();
        selectTab(tabs[nextIdx], true);
      }
    });
  }

  panelsStack?.addEventListener("beforematch", (e) => {
    const matchedPanel = e.target.closest('[role="tabpanel"]');
    if (!matchedPanel) return;
    const correspondingTab = document.getElementById(matchedPanel.id.replace(/^panel-/, "tab-"));
    if (correspondingTab) selectTab(correspondingTab, false);
  });

  if (!CSS.supports("animation-timeline", "scroll()")) {
    document.querySelectorAll(".scroller").forEach((scroller) => {
      const first = scroller.firstElementChild;
      const last = scroller.lastElementChild;
      if (!first || !last) return;
      const obs = new IntersectionObserver((entries) => {
        for (const { target, intersectionRatio } of entries) {
          scroller.classList.toggle(target === first ? "more-start" : "more-end", intersectionRatio < 1);
        }
      }, { root: scroller, threshold: 1, rootMargin: "1px" });
      obs.observe(first);
      obs.observe(last);
    });
  }

  // =========================================================================
  // 3. NATIVE DIALOG + LIGHT-DISMISS FALLBACK + INDEXEDDB PERSISTENCE
  // =========================================================================
  const saveDialog = document.getElementById("save-hub-dialog");

  if (saveDialog) {
    saveDialog.addEventListener("close", () => {
      saveDialog.returnValue = "";
    });

    if (!("closedBy" in HTMLDialogElement.prototype)) {
      const outside = (e, dlg) => {
        const r = dlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      saveDialog.addEventListener("pointerdown", (e) => { pressedOutside = outside(e, saveDialog); });
      saveDialog.addEventListener("pointerup", (e) => {
        if (pressedOutside && outside(e, saveDialog)) saveDialog.close();
      });
      saveDialog.addEventListener("click", (event) => {
        if (event.target !== saveDialog) return;
        if (!outside(event, saveDialog)) return;
        saveDialog.close();
      });
    }
  }

  document.getElementById("open-save-hub-btn")?.addEventListener("click", () => {
    renderSavedCheckpoints();
    if (saveDialog && !saveDialog.open) saveDialog.showModal();
  });

  function openIDB() {
    return new Promise((resolve) => {
      if (!("indexedDB" in window)) return resolve(null);
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = (ev) => {
        const db = ev.target.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
  }

  async function persistToIDB(stateObj) {
    try {
      const db = await openIDB();
      if (!db) return;
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put({ id: "patient_1_demo", ...stateObj });
    } catch {}
  }

  // =========================================================================
  // 4. HIGH-DPI CANVAS HELPER
  // =========================================================================
  function setupCanvas(canvas) {
    if (!canvas) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const cssW = rect.width > 20 ? rect.width : Number(canvas.getAttribute("width")) || 580;
    const cssH = rect.height > 20 ? rect.height : Number(canvas.getAttribute("height")) || 215;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, W: cssW, H: cssH, dark: isDarkRendered() };
  }

  function palette(dark) {
    return {
      grid: dark ? "rgba(148, 163, 184, 0.15)" : "rgba(100, 116, 139, 0.16)",
      text: dark ? "#cbd5e1" : "#475569",
      blue: dark ? "#60a5fa" : "#1d4ed8",
      emerald: dark ? "#34d399" : "#059669",
      amber: dark ? "#fbbf24" : "#d97706",
      rose: dark ? "#fb7185" : "#e11d48",
      purple: dark ? "#c084fc" : "#7c3aed",
      indigo: dark ? "#818cf8" : "#4f46e5"
    };
  }

  // =========================================================================
  // 5. TAB 1: FIVE-STAGE MECHANISTIC PIPELINE
  // =========================================================================
  function renderStages() {
    if (!appData) return;
    const rail = document.getElementById("stage-rail");
    if (!rail) return;
    rail.innerHTML = appData.stages.map((st, idx) => `
      <button type="button" class="stage-btn" aria-pressed="${idx === activeStageIdx}" data-stage-idx="${idx}">
        <div class="stage-num">${st.num}</div>
        <div class="stage-name">${st.title}</div>
        <span class="stage-badge mono">${st.badge}</span>
      </button>
    `).join("");

    rail.querySelectorAll(".stage-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeStageIdx = Number(btn.dataset.stageIdx);
        renderStages();
      });
    });

    const cur = appData.stages[activeStageIdx];
    if (cur) {
      document.getElementById("stage-failure-text").textContent = cur.failure;
      document.getElementById("stage-equation-text").textContent = cur.equation;
      document.getElementById("stage-lever-text").textContent = cur.lever;
    }
  }

  // =========================================================================
  // 6. TAB 2: 14-DAY MINUTE-BY-MINUTE LIVE OPTIMIZATION REPLAY
  // =========================================================================
  function renderDayPills() {
    const wrap = document.getElementById("replay-day-pills");
    if (!wrap || !appData) return;
    wrap.innerHTML = appData.dailyEvolution.map((d) => `
      <button type="button" class="day-pill ${d.day === activeReplayDay ? "active" : ""}" data-day="${d.day}">
        D${d.day}
      </button>
    `).join("");
    wrap.querySelectorAll(".day-pill").forEach((b) => {
      b.addEventListener("click", () => setReplayDay(Number(b.dataset.day)));
    });
  }

  function syncSliderFill(slider, valueText) {
    if (!slider) return;
    slider.style.setProperty("--attr-min", slider.min || 0);
    slider.style.setProperty("--attr-max", slider.max || 100);
    slider.style.setProperty("--control-value", slider.value);
    if (valueText) slider.setAttribute("aria-valuetext", valueText);
  }

  function setReplayDay(dayNum) {
    if (!appData) return;
    activeReplayDay = Math.max(1, Math.min(14, dayNum));
    const slider = document.getElementById("replay-day-slider");
    if (slider) {
      slider.value = String(activeReplayDay);
      syncSliderFill(slider, `Day ${activeReplayDay} of 14`);
    }
    renderDayPills();

    const rec = appData.dailyEvolution[activeReplayDay - 1];
    if (!rec) return;

    document.getElementById("replay-day-heading").textContent = `Day ${rec.day} — ${rec.phase}`;
    document.getElementById("replay-mins-sub").textContent =
      `Cumulative Wearable Stream Assimilated: ${(rec.day * 1440).toLocaleString()} / 20,160 minutes`;
    document.getElementById("rep-kpi-dose").textContent =
      `${rec.morningDose} / ${rec.maintDose} mg Q${rec.intervalH.toFixed(2)}h`;
    document.getElementById("rep-kpi-meal").textContent =
      `Lunch: ${rec.lunchProtG}g Prot (${rec.preMealWaterMl > 0 ? "+250mL H2O" : "No Water"})`;
    document.getElementById("rep-kpi-on").textContent =
      `${rec.goodOnH.toFixed(2)}h ON / ${rec.offH.toFixed(2)}h OFF`;
    document.getElementById("rep-kpi-updrs").textContent =
      `Mean Waking UPDRS-III: ${rec.meanUpdrs.toFixed(1)}`;
    document.getElementById("rep-kpi-dys").textContent =
      `${rec.dysH.toFixed(2)} h (Peak ${rec.peakDys.toFixed(2)})`;
    document.getElementById("rep-kpi-theta").textContent =
      `CL ${rec.thetaEst.cl.toFixed(1)} · ke0 ${rec.thetaEst.ke0.toFixed(2)}`;
    document.getElementById("rep-kpi-uncert").textContent =
      `Posterior Uncertainty: ±${rec.thetaEst.uncertaintyPct.toFixed(1)}%`;
    document.getElementById("rep-kpi-util").textContent =
      `${rec.utility >= 0 ? "+" : ""}${rec.utility.toFixed(1)} pts`;
    document.getElementById("rep-kpi-cog").textContent =
      `Mean Brain Clarity: ${rec.meanCog.toFixed(1)}/100`;
    document.getElementById("rep-decision-title").textContent =
      `⚙️ Closed-Loop Controller Action (Day ${rec.day} of 14):`;
    document.getElementById("rep-decision-body").textContent = rec.action;

    drawReplayCanvases();
  }

  function drawReplayCanvases() {
    if (!appData) return;
    const d1 = appData.dailyEvolution[0];
    const cur = appData.dailyEvolution[activeReplayDay - 1];

    // Canvas A: Within-Day UPDRS Day 1 vs Current Day + IMU dots
    const cA = setupCanvas(document.getElementById("canvas-rep-updrs"));
    if (cA) {
      const { ctx, W, H, dark } = cA;
      const pal = palette(dark);
      const padL = 38, padR = 16, padT = 14, padB = 24;
      const pW = W - padL - padR, pH = H - padT - padB;
      ctx.clearRect(0, 0, W, H);

      const xM = (t) => padL + (t / 24.0) * pW;
      const yM = (u) => padT + pH - ((Math.min(48, Math.max(10, u)) - 10) / 38.0) * pH;

      // Functional ON zone (UPDRS <= 26)
      const y26 = yM(26);
      ctx.fillStyle = dark ? "rgba(16, 185, 129, 0.10)" : "rgba(16, 185, 129, 0.09)";
      ctx.fillRect(padL, y26, pW, padT + pH - y26);

      ctx.strokeStyle = pal.grid;
      ctx.fillStyle = pal.text;
      ctx.font = "11px sans-serif";
      for (const uv of [15, 26, 35, 45]) {
        const py = yM(uv);
        ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(W - padR, py); ctx.stroke();
        ctx.fillText(String(uv), 8, py + 4);
      }
      for (let h = 0; h <= 24; h += 4) {
        ctx.fillText(`${String(h).padStart(2, "0")}:00`, xM(h) - 12, H - 6);
      }

      // Day 1 baseline dashed
      ctx.save();
      ctx.strokeStyle = pal.rose;
      ctx.lineWidth = 1.8;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      d1.trace.t.forEach((t, i) => {
        const px = xM(t), py = yM(d1.trace.updrs[i]);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.restore();

      // Wearable IMU scatter points
      ctx.fillStyle = dark ? "rgba(52, 211, 153, 0.38)" : "rgba(5, 150, 105, 0.34)";
      cur.trace.t.forEach((t, i) => {
        if (i % 2 === 0) {
          ctx.beginPath();
          ctx.arc(xM(t), yM(cur.trace.updrsSensor[i]), 2.1, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      // Selected Day UPDRS solid
      ctx.strokeStyle = pal.emerald;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      cur.trace.t.forEach((t, i) => {
        const px = xM(t), py = yM(cur.trace.updrs[i]);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }

    // Canvas B: Striatal Ce(t) & Cortical Brain Clarity
    const cB = setupCanvas(document.getElementById("canvas-rep-ce"));
    if (cB) {
      const { ctx, W, H, dark } = cB;
      const pal = palette(dark);
      const padL = 38, padR = 34, padT = 14, padB = 24;
      const pW = W - padL - padR, pH = H - padT - padB;
      ctx.clearRect(0, 0, W, H);

      const xM = (t) => padL + (t / 24.0) * pW;
      const yCe = (v) => padT + pH - (Math.min(2.6, Math.max(0, v)) / 2.6) * pH;
      const yCog = (c) => padT + pH - (Math.min(100, Math.max(25, c) - 25) / 75.0) * pH;

      const lidCeil = cur.amantadineEr ? 1.76 * 1.35 : 1.76;
      ctx.fillStyle = dark ? "rgba(59, 130, 246, 0.12)" : "rgba(37, 99, 235, 0.09)";
      ctx.fillRect(padL, yCe(lidCeil), pW, yCe(0.80) - yCe(lidCeil));

      ctx.strokeStyle = pal.grid;
      ctx.fillStyle = pal.text;
      ctx.font = "11px sans-serif";
      for (const cv of [0.8, 1.5, 2.2]) {
        const py = yCe(cv);
        ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(W - padR, py); ctx.stroke();
        ctx.fillText(cv.toFixed(1), 8, py + 4);
      }
      for (const cg of [50, 75, 95]) {
        ctx.fillText(String(cg), W - padR + 5, yCog(cg) + 4);
      }
      for (let h = 0; h <= 24; h += 4) {
        ctx.fillText(`${String(h).padStart(2, "0")}:00`, xM(h) - 12, H - 6);
      }

      // Ce curve
      ctx.strokeStyle = pal.blue;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      cur.trace.t.forEach((t, i) => {
        const px = xM(t), py = yCe(cur.trace.ce[i]);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.stroke();

      // Brain clarity curve
      ctx.strokeStyle = pal.purple;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      cur.trace.t.forEach((t, i) => {
        const px = xM(t), py = yCog(cur.trace.cog[i]);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }

    // Canvas C: 14-Day Clinical Trajectory
    const cC = setupCanvas(document.getElementById("canvas-rep-14d-outcomes"));
    if (cC) {
      const { ctx, W, H, dark } = cC;
      const pal = palette(dark);
      const padL = 36, padR = 32, padT = 14, padB = 24;
      const pW = W - padL - padR, pH = H - padT - padB;
      ctx.clearRect(0, 0, W, H);
      const xM = (d) => padL + ((d - 1) / 13.0) * pW;
      const yH = (h) => padT + pH - (Math.min(16.5, Math.max(0, h)) / 16.5) * pH;
      const yC = (c) => padT + pH - ((Math.min(100, Math.max(45, c)) - 45) / 55.0) * pH;

      ctx.strokeStyle = pal.grid;
      ctx.fillStyle = pal.text;
      ctx.font = "10px sans-serif";
      for (const hv of [0, 4, 8, 12, 16]) {
        const py = yH(hv);
        ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(W - padR, py); ctx.stroke();
        ctx.fillText(`${hv}h`, 6, py + 3);
      }
      for (let d = 1; d <= 14; d++) {
        ctx.fillText(`D${d}`, xM(d) - 7, H - 6);
      }

      ctx.fillStyle = dark ? "rgba(52, 211, 153, 0.14)" : "rgba(5, 150, 105, 0.12)";
      ctx.fillRect(xM(activeReplayDay) - 11, padT, 22, pH);

      const plotLine = (fn, ym, col, dashed = false) => {
        ctx.save();
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.3;
        if (dashed) ctx.setLineDash([4, 3]);
        ctx.beginPath();
        appData.dailyEvolution.forEach((r, idx) => {
          const px = xM(r.day), py = ym(fn(r));
          if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        });
        ctx.stroke();
        ctx.restore();
        appData.dailyEvolution.forEach((r) => {
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(xM(r.day), ym(fn(r)), r.day === activeReplayDay ? 4.5 : 2.6, 0, Math.PI * 2);
          ctx.fill();
        });
      };

      plotLine((r) => r.goodOnH, yH, pal.emerald);
      plotLine((r) => r.offH, yH, pal.rose);
      plotLine((r) => r.dysH, yH, pal.amber, true);
      plotLine((r) => r.meanCog, yC, pal.purple);
    }

    // Canvas D: Utility J(u) & Bayesian Uncertainty
    const cD = setupCanvas(document.getElementById("canvas-rep-14d-utility"));
    if (cD) {
      const { ctx, W, H, dark } = cD;
      const pal = palette(dark);
      const padL = 40, padR = 34, padT = 14, padB = 24;
      const pW = W - padL - padR, pH = H - padT - padB;
      ctx.clearRect(0, 0, W, H);
      const xM = (d) => padL + ((d - 1) / 13.0) * pW;
      const yJ = (j) => padT + pH - ((Math.min(180, Math.max(-70, j)) + 70) / 250.0) * pH;
      const yU = (u) => padT + pH - (Math.min(35, Math.max(0, u)) / 35.0) * pH;

      ctx.strokeStyle = pal.grid;
      ctx.fillStyle = pal.text;
      ctx.font = "10px sans-serif";
      for (const jv of [-50, 0, 50, 100, 150]) {
        const py = yJ(jv);
        ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(W - padR, py); ctx.stroke();
        ctx.fillText(String(jv), 5, py + 3);
      }
      for (let d = 1; d <= 14; d++) {
        ctx.fillText(`D${d}`, xM(d) - 7, H - 6);
      }

      appData.dailyEvolution.forEach((r) => {
        const px = xM(r.day);
        const y0 = yJ(0), yv = yJ(r.utility);
        const active = r.day === activeReplayDay;
        ctx.fillStyle = r.utility >= 0
          ? (active ? pal.emerald : "rgba(16, 185, 129, 0.38)")
          : (active ? pal.rose : "rgba(244, 63, 94, 0.38)");
        ctx.fillRect(px - 8, Math.min(y0, yv), 16, Math.abs(y0 - yv));
      });

      ctx.strokeStyle = pal.amber;
      ctx.lineWidth = 2.3;
      ctx.beginPath();
      appData.dailyEvolution.forEach((r, idx) => {
        const px = xM(r.day), py = yU(r.thetaEst.uncertaintyPct);
        if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }
  }

  document.getElementById("replay-day-slider")?.addEventListener("input", (e) => {
    setReplayDay(Number(e.target.value));
  });

  document.getElementById("btn-step-prev")?.addEventListener("click", () => {
    setReplayDay(activeReplayDay > 1 ? activeReplayDay - 1 : 14);
  });

  document.getElementById("btn-step-next")?.addEventListener("click", () => {
    setReplayDay(activeReplayDay < 14 ? activeReplayDay + 1 : 1);
  });

  document.getElementById("btn-autoplay-14d")?.addEventListener("click", (e) => {
    const btn = e.currentTarget;
    if (replayTimer) {
      clearInterval(replayTimer);
      replayTimer = null;
      btn.textContent = "▶ Auto-Play Days 1 → 14";
      return;
    }
    if (activeReplayDay >= 14) setReplayDay(1);
    btn.textContent = "⏸ Pause Replay";
    replayTimer = setInterval(() => {
      if (activeReplayDay < 14) {
        setReplayDay(activeReplayDay + 1);
      } else {
        clearInterval(replayTimer);
        replayTimer = null;
        btn.textContent = "▶ Auto-Play Days 1 → 14";
      }
    }, 950);
  });

  document.getElementById("canvas-rep-14d-outcomes")?.addEventListener("click", (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = e.clientX - rect.left - 36;
    const plotW = rect.width - 68;
    const dayClicked = Math.round((relX / plotW) * 13) + 1;
    if (dayClicked >= 1 && dayClicked <= 14) setReplayDay(dayClicked);
  });

  document.getElementById("btn-push-to-sandbox")?.addEventListener("click", () => {
    if (!appData) return;
    const rec = appData.dailyEvolution[activeReplayDay - 1];
    if (!rec) return;
    setSandboxControls({
      morn: rec.morningDose,
      maint: rec.maintDose,
      intH: rec.intervalH,
      prot: rec.lunchProtG,
      fat: rec.lunchFatG,
      disp: rec.dispersed,
      water: rec.preMealWaterMl >= 200,
      opi: rec.opicapone,
      roti: rec.rotigotine,
      goco: rec.amantadineEr,
      riva: rec.rivastigmine,
      walk: rec.exercise,
      acb: false,
      pump: false
    });
    const sbTab = document.getElementById("tab-sandbox");
    if (sbTab) selectTab(sbTab, true);
  });

  // =========================================================================
  // 7. TAB 3: LIVE IN-BROWSER 24H MULTI-SYSTEM QSP ENGINE & MPC AUTO-OPTIMIZER
  // =========================================================================
  function getSandboxControls() {
    return {
      morn: Number(document.getElementById("sb-morn")?.value || 95),
      maint: Number(document.getElementById("sb-maint")?.value || 75),
      intH: Number(document.getElementById("sb-int")?.value || 3.1),
      prot: Number(document.getElementById("sb-prot")?.value || 3),
      fat: Number(document.getElementById("sb-fat")?.value || 5),
      disp: Boolean(document.getElementById("sb-disp")?.checked),
      water: Boolean(document.getElementById("sb-water")?.checked),
      opi: Boolean(document.getElementById("sb-opi")?.checked),
      roti: Boolean(document.getElementById("sb-roti")?.checked),
      goco: Boolean(document.getElementById("sb-goco")?.checked),
      riva: Boolean(document.getElementById("sb-riva")?.checked),
      walk: Boolean(document.getElementById("sb-walk")?.checked),
      acb: Boolean(document.getElementById("sb-acb")?.checked),
      pump: Boolean(document.getElementById("sb-pump")?.checked)
    };
  }

  function setSandboxControls(cfg) {
    if (!cfg) return;
    const setVal = (id, v) => { const el = document.getElementById(id); if (el && v !== undefined) el.value = String(v); };
    const setChk = (id, v) => { const el = document.getElementById(id); if (el && v !== undefined) el.checked = Boolean(v); };
    setVal("sb-morn", cfg.morn);
    setVal("sb-maint", cfg.maint);
    setVal("sb-int", cfg.intH);
    setVal("sb-prot", cfg.prot);
    setVal("sb-fat", cfg.fat);
    setChk("sb-disp", cfg.disp);
    setChk("sb-water", cfg.water);
    setChk("sb-opi", cfg.opi);
    setChk("sb-roti", cfg.roti);
    setChk("sb-goco", cfg.goco);
    setChk("sb-riva", cfg.riva);
    setChk("sb-walk", cfg.walk);
    setChk("sb-acb", cfg.acb);
    setChk("sb-pump", cfg.pump);
    updateSandbox();
  }

  function simulate24hQSP(cfg) {
    const dt = 0.02;
    const n = Math.floor(24.0 / dt) + 1;
    const tArr = new Float64Array(n);
    const cpArr = new Float64Array(n);
    const ceArr = new Float64Array(n);
    const updrsArr = new Float64Array(n);
    const dysArr = new Float64Array(n);
    const cogArr = new Float64Array(n);
    const halArr = new Float64Array(n);

    const V1 = 22.67, k12 = 0.42, k21 = 0.54;
    const clFactor = cfg.opi ? 0.65 : 1.0;
    const fBio = cfg.opi ? 1.15 : 1.0;
    const ke = (31.67 * clFactor) / V1;
    const ke0In = 1.85;
    const ke0Out = cfg.roti ? 1.85 * 0.72 : 1.85;
    const kiLnaa = 7.2;

    const ec50Motor = 0.80;
    const ec50Dys = cfg.goco ? 1.76 * 1.35 : 1.76;

    const meals = [
      { t: 8.25, prot: cfg.prot > 18 ? 12 : 4, fat: cfg.fat > 14 ? 10 : 5, carb: 30 },
      { t: 12.25, prot: cfg.prot, fat: cfg.fat, carb: cfg.fat > 14 ? 60 : 35 },
      { t: 19.50, prot: 45, fat: 16, carb: 45 }
    ];

    const doses = [];
    if (!cfg.pump) {
      doses.push({ t: 6.0, dose: cfg.morn, f: 0.84 * fBio, lag: cfg.disp ? 0.11 : 0.25, cr: false });
      let tc = 6.0 + cfg.intH;
      while (tc <= 20.5) {
        let lag = 0.25, deg = 1.0;
        for (const m of meals) {
          const dtm = tc - m.t;
          if (dtm >= -0.35 && dtm <= 2.5 && (m.prot >= 10 || m.fat >= 10)) {
            const pLag = 0.65 * (m.prot / (m.prot + 16));
            const fLag = 0.85 * (m.fat / (m.fat + 14));
            const ex = (pLag + fLag) * Math.exp(-Math.max(0, dtm) / 1.8);
            lag += ex;
            deg *= Math.exp(-0.32 * ex);
          }
        }
        doses.push({ t: tc, dose: cfg.maint, f: 0.84 * fBio * deg, lag, cr: false });
        tc += cfg.intH;
      }
      doses.push({ t: 22.0, dose: 150, f: 0.68 * fBio, lag: 0.45, cr: true });
    }

    let aIr = 0, aCr = 0, aC = 0, aP = 0, aProt = 0, aFat = 0, aCarb = 0;
    let c3omd = cfg.opi ? 2.2 : 5.8;
    let ce = cfg.roti ? 0.32 : 0.12;
    const trigD = new Set(), trigM = new Set();

    let goodOnH = 0, offH = 0, dysH = 0, peakDys = 0, sumCog = 0, maxHal = 0, nWake = 0;

    for (let i = 0; i < n; i++) {
      const t = i * dt;
      tArr[i] = t;

      doses.forEach((d, idx) => {
        if (!trigD.has(idx) && t >= d.t + d.lag) {
          trigD.add(idx);
          if (d.cr) aCr += d.dose * d.f; else aIr += d.dose * d.f;
        }
      });

      meals.forEach((m, idx) => {
        if (!trigM.has(idx) && t >= m.t) {
          trigM.add(idx);
          aProt += m.prot;
          aFat += m.fat;
          aCarb += m.carb * (cfg.water ? 0.55 : 1.0);
        }
      });

      const fGut = 1.0 / (1.0 + 0.50 * (aProt / kiLnaa) + 0.35 * (aFat / 15.0));
      const fBbb = 1.0 / (1.0 + Math.pow(aProt / kiLnaa, 1.35) + c3omd / 18.0);
      const rGut = 2.1 * fGut * aIr + 0.65 * fGut * aCr;
      const rPump = cfg.pump ? (t >= 6.0 && t < 22.0 ? 29.0 : 18.0) : 0.0;

      aIr = Math.max(0, aIr - 2.1 * fGut * aIr * dt);
      aCr = Math.max(0, aCr - 0.65 * fGut * aCr * dt);
      aProt = Math.max(0, aProt - 0.72 * aProt * dt);
      aFat = Math.max(0, aFat - 0.55 * aFat * dt);
      aCarb = Math.max(0, aCarb - 0.85 * aCarb * dt);

      const dC = rGut + rPump - (ke + k12) * aC + k21 * aP;
      const dP = k12 * aC - k21 * aP;
      aC = Math.max(0, aC + dC * dt);
      aP = Math.max(0, aP + dP * dt);

      const cp = aC / V1;
      c3omd = Math.max(0, c3omd + ((cfg.opi ? 0.011 : 0.032) * cp - 0.046 * c3omd) * dt);
      ce = Math.max(0, ce + (ke0In * fBbb * cp - ke0Out * ce) * dt);

      let actCe = 0, bdnf = 0;
      if (cfg.walk) {
        if (t >= 9.25 && t <= 11.45) {
          actCe += 0.12 * Math.exp(-(t - 9.25) / 1.2);
          bdnf += 8.0 * Math.exp(-(t - 9.25) / 1.8);
        }
        if (t >= 15.25 && t <= 17.45) {
          bdnf += 9.0 * Math.exp(-(t - 15.25) / 1.8);
        }
      }

      const ceEff = (cfg.roti ? ce + 0.28 + 0.14 * (ce / (0.8 + ce)) : ce) + actCe;
      cpArr[i] = cp;
      ceArr[i] = ceEff;

      const diurn = (t >= 12 && t <= 21) ? 1.0 + 0.14 * Math.pow(Math.sin(Math.PI * (t - 12) / 9), 2) : 1.0;
      const ecM = ec50Motor * diurn;
      const updrs = Math.max(11.0, 40.5 - 27.5 * (Math.pow(ceEff + 1e-6, 3.65) / (Math.pow(ecM, 3.65) + Math.pow(ceEff + 1e-6, 3.65))));
      updrsArr[i] = updrs;

      const ceDys = cfg.roti ? ce * 1.06 + 0.08 : ce;
      const dys = 3.8 * (Math.pow(ceDys + 1e-6, 5.4) / (Math.pow(ec50Dys, 5.4) + Math.pow(ceDys + 1e-6, 5.4)));
      dysArr[i] = dys;

      const daAsc = Math.pow(ceEff, 3.2) / (Math.pow(0.68, 3.2) + Math.pow(ceEff, 3.2));
      const daDesc = 1.0 - 0.55 * (Math.pow(ceEff, 4.5) / (Math.pow(2.05, 4.5) + Math.pow(ceEff, 4.5)));
      const achBase = 56.0 + (cfg.walk ? 0 : -4.5) + (cfg.riva ? 13.5 : 0) - (cfg.acb ? 22.0 : 0);
      const spl = aFat + 0.4 * aProt + 0.25 * aCarb;
      const fog = 14.0 * (spl / (22.0 + spl));
      const sundown = (t >= 16.5 && t <= 23.5) ? (cfg.riva ? 4.5 : 12.5) * Math.pow(Math.sin(Math.PI * (t - 16.5) / 7), 1.5) : 0;
      const cog = Math.min(98, Math.max(25, achBase + 28.0 * daAsc * daDesc + bdnf - fog - sundown));
      cogArr[i] = cog;

      const pkOver = 2.6 * (Math.pow(ce, 4.8) / (Math.pow(2.05, 4.8) + Math.pow(ce, 4.8)));
      const hal = Math.min(4.0, Math.max(0.05, pkOver + (cfg.acb ? 1.45 : 0) - 0.20 + ((t >= 17.5 && t <= 23) ? (cfg.riva ? 0.15 : 0.55) : 0) + (cfg.riva ? -0.35 : 0)));
      halArr[i] = hal;

      if (t >= 6.0 && t <= 22.0) {
        nWake++;
        sumCog += cog;
        if (hal > maxHal) maxHal = hal;
        if (dys > peakDys) peakDys = dys;
        if (dys >= 1.5) dysH += dt;
        else if (updrs <= 26.0) goodOnH += dt;
        else offH += dt;
      }
    }

    const meanCog = nWake > 0 ? sumCog / nWake : 80;
    const utility = 10.0 * goodOnH - 8.5 * offH - 18.0 * dysH + 0.45 * meanCog - 12.0 * Math.max(0, maxHal - 0.8);

    let rawLd = cfg.pump ? 1150 : doses.reduce((acc, d) => acc + (d.cr ? d.dose * 0.75 : d.dose), 0);
    let ledd = rawLd + (!cfg.pump && cfg.opi ? rawLd * 0.5 : 0) + (cfg.roti ? 220 : 0) + (cfg.goco ? 137 : 0);

    return { tArr, cpArr, ceArr, updrsArr, dysArr, cogArr, halArr, ec50Motor, ec50Dys, goodOnH, offH, dysH, peakDys, meanCog, maxHal, utility, ledd: Math.round(ledd) };
  }

  function updateSandbox() {
    const cfg = getSandboxControls();
    document.getElementById("sb-morn-val").textContent = `${cfg.morn} mg`;
    document.getElementById("sb-maint-val").textContent = `${cfg.maint} mg`;
    document.getElementById("sb-int-val").textContent = `${cfg.intH.toFixed(2)} h`;
    document.getElementById("sb-prot-val").textContent = `${cfg.prot} g`;
    document.getElementById("sb-fat-val").textContent = `${cfg.fat} g`;

    syncSliderFill(document.getElementById("sb-morn"), `${cfg.morn} mg`);
    syncSliderFill(document.getElementById("sb-maint"), `${cfg.maint} mg`);
    syncSliderFill(document.getElementById("sb-int"), `${cfg.intH.toFixed(2)} hours`);
    syncSliderFill(document.getElementById("sb-prot"), `${cfg.prot} grams protein`);
    syncSliderFill(document.getElementById("sb-fat"), `${cfg.fat} grams fat`);

    const sim = simulate24hQSP(cfg);
    document.getElementById("sb-kpi-on").textContent = `${sim.goodOnH.toFixed(1)} h`;
    document.getElementById("sb-kpi-on-pct").textContent = `${((sim.goodOnH / 16) * 100).toFixed(1)}% of 16h waking`;
    document.getElementById("sb-kpi-off").textContent = `${sim.offH.toFixed(1)} h`;
    document.getElementById("sb-kpi-dys").textContent = `${sim.dysH.toFixed(1)} h`;
    document.getElementById("sb-kpi-pkdys").textContent = `Peak: ${sim.peakDys.toFixed(2)} / 4.0`;
    document.getElementById("sb-kpi-cog").textContent = `${Math.round(sim.meanCog)} / 100`;
    document.getElementById("sb-kpi-hal").textContent = `Halluc Risk: ${sim.maxHal.toFixed(2)} / 4`;
    document.getElementById("sb-kpi-util").textContent = `${sim.utility >= 0 ? "+" : ""}${sim.utility.toFixed(1)}`;
    document.getElementById("sb-kpi-ledd").textContent = `LEDD: ${sim.ledd.toLocaleString()} mg`;

    const adv = document.getElementById("sb-advisory-text");
    if (cfg.acb) {
      adv.textContent = `🔴 ANTICHOLINERGIC HAZARD: M1 blockade drops cortical Brain Clarity to ${Math.round(sim.meanCog)}/100 and spikes evening confusion/hallucination risk to ${sim.maxHal.toFixed(2)}/4. Discontinue ACB drugs immediately.`;
    } else if (!cfg.pump && (cfg.prot >= 18 || cfg.fat >= 15)) {
      adv.textContent = `🟡 MEAL LAT1 & PYLORIC BLOCKADE: ${cfg.prot}g protein + ${cfg.fat}g fat at 12:15 delays gastric emptying and blocks BBB LAT1 transport. Shift heavy protein to 19:30 dinner or click '⚡ Run Live MPC Auto-Optimizer'.`;
    } else if (sim.dysH > 0.2) {
      adv.textContent = `🔴 PEAK-DOSE DYSKINESIA (${sim.dysH.toFixed(1)}h): Oral boluses (${cfg.morn}/${cfg.maint}mg) breach Patient 1's LID ceiling (${sim.ec50Dys.toFixed(2)} ug/mL). Micro-fractionate doses + enable Amantadine ER.`;
    } else {
      adv.textContent = `🟢 THERAPEUTIC CORRIDOR LOCKED: ${sim.goodOnH.toFixed(1)}h Good Motor ON, 0.0h troublesome dyskinesia, and ${Math.round(sim.meanCog)}/100 executive Brain Clarity.`;
    }

    drawSandboxPlots(sim);
    saveSandboxState(cfg);
  }

  function drawSandboxPlots(sim) {
    // Panel 1: PK & Biophase
    const c1 = setupCanvas(document.getElementById("canvas-sb-pk"));
    if (c1) {
      const { ctx, W, H, dark } = c1;
      const pal = palette(dark);
      const padL = 38, padR = 16, padT = 12, padB = 22;
      const pW = W - padL - padR, pH = H - padT - padB;
      ctx.clearRect(0, 0, W, H);
      const xM = (t) => padL + (t / 24.0) * pW;
      const yM = (v) => padT + pH - (Math.min(3.2, Math.max(0, v)) / 3.2) * pH;

      ctx.fillStyle = dark ? "rgba(16, 185, 129, 0.13)" : "rgba(16, 185, 129, 0.11)";
      ctx.fillRect(padL, yM(sim.ec50Dys), pW, yM(sim.ec50Motor) - yM(sim.ec50Dys));

      ctx.strokeStyle = pal.grid;
      ctx.fillStyle = pal.text;
      ctx.font = "10px sans-serif";
      for (const yv of [0.8, 1.6, 2.4]) {
        const py = yM(yv);
        ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(W - padR, py); ctx.stroke();
        ctx.fillText(yv.toFixed(1), 8, py + 3);
      }
      for (let h = 0; h <= 24; h += 3) ctx.fillText(`${String(h).padStart(2, "0")}:00`, xM(h) - 12, H - 5);

      const strokeArr = (arr, col, lw) => {
        ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath();
        for (let i = 0; i < sim.tArr.length; i += 3) {
          const px = xM(sim.tArr[i]), py = yM(arr[i]);
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.stroke();
      };
      strokeArr(sim.cpArr, pal.blue, 1.9);
      strokeArr(sim.ceArr, pal.amber, 2.5);
    }

    // Panel 2: Motor UPDRS & Dyskinesia
    const c2 = setupCanvas(document.getElementById("canvas-sb-pd"));
    if (c2) {
      const { ctx, W, H, dark } = c2;
      const pal = palette(dark);
      const padL = 38, padR = 28, padT = 12, padB = 22;
      const pW = W - padL - padR, pH = H - padT - padB;
      ctx.clearRect(0, 0, W, H);
      const xM = (t) => padL + (t / 24.0) * pW;
      const yU = (u) => padT + pH - ((Math.min(48, Math.max(10, u)) - 10) / 38.0) * pH;
      const yD = (d) => padT + pH - (Math.min(4.0, Math.max(0, d)) / 4.0) * pH;

      ctx.strokeStyle = pal.grid;
      ctx.fillStyle = pal.text;
      ctx.font = "10px sans-serif";
      for (const uv of [15, 26, 38]) {
        const py = yU(uv);
        ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(W - padR, py); ctx.stroke();
        ctx.fillText(String(uv), 8, py + 3);
      }
      for (let h = 0; h <= 24; h += 3) ctx.fillText(`${String(h).padStart(2, "0")}:00`, xM(h) - 12, H - 5);

      ctx.strokeStyle = pal.indigo; ctx.lineWidth = 2.4; ctx.beginPath();
      for (let i = 0; i < sim.tArr.length; i += 3) {
        const px = xM(sim.tArr[i]), py = yU(sim.updrsArr[i]);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();

      ctx.strokeStyle = pal.rose; ctx.lineWidth = 2.0; ctx.beginPath();
      for (let i = 0; i < sim.tArr.length; i += 3) {
        const px = xM(sim.tArr[i]), py = yD(sim.dysArr[i]);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // Panel 3: Brain Clarity & Hallucination Risk
    const c3 = setupCanvas(document.getElementById("canvas-sb-cog"));
    if (c3) {
      const { ctx, W, H, dark } = c3;
      const pal = palette(dark);
      const padL = 38, padR = 28, padT = 12, padB = 22;
      const pW = W - padL - padR, pH = H - padT - padB;
      ctx.clearRect(0, 0, W, H);
      const xM = (t) => padL + (t / 24.0) * pW;
      const yC = (c) => padT + pH - ((Math.min(100, Math.max(20, c)) - 20) / 80.0) * pH;
      const yH = (h) => padT + pH - (Math.min(4.0, Math.max(0, h)) / 4.0) * pH;

      ctx.strokeStyle = pal.grid;
      ctx.fillStyle = pal.text;
      ctx.font = "10px sans-serif";
      for (const cv of [40, 65, 85]) {
        const py = yC(cv);
        ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(W - padR, py); ctx.stroke();
        ctx.fillText(String(cv), 8, py + 3);
      }
      for (let h = 0; h <= 24; h += 3) ctx.fillText(`${String(h).padStart(2, "0")}:00`, xM(h) - 12, H - 5);

      ctx.strokeStyle = pal.emerald; ctx.lineWidth = 2.4; ctx.beginPath();
      for (let i = 0; i < sim.tArr.length; i += 3) {
        const px = xM(sim.tArr[i]), py = yC(sim.cogArr[i]);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();

      ctx.save();
      ctx.strokeStyle = pal.purple; ctx.lineWidth = 2.0; ctx.setLineDash([4, 3]); ctx.beginPath();
      for (let i = 0; i < sim.tArr.length; i += 3) {
        const px = xM(sim.tArr[i]), py = yH(sim.halArr[i]);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  ["sb-morn", "sb-maint", "sb-int", "sb-prot", "sb-fat", "sb-disp", "sb-water", "sb-opi", "sb-roti", "sb-goco", "sb-riva", "sb-walk", "sb-acb", "sb-pump"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const handler = () => {
      if ((id === "sb-morn" || id === "sb-maint" || id === "sb-int") && document.getElementById("sb-pump")?.checked) {
        document.getElementById("sb-pump").checked = false;
      }
      updateSandbox();
    };
    el.addEventListener("input", handler);
    el.addEventListener("change", handler);
  });

  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = btn.dataset.preset;
      if (p === "unoptimized") {
        setSandboxControls({ morn: 245, maint: 185, intH: 4.0, prot: 34, fat: 22, disp: false, water: false, opi: false, roti: false, goco: false, riva: false, walk: false, acb: false, pump: false });
      } else if (p === "meal_prd") {
        setSandboxControls({ morn: 190, maint: 145, intH: 3.5, prot: 4, fat: 5, disp: true, water: true, opi: false, roti: false, goco: false, riva: false, walk: true, acb: false, pump: false });
      } else if (p === "acb_hazard") {
        setSandboxControls({ morn: 210, maint: 165, intH: 3.25, prot: 22, fat: 18, disp: false, water: false, opi: true, roti: true, goco: true, riva: false, walk: false, acb: true, pump: false });
      } else if (p === "optimal_oral") {
        setSandboxControls({ morn: 95, maint: 75, intH: 3.05, prot: 3, fat: 5, disp: true, water: true, opi: true, roti: true, goco: true, riva: true, walk: true, acb: false, pump: false });
      } else if (p === "subq_pump") {
        setSandboxControls({ morn: 95, maint: 75, intH: 3.25, prot: 20, fat: 14, disp: true, water: true, opi: true, roti: true, goco: true, riva: true, walk: true, acb: false, pump: true });
      }
    });
  });

  // Live In-Browser Trust-Region MPC Auto-Optimizer Animation
  document.getElementById("btn-run-live-mpc")?.addEventListener("click", () => {
    if (mpcAnimTimer) clearInterval(mpcAnimTimer);
    let step = 0;
    mpcAnimTimer = setInterval(() => {
      step++;
      const c = getSandboxControls();
      c.acb = false;
      c.pump = false;
      c.disp = true;
      c.water = true;
      c.prot = Math.max(3, c.prot - 8);
      c.fat = Math.max(5, c.fat - 5);
      if (step >= 2) c.goco = true;
      if (step >= 3) c.opi = true;
      if (step >= 4) c.roti = true;
      if (step >= 5) { c.riva = true; c.walk = true; }

      // Trust-region coordinate ascent over (morn, maint, intH)
      let bestCfg = { ...c };
      let bestU = simulate24hQSP(bestCfg).utility;
      for (const dm of [-25, -15, -5, 0, 5, 15]) {
        for (const dmt of [-20, -10, -5, 0, 5, 10]) {
          for (const di of [-0.20, -0.10, 0, 0.10]) {
            const cand = {
              ...c,
              morn: Math.min(250, Math.max(60, Math.round((c.morn + dm) / 5) * 5)),
              maint: Math.min(200, Math.max(55, Math.round((c.maint + dmt) / 5) * 5)),
              intH: Number(Math.min(4.5, Math.max(2.6, c.intH + di)).toFixed(2))
            };
            const u = simulate24hQSP(cand).utility;
            if (u > bestU + 0.05) {
              bestU = u;
              bestCfg = cand;
            }
          }
        }
      }
      setSandboxControls(bestCfg);
      if (step >= 7) {
        clearInterval(mpcAnimTimer);
        mpcAnimTimer = null;
      }
    }, 320);
  });

  // =========================================================================
  // 8. TAB 4: EOPD GENETICS & VCF PARSER
  // =========================================================================
  function renderGeneticsSection() {
    if (!appData) return;
    const tbody = document.getElementById("gene-table-body");
    if (tbody) {
      tbody.innerHTML = appData.genotypeStratification.map((g, idx) => `
        <tr data-gidx="${idx}" style="cursor:pointer;${idx === activeGenotypeIdx ? "background:color-mix(in srgb, var(--accent) 12%, transparent);" : ""}">
          <td><strong>${g.label}</strong></td>
          <td class="mono">${g.comt}</td>
          <td class="mono" style="color:var(--emerald);font-weight:700;">${g.goodOnH.toFixed(1)} h</td>
          <td class="mono">${g.meanCog.toFixed(1)} / 100</td>
          <td><span class="pill">${g.dbsScore} / 100</span></td>
          <td><span class="pill">${g.pumpScore} / 100</span></td>
          <td>${g.dbsScore >= 90 ? "Bilateral STN/GPi-DBS or SubQ Pump" : "Prefer 24h SubQ Pump + Riva/Ambroxol"}</td>
        </tr>
      `).join("");

      tbody.querySelectorAll("tr").forEach((row) => {
        row.addEventListener("click", () => {
          activeGenotypeIdx = Number(row.dataset.gidx);
          renderGeneticsSection();
        });
      });
    }

    const sel = appData.genotypeStratification[activeGenotypeIdx];
    if (sel) {
      document.getElementById("gene-card-title").textContent = sel.label;
      document.getElementById("gene-card-dbs").textContent = `DBS Assessment (${sel.dbsScore}/100): ${sel.dbsRationale}`;
      document.getElementById("gene-card-neuro").textContent = `Neuroprotection & Pump (${sel.pumpScore}/100): ${sel.neuroPriority}`;
      document.getElementById("gene-card-mods").textContent =
        `QSP Modifiers: CL×${sel.modifiers.cl_mult} | ke0×${sel.modifiers.ke0_mult} | EC50_dys×${sel.modifiers.ec50_dys_mult} | ACh_NBM ${sel.modifiers.ach_mod_pts >= 0 ? "+" : ""}${sel.modifiers.ach_mod_pts} pts | Ki_LNAA=${sel.modifiers.ki_lnaa_g}g`;
    }

    drawGeneticsChart();
  }

  function drawGeneticsChart() {
    if (!appData) return;
    const c = setupCanvas(document.getElementById("canvas-gene-bars"));
    if (!c) return;
    const { ctx, W, H, dark } = c;
    const pal = palette(dark);
    const padL = 36, padR = 16, padT = 16, padB = 38;
    const pW = W - padL - padR, pH = H - padT - padB;
    ctx.clearRect(0, 0, W, H);

    const list = appData.genotypeStratification;
    const yM = (v) => padT + pH - (Math.min(105, Math.max(0, v)) / 105.0) * pH;

    ctx.strokeStyle = pal.grid;
    ctx.fillStyle = pal.text;
    ctx.font = "10px sans-serif";
    for (const v of [25, 50, 75, 100]) {
      const py = yM(v);
      ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(W - padR, py); ctx.stroke();
      ctx.fillText(String(v), 8, py + 3);
    }

    const slotW = pW / list.length;
    const bw = Math.min(20, slotW * 0.24);
    const shortNames = ["PRKN/PINK1", "LRRK2 Asian", "GBA1 Carrier", "APOE e4", "EOPD Base"];

    list.forEach((g, idx) => {
      const cx = padL + slotW * (idx + 0.5);
      if (idx === activeGenotypeIdx) {
        ctx.fillStyle = dark ? "rgba(96, 165, 250, 0.12)" : "rgba(29, 78, 216, 0.08)";
        ctx.fillRect(padL + slotW * idx + 3, padT, slotW - 6, pH);
      }

      const drawBar = (x, val, col) => {
        const py = yM(val);
        ctx.fillStyle = col;
        ctx.fillRect(x, py, bw, padT + pH - py);
      };
      drawBar(cx - bw * 1.6, g.dbsScore, pal.blue);
      drawBar(cx - bw * 0.5, g.pumpScore, pal.emerald);
      drawBar(cx + bw * 0.6, g.meanCog, pal.purple);

      ctx.fillStyle = pal.text;
      ctx.fillText(shortNames[idx] || g.code, cx - 28, H - 14);
    });
  }

  document.getElementById("btn-load-sample-vcf")?.addEventListener("click", () => {
    activeGenotypeIdx = 1;
    document.getElementById("vcf-parse-status").textContent =
      "✓ Parsed Sample VCF (Patient_1_Born_1964): LRRK2 rs34778348 (G2385R) + COMT rs4680 (0/1) + BDNF rs6265 + SLC7A5 rs1060253";
    renderGeneticsSection();
  });

  document.getElementById("demo-vcf-input")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const raw = String(ev.target?.result || "").toLowerCase();
      if (raw.includes("prkn") || raw.includes("park2") || raw.includes("pink1")) activeGenotypeIdx = 0;
      else if (raw.includes("gba") || raw.includes("rs421016") || raw.includes("rs76763715")) activeGenotypeIdx = 2;
      else if (raw.includes("lrrk2") || raw.includes("rs34778348")) activeGenotypeIdx = 1;
      else if (raw.includes("apoe") || raw.includes("rs429358")) activeGenotypeIdx = 3;
      else activeGenotypeIdx = 4;
      document.getElementById("vcf-parse-status").textContent = `✓ Locally Parsed ${file.name} -> Activated Genotype Row #${activeGenotypeIdx + 1}`;
      renderGeneticsSection();
    };
    reader.readAsText(file);
  });

  // =========================================================================
  // 9. TAB 5: PUBMED KNOWLEDGEBASE SEARCH & FILTER
  // =========================================================================
  function renderKnowledgebase() {
    if (!appData) return;
    const q = (document.getElementById("kb-search")?.value || "").trim().toLowerCase();
    const pillar = document.getElementById("kb-pillar")?.value || "ALL";
    const tbody = document.getElementById("kb-table-body");
    if (!tbody) return;

    const filtered = appData.pubmedCatalog.filter((item) => {
      if (pillar !== "ALL" && item.pillar !== pillar) return false;
      if (!q) return true;
      return (
        item.pmid.includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.authors.toLowerCase().includes(q) ||
        item.role.toLowerCase().includes(q) ||
        item.pillar.toLowerCase().includes(q)
      );
    });

    tbody.innerHTML = filtered.map((item) => `
      <tr>
        <td class="mono">
          <a href="https://pubmed.ncbi.nlm.nih.gov/${item.pmid}/" target="_blank" rel="noopener" style="color:var(--accent);font-weight:700;">PMID ${item.pmid}</a>
          <div style="font-size:0.72rem;color:var(--muted);">${item.year}</div>
        </td>
        <td><span class="pill">${item.pillar}</span></td>
        <td>
          <strong>${item.title}</strong>
          <div style="font-size:0.74rem;color:var(--muted);">${item.authors} · <em>${item.journal}</em></div>
        </td>
        <td>${item.role}</td>
      </tr>
    `).join("");
  }

  document.getElementById("kb-search")?.addEventListener("input", renderKnowledgebase);
  document.getElementById("kb-pillar")?.addEventListener("change", renderKnowledgebase);

  // =========================================================================
  // 10. PERSISTENCE, CHECKPOINTS, JSON EXPORT/IMPORT & SHAREABLE URL
  // =========================================================================
  function saveSandboxState(cfg) {
    try {
      localStorage.setItem(STORAGE_SANDBOX, JSON.stringify(cfg));
      localStorage.setItem(STORAGE_CHECKPOINTS, JSON.stringify(savedCheckpoints));
      persistToIDB({ sandbox: cfg, checkpoints: savedCheckpoints, updatedAt: new Date().toISOString() });
      const lbl = document.getElementById("header-save-label");
      if (lbl) lbl.textContent = "Auto-Saved";
    } catch {}
  }

  function loadPersistedSandbox() {
    try {
      const hash = window.location.hash || "";
      if (hash.startsWith("#state=")) {
        const decoded = JSON.parse(decodeURIComponent(escape(atob(hash.slice(7)))));
        if (decoded.sandbox) setSandboxControls(decoded.sandbox);
      } else {
        const raw = localStorage.getItem(STORAGE_SANDBOX);
        if (raw) setSandboxControls(JSON.parse(raw));
      }
      const rawSnaps = localStorage.getItem(STORAGE_CHECKPOINTS);
      if (rawSnaps) savedCheckpoints = JSON.parse(rawSnaps);
    } catch {}
  }

  // Checkpoints can come from an imported file: escape them before they reach innerHTML.
  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
    ));
  }

  function renderSavedCheckpoints() {
    const box = document.getElementById("saved-checkpoints-list");
    if (!box) return;
    if (!savedCheckpoints.length) {
      box.innerHTML = `<div style="color:var(--muted);text-align:center;padding:0.6rem;">No checkpoints saved yet. Click "📌 Save Current Regimen Checkpoint" above.</div>`;
      return;
    }
    box.innerHTML = savedCheckpoints.map((cp, idx) => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:0.4rem 0.25rem;border-bottom:1px solid var(--border);">
        <div>
          <strong>${escapeHtml(cp.title)}</strong>
          <div class="mono" style="font-size:0.7rem;color:var(--muted);">${escapeHtml(cp.time)}</div>
        </div>
        <div style="display:flex;gap:0.35rem;">
          <button type="button" class="btn" data-restore-idx="${idx}" style="padding:0.25rem 0.55rem;font-size:0.72rem;">Restore</button>
          <button type="button" class="btn" data-del-idx="${idx}" style="padding:0.25rem 0.5rem;font-size:0.72rem;color:var(--rose);">&times;</button>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-restore-idx]").forEach((b) => {
      b.addEventListener("click", () => {
        const snap = savedCheckpoints[Number(b.dataset.restoreIdx)];
        if (snap?.cfg) {
          setSandboxControls(snap.cfg);
          document.getElementById("save-hub-feedback").textContent = `✓ Restored checkpoint: ${snap.title}`;
        }
      });
    });
    box.querySelectorAll("[data-del-idx]").forEach((b) => {
      b.addEventListener("click", () => {
        savedCheckpoints.splice(Number(b.dataset.delIdx), 1);
        saveSandboxState(getSandboxControls());
        renderSavedCheckpoints();
      });
    });
  }

  document.getElementById("btn-save-checkpoint")?.addEventListener("click", () => {
    const cfg = getSandboxControls();
    const sim = simulate24hQSP(cfg);
    const title = `${cfg.morn}/${cfg.maint}mg Q${cfg.intH.toFixed(2)}h → ${sim.goodOnH.toFixed(1)}h ON`;
    savedCheckpoints.unshift({ title, time: new Date().toLocaleString(), cfg });
    saveSandboxState(cfg);
    renderSavedCheckpoints();
    document.getElementById("save-hub-feedback").textContent = `✓ Saved checkpoint "${title}" to browser storage.`;
  });

  document.getElementById("btn-export-json")?.addEventListener("click", () => {
    const blob = new Blob([JSON.stringify({ patient: "Patient 1", sandbox: getSandboxControls(), checkpoints: savedCheckpoints }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "patient_1_parkinson_pkpd_state.json";
    a.click();
  });

  document.getElementById("input-import-json")?.addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const parsed = JSON.parse(String(ev.target?.result || "{}"));
        if (parsed.checkpoints) savedCheckpoints = parsed.checkpoints;
        if (parsed.sandbox) setSandboxControls(parsed.sandbox);
        renderSavedCheckpoints();
        document.getElementById("save-hub-feedback").textContent = `✓ Restored ${f.name}`;
      } catch {}
    };
    reader.readAsText(f);
  });

  document.getElementById("btn-copy-share-url")?.addEventListener("click", () => {
    const encoded = btoa(unescape(encodeURIComponent(JSON.stringify({ sandbox: getSandboxControls() }))));
    const url = new URL(window.location.href);
    url.hash = `state=${encoded}`;
    navigator.clipboard?.writeText(url.toString());
    document.getElementById("save-hub-feedback").textContent = "✓ Copied shareable URL link to clipboard!";
  });

  document.getElementById("btn-erase-all")?.addEventListener("click", async () => {
    try {
      localStorage.removeItem(STORAGE_SANDBOX);
      localStorage.removeItem(STORAGE_CHECKPOINTS);
      const db = await openIDB();
      if (db) db.transaction(IDB_STORE, "readwrite").objectStore(IDB_STORE).clear();
    } catch {}
    savedCheckpoints = [];
    renderSavedCheckpoints();
    document.getElementById("save-hub-feedback").textContent = "✓ Cleared all locally saved checkpoints and overrides.";
  });

  function redrawAllVisibleCanvases() {
    if (!appData) return;
    drawReplayCanvases();
    updateSandbox();
    drawGeneticsChart();
  }

  window.addEventListener("resize", () => {
    requestAnimationFrame(redrawAllVisibleCanvases);
  });

  // =========================================================================
  // 11. INITIALIZE DEMO FROM DATA.JSON
  // =========================================================================
  fetch("data.json")
    .then((r) => r.json())
    .then((json) => {
      appData = json;
      renderStages();
      setReplayDay(14);
      loadPersistedSandbox();
      updateSandbox();
      renderGeneticsSection();
      renderKnowledgebase();
    })
    .catch((err) => {
      console.error("Failed to load data.json:", err);
    });
})();
