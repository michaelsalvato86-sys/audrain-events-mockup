/* Concours hub: History and trends (2026-11-24). FIRST DRAFT for human, finance and counsel review.
   Back end: backend/41-history-orders.sql (Showpass order-level history, loaded by deploy/load_hist_orders.py). Loaded after admin.js, which hands over its
   helpers as window.ADM. Adds a "History and trends" page and menu item. Every number comes from an admin RPC (tix.admin_rpt_hist_*, tix.admin_hist_status);
   this page never reads a table and never receives a customer name, email or phone: it shows aggregates only. Charts are inline SVG (no library), each with a
   text title and description and its data table directly beneath. The one personal-data action, the buyer export, is admin only (the database enforces it),
   needs a written reason, is operations-only and is logged without personal data. Nothing here sends email or changes a marketing preference. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, money = A.money, n0 = A.n0, fmtDT = A.fmtDT, toast = A.toast, pill = A.pill, tile = A.tile,
    errBlock = A.errBlock, on = A.on, fld = A.fld, v = A.v, openDialog = A.openDialog, store = A.store, toCSV = A.toCSV, download = A.download,
    main = function () { return A.main(); };
  function rpc(fn, f) { return A.rpc("tix", fn, { p_app: APP, p_filters: f || {} }); }
  function isAdmin() { return A.role && A.role() === "admin"; }

  var st = document.createElement("style");
  st.textContent = ".hh-controls{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;align-items:end}" +
    ".hh-chart{width:100%;height:auto;max-width:100%;display:block}.hh-legend{display:flex;gap:16px;flex-wrap:wrap;margin:6px 0;font-size:13.5px}" +
    ".hh-sw{display:inline-block;width:22px;height:0;border-top:3px solid;vertical-align:middle;margin-right:6px}.hh-sw.b{border-top-style:dashed}" +
    ".hh-tbl{max-height:260px;overflow:auto;margin-top:8px}.hh-ax{fill:var(--muted);font-size:11px}.hh-grid{stroke:var(--grid);stroke-width:1}" +
    ".hh-note{font-size:13px;color:var(--muted);max-width:80ch}.hh-bar-a{fill:var(--s1)}.hh-bar-b{fill:var(--s2)}.hh-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:14px}" +
    "details.hh-d>summary{cursor:pointer;font-weight:600;margin-top:8px}";
  document.head.appendChild(st);

  var S = { year_a: null, year_b: null, mix_year: null, measure: "net", comps: "include", status: null };
  function sval(k) { return store.get("adm.hist." + k, null); }

  // ---------------------------------------------------------------------------------------------------- chart helpers (inline SVG, no library)
  function niceMax(x) { if (x <= 0) return 1; var p = Math.pow(10, Math.floor(Math.log10(x))), m = x / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; }
  function fmtAxis(val, kind) { return kind === "money" ? "$" + (val >= 1e6 ? (val / 1e6).toFixed(1) + "M" : val >= 1e3 ? Math.round(val / 1e3) + "k" : Math.round(val)) : (val >= 1e3 ? (val / 1e3).toFixed(val % 1e3 ? 1 : 0) + "k" : String(Math.round(val))); }
  function dt(cols, rows, tableId) {
    return '<div class="tablewrap hh-tbl"><table id="' + tableId + '"><thead><tr>' + cols.map(function (c) { return '<th scope="col"' + (c.num ? ' class="num"' : "") + ">" + esc(c.label) + "</th>"; }).join("") +
      "</tr></thead><tbody>" + (rows.length ? rows.map(function (r) { return "<tr>" + cols.map(function (c) { return "<td" + (c.num ? ' class="num"' : "") + ">" + esc(c.f(r)) + "</td>"; }).join("") + "</tr>"; }).join("") :
        '<tr><td colspan="' + cols.length + '" class="empty">No data.</td></tr>') + "</tbody></table></div>";
  }
  // two-line chart: pts arrays of {x (0 = left), lx (x label), y}; x labels given for ticks
  function lineChart(id, title, desc, sA, sB, kind, xt) {
    var W = 760, H = 320, L = 58, R = 70, T = 14, B = 44, pw = W - L - R, ph = H - T - B;
    var all = sA.pts.concat(sB.pts), xmax = Math.max.apply(null, all.map(function (p) { return p.x; }).concat([1])), ymax = niceMax(Math.max.apply(null, all.map(function (p) { return p.y; }).concat([0])));
    function X(x) { return L + pw * x / xmax; } function Y(y) { return T + ph - ph * y / ymax; }
    var g = "";
    for (var i = 0; i <= 4; i++) { var yv = ymax * i / 4; g += '<line class="hh-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(yv).toFixed(1) + '" y2="' + Y(yv).toFixed(1) + '"/><text class="hh-ax" x="' + (L - 6) + '" y="' + (Y(yv) + 4).toFixed(1) + '" text-anchor="end">' + esc(fmtAxis(yv, kind)) + "</text>"; }
    (xt || []).forEach(function (t) { g += '<text class="hh-ax" x="' + X(t.x).toFixed(1) + '" y="' + (H - B + 16) + '" text-anchor="middle">' + esc(t.label) + "</text>"; });
    function path(s) { return s.pts.map(function (p, k) { return (k ? "L" : "M") + X(p.x).toFixed(1) + " " + Y(p.y).toFixed(1); }).join(" "); }
    function endLabel(s, color) { var p = s.pts[s.pts.length - 1]; return p ? '<text x="' + (X(p.x) + 6).toFixed(1) + '" y="' + (Y(p.y) + 4).toFixed(1) + '" fill="' + color + '" font-size="12" font-weight="700">' + esc(fmtAxis(p.y, kind)) + "</text>" : ""; }
    g += '<path d="' + path(sA) + '" fill="none" stroke="var(--s1)" stroke-width="2.5" stroke-dasharray="7 4"/><path d="' + path(sB) + '" fill="none" stroke="var(--s2)" stroke-width="3"/>' + endLabel(sA, "var(--s1)") + endLabel(sB, "var(--s2)");
    g += '<text class="hh-ax" x="' + (L + pw / 2) + '" y="' + (H - 6) + '" text-anchor="middle">' + esc(sA.xlabel || "") + "</text>";
    return '<svg class="hh-chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-labelledby="' + id + 'T ' + id + 'D"><title id="' + id + 'T">' + esc(title) + '</title><desc id="' + id + 'D">' + esc(desc) + "</desc>" + g + "</svg>" +
      '<div class="hh-legend"><span><span class="hh-sw b" style="border-top-color:var(--s1)"></span>' + esc(sA.name) + '</span><span><span class="hh-sw" style="border-top-color:var(--s2)"></span>' + esc(sB.name) + "</span></div>";
  }
  // grouped columns for two seasons over categories
  function colChart(id, title, desc, cats, a, b, kind, nameA, nameB) {
    var W = 760, H = 300, L = 58, R = 10, T = 14, B = 50, pw = W - L - R, ph = H - T - B, n = Math.max(cats.length, 1), ymax = niceMax(Math.max.apply(null, a.concat(b).concat([0])));
    var step = pw / n, bw = Math.max(2, Math.min(14, step * 0.38)), g = "";
    for (var i = 0; i <= 4; i++) { var yv = ymax * i / 4, y = T + ph - ph * yv / ymax; g += '<line class="hh-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"/><text class="hh-ax" x="' + (L - 6) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end">' + esc(fmtAxis(yv, kind)) + "</text>"; }
    cats.forEach(function (c, k) {
      var cx = L + step * k + step / 2, ha = Math.max(0, ph * (a[k] || 0) / ymax), hb = Math.max(0, ph * (b[k] || 0) / ymax);
      g += '<rect class="hh-bar-a" x="' + (cx - bw - 0.5).toFixed(1) + '" y="' + (T + ph - ha).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + ha.toFixed(1) + '"/><rect class="hh-bar-b" x="' + (cx + 0.5).toFixed(1) + '" y="' + (T + ph - hb).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hb.toFixed(1) + '"/>';
      if (n <= 14 || k % Math.ceil(n / 14) === 0) g += '<text class="hh-ax" x="' + cx.toFixed(1) + '" y="' + (H - B + 14) + '" text-anchor="middle">' + esc(c) + "</text>";
    });
    return '<svg class="hh-chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-labelledby="' + id + 'T ' + id + 'D"><title id="' + id + 'T">' + esc(title) + '</title><desc id="' + id + 'D">' + esc(desc) + "</desc>" + g + "</svg>" +
      '<div class="hh-legend"><span><span class="hh-sw" style="border-top-color:var(--s1)"></span>' + esc(nameA) + '</span><span><span class="hh-sw" style="border-top-color:var(--s2)"></span>' + esc(nameB) + "</span></div>";
  }
  // horizontal bars (one season) with the value written on each bar
  function hBars(id, title, desc, items, kind) {
    var W = 760, rowH = 26, L = 250, R = 90, H = Math.max(items.length, 1) * rowH + 12, pw = W - L - R, ymax = Math.max.apply(null, items.map(function (i) { return i.value; }).concat([1])), g = "";
    items.forEach(function (it, k) {
      var y = 6 + k * rowH, w = Math.max(0, pw * it.value / ymax);
      g += '<text class="hh-ax" x="' + (L - 8) + '" y="' + (y + 16) + '" text-anchor="end" style="font-size:12px;fill:var(--fg)">' + esc(it.label.length > 38 ? it.label.slice(0, 37) + "..." : it.label) + '</text><rect class="hh-bar-a" x="' + L + '" y="' + y + '" width="' + w.toFixed(1) + '" height="18" rx="2"/>' +
        '<text x="' + (L + w + 6).toFixed(1) + '" y="' + (y + 14) + '" fill="var(--fg)" font-size="12" font-weight="700">' + esc(kind === "pct" ? (it.value * 100).toFixed(1) + "%" : n0(it.value)) + "</text>";
    });
    return '<svg class="hh-chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-labelledby="' + id + 'T ' + id + 'D"><title id="' + id + 'T">' + esc(title) + '</title><desc id="' + id + 'D">' + esc(desc) + "</desc>" + g + "</svg>";
  }

  // ---------------------------------------------------------------------------------------------------- page
  function filters(extra) { var f = { comps: S.comps }; return Object.assign(f, extra || {}); }
  VIEWS.history = function () {
    S.measure = sval("measure") || S.measure; S.comps = sval("comps") || S.comps;
    return Promise.all([A.rpc("tix", "admin_hist_status", { p_app: APP }), A.rpc("tix", "admin_hist_overview", { p_app: APP }).catch(function () { return null; })]).then(function (rs) {
      var status = rs[0]; S.overview = rs[1];
      S.status = status;
      var seasons = (status.seasons || []).map(function (s) { return s.season; });
      if (!seasons.length) {
        main().innerHTML = '<div class="view"><div class="head"><div><h1>History and trends</h1><div class="muted">Showpass order history by season.</div></div></div><div class="notice" role="status">No history is loaded yet. Apply backend/41-history-orders.sql and run deploy/load_hist_orders.py (see docs/HISTORY-IMPORT.md).</div></div>';
        return;
      }
      var last = seasons[seasons.length - 1], prev = seasons.length > 1 ? seasons[seasons.length - 2] : last;
      S.year_b = seasons.indexOf(Number(sval("year_b"))) >= 0 ? Number(sval("year_b")) : last;
      S.year_a = seasons.indexOf(Number(sval("year_a"))) >= 0 ? Number(sval("year_a")) : prev;
      S.mix_year = seasons.indexOf(Number(sval("mix_year"))) >= 0 ? Number(sval("mix_year")) : last;
      draw(seasons);
    }).catch(function (e) { main().innerHTML = '<div class="view"><div class="head"><div><h1>History and trends</h1></div></div>' + errBlock(e) + "</div>"; });
  };

  function draw(seasons) {
    var st0 = S.status, opts = function (sel) { return seasons.map(function (y) { return '<option value="' + y + '"' + (y === sel ? " selected" : "") + ">" + y + "</option>"; }).join(""); };
    var tiles = (st0.seasons || []).map(function (s) {
      return tile(s.season + " tickets", n0(s.tickets), money(s.net_cents) + " net, " + n0(s.buyers) + " buyers with an email") +
        (s.season_row ? tile(s.season + " control totals", s.ties ? "Tie" : "Differ", s.ties ? "Lines match the season totals to the cent" : "Lines differ from analytics.hist_season: see docs/HISTORY-IMPORT.md")
          : tile(s.season + " control totals", "Unreconciled", "Built from the Showpass API archive; no season total to tie to. See the totals reconciliation report"));
    }).join("");
    main().innerHTML = '<div class="view"><div class="head"><div><h1>History and trends</h1><div class="muted">Showpass order history by season: how sales built up against the event, who bought, how they paid and what it cost. Aggregates only.</div></div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="hhReports">All history reports</button>' + (isAdmin() ? '<button type="button" class="btn ghost" id="hhExport">Export buyers (operations only)</button>' : "") + "</div></div>" +
      '<div class="notice" role="status"><b>First draft for finance and counsel review.</b> This is existing customer data from a prior vendor (Showpass). Names, emails and phone numbers are not shown on this page and view-only logins never see them. The Showpass "subscribed to email" flag is stored as an imported flag only: it is not marketing consent here, and counsel review is required before any marketing use. Check figures against Showpass statements before using them outside the team.</div>' +
      hh2Banner() +
      '<section class="panel" aria-labelledby="hhCtl"><h2 id="hhCtl" class="sr">Choose seasons</h2><div class="hh-controls">' +
      fld("hhA", "Compare season", "select", S.year_a, { html: opts(S.year_a) }) + fld("hhB", "with season", "select", S.year_b, { html: opts(S.year_b) }) +
      fld("hhM", "Measure", "select", S.measure, { options: [["net", "Net sales"], ["tickets", "Tickets"], ["gross", "Gross sales"]] }) +
      fld("hhC", "Comps", "select", S.comps, { options: [["include", "Include comps"], ["exclude", "Exclude comps"], ["only", "Comps only"]] }) +
      fld("hhY", "Season for the mix charts", "select", S.mix_year, { html: opts(S.mix_year) }) + "</div></section>" +
      '<section aria-labelledby="hhK"><h2 id="hhK" class="sr">Key numbers</h2><div class="grid tiles">' + tiles + '</div></section>' +
      '<section class="panel" aria-labelledby="hhCurve"><h2 id="hhCurve">Sales curve: days before the event</h2><p class="hh-note">Cumulative, lined up on days before each season\'s event date, so the two lines compare like for like.</p><div id="hhCurveB"><p class="muted">Loading...</p></div></section>' +
      '<section class="panel" aria-labelledby="hhWeek"><h2 id="hhWeek">Weekly sales</h2><p class="hh-note">Weeks before the event (0 is event week).</p><div id="hhWeekB"><p class="muted">Loading...</p></div></section>' +
      '<div class="hh-cols"><section class="panel" aria-labelledby="hhMix"><h2 id="hhMix">Ticket type mix</h2><div id="hhMixB"><p class="muted">Loading...</p></div></section>' +
      '<section class="panel" aria-labelledby="hhPlat"><h2 id="hhPlat">Where tickets were bought</h2><div id="hhPlatB"><p class="muted">Loading...</p></div></section></div>' +
      '<section class="panel" aria-labelledby="hhRet"><h2 id="hhRet">Repeat buyers</h2><div id="hhRetB"><p class="muted">Loading...</p></div></section>' +
      '<section class="panel" aria-labelledby="hh3"><h2 id="hh3">Three seasons (2024, 2025, 2026)</h2><p class="hh-note">2024 is built from the Showpass API archive; 2025 and 2026 are the itemized export. Sources and totals are not reconciled.</p><div id="hh3B"><p class="muted">Loading...</p></div></section></div>';
    function setK(k, val) { store.set("adm.hist." + k, val); }
    on("hhA", "change", function () { S.year_a = Number($("#hhA").value); setK("year_a", S.year_a); refresh(); });
    on("hhB", "change", function () { S.year_b = Number($("#hhB").value); setK("year_b", S.year_b); refresh(); });
    on("hhM", "change", function () { S.measure = $("#hhM").value; setK("measure", S.measure); refresh(); });
    on("hhC", "change", function () { S.comps = $("#hhC").value; setK("comps", S.comps); refresh(); });
    on("hhY", "change", function () { S.mix_year = Number($("#hhY").value); setK("mix_year", S.mix_year); refresh(); });
    on("hhReports", "click", function () { A.go("reportlib"); });
    if ($("#hh2Recon")) on("hh2Recon", "click", function () { A.go("reportlib"); toast("Open History, then Showpass totals reconciliation (UNRECONCILED)."); });
    on("hhExport", "click", exportBuyers);
    refresh();
  }

  // unreconciled-totals banner (backend/54-history-2024.sql: tix.admin_hist_overview). Shown whenever the database says the Showpass sources disagree.
  function hh2Banner() {
    var o = S.overview;
    if (!o || !o.unreconciled) return "";
    var t = o.totals || {};
    return '<div class="notice" role="alert" id="hh2Banner"><b>UNRECONCILED Showpass totals.</b> Showpass\'s own stats (net sales ' + money(t.stated_net_sales_cents) + '), the sum of its per-event stats (' + money(t.event_stats_net_sales_cents) +
      '), the invoice rows (amount paid ' + money(t.invoice_amount_paid_cents) + ') and the line-level sums loaded here (' + money(t.line_level_net_sales_cents) + ') do not agree, and nobody has reconciled them. No one figure is chosen as right: finance must reconcile against Showpass statements and the bank before any number leaves the team. ' +
      '<button type="button" class="btn ghost sm" id="hh2Recon">Open the reports library (History, Showpass totals reconciliation)</button></div>';
  }

  function mval(r, pre) { return S.measure === "tickets" ? r[pre + "tickets"] : S.measure === "gross" ? r[pre + "gross_cents"] : r[pre + "net_cents"]; }
  function mkind() { return S.measure === "tickets" ? "int" : "money"; }
  function mfmt(x) { return S.measure === "tickets" ? n0(x) : money(x); }
  function section(id, fn) { var el = $("#" + id); return fn().then(function (html) { if (el) { el.innerHTML = html; } }).catch(function (e) { if (el) el.innerHTML = errBlock(e); }); }

  function refresh() {
    var ya = S.year_a, yb = S.year_b;
    var curveF = filters({ year_a: ya, year_b: yb });
    return Promise.all([
      section("hh3B", function () {
        return Promise.all([rpc("admin_rpt_hist_retention3", { comps: S.comps === "include" ? "exclude" : S.comps }), A.rpc("tix", "admin_report_catalog_history2", { p_app: APP }).catch(function () { return []; })]).then(function (rs) {
          var t = rs[0].totals || {}, rows = rs[0].rows || [], o = S.overview || {};
          var tiles = (o.seasons || []).map(function (s) { return tile(s.season + " lines", n0(s.lines), (s.sources || []).join(", ") + (s.api_lines ? "; buyer email on " + n0(s.ticket_lines_with_email) + " of " + n0(s.ticket_lines) + " ticket lines" : "")); }).join("") +
            tile("Retention 2024 to 2025", t.retention_2024_to_2025 == null ? "-" : (t.retention_2024_to_2025 * 100).toFixed(1) + "%", "2024 buyers matched by email hash") +
            tile("Retention 2025 to 2026", t.retention_2025_to_2026 == null ? "-" : (t.retention_2025_to_2026 * 100).toFixed(1) + "%", "all three seasons: " + n0(t.all_three || 0) + " buyers");
          var cols = [{ label: "Cohort", f: function (r) { return r.cohort; } }, { label: "Buyers", num: 1, f: function (r) { return n0(r.size); } }, { label: "Back in 2025", num: 1, f: function (r) { return n0(r.back_2025); } }, { label: "Back in 2026", num: 1, f: function (r) { return n0(r.back_2026); } }];
          return '<div class="grid tiles">' + tiles + "</div>" + dt(cols, rows, "hh3Tbl") + '<p class="hh-note">Counts only. More views are in the Reports library under History: three-season curve, attendance and scans, arrival curve, discount codes, tracking links, event by event, and the Showpass totals reconciliation.</p>';
        });
      }),
      section("hhCurveB", function () {
        return rpc("admin_rpt_hist_yoy_curve", curveF).then(function (res) {
          var rows = res.rows || [];
          var ka = S.measure === "tickets" ? "a_cum_tickets" : S.measure === "gross" ? "a_cum_gross_cents" : "a_cum_net_cents", kb = ka.replace("a_", "b_");
          if (!rows.length) return '<p class="muted">No sales in these seasons for the chosen comps setting.</p>';
          var maxD = rows[0].dte, minD = rows[rows.length - 1].dte, span = Math.max(maxD - minD, 1);
          function pts(k) { return rows.map(function (r) { return { x: maxD - r.dte, y: Number(r[k]) || 0 }; }); }
          var ticks = []; for (var t = 0; t <= 4; t++) { var d = Math.round(maxD - span * t / 4); ticks.push({ x: maxD - d, label: d + "d" }); }
          var desc = ya + " and " + yb + " cumulative " + (S.measure === "tickets" ? "tickets" : S.measure === "gross" ? "gross sales" : "net sales") + " by days before the event. At the end, " + ya + " reached " + mfmt(rows[rows.length - 1][ka]) + " and " + yb + " reached " + mfmt(rows[rows.length - 1][kb]) + ".";
          var kind = mkind();
          var cols = [{ label: "Days before event", num: 1, f: function (r) { return String(r.dte); } }, { label: ya + " cumulative", num: 1, f: function (r) { return mfmt(r[ka]); } },
            { label: yb + " cumulative", num: 1, f: function (r) { return mfmt(r[kb]); } }, { label: yb + " minus " + ya, num: 1, f: function (r) { return mfmt(Number(r[kb]) - Number(r[ka])); } }];
          return lineChart("hhCurveSvg", "Cumulative sales curve " + ya + " versus " + yb, desc, { name: String(ya), pts: pts(ka), xlabel: "Days before the event (right edge is " + minD + ")" }, { name: String(yb), pts: pts(kb) }, kind, ticks) +
            '<p class="hh-note">' + esc(desc) + '</p><details class="hh-d" open><summary>Data table (' + n0(rows.length) + " days with sales)</summary>" + dt(cols, rows, "hhCurveTbl") + "</details>";
        });
      }),
      section("hhWeekB", function () {
        return rpc("admin_rpt_hist_sales_weekly", filters()).then(function (res) {
          var rows = res.rows || [], wk = {};
          rows.forEach(function (r) { var y = Number(r.year); if (y !== ya && y !== yb) return; (wk[r.weeks_out] = wk[r.weeks_out] || {})[y] = r; });
          var keys = Object.keys(wk).map(Number).sort(function (a, b) { return b - a; });
          if (!keys.length) return '<p class="muted">No sales.</p>';
          function g(w, y) { var r = wk[w][y]; if (!r) return 0; return S.measure === "tickets" ? Number(r.tickets) : S.measure === "gross" ? Number(r.gross_cents) : Number(r.net_cents); }
          var A_ = keys.map(function (w) { return g(w, ya); }), B_ = keys.map(function (w) { return g(w, yb); });
          var desc = "Sales per week before the event for " + ya + " and " + yb + ". The busiest week for " + ya + " was " + keys[A_.indexOf(Math.max.apply(null, A_))] + " weeks out; for " + yb + " it was " + keys[B_.indexOf(Math.max.apply(null, B_))] + " weeks out.";
          var cols = [{ label: "Weeks before event", num: 1, f: function (r) { return String(r.w); } }, { label: String(ya), num: 1, f: function (r) { return mfmt(r.a); } }, { label: String(yb), num: 1, f: function (r) { return mfmt(r.b); } }];
          var trs = keys.map(function (w, i) { return { w: w, a: A_[i], b: B_[i] }; });
          return colChart("hhWeekSvg", "Weekly sales " + ya + " versus " + yb, desc, keys.map(String), A_, B_, mkind(), String(ya), String(yb)) + '<p class="hh-note">' + esc(desc) + "</p>" + dt(cols, trs, "hhWeekTbl");
        });
      }),
      section("hhMixB", function () {
        return rpc("admin_rpt_hist_ticket_mix", filters({ year: S.mix_year })).then(function (res) {
          var by = {};
          (res.rows || []).forEach(function (r) { by[r.ticket_type] = (by[r.ticket_type] || 0) + Number(r.tickets); });
          var items = Object.keys(by).map(function (k) { return { label: k, value: by[k] }; }).sort(function (a, b) { return b.value - a.value; }).slice(0, 10);
          if (!items.length) return '<p class="muted">No tickets.</p>';
          var desc = "Top ticket types for " + S.mix_year + " by tickets sold. The largest is " + items[0].label + " with " + n0(items[0].value) + " tickets.";
          var cols = [{ label: "Ticket type", f: function (r) { return r.label; } }, { label: "Tickets", num: 1, f: function (r) { return n0(r.value); } }];
          return hBars("hhMixSvg", "Ticket type mix " + S.mix_year, desc, items, "int") + '<p class="hh-note">' + esc(desc) + "</p>" + dt(cols, items, "hhMixTbl");
        });
      }),
      section("hhPlatB", function () {
        return rpc("admin_rpt_hist_platform", filters({ year: S.mix_year })).then(function (res) {
          var items = (res.rows || []).map(function (r) { return { label: r.source_platform, value: Number(r.share_of_tickets) || 0, tickets: Number(r.tickets) }; });
          if (!items.length) return '<p class="muted">No tickets.</p>';
          var desc = "Share of " + S.mix_year + " tickets by purchase source. The largest is " + items[0].label + " at " + (items[0].value * 100).toFixed(1) + " percent.";
          var cols = [{ label: "Purchase source", f: function (r) { return r.label; } }, { label: "Tickets", num: 1, f: function (r) { return n0(r.tickets); } }, { label: "Share", num: 1, f: function (r) { return (r.value * 100).toFixed(1) + "%"; } }];
          return hBars("hhPlatSvg", "Purchase source " + S.mix_year, desc, items, "pct") + '<p class="hh-note">' + esc(desc) + "</p>" + dt(cols, items, "hhPlatTbl");
        });
      }),
      section("hhRetB", function () {
        return rpc("admin_rpt_hist_repeat_buyers", { year_a: ya, year_b: yb }).then(function (res) {
          var t = res.totals || {}, rows = res.rows || [];
          var tiles = tile("Retention " + ya + " to " + yb, t.retention_rate == null ? "-" : (t.retention_rate * 100).toFixed(1) + "%", n0(t.returned || 0) + " of " + n0(t.buyers_year_a || 0) + " buyers came back") +
            tile(ya + " buyers", n0(t.buyers_year_a || 0), "Paid buyers with an email") + tile(yb + " buyers", n0(t.buyers_year_b || 0), "Paid buyers with an email");
          var cols = [{ label: "Segment", f: function (r) { return r.segment; } }, { label: "Buyers", num: 1, f: function (r) { return n0(r.buyers); } }, { label: ya + " tickets", num: 1, f: function (r) { return n0(r.tickets_a); } },
            { label: yb + " tickets", num: 1, f: function (r) { return n0(r.tickets_b); } }, { label: ya + " net", num: 1, f: function (r) { return money(r.net_a_cents); } }, { label: yb + " net", num: 1, f: function (r) { return money(r.net_b_cents); } }];
          return '<div class="grid tiles">' + tiles + '</div><p class="hh-note">Counts only. Buyers are matched across seasons by a salted hash of the email address; comps and lines with no email (mostly box office) are left out.</p>' + dt(cols, rows, "hhRetTbl");
        });
      })
    ]).then(function () { if (A.roSweep) A.roSweep(); });
  }

  // ---------------------------------------------------------------------------------------------------- admin-only buyer export (operations only; logged without personal data)
  function exportBuyers() {
    if (!isAdmin()) return;
    var seasons = (S.status.seasons || []).map(function (s) { return s.season; });
    return openDialog({ title: "Export history buyers (operations only)", body: '<div class="form"><p class="hint wide">Personal data from a prior vendor. Operations use only: this is not a marketing list and nobody here has marketing consent in this system. The export is logged (fields, filters and row count, never a name or email).</p>' +
      fld("hx_y", "Season", "select", "", { html: '<option value="">All seasons</option>' + seasons.map(function (y) { return '<option value="' + y + '">' + y + "</option>"; }).join("") }) +
      fld("hx_f", "Fields", "text", "name,email,tickets,net_cents", { wide: true, hint: "Comma separated: name, email, phone, city, state, zip, country, lines, tickets, net_cents, first_txn, last_txn, showpass_subscribed" }) +
      fld("hx_r", "Reason (required, saved in the audit log, no email addresses)", "textarea", "", { required: true, wide: true, attrs: ' minlength="5" maxlength="300"' }) + "</div>",
      buttons: [{ label: "Export CSV", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (v(b, "hx_r").length < 5) return "Write a reason of at least 5 characters."; if (v(b, "hx_r").indexOf("@") >= 0) return "Do not put an email address in the reason."; },
      collect: function (b) { return { year: v(b, "hx_y"), fields: v(b, "hx_f").split(",").map(function (s) { return s.trim(); }).filter(Boolean), reason: v(b, "hx_r") }; } }).then(function (c) {
      if (!c) return;
      var spec = { purpose: "operations", fields: c.fields, reason: c.reason }; if (c.year) spec.year = c.year;
      return A.rpc("tix", "admin_hist_export", { p_app: APP, p_spec: spec }).then(function (res) {
        var cols = (res.columns || []).map(function (k) { return [k.label, k.key]; });
        download("concours-history-buyers-" + (c.year || "all") + ".csv", toCSV(cols, res.rows || []));
        toast(n0(res.row_count) + " buyers exported and logged. Personal data: keep it in the shared folder only.");
      }).catch(function (e) { toast(e.message || "Export failed"); });
    });
  }

  // ---------------------------------------------------------------------------------------------------- menu item
  function install() {
    var nav = $("nav.side");
    if (nav && !$('nav.side [data-view="history"]')) {
      var b = document.createElement("button"); b.type = "button"; b.dataset.view = "history"; b.textContent = "History and trends";
      b.addEventListener("click", function () { A.go("history"); });
      var dash = $('nav.side [data-view="dashboard"]'); nav.insertBefore(b, dash && dash.nextSibling ? dash.nextSibling : nav.firstChild);
    }
  }
  install();
})();
