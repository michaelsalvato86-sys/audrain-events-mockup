/* Concours admin portal (2026-10-16). Back-office for the in-house ticketing build: sales, catalogue, comps,
   orders and refunds, promo codes, parking and trolleys, finance exports and the audit log.
   Access: staff.has_role('concours','admin'). The database enforces it on every call; this page only hides
   screens. Every write is a security-definer RPC (see audrain-apps/docs/2027-BUILD-CONTRACT.md) or the
   `refund` edge function. Money and destructive actions always ask for a reason and a confirm. */
(function () {
  "use strict";
  var APP = "concours";
  var TZ = "America/New_York";
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var main = $("#main");

  var store = {
    get: function (k, f) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : f; } catch (e) { return f; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private window */ } }
  };
  var state = { view: store.get("adm.view", "dashboard"), order: null, pass: null, preview: null, previewRaw: null, timers: [] };
  var cat = null;          // {events, types} - refreshed after every catalogue write
  var VIEWS = {};

  // ===================================================================================== formatting
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function money(c) { return (c == null || isNaN(c)) ? "-" : (Number(c) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" }); }
  function toCents(s) { if (s === "" || s == null) return NaN; var n = Number(String(s).replace(/[$,\s]/g, "")); return isFinite(n) ? Math.round(n * 100) : NaN; }
  function dollars(c) { return c == null ? "" : (Number(c) / 100).toFixed(2); }
  function n0(v) { return Number(v || 0).toLocaleString("en-US"); }
  function pct(v) { return v == null || isNaN(v) ? "-" : (Number(v) * 100).toFixed(1) + "%"; }
  function ratio(a, b) { return b ? a / b : null; }
  function fmtDT(iso) { return iso ? new Date(iso).toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "-"; }
  function fmtD(iso) { return iso ? new Date(iso).toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric", year: "numeric" }) : "-"; }
  // datetime-local inputs work in the browser's own time zone (the team is in Newport, so Eastern).
  function toLocalInput(iso) { if (!iso) return ""; var d = new Date(iso); if (isNaN(d)) return ""; d = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); }
  function fromLocalInput(v) { return v ? new Date(v).toISOString() : null; }
  function dayStart(v) { return v ? new Date(v + "T00:00").toISOString() : null; }
  function dayAfter(v) { if (!v) return null; var d = new Date(v + "T00:00"); d.setDate(d.getDate() + 1); return d.toISOString(); }
  function todayStr() { var d = new Date(); d = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return d.toISOString().slice(0, 10); }
  function pill(text, kind) { return '<span class="pill ' + (kind || "") + '">' + esc(text) + "</span>"; }
  function statusPill(s) {
    var k = { paid: "ok", comp: "ok", claimed: "ok", issued: "", valid: "ok", open: "ok", active: "ok", filling: "warn", pending: "warn",
      partially_refunded: "warn", full: "bad", closed: "bad", refunded: "bad", void: "bad", cancelled: "bad", failed: "bad",
      stock: "", submitted: "warn", accepted: "ok", waitlist: "warn", declined: "bad" }[s];
    return pill(String(s || "-").replace(/_/g, " "), k);
  }
  function meter(used, total) {
    if (!total) return '<span class="muted">No limit</span>';
    var p = Math.min(100, Math.round(100 * used / total));
    return '<div class="barrow"><div class="meter' + (used > total ? " over" : "") + '" role="img" aria-label="' + n0(used) + " of " + n0(total) + ' used"><i style="width:' + p + '%"></i></div><span class="mono">' + n0(used) + " / " + n0(total) + "</span></div>";
  }
  function emptyRow(cols, text) { return '<tr><td colspan="' + cols + '" class="empty">' + esc(text) + "</td></tr>"; }
  function errBlock(e) { return '<div class="notice warn" role="alert">' + esc(e && e.message || e) + "</div>"; }

  function toast(msg) {
    var t = $("#toast"); t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.hidden = true; }, 5000);
  }

  // ===================================================================================== back end
  // Roles (backend/16-roles-viewer.sql): admin = everything; viewer = read-only with masked personal data; support = viewer + real
  // order lookups + refund REQUESTS. The database enforces this; the checks below only keep the screen honest (no dead buttons).
  var ROLE = "admin";
  var RO_NAV = ["dashboard", "live", "events", "overview", "orders", "reports", "promos", "audiences", "tracking", "conversions", "eventpixels", "sellers", "orderdesk", "willcall", "drawer", "customers", "attendance", "scanners"];
  var RO_RPC = { has_role: 1, my_role: 1, admin_dashboard: 1, admin_funnel: 1, admin_net_history: 1, admin_sales_summary: 1, admin_saved_reports: 1, admin_sync_status: 1,
    admin_tracking_links: 1, admin_conversion_summary: 1, admin_event_tracking_list: 1, admin_sellers_report: 1, admin_seller_detail: 1, admin_box_office_report: 1, admin_audiences: 1, admin_audience_members: 1, admin_export: 1,
    admin_orders: 1, admin_order_detail: 1, admin_find_pass: 1, admin_pass_detail: 1, gate_counts: 1,
    admin_attendance_board: 1, admin_scanner_devices: 1, admin_scanner_profile_report: 1, admin_orders_search: 1, admin_order_full: 1, admin_order_tools_settings: 1, admin_willcall_list: 1, admin_drawers: 1, admin_drawer_summary: 1, admin_drawer_day_report: 1,
    admin_customers_search: 1, admin_customer_detail: 1, admin_customer_duplicates: 1, admin_customer_merges: 1 };
  function isRO() { return ROLE !== "admin"; }
  function viewOnly() { return new Error("View only: your role cannot do this."); }
  // Capability holders (backend/100): a support or viewer login that holds sponsors.manage / comps.approve (for example a comp approver who is not a full admin)
  // may call ONLY these sponsor functions. The database checks the capability again; this list just keeps the screen honest.
  var CAPS = [];
  var CAP_RPC = { admin_sponsor_deal_save: ["sponsors.manage"], admin_sponsor_links_make: ["sponsors.manage"], admin_sponsor_links_regenerate: ["sponsors.manage"],
    admin_sponsor_link_void: ["sponsors.manage"], admin_sponsor_deal_decide: ["comps.approve", "sponsors.manage"] };
  function capOk(fn) { var need = CAP_RPC[fn]; return !!need && need.some(function (c) { return CAPS.indexOf(c) >= 0; }); }
  // CRM read calls (read-only, safe to repeat): shared when identical and already in flight, at most 3 at a time, and retried with a short back-off when the server answers with a
  // transient error (statement timeout 57014, PostgREST 503/PGRST002, network blip), so a busy moment never shows "No connection". Writes are never retried or shared.
  var CRM_READ = /^admin_crm_(overview|customer_search|customer_360|tiers|tier_members|tier_preview|tags|tag_members|groups|group_members|segment_presets|segments|segment_preview|segment_members|settings|snapshot_status)$/;
  var crmInflight = {}, crmActive = 0, crmQueue = [];
  function crmTransient(e) {
    var raw = (e && e.raw) || {};
    return /57014|PGRST00[12]|statement timeout|canceling statement|schema cache|Failed to fetch|NetworkError|Load failed|No connection\. Try again|temporarily|too many connections/i.test(
      String((e && e.message) || "") + " " + String(raw.message || "") + " " + String(raw.code || ""));
  }
  function crmTry(schema, fn, args, n) {
    return SB.rpc(schema, fn, args).catch(function (e) {
      if (n >= 3 || !crmTransient(e)) throw e;
      return new Promise(function (r) { setTimeout(r, [800, 1800, 3500][n] + Math.floor(Math.random() * 400)); }).then(function () { return crmTry(schema, fn, args, n + 1); });
    });
  }
  function crmPump() {
    while (crmActive < 3 && crmQueue.length) {
      var job = crmQueue.shift(); crmActive++;
      job().then(function () { crmActive--; crmPump(); }, function () { crmActive--; crmPump(); });
    }
  }
  function crmRead(schema, fn, args) {
    var key = schema + "." + fn + ":" + JSON.stringify(args), clone = function (x) { return x == null ? x : JSON.parse(JSON.stringify(x)); };
    if (crmInflight[key]) return crmInflight[key].then(clone);
    var p = new Promise(function (res, rej) { crmQueue.push(function () { return crmTry(schema, fn, args, 0).then(res, rej); }); crmPump(); });
    crmInflight[key] = p; var done = function () { delete crmInflight[key]; }; p.then(done, done);
    return p;
  }
  function rpc(schema, fn, args) {
    if (isRO() && !RO_RPC[fn] && !capOk(fn) && !(ROLE === "support" && (fn === "support_request_refund" || fn === "admin_refund_requests"))) return Promise.reject(viewOnly());
    if (CRM_READ.test(fn)) return crmRead(schema, fn, args || {});
    return SB.rpc(schema, fn, args || {});
  }
  function sel(schema, table, build) { return SB.select(schema, table, build); }
  // Edge function call (refund). 503 not_configured is a normal state before Stripe opens.
  function callFunction(name, body) {
    if (isRO()) return Promise.reject(viewOnly());
    return SB.ready.then(function () {
      if (!SB.ok) throw new Error("No connection to the server right now");
      return SB.client.functions.invoke(name, { body: body });
    }).then(function (r) {
      if (!r.error) return r.data;
      var ctx = r.error.context;
      var read = ctx && typeof ctx.json === "function" ? ctx.json().catch(function () { return null; }) : Promise.resolve(null);
      return read.then(function (j) {
        if (j && j.error === "not_configured") throw new Error("Refunds are not connected to Stripe yet. Nothing was refunded.");
        throw new Error((j && (j.message || j.error)) || r.error.message || "The request failed");
      });
    });
  }
  function loadCatalog(force) {
    if (cat && !force) return Promise.resolve(cat);
    return sel("tix", "events", function (q) { return q.eq("app", APP).order("starts_at", { ascending: true, nullsFirst: false }); }).then(function (events) {
      events = events || [];
      var ids = events.map(function (e) { return e.id; });
      return (ids.length ? sel("tix", "ticket_types", function (q) { return q.in("event_id", ids).order("sort"); }) : Promise.resolve([]))
        .then(function (types) { cat = { events: events, types: types || [] }; return cat; });
    });
  }
  function typeById(id) { return cat && cat.types.find(function (t) { return t.id === id; }); }
  function eventById(id) { return cat && cat.events.find(function (e) { return e.id === id; }); }
  function typeLabel(id) { var t = typeById(id); if (!t) return "-"; var e = eventById(t.event_id); return (e ? e.title + " - " : "") + t.name; }
  function typeOptions(selected, blankLabel) {
    var out = blankLabel ? '<option value="">' + esc(blankLabel) + "</option>" : "";
    (cat ? cat.events : []).forEach(function (e) {
      var ts = cat.types.filter(function (t) { return t.event_id === e.id; });
      if (!ts.length) return;
      out += '<optgroup label="' + esc(e.title) + '">' + ts.map(function (t) {
        return '<option value="' + esc(t.id) + '"' + (t.id === selected ? " selected" : "") + ">" + esc(t.name) + (t.price_cents != null ? " (" + money(t.price_cents) + ")" : "") + "</option>";
      }).join("") + "</optgroup>";
    });
    return out;
  }

  // ===================================================================================== dialog
  var dlg = $("#dlg"), dlgSpec = null, dlgResolve = null;
  function openDialog(spec) {
    return new Promise(function (res) {
      if (dlg.open) closeDialog(null);
      dlgSpec = spec; dlgResolve = res;
      dlg.classList.toggle("wide", !!spec.wide);
      $("#dlgTitle").textContent = spec.title;
      $("#dlgBody").innerHTML = spec.body || "";
      $("#dlgErr").textContent = "";
      // Primary first in the DOM so Enter submits it; CSS row-reverse puts it on the right.
      var btns = spec.buttons || [{ label: "Close", value: "cancel", cls: "ghost" }];
      $("#dlgBtns").innerHTML = btns.map(function (b) {
        return '<button type="submit" class="btn ' + (b.cls || "primary") + '" value="' + esc(b.value) + '">' + esc(b.label) + "</button>";
      }).join("");
      dlg.showModal();
      if (spec.onOpen) spec.onOpen($("#dlgBody"));
      var first = $("#dlgBody").querySelector("input:not([type=hidden]):not([disabled]),select,textarea");
      (spec.focusButton || !first ? $("#dlgBtns button") : first).focus();
    });
  }
  function closeDialog(val) { if (dlg.open) dlg.close(); var r = dlgResolve; dlgResolve = null; dlgSpec = null; if (r) r(val); }
  $("#dlgForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var v = e.submitter ? e.submitter.value : (dlgSpec && dlgSpec.buttons ? dlgSpec.buttons[0].value : "ok");
    if (v === "cancel") return closeDialog(null);
    var body = $("#dlgBody");
    if (dlgSpec && dlgSpec.validate) {
      var err = dlgSpec.validate(body, v);
      if (err) { $("#dlgErr").textContent = err; return; }
    }
    closeDialog(dlgSpec && dlgSpec.collect ? dlgSpec.collect(body, v) : v);
  });
  dlg.addEventListener("cancel", function (e) { e.preventDefault(); closeDialog(null); });

  /* Confirm for money / destructive actions. Resolves the typed reason (string), or null when cancelled.
     opts.reason === false makes it a plain yes/no and resolves true. */
  function confirmAction(opts) {
    var needReason = opts.reason !== false;
    return openDialog({
      title: opts.title,
      body: (opts.danger ? '<div class="notice warn">' : '<div class="notice">') + opts.message + "</div>" +
        (needReason ? '<div class="field"><label for="cfReason">' + esc(opts.reasonLabel || "Reason (required, saved in the audit log)") + '</label><textarea id="cfReason" required minlength="3" maxlength="500">' + esc(opts.presetReason || "") + "</textarea></div>" : ""),
      buttons: [{ label: opts.confirmLabel || "Confirm", value: "ok", cls: opts.danger ? "danger" : "primary" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      focusButton: !needReason,
      validate: function (b) { if (needReason && $("#cfReason", b).value.trim().length < 3) return "Enter a reason (at least 3 characters)."; },
      collect: function (b) { return needReason ? $("#cfReason", b).value.trim() : true; }
    });
  }

  // Form field builder for editor dialogs.
  function fld(id, label, type, value, o) {
    o = o || {};
    var cls = "field" + (o.wide ? " wide" : ""), hint = o.hint ? ' <span class="hint">' + esc(o.hint) + "</span>" : "";
    var attrs = (o.required ? " required" : "") + (o.disabled ? " disabled" : "") + (o.attrs || "") + (o.hint ? ' aria-describedby="' + id + '_h"' : "");
    if (o.hint) hint = ' <span class="hint" id="' + id + '_h">' + esc(o.hint) + "</span>";
    if (type === "check") return '<div class="' + cls + '"><label class="check"><input type="checkbox" id="' + id + '"' + (value ? " checked" : "") + attrs + "> " + esc(label) + "</label>" + hint + "</div>";
    var ctl;
    if (type === "select") ctl = '<select id="' + id + '"' + attrs + ">" + (o.html || (o.options || []).map(function (op) {
      return '<option value="' + esc(op[0]) + '"' + (String(op[0]) === String(value == null ? "" : value) ? " selected" : "") + ">" + esc(op[1]) + "</option>"; }).join("")) + "</select>";
    else if (type === "textarea") ctl = '<textarea id="' + id + '"' + attrs + ">" + esc(value) + "</textarea>";
    else ctl = '<input type="' + type + '" id="' + id + '" value="' + esc(value == null ? "" : value) + '"' + attrs + ">";
    return '<div class="' + cls + '"><label for="' + id + '">' + esc(label) + "</label>" + ctl + hint + "</div>";
  }
  function v(root, id) { var el = $("#" + id, root); return el ? (el.type === "checkbox" ? el.checked : el.value.trim()) : null; }
  function intOrNull(s) { return s === "" || s == null ? null : Number(s); }
  function isInt(s, min, max) { if (s === "" || s == null) return true; var n = Number(s); return Number.isInteger(n) && n >= min && (max == null || n <= max); }
  var EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]{2,}$/;

  // ===================================================================================== shell + auth
  function show(id) { ["gate", "denied", "boot", "shell"].forEach(function (x) { $("#" + x).hidden = x !== id; }); }
  function go(name) {
    if (!VIEWS[name]) name = "dashboard";
    if (isRO() && RO_NAV.indexOf(name) < 0) name = "dashboard";
    state.timers.forEach(clearInterval); state.timers = [];
    state.view = name; store.set("adm.view", name);
    $$(".side button").forEach(function (b) { if (b.dataset.view === name) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
    main.innerHTML = '<div class="view"><p class="muted" role="status">Loading...</p></div>';
    main.focus({ preventScroll: true });
    Promise.resolve().then(VIEWS[name]).catch(function (e) { console.warn(e); main.innerHTML = '<div class="view">' + errBlock(e) + "</div>"; });
  }
  $$(".side button").forEach(function (b) { b.addEventListener("click", function () { go(b.dataset.view); }); });

  // Role-aware screen: hide nav items and write controls a viewer / support login cannot use, show a role badge.
  var WRITE_RE = /^\s*(save|new|add|create|edit|delete|remove|issue|send|publish|unpublish|refund|revoke|void|comp\b|move|record|upload|invite|import|sell|rotate|mint|load|approve|decline|apply to|change|reset|schedule|sync|request sync|download|export|will-call|financial|copy|duplicate|clone|pause|archive|activate|deactivate|charge|resend|set |update|generate|mark|unlock|cancel (event|order))/i;
  function applyRole() {
    var ro = isRO();
    $$(".side button, .side a").forEach(function (b) { b.hidden = ro && !(b.dataset && RO_NAV.indexOf(b.dataset.view) >= 0); if (b.tagName === "A") b.style.display = ro ? "none" : "block"; });
    var badge = $("#roleBadge");
    if (!badge) { badge = document.createElement("span"); badge.id = "roleBadge"; badge.className = "rolebadge"; $(".topright").insertBefore(badge, $(".topright").firstChild); }
    badge.hidden = !ro; badge.textContent = ROLE === "support" ? "Support" : "View only";
    badge.title = ROLE === "support" ? "Support: look up orders and request refunds. An admin makes the change." : "View only: you can see reports and dashboards. Personal details are masked and nothing can be changed.";
    document.body.classList.toggle("ro", ro);
    if (ro) roSweep();
  }
  function roSweep() {
    $$("#main button, #main a.btn, #main input[type=submit]").forEach(function (b) {
      if (b.dataset.rr) return;
      var txt = (b.textContent || b.value || "").trim();
      if (b.id === "odRefund" && ROLE === "support") { requestRefundButton(b); return; }
      if (WRITE_RE.test(txt)) { b.hidden = true; b.style.display = "none"; }
    });
  }
  function requestRefundButton(b) {
    var nb = b.cloneNode(true); nb.textContent = "Request refund"; nb.className = "btn sm"; nb.disabled = false; nb.dataset.rr = "1"; nb.id = "odRequestRefund";
    b.parentNode.replaceChild(nb, b);
    on(nb, "click", function () {
      return confirmAction({ title: "Request a refund", confirmLabel: "Send request", reasonLabel: "Why does this order need a refund? (an admin will review it)",
        message: "This does not move any money. It asks an admin to refund the order." }).then(function (reason) {
        if (!reason) return;
        return rpc("tix", "support_request_refund", { p_app: APP, p_order_id: state.order, p_reason: reason }).then(function () { toast("Refund request sent to the admins"); });
      });
    });
  }
  if (window.MutationObserver) new MutationObserver(function () { if (isRO()) roSweep(); }).observe(main, { childList: true, subtree: true });

  var lastUid;
  function onUser(user) {
    var uid = user && !user.is_anonymous ? user.id : null;
    if (uid === lastUid) return;
    lastUid = uid;
    if (!uid) { show("gate"); return; }
    show("boot"); $("#bootMsg").textContent = "Checking your access...";
    ROLE = "admin";   // the role check itself must run unrestricted
    SB.rpc("staff", "my_role", { p_app: APP }).catch(function () {   // older database without 16-roles-viewer.sql: admin or nothing
      return SB.rpc("staff", "has_role", { p_app: APP, p_min: "admin" }).then(function (ok) { return ok === true ? "admin" : null; });
    }).then(function (role) {
      if (lastUid !== uid) return;
      if (["admin", "viewer", "support"].indexOf(role) < 0) { $("#deniedWho").textContent = user.email || "This account"; show("denied"); return; }
      ROLE = role; applyRole();
      if (isRO()) SB.rpc("staff", "my_capabilities", { p_app: APP }).then(function (c) { CAPS = Array.isArray(c) ? c : []; }).catch(function () { CAPS = []; });
      $("#whoTxt").textContent = user.email || "";
      show("shell"); go(state.view);
    }).catch(function (e) { $("#bootMsg").textContent = "Could not check your access: " + e.message; });
  }
  var urlNote = "";
  // sb.js turns off detectSessionInUrl, so the magic-link return (#access_token=... or ?code=...) is read here.
  function handleUrlSession() {
    if (!SB.ok) return null;
    var h = new URLSearchParams(location.hash.slice(1)), q = new URLSearchParams(location.search), p = null;
    if (h.get("access_token") && h.get("refresh_token")) p = SB.client.auth.setSession({ access_token: h.get("access_token"), refresh_token: h.get("refresh_token") });
    else if (q.get("code")) p = SB.client.auth.exchangeCodeForSession(q.get("code"));
    else if (h.get("error_description")) urlNote = "That sign-in link did not work: " + h.get("error_description");
    if (h.toString() || q.get("code")) history.replaceState(null, "", location.pathname);
    return p && p.then(function (r) { if (r && r.error) urlNote = "That sign-in link did not work: " + r.error.message; });
  }
  SB.ready.then(handleUrlSession).then(function () {
    if (!SB.ok) { $("#bootMsg").textContent = "Cannot reach the server. Check your connection and reload the page."; return; }
    if (urlNote) $("#siErr").textContent = urlNote;
    SB.onAuth(onUser);
  });

  $("#signinForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var email = $("#siEmail").value.trim(), pw = $("#siPass").value, err = $("#siErr");
    err.textContent = ""; $("#siNote").textContent = "";
    if (!EMAIL_RE.test(email)) { err.textContent = "Enter your work email."; return; }
    if (!pw) { err.textContent = "Enter your password, or use the email link."; return; }
    $("#siSubmit").disabled = true;
    SB.signIn(email, pw).catch(function (x) { err.textContent = x.message; }).then(function () { $("#siSubmit").disabled = false; });
  });
  $("#siMagic").addEventListener("click", function () {
    var email = $("#siEmail").value.trim(), err = $("#siErr");
    err.textContent = ""; $("#siNote").textContent = "";
    if (!EMAIL_RE.test(email)) { err.textContent = "Enter your work email first."; return; }
    SB.ready.then(function () {
      return SB.client.auth.signInWithOtp({ email: email.toLowerCase(), options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } });
    }).then(function (r) {
      if (r.error) throw r.error;
      $("#siNote").textContent = "Check your email for a sign-in link. It opens this page signed in.";
    }).catch(function (x) { err.textContent = x.message || "Could not send the link"; });
  });
  function signOut() { SB.signOut().catch(function () {}).then(function () { cat = null; onUser(null); }); }
  $("#signOut").addEventListener("click", signOut);
  $("#deniedOut").addEventListener("click", signOut);

  // Wraps a button handler: disables the button while the call runs and shows errors as a toast.
  function busy(btn, fn) {
    return function (ev) {
      if (ev) ev.preventDefault();
      if (btn) btn.disabled = true;
      return Promise.resolve().then(fn).catch(function (e) { if (!e.notOn) console.warn(e); toast(e.message || String(e)); })
        .then(function () { if (btn) btn.disabled = false; });
    };
  }
  function on(id, evt, fn) { var el = typeof id === "string" ? $("#" + id) : id; if (el) el.addEventListener(evt, busy(el.tagName === "BUTTON" ? el : null, fn)); }

  // ===================================================================================== 1. Sales and gates (live)
  // Was the landing view until 2026-10-22; the season Dashboard (analytics.admin_dashboard) is section 9 below.
  VIEWS.live = function () {
    var from = store.get("adm.fFrom", ""), to = store.get("adm.fTo", "");
    main.innerHTML = '<div class="view">' +
      '<div class="head"><h1>Sales and gates</h1><button type="button" class="btn ghost" id="dRefresh">Refresh</button></div>' +
      '<section aria-labelledby="hSales"><h2 id="hSales" class="sr">Sales</h2><div id="dTiles" class="grid tiles"><p class="muted">Loading sales...</p></div></section>' +
      '<section class="panel" aria-labelledby="hTypes"><h2 id="hTypes">Sales by event and ticket type</h2><div id="dTypes"></div></section>' +
      '<section class="panel" aria-labelledby="hGates"><h2 id="hGates">Live gate counts</h2><div id="dGates" class="grid tiles"></div><p class="hint">Today, Eastern time. Refreshes every 30 seconds.</p></section>' +
      '<section class="panel" aria-labelledby="hFunnel"><div class="head"><h2 id="hFunnel">Funnel by campaign</h2>' +
      '<form id="fForm" class="btns">' + '<div class="field"><label for="fFrom">From</label><input type="date" id="fFrom" value="' + esc(from) + '"></div>' +
      '<div class="field"><label for="fTo">To</label><input type="date" id="fTo" value="' + esc(to) + '"></div>' +
      '<button class="btn ghost" type="submit" style="align-self:flex-end">Apply</button></form></div>' +
      '<p class="hint">Unique visitors who viewed, added to cart and started checkout; purchases are orders; attended is passes scanned at a gate. Campaign is utm_campaign from the first visit.</p>' +
      '<div id="dFunnel"></div></section></div>';
    function loadSales() {
      return rpc("tix", "admin_sales_summary", { p_app: APP }).then(renderSales).catch(function (e) { $("#dTiles").innerHTML = errBlock(e); });
    }
    function loadGates() {
      return rpc("tix", "gate_counts", { p_app: APP }).then(function (g) {
        g = g || {};
        $("#dGates").innerHTML = tile("Admitted today", n0(g.today_valid)) + tile("Turned away today", n0(g.today_rejected)) + tile("Tickets out", n0(g.tickets_out), "Issued or on a phone");
      }).catch(function (e) { $("#dGates").innerHTML = errBlock(e); });
    }
    function loadFunnel() {
      var f = $("#fFrom").value, t = $("#fTo").value;
      store.set("adm.fFrom", f); store.set("adm.fTo", t);
      return rpc("analytics", "admin_funnel", { p_app: APP, p_from: dayStart(f), p_to: dayAfter(t) }).then(renderFunnel).catch(function (e) { $("#dFunnel").innerHTML = errBlock(e); });
    }
    on("dRefresh", "click", function () { return Promise.all([loadSales(), loadGates(), loadFunnel()]); });
    $("#fForm").addEventListener("submit", function (e) { e.preventDefault(); loadFunnel(); });
    state.timers.push(setInterval(loadGates, 30000));
    return Promise.all([loadSales(), loadGates(), loadFunnel()]);
  };
  function tile(k, v, s) { return '<div class="tile"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + "</div>" + (s ? '<div class="s">' + esc(s) + "</div>" : "") + "</div>"; }
  function renderSales(s) {
    s = s || {}; var rows = s.by_type || [];
    var paid = s.paid_tickets != null ? s.paid_tickets : rows.reduce(function (a, r) { return a + (r.paid_qty || 0); }, 0);
    var comp = s.comp_tickets != null ? s.comp_tickets : rows.reduce(function (a, r) { return a + (r.comp_qty || 0); }, 0);
    $("#dTiles").innerHTML = tile("Revenue", money(s.revenue_cents), "Paid orders, before refunds") + tile("Paid tickets", n0(paid)) + tile("Comp tickets", n0(comp)) +
      tile("Add-on attach rate", pct(s.addon_attach_rate), "Paid orders with an add-on") + tile("Orders today", n0(s.orders_today)) + tile("Holds active", n0(s.holds_active), "Carts holding inventory now");
    $("#dTypes").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Event</th><th scope="col">Ticket type</th><th scope="col">Kind</th><th scope="col" class="num">Paid</th><th scope="col" class="num">Comp</th><th scope="col" class="num">Revenue</th><th scope="col">Capacity used</th></tr></thead><tbody>' +
      (rows.length ? rows.map(function (r) {
        return "<tr><td>" + esc(r.event) + "</td><td>" + esc(r.ticket_type) + "</td><td>" + esc(r.kind || "ticket") + '</td><td class="num">' + n0(r.paid_qty) + '</td><td class="num">' + n0(r.comp_qty) +
          '</td><td class="num">' + money(r.revenue_cents) + "</td><td>" + meter((r.paid_qty || 0) + (r.comp_qty || 0), r.capacity) + "</td></tr>";
      }).join("") : emptyRow(7, "No sales yet.")) + "</tbody></table></div>";
  }
  function renderFunnel(rows) {
    rows = rows || [];
    var keys = ["views", "add_to_cart", "checkout", "purchase", "attended"];
    var tot = { campaign: "All campaigns", revenue_cents: 0 }; keys.forEach(function (k) { tot[k] = 0; });
    rows.forEach(function (r) { keys.forEach(function (k) { tot[k] += Number(r[k] || 0); }); tot.revenue_cents += Number(r.revenue_cents || 0); });
    function line(r, strong) {
      var c = strong ? "th" : "td", sc = strong ? ' scope="row"' : "";
      return "<tr><" + c + sc + ">" + esc(r.campaign) + "</" + c + ">" + keys.map(function (k) { return '<td class="num">' + n0(r[k]) + "</td>"; }).join("") +
        '<td class="num">' + pct(ratio(Number(r.purchase || 0), Number(r.views || 0))) + '</td><td class="num">' + money(r.revenue_cents) + "</td></tr>";
    }
    $("#dFunnel").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Campaign</th><th scope="col" class="num">Views</th><th scope="col" class="num">Add to cart</th><th scope="col" class="num">Checkout</th><th scope="col" class="num">Purchase</th><th scope="col" class="num">Attended</th><th scope="col" class="num">View to purchase</th><th scope="col" class="num">Revenue</th></tr></thead><tbody>' +
      (rows.length ? rows.map(function (r) { return line(r); }).join("") + line(tot, true) : emptyRow(8, "No tracked visits in this date range.")) + "</tbody></table></div>";
  }

  // ===================================================================================== 2. Events and ticket types
  var EVENT_KINDS = [["signature", "Signature event"], ["community", "Community event"], ["session", "Session"], ["pass", "Pass"], ["dinner", "Dinner"]];
  var TYPE_KINDS = [["ticket", "Ticket"], ["addon", "Add-on"], ["parking", "Parking"], ["admission", "Admission"], ["membership", "Membership"], ["merch", "Merchandise"]];
  function editEvent(ev) {
    var orig = ev || { kind: "signature", sold_in_app: true, published: false };
    var draft = Object.assign({}, orig);
    function form(d) {
      return {
        title: ev ? "Edit event" : "New event", wide: true,
        body: '<div class="form">' + fld("f_title", "Title", "text", d.title, { required: true, wide: true }) +
          fld("f_slug", "Short name for links", "text", d.slug, { required: true, hint: "Lower case letters, numbers and dashes, e.g. concours-2027" }) +
          fld("f_kind", "Kind", "select", d.kind, { options: EVENT_KINDS }) + fld("f_venue", "Venue", "text", d.venue) +
          fld("f_start", "Starts", "datetime-local", toLocalInput(d.starts_at)) + fld("f_end", "Ends", "datetime-local", toLocalInput(d.ends_at)) +
          fld("f_sold", "Sold in this app", "check", d.sold_in_app) + fld("f_ext", "Outside seller link", "url", d.external_url, { hint: "Only when not sold in the app" }) +
          fld("f_pub", "Published (visible to the public)", "check", d.published, { wide: true }) + "</div>",
        buttons: [{ label: "Save event", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
        validate: function (b) {
          if (!v(b, "f_title")) return "Enter a title.";
          if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v(b, "f_slug"))) return "The short name can only have lower case letters, numbers and single dashes.";
          var s = v(b, "f_start"), en = v(b, "f_end");
          if (s && en && new Date(en) <= new Date(s)) return "The end must be after the start.";
          var x = v(b, "f_ext"); if (x && !/^https:\/\//i.test(x)) return "The outside seller link must start with https://";
        },
        collect: function (b) {
          return { id: ev ? ev.id : undefined, title: v(b, "f_title"), slug: v(b, "f_slug"), kind: v(b, "f_kind"), venue: v(b, "f_venue") || null,
            starts_at: fromLocalInput(v(b, "f_start")), ends_at: fromLocalInput(v(b, "f_end")), sold_in_app: v(b, "f_sold"),
            external_url: v(b, "f_ext") || null, published: v(b, "f_pub") };
        }
      };
    }
    function loop() {
      return openDialog(form(draft)).then(function (d) {
        if (!d) return;
        draft = d;
        var step = Promise.resolve("");
        if (!!d.published !== !!orig.published) {
          step = confirmAction({ title: d.published ? "Publish this event?" : "Unpublish this event?", confirmLabel: d.published ? "Publish" : "Unpublish",
            danger: !d.published,
            message: d.published ? "<b>" + esc(d.title) + "</b> will be visible to the public in the app and on the ordering site. Ticket types still need to be on sale before anyone can buy."
              : "<b>" + esc(d.title) + "</b> will disappear from the app and the ordering site. Tickets already sold still scan." });
        }
        return step.then(function (reason) {
          if (reason === null) return loop();        // back to the editor with the edits kept
          var payload = Object.assign({}, d); if (payload.id === undefined) delete payload.id; if (reason) payload._reason = reason;
          return rpc("tix", "admin_upsert_event", { p_app: APP, p_event: payload }).then(function () { toast("Event saved"); return VIEWS.events(); });
        });
      });
    }
    return loop();
  }
  function editType(t, eventId) {
    var orig = t || { event_id: eventId, kind: "ticket", price_cents: 0, per_order_max: 10, zones: ["general"], scan_rule: "once", tax_rate_bp: 0, sales_open: false, requires_parent: false, sort: 0 };
    var draft = Object.assign({}, orig);
    function form(d) {
      return {
        title: (t ? "Edit ticket type - " : "New ticket type - ") + ((eventById(eventId) || {}).title || ""), wide: true,
        body: '<div class="form">' + fld("f_name", "Name", "text", d.name, { required: true, wide: true }) +
          fld("f_kind", "Kind", "select", d.kind || "ticket", { options: TYPE_KINDS }) +
          fld("f_price", "Price (dollars)", "text", dollars(d.price_cents), { attrs: ' inputmode="decimal"', hint: "0 for free" }) +
          fld("f_fee", "Fee per ticket (dollars)", "text", dollars(d.fee_cents || 0), { attrs: ' inputmode="decimal"', hint: "Mandatory per-ticket fee, shown in the all-in price; 0 for none" }) +
          fld("f_tax", "Tax rate (percent)", "text", ((d.tax_rate_bp || 0) / 100).toString(), { attrs: ' inputmode="decimal"', hint: "e.g. 7 for 7%" }) +
          fld("f_cap", "Capacity", "number", d.capacity, { attrs: ' min="0" step="1"', hint: "Blank for no limit" }) +
          fld("f_max", "Most per order", "number", d.per_order_max, { attrs: ' min="1" max="100" step="1"' }) +
          fld("f_zones", "Zones", "text", (d.zones || ["general"]).join(", "), { hint: "Comma separated, e.g. general, vip" }) +
          fld("f_ss", "Sales start", "datetime-local", toLocalInput(d.sales_start)) + fld("f_se", "Sales end", "datetime-local", toLocalInput(d.sales_end)) +
          fld("f_vf", "Valid from", "datetime-local", toLocalInput(d.valid_from), { hint: "Session window; blank for the whole event" }) + fld("f_vt", "Valid to", "datetime-local", toLocalInput(d.valid_to)) +
          fld("f_rule", "Scan rule", "select", d.scan_rule || "once", { options: [["once", "Once"], ["once_per_day", "Once per day"]] }) +
          fld("f_gl", "GL code", "text", d.gl_code, { hint: "For finance exports" }) + fld("f_sort", "Sort order", "number", d.sort, { attrs: ' step="1"' }) +
          fld("f_img", "Image link", "url", d.image_url, { wide: true, hint: "https link to the image" }) +
          fld("f_desc", "Description", "textarea", d.description, { wide: true }) +
          fld("f_parent", "Needs a ticket in the same pass (add-on)", "check", d.requires_parent) +
          fld("f_open", "On sale", "check", d.sales_open) + "</div>",
        buttons: [{ label: "Save ticket type", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
        validate: function (b) {
          if (!v(b, "f_name")) return "Enter a name.";
          var c = toCents(v(b, "f_price")); if (isNaN(c) || c < 0) return "Enter a price of 0 or more.";
          var fc = toCents(v(b, "f_fee")); if (isNaN(fc) || fc < 0) return "Enter a fee of 0 or more.";
          var tx = Number(v(b, "f_tax")); if (v(b, "f_tax") === "" || isNaN(tx) || tx < 0 || tx > 30) return "Enter a tax rate between 0 and 30 percent.";
          if (!isInt(v(b, "f_cap"), 0)) return "Capacity must be a whole number, or blank.";
          if (!isInt(v(b, "f_max"), 1, 100) || v(b, "f_max") === "") return "Most per order must be between 1 and 100.";
          var ss = v(b, "f_ss"), se = v(b, "f_se"); if (ss && se && new Date(se) <= new Date(ss)) return "Sales end must be after sales start.";
          var vf = v(b, "f_vf"), vt = v(b, "f_vt"); if (vf && vt && new Date(vt) <= new Date(vf)) return "Valid to must be after valid from.";
          var img = v(b, "f_img"); if (img && !/^https:\/\//i.test(img)) return "The image link must start with https://";
          var z = v(b, "f_zones").split(",").map(function (s) { return s.trim(); }).filter(Boolean); if (!z.length) return "Add at least one zone.";
          if (z.some(function (s) { return !/^[a-z0-9_]+$/i.test(s); })) return "Zones can only have letters, numbers and underscores.";
        },
        collect: function (b) {
          return { id: t ? t.id : undefined, event_id: eventId, name: v(b, "f_name"), kind: v(b, "f_kind"), price_cents: toCents(v(b, "f_price")), fee_cents: toCents(v(b, "f_fee")),
            tax_rate_bp: Math.round(Number(v(b, "f_tax")) * 100), capacity: intOrNull(v(b, "f_cap")), per_order_max: Number(v(b, "f_max")),
            zones: v(b, "f_zones").split(",").map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean),
            sales_start: fromLocalInput(v(b, "f_ss")), sales_end: fromLocalInput(v(b, "f_se")), valid_from: fromLocalInput(v(b, "f_vf")), valid_to: fromLocalInput(v(b, "f_vt")),
            scan_rule: v(b, "f_rule"), gl_code: v(b, "f_gl") || null, sort: Number(v(b, "f_sort") || 0), image_url: v(b, "f_img") || null,
            description: v(b, "f_desc") || null, requires_parent: v(b, "f_parent"), sales_open: v(b, "f_open") };
        }
      };
    }
    function loop() {
      return openDialog(form(draft)).then(function (d) {
        if (!d) return;
        draft = d;
        var changes = [];
        if (t && d.price_cents !== t.price_cents) changes.push("Price changes from " + money(t.price_cents) + " to <b>" + money(d.price_cents) + "</b>. Orders already paid keep their price.");
        if (t && d.fee_cents !== (t.fee_cents || 0)) changes.push("Fee changes from " + money(t.fee_cents || 0) + " to <b>" + money(d.fee_cents) + "</b> per ticket.");
        if (!!d.sales_open !== !!orig.sales_open) changes.push(d.sales_open ? "<b>" + esc(d.name) + "</b> goes on sale (inside its sales window, once the event is published)." : "<b>" + esc(d.name) + "</b> comes off sale. Tickets already sold still scan.");
        var step = changes.length ? confirmAction({ title: "Confirm ticket type change", message: changes.join("<br>"), confirmLabel: "Save change", danger: !d.sales_open && !!orig.sales_open }) : Promise.resolve("");
        return step.then(function (reason) {
          if (reason === null) return loop();
          var payload = Object.assign({}, d); if (payload.id === undefined) delete payload.id; if (reason) payload._reason = reason;
          return rpc("tix", "admin_upsert_ticket_type", { p_app: APP, p_ticket_type: payload }).then(function () { toast("Ticket type saved"); return VIEWS.events(); });
        });
      });
    }
    return loop();
  }

  // ===================================================================================== 3. Comps
  /* CSV: email,name per row. An optional header row is skipped. Quotes are honoured. */
  function parseCSV(text) {
    var rows = [], row = [], cell = "", q = false, i, c;
    text = String(text || "").replace(/^﻿/, "");
    for (i = 0; i < text.length; i++) {
      c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return x.trim() !== ""; }); });
  }
  /* Comp list import (2026-10-22). Without a header row each line is email,name. With a header row (a cell named
     "email") columns are matched by name: email, name, qty, ticket_type (name, "Event - Type" or id), sponsor (name or id),
     pool (name or id), note. Blank cells take the form's values. issue_comp2 has no sponsor argument - a comp gets its
     sponsor from its pool - so a sponsor cell picks that sponsor's pool when the pool cell is blank. */
  var CSV_ALIAS = { email: "email", e_mail: "email", name: "name", qty: "qty", quantity: "qty", tickets: "qty", ticket_type: "ticket_type",
    type: "ticket_type", ticket: "ticket_type", sponsor: "sponsor", pool: "pool", comp_pool: "pool", note: "note", notes: "note" };
  function low(s) { return String(s == null ? "" : s).trim().toLowerCase().replace(/\s+/g, " "); }
  function readCompCSV(rows) {
    var head = rows.length && rows[0].some(function (c) { return /^\s*e-?mail\s*$/i.test(c); }) ? rows[0] : null, cols = {}, unused = [];
    if (head) head.forEach(function (h, i) { var k = CSV_ALIAS[low(h).replace(/[\s-]+/g, "_")]; if (k && cols[k] == null) cols[k] = i; else if (low(h)) unused.push(h.trim()); });
    else { cols = { email: 0, name: 1 }; }
    return { header: !!head, unused: unused, rows: (head ? rows.slice(1) : rows).map(function (r, i) {
      var o = { row: i + 1, extra: !head && r.length > 2 && r.slice(2).some(function (x) { return x.trim(); }) };
      CSV_COLS.forEach(function (k) { o[k] = cols[k] == null ? "" : String(r[cols[k]] || "").trim(); });
      return o;
    }) };
  }
  var CSV_COLS = ["email", "name", "qty", "ticket_type", "sponsor", "pool", "note"];
  function matchOne(list, s, label, what) {
    var k = low(s), hit = list.filter(function (x) { return x.id === s || label(x).some(function (l) { return low(l) === k; }); });
    if (hit.length === 1) return { item: hit[0] };
    return { problem: hit.length ? what + ' "' + s + '" matches ' + hit.length + (what === "Ticket type" ? ': use "Event - Type"' : ": use the id") : "Unknown " + what.toLowerCase() + ' "' + s + '"' };
  }
  /* ctx: {typeId, qty, poolId, note, pools, sponsors (null = sponsors not switched on)}. Returns rows with resolved
     typeId / qty / poolId / note, which values came from the file (from.*), and a problem (rows with one are skipped). */
  function resolveCompRows(parsed, ctx) {
    var seen = {};
    return parsed.rows.map(function (r) {
      var o = { row: r.row, email: r.email.toLowerCase(), name: r.name, qty: ctx.qty, typeId: ctx.typeId || null, poolId: ctx.poolId || null, note: r.note || ctx.note || "",
        sponsor: null, from: { qty: !!r.qty, type: !!r.ticket_type, pool: !!r.pool, sponsor: !!r.sponsor, note: !!r.note }, problem: "" };
      function bad(m) { if (!o.problem) o.problem = m; }
      if (!o.email) bad("Email is missing");
      else if (!EMAIL_RE.test(o.email)) bad("Email is not valid");
      if (r.extra) bad("Too many columns: add a header row (email,name,qty,ticket_type,sponsor,pool,note)");
      if (o.name.length > 120) bad("Name is too long");
      if (r.qty) o.qty = Number(r.qty);
      if (!Number.isInteger(o.qty) || o.qty < 1 || o.qty > 10) bad("Qty must be a whole number from 1 to 10");
      if (r.ticket_type) { var mt = matchOne(cat.types, r.ticket_type, function (t) { return [t.name, typeLabel(t.id)]; }, "Ticket type"); if (mt.item) o.typeId = mt.item.id; else { o.typeId = null; bad(mt.problem); } }
      if (r.sponsor) {
        if (!ctx.sponsors) bad("The sponsor column needs the 09 back end (sponsors are not switched on yet)");
        else { var ms = matchOne(ctx.sponsors, r.sponsor, function (s) { return [s.name]; }, "Sponsor"); if (ms.item) o.sponsor = ms.item; else bad(ms.problem); }
      }
      if (r.pool) { var mp = matchOne(ctx.pools, r.pool, function (p) { return [p.name]; }, "Pool"); o.poolId = mp.item ? mp.item.id : null; if (!mp.item) bad(mp.problem); }
      else if (o.sponsor) {
        var sp = ctx.pools.filter(function (p) { return p.sponsor_id === o.sponsor.id && (!p.ticket_type_id || !o.typeId || p.ticket_type_id === o.typeId); });
        if (sp.length === 1) o.poolId = sp[0].id;
        else bad(sp.length ? o.sponsor.name + " has " + sp.length + " pools: add a pool column" : "No comp pool for " + o.sponsor.name + ": add one under Comp pools");
      }
      var pool = ctx.pools.find(function (p) { return p.id === o.poolId; });
      if (pool && o.sponsor && pool.sponsor_id && pool.sponsor_id !== o.sponsor.id) bad("Pool " + pool.name + " belongs to another sponsor");
      if (pool && !o.typeId && pool.ticket_type_id) o.typeId = pool.ticket_type_id;
      if (!o.typeId) bad("No ticket type: add it in the file or choose one above");
      else if (pool && pool.ticket_type_id && pool.ticket_type_id !== o.typeId) bad("Pool " + pool.name + " is for " + typeLabel(pool.ticket_type_id));
      if (o.note.length > 500) bad("Note is too long");
      var key = o.email + "|" + o.typeId;
      if (!o.problem && seen[key]) bad("Listed twice for this ticket type (row " + seen[key] + ")");
      if (!o.problem) seen[key] = o.row;
      if (o.sponsor === null && pool && pool.sponsor_id && ctx.sponsors) o.sponsor = ctx.sponsors.find(function (s) { return s.id === pool.sponsor_id; }) || null;
      return o;
    });
  }
  /* One issue_comp2 call per distinct (ticket type, qty per person, pool). p_note is the group's note when every row
     shares it, else the form note; each recipient also carries its own note (see Contract changes 2026-10-22 ADMIN).
     issue_comp2 takes at most 200 recipients per call (09), so a bigger group is split into calls of 200. */
  function groupCompRows(rows, formNote) {
    var groups = [], by = {};
    rows.filter(function (x) { return !x.problem; }).forEach(function (x) {
      var k = x.typeId + "|" + x.qty + "|" + (x.poolId || "");
      if (!by[k] || by[k].rows.length >= 200) { by[k] = { typeId: x.typeId, qty: x.qty, poolId: x.poolId, rows: [] }; groups.push(by[k]); }
      by[k].rows.push(x);
    });
    groups.forEach(function (g) {
      var notes = g.rows.map(function (x) { return x.note; });
      g.note = notes.every(function (n) { return n === notes[0]; }) ? notes[0] : formNote;
      g.recipients = g.rows.map(function (x) { var r = { email: x.email, name: x.name || null }; if (x.note) r.note = x.note; return r; });
    });
    return groups;
  }
  VIEWS.comps = function () {
    return Promise.all([loadCatalog(), sel("tix", "comp_reasons", function (q) { return q.order("label"); }), sel("tix", "comp_pools", function (q) { return q.eq("app", APP).order("name"); }), loadSponsors()])
      .then(function (r) {
        var reasons = r[1] || [], pools = r[2] || [], sponsors = r[3];
        state.preview = null; state.previewRaw = null;
        main.innerHTML = '<div class="view"><h1>Comps</h1>' +
          '<section class="panel" aria-labelledby="hIssue"><h2 id="hIssue">Issue comps</h2><form id="cForm" class="form" novalidate>' +
          fld("cType", "Ticket type", "select", "", { html: typeOptions("", "Choose a ticket type"), required: true, hint: "For a list: the default for rows without a ticket_type" }) +
          fld("cQty", "Tickets per person", "number", 1, { attrs: ' min="1" max="10" step="1"' }) +
          fld("cReason", "Reason", "select", "", { required: true, options: [["", "Choose a reason"]].concat(reasons.map(function (x) { return [x.code, x.label]; })) }) +
          fld("cPool", "Comp pool", "select", "", { options: [["", "No pool"]].concat(pools.map(function (p) { return [p.id, p.name + " (" + Math.max(0, (p.allotment || 0) - (p.used || 0)) + " left)"]; })), hint: "Counts against the pool's allotment" }) +
          fld("cNote", "Note", "textarea", "", { wide: true, hint: "Who asked for it and why. Saved with each comp." }) +
          '<fieldset class="wide" style="border:0;padding:0;margin:0"><legend class="lbl">Recipients</legend><div class="segmented" role="group" aria-label="Recipients"><button type="button" id="cModeOne" aria-pressed="true">One person</button><button type="button" id="cModeList" aria-pressed="false">Upload a list</button></div></fieldset>' +
          '<div class="wide" id="cOne"><div class="form">' + fld("cEmail", "Email", "email", "") + fld("cName", "Name", "text", "") + "</div></div>" +
          '<div class="wide" id="cList" hidden><div class="form">' + fld("cFile", "CSV file", "file", "", { attrs: ' accept=".csv,text/csv"', hint: "email,name per row, or a header row with any of email, name, qty, ticket_type, sponsor, pool, note. Blank cells use the values above." }) +
          fld("cPaste", "Or paste rows", "textarea", "", { hint: "Same format as the file" }) + '</div><div class="btns" style="margin-top:8px"><button type="button" class="btn ghost" id="cPreviewBtn">Preview list</button><button type="button" class="btn ghost" id="cTemplate">Download template</button></div><div id="cPreview" style="margin-top:10px"></div></div>' +
          '<p class="err wide" id="cErr" role="alert"></p><div class="btns wide"><button type="submit" class="btn" id="cIssue">Issue comps</button></div></form></section>' +
          '<section class="panel" aria-labelledby="hPools"><div class="head"><h2 id="hPools">Comp pools</h2><button type="button" class="btn ghost" id="pNew">New pool</button></div><div id="pTable" style="margin-top:10px"></div></section>' +
          '<section class="panel" aria-labelledby="hCompRep"><h2 id="hCompRep">Comp report</h2><p class="hint">Sponsor package vs straight comps and show rate per sponsor are on the Sponsors page.</p><div id="cReport"><p class="muted">Loading...</p></div></section></div>';
        renderPools(pools, sponsors);
        var mode = "one";
        function setMode(m) { mode = m; $("#cModeOne").setAttribute("aria-pressed", m === "one"); $("#cModeList").setAttribute("aria-pressed", m === "list"); $("#cOne").hidden = m !== "one"; $("#cList").hidden = m !== "list"; }
        $("#cModeOne").addEventListener("click", function () { setMode("one"); });
        $("#cModeList").addEventListener("click", function () { setMode("list"); });
        $("#cPool").addEventListener("change", function () { var p = pools.find(function (x) { return x.id === $("#cPool").value; }); if (p && p.ticket_type_id) $("#cType").value = p.ticket_type_id; });
        function ctx() { return { typeId: $("#cType").value, qty: Number($("#cQty").value), poolId: $("#cPool").value || null, note: $("#cNote").value.trim(), pools: pools, sponsors: sponsors }; }
        // The form values are the defaults for blank cells, so the preview is re-resolved whenever they change.
        function resolve() { if (!state.previewRaw) return; state.preview = resolveCompRows(state.previewRaw, ctx()); renderPreview(pools); }
        function preview(text) { state.previewRaw = readCompCSV(parseCSV(text)); resolve(); }
        ["cType", "cQty", "cPool", "cNote"].forEach(function (id) { $("#" + id).addEventListener("change", resolve); });
        $("#cFile").addEventListener("change", function () {
          var f = $("#cFile").files[0]; if (!f) return;
          if (f.size > 512 * 1024) { $("#cPreview").innerHTML = errBlock("That file is too big. Keep lists under 500 people."); return; }
          f.text().then(preview);
        });
        $("#cPreviewBtn").addEventListener("click", function () { preview($("#cPaste").value); });
        $("#cTemplate").addEventListener("click", function () {
          var t = cat.types[0], s = sponsors && sponsors[0];
          download("concours-comps-template.csv", toCSV([["email", "email"], ["name", "name"], ["qty", "qty"], ["ticket_type", "ticket_type"], ["sponsor", "sponsor"], ["pool", "pool"], ["note", "note"]], [
            { email: "guest@example.com", name: "Example Guest", qty: 2, ticket_type: t ? typeLabel(t.id) : "Event - Ticket type", sponsor: "", pool: "", note: "Blank cells use the form values" },
            { email: "partner@example.com", name: "Example Partner", qty: "", ticket_type: "", sponsor: s ? s.name : "Sponsor name", pool: "", note: "Sponsor picks that sponsor's pool" }]));
        });
        $("#cForm").addEventListener("submit", busy($("#cIssue"), function () {
          $("#cErr").textContent = "";
          var typeId = $("#cType").value, qty = Number($("#cQty").value), reason = $("#cReason").value, poolId = $("#cPool").value || null, note = $("#cNote").value.trim();
          if (!Number.isInteger(qty) || qty < 1 || qty > 10) return fail("Tickets per person must be between 1 and 10.");
          if (!reason) return fail("Choose a reason.");
          var reasonLabel = (reasons.find(function (x) { return x.code === reason; }) || {}).label || reason;
          var groups, skipped = 0;
          if (mode === "one") {
            if (!typeId) return fail("Choose a ticket type.");
            var em = $("#cEmail").value.trim().toLowerCase();
            if (!EMAIL_RE.test(em)) return fail("Enter a valid email for the recipient.");
            groups = [{ typeId: typeId, qty: qty, poolId: poolId, note: note, recipients: [{ email: em, name: $("#cName").value.trim() || null }] }];
          } else {
            if (!state.previewRaw) return fail("Upload a CSV file or paste rows, then preview the list.");
            resolve();
            groups = groupCompRows(state.preview, note);
            skipped = state.preview.filter(function (x) { return x.problem; }).length;
            if (!groups.length) return fail("No valid rows to issue.");
            if (state.preview.length - skipped > 500) return fail("Issue at most 500 people at a time.");
          }
          var poolErr = poolCheck(groups, pools); if (poolErr) return fail(poolErr);
          var people = 0, total = 0;
          groups.forEach(function (g) { people += g.recipients.length; total += g.recipients.length * g.qty; });
          return confirmAction({
            title: "Issue " + total + " comp ticket" + (total === 1 ? "" : "s") + "?", confirmLabel: "Issue comps", reason: false,
            message: (groups.length === 1 ? "<b>" + people + "</b> " + (people === 1 ? "person" : "people") + " get " + groups[0].qty + " x " + esc(typeLabel(groups[0].typeId)) + " at no charge." + (groups[0].poolId ? "<br>Pool: " + esc(poolName(pools, groups[0].poolId)) : "")
              : "<b>" + people + "</b> people in <b>" + groups.length + "</b> batches (one per ticket type, qty and pool):<br>" + groups.map(function (g) { return g.recipients.length + " x " + g.qty + " " + esc(typeLabel(g.typeId)) + (g.poolId ? " - " + esc(poolName(pools, g.poolId)) : ""); }).join("<br>")) +
              "<br>Reason: <b>" + esc(reasonLabel) + "</b>" + (skipped ? '<br><span class="err">' + skipped + " row" + (skipped === 1 ? "" : "s") + " with problems will be skipped.</span>" : "")
          }).then(function (ok) {
            if (!ok) return;
            // Batches go one after another; the first failure stops the rest so nothing is issued twice on a retry.
            var done = [], failed = null;
            return groups.reduce(function (p, g) {
              return p.then(function () {
                if (failed) return;
                return rpc("tix", "issue_comp2", { p_app: APP, p_ticket_type_id: g.typeId, p_qty: g.qty, p_reason_code: reason, p_note: g.note || null, p_pool_id: g.poolId, p_recipients: g.recipients })
                  .then(function (res) { done.push({ g: g, n: res && (res.issued_count || (res.tickets && res.tickets.length)) || g.recipients.length * g.qty }); }, function (e) { failed = { g: g, e: e }; });
              });
            }, Promise.resolve()).then(function () { return issuedDialog(done, failed, groups, skipped); }).then(function () { return VIEWS.comps(); });
          });
          function fail(m) { $("#cErr").textContent = m; }
        }));
        on("pNew", "click", function () { return editPool(null, sponsors); });
        $$("[data-pool-edit]", main).forEach(function (b) { on(b, "click", function () { return editPool(pools.find(function (p) { return p.id === b.dataset.poolEdit; }), sponsors); }); });
        return loadCompReport();
      });
  };
  function poolName(pools, id) { var p = pools.find(function (x) { return x.id === id; }); return p ? p.name : "-"; }
  function poolCheck(groups, pools) {
    var need = {};
    groups.forEach(function (g) { if (g.poolId) need[g.poolId] = (need[g.poolId] || 0) + g.recipients.length * g.qty; });
    var msg = "";
    Object.keys(need).forEach(function (id) {
      var p = pools.find(function (x) { return x.id === id; }); if (!p || msg) return;
      var left = (p.allotment || 0) - (p.used || 0);
      var g = groups.find(function (x) { return x.poolId === id && p.ticket_type_id && x.typeId !== p.ticket_type_id; });
      if (g) msg = "That pool is for " + typeLabel(p.ticket_type_id) + ". Pick that ticket type or a different pool.";
      else if (need[id] > left) msg = "Pool " + p.name + " has " + left + " left; this would issue " + need[id] + ".";
    });
    return msg;
  }
  function issuedDialog(done, failed, groups, skipped) {
    var n = done.reduce(function (a, d) { return a + d.n; }, 0);
    if (n) toast(n + " comp ticket" + (n === 1 ? "" : "s") + " issued");
    var left = failed ? groups.slice(groups.indexOf(failed.g)) : [];
    return openDialog({
      title: failed ? "Comps partly issued" : "Comps issued",
      body: (done.length ? "<p>" + done.map(function (d) { return d.n + " ticket" + (d.n === 1 ? "" : "s") + " - " + d.g.recipients.length + " x " + d.g.qty + " " + esc(typeLabel(d.g.typeId)); }).join("<br>") + "</p><p>Each person gets the tickets on their pass when they sign in with that email.</p>" : "") +
        (failed ? '<div class="notice warn" role="alert">Stopped at the batch for ' + esc(typeLabel(failed.g.typeId)) + ": " + esc(failed.e.message) + "<br>That batch and the " + (left.length - 1) + " after it were not sent. Download the rows not issued, fix them and upload that file, so nobody gets tickets twice.</div>" +
          '<div class="btns"><button type="button" class="btn" id="ciLeft">Download rows not issued</button></div>' : "") +
        (skipped ? '<p class="muted">' + skipped + " row(s) with problems were skipped. Fix them and upload those rows again.</p>" : ""),
      buttons: [{ label: "Done", value: "cancel", cls: "primary" }],
      focusButton: true,
      onOpen: function (b) {
        var btn = $("#ciLeft", b); if (!btn) return;
        btn.addEventListener("click", function () {
          var rows = []; left.forEach(function (g) { g.rows ? g.rows.forEach(function (x) { rows.push({ email: x.email, name: x.name, qty: x.qty, ticket_type: x.typeId, pool: x.poolId || "", note: x.note }); }) : g.recipients.forEach(function (x) { rows.push({ email: x.email, name: x.name, qty: g.qty, ticket_type: g.typeId, pool: g.poolId || "", note: g.note }); }); });
          download("concours-comps-not-issued-" + todayStr() + ".csv", toCSV([["email", "email"], ["name", "name"], ["qty", "qty"], ["ticket_type", "ticket_type"], ["pool", "pool"], ["note", "note"]], rows));
        });
      }
    });
  }
  function renderPreview(pools) {
    var p = state.preview || [], ok = p.filter(function (x) { return !x.problem; }).length, bad = p.length - ok, raw = state.previewRaw || {};
    var groups = groupCompRows(p, ""), dflt = ' <span class="hint">(form)</span>';
    function cell(val, fromFile) { return esc(val) + (fromFile ? "" : dflt); }
    $("#cPreview").innerHTML = '<p role="status"><b>' + ok + "</b> ready to issue" + (bad ? ", <b>" + bad + "</b> with problems (will be skipped)" : "") +
      (groups.length ? " - " + groups.length + " batch" + (groups.length === 1 ? "" : "es") + " (one per ticket type, qty and pool)" : "") + ".</p>" +
      (raw.unused && raw.unused.length ? '<p class="hint">Columns not used: ' + esc(raw.unused.join(", ")) + ". Known columns: " + CSV_COLS.join(", ") + ".</p>" : "") +
      '<div class="tablewrap"><table><thead><tr><th scope="col" class="num">Row</th><th scope="col">Email</th><th scope="col">Name</th><th scope="col" class="num">Qty</th><th scope="col">Ticket type</th><th scope="col">Pool</th><th scope="col">Sponsor</th><th scope="col">Note</th><th scope="col">Check</th></tr></thead><tbody>' +
      (p.length ? p.map(function (x) {
        return '<tr class="' + (x.problem ? "bad" : "") + '"><td class="num">' + x.row + "</td><td>" + esc(x.email || "-") + "</td><td>" + esc(x.name || "-") + '</td><td class="num">' + cell(isNaN(x.qty) ? "?" : x.qty, x.from.qty) +
          "</td><td>" + (x.typeId ? cell(typeLabel(x.typeId), x.from.type) : "-") + "</td><td>" + (x.poolId ? cell(poolName(pools, x.poolId), x.from.pool || x.from.sponsor) : "-") +
          "</td><td>" + esc(x.sponsor ? x.sponsor.name : "-") + "</td><td>" + (x.note ? cell(x.note, x.from.note) : "-") + "</td><td>" + (x.problem ? pill(x.problem, "bad wrap") : pill("OK", "ok")) + "</td></tr>";
      }).join("") : emptyRow(9, "The list is empty.")) +
      "</tbody></table></div>" + ' <p class="hint">(form) = taken from the form above because the cell was blank.</p>';
  }
  function renderPools(pools, sponsors) {
    var spName = function (id) { var x = sponsors && sponsors.find(function (s) { return s.id === id; }); return x ? x.name : "-"; };
    $("#pTable").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Pool</th><th scope="col">Ticket type</th>' + (sponsors ? '<th scope="col">Sponsor</th>' : "") + '<th scope="col">Owner</th><th scope="col">Used</th><th scope="col" class="num">Left</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>' +
      (pools.length ? pools.map(function (p) {
        return "<tr><td>" + esc(p.name) + "</td><td>" + esc(typeLabel(p.ticket_type_id)) + "</td>" + (sponsors ? "<td>" + esc(spName(p.sponsor_id)) + "</td>" : "") + "<td>" + esc(p.owner_email || "-") + "</td><td>" + meter(p.used || 0, p.allotment) +
          '</td><td class="num">' + n0(Math.max(0, (p.allotment || 0) - (p.used || 0))) + '</td><td><button type="button" class="btn ghost sm" data-pool-edit="' + esc(p.id) + '">Edit</button></td></tr>';
      }).join("") : emptyRow(sponsors ? 7 : 6, "No pools yet. Pools cap how many comps a sponsor or team can hand out.")) + "</tbody></table></div>";
  }
  /* sponsors: null when tix.sponsors is not switched on yet - the picker is then left out and sponsor_id is not sent. */
  function editPool(p, sponsors) {
    var d = p || {};
    return openDialog({
      title: p ? "Edit comp pool" : "New comp pool",
      body: '<div class="form">' + fld("f_name", "Pool name", "text", d.name, { required: true, wide: true, hint: "e.g. A. Lange & Sohne sponsor allotment" }) +
        fld("f_type", "Ticket type", "select", "", { html: typeOptions(d.ticket_type_id, "Any ticket type") }) +
        fld("f_allot", "Allotment", "number", d.allotment, { attrs: ' min="0" step="1"' }) + fld("f_owner", "Owner email", "email", d.owner_email, { hint: "Who manages this allotment" }) +
        (sponsors ? fld("f_sponsor", "Sponsor", "select", d.sponsor_id || "", { options: [["", "No sponsor (straight comps)"]].concat(sponsors.map(function (s) { return [s.id, s.name + (s.year ? " (" + s.year + ")" : "")]; })), hint: "Comps from this pool count as the sponsor's package" }) : "") +
        (p ? '<p class="hint wide">' + n0(d.used || 0) + " already used.</p>" : "") + "</div>",
      buttons: [{ label: "Save pool", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) {
        if (!v(b, "f_name")) return "Enter a pool name.";
        if (v(b, "f_allot") === "" || !isInt(v(b, "f_allot"), 0)) return "Enter the allotment as a whole number.";
        if (p && Number(v(b, "f_allot")) < (p.used || 0)) return "The allotment cannot be less than the " + p.used + " already used.";
        if (v(b, "f_owner") && !EMAIL_RE.test(v(b, "f_owner"))) return "Enter a valid owner email, or leave it blank.";
      },
      collect: function (b) {
        var o = { name: v(b, "f_name"), ticket_type_id: v(b, "f_type") || null, allotment: Number(v(b, "f_allot")), owner_email: (v(b, "f_owner") || "").toLowerCase() || null };
        if (sponsors) o.sponsor_id = v(b, "f_sponsor") || null;
        if (p) o.id = p.id; return o;
      }
    }).then(function (pool) {
      if (!pool) return;
      return rpc("tix", "admin_upsert_pool", { p_app: APP, p_pool: pool }).then(function () { toast("Pool saved"); return VIEWS.comps(); });
    });
  }
  function loadCompReport() {
    return Promise.all([
      rpc("tix", "admin_sales_summary", { p_app: APP }).catch(function () { return null; }),
      sel("tix", "comp_report", function (q) { return q.eq("app", APP).eq("kind", "comp").order("created_at", { ascending: false }).limit(500); })
    ]).then(function (r) {
      var s = r[0] || {}, rows = r[1] || [], by = s.by_type || [];
      var used = rows.filter(function (x) { return x.came_in; }).length;
      $("#cReport").innerHTML = '<div class="grid tiles">' + tile("Paid tickets", n0(by.reduce(function (a, x) { return a + (x.paid_qty || 0); }, 0))) +
        tile("Comp tickets", n0(by.reduce(function (a, x) { return a + (x.comp_qty || 0); }, 0))) + tile("Comps used", n0(used), "Scanned at a gate (last 500 comps)") +
        tile("Comp use rate", pct(ratio(used, rows.length))) + "</div>" +
        '<h3 style="margin:14px 0 6px">Paid vs comp by ticket type</h3><div class="tablewrap"><table><thead><tr><th scope="col">Event</th><th scope="col">Ticket type</th><th scope="col" class="num">Paid</th><th scope="col" class="num">Comp</th><th scope="col" class="num">Comp share</th></tr></thead><tbody>' +
        (by.length ? by.map(function (x) { return "<tr><td>" + esc(x.event) + "</td><td>" + esc(x.ticket_type) + '</td><td class="num">' + n0(x.paid_qty) + '</td><td class="num">' + n0(x.comp_qty) + '</td><td class="num">' + pct(ratio(x.comp_qty || 0, (x.paid_qty || 0) + (x.comp_qty || 0))) + "</td></tr>"; }).join("") : emptyRow(5, "No tickets yet.")) +
        '</tbody></table></div><h3 style="margin:14px 0 6px">Recent comps</h3><div class="tablewrap"><table><thead><tr><th scope="col">When</th><th scope="col">Recipient</th><th scope="col">Reason</th><th scope="col">Ticket</th><th scope="col">Status</th><th scope="col">Used</th></tr></thead><tbody>' +
        (rows.length ? rows.slice(0, 100).map(function (x) { return "<tr><td>" + fmtDT(x.created_at) + "</td><td>" + esc(x.recipient || "-") + "</td><td>" + esc(x.reason) + '</td><td class="mono">' + esc(x.serial || "-") + "</td><td>" + statusPill(x.status) + "</td><td>" + (x.came_in ? pill("Came in", "ok") : pill("Not yet")) + "</td></tr>"; }).join("") : emptyRow(6, "No comps issued yet.")) +
        "</tbody></table></div>";
    }).catch(function (e) { $("#cReport").innerHTML = errBlock(e); });
  }

  // ===================================================================================== 4. Orders
  VIEWS.orders = function () {
    return loadCatalog().then(function () {
      main.innerHTML = '<div class="view"><h1>Orders</h1><form id="oForm" class="btns" role="search"><div class="field" style="flex:1;min-width:240px"><label for="oQ">Find an order</label>' +
        '<input type="search" id="oQ" placeholder="Email, name, order number or ticket serial" value="' + esc(store.get("adm.oQ", "")) + '"></div><button class="btn" type="submit" id="oGo" style="align-self:flex-end">Search</button></form>' +
        '<div id="oList"></div><div id="oDetail"></div></div>';
      $("#oForm").addEventListener("submit", busy($("#oGo"), search));
      if (state.order) return openOrder(state.order);
      return search();
    });
  };
  function search() {
    var q = $("#oQ").value.trim(); store.set("adm.oQ", q);
    $("#oDetail").innerHTML = "";
    return rpc("tix", "admin_orders", { p_app: APP, p_q: q || null, p_limit: 100 }).then(function (rows) {
      rows = rows || [];
      $("#oList").innerHTML = '<div class="tablewrap"><table><caption class="sr">Orders</caption><thead><tr><th scope="col">Placed</th><th scope="col">Buyer</th><th scope="col">Status</th><th scope="col">Channel</th><th scope="col" class="num">Total</th><th scope="col">Payment ref</th><th scope="col"><span class="sr">Open</span></th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (o) {
          return "<tr><td>" + fmtDT(o.created_at) + "</td><td>" + esc(o.buyer_name || "") + '<div class="muted">' + esc(o.buyer_email || "-") + "</div></td><td>" + statusPill(o.status) + "</td><td>" + esc(o.channel) +
            '</td><td class="num">' + money(o.total_cents) + '</td><td class="mono">' + esc(o.payment_ref || o.stripe_payment_intent || "-") + '</td><td><button type="button" class="btn ghost sm" data-order="' + esc(o.id) + '">Open</button></td></tr>';
        }).join("") : emptyRow(7, q ? "No orders match." : "No orders yet.")) + "</tbody></table></div>";
      $$("[data-order]").forEach(function (b) { on(b, "click", function () { return openOrder(b.dataset.order); }); });
    });
  }
  function openOrder(id) {
    state.order = id;
    return rpc("tix", "admin_order_detail", { p_order_id: id }).then(function (d) {
      d = d || {}; var o = d.order || {}, lines = d.lines || [], tickets = d.tickets || [], refunds = d.refunds || [];
      var refunded = refunds.filter(function (r) { return r.status !== "failed"; }).reduce(function (a, r) { return a + (r.amount_cents || 0); }, 0);
      var refundable = Math.max(0, (o.total_cents || 0) - refunded), paid = !!(o.stripe_payment_intent || o.payment_ref) && (o.total_cents || 0) > 0;
      $("#oDetail").innerHTML = '<section class="panel" aria-labelledby="hOrder"><div class="head"><div><h2 id="hOrder">Order ' + esc(String(o.id || id).slice(0, 8)) + "</h2>" +
        '<div class="muted">' + fmtDT(o.created_at) + " - " + esc(o.channel || "") + " - " + esc(o.buyer_name || "") + " " + esc(o.buyer_email || "") + "</div></div>" +
        '<div class="btns">' + statusPill(o.status) + '<button type="button" class="btn ghost sm" id="odResend">Resend pass email</button>' +
        '<button type="button" class="btn danger sm" id="odRefund"' + (paid && refundable > 0 ? "" : " disabled") + ">Refund</button>" +
        '<button type="button" class="btn ghost sm" id="odClose">Close</button></div></div>' +
        (paid ? "" : '<p class="hint">No card payment on this order (comp or free), so there is nothing to refund through Stripe. Use Remove on a ticket instead.</p>') +
        '<div class="grid tiles" style="margin:12px 0">' + tile("Subtotal", money(o.subtotal_cents)) + tile("Discount", money(o.discount_cents), o.promo_code ? "Code " + o.promo_code : "") + tile("Tax", money(o.tax_cents)) +
        tile("Fees", money(o.fees_cents)) + tile("Total", money(o.total_cents)) + tile("Refunded", money(refunded)) + "</div>" +
        '<p class="mono">Payment: ' + esc(o.payment_method || "-") + " - " + esc(o.stripe_payment_intent || o.payment_ref || "no payment ref") + "</p>" +
        '<h3 style="margin:12px 0 6px">Lines</h3><div class="tablewrap"><table><thead><tr><th scope="col">Ticket type</th><th scope="col" class="num">Qty</th><th scope="col" class="num">Each</th><th scope="col" class="num">Tax</th><th scope="col">GL code</th></tr></thead><tbody>' +
        (lines.length ? lines.map(function (l) { return "<tr><td>" + esc(l.name || typeLabel(l.ticket_type_id)) + '</td><td class="num">' + n0(l.qty) + '</td><td class="num">' + money(l.unit_cents) + '</td><td class="num">' + money(l.tax_cents) + '</td><td class="mono">' + esc(l.gl_code || (typeById(l.ticket_type_id) || {}).gl_code || "-") + "</td></tr>"; }).join("") : emptyRow(5, "No lines (older order or comp).")) +
        '</tbody></table></div><h3 style="margin:12px 0 6px">Tickets</h3><div class="tablewrap"><table><thead><tr><th scope="col">Serial</th><th scope="col">Pass</th><th scope="col">Type</th><th scope="col">Holder</th><th scope="col">Status</th><th scope="col">Scans</th><th scope="col">Actions</th></tr></thead><tbody>' +
        (tickets.length ? tickets.map(function (t) {
          var sc = t.scans || [], live = t.status === "issued" || t.status === "claimed";
          return '<tr><td class="mono">' + esc(t.serial) + '</td><td class="mono">' + esc(t.pass_serial || "-") + "</td><td>" + esc(t.type || typeLabel(t.ticket_type_id)) + "</td><td>" + esc(t.holder_name || "-") + "</td><td>" + statusPill(t.status) + (t.is_comp ? " " + pill("Comp") : "") +
            "</td><td>" + (sc.length ? sc.map(function (s) { return '<div class="hint">' + fmtDT(s.scanned_at) + " - " + esc(s.gate || "") + " - " + esc(s.result) + "</div>"; }).join("") : '<span class="muted">None</span>') +
            '</td><td><div class="btns">' +
            (live ? '<button type="button" class="btn ghost sm" data-t-act="move" data-t="' + esc(t.id) + '">Change type</button><button type="button" class="btn ghost sm" data-t-act="move_account" data-t="' + esc(t.id) + '">Move to account</button><button type="button" class="btn ghost sm" data-t-act="unlock_phone" data-t="' + esc(t.id) + '">Unlock phone</button><button type="button" class="btn ghost sm" data-t-act="remove" data-t="' + esc(t.id) + '">Remove</button>' : "") +
            (live && paid ? '<button type="button" class="btn ghost sm" data-t-act="refund" data-t="' + esc(t.id) + '">Refund ticket</button>' : "") +
            (t.pass_serial ? '<button type="button" class="btn ghost sm" data-t-act="revoke" data-t="' + esc(t.id) + '">Revoke pass</button>' : "") + "</div></td></tr>";
        }).join("") : emptyRow(7, "No tickets on this order.")) + "</tbody></table></div>" +
        (refunds.length ? '<h3 style="margin:12px 0 6px">Refunds</h3><div class="tablewrap"><table><thead><tr><th scope="col">When</th><th scope="col" class="num">Amount</th><th scope="col">Reason</th><th scope="col">Status</th></tr></thead><tbody>' +
          refunds.map(function (r) { return "<tr><td>" + fmtDT(r.created_at) + '</td><td class="num">' + money(r.amount_cents) + "</td><td>" + esc(r.reason) + "</td><td>" + statusPill(r.status) + "</td></tr>"; }).join("") + "</tbody></table></div>" : "") +
        "</section>";
      $("#oDetail").scrollIntoView({ block: "start" });
      if (typeof sfOrderAnswers === "function") sfOrderAnswers(o.id || id);
      if (window.MISC_orderAttrs) window.MISC_orderAttrs(o.id || id);   // custom fields (admin/misc-hub.js)
      on("odClose", "click", function () { state.order = null; $("#oDetail").innerHTML = ""; });
      on("odResend", "click", function () {
        // TODO(FUNCTIONS): no pass-email function in the contract yet. Hook it here (e.g. functions.invoke('pass-email', {order_id})).
        toast("Resending the pass email is not connected yet. The buyer can sign in to the app with " + (o.buyer_email || "their email") + " to see the pass.");
      });
      on("odRefund", "click", function () { return refundDialog({ order_id: o.id }, refundable, "this order"); });
      $$("[data-t-act]").forEach(function (b) {
        var t = tickets.find(function (x) { return x.id === b.dataset.t; });
        on(b, "click", function () { return ticketAction(b.dataset.tAct, t, o, refundable); });
      });
    });
  }
  function refundDialog(target, maxCents, what) {
    return openDialog({
      title: "Refund " + what,
      body: '<div class="notice warn">Money goes back to the buyer\'s card through Stripe and refunded tickets stop scanning straight away. This cannot be undone.</div>' +
        '<fieldset style="border:0;padding:0;margin:0"><legend class="lbl">Amount</legend><label class="check"><input type="radio" name="rfAmt" value="full" checked> Full refund (' + money(maxCents) + ' refundable)</label>' +
        '<label class="check"><input type="radio" name="rfAmt" value="part"> Partial refund</label></fieldset>' +
        fld("rfCents", "Partial amount (dollars)", "text", "", { attrs: ' inputmode="decimal"' }) +
        fld("rfReason", "Reason (required, saved in the audit log)", "textarea", "", { attrs: ' minlength="3" maxlength="500"', required: true }),
      buttons: [{ label: "Refund", value: "ok", cls: "danger" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) {
        if ($("input[name=rfAmt]:checked", b).value === "part") {
          var c = toCents(v(b, "rfCents"));
          if (isNaN(c) || c <= 0) return "Enter the partial amount.";
          if (c > maxCents) return "That is more than the " + money(maxCents) + " left to refund.";
        }
        if (v(b, "rfReason").length < 3) return "Enter a reason (at least 3 characters).";
      },
      collect: function (b) { return { part: $("input[name=rfAmt]:checked", b).value === "part", cents: toCents(v(b, "rfCents")), reason: v(b, "rfReason") }; }
    }).then(function (r) {
      if (!r) return;
      var body = Object.assign({}, target, { reason: r.reason });
      if (r.part) body.amount_cents = r.cents;
      return confirmAction({ title: "Confirm refund", reason: false, danger: true, confirmLabel: "Yes, refund " + (r.part ? money(r.cents) : "in full"),
        message: "Refund <b>" + (r.part ? money(r.cents) : money(maxCents) + " (full)") + "</b> for " + esc(what) + ".<br>Reason: " + esc(r.reason) }).then(function (ok) {
        if (!ok) return;
        return callFunction("refund", body).then(function () { toast("Refund sent to Stripe"); return openOrder(state.order); });
      });
    });
  }
  function ticketAction(act, t, o, refundable) {
    if (act === "move_account") return moveTicketDialog(t, t.pass_serial, function () { return openOrder(state.order); });
    if (act === "refund") {
      var price = (typeById(t.ticket_type_id) || {}).price_cents;
      return refundDialog({ ticket_id: t.id }, Math.min(refundable, price == null ? refundable : price), "ticket " + t.serial);
    }
    if (act === "revoke") {
      return confirmAction({ title: "Revoke pass " + t.pass_serial + "?", danger: true, confirmLabel: "Revoke pass",
        message: "The pass QR on the holder's phone stops scanning at every gate. Its tickets are not refunded. The holder must re-open the app to get a fresh credential if you later restore it." })
        .then(function (reason) { if (!reason) return; return rpc("tix", "revoke", { p_serial: t.pass_serial, p_reason: reason }).then(function () { toast("Pass revoked"); return openOrder(state.order); }); });
    }
    var copy = {
      move: { title: "Move ticket " + t.serial, msg: "Switch this ticket to another ticket type. No money moves; refund or charge the difference separately.", label: "Move ticket", danger: false },
      remove: { title: "Remove ticket " + t.serial + "?", msg: "The ticket is voided and stops scanning. No money is refunded.", label: "Remove ticket", danger: true },
      unlock_phone: { title: "Unlock ticket " + t.serial + " from its phone?", msg: "Use this for a lost or new phone. The ticket leaves the current phone and gets a fresh claim code.", label: "Unlock", danger: true }
    }[act];
    var sameEvent = cat.types.filter(function (x) { var cur = typeById(t.ticket_type_id); return !cur || x.event_id === cur.event_id; });
    return openDialog({
      title: copy.title,
      body: '<div class="notice' + (copy.danger ? " warn" : "") + '">' + esc(copy.msg) + "</div>" +
        (act === "move" ? fld("mvType", "New ticket type", "select", "", { html: '<option value="">Choose</option>' + sameEvent.filter(function (x) { return x.id !== t.ticket_type_id; }).map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.name) + "</option>"; }).join("") }) : "") +
        fld("acReason", "Reason (required, saved in the audit log)", "textarea", "", { required: true }),
      buttons: [{ label: copy.label, value: "ok", cls: copy.danger ? "danger" : "primary" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (act === "move" && !v(b, "mvType")) return "Choose the new ticket type."; if (v(b, "acReason").length < 3) return "Enter a reason (at least 3 characters)."; },
      collect: function (b) { return { reason: v(b, "acReason"), type: act === "move" ? v(b, "mvType") : null }; }
    }).then(function (r) {
      if (!r) return;
      return rpc("tix", "admin_change", { p_ticket_id: t.id, p_action: act, p_reason: r.reason, p_new_ticket_type_id: r.type }).then(function () { toast("Done"); return openOrder(state.order); });
    });
  }

  // ===================================================================================== 5. Promo codes
  VIEWS.promos = function () {
    return Promise.all([loadCatalog(), sel("tix", "promo_codes", function (q) { return q.eq("app", APP).order("code"); })]).then(function (r) {
      var codes = r[1] || [];
      main.innerHTML = '<div class="view"><div class="head"><h1>Promo codes</h1><button type="button" class="btn" id="prNew">New promo code</button></div>' +
        '<div class="tablewrap"><table><thead><tr><th scope="col">Code</th><th scope="col">Discount</th><th scope="col">Applies to</th><th scope="col">Uses</th><th scope="col">Window</th><th scope="col">Status</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>' +
        (codes.length ? codes.map(function (c) {
          return '<tr><td class="mono">' + esc(c.code) + "</td><td>" + (c.pct_off ? c.pct_off + "% off" : money(c.cents_off) + " off") + "</td><td>" +
            (c.ticket_type_ids && c.ticket_type_ids.length ? c.ticket_type_ids.map(function (id) { return esc(typeLabel(id)); }).join("<br>") : "All ticket types") +
            "</td><td>" + meter(c.used || 0, c.max_uses) + "</td><td>" + (c.starts || c.ends ? fmtD(c.starts) + " to " + fmtD(c.ends) : "Any time") + "</td><td>" + (c.active ? pill("Active", "ok") : pill("Off")) +
            '</td><td><button type="button" class="btn ghost sm" data-promo="' + esc(c.code) + '">Edit</button></td></tr>';
        }).join("") : emptyRow(7, "No promo codes yet.")) + "</tbody></table></div></div>";
      on("prNew", "click", function () { return editPromo(null); });
      $$("[data-promo]").forEach(function (b) { on(b, "click", function () { return editPromo(codes.find(function (c) { return c.code === b.dataset.promo; })); }); });
    });
  };
  function editPromo(c) {
    var d = c || { active: true, ticket_type_ids: [] }, draft = null;
    function form(x) {
      var ids = x.ticket_type_ids || [];
      return {
        title: c ? "Edit promo code " + c.code : "New promo code", wide: true,
        body: '<div class="form">' + fld("f_code", "Code", "text", x.code, { required: true, disabled: !!c, hint: "Letters and numbers, 3 to 32 characters. Not case sensitive." }) +
          fld("f_dtype", "Discount type", "select", x.cents_off ? "amount" : "percent", { options: [["percent", "Percent off"], ["amount", "Dollars off"]] }) +
          fld("f_dval", "Discount", "text", x.cents_off ? dollars(x.cents_off) : (x.pct_off || ""), { attrs: ' inputmode="decimal"', hint: "e.g. 20 for 20% or $20" }) +
          fld("f_maxu", "Most uses", "number", x.max_uses, { attrs: ' min="1" step="1"', hint: "Blank for no limit" }) +
          fld("f_start", "Starts", "datetime-local", toLocalInput(x.starts)) + fld("f_end", "Ends", "datetime-local", toLocalInput(x.ends)) +
          fld("f_active", "Active", "check", x.active) +
          '<fieldset class="wide" style="border:1px solid var(--line);border-radius:8px;padding:10px"><legend class="lbl">Applies to (none ticked = all ticket types)</legend>' +
          cat.types.map(function (t) { return '<label class="check"><input type="checkbox" name="f_tt" value="' + esc(t.id) + '"' + (ids.indexOf(t.id) >= 0 ? " checked" : "") + "> " + esc(typeLabel(t.id)) + "</label>"; }).join("") + "</fieldset></div>",
        buttons: [{ label: "Save promo code", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
        validate: function (b) {
          if (!/^[A-Za-z0-9_-]{3,32}$/.test(v(b, "f_code"))) return "The code must be 3 to 32 letters, numbers, dashes or underscores.";
          var val = Number(v(b, "f_dval"));
          if (v(b, "f_dtype") === "percent") { if (!Number.isInteger(val) || val < 1 || val > 100) return "Percent off must be a whole number from 1 to 100."; }
          else { var cents = toCents(v(b, "f_dval")); if (isNaN(cents) || cents <= 0) return "Enter the dollars off."; }
          if (!isInt(v(b, "f_maxu"), 1)) return "Most uses must be a whole number, or blank.";
          var s = v(b, "f_start"), e = v(b, "f_end"); if (s && e && new Date(e) <= new Date(s)) return "The end must be after the start.";
        },
        collect: function (b) {
          var pctMode = v(b, "f_dtype") === "percent";
          return { code: v(b, "f_code").toUpperCase(), pct_off: pctMode ? Number(v(b, "f_dval")) : null, cents_off: pctMode ? null : toCents(v(b, "f_dval")),
            ticket_type_ids: $$("input[name=f_tt]:checked", b).map(function (i) { return i.value; }), max_uses: intOrNull(v(b, "f_maxu")),
            starts: fromLocalInput(v(b, "f_start")), ends: fromLocalInput(v(b, "f_end")), active: v(b, "f_active") };
        }
      };
    }
    function loop() {
      return openDialog(form(draft || d)).then(function (x) {
        if (!x) return;
        draft = x;
        return confirmAction({ title: "Save promo code " + x.code + "?", confirmLabel: "Save promo code",
          message: "Anyone with <b>" + esc(x.code) + "</b> gets " + (x.pct_off ? x.pct_off + "% off" : money(x.cents_off) + " off") + (x.ticket_type_ids.length ? " the ticked ticket types" : " every ticket type") +
            (x.max_uses ? ", up to " + x.max_uses + " uses" : ", with no use limit") + (x.active ? "." : ". The code is off until you make it active.") }).then(function (reason) {
          if (reason === null) return loop();
          return rpc("tix", "admin_upsert_promo", { p_app: APP, p_promo: Object.assign({}, x, { _reason: reason }) }).then(function () { toast("Promo code saved"); return VIEWS.promos(); });
        });
      });
    }
    return loop();
  }

  // ===================================================================================== 6. Ops: parking, trolleys, vehicles
  var LOT_STATUS = [["open", "Open"], ["filling", "Filling up"], ["full", "Full"], ["closed", "Closed"]];
  VIEWS.ops = function () {
    return Promise.all([rpc("ops", "live", { p_app: APP }), sel("ops", "vehicles", function (q) { return q.select("id,name,route_id,tracker_kind").eq("app", APP).order("name"); /* never the token hash */ }),
      sel("ops", "trolley_routes", function (q) { return q.select("id,name,active").eq("app", APP).eq("active", false); }).catch(function () { return []; }),
      sel("ops", "trolley_stops", function (q) { return q.select("id,route_id,name,lat,lng,seq"); }).catch(function () { return []; })]).then(function (r) {
      var live = r[0] || {}, draftStops = draftStopRows(r[2], r[3]), lots = live.lots || [], routes = live.routes || [], vehicles = r[1] || [], pos = {};
      (live.vehicles || []).forEach(function (p) { pos[p.vehicle_id || p.id] = p; });
      main.innerHTML = '<div class="view"><h1>Parking and trolleys</h1>' +
        '<section class="panel" aria-labelledby="hLots"><div class="head"><h2 id="hLots">Parking lots</h2><button type="button" class="btn ghost" id="lotNew">Add lot</button></div>' +
        '<p class="hint">Status shows to guests in the app straight away.</p><div class="tablewrap"><table><thead><tr><th scope="col">Lot</th><th scope="col" class="num">Capacity</th><th scope="col">Status</th><th scope="col">Note for guests</th><th scope="col">Updated</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>' +
        (lots.length ? lots.map(function (l) {
          return '<tr><td>' + esc(l.name) + '</td><td class="num">' + (l.capacity == null ? "-" : n0(l.capacity)) + '</td><td><label class="sr" for="ls_' + esc(l.id) + '">Status for ' + esc(l.name) + '</label><select id="ls_' + esc(l.id) + '">' +
            LOT_STATUS.map(function (s) { return '<option value="' + s[0] + '"' + (s[0] === l.status ? " selected" : "") + ">" + s[1] + "</option>"; }).join("") +
            '</select></td><td><label class="sr" for="ln_' + esc(l.id) + '">Note for ' + esc(l.name) + '</label><input type="text" id="ln_' + esc(l.id) + '" value="' + esc(l.note || "") + '" maxlength="140"></td><td>' + fmtDT(l.updated_at) +
            '</td><td><div class="btns"><button type="button" class="btn sm" data-lot-set="' + esc(l.id) + '">Update</button><button type="button" class="btn ghost sm" data-lot-edit="' + esc(l.id) + '">Edit</button></div></td></tr>';
        }).join("") : emptyRow(6, "No lots yet.")) + "</tbody></table></div></section>" +
        '<section class="panel" aria-labelledby="hRoutes"><div class="head"><h2 id="hRoutes">Trolley routes</h2><button type="button" class="btn ghost" id="rtNew">Add route</button></div><div class="tablewrap"><table><thead><tr><th scope="col">Route</th><th scope="col" class="num">Every</th><th scope="col">Runs</th><th scope="col" class="num">Path points</th><th scope="col">Stops</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>' +
        (routes.length ? routes.map(function (rt) {
          return '<tr><td><span aria-hidden="true" style="display:inline-block;width:12px;height:12px;border-radius:3px;background:' + esc(rt.color || "#003057") + '"></span> ' + esc(rt.name) + '</td><td class="num">' + (rt.headway_min ? rt.headway_min + " min" : "-") + "</td><td>" + esc(rt.runs || "-") +
            '</td><td class="num">' + n0((rt.path || []).length) + "</td><td>" + esc((rt.stops || []).slice().sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); }).map(function (s) { return s.name; }).join(", ") || "-") +
            '</td><td><button type="button" class="btn ghost sm" data-route="' + esc(rt.id) + '">Edit</button></td></tr>';
        }).join("") : emptyRow(6, "No routes yet.")) + "</tbody></table></div></section>" +
        draftStopsHtml(draftStops) + '<section class="panel" aria-labelledby="hVeh"><div class="head"><h2 id="hVeh">Vehicles</h2><button type="button" class="btn ghost" id="vhNew">Add vehicle</button></div>' +
        '<p class="hint">Each vehicle reports its position with a tracker token, from the driver\'s phone or a GPS device.</p><div class="tablewrap"><table><thead><tr><th scope="col">Vehicle</th><th scope="col">Route</th><th scope="col">Tracker</th><th scope="col">Last position</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>' +
        (vehicles.length ? vehicles.map(function (vh) {
          var rt = routes.find(function (x) { return x.id === vh.route_id; }), p = pos[vh.id];
          return "<tr><td>" + esc(vh.name) + "</td><td>" + esc(rt ? rt.name : "-") + "</td><td>" + (vh.tracker_kind === "gps_device" ? "GPS device" : "Driver phone") + "</td><td>" + (p ? fmtDT(p.at) : '<span class="muted">Not reporting</span>') +
            '</td><td><button type="button" class="btn ghost sm" data-veh-rotate="' + esc(vh.id) + '">Issue new token</button></td></tr>';
        }).join("") : emptyRow(5, "No vehicles yet.")) + "</tbody></table></div></section></div>";
      $$("[data-lot-set]").forEach(function (b) {
        on(b, "click", function () {
          var id = b.dataset.lotSet;
          return rpc("ops", "set_lot_status", { p_lot_id: id, p_status: $("#ls_" + CSS.escape(id)).value, p_note: $("#ln_" + CSS.escape(id)).value.trim() || null }).then(function () { toast("Lot updated"); });
        });
      });
      $$("[data-lot-edit]").forEach(function (b) { on(b, "click", function () { return editLot(lots.find(function (l) { return l.id === b.dataset.lotEdit; })); }); });
      on("lotNew", "click", function () { return editLot(null); });
      $$("[data-route]").forEach(function (b) { on(b, "click", function () { return editRoute(routes.find(function (x) { return x.id === b.dataset.route; })); }); });
      on("rtNew", "click", function () { return editRoute(null); });
      on("vhNew", "click", function () { return addVehicle(routes); });
      $$("[data-dstop]").forEach(function (b) { on(b, "click", function () { return editDraftStop(draftStops.find(function (x) { return x.id === b.dataset.dstop; })); }); });
      $$("[data-veh-rotate]").forEach(function (b) { on(b, "click", function () { return rotateVehicle(vehicles.find(function (x) { return x.id === b.dataset.vehRotate; })); }); });
    });
  };
  function latOk(s) { var n = Number(s); return s !== "" && isFinite(n) && n >= -90 && n <= 90; }
  function lngOk(s) { var n = Number(s); return s !== "" && isFinite(n) && n >= -180 && n <= 180; }
  function editLot(l) {
    var d = l || { status: "open" };
    return openDialog({
      title: l ? "Edit lot " + l.name : "Add parking lot",
      body: '<div class="form">' + fld("f_name", "Name", "text", d.name, { required: true, wide: true }) + fld("f_lat", "Latitude", "text", d.lat, { attrs: ' inputmode="decimal"', hint: "e.g. 41.4775" }) +
        fld("f_lng", "Longitude", "text", d.lng, { attrs: ' inputmode="decimal"', hint: "e.g. -71.3362" }) + fld("f_cap", "Capacity (cars)", "number", d.capacity, { attrs: ' min="0" step="1"' }) +
        fld("f_status", "Status", "select", d.status, { options: LOT_STATUS }) + fld("f_note", "Note for guests", "text", d.note, { wide: true, attrs: ' maxlength="140"' }) + "</div>",
      buttons: [{ label: "Save lot", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) {
        if (!v(b, "f_name")) return "Enter a name.";
        if (!latOk(v(b, "f_lat")) || !lngOk(v(b, "f_lng"))) return "Enter a valid latitude and longitude.";
        if (!isInt(v(b, "f_cap"), 0)) return "Capacity must be a whole number.";
      },
      collect: function (b) { var o = { name: v(b, "f_name"), lat: Number(v(b, "f_lat")), lng: Number(v(b, "f_lng")), capacity: intOrNull(v(b, "f_cap")), status: v(b, "f_status"), note: v(b, "f_note") || null }; if (l) o.id = l.id; return o; }
    }).then(function (lot) { if (!lot) return; return rpc("ops", "admin_upsert_lot", { p_app: APP, p_lot: lot }).then(function () { toast("Lot saved"); return VIEWS.ops(); }); });
  }
  function editRoute(rt) {
    var d = rt || { color: "#003057", path: [], stops: [] };
    var path = (d.path || []).map(function (p) { return [p[0], p[1]]; });
    var stops = (d.stops || []).slice().sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); }).map(function (s) { return { id: s.id, name: s.name, lat: s.lat, lng: s.lng }; });
    var origStopIds = stops.filter(function (s) { return s.id; }).map(function (s) { return s.id; });
    function readRows(b) {
      // The "No points" / "No stops" placeholder rows have no inputs, so they are skipped.
      path = $$("#rpRows tr", b).filter(function (tr) { return $("[data-k=lat]", tr); }).map(function (tr) { return [$("[data-k=lat]", tr).value.trim(), $("[data-k=lng]", tr).value.trim()]; });
      stops = $$("#rsRows tr", b).filter(function (tr) { return $("[data-k=name]", tr); }).map(function (tr) { return { id: tr.dataset.id || undefined, name: $("[data-k=name]", tr).value.trim(), lat: $("[data-k=lat]", tr).value.trim(), lng: $("[data-k=lng]", tr).value.trim() }; });
    }
    function rows(b) {
      $("#rpRows", b).innerHTML = path.map(function (p, i) {
        return '<tr><td class="num">' + (i + 1) + '</td><td><label class="sr" for="rp_lat' + i + '">Point ' + (i + 1) + ' latitude</label><input id="rp_lat' + i + '" data-k="lat" type="text" inputmode="decimal" value="' + esc(p[0]) + '"></td>' +
          '<td><label class="sr" for="rp_lng' + i + '">Point ' + (i + 1) + ' longitude</label><input id="rp_lng' + i + '" data-k="lng" type="text" inputmode="decimal" value="' + esc(p[1]) + '"></td>' +
          '<td><div class="btns"><button type="button" class="btn ghost sm" data-up="' + i + '" aria-label="Move point ' + (i + 1) + ' up">Up</button><button type="button" class="btn ghost sm" data-rm-pt="' + i + '" aria-label="Remove point ' + (i + 1) + '">Remove</button></div></td></tr>';
      }).join("") || '<tr><td colspan="4" class="empty">No points. Add them in driving order.</td></tr>';
      $("#rsRows", b).innerHTML = stops.map(function (s, i) {
        return '<tr data-id="' + esc(s.id || "") + '"><td class="num">' + (i + 1) + '</td><td><label class="sr" for="rs_n' + i + '">Stop ' + (i + 1) + ' name</label><input id="rs_n' + i + '" data-k="name" type="text" value="' + esc(s.name) + '"></td>' +
          '<td><label class="sr" for="rs_a' + i + '">Stop ' + (i + 1) + ' latitude</label><input id="rs_a' + i + '" data-k="lat" type="text" inputmode="decimal" value="' + esc(s.lat) + '"></td>' +
          '<td><label class="sr" for="rs_o' + i + '">Stop ' + (i + 1) + ' longitude</label><input id="rs_o' + i + '" data-k="lng" type="text" inputmode="decimal" value="' + esc(s.lng) + '"></td>' +
          '<td><button type="button" class="btn ghost sm" data-rm-st="' + i + '" aria-label="Remove stop ' + (i + 1) + '">Remove</button></td></tr>';
      }).join("") || '<tr><td colspan="5" class="empty">No stops yet.</td></tr>';
      drawMap(b);
    }
    var map = null;
    // Leaflet is optional: only drawn if a page-level copy is present (vendor has none as of 2026-10-16).
    function drawMap(b) {
      if (!window.L) return;
      var el = $("#rMap", b); el.hidden = false;
      if (!map) { map = L.map(el).setView([41.48, -71.32], 13); L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "OpenStreetMap" }).addTo(map); map.on("click", function (e) { readRows(b); path.push([e.latlng.lat.toFixed(6), e.latlng.lng.toFixed(6)]); rows(b); }); }
      map.eachLayer(function (ly) { if (!(ly instanceof L.TileLayer)) map.removeLayer(ly); });
      var pts = path.filter(function (p) { return latOk(String(p[0])) && lngOk(String(p[1])); }).map(function (p) { return [Number(p[0]), Number(p[1])]; });
      if (pts.length) { L.polyline(pts, { color: $("#f_color", b).value }).addTo(map); map.fitBounds(pts); }
      stops.forEach(function (s) { if (latOk(String(s.lat)) && lngOk(String(s.lng))) L.circleMarker([Number(s.lat), Number(s.lng)], { radius: 6 }).bindTooltip(s.name || "").addTo(map); });
    }
    return openDialog({
      title: rt ? "Edit route " + rt.name : "Add trolley route", wide: true,
      body: '<div class="form">' + fld("f_name", "Route name", "text", d.name, { required: true }) + fld("f_color", "Colour on the map", "color", d.color || "#003057") +
        fld("f_head", "Every (minutes)", "number", d.headway_min, { attrs: ' min="1" max="240" step="1"' }) + fld("f_runs", "Runs", "text", d.runs, { hint: "e.g. Sat and Sun, 9:00 AM to 5:00 PM" }) + "</div>" +
        '<div id="rMap" style="height:300px;border-radius:10px" hidden></div>' +
        '<h3>Path</h3><p class="hint">Points in driving order. Paste lines of "latitude, longitude" to replace the list.</p><div class="tablewrap"><table><thead><tr><th scope="col" class="num">#</th><th scope="col">Latitude</th><th scope="col">Longitude</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody id="rpRows"></tbody></table></div>' +
        '<div class="btns"><button type="button" class="btn ghost sm" id="rpAdd">Add point</button></div>' + fld("rpPaste", "Paste points", "textarea", "") + '<div class="btns"><button type="button" class="btn ghost sm" id="rpUse">Use pasted points</button></div>' +
        '<h3>Stops</h3><div class="tablewrap"><table><thead><tr><th scope="col" class="num">#</th><th scope="col">Name</th><th scope="col">Latitude</th><th scope="col">Longitude</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody id="rsRows"></tbody></table></div>' +
        '<div class="btns"><button type="button" class="btn ghost sm" id="rsAdd">Add stop</button></div>',
      buttons: [{ label: "Save route", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      onOpen: function (b) {
        rows(b);
        b.addEventListener("click", function (e) {
          var t = e.target.closest("button"); if (!t) return;
          readRows(b);
          if (t.id === "rpAdd") path.push(["", ""]);
          else if (t.id === "rsAdd") stops.push({ name: "", lat: "", lng: "" });
          else if (t.id === "rpUse") {
            var pts = $("#rpPaste", b).value.split(/\r?\n/).map(function (l) { return l.split(/[,\s]+/).filter(Boolean); }).filter(function (p) { return p.length >= 2; }).map(function (p) { return [p[0], p[1]]; });
            if (pts.length) { path = pts; $("#rpPaste", b).value = ""; }
          } else if (t.dataset.up) { var i = Number(t.dataset.up); if (i > 0) { var x = path[i - 1]; path[i - 1] = path[i]; path[i] = x; } }
          else if (t.dataset.rmPt) path.splice(Number(t.dataset.rmPt), 1);
          else if (t.dataset.rmSt) stops.splice(Number(t.dataset.rmSt), 1);
          else return;
          rows(b);
        });
      },
      validate: function (b) {
        readRows(b);
        if (!v(b, "f_name")) return "Enter a route name.";
        if (!isInt(v(b, "f_head"), 1, 240)) return "Every (minutes) must be a whole number from 1 to 240.";
        if (path.length < 2) return "Add at least two path points.";
        var bad = path.findIndex(function (p) { return !latOk(String(p[0])) || !lngOk(String(p[1])); });
        if (bad >= 0) return "Path point " + (bad + 1) + " needs a valid latitude and longitude.";
        var bs = stops.findIndex(function (s) { return !s.name || !latOk(String(s.lat)) || !lngOk(String(s.lng)); });
        if (bs >= 0) return "Stop " + (bs + 1) + " needs a name, latitude and longitude.";
      },
      collect: function (b) {
        var o = { name: v(b, "f_name"), color: v(b, "f_color"), headway_min: intOrNull(v(b, "f_head")), runs: v(b, "f_runs") || null, path: path.map(function (p) { return [Number(p[0]), Number(p[1])]; }) };
        if (rt) o.id = rt.id; return o;
      }
    }).then(function (route) {
      if (!route) return;
      var keep = stops.filter(function (s) { return s.id; }).map(function (s) { return s.id; });
      var removed = origStopIds.filter(function (id) { return keep.indexOf(id) < 0; });
      var step = removed.length ? confirmAction({ title: "Remove " + removed.length + " stop" + (removed.length === 1 ? "" : "s") + "?", reason: false, danger: true, confirmLabel: "Save and remove",
        message: "Guests will no longer see " + (removed.length === 1 ? "that stop" : "those stops") + " on the trolley map." }) : Promise.resolve(true);
      return step.then(function (ok) {
        if (!ok) return;
        return rpc("ops", "admin_upsert_route", { p_app: APP, p_route: route }).then(function (saved) {
          var routeId = (saved && saved.id) || route.id;
          var calls = stops.map(function (s, i) { var st = { route_id: routeId, name: s.name, lat: Number(s.lat), lng: Number(s.lng), seq: i + 1 }; if (s.id) st.id = s.id; return function () { return rpc("ops", "admin_upsert_stop", { p_stop: st }); }; })
            .concat(removed.map(function (id) { return function () { return rpc("ops", "admin_upsert_stop", { p_stop: { id: id, _delete: true } }); }; }));
          return calls.reduce(function (p, fn) { return p.then(fn); }, Promise.resolve()).then(function () { toast("Route saved"); return VIEWS.ops(); });
        });
      });
    });
  }
  /* The tracker token is returned once by the server (only its hash is stored) and is never kept in page state. */
  /* 2026-10-23 DRIVER TRACKER: the driver link is <site>/track/#v=<vehicle id>&t=<token>. The hash never reaches a server
     (the track page moves it into sessionStorage and clears it), and the QR lets the driver's phone open it with one scan. */
  function trackerLink(vehicleId, token) {
    return new URL("../track/", location.href).href + "#v=" + encodeURIComponent(vehicleId) + "&t=" + encodeURIComponent(token);
  }
  var passLib = null;
  function loadPassLib() {   // shared/pass.js holds the QR helper (renderQR over the vendored qrcode-generator)
    if (window.AudrainPass) return Promise.resolve(window.AudrainPass);
    if (!passLib) passLib = new Promise(function (res, rej) {
      var s = document.createElement("script"); s.src = "../shared/pass.js"; s.async = true;
      s.onload = function () { window.AudrainPass ? res(window.AudrainPass) : rej(new Error("QR helper missing")); };
      s.onerror = function () { passLib = null; rej(new Error("QR helper failed to load")); };
      document.head.appendChild(s);
    });
    return passLib;
  }
  function copyFrom(b, btnId, boxId, outId, text, what) {
    $("#" + btnId, b).addEventListener("click", function () {
      var out = $("#" + outId, b), done = function () { out.textContent = what + " copied"; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { out.textContent = "Copy failed. Select the " + what.toLowerCase() + " and copy it by hand."; });
      else { var r = document.createRange(); r.selectNodeContents($("#" + boxId, b)); getSelection().removeAllRanges(); getSelection().addRange(r); out.textContent = "Selected. Press Ctrl+C to copy."; }
    });
  }
  function showToken(name, token, vehicleId, kind) {
    var link = vehicleId ? trackerLink(vehicleId, token) : null, gps = kind === "gps_device";
    var linkPart = link ? '<div class="trkbox"><div class="trkqr" id="trkQr" aria-live="polite"><span class="hint">Drawing QR...</span></div><div class="trkside">' +
        '<p class="hint"><b>Driver phone:</b> scan this QR with the phone that rides on the trolley, then tap Start. The link opens the tracker page; the key is not kept in the address bar.</p>' +
        '<div class="tokenbox" id="linkVal">' + esc(link) + '</div><div class="btns"><button type="button" class="btn" id="linkCopy">Copy link</button><span id="linkCopied" role="status" class="hint"></span></div></div></div>' : "";
    var tokenPart = '<p class="hint">' + (gps ? "<b>GPS device:</b> load the vehicle id and token, and POST positions to " + esc((window.SB_CONFIG && window.SB_CONFIG.url || "") + "/functions/v1/ops-position") + "." : "Token on its own (for a GPS device):") + "</p>" +
        (vehicleId ? '<div class="hint">Vehicle id <span class="mono">' + esc(vehicleId) + "</span></div>" : "") +
        '<div class="tokenbox" id="tokenVal">' + esc(token) + '</div><div class="btns"><button type="button" class="btn ghost" id="tokenCopy">Copy token</button><span id="tokenCopied" role="status" class="hint"></span></div>';
    return openDialog({
      title: "Tracker for " + name,
      wide: !!link,
      body: '<div class="notice warn" role="alert"><b>Save this now. The token' + (link ? " and the driver link are" : " is") + ' shown only once</b> and cannot be looked up again. Anyone with it can move this vehicle on the guest map, so send it only to the driver or load it into the GPS device. Lost it? Issue a new token.</div>' +
        (gps ? tokenPart + linkPart : linkPart + tokenPart),
      buttons: [{ label: "I have saved it", value: "cancel", cls: "ghost" }],
      focusButton: true,
      onOpen: function (b) {
        copyFrom(b, "tokenCopy", "tokenVal", "tokenCopied", token, "Token");
        if (!link) return;
        copyFrom(b, "linkCopy", "linkVal", "linkCopied", link, "Link");
        loadPassLib().then(function (P) {
          var box = $("#trkQr", b); if (!box) return;   // dialog already closed
          return P.renderQR(box, link, { size: 220, ecc: "M", label: "QR code of the driver link for " + name }).then(function (c) { c.dataset.text = link; });
        }).catch(function () { var box = $("#trkQr", b); if (box) box.innerHTML = '<span class="hint">The QR could not be drawn. Copy the link and send it to the driver instead.</span>'; });
      }
    }).then(function () { $("#dlgBody").innerHTML = ""; token = null; link = null; });
  }
  function addVehicle(routes) {
    return openDialog({
      title: "Add vehicle",
      body: '<div class="form">' + fld("f_name", "Name", "text", "", { required: true, hint: "e.g. Trolley 3" }) +
        fld("f_route", "Route", "select", "", { options: [["", "No route yet"]].concat(routes.map(function (r) { return [r.id, r.name]; })) }) +
        fld("f_kind", "Tracker", "select", "driver_phone", { options: [["driver_phone", "Driver's phone"], ["gps_device", "GPS device"]] }) + "</div>",
      buttons: [{ label: "Create vehicle", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!v(b, "f_name")) return "Enter a name."; },
      collect: function (b) { return { name: v(b, "f_name"), route_id: v(b, "f_route") || null, tracker_kind: v(b, "f_kind") }; }
    }).then(function (vh) {
      if (!vh) return;
      return rpc("ops", "admin_upsert_vehicle", { p_app: APP, p_vehicle: vh }).then(function (res) {
        var token = res && res.tracker_token;
        return (token ? showToken(vh.name, token, res.id, res.tracker_kind || vh.tracker_kind) : Promise.resolve(toast("Vehicle saved"))).then(function () { return VIEWS.ops(); });
      });
    });
  }
  function rotateVehicle(vh) {
    return confirmAction({ title: "Issue a new token for " + vh.name + "?", danger: true, confirmLabel: "Issue new token",
      message: "The current token stops working straight away. The driver's phone or GPS device must be given the new token before it reports again." })
      .then(function (reason) {
        if (!reason) return;
        return rpc("ops", "admin_upsert_vehicle", { p_app: APP, p_vehicle: { id: vh.id, rotate_token: true, _reason: reason } }).then(function (res) {
          return res && res.tracker_token ? showToken(vh.name, res.tracker_token, res.id || vh.id, res.tracker_kind || vh.tracker_kind) : toast("Token reset");
        });
      });
  }

  // ===================================================================================== 7. Exports
  /* Column order is what finance reconciles against Stripe: payment ref and GL code on every money row. */
  var EXPORTS = {
    orders: { label: "Orders", cols: [["order_id", "order_id"], ["created_at", "created_at"], ["status", "status"], ["channel", "channel"], ["buyer_name", "buyer_name"], ["buyer_email", "buyer_email"],
      ["subtotal", "subtotal_cents", "$"], ["discount", "discount_cents", "$"], ["tax", "tax_cents", "$"], ["fees", "fees_cents", "$"], ["total", "total_cents", "$"], ["refunded", "refunded_cents", "$"],
      ["payment_method", "payment_method"], ["stripe_payment_ref", function (r) { return r.stripe_payment_intent || r.payment_ref; }], ["gl_codes", function (r) { return Array.isArray(r.gl_codes) ? r.gl_codes.join(";") : r.gl_codes; }],
      ["promo_code", "promo_code"], ["utm_campaign", "utm_campaign"], ["entity", "entity"]] },
    tickets: { label: "Tickets", cols: [["ticket_id", "ticket_id"], ["serial", "serial"], ["pass_serial", "pass_serial"], ["order_id", "order_id"], ["event", "event"], ["ticket_type", "ticket_type"], ["kind", "kind"],
      ["gl_code", "gl_code"], ["status", "status"], ["is_comp", "is_comp"], ["unit_price", "unit_cents", "$"], ["tax", "tax_cents", "$"], ["holder_name", "holder_name"], ["buyer_email", "buyer_email"],
      ["issued_at", "issued_at"], ["stripe_payment_ref", function (r) { return r.stripe_payment_intent || r.payment_ref; }], ["came_in", "came_in"]] },
    comps: { label: "Comps", cols: [["comp_id", "comp_id"], ["created_at", "created_at"], ["issued_by", "issued_by_email"], ["recipient_email", "recipient_email"], ["recipient_name", "recipient_name"],
      ["reason_code", "reason_code"], ["note", "note"], ["pool", "pool"], ["event", "event"], ["ticket_type", "ticket_type"], ["gl_code", "gl_code"], ["face_value", "face_value_cents", "$"],
      ["serial", "serial"], ["status", "status"], ["came_in", "came_in"], ["stripe_payment_ref", function () { return ""; }]] },
    scans: { label: "Scans", cols: [["scan_id", "scan_id"], ["scanned_at", "scanned_at"], ["device_time", "device_time"], ["synced_at", "synced_at"], ["gate", "gate"], ["zone", "zone"], ["serial", "serial"],
      ["event", "event"], ["ticket_type", "ticket_type"], ["gl_code", "gl_code"], ["result", "result"], ["method", "method"], ["offline", "offline"], ["device", "device"], ["scanned_by", "scanned_by_email"],
      ["order_id", "order_id"], ["stripe_payment_ref", function (r) { return r.stripe_payment_intent || r.payment_ref; }]] }
  };
  function csvCell(val) {
    if (val == null) return "";
    var s = typeof val === "object" ? JSON.stringify(val) : String(val);
    if (typeof val === "string" && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;   // stop spreadsheet formulas
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCSV(cols, rows) {
    return "﻿" + [cols.map(function (c) { return c[0]; }).join(",")].concat(rows.map(function (r) {
      return cols.map(function (c) { var x = typeof c[1] === "function" ? c[1](r) : r[c[1]]; if (c[2] === "$" && x != null && x !== "") x = dollars(x); return csvCell(x); }).join(",");
    })).join("\r\n") + "\r\n";
  }
  function download(name, text) {
    var url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    var a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  VIEWS.exports = function () {
    var from = store.get("adm.xFrom", ""), to = store.get("adm.xTo", "");
    main.innerHTML = '<div class="view"><h1>Exports</h1><p>CSV files for finance reconciliation. Amounts are in dollars. Every file carries the Stripe payment reference and GL code columns. Dates filter on when the order, ticket, comp or scan was created (Eastern).</p>' +
      '<div class="panel"><div class="btns">' + '<div class="field"><label for="xFrom">From</label><input type="date" id="xFrom" value="' + esc(from) + '"></div><div class="field"><label for="xTo">To</label><input type="date" id="xTo" value="' + esc(to) + '"></div></div>' +
      '<div class="btns" style="margin-top:14px">' + Object.keys(EXPORTS).map(function (k) { return '<button type="button" class="btn" data-export="' + k + '">Download ' + EXPORTS[k].label.toLowerCase() + " CSV</button>"; }).join("") + "</div>" +
      '<p id="xNote" role="status" class="hint" style="margin-top:10px"></p></div>' +
      '<div class="notice">Exports contain guest names and emails. Keep downloaded files in the finance shared folder only and delete local copies after reconciling.</div></div>';
    $$("[data-export]").forEach(function (b) {
      on(b, "click", function () {
        var kind = b.dataset.export, f = $("#xFrom").value, t = $("#xTo").value;
        store.set("adm.xFrom", f); store.set("adm.xTo", t);
        if (f && t && t < f) { $("#xNote").textContent = "The To date must be on or after the From date."; return; }
        $("#xNote").textContent = "Preparing " + EXPORTS[kind].label.toLowerCase() + "...";
        return rpc("tix", "admin_export", { p_app: APP, p_kind: kind, p_from: dayStart(f), p_to: dayAfter(t) }).then(function (rows) {
          rows = rows || [];
          download("concours-" + kind + "-" + (f || "start") + "-to-" + (t || todayStr()) + ".csv", toCSV(EXPORTS[kind].cols, rows));
          $("#xNote").textContent = EXPORTS[kind].label + ": " + rows.length + " row" + (rows.length === 1 ? "" : "s") + " downloaded.";
        });
      });
    });
  };

  // ===================================================================================== 8. Audit
  var AUDIT_KINDS = [["", "Everything"], ["comp", "Comps"], ["refund", "Refunds"], ["apply", "Tickets applied"], ["move", "Moves"], ["remove", "Removals"], ["unlock_phone", "Phone unlocks"], ["revoke", "Pass revocations"], ["catalog", "Catalogue and promo changes"], ["vehicle_token", "Vehicle tokens"]];
  VIEWS.audit = function () {
    main.innerHTML = '<div class="view"><div class="head"><h1>Audit log</h1><button type="button" class="btn ghost" id="auCsv">Download CSV</button></div>' +
      '<form id="auForm" class="btns">' + '<div class="field"><label for="auKind">Show</label><select id="auKind">' + AUDIT_KINDS.map(function (k) { return '<option value="' + k[0] + '">' + k[1] + "</option>"; }).join("") + "</select></div>" +
      '<div class="field" style="flex:1;min-width:220px"><label for="auQ">Filter</label><input type="search" id="auQ" placeholder="Person, guest, serial or reason"></div></form><div id="auList"><p class="muted">Loading...</p></div></div>';
    var rows = [];
    function norm(r) {   // admin_audit rows; comp_report rows as a fallback until BACKEND merges admin_audit
      return { at: r.at || r.created_at, kind: r.kind, by: r.by_email || r.by_user || "-", target: r.target || r.recipient || "-", reason: r.reason || "", serial: r.serial || "", amount_cents: r.amount_cents, details: r.details };
    }
    function paint() {
      var k = $("#auKind").value, q = $("#auQ").value.trim().toLowerCase();
      var list = rows.filter(function (r) { return (!k || r.kind === k || (k === "catalog" && /^(event|ticket_type|promo|pool)/.test(r.kind))) && (!q || [r.by, r.target, r.serial, r.reason].join(" ").toLowerCase().indexOf(q) >= 0); });
      $("#auList").innerHTML = '<p class="hint" role="status">' + list.length + " of " + rows.length + ' entries</p><div class="tablewrap"><table><thead><tr><th scope="col">When</th><th scope="col">What</th><th scope="col">Who</th><th scope="col">For</th><th scope="col">Why</th><th scope="col">Ticket or pass</th><th scope="col" class="num">Amount</th></tr></thead><tbody>' +
        (list.length ? list.map(function (r) { return "<tr><td>" + fmtDT(r.at) + "</td><td>" + pill(String(r.kind || "").replace(/_/g, " ")) + "</td><td>" + esc(r.by) + "</td><td>" + esc(r.target) + "</td><td>" + esc(r.reason) + '</td><td class="mono">' + esc(r.serial || "-") + '</td><td class="num">' + (r.amount_cents != null ? money(r.amount_cents) : "") + "</td></tr>"; }).join("") : emptyRow(7, "Nothing logged yet.")) +
        "</tbody></table></div>";
      return list;
    }
    $("#auKind").addEventListener("change", paint);
    $("#auQ").addEventListener("input", paint);
    $("#auForm").addEventListener("submit", function (e) { e.preventDefault(); });
    on("auCsv", "click", function () {
      download("concours-audit-" + todayStr() + ".csv", toCSV([["at", "at"], ["kind", "kind"], ["by", "by"], ["for", "target"], ["reason", "reason"], ["serial", "serial"], ["amount", "amount_cents", "$"], ["details", "details"]], paint()));
    });
    return rpc("tix", "admin_audit", { p_app: APP, p_limit: 1000 }).catch(function (e) {
      if (!/could not find the function|does not exist|PGRST202/i.test(e.message + " " + JSON.stringify(e.raw || {}))) throw e;
      return sel("tix", "comp_report", function (q) { return q.eq("app", APP).order("created_at", { ascending: false }).limit(1000); });
    }).then(function (r) { rows = (r || []).map(norm); paint(); }).catch(function (e) { $("#auList").innerHTML = errBlock(e); });
  };

  // ===================================================================================== 8b. Privacy and data (backend/19, draft for counsel)
  VIEWS.privacy = function () {
    main.innerHTML = '<div class="view"><h1>Privacy and data</h1>' +
      '<div class="notice">First draft for counsel review. Retention periods are placeholders until marked approved. The report below only counts what a clean-up would change; nothing is deleted from this page.</div>' +
      '<div class="panel"><h2>Data-subject export</h2><p class="hint">Everything held for one email address: orders, tickets, passes, marketing preferences, app contacts, reads, entrant data. Admins only; each export is written to the audit log.</p>' +
      '<form id="pvForm" class="btns"><div class="field" style="flex:1;min-width:220px"><label for="pvEmail">Email address</label><input type="email" id="pvEmail" required autocomplete="off"></div>' +
      '<div class="field" style="flex:1;min-width:220px"><label for="pvReason">Reason (logged)</label><input type="text" id="pvReason" required minlength="3" placeholder="e.g. access request received 2026-11-24"></div>' +
      '<button type="submit" class="btn">Export (JSON)</button></form><p id="pvNote" role="status" class="hint"></p></div>' +
      '<div class="panel"><div class="head"><h2>Retention</h2><button type="button" class="btn" id="pvRun">Run dry-run report</button></div><div id="pvPol"><p class="muted">Loading...</p></div><h3>Reports</h3><div id="pvRep"><p class="muted">Loading...</p></div></div>' +
      '<div class="panel"><h2>Account deletion requests</h2><p class="hint">Identifiers are hashed; no email is stored here.</p><div id="pvDel"><p class="muted">Loading...</p></div></div></div>';
    function tbl(head, rows) { return '<div class="tablewrap"><table><thead><tr>' + head.map(function (h) { return '<th scope="col">' + esc(h) + "</th>"; }).join("") + "</tr></thead><tbody>" + (rows.length ? rows.join("") : emptyRow(head.length, "Nothing yet.")) + "</tbody></table></div>"; }
    function loadPol() {
      return rpc("tix", "admin_retention_policies", { p_app: APP }).then(function (r) {
        $("#pvPol").innerHTML = tbl(["Data class", "Days", "Action", "Status", "Notes"], (r || []).map(function (p) {
          return "<tr><td>" + esc(p.label) + '<div class="hint">' + esc(p.data_held) + "</div></td><td>" + (p.retention_days == null ? "-" : n0(p.retention_days)) + "</td><td>" + esc(p.action) + "</td><td>" + pill(p.status, p.status === "approved" ? "ok" : "warn") + "</td><td>" + esc(p.notes || "") + "</td></tr>";
        }));
      }).catch(function (e) { $("#pvPol").innerHTML = errBlock(e); });
    }
    function loadRep() {
      return rpc("tix", "admin_retention_reports", { p_app: APP, p_limit: 10 }).then(function (r) {
        $("#pvRep").innerHTML = tbl(["Run", "Mode", "Would change (rows per class)"], (r || []).map(function (x) {
          var s = x.summary || {}, bits = Object.keys(s).map(function (k) { return esc(k.replace(/_/g, " ")) + ": <b>" + n0(s[k].rows) + "</b>"; });
          return "<tr><td>" + fmtDT(x.run_at) + "</td><td>" + pill(String(x.mode).replace("_", " ")) + "</td><td>" + bits.join("<br>") + "</td></tr>";
        }));
      }).catch(function (e) { $("#pvRep").innerHTML = errBlock(e); });
    }
    function loadDel() {
      return rpc("tix", "admin_deletion_log", { p_app: APP, p_limit: 50 }).then(function (r) {
        $("#pvDel").innerHTML = tbl(["When", "Source", "User ref", "Result"], (r || []).map(function (x) {
          return "<tr><td>" + fmtDT(x.at) + "</td><td>" + esc(x.source) + '</td><td class="mono">' + esc(x.user_ref) + '</td><td class="mono">' + esc(JSON.stringify(x.result)) + "</td></tr>";
        }));
      }).catch(function (e) { $("#pvDel").innerHTML = errBlock(e); });
    }
    on("pvForm", "submit", function (e) {
      e.preventDefault();
      var email = $("#pvEmail").value.trim(), reason = $("#pvReason").value.trim();
      $("#pvNote").textContent = "Preparing export...";
      return rpc("tix", "admin_export_subject", { p_app: APP, p_email: email, p_reason: reason }).then(function (d) {
        var url = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" }));
        var a = document.createElement("a"); a.href = url; a.download = "data-export-" + todayStr() + ".json"; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
        $("#pvNote").textContent = "Downloaded: " + (d.orders || []).length + " orders, " + (d.tickets || []).length + " tickets, " + (d.passes || []).length + " passes, " + (d.marketing_prefs || []).length + " marketing rows. Keep the file in a restricted folder and delete it after release.";
      }).catch(function (err) { $("#pvNote").textContent = (err && err.message) || "Export failed."; });
    });
    on("pvRun", "click", function () {
      return rpc("tix", "retention_sweep_report", { p_app: APP }).then(function () { toast("Dry-run report written. Nothing was changed."); return loadRep(); }).catch(function (e) { toast((e && e.message) || "Failed"); });
    });
    return Promise.all([loadPol(), loadRep(), loadDel()]);
  };

  // ===================================================================================== 9. Curtis call additions (2026-10-22)
  /* Spec: audrain-apps/docs/2027-CURTIS-CALL-2026-10-22.md sections 1-4 and 6. Everything here calls RPCs from backend
     file 09, which may not be deployed yet. PostgREST answers PGRST202 (no such function), PGRST205 / 42P01 (no such
     table) or PGRST106 (schema not exposed); those turn into a plain "not switched on" notice instead of an error. */
  var NOT_ON = "Not switched on yet - needs the 09 back-end file.";
  function isMissing(e) {
    var raw = (e && e.raw) || {};
    return /^(PGRST202|PGRST205|PGRST106|42P01|42883|3F000)$/.test(String(raw.code || "")) || raw.status === 404 ||
      /could not find the (function|table)|does not exist|schema must be one of/i.test((e && e.message) || "");
  }
  function soft(e) { if (isMissing(e)) { var x = new Error(NOT_ON); x.notOn = true; x.raw = e.raw; throw x; } throw e; }
  function rpc9(schema, fn, args) { return rpc(schema, fn, args).catch(soft); }
  function sel9(schema, table, build) { return sel(schema, table, build).catch(soft); }
  function notOn(what) { return '<div class="notice" role="status">' + (what ? "<b>" + esc(what) + ":</b> " : "") + esc(NOT_ON) + "</div>"; }
  function fail9(el, what) { return function (e) { if (!e.notOn) console.warn(e); el.innerHTML = e.notOn ? notOn(what) : errBlock(e); }; }
  // Sponsors for pickers; null (not an error) while tix.sponsors does not exist.
  function loadSponsors() { return sel9("tix", "sponsors", function (q) { return q.eq("app", APP).order("name"); }).catch(function (e) { if (e.notOn) return null; throw e; }); }

  // The working year: after mid-October the next year's show is the one being sold.
  function defaultYear() { var d = new Date(); return d.getMonth() > 9 || (d.getMonth() === 9 && d.getDate() >= 15) ? d.getFullYear() + 1 : d.getFullYear(); }
  function curYear() { var y = Number(store.get("adm.year", 0)); return y >= 2025 && y <= 2100 ? y : defaultYear(); }
  function yearSelect(id, y) {
    var out = "", top = defaultYear() + 1;
    for (var x = top; x >= 2025; x--) out += '<option value="' + x + '"' + (x === y ? " selected" : "") + ">" + x + "</option>";
    return '<div class="field"><label for="' + id + '">Year</label><select id="' + id + '">' + out + "</select></div>";
  }
  function bindYear(id, reload) { $("#" + id).addEventListener("change", function () { store.set("adm.year", Number($("#" + id).value)); reload(); }); }
  // A calendar day ('YYYY-MM-DD', already an Eastern date from the server) shown without a time-zone shift.
  function fmtDay(s, o) { if (!s) return "-"; var p = String(s).slice(0, 10).split("-"); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2], 12)).toLocaleDateString("en-US", Object.assign({ timeZone: "UTC", month: "short", day: "numeric" }, o || {})); }
  function roasFmt(r) { return r == null || isNaN(r) ? "-" : Number(r).toFixed(2) + "x"; }
  // Bar for a returned fraction (sell-through, show rate); the number shown is the returned one.
  function fracMeter(f, label) {
    if (f == null || isNaN(f)) return '<span class="muted">-</span>';
    var p = Math.max(0, Math.min(100, Number(f) * 100));
    return '<div class="barrow"><div class="meter' + (f > 1 ? " over" : "") + '" role="img" aria-label="' + esc(label || "") + " " + pct(f) + '"><i style="width:' + p + '%"></i></div><span class="mono">' + pct(f) + "</span></div>";
  }
  function table(cols, rows, empty) {
    return '<div class="tablewrap"><table><thead><tr>' + cols.map(function (c) { return '<th scope="col"' + (c[2] ? ' class="num"' : "") + ">" + esc(c[0]) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      (rows.length ? rows.map(function (r) { return "<tr>" + cols.map(function (c) { return "<td" + (c[2] ? ' class="num"' : "") + ">" + c[1](r) + "</td>"; }).join("") + "</tr>"; }).join("") : emptyRow(cols.length, empty)) + "</tbody></table></div>";
  }

  /* Inline SVG charts, no library. One y axis per chart (every series is dollars, or every series is tickets).
     spec: {rows, title, unit '$'|'n', label(row) -> x label, readout(row) -> text, empty,
            series:[{key, name, kind 'bar'|'line', cls 's1'|'s2', dash}]}.
     Hover, tap, or focus and the arrow keys move a highlight and the readout line; a table view sits under each chart. */
  var chartRO = window.ResizeObserver ? new ResizeObserver(function (es) { es.forEach(function (e) { var el = e.target; if (el._draw && el.isConnected && Math.abs(el.clientWidth - (el._w || 0)) > 8) el._draw(); }); }) : null;
  function niceMax(m) { if (!(m > 0)) return 1; var p = Math.pow(10, Math.floor(Math.log10(m))), f = m / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }
  function compact(v, unit) {
    if (v == null) return "-";
    if (unit === "n") return Math.abs(v) >= 1e3 ? (v / 1e3).toFixed(v >= 1e4 ? 0 : 1) + "K" : String(Math.round(v));
    var d = Number(v) / 100, a = Math.abs(d);
    return a >= 1e6 ? "$" + (d / 1e6).toFixed(a >= 1e7 ? 0 : 1) + "M" : a >= 1e3 ? "$" + (d / 1e3).toFixed(a >= 1e4 ? 0 : 1) + "K" : "$" + d.toFixed(0);
  }
  function roundTop(x, y, w, h) { var r = Math.min(4, w / 2, h); return "M" + x + "," + (y + h) + "V" + (y + r) + "Q" + x + "," + y + " " + (x + r) + "," + y + "H" + (x + w - r) + "Q" + (x + w) + "," + y + " " + (x + w) + "," + (y + r) + "V" + (y + h) + "Z"; }
  function drawChart(el, spec) {
    var rows = spec.rows || [];
    if (!rows.length) { el._draw = null; el.innerHTML = '<p class="empty">' + esc(spec.empty || "No data yet.") + "</p>"; return; }
    el._draw = function () {
      var W = Math.max(280, el.clientWidth || 640), H = 240, L = 52, R = 14, T = 12, B = 28, pw = W - L - R, ph = H - T - B, n = rows.length, step = pw / n;
      el._w = el.clientWidth;
      var max = 0;
      rows.forEach(function (r) { spec.series.forEach(function (s) { if (r[s.key] != null && Number(r[s.key]) > max) max = Number(r[s.key]); }); });
      max = niceMax(max);
      var y = function (val) { return T + ph - ph * Number(val) / max; }, cx = function (i) { return L + step * (i + 0.5); };
      var g = "", t, every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(pw / 74))));
      for (t = 0; t <= 4; t++) { var ty = y(max * t / 4).toFixed(1); g += '<line class="gl' + (t ? "" : " base") + '" x1="' + L + '" x2="' + (W - R) + '" y1="' + ty + '" y2="' + ty + '"/><text class="tick" x="' + (L - 6) + '" y="' + (+ty + 4) + '" text-anchor="end">' + esc(compact(max * t / 4, spec.unit)) + "</text>"; }
      rows.forEach(function (r, i) { if ((n - 1 - i) % every === 0) g += '<text class="tick" x="' + cx(i).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(spec.label(r)) + "</text>"; });
      var bars = spec.series.filter(function (s) { return s.kind === "bar"; }), gap = 2;
      var bw = Math.max(1, Math.min(28, (step * 0.72 - gap * (bars.length - 1)) / Math.max(1, bars.length)));
      bars.forEach(function (s, j) {
        rows.forEach(function (r, i) {
          var val = Number(r[s.key]); if (r[s.key] == null || !(val > 0)) return;
          var x = cx(i) - (bw * bars.length + gap * (bars.length - 1)) / 2 + j * (bw + gap);
          g += '<path class="bar ' + s.cls + '" d="' + roundTop(+x.toFixed(1), +y(val).toFixed(1), +bw.toFixed(1), +(ph * val / max).toFixed(1)) + '"/>';
        });
      });
      spec.series.filter(function (s) { return s.kind === "line"; }).forEach(function (s) {
        var d = "", pen = false, dots = "";
        rows.forEach(function (r, i) {
          if (r[s.key] == null) { pen = false; return; }
          d += (pen ? "L" : "M") + cx(i).toFixed(1) + "," + y(r[s.key]).toFixed(1); pen = true;
          if (n <= 40) dots += '<circle class="dot ' + s.cls + '" cx="' + cx(i).toFixed(1) + '" cy="' + y(r[s.key]).toFixed(1) + '" r="4"/>';
        });
        g += '<path class="ln ' + s.cls + (s.dash ? " dash" : "") + '" d="' + d + '"/>' + dots;
      });
      el.innerHTML = (spec.series.length > 1 ? '<div class="legend" aria-hidden="true">' + spec.series.map(function (s) { return '<span><i class="sw ' + s.cls + (s.kind === "line" ? " ln" : "") + (s.dash ? " dash" : "") + '"></i>' + esc(s.name) + "</span>"; }).join("") + "</div>" : "") +
        '<p class="readout" aria-live="polite">' + esc(spec.hint || "Point at, tap or arrow through the chart to read each value.") + "</p>" +
        '<svg class="chart" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '" tabindex="0" role="img" aria-label="' + esc(spec.title + ". " + n + " points. Use the left and right arrow keys to read each one; the table below has every value.") + '">' +
        '<rect class="hl" x="0" y="' + T + '" width="' + step.toFixed(1) + '" height="' + ph + '" visibility="hidden"/><g aria-hidden="true">' + g + "</g></svg>";
      var svg = $("svg", el), hl = $(".hl", el), out = $(".readout", el), cur = -1;
      function set(i) { cur = Math.max(0, Math.min(n - 1, i)); hl.setAttribute("x", (L + step * cur).toFixed(1)); hl.setAttribute("visibility", "visible"); out.textContent = spec.readout(rows[cur]); }
      function at(e) { var b = svg.getBoundingClientRect(), i = Math.floor((e.clientX - b.left - L) / step); if (i >= 0 && i < n) set(i); }
      svg.addEventListener("pointermove", at);
      svg.addEventListener("pointerdown", at);
      svg.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse" && document.activeElement !== svg) hl.setAttribute("visibility", "hidden"); });
      svg.addEventListener("focus", function () { set(cur < 0 ? n - 1 : cur); });
      svg.addEventListener("blur", function () { hl.setAttribute("visibility", "hidden"); });
      svg.addEventListener("keydown", function (e) {
        var k = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 }[e.key];
        if (k) { e.preventDefault(); set(cur + k); } else if (e.key === "Home") { e.preventDefault(); set(0); } else if (e.key === "End") { e.preventDefault(); set(n - 1); }
      });
    };
    el._draw();
    if (chartRO) chartRO.observe(el);
  }
  function tableView(label, html) { return '<details class="tview"><summary>' + esc(label) + "</summary>" + html + "</details>"; }

  // ===================================================================================== 10. Dashboard (analytics.admin_dashboard)
  /* The season view for Michael and Curtis. Every number is shown exactly as the RPC returns it; the page only formats
     cents as dollars and works out a row's share of a total the RPC returned. */
  VIEWS.dashboard = function () {
    var year = curYear();
    main.innerHTML = '<div class="view"><div class="head"><div><h1>Dashboard</h1><div class="muted" id="dbAsOf"></div></div><div class="btns">' + yearSelect("dbYear", year) +
      '<button type="button" class="btn ghost" id="dbRefresh" style="align-self:flex-end">Refresh</button></div></div><div id="dbBody"><p class="muted" role="status">Loading...</p></div></div>';
    function load() {
      return Promise.all([rpc9("analytics", "admin_dashboard", { p_app: APP, p_year: Number($("#dbYear").value) }),
        rpc12("analytics", "admin_net_history", { p_app: APP }).catch(function (e) { if (!e.notOn) console.warn(e); return null; })])
        .then(function (r) { renderDashboard(r[0], r[1]); }).catch(fail9($("#dbBody"), "Dashboard"));
    }
    bindYear("dbYear", load);
    on("dbRefresh", "click", load);
    return load();
  };
  function renderDashboard(d, hist) {
    d = d || {};
    var k = d.kpis || {}, daily = d.daily || [], weekly = d.weekly || [], yoy = (d.yoy || []).slice().sort(function (a, b) { return b.days_out - a.days_out; });
    var noSales = !k.orders && !k.paid_tickets && !k.comp_tickets && !daily.some(function (r) { return r.gross_cents || r.paid_tickets; });
    $("#dbAsOf").textContent = (d.year ? d.year + " season" : "") + (d.as_of ? " - as of " + fmtDT(d.as_of) : "");
    var gross = k.gross_cents;
    $("#dbBody").innerHTML = hubTop(d, hist) +
      (noSales ? (isEtix(seasonOf(hist, d.year)) ? '<div class="notice" role="status">' + esc(d.year) + " tickets sell on Etix: the headline numbers above come from Etix. The tiles and charts below count orders taken in this hub only.</div>" : '<div class="notice" role="status">No sales yet for ' + esc(d.year || "this year") + ". The tiles and charts fill in as orders come in.</div>") : "") +
      '<section aria-labelledby="hKpi" style="margin-top:' + (noSales ? "18px" : "0") + '"><h2 id="hKpi" class="sr">Key numbers</h2><div class="grid tiles">' +
      tile("Gross sales", money(k.gross_cents), "Paid orders before tax and fees") +
      tile("Of goal", k.pct_of_goal == null ? "-" : k.pct_of_goal + "%", d.goal_cents != null ? "Goal " + money(d.goal_cents) : "No goal set (Ad spend and goal)") +
      tile("Net sales", money(k.net_cents), money(k.refunded_cents) + " refunded") +
      tile("Paid tickets", k.paid_tickets == null ? "-" : n0(k.paid_tickets)) + tile("Comp tickets", k.comp_tickets == null ? "-" : n0(k.comp_tickets)) +
      tile("Comp face value", money(k.comp_face_value_cents), "Ticket price of comps issued") +
      tile("Orders", k.orders == null ? "-" : n0(k.orders), "Average " + money(k.aov_cents)) +
      tile("Ad spend", money(k.ad_spend_cents), "Logged under Ad spend and goal") +
      tile("ROAS", roasFmt(k.roas), k.roas == null ? "No ad spend logged" : "Gross sales per $1 of ad spend") + "</div></section>" +
      '<section class="panel" aria-labelledby="hSalesC"><div class="head"><h2 id="hSalesC">Sales and ad spend</h2><div class="segmented" role="group" aria-label="Period"><button type="button" id="dbDay" aria-pressed="true">Daily</button><button type="button" id="dbWeek" aria-pressed="false">Weekly</button></div></div>' +
      '<p class="hint">Gross sales and ad spend on the same dollar scale. Eastern days; weeks start Monday.</p><div id="dbSales" class="chartbox"></div><div id="dbSalesT"></div></section>' +
      '<section class="panel" aria-labelledby="hYoy"><div class="head"><h2 id="hYoy">This year vs last year</h2><div class="segmented" role="group" aria-label="Measure"><button type="button" id="dbYg" aria-pressed="true">Gross</button><button type="button" id="dbYt" aria-pressed="false">Tickets</button></div></div>' +
      '<p class="hint">Cumulative, lined up on days before the first event.</p><div id="dbYoyNote"></div><div id="dbYoy" class="chartbox"></div><div id="dbYoyT"></div></section>' +
      '<section class="panel" aria-labelledby="hByEv"><h2 id="hByEv">By event</h2>' + table([
        ["Event", function (r) { return esc(r.event); }], ["Starts", function (r) { return fmtDT(r.starts_at); }], ["Paid", function (r) { return n0(r.paid_tickets); }, 1], ["Comp", function (r) { return n0(r.comp_tickets); }, 1],
        ["Gross", function (r) { return money(r.gross_cents); }, 1], ["Capacity", function (r) { return r.capacity == null ? "No limit" : n0(r.capacity); }, 1], ["Sell-through", function (r) { return fracMeter(r.sell_through, r.event + " sell-through"); }]
      ], d.by_event || [], "No events with sales yet.") + "</section>" +
      '<div class="grid two"><section class="panel" aria-labelledby="hByCh"><h2 id="hByCh">By channel</h2>' + table([
        ["Channel", function (r) { return esc(r.channel || "-"); }], ["Orders", function (r) { return n0(r.orders); }, 1], ["Gross", function (r) { return money(r.gross_cents); }, 1],
        ["Share of gross", function (r) { return fracMeter(ratio(Number(r.gross_cents || 0), Number(gross || 0)), (r.channel || "") + " share"); }]
      ], d.by_channel || [], "No orders yet.") + "</section>" +
      '<section class="panel" aria-labelledby="hByCr"><h2 id="hByCr">By creative</h2><p class="hint">From the utm tags on each order, matched to logged ad spend.</p>' + table([
        ["Platform", function (r) { return esc(r.platform || "-"); }], ["Campaign", function (r) { return esc(r.campaign || "(none)"); }], ["Content", function (r) { return esc(r.content || "-"); }],
        ["Purchases", function (r) { return n0(r.purchases); }, 1], ["Gross", function (r) { return money(r.gross_cents); }, 1], ["Spend", function (r) { return money(r.spend_cents); }, 1], ["ROAS", function (r) { return roasFmt(r.roas); }, 1]
      ], d.by_creative || [], "No tagged orders or ad spend yet.") + "</section></div>";

    hubBind(d, hist);
    var period = "day";
    function sales() {
      var rows = period === "day" ? daily : weekly, lab = period === "day" ? function (r) { return fmtDay(r.day); } : function (r) { return fmtDay(r.week_start); };
      $("#dbDay").setAttribute("aria-pressed", period === "day"); $("#dbWeek").setAttribute("aria-pressed", period === "week");
      drawChart($("#dbSales"), { rows: rows, unit: "$", title: (period === "day" ? "Daily" : "Weekly") + " gross sales with ad spend", label: lab, empty: "No sales yet.",
        series: [{ key: "gross_cents", name: "Gross sales", kind: "bar", cls: "s1" }, { key: "ad_spend_cents", name: "Ad spend", kind: "line", cls: "s2" }],
        readout: function (r) { return (period === "day" ? fmtDay(r.day, { weekday: "short" }) : "Week of " + fmtDay(r.week_start)) + ": gross " + money(r.gross_cents) + " - " + n0(r.paid_tickets) + " paid, " + n0(r.comp_tickets) + " comp" + (r.orders != null ? " - " + n0(r.orders) + " orders" : "") + " - ad spend " + money(r.ad_spend_cents); } });
      $("#dbSalesT").innerHTML = rows.length ? tableView("Show as a table", table([[period === "day" ? "Day" : "Week of", function (r) { return esc(period === "day" ? r.day : r.week_start); }], ["Gross", function (r) { return money(r.gross_cents); }, 1],
        ["Paid", function (r) { return n0(r.paid_tickets); }, 1], ["Comp", function (r) { return n0(r.comp_tickets); }, 1], ["Ad spend", function (r) { return money(r.ad_spend_cents); }, 1]], rows, "")) : "";
    }
    var measure = "g";
    function yoyDraw() {
      var g = measure === "g", tk = g ? "this_year_gross_cents" : "this_year_tickets", lk = g ? "last_year_gross_cents" : "last_year_tickets";
      var noBase = yoy.length && yoy.every(function (r) { return r.last_year_gross_cents == null && r.last_year_tickets == null; });
      $("#dbYg").setAttribute("aria-pressed", g); $("#dbYt").setAttribute("aria-pressed", !g);
      $("#dbYoyNote").innerHTML = noBase ? '<div class="notice" role="status"><b>Baseline not loaded.</b> Last year\'s numbers are imported from a verified source (ACMW report or Showpass export), never typed in. Until then only this year shows.</div>' : "";
      drawChart($("#dbYoy"), { rows: yoy, unit: g ? "$" : "n", title: "Cumulative " + (g ? "gross sales" : "paid tickets") + ", this year vs last year, by days before the event", label: function (r) { return r.days_out + "d"; }, empty: "No sales yet to compare.",
        series: [{ key: tk, name: "This year", kind: "line", cls: "s1" }].concat(noBase ? [] : [{ key: lk, name: "Last year", kind: "line", cls: "s2", dash: true }]),
        readout: function (r) { var f = g ? money : function (x) { return x == null ? "-" : n0(x); }; return r.days_out + " days out: this year " + f(r[tk]) + " - last year " + (r[lk] == null ? "not loaded" : f(r[lk])); } });
      $("#dbYoyT").innerHTML = yoy.length ? tableView("Show as a table", table([["Days out", function (r) { return n0(r.days_out); }, 1], ["This year gross", function (r) { return money(r.this_year_gross_cents); }, 1],
        ["Last year gross", function (r) { return r.last_year_gross_cents == null ? "-" : money(r.last_year_gross_cents); }, 1], ["This year tickets", function (r) { return r.this_year_tickets == null ? "-" : n0(r.this_year_tickets); }, 1],
        ["Last year tickets", function (r) { return r.last_year_tickets == null ? "-" : n0(r.last_year_tickets); }, 1]], yoy, "")) : "";
    }
    $("#dbDay").addEventListener("click", function () { period = "day"; sales(); });
    $("#dbWeek").addEventListener("click", function () { period = "week"; sales(); });
    $("#dbYg").addEventListener("click", function () { measure = "g"; yoyDraw(); });
    $("#dbYt").addEventListener("click", function () { measure = "t"; yoyDraw(); });
    sales(); yoyDraw();
  }

  // ===================================================================================== 11. Badges and accounts
  /* Pre-loaded badges are printed passes: serial (the account number Curtis asks for on the phone) + an 8-character claim
     code. Codes are returned once, by admin_mint_badges, and only ever live in the print file. */
  VIEWS.badges = function () {
    return Promise.all([loadCatalog(), sel("tix", "comp_reasons", function (q) { return q.order("label"); }), sel("tix", "comp_pools", function (q) { return q.eq("app", APP).order("name"); }), loadSponsors()]).then(function (r) {
      var reasons = r[1] || [], pools = r[2] || [], sponsors = r[3], year = curYear();
      main.innerHTML = '<div class="view"><h1>Badges and accounts</h1>' +
        '<section class="panel" aria-labelledby="hFind"><h2 id="hFind">Find an account</h2><form id="bfForm" class="btns" role="search"><div class="field" style="flex:1;min-width:220px"><label for="bfQ">Account number, email or name</label>' +
        '<input type="search" id="bfQ" aria-describedby="bfQh" value="' + esc(store.get("adm.bfQ", "")) + '"><span class="hint" id="bfQh">The last 4 or more characters of the account number are enough.</span></div><button class="btn" type="submit" id="bfGo" style="align-self:flex-start;margin-top:22px">Find</button></form>' +
        '<div id="bfList" style="margin-top:10px"></div><div id="bfDetail" style="margin-top:14px"></div></section>' +
        '<section class="panel" aria-labelledby="hLoad"><h2 id="hLoad">Load tickets onto an account</h2><p class="hint">Issues comp tickets onto a badge or a person\'s pass. The pass re-signs, so the holder\'s QR refreshes.</p><form id="blForm" class="form" novalidate>' +
        fld("blSerial", "Account number", "text", "", { required: true, hint: "Full number or the last 4+ characters", attrs: ' autocomplete="off" spellcheck="false"' }) +
        fld("blType", "Ticket type", "select", "", { html: typeOptions("", "Choose a ticket type"), required: true }) +
        fld("blQty", "How many", "number", 1, { attrs: ' min="1" max="20" step="1"' }) +
        fld("blReason", "Reason", "select", "", { required: true, options: [["", "Choose a reason"]].concat(reasons.map(function (x) { return [x.code, x.label]; })) }) +
        fld("blPool", "Comp pool", "select", "", { options: [["", "No pool"]].concat(pools.map(function (p) { return [p.id, p.name + " (" + Math.max(0, (p.allotment || 0) - (p.used || 0)) + " left)"]; })) }) +
        (sponsors ? fld("blSponsor", "Sponsor", "select", "", { options: [["", "No sponsor"]].concat(sponsors.map(function (s) { return [s.id, s.name]; })), hint: "Filled from the pool when it has one" }) : "") +
        fld("blHolder", "Holder name", "text", "", { hint: "Optional: the name to print on the tickets" }) +
        fld("blNote", "Note", "textarea", "", { wide: true, hint: "Who asked for it and why" }) +
        '<p class="err wide" id="blErr" role="alert"></p><div class="btns wide"><button type="submit" class="btn" id="blGo">Load tickets</button></div></form></section>' +
        '<section class="panel" aria-labelledby="hMint"><h2 id="hMint">Mint a batch of badges</h2><div class="notice warn" style="margin-bottom:12px"><b>The claim codes are shown once.</b> Minting downloads the print file (serial, code, qr, entry) straight away; print the <b>qr</b> column as the badge QR. It is the only copy: the codes cannot be looked up again. Save it to the print shared folder.</div>' +
        '<form id="bmForm" class="form" novalidate>' + fld("bmCount", "How many badges", "number", "", { required: true, attrs: ' min="1" max="2000" step="1"', hint: "Up to 2,000 per batch" }) +
        fld("bmBatch", "Batch name", "text", "", { required: true, hint: "e.g. sponsors-wave-1", attrs: ' maxlength="60"' }) + fld("bmYear", "Year", "number", year, { attrs: ' min="2025" max="2100" step="1"' }) +
        fld("bmNote", "Note", "textarea", "", { wide: true }) + '<p class="err wide" id="bmErr" role="alert"></p><div class="btns wide"><button type="submit" class="btn" id="bmGo">Mint and download print file</button></div></form></section></div>';
      function setPool() { var p = pools.find(function (x) { return x.id === $("#blPool").value; }); if (!p) return; if (p.ticket_type_id) $("#blType").value = p.ticket_type_id; if (sponsors && p.sponsor_id) $("#blSponsor").value = p.sponsor_id; }
      $("#blPool").addEventListener("change", setPool);
      $("#bfForm").addEventListener("submit", busy($("#bfGo"), findPasses));
      $("#blForm").addEventListener("submit", busy($("#blGo"), function () { return loadTickets(reasons, pools, sponsors); }));
      $("#bmForm").addEventListener("submit", busy($("#bmGo"), mintBadges));
      if (state.pass) return openPass(state.pass);
      if ($("#bfQ").value.trim().length >= 3) return findPasses();
    });
  };
  function findPasses() {
    var q = $("#bfQ").value.trim(); store.set("adm.bfQ", q);
    if (q.length < 3) { $("#bfList").innerHTML = '<p class="err" role="alert">Enter at least 3 characters.</p>'; return; }
    $("#bfDetail").innerHTML = "";
    return rpc9("tix", "admin_find_pass", { p_app: APP, p_q: q }).then(function (rows) {
      rows = rows || [];
      $("#bfList").innerHTML = '<p class="hint" role="status">' + rows.length + (rows.length >= 50 ? "+ matches (first 50). Type more of the number." : " match" + (rows.length === 1 ? "" : "es") + ".") + "</p>" + table([
        ["Account number", function (p) { return '<span class="mono">' + esc(p.serial) + "</span>"; }], ["Status", function (p) { return statusPill(p.status); }], ["Kind", function (p) { return esc(p.kind || "-"); }],
        ["Holder", function (p) { return esc(p.holder_name || "-") + '<div class="muted">' + esc(p.email || "") + "</div>"; }], ["Tickets", function (p) { return n0(p.ticket_count); }, 1],
        ["Batch", function (p) { return esc(p.batch || "-"); }], ["Claimed", function (p) { return p.claimed_at ? fmtDT(p.claimed_at) : '<span class="muted">-</span>'; }],
        ["", function (p) { return '<button type="button" class="btn ghost sm" data-pass="' + esc(p.serial) + '">Open</button>'; }]
      ], rows, "No account matches.");
      $$("[data-pass]").forEach(function (b) { on(b, "click", function () { return openPass(b.dataset.pass); }); });
      if (rows.length === 1) return openPass(rows[0].serial);
    }).catch(fail9($("#bfList"), "Find an account"));
  }
  /* Pass detail. tix.admin_pass_detail is an additive ask (Contract changes 2026-10-22 ADMIN); until it exists the
     tickets are gathered from the orders that carry the serial (admin_orders matches pass serials). */
  function passDetail(serial) {
    return rpc9("tix", "admin_pass_detail", { p_app: APP, p_serial: serial }).catch(function (e) {
      if (!e.notOn) throw e;
      return Promise.all([rpc9("tix", "admin_find_pass", { p_app: APP, p_q: serial }), rpc("tix", "admin_orders", { p_app: APP, p_q: serial, p_limit: 20 })]).then(function (r) {
        var pass = (r[0] || []).find(function (p) { return p.serial === serial; }) || { serial: serial };
        return Promise.all((r[1] || []).map(function (o) { return rpc("tix", "admin_order_detail", { p_order_id: o.id }); })).then(function (ds) {
          var tickets = [];
          ds.forEach(function (d) { ((d && d.tickets) || []).forEach(function (t) { if (t.pass_serial === serial) tickets.push(Object.assign({ order_id: d.order && d.order.id }, t)); }); });
          return { pass: pass, tickets: tickets, partial: true };
        });
      });
    });
  }
  function openPass(serial) {
    state.pass = serial;
    return passDetail(serial).then(function (d) {
      d = d || {}; var p = d.pass || { serial: serial }, tickets = d.tickets || [];
      $("#bfDetail").innerHTML = '<section class="panel inset" aria-labelledby="hPass"><div class="head"><div><h3 id="hPass">Account <span class="mono">' + esc(p.serial) + "</span></h3>" +
        '<div class="muted">' + esc(p.holder_name || "No holder yet") + (p.email ? " - " + esc(p.email) : "") + " - " + esc(p.kind || "attendee") + (p.batch ? " - batch " + esc(p.batch) : "") + (p.claimed_at ? " - claimed " + fmtDT(p.claimed_at) : p.status === "stock" ? " - not claimed" : "") + "</div></div>" +
        '<div class="btns">' + statusPill(p.status) + '<button type="button" class="btn sm" id="bpLoad">Load tickets onto this account</button>' +
        (p.printed_badge ? '<button type="button" class="btn danger sm" id="bpVoid">Void badge</button>' : "") + '<button type="button" class="btn ghost sm" id="bpClose">Close</button></div></div>' +
        (d.partial ? '<p class="hint">Tickets gathered from this account\'s orders (the full pass view needs admin_pass_detail).</p>' : "") +
        (p.badge_void_at ? '<p class="hint">Printed badge voided ' + fmtDT(p.badge_void_at) + ": its printed code no longer claims or scans.</p>" : "") +
        '<div style="margin-top:10px">' + table([
          ["Ticket", function (t) { return '<span class="mono">' + esc(t.serial) + "</span>"; }], ["Type", function (t) { return esc(t.type || t.type_name || typeLabel(t.ticket_type_id)); }],
          ["Holder", function (t) { return esc(t.holder_name || "-"); }], ["Status", function (t) { return statusPill(t.status) + (t.is_comp ? " " + pill(t.reason_code || "Comp") : ""); }],
          ["Scans", function (t) { var sc = t.scans || []; return sc.length ? sc.map(function (s) { return '<div class="hint">' + fmtDT(s.scanned_at) + " - " + esc(s.result) + "</div>"; }).join("") : '<span class="muted">' + (t.scans_valid ? n0(t.scans_valid) + " valid" : "None") + "</span>"; }],
          ["Actions", function (t) {
            var live = t.status !== "void" && t.status !== "refunded" && t.status !== "removed";
            return '<div class="btns">' + (live ? '<button type="button" class="btn ghost sm" data-mv="' + esc(t.id) + '">Move to another account</button>' : "") + (t.order_id ? '<button type="button" class="btn ghost sm" data-ord="' + esc(t.order_id) + '">Order</button>' : "") + "</div>";
          }]
        ], tickets, "No tickets on this account yet.") + "</div></section>";
      on("bpClose", "click", function () { state.pass = null; $("#bfDetail").innerHTML = ""; });
      on("bpLoad", "click", function () { $("#blSerial").value = p.serial; $("#blSerial").scrollIntoView({ block: "center" }); $("#blSerial").focus(); });
      on("bpVoid", "click", function () { return voidBadge(p, tickets); });
      $$("[data-mv]").forEach(function (b) { var t = tickets.find(function (x) { return x.id === b.dataset.mv; }); on(b, "click", function () { return moveTicketDialog(t, p.serial, function () { return refreshAccount(p.serial); }); }); });
      $$("[data-ord]").forEach(function (b) { b.addEventListener("click", function () { state.order = b.dataset.ord; go("orders"); }); });
      $("#bfDetail").scrollIntoView({ block: "nearest" });
    }).catch(function (e) { state.pass = null; fail9($("#bfDetail"), "Account detail")(e); });
  }
  /* A lost printed badge (tix.admin_void_badge): the printed code stops claiming and scanning for good. An unclaimed
     badge becomes void; a claimed one stays the holder's account and their phone pass re-signs. */
  function voidBadge(p, tickets) {
    var live = (tickets || []).filter(function (t) { return t.status === "issued" || t.status === "claimed"; }).length, stock = p.status === "stock";
    return confirmAction({ title: "Void printed badge " + p.serial + "?", danger: true, confirmLabel: "Void badge",
      message: "The printed code on badge <b class=\"mono\">" + esc(p.serial) + "</b> stops working for good: nobody can add it to an account or get in with it. This cannot be undone.<br>" +
        (stock ? "The badge is not claimed, so the whole badge becomes void." + (live ? " Its " + live + " live ticket" + (live === 1 ? " stays" : "s stay") + " on the void badge until you move " + (live === 1 ? "it" : "them") + " to another account." : "")
          : "The account stays active for " + esc(p.holder_name || p.email || "its holder") + "; their phone pass re-signs and keeps working.") }).then(function (why) {
      if (!why) return;
      return rpc9("tix", "admin_void_badge", { p_app: APP, p_serial: p.serial, p_reason: why }).then(function (r) {
        toast("Printed badge " + p.serial + " voided" + (r && r.tickets_left && r.status === "void" ? " - " + r.tickets_left + " ticket" + (r.tickets_left === 1 ? "" : "s") + " still on it" : ""));
        return refreshAccount(p.serial);
      });
    });
  }
  // After a change on an account: re-run the search above (its status and ticket counts change too), then show that account.
  function refreshAccount(serial) {
    var q = $("#bfQ") ? $("#bfQ").value.trim() : "";
    return Promise.resolve(q.length >= 3 ? findPasses() : null).then(function () { if (state.pass !== serial || !$("#hPass")) return openPass(serial); });
  }
  /* Turns what was typed (full serial or its last 4+ characters) into exactly one pass, or explains why not.
     Without admin_find_pass the typed value is passed through and the server decides. */
  function resolveSerial(typed) {
    var want = typed.trim().toUpperCase();
    return rpc9("tix", "admin_find_pass", { p_app: APP, p_q: typed.trim() }).catch(function (e) { if (e.notOn) return null; throw e; }).then(function (list) {
      if (!list) return { serial: typed.trim() };
      var exact = list.filter(function (p) { return String(p.serial).toUpperCase() === want; });
      var m = exact.length ? exact : list.filter(function (p) { var s = String(p.serial).toUpperCase(); return s.slice(-want.length) === want; });
      if (m.length === 1) return m[0];
      if (m.length) throw new Error("That matches " + m.length + " accounts (" + m.slice(0, 4).map(function (p) { return p.serial; }).join(", ") + (m.length > 4 ? ", ..." : "") + "). Enter more of the number.");
      throw new Error("No account number ends with " + typed.trim() + ".");
    });
  }
  function moveTicketDialog(t, fromSerial, after) {
    var r;
    return openDialog({
      title: "Move ticket " + t.serial + " to another account",
      body: '<div class="notice">The ticket leaves account <b class="mono">' + esc(fromSerial || "-") + "</b> and goes onto the account you enter. Both passes re-sign, so both QR codes refresh. No money moves.</div>" +
        fld("mvTo", "To account number", "text", "", { required: true, hint: "Full number or the last 4+ characters", attrs: ' autocomplete="off" spellcheck="false"' }) +
        fld("mvReason", "Reason (required, saved in the audit log)", "textarea", "", { required: true, attrs: ' minlength="3" maxlength="500"' }),
      buttons: [{ label: "Next", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (v(b, "mvTo").length < 4) return "Enter the account number (at least the last 4 characters)."; if (v(b, "mvReason").length < 3) return "Enter a reason (at least 3 characters)."; },
      collect: function (b) { return { to: v(b, "mvTo"), reason: v(b, "mvReason") }; }
    }).then(function (x) {
      if (!x) return; r = x;
      return resolveSerial(r.to).then(function (p) {
        if (fromSerial && p.serial === fromSerial) throw new Error("The ticket is already on account " + p.serial + ".");
        if (p.status === "void" || p.status === "refunded") throw new Error("Account " + p.serial + " is " + p.status + ". Pick an active account.");
        return confirmAction({ title: "Move to " + p.serial + "?", reason: false, confirmLabel: "Move ticket",
          message: "Ticket <b class=\"mono\">" + esc(t.serial) + "</b> (" + esc(t.type || t.type_name || typeLabel(t.ticket_type_id)) + ") moves from " + esc(fromSerial || "-") + " to <b class=\"mono\">" + esc(p.serial) + "</b>" +
            (p.holder_name || p.email ? " - " + esc(p.holder_name || "") + " " + esc(p.email || "") : "") + ".<br>Reason: " + esc(r.reason) }).then(function (ok) {
          if (!ok) return;
          return rpc9("tix", "admin_move_ticket", { p_ticket_id: t.id, p_to_serial: p.serial, p_reason: r.reason }).then(function () { toast("Ticket moved to " + p.serial); return after && after(); });
        });
      });
    });
  }
  function loadTickets(reasons, pools, sponsors) {
    var err = $("#blErr"); err.textContent = "";
    var serial = $("#blSerial").value.trim(), typeId = $("#blType").value, qty = Number($("#blQty").value), reason = $("#blReason").value, poolId = $("#blPool").value || null;
    var sponsorId = sponsors ? $("#blSponsor").value || null : null, holder = $("#blHolder").value.trim(), note = $("#blNote").value.trim();
    if (serial.length < 4) { err.textContent = "Enter the account number (at least the last 4 characters)."; return; }
    if (!typeId) { err.textContent = "Choose a ticket type."; return; }
    if (!Number.isInteger(qty) || qty < 1 || qty > 20) { err.textContent = "How many must be between 1 and 20."; return; }
    if (!reason) { err.textContent = "Choose a reason."; return; }
    var pool = pools.find(function (p) { return p.id === poolId; });
    if (pool && pool.ticket_type_id && pool.ticket_type_id !== typeId) { err.textContent = "That pool is for " + typeLabel(pool.ticket_type_id) + "."; return; }
    if (pool && qty > (pool.allotment || 0) - (pool.used || 0)) { err.textContent = "The pool has " + Math.max(0, (pool.allotment || 0) - (pool.used || 0)) + " left."; return; }
    if (pool && sponsorId && pool.sponsor_id && pool.sponsor_id !== sponsorId) { err.textContent = "That pool belongs to a different sponsor."; return; }
    if (holder.length > 120) { err.textContent = "The holder name is too long."; return; }
    return resolveSerial(serial).then(function (p) {
      if (p.status === "void" || p.status === "refunded") throw new Error("Account " + p.serial + " is " + p.status + ".");
      var rl = (reasons.find(function (x) { return x.code === reason; }) || {}).label || reason, sp = sponsors && sponsors.find(function (s) { return s.id === sponsorId; });
      return confirmAction({ title: "Load " + qty + " ticket" + (qty === 1 ? "" : "s") + " onto " + p.serial + "?", reason: false, confirmLabel: "Load tickets",
        message: "<b>" + qty + " x " + esc(typeLabel(typeId)) + "</b> at no charge onto account <b class=\"mono\">" + esc(p.serial) + "</b>" + (p.holder_name ? " (" + esc(p.holder_name) + ")" : p.status === "stock" ? " (unclaimed badge)" : "") +
          ".<br>Reason: <b>" + esc(rl) + "</b>" + (pool ? "<br>Pool: " + esc(pool.name) : "") + (sp ? "<br>Sponsor: " + esc(sp.name) : "") }).then(function (ok) {
        if (!ok) return;
        return rpc9("tix", "admin_load_pass", { p_app: APP, p_serial: p.serial, p_ticket_type_id: typeId, p_qty: qty, p_reason_code: reason, p_pool_id: poolId, p_sponsor_id: sponsorId, p_note: note || null, p_holder_name: holder || null })
          .then(function (res) {
            res = res || {};
            var n = res.issued_count != null ? res.issued_count : qty;
            toast(n + " ticket" + (n === 1 ? "" : "s") + " loaded onto " + (res.serial || p.serial) + (res.pool_remaining != null ? " - pool has " + res.pool_remaining + " left" : ""));
            $("#blHolder").value = ""; $("#blNote").value = "";
            return refreshAccount(res.serial || p.serial);
          });
      });
    });
  }
  function mintBadges() {
    var err = $("#bmErr"); err.textContent = "";
    var count = Number($("#bmCount").value), batch = $("#bmBatch").value.trim(), year = Number($("#bmYear").value), note = $("#bmNote").value.trim();
    if (!Number.isInteger(count) || count < 1 || count > 2000) { err.textContent = "How many badges must be a whole number from 1 to 2,000."; return; }
    if (!/^[A-Za-z0-9 ._-]{2,60}$/.test(batch)) { err.textContent = "Give the batch a name: 2 to 60 letters, numbers, spaces, dots, dashes or underscores."; return; }
    if (!Number.isInteger(year) || year < 2025 || year > 2100) { err.textContent = "Enter the year, e.g. " + defaultYear() + "."; return; }
    return confirmAction({ title: "Mint " + n0(count) + " badge" + (count === 1 ? "" : "s") + "?", reason: false, confirmLabel: "Mint and download",
      message: "Creates " + n0(count) + " unclaimed badge pass" + (count === 1 ? "" : "es") + " for " + year + " in batch <b>" + esc(batch) + "</b>.<br>The print file downloads straight away and is <b>the only copy of the claim codes</b>." }).then(function (ok) {
      if (!ok) return;
      var res;
      return rpc9("tix", "admin_mint_badges", { p_app: APP, p_year: year, p_count: count, p_batch: batch, p_note: note || null }).then(function (r) {
        res = r;
        return signBadges(((res && res.badges) || []).map(function (b) { return b.serial; }));
      }).then(function (signed) {
        var badges = (res && res.badges) || [], name = "concours-badges-" + year + "-" + batch.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + todayStr() + ".csv";
        // qr = what goes in the ONE printed QR: the claim string, plus the signed entry after '|' when signing worked
        var rows = badges.map(function (b) { var en = signed.entries[b.serial] || ""; return { serial: b.serial, code: b.code, qr: en ? b.qr + "|" + en : b.qr, entry: en }; });
        var csv = toCSV([["serial", "serial"], ["code", "code"], ["qr", "qr"], ["entry", "entry"]], rows), minted = badges.length;
        var unsigned = rows.filter(function (x) { return !x.entry; }).length;
        badges = null; rows = null;
        download(name, csv);
        $("#bmCount").value = ""; $("#bmNote").value = "";
        return openDialog({
          title: "Print file downloaded",
          body: '<div class="notice warn" role="alert"><b>This is the only time these codes are available.</b> Check that <span class="mono">' + esc(name) + "</span> is in your downloads and move it to the print shared folder. Once you close this box the codes are gone from this page.</div>" +
            '<p>Batch <b>' + esc((res && res.batch) || batch) + "</b>: " + n0(minted) + " badge" + (minted === 1 ? "" : "s") + " in the file.</p>" +
            (unsigned ? '<div class="notice warn" role="status" id="bmUnsigned"><b>' + n0(unsigned) + " badge" + (unsigned === 1 ? "" : "s") + " scan online only.</b> " + esc(signed.note || "Those rows have no signed entry, so a gate phone without signal cannot check them.") + " The entry column is blank for " + (unsigned === 1 ? "it" : "them") + ".</div>"
              : '<p class="hint" id="bmSigned">Every badge carries a signed entry, so gate phones can check them with no signal.</p>') +
            '<div class="btns"><button type="button" class="btn" id="bmAgain">Download again</button></div>',
          buttons: [{ label: "I have the file", value: "cancel", cls: "ghost" }], focusButton: true,
          onOpen: function (b) { $("#bmAgain", b).addEventListener("click", function () { download(name, csv); }); }
        }).then(function () { csv = null; $("#dlgBody").innerHTML = ""; });
      });
    });
  }

  /* Signed entry strings for printed badges (2026-10-22 OFFLINE BADGES): POST credential/badges (admin JWT) ->
     {badges:[{serial, entry}], skipped}. Never fails the mint: on any error the print file still downloads, with the
     entry column blank and a note that those badges scan online only. */
  function signBadges(serials) {
    var out = { entries: {}, note: "" };
    if (!serials.length) return Promise.resolve(out);
    return SB.ready.then(function () {
      if (!SB.ok) throw new Error("No connection to the server right now");
      return SB.client.functions.invoke("credential/badges", { body: { serials: serials, app: APP } });
    }).then(function (r) {
      if (!r.error) return r.data;
      var ctx = r.error.context;
      var read = ctx && typeof ctx.json === "function" ? ctx.json().catch(function () { return null; }) : Promise.resolve(null);
      return read.then(function (j) {
        if (j && j.error === "not_configured") throw new Error("The badge signing key is not set up yet (credential function: " + (j.missing || []).join(", ") + ").");
        throw new Error("Signing failed: " + ((j && (j.message || j.error)) || r.error.message || "the request failed") + ".");
      });
    }).then(function (data) {
      ((data && data.badges) || []).forEach(function (b) { if (b && b.serial && /^AUD1\./.test(b.entry || "")) out.entries[b.serial] = b.entry; });
      if (Object.keys(out.entries).length < serials.length) out.note = "The signing service skipped some badges.";
      return out;
    }).catch(function (e) { out.entries = {}; out.note = e && e.message || "Signing failed."; return out; });
  }

  // ===================================================================================== 12. Sponsors and comp report
  VIEWS.sponsors = function () {
    var year = curYear();
    main.innerHTML = '<div class="view"><div class="head"><h1>Sponsors</h1><div class="btns">' + yearSelect("spYear", year) + '<button type="button" class="btn" id="spNew" style="align-self:flex-end">New sponsor</button></div></div>' +
      '<section class="panel" aria-labelledby="hSpList"><h2 id="hSpList">Sponsors</h2><p class="hint">Link a sponsor to a comp pool (Comps page) so its comps count as the sponsor\'s package.</p><div id="spList"><p class="muted">Loading...</p></div></section>' +
      '<section class="panel" aria-labelledby="hSpRep"><h2 id="hSpRep">Comp report</h2><p class="hint">Sponsor package = a comp from a sponsor\'s pool or with the sponsor reason; everything else is a straight comp. Attended = scanned in at least once.</p><div id="spReport"><p class="muted">Loading...</p></div></section></div>';
    var list = [];
    function load() {
      var y = Number($("#spYear").value);
      return Promise.all([
        sel9("tix", "sponsors", function (q) { return q.eq("app", APP).eq("year", y).order("name"); }).then(function (rows) {
          list = rows || []; renderSponsors(list, y);
          $$("[data-sp]").forEach(function (b) { on(b, "click", function () { return editSponsor(list.find(function (s) { return s.id === b.dataset.sp; }), y, list).then(function (saved) { if (saved) return load(); }); }); });
        }).catch(fail9($("#spList"), "Sponsors")),
        rpc9("tix", "admin_comp_report", { p_app: APP, p_year: y }).then(renderCompReport9).catch(fail9($("#spReport"), "Comp report"))
      ]);
    }
    bindYear("spYear", load);
    on("spNew", "click", function () { return editSponsor(null, Number($("#spYear").value), list).then(function (saved) { if (saved) return load(); }); });
    return load();
  };
  function renderSponsors(rows, year) {
    $("#spList").innerHTML = table([
      ["Sponsor", function (s) { return esc(s.name); }], ["Tier", function (s) { return esc(s.tier || "-"); }], ["Package", function (s) { return money(s.package_cents); }, 1],
      ["Contact", function (s) { return esc(s.contact_name || "-") + (s.contact_email ? '<div class="muted">' + esc(s.contact_email) + "</div>" : ""); }], ["Notes", function (s) { return esc(s.notes || ""); }],
      ["", function (s) { return '<button type="button" class="btn ghost sm" data-sp="' + esc(s.id) + '">Edit</button>'; }]
    ], rows, "No sponsors for " + year + " yet. Use New sponsor to add one.");
  }
  function editSponsor(s, year, list) {
    var d = s || { year: year }, tiers = [];
    list.forEach(function (x) { if (x.tier && tiers.indexOf(x.tier) < 0) tiers.push(x.tier); });
    return openDialog({
      title: s ? "Edit sponsor " + s.name : "New sponsor",
      body: '<div class="form">' + fld("f_name", "Sponsor name", "text", d.name, { required: true, wide: true }) +
        fld("f_tier", "Tier", "text", d.tier, { attrs: ' list="f_tiers"', hint: "e.g. Presenting, Gold, Partner" }) + '<datalist id="f_tiers">' + tiers.map(function (t) { return '<option value="' + esc(t) + '">'; }).join("") + "</datalist>" +
        fld("f_pkg", "Package value (dollars)", "text", d.package_cents == null ? "" : dollars(d.package_cents), { attrs: ' inputmode="decimal"', hint: "What the sponsorship is worth; blank if not set" }) +
        fld("f_year", "Year", "number", d.year || year, { attrs: ' min="2025" max="2100" step="1"' }) +
        fld("f_cname", "Contact name", "text", d.contact_name) + fld("f_cemail", "Contact email", "email", d.contact_email) +
        fld("f_notes", "Notes", "textarea", d.notes, { wide: true }) + "</div>",
      buttons: [{ label: "Save sponsor", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) {
        if (!v(b, "f_name")) return "Enter the sponsor name.";
        var p = v(b, "f_pkg"); if (p && (isNaN(toCents(p)) || toCents(p) < 0)) return "Enter the package value in dollars, or leave it blank.";
        if (!isInt(v(b, "f_year"), 2025, 2100) || !v(b, "f_year")) return "Enter the year.";
        if (v(b, "f_cemail") && !EMAIL_RE.test(v(b, "f_cemail"))) return "Enter a valid contact email, or leave it blank.";
      },
      collect: function (b) {
        var o = { name: v(b, "f_name"), tier: v(b, "f_tier") || null, package_cents: v(b, "f_pkg") ? toCents(v(b, "f_pkg")) : null, year: Number(v(b, "f_year")),
          contact_name: v(b, "f_cname") || null, contact_email: (v(b, "f_cemail") || "").toLowerCase() || null, notes: v(b, "f_notes") || null };
        if (s) o.id = s.id; return o;
      }
    }).then(function (o) {
      if (!o) return false;
      // A changed package value is money on the books, so it asks for a reason like the other money edits.
      var step = s && (o.package_cents || null) !== (s.package_cents == null ? null : s.package_cents)
        ? confirmAction({ title: "Change the package value?", confirmLabel: "Save change", message: esc(s.name) + ": " + money(s.package_cents) + " to <b>" + money(o.package_cents) + "</b>." }) : Promise.resolve("");
      return step.then(function (reason) {
        if (reason === null) return false;
        if (reason) o._reason = reason;
        return rpc9("tix", "admin_upsert_sponsor", { p_app: APP, p_sponsor: o }).then(function () { toast("Sponsor saved"); return true; });
      });
    });
  }
  function renderCompReport9(r) {
    r = r || {}; var t = r.totals || {}, pk = t.package || {}, st = t.straight || {}, bp = ratio(Number(pk.issued || 0), Number(t.issued || 0));
    $("#spReport").innerHTML = '<div class="grid tiles">' + tile("Comps issued", n0(t.issued)) + tile("Claimed", n0(t.claimed), "On someone's pass") +
      tile("Attended", n0(t.attended), pct(ratio(Number(t.attended || 0), Number(t.issued || 0))) + " of issued") + tile("Face value", money(t.face_value_cents), "Ticket price of comps issued") + "</div>" +
      '<h3 style="margin:16px 0 8px">Sponsor package vs straight comps</h3>' +
      (t.issued ? '<div class="split" role="img" aria-label="' + esc("Sponsor package " + pct(bp) + " of comps issued, straight comps " + pct(ratio(Number(st.issued || 0), Number(t.issued || 0)))) + '"><i class="s1" style="flex-basis:' + (100 * (bp || 0)) + '%"></i><i class="s2" style="flex-basis:' + (100 * (ratio(Number(st.issued || 0), Number(t.issued || 0)) || 0)) + '%"></i></div>' : "") +
      '<div class="grid two" style="margin-top:10px">' +
      '<div class="tile"><div class="k"><i class="sw s1" aria-hidden="true"></i> Sponsor package</div><div class="v">' + n0(pk.issued) + '</div><div class="s">issued - ' + n0(pk.attended) + " attended (" + pct(ratio(Number(pk.attended || 0), Number(pk.issued || 0))) + ")</div></div>" +
      '<div class="tile"><div class="k"><i class="sw s2" aria-hidden="true"></i> Straight comps</div><div class="v">' + n0(st.issued) + '</div><div class="s">issued - ' + n0(st.attended) + " attended (" + pct(ratio(Number(st.attended || 0), Number(st.issued || 0))) + ")</div></div></div>" +
      '<h3 style="margin:16px 0 8px">By sponsor</h3>' + table([
        ["Sponsor", function (x) { return esc(x.sponsor || "-"); }], ["Tier", function (x) { return esc(x.tier || "-"); }], ["Package", function (x) { return money(x.package_cents); }, 1],
        ["Allotment", function (x) { return x.allotment == null ? "-" : n0(x.allotment); }, 1], ["Issued", function (x) { return n0(x.issued); }, 1], ["Claimed", function (x) { return n0(x.claimed); }, 1],
        ["Attended", function (x) { return n0(x.attended); }, 1], ["Show rate", function (x) { return fracMeter(x.show_rate, (x.sponsor || "") + " show rate"); }]
      ], r.by_sponsor || [], "No sponsor comps yet.") +
      '<h3 style="margin:16px 0 8px">By reason</h3>' + table([
        ["Reason", function (x) { return esc(x.label || x.reason_code); }], ["Class", function (x) { return pill(x["class"] === "package" ? "Sponsor package" : "Straight", x["class"] === "package" ? "ok" : ""); }],
        ["Issued", function (x) { return n0(x.issued); }, 1], ["Claimed", function (x) { return n0(x.claimed); }, 1], ["Attended", function (x) { return n0(x.attended); }, 1],
        ["Show rate", function (x) { return pct(ratio(Number(x.attended || 0), Number(x.issued || 0))); }, 1], ["Face value", function (x) { return money(x.face_value_cents); }, 1]
      ], r.by_reason || [], "No comps issued yet.");
  }

  // ===================================================================================== 13. Ad spend and goal
  var PLATFORMS = [["meta", "Meta"], ["google", "Google"], ["tiktok", "TikTok"], ["other", "Other"]];
  var PLATFORM_ALIAS = { meta: "meta", facebook: "meta", fb: "meta", instagram: "meta", ig: "meta", google: "google", "google ads": "google", adwords: "google", youtube: "google", tiktok: "tiktok", "tik tok": "tiktok", other: "other" };
  // Accepts 2026-10-03, 10/3/2026 or 10/3/26; returns YYYY-MM-DD or "" when it is not a real date.
  function isoDay(s) {
    s = String(s || "").trim(); var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s), y, mo, d;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; } else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s))) { mo = +m[1]; d = +m[2]; y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; } else return "";
    var t = new Date(Date.UTC(y, mo - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : "";
  }
  VIEWS.adspend = function () {
    var year = curYear(), grid = [blankSpend(), blankSpend(), blankSpend()];
    main.innerHTML = '<div class="view"><h1>Ad spend and goal</h1>' +
      '<section class="panel" aria-labelledby="hGoal"><h2 id="hGoal">Gross sales goal</h2><form id="gForm" class="form" novalidate>' + yearSelect("gYear", year) +
      fld("gAmt", "Goal (dollars)", "text", "", { attrs: ' inputmode="decimal"', hint: "Gross ticket sales before tax and fees" }) + fld("gNote", "Note", "text", "", { hint: "e.g. agreed with Curtis 2026-10-22" }) +
      fld("gDate", "First event day", "date", "", { hint: "Only needed for a year sold outside this system (2026 on Showpass), so this year vs last year lines up. Blank keeps the saved date." }) +
      '<div class="btns" style="align-self:flex-end"><button type="submit" class="btn" id="gGo">Save goal</button></div><p class="err wide" id="gErr" role="alert"></p></form><div id="gNow" style="margin-top:10px"></div></section>' +
      '<section class="panel" aria-labelledby="hSpend"><h2 id="hSpend">Enter ad spend</h2><p class="hint">One row per day, platform, campaign and content (the utm_campaign and utm_content on the ads). Saving a row with the same day, platform, campaign and content replaces the figure saved before.</p>' +
      '<div class="tablewrap"><table><thead><tr><th scope="col">Day</th><th scope="col">Platform</th><th scope="col">Campaign</th><th scope="col">Content</th><th scope="col">Spend ($)</th><th scope="col">Check</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody id="asRows"></tbody></table></div>' +
      '<div class="btns" style="margin-top:8px"><button type="button" class="btn ghost sm" id="asAdd">Add row</button><button type="button" class="btn ghost sm" id="asClear">Clear rows</button></div>' +
      '<div class="form" style="margin-top:12px">' + fld("asPaste", "Or paste from a spreadsheet or CSV", "textarea", "", { wide: true, hint: "Columns: day, platform, campaign, content, spend (dollars). A header row is fine; tabs or commas." }) + '</div><div class="btns" style="margin-top:8px"><button type="button" class="btn ghost" id="asUse">Add pasted rows</button></div>' +
      '<p class="err" id="asErr" role="alert" style="margin-top:8px"></p><div class="btns" style="margin-top:8px"><button type="button" class="btn" id="asSave">Save ad spend</button></div></section>' +
      '<section class="panel" aria-labelledby="hSpRecent"><h2 id="hSpRecent">Recently saved</h2><div id="asRecent"><p class="muted">Loading...</p></div></section></div>';
    function readGrid() {
      grid = $$("#asRows tr").filter(function (tr) { return $("[data-k=day]", tr); }).map(function (tr) {
        var o = {}; ["day", "platform", "campaign", "content", "spend"].forEach(function (k) { o[k] = $("[data-k=" + k + "]", tr).value.trim(); }); return o;
      });
    }
    function paintGrid(checked) {
      $("#asRows").innerHTML = grid.map(function (r, i) {
        var lab = function (k, t) { return '<label class="sr" for="as_' + k + i + '">Row ' + (i + 1) + " " + t + "</label>"; };
        return "<tr" + (r.problem ? ' class="bad"' : "") + "><td>" + lab("d", "day") + '<input type="date" id="as_d' + i + '" data-k="day" value="' + esc(isoDay(r.day) || r.day) + '"></td>' +
          "<td>" + lab("p", "platform") + '<select id="as_p' + i + '" data-k="platform"><option value="">Choose</option>' + PLATFORMS.map(function (p) { return '<option value="' + p[0] + '"' + (p[0] === r.platform ? " selected" : "") + ">" + p[1] + "</option>"; }).join("") + "</select></td>" +
          "<td>" + lab("c", "campaign") + '<input type="text" id="as_c' + i + '" data-k="campaign" value="' + esc(r.campaign) + '" maxlength="200"></td>' +
          "<td>" + lab("o", "content") + '<input type="text" id="as_o' + i + '" data-k="content" value="' + esc(r.content) + '" maxlength="200"></td>' +
          "<td>" + lab("s", "spend in dollars") + '<input type="text" id="as_s' + i + '" data-k="spend" inputmode="decimal" value="' + esc(r.spend) + '" style="max-width:120px"></td>' +
          "<td>" + (r.problem ? pill(r.problem, "bad wrap") : checked && !isBlank(r) ? pill("OK", "ok") : "") + '</td><td><button type="button" class="btn ghost sm" data-rm="' + i + '" aria-label="Remove row ' + (i + 1) + '">Remove</button></td></tr>';
      }).join("") || '<tr><td colspan="7" class="empty">No rows. Add a row or paste some.</td></tr>';
    }
    function isBlank(r) { return !r.day && !r.platform && !r.campaign && !r.content && !r.spend; }
    function check() {
      var seen = {}, bad = 0;
      grid.forEach(function (r, i) {
        r.problem = "";
        if (isBlank(r)) return;
        var c = toCents(r.spend), key = [isoDay(r.day), r.platform, low(r.campaign), low(r.content)].join("|");
        if (!isoDay(r.day)) r.problem = "Day is not a date";
        else if (!r.platform) r.problem = r.badPlatform ? 'Unknown platform "' + r.badPlatform + '"' : "Choose a platform";
        else if (isNaN(c) || c < 0) r.problem = "Spend must be 0 or more";
        else if (c > 100000000) r.problem = "Spend looks too big";
        else if (seen[key] != null) r.problem = "Same as row " + (seen[key] + 1);
        if (r.problem) bad++; else seen[key] = i;
      });
      return bad;
    }
    function fromPaste(text) {
      var lines = String(text || "").replace(/^﻿/, "").split(/\r?\n/).filter(function (l) { return l.trim(); });
      var rows = /\t/.test(lines.join("\n")) ? lines.map(function (l) { return l.split("\t"); }) : parseCSV(lines.join("\n"));
      var cols = { day: 0, platform: 1, campaign: 2, content: 3, spend: 4 };
      if (rows.length && /^(day|date)$/i.test((rows[0][0] || "").trim()) || rows.length && rows[0].some(function (c) { return /^\s*spend\s*(\(.*\))?\s*$/i.test(c); })) {
        var alias = { day: "day", date: "day", platform: "platform", campaign: "campaign", utm_campaign: "campaign", content: "content", utm_content: "content", ad: "content", creative: "content", spend: "spend", amount: "spend", cost: "spend" };
        cols = {}; rows[0].forEach(function (h, i) { var k = alias[low(h).replace(/\s*\(.*\)$/, "").replace(/\s+/g, "_")]; if (k && cols[k] == null) cols[k] = i; });
        rows = rows.slice(1);
      }
      return rows.map(function (r) {
        var g = function (k) { return cols[k] == null ? "" : String(r[cols[k]] || "").trim(); };
        var pl = PLATFORM_ALIAS[low(g("platform"))] || "";
        return { day: isoDay(g("day")) || g("day"), platform: pl, campaign: g("campaign"), content: g("content"), spend: g("spend").replace(/[$,\s]/g, ""), badPlatform: pl ? "" : g("platform") };
      });
    }
    paintGrid();
    $("#asRows").addEventListener("click", function (e) { var b = e.target.closest("[data-rm]"); if (!b) return; readGrid(); grid.splice(Number(b.dataset.rm), 1); paintGrid(); });
    $("#asAdd").addEventListener("click", function () { readGrid(); grid.push(blankSpend()); paintGrid(); });
    $("#asClear").addEventListener("click", function () { grid = [blankSpend()]; paintGrid(); $("#asErr").textContent = ""; });
    $("#asUse").addEventListener("click", function () {
      readGrid();
      var add = fromPaste($("#asPaste").value);
      if (!add.length) { $("#asErr").textContent = "Nothing to add: paste rows of day, platform, campaign, content, spend."; return; }
      grid = grid.filter(function (r) { return !isBlank(r); }).concat(add);
      $("#asPaste").value = "";
      check(); paintGrid(true);
      $("#asErr").textContent = "";
      toast(add.length + " row" + (add.length === 1 ? "" : "s") + " added. Check them, then Save.");
    });
    on("asSave", "click", function () {
      readGrid(); $("#asErr").textContent = "";
      var bad = check(); paintGrid(true);
      var rows = grid.filter(function (r) { return !isBlank(r); });
      if (bad) { $("#asErr").textContent = bad + " row" + (bad === 1 ? " has a" : "s have") + " problem" + (bad === 1 ? "" : "s") + ". Fix or remove " + (bad === 1 ? "it" : "them") + ", then save."; return; }
      if (!rows.length) { $("#asErr").textContent = "Add at least one row."; return; }
      if (rows.length > 1000) { $("#asErr").textContent = "Save at most 1,000 rows at a time."; return; }
      var days = rows.map(function (r) { return isoDay(r.day); }).sort();
      return confirmAction({ title: "Save " + rows.length + " ad spend row" + (rows.length === 1 ? "" : "s") + "?", reason: false, confirmLabel: "Save ad spend",
        message: rows.length + " row" + (rows.length === 1 ? "" : "s") + " from " + fmtDay(days[0], { year: "numeric" }) + " to " + fmtDay(days[days.length - 1], { year: "numeric" }) + ". Rows matching one already saved (same day, platform, campaign and content) replace it." }).then(function (ok) {
        if (!ok) return;
        return rpc9("analytics", "admin_upsert_ad_spend", { p_app: APP, p_rows: rows.map(function (r) { return { day: isoDay(r.day), platform: r.platform, campaign: r.campaign || null, content: r.content || null, spend_cents: toCents(r.spend) }; }) })
          .then(function (res) { toast((res && res.upserted != null ? res.upserted : rows.length) + " row" + (rows.length === 1 ? "" : "s") + " saved"); grid = [blankSpend()]; paintGrid(); return loadRecent(); });
      });
    });
    function loadRecent() {
      return sel9("analytics", "ad_spend", function (q) { return q.eq("app", APP).order("day", { ascending: false }).limit(100); }).then(function (rows) {
        rows = rows || [];
        $("#asRecent").innerHTML = '<p class="hint">Latest 100 rows. Edit copies a row into the grid above.</p>' + table([
          ["Day", function (r) { return esc(r.day); }], ["Platform", function (r) { return esc(r.platform); }], ["Campaign", function (r) { return esc(r.campaign || "-"); }], ["Content", function (r) { return esc(r.content || "-"); }],
          ["Spend", function (r) { return money(r.spend_cents); }, 1], ["Source", function (r) { return esc(r.source || "manual"); }], ["", function (r, i) { return '<button type="button" class="btn ghost sm" data-ase="' + esc(r.id) + '">Edit</button>'; }]
        ], rows, "No ad spend saved yet.");
        $$("[data-ase]").forEach(function (b) { b.addEventListener("click", function () {
          var r = rows.find(function (x) { return String(x.id) === b.dataset.ase; }); readGrid();
          grid = grid.filter(function (x) { return !isBlank(x); }).concat([{ day: r.day, platform: r.platform, campaign: r.campaign || "", content: r.content || "", spend: dollars(r.spend_cents) }]); paintGrid(); $("#asRows").scrollIntoView({ block: "nearest" });
        }); });
      }).catch(fail9($("#asRecent"), "Ad spend"));
    }
    function loadGoal() {
      return sel9("analytics", "goals", function (q) { return q.eq("app", APP).order("year", { ascending: false }); }).then(function (rows) {
        rows = rows || [];
        var cur = rows.find(function (g) { return g.year === Number($("#gYear").value); });
        if (cur && !$("#gAmt").value) { $("#gAmt").value = dollars(cur.gross_goal_cents); $("#gNote").value = cur.note || ""; $("#gDate").value = cur.event_date || ""; }
        $("#gNow").innerHTML = table([["Year", function (g) { return esc(g.year); }], ["Goal", function (g) { return money(g.gross_goal_cents); }, 1], ["First event day", function (g) { return g.event_date ? esc(fmtDay(g.event_date, { year: "numeric" })) : "-"; }], ["Note", function (g) { return esc(g.note || ""); }]], rows, "No goal set yet.");
      }).catch(fail9($("#gNow"), "Goals"));
    }
    $("#gYear").addEventListener("change", function () { store.set("adm.year", Number($("#gYear").value)); $("#gAmt").value = ""; $("#gNote").value = ""; $("#gDate").value = ""; loadGoal(); });
    $("#gForm").addEventListener("submit", busy($("#gGo"), function () {
      var y = Number($("#gYear").value), c = toCents($("#gAmt").value), note = $("#gNote").value.trim(), ed = $("#gDate").value;
      $("#gErr").textContent = "";
      if (isNaN(c) || c <= 0) { $("#gErr").textContent = "Enter the goal in dollars, e.g. 1,000,000."; return; }
      return confirmAction({ title: "Set the " + y + " goal?", reason: false, confirmLabel: "Save goal", message: "The " + y + " gross sales goal becomes <b>" + money(c) + "</b>" + (ed ? ", first event day " + esc(fmtDay(ed, { year: "numeric" })) : "") + ". The Dashboard's % of goal uses it." }).then(function (ok) {
        if (!ok) return;
        var args = { p_app: APP, p_year: y, p_cents: c, p_note: note || null };
        if (ed) args.p_event_date = ed;   // left out when blank, so 09 keeps the stored date
        return rpc9("analytics", "admin_set_goal", args).then(function () { toast("Goal saved"); return loadGoal(); });
      });
    }));
    return Promise.all([loadGoal(), loadRecent()]);
  };
  function blankSpend() { return { day: "", platform: "", campaign: "", content: "", spend: "" }; }

  // ===================================================================================== 14. Entrants (replaces Paperform)
  var APP_STATUS = [["", "All statuses"], ["submitted", "Submitted"], ["accepted", "Accepted"], ["waitlist", "Waitlist"], ["declined", "Declined"], ["withdrawn", "Withdrawn"], ["draft", "Draft"]];
  // Placeholder categories until Katelyn sends the real Paperform questions (spec section 4).
  var APP_CATS = [["", "All categories"], ["concours", "Concours"], ["supercar", "Supercar"], ["gathering", "Gathering"], ["other", "Other"]];
  var PHOTO_BUCKET = "entrant-photos";
  /* admin_applications rows, read tolerantly: nested {profile, vehicle, photos} as pinned in Contract changes, or flat columns. */
  function appRow(a) {
    var p = a.profile || {}, vh = a.vehicle || {};
    return { id: a.id, status: a.status, category: a.category, submitted_at: a.submitted_at, decided_at: a.decided_at, decision_note: a.decision_note, class_assigned: a.class_assigned,
      name: p.name || a.name || "", email: p.email || a.email || "", profile: p, vehicle: vh, answers: a.answers || {}, waiver_name: a.waiver_name, waiver_signed_at: a.waiver_signed_at,
      car: [vh.year || a.vehicle_year, vh.make || a.make, vh.model || a.model].filter(Boolean).join(" ") || "-", photos: a.photos || vh.photos || [] };
  }
  VIEWS.entrants = function () {
    var year = curYear(), f = store.get("adm.enF", { status: "submitted", category: "", q: "" }), rows = [], shots = [];
    main.innerHTML = '<div class="view"><h1>Entrants</h1>' +
      '<form id="enForm" class="btns" role="search">' + yearSelect("enYear", year) +
      '<div class="field"><label for="enStatus">Status</label><select id="enStatus">' + APP_STATUS.map(function (s) { return '<option value="' + s[0] + '"' + (s[0] === f.status ? " selected" : "") + ">" + s[1] + "</option>"; }).join("") + "</select></div>" +
      '<div class="field"><label for="enCat">Category</label><select id="enCat">' + APP_CATS.map(function (s) { return '<option value="' + s[0] + '"' + (s[0] === f.category ? " selected" : "") + ">" + s[1] + "</option>"; }).join("") + "</select></div>" +
      '<div class="field" style="flex:1;min-width:200px"><label for="enQ">Search</label><input type="search" id="enQ" placeholder="Name, email, make or model" value="' + esc(f.q) + '"></div>' +
      '<button class="btn" type="submit" id="enGo" style="align-self:flex-end">Apply</button></form>' +
      '<section class="panel" aria-labelledby="hEnQ"><h2 id="hEnQ">Applications</h2><div class="btns"><button type="button" class="btn ghost sm" id="enAllCsv">Download these applications (all details, CSV)</button><span class="hint" id="enAllNote" role="status">Exports the list below as filtered: year, status, category and search. Set Status to All statuses for everything.</span></div><div id="enList"><p class="muted">Loading...</p></div></section>' +
      '<section class="panel" aria-labelledby="hEnS"><h2 id="hEnS">Stats</h2><p class="hint">For questions like "we got 120 applications for this kind of car - do we build an event?"</p><div id="enStats"><p class="muted">Loading...</p></div></section>' +
      '<section class="panel" aria-labelledby="hEnR"><h2 id="hEnR">Previous applicants</h2><p>Everyone who applied before, for the "applications are open" email.</p><div class="btns">' +
      '<div class="field"><label for="enFrom">Applied since</label><input type="number" id="enFrom" min="2020" max="2100" step="1" value="' + (year - 1) + '"></div><button type="button" class="btn" id="enCsv" style="align-self:flex-end">Download previous applicants CSV</button></div>' +
      '<p class="hint" id="enCsvNote" role="status"></p><div class="notice" style="margin-top:8px">The file has names and emails. Keep it in the marketing shared folder only and delete local copies after the send.</div></section></div>';
    function paint() {
      var c = $("#enCat").value, list = rows.filter(function (a) { return !c || a.category === c; });
      $("#enList").innerHTML = '<p class="hint" role="status">' + list.length + " application" + (list.length === 1 ? "" : "s") + (c ? " in " + esc(c) : "") + ".</p>" + table([
        ["Submitted", function (a) { return a.submitted_at ? fmtDT(a.submitted_at) : '<span class="muted">Not yet</span>'; }], ["Entrant", function (a) { return esc(a.name || "-") + '<div class="muted">' + esc(a.email) + "</div>"; }],
        ["Car", function (a) { return esc(a.car); }], ["Category", function (a) { return esc(a.category || "-"); }], ["Status", function (a) { return statusPill(a.status) + (a.class_assigned ? '<div class="hint">' + esc(a.class_assigned) + "</div>" : ""); }],
        ["Photos", function (a) { return n0(a.photos.length); }, 1], ["", function (a) { return '<button type="button" class="btn ghost sm" data-app="' + esc(a.id) + '">Open</button>'; }]
      ], list, "No applications match.");
      $$("[data-app]").forEach(function (b) { on(b, "click", function () { return openApplication(rows.find(function (a) { return a.id === b.dataset.app; }), shots, load); }); });
    }
    function load() {
      var y = Number($("#enYear").value); f = { status: $("#enStatus").value, category: $("#enCat").value, q: $("#enQ").value.trim() }; store.set("adm.enF", f);
      return Promise.all([
        rpc9("entrants", "admin_applications", { p_app: APP, p_year: y, p_status: f.status || null, p_q: f.q || null }).then(function (r) { rows = (r || []).map(appRow); paint(); }).catch(fail9($("#enList"), "Applications")),
        rpc9("entrants", "admin_stats", { p_app: APP, p_year: y }).then(renderEntrantStats).catch(fail9($("#enStats"), "Stats"))
      ]);
    }
    $("#enForm").addEventListener("submit", busy($("#enGo"), load));
    $("#enCat").addEventListener("change", paint);
    bindYear("enYear", load);
    on("enAllCsv", "click", function () {
      var c = $("#enCat").value, list = rows.filter(function (a) { return !c || a.category === c; });
      if (!list.length) { $("#enAllNote").textContent = "No applications in the list to download."; return; }
      // Every key any application has, so new form questions show up without a code change (Nic 2026-12-21).
      function keysOf(pick, skip) { var seen = {}, out = []; list.forEach(function (a) { Object.keys(pick(a) || {}).forEach(function (k) { if (!seen[k] && skip.indexOf(k) < 0) { seen[k] = 1; out.push(k); } }); }); return out; }
      function val(x) { return x == null ? "" : (typeof x === "object" ? (Array.isArray(x) ? x.map(function (y) { return typeof y === "object" ? JSON.stringify(y) : y; }).join("; ") : JSON.stringify(x)) : x); }
      function nice(k) { return k.replace(/_/g, " "); }
      var sys = ["id", "app", "user_id", "created_at", "updated_at"];
      var pk = keysOf(function (a) { return a.profile; }, ["name", "email"].concat(sys)), vk = keysOf(function (a) { return a.vehicle; }, ["photos"].concat(sys)), ak = keysOf(function (a) { return a.answers; }, []);
      var cols = [["Reference", function (a) { return String(a.id || "").slice(0, 8).toUpperCase(); }], ["Submitted", function (a) { return a.submitted_at ? fmtDT(a.submitted_at) : ""; }],
        ["Status", "status"], ["Category", "category"], ["Class assigned", "class_assigned"], ["Name", "name"], ["Email", "email"]]
        .concat(pk.map(function (k) { return ["Entrant: " + nice(k), function (a) { return val((a.profile || {})[k]); }]; }))
        .concat([["Car", "car"]]).concat(vk.map(function (k) { return ["Car: " + nice(k), function (a) { return val((a.vehicle || {})[k]); }]; }))
        .concat(ak.map(function (k) { return [nice(k), function (a) { return val((a.answers || {})[k]); }]; }))
        .concat([["Photos", function (a) { return a.photos.length; }], ["Waiver signed by", "waiver_name"], ["Waiver signed", function (a) { return a.waiver_signed_at ? fmtDT(a.waiver_signed_at) : ""; }],
          ["Decided", function (a) { return a.decided_at ? fmtDT(a.decided_at) : ""; }], ["Decision note", "decision_note"]]);
      // Photo links (Nic 2026-12-21): one column per photo, each a 30-day signed link.
      var maxP = 0; list.forEach(function (a) { maxP = Math.max(maxP, a.photos.length); });
      var paths = []; list.forEach(function (a) { a.photos.forEach(function (p) { if (p.storage_path) paths.push(p.storage_path); }); });
      $("#enAllNote").textContent = "Preparing photo links...";
      return signedUrls(paths, 30 * 86400).catch(function () { return null; }).then(function (m) {
        for (var i = 0; i < maxP; i++) (function (i) { cols.push(["Photo " + (i + 1) + " link", function (a) { var p = a.photos[i]; return p && m ? (m[p.storage_path] || "") : ""; }]); })(i);
        download("concours-applications-" + $("#enYear").value + "-" + todayStr() + ".csv", toCSV(cols, list));
        $("#enAllNote").textContent = list.length + " application" + (list.length === 1 ? "" : "s") + " downloaded with " + cols.length + " columns." +
          (m ? " Photo links work for 30 days; download again for fresh ones." : " Photo links could not be made right now; try again.") + " The file has names, emails and phone numbers: keep it in a shared Concours folder.";
      });
    });
    on("enCsv", "click", function () {
      var y = Number($("#enFrom").value);
      if (!Number.isInteger(y) || y < 2020 || y > 2100) { $("#enCsvNote").textContent = "Enter a year, e.g. " + (curYear() - 1) + "."; return; }
      $("#enCsvNote").textContent = "Preparing...";
      return rpc9("entrants", "admin_reopen_list", { p_app: APP, p_from_year: y }).then(function (r) {
        r = r || [];
        download("concours-previous-applicants-since-" + y + "-" + todayStr() + ".csv", toCSV([["email", "email"], ["name", "name"], ["vehicles", function (x) { return carList(x.vehicles); }], ["last_status", "last_status"]], r));
        $("#enCsvNote").textContent = r.length + " applicant" + (r.length === 1 ? "" : "s") + " downloaded.";
      }).catch(function (e) { $("#enCsvNote").textContent = e.message; });
    });
    return Promise.all([sel("entrants", "shots", function (q) { return q.order("sort"); }).then(function (s) { shots = s || []; }).catch(function () { shots = []; }), load()]);
  };
  function carList(vs) {
    if (!vs) return "";
    if (!Array.isArray(vs)) return String(vs);
    return vs.map(function (x) { return typeof x === "string" ? x : [x.year, x.make, x.model].filter(Boolean).join(" "); }).join("; ");
  }
  // admin_stats buckets: [{key, count}] as pinned, or an object {key: count}; both are shown as returned.
  function statRows(x) {
    if (!x) return [];
    if (Array.isArray(x)) return x.map(function (r) { return { key: r.key != null ? r.key : (r.status || r.category || r.make || r.decade || r.label || "-"), count: Number(r.count != null ? r.count : r.n) }; });
    return Object.keys(x).map(function (k) { return { key: k, count: Number(x[k]) }; }).sort(function (a, b) { return b.count - a.count; });
  }
  function renderEntrantStats(s) {
    s = s || {};
    function box(title, rows) {
      var top = rows.reduce(function (a, r) { return Math.max(a, r.count || 0); }, 0);
      return '<div><h3 style="margin-bottom:6px">' + esc(title) + "</h3>" + table([["", function (r) { return esc(r.key == null || r.key === "" ? "-" : r.key); }], ["Applications", function (r) { return n0(r.count); }, 1],
        ["", function (r) { return '<div class="meter" aria-hidden="true"><i style="width:' + (top ? 100 * r.count / top : 0) + '%"></i></div>'; }]], rows.slice(0, 20), "None yet.") +
        (rows.length > 20 ? '<p class="hint">and ' + (rows.length - 20) + " more</p>" : "") + "</div>";
    }
    $("#enStats").innerHTML = '<div class="grid two">' + box("By status", statRows(s.by_status)) + box("By category", statRows(s.by_category)) + box("By make", statRows(s.by_make)) + box("By decade", statRows(s.by_decade)) + "</div>";
  }
  function signedUrls(paths, secs) {
    if (!paths.length) return Promise.resolve({});
    return SB.ready.then(function () {
      if (!SB.ok) throw new Error("No connection to the server right now");
      return SB.client.storage.from(PHOTO_BUCKET).createSignedUrls(paths, secs || 900);
    }).then(function (r) {
      if (r.error) throw r.error;
      var m = {}; (r.data || []).forEach(function (x) { if (x.signedUrl && !x.error) m[x.path] = x.signedUrl; }); return m;
    });
  }
  function openApplication(a, shots, reload) {
    var label = {}; shots.forEach(function (s) { label[s.code] = s.label; });
    var have = {}; a.photos.forEach(function (p) { have[p.shot] = true; });
    var missing = shots.filter(function (s) { return s.required && !have[s.code]; }).map(function (s) { return s.label; });
    var vh = a.vehicle, p = a.profile, ans = a.answers || {};
    function kv(pairs) { return '<dl class="kv">' + pairs.filter(function (x) { return x[1] != null && x[1] !== ""; }).map(function (x) { return "<dt>" + esc(x[0]) + "</dt><dd>" + esc(x[1]) + "</dd>"; }).join("") + "</dl>"; }
    var undecided = a.status === "submitted" || a.status === "waitlist";
    return openDialog({
      title: a.car + " - " + (a.name || a.email), wide: true,
      body: '<div class="btns">' + statusPill(a.status) + (a.category ? pill(a.category) : "") + (a.class_assigned ? pill("Class: " + a.class_assigned, "ok") : "") + "</div>" +
        (missing.length ? '<div class="notice warn">Missing required photos: ' + esc(missing.join(", ")) + "</div>" : "") +
        '<div class="grid two"><div><h3>Entrant</h3>' + kv([["Name", a.name], ["Email", a.email], ["Phone", p.phone], ["Location", [p.city, p.state, p.country].filter(Boolean).join(", ")], ["Instagram", p.instagram]]) + "</div>" +
        "<div><h3>Car</h3>" + kv([["Year", vh.year], ["Make", vh.make], ["Model", vh.model], ["Body", vh.body], ["Chassis no.", vh.chassis_no], ["Colour", vh.color], ["Engine", vh.engine], ["Notes", vh.notes]]) + "</div></div>" +
        "<h3>Photos</h3>" + (a.photos.length ? '<div class="photos" id="enPhotos">' + a.photos.map(function (ph, i) { return '<figure><div class="ph" data-i="' + i + '">Loading photo...</div><figcaption>' + esc(label[ph.shot] || ph.shot) + "</figcaption></figure>"; }).join("") + "</div>" : '<p class="muted">No photos uploaded.</p>') +
        "<h3>Answers</h3>" + (Object.keys(ans).length ? kv(Object.keys(ans).map(function (k) { var x = ans[k]; return [k.replace(/_/g, " "), typeof x === "object" ? JSON.stringify(x) : x]; })) : '<p class="muted">No answers.</p>') +
        kv([["Waiver signed by", a.waiver_name], ["Waiver signed", a.waiver_signed_at ? fmtDT(a.waiver_signed_at) : ""], ["Submitted", a.submitted_at ? fmtDT(a.submitted_at) : ""], ["Decided", a.decided_at ? fmtDT(a.decided_at) : ""], ["Decision note", a.decision_note]]),
      buttons: (a.status === "draft" || a.status === "withdrawn" ? [] : [{ label: "Accept", value: "accepted" }, { label: "Waitlist", value: "waitlist", cls: "ghost" }, { label: "Decline", value: "declined", cls: "danger" }]
        .concat(a.status === "submitted" ? [] : [{ label: "Undo decision", value: "submitted", cls: "ghost" }]))
        .filter(function (b) { return b.value !== a.status; }).concat([{ label: "Close", value: "cancel", cls: "ghost" }]),
      focusButton: true,
      onOpen: function (b) {
        if (!a.photos.length) return;
        signedUrls(a.photos.map(function (x) { return x.storage_path; })).then(function (m) {
          a.photos.forEach(function (ph, i) {
            var box = $('.ph[data-i="' + i + '"]', b); if (!box) return;
            var u = m[ph.storage_path];
            box.innerHTML = u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener"><img src="' + esc(u) + '" alt="' + esc((label[ph.shot] || ph.shot) + " - " + a.car) + '" loading="lazy"></a>' : '<span class="muted">Photo not found</span>';
          });
        }).catch(function (e) { $$(".ph", b).forEach(function (x) { x.textContent = "Could not load photos: " + e.message; }); });
      }
    }).then(function (status) {
      if (!status || status === "cancel") return;
      return decideApplication(a, status, undecided).then(function (done) { if (done) return reload(); });
    });
  }
  function decideApplication(a, status, undecided) {
    var word = { accepted: "Accept", waitlist: "Waitlist", declined: "Decline", submitted: "Undo the decision on" }[status];
    return openDialog({
      title: word + " " + (a.name || a.email) + "'s " + a.car + "?",
      body: '<div class="notice' + (status === "declined" ? " warn" : "") + '">' + (undecided ? "" : "This changes a decision already made (" + esc(a.status) + "). ") + "The entrant sees the new status in the app.</div>" +
        (status === "accepted" || status === "waitlist" ? fld("dcClass", "Class", "text", a.class_assigned, { hint: "Optional, e.g. Pre-war American", attrs: ' maxlength="80"' }) : "") +
        fld("dcNote", "Note (required, saved with the decision)", "textarea", "", { required: true, attrs: ' minlength="3" maxlength="500"' }),
      buttons: [{ label: status === "submitted" ? "Undo decision" : word, value: "ok", cls: status === "declined" ? "danger" : "primary" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (v(b, "dcNote").length < 3) return "Enter a note (at least 3 characters)."; },
      collect: function (b) { return { cls: status === "accepted" || status === "waitlist" ? v(b, "dcClass") : null, note: v(b, "dcNote") }; }
    }).then(function (r) {
      if (!r) return false;
      return rpc9("entrants", "admin_decide", { p_id: a.id, p_status: status, p_class: r.cls || null, p_note: r.note }).then(function () { toast({ accepted: "Accepted", waitlist: "Moved to the waitlist", declined: "Declined", submitted: "Decision undone - back to submitted" }[status]); return true; });
    });
  }

  // ===================================================================================== 15. Staff (2026-10-29)
  /* Spec: audrain-apps/docs/2027-STAFF-BUILD-2026-10-29.md section 4; the calls are its sections 1-2 (back-end file 11).
     Roster-first join: a person can only join the staff app with an unused invite, so the invite list IS the roster
     before the event. Roles still change only through staff.admin_set_member (07-concours-security). Until 11 is applied
     each part shows "Not switched on yet - needs the 11 back-end file" instead of an error. */
  var NOT_ON11 = "Not switched on yet - needs the 11 back-end file.";
  function soft11(e) { if (isMissing(e)) { var x = new Error(NOT_ON11); x.notOn = true; x.raw = e.raw; throw x; } throw e; }
  function rpc11(schema, fn, args) { return rpc(schema, fn, args).catch(soft11); }
  function sel11(schema, table, build) { return sel(schema, table, build).catch(soft11); }
  function notOn11(what) { return '<div class="notice" role="status">' + (what ? "<b>" + esc(what) + ":</b> " : "") + esc(NOT_ON11) + "</div>"; }
  function fail11(el, what) { return function (e) { if (!e.notOn) console.warn(e); if (el) el.innerHTML = e.notOn ? notOn11(what) : errBlock(e); }; }
  function nullIfOff(e) { if (e.notOn) return null; throw e; }

  var ROLES = [["volunteer", "Volunteer"], ["staff", "Staff"], ["lead", "Lead"], ["admin", "Admin"], ["viewer", "Viewer (read only, personal details masked)"], ["support", "Support (look up orders, request refunds)"]];
  function roleRank(r) { return ["volunteer", "staff", "lead", "admin"].indexOf(r); }
  function roleLabel(r) { var x = ROLES.find(function (o) { return o[0] === r; }); return x ? x[1] : r || "-"; }
  // Used when a team has no colour yet; the same set as the staff app's sample teams.
  var TEAM_FALLBACK = ["#2266a8", "#c2410c", "#1b6e40", "#7c3aed", "#b42318", "#0e7490", "#a16207", "#be185d"];
  var ST = null;   // {me, override, members, teams, posts (null = 11 not applied)} - reloaded on every Staff tab
  function loadStaffCtx() {
    return Promise.all([
      sel("staff", "members", function (q) { return q.eq("app", APP).order("name"); }),
      sel("staff", "teams", function (q) { return q.eq("app", APP).order("name"); }),
      sel11("staff", "posts", function (q) { return q.eq("app", APP).order("sort").order("code"); }).catch(nullIfOff)
    ]).then(function (r) {
      var members = r[0] || [], me = members.find(function (m) { return SB.user && m.user_id === SB.user.id; }) || {};
      ST = { me: me, override: me.role === "admin" && !!me.can_override, members: members, posts: r[2],
        teams: (r[1] || []).slice().sort(function (a, b) { return (a.sort || 0) - (b.sort || 0) || String(a.name).localeCompare(b.name); }) };
      return ST;
    });
  }
  // What the signed-in admin may grant: only an override admin may invite or make admins (same rule as admin_set_member).
  function roleCeiling() { return ST.override ? "admin" : "lead"; }
  // A team's key is `name` (e.g. 'gates', used in members.team / shifts.team); people see `label` (11 pinned). A CSV may use any of them.
  function findTeam(n) { var k = low(n); return k ? ST.teams.find(function (t) { return low(t.name) === k; }) || ST.teams.find(function (t) { return low(t.label) === k || low(t.short_name) === k; }) || null : null; }
  function teamName(n) { var t = findTeam(n); return t ? t.label || t.name : n; }
  function teamColor(n) {
    var t = findTeam(n); if (t && /^#[0-9a-f]{6}$/i.test(t.color || "")) return t.color;
    var i = ST.teams.indexOf(t); if (i < 0) { i = 0; String(n || "").split("").forEach(function (c) { i += c.charCodeAt(0); }); }
    return TEAM_FALLBACK[i % TEAM_FALLBACK.length];
  }
  function inkOn(hex) { var n = parseInt(hex.slice(1), 16); return (0.2126 * (n >> 16 & 255) + 0.7152 * (n >> 8 & 255) + 0.0722 * (n & 255)) / 255 > 0.55 ? "#00112E" : "#ffffff"; }
  function swatch(n) { return '<span class="tsw" aria-hidden="true" style="background:' + esc(teamColor(n)) + '"></span>'; }
  function teamCell(n) { return n ? swatch(n) + esc(teamName(n)) : '<span class="muted">No team</span>'; }
  function member(uid) { return ST.members.find(function (m) { return m.user_id === uid; }) || null; }
  function who(uid) { var m = member(uid); return m ? (m.name || m.email) : (uid ? "Not on the roster" : "-"); }
  function postById(id) { return (ST.posts || []).find(function (p) { return p.id === id; }) || null; }
  function postByCode(c) { var k = low(c); return (ST.posts || []).find(function (p) { return low(p.code) === k; }) || null; }
  function postLabel(id) { var p = postById(id); return p ? p.code + " - " + p.name : (id ? "Unknown post" : "-"); }
  function fmtT(iso) { return iso ? new Date(iso).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }) : "-"; }
  function teamOptions(selected, blank) {
    return (blank ? '<option value="">' + esc(blank) + "</option>" : "") + ST.teams.filter(function (t) { return t.active !== false || t.name === selected; }).map(function (t) {
      return '<option value="' + esc(t.name) + '"' + (t.name === selected ? " selected" : "") + ">" + esc(t.label || t.name) + "</option>"; }).join("");
  }
  function memberOptions(selected, blank, list) {
    return (blank ? '<option value="">' + esc(blank) + "</option>" : "") + (list || ST.members).map(function (m) {
      return '<option value="' + esc(m.user_id) + '"' + (m.user_id === selected ? " selected" : "") + ">" + esc((m.name || m.email) + " (" + roleLabel(m.role) + (m.team ? ", " + teamName(m.team) : "") + ")") + "</option>"; }).join("");
  }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : (many || one + "s")); }

  var STAFF_TABS = [["board", "Live board"], ["invites", "Invites"], ["roster", "Roster"], ["teams", "Teams"], ["posts", "Posts"], ["shifts", "Shifts"]];
  var STAFF_VIEWS = {}, stTimer = null;
  VIEWS.staff = function () {
    var tab = store.get("adm.staffTab", "board");
    main.innerHTML = '<div class="view"><div class="head"><h1>Staff</h1></div><div class="stabs" role="group" aria-label="Staff sections">' +
      STAFF_TABS.map(function (t) { return '<button type="button" data-stab="' + t[0] + '" aria-pressed="false">' + t[1] + "</button>"; }).join("") + '</div><div id="stBody"></div></div>';
    $$("[data-stab]").forEach(function (b) { b.addEventListener("click", function () { staffTab(b.dataset.stab); }); });
    return staffTab(tab);
  };
  function staffTab(tab) {
    if (!STAFF_VIEWS[tab]) tab = "board";
    if (stTimer) { clearInterval(stTimer); state.timers = state.timers.filter(function (x) { return x !== stTimer; }); stTimer = null; }
    store.set("adm.staffTab", tab);
    $$("[data-stab]").forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.stab === tab); });
    $("#stBody").innerHTML = '<p class="muted" role="status">Loading...</p>';
    return loadStaffCtx().then(function () { return STAFF_VIEWS[tab]($("#stBody")); }).catch(function (e) { console.warn(e); $("#stBody").innerHTML = errBlock(e); });
  }

  // ------------------------------------------------------------------------------------- 15a. Invites
  var INV_ALIAS = { email: "email", e_mail: "email", name: "name", full_name: "name", role: "role", team: "team" };
  function readInviteCSV(rows) {
    var head = rows.length && rows[0].some(function (c) { return /^\s*e-?mail\s*$/i.test(c); }) ? rows[0] : null, cols = { email: 0, name: 1, role: 2, team: 3 }, unused = [];
    if (head) { cols = {}; head.forEach(function (h, i) { var k = INV_ALIAS[low(h).replace(/[\s-]+/g, "_")]; if (k && cols[k] == null) cols[k] = i; else if (low(h)) unused.push(h.trim()); }); }
    return { unused: unused, rows: (head ? rows.slice(1) : rows).map(function (r, i) {
      var o = { row: i + 1 }; ["email", "name", "role", "team"].forEach(function (k) { o[k] = cols[k] == null ? "" : String(r[cols[k]] || "").trim(); }); return o;
    }) };
  }
  /* Each row: {row, email, name, role, team, problem, note}. A problem row is not sent; a note (already on the roster or
     already invited) is sent and the server skips it. */
  function resolveInvites(parsed, invited) {
    var seen = {}, ceiling = roleCeiling(), have = {}, inv = {};
    ST.members.forEach(function (m) { have[low(m.email)] = true; });
    (invited || []).forEach(function (x) { if (!x.used_at) inv[low(x.email)] = true; });
    return parsed.rows.map(function (r) {
      var o = { row: r.row, email: r.email.toLowerCase(), name: r.name, role: low(r.role) || "volunteer", team: null, problem: "", note: "" };
      function bad(m) { if (!o.problem) o.problem = m; }
      if (!o.email) bad("Email is missing"); else if (!EMAIL_RE.test(o.email)) bad("Email is not valid");
      if (o.name.length > 120) bad("Name is too long");
      if (roleRank(o.role) < 0) bad('Unknown role "' + r.role + '" (volunteer, staff, lead or admin)');
      else if (roleRank(o.role) > roleRank(ceiling)) bad("Only an override admin can invite " + roleLabel(o.role).toLowerCase() + "s");
      if (r.team) { var t = findTeam(r.team); if (t) o.team = t.name; else bad('Unknown team "' + r.team + '"' + (ST.teams.length ? "" : " (no teams yet: add them under Teams)")); }
      if (!o.problem && seen[o.email]) bad("Listed twice (row " + seen[o.email] + ")");
      if (!o.problem) { seen[o.email] = o.row; if (have[o.email]) o.note = "Already on the roster - skipped"; else if (inv[o.email]) o.note = "Already invited - invite updated"; }
      return o;
    });
  }
  STAFF_VIEWS.invites = function (el) {
    var parsed = null, rows = null, invites = null;
    el.innerHTML = '<section class="panel" aria-labelledby="hInv"><h2 id="hInv">Invite people</h2>' +
      '<p class="hint">Only invited emails can join the staff app. Each person then signs in on their phone with that email. You can invite up to <b>' + esc(roleLabel(roleCeiling()).toLowerCase()) + "</b>" +
      (ST.override ? "." : "; inviting admins needs an admin with override access.") + "</p>" +
      '<div class="form">' + fld("ivFile", "CSV file", "file", "", { attrs: ' accept=".csv,text/csv"', hint: "Columns email, name, role, team (a header row is fine). Role blank = volunteer." }) +
      fld("ivPaste", "Or paste rows", "textarea", "", { hint: "Same format as the file" }) + "</div>" +
      '<div class="btns" style="margin-top:8px"><button type="button" class="btn ghost" id="ivPrev">Preview list</button><button type="button" class="btn ghost" id="ivTpl">Download template</button></div>' +
      '<div id="ivPreview" style="margin-top:10px"></div><p class="err" id="ivErr" role="alert"></p><div class="btns" style="margin-top:8px"><button type="button" class="btn" id="ivSend">Send invites</button></div></section>' +
      '<section class="panel" aria-labelledby="hInvL"><div class="head"><h2 id="hInvL">Invites</h2><div class="field" style="min-width:200px"><label for="ivQ">Filter</label><input type="search" id="ivQ" placeholder="Email, name, team"></div></div><div id="ivList" style="margin-top:10px"><p class="muted">Loading...</p></div></section>';
    function preview(text) { parsed = readInviteCSV(parseCSV(text)); rows = resolveInvites(parsed, invites); paintPreview(); }
    function paintPreview() {
      var ok = rows.filter(function (x) { return !x.problem; }).length, bad = rows.length - ok;
      $("#ivPreview").innerHTML = '<p role="status"><b>' + ok + "</b> ready to invite" + (bad ? ", <b>" + bad + "</b> with problems (will be skipped)" : "") + ".</p>" +
        (parsed.unused.length ? '<p class="hint">Columns not used: ' + esc(parsed.unused.join(", ")) + ". Known columns: email, name, role, team.</p>" : "") +
        table([["Row", function (x) { return n0(x.row); }, 1], ["Email", function (x) { return esc(x.email || "-"); }], ["Name", function (x) { return esc(x.name || "-"); }],
          ["Role", function (x) { return esc(roleLabel(x.role)); }], ["Team", function (x) { return x.team ? teamCell(x.team) : "-"; }],
          ["Check", function (x) { return x.problem ? pill(x.problem, "bad wrap") : x.note ? pill(x.note, "warn wrap") : pill("OK", "ok"); }]], rows, "The list is empty.");
      $$("#ivPreview tbody tr").forEach(function (tr, i) { if (rows[i] && rows[i].problem) tr.className = "bad"; });
    }
    $("#ivFile").addEventListener("change", function () {
      var f = $("#ivFile").files[0]; if (!f) return;
      if (f.size > 256 * 1024) { $("#ivPreview").innerHTML = errBlock("That file is too big. Invite at most 500 people at a time."); return; }
      f.text().then(preview);
    });
    $("#ivPrev").addEventListener("click", function () { preview($("#ivPaste").value); });
    $("#ivTpl").addEventListener("click", function () {
      var t = ST.teams[0];
      download("concours-staff-invites-template.csv", toCSV([["email", "email"], ["name", "name"], ["role", "role"], ["team", "team"]], [
        { email: "volunteer@example.com", name: "Example Volunteer", role: "volunteer", team: t ? t.name : "Team name" },
        { email: "lead@example.com", name: "Example Lead", role: "lead", team: t ? t.name : "Team name" }]));
    });
    on("ivSend", "click", function () {
      $("#ivErr").textContent = "";
      if (!rows) { $("#ivErr").textContent = "Upload a CSV file or paste rows, then preview the list."; return; }
      rows = resolveInvites(parsed, invites); paintPreview();
      var send = rows.filter(function (x) { return !x.problem; }), skipped = rows.length - send.length;
      if (!send.length) { $("#ivErr").textContent = "No valid rows to invite."; return; }
      if (send.length > 500) { $("#ivErr").textContent = "Invite at most 500 people at a time."; return; }
      var by = {}; send.forEach(function (x) { by[x.role] = (by[x.role] || 0) + 1; });
      return confirmAction({ title: "Invite " + plural(send.length, "person", "people") + "?", reason: false, confirmLabel: "Send invites",
        message: ROLES.filter(function (r) { return by[r[0]]; }).map(function (r) { return by[r[0]] + " x " + r[1]; }).join(", ") + ". They can join the staff app with these emails." +
          (by.admin ? "<br><b>Admins</b> can change the catalogue, comps and refunds." : "") +
          (skipped ? '<br><span class="err">' + plural(skipped, "row") + " with problems will be skipped.</span>" : "") }).then(function (ok) {
        if (!ok) return;
        return rpc11("staff", "admin_invite", { p_app: APP, p_rows: send.map(function (x) { return { email: x.email, name: x.name || null, role: x.role, team: x.team }; }) }).then(function (res) {
          // 11 pinned: {invited, refreshed, skipped, skipped_rows:[{row, email, reason}], errors:[{row, email, error}], off_domain:[email]}; row is 0-based in what was sent.
          res = res || {};
          var csvRow = function (r) { return send[r] ? send[r].row : "-"; };
          var inv = Number(res.invited || 0), ref = Number(res.refreshed || 0), sk = res.skipped_rows || [], er = res.errors || [], off = res.off_domain || [];
          toast(plural(inv, "new invite") + (ref ? ", " + ref + " updated" : "") + (sk.length ? ", " + sk.length + " skipped" : "") + (er.length ? ", " + er.length + " refused" : ""));
          if (!sk.length && !er.length && !off.length) return;
          return openDialog({ title: "Invites saved", focusButton: true, buttons: [{ label: "Done", value: "cancel", cls: "primary" }],
            body: "<p>" + plural(inv, "new invite") + (ref ? " and " + plural(ref, "updated invite") : "") + " saved.</p>" +
              (er.length ? '<h3>Refused by the server</h3>' + table([["Row", function (x) { return n0(csvRow(x.row)); }, 1], ["Email", function (x) { return esc(x.email || "-"); }], ["Why", function (x) { return pill(x.error || "Refused", "bad wrap"); }]], er, "") : "") +
              (sk.length ? '<h3 style="margin-top:10px">Skipped</h3>' + table([["Row", function (x) { return n0(csvRow(x.row)); }, 1], ["Email", function (x) { return esc(x.email || "-"); }], ["Why", function (x) { return esc(x.reason || "Skipped"); }]], sk, "") : "") +
              (off.length ? '<div class="notice warn" style="margin-top:10px"><b>' + plural(off.length, "address", "addresses") + " outside the staff email domains:</b> " + esc(off.join(", ")) + ". They are invited, but joining is still refused until their domain is allowed (staff.allowed_domains).</div>" : "") });
        }).then(function () { rows = null; parsed = null; $("#ivPreview").innerHTML = ""; $("#ivPaste").value = ""; $("#ivFile").value = ""; return loadList(); });
      });
    });
    function paintList() {
      var q = low($("#ivQ").value), list = invites.filter(function (x) { return !q || low([x.email, x.name, x.team, x.role].join(" ")).indexOf(q) >= 0; });
      var joined = invites.filter(function (x) { return x.used_at || x.joined; }).length;
      $("#ivList").innerHTML = '<div class="grid tiles">' + tile("Invited", n0(invites.length)) + tile("Joined", n0(joined), "Signed in to the staff app") + tile("Not joined yet", n0(invites.length - joined)) + "</div>" +
        '<p class="hint" role="status" style="margin-top:10px">' + list.length + " of " + invites.length + " invites</p>" + table([
          ["Email", function (x) { return esc(x.email); }], ["Name", function (x) { return esc(x.name || "-"); }], ["Role", function (x) { return esc(roleLabel(x.role)); }], ["Team", function (x) { return teamCell(x.team); }],
          ["Invited", function (x) { return fmtDT(x.invited_at) + (x.invited_by_email || x.invited_by ? '<div class="muted">by ' + esc(x.invited_by_email || who(x.invited_by)) + "</div>" : ""); }],
          ["Status", function (x) { return x.used_at || x.joined ? pill("Joined", "ok") + (x.used_at ? '<div class="hint">' + fmtDT(x.used_at) + "</div>" : "") : pill("Not joined", "warn"); }],
          ["", function (x) { return x.used_at || x.joined ? "" : '<button type="button" class="btn ghost sm" data-inv-rm="' + esc(x.email) + '">Revoke</button>'; }]
        ], list, invites.length ? "No invites match." : "No invites yet.");
      $$("[data-inv-rm]").forEach(function (b) {
        on(b, "click", function () {
          var em = b.dataset.invRm;
          return confirmAction({ title: "Revoke the invite for " + em + "?", danger: true, reason: false, confirmLabel: "Revoke invite",
            message: "<b>" + esc(em) + "</b> can no longer join the staff app. Someone already on the roster is not affected (change them under Roster)." }).then(function (ok) {
            if (!ok) return;
            return rpc11("staff", "admin_revoke_invite", { p_app: APP, p_email: em }).then(function (r) {
              toast(r && r.was_used ? em + " has already joined: switch them off under Roster instead" : "Invite revoked"); return loadList();
            });
          });
        });
      });
    }
    $("#ivQ").addEventListener("input", function () { if (invites) paintList(); });
    function loadList() {
      return rpc11("staff", "admin_invites", { p_app: APP }).then(function (r) { invites = r || []; paintList(); if (rows) { rows = resolveInvites(parsed, invites); paintPreview(); } })
        .catch(fail11($("#ivList"), "Invites"));
    }
    return loadList();
  };

  // ------------------------------------------------------------------------------------- 15b. Roster (roles via staff.admin_set_member)
  STAFF_VIEWS.roster = function (el) {
    var list = ST.members;
    el.innerHTML = '<section class="panel" aria-labelledby="hRos"><div class="head"><h2 id="hRos">Roster</h2><div class="field" style="min-width:200px"><label for="roQ">Filter</label><input type="search" id="roQ" placeholder="Name, email, team, role"></div></div>' +
      '<p class="hint">Everyone who has joined the staff app. Making someone an admin, or changing an admin or override access, needs an admin with override access' + (ST.override ? " (you have it)." : ".") +
      " Nobody can change their own access. Passwords: there is no email reset yet - an admin resets a password in the Supabase dashboard (Authentication, Users, the person, Send password recovery / set a new password).</p><div id=\"roList\" style=\"margin-top:10px\"></div></section>";
    function paint() {
      var q = low($("#roQ").value), rows = list.filter(function (m) { return !q || low([m.name, m.email, m.team, m.role].join(" ")).indexOf(q) >= 0; });
      $("#roList").innerHTML = table([
        ["Person", function (m) { return esc(m.name || "-") + '<div class="muted">' + esc(m.email) + "</div>"; }], ["Role", function (m) { return esc(roleLabel(m.role)) + (m.can_override ? " " + pill("Override", "warn") : ""); }],
        ["Team", function (m) { return teamCell(m.team); }], ["Status", function (m) { return m.active ? pill("Active", "ok") : pill("Off", "bad"); }],
        ["", function (m) { return m.user_id === ST.me.user_id ? '<span class="hint">You</span>' : '<button type="button" class="btn ghost sm" data-mem="' + esc(m.user_id) + '">Edit</button>'; }]
      ], rows, list.length ? "Nobody matches." : "Nobody has joined yet. Invite people first.");
      $$("[data-mem]").forEach(function (b) { on(b, "click", function () { return editMember(member(b.dataset.mem)); }); });
    }
    $("#roQ").addEventListener("input", paint);
    paint();
  };
  function editMember(m) {
    var locked = m.role === "admin" && !ST.override, ceiling = roleCeiling();
    return openDialog({
      title: "Edit " + (m.name || m.email),
      body: (locked ? '<div class="notice">' + esc(m.name || m.email) + " is an admin. Only an admin with override access can change an admin.</div>" : "") +
        '<div class="form">' + fld("f_role", "Role", "select", m.role, { disabled: locked, html: ROLES.map(function (r) {
          return '<option value="' + r[0] + '"' + (r[0] === m.role ? " selected" : "") + (roleRank(r[0]) > roleRank(ceiling) && r[0] !== m.role ? " disabled" : "") + ">" + r[1] + (roleRank(r[0]) > roleRank(ceiling) ? " (needs override)" : "") + "</option>"; }).join("") }) +
        fld("f_team", "Team", "select", m.team || "", { disabled: locked, html: teamOptions(m.team || "", "No team") + (m.team && !findTeam(m.team) ? '<option value="' + esc(m.team) + '" selected>' + esc(m.team) + " (not a team)</option>" : "") }) +
        fld("f_over", "Override access (apply, move and remove tickets)", "check", m.can_override, { disabled: !ST.override, hint: ST.override ? "Admins only" : "Needs an admin with override access" }) +
        fld("f_act", "Active (can sign in to the staff app)", "check", m.active, { disabled: locked }) + "</div>",
      buttons: locked ? [{ label: "Close", value: "cancel", cls: "ghost" }] : [{ label: "Save", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (v(b, "f_over") && v(b, "f_role") !== "admin") return "Override access is for admins only. Make the person an admin first, or untick it."; },
      collect: function (b) { return { role: v(b, "f_role"), team: v(b, "f_team"), over: v(b, "f_over"), active: v(b, "f_act") }; }
    }).then(function (d) {
      if (!d) return;
      var args = { p_app: APP, p_user_id: m.user_id, p_role: null, p_can_override: null, p_team: null, p_active: null }, changes = [];
      if (d.role !== m.role) { args.p_role = d.role; changes.push("Role " + roleLabel(m.role) + " to <b>" + roleLabel(d.role) + "</b>"); }
      if ((d.team || "") !== (m.team || "")) { args.p_team = d.team; changes.push("Team " + esc(m.team || "none") + " to <b>" + esc(d.team || "none") + "</b>"); }   // "" clears it
      if (ST.override && !!d.over !== !!m.can_override) { args.p_can_override = d.over; changes.push(d.over ? "<b>Gets override access</b>" : "<b>Loses override access</b>"); }
      if (!!d.active !== !!m.active) { args.p_active = d.active; changes.push(d.active ? "<b>Switched back on</b>" : "<b>Switched off</b> (cannot use the staff app)"); }
      if (!changes.length) return;
      return confirmAction({ title: "Change " + (m.name || m.email) + "?", reason: false, confirmLabel: "Save change", danger: d.active === false && m.active, message: changes.join("<br>") }).then(function (ok) {
        if (!ok) return;
        return rpc("staff", "admin_set_member", args).then(function () { toast("Roster updated"); return staffTab("roster"); });
      });
    });
  }

  // ------------------------------------------------------------------------------------- 15c. Teams
  STAFF_VIEWS.teams = function (el) {
    el.innerHTML = '<section class="panel" aria-labelledby="hTeams"><div class="head"><h2 id="hTeams">Teams</h2><button type="button" class="btn" id="tmNew">New team</button></div>' +
      '<p class="hint">Colour is used on the shift grid, the live board and the staff map. Radio channel and base post show on each person\'s phone.</p>' +
      (ST.teams.some(function (t) { return /^SAMPLE/.test(t.notes || ""); }) ? '<div class="notice warn" style="margin-top:10px">Some teams are <b>samples</b> (notes say SAMPLE). Check names, radio channels and leads before sending invites.</div>' : "") +
      '<div style="margin-top:10px">' + table([
        ["Team", function (t) { return teamCell(t.name) + '<div class="hint mono">' + esc(t.name) + "</div>"; }], ["Radio", function (t) { return esc(t.radio_channel || "-"); }],
        ["Lead", function (t) { return esc(t.lead_user_id || t.lead_user ? who(t.lead_user_id || t.lead_user) : "-"); }], ["Base post", function (t) { var p = postByCode(t.base_post); return esc(p ? p.code + " - " + p.name : t.base_post || "-"); }],
        ["People", function (t) { return n0(ST.members.filter(function (m) { return m.team === t.name && m.active; }).length); }, 1],
        ["Status", function (t) { return t.active === false ? pill("Off") : pill("Active", "ok"); }],
        ["", function (t) { return '<button type="button" class="btn ghost sm" data-team="' + esc(t.name) + '">Edit</button>'; }]
      ], ST.teams, "No teams yet. Add the teams before sending invites.") + "</div></section>";
    on("tmNew", "click", function () { return editTeam(null); });
    $$("[data-team]").forEach(function (b) { on(b, "click", function () { return editTeam(ST.teams.find(function (t) { return t.name === b.dataset.team; })); }); });
  };
  function teamKey(s) { return low(s).replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30); }
  function editTeam(t) {
    var d = t || { color: TEAM_FALLBACK[ST.teams.length % TEAM_FALLBACK.length], sort: ST.teams.length + 1, active: true };
    var leads = ST.members.filter(function (m) { return m.active && roleRank(m.role) >= roleRank("lead"); });
    return openDialog({
      title: t ? "Edit team " + (t.label || t.name) : "New team",
      body: '<div class="form">' + fld("f_label", "Team name", "text", d.label || d.name, { required: true, hint: "What people see, e.g. Gates & Ticketing", attrs: ' maxlength="80"' }) +
        fld("f_name", "Key", "text", d.name, { disabled: !!t, hint: t ? "The key links people and shifts to the team, so it cannot change" : "Short, lower case, e.g. gates. Blank = made from the name. Used in CSV files.", attrs: ' maxlength="30" spellcheck="false"' }) +
        fld("f_short", "Short name", "text", d.short_name, { hint: "For small screens, e.g. Gates", attrs: ' maxlength="30"' }) +
        fld("f_color", "Colour", "color", /^#[0-9a-f]{6}$/i.test(d.color || "") ? d.color : "#2266a8") + fld("f_radio", "Radio channel", "text", d.radio_channel, { hint: "e.g. Ch 3", attrs: ' maxlength="30"' }) +
        fld("f_lead", "Lead", "select", d.lead_user_id || d.lead_user || "", { html: memberOptions(d.lead_user_id || d.lead_user || "", "No lead yet", leads), hint: "People with the lead role or above" }) +
        fld("f_base", "Base post", "select", d.base_post || "", { html: '<option value="">None</option>' + (ST.posts || []).map(function (p) { return '<option value="' + esc(p.code) + '"' + (p.code === d.base_post ? " selected" : "") + ">" + esc(p.code + " - " + p.name) + "</option>"; }).join("") +
          (d.base_post && !postByCode(d.base_post) ? '<option value="' + esc(d.base_post) + '" selected>' + esc(d.base_post) + "</option>" : ""), hint: "Where the team reports" }) +
        fld("f_sort", "Sort order", "number", d.sort || 0, { attrs: ' step="1"' }) + fld("f_active", "Active", "check", d.active !== false) +
        fld("f_notes", "Notes", "textarea", d.notes, { wide: true, attrs: ' maxlength="500"' }) + "</div>",
      buttons: [{ label: "Save team", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) {
        if (!v(b, "f_label")) return "Enter the team name.";
        if (!t) {
          var k = v(b, "f_name") ? low(v(b, "f_name")) : teamKey(v(b, "f_label"));
          if (!/^[a-z0-9_-]{1,30}$/.test(k)) return "The key can only have lower case letters, numbers, dashes and underscores.";
          var dup = ST.teams.find(function (x) { return x.name === k || low(x.label) === low(v(b, "f_label")); });
          if (dup) return "There is already a team called " + (dup.label || dup.name) + ".";
        }
        if (!isInt(v(b, "f_sort"), -100000)) return "Sort order must be a whole number.";
      },
      collect: function (b) {
        return { name: t ? t.name : (v(b, "f_name") ? low(v(b, "f_name")) : teamKey(v(b, "f_label"))), label: v(b, "f_label"), short_name: v(b, "f_short") || null, color: v(b, "f_color"),
          radio_channel: v(b, "f_radio") || null, lead_user_id: v(b, "f_lead") || null, base_post: v(b, "f_base") || null, sort: Number(v(b, "f_sort") || 0), active: v(b, "f_active"), notes: v(b, "f_notes") || null };
      }
    }).then(function (p) {
      if (!p) return;
      return rpc11("staff", "admin_upsert_team", { p_app: APP, p: p }).then(function () { toast("Team saved"); return staffTab("teams"); });
    });
  }

  // ------------------------------------------------------------------------------------- 15d. Posts (list + map editor)
  // Fort Adams, for the plot when no post has a position yet.
  var FORT = { s: 41.4738, n: 41.4832, w: -71.3455, e: -71.3325 };
  // A real basemap for the posts editor (2026-10-29 INTEGRATION): the staff app's vendored Leaflet (same origin, no CDN),
  // loaded the first time the Posts tab opens. If it cannot load, the editor keeps the plain position plot.
  var leafletP = null;
  function loadLeaflet() {
    if (window.L) return Promise.resolve(true);
    if (!leafletP) leafletP = new Promise(function (res) {
      var css = document.createElement("link"); css.rel = "stylesheet"; css.href = "../staff/vendor/leaflet/leaflet.css"; document.head.appendChild(css);
      var s = document.createElement("script"); s.src = "../staff/vendor/leaflet/leaflet.js";
      s.onload = function () { res(!!window.L); }; s.onerror = function () { leafletP = null; res(false); };
      document.head.appendChild(s);
    });
    return leafletP;
  }
  STAFF_VIEWS.posts = function (el) {
    if (!ST.posts) { el.innerHTML = notOn11("Posts"); return; }
    loadLeaflet();
    var sample = ST.posts.some(function (p) { return p.sample || /^SAMPLE/.test(p.notes || ""); });
    el.innerHTML = '<section class="panel" aria-labelledby="hPosts"><div class="head"><h2 id="hPosts">Posts</h2><button type="button" class="btn" id="psEdit">Edit posts and map</button></div>' +
      (sample ? '<div class="notice warn" style="margin:10px 0">Some posts are <b>samples</b> (notes say SAMPLE). Replace them with the Fort Adams site plan before the event.</div>' : "") +
      '<p class="hint">Where people stand. The code is what the shift CSV uses (e.g. maingate). Staff see posts on their map and walking time to their next post.</p><div style="margin-top:10px">' + table([
        ["Code", function (p) { return '<span class="mono">' + esc(p.code) + "</span>"; }], ["Post", function (p) { return esc(p.name); }], ["Team", function (p) { return teamCell(p.team); }], ["Zone", function (p) { return esc(p.zone || "-"); }],
        ["Position", function (p) { return p.lat != null && p.lng != null ? '<span class="mono">' + Number(p.lat).toFixed(5) + ", " + Number(p.lng).toFixed(5) + "</span>" : '<span class="muted">Not placed</span>'; }],
        ["Status", function (p) { return p.active === false ? pill("Off") : pill("Active", "ok"); }], ["Notes", function (p) { return esc(p.notes || ""); }]
      ], ST.posts, "No posts yet. Use Edit posts and map to add them.") + "</div></section>";
    on("psEdit", "click", function () { return loadLeaflet().then(editPosts); });
  };
  function editPosts() {
    var orig = {}, rows = ST.posts.map(function (p) { orig[p.id] = p; return { id: p.id, code: p.code, name: p.name, team: p.team || "", zone: p.zone || "", lat: p.lat == null ? "" : String(p.lat), lng: p.lng == null ? "" : String(p.lng), active: p.active !== false, notes: p.notes || "" }; });
    var armed = -1, map = null;
    function readRows(b) {
      rows = $$("#psRows tr", b).filter(function (tr) { return $("[data-k=code]", tr); }).map(function (tr, i) {
        var o = { id: tr.dataset.id || undefined, notes: rows[i] ? rows[i].notes : "" };
        ["code", "name", "team", "zone", "lat", "lng"].forEach(function (k) { o[k] = $("[data-k=" + k + "]", tr).value.trim(); });
        o.code = o.code.toLowerCase();   // 11: post codes are lower-case keys
        o.active = $("[data-k=active]", tr).checked; return o;
      });
    }
    function paint(b) {
      $("#psRows", b).innerHTML = rows.map(function (p, i) {
        var lab = function (k, t) { return '<label class="sr" for="ps_' + k + i + '">Post ' + (i + 1) + " " + t + "</label>"; };
        return '<tr data-id="' + esc(p.id || "") + '"' + (i === armed ? ' class="armed"' : "") + "><td>" + lab("c", "code") + '<input id="ps_c' + i + '" data-k="code" type="text" maxlength="40" spellcheck="false" value="' + esc(p.code) + '" style="min-width:70px"></td>' +
          "<td>" + lab("n", "name") + '<input id="ps_n' + i + '" data-k="name" type="text" maxlength="80" value="' + esc(p.name) + '" style="min-width:150px"></td>' +
          "<td>" + lab("t", "team") + '<select id="ps_t' + i + '" data-k="team">' + teamOptions(p.team, "No team") + (p.team && !findTeam(p.team) ? '<option value="' + esc(p.team) + '" selected>' + esc(p.team) + "</option>" : "") + "</select></td>" +
          "<td>" + lab("z", "zone") + '<input id="ps_z' + i + '" data-k="zone" type="text" maxlength="40" value="' + esc(p.zone) + '" style="min-width:90px"></td>' +
          "<td>" + lab("a", "latitude") + '<input id="ps_a' + i + '" data-k="lat" type="text" inputmode="decimal" value="' + esc(p.lat) + '" style="min-width:100px"></td>' +
          "<td>" + lab("o", "longitude") + '<input id="ps_o' + i + '" data-k="lng" type="text" inputmode="decimal" value="' + esc(p.lng) + '" style="min-width:100px"></td>' +
          '<td><label class="check"><input type="checkbox" data-k="active"' + (p.active ? " checked" : "") + ' aria-label="Post ' + (i + 1) + ' active"></label></td>' +
          '<td><div class="btns"><button type="button" class="btn ' + (i === armed ? "" : "ghost ") + 'sm" data-place="' + i + '" aria-pressed="' + (i === armed) + '">' + (i === armed ? "Click the map" : "Place") + "</button>" +
          (p.id ? "" : '<button type="button" class="btn ghost sm" data-rm-post="' + i + '" aria-label="Remove new post ' + (i + 1) + '">Remove</button>') + "</div></td></tr>";
      }).join("") || '<tr><td colspan="8" class="empty">No posts yet. Add one, then place it on the map.</td></tr>';
      drawMap(b);
    }
    function placed() { return rows.map(function (p, i) { return { p: p, i: i }; }).filter(function (x) { return latOk(String(x.p.lat)) && lngOk(String(x.p.lng)); }); }
    function place(b, lat, lng) { if (armed < 0) return false; readRows(b); rows[armed].lat = lat.toFixed(6); rows[armed].lng = lng.toFixed(6); armed = -1; paint(b); return true; }
    // Same approach as the route editor: Leaflet when a page-level copy is present, else a plain position plot (no basemap).
    function drawMap(b) {
      var el = $("#psMap", b);
      if (window.L) {
        el.classList.remove("psplot");
        if (!map) { map = L.map(el).setView([41.478, -71.339], 16); L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "OpenStreetMap" }).addTo(map); map.on("click", function (e) { place(b, e.latlng.lat, e.latlng.lng); }); setTimeout(function () { if (map) map.invalidateSize(); }, 80); }
        map.eachLayer(function (ly) { if (!(ly instanceof L.TileLayer)) map.removeLayer(ly); });
        placed().forEach(function (x) { L.circleMarker([Number(x.p.lat), Number(x.p.lng)], { radius: 7, color: teamColor(x.p.team) }).bindTooltip(x.p.code || "").addTo(map); });
        return;
      }
      var pts = placed(), bb = { s: FORT.s, n: FORT.n, w: FORT.w, e: FORT.e };
      pts.forEach(function (x) { var la = Number(x.p.lat), lo = Number(x.p.lng); bb.s = Math.min(bb.s, la); bb.n = Math.max(bb.n, la); bb.w = Math.min(bb.w, lo); bb.e = Math.max(bb.e, lo); });
      var padLa = (bb.n - bb.s) * 0.08, padLo = (bb.e - bb.w) * 0.08; bb.s -= padLa; bb.n += padLa; bb.w -= padLo; bb.e += padLo;
      var W = 640, H = Math.round(W * (bb.n - bb.s) / ((bb.e - bb.w) * Math.cos(bb.s * Math.PI / 180)));
      H = Math.max(220, Math.min(520, H));
      var X = function (lo) { return (lo - bb.w) / (bb.e - bb.w) * W; }, Y = function (la) { return (bb.n - la) / (bb.n - bb.s) * H; }, g = "", k;
      for (k = 1; k < 8; k++) g += '<line class="gl" x1="' + (W * k / 8).toFixed(1) + '" x2="' + (W * k / 8).toFixed(1) + '" y1="0" y2="' + H + '"/><line class="gl" y1="' + (H * k / 8).toFixed(1) + '" y2="' + (H * k / 8).toFixed(1) + '" x1="0" x2="' + W + '"/>';
      pts.forEach(function (x) {
        var c = teamColor(x.p.team), cx = X(Number(x.p.lng)).toFixed(1), cy = Y(Number(x.p.lat)).toFixed(1);
        g += '<g><circle cx="' + cx + '" cy="' + cy + '" r="8" fill="' + esc(c) + '" stroke="#fff" stroke-width="2"' + (x.p.active ? "" : ' opacity=".45"') + '/><text class="tick" x="' + (+cx + 11) + '" y="' + (+cy + 5) + '">' + esc(x.p.code || "?") + "</text></g>";
      });
      el.classList.add("psplot");
      el.innerHTML = '<svg viewBox="0 0 ' + W + " " + H + '" width="100%" role="img" aria-label="Post positions, ' + pts.length + ' placed. Choose Place on a row, then click here to set its position; or type the latitude and longitude.">' +
        '<rect width="' + W + '" height="' + H + '" class="psbg"/>' + g + "</svg>";
      var svg = $("svg", el);
      svg.style.cursor = armed >= 0 ? "crosshair" : "default";
      svg.addEventListener("click", function (e) {
        var r = svg.getBoundingClientRect(); if (!r.width) return;
        place(b, bb.n - (e.clientY - r.top) / r.height * (bb.n - bb.s), bb.w + (e.clientX - r.left) / r.width * (bb.e - bb.w));
      });
    }
    return openDialog({
      title: "Edit posts", wide: true,
      body: '<p class="hint">Choose <b>Place</b> on a row, then click the map to set where that post is. ' + (window.L ? "" : "No map tiles in the portal yet, so this is a position plot of the Fort Adams area (north is up); check the coordinates against the site plan. ") +
        "Posts are never deleted: untick Active to retire one.</p>" + '<div id="psMap" class="psmap"></div>' +
        '<div class="tablewrap" style="margin-top:10px"><table><thead><tr><th scope="col">Code</th><th scope="col">Name</th><th scope="col">Team</th><th scope="col">Zone</th><th scope="col">Latitude</th><th scope="col">Longitude</th><th scope="col">Active</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody id="psRows"></tbody></table></div>' +
        '<div class="btns"><button type="button" class="btn ghost sm" id="psAdd">Add post</button></div>' + fld("psPaste", "Paste posts", "textarea", "", { hint: "One per line: code, name, team, zone, latitude, longitude" }) +
        '<div class="btns"><button type="button" class="btn ghost sm" id="psUse">Add pasted posts</button></div>',
      buttons: [{ label: "Save posts", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      onOpen: function (b) {
        paint(b);
        b.addEventListener("click", function (e) {
          var t = e.target.closest("button"); if (!t) return;
          readRows(b);
          if (t.id === "psAdd") { rows.push({ code: "", name: "", team: "", zone: "", lat: "", lng: "", active: true, notes: "" }); armed = rows.length - 1; }
          else if (t.id === "psUse") {
            parseCSV($("#psPaste", b).value).forEach(function (c) { if (c[0] && c[0].trim()) rows.push({ code: (c[0] || "").trim(), name: (c[1] || "").trim(), team: (findTeam(c[2]) || {}).name || (c[2] || "").trim(), zone: (c[3] || "").trim(), lat: (c[4] || "").trim(), lng: (c[5] || "").trim(), active: true, notes: "" }); });
            $("#psPaste", b).value = "";
          } else if (t.dataset.place) { var i = Number(t.dataset.place); armed = armed === i ? -1 : i; }
          else if (t.dataset.rmPost) { rows.splice(Number(t.dataset.rmPost), 1); armed = -1; }
          else return;
          paint(b);
        });
      },
      validate: function (b) {
        readRows(b);
        var seen = {}, i, p;
        for (i = 0; i < rows.length; i++) {
          p = rows[i];
          if (!/^[a-z0-9_-]{1,40}$/.test(p.code)) return "Post " + (i + 1) + ": the code must be 1 to 40 letters, numbers, dashes or underscores.";
          if (seen[low(p.code)] != null) return "Post " + (i + 1) + ": code " + p.code + " is used twice.";
          seen[low(p.code)] = i;
          if (!p.name) return "Post " + (i + 1) + " (" + p.code + ") needs a name.";
          if ((p.lat !== "" || p.lng !== "") && !(latOk(p.lat) && lngOk(p.lng))) return "Post " + p.code + " needs a valid latitude and longitude (or leave both blank).";
          if (p.team && !findTeam(p.team)) return "Post " + p.code + ": team " + p.team + " does not exist. Add it under Teams.";
        }
      },
      collect: function () { return rows; }
    }).then(function (list) {
      if (!list) return;
      var changed = list.map(function (p, i) {
        var o = { code: p.code, name: p.name, team: p.team || null, zone: p.zone || null, lat: p.lat === "" ? null : Number(p.lat), lng: p.lng === "" ? null : Number(p.lng), active: p.active, sort: (i + 1) * 10 };
        if (p.id) o.id = p.id;
        return o;
      }).filter(function (o) {
        var x = o.id && orig[o.id]; if (!x) return true;
        return ["code", "name", "team", "zone", "lat", "lng", "sort"].some(function (k) { return (x[k] == null ? null : x[k]) !== (o[k] == null ? null : o[k]); }) || (x.active !== false) !== o.active;
      });
      if (!changed.length) { toast("No changes"); return; }
      var off = changed.filter(function (o) { return o.id && !o.active && orig[o.id].active !== false; });
      var step = off.length ? confirmAction({ title: "Retire " + plural(off.length, "post") + "?", reason: false, danger: true, confirmLabel: "Save posts",
        message: esc(off.map(function (o) { return o.code; }).join(", ")) + " will no longer show on the staff map. Shifts already at " + (off.length === 1 ? "that post" : "those posts") + " keep it." }) : Promise.resolve(true);
      return step.then(function (ok) {
        if (!ok) return;
        return rpc11("staff", "admin_upsert_posts", { p_app: APP, p_rows: changed }).then(function (res) {
          // 11 pinned: {upserted, errors:[{row (0-based), code, error}], posts}. Good rows are saved even when some fail.
          var er = (res && res.errors) || [], n = res && res.upserted != null ? Number(res.upserted) : changed.length - er.length;
          toast(plural(n, "post") + " saved" + (er.length ? ", " + er.length + " not saved" : ""));
          return (er.length ? openDialog({ title: "Some posts were not saved", focusButton: true, buttons: [{ label: "Done", value: "cancel", cls: "primary" }],
            body: table([["Post", function (x) { return '<span class="mono">' + esc(x.code || (changed[x.row] || {}).code || "-") + "</span>"; }], ["Why", function (x) { return pill(x.error || "Not saved", "bad wrap"); }]], er, "") }) : Promise.resolve())
            .then(function () { return staffTab("posts"); });
        });
      });
    });
  }

  // ------------------------------------------------------------------------------------- 15e. Shifts (day grid, single edit, CSV import)
  // A typed time: 2027-10-02 08:00, 2027-10-02T08:00 or 10/2/2027 8:00 AM, read as the browser's local time (Eastern, like the editors).
  function parseWhen(s) {
    s = String(s || "").trim(); var m, y, mo, d, h, mi;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s))) { y = +m[1]; mo = +m[2]; d = +m[3]; h = +m[4]; mi = +m[5]; }
    else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2})\s*([AaPp][Mm])?$/.exec(s))) {
      mo = +m[1]; d = +m[2]; y = +m[3]; h = +m[4]; mi = +m[5];
      if (m[6]) { if (h < 1 || h > 12) return null; h = (h % 12) + (/p/i.test(m[6]) ? 12 : 0); }
    } else return null;
    var t = new Date(y, mo - 1, d, h, mi);
    return t.getFullYear() === y && t.getMonth() === mo - 1 && t.getDate() === d && t.getHours() === h && t.getMinutes() === mi ? t : null;
  }
  function splitTasks(s) { return String(s || "").split(/[;|\n]/).map(function (x) { return x.trim(); }).filter(Boolean); }
  var SH_ALIAS = { email: "email", e_mail: "email", team: "team", post: "post", post_code: "post", start: "start", starts: "start", starts_at: "start", end: "end", ends: "end", ends_at: "end",
    tasks: "tasks", task: "tasks", role_note: "role_note", note: "role_note", role: "role_note" };
  var SH_COLS = ["email", "team", "post", "start", "end", "tasks", "role_note"];
  function readShiftCSV(rows) {
    var head = rows.length && rows[0].some(function (c) { return /^\s*e-?mail\s*$/i.test(c); }) ? rows[0] : null, cols = { email: 0, team: 1, post: 2, start: 3, end: 4, tasks: 5, role_note: 6 }, unused = [];
    if (head) { cols = {}; head.forEach(function (h, i) { var k = SH_ALIAS[low(h).replace(/[\s-]+/g, "_")]; if (k && cols[k] == null) cols[k] = i; else if (low(h)) unused.push(h.trim()); }); }
    return { unused: unused, rows: (head ? rows.slice(1) : rows).map(function (r, i) {
      var o = { row: i + 1 }; SH_COLS.forEach(function (k) { o[k] = cols[k] == null ? "" : String(r[cols[k]] || "").trim(); }); return o;
    }) };
  }
  function resolveShifts(parsed) {
    return parsed.rows.map(function (r) {
      var o = { row: r.row, email: r.email.toLowerCase(), team: null, post: null, start: parseWhen(r.start), end: parseWhen(r.end), tasks: splitTasks(r.tasks), role_note: r.role_note, raw: r, problem: "", server: "" };
      function bad(m) { if (!o.problem) o.problem = m; }
      if (o.email && !EMAIL_RE.test(o.email)) bad("Email is not valid");
      if (r.team) { var t = findTeam(r.team); if (t) o.team = t.name; else bad('Unknown team "' + r.team + '"'); }
      if (r.post) { var p = postByCode(r.post); if (p) { o.post = p; if (!o.team && p.team) o.team = p.team; } else bad('Unknown post "' + r.post + '"'); }
      if (!o.email && !o.team) bad("No email: an open shift needs a team (or a post with a team)");
      if (!o.start) bad(r.start ? 'Start "' + r.start + '" is not a date and time' : "Start is missing");
      else if (!o.end) bad(r.end ? 'End "' + r.end + '" is not a date and time' : "End is missing");
      else if (o.end <= o.start) bad("End must be after start");
      else if (o.end - o.start > 24 * 3600000) bad("Longer than 24 hours");
      if (o.tasks.length > 20) bad("At most 20 tasks");
      if (o.role_note.length > 200) bad("Role note is too long");
      return o;
    });
  }
  // A shift is for a member (user_id), for an invitee who has not joined yet (email), or open to the whole team (neither) - 11 pinned.
  function shiftKey(s) { return s.user_id || (s.email ? "e:" + s.email : "open:" + (s.team || "")); }
  function shiftWho(s) { return s.user_id ? who(s.user_id) : s.email ? s.email + " (invited)" : "Open shift - " + teamName(s.team || "team"); }
  function shiftRow(x) { return { email: x.email || null, team: x.team, post_code: x.post ? x.post.code : null, starts_at: x.start.toISOString(), ends_at: x.end.toISOString(), tasks: x.tasks, role_note: x.role_note || null }; }
  STAFF_VIEWS.shifts = function (el) {
    var day = store.get("adm.shDay", "") || todayStr(), shifts = [], imp = null, parsed = null;
    el.innerHTML = '<section class="panel" aria-labelledby="hShifts"><div class="head"><h2 id="hShifts">Shifts</h2><div class="btns">' +
      '<div class="field"><label for="shDay">Day</label><input type="date" id="shDay" value="' + esc(day) + '"></div>' +
      '<div class="field"><label for="shTeam">Team</label><select id="shTeam">' + teamOptions("", "All teams") + "</select></div>" +
      '<button type="button" class="btn" id="shAdd" style="align-self:flex-end">Add shift</button></div></div><div id="shGrid" style="margin-top:12px"><p class="muted">Loading...</p></div></section>' +
      '<section class="panel" aria-labelledby="hShImp"><h2 id="hShImp">Import shifts from a CSV</h2><p class="hint">Columns email, team, post, start, end, tasks (role_note optional). Post is the post code (e.g. maingate). Times are Eastern, e.g. 2027-10-02 08:00. Separate tasks with ; . ' +
      "Blank team = the post's team, else the person's. Blank email = an open shift for the whole team. Invited people who have not joined yet can be booked by email. A row with the same person, team and start as a saved shift updates it.</p>" +
      '<div class="form">' + fld("shFile", "CSV file", "file", "", { attrs: ' accept=".csv,text/csv"' }) + fld("shPaste", "Or paste rows", "textarea", "") + "</div>" +
      '<div class="btns" style="margin-top:8px"><button type="button" class="btn ghost" id="shPrev">Preview</button><button type="button" class="btn ghost" id="shTpl">Download template</button><button type="button" class="btn" id="shImport">Check and import</button></div>' +
      '<p class="err" id="shErr" role="alert" style="margin-top:8px"></p><div id="shPreview" style="margin-top:10px"></div></section>';
    if (!ST.posts) { $("#shGrid").innerHTML = notOn11("Shifts"); }
    function load() {
      day = $("#shDay").value || todayStr(); store.set("adm.shDay", day);
      return sel11("staff", "shifts", function (q) { return q.eq("app", APP).lt("starts_at", dayAfter(day)).gt("ends_at", dayStart(day)).order("starts_at"); })
        .then(function (r) { shifts = r || []; paintGrid(); }).catch(fail11($("#shGrid"), "Shifts"));
    }
    function paintGrid() {
      var tf = $("#shTeam").value, list = shifts.filter(function (s) { return !tf || s.team === tf; });
      var d0 = new Date(day + "T00:00").getTime(), hr = function (iso) { return Math.max(0, Math.min(24, (new Date(iso).getTime() - d0) / 3600000)); };
      var lo = 24, hi = 0;
      list.forEach(function (s) { lo = Math.min(lo, Math.floor(hr(s.starts_at))); hi = Math.max(hi, Math.ceil(hr(s.ends_at))); });
      if (!list.length) { lo = 6; hi = 20; } if (hi - lo < 6) { hi = Math.min(24, lo + 6); lo = Math.max(0, hi - 6); }
      var people = {}, order = [];
      list.forEach(function (s) { var k = shiftKey(s); if (!people[k]) { people[k] = []; order.push(k); } people[k].push(s); });
      var tOf = function (k) { var s = people[k][0]; return s.team || (member(s.user_id) || {}).team || "~"; };
      order.sort(function (a, b) { return tOf(a).localeCompare(tOf(b)) || (people[a][0].user_id ? 0 : 1) - (people[b][0].user_id ? 0 : 1) || shiftWho(people[a][0]).localeCompare(shiftWho(people[b][0])); });
      var span = hi - lo, ticks = "", h;
      for (h = lo; h <= hi; h++) ticks += '<span style="left:' + (100 * (h - lo) / span).toFixed(3) + '%">' + (h % 12 || 12) + (h < 12 || h === 24 ? "a" : "p") + "</span>";
      var grid = '<div class="sgwrap" tabindex="0" aria-label="Shift grid, scrolls sideways"><div class="sg" style="--cols:' + span + '"><div class="sgrow sghead" aria-hidden="true"><div class="sgname">Person</div><div class="sgtrack">' + ticks + "</div></div>" +
        (order.length ? order.map(function (k) {
          var s0 = people[k][0], team = s0.team || (member(s0.user_id) || {}).team;
          return '<div class="sgrow' + (s0.user_id ? "" : " sgopen") + '"><div class="sgname">' + swatch(team) + esc(shiftWho(s0)) + '<div class="hint">' + esc(team ? teamName(team) : "No team") + '</div></div><div class="sgtrack">' + people[k].map(function (s) {
            var a = hr(s.starts_at), z = hr(s.ends_at), c = teamColor(s.team || team), p = postById(s.post_id);
            return '<button type="button" class="sgbar" data-shift="' + esc(s.id) + '" style="left:' + (100 * (a - lo) / span).toFixed(3) + "%;width:" + Math.max(1.5, 100 * (z - a) / span).toFixed(3) + "%;background:" + esc(c) + ";color:" + inkOn(c) +
              '" aria-label="' + esc(shiftWho(s) + ", " + fmtT(s.starts_at) + " to " + fmtT(s.ends_at) + (p ? " at " + p.name : "") + ". Edit") + '">' + esc(p ? p.code : teamName(s.team || "")) + "</button>";
          }).join("") + "</div></div>";
        }).join("") : '<p class="empty">No shifts on this day' + (tf ? " for " + esc(teamName(tf)) : "") + ".</p>") + "</div></div>";
      var teams = []; list.forEach(function (s) { var t = s.team || (member(s.user_id) || {}).team; if (t && teams.indexOf(t) < 0) teams.push(t); });
      $("#shGrid").innerHTML = '<p class="hint" role="status">' + plural(list.length, "shift") + " in " + plural(order.length, "row") + " on " + esc(fmtDay(day, { weekday: "long", year: "numeric" })) + ".</p>" + grid +
        (teams.length ? '<div class="legend">' + teams.map(function (t) { return "<span>" + swatch(t) + esc(teamName(t)) + "</span>"; }).join("") + "</div>" : "") +
        tableView("Show as a table", table([["Person", function (s) { return esc(shiftWho(s)); }], ["Team", function (s) { return teamCell(s.team); }], ["Post", function (s) { return esc(postLabel(s.post_id)); }],
          ["Start", function (s) { return fmtT(s.starts_at); }], ["End", function (s) { return fmtT(s.ends_at); }], ["Tasks", function (s) { return esc((s.tasks || []).join("; ") || "-"); }],
          ["", function (s) { return '<button type="button" class="btn ghost sm" data-shift="' + esc(s.id) + '">Edit</button>'; }]], list, ""));
      $$("[data-shift]", $("#shGrid")).forEach(function (b) { on(b, "click", function () { return editShift(shifts.find(function (s) { return s.id === b.dataset.shift; }), day).then(function (saved) { if (saved) return load(); }); }); });
    }
    $("#shDay").addEventListener("change", load);
    $("#shTeam").addEventListener("change", paintGrid);
    on("shAdd", "click", function () { return editShift(null, $("#shDay").value || todayStr()).then(function (saved) { if (saved) return load(); }); });
    function preview(text) { parsed = readShiftCSV(parseCSV(text)); imp = resolveShifts(parsed); paintImport(); }
    function paintImport(phase) {
      var bad = imp.filter(function (x) { return x.problem || x.server; }).length, saved = imp.filter(function (x) { return x.saved; }).length;
      $("#shPreview").innerHTML = '<p role="status">' + (phase === "saved" ? "<b>" + saved + "</b> saved" + (bad ? ", <b>" + bad + "</b> not saved (see Check)" : "") + "." :
        "<b>" + (imp.length - bad) + "</b> ready to import" + (bad ? ", <b>" + bad + "</b> with problems (will be skipped)" : "") + "." + (phase === "checked" ? " Checked with the server." : "")) + "</p>" +
        (parsed.unused.length ? '<p class="hint">Columns not used: ' + esc(parsed.unused.join(", ")) + ". Known columns: " + SH_COLS.join(", ") + ".</p>" : "") +
        (phase && bad ? '<div class="btns" style="margin-bottom:8px"><button type="button" class="btn ghost sm" id="shBadCsv">Download rows ' + (phase === "saved" ? "not saved" : "with problems") + "</button></div>" : "") +
        table([["Row", function (x) { return n0(x.row); }, 1], ["Email", function (x) { return esc(x.email || "Open shift"); }], ["Team", function (x) { return x.team ? teamCell(x.team) : "-"; }], ["Post", function (x) { return esc(x.post ? x.post.code : x.raw.post || "-"); }],
          ["Start", function (x) { return x.start ? esc(fmtDT(x.start.toISOString())) : esc(x.raw.start || "-"); }], ["End", function (x) { return x.end ? esc(fmtT(x.end.toISOString())) : esc(x.raw.end || "-"); }],
          ["Tasks", function (x) { return esc(x.tasks.join("; ") || "-"); }],
          ["Check", function (x) { return x.problem ? pill(x.problem, "bad wrap") : x.server ? pill("Server: " + x.server, "bad wrap") : x.saved ? pill("Saved", "ok") : pill("OK", "ok"); }]], imp, "The list is empty.");
      $$("#shPreview tbody tr").forEach(function (tr, i) { if (imp[i] && (imp[i].problem || imp[i].server)) tr.className = "bad"; });
      var bc = $("#shBadCsv"); if (bc) bc.addEventListener("click", function () {
        download("concours-shifts-not-saved-" + todayStr() + ".csv", toCSV(SH_COLS.map(function (k) { return [k, k]; }).concat([["problem", "problem"]]),
          imp.filter(function (x) { return x.problem || x.server; }).map(function (x) { return Object.assign({}, x.raw, { problem: x.problem || x.server }); })));
      });
    }
    $("#shFile").addEventListener("change", function () {
      var f = $("#shFile").files[0]; if (!f) return;
      if (f.size > 1024 * 1024) { $("#shPreview").innerHTML = errBlock("That file is too big. Import at most 2,000 shifts at a time."); return; }
      f.text().then(preview);
    });
    $("#shPrev").addEventListener("click", function () { preview($("#shPaste").value); });
    $("#shTpl").addEventListener("click", function () {
      var p = (ST.posts || [])[0], t = ST.teams[0];
      download("concours-shifts-template.csv", toCSV(SH_COLS.map(function (k) { return [k, k]; }), [
        { email: "volunteer@example.com", team: t ? t.name : "team", post: p ? p.code : "maingate", start: "2027-10-02 07:30", end: "2027-10-02 12:00", tasks: "Scan tickets; Hand out maps", role_note: "" },
        { email: "lead@example.com", team: "", post: p ? p.code : "maingate", start: "10/2/2027 12:00 PM", end: "10/2/2027 5:00 PM", tasks: "Run the lane", role_note: "Lane lead" },
        { email: "", team: t ? t.name : "team", post: "", start: "2027-10-02 16:00", end: "2027-10-02 19:00", tasks: "Open shift: anyone on the team", role_note: "" }]));
    });
    /* Two calls: a dry run first (p_dry_run = true saves nothing and returns the server's error rows), then the real one after
       the confirm. errors[].row is the 0-based index in what was sent. */
    on("shImport", "click", function () {
      $("#shErr").textContent = "";
      if (!imp) { $("#shErr").textContent = "Upload a CSV file or paste rows, then preview."; return; }
      imp = resolveShifts(parsed); paintImport();
      var send = imp.filter(function (x) { return !x.problem; });
      if (!send.length) { $("#shErr").textContent = "No valid rows to import."; return; }
      if (send.length > 2000) { $("#shErr").textContent = "Import at most 2,000 shifts at a time."; return; }
      return rpc11("staff", "admin_upsert_shifts", { p_app: APP, p_rows: send.map(shiftRow), p_dry_run: true }).then(function (dry) {
        ((dry && dry.errors) || []).forEach(function (e) { var x = send[e.row]; if (x) x.server = e.error || e.message || "Not saved"; });
        paintImport("checked");
        var good = send.filter(function (x) { return !x.server; });
        if (!good.length) { $("#shErr").textContent = "The server refused every row. See Check below."; return; }
        var days = good.map(function (x) { return x.start.getTime(); }).sort(function (a, b) { return a - b; }), skip = imp.length - good.length;
        return confirmAction({ title: "Import " + plural(good.length, "shift") + "?", reason: false, confirmLabel: "Import shifts",
          message: plural(good.length, "shift") + " from " + esc(fmtDT(new Date(days[0]).toISOString())) + " to " + esc(fmtDT(new Date(days[days.length - 1]).toISOString())) +
            (dry && dry.inserted != null ? ": " + n0(dry.inserted) + " new, " + n0(dry.updated) + " updating a saved shift" : "") + "." +
            (skip ? '<br><span class="err">' + plural(skip, "row") + " with problems will be skipped (see Check).</span>" : "") }).then(function (ok) {
          if (!ok) return;
          return rpc11("staff", "admin_upsert_shifts", { p_app: APP, p_rows: good.map(shiftRow) }).then(function (res) {
            ((res && res.errors) || []).forEach(function (e) { var x = good[e.row]; if (x) x.server = e.error || e.message || "Not saved"; });
            good.forEach(function (x) { if (!x.server) x.saved = true; });
            var n = good.filter(function (x) { return x.saved; }).length;
            toast(plural(n, "shift") + " saved" + (imp.length - n ? ", " + (imp.length - n) + " not saved" : ""));
            paintImport("saved");
            return load();
          });
        });
      });
    });
    return ST.posts ? load() : null;
  };
  function editShift(s, day) {
    var d = s || { starts_at: new Date(day + "T08:00").toISOString(), ends_at: new Date(day + "T12:00").toISOString(), tasks: [] };
    var cur = d.user_id || (d.email ? "e:" + d.email : s ? "open" : "");
    var people = '<option value="">Choose a person</option><option value="open"' + (cur === "open" ? " selected" : "") + ">Open shift - anyone on the team</option>" +
      (d.email ? '<option value="e:' + esc(d.email) + '" selected>' + esc(d.email) + " (invited, not joined)</option>" : "") +
      memberOptions(d.user_id || "", "", ST.members.filter(function (m) { return m.active || m.user_id === d.user_id; }));
    return openDialog({
      title: s ? "Edit shift - " + shiftWho(s) : "Add shift", wide: true,
      body: '<div class="form">' + fld("f_who", "Person", "select", cur, { html: people, required: true, wide: true, hint: "People on the roster. To book someone invited but not joined yet, use the CSV import with their email." }) +
        fld("f_team", "Team", "select", d.team || "", { html: teamOptions(d.team || "", "The person's team") }) +
        fld("f_post", "Post", "select", d.post_id || "", { html: '<option value="">No post</option>' + (ST.posts || []).filter(function (p) { return p.active !== false || p.id === d.post_id; }).map(function (p) { return '<option value="' + esc(p.id) + '"' + (p.id === d.post_id ? " selected" : "") + ">" + esc(p.code + " - " + p.name) + "</option>"; }).join("") }) +
        fld("f_start", "Starts", "datetime-local", toLocalInput(d.starts_at), { required: true }) + fld("f_end", "Ends", "datetime-local", toLocalInput(d.ends_at), { required: true }) +
        fld("f_note", "Role note", "text", d.role_note, { hint: "e.g. Lane lead", attrs: ' maxlength="200"' }) +
        fld("f_tasks", "Tasks", "textarea", (d.tasks || []).join("\n"), { wide: true, hint: "One per line" }) + "</div>",
      buttons: [{ label: "Save shift", value: "save" }].concat(s ? [{ label: "Delete shift", value: "delete", cls: "danger" }] : []).concat([{ label: "Cancel", value: "cancel", cls: "ghost" }]),
      validate: function (b, val) {
        if (val === "delete") return;
        var w = v(b, "f_who"), p = postById(v(b, "f_post"));
        if (!w) return "Choose a person, or Open shift.";
        if (w === "open" && !v(b, "f_team") && !(p && p.team)) return "An open shift needs a team.";
        var a = v(b, "f_start"), z = v(b, "f_end"); if (!a || !z) return "Enter the start and end.";
        if (new Date(z) <= new Date(a)) return "The end must be after the start.";
        if (new Date(z) - new Date(a) > 24 * 3600000) return "A shift can be at most 24 hours.";
        if (splitTasks(v(b, "f_tasks")).length > 20) return "At most 20 tasks.";
      },
      collect: function (b, val) {
        if (val === "delete") return { _delete: true };
        var w = v(b, "f_who"), pid = v(b, "f_post") || null, p = postById(pid), m = member(w) || {};
        return { user_id: w === "open" || /^e:/.test(w) ? null : w, email: /^e:/.test(w) ? w.slice(2) : null, team: v(b, "f_team") || (p && p.team) || m.team || null, post_id: pid,
          starts_at: fromLocalInput(v(b, "f_start")), ends_at: fromLocalInput(v(b, "f_end")), role_note: v(b, "f_note") || null, tasks: splitTasks(v(b, "f_tasks")) };
      }
    }).then(function (row) {
      if (!row) return false;
      var step = row._delete ? confirmAction({ title: "Delete this shift?", reason: false, danger: true, confirmLabel: "Delete shift",
        message: esc(shiftWho(s)) + ", " + esc(fmtDT(s.starts_at)) + " to " + esc(fmtT(s.ends_at)) + (s.post_id ? " at " + esc(postLabel(s.post_id)) : "") + ". It disappears from their phone." }) : Promise.resolve(true);
      return step.then(function (ok) {
        if (!ok) return false;
        if (s) row.id = s.id;
        return rpc11("staff", "admin_upsert_shifts", { p_app: APP, p_rows: [row] }).then(function (res) {
          var e = res && res.errors && res.errors[0]; if (e) throw new Error(e.error || e.message || "The shift was not saved");
          toast(row._delete ? "Shift deleted" : "Shift saved"); return true;
        });
      });
    });
  }

  // ------------------------------------------------------------------------------------- 15f. Live board (polls every 20 s)
  /* The portal has no realtime subscriptions, so the board polls: staff.checkin_board (latest check-in per person),
     shifts running now, staff.incidents_feed, the newest alerts (staff.announcements) and staff.alert_status for each. */
  var INC_KINDS = { lost_found: "Lost and found", medical: "Medical", security: "Security", guest: "Guest", facilities: "Facilities", other: "Other" };
  function incPill(s) { return pill(s || "open", { open: "bad", assigned: "warn", closed: "ok" }[s] || ""); }
  // Lost and found fields are columns in 11 (item, found_at_post, returned_to); a details jsonb with the same keys also works.
  function lf(i, k) { var d = i.details && typeof i.details === "object" ? i.details : {}; return i[k] != null ? i[k] : d[k]; }
  function incText(i) { return typeof i.details === "string" ? i.details : (i.details && i.details.text) || ""; }
  function incWhere(i) { return i.post_id ? (i.post_code && i.post_name ? i.post_code + " - " + i.post_name : postLabel(i.post_id)) : i.lat != null ? Number(i.lat).toFixed(5) + ", " + Number(i.lng).toFixed(5) : "-"; }
  function incTitle(i) { return lf(i, "item") || i.title || INC_KINDS[i.kind] || "incident"; }
  STAFF_VIEWS.board = function (el) {
    var openAlerts = {}, incFilter = store.get("adm.incF", "active"), data = {};
    el.innerHTML = '<p class="hint" id="lbAsOf" role="status">Loading...</p>' +
      '<section aria-labelledby="hLbT"><h2 id="hLbT" class="sr">Now</h2><div id="lbTiles" class="grid tiles"></div></section>' +
      '<section class="panel" aria-labelledby="hLbIn"><h2 id="hLbIn">Checked in, by team</h2><div id="lbIn"></div></section>' +
      '<section class="panel" aria-labelledby="hLbInc"><div class="head"><h2 id="hLbInc">Incidents</h2><div class="segmented" role="group" aria-label="Show incidents"><button type="button" data-incf="active" aria-pressed="' + (incFilter === "active") + '">Open</button><button type="button" data-incf="all" aria-pressed="' + (incFilter === "all") + '">All</button></div></div><div id="lbInc" style="margin-top:10px"></div></section>' +
      '<section class="panel" aria-labelledby="hLbAl"><h2 id="hLbAl">Alerts</h2><p class="hint">Who has and has not acknowledged each alert sent to staff phones.</p><div id="lbAl"></div></section>' +
      '<section class="panel" aria-labelledby="hLbLf"><div class="head"><h2 id="hLbLf">Lost and found</h2><button type="button" class="btn ghost" id="lfNew">Log a found item</button></div><div id="lbLf" style="margin-top:10px"></div></section>';
    $$("[data-incf]", el).forEach(function (b) { b.addEventListener("click", function () { incFilter = b.dataset.incf; store.set("adm.incF", incFilter); $$("[data-incf]", el).forEach(function (x) { x.setAttribute("aria-pressed", x.dataset.incf === incFilter); }); paintIncidents(); }); });
    on("lfNew", "click", function () { return logFound().then(refresh); });
    function load() {
      var now = new Date().toISOString();
      return Promise.all([
        rpc11("staff", "checkin_board", { p_app: APP }).then(function (r) { data.checkins = r || []; }, function (e) { data.checkins = e; }),
        sel11("staff", "shifts", function (q) { return q.eq("app", APP).lte("starts_at", now).gt("ends_at", now); }).then(function (r) { data.now = r || []; }, function (e) { data.now = e; }),
        rpc11("staff", "incidents_feed", { p_app: APP, p_limit: 500 }).then(function (r) { data.incidents = r || []; }, function (e) { data.incidents = e; }),
        sel("staff", "announcements", function (q) { return q.eq("app", APP).order("created_at", { ascending: false }).limit(12); }).then(function (r) {
          data.alerts = r || [];
          // Ack lists for the 8 newest; older ones load when asked.
          return Promise.all(data.alerts.slice(0, 8).map(function (a) { return rpc11("staff", "alert_status", { p_alert_id: a.id }).then(function (s) { a._st = s || {}; }, function (e) { a._st = e; }); }));
        }, function (e) { data.alerts = e; })
      ]).then(paint);
    }
    function paint() {
      $("#lbAsOf").textContent = "Updated " + fmtT(new Date().toISOString()) + " - refreshes every 20 seconds.";
      paintIn(); paintIncidents(); paintAlerts(); paintLost();
    }
    function paintIn() {
      var c = data.checkins;
      if (c instanceof Error) { fail11($("#lbIn"), "Check-ins")(c); $("#lbTiles").innerHTML = ""; return; }
      // checkin_board is the latest check-in per person ever; the board counts today's (Eastern) only.
      var since = new Date(dayStart(todayStr())).getTime(), last = {};
      c.forEach(function (x) { if (new Date(x.at).getTime() >= since && (!last[x.user_id] || x.at > last[x.user_id].at)) last[x.user_id] = x; });
      var onPost = [], brk = [], out = [];
      Object.keys(last).forEach(function (uid) { var x = last[uid]; (x.kind === "in" ? onPost : x.kind === "break" ? brk : out).push(x); });
      var missing = Array.isArray(data.now) ? data.now.filter(function (s) { var x = s.user_id && last[s.user_id]; return s.user_id && (!x || x.kind === "out"); }) : [];
      var incOpen = Array.isArray(data.incidents) ? data.incidents.filter(function (i) { return i.status !== "closed" && i.kind !== "lost_found"; }).length : null;
      $("#lbTiles").innerHTML = tile("On post", n0(onPost.length), "Checked in now") + tile("On break", n0(brk.length)) + tile("Checked out", n0(out.length), "Today") +
        tile("Due, not checked in", Array.isArray(data.now) ? n0(missing.length) : "-", "Shift running now") + tile("Open incidents", incOpen == null ? "-" : n0(incOpen));
      var teams = {}, names = [];
      onPost.concat(brk).forEach(function (x) {
        var p = postById(x.post_id), t = x.team || (member(x.user_id) || {}).team || (p && p.team) || "No team";
        if (!teams[t]) { teams[t] = []; names.push(t); } teams[t].push(x);
      });
      names.sort(function (a, b) { var ia = ST.teams.indexOf(findTeam(a)), ib = ST.teams.indexOf(findTeam(b)); return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b); });
      $("#lbIn").innerHTML = (names.length ? '<div class="grid two">' + names.map(function (t) {
        return '<div class="lbteam"><h3>' + swatch(t) + esc(teamName(t)) + ' <span class="muted">(' + teams[t].length + ")</span></h3>" + table([
          ["Person", function (x) { return esc(x.name || who(x.user_id)); }],
          ["Where", function (x) { return esc(x.post_id ? (x.post_code && x.post_name ? x.post_code + " - " + x.post_name : postLabel(x.post_id)) : x.lat != null ? "Location shared" : "-"); }],
          ["Status", function (x) { return x.kind === "break" ? pill("Break", "warn") : pill("On post", "ok"); }], ["Since", function (x) { return fmtT(x.at); }]], teams[t], "") + "</div>";
      }).join("") + "</div>" : '<p class="empty">Nobody is checked in right now.</p>') +
        (missing.length ? '<h3 style="margin:14px 0 6px">Due now, not checked in</h3>' + table([["Person", function (s) { return esc(shiftWho(s)); }], ["Team", function (s) { return teamCell(s.team); }],
          ["Post", function (s) { return esc(postLabel(s.post_id)); }], ["Shift", function (s) { return fmtT(s.starts_at) + " to " + fmtT(s.ends_at); }]], missing, "") : "");
    }
    function paintIncidents() {
      var list = data.incidents;
      if (!list) return;
      if (list instanceof Error) return fail11($("#lbInc"), "Incidents")(list);
      var rows = list.filter(function (i) { return i.kind !== "lost_found" && (incFilter === "all" || i.status !== "closed"); });
      $("#lbInc").innerHTML = table([
        ["Reported", function (i) { return fmtT(i.created_at) + '<div class="muted">' + esc(i.reported_by_name || who(i.reported_by)) + "</div>"; }], ["Kind", function (i) { return pill(INC_KINDS[i.kind] || i.kind); }],
        ["What", function (i) { return "<b>" + esc(i.title || "-") + "</b>" + (incText(i) ? '<div class="hint">' + esc(incText(i)) + "</div>" : ""); }],
        ["Where", function (i) { return esc(incWhere(i)); }], ["Assigned", function (i) { return esc(i.assigned_to ? i.assigned_to_name || who(i.assigned_to) : "-"); }], ["Status", function (i) { return incPill(i.status); }],
        ["", function (i) { return '<div class="btns">' + (i.status !== "closed" ? '<button type="button" class="btn ghost sm" data-inc-as="' + esc(i.id) + '">Assign</button>' : "") +
          '<button type="button" class="btn ghost sm" data-inc-nt="' + esc(i.id) + '">Notes' + (i.notes_count ? " (" + n0(i.notes_count) + ")" : "") + "</button>" + (i.status !== "closed" ? '<button type="button" class="btn sm" data-inc-cl="' + esc(i.id) + '">Close</button>' : "") + "</div>"; }]
      ], rows, incFilter === "all" ? "No incidents reported." : "No open incidents.");
      bindInc($("#lbInc"));
    }
    function paintLost() {
      var list = data.incidents;
      if (!list) return;
      if (list instanceof Error) { $("#lfNew").hidden = true; return fail11($("#lbLf"), "Lost and found")(list); }
      var rows = list.filter(function (i) { return i.kind === "lost_found"; });
      $("#lbLf").innerHTML = table([
        ["Logged", function (i) { return fmtDT(i.created_at) + '<div class="muted">' + esc(i.reported_by_name || who(i.reported_by)) + "</div>"; }], ["Item", function (i) { return "<b>" + esc(lf(i, "item") || i.title || "-") + "</b>" + (incText(i) ? '<div class="hint">' + esc(incText(i)) + "</div>" : ""); }],
        ["Found at", function (i) { var fp = lf(i, "found_at_post"); return esc(fp ? (i.found_at_post_code ? i.found_at_post_code : postById(fp) ? postLabel(fp) : fp) : i.post_id ? incWhere(i) : "-"); }],
        ["Status", function (i) { return lf(i, "returned_to") ? pill("Returned", "ok") : incPill(i.status); }], ["Returned to", function (i) { return esc(lf(i, "returned_to") || "-"); }],
        ["", function (i) { return '<div class="btns">' + (i.status !== "closed" ? '<button type="button" class="btn sm" data-lf-ret="' + esc(i.id) + '">Returned</button>' : "") + '<button type="button" class="btn ghost sm" data-inc-nt="' + esc(i.id) + '">Notes</button></div>'; }]
      ], rows, "Nothing logged yet. Staff log found items from their phones, or use Log a found item.");
      bindInc($("#lbLf"));
    }
    function inc(id) { return (data.incidents || []).find(function (i) { return String(i.id) === String(id); }); }
    function bindInc(root) {
      $$("[data-inc-as]", root).forEach(function (b) { on(b, "click", function () { return assignIncident(inc(b.dataset.incAs)).then(refresh); }); });
      $$("[data-inc-cl]", root).forEach(function (b) { on(b, "click", function () { return closeIncident(inc(b.dataset.incCl)).then(refresh); }); });
      $$("[data-inc-nt]", root).forEach(function (b) { on(b, "click", function () { return incidentNotes(inc(b.dataset.incNt)).then(refresh); }); });
      $$("[data-lf-ret]", root).forEach(function (b) { on(b, "click", function () { return returnItem(inc(b.dataset.lfRet)).then(refresh); }); });
    }
    // alert_status (11 pinned): {targeted, acked (count), pending_count, acked_list:[{user_id, name, team, at}], pending:[{user_id, name, team}]}
    function paintAlerts() {
      var list = data.alerts;
      if (list instanceof Error) return fail11($("#lbAl"), "Alerts")(list);
      $$("#lbAl details[open]").forEach(function (d) { openAlerts[d.dataset.al] = true; });
      $$("#lbAl details:not([open])").forEach(function (d) { delete openAlerts[d.dataset.al]; });
      $("#lbAl").innerHTML = list.length ? list.map(function (a) {
        var s = a._st, ok = s && !(s instanceof Error), target = [a.target_team ? "Team " + teamName(a.target_team) : "", a.target_post ? "Post " + postLabel(a.target_post) : "", a.target_role ? roleLabel(a.target_role) + "s and up" : ""].filter(Boolean).join(", ") || "Everyone";
        var ackList = ok ? s.acked_list || (Array.isArray(s.acked) ? s.acked : []) : [], pend = ok ? s.pending || [] : [];
        var nAck = ok ? (typeof s.acked === "number" ? s.acked : ackList.length) : 0, total = ok ? (s.targeted != null ? Number(s.targeted) : s.total != null ? Number(s.total) : nAck + (s.pending_count != null ? Number(s.pending_count) : pend.length)) : 0;
        var ackBody = !s ? '<button type="button" class="btn ghost sm" data-al-load="' + esc(a.id) + '">Show acknowledgements</button>' : !ok ? (s.notOn ? '<span class="hint">Acknowledgements: ' + esc(NOT_ON11) + "</span>" : '<span class="err">' + esc(s.message) + "</span>") :
          '<details data-al="' + esc(a.id) + '"' + (openAlerts[a.id] ? " open" : "") + '><summary><span class="meter" aria-hidden="true"><i style="width:' + (total ? Math.round(100 * nAck / total) : 0) + '%"></i></span>' + n0(nAck) + " of " + n0(total) + " acknowledged</summary>" +
          '<div class="grid two" style="margin-top:8px"><div><h3>Acknowledged</h3>' + (ackList.length ? '<ul class="plain">' + ackList.map(function (x) { return "<li>" + esc(x.name || who(x.user_id)) + ' <span class="hint">' + fmtT(x.at) + "</span></li>"; }).join("") + "</ul>" : '<p class="muted">Nobody yet.</p>') + "</div>" +
          "<div><h3>Not yet</h3>" + (pend.length ? '<ul class="plain">' + pend.map(function (x) { return "<li>" + esc(x.name || who(x.user_id)) + (x.team ? ' <span class="hint">' + esc(teamName(x.team)) + "</span>" : "") + "</li>"; }).join("") + "</ul>" : '<p class="muted">Everyone has acknowledged.</p>') + "</div></div></details>";
        return '<div class="lbalert"><div><b>' + esc(a.title) + "</b> " + (a.priority === "urgent" ? pill("Urgent", "bad") : "") + '<div class="muted">' + fmtT(a.created_at) + " - " + esc(target) + " - from " + esc(who(a.created_by)) + "</div>" +
          (a.body ? "<div>" + esc(a.body) + "</div>" : "") + "</div>" + ackBody + "</div>";
      }).join("") : '<p class="empty">No alerts sent yet.</p>';
      $$("[data-al-load]").forEach(function (b) { on(b, "click", function () { var a = list.find(function (x) { return String(x.id) === b.dataset.alLoad; }); return rpc11("staff", "alert_status", { p_alert_id: a.id }).then(function (s) { a._st = s || {}; openAlerts[a.id] = true; }, function (e) { a._st = e; }).then(paintAlerts); }); });
    }
    function refresh() { return load().catch(function (e) { console.warn(e); }); }
    stTimer = setInterval(function () { if (!dlg.open) refresh(); }, 20000);
    state.timers.push(stTimer);
    return load();
  };
  // update_incident (11 pinned): null arguments leave that part as it is; the server writes the status / assign / return notes itself.
  function updateIncident(i, args) { return rpc11("staff", "update_incident", Object.assign({ p_id: i.id, p_status: null, p_assigned_to: null, p_note: null }, args)); }
  function assignIncident(i) {
    var people = ST.members.filter(function (m) { return m.active; }).sort(function (a, b) { return roleRank(b.role) - roleRank(a.role) || String(a.name || a.email).localeCompare(b.name || b.email); });
    return openDialog({
      title: "Assign: " + incTitle(i),
      body: '<div class="form">' + fld("f_to", "Assign to", "select", i.assigned_to || "", { html: memberOptions(i.assigned_to || "", "Choose a person", people), required: true, wide: true }) +
        fld("f_note", "Note", "textarea", "", { wide: true, hint: "Optional, e.g. what to do. Saved on the incident." }) + "</div>",
      buttons: [{ label: "Assign", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!v(b, "f_to")) return "Choose who takes it."; },
      collect: function (b) { return { to: v(b, "f_to"), note: v(b, "f_note") }; }
    }).then(function (r) {
      if (!r) return;
      return updateIncident(i, { p_status: "assigned", p_assigned_to: r.to, p_note: r.note || null }).then(function () { toast("Assigned to " + who(r.to)); });
    });
  }
  function closeIncident(i) {
    return confirmAction({ title: "Close: " + incTitle(i) + "?", confirmLabel: "Close incident", reasonLabel: "What happened (required, saved on the incident)",
      message: "The incident leaves the open queue. It stays in the log under All." }).then(function (why) {
      if (!why) return;
      return updateIncident(i, { p_status: "closed", p_note: why }).then(function () { toast("Incident closed"); });
    });
  }
  function returnItem(i) {
    return openDialog({
      title: "Returned: " + incTitle(i),
      body: '<div class="form">' + fld("f_to", "Returned to", "text", "", { required: true, wide: true, hint: "Name, and how you checked it was theirs", attrs: ' maxlength="200"' }) + "</div>",
      buttons: [{ label: "Mark returned", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (v(b, "f_to").length < 2) return "Enter who it went back to."; },
      collect: function (b) { return v(b, "f_to"); }
    }).then(function (to) {
      if (!to) return;
      return updateIncident(i, { p_returned_to: to }).then(function () { toast("Marked returned"); });   // the server closes it
    });
  }
  function logFound() {
    return openDialog({
      title: "Log a found item",
      body: '<div class="form">' + fld("f_item", "Item", "text", "", { required: true, wide: true, hint: "e.g. Black camera bag", attrs: ' maxlength="120"' }) +
        fld("f_post", "Found at", "select", "", { html: '<option value="">Not at a post / not known</option>' + (ST.posts || []).filter(function (p) { return p.active !== false; }).map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.code + " - " + p.name) + "</option>"; }).join("") }) +
        fld("f_det", "Details", "textarea", "", { wide: true, hint: "Where exactly, and where it is kept now", attrs: ' maxlength="1000"' }) + "</div>",
      buttons: [{ label: "Log item", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (v(b, "f_item").length < 2) return "Describe the item."; },
      collect: function (b) { return { kind: "lost_found", title: "Found: " + v(b, "f_item"), item: v(b, "f_item"), found_at_post: v(b, "f_post") || null, post_id: v(b, "f_post") || null, details: v(b, "f_det") || null }; }
    }).then(function (p) {
      if (!p) return;
      return rpc11("staff", "report_incident", { p_app: APP, p: p }).then(function () { toast("Found item logged"); });
    });
  }
  function incidentNotes(i) {
    return rpc11("staff", "incident_detail", { p_id: i.id }).then(function (d) {
      var notes = (d && d.notes) || [];
      return openDialog({
        title: "Notes: " + incTitle(i), wide: true,
        body: '<div class="btns">' + pill(INC_KINDS[i.kind] || i.kind) + incPill(i.status) + (i.assigned_to ? '<span class="hint">Assigned to ' + esc(i.assigned_to_name || who(i.assigned_to)) + "</span>" : "") + "</div>" +
          (incText(i) ? "<p>" + esc(incText(i)) + "</p>" : "") +
          (notes.length ? '<ul class="plain notes">' + notes.map(function (n) { return "<li><b>" + esc(n.by_name || who(n.by)) + '</b> <span class="hint">' + fmtDT(n.at) + "</span><div>" + esc(n.note) + "</div></li>"; }).join("") + "</ul>" : '<p class="muted">No notes yet.</p>') +
          fld("f_note", "Add a note", "textarea", "", { attrs: ' maxlength="2000"' }),
        buttons: [{ label: "Add note", value: "ok" }, { label: "Close", value: "cancel", cls: "ghost" }],
        validate: function (b) { if (v(b, "f_note").length < 2) return "Write the note first."; },
        collect: function (b) { return v(b, "f_note"); }
      });
    }).then(function (note) {
      if (!note) return;
      return updateIncident(i, { p_note: note }).then(function () { toast("Note added"); });
    });
  }

  // ===================================================================================== 12. Hub: shared data helpers (2026-11-18)
  /* The hub pages below are built on the existing tix.admin_export RPC (tickets, orders, comps) so they work today with
     no new database code. Only history (analytics.admin_net_history), saved reports and Audiences need backend/12-concours-hub.sql;
     until it is applied those parts show a plain "needs 12-concours-hub.sql" notice instead of failing. */
  var NOT_ON12 = "Not switched on yet - needs backend/12-concours-hub.sql applied.";
  function soft12(e) { if (isMissing(e)) { var x = new Error(NOT_ON12); x.notOn = true; x.raw = e.raw; throw x; } throw e; }
  function rpc12(schema, fn, args) { return rpc(schema, fn, args).catch(soft12); }
  function notOn12(what) { return '<div class="notice" role="status">' + (what ? "<b>" + esc(what) + ":</b> " : "") + esc(NOT_ON12) + "</div>"; }
  function etDay(iso) { return iso ? new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ }) : ""; }
  function liveTk(t) { return t.status === "issued" || t.status === "claimed"; }
  function exportRows(kind, from, to) {
    return rpc("tix", "admin_export", { p_app: APP, p_kind: kind, p_from: dayStart(from), p_to: dayAfter(to) }).then(function (r) { return r || []; });
  }
  function eventTitles() { return (cat ? cat.events : []).map(function (e) { return e.title; }); }
  function eventSelectHtml(id, value, allLabel) {
    return '<select id="' + id + '">' + (allLabel ? '<option value="">' + esc(allLabel) + "</option>" : "") + (cat ? cat.events : []).map(function (e) {
      return '<option value="' + esc(e.title) + '"' + (e.title === value ? " selected" : "") + ">" + esc(e.title) + "</option>"; }).join("") + "</select>";
  }
  /* Totals for tickets (optionally one event). Money rule: gross and discount are per paid ticket; comps are counted
     separately and never added to sales. Refunded tickets stay in gross and come out in "refunded". */
  function summariseTickets(tickets) {
    var s = { paid: 0, comp: 0, refunded: 0, voided: 0, live: 0, came: 0, gross: 0, disc: 0, tax: 0, refundedCents: 0, orders: {}, types: {} };
    tickets.forEach(function (t) {
      var k = (t.event || "") + "|" + (t.ticket_type || "");
      var ty = s.types[k] || (s.types[k] = { event: t.event, type: t.ticket_type, kind: t.kind, paid: 0, comp: 0, refunded: 0, came: 0, gross: 0, disc: 0 });
      var live = liveTk(t);
      if (t.status === "void") s.voided++;
      if (live) s.live++;
      if (t.came_in) { s.came++; ty.came++; }
      if (t.order_id) s.orders[t.order_id] = 1;
      if (t.is_comp) { if (live) { s.comp++; ty.comp++; } return; }
      var unit = Number(t.unit_cents || 0), disc = Number(t.discount_cents || 0);
      if (t.status === "refunded") { s.refunded++; ty.refunded++; s.refundedCents += unit - disc; }
      else if (live) { s.paid++; ty.paid++; }
      s.gross += unit; ty.gross += unit; s.disc += disc; ty.disc += disc; s.tax += Number(t.tax_cents || 0);
    });
    s.net = s.gross - s.disc - s.refundedCents;
    return s;
  }
  function personOf(t, compBySerial) {
    var c = t.is_comp ? compBySerial[t.serial] : null;
    var email = String(t.buyer_email || (c && c.recipient_email) || "").trim().toLowerCase();
    return { email: email, name: t.holder_name || (c && c.recipient_name) || "" };
  }
  function loadPeople(from, to) {
    return Promise.all([exportRows("tickets", from, to), exportRows("comps", from, to)]).then(function (r) {
      var tickets = r[0], comps = r[1], cb = {};
      comps.forEach(function (c) { if (c.serial) cb[c.serial] = c; });
      return { tickets: tickets, comps: comps, compBySerial: cb };
    });
  }
  function peopleRows(data, eventTitle) {
    var map = {};
    data.tickets.forEach(function (t) {
      if (eventTitle && t.event !== eventTitle) return;
      var p = personOf(t, data.compBySerial), key = p.email || ("noemail:" + (p.name || t.serial));
      var r = map[key] || (map[key] = { email: p.email, name: p.name, passes: {}, types: {}, paid: 0, comp: 0, refunded: 0, live: 0, came: false, spent: 0, comp_pool: "" });
      if (!r.name && p.name) r.name = p.name;
      if (t.pass_serial) r.passes[t.pass_serial] = 1;
      r.types[t.ticket_type] = (r.types[t.ticket_type] || 0) + 1;
      if (liveTk(t)) r.live++;
      if (t.came_in) r.came = true;
      if (t.is_comp) { if (liveTk(t)) { r.comp++; var c = data.compBySerial[t.serial]; if (c && c.pool) r.comp_pool = c.pool; } }
      else if (t.status === "refunded") r.refunded++; else if (liveTk(t)) { r.paid++; r.spent += Number(t.unit_cents || 0) - Number(t.discount_cents || 0); }
    });
    return Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return String(a.name || a.email).localeCompare(String(b.name || b.email)); });
  }
  function typesText(r) { return Object.keys(r.types).map(function (k) { return r.types[k] + " x " + k; }).join("; "); }
  function personStatus(r) { return r.live ? "Active" : (r.refunded ? "Refunded" : "No active tickets"); }

  // ===================================================================================== 13. Events list, clone, stats, link
  function eventPhase(e) {
    if (!e.published) return "draft";
    var end = e.ends_at || e.starts_at;
    return end && new Date(end) < new Date() ? "past" : "upcoming";
  }
  function cloneEvent(e) {
    var ts = cat.types.filter(function (t) { return t.event_id === e.id; });
    var slugs = cat.events.map(function (x) { return x.slug; });
    return openDialog({
      title: "Clone event - " + e.title, wide: true,
      body: '<div class="notice">Copies the event and its ' + ts.length + " ticket type" + (ts.length === 1 ? "" : "s") + " as a <b>draft</b>: not published, and every ticket type off sale. Nothing is sold or visible to the public until you publish it. Sold counts and orders are not copied.</div>" +
        '<div class="form">' + fld("f_title", "New title", "text", e.title + " (copy)", { required: true, wide: true }) +
        fld("f_slug", "New short name for links", "text", e.slug + "-copy", { required: true, hint: "Must not already be used" }) +
        fld("f_start", "Starts", "datetime-local", toLocalInput(e.starts_at)) + fld("f_end", "Ends", "datetime-local", toLocalInput(e.ends_at)) + "</div>",
      buttons: [{ label: "Clone as draft", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) {
        if (!v(b, "f_title")) return "Enter a title.";
        var s = v(b, "f_slug");
        if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s)) return "The short name can only have lower case letters, numbers and single dashes.";
        if (slugs.indexOf(s) >= 0) return "That short name is already used by another event. Pick a different one.";
        var a = v(b, "f_start"), z = v(b, "f_end"); if (a && z && new Date(z) <= new Date(a)) return "The end must be after the start.";
      },
      collect: function (b) { return { title: v(b, "f_title"), slug: v(b, "f_slug"), starts_at: fromLocalInput(v(b, "f_start")), ends_at: fromLocalInput(v(b, "f_end")) }; }
    }).then(function (d) {
      if (!d) return;
      var shift = (d.starts_at && e.starts_at) ? new Date(d.starts_at) - new Date(e.starts_at) : 0;   // keep sales windows in step with the new date
      var moved = function (iso) { return iso && shift ? new Date(new Date(iso).getTime() + shift).toISOString() : iso || null; };
      return rpc("tix", "admin_upsert_event", { p_app: APP, p_event: { title: d.title, slug: d.slug, kind: e.kind, venue: e.venue || null, year: e.year,
          starts_at: d.starts_at, ends_at: d.ends_at, sold_in_app: e.sold_in_app, external_url: e.external_url || null, published: false } }).then(function (ne) {
        var chain = Promise.resolve();
        ts.forEach(function (t) {
          chain = chain.then(function () {
            return rpc("tix", "admin_upsert_ticket_type", { p_app: APP, p_ticket_type: { event_id: ne.id, name: t.name, price_cents: t.price_cents, fee_cents: t.fee_cents || 0,
              capacity: t.capacity, per_order_max: t.per_order_max, valid_from: moved(t.valid_from), valid_to: moved(t.valid_to), scan_rule: t.scan_rule, sales_open: false, sort: t.sort,
              kind: t.kind, zones: t.zones, sales_start: moved(t.sales_start), sales_end: moved(t.sales_end), requires_parent: t.requires_parent, tax_rate_bp: t.tax_rate_bp,
              gl_code: t.gl_code, description: t.description, image_url: t.image_url } });
          });
        });
        return chain.then(function () { toast("Cloned as a draft: " + d.title); return VIEWS.events(); });
      });
    });
  }
  function copyText(text, what) {
    function fallback() { var ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); toast(what + " copied"); } catch (e) { toast("Copy this: " + text); } ta.remove(); }
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(function () { toast(what + " copied"); }, fallback);
    fallback(); return Promise.resolve();
  }
  VIEWS.events = function () {
    return loadCatalog(true).then(function () {
      var filter = store.get("adm.evFilter", "upcoming"), stats = store.get("adm.evStats", false);
      var count = { upcoming: 0, draft: 0, past: 0, all: cat.events.length };
      cat.events.forEach(function (e) { count[eventPhase(e)]++; });
      var list = cat.events.filter(function (e) { return filter === "all" || eventPhase(e) === filter; });
      main.innerHTML = '<div class="view"><div class="head"><h1>Events and tickets</h1><button type="button" class="btn" id="evNew">New event</button></div>' +
        '<div class="btns" style="margin:6px 0 10px"><div class="segmented" role="group" aria-label="Show events">' + [["upcoming", "Upcoming"], ["draft", "Draft"], ["past", "Past"], ["all", "All"]].map(function (f) {
          return '<button type="button" data-evf="' + f[0] + '" aria-pressed="' + (filter === f[0]) + '">' + f[1] + " (" + count[f[0]] + ")</button>"; }).join("") + "</div>" +
        '<label class="check"><input type="checkbox" id="evStats"' + (stats ? " checked" : "") + "> Show sales stats</label></div>" +
        '<p class="hint">Unpublished events and ticket types that are not on sale are invisible to the public. Times are Eastern. Clone copies an event and its ticket types as a draft.</p>' +
        '<div id="evNote"></div>' + (list.length ? list.map(function (e) { return eventPanel(e); }).join("") : '<div class="panel empty">' + (cat.events.length ? "No " + esc(filter) + " events." : "No events yet. Use New event to add one.") + "</div>") + "</div>";
      on("evNew", "click", function () { return editEvent(null); });
      $$("[data-evf]").forEach(function (b) { b.addEventListener("click", function () { store.set("adm.evFilter", b.dataset.evf); VIEWS.events(); }); });
      $("#evStats").addEventListener("change", function () { store.set("adm.evStats", $("#evStats").checked); VIEWS.events(); });
      $$("[data-ev-edit]").forEach(function (b) { on(b, "click", function () { return editEvent(eventById(b.dataset.evEdit)); }); });
      $$("[data-ev-clone]").forEach(function (b) { on(b, "click", function () { return cloneEvent(eventById(b.dataset.evClone)); }); });
      $$("[data-ev-link]").forEach(function (b) { on(b, "click", function () { return copyText(location.origin + "/app/order/", "Ordering site link"); }); });
      $$("[data-ev-ovw]").forEach(function (b) { on(b, "click", function () { store.set("adm.ovEvent", eventById(b.dataset.evOvw).title); go("overview"); }); });
      $$("[data-tt-new]").forEach(function (b) { on(b, "click", function () { return editType(null, b.dataset.ttNew); }); });
      $$("[data-tt-edit]").forEach(function (b) { on(b, "click", function () { var t = typeById(b.dataset.ttEdit); return editType(t, t.event_id); }); });
      if (stats && list.length) {
        exportRows("tickets").then(function (rows) {
          list.forEach(function (e) {
            var s = summariseTickets(rows.filter(function (t) { return t.event === e.title; })), box = $('[data-ev-stats="' + e.id + '"]');
            if (box) box.innerHTML = tile("Paid tickets", n0(s.paid)) + tile("Comps (separate)", n0(s.comp)) + tile("Checked in", n0(s.came), "Scanned valid at least once") + tile("Gross", money(s.gross), "Before discounts and refunds") + tile("Net", money(s.net), "After discounts and refunds");
          });
        }).catch(function (e) { $("#evNote").innerHTML = errBlock(e); });
      }
    });
  };
  function eventPanel(e) {
    var ts = cat.types.filter(function (t) { return t.event_id === e.id; });
    var ph = eventPhase(e);
    return '<section class="panel" aria-label="' + esc(e.title) + '"><div class="head"><div><h2>' + esc(e.title) + "</h2>" +
      '<div class="muted">' + esc(e.slug) + " - " + esc(e.kind) + (e.venue ? " - " + esc(e.venue) : "") + " - " + fmtDT(e.starts_at) + (e.ends_at ? " to " + fmtDT(e.ends_at) : "") + "</div></div>" +
      '<div class="btns">' + (e.published ? pill(ph === "past" ? "Published - past" : "Published", "ok") : pill("Draft - not published", "warn")) +
      '<button type="button" class="btn ghost sm" data-ev-ovw="' + esc(e.id) + '">Overview</button><button type="button" class="btn ghost sm" data-ev-clone="' + esc(e.id) + '">Clone</button>' +
      '<button type="button" class="btn ghost sm" data-ev-link="' + esc(e.id) + '">Copy order link</button>' +
      '<button type="button" class="btn ghost sm" data-ev-edit="' + esc(e.id) + '">Edit event</button><button type="button" class="btn sm" data-tt-new="' + esc(e.id) + '">Add ticket type</button></div></div>' +
      (store.get("adm.evStats", false) ? '<div class="grid tiles" style="margin-top:10px" data-ev-stats="' + esc(e.id) + '"><p class="muted">Loading stats...</p></div>' : "") +
      '<div class="tablewrap" style="margin-top:10px"><table><thead><tr><th scope="col">Ticket type</th><th scope="col">Kind</th><th scope="col" class="num">Price</th><th scope="col" class="num">Tax</th><th scope="col" class="num">Capacity</th><th scope="col" class="num">Per order</th><th scope="col">Zones</th><th scope="col">Sales window</th><th scope="col">GL code</th><th scope="col">Status</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>' +
      (ts.length ? ts.map(function (t) {
        return "<tr><td>" + esc(t.name) + (t.requires_parent ? ' <span class="hint">(needs a ticket)</span>' : "") + "</td><td>" + esc(t.kind || "ticket") + '</td><td class="num">' + money(t.price_cents) +
          '</td><td class="num">' + ((t.tax_rate_bp || 0) / 100).toFixed(2) + '%</td><td class="num">' + (t.capacity == null ? "No limit" : n0(t.capacity)) + '</td><td class="num">' + n0(t.per_order_max) +
          "</td><td>" + esc((t.zones || ["general"]).join(", ")) + "</td><td>" + (t.sales_start || t.sales_end ? fmtD(t.sales_start) + " to " + fmtD(t.sales_end) : "Any time") +
          '</td><td class="mono">' + esc(t.gl_code || "-") + "</td><td>" + (t.sales_open ? pill("On sale", "ok") : pill("Off sale")) +
          '</td><td><button type="button" class="btn ghost sm" data-tt-edit="' + esc(t.id) + '">Edit</button></td></tr>';
      }).join("") : emptyRow(11, "No ticket types yet.")) + "</tbody></table></div></section>";
  }

  // ===================================================================================== 14. Event overview
  var WILLCALL_COLS = [["name", "name"], ["email", "email"], ["pass_serial", "pass_serial"], ["ticket_serial", "ticket_serial"], ["event", "event"], ["ticket_type", "ticket_type"], ["paid_or_comp", "paid_or_comp"], ["status", "status"], ["checked_in", "checked_in"]];
  function willCallRows(data, title) {
    return data.tickets.filter(function (t) { return t.event === title && liveTk(t); }).map(function (t) {
      var p = personOf(t, data.compBySerial);
      return { name: p.name, email: p.email, pass_serial: t.pass_serial || "", ticket_serial: t.serial, event: t.event, ticket_type: t.ticket_type, paid_or_comp: t.is_comp ? "comp" : "paid", status: t.status, checked_in: t.came_in ? "yes" : "no" };
    }).sort(function (a, b) { return String(a.name || a.email).localeCompare(String(b.name || b.email)); });
  }
  var FIN_COLS = [["order_id", "order_id"], ["created_at", "created_at"], ["status", "status"], ["channel", "channel"], ["buyer_email", "buyer_email"], ["subtotal", "subtotal_cents", "$"], ["discount", "discount_cents", "$"],
    ["tax", "tax_cents", "$"], ["service_fees", "fees_cents", "$"], ["total", "total_cents", "$"], ["refunded", "refunded_cents", "$"], ["payment_method", "payment_method"],
    ["stripe_payment_ref", function (r) { return r.stripe_payment_intent || r.payment_ref; }], ["gl_codes", function (r) { return Array.isArray(r.gl_codes) ? r.gl_codes.join(";") : r.gl_codes; }], ["promo_code", "promo_code"]];
  VIEWS.overview = function () {
    return loadCatalog().then(function () {
      var title = store.get("adm.ovEvent", "") || (cat.events[0] && cat.events[0].title) || "", from = store.get("adm.ovFrom", ""), to = store.get("adm.ovTo", "");
      if (!cat.events.length) { main.innerHTML = '<div class="view"><h1>Event overview</h1><div class="panel empty">No events yet. Add one under Events and tickets.</div></div>'; return; }
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Event overview</h1><div class="muted" id="ovAsOf"></div></div></div>' +
        '<form class="btns" id="ovForm" style="margin:8px 0 12px"><div class="field"><label for="ovEvent">Event</label>' + eventSelectHtml("ovEvent", title) + "</div>" +
        '<div class="field"><label for="ovFrom">Sold from</label><input type="date" id="ovFrom" value="' + esc(from) + '"></div><div class="field"><label for="ovTo">Sold to</label><input type="date" id="ovTo" value="' + esc(to) + '"></div>' +
        '<button type="submit" class="btn" style="align-self:flex-end">Show</button></form><div id="ovBody"><p class="muted" role="status">Loading...</p></div></div>';
      $("#ovForm").addEventListener("submit", function (e) { e.preventDefault(); store.set("adm.ovEvent", $("#ovEvent").value); store.set("adm.ovFrom", $("#ovFrom").value); store.set("adm.ovTo", $("#ovTo").value); VIEWS.overview(); });
      return Promise.all([loadPeople(from, to), exportRows("orders", from, to)]).then(function (r) {
        var data = r[0], orders = r[1], mine = data.tickets.filter(function (t) { return t.event === title; }), s = summariseTickets(mine);
        var ev = (cat.events.find(function (e) { return e.title === title; }) || {});
        var oIds = s.orders, fees = 0, ordRef = 0, nOrd = 0;
        orders.forEach(function (o) { if (oIds[o.order_id]) { fees += Number(o.fees_cents || 0); ordRef += Number(o.refunded_cents || 0); nOrd++; } });
        var compFace = data.comps.filter(function (c) { return c.event === title && c.status !== "void"; }).reduce(function (a, c) { return a + Number(c.face_value_cents || 0); }, 0);
        $("#ovAsOf").textContent = (ev.published ? "Published" : "Draft") + " - " + fmtDT(ev.starts_at) + (from || to ? " - tickets issued " + (from || "start") + " to " + (to || "today") : " - all sales to date");
        var types = Object.keys(s.types).map(function (k) { return s.types[k]; }).filter(function (x) { return x.event === title; });
        var byDay = {}; mine.forEach(function (t) { if (t.is_comp) return; var d = etDay(t.issued_at); if (!d) return; var x = byDay[d] || (byDay[d] = { day: d, gross_cents: 0, paid: 0 }); x.gross_cents += Number(t.unit_cents || 0) - Number(t.discount_cents || 0); if (liveTk(t)) x.paid++; });
        var days = Object.keys(byDay).sort().map(function (k) { return byDay[k]; });
        $("#ovBody").innerHTML = '<section aria-labelledby="ovK"><h2 id="ovK" class="sr">Key numbers</h2><div class="grid tiles">' +
          tile("Net sales", money(s.net), "Gross less discounts and refunds") + tile("Gross", money(s.gross), "Paid tickets, before discounts and refunds") + tile("Discounts", money(s.disc), "Promo codes") + tile("Refunded", money(s.refundedCents), n0(s.refunded) + " ticket" + (s.refunded === 1 ? "" : "s")) +
          tile("Tax", money(s.tax), "Collected on paid tickets") + tile("Service fees", money(fees), "On " + n0(nOrd) + " order" + (nOrd === 1 ? "" : "s") + " containing this event") + "</div>" +
          '<div class="grid tiles" style="margin-top:14px">' + tile("Paid tickets", n0(s.paid)) + tile("Comp tickets", n0(s.comp), "Reported separately, never counted as sales") + tile("Comp face value", money(compFace)) +
          tile("Redeemable", n0(s.live), "Paid + comp, not refunded or voided") + tile("Checked in", n0(s.came), s.live ? pct(s.came / s.live) + " of redeemable" : "") + "</div></section>" +
          '<section class="panel" aria-labelledby="ovT"><h2 id="ovT">By ticket type</h2>' + table([["Ticket type", function (r) { return esc(r.type); }], ["Kind", function (r) { return esc(r.kind || "ticket"); }], ["Paid", function (r) { return n0(r.paid); }, 1], ["Comp", function (r) { return n0(r.comp); }, 1],
            ["Refunded", function (r) { return n0(r.refunded); }, 1], ["Checked in", function (r) { return n0(r.came); }, 1], ["Gross", function (r) { return money(r.gross); }, 1], ["Discounts", function (r) { return money(r.disc); }, 1], ["Net", function (r) { return money(r.gross - r.disc); }, 1]], types, "No tickets issued for this event in this range.") + "</section>" +
          '<section class="panel" aria-labelledby="ovD"><h2 id="ovD">Sales by day</h2><p class="hint">Net of discounts, before refunds. Eastern days.</p><div id="ovChart" class="chartbox"></div></section>' +
          '<section class="panel" aria-labelledby="ovX"><h2 id="ovX">Lists and exports</h2><div class="btns"><button type="button" class="btn" id="ovWill">Download will-call CSV</button><button type="button" class="btn" id="ovFin">Download financial CSV</button><button type="button" class="btn ghost" id="ovPeople">Open registrants</button></div>' +
          '<p class="hint">Will-call: everyone with a live ticket, with pass serial and whether they have checked in. Financial: the orders containing this event, with fees, tax and the Stripe reference. Both hold guest names and emails: keep them in the finance shared folder only.</p></section>';
        drawChart($("#ovChart"), { rows: days, unit: "$", title: "Net sales by day for " + title, label: function (r) { return fmtDay(r.day); }, empty: "No paid sales yet.", series: [{ key: "gross_cents", name: "Net of discounts", kind: "bar", cls: "s1" }],
          readout: function (r) { return fmtDay(r.day, { weekday: "short" }) + ": " + money(r.gross_cents) + " - " + n0(r.paid) + " paid ticket" + (r.paid === 1 ? "" : "s"); } });
        on("ovWill", "click", function () { var rows = willCallRows(data, title); download("concours-will-call-" + (ev.slug || "event") + "-" + todayStr() + ".csv", toCSV(WILLCALL_COLS, rows)); toast("Will-call: " + rows.length + " rows"); });
        on("ovFin", "click", function () { var rows = orders.filter(function (o) { return oIds[o.order_id]; }); download("concours-financial-" + (ev.slug || "event") + "-" + todayStr() + ".csv", toCSV(FIN_COLS, rows)); toast("Financial: " + rows.length + " orders"); });
        on("ovPeople", "click", function () { store.set("adm.rgEvent", title); go("registrants"); });
      }).catch(function (e) { $("#ovBody").innerHTML = errBlock(e); });
    });
  };

  // ===================================================================================== 15. Registrants
  VIEWS.registrants = function () {
    return loadCatalog().then(function () {
      var ev = store.get("adm.rgEvent", ""), st = store.get("adm.rgStatus", ""), came = store.get("adm.rgCame", ""), data = null, rows = [];
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Registrants</h1><div class="muted" id="rgAsOf"></div></div><button type="button" class="btn" id="rgCsv">Download CSV</button></div>' +
        '<p class="hint">One row per person across their orders and comps. Comp holders show their comp pool. Refunded-only people are listed with status Refunded.</p>' +
        '<form class="btns" id="rgForm" style="margin:8px 0"><div class="field"><label for="rgEvent">Event</label>' + eventSelectHtml("rgEvent", ev, "All events") + "</div>" +
        '<div class="field"><label for="rgStatus">Status</label><select id="rgStatus"><option value="">Any</option><option value="Active"' + (st === "Active" ? " selected" : "") + '>Active</option><option value="Refunded"' + (st === "Refunded" ? " selected" : "") + '>Refunded</option></select></div>' +
        '<div class="field"><label for="rgCame">Checked in</label><select id="rgCame"><option value="">Any</option><option value="yes"' + (came === "yes" ? " selected" : "") + '>Yes</option><option value="no"' + (came === "no" ? " selected" : "") + '>No</option></select></div>' +
        '<div class="field" style="flex:1;min-width:220px"><label for="rgQ">Search</label><input type="search" id="rgQ" placeholder="Name, email, pass serial or ticket type"></div></form><div id="rgList"><p class="muted" role="status">Loading...</p></div></div>';
      function filtered() {
        var e = $("#rgEvent").value, s = $("#rgStatus").value, c = $("#rgCame").value, qq = $("#rgQ").value.trim().toLowerCase();
        return peopleRows(data, e).filter(function (r) {
          if (s && personStatus(r) !== s) return false;
          if (c && (r.came ? "yes" : "no") !== c) return false;
          return !qq || [r.name, r.email, Object.keys(r.passes).join(" "), typesText(r), r.comp_pool].join(" ").toLowerCase().indexOf(qq) >= 0;
        });
      }
      function paint() {
        store.set("adm.rgEvent", $("#rgEvent").value); store.set("adm.rgStatus", $("#rgStatus").value); store.set("adm.rgCame", $("#rgCame").value);
        rows = filtered();
        $("#rgList").innerHTML = '<p class="hint" role="status">' + n0(rows.length) + " people" + (rows.length > 200 ? " (first 200 shown; the CSV has all)" : "") + '</p>' + table([
          ["Name", function (r) { return esc(r.name || "-"); }], ["Email", function (r) { return esc(r.email || "-"); }], ["Pass", function (r) { return '<span class="mono">' + esc(Object.keys(r.passes).join(", ") || "-") + "</span>"; }],
          ["Tickets", function (r) { return esc(typesText(r)); }], ["Paid", function (r) { return n0(r.paid); }, 1], ["Comp", function (r) { return n0(r.comp) + (r.comp_pool ? " (" + esc(r.comp_pool) + ")" : ""); }, 1],
          ["Status", function (r) { var s = personStatus(r); return pill(s, s === "Active" ? "ok" : s === "Refunded" ? "warn" : ""); }], ["Checked in", function (r) { return r.came ? "Yes" : "No"; }]], rows.slice(0, 200), "Nobody matches.");
      }
      $("#rgForm").addEventListener("submit", function (e) { e.preventDefault(); });
      ["rgEvent", "rgStatus", "rgCame"].forEach(function (id) { $("#" + id).addEventListener("change", paint); });
      $("#rgQ").addEventListener("input", paint);
      on("rgCsv", "click", function () {
        if (!data) return;
        download("concours-registrants-" + todayStr() + ".csv", toCSV([["name", "name"], ["email", "email"], ["pass_serials", function (r) { return Object.keys(r.passes).join(";"); }], ["tickets", typesText], ["paid_tickets", "paid"], ["comp_tickets", "comp"], ["comp_pool", "comp_pool"],
          ["refunded_tickets", "refunded"], ["status", personStatus], ["checked_in", function (r) { return r.came ? "yes" : "no"; }], ["paid_total", "spent", "$"]], rows));
        toast("Registrants: " + rows.length + " rows");
      });
      return loadPeople().then(function (d) { data = d; $("#rgAsOf").textContent = n0(d.tickets.length) + " tickets in the system"; paint(); }).catch(function (e) { $("#rgList").innerHTML = errBlock(e); });
    });
  };

  // ===================================================================================== 16. Reports
  /* Three built-in reports replace the emailed Showpass CSVs for 2027: Daily Sales, Itemized Sales, Customers and comps.
     A saved report is a name + kind + date range + event. Saved reports live in tix.saved_reports (12 SQL); until that is
     applied they are kept in this browser only, and the page says so. */
  var REPORT_KINDS = { daily_sales: "Daily Sales", itemized_sales: "Itemized Sales", customers_comps: "Customers and comps" };
  function runReport(kind, p) {
    var from = p.from || "", to = p.to || "", ev = p.event || "";
    if (kind === "daily_sales") {
      return Promise.all([exportRows("tickets", from, to), exportRows("orders", from, to)]).then(function (r) {
        var days = {};
        function d(day) { return days[day] || (days[day] = { day: day, orders: 0, paid: 0, comp: 0, gross: 0, discounts: 0, tax: 0, fees: 0, refunded: 0, net: 0 }); }
        r[0].forEach(function (t) { if (ev && t.event !== ev) return; var x = d(etDay(t.issued_at)); if (t.is_comp) { if (liveTk(t)) x.comp++; return; } if (t.status === "refunded") { x.refunded += Number(t.unit_cents || 0) - Number(t.discount_cents || 0); } else if (liveTk(t)) x.paid++; x.gross += Number(t.unit_cents || 0); x.discounts += Number(t.discount_cents || 0); x.tax += Number(t.tax_cents || 0); });
        if (!ev) r[1].forEach(function (o) { if (o.status === "pending" || o.status === "failed" || o.status === "cancelled") return; var x = d(etDay(o.created_at)); x.orders++; x.fees += Number(o.fees_cents || 0); });
        var rows = Object.keys(days).sort().map(function (k) { var x = days[k]; x.net = x.gross - x.discounts - x.refunded; return x; });
        return { cols: [["day", "day"], ["orders", "orders"], ["paid_tickets", "paid"], ["comp_tickets", "comp"], ["gross", "gross", "$"], ["discounts", "discounts", "$"], ["refunded", "refunded", "$"], ["net", "net", "$"], ["tax", "tax", "$"], ["service_fees", "fees", "$"]], rows: rows,
          note: ev ? "Service fees and order counts are order-level, so they are left out when one event is chosen." : "Comps are counted separately. Net = gross - discounts - refunded tickets." };
      });
    }
    if (kind === "itemized_sales") {
      return exportRows("tickets", from, to).then(function (rows) {
        rows = rows.filter(function (t) { return !ev || t.event === ev; }).map(function (t) { return Object.assign({ day: etDay(t.issued_at), kind_paid: t.is_comp ? "comp" : "paid" }, t); });
        return { cols: [["date", "day"], ["event", "event"], ["ticket_type", "ticket_type"], ["kind", "kind"], ["gl_code", "gl_code"], ["paid_or_comp", "kind_paid"], ["status", "status"], ["unit_price", "unit_cents", "$"], ["discount", "discount_cents", "$"], ["tax", "tax_cents", "$"],
          ["ticket_serial", "serial"], ["pass_serial", "pass_serial"], ["order_id", "order_id"], ["holder", "holder_name"], ["buyer_email", "buyer_email"], ["stripe_payment_ref", function (r) { return r.stripe_payment_intent || r.payment_ref; }]], rows: rows, note: "One row per ticket. Comps are listed with a 0 price." };
      });
    }
    return loadPeople(from, to).then(function (data) {
      var rows = peopleRows(data, ev);
      return { cols: [["name", "name"], ["email", "email"], ["pass_serials", function (r) { return Object.keys(r.passes).join(";"); }], ["tickets", typesText], ["paid_tickets", "paid"], ["comp_tickets", "comp"], ["comp_pool", "comp_pool"], ["status", personStatus], ["checked_in", function (r) { return r.came ? "yes" : "no"; }], ["paid_total", "spent", "$"]], rows: rows, note: "One row per person. Comp holders are included and marked." };
    });
  }
  VIEWS.reports = function () {
    return loadCatalog().then(function () {
      var local = store.get("adm.savedReports", []), saved = null, serverOn = true;
      main.innerHTML = '<div class="view"><h1>Reports</h1><p>These three reports replace the emailed Showpass reports for 2027 sales. Pick a report, a date range and an event, then preview it or download the CSV.</p>' +
        '<section class="panel" aria-labelledby="rpH"><h2 id="rpH">Run a report</h2><form class="btns" id="rpForm"><div class="field"><label for="rpKind">Report</label><select id="rpKind">' + Object.keys(REPORT_KINDS).map(function (k) { return '<option value="' + k + '">' + REPORT_KINDS[k] + "</option>"; }).join("") + "</select></div>" +
        '<div class="field"><label for="rpEvent">Event</label>' + eventSelectHtml("rpEvent", "", "All events") + '</div><div class="field"><label for="rpFrom">From</label><input type="date" id="rpFrom"></div><div class="field"><label for="rpTo">To</label><input type="date" id="rpTo"></div>' +
        '<button type="submit" class="btn" style="align-self:flex-end">Preview</button><button type="button" class="btn ghost" id="rpCsv" style="align-self:flex-end">Download CSV</button><button type="button" class="btn ghost" id="rpSave" style="align-self:flex-end">Save this report</button></form>' +
        '<p class="hint" id="rpNote" role="status"></p><div id="rpOut"></div></section><section class="panel" aria-labelledby="rpS"><h2 id="rpS">Saved reports</h2><div id="rpSaved"><p class="muted">Loading...</p></div></section></div>';
      var last = null;
      function params() { return { from: $("#rpFrom").value, to: $("#rpTo").value, event: $("#rpEvent").value }; }
      function run() {
        var k = $("#rpKind").value; $("#rpNote").textContent = "Building the report...";
        return runReport(k, params()).then(function (res) {
          last = { kind: k, res: res };
          $("#rpNote").textContent = n0(res.rows.length) + " row" + (res.rows.length === 1 ? "" : "s") + ". " + res.note;
          var cols = res.cols.slice(0, 9);
          $("#rpOut").innerHTML = '<div class="tablewrap"><table><thead><tr>' + cols.map(function (c) { return '<th scope="col">' + esc(c[0]) + "</th>"; }).join("") + "</tr></thead><tbody>" +
            (res.rows.length ? res.rows.slice(0, 50).map(function (r) { return "<tr>" + cols.map(function (c) { var x = typeof c[1] === "function" ? c[1](r) : r[c[1]]; if (c[2] === "$" && x != null && x !== "") x = money(x); return "<td>" + esc(x == null ? "" : x) + "</td>"; }).join("") + "</tr>"; }).join("") : emptyRow(cols.length, "No rows in this range.")) + "</tbody></table></div>" +
            (res.rows.length > 50 ? '<p class="hint">First 50 rows shown. The CSV has all ' + n0(res.rows.length) + " and every column.</p>" : "");
        });
      }
      function paintSaved() {
        var list = (serverOn && saved) ? saved : local;
        $("#rpSaved").innerHTML = (serverOn ? "" : notOn12("Saved reports") + '<p class="hint">Until then, saved reports stay in this browser only.</p>') +
          (list.length ? '<div class="tablewrap"><table><thead><tr><th scope="col">Name</th><th scope="col">Report</th><th scope="col">Event</th><th scope="col">Dates</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>' + list.map(function (s, i) {
            var p = s.params || {}; return "<tr><td>" + esc(s.name) + "</td><td>" + esc(REPORT_KINDS[s.kind] || s.kind) + "</td><td>" + esc(p.event || "All") + "</td><td>" + esc((p.from || "start") + " to " + (p.to || "today")) + '</td><td><div class="btns"><button type="button" class="btn ghost sm" data-rp-run="' + i + '">Run</button><button type="button" class="btn ghost sm" data-rp-del="' + i + '">Delete</button></div></td></tr>'; }).join("") + "</tbody></table></div>" : '<p class="muted">No saved reports yet. Set up a report above and press Save this report.</p>');
        $$("[data-rp-run]").forEach(function (b) { on(b, "click", function () { var s = list[Number(b.dataset.rpRun)], p = s.params || {}; $("#rpKind").value = s.kind; $("#rpEvent").value = p.event || ""; $("#rpFrom").value = p.from || ""; $("#rpTo").value = p.to || ""; return run(); }); });
        $$("[data-rp-del]").forEach(function (b) { on(b, "click", function () {
          var s = list[Number(b.dataset.rpDel)];
          return confirmAction({ title: "Delete saved report?", message: "<b>" + esc(s.name) + "</b> will be removed. Reports already downloaded are not affected.", confirmLabel: "Delete", danger: true, reason: false }).then(function (ok) {
            if (!ok) return;
            if (serverOn && s.id) return rpc12("tix", "admin_delete_report", { p_app: APP, p_id: s.id }).then(loadSaved);
            local.splice(Number(b.dataset.rpDel), 1); store.set("adm.savedReports", local); paintSaved();
          });
        }); });
      }
      function loadSaved() {
        return rpc12("tix", "admin_saved_reports", { p_app: APP }).then(function (r) { saved = r || []; serverOn = true; paintSaved(); }).catch(function (e) { if (!e.notOn) console.warn(e); serverOn = false; paintSaved(); });
      }
      $("#rpForm").addEventListener("submit", function (e) { e.preventDefault(); run().catch(function (x) { $("#rpNote").textContent = x.message; }); });
      on("rpCsv", "click", function () { return (last && last.kind === $("#rpKind").value ? Promise.resolve() : run()).then(function () { download("concours-" + last.kind.replace(/_/g, "-") + "-" + todayStr() + ".csv", toCSV(last.res.cols, last.res.rows)); }); });
      on("rpSave", "click", function () {
        return openDialog({ title: "Save this report", body: '<div class="form">' + fld("f_name", "Name", "text", REPORT_KINDS[$("#rpKind").value] + (params().event ? " - " + params().event : ""), { required: true, wide: true }) + "</div>",
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], validate: function (b) { if (v(b, "f_name").length < 2) return "Enter a name."; }, collect: function (b) { return v(b, "f_name"); } }).then(function (name) {
          if (!name) return;
          var rep = { name: name, kind: $("#rpKind").value, params: params() };
          return rpc12("tix", "admin_save_report", { p_app: APP, p_report: rep }).then(loadSaved).catch(function (e) {
            if (!e.notOn) throw e;
            local.push(rep); store.set("adm.savedReports", local); serverOn = false; paintSaved(); toast("Saved in this browser (needs the 12 SQL for shared saving)");
          });
        });
      });
      return loadSaved();
    });
  };

  // ===================================================================================== R1. Reports library (sales-side reports)
  /* One generic runner for the sales reports in backend/22-reports-sales.sql: tix.admin_rpt_<key>(p_app, p_filters) returns
     {columns, rows, totals, note, ...}; tix.admin_report_catalog lists them. Days are America/New_York. Viewers can run every
     report (masked personal data); the database decides, this page only lays the result out. CSV re-runs the report with the
     full row limit. Print uses the browser print dialog with a print-only header. */
  RO_NAV.push("reportlib");
  ["admin_report_catalog", "admin_rpt_summary", "admin_rpt_box_office", "admin_rpt_box_office_by_performance", "admin_rpt_sales_by_day", "admin_rpt_sales_by_ticket_type",
    "admin_rpt_sales_by_promo", "admin_rpt_sales_by_seller", "admin_rpt_sales_by_channel", "admin_rpt_method_of_payment", "admin_rpt_fees_tax", "admin_rpt_condensed_audit",
    "admin_rpt_ticket_audit", "admin_rpt_detailed_ticket_audit", "admin_rpt_refunds_comps", "admin_rpt_performance_details", "admin_rpt_attendance_vs_sold"].forEach(function (k) { RO_RPC[k] = 1; });
  var RL_GROUPS = ["Sales", "Payments", "Audit", "Operations", "Finance"];
  var RL_FILTER_LABEL = { date: "order dates", perf_date: "event dates", event: "event", ticket_type: "ticket type", channel: "channel", status: "status", seller: "seller", promo: "promo code",
    payment_method: "payment method", split_channel: "channel split", grain: "day or hour", kind: "refund, comp or void" };
  var RL_CHANNELS = [["", "All channels"], ["web", "Web"], ["app", "App"], ["door", "Box office"], ["kiosk", "Kiosk"], ["admin", "Admin entered"], ["comp", "Comp"]];
  var RL_PAY = [["", "All methods"], ["card", "Card (online)"], ["apple_pay", "Apple Pay"], ["google_pay", "Google Pay"], ["cash", "Cash"], ["card_in_person", "Card in person"], ["external", "External"], ["comp", "Comp"]];
  function rlFmt(type, v) {
    if (v == null || v === "") return "";
    if (type === "money") return money(v);
    if (type === "int") return n0(v);
    if (type === "pct") return pct(v);
    return esc(v);
  }
  function rlCols(res) {
    return (res.columns || []).map(function (c) {
      if (c.type === "money") return [c.label, c.key, "$"];
      if (c.type === "pct") return [c.label, function (r) { return r[c.key] == null ? "" : (Number(r[c.key]) * 100).toFixed(1) + "%"; }];
      return [c.label, c.key];
    });
  }
  function rlTotalRow(res) {
    var t = Object.assign({}, res.totals || {}), first = (res.columns || [])[0];
    if (first && first.type === "text") t[first.key] = "Total" + (typeof t[first.key] === "number" ? " (" + n0(t[first.key]) + ")" : "");
    else if (first && t[first.key] == null) t[first.key] = "Total";
    return t;
  }
  function rlTable(res) {
    var cols = res.columns || [], first = cols[0], tot = rlTotalRow(res);
    function cls(c) { return c.type === "money" || c.type === "int" || c.type === "pct" ? ' class="num"' : ""; }
    return '<div class="tablewrap rl-table"><table><thead><tr>' + cols.map(function (c) { return '<th scope="col"' + cls(c) + ">" + esc(c.label) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      (res.rows.length ? res.rows.map(function (r) { return "<tr>" + cols.map(function (c) { return "<td" + cls(c) + ">" + rlFmt(c.type, r[c.key]) + "</td>"; }).join("") + "</tr>"; }).join("") : emptyRow(cols.length, "No rows for these filters.")) +
      '</tbody><tfoot><tr class="rl-total">' + cols.map(function (c, i) {
        var v = tot[c.key];
        return "<td" + cls(c) + "><b>" + (i === 0 && first.type === "text" ? esc(v) : (v == null ? "" : rlFmt(c.type, v))) + "</b></td>";
      }).join("") + "</tr></tfoot></table></div>";
  }
  function rlInstallPrintCss() {
    if ($("#rlPrintCss")) return;
    var st = document.createElement("style"); st.id = "rlPrintCss";
    st.textContent = ".rl-printhead{display:none}.rl-total td{border-top:2px solid var(--line,#ccc);background:var(--panel,#fff)}" +
      "@media print{@page{size:landscape;margin:12mm}.top,.side,.rl-noprint,#toast,#roleBadge{display:none!important}.shell{display:block!important}main#main{margin:0!important;padding:0!important;overflow:visible!important}" +
      ".rl-printhead{display:block!important;margin:0 0 8px}.rl-printhead h1{font-size:18px;margin:0}.rl-printhead p{margin:2px 0;font-size:11px}.rl-table{overflow:visible!important;border:0!important}" +
      ".rl-table table{font-size:10px;width:100%}.rl-table th,.rl-table td{padding:3px 5px!important}body{background:#fff!important;color:#000!important}.panel{border:0!important;box-shadow:none!important;padding:0!important}}";
    document.head.appendChild(st);
  }
  VIEWS.reportlib = function () {
    rlInstallPrintCss();
    return Promise.all([loadCatalog(), rpc("tix", "admin_report_catalog", { p_app: APP }), rpc("tix", "admin_report_catalog_finance", { p_app: APP }).catch(function () { return []; }), rpc("tix", "admin_report_catalog_customers", { p_app: APP }).catch(function () { return []; }), rpc("tix", "admin_report_catalog_extra", { p_app: APP }).catch(function () { return []; }), rpc("tix", "admin_report_catalog_buyer", { p_app: APP }).catch(function () { return []; }), rpc("tix", "admin_report_catalog_history", { p_app: APP }).catch(function () { return []; }), rpc("tix", "admin_report_catalog_misc", { p_app: APP }).catch(function () { return []; }), rpc("tix", "admin_report_catalog_ads", { p_app: APP }).catch(function () { return []; }), rpc("tix", "admin_report_catalog_history2", { p_app: APP }).catch(function () { return []; }), rpc("tix", "admin_report_catalog_final", { p_app: APP }).catch(function () { return []; }), rpc("tix", "admin_report_catalog_payments", { p_app: APP }).catch(function () { return []; }), rpc("tix", "admin_report_catalog_plans", { p_app: APP }).catch(function () { return []; }), rpc("tix", "admin_report_catalog_etixmop", { p_app: APP }).catch(function () { return []; }), rpc("tix", "admin_report_catalog_pcat", { p_app: APP }).catch(function () { return []; })]).then(function (r) {
      var list = (r[1] || []).concat(r[2] || [], r[3] || [], r[4] || [], r[5] || [], r[6] || [], r[7] || [], r[8] || [], r[9] || [], r[10] || [], r[11] || [], r[12] || [], r[13] || [], r[14] || []);
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Reports library</h1><div class="muted">Every sales report in one place. Pick one, set the filters, run it, then print it or save the CSV file. Days are Eastern time.</div></div></div>' +
        '<div class="notice" role="status">Reports built from our own orders, refunds, comps and scans. Money is collected money (price less discounts, plus fees and tax) and refunds count on the day they were made. Treat the output as a working draft for review; check figures against Stripe before using them outside the team.</div>' +
        RL_GROUPS.filter(function (g, i, a) { return a.indexOf(g) === i; }).map(function (g) {
          var items = list.filter(function (x) { return x.group === g; });
          if (!items.length) return "";
          return '<section class="panel"><h2>' + esc(g) + "</h2>" + table([
            ["Report", function (x) { return "<b>" + esc(x.title) + "</b>" + (x.pii ? " " + pill("personal data", "warn") : "") + '<br><span class="hint">Like: ' + esc(x.etix) + "</span>"; }],
            ["What it shows", function (x) { return esc(x.description); }],
            ["Filters", function (x) { return '<span class="hint">' + esc((x.filters || []).map(function (f) { return RL_FILTER_LABEL[f] || f; }).join(", ")) + "</span>"; }],
            ["", function (x) { return '<button type="button" class="btn sm" data-rl-run="' + esc(x.key) + '">Run</button>'; }]
          ], items, "") + "</section>";
        }).join("") + "</div>";
      $$("[data-rl-run]").forEach(function (b) { on(b, "click", function () { var x = list.find(function (y) { return y.key === b.dataset.rlRun; }); if (x && x.view) { store.set("adm.an.key", x.key); return go(x.view); } return rlRunner(x); }); });
      if (window.MISC_rlLibrary) window.MISC_rlLibrary(list);   // favorites (admin/misc-hub.js)
    });
  };
  function rlRunner(rep) {
    var key = rep.key, f = rep.filters || [], saved = store.get("adm.rl." + key, {});
    var ticketStatus = key === "ticket_audit" || key === "detailed_ticket_audit";
    function has(x) { return f.indexOf(x) >= 0; }
    function box(id, label, html) { return '<div class="field"><label for="' + id + '">' + esc(label) + "</label>" + html + "</div>"; }
    function opts(arr, val) { return arr.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(val || "") ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join(""); }
    return Promise.all([loadCatalog(), has("seller") ? rpc("tix", "admin_sellers_report", { p_app: APP }).catch(function () { return []; }) : Promise.resolve([])]).then(function (r) {
      var sellers = r[1] || [];
      var evOpts = '<option value="">All events</option>' + (cat ? cat.events : []).map(function (e) { return '<option value="' + esc(e.id) + '"' + (e.id === saved.event ? " selected" : "") + ">" + esc(e.title) + "</option>"; }).join("");
      var statusOpts = ticketStatus ? [["", "Any status"], ["issued", "Issued"], ["claimed", "On a phone"], ["refunded", "Refunded"], ["void", "Void"]] :
        [["", "Any status"], ["paid", "Paid"], ["partially_refunded", "Partly refunded"], ["refunded", "Refunded"], ["comp", "Comp"]];
      var grainOpts = key === "sales_by_grain" ? [["day", "By day"], ["hour", "By hour"], ["minute", "By minute"]] : key === "attendance_vs_sold" ?[["", "Whole event"], ["day", "By entry day"]] : key === "gl_export" ? [["day", "By day"], ["month", "By month"]] : key === "sales_tax_period" ? [["month", "By month"], ["quarter", "By quarter"], ["year", "By year"]] : [["day", "By day"], ["hour", "By hour"]];
      main.innerHTML = '<div class="view"><div class="head rl-noprint"><div><h1>' + esc(rep.title) + '</h1><div class="muted">' + esc(rep.description) + "</div></div>" +
        '<button type="button" class="btn ghost" id="rlBack">All reports</button></div>' +
        (rep.pii ? '<div class="notice rl-noprint" role="status"><b>Personal details.</b> Real names and emails show for admins and support; view-only logins see masked values. Keep saved files in the finance shared folder only.</div>' : "") +
        '<section class="panel rl-noprint"><form class="btns" id="rlForm">' +
        (has("date") ? box("rlFrom", "From (order date)", '<input type="date" id="rlFrom" value="' + esc(saved.from || "") + '">') + box("rlTo", "To", '<input type="date" id="rlTo" value="' + esc(saved.to || "") + '">') : "") +
        (has("month") ? box("rlMonth", "Month (blank = this month for the close, otherwise all)", '<input type="month" id="rlMonth" value="' + esc(saved.month || "") + '">') : "") +
        (has("perf_date") ? box("rlPf", "Event from", '<input type="date" id="rlPf" value="' + esc(saved.perf_from || "") + '">') + box("rlPt", "Event to", '<input type="date" id="rlPt" value="' + esc(saved.perf_to || "") + '">') : "") +
        (has("event") ? box("rlEvent", "Event", '<select id="rlEvent">' + evOpts + "</select>") : "") +
        (has("ticket_type") ? box("rlType", "Ticket type", '<select id="rlType">' + typeOptions(saved.ticket_type, "All ticket types") + "</select>") : "") +
        (has("channel") ? box("rlChannel", "Channel", '<select id="rlChannel">' + opts(RL_CHANNELS, saved.channel) + "</select>") : "") +
        (has("status") ? box("rlStatus", ticketStatus ? "Ticket status" : "Order status", '<select id="rlStatus">' + opts(statusOpts, saved.status) + "</select>") : "") +
        (has("seller") ? box("rlSeller", "Seller", '<select id="rlSeller"><option value="">All sellers</option>' + sellers.map(function (s) { return '<option value="' + esc(s.id) + '"' + (s.id === saved.seller ? " selected" : "") + ">" + esc(s.name) + "</option>"; }).join("") + "</select>") : "") +
        (has("promo") ? box("rlPromo", "Promo code", '<input type="text" id="rlPromo" maxlength="24" value="' + esc(saved.promo || "") + '">') : "") +
        (has("payment_method") ? box("rlPay", "Payment method", '<select id="rlPay">' + opts(RL_PAY, saved.payment_method) + "</select>") : "") +
        (has("kind") ? box("rlKind", "Show", '<select id="rlKind">' + opts([["", "Refunds, comps and voids"], ["refund", "Refunds"], ["comp", "Comps"], ["void", "Voids"]], saved.kind) + "</select>") : "") +
        (has("grain") ? box("rlGrain", "Group", '<select id="rlGrain">' + opts(grainOpts, saved.grain) + "</select>") : "") +
        (has("split_channel") ? '<div class="field"><label class="check"><input type="checkbox" id="rlSplit"' + (saved.split_channel ? " checked" : "") + "> Split by channel</label></div>" : "") +
        '<button type="submit" class="btn" style="align-self:flex-end">Run report</button><button type="button" class="btn ghost" id="rlCsv" style="align-self:flex-end">CSV file</button>' +
        '<button type="button" class="btn ghost" id="rlPrint" style="align-self:flex-end">Print</button></form><p class="hint" id="rlNote" role="status"></p></section>' +
        '<section class="panel"><div class="rl-printhead"><h1>' + esc(rep.title) + '</h1><p id="rlPrintMeta"></p></div><div id="rlOut"><p class="muted">Set the filters and press Run report.</p></div></section></div>';
      var last = null;
      function filters(extra) {
        var o = {}, g = function (id) { var el = $("#" + id); return el ? el.value.trim() : ""; };
        if (g("rlFrom")) o.from = g("rlFrom");
        if (g("rlTo")) o.to = g("rlTo");
        if (g("rlMonth")) o.month = g("rlMonth");
        if (g("rlPf")) o.perf_from = g("rlPf");
        if (g("rlPt")) o.perf_to = g("rlPt");
        if (g("rlEvent")) o.event = g("rlEvent");
        if (g("rlType")) o.ticket_type = g("rlType");
        if (g("rlChannel")) o.channel = g("rlChannel");
        if (g("rlStatus")) o.status = g("rlStatus");
        if (g("rlSeller")) o.seller = g("rlSeller");
        if (g("rlPromo")) o.promo = g("rlPromo");
        if (g("rlPay")) o.payment_method = g("rlPay");
        if (g("rlKind")) o.kind = g("rlKind");
        if (g("rlGrain")) o.grain = g("rlGrain");
        if ($("#rlSplit") && $("#rlSplit").checked) o.split_channel = true;
        return Object.assign(o, extra || {});
      }
      function summary(o) {
        var bits = [];
        if (o.month) bits.push("Month " + o.month);
        if (o.from || o.to) bits.push("Order dates " + (o.from || "start") + " to " + (o.to || "today"));
        if (o.perf_from || o.perf_to) bits.push("Event dates " + (o.perf_from || "start") + " to " + (o.perf_to || "end"));
        if (o.event) { var e = eventById(o.event); bits.push("Event: " + (e ? e.title : o.event)); }
        if (o.ticket_type) bits.push("Ticket type: " + typeLabel(o.ticket_type));
        ["channel", "status", "promo", "payment_method", "kind", "grain"].forEach(function (k) { if (o[k]) bits.push(k.replace("_", " ") + ": " + o[k]); });
        if (o.seller) { var s = sellers.find(function (x) { return x.id === o.seller; }); bits.push("Seller: " + (s ? s.name : o.seller)); }
        if (o.split_channel) bits.push("split by channel");
        return bits.length ? bits.join("; ") : "All data";
      }
      function fetchReport(o) { return rpc("tix", "admin_rpt_" + key, { p_app: APP, p_filters: o }); }
      function run() {
        var o = filters(); store.set("adm.rl." + key, o);
        $("#rlNote").textContent = "Building the report...";
        return fetchReport(o).then(function (res) {
          last = { res: res, o: o };
          $("#rlNote").textContent = n0(res.row_count) + " row" + (res.row_count === 1 ? "" : "s") + ". " + (res.truncated ? "Showing the first " + n0(res.row_count) + " rows only; the totals row counts everything, and the CSV file has up to 50,000 rows. " : "") + (res.note || "");
          $("#rlPrintMeta").textContent = summary(o) + ". Eastern time. Generated " + fmtDT(res.generated_at) + ". Draft for review.";
          $("#rlOut").innerHTML = rlTable(res) + (res.pii ? '<p class="hint">Contains personal details.</p>' : "");
          roSweep();
        }).catch(function (e) { $("#rlNote").textContent = ""; $("#rlOut").innerHTML = errBlock(e); });
      }
      $("#rlForm").addEventListener("submit", function (e) { e.preventDefault(); run(); });
      on("rlBack", "click", function () { return go("reportlib"); });
      on("rlPrint", "click", function () { return (last ? Promise.resolve() : run()).then(function () { window.print(); }); });
      on("rlCsv", "click", function () {
        var o = filters({ limit: 50000 });
        return fetchReport(o).then(function (res) {
          var rows = res.rows.concat([rlTotalRow(res)]);
          var q = filters(); download("concours-report-" + key.replace(/_/g, "-") + "-" + (q.from || q.perf_from || "all") + "-to-" + (q.to || q.perf_to || todayStr()) + ".csv", toCSV(rlCols(res), rows));
          toast(n0(res.rows.length) + " rows and a totals row saved" + (res.pii ? ". Contains personal details: keep it in the finance shared folder." : ""));
        });
      });
      roSweep();
      if (window.MISC_rlRunner) window.MISC_rlRunner(rep);   // saved filters per user (admin/misc-hub.js)
    });
  }

  // ===================================================================================== R2. Finance reports and setup
  /* DRAFT FOR FINANCE REVIEW. The nine finance reports (backend/27-reports-finance.sql) appear in the Reports library under "Finance" and run through
     the same runner as the sales reports. This page holds the admin-only setup they need: GL account codes, the fee split, tax jurisdiction labels, and
     the Stripe CSV import (balance transactions or payouts exported from the Stripe Dashboard). The page never calls Stripe; it reads the CSV in the
     browser, converts decimal dollars to cents with string maths (no floating point), keeps only the columns the database needs, and sends the rows to
     tix.admin_fin_import. Viewers can open the page and read everything; every write control is hidden for them and the database refuses it anyway. */
  RO_NAV.push("finsetup");
  ["admin_report_catalog_finance", "admin_fin_setup", "admin_rpt_fees_components", "admin_rpt_sales_tax_period", "admin_rpt_refunds_chargebacks", "admin_rpt_comp_discount_cost",
    "admin_rpt_gl_export", "admin_rpt_event_finance_audit", "admin_rpt_month_end_close", "admin_rpt_payout_recon", "admin_rpt_payout_order_recon"].forEach(function (k) { RO_RPC[k] = 1; });
  RL_FILTER_LABEL.month = "month";
  function finCents(s) {   // "1,234.56" | "-12.3" | "(5.00)" | "$7" -> integer cents, or null when it is not a plain amount
    var t = String(s == null ? "" : s).trim().replace(/[$,\s]/g, ""), neg = false, m;
    if (!t) return null;
    if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
    if (t.charAt(0) === "-") { neg = !neg; t = t.slice(1); } else if (t.charAt(0) === "+") t = t.slice(1);
    m = /^(\d{0,12})(?:\.(\d{0,2})\d*)?$/.exec(t);
    if (!m || (m[1] === "" && !m[2])) return null;
    var cents = Number(m[1] || 0) * 100 + Number(((m[2] || "") + "00").slice(0, 2));
    return String(neg && cents ? -cents : cents);
  }
  var FIN_HEAD = { id: "txn_id", balancetransactionid: "txn_id", transactionid: "txn_id", txnid: "txn_id", type: "type", reportingcategory: "category", category: "category",
    source: "source_id", sourceid: "source_id", paymentintentid: "payment_intent", paymentintent: "payment_intent", chargeid: "charge_id", automaticpayoutid: "payout_id", payoutid: "payout_id",
    gross: "gross", amount: "amount", fee: "fee", net: "net", currency: "currency", created: "created", createdutc: "created", availableon: "available_on", availableonutc: "available_on",
    description: "description", arrivaldate: "arrival_date", arrivaldateutc: "arrival_date", status: "status" };
  function finParse(text) {
    var rows = parseCSV(text), head, idx = {}, out = [], bad = 0, kind, i;
    if (rows.length < 2) throw new Error("The file needs a header row and at least one data row.");
    head = rows[0].map(function (h) { return FIN_HEAD[String(h).toLowerCase().replace(/[^a-z0-9]/g, "")] || null; });
    head.forEach(function (k, c) { if (k && idx[k] == null) idx[k] = c; });
    kind = idx.arrival_date != null ? "payouts" : "balance";
    if (kind === "balance" && (idx.txn_id == null || (idx.gross == null && idx.amount == null))) throw new Error("This does not look like a Stripe balance or payouts export: need an id column and an amount column.");
    if (kind === "payouts" && (idx.txn_id == null && idx.payout_id == null || idx.amount == null && idx.gross == null)) throw new Error("This payouts file needs an id column and an amount column.");
    function cell(r, k) { return idx[k] == null ? "" : String(r[idx[k]] == null ? "" : r[idx[k]]).trim(); }
    for (i = 1; i < rows.length; i++) {
      var r = rows[i], o;
      if (kind === "payouts") {
        var amt = finCents(cell(r, "amount") || cell(r, "gross")), pid = cell(r, "txn_id") || cell(r, "payout_id");
        if (!pid || amt == null) { bad++; continue; }
        out.push({ payout_id: pid, amount_cents: amt, arrival_date: cell(r, "arrival_date"), status: cell(r, "status"), created: cell(r, "created"), description: cell(r, "description") });
      } else {
        var g = finCents(cell(r, "gross") || cell(r, "amount")), fee = cell(r, "fee") === "" ? "0" : finCents(cell(r, "fee")), net = finCents(cell(r, "net"));
        if (!cell(r, "txn_id") || g == null || fee == null) { bad++; continue; }
        if (net == null) net = String(Number(g) - Number(fee));
        o = { txn_id: cell(r, "txn_id"), type: (cell(r, "category") || cell(r, "type") || "other").toLowerCase().replace(/[^a-z_]+/g, "_").replace(/^stripe_fee$/, "fee"), source_id: cell(r, "source_id"), payment_intent: cell(r, "payment_intent"),
          charge_id: cell(r, "charge_id"), payout_id: cell(r, "payout_id"), gross_cents: g, fee_cents: fee, net_cents: net, currency: cell(r, "currency"), created: cell(r, "created"), available_on: cell(r, "available_on"), description: cell(r, "description") };
        out.push(o);
      }
    }
    return { kind: kind, rows: out, skipped: bad, total: rows.length - 1 };
  }
  function finBp(s) { var n = Math.round(Number(s) * 100); return isNaN(n) ? NaN : n; }
  function finPct(bp) { return (Number(bp || 0) / 100).toFixed(2) + "%"; }

  VIEWS.finsetup = function () {
    return rpc("tix", "admin_fin_setup", { p_app: APP }).then(function (S) {
      var ro = isRO();
      function codeCell(x) { return x.code ? "<b>" + esc(x.code) + "</b>" + (x.name ? ' <span class="hint">' + esc(x.name) + "</span>" : "") : '<span class="hint">not set</span>'; }
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Finance setup</h1><div class="muted">GL codes, the fee split, tax jurisdiction labels and the Stripe file import behind the Finance reports.</div></div>' +
        '<div class="btns"><button type="button" class="btn ghost" id="fsReports">Finance reports</button></div></div>' +
        '<div class="notice" role="status"><b>Draft for finance review.</b> Nothing here moves money or files anything. Account codes, the fee split and jurisdiction labels are only what finance enters; the system assumes none and applies no tax rule. Stripe data enters only through the CSV import below (no live Stripe call).</div>' +
        '<section class="panel"><h2>GL account codes</h2><p class="hint">One code per line type. A ticket kind or one ticket type can have its own sales account; the most specific wins. Lines with no code export as UNMAPPED.</p>' +
        table([["Line", function (x) { return esc(x.label) + '<br><span class="hint">' + esc(x.group) + "</span>"; }], ["Account", codeCell], ["", function (x) { return '<button type="button" class="btn sm ghost" data-gl="' + esc(x.key) + '">Edit</button>'; }]], S.keys, "") +
        '<h3>Sales account overrides</h3>' +
        table([["Applies to", function (x) { return esc(x.label); }], ["Account", codeCell], ["", function (x) { return '<button type="button" class="btn sm ghost" data-gl="' + esc(x.key) + '">Edit</button>'; }]], S.overrides, "No overrides: every ticket sale uses the default sales account.") +
        '<div class="btns" style="margin-top:10px"><button type="button" class="btn ghost" id="glAddKind">Add a ticket kind override</button><button type="button" class="btn ghost" id="glAddType">Add a ticket type override</button></div></section>' +
        '<section class="panel"><h2>Fee split</h2><p class="hint">How the fees collected on an order are allocated to service, facility, card and other fees. The most specific row wins (ticket type, then event, then brand). Fees with no split show as No split set. This is an accounting allocation, not a record of how the buyer was charged.</p>' +
        table([["Applies to", function (x) { return esc(x.target); }], ["Service", function (x) { return finPct(x.service_bp); }, 1], ["Facility", function (x) { return finPct(x.facility_bp); }, 1], ["Card", function (x) { return finPct(x.card_bp); }, 1], ["Other", function (x) { return finPct(x.other_bp); }, 1],
          ["", function (x) { return '<button type="button" class="btn sm ghost" data-fs="' + esc(x.id) + '">Edit</button> <button type="button" class="btn sm ghost" data-fsdel="' + esc(x.id) + '">Delete</button>'; }]], S.fee_splits, "No split set: all fees show as No split set.") +
        '<div class="btns" style="margin-top:10px"><button type="button" class="btn ghost" id="fsAdd">Add a fee split</button></div></section>' +
        '<section class="panel"><h2>Tax jurisdictions</h2><p class="hint">A label and filing frequency for the Sales tax report, per brand or per event. It does not set a rate or a rule; tax is read from what each order charged.</p>' +
        table([["Applies to", function (x) { return esc(x.target); }], ["Jurisdiction", function (x) { return esc(x.jurisdiction); }], ["Filing", function (x) { return esc(x.filing_period); }],
          ["", function (x) { return '<button type="button" class="btn sm ghost" data-tj="' + esc(x.id) + '">Edit</button> <button type="button" class="btn sm ghost" data-tjdel="' + esc(x.id) + '">Delete</button>'; }]], S.jurisdictions, "No jurisdictions set: tax shows as Unassigned.") +
        '<div class="btns" style="margin-top:10px"><button type="button" class="btn ghost" id="tjAdd">Add a jurisdiction</button></div></section>' +
        '<section class="panel"><h2>Stripe file import</h2><p class="hint">In the Stripe Dashboard, export <b>balance transactions</b> (with the automatic payout id column) and, optionally, <b>payouts</b>, as CSV. Pick the file here: it is read in this browser, only the money, ids and dates are kept (no names or emails), and a row already imported is skipped. Test-mode and live-mode files both work; do not mix them.</p>' +
        (ro ? "" : '<div class="field"><label for="fiFile">Stripe CSV file</label><input type="file" id="fiFile" accept=".csv,text/csv"></div><div id="fiPreview" role="status"></div>') +
        '<h3>Imports so far</h3><p class="hint">' + n0(S.counts.txns) + " balance rows and " + n0(S.counts.payouts) + " payouts stored.</p>" +
        table([["#", function (x) { return String(x.id); }], ["When", function (x) { return esc(fmtDT(x.at)); }], ["Type", function (x) { return esc(x.kind); }], ["File", function (x) { return esc(x.filename); }],
          ["Rows", function (x) { return n0(x.rows_total); }, 1], ["New", function (x) { return n0(x.rows_new); }, 1], ["Duplicates", function (x) { return n0(x.rows_dupe); }, 1], ["Skipped", function (x) { return n0(x.rows_bad); }, 1],
          ["", function (x) { return '<button type="button" class="btn sm ghost" data-fibatch="' + esc(x.id) + '">Delete import</button>'; }]], S.batches, "Nothing imported yet.") + "</section></div>";

      function reload() { return VIEWS.finsetup(); }
      function ask(spec) { return openDialog(spec); }
      on("fsReports", "click", function () { return go("reportlib"); });
      function glEditor(key, label, cur) {
        return ask({ title: "GL account: " + label, body: '<div class="form">' + fld("g_code", "Account code (blank removes it)", "text", cur.code || "", { attrs: ' maxlength="40"', hint: "Letters, numbers and . _ : / - only." }) +
          fld("g_name", "Account name", "text", cur.name || "", { attrs: ' maxlength="120"' }) + "</div>", buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          validate: function (b) { if (v(b, "g_code") && !/^[A-Za-z0-9._:\/ -]{1,40}$/.test(v(b, "g_code"))) return "Use letters, numbers and . _ : / - only in the code."; },
          collect: function (b) { return { code: v(b, "g_code"), name: v(b, "g_name") }; } }).then(function (r) {
          if (!r) return;
          return rpc("tix", "admin_fin_gl_set", { p_app: APP, p_key: key, p_code: r.code, p_name: r.name || null, p_memo: null }).then(function () { toast("Saved"); return reload(); });
        });
      }
      $$("[data-gl]").forEach(function (b) {
        on(b, "click", function () {
          var all = S.keys.concat(S.overrides), x = all.find(function (k) { return k.key === b.dataset.gl; });
          return glEditor(x.key, x.label, x);
        });
      });
      on("glAddKind", "click", function () {
        return ask({ title: "Sales account for a ticket kind", body: '<div class="form">' + fld("k_kind", "Ticket kind", "select", "", { options: (S.kinds || []).map(function (k) { return [k, k]; }) }) + "</div>",
          buttons: [{ label: "Continue", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], collect: function (b) { return v(b, "k_kind"); } }).then(function (k) { if (k) return glEditor("kind:" + k, "ticket kind " + k, {}); });
      });
      on("glAddType", "click", function () {
        return ask({ title: "Sales account for one ticket type", body: '<div class="form">' + fld("t_type", "Ticket type", "select", "", { options: (S.ticket_types || []).map(function (t) { return [t.id, t.label]; }), wide: true }) + "</div>",
          buttons: [{ label: "Continue", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], collect: function (b) { return v(b, "t_type"); } }).then(function (t) {
          if (!t) return; var tt = S.ticket_types.find(function (x) { return x.id === t; }); return glEditor("type:" + t, "ticket type " + (tt ? tt.label : t), {});
        });
      });
      function splitEditor(cur) {
        cur = cur || { scope: "brand" };
        return ask({ title: cur.id ? "Edit fee split" : "Add a fee split", body: '<div class="form">' +
          fld("s_scope", "Applies to", "select", cur.scope, { options: [["brand", "Whole brand"], ["event", "One event"], ["ticket_type", "One ticket type"]], disabled: !!cur.id }) +
          fld("s_event", "Event", "select", cur.event_id || "", { options: [["", "-"]].concat((S.events || []).map(function (e) { return [e.id, e.title]; })), disabled: !!cur.id }) +
          fld("s_type", "Ticket type", "select", cur.ticket_type_id || "", { options: [["", "-"]].concat((S.ticket_types || []).map(function (t) { return [t.id, t.label]; })), disabled: !!cur.id, wide: true }) +
          fld("s_svc", "Service %", "text", cur.id ? (cur.service_bp / 100).toFixed(2) : "", { attrs: ' inputmode="decimal"' }) + fld("s_fac", "Facility %", "text", cur.id ? (cur.facility_bp / 100).toFixed(2) : "", { attrs: ' inputmode="decimal"' }) +
          fld("s_card", "Card %", "text", cur.id ? (cur.card_bp / 100).toFixed(2) : "", { attrs: ' inputmode="decimal"' }) + fld("s_oth", "Other %", "text", cur.id ? (cur.other_bp / 100).toFixed(2) : "", { attrs: ' inputmode="decimal"', hint: "The four must add up to 100." }) +
          fld("s_note", "Note", "text", cur.note || "", { attrs: ' maxlength="300"', wide: true }) + "</div>", wide: true,
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          validate: function (b) {
            var s = v(b, "s_scope"), t = finBp(v(b, "s_svc") || 0) + finBp(v(b, "s_fac") || 0) + finBp(v(b, "s_card") || 0) + finBp(v(b, "s_oth") || 0);
            if (s === "event" && !v(b, "s_event")) return "Pick the event.";
            if (s === "ticket_type" && !v(b, "s_type")) return "Pick the ticket type.";
            if (isNaN(t) || t !== 10000) return "The four shares must add up to 100.00.";
          },
          collect: function (b) { return { id: cur.id, scope: v(b, "s_scope"), event_id: v(b, "s_event") || null, ticket_type_id: v(b, "s_type") || null, service_bp: finBp(v(b, "s_svc") || 0), facility_bp: finBp(v(b, "s_fac") || 0),
            card_bp: finBp(v(b, "s_card") || 0), other_bp: finBp(v(b, "s_oth") || 0), note: v(b, "s_note") }; } }).then(function (r) {
          if (!r) return; delete r.id;
          return rpc("tix", "admin_fin_fee_split_set", { p_app: APP, p: r }).then(function () { toast("Fee split saved"); return reload(); });
        });
      }
      on("fsAdd", "click", function () { return splitEditor(null); });
      $$("[data-fs]").forEach(function (b) { on(b, "click", function () { return splitEditor(S.fee_splits.find(function (x) { return x.id === b.dataset.fs; })); }); });
      $$("[data-fsdel]").forEach(function (b) {
        on(b, "click", function () {
          return confirmAction({ title: "Delete this fee split", message: "Fees that used it will show as No split set (or use a less specific row).", danger: true, confirmLabel: "Delete", reason: false }).then(function (ok) {
            if (ok) return rpc("tix", "admin_fin_fee_split_delete", { p_app: APP, p_id: b.dataset.fsdel }).then(function () { toast("Deleted"); return reload(); });
          });
        });
      });
      function juriEditor(cur) {
        cur = cur || { scope: "brand", filing_period: "monthly" };
        return ask({ title: cur.id ? "Edit jurisdiction" : "Add a jurisdiction", body: '<div class="form">' +
          fld("j_scope", "Applies to", "select", cur.scope, { options: [["brand", "Whole brand"], ["event", "One event"]], disabled: !!cur.id }) +
          fld("j_event", "Event", "select", cur.event_id || "", { options: [["", "-"]].concat((S.events || []).map(function (e) { return [e.id, e.title]; })), disabled: !!cur.id }) +
          fld("j_name", "Jurisdiction name", "text", cur.jurisdiction || "", { attrs: ' maxlength="120"', required: true, wide: true }) +
          fld("j_fp", "Filing frequency", "select", cur.filing_period || "monthly", { options: [["monthly", "Monthly"], ["quarterly", "Quarterly"], ["annual", "Annual"]] }) +
          fld("j_note", "Note", "text", cur.note || "", { attrs: ' maxlength="300"', wide: true }) + "</div>",
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          validate: function (b) { if (v(b, "j_name").length < 2) return "Enter the jurisdiction name."; if (v(b, "j_scope") === "event" && !v(b, "j_event")) return "Pick the event."; },
          collect: function (b) { return { scope: v(b, "j_scope"), event_id: v(b, "j_event") || null, jurisdiction: v(b, "j_name"), filing_period: v(b, "j_fp"), note: v(b, "j_note") }; } }).then(function (r) {
          if (!r) return;
          return rpc("tix", "admin_fin_juris_set", { p_app: APP, p: r }).then(function () { toast("Jurisdiction saved"); return reload(); });
        });
      }
      on("tjAdd", "click", function () { return juriEditor(null); });
      $$("[data-tj]").forEach(function (b) { on(b, "click", function () { return juriEditor(S.jurisdictions.find(function (x) { return x.id === b.dataset.tj; })); }); });
      $$("[data-tjdel]").forEach(function (b) {
        on(b, "click", function () {
          return confirmAction({ title: "Delete this jurisdiction", message: "Tax for it will show as Unassigned (or under the brand label).", danger: true, confirmLabel: "Delete", reason: false }).then(function (ok) {
            if (ok) return rpc("tix", "admin_fin_juris_delete", { p_app: APP, p_id: b.dataset.tjdel }).then(function () { toast("Deleted"); return reload(); });
          });
        });
      });
      $$("[data-fibatch]").forEach(function (b) {
        on(b, "click", function () {
          return confirmAction({ title: "Delete import #" + b.dataset.fibatch, message: "Removes the rows that import added (and payouts it created). Rows from other imports stay.", danger: true, confirmLabel: "Delete import", reason: false }).then(function (ok) {
            if (ok) return rpc("tix", "admin_fin_delete_batch", { p_app: APP, p_batch: Number(b.dataset.fibatch) }).then(function (r) { toast(n0(r.rows_removed) + " rows removed"); return reload(); });
          });
        });
      });
      var fi = $("#fiFile");
      if (fi) fi.addEventListener("change", function () {
        var f = fi.files[0], box = $("#fiPreview"); if (!f) return;
        if (f.size > 8 * 1024 * 1024) { box.innerHTML = errBlock("That file is over 8 MB. Export a shorter date range."); return; }
        f.text().then(function (text) {
          var p;
          try { p = finParse(text); } catch (e) { box.innerHTML = errBlock(e); return; }
          if (p.rows.length > 20000) { box.innerHTML = errBlock("Over 20,000 rows. Export a shorter date range."); return; }
          if (!p.rows.length) { box.innerHTML = errBlock("No usable rows found."); return; }
          box.innerHTML = '<div class="notice" role="status">Found a Stripe <b>' + (p.kind === "payouts" ? "payouts" : "balance transactions") + "</b> file: <b>" + n0(p.rows.length) + "</b> usable rows" + (p.skipped ? ", " + n0(p.skipped) + " skipped (missing id or amount)" : "") +
            ". First row: " + esc(p.kind === "payouts" ? p.rows[0].payout_id + " " + money(p.rows[0].amount_cents) : p.rows[0].txn_id + " " + p.rows[0].type + " " + money(p.rows[0].gross_cents)) + '. Rows already imported are skipped.</div>' +
            '<div class="btns"><button type="button" class="btn" id="fiGo">Import ' + n0(p.rows.length) + " rows</button></div>";
          on("fiGo", "click", function () {
            return rpc("tix", "admin_fin_import", { p_app: APP, p_kind: p.kind, p_filename: f.name, p_rows: p.rows }).then(function (r) {
              toast(n0(r.rows_new) + " new, " + n0(r.rows_dupe) + " already there, " + n0(r.rows_bad) + " skipped");
              return reload();
            });
          });
        });
      });
      if (isRO()) roSweep();
    });
  };
  window.__finParse = finParse;   // for the browser test of the CSV reader

  // ===================================================================================== 17. Audiences and email
  /* Lists are computed from our own data. Only people who may be emailed (marketing consent, not unsubscribed) are exported or
     synced. Mail Hub is reached by deploy/sync_audiences_to_mailhub.py on THEMATRIX, never from this page. */
  VIEWS.audiences = function () {
    return loadCatalog().then(function () {
      var year = curYear();
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Audiences and email</h1><div class="muted">Lists from our own orders, comps and entrants</div></div><div class="btns">' + yearSelect("auYear", year) + '<button type="button" class="btn ghost" id="auRefresh" style="align-self:flex-end">Refresh</button></div></div>' +
        '<div class="notice" role="status"><b>Mail Hub does not send real email yet</b> (no sending service is connected). Syncing creates contacts, lists and campaign <b>drafts</b> only. Comp and ticket confirmation emails are transactional and separate from these lists.</div>' +
        '<div id="auBody"><p class="muted" role="status">Loading...</p></div></div>';
      function load() {
        $("#auBody").innerHTML = '<p class="muted" role="status">Loading...</p>';
        return Promise.all([rpc12("tix", "admin_audiences", { p_app: APP, p_year: Number($("#auYear").value) }), rpc12("tix", "admin_sync_status", { p_app: APP }).catch(function () { return null; })]).then(function (r) { paint(r[0], r[1]); }).catch(fail12($("#auBody"), "Audiences"));
      }
      function fail12(el, what) { return function (e) { if (!e.notOn) console.warn(e); el.innerHTML = e.notOn ? notOn12(what) + '<p class="hint">Audience counts, previews and the Mail Hub hand-off appear here once that file is applied. Until then you can export tickets, orders and comps from Exports, and registrants from Registrants.</p>' : errBlock(e); }; }
      bindYear("auYear", load); on("auRefresh", "click", load);
      function paint(a, sync) {
        var list = a.audiences || [], groups = {};
        list.forEach(function (x) { (groups[x.group] = groups[x.group] || []).push(x); });
        var last = sync && sync.last_done, pend = sync && sync.pending, drafts = (sync && sync.drafts) || [];
        $("#auBody").innerHTML =
          (a.consent_rows === 0 ? '<div class="notice warn" role="status"><b>Nobody has opted in to marketing email yet.</b> Every audience shows 0 people who may be emailed until marketing consent is collected (see the proposal in the 12 SQL file: an unticked "Email me about future events" box on the order form). Counts of everyone with an email are shown so you can see the size of each list.</div>' : "") +
          '<section class="panel" aria-labelledby="auSync"><h2 id="auSync">Mail Hub</h2><div class="btns"><span>Last sync: <b>' + (last ? fmtDT(last.finished_at) : "never") + "</b>" + (pend ? " - " + pill("Sync requested " + fmtDT(pend.requested_at), "warn") : "") + "</span>" +
          '<button type="button" class="btn" id="auReq"' + (pend ? " disabled" : "") + '>Request sync</button></div><p class="hint">A sync runs on THEMATRIX: <code>deploy/sync_audiences_to_mailhub.py --live</code>. It adds consenting contacts and one list per audience to the Concours brand, pulls unsubscribes back, and creates drafts. ' +
          n0(a.consent_rows) + " people have opted in; " + n0(a.unsubscribed_rows) + " have unsubscribed.</p></section>" +
          Object.keys(groups).map(function (g) {
            return '<section class="panel" aria-label="' + esc(g) + '"><h2>' + esc(g) + "</h2>" + table([["Audience", function (r) { return esc(r.name); }], ["People with an email", function (r) { return n0(r.people); }, 1], ["May be emailed", function (r) { return n0(r.mailable); }, 1],
              ["", function (r) { return '<div class="btns"><button type="button" class="btn ghost sm" data-au-prev="' + esc(r.key) + '">Preview</button><button type="button" class="btn ghost sm" data-au-csv="' + esc(r.key) + '">CSV</button><button type="button" class="btn sm" data-au-promo="' + esc(r.key) + '">Create promo</button></div>'; }]], groups[g], "") + "</section>";
          }).join("") +
          '<section class="panel" aria-labelledby="auDr"><h2 id="auDr">Campaign drafts</h2>' + table([["Created", function (r) { return fmtDT(r.created_at); }], ["Audience", function (r) { return esc(r.audience_name || "-"); }], ["Subject", function (r) { return esc(r.subject); }], ["Promo", function (r) { return '<span class="mono">' + esc(r.promo_code || "-") + "</span>"; }],
            ["Status", function (r) { return pill(r.status === "synced" ? "In Mail Hub (draft)" : r.status, r.status === "synced" ? "ok" : r.status === "failed" ? "bad" : "warn"); }]], drafts, "No drafts yet. Use Create promo on an audience.") + "</section>";
        on("auReq", "click", function () { return rpc12("tix", "admin_request_sync", { p_app: APP, p_keys: null }).then(function () { toast("Sync requested. It runs the next time the sync script is run."); return load(); }); });
        function aud(k) { return list.find(function (x) { return x.key === k; }); }
        $$("[data-au-prev]").forEach(function (b) { on(b, "click", function () { return previewAudience(aud(b.dataset.auPrev)); }); });
        $$("[data-au-csv]").forEach(function (b) { on(b, "click", function () { return audienceCsv(aud(b.dataset.auCsv)); }); });
        $$("[data-au-promo]").forEach(function (b) { on(b, "click", function () { return createPromo(aud(b.dataset.auPromo), load); }); });
      }
      var AUD_COLS = [["email", "email"], ["name", "name"], ["tags", function (r) { return (r.tags || []).join(";"); }], ["source", "source"], ["marketing_consent", function (r) { return r.consent ? "yes" : "no"; }], ["unsubscribed", function (r) { return r.unsubscribed ? "yes" : "no"; }]];
      function members(a, everyone) { return rpc12("tix", "admin_audience_members", { p_app: APP, p_key: a.key, p_year: Number($("#auYear").value), p_mailable_only: !everyone }); }
      function audienceCsv(a) { return members(a, false).then(function (rows) { download("concours-audience-" + a.key.replace(/[^a-z0-9]+/gi, "-").slice(0, 40) + "-" + todayStr() + ".csv", toCSV(AUD_COLS, rows)); toast(n0(rows.length) + " people who may be emailed"); }); }
      function previewAudience(a) {
        function body(rows, everyone) {
          return '<div class="btns"><label class="check"><input type="checkbox" id="pvAll"' + (everyone ? " checked" : "") + "> Show everyone with an email (internal view, not for sending)</label></div>" +
            '<p class="hint">' + n0(rows.length) + (everyone ? " people with an email" : " people who may be emailed") + (rows.length > 100 ? "; first 100 shown" : "") + "</p>" +
            table([["Email", function (r) { return esc(r.email); }], ["Name", function (r) { return esc(r.name || "-"); }], ["Tags", function (r) { return esc((r.tags || []).join(", ")); }], ["Source", function (r) { return esc(r.source); }],
              ["May be emailed", function (r) { return r.consent && !r.unsubscribed ? pill("Yes", "ok") : pill(r.unsubscribed ? "Unsubscribed" : "No consent", "warn"); }]], rows.slice(0, 100), "Nobody on this list may be emailed yet.");
        }
        function show(everyone) {
          return members(a, everyone).then(function (rows) {
            return openDialog({ title: a.name, wide: true, body: body(rows, everyone), buttons: [{ label: "Close", value: "cancel", cls: "ghost" }],
              onOpen: function (b) { $("#pvAll", b).addEventListener("change", function () { var next = $("#pvAll", b).checked; closeDialog(null); show(next); }); } });
          });
        }
        return show(false);
      }
      function createPromo(a, reload) {
        var code = ("AUD" + String(a.name).replace(/[^A-Za-z0-9]/g, "").slice(0, 6) + String(Math.floor(Math.random() * 90) + 10)).toUpperCase();
        return openDialog({ title: "Create promo for " + a.name, wide: true,
          body: '<div class="notice">Creates a promo code now (live at checkout once the ticket types are on sale) and saves a Mail Hub campaign <b>draft</b> for this audience. Nothing is emailed.</div><div class="form">' +
            fld("f_code", "Promo code", "text", code, { required: true, hint: "Letters and numbers" }) + fld("f_pct", "Percent off", "number", 10, { attrs: ' min="1" max="100" step="1"' }) +
            fld("f_max", "Maximum uses", "number", "", { hint: "Blank = unlimited", attrs: ' min="1" step="1"' }) + fld("f_ends", "Ends", "date", "") +
            fld("f_subj", "Subject", "text", "A thank-you from Audrain Concours: " + code, { required: true, wide: true }) + fld("f_pre", "Preview text", "text", "Your code is inside.", { wide: true }) +
            fld("f_body", "Email body (HTML)", "textarea", "<p>Thank you for being part of Audrain Concours &amp; Motor Week.</p>\n<p>Use code <b>" + code + "</b> at checkout.</p>", { wide: true, attrs: ' rows="6"' }) + postFields("pn_", "Visible to everyone who opens the app, not only this audience.") + "</div>",
          buttons: [{ label: "Create promo and draft", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          validate: function (b) {
            if (!/^[A-Z0-9]{3,24}$/.test(v(b, "f_code").toUpperCase())) return "The code can use letters and numbers only (3 to 24).";
            if (!isInt(v(b, "f_pct"), 1, 100) || v(b, "f_pct") === "") return "Percent off must be a whole number from 1 to 100.";
            if (v(b, "f_subj").length < 3 || v(b, "f_body").length < 10) return "Enter a subject and a body.";
            var pr = readPost(b, "pn_", v(b, "f_subj"), v(b, "f_body")); if (pr.error) return pr.error;
          },
          collect: function (b) { return { code: v(b, "f_code").toUpperCase(), pct: Number(v(b, "f_pct")), max: intOrNull(v(b, "f_max")), ends: v(b, "f_ends"), subject: v(b, "f_subj"), pre: v(b, "f_pre"), html: v(b, "f_body"), post: readPost(b, "pn_", v(b, "f_subj"), v(b, "f_body")).post }; } }).then(function (d) {
          if (!d) return;
          return rpc("tix", "admin_upsert_promo", { p_app: APP, p_promo: { code: d.code, pct_off: d.pct, max_uses: d.max, ends: d.ends ? dayAfter(d.ends) : null, active: true } }).then(function () {
            var draft = { audience_key: a.key, audience_name: a.name, promo_code: d.code, subject: d.subject, preheader: d.pre, body_html: d.html };
            return (d.post ? rpc("tix", "admin_save_mail_draft_with_post", { p_app: APP, p_draft: draft, p_post: d.post }).catch(soft14) : rpc12("tix", "admin_save_mail_draft", { p_app: APP, p_draft: draft })).then(function (res) {
              toast("Promo " + d.code + " created and the draft is saved" + postStatusLine(res) + ". Nothing was sent."); return reload();
            }).catch(function (e) {
              if (!e.notOn) throw e;
              download("mail-draft-" + d.code + ".json", JSON.stringify({ audience: a.name, promo_code: d.code, subject: d.subject, preheader: d.pre, body_html: d.html }, null, 2));
              toast("Promo " + d.code + " created. The draft needs the 12 SQL, so it was downloaded instead.");
            });
          });
        });
      }
      return load();
    });
  };

  // ===================================================================================== 18. Dashboard: leadership view + season history
  /* Ported from the old Concours leadership page (retiring). Rules kept: sales are shown NET (gross less discounts and
     refunds), comps are reported separately and never counted as sales, and the $1,000,000 goal is shown on its own
     (gross face value incl. comps) basis with its caveat. History (2025 and final 2026) comes from analytics.admin_net_history,
     loaded by backend/tools/load_net_history.py from the Showpass itemized files; nothing is embedded in this page. */
  var GOAL_WARNING = "The $1,000,000 goal was set as 1.3824 x a stated 2025 figure of $723,404. That $723,404 is NOT reproducible from the 2025 source file, which totals $1,794,832 gross and $569,619 net sales. Treat progress-to-goal as indicative until the target's basis is confirmed.";
  function daysTo(dateStr) { if (!dateStr) return null; var a = new Date(dateStr + "T12:00:00"), b = new Date(todayStr() + "T12:00:00"); return Math.round((a - b) / 86400000); }
  function seasonOf(hist, y) { return hist && hist.seasons ? hist.seasons.filter(function (s) { return s.year === y; })[0] : null; }
  /* A season whose source starts with "Etix" is the live 2027 season, loaded nightly from the Etix Export Transaction Data by
     backend/tools/load_etix_2027.py (backend/220). It is still selling, so it is NOT a closed Showpass season. */
  function isEtix(s) { return !!(s && /^etix/i.test(String(s.source || ""))); }
  function cumAt(series, dte) { var v = 0, any = false; (series || []).forEach(function (p) { if (p.dte >= dte) { v = p.cum_net_cents; any = true; } }); return any ? v : 0; }
  function hubTop(d, hist) {
    var k = d.kpis || {}, year = d.year, hs = seasonOf(hist, year), prior = seasonOf(hist, year - 1), left = daysTo(d.event_date);
    var etix = isEtix(hs), net = hs ? hs.net_cents : k.net_cents, closed = !!hs && !etix;
    var gross = hs ? hs.gross_cents : Number(k.gross_cents || 0) + Number(k.comp_face_value_cents || 0);
    var goal = d.goal_cents, gp = goal ? Math.max(0, Math.min(100, gross / goal * 100)) : null;
    var share = null, proj = null;
    if (!closed && prior && left != null && left >= 0 && net > 0) { var fin = prior.net_cents; share = fin ? cumAt(prior.series, left) / fin : null; if (share && share > 0.05) proj = Math.round(net / share); }
    var yoy = null; if (!closed && prior && left != null && net > 0) { var atNow = cumAt(prior.series, Math.max(0, left)); yoy = atNow ? net / atNow - 1 : null; }
    var fresh = '<div class="notice" role="status"><b>Current.</b> ' + (closed ? esc(year) + " is a closed season: Showpass data complete through " + esc(hs.last_txn) + " (" + esc(hs.source || "itemized sales file") + ")." : etix ? esc(year) + " is selling on Etix: sales through " + esc(hs.last_txn) + ", loaded " + esc(fmtDT(hs.loaded_at)) + " (" + esc(hs.source) + ")." : "Live: our own ticketing orders as of " + esc(fmtDT(d.as_of)) + ".") +
      (hist && hist.seasons && hist.seasons.length ? " Season history loaded: " + hist.seasons.map(function (s) { return esc(s.year) + " (through " + esc(s.last_txn) + ")"; }).join(", ") + "." : "") + "</div>";
    var histMissing = !hist || !hist.seasons || !hist.seasons.length;
    return '<header class="mast"><div><div class="eyebrow">Audrain Newport Concours &amp; Motor Week</div><h2 class="mast-h">Concours ticket sales</h2><p class="muted" style="margin:4px 0 0">Net sales: what buyers actually paid. Comps are reported separately and are never counted as sales.</p></div>' +
      '<div class="countdown" aria-label="Days to the event"><span class="n">' + (left == null ? "-" : Math.abs(left)) + '</span><div class="eyebrow">' + (left == null ? "event date not set" : left >= 0 ? "days to Concours" : "days since Concours") + "</div></div></header>" +
      (histMissing ? '<div class="notice warn" role="status"><b>History not loaded yet.</b> Last year\'s and 2026\'s season history needs <code>backend/12-concours-hub.sql</code> applied and <code>backend/tools/load_net_history.py --live</code> run. Until then this page shows live 2027 numbers only and the comparison charts say so.</div>' : fresh) +
      '<section aria-labelledby="hTop"><h2 id="hTop" class="sr">Headline numbers</h2><div class="grid tiles">' +
      tile("Net sales " + year, money(net), closed ? "Showpass net sales (before service fees)" : etix ? "Etix ticket price, refunds removed, comps excluded, before Etix fees" + (yoy != null ? " - " + (yoy >= 0 ? "+" : "") + (yoy * 100).toFixed(1) + "% vs this point in " + (year - 1) : "") : (k.refunded_cents ? money(k.refunded_cents) + " refunded" : "Orders after discounts, before refunds are removed daily") + (yoy != null ? " - " + (yoy >= 0 ? "+" : "") + (yoy * 100).toFixed(1) + "% vs this point in " + (year - 1) : "")) +
      tile(closed ? "Admissions" : "Paid tickets", hs ? n0(hs.admissions) : n0(k.paid_tickets), closed ? "Ticket quantity incl. bundle sub-tickets" : etix ? "Etix paid tickets per performance (a two-day package counts on each day); comps separate" : "Comps: " + n0(k.comp_tickets) + " (separate)") +
      tile("Projected finish", proj != null ? money(proj) : "-", proj != null ? "On " + (year - 1) + "'s shape: only " + (share * 100).toFixed(1) + "% of that season had landed by now" : closed ? "Season is over" : prior ? "Shown once there are sales to project from" : "Needs last year's history") +
      tile((year - 1) + " full season", prior ? money(prior.net_cents) : "-", prior ? (net && prior.net_cents ? (net / prior.net_cents * 100).toFixed(1) + "% of it so far" : "Net sales, closed season") : "History not loaded") + "</div></section>" +
      '<section class="panel" aria-labelledby="hRace"><div class="head"><h2 id="hRace">Cumulative net sales, aligned on days to the event</h2></div><p class="hint">Each season is lined up on the days remaining until its own event, so the curves compare like for like. ' +
      'Past seasons are Showpass net sales; the current season is ' + (etix ? "Etix net sales (ticket price, refunds removed on the day they happen)" : "our own orders net of discounts, with refunds counted in total only") + '.</p><div id="hubRace" class="chartbox"></div><div id="hubRaceT"></div></section>' +
      '<section class="panel" aria-labelledby="hGoal"><div class="head"><h2 id="hGoal">Progress against the goal</h2><span class="eyebrow">' + (gp == null ? "no goal set" : gp.toFixed(1) + "% of goal") + '</span></div>' +
      (goal ? '<div class="goalbar" role="img" aria-label="' + gp.toFixed(1) + ' percent of the goal"><div class="goalfill" style="width:' + gp.toFixed(1) + '%"></div></div><div class="goalscale"><span>$0</span><span>' + esc(money(gross)) + ' to date</span><span>' + esc(money(goal)) + "</span></div>" : '<p class="muted">No goal is set for ' + esc(year) + ". Set one under Ad spend and goal.</p>") +
      '<p class="hint">Shown on gross face value including comps, which is the goal\'s own basis. ' + esc(GOAL_WARNING) + "</p></section>" +
      '<section class="panel" aria-labelledby="hSpend"><h2 id="hSpend">Concours advertising spend by week</h2><p class="hint" id="hubSpendNote"></p><div id="hubSpend" class="chartbox"></div></section>' +
      '<div class="grid two" id="hubSeasons"></div>' +
      '<section class="caveats" aria-labelledby="hCav"><h2 id="hCav">How to read these numbers</h2><dl id="hubCaveats"></dl></section>';
  }
  function hubBind(d, hist) {
    var year = d.year, left = daysTo(d.event_date), prior = seasonOf(hist, year - 1);
    // --- race chart
    var seasons = (hist && hist.seasons ? hist.seasons : []).filter(function (s) { return s.year <= year; });
    var liveRows = (d.daily || []).slice(), liveOn = !seasonOf(hist, year) && d.event_date && liveRows.some(function (r) { return r.gross_cents; });
    var maxD = 0; seasons.forEach(function (s) { s.series.forEach(function (p) { if (p.dte > maxD) maxD = p.dte; }); });
    if (liveOn) liveRows.forEach(function (r) { var x = daysTo2(d.event_date, r.day); if (x > maxD) maxD = x; });
    function daysTo2(ev, day) { return Math.round((new Date(ev + "T12:00:00") - new Date(String(day).slice(0, 10) + "T12:00:00")) / 86400000); }
    var series = [], rows = [], n, cls = ["s2", "s3", "s1"], keys = [];
    seasons.slice(-2).forEach(function (s, i) { keys.push({ key: "y" + s.year, name: s.year + (isEtix(s) ? " (Etix net)" : " (Showpass net)"), cls: cls[i] }); });
    if (liveOn) keys.push({ key: "live", name: year + " (our orders, net of discounts)", cls: "s1" });
    if (!seasonOf(hist, year) && !liveOn && !seasons.length) { drawChart($("#hubRace"), { rows: [], empty: "No sales yet, and no season history loaded to compare against." }); }
    else {
      for (n = maxD; n >= 0; n--) {
        var row = { dte: n }; var anyPoint = false;
        seasons.slice(-2).forEach(function (s) { var has = s.series.some(function (p) { return p.dte >= n; }); row["y" + s.year] = has ? cumAt(s.series, n) : null; if (has) anyPoint = true; });
        if (liveOn && left != null && n >= left) { var cum = 0; liveRows.forEach(function (r) { if (daysTo2(d.event_date, r.day) >= n) cum += Number(r.gross_cents || 0); }); row.live = cum; }
        rows.push(row);
      }
      // trim leading empty days so the chart starts where sales start
      var first = rows.findIndex(function (r) { return keys.some(function (k) { return r[k.key] > 0; }); }); if (first > 0) rows = rows.slice(first);
      var step = Math.max(1, Math.round(rows.length / 60)); var thin = rows.filter(function (r, i) { return i % step === 0 || i === rows.length - 1; });
      drawChart($("#hubRace"), { rows: thin, unit: "$", title: "Cumulative net sales by days to the event", label: function (r) { return r.dte + "d"; }, empty: "No data yet.",
        series: keys.map(function (k) { return { key: k.key, name: k.name, kind: "line", cls: k.cls, dash: k.key !== "live" && k.key !== "y" + year }; }),
        readout: function (r) { return r.dte + " days out: " + keys.map(function (k) { return k.name + " " + (r[k.key] == null ? "-" : money(r[k.key])); }).join(" - "); } });
      $("#hubRaceT").innerHTML = thin.length ? tableView("Show as a table", table([["Days out", function (r) { return n0(r.dte); }, 1]].concat(keys.map(function (k) { return [k.name, function (r) { return r[k.key] == null ? "-" : money(r[k.key]); }, 1]; })), thin, "")) : "";
    }
    // --- ad spend by week
    var wk = (d.weekly || []).filter(function (w) { return w.ad_spend_cents; });
    $("#hubSpendNote").textContent = wk.length ? "Concours campaigns only; restaurant, museum and boosted-post spend are excluded. Meta holds no 2024 or 2025 data for this account, so there is no prior-year spend to compare." :
      "No Concours ad spend is loaded for " + year + ". It loads with backend/tools/load_net_history.py --live --spend (Meta, Concours campaigns only), or enter it under Ad spend and goal.";
    drawChart($("#hubSpend"), { rows: wk, unit: "$", title: "Concours ad spend by week", label: function (r) { return fmtDay(r.week_start); }, empty: "No ad spend loaded.", series: [{ key: "ad_spend_cents", name: "Ad spend", kind: "bar", cls: "s2" }],
      readout: function (r) { return "Week of " + fmtDay(r.week_start) + ": " + money(r.ad_spend_cents); } });
    // --- by event, for every season we hold, plus the live season
    var box = $("#hubSeasons"), html = "";
    (hist && hist.seasons ? hist.seasons : []).slice().reverse().forEach(function (s) {
      var tot = s.net_cents || 0;
      html += '<section class="panel" aria-label="' + esc(s.year) + ' by event"><h2>Net sales by event, ' + esc(s.year) + "</h2>" + table([["Event", function (r) { return esc(String(r.event).replace(/^\d{4}\s+/, "")); }], ["Admissions", function (r) { return n0(r.admissions); }, 1], ["Net sales", function (r) { return money(r.net_cents); }, 1],
        ["Gross (face)", function (r) { return money(r.gross_cents); }, 1], ["Share of net", function (r) { return fracMeter(ratio(r.net_cents, tot), r.event + " share"); }]], s.by_event, "No events.") +
        '<p class="hint">Comps and discounts: <b>' + money(s.discount_cents) + "</b> of " + money(s.gross_cents) + " gross (" + pct(ratio(s.discount_cents, s.gross_cents)) + "); refunds " + money(s.refund_cents) + ". Net sales " + money(s.net_cents) + ", " + n0(s.admissions) + " admissions. Source: " + esc(s.source || "") + ".</p></section>";
    });
    if (!seasonOf(hist, year)) html += '<section class="panel" aria-label="Current season by event"><h2>' + esc(year) + " by event (our orders)</h2>" + table([["Event", function (r) { return esc(r.event); }], ["Paid", function (r) { return n0(r.paid_tickets); }, 1], ["Comp (separate)", function (r) { return n0(r.comp_tickets); }, 1], ["Gross", function (r) { return money(r.gross_cents); }, 1]], d.by_event || [], "No events with sales yet.") + "</section>";
    box.innerHTML = html || '<div class="notice" role="status">History by event appears once the season history is loaded.</div>';
    // --- caveats
    var h25 = seasonOf(hist, 2025), h26 = seasonOf(hist, 2026);
    var items = [
      ["Why net sales, not gross", "Gross face value less discounts and refunds equals net sales. 2025 issued " + (h25 ? money(h25.discount_cents) + " of its " + money(h25.gross_cents) + " gross" : "about two-thirds of its gross") + " as comps and discounts (" + (h25 ? pct(ratio(h25.discount_cents, h25.gross_cents)) : "68.2%") + "), almost all of it internal All-Inclusive VIP tickets" +
        (h26 ? "; 2026 finished at " + pct(ratio(h26.discount_cents, h26.gross_cents)) : "; 2026 ran at about 5%") + ". Comparing the years on gross would show a collapse that is only a change in comping policy, so the comparison uses net sales: what buyers actually paid."],
      ["Comps are counted separately", "A comp is a ticket given away. It is never counted as a sale, a dollar of revenue or an admission sold. The hub reports comp tickets and their face value beside the sales numbers, and the sponsor comp report breaks them down."],
      ["What counts as an admission", "Ticket quantity across every Motor Week event, bundle sub-tickets included, because a Two-Day pass really does admit someone to each event it contains. The same rule is applied to both seasons."],
      ["The projection", "This year's net sales scaled up by the share of last season that had landed by this same number of days before the event. Roughly half of a Concours season arrives in the final fortnight, so a straight line badly understates the finish. It assumes this year follows last year's shape, and is blank until there are sales."],
      isEtix(seasonOf(hist, 2027)) ? ["2027 numbers come from Etix", "2027 tickets are sold on Etix. Its Export Transaction Data is loaded nightly: net sales are the ticket price buyers paid, before Etix and processing fees, with refunds removed on the day they happen; comps are kept out of sales and tickets. Paid tickets count each performance, so a two-day package counts on both days. Showpass history is final for 2025 and 2026 and is net of Showpass service fees (net revenue is a separate, lower figure)."] :
      ["2027 numbers are live", "2027 comes from our own ticketing orders in real time. Refunds are removed in total, not by day, so the daily curve is net of discounts but before refunds. Showpass history is final for 2025 and 2026 and is net of Showpass service fees (net revenue is a separate, lower figure)."],
      ["Advertising spend", "Meta campaigns classified as Concours only. This ad account holds no 2024 or 2025 history, so spend has no prior-year comparison, and spend outside Meta is not included."],
      ["No 2024 line", "There is no 2024 Showpass export on file. The 2025 baseline exists only because it was supplied separately as a spreadsheet."]];
    $("#hubCaveats").innerHTML = items.map(function (i) { return "<div><dt>" + esc(i[0]) + "</dt><dd>" + esc(i[1]) + "</dd></div>"; }).join("") + '<div class="flag"><dt>The $1,000,000 goal\'s basis is unconfirmed</dt><dd>' + esc(GOAL_WARNING) + "</dd></div>";
  }

  // ===================================================================================== 19. Hub tools (backend/13-concours-hub-tools.sql)
  /* Tracking links, sellers and affiliates, box office, guest email drafts, email templates. Admin only, enforced in the database.
     Nothing on these pages sends email or moves money: guest email saves a Mail Hub DRAFT, seller payouts are bookkeeping notes,
     box office records cash / card-in-person that was taken at the counter. */
  var ORDER_URL = new URL("../order/", location.href).href;   // same site as this admin page (no hard-coded host)
  // PF 2026-11-24: the tracking-link base follows tix.brands.order_url when the database has one; the page-relative address above stays as the fallback.
  try { SB.rpc("tix", "brand_public", { p_app: APP }).then(function (b) { if (b && /^https:\/\//.test(b.order_url || "")) ORDER_URL = b.order_url; }).catch(function () {}); } catch (e) { /* offline or no client yet: fallback stays */ }
  var SAMPLE_VARS = { first_name: "Alex", buyer_name: "Alex Morgan", event_title: "Audrain Newport Concours", event_date: "Saturday, October 2, 2027", venue: "Fort Adams State Park",
    order_number: "C-1042", ticket_count: "2", ticket_summary: "2 x Two-Day Pass", pass_serial: "AC27-1A2B3C4D5E", comp_reason: "Sponsor courtesy",
    attended_count: "1,820", sold_count: "2,050", noshow_count: "230", capacity: "2,500", remaining: "450", threshold: "500", presale_date: "Monday, August 2, 2027", ticket_link: "https://example.org/tickets", feedback_link: "https://example.org/feedback" };
  /* Brand fields (support_email, brand_name, seller) are filled by the database from tix.brands (17-brand-config.sql) - see Brand settings. */
  var MERGE_FIELDS = Object.keys(SAMPLE_VARS).concat(["support_email", "brand_name", "seller"]);
  function enc(s) { return encodeURIComponent(s); }
  function slugify(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60); }
  function trackUrl(l) {
    return (l.dest_url || ORDER_URL) + "?utm_source=" + enc(l.utm_source) + "&utm_medium=" + enc(l.utm_medium) + "&utm_campaign=" + enc(l.utm_campaign) +
      (l.utm_content ? "&utm_content=" + enc(l.utm_content) : "") + "&utm_id=" + enc(l.slug);
  }
  function affUrl(s) { var c = String(s.code).toLowerCase(); return ORDER_URL + "?utm_source=affiliate&utm_medium=referral&utm_campaign=" + enc(c) + "&utm_id=aff-" + enc(c); }
  function rangeBar(prefix, from, to, extra) {
    return '<div class="btns" style="align-items:flex-end"><div class="field"><label for="' + prefix + 'From">From</label><input type="date" id="' + prefix + 'From" value="' + esc(from) + '"></div>' +
      '<div class="field"><label for="' + prefix + 'To">To</label><input type="date" id="' + prefix + 'To" value="' + esc(to) + '"></div><button type="button" class="btn ghost" id="' + prefix + 'Go">Update</button>' + (extra || "") + "</div>";
  }
  function pctText(bp) { return (Number(bp || 0) / 100).toFixed(2).replace(/\.?0+$/, "") + "%"; }
  function previewFrame(html) { return '<iframe class="mailpreview" sandbox="" title="Email preview" style="width:100%;min-height:260px;border:1px solid var(--line);border-radius:8px;background:#fff" srcdoc="' + esc('<body style="font:15px/1.5 Arial,sans-serif;color:#1a1a1a;padding:12px">' + html + "</body>") + '"></iframe>'; }

  // ---------------------------------------------------------------------------- Tracking links
  var LINK_PRESETS = [["", "Custom"], ["meta", "Meta (Facebook / Instagram ads)"], ["google", "Google ads"], ["tiktok", "TikTok ads"], ["email", "Email newsletter"], ["partner", "Partner or sponsor"], ["social", "Organic social post"]];
  var PRESET_VALUES = { meta: ["meta", "paid_social", "paid"], google: ["google", "cpc", "paid"], tiktok: ["tiktok", "paid_social", "paid"], email: ["newsletter", "email", "email"], partner: ["partner", "referral", "partner"], social: ["instagram", "social", "social"] };
  VIEWS.tracking = function () {
    var from = store.get("adm.tlFrom", ""), to = store.get("adm.tlTo", "");
    main.innerHTML = '<div class="view"><div class="head"><div><h1>Tracking links</h1><div class="muted">Named campaign links that attribute orders</div></div><button type="button" class="btn" id="tlNew">New tracking link</button></div>' +
      '<div class="notice" role="status">Each link is the order page address plus campaign tags and a link id. Paste it into an ad, an email or a partner page. Orders are matched on the link id, or on source + medium + campaign. ' +
      '<b>Visitors and views only count people who accepted tracking</b> on the order page, so they understate real traffic; orders and revenue come from our own order records. Revenue is paid orders net of refunds.</div>' +
      '<section class="panel">' + rangeBar("tl", from, to, '<button type="button" class="btn ghost" id="tlCsv">Download CSV</button>') + '<div id="tlBody"><p class="muted" role="status">Loading...</p></div></section></div>';
    var rows = [];
    function load() {
      from = $("#tlFrom").value; to = $("#tlTo").value; store.set("adm.tlFrom", from); store.set("adm.tlTo", to);
      return rpc("tix", "admin_tracking_links", { p_app: APP, p_from: dayStart(from), p_to: dayAfter(to) }).then(function (r) {
        rows = r || [];
        var tot = rows.reduce(function (a, x) { a.o += x.orders; a.r += Number(x.revenue_cents); return a; }, { o: 0, r: 0 });
        $("#tlBody").innerHTML = '<p class="hint">' + n0(rows.length) + " links, " + n0(tot.o) + " attributed orders, " + money(tot.r) + " revenue.</p>" + table([
          ["Link", function (x) { return "<b>" + esc(x.name) + '</b><br><span class="mono hint">' + esc(x.slug) + "</span>"; }],
          ["Type", function (x) { return esc(x.kind); }],
          ["Source / medium / campaign", function (x) { return esc(x.utm_source + " / " + x.utm_medium + " / " + x.utm_campaign); }],
          ["Views", function (x) { return n0(x.views); }, 1], ["Visitors", function (x) { return n0(x.visitors); }, 1], ["Orders", function (x) { return n0(x.orders); }, 1],
          ["Tickets", function (x) { return n0(x.tickets); }, 1], ["Revenue", function (x) { return money(x.revenue_cents); }, 1],
          ["Status", function (x) { return x.active ? pill("Active", "ok") : pill("Off"); }],
          ["", function (x) { return '<div class="btns"><button type="button" class="btn ghost sm" data-tl-copy="' + esc(x.id) + '">Copy link</button><button type="button" class="btn ghost sm" data-tl-edit="' + esc(x.id) + '">Edit</button></div>'; }]
        ], rows, "No tracking links yet. Create one for each ad, email or partner.");
        $$("[data-tl-copy]").forEach(function (b) { on(b, "click", function () { var l = rows.find(function (x) { return x.id === b.dataset.tlCopy; }); return copyText(trackUrl(l), "Link"); }); });
        $$("[data-tl-edit]").forEach(function (b) { on(b, "click", function () { return editLink(rows.find(function (x) { return x.id === b.dataset.tlEdit; })); }); });
      }).catch(function (e) { $("#tlBody").innerHTML = errBlock(e); });
    }
    function editLink(l) {
      var d = l || { kind: "paid", active: true, dest_url: ORDER_URL };
      return openDialog({ title: l ? "Edit tracking link" : "New tracking link", wide: true,
        body: '<div class="form">' + (l ? "" : fld("f_pre", "Start from", "select", "", { options: LINK_PRESETS, wide: true })) +
          fld("f_name", "Name", "text", d.name, { required: true, wide: true, hint: "What you will call it in reports" }) +
          fld("f_slug", "Link id", "text", d.slug, { required: true, disabled: !!l, hint: "a-z, 0-9 and dashes. Cannot change later." }) +
          fld("f_kind", "Type", "select", d.kind, { options: [["paid", "Paid ad"], ["social", "Social"], ["email", "Email"], ["partner", "Partner"], ["organic", "Organic"], ["other", "Other"]] }) +
          fld("f_src", "Source", "text", d.utm_source, { required: true, hint: "e.g. meta, google, newsletter" }) + fld("f_med", "Medium", "text", d.utm_medium, { required: true, hint: "e.g. paid_social, cpc, email" }) +
          fld("f_cam", "Campaign", "text", d.utm_campaign, { required: true, wide: true }) + fld("f_con", "Content (optional)", "text", d.utm_content, { wide: true, hint: "Creative or placement" }) +
          fld("f_dest", "Destination", "text", d.dest_url, { wide: true, hint: "The order page by default" }) + fld("f_note", "Note", "text", d.note, { wide: true }) + fld("f_act", "Active", "check", d.active) +
          '</div><p class="hint">Link preview:</p><div class="mono" id="f_prev" style="word-break:break-all;font-size:12px"></div>',
        buttons: [{ label: "Save link", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
        onOpen: function (b) {
          function cur() { return { slug: v(b, "f_slug"), utm_source: v(b, "f_src"), utm_medium: v(b, "f_med"), utm_campaign: v(b, "f_cam"), utm_content: v(b, "f_con"), dest_url: v(b, "f_dest") }; }
          function paint() { $("#f_prev", b).textContent = trackUrl(cur()); }
          $$("input,select", b).forEach(function (i) { i.addEventListener("input", paint); });
          if (!l) {
            $("#f_name", b).addEventListener("input", function () { var s = $("#f_slug", b); if (!s.dataset.touched) s.value = slugify($("#f_name", b).value); paint(); });
            $("#f_slug", b).addEventListener("input", function () { this.dataset.touched = "1"; });
            $("#f_pre", b).addEventListener("change", function () { var p = PRESET_VALUES[this.value]; if (!p) return; $("#f_src", b).value = p[0]; $("#f_med", b).value = p[1]; $("#f_kind", b).value = p[2]; paint(); });
          }
          paint();
        },
        validate: function (b) {
          if (v(b, "f_name").length < 2) return "Enter a name.";
          if (!l && !/^[a-z0-9][a-z0-9-]{1,60}$/.test(v(b, "f_slug"))) return "The link id needs 2 or more characters: a-z, 0-9 and dashes.";
          if (!v(b, "f_src") || !v(b, "f_med") || !v(b, "f_cam")) return "Source, medium and campaign are all required.";
          if (!/^https:\/\/[A-Za-z0-9.-]+(\/[^\s?#]*)?$/.test(v(b, "f_dest"))) return "The destination must be an https address without a ? query.";
        },
        collect: function (b) { return { id: l ? l.id : undefined, slug: v(b, "f_slug"), name: v(b, "f_name"), kind: v(b, "f_kind"), utm_source: v(b, "f_src"), utm_medium: v(b, "f_med"), utm_campaign: v(b, "f_cam"),
          utm_content: v(b, "f_con"), dest_url: v(b, "f_dest"), note: v(b, "f_note"), active: v(b, "f_act") }; } }).then(function (x) {
        if (!x) return;
        return rpc("tix", "admin_upsert_tracking_link", { p_app: APP, p_link: x }).then(function () { toast("Link saved"); return load(); });
      });
    }
    on("tlNew", "click", function () { return editLink(null); });
    on("tlGo", "click", load);
    on("tlCsv", "click", function () {
      download("concours-tracking-links-" + todayStr() + ".csv", toCSV([["name", "name"], ["link_id", "slug"], ["type", "kind"], ["source", "utm_source"], ["medium", "utm_medium"], ["campaign", "utm_campaign"], ["content", "utm_content"],
        ["url", function (x) { return trackUrl(x); }], ["views", "views"], ["visitors", "visitors"], ["orders", "orders"], ["tickets", "tickets"], ["gross", "gross_cents", "$"], ["revenue_net_of_refunds", "revenue_cents", "$"], ["active", function (x) { return x.active ? "yes" : "no"; }]], rows));
    });
    return load();
  };

  // ===================================================================================== Tracking and pixels + diagnostics (backend/23-tracking-pixels.sql) 2026-11-24
  /* Per-brand pixel ids, the master switch for browser pixels (OFF by default), custom script slots, external thank-you page, and the Meta
     catalog feed download. IDS ONLY: tokens and secrets are Supabase function secrets that this page never reads or shows; their status
     comes from the conversions relay in DRY-RUN mode (it reports which secret NAMES are missing). Nothing here calls Meta, Google or TikTok.
     Admin-only is enforced in the database. */
  var NOT_ON23 = "Not switched on yet - needs backend/23-tracking-pixels.sql applied.";
  function rpc23(fn, args) { return rpc("tix", fn, args).catch(function (e) { if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON23); n.notOn = true; throw n; } throw e; }); }
  var TP_SECRET_NAMES = { meta: ["META_DATASET_ID", "META_CAPI_TOKEN"], google: ["GOOGLE_ADS_CUSTOMER_ID", "GOOGLE_CONVERSION_ACTION_PURCHASE", "GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_OAUTH_REFRESH_TOKEN"], tiktok: ["TIKTOK_PIXEL_ID", "TIKTOK_ACCESS_TOKEN"] };
  var TP_HOSTS = ["connect.facebook.net", "www.googletagmanager.com", "www.google-analytics.com", "analytics.tiktok.com", "snap.licdn.com", "s.pinimg.com", "static.ads-twitter.com", "bat.bing.com", "sc-static.net", "www.clarity.ms", "www.redditstatic.com", "cdn.segment.com"];
  var TP_IDS = [["meta_pixel_id", "Meta pixel id", /^[0-9]{8,20}$/, "Digits only, e.g. 123456789012345"], ["meta_dataset_id", "Meta dataset id (Conversions API)", /^[0-9]{8,20}$/, "Digits only. The access token is a function secret, never entered here"],
    ["meta_catalog_id", "Meta catalog id", /^[0-9]{6,20}$/, "Digits only"], ["google_ads_id", "Google Ads id", /^AW-[0-9]{6,15}$/, "AW- then digits"],
    ["google_ads_purchase_label", "Google Ads purchase conversion label", /^[A-Za-z0-9_-]{6,40}$/, "The part after the slash in AW-123/label"], ["ga4_id", "GA4 measurement id", /^G-[A-Z0-9]{6,12}$/, "G- then letters and digits"],
    ["tiktok_pixel_id", "TikTok pixel id", /^[A-Z0-9]{10,32}$/, "Capital letters and digits"]];
  function tpSlotsToText(slots) { return (slots || []).map(function (s) { return s.label + " | " + s.src; }).join("\n"); }
  function tpTextToSlots(t) {
    var out = [], lines = String(t || "").split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean);
    if (lines.length > 5) throw new Error("At most 5 custom pixel slots.");
    lines.forEach(function (ln, i) {
      var p = ln.split("|"); if (p.length !== 2) throw new Error("Custom slot " + (i + 1) + ": write it as  Label | https://address");
      var label = p[0].trim(), src = p[1].trim(), m = /^https:\/\/([a-z0-9.-]+)\/[^\s"'<>\\]{0,250}$/.exec(src);
      if (label.length < 2 || label.length > 60) throw new Error("Custom slot " + (i + 1) + ": the label needs 2 to 60 characters.");
      if (!m) throw new Error("Custom slot " + (i + 1) + ": the address must be an https script address (inline code is not supported).");
      if (TP_HOSTS.indexOf(m[1]) < 0) throw new Error("Custom slot " + (i + 1) + ": host " + m[1] + " is not on the allowed list (" + TP_HOSTS.join(", ") + ").");
      if (/(token|secret|password|passwd|api[_-]?key|access[_-]?key)=/i.test(src)) throw new Error("Custom slot " + (i + 1) + ": the address looks like it carries a secret.");
      out.push({ label: label, src: src });
    });
    return out;
  }
  /* Relay DRY RUN only: dry_run is hard-coded true, so nothing is ever sent or stamped. Returns a safe summary (event names and ids, never user data). */
  function tpRelayDry(limit) {
    var C = window.SB && window.SB.client, cfg = window.SB_CONFIG || {};
    if (!C) return Promise.reject(new Error("Not connected to the server."));
    return C.auth.getSession().then(function (r) {
      var s = r.data && r.data.session; if (!s) throw new Error("Sign in again.");
      return fetch(cfg.url + "/functions/v1/conversions-relay", { method: "POST", headers: { "Content-Type": "application/json", apikey: cfg.anon, Authorization: "Bearer " + s.access_token },
        body: JSON.stringify({ app: APP, dry_run: true, limit: limit || 1 }) });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) { var e = new Error("The relay answered HTTP " + res.status + (j && j.error ? " (" + String(j.error).slice(0, 80) + ")" : "")); e.status = res.status; throw e; }
        var out = { rows: j.rows, platforms: {} };
        Object.keys(j.platforms || {}).forEach(function (k) {
          var p = j.platforms[k], items = [];
          (p.payloads || []).forEach(function (pl) { var b = pl.body || {}, list = b.data || b.events || [];
            list.forEach(function (ev) { items.push({ name: ev.event_name || ev.event || (ev.transactionId ? "conversion" : "event"), id: ev.event_id || ev.transactionId || "" }); }); });
          out.platforms[k] = { mode: p.mode, missing: p.missing || [], considered: p.considered, queued: p.queued, skipped: p.skipped || {}, sent: p.sent, errors: (p.errors || []).length, items: items.slice(0, 50) };
        });
        return out;
      });
    });
  }
  function tpSecretRows(relay) {
    return Object.keys(TP_SECRET_NAMES).map(function (k) {
      var miss = relay && relay.platforms[k] ? relay.platforms[k].missing : null;
      return TP_SECRET_NAMES[k].map(function (n) {
        return "<tr><td>" + esc(k) + '</td><td class="mono">' + esc(n) + "</td><td>" + (miss === null ? pill("Unknown (relay not reachable)", "warn") : miss.indexOf(n) >= 0 ? pill("Not configured", "bad") : pill("Configured", "ok")) + "</td></tr>";
      }).join("");
    }).join("");
  }
  VIEWS.pixels = function () {
    return Promise.all([rpc23("admin_tracking_settings", { p_app: APP }), tpRelayDry(1).catch(function (e) { return { error: e.message }; })]).then(function (r) {
      var st = r[0], s = st.settings || {}, relay = r[1] && !r[1].error ? r[1] : null, canEdit = st.can_edit !== false;
      var dis = canEdit ? "" : " disabled";
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Tracking and pixels</h1><div class="muted">Browser pixels, server conversions and the Meta catalog for ' + esc(APP) + '</div></div></div>' +
        '<div class="notice" role="status"><b>Ids only.</b> Access tokens, secrets and refresh tokens are never stored in this table and never shown here. They live in Supabase function secrets (names listed below). ' +
        'Browser pixels load <b>only after consent</b>: nothing loads for visitors who opted out or send Global Privacy Control, and nothing loads at all while the master switch is off.</div>' +
        '<section class="panel"><h2>Browser pixels</h2><form id="tpForm" class="form" novalidate>' +
        fld("tp_client_enabled", "Master switch: load the pixels below on the order page (and in the apps, if enabled)", "check", s.client_enabled, { wide: true, attrs: dis, hint: "OFF by default. Leave off until the ids are right and the diagnostics checklist is green." }) +
        fld("tp_app_pixels", "Also allow web pixels inside the native apps", "check", s.app_pixels, { wide: true, attrs: dis, hint: "OFF by default. App events are normally sent by the server relay under the ATT rule." }) +
        TP_IDS.map(function (f) { return fld("tp_" + f[0], f[1], "text", s[f[0]] || "", { hint: f[3], attrs: dis, wide: false }); }).join("") +
        fld("tp_bandsintown_mode", "Bandsintown conversion tracking", "select", s.bandsintown_mode, { options: [["default", "Default"], ["on", "On"], ["off", "Off"]], attrs: dis, hint: "Recorded for parity; no Bandsintown script is shipped" }) +
        fld("tp_custom_slots", "Custom pixel slots (one per line: Label | https://script address)", "textarea", tpSlotsToText(s.custom_slots), { wide: true, attrs: dis + ' rows="3"', hint: "Up to 5. https script addresses on an allowed host only: " + TP_HOSTS.slice(0, 5).join(", ") + ", and more. No inline code." }) +
        '</form></section>' +
        '<section class="panel"><h2>External thank-you / conversion page</h2><div class="form">' +
        fld("tp_thankyou_mode", "After purchase", "select", s.thankyou_mode, { options: [["internal", "Stay on our confirmation page"], ["external", "Offer a link to an external thank-you page"]], attrs: dis }) +
        fld("tp_thankyou_url", "External page address", "text", s.thankyou_url || "", { wide: true, attrs: dis, hint: "https, no ? query. We add order_id, event_id, value and currency only when the buyer allows tracking. Never a name or email." }) +
        fld("tp_thankyou_auto", "Redirect automatically after 8 seconds", "check", s.thankyou_auto, { wide: true, attrs: dis, hint: "Off = a Continue link only. The tickets always show first." }) +
        '</div></section>' +
        (canEdit ? '<div class="btns"><button type="button" class="btn" id="tpSave">Save tracking settings</button></div>' : '<p class="hint">View only.</p>') +
        '<section class="panel"><h2>Server secrets (names only)</h2><p class="hint">Set in Supabase, Edge Functions, Secrets. Status is read from the conversions relay in dry-run mode; values are never read.' +
        (relay ? "" : ' <b>The relay could not be reached' + (r[1] && r[1].error ? ": " + esc(r[1].error) : "") + ".</b>") + '</p>' +
        '<div class="tablewrap"><table><thead><tr><th scope="col">Platform</th><th scope="col">Secret name</th><th scope="col">Status</th></tr></thead><tbody>' + tpSecretRows(relay) + '</tbody></table></div>' +
        '<p class="hint">Optional: ' + esc(((st.secrets || {}).meta || []).concat((st.secrets || {}).google || [], (st.secrets || {}).tiktok || [], (st.secrets || {}).relay || []).filter(function (x) { return /optional|RELAY/.test(x); }).join("; ")) + '</p></section>' +
        '<section class="panel"><h2>Meta catalog feed</h2><p class="hint">One row per on-sale ticket type, price all-in as the order page shows it. Admin-only download. <b>No public feed exists</b>: upload the file by hand in Meta Commerce Manager, or ask for a scheduled private feed later.</p>' +
        '<div class="btns" style="align-items:center"><label class="check"><input type="checkbox" id="tpUnpub"> Include unpublished events (preview)</label><button type="button" class="btn ghost" id="tpCsv">Download CSV</button><button type="button" class="btn ghost" id="tpJson">Download JSON</button></div><p class="hint" id="tpFeedNote"></p></section>' +
        '<p class="hint"><a href="#" id="tpDiagLink">Open tracking diagnostics</a></p></div>';
      $("#tpDiagLink").addEventListener("click", function (e) { e.preventDefault(); go("trackdiag"); });
      function collect() {
        var o = { client_enabled: !!$("#tp_client_enabled").checked, app_pixels: !!$("#tp_app_pixels").checked, bandsintown_mode: $("#tp_bandsintown_mode").value,
          thankyou_mode: $("#tp_thankyou_mode").value, thankyou_url: $("#tp_thankyou_url").value.trim(), thankyou_auto: !!$("#tp_thankyou_auto").checked };
        TP_IDS.forEach(function (f) {
          var val = $("#tp_" + f[0]).value.trim();
          if (val && !f[2].test(val)) throw new Error("That is not a valid " + f[1] + ". " + f[3] + ".");
          o[f[0]] = val;
        });
        o.custom_slots = tpTextToSlots($("#tp_custom_slots").value);
        if (o.thankyou_url && !/^https:\/\/[a-z0-9.-]+(:[0-9]{2,5})?(\/[A-Za-z0-9._~%\/-]*)?$/i.test(o.thankyou_url)) throw new Error("The thank-you page must be an https address without a ? query or #.");
        if (o.thankyou_mode === "external" && !o.thankyou_url) throw new Error("External mode needs a thank-you page address.");
        return o;
      }
      on("tpSave", "click", function () {
        var o = collect();
        return rpc23("admin_save_tracking_settings", { p_app: APP, p_settings: o }).then(function () { toast("Tracking settings saved"); return VIEWS.pixels(); });
      });
      function feed(kind) {
        return rpc23("admin_meta_catalog_feed", { p_app: APP, p_include_unpublished: !!$("#tpUnpub").checked }).then(function (rows) {
          rows = rows || [];
          $("#tpFeedNote").textContent = n0(rows.length) + " ticket types in the feed.";
          if (kind === "json") { var url = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" })), a = document.createElement("a"); a.href = url; a.download = "concours-meta-catalog-" + todayStr() + ".json"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 2000); return; }
          download("concours-meta-catalog-" + todayStr() + ".csv", toCSV(["id", "title", "description", "availability", "condition", "price", "link", "image_link", "brand", "product_type", "item_group_id"].map(function (k) { return [k, k]; }), rows));
        });
      }
      on("tpCsv", "click", function () { return feed("csv"); });
      on("tpJson", "click", function () { return feed("json"); });
    });
  };

  function tpReady(ok, text) { return '<li>' + (ok ? pill("Ready", "ok") : pill("Needs work", "bad")) + " " + esc(text) + "</li>"; }
  VIEWS.trackdiag = function () {
    var lim = store.get("adm.tdLimit", 50);
    main.innerHTML = '<div class="view"><div class="head"><div><h1>Tracking diagnostics</h1><div class="muted">Events seen, de-duplication, consent and the relay dry run. Nothing here sends anything.</div></div>' +
      '<div class="btns"><div class="field"><label for="tdLim">Events</label><select id="tdLim">' + [25, 50, 100, 200].map(function (n) { return '<option value="' + n + '"' + (n === lim ? " selected" : "") + ">" + n + "</option>"; }).join("") + '</select></div><button type="button" class="btn ghost" id="tdGo" style="align-self:flex-end">Refresh</button></div></div>' +
      '<div id="tdBody"><p class="muted" role="status">Loading...</p></div></div>';
    function load() {
      lim = Number($("#tdLim").value) || 50; store.set("adm.tdLimit", lim);
      return Promise.all([rpc23("admin_tracking_diagnostics", { p_app: APP, p_limit: lim }), rpc23("admin_tracking_settings", { p_app: APP }), tpRelayDry(1).catch(function (e) { return { error: e.message }; })]).then(function (r) {
        var d = r[0], s = (r[1] || {}).settings || {}, relay = r[2] && !r[2].error ? r[2] : null, ids = d.ids_configured || {}, dd = d.dedupe || {};
        var ls = ""; try { ls = localStorage.getItem("aud_consent") || ""; } catch (e) {}
        var gpc = false; try { gpc = navigator.globalPrivacyControl === true; } catch (e) {}
        var miss = function (k) { return relay && relay.platforms[k] ? relay.platforms[k].missing : null; };
        var secOk = function (k) { var m = miss(k); return m !== null && m.length === 0; };
        var anyId = ids.meta || ids.google_ads || ids.ga4 || ids.tiktok;
        var html = '<div class="grid tiles">' + tile("Browser pixels", s.client_enabled ? "ON" : "OFF", "Master switch") + tile("Events, last 30 days", n0((d.consent || {}).events_total_30d)) +
          tile("Duplicate event ids", n0(dd.duplicate_event_ids), "Should be 0") + tile("Unsent to Meta (7d)", n0((d.unsent || {}).meta), "Waiting for the relay") + "</div>" +
          '<section class="panel"><h2>Readiness checklist</h2><ul class="plain" style="list-style:none;padding:0;display:grid;gap:6px">' +
          '<li><b>Meta</b><ul style="list-style:none;padding-left:12px">' + tpReady(ids.meta, "Pixel id saved (browser)") + tpReady(ids.meta_dataset, "Dataset id saved (Conversions API)") + tpReady(secOk("meta"), "Function secrets set: META_DATASET_ID, META_CAPI_TOKEN" + (miss("meta") && miss("meta").length ? " (missing " + miss("meta").join(", ") + ")" : "")) + "</ul></li>" +
          '<li><b>Google</b><ul style="list-style:none;padding-left:12px">' + tpReady(ids.ga4, "GA4 measurement id saved") + tpReady(ids.google_ads && ids.google_label, "Google Ads id and purchase label saved") + tpReady(secOk("google"), "Function secrets set (customer id, conversion action, OAuth client and refresh token)" + (miss("google") && miss("google").length ? " (missing " + miss("google").length + ")" : "")) + "</ul></li>" +
          '<li><b>TikTok</b><ul style="list-style:none;padding-left:12px">' + tpReady(ids.tiktok, "Pixel id saved") + tpReady(secOk("tiktok"), "Function secrets set: TIKTOK_PIXEL_ID, TIKTOK_ACCESS_TOKEN" + (miss("tiktok") && miss("tiktok").length ? " (missing " + miss("tiktok").join(", ") + ")" : "")) + "</ul></li>" +
          '<li><b>Site</b><ul style="list-style:none;padding-left:12px">' + tpReady(!!anyId, "At least one browser pixel id saved") + tpReady(!!s.client_enabled, "Master switch on") + tpReady(!!relay, "Relay reachable (dry run)") + tpReady(s.thankyou_mode !== "external" || !!s.thankyou_url, "Thank-you page address saved when external mode is chosen") + "</ul></li></ul>" +
          '<p class="hint">"Live" for a platform means: its secrets all exist <b>and</b> the RELAY_DRY_RUN secret is not true. This page cannot read secret values, so it cannot see RELAY_DRY_RUN: check it in Supabase. See docs/TRACKING-SETUP.md.</p></section>' +
          '<section class="panel"><h2>Consent on this browser</h2><p>Stored choice: <b>' + esc(ls || "none (default allows unless opted out)") + "</b>. Global Privacy Control: <b>" + (gpc ? "on (pixels blocked)" : "off") + "</b>. Pixels may load here: <b>" + (ls !== "denied" && !gpc ? "yes, if the master switch is on" : "no") + '</b>.</p>' +
          '<p class="hint">Across the last 30 days, ' + n0((d.consent || {}).events_with_opt_out_30d) + " recorded events carry an opt-out marker. " + esc((d.consent || {}).note || "") + "</p></section>" +
          '<section class="panel"><h2>Event id check</h2><p class="hint">' + esc(dd.rule || "") + "</p><ul>" +
          '<li>Duplicate ids: <b>' + n0(dd.duplicate_event_ids) + "</b> " + (dd.duplicate_event_ids ? pill("Problem", "bad") : pill("OK", "ok")) + "</li>" +
          '<li>Browser events missing the web: prefix: <b>' + n0(dd.browser_ids_without_web_prefix) + "</b> " + (dd.browser_ids_without_web_prefix ? pill("Problem", "bad") : pill("OK", "ok")) + "</li>" +
          '<li>Purchases whose id is not purchase:&lt;order id&gt;: <b>' + n0(dd.purchase_ids_not_matching_order) + "</b> of " + n0(dd.purchases_total) + " " + (dd.purchase_ids_not_matching_order ? pill("Problem", "bad") : pill("OK", "ok")) + "</li></ul></section>" +
          '<section class="panel"><h2>Relay dry run</h2>' + (relay ? '<p class="hint">Dry run only: nothing was sent and nothing was marked as sent.</p>' + table([["Platform", function (x) { return esc(x[0]); }], ["Mode", function (x) { return esc(x[1].mode); }], ["Missing secrets", function (x) { return x[1].missing.length ? '<span class="mono">' + esc(x[1].missing.join(", ")) + "</span>" : "none"; }],
            ["Would send", function (x) { return n0(x[1].queued); }, 1], ["Skipped", function (x) { return esc(Object.keys(x[1].skipped).map(function (k) { return k + ": " + x[1].skipped[k]; }).join(", ") || "-"); }]], Object.keys(relay.platforms).map(function (k) { return [k, relay.platforms[k]]; }), "No result") +
            '<div class="btns"><button type="button" class="btn ghost" id="tdDry">Run dry run on the latest 200 events</button></div><div id="tdDryOut"></div>'
            : errBlock({ message: "The relay could not be reached" + (r[2] && r[2].error ? ": " + r[2].error : "") + ". It may not be deployed or your session may have expired." })) + "</section>" +
          '<section class="panel"><h2>Latest events</h2>' + table([
            ["When", function (x) { return fmtDT(x.at); }], ["Event", function (x) { return esc(x.name); }], ["Source", function (x) { return esc(x.source); }],
            ["Event id", function (x) { return '<span class="mono" style="font-size:12px;word-break:break-all">' + esc(x.event_id) + "</span>"; }],
            ["Value", function (x) { return x.value_cents == null ? "-" : money(x.value_cents); }, 1],
            ["Consent", function (x) { var c = x.consent || {}; return c.opt_out === true || c.ad_user_data === "denied" ? pill("Opted out", "bad") : (Object.keys(c).length ? pill("Yes", "ok") : pill("Server")); }],
            ["Relay sent", function (x) { var s2 = x.sent || {}, k = Object.keys(s2); return k.length ? esc(k.map(function (p) { return p + ": " + (String(s2[p]).indexOf("skipped") === 0 ? s2[p] : "sent"); }).join(", ")) : "not yet"; }]
          ], d.recent || [], "No events recorded yet.") + "</section>" +
          '<section class="panel"><h2>Events by name, last 7 days</h2>' + table([["Event", function (x) { return esc(x.name); }], ["Source", function (x) { return esc(x.source); }], ["Count", function (x) { return n0(x.n); }, 1], ["Last", function (x) { return fmtDT(x.last_at); }]], d.by_name_7d || [], "No events in the last 7 days.") + "</section>";
        $("#tdBody").innerHTML = html;
        on("tdDry", "click", function () {
          return tpRelayDry(200).then(function (rr) {
            $("#tdDryOut").innerHTML = Object.keys(rr.platforms).map(function (k) {
              var p = rr.platforms[k];
              return "<h3>" + esc(k) + "</h3><p class=\"hint\">" + n0(p.considered) + " considered, " + n0(p.queued) + " would be sent. Errors: " + n0(p.errors) + ".</p>" + table([["Event", function (x) { return esc(x.name); }], ["Event id", function (x) { return '<span class="mono" style="font-size:12px">' + esc(x.id) + "</span>"; }]], p.items, "Nothing queued.");
            }).join("");
          });
        });
      }).catch(function (e) { $("#tdBody").innerHTML = errBlock(e); });
    }
    on("tdGo", "click", load);
    return load();
  };

  // ---------------------------------------------------------------------------- Sellers and affiliates
  VIEWS.sellers = function () {
    var from = store.get("adm.slFrom", ""), to = store.get("adm.slTo", "");
    main.innerHTML = '<div class="view"><div class="head"><div><h1>Sellers and affiliates</h1><div class="muted">Sales, commission and what is owed. Reporting only.</div></div><button type="button" class="btn" id="slNew">New seller or affiliate</button></div>' +
      '<div class="notice" role="status"><b>This page moves no money.</b> Commission is worked out from our orders: ticket revenue after discounts, before tax and fees, less refunds. "Record payout" only notes a payment you made outside this system. ' +
      'An order is credited to a seller when it was rung up at the box office with that seller, when it arrived through the seller\'s link, or when it used the seller\'s promo code.</div>' +
      '<section class="panel">' + rangeBar("sl", from, to, '<button type="button" class="btn ghost" id="slCsv">Download CSV</button>') + '<div id="slBody"><p class="muted" role="status">Loading...</p></div></section></div>';
    var rows = [];
    function load() {
      from = $("#slFrom").value; to = $("#slTo").value; store.set("adm.slFrom", from); store.set("adm.slTo", to);
      return rpc("tix", "admin_sellers_report", { p_app: APP, p_from: dayStart(from), p_to: dayAfter(to) }).then(function (r) {
        rows = r || [];
        var t = rows.reduce(function (a, x) { a.s += Number(x.sales_cents); a.c += Number(x.commission_cents); a.o += Number(x.owed_cents); return a; }, { s: 0, c: 0, o: 0 });
        $("#slBody").innerHTML = '<div class="grid tiles">' + tile("Sales credited", money(t.s)) + tile("Commission earned", money(t.c)) + tile("Owed (unpaid)", money(t.o), "After recorded payouts. Payouts are not date-filtered.") + "</div>" + table([
          ["Name", function (x) { return "<b>" + esc(x.name) + '</b><br><span class="hint">' + esc(x.kind) + (x.email ? " - " + esc(x.email) : "") + "</span>"; }],
          ["Code", function (x) { return '<span class="mono">' + esc(x.code) + "</span>" + (x.promo_code ? '<br><span class="hint">promo ' + esc(x.promo_code) + "</span>" : ""); }],
          ["Rate", function (x) { return pctText(x.commission_bp); }, 1], ["Orders", function (x) { return n0(x.orders); }, 1], ["Tickets", function (x) { return n0(x.tickets); }, 1],
          ["Sales", function (x) { return money(x.sales_cents); }, 1], ["Commission", function (x) { return money(x.commission_cents); }, 1], ["Paid", function (x) { return money(x.paid_cents); }, 1],
          ["Owed", function (x) { return "<b>" + money(x.owed_cents) + "</b>"; }, 1], ["Status", function (x) { return x.active ? pill("Active", "ok") : pill("Off"); }],
          ["", function (x) { return '<div class="btns"><button type="button" class="btn ghost sm" data-sl-det="' + esc(x.id) + '">Detail</button><button type="button" class="btn ghost sm" data-sl-copy="' + esc(x.id) + '">Copy link</button><button type="button" class="btn ghost sm" data-sl-edit="' + esc(x.id) + '">Edit</button></div>'; }]
        ], rows, "No sellers yet.");
        function byId(id) { return rows.find(function (x) { return x.id === id; }); }
        $$("[data-sl-det]").forEach(function (b) { on(b, "click", function () { return sellerDetail(byId(b.dataset.slDet)); }); });
        $$("[data-sl-copy]").forEach(function (b) { on(b, "click", function () { return copyText(affUrl(byId(b.dataset.slCopy)), "Seller link"); }); });
        $$("[data-sl-edit]").forEach(function (b) { on(b, "click", function () { return editSeller(byId(b.dataset.slEdit)); }); });
      }).catch(function (e) { $("#slBody").innerHTML = errBlock(e); });
    }
    function editSeller(s) {
      var d = s || { kind: "affiliate", active: true, commission_bp: 1000 };
      return openDialog({ title: s ? "Edit " + s.name : "New seller or affiliate", wide: true,
        body: '<div class="form">' + fld("f_name", "Name", "text", d.name, { required: true, wide: true }) + fld("f_email", "Email (optional)", "email", d.email) +
          fld("f_kind", "Type", "select", d.kind, { options: [["affiliate", "Affiliate (sells through a link)"], ["seller", "Seller (sells at the box office)"]] }) +
          fld("f_code", "Code", "text", d.code, { required: true, disabled: !!s, hint: "3-24 letters or digits. Forms the seller's link. Cannot change later." }) +
          fld("f_rate", "Commission %", "text", d.commission_bp != null ? (d.commission_bp / 100) : "", { attrs: ' inputmode="decimal"', hint: "e.g. 10 for 10%" }) +
          fld("f_promo", "Promo code (optional)", "text", d.promo_code, { hint: "Orders using this promo are credited to the seller" }) + fld("f_note", "Note", "text", d.note, { wide: true }) + fld("f_act", "Active", "check", d.active) + "</div>",
        buttons: [{ label: "Save", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
        validate: function (b) {
          if (v(b, "f_name").length < 2) return "Enter a name.";
          if (v(b, "f_email") && !EMAIL_RE.test(v(b, "f_email"))) return "That email address does not look right.";
          if (!s && !/^[A-Za-z0-9]{3,24}$/.test(v(b, "f_code"))) return "The code needs 3 to 24 letters or digits.";
          var r = Number(v(b, "f_rate")); if (v(b, "f_rate") === "" || !isFinite(r) || r < 0 || r > 100) return "Commission must be from 0 to 100 percent.";
        },
        collect: function (b) { return { id: s ? s.id : undefined, name: v(b, "f_name"), email: v(b, "f_email"), kind: v(b, "f_kind"), code: v(b, "f_code"), commission_bp: Math.round(Number(v(b, "f_rate")) * 100),
          promo_code: v(b, "f_promo"), note: v(b, "f_note"), active: v(b, "f_act") }; } }).then(function (x) {
        if (!x) return;
        return rpc("tix", "admin_upsert_seller", { p_app: APP, p_seller: x }).then(function () { toast("Saved"); return load(); });
      });
    }
    function sellerDetail(s) {
      return rpc("tix", "admin_seller_detail", { p_app: APP, p_seller_id: s.id }).then(function (d) {
        return openDialog({ title: s.name + " (" + s.code + ")", wide: true,
          body: '<p class="hint">Link to share: <span class="mono" style="word-break:break-all">' + esc(affUrl(s)) + "</span></p><h3>Credited orders</h3>" +
            table([["Date", function (o) { return fmtDT(o.created_at); }], ["Channel", function (o) { return esc(o.channel); }], ["Buyer", function (o) { return esc(o.buyer_name || "-"); }], ["Total", function (o) { return money(o.total_cents); }, 1],
              ["Commission base", function (o) { return money(o.base_cents); }, 1], ["Commission", function (o) { return money(o.commission_cents); }, 1]], d.orders, "No credited orders yet.") +
            "<h3>Recorded payouts</h3>" + table([["Paid on", function (p) { return esc(p.paid_on); }], ["Amount", function (p) { return money(p.amount_cents); }, 1], ["Method", function (p) { return esc(p.method || "-"); }], ["Reference", function (p) { return esc(p.reference || "-"); }], ["Note", function (p) { return esc(p.note || ""); }]], d.payouts, "None recorded.") +
            '<h3>Record a payout</h3><p class="hint">Notes a payment made outside this system. Nothing is paid from here.</p><div class="form">' + fld("p_amt", "Amount paid ($)", "text", "", { attrs: ' inputmode="decimal"' }) + fld("p_meth", "Method", "text", "", { hint: "check, ACH, cash..." }) + fld("p_ref", "Reference", "text", "") + fld("p_on", "Paid on", "date", todayStr()) + "</div>",
          buttons: [{ label: "Record payout", value: "pay" }, { label: "Close", value: "cancel", cls: "ghost" }],
          validate: function (b) { var c = toCents(v(b, "p_amt")); if (isNaN(c) || c <= 0) return "Enter the amount that was paid."; },
          collect: function (b) { return { amount: toCents(v(b, "p_amt")), method: v(b, "p_meth"), ref: v(b, "p_ref"), on: v(b, "p_on") }; } }).then(function (x) {
          if (!x) return;
          return rpc("tix", "admin_record_seller_payout", { p_app: APP, p_seller_id: s.id, p_amount_cents: x.amount, p_method: x.method, p_reference: x.ref, p_paid_on: x.on || null }).then(function () { toast("Payout recorded (bookkeeping only)"); return load(); });
        });
      });
    }
    on("slNew", "click", function () { return editSeller(null); });
    on("slGo", "click", load);
    on("slCsv", "click", function () {
      download("concours-sellers-" + todayStr() + ".csv", toCSV([["name", "name"], ["type", "kind"], ["code", "code"], ["rate_percent", function (x) { return x.commission_bp / 100; }], ["orders", "orders"], ["tickets", "tickets"], ["sales", "sales_cents", "$"],
        ["commission", "commission_cents", "$"], ["paid", "paid_cents", "$"], ["owed", "owed_cents", "$"], ["active", function (x) { return x.active ? "yes" : "no"; }]], rows));
    });
    return load();
  };

  // ---------------------------------------------------------------------------- Box office
  VIEWS.boxoffice = function () {
    var practice = store.get("adm.boPractice", true), day = store.get("adm.boDay", todayStr());
    return Promise.all([loadCatalog(true), rpc("tix", "admin_sellers_report", { p_app: APP }).catch(function () { return []; })]).then(function (r) {
      var sellers = (r[1] || []).filter(function (s) { return s.active; });
      var types = cat.types.filter(function (t) { return t.sales_open; });
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Box office</h1><div class="muted">Sell tickets in person. Cash or card taken at the counter.</div></div></div>' +
        '<div class="notice" role="status">This records a sale made at the counter; <b>no card is charged from this page</b> (take card payments on the card reader and enter the receipt reference). ' +
        'Tickets go onto a physical badge exactly like comps: scan or type an existing badge serial, or leave it blank to create a new badge and print its code. <b>Practice mode</b> checks and prices everything and saves nothing.</div>' +
        '<section class="panel" aria-labelledby="boH"><h2 id="boH">New sale</h2>' +
        (types.length ? "" : '<div class="notice warn">No ticket type is switched on for sale. Switch one on under Events and tickets.</div>') +
        '<div class="tablewrap"><table><thead><tr><th scope="col">Ticket</th><th scope="col" class="num">Price</th><th scope="col" class="num">Left</th><th scope="col" class="num">Quantity</th></tr></thead><tbody>' +
        (types.length ? types.map(function (t) { return "<tr><td>" + esc(typeLabel(t.id)) + '</td><td class="num">' + money(t.price_cents) + (t.fee_cents ? " + " + money(t.fee_cents) + " fee" : "") + '</td><td class="num">' + (t.capacity == null ? "-" : n0(t.capacity)) +
          '</td><td class="num"><input type="number" min="0" max="50" step="1" value="0" class="bo-qty" data-tt="' + esc(t.id) + '" aria-label="Quantity of ' + esc(t.name) + '" style="width:5em"></td></tr>'; }).join("") : emptyRow(4, "Nothing for sale.")) + "</tbody></table></div>" +
        '<div class="form" style="margin-top:12px">' + fld("bo_name", "Buyer name", "text", "") + fld("bo_email", "Buyer email (optional)", "email", "") + fld("bo_phone", "Buyer mobile (optional)", "tel", "", { hint: "Only checked against our block list. It is not kept.", attrs: ' autocomplete="off"' }) +
        fld("bo_method", "Payment taken", "select", "cash", { options: [["cash", "Cash"], ["card_in_person", "Card in person (reader)"]] }) + fld("bo_ref", "Receipt or reference", "text", "", { hint: "Card receipt number, optional" }) +
        fld("bo_badge", "Badge serial", "text", "", { hint: "Blank = create a new badge. Or type an existing badge or account number.", attrs: ' autocapitalize="characters" autocomplete="off"' }) +
        fld("bo_seller", "Sold by (optional)", "select", "", { html: '<option value="">No seller credited</option>' + sellers.map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.name) + " (" + esc(s.code) + ")</option>"; }).join("") }) +
        fld("bo_note", "Note", "text", "", { wide: true }) + fld("bo_prac", "Practice mode (nothing is saved)", "check", practice, { wide: true }) + "</div>" +
        '<div class="btns" style="margin-top:12px"><button type="button" class="btn" id="boReview">Review sale</button></div></section>' +
        '<section class="panel" aria-labelledby="boRep"><h2 id="boRep">Box office sales</h2>' + rangeBar("bo", day, day, '<button type="button" class="btn ghost" id="boCsv">Download CSV</button>') + '<div id="boBody"><p class="muted" role="status">Loading...</p></div></section></div>';
      function items() { return $$(".bo-qty").map(function (i) { return { ticket_type_id: i.dataset.tt, qty: Number(i.value || 0) }; }).filter(function (x) { return x.qty > 0; }); }
      function boFn() { return v(document, "bo_phone") ? "admin_box_office_sale_phone" : "admin_box_office_sale"; }   /* backend 191: with no phone typed the original function is called, exactly as before */
      function args(test) {
        return Object.assign(v(document, "bo_phone") ? { p_phone: v(document, "bo_phone") } : {}, { p_app: APP, p_items: items(), p_buyer: { name: v(document, "bo_name"), email: v(document, "bo_email") }, p_method: v(document, "bo_method"), p_payment_ref: v(document, "bo_ref") || null,
          p_pass_serial: v(document, "bo_badge") || null, p_seller_id: v(document, "bo_seller") || null, p_test: test, p_note: v(document, "bo_note") || null });
      }
      function receipt(x) {
        return table([["Ticket", function (l) { return esc(l.name); }], ["Qty", function (l) { return n0(l.qty); }, 1], ["Price", function (l) { return money(l.unit_cents); }, 1], ["Fee", function (l) { return money(l.fee_cents); }, 1], ["Tax", function (l) { return money(l.tax_cents); }, 1]], x.lines, "") +
          '<p style="margin-top:8px">Subtotal ' + money(x.subtotal_cents) + " + tax " + money(x.tax_cents) + " + fees " + money(x.fees_cents) + ' = <b style="font-size:1.2em">' + money(x.total_cents) + "</b></p>";
      }
      on("boReview", "click", function () {
        if (!items().length) throw new Error("Enter a quantity for at least one ticket.");
        if (v(document, "bo_email") && !EMAIL_RE.test(v(document, "bo_email"))) throw new Error("That email address does not look right.");
        var prac = v(document, "bo_prac"); store.set("adm.boPractice", prac);
        return rpc("tix", boFn(), args(true)).then(function (q) {
          var cash = v(document, "bo_method") === "cash";
          return openDialog({ title: prac ? "Practice sale (nothing will be saved)" : "Confirm sale", wide: true,
            body: (prac ? '<div class="notice">Practice mode is on. Finishing saves nothing and issues no tickets.</div>' : '<div class="notice warn">This records the sale and issues ' + n0(q.ticket_count) + " ticket(s) now.</div>") + receipt(q) +
              '<p class="hint">' + (q.would_mint_badge ? "A new badge will be created for this sale." : "Tickets go onto badge " + esc(q.pass_serial) + ".") + " Payment: " + (cash ? "cash" : "card in person") + ".</p>" +
              (cash ? '<div class="form">' + fld("bo_tend", "Cash received ($)", "text", "", { attrs: ' inputmode="decimal"' }) + '<div class="field"><label>Change due</label><div id="bo_chg" class="mono" style="font-size:1.3em">-</div></div></div>' : ""),
            buttons: [{ label: prac ? "Finish practice" : "Record sale", value: "ok" }, { label: "Back", value: "cancel", cls: "ghost" }],
            onOpen: function (b) { if (cash) $("#bo_tend", b).addEventListener("input", function () { var c = toCents($("#bo_tend", b).value); $("#bo_chg", b).textContent = isNaN(c) ? "-" : (c < q.total_cents ? "Short " + money(q.total_cents - c) : money(c - q.total_cents)); }); } });
        }).then(function (ok) {
          if (!ok) return;
          if (v(document, "bo_prac")) { toast("Practice finished. Nothing was saved."); return; }
          return rpc("tix", boFn(), args(false)).then(function (s) { return saleDone(s); }).then(function () { return VIEWS.boxoffice(); });
        });
      });
      function saleDone(s) {
        var qrBox = s.badge_qr ? '<div class="notice warn"><b>New badge. Print it now: the code is shown only once.</b><br>Serial <span class="mono">' + esc(s.pass_serial) + '</span><br>Code <span class="mono" id="bo_code">' + esc((s.badge_qr || "").split(":")[2] || "") + '</span><br>QR text <span class="mono" id="bo_qr" style="word-break:break-all">' + esc(s.badge_qr) + "</span></div>" : "<p>Loaded onto badge <b class=\"mono\">" + esc(s.pass_serial) + "</b>.</p>";
        return openDialog({ title: "Sale recorded", wide: true,
          body: '<p>Order <span class="mono">' + esc(String(s.order_id).slice(0, 8)) + "</span> - " + money(s.total_cents) + " " + (s.method === "cash" ? "cash" : "card in person") + "</p>" + qrBox +
            table([["Ticket serial", function (t) { return '<span class="mono">' + esc(t.serial) + "</span>"; }], ["Holder", function (t) { return esc(t.holder || "-"); }]], s.tickets || [], ""),
          buttons: [{ label: "Done", value: "ok" }].concat(s.badge_qr ? [{ label: "Copy QR text", value: "copy", cls: "ghost" }, { label: "Download print CSV", value: "csv", cls: "ghost" }] : []),
          focusButton: true }).then(function (x) {
          if (x === "copy") return copyText(s.badge_qr, "Badge QR text");
          if (x === "csv") download("box-office-badge-" + s.pass_serial + ".csv", toCSV([["serial", "serial"], ["code", "code"], ["qr", "qr"]], [{ serial: s.pass_serial, code: s.badge_qr.split(":")[2], qr: s.badge_qr }]));
        });
      }
      var rep = null;
      function loadRep() {
        day = $("#boFrom").value || todayStr(); var end = $("#boTo").value || day; store.set("adm.boDay", day);
        return rpc("tix", "admin_box_office_report", { p_app: APP, p_from: day, p_to: end }).then(function (x) {
          rep = x; var t = x.totals || {}, cash = t.cash || { orders: 0, total_cents: 0 }, card = t.card_in_person || { orders: 0, total_cents: 0 };
          $("#boBody").innerHTML = '<div class="grid tiles">' + tile("Cash", money(cash.total_cents), n0(cash.orders) + " sales") + tile("Card in person", money(card.total_cents), n0(card.orders) + " sales") + tile("Total", money(Number(cash.total_cents) + Number(card.total_cents))) + "</div>" +
            table([["Time", function (o) { return fmtDT(o.created_at); }], ["Buyer", function (o) { return esc(o.buyer_name || "-"); }], ["Payment", function (o) { return o.method === "cash" ? "Cash" : "Card in person"; }], ["Reference", function (o) { return esc(o.payment_ref || "-"); }],
              ["Badge", function (o) { return '<span class="mono">' + esc(o.badge || "-") + "</span>"; }], ["Tickets", function (o) { return n0(o.tickets); }, 1], ["Total", function (o) { return money(o.total_cents); }, 1], ["Sold by", function (o) { return esc(o.seller || "-"); }],
              ["Status", function (o) { return o.status === "paid" ? pill("Paid", "ok") : pill(o.status, "warn"); }]], x.orders, "No box office sales in this range.");
        }).catch(function (e) { $("#boBody").innerHTML = errBlock(e); });
      }
      on("boGo", "click", loadRep); on("boFrom", "change", loadRep);
      on("boCsv", "click", function () {
        if (!rep) return;
        download("concours-box-office-" + todayStr() + ".csv", toCSV([["time", function (o) { return fmtDT(o.created_at); }], ["buyer", "buyer_name"], ["email", "buyer_email"], ["payment", "method"], ["reference", "payment_ref"], ["badge", "badge"], ["tickets", "tickets"], ["total", "total_cents", "$"], ["sold_by", "seller"], ["status", "status"]], rep.orders));
      });
      return loadRep();
    });
  };

  // ---------------------------------------------------------------------------- Guest email (drafts only)
  VIEWS.guestmail = function () {
    return Promise.all([loadCatalog(true), rpc("tix", "admin_email_templates", { p_app: APP }), rpc("tix", "admin_sync_status", { p_app: APP }).catch(function () { return null; })]).then(function (r) {
      var tpls = r[1] || [], drafts = ((r[2] && r[2].drafts) || []).filter(function (d) { return d.kind === "guest_notice"; });
      var evOpts = '<option value="">Choose an event</option>' + cat.events.map(function (e) { return '<option value="' + esc(e.id) + '">' + esc(e.title) + "</option>"; }).join("");
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Guest email</h1><div class="muted">Write to the people holding tickets. Saves a Mail Hub draft.</div></div></div>' +
        '<div class="notice" role="status"><b>Nothing is sent from here.</b> This saves a draft. Mail Hub picks drafts up when the sync runs, and a person reviews and sends from Mail Hub. Guest notices are transactional (about tickets people already hold), so everyone with a live ticket is listed; people who unsubscribed are flagged.</div>' +
        '<section class="panel"><h2>1. Who</h2><div class="form">' + fld("gm_ev", "Event", "select", "", { html: evOpts }) + fld("gm_tt", "Ticket type (optional)", "select", "", { html: '<option value="">All ticket types</option>' }) + '</div>' +
        '<div id="gmWho" class="hint" style="margin-top:8px">Choose an event to see who holds tickets.</div></section>' +
        '<section class="panel"><h2>2. Message</h2><div class="form">' + fld("gm_tpl", "Start from a template", "select", "", { html: '<option value="">Blank</option>' + tpls.map(function (t) { return '<option value="' + esc(t.key) + '">' + esc(t.name) + "</option>"; }).join("") }) +
        fld("gm_pre", "Preview text (optional)", "text", "") + fld("gm_sub", "Subject", "text", "", { required: true, wide: true }) + fld("gm_body", "Message (HTML)", "textarea", "", { wide: true, attrs: ' rows="8"', hint: "Merge fields: " + MERGE_FIELDS.map(function (m) { return "{{" + m + "}}"; }).join(" ") + ". Event fields are filled in when saved; person fields such as {{first_name}} are filled by Mail Hub for each recipient." }) + "</div>" +
        '<div class="form" style="margin-top:12px">' + postFields("gp_", "Visible to everyone who opens the app, not only these ticket holders.") + "</div>" +
        '<div class="btns" style="margin-top:12px"><button type="button" class="btn ghost" id="gmPrev">Preview</button><button type="button" class="btn" id="gmSave">Save as Mail Hub draft</button></div></section>' +
        '<section class="panel"><h2>Saved guest drafts</h2>' + table([["Saved", function (d) { return fmtDT(d.created_at); }], ["To", function (d) { return esc(d.audience_name || "-"); }], ["People", function (d) { return n0(d.recipient_count); }, 1], ["Subject", function (d) { return esc(d.subject); }],
          ["Status", function (d) { return pill(d.status === "synced" ? "In Mail Hub (draft)" : d.status === "draft" ? "Draft, not synced yet" : d.status, d.status === "synced" ? "ok" : d.status === "failed" ? "bad" : "warn"); }]], drafts, "No guest drafts yet.") + "</section></div>";
      var who = null;
      function scope() { return { event_id: $("#gm_ev").value || null, ticket_type_id: $("#gm_tt").value || null }; }
      function loadWho() {
        var s = scope();
        if (!s.event_id) { who = null; $("#gmWho").textContent = "Choose an event to see who holds tickets."; return Promise.resolve(); }
        return rpc("tix", "admin_guest_recipients", { p_app: APP, p_event_id: s.ticket_type_id ? null : s.event_id, p_ticket_type_id: s.ticket_type_id }).then(function (x) {
          who = x;
          $("#gmWho").innerHTML = "<b>" + n0(x.count) + " people</b> hold live tickets" + (x.unsubscribed ? " (" + n0(x.unsubscribed) + " have unsubscribed from marketing)" : "") + '. <button type="button" class="btn ghost sm" id="gmCsv">Download list (CSV)</button>' +
            tableView("Show the people", table([["Email", function (p) { return esc(p.email); }], ["Name", function (p) { return esc(p.name || "-"); }], ["Tickets", function (p) { return n0(p.tickets); }, 1], ["Types", function (p) { return esc((p.types || []).join(", ")); }]], x.people.slice(0, 200), ""));
          on("gmCsv", "click", function () { download("concours-ticket-holders-" + todayStr() + ".csv", toCSV([["email", "email"], ["name", "name"], ["tickets", "tickets"], ["types", function (p) { return (p.types || []).join(";"); }], ["unsubscribed", function (p) { return p.unsubscribed ? "yes" : "no"; }]], x.people)); });
        }).catch(function (e) { who = null; $("#gmWho").innerHTML = errBlock(e); });
      }
      $("#gm_ev").addEventListener("change", function () {
        $("#gm_tt").innerHTML = '<option value="">All ticket types</option>' + cat.types.filter(function (t) { return t.event_id === $("#gm_ev").value; }).map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.name) + "</option>"; }).join("");
        loadWho();
      });
      $("#gm_tt").addEventListener("change", loadWho);
      $("#gm_tpl").addEventListener("change", function () { var t = tpls.find(function (x) { return x.key === $("#gm_tpl").value; }); if (t) { $("#gm_sub").value = t.subject; $("#gm_body").value = t.body_html; } });
      on("gmPrev", "click", function () {
        return rpc("tix", "admin_preview_email_template", { p_app: APP, p_key: "", p_vars: SAMPLE_VARS, p_subject: $("#gm_sub").value || " ", p_body_html: $("#gm_body").value || " " }).then(function (p) {
          return openDialog({ title: "Preview with sample values", wide: true, body: '<p><b>Subject:</b> ' + esc(p.subject) + "</p>" + previewFrame(p.body_html) + (p.unfilled.length ? '<p class="hint">Not filled in this preview: ' + esc(p.unfilled.join(", ")) + "</p>" : "") });
        });
      });
      on("gmSave", "click", function () {
        var s = scope(); if (!s.event_id) throw new Error("Choose an event first.");
        if ($("#gm_sub").value.trim().length < 3 || $("#gm_body").value.trim().length < 10) throw new Error("Enter a subject and a message.");
        if (!who || !who.count) throw new Error("Nobody holds a live ticket for that selection.");
        var pr = readPost(main, "gp_", $("#gm_sub").value.trim(), $("#gm_body").value); if (pr.error) throw new Error(pr.error);
        return confirmAction({ title: "Save as a Mail Hub draft?", reason: false, confirmLabel: "Save draft", message: "Saves a <b>draft</b> addressed to " + n0(who.count) + " ticket holders. <b>Nothing is sent.</b> A person reviews and sends it from Mail Hub." + (pr.post ? " It also saves an in-app Newsletter post (" + (pr.post.publish ? "<b>published right away</b>, visible to everyone who opens the app" : "unpublished") + ")." : "") }).then(function (ok) {
          if (!ok) return;
          var draft = { event_id: s.ticket_type_id ? null : s.event_id, ticket_type_id: s.ticket_type_id, subject: $("#gm_sub").value, preheader: $("#gm_pre").value, body_html: $("#gm_body").value, template_key: $("#gm_tpl").value || null };
          return (pr.post ? rpc("tix", "admin_save_guest_email_draft_with_post", { p_app: APP, p_draft: draft, p_post: pr.post }).catch(soft14) : rpc("tix", "admin_save_guest_email_draft", { p_app: APP, p_draft: draft }))
            .then(function (res) { toast("Draft saved" + postStatusLine(res) + ". Nothing was sent."); return VIEWS.guestmail(); });
        });
      });
    });
  };


  // ===================================================================================== Newsletter (in-app posts) 2026-11-24
  /* Posts for the app's Newsletter tab. Plain text (blank line = new paragraph), optional https image, one https button.
     Saved unpublished unless you tick "Publish in the app right away". Publishing queues one row in tix.notify_queue for a future
     push sender (needs Firebase; none is connected). NOTHING here sends email or push; Mail Hub stays drafts-only.
     Admin-only is enforced in the database (backend/14-concours-newsletter.sql). */
  var NOT_ON14 = "Not switched on yet - needs backend/14-concours-newsletter.sql applied.";
  function soft14(e) { if (isMissing(e)) { var x = new Error(NOT_ON14); x.notOn = true; x.raw = e.raw; throw x; } throw e; }
  function rpc14(fn, args) { return rpc("tix", fn, args).catch(soft14); }
  var HTTPS_RE = /^https:\/\/[^\s<>"]+$/i;
  // Email HTML to plain post text. Person-level merge fields cannot be filled for a public post, so greetings become "there".
  function htmlToPostText(html) {
    var d = new DOMParser().parseFromString(String(html || ""), "text/html");
    d.querySelectorAll("script,style").forEach(function (n) { n.remove(); });
    d.querySelectorAll("br").forEach(function (n) { n.replaceWith("\n"); });
    d.querySelectorAll("p,div,h1,h2,h3,h4,li,tr").forEach(function (n) { n.append("\n\n"); });
    return d.body.textContent.replace(/\{\{\s*(first_name|buyer_name)\s*\}\}/g, "there").replace(/\{\{[a-z_]+\}\}/g, "").replace(/[ \t]+\n/g, "\n").replace(/ {2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  }
  // The "Also post to the app Newsletter" block shared by Create promo and Guest email. p = id prefix.
  function postFields(p, scopeNote) {
    return '<div class="field wide"><label class="check"><input type="checkbox" id="' + p + 'on"> <b>Also post to the app Newsletter</b></label>' +
      '<span class="hint">Creates an in-app post linked to this Mail Hub draft in the same save. ' + esc(scopeNote || "") + " Nothing is emailed or pushed.</span></div>" +
      fld(p + "txt", "In-app post text (plain text)", "textarea", "", { wide: true, attrs: ' rows="5"', hint: "Leave blank to use the email text with the formatting removed. Blank line = new paragraph." }) +
      fld(p + "img", "Image link (https, optional)", "url", "", { wide: true }) + fld(p + "cl", "Button label (optional)", "text", "", { attrs: ' maxlength="40"' }) + fld(p + "cu", "Button link (https)", "url", "") +
      '<div class="field wide"><label class="check"><input type="checkbox" id="' + p + 'pub"> Publish in the app right away</label><span class="hint">Unticked = saved unpublished; publish it later under Newsletter.</span></div>';
  }
  // Reads the block. Returns {post} (null when the box is unticked) or {error}.
  function readPost(root, p, subject, bodyHtml) {
    if (!v(root, p + "on")) return { post: null };
    var text = v(root, p + "txt") || htmlToPostText(bodyHtml), img = v(root, p + "img"), cl = v(root, p + "cl"), cu = v(root, p + "cu");
    if (text.length < 5) return { error: "The in-app post needs some text." };
    if (img && !HTTPS_RE.test(img)) return { error: "The image link must start with https://" };
    if (cu && !HTTPS_RE.test(cu)) return { error: "The button link must start with https://" };
    if ((cu && !cl) || (cl && !cu)) return { error: "A button needs both a label and a link." };
    return { post: { title: subject.slice(0, 140), body: text, image_url: img || null, cta_label: cl || null, cta_url: cu || null, publish: !!v(root, p + "pub") } };
  }
  function postStatusLine(r) { return r && r.post ? (r.post.status === "published" ? " and published in the app Newsletter" : " and an unpublished in-app post (publish it under Newsletter)") : ""; }

  VIEWS.newsletter = function () {
    return rpc14("admin_news_list", { p_app: APP }).then(function (d) {
      var posts = d.posts || [], pub = posts.filter(function (p) { return p.status === "published"; }).length;
      function statusPill(p) { return pill(p.status === "published" ? "Published" : p.status === "unpublished" ? "Unpublished" : "Draft (not in the app)", p.status === "published" ? "ok" : "warn"); }
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Newsletter</h1><div class="muted">Posts shown in the app\'s Newsletter tab</div></div><div class="btns"><button type="button" class="btn" id="nwNew">New post</button></div></div>' +
        '<div class="notice" role="status"><b>Nothing is emailed or pushed from here.</b> Publishing makes a post visible in the app to anyone who opens it. Emails are written as Mail Hub drafts (Audiences and email, Guest email) and a person sends them from Mail Hub. ' +
        '<b>Push notifications are not connected</b> (they need a Firebase project and key). Publishing queues one row per post so a future sender can use it; until then people see the unread badge and the in-app banner when they open the app.</div>' +
        '<section aria-label="Totals"><div class="grid tiles">' + tile("Published posts", n0(pub), n0(posts.length) + " posts in all") + tile("Readers", n0(d.readers_total), "People (and guest accounts) who opened a post") +
        tile("App sign-ins", n0(d.app_contacts), "Emails recorded when someone signed in. Not consent.") + tile("App newsletter opt-ins", n0(d.app_subscribers), "Ticked the box in the app; may be emailed") + "</div></section>" +
        '<section class="panel" aria-labelledby="nwH"><h2 id="nwH">Posts</h2>' + table([["Post", function (p) { return "<b>" + esc(p.title) + "</b>"; }], ["Status", statusPill], ["Published", function (p) { return fmtDT(p.published_at); }],
          ["Reads", function (p) { return n0(p.reads); }, 1],
          ["Mail Hub draft", function (p) { return p.mail_draft_id ? esc(p.draft_subject || "draft") + " " + pill(p.mailhub_campaign_id ? "In Mail Hub #" + p.mailhub_campaign_id : p.draft_status || "draft", p.mailhub_campaign_id ? "ok" : "warn") + (p.publish_on_send && p.status !== "published" ? '<div class="hint">Publishes when Mail Hub shows it sent</div>' : "") : "-"; }],
          ["Push queue", function (p) { return p.push_status ? pill(p.push_status === "pending" ? "Queued (no sender yet)" : p.push_status, p.push_status === "sent" ? "ok" : "warn") : "-"; }],
          ["", function (p) { return '<div class="btns"><button type="button" class="btn ghost sm" data-nw-edit="' + esc(p.id) + '">Edit</button><button type="button" class="btn sm" data-nw-pub="' + esc(p.id) + '">' + (p.status === "published" ? "Unpublish" : "Publish") + '</button><button type="button" class="btn ghost sm" data-nw-del="' + esc(p.id) + '">Delete</button></div>'; }]],
          posts, "No posts yet. Use New post, or tick Also post to the app Newsletter when you save a Mail Hub draft.") + "</section></div>";
      function byId(id) { return posts.find(function (p) { return p.id === id; }); }
      function editPost(p) {
        p = p || {};
        return openDialog({ title: p.id ? "Edit post" : "New post", wide: true,
          body: '<div class="form">' + fld("nw_t", "Title", "text", p.title || "", { required: true, wide: true, attrs: ' maxlength="140"' }) + fld("nw_b", "Text (plain text, blank line = new paragraph)", "textarea", p.body || "", { wide: true, attrs: ' rows="8" maxlength="8000"' }) +
            fld("nw_i", "Image link (https, optional)", "url", p.image_url || "", { wide: true }) + fld("nw_cl", "Button label (optional)", "text", p.cta_label || "", { attrs: ' maxlength="40"' }) + fld("nw_cu", "Button link (https)", "url", p.cta_url || "") +
            fld("nw_pos", "Publish automatically when the linked Mail Hub campaign is sent", "check", !!p.publish_on_send, { wide: true, hint: "Only used by deploy/sync_audiences_to_mailhub.py --live. Needs a linked Mail Hub draft." }) +
            (p.status === "published" ? '<div class="notice" role="status">This post is live. Saving changes updates it in the app.</div>' : "") + "</div>",
          buttons: [{ label: "Save (stays " + (p.status === "published" ? "published" : "unpublished") + ")", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          validate: function (b) {
            if (v(b, "nw_t").length < 3) return "Enter a title (3 to 140 characters).";
            if (v(b, "nw_b").length < 5) return "Enter the post text.";
            if (v(b, "nw_i") && !HTTPS_RE.test(v(b, "nw_i"))) return "The image link must start with https://";
            if (v(b, "nw_cu") && !HTTPS_RE.test(v(b, "nw_cu"))) return "The button link must start with https://";
            if (!!v(b, "nw_cu") !== !!v(b, "nw_cl")) return "A button needs both a label and a link.";
          },
          collect: function (b) { return { id: p.id || null, title: v(b, "nw_t"), body: v(b, "nw_b"), image_url: v(b, "nw_i") || null, cta_label: v(b, "nw_cl") || null, cta_url: v(b, "nw_cu") || null, publish_on_send: !!v(b, "nw_pos") }; } }).then(function (x) {
          if (!x) return;
          return rpc14("admin_news_save", { p_app: APP, p_post: x }).then(function () { toast("Post saved"); return VIEWS.newsletter(); });
        });
      }
      on("nwNew", "click", function () { return editPost(null); });
      $$("[data-nw-edit]").forEach(function (b) { on(b, "click", function () { return editPost(byId(b.dataset.nwEdit)); }); });
      $$("[data-nw-pub]").forEach(function (b) {
        on(b, "click", function () {
          var p = byId(b.dataset.nwPub), goLive = p.status !== "published";
          return confirmAction({ title: goLive ? "Publish this post?" : "Unpublish this post?", reason: false, confirmLabel: goLive ? "Publish" : "Unpublish",
            message: goLive ? "<b>" + esc(p.title) + "</b> becomes visible to everyone who opens the app, and one push row is queued for a future sender. Nothing is emailed." : "<b>" + esc(p.title) + "</b> disappears from the app. Anyone who already read it keeps their read mark." }).then(function (ok) {
            if (!ok) return;
            return rpc14("admin_news_set_status", { p_app: APP, p_id: p.id, p_publish: goLive }).then(function () { toast(goLive ? "Published" : "Unpublished"); return VIEWS.newsletter(); });
          });
        });
      });
      $$("[data-nw-del]").forEach(function (b) {
        on(b, "click", function () {
          var p = byId(b.dataset.nwDel);
          return confirmAction({ title: "Delete this post?", reason: false, danger: true, confirmLabel: "Delete", message: "<b>" + esc(p.title) + "</b> and its read counts are deleted for good. The linked Mail Hub draft is not touched." }).then(function (ok) {
            if (!ok) return;
            return rpc14("admin_news_delete", { p_app: APP, p_id: p.id }).then(function () { toast("Deleted"); return VIEWS.newsletter(); });
          });
        });
      });
    }).catch(function (e) { main.innerHTML = '<div class="view"><div class="head"><div><h1>Newsletter</h1></div></div>' + (e.notOn ? notOn12("Newsletter").replace(NOT_ON12, NOT_ON14) : errBlock(e)) + "</div>"; });
  };

  // ===================================================================================== Eat with us 2026-11-24
  /* Heritage Group restaurant links + ticket-holder offer for the attendee app and order page (backend/21-eat-with-us.sql).
     The discount is a PLACEHOLDER until Michael confirms terms. Saving an offer never publishes it; Publish is a separate button.
     Display only: no redemption system. Admin-only is enforced in the database. */
  var NOT_ON21 = "Not switched on yet - needs backend/21-eat-with-us.sql applied.";
  function rpc21(fn, args) { return rpc("tix", fn, args).catch(function (e) { if (isMissing(e)) { var x = new Error(NOT_ON21); x.notOn = true; throw x; } throw e; }); }
  function dtLocal(iso) { if (!iso) return ""; var d = new Date(iso); if (isNaN(d)) return ""; var p = function (n) { return String(n).padStart(2, "0"); }; return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes()); }
  VIEWS.eat = function () {
    return rpc21("admin_eat_list", { p_app: APP }).then(function (d) {
      var venues = d.venues || [], offers = d.offers || [], live = offers.filter(function (o) { return o.published; }).length;
      function vname(id) { var x = venues.find(function (y) { return y.id === id; }); return x ? x.name : "All restaurants"; }
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Eat with us</h1><div class="muted">Restaurant links and the ticket-holder offer in the app and on the order confirmation page</div></div></div>' +
        '<div class="notice" role="status"><b>' + (live ? "An offer is LIVE: the Eat with us section is showing to the public." : "Nothing is showing to the public.") + "</b> The section stays hidden until at least one offer is published. " +
        "<b>The 10% discount is a placeholder</b> until the real terms are confirmed; do not publish until the restaurants have agreed how to honor it. This is display only: nothing checks or redeems a discount.</div>" +
        '<section class="panel" aria-labelledby="eoH"><div class="head"><h2 id="eoH">Offer</h2><button type="button" class="btn ghost" id="eoNew">Add offer</button></div>' +
        table([["Headline", function (o) { return "<b>" + esc(o.title) + "</b>"; }], ["Applies to", function (o) { return esc(vname(o.partner_venue_id)); }], ["Percent", function (o) { return o.percent == null ? "-" : o.percent + "%"; }, 1],
          ["Dates", function (o) { return o.starts_at || o.ends_at ? esc((o.starts_at ? fmtDT(o.starts_at) : "any time") + " to " + (o.ends_at ? fmtDT(o.ends_at) : "no end")) : "-"; }],
          ["Status", function (o) { return pill(o.published ? "Published (public)" : "Not published", o.published ? "ok" : "warn"); }],
          ["", function (o) { return '<div class="btns"><button type="button" class="btn ghost sm" data-eo-edit="' + esc(o.id) + '">Edit</button><button type="button" class="btn sm" data-eo-pub="' + esc(o.id) + '">' + (o.published ? "Unpublish" : "Publish") + "</button></div>"; }]],
          offers, "No offers yet.") + "</section>" +
        '<section class="panel" aria-labelledby="evH"><div class="head"><h2 id="evH">Restaurants</h2><button type="button" class="btn ghost" id="evNew">Add restaurant</button></div>' +
        '<p class="hint">Seeded from the public Heritage Restaurant Group website (names and web links only). Addresses are blank where the site does not give one: fill them in. Edit a restaurant to hide it from guests.</p>' +
        table([["Restaurant", function (x) { return "<b>" + esc(x.name) + "</b>"; }], ["Area", function (x) { return esc(x.area || "to confirm"); }], ["Address", function (x) { return esc(x.address || "to confirm"); }],
          ["Link", function (x) { return '<a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.url.replace(/^https:\/\/(www\.)?/, "")) + "</a>"; }],
          ["Shown", function (x) { return pill(x.active ? "Yes" : "Hidden", x.active ? "ok" : ""); }], ["Note", function (x) { return esc(x.note || ""); }],
          ["", function (x) { return '<button type="button" class="btn ghost sm" data-ev-edit="' + esc(x.id) + '">Edit</button>'; }]], venues, "No restaurants yet.") + "</section></div>";
      function offerById(id) { return offers.find(function (o) { return o.id === id; }); }
      function venueById(id) { return venues.find(function (o) { return o.id === id; }); }
      function editOffer(o) {
        o = o || { percent: 10, requires_ticket: true };
        var vopts = [["", "All restaurants"]].concat(venues.map(function (x) { return [x.id, x.name]; }));
        return openDialog({ title: o.id ? "Edit offer" : "Add offer", wide: true,
          body: '<div class="form">' + fld("eo_t", "Headline shown to guests", "text", o.title || "Concours ticket holders: 10% off (terms to be confirmed)", { required: true, wide: true, attrs: ' maxlength="160"' }) +
            fld("eo_p", "Discount percent (placeholder 10)", "number", o.percent, { attrs: ' min="0" max="100" step="1"' }) + fld("eo_v", "Applies to", "select", o.partner_venue_id || "", { options: vopts }) +
            fld("eo_terms", "Terms shown to guests", "textarea", o.terms || "", { wide: true, attrs: ' rows="3" maxlength="1000"' }) +
            fld("eo_how", "How to claim", "textarea", o.how_to_redeem || "", { wide: true, attrs: ' rows="3" maxlength="1000"', hint: "For example: show your pass to your server. Leave blank until decided." }) +
            fld("eo_rt", "Needs a Concours ticket", "check", o.requires_ticket !== false) + fld("eo_s", "Starts (optional)", "datetime-local", dtLocal(o.starts_at)) + fld("eo_e", "Ends (optional)", "datetime-local", dtLocal(o.ends_at)) +
            '<div class="notice" role="status">Saving does not publish. Use the Publish button on the offer.</div></div>',
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          validate: function (b) {
            if (v(b, "eo_t").length < 3) return "Enter a headline (3 to 160 characters).";
            if (v(b, "eo_p") !== "" && !isInt(v(b, "eo_p"), 0, 100)) return "Percent must be a whole number from 0 to 100.";
            if (v(b, "eo_s") && v(b, "eo_e") && new Date(v(b, "eo_e")) <= new Date(v(b, "eo_s"))) return "The end must be after the start.";
          },
          collect: function (b) { return { id: o.id || null, title: v(b, "eo_t"), percent: intOrNull(v(b, "eo_p")), partner_venue_id: v(b, "eo_v") || null, terms: v(b, "eo_terms") || null, how_to_redeem: v(b, "eo_how") || null,
            requires_ticket: !!v(b, "eo_rt"), starts_at: v(b, "eo_s") ? new Date(v(b, "eo_s")).toISOString() : null, ends_at: v(b, "eo_e") ? new Date(v(b, "eo_e")).toISOString() : null }; } }).then(function (x) {
          if (!x) return;
          return rpc21("admin_eat_upsert_offer", { p_app: APP, p_offer: x }).then(function () { toast("Offer saved (not published unless it already was)"); return VIEWS.eat(); });
        });
      }
      function editVenue(x) {
        x = x || { active: true, sort: 100 };
        return openDialog({ title: x.id ? "Edit restaurant" : "Add restaurant", wide: true,
          body: '<div class="form">' + fld("ev_n", "Name", "text", x.name || "", { required: true, attrs: ' maxlength="100"' }) + fld("ev_u", "Web link (https)", "url", x.url || "", { required: true }) +
            fld("ev_a", "Area (for example Newport, RI)", "text", x.area || "", { attrs: ' maxlength="80"' }) + fld("ev_ad", "Street address", "text", x.address || "", { attrs: ' maxlength="200"' }) +
            fld("ev_i", "Image link (https, optional)", "url", x.image_url || "", { wide: true }) + fld("ev_s", "Sort order (low first)", "number", x.sort, { attrs: ' step="1"' }) +
            fld("ev_act", "Show to guests", "check", x.active !== false) + fld("ev_note", "Internal note (never shown)", "text", x.note || "", { wide: true, attrs: ' maxlength="500"' }) + "</div>",
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          validate: function (b) {
            if (v(b, "ev_n").length < 2) return "Enter a name.";
            if (!HTTPS_RE.test(v(b, "ev_u"))) return "The web link must start with https://";
            if (v(b, "ev_i") && !HTTPS_RE.test(v(b, "ev_i"))) return "The image link must start with https://";
          },
          collect: function (b) { return { id: x.id || null, name: v(b, "ev_n"), url: v(b, "ev_u"), area: v(b, "ev_a") || null, address: v(b, "ev_ad") || null, image_url: v(b, "ev_i") || null,
            sort: intOrNull(v(b, "ev_s")) == null ? 100 : intOrNull(v(b, "ev_s")), active: !!v(b, "ev_act"), note: v(b, "ev_note") || null }; } }).then(function (r) {
          if (!r) return;
          return rpc21("admin_eat_upsert_venue", { p_app: APP, p_venue: r }).then(function () { toast("Restaurant saved"); return VIEWS.eat(); });
        });
      }
      on("eoNew", "click", function () { return editOffer(null); });
      on("evNew", "click", function () { return editVenue(null); });
      $$("[data-eo-edit]").forEach(function (b) { on(b, "click", function () { return editOffer(offerById(b.dataset.eoEdit)); }); });
      $$("[data-ev-edit]").forEach(function (b) { on(b, "click", function () { return editVenue(venueById(b.dataset.evEdit)); }); });
      $$("[data-eo-pub]").forEach(function (b) {
        on(b, "click", function () {
          var o = offerById(b.dataset.eoPub), goLive = !o.published;
          return confirmAction({ title: goLive ? "Publish this offer?" : "Unpublish this offer?", reason: false, confirmLabel: goLive ? "Publish" : "Unpublish",
            message: goLive ? "<b>" + esc(o.title) + "</b> and the restaurant list become visible to everyone in the app and on the order confirmation page. " + (o.percent === 10 ? "<b>The 10% figure is still the placeholder.</b> " : "") + "Nothing is emailed." : "The Eat with us section disappears from the app and order page (if no other offer is published)." }).then(function (ok) {
            if (!ok) return;
            return rpc21("admin_eat_set_published", { p_app: APP, p_offer_id: o.id, p_publish: goLive }).then(function () { toast(goLive ? "Published" : "Unpublished"); return VIEWS.eat(); });
          });
        });
      });
    }).catch(function (e) { main.innerHTML = '<div class="view"><div class="head"><div><h1>Eat with us</h1></div></div>' + (e.notOn ? '<div class="notice" role="status">' + esc(NOT_ON21) + "</div>" : errBlock(e)) + "</div>"; });
  };

  // ---- Draft transport stops (ops.trolley_stops on an inactive holding route): shown on Parking and trolleys, editable, never on the guest map
  function draftStopRows(routes, stops) {
    var ids = {}; (routes || []).forEach(function (r) { ids[r.id] = r; });
    return (stops || []).filter(function (s) { return ids[s.route_id]; }).map(function (s) { s.route_name = ids[s.route_id].name; return s; }).sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
  }
  function draftStopsHtml(rows) {
    if (!rows.length) return "";
    return '<section class="panel" aria-labelledby="hDraftStops"><div class="head"><h2 id="hDraftStops">Draft stops (not on the guest map)</h2></div>' +
      '<p class="hint">Unconfirmed stops on an inactive holding route. Coordinates are approximate from OpenStreetMap: confirm them on site, then edit here. To put stops live, add a real route above and include them there.</p><div class="tablewrap"><table><thead><tr><th scope="col">Stop</th><th scope="col">Latitude</th><th scope="col">Longitude</th><th scope="col">Held on</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>' +
      rows.map(function (s) { return "<tr><td>" + esc(s.name) + "</td><td>" + esc(s.lat == null ? "to confirm" : s.lat) + "</td><td>" + esc(s.lng == null ? "to confirm" : s.lng) + "</td><td>" + esc(s.route_name) + '</td><td><button type="button" class="btn ghost sm" data-dstop="' + esc(s.id) + '">Edit</button></td></tr>'; }).join("") +
      "</tbody></table></div></section>";
  }
  function editDraftStop(s) {
    if (!s) return;
    return openDialog({ title: "Edit draft stop", body: '<div class="form">' + fld("ds_n", "Name", "text", s.name, { required: true, wide: true, attrs: ' maxlength="120"' }) +
        fld("ds_la", "Latitude", "text", s.lat == null ? "" : s.lat) + fld("ds_lo", "Longitude", "text", s.lng == null ? "" : s.lng) + "</div>",
      buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (v(b, "ds_n").length < 2) return "Enter a name."; if (!latOk(v(b, "ds_la"))) return "Enter a valid latitude."; if (!lngOk(v(b, "ds_lo"))) return "Enter a valid longitude."; },
      collect: function (b) { return { id: s.id, name: v(b, "ds_n"), lat: Number(v(b, "ds_la")), lng: Number(v(b, "ds_lo")) }; } }).then(function (x) {
      if (!x) return;
      return rpc("ops", "admin_upsert_stop", { p_stop: x }).then(function () { toast("Stop saved"); return VIEWS.ops(); });
    });
  }

  // ---------------------------------------------------------------------------- Brand settings (backend/17-brand-config.sql)
  /* One row per brand in tix.brands: who is selling, how to reach them, public URLs, sender, footer. No keys or secrets live here;
     Stripe is a reference NAME only. Admin-only in the database. When the database says can_edit is false (a read-only role added later)
     the form is shown disabled with no Save button. */
  var BRAND_TEXT = [["display_name", "Brand display name", "Shown to buyers and in emails", true], ["legal_seller_name", "Legal seller", "As it appears in the page footer and policies", true],
    ["statement_descriptor", "Card statement text", "What buyers see on their card statement (set in Stripe; informational here)"], ["support_email", "Support email", "Where buyers write; used in guest emails and templates", true],
    ["from_email", "Sender email", "Informational until Mail Hub reads it"], ["from_name", "Sender name"], ["email_address", "Postal address for email footer"],
    ["public_site_url", "Public site", "https://"], ["app_url", "App web address", "https://"], ["order_url", "Order page", "https://"],
    ["privacy_url", "Privacy notice", "https://"], ["terms_url", "Terms of sale", "https://"], ["refund_url", "Refund policy", "https://"]];
  VIEWS.brand = function () {
    return rpc("tix", "admin_brand", { p_app: APP }).then(function (res) {
      var b = res.brand, can = res.can_edit !== false, ro = can ? "" : " disabled";
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Brand settings</h1><div class="muted">Who is selling, support contact, links and email footer for ' + esc(b.display_name) + '</div></div></div>' +
        '<div class="notice" role="status">' + (can ? "Changes apply to guest emails, template previews and the public brand details the order page reads. " : "<b>View only.</b> ") +
        "No keys or passwords belong here: Stripe is a reference name only. <b>Nothing on this page sends email or touches a payment.</b></div>" +
        '<section class="panel"><div class="form">' + BRAND_TEXT.map(function (f) { return fld("br_" + f[0], f[1], "text", b[f[0]], { required: !!f[3], disabled: !can, hint: f[2], wide: /_url$/.test(f[0]) || f[0] === "email_address" }); }).join("") +
        fld("br_timezone", "Time zone", "text", b.timezone, { disabled: !can, hint: "For example America/New_York" }) + fld("br_currency", "Currency", "text", b.currency, { disabled: !can, hint: "3-letter code, e.g. usd" }) +
        fld("br_default_fee_cents", "Default fee (cents)", "number", b.default_fee_cents, { disabled: !can, attrs: ' min="0" step="1"', hint: "Informational; fees are set per ticket type" }) +
        fld("br_default_tax_rate_bp", "Default tax (basis points)", "number", b.default_tax_rate_bp, { disabled: !can, attrs: ' min="0" max="5000" step="1"', hint: "700 = 7%. Informational" }) +
        fld("br_stripe_account_ref", "Stripe account reference (name only)", "text", b.stripe_account_ref, { disabled: !can, hint: "A name such as concours_foundation, never a key" }) +
        fld("br_email_footer", "Email footer text", "textarea", b.email_footer, { wide: true, disabled: !can, attrs: ' rows="3"' }) +
        fld("br_fee_note", "Fee and tax note", "textarea", b.fee_note, { wide: true, disabled: !can, attrs: ' rows="2"' }) +
        fld("br_analytics_refs", "Analytics references (JSON: name to env var or id)", "textarea", JSON.stringify(b.analytics_refs || {}, null, 2), { wide: true, disabled: !can, attrs: ' rows="4" spellcheck="false"', hint: "Ids or env var names only, never keys" }) +
        fld("br_theme", "Theme tokens (JSON)", "textarea", JSON.stringify(b.theme || {}, null, 2), { wide: true, disabled: !can, attrs: ' rows="4" spellcheck="false"' }) + "</div>" +
        (can ? '<div class="btns" style="margin-top:12px"><button type="button" class="btn" id="brSave">Save brand settings</button><button type="button" class="btn ghost" id="brRevert">Revert changes</button></div>' : "") +
        '<p class="hint" id="brMeta">Last saved ' + esc(fmtDT ? fmtDT(b.updated_at) : b.updated_at) + "</p></section></div>";
      void ro;
      on("brRevert", "click", function () { return VIEWS.brand(); });
      on("brSave", "click", function () {
        var out = {};
        BRAND_TEXT.forEach(function (f) { out[f[0]] = v(main, "br_" + f[0]); });
        ["timezone", "currency", "stripe_account_ref", "email_footer", "fee_note"].forEach(function (k) { out[k] = v(main, "br_" + k); });
        out.default_fee_cents = Number(v(main, "br_default_fee_cents") || 0); out.default_tax_rate_bp = Number(v(main, "br_default_tax_rate_bp") || 0);
        try { out.analytics_refs = JSON.parse($("#br_analytics_refs").value || "{}"); out.theme = JSON.parse($("#br_theme").value || "{}"); }
        catch (e) { throw new Error("Analytics references and theme tokens must be valid JSON."); }
        return rpc("tix", "admin_save_brand", { p_app: APP, p_brand: out }).then(function () { toast("Brand settings saved"); return VIEWS.brand(); });
      });
    }).catch(function (e) { main.innerHTML = '<div class="view"><div class="head"><div><h1>Brand settings</h1></div></div>' + errBlock(e) + "</div>"; });
  };

  // ===================================================================================== Storefront settings (backend/28-storefront-settings.sql) 2026-11-24
  /* Venue policies (with version history), public info, cobrand tokens, confirmation page, pricing disclosure text, opt-in wording, custom checkout
     questions and guest order lookup. EVERYTHING IS OFF until the master switch and the section switch are turned on, and the order page looks and
     behaves as it does today while they are off. Plain text only (no HTML). Admin-only in the database. Nothing on this page sends email or
     touches a payment. Policy text is placeholder for counsel review. */
  var SF_NOT_ON = "Not switched on yet - needs backend/28-storefront-settings.sql applied.";
  var SF_KINDS = [["refund", "Refund policy"], ["exchange", "Exchange policy"], ["transfer", "Ticket transfer policy"], ["age", "Age policy"], ["vehicle", "Vehicle policy"], ["ada", "Accessibility (ADA) information"]];
  var SF_SECTIONS = [["policies", "Show venue policies on the order page"], ["info", "Show public info (about, contact, hours, map, social)"], ["cobrand", "Apply cobrand colours, logo and header text"],
    ["confirmation", "Apply the confirmation page settings"], ["pricing", "Show the fee disclosure text near the prices"], ["optin", "Use the opt-in checkbox wording below"],
    ["questions", "Ask the custom checkout questions"], ["lookup", "Offer guest order lookup (email + order number)"]];
  var SF_SOCIALS = [["x", "X (Twitter)"], ["facebook", "Facebook"], ["youtube", "YouTube"], ["instagram", "Instagram"]];
  var sfData = null;
  function sfRpc(fn, args) { return rpc("tix", fn, args).catch(function (e) { if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(SF_NOT_ON); n.notOn = true; throw n; } throw e; }); }
  RO_RPC.admin_order_answers = 1;   // the database returns an empty list unless the caller is admin or support
  function sfDate(s) { return s ? (typeof fmtDT === "function" ? fmtDT(s) : s) : "never"; }
  function sfQRows(d) {
    var qs = d.questions || [], counts = d.answer_counts || {}, evs = d.events || [];
    return qs.length ? qs.map(function (q) {
      var ev = q.event_id ? (evs.find(function (e) { return e.id === q.event_id; }) || {}).title || "one event" : "All orders";
      return "<tr><td>" + esc(q.label) + "</td><td>" + esc(q.kind) + (q.kind === "select" ? " (" + esc((q.options || []).join(", ")) + ")" : "") + "</td><td>" + esc(ev) + "</td><td>" + (q.required ? "Required" : "Optional") + "</td><td>" + (q.active ? "Shown" : "Hidden") +
        '</td><td class="num">' + (counts[q.id] || 0) + '</td><td><div class="btns"><button type="button" class="btn ghost sm" data-sq-edit="' + esc(q.id) + '">Edit</button><button type="button" class="btn ghost sm" data-sq-del="' + esc(q.id) + '">Delete</button></div></td></tr>';
    }).join("") : emptyRow(7, "No custom questions yet.");
  }
  function sfQuestionDialog(d, q) {
    q = q || { kind: "text", required: false, active: true, sort: 0, options: [] };
    var evOpts = [["", "All orders for the brand"]].concat((d.events || []).map(function (e) { return [e.id, e.title]; }));
    return openDialog({ title: q.id ? "Edit question" : "Add checkout question", wide: true,
      body: '<div class="form">' + fld("sq_label", "Question (shown to the buyer)", "text", q.label, { required: true, wide: true, attrs: ' maxlength="200"' }) +
        fld("sq_help", "Help text (optional)", "text", q.help, { wide: true, attrs: ' maxlength="300"' }) +
        fld("sq_kind", "Answer type", "select", q.kind, { options: [["text", "Short text"], ["select", "Choose one"], ["checkbox", "Tick box"]] }) +
        fld("sq_event", "Asked for", "select", q.event_id || "", { options: evOpts }) +
        fld("sq_options", "Choices, one per line (Choose one only)", "textarea", (q.options || []).join("\n"), { wide: true, attrs: ' rows="4"' }) +
        fld("sq_sort", "Order (small numbers first)", "number", q.sort || 0, { attrs: ' step="1"' }) + fld("sq_required", "The buyer must answer", "check", q.required) + fld("sq_active", "Shown on the order page", "check", q.active !== false) + "</div>",
      buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (v(b, "sq_label").length < 3) return "Enter the question (at least 3 characters)."; if (v(b, "sq_kind") === "select" && v(b, "sq_options").split(/\r?\n/).filter(function (x) { return x.trim(); }).length < 2) return "A Choose-one question needs at least 2 choices."; },
      collect: function (b) {
        var o = { label: v(b, "sq_label"), help: v(b, "sq_help") || null, kind: v(b, "sq_kind"), event_id: v(b, "sq_event") || null, required: !!v(b, "sq_required"), active: !!v(b, "sq_active"), sort: Number(v(b, "sq_sort") || 0),
          options: v(b, "sq_kind") === "select" ? $("#sq_options", b).value.split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean) : [] };
        if (q.id) o.id = q.id; return o; } });
  }
  VIEWS.storefront = function () {
    return sfRpc("admin_storefront", { p_app: APP }).then(function (d) {
      sfData = d; var s = d.settings, can = d.can_edit !== false, dis = can ? "" : " disabled", sec = s.sections || {}, info = s.info || {}, co = s.cobrand || {}, cf = s.confirmation || {}, pr = s.pricing || {}, oi = s.optin || {}, soc = info.socials || {};
      function ta(id, label, val, rows, hint, max) { return fld(id, label, "textarea", val, { wide: true, disabled: !can, hint: hint, attrs: ' rows="' + rows + '"' + (max ? ' maxlength="' + max + '"' : "") }); }
      function tx(id, label, val, hint, wide) { return fld(id, label, "text", val, { disabled: !can, hint: hint, wide: wide }); }
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Storefront settings</h1><div class="muted">Policies, public info, cobrand, confirmation page, pricing text, opt-in wording, checkout questions and order lookup</div></div></div>' +
        '<div class="notice" role="status">' + (can ? "" : "<b>View only.</b> ") + "Everything here is <b>off</b> until you turn on the master switch and the section switch; while off, the order page is unchanged. Text is plain text (no HTML). " +
        "<b>Policy wording is placeholder only: have counsel review it before it goes live.</b> Nothing on this page sends email or touches a payment.</div>" +
        '<section class="panel"><h2>Switches</h2><div class="form">' + fld("sf_enabled", "Master switch: let the order page read these settings", "check", s.enabled, { disabled: !can, wide: true }) +
        SF_SECTIONS.map(function (x) { return fld("sf_sec_" + x[0], x[1], "check", !!sec[x[0]], { disabled: !can, wide: true }); }).join("") + "</div></section>" +
        '<section class="panel"><h2>Venue policies</h2><p class="hint">Each change is saved as a new version; the order page shows the latest text with its last-updated date. Clear a box to unpublish that block.</p><div class="form">' +
        SF_KINDS.map(function (k) { var p = d.policies[k[0]] || {}; return ta("sf_pol_" + k[0], k[1] + (p.version ? " (version " + p.version + ", updated " + sfDate(p.updated_at) + ")" : " (not written yet)"), p.body, 4, null, 8000); }).join("") + "</div>" +
        SF_KINDS.map(function (k) { var p = d.policies[k[0]] || {}, h = p.history || []; return h.length > 1 ? "<details><summary>History: " + esc(k[1]) + " (" + h.length + " versions)</summary>" + h.map(function (x) { return '<p class="hint"><b>Version ' + x.version + "</b> " + sfDate(x.created_at) + (x.by_email ? " by " + esc(x.by_email) : "") + "<br>" + esc(x.body || "(unpublished)").replace(/\n/g, "<br>") + "</p>"; }).join("") + "</details>" : ""; }).join("") + "</section>" +
        '<section class="panel"><h2>Public info</h2><div class="form">' + ta("sf_info_about", "About", info.about, 3, "Up to 2,000 characters", 2000) + tx("sf_info_email", "Public email", info.email) + tx("sf_info_phone", "Public phone", info.phone) +
        tx("sf_info_website", "Website", info.website, "https://", true) + tx("sf_info_address", "Address", info.address, null, true) + tx("sf_info_hours", "Hours", info.hours, null, true) + tx("sf_info_map_url", "Map link", info.map_url, "https://", true) +
        SF_SOCIALS.map(function (x) { return tx("sf_soc_" + x[0], x[1] + " link", soc[x[0]], "https://", true); }).join("") + "</div></section>" +
        '<section class="panel"><h2>Cobrand and theme</h2><p class="hint">Applied by the order page only when set. The primary colour sits behind ivory header text (needs 4.5:1 contrast); the accent sits behind dark button text.</p><div class="form">' +
        tx("sf_co_primary", "Primary colour", co.primary, "For example #0b1f3a") + tx("sf_co_accent", "Accent colour", co.accent, "For example #dbab1a") + tx("sf_co_logo_url", "Logo address", co.logo_url, "https://...png / svg / jpg / webp", true) +
        tx("sf_co_logo_alt", "Logo description (for screen readers)", co.logo_alt, null, true) + tx("sf_co_header_text", "Header text (replaces \"Tickets 2027\")", co.header_text) + "</div></section>" +
        '<section class="panel"><h2>Confirmation page</h2><div class="form">' + ta("sf_cf_message", "Custom message", cf.message, 3, "Shown at the top of the confirmation page", 1000) + ta("sf_cf_what_to_bring", "What to bring", cf.what_to_bring, 3, "One item per line", 1500) +
        fld("sf_cf_calendar", "Offer an add-to-calendar file for the event just bought", "check", !!cf.add_to_calendar, { disabled: !can, wide: true }) +
        tx("sf_cf_redirect_url", "Thank-you page address (optional)", cf.redirect_url, "https:// on an allowed host; no query string; the order id is never added", true) +
        fld("sf_cf_redirect_auto", "Go there automatically after a few seconds (a Continue link is always shown first)", "check", !!cf.redirect_auto, { disabled: !can, wide: true }) +
        ta("sf_cf_hosts", "Extra allowed hosts for the thank-you page (one per line)", (cf.redirect_hosts || []).join("\n"), 2, "Already allowed: " + (d.brand_hosts || []).join(", ")) + "</div></section>" +
        '<section class="panel"><h2>Pricing disclosure</h2><div class="form">' + fld("sf_pr_allin", "Show one all-in price (price plus mandatory fees)", "check", pr.all_in_display !== false, { disabled: !can, wide: true, hint: "Required for US sales; the database refuses to turn it off for usd. The order page always shows all-in prices." }) +
        fld("sf_pr_breakdown", "Show the price / fee / tax breakdown wherever prices appear (recorded only; see docs/STOREFRONT-CUTOVER.md)", "check", !!pr.breakdown_everywhere, { disabled: !can, wide: true }) +
        fld("sf_pr_disclose", "Disclose the fee breakdown early in the sale (recorded only)", "check", !!pr.disclose_breakdown, { disabled: !can, wide: true }) +
        ta("sf_pr_text", "Fee disclosure text", pr.fee_disclosure_text, 2, "Shown beside the all-in price line when the pricing section is on", 600) + "</div></section>" +
        '<section class="panel"><h2>Customer opt-in</h2><div class="form">' + ta("sf_oi_checkbox", "Email opt-in checkbox text (the box is never pre-ticked)", oi.checkbox_text, 2, "Replaces \"Email me Audrain Concours news and offers...\"; the Privacy link is kept", 300) +
        ta("sf_oi_sms", "SMS consent text (DRAFT - PENDING COUNSEL)", oi.sms_text, 3, "DRAFT - PENDING COUNSEL REVIEW. Shown only as a preview on demo events (it collects no phone number and nothing sends texts). A real event never shows it until counsel approves this exact wording and both boxes below are ticked. Do not tick them before counsel signs off.", 600) +
        fld("sf_oi_sms_on", "SMS consent switched on", "check", !!oi.sms_enabled, { disabled: !can, wide: true }) +
        fld("sf_oi_sms_ok", "Counsel has approved this exact wording", "check", !!oi.sms_counsel_approved, { disabled: !can, wide: true, hint: "Editing the wording clears this box. SMS text is exposed to the public RPC only when both boxes are ticked." }) + "</div></section>" +
        '<section class="panel"><div class="head"><div><h2>Custom checkout questions</h2><div class="muted">Answers are saved on the order after payment and shown in the order detail. Do not ask for card, health or government-id data.</div></div>' +
        (can ? '<div class="btns"><button type="button" class="btn sm" id="sfAddQ">Add question</button></div>' : "") + '</div><div class="tablewrap"><table><thead><tr><th scope="col">Question</th><th scope="col">Type</th><th scope="col">Asked for</th><th scope="col">Required</th><th scope="col">State</th><th scope="col" class="num">Answers</th><th scope="col">Actions</th></tr></thead><tbody id="sfQBody">' + sfQRows(d) + "</tbody></table></div></section>" +
        '<p class="hint">Guest order lookup (switch above) returns a masked summary for an exact email + order number, is rate-limited (5 tries per email and 120 per brand per 15 minutes) and sends nothing. Spec: docs/STOREFRONT-CUTOVER.md.</p>' +
        (can ? '<div class="btns"><button type="button" class="btn" id="sfSave">Save storefront settings</button><button type="button" class="btn ghost" id="sfRevert">Revert changes</button></div>' : "") +
        '<p class="hint">Last saved ' + esc(sfDate(s.updated_at)) + "</p></div>";
      void dis;
      on("sfRevert", "click", function () { return VIEWS.storefront(); });
      on("sfSave", "click", function () {
        var out = { enabled: !!v(main, "sf_enabled"), sections: {}, policies: {}, info: { socials: {} }, cobrand: {}, confirmation: {}, pricing: {}, optin: {} };
        SF_SECTIONS.forEach(function (x) { out.sections[x[0]] = !!v(main, "sf_sec_" + x[0]); });
        SF_KINDS.forEach(function (k) { out.policies[k[0]] = $("#sf_pol_" + k[0]).value.trim(); });
        ["about", "email", "phone", "website", "address", "hours", "map_url"].forEach(function (k) { out.info[k] = v(main, "sf_info_" + k); });
        SF_SOCIALS.forEach(function (x) { out.info.socials[x[0]] = v(main, "sf_soc_" + x[0]); });
        ["primary", "accent", "logo_url", "logo_alt", "header_text"].forEach(function (k) { out.cobrand[k] = v(main, "sf_co_" + k); });
        out.confirmation = { message: v(main, "sf_cf_message"), what_to_bring: v(main, "sf_cf_what_to_bring"), add_to_calendar: !!v(main, "sf_cf_calendar"), redirect_url: v(main, "sf_cf_redirect_url"),
          redirect_auto: !!v(main, "sf_cf_redirect_auto"), redirect_hosts: $("#sf_cf_hosts").value.split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean) };
        out.pricing = { all_in_display: !!v(main, "sf_pr_allin"), breakdown_everywhere: !!v(main, "sf_pr_breakdown"), disclose_breakdown: !!v(main, "sf_pr_disclose"), fee_disclosure_text: v(main, "sf_pr_text") };
        out.optin = { checkbox_text: v(main, "sf_oi_checkbox"), sms_text: v(main, "sf_oi_sms"), sms_enabled: !!v(main, "sf_oi_sms_on"), sms_counsel_approved: !!v(main, "sf_oi_sms_ok") };
        if (out.cobrand.primary && !/^#[0-9a-fA-F]{6}$/.test(out.cobrand.primary)) throw new Error("The primary colour must look like #0b1f3a.");
        if (out.cobrand.accent && !/^#[0-9a-fA-F]{6}$/.test(out.cobrand.accent)) throw new Error("The accent colour must look like #dbab1a.");
        if (out.confirmation.redirect_url && !/^https:\/\//i.test(out.confirmation.redirect_url)) throw new Error("The thank-you page address must start with https://.");
        return sfRpc("admin_save_storefront", { p_app: APP, p: out }).then(function () { toast("Storefront settings saved"); return VIEWS.storefront(); });
      });
      on("sfAddQ", "click", function () {
        return sfQuestionDialog(d).then(function (q) { if (!q) return; return sfRpc("admin_save_checkout_question", { p_app: APP, p: q }).then(function () { toast("Question saved"); return VIEWS.storefront(); }); });
      });
      $$("[data-sq-edit]").forEach(function (b) { on(b, "click", function () {
        var q = (d.questions || []).find(function (x) { return x.id === b.dataset.sqEdit; });
        return sfQuestionDialog(d, q).then(function (x) { if (!x) return; return sfRpc("admin_save_checkout_question", { p_app: APP, p: x }).then(function () { toast("Question saved"); return VIEWS.storefront(); }); }); }); });
      $$("[data-sq-del]").forEach(function (b) { on(b, "click", function () {
        var q = (d.questions || []).find(function (x) { return x.id === b.dataset.sqDel; });
        return confirmAction({ title: "Delete question", message: "Delete <b>" + esc(q && q.label) + "</b>? If buyers already answered it, it is hidden instead and the answers are kept.", confirmLabel: "Delete", danger: true, reason: false }).then(function (ok) {
          if (!ok) return; return sfRpc("admin_delete_checkout_question", { p_app: APP, p_id: b.dataset.sqDel }).then(function (r) { toast(r && r.retired ? "Hidden (answers kept)" : "Question deleted"); return VIEWS.storefront(); }); }); }); });
    }).catch(function (e) { main.innerHTML = '<div class="view"><div class="head"><div><h1>Storefront settings</h1></div></div>' + errBlock(e) + "</div>"; });
  };
  /* Checkout answers inside the order detail (called from openOrder; silent when there are none or the caller may not read them). */
  function sfOrderAnswers(orderId) {
    if (!orderId) return;
    return rpc("tix", "admin_order_answers", { p_order: orderId }).then(function (rows) {
      if (!rows || !rows.length) return;
      var box = $("#oDetail section"); if (!box || $("#sfAnswers", box)) return;
      box.insertAdjacentHTML("beforeend", '<div id="sfAnswers"><h3 style="margin:12px 0 6px">Checkout answers</h3><div class="tablewrap"><table><thead><tr><th scope="col">Question</th><th scope="col">Answer</th><th scope="col">Recorded</th></tr></thead><tbody>' +
        rows.map(function (r) { return "<tr><td>" + esc(r.label) + "</td><td>" + esc(r.answer) + "</td><td>" + fmtDT(r.at) + "</td></tr>"; }).join("") + "</tbody></table></div></div>");
    }).catch(function () {});
  }

  // ===================================================================================== Buyer data (backend/35-buyer-data.sql) 2026-11-24
  /* Optional ZIP / phone / address / country capture at checkout, the coverage and geography reports, and the customer data export wizard.
     EVERYTHING IS OFF until an admin turns on the master switch AND the counsel-approved switch; while off the order page is unchanged. This adds
     personal-data collection: read docs/BUYER-DATA-PRIVACY.md before switching anything on. Settings are admin-only in the database. Viewers can open
     the page and run the reports (the database hides small groups from them); the customer export is admin-only in the database and is not drawn for them. */
  RO_NAV.push("buyerdata"); if (RL_GROUPS.indexOf("Customers") < 0) RL_GROUPS.push("Customers");
  ["admin_report_catalog_buyer", "admin_rpt_sales_by_zip", "admin_rpt_buyer_geography", "admin_rpt_buyer_coverage"].forEach(function (k) { RO_RPC[k] = 1; });   // the export is admin-only, so it is NOT in this list
  var BDX_NOT_ON = "Not switched on yet - needs backend/35-buyer-data.sql applied.";
  var BDX_LEVELS = [["off", "Do not ask"], ["optional", "Ask, optional"], ["required", "Ask, required"]];
  var BDX_FIELDS = [["email", "Email"], ["customer_name", "Name"], ["phone", "Phone"], ["address_line1", "Address line 1"], ["address_line2", "Address line 2"], ["city", "City"], ["region", "State / province"],
    ["zip", "ZIP / postal code"], ["country", "Country"], ["ticket_types", "Ticket types"], ["marketing_consent", "Marketing consent"], ["orders", "Orders"], ["lifetime_spend_cents", "Lifetime spend"], ["first_order", "First order"], ["last_order", "Last order"]];
  function bdxRpc(fn, args) { return rpc("tix", fn, args).catch(function (e) { if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(BDX_NOT_ON); n.notOn = true; throw n; } throw e; }); }
  function bdxPct(v) { return v == null ? "-" : (Number(v) * 100).toFixed(1) + "%"; }
  VIEWS.buyerdata = function () {
    return Promise.all([bdxRpc("admin_buyer_data", { p_app: APP }).catch(function (e) { if (e.notOn) throw e; return { denied: e }; }),
      bdxRpc("admin_rpt_buyer_coverage", { p_app: APP, p_filters: {} }), bdxRpc("admin_rpt_buyer_geography", { p_app: APP, p_filters: {} })]).then(function (r) {
      var d = r[0], cov = r[1], geo = r[2], can = !!d && !d.denied && d.can_edit !== false, s = (d && d.settings) || {}, t = cov.totals || {}, maxPct = 0;
      (geo.rows || []).forEach(function (x) { if (x.pct_of_total > maxPct) maxPct = x.pct_of_total; });
      function lvl(id, label, val) { return fld(id, label, "select", val || "off", { options: BDX_LEVELS, disabled: !can }); }
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Buyer data</h1><div class="muted">Optional ZIP, phone, address and country at checkout, buyer location reports, and the customer data export</div></div></div>' +
        '<div class="notice" role="status"><b>This collects personal data.</b> It is <b>off</b> until an admin switches on both the master switch and the counsel-approved switch, and the order page is unchanged while it is off. ' +
        "The ZIP / phone notice wording currently stored is a <b>DRAFT - PENDING COUNSEL REVIEW</b> proposal (ZIP and phone optional); the counsel-approved switch stays off until counsel signs off. " + "Asking never blocks a payment on the server; a required field is checked on the order page before payment, like the custom questions. Have counsel review the notice wording and the retention rows first (docs/BUYER-DATA-PRIVACY.md). Nothing here sends email.</div>" +
        (d && !d.denied ? '<section class="panel"><h2>What the order page asks</h2><p>' + (d.live ? pill("Live on the order page", "ok") : pill("Not live", "")) + ' <span class="hint">' + n0(d.stored_orders) + " of " + n0(d.paid_orders) + " paid or comp orders have buyer data stored.</span></p>" +
          '<div class="form">' + fld("bdx_enabled", "Master switch: let the order page ask for buyer data", "check", !!s.enabled, { disabled: !can, wide: true }) +
          fld("bdx_approved", "Counsel has approved these fields and this notice wording", "check", !!s.counsel_approved, { disabled: !can, wide: true, hint: "Changing a field or the notice withdraws this approval. Nothing is asked until both switches are on." }) +
          lvl("bdx_zip", "ZIP / postal code", s.zip) + lvl("bdx_phone", "Phone number", s.phone) + lvl("bdx_address", "Mailing address (needs ZIP)", s.address) + lvl("bdx_country", "Country", s.country) +
          fld("bdx_min", "Smallest group a view-only login may see in a report (orders)", "number", s.min_cell == null ? 5 : s.min_cell, { disabled: !can, attrs: ' min="3" max="100" step="1"', hint: "3 to 100; smaller groups are combined" }) +
          fld("bdx_notice", "Notice shown above the fields (why you ask, how it is used)", "textarea", s.notice || "", { disabled: !can, wide: true, attrs: ' rows="3" maxlength="300"', hint: "Plain text, up to 300 characters. Placeholder wording is not counsel-approved." }) + "</div>" +
          (can ? '<div class="btns"><button type="button" class="btn" id="bdxSave">Save buyer data settings</button><button type="button" class="btn ghost" id="bdxRevert">Revert changes</button></div>' : "") +
          '<p class="hint">Last saved ' + esc(s.updated_at ? fmtDT(s.updated_at) : "never") + "</p></section>" :
          '<section class="panel"><h2>What the order page asks</h2><p class="muted">Only admins can see or change these settings.</p></section>') +
        '<section class="panel"><h2>Coverage</h2><div class="grid tiles" style="margin:10px 0">' + tile("Paid orders in range", n0(t.orders)) + tile("With ZIP", bdxPct(t.pct_zip), n0(t.with_zip) + " orders") + tile("With phone", bdxPct(t.pct_phone), n0(t.with_phone) + " orders") +
        tile("With address", bdxPct(t.pct_address), n0(t.with_address) + " orders") + tile("With country", bdxPct(t.pct_country), n0(t.with_country) + " orders") + "</div><p class=\"hint\">" + esc(cov.note || "") + "</p></section>" +
        '<section class="panel"><h2>Where buyers are</h2><p class="hint">' + esc(geo.note || "") + '</p><div class="tablewrap"><table><caption class="sr">Buyer geography</caption><thead><tr><th scope="col">Country</th><th scope="col">State / province</th><th scope="col" class="num">Orders</th><th scope="col" class="num">Net tickets</th><th scope="col">Share</th></tr></thead><tbody>' +
        ((geo.rows || []).length ? geo.rows.slice(0, 40).map(function (x) {
          var w = maxPct > 0 && x.pct_of_total != null ? Math.max(1, Math.round(x.pct_of_total / maxPct * 100)) : 0;
          return "<tr><td>" + esc(x.country) + "</td><td>" + esc(x.state) + '</td><td class="num">' + n0(x.orders) + '</td><td class="num">' + n0(x.net_tickets) + '</td><td><span class="bdx-bar" style="display:inline-block;height:10px;border-radius:3px;background:var(--gold,#c9a227);width:' + w + 'px;max-width:160px" aria-hidden="true"></span> ' + esc(bdxPct(x.pct_of_total)) + "</td></tr>"; }).join("") : emptyRow(5, "No orders in range.")) +
        '</tbody></table></div><div class="btns"><button type="button" class="btn ghost" id="bdxLib">Open the Reports library (Customers group)</button></div></section>' +
        '<section class="panel" id="bdxExport"><h2>Customer data export</h2><p class="hint">One row per customer. Pick the columns and filters, preview, then download the CSV. Every export is written to the audit log (columns and filters, never the values). ' + "Admin only. The file holds real names, emails, phones and addresses: keep it in the shared folder only, and mail only people whose marketing consent is \"consented\"." + '</p>' +
        '<fieldset class="form" style="border:0;padding:0"><legend class="sr">Columns to include</legend>' + BDX_FIELDS.map(function (f) { return fld("bdx_f_" + f[0], f[1], "check", true); }).join("") + "</fieldset>" +
        '<div class="form">' + fld("bdx_consent", "Marketing consent", "select", "", { options: [["", "Any"], ["consented", "Consented"], ["none", "No consent on file"], ["unsubscribed", "Unsubscribed"]] }) +
        fld("bdx_minord", "At least this many orders", "text", "", { attrs: ' inputmode="numeric"' }) + fld("bdx_country_f", "Country code (for example US)", "text", "", { attrs: ' maxlength="2"' }) + fld("bdx_zipp", "ZIP starts with", "text", "", { attrs: ' maxlength="5"' }) +
        fld("bdx_withphone", "Only customers with a phone number", "check", false) + fld("bdx_withaddr", "Only customers with a mailing address", "check", false) + "</div>" +
        '<div class="btns"><button type="button" class="btn ghost" id="bdxPreview">Preview 5 rows</button><button type="button" class="btn" id="bdxCsv">Download CSV</button></div><p class="hint" id="bdxNote" role="status"></p><div id="bdxOut"></div></section></div>';
      if (isRO()) { var bdxe = $("#bdxExport"); if (bdxe) bdxe.innerHTML = '<h2>Customer data export</h2><p class="muted">The customer export is for admins only.</p>'; }
      on("bdxLib", "click", function () { return go("reportlib"); });
      on("bdxRevert", "click", function () { return VIEWS.buyerdata(); });
      on("bdxSave", "click", function () {
        var out = { enabled: !!v(main, "bdx_enabled"), counsel_approved: !!v(main, "bdx_approved"), zip: v(main, "bdx_zip"), phone: v(main, "bdx_phone"), address: v(main, "bdx_address"), country: v(main, "bdx_country"),
          min_cell: Number(v(main, "bdx_min") || 5), notice: v(main, "bdx_notice") };
        if (!isInt(String(out.min_cell), 3, 100)) throw new Error("The smallest group must be a whole number from 3 to 100.");
        if (out.address !== "off" && out.zip === "off") throw new Error("Asking for an address needs the ZIP / postal code switched on too.");
        return bdxRpc("admin_save_buyer_data", { p_app: APP, p: out }).then(function () { toast("Buyer data settings saved"); return VIEWS.buyerdata(); });
      });
      function exportArgs(limit) {
        var fields = BDX_FIELDS.filter(function (f) { return v(main, "bdx_f_" + f[0]); }).map(function (f) { return f[0]; });
        if (!fields.length) throw new Error("Tick at least one column.");
        var f = { limit: limit }, c = v(main, "bdx_consent"), m = v(main, "bdx_minord"), co = v(main, "bdx_country_f").toUpperCase(), z = v(main, "bdx_zipp");
        if (c) f.consent = c; if (m) { if (!isInt(m, 0, 9999)) throw new Error("At least this many orders must be a whole number."); f.min_orders = Number(m); }
        if (co) f.country = co; if (z) f.zip_prefix = z; if (v(main, "bdx_withphone")) f.with_phone = true; if (v(main, "bdx_withaddr")) f.with_address = true;
        return { p_app: APP, p_fields: fields, p_filters: f };
      }
      on("bdxPreview", "click", function () {
        var a = exportArgs(5); $("#bdxNote").textContent = "Building the preview...";
        return bdxRpc("admin_customer_export", a).then(function (res) {
          $("#bdxNote").textContent = n0(res.row_count) + " row" + (res.row_count === 1 ? "" : "s") + " shown. " + (res.note || "");
          $("#bdxOut").innerHTML = '<div class="tablewrap"><table><caption class="sr">Customer export preview</caption><thead><tr>' + res.columns.map(function (c) { return '<th scope="col">' + esc(c.label) + "</th>"; }).join("") + "</tr></thead><tbody>" +
            (res.rows.length ? res.rows.map(function (x) { return "<tr>" + res.columns.map(function (c) { var val = x[c.key]; return "<td>" + esc(c.type === "money" ? (val == null ? "" : money(val)) : c.type === "datetime" ? (val ? fmtDT(val) : "") : val == null ? "" : val) + "</td>"; }).join("") + "</tr>"; }).join("") : emptyRow(res.columns.length, "No customers match.")) + "</tbody></table></div>";
        }).catch(function (e) { $("#bdxNote").textContent = ""; $("#bdxOut").innerHTML = errBlock(e); });
      });
      on("bdxCsv", "click", function () {
        var a = exportArgs(50000);
        return bdxRpc("admin_customer_export", a).then(function (res) {
          download("concours-customers-" + todayStr() + ".csv", toCSV(res.columns.map(function (c) { return c.type === "money" ? [c.label, c.key, "$"] : [c.label, c.key]; }), res.rows));
          toast(n0(res.row_count) + " customer(s) exported. Contains personal data: keep it in the shared folder.");
        }).catch(function (e) { $("#bdxOut").innerHTML = errBlock(e); });
      });
      if (isRO()) roSweep();
    }).catch(function (e) { main.innerHTML = '<div class="view"><div class="head"><div><h1>Buyer data</h1></div></div>' + errBlock(e) + "</div>"; });
  };

  // ---------------------------------------------------------------------------- Pricing rules (backend/20-pricing-engine.sql)
  /* Fee and tax rules, rounding, discount order and a side-by-side calculator. The engine (tix.price_order) is NOT used by checkout yet:
     "Today" in the calculator is the real tix.create_order run in a rolled-back sub-transaction, so nothing is ever written. */
  var PR_MODELS = [["flat_per_ticket", "Flat per ticket"], ["percent", "Percent of price"], ["percent_plus_flat", "Percent plus flat"], ["flat_per_order", "Flat per order"]];
  function prScope(r, d) {
    if (r.scope === "event") { var e = (d.events || []).find(function (x) { return x.id === r.event_id; }); return "Event: " + (e ? e.title : "?"); }
    if (r.scope === "ticket_type") { var t = (d.ticket_types || []).find(function (x) { return x.id === r.ticket_type_id; }); return "Type: " + (t ? t.event + " - " + t.name : "?"); }
    return "Whole brand";
  }
  function prFeeText(r) {
    var m = r.model, s = m === "flat_per_ticket" ? money(r.flat_cents) + " per ticket" : m === "flat_per_order" ? money(r.flat_cents) + " per order"
      : (r.pct_bp / 100) + "%" + (m === "percent_plus_flat" ? " + " + money(r.flat_cents) : "") + " per ticket";
    if (r.min_cents != null) s += ", min " + money(r.min_cents);
    if (r.cap_cents != null) s += ", max " + money(r.cap_cents);
    return s + (m.indexOf("percent") === 0 ? " of price " + (r.basis === "before_discount" ? "before" : "after") + " discounts" : "");
  }
  function prScopeFields(r, d, p) {
    return fld(p + "scope", "Applies to", "select", r.scope || "brand", { options: [["brand", "Whole brand"], ["event", "One event"], ["ticket_type", "One ticket type"]] }) +
      fld(p + "event", "Event", "select", r.event_id || "", { options: [["", "-"]].concat((d.events || []).map(function (e) { return [e.id, e.title]; })), hint: "Only for the One event scope" }) +
      fld(p + "tt", "Ticket type", "select", r.ticket_type_id || "", { options: [["", "-"]].concat((d.ticket_types || []).map(function (t) { return [t.id, t.event + " - " + t.name]; })), hint: "Only for the One ticket type scope" });
  }
  function prEditFee(r, d) {
    var x = r || { model: "flat_per_ticket", basis: "after_discount", mode: "passthrough", channels: ["app", "web", "door"], active: true, priority: 0, scope: "brand" }, ch = x.channels || [];
    return openDialog({ title: r ? "Edit fee rule" : "New fee rule", wide: true,
      body: '<div class="form">' + fld("pf_label", "Label", "text", x.label, { required: true, hint: "Shown to staff, e.g. Online service fee" }) + prScopeFields(x, d, "pf_") +
        fld("pf_model", "Fee model", "select", x.model, { options: PR_MODELS }) +
        fld("pf_flat", "Flat amount ($)", "text", dollars(x.flat_cents || 0), { attrs: ' inputmode="decimal"', hint: "Per ticket or per order, by the model" }) +
        fld("pf_pct", "Percent of price", "text", x.pct_bp ? String(x.pct_bp / 100) : "", { attrs: ' inputmode="decimal"', hint: "e.g. 10 for 10%. Percent models only" }) +
        fld("pf_min", "Minimum per ticket ($)", "text", x.min_cents == null ? "" : dollars(x.min_cents), { attrs: ' inputmode="decimal"', hint: "Blank for none" }) +
        fld("pf_cap", "Maximum per ticket ($)", "text", x.cap_cents == null ? "" : dollars(x.cap_cents), { attrs: ' inputmode="decimal"', hint: "Blank for none. 10% max $4 is the Etix style" }) +
        fld("pf_basis", "Percent is taken on", "select", x.basis, { options: [["after_discount", "Price after discounts"], ["before_discount", "Price before discounts"]] }) +
        fld("pf_mode", "Who pays", "select", x.mode, { options: [["passthrough", "Buyer (added to the total)"], ["absorbed", "Seller absorbs (not charged to the buyer)"]] }) +
        fld("pf_prio", "Priority", "number", x.priority || 0, { attrs: ' step="1"', hint: "Higher wins between rules of the same scope" }) +
        fld("pf_allin", "All-in display (fold this fee into the shown price)", "check", x.all_in_display) + fld("pf_waive", "No fee on a line that is $0 after discounts (comps)", "check", x.waive_when_free) +
        fld("pf_active", "Active", "check", x.active) +
        '<fieldset class="wide" style="border:1px solid var(--line);border-radius:8px;padding:10px"><legend class="lbl">Channels</legend>' + [["app", "App"], ["web", "Web"], ["door", "Box office"]].map(function (c) {
          return '<label class="check"><input type="checkbox" name="pf_ch" value="' + c[0] + '"' + (ch.indexOf(c[0]) >= 0 ? " checked" : "") + "> " + c[1] + "</label>"; }).join("") + "</fieldset></div>",
      buttons: [{ label: "Save fee rule", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) {
        if (!v(b, "pf_label")) return "Give the rule a label.";
        var sc = v(b, "pf_scope"); if (sc === "event" && !v(b, "pf_event")) return "Pick the event."; if (sc === "ticket_type" && !v(b, "pf_tt")) return "Pick the ticket type.";
        var f = toCents(v(b, "pf_flat") || "0"); if (isNaN(f) || f < 0) return "Enter the flat amount in dollars.";
        var m = v(b, "pf_model"), pc = Number(v(b, "pf_pct") || 0); if (m.indexOf("percent") === 0 && !(pc > 0 && pc <= 100)) return "Enter a percent between 0 and 100.";
        if ($$("input[name=pf_ch]:checked", b).length === 0) return "Tick at least one channel.";
      },
      collect: function (b) {
        var m = v(b, "pf_model"), sc = v(b, "pf_scope"), o = { label: v(b, "pf_label"), scope: sc, event_id: sc === "event" ? v(b, "pf_event") : null, ticket_type_id: sc === "ticket_type" ? v(b, "pf_tt") : null,
          model: m, flat_cents: toCents(v(b, "pf_flat") || "0"), pct_bp: m.indexOf("percent") === 0 ? Math.round(Number(v(b, "pf_pct")) * 100) : 0,
          min_cents: v(b, "pf_min") === "" ? null : toCents(v(b, "pf_min")), cap_cents: v(b, "pf_cap") === "" ? null : toCents(v(b, "pf_cap")),
          basis: v(b, "pf_basis"), mode: v(b, "pf_mode"), priority: Number(v(b, "pf_prio") || 0), all_in_display: v(b, "pf_allin"), waive_when_free: v(b, "pf_waive"),
          active: v(b, "pf_active"), channels: $$("input[name=pf_ch]:checked", b).map(function (i) { return i.value; }) };
        if (r) o.id = r.id;
        return o;
      } });
  }
  function prEditTax(r, d) {
    var x = r || { scope: "brand", rate_bp: 0, active: true, priority: 0, exempt_kinds: [] }, ek = x.exempt_kinds || [], kinds = ["ticket", "addon", "parking", "admission", "membership", "merch"];
    return openDialog({ title: r ? "Edit tax rule" : "New tax rule", wide: true,
      body: '<div class="form">' + fld("px_label", "Label", "text", x.label, { required: true, hint: "e.g. RI sales tax" }) + prScopeFields(x, d, "px_") +
        fld("px_rate", "Tax rate (%)", "text", String((x.rate_bp || 0) / 100), { attrs: ' inputmode="decimal"', hint: "7 for 7%. Replaces the ticket type's own rate while this rule is active" }) +
        fld("px_prio", "Priority", "number", x.priority || 0, { attrs: ' step="1"' }) +
        fld("px_fees", "Tax the per-ticket fees too", "check", x.tax_on_fees) + fld("px_exb", "A tax-exempt buyer pays no tax", "check", x.exempt_buyer_allowed) + fld("px_active", "Active", "check", x.active) +
        '<fieldset class="wide" style="border:1px solid var(--line);border-radius:8px;padding:10px"><legend class="lbl">Ticket kinds that are not taxed</legend>' + kinds.map(function (k) {
          return '<label class="check"><input type="checkbox" name="px_ek" value="' + k + '"' + (ek.indexOf(k) >= 0 ? " checked" : "") + "> " + k + "</label>"; }).join("") + "</fieldset></div>",
      buttons: [{ label: "Save tax rule", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) {
        if (!v(b, "px_label")) return "Give the rule a label.";
        var rt = Number(v(b, "px_rate")); if (!(rt >= 0 && rt <= 50)) return "Tax rate must be between 0 and 50 percent.";
        var sc = v(b, "px_scope"); if (sc === "event" && !v(b, "px_event")) return "Pick the event."; if (sc === "ticket_type" && !v(b, "px_tt")) return "Pick the ticket type.";
      },
      collect: function (b) {
        var sc = v(b, "px_scope"), o = { label: v(b, "px_label"), scope: sc, event_id: sc === "event" ? v(b, "px_event") : null, ticket_type_id: sc === "ticket_type" ? v(b, "px_tt") : null,
          rate_bp: Math.round(Number(v(b, "px_rate")) * 100), priority: Number(v(b, "px_prio") || 0), tax_on_fees: v(b, "px_fees"), exempt_buyer_allowed: v(b, "px_exb"), active: v(b, "px_active"),
          exempt_kinds: $$("input[name=px_ek]:checked", b).map(function (i) { return i.value; }) };
        if (r) o.id = r.id;
        return o;
      } });
  }
  function prSaveRule(kind, rule) {
    return confirmAction({ title: "Save " + kind + " rule?", confirmLabel: "Save rule",
      message: "<b>" + esc(rule.label) + "</b> is saved as a draft rule. Checkout does not read pricing rules yet (the pricing_engine_v2 flag is off), so no buyer is charged differently until the cutover is approved." }).then(function (reason) {
      if (reason === null) return null;
      return rpc("tix", "admin_pricing_save_rule", { p_app: APP, p_kind: kind, p_rule: Object.assign({}, rule, { _reason: reason }) }).then(function () { toast("Rule saved"); return VIEWS.pricing(); });
    });
  }
  function prSide(label, o, err) {
    if (!o) return '<div class="notice warn"><b>' + esc(label) + ":</b> " + esc(err || "no result") + "</div>";
    return '<table><thead><tr><th scope="col">' + esc(label) + '</th><th scope="col" class="num">Amount</th></tr></thead><tbody>' + [["Subtotal", "subtotal_cents"], ["Discount", "discount_cents"], ["Tax", "tax_cents"], ["Fees", "fees_cents"], ["Total", "total_cents"]].map(function (r) {
      return "<tr><td>" + r[0] + '</td><td class="num">' + money(o[r[1]] || 0) + "</td></tr>"; }).join("") + "</tbody></table>";
  }
  VIEWS.pricing = function () {
    return rpc("tix", "admin_pricing_rules", { p_app: APP }).then(function (d) {
      var can = d.can_edit !== false, st = d.settings || {}, flagOn = !!(d.flags && d.flags.pricing_engine_v2);
      var feeRows = d.fee_rules || [], taxRows = d.tax_rules || [], types = d.ticket_types || [];
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Pricing rules</h1><div class="muted">Fee, tax, rounding and discount rules, and a calculator to compare the new engine with today\'s checkout</div></div></div>' +
        '<div class="notice" role="status"><b>Draft for finance review.</b> Checkout and the box office still use the fee and tax saved on each ticket type. Rules here are read only by this page\'s calculator until the cutover is approved (docs/PRICING-ENGINE-CUTOVER.md). <b>Nothing on this page charges a buyer or writes an order.</b></div>' +
        '<section class="panel"><h2>Engine switch</h2><p>Flag <code>pricing_engine_v2</code>: ' + (flagOn ? pill("On", "ok") : pill("Off")) + ' <span class="hint">Checkout does not read this flag yet, so either position changes nothing today.</span></p>' +
        (can ? '<div class="btns"><button type="button" class="btn ghost" id="prFlag">' + (flagOn ? "Turn flag off" : "Turn flag on") + "</button></div>" : "") + "</section>" +
        '<section class="panel"><h2>Rounding and discounts</h2><div class="form">' +
        fld("ps_round", "Rounding", "select", st.rounding || "half_up", { disabled: !can, options: [["half_up", "Half up (today)"], ["half_even", "Half even (banker's)"], ["floor", "Always down"], ["ceil", "Always up"]] }) +
        fld("ps_level", "Tax rounded", "select", st.tax_rounding_level || "line", { disabled: !can, options: [["line", "Per ticket line (today)"], ["order", "Once on the whole order"]] }) +
        fld("ps_order", "Discount order", "select", (st.discount_order || ["promo", "seller", "comp"]).join(","), { disabled: !can, options: [["promo,seller,comp", "Promo, then seller, then comp (default)"], ["promo,comp,seller", "Promo, comp, seller"], ["seller,promo,comp", "Seller, promo, comp"], ["seller,comp,promo", "Seller, comp, promo"], ["comp,promo,seller", "Comp, promo, seller"], ["comp,seller,promo", "Comp, seller, promo"]] }) +
        "</div>" + (can ? '<div class="btns" style="margin-top:12px"><button type="button" class="btn" id="prSettings">Save rounding and discount order</button></div>' : "") + "</section>" +
        '<section class="panel"><div class="head"><h2>Fee rules</h2>' + (can ? '<button type="button" class="btn ghost" id="prNewFee">New fee rule</button>' : "") + "</div>" +
        '<p class="hint">With no active rule for a ticket the engine uses that ticket type\'s own fee (today\'s behaviour). The most specific rule wins: ticket type, then event, then brand.</p>' +
        table([["Rule", function (r) { return esc(r.label) + (r.active ? "" : " " + pill("Off")); }], ["Applies to", function (r) { return esc(prScope(r, d)); }], ["Fee", function (r) { return esc(prFeeText(r)); }],
          ["Who pays", function (r) { return r.mode === "absorbed" ? "Seller" : "Buyer"; }], ["Channels", function (r) { return esc((r.channels || []).join(", ")); }],
          ["", function (r) { return can ? '<button type="button" class="btn ghost sm" data-fee="' + esc(r.id) + '">Edit</button> <button type="button" class="btn ghost sm" data-delfee="' + esc(r.id) + '">Delete</button>' : ""; }]], feeRows, "No fee rules. Ticket types use their own fee.") + "</section>" +
        '<section class="panel"><div class="head"><h2>Tax rules</h2>' + (can ? '<button type="button" class="btn ghost" id="prNewTax">New tax rule</button>' : "") + "</div>" +
        table([["Rule", function (r) { return esc(r.label) + (r.active ? "" : " " + pill("Off")); }], ["Applies to", function (r) { return esc(prScope(r, d)); }], ["Rate", function (r) { return (r.rate_bp / 100) + "%"; }],
          ["Details", function (r) { return esc([r.tax_on_fees ? "taxes fees" : "", (r.exempt_kinds || []).length ? "exempt: " + r.exempt_kinds.join("/") : "", r.exempt_buyer_allowed ? "exempt buyers" : ""].filter(Boolean).join("; ") || "-"); }],
          ["", function (r) { return can ? '<button type="button" class="btn ghost sm" data-tax="' + esc(r.id) + '">Edit</button> <button type="button" class="btn ghost sm" data-deltax="' + esc(r.id) + '">Delete</button>' : ""; }]], taxRows, "No tax rules. Ticket types use their own tax rate.") + "</section>" +
        '<section class="panel" aria-labelledby="hCalc"><h2 id="hCalc">Calculator: engine and today, side by side</h2><p class="hint">Pick quantities. "Today" runs the real checkout pricing in a rolled-back test (or the box office practice mode), so nothing is saved. A ticket that is not on sale, sold out, or above its limit is refused by today\'s checkout and says so.</p>' +
        '<div class="form">' + fld("pc_chan", "Channel", "select", "web", { options: [["web", "Web or app checkout"], ["door", "Box office"]] }) + fld("pc_promo", "Promo code", "text", "", { hint: "Blank for none" }) +
        fld("pc_sell", "Seller discount (%)", "number", "", { attrs: ' min="0" max="100" step="1"', hint: "Engine only (checkout has no seller discount today)" }) + fld("pc_comp", "Comp every line", "check", false, { hint: "Engine only" }) + fld("pc_exempt", "Tax-exempt buyer", "check", false, { hint: "Engine only" }) + "</div>" +
        '<div class="tablewrap"><table><thead><tr><th scope="col">Ticket type</th><th scope="col" class="num">Price</th><th scope="col" class="num">Fee</th><th scope="col" class="num">Tax</th><th scope="col" class="num">Qty</th></tr></thead><tbody>' +
        types.map(function (t, i) { return "<tr><td>" + esc(t.event + " - " + t.name) + '</td><td class="num">' + money(t.price_cents) + '</td><td class="num">' + money(t.fee_cents) + '</td><td class="num">' + (t.tax_rate_bp / 100) + '%</td><td class="num"><label class="sr" for="pq_' + i + '">Quantity for ' + esc(t.name) + '</label><input type="number" id="pq_' + i + '" min="0" max="50" step="1" value="0" style="width:70px"></td></tr>'; }).join("") + "</tbody></table></div>" +
        '<div class="btns" style="margin-top:12px"><button type="button" class="btn" id="prCalc">Calculate</button></div><div id="prOut" aria-live="polite"></div></section></div>';
      var byId = function (arr, id) { return arr.find(function (x) { return x.id === id; }); };
      if (can) {
        on("prFlag", "click", function () { return confirmAction({ title: "Turn pricing_engine_v2 " + (flagOn ? "off" : "on") + "?", confirmLabel: "Yes, change the flag",
          message: "Checkout does not read this flag yet, so nothing changes for buyers. The change is recorded in the audit log." }).then(function (reason) { if (reason === null) return;
          return rpc("tix", "admin_pricing_set_flag", { p_app: APP, p_flag: "pricing_engine_v2", p_enabled: !flagOn }).then(function () { toast("Flag updated"); return VIEWS.pricing(); }); }); });
        on("prSettings", "click", function () { return rpc("tix", "admin_pricing_save_settings", { p_app: APP, p: { rounding: v(main, "ps_round"), tax_rounding_level: v(main, "ps_level"), discount_order: v(main, "ps_order").split(",") } })
          .then(function () { toast("Saved"); return VIEWS.pricing(); }); });
        on("prNewFee", "click", function () { return prEditFee(null, d).then(function (x) { return x && prSaveRule("fee", x); }); });
        on("prNewTax", "click", function () { return prEditTax(null, d).then(function (x) { return x && prSaveRule("tax", x); }); });
        $$("[data-fee]").forEach(function (b) { on(b, "click", function () { return prEditFee(byId(feeRows, b.dataset.fee), d).then(function (x) { return x && prSaveRule("fee", x); }); }); });
        $$("[data-tax]").forEach(function (b) { on(b, "click", function () { return prEditTax(byId(taxRows, b.dataset.tax), d).then(function (x) { return x && prSaveRule("tax", x); }); }); });
        [["data-delfee", "fee", feeRows], ["data-deltax", "tax", taxRows]].forEach(function (k) {
          $$("[" + k[0] + "]").forEach(function (b) {
            on(b, "click", function () {
              var r = byId(k[2], b.getAttribute(k[0]));
              return confirmAction({ title: "Delete this rule?", danger: true, confirmLabel: "Delete rule", message: "Delete <b>" + esc(r.label) + "</b>. Tickets go back to the fee and tax saved on the ticket type." }).then(function (reason) {
                if (reason === null) return;
                return rpc("tix", "admin_pricing_delete_rule", { p_app: APP, p_kind: k[1], p_id: r.id }).then(function () { toast("Rule deleted"); return VIEWS.pricing(); });
              });
            });
          });
        });
      }
      on("prCalc", "click", function () {
        var items = [];
        types.forEach(function (t, i) { var q = Number($("#pq_" + i).value || 0); if (q > 0) items.push({ ticket_type_id: t.id, qty: q }); });
        if (!items.length) throw new Error("Enter a quantity for at least one ticket type.");
        var opt = {}, sp = Number(v(main, "pc_sell") || 0);
        if (sp > 0) opt.seller_discount = { pct_off: sp };
        if (v(main, "pc_comp")) opt.comp = true;
        if (v(main, "pc_exempt")) opt.tax_exempt = true;
        return rpc("tix", "admin_pricing_calc", { p_app: APP, p_items: items, p_promo: v(main, "pc_promo") || null, p_channel: v(main, "pc_chan"), p_options: opt }).then(function (r) {
          var lines = (r.engine && r.engine.lines) || [];
          $("#prOut").innerHTML = "<p>" + (r.match === true ? pill("Match", "ok") : r.match === false ? pill("Different", "bad") : pill("Not comparable")) + ' <span class="hint">' + esc(r.note || "") + "</span></p>" +
            '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px"><div class="tablewrap">' + prSide("Engine (new)", r.engine, r.engine_error) + '</div><div class="tablewrap">' + prSide("Today (checkout)", r.today, r.today_error) + "</div></div>" +
            (r.differences && r.differences.length ? '<div class="notice warn">' + r.differences.map(function (x) { return esc(x.field) + ": today " + money(x.today) + ", engine " + money(x.engine); }).join("<br>") + "</div>" : "") +
            (lines.length ? "<h3>Engine line items</h3>" + table([["Ticket", function (l) { return esc(l.name); }], ["Qty", function (l) { return l.qty; }, 1], ["Unit", function (l) { return money(l.unit_cents); }, 1], ["Discount", function (l) { return money(l.discount_cents); }, 1],
              ["Fee", function (l) { return money(l.fee_line_cents) + (l.fee_absorbed_cents ? " (+" + money(l.fee_absorbed_cents) + " absorbed)" : ""); }, 1], ["Tax", function (l) { return money(l.tax_cents); }, 1], ["Source", function (l) { return esc(l.fee_source + "; " + l.tax_source); }]], lines) : "") +
            (r.engine ? '<p class="hint">Absorbed fees (seller cost): ' + money(r.engine.absorbed_fees_cents) + ". All-in display: " + (r.engine.all_in_display ? "yes" : "no") + ". Rounding: " + esc(r.engine.rounding.mode + ", tax " + r.engine.rounding.tax_level) + ".</p>" : "");
        });
      });
    }).catch(function (e) { main.innerHTML = '<div class="view"><div class="head"><div><h1>Pricing rules</h1></div></div>' + errBlock(e) + "</div>"; });
  };

  // ---------------------------------------------------------------------------- Email templates
  VIEWS.templates = function () {
    return rpc("tix", "admin_email_templates", { p_app: APP }).then(function (tpls) {
      var cur = store.get("adm.tplKey", "confirmation");
      if (!tpls.some(function (t) { return t.key === cur; })) cur = tpls.length ? tpls[0].key : "";
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Email templates</h1><div class="muted">Wording for confirmation, comp and reminder emails</div></div><button type="button" class="btn" id="tpNew">New template</button></div>' +
        '<div class="notice" role="status">Templates are stored here and can be previewed with sample values. <b>No email is sent from this page.</b> Merge fields in double braces are replaced when a message is built; unknown fields are left as written.</div>' +
        '<div class="grid two"><section class="panel" aria-labelledby="tpH"><h2 id="tpH">Edit</h2><div class="form">' +
        fld("tp_key", "Template", "select", cur, { options: tpls.map(function (t) { return [t.key, t.name + " (" + t.key + ")"]; }) }) + fld("tp_name", "Name", "text", "") + fld("tp_sub", "Subject", "text", "", { wide: true }) +
        fld("tp_body", "Body (HTML)", "textarea", "", { wide: true, attrs: ' rows="12"' }) + "</div>" +
        '<p class="hint">Click a field to insert it at the cursor:</p><div class="btns" id="tpChips">' + MERGE_FIELDS.map(function (m) { return '<button type="button" class="btn ghost sm mono" data-m="' + m + '">{{' + m + "}}</button>"; }).join("") + "</div>" +
        '<div class="btns" style="margin-top:12px"><button type="button" class="btn" id="tpSave">Save template</button><button type="button" class="btn ghost" id="tpRevert">Revert changes</button></div></section>' +
        '<section class="panel" aria-labelledby="tpP"><h2 id="tpP">Preview (sample values)</h2><p class="hint" id="tpSubj"></p><div id="tpFrame"></div><p class="hint" id="tpUnf"></p></section></div></div>';
      function sel1() { return tpls.find(function (t) { return t.key === $("#tp_key").value; }); }
      function fill() { var t = sel1(); if (!t) return; store.set("adm.tplKey", t.key); $("#tp_name").value = t.name; $("#tp_sub").value = t.subject; $("#tp_body").value = t.body_html; preview(); }
      var timer = null;
      function preview() {
        clearTimeout(timer);
        timer = setTimeout(function () {
          rpc("tix", "admin_preview_email_template", { p_app: APP, p_key: $("#tp_key").value, p_vars: SAMPLE_VARS, p_subject: $("#tp_sub").value || " ", p_body_html: $("#tp_body").value || " " }).then(function (p) {
            $("#tpSubj").innerHTML = "<b>Subject:</b> " + esc(p.subject); $("#tpFrame").innerHTML = previewFrame(p.body_html);
            $("#tpUnf").textContent = p.unfilled.length ? "Not filled in this preview: " + p.unfilled.join(", ") : "";
          }).catch(function (e) { $("#tpFrame").innerHTML = errBlock(e); });
        }, 250);
      }
      $("#tp_key").addEventListener("change", fill); $("#tp_sub").addEventListener("input", preview); $("#tp_body").addEventListener("input", preview);
      $$("#tpChips [data-m]").forEach(function (b) { b.addEventListener("click", function () {
        var ta = $("#tp_body"), tok = "{{" + b.dataset.m + "}}", s = ta.selectionStart == null ? ta.value.length : ta.selectionStart, e = ta.selectionEnd == null ? s : ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + tok + ta.value.slice(e); ta.focus(); ta.selectionStart = ta.selectionEnd = s + tok.length; preview(); }); });
      on("tpRevert", "click", function () { fill(); toast("Reverted to the saved text"); });
      on("tpSave", "click", function () {
        if ($("#tp_sub").value.trim().length < 3 || $("#tp_body").value.trim().length < 10) throw new Error("A template needs a subject and a body.");
        return rpc("tix", "admin_save_email_template", { p_app: APP, p_template: { key: $("#tp_key").value, name: $("#tp_name").value, subject: $("#tp_sub").value, body_html: $("#tp_body").value } }).then(function () { toast("Template saved"); return VIEWS.templates(); });
      });
      on("tpNew", "click", function () {
        return openDialog({ title: "New template", body: '<div class="form">' + fld("n_key", "Key", "text", "", { required: true, hint: "a-z, 0-9 and _ (for example: parking_info)" }) + fld("n_name", "Name", "text", "", { required: true }) + "</div>",
          buttons: [{ label: "Create", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          validate: function (b) { if (!/^[a-z][a-z0-9_]{1,40}$/.test(v(b, "n_key"))) return "The key needs 2 or more characters: a-z, 0-9 and _, starting with a letter."; if (tpls.some(function (t) { return t.key === v(b, "n_key"); })) return "That key already exists."; if (v(b, "n_name").length < 2) return "Enter a name."; },
          collect: function (b) { return { key: v(b, "n_key"), name: v(b, "n_name") }; } }).then(function (x) {
          if (!x) return;
          return rpc("tix", "admin_save_email_template", { p_app: APP, p_template: { key: x.key, name: x.name, subject: "Subject for " + x.name, body_html: "<p>Hello {{first_name}},</p><p>Write your message here.</p>" } }).then(function () { store.set("adm.tplKey", x.key); toast("Template created"); return VIEWS.templates(); });
        });
      });
      fill();
    });
  };


  // ===================================================================================== Products and pricing (backend/25-pricing-products.sql) 2026-11-24
  /* Price codes, access codes, deal rules, packages, donations, gift cards, memberships. FIRST DRAFT for finance review. Everything is stored and
     previewed here; NOTHING changes the live checkout until the pp_*_checkout switches are turned on at the approved cutover
     (docs/PRICING-PRODUCTS-CUTOVER.md). Gift cards are a TEST ledger (no money moves). Renewals are DRAFT orders (no charge, no email).
     Admin-only is enforced in the database; this page only hides screens. */
  var NOT_ON25 = "Not switched on yet - needs backend/25-pricing-products.sql applied.";
  var PP_TABS = [["codes", "Price codes"], ["access", "Access codes"], ["deals", "Deals"], ["packages", "Packages"], ["donations", "Donations"], ["gift", "Gift cards"], ["members", "Memberships"], ["switches", "Switches"]];
  var PP_FLAGS = [["pp_price_codes_checkout", "Audience price codes at checkout"], ["pp_access_codes_checkout", "Access and presale codes at checkout"], ["pp_deals_checkout", "Buy X Get Y and quantity discounts at checkout"],
    ["pp_packages_checkout", "Packages at checkout"], ["pp_donations_checkout", "Donation add-on at checkout"], ["pp_gift_cards_live", "Gift cards with real money"], ["pp_memberships_live", "Membership renewals with real charges"]];
  var pp = { tab: store.get("adm.pp", "codes"), ctx: null };
  function ppRpc(fn, args) {
    return rpc("tix", fn, Object.assign({ p_app: APP }, args || {})).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON25); n.notOn = true; throw n; }
      throw e;
    });
  }
  function ppList(kind, arg) { return ppRpc("admin_pp_list", { p_kind: kind, p_arg: arg || {} }); }
  function ppTT(id) { var t = pp.ctx.ticket_types.find(function (x) { return x.id === id; }); return t ? t.event + " - " + t.name : "-"; }
  function ppTTName(id) { var t = pp.ctx.ticket_types.find(function (x) { return x.id === id; }); return t ? t.name : "-"; }
  function ppTypeOpts(sel, multi, blank) {
    var out = blank ? '<option value="">' + esc(blank) + "</option>" : "", ev = null;
    pp.ctx.ticket_types.forEach(function (t) {
      if (t.event !== ev) { if (ev !== null) out += "</optgroup>"; out += '<optgroup label="' + esc(t.event) + '">'; ev = t.event; }
      var on_ = multi ? (sel || []).indexOf(t.id) >= 0 : t.id === sel;
      out += '<option value="' + esc(t.id) + '"' + (on_ ? " selected" : "") + ">" + esc(t.name) + " (" + money(t.price_cents) + ")</option>";
    });
    return out + (ev !== null ? "</optgroup>" : "");
  }
  function ppPicked(b, id) { return $$("#" + id + " option", b).filter(function (o) { return o.selected; }).map(function (o) { return o.value; }); }
  function ppLines(s) { return String(s || "").split(/[\n,;]+/).map(function (x) { return x.trim(); }).filter(Boolean); }
  function ppDT(v) { return fromLocalInput(v); }
  function ppWindow(a, b) { return (a || b) ? (a ? fmtDT(a) : "any time") + " to " + (b ? fmtDT(b) : "open") : "No limit"; }
  function ppBanner(text) { return '<div class="notice" role="note">' + text + "</div>"; }
  function ppDraw() {
    if (!PP_TABS.some(function (t) { return t[0] === pp.tab; })) pp.tab = "codes";
    main.innerHTML = '<div class="view"><div class="head"><h1>Products and pricing</h1></div>' +
      ppBanner("<b>Draft for finance review.</b> These rules are stored and previewed only. Checkout does not use them until the switches are turned on at the approved cutover.") +
      '<div class="btns" role="tablist" aria-label="Products and pricing sections" style="margin:8px 0 14px">' + PP_TABS.map(function (t) {
        return '<button type="button" role="tab" class="btn sm' + (t[0] === pp.tab ? "" : " ghost") + '" data-pptab="' + t[0] + '" aria-selected="' + (t[0] === pp.tab) + '">' + esc(t[1]) + "</button>"; }).join("") +
      '</div><div id="ppBody" role="tabpanel"><p class="muted" role="status">Loading...</p></div></div>';
    $$("[data-pptab]").forEach(function (b) { on(b, "click", function () { pp.tab = b.dataset.pptab; store.set("adm.pp", pp.tab); return ppDraw(); }); });
    var body = $("#ppBody");
    return ({ codes: ppCodes, access: ppAccess, deals: ppDeals, packages: ppPackages, donations: ppDonations, gift: ppGift, members: ppMembers, switches: ppSwitches })[pp.tab](body)
      .catch(function (e) { body.innerHTML = errBlock(e); });
  }
  VIEWS.products = function () { return ppList("context").then(function (c) { pp.ctx = c; return ppDraw(); }); };
  function ppSave(fn, args, msg) { return ppRpc(fn, args).then(function (r) { toast(msg); return ppDraw().then(function () { return r; }); }); }
  function ppDel(kind, id, label) {
    return confirmAction({ title: "Delete " + label + "?", message: "This cannot be undone. Items with history are switched off instead.", confirmLabel: "Delete", danger: true }).then(function (reason) {
      if (!reason) return; return ppSave("admin_pp_delete", { p_kind: kind, p_id: id, p_reason: reason }, "Deleted");
    });
  }
  function ppReason(title, msg, label) { return confirmAction({ title: title, message: msg, confirmLabel: label || "Confirm" }); }
  function ppDollarsToCents(s) { var c = toCents(s); return isNaN(c) ? null : c; }
  function ppAct(label, attr, id) { return '<button type="button" class="btn ghost sm" ' + attr + '="' + esc(id) + '">' + esc(label) + "</button>"; }
  function ppResultTable(rows) { return table([["Item", function (r) { return esc(r[0]); }], ["Result", function (r) { return r[1]; }]], rows, "Nothing to show."); }

  // -------------------------------------------------------------------------------- 1. price codes
  function ppCodes(body) {
    return ppList("price_codes").then(function (rows) {
      var evOpts = '<option value="">Pick an event</option>' + pp.ctx.events.map(function (e) { return '<option value="' + esc(e.id) + '">' + esc(e.title) + "</option>"; }).join("");
      body.innerHTML = '<div class="head"><h2>Price codes by audience</h2><button type="button" class="btn" id="pcNew">New price code</button></div>' +
        '<p class="hint">A price code is an audience price for one ticket type (member, student, military, a private list, a presale code). Hidden codes appear only to buyers who qualify.</p>' +
        '<div class="tablewrap"><table><thead><tr><th scope="col">Ticket</th><th scope="col">Code</th><th scope="col">Audience</th><th scope="col" class="num">Price</th><th scope="col">Who qualifies</th><th scope="col">On sale</th><th scope="col">Status</th><th scope="col"></th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (r) {
          var who = { open: "Anyone", member: "Active members", email_domain: "Email at " + (r.email_domains || []).join(", "), email_list: (r.email_list || []).length + " listed emails", access_code: "Access code: " + (r.offer || "-") }[r.eligibility];
          return "<tr><td>" + esc(r.event) + "<br><span class=\"hint\">" + esc(r.ticket_type) + " (" + money(r.base_cents) + ")</span></td><td><b>" + esc(r.label) + '</b><br><span class="mono">' + esc(r.code) + "</span>" + (r.hidden ? " " + pill("hidden") : "") + "</td><td>" + esc(r.audience) +
            '</td><td class="num">' + money(r.price_cents) + "</td><td>" + esc(who) + (r.proof_note ? '<br><span class="hint">' + esc(r.proof_note) + "</span>" : "") + "</td><td>" + esc(ppWindow(r.sales_start, r.sales_end)) + "</td><td>" + pill(r.active ? "On" : "Off", r.active ? "ok" : "") +
            "</td><td>" + ppAct("Edit", "data-pcedit", r.id) + ppAct("Delete", "data-pcdel", r.id) + "</td></tr>"; }).join("") : emptyRow(8, "No price codes yet.")) + "</tbody></table></div>" +
        '<section class="panel" aria-labelledby="pcTest"><h2 id="pcTest">Check a buyer</h2><div class="form">' + fld("pt_ev", "Event", "select", "", { html: evOpts }) + fld("pt_em", "Buyer email (optional)", "email", "") + fld("pt_cd", "Access codes (comma separated, optional)", "text", "") +
        '</div><button type="button" class="btn" id="pcRun">See prices this buyer gets</button><div id="pcOut" style="margin-top:10px" aria-live="polite"></div></section>';
      on("pcNew", "click", function () { return ppEditCode(null); });
      $$("[data-pcedit]").forEach(function (b) { on(b, "click", function () { return ppEditCode(rows.find(function (r) { return r.id === b.dataset.pcedit; })); }); });
      $$("[data-pcdel]").forEach(function (b) { on(b, "click", function () { return ppDel("price_code", b.dataset.pcdel, "this price code"); }); });
      on("pcRun", "click", function () {
        var ev = $("#pt_ev").value; if (!ev) throw new Error("Pick an event first.");
        return ppRpc("admin_pp_resolve_prices", { p_event_id: ev, p_email: $("#pt_em").value.trim() || null, p_codes: ppLines($("#pt_cd").value) }).then(function (r) {
          $("#pcOut").innerHTML = table([["Audience price", function (x) { return "<b>" + esc(x.label) + "</b><br>" + esc(x.ticket_type); }], ["Price", function (x) { return money(x.price_cents); }, 1], ["Buyer", function (x) { return x.eligible ? pill("Eligible", "ok") : pill(x.reason || "Not eligible", "warn"); }]], r, "No price codes for this event.");
        });
      });
    });
  }
  function ppEditCode(c) {
    var d = c || { audience: "custom", price_mode: "fixed", price_value: 0, eligibility: "open", min_qty: 1, active: true };
    var memberOpts = pp.ctx.member_types.map(function (m) { return '<option value="' + esc(m.id) + '"' + ((d.member_type_ids || []).indexOf(m.id) >= 0 ? " selected" : "") + ">" + esc(m.name) + "</option>"; }).join("");
    var offerOpts = '<option value="">Pick an offer</option>' + pp.ctx.offers.map(function (o) { return '<option value="' + esc(o.id) + '"' + (o.id === d.access_offer_id ? " selected" : "") + ">" + esc(o.name) + "</option>"; }).join("");
    var val = d.price_mode === "pct_off" ? d.price_value : dollars(d.price_value);
    return openDialog({ title: c ? "Edit price code" : "New price code", wide: true,
      body: '<div class="form">' + fld("pc_tt", "Ticket type", "select", d.ticket_type_id, { html: ppTypeOpts(d.ticket_type_id, false, "Pick a ticket type"), wide: true }) + fld("pc_code", "Code", "text", d.code, { hint: "lowercase, e.g. member", required: true }) + fld("pc_label", "Label shown to buyers", "text", d.label, { required: true }) +
        fld("pc_aud", "Audience", "select", d.audience, { options: ["public", "member", "student", "military", "senior", "group", "staff", "custom"].map(function (x) { return [x, x]; }) }) +
        fld("pc_mode", "Price is", "select", d.price_mode, { options: [["fixed", "A fixed price"], ["pct_off", "A percent off the ticket price"], ["cents_off", "An amount off the ticket price"]] }) +
        fld("pc_val", "Value (dollars, or percent)", "number", val, { attrs: ' min="0" step="0.01"' }) +
        fld("pc_el", "Who qualifies", "select", d.eligibility, { options: [["open", "Anyone"], ["member", "Active members"], ["email_domain", "Email domain (students, military)"], ["email_list", "A list of emails"], ["access_code", "Access code holders"]] }) +
        fld("pc_mt", "Membership types (none picked = any)", "select", "", { html: memberOpts, attrs: " multiple" }) + fld("pc_dom", "Email domains", "textarea", (d.email_domains || []).join("\n"), { hint: "one per line" }) +
        fld("pc_list", "Emails", "textarea", (d.email_list || []).join("\n"), { hint: "one per line" }) + fld("pc_off", "Access code offer", "select", d.access_offer_id, { html: offerOpts }) +
        fld("pc_proof", "Note for staff (for example check student ID)", "text", d.proof_note, { wide: true }) + fld("pc_min", "Minimum tickets", "number", d.min_qty, { attrs: ' min="1"' }) + fld("pc_max", "Maximum tickets", "number", d.max_qty, { attrs: ' min="1"' }) +
        fld("pc_s", "On sale from", "datetime-local", toLocalInput(d.sales_start)) + fld("pc_e", "On sale until", "datetime-local", toLocalInput(d.sales_end)) + fld("pc_hid", "Hidden until the buyer qualifies", "check", d.hidden) + fld("pc_act", "On", "check", d.active) + "</div>",
      buttons: [{ label: "Save price code", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!v(b, "pc_tt")) return "Pick a ticket type."; if (!/^[a-z0-9_-]{2,40}$/.test(v(b, "pc_code"))) return "The code is 2 to 40 lowercase letters, digits, dash or underscore."; if (!v(b, "pc_label")) return "Enter a label."; if (isNaN(Number(v(b, "pc_val") || 0))) return "Enter a value."; },
      collect: function (b) {
        var mode = v(b, "pc_mode"), t = pp.ctx.ticket_types.find(function (x) { return x.id === v(b, "pc_tt"); });
        return { id: d.id, event_id: t.event_id, ticket_type_id: t.id, code: v(b, "pc_code"), label: v(b, "pc_label"), audience: v(b, "pc_aud"), price_mode: mode, price_value: mode === "pct_off" ? Math.round(Number(v(b, "pc_val") || 0)) : ppDollarsToCents(v(b, "pc_val") || "0"),
          eligibility: v(b, "pc_el"), member_type_ids: ppPicked(b, "pc_mt"), email_domains: ppLines(v(b, "pc_dom")), email_list: ppLines(v(b, "pc_list")), access_offer_id: v(b, "pc_off") || null, proof_note: v(b, "pc_proof"),
          min_qty: Number(v(b, "pc_min") || 1), max_qty: intOrNull(v(b, "pc_max")), sales_start: ppDT(v(b, "pc_s")), sales_end: ppDT(v(b, "pc_e")), hidden: v(b, "pc_hid"), active: v(b, "pc_act") }; } })
      .then(function (x) { if (x) return ppSave("admin_pp_save_price_code", { p: x }, "Price code saved"); });
  }

  // -------------------------------------------------------------------------------- 2. access codes
  function ppAccess(body) {
    return ppList("offers").then(function (rows) {
      body.innerHTML = '<div class="head"><h2>Access and presale codes</h2><button type="button" class="btn" id="acNew">New offer</button></div>' +
        '<p class="hint">An offer lets people holding a code buy certain ticket types: as a presale before the public, or as hidden tickets nobody else can see. Each code can have its own window and limits.</p>' +
        '<div class="tablewrap"><table><thead><tr><th scope="col">Offer</th><th scope="col">Unlocks</th><th scope="col">Type</th><th scope="col">Window</th><th scope="col">Per code limits</th><th scope="col" class="num">Codes</th><th scope="col" class="num">Used</th><th scope="col">Status</th><th scope="col"></th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (o) {
          return "<tr><td><b>" + esc(o.name) + "</b></td><td>" + o.ticket_type_ids.map(function (t) { return esc(ppTTName(t)); }).join(", ") + "</td><td>" + pill(o.gates_public ? "Hidden tickets" : "Presale", o.gates_public ? "warn" : "") + "</td><td>" + esc(ppWindow(o.starts, o.ends)) + "</td><td>" +
            [o.per_code_max_uses ? o.per_code_max_uses + " uses" : "", o.per_code_max_tickets ? o.per_code_max_tickets + " tickets" : "", o.per_order_max ? o.per_order_max + " per order" : ""].filter(Boolean).join(", ") + '</td><td class="num">' + n0(o.codes) + '</td><td class="num">' + n0(o.uses) + " uses, " + n0(o.tickets) + " tickets</td><td>" + pill(o.active ? "On" : "Off", o.active ? "ok" : "") + "</td><td>" +
            ppAct("Codes and usage", "data-acrep", o.id) + ppAct("Edit", "data-acedit", o.id) + ppAct("Delete", "data-acdel", o.id) + "</td></tr>"; }).join("") : emptyRow(9, "No offers yet.")) + "</tbody></table></div>" +
        '<section class="panel" aria-labelledby="acT"><h2 id="acT">Test a code</h2><div class="form">' + fld("at_cd", "Code", "text", "") + fld("at_tt", "Ticket type", "select", "", { html: ppTypeOpts("", false, "Pick a ticket type") }) + fld("at_q", "Tickets", "number", 1, { attrs: ' min="1"' }) +
        '</div><button type="button" class="btn" id="acRun">Check this code</button><div id="acOut" style="margin-top:10px" aria-live="polite"></div></section>';
      on("acNew", "click", function () { return ppEditOffer(null); });
      $$("[data-acedit]").forEach(function (b) { on(b, "click", function () { return ppEditOffer(rows.find(function (r) { return r.id === b.dataset.acedit; })); }); });
      $$("[data-acdel]").forEach(function (b) { on(b, "click", function () { return ppDel("offer", b.dataset.acdel, "this offer"); }); });
      $$("[data-acrep]").forEach(function (b) { on(b, "click", function () { return ppOfferReport(b.dataset.acrep); }); });
      on("acRun", "click", function () {
        if (!$("#at_cd").value.trim() || !$("#at_tt").value) throw new Error("Enter a code and pick a ticket type.");
        return ppRpc("admin_pp_access_check", { p_code: $("#at_cd").value, p_ticket_type_id: $("#at_tt").value, p_qty: Number($("#at_q").value || 1) }).then(function (r) {
          $("#acOut").innerHTML = r.ok ? pill("Works: " + (r.offer || ""), "ok") : pill(r.reason, "bad");
        });
      });
    });
  }
  function ppEditOffer(o) {
    var d = o || { gates_public: false, active: true };
    return openDialog({ title: o ? "Edit offer" : "New offer", wide: true,
      body: '<div class="form">' + fld("of_name", "Name", "text", d.name, { required: true, wide: true }) + fld("of_tt", "Ticket types it unlocks", "select", "", { html: ppTypeOpts(d.ticket_type_ids || [], true), attrs: " multiple size=8", wide: true }) +
        fld("of_gate", "Hidden tickets (nobody can buy them without a code). Leave off for a presale.", "check", d.gates_public, { wide: true }) + fld("of_s", "Codes work from", "datetime-local", toLocalInput(d.starts)) + fld("of_e", "Codes work until", "datetime-local", toLocalInput(d.ends)) +
        fld("of_u", "Uses per code", "number", d.per_code_max_uses, { attrs: ' min="1"' }) + fld("of_t", "Tickets per code", "number", d.per_code_max_tickets, { attrs: ' min="1"' }) + fld("of_o", "Tickets per order", "number", d.per_order_max, { attrs: ' min="1"' }) +
        fld("of_d", "Description (internal)", "textarea", d.description, { wide: true }) + fld("of_a", "On", "check", d.active) + "</div>",
      buttons: [{ label: "Save offer", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!v(b, "of_name")) return "Enter a name."; if (!ppPicked(b, "of_tt").length) return "Pick at least one ticket type."; if (v(b, "of_s") && v(b, "of_e") && v(b, "of_s") >= v(b, "of_e")) return "The end must be after the start."; },
      collect: function (b) { return { id: d.id, name: v(b, "of_name"), ticket_type_ids: ppPicked(b, "of_tt"), gates_public: v(b, "of_gate"), starts: ppDT(v(b, "of_s")), ends: ppDT(v(b, "of_e")), per_code_max_uses: intOrNull(v(b, "of_u")), per_code_max_tickets: intOrNull(v(b, "of_t")), per_order_max: intOrNull(v(b, "of_o")), description: v(b, "of_d"), active: v(b, "of_a") }; } })
      .then(function (x) { if (x) return ppSave("admin_pp_save_offer", { p: x }, "Offer saved"); });
  }
  function ppOfferReport(id) {
    return ppRpc("admin_pp_access_report", { p_offer_id: id }).then(function (r) {
      var t = r.totals, o = r.offer;
      var cols = [["Code", function (c) { return '<span class="mono">' + esc(c.code) + "</span>"; }], ["Window", function (c) { return esc(ppWindow(c.starts, c.ends)); }], ["Uses", function (c) { return n0(c.uses) + (c.max_uses ? " / " + c.max_uses : ""); }],
        ["Tickets", function (c) { return n0(c.tickets) + (c.max_tickets ? " / " + c.max_tickets : ""); }], ["Last used", function (c) { return fmtDT(c.last_used); }], ["", function (c) { return '<button type="button" class="btn ghost sm" data-cdtog="' + esc(c.id) + '" data-on="' + (c.active ? 1 : 0) + '">' + (c.active ? "Switch off" : "Switch on") + "</button>"; }]];
      return openDialog({ title: "Usage: " + o.name, wide: true,
        body: '<div class="grid tiles">' + tile("Codes", n0(t.codes)) + tile("Codes used", n0(t.codes_used)) + tile("Uses", n0(t.uses)) + tile("Tickets", n0(t.tickets)) + "</div>" +
          '<div class="form"><div class="field wide"><label for="ac_up">Add codes: one per line (3 to 64 letters, digits, dot, dash)</label><textarea id="ac_up" rows="3"></textarea></div>' + fld("ac_gen", "Or generate this many random codes", "number", 0, { attrs: ' min="0" max="5000"' }) + fld("ac_pre", "Prefix (optional)", "text", "") + "</div>" +
          '<div class="btns"><button type="button" class="btn sm" id="acAdd">Add codes</button><button type="button" class="btn ghost sm" id="acCsv">Download usage CSV</button></div><div id="acMsg" role="status" class="hint"></div>' + table(cols, r.codes, "No codes yet."),
        buttons: [{ label: "Close", value: "cancel", cls: "ghost" }],
        onOpen: function (b) {
          on($("#acAdd", b), "click", function () {
            return ppRpc("admin_pp_add_codes", { p_offer_id: id, p_codes: ppLines($("#ac_up", b).value), p_generate: Number($("#ac_gen", b).value || 0), p_prefix: $("#ac_pre", b).value }).then(function (x) {
              $("#acMsg", b).textContent = x.added + " added, " + x.duplicates + " already existed." + (x.codes && x.codes.length ? " New codes: " + x.codes.join(", ") : ""); toast("Codes added");
              if (x.codes && x.codes.length === 0 && x.added > 200) download("access-codes-" + o.name + ".csv", "Code\r\n(" + x.added + " codes added: open Codes and usage to download the list)\r\n");
            });
          });
          on($("#acCsv", b), "click", function () { download("access-code-usage-" + o.name + ".csv", toCSV([["Code", "code"], ["Active", "active"], ["Starts", "starts"], ["Ends", "ends"], ["Max uses", "max_uses"], ["Max tickets", "max_tickets"], ["Uses", "uses"], ["Tickets", "tickets"], ["Last used", "last_used"]], r.codes)); });
          $$("[data-cdtog]", b).forEach(function (x) { on(x, "click", function () { return ppRpc("admin_pp_set_code_active", { p_code_id: x.dataset.cdtog, p_active: x.dataset.on !== "1" }).then(function () { toast("Code updated"); closeDialog(null); return ppOfferReport(id); }); }); });
        } });
    });
  }

  // -------------------------------------------------------------------------------- 3. deals
  function ppTiersText(tiers) { return (tiers || []).map(function (t) { return t.min_qty + ": " + (t.pct_off != null ? t.pct_off + "%" : "$" + dollars(t.cents_off)); }).join("\n"); }
  function ppParseTiers(s) {
    return ppLines(s.replace(/\n/g, ";")).map(function (l) {
      var m = /^(\d+)\s*[:=]\s*(?:(\d+(?:\.\d+)?)\s*%|\$?\s*(\d+(?:\.\d+)?))$/.exec(l);
      if (!m) throw new Error("Tier \"" + l + "\" is not understood. Use 4: 10% or 4: $5.00");
      return m[2] != null ? { min_qty: Number(m[1]), pct_off: Math.round(Number(m[2])) } : { min_qty: Number(m[1]), cents_off: toCents(m[3]) };
    });
  }
  function ppDeals(body) {
    return ppList("deals").then(function (rows) {
      body.innerHTML = '<div class="head"><h2>Buy X Get Y and quantity discounts</h2><div class="btns"><button type="button" class="btn ghost" id="dlCalc">Try the calculator</button><button type="button" class="btn" id="dlNew">New deal</button></div></div>' +
        ppBanner("New deals start <b>off</b>. The calculator works on rules that are on, but checkout ignores every deal until the deals switch is turned on at the approved cutover.") +
        table([["Deal", function (r) { return "<b>" + esc(r.name) + "</b>"; }], ["Rule", function (r) {
          return r.kind === "bxgy" ? "Buy " + r.buy_qty + " of " + esc(r.qualify_ids.map(ppTTName).join(", ")) + ", get " + r.get_qty + (r.reward_pct === 100 ? " free" : " at " + r.reward_pct + "% off") + " of " + esc((r.reward_ids || r.qualify_ids).map(ppTTName).join(", "))
            : "Quantity tiers on " + esc(r.qualify_ids.map(ppTTName).join(", ")) + ": " + esc(ppTiersText(r.tiers).replace(/\n/g, ", ")); }],
          ["Window", function (r) { return esc(ppWindow(r.starts, r.ends)); }], ["Limits", function (r) { return [r.max_per_order ? r.max_per_order + " per order" : "", r.max_redemptions ? r.redeemed + " of " + r.max_redemptions + " used" : r.redeemed + " used"].filter(Boolean).join(", "); }],
          ["Channels", function (r) { return esc(r.channels.join(", ")); }], ["Status", function (r) { return pill(r.active ? "On" : "Off", r.active ? "ok" : ""); }], ["", function (r) { return ppAct("Edit", "data-dledit", r.id) + ppAct("Delete", "data-dldel", r.id); }]], rows, "No deals yet.");
      on("dlNew", "click", function () { return ppEditDeal(null); });
      on("dlCalc", "click", ppDealCalc);
      $$("[data-dledit]").forEach(function (b) { on(b, "click", function () { return ppEditDeal(rows.find(function (r) { return r.id === b.dataset.dledit; })); }); });
      $$("[data-dldel]").forEach(function (b) { on(b, "click", function () { return ppDel("deal", b.dataset.dldel, "this deal"); }); });
    });
  }
  function ppEditDeal(r) {
    var d = r || { kind: "bxgy", buy_qty: 2, get_qty: 1, reward_pct: 100, channels: ["app", "web", "door"], priority: 0, active: false };
    return openDialog({ title: r ? "Edit deal" : "New deal", wide: true,
      body: '<div class="form">' + fld("dl_name", "Name", "text", d.name, { required: true, wide: true }) + fld("dl_kind", "Kind", "select", d.kind, { options: [["bxgy", "Buy X Get Y"], ["qty", "Quantity discount tiers"]] }) +
        fld("dl_q", "Tickets that count toward the deal", "select", "", { html: ppTypeOpts(d.qualify_ids || [], true), attrs: " multiple size=6", wide: true }) +
        fld("dl_r", "Reward tickets (Buy X Get Y; none picked = the same tickets)", "select", "", { html: ppTypeOpts(d.reward_ids || [], true), attrs: " multiple size=6", wide: true }) +
        fld("dl_buy", "Buy", "number", d.buy_qty, { attrs: ' min="1"' }) + fld("dl_get", "Get", "number", d.get_qty, { attrs: ' min="1"' }) + fld("dl_pct", "Reward percent off (100 = free)", "number", d.reward_pct, { attrs: ' min="1" max="100"' }) +
        fld("dl_tiers", "Quantity tiers, one per line", "textarea", ppTiersText(d.tiers), { hint: "4: 10%   or   4: $5.00 off each", wide: true }) +
        fld("dl_s", "Starts", "datetime-local", toLocalInput(d.starts)) + fld("dl_e", "Ends", "datetime-local", toLocalInput(d.ends)) + fld("dl_mpo", "Redemptions per order", "number", d.max_per_order, { attrs: ' min="1"' }) + fld("dl_mr", "Redemptions in total", "number", d.max_redemptions, { attrs: ' min="1"' }) +
        fld("dl_pri", "Priority (lowest runs first)", "number", d.priority) + fld("dl_ch", "Channels (comma separated: app, web, door)", "text", (d.channels || []).join(", ")) + fld("dl_act", "On", "check", d.active) + "</div>",
      buttons: [{ label: "Save deal", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!v(b, "dl_name")) return "Enter a name."; if (!ppPicked(b, "dl_q").length) return "Pick the tickets that count."; if (v(b, "dl_kind") === "qty") { try { if (!ppParseTiers(v(b, "dl_tiers")).length) return "Enter at least one tier."; } catch (e) { return e.message; } } },
      collect: function (b) {
        var k = v(b, "dl_kind");
        return { id: d.id, name: v(b, "dl_name"), kind: k, qualify_ids: ppPicked(b, "dl_q"), reward_ids: ppPicked(b, "dl_r"), buy_qty: k === "bxgy" ? Number(v(b, "dl_buy")) : null, get_qty: k === "bxgy" ? Number(v(b, "dl_get")) : null, reward_pct: Number(v(b, "dl_pct") || 100),
          tiers: k === "qty" ? ppParseTiers(v(b, "dl_tiers")) : null, starts: ppDT(v(b, "dl_s")), ends: ppDT(v(b, "dl_e")), max_per_order: intOrNull(v(b, "dl_mpo")), max_redemptions: intOrNull(v(b, "dl_mr")), priority: Number(v(b, "dl_pri") || 0),
          channels: ppLines(v(b, "dl_ch")), active: v(b, "dl_act") }; } })
      .then(function (x) { if (x) return ppSave("admin_pp_save_deal", { p: x }, "Deal saved"); });
  }
  function ppDealCalc() {
    return openDialog({ title: "Deal calculator", wide: true,
      body: '<p class="hint">Enter a cart. Every deal that is switched on is applied in priority order. Nothing is saved.</p><div class="form">' + pp.ctx.ticket_types.map(function (t, i) { return fld("dc_" + i, t.event + " - " + t.name + " (" + money(t.price_cents) + ")", "number", 0, { attrs: ' min="0" max="50"' }); }).join("") +
        fld("dc_ch", "Channel", "select", "web", { options: [["web", "Web"], ["app", "App"], ["door", "Door"]] }) + '</div><div id="dcOut" aria-live="polite"></div>',
      buttons: [{ label: "Calculate", value: "go" }, { label: "Close", value: "cancel", cls: "ghost" }],
      onOpen: function (b) { $("#dlgBtns button").addEventListener("click", function (ev) {
        ev.preventDefault(); ev.stopPropagation();
        var items = pp.ctx.ticket_types.map(function (t, i) { return { ticket_type_id: t.id, qty: Number($("#dc_" + i, b).value || 0) }; }).filter(function (x) { return x.qty > 0; });
        if (!items.length) { $("#dcOut", b).innerHTML = errBlock("Enter at least one ticket."); return; }
        ppRpc("admin_pp_deal_calc", { p_items: items, p_channel: $("#dc_ch", b).value }).then(function (c) {
          $("#dcOut", b).innerHTML = '<div class="grid tiles">' + tile("Subtotal", money(c.subtotal_cents)) + tile("Discount", money(c.discount_cents)) + tile("Total", money(c.total_cents)) + "</div>" +
            table([["Deal applied", function (a) { return esc(a.name); }], ["Times", function (a) { return a.redemptions; }, 1], ["Discount", function (a) { return money(a.discount_cents); }, 1]], c.applied, "No deal applies to this cart.");
        }).catch(function (e) { $("#dcOut", b).innerHTML = errBlock(e); });
      }, true); } });
  }

  // -------------------------------------------------------------------------------- 4. packages
  function ppPackages(body) {
    return ppList("packages").then(function (rows) {
      body.innerHTML = '<div class="head"><h2>Packages and bundles</h2><button type="button" class="btn" id="pkNew">New package</button></div>' +
        '<p class="hint">A package sells several ticket types and add-ons together at one price. Lines are priced in proportion to their normal price so reports add up to the package price exactly.</p>' +
        table([["Package", function (r) { return "<b>" + esc(r.name) + "</b>"; }], ["Includes", function (r) { return r.items.map(function (i) { return esc(i.qty + " x " + i.name + (i.is_addon ? " (add-on)" : "")); }).join("<br>"); }], ["Normal price", function (r) { return money(r.retail_cents); }, 1],
          ["Package price", function (r) { return money(r.price_cents); }, 1], ["Saves", function (r) { return money(r.retail_cents - r.price_cents); }, 1], ["On sale", function (r) { return esc(ppWindow(r.sales_start, r.sales_end)); }], ["Status", function (r) { return pill(r.active ? "On" : "Off", r.active ? "ok" : ""); }],
          ["", function (r) { return ppAct("Quote", "data-pkq", r.id) + ppAct("Edit", "data-pkedit", r.id) + ppAct("Delete", "data-pkdel", r.id); }]], rows, "No packages yet.");
      on("pkNew", "click", function () { return ppEditPackage(null); });
      $$("[data-pkedit]").forEach(function (b) { on(b, "click", function () { return ppEditPackage(rows.find(function (r) { return r.id === b.dataset.pkedit; })); }); });
      $$("[data-pkdel]").forEach(function (b) { on(b, "click", function () { return ppDel("package", b.dataset.pkdel, "this package"); }); });
      $$("[data-pkq]").forEach(function (b) { on(b, "click", function () {
        return ppRpc("admin_pp_package_quote", { p_package_id: b.dataset.pkq, p_qty: 1 }).then(function (q) {
          return openDialog({ title: "Quote: " + q.name, body: '<div class="grid tiles">' + tile("Normal price", money(q.retail_cents)) + tile("Package price", money(q.price_cents)) + tile("Saves", money(q.savings_cents)) + "</div>" + (q.bookable ? "" : errBlock(q.reason)) +
            table([["Line", function (l) { return esc(l.name) + (l.is_addon ? " (add-on)" : ""); }], ["Qty", function (l) { return l.qty; }, 1], ["Normal", function (l) { return money(l.retail_cents); }, 1], ["Share of package price", function (l) { return money(l.allocated_cents); }, 1]], q.lines, ""), buttons: [{ label: "Close", value: "cancel", cls: "ghost" }] });
        });
      }); });
    });
  }
  function ppEditPackage(r) {
    var d = r || { max_per_order: 10, active: false, items: [] }, byId = {};
    (d.items || []).forEach(function (i) { byId[i.ticket_type_id] = i; });
    var evOpts = '<option value="">Any event</option>' + pp.ctx.events.map(function (e) { return '<option value="' + esc(e.id) + '"' + (e.id === d.event_id ? " selected" : "") + ">" + esc(e.title) + "</option>"; }).join("");
    return openDialog({ title: r ? "Edit package" : "New package", wide: true,
      body: '<div class="form">' + fld("pk_name", "Name", "text", d.name, { required: true, wide: true }) + fld("pk_ev", "Event", "select", d.event_id, { html: evOpts }) + fld("pk_price", "Package price (dollars)", "number", dollars(d.price_cents), { attrs: ' min="0" step="0.01"' }) +
        fld("pk_max", "Packages per order", "number", d.max_per_order, { attrs: ' min="1" max="50"' }) + fld("pk_s", "On sale from", "datetime-local", toLocalInput(d.sales_start)) + fld("pk_e", "On sale until", "datetime-local", toLocalInput(d.sales_end)) +
        fld("pk_desc", "Description", "textarea", d.description, { wide: true }) + fld("pk_act", "On", "check", d.active) + "</div><h3>What is included (set the quantity, 0 = not included)</h3><div class=\"form\">" +
        pp.ctx.ticket_types.map(function (t, i) { var it = byId[t.id]; return fld("pk_q" + i, t.event + " - " + t.name + " (" + money(t.price_cents) + ")", "number", it ? it.qty : 0, { attrs: ' min="0" max="50"' }) + fld("pk_a" + i, "Add-on", "check", it && it.is_addon); }).join("") + "</div>",
      buttons: [{ label: "Save package", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!v(b, "pk_name")) return "Enter a name."; if (ppDollarsToCents(v(b, "pk_price")) == null) return "Enter the package price."; if (!pp.ctx.ticket_types.some(function (t, i) { return Number(v(b, "pk_q" + i) || 0) > 0; })) return "Include at least one ticket."; },
      collect: function (b) {
        return { id: d.id, name: v(b, "pk_name"), event_id: v(b, "pk_ev") || null, price_cents: ppDollarsToCents(v(b, "pk_price")), max_per_order: Number(v(b, "pk_max") || 10), sales_start: ppDT(v(b, "pk_s")), sales_end: ppDT(v(b, "pk_e")), description: v(b, "pk_desc"), active: v(b, "pk_act"),
          items: pp.ctx.ticket_types.map(function (t, i) { return { ticket_type_id: t.id, qty: Number(v(b, "pk_q" + i) || 0), is_addon: v(b, "pk_a" + i) }; }).filter(function (x) { return x.qty > 0; }) }; } })
      .then(function (x) { if (x) return ppSave("admin_pp_save_package", { p: x }, "Package saved"); });
  }

  // -------------------------------------------------------------------------------- 5. donations
  function ppDonations(body) {
    return ppList("donations").then(function (rows) {
      body.innerHTML = '<div class="head"><h2>Donations at checkout</h2><button type="button" class="btn" id="dnNew">New setting</button></div>' +
        '<p class="hint">Suggested amounts, a round-up option and the wording of the donation add-on. A setting for one event overrides the brand default. This stores the rules only: the payment path is unchanged.</p>' +
        table([["Applies to", function (r) { return esc(r.event || "Brand default"); }], ["Suggested", function (r) { return esc(r.presets_cents.map(money).join(", ") || "-"); }], ["Allowed", function (r) { return money(r.min_cents) + " to " + money(r.max_cents) + (r.allow_custom ? ", any amount" : ", suggested only"); }],
          ["Round up", function (r) { return r.round_up_to_cents ? "to the next " + money(r.round_up_to_cents) : "No"; }], ["Headline", function (r) { return esc(r.headline || "-"); }], ["Status", function (r) { return pill(r.enabled ? "On" : "Off", r.enabled ? "ok" : ""); }],
          ["", function (r) { return ppAct("Edit", "data-dnedit", r.id) + ppAct("Delete", "data-dndel", r.id); }]], rows, "No donation settings yet.") +
        '<section class="panel" aria-labelledby="dnP"><h2 id="dnP">Preview what a buyer sees</h2><div class="form">' + fld("dp_ev", "Event", "select", "", { html: '<option value="">Brand default</option>' + pp.ctx.events.map(function (e) { return '<option value="' + esc(e.id) + '">' + esc(e.title) + "</option>"; }).join("") }) +
        fld("dp_sub", "Cart subtotal (dollars)", "number", "12.34", { attrs: ' step="0.01"' }) + fld("dp_amt", "Check a donation amount (dollars, optional)", "number", "", { attrs: ' step="0.01"' }) + '</div><button type="button" class="btn" id="dpRun">Preview</button><div id="dpOut" style="margin-top:10px" aria-live="polite"></div></section>';
      on("dpRun", "click", function () {
        var amt = $("#dp_amt").value; 
        return ppRpc("admin_pp_donation_preview", { p_event_id: $("#dp_ev").value || null, p_subtotal_cents: ppDollarsToCents($("#dp_sub").value || "0"), p_amount_cents: amt === "" ? null : ppDollarsToCents(amt) }).then(function (x) {
          var o = x.options; if (!o.enabled) { $("#dpOut").innerHTML = pill("Donations are off for this selection", "warn"); return; }
          $("#dpOut").innerHTML = '<div class="grid tiles">' + tile("Suggested", o.presets_cents.map(money).join(", ")) + tile("Round-up offer", o.round_up_cents ? money(o.round_up_cents) : "None") + tile("Allowed", money(o.min_cents) + " to " + money(o.max_cents)) + "</div>" +
            (x.check ? (x.check.ok ? pill("Amount accepted", "ok") : pill(x.check.reason, "bad")) : "") + (o.headline ? '<p><b>' + esc(o.headline) + "</b></p>" : "");
        });
      });
      on("dnNew", "click", function () { return ppEditDonation(null); });
      $$("[data-dnedit]").forEach(function (b) { on(b, "click", function () { return ppEditDonation(rows.find(function (r) { return r.id === b.dataset.dnedit; })); }); });
      $$("[data-dndel]").forEach(function (b) { on(b, "click", function () { return ppDel("donation", b.dataset.dndel, "this setting"); }); });
    });
  }
  function ppEditDonation(r) {
    var d = r || { presets_cents: [1000, 2500, 5000], allow_custom: true, min_cents: 100, max_cents: 1000000, enabled: false };
    var evOpts = '<option value="">Brand default (every event)</option>' + pp.ctx.events.map(function (e) { return '<option value="' + esc(e.id) + '"' + (e.id === d.event_id ? " selected" : "") + ">" + esc(e.title) + "</option>"; }).join("");
    return openDialog({ title: r ? "Edit donation setting" : "New donation setting", wide: true,
      body: '<div class="form">' + fld("dn_ev", "Applies to", "select", d.event_id, { html: evOpts, wide: true }) + fld("dn_pre", "Suggested amounts (dollars, up to 3, comma separated)", "text", (d.presets_cents || []).map(dollars).join(", ")) + fld("dn_def", "Pre-selected amount (dollars, optional)", "number", dollars(d.default_cents), { attrs: ' min="0" step="0.01"' }) +
        fld("dn_min", "Minimum (dollars)", "number", dollars(d.min_cents), { attrs: ' min="0" step="0.01"' }) + fld("dn_max", "Maximum (dollars)", "number", dollars(d.max_cents), { attrs: ' min="0" step="0.01"' }) +
        fld("dn_ru", "Offer to round the cart up", "select", d.round_up_to_cents || "", { options: [["", "No round-up"], ["100", "To the next dollar"], ["500", "To the next $5"], ["1000", "To the next $10"]] }) + fld("dn_cus", "Allow any amount", "check", d.allow_custom) +
        fld("dn_head", "Headline", "text", d.headline, { wide: true }) + fld("dn_body", "Message", "textarea", d.body, { wide: true }) + fld("dn_fund", "Fund name", "text", d.fund_name) + fld("dn_gl", "GL code", "text", d.gl_code) + fld("dn_on", "On", "check", d.enabled) + "</div>",
      buttons: [{ label: "Save setting", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { var p = ppLines(v(b, "dn_pre")).map(ppDollarsToCents); if (p.length > 3 || p.some(function (x) { return x == null || x <= 0; })) return "Enter up to 3 suggested amounts, each above zero."; if (ppDollarsToCents(v(b, "dn_min")) > ppDollarsToCents(v(b, "dn_max"))) return "The minimum is above the maximum."; },
      collect: function (b) {
        return { event_id: v(b, "dn_ev") || null, enabled: v(b, "dn_on"), presets_cents: ppLines(v(b, "dn_pre")).map(ppDollarsToCents), default_cents: v(b, "dn_def") ? ppDollarsToCents(v(b, "dn_def")) : null, allow_custom: v(b, "dn_cus"),
          min_cents: ppDollarsToCents(v(b, "dn_min") || "0"), max_cents: ppDollarsToCents(v(b, "dn_max") || "10000"), round_up_to_cents: v(b, "dn_ru") ? Number(v(b, "dn_ru")) : null, headline: v(b, "dn_head"), body: v(b, "dn_body"), fund_name: v(b, "dn_fund"), gl_code: v(b, "dn_gl") }; } })
      .then(function (x) { if (x) return ppSave("admin_pp_save_donation", { p: x }, "Donation setting saved"); });
  }

  // -------------------------------------------------------------------------------- 6. gift cards
  function ppGift(body) {
    return ppRpc("admin_pp_gift_report", { p_q: pp.giftQ || null }).then(function (g) {
      var t = g.totals;
      body.innerHTML = '<div class="head"><h2>Gift cards</h2><button type="button" class="btn" id="gcNew">Issue gift cards</button></div>' +
        ppBanner("<b>Test ledger only.</b> No real money moves and nothing is sold. Codes are shown once at issue; only a hash is stored. Gift card terms, expiry and unredeemed-balance rules need finance and counsel review before real cards are sold.") +
        '<div class="grid tiles">' + tile("Cards", n0(t.cards), n0(t.active) + " active, " + n0(t.void) + " void") + tile("Issued", money(t.issued_cents)) + tile("Redeemed", money(g.redeemed_cents)) + tile("Outstanding", money(t.outstanding_cents), "Balance still on cards") + tile("Ledger check", g.integrity.ok ? "Balanced" : "MISMATCH", g.integrity.ok ? "Every card equals its ledger" : g.integrity.bad_cards.join(", ")) + "</div>" +
        '<div class="form" style="margin:12px 0">' + fld("gc_q", "Find a card (serial, last 4, recipient)", "text", pp.giftQ || "") + fld("gc_id", "Look up by full code or serial", "text", "") + '</div><div class="btns"><button type="button" class="btn ghost sm" id="gcFind">Search list</button><button type="button" class="btn sm" id="gcLook">Look up balance</button><button type="button" class="btn ghost sm" id="gcCsv">Download CSV</button></div>' +
        table([["Serial", function (c) { return '<span class="mono">' + esc(c.serial) + "</span> ..." + esc(c.last4); }], ["Recipient", function (c) { return esc(c.recipient_name || c.recipient_email || "-"); }], ["Issued", function (c) { return money(c.initial_cents); }, 1], ["Balance", function (c) { return money(c.balance_cents); }, 1],
          ["Expires", function (c) { return c.expires_on ? esc(c.expires_on) : "Never"; }], ["Status", function (c) { return pill(c.status, c.status === "active" ? "ok" : "bad") + (c.test_mode ? " " + pill("test") : ""); }], ["", function (c) { return ppAct("Open", "data-gcopen", c.serial); }]], g.cards, "No gift cards yet.") +
        "<h3>Recent ledger lines</h3>" + table([["When", function (l) { return fmtDT(l.at); }], ["Serial", function (l) { return '<span class="mono">' + esc(l.serial) + "</span>"; }], ["Kind", function (l) { return esc(l.kind); }], ["Amount", function (l) { return money(l.amount_cents); }, 1], ["Balance after", function (l) { return money(l.balance_after); }, 1], ["Note", function (l) { return esc(l.order_ref || l.note || ""); }]], g.recent, "No ledger lines yet.");
      on("gcNew", "click", ppGiftIssue);
      on("gcFind", "click", function () { pp.giftQ = $("#gc_q").value.trim(); return ppDraw(); });
      on("gcLook", "click", function () { var x = $("#gc_id").value.trim(); if (!x) throw new Error("Enter a serial or code."); return ppGiftOpen(x); });
      on("gcCsv", "click", function () { download("gift-cards.csv", toCSV([["Serial", "serial"], ["Last4", "last4"], ["Status", "status"], ["Test", "test_mode"], ["Issued", "initial_cents", "$"], ["Balance", "balance_cents", "$"], ["Expires", "expires_on"], ["Recipient", "recipient_name"], ["Email", "recipient_email"], ["Created", "issued"]], g.cards)); });
      $$("[data-gcopen]").forEach(function (b) { on(b, "click", function () { return ppGiftOpen(b.dataset.gcopen); }); });
    });
  }
  function ppGiftIssue() {
    return openDialog({ title: "Issue gift cards (test)", wide: true,
      body: '<div class="form">' + fld("gi_amt", "Value of each card (dollars)", "number", "50.00", { attrs: ' min="1" max="5000" step="0.01"', required: true }) + fld("gi_qty", "How many", "number", 1, { attrs: ' min="1" max="200"' }) + fld("gi_nm", "Recipient name (optional)", "text", "") + fld("gi_em", "Recipient email (optional, nothing is sent)", "email", "") +
        fld("gi_exp", "Expires on (optional)", "date", "") + fld("gi_note", "Note", "text", "", { wide: true }) + "</div>",
      buttons: [{ label: "Issue", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { var c = ppDollarsToCents(v(b, "gi_amt")); if (c == null || c < 100 || c > 500000) return "Value must be between $1.00 and $5,000.00."; if (!isInt(v(b, "gi_qty"), 1, 200)) return "How many: 1 to 200."; },
      collect: function (b) { return { p_amount_cents: ppDollarsToCents(v(b, "gi_amt")), p_quantity: Number(v(b, "gi_qty") || 1), p_recipient_name: v(b, "gi_nm") || null, p_recipient_email: v(b, "gi_em") || null, p_expires_on: v(b, "gi_exp") || null, p_note: v(b, "gi_note") || null }; } })
      .then(function (a) {
        if (!a) return;
        return ppRpc("admin_pp_gift_issue", a).then(function (r) {
          var csv = toCSV([["Serial", "serial"], ["Code", "code"], ["Value", "amount_cents", "$"]], r.cards);
          return openDialog({ title: "Cards issued: save these codes now", wide: true, body: errBlock("The codes below are shown once and are not stored. Download the file before closing.") + table([["Serial", function (c) { return '<span class="mono">' + esc(c.serial) + "</span>"; }], ["Code", function (c) { return '<span class="mono">' + esc(c.code) + "</span>"; }], ["Value", function (c) { return money(c.amount_cents); }, 1]], r.cards, ""),
            buttons: [{ label: "Download codes", value: "dl" }, { label: "Close", value: "cancel", cls: "ghost" }] }).then(function (x) { if (x === "dl") download("gift-card-codes.csv", csv); return ppDraw(); });
        });
      });
  }
  function ppGiftOpen(ident) {
    return ppRpc("admin_pp_gift_lookup", { p_ident: ident }).then(function (c) {
      return openDialog({ title: "Gift card " + c.serial, wide: true,
        body: '<div class="grid tiles">' + tile("Balance", money(c.balance_cents), "Issued " + money(c.initial_cents)) + tile("Status", c.status + (c.expired ? " (expired)" : ""), c.test_mode ? "Test card" : "") + tile("Expires", c.expires_on || "Never") + "</div>" +
          table([["When", function (l) { return fmtDT(l.at); }], ["Kind", function (l) { return esc(l.kind); }], ["Amount", function (l) { return money(l.amount_cents); }, 1], ["Balance after", function (l) { return money(l.balance_after); }, 1], ["Reference", function (l) { return esc(l.order_ref || l.note || ""); }]], c.ledger, "") +
          '<div class="btns" style="margin-top:12px"><button type="button" class="btn sm" data-gcact="redeem">Record a redemption</button><button type="button" class="btn ghost sm" data-gcact="adjust">Adjust</button><button type="button" class="btn danger sm" data-gcact="void">Void card</button></div>',
        buttons: [{ label: "Close", value: "cancel", cls: "ghost" }],
        onOpen: function (b) { $$("[data-gcact]", b).forEach(function (x) { on(x, "click", function () { closeDialog(null); return ppGiftAct(c, x.dataset.gcact); }); }); } });
    });
  }
  function ppGiftAct(c, kind) {
    if (kind === "void") return ppReason("Void " + c.serial + "?", "This removes the remaining " + money(c.balance_cents) + " through a ledger line and cannot be undone.", "Void card").then(function (reason) { if (reason) return ppSave("admin_pp_gift_void", { p_ident: c.serial, p_reason: reason }, "Card voided"); });
    return openDialog({ title: (kind === "redeem" ? "Record a redemption on " : "Adjust ") + c.serial,
      body: '<div class="form">' + fld("ga_amt", kind === "redeem" ? "Amount to take off the card (dollars)" : "Adjustment (dollars, negative removes value)", "number", "", { attrs: " step=\"0.01\"", required: true }) + fld("ga_ref", kind === "redeem" ? "Order or receipt reference (optional)" : "Reason (required)", "text", "", { wide: true }) + "</div>",
      buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { var x = ppDollarsToCents(v(b, "ga_amt")); if (x == null || x === 0) return "Enter an amount."; if (kind === "redeem" && x < 0) return "A redemption is a positive amount."; if (kind === "adjust" && v(b, "ga_ref").length < 3) return "Enter a reason."; },
      collect: function (b) { return { amt: ppDollarsToCents(v(b, "ga_amt")), ref: v(b, "ga_ref") }; } }).then(function (x) {
      if (!x) return;
      if (kind === "redeem") return ppSave("admin_pp_gift_redeem", { p_ident: c.serial, p_amount_cents: x.amt, p_order_ref: x.ref || null, p_note: "Recorded in the admin hub", p_idem: "hub-" + Date.now() }, "Redemption recorded (test ledger)");
      return ppSave("admin_pp_gift_adjust", { p_ident: c.serial, p_amount_cents: x.amt, p_reason: x.ref }, "Adjustment recorded");
    });
  }

  // -------------------------------------------------------------------------------- 7. memberships
  function ppMembers(body) {
    return Promise.all([ppList("member_types"), ppList("members", { q: pp.memQ || null }), ppList("batches"), ppList("invoices", {})]).then(function (r) {
      var types = r[0], members = r[1], batches = r[2], invoices = r[3];
      body.innerHTML = ppBanner("<b>No emails are sent and nothing is charged here.</b> Renewal batches create DRAFT orders and invoice numbers for finance to review.") +
        '<div class="head"><h2>Membership types</h2><button type="button" class="btn" id="mtNew">New type</button></div>' +
        table([["Type", function (x) { return "<b>" + esc(x.name) + "</b>"; }], ["Price", function (x) { return money(x.price_cents); }, 1], ["Term", function (x) { return x.term_months + " months"; }], ["Grace", function (x) { return x.grace_days + " days"; }], ["Active members", function (x) { return n0(x.members); }, 1], ["Status", function (x) { return pill(x.active ? "On" : "Off", x.active ? "ok" : ""); }], ["", function (x) { return ppAct("Edit", "data-mtedit", x.id) + ppAct("Delete", "data-mtdel", x.id); }]], types, "No membership types yet.") +
        '<div class="head" style="margin-top:22px"><h2>Members</h2><button type="button" class="btn" id="mbNew">Add member</button></div><div class="form">' + fld("mb_q", "Search name, email or member number", "text", pp.memQ || "") + '</div><div class="btns"><button type="button" class="btn ghost sm" id="mbFind">Search</button></div>' +
        table([["Member", function (m) { return "<b>" + esc(m.name || "-") + '</b><br><span class="hint">' + esc(m.email) + "</span>"; }], ["No.", function (m) { return '<span class="mono">' + esc(m.member_no) + "</span>"; }], ["Type", function (m) { return esc(m.type); }], ["Since", function (m) { return esc(m.started_on); }], ["Expires", function (m) { return esc(m.expires_on); }], ["Status", function (m) { return pill(m.status, m.status === "active" ? "ok" : m.status === "pending" ? "warn" : "bad"); }], ["", function (m) { return ppAct("Edit", "data-mbedit", m.id); }]], members, "No members yet.") +
        '<div class="head" style="margin-top:22px"><h2>Renewal batches</h2></div><section class="panel"><div class="form">' + fld("rb_from", "Expiring from", "date", todayStr()) + fld("rb_to", "Expiring to", "date", "") +
        fld("rb_type", "Membership type", "select", "", { html: '<option value="">All types</option>' + types.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.name) + "</option>"; }).join("") }) + fld("rb_label", "Batch label", "text", "") + '</div><div class="btns"><button type="button" class="btn ghost" id="rbPrev">Preview who would renew</button><button type="button" class="btn" id="rbMake">Create draft renewals</button></div><div id="rbOut" style="margin-top:10px" aria-live="polite"></div></section>' +
        '<div class="head" style="margin-top:22px"><h2>Invoices (draft)</h2><button type="button" class="btn ghost sm" id="ivCsv">Download CSV</button></div>' + table([["Invoice", function (i) { return '<span class="mono">' + esc(i.invoice_no) + "</span>"; }], ["Member", function (i) { return esc(i.member_name || "-") + '<br><span class="hint">' + esc(i.member_email) + "</span>"; }], ["Type", function (i) { return esc(i.type); }], ["Period", function (i) { return esc(i.period_from + " to " + i.period_to); }], ["Amount", function (i) { return money(i.amount_cents); }, 1], ["Batch", function (i) { return esc(i.batch || "-"); }], ["Status", function (i) { return pill(i.status, i.status === "draft" ? "warn" : ""); }], ["", function (i) { return i.status === "draft" ? ppAct("Void", "data-ivvoid", i.id) : ppAct("Restore", "data-ivrest", i.id); }]], invoices, "No invoices yet.");
      on("mtNew", "click", function () { return ppEditType(null); });
      $$("[data-mtedit]").forEach(function (b) { on(b, "click", function () { return ppEditType(types.find(function (x) { return x.id === b.dataset.mtedit; })); }); });
      $$("[data-mtdel]").forEach(function (b) { on(b, "click", function () { return ppDel("member_type", b.dataset.mtdel, "this membership type"); }); });
      on("mbNew", "click", function () { return ppEditMember(null, types); });
      on("mbFind", "click", function () { pp.memQ = $("#mb_q").value.trim(); return ppDraw(); });
      $$("[data-mbedit]").forEach(function (b) { on(b, "click", function () { return ppEditMember(members.find(function (x) { return x.id === b.dataset.mbedit; }), types); }); });
      function batchArgs(dry) { var f = $("#rb_from").value, t = $("#rb_to").value; if (!f || !t) throw new Error("Choose the expiry window."); return { p_from: f, p_to: t, p_type_id: $("#rb_type").value || null, p_label: $("#rb_label").value.trim() || null, p_dry_run: dry }; }
      on("rbPrev", "click", function () {
        return ppRpc("admin_pp_renewal_generate", batchArgs(true)).then(function (x) {
          $("#rbOut").innerHTML = '<div class="grid tiles">' + tile("Would renew", n0(x.orders)) + tile("Total", money(x.total_cents)) + tile("Already drafted", n0(x.skipped_existing)) + "</div>" + table([["Member", function (p) { return esc(p.email); }], ["No.", function (p) { return esc(p.member_no); }], ["Period", function (p) { return esc(p.period_from + " to " + p.period_to); }], ["Amount", function (p) { return money(p.amount_cents); }, 1]], x.preview || [], "Nobody is due in this window.");
        });
      });
      on("rbMake", "click", function () {
        var a = batchArgs(false);
        return ppReason("Create draft renewals?", "This creates DRAFT renewal orders and invoice numbers for members expiring in the window. Nothing is charged and no email is sent. Running it again will not duplicate.", "Create drafts").then(function (reason) {
          if (!reason) return; return ppSave("admin_pp_renewal_generate", a, "Draft renewals created");
        });
      });
      on("ivCsv", "click", function () { download("renewal-invoices.csv", toCSV([["Invoice", "invoice_no"], ["Member", "member_name"], ["Email", "member_email"], ["Type", "type"], ["From", "period_from"], ["To", "period_to"], ["Amount", "amount_cents", "$"], ["Status", "status"], ["Batch", "batch"]], invoices)); });
      $$("[data-ivvoid]").forEach(function (b) { on(b, "click", function () { return ppSave("admin_pp_renewal_set_status", { p_id: b.dataset.ivvoid, p_status: "void" }, "Invoice voided"); }); });
      $$("[data-ivrest]").forEach(function (b) { on(b, "click", function () { return ppSave("admin_pp_renewal_set_status", { p_id: b.dataset.ivrest, p_status: "draft" }, "Invoice restored to draft"); }); });
    });
  }
  function ppEditType(t) {
    var d = t || { term_months: 12, grace_days: 30, active: true, price_cents: 0 };
    return openDialog({ title: t ? "Edit membership type" : "New membership type",
      body: '<div class="form">' + fld("mt_name", "Name", "text", d.name, { required: true, wide: true }) + fld("mt_price", "Price (dollars)", "number", dollars(d.price_cents), { attrs: ' min="0" step="0.01"' }) + fld("mt_term", "Term (months)", "number", d.term_months, { attrs: ' min="1" max="60"' }) +
        fld("mt_grace", "Grace days after expiry", "number", d.grace_days, { attrs: ' min="0" max="365"' }) + fld("mt_desc", "Benefits", "textarea", d.description, { wide: true }) + fld("mt_act", "On", "check", d.active) + "</div>",
      buttons: [{ label: "Save type", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!v(b, "mt_name")) return "Enter a name."; if (ppDollarsToCents(v(b, "mt_price")) == null) return "Enter a price."; },
      collect: function (b) { return { id: d.id, name: v(b, "mt_name"), price_cents: ppDollarsToCents(v(b, "mt_price")), term_months: Number(v(b, "mt_term") || 12), grace_days: Number(v(b, "mt_grace") || 0), description: v(b, "mt_desc"), active: v(b, "mt_act") }; } })
      .then(function (x) { if (x) return ppSave("admin_pp_save_member_type", { p: x }, "Membership type saved"); });
  }
  function ppEditMember(m, types) {
    var d = m || { status: "active", auto_renew: false };
    return openDialog({ title: m ? "Edit member" : "Add member",
      body: '<div class="form">' + fld("mb_type", "Membership type", "select", d.type_id, { options: types.map(function (x) { return [x.id, x.name]; }) }) + fld("mb_em", "Email", "email", d.email, { required: true }) + fld("mb_nm", "Name", "text", d.name) + fld("mb_st", "Started", "date", d.started_on || todayStr()) + fld("mb_ex", "Expires (blank = one term from the start)", "date", d.expires_on) +
        fld("mb_stat", "Status", "select", d.status, { options: ["pending", "active", "lapsed", "cancelled"].map(function (x) { return [x, x]; }) }) + fld("mb_auto", "Auto renew", "check", d.auto_renew) + fld("mb_note", "Note", "text", d.note, { wide: true }) + "</div>",
      buttons: [{ label: "Save member", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!v(b, "mb_type")) return "Create a membership type first."; if (!EMAIL_RE.test(v(b, "mb_em"))) return "Enter a valid email address."; },
      collect: function (b) { return { id: d.id, type_id: v(b, "mb_type"), email: v(b, "mb_em"), name: v(b, "mb_nm"), started_on: v(b, "mb_st") || null, expires_on: v(b, "mb_ex") || null, status: v(b, "mb_stat"), auto_renew: v(b, "mb_auto"), note: v(b, "mb_note") }; } })
      .then(function (x) { if (x) return ppSave("admin_pp_save_member", { p: x }, "Member saved"); });
  }

  // -------------------------------------------------------------------------------- switches
  function ppSwitches(body) {
    body.innerHTML = ppBanner("Each switch controls whether checkout will use that feature. <b>All are off and nothing reads them yet.</b> Do not turn one on until Michael has approved the cutover steps in docs/PRICING-PRODUCTS-CUTOVER.md.") +
      table([["Switch", function (f) { return esc(f[1]) + '<br><span class="mono hint">' + esc(f[0]) + "</span>"; }], ["State", function (f) { return pill(pp.ctx.flags[f[0]] ? "On" : "Off", pp.ctx.flags[f[0]] ? "warn" : ""); }], ["", function (f) { return '<button type="button" class="btn ghost sm" data-ppflag="' + f[0] + '">' + (pp.ctx.flags[f[0]] ? "Turn off" : "Turn on") + "</button>"; }]], PP_FLAGS, "");
    $$("[data-ppflag]", body).forEach(function (b) { on(b, "click", function () {
      var f = b.dataset.ppflag, to = !pp.ctx.flags[f];
      return ppReason((to ? "Turn on " : "Turn off ") + f + "?", to ? "Turning this on is the cutover step. Confirm it was approved." : "Turning it off returns checkout to its current behaviour.", to ? "Turn on" : "Turn off").then(function (reason) {
        if (!reason) return; return ppRpc("admin_pp_set_flag", { p_flag: f, p_enabled: to }).then(function () { pp.ctx.flags[f] = to; toast("Switch updated"); return ppDraw(); });
      });
    }); });
    return Promise.resolve();
  }
  // ===================================================================================== Email outbox (backend/18-email-outbox.sql, edge function email-sender) 2026-11-24
  /* The queue of transactional emails (order confirmations, comps, refunds, reminders). The provider setting is stored in the database
     and is 'disabled' until Michael chooses one: nothing here can send mail while it is disabled. 'dryrun' renders and stores messages without
     sending. TEST SEND is available only when a real provider (resend / graph / smtp) is selected AND its secrets exist, and it only ever
     goes to the signed-in admin's own address. Admin-only is enforced in the database. */
  var NOT_ON18 = "Not switched on yet - needs backend/18-email-outbox.sql applied.";
  var OB_STATUS = { queued: ["Queued", "warn"], sending: ["Sending", "warn"], sent: ["Sent", "ok"], dryrun: ["Dry run", ""], failed: ["Failed", "bad"], suppressed: ["Suppressed", "bad"], cancelled: ["Cancelled", ""], expired: ["Expired", ""], handed_off: ["Handed to Mail Hub", "ok"] };
  var OB_TMPL = { confirmation: "Order confirmation", comp: "Complimentary tickets", reminder: "Reminder", refund: "Refund notice", signin_notice: "Sign-in notice" };
  function rpc18(fn, args) { return rpc("tix", fn, args).catch(function (e) { if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON18); n.notOn = true; throw n; } throw e; }); }
  function emailFn(body) {
    var C = window.SB && window.SB.client, cfg = window.SB_CONFIG || {};
    if (!C) return Promise.reject(new Error("Not connected to the server."));
    return C.auth.getSession().then(function (r) {
      var s = r.data && r.data.session;
      if (!s) throw new Error("Sign in again.");
      return fetch(cfg.url + "/functions/v1/email-sender", { method: "POST", headers: { "Content-Type": "application/json", apikey: cfg.anon, Authorization: "Bearer " + s.access_token }, body: JSON.stringify(body) });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) { var e = new Error((j.error || ("HTTP " + res.status)).replace(/_/g, " ") + (j.missing ? ": " + j.missing.join(", ") : "") + (j.hint ? " - " + j.hint : "")); e.status = res.status; e.body = j; throw e; }
        return j;
      });
    });
  }
  function obFrame(html) { return '<iframe class="mailpreview" sandbox="" title="Email preview" style="width:100%;height:380px;border:1px solid var(--line);border-radius:8px;background:#fff" srcdoc="' + esc(html) + '"></iframe>'; }
  function obProviderBanner(st, fn) {
    var p = st.provider, real = p === "resend" || p === "graph" || p === "smtp", configured = !!(fn && fn.configured), kill = !!(fn && fn.kill_switch);
    if (kill) return '<div class="notice warn" role="status"><b>Kill switch is ON.</b> The sender is forced to <b>disabled</b> by a server setting (EMAIL_KILL_SWITCH). Nothing is sent whatever the setting below says.</div>';
    if (p === "disabled") return '<div class="notice" role="status"><b>Provider: DISABLED.</b> No email is sent. Orders, comps and refunds still queue a message here; queued messages expire after ' + n0(st.expire_hours) + ' hours unsent, so nothing old can be sent later by surprise.</div>';
    if (p === "mailhub") return '<div class="notice" role="status"><b>Provider: MAIL HUB (in-house).</b> Mail Hub is the sender. A bridge on THEMATRIX hands messages over, and Mail Hub\'s own delivery setting decides whether anything leaves the building. If Mail Hub is still in outbox mode it only writes files and sends nothing. Handed-off messages show as Handed to Mail Hub; Sent appears only once Mail Hub confirms delivery.</div>';
    if (p === "dryrun") return '<div class="notice" role="status"><b>Provider: DRY RUN.</b> Messages are rendered and stored here so you can read exactly what would go out. <b>Nothing is sent to anyone.</b></div>';
    return '<div class="notice' + (configured ? "" : " warn") + '" role="status"><b>Provider: ' + esc(p.toUpperCase()) + ".</b> " + (configured ? "Secrets are present: this system can send real email." :
      "Selected, but not ready: " + (fn && fn.missing_secrets && fn.missing_secrets.length ? "missing secret(s) " + esc(fn.missing_secrets.join(", ")) + ". Nothing is sent until they are set (see docs/EMAIL-SETUP.md)." : "the sender function could not be reached, so nothing is sent.")) + "</div>";
  }
  VIEWS.outbox = function () {
    var filter = store.get("adm.obFilter", "");
    return Promise.all([rpc18("admin_email_status", { p_app: APP }), rpc18("admin_email_outbox", { p_app: APP, p_status: filter || null, p_limit: 200 }),
      rpc18("admin_email_suppressions", { p_app: APP }), emailFn({ action: "status", app: APP }).catch(function () { return null; })]).then(function (r) {
      var st = r[0], list = r[1], supp = r[2], fn = r[3], c = st.counts || {};
      var real = st.provider === "resend" || st.provider === "graph" || st.provider === "smtp";
      var canTest = real && !!(fn && fn.configured) && !(fn && fn.kill_switch);
      var me = (window.SB && window.SB.email && window.SB.email()) || "";
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Email outbox</h1><div class="muted">Order confirmations, comps, refunds and reminders waiting to go out</div></div>' +
        '<div class="btns"><button type="button" class="btn ghost" id="obRefresh">Refresh</button></div></div>' + obProviderBanner(st, fn) +
        '<section class="panel" aria-labelledby="obT"><h2 id="obT">Queue</h2><div class="grid tiles">' + tile("Queued", n0(c.queued), "Waiting for a provider") + tile("Sent", n0(c.sent), st.last_sent_at ? "Last " + fmtDT(st.last_sent_at) : "Nothing sent yet") +
        tile("Dry run", n0(c.dryrun), "Rendered, not sent") + tile("Failed", n0(c.failed), "After retries") + tile("Suppressed", n0(c.suppressed), "Blocked by the do-not-email list") + tile("Expired", n0(c.expired), "Too old to send") + "</div></section>" +
        '<div class="grid two"><section class="panel" aria-labelledby="obS"><h2 id="obS">Provider and limits</h2><div class="form">' +
        fld("ob_prov", "Provider", "select", st.provider, { options: [["disabled", "Disabled (default): send nothing"], ["dryrun", "Dry run: render and store, send nothing"], ["resend", "Resend"], ["graph", "Microsoft 365 (Graph)"], ["smtp", "SMTP"], ["mailhub", "Mail Hub (in-house): the THEMATRIX bridge hands messages over"]] }) +
        fld("ob_rate", "Messages per minute", "number", st.rate_per_minute, { attrs: ' min="1" max="600"' }) + fld("ob_att", "Attempts before failing", "number", st.max_attempts, { attrs: ' min="1" max="10"' }) +
        fld("ob_exp", "Hours before an unsent message expires", "number", st.expire_hours, { attrs: ' min="1" max="720"' }) + fld("ob_rt", "Reply-to address", "email", st.reply_to || "") + "</div>" +
        '<p class="hint">Sender: <b>' + esc(st.from_name || "") + "</b> &lt;" + esc(st.from_email || "not set") + "&gt;. Support address <b>" + esc(st.support_email || "") + "</b>. These come from Brand settings.</p>" +
        '<div class="btns"><button type="button" class="btn" id="obSave">Save</button><button type="button" class="btn ghost" id="obProc"' + (st.provider === "disabled" || st.provider === "mailhub" ? " disabled" : "") + '>Process the queue now</button>' +
        '<button type="button" class="btn ghost" id="obTest"' + (canTest ? "" : " disabled") + ' title="' + esc(canTest ? "Sends one test message to " + me : "Available only when Resend, Microsoft 365 or SMTP is selected and its secrets are set") + '">Send test to me</button></div>' +
        '<p class="hint">' + (canTest ? "Test send goes only to your own address (" + esc(me) + ")." : "Test send is off: it needs a real provider selected and its secrets set. Dry run and disabled never send.") + "</p></section>" +
        '<section class="panel" aria-labelledby="obD"><h2 id="obD">Do-not-email list</h2><p class="hint">Applies to every message, including order confirmations. Bounces and complaints belong here.</p><div class="form">' +
        fld("ob_se", "Add an address", "email", "") + fld("ob_sr", "Reason", "select", "manual", { options: [["manual", "Manual"], ["bounce", "Bounced"], ["complaint", "Complaint"], ["unsubscribed", "Asked to stop"], ["legal", "Legal"]] }) + "</div>" +
        '<div class="btns"><button type="button" class="btn ghost" id="obSupAdd">Add to list</button></div>' +
        table([["Address", function (x) { return esc(x.email); }], ["Reason", function (x) { return esc(x.reason); }], ["Added", function (x) { return fmtDT(x.created_at); }],
          ["", function (x) { return '<button type="button" class="btn ghost sm" data-un="' + esc(x.email) + '">Remove</button>'; }]], supp.slice(0, 25), "Nobody is on the list.") + "</section></div>" +
        '<section class="panel" aria-labelledby="obL"><h2 id="obL">Messages</h2><div class="form">' +
        fld("ob_filter", "Show", "select", filter, { options: [["", "All"], ["queued", "Queued"], ["sent", "Sent"], ["dryrun", "Dry run"], ["failed", "Failed"], ["suppressed", "Suppressed"], ["cancelled", "Cancelled"], ["expired", "Expired"], ["handed_off", "Handed to Mail Hub"]] }) + "</div>" +
        (c.queued ? '<div class="btns"><button type="button" class="btn ghost" id="obCancelAll">Cancel all ' + n0(c.queued) + " queued</button></div>" : "") +
        table([["When", function (x) { return fmtDT(x.created_at); }], ["To", function (x) { return esc(x.to_email); }], ["Message", function (x) { return esc(OB_TMPL[x.template_key] || x.template_key) + (x.category !== "transactional" ? " " + pill(x.category) : ""); }],
          ["Status", function (x) { var s = OB_STATUS[x.status] || [x.status, ""]; return pill(s[0], s[1]); }], ["Tries", function (x) { return n0(x.attempts) + " / " + n0(x.max_attempts); }, true],
          ["Detail", function (x) { return esc(x.error || x.subject || ""); }],
          ["", function (x) { return '<button type="button" class="btn ghost sm" data-pv="' + esc(x.id) + '">Preview</button>' +
            (["failed", "expired", "cancelled", "dryrun", "suppressed"].indexOf(x.status) >= 0 ? ' <button type="button" class="btn ghost sm" data-rt="' + esc(x.id) + '">Retry</button>' : "") +
            (x.status === "queued" ? ' <button type="button" class="btn ghost sm" data-cn="' + esc(x.id) + '">Cancel</button>' : ""); }]], list, "No messages yet. They appear here when an order is paid, a comp is issued or a refund is made.") + "</section></div>";
      function again() { return VIEWS.outbox(); }
      on("obRefresh", "click", again);
      on("ob_filter", "change", function () { store.set("adm.obFilter", $("#ob_filter").value); return again(); });
      on("obSave", "click", function () {
        var prov = $("#ob_prov").value, args = { provider: prov, rate_per_minute: +$("#ob_rate").value, max_attempts: +$("#ob_att").value, expire_hours: +$("#ob_exp").value, reply_to: $("#ob_rt").value.trim() };
        var save = function () { return rpc18("admin_set_email_settings", { p_app: APP, p: args }).then(function () { toast("Saved"); return again(); }); };
        if (prov === st.provider || prov === "disabled" || prov === "dryrun") return save();
        return confirmAction({ title: "Switch the provider to " + prov + "?", reason: false, danger: true, confirmLabel: "Switch", message: (prov === "mailhub" ? "This hands queued email to <b>Mail Hub</b> through the bridge on THEMATRIX; Mail Hub's own delivery setting decides whether anything leaves the building. Queued" : "This lets the system email customers through <b>" + esc(prov) + "</b> as soon as its secrets are set on the server. Queued") + " messages younger than " + n0(st.expire_hours) + " hours would then go out. Cancel the queue first if you do not want that." }).then(function (ok) { if (ok) return save(); });
      });
      on("obProc", "click", function () { return emailFn({ action: "process", app: APP, limit: 50 }).then(function (j) { toast(st.provider === "dryrun" ? "Rendered " + n0(j.processed) + " message(s); nothing was sent" : "Processed " + n0(j.processed) + " message(s)"); return again(); }); });
      on("obTest", "click", function () {
        if (!canTest) return;
        return confirmAction({ title: "Send a test message?", reason: false, confirmLabel: "Send to me", message: "Sends <b>one</b> sample message to <b>" + esc(me) + "</b> only." }).then(function (ok) {
          if (!ok) return;
          return emailFn({ action: "test", app: APP }).then(function (j) { toast("Test " + ((j.outcomes && j.outcomes.sent) ? "sent to " + me : "not sent: " + JSON.stringify(j.outcomes || {}))); return again(); });
        });
      });
      on("obSupAdd", "click", function () {
        var em = $("#ob_se").value.trim();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) throw new Error("Enter a valid email address.");
        return rpc18("admin_email_suppress", { p_app: APP, p_email: em, p_reason: $("#ob_sr").value, p_note: null }).then(function () { toast("Added to the do-not-email list"); return again(); });
      });
      $$("#main [data-un]").forEach(function (b) { on(b, "click", function () { return confirmAction({ title: "Remove from the list?", reason: false, confirmLabel: "Remove", message: esc(b.dataset.un) + " will be able to receive email again." }).then(function (ok) { if (ok) return rpc18("admin_email_unsuppress", { p_app: APP, p_email: b.dataset.un }).then(function () { toast("Removed"); return again(); }); }); }); });
      $$("#main [data-rt]").forEach(function (b) { on(b, "click", function () { return rpc18("admin_email_outbox_retry", { p_app: APP, p_id: b.dataset.rt }).then(function () { toast("Back in the queue"); return again(); }); }); });
      $$("#main [data-cn]").forEach(function (b) { on(b, "click", function () { return rpc18("admin_email_outbox_cancel", { p_app: APP, p_id: b.dataset.cn }).then(function () { toast("Cancelled"); return again(); }); }); });
      on("obCancelAll", "click", function () { return confirmAction({ title: "Cancel every queued message?", reason: false, danger: true, confirmLabel: "Cancel them", message: "Cancels all <b>" + n0(c.queued) + "</b> queued messages. They will not be sent." }).then(function (ok) { if (ok) return rpc18("admin_email_outbox_cancel", { p_app: APP }).then(function (j) { toast("Cancelled " + n0(j.cancelled)); return again(); }); }); });
      $$("#main [data-pv]").forEach(function (b) { on(b, "click", function () {
        return rpc18("admin_email_outbox_get", { p_app: APP, p_id: b.dataset.pv }).then(function (m) {
          return emailFn({ action: "preview", app: APP, id: m.id }).catch(function () { return null; }).then(function (p) {
            var html = p ? p.html : (m.body_html || m.preview_html || ""), text = p ? p.text : (m.body_text || "");
            var s = OB_STATUS[m.status] || [m.status, ""];
            return openDialog({ title: "Message preview", wide: true, buttons: [{ label: "Close", value: "cancel", cls: "ghost" }],
              body: '<p class="hint">To <b>' + esc(m.to_email) + "</b> &middot; " + pill(s[0], s[1]) + " &middot; " + esc(OB_TMPL[m.template_key] || m.template_key) + " &middot; " + n0(m.attempts) + " attempt(s)" + (m.provider ? " via " + esc(m.provider) : "") + "</p>" +
                (m.error ? '<div class="notice warn">' + esc(m.error) + "</div>" : "") + '<p><b>Subject:</b> ' + esc(p ? p.subject : (m.subject || m.preview_subject || "")) + "</p>" + obFrame(html) +
                (p && p.unfilled && p.unfilled.length ? '<p class="hint">Fields with no value: ' + esc(p.unfilled.join(", ")) + "</p>" : "") +
                (text ? '<details><summary>Plain-text version</summary><pre style="white-space:pre-wrap">' + esc(text) + "</pre></details>" : "") });
          });
        });
      }); });
    }).catch(function (e) { main.innerHTML = '<div class="view"><div class="head"><div><h1>Email outbox</h1></div></div>' + (e.notOn ? '<div class="notice" role="status">' + esc(e.message) + "</div>" : errBlock(e)) + "</div>"; });
  };

  // ===================================================================================== Event setup and inventory (backend 26-events-inventory.sql)
  // General admission only. Everything here talks to tix.ev_* functions (admin-only writes; viewer / support can read). The checkout-side switches
  // (ev_enforce, ev_availability, ev_waitlist, ev_series_public) are all OFF until someone turns them on under Settings and switches.
  var ei = { tab: store.get("adm.ei", "events"), ctx: null, wl: null };
  var EI_TABS = [["events", "Events and tickets"], ["copy", "Copy and bulk edit"], ["sched", "Sales schedules"], ["inv", "Inventory"], ["wait", "Waitlist"],
    ["series", "Series and slots"], ["zones", "Zone rules"], ["settings", "Settings and switches"]];
  var EI_CHANNELS = [["web", "Web order page"], ["app", "Mobile app"], ["box_office", "Box office"]];
  var EI_FLAGS = [
    ["ev_enforce", "Enforce at checkout", "Turns on the database guard: suspended events, closed channels, sales windows, admin holds and per-customer limits stop an order. Off = everything here is stored and previewed only."],
    ["ev_availability", "Availability labels for the order page", "Lets the order page ask for Available / Few left / Sold out labels (and counts only if you allow them)."],
    ["ev_waitlist", "Sold-out waitlist sign-up", "Opens the public waitlist form for sold-out ticket types (also needs the waitlist switch below)."],
    ["ev_series_public", "Series and timed-entry slots on the order page", "Publishes series and slots that are marked published. Dormant until this is on."]];
  var EI_REASONS = { suspended_global: "All sales paused (kill switch)", suspended_event: "Event sales paused", channel_closed: "Not sold on this channel", outside_sales_window: "Outside every sales window",
    presale_code_required: "Presale: access code needed", sold_out: "Sold out" };
  function eiRpc(fn, args) {
    return rpc("tix", fn, args).catch(function (e) {
      if (/Could not find the function|schema cache/i.test(e && e.message || "")) { var n = new Error("Event setup is not installed on the server yet (backend 26-events-inventory.sql)."); n.notOn = true; throw n; }
      throw e;
    });
  }
  function eiLoad() { return eiRpc("ev_context", { p_app: APP }).then(function (c) { ei.ctx = c; return c; }); }
  function eiEvent(id) { return ei.ctx.events.filter(function (e) { return e.id === id; })[0]; }
  function eiAllTypes() { var out = []; ei.ctx.events.forEach(function (e) { e.types.forEach(function (t) { out.push({ ev: e, t: t }); }); }); return out; }
  function eiType(id) { return eiAllTypes().filter(function (x) { return x.t.id === id; })[0]; }
  function eiCan() { return ei.ctx && ei.ctx.can_edit !== false; }
  function eiEvOpts(sel, blank) { return (blank ? '<option value="">' + esc(blank) + "</option>" : "") + ei.ctx.events.map(function (e) { return '<option value="' + esc(e.id) + '"' + (e.id === sel ? " selected" : "") + ">" + esc(e.title) + " (" + fmtD(e.starts_at) + ")</option>"; }).join(""); }
  function eiTypeOpts(sel, evId) {
    return eiAllTypes().filter(function (x) { return !evId || x.ev.id === evId; }).map(function (x) { return '<option value="' + esc(x.t.id) + '"' + (x.t.id === sel ? " selected" : "") + ">" + esc(x.ev.title + " - " + x.t.name) + "</option>"; }).join("");
  }
  function eiStatusPill(e) { return pill(e.status === "published" ? "Published" : e.status === "unpublished" ? "Unpublished" : "Draft", e.status === "published" ? "ok" : "warn"); }
  function eiStatePill(st) {
    if (!st) return "";
    if (st.open) return pill("Open", "ok");
    return pill(EI_REASONS[st.reason] || st.reason, st.reason === "sold_out" ? "bad" : "warn");
  }
  function eiFmtVal(k, val) {
    if (val == null) return "none";
    if (/_cents$/.test(k)) return money(val);
    if (/(_at|_from|_to|_start|_end)$/.test(k) && typeof val === "string") return fmtDT(val);
    return String(val);
  }
  function eiDiff(r) {
    return Object.keys(r.after || {}).map(function (k) { return esc(k.replace(/_/g, " ")) + ": " + esc(eiFmtVal(k, (r.before || {})[k])) + " &rarr; <b>" + esc(eiFmtVal(k, r.after[k])) + "</b>"; }).join("<br>");
  }
  function eiChannels(arr) { return (arr || []).map(function (c) { return { web: "web", app: "app", box_office: "box office" }[c] || c; }).join(", ") || "none"; }
  function eiDraw() {
    if (!EI_TABS.some(function (t) { return t[0] === ei.tab; })) ei.tab = "events";
    var c = ei.ctx, flags = c.flags || {};
    main.innerHTML = '<div class="view"><div class="head"><div><h1>Event setup and inventory</h1><div class="muted">General admission. Times are shown in Eastern; each event keeps its own time zone.</div></div>' +
      '<div class="btns">' + (c.global_suspended ? pill("ALL SALES PAUSED", "bad") : "") +
      (eiCan() ? '<button type="button" class="btn ' + (c.global_suspended ? "" : "danger") + '" id="eiKill">' + (c.global_suspended ? "Resume all sales" : "Pause all sales (kill switch)") + "</button>" : "") + "</div></div>" +
      (flags.ev_enforce ? "" : '<div class="notice" role="note"><b>Stored, not enforced yet.</b> Pauses, schedules, channels and holds are saved here, but checkout ignores them until "Enforce at checkout" is switched on (Settings and switches). Nothing is sent to customers from this page.</div>') +
      '<div class="btns" role="tablist" aria-label="Event setup sections" style="margin:8px 0 14px">' + EI_TABS.map(function (t) {
        return '<button type="button" role="tab" class="btn sm' + (t[0] === ei.tab ? "" : " ghost") + '" data-eitab="' + t[0] + '" aria-selected="' + (t[0] === ei.tab) + '">' + esc(t[1]) + "</button>"; }).join("") +
      '</div><div id="eiBody" role="tabpanel"><p class="muted" role="status">Loading...</p></div></div>';
    $$("[data-eitab]").forEach(function (b) { on(b, "click", function () { ei.tab = b.dataset.eitab; store.set("adm.ei", ei.tab); return eiDraw(); }); });
    on("eiKill", "click", function () {
      var to = !c.global_suspended;
      return confirmAction({ title: to ? "Pause ALL ticket sales?" : "Resume all ticket sales?", danger: to, confirmLabel: to ? "Pause everything" : "Resume",
        message: to ? "Every event and every channel stops selling while this is on (once enforcement is on). Tickets already sold are not affected." : "Selling resumes everywhere that is otherwise open." }).then(function (reason) {
        if (!reason) return;
        return eiRpc("ev_set_suspend", { p_app: APP, p_event_id: null, p_suspended: to, p_reason: reason }).then(function (r) {
          toast(to ? "All sales paused" + (r.enforced ? "" : " (not enforced yet: the checkout switch is off)") : "Sales resumed"); return eiReload();
        });
      });
    });
    var body = $("#eiBody");
    return Promise.resolve(({ events: eiTabEvents, copy: eiTabCopy, sched: eiTabSched, inv: eiTabInv, wait: eiTabWait, series: eiTabSeries, zones: eiTabZones, settings: eiTabSettings })[ei.tab](body))
      .catch(function (e) { body.innerHTML = errBlock(e); });
  }
  function eiReload() { return eiLoad().then(eiDraw); }
  VIEWS.evinv = function () { return eiLoad().then(eiDraw); };

  // ----------------------------------------------------------------------------- tab: events and ticket types
  function eiEventPanel(e) {
    var can = eiCan();
    return '<section class="panel" aria-label="' + esc(e.title) + '"><div class="head"><div><h2>' + esc(e.title) + '</h2><div class="muted">' + esc(e.slug) + " - " + esc(e.kind) + (e.venue ? " - " + esc(e.venue) : "") + " - " + fmtDT(e.starts_at) +
      (e.ends_at ? " to " + fmtDT(e.ends_at) : "") + " - " + esc(e.timezone) + "</div></div><div class=\"btns\">" + eiStatusPill(e) + (e.suspended ? pill("Sales paused", "bad") : "") +
      (can ? '<button type="button" class="btn ghost sm" data-ei-edit="' + esc(e.id) + '">Edit event</button>' +
        (e.status === "published" ? '<button type="button" class="btn ghost sm" data-ei-st="unpublished" data-id="' + esc(e.id) + '">Unpublish</button>' :
          '<button type="button" class="btn ghost sm" data-ei-st="published" data-id="' + esc(e.id) + '">Publish</button>') +
        '<button type="button" class="btn sm" data-ei-tnew="' + esc(e.id) + '">Add ticket type</button>' : "") + "</div></div>" +
      '<div class="tablewrap" style="margin-top:10px"><table><thead><tr><th scope="col">Ticket type</th><th scope="col" class="num">Price</th><th scope="col" class="num">Capacity</th><th scope="col" class="num">Sold</th><th scope="col" class="num">On hold</th><th scope="col" class="num">Available</th>' +
      '<th scope="col" class="num">Per order</th><th scope="col" class="num">Per customer</th><th scope="col">Channels</th><th scope="col">Now</th><th scope="col"></th></tr></thead><tbody>' +
      (e.types.length ? e.types.map(function (t) {
        var st = t.state || {};
        return "<tr><td>" + esc(t.name) + "</td><td class=\"num\">" + money(t.price_cents) + '</td><td class="num">' + (t.capacity == null ? "No limit" : n0(t.capacity)) + '</td><td class="num">' + n0(t.sold) + '</td><td class="num">' + n0(t.admin_held) +
          '</td><td class="num">' + (st.available == null ? "-" : n0(st.available)) + '</td><td class="num">' + n0(t.per_order_max) + '</td><td class="num">' + (t.per_customer_max == null ? "-" : n0(t.per_customer_max)) + "</td><td>" + esc(eiChannels(t.channels)) +
          "</td><td>" + (t.sales_open ? eiStatePill(st) : pill("Off sale")) + "</td><td>" + (can ? '<button type="button" class="btn ghost sm" data-ei-tedit="' + esc(t.id) + '">Edit</button>' : "") + "</td></tr>";
      }).join("") : emptyRow(11, "No ticket types yet.")) + "</tbody></table></div></section>";
  }
  function eiTabEvents(body) {
    var list = ei.ctx.events;
    body.innerHTML = (eiCan() ? '<div class="btns" style="margin-bottom:10px"><button type="button" class="btn" id="eiNewEv">New event</button></div>' : "") +
      '<p class="hint">Draft events and events that are not published are invisible to the public. Publishing needs a start date and at least one ticket type. Ticket types also need "On sale" before anyone can buy.</p>' +
      (list.length ? list.map(eiEventPanel).join("") : '<div class="panel empty">No events yet.</div>');
    on("eiNewEv", "click", function () { return eiEditEvent(null); });
    $$("[data-ei-edit]", body).forEach(function (b) { on(b, "click", function () { return eiEditEvent(eiEvent(b.dataset.eiEdit)); }); });
    $$("[data-ei-st]", body).forEach(function (b) { on(b, "click", function () { return eiSetStatus(eiEvent(b.dataset.id), b.dataset.eiSt); }); });
    $$("[data-ei-tnew]", body).forEach(function (b) { on(b, "click", function () { return eiEditType(null, b.dataset.eiTnew); }); });
    $$("[data-ei-tedit]", body).forEach(function (b) { on(b, "click", function () { var x = eiType(b.dataset.eiTedit); return eiEditType(x.t, x.ev.id); }); });
  }
  function eiSetStatus(e, status) {
    var pub = status === "published";
    return confirmAction({ title: pub ? "Publish this event?" : "Unpublish this event?", confirmLabel: pub ? "Publish" : "Unpublish", danger: !pub,
      message: pub ? "<b>" + esc(e.title) + "</b> becomes visible to the public once its ticket types are on sale." : "<b>" + esc(e.title) + "</b> disappears from the app and ordering site. Tickets already sold still scan." }).then(function (reason) {
      if (!reason) return;
      return eiRpc("ev_save_event", { p_app: APP, p_event: { id: e.id, status: status, _reason: reason } }).then(function () { toast(pub ? "Event published" : "Event unpublished"); return eiReload(); });
    });
  }
  function eiEditEvent(ev) {
    var d = ev || { kind: "signature", sold_in_app: true, status: "draft", timezone: "America/New_York" };
    var orig = d.status;
    return openDialog({ title: ev ? "Edit event" : "New event", wide: true,
      body: '<div class="form">' + fld("ev_title", "Title", "text", d.title, { required: true, wide: true }) + fld("ev_slug", "Short name for links", "text", d.slug, { required: true, hint: "Lower case letters, numbers and dashes" }) +
        fld("ev_kind", "Kind", "select", d.kind, { options: EVENT_KINDS }) + fld("ev_venue", "Venue", "text", d.venue) + fld("ev_tz", "Time zone", "text", d.timezone, { hint: "e.g. America/New_York" }) +
        fld("ev_start", "Starts", "datetime-local", toLocalInput(d.starts_at)) + fld("ev_end", "Ends", "datetime-local", toLocalInput(d.ends_at)) +
        fld("ev_doors", "Doors open (optional)", "datetime-local", toLocalInput(d.doors_at)) + fld("ev_ann", "Show on the order page from (optional)", "datetime-local", toLocalInput(d.announce_at)) +
        fld("ev_desc", "Description (up to 4000 characters)", "textarea", d.description || "", { wide: true, attrs: ' rows="4" maxlength="4000"' }) +
        fld("ev_img", "Image address", "url", d.image_url || "", { wide: true, hint: "https only" }) +
        fld("ev_pcm", "Most tickets one customer can buy (all types)", "number", d.per_customer_max == null ? "" : d.per_customer_max, { attrs: ' min="1"', hint: "Blank = no limit" }) +
        fld("ev_age", "Age restriction (optional)", "text", d.age_restriction || "", { hint: "e.g. 21+" }) +
        fld("ev_conf", "Confirmation message (shown after purchase)", "textarea", d.confirmation_message || "", { wide: true, attrs: ' rows="2" maxlength="4000"' }) +
        fld("ev_notes", "Internal notes (staff only)", "textarea", d.internal_notes || "", { wide: true, attrs: ' rows="2" maxlength="2048"' }) +
        fld("ev_sold", "Sold in this app", "check", d.sold_in_app) + fld("ev_ext", "Outside seller link", "url", d.external_url || "", { hint: "Only when not sold in the app" }) +
        fld("ev_status", "Status", "select", d.status, { options: [["draft", "Draft (not visible)"], ["published", "Published"], ["unpublished", "Unpublished"]] }) + "</div>",
      buttons: [{ label: "Save event", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) {
        if (!v(b, "ev_title")) return "Enter a title.";
        if (!/^[a-z0-9][a-z0-9-]{1,80}$/.test(v(b, "ev_slug"))) return "The short name can only have lower case letters, numbers and dashes.";
        var s = v(b, "ev_start"), en = v(b, "ev_end"); if (s && en && new Date(en) <= new Date(s)) return "The end must be after the start.";
        if (v(b, "ev_img") && !/^https:\/\//i.test(v(b, "ev_img"))) return "The image address must start with https://";
        if (v(b, "ev_ext") && !/^https:\/\//i.test(v(b, "ev_ext"))) return "The outside seller link must start with https://";
        if (!isInt(v(b, "ev_pcm"), 1)) return "The customer limit must be a whole number of 1 or more.";
        if (v(b, "ev_status") === "published" && !v(b, "ev_start")) return "Add a start date before publishing.";
      },
      collect: function (b) {
        var o = { title: v(b, "ev_title"), slug: v(b, "ev_slug"), kind: v(b, "ev_kind"), venue: v(b, "ev_venue") || null, timezone: v(b, "ev_tz") || "America/New_York",
          starts_at: fromLocalInput(v(b, "ev_start")), ends_at: fromLocalInput(v(b, "ev_end")), doors_at: fromLocalInput(v(b, "ev_doors")), announce_at: fromLocalInput(v(b, "ev_ann")),
          description: v(b, "ev_desc") || null, image_url: v(b, "ev_img") || null, per_customer_max: intOrNull(v(b, "ev_pcm")), age_restriction: v(b, "ev_age") || null,
          confirmation_message: v(b, "ev_conf") || null, internal_notes: v(b, "ev_notes") || null, sold_in_app: v(b, "ev_sold"), external_url: v(b, "ev_ext") || null };
        if (ev) o.id = ev.id;
        if (!ev || v(b, "ev_status") !== orig) o.status = v(b, "ev_status");
        return o;
      } }).then(function (o) {
      if (!o) return;
      var needs = o.status && o.status !== "draft" && ev;
      return (needs ? confirmAction({ title: o.status === "published" ? "Publish this event?" : "Unpublish this event?", message: "<b>" + esc(o.title) + "</b>", confirmLabel: "Confirm" }) : Promise.resolve("")).then(function (reason) {
        if (reason === null) return;
        if (reason) o._reason = reason;
        return eiRpc("ev_save_event", { p_app: APP, p_event: o }).then(function () { toast("Event saved"); return eiReload(); });
      });
    });
  }
  function eiEditType(t, eventId) {
    var d = t || { kind: "ticket", per_order_max: 10, price_cents: 0, fee_cents: 0, tax_rate_bp: 0, scan_rule: "once", sales_open: false, zones: ["general"], channels: ["web", "app", "box_office"], sort: 0 };
    return openDialog({ title: t ? "Edit ticket type" : "Add ticket type", wide: true,
      body: '<div class="form">' + fld("tt_name", "Name", "text", d.name, { required: true, wide: true }) + fld("tt_kind", "Kind", "select", d.kind, { options: TYPE_KINDS }) +
        fld("tt_price", "Price (USD)", "text", dollars(d.price_cents)) + fld("tt_fee", "Service fee per ticket (USD)", "text", dollars(d.fee_cents || 0)) +
        fld("tt_tax", "Tax rate (%)", "text", ((d.tax_rate_bp || 0) / 100).toFixed(2)) + fld("tt_cap", "Capacity", "number", d.capacity == null ? "" : d.capacity, { attrs: ' min="0"', hint: "Blank = no limit. Cannot go below sold + on hold." }) +
        fld("tt_pom", "Most per order", "number", d.per_order_max, { attrs: ' min="1"' }) + fld("tt_pcm", "Most per customer", "number", d.per_customer_max == null ? "" : d.per_customer_max, { attrs: ' min="1"', hint: "Blank = no limit" }) +
        '<div class="field wide"><label>Sold through</label><div>' + EI_CHANNELS.map(function (c) { return '<label class="check" style="margin-right:14px"><input type="checkbox" id="tt_ch_' + c[0] + '"' + ((d.channels || []).indexOf(c[0]) >= 0 ? " checked" : "") + "> " + esc(c[1]) + "</label>"; }).join("") + "</div></div>" +
        fld("tt_vf", "Valid from (session start, optional)", "datetime-local", toLocalInput(d.valid_from)) + fld("tt_vt", "Valid until (optional)", "datetime-local", toLocalInput(d.valid_to)) +
        fld("tt_scan", "Scan rule", "select", d.scan_rule, { options: [["once", "Once"], ["once_per_day", "Once per day"], ["in_out", "In and out"]] }) +
        fld("tt_zones", "Zones (comma separated)", "text", (d.zones || ["general"]).join(", ")) + fld("tt_gl", "GL code", "text", d.gl_code || "") + fld("tt_sort", "Display order", "number", d.sort || 0) +
        fld("tt_desc", "Description", "textarea", d.description || "", { wide: true, attrs: ' rows="2"' }) + fld("tt_img", "Image address", "url", d.image_url || "", { wide: true }) +
        fld("tt_parent", "Needs an event ticket first (add-on)", "check", d.requires_parent) + fld("tt_open", "On sale", "check", d.sales_open, { hint: "Also needs the event published and any sales window open." }) + "</div>" +
        ((d.sales_start || d.sales_end) ? '<div class="notice warn">This ticket type still has a plain sales start or end set elsewhere. It is enforced together with the schedules, so clear it if you want the schedules alone to decide.</div>' : ""),
      buttons: [{ label: "Save ticket type", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) {
        if (!v(b, "tt_name")) return "Enter a name.";
        if (isNaN(toCents(v(b, "tt_price")))) return "Enter a price like 25.00.";
        if (v(b, "tt_fee") && isNaN(toCents(v(b, "tt_fee")))) return "Enter a fee like 2.50.";
        var tax = Number(v(b, "tt_tax") || 0); if (!(tax >= 0 && tax <= 50)) return "Tax rate must be between 0 and 50.";
        if (!isInt(v(b, "tt_cap"), 0)) return "Capacity must be a whole number."; if (!isInt(v(b, "tt_pom"), 1)) return "Per-order limit must be 1 or more."; if (!isInt(v(b, "tt_pcm"), 1)) return "Per-customer limit must be 1 or more.";
        if (!EI_CHANNELS.some(function (c) { return v(b, "tt_ch_" + c[0]); })) return "Pick at least one channel.";
        if (v(b, "tt_vf") && v(b, "tt_vt") && new Date(v(b, "tt_vt")) <= new Date(v(b, "tt_vf"))) return "Valid until must be after valid from.";
      },
      collect: function (b) {
        var o = { event_id: eventId, name: v(b, "tt_name"), kind: v(b, "tt_kind"), price_cents: toCents(v(b, "tt_price")), fee_cents: v(b, "tt_fee") ? toCents(v(b, "tt_fee")) : 0,
          tax_rate_bp: Math.round(Number(v(b, "tt_tax") || 0) * 100), capacity: intOrNull(v(b, "tt_cap")), per_order_max: Number(v(b, "tt_pom")), per_customer_max: intOrNull(v(b, "tt_pcm")),
          channels: EI_CHANNELS.filter(function (c) { return v(b, "tt_ch_" + c[0]); }).map(function (c) { return c[0]; }), valid_from: fromLocalInput(v(b, "tt_vf")), valid_to: fromLocalInput(v(b, "tt_vt")),
          scan_rule: v(b, "tt_scan"), zones: v(b, "tt_zones").split(",").map(function (z) { return z.trim().toLowerCase(); }).filter(Boolean), gl_code: v(b, "tt_gl") || null,
          sort: Number(v(b, "tt_sort") || 0), description: v(b, "tt_desc") || null, image_url: v(b, "tt_img") || null, requires_parent: v(b, "tt_parent"), sales_open: v(b, "tt_open") };
        if (!o.zones.length) o.zones = ["general"];
        if (t) o.id = t.id;
        return o;
      } }).then(function (o) {
      if (!o) return;
      return eiRpc("ev_save_type", { p_app: APP, p_type: o }).then(function () { toast("Ticket type saved"); return eiReload(); });
    });
  }

  // ----------------------------------------------------------------------------- tab: copy, mass copy, bulk edit, undo log
  function eiTabCopy(body) {
    var evs = ei.ctx.events, can = eiCan();
    body.innerHTML = (can ? "" : '<p class="hint">View only.</p>') +
      '<section class="panel"><h2>Copy one event</h2><p class="hint">Makes a draft copy: ticket types, sales windows and zone rules come along, dates move by the same amount as the start. Copies are never on sale or published.</p><div class="form">' +
      fld("cp_ev", "Event to copy", "select", "", { html: eiEvOpts("", "Choose an event") }) + fld("cp_title", "New title (blank = add (copy))", "text", "") + fld("cp_slug", "New short name (blank = automatic)", "text", "") +
      fld("cp_start", "New start", "datetime-local", "") + "</div><div class=\"btns\"><button type=\"button\" class=\"btn\" id=\"cpGo\"" + (can ? "" : " disabled") + ">Copy event</button></div></section>" +
      '<section class="panel"><h2>Mass copy to new dates</h2><p class="hint">Creates one draft per matching date and start time, in the event\'s own time zone. Preview first. Up to 200 at a time.</p><div class="form">' +
      fld("mc_ev", "Event to copy", "select", "", { html: eiEvOpts("", "Choose an event") }) + fld("mc_from", "From date", "date", "") + fld("mc_to", "To date", "date", "") +
      '<div class="field wide"><label>Days of the week (none ticked = every day)</label><div>' + ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(function (d, i) { return '<label class="check" style="margin-right:12px"><input type="checkbox" class="mcDay" value="' + i + '"> ' + d + "</label>"; }).join("") + "</div></div>" +
      fld("mc_times", "Start times (HH:MM, comma separated)", "text", "10:00", { wide: true }) + '</div><div class="btns"><button type="button" class="btn ghost" id="mcPrev">Preview</button><button type="button" class="btn" id="mcGo" disabled>Create these copies</button></div><div id="mcOut"></div></section>' +
      '<section class="panel"><h2>Bulk edit across events</h2><p class="hint">Pick events, choose what changes, preview every row, then apply with a reason. Every applied batch can be undone below.</p>' +
      '<div class="tablewrap" style="max-height:220px;overflow:auto"><table><thead><tr><th scope="col"></th><th scope="col">Event</th><th scope="col">Starts</th><th scope="col">Status</th></tr></thead><tbody>' +
      (evs.length ? evs.map(function (e) { return '<tr><td><input type="checkbox" class="beEv" value="' + esc(e.id) + '" aria-label="Select ' + esc(e.title) + '"></td><td>' + esc(e.title) + "</td><td>" + fmtDT(e.starts_at) + "</td><td>" + eiStatusPill(e) + "</td></tr>"; }).join("") : emptyRow(4, "No events.")) + "</tbody></table></div>" +
      '<div class="form" style="margin-top:10px">' + fld("be_filter", "Only ticket types whose name contains", "text", "", { hint: "Blank = all ticket types" }) +
      fld("be_pct", "Change prices by (%)", "text", "", { hint: "e.g. 10 or -5" }) + fld("be_delta", "Change prices by (USD)", "text", "", { hint: "e.g. 5 or -2.50" }) + fld("be_price", "Set price to (USD)", "text", "") +
      fld("be_cap", "Set capacity to", "number", "", { attrs: ' min="0"' }) + fld("be_capd", "Add to capacity", "number", "", { hint: "negative to reduce" }) + fld("be_pom", "Set most per order", "number", "", { attrs: ' min="1"' }) +
      fld("be_open", "Ticket types on sale", "select", "", { options: [["", "Leave as is"], ["true", "Turn on sale"], ["false", "Take off sale"]] }) + fld("be_status", "Event status", "select", "", { options: [["", "Leave as is"], ["published", "Publish"], ["unpublished", "Unpublish"], ["draft", "Draft"]] }) +
      fld("be_days", "Move dates by (days)", "number", "", { hint: "negative = earlier; also moves ticket windows and schedules" }) + fld("be_hours", "and hours", "number", "") + fld("be_venue", "Set venue to", "text", "") + '</div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="bePrev">Preview changes</button><button type="button" class="btn" id="beGo" disabled>Apply with a reason</button></div><div id="beOut"></div></section>' +
      '<section class="panel"><h2>Change log and undo</h2><div id="clOut"><p class="muted">Loading...</p></div></section>';
    function selIds() { return $$(".beEv", body).filter(function (x) { return x.checked; }).map(function (x) { return x.value; }); }
    on("cpGo", "click", function () {
      var id = $("#cp_ev").value, st = $("#cp_start").value;
      if (!id) throw new Error("Choose an event to copy."); if (!st) throw new Error("Choose the new start.");
      var o = { title: $("#cp_title").value.trim() || null, slug: $("#cp_slug").value.trim() || null, starts_at: fromLocalInput(st) };
      return eiRpc("ev_copy_event", { p_app: APP, p_event_id: id, p_opts: o }).then(function (r) { toast("Draft copy created: " + r.slug); return eiReload(); });
    });
    function mcSpec() {
      var times = $("#mc_times").value.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
      return { from: $("#mc_from").value, to: $("#mc_to").value, weekdays: $$(".mcDay", body).filter(function (x) { return x.checked; }).map(function (x) { return Number(x.value); }), times: times };
    }
    on("mcPrev", "click", function () {
      var id = $("#mc_ev").value; if (!id) throw new Error("Choose an event to copy.");
      return eiRpc("ev_mass_copy", { p_app: APP, p_event_id: id, p_spec: mcSpec(), p_apply: false }).then(function (r) {
        $("#mcOut").innerHTML = '<p><b>' + n0(r.count) + " copies</b> would be created (" + esc(r.timezone) + ")</p>" + table([["Starts", function (x) { return esc(x.local); }], ["Short name", function (x) { return '<span class="mono">' + esc(x.slug) + "</span>"; }]], r.rows, "None");
        $("#mcGo").disabled = !can || !r.count;
      });
    });
    on("mcGo", "click", function () {
      var id = $("#mc_ev").value;
      return confirmAction({ title: "Create the copies?", message: "These are created as drafts. You can undo the batch from the change log.", confirmLabel: "Create copies" }).then(function (reason) {
        if (!reason) return; var spec = mcSpec(); spec._reason = reason;
        return eiRpc("ev_mass_copy", { p_app: APP, p_event_id: id, p_spec: spec, p_apply: true }).then(function (r) { toast(n0(r.count) + " draft events created"); return eiReload(); });
      });
    });
    function beChanges() {
      var c = {}, f = function (id) { return $("#" + id).value.trim(); };
      if (f("be_pct")) { if (isNaN(Number(f("be_pct")))) throw new Error("The percent change must be a number."); c.price_pct = Number(f("be_pct")); }
      if (f("be_delta")) { if (isNaN(toCents(f("be_delta")))) throw new Error("The dollar change must be a number."); c.price_delta_cents = toCents(f("be_delta")); }
      if (f("be_price")) { if (isNaN(toCents(f("be_price")))) throw new Error("The new price must be a number."); c.price_cents = toCents(f("be_price")); }
      if (f("be_cap") !== "") c.capacity = Number(f("be_cap")); if (f("be_capd") !== "") c.capacity_delta = Number(f("be_capd")); if (f("be_pom") !== "") c.per_order_max = Number(f("be_pom"));
      if (f("be_open")) c.sales_open = f("be_open") === "true"; if (f("be_status")) c.status = f("be_status"); if (f("be_venue")) c.venue = f("be_venue");
      var mins = Number(f("be_days") || 0) * 1440 + Number(f("be_hours") || 0) * 60; if (mins) c.shift_minutes = Math.round(mins);
      if (!Object.keys(c).length) throw new Error("Choose at least one change.");
      return c;
    }
    function beRun(apply, reason) {
      var ids = selIds(); if (!ids.length) throw new Error("Tick at least one event.");
      var filt = f_("be_filter") ? { type_name: f_("be_filter") } : {};
      return eiRpc("ev_bulk_edit", { p_app: APP, p_event_ids: ids, p_changes: beChanges(), p_filter: filt, p_apply: apply, p_reason: reason || null });
    }
    function f_(id) { return $("#" + id).value.trim(); }
    on("bePrev", "click", function () {
      return beRun(false).then(function (r) {
        $("#beOut").innerHTML = '<p><b>' + n0(r.row_count) + " rows</b> would change" + (r.error_count ? ", <b>" + n0(r.error_count) + " have problems</b> (fix them or untick those events before applying)" : "") + ".</p>" +
          table([["Item", function (x) { return esc(x.kind.replace("_", " ")) + ": " + esc(x.label); }], ["Change", eiDiff], ["Problem", function (x) { return x.error ? pill(x.error, "bad") : ""; }]], r.rows, "Nothing would change.");
        $("#beGo").disabled = !can || !r.row_count || r.error_count > 0;
      });
    });
    on("beGo", "click", function () {
      return confirmAction({ title: "Apply this bulk edit?", message: "The preview you just saw is applied exactly. You can undo the batch from the change log.", confirmLabel: "Apply" }).then(function (reason) {
        if (!reason) return;
        return beRun(true, reason).then(function (r) { toast(n0(r.row_count) + " rows changed"); return eiReload(); });
      });
    });
    return eiRpc("ev_change_log_list", { p_app: APP, p_limit: 50 }).then(function (rows) {
      $("#clOut").innerHTML = table([["When", function (x) { return fmtDT(x.at); }], ["What", function (x) { return esc(String(x.action).replace("_", " ")); }], ["Rows", function (x) { return n0(x.rows); }],
        ["Reason", function (x) { return esc(x.reason || ""); }], ["Items", function (x) { return esc((x.labels || []).join("; ")); }],
        ["", function (x) { return x.undone ? pill("Undone") : (can ? '<button type="button" class="btn ghost sm" data-undo="' + esc(x.batch_id) + '">Undo</button>' : ""); }]], rows || [], "Nothing has been changed in bulk yet.");
      $$("[data-undo]", body).forEach(function (b) { on(b, "click", function () {
        return confirmAction({ title: "Undo this batch?", danger: true, confirmLabel: "Undo", message: "Edited rows go back to what they were (unless changed again since). Copies are deleted if they have no orders and are not published." }).then(function (reason) {
          if (!reason) return;
          return eiRpc("ev_undo_batch", { p_app: APP, p_batch: b.dataset.undo, p_reason: reason }).then(function (r) { toast("Restored " + r.restored + ", deleted " + r.deleted + ", left " + r.skipped); return eiReload(); });
        });
      }); });
    });
  }

  // ----------------------------------------------------------------------------- tab: sales schedules
  function eiTabSched(body) {
    var can = eiCan(), rows = [];
    eiAllTypes().forEach(function (x) { (x.t.windows || []).forEach(function (w) { rows.push({ ev: x.ev, t: x.t, w: w }); }); });
    body.innerHTML = (can ? '<div class="btns" style="margin-bottom:10px"><button type="button" class="btn" id="swNew">Add a sales window</button></div>' : "") +
      '<p class="hint">A ticket type with at least one window sells only inside a <b>public</b> window, on the channels ticked for it. A <b>presale</b> window is unlocked by an access code made on the Products and pricing page (Access codes); the code check itself lives there. Ticket types with no window keep their plain on-sale switch.</p>' +
      table([["Event / ticket type", function (r) { return esc(r.ev.title) + " - " + esc(r.t.name); }], ["Kind", function (r) { return pill(r.w.kind, r.w.kind === "presale" ? "warn" : "ok"); }], ["Label", function (r) { return esc(r.w.label || ""); }],
        ["Opens", function (r) { return fmtDT(r.w.starts_at); }], ["Closes", function (r) { return fmtDT(r.w.ends_at); }], ["Channels", function (r) { return esc(eiChannels(r.w.channels)); }],
        ["Access offer", function (r) { return r.w.access_offer_id ? '<span class="mono">' + esc(String(r.w.access_offer_id).slice(0, 8)) + "</span>" : "-"; }], ["Active", function (r) { return r.w.active ? pill("Yes", "ok") : pill("No"); }],
        ["", function (r) { return can ? '<button type="button" class="btn ghost sm" data-sw-edit="' + esc(r.w.id) + '">Edit</button> <button type="button" class="btn ghost sm" data-sw-del="' + esc(r.w.id) + '">Delete</button>' : ""; }]], rows, "No sales windows yet.") +
      '<section class="panel" style="margin-top:14px"><h2>Check a moment</h2><p class="hint">What would a buyer see for a ticket type, on a channel, at a given time?</p><div class="form">' +
      fld("ck_type", "Ticket type", "select", "", { html: eiTypeOpts("") }) + fld("ck_ch", "Channel", "select", "web", { options: EI_CHANNELS }) + fld("ck_at", "At", "datetime-local", toLocalInput(new Date().toISOString())) +
      '</div><div class="btns"><button type="button" class="btn ghost" id="ckGo">Check</button></div><div id="ckOut"></div></section>';
    function find(id) { var out; rows.forEach(function (r) { if (r.w.id === id) out = r; }); return out; }
    on("swNew", "click", function () { return eiEditWindow(null); });
    $$("[data-sw-edit]", body).forEach(function (b) { on(b, "click", function () { return eiEditWindow(find(b.dataset.swEdit)); }); });
    $$("[data-sw-del]", body).forEach(function (b) { on(b, "click", function () {
      return confirmAction({ title: "Delete this window?", danger: true, confirmLabel: "Delete", message: "Without it the ticket type follows its remaining windows (or its on-sale switch if none)." }).then(function (reason) {
        if (!reason) return; return eiRpc("ev_delete_window", { p_app: APP, p_window_id: b.dataset.swDel }).then(function () { toast("Window deleted"); return eiReload(); });
      });
    }); });
    on("ckGo", "click", function () {
      if (!$("#ck_type").value) throw new Error("Choose a ticket type.");
      return eiRpc("ev_check_state", { p_app: APP, p_ticket_type_id: $("#ck_type").value, p_channel: $("#ck_ch").value, p_at: fromLocalInput($("#ck_at").value) }).then(function (s) {
        $("#ckOut").innerHTML = '<div class="notice">' + eiStatePill(s) + " Available: " + (s.available == null ? "no limit" : n0(s.available)) + (s.next_on_sale_at ? ". Next public window opens " + fmtDT(s.next_on_sale_at) : "") + "</div>";
      });
    });
  }
  function eiEditWindow(r) {
    var w = r ? r.w : { kind: "public", channels: ["web", "app", "box_office"], active: true };
    return openDialog({ title: r ? "Edit sales window" : "Add a sales window", wide: true,
      body: '<div class="form">' + (r ? "" : fld("sw_type", "Ticket type", "select", "", { html: eiTypeOpts(""), wide: true })) +
        fld("sw_kind", "Kind", "select", w.kind, { options: [["public", "Public on-sale"], ["presale", "Presale (access code)"]] }) + fld("sw_label", "Label (optional)", "text", w.label || "") +
        fld("sw_from", "Opens", "datetime-local", toLocalInput(w.starts_at), { required: true }) + fld("sw_to", "Closes", "datetime-local", toLocalInput(w.ends_at), { required: true }) +
        '<div class="field wide"><label>Channels</label><div>' + EI_CHANNELS.map(function (c) { return '<label class="check" style="margin-right:14px"><input type="checkbox" id="sw_ch_' + c[0] + '"' + (w.channels.indexOf(c[0]) >= 0 ? " checked" : "") + "> " + esc(c[1]) + "</label>"; }).join("") + "</div></div>" +
        fld("sw_offer", "Access offer id (presale only)", "text", w.access_offer_id || "", { wide: true, hint: ei.ctx.pp_access_available ? "Paste the offer id from Products and pricing, Access codes. Leave blank for any presale." : "Access codes are not installed on the server yet." }) +
        fld("sw_active", "Active", "check", w.active) + "</div>",
      buttons: [{ label: "Save window", value: "save" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) {
        if (!r && !v(b, "sw_type")) return "Choose a ticket type."; if (!v(b, "sw_from") || !v(b, "sw_to")) return "Enter both times.";
        if (new Date(v(b, "sw_to")) <= new Date(v(b, "sw_from"))) return "It must close after it opens.";
        if (!EI_CHANNELS.some(function (c) { return v(b, "sw_ch_" + c[0]); })) return "Pick at least one channel.";
        if (v(b, "sw_offer") && !/^[0-9a-f-]{36}$/i.test(v(b, "sw_offer"))) return "The access offer id is a 36-character id.";
      },
      collect: function (b) {
        var o = { kind: v(b, "sw_kind"), label: v(b, "sw_label") || null, starts_at: fromLocalInput(v(b, "sw_from")), ends_at: fromLocalInput(v(b, "sw_to")), active: v(b, "sw_active"),
          channels: EI_CHANNELS.filter(function (c) { return v(b, "sw_ch_" + c[0]); }).map(function (c) { return c[0]; }), access_offer_id: v(b, "sw_offer") || null };
        if (r) o.id = w.id; else o.ticket_type_id = v(b, "sw_type");
        return o;
      } }).then(function (o) {
      if (!o) return;
      return eiRpc("ev_save_window", { p_app: APP, p_window: o }).then(function () { toast("Window saved"); return eiReload(); });
    });
  }

  // ----------------------------------------------------------------------------- tab: inventory
  function eiHoldDialog(x, kind) {
    var labels = (ei.ctx.labels || []).filter(function (l) { return l.kind === kind; });
    return openDialog({ title: (kind === "hold" ? "Hold tickets: " : "Kill tickets: ") + x.t.name,
      body: '<div class="notice">' + (kind === "hold" ? "Held tickets cannot be bought until you release them." : "Killed tickets are removed from sale (for example equipment or sightlines). Release them to bring them back.") +
        " Open now: <b>" + n0((x.t.state || {}).available) + "</b>.</div><div class=\"form\">" + fld("hd_qty", "How many", "number", 1, { attrs: ' min="1"', required: true }) +
        fld("hd_label", "Label", "text", labels[0] ? labels[0].name : (kind === "hold" ? "House" : "Kill"), { required: true, attrs: ' list="hdLabels"' }) + "<datalist id=\"hdLabels\">" + labels.map(function (l) { return '<option value="' + esc(l.name) + '">'; }).join("") + "</datalist>" +
        fld("hd_note", "Note (optional)", "text", "", { wide: true }) + "</div>",
      buttons: [{ label: kind === "hold" ? "Place hold" : "Kill tickets", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!isInt(v(b, "hd_qty"), 1) || !v(b, "hd_qty")) return "Enter a whole number of 1 or more."; if (!v(b, "hd_label")) return "Enter a label."; },
      collect: function (b) { return { qty: Number(v(b, "hd_qty")), label: v(b, "hd_label"), note: v(b, "hd_note") || null }; } }).then(function (o) {
      if (!o) return;
      return eiRpc("ev_place_hold", { p_app: APP, p_ticket_type_id: x.t.id, p_kind: kind, p_qty: o.qty, p_label: o.label, p_note: o.note }).then(function () { toast(kind === "hold" ? "Hold placed" : "Tickets killed"); return eiReload(); });
    });
  }
  function eiTabInv(body) {
    var can = eiCan(), types = eiAllTypes(), holds = [], adds = [];
    types.forEach(function (x) { (x.t.holds || []).forEach(function (h) { holds.push({ x: x, h: h }); }); (x.t.adds || []).forEach(function (a) { adds.push({ x: x, a: a }); }); });
    body.innerHTML = '<p class="hint">Holds and kills take a number of tickets out of what can be sold, with a label. Counts here use live sales plus unexpired carts. Scheduled adds raise the capacity at the time you pick (use "Apply due adds now" if the time has already passed).</p>' +
      table([["Event / ticket type", function (x) { return esc(x.ev.title) + " - " + esc(x.t.name); }], ["Capacity", function (x) { return x.t.capacity == null ? "No limit" : n0(x.t.capacity); }, 1], ["Sold", function (x) { return n0(x.t.sold); }, 1],
        ["In carts", function (x) { return n0(Math.max(0, x.t.sold_held - x.t.sold)); }, 1], ["On hold or kill", function (x) { return n0(x.t.admin_held); }, 1], ["Available", function (x) { return (x.t.state || {}).available == null ? "-" : n0(x.t.state.available); }, 1],
        ["Now", function (x) { return x.t.sales_open ? eiStatePill(x.t.state) : pill("Off sale"); }],
        ["", function (x) { return can ? '<button type="button" class="btn ghost sm" data-hold="' + esc(x.t.id) + '">Hold</button> <button type="button" class="btn ghost sm" data-kill="' + esc(x.t.id) + '">Kill</button> <button type="button" class="btn ghost sm" data-add="' + esc(x.t.id) + '">Schedule add</button>' : ""; }]], types, "No ticket types.") +
      '<section class="panel" style="margin-top:14px"><h2>Active holds and kills</h2>' + table([["Ticket type", function (r) { return esc(r.x.ev.title) + " - " + esc(r.x.t.name); }], ["Kind", function (r) { return pill(r.h.kind, r.h.kind === "kill" ? "bad" : "warn"); }], ["Label", function (r) { return esc(r.h.label); }],
        ["Tickets", function (r) { return n0(r.h.qty); }, 1], ["Since", function (r) { return fmtDT(r.h.created_at); }], ["Note", function (r) { return esc(r.h.note || ""); }],
        ["", function (r) { return can ? '<button type="button" class="btn ghost sm" data-rel="' + esc(r.h.id) + '">Release</button>' : ""; }]], holds, "Nothing is on hold.") + "</section>" +
      '<section class="panel"><div class="head"><h2>Scheduled inventory adds</h2>' + (can ? '<button type="button" class="btn ghost sm" id="addRun">Apply due adds now</button>' : "") + "</div>" +
      table([["Ticket type", function (r) { return esc(r.x.ev.title) + " - " + esc(r.x.t.name); }], ["Add", function (r) { return "+" + n0(r.a.qty); }, 1], ["When", function (r) { return fmtDT(r.a.apply_at); }], ["Note", function (r) { return esc(r.a.note || ""); }],
        ["", function (r) { return can ? '<button type="button" class="btn ghost sm" data-addx="' + esc(r.a.id) + '">Cancel</button>' : ""; }]], adds, "No adds scheduled.") + "</section>" +
      '<section class="panel"><h2>Pause sales for one event</h2>' + table([["Event", function (e) { return esc(e.title); }], ["Sales", function (e) { return e.suspended ? pill("Paused", "bad") + " " + esc(e.suspend_reason || "") : pill("Open", "ok"); }],
        ["", function (e) { return can ? '<button type="button" class="btn ' + (e.suspended ? "" : "danger") + ' sm" data-susp="' + esc(e.id) + '">' + (e.suspended ? "Resume sales" : "Pause sales") + "</button>" : ""; }]], ei.ctx.events, "No events.") + "</section>" +
      '<section class="panel"><h2>Hold and kill labels</h2><p class="hint">Labels are suggestions with a colour; you can also type a new label when placing a hold. Kill labels can be "counted" (still count in capacity totals) or not.</p>' +
      table([["Kind", function (l) { return pill(l.kind, l.kind === "kill" ? "bad" : "warn"); }], ["Label", function (l) { return '<span style="border-left:10px solid ' + esc(l.color) + ';padding-left:6px">' + esc(l.name) + "</span>"; }], ["Counted in capacity", function (l) { return l.counts_as_capacity ? "Yes" : "No"; }]], ei.ctx.labels || [], "No labels yet.") +
      (can ? '<div class="btns"><button type="button" class="btn ghost sm" id="lbNew">Add a label</button></div>' : "") + "</section>";
    $$("[data-hold]", body).forEach(function (b) { on(b, "click", function () { return eiHoldDialog(eiType(b.dataset.hold), "hold"); }); });
    $$("[data-kill]", body).forEach(function (b) { on(b, "click", function () { return eiHoldDialog(eiType(b.dataset.kill), "kill"); }); });
    $$("[data-rel]", body).forEach(function (b) { on(b, "click", function () {
      return confirmAction({ title: "Release this hold?", reason: false, confirmLabel: "Release", message: "The tickets go back on sale." }).then(function (ok) {
        if (!ok) return; return eiRpc("ev_release_hold", { p_app: APP, p_hold_id: b.dataset.rel }).then(function () { toast("Released"); return eiReload(); });
      });
    }); });
    $$("[data-add]", body).forEach(function (b) { on(b, "click", function () {
      var x = eiType(b.dataset.add);
      return openDialog({ title: "Schedule an inventory add: " + x.t.name, body: '<div class="form">' + fld("ad_qty", "Tickets to add", "number", 10, { attrs: ' min="1"', required: true }) + fld("ad_at", "Add them at", "datetime-local", "", { required: true }) + fld("ad_note", "Note", "text", "", { wide: true }) + "</div>",
        buttons: [{ label: "Schedule", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
        validate: function (bb) { if (!isInt(v(bb, "ad_qty"), 1) || !v(bb, "ad_qty")) return "Enter a whole number of 1 or more."; if (!v(bb, "ad_at")) return "Choose when."; },
        collect: function (bb) { return { qty: Number(v(bb, "ad_qty")), at: fromLocalInput(v(bb, "ad_at")), note: v(bb, "ad_note") || null }; } }).then(function (o) {
        if (!o) return; return eiRpc("ev_schedule_add", { p_app: APP, p_ticket_type_id: x.t.id, p_qty: o.qty, p_apply_at: o.at, p_note: o.note }).then(function () { toast("Add scheduled"); return eiReload(); });
      });
    }); });
    $$("[data-addx]", body).forEach(function (b) { on(b, "click", function () { return eiRpc("ev_cancel_add", { p_app: APP, p_add_id: b.dataset.addx }).then(function () { toast("Cancelled"); return eiReload(); }); }); });
    on("addRun", "click", function () { return eiRpc("ev_run_adds", { p_app: APP }).then(function (r) { toast(n0(r.applied) + " add(s) applied"); return eiReload(); }); });
    $$("[data-susp]", body).forEach(function (b) { on(b, "click", function () {
      var e = eiEvent(b.dataset.susp), to = !e.suspended;
      return confirmAction({ title: to ? "Pause sales for " + e.title + "?" : "Resume sales for " + e.title + "?", danger: to, confirmLabel: to ? "Pause sales" : "Resume", message: to ? "Nobody can buy this event until you resume (once enforcement is on)." : "Selling resumes where otherwise open." }).then(function (reason) {
        if (!reason) return;
        return eiRpc("ev_set_suspend", { p_app: APP, p_event_id: e.id, p_suspended: to, p_reason: reason }).then(function (r) { toast(to ? "Sales paused" + (r.enforced ? "" : " (not enforced yet)") : "Sales resumed"); return eiReload(); });
      });
    }); });
    on("lbNew", "click", function () {
      return openDialog({ title: "Add a label", body: '<div class="form">' + fld("lb_kind", "Kind", "select", "hold", { options: [["hold", "Hold"], ["kill", "Kill"]] }) + fld("lb_name", "Label", "text", "", { required: true }) + fld("lb_color", "Colour", "color", "#888888") +
        fld("lb_cap", "Still counted in capacity totals", "check", true) + "</div>", buttons: [{ label: "Save label", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
        validate: function (bb) { if (!v(bb, "lb_name")) return "Enter a label."; },
        collect: function (bb) { return { kind: v(bb, "lb_kind"), name: v(bb, "lb_name"), color: v(bb, "lb_color"), counts_as_capacity: v(bb, "lb_cap") }; } }).then(function (o) {
        if (!o) return; return eiRpc("ev_save_label", { p_app: APP, p_label: o }).then(function () { toast("Label saved"); return eiReload(); });
      });
    });
  }

  // ----------------------------------------------------------------------------- tab: waitlist
  function eiTabWait(body) {
    var sel = store.get("adm.eiWl", "");
    body.innerHTML = '<p class="hint">People who asked to be told when tickets come back. <b>Marketing consent is separate and unticked by default</b>: the "Marketing OK" column says yes only when the person ticked the box. Nothing is emailed from here.</p>' +
      '<div class="form">' + fld("wl_ev", "Event", "select", sel, { html: eiEvOpts(sel, "All events") }) + '</div><div class="btns"><button type="button" class="btn ghost" id="wlCsv">Download CSV</button></div><div id="wlOut"><p class="muted">Loading...</p></div>';
    function load() {
      return eiRpc("ev_waitlist_list", { p_app: APP, p_event_id: $("#wl_ev").value || null, p_limit: 5000 }).then(function (rows) {
        ei.wl = rows || [];
        $("#wlOut").innerHTML = table([["Email", function (r) { return esc(r.email); }], ["Name", function (r) { return esc(r.name || ""); }], ["Event", function (r) { return esc(r.event); }], ["Ticket type", function (r) { return esc(r.ticket_type || "Any"); }],
          ["Wants", function (r) { return n0(r.qty_wanted); }, 1], ["Marketing OK", function (r) { return r.consent_marketing ? pill("Yes", "ok") : pill("No"); }], ["Joined", function (r) { return fmtDT(r.created_at); }],
          ["", function (r) { return eiCan() ? '<button type="button" class="btn ghost sm" data-wlrm="' + esc(r.id) + '">Remove</button>' : ""; }]], ei.wl, "Nobody is on the waitlist.");
        $$("[data-wlrm]", body).forEach(function (b) { on(b, "click", function () { return eiRpc("ev_waitlist_remove", { p_app: APP, p_id: b.dataset.wlrm }).then(function () { toast("Removed"); return load(); }); }); });
      });
    }
    $("#wl_ev").addEventListener("change", function () { store.set("adm.eiWl", $("#wl_ev").value); load(); });
    on("wlCsv", "click", function () {
      var cols = [["email", "email"], ["name", "name"], ["event", "event"], ["ticket_type", function (r) { return r.ticket_type || "any"; }], ["quantity_wanted", "qty_wanted"],
        ["marketing_consent", function (r) { return r.consent_marketing ? "yes" : "no"; }], ["joined", "created_at"]];
      download("concours-waitlist-" + todayStr() + ".csv", toCSV(cols, ei.wl || [])); toast("Downloaded " + n0((ei.wl || []).length) + " rows");
    });
    return load();
  }

  // ----------------------------------------------------------------------------- tab: series and timed-entry slots
  function eiTabSeries(body) {
    var can = eiCan();
    return eiRpc("ev_series_list", { p_app: APP }).then(function (list) {
      body.innerHTML = (can ? '<div class="btns" style="margin-bottom:10px"><button type="button" class="btn" id="srNew">New series</button></div>' : "") +
        '<p class="hint">A series groups events (for example every Winterfest night). A timed-entry series also has time slots with a capacity; link a slot to the ticket type that sells it and its booked count comes from live sales. Nothing shows on the order page until the series and slot are published <i>and</i> the series switch is on.</p>' +
        (list.length ? list.map(function (s) {
          return '<section class="panel"><div class="head"><div><h2>' + esc(s.name) + '</h2><div class="muted">' + esc(s.slug) + " - " + esc(s.kind === "timed_entry" ? "Timed entry" : "Event series") + "</div></div><div class=\"btns\">" +
            (s.published ? pill("Published", "ok") : pill("Draft", "warn")) + (can ? '<button type="button" class="btn ghost sm" data-sr-edit="' + esc(s.id) + '">Edit</button><button type="button" class="btn ghost sm" data-sr-del="' + esc(s.id) + '">Delete</button><button type="button" class="btn sm" data-sl-new="' + esc(s.id) + '">Add slot</button>' : "") + "</div></div>" +
            "<p>" + (s.events.length ? s.events.map(function (e) { return esc(e.title) + " (" + fmtD(e.starts_at) + ")"; }).join(", ") : '<span class="muted">No events in this series yet.</span>') + "</p>" +
            table([["Slot", function (x) { return esc(x.label || ""); }], ["Start", function (x) { return fmtDT(x.slot_start); }], ["End", function (x) { return fmtDT(x.slot_end); }], ["Capacity", function (x) { return n0(x.capacity); }, 1],
              ["Booked", function (x) { return x.booked == null ? "not linked" : n0(x.booked); }, 1], ["Shown", function (x) { return x.published ? pill("Published", "ok") : pill("Draft", "warn"); }],
              ["", function (x) { return can ? '<button type="button" class="btn ghost sm" data-sl-edit="' + esc(x.id) + '" data-sr="' + esc(s.id) + '">Edit</button> <button type="button" class="btn ghost sm" data-sl-del="' + esc(x.id) + '">Delete</button>' : ""; }]], s.slots, "No slots.") + "</section>";
        }).join("") : '<div class="panel empty">No series yet.</div>');
      function ser(id) { return list.filter(function (s) { return s.id === id; })[0]; }
      on("srNew", "click", function () { return eiEditSeries(null); });
      $$("[data-sr-edit]", body).forEach(function (b) { on(b, "click", function () { return eiEditSeries(ser(b.dataset.srEdit)); }); });
      $$("[data-sr-del]", body).forEach(function (b) { on(b, "click", function () {
        return confirmAction({ title: "Delete this series?", danger: true, confirmLabel: "Delete", message: "The series and its slots are removed. Events and tickets are not touched." }).then(function (reason) {
          if (!reason) return; return eiRpc("ev_delete_series", { p_app: APP, p_series_id: b.dataset.srDel }).then(function () { toast("Series deleted"); return eiTabSeries(body); });
        });
      }); });
      $$("[data-sl-new]", body).forEach(function (b) { on(b, "click", function () { return eiEditSlot(null, ser(b.dataset.slNew)); }); });
      $$("[data-sl-edit]", body).forEach(function (b) { on(b, "click", function () { var s = ser(b.dataset.sr); return eiEditSlot(s.slots.filter(function (x) { return x.id === b.dataset.slEdit; })[0], s); }); });
      $$("[data-sl-del]", body).forEach(function (b) { on(b, "click", function () { return eiRpc("ev_delete_slot", { p_app: APP, p_slot_id: b.dataset.slDel }).then(function () { toast("Slot deleted"); return eiTabSeries(body); }); }); });
    });
  }
  function eiEditSeries(s) {
    var d = s || { kind: "series", published: false, events: [] }, inS = d.events.map(function (e) { return e.id; });
    return openDialog({ title: s ? "Edit series" : "New series", wide: true, body: '<div class="form">' + fld("sr_name", "Name", "text", d.name, { required: true, wide: true }) + fld("sr_slug", "Short name", "text", d.slug, { required: true, hint: "Lower case letters, numbers, dashes" }) +
      fld("sr_kind", "Kind", "select", d.kind, { options: [["series", "Event series"], ["timed_entry", "Timed entry"]] }) + fld("sr_desc", "Description", "textarea", d.description || "", { wide: true, attrs: ' rows="2"' }) +
      fld("sr_pub", "Published (still needs the order-page switch)", "check", d.published, { wide: true }) +
      '<div class="field wide"><label>Events in this series</label><div style="max-height:160px;overflow:auto">' + ei.ctx.events.map(function (e) { return '<label class="check" style="display:block"><input type="checkbox" class="srEv" value="' + esc(e.id) + '"' + (inS.indexOf(e.id) >= 0 ? " checked" : "") + "> " + esc(e.title) + " (" + fmtD(e.starts_at) + ")</label>"; }).join("") + "</div></div></div>",
      buttons: [{ label: "Save series", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (v(b, "sr_name").length < 2) return "Enter a name."; if (!/^[a-z0-9][a-z0-9-]{1,80}$/.test(v(b, "sr_slug"))) return "The short name can only have lower case letters, numbers and dashes."; },
      collect: function (b) { var o = { name: v(b, "sr_name"), slug: v(b, "sr_slug"), kind: v(b, "sr_kind"), description: v(b, "sr_desc") || null, published: v(b, "sr_pub"),
        event_ids: $$(".srEv", b).filter(function (x) { return x.checked; }).map(function (x) { return x.value; }) }; if (s) o.id = s.id; return o; } }).then(function (o) {
      if (!o) return; return eiRpc("ev_save_series", { p_app: APP, p_series: o }).then(function () { toast("Series saved"); return eiReload(); });
    });
  }
  function eiEditSlot(sl, s) {
    var d = sl || { capacity: 20, published: false, active: true };
    return openDialog({ title: sl ? "Edit slot" : "Add a slot", body: '<div class="form">' + fld("sl_label", "Label (optional)", "text", d.label || "", { wide: true }) + fld("sl_from", "Starts", "datetime-local", toLocalInput(d.slot_start), { required: true }) +
      fld("sl_to", "Ends", "datetime-local", toLocalInput(d.slot_end), { required: true }) + fld("sl_cap", "Capacity", "number", d.capacity, { attrs: ' min="0"', required: true }) +
      fld("sl_ev", "Event (optional)", "select", d.event_id || "", { html: eiEvOpts(d.event_id || "", "Any event in the series") }) + fld("sl_tt", "Selling ticket type (optional)", "select", d.ticket_type_id || "", { html: '<option value="">Not linked</option>' + eiTypeOpts(d.ticket_type_id || "") }) +
      fld("sl_pub", "Published", "check", d.published) + fld("sl_act", "Active", "check", d.active) + "</div>",
      buttons: [{ label: "Save slot", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!v(b, "sl_from") || !v(b, "sl_to")) return "Enter both times."; if (new Date(v(b, "sl_to")) <= new Date(v(b, "sl_from"))) return "It must end after it starts."; if (!isInt(v(b, "sl_cap"), 0) || v(b, "sl_cap") === "") return "Capacity must be a whole number."; },
      collect: function (b) { var o = { series_id: s.id, label: v(b, "sl_label") || null, slot_start: fromLocalInput(v(b, "sl_from")), slot_end: fromLocalInput(v(b, "sl_to")), capacity: Number(v(b, "sl_cap")),
        event_id: v(b, "sl_ev") || null, ticket_type_id: v(b, "sl_tt") || null, published: v(b, "sl_pub"), active: v(b, "sl_act") }; if (sl) o.id = sl.id; return o; } }).then(function (o) {
      if (!o) return; return eiRpc("ev_save_slot", { p_app: APP, p_slot: o }).then(function () { toast("Slot saved"); return eiReload(); });
    });
  }

  // ----------------------------------------------------------------------------- tab: zone and day admission rules
  function eiTabZones(body) {
    var can = eiCan();
    return eiRpc("ev_zone_rules_read", { p_app: APP }).then(function (rules) {
      body.innerHTML = (can ? '<div class="btns" style="margin-bottom:10px"><button type="button" class="btn" id="zrNew">Add a rule</button></div>' : "") +
        '<p class="hint">Says which ticket types admit to which zone and on which days, and how many entries one ticket gets per day. <b>Stored only.</b> Gate scanning still uses each ticket type\'s zones list and scan rule until the cutover in docs/ZONE-RULES-CUTOVER.md is done. A ticket type with no rule here keeps today\'s behaviour.</p>' +
        table([["Event / ticket type", function (r) { return esc(r.event) + " - " + esc(r.ticket_type); }], ["Zone", function (r) { return esc(r.zone); }], ["Days", function (r) { return r.day_from || r.day_to ? esc((r.day_from || "start") + " to " + (r.day_to || "end")) : "Every day"; }],
          ["Entries per ticket per day", function (r) { return r.max_entries == null ? "Per scan rule (" + esc(r.scan_rule) + ")" : n0(r.max_entries); }], ["Active", function (r) { return r.active ? pill("Yes", "ok") : pill("No"); }], ["Note", function (r) { return esc(r.note || ""); }],
          ["", function (r) { return can ? '<button type="button" class="btn ghost sm" data-zr-edit="' + esc(r.id) + '">Edit</button> <button type="button" class="btn ghost sm" data-zr-del="' + esc(r.id) + '">Delete</button>' : ""; }]], rules, "No zone rules yet.") +
        '<section class="panel" style="margin-top:14px"><h2>Check a zone</h2><div class="form">' + fld("zc_type", "Ticket type", "select", "", { html: eiTypeOpts("") }) + fld("zc_zone", "Zone", "text", "general") + fld("zc_at", "At", "datetime-local", toLocalInput(new Date().toISOString())) +
        '</div><div class="btns"><button type="button" class="btn ghost" id="zcGo">Check</button></div><div id="zcOut"></div></section>';
      function find(id) { return rules.filter(function (r) { return r.id === id; })[0]; }
      on("zrNew", "click", function () { return eiEditRule(null); });
      $$("[data-zr-edit]", body).forEach(function (b) { on(b, "click", function () { return eiEditRule(find(b.dataset.zrEdit)); }); });
      $$("[data-zr-del]", body).forEach(function (b) { on(b, "click", function () {
        return confirmAction({ title: "Delete this rule?", danger: true, confirmLabel: "Delete", message: "Without it the ticket type follows its remaining rules, or its zones list if none." }).then(function (reason) {
          if (!reason) return; return eiRpc("ev_delete_zone_rule", { p_app: APP, p_rule_id: b.dataset.zrDel }).then(function () { toast("Rule deleted"); return eiTabZones(body); });
        });
      }); });
      on("zcGo", "click", function () {
        if (!$("#zc_type").value) throw new Error("Choose a ticket type.");
        return eiRpc("ev_zone_check", { p_app: APP, p_ticket_type_id: $("#zc_type").value, p_zone: $("#zc_zone").value.trim().toLowerCase(), p_at: fromLocalInput($("#zc_at").value) }).then(function (r) {
          $("#zcOut").innerHTML = '<div class="notice">' + (r.allowed ? pill("Admitted", "ok") : pill("Not admitted", "bad")) + " Source: " + esc(r.source === "rule" ? "a zone rule" : "the ticket type's zones list (no rules set)") + (r.max_entries ? ". Entries per day: " + n0(r.max_entries) : "") + "</div>";
        });
      });
    });
  }
  function eiEditRule(r) {
    var d = r || { active: true };
    return openDialog({ title: r ? "Edit zone rule" : "Add a zone rule", body: '<div class="form">' + (r ? "" : fld("zr_type", "Ticket type", "select", "", { html: eiTypeOpts(""), wide: true })) + fld("zr_zone", "Zone", "text", d.zone || "", { required: true, hint: "e.g. general, vip, paddock" }) +
      fld("zr_from", "From day (optional)", "date", d.day_from || "") + fld("zr_to", "To day (optional)", "date", d.day_to || "") + fld("zr_max", "Entries per ticket per day (optional)", "number", d.max_entries == null ? "" : d.max_entries, { attrs: ' min="1"' }) +
      fld("zr_note", "Note", "text", d.note || "", { wide: true }) + fld("zr_act", "Active", "check", d.active) + "</div>",
      buttons: [{ label: "Save rule", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!r && !v(b, "zr_type")) return "Choose a ticket type."; if (!/^[a-z0-9_-]{1,40}$/i.test(v(b, "zr_zone"))) return "Zone: letters, numbers, dash or underscore."; if (v(b, "zr_from") && v(b, "zr_to") && v(b, "zr_to") < v(b, "zr_from")) return "The last day is before the first day."; if (!isInt(v(b, "zr_max"), 1)) return "Entries must be 1 or more."; },
      collect: function (b) { var o = { zone: v(b, "zr_zone"), day_from: v(b, "zr_from") || null, day_to: v(b, "zr_to") || null, max_entries: intOrNull(v(b, "zr_max")), note: v(b, "zr_note") || null, active: v(b, "zr_act") }; if (r) o.id = r.id; else o.ticket_type_id = v(b, "zr_type"); return o; } }).then(function (o) {
      if (!o) return; return eiRpc("ev_save_zone_rule", { p_app: APP, p_rule: o }).then(function () { toast("Rule saved"); return eiReload(); });
    });
  }

  // ----------------------------------------------------------------------------- tab: settings and switches
  function eiTabSettings(body) {
    var s = ei.ctx.settings, can = eiCan(), flags = ei.ctx.flags || {}, dis = can ? "" : " disabled";
    body.innerHTML = '<section class="panel"><h2>Availability and waitlist</h2><div class="form">' +
      fld("st_few", "Show \"Few left\" at or below this many tickets", "number", s.few_left_threshold, { attrs: ' min="0"' + dis }) + fld("st_show", "Show the exact number left on the order page", "check", s.show_remaining, { attrs: dis, hint: "Off = labels only (Available, Few left, Sold out)." }) +
      fld("st_wl", "Offer the waitlist when a ticket type is sold out", "check", s.waitlist_enabled, { attrs: dis, wide: true }) +
      fld("st_ct", "Waitlist marketing consent wording", "textarea", s.waitlist_consent_text, { wide: true, attrs: ' rows="2"' + dis, hint: "Shown next to an unticked box. Ticking it is the only way marketing consent is recorded." }) + "</div></section>" +
      '<section class="panel"><h2>Low-ticket alert (brand default)</h2><p class="hint"><b>Settings only.</b> This page records the threshold and who should be told. No email is sent by this build.</p><div class="form">' +
      fld("st_lt", "Alert when tickets left fall below (-1 = off)", "number", s.low_ticket_threshold, { attrs: ' min="-1"' + dis }) + fld("st_lten", "Alert on", "check", s.low_ticket_enabled, { attrs: dis }) +
      fld("st_ltr", "Recipients (comma separated, up to 10)", "text", (s.low_ticket_recipients || []).join(", "), { wide: true, attrs: dis }) + "</div>" +
      (can ? '<div class="btns"><button type="button" class="btn" id="stSave">Save settings</button></div>' : '<p class="hint">View only.</p>') + "</section>" +
      '<section class="panel"><h2>Low-ticket alert for one event</h2><div class="form">' + fld("lo_ev", "Event", "select", "", { html: eiEvOpts("", "Choose an event") }) + fld("lo_th", "Threshold (-1 = off)", "number", -1, { attrs: ' min="-1"' }) + fld("lo_en", "Alert on", "check", false) +
      fld("lo_rc", "Recipients", "text", "", { wide: true }) + "</div>" + (can ? '<div class="btns"><button type="button" class="btn ghost" id="loSave">Save for this event</button></div>' : "") + "</section>" +
      '<section class="panel"><h2>Switches</h2><p class="hint">All off when this page was built. Each is audited with a reason. Do not turn one on until it has been tested on a draft event.</p>' +
      table([["Switch", function (f) { return esc(f[1]) + '<br><span class="mono hint">' + esc(f[0]) + '</span><br><span class="hint">' + esc(f[2]) + "</span>"; }], ["State", function (f) { return flags[f[0]] ? pill("ON", "warn") : pill("Off"); }],
        ["", function (f) { return can ? '<button type="button" class="btn ghost sm" data-eiflag="' + f[0] + '">' + (flags[f[0]] ? "Turn off" : "Turn on") + "</button>" : ""; }]], EI_FLAGS, "") + "</section>";
    on("stSave", "click", function () {
      var rec = $("#st_ltr").value.split(",").map(function (x) { return x.trim(); }).filter(Boolean);
      rec.forEach(function (x) { if (!EMAIL_RE.test(x)) throw new Error(x + " is not an email address."); }); if (rec.length > 10) throw new Error("At most 10 recipients.");
      if (!isInt($("#st_few").value, 0) || $("#st_few").value === "") throw new Error("The few-left number must be a whole number."); if (!isInt($("#st_lt").value, -1) || $("#st_lt").value === "") throw new Error("The alert threshold must be -1 or more.");
      return eiRpc("ev_save_settings", { p_app: APP, p_settings: { few_left_threshold: Number($("#st_few").value), show_remaining: $("#st_show").checked, waitlist_enabled: $("#st_wl").checked,
        waitlist_consent_text: $("#st_ct").value.trim(), low_ticket_threshold: Number($("#st_lt").value), low_ticket_enabled: $("#st_lten").checked, low_ticket_recipients: rec } }).then(function () { toast("Settings saved"); return eiReload(); });
    });
    on("loSave", "click", function () {
      var id = $("#lo_ev").value; if (!id) throw new Error("Choose an event.");
      var rec = $("#lo_rc").value.split(",").map(function (x) { return x.trim(); }).filter(Boolean); rec.forEach(function (x) { if (!EMAIL_RE.test(x)) throw new Error(x + " is not an email address."); });
      return eiRpc("ev_save_low_ticket", { p_app: APP, p_event_id: id, p_threshold: Number($("#lo_th").value), p_recipients: rec, p_enabled: $("#lo_en").checked }).then(function () { toast("Saved for this event"); });
    });
    $("#lo_ev") && $("#lo_ev").addEventListener("change", function () {
      var e = eiEvent($("#lo_ev").value), l = e && e.low_ticket; $("#lo_th").value = l ? l.threshold : -1; $("#lo_en").checked = !!(l && l.enabled); $("#lo_rc").value = l ? (l.recipients || []).join(", ") : "";
    });
    $$("[data-eiflag]", body).forEach(function (b) { on(b, "click", function () {
      var f = b.dataset.eiflag, to = !flags[f];
      return confirmAction({ title: (to ? "Turn on " : "Turn off ") + f + "?", danger: to, confirmLabel: to ? "Turn on" : "Turn off", message: to ? "This changes live behaviour. Confirm it was approved and tested on a draft event." : "Returns to stored-only behaviour." }).then(function (reason) {
        if (!reason) return; return eiRpc("ev_set_flag", { p_app: APP, p_flag: f, p_enabled: to, p_reason: reason }).then(function () { toast("Switch updated"); return eiReload(); });
      });
    }); });
    return Promise.resolve();
  }
  // Event setup and inventory is readable by viewer / support (writes are admin-only in the database; the page hides them when can_edit is false).
  RO_NAV.push("evinv");
  ["ev_context", "ev_check_state", "ev_change_log_list", "ev_series_list", "ev_waitlist_list", "ev_zone_rules_read", "ev_zone_check"].forEach(function (k) { RO_RPC[k] = 1; });

  // ===================================================================================== 0. Ask a question (ARCHON)
  // ARCHON (the owner's local, read-only KPI assistant) exposes POST /api/kpi/ask over the Tailscale
  // private network ONLY - never the public internet. The address is not in this public file: the owner saves it on their own device (localStorage key archon_kpi_url). It
  // answers from real Meta / Google Ads / Toast reporting connectors, never a made-up number, through
  // the exact same read-only analyst agent ARCHON's voice interface already uses. It has NO connector
  // onto this hub's own ticket-sales database yet, so a pure ticket-count question comes back honest
  // ("I don't have that") rather than a guess, until a read-only ticketing connector is added for it -
  // that is a separate decision, not something this panel fakes.
  // This panel works only from a device already on that Tailscale network (the same one the WORK
  // portal already requires); from anywhere else the call simply cannot connect, and ARCHON also
  // refuses any cross-origin write from a page it does not already trust (gate() in archon/server.py) -
  // so until the owner explicitly allows this hub's origin, the request may be refused even from a
  // tailnet device. Either way this panel fails safely: it never falls back to guessing, and nothing
  // here can change an ad, order, ticket or anything else - it only asks a question.
  var ARCHON_KPI_URL = ""; try { ARCHON_KPI_URL = localStorage.getItem("archon_kpi_url") || ""; } catch (e) { /* storage blocked: panel reports not configured */ }
  var askBusy = false;
  VIEWS.ask = function () {
    main.innerHTML = '<div class="view"><h1>Ask a question</h1>' +
      "<p>Ask about Concours sales, ad spend or ad performance and get back a real, grounded number - not a guess.</p>" +
      '<div class="panel">' +
      '<div class="field"><label for="askQ">Your question</label><textarea id="askQ" maxlength="1500" rows="2" placeholder="e.g. how much did we spend on Concours Meta ads this week"></textarea></div>' +
      '<div class="btns"><button type="button" class="btn primary" id="askGo">Ask</button></div>' +
      '<div id="askOut" style="margin-top:14px"></div>' +
      "</div>" +
      '<div class="notice hint">Answers come from ARCHON, the same read-only assistant behind ARCHON’s voice mode, reading live Meta / Google Ads / Toast reporting - it never invents a figure. It does not yet read this hub’s own ticket-sales database, so a ticket-count question will say so rather than guess. Only reachable from a device on the Tailscale network.</div>' +
      "</div>";
    var ta = $("#askQ"), out = $("#askOut"), btn = $("#askGo");
    function ask() {
      var q = ta.value.trim();
      if (!q) { out.innerHTML = '<p class="hint">Type a question first.</p>'; return Promise.resolve(); }
      if (askBusy) return Promise.resolve();
      askBusy = true; btn.disabled = true;
      out.innerHTML = '<p class="muted" role="status">Asking ARCHON...</p>';
      var ctrl = (typeof AbortController !== "undefined") ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 50000) : null;
      return fetch(ARCHON_KPI_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Archon": "1" },
        body: JSON.stringify({ question: q }),
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) {
        if (timer) clearTimeout(timer);
        if (!r.ok) return r.json().catch(function () { return null; }).then(function (j) {
          throw new Error((j && j.error) || ("ARCHON returned " + r.status));
        });
        return r.json();
      }).then(function (j) {
        out.innerHTML = '<div class="notice' + (j.held ? " warn" : "") + '"><p>' + esc(j.answer || "No answer.") + "</p>" +
          (j.grounded ? '<p class="hint" style="margin-top:6px">Grounded in a live reporting connector.</p>'
            : (j.held ? "" : '<p class="hint" style="margin-top:6px">Not a grounded figure - see the note below for what ARCHON can ground today.</p>')) + "</div>";
      }).catch(function (e) {
        if (timer) clearTimeout(timer);
        var msg = (e && e.name === "AbortError") ? "ARCHON took too long to answer. Try again."
          : "Could not reach ARCHON from here. This only works from a device on the Tailscale network, and the owner may still need to allow this page's address - ask Michael if this keeps failing.";
        out.innerHTML = '<div class="notice warn">' + esc(msg) + "</div>";
      }).then(function () { askBusy = false; btn.disabled = false; });
    }
    on(btn, "click", ask);
    ta.addEventListener("keydown", function (e) { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) ask(); });
  };

  /* Help (admin/help-hub.js, backend/30): read-only roles may open Help, vote on an article and send a support request. */
  RO_NAV.push("automation"); RO_RPC.admin_email_automation = 1;   // Email automation (admin/automation-hub.js, backend/39): viewers read rules, counts and history; every write and the dry run are admin only in the database
  RO_NAV.push("schedules");   // Report schedules: viewers read the list and history; every write is admin only in the database
  ["admin_report_schedules", "admin_report_schedule_runs", "admin_report_scheduler_setup", "admin_report_schedule_catalog", "admin_report_snapshot_get"].forEach(function (k) { RO_RPC[k] = 1; });
  /* High demand, payment plans, exchanges (admin/demand-hub.js, backend/37): read-only roles read counts and masked lists; every write is admin only in the database. */
  RO_NAV.push("hdqueue", "hdprotect", "hdplans", "hdexchange");
  ["hd_admin_flags", "hd_admin_queue_list", "hd_admin_protect_get", "pp_admin_templates", "pp_preview", "pp_admin_enrollments", "pp_admin_ledger", "pp_admin_due_report", "pp_admin_summary", "gx_admin_settings", "gx_admin_requests", "gx_admin_summary"].forEach(function (k) { RO_RPC[k] = 1; });
  RO_NAV.push("mailhub"); RO_RPC.mh_mirror_get = 1;   // Email and Mail Hub (admin/mailhub-mirror-hub.js, backend/45): aggregates only for viewer and support; the address setting is admin only in the database
  RO_NAV.push("help");
  ["help_hub_list", "help_hub_article", "help_hub_search", "help_hub_for_view", "help_vote", "help_contact", "help_whats_new"].forEach(function (k) { RO_RPC[k] = 1; });
  /* Price rules, box office discounts, campaigns, recommendations, invoice data, misc information (admin/misc-hub.js, backend/40): read-only roles read lists and aggregates
     (personal data masked) and keep their own saved filters and favorites; every other write is admin only in the database. */
  RO_NAV.push("mscrules", "mscbo", "msccamp", "mscreco", "mscinv", "mscattr");
  RL_GROUPS.push("Marketing");
  ["admin_misc_flags", "admin_misc_dep_rules", "admin_misc_limits", "admin_misc_bo_config", "admin_misc_bo_discounts", "admin_misc_campaigns", "admin_misc_campaign_get", "admin_misc_reco_rules", "admin_misc_invoice_get",
    "admin_misc_attr_defs", "admin_misc_attrs_for", "pp_dependency_check", "misc_limit_check", "misc_reco_public", "misc_invoice_data", "misc_bo_discount_calc", "admin_report_catalog_misc", "admin_rpt_campaign_sales",
    "admin_rpt_bo_discounts", "admin_rpt_misc_attrs", "misc_rl_filters", "misc_rl_filter_save", "misc_rl_filter_delete", "misc_rl_favorites", "misc_rl_favorite_toggle"].forEach(function (k) { RO_RPC[k] = 1; });

  /* Customer export, Analytics and Report builder (admin/reports-customers-hub.js, backend/31-reports-customers.sql). Viewers and support may read and run the
     aggregate reports and saved definitions (the database masks names and emails for viewers); the customer export is admin only and is not on this list. */
  RO_NAV.push("analytics", "repbuilder");
  ["admin_report_catalog_customers", "admin_rpt_an_velocity", "admin_rpt_an_time_of_sale", "admin_rpt_an_channel_utm", "admin_rpt_an_new_returning", "admin_rpt_an_repeat_rate",
    "admin_rpt_an_ticket_price_mix", "admin_rpt_an_geo", "admin_rpt_guest_list", "admin_rpt_customer_duplicates", "admin_report_defs", "admin_report_def_run"].forEach(function (k) { RO_RPC[k] = 1; });
  RL_GROUPS.push("Analytics", "Customers");

  /* Extra Etix-gap reports (backend/36-reports-extra.sql): listed in the Reports library through tix.admin_report_catalog_extra and run by the same generic runner. */
  RL_GROUPS.push("Products");
  ["admin_report_catalog_extra", "admin_rpt_sales_by_grain", "admin_rpt_scans_by_hour_gate", "admin_rpt_mop_components", "admin_rpt_box_office_mop", "admin_rpt_credit_card_percentage",
    "admin_rpt_packages_sold", "admin_rpt_donations_report", "admin_rpt_gift_card_ledger", "admin_rpt_gift_card_liability", "admin_rpt_gift_card_redemptions", "admin_rpt_memberships_report",
    "admin_rpt_access_code_usage", "admin_rpt_deal_redemptions", "admin_rpt_price_code_sales", "admin_rpt_unbalanced_orders", "admin_rpt_will_call", "admin_rpt_refunds_exchanges",
    "admin_rpt_performance_seller", "admin_rpt_seller_price_mop", "admin_rpt_transaction_ledger", "admin_rpt_sold_out", "admin_rpt_activity_log_summary", "admin_rpt_repeat_customers",
    "admin_rpt_transfers_report"].forEach(function (k) { RO_RPC[k] = 1; });

  /* Brands and groups, Group roll-up (backend/46-brand-groups.sql, admin/groups-hub.js): read-only roles read the group page and the aggregate roll-up reports (the database limits them to brands they can see); every write is admin only in the database and NOT on this list. */
  /* Etix final-gap reports and event display (backend/57-etix-final-gaps.sql, admin/final-hub.js): the 13 new reports are listed in the Reports library through tix.admin_report_catalog_final and run by the same generic runner; read-only roles read them (the database masks names and emails for viewers and refuses the personal-data reports below admin and support); changing an event's date display is admin only in the database. */
  /* Comp tools (backend/84-comp-handout.sql, 85-comp-form-data.sql, admin/comps-hub.js): read-only roles read the limit, approvals and the by-issuer report (database masks emails); limit, request, approve, reject and print links are admin only in the database and NOT on this list. */
  RO_NAV.push("comptools");
  ["admin_comp_settings", "admin_comp_approvals", "admin_comp_by_issuer", "admin_comp_form_data"].forEach(function (k) { RO_RPC[k] = 1; });
  /* Venue locations, attendee announcements, staff dispatch (backend/76, 77, 78; admin/alerts-hub.js): read-only roles read the three lists (staff names only, no personal data); creating, editing, approving and every ping/answer stay admin only in the database and are NOT on this list. */
  RO_NAV.push("venues", "announce", "dispatch");
  ["admin_locations", "admin_announce_list", "admin_dispatch_list"].forEach(function (k) { RO_RPC[k] = 1; });
  /* Live streams (backend/82-live-streams.sql, admin/live-hub.js): read-only roles read the list and status (the stream address is hidden from them by the database); every change is admin only in the database */
  RO_NAV.push("livestreams"); RO_RPC.admin_live_status = 1;
  /* Access levels (backend/130-access-levels.sql, admin/access-levels-hub.js): read-only roles read the catalog, assignments, who-can-scan, test-a-person and the audit (names masked by the database); assigning, revoking and editing levels are admin only in the database and are NOT on this list. */
  RO_NAV.push("accesslevels");
  /* Staff location sharing (backend/150-staff-location.sql, admin/location-hub.js): read-only roles read the COUNTS only (no names, no positions); the list, nearest-staff, enabling, revoking and settings are leads or admins only in the database and are NOT on this list. */
  RO_NAV.push("stafflocation"); RO_RPC.admin_loc_summary = 1;
  ["admin_al_catalog", "admin_al_list", "admin_al_who_can_scan", "admin_al_test", "admin_al_audit"].forEach(function (k) { RO_RPC[k] = 1; });
  RO_NAV.push("evdisplay");
  ["admin_report_catalog_final", "admin_ev_display_list", "admin_rpt_series_rollup", "admin_rpt_checkout_answers", "admin_rpt_checkout_answers_detail", "admin_rpt_waitlist", "admin_rpt_order_notes",
    "admin_rpt_tickets_per_order", "admin_rpt_performance_schedule", "admin_rpt_comprehensive_audit", "admin_rpt_receipts_by_operator", "admin_rpt_purchase_correlation", "admin_rpt_revenue_recap",
    "admin_rpt_validation_order_value", "admin_rpt_compare_performances"].forEach(function (k) { RO_RPC[k] = 1; });

  /* Payments and fees (backend/110-payments-fees-funnel.sql, 111-payment-plan-charging.sql, admin/payments-hub.js): read-only roles read the fee check, the pass-through model, the plan settings and the four reports
     (payments, card mix, funnel, plan schedule; no names or emails in any of them). Saving a rate or plan setting, attaching a card to a plan and every charge are admin only (or service only) in the database and are NOT on this list. */
  RO_NAV.push("payments");
  ["admin_pay_settings", "admin_pay_fee_check", "pay_gross_up", "admin_pp_charge_settings", "admin_report_catalog_payments", "admin_report_catalog_plans", "admin_rpt_payments_net", "admin_rpt_card_mix",
    "admin_rpt_funnel", "admin_rpt_plan_schedule", "admin_report_catalog_etixmop", "admin_rpt_payment_type_mix", "admin_rpt_user_net", "admin_rpt_venue_revenue_dual", "admin_rpt_seller_code_mop", "admin_rpt_venue_revenue_etix", "admin_rpt_venue_revenue_orders"].forEach(function (k) { RO_RPC[k] = 1; });

  /* Last Etix items (backend/190-price-code-categories.sql, 191-phone-gate.sql, 192-plan-default-refund.sql, admin/lastitems-hub.js): read-only roles read the price code categories, the phone
     block check settings (counts only, never a number) and the defaulted plans list (order short id and amounts, no names or emails), plus the four price-code-category reports. Saving a category,
     choosing which events ask for a phone, the box office sale with a phone, saving the default rule and marking a default reviewed are admin only in the database and are NOT on this list. */
  RO_NAV.push("pricecat", "phonegate", "plandefaults");
  ["admin_pc_categories", "admin_phone_gate", "admin_pp_default_actions", "admin_report_catalog_pcat", "admin_rpt_pcat_sales", "admin_rpt_pcat_event", "admin_rpt_pcat_mop", "admin_rpt_pcat_seller"].forEach(function (k) { RO_RPC[k] = 1; });

  /* Settlements (backend/180-stripe-settlements.sql, admin/settlements-hub.js): read-only roles read the payout list, the line-by-line detail (an order reference only, never a name or email) and the checks
     against Stripe. The import and the test-mode purge are service-role only in the database and are NOT on this list. */
  RO_NAV.push("settlements");
  ["admin_settle_list", "admin_settle_detail", "admin_settle_verify", "admin_rpt_payout_recon", "admin_rpt_payout_order_recon"].forEach(function (k) { RO_RPC[k] = 1; });

  /* Badge studio (backend/91-badge-credentials.sql, admin/badge-studio-hub.js): read-only roles read the register (names masked by the database for viewers), the counts per badge type, the scan log and the badge types.
     Issue, reissue, void and edit-a-type are admin only in the database and are NOT on this list. */
  RO_NAV.push("badgestudio");
  ["admin_badge_types", "admin_badge_register", "admin_badge_counts", "admin_badge_log"].forEach(function (k) { RO_RPC[k] = 1; });

  RO_NAV.push("groups", "grouprollup");
  ["admin_group_list", "admin_group_overview", "admin_report_catalog_group", "admin_rpt_group_sales_by_brand", "admin_rpt_group_tickets_by_brand", "admin_rpt_group_refunds_comps_by_brand",
    "admin_rpt_group_fees_tax_by_brand", "admin_rpt_group_ad_spend_by_brand"].forEach(function (k) { RO_RPC[k] = 1; });

  /* Showpass history (backend/41-history-orders.sql, admin/history-hub.js): aggregate reports only for viewers; the buyer export (admin_hist_export) is admin only and NOT on this list. */
  RO_NAV.push("history"); RL_GROUPS.push("History");
  ["admin_report_catalog_history", "admin_hist_status", "admin_rpt_hist_yoy_curve", "admin_rpt_hist_sales_daily", "admin_rpt_hist_sales_weekly", "admin_rpt_hist_ticket_mix", "admin_rpt_hist_discounts",
    "admin_rpt_hist_referral_sellers", "admin_rpt_hist_payment", "admin_rpt_hist_platform", "admin_rpt_hist_geo_state", "admin_rpt_hist_geo_zip", "admin_rpt_hist_repeat_buyers",
    "admin_rpt_hist_buyer_concentration", "admin_rpt_hist_refunds", "admin_rpt_hist_fees", "admin_rpt_hist_event_dow",
    "admin_hist_overview", "admin_report_catalog_history2", "admin_rpt_hist_yoy3_curve", "admin_rpt_hist_attendance", "admin_rpt_hist_arrival_curve", "admin_rpt_hist_discounts3", "admin_rpt_hist_tracking",
    "admin_rpt_hist_retention3", "admin_rpt_hist_event_table", "admin_rpt_hist_totals_recon"].forEach(function (k) { RO_RPC[k] = 1; });

  /* Ads (read-only) (backend/44-ads-mirror.sql, admin/ads-hub.js): a read-only copy of Concours ad data. Every RPC here is a read; there is no write RPC, and nothing on the page changes an ad. */
  RO_NAV.push("ads"); RL_GROUPS.push("Advertising");
  ["admin_report_catalog_ads", "admin_ads_status", "admin_ads_summary", "admin_ads_by_campaign", "admin_ads_by_ad", "admin_ads_by_day", "admin_ads_by_platform", "admin_ads_status_list", "admin_ads_sales_vs_spend", "admin_ads_tieout",
    "admin_rpt_ads_by_campaign", "admin_rpt_ads_by_creative", "admin_rpt_ads_by_day", "admin_rpt_ads_by_platform", "admin_rpt_ads_sales_vs_spend"].forEach(function (k) { RO_RPC[k] = 1; });

  /* CRM (backend/47-crm.sql, admin/crm-hub.js): Customer 360, tiers, tags and groups, segments. Viewers read counts and masked lists; every write RPC (tier/group/tag/segment save, CSV
     upload, send to Mail Hub, settings) is admin only in the database and is NOT on this list. */
  RO_NAV.push("crm360", "crmtiers", "crmgroups", "crmseg");
  ["admin_crm_overview", "admin_crm_settings", "admin_crm_customer_search", "admin_crm_customer_360", "admin_crm_tiers", "admin_crm_tier_members", "admin_crm_tier_preview", "admin_crm_tags", "admin_crm_tag_members",
    "admin_crm_groups", "admin_crm_group_members", "admin_crm_segments", "admin_crm_segment_presets", "admin_crm_segment_preview", "admin_crm_segment_members", "admin_crm_snapshot_status"].forEach(function (k) { RO_RPC[k] = 1; });

  /* Reviewer read-only pass (backend/90-reviewer-readonly.sql): comps and sponsors (aggregate counts only), box office, pricing rules (settings, no secrets) and the guest list (names and emails masked in the
     database for viewer and support). Every write RPC on these pages stays admin only in the database and is NOT on this list. */
  RO_NAV.push("comps", "sponsors", "boxoffice", "pricing", "guestlist");
  ["admin_comp_report", "admin_sellers_report", "admin_box_office_report", "admin_pricing_rules", "admin_guestlist"].forEach(function (k) { RO_RPC[k] = 1; });

  /* Sponsors and comp desk (backend/100-sponsor-deals.sql, admin/sponsors-hub.js): every role that can read sees the deals and counts (emails masked by the database);
     entering, approving and link actions are admin or capability holders (sponsors.manage / comps.approve) in the database and are NOT on this list. Ticket transfers report (backend/101). */
  RO_NAV.push("sponsordesk", "transfers");
  ["admin_sponsor_deals", "admin_sponsor_deal", "admin_sponsor_ticket_types", "admin_ticket_transfers", "admin_comp_form_data"].forEach(function (k) { RO_RPC[k] = 1; });

  /* Helper bridge for admin/orders-hub.js (order desk, will call, cash drawer, ticket tools, customers; backend/24). */
  window.ADM = {
    APP: APP, TZ: TZ, VIEWS: VIEWS, $: $, $$: $$, main: function () { return main; }, state: state, store: store, go: go, isRO: isRO, role: function () { return ROLE; },
    esc: esc, money: money, n0: n0, toCents: toCents, dollars: dollars, fmtDT: fmtDT, fmtD: fmtD, todayStr: todayStr, toast: toast, rpc: rpc,
    openDialog: openDialog, confirmAction: confirmAction, fld: fld, v: v, busy: busy, on: on, statusPill: statusPill, pill: pill, tile: tile,
    emptyRow: emptyRow, errBlock: errBlock, toCSV: toCSV, download: download, loadCatalog: loadCatalog, cat: function () { return cat; },
    typeLabel: typeLabel, EMAIL_RE: EMAIL_RE, caps: function () { return CAPS; }
  };

})();
