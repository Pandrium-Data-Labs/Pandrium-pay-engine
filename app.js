/* Pandrium Pay Engine — vanilla JS, no dependencies.
 * Source of truth: data.json in the repo. Edits are committed back via the GitHub Contents API.
 * localStorage holds only (a) GitHub connection config and (b) a local unsaved-edits draft. */

"use strict";

/* ----------------------------------------------------------------------------
 * Embedded seed — identical to data.json. Used as fallback if fetch fails.
 * ------------------------------------------------------------------------- */
const SEED = {
  settings: { reservePct: 0.30, bufferMonths: 1 },
  people: [
    { name: "Founder A", role: "Founder", basis: "Equal", hourly: 0, retainer: 0, deliverable: 0, active: "Y" },
    { name: "Founder B", role: "Founder", basis: "Equal", hourly: 0, retainer: 0, deliverable: 0, active: "Y" },
    { name: "Founder C", role: "Founder", basis: "Equal", hourly: 0, retainer: 0, deliverable: 0, active: "Y" },
    { name: "Founder D", role: "Founder", basis: "Equal", hourly: 0, retainer: 0, deliverable: 0, active: "Y" },
    { name: "Ravi (Dev)", role: "Contractor", basis: "Hourly", hourly: 600, retainer: 0, deliverable: 0, active: "Y" },
    { name: "Meera (Design)", role: "Contractor", basis: "Retainer", hourly: 0, retainer: 40000, deliverable: 0, active: "Y" },
    { name: "Arjun (QA)", role: "Contractor", basis: "Per-deliverable", hourly: 0, retainer: 0, deliverable: 5000, active: "Y" }
  ],
  projects: [
    { code: "CLT-001", client: "Acme Corp", type: "Retainer", value: 200000, status: "Active" },
    { code: "CLT-002", client: "Beta Ltd", type: "Project", value: 150000, status: "Active" }
  ],
  workLog: [
    { date: "2026-06-30", person: "Ravi (Dev)", project: "CLT-001", qty: 80, approved: "Y" },
    { date: "2026-06-30", person: "Meera (Design)", project: "CLT-001", qty: 1, approved: "Y" },
    { date: "2026-06-30", person: "Arjun (QA)", project: "CLT-002", qty: 6, approved: "Y" },
    { date: "2026-07-31", person: "Ravi (Dev)", project: "CLT-001", qty: 70, approved: "Y" },
    { date: "2026-07-31", person: "Meera (Design)", project: "CLT-001", qty: 1, approved: "Y" }
  ],
  revenue: [
    { date: "2026-06-15", project: "CLT-001", invoiced: 200000, received: 200000 },
    { date: "2026-06-20", project: "CLT-002", invoiced: 150000, received: 100000 },
    { date: "2026-07-15", project: "CLT-001", invoiced: 200000, received: 200000 }
  ],
  costs: [
    { date: "2026-06-30", project: "CLT-001", desc: "Cloud hosting", amount: 10000 },
    { date: "2026-06-30", project: "CLT-002", desc: "Third-party API", amount: 8000 }
  ]
};

/* ----------------------------------------------------------------------------
 * Pure pay-model calculation. The principle: contractors are paid before
 * founders take anything; founders absorb the variability.
 * ------------------------------------------------------------------------- */

function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function monthOf(date) { return (date || "").slice(0, 7); }

/** Contractor pay for one work-log row. 0 unless approved; 0 for founders. */
function payForRow(row, peopleByName) {
  if (row.approved !== "Y") return 0;
  const p = peopleByName[row.person];
  if (!p) return 0;
  if (p.role === "Founder") return 0;
  const qty = num(row.qty);
  switch (p.basis) {
    case "Hourly": return qty * num(p.hourly);
    case "Per-deliverable": return qty * num(p.deliverable);
    case "Retainer": return num(p.retainer);
    default: return 0;
  }
}

