/* Staff app 1.1 add-ons (2026-11-24, first draft for human review): Help, scanner heartbeat, read-only guest list lookup,
   and the informational zone-rule hint after a scan.
   ADDITIVE ONLY. This file never touches scanning, signed-credential (pass.js) verification, the offline scan queue or the
   admit/reject decision. index.html calls into it from a few guarded hooks (each wrapped in try/catch and skipped when this
   file is missing), so a failure here cannot change what the gate does. Every back-end call is feature-detected: a missing
   function (PGRST202 / 404 / 42883) turns that feature off quietly. Nothing here is required to scan, online or offline.
   Help markup renderer: same rules as admin/help-hub.js (escape first, then the safe subset). Keep the two in step. */
(function () {
  "use strict";
  var VERSION = "1.1.2", BUILD = 4;                       // keep in step with android versionName / versionCode
  var HELP_KEY = "st.help.v1", HELP_TTL = 12 * 3600 * 1000, ZONE_FLAG = "ev_zone_rules_live";
  var C = null, off = {};                                  // C = context from index.html; off[feature] = back end lacks it
  function now() { return Date.now(); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function missing(e) { var m = String((e && (e.message || e.code)) || ""); return /PGRST20[25]|Could not find the function|42883|42P01|does not exist|not found|404/i.test(m) || (e && (e.code === "PGRST202" || e.code === "42883")); }
  function platform() { try { if (window.Capacitor && Capacitor.getPlatform) return Capacitor.getPlatform(); } catch (e) {} return "web"; }
  function netOk() { try { return C && C.isLive() && C.netUp(); } catch (e) { return false; } }
  function rpc(schema, fn, args, ms) {
    var p = C.SB.rpc(schema, fn, args || {});
    if (!ms) return p;
    return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error("No connection (timed out)")); }, ms); })]);
  }
  function jget(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function jset(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function when(t) { try { return new Date(t).toLocaleString("en-US", { timeZone: C.TZ, weekday: "short", hour: "numeric", minute: "2-digit" }); } catch (e) { return ""; } }

  /* ================================================================== (2) scanner heartbeat */
  var beatAt = 0, beating = false;
  function queueSize() { try { var q = JSON.parse(localStorage.getItem("st.scanq") || "[]"); return Array.isArray(q) ? q.length : 0; } catch (e) { return 0; } }
  function beat(force) {
    try {
      if (off.heartbeat || beating || !netOk() || !C.SB || !C.SB.rpc) return;
      if (now() - beatAt < (force ? 2000 : 15000)) return;   // no tight loops: at most one every 15 s (2 s when a sync or reconnect asks)
      beating = true; beatAt = now();
      var label = platform() === "ios" ? "iPhone" : platform() === "android" ? "Android phone" : "Web browser";
      var args = { p_app: C.APP, p_device: C.DEVICE, p_gate: (C.gateCode() || null), p_version: VERSION + " (" + BUILD + ")",
        p_queue: queueSize(), p_name: label + " " + C.DEVICE, p_platform: platform() };
      // fire and forget: never awaited by anything that scans, every error ignored
      rpc("tix", "scanner_heartbeat", args, 8000).then(function () { beating = false; }, function (e) { beating = false; if (missing(e)) off.heartbeat = true; });
    } catch (e) { beating = false; }
  }

  /* ================================================================== markup (escape first)  [same rules as the hub] */
  function inline(raw) {
    var codes = [];
    var s = String(raw).replace(/`([^`]+)`/g, function (m, c) { codes.push(c); return "\u0000" + (codes.length - 1) + "\u0000"; });
    s = esc(s);
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\[([^\]]+)\]\((help:[a-z0-9-]+|https:\/\/[^\s)]+)\)/g, function (m, t, u) {
      if (u.indexOf("help:") === 0) return '<a href="#help" data-hubhelp="' + u.slice(5) + '">' + t + "</a>";
      return '<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + t + "</a>";
    });
    return s.replace(/\u0000(\d+)\u0000/g, function (m, i) { return "<code>" + esc(codes[Number(i)]) + "</code>"; });
  }
  function renderMarkup(text) {
    var lines = String(text == null ? "" : text).replace(/\r/g, "").split("\n"), out = [], i = 0;
    function para() {
      var buf = [];
      while (i < lines.length && lines[i].trim() !== "" && !/^(#{2,3} |- |\d+\. |> )/.test(lines[i])) buf.push(lines[i++].trim());
      return buf.length ? "<p>" + inline(buf.join(" ")) + "</p>" : "";
    }
    while (i < lines.length) {
      var l = lines[i], m;
      if (l.trim() === "") { i++; continue; }
      if ((m = /^### (.+)$/.exec(l))) { out.push("<h3>" + inline(m[1]) + "</h3>"); i++; continue; }
      if ((m = /^## (.+)$/.exec(l))) { out.push("<h2>" + inline(m[1]) + "</h2>"); i++; continue; }
      if (/^- /.test(l)) { var li = []; while (i < lines.length && /^- /.test(lines[i])) li.push("<li>" + inline(lines[i++].slice(2)) + "</li>"); out.push("<ul>" + li.join("") + "</ul>"); continue; }
      if (/^\d+\. /.test(l)) { var ol = []; while (i < lines.length && /^\d+\. /.test(lines[i])) ol.push("<li>" + inline(lines[i++].replace(/^\d+\. /, "")) + "</li>"); out.push("<ol>" + ol.join("") + "</ol>"); continue; }
      if (/^> /.test(l)) { var q = []; while (i < lines.length && /^> /.test(lines[i])) q.push(lines[i++].slice(2)); out.push("<blockquote>" + inline(q.join(" ")) + "</blockquote>"); continue; }
      var p = para(); if (p) out.push(p); else i++;
    }
    return out.join("");
  }

  /* ================================================================== (1) Help, with the last good copy kept on the phone */
  var helpBusy = false;
  function helpCache() { var c = jget(HELP_KEY, null); return c && c.cats ? c : null; }
  async function helpRefresh(force) {
    if (off.help || helpBusy || !netOk()) return false;
    var c = helpCache();
    if (!force && c && now() - c.at < HELP_TTL) return false;
    helpBusy = true;
    try {
      var list = await rpc("tix", "help_public_list", { p_app: C.APP }, 12000);
      if (!list || !Array.isArray(list.categories)) throw new Error("No help list");
      var arts = (c && c.articles) || {}, keep = {}, slugs = [];
      list.categories.forEach(function (cat) { (cat.articles || []).forEach(function (a) { slugs.push(a); }); });
      for (var i = 0; i < slugs.length; i++) {
        var s = slugs[i]; keep[s.slug] = arts[s.slug] && arts[s.slug].updated_at === s.updated_at ? arts[s.slug] : null;
        if (!keep[s.slug]) { try { var a = await rpc("tix", "help_public_article", { p_app: C.APP, p_slug: s.slug }, 12000); if (a && a.slug) keep[s.slug] = a; } catch (e) { keep[s.slug] = arts[s.slug] || null; } }
      }
      Object.keys(keep).forEach(function (k) { if (!keep[k]) delete keep[k]; });
      var email = list.support_email || (c && c.support_email) || null;
      try { var b = await rpc("tix", "brand_public", { p_app: C.APP }, 8000); if (b && b.support_email) email = b.support_email; } catch (e) {}
      jset(HELP_KEY, { at: now(), cats: list.categories, articles: keep, support_email: email });
      return true;
    } catch (e) { if (missing(e)) off.help = true; return false; }
    finally { helpBusy = false; }
  }
  function supportLine() {
    var c = helpCache(), em = c && c.support_email;
    return '<div class="notice">Need more help? ' + (em ? 'Email <a href="mailto:' + esc(em) + '" style="color:var(--gold)">' + esc(em) + '</a>. ' : 'Ask your lead or the Ops desk. ') + 'On event day, call your lead.</div>';
  }
  var CTX_HELP = { gate: "scan-ticket", shift: "checkin-incidents", team: "gate-setup" };
  function body() { return document.getElementById("sheetBody"); }
  function setSheet(title, html) { var t = document.getElementById("sheetTitle"); if (t) t.textContent = title; var b = body(); if (b) b.innerHTML = html; }
  function openHelp(slug) {
    C.openSheet("Help", "");
    if (slug && articleFrom(slug)) showArticle(slug); else showHome();
    if (netOk()) helpRefresh(false).then(function (changed) { var hb = document.getElementById("hubHelpHome"); if (changed && hb) showHome(); });
  }
  function articleFrom(slug) { var c = helpCache(); return c && c.articles && c.articles[slug] || null; }
  function showHome(q, results, note) {
    var c = helpCache(), h = '<form id="hubHelpForm" class="field" style="gap:6px" role="search"><label class="label" for="hubHelpQ">Search Help</label><div style="display:flex;gap:8px"><input id="hubHelpQ" type="search" autocomplete="off" style="flex:1" value="' + esc(q || "") + '"><button class="btn" type="submit">Search</button></div></form><div id="hubHelpHome">';
    if (note) h += '<div class="notice">' + esc(note) + "</div>";
    if (results) {
      h += results.length ? '<div class="list">' + results.map(function (r) { return '<div class="item" style="grid-template-columns:minmax(0,1fr)"><button type="button" class="hub-link" data-hub="art" data-slug="' + esc(r.slug) + '"><div class="ti">' + esc(r.title) + '</div><div class="sub">' + esc(r.summary || "") + "</div></button></div>"; }).join("") + "</div>" : '<div class="sub">Nothing found. Try one word, such as scan or cash.</div>';
      h += '<button class="btn ghost" type="button" data-hub="help">All topics</button>';
    } else if (c) {
      h += '<div class="sub">' + (netOk() ? "" : "Offline copy from " + esc(when(c.at)) + ".") + "</div>";
      c.cats.forEach(function (cat) {
        if (!(cat.articles || []).length) return;
        h += '<div class="label" style="margin-top:6px">' + esc(cat.title) + '</div><div class="list">' + cat.articles.map(function (a) {
          return '<div class="item" style="grid-template-columns:minmax(0,1fr)"><button type="button" class="hub-link" data-hub="art" data-slug="' + esc(a.slug) + '"><div class="ti">' + esc(a.title) + '</div><div class="sub">' + esc(a.summary || "") + "</div></button></div>"; }).join("") + "</div>";
      });
    } else {
      h += '<div class="notice">' + (off.help ? "Help is not switched on yet." : netOk() ? "Loading Help..." : "Help has not been downloaded to this phone yet. Open it once with a connection, ideally on Wi-Fi, and it will work with no signal.") + "</div>";
    }
    h += "</div>" + supportLine() + '<div class="btns" style="justify-content:flex-end"><button class="btn ghost" type="button" data-close="1">Done</button></div>';
    setSheet("Help", h);
    var f = document.getElementById("hubHelpForm"); if (f) f.addEventListener("submit", function (ev) { ev.preventDefault(); search(document.getElementById("hubHelpQ").value); });
  }
  function showArticle(slug) {
    var a = articleFrom(slug);
    if (!a) { showHome(null, null, "That article is not on this phone yet."); return; }
    var rel = (a.related || []).filter(function (r) { return articleFrom(r.slug); });
    setSheet(a.title, '<button class="btn ghost" type="button" data-hub="help" style="align-self:flex-start">Back to Help</button>' +
      (a.summary ? '<div class="sub">' + esc(a.summary) + "</div>" : "") + '<div class="hub-body">' + renderMarkup(a.body) + "</div>" +
      (rel.length ? '<div class="label">Related</div><div class="list">' + rel.map(function (r) { return '<div class="item" style="grid-template-columns:minmax(0,1fr)"><button type="button" class="hub-link" data-hub="art" data-slug="' + esc(r.slug) + '"><div class="ti">' + esc(r.title) + "</div></button></div>"; }).join("") + "</div>" : "") +
      supportLine() + '<div class="btns" style="justify-content:flex-end"><button class="btn" type="button" data-close="1">Done</button></div>');
  }
  function localSearch(q) {
    var c = helpCache(); if (!c) return [];
    var toks = String(q).toLowerCase().split(/\s+/).filter(Boolean); if (!toks.length) return [];
    var out = [];
    c.cats.forEach(function (cat) {
      (cat.articles || []).forEach(function (s) {
        var a = (c.articles || {})[s.slug] || s, t = String(a.title || "").toLowerCase(), su = String(a.summary || "").toLowerCase(), tg = (a.tags || []).join(" ").toLowerCase(), bo = String(a.body || "").toLowerCase(), sc = 0, ok = true;
        toks.forEach(function (w) { var x = (t.indexOf(w) >= 0 ? 4 : 0) + (su.indexOf(w) >= 0 ? 2 : 0) + (tg.indexOf(w) >= 0 ? 2 : 0) + (bo.indexOf(w) >= 0 ? 1 : 0); if (!x) ok = false; sc += x; });
        if (ok) out.push({ slug: s.slug, title: s.title, summary: s.summary, rank: sc });
      });
    });
    return out.sort(function (x, y) { return y.rank - x.rank; }).slice(0, 20);
  }
  async function search(q) {
    q = String(q || "").trim(); if (!q) { showHome(); return; }
    var res = null, note = null;
    if (netOk() && !off.help) { try { res = await rpc("tix", "help_public_search", { p_app: C.APP, p_q: q, p_limit: 20 }, 6000); if (!Array.isArray(res)) res = null; } catch (e) { if (missing(e)) off.help = true; res = null; } }
    if (!res) { res = localSearch(q); note = "Searching the copy on this phone."; }
    // an online hit that is not on the phone yet cannot be opened offline; the list is still shown
    showHome(q, res, note);
  }

  /* ================================================================== (3) Guest list lookup (read-only) */
  var WC = { q: "", st: "all" };
  function today() { try { return new Intl.DateTimeFormat("en-CA", { timeZone: C.TZ }).format(new Date()); } catch (e) { return null; } }
  function openWillCall() {
    C.openSheet("Guest list", "");
    paintWC('<div class="sub">Type a name, order number or ticket number.</div>', "");
    if (WC.q) runWC();
  }
  function paintWC(inner, note) {
    var chips = [["all", "All"], ["not_in", "Not in yet"], ["in", "Checked in"]].map(function (x) { return '<button type="button" class="btn ' + (WC.st === x[0] ? "" : "ghost") + '" data-hub="wcstate" data-st="' + x[0] + '" style="padding:6px 10px">' + x[1] + "</button>"; }).join("");
    setSheet("Guest list", '<form id="hubWcForm" class="field" role="search"><label class="label" for="hubWcQ">Find a guest</label><div style="display:flex;gap:8px"><input id="hubWcQ" type="search" autocomplete="off" style="flex:1" value="' + esc(WC.q) + '"><button class="btn" type="submit">Find</button></div></form>' +
      '<div class="btns" style="gap:6px">' + chips + "</div>" + (note ? '<div class="notice">' + esc(note) + "</div>" : "") + '<div id="hubWcOut" style="display:flex;flex-direction:column;gap:10px">' + inner + "</div>" +
      '<div class="notice">Look-up only. Check people in by scanning their ticket.</div><div class="btns" style="justify-content:flex-end"><button class="btn ghost" type="button" data-close="1">Done</button></div>');
    var f = document.getElementById("hubWcForm"); if (f) f.addEventListener("submit", function (ev) { ev.preventDefault(); WC.q = document.getElementById("hubWcQ").value.trim(); runWC(); });
  }
  function wcRow(r) {
    var name = r.holder_name || r.pickup_name || r.buyer_name || "Guest";
    return '<div class="item" style="grid-template-columns:minmax(0,1fr) auto"><div><div class="ti">' + esc(name) + '</div><div class="sub">' + esc([r.ticket_type, r.serial, r.order_number ? "Order " + r.order_number : ""].filter(Boolean).join(" · ")) + (r.hold ? " · ON HOLD, send to the box office" : "") + '</div></div><span class="pill" style="background:' + (r.checked_in ? "var(--ok)" : "var(--panel-2)") + ';color:#fff">' + (r.checked_in ? "In" : "Not in") + "</span></div>";
  }
  async function runWC() {
    var out = function (h, note) { paintWC(h, note); };
    if (!netOk()) { out('<div class="sub">The guest list needs a connection. It is not kept on the phone.</div>'); return; }
    if (off.guestlist && off.find) { out('<div class="sub">The guest list is not switched on yet.</div>'); return; }
    out('<div class="sub">Looking...</div>');
    if (!off.guestlist) {
      try {
        var r = await rpc("tix", "admin_guestlist", { p_app: C.APP, p_event_id: null, p_day: today(), p_q: WC.q || null, p_state: WC.st, p_limit: 100, p_offset: 0 }, 15000);
        var rows = (r && r.rows) || [];
        out('<div class="sub">' + esc(String(r.checked_in || 0)) + " checked in, " + esc(String(r.not_in || 0)) + " not yet, " + esc(String(r.total || 0)) + " total today" + ((r.total || 0) > rows.length ? " (showing " + rows.length + ", type to narrow)" : "") + '</div><div class="list">' + (rows.length ? rows.map(wcRow).join("") : '<div class="item" style="grid-template-columns:1fr"><div class="sub">No one found.</div></div>') + "</div>");
        return;
      } catch (e) {
        if (missing(e)) off.guestlist = true;
        else if (/Admins, support or viewers only|Staff only/i.test(String(e.message))) off.guestlist = true;   // role cannot read the full list
        else { out('<div class="sub">Could not load the list: ' + esc(e.message || "error") + ". Try again.</div>"); return; }
      }
    }
    // The staff-level ticket lookup (lanyard search): serial, email or part of one, 3+ characters, no check-in state.
    if (off.find) { out('<div class="sub">The guest list is not switched on yet.</div>'); return; }
    if (WC.q.length < 3) { out('<div class="sub">Type at least 3 letters of a ticket number or email.</div>', "Your role can open ticket look-up, not the full guest list."); return; }
    try {
      var f = await rpc("tix", "staff_find_tickets", { p_app: C.APP, p_q: WC.q }, 15000);
      f = Array.isArray(f) ? f : [];
      out('<div class="list">' + (f.length ? f.map(function (t) { return '<div class="item" style="grid-template-columns:minmax(0,1fr) auto"><div><div class="ti">' + esc(t.holder || "Guest") + '</div><div class="sub">' + esc([t.type, t.serial, t.event].filter(Boolean).join(" · ")) + '</div></div><span class="pill" style="background:var(--panel-2);color:#fff">' + esc(t.status || "") + "</span></div>"; }).join("") : '<div class="item" style="grid-template-columns:1fr"><div class="sub">No one found.</div></div>') + "</div>", "Ticket look-up (your role cannot open the full guest list, so check-in status is not shown).");
    } catch (e) { if (missing(e)) off.find = true; out('<div class="sub">Could not look that up: ' + esc(e.message || "error") + "</div>"); }
  }

  /* ================================================================== (4) zone / day rule: an informational hint only */
  var zf = { at: 0, on: false }, zr = { at: 0, rows: [] }, zTok = 0;
  async function zoneOn() {
    if (now() - zf.at < 300000) return zf.on;
    zf.at = now(); zf.on = false;
    try { zf.on = (await rpc("tix", "feature_enabled", { p_app: C.APP, p_flag: ZONE_FLAG }, 5000)) === true; } catch (e) { zf.on = false; }
    return zf.on;
  }
  async function zoneRules() {
    if (now() - zr.at < 300000 && zr.rows.length) return zr.rows;
    var r = await rpc("tix", "ev_zone_rules_read", { p_app: C.APP, p_event_id: null }, 6000);
    zr = { at: now(), rows: Array.isArray(r) ? r : [] }; return zr.rows;
  }
  // Called from showResult AFTER the result is on screen. Never changes the result, never delays it, every failure is silent.
  function zoneHint(kind, r) {
    var tok = ++zTok;
    try {
      if (off.zone || !netOk() || !r || r.offline || r.demo) return;
      if (kind === "error" || kind === "offline" || kind === "revoked") return;
      var type = r.type || (r.ticket && r.ticket.type), zone = r.zone || C.gateZone();
      if (!type || !zone) return;
      (async function () {
        if (!(await zoneOn())) return;
        var rows = await zoneRules(), ids = {};
        rows.forEach(function (x) { if (String(x.ticket_type || "").toLowerCase() === String(type).toLowerCase()) ids[x.ticket_type_id] = 1; });
        var k = Object.keys(ids);
        if (k.length !== 1) return;                        // no rules for this type (today's behaviour applies), or the name is ambiguous
        var at = r.server_time || new Date().toISOString();
        var z = await rpc("tix", "ev_zone_check", { p_app: C.APP, p_ticket_type_id: k[0], p_zone: String(zone), p_at: at }, 5000);
        if (!z || typeof z.allowed !== "boolean") return;
        var el = document.getElementById("scanRes");
        if (tok !== zTok || !el || el.hidden || el.querySelector(".hub-zone")) return;   // a newer scan replaced this one
        var d = document.createElement("div"); d.className = "hub-zone";
        d.style.cssText = "margin-top:10px;font-size:13px;opacity:.95;border-top:1px solid rgba(255,255,255,.4);padding-top:8px";
        d.textContent = "Zone rules (information only, the result above is unchanged): " + (z.allowed ? "this ticket would be allowed" : "this ticket would NOT be allowed") + " in " + zone + (z.day ? " on " + z.day : "") + (z.max_entries ? ", up to " + z.max_entries + " entries a day" : "") + ".";
        el.appendChild(d);
      })().catch(function (e) { if (missing(e)) off.zone = true; });
    } catch (e) {}
  }

  /* ================================================================== (5) Phone alerts (push), 1.1.1. Native app only, only after a tap.
     Registers this phone's Firebase token with app.register_push (topic 'safety'). Never runs on its own, never touches scanning.
     If the push plugin or the Firebase file is missing the button says so and nothing else happens. */
  var pushWired = false;
  function nativeApp() { try { return !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform()); } catch (e) { return false; } }
  function pushToast(m) { try { var t = document.getElementById("toast"); if (t) { t.textContent = m; t.hidden = false; setTimeout(function () { t.hidden = true; }, 4000); } else alert(m); } catch (e) {} }
  async function registerToken(token) {
    var args = { p_app: C.APP, p_token: token, p_platform: platform(), p_marketing: false, p_topics: ["safety"] };
    try { await rpc("app", "register_push", args, 12000); jset("st.push", { at: now() }); pushToast("Alerts are on for this phone."); }
    catch (e) {
      if (missing(e)) { try { await rpc("app", "register_push", { p_app: C.APP, p_token: token, p_platform: platform() }, 12000); jset("st.push", { at: now() }); pushToast("Alerts are on for this phone."); return; } catch (e2) { e = e2; } }
      pushToast("Couldn't save this phone for alerts. Try again when you have signal.");
    }
  }
  async function enablePush() {
    if (!nativeApp()) { pushToast("Phone alerts work in the Audrain Staff app from Google Play."); return; }
    if (!netOk()) { pushToast("Connect to the internet first, then try again."); return; }
    var PN = window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.PushNotifications;
    if (!PN) { pushToast("Alerts aren't available in this version of the app."); return; }
    try {
      var p = await PN.checkPermissions();
      if (p.receive === "prompt" || p.receive === "prompt-with-rationale") p = await PN.requestPermissions();
      if (p.receive !== "granted") { pushToast("Alerts are off. Turn them on in the phone's settings."); return; }
      if (!pushWired) {
        pushWired = true;
        PN.addListener("registration", function (t) { registerToken(t.value); });
        PN.addListener("registrationError", function (e) { try { console.warn("[push]", e && e.error); } catch (x) {} pushToast("Alerts couldn't be set up. Try again later."); });
      }
      await PN.register();
    } catch (e) { try { console.warn("[push]", e && e.message); } catch (x) {} pushToast("Alerts couldn't be set up. Try again later."); }
  }


  /* ================================================================== (6) Location sharing, 1.1.2. For trolley drivers and other staff an admin has enabled in the hub.
     Three gates, all server-side: the feature switch, an admin enabling THIS person, and the person's own on-shift toggle below. Nothing is read from the phone until the person
     has read the notice and tapped Start. Foreground only: it works while the app is open and the screen is on (the screen is kept awake while sharing); switching away or locking the phone pauses it.
     A failure here (no permission, no plugin, no signal, an old back end) shows a short message and changes nothing else: scanning, the offline queue and pass checks are never touched. */
  var LOC = { on: false, watchId: null, timer: null, wake: null, lastSent: 0, lastLat: null, lastLng: null, pos: null, sending: false, status: null, bar: null, pendingOff: false };
  var LOC_EVERY_MS = 10000, LOC_MOVE_M = 25;
  function geoPlugin() { try { return window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.Geolocation || null; } catch (e) { return null; } }
  function distM(a, b, c, d) { var R = 6371000, p = Math.PI / 180, x = Math.sin((c - a) * p / 2), y = Math.sin((d - b) * p / 2), h = x * x + Math.cos(a * p) * Math.cos(c * p) * y * y; return 2 * R * Math.asin(Math.sqrt(Math.min(1, h))); }
  function locSheet(html) { var b = document.getElementById("hubLoc"); if (b) b.innerHTML = html; }
  function locBar(show) {
    try {
      if (!show) { if (LOC.bar && LOC.bar.parentNode) LOC.bar.parentNode.removeChild(LOC.bar); LOC.bar = null; return; }
      if (LOC.bar) return;
      var d = document.createElement("div"); d.id = "hubLocBar"; d.setAttribute("role", "status");
      d.style.cssText = "position:fixed;left:0;right:0;top:0;z-index:2147483000;background:#b3261e;color:#fff;font:600 14px/1.3 system-ui,sans-serif;padding:8px 12px;display:flex;gap:10px;align-items:center;justify-content:space-between;padding-top:calc(8px + env(safe-area-inset-top,0px))";
      d.innerHTML = '<span id="hubLocBarTxt">Sharing your location with Audrain staff</span><button type="button" data-hub="locstop" style="background:#fff;color:#b3261e;border:0;border-radius:6px;padding:6px 10px;font-weight:700">Stop</button>';
      document.body.appendChild(d); LOC.bar = d;
    } catch (e) {}
  }
  function locBarText(t) { try { var e = document.getElementById("hubLocBarTxt"); if (e) e.textContent = t; } catch (x) {} }
  async function wakeOn() { try { if (navigator.wakeLock && !LOC.wake) { LOC.wake = await navigator.wakeLock.request("screen"); LOC.wake.addEventListener("release", function () { LOC.wake = null; }); } } catch (e) { LOC.wake = null; } }
  function wakeOff() { try { if (LOC.wake) LOC.wake.release(); } catch (e) {} LOC.wake = null; }
  function locNotice(status) {
    var days = (status && status.retention_days) || 7;
    return '<div class="notice" role="note"><b>Before you start sharing</b><ul style="margin:6px 0 0 18px">' +
      "<li><b>What is collected:</b> this phone's location (position, accuracy, direction and speed) about every 10 seconds.</li>" +
      "<li><b>When:</b> only while you are on shift, the app is open and you have tapped Start. Switching away or locking the phone pauses it. Tap Stop at any time.</li>" +
      "<li><b>Who sees it:</b> Audrain admins and team leads see your name and position. If you drive a trolley, the public sees only the trolley's position on the map (rounded, no name).</li>" +
      "<li><b>How long it is kept:</b> " + esc(days) + " days, then deleted automatically.</li>" +
      "<li><b>Your phone will ask for permission</b> after you tap Start. If you say no, nothing is shared.</li></ul>" +
      '<div class="sub" style="margin-top:6px">Draft notice, pending review.</div></div>';
  }
  function locPaint() {
    var st = LOC.status;
    if (!st) { locSheet('<div class="sub">Loading...</div>'); return; }
    if (st.error) { locSheet('<div class="notice">' + esc(st.error) + "</div>"); return; }
    if (!st.feature_on) { locSheet('<div class="notice">Location sharing is not switched on yet.</div>'); return; }
    if (!st.granted) { locSheet('<div class="notice">An admin has not turned on location sharing for you. If you drive a trolley or need to be dispatched by location, ask your lead.</div>'); return; }
    var veh = st.vehicle ? '<div class="sub">You are set up as the driver of <b>' + esc(st.vehicle.name) + "</b>" + (st.vehicle.route ? " (" + esc(st.vehicle.route) + ")" : "") + ". Your position moves that trolley on the public map.</div>" : '<div class="sub">You are set up for dispatch only: staff leads can see you are nearby, but no trolley is tied to you.</div>';
    locSheet(veh + locNotice(st) +
      (LOC.on
        ? '<div class="notice" role="status">You are sharing your location now' + (LOC.lastSent ? " (last sent " + esc(when(LOC.lastSent)) + ")" : "") + ".</div>" +
          '<button class="btn danger" type="button" data-hub="locstop">Stop sharing and go off shift</button>'
        : (st.on_shift ? '<div class="notice warn">The server still has you on shift, but this phone is not sending. Tap Start to resume, or Stop to go off shift.</div>' : "") +
          '<button class="btn" type="button" data-hub="locstart">I understand. Start sharing my location</button>' +
          (st.on_shift ? '<button class="btn ghost" type="button" data-hub="locstop">Go off shift</button>' : "")));
  }
  async function locLoad() {
    try {
      var r = await rpc("staff", "my_location_status", { p_app: C.APP }, 12000);
      LOC.status = r || { error: "Location sharing isn't available right now." };
      if (r && r.on_shift && !LOC.on && jget("st.loc.opted", false)) { locBar(true); locBarText("Still on shift: open Location sharing to resume or stop"); }
    } catch (e) { LOC.status = { error: missing(e) ? "Location sharing isn't available in this version yet." : "Couldn't load location sharing. Check your connection and try again." }; }
    locPaint();
  }
  function openLocation() {
    if (!netOk()) { pushToast("Connect to the internet first, then try again."); return; }
    C.openSheet("Location sharing", '<div id="hubLoc"><div class="sub">Loading...</div></div>');
    locLoad();
  }
  async function locPermission() {
    var G = geoPlugin();
    try {
      if (G && G.checkPermissions) {
        var p = await G.checkPermissions();
        if (p.location === "prompt" || p.location === "prompt-with-rationale") p = await G.requestPermissions({ permissions: ["location"] });
        return p.location === "granted" || p.coarseLocation === "granted";
      }
    } catch (e) { try { console.warn("[loc] permission", e && e.message); } catch (x) {} }
    return !!navigator.geolocation;   // browser or no plugin: the browser asks on the first read
  }
  function locFix(p) {
    var c = p && p.coords; if (!c || typeof c.latitude !== "number") return;
    LOC.pos = { lat: c.latitude, lng: c.longitude, acc: c.accuracy, head: c.heading, speed: c.speed };
    var moved = LOC.lastLat == null ? 1e9 : distM(LOC.lastLat, LOC.lastLng, c.latitude, c.longitude);
    if (now() - LOC.lastSent >= LOC_EVERY_MS || moved >= LOC_MOVE_M) locSend();
  }
  async function locSend() {
    if (!LOC.on || LOC.sending || !LOC.pos) return;
    if (!netOk()) { locBarText("Sharing paused: no signal"); return; }
    LOC.sending = true; var q = LOC.pos;
    try {
      await rpc("staff", "report_my_location", { p_app: C.APP, p_lat: q.lat, p_lng: q.lng, p_accuracy: q.acc == null ? null : q.acc, p_heading: (typeof q.head === "number" && q.head >= 0) ? q.head : null, p_speed: (typeof q.speed === "number" && q.speed >= 0) ? q.speed : null }, 12000);
      LOC.lastSent = now(); LOC.lastLat = q.lat; LOC.lastLng = q.lng; locBarText("Sharing your location with Audrain staff");
    } catch (e) {
      var m = String(e && e.message || "");
      if (/not on shift|not enabled|not switched on|Staff only|JWT|auth|401|403/i.test(m)) { locStopLocal(); pushToast(/not switched on/i.test(m) ? "Location sharing was switched off by an admin." : /not enabled/i.test(m) ? "An admin turned off location sharing for you." : "Location sharing stopped. Sign in again to resume."); }
      else locBarText("Sharing paused: waiting for signal");
    }
    LOC.sending = false;
  }
  function locStopLocal() {
    LOC.on = false;
    try { var G = geoPlugin(); if (LOC.watchId != null) { if (G && G.clearWatch && typeof LOC.watchId === "string") G.clearWatch({ id: LOC.watchId }); else if (navigator.geolocation) navigator.geolocation.clearWatch(LOC.watchId); } } catch (e) {}
    LOC.watchId = null; if (LOC.timer) { clearInterval(LOC.timer); LOC.timer = null; }
    wakeOff(); locBar(false); jset("st.loc.on", false);
  }
  async function locStart() {
    try {
      if (!LOC.status || !LOC.status.granted || !LOC.status.feature_on) { pushToast("Location sharing isn't enabled for you."); return; }
      if (!(await locPermission())) { pushToast("Location is off for this app. Turn it on in the phone's settings to share."); return; }
      await rpc("staff", "set_location_shift", { p_app: C.APP, p_on: true }, 12000);
      jset("st.loc.opted", true); jset("st.loc.on", true);
      LOC.on = true; LOC.lastSent = 0; LOC.lastLat = null; LOC.lastLng = null; LOC.pos = null;
      var G = geoPlugin(), cb = function (pos, err) { if (err) { locBarText("Waiting for a location fix"); return; } locFix(pos); };
      if (G && G.watchPosition) LOC.watchId = await G.watchPosition({ enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 }, cb);
      else if (navigator.geolocation) LOC.watchId = navigator.geolocation.watchPosition(function (p) { locFix(p); }, function () { locBarText("Waiting for a location fix"); }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
      else { LOC.on = false; pushToast("This phone can't share a location."); return; }
      LOC.timer = setInterval(function () { if (LOC.on && LOC.pos && now() - LOC.lastSent >= LOC_EVERY_MS) locSend(); }, LOC_EVERY_MS);
      locBar(true); locBarText("Sharing your location with Audrain staff"); wakeOn();
      if (LOC.status) LOC.status.on_shift = true;
      locPaint(); pushToast("You are on shift and sharing your location.");
    } catch (e) {
      locStopLocal();
      var m = String(e && e.message || "");
      pushToast(/not enabled/i.test(m) ? "An admin has not turned on location sharing for you." : /not switched on/i.test(m) ? "Location sharing is not switched on yet." : "Couldn't start sharing. Try again when you have signal.");
      locPaint();
    }
  }
  async function locStop() {
    locStopLocal();
    try { await rpc("staff", "set_location_shift", { p_app: C.APP, p_on: false }, 12000); LOC.pendingOff = false; jset("st.loc.pendingOff", false); if (LOC.status) LOC.status.on_shift = false; pushToast("You are off shift. Location sharing stopped."); }
    catch (e) { LOC.pendingOff = true; jset("st.loc.pendingOff", true); pushToast("Stopped on this phone. We'll tell the server when you have signal."); }
    locPaint();
  }
  function locRetryOff() {
    try { if (!LOC.pendingOff && !jget("st.loc.pendingOff", false)) return; if (LOC.on || !netOk()) return;
      rpc("staff", "set_location_shift", { p_app: C.APP, p_on: false }, 12000).then(function () { LOC.pendingOff = false; jset("st.loc.pendingOff", false); }).catch(function () {}); } catch (e) {}
  }
  function locWire() {
    try {
      document.addEventListener("visibilitychange", function () { try { if (document.visibilityState === "visible" && LOC.on) wakeOn(); } catch (e) {} });
      addEventListener("online", function () { setTimeout(locRetryOff, 2500); });
      document.addEventListener("click", function (ev) { try { var s = ev.target.closest && ev.target.closest("[data-signout]"); if (s && LOC.on) { locStopLocal(); rpc("staff", "set_location_shift", { p_app: C.APP, p_on: false }, 8000).catch(function () { jset("st.loc.pendingOff", true); }); } } catch (e) {} }, true);
      // after a restart, a person who is still on shift is reminded (never resumed silently: resuming needs a tap)
      setTimeout(function () { try { if (C.isLive() && jget("st.loc.opted", false) && netOk()) { locRetryOff(); if (!jget("st.loc.pendingOff", false)) locLoad(); } } catch (e) {} }, 7000);
    } catch (e) {}
  }

  /* ================================================================== wiring */
  function init(ctx) {
    if (C) return; C = ctx;
    var st = document.createElement("style");
    st.textContent = ".hub-body{display:flex;flex-direction:column;gap:6px;line-height:1.5}.hub-body h2{margin:14px 0 4px;font-size:1.1rem}.hub-body h3{margin:10px 0 2px;font-size:1rem}.hub-body p{margin:6px 0}" +
      ".hub-body ul,.hub-body ol{margin:6px 0 6px 22px}.hub-body li{margin:3px 0}.hub-body code{font-family:var(--mono);background:rgba(127,127,127,.2);padding:1px 5px;border-radius:4px}" +
      ".hub-body blockquote{margin:8px 0;padding:8px 12px;border-left:4px solid var(--gold);background:rgba(127,127,127,.12)}.hub-body a{color:var(--gold)}" +
      ".hub-link{background:none;border:0;padding:0;text-align:left;width:100%;cursor:pointer}";
    document.head.appendChild(st);
    document.addEventListener("click", function (ev) {
      try {
        var a = ev.target.closest && ev.target.closest("a[data-hubhelp]");
        if (a) { ev.preventDefault(); showArticle(a.getAttribute("data-hubhelp")); return; }
        var t = ev.target.closest && ev.target.closest("button[data-hub]"); if (!t) return;
        var k = t.getAttribute("data-hub");
        if (k === "help") { if (document.getElementById("hubHelpHome") || document.getElementById("hubHelpForm")) showHome(); else openHelp(); }
        else if (k === "helpctx") openHelp(CTX_HELP[C.getTab()] || null);
        else if (k === "art") showArticle(t.getAttribute("data-slug"));
        else if (k === "willcall") openWillCall();
        else if (k === "pushon") enablePush();
        else if (k === "locshare") openLocation();
        else if (k === "locstart") locStart();
        else if (k === "locstop") locStop();
        else if (k === "wcstate") { WC.st = t.getAttribute("data-st"); var q = document.getElementById("hubWcQ"); if (q) WC.q = q.value.trim(); runWC(); }
      } catch (e) {}
    });
    var hb = document.getElementById("helpBtn"); if (hb && !C.DEMO) hb.hidden = false;
    if (!C.DEMO) locWire();
    // heartbeat: on open, every 5 minutes while online, and again whenever the connection returns
    setInterval(function () { beat(false); }, 5 * 60 * 1000);
    addEventListener("online", function () { setTimeout(function () { beat(true); }, 3000); });
    setTimeout(function () { beat(true); helpRefresh(false); }, 4000);   // after the app has settled; both ignore failure
  }
  window.StaffHub = { init: init, beat: function () { beat(true); }, zoneHint: zoneHint, renderMarkup: renderMarkup, localSearch: localSearch, version: VERSION, build: BUILD };
})();
