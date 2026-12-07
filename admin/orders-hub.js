/* Concours hub: Order desk, Will call, Cash drawer, Ticket tools, Customers (2026-11-24). First draft for human review.
   Back end: backend/24-orders-customers.sql. Loaded after admin.js, which hands over its helpers as window.ADM.
   Every write is a security-definer RPC that checks the admin role in the database and writes tix.admin_log.
   Nothing here charges a card, refunds through Stripe live, or sends email: resend only QUEUES a row in the email outbox,
   exchange only RECORDS "due" / "refund due", and a refund is executed only for test-mode orders (see the notice on screen). */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, money = A.money, n0 = A.n0, fmtDT = A.fmtDT, fmtD = A.fmtD, toast = A.toast,
    rpc = function (fn, args) { return A.rpc("tix", fn, args || {}); }, openDialog = A.openDialog, confirmAction = A.confirmAction, fld = A.fld, v = A.v,
    busy = A.busy, on = A.on, statusPill = A.statusPill, pill = A.pill, tile = A.tile, emptyRow = A.emptyRow, errBlock = A.errBlock, toCSV = A.toCSV, download = A.download,
    store = A.store, toCents = A.toCents, main = function () { return A.main(); };

  var CHANNELS = ["web", "app", "door", "kiosk", "admin", "comp"];
  var STATUSES = ["paid", "pending", "partially_refunded", "refunded", "comp", "cancelled", "failed"];
  var NOTE_TYPES = [["staff_comment", "Staff comment"], ["patron_inquiry", "Patron inquiry"], ["complaint", "Complaint"], ["refund_request", "Refund request"], ["refund_denied", "Refund denied"],
    ["ada_request", "ADA request"], ["fraud", "Fraud concern"], ["delivery_issue", "Delivery issue"], ["tickets_not_received", "Tickets not received"], ["updated_contact", "Updated contact"],
    ["needs_verifying", "Needs verifying"], ["relocation", "Relocation"], ["cancelled_event", "Cancelled or postponed event"], ["system_issue", "System issue"], ["alternate_contact", "Alternate contact"]];
  var EMAIL_RE = A.EMAIL_RE;
  function RO() { return !!(A.isRO && A.isRO()); }   // viewer / support: read only, the database refuses writes too

  // one small style block, so admin.css (edited by others) is not touched
  var st = document.createElement("style");
  st.textContent = "#ohDrawer{position:fixed;top:0;right:0;bottom:0;width:min(780px,100vw);background:var(--panel);border-left:1px solid var(--line);box-shadow:-8px 0 30px rgba(0,17,46,.25);z-index:40;overflow:auto;padding:16px 18px 40px}" +
    "#ohDrawer .dhead{display:flex;gap:10px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;margin-bottom:8px}" +
    "#ohScrim{position:fixed;inset:0;background:rgba(0,17,46,.35);z-index:39}" +
    ".oh-sec{margin-top:16px}.oh-sec>h3{margin-bottom:6px}.oh-tl{list-style:none;margin:0;padding:0}.oh-tl li{display:flex;gap:10px;padding:5px 0;border-bottom:1px solid var(--grid);font-size:13.5px}" +
    ".oh-tl time{flex:0 0 150px;color:var(--muted)}.oh-filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;align-items:end}" +
    ".oh-alert{border-left:6px solid var(--danger);background:var(--danger-bg);padding:10px 12px;border-radius:8px;font-weight:600}.oh-row{cursor:pointer}.oh-row:hover{background:var(--hl)}" +
    ".oh-card{border:1px solid var(--line);border-radius:10px;padding:12px;margin-bottom:10px;background:var(--panel)}.oh-big{font-family:var(--display);font-size:34px;font-weight:700}" +
    ".oh-ok{color:var(--ok)}.oh-bad{color:var(--danger)}";
  document.head.appendChild(st);

  function dollars(c) { return (Number(c || 0) / 100).toFixed(2); }
  function shortId(id) { return String(id || "").slice(0, 8).toUpperCase(); }
  function flagPill(h) { return h ? pill(h === "hold" ? "ON HOLD" : "FLAGGED", h === "hold" ? "bad" : "warn") : ""; }
  function trimOrNull(s) { s = (s || "").trim(); return s === "" ? null : s; }
  function pager(prefix, total, offset, limit) {
    var pg = Math.floor(offset / limit) + 1, pages = Math.max(1, Math.ceil(total / limit));
    return '<div class="btns" style="margin-top:8px;align-items:center"><button type="button" class="btn ghost sm" id="' + prefix + 'Prev"' + (offset <= 0 ? " disabled" : "") + '>Previous</button>' +
      '<span class="muted">Page ' + pg + " of " + pages + " - " + n0(total) + ' found</span><button type="button" class="btn ghost sm" id="' + prefix + 'Next"' + (offset + limit >= total ? " disabled" : "") + ">Next</button></div>";
  }
  function selectOpts(list, sel, blank) {
    return (blank != null ? '<option value="">' + esc(blank) + "</option>" : "") + list.map(function (x) {
      var val = Array.isArray(x) ? x[0] : x, lab = Array.isArray(x) ? x[1] : x;
      return '<option value="' + esc(val) + '"' + (String(val) === String(sel) ? " selected" : "") + ">" + esc(String(lab).replace(/_/g, " ")) + "</option>";
    }).join("");
  }
  function typeChoices(cat, blank) {
    return '<option value="">' + esc(blank) + "</option>" + (cat ? cat.types : []).map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(A.typeLabel(t.id)) + "</option>"; }).join("");
  }
  function reasonField(id, label) { return fld(id || "xReason", label || "Reason (required, saved in the audit log)", "textarea", "", { required: true, attrs: ' minlength="3" maxlength="500"', wide: true }); }

  // ================================================================================================ order drawer
  var drawer = null, scrim = null, drawerOrder = null, drawerAfter = null;
  function closeDrawer() {
    if (drawer) { drawer.remove(); drawer = null; } if (scrim) { scrim.remove(); scrim = null; }
    drawerOrder = null; document.removeEventListener("keydown", escKey);
    if (drawerAfter) drawerAfter();
  }
  function escKey(e) { if (e.key === "Escape" && drawer && !$("#dlg").open) closeDrawer(); }
  function openDrawer(orderId, after) {
    drawerOrder = orderId; if (after) drawerAfter = after;
    if (!drawer) {
      scrim = document.createElement("div"); scrim.id = "ohScrim"; scrim.addEventListener("click", closeDrawer);
      drawer = document.createElement("aside"); drawer.id = "ohDrawer"; drawer.setAttribute("role", "dialog"); drawer.setAttribute("aria-labelledby", "ohTitle"); drawer.tabIndex = -1;
      document.body.appendChild(scrim); document.body.appendChild(drawer); document.addEventListener("keydown", escKey);
    }
    drawer.innerHTML = '<p class="muted" role="status">Loading order...</p>';
    return Promise.all([rpc("admin_order_full", { p_order_id: orderId }), rpc("admin_order_tools_settings", { p_app: APP }).catch(function () { return {}; })]).then(function (r) {
      var d = r[0], set = r[1] || {};
      if (!d) { drawer.innerHTML = '<div class="dhead"><h2 id="ohTitle">Order not found</h2><button type="button" class="btn ghost sm" id="ohClose">Close</button></div>'; on("ohClose", "click", closeDrawer); return; }
      renderDrawer(d, set); drawer.focus({ preventScroll: true });
    });
  }
  function reload() { return drawerOrder ? openDrawer(drawerOrder) : Promise.resolve(); }

  function renderDrawer(d, set) {
    var o = d.order, m = d.money, tickets = d.tickets || [], live = tickets.filter(function (t) { return t.status === "issued" || t.status === "claimed"; });
    var held = d.hold && d.hold.kind === "hold";
    var h = '<div class="dhead"><div><h2 id="ohTitle">Order ' + esc(o.short) + "</h2><div class=\"muted\">" + fmtDT(o.created_at) + " - " + esc(o.channel) + (o.seller ? " - seller " + esc(o.seller) : "") + "</div>" +
      '<div>' + esc(o.buyer_name || "-") + ' <span class="muted">' + esc(o.buyer_email || "-") + "</span></div></div>" +
      '<div class="btns">' + statusPill(o.status) + (d.hold ? flagPill(d.hold.kind) : "") + '<button type="button" class="btn ghost sm" id="ohClose">Close</button></div></div>';
    if (d.hold) h += '<div class="oh-alert" role="status">' + esc(d.hold.kind === "hold" ? "On hold: refund, reissue, transfer, exchange and check-in are blocked. " : "Flagged. ") + esc(d.hold.reason) + "</div>";
    if (!RO()) h += '<div class="btns" style="margin:10px 0" role="toolbar" aria-label="Order actions">' +
      '<button type="button" class="btn ghost sm" id="odResend">Resend...</button>' +
      '<button type="button" class="btn ghost sm" id="odTransfer"' + (live.length && !held ? "" : " disabled") + ">Transfer...</button>" +
      '<button type="button" class="btn ghost sm" id="odContact">Edit contact...</button>' +
      '<button type="button" class="btn ghost sm" id="odExchange"' + (live.length && !held ? "" : " disabled") + ">Exchange...</button>" +
      '<button type="button" class="btn ghost sm" id="odRefund"' + (!held && (o.status === "paid" || o.status === "partially_refunded") && m.refundable_cents > 0 ? "" : " disabled") + ">Refund request...</button>" +
      '<button type="button" class="btn ghost sm" id="odNote">Add note...</button>' +
      '<button type="button" class="btn ghost sm" id="odFlag">' + (d.hold ? "Clear " + esc(d.hold.kind) : "Flag or hold...") + "</button></div>";
    h += '<div class="grid tiles">' + tile("Subtotal", money(m.subtotal_cents)) + tile("Discount", money(m.discount_cents), o.promo_code ? "Code " + o.promo_code : "") + tile("Tax", money(m.tax_cents)) + tile("Fees", money(m.fees_cents)) +
      tile("Total", money(m.total_cents)) + tile("Refunded", money(m.refunded_cents)) + tile("Net paid", money(m.net_paid_cents), m.open_adjustments_cents ? "Open adjustment " + money(m.open_adjustments_cents) : "") + "</div>";
    h += '<div class="oh-sec"><h3>Lines</h3><div class="tablewrap"><table><thead><tr><th scope="col">Ticket</th><th scope="col" class="num">Qty</th><th scope="col" class="num">Each</th><th scope="col" class="num">Discount</th><th scope="col" class="num">Tax</th><th scope="col" class="num">Fees</th><th scope="col" class="num">Line total</th></tr></thead><tbody>' +
      ((d.lines || []).length ? d.lines.map(function (l) { return "<tr><td>" + esc(l.name) + '<div class="muted">' + esc(l.event || "") + '</div></td><td class="num">' + n0(l.qty) + '</td><td class="num">' + money(l.unit_cents) + '</td><td class="num">' + money(l.discount_cents) +
        '</td><td class="num">' + money(l.tax_cents) + '</td><td class="num">' + money(l.fee_cents) + '</td><td class="num">' + money(l.line_total_cents) + "</td></tr>"; }).join("") : emptyRow(7, "No order lines (a door or comp order). Tickets are listed below.")) + "</tbody></table></div></div>";
    h += '<div class="oh-sec"><h3>Payments</h3><div class="tablewrap"><table><thead><tr><th scope="col">When</th><th scope="col">Kind</th><th scope="col">Method / reference</th><th scope="col">Status</th><th scope="col" class="num">Amount</th></tr></thead><tbody>' +
      ((d.payments || []).length ? d.payments.map(function (p) { return "<tr><td>" + fmtDT(p.at) + "</td><td>" + esc(p.kind) + (p.reason ? '<div class="muted">' + esc(p.reason) + "</div>" : "") + "</td><td>" + esc(p.method || "-") + '<div class="mono muted">' + esc(p.ref || "") + "</div></td><td>" +
        statusPill(p.status) + '</td><td class="num">' + money(p.amount_cents) + "</td></tr>"; }).join("") : emptyRow(5, "No payment recorded (free, comp or unpaid).")) + "</tbody></table></div></div>";
    h += (RO() ? '<p class="hint">View only (' + esc(A.role()) + '): personal details are masked and nothing here can be changed.</p>' : '') + '<div class="oh-sec"><h3>Tickets</h3><div class="tablewrap"><table><thead><tr><th scope="col"><span class="sr">Select</span></th><th scope="col">Serial</th><th scope="col">Type</th><th scope="col">Holder</th><th scope="col">Status</th><th scope="col">Scan history</th><th scope="col"></th></tr></thead><tbody>' +
      (tickets.length ? tickets.map(function (t) {
        var lv = t.status === "issued" || t.status === "claimed";
        return "<tr><td>" + (lv ? '<input type="checkbox" class="odSel" value="' + esc(t.id) + '" aria-label="Select ' + esc(t.serial) + '">' : "") + '</td><td class="mono">' + esc(t.serial) + "</td><td>" + esc(t.type || "-") + '<div class="muted">' + esc(t.event || "") + "</div></td><td>" + esc(t.holder_name || "-") +
          (t.reserved_email ? '<div class="muted">waiting: ' + esc(t.reserved_email) + "</div>" : "") + "</td><td>" + statusPill(t.status) + "</td><td>" +
          ((t.scans || []).length ? t.scans.map(function (s) { return '<div class="hint">' + fmtDT(s.at) + " - " + esc(s.gate || "") + " - " + esc(s.result) + "</div>"; }).join("") : '<span class="muted">None</span>') +
          '</td><td>' + (lv && !held && !RO() ? '<button type="button" class="btn ghost sm odReissue" data-t="' + esc(t.id) + '" data-s="' + esc(t.serial) + '">Reissue</button>' : "") + "</td></tr>";
      }).join("") : emptyRow(7, "No tickets on this order.")) + '</tbody></table></div><p class="hint">Tick tickets to limit Transfer, Exchange and Refund to them.</p></div>';
    h += '<div class="oh-sec"><h3>Adjustments and refunds</h3>' + ((d.adjustments || []).length ? '<div class="tablewrap"><table><thead><tr><th scope="col">When</th><th scope="col">Kind</th><th scope="col">Direction</th><th scope="col" class="num">Amount</th><th scope="col">Status</th><th scope="col"></th></tr></thead><tbody>' +
      d.adjustments.map(function (a) { var open = (a.status === "requested" || a.status === "submitted") && !RO();
        return "<tr><td>" + fmtDT(a.created_at) + "</td><td>" + esc(a.kind.replace(/_/g, " ")) + '<div class="muted">' + esc(a.reason || "") + "</div></td><td>" + esc(a.direction === "due" ? "customer owes" : a.direction === "refund" ? "refund due" : "even") + '</td><td class="num">' + money(a.amount_cents) + "</td><td>" + statusPill(a.status) +
          "</td><td>" + (open ? '<button type="button" class="btn ghost sm odAdj" data-id="' + a.id + '" data-act="settle">Mark settled</button> <button type="button" class="btn ghost sm odAdj" data-id="' + a.id + '" data-act="cancel">Cancel</button>' : "") + "</td></tr>"; }).join("") +
      "</tbody></table></div>" : '<p class="muted">None.</p>') + '<p class="hint">Settled means the money was collected or returned outside this page (card reader, cash, the Stripe refund path). Nothing here moves money.</p></div>';
    h += '<div class="oh-sec"><h3>Notes</h3>' + ((d.notes || []).length ? d.notes.map(function (n) {
      return '<div class="oh-card"><div class="muted">' + fmtDT(n.created_at) + " - " + esc(String(n.kind).replace(/_/g, " ")) + " - " + esc(n.by_email || "") + "</div><div>" + esc(n.note) + "</div>" +
        (n.follow_up_on ? '<div class="hint">Follow up ' + fmtD(n.follow_up_on) + " " + (n.follow_up_done || RO() ? pill(n.follow_up_done ? "done" : "open", n.follow_up_done ? "ok" : "warn") : '<button type="button" class="btn ghost sm odFu" data-id="' + n.id + '">Mark done</button>') + "</div>" : "") + "</div>";
    }).join("") : '<p class="muted">No notes.</p>') + "</div>";
    if ((d.emails || []).length) h += '<div class="oh-sec"><h3>Emails queued or sent</h3>' + d.emails.map(function (e) { return '<div class="hint">' + fmtDT(e.created_at) + " - " + esc(e.template) + " to " + esc(e.to_email) + " - " + esc(e.status) + "</div>"; }).join("") + "</div>";
    h += '<div class="oh-sec"><h3>Timeline and audit</h3><ul class="oh-tl">' + (d.timeline || []).slice().reverse().map(function (e) {
      return "<li><time>" + fmtDT(e.at) + "</time><span>" + esc(e.text || e.kind) + (e.by_email ? ' <span class="muted">by ' + esc(e.by_email) + "</span>" : "") + "</span></li>"; }).join("") + "</ul></div>";
    h += '<p class="hint" style="margin-top:14px">Customer: <button type="button" class="btn ghost sm" id="odCust">' + esc(d.customer_email || "-") + "</button></p>";
    drawer.innerHTML = h;
    function picked() { var ids = $$(".odSel", drawer).filter(function (c) { return c.checked; }).map(function (c) { return c.value; }); return ids.length ? ids : null; }
    on("ohClose", "click", closeDrawer);
    on("odCust", "click", function () { closeDrawer(); A.go("customers"); setTimeout(function () { if (window.__ohCustOpen) window.__ohCustOpen(d.customer_email); }, 200); });
    on("odResend", "click", function () { return resendDialog(d); });
    on("odTransfer", "click", function () { return transferDialog(d, picked()); });
    on("odContact", "click", function () { return contactDialog(d); });
    on("odExchange", "click", function () { return exchangeDialog(d, picked()); });
    on("odRefund", "click", function () { return refundDialog(d, picked(), set); });
    on("odNote", "click", function () { return noteDialog(d); });
    on("odFlag", "click", function () { return flagDialog(d); });
    $$(".odReissue", drawer).forEach(function (b) { on(b, "click", function () { return reissueDialog(b.dataset.t, b.dataset.s); }); });
    $$(".odAdj", drawer).forEach(function (b) { on(b, "click", function () { return adjDialog(b.dataset.id, b.dataset.act); }); });
    $$(".odFu", drawer).forEach(function (b) { on(b, "click", function () { return rpc("admin_order_note_done", { p_note_id: Number(b.dataset.id), p_done: true }).then(reload); }); });
  }

  // ---- drawer actions
  function resendDialog(d) {
    return openDialog({ title: "Resend to the buyer", body: '<div class="notice">This only <b>queues</b> a message in the Email outbox. Nothing is sent from here; the outbox sender decides when (and with a live provider the row is held until you release it).</div>' +
      '<div class="form">' + fld("rsKind", "What to resend", "select", "confirmation", { options: [["confirmation", "Order confirmation and tickets"], ["comp", "Complimentary ticket notice"]] }) +
      fld("rsTo", "Send to", "email", d.order.buyer_email || "", { hint: "Change this to send to a different address." }) + reasonField("rsWhy", "Why (saved in the audit log)") + "</div>",
      buttons: [{ label: "Queue it", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!EMAIL_RE.test(v(b, "rsTo"))) return "Enter a valid email address."; if (v(b, "rsWhy").length < 3) return "Enter a reason."; },
      collect: function (b) { return { kind: v(b, "rsKind"), to: v(b, "rsTo"), why: v(b, "rsWhy") }; } }).then(function (r) {
      if (!r) return;
      return rpc("admin_order_resend", { p_order_id: d.order.id, p_kind: r.kind, p_to: r.to, p_reason: r.why }).then(function (x) { toast(x.held ? "Queued and held (live provider): nothing was sent" : "Queued in the Email outbox. Nothing was sent."); return reload(); });
    });
  }
  function reissueDialog(tid, serial) {
    return confirmAction({ title: "Reissue ticket " + serial + "?", danger: true, confirmLabel: "Reissue",
      message: "A new ticket with a new serial and QR is issued on this order. <b>" + esc(serial) + "</b> is voided and will no longer scan. Capacity does not change." }).then(function (reason) {
      if (!reason) return;
      return rpc("admin_ticket_reissue", { p_ticket_id: tid, p_reason: reason }).then(function (x) { toast("Reissued as " + x["new"].serial); return reload(); });
    });
  }
  function contactDialog(d) {
    var o = d.order || {};
    return openDialog({ title: "Edit contact on this order", body: '<div class="notice">Changes the name and email on the order only. Tickets and the signed-in account link do not move (use Transfer for that). No email is sent.</div>' +
      '<div class="form">' + fld("ctName", "Buyer name", "text", o.buyer_name || "") + fld("ctEmail", "Buyer email", "email", o.buyer_email || "") + reasonField("ctWhy") + "</div>",
      buttons: [{ label: "Save contact", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (v(b, "ctEmail") && !EMAIL_RE.test(v(b, "ctEmail"))) return "Enter a valid email address."; if (v(b, "ctWhy").length < 3) return "Enter a reason."; },
      collect: function (b) { return { name: v(b, "ctName"), email: v(b, "ctEmail"), why: v(b, "ctWhy") }; } }).then(function (r) {
      if (!r) return;
      return rpc("admin_order_edit_contact", { p_order_id: d.order.id, p_name: trimOrNull(r.name), p_email: trimOrNull(r.email), p_reason: r.why }).then(function () { toast("Contact updated"); return reload(); });
    });
  }
  function transferDialog(d, ids) {
    var n = ids ? ids.length : (d.tickets || []).filter(function (t) { return t.status === "issued" || t.status === "claimed"; }).length;
    return openDialog({ title: "Transfer " + (ids ? n + " selected ticket(s)" : "all " + n + " live ticket(s)"), body: '<div class="notice warn">The tickets move to the new email. The old QR stops working at once (a new code is issued). No email is sent; use Resend if you want to queue one.</div>' +
      '<div class="form">' + fld("trTo", "New holder email", "email", "", { required: true }) + fld("trName", "New holder name", "text", "") + fld("trAll", "Also move the order to this customer", "check", false, { wide: true }) + reasonField("trWhy") + "</div>",
      buttons: [{ label: "Transfer", value: "ok", cls: "danger" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!EMAIL_RE.test(v(b, "trTo"))) return "Enter a valid email address."; if (v(b, "trWhy").length < 3) return "Enter a reason."; },
      collect: function (b) { return { to: v(b, "trTo"), name: v(b, "trName"), all: v(b, "trAll"), why: v(b, "trWhy") }; } }).then(function (r) {
      if (!r) return;
      return rpc("admin_order_transfer", { p_order_id: d.order.id, p_ticket_ids: ids, p_to_email: r.to, p_to_name: trimOrNull(r.name), p_reason: r.why, p_reassign_order: r.all }).then(function (x) {
        toast(x.transferred + " ticket(s) transferred" + (x.on_phone_now ? " (already on their phone)" : " (waiting for them to claim)")); return reload(); });
    });
  }
  function exchangeDialog(d, ids) {
    var cat = A.cat(), liveIds = ids || (d.tickets || []).filter(function (t) { return t.status === "issued" || t.status === "claimed"; }).map(function (t) { return t.id; });
    var quote = null;
    return A.loadCatalog().then(function () { cat = A.cat(); return openDialog({ title: "Exchange " + liveIds.length + " ticket(s)", wide: true,
      body: '<div class="notice">The old tickets are voided and new ones issued (new serials). The price difference is <b>recorded</b> as "customer owes" or "refund due"; no card is charged or refunded here.</div>' +
        '<div class="form">' + fld("exType", "Exchange to", "select", "", { html: typeChoices(cat, "Choose a ticket type") }) + "</div><div id=\"exQuote\" class=\"muted\" role=\"status\" style=\"margin:10px 0\">Choose a ticket type to see the price difference.</div>" + reasonField("exWhy"),
      buttons: [{ label: "Exchange", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      onOpen: function (b) {
        $("#exType", b).addEventListener("change", function () {
          var tid = this.value, out = $("#exQuote", b); quote = null;
          if (!tid) { out.textContent = "Choose a ticket type to see the price difference."; return; }
          out.textContent = "Calculating...";
          rpc("admin_order_exchange_quote", { p_order_id: d.order.id, p_ticket_ids: liveIds, p_new_type_id: tid }).then(function (q) {
            quote = q;
            out.innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Ticket</th><th scope="col">From</th><th scope="col" class="num">Paid</th><th scope="col" class="num">New price</th><th scope="col" class="num">Difference</th></tr></thead><tbody>' +
              q.rows.map(function (r) { return "<tr><td class=\"mono\">" + esc(r.serial) + "</td><td>" + esc(r.from_type || "") + '</td><td class="num">' + money(r.old_cents) + '</td><td class="num">' + money(r.new_cents) + '</td><td class="num">' + money(r.diff_cents) + "</td></tr>"; }).join("") +
              '</tbody></table></div><p style="margin-top:8px"><b>' + (q.direction === "due" ? "Customer owes " + money(q.amount_cents) : q.direction === "refund" ? "Refund due to customer " + money(q.amount_cents) : "Even exchange, no money difference") + "</b> (to " + esc(q.new_type) + ", " + esc(q.new_event) + ")</p>" +
              (q.warnings.length ? q.warnings.map(function (w) { return '<div class="notice warn">' + esc(w) + "</div>"; }).join("") : "");
          }).catch(function (e) { out.innerHTML = errBlock(e); });
        });
      },
      validate: function (b) { if (!quote) return "Choose a ticket type and wait for the price difference."; if (v(b, "exWhy").length < 3) return "Enter a reason."; },
      collect: function (b) { return { type: v(b, "exType"), why: v(b, "exWhy"), diff: quote.diff_cents }; } }); }).then(function (r) {
      if (!r) return;
      return rpc("admin_order_exchange", { p_order_id: d.order.id, p_ticket_ids: liveIds, p_new_type_id: r.type, p_reason: r.why, p_expected_diff_cents: r.diff }).then(function (x) {
        toast("Exchanged. " + (x.direction === "due" ? "Customer owes " + money(x.amount_cents) : x.direction === "refund" ? "Refund due " + money(x.amount_cents) : "No money difference") + " (recorded only)."); return reload(); });
    });
  }
  function refundDialog(d, ids, set) {
    var mode = (set && set.refund_mode) || "test", max = d.money.refundable_cents;
    return openDialog({ title: "Refund request", body: '<div class="notice warn">Refund mode is <b>' + esc(mode.toUpperCase()) + "</b>. " + (mode === "test" ? "Tickets are refunded through the existing refund function only for orders with no real Stripe payment. For any other order this is recorded as a <b>request</b> for the Stripe refund path. " : "") +
      "Up to " + money(max) + " can be refunded on this order.</div>" + (ids ? '<p class="hint">Applies to ' + ids.length + " selected ticket(s); refunded tickets stop scanning.</p>" : '<p class="hint">No tickets ticked: this records an amount-only request (a fee or goodwill refund).</p>') +
      '<div class="form">' + fld("rfAmt", "Amount (dollars)", "text", ids ? "" : "", { attrs: ' inputmode="decimal"', hint: ids ? "Blank = the tickets' paid price." : "Required." }) +
      (ids ? fld("rfExec", "Process through the refund function now (test orders only)", "check", false, { wide: true }) : "") + reasonField("rfWhy") + "</div>",
      buttons: [{ label: "Submit", value: "ok", cls: "danger" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { var c = toCents(v(b, "rfAmt")); if (v(b, "rfAmt") !== "" && (isNaN(c) || c <= 0)) return "Enter the amount as dollars."; if (!ids && (isNaN(c) || c <= 0)) return "Enter the amount."; if (c > max) return "That is more than the " + money(max) + " left."; if (v(b, "rfWhy").length < 3) return "Enter a reason."; },
      collect: function (b) { var c = toCents(v(b, "rfAmt")); return { cents: isNaN(c) ? null : c, exec: !!v(b, "rfExec"), why: v(b, "rfWhy") }; } }).then(function (r) {
      if (!r) return;
      return rpc("admin_order_refund_request", { p_order_id: d.order.id, p_ticket_ids: ids, p_amount_cents: r.cents, p_reason: r.why, p_execute: r.exec }).then(function (x) {
        toast(x.executed ? "Refund of " + money(x.amount_cents) + " sent to the refund function (" + x.mode + " mode)" : "Refund request recorded: " + money(x.amount_cents) + (x.notice ? ". " + x.notice : "")); return reload(); });
    });
  }
  function noteDialog(d) {
    return openDialog({ title: "Add a note", body: '<div class="form">' + fld("ntKind", "Type", "select", "staff_comment", { options: NOTE_TYPES }) + fld("ntFu", "Follow up on (optional)", "date", "") +
      fld("ntText", "Note", "textarea", "", { required: true, wide: true, attrs: ' maxlength="2000"' }) + "</div>",
      buttons: [{ label: "Save note", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!v(b, "ntText")) return "Write the note first."; },
      collect: function (b) { return { kind: v(b, "ntKind"), fu: v(b, "ntFu"), text: v(b, "ntText") }; } }).then(function (r) {
      if (!r) return;
      return rpc("admin_order_note", { p_order_id: d.order.id, p_kind: r.kind, p_note: r.text, p_follow_up: r.fu || null }).then(function () { toast("Note saved"); return reload(); });
    });
  }
  function flagDialog(d) {
    if (d.hold) return confirmAction({ title: "Clear the " + d.hold.kind + "?", confirmLabel: "Clear", message: "Removes the " + esc(d.hold.kind) + " (" + esc(d.hold.reason) + ")." }).then(function (reason) {
      if (!reason) return; return rpc("admin_order_flag", { p_order_id: d.order.id, p_kind: d.hold.kind, p_on: false, p_reason: reason }).then(function () { toast("Cleared"); return reload(); }); });
    return openDialog({ title: "Flag or hold this order", body: '<div class="form">' + fld("flKind", "Type", "select", "flag", { options: [["flag", "Flag (a marker only)"], ["hold", "Hold (blocks refund, reissue, transfer, exchange and check-in)"]] }) + reasonField("flWhy") + "</div>",
      buttons: [{ label: "Apply", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (v(b, "flWhy").length < 3) return "Enter a reason."; }, collect: function (b) { return { kind: v(b, "flKind"), why: v(b, "flWhy") }; } }).then(function (r) {
      if (!r) return; return rpc("admin_order_flag", { p_order_id: d.order.id, p_kind: r.kind, p_on: true, p_reason: r.why }).then(function () { toast(r.kind === "hold" ? "Order on hold" : "Order flagged"); return reload(); });
    });
  }
  function adjDialog(id, act) {
    return openDialog({ title: act === "settle" ? "Mark adjustment settled" : "Cancel adjustment", body: '<div class="notice">' + (act === "settle" ? "Record that the money was collected or returned outside this page. Nothing is charged here." : "The adjustment is dropped. Use this if the exchange was undone another way.") + "</div>" +
      '<div class="form">' + (act === "settle" ? fld("adRef", "Reference (receipt, refund id, optional)", "text", "") : "") + fld("adNote", act === "settle" ? "Note (optional)" : "Reason (required)", "textarea", "", { wide: true }) + "</div>",
      buttons: [{ label: act === "settle" ? "Mark settled" : "Cancel adjustment", value: "ok" }, { label: "Back", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (act === "cancel" && v(b, "adNote").length < 3) return "Enter a reason."; },
      collect: function (b) { return { ref: v(b, "adRef"), note: v(b, "adNote") }; } }).then(function (r) {
      if (!r) return; return rpc("admin_order_adjustment_settle", { p_adjustment_id: Number(id), p_action: act, p_ref: trimOrNull(r.ref), p_note: trimOrNull(r.note) }).then(function () { toast("Updated"); return reload(); });
    });
  }

  // ================================================================================================ 1. order desk
  var oFilters = store.get("hub.oFilters", {}), oPage = { offset: 0, limit: 50 };
  function readFilters() {
    var f = {}; function put(k, id, num) { var x = $("#" + id).value.trim(); if (x !== "") f[k] = num ? Math.round(Number(x) * 100) : x; }
    put("q", "ofQ"); put("ticket_type_id", "ofType"); put("event_id", "ofEvent"); put("promo", "ofPromo"); put("seller_id", "ofSeller"); put("date_from", "ofFrom"); put("date_to", "ofTo");
    put("min_cents", "ofMin", true); put("max_cents", "ofMax", true); put("scanned", "ofScan"); put("sort", "ofSort");
    if ($("#ofStatus").value) f.statuses = [$("#ofStatus").value]; if ($("#ofChannel").value) f.channels = [$("#ofChannel").value]; if ($("#ofFlag").checked) f.flagged = true;
    return f;
  }
  VIEWS.orderdesk = function () {
    return Promise.all([A.loadCatalog(), rpc("admin_sellers_report", { p_app: APP }).catch(function () { return []; })]).then(function (r) {
      if (A.state.view !== "orderdesk") return;   // the person moved on while this loaded
      var cat = A.cat(), sellers = r[1] || [], f = oFilters;
      main().innerHTML = '<div class="view"><div class="head"><div><h1>Order desk</h1><div class="muted">Find any order, open it, and fix things. Every action is saved in the audit log.</div></div></div>' +
        '<form id="ofForm" class="panel" role="search"><div class="oh-filters">' +
        fld("ofQ", "Name, email, order number, ticket serial, reference", "search", f.q || "") +
        fld("ofStatus", "Status", "select", (f.statuses || [""])[0], { html: selectOpts(STATUSES, (f.statuses || [""])[0], "Any status") }) +
        fld("ofChannel", "Channel", "select", (f.channels || [""])[0], { html: selectOpts(CHANNELS, (f.channels || [""])[0], "Any channel") }) +
        fld("ofType", "Ticket type", "select", f.ticket_type_id || "", { html: typeChoices(cat, "Any ticket type").replace('value="' + (f.ticket_type_id || "-") + '"', 'value="' + f.ticket_type_id + '" selected') }) +
        fld("ofEvent", "Event", "select", f.event_id || "", { html: '<option value="">Any event</option>' + (cat ? cat.events : []).map(function (e) { return '<option value="' + esc(e.id) + '"' + (e.id === f.event_id ? " selected" : "") + ">" + esc(e.title) + "</option>"; }).join("") }) +
        fld("ofPromo", "Promo code", "text", f.promo || "") +
        fld("ofSeller", "Seller", "select", f.seller_id || "", { html: '<option value="">Any seller</option>' + sellers.map(function (s) { return '<option value="' + esc(s.id) + '"' + (s.id === f.seller_id ? " selected" : "") + ">" + esc(s.name) + "</option>"; }).join("") }) +
        fld("ofFrom", "Placed from", "date", f.date_from || "") + fld("ofTo", "Placed to", "date", f.date_to || "") +
        fld("ofMin", "Min total ($)", "text", f.min_cents != null ? dollars(f.min_cents) : "", { attrs: ' inputmode="decimal"' }) + fld("ofMax", "Max total ($)", "text", f.max_cents != null ? dollars(f.max_cents) : "", { attrs: ' inputmode="decimal"' }) +
        fld("ofScan", "Scanned", "select", f.scanned || "", { options: [["", "Any"], ["yes", "Checked in"], ["no", "Not checked in"]] }) +
        fld("ofSort", "Sort", "select", f.sort || "newest", { options: [["newest", "Newest first"], ["oldest", "Oldest first"], ["total_desc", "Largest total"]] }) +
        fld("ofFlag", "Flagged or on hold only", "check", !!f.flagged) + "</div>" +
        '<div class="btns" style="margin-top:12px"><button class="btn" type="submit" id="ofGo">Search</button><button class="btn ghost" type="button" id="ofReset">Reset</button><button class="btn ghost" type="button" id="ofCsv">Download CSV</button></div></form>' +
        '<div id="ofOut" style="margin-top:14px"></div></div>';
      $("#ofForm").addEventListener("submit", busy($("#ofGo"), function () { oPage.offset = 0; return searchOrders(); }));
      on("ofReset", "click", function () { oFilters = {}; store.set("hub.oFilters", {}); oPage.offset = 0; return VIEWS.orderdesk(); });
      on("ofCsv", "click", exportOrders);
      return searchOrders();
    });
  };
  function searchOrders() {
    oFilters = readFilters(); store.set("hub.oFilters", oFilters);
    return rpc("admin_orders_search", { p_app: APP, p_f: oFilters, p_limit: oPage.limit, p_offset: oPage.offset }).then(function (r) {
      $("#ofOut").innerHTML = '<div class="tablewrap"><table><caption class="sr">Orders</caption><thead><tr><th scope="col">Order</th><th scope="col">Placed</th><th scope="col">Buyer</th><th scope="col">Status</th><th scope="col">Channel</th><th scope="col" class="num">Total</th><th scope="col" class="num">Tickets</th><th scope="col">Event</th><th scope="col"></th></tr></thead><tbody>' +
        (r.rows.length ? r.rows.map(function (o) {
          return '<tr class="oh-row" tabindex="0" data-id="' + esc(o.id) + '"><td class="mono">' + esc(o.short) + "</td><td>" + fmtDT(o.created_at) + "</td><td>" + esc(o.buyer_name || "") + '<div class="muted">' + esc(o.buyer_email || "-") + "</div></td><td>" + statusPill(o.status) + " " + flagPill(o.hold) +
            "</td><td>" + esc(o.channel) + (o.seller ? '<div class="muted">' + esc(o.seller) + "</div>" : "") + '</td><td class="num">' + money(o.total_cents) + '</td><td class="num">' + n0(o.live_tickets) + "/" + n0(o.tickets) + (o.scanned ? '<div class="muted">' + n0(o.scanned) + " in</div>" : "") +
            '</td><td class="muted">' + esc(o.events || "-") + '</td><td><button type="button" class="btn ghost sm" data-id="' + esc(o.id) + '">Open</button></td></tr>'; }).join("") : emptyRow(9, "No orders match these filters.")) + "</tbody></table></div>" + pager("of", r.total, r.offset, r.limit);
      $$("#ofOut tr.oh-row").forEach(function (tr) {
        tr.addEventListener("click", function (e) { if (e.target.closest("button") && e.target.dataset.id !== tr.dataset.id) return; openDrawer(tr.dataset.id); });
        tr.addEventListener("keydown", function (e) { if (e.key === "Enter") openDrawer(tr.dataset.id); });
      });
      on("ofPrev", "click", function () { oPage.offset = Math.max(0, oPage.offset - oPage.limit); return searchOrders(); });
      on("ofNext", "click", function () { oPage.offset += oPage.limit; return searchOrders(); });
    });
  }
  function exportOrders() {
    oFilters = readFilters(); var rows = [], off = 0;
    function next() {
      return rpc("admin_orders_search", { p_app: APP, p_f: oFilters, p_limit: 1000, p_offset: off }).then(function (r) {
        rows = rows.concat(r.rows); off += 1000;
        if (r.rows.length === 1000 && rows.length < 5000) return next();
        if (!rows.length) { toast("Nothing to export"); return; }
        download("orders-" + A.todayStr() + ".csv", toCSV([["Order", "short"], ["Order id", "id"], ["Placed", function (x) { return x.created_at; }], ["Buyer", "buyer_name"], ["Email", "buyer_email"], ["Status", "status"], ["Channel", "channel"],
          ["Payment method", "payment_method"], ["Total", "total_cents", "$"], ["Promo", "promo_code"], ["Seller", "seller"], ["Tickets", "tickets"], ["Live tickets", "live_tickets"], ["Checked in", "scanned"], ["Events", "events"], ["Hold", "hold"]], rows));
        toast(n0(rows.length) + " order(s) exported" + (rows.length >= 5000 ? " (first 5,000; narrow the filters for the rest)" : ""));
      });
    }
    return next();
  }

  // ================================================================================================ 4. will call
  VIEWS.willcall = function () {
    return A.loadCatalog().then(function () {
      if (A.state.view !== "willcall") return;
      var cat = A.cat(), f = store.get("hub.wc", { q: "", event: "", unchecked: true });
      main().innerHTML = '<div class="view"><div class="head"><div><h1>Will call</h1><div class="muted">Find a guest by name, email, order number or ticket serial, and check them in. Check-ins use the WILLCALL gate and are saved like any scan.</div></div></div>' +
        '<form id="wcForm" class="panel" role="search"><div class="oh-filters">' + fld("wcQ", "Name, email, order number or serial", "search", f.q) +
        fld("wcEvent", "Event", "select", f.event, { html: '<option value="">All events</option>' + (cat ? cat.events : []).map(function (e) { return '<option value="' + esc(e.id) + '"' + (e.id === f.event ? " selected" : "") + ">" + esc(e.title) + "</option>"; }).join("") }) +
        fld("wcUn", "Only people not yet checked in", "check", f.unchecked) + '</div><div class="btns" style="margin-top:10px"><button class="btn" type="submit" id="wcGo">Search</button><button class="btn ghost" type="button" id="wcCsv">Download list (CSV)</button></div></form>' +
        '<div id="wcOut" style="margin-top:14px"></div></div>';
      var last = [];
      function load() {
        f = { q: v(document, "wcQ"), event: v(document, "wcEvent"), unchecked: v(document, "wcUn") }; store.set("hub.wc", f);
        return rpc("admin_willcall_list", { p_app: APP, p_event_id: f.event || null, p_q: f.q || null, p_unchecked_only: f.unchecked, p_limit: 200 }).then(function (rows) {
          last = rows || [];
          $("#wcOut").innerHTML = last.length ? last.map(function (g) {
            var n = g.tickets.length, done = g.tickets.filter(function (t) { return t.checked_in; }).length;
            return '<div class="oh-card"><div class="head"><div><b>' + esc(g.buyer_name || "-") + '</b> <span class="muted">' + esc(g.buyer_email || "") + '</span><div class="mono muted">Order ' + esc(g.short) + " - " + n + " ticket(s), " + done + " in</div></div>" +
              '<div class="btns">' + flagPill(g.hold) + '<button type="button" class="btn sm wcAll" data-o="' + esc(g.order_id) + '"' + (done === n || g.hold === "hold" ? " disabled" : "") + (RO() ? " hidden" : "") + '>Check in all remaining</button><button type="button" class="btn ghost sm wcOpen" data-o="' + esc(g.order_id) + '">Open order</button></div></div>' +
              g.tickets.map(function (t) { return '<label class="check" style="display:flex;gap:8px;padding:4px 0"><input type="checkbox" class="wcSel" data-o="' + esc(g.order_id) + '" value="' + esc(t.id) + '"' + (t.checked_in || RO() ? " disabled" : "") + "> <span class=\"mono\">" + esc(t.serial) + "</span> " + esc(t.type) + " " + esc(t.holder_name ? "- " + t.holder_name : "") +
                (t.checked_in ? " " + pill("in " + fmtDT(t.checked_at), "ok") : "") + "</label>"; }).join("") +
              (RO() ? "" : '<div class="btns" style="margin-top:6px"><button type="button" class="btn ghost sm wcSome" data-o="' + esc(g.order_id) + '"' + (g.hold === "hold" ? " disabled" : "") + ">Check in ticked</button></div>") + "</div>";
          }).join("") : '<p class="muted">No one matches. (Only paid or comp orders with live tickets are listed.)</p>';
          function doCheckin(ids) {
            if (!ids.length) { toast("Tick at least one ticket"); return Promise.resolve(); }
            return rpc("admin_willcall_checkin", { p_app: APP, p_ticket_ids: ids, p_gate: null }).then(function (x) {
              var bad = x.results.filter(function (y) { return y.result !== "valid"; });
              toast(x.checked_in + " checked in" + (bad.length ? "; " + bad.map(function (y) { return y.serial + " " + y.result.replace(/_/g, " ") + (y.note ? " (" + y.note + ")" : ""); }).join(", ") : "")); return load();
            });
          }
          $$(".wcAll").forEach(function (b) { on(b, "click", function () { return doCheckin($$(".wcSel").filter(function (c) { return c.dataset.o === b.dataset.o && !c.disabled; }).map(function (c) { return c.value; })); }); });
          $$(".wcSome").forEach(function (b) { on(b, "click", function () { return doCheckin($$(".wcSel").filter(function (c) { return c.dataset.o === b.dataset.o && c.checked; }).map(function (c) { return c.value; })); }); });
          $$(".wcOpen").forEach(function (b) { on(b, "click", function () { return openDrawer(b.dataset.o, load); }); });
        });
      }
      $("#wcForm").addEventListener("submit", busy($("#wcGo"), load));
      on("wcCsv", "click", function () {
        var rows = []; last.forEach(function (g) { g.tickets.forEach(function (t) { rows.push({ order: g.short, name: g.buyer_name, email: g.buyer_email, serial: t.serial, type: t.type, holder: t.holder_name, in: t.checked_in ? "yes" : "no", at: t.checked_at }); }); });
        if (!rows.length) return toast("Nothing to export");
        download("will-call-" + A.todayStr() + ".csv", toCSV([["Order", "order"], ["Buyer", "name"], ["Email", "email"], ["Serial", "serial"], ["Ticket", "type"], ["Holder", "holder"], ["Checked in", "in"], ["At", "at"]], rows));
      });
      return load();
    });
  };

  // ================================================================================================ 5. cash drawer
  var drawerSel = null;
  VIEWS.drawer = function () {
    var day = store.get("hub.drDay", A.todayStr());
    return Promise.all([rpc("admin_drawers", { p_app: APP }), rpc("admin_order_tools_settings", { p_app: APP }).catch(function () { return {}; })]).then(function (r) {
      if (A.state.view !== "drawer") return;
      var list = r[0] || [], open = list.filter(function (d) { return d.status === "open"; }), closed = list.filter(function (d) { return d.status === "closed"; });
      if (!drawerSel || !list.some(function (d) { return d.id === drawerSel; })) drawerSel = open.length ? open[0].id : null;
      main().innerHTML = '<div class="view"><div class="head"><div><h1>Cash drawer</h1><div class="muted">Open a drawer with a float, record cash sales, adds and paid-outs, then settle with the count. Alert level default: ' + money((r[1] || {}).drawer_alert_cents) + ".</div></div></div>" +
        '<section class="panel"><h2>Drawers</h2><div class="tablewrap"><table><thead><tr><th scope="col">Drawer</th><th scope="col">Status</th><th scope="col">Opened</th><th scope="col" class="num">Float</th><th scope="col" class="num">Balance / expected</th><th scope="col" class="num">Counted</th><th scope="col" class="num">Over / short</th><th scope="col"></th></tr></thead><tbody>' +
        (list.length ? list.map(function (d) { var os = d.over_short_cents;
          return "<tr><td>" + esc(d.name) + "</td><td>" + statusPill(d.status) + (d.alert ? " " + pill("make a drop", "bad") : "") + "</td><td>" + fmtDT(d.opened_at) + '</td><td class="num">' + money(d.opening_float_cents) + '</td><td class="num">' + money(d.status === "open" ? d.balance_cents : d.expected_cents) + '</td><td class="num">' + (d.counted_cents == null ? "-" : money(d.counted_cents)) +
            '</td><td class="num ' + (os ? (os < 0 ? "oh-bad" : "oh-ok") : "") + '">' + (os == null ? "-" : (os > 0 ? "+" : "") + money(os)) + (d.over_short_flag ? " " + pill("review", "bad") : "") + '</td><td><button type="button" class="btn ghost sm drOpen" data-id="' + esc(d.id) + '">View</button></td></tr>'; }).join("") : emptyRow(8, "No drawers yet.")) + "</tbody></table></div>" +
        (RO() ? "" : '<div class="btns" style="margin-top:10px"><button type="button" class="btn" id="drNew">Open a drawer...</button></div>') + '</section><div id="drDetail" style="margin-top:14px"></div>' +
        '<section class="panel" style="margin-top:14px"><h2>Day report</h2><div class="btns"><div class="field"><label for="drDay">Day</label><input type="date" id="drDay" value="' + esc(day) + '"></div><button type="button" class="btn ghost" id="drRep" style="align-self:flex-end">Show</button><button type="button" class="btn ghost" id="drCsv" style="align-self:flex-end">Download CSV</button></div><div id="drReport" style="margin-top:10px"></div></section></div>';
      $$(".drOpen").forEach(function (b) { on(b, "click", function () { drawerSel = b.dataset.id; return showDrawer(); }); });
      on("drNew", "click", openDrawerDialog);
      on("drRep", "click", dayReport); on("drCsv", "click", dayCsv);
      return Promise.all([drawerSel ? showDrawer() : null, dayReport()]);
    });
  };
  function openDrawerDialog() {
    return openDialog({ title: "Open a drawer", body: '<div class="form">' + fld("dnName", "Drawer name", "text", "Front desk", { required: true }) + fld("dnFloat", "Opening float ($)", "text", "200.00", { attrs: ' inputmode="decimal"', required: true }) +
      fld("dnAlert", "Alert when cash goes above ($, optional)", "text", "", { attrs: ' inputmode="decimal"' }) + fld("dnNote", "Note (optional)", "text", "", { wide: true }) + "</div>",
      buttons: [{ label: "Open drawer", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!v(b, "dnName")) return "Name the drawer."; var c = toCents(v(b, "dnFloat")); if (isNaN(c) || c < 0) return "Enter the opening float as dollars."; if (v(b, "dnAlert") && isNaN(toCents(v(b, "dnAlert")))) return "Alert level must be dollars."; },
      collect: function (b) { return { name: v(b, "dnName"), flt: toCents(v(b, "dnFloat")), alert: v(b, "dnAlert") ? toCents(v(b, "dnAlert")) : null, note: v(b, "dnNote") }; } }).then(function (r) {
      if (!r) return; return rpc("admin_drawer_open", { p_app: APP, p_name: r.name, p_float_cents: r.flt, p_alert_cents: r.alert, p_note: trimOrNull(r.note) }).then(function (d) { drawerSel = d.id; toast("Drawer opened"); return VIEWS.drawer(); });
    });
  }
  function showDrawer() {
    return rpc("admin_drawer_summary", { p_drawer_id: drawerSel }).then(function (d) {
      var box = $("#drDetail"); if (!box || !d) return; var isOpen = d.status === "open" && !RO();
      box.innerHTML = '<section class="panel"><div class="head"><h2>' + esc(d.name) + " " + statusPill(d.status) + "</h2></div>" +
        (d.alert ? '<div class="oh-alert" role="alert">Cash in this drawer is ' + money(d.balance_cents) + ", above the " + money(d.alert_cents) + " alert level. Make a safe drop.</div>" : "") +
        '<div class="grid tiles" style="margin-top:10px">' + tile("Opening float", money(d.opening_float_cents)) + tile("Cash sales", money(d.sales_cents)) + tile("Cash added", money(d.adds_cents)) + tile("Paid out", money(d.paid_out_cents)) + tile("Safe drops", money(d.drops_cents)) +
        tile(isOpen ? "Expected cash now" : "Expected at close", money(isOpen ? d.balance_cents : d.expected_cents)) + (isOpen ? "" : tile("Counted", money(d.counted_cents)) + tile("Over / short", (d.over_short_cents > 0 ? "+" : "") + money(d.over_short_cents), d.over_short_flag ? "Needs review" : "")) + "</div>" +
        (isOpen ? '<h3 class="oh-sec">Record</h3><div class="form">' + fld("deKind", "What", "select", "sale", { options: [["sale", "Cash sale"], ["add", "Cash added (change from safe)"], ["paid_out", "Paid out"], ["drop", "Safe drop"]] }) + fld("deAmt", "Amount ($)", "text", "", { attrs: ' inputmode="decimal"' }) +
          fld("deWhy", "Reason (required for add, paid out, drop)", "text", "", { wide: true }) + '</div><div class="btns" style="margin-top:8px"><button type="button" class="btn" id="deAdd">Record</button><button type="button" class="btn ghost" id="dePull">Pull in box office cash sales' +
          (d.unrecorded_cash_sales ? " (" + d.unrecorded_cash_sales + " waiting)" : "") + '</button></div>' : "") +
        '<h3 class="oh-sec">Entries</h3><div class="tablewrap"><table><thead><tr><th scope="col">When</th><th scope="col">Kind</th><th scope="col">Detail</th><th scope="col">By</th><th scope="col" class="num">Amount</th></tr></thead><tbody>' +
        d.entries.map(function (e) { return "<tr><td>" + fmtDT(e.at) + "</td><td>" + esc(e.kind.replace(/_/g, " ")) + "</td><td>" + esc(e.reason || "") + (e.order_short ? ' <span class="mono muted">order ' + esc(e.order_short) + "</span>" : "") + '</td><td class="muted">' + esc(e.by_email || "") + '</td><td class="num">' + money(e.amount_cents) + "</td></tr>"; }).join("") + "</tbody></table></div>" +
        (isOpen ? '<h3 class="oh-sec">Settle and close</h3><div class="form">' + fld("dcCount", "Cash counted ($)", "text", "", { attrs: ' inputmode="decimal"' }) + fld("dcNote", "Note (required if over or short)", "text", "", { wide: true }) + '</div><p id="dcPrev" class="muted" role="status"></p><div class="btns"><button type="button" class="btn danger" id="dcClose">Settle and close drawer</button></div>' : (d.closed_note ? '<p class="muted">Close note: ' + esc(d.closed_note) + "</p>" : "")) + "</section>";
      if (!isOpen) return;
      on("deAdd", "click", function () {
        var c = toCents(v(box, "deAmt")); if (isNaN(c) || c <= 0) return toast("Enter the amount as dollars");
        return rpc("admin_drawer_entry", { p_drawer_id: d.id, p_kind: v(box, "deKind"), p_amount_cents: c, p_reason: trimOrNull(v(box, "deWhy")), p_order_id: null }).then(function (x) { toast(x.alert ? "Recorded. Cash is above the alert level: make a drop." : "Recorded"); return VIEWS.drawer(); });
      });
      on("dePull", "click", function () { return rpc("admin_drawer_pull_sales", { p_drawer_id: d.id }).then(function (x) { toast(x.pulled ? x.pulled + " cash sale(s) added" : "No new box office cash sales"); return VIEWS.drawer(); }); });
      $("#dcCount", box).addEventListener("input", function () {
        var c = toCents(this.value), el = $("#dcPrev", box);
        if (isNaN(c)) { el.textContent = ""; return; } var os = c - d.balance_cents;
        el.innerHTML = "Expected " + money(d.balance_cents) + ", counted " + money(c) + " = <b class=\"" + (os < 0 ? "oh-bad" : os > 0 ? "oh-ok" : "") + '">' + (os === 0 ? "balanced" : (os > 0 ? "over by " : "short by ") + money(Math.abs(os))) + "</b>";
      });
      on("dcClose", "click", function () {
        var c = toCents(v(box, "dcCount")); if (isNaN(c) || c < 0) return toast("Enter the cash counted as dollars");
        var os = c - d.balance_cents;
        return confirmAction({ title: "Close " + d.name + "?", reason: false, danger: os !== 0, confirmLabel: "Settle and close", message: "Expected <b>" + money(d.balance_cents) + "</b>, counted <b>" + money(c) + "</b>: " + (os === 0 ? "balanced." : (os > 0 ? "over by " : "short by ") + "<b>" + money(Math.abs(os)) + "</b>.") + " A closed drawer cannot be changed." }).then(function (ok) {
          if (!ok) return; return rpc("admin_drawer_close", { p_drawer_id: d.id, p_counted_cents: c, p_note: trimOrNull(v(box, "dcNote")) }).then(function (x) { toast("Closed. Over/short " + money(x.over_short_cents)); return VIEWS.drawer(); });
        });
      });
    });
  }
  var lastReport = null;
  function dayReport() {
    var day = v(document, "drDay") || A.todayStr(); store.set("hub.drDay", day);
    return rpc("admin_drawer_day_report", { p_app: APP, p_day: day }).then(function (r) {
      lastReport = r; var t = r.totals, el = $("#drReport"); if (!el) return;
      el.innerHTML = '<div class="grid tiles">' + tile("Drawers", n0(t.drawers)) + tile("Opening floats", money(t.opening_float_cents)) + tile("Expected", money(t.expected_cents)) + tile("Counted", money(t.counted_cents)) + tile("Over / short", (t.over_short_cents > 0 ? "+" : "") + money(t.over_short_cents)) +
        tile("Box office cash orders", n0(r.box_office_cash.orders), money(r.box_office_cash.total_cents)) + "</div>" + '<p class="muted" style="margin-top:8px">Entries by kind: ' + (Object.keys(r.entries).length ? Object.keys(r.entries).map(function (k) { return esc(k.replace(/_/g, " ")) + " " + money(r.entries[k]); }).join(", ") : "none") + ".</p>";
    });
  }
  function dayCsv() {
    return (lastReport ? Promise.resolve() : dayReport()).then(function () {
      var rows = lastReport.drawers; if (!rows.length) return toast("No drawers that day");
      download("cash-drawers-" + lastReport.day + ".csv", toCSV([["Drawer", "name"], ["Status", "status"], ["Opened", "opened_at"], ["Closed", "closed_at"], ["Float", "opening_float_cents", "$"], ["Cash sales", "sales_cents", "$"], ["Added", "adds_cents", "$"], ["Paid out", "paid_out_cents", "$"],
        ["Drops", "drops_cents", "$"], ["Expected", "expected_cents", "$"], ["Counted", "counted_cents", "$"], ["Over/short", "over_short_cents", "$"], ["Note", "closed_note"]], rows));
    });
  }

  // ================================================================================================ 6. ticket tools
  VIEWS.tickettools = function () {
    if (RO()) { main().innerHTML = '<div class="view"><h1>Ticket tools</h1><div class="notice">Ticket tools are for admins only.</div></div>'; return; }
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Ticket tools</h1><div class="muted">Bulk void, restore, or reset scan state for a list of tickets. Admins only. Every run needs a reason and is saved in the audit log.</div></div></div>' +
      '<section class="panel"><div class="notice warn"><b>Void</b> stops tickets scanning (no money moves). <b>Restore</b> brings a voided ticket back. <b>Reset scan state</b> sets a ticket\'s entry scans aside so it can be used again (undo is available). Use the Order desk for refunds.</div>' +
      '<div class="form">' + fld("ttSerials", "Ticket serials (one per line, or separated by commas)", "textarea", "", { wide: true, attrs: ' rows="6" spellcheck="false" autocapitalize="characters"' }) +
      fld("ttAct", "Action", "select", "void", { options: [["void", "Void tickets"], ["restore", "Restore voided tickets"], ["reset_scan", "Reset scan state"], ["undo_reset_scan", "Undo a scan reset"]] }) + reasonField("ttWhy") + '</div>' +
      '<div class="btns" style="margin-top:10px"><button type="button" class="btn danger" id="ttRun">Run on these tickets</button></div></section><div id="ttOut" style="margin-top:14px"></div></div>';
    on("ttRun", "click", function () {
      var serials = v(document, "ttSerials").split(/[\s,;]+/).map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean).filter(function (s, i, a) { return a.indexOf(s) === i; });
      var act = v(document, "ttAct"), why = v(document, "ttWhy");
      if (!serials.length) return toast("Enter at least one serial"); if (serials.length > 500) return toast("At most 500 at a time"); if (why.length < 3) return toast("Enter a reason (at least 3 characters)");
      var label = { void: "void", restore: "restore", reset_scan: "reset the scan state of", undo_reset_scan: "undo the scan reset on" }[act];
      return confirmAction({ title: "Confirm bulk change", reason: false, danger: true, confirmLabel: "Yes, " + label.split(" ")[0], message: "You are about to <b>" + esc(label) + " " + serials.length + " ticket(s)</b>.<br>Reason: " + esc(why) }).then(function (ok) {
        if (!ok) return;
        return rpc("admin_bulk_ticket_status", { p_app: APP, p_ticket_ids: null, p_serials: serials, p_action: act, p_reason: why }).then(function (x) {
          var missing = serials.length - x.results.length;
          $("#ttOut").innerHTML = '<section class="panel"><h2>Result</h2><p><b>' + x.changed + " changed</b>, " + x.skipped + " skipped" + (missing > 0 ? ", " + missing + " serial(s) not found" : "") + '.</p><div class="tablewrap"><table><thead><tr><th scope="col">Serial</th><th scope="col">Result</th><th scope="col">Note</th></tr></thead><tbody>' +
            x.results.map(function (y) { return '<tr><td class="mono">' + esc(y.serial) + "</td><td>" + esc(y.result) + "</td><td class=\"muted\">" + esc(y.note || "") + "</td></tr>"; }).join("") + '</tbody></table></div><div class="btns" style="margin-top:8px"><button type="button" class="btn ghost" id="ttCsv">Download result (CSV)</button></div></section>';
          on("ttCsv", "click", function () { download("ticket-tools-" + A.todayStr() + ".csv", toCSV([["Serial", "serial"], ["Result", "result"], ["Note", "note"]], x.results)); });
          toast(x.changed + " changed, " + x.skipped + " skipped");
        });
      });
    });
  };

  // ================================================================================================ 7. customers
  var cState = { q: "", consent: "", min: "", offset: 0, limit: 50, open: null };
  VIEWS.customers = function () {
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Customers</h1><div class="muted">Everyone who has bought or been given a ticket, combined by email. Merging two records is reversible and never changes an order.</div></div></div>' +
      '<form id="cuForm" class="panel" role="search"><div class="oh-filters">' + fld("cuQ", "Name, email or phone", "search", cState.q) +
      fld("cuConsent", "Marketing consent", "select", cState.consent, { options: [["", "Any"], ["consented", "Consented"], ["none", "No consent on file"], ["unsubscribed", "Unsubscribed"]] }) + fld("cuMin", "At least this many orders", "text", cState.min, { attrs: ' inputmode="numeric"' }) + "</div>" +
      '<div class="btns" style="margin-top:10px"><button class="btn" type="submit" id="cuGo">Search</button><button class="btn ghost" type="button" id="cuCsv">Download CSV</button><button class="btn ghost" type="button" id="cuDup">Find duplicates</button><button class="btn ghost" type="button" id="cuLog">Merge log</button></div></form>' +
      '<div id="cuOut" style="margin-top:14px"></div><div id="cuDetail" style="margin-top:14px"></div></div>';
    $("#cuForm").addEventListener("submit", busy($("#cuGo"), function () { cState.offset = 0; return searchCustomers(); }));
    on("cuCsv", "click", exportCustomers); on("cuDup", "click", showDupes); on("cuLog", "click", showMergeLog);
    return searchCustomers().then(function () { if (cState.open) return openCustomer(cState.open); });
  };
  function cFilters() { cState.q = v(document, "cuQ"); cState.consent = v(document, "cuConsent"); cState.min = v(document, "cuMin"); return { consent: cState.consent || null, min_orders: cState.min ? Number(cState.min) : null }; }
  function consentPill(c) { return c === "consented" ? pill("consented", "ok") : c === "unsubscribed" ? pill("unsubscribed", "bad") : pill("no consent", ""); }
  function searchCustomers() {
    var f = cFilters();
    return rpc("admin_customers_search", { p_app: APP, p_q: cState.q || null, p_f: f, p_limit: cState.limit, p_offset: cState.offset }).then(function (r) {
      $("#cuOut").innerHTML = '<div class="tablewrap"><table><caption class="sr">Customers</caption><thead><tr><th scope="col">Customer</th><th scope="col" class="num">Orders</th><th scope="col" class="num">Spent</th><th scope="col">Last order</th><th scope="col">Consent</th><th scope="col"></th></tr></thead><tbody>' +
        (r.rows.length ? r.rows.map(function (c) { return '<tr class="oh-row" tabindex="0" data-e="' + esc(c.email) + '"><td>' + esc(c.customer_name || "-") + '<div class="muted">' + esc(c.email) + (c.merged_emails ? " (+" + c.merged_emails + " merged)" : "") + "</div>" + (c.tags && c.tags.length ? c.tags.map(function (t) { return pill(t); }).join(" ") : "") + '</td><td class="num">' + n0(c.orders) +
          '</td><td class="num">' + money(c.spent_cents) + "</td><td>" + fmtD(c.last_order) + "</td><td>" + consentPill(c.consent) + '</td><td><button type="button" class="btn ghost sm" data-e="' + esc(c.email) + '">Open</button></td></tr>'; }).join("") : emptyRow(6, "No customers match.")) + "</tbody></table></div>" + pager("cu", r.total, cState.offset, cState.limit);
      $$("#cuOut tr.oh-row").forEach(function (tr) { tr.addEventListener("click", function () { openCustomer(tr.dataset.e); }); tr.addEventListener("keydown", function (e) { if (e.key === "Enter") openCustomer(tr.dataset.e); }); });
      on("cuPrev", "click", function () { cState.offset = Math.max(0, cState.offset - cState.limit); return searchCustomers(); });
      on("cuNext", "click", function () { cState.offset += cState.limit; return searchCustomers(); });
    });
  }
  function exportCustomers() {
    var f = cFilters(), rows = [], off = 0;
    function next() { return rpc("admin_customers_search", { p_app: APP, p_q: cState.q || null, p_f: f, p_limit: 1000, p_offset: off }).then(function (r) {
      rows = rows.concat(r.rows); off += 1000; if (r.rows.length === 1000 && rows.length < 10000) return next();
      if (!rows.length) return toast("Nothing to export");
      download("customers-" + A.todayStr() + ".csv", toCSV([["Email", "email"], ["Name", "customer_name"], ["Phone", "phone"], ["Orders", "orders"], ["Paid orders", "paid_orders"], ["Spent", "spent_cents", "$"], ["First order", "first_order"], ["Last order", "last_order"], ["Marketing consent", "consent"], ["Tags", function (x) { return (x.tags || []).join(" "); }]], rows));
      toast(n0(rows.length) + " customer(s) exported");
    }); }
    return next();
  }
  window.__ohCustOpen = function (email) { cState.open = email; if (VIEWS.customers && $("#cuDetail")) return openCustomer(email); };
  function openCustomer(email) {
    cState.open = email;
    return rpc("admin_customer_detail", { p_app: APP, p_email: email }).then(function (c) {
      var el = $("#cuDetail"); if (!el) return; var s = c.stats || {}, p = c.profile || {};
      el.innerHTML = '<section class="panel"><div class="head"><div><h2>' + esc(p.customer_name || c.email) + '</h2><div class="muted">' + esc(c.email) + (c.emails.length > 1 ? " - also: " + esc(c.emails.filter(function (x) { return x !== c.email; }).join(", ")) : "") + '</div></div><div class="btns">' + (RO() ? "" : '<button type="button" class="btn ghost sm" id="cdMerge">Merge another record into this one...</button>') + '<button type="button" class="btn ghost sm" id="cdClose">Close</button></div></div>' +
        '<div class="grid tiles" style="margin:10px 0">' + tile("Orders", n0(s.orders), n0(s.paid_orders) + " paid or comp") + tile("Spent", money(s.spent_cents)) + tile("Live tickets", n0(s.tickets)) + tile("Refunded", money(s.refunded_cents)) + tile("First order", fmtD(s.first_order)) + tile("Last order", fmtD(s.last_order)) + "</div>" +
        '<h3>Profile</h3><div class="form">' + fld("cdName", "Name", "text", p.customer_name || "", { disabled: RO() }) + fld("cdPhone", "Phone", "text", p.phone || "", { disabled: RO() }) + fld("cdTags", "Tags (comma separated)", "text", (p.tags || []).join(", "), { wide: true, disabled: RO() }) + '</div>' + (RO() ? "" : '<div class="btns" style="margin-top:8px"><button type="button" class="btn sm" id="cdSave">Save profile</button></div>') +
        '<h3 class="oh-sec">Marketing consent</h3>' + (c.consent.length ? '<div class="tablewrap"><table><thead><tr><th scope="col">Email</th><th scope="col">Consent</th><th scope="col">Since</th><th scope="col">Unsubscribed</th><th scope="col">Source</th></tr></thead><tbody>' + c.consent.map(function (m) {
          return "<tr><td>" + esc(m.email) + "</td><td>" + (m.effective ? pill("can email", "ok") : m.unsubscribed_at ? pill("unsubscribed", "bad") : pill("no consent")) + "</td><td>" + fmtD(m.consented_at) + "</td><td>" + fmtD(m.unsubscribed_at) + "</td><td>" + esc(m.source || "") + "</td></tr>"; }).join("") + "</tbody></table></div>" : '<p class="muted">No consent on file (not mailable for marketing).</p>') +
        (c.suppressed.length ? '<div class="notice warn">On the email suppression list: ' + esc(c.suppressed.join(", ")) + "</div>" : "") +
        '<h3 class="oh-sec">Order history</h3><div class="tablewrap"><table><thead><tr><th scope="col">Order</th><th scope="col">Placed</th><th scope="col">Status</th><th scope="col">Channel</th><th scope="col" class="num">Tickets</th><th scope="col" class="num">Total</th><th scope="col"></th></tr></thead><tbody>' +
        (c.orders.length ? c.orders.map(function (o) { return '<tr><td class="mono">' + esc(o.short) + "</td><td>" + fmtDT(o.created_at) + "</td><td>" + statusPill(o.status) + "</td><td>" + esc(o.channel) + (o.buyer_email !== c.email ? '<div class="muted">' + esc(o.buyer_email) + "</div>" : "") + '</td><td class="num">' + n0(o.tickets) + '</td><td class="num">' + money(o.total_cents) +
          '</td><td><button type="button" class="btn ghost sm cdOrder" data-id="' + esc(o.id) + '">Open</button></td></tr>'; }).join("") : emptyRow(7, "No orders.")) + "</tbody></table></div>" +
        (c.passes.length ? '<h3 class="oh-sec">Passes</h3><p class="mono">' + c.passes.map(function (x) { return esc(x.serial) + " (" + x.year + ", " + esc(x.status) + ")"; }).join("<br>") + "</p>" : "") +
        '<h3 class="oh-sec">Notes</h3>' + (RO() ? "" : '<div class="btns"><div class="field" style="flex:1;min-width:220px"><label for="cdNote">Add a note</label><input id="cdNote" maxlength="2000"></div><button type="button" class="btn sm" id="cdAddNote" style="align-self:flex-end">Add</button></div>') +
        (c.notes.length ? c.notes.map(function (n) { return '<div class="oh-card"><div class="muted">' + fmtDT(n.created_at) + " - " + esc(n.by_email || "") + "</div>" + esc(n.note) + "</div>"; }).join("") : '<p class="muted">No notes.</p>') +
        (c.merges.length ? '<h3 class="oh-sec">Merges</h3>' + c.merges.map(function (m) { return '<div class="hint">' + fmtDT(m.merged_at) + ": " + esc(m.from_email) + " into " + esc(m.into_email) + " - " + esc(m.reason) + (m.undone_at ? " (undone " + fmtD(m.undone_at) + ")" : "") + "</div>"; }).join("") : "") + "</section>";
      el.scrollIntoView({ block: "start" });
      on("cdClose", "click", function () { cState.open = null; el.innerHTML = ""; });
      $$(".cdOrder", el).forEach(function (b) { on(b, "click", function () { return openDrawer(b.dataset.id, function () { openCustomer(email); }); }); });
      on("cdSave", "click", function () { return rpc("admin_customer_save", { p_app: APP, p_email: c.email, p: { name: v(el, "cdName"), phone: v(el, "cdPhone"), tags: v(el, "cdTags").split(",").map(function (x) { return x.trim(); }).filter(Boolean) } }).then(function () { toast("Saved"); return openCustomer(c.email); }); });
      on("cdAddNote", "click", function () { var t = v(el, "cdNote"); if (!t) return toast("Write the note first"); return rpc("admin_customer_note", { p_app: APP, p_email: c.email, p_note: t }).then(function () { toast("Note added"); return openCustomer(c.email); }); });
      on("cdMerge", "click", function () { return mergeDialog(null, c.email); });
    });
  }
  function mergeDialog(fromEmail, intoEmail) {
    return openDialog({ title: "Merge customer records", body: '<div class="notice">One customer record is combined into the other for searching, history, notes and consent. <b>No order is changed</b> and the merge can be undone from the Merge log.</div>' +
      '<div class="form">' + fld("mgFrom", "Merge this email (it will point to the other)", "email", fromEmail || "", { required: true }) + fld("mgInto", "Into this email (the one you keep)", "email", intoEmail || "", { required: true }) + reasonField("mgWhy") + "</div>",
      buttons: [{ label: "Merge", value: "ok", cls: "danger" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!EMAIL_RE.test(v(b, "mgFrom")) || !EMAIL_RE.test(v(b, "mgInto"))) return "Enter both email addresses."; if (v(b, "mgFrom").toLowerCase() === v(b, "mgInto").toLowerCase()) return "Those are the same address."; if (v(b, "mgWhy").length < 3) return "Enter a reason."; },
      collect: function (b) { return { from: v(b, "mgFrom"), into: v(b, "mgInto"), why: v(b, "mgWhy") }; } }).then(function (r) {
      if (!r) return; return rpc("admin_customer_merge", { p_app: APP, p_from_email: r.from, p_into_email: r.into, p_reason: r.why }).then(function (x) { toast("Merged. Undo it from the Merge log if that was a mistake."); cState.open = x.into_email; return VIEWS.customers(); });
    });
  }
  function showDupes() {
    return rpc("admin_customer_duplicates", { p_app: APP }).then(function (rows) {
      $("#cuOut").innerHTML = '<section class="panel"><h2>Possible duplicates</h2><p class="hint">Same name on different emails, or the same mailbox written two ways (Gmail dots and plus tags). Check before merging.</p><div class="tablewrap"><table><thead><tr><th scope="col">Why</th><th scope="col">Emails</th><th scope="col" class="num">Orders</th><th scope="col"></th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (g, i) { return "<tr><td>" + esc(g.why) + (g.customer_name ? '<div class="muted">' + esc(g.customer_name) + "</div>" : "") + "</td><td>" + g.emails.map(esc).join("<br>") + '</td><td class="num">' + n0(g.orders) + '</td><td>' + (RO() ? "" : '<button type="button" class="btn ghost sm dpMerge" data-i="' + i + '">Merge...</button>') + "</td></tr>"; }).join("") : emptyRow(4, "No duplicates found.")) + "</tbody></table></div></section>";
      $$(".dpMerge").forEach(function (b) { on(b, "click", function () { var g = rows[Number(b.dataset.i)]; return mergeDialog(g.emails[1] || "", g.emails[0] || ""); }); });
    });
  }
  function showMergeLog() {
    return rpc("admin_customer_merges", { p_app: APP }).then(function (rows) {
      $("#cuOut").innerHTML = '<section class="panel"><h2>Merge log</h2><div class="tablewrap"><table><thead><tr><th scope="col">When</th><th scope="col">Merged</th><th scope="col">Into</th><th scope="col">Reason</th><th scope="col">By</th><th scope="col"></th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (m) { return "<tr><td>" + fmtDT(m.merged_at) + "</td><td>" + esc(m.from_email) + "</td><td>" + esc(m.into_email) + "</td><td>" + esc(m.reason) + '</td><td class="muted">' + esc(m.by_email || "") + "</td><td>" + (m.undone_at || RO() ? pill(m.undone_at ? "undone" : "active", "") : '<button type="button" class="btn ghost sm mlUndo" data-id="' + m.id + '">Undo</button>') + "</td></tr>"; }).join("") : emptyRow(6, "No merges yet.")) + "</tbody></table></div></section>";
      $$(".mlUndo").forEach(function (b) { on(b, "click", function () {
        return confirmAction({ title: "Undo this merge?", confirmLabel: "Undo merge", message: "The two records become separate customers again." }).then(function (reason) {
          if (!reason) return; return rpc("admin_customer_unmerge", { p_app: APP, p_merge_id: Number(b.dataset.id), p_reason: reason }).then(function () { toast("Merge undone"); return showMergeLog(); }); }); }); });
    });
  }
})();