function peopleIndex(data) {
  const ix = Object.create(null);
  for (const p of data.people) ix[p.name] = p;
  return ix;
}

/** One row per month, with the full waterfall. */
function computeMonthly(data) {
  const reservePct = num(data.settings && data.settings.reservePct);
  const nFounders = data.people.filter(p => p.role === "Founder").length;
  const byName = peopleIndex(data);

  const months = new Set();
  data.revenue.forEach(r => { if (r.date) months.add(monthOf(r.date)); });
  data.costs.forEach(c => { if (c.date) months.add(monthOf(c.date)); });
  data.workLog.forEach(w => { if (w.date) months.add(monthOf(w.date)); });

  return [...months].sort().map(m => {
    const revenue = data.revenue
      .filter(r => monthOf(r.date) === m)
      .reduce((s, r) => s + num(r.received), 0);
    const costs = data.costs
      .filter(c => monthOf(c.date) === m)
      .reduce((s, c) => s + num(c.amount), 0);
    const contractorPay = data.workLog
      .filter(w => monthOf(w.date) === m)
      .reduce((s, w) => s + payForRow(w, byName), 0);

    const operatingCash = revenue - costs - contractorPay;
    const reserve = reservePct * Math.max(0, operatingCash);
    const founderPool = operatingCash - reserve;
    const perFounder = nFounders > 0 ? founderPool / nFounders : 0;
    const status = operatingCash < 0 ? "Buffer draw" : "OK";

    return { month: m, revenue, costs, contractorPay, operatingCash, reserve, founderPool, perFounder, status };
  });
}

function computeTotals(monthly) {
  return monthly.reduce((t, m) => {
    t.revenue += m.revenue;
    t.costs += m.costs;
    t.contractorPay += m.contractorPay;
    t.reserve += m.reserve;
    t.founderPool += m.founderPool;
    t.perFounderTotal += m.perFounder;
    if (m.status === "Buffer draw") t.bufferDrawMonths += 1;
    return t;
  }, { revenue: 0, costs: 0, contractorPay: 0, reserve: 0, founderPool: 0, perFounderTotal: 0, bufferDrawMonths: 0 });
}

/** Per-contractor pay per month, plus founder distribution rows. */
function computePayout(data) {
  const byName = peopleIndex(data);
  const monthly = computeMonthly(data);
  const months = monthly.map(m => m.month);
  const contractors = data.people.filter(p => p.role === "Contractor");

  const rows = contractors.map(p => {
    const perMonth = {};
    let total = 0;
    for (const m of months) {
      const pay = data.workLog
        .filter(w => w.person === p.name && monthOf(w.date) === m)
        .reduce((s, w) => s + payForRow(w, byName), 0);
      perMonth[m] = pay;
      total += pay;
    }
    return { name: p.name, perMonth, total };
  });

  const perFounder = {}, founderTotalDist = {};
  for (const m of monthly) { perFounder[m.month] = m.perFounder; founderTotalDist[m.month] = m.founderPool; }

  return { months, rows, perFounder, founderTotalDist, monthly };
}

function computeProjects(data) {
  const byName = peopleIndex(data);
  return data.projects.map(pr => {
    const revenue = data.revenue.filter(r => r.project === pr.code).reduce((s, r) => s + num(r.received), 0);
    const costs = data.costs.filter(c => c.project === pr.code).reduce((s, c) => s + num(c.amount), 0);
    const contractorPay = data.workLog.filter(w => w.project === pr.code).reduce((s, w) => s + payForRow(w, byName), 0);
    const margin = revenue - costs - contractorPay;
    const marginPct = revenue > 0 ? (margin / revenue) * 100 : 0;
    return { code: pr.code, client: pr.client, revenue, costs, contractorPay, margin, marginPct };
  });
}

/* Export calc for the Node acceptance check; harmless in the browser. */
if (typeof module !== "undefined" && module.exports) {
  module.exports = { payForRow, computeMonthly, computeTotals, computeProjects, computePayout, monthOf, SEED };
}

