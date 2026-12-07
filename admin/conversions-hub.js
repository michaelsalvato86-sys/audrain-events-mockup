/* Concours hub: Conversions + Event pixels (2026-11-27). First draft for human review. Back end: backend/83-event-tracking.sql.
   Conversions: first-party view of orders and net revenue by source, ad-platform click id (Meta fbclid, Google gclid, TikTok ttclid) and campaign.
   TEST (demo) EVENTS ARE EXCLUDED unless you tick the box. No personal data.
   Event pixels: per-event pixel overrides (Etix "per-campaign pixel overrides"), the mute switch that keeps a test event out of every pixel and the
   server relay, and up to 3 extra GA4 ids for the brand. Reads work for admin, support and viewer; changes are admin only, enforced in the database.
   Loaded after admin.js, which hands over its helpers as window.ADM. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, money = A.money, n0 = A.n0, toast = A.toast, on = A.on, pill = A.pill, tile = A.tile,
    emptyRow = A.emptyRow, errBlock = A.errBlock, fld = A.fld, openDialog = A.openDialog, main = function () { return A.main(); };
  var NOT_ON = "Not switched on yet - needs backend/83-event-tracking.sql applied.";
  function r83(fn, args) {
    return A.rpc("tix", fn, args).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }
  function dayStart(v) { return v ? new Date(v + "T00:00").toISOString() : null; }
  function dayAfter(v) { if (!v) return null; var d = new Date(v + "T00:00"); d.setDate(d.getDate() + 1); return d.toISOString(); }
  var PLAT = { meta: "Meta (Facebook / Instagram)", google: "Google", tiktok: "TikTok", microsoft: "Microsoft", none: "No ad click id" };

  function table(cols, rows, empty) {
    return '<div class="tablewrap"><table><thead><tr>' + cols.map(function (c) { return '<th scope="col"' + (c[2] ? ' class="num"' : "") + ">" + esc(c[0]) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      (rows.length ? rows.map(function (r) { return "<tr>" + cols.map(function (c) { var v = c[1](r); return "<td" + (c[2] ? ' class="num"' : "") + ">" + v + "</td>"; }).join("") + "</tr>"; }).join("") : emptyRow(cols.length, empty)) + "</tbody></table></div>";
  }

  VIEWS.conversions = function () {
    var inc = false;
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Conversions</h1><div class="muted">Orders and net revenue by source, ad platform and campaign, from our own paid-order records</div></div>' +
      '<div class="btns"><div class="field"><label for="cvFrom">From</label><input type="date" id="cvFrom"></div><div class="field"><label for="cvTo">To</label><input type="date" id="cvTo"></div>' +
      '<label class="check"><input type="checkbox" id="cvTest"> Include test (demo) events</label><button type="button" class="btn ghost" id="cvGo">Refresh</button></div></div>' +
      '<div class="notice" role="status"><b>Test events are left out by default</b> (demo events and any event muted on the Event pixels page). Visitors and funnel steps only count people who allowed tracking, so they understate real traffic; orders and revenue are exact.</div>' +
      '<div id="cvBody"><p class="muted" role="status">Loading...</p></div></div>';
    function load() {
      inc = !!$("#cvTest").checked;
      return r83("admin_conversion_summary", { p_app: APP, p_from: dayStart($("#cvFrom").value), p_to: dayAfter($("#cvTo").value), p_include_test: inc }).then(function (d) {
        var t = d.totals || {}, f = d.funnel_visitors || {};
        $("#cvBody").innerHTML = '<div class="grid tiles">' + tile("Orders", n0(t.orders), inc ? "including test events" : "test events excluded") + tile("Tickets", n0(t.tickets)) + tile("Net revenue", money(t.net_cents), "after refunds") +
          tile("With an ad click id", n0(t.orders_with_click_id), "Meta, Google, TikTok or Microsoft") + tile("Test orders left out", n0(d.test_orders_excluded)) + "</div>" +
          '<section class="panel"><h2>By ad platform</h2>' + table([["Platform", function (r) { return esc(PLAT[r.platform] || r.platform); }], ["Orders", function (r) { return n0(r.orders); }, 1], ["Tickets", function (r) { return n0(r.tickets); }, 1], ["Net revenue", function (r) { return money(r.net_cents); }, 1]], d.by_platform || [], "No orders in this range.") + "</section>" +
          '<section class="panel"><h2>By source</h2>' + table([["Source", function (r) { return esc(r.source); }], ["Orders", function (r) { return n0(r.orders); }, 1], ["Tickets", function (r) { return n0(r.tickets); }, 1], ["Net revenue", function (r) { return money(r.net_cents); }, 1]], d.by_source || [], "No orders in this range.") + "</section>" +
          '<section class="panel"><h2>By campaign</h2>' + table([["Campaign", function (r) { return esc(r.campaign); }], ["Orders", function (r) { return n0(r.orders); }, 1], ["Tickets", function (r) { return n0(r.tickets); }, 1], ["Net revenue", function (r) { return money(r.net_cents); }, 1]], d.by_campaign || [], "No orders in this range.") + "</section>" +
          '<section class="panel"><h2>By sales channel</h2>' + table([["Channel", function (r) { return esc(r.channel); }], ["Orders", function (r) { return n0(r.orders); }, 1], ["Net revenue", function (r) { return money(r.net_cents); }, 1]], d.by_channel || [], "No orders in this range.") + "</section>" +
          '<section class="panel"><h2>Funnel (visitors who allowed tracking)</h2>' + table([["Step", function (r) { return esc(r[0]); }], ["Visitors", function (r) { return n0(r[1]); }, 1]], [["Page views", f.page_view], ["Viewed tickets", f.view_content], ["Added to cart", f.add_to_cart], ["Started checkout", f.initiate_checkout]], "") + "</section>" +
          '<p class="hint">' + esc(d.note || "") + "</p>";
      }).catch(function (e) { $("#cvBody").innerHTML = errBlock(e); });
    }
    on("cvGo", "click", load); on("cvTest", "change", load);
    return load();
  };

  var IDS = [["meta_pixel_id", "Meta pixel id", /^[0-9]{8,20}$/], ["ga4_id", "GA4 id (G-...)", /^G-[A-Z0-9]{6,12}$/], ["google_ads_id", "Google Ads id (AW-...)", /^AW-[0-9]{6,15}$/],
    ["google_ads_purchase_label", "Ads purchase label", /^[A-Za-z0-9_-]{6,40}$/], ["tiktok_pixel_id", "TikTok pixel id", /^[A-Z0-9]{10,32}$/]];

  VIEWS.eventpixels = function () {
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Event pixels</h1><div class="muted">Per-event pixel overrides, the mute switch for test events, and extra GA4 ids</div></div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="epRefresh">Refresh</button></div></div>' +
      '<div class="notice" role="status"><b>Muted events never reach a pixel or the server relay.</b> Demo events (slug starts with zz-) are always treated as test events. An override adds that event\'s own pixel ids <b>in addition to</b> the brand ids set on Tracking and pixels. ' +
      'TikTok per-event pixels are saved but the browser applies only the brand TikTok pixel; per-event TikTok goes through the server relay.</div>' +
      '<section class="panel"><h2>Events</h2><div id="epBody"><p class="muted" role="status">Loading...</p></div></section>' +
      '<section class="panel"><h2>Extra GA4 ids for the brand</h2><div id="epGa"></div></section></div>';
    function load() {
      return Promise.all([r83("admin_event_tracking_list", { p_app: APP }), A.rpc("tix", "admin_tracking_settings", { p_app: APP }).catch(function () { return null; })]).then(function (r) {
        var rows = r[0] || [], ro = A.isRO(), st = r[1] && r[1].settings;
        $("#epBody").innerHTML = table([["Event", function (e) { return "<b>" + esc(e.title) + "</b><br><span class=\"muted\">" + esc(e.slug) + "</span>"; }],
          ["Published", function (e) { return e.published ? pill("yes", "ok") : pill("no"); }],
          ["Test / muted", function (e) { return e.is_test ? pill(e.suppress ? "Muted" : "Test (demo)", "warn") : pill("Live pixels", "ok"); }],
          ["Own pixels", function (e) { var a = []; IDS.forEach(function (f) { if (e[f[0]] && f[0] !== "google_ads_purchase_label") a.push(esc(f[1].split(" ")[0] + " " + e[f[0]])); }); return a.length ? a.join("<br>") : '<span class="muted">brand pixels only</span>'; }]].concat(ro ? [] :
          [["", function (e) { return '<button type="button" class="btn ghost sm" data-ep="' + esc(e.event_id) + '">Edit</button>'; }]]), rows, "No events yet.");
        $$("[data-ep]").forEach(function (b) { on(b, "click", function () { edit(rows.filter(function (x) { return x.event_id === b.dataset.ep; })[0]); }); });
        var extra = (st && st.ga4_extra) || [];
        $("#epGa").innerHTML = ro ? '<p class="hint">' + (extra.length ? esc(extra.join(", ")) : "None.") + "</p>" :
          '<form class="form" id="gaForm" novalidate>' + fld("ga_extra", "Extra GA4 ids (comma separated, up to 3)", "text", extra.join(", "), { wide: true, hint: "Each one receives the same events as the main GA4 id. Cross-domain measurement must also be set up in Google Analytics for the ticketing domain." }) +
          '</form><div class="btns"><button type="button" class="btn" id="gaSave">Save extra GA4 ids</button></div>';
        on("gaSave", "click", function () {
          var ids = String($("#ga_extra").value || "").split(/[,\s]+/).map(function (x) { return x.trim().toUpperCase(); }).filter(Boolean);
          return r83("admin_save_tracking_ga4_extra", { p_app: APP, p_ids: ids }).then(function () { toast("Extra GA4 ids saved"); return load(); });
        });
      }).catch(function (e) { $("#epBody").innerHTML = errBlock(e); });
    }
    function edit(e) {
      if (!e) return;
      var body = '<form class="form" id="epForm" novalidate>' + fld("ep_suppress", "Mute: never load a pixel or send to the server relay for this event", "check", e.suppress, { wide: true, hint: "Demo events are always muted." }) +
        IDS.map(function (f) { return fld("ep_" + f[0], f[1], "text", e[f[0]] || "", { wide: false }); }).join("") + fld("ep_note", "Note", "text", e.note || "", { wide: true }) + "</form>";
      function read(b) {
        var o = { suppress: !!$("#ep_suppress", b).checked, note: $("#ep_note", b).value.trim() };
        IDS.forEach(function (f) { o[f[0]] = $("#ep_" + f[0], b).value.trim(); });
        return o;
      }
      return openDialog({ title: "Pixels for " + e.title, body: body, wide: true,
        buttons: [{ label: "Save", value: "ok", cls: "primary" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
        validate: function (b) { var o = read(b), bad = IDS.filter(function (f) { return o[f[0]] && !f[2].test(o[f[0]]); })[0]; return bad ? "That is not a valid " + bad[1] + "." : ""; },
        collect: function (b) { return read(b); } }).then(function (o) {
        if (!o) return;
        return r83("admin_save_event_tracking", { p_app: APP, p_event: e.event_id, p_settings: o }).then(function () { toast("Event pixels saved"); return load(); });
      });
    }
    on("epRefresh", "click", load);
    return load();
  };
})();
