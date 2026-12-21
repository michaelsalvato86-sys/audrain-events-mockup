/* Concours hub: Ads (read-only) (2026-11-24). FIRST DRAFT for human, finance and ads-owner review.
   Back end: backend/44-ads-mirror.sql (a READ-ONLY copy of Concours ad data, filled by deploy/ads_mirror_sync.py). Loaded after admin.js, which hands over its
   helpers as window.ADM. Adds an "Ads (read-only)" page and menu item for admin, viewer and support. Every number comes from a tix.admin_ads_* RPC; the page never
   reads a table, never receives personal data (aggregates and campaign / ad / creative names only) and contains NO control that changes anything: the only
   buttons filter what is shown. Campaigns, budgets and creative are managed in the Ad Hub, a separate system. Charts are inline SVG (no library), each with a
   text title and description and its data table directly beneath. Names come from the ad platforms, so every value is escaped before it is shown. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var VIEWS = A.VIEWS, $ = A.$, esc = A.esc, money = A.money, n0 = A.n0, fmtDT = A.fmtDT, pill = A.pill, tile = A.tile, errBlock = A.errBlock, store = A.store,
    main = function () { return A.main(); }, APP = A.APP;
  function rpc(fn, f) { return A.rpc("tix", fn, f === undefined ? { p_app: APP } : { p_app: APP, p_filters: f }); }

  var st = document.createElement("style");
  st.textContent = ".ah-controls{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;align-items:end}" +
    ".ah-chart{width:100%;height:auto;max-width:100%;display:block}.ah-legend{display:flex;gap:16px;flex-wrap:wrap;margin:6px 0;font-size:13.5px}" +
    ".ah-sw{display:inline-block;width:22px;height:0;border-top:3px solid;vertical-align:middle;margin-right:6px}.ah-sw.bar{height:10px;border-top:0;background:var(--s1);border-radius:2px}" +
    ".ah-tbl{max-height:260px;overflow:auto;margin-top:8px}.ah-ax{fill:var(--muted);font-size:11px}.ah-grid{stroke:var(--grid);stroke-width:1}" +
    ".ah-note{font-size:13px;color:var(--muted);max-width:80ch}.ah-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:14px}" +
    ".ah-bar{fill:var(--s1)}.ah-lbl{fill:currentColor;font-size:12px}.ah-val{fill:currentColor;font-size:12px;font-weight:600}";
  document.head.appendChild(st);

  var F = { from: "", to: "", platform: "", campaign: "" }, D = null;
  function sv(k) { return store.get("adm.ads." + k, ""); }
  function filters() { var f = {}; if (F.from) f.from = F.from; if (F.to) f.to = F.to; if (F.platform) f.platform = F.platform; if (F.campaign) f.campaign = F.campaign; return f; }
  function roas(x) { return x == null ? "-" : Number(x).toFixed(2) + "x"; }
  function pc(x) { return x == null ? "-" : (Number(x) * 100).toFixed(2) + "%"; }
  function day(s) { return s ? new Date(String(s).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" }) : "-"; }
  function plat(p) { return p === "meta" ? "Meta" : p === "google" ? "Google" : p === "tiktok" ? "TikTok" : String(p || "-"); }
  function niceMax(x) { if (x <= 0) return 1; var p = Math.pow(10, Math.floor(Math.log10(x))), m = x / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; }
  function axisMoney(c) { var v = c / 100; return "$" + (v >= 1e3 ? (v / 1e3).toFixed(v % 1e3 ? 1 : 0) + "k" : Math.round(v)); }
  function pillFor(cls) { return pill(cls || "other", { live: "ok", learning: "warn", paused: "", disapproved: "bad", ended: "" }[cls] || ""); }
  function dt(id, cols, rows, empty) {
    return '<div class="tablewrap ah-tbl"><table id="' + id + '"><thead><tr>' + cols.map(function (c) { return '<th scope="col"' + (c.num ? ' class="num"' : "") + ">" + esc(c.label) + "</th>"; }).join("") +
      "</tr></thead><tbody>" + (rows.length ? rows.map(function (r) { return "<tr>" + cols.map(function (c) { return "<td" + (c.num ? ' class="num"' : "") + ">" + (c.html ? c.html(r) : esc(c.f(r))) + "</td>"; }).join("") + "</tr>"; }).join("") :
        '<tr><td colspan="' + cols.length + '" class="empty">' + esc(empty || "No data.") + "</td></tr>") + "</tbody></table></div>";
  }

  // spend (bars, left axis) and tickets sold (line, right axis) by day
  function dayChart(rows) {
    if (!rows.length) return '<p class="ah-note">No ad days in this window.</p>';
    var W = 780, H = 300, L = 54, R = 54, T = 14, B = 40, pw = W - L - R, ph = H - T - B, n = rows.length;
    var sMax = niceMax(Math.max.apply(null, rows.map(function (r) { return r.spend_cents; }).concat([1]))), tick = function (r) { return (r.showpass_tickets || 0) + (r.hub_tickets_all || 0); };
    var tMax = niceMax(Math.max.apply(null, rows.map(tick).concat([1]))), bw = Math.max(1, pw / n - 1);
    function X(i) { return L + pw * (i + 0.5) / n; } function YS(v) { return T + ph - ph * v / sMax; } function YT(v) { return T + ph - ph * v / tMax; }
    var g = "";
    for (var i = 0; i <= 4; i++) { var y = T + ph - ph * i / 4; g += '<line class="ah-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"/><text class="ah-ax" x="' + (L - 6) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end">' + esc(axisMoney(sMax * i / 4)) + '</text><text class="ah-ax" x="' + (W - R + 6) + '" y="' + (y + 4).toFixed(1) + '">' + Math.round(tMax * i / 4) + "</text>"; }
    rows.forEach(function (r, k) { var h = ph * r.spend_cents / sMax; g += '<rect class="ah-bar" x="' + (X(k) - bw / 2).toFixed(1) + '" y="' + (T + ph - h).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '"/>'; });
    g += '<path d="' + rows.map(function (r, k) { return (k ? "L" : "M") + X(k).toFixed(1) + " " + YT(tick(r)).toFixed(1); }).join(" ") + '" fill="none" stroke="var(--s2)" stroke-width="2.5"/>';
    [0, Math.floor((n - 1) / 2), n - 1].filter(function (v, k, a) { return a.indexOf(v) === k; }).forEach(function (k) { g += '<text class="ah-ax" x="' + X(k).toFixed(1) + '" y="' + (H - B + 16) + '" text-anchor="middle">' + esc(day(rows[k].day)) + "</text>"; });
    return '<svg class="ah-chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-labelledby="ahDayT ahDayD"><title id="ahDayT">Ad spend and tickets sold by day</title><desc id="ahDayD">Bars are ad spend per day (left axis, dollars). The line is tickets sold per day (right axis): hub orders plus the ticketing season history (Showpass to 2026, Etix for 2027). The table below has every day.</desc>' + g + "</svg>" +
      '<div class="ah-legend"><span><span class="ah-sw bar"></span>Ad spend (left axis)</span><span><span class="ah-sw" style="border-top-color:var(--s2)"></span>Tickets sold, hub + ticket history: Showpass to 2026, Etix 2027 (right axis)</span></div>';
  }
  // horizontal bars: rows [{label, value, text}]
  function hbars(id, title, desc, rows) {
    if (!rows.length) return '<p class="ah-note">No data in this window.</p>';
    var W = 760, lh = 26, L = 250, R = 110, H = rows.length * lh + 10, max = Math.max.apply(null, rows.map(function (r) { return r.value; }).concat([1])), g = "";
    rows.forEach(function (r, i) {
      var y = 5 + i * lh, w = (W - L - R) * r.value / max, lab = String(r.label); if (lab.length > 38) lab = lab.slice(0, 37) + "...";
      g += '<text class="ah-lbl" x="' + (L - 8) + '" y="' + (y + 16) + '" text-anchor="end">' + esc(lab) + '</text><rect class="ah-bar" x="' + L + '" y="' + (y + 3) + '" width="' + Math.max(1, w).toFixed(1) + '" height="' + (lh - 8) + '"/><text class="ah-val" x="' + (L + w + 6).toFixed(1) + '" y="' + (y + 16) + '">' + esc(r.text) + "</text>";
    });
    return '<svg class="ah-chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-labelledby="' + id + 'T ' + id + 'D"><title id="' + id + 'T">' + esc(title) + '</title><desc id="' + id + 'D">' + esc(desc) + "</desc>" + g + "</svg>";
  }

  VIEWS.ads = function () {
    F.from = sv("from") || F.from; F.to = sv("to") || F.to; F.platform = sv("platform") || F.platform; F.campaign = sv("campaign") || F.campaign;
    var f = filters();
    return Promise.all([rpc("admin_ads_status"), rpc("admin_ads_summary", f), rpc("admin_ads_by_campaign", f), rpc("admin_ads_by_ad", f), rpc("admin_ads_by_platform", f),
      rpc("admin_ads_sales_vs_spend", f), rpc("admin_ads_status_list", f), rpc("admin_ads_tieout")]).then(function (r) {
      D = { status: r[0], sum: r[1], camps: r[2] || [], ads: r[3] || [], plats: r[4] || [], sales: r[5] || { rows: [], totals: {} }, list: r[6] || { campaigns: [], adsets: [], ads: [] }, tie: r[7] };
      draw();
    }).catch(function (e) { main().innerHTML = '<div class="view"><div class="head"><div><h1>Ads (read-only)</h1></div></div>' + errBlock(e) + "</div>"; });
  };

  // Campaign-level Meta spend is what the Ad spend and goal figures use, so that is the like-for-like tie-out. Ad-level spend is shown on its own line:
  // it is lower because it cannot include spend on ads that are no longer in the account.
  function tieText(t) {
    if (!t) return "";
    if (t.ties_campaign_level === null || t.ties_campaign_level === undefined) {
      return "Meta spend " + (t.ties ? "ties to" : "differs from") + " the existing Ad spend and goal figures (mirror " + money(t.mirror_meta_cents) + ", loaded " + money(t.ad_spend_meta_cents) + ").";
    }
    var gap = Number(t.ad_level_gap_cents || 0);
    return "Campaign-level Meta spend " + (t.ties_campaign_level ? "ties to" : "differs from") + " the Ad spend and goal figures (" + money(t.campaign_level_cents) + " synced, " + money(t.ad_spend_meta_cents) + " loaded). " +
      "Ad-level spend, used in the ad tables above, is " + money(t.ad_level_cents) + ", which is " + money(Math.abs(gap)) + (gap < 0 ? " lower" : " higher") +
      " because it excludes spend on ads that are no longer in the account.";
  }

  function draw() {
    var s = D.sum || {}, stt = D.status || {}, sales = D.sales || {}, rows = sales.rows || [], tot = sales.totals || {}, list = D.list, w = s.window || {};
    var allCamps = (list.campaigns || []);
    var count = function (arr, c) { return arr.filter(function (x) { return x.status_class === c; }).length; };
    var banner = '<div class="notice" role="status"><b>Read only.</b> Campaigns, budgets and creative are managed in the Ad Hub. This page is a read-only copy of Concours ad data; it cannot start, pause, edit or budget anything.</div>';
    var pausedNote = stt.paused_note ? '<div class="notice warn" role="status">' + esc(stt.paused_note) + " Ads were paused after the 2026 event (October 6), so no new spend is expected until they are relaunched in the Ad Hub.</div>" : "";
    var synced = (stt.platforms || []).reduce(function (m, p) { return p.last_success && (!m || p.last_success > m) ? p.last_success : m; }, null);
    var ageH = synced ? (Date.now() - new Date(synced).getTime()) / 3600000 : null;
    var staleNote = (ageH === null || ageH > 36) ? '<div class="notice warn" role="status">The nightly ads mirror has not synced in the last day and a half' + (synced ? ' (last sync ' + esc(fmtDT(synced)) + ')' : '') + '. Figures below may be out of date.</div>' : '';
    var controls = '<form id="ahForm" class="ah-controls" aria-label="Filters (these only change what is shown)">' +
      '<div class="field"><label for="ahFrom">From</label><input type="date" id="ahFrom" value="' + esc(F.from) + '"></div><div class="field"><label for="ahTo">To</label><input type="date" id="ahTo" value="' + esc(F.to) + '"></div>' +
      '<div class="field"><label for="ahPlat">Platform</label><select id="ahPlat"><option value="">All platforms</option>' + ["meta", "google", "tiktok"].map(function (p) { return '<option value="' + p + '"' + (F.platform === p ? " selected" : "") + ">" + plat(p) + "</option>"; }).join("") + "</select></div>" +
      '<div class="field"><label for="ahCamp">Campaign</label><select id="ahCamp"><option value="">All Concours campaigns</option>' + allCamps.map(function (c) { return '<option value="' + esc(c.campaign_id) + '"' + (F.campaign === c.campaign_id ? " selected" : "") + ">" + esc(c.name) + "</option>"; }).join("") + "</select></div>" +
      '<div class="btns"><button type="submit" class="btn">Show</button> <button type="button" class="btn ghost" id="ahReset">Clear filters</button></div></form>';
    var tiles = tile("Spend", money(s.spend_cents), (w.from ? w.from + " to " + w.to : "No days loaded")) + tile("Impressions", n0(s.impressions), "CPM " + money(s.cpm_cents)) +
      tile("Clicks", n0(s.clicks), n0(s.link_clicks) + " link clicks, CTR " + pc(s.ctr) + ", CPC " + money(s.cpc_cents)) +
      tile("Purchases (platform)", n0(s.purchases), "As reported by the ad platform") + tile("Cost per purchase", money(s.cpa_cents), "Spend / platform purchases") +
      tile("Return on ad spend", roas(s.roas), money(s.purchase_value_cents) + " platform purchase value") +
      tile("Tickets from ads", n0(s.tickets_from_ads), n0(s.orders_from_ads) + " hub orders with an ad source" + (s.hub_cpa_cents != null ? ", cost each " + money(s.hub_cpa_cents) : ""));
    var campRows = D.camps.slice().sort(function (a, b) { return b.spend_cents - a.spend_cents; }), adRows = D.ads.slice(0, 12), platRows = D.plats;
    var syncRows = (stt.platforms || []);
    var statusTbl = dt("ahStatus", [{ label: "Platform", f: function (r) { return plat(r.platform); } }, { label: "Campaign", f: function (r) { return r.name; } },
      { label: "Status", html: function (r) { return pillFor(r.status_class) + ' <span class="muted">' + esc(String(r.effective_status || "").toLowerCase().replace(/_/g, " ")) + "</span>"; } },
      { label: "Daily budget (as read)", num: 1, f: function (r) { return r.daily_budget_cents ? money(r.daily_budget_cents) : "-"; } },
      { label: "Lifetime budget (as read)", num: 1, f: function (r) { return r.lifetime_budget_cents ? money(r.lifetime_budget_cents) : "-"; } },
      { label: "Last seen", f: function (r) { return fmtDT(r.last_seen); } }], allCamps, "No campaigns are mirrored yet. Run deploy/ads_mirror_sync.py (see docs/ADS-MIRROR.md).");
    var adStatusTbl = dt("ahAds", [{ label: "Platform", f: function (r) { return plat(r.platform); } }, { label: "Ad", f: function (r) { return r.name; } }, { label: "Creative", f: function (r) { return r.creative_name || "-"; } },
      { label: "Status", html: function (r) { return pillFor(r.status_class); } }, { label: "Last seen", f: function (r) { return fmtDT(r.last_seen); } }], list.ads || [], "No ads are mirrored yet.");
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Ads (read-only)</h1><div class="muted">Concours ads only. Data synced ' + esc(synced ? fmtDT(synced) : "never") + ". Meta purchases use the platform's default window (7-day click, 1-day view).</div></div></div>" +
      banner + pausedNote + staleNote + '<section class="panel" aria-label="Filters">' + controls + "</section>" +
      '<section aria-label="Totals"><div class="grid tiles">' + tiles + "</div><p class=\"ah-note\">" + esc(s.note || "") + "</p></section>" +
      '<section class="panel" aria-labelledby="ahH1"><h2 id="ahH1">Spend against ticket sales, by day</h2>' + dayChart(rows) +
      dt("ahDayTbl", [{ label: "Day", f: function (r) { return r.day; } }, { label: "Spend", num: 1, f: function (r) { return money(r.spend_cents); } }, { label: "Platform purchases", num: 1, f: function (r) { return n0(r.platform_purchases); } },
        { label: "Hub tickets", num: 1, f: function (r) { return n0(r.hub_tickets_all); } }, { label: "Hub tickets from ads", num: 1, f: function (r) { return n0(r.hub_tickets_from_ads); } }, { label: "Ticket history (Showpass to 2026, Etix 2027)", num: 1, f: function (r) { return n0(r.showpass_tickets); } }],
        rows, "No data.") + '<p class="ah-note">' + esc(sales.note || "") + (tot.cost_per_ticket_cents != null ? " Blended cost per ticket in this window: " + money(tot.cost_per_ticket_cents) + "." : "") + "</p></section>" +
      '<div class="ah-cols"><section class="panel" aria-labelledby="ahH2"><h2 id="ahH2">Spend by campaign</h2>' +
      hbars("ahCamp", "Ad spend by campaign", "Horizontal bars, one per Concours campaign, longest bar is the highest spend. Values are in the table below.", campRows.slice(0, 12).map(function (c) { return { label: c.campaign, value: c.spend_cents, text: money(c.spend_cents) }; })) +
      dt("ahCampTbl", [{ label: "Campaign", f: function (r) { return r.campaign; } }, { label: "Platform", f: function (r) { return plat(r.platform); } }, { label: "Spend", num: 1, f: function (r) { return money(r.spend_cents); } },
        { label: "Purchases", num: 1, f: function (r) { return n0(r.purchases); } }, { label: "Cost each", num: 1, f: function (r) { return money(r.cpa_cents); } }, { label: "ROAS", num: 1, f: function (r) { return roas(r.roas); } }], campRows, "No campaigns in this window.") + "</section>" +
      '<section class="panel" aria-labelledby="ahH3"><h2 id="ahH3">Platform split</h2>' +
      hbars("ahPlatChart", "Ad spend by platform", "One bar per ad platform with spend in the window. A platform that is not connected has no bar.", platRows.map(function (p) { return { label: plat(p.platform), value: p.spend_cents, text: money(p.spend_cents) }; })) +
      dt("ahPlatTbl", [{ label: "Platform", f: function (r) { return plat(r.platform); } }, { label: "Spend", num: 1, f: function (r) { return money(r.spend_cents); } }, { label: "Impressions", num: 1, f: function (r) { return n0(r.impressions); } },
        { label: "Clicks", num: 1, f: function (r) { return n0(r.clicks); } }, { label: "Purchases", num: 1, f: function (r) { return n0(r.purchases); } }, { label: "ROAS", num: 1, f: function (r) { return roas(r.roas); } }], platRows, "No spend in this window.") + "</section></div>" +
      '<section class="panel" aria-labelledby="ahH4"><h2 id="ahH4">Creative performance ranking</h2><p class="ah-note">Ads ranked by platform-reported purchases, then spend. The top twelve are charted; the table lists every ad.</p>' +
      hbars("ahCreative", "Top ads by purchases", "Horizontal bars for the twelve ads with the most platform-reported purchases. Values are in the table below.", adRows.map(function (a) { return { label: a.ad, value: a.purchases, text: n0(a.purchases) + " / " + money(a.spend_cents) }; })) +
      dt("ahAdTbl", [{ label: "#", num: 1, f: function (r) { return String(D.ads.indexOf(r) + 1); } }, { label: "Ad", f: function (r) { return r.ad; } }, { label: "Creative", f: function (r) { return r.creative || "-"; } }, { label: "Campaign", f: function (r) { return r.campaign || "-"; } },
        { label: "Spend", num: 1, f: function (r) { return money(r.spend_cents); } }, { label: "Impressions", num: 1, f: function (r) { return n0(r.impressions); } }, { label: "CTR", num: 1, f: function (r) { return pc(r.ctr); } },
        { label: "Purchases", num: 1, f: function (r) { return n0(r.purchases); } }, { label: "Cost each", num: 1, f: function (r) { return money(r.cpa_cents); } }, { label: "ROAS", num: 1, f: function (r) { return roas(r.roas); } }], D.ads, "No ads in this window.") + "</section>" +
      '<section class="panel" aria-labelledby="ahH5"><h2 id="ahH5">Status</h2><div class="grid tiles">' + tile("Live campaigns", n0(count(allCamps, "live") + count(allCamps, "learning")), "Delivering or in learning") + tile("Paused campaigns", n0(count(allCamps, "paused"))) +
      tile("Disapproved ads", n0(count(list.ads || [], "disapproved"))) + tile("Ads in learning or review", n0(count(list.ads || [], "learning")), n0((list.ads || []).length) + " ads mirrored") + "</div>" +
      "<h3>Campaigns</h3>" + statusTbl + "<h3>Ads</h3>" + adStatusTbl + "</section>" +
      '<section class="panel" aria-labelledby="ahH6"><h2 id="ahH6">Sync status</h2>' + dt("ahSync", [{ label: "Platform", f: function (r) { return plat(r.platform); } },
        { label: "State", html: function (r) { return pill(String(r.status || "").replace(/_/g, " "), r.status === "ok" ? "ok" : r.status === "partial" ? "warn" : r.status === "error" ? "bad" : ""); } },
        { label: "Last successful sync", f: function (r) { return r.last_success ? fmtDT(r.last_success) : "never"; } }, { label: "Data through", f: function (r) { return r.data_to || "-"; } },
        { label: "Rows", f: function (r) { var c = r.counts || {}; return n0(c.campaigns) + " campaigns, " + n0(c.ads) + " ads, " + n0(c.metric_rows) + " ad-days"; } }, { label: "Note", f: function (r) { return r.message || ""; } }],
      syncRows, "No sync has run yet.") + '<p class="ah-note">' + tieText(D.tie) + " Thumbnails are not shown because the platform links expire.</p></section></div>";

    $("#ahForm").addEventListener("submit", function (ev) {
      ev.preventDefault();
      F.from = $("#ahFrom").value; F.to = $("#ahTo").value; F.platform = $("#ahPlat").value; F.campaign = $("#ahCamp").value;
      ["from", "to", "platform", "campaign"].forEach(function (k) { store.set("adm.ads." + k, F[k]); });
      VIEWS.ads();
    });
    $("#ahReset").addEventListener("click", function () { F = { from: "", to: "", platform: "", campaign: "" }; ["from", "to", "platform", "campaign"].forEach(function (k) { store.set("adm.ads." + k, ""); }); VIEWS.ads(); });
  }

  function install() {
    var nav = $("nav.side");
    if (nav && !$('nav.side [data-view="ads"]')) {
      var b = document.createElement("button"); b.type = "button"; b.dataset.view = "ads"; b.textContent = "Ads (read-only)";
      b.addEventListener("click", function () { A.go("ads"); });
      var dash = $('nav.side [data-view="dashboard"]'); nav.insertBefore(b, dash && dash.nextSibling ? dash.nextSibling : nav.firstChild);
    }
  }
  install();
})();