/* ----------------------------------------------------------------------------
 * Everything below is browser-only.
 * ------------------------------------------------------------------------- */
if (typeof document !== "undefined") {

  /* ---- formatting ---- */
  const fmtR = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
  function money(v) {
    const n = num(v);
    if (n === 0) return "–"; // en dash
    if (n < 0) return "(" + fmtR.format(Math.abs(n)) + ")";
    return fmtR.format(n);
  }
  function pct(n) { return (num(n)).toFixed(1) + "%"; }

  /* ---- state ---- */
  const CFG_KEY = "pandrium_gh_config";
  const DRAFT_KEY = "pandrium_draft";
  let state = { data: clone(SEED) };
  let dirty = false;
  let currentView = "dashboard";

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function getConfig() {
    try { return JSON.parse(localStorage.getItem(CFG_KEY)) || {}; }
    catch (_) { return {}; }
  }
  function setConfig(cfg) { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); }

  function saveDraft() { localStorage.setItem(DRAFT_KEY, JSON.stringify(state.data)); }
  function clearDraft() { localStorage.removeItem(DRAFT_KEY); }

  function markDirty() {
    dirty = true;
    saveDraft();
    updateDirtyIndicator();
  }
  function markClean() {
    dirty = false;
    clearDraft();
    updateDirtyIndicator();
  }
  function updateDirtyIndicator() {
    const el = document.getElementById("dirtyBadge");
    if (!el) return;
    el.hidden = !dirty;
    const discard = document.getElementById("discardBtn");
    if (discard) discard.hidden = !dirty;
  }

  /* ---- toast ---- */
  let toastTimer = null;
  function toast(msg, kind) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.className = "toast show " + (kind || "");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = "toast"; }, 4200);
  }

  /* ---- UTF-8 safe base64 (data contains the rupee symbol) ---- */
  function toBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  /* ---- column specs for editable tables ---- */
  const ROLES = ["Founder", "Contractor"];
  const BASES = ["Equal", "Hourly", "Retainer", "Per-deliverable"];
  const PTYPES = ["Retainer", "Project", "Milestone"];
  const PSTATUS = ["Active", "Paused", "Closed"];
  const YN = ["Y", "N"];

  const SECTIONS = {
    people: {
      label: "People",
      blank: () => ({ name: "", role: "Contractor", basis: "Hourly", hourly: 0, retainer: 0, deliverable: 0, active: "Y" }),
      cols: [
        { key: "name", type: "text", head: "Name" },
        { key: "role", type: "select", opts: ROLES, head: "Role" },
        { key: "basis", type: "select", opts: BASES, head: "Basis" },
        { key: "hourly", type: "num", head: "Hourly ₹", num: true },
        { key: "retainer", type: "num", head: "Retainer ₹", num: true },
        { key: "deliverable", type: "num", head: "Deliverable ₹", num: true },
        { key: "active", type: "select", opts: YN, head: "Active" }
      ]
    },
    projects: {
      label: "Projects",
      blank: () => ({ code: "", client: "", type: "Project", value: 0, status: "Active" }),
      cols: [
        { key: "code", type: "text", head: "Code" },
        { key: "client", type: "text", head: "Client" },
        { key: "type", type: "select", opts: PTYPES, head: "Type" },
        { key: "value", type: "num", head: "Value ₹", num: true },
        { key: "status", type: "select", opts: PSTATUS, head: "Status" }
      ]
    },
    workLog: {
      label: "Work log",
      blank: () => ({ date: "", person: "", project: "", qty: 0, approved: "Y" }),
      cols: [
        { key: "date", type: "date", head: "Date" },
        { key: "person", type: "people", head: "Person" },
        { key: "project", type: "projects", head: "Project" },
        { key: "qty", type: "num", head: "Qty", num: true },
        { key: "approved", type: "select", opts: YN, head: "Approved" },
        { key: "__pay", type: "computed", head: "Pay" }
      ]
    },
    revenue: {
      label: "Revenue",
      blank: () => ({ date: "", project: "", invoiced: 0, received: 0 }),
      cols: [
        { key: "date", type: "date", head: "Date" },
        { key: "project", type: "projects", head: "Project" },
        { key: "invoiced", type: "num", head: "Invoiced ₹", num: true },
        { key: "received", type: "num", head: "Received ₹", num: true }
      ]
    },
    costs: {
      label: "Costs",
      blank: () => ({ date: "", project: "", desc: "", amount: 0 }),
      cols: [
        { key: "date", type: "date", head: "Date" },
        { key: "project", type: "projects", head: "Project" },
        { key: "desc", type: "text", head: "Description" },
        { key: "amount", type: "num", head: "Amount ₹", num: true }
      ]
    }
  };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, c =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function optionList(opts, selected) {
    return opts.map(o => `<option value="${esc(o)}"${o === selected ? " selected" : ""}>${esc(o)}</option>`).join("");
  }

  function cellInput(section, idx, col, row) {
    const v = row[col.key];
    const da = `data-section="${section}" data-idx="${idx}" data-field="${col.key}"`;
    switch (col.type) {
      case "text":
        return `<input type="text" ${da} value="${esc(v)}">`;
      case "date":
        return `<input type="date" ${da} value="${esc(v)}">`;
      case "num":
        return `<input type="number" step="any" class="mono num" ${da} value="${esc(v)}">`;
      case "select":
        return `<select ${da}>${optionList(col.opts, v)}</select>`;
      case "people": {
        const names = state.data.people.map(p => p.name);
        if (v && !names.includes(v)) names.push(v);
        return `<select ${da}><option value="">—</option>${optionList(names, v)}</select>`;
      }
      case "projects": {
        const codes = state.data.projects.map(p => p.code);
        if (v && !codes.includes(v)) codes.push(v);
        return `<select ${da}><option value="">—</option>${optionList(codes, v)}</select>`;
      }
      case "computed":
        return `<span class="mono num pay" data-payidx="${idx}">${money(payForRow(row, peopleIndex(state.data)))}</span>`;
    }
    return "";
  }

  function renderTable(section) {
    const spec = SECTIONS[section];
    const rows = state.data[section];
    const thead = "<tr>" + spec.cols.map(c => `<th${c.num || c.type === "computed" ? ' class="r"' : ""}>${esc(c.head)}</th>`).join("") + "<th class=\"r\"></th></tr>";
    const body = rows.map((row, idx) => {
      const tds = spec.cols.map(c => `<td${c.num || c.type === "computed" ? ' class="r"' : ""}>${cellInput(section, idx, c, row)}</td>`).join("");
      return `<tr>${tds}<td class="r"><button class="rm" data-rm="${section}" data-idx="${idx}" aria-label="Remove row">✕</button></td></tr>`;
    }).join("");
    return `
      <div class="view-head">
        <h2>${esc(spec.label)}</h2>
        <button class="btn" data-add="${section}">+ Add row</button>
      </div>
      <div class="table-wrap">
        <table class="grid"><thead>${thead}</thead><tbody>${body || `<tr><td colspan="${spec.cols.length + 1}" class="empty">No rows yet.</td></tr>`}</tbody></table>
      </div>`;
  }

  /* ---- dashboard ---- */
  function kpiCard(label, value, tone) {
    return `<div class="kpi ${tone || ""}"><div class="kpi-label">${esc(label)}</div><div class="kpi-value mono">${value}</div></div>`;
  }

  function renderWaterfall(totals) {
    const rev = totals.revenue;
    const segs = [
      { label: "Costs", value: totals.costs, cls: "seg-costs" },
      { label: "Contractor pay", value: totals.contractorPay, cls: "seg-contractor" },
      { label: "Reserve", value: totals.reserve, cls: "seg-reserve" },
      { label: "Founder pool", value: Math.max(0, totals.founderPool), cls: "seg-founder" }
    ];
    const bar = rev > 0
      ? segs.map(s => {
          const w = Math.max(0, (s.value / rev) * 100);
          if (w <= 0) return "";
          return `<div class="seg ${s.cls}" style="width:${w}%" title="${esc(s.label)}: ${money(s.value)}"></div>`;
        }).join("")
      : `<div class="seg seg-empty" style="width:100%"></div>`;
    const legend = segs.map(s => {
      const per = rev > 0 ? (s.value / rev) * 100 : 0;
      return `<li><span class="dot ${s.cls}"></span><span class="lg-label">${esc(s.label)}</span>
        <span class="mono lg-amt">${money(s.value)}</span>
        <span class="mono lg-per">₹${per.toFixed(1)}</span></li>`;
    }).join("");
    return `
      <section class="card waterfall">
        <div class="card-head">
          <h3>Allocation of every ₹100 received</h3>
          <p class="sub">Revenue flows out in order: costs, then contractors, then reserve — founders take what remains.</p>
        </div>
        <div class="bar" role="img" aria-label="Revenue allocation waterfall">${bar}</div>
        <ul class="legend">
          <li class="lg-head"><span></span><span>Segment</span><span class="r">Total</span><span class="r">per ₹100</span></li>
          ${legend}
        </ul>
      </section>`;
  }

  function renderDashboard() {
    const d = state.data;
    const monthly = computeMonthly(d);
    const totals = computeTotals(monthly);
    const nFounders = d.people.filter(p => p.role === "Founder").length;
    const payout = computePayout(d);
    const projects = computeProjects(d);

    const kpis = `
      <div class="kpi-row">
        ${kpiCard("Revenue received", money(totals.revenue), "tone-rev")}
        ${kpiCard("Contractor pay", money(totals.contractorPay), "tone-contractor")}
        ${kpiCard("Reserve set aside", money(totals.reserve), "tone-reserve")}
        ${kpiCard("Founder profit pool", money(totals.founderPool), "tone-founder")}
        ${kpiCard("Per-founder total", money(totals.perFounderTotal), "tone-founder")}
        ${kpiCard("Buffer-draw months", `<span class="${totals.bufferDrawMonths ? "warn" : ""}">${totals.bufferDrawMonths}</span>`, "tone-warn")}
      </div>`;

    const monthlyRows = monthly.map(m => `
      <tr>
        <td class="mono">${esc(m.month)}</td>
        <td class="r mono">${money(m.revenue)}</td>
        <td class="r mono">${money(m.costs)}</td>
        <td class="r mono">${money(m.contractorPay)}</td>
        <td class="r mono">${money(m.operatingCash)}</td>
        <td class="r mono">${money(m.reserve)}</td>
        <td class="r mono">${money(m.founderPool)}</td>
        <td class="r mono">${money(m.perFounder)}</td>
        <td><span class="pill ${m.status === "Buffer draw" ? "pill-warn" : "pill-ok"}">${esc(m.status)}</span></td>
      </tr>`).join("");
    const monthlyTable = `
      <section class="card">
        <div class="card-head"><h3>Monthly waterfall</h3></div>
        <div class="table-wrap"><table class="grid read">
          <thead><tr><th>Month</th><th class="r">Revenue</th><th class="r">Costs</th><th class="r">Contractor pay</th>
            <th class="r">Operating cash</th><th class="r">Reserve</th><th class="r">Founder pool</th><th class="r">Per founder</th><th>Status</th></tr></thead>
          <tbody>${monthlyRows || `<tr><td colspan="9" class="empty">No data.</td></tr>`}</tbody>
        </table></div>
      </section>`;

    const monthHeads = payout.months.map(m => `<th class="r mono">${esc(m)}</th>`).join("");
    const contractorRows = payout.rows.map(r => `
      <tr>
        <td>${esc(r.name)}</td>
        ${payout.months.map(m => `<td class="r mono">${money(r.perMonth[m])}</td>`).join("")}
        <td class="r mono strong">${money(r.total)}</td>
      </tr>`).join("");
    const perFounderTotal = payout.months.reduce((s, m) => s + payout.perFounder[m], 0);
    const distTotal = payout.months.reduce((s, m) => s + payout.founderTotalDist[m], 0);
    const founderRow = `
      <tr class="founder-row">
        <td>Each founder receives <span class="muted">(÷ ${nFounders})</span></td>
        ${payout.months.map(m => `<td class="r mono">${money(payout.perFounder[m])}</td>`).join("")}
        <td class="r mono strong">${money(perFounderTotal)}</td>
      </tr>`;
    const distRow = `
      <tr class="dist-row">
        <td>Total founder distribution</td>
        ${payout.months.map(m => `<td class="r mono">${money(payout.founderTotalDist[m])}</td>`).join("")}
        <td class="r mono strong">${money(distTotal)}</td>
      </tr>`;
    const payoutTable = `
      <section class="card">
        <div class="card-head"><h3>Payout by month</h3></div>
        <div class="table-wrap"><table class="grid read">
          <thead><tr><th>Person</th>${monthHeads}<th class="r">Total</th></tr></thead>
          <tbody>${contractorRows}${founderRow}${distRow}</tbody>
        </table></div>
      </section>`;

    const projRows = projects.map(p => `
      <tr>
        <td class="mono">${esc(p.code)}</td>
        <td>${esc(p.client)}</td>
        <td class="r mono">${money(p.revenue)}</td>
        <td class="r mono">${money(p.costs)}</td>
        <td class="r mono">${money(p.contractorPay)}</td>
        <td class="r mono ${p.margin < 0 ? "warn" : "pos"}">${money(p.margin)}</td>
        <td class="r mono">${pct(p.marginPct)}</td>
      </tr>`).join("");
    const projTable = `
      <section class="card">
        <div class="card-head"><h3>Per project</h3></div>
        <div class="table-wrap"><table class="grid read">
          <thead><tr><th>Code</th><th>Client</th><th class="r">Revenue</th><th class="r">Costs</th>
            <th class="r">Contractor pay</th><th class="r">Margin</th><th class="r">Margin %</th></tr></thead>
          <tbody>${projRows || `<tr><td colspan="7" class="empty">No projects.</td></tr>`}</tbody>
        </table></div>
      </section>`;

    return `<div class="view-head"><h2>Dashboard</h2></div>
      ${kpis}
      ${renderWaterfall(totals)}
      ${monthlyTable}
      ${payoutTable}
      ${projTable}`;
  }

  /* ---- settings ---- */
  function renderSettings() {
    const cfg = getConfig();
    const s = state.data.settings;
    return `
      <div class="view-head"><h2>Settings</h2></div>
      <section class="card">
        <div class="card-head"><h3>Pay levers</h3></div>
        <div class="form-grid">
          <label>Reserve %
            <input type="number" step="any" class="mono" id="set-reservePct" value="${num(s.reservePct) * 100}">
            <small>Share of positive operating cash held back before founders are paid.</small>
          </label>
          <label>Buffer months
            <input type="number" step="any" class="mono" id="set-bufferMonths" value="${esc(s.bufferMonths)}">
            <small>Target months of runway the reserve aims to cover.</small>
          </label>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><h3>GitHub connection</h3>
          <p class="sub">Stored in this browser only (localStorage). The token is never written to data.json or the repo.</p>
        </div>
        <div class="form-grid">
          <label>Owner <input type="text" id="gh-owner" value="${esc(cfg.owner || "")}" placeholder="your-username"></label>
          <label>Repo <input type="text" id="gh-repo" value="${esc(cfg.repo || "")}" placeholder="pandrium-pay-engine"></label>
          <label>Branch <input type="text" id="gh-branch" value="${esc(cfg.branch || "main")}"></label>
          <label>Path <input type="text" id="gh-path" value="${esc(cfg.path || "data.json")}"></label>
          <label class="wide">Fine-grained token (Contents: read &amp; write, this repo only)
            <input type="password" id="gh-token" value="${esc(cfg.token || "")}" placeholder="github_pat_…" autocomplete="off">
          </label>
        </div>
        <div class="row-actions">
          <button class="btn" id="gh-saveCfg">Save connection</button>
        </div>
      </section>`;
  }

  /* ---- view router ---- */
  const VIEWS = ["dashboard", "people", "projects", "workLog", "revenue", "costs", "settings"];
  function viewLabel(v) {
    return v === "dashboard" ? "Dashboard"
      : v === "workLog" ? "Work log"
      : v === "settings" ? "Settings"
      : SECTIONS[v] ? SECTIONS[v].label : v;
  }

  function render() {
    const main = document.getElementById("main");
    if (currentView === "dashboard") main.innerHTML = renderDashboard();
    else if (currentView === "settings") main.innerHTML = renderSettings();
    else main.innerHTML = renderTable(currentView);
    main.scrollTop = 0;
    document.querySelectorAll(".nav-item").forEach(b =>
      b.setAttribute("aria-current", b.dataset.view === currentView ? "page" : "false"));
  }

  /* recompute computed cells (work-log Pay) + dashboard without losing focus */
  function refreshComputed() {
    if (currentView === "workLog") {
      const byName = peopleIndex(state.data);
      document.querySelectorAll(".pay[data-payidx]").forEach(el => {
        const i = Number(el.dataset.payidx);
        el.textContent = money(payForRow(state.data.workLog[i], byName));
      });
    }
    if (currentView === "dashboard") render();
  }

  /* ---- GitHub save ---- */
  async function saveToGitHub() {
    const cfg = getConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      toast("Set owner, repo and token in Settings first.", "err");
      currentView = "settings"; render();
      return;
    }
    const branch = cfg.branch || "main";
    const path = (cfg.path || "data.json").replace(/^\/+/, "");
    const base = `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/contents/${encodeURI(path)}`;
    const headers = {
      "Authorization": "Bearer " + cfg.token,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    };
    const btn = document.getElementById("saveBtn");
    if (btn) { btn.disabled = true; btn.textContent = "Saving…"; }
    try {
      let sha;
      const getRes = await fetch(`${base}?ref=${encodeURIComponent(branch)}`, { headers });
      if (getRes.status === 200) { sha = (await getRes.json()).sha; }
      else if (getRes.status === 404) { sha = undefined; }
      else if (getRes.status === 401) { toast("401 — bad or expired token. Check Settings.", "err"); return; }
      else { toast(`Read failed (${getRes.status}). Check owner/repo/branch.`, "err"); return; }

      const content = toBase64Utf8(JSON.stringify(state.data, null, 2));
      const body = { message: "Update data.json via Pandrium Pay Engine", content, branch };
      if (sha) body.sha = sha;

      const putRes = await fetch(base, { method: "PUT", headers, body: JSON.stringify(body) });
      if (putRes.ok) {
        markClean();
        toast("Saved — Pages will rebuild shortly.", "ok");
      } else if (putRes.status === 401) {
        toast("401 — bad or expired token.", "err");
      } else if (putRes.status === 409) {
        toast("409 — conflict. The file changed on GitHub; reload and retry.", "err");
      } else {
        const j = await putRes.json().catch(() => ({}));
        toast(`Save failed (${putRes.status})${j.message ? ": " + j.message : ""}.`, "err");
      }
    } catch (e) {
      toast("Network error during save. Are you online?", "err");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Save to GitHub"; }
    }
  }

  /* ---- event wiring ---- */
  function onMainInput(e) {
    const t = e.target;
    const section = t.dataset.section;
    if (section && t.dataset.field) {
      const idx = Number(t.dataset.idx);
      const field = t.dataset.field;
      const col = SECTIONS[section].cols.find(c => c.key === field);
      let val = t.value;
      if (col && col.num) val = val === "" ? 0 : Number(val);
      state.data[section][idx][field] = val;
      markDirty();
      refreshComputed();
      return;
    }
    // settings inputs
    if (t.id === "set-reservePct") { state.data.settings.reservePct = (Number(t.value) || 0) / 100; markDirty(); }
    else if (t.id === "set-bufferMonths") { state.data.settings.bufferMonths = Number(t.value) || 0; markDirty(); }
  }

  function onMainClick(e) {
    const add = e.target.closest("[data-add]");
    if (add) {
      const sec = add.dataset.add;
      state.data[sec].push(SECTIONS[sec].blank());
      markDirty(); render();
      return;
    }
    const rm = e.target.closest("[data-rm]");
    if (rm) {
      const sec = rm.dataset.rm;
      state.data[sec].splice(Number(rm.dataset.idx), 1);
      markDirty(); render();
      return;
    }
    if (e.target.id === "gh-saveCfg") {
      setConfig({
        owner: val("gh-owner"), repo: val("gh-repo"),
        branch: val("gh-branch") || "main", path: val("gh-path") || "data.json",
        token: val("gh-token")
      });
      toast("Connection saved in this browser.", "ok");
    }
  }
  function val(id) { const el = document.getElementById(id); return el ? el.value.trim() : ""; }

  async function discard() {
    if (!confirm("Discard local unsaved changes and reload data.json from the repo?")) return;
    clearDraft();
    await loadData(true);
    markClean();
    render();
    toast("Local changes discarded.", "ok");
  }

  /* ---- load ---- */
  async function loadData(forceRemote) {
    try {
      const res = await fetch("./data.json", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const remote = await res.json();
      state.data = normalize(remote);
    } catch (_) {
      state.data = clone(SEED);
    }
    if (!forceRemote) {
      const draft = localStorage.getItem(DRAFT_KEY);
      if (draft) {
        try { state.data = normalize(JSON.parse(draft)); dirty = true; }
        catch (_) { /* ignore bad draft */ }
      }
    }
    updateDirtyIndicator();
  }

  /* defensively ensure all arrays/keys exist */
  function normalize(d) {
    const out = clone(SEED);
    if (d && typeof d === "object") {
      out.settings = Object.assign({}, SEED.settings, d.settings || {});
      for (const k of ["people", "projects", "workLog", "revenue", "costs"]) {
        if (Array.isArray(d[k])) out[k] = d[k];
      }
    }
    return out;
  }

  function init() {
    // build nav
    const nav = document.getElementById("nav");
    nav.innerHTML = VIEWS.map(v =>
      `<button class="nav-item" data-view="${v}" role="tab">${esc(viewLabel(v))}</button>`).join("");
    nav.addEventListener("click", e => {
      const b = e.target.closest(".nav-item");
      if (!b) return;
      currentView = b.dataset.view;
      render();
      document.getElementById("sidebar").classList.remove("open");
    });

    const main = document.getElementById("main");
    main.addEventListener("input", onMainInput);
    main.addEventListener("change", onMainInput);
    main.addEventListener("click", onMainClick);

    document.getElementById("saveBtn").addEventListener("click", saveToGitHub);
    document.getElementById("discardBtn").addEventListener("click", discard);
    document.getElementById("menuBtn").addEventListener("click", () =>
      document.getElementById("sidebar").classList.toggle("open"));

    window.addEventListener("beforeunload", e => {
      if (dirty) { e.preventDefault(); e.returnValue = ""; }
    });

    loadData(false).then(render);
  }

  document.addEventListener("DOMContentLoaded", init);
}
