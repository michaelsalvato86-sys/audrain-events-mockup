/* Guest ticket exchange on the tickets page (2026-11-27). DRAFT for human review. Back end: backend/37-demand-plans.sql (rules, quote, request, approval) and 112-exchange-draft-defaults.sql (options).
   Signed-in buyers only (the page opened with ?o=<order id>, no link token). The guest picks tickets and a new ticket type, sees the exact price difference and any fee, and sends a REQUEST.
   Nothing moves and nothing is charged or refunded until a staff member approves it. The database decides what is allowed (deadline, fee, limits); this page cannot widen it.
   Draft terms until finance sets them: allowed, $0 fee, up to 24 hours before the event, one exchange per order. */
(function () {
  "use strict";
  var CFG = window.ORDER_CONFIG || {};
  var $ = function (s) { return document.querySelector(s); };
  var q = new URLSearchParams(location.search);
  var orderId = (q.get("o") || "").trim(), token = (q.get("k") || "").trim();
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (token || !UUID.test(orderId) || !window.supabase || !window.supabase.createClient) return;       // signed-in path only
  var box = $("#exchange");
  if (!box) return;
  var APP = CFG.app || "concours";
  var client = window.supabase.createClient(CFG.url, CFG.anon, { auth: { storageKey: CFG.storageKey || "sb-concours-order", persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function money(c) { var n = Math.abs(Math.round(Number(c) || 0)); return (c < 0 ? "-" : "") + "$" + (n / 100).toFixed(2); }
  function fmt(iso) { return iso ? new Date(iso).toLocaleString("en-US", { timeZone: CFG.tz || "America/New_York", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : ""; }
  var REASONS = { sign_in: "Sign in to ask for an exchange.", not_enabled: "Exchanges are not open yet.", not_found: "We could not find that order.", order_not_exchangeable: "This order cannot be exchanged.",
    no_tickets: "There are no tickets on this order that can be exchanged.", exchange_limit_reached: "You have already asked to exchange tickets on this order.", exchange_not_allowed: "Exchanges are not available for this event.",
    deadline_passed: "The exchange deadline for this event has passed.", ticket_already_used: "A ticket that has been scanned in cannot be exchanged.", already_requested: "An exchange for this ticket is already waiting for approval.",
    sold_out: "That ticket is sold out.", target_not_on_sale: "That ticket is not on sale.", target_not_allowed: "You cannot exchange to that ticket.", other_event_not_allowed: "You can only exchange within the same event.",
    price_must_match: "The new ticket must cost the same.", downgrade_not_allowed: "The new ticket cannot cost less.", rate_limited: "Too many tries. Please wait a few minutes.", pick_tickets: "Pick at least one ticket.",
    order_on_hold: "This order is on hold. Please contact the box office." };
  function why(r) { return REASONS[r] || "We could not do that right now. Please contact the box office."; }
  var state = { opts: null, quote: null };

  function paint(opts, reqs) {
    var ro = opts.rules || {}, t = opts.tickets || [], elig = t.filter(function (x) { return x.eligible; }), targets = opts.targets || [];
    var h = '<h2>Exchange tickets</h2><p class="muted">' + esc(ro.instructions || "Ask to exchange your tickets for a different day or ticket. A staff member approves every exchange; nothing is charged or refunded until then.") + "</p>";
    h += '<p class="muted">' + (ro.fee_cents_per_ticket ? "Exchange fee: " + money(ro.fee_cents_per_ticket) + " per ticket. " : "No exchange fee. ") + (ro.deadline_hours != null ? "Request up to " + esc(ro.deadline_hours) + " hours before the event. " : "") + "</p>";
    if (!opts.ok) h += '<div class="notice">' + esc(why(opts.reason)) + "</div>";
    else if (!elig.length) h += '<div class="notice">' + esc(why((t[0] || {}).reason || "no_tickets")) + "</div>";
    else if (!targets.length) h += '<div class="notice">There is nothing to exchange to right now.</div>';
    else {
      h += '<fieldset><legend>1. Which tickets?</legend>' + t.map(function (x, i) {
        return '<label class="xrow"><input type="checkbox" name="xt" value="' + esc(x.id) + '"' + (x.eligible ? "" : " disabled") + (x.eligible && elig.length === 1 ? " checked" : "") + "> " + esc(x.type) + " (" + esc(x.serial) + ")" +
          (x.eligible ? "" : ' <span class="muted">- ' + esc(why(x.reason)) + "</span>") + "</label>";
      }).join("") + "</fieldset>";
      h += '<fieldset><legend>2. Exchange to</legend>' + targets.map(function (x, i) {
        return '<label class="xrow"><input type="radio" name="xg" value="' + esc(x.type_id) + '"' + (i === 0 ? " checked" : "") + "> " + esc(x.name) + " - " + esc(x.event) + (x.starts_at ? ", " + esc(fmt(x.starts_at)) : "") + " - " + money(x.price_cents) + "</label>";
      }).join("") + "</fieldset>";
      h += '<div class="btns noprint"><button type="button" id="xQuote">Check the price</button></div><div id="xQuoteOut" role="status" aria-live="polite"></div>';
    }
    var open = (reqs || []);
    if (open.length) {
      h += "<h3>Your requests</h3><ul>" + open.map(function (r) {
        return "<li>" + esc(r.tickets) + " ticket(s), " + esc(r.status) + " - asked " + esc(fmt(r.requested_at)) + (r.decision_note ? " (" + esc(r.decision_note) + ")" : "") +
          (r.status === "requested" ? ' <button type="button" class="ghost xCancel" data-id="' + esc(r.id) + '">Cancel request</button>' : "") + "</li>";
      }).join("") + "</ul>";
    }
    box.innerHTML = h; box.hidden = false;
    var qb = $("#xQuote");
    if (qb) qb.addEventListener("click", function () { go(true); });
    Array.prototype.forEach.call(document.querySelectorAll(".xCancel"), function (b) {
      b.addEventListener("click", function () {
        client.schema("tix").rpc("my_exchange_cancel", { p_app: APP, p_request_id: b.dataset.id }).then(function (r) { if (!r.error) load(); });
      });
    });
  }
  function picked() {
    var ids = Array.prototype.map.call(document.querySelectorAll('input[name="xt"]:checked'), function (e) { return e.value; });
    var tg = document.querySelector('input[name="xg"]:checked');
    return { ids: ids, target: tg ? tg.value : null };
  }
  function go(dry) {
    var p = picked(), out = $("#xQuoteOut");
    if (!p.ids.length || !p.target) { out.innerHTML = '<div class="notice err">Pick at least one ticket and what to exchange to.</div>'; return; }
    client.schema("tix").rpc("my_exchange_request", { p_app: APP, p_order_id: orderId, p_ticket_ids: p.ids, p_target_type_id: p.target, p_note: null, p_dry_run: dry }).then(function (r) {
      var d = r.data || {};
      if (r.error || !d.ok) { out.innerHTML = '<div class="notice err">' + esc(why(d.reason)) + "</div>"; return; }
      if (dry) {
        out.innerHTML = '<div class="notice"><b>Price check</b><br>Ticket difference: ' + money(d.diff_cents) + " (" + (d.diff_cents > 0 ? "you would pay more" : d.diff_cents < 0 ? "the new ticket costs less" : "same price") + ")<br>Exchange fee: " + money(d.fee_cents) +
          "<br>You would pay: <b>" + money(d.guest_pays_cents) + "</b>" + (d.guest_refund_cents ? "<br>Refunded to you: <b>" + money(d.guest_refund_cents) + "</b>" : "") +
          '<div class="btns noprint" style="margin-top:8px"><button type="button" id="xSend">Send my request</button></div><span class="muted">Sending a request does not charge you or change your tickets. A staff member approves it first.</span></div>';
        $("#xSend").addEventListener("click", function () { go(false); });
      } else {
        out.innerHTML = '<div class="notice">' + esc(d.notice || "Your request was sent for approval.") + "</div>"; setTimeout(load, 800);
      }
    }, function () { out.innerHTML = '<div class="notice err">We could not reach the server. Try again.</div>'; });
  }
  function load() {
    return Promise.all([client.schema("tix").rpc("my_exchange_options", { p_app: APP, p_order_id: orderId }), client.schema("tix").rpc("my_exchange_requests", { p_app: APP, p_order_id: orderId })]).then(function (r) {
      var o = r[0].data, rq = r[1].data;
      if (r[0].error || !o) return;                                   // signed out or not the buyer: show nothing
      if (!o.ok && (o.reason === "sign_in" || o.reason === "not_found" || o.reason === "not_enabled")) return;
      paint(o, rq && rq.ok ? rq.requests : []);
    }, function () {});
  }
  setTimeout(load, 600);   // after the tickets page has rendered
})();
