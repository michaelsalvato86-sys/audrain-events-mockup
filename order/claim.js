/* Sponsor claim page (2026-11-27). First draft for human review. Back end: backend/100-sponsor-deals.sql (sponsor_link_info, sponsor_link_claim).
   claim.html?t=<link token>   anonymous: the unguessable link token is the credential. The guest gives a name and email (no payment) and gets one comp ticket.
   The page sends no email. After the claim the ticket waits for that email (or is on the pass at once if the account exists); a print link opens tickets.html. */
(function () {
  "use strict";
  var CFG = window.ORDER_CONFIG || {};
  var $ = function (s) { return document.querySelector(s); };
  var token = (new URLSearchParams(location.search).get("t") || "").trim();
  var EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]{2,}$/;
  function note(msg) { var s = $("#status"); s.textContent = msg; s.hidden = false; }
  function say(el, msg) { el.textContent = msg; el.hidden = !msg; }
  var WHY = {
    not_found: "This invitation link was not recognised. Check the whole link was copied, or ask the person who sent it for a new one.",
    expired: "This invitation has expired or was cancelled. Ask the person who sent it for a new one.",
    already_claimed: "This invitation has already been used. Each link gives one ticket. Ask the person who sent it for another.",
    not_open: "This invitation is not open yet. Please try again later.",
    limit: "That email address has already claimed the maximum number of tickets today. Please try again tomorrow.",
    try_later: "Too many attempts. Please wait a few minutes and try again.",
    name: "Please enter the guest's name.",
    email: "Please enter a valid email address."
  };
  if (!/^[0-9a-f]{20,80}$/i.test(token)) { note("This invitation link is not complete. Open the whole link you were sent."); return; }
  if (!window.supabase || !window.supabase.createClient) { note("The page could not load. Refresh to try again."); return; }
  var client = window.supabase.createClient(CFG.url, CFG.anon, { auth: { storageKey: (CFG.storageKey || "sb-concours-order") + "-claim", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  client.schema("tix").rpc("sponsor_link_info", { p_token: token }).then(function (r) {
    if (r.error || !r.data) { note("We could not open this invitation right now. Please try again."); return; }
    var d = r.data;
    if (!d.ok) { note(WHY[d.reason] || WHY.not_found); return; }
    $("#status").hidden = true; $("#form").hidden = false;
    $("#hello").textContent = d.sponsor + " has invited you";
    $("#who").textContent = "Complimentary ticket, courtesy of " + d.sponsor + ".";
    $("#tType").textContent = d.ticket_type; $("#tEvent").textContent = d.event;
    if (d.intended_name) $("#nm").value = d.intended_name;
    if (d.prefill_email) $("#em").value = d.prefill_email;
    document.title = "Claim your ticket - " + d.sponsor;
  }, function () { note("We could not reach the server. Check your connection and try again."); });
  $("#f").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var nm = $("#nm").value.trim(), em = $("#em").value.trim().toLowerCase(), err = $("#err"); say(err, "");
    if (nm.length < 2) { say(err, WHY.name); return; }
    if (!EMAIL_RE.test(em)) { say(err, WHY.email); return; }
    var go = $("#go"); go.disabled = true; go.textContent = "Issuing your ticket...";
    client.schema("tix").rpc("sponsor_link_claim", { p_token: token, p_name: nm, p_email: em }).then(function (r) {
      go.disabled = false; go.textContent = "Get my ticket";
      if (r.error || !r.data) { say(err, "We could not issue the ticket right now. Please try again."); return; }
      var d = r.data;
      if (!d.ok) { say(err, WHY[d.reason] || "We could not issue that ticket."); return; }
      $("#form").hidden = true; $("#done").hidden = false;
      $("#serial").textContent = d.serial; $("#order").textContent = "Order " + d.order_number; $("#mail").textContent = d.email;
      $("#doneNote").textContent = d.next;
      $("#print").href = "tickets.html?o=" + encodeURIComponent(d.order_id) + "&k=" + encodeURIComponent(d.print_token);
    }, function () { go.disabled = false; go.textContent = "Get my ticket"; say(err, "We could not reach the server. Check your connection and try again."); });
  });
})();
