/* Concours hub: Mail Hub bridge status (2026-11-24). First draft for human review.
   Back end: backend/42-mailhub-provider.sql (admin_mailhub_bridge_status). Loaded after admin.js, which hands over its helpers as window.ADM.
   Adds a "Mail Hub bridge" status panel to the Email outbox page and rewrites the Email automation provider banner when the provider is
   'mailhub'. READ-ONLY: this file never sends mail and never changes a setting. Mail Hub (in-house) is the sender; a bridge on THEMATRIX hands
   messages over; Mail Hub's own delivery setting decides whether anything leaves the building (docs/MAILHUB-BRIDGE.md). */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, esc = A.esc, n0 = A.n0, fmtDT = A.fmtDT, pill = A.pill;
  var BANNER = "<b>Provider: MAIL HUB (in-house).</b> Mail Hub is the sender. A bridge on THEMATRIX hands each message over, and Mail Hub's own delivery setting decides whether anything leaves the building. " +
    "If Mail Hub is still in outbox mode it only writes files and sends nothing. Handed-off messages show as <b>Handed to Mail Hub</b>; <b>Sent</b> appears only once Mail Hub confirms delivery.";

  function ago(ts) {
    if (!ts) return "never";
    var m = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
    if (!isFinite(m)) return "never";
    return m < 1 ? "just now" : m < 90 ? m + " min ago" : m < 2880 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " days ago";
  }
  var tile = A.tile;

  function panel(d) {
    var c = d.counts || {}, ev = d.events_7d || {}, sum = d.last_summary || {};
    var warn = "";
    if (d.active && d.bridge_silent) warn = '<div class="notice warn" role="status"><b>The bridge has not run in the last 10 minutes</b> but ' + n0(d.due_now) + ' message(s) are due (oldest ' + n0(d.oldest_due_minutes) + ' min). Check the scheduled task on THEMATRIX.</div>';
    else if (!d.active) warn = '<div class="notice" role="status">The provider is <b>' + esc(d.provider || "disabled") + "</b>, so the bridge does nothing. Choose <b>Mail Hub</b> under Provider and limits when you are ready.</div>";
    return '<section class="panel" id="mhBridge" aria-labelledby="mhT"><h2 id="mhT">Mail Hub bridge</h2>' + warn +
      '<div class="grid tiles">' +
      tile("Last hand-off", d.last_handoff_at ? ago(d.last_handoff_at) : "none yet", d.last_handoff_at ? fmtDT(d.last_handoff_at) : "Nothing handed to Mail Hub yet") +
      tile("Last bridge run", d.last_run_at ? ago(d.last_run_at) : "never", (d.last_run_mode ? d.last_run_mode + " pass" : "Runs every 2 minutes once scheduled")) +
      tile("Handed to Mail Hub", n0(c.handed_off), "Waiting for a delivery event") + tile("Delivered", n0(c.sent), "Confirmed by Mail Hub") +
      tile("Due now", n0(d.due_now), "Queued and ready") + tile("Failed", n0(c.failed), "After retries") + "</div>" +
      '<p class="hint">Events from Mail Hub in the last 7 days: ' + (Object.keys(ev).length ? Object.keys(ev).map(function (k) { return esc(k + " " + n0(ev[k])); }).join(", ") : "none") +
      (sum && sum.handed_off != null ? ". Last send pass: " + n0(sum.handed_off) + " handed off, " + n0(sum.retry || 0) + " retrying, " + n0(sum.failed || 0) + " failed." : ".") + "</p>" +
      (d.last_error ? '<p class="hint"><b>Last error</b> (' + esc(ago(d.last_error_at)) + "): " + esc(d.last_error) + "</p>" : "") +
      '<p class="hint">Bounces and spam complaints block every email to that address. An unsubscribe only stops marketing email (receipts and tickets still go out) and beats marketing consent.</p></section>';
  }

  function decorateOutbox() {
    var m = A.main(); if (!m || !m.querySelector("#obT")) return;
    if (m.querySelector("#mhBridge")) return;
    A.rpc("tix", "admin_mailhub_bridge_status", { p_app: APP }).then(function (d) {
      if (!d || m.querySelector("#mhBridge")) return;
      var first = m.querySelector("section.panel"); if (!first) return;
      first.insertAdjacentHTML("beforebegin", panel(d));
    }).catch(function () { /* 42 not applied, or not an admin: the rest of the page is unchanged */ });
  }

  function decorateAutomation() {
    var m = A.main(); if (!m) return;
    var n = m.querySelectorAll(".notice");
    for (var i = 0; i < n.length; i++) { if (/Email provider:\s*MAILHUB/i.test(n[i].textContent || "")) { n[i].className = "notice"; n[i].innerHTML = BANNER.replace("Provider:", "Email provider:") + " Rules only queue messages; the bridge hands them over."; } }
  }

  function wrap(name, after) {
    var orig = VIEWS[name]; if (!orig || orig._mh) return;
    var w = function () { var r = orig.apply(this, arguments); return Promise.resolve(r).then(function (x) { try { after(); } catch (e) { console.warn(e); } return x; }); };
    w._mh = true; VIEWS[name] = w;
  }
  wrap("outbox", decorateOutbox);
  wrap("automation", decorateAutomation);
})();
