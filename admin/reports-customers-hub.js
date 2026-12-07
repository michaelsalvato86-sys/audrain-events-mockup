/* Concours hub: Customer export, Analytics, Report builder (2026-11-24). First draft for human review.
   Back end: backend/31-reports-customers.sql. Loaded after admin.js, which hands over its helpers as window.ADM.
   Customer export is admin only (the database refuses everyone else); Analytics and saved reports are readable by admin, support and viewer
   (aggregates only; the two personal-data reports mask names and emails for viewers). Guest list and Duplicate customers run from the Reports library.
   Nothing here sends email. Charts are inline SVG with the data table underneath as the text version. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, n0 = A.n0, money = A.money, toast = A.toast, on = A.on, pill = A.pill, tile = A.tile,
    emptyRow = A.emptyRow, errBlock = A.errBlock, toCSV = A.toCSV, download = A.download, store = A.store, todayStr = A.todayStr, confirmAction = A.confirmAction,
    fmtDT = A.fmtDT, openDialog = A.openDialog;
  function main() { return A.main(); }
  var NOT_ON = "Not switched on yet - needs backend/31-reports-customers.sql applied.";
  function rpc31(fn, args) {
    return A.rpc("tix", fn, args).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }
  function pct(v) { return v == null || v === "" ? "" : (Number(v) * 100).toFixed(1) + "%"; }
  function fmt(type, v) {
    if (v == null || v === "") return "";
    if (type === "money") return money(v);
    if (type === "int") return n0(v);
    if (type === "pct") return pct(v);
    return esc(v);
  }
  function opts(arr, val) { return arr.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(val || "") ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join(""); }
  function box(id, label, html, hint) { return '<div class="field"><label for="' + id + '">' + esc(label) + "</label>" + html + (hint ? '<span class="hint">' + esc(hint) + "</span>" : "") + "</div>"; }
  function events() { return (A.cat() || { events: [] }).events; }
  function eventOpts(sel) { return '<option value="">All events</option>' + events().map(function (e) { return '<option value="' + esc(e.id) + '"' + (e.id === sel ? " selected" : "") + ">" + esc(e.title) + "</option>"; }).join(""); }
  function typeOpts(sel) {
    var c = A.cat() || { events: [], types: [] };
    return '<option value="">All ticket types</option>' + c.events.map(function (e) {
      var ts = c.types.filter(function (t) { return t.event_id === e.id; });
      return ts.length ? '<optgroup label="' + esc(e.title) + '">' + ts.map(function (t) { return '<option value="' + esc(t.id) + '"' + (t.id === sel ? " selected" : "") + ">" + esc(t.name) + "</option>"; }).join("") + "</optgroup>" : "";
    }).join("");
  }
  var CHANNELS = [["", "All channels"], ["web", "Web"], ["app", "App"], ["door", "Box office"], ["kiosk", "Kiosk"], ["admin", "Admin entered"], ["comp", "Comp"]];
  function g(id) { var el = $("#" + id); return el ? String(el.value || "").trim() : ""; }
  function installCss() {
    if ($("#cxCss")) return;
    var st = document.createElement("style"); st.id = "cxCss";
    st.textContent = ".cx-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 12px}.cx-tabs button[aria-pressed=true]{background:var(--primary-bg);color:var(--primary-fg);border-color:transparent}" +
      ".cx-chart{width:100%;height:auto;display:block}.cx-chart text{font-family:var(--body);fill:var(--fg)}.cx-chart .mut{fill:var(--muted);font-size:11.5px}.cx-chart .lab{font-size:12px}" +
      ".cx-legend{display:flex;gap:14px;flex-wrap:wrap;font-size:13px;margin:6px 0 0}.cx-legend .sw{display:inline-block;width:14px;height:10px;border-radius:2px;margin-right:5px;vertical-align:middle}" +
      ".cx-fields{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:6px 14px}.cx-total td{border-top:2px solid var(--line);background:var(--panel)}" +
      ".cx-printhead{display:none}@media print{@page{size:landscape;margin:12mm}.top,.side,.cx-noprint,#toast,#roleBadge{display:none!important}.shell{display:block!important}main#main{margin:0!important;padding:0!important;overflow:visible!important}" +
      ".cx-printhead{display:block!important;margin:0 0 8px}.cx-printhead h1{font-size:18px;margin:0}.cx-printhead p{margin:2px 0;font-size:11px}body{background:#fff!important;color:#000!important}.panel{border:0!important;box-shadow:none!important;padding:0!important}.tablewrap{overflow:visible!important;border:0!important}table{font-size:10px}}";
    document.head.appendChild(st);
  }
  function csvCols(res) {
    return (res.columns || []).map(function (c) {
      if (c.type === "money") return [c.label, c.key, "$"];
      if (c.type === "pct") return [c.label, function (r) { return r[c.key] == null || r[c.key] === "" ? "" : (Number(r[c.key]) * 100).toFixed(1) + "%"; }];
      return [c.label, c.key];
    });
  }
  function totalRow(res) {
    var t = Object.assign({}, res.totals || {}), first = (res.columns || [])[0];
    if (first && first.type === "text") t[first.key] = "Total" + (typeof t[first.key] === "number" ? " (" + n0(t[first.key]) + ")" : "");
    else if (first && t[first.key] == null) t[first.key] = "Total";
    return t;
  }
  function resTable(res, caption) {
    var cols = res.columns || [], tot = totalRow(res), first = cols[0];
    function cls(c) { return c.type === "money" || c.type === "int" || c.type === "pct" ? ' class="num"' : ""; }
    return '<div class="tablewrap"><table><caption class="hint" style="text-align:left;padding:6px 8px">' + esc(caption || res.title || "") + '</caption><thead><tr>' +
      cols.map(function (c) { return '<th scope="col"' + cls(c) + ">" + esc(c.label) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      ((res.rows || []).length ? res.rows.map(function (r) { return "<tr>" + cols.map(function (c) { return "<td" + cls(c) + ">" + fmt(c.type, r[c.key]) + "</td>"; }).join("") + "</tr>"; }).join("") : emptyRow(cols.length, "No rows for these filters.")) +
      '</tbody><tfoot><tr class="cx-total">' + cols.map(function (c, i) {
        var v = tot[c.key]; return "<td" + cls(c) + "><b>" + (i === 0 && first.type === "text" ? esc(v) : (v == null ? "" : fmt(c.type, v))) + "</b></td>";
      }).join("") + "</tr></tfoot></table></div>";
  }

  // ===================================================================================== charts (inline SVG, no library)
  function niceMax(m) { if (!(m > 0)) return 1; var p = Math.pow(10, Math.floor(Math.log10(m))), f = m / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
  function niceCount(m) { var q = Math.max(m, 1) / 4, st = Math.max(1, Math.pow(10, Math.floor(Math.log10(q)))); return Math.ceil(q / st) * st * 4; }   // whole-number ticks
  function trunc(s, n) { s = String(s == null ? "" : s); return s.length > n ? s.slice(0, n - 1) + "…" : s; }
  function svgWrap(w, h, label, inner) { return '<svg class="cx-chart" viewBox="0 0 ' + w + " " + h + '" role="img" aria-label="' + esc(label) + '" focusable="false">' + inner + "</svg>"; }
  function legend(items) { return '<div class="cx-legend">' + items.map(function (i) { return '<span><span class="sw" style="background:' + i.color + '"></span>' + esc(i.label) + "</span>"; }).join("") + "</div>"; }
  var SERIES = ["var(--s1)", "var(--s2)", "var(--ok)"];
  function barChart(items, o) {   // horizontal bars; items [{label, value, text}]
    o = o || {};
    if (!items.length) return '<p class="muted">Nothing to chart for these filters.</p>';
    var rowH = 26, left = 210, right = 90, W = 720, H = items.length * rowH + 22, max = Math.max.apply(null, items.map(function (i) { return i.value; }).concat([1])), iw = W - left - right;
    var inner = items.map(function (it, k) {
      var y = 8 + k * rowH, w = Math.max(it.value > 0 ? 2 : 0, Math.round(iw * it.value / max));
      return '<text class="lab" x="' + (left - 8) + '" y="' + (y + 15) + '" text-anchor="end">' + esc(trunc(it.label, 30)) + "</text>" +
        '<rect x="' + left + '" y="' + y + '" width="' + w + '" height="18" rx="3" style="fill:' + (o.color || "var(--s1)") + '"><title>' + esc(it.label + ": " + it.text) + "</title></rect>" +
        '<text class="mut" x="' + (left + w + 6) + '" y="' + (y + 14) + '">' + esc(it.text) + "</text>";
    }).join("");
    return svgWrap(W, H, (o.title || "Bar chart") + ". Top: " + items.slice(0, 3).map(function (i) { return i.label + " " + i.text; }).join("; ") + ". The table below lists every value.", inner);
  }
  function lineChart(series, o) {   // series [{name, color, dash, pts:[[x,y]]}]; x runs from high (left) to low (right)
    o = o || {};
    var all = [].concat.apply([], series.map(function (s) { return s.pts; }));
    if (!all.length) return '<p class="muted">Nothing to chart for these filters.</p>';
    var W = 720, H = 300, L = 54, R = 16, T = 14, B = 44, iw = W - L - R, ih = H - T - B;
    var xs = all.map(function (p) { return p[0]; }), xmax = Math.max.apply(null, xs), xmin = Math.min.apply(null, xs), ymax = niceCount(Math.max.apply(null, all.map(function (p) { return p[1]; })));
    function X(v) { return L + (xmax === xmin ? iw / 2 : (xmax - v) / (xmax - xmin) * iw); }
    function Y(v) { return T + ih - ih * v / ymax; }
    var inner = "", k;
    for (k = 0; k <= 4; k++) { var yv = ymax * k / 4; inner += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(yv) + '" y2="' + Y(yv) + '" stroke="var(--grid)"/><text class="mut" x="' + (L - 6) + '" y="' + (Y(yv) + 4) + '" text-anchor="end">' + esc(n0(yv)) + "</text>"; }
    var nt = Math.min(6, xmax - xmin + 1);
    for (k = 0; k < nt; k++) { var xv = Math.round(xmax - (xmax - xmin) * (nt === 1 ? 0 : k / (nt - 1))); inner += '<text class="mut" x="' + X(xv) + '" y="' + (H - 24) + '" text-anchor="middle">' + xv + "</text>"; }
    inner += '<text class="mut" x="' + (L + iw / 2) + '" y="' + (H - 6) + '" text-anchor="middle">' + esc(o.xLabel || "") + "</text>";
    series.forEach(function (s) {
      var d = s.pts.map(function (p, i) { return (i ? "L" : "M") + X(p[0]).toFixed(1) + "," + Y(p[1]).toFixed(1); }).join("");
      inner += '<path d="' + d + '" fill="none" stroke="' + s.color + '" stroke-width="2.4" stroke-linejoin="round"' + (s.dash ? ' stroke-dasharray="6 4"' : "") + "><title>" + esc(s.name) + "</title></path>";
      s.pts.forEach(function (p) { inner += '<circle cx="' + X(p[0]).toFixed(1) + '" cy="' + Y(p[1]).toFixed(1) + '" r="3" fill="' + s.color + '"><title>' + esc(s.name + ": " + o.xLabel + " " + p[0] + ", " + n0(p[1])) + "</title></circle>"; });
    });
    return svgWrap(W, H, (o.title || "Line chart") + ". " + series.map(function (s) { var last = s.pts[s.pts.length - 1]; return s.name + " ends at " + n0(last[1]); }).join("; ") + ". The table below lists every point.", inner) +
      legend(series.map(function (s) { return { label: s.name + (s.dash ? " (dashed)" : ""), color: s.color }; }));
  }
  function stackChart(rows, o) {   // rows [{label, a, b}] a = new, b = returning
    if (!rows.length) return '<p class="muted">Nothing to chart for these filters.</p>';
    var W = 720, H = 280, L = 44, R = 10, T = 12, B = 50, iw = W - L - R, ih = H - T - B, n = rows.length, bw = Math.max(3, Math.min(40, iw / n - 4));
    var ymax = niceCount(Math.max.apply(null, rows.map(function (r) { return r.a + r.b; }).concat([1]))), inner = "", k;
    function Y(v) { return T + ih - ih * v / ymax; }
    for (k = 0; k <= 4; k++) { var yv = ymax * k / 4; inner += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(yv) + '" y2="' + Y(yv) + '" stroke="var(--grid)"/><text class="mut" x="' + (L - 6) + '" y="' + (Y(yv) + 4) + '" text-anchor="end">' + esc(n0(yv)) + "</text>"; }
    var every = Math.ceil(n / 12);
    rows.forEach(function (r, i) {
      var x = L + (i + 0.5) * iw / n - bw / 2, ha = ih * r.a / ymax, hb = ih * r.b / ymax;
      inner += '<rect x="' + x.toFixed(1) + '" y="' + (T + ih - ha).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + ha.toFixed(1) + '" style="fill:var(--s1)"><title>' + esc(r.label + ": " + r.a + " new") + "</title></rect>" +
        '<rect x="' + x.toFixed(1) + '" y="' + (T + ih - ha - hb).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hb.toFixed(1) + '" style="fill:var(--s2)"><title>' + esc(r.label + ": " + r.b + " returning") + "</title></rect>";
      if (i % every === 0) inner += '<text class="mut" transform="translate(' + (x + bw / 2).toFixed(1) + "," + (H - B + 12) + ') rotate(40)" text-anchor="start">' + esc(trunc(r.label, 12)) + "</text>";
    });
    return svgWrap(W, H, (o.title || "Stacked bar chart") + ". " + rows.length + " periods. The table below lists every value.", inner) + legend([{ label: "New buyers", color: "var(--s1)" }, { label: "Returning buyers", color: "var(--s2)" }]);
  }
  function heatChart(res) {
    var cells = {}, max = 0, days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    (res.rows || []).forEach(function (r) { var v = Number(r.tickets_sold); cells[r.dow + "-" + r.hour_of_day] = { v: v, o: Number(r.orders) }; if (v > max) max = v; });
    if (!max) return '<p class="muted">Nothing to chart for these filters.</p>';
    var L = 44, T = 22, cw = 26, ch = 24, W = L + 24 * cw + 8, H = T + 7 * ch + 8, inner = "", d, h;
    for (h = 0; h < 24; h++) if (h % 3 === 0) inner += '<text class="mut" x="' + (L + h * cw + cw / 2) + '" y="14" text-anchor="middle">' + h + "</text>";
    for (d = 1; d <= 7; d++) {
      inner += '<text class="mut" x="' + (L - 6) + '" y="' + (T + (d - 1) * ch + 16) + '" text-anchor="end">' + days[d - 1] + "</text>";
      for (h = 0; h < 24; h++) {
        var c = cells[d + "-" + h], v = c ? c.v : 0;
        inner += '<rect x="' + (L + h * cw + 1) + '" y="' + (T + (d - 1) * ch + 1) + '" width="' + (cw - 2) + '" height="' + (ch - 2) + '" rx="3" style="fill:' + (v ? "var(--s1)" : "var(--panel-2)") + ';fill-opacity:' + (v ? (0.18 + 0.82 * v / max).toFixed(2) : 1) + '"><title>' +
          esc(days[d - 1] + " " + h + ":00 Eastern: " + (c ? c.v + " tickets in " + c.o + " orders" : "no sales")) + "</title></rect>";
      }
    }
    return svgWrap(W, H, "Heat map of tickets sold by day of week and hour, Eastern. Busiest cell: " + max + " tickets. The table below lists every cell with sales.", inner) +
      '<div class="cx-legend"><span>Darker means more tickets (most in one hour: ' + n0(max) + "). Hours are 0 to 23, Eastern time.</span></div>";
  }

  // ===================================================================================== Analytics
  var AN = [
    { key: "an_velocity", label: "Sales velocity", extra: [] },
    { key: "an_time_of_sale", label: "Day and hour", extra: [] },
    { key: "an_channel_utm", label: "Channel and UTM", extra: [] },
    { key: "an_new_returning", label: "New vs returning", extra: ["grain"] },
    { key: "an_repeat_rate", label: "Repeat rate", extra: [] },
    { key: "an_ticket_price_mix", label: "Ticket and price mix", extra: [] },
    { key: "an_geo", label: "Geography", extra: ["geo"] }
  ];
  function anChart(key, res) {
    var rows = res.rows || [];
    if (key === "an_velocity") {
      var by = {}, order = [];
      rows.forEach(function (r) { var k = r.event + "|" + r.event_starts_local; if (!by[k]) { by[k] = { name: r.event, pts: [] }; order.push(k); } by[k].pts.push([Number(r.days_to_event), Number(r.cumulative_tickets)]); });
      return lineChart(order.map(function (k, i) { var s = by[k]; s.color = SERIES[i % 3]; s.dash = i >= 3; return s; }), { title: "Cumulative tickets sold by days to the event", xLabel: "Days to event" });
    }
    if (key === "an_time_of_sale") return heatChart(res);
    if (key === "an_channel_utm") return barChart(rows.slice(0, 12).map(function (r) { return { label: r.channel_label + " / " + r.utm_source + (r.utm_medium !== "(none)" ? " / " + r.utm_medium : ""), value: Number(r.orders), text: n0(r.orders) + " orders (" + pct(r.share_of_orders) + ")" }; }), { title: "Orders by channel and UTM source" });
    if (key === "an_new_returning") return stackChart(rows.map(function (r) { return { label: r.period, a: Number(r.new_buyers), b: Number(r.returning_buyers) }; }), { title: "New and returning buyers per period" });
    if (key === "an_repeat_rate") return barChart(rows.map(function (r) { return { label: r.orders_bucket, value: Number(r.customers), text: n0(r.customers) + " (" + pct(r.share) + ")" }; }), { title: "Customers by number of orders" });
    if (key === "an_ticket_price_mix") return barChart(rows.slice(0, 14).map(function (r) { return { label: r.ticket_type + " @ " + money(r.unit_cents), value: Number(r.tickets_sold), text: n0(r.tickets_sold) + " tickets (" + pct(r.share_of_tickets) + ")" }; }), { title: "Tickets by ticket type and price level" });
    if (key === "an_geo") return barChart(rows.slice(0, 14).map(function (r) { return { label: r.region, value: Number(r.buyers), text: n0(r.buyers) + " buyers" }; }), { title: "Buyers by area" });
    return "";
  }
  var anSeq = 0;
  VIEWS.analytics = function () {
    installCss();
    return A.loadCatalog().then(function () {
      var cur = store.get("adm.an.key", "an_velocity"), saved = store.get("adm.an.f", {});
      if (!AN.some(function (a) { return a.key === cur; })) cur = "an_velocity";
      var rep = AN.find(function (a) { return a.key === cur; });
      main().innerHTML = '<div class="view"><div class="head cx-noprint"><div><h1>Analytics</h1><div class="muted">Our own equivalents of the Etix Analytics views, built from our orders. Aggregates only: no names or emails appear here. Days are Eastern time.</div></div></div>' +
        '<div class="cx-tabs cx-noprint" role="group" aria-label="Analytics view">' + AN.map(function (a) { return '<button type="button" class="btn ghost sm" data-an="' + a.key + '" aria-pressed="' + (a.key === cur) + '">' + esc(a.label) + "</button>"; }).join("") + "</div>" +
        '<section class="panel cx-noprint"><form class="btns" id="anForm">' +
        box("anFrom", "From (order date)", '<input type="date" id="anFrom" value="' + esc(saved.from || "") + '">') + box("anTo", "To", '<input type="date" id="anTo" value="' + esc(saved.to || "") + '">') +
        box("anEvent", "Event", '<select id="anEvent">' + eventOpts(saved.event) + "</select>") + box("anType", "Ticket type", '<select id="anType">' + typeOpts(saved.ticket_type) + "</select>") +
        box("anChannel", "Channel", '<select id="anChannel">' + opts(CHANNELS, saved.channel) + "</select>") +
        (rep.extra.indexOf("grain") >= 0 ? box("anGrain", "Group by", '<select id="anGrain">' + opts([["month", "Month"], ["week", "Week"], ["day", "Day"]], saved.grain || "month") + "</select>") : "") +
        (rep.extra.indexOf("geo") >= 0 ? box("anGeo", "Area", '<select id="anGeo">' + opts([["zip3", "First 3 digits of zip"], ["zip5", "Zip code"], ["state", "State"]], saved.geo_level || "zip3") + "</select>") +
          box("anMin", "Smallest area shown", '<input type="number" id="anMin" min="3" max="1000" value="' + esc(saved.min_cell || 5) + '">', "Never below 3") : "") +
        '<button type="submit" class="btn" style="align-self:flex-end">Run</button><button type="button" class="btn ghost" id="anCsv" style="align-self:flex-end">CSV file</button>' +
        '<button type="button" class="btn ghost" id="anPrint" style="align-self:flex-end">Print</button></form><p class="hint" id="anNote" role="status"></p></section>' +
        '<section class="panel"><div class="cx-printhead"><h1 id="anPh">' + esc(rep.label) + '</h1><p id="anPm"></p></div><div id="anOut"><p class="muted">Press Run.</p></div></section></div>';
      $$("[data-an]").forEach(function (b) { b.addEventListener("click", function () { store.set("adm.an.key", b.dataset.an); A.go("analytics"); }); });
      var last = null;
      function filters() {
        var o = {};
        [["from", "anFrom"], ["to", "anTo"], ["event", "anEvent"], ["ticket_type", "anType"], ["channel", "anChannel"]].forEach(function (p) { if (g(p[1])) o[p[0]] = g(p[1]); });
        if (g("anGrain")) o.grain = g("anGrain");
        if (g("anGeo")) { o.geo_level = g("anGeo"); if (g("anMin")) o.min_cell = g("anMin"); }
        return o;
      }
      var seq = ++anSeq;   // a slower answer for a view the person has already left must not overwrite the current one
      function run() {
        var o = filters(); store.set("adm.an.f", o);
        var mine = ++anSeq; seq = mine;
        $("#anNote").textContent = "Building the report...";
        return rpc31("admin_rpt_" + cur, { p_app: APP, p_filters: o }).then(function (res) {
          if (mine !== anSeq || !$("#anOut")) return;
          last = res;
          $("#anNote").textContent = n0(res.row_count) + " row" + (res.row_count === 1 ? "" : "s") + ". " + (res.note || "");
          $("#anPh").textContent = res.title; $("#anPm").textContent = Object.keys(o).map(function (k) { return k + ": " + o[k]; }).join("; ") + (Object.keys(o).length ? ". " : "") + "Eastern time. Generated " + fmtDT(res.generated_at) + ". Draft for review.";
          var extra = "";
          if (cur === "an_repeat_rate" && res.totals && res.totals.repeat_rate != null) extra = '<div class="grid tiles" style="margin-bottom:12px">' + tile("Repeat rate", pct(res.totals.repeat_rate), n0(res.totals.repeat_customers) + " of " + n0(res.totals.customers) + " customers") + "</div>";
          if (cur === "an_new_returning" && res.totals && res.totals.returning_pct != null) extra = '<div class="grid tiles" style="margin-bottom:12px">' + tile("Returning share", pct(res.totals.returning_pct), n0(res.totals.returning_buyers) + " of " + n0(res.totals.buyers) + " buyer-periods") + "</div>";
          $("#anOut").innerHTML = extra + '<div class="chartbox">' + anChart(cur, res) + "</div>" + '<details open style="margin-top:12px"><summary><b>Data table</b> (the text version of the chart)</summary>' + resTable(res) + "</details>";
        }).catch(function (e) { if (mine !== anSeq || !$("#anOut")) return; $("#anNote").textContent = ""; $("#anOut").innerHTML = errBlock(e); });
      }
      $("#anForm").addEventListener("submit", function (e) { e.preventDefault(); run(); });
      on("anPrint", "click", function () { return (last ? Promise.resolve() : run()).then(function () { window.print(); }); });
      on("anCsv", "click", function () {
        return rpc31("admin_rpt_" + cur, { p_app: APP, p_filters: Object.assign(filters(), { limit: 50000 }) }).then(function (res) {
          download("concours-" + cur.replace(/_/g, "-") + "-" + todayStr() + ".csv", toCSV(csvCols(res), res.rows.concat([totalRow(res)]))); toast(n0(res.rows.length) + " rows and a totals row saved");
        });
      });
      run();
    });
  };

  // ===================================================================================== Customer export (admin only)
  var FIELDS = [["name", "Name"], ["email", "Email"], ["phone", "Phone (operations only)"], ["orders", "Order count"], ["tickets", "Ticket count"], ["spend_cents", "Spend (net of refunds)"],
    ["first_purchase", "First purchase"], ["last_purchase", "Last purchase"], ["ticket_types", "Ticket types"], ["consent_status", "Marketing consent status"], ["consent_source", "Consent source"],
    ["channels", "Channels"], ["promos", "Promo codes"], ["sellers", "Sellers"], ["utm_source", "UTM source"], ["utm_medium", "UTM medium"], ["utm_campaign", "UTM campaign"]];
  var DEFAULT_FIELDS = ["name", "email", "orders", "spend_cents", "last_purchase", "consent_status"];
  VIEWS.custexport = function () {
    installCss();
    if (A.role() !== "admin") { main().innerHTML = '<div class="view"><h1>Customer export</h1><div class="notice warn" role="alert">Customer exports are for admins only. Personal data, and every export is logged.</div></div>'; return Promise.resolve(); }
    return A.loadCatalog().then(function () {
      var s = store.get("adm.cx.f", {}), fields = store.get("adm.cx.fields", DEFAULT_FIELDS);
      main().innerHTML = '<div class="view"><div class="head"><div><h1>Customer export</h1><div class="muted">Pick who, pick the columns, check the count, download a CSV file. Our own version of Etix Export Customer Data.</div></div></div>' +
        '<div class="notice" role="status"><b>Personal data.</b> Only admins can export, and every download is written to the audit log with the purpose, columns, filters and counts (never the names or emails). Keep the file in the marketing shared folder and delete local copies after use. Nothing is emailed from here.</div>' +
        '<section class="panel"><h2>1. Purpose</h2><fieldset class="field" style="border:0;padding:0;margin:0"><legend class="hint">What will the file be used for?</legend>' +
        '<label class="check"><input type="radio" name="cxPurpose" value="marketing"' + (s.purpose !== "operations" ? " checked" : "") + '> <b>Marketing</b> - only people who ticked the consent box and have not unsubscribed. Unsubscribed addresses are never included.</label>' +
        '<label class="check"><input type="radio" name="cxPurpose" value="operations"' + (s.purpose === "operations" ? " checked" : "") + '> <b>Operations</b> - service messages and guest services. Includes people with no marketing consent on file, and may include phone numbers. Not for marketing. Needs a reason.</label></fieldset>' +
        '<div id="cxOpsBox" class="btns" style="margin-top:10px">' + box("cxReason", "Reason (required for operations, kept in the log, no email addresses)", '<input type="text" id="cxReason" maxlength="300" value="' + esc(s.reason || "") + '" style="min-width:320px">') +
        box("cxConsent", "Consent", '<select id="cxConsent">' + opts([["any", "Everyone who matches"], ["yes", "Consented only"]], s.consent || "any") + "</select>") + "</div></section>" +
        '<section class="panel"><h2>2. Who</h2><form class="btns" id="cxForm">' +
        box("cxEvent", "Event", '<select id="cxEvent">' + eventOpts(s.event) + "</select>") + box("cxType", "Ticket type", '<select id="cxType">' + typeOpts(s.ticket_type) + "</select>") +
        box("cxFrom", "Bought from", '<input type="date" id="cxFrom" value="' + esc(s.from || "") + '">') + box("cxTo", "Bought to", '<input type="date" id="cxTo" value="' + esc(s.to || "") + '">') +
        box("cxPf", "Event date from", '<input type="date" id="cxPf" value="' + esc(s.perf_from || "") + '">') + box("cxPt", "Event date to", '<input type="date" id="cxPt" value="' + esc(s.perf_to || "") + '">') +
        box("cxChannel", "Channel", '<select id="cxChannel">' + opts(CHANNELS, s.channel) + "</select>") + box("cxPromo", "Promo code", '<input type="text" id="cxPromo" maxlength="40" value="' + esc(s.promo || "") + '">') +
        box("cxUtm", "UTM source", '<input type="text" id="cxUtm" maxlength="60" value="' + esc(s.utm_source || "") + '">') + "</form></section>" +
        '<section class="panel"><h2>3. Columns</h2><div class="cx-fields" id="cxFields">' + FIELDS.map(function (f) {
          return '<label class="check"><input type="checkbox" data-cxf="' + f[0] + '"' + (fields.indexOf(f[0]) >= 0 ? " checked" : "") + "> " + esc(f[1]) + "</label>";
        }).join("") + '</div><p class="hint">Spend is the sum of order totals less refunds, for the orders that match your filters. Order count and ticket count cover the same orders. UTM columns are the last tracked touch.</p></section>' +
        '<section class="panel"><h2>4. Check and download</h2><div class="btns"><button type="button" class="btn ghost" id="cxPreview">Preview count</button><button type="button" class="btn" id="cxGo" disabled>Download CSV file</button></div>' +
        '<p class="hint" id="cxNote" role="status"></p><div id="cxPrev"></div></section>' +
        '<section class="panel"><h2>Recent exports</h2><div id="cxLog"><p class="muted">Loading...</p></div></section></div>';
      function purpose() { var r = $("input[name=cxPurpose]:checked"); return r ? r.value : "marketing"; }
      function chosen() { return $$("[data-cxf]").filter(function (c) { return c.checked; }).map(function (c) { return c.dataset.cxf; }); }
      function syncPurpose() {
        var ops = purpose() === "operations";
        $("#cxOpsBox").hidden = !ops;
        var ph = $("[data-cxf=phone]"); ph.disabled = !ops; if (!ops) ph.checked = false;
        $("#cxGo").disabled = true; $("#cxPrev").innerHTML = "";
      }
      function spec() {
        var f = {}, map = [["event", "cxEvent"], ["ticket_type", "cxType"], ["from", "cxFrom"], ["to", "cxTo"], ["perf_from", "cxPf"], ["perf_to", "cxPt"], ["channel", "cxChannel"], ["promo", "cxPromo"], ["utm_source", "cxUtm"]];
        map.forEach(function (p) { if (g(p[1])) f[p[0]] = g(p[1]); });
        var ops = purpose() === "operations"; if (ops) f.consent = g("cxConsent") || "any";
        var st = Object.assign({}, f, { purpose: purpose(), reason: g("cxReason"), consent: g("cxConsent") }); store.set("adm.cx.f", st); store.set("adm.cx.fields", chosen());
        return { purpose: purpose(), reason: ops ? g("cxReason") : "", fields: chosen(), filters: f };
      }
      $$("input[name=cxPurpose]").forEach(function (r) { r.addEventListener("change", syncPurpose); });
      $$("#cxForm select,#cxForm input,#cxFields input,#cxReason,#cxConsent").forEach(function (el) { el.addEventListener("change", function () { $("#cxGo").disabled = true; $("#cxPrev").innerHTML = ""; $("#cxNote").textContent = ""; }); });
      syncPurpose();
      function paintLog() {
        return rpc31("admin_customer_export_log", { p_app: APP, p_limit: 20 }).then(function (rows) {
          $("#cxLog").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">When (Eastern)</th><th scope="col">Purpose</th><th scope="col" class="num">Rows</th><th scope="col">Columns</th><th scope="col">Reason</th><th scope="col">By</th></tr></thead><tbody>' +
            ((rows || []).length ? rows.map(function (r) { return "<tr><td>" + esc(r.at) + "</td><td>" + esc(r.purpose) + '</td><td class="num">' + n0(r.rows) + "</td><td>" + esc((r.fields || []).join(", ")) + "</td><td>" + esc(r.reason || "") + "</td><td>" + esc(r.by || "") + "</td></tr>"; }).join("") : emptyRow(6, "No exports yet.")) + "</tbody></table></div>";
        }).catch(function (e) { $("#cxLog").innerHTML = errBlock(e); });
      }
      paintLog();
      on("cxPreview", "click", function () {
        var sp = spec();
        if (sp.purpose === "operations" && sp.reason.length < 5) { toast("Operations exports need a reason (at least 5 characters)."); return; }
        $("#cxNote").textContent = "Counting...";
        return rpc31("admin_customer_export_preview", { p_app: APP, p_spec: sp }).then(function (p) {
          $("#cxNote").textContent = p.note;
          $("#cxPrev").innerHTML = '<div class="grid tiles">' + tile("People matching", n0(p.matching), "Buyers with a paid order") + tile("Consented", n0(p.consented), "Ticked the box") + tile("No consent on file", n0(p.no_consent), "Never ticked") +
            tile("Unsubscribed", n0(p.unsubscribed), "Always held back from marketing") + tile("Rows in the file", n0(p.will_export), p.purpose === "marketing" ? "Marketing: consented only" : "Operations") + "</div>";
          $("#cxGo").disabled = !(p.will_export > 0);
        }).catch(function (e) { $("#cxNote").textContent = ""; $("#cxPrev").innerHTML = errBlock(e); });
      });
      on("cxGo", "click", function () {
        var sp = spec();
        return confirmAction({ title: "Download customer file?", reason: false, confirmLabel: "Download", message: "This releases personal data (" + esc(sp.fields.join(", ")) + ") for <b>" + esc(sp.purpose) + "</b> use and is written to the audit log. Keep the file in the marketing shared folder only." }).then(function (ok) {
          if (!ok) return;
          return rpc31("admin_customer_export", { p_app: APP, p_spec: sp }).then(function (res) {
            download("concours-customers-" + res.purpose + "-" + todayStr() + ".csv", toCSV(csvCols(res), res.rows));
            toast(n0(res.row_count) + " people saved. " + (res.excluded_unsubscribed ? n0(res.excluded_unsubscribed) + " unsubscribed held back. " : "") + "Logged. Personal data: keep it in the marketing shared folder.");
            return paintLog();
          });
        });
      });
    });
  };

  // ===================================================================================== Report builder (saved report definitions)
  function loadAllCatalog() {
    return Promise.all([rpc31("admin_report_catalog", { p_app: APP }).catch(function () { return []; }), rpc31("admin_report_catalog_finance", { p_app: APP }).catch(function () { return []; }),
      rpc31("admin_report_catalog_customers", { p_app: APP }).catch(function () { return []; })]).then(function (r) { return (r[0] || []).concat(r[1] || [], r[2] || []); });
  }
  VIEWS.repbuilder = function () {
    installCss();
    var isAdmin = A.role() === "admin";
    return Promise.all([A.loadCatalog(), loadAllCatalog(), rpc31("admin_report_defs", { p_app: APP })]).then(function (r) {
      var list = r[1] || [], defs = r[2] || [], titleOf = {}; list.forEach(function (x) { titleOf[x.key] = x.title; });
      var editing = null, preview = null;
      main().innerHTML = '<div class="view"><div class="head"><div><h1>Report builder</h1><div class="muted">Pick a base report, set the filters, choose the columns and the order, give it a name and save it. Run it again whenever you like.</div></div></div>' +
        '<section class="panel"><h2>Saved reports</h2><div id="rbList"></div></section>' +
        (isAdmin ? '<section class="panel" id="rbBuild"><h2 id="rbH">Build a report</h2><form class="btns" id="rbForm">' +
          box("rbBase", "Base report", '<select id="rbBaseSel">' + list.map(function (x) { return '<option value="' + esc(x.key) + '">' + esc(x.title) + (x.pii ? " (personal data)" : "") + "</option>"; }).join("") + "</select>") +
          box("rbFrom", "From (order date)", '<input type="date" id="rbFrom">') + box("rbTo", "To", '<input type="date" id="rbTo">') + box("rbPf", "Event from", '<input type="date" id="rbPf">') + box("rbPt", "Event to", '<input type="date" id="rbPt">') +
          box("rbEvent", "Event", '<select id="rbEvent">' + eventOpts("") + "</select>") + box("rbType", "Ticket type", '<select id="rbType">' + typeOpts("") + "</select>") +
          box("rbChannel", "Channel", '<select id="rbChannel">' + opts(CHANNELS, "") + "</select>") + box("rbGrain", "Group by", '<select id="rbGrain">' + opts([["", "Report default"], ["day", "Day"], ["hour", "Hour"], ["week", "Week"], ["month", "Month"], ["quarter", "Quarter"], ["year", "Year"]], "") + "</select>") +
          '<button type="submit" class="btn" style="align-self:flex-end">Preview</button><button type="button" class="btn ghost" id="rbReset" style="align-self:flex-end">Start over</button></form>' +
          '<p class="hint">Not every filter applies to every report; a filter a report does not use is ignored. Saved reports hold no names or emails.</p>' +
          '<div id="rbShape" hidden><h3>Columns, order and name</h3><div class="cx-fields" id="rbCols"></div>' +
          '<div class="btns" style="margin-top:10px">' + box("rbSort", "Sort by", '<select id="rbSortSel"></select>') + box("rbDir", "Direction", '<select id="rbDirSel">' + opts([["asc", "Lowest first"], ["desc", "Highest first"]], "asc") + "</select>") +
          box("rbLimit", "Row limit", '<input type="number" id="rbLimit" min="1" max="50000" value="5000">') + box("rbName", "Report name", '<input type="text" id="rbNameIn" maxlength="120" style="min-width:260px">') +
          '<button type="button" class="btn" id="rbSave" style="align-self:flex-end">Save report</button></div><p class="hint">Use the arrows to change the column order.</p></div>' +
          '<div id="rbPrev"></div></section>' : "") +
        '<section class="panel"><div class="cx-printhead"><h1 id="rbPh"></h1><p id="rbPm"></p></div><div id="rbOut"></div></section></div>';
      function filters() {
        var o = {}; [["from", "rbFrom"], ["to", "rbTo"], ["perf_from", "rbPf"], ["perf_to", "rbPt"], ["event", "rbEvent"], ["ticket_type", "rbType"], ["channel", "rbChannel"], ["grain", "rbGrain"]].forEach(function (p) { if (g(p[1])) o[p[0]] = g(p[1]); });
        return o;
      }
      function paintList() {
        $("#rbList").innerHTML = table31(defs);
        $$("[data-rb-run]").forEach(function (b) { on(b, "click", function () { return runDef(defs[Number(b.dataset.rbRun)]); }); });
        $$("[data-rb-edit]").forEach(function (b) { on(b, "click", function () { return loadDef(defs[Number(b.dataset.rbEdit)]); }); });
        $$("[data-rb-del]").forEach(function (b) {
          on(b, "click", function () {
            var d = defs[Number(b.dataset.rbDel)];
            return confirmAction({ title: "Delete saved report?", reason: false, confirmLabel: "Delete", danger: true, message: "<b>" + esc(d.name) + "</b> will be removed. Files already downloaded are not affected." }).then(function (ok) {
              if (!ok) return; return rpc31("admin_report_def_delete", { p_app: APP, p_id: d.id }).then(function () { defs.splice(Number(b.dataset.rbDel), 1); paintList(); toast("Deleted"); });
            });
          });
        });
      }
      function table31(rows) {
        return '<div class="tablewrap"><table><thead><tr><th scope="col">Name</th><th scope="col">Base report</th><th scope="col">Columns</th><th scope="col"></th></tr></thead><tbody>' +
          (rows.length ? rows.map(function (d, i) {
            var p = d.params || {};
            return "<tr><td><b>" + esc(d.name) + "</b></td><td>" + esc(titleOf[p.base] || p.base) + '</td><td class="hint">' + esc((p.columns || []).length ? (p.columns || []).length + " chosen" : "all") + "</td><td>" +
              '<button type="button" class="btn sm" data-rb-run="' + i + '">Run</button>' + (isAdmin ? ' <button type="button" class="btn ghost sm" data-rb-edit="' + i + '">Edit</button> <button type="button" class="btn ghost sm" data-rb-del="' + i + '">Delete</button>' : "") + "</td></tr>";
          }).join("") : emptyRow(4, isAdmin ? "No saved reports yet. Build one below." : "No saved reports yet.")) + "</tbody></table></div>";
      }
      function showRun(res, name) {
        $("#rbPh").textContent = name; $("#rbPm").textContent = "Eastern time. Generated " + fmtDT(res.generated_at) + ". Draft for review.";
        $("#rbOut").innerHTML = '<div class="head cx-noprint"><h2>' + esc(name) + '</h2><div class="btns"><button type="button" class="btn ghost" id="rbCsv">CSV file</button><button type="button" class="btn ghost" id="rbPrint">Print</button></div></div>' +
          '<p class="hint">' + esc(res.note || "") + "</p>" + resTable(res, name);
        on("rbPrint", "click", function () { window.print(); });
        on("rbCsv", "click", function () { download("concours-report-" + todayStr() + ".csv", toCSV(csvCols(res), res.rows.concat([totalRow(res)]))); toast("CSV saved"); });
        $("#rbOut").scrollIntoView({ block: "nearest" });
      }
      function runDef(d) { return rpc31("admin_report_def_run", { p_app: APP, p_id: d.id }).then(function (res) { showRun(res, d.name); }).catch(function (e) { $("#rbOut").innerHTML = errBlock(e); }); }
      if (isAdmin) {
        function paintShape(res, sel) {
          preview = res; sel = sel || {};
          var cols = res.columns || [], chosen = sel.columns && sel.columns.length ? sel.columns : cols.map(function (c) { return c.key; });
          $("#rbShape").hidden = false;
          var ordered = chosen.concat(cols.map(function (c) { return c.key; }).filter(function (k) { return chosen.indexOf(k) < 0; }));
          $("#rbCols").innerHTML = ordered.map(function (k) {
            var c = cols.find(function (x) { return x.key === k; }); if (!c) return "";
            return '<div class="btns"><label class="check"><input type="checkbox" data-rbc="' + esc(k) + '"' + (chosen.indexOf(k) >= 0 ? " checked" : "") + "> " + esc(c.label) + '</label><button type="button" class="btn ghost sm" data-rb-up="' + esc(k) + '" aria-label="Move ' + esc(c.label) + ' earlier">&uarr;</button><button type="button" class="btn ghost sm" data-rb-down="' + esc(k) + '" aria-label="Move ' + esc(c.label) + ' later">&darr;</button></div>';
          }).join("");
          function order() { return $$("[data-rbc]").map(function (c) { return c.dataset.rbc; }); }
          function move(k, dir) { var el = $('[data-rbc="' + k + '"]').closest(".btns"), sib = dir < 0 ? el.previousElementSibling : el.nextElementSibling; if (!sib) return; if (dir < 0) el.parentNode.insertBefore(el, sib); else el.parentNode.insertBefore(sib, el); }
          $$("[data-rb-up]").forEach(function (b) { b.addEventListener("click", function () { move(b.dataset.rbUp, -1); }); });
          $$("[data-rb-down]").forEach(function (b) { b.addEventListener("click", function () { move(b.dataset.rbDown, 1); }); });
          $("#rbSortSel").innerHTML = '<option value="">As the report orders it</option>' + cols.map(function (c) { return '<option value="' + esc(c.key) + '"' + (c.key === sel.sort_key ? " selected" : "") + ">" + esc(c.label) + "</option>"; }).join("");
          $("#rbDirSel").value = sel.sort_desc ? "desc" : "asc"; $("#rbLimit").value = sel.limit || 5000;
          if (sel.name != null) $("#rbNameIn").value = sel.name;
          $("#rbPrev").innerHTML = '<h3>Preview (first rows)</h3>' + resTable(Object.assign({}, res, { rows: (res.rows || []).slice(0, 25) }));
        }
        function doPreview(sel) {
          var base = g("rbBaseSel"), o = filters();
          $("#rbPrev").innerHTML = '<p class="muted" role="status">Building the preview...</p>';
          return rpc31("admin_rpt_" + base, { p_app: APP, p_filters: Object.assign({ limit: 200 }, o) }).then(function (res) { paintShape(res, sel); }).catch(function (e) { $("#rbShape").hidden = true; $("#rbPrev").innerHTML = errBlock(e); });
        }
        $("#rbForm").addEventListener("submit", function (e) { e.preventDefault(); doPreview({}); });
        on("rbReset", "click", function () { editing = null; $("#rbH").textContent = "Build a report"; $("#rbForm").reset(); $("#rbShape").hidden = true; $("#rbPrev").innerHTML = ""; });
        function loadDef(d) {
          var p = d.params || {}, f = p.filters || {};
          editing = d; $("#rbH").textContent = "Edit: " + d.name; $("#rbBaseSel").value = p.base;
          [["from", "rbFrom"], ["to", "rbTo"], ["perf_from", "rbPf"], ["perf_to", "rbPt"], ["event", "rbEvent"], ["ticket_type", "rbType"], ["channel", "rbChannel"], ["grain", "rbGrain"]].forEach(function (q) { $("#" + q[1]).value = f[q[0]] || ""; });
          $("#rbBuild").scrollIntoView({ block: "start" });
          return doPreview({ columns: p.columns, sort_key: p.sort_key, sort_desc: p.sort_desc, limit: p.limit, name: d.name });
        }
        on("rbSave", "click", function () {
          var name = g("rbNameIn"), cols = $$("[data-rbc]").filter(function (c) { return c.checked; });
          var ordered = $$("[data-rbc]").filter(function (c) { return c.checked; }).map(function (c) { return c.dataset.rbc; });
          if (name.length < 2) { toast("Give the report a name (at least 2 characters)."); return; }
          if (!cols.length) { toast("Choose at least one column."); return; }
          var body = { name: name, base: g("rbBaseSel"), filters: filters(), columns: ordered, sort_key: g("rbSortSel") || null, sort_desc: g("rbDirSel") === "desc", limit: g("rbLimit") };
          if (editing) body.id = editing.id;
          return rpc31("admin_report_def_save", { p_app: APP, p: body }).then(function (d) {
            var i = defs.findIndex(function (x) { return x.id === d.id; }); if (i >= 0) defs[i] = d; else defs.push(d);
            editing = null; $("#rbH").textContent = "Build a report"; paintList(); toast("Saved " + d.name); return runDef(d);
          });
        });
        window.__cxLoadDef = loadDef;
      }
      function loadDef(d) { return window.__cxLoadDef ? window.__cxLoadDef(d) : null; }
      paintList();
    }).catch(function (e) { main().innerHTML = '<div class="view"><h1>Report builder</h1>' + errBlock(e) + "</div>"; });
  };
})();
