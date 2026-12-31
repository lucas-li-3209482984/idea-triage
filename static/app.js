(() => {
  "use strict";

  const STATUS_LABELS = {
    inbox: "Inbox",
    next_up: "Next Up",
    in_progress: "In Progress",
    parked: "Parked",
    done: "Done",
  };

  const ITEM_TYPES = [
    "Build Project",
    "Hardware + Code",
    "Browser Extension",
    "AI Workflow",
    "Research & Strategy",
    "Quick Life Action",
  ];

  const CAT_COLORS = {
    "AI & Prompt Systems": "#5b8cff",
    "Hardware & Embedded": "#f59e0b",
    "Browser & Desktop Tools": "#3ecf8e",
    "Software & Game Tools": "#a78bfa",
    "Health & Ergonomics": "#2dd4bf",
    "Learning & Knowledge Guides": "#38bdf8",
    "Career & Life Strategy": "#f472b6",
    "Creative & 3D CAD": "#fb7185",
    "Social & Community": "#34d399",
    "Everyday Maintenance & Media": "#94a3b8",
  };

  const DUP_STOPWORDS = new Set([
    "the", "and", "for", "with", "that", "this", "from", "your", "make", "build",
    "idea", "using", "into", "have", "will", "should", "can", "some", "like",
    "about", "more", "than", "when", "where", "what", "which", "their", "there",
    "system", "tool", "app", "project", "just", "also", "then", "mode",
  ]);

  const WB_MODE_LABELS = {
    compare: "Compare",
    evaluate: "Critique",
    synthesize_roadmap: "Synthesized Roadmap",
    custom: "Custom Q&A",
  };

  const state = {
    view: "explore", // explore | dump | workbench | skills | settings
    mode: "categories", // categories | cards | matrix | table
    ideas: [],
    categories: [],
    canonicalSkills: [],
    skills: [],
    relatedIdeas: {},
    settings: { preferred_provider: "openai", theme: "dark", onboarding_dismissed: false, api: {} },
    audit: [],
    workbenchRuns: [],
    wbSelectedIds: new Set(),
    wbMode: "compare", // compare | evaluate | synthesize_roadmap | custom
    wbPrompt: "",
    wbExtraNotes: "",
    wbProvider: "auto",
    wbFilter: "",
    wbRunning: false,
    wbActiveRun: null,
    ideaNotesCache: {},
    sampleDump: "",
    filterCat: "all",
    filterStatus: "all",
    filterSkill: "",
    search: "",
    sortBy: "roi",
    staged: null, // { raw_text, provider_used, model_used, latency_ms, notice, errors: [], ideas: [] }
    streaming: false,
    streamProgress: null, // { done, total, label, ideasCount, provider, errors: [] }
    activeIdeaId: null,
    lastRenderedIdeaId: null,
    showRawInModal: false,
    showScoreEdit: false,
    showBlueprintEdit: false,
    bpEditDraft: null,
    lastFocusEl: null,
    createLastFocusEl: null,
    cmdLastFocusEl: null,
    dumpDraft: "",
    createDraftSkills: new Set(),
    batchBanner: null,
    importBanner: null,
    editingNoteId: null,
    openaiStatusBanner: null,
    geminiStatusBanner: null,
  };

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(url) {
    const u = String(url ?? "").trim();
    return /^https?:\/\//i.test(u) ? u : "";
  }

  function fmtInline(str) {
    return esc(str)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>");
  }

  function excerptPlain(str, maxLen = 125) {
    const plain = String(str ?? "")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/[`*]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (plain.length <= maxLen) return plain;
    const cut = plain.slice(0, Math.max(1, maxLen - 1));
    const lastSpace = cut.lastIndexOf(" ");
    const safe = lastSpace > maxLen * 0.55 ? cut.slice(0, lastSpace) : cut;
    return safe.replace(/[,;:\-–—]+$/, "").trim() + "…";
  }

  function isQuickWin(idea) {
    const valueY = Number(idea.usefulness_score || 0) * 0.55 + Number(idea.industry_relevancy_score || 0) * 0.45;
    return Number(idea.difficulty_score || 10) <= 5 && valueY >= 5.5;
  }

  function toast(msg, opts = {}) {
    const el = document.getElementById("toast");
    if (!el) return;
    const { actionLabel = "", onAction = null, duration = 3200 } = opts || {};
    el.innerHTML = "";
    const msgSpan = document.createElement("span");
    msgSpan.className = "toast-msg";
    msgSpan.textContent = String(msg ?? "");
    el.appendChild(msgSpan);
    if (actionLabel && typeof onAction === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toast-action-btn";
      btn.textContent = actionLabel;
      btn.onclick = async () => {
        clearTimeout(toast._t);
        el.classList.add("hidden");
        await onAction();
      };
      el.appendChild(btn);
    }
    el.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add("hidden"), duration);
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function scoreColor(val, invert = false) {
    const v = Number(val || 5);
    if (invert) {
      if (v <= 3) return "var(--green)";
      if (v <= 6) return "var(--amber)";
      return "var(--red)";
    }
    if (v >= 8) return "var(--green)";
    if (v >= 5) return "var(--accent)";
    return "var(--muted)";
  }

  function sourceBadge(src) {
    if (src === "openai") return `<span class="badge green">GPT Analyzed</span>`;
    if (src === "gemini") return `<span class="badge blue">Gemini Analyzed</span>`;
    if (src === "curated_seed") return `<span class="badge purple">Curated Roadmap</span>`;
    if (src === "manual") return `<span class="badge blue">Manual Entry</span>`;
    return `<span class="badge amber">Offline Estimate</span>`;
  }

  function catBadgeHtml(category) {
    const col = CAT_COLORS[category] || "var(--color-primary)";
    return `<span class="badge" title="${esc(category)}"><span class="dot" style="background:${col};"></span>${esc(category)}</span>`;
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme === "light" ? "light" : "dark");
    state.settings.theme = theme;
  }

  function updateSidebarChrome() {
    document.getElementById("ideasCountPill").textContent = state.ideas.length;
    const wbPill = document.getElementById("wbRunsPill");
    if (wbPill) wbPill.textContent = state.workbenchRuns.length;
    const pill = document.getElementById("sidebarEngineStatus");
    const a = state.settings.api || {};
    if (a.openai_configured && state.settings.preferred_provider === "openai") {
      pill.textContent = `● GPT Ready (${a.openai_model})`;
      pill.classList.add("live");
    } else if (a.gemini_configured && state.settings.preferred_provider === "gemini") {
      pill.textContent = `● Gemini Ready (${a.gemini_model})`;
      pill.classList.add("live");
    } else if (a.openai_configured) {
      pill.textContent = `● GPT Ready (${a.openai_model})`;
      pill.classList.add("live");
    } else if (a.gemini_configured) {
      pill.textContent = `● Gemini Ready (${a.gemini_model})`;
      pill.classList.add("live");
    } else {
      pill.textContent = "○ Offline Smart Mode (Add API key in Settings)";
      pill.classList.remove("live");
    }
  }

  async function loadBootstrap() {
    const data = await api("/api/bootstrap");
    state.ideas = data.ideas || [];
    state.categories = data.categories || [];
    state.canonicalSkills = data.canonical_skills || [];
    state.skills = data.skills || [];
    state.relatedIdeas = data.related_ideas || {};
    state.settings = data.settings || state.settings;
    state.audit = data.audit || [];
    state.workbenchRuns = data.workbench_runs || [];
    if (!state.wbActiveRun && state.workbenchRuns.length) {
      state.wbActiveRun = state.workbenchRuns[0];
    }
    state.sampleDump = data.sample_dump || "";
    if (state.settings.onboarding_dismissed) {
      localStorage.setItem("iat_hide_guide", "1");
    } else {
      localStorage.removeItem("iat_hide_guide");
    }
    applyTheme(state.settings.theme || "dark");
    updateSidebarChrome();
  }

  function getRelatedIdeas(idea) {
    const coreA = new Map();
    for (const sk of idea.skills || []) {
      const name = String(sk.name || "").trim();
      if (name && (sk.level || "core") === "core") {
        coreA.set(name.toLowerCase(), name);
      }
    }
    if (!coreA.size) return [];
    const matches = [];
    for (const other of state.ideas) {
      if (other.id === idea.id) continue;
      const shared = [];
      for (const sk of other.skills || []) {
        const name = String(sk.name || "").trim();
        if (name && (sk.level || "core") === "core" && coreA.has(name.toLowerCase())) {
          shared.push(coreA.get(name.toLowerCase()));
        }
      }
      if (shared.length) {
        matches.push({
          id: other.id,
          title: other.title,
          category: other.category,
          difficulty_score: other.difficulty_score,
          roi_score: other.roi_score || 0,
          shared_skills: [...new Set(shared)].sort(),
        });
      }
    }
    matches.sort((a, b) => (b.shared_skills.length - a.shared_skills.length) || (b.roi_score - a.roi_score) || (a.id - b.id));
    return matches.slice(0, 6);
  }

  function getFilteredIdeas() {
    let list = [...state.ideas];
    if (state.filterCat !== "all") list = list.filter((i) => i.category === state.filterCat);
    if (state.filterStatus !== "all") list = list.filter((i) => i.status === state.filterStatus);
    if (state.filterSkill) {
      const sk = state.filterSkill.toLowerCase();
      list = list.filter((i) => (i.skills || []).some((s) => s.name.toLowerCase().includes(sk)));
    }
    if (state.search.trim()) {
      const q = state.search.trim().toLowerCase();
      list = list.filter((i) => {
        const rm = i.roadmap || {};
        const hay = [
          i.title,
          i.original_text,
          i.summary,
          i.category,
          ...(i.skills || []).map((s) => `${s.name} ${s.detail || ""}`),
          ...(rm.similar_projects || []).map((p) => p.name),
          ...(rm.learning_resources || []).map((r) => `${r.title} ${r.provider}`),
        ].join(" ").toLowerCase();
        return hay.includes(q);
      });
    }

    list.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (state.sortBy === "roi") return b.roi_score - a.roi_score;
      if (state.sortBy === "usefulness") return b.usefulness_score - a.usefulness_score;
      if (state.sortBy === "industry") return b.industry_relevancy_score - a.industry_relevancy_score;
      if (state.sortBy === "easiest") return a.difficulty_score - b.difficulty_score;
      if (state.sortBy === "hardest") return b.difficulty_score - a.difficulty_score;
      return a.id - b.id;
    });
    return list;
  }

  function switchView(view) {
    state.view = view;
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    document.querySelectorAll(".view").forEach((s) => s.classList.toggle("active", s.id === `view-${view}`));
    closeMobileSidebar();
    renderView();
  }

  function closeMobileSidebar() {
    const sb = document.getElementById("sidebar");
    const scrim = document.getElementById("sidebarScrim");
    const btn = document.getElementById("mobileNavBtn");
    if (sb) sb.classList.remove("open");
    if (scrim) scrim.classList.add("hidden");
    if (btn) btn.setAttribute("aria-expanded", "false");
  }

  function renderView() {
    const t = document.getElementById("pageTitle");
    const sub = document.getElementById("pageSub");
    const act = document.getElementById("topActions");
    act.innerHTML = "";

    if (state.view === "explore") {
      t.textContent = "Idea Explorer & Roadmaps";
      sub.textContent = "Sorted, scored, and mapped with similar open-source projects, courses & step-by-step plans.";
      act.innerHTML = `
        <button class="ghost-btn" id="topWeeklyReviewBtn">Weekly Review (2 min)</button>
        <button class="ghost-btn" id="topNewIdeaBtn">+ New Idea</button>
        <button class="primary-btn green" id="topNewDump">+ Dump New Ideas</button>
      `;
      document.getElementById("topWeeklyReviewBtn").onclick = () => openWeeklyReviewModal();
      document.getElementById("topNewIdeaBtn").onclick = () => openCreateIdeaModal();
      document.getElementById("topNewDump").onclick = () => switchView("dump");
      renderExplore();
    } else if (state.view === "dump") {
      t.textContent = "Brain Dump Inbox";
      sub.textContent = "Paste messy thoughts, typos, half-sentences, or 20 ideas at once — we'll clean, score & map them.";
      renderDump();
    } else if (state.view === "workbench") {
      t.textContent = "Compare & Eval Lab";
      sub.textContent = "Feed multiple ideas, all attached note logs, and fresh raw notes into the LLM to compare, critique, or synthesize one roadmap.";
      renderWorkbench();
    } else if (state.view === "skills") {
      t.textContent = "Skill Leverage Map";
      sub.textContent = "See which single technical skills unlock the most projects in your Idea Atlas.";
      renderSkills();
    } else if (state.view === "settings") {
      t.textContent = "AI API Setup & Export";
      sub.textContent = "Plug in an OpenAI (GPT) or Google Gemini key locally to deep-analyze any future brain dump.";
      renderSettings();
    }
  }

  /* ==================== FOCUS COCKPIT ==================== */
  function findNextUncheckedStep(idea) {
    for (const ph of idea.roadmap?.phases || []) {
      for (const st of ph.steps || []) {
        if (!st.done) {
          return { phaseNum: ph.phase_num, phaseTitle: ph.title, step: st };
        }
      }
    }
    return null;
  }

  function daysSinceIso(dateStr) {
    if (!dateStr) return 0;
    const raw = String(dateStr).trim();
    const normalized = raw.includes("T") ? raw : `${raw.replace(" ", "T")}Z`;
    const ms = Date.parse(normalized);
    if (!Number.isFinite(ms)) return 0;
    return Math.max(0, Math.floor((Date.now() - ms) / 86400000));
  }

  function renderFocusCockpitHtml() {
    const inProgress = state.ideas.filter((i) => i.status === "in_progress");
    const isFallback = inProgress.length === 0;
    let focusItems = inProgress;
    if (isFallback) {
      const pinnedNext = state.ideas.filter((i) => i.status === "next_up" && i.pinned);
      focusItems = pinnedNext.length ? pinnedNext : state.ideas.filter((i) => i.status === "next_up").slice(0, 2);
    }
    const quickWinFallback = [...state.ideas]
      .filter((i) => i.status !== "done" && i.status !== "parked")
      .sort((a, b) => Number(b.roi_score || 0) - Number(a.roi_score || 0))[0];
    const next15Idea = focusItems[0] || quickWinFallback;
    if (!focusItems.length && !next15Idea) return "";

    const heading = isFallback
      ? "🎯 Focus Cockpit — Ready Next Up (Pinned)"
      : "🎯 Active Focus Cockpit — In Progress";

    const next15Text = next15Idea?.roadmap?.first_15_min
      || findNextUncheckedStep(next15Idea || {})?.step?.text
      || "";

    return `
      <div class="focus-cockpit">
        <div class="row-between">
          <div class="row" style="flex-wrap:wrap;">
            <strong>${heading}</strong>
            <span class="badge ${isFallback ? "blue" : "green"}">${focusItems.length} ${isFallback ? "queued" : "active"}</span>
            ${inProgress.length > 2 ? `<span class="badge amber">⚠ ${inProgress.length} in progress — finishing 1–2 before starting more keeps momentum high</span>` : ""}
          </div>
          <span class="sub">Check off the single next step right here without opening a tab</span>
        </div>
        <div class="focus-grid">
          ${next15Idea && next15Text ? `
            <div class="focus-card next15-card">
              <div class="row-between">
                <span class="badge green">⚡ Today's Next 15 Min</span>
                <span class="badge">${esc(STATUS_LABELS[next15Idea.status] || next15Idea.status)}</span>
              </div>
              <strong style="font-size:14.5px;line-height:1.3;">${esc(next15Idea.title)}</strong>
              <div class="focus-next15-text">${fmtInline(excerptPlain(next15Text, 180))}</div>
              <div class="row-between" style="margin-top:auto;">
                ${next15Idea.status !== "in_progress"
                  ? `<button class="chip-btn active" data-focus-start="${next15Idea.id}">Start Now</button>`
                  : `<span class="sub">${next15Idea.progress.done}/${next15Idea.progress.total} steps done</span>`}
                <button class="chip-btn" data-open-idea="${next15Idea.id}">Open Blueprint →</button>
              </div>
            </div>
          ` : ""}
          ${focusItems.slice(0, next15Idea && next15Text ? 3 : 4).map((idea) => {
            const next = findNextUncheckedStep(idea);
            const col = CAT_COLORS[idea.category] || "var(--accent)";
            return `
              <div class="focus-card">
                <div class="row-between">
                  ${catBadgeHtml(idea.category)}
                  <span class="badge">${idea.progress.done}/${idea.progress.total} steps</span>
                </div>
                <strong style="font-size:14.5px;line-height:1.3;">${esc(idea.title)}</strong>
                ${next ? `
                  <label class="focus-next-step">
                    <input type="checkbox" data-focus-idea="${idea.id}" data-focus-step="${esc(next.step.id)}" />
                    <span><strong style="color:var(--green);">P${next.phaseNum}:</strong> ${fmtInline(next.step.text)}</span>
                  </label>
                ` : `
                  <div class="row-between" style="font-size:12.5px;color:var(--green);">
                    <span>✓ All roadmap steps completed!</span>
                    <button class="chip-btn active" data-focus-mark-done="${idea.id}">Mark Done ✓</button>
                  </div>
                `}
                <div class="row-between" style="margin-top:auto;">
                  <span class="sub">${esc(idea.est_time)} · Diff ${idea.difficulty_score}/10</span>
                  <button class="chip-btn" data-open-idea="${idea.id}">Open Blueprint →</button>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `;
  }

  /* ==================== EXPLORE VIEW ==================== */
  function renderExplore() {
    const el = document.getElementById("view-explore");
    const list = getFilteredIdeas();
    const quickWins = state.ideas.filter(isQuickWin).length;
    const highSignal = state.ideas.filter((i) => i.industry_relevancy_score >= 8).length;
    const totalDone = state.ideas.reduce((acc, i) => acc + (i.progress?.done || 0), 0);
    const totalSteps = state.ideas.reduce((acc, i) => acc + (i.progress?.total || 0), 0);
    const hideGuide = Boolean(state.settings.onboarding_dismissed) || localStorage.getItem("iat_hide_guide") === "1";

    el.innerHTML = `
      ${!hideGuide ? `
        <div class="guide-banner">
          <div class="row-between">
            <strong>How to Use Idea Atlas in 3 Simple Steps</strong>
            <button class="chip-btn" id="hideGuideBtn">Hide guide</button>
          </div>
          <div class="guide-steps">
            <button type="button" class="guide-step" id="guideOpenFirstBtn">
              <div><span class="step-num">1</span><strong>Open Any Roadmap</strong></div>
              <div class="sub">Get the <em>First 15 Min</em> action, checkboxes, repos &amp; courses.</div>
            </button>
            <button type="button" class="guide-step" data-guide-go="dump">
              <div><span class="step-num">2</span><strong>Dump Messy Ideas</strong></div>
              <div class="sub">Paste raw notes in <em>Brain Dump Inbox</em> — works offline right away.</div>
            </button>
            <button type="button" class="guide-step" data-guide-go="settings">
              <div><span class="step-num">3</span><strong>Connect AI &amp; Backups</strong></div>
              <div class="sub">Optional GPT/Gemini key setup &amp; Markdown/JSON exports in <em>Settings</em>.</div>
            </button>
          </div>
        </div>
      ` : ""}

      ${renderFocusCockpitHtml()}

      <div class="grid-4 mb-16">
        <div class="stat-card">
          <div class="sub">Organized Ideas</div>
          <div class="stat-val">${state.ideas.length}</div>
        </div>
        <div class="stat-card">
          <div class="sub">Quick Wins (Matrix Top-Left)</div>
          <div class="stat-val" style="color:var(--green);">${quickWins}</div>
        </div>
        <div class="stat-card">
          <div class="sub">High Industry Signal (≥8/10)</div>
          <div class="stat-val" style="color:var(--accent);">${highSignal}</div>
        </div>
        <div class="stat-card">
          <div class="sub">Roadmap Steps Checked Off</div>
          <div class="stat-val" style="color:var(--purple);">${totalDone}<span style="font-size:15px;color:var(--muted);">/${totalSteps}</span></div>
        </div>
      </div>

      <div class="card mb-16" style="padding:14px 16px;">
        <div class="row-between mb-12">
          <div class="btn-row">
            ${[
              ["categories", "Category Lanes"],
              ["cards", "Roadmap Cards"],
              ["matrix", "2×2 Priority Matrix"],
              ["table", "Compare Table"],
            ].map(([m, label]) => `<button class="chip-btn ${state.mode === m ? "active" : ""}" data-mode="${m}">${label}</button>`).join("")}
          </div>
          <div class="btn-row">
            <select class="select" id="sortSelect" style="width:auto;">
              <option value="roi" ${state.sortBy === "roi" ? "selected" : ""}>Sort: Best ROI Sweet Spot</option>
              <option value="usefulness" ${state.sortBy === "usefulness" ? "selected" : ""}>Sort: Personal Usefulness</option>
              <option value="industry" ${state.sortBy === "industry" ? "selected" : ""}>Sort: Industry Relevancy</option>
              <option value="easiest" ${state.sortBy === "easiest" ? "selected" : ""}>Sort: Easiest First</option>
              <option value="hardest" ${state.sortBy === "hardest" ? "selected" : ""}>Sort: Hardest First</option>
            </select>
          </div>
        </div>
        <div class="row" style="flex-wrap:wrap;">
          <input class="input" id="searchInput" style="flex:2;min-width:200px;" placeholder="Search ideas, typos, skills, repos, courses… (/)" value="${esc(state.search)}" />
          <select class="select" id="catSelect" style="flex:1;min-width:170px;">
            <option value="all">All Categories (${state.ideas.length})</option>
            ${state.categories.map((c) => {
              const cnt = state.ideas.filter((i) => i.category === c).length;
              return `<option value="${esc(c)}" ${state.filterCat === c ? "selected" : ""}>${esc(c)} (${cnt})</option>`;
            }).join("")}
          </select>
          <select class="select" id="statusSelect" style="width:150px;">
            <option value="all">All Statuses</option>
            ${Object.entries(STATUS_LABELS).map(([k, v]) => `<option value="${k}" ${state.filterStatus === k ? "selected" : ""}>${v}</option>`).join("")}
          </select>
          ${state.filterSkill ? `<button class="chip-btn active" id="clearSkillFilter">Skill: ${esc(state.filterSkill)} ✕</button>` : ""}
        </div>
      </div>

      <div id="exploreContent"></div>
    `;

    const hBtn = document.getElementById("hideGuideBtn");
    if (hBtn) {
      hBtn.onclick = async () => {
        state.settings.onboarding_dismissed = true;
        localStorage.setItem("iat_hide_guide", "1");
        renderExplore();
        try {
          await api("/api/settings", { method: "PUT", body: JSON.stringify({ onboarding_dismissed: true }) });
        } catch (err) {
          toast(err.message);
        }
      };
    }
    const gFirst = document.getElementById("guideOpenFirstBtn");
    if (gFirst) {
      gFirst.onclick = () => {
        if (list.length) openRoadmapModal(list[0].id);
        else document.getElementById("exploreContent")?.scrollIntoView({ behavior: "smooth" });
      };
    }
    el.querySelectorAll("[data-guide-go]").forEach((btn) => {
      btn.onclick = () => switchView(btn.dataset.guideGo);
    });

    el.querySelectorAll("[data-focus-idea][data-focus-step]").forEach((cb) => {
      cb.onchange = async () => {
        const iid = Number(cb.dataset.focusIdea);
        const sid = cb.dataset.focusStep;
        cb.disabled = true;
        try {
          const res = await api(`/api/ideas/${iid}`, {
            method: "PUT",
            body: JSON.stringify({ toggle_step_id: sid, done: cb.checked }),
          });
          replaceIdeaInState(res.idea);
          toast("Step checked off!");
          renderExplore();
        } catch (err) {
          cb.checked = !cb.checked;
          cb.disabled = false;
          toast(err.message);
        }
      };
    });

    el.querySelectorAll("[data-focus-mark-done]").forEach((btn) => {
      btn.onclick = async () => {
        const iid = Number(btn.dataset.focusMarkDone);
        btn.disabled = true;
        try {
          const res = await api(`/api/ideas/${iid}`, {
            method: "PUT",
            body: JSON.stringify({ status: "done" }),
          });
          replaceIdeaInState(res.idea);
          toast("Marked Done!");
          renderExplore();
        } catch (err) {
          btn.disabled = false;
          toast(err.message);
        }
      };
    });

    el.querySelectorAll("[data-focus-start]").forEach((btn) => {
      btn.onclick = async () => {
        const iid = Number(btn.dataset.focusStart);
        btn.disabled = true;
        try {
          const res = await api(`/api/ideas/${iid}`, {
            method: "PUT",
            body: JSON.stringify({ status: "in_progress" }),
          });
          replaceIdeaInState(res.idea);
          toast("Moved to In Progress!");
          renderExplore();
        } catch (err) {
          btn.disabled = false;
          toast(err.message);
        }
      };
    });

    el.querySelectorAll(".focus-cockpit [data-open-idea]").forEach((btn) => {
      btn.onclick = () => openRoadmapModal(Number(btn.dataset.openIdea));
    });

    el.querySelectorAll("[data-mode]").forEach((b) => {
      b.onclick = () => { state.mode = b.dataset.mode; renderExplore(); };
    });
    document.getElementById("sortSelect").onchange = (e) => { state.sortBy = e.target.value; renderExploreContent(getFilteredIdeas()); };
    document.getElementById("catSelect").onchange = (e) => { state.filterCat = e.target.value; renderExploreContent(getFilteredIdeas()); };
    document.getElementById("statusSelect").onchange = (e) => { state.filterStatus = e.target.value; renderExploreContent(getFilteredIdeas()); };
    document.getElementById("searchInput").oninput = (e) => { state.search = e.target.value; renderExploreContent(getFilteredIdeas()); };
    const csf = document.getElementById("clearSkillFilter");
    if (csf) csf.onclick = () => { state.filterSkill = ""; renderExplore(); };

    renderExploreContent(list);
  }

  function ideaCardHtml(i) {
    const col = CAT_COLORS[i.category] || "var(--accent)";
    const first15 = i.roadmap?.first_15_min || "";
    return `
      <article class="card idea-card ${i.pinned ? "pinned" : ""}" data-open-idea="${i.id}" tabindex="0" role="button" aria-label="Open roadmap for ${esc(i.title)}">
        <div class="row-between">
          ${catBadgeHtml(i.category)}
          <div class="btn-row" style="gap:5px;">
            ${i.pinned ? `<span class="badge green">★ Pinned</span>` : ""}
            <span class="badge">${esc(STATUS_LABELS[i.status] || i.status)}</span>
          </div>
        </div>
        <h3>${esc(i.title)}</h3>
        <p class="idea-summary">${fmtInline(i.summary)}</p>
        <div class="score-row">
          <div class="mini-meter">
            <div class="row-between"><span>Difficulty</span><strong style="color:${scoreColor(i.difficulty_score, true)}">${i.difficulty_score}/10</strong></div>
            <div class="meter-bar"><div class="meter-fill" style="width:${i.difficulty_score * 10}%;background:${scoreColor(i.difficulty_score, true)};"></div></div>
          </div>
          <div class="mini-meter">
            <div class="row-between"><span>Usefulness</span><strong style="color:${scoreColor(i.usefulness_score)}">${i.usefulness_score}/10</strong></div>
            <div class="meter-bar"><div class="meter-fill" style="width:${i.usefulness_score * 10}%;background:${scoreColor(i.usefulness_score)};"></div></div>
          </div>
          <div class="mini-meter">
            <div class="row-between"><span>Industry</span><strong style="color:${scoreColor(i.industry_relevancy_score)}">${i.industry_relevancy_score}/10</strong></div>
            <div class="meter-bar"><div class="meter-fill" style="width:${i.industry_relevancy_score * 10}%;background:${scoreColor(i.industry_relevancy_score)};"></div></div>
          </div>
        </div>
        <div class="btn-row" style="gap:5px;">
          <span class="badge">${esc(i.entry_level)} · ${esc(i.est_time)}</span>
          ${(i.skills || []).slice(0, 2).map((s) => `<span class="badge blue" title="${esc(s.name)}${s.detail ? ` (${esc(s.detail)})` : ""}">${esc(s.name)}</span>`).join("")}
        </div>
        ${first15 ? `<div class="start-15-box"><strong>First 15 min:</strong> ${esc(excerptPlain(first15, 125))}</div>` : ""}
        <div class="row-between" style="margin-top:auto;padding-top:4px;font-size:12px;color:var(--muted);">
          <span>${(i.roadmap?.similar_projects || []).length} projects · ${(i.roadmap?.learning_resources || []).length} guides${i.notes_count ? ` · <strong style="color:var(--ink-muted)">${i.notes_count} note${i.notes_count === 1 ? "" : "s"}</strong>` : ""}</span>
          <strong>${i.progress.done}/${i.progress.total} steps →</strong>
        </div>
      </article>
    `;
  }

  function renderExploreContent(list) {
    const host = document.getElementById("exploreContent");
    if (!list.length) {
      host.innerHTML = `<div class="card empty-state-card">
        <div class="sub" style="margin-bottom:10px;">${state.ideas.length ? "No ideas match that filter." : "Your Idea Atlas is empty — start by dumping a note or creating an idea."}</div>
        <div class="btn-row" style="justify-content:center;">
          ${state.ideas.length ? `<button class="ghost-btn" id="emptyClearFiltersBtn" type="button">Clear Filters</button>` : ""}
          <button class="primary-btn" id="emptyDumpBtn" type="button">+ Dump New Ideas</button>
        </div>
      </div>`;
      const clr = document.getElementById("emptyClearFiltersBtn");
      if (clr) clr.onclick = () => {
        state.filterCat = "all"; state.filterStatus = "all"; state.filterSkill = ""; state.search = "";
        renderExplore();
      };
      const ed = document.getElementById("emptyDumpBtn");
      if (ed) ed.onclick = () => switchView("dump");
      return;
    }

    if (state.mode === "cards") {
      host.innerHTML = `<div class="grid-cards">${list.map(ideaCardHtml).join("")}</div>`;
    } else if (state.mode === "categories") {
      const grouped = new Map();
      state.categories.forEach((c) => grouped.set(c, []));
      list.forEach((i) => {
        if (!grouped.has(i.category)) grouped.set(i.category, []);
        grouped.get(i.category).push(i);
      });
      let html = "";
      for (const [cat, items] of grouped.entries()) {
        if (!items.length) continue;
        const col = CAT_COLORS[cat] || "var(--accent)";
        const avgDiff = (items.reduce((s, x) => s + x.difficulty_score, 0) / items.length).toFixed(1);
        html += `
          <div class="cat-section">
            <div class="cat-header">
              <div class="row">
                <span class="dot" style="background:${col};width:11px;height:11px;"></span>
                <h3>${esc(cat)} <span class="sub" style="font-weight:500;">(${items.length})</span></h3>
              </div>
              <span class="sub">Avg difficulty ${avgDiff}/10</span>
            </div>
            <div class="grid-cards">${items.map(ideaCardHtml).join("")}</div>
          </div>
        `;
      }
      host.innerHTML = html;
    } else if (state.mode === "table") {
      host.innerHTML = `
        <div class="card" style="padding:0;overflow:auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Idea</th>
                <th>Category</th>
                <th>Diff</th>
                <th>Personal</th>
                <th>Industry</th>
                <th>Est. Time</th>
                <th>Progress</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${list.map((i) => `
                <tr data-open-idea="${i.id}" tabindex="0" role="button" aria-label="Open roadmap for ${esc(i.title)}">
                  <td><strong>${i.pinned ? "★ " : ""}${esc(i.title)}</strong><div class="sub">${esc(i.relevancy_verdict)}</div></td>
                  <td>${catBadgeHtml(i.category)}</td>
                  <td><strong style="color:${scoreColor(i.difficulty_score, true)}">${i.difficulty_score}/10</strong></td>
                  <td><strong style="color:${scoreColor(i.usefulness_score)}">${i.usefulness_score}/10</strong></td>
                  <td><strong style="color:${scoreColor(i.industry_relevancy_score)}">${i.industry_relevancy_score}/10</strong></td>
                  <td>${esc(i.est_time)}</td>
                  <td>${i.progress.done}/${i.progress.total}</td>
                  <td><span class="badge">${esc(STATUS_LABELS[i.status] || i.status)}</span></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `;
    } else if (state.mode === "matrix") {
      host.innerHTML = renderMatrixSVG(list);
      const tooltip = document.getElementById("matrixTooltip");
      host.querySelectorAll(".matrix-dot").forEach((dot) => {
        dot.onmouseenter = () => {
          const item = list.find((x) => x.id === Number(dot.dataset.openIdea));
          if (item && tooltip) {
            tooltip.innerHTML = `<strong>${esc(item.title)}</strong> · Diff ${item.difficulty_score}/10 · Personal ${item.usefulness_score}/10 · Industry ${item.industry_relevancy_score}/10 · <em>Click dot to open roadmap</em>`;
          }
        };
      });
    }

    host.querySelectorAll("[data-open-idea]").forEach((node) => {
      node.onclick = () => openRoadmapModal(Number(node.dataset.openIdea));
    });
  }

  function renderMatrixSVG(list) {
    const W = 900, H = 520, L = 66, R = 42, T = 36, B = 56;
    const xOf = (d) => L + ((d - 0.5) / 10) * (W - L - R);
    const yOf = (v) => T + (1 - (v - 0.5) / 10) * (H - T - B);
    const midX = xOf(5.5);
    const midY = yOf(5.5);
    const yMin = T + 58;
    const yMax = H - B - 32;

    const clampToQuadrant = (p) => {
      p.cx = Math.max(p.minX, Math.min(p.maxX, p.cx));
      p.cy = Math.max(p.minY, Math.min(p.maxY, p.cy));
    };

    const placed = list.map((item) => {
      const valueY = item.usefulness_score * 0.55 + item.industry_relevancy_score * 0.45;
      const isLeft = item.difficulty_score <= 5;
      const isTop = valueY >= 5.5;
      const p = {
        item,
        cx: xOf(item.difficulty_score),
        cy: yOf(valueY),
        minX: isLeft ? L + 48 : midX + 24,
        maxX: isLeft ? midX - 24 : W - R - 48,
        minY: isTop ? yMin : midY + 22,
        maxY: isTop ? midY - 16 : yMax,
        col: CAT_COLORS[item.category] || "#5b8cff",
      };
      clampToQuadrant(p);
      return p;
    });

    for (let iter = 0; iter < 22; iter++) {
      for (let i = 0; i < placed.length; i++) {
        for (let j = i + 1; j < placed.length; j++) {
          const a = placed[i], b = placed[j];
          const dx = (b.cx - a.cx) || ((i % 2 === 0 ? 1 : -1) * 0.5);
          const dy = (b.cy - a.cy) || ((j % 2 === 0 ? 1 : -1) * 0.5);
          const dist = Math.hypot(dx, dy);
          const minX = 94, minY = 26;
          if (Math.abs(dx) < minX && Math.abs(dy) < minY) {
            const pushX = (dx >= 0 ? 1 : -1) * (minX - Math.abs(dx)) * 0.08;
            const pushY = (dy >= 0 ? 1 : -1) * (minY - Math.abs(dy)) * 0.24;
            a.cx -= pushX;
            b.cx += pushX;
            a.cy -= pushY;
            b.cy += pushY;
          } else if (dist < 28) {
            const f = ((28 - dist) / (dist || 1)) * 0.5;
            a.cx -= dx * f;
            a.cy -= dy * f;
            b.cx += dx * f;
            b.cy += dy * f;
          }
        }
      }
      placed.forEach(clampToQuadrant);
    }

    return `
      <div class="card matrix-card">
        <div class="row-between mb-12">
          <div>
            <strong>2×2 Priority Sweet-Spot Matrix</strong>
            <div class="sub" id="matrixTooltip">Hover or click any dot or label to open its complete roadmap blueprint.</div>
          </div>
          <span class="badge green">Top-Left = Quick Wins (${list.filter(isQuickWin).length} shown)</span>
        </div>
        <svg viewBox="0 0 ${W} ${H}">
          <!-- Quadrant backgrounds -->
          <rect x="${L}" y="${T}" width="${midX - L}" height="${midY - T}" fill="rgba(62,207,142,0.08)" />
          <rect x="${midX}" y="${T}" width="${W - R - midX}" height="${midY - T}" fill="rgba(91,140,255,0.08)" />
          <rect x="${L}" y="${midY}" width="${midX - L}" height="${H - B - midY}" fill="rgba(148,163,184,0.05)" />
          <rect x="${midX}" y="${midY}" width="${W - R - midX}" height="${H - B - midY}" fill="rgba(245,185,66,0.05)" />

          <!-- Quadrant labels -->
          <text x="${L + 12}" y="${T + 20}" fill="var(--green)" font-size="12" font-weight="800">★ QUICK WINS (Easy + High Value)</text>
          <text x="${W - R - 12}" y="${T + 20}" text-anchor="end" fill="var(--accent)" font-size="12" font-weight="800">HIGH-IMPACT FLAGSHIP BETS</text>
          <text x="${L + 12}" y="${H - B - 12}" fill="var(--muted)" font-size="11.5" font-weight="700">EASY LIFE / FUN ERRANDS</text>
          <text x="${W - R - 12}" y="${H - B - 12}" text-anchor="end" fill="var(--amber)" font-size="11.5" font-weight="700">HARD PASSION / PARK</text>

          <!-- Axes -->
          <line x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}" stroke="var(--border)" stroke-width="1.5" />
          <line x1="${L}" y1="${T}" x2="${L}" y2="${H - B}" stroke="var(--border)" stroke-width="1.5" />
          <line x1="${midX}" y1="${T}" x2="${midX}" y2="${H - B}" stroke="var(--border)" stroke-dasharray="5 5" />
          <line x1="${L}" y1="${midY}" x2="${W - R}" y2="${midY}" stroke="var(--border)" stroke-dasharray="5 5" />

          <text x="${(L + W - R) / 2}" y="${H - 14}" text-anchor="middle" fill="var(--muted)" font-size="12" font-weight="700">DIFFICULTY (1 Easy  →  10 Hard) →</text>
          <text x="18" y="${(T + H - B) / 2}" text-anchor="middle" fill="var(--muted)" font-size="12" font-weight="700" transform="rotate(-90 18 ${(T + H - B) / 2})">VALUE &amp; INDUSTRY RELEVANCY (1 → 10) →</text>

          ${placed.map((p) => {
            const shortLabel = p.item.title.length > 20 ? p.item.title.slice(0, 18) + "…" : p.item.title;
            return `
            <g class="matrix-dot" data-open-idea="${p.item.id}" style="cursor:pointer;">
              <circle cx="${p.cx.toFixed(1)}" cy="${p.cy.toFixed(1)}" r="${p.item.pinned ? 9.5 : 7.5}" fill="${p.col}" fill-opacity="0.9" stroke="var(--bg)" stroke-width="1.6">
                <title>${esc(p.item.title)} (Diff ${p.item.difficulty_score}, Personal ${p.item.usefulness_score}, Industry ${p.item.industry_relevancy_score})</title>
              </circle>
              <text x="${p.cx.toFixed(1)}" y="${(p.cy - 11).toFixed(1)}" text-anchor="middle" fill="var(--text)" font-size="10" font-weight="600" style="cursor:pointer;">${esc(shortLabel)}</text>
            </g>
          `;
          }).join("")}
        </svg>
      </div>
    `;
  }

  /* ==================== CREATE NEW IDEA MODAL ==================== */
  function openCreateIdeaModal() {
    state.createLastFocusEl = document.activeElement;
    state.createDraftSkills = new Set();
    renderCreateIdeaModal();
    document.getElementById("createIdeaModal").classList.remove("hidden");
    const inp = document.getElementById("newIdeaTitle");
    if (inp) inp.focus();
  }

  function closeCreateIdeaModal() {
    document.getElementById("createIdeaModal").classList.add("hidden");
    if (state.createLastFocusEl && typeof state.createLastFocusEl.focus === "function") {
      try { state.createLastFocusEl.focus(); } catch {}
    }
    state.createLastFocusEl = null;
  }

  function renderCreateIdeaModal() {
    const body = document.getElementById("createIdeaBody");
    const foot = document.getElementById("createIdeaFoot");
    const skillChoices = state.canonicalSkills.length
      ? state.canonicalSkills
      : [...new Set(state.skills.map((s) => s.name))];

    body.innerHTML = `
      <div class="stack">
        <div>
          <label class="sub"><strong>Title *</strong></label>
          <input class="input" id="newIdeaTitle" placeholder="e.g. Local Podcast Clipper & Auto-Notes Tool" />
        </div>
        <div class="grid-2">
          <div>
            <label class="sub">Category</label>
            <select class="select" id="newIdeaCat">
              ${state.categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="sub">Item Type</label>
            <select class="select" id="newIdeaType">
              ${ITEM_TYPES.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join("")}
            </select>
          </div>
        </div>
        <div>
          <label class="sub">Summary</label>
          <textarea class="textarea" id="newIdeaSummary" style="min-height:68px;" placeholder="Plain-English 1–2 sentence description of what this solves…"></textarea>
        </div>
        <div class="grid-4">
          <div>
            <label class="sub">Difficulty (1–10)</label>
            <input class="input" type="number" min="1" max="10" id="newIdeaDiff" value="4" />
          </div>
          <div>
            <label class="sub">Usefulness (1–10)</label>
            <input class="input" type="number" min="1" max="10" id="newIdeaUse" value="8" />
          </div>
          <div>
            <label class="sub">Industry (1–10)</label>
            <input class="input" type="number" min="1" max="10" id="newIdeaInd" value="6" />
          </div>
          <div>
            <label class="sub">Est. Time</label>
            <input class="input" id="newIdeaTime" value="1 weekend" placeholder="e.g. 1 weekend" />
          </div>
        </div>
        <div>
          <label class="sub">First 15-Minute Starter Action</label>
          <input class="input" id="newIdeaFirst15" placeholder="One dead-simple concrete step you can do in 15 minutes…" />
        </div>
        <div>
          <label class="sub">Core Skill Tags (click to toggle)</label>
          <div class="skill-chip-grid" id="newIdeaSkillChips">
            ${skillChoices.map((sk) => `<button type="button" class="skill-toggle-chip" data-new-skill="${esc(sk)}">${esc(sk)}</button>`).join("")}
          </div>
          <input class="input mt-12" id="newIdeaCustomSkill" placeholder="Optional extra skill tag (comma-separated)…" />
        </div>
        <div>
          <label class="sub">Initial Roadmap Steps (one step per line)</label>
          <textarea class="textarea" id="newIdeaSteps" style="min-height:92px;" placeholder="Define exact input/output in 3 bullet points&#10;Build the smallest end-to-end prototype&#10;Test on one real use case and polish"></textarea>
        </div>
      </div>
    `;

    foot.innerHTML = `
      <button class="ghost-btn" id="cancelCreateIdeaBtn">Cancel</button>
      <button class="primary-btn green" id="submitCreateIdeaBtn">Save Idea to Atlas ✓</button>
    `;

    body.querySelectorAll("[data-new-skill]").forEach((btn) => {
      btn.onclick = () => {
        const sk = btn.dataset.newSkill;
        if (state.createDraftSkills.has(sk)) {
          state.createDraftSkills.delete(sk);
          btn.classList.remove("selected");
        } else {
          state.createDraftSkills.add(sk);
          btn.classList.add("selected");
        }
      };
    });

    document.getElementById("cancelCreateIdeaBtn").onclick = closeCreateIdeaModal;
    document.getElementById("submitCreateIdeaBtn").onclick = async () => {
      const title = document.getElementById("newIdeaTitle").value.trim();
      if (!title) return toast("Please enter a title for the idea.");

      const btn = document.getElementById("submitCreateIdeaBtn");
      btn.disabled = true;
      btn.textContent = "Saving…";

      try {
        const summary = document.getElementById("newIdeaSummary").value.trim() || title;
        const category = document.getElementById("newIdeaCat").value;
        const itemType = document.getElementById("newIdeaType").value;
        const diff = Math.max(1, Math.min(10, Number(document.getElementById("newIdeaDiff").value) || 4));
        const use = Math.max(1, Math.min(10, Number(document.getElementById("newIdeaUse").value) || 7));
        const ind = Math.max(1, Math.min(10, Number(document.getElementById("newIdeaInd").value) || 5));
        const estTime = document.getElementById("newIdeaTime").value.trim() || "1 weekend";
        const first15 = document.getElementById("newIdeaFirst15").value.trim()
          || `Write a 5-line scope note for '${title}' and test the smallest working slice.`;

        const customSkills = document.getElementById("newIdeaCustomSkill").value
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const allSkillNames = [...new Set([...state.createDraftSkills, ...customSkills])];
        const skills = allSkillNames.map((name) => ({
          name,
          level: "core",
          why: `Core capability for ${title}.`,
        }));

        const stepLines = document.getElementById("newIdeaSteps").value
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean);
        const steps = (stepLines.length ? stepLines : [
          "Write down what 'done' looks like in 2 plain sentences.",
          "Build the smallest end-to-end proof of concept.",
          "Verify it solves the real everyday problem and save notes.",
        ]).map((text, idx) => ({ id: `p1s${idx + 1}`, text, done: false }));

        const newIdea = {
          title,
          original_text: title,
          summary,
          category,
          item_type: itemType,
          difficulty_score: diff,
          usefulness_score: use,
          industry_relevancy_score: ind,
          est_time: estTime,
          skills,
          analysis_source: "manual",
          roadmap: {
            first_15_min: first15,
            recommended_stack: [],
            phases: [
              {
                phase_num: 1,
                title: "Initial Build & Verification",
                duration: estTime,
                goal: "Ship the smallest working version end-to-end.",
                deliverable: "Working usable v1",
                steps,
              },
            ],
            similar_projects: [],
            learning_resources: [],
            pitfalls: ["Keep Phase 1 razor-focused before adding extras."],
            definition_of_done: `A working first version of '${title}' you can use or demo cleanly.`,
          },
        };

        const res = await api("/api/ideas/bulk", {
          method: "POST",
          body: JSON.stringify({
            raw_text: title,
            provider_used: "manual",
            ideas: [newIdea],
          }),
        });
        closeCreateIdeaModal();
        await loadBootstrap();
        renderView();
        toast("Idea added to your Atlas!");
        if (res.created?.[0]?.id) {
          openRoadmapModal(res.created[0].id);
        }
      } catch (err) {
        toast(err.message || "Failed to save idea");
        btn.disabled = false;
        btn.textContent = "Save Idea to Atlas ✓";
      }
    };
  }

  /* ==================== DEEP ROADMAP BLUEPRINT MODAL ==================== */
  function openRoadmapModal(ideaId) {
    state.lastFocusEl = document.activeElement;
    state.activeIdeaId = ideaId;
    state.showRawInModal = false;
    state.showScoreEdit = false;
    state.showBlueprintEdit = false;
    state.bpEditDraft = null;
    state.editingNoteId = null;
    document.getElementById("bpReanalyzeBtn")?.classList.remove("hidden");
    document.getElementById("bpCopySpecBtn")?.classList.remove("hidden");
    renderRoadmapModal();
    document.getElementById("roadmapModal").classList.remove("hidden");
    document.getElementById("bpCloseBtn")?.focus();
  }

  function closeRoadmapModal(force = false) {
    const modal = document.getElementById("roadmapModal");
    if (!modal || modal.classList.contains("hidden")) return;
    if (!force && state.showBlueprintEdit && state.bpEditDraft) {
      if (!confirm("Discard unsaved blueprint changes?")) return;
    }
    // Flush any unsaved summary note edits before clearing activeIdeaId
    const notesEl = document.getElementById("bpNotes");
    if (notesEl && state.activeIdeaId) {
      const idea = state.ideas.find((x) => x.id === state.activeIdeaId);
      if (idea && notesEl.value !== (idea.user_notes || "")) {
        const flushId = state.activeIdeaId;
        const flushVal = notesEl.value;
        idea.user_notes = flushVal;
        api(`/api/ideas/${flushId}`, { method: "PUT", body: JSON.stringify({ user_notes: flushVal }) })
          .then((res) => { replaceIdeaInState(res.idea); toast("Notes saved"); })
          .catch((err) => { toast("Failed to save notes: " + (err.message || "network error")); });
      }
    }
    modal.classList.add("hidden");
    document.getElementById("bpReanalyzeBtn")?.classList.remove("hidden");
    document.getElementById("bpCopySpecBtn")?.classList.remove("hidden");
    state.activeIdeaId = null;
    state.showBlueprintEdit = false;
    state.bpEditDraft = null;
    state.editingNoteId = null;
    if (state.lastFocusEl && typeof state.lastFocusEl.focus === "function") {
      try { state.lastFocusEl.focus(); } catch {}
    }
  }

  function buildAgentSpecMarkdown(idea) {
    const rm = idea.roadmap || {};
    const phases = rm.phases || [];
    const p1 = phases[0];
    const lines = [
      `# Agent Build Spec: ${idea.title}`,
      "",
      `- **Category:** ${idea.category} | **Type:** ${idea.item_type}`,
      `- **Difficulty:** ${idea.difficulty_score}/10 (${idea.entry_level}) | **Est. Time:** ${idea.est_time}`,
      `- **Personal Value:** ${idea.usefulness_score}/10 | **Industry Relevancy:** ${idea.industry_relevancy_score}/10`,
      "",
      "## Summary",
      idea.summary || "",
      "",
    ];
    if ((rm.recommended_stack || []).length) {
      lines.push("## Recommended Stack / Parts");
      rm.recommended_stack.forEach((t) => lines.push(`- ${t}`));
      lines.push("");
    }
    if ((idea.skills || []).length) {
      lines.push("## Key Skills & Tools");
      idea.skills.forEach((s) => {
        lines.push(`- **${s.name}**${s.detail ? ` (${s.detail})` : ""} [${s.level}] — ${s.why}`);
      });
      lines.push("");
    }
    if (rm.first_15_min) {
      lines.push("## First 15-Minute Validation");
      lines.push(rm.first_15_min);
      lines.push("");
    }
    if (p1) {
      lines.push(`## Phase 1: ${p1.title} (${p1.duration || ""})`);
      if (p1.goal) lines.push(`- **Goal:** ${p1.goal}`);
      if (p1.deliverable) lines.push(`- **Deliverable:** ${p1.deliverable}`);
      lines.push("- **Steps:**");
      (p1.steps || []).forEach((st) => lines.push(`  - [${st.done ? "x" : " "}] ${st.text}`));
      lines.push("");
    }
    if ((rm.pitfalls || []).length) {
      lines.push("## Pitfalls to Avoid");
      rm.pitfalls.forEach((p) => lines.push(`- ${p}`));
      lines.push("");
    }
    if (rm.definition_of_done) {
      lines.push("## Definition of Done");
      lines.push(rm.definition_of_done);
      lines.push("");
    }
    lines.push("## Pull-Prompting Instruction for Coding Agent");
    lines.push("> Before writing any code or scaffolding files, ask me 3–5 concrete clarifying questions (each with a recommended default) to confirm scope, environment, and edge cases. Once confirmed, propose a tight Phase 1 plan and verify every step with automated checks.");
    return lines.join("\n");
  }

  async function copyTextToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }

  function startBlueprintEditDraft(idea) {
    const rm = idea.roadmap || {};
    state.bpEditDraft = {
      summary: idea.summary || "",
      est_time: idea.est_time || "",
      first_15_min: rm.first_15_min || "",
      local_path: idea.local_path || "",
      recommended_stack: [...(rm.recommended_stack || [])],
      pitfalls: [...(rm.pitfalls || [])],
      definition_of_done: rm.definition_of_done || "",
      phases: JSON.parse(JSON.stringify(rm.phases || [])),
      similar_projects: JSON.parse(JSON.stringify(rm.similar_projects || [])),
      learning_resources: JSON.parse(JSON.stringify(rm.learning_resources || [])),
    };
  }

  function syncBlueprintDraftFromDom(body) {
    if (!state.bpEditDraft) return;
    const d = state.bpEditDraft;
    const elSum = body.querySelector("#edBpSummary");
    const elTime = body.querySelector("#edBpTime");
    const elF15 = body.querySelector("#edBpFirst15");
    const elLp = body.querySelector("#edBpLocalPath");
    const elStack = body.querySelector("#edBpStack");
    const elPitfalls = body.querySelector("#edBpPitfalls");
    const elDod = body.querySelector("#edBpDod");
    if (elSum) d.summary = elSum.value;
    if (elTime) d.est_time = elTime.value;
    if (elF15) d.first_15_min = elF15.value;
    if (elLp) d.local_path = elLp.value;
    if (elStack) {
      d.recommended_stack = elStack.value
        .split(/[,\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (elPitfalls) {
      d.pitfalls = elPitfalls.value
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (elDod) d.definition_of_done = elDod.value;
    body.querySelectorAll("[data-ed-step-p][data-ed-step-s]").forEach((inp) => {
      const pi = Number(inp.dataset.edStepP);
      const si = Number(inp.dataset.edStepS);
      if (d.phases[pi]?.steps?.[si]) {
        d.phases[pi].steps[si].text = inp.value;
      }
    });
  }

  function openWeeklyReviewModal() {
    const active = state.ideas.filter((i) => i.status === "in_progress");
    const quickWins = state.ideas
      .filter((i) => i.status !== "done" && i.status !== "parked" && i.difficulty_score <= 4 && i.usefulness_score >= 7)
      .sort((a, b) => b.roi_score - a.roi_score)
      .slice(0, 3);
    const inboxOld = state.ideas
      .filter((i) => i.status === "inbox")
      .slice(0, 5);
    const cleanupCandidates = state.ideas
      .filter((i) => {
        const ageDays = daysSinceIso(i.created_at);
        const isStaleInbox = i.status === "inbox" && ageDays > 14;
        const isLowRoiParked = i.status === "parked"
          && Number(i.industry_relevancy_score) <= 2
          && Number(i.usefulness_score) <= 5;
        return isStaleInbox || isLowRoiParked;
      })
      .map((i) => {
        const ageDays = daysSinceIso(i.created_at);
        const isStaleInbox = i.status === "inbox" && ageDays > 14;
        return {
          idea: i,
          ageDays,
          reason: isStaleInbox
            ? `Stale (${ageDays}d in inbox)`
            : `Low-ROI Parked (Ind ${i.industry_relevancy_score}/10 · Use ${i.usefulness_score}/10)`,
        };
      });

    state.lastFocusEl = document.activeElement;
    document.getElementById("bpTitle").textContent = "2-Minute Weekly Calm Review";
    document.getElementById("bpMetaBadges").innerHTML = `<span class="badge green">Weekly Reset</span><span class="badge">${state.ideas.length} total ideas</span>`;
    document.getElementById("bpReanalyzeBtn").classList.add("hidden");
    document.getElementById("bpCopySpecBtn")?.classList.add("hidden");
    const body = document.getElementById("bpBody");
    body.innerHTML = `
      <div class="mb-16">
        <h3 style="margin:0 0 8px;font-size:15.5px;">1. Active Builds (${active.length})</h3>
        ${active.length ? `<div class="stack">${active.map((i) => `
          <div class="ref-card">
            <div class="row-between">
              <strong>${esc(i.title)}</strong>
              <button class="chip-btn active" data-wr-open="${i.id}">Open Blueprint</button>
            </div>
            <div class="sub">${i.progress.done}/${i.progress.total} steps done</div>
          </div>
        `).join("")}</div>` : `<div class="sub">Nothing marked <strong>In Progress</strong> yet — pick 1 Quick Win below!</div>`}
      </div>

      <div class="mb-16">
        <h3 style="margin:0 0 8px;font-size:15.5px;">2. Top Quick Wins to Knock Out This Week</h3>
        <div class="stack">
          ${quickWins.map((i) => `
            <div class="ref-card">
              <div class="row-between">
                <div>
                  <strong>${esc(i.title)}</strong>
                  <div class="sub">Diff ${i.difficulty_score}/10 · Personal ${i.usefulness_score}/10 · ${esc(i.est_time)}</div>
                </div>
                <div class="btn-row">
                  <button class="chip-btn" data-wr-set="${i.id}:in_progress">Start Now</button>
                  <button class="chip-btn" data-wr-open="${i.id}">Inspect</button>
                </div>
              </div>
            </div>
          `).join("")}
        </div>
      </div>

      <div class="mb-16">
        <h3 style="margin:0 0 8px;font-size:15.5px;">3. Inbox Triage (Keep or Park)</h3>
        ${inboxOld.length ? `<div class="stack">${inboxOld.map((i) => `
          <div class="ref-card">
            <div class="row-between">
              <div>
                <strong>${esc(i.title)}</strong>
                <div class="sub">${esc(i.category)} · Diff ${i.difficulty_score}/10</div>
              </div>
              <div class="btn-row">
                <button class="chip-btn" data-wr-set="${i.id}:next_up">Next Up</button>
                <button class="chip-btn" data-wr-set="${i.id}:parked">Park</button>
              </div>
            </div>
          </div>
        `).join("")}</div>` : `<div class="sub">Inbox zero — nice!</div>`}
      </div>

      <div>
        <div class="row-between" style="margin-bottom:8px;">
          <h3 style="margin:0;font-size:15.5px;">4. Stale &amp; Low-ROI Cleanup (${cleanupCandidates.length})</h3>
          <span class="sub">Inbox &gt;14d old or parked with Industry ≤2 &amp; Usefulness ≤5</span>
        </div>
        ${cleanupCandidates.length ? `<div class="stack">${cleanupCandidates.map(({ idea: i, reason }) => `
          <div class="ref-card cleanup-card">
            <div class="row-between">
              <div style="min-width:0;">
                <strong>${esc(i.title)}</strong>
                <div class="btn-row" style="gap:5px;margin-top:4px;">
                  <span class="badge amber">${esc(reason)}</span>
                  <span class="badge">${esc(i.category)}</span>
                  <span class="badge">${esc(STATUS_LABELS[i.status] || i.status)}</span>
                </div>
              </div>
              <div class="btn-row" style="flex-shrink:0;">
                <button class="chip-btn" data-wr-set="${i.id}:next_up">Next Up</button>
                <button class="chip-btn" data-wr-set="${i.id}:parked" ${i.status === "parked" ? "disabled" : ""}>Park</button>
                <button class="danger-btn" style="padding:5px 10px;font-size:12.5px;" data-wr-delete="${i.id}">Delete</button>
              </div>
            </div>
          </div>
        `).join("")}</div>` : `<div class="sub">No stale inbox items (&gt;14d) or low-ROI parked candidates right now — your Atlas is tidy!</div>`}
      </div>
    `;
    document.getElementById("bpFoot").innerHTML = `<button class="primary-btn" id="wrCloseBtn">Done Reviewing</button>`;
    body.scrollTop = 0;
    document.getElementById("roadmapModal").classList.remove("hidden");
    document.getElementById("wrCloseBtn").onclick = () => {
      document.getElementById("bpReanalyzeBtn").classList.remove("hidden");
      closeRoadmapModal();
    };
    body.querySelectorAll("[data-wr-open]").forEach((btn) => {
      btn.onclick = () => {
        document.getElementById("bpReanalyzeBtn").classList.remove("hidden");
        openRoadmapModal(Number(btn.dataset.wrOpen));
      };
    });
    body.querySelectorAll("[data-wr-set]").forEach((btn) => {
      btn.onclick = async () => {
        const [id, st] = btn.dataset.wrSet.split(":");
        try {
          const res = await api(`/api/ideas/${id}`, { method: "PUT", body: JSON.stringify({ status: st }) });
          replaceIdeaInState(res.idea);
          toast(`Updated to ${STATUS_LABELS[st] || st}`);
          openWeeklyReviewModal();
          renderExplore();
        } catch (err) {
          toast(err.message);
        }
      };
    }
    const gFirst = document.getElementById("guideOpenFirstBtn");
    if (gFirst) {
      gFirst.onclick = () => {
        if (list.length) openRoadmapModal(list[0].id);
        else document.getElementById("exploreContent")?.scrollIntoView({ behavior: "smooth" });
      };
    }
    el.querySelectorAll("[data-guide-go]").forEach((btn) => {
      btn.onclick = () => switchView(btn.dataset.guideGo);
    }););
    body.querySelectorAll("[data-wr-delete]").forEach((btn) => {
      btn.onclick = async () => {
        const iid = Number(btn.dataset.wrDelete);
        const target = state.ideas.find((x) => x.id === iid);
        if (!target) return;
        if (!confirm(`Delete "${target.title}"?`)) return;
        btn.disabled = true;
        try {
          await api(`/api/ideas/${iid}`, { method: "DELETE" });
          await loadBootstrap();
          toast("Idea deleted");
          openWeeklyReviewModal();
          renderExplore();
        } catch (err) {
          btn.disabled = false;
          toast(err.message || "Failed to delete idea");
        }
      };
    });
  }

  function renderBlueprintEditorHtml() {
    const d = state.bpEditDraft;
    if (!d) return "";
    return `
      <div class="bp-editor">
        <div class="row-between mb-12">
          <strong>Edit Blueprint (Summary, Steps &amp; Links)</strong>
          <div class="btn-row">
            <button class="ghost-btn" id="cancelBpEditBtn">Cancel</button>
            <button class="primary-btn green" id="saveBpEditBtn">Save Blueprint Changes ✓</button>
          </div>
        </div>

        <div class="grid-2 mb-12">
          <div>
            <label class="sub">Summary</label>
            <textarea class="textarea" id="edBpSummary" style="min-height:66px;">${esc(d.summary)}</textarea>
          </div>
          <div class="stack" style="gap:8px;">
            <div>
              <label class="sub">Estimated Time</label>
              <input class="input" id="edBpTime" value="${esc(d.est_time)}" />
            </div>
            <div>
              <label class="sub">First 15-Minute Starter</label>
              <input class="input" id="edBpFirst15" value="${esc(d.first_15_min)}" />
            </div>
            <div>
              <label class="sub">Linked Local Folder (Optional, Read-Only Status Check)</label>
              <input class="input" id="edBpLocalPath" value="${esc(d.local_path || "")}" placeholder="e.g. C:\\path\\to\\your-project" />
            </div>
          </div>
        </div>

        <div class="grid-2 mb-12">
          <div>
            <label class="sub">Recommended Stack / Tools (comma or newline separated)</label>
            <textarea class="textarea" id="edBpStack" style="min-height:66px;" placeholder="Python, SQLite, FastAPI">${esc((d.recommended_stack || []).join(", "))}</textarea>
          </div>
          <div>
            <label class="sub">Common Pitfalls (one per line)</label>
            <textarea class="textarea" id="edBpPitfalls" style="min-height:66px;" placeholder="Scope creep before Phase 1&#10;Skipping error handling">${esc((d.pitfalls || []).join("\n"))}</textarea>
          </div>
        </div>

        <div class="mb-12">
          <label class="sub">Definition of Done (Stop-Line)</label>
          <textarea class="textarea" id="edBpDod" style="min-height:54px;" placeholder="Clear stop-line for when v1 is complete…">${esc(d.definition_of_done || "")}</textarea>
        </div>

        <div class="mb-12">
          <strong style="font-size:13.5px;display:block;margin-bottom:8px;">Roadmap Phases &amp; Steps</strong>
          ${d.phases.map((ph, pi) => `
            <div class="bp-edit-phase">
              <div class="row-between">
                <strong>Phase ${ph.phase_num}: ${esc(ph.title)}</strong>
                <span class="sub">${(ph.steps || []).length} steps</span>
              </div>
              ${(ph.steps || []).map((st, si) => `
                <div class="bp-edit-row">
                  <input class="input" data-ed-step-p="${pi}" data-ed-step-s="${si}" value="${esc(st.text)}" />
                  <button class="icon-btn" type="button" data-del-step-p="${pi}" data-del-step-s="${si}" aria-label="Delete step" title="Delete step">✕</button>
                </div>
              `).join("")}
              <div class="bp-edit-row">
                <input class="input" id="addStepInput-${pi}" placeholder="Add a new step to Phase ${ph.phase_num}…" />
                <button class="ghost-btn" type="button" data-add-step-p="${pi}">+ Add Step</button>
              </div>
            </div>
          `).join("")}
        </div>

        <div class="grid-2">
          <div class="bp-edit-phase">
            <strong style="font-size:13px;">Similar Projects</strong>
            ${d.similar_projects.map((sp, idx) => `
              <div class="bp-edit-row" style="justify-content:space-between;">
                <span class="sub" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><strong>${esc(sp.name)}</strong> ${sp.url ? `(${esc(sp.url)})` : ""}</span>
                <button class="icon-btn" type="button" data-del-sim="${idx}" aria-label="Remove project" title="Remove project">✕</button>
              </div>
            `).join("")}
            <div class="stack mt-12" style="gap:6px;">
              <input class="input" id="addSimName" placeholder="Project name" />
              <input class="input" id="addSimUrl" placeholder="https://github.com/..." />
              <input class="input" id="addSimTakeaway" placeholder="Takeaway / what to study" />
              <button class="ghost-btn" type="button" id="addSimBtn">+ Add Similar Project</button>
            </div>
          </div>

          <div class="bp-edit-phase">
            <strong style="font-size:13px;">Learning Resources &amp; Docs</strong>
            ${d.learning_resources.map((lr, idx) => `
              <div class="bp-edit-row" style="justify-content:space-between;">
                <span class="sub" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><strong>${esc(lr.title)}</strong> ${lr.url ? `(${esc(lr.url)})` : ""}</span>
                <button class="icon-btn" type="button" data-del-res="${idx}" aria-label="Remove resource" title="Remove resource">✕</button>
              </div>
            `).join("")}
            <div class="stack mt-12" style="gap:6px;">
              <input class="input" id="addResTitle" placeholder="Course or doc title" />
              <input class="input" id="addResProvider" placeholder="Provider (e.g. MDN, MIT OCW)" />
              <input class="input" id="addResUrl" placeholder="https://..." />
              <input class="input" id="addResWhy" placeholder="Why it helps" />
              <button class="ghost-btn" type="button" id="addResBtn">+ Add Learning Resource</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderRoadmapModal() {
    const idea = state.ideas.find((x) => x.id === state.activeIdeaId);
    if (!idea) return;
    const rm = idea.roadmap || {};
    const col = CAT_COLORS[idea.category] || "var(--accent)";
    const body = document.getElementById("bpBody");
    const preserveScroll = state.lastRenderedIdeaId === idea.id;
    const prevScrollTop = preserveScroll ? body.scrollTop : 0;
    state.lastRenderedIdeaId = idea.id;

    const related = getRelatedIdeas(idea);

    document.getElementById("bpTitle").textContent = idea.title;
    document.getElementById("bpMetaBadges").innerHTML = `
      ${catBadgeHtml(idea.category)}
      <span class="badge">${esc(idea.item_type)}</span>
      ${sourceBadge(idea.analysis_source)}
      <span class="badge">${idea.progress.done}/${idea.progress.total} steps (${idea.progress.pct}%)</span>
    `;

    const bpVariant = localStorage.getItem("iat_bp_variant") || "deep";
    const variantBarHtml = `
      <div class="bp-variant-bar">
        <span class="sub" style="font-weight:700;text-transform:uppercase;letter-spacing:0.04em;font-size:11.5px;">Layout</span>
        <div class="btn-row" style="gap:5px;">
          <button type="button" class="bp-var-btn ${bpVariant === "deep" ? "active" : ""}" data-bpv="deep">Full</button>
          <button type="button" class="bp-var-btn ${bpVariant === "action" ? "active" : ""}" data-bpv="action">Focus</button>
          <button type="button" class="bp-var-btn ${bpVariant === "split" ? "active" : ""}" data-bpv="split">Split</button>
        </div>
      </div>
    `;

    const repoSlotHtml = idea.local_path
      ? `<div class="repo-status-strip" id="bpRepoStatus"><span>Checking linked folder <code>${esc(idea.local_path)}</code>…</span></div>`
      : "";

    const first15Html = `
      <div class="bp-first15">
        <h4>⚡ Do This First (15-Minute Zero-Friction Starter)</h4>
        <div style="font-size:14.5px;font-weight:600;">${fmtInline(rm.first_15_min || "")}</div>
      </div>
    `;

    const scoreCardsHtml = `
      <div class="${bpVariant === "split" ? "stack" : "grid-2 mb-16"}">
        <div class="card" style="background:var(--surface-2);padding:14px 16px;">
          <div class="row-between">
            <strong>1. Difficulty &amp; Entry Bar</strong>
            <span class="badge" style="color:${scoreColor(idea.difficulty_score, true)}">${idea.difficulty_score}/10 · ${esc(idea.entry_level)}</span>
          </div>
          <div class="sub" style="margin-top:4px;">Estimated time: <strong>${esc(idea.est_time)}</strong></div>
          <p class="sub" style="margin-top:8px;color:var(--text);">${fmtInline(idea.difficulty_rationale)}</p>
        </div>

        <div class="card" style="background:var(--surface-2);padding:14px 16px;">
          <div class="row-between">
            <strong>2. Usefulness &amp; Industry Reality Check</strong>
            <span class="badge green">${esc(idea.relevancy_verdict)}</span>
          </div>
          <div class="sub" style="margin-top:4px;">Personal Value: <strong>${idea.usefulness_score}/10</strong> · Industry Relevancy: <strong>${idea.industry_relevancy_score}/10</strong></div>
          <p class="sub" style="margin-top:8px;color:var(--text);">${fmtInline(idea.relevancy_rationale)}</p>
        </div>
      </div>
    `;

    const skillsHtml = `
      <div class="mb-16">
        <h3 style="margin:0 0 8px;font-size:15.5px;">Specific Technical Skills Required</h3>
        <div class="${bpVariant === "split" ? "stack" : "grid-2"}">
          ${(idea.skills || []).map((s) => `
            <div class="ref-card">
              <div class="row-between">
                <strong>${esc(s.name)}</strong>
                <span class="badge ${s.level === "core" ? "blue" : ""}">${s.level === "core" ? "Core Skill" : "Helpful"}</span>
              </div>
              ${s.detail ? `<div class="skill-detail-line">${esc(s.detail)}</div>` : ""}
              <div class="sub">${fmtInline(s.why)}</div>
            </div>
          `).join("")}
        </div>
      </div>
    `;

    const synergyHtml = related.length ? `
      <div class="mb-16">
        <h3 style="margin:0 0 8px;font-size:15.5px;">Synergy — Unlocks / Shares Core Skills With</h3>
        <div class="${bpVariant === "split" ? "stack" : "synergy-grid"}">
          ${related.map((rel) => `
            <button type="button" class="synergy-chip" data-open-related="${rel.id}">
              <strong style="font-size:13px;line-height:1.3;">${esc(rel.title)} →</strong>
              <div class="btn-row" style="gap:4px;">
                ${rel.shared_skills.map((sk) => `<span class="badge blue">${esc(sk)}</span>`).join("")}
              </div>
            </button>
          `).join("")}
        </div>
      </div>
    ` : "";

    const stackHtml = (rm.recommended_stack || []).length ? `
      <div class="mb-16">
        <h3 style="margin:0 0 8px;font-size:15.5px;">Recommended Tools / Hardware Stack</h3>
        <div class="btn-row">${rm.recommended_stack.map((t) => `<span class="badge purple">${fmtInline(t)}</span>`).join("")}</div>
      </div>
    ` : "";

    const phasesHtml = `
      <div class="mb-16">
        <div class="row-between mb-12">
          <h3 style="margin:0;font-size:16px;">3. Step-by-Step Roadmap (Check Off As You Go)</h3>
          <span class="badge green">${idea.progress.done}/${idea.progress.total} complete</span>
        </div>
        <div class="phase-timeline">
          ${(rm.phases || []).map((ph) => `
            <div class="phase-card">
              <div class="row-between">
                <strong>Phase ${ph.phase_num}: ${fmtInline(ph.title)}</strong>
                <span class="badge">${esc(ph.duration || "")}</span>
              </div>
              <div class="sub" style="margin:4px 0 8px;">${fmtInline(ph.goal || "")} · <strong>Deliverable:</strong> ${fmtInline(ph.deliverable || "")}</div>
              <div>
                ${(ph.steps || []).map((st) => `
                  <label class="phase-step ${st.done ? "done" : ""}">
                    <input type="checkbox" data-step-id="${esc(st.id)}" ${st.done ? "checked" : ""} />
                    <span>${fmtInline(st.text)}</span>
                  </label>
                `).join("")}
              </div>
            </div>
          `).join("")}
        </div>
      </div>
    `;

    const refsHtml = `
      ${(rm.similar_projects || []).length ? `
        <div class="mb-16">
          <h3 style="margin:0 0 8px;font-size:15.5px;">Similar Public &amp; Open-Source Projects (Study Before Building)</h3>
          <div class="grid-2">
            ${rm.similar_projects.map((sp) => {
              const safeHref = safeUrl(sp.url);
              return `
              <div class="ref-card">
                <div class="row-between">
                  ${safeHref ? `<a href="${esc(safeHref)}" target="_blank" rel="noopener noreferrer"><strong>${fmtInline(sp.name)} ↗</strong></a>` : `<strong>${fmtInline(sp.name)}</strong>`}
                  <span class="badge green">${esc(sp.kind || "Open Source")}</span>
                </div>
                <div class="sub">${fmtInline(sp.takeaway || "")}</div>
              </div>`;
            }).join("")}
          </div>
        </div>
      ` : ""}

      ${(rm.learning_resources || []).length ? `
        <div class="mb-16">
          <h3 style="margin:0 0 8px;font-size:15.5px;">Courses, MIT Guides &amp; Official Docs</h3>
          <div class="grid-2">
            ${rm.learning_resources.map((lr) => {
              const safeHref = safeUrl(lr.url);
              return `
              <div class="ref-card">
                <div class="row-between">
                  ${safeHref ? `<a href="${esc(safeHref)}" target="_blank" rel="noopener noreferrer"><strong>${fmtInline(lr.title)} ↗</strong></a>` : `<strong>${fmtInline(lr.title)}</strong>`}
                  <span class="badge blue">${esc(lr.provider || lr.kind || "Guide")}</span>
                </div>
                <div class="sub">${fmtInline(lr.why || "")}</div>
              </div>`;
            }).join("")}
          </div>
        </div>
      ` : ""}

      <div class="grid-2 mb-16">
        <div class="pitfall-box">
          <strong style="color:var(--red);">Common Traps to Avoid</strong>
          <ul style="margin:6px 0 0;padding-left:18px;font-size:13px;">
            ${(rm.pitfalls || []).map((p) => `<li style="margin-bottom:4px;">${fmtInline(p)}</li>`).join("")}
          </ul>
        </div>
        <div class="ref-card">
          <strong>Definition of Done (Stop-Line)</strong>
          <div class="sub" style="color:var(--text);margin-top:4px;">${fmtInline(rm.definition_of_done || "")}</div>
        </div>
      </div>
    `;

    const cachedNotes = state.ideaNotesCache[idea.id];
    const noteCountDisplay = cachedNotes ? cachedNotes.length : Number(idea.notes_count || 0);
    const notesHtml = `
      <div class="stack" style="gap:12px;">
        <div>
          <label class="sub" style="display:block;margin-bottom:5px;"><strong>Summary Note</strong> (auto-saved on blur · included when re-analyzing or comparing)</label>
          <textarea class="textarea" id="bpNotes" style="min-height:76px;" placeholder="Jot core direction, constraints, or links here…">${esc(idea.user_notes || "")}</textarea>
        </div>

        <div class="notes-log-box">
          <div class="row-between mb-8">
            <strong style="font-size:13.5px;">Research &amp; Progress Note Log <span class="badge" id="ideaNoteCountBadge">${noteCountDisplay}</span></strong>
            <span class="sub">Every entry here is read by the LLM on Re-Analyze &amp; Compare Lab</span>
          </div>
          <div class="note-compose-row">
            <select class="select" id="newNoteType" style="width:130px;flex-shrink:0;" aria-label="Note type">
              <option value="note">Note</option>
              <option value="research">Research</option>
              <option value="decision">Decision</option>
              <option value="question">Question</option>
              <option value="update">Update</option>
            </select>
            <textarea class="textarea note-compose-input" id="newNoteInput" rows="2" placeholder="Append a research finding, link, blocker, or decision… (Ctrl+Enter to add)"></textarea>
            <button class="primary-btn" id="addIdeaNoteBtn" type="button">Add Note</button>
          </div>
          <div class="note-log-list" id="ideaNoteLogList">
            ${cachedNotes
              ? renderNoteLogItemsHtml(cachedNotes)
              : `<div class="sub" style="padding:8px 2px;">Loading notes…</div>`}
          </div>
        </div>
      </div>
    `;

    let mainVariantContent = "";
    if (bpVariant === "action") {
      const nextSteps = [];
      for (const ph of rm.phases || []) {
        for (const st of ph.steps || []) {
          if (!st.done && nextSteps.length < 3) nextSteps.push({ phase: ph.phase_num, ...st });
        }
      }
      const topRef = (rm.similar_projects || [])[0] || (rm.learning_resources || [])[0] || null;
      mainVariantContent = `
        <p style="font-size:15px;margin:0 0 12px;">${fmtInline(idea.summary)}</p>
        ${first15Html}
        <div class="phase-card mb-16">
          <div class="row-between mb-12">
            <strong>Next ${nextSteps.length} Unchecked Step${nextSteps.length === 1 ? "" : "s"}</strong>
            <span class="badge green">${idea.progress.done}/${idea.progress.total} done</span>
          </div>
          ${nextSteps.length ? nextSteps.map((st) => `
            <label class="phase-step">
              <input type="checkbox" data-step-id="${esc(st.id)}" />
              <span><span class="badge">P${st.phase}</span> ${fmtInline(st.text)}</span>
            </label>
          `).join("") : `<div class="sub">All steps completed — mark Done when ready!</div>`}
        </div>
        ${topRef ? (() => {
          const safeHref = safeUrl(topRef.url);
          return `
          <div class="ref-card mb-16">
            <span class="sub" style="font-weight:700;">TOP REFERENCE TO OPEN</span>
            ${safeHref ? `<a href="${esc(safeHref)}" target="_blank" rel="noopener noreferrer"><strong>${fmtInline(topRef.name || topRef.title)} ↗</strong></a>` : `<strong>${fmtInline(topRef.name || topRef.title)}</strong>`}
            <div class="sub">${fmtInline(topRef.takeaway || topRef.why || "")}</div>
          </div>`;
        })() : ""}
        ${notesHtml}
        <div class="mt-12">
          <button type="button" class="ghost-btn" id="expandFromActionBtn">Switch to Full view for complete research →</button>
        </div>
      `;
    } else if (bpVariant === "split") {
      mainVariantContent = `
        <p style="font-size:15px;margin:0 0 12px;">${fmtInline(idea.summary)}</p>
        <div class="bp-split-layout">
          <div class="bp-split-side">
            ${first15Html}
            ${scoreCardsHtml}
            ${skillsHtml}
            ${synergyHtml}
          </div>
          <div>
            ${stackHtml}
            ${phasesHtml}
            ${refsHtml}
            ${notesHtml}
          </div>
        </div>
      `;
    } else {
      mainVariantContent = `
        <p style="font-size:15px;margin:0 0 14px;">${fmtInline(idea.summary)}</p>
        ${first15Html}
        ${scoreCardsHtml}
        ${skillsHtml}
        ${synergyHtml}
        ${stackHtml}
        ${phasesHtml}
        ${refsHtml}
        ${notesHtml}
      `;
    }

    body.innerHTML = `
      ${variantBarHtml}
      <div class="row-between mb-12">
        <div class="btn-row">
          <select class="select" id="bpStatusSel" style="width:auto;">
            ${Object.entries(STATUS_LABELS).map(([k, v]) => `<option value="${k}" ${idea.status === k ? "selected" : ""}>Status: ${v}</option>`).join("")}
          </select>
          <button class="chip-btn ${idea.pinned ? "active" : ""}" id="bpPinBtn">${idea.pinned ? "★ Pinned" : "☆ Pin to Top"}</button>
          <button class="chip-btn" id="bpToggleRawBtn">${state.showRawInModal ? "Hide Original Messy Note" : "Show Original Messy Note"}</button>
          <button class="chip-btn ${state.showScoreEdit ? "active" : ""}" id="bpEditScoresBtn">${state.showScoreEdit ? "Close Score Override" : "Adjust Scores / Category"}</button>
          <button class="chip-btn ${state.showBlueprintEdit ? "active" : ""}" id="bpEditBlueprintBtn">${state.showBlueprintEdit ? "Close Blueprint Editor" : "Edit Blueprint (Steps & Links)"}</button>
        </div>
      </div>

      ${repoSlotHtml}
      ${state.showRawInModal ? `<div class="raw-box"><strong>Original Raw Note (Verbatim):</strong>\n${esc(idea.original_text)}</div>` : ""}

      ${state.showScoreEdit ? `
        <div class="card mb-16" style="background:var(--surface-2);">
          <div class="grid-2 mb-12">
            <div><label class="sub">Category</label>
              <select class="select" id="ovCat">${state.categories.map((c) => `<option value="${esc(c)}" ${c === idea.category ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
            </div>
            <div><label class="sub">Title</label><input class="input" id="ovTitle" value="${esc(idea.title)}" /></div>
          </div>
          <div class="grid-4 mb-12" style="grid-template-columns:repeat(3,1fr);">
            <div><label class="sub">Difficulty (1–10)</label><input class="input" type="number" min="1" max="10" id="ovDiff" value="${idea.difficulty_score}" /></div>
            <div><label class="sub">Personal Usefulness (1–10)</label><input class="input" type="number" min="1" max="10" id="ovUse" value="${idea.usefulness_score}" /></div>
            <div><label class="sub">Industry Relevancy (1–10)</label><input class="input" type="number" min="1" max="10" id="ovInd" value="${idea.industry_relevancy_score}" /></div>
          </div>
          <button class="primary-btn" id="saveOverrideBtn">Save Adjustments</button>
        </div>
      ` : ""}

      ${state.showBlueprintEdit ? renderBlueprintEditorHtml() : ""}
      ${mainVariantContent}
    `;

    // Wire variant switcher & Action Card expand button (preserve unsaved Blueprint editor draft)
    body.querySelectorAll("[data-bpv]").forEach((btn) => {
      btn.onclick = () => {
        if (state.showBlueprintEdit) syncBlueprintDraftFromDom(body);
        localStorage.setItem("iat_bp_variant", btn.dataset.bpv);
        renderRoadmapModal();
      };
    });
    const expAction = document.getElementById("expandFromActionBtn");
    if (expAction) {
      expAction.onclick = () => {
        if (state.showBlueprintEdit) syncBlueprintDraftFromDom(body);
        localStorage.setItem("iat_bp_variant", "deep");
        renderRoadmapModal();
      };
    }

    // Load live read-only local folder & git status if linked (works across Deep, Action & Split variations)
    if (idea.local_path) {
      api(`/api/ideas/${idea.id}/repo-status`)
        .then((rs) => {
          const el = document.getElementById("bpRepoStatus");
          if (!el || state.activeIdeaId !== idea.id) return;
          if (rs.exists) {
            el.classList.add("ok");
            const git = rs.git || {};
            let gitBadgesHtml = "";
            let commitsHtml = "";
            if (git.is_repo) {
              if (git.git_available === false) {
                gitBadgesHtml = `<span class="badge">git repo</span>`;
              } else {
                const branch = git.branch || "HEAD";
                const dirty = Number(git.dirty_count || 0);
                gitBadgesHtml = `
                  <span class="badge purple" title="Git branch">⎇ ${esc(branch)}</span>
                  <span class="badge ${dirty === 0 ? "green" : "amber"}">${dirty === 0 ? "clean" : `${dirty} modified`}</span>
                `;
                const commits = git.commits || [];
                if (commits.length) {
                  commitsHtml = `
                    <details class="repo-commits-details">
                      <summary>Recent Commits (${commits.length})</summary>
                      <div class="repo-commit-list">
                        ${commits.map((c) => `
                          <div class="repo-commit-row">
                            <code>${esc(c.hash)}</code>
                            <span class="sub" style="flex-shrink:0;">${esc(c.date)}</span>
                            <span class="repo-commit-subject" title="${esc(c.subject)}">${esc(c.subject)}</span>
                          </div>
                        `).join("")}
                      </div>
                    </details>
                  `;
                }
              }
            }
            el.innerHTML = `
              <div class="repo-status-top">
                <span><strong>✓ Local Folder Linked:</strong> <code>${esc(rs.path)}</code></span>
                <span class="btn-row" style="gap:5px;">
                  ${gitBadgesHtml}
                  <span class="badge green">${rs.files} files · ${rs.folders} folders</span>
                  ${rs.has_readme ? `<span class="badge blue">README ✓</span>` : ""}
                  ${rs.has_tests ? `<span class="badge blue">Tests ✓</span>` : ""}
                  <span class="sub">Updated ${esc(rs.last_modified)}</span>
                </span>
              </div>
              ${commitsHtml}
            `;
          } else {
            el.classList.add("missing");
            el.innerHTML = `<div class="repo-status-top"><span><strong>⚠ Linked folder not found:</strong> <code>${esc(idea.local_path)}</code></span><span class="sub">Update path in Edit Blueprint</span></div>`;
          }
        })
        .catch(() => {});
    }

    // Restore scroll position when re-rendering the same idea
    body.scrollTop = prevScrollTop;

    document.getElementById("bpFoot").innerHTML = `
      <div class="btn-row">
        <button class="danger-btn" id="bpDeleteBtn">Delete Idea</button>
        <button class="ghost-btn" id="bpCopySetupBtn" type="button" title="Copy README + PROJECT-BRIEF + ADR starter templates">Copy Setup Pack</button>
        <button class="ghost-btn" id="bpSendToLabBtn" type="button">Compare in Eval Lab →</button>
      </div>
      <button class="primary-btn" id="bpDoneCloseBtn">Close Blueprint</button>
    `;

    const copySetupBtn = document.getElementById("bpCopySetupBtn");
    if (copySetupBtn) {
      copySetupBtn.onclick = async () => {
        try {
          await copyTextToClipboard(buildProjectSetupPack(idea, state.ideaNotesCache[idea.id] || []));
          toast("Project Setup Pack copied (README + Brief + ADR)!");
        } catch {
          toast("Could not copy Setup Pack");
        }
      };
    }

    // Lazy-load timestamped note log for this idea without clobbering modal focus/drafts
    const noteListEl = document.getElementById("ideaNoteLogList");
    if (noteListEl && state.ideaNotesCache[idea.id]) {
      bindNoteLogHandlers(noteListEl, idea);
    }
    if (!state.ideaNotesCache[idea.id]) {
      api(`/api/ideas/${idea.id}/notes`)
        .then((res) => {
          state.ideaNotesCache[idea.id] = res.notes || [];
          idea.notes_count = state.ideaNotesCache[idea.id].length;
          if (state.activeIdeaId === idea.id) {
            refreshNoteLogDom(idea);
          }
        })
        .catch(() => {});
    }

    const addNoteBtn = document.getElementById("addIdeaNoteBtn");
    const newNoteInput = document.getElementById("newNoteInput");
    if (addNoteBtn && newNoteInput) {
      const submitNote = async () => {
        const content = newNoteInput.value.trim();
        const note_type = document.getElementById("newNoteType")?.value || "note";
        if (!content) return toast("Type a note first");
        addNoteBtn.disabled = true;
        try {
          const res = await api(`/api/ideas/${idea.id}/notes`, {
            method: "POST",
            body: JSON.stringify({ content, note_type }),
          });
          state.ideaNotesCache[idea.id] = res.notes || [];
          idea.notes_count = state.ideaNotesCache[idea.id].length;
          newNoteInput.value = "";
          refreshNoteLogDom(idea);
          if (state.view === "explore") renderExplore();
          toast("Note added");
        } catch (err) {
          toast(err.message || "Failed to add note");
        } finally {
          addNoteBtn.disabled = false;
        }
      };
      addNoteBtn.onclick = submitNote;
      newNoteInput.onkeydown = (e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          submitNote();
        }
      };
    }

    const sendLabBtn = document.getElementById("bpSendToLabBtn");
    if (sendLabBtn) {
      sendLabBtn.onclick = () => {
        state.wbSelectedIds.add(idea.id);
        closeRoadmapModal();
        switchView("workbench");
      };
    }

    // Wire Copy Agent Build Spec
    document.getElementById("bpCopySpecBtn").onclick = async () => {
      try {
        await copyTextToClipboard(buildAgentSpecMarkdown(idea));
        toast("Agent Build Spec copied to clipboard!");
      } catch (err) {
        toast("Could not copy to clipboard: " + (err.message || "permission denied"));
      }
    };

    // Wire Synergy links
    body.querySelectorAll("[data-open-related]").forEach((btn) => {
      btn.onclick = () => openRoadmapModal(Number(btn.dataset.openRelated));
    });

    // Wire modal controls (sync Blueprint draft before any re-render so edits aren't lost!)
    document.getElementById("bpStatusSel").onchange = async (e) => {
      if (state.showBlueprintEdit) syncBlueprintDraftFromDom(body);
      const prevStatus = idea.status;
      const ok = await updateActiveIdea({ status: e.target.value });
      if (ok) toast(`Marked as ${STATUS_LABELS[e.target.value]}`);
      else e.target.value = prevStatus;
    };
    document.getElementById("bpPinBtn").onclick = async () => {
      if (state.showBlueprintEdit) syncBlueprintDraftFromDom(body);
      await updateActiveIdea({ pinned: !idea.pinned });
    };
    document.getElementById("bpToggleRawBtn").onclick = () => {
      if (state.showBlueprintEdit) syncBlueprintDraftFromDom(body);
      state.showRawInModal = !state.showRawInModal;
      renderRoadmapModal();
    };
    document.getElementById("bpEditScoresBtn").onclick = () => {
      if (state.showBlueprintEdit) syncBlueprintDraftFromDom(body);
      state.showScoreEdit = !state.showScoreEdit;
      renderRoadmapModal();
    };
    document.getElementById("bpEditBlueprintBtn").onclick = () => {
      state.showBlueprintEdit = !state.showBlueprintEdit;
      if (state.showBlueprintEdit) {
        startBlueprintEditDraft(idea);
      } else {
        state.bpEditDraft = null;
      }
      renderRoadmapModal();
    };

    // Wire Score Override save
    const saveOv = document.getElementById("saveOverrideBtn");
    if (saveOv) {
      saveOv.onclick = async () => {
        const ok = await updateActiveIdea({
          title: document.getElementById("ovTitle").value.trim(),
          category: document.getElementById("ovCat").value,
          difficulty_score: Number(document.getElementById("ovDiff").value),
          usefulness_score: Number(document.getElementById("ovUse").value),
          industry_relevancy_score: Number(document.getElementById("ovInd").value),
        });
        if (ok) {
          state.showScoreEdit = false;
          renderRoadmapModal();
          toast("Adjustments saved");
        }
      };
    }

    // Wire Blueprint inline editor
    if (state.showBlueprintEdit && state.bpEditDraft) {
      const d = state.bpEditDraft;
      const cancelBtn = document.getElementById("cancelBpEditBtn");
      if (cancelBtn) {
        cancelBtn.onclick = () => {
          state.showBlueprintEdit = false;
          state.bpEditDraft = null;
          renderRoadmapModal();
        };
      }
      body.querySelectorAll("[data-del-step-p][data-del-step-s]").forEach((btn) => {
        btn.onclick = () => {
          syncBlueprintDraftFromDom(body);
          const pi = Number(btn.dataset.delStepP);
          const si = Number(btn.dataset.delStepS);
          d.phases[pi].steps.splice(si, 1);
          renderRoadmapModal();
        };
      });
      body.querySelectorAll("[data-add-step-p]").forEach((btn) => {
        btn.onclick = () => {
          syncBlueprintDraftFromDom(body);
          const pi = Number(btn.dataset.addStepP);
          const inp = document.getElementById(`addStepInput-${pi}`);
          const text = (inp?.value || "").trim();
          if (!text) return toast("Type step text first");
          const steps = d.phases[pi].steps || (d.phases[pi].steps = []);
          steps.push({ id: `p${pi + 1}s${Date.now() % 100000}`, text, done: false });
          renderRoadmapModal();
        };
      });
      body.querySelectorAll("[data-del-sim]").forEach((btn) => {
        btn.onclick = () => {
          syncBlueprintDraftFromDom(body);
          d.similar_projects.splice(Number(btn.dataset.delSim), 1);
          renderRoadmapModal();
        };
      });
      const addSimBtn = document.getElementById("addSimBtn");
      if (addSimBtn) {
        addSimBtn.onclick = () => {
          syncBlueprintDraftFromDom(body);
          const name = document.getElementById("addSimName").value.trim();
          const url = document.getElementById("addSimUrl").value.trim();
          const takeaway = document.getElementById("addSimTakeaway").value.trim();
          if (!name) return toast("Enter a project name first");
          d.similar_projects.push({ name, kind: "Open Source", url, takeaway });
          renderRoadmapModal();
        };
      }
      body.querySelectorAll("[data-del-res]").forEach((btn) => {
        btn.onclick = () => {
          syncBlueprintDraftFromDom(body);
          d.learning_resources.splice(Number(btn.dataset.delRes), 1);
          renderRoadmapModal();
        };
      });
      const addResBtn = document.getElementById("addResBtn");
      if (addResBtn) {
        addResBtn.onclick = () => {
          syncBlueprintDraftFromDom(body);
          const title = document.getElementById("addResTitle").value.trim();
          const provider = document.getElementById("addResProvider").value.trim() || "Docs";
          const url = document.getElementById("addResUrl").value.trim();
          const why = document.getElementById("addResWhy").value.trim();
          if (!title) return toast("Enter a resource title first");
          d.learning_resources.push({ title, provider, kind: "Guide", url, why });
          renderRoadmapModal();
        };
      }
      const saveBpBtn = document.getElementById("saveBpEditBtn");
      if (saveBpBtn) {
        saveBpBtn.onclick = async () => {
          syncBlueprintDraftFromDom(body);
          saveBpBtn.disabled = true;
          saveBpBtn.textContent = "Saving…";
          const ok = await updateActiveIdea({
            summary: d.summary.trim() || idea.summary,
            est_time: d.est_time.trim() || idea.est_time,
            local_path: (d.local_path || "").trim(),
            roadmap: {
              first_15_min: d.first_15_min.trim(),
              recommended_stack: d.recommended_stack,
              phases: d.phases,
              similar_projects: d.similar_projects,
              learning_resources: d.learning_resources,
              pitfalls: d.pitfalls,
              definition_of_done: (d.definition_of_done || "").trim(),
            },
          });
          if (ok) {
            state.showBlueprintEdit = false;
            state.bpEditDraft = null;
            renderRoadmapModal();
            toast("Blueprint changes saved!");
          } else {
            saveBpBtn.disabled = false;
            saveBpBtn.textContent = "Save Blueprint Changes ✓";
          }
        };
      }
    }

    // Wire roadmap step checkboxes (preserves scrollTop and unsaved Blueprint draft!)
    body.querySelectorAll("[data-step-id]").forEach((cb) => {
      cb.onchange = async () => {
        if (state.showBlueprintEdit) syncBlueprintDraftFromDom(body);
        const ok = await updateActiveIdea({ toggle_step_id: cb.dataset.stepId, done: cb.checked });
        if (!ok) cb.checked = !cb.checked;
      };
    });

    document.getElementById("bpNotes").onblur = async (e) => {
      if (e.target.value !== (idea.user_notes || "")) {
        const ok = await updateActiveIdea({ user_notes: e.target.value });
        if (ok) toast("Notes saved");
      }
    };

    document.getElementById("bpReanalyzeBtn").onclick = async () => {
      if (!confirm("Re-analyze this idea with AI? Your checked-off steps, status, and personal notes will be preserved.")) {
        return;
      }
      const btn = document.getElementById("bpReanalyzeBtn");
      btn.disabled = true;
      btn.textContent = "Analyzing…";
      try {
        const res = await api(`/api/ideas/${idea.id}/reanalyze`, {
          method: "POST",
          body: JSON.stringify({ provider: "auto" }),
        });
        replaceIdeaInState(res.idea);
        renderRoadmapModal();
        renderView();
        toast(res.notice || `Upgraded via ${res.provider_used.toUpperCase()}!`);
      } catch (err) {
        toast(err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = "Re-Analyze with AI";
      }
    };

    document.getElementById("bpDeleteBtn").onclick = async () => {
      if (!confirm(`Delete "${idea.title}"?`)) return;
      const delBtn = document.getElementById("bpDeleteBtn");
      delBtn.disabled = true;
      try {
        await api(`/api/ideas/${idea.id}`, { method: "DELETE" });
        delete state.ideaNotesCache[idea.id];
        state.wbSelectedIds.delete(idea.id);
        closeRoadmapModal(true);
        await loadBootstrap();
        renderView();
        toast("Idea deleted");
      } catch (err) {
        delBtn.disabled = false;
        toast(err.message || "Failed to delete idea");
      }
    };
    document.getElementById("bpDoneCloseBtn").onclick = () => closeRoadmapModal();
  }

  function renderNoteLogItemsHtml(notes) {
    if (!notes || !notes.length) {
      return `<div class="sub" style="padding:8px 2px;">No timestamped notes yet — add findings or open questions above as this idea evolves.</div>`;
    }
    const noteTypes = ["note", "research", "decision", "question", "update"];
    return notes.map((n) => {
      if (state.editingNoteId === n.id) {
        return `
          <div class="note-log-item" data-note-item="${n.id}">
            <div class="stack" style="gap:8px;">
              <div class="row-between" style="gap:8px;">
                <select class="select" data-edit-note-type="${n.id}" style="width:130px;flex-shrink:0;" aria-label="Edit note type">
                  ${noteTypes.map((t) => `<option value="${t}" ${n.note_type === t ? "selected" : ""}>${t.charAt(0).toUpperCase() + t.slice(1)}</option>`).join("")}
                </select>
                <span class="sub mono-meta">${esc(n.created_at)}</span>
              </div>
              <textarea class="textarea note-edit-input" rows="3" data-edit-note-text="${n.id}" placeholder="Update note… (Ctrl+Enter to save, Esc to cancel)">${esc(n.content)}</textarea>
              <div class="btn-row" style="justify-content:flex-end;gap:6px;">
                <button class="ghost-btn note-edit-btn" type="button" data-cancel-note="${n.id}">Cancel</button>
                <button class="primary-btn note-edit-btn" type="button" data-save-note="${n.id}">Save</button>
              </div>
            </div>
          </div>
        `;
      }
      return `
        <div class="note-log-item" data-note-item="${n.id}">
          <div class="row-between" style="gap:8px;">
            <div class="btn-row" style="gap:6px;">
              <span class="badge note-type-${esc(n.note_type)}">${esc(n.note_type)}</span>
              <span class="sub mono-meta">${esc(n.created_at)}</span>
            </div>
            <div class="btn-row" style="gap:5px;">
              <button class="chip-btn note-edit-btn" type="button" data-edit-note="${n.id}" aria-label="Edit note" title="Edit note">Edit</button>
              <button class="icon-btn note-del-btn" type="button" data-del-note="${n.id}" aria-label="Delete note" title="Delete note">✕</button>
            </div>
          </div>
          <div class="note-log-text">${fmtInline(n.content)}</div>
        </div>
      `;
    }).join("");
  }

  function refreshNoteLogDom(idea) {
    const listEl = document.getElementById("ideaNoteLogList");
    const countEl = document.getElementById("ideaNoteCountBadge");
    const notes = state.ideaNotesCache[idea.id] || [];
    if (countEl) countEl.textContent = notes.length;
    if (!listEl) return;
    listEl.innerHTML = renderNoteLogItemsHtml(notes);
    bindNoteLogHandlers(listEl, idea);
  }

  function bindNoteLogHandlers(container, idea) {
    const ideaId = idea.id;

    container.querySelectorAll("[data-edit-note]").forEach((btn) => {
      btn.onclick = () => {
        const nid = Number(btn.dataset.editNote);
        state.editingNoteId = nid;
        refreshNoteLogDom(idea);
        const ta = container.querySelector(`[data-edit-note-text="${nid}"]`);
        if (ta) {
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
        }
      };
    });

    container.querySelectorAll("[data-cancel-note]").forEach((btn) => {
      btn.onclick = () => {
        state.editingNoteId = null;
        refreshNoteLogDom(idea);
      };
    });

    const saveEditedNote = async (nid) => {
      const ta = container.querySelector(`[data-edit-note-text="${nid}"]`);
      const sel = container.querySelector(`[data-edit-note-type="${nid}"]`);
      const content = (ta?.value || "").trim();
      const note_type = sel?.value || "note";
      if (!content) return toast("Note content cannot be empty.");
      const saveBtn = container.querySelector(`[data-save-note="${nid}"]`);
      if (saveBtn) saveBtn.disabled = true;
      try {
        const res = await api(`/api/notes/${nid}`, {
          method: "PUT",
          body: JSON.stringify({ content, note_type }),
        });
        state.ideaNotesCache[ideaId] = res.notes || [];
        const liveIdea = state.ideas.find((x) => x.id === ideaId);
        if (liveIdea) liveIdea.notes_count = state.ideaNotesCache[ideaId].length;
        state.editingNoteId = null;
        refreshNoteLogDom(liveIdea || idea);
        toast("Note updated");
      } catch (err) {
        if (saveBtn) saveBtn.disabled = false;
        toast(err.message || "Failed to update note");
      }
    };

    container.querySelectorAll("[data-save-note]").forEach((btn) => {
      btn.onclick = () => saveEditedNote(Number(btn.dataset.saveNote));
    });

    container.querySelectorAll("[data-edit-note-text]").forEach((ta) => {
      ta.onkeydown = (e) => {
        const nid = Number(ta.dataset.editNoteText);
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          saveEditedNote(nid);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          state.editingNoteId = null;
          refreshNoteLogDom(idea);
        }
      };
    });

    container.querySelectorAll("[data-del-note]").forEach((btn) => {
      btn.onclick = async () => {
        const nid = Number(btn.dataset.delNote);
        const existingNotes = state.ideaNotesCache[ideaId] || [];
        const deletedNote = existingNotes.find((x) => x.id === nid);
        btn.disabled = true;
        try {
          await api(`/api/notes/${nid}`, { method: "DELETE" });
          const next = (state.ideaNotesCache[ideaId] || []).filter((x) => x.id !== nid);
          state.ideaNotesCache[ideaId] = next;
          if (state.editingNoteId === nid) state.editingNoteId = null;
          const liveIdea = state.ideas.find((x) => x.id === ideaId);
          if (liveIdea) liveIdea.notes_count = next.length;
          refreshNoteLogDom(liveIdea || idea);
          if (state.view === "explore") renderExplore();
          toast("Note removed", deletedNote ? {
            actionLabel: "Undo",
            duration: 6000,
            onAction: async () => {
              try {
                const res = await api(`/api/ideas/${ideaId}/notes`, {
                  method: "POST",
                  body: JSON.stringify({ content: deletedNote.content, note_type: deletedNote.note_type }),
                });
                state.ideaNotesCache[ideaId] = res.notes || [];
                const targetIdea = state.ideas.find((x) => x.id === ideaId);
                if (targetIdea) targetIdea.notes_count = state.ideaNotesCache[ideaId].length;
                if (state.activeIdeaId === ideaId && targetIdea) refreshNoteLogDom(targetIdea);
                if (state.view === "explore") renderExplore();
                toast("Note restored");
              } catch (err) {
                toast(err.message || "Could not restore note");
              }
            },
          } : {});
        } catch (err) {
          btn.disabled = false;
          toast(err.message || "Failed to delete note");
        }
      };
    });
  }

  function replaceIdeaInState(updated) {
    const idx = state.ideas.findIndex((x) => x.id === updated.id);
    if (idx >= 0) state.ideas[idx] = updated;
  }

  async function updateActiveIdea(patch) {
    try {
      const res = await api(`/api/ideas/${state.activeIdeaId}`, {
        method: "PUT",
        body: JSON.stringify(patch),
      });
      replaceIdeaInState(res.idea);
      renderRoadmapModal();
      if (state.view === "explore") renderExplore();
      return true;
    } catch (err) {
      toast(err.message || "Failed to save update");
      return false;
    }
  }

  /* ==================== BRAIN DUMP INBOX ==================== */
  function tokenizeForDup(text) {
    const raw = String(text || "").toLowerCase().match(/[a-z0-9]{3,}/g) || [];
    return new Set(raw.filter((t) => !DUP_STOPWORDS.has(t)));
  }

  function findFuzzyDuplicate(stagedIdea) {
    const toksA = tokenizeForDup(`${stagedIdea.title || ""} ${stagedIdea.original_text || ""}`);
    if (toksA.size < 2) return null;
    let best = null;
    for (const existing of state.ideas) {
      const toksB = tokenizeForDup(`${existing.title || ""} ${existing.original_text || ""}`);
      if (toksB.size < 2) continue;
      let shared = 0;
      for (const t of toksA) {
        if (toksB.has(t)) shared++;
      }
      if (shared < 2) continue;
      const ratio = shared / Math.min(toksA.size, toksB.size);
      if (ratio > 0.5 && (!best || ratio > best.ratio)) {
        best = { id: existing.id, title: existing.title, ratio, pct: Math.round(ratio * 100) };
      }
    }
    return best;
  }

  function mergeStagedIdeaUp(ideas, idx) {
    if (idx <= 0 || idx >= ideas.length) return;
    const prev = ideas[idx - 1];
    const curr = ideas[idx];
    prev.original_text = `${prev.original_text || ""}\n${curr.original_text || ""}`.trim();
    if (curr.summary && curr.summary !== prev.summary) {
      prev.summary = `${prev.summary || ""} ${curr.summary}`.trim();
    }
    prev.difficulty_score = Math.max(Number(prev.difficulty_score || 4), Number(curr.difficulty_score || 4));
    prev.usefulness_score = Math.max(Number(prev.usefulness_score || 6), Number(curr.usefulness_score || 6));
    prev.industry_relevancy_score = Math.max(Number(prev.industry_relevancy_score || 5), Number(curr.industry_relevancy_score || 5));

    const seenSk = new Set((prev.skills || []).map((s) => String(s.name || "").toLowerCase()));
    for (const sk of curr.skills || []) {
      const key = String(sk.name || "").toLowerCase();
      if (key && !seenSk.has(key)) {
        prev.skills = prev.skills || [];
        prev.skills.push(sk);
        seenSk.add(key);
      }
    }
    const pRm = prev.roadmap || (prev.roadmap = {});
    const cRm = curr.roadmap || {};
    pRm.recommended_stack = [...new Set([...(pRm.recommended_stack || []), ...(cRm.recommended_stack || [])])];
    pRm.pitfalls = [...new Set([...(pRm.pitfalls || []), ...(cRm.pitfalls || [])])];

    const seenProj = new Set((pRm.similar_projects || []).map((p) => String(p.name || "").toLowerCase()));
    for (const sp of cRm.similar_projects || []) {
      const key = String(sp.name || "").toLowerCase();
      if (key && !seenProj.has(key)) {
        pRm.similar_projects = pRm.similar_projects || [];
        pRm.similar_projects.push(sp);
        seenProj.add(key);
      }
    }
    const seenRes = new Set((pRm.learning_resources || []).map((r) => String(r.title || "").toLowerCase()));
    for (const lr of cRm.learning_resources || []) {
      const key = String(lr.title || "").toLowerCase();
      if (key && !seenRes.has(key)) {
        pRm.learning_resources = pRm.learning_resources || [];
        pRm.learning_resources.push(lr);
        seenRes.add(key);
      }
    }
    const prevPhases = Array.isArray(pRm.phases) ? pRm.phases : (pRm.phases = []);
    const seenStepTexts = new Set();
    for (const ph of prevPhases) {
      for (const st of ph.steps || []) {
        seenStepTexts.add(String(st.text || "").trim().toLowerCase());
      }
    }
    for (const ph of cRm.phases || []) {
      const newSteps = (ph.steps || []).filter((st) => {
        const txt = String(st.text || "").trim().toLowerCase();
        if (!txt || seenStepTexts.has(txt)) return false;
        seenStepTexts.add(txt);
        return true;
      });
      if (newSteps.length) {
        prevPhases.push({
          ...JSON.parse(JSON.stringify(ph)),
          phase_num: prevPhases.length + 1,
          steps: newSteps.map((st, sIdx) => ({
            ...st,
            id: `m${prevPhases.length + 1}s${sIdx + 1}_${Date.now() % 10000}`,
          })),
        });
      }
    }
    prevPhases.forEach((ph, i) => { ph.phase_num = i + 1; });
    ideas.splice(idx, 1);
  }

  function renderDump() {
    const el = document.getElementById("view-dump");
    const a = state.settings.api || {};
    const hasKey = a.openai_configured || a.gemini_configured;

    el.innerHTML = `
      <div class="card mb-16">
        <div class="row-between mb-12">
          <div>
            <strong>Drop Everything Here (Typos, Half-Thoughts &amp; Giant Lists Welcome)</strong>
            <div class="sub">Separate ideas with blank lines, bullets (-, *, •), or numbered lists — we'll split, clean, score &amp; attach real roadmaps.</div>
          </div>
          <button class="ghost-btn" id="loadSampleBtn">Load Example Messy Dump</button>
        </div>

        <textarea class="textarea mb-12" id="dumpTextarea" placeholder="Example:&#10;- build a tiny bluetooth knob that switches straight to my notes tab&#10;- learn rust or embedded systems over summer&#10;- fix desk cable mess and clean pc fans">${esc(state.dumpDraft || state.staged?.raw_text || "")}</textarea>

        <div class="row-between">
          <div class="row" style="flex-wrap:wrap;">
            <label class="sub">Engine:</label>
            <select class="select" id="dumpProviderSel" style="width:auto;">
              <option value="auto">Auto (${hasKey ? "Uses your configured GPT/Gemini key" : "Instant Offline Mode — no key needed"})</option>
              <option value="openai" ${a.openai_configured ? "" : "disabled"}>OpenAI GPT (${a.openai_configured ? a.openai_model : "Add key in Settings"})</option>
              <option value="gemini" ${a.gemini_configured ? "" : "disabled"}>Google Gemini (${a.gemini_configured ? a.gemini_model : "Add key in Settings"})</option>
              <option value="offline">Offline Instant Analyzer (Zero API Cost)</option>
            </select>
          </div>
          <button class="primary-btn green" id="runAnalyzeBtn" ${state.streaming ? "disabled" : ""}>${state.streaming ? "Analyzing batches…" : "Organize & Build Roadmaps →"}</button>
        </div>
      </div>

      <div id="streamProgressBox"></div>
      <div id="stagingArea"></div>
    `;

    document.getElementById("dumpTextarea").oninput = (e) => { state.dumpDraft = e.target.value; };
    document.getElementById("loadSampleBtn").onclick = () => {
      const inp = document.getElementById("dumpTextarea");
      if (inp.value.trim() && !confirm("Replace your current draft text with the example dump?")) return;
      const sample =
        "- build a tiny chrome extension that pauses youtube automatically when i switch tabs\n" +
        "- make a physical rotary knob with esp32 to scrub video timelines and control spotify volume\n" +
        "- organize my downloads folder and back up old photos to an external drive\n" +
        "- learn linear algebra + computer graphics shaders to build a small 3d physics toy";
      inp.value = sample;
      state.dumpDraft = sample;
    };

    document.getElementById("runAnalyzeBtn").onclick = async () => {
      const raw = document.getElementById("dumpTextarea").value.trim();
      if (!raw) return toast("Paste at least one messy idea first!");
      const btn = document.getElementById("runAnalyzeBtn");
      const providerChoice = document.getElementById("dumpProviderSel").value;
      btn.disabled = true;
      btn.textContent = "Analyzing batches…";
      state.streaming = true;
      state.streamProgress = {
        done: 0,
        total: 0,
        label: "Preparing batches…",
        ideasCount: 0,
        provider: "",
        errors: [],
      };
      renderStreamProgress();

      const handleEvent = (evt) => {
        if (!evt || !evt.event) return;
        if (evt.event === "start") {
          state.staged = {
            raw_text: raw,
            provider_used: evt.provider || providerChoice,
            model_used: evt.model || "",
            latency_ms: 0,
            notice: evt.notice || "",
            errors: [],
            ideas: [],
          };
          state.streamProgress = {
            done: 0,
            total: Number(evt.total_chunks || 1),
            label: `Analyzing batch 1 of ${evt.total_chunks || 1}… (0 ideas ready)`,
            ideasCount: 0,
            provider: evt.provider || providerChoice,
            errors: [],
          };
          renderStreamProgress();
          renderStagingArea();
        } else if (evt.event === "chunk") {
          const newIdeas = Array.isArray(evt.ideas) ? evt.ideas : [];
          if (!state.staged) {
            state.staged = { raw_text: raw, provider_used: providerChoice, model_used: "", latency_ms: 0, notice: "", errors: [], ideas: [] };
          }
          state.staged.ideas.push(...newIdeas);
          state.staged.latency_ms = Number(state.staged.latency_ms || 0) + Number(evt.latency_ms || 0);
          const doneCnt = Number(evt.index || 0) + 1;
          const totalCnt = Number(evt.total_chunks || state.streamProgress?.total || doneCnt);
          const ideaCnt = state.staged.ideas.length;
          state.streamProgress = {
            ...state.streamProgress,
            done: doneCnt,
            total: totalCnt,
            ideasCount: ideaCnt,
            label: doneCnt < totalCnt
              ? `Analyzing batch ${doneCnt + 1} of ${totalCnt}… (${ideaCnt} idea${ideaCnt === 1 ? "" : "s"} ready)`
              : `Finishing up… (${ideaCnt} idea${ideaCnt === 1 ? "" : "s"} ready)`,
          };
          renderStreamProgress();
          renderStagingArea();
        } else if (evt.event === "chunk_error") {
          const msg = `Batch ${Number(evt.index || 0) + 1}: ${evt.error || "Failed"}`;
          if (state.staged) {
            state.staged.errors = state.staged.errors || [];
            state.staged.errors.push(msg);
          }
          const doneCnt = Number(evt.index || 0) + 1;
          const totalCnt = Number(evt.total_chunks || state.streamProgress?.total || doneCnt);
          const ideaCnt = state.staged?.ideas?.length || 0;
          state.streamProgress = {
            ...state.streamProgress,
            done: doneCnt,
            total: totalCnt,
            ideasCount: ideaCnt,
            errors: [...(state.streamProgress?.errors || []), msg],
            label: doneCnt < totalCnt
              ? `Batch ${doneCnt} failed — continuing batch ${doneCnt + 1} of ${totalCnt}… (${ideaCnt} ready)`
              : `Completed with errors (${ideaCnt} ready)`,
          };
          renderStreamProgress();
          renderStagingArea();
        } else if (evt.event === "done") {
          const totalIdeas = Number(evt.total_ideas ?? state.staged?.ideas?.length ?? 0);
          const errs = Array.isArray(evt.errors) ? evt.errors : [];
          if (state.staged) {
            state.staged.provider_used = evt.provider_used || state.staged.provider_used;
            state.staged.model_used = evt.model_used || state.staged.model_used;
            state.staged.latency_ms = evt.latency_ms ?? state.staged.latency_ms;
            if (errs.length) state.staged.errors = errs;
          }
          const totalCnt = state.streamProgress?.total || 1;
          state.streamProgress = {
            ...state.streamProgress,
            done: totalCnt,
            total: totalCnt,
            ideasCount: totalIdeas,
            errors: errs,
            finished: true,
            label: errs.length
              ? `Finished ${totalCnt} batch${totalCnt === 1 ? "" : "es"} — ${totalIdeas} idea${totalIdeas === 1 ? "" : "s"} ready (${errs.length} batch error${errs.length === 1 ? "" : "s"})`
              : `Finished ${totalCnt} batch${totalCnt === 1 ? "" : "es"} — ${totalIdeas} idea${totalIdeas === 1 ? "" : "s"} ready!`,
          };
        }
      };

      try {
        const resp = await fetch("/api/analyze/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            raw_text: raw,
            provider: providerChoice,
            max_per_chunk: 4,
          }),
        });
        if (!resp.ok) {
          const errData = await resp.json().catch(() => ({}));
          throw new Error(errData.error || `Request failed (${resp.status})`);
        }
        if (resp.body && typeof resp.body.getReader === "function") {
          const reader = resp.body.getReader();
          const decoder = new TextDecoder("utf-8");
          let buffer = "";
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() || "";
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed) continue;
              try {
                handleEvent(JSON.parse(trimmed));
              } catch {
                // Skip malformed partial line gracefully
              }
            }
          }
          buffer += decoder.decode();
          const tail = buffer.trim();
          if (tail) {
            try { handleEvent(JSON.parse(tail)); } catch {}
          }
        } else {
          const text = await resp.text();
          for (const line of text.split("\n")) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try { handleEvent(JSON.parse(trimmed)); } catch {}
          }
        }
        const totalFound = state.staged?.ideas?.length || 0;
        if (totalFound > 0) {
          toast(`Extracted ${totalFound} structured roadmap${totalFound === 1 ? "" : "s"}!`);
        } else if ((state.staged?.errors || []).length) {
          toast("All batches encountered errors — check details below.");
        }
      } catch (err) {
        state.streamProgress = null;
        toast(err.message || "Streaming analysis failed");
      } finally {
        state.streaming = false;
        renderStreamProgress();
        renderStagingArea();
        const liveBtn = document.getElementById("runAnalyzeBtn");
        if (liveBtn) {
          liveBtn.disabled = false;
          liveBtn.textContent = "Organize & Build Roadmaps →";
        }
      }
    };

    renderStreamProgress();
    renderStagingArea();
  }

  function renderStreamProgress() {
    const box = document.getElementById("streamProgressBox");
    if (!box) return;
    const sp = state.streamProgress;
    if (!sp) {
      box.innerHTML = "";
      return;
    }
    const pct = sp.total > 0 ? Math.min(100, Math.round((sp.done / sp.total) * 100)) : 8;
    const hasErr = (sp.errors || []).length > 0;
    box.innerHTML = `
      <div class="stream-progress-box">
        <div class="row-between">
          <strong>${esc(sp.label || "Analyzing…")}</strong>
          <span class="badge ${sp.finished ? (hasErr ? "amber" : "green") : "blue"}">${sp.total > 0 ? `${sp.done}/${sp.total} · ${pct}%` : "Starting…"}</span>
        </div>
        <div class="stream-progress-bar">
          <div class="stream-progress-fill" style="width:${pct}%;"></div>
        </div>
      </div>
    `;
  }

  function renderStagingArea() {
    const area = document.getElementById("stagingArea");
    if (!area) return;
    if (!state.staged || (!state.staged.ideas?.length && !(state.staged.errors || []).length)) {
      area.innerHTML = "";
      return;
    }
    const st = state.staged;
    const errs = st.errors || [];

    area.innerHTML = `
      <div class="card">
        <div class="row-between mb-12">
          <div>
            <strong>Preview &amp; Review (${st.ideas.length} Idea${st.ideas.length === 1 ? "" : "s"} ${state.streaming ? "Ready So Far…" : "Found"})</strong>
            <div class="sub">Analyzed via <strong>${esc((st.provider_used || "auto").toUpperCase())}</strong> (${esc(st.model_used || "")}${st.latency_ms ? `, ${st.latency_ms} ms` : ""})</div>
          </div>
          <div class="btn-row">
            <button class="ghost-btn" id="clearStagedBtn" ${state.streaming ? "disabled" : ""}>Discard All</button>
            <button class="primary-btn green" id="commitStagedBtn" ${state.streaming || !st.ideas.length ? "disabled" : ""}>${state.streaming ? `Streaming… (${st.ideas.length} ready)` : `Save All ${st.ideas.length} to My Atlas ✓`}</button>
          </div>
        </div>
        ${st.notice ? `<div class="bp-first15" style="margin-bottom:12px;">${esc(st.notice)}</div>` : ""}
        ${errs.length ? `<div class="status-banner err mb-12">${esc(`Some batches failed (successful ideas were kept):\n${errs.join("\n")}`)}</div>` : ""}

        <div class="stack">
          ${st.ideas.map((idea, idx) => {
            const dup = findFuzzyDuplicate(idea);
            return `
              <div class="phase-card">
                ${dup ? `<div class="dup-warn">⚠ Fuzzy Duplicate Warning (~${dup.pct}% overlap with existing idea: "${esc(dup.title)}")</div>` : ""}
                <div class="row-between mb-12">
                  <input class="input" data-st-title="${idx}" value="${esc(idea.title)}" style="flex:2;font-weight:700;" />
                  <select class="select" data-st-cat="${idx}" style="width:auto;">
                    ${state.categories.map((c) => `<option value="${esc(c)}" ${c === idea.category ? "selected" : ""}>${esc(c)}</option>`).join("")}
                  </select>
                  <div class="btn-row" style="gap:5px;">
                    ${idx > 0 ? `<button class="chip-btn" data-st-merge="${idx}" title="Merge this card into the idea above it">Merge ↑</button>` : ""}
                    <button class="chip-btn ${idea._expanded ? "active" : ""}" data-st-expand="${idx}">${idea._expanded ? "Hide Details ▴" : "Edit Details ▾"}</button>
                    <button class="icon-btn" data-st-drop="${idx}" aria-label="Remove staged idea" title="Remove item">✕</button>
                  </div>
                </div>
                <div class="btn-row mb-12">
                  <span class="badge">Diff ${idea.difficulty_score}/10 (${esc(idea.entry_level)})</span>
                  <span class="badge green">Personal ${idea.usefulness_score}/10</span>
                  <span class="badge blue">Industry ${idea.industry_relevancy_score}/10</span>
                  <span class="badge">${(idea.roadmap?.phases || []).length} phases · ${(idea.roadmap?.similar_projects || []).length} public projects</span>
                </div>
                ${idea._expanded ? `
                  <div class="staged-details stack" style="gap:8px;">
                    <div>
                      <label class="sub">Summary</label>
                      <textarea class="textarea" data-st-summary="${idx}" style="min-height:60px;">${esc(idea.summary || "")}</textarea>
                    </div>
                    <div class="grid-4" style="grid-template-columns:repeat(3,1fr);">
                      <div><label class="sub">Difficulty (1–10)</label><input class="input" type="number" min="1" max="10" data-st-diff="${idx}" value="${idea.difficulty_score}" /></div>
                      <div><label class="sub">Personal Usefulness (1–10)</label><input class="input" type="number" min="1" max="10" data-st-use="${idx}" value="${idea.usefulness_score}" /></div>
                      <div><label class="sub">Industry Relevancy (1–10)</label><input class="input" type="number" min="1" max="10" data-st-ind="${idx}" value="${idea.industry_relevancy_score}" /></div>
                    </div>
                    <div>
                      <label class="sub">First 15 Minutes Starter</label>
                      <input class="input" data-st-f15="${idx}" value="${esc(idea.roadmap?.first_15_min || "")}" />
                    </div>
                  </div>
                ` : `
                  <div class="sub" style="margin-bottom:4px;">${fmtInline(idea.summary || "")}</div>
                  <div class="sub"><strong>First 15 min:</strong> ${fmtInline(idea.roadmap?.first_15_min || "")}</div>
                `}
                <div class="sub" style="margin-top:6px;font-family:monospace;">Raw: ${esc(idea.original_text)}</div>
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `;

    area.querySelectorAll("[data-st-title]").forEach((inp) => {
      inp.oninput = () => { st.ideas[Number(inp.dataset.stTitle)].title = inp.value; };
    });
    area.querySelectorAll("[data-st-cat]").forEach((sel) => {
      sel.onchange = () => { st.ideas[Number(sel.dataset.stCat)].category = sel.value; };
    });
    area.querySelectorAll("[data-st-summary]").forEach((ta) => {
      ta.oninput = () => { st.ideas[Number(ta.dataset.stSummary)].summary = ta.value; };
    });
    area.querySelectorAll("[data-st-diff]").forEach((inp) => {
      inp.onchange = () => {
        st.ideas[Number(inp.dataset.stDiff)].difficulty_score = Math.max(1, Math.min(10, Number(inp.value) || 4));
        renderStagingArea();
      };
    });
    area.querySelectorAll("[data-st-use]").forEach((inp) => {
      inp.onchange = () => {
        st.ideas[Number(inp.dataset.stUse)].usefulness_score = Math.max(1, Math.min(10, Number(inp.value) || 6));
        renderStagingArea();
      };
    });
    area.querySelectorAll("[data-st-ind]").forEach((inp) => {
      inp.onchange = () => {
        st.ideas[Number(inp.dataset.stInd)].industry_relevancy_score = Math.max(1, Math.min(10, Number(inp.value) || 5));
        renderStagingArea();
      };
    });
    area.querySelectorAll("[data-st-f15]").forEach((inp) => {
      inp.oninput = () => {
        const it = st.ideas[Number(inp.dataset.stF15)];
        it.roadmap = it.roadmap || {};
        it.roadmap.first_15_min = inp.value;
      };
    });
    area.querySelectorAll("[data-st-expand]").forEach((btn) => {
      btn.onclick = () => {
        const it = st.ideas[Number(btn.dataset.stExpand)];
        it._expanded = !it._expanded;
        renderStagingArea();
      };
    });
    area.querySelectorAll("[data-st-merge]").forEach((btn) => {
      btn.onclick = () => {
        mergeStagedIdeaUp(st.ideas, Number(btn.dataset.stMerge));
        renderStagingArea();
        toast("Merged card into the idea above");
      };
    });
    area.querySelectorAll("[data-st-drop]").forEach((btn) => {
      btn.onclick = () => {
        st.ideas.splice(Number(btn.dataset.stDrop), 1);
        if (!st.ideas.length) state.staged = null;
        renderStagingArea();
      };
    });
    document.getElementById("clearStagedBtn").onclick = () => {
      const backupStaged = JSON.parse(JSON.stringify(state.staged));
      const backupProgress = state.streamProgress ? JSON.parse(JSON.stringify(state.streamProgress)) : null;
      const discardedCount = (backupStaged?.ideas || []).length;
      state.staged = null;
      state.streamProgress = null;
      renderDump();
      if (discardedCount > 0) {
        toast(`Discarded ${discardedCount} staged card${discardedCount === 1 ? "" : "s"}`, {
          actionLabel: "Undo",
          duration: 6000,
          onAction: () => {
            state.staged = backupStaged;
            state.streamProgress = backupProgress;
            if (state.view === "dump") renderDump();
            toast("Staged cards restored");
          },
        });
      }
    };
    document.getElementById("commitStagedBtn").onclick = async () => {
      const btn = document.getElementById("commitStagedBtn");
      btn.disabled = true;
      btn.textContent = "Saving…";
      try {
        const cleanIdeas = st.ideas.map(({ _expanded, ...rest }) => rest);
        await api("/api/ideas/bulk", {
          method: "POST",
          body: JSON.stringify({
            raw_text: st.raw_text,
            provider_used: st.provider_used,
            ideas: cleanIdeas,
          }),
        });
        state.staged = null;
        state.streamProgress = null;
        await loadBootstrap();
        toast("Saved to your Idea Atlas!");
        switchView("explore");
      } catch (err) {
        toast(err.message || "Failed to save staged ideas");
        btn.disabled = false;
        btn.textContent = `Save All ${st.ideas.length} to My Atlas ✓`;
      }
    };
  }

  /* ==================== SKILL LEVERAGE MAP ==================== */
  function renderSkills() {
    const el = document.getElementById("view-skills");
    const maxCnt = Math.max(1, ...state.skills.map((s) => s.count));
    el.innerHTML = `
      <div class="card mb-16">
        <div class="row-between mb-12">
          <div>
            <strong>Highest-Leverage Technical Skills Across All Your Ideas</strong>
            <div class="sub">Canonical skill clusters — click any skill to jump straight to every project it unlocks.</div>
          </div>
          <span class="badge purple">${state.skills.length} canonical skills mapped</span>
        </div>
        <div>
          ${state.skills.map((sk) => `
            <div class="skill-bar-row" data-jump-skill="${esc(sk.name)}" tabindex="0" role="button" aria-label="Filter ideas using ${esc(sk.name)}">
              <div>
                <strong>${esc(sk.name)}</strong>
                <div class="sub">Avg industry signal ${sk.avg_industry}/10 · ${sk.core_count} core</div>
              </div>
              <div>
                <div class="meter-bar" style="height:10px;">
                  <div class="meter-fill" style="width:${Math.round((sk.count / maxCnt) * 100)}%;background:var(--color-primary);"></div>
                </div>
                <div class="sub" style="margin-top:4px;">${esc(sk.idea_titles.slice(0, 3).join(" · "))}${sk.idea_titles.length > 3 ? ` +${sk.idea_titles.length - 3} more` : ""}</div>
                ${(sk.details || []).length ? `<div class="skill-detail-line" style="margin-top:2px;">${esc(sk.details.slice(0, 2).join(" · "))}</div>` : ""}
              </div>
              <div style="text-align:right;"><span class="badge blue">${sk.count} idea${sk.count === 1 ? "" : "s"}</span></div>
            </div>
          `).join("")}
        </div>
      </div>
    `;
    el.querySelectorAll("[data-jump-skill]").forEach((row) => {
      row.onclick = () => {
        state.filterSkill = row.dataset.jumpSkill;
        state.filterCat = "all";
        state.filterStatus = "all";
        switchView("explore");
      };
    });
  }

  /* ==================== SETTINGS, API KEYS, IMPORT & AUDIT ==================== */
  function renderAuditRowsHtml() {
    return state.audit.map((r) => `
      <tr>
        <td class="sub">${esc(r.created_at)}</td>
        <td>${esc(r.action)}</td>
        <td>${esc(r.provider)} ${r.model ? `· ${esc(r.model)}` : ""}</td>
        <td>${r.items_count}</td>
        <td>${r.latency_ms} ms</td>
        <td><span class="badge ${r.status === "ok" ? "green" : "red"}">${esc(r.status)}</span> ${r.error_msg ? `<div class="sub">${esc(r.error_msg)}</div>` : ""}</td>
      </tr>
    `).join("");
  }

  function setProviderBanner(provider, type, text) {
    const key = provider === "openai" ? "openaiStatusBanner" : "geminiStatusBanner";
    const id = provider === "openai" ? "openAiStatusBanner" : "geminiStatusBanner";
    state[key] = text ? { type, text } : null;
    const bannerEl = document.getElementById(id);
    if (!bannerEl) return;
    if (!text) {
      bannerEl.className = "status-banner hidden";
      bannerEl.textContent = "";
      return;
    }
    bannerEl.className = `status-banner ${type}`;
    bannerEl.textContent = text;
  }

  function syncSettingsProviderCardMeta(provider) {
    const a = state.settings.api || {};
    if (provider === "openai") {
      const badge = document.getElementById("openAiConfigBadge");
      if (badge) {
        badge.className = `badge ${a.openai_configured ? "green" : "amber"}`;
        badge.textContent = a.openai_configured ? `Configured (${a.openai_masked})` : "Not Set";
      }
      const keyInp = document.getElementById("inOpenAiKey");
      if (keyInp) keyInp.placeholder = a.openai_configured ? "Leave blank to keep saved key" : "sk-...";
      const clrBtn = document.getElementById("clearOpenAiBtn");
      if (clrBtn) clrBtn.classList.toggle("hidden", !a.openai_configured);
      const list = document.getElementById("openAiModelList");
      if (list && a.openai_model && ![...list.options].some((o) => o.value === a.openai_model)) {
        const opt = document.createElement("option");
        opt.value = a.openai_model;
        list.appendChild(opt);
      }
    } else {
      const badge = document.getElementById("geminiConfigBadge");
      if (badge) {
        badge.className = `badge ${a.gemini_configured ? "green" : "amber"}`;
        badge.textContent = a.gemini_configured ? `Configured (${a.gemini_masked})` : "Not Set";
      }
      const keyInp = document.getElementById("inGeminiKey");
      if (keyInp) keyInp.placeholder = a.gemini_configured ? "Leave blank to keep saved key" : "AIza...";
      const clrBtn = document.getElementById("clearGeminiBtn");
      if (clrBtn) clrBtn.classList.toggle("hidden", !a.gemini_configured);
      const list = document.getElementById("geminiModelList");
      if (list && a.gemini_model && ![...list.options].some((o) => o.value === a.gemini_model)) {
        const opt = document.createElement("option");
        opt.value = a.gemini_model;
        list.appendChild(opt);
      }
    }
    updateSidebarChrome();
  }

  async function refreshSettingsAuditOnly() {
    try {
      const res = await api("/api/audit");
      state.audit = res.audit || [];
      const tbody = document.getElementById("settingsAuditBody");
      if (tbody) tbody.innerHTML = renderAuditRowsHtml();
    } catch {}
  }

  function renderSettings() {
    const el = document.getElementById("view-settings");
    const a = state.settings.api || {};
    const offlineCount = state.ideas.filter((i) => i.analysis_source === "offline").length;
    const openAiPresets = ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "gpt-4.1"];
    if (a.openai_model && !openAiPresets.includes(a.openai_model)) openAiPresets.unshift(a.openai_model);
    const geminiPresets = ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"];
    if (a.gemini_model && !geminiPresets.includes(a.gemini_model)) geminiPresets.unshift(a.gemini_model);
    const oBanner = state.openaiStatusBanner;
    const gBanner = state.geminiStatusBanner;

    el.innerHTML = `
      <div class="grid-2 mb-16">
        <div class="card stack">
          <div class="row-between">
            <strong>OpenAI (GPT) API — Recommended Default</strong>
            <span class="badge ${a.openai_configured ? "green" : "amber"}" id="openAiConfigBadge">${a.openai_configured ? `Configured (${a.openai_masked})` : "Not Set"}</span>
          </div>
          <p class="sub" style="margin:0;">Saved privately on this PC only — never exported or logged.</p>
          <div>
            <label class="sub">OpenAI API Key</label>
            <input class="input" type="password" id="inOpenAiKey" placeholder="${a.openai_configured ? "Leave blank to keep saved key" : "sk-..."}" />
          </div>
          <div>
            <label class="sub">Model (pick preset or type custom)</label>
            <input class="input" type="text" id="inOpenAiModel" list="openAiModelList" value="${esc(a.openai_model || "gpt-4o-mini")}" placeholder="gpt-4o-mini" />
            <datalist id="openAiModelList">
              ${openAiPresets.map((m) => `<option value="${esc(m)}"></option>`).join("")}
            </datalist>
          </div>
          <div>
            <label class="sub">Base URL (OpenAI-compatible: Ollama, LM Studio, OpenRouter)</label>
            <input class="input" type="url" id="inOpenAiBaseUrl" value="${esc(a.openai_base_url || "https://api.openai.com/v1")}" placeholder="https://api.openai.com/v1" />
          </div>
          <div class="btn-row">
            <button class="primary-btn" id="saveOpenAiBtn">Save GPT Config</button>
            <button class="ghost-btn" id="testOpenAiBtn">Test Connection</button>
            <button class="danger-btn ${a.openai_configured ? "" : "hidden"}" id="clearOpenAiBtn">Remove Key</button>
          </div>
          <div class="status-banner ${oBanner ? oBanner.type : "hidden"}" id="openAiStatusBanner">${oBanner ? esc(oBanner.text) : ""}</div>
        </div>

        <div class="card stack">
          <div class="row-between">
            <strong>Google Gemini API — Optional Alternative</strong>
            <span class="badge ${a.gemini_configured ? "green" : "amber"}" id="geminiConfigBadge">${a.gemini_configured ? `Configured (${a.gemini_masked})` : "Not Set"}</span>
          </div>
          <p class="sub" style="margin:0;">Get a free/low-cost key from Google AI Studio and paste it locally below.</p>
          <div>
            <label class="sub">Gemini API Key</label>
            <input class="input" type="password" id="inGeminiKey" placeholder="${a.gemini_configured ? "Leave blank to keep saved key" : "AIza..."}" />
          </div>
          <div>
            <label class="sub">Model (pick preset or type custom)</label>
            <input class="input" type="text" id="inGeminiModel" list="geminiModelList" value="${esc(a.gemini_model || "gemini-2.5-flash")}" placeholder="gemini-2.5-flash" />
            <datalist id="geminiModelList">
              ${geminiPresets.map((m) => `<option value="${esc(m)}"></option>`).join("")}
            </datalist>
          </div>
          <div class="btn-row">
            <button class="primary-btn" id="saveGeminiBtn">Save Gemini Config</button>
            <button class="ghost-btn" id="testGeminiBtn">Test Connection</button>
            <button class="danger-btn ${a.gemini_configured ? "" : "hidden"}" id="clearGeminiBtn">Remove Key</button>
          </div>
          <div class="status-banner ${gBanner ? gBanner.type : "hidden"}" id="geminiStatusBanner">${gBanner ? esc(gBanner.text) : ""}</div>
        </div>
      </div>

      <div class="grid-2 mb-16">
        <div class="card stack">
          <strong>Default Engine &amp; Batch Upgrade</strong>
          <select class="select" id="prefProviderSel">
            <option value="openai" ${state.settings.preferred_provider === "openai" ? "selected" : ""}>Prefer OpenAI GPT</option>
            <option value="gemini" ${state.settings.preferred_provider === "gemini" ? "selected" : ""}>Prefer Google Gemini</option>
          </select>
          <div class="row-between">
            <span class="sub">${offlineCount} offline-estimated card${offlineCount === 1 ? "" : "s"} eligible for AI upgrade</span>
            <button class="primary-btn green" id="batchEnrichBtn" ${offlineCount === 0 ? "disabled" : ""}>Upgrade Offline Cards with AI</button>
          </div>
          ${state.batchBanner ? `<div class="status-banner ${state.batchBanner.type}" id="batchEnrichBanner">${esc(state.batchBanner.text)}</div>` : ""}
        </div>

        <div class="card stack">
          <strong>Export &amp; Restore Backups (API Keys Excluded)</strong>
          <p class="sub" style="margin:0;">Take your entire organized roadmap book anywhere as clean Markdown or JSON, or restore a previous backup.</p>
          <div class="btn-row">
            <a class="primary-btn" href="/api/export.md" download="idea-atlas-roadmaps.md">Download Roadmap Book (.md)</a>
            <a class="ghost-btn" href="/api/export.json" download="idea-atlas-backup.json">Download JSON Backup</a>
            <button class="ghost-btn" id="createDbSnapshotBtn" type="button">Save SQLite Snapshot</button>
          </div>
          <div class="sub" id="dbBackupsInfo">Checking local snapshots…</div>
          <div style="border-top:1px solid var(--border);padding-top:10px;" class="stack">
            <div class="row-between">
              <strong style="font-size:13px;">Import JSON Backup</strong>
              <label class="sub" style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                <input type="checkbox" id="importSkipDupChk" checked /> Skip exact title duplicates
              </label>
            </div>
            <div class="row" style="flex-wrap:wrap;">
              <input class="input" type="file" id="importJsonFile" accept=".json,application/json" style="flex:1;padding:6px 10px;" />
              <button class="ghost-btn" id="importJsonBtn">Import JSON Backup</button>
            </div>
            ${state.importBanner ? `<div class="status-banner ${state.importBanner.type}">${esc(state.importBanner.text)}</div>` : ""}
          </div>
        </div>
      </div>

      <div class="card">
        <strong style="display:block;margin-bottom:10px;">Recent Analysis Audit Log</strong>
        <table class="data-table">
          <thead><tr><th>When</th><th>Action</th><th>Provider / Model</th><th>Items</th><th>Latency</th><th>Status</th></tr></thead>
          <tbody id="settingsAuditBody">
            ${renderAuditRowsHtml()}
          </tbody>
        </table>
      </div>
      <p class="sub" style="margin:12px 2px 0;">API keys are saved privately in a gitignored <code>.env.local</code> file on this PC and excluded from all exports.</p>
    `;

    document.getElementById("saveOpenAiBtn").onclick = async () => {
      try {
        const keyInp = document.getElementById("inOpenAiKey");
        const k = keyInp.value.trim();
        const model = document.getElementById("inOpenAiModel").value.trim() || "gpt-4o-mini";
        const baseUrl = document.getElementById("inOpenAiBaseUrl").value.trim() || "https://api.openai.com/v1";
        const payload = { OPENAI_MODEL: model, OPENAI_BASE_URL: baseUrl };
        if (k) payload.OPENAI_API_KEY = k;
        state.settings = await api("/api/settings", { method: "PUT", body: JSON.stringify(payload) });
        if (k) keyInp.value = "";
        syncSettingsProviderCardMeta("openai");
        setProviderBanner("openai", "ok", `Saved OpenAI config (${model} · ${baseUrl})`);
        toast("OpenAI settings saved");
      } catch (err) {
        setProviderBanner("openai", "err", err.message);
        toast(err.message);
      }
    };
    document.getElementById("saveGeminiBtn").onclick = async () => {
      try {
        const keyInp = document.getElementById("inGeminiKey");
        const k = keyInp.value.trim();
        const model = document.getElementById("inGeminiModel").value.trim() || "gemini-2.5-flash";
        const payload = { GEMINI_MODEL: model };
        if (k) payload.GEMINI_API_KEY = k;
        state.settings = await api("/api/settings", { method: "PUT", body: JSON.stringify(payload) });
        if (k) keyInp.value = "";
        syncSettingsProviderCardMeta("gemini");
        setProviderBanner("gemini", "ok", `Saved Gemini config (${model})`);
        toast("Gemini settings saved");
      } catch (err) {
        setProviderBanner("gemini", "err", err.message);
        toast(err.message);
      }
    };
    const clrO = document.getElementById("clearOpenAiBtn");
    if (clrO) clrO.onclick = async () => {
      try {
        state.settings = await api("/api/settings", { method: "PUT", body: JSON.stringify({ OPENAI_API_KEY: "__CLEAR__" }) });
        syncSettingsProviderCardMeta("openai");
        setProviderBanner("openai", "ok", "Removed OpenAI key");
        toast("Removed OpenAI key");
      } catch (err) {
        setProviderBanner("openai", "err", err.message);
        toast(err.message);
      }
    };
    const clrG = document.getElementById("clearGeminiBtn");
    if (clrG) clrG.onclick = async () => {
      try {
        state.settings = await api("/api/settings", { method: "PUT", body: JSON.stringify({ GEMINI_API_KEY: "__CLEAR__" }) });
        syncSettingsProviderCardMeta("gemini");
        setProviderBanner("gemini", "ok", "Removed Gemini key");
        toast("Removed Gemini key");
      } catch (err) {
        setProviderBanner("gemini", "err", err.message);
        toast(err.message);
      }
    };

    document.getElementById("testOpenAiBtn").onclick = async () => {
      try {
        toast("Testing OpenAI connection…");
        const model = document.getElementById("inOpenAiModel").value.trim() || "gpt-4o-mini";
        const baseUrl = document.getElementById("inOpenAiBaseUrl").value.trim() || "https://api.openai.com/v1";
        const res = await api("/api/settings/test-key", {
          method: "POST",
          body: JSON.stringify({
            provider: "openai",
            api_key: document.getElementById("inOpenAiKey").value.trim(),
            model,
            base_url: baseUrl,
          }),
        });
        setProviderBanner(
          "openai",
          res.ok ? "ok" : "err",
          res.ok ? `OpenAI OK (${res.latency_ms} ms) — ${res.model || model}` : `OpenAI Error: ${res.message}`
        );
        await refreshSettingsAuditOnly();
        updateSidebarChrome();
        toast(res.ok ? `OpenAI OK (${res.latency_ms} ms)` : `OpenAI Error: ${res.message}`);
      } catch (err) {
        setProviderBanner("openai", "err", err.message);
        toast(err.message);
      }
    };
    document.getElementById("testGeminiBtn").onclick = async () => {
      try {
        toast("Testing Gemini connection…");
        const model = document.getElementById("inGeminiModel").value.trim() || "gemini-2.5-flash";
        const res = await api("/api/settings/test-key", {
          method: "POST",
          body: JSON.stringify({
            provider: "gemini",
            api_key: document.getElementById("inGeminiKey").value.trim(),
            model,
          }),
        });
        setProviderBanner(
          "gemini",
          res.ok ? "ok" : "err",
          res.ok ? `Gemini OK (${res.latency_ms} ms) — ${res.model || model}` : `Gemini Error: ${res.message}`
        );
        await refreshSettingsAuditOnly();
        updateSidebarChrome();
        toast(res.ok ? `Gemini OK (${res.latency_ms} ms)` : `Gemini Error: ${res.message}`);
      } catch (err) {
        setProviderBanner("gemini", "err", err.message);
        toast(err.message);
      }
    };
    document.getElementById("prefProviderSel").onchange = async (e) => {
      try {
        state.settings = await api("/api/settings", { method: "PUT", body: JSON.stringify({ preferred_provider: e.target.value }) });
        updateSidebarChrome();
        toast("Preferred provider updated");
      } catch (err) {
        toast(err.message);
      }
    };
    document.getElementById("batchEnrichBtn").onclick = async () => {
      const btn = document.getElementById("batchEnrichBtn");
      btn.disabled = true;
      btn.textContent = "Upgrading…";
      state.batchBanner = null;
      try {
        const res = await api("/api/ideas/batch-enrich", { method: "POST", body: JSON.stringify({}) });
        const errs = res.errors || [];
        if (errs.length) {
          state.batchBanner = {
            type: "err",
            text: `Upgraded ${res.enriched} idea(s), with ${errs.length} error(s):\n${errs.join("\n")}`,
          };
          toast(`Upgraded ${res.enriched} with ${errs.length} error(s) — see details below`);
        } else {
          state.batchBanner = {
            type: "ok",
            text: res.message || `Upgraded ${res.enriched} offline idea(s) cleanly!`,
          };
          toast(state.batchBanner.text);
        }
        await loadBootstrap();
        renderSettings();
      } catch (err) {
        state.batchBanner = { type: "err", text: err.message || "Batch upgrade failed" };
        toast(err.message);
        renderSettings();
      }
    };

    document.getElementById("importJsonBtn").onclick = async () => {
      const fileInput = document.getElementById("importJsonFile");
      const file = fileInput?.files?.[0];
      if (!file) return toast("Choose a .json backup file first");
      const btn = document.getElementById("importJsonBtn");
      btn.disabled = true;
      btn.textContent = "Importing…";
      state.importBanner = null;
      try {
        const text = await file.text();
        let parsed;
        try {
          parsed = JSON.parse(text);
        } catch {
          throw new Error("Selected file is not valid JSON.");
        }
        const ideasList = Array.isArray(parsed) ? parsed : parsed?.ideas;
        if (!Array.isArray(ideasList) || !ideasList.length) {
          throw new Error("Backup JSON does not contain an 'ideas' array.");
        }
        const skipDuplicates = Boolean(document.getElementById("importSkipDupChk")?.checked);
        const workbenchRuns = Array.isArray(parsed?.workbench_runs) ? parsed.workbench_runs : [];
        const res = await api("/api/import", {
          method: "POST",
          body: JSON.stringify({ ideas: ideasList, workbench_runs: workbenchRuns, skip_duplicates: skipDuplicates }),
        });
        const runMsg = res.runs_restored ? `, restored ${res.runs_restored} eval run(s)` : "";
        state.importBanner = {
          type: "ok",
          text: `Imported ${res.imported} idea(s)` + (res.skipped ? ` (skipped ${res.skipped} duplicate title(s))` : "") + runMsg + ".",
        };
        await loadBootstrap();
        renderSettings();
        toast(state.importBanner.text);
      } catch (err) {
        state.importBanner = { type: "err", text: err.message || "Import failed" };
        toast(err.message);
        renderSettings();
      }
    };

    const snapInfoEl = document.getElementById("dbBackupsInfo");
    const refreshSnaps = async () => {
      try {
        const res = await api("/api/backups");
        const list = res.backups || [];
        if (snapInfoEl) {
          snapInfoEl.textContent = list.length
            ? `${list.length} local snapshot(s) in data/backups/ · Latest: ${list[0].filename} (${list[0].size_kb} KB)`
            : "No local SQLite snapshots yet — click Save SQLite Snapshot anytime.";
        }
      } catch {
        if (snapInfoEl) snapInfoEl.textContent = "";
      }
    };
    refreshSnaps();
    const snapBtn = document.getElementById("createDbSnapshotBtn");
    if (snapBtn) {
      snapBtn.onclick = async () => {
        snapBtn.disabled = true;
        try {
          const res = await api("/api/backup", { method: "POST", body: "{}" });
          toast(`Snapshot saved: ${res.backup.filename} (${res.backup.size_kb} KB)`);
          await refreshSnaps();
        } catch (err) {
          toast(err.message || "Snapshot failed");
        } finally {
          snapBtn.disabled = false;
        }
      };
    }
  }

  /* ==================== PROJECT SETUP PACK GENERATOR ==================== */
  function buildProjectSetupPack(idea, noteLog = []) {
    const rm = idea.roadmap || {};
    const skills = (idea.skills || []).map((s) => `- ${s.name}${s.detail ? ` (${s.detail})` : ""} [${s.level}]`).join("\n") || "- TBD";
    const stack = (rm.recommended_stack || []).map((x) => `- ${x}`).join("\n") || "- TBD";
    const phases = (rm.phases || []).map((ph) =>
      `### Phase ${ph.phase_num}: ${ph.title} (${ph.duration})\nGoal: ${ph.goal || "TBD"}\nDeliverable: ${ph.deliverable || "Working slice"}\n` +
      (ph.steps || []).map((s) => `- [${s.done ? "x" : " "}] ${s.text}`).join("\n")
    ).join("\n\n");
    const pitfalls = (rm.pitfalls || []).map((p) => `- ${p}`).join("\n") || "- None captured yet";
    const notesBlock = [
      idea.user_notes ? `Summary Note:\n${idea.user_notes}` : "",
      ...(noteLog || []).map((n) => `- [${String(n.note_type || "note").toUpperCase()} | ${n.created_at}] ${n.content}`),
    ].filter(Boolean).join("\n") || "None yet";

    return [
      `# ${idea.title} — Starter Setup Pack`,
      "",
      "## 1. PROJECT-BRIEF.md",
      "```text",
      `Name: ${idea.title}`,
      `Category: ${idea.category}`,
      `Type: ${idea.item_type} | Difficulty: ${idea.difficulty_score}/10 (${idea.entry_level}, ${idea.est_time})`,
      `Status: ${idea.status} | Personal Value: ${idea.usefulness_score}/10 | Industry: ${idea.industry_relevancy_score}/10`,
      "",
      `User & Problem: ${idea.summary}`,
      `First 15-Minute Spike: ${rm.first_15_min || ""}`,
      `Definition of Done: ${rm.definition_of_done || "Working end-to-end thin slice."}`,
      "```",
      "",
      "## 2. Skills & Recommended Stack",
      skills,
      "",
      stack,
      "",
      "## 3. Execution Phases",
      phases,
      "",
      "## 4. Known Risks & Pitfalls",
      pitfalls,
      "",
      "## 5. ADR-001 (Starter Decision Record Template)",
      "```text",
      `# ADR-001: Initial Architecture for ${idea.title}`,
      "Status: proposed",
      "Context: Keep v1 as the smallest complete vertical slice with explicit state & error handling.",
      "Decision: [Choose simplest stack / boundary]",
      "Alternatives considered: [List 1-2 heavier alternatives skipped]",
      "Consequences & tradeoffs: [What becomes simpler vs what waits for v2]",
      "Review trigger: After completing Phase 1 prototype.",
      "```",
      "",
      "## 6. Attached Notes & Evidence",
      notesBlock,
    ].join("\n");
  }

  /* ==================== COMMAND PALETTE (Ctrl+K) ==================== */
  let cmdActiveIndex = 0;
  let cmdFilteredItems = [];

  function getCommandItems(query) {
    const q = String(query || "").trim().toLowerCase();
    const actions = [
      { kind: "View", title: "Idea Explorer", sub: "Browse, filter & manage roadmaps", run: () => switchView("explore") },
      { kind: "View", title: "Brain Dump Inbox", sub: "Paste raw notes to split, score & map", run: () => switchView("dump") },
      { kind: "View", title: "Compare & Eval Lab", sub: "Multi-idea LLM comparison, critique & roadmap synthesis", run: () => switchView("workbench") },
      { kind: "View", title: "Skill Leverage Map", sub: "See highest-compounding shared skills", run: () => switchView("skills") },
      { kind: "View", title: "AI API & Export", sub: "Keys, JSON/MD export, SQLite snapshots", run: () => switchView("settings") },
      { kind: "Action", title: "Create New Idea", sub: "Open structured entry modal", run: () => openCreateIdeaModal() },
      { kind: "Action", title: "Weekly Review (2 min)", sub: "Clear stale inbox & low-ROI parked ideas", run: () => openWeeklyReviewModal() },
      { kind: "Action", title: "Export Roadmap Book (.md)", sub: "Download all ideas & roadmaps as Markdown", run: () => { window.location.href = "/api/export.md"; } },
      { kind: "Action", title: "Save SQLite Snapshot Backup", sub: "WAL-safe local backup in data/backups/", run: async () => {
        try {
          const res = await api("/api/backup", { method: "POST", body: "{}" });
          toast(`Snapshot saved: ${res.backup.filename}`);
        } catch (err) { toast(err.message); }
      }},
      { kind: "Action", title: "Toggle Light / Dark Theme", sub: "Switch workspace appearance", run: () => document.getElementById("themeToggleBtn").click() },
    ];
    const ideaItems = state.ideas.map((i) => ({
      kind: "Idea",
      title: i.title,
      sub: `${i.category} · Diff ${i.difficulty_score} · Val ${i.usefulness_score} · ${STATUS_LABELS[i.status] || i.status}`,
      run: () => openRoadmapModal(i.id),
    }));
    const all = [...actions, ...ideaItems];
    if (!q) return all.slice(0, 14);
    return all.filter((it) =>
      it.title.toLowerCase().includes(q) || it.sub.toLowerCase().includes(q) || it.kind.toLowerCase().includes(q)
    ).slice(0, 16);
  }

  function renderCmdPaletteList() {
    const listEl = document.getElementById("cmdPaletteList");
    if (!listEl) return;
    if (!cmdFilteredItems.length) {
      listEl.innerHTML = `<div class="sub" style="padding:18px;text-align:center;">No matching views, actions, or ideas.</div>`;
      return;
    }
    listEl.innerHTML = cmdFilteredItems.map((it, idx) => `
      <button type="button" class="cmd-item ${idx === cmdActiveIndex ? "active" : ""}" data-cmd-idx="${idx}">
        <span class="badge">${esc(it.kind)}</span>
        <div style="min-width:0;flex:1;">
          <div class="cmd-item-title">${esc(it.title)}</div>
          <div class="sub cmd-item-sub">${esc(it.sub)}</div>
        </div>
      </button>
    `).join("");
    listEl.querySelectorAll("[data-cmd-idx]").forEach((btn) => {
      btn.onclick = () => {
        const picked = cmdFilteredItems[Number(btn.dataset.cmdIdx)];
        closeCmdPalette();
        if (picked) picked.run();
      };
    });
  }

  function openCmdPalette() {
    const m = document.getElementById("cmdPaletteModal");
    const inp = document.getElementById("cmdPaletteInput");
    if (!m || !inp) return;
    state.cmdLastFocusEl = document.activeElement;
    inp.value = "";
    cmdActiveIndex = 0;
    cmdFilteredItems = getCommandItems("");
    renderCmdPaletteList();
    m.classList.remove("hidden");
    setTimeout(() => inp.focus(), 10);
  }

  function closeCmdPalette() {
    const m = document.getElementById("cmdPaletteModal");
    if (m) m.classList.add("hidden");
    if (state.cmdLastFocusEl && typeof state.cmdLastFocusEl.focus === "function") {
      try { state.cmdLastFocusEl.focus(); } catch {}
    }
    state.cmdLastFocusEl = null;
  }

  /* ==================== COMPARE & EVAL LAB (MULTI-IDEA LLM WORKBENCH) ==================== */
  function wbModeLabel(mode) {
    return WB_MODE_LABELS[mode] || mode;
  }

  function renderWorkbenchIdeaListHtml() {
    const q = state.wbFilter.trim().toLowerCase();
    const visibleIdeas = state.ideas.filter((i) =>
      !q || i.title.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)
    );
    return visibleIdeas.map((i) => {
      const checked = state.wbSelectedIds.has(i.id);
      const nCount = (state.ideaNotesCache[i.id]?.length ?? i.notes_count ?? 0);
      return `
        <label class="wb-idea-item ${checked ? "selected" : ""}">
          <input type="checkbox" data-wb-pick="${i.id}" ${checked ? "checked" : ""} />
          <div style="min-width:0;flex:1;">
            <div class="wb-idea-title">${esc(i.title)}</div>
            <div class="sub">${esc(i.category)} · Diff ${i.difficulty_score} · Val ${i.usefulness_score} · Ind ${i.industry_relevancy_score}${nCount ? ` · <strong>${nCount} note${nCount === 1 ? "" : "s"}</strong>` : ""}</div>
          </div>
        </label>
      `;
    }).join("") || `<div class="sub">No matching ideas.</div>`;
  }

  function updateWorkbenchSelectionDom() {
    const el = document.getElementById("view-workbench");
    if (!el) return;
    const cntEl = document.getElementById("wbSelectedCount");
    if (cntEl) cntEl.textContent = `1. Select Ideas to Read (${state.wbSelectedIds.size} selected)`;
    const listEl = el.querySelector(".wb-idea-list");
    if (!listEl) return;
    const prevScroll = listEl.scrollTop;
    listEl.innerHTML = renderWorkbenchIdeaListHtml();
    listEl.scrollTop = prevScroll;
    bindWorkbenchIdeaCheckboxes(listEl);
  }

  function bindWorkbenchIdeaCheckboxes(container) {
    container.querySelectorAll("[data-wb-pick]").forEach((cb) => {
      cb.onchange = () => {
        const id = Number(cb.dataset.wbPick);
        if (cb.checked) state.wbSelectedIds.add(id);
        else state.wbSelectedIds.delete(id);
        cb.closest(".wb-idea-item")?.classList.toggle("selected", cb.checked);
        const cntEl = document.getElementById("wbSelectedCount");
        if (cntEl) cntEl.textContent = `1. Select Ideas to Read (${state.wbSelectedIds.size} selected)`;
      };
    });
  }

  function workbenchRunToMarkdown(run) {
    const r = run?.result || {};
    const lines = [
      `# ${r.headline || "Idea Atlas Evaluation"}`,
      `_Mode: ${wbModeLabel(run.mode)} | Engine: \`${run.provider}${run.model ? ` / ${run.model}` : ""}\` | ${run.created_at || ""}_`,
      "",
      r.executive_summary || "",
      "",
    ];
    if (r.winner_now || r.winner_long_term) {
      lines.push(`- **Best Immediate Win:** ${r.winner_now || "—"}`);
      lines.push(`- **Best Long-Term Bet:** ${r.winner_long_term || "—"}`);
      lines.push("");
    }
    if ((r.verdicts || []).length) {
      lines.push("## Verdicts");
      r.verdicts.forEach((v) => lines.push(`- **${v.stance}** — ${v.title}: ${v.reason}`));
      lines.push("");
    }
    if ((r.blind_spots || []).length) {
      lines.push("## Blind Spots & Unstated Assumptions");
      r.blind_spots.forEach((b) => lines.push(`- ${b}`));
      lines.push("");
    }
    if ((r.synergies || []).length) {
      lines.push("## Synergies & Shared Skills");
      r.synergies.forEach((s) => lines.push(`- ${s}`));
      lines.push("");
    }
    if ((r.synthesized_phases || []).length) {
      lines.push("## Synthesized Roadmap");
      r.synthesized_phases.forEach((ph) => {
        lines.push(`\n### Phase ${ph.phase_num}: ${ph.title} (${ph.duration})`);
        if (ph.goal) lines.push(`_${ph.goal}_`);
        (ph.steps || []).forEach((st) => lines.push(`- [ ] ${st}`));
      });
      lines.push("");
    }
    if (r.recommended_next_15_min) {
      lines.push(`**Next 15 Minutes:** ${r.recommended_next_15_min}`);
    }
    return lines.join("\n");
  }

  function renderWorkbench() {
    const el = document.getElementById("view-workbench");
    // Prune any IDs that were deleted since selection
    const validIdSet = new Set(state.ideas.map((i) => i.id));
    for (const sid of Array.from(state.wbSelectedIds)) {
      if (!validIdSet.has(sid)) state.wbSelectedIds.delete(sid);
    }
    const prevListScroll = el.querySelector(".wb-idea-list")?.scrollTop || 0;
    const activeRun = state.wbActiveRun;
    const res = activeRun?.result || null;

    const modeMeta = [
      { id: "compare", label: "Compare", hint: "Scoreboard, trade-offs, best now vs long-term" },
      { id: "evaluate", label: "Critique", hint: "Blunt, honest review: cut, merge, or build" },
      { id: "synthesize_roadmap", label: "Synthesized Roadmap", hint: "Order selected ideas into one phased execution plan" },
      { id: "custom", label: "Custom Q&A", hint: "Ask any custom question across selected ideas & notes" },
    ];

    el.innerHTML = `
      <div class="wb-layout">
        <div class="stack">
          <div class="card">
            <div class="row-between mb-12">
              <div>
                <h3 style="margin:0;font-size:15.5px;" id="wbSelectedCount">1. Select Ideas to Read (${state.wbSelectedIds.size} selected)</h3>
                <div class="sub">The LLM reads titles, scores, rationales, skills, summary notes, and every timestamped research note.</div>
              </div>
              <div class="btn-row" style="gap:6px;">
                <button class="chip-btn" type="button" id="wbPickFocus">Active Focus</button>
                <button class="chip-btn" type="button" id="wbPickTop5">Top 5 ROI</button>
                <button class="chip-btn" type="button" id="wbPickAll">All</button>
                <button class="chip-btn" type="button" id="wbPickClear">Clear</button>
              </div>
            </div>
            <input class="input mb-12" id="wbFilterInput" value="${esc(state.wbFilter)}" placeholder="Filter ideas by title or category…" />
            <div class="wb-idea-list">
              ${renderWorkbenchIdeaListHtml()}
            </div>
          </div>

          <div class="card">
            <h3 style="margin:0 0 8px;font-size:15.5px;">2. Mode &amp; Extra Context</h3>
            <div class="wb-mode-grid mb-12">
              ${modeMeta.map((m) => `
                <button type="button" class="wb-mode-btn ${state.wbMode === m.id ? "active" : ""}" data-wb-mode="${m.id}">
                  <strong>${esc(m.label)}</strong>
                  <span>${esc(m.hint)}</span>
                </button>
              `).join("")}
            </div>
            <label class="sub" style="display:block;margin-bottom:5px;">Question, Goal, or Constraint (Optional)</label>
            <textarea class="textarea mb-12" id="wbPromptInput" style="min-height:70px;" placeholder="e.g. Which 2 combine into the strongest weekend build for my goals? Be honest about what I should drop.">${esc(state.wbPrompt)}</textarea>

            <label class="sub" style="display:block;margin-bottom:5px;">Extra Unsaved Notes / Fresh Ideas (Optional)</label>
            <textarea class="textarea mb-12" id="wbExtraNotesInput" style="min-height:92px;" placeholder="Paste extra raw notes, links, constraints, or fresh thoughts to evaluate alongside the selected Atlas ideas…">${esc(state.wbExtraNotes)}</textarea>

            <div class="row-between" style="flex-wrap:wrap;gap:10px;">
              <select class="select" id="wbProviderSel" style="width:auto;">
                <option value="auto" ${state.wbProvider === "auto" ? "selected" : ""}>Auto Engine (Best Available)</option>
                <option value="openai" ${state.wbProvider === "openai" ? "selected" : ""}>OpenAI (GPT)</option>
                <option value="gemini" ${state.wbProvider === "gemini" ? "selected" : ""}>Google Gemini</option>
                <option value="offline" ${state.wbProvider === "offline" ? "selected" : ""}>Offline Heuristic (Instant)</option>
              </select>
              <button class="primary-btn" id="wbRunBtn" type="button" ${state.wbRunning ? "disabled" : ""}>
                ${state.wbRunning ? "Evaluating…" : "Run Analysis"}
              </button>
            </div>
          </div>
        </div>

        <div class="stack">
          ${res ? `
            <div class="card wb-result-card">
              <div class="row-between mb-12" style="flex-wrap:wrap;gap:8px;">
                <div class="btn-row" style="gap:6px;">
                  <span class="badge blue">${esc(wbModeLabel(activeRun.mode))}</span>
                  ${sourceBadge(activeRun.provider)}
                  <span class="sub mono-meta">${esc(activeRun.created_at || "")}</span>
                </div>
                <div class="btn-row" style="gap:6px;">
                  <button class="ghost-btn" id="wbCopyMdBtn" type="button">Copy Markdown</button>
                  ${(res.synthesized_phases || []).length ? `<button class="primary-btn" id="wbSaveRoadmapBtn" type="button">Save as Roadmap Idea</button>` : ""}
                </div>
              </div>

              <h2 style="margin:0 0 6px;font-size:21px;letter-spacing:-0.4px;">${esc(res.headline || "Analysis")}</h2>
              <p style="margin:0 0 14px;color:var(--ink-muted);">${fmtInline(res.executive_summary || "")}</p>

              ${(res.winner_now || res.winner_long_term) ? `
                <div class="grid-2 mb-16">
                  <div class="wb-winner-tile">
                    <div class="eyebrow-label">Best Immediate Win</div>
                    <strong>${esc(res.winner_now || "—")}</strong>
                  </div>
                  <div class="wb-winner-tile">
                    <div class="eyebrow-label">Strongest Long-Term Bet</div>
                    <strong>${esc(res.winner_long_term || "—")}</strong>
                  </div>
                </div>
              ` : ""}

              ${res.recommended_next_15_min ? `
                <div class="bp-first15 mb-16">
                  <h4>Next 15 Minutes</h4>
                  <div style="font-size:14px;font-weight:500;">${fmtInline(res.recommended_next_15_min)}</div>
                </div>
              ` : ""}

              ${(res.comparison_rows || []).length ? `
                <div class="mb-16">
                  <h3 style="margin:0 0 8px;font-size:14.5px;">Comparison Table</h3>
                  <div class="table-wrap">
                    <table class="data-table">
                      <thead>
                        <tr><th>Idea</th><th>Diff</th><th>Val</th><th>Ind</th><th>Time</th><th>Biggest Risk</th></tr>
                      </thead>
                      <tbody>
                        ${res.comparison_rows.map((row) => `
                          <tr>
                            <td><strong>${esc(row.title)}</strong><div class="sub">${fmtInline(row.unique_edge || "")}</div></td>
                            <td class="mono-num">${row.difficulty}</td>
                            <td class="mono-num">${row.usefulness}</td>
                            <td class="mono-num">${row.industry}</td>
                            <td class="sub">${esc(row.est_time || "")}</td>
                            <td class="sub">${fmtInline(row.biggest_risk || "")}</td>
                          </tr>
                        `).join("")}
                      </tbody>
                    </table>
                  </div>
                </div>
              ` : ""}

              ${(res.verdicts || []).length ? `
                <div class="mb-16">
                  <h3 style="margin:0 0 8px;font-size:14.5px;">Honest Verdicts</h3>
                  <div class="stack" style="gap:8px;">
                    ${res.verdicts.map((v) => {
                      const cls = v.stance === "Build Now" ? "green" : (v.stance === "Park" ? "red" : (v.stance === "Merge" ? "purple" : "amber"));
                      return `
                        <div class="ref-card">
                          <div class="row-between" style="gap:8px;">
                            <strong>${esc(v.title)}</strong>
                            <span class="badge ${cls}">${esc(v.stance)}</span>
                          </div>
                          <div class="sub" style="margin-top:4px;">${fmtInline(v.reason || "")}</div>
                        </div>
                      `;
                    }).join("")}
                  </div>
                </div>
              ` : ""}

              ${((res.blind_spots || []).length || (res.synergies || []).length) ? `
                <div class="grid-2 mb-16">
                  <div class="pitfall-box">
                    <strong>Blind Spots &amp; Assumptions</strong>
                    <ul style="margin:6px 0 0;padding-left:18px;font-size:13px;">
                      ${(res.blind_spots || []).map((b) => `<li style="margin-bottom:4px;">${fmtInline(b)}</li>`).join("") || "<li>None flagged.</li>"}
                    </ul>
                  </div>
                  <div class="ref-card">
                    <strong>Shared Skills &amp; Synergies</strong>
                    <ul style="margin:6px 0 0;padding-left:18px;font-size:13px;">
                      ${(res.synergies || []).map((s) => `<li style="margin-bottom:4px;">${fmtInline(s)}</li>`).join("") || "<li>Run with 2+ ideas to detect overlap.</li>"}
                    </ul>
                  </div>
                </div>
              ` : ""}

              ${(res.synthesized_phases || []).length ? `
                <div class="mb-16">
                  <h3 style="margin:0 0 8px;font-size:14.5px;">Synthesized Sequenced Roadmap</h3>
                  <div class="stack" style="gap:10px;">
                    ${res.synthesized_phases.map((ph) => `
                      <div class="phase-card">
                        <div class="row-between">
                          <strong>Phase ${ph.phase_num}: ${esc(ph.title)}</strong>
                          <span class="badge">${esc(ph.duration)}</span>
                        </div>
                        ${ph.goal ? `<div class="sub" style="margin:4px 0 6px;">${fmtInline(ph.goal)}</div>` : ""}
                        ${(ph.idea_titles || []).length ? `<div class="btn-row mb-8" style="gap:4px;">${ph.idea_titles.map((t) => `<span class="badge">${esc(t)}</span>`).join("")}</div>` : ""}
                        <ul style="margin:4px 0 0;padding-left:18px;font-size:13px;">
                          ${(ph.steps || []).map((s) => `<li style="margin-bottom:3px;">${fmtInline(s)}</li>`).join("")}
                        </ul>
                      </div>
                    `).join("")}
                  </div>
                </div>
              ` : ""}

              ${res.answer_markdown ? `
                <div class="ref-card">
                  <div class="eyebrow-label mb-8">Full Synthesis</div>
                  <div class="wb-answer-text">${fmtInline(res.answer_markdown).replace(/\n/g, "<br>")}</div>
                </div>
              ` : ""}
            </div>
          ` : `
            <div class="card empty-state-card">
              <div class="eyebrow-label">Ready</div>
              <h3 style="margin:6px 0;">Select ideas or paste notes on the left</h3>
              <p class="sub" style="max-width:460px;margin:0 auto;">Compare projects head-to-head, stress-test assumptions with honest critique, or combine several notes into one sequenced roadmap. Works offline immediately or with your OpenAI / Gemini key.</p>
            </div>
          `}

          <div class="card">
            <div class="row-between mb-8">
              <h3 style="margin:0;font-size:14.5px;">Saved Evaluation History (${state.workbenchRuns.length})</h3>
            </div>
            ${state.workbenchRuns.length ? `
              <div class="stack" style="gap:6px;">
                ${state.workbenchRuns.map((run) => `
                  <div class="wb-history-row ${activeRun?.id === run.id ? "active" : ""}">
                    <button type="button" class="wb-history-open" data-wb-open="${run.id}">
                      <strong>${esc(run.result?.headline || wbModeLabel(run.mode))}</strong>
                      <span class="sub">${esc(wbModeLabel(run.mode))} · ${esc(run.provider)} · ${(run.idea_ids || []).length} idea(s) · ${esc(run.created_at)}</span>
                    </button>
                    <button type="button" class="icon-btn" data-wb-del="${run.id}" aria-label="Delete run" title="Delete saved run">✕</button>
                  </div>
                `).join("")}
              </div>
            ` : `<div class="sub">No saved runs yet. Every evaluation you run is kept here automatically.</div>`}
          </div>
        </div>
      </div>
    `;

    // Wire selector controls (partial DOM updates prevent flicker & preserve result card)
    const wbListEl = el.querySelector(".wb-idea-list");
    if (wbListEl) {
      if (prevListScroll > 0) wbListEl.scrollTop = prevListScroll;
      bindWorkbenchIdeaCheckboxes(wbListEl);
    }
    document.getElementById("wbFilterInput").oninput = (e) => {
      state.wbFilter = e.target.value;
      updateWorkbenchSelectionDom();
    };
    document.getElementById("wbPickFocus").onclick = () => {
      state.wbSelectedIds = new Set(state.ideas.filter((i) => i.status === "in_progress" || i.status === "next_up" || i.pinned).map((i) => i.id));
      updateWorkbenchSelectionDom();
    };
    document.getElementById("wbPickTop5").onclick = () => {
      const top = [...state.ideas].sort((a, b) => b.roi_score - a.roi_score).slice(0, 5);
      state.wbSelectedIds = new Set(top.map((i) => i.id));
      updateWorkbenchSelectionDom();
    };
    document.getElementById("wbPickAll").onclick = () => {
      state.wbSelectedIds = new Set(state.ideas.map((i) => i.id));
      updateWorkbenchSelectionDom();
    };
    document.getElementById("wbPickClear").onclick = () => {
      state.wbSelectedIds.clear();
      updateWorkbenchSelectionDom();
    };
    el.querySelectorAll("[data-wb-mode]").forEach((btn) => {
      btn.onclick = () => {
        state.wbMode = btn.dataset.wbMode;
        renderWorkbench();
      };
    });
    document.getElementById("wbPromptInput").oninput = (e) => { state.wbPrompt = e.target.value; };
    document.getElementById("wbExtraNotesInput").oninput = (e) => { state.wbExtraNotes = e.target.value; };
    document.getElementById("wbProviderSel").onchange = (e) => { state.wbProvider = e.target.value; };

    document.getElementById("wbRunBtn").onclick = async () => {
      const ids = Array.from(state.wbSelectedIds);
      if (!ids.length && !state.wbExtraNotes.trim()) {
        return toast("Select at least one idea or paste extra notes first");
      }
      state.wbRunning = true;
      renderWorkbench();
      try {
        const resp = await api("/api/workbench/run", {
          method: "POST",
          body: JSON.stringify({
            mode: state.wbMode,
            idea_ids: ids,
            prompt: state.wbPrompt,
            extra_notes: state.wbExtraNotes,
            provider: state.wbProvider,
          }),
        });
        state.wbActiveRun = resp.run;
        state.workbenchRuns = [resp.run, ...state.workbenchRuns.filter((x) => x.id !== resp.run.id)];
        updateSidebarChrome();
        toast(resp.notice || `Evaluated via ${resp.run.provider.toUpperCase()} (${resp.latency_ms} ms)`);
      } catch (err) {
        toast(err.message || "Workbench run failed");
      } finally {
        state.wbRunning = false;
        renderWorkbench();
      }
    };

    const copyBtn = document.getElementById("wbCopyMdBtn");
    if (copyBtn && activeRun) {
      copyBtn.onclick = async () => {
        try {
          await copyTextToClipboard(workbenchRunToMarkdown(activeRun));
          toast("Evaluation copied as Markdown");
        } catch {
          toast("Clipboard unavailable");
        }
      };
    }
    const saveRmBtn = document.getElementById("wbSaveRoadmapBtn");
    if (saveRmBtn && activeRun) {
      saveRmBtn.onclick = async () => {
        saveRmBtn.disabled = true;
        try {
          const resp = await api("/api/workbench/save-roadmap", {
            method: "POST",
            body: JSON.stringify({ run_id: activeRun.id }),
          });
          await loadBootstrap();
          toast(`Saved "${resp.idea.title}" to your Atlas!`);
          openRoadmapModal(resp.idea.id);
        } catch (err) {
          saveRmBtn.disabled = false;
          toast(err.message || "Failed to save roadmap");
        }
      };
    }

    el.querySelectorAll("[data-wb-open]").forEach((btn) => {
      btn.onclick = () => {
        const rid = Number(btn.dataset.wbOpen);
        state.wbActiveRun = state.workbenchRuns.find((r) => r.id === rid) || null;
        renderWorkbench();
      };
    });
    el.querySelectorAll("[data-wb-del]").forEach((btn) => {
      btn.onclick = async () => {
        const rid = Number(btn.dataset.wbDel);
        if (!confirm("Delete this saved evaluation from history?")) return;
        btn.disabled = true;
        try {
          await api(`/api/workbench/runs/${rid}`, { method: "DELETE" });
          state.workbenchRuns = state.workbenchRuns.filter((r) => r.id !== rid);
          if (state.wbActiveRun?.id === rid) state.wbActiveRun = state.workbenchRuns[0] || null;
          updateSidebarChrome();
          renderWorkbench();
          toast("Saved evaluation deleted");
        } catch (err) {
          btn.disabled = false;
          toast(err.message || "Delete failed");
        }
      };
    });
  }

  /* ==================== BOOT ==================== */
  function wireGlobal() {
    document.querySelectorAll(".nav-btn").forEach((b) => {
      b.onclick = () => switchView(b.dataset.view);
    });
    const mobBtn = document.getElementById("mobileNavBtn");
    const scrim = document.getElementById("sidebarScrim");
    const sb = document.getElementById("sidebar");
    if (mobBtn && sb && scrim) {
      mobBtn.onclick = () => {
        const opening = !sb.classList.contains("open");
        sb.classList.toggle("open", opening);
        scrim.classList.toggle("hidden", !opening);
        mobBtn.setAttribute("aria-expanded", String(opening));
      };
      scrim.onclick = closeMobileSidebar;
    }
    document.getElementById("reopenGuideBtn").onclick = async () => {
      state.settings.onboarding_dismissed = false;
      localStorage.removeItem("iat_hide_guide");
      switchView("explore");
      try {
        await api("/api/settings", { method: "PUT", body: JSON.stringify({ onboarding_dismissed: false }) });
      } catch (err) {
        toast(err.message);
      }
    };
    document.getElementById("themeToggleBtn").onclick = async () => {
      const next = state.settings.theme === "dark" ? "light" : "dark";
      applyTheme(next);
      try {
        await api("/api/settings", { method: "PUT", body: JSON.stringify({ theme: next }) });
      } catch (err) {
        toast(err.message);
      }
    };
    document.getElementById("bpCloseBtn").onclick = closeRoadmapModal;
    document.getElementById("roadmapModal").onclick = (e) => { if (e.target.id === "roadmapModal") closeRoadmapModal(); };
    document.getElementById("createCloseBtn").onclick = closeCreateIdeaModal;
    document.getElementById("createIdeaModal").onclick = (e) => { if (e.target.id === "createIdeaModal") closeCreateIdeaModal(); };
    document.getElementById("openCmdPaletteBtn").onclick = openCmdPalette;
    const cmdM = document.getElementById("cmdPaletteModal");
    const cmdInp = document.getElementById("cmdPaletteInput");
    if (cmdM && cmdInp) {
      cmdM.onclick = (e) => { if (e.target.id === "cmdPaletteModal") closeCmdPalette(); };
      cmdInp.oninput = (e) => {
        cmdActiveIndex = 0;
        cmdFilteredItems = getCommandItems(e.target.value);
        renderCmdPaletteList();
      };
      cmdInp.onkeydown = (e) => {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          cmdActiveIndex = Math.min(cmdActiveIndex + 1, Math.max(0, cmdFilteredItems.length - 1));
          renderCmdPaletteList();
          document.querySelector(".cmd-item.active")?.scrollIntoView({ block: "nearest" });
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          cmdActiveIndex = Math.max(cmdActiveIndex - 1, 0);
          renderCmdPaletteList();
          document.querySelector(".cmd-item.active")?.scrollIntoView({ block: "nearest" });
        } else if (e.key === "Enter" && cmdFilteredItems[cmdActiveIndex]) {
          e.preventDefault();
          const picked = cmdFilteredItems[cmdActiveIndex];
          closeCmdPalette();
          picked.run();
        }
      };
    }
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const m = document.getElementById("cmdPaletteModal");
        if (m && !m.classList.contains("hidden")) closeCmdPalette();
        else openCmdPalette();
        return;
      }
      if (e.key === "Escape") {
        // Close ONLY the topmost open overlay
        const cmdOpen = !document.getElementById("cmdPaletteModal")?.classList.contains("hidden");
        const createOpen = !document.getElementById("createIdeaModal")?.classList.contains("hidden");
        const bpOpen = !document.getElementById("roadmapModal")?.classList.contains("hidden");
        const sbOpen = document.getElementById("sidebar")?.classList.contains("open");
        if (cmdOpen) closeCmdPalette();
        else if (createOpen) closeCreateIdeaModal();
        else if (bpOpen) closeRoadmapModal();
        else if (sbOpen) closeMobileSidebar();
      }
      const tag = document.activeElement?.tagName;
      const anyModalOpen = !document.getElementById("cmdPaletteModal")?.classList.contains("hidden")
        || !document.getElementById("roadmapModal")?.classList.contains("hidden")
        || !document.getElementById("createIdeaModal")?.classList.contains("hidden");
      if (e.key === "/" && state.view === "explore" && !anyModalOpen && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
        const s = document.getElementById("searchInput");
        if (s) { e.preventDefault(); s.focus(); }
      }
    });
    // Keyboard Enter/Space activation for .idea-card, tr[data-open-idea], and .skill-bar-row tiles
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const openTarget = e.target?.closest?.(".idea-card[data-open-idea], tr[data-open-idea]");
      if (openTarget && e.target === openTarget) {
        e.preventDefault();
        openRoadmapModal(Number(openTarget.dataset.openIdea));
        return;
      }
      const skillRow = e.target?.closest?.(".skill-bar-row[data-jump-skill]");
      if (skillRow && e.target === skillRow) {
        e.preventDefault();
        state.filterSkill = skillRow.dataset.jumpSkill;
        state.filterCat = "all";
        state.filterStatus = "all";
        switchView("explore");
      }
    });
  }

  async function init() {
    wireGlobal();
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }
    await loadBootstrap();
    renderView();
  }

  init().catch((err) => {
    console.error(err);
    toast("Failed to connect to Idea Atlas local server");
  });
})();
