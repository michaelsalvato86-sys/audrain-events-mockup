/* Waiting-room client for the order page (2026-11-24). Loaded by order/index.html since CUT1b but inert: order/checkout-ui.js calls AudrainQueue.gate only when the database says the event's queue is on. shared/checkout.js does not call it.
   Back end: backend/37-demand-plans.sql (tix.hd_public_config, hd_queue_join, hd_queue_poll, hd_queue_leave). Cutover and rollback: docs/HIGH-DEMAND-CUTOVER.md.
   First draft for human review.
   CUT1b additions (2026-11-24): opts.onUpdate(info) for pages that draw their own waiting room; back-off when the connection drops. Nothing else changed.

   Use (only when the event's queue is switched on, see the cutover doc):
     AudrainQueue.gate({ app: "concours", eventId: "<uuid>" }).then(function (g) {
       // g.enabled === false  -> no queue for this event, carry on as today
       // g.enabled === true   -> g.token is an ADMITTED token; send it with the order (the cutover doc says where)
     });
   The token is made here in the browser (40 random hex characters), kept in sessionStorage for this tab only, and the server stores only its SHA-256 hash.
   No name, email or other personal data is ever sent. The file does nothing at all unless the server says the queue is on for this event. */
(function () {
  "use strict";
  var KEY = "aq.token.";

  function store(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) { return null; } }
  function makeToken() {
    var a = new Uint8Array(20);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }
  function rpcFn(opts) {
    if (opts.rpc) return opts.rpc;
    if (window.SB && window.SB.rpc) return function (schema, fn, args) { return window.SB.rpc(schema, fn, args); };
    throw new Error("AudrainQueue needs opts.rpc(schema, fn, args) or the SB connector");
  }
  function unwrap(r) { return r && typeof r === "object" && "data" in r && "error" in r ? (r.error ? Promise.reject(r.error) : r.data) : r; }
  function el(tag, attrs, text) { var n = document.createElement(tag); Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); }); if (text) n.textContent = text; return n; }
  function fmtWait(sec) {
    if (sec == null) return "";
    if (sec < 90) return "about a minute";
    return "about " + Math.round(sec / 60) + " minutes";
  }

  function gate(opts) {
    opts = opts || {};
    var app = opts.app, eventId = opts.eventId, call = rpcFn(opts), tokenKey = KEY + eventId, stopped = false, timer = null, overlay = null, msg = null, sub = null;
    function rpc(fn, args) { return Promise.resolve(call("tix", fn, args)).then(unwrap); }
    function tell(info) { if (opts.onUpdate) { try { opts.onUpdate(info); } catch (e) {} } }   // CUT1b: lets a page draw its own waiting room (no personal data in info)
    var fails = 0;

    function ui(title, text, sub2, info) {
      tell(info || { state: "notice", title: title, text: text, sub: sub2 || "" });
      if (opts.silent) return;
      if (!overlay) {
        overlay = el("div", { role: "dialog", "aria-modal": "true", "aria-labelledby": "aqTitle", style: "position:fixed;inset:0;z-index:9999;background:rgba(10,20,40,.92);color:#f6f1e4;display:flex;align-items:center;justify-content:center;padding:24px;font-family:inherit;text-align:center" });
        var box = el("div", { style: "max-width:30rem" });
        box.appendChild(el("h2", { id: "aqTitle", style: "margin:0 0 .5rem;font-weight:600" }));
        msg = el("p", { role: "status", "aria-live": "polite", style: "margin:.25rem 0;font-size:1.05rem" });
        sub = el("p", { style: "margin:.75rem 0 0;opacity:.8;font-size:.9rem" });
        var leave = el("button", { type: "button", style: "margin-top:1.25rem;background:none;border:1px solid currentColor;color:inherit;padding:.5rem 1rem;border-radius:6px;cursor:pointer" }, "Leave the line");
        leave.addEventListener("click", function () { out(); if (opts.onLeave) opts.onLeave(); });
        box.appendChild(msg); box.appendChild(sub); box.appendChild(leave); overlay.appendChild(box); document.body.appendChild(overlay);
      }
      overlay.querySelector("#aqTitle").textContent = title; msg.textContent = text || ""; sub.textContent = sub2 || "";
    }
    function closeUi() { if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay); overlay = null; }
    function out() {
      stopped = true; if (timer) clearTimeout(timer); closeUi();
      var t = store(tokenKey); store(tokenKey, null);
      if (t) rpc("hd_queue_leave", { p_app: app, p_event_id: eventId, p_token: t }).catch(function () {});
    }

    if (opts.onHandle) { try { opts.onHandle({ leave: out }); } catch (e) {} }   // CUT1b: lets a page offer its own "Leave the line" button
    return rpc("hd_public_config", { p_app: app, p_event_id: eventId }).then(function (cfg) {
      if (!cfg || !cfg.queue_enabled) return { enabled: false, token: null, leave: function () {} };
      return new Promise(function (resolve, reject) {
        var token = store(tokenKey) || makeToken(); store(tokenKey, token);
        function schedule(sec) {
          var base = Math.max(2, Math.min(30, sec || 5)) * (document.hidden ? 2 : 1);
          timer = setTimeout(step, (base + Math.random() * 1.5) * 1000);                         // jitter so a crowd does not poll in lockstep
        }
        function handle(r) {
          if (stopped) return;
          fails = 0;
          if (!r || r.ok === false) {
            if (r && r.reason === "rate_limited") { ui("One moment", "Lots of people are here. Retrying shortly.", ""); return schedule(r.retry_after || 10); }
            if (r && r.reason === "not_open") { ui("The line opens soon", "Tickets go on sale " + new Date(r.opens_at).toLocaleString() + ".", "Keep this page open."); return schedule(15); }
            if (r && r.reason === "too_many") { ui("Too many windows", "Please close other windows for this event and try again.", ""); return; }
            if (r && r.reason === "blocked") { ui("We could not add you", "Please try again later.", ""); return; }
            return reject(new Error("queue_" + (r && r.reason || "error")));
          }
          if (r.enabled === false || r.state === "open") { closeUi(); return resolve({ enabled: false, token: null, leave: out }); }
          if (r.state === "admitted") {
            closeUi(); stopped = true; tell({ state: "admitted", secondsLeft: r.seconds_left });
            if (opts.onExpire && r.seconds_left != null) setTimeout(function () { store(tokenKey, null); opts.onExpire(); }, r.seconds_left * 1000);
            return resolve({ enabled: true, token: token, expiresAt: r.expires_at, secondsLeft: r.seconds_left, leave: out });
          }
          if (r.state === "waiting") {
            ui("You are in line", "Your place: " + r.position + (r.eta_seconds != null ? ". Estimated wait: " + fmtWait(r.eta_seconds) + "." : "."), (r.message ? r.message + " " : "") + "Keep this page open. Your place is held while it stays open.",
              { state: "waiting", position: r.position, etaSeconds: r.eta_seconds, etaText: r.eta_seconds != null ? fmtWait(r.eta_seconds) : "", message: r.message || "" });
            return schedule(r.poll_after_seconds);
          }
          // expired, left, used or unknown: start again at the back with a fresh token
          store(tokenKey, null); token = makeToken(); store(tokenKey, token); join();
        }
        function failSoft(e) { if (stopped) return; fails = Math.min(fails + 1, 5); ui("Reconnecting", "We lost the connection for a moment.", ""); schedule(Math.min(30, 4 * Math.pow(2, fails - 1))); }   // 4, 8, 16, 30 s back-off
        function join() { rpc("hd_queue_join", { p_app: app, p_event_id: eventId, p_token: token }).then(handle, failSoft); }
        function step() { rpc("hd_queue_poll", { p_app: app, p_event_id: eventId, p_token: token }).then(handle, failSoft); }
        join();
      });
    });
  }

  window.AudrainQueue = { gate: gate };
})();
