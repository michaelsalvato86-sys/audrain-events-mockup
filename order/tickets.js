/* Print-at-home ticket page (2026-11-24). First draft for human review. Back end: backend/29-scanning-attendance.sql.
   Two ways in, both returning ONLY the buyer's own order (the database decides; this page cannot widen it):
     tickets.html?o=<order id>&k=<link token>   anonymous, the unguessable link token is the credential (tix.order_tickets_by_token)
     tickets.html?o=<order id>                  signed in on this browser as the buyer (tix.my_order_tickets)
   The code on each ticket is a static serial reference for the box office and will-call desk. It is NOT a gate credential: entry is the signed,
   rotating pass in the Audrain Concours app (see the note the server sends, shown on the page and on the printout). */
(function () {
  "use strict";
  var CFG = window.ORDER_CONFIG || {};
  var $ = function (s) { return document.querySelector(s); };
  var q = new URLSearchParams(location.search);
  var orderId = (q.get("o") || "").trim(), token = (q.get("k") || "").trim();
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function fmt(iso) { return iso ? new Date(iso).toLocaleString("en-US", { timeZone: CFG.tz || "America/New_York", weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : ""; }
  function fail(msg, signIn) {
    $("#status").className = "notice err"; $("#status").setAttribute("role", "alert");
    $("#status").innerHTML = esc(msg) + (signIn ? ' <a href="./#lookup">Find my order</a>' : "");
  }
  function drawQR(canvas, text) {
    var qr = window.qrcode(0, "M"); qr.addData(String(text), "Byte"); qr.make();
    var n = qr.getModuleCount(), margin = 4, cell = 5, px = (n + margin * 2) * cell;
    canvas.width = px; canvas.height = px; canvas.style.width = "180px"; canvas.style.height = "180px"; canvas.style.imageRendering = "pixelated";
    var c = canvas.getContext("2d"); c.fillStyle = "#fff"; c.fillRect(0, 0, px, px); c.fillStyle = "#00112E";
    for (var r = 0; r < n; r++) for (var k = 0; k < n; k++) if (qr.isDark(r, k)) c.fillRect((k + margin) * cell, (r + margin) * cell, cell, cell);
    canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", "Ticket reference code " + text);
  }
  function render(d) {
    $("#status").hidden = true; $("#out").hidden = false;
    $("#title").textContent = "Your tickets, order " + d.order_number;
    $("#sub").textContent = d.buyer_name ? "For " + d.buyer_name + (d.pass_serial ? " - account number " + d.pass_serial : "") : (d.pass_serial ? "Account number " + d.pass_serial : "");
    $("#note").textContent = d.note || "Show the Audrain Concours app on your phone for entry.";
    var list = d.tickets || [];
    $("#tickets").innerHTML = list.map(function (t, i) {
      return '<section class="ticket" aria-label="Ticket ' + (i + 1) + '"><div class="info"><div class="type">' + esc(t.type) + '</div><div class="ev">' + esc(t.event) + "</div><div>" + esc(fmt(t.starts_at)) + (t.venue ? " - " + esc(t.venue) : "") + "</div>" +
        (t.holder_name ? "<div>Guest: " + esc(t.holder_name) + "</div>" : "") + (t.pickup_name ? "<div>Alternate pickup name: " + esc(t.pickup_name) + "</div>" : "") +
        '<div class="mono">' + esc(t.serial) + '</div><div class="muted">Show the app for entry</div></div><canvas data-qr="' + esc(t.qr_text) + '"></canvas></section>';
    }).join("") || '<p class="muted">There are no active tickets on this order.</p>';
    Array.prototype.forEach.call(document.querySelectorAll("canvas[data-qr]"), function (c) { try { drawQR(c, c.getAttribute("data-qr")); } catch (e) { c.replaceWith(document.createTextNode("")); } });
    document.title = "Your Audrain Concours tickets - " + d.order_number;
  }
  function explain(reason) {
    if (reason === "sign_in") return fail("Sign in with the email you ordered with to see these tickets, or open the link from your confirmation email.", true);
    if (reason === "try_later") return fail("Too many attempts. Please try again in an hour, or contact the box office.");
    if (reason === "not_ready") return fail("This order has no printable tickets right now. If you think that is wrong, contact the box office.");
    return fail("We could not open those tickets. The link may have expired. Open the Audrain Concours app, or find your order again.", true);
  }
  $("#print").addEventListener("click", function () { window.print(); });
  if (!UUID.test(orderId)) return fail("This ticket link is not complete.");
  if (!window.supabase || !window.supabase.createClient) return fail("The page could not load. Refresh to try again.");
  var client = window.supabase.createClient(CFG.url, CFG.anon, { auth: { storageKey: CFG.storageKey || "sb-concours-order", persistSession: !token, autoRefreshToken: !token, detectSessionInUrl: false } });
  var call = token
    ? client.schema("tix").rpc("order_tickets_by_token", { p_order_id: orderId, p_token: token })
    : client.schema("tix").rpc("my_order_tickets", { p_app: CFG.app || "concours", p_order_id: orderId });
  call.then(function (r) {
    if (r.error) return token ? fail("We could not load your tickets right now. Please try again.") : explain("sign_in");   // signed out: the database refuses the call
    var d = r.data || {};
    if (d.ok) render(d); else explain(d.reason);
  }, function () { fail("We could not reach the server. Check your connection and try again."); });
})();
