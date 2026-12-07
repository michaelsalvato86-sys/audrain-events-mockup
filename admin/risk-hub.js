/* Concours hub: Tender sale, House accounts, Approvals, Fraud and risk, Disputes (2026-11-24). First draft for human, finance and counsel review.
   Back end: backend/32-orders-risk.sql. Loaded after admin.js, which hands over its helpers as window.ADM. Generated from deploy/admin_orders_risk.block.js
   by deploy/patch_admin_orders_risk.py; edit the block, not this file. Nothing here charges a card, calls Stripe or sends email. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, money = A.money, n0 = A.n0, fmtDT = A.fmtDT, toast = A.toast, rpc = A.rpc, openDialog = A.openDialog,
    confirmAction = A.confirmAction, fld = A.fld, v = A.v, busy = A.busy, on = A.on, pill = A.pill, tile = A.tile, emptyRow = A.emptyRow, errBlock = A.errBlock, toCSV = A.toCSV,
    download = A.download, store = A.store, toCents = A.toCents, dollars = A.dollars, todayStr = A.todayStr, loadCatalog = A.loadCatalog, typeLabel = A.typeLabel,
    main = { set innerHTML(h) { A.main().innerHTML = h; } };
  function closeDialog() { var d = document.getElementById("dlg"); if (d && d.open) d.close(); }
  function table(cols, rows, empty) {
    return '<div class="tablewrap"><table><thead><tr>' + cols.map(function (c) { return '<th scope="col"' + (c[2] ? ' class="num"' : "") + ">" + esc(c[0]) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      (rows.length ? rows.map(function (r) { return "<tr>" + cols.map(function (c) { return "<td" + (c[2] ? ' class="num"' : "") + ">" + c[1](r) + "</td>"; }).join("") + "</tr>"; }).join("") : emptyRow(cols.length, empty)) + "</tbody></table></div>";
  }
  function rangeBar(prefix, from, to, extra) {
    return '<div class="btns" style="align-items:flex-end"><div class="field"><label for="' + prefix + 'From">From</label><input type="date" id="' + prefix + 'From" value="' + esc(from) + '"></div>' +
      '<div class="field"><label for="' + prefix + 'To">To</label><input type="date" id="' + prefix + 'To" value="' + esc(to) + '"></div><button type="button" class="btn ghost" id="' + prefix + 'Go">Update</button>' + (extra || "") + "</div>";
  }
  // ===================================================================================== Tenders, approvals, risk and disputes (backend/32-orders-risk.sql) 2026-11-24
  /* Box office with several payment types (check, house account, gift card, split, change), house-account invoices and aging, a
     two-person approval inbox, the blocked-customer list with a suspicious-activity report, and the chargeback playbook board.
     Everything here is admin only and enforced in the database (support may only create approval requests). Nothing here charges a
     card, calls Stripe or sends email. First draft: finance and counsel review the wording and the controls before relying on them. */
  var NOT_ON32 = "Not switched on yet - needs backend/32-orders-risk.sql applied.";
  function rpc32(fn, args) { return rpc("tix", fn, args).catch(function (e) { if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON32); n.notOn = true; throw n; } throw e; }); }
  var RK_SINK = {};   // a page that was navigated away from while a request was running: writes go nowhere instead of throwing
  function $s(sel) { return $(sel) || RK_SINK; }
  function rkShort(id) { return String(id || "").slice(0, 8).toUpperCase(); }
  function rkBtn(cls, attr, label) { return '<button type="button" class="btn ' + cls + '" ' + attr + ">" + esc(label) + "</button>"; }
  function rkDays(d) { return d == null ? "-" : (d < 0 ? Math.abs(d) + " day(s) overdue" : d === 0 ? "today" : d + " day(s)"); }
  var RK_KINDS = [["cash", "Cash"], ["check", "Check"], ["house_account", "House account (pay later)"], ["gift_card", "Gift card"], ["card_in_person", "Card in person (reader)"]];
  var RK_ACTIONS = { refund: "Refund", "void": "Void tickets", exchange: "Exchange", fee_change: "Fee change", bulk_reset: "Bulk status reset", price_override: "Price override" };

  // ---------------------------------------------------------------- tender sale
  VIEWS.tendersale = function () {
    var practice = store.get("adm.rkPractice", true);
    return Promise.all([loadCatalog(true), rpc("tix", "admin_drawers", { p_app: APP }).catch(function () { return null; })]).then(function (r) {
      var types = A.cat().types.filter(function (t) { return t.sales_open; });
      var drawers = ((r[1] && (r[1].drawers || r[1].open)) || (Array.isArray(r[1]) ? r[1] : [])).filter(function (d) { return d.status === "open"; });
      main.innerHTML = '<div class="view"><div class="head"><div><h1>Tender sale</h1><div class="muted">Box office sale paid by check, house account, gift card, cash with change, or a split of several.</div></div></div>' +
        '<div class="notice" role="status">This <b>records</b> how the buyer paid. <b>No card is charged here</b>, and no real money moves: a check is noted, a house account creates an invoice to collect later, a gift card is drawn down on the gift card ledger. Practice mode prices and checks everything and saves nothing.</div>' +
        '<section class="panel" aria-labelledby="tsH"><h2 id="tsH">1. Tickets</h2>' + (types.length ? "" : '<div class="notice warn">No ticket type is switched on for sale.</div>') +
        table([["Ticket", function (t) { return esc(typeLabel(t.id)); }], ["Price", function (t) { return money(t.price_cents) + (t.fee_cents ? " + " + money(t.fee_cents) + " fee" : ""); }, 1],
          ["Quantity", function (t) { return '<input type="number" min="0" max="50" step="1" value="0" class="ts-qty" data-tt="' + esc(t.id) + '" aria-label="Quantity of ' + esc(t.name) + '" style="width:5em">'; }, 1]], types, "Nothing for sale.") +
        '<div class="form" style="margin-top:12px">' + fld("ts_name", "Buyer name", "text", "") + fld("ts_email", "Buyer email (optional)", "email", "") +
        fld("ts_badge", "Badge serial", "text", "", { hint: "Blank = create a new badge.", attrs: ' autocapitalize="characters" autocomplete="off"' }) + fld("ts_note", "Note (required if the change given differs from the change due)", "text", "", { wide: true }) + "</div></section>" +
        '<section class="panel" aria-labelledby="tpH"><h2 id="tpH">2. Payments</h2><div id="tsRows"></div><div class="btns" style="margin:8px 0">' + rkBtn("ghost", 'id="tsAdd"', "Add a payment") + "</div>" +
        '<div class="form">' + fld("ts_drawer", "Cash drawer", "select", "", { html: '<option value="">Do not record in a drawer</option>' + drawers.map(function (d) { return '<option value="' + esc(d.id) + '">' + esc(d.name) + "</option>"; }).join(""), hint: "Only the cash kept (not the change) goes into the drawer." }) +
        fld("ts_given", "Change actually given ($)", "text", "", { hint: "Blank = the change due. A different amount is recorded as over/short.", attrs: ' inputmode="decimal"' }) +
        fld("ts_prac", "Practice mode (nothing is saved)", "check", practice, { wide: true }) + "</div>" +
        '<div id="tsOut" class="notice" role="status" style="margin-top:10px">Choose tickets and add the payments, then check.</div>' +
        '<div class="btns" style="margin-top:12px">' + rkBtn("ghost", 'id="tsCheck"', "Check payments") + rkBtn("", 'id="tsGo"', "Review and record") + "</div></section></div>";
      function rowHtml() {
        return '<div class="panel ts-row" style="padding:10px;margin-bottom:8px"><div class="form">' +
          fld("", "Type", "select", "cash", { options: RK_KINDS, attrs: ' class="ts-kind"' }).replace('id=""', "") +
          '<div class="field ts-f ts-cash"><label>Cash handed over ($)</label><input class="ts-tend" inputmode="decimal"></div>' +
          '<div class="field ts-f ts-amt" hidden><label>Amount ($)</label><input class="ts-amount" inputmode="decimal"></div>' +
          '<div class="field ts-f ts-check" hidden><label>Check number</label><input class="ts-cn" maxlength="30"></div><div class="field ts-f ts-check" hidden><label>Bank</label><input class="ts-bank" maxlength="60"></div>' +
          '<div class="field ts-f ts-house" hidden><label>Account (company or sponsor)</label><input class="ts-acct" maxlength="120"></div><div class="field ts-f ts-house" hidden><label>Account email (optional)</label><input class="ts-aem" type="email"></div>' +
          '<div class="field ts-f ts-gift" hidden><label>Gift card serial or code</label><input class="ts-gift" maxlength="60" autocapitalize="characters"></div>' +
          '<div class="field ts-f ts-ref" hidden><label>Receipt or reference</label><input class="ts-rref" maxlength="120"></div></div>' +
          '<div class="btns">' + rkBtn("ghost", 'data-rm="1"', "Remove") + "</div></div>";
      }
      function syncRow(row) {
        var k = $(".ts-kind", row).value;
        $$(".ts-f", row).forEach(function (el) {
          var show = (el.classList.contains("ts-cash") && k === "cash") || (el.classList.contains("ts-amt") && k !== "cash") || (el.classList.contains("ts-check") && k === "check") ||
            (el.classList.contains("ts-house") && k === "house_account") || (el.classList.contains("ts-gift") && k === "gift_card") || (el.classList.contains("ts-ref") && k === "card_in_person");
          el.hidden = !show;
        });
      }
      function addRow() {
        var w = document.createElement("div"); w.innerHTML = rowHtml(); var row = w.firstChild; $("#tsRows").appendChild(row); syncRow(row);
        $(".ts-kind", row).addEventListener("change", function () { syncRow(row); });
        $("[data-rm]", row).addEventListener("click", function () { row.remove(); });
      }
      function tenders() {
        return $$(".ts-row").map(function (row) {
          var k = $(".ts-kind", row).value, c = function (sel) { return $(sel, row).value.trim(); };
          if (k === "cash") { var t = toCents(c(".ts-tend")); if (isNaN(t) || t < 0) throw new Error("Enter the cash handed over."); return { kind: "cash", tendered_cents: t }; }
          var a = toCents(c(".ts-amount")); if (isNaN(a) || a < 1) throw new Error("Enter an amount for each " + k.replace(/_/g, " ") + " payment.");
          var o = { kind: k, amount_cents: a };
          if (k === "check") { o.check_number = c(".ts-cn"); o.bank = c(".ts-bank"); }
          if (k === "house_account") { o.account_name = c(".ts-acct"); o.account_email = c(".ts-aem"); }
          if (k === "gift_card") o.gift_ident = c(".ts-gift");
          if (k === "card_in_person") o.ref = c(".ts-rref");
          return o;
        });
      }
      function items() { return $$(".ts-qty").map(function (i) { return { ticket_type_id: i.dataset.tt, qty: Number(i.value || 0) }; }).filter(function (x) { return x.qty > 0; }); }
      function args(test) {
        var given = v(document, "ts_given"), g = given === "" ? null : toCents(given);
        if (g != null && isNaN(g)) throw new Error("Change given must be an amount.");
        return { p_app: APP, p_items: items(), p_buyer: { name: v(document, "ts_name"), email: v(document, "ts_email") }, p_tenders: tenders(), p_pass_serial: v(document, "ts_badge") || null, p_seller_id: null,
          p_note: v(document, "ts_note") || null, p_drawer_id: v(document, "ts_drawer") || null, p_change_given_cents: g, p_test: test };
      }
      function summary(res) {
        var q = res.tender, rc = res.receipt || {};
        return '<p>Total <b>' + money(q.total_cents) + "</b> (" + n0(rc.ticket_count) + " ticket(s))</p>" +
          table([["Payment", function (l) { return esc(l.kind.replace(/_/g, " ")) + (l.check_number ? " #" + esc(l.check_number) : "") + (l.account_name ? " - " + esc(l.account_name) : ""); }],
            ["Applied", function (l) { return money(l.amount_cents); }, 1], ["Handed over", function (l) { return l.tendered_cents == null ? "" : money(l.tendered_cents); }, 1]], q.lines, "") +
          '<p style="margin-top:8px">Change due: <b style="font-size:1.3em">' + money(q.change_due_cents) + "</b>" + (res.over_short_cents ? " &nbsp; Over/short: <b>" + money(res.over_short_cents) + "</b> (" + (res.over_short_cents > 0 ? "drawer over" : "drawer short") + ")" : "") + "</p>";
      }
      on("tsAdd", "click", function () { if ($$(".ts-row").length >= 6) throw new Error("At most 6 payments."); addRow(); });
      on("tsCheck", "click", function () {
        if (!items().length) throw new Error("Enter a quantity for at least one ticket.");
        return rpc32("admin_rk_tender_sale", args(true)).then(function (res) { $s("#tsOut").className = "notice"; $s("#tsOut").innerHTML = "<b>Payments add up.</b> " + summary(res); })
          .catch(function (e) { $s("#tsOut").className = "notice warn"; $s("#tsOut").textContent = e.message; });
      });
      on("tsGo", "click", function () {
        if (!items().length) throw new Error("Enter a quantity for at least one ticket.");
        var prac = v(document, "ts_prac"); store.set("adm.rkPractice", prac);
        return rpc32("admin_rk_tender_sale", args(true)).then(function (res) {
          return openDialog({ title: prac ? "Practice sale (nothing will be saved)" : "Confirm sale", wide: true,
            body: (prac ? '<div class="notice">Practice mode is on. Finishing saves nothing.</div>' : '<div class="notice warn">This records the sale, issues the tickets and writes the payments now.</div>') + summary(res),
            buttons: [{ label: prac ? "Finish practice" : "Record sale", value: "ok" }, { label: "Back", value: "cancel", cls: "ghost" }] });
        }).then(function (ok) {
          if (!ok) return;
          if (prac) { toast("Practice finished. Nothing was saved."); return; }
          return rpc32("admin_rk_tender_sale", args(false)).then(function (s) {
            var rc = s.receipt || {};
            return openDialog({ title: "Sale recorded", wide: true, body: '<p>Order <span class="mono">' + esc(rkShort(s.order_id)) + "</span> - " + money(s.tender.total_cents) + " - paid by " + esc(String(s.payment_method).replace(/_/g, " ")) + "</p>" + summary(s) +
              (s.invoice_ids && s.invoice_ids.length ? '<div class="notice">A house-account invoice was created. Find it under House accounts.</div>' : "") +
              (rc.badge_qr ? '<div class="notice warn"><b>New badge. Print it now: the code is shown only once.</b><br>Serial <span class="mono">' + esc(rc.pass_serial) + '</span><br>QR text <span class="mono" style="word-break:break-all">' + esc(rc.badge_qr) + "</span></div>" : ""),
              buttons: [{ label: "Done", value: "ok" }] });
          }).then(function () { if (A.state.view === "tendersale") return VIEWS.tendersale(); });
        });
      });
      addRow();
    });
  };

  // ---------------------------------------------------------------- house accounts, aging and the tender report
  VIEWS.houseacct = function () {
    var day = todayStr();
    main.innerHTML = '<div class="view"><div class="head"><div><h1>House accounts</h1><div class="muted">Open invoices from box office sales put on account, with aging and the tender report. Records only: nothing is charged.</div></div></div>' +
      '<section class="panel"><h2>Open invoices</h2><form id="hiForm" class="btns" role="search"><div class="field"><label for="hiQ">Find</label><input id="hiQ" placeholder="Company, email or HA number"></div>' +
      '<div class="field"><label for="hiSt">Show</label><select id="hiSt"><option value="open">Open</option><option value="paid">Paid</option><option value="void">Void</option><option value="all">All</option></select></div>' + rkBtn("ghost", 'id="hiGo"', "Search") + rkBtn("ghost", 'id="hiCsv"', "Download CSV") + '</form><div id="hiBody"><p class="muted">Loading...</p></div></section>' +
      '<section class="panel"><h2>Aging</h2><div class="btns"><div class="field"><label for="agD">As of</label><input type="date" id="agD" value="' + esc(day) + '"></div>' + rkBtn("ghost", 'id="agGo"', "Update") + rkBtn("ghost", 'id="agCsv"', "Download CSV") + '</div><div id="agBody"><p class="muted">Loading...</p></div></section>' +
      '<section class="panel"><h2>Tender report</h2>' + rangeBar("trp", day, day, rkBtn("ghost", 'id="trCsv"', "Download CSV")) + '<div id="trBody"><p class="muted">Loading...</p></div></section></div>';
    var inv = [], ag = null, tr = null;
    function loadInv() {
      return rpc32("admin_rk_invoices", { p_app: APP, p_status: $("#hiSt").value, p_q: $("#hiQ").value.trim() || null }).then(function (x) {
        inv = x.invoices;
        $s("#hiBody").innerHTML = '<div class="grid tiles">' + tile("Open balance", money(x.open_balance_cents)) + tile("Overdue", money(x.overdue_balance_cents), "Past the due date") + "</div>" +
          table([["Invoice", function (i) { return '<span class="mono">' + esc(i.number) + "</span>"; }], ["Customer", function (i) { return esc(i.customer_name) + (i.customer_email ? '<div class="muted">' + esc(i.customer_email) + "</div>" : ""); }],
            ["Issued", function (i) { return esc(i.issued_on); }], ["Due", function (i) { return esc(i.due_on) + (i.days_past_due ? " " + pill(i.days_past_due + " days late", "warn") : ""); }], ["Amount", function (i) { return money(i.amount_cents); }, 1],
            ["Paid", function (i) { return money(i.paid_cents); }, 1], ["Balance", function (i) { return money(i.balance_cents); }, 1], ["Status", function (i) { return i.status === "open" ? pill("Open", "warn") : i.status === "paid" ? pill("Paid", "ok") : pill("Void"); }],
            ["", function (i) { return i.status === "open" ? rkBtn("ghost", 'data-pay="' + esc(i.id) + '"', "Mark paid") + " " + (i.paid_cents ? "" : rkBtn("ghost", 'data-void="' + esc(i.id) + '"', "Void")) : ""; }]], inv, "No invoices.");
        $$("[data-pay]").forEach(function (b) { b.addEventListener("click", busy(b, function () { return payInv(b.dataset.pay); })); });
        $$("[data-void]").forEach(function (b) { b.addEventListener("click", busy(b, function () { return voidInv(b.dataset.void); })); });
      }).catch(function (e) { $s("#hiBody").innerHTML = errBlock(e); });
    }
    function payInv(id) {
      var i = inv.filter(function (x) { return x.id === id; })[0]; if (!i) return;
      return openDialog({ title: "Record a payment on " + i.number, body: '<p>' + esc(i.customer_name) + " - balance <b>" + money(i.balance_cents) + '</b></p><div class="form">' + fld("pi_amt", "Amount ($)", "text", dollars(i.balance_cents), { attrs: ' inputmode="decimal"' }) +
        fld("pi_m", "Method", "select", "check", { options: [["check", "Check"], ["ach_wire", "ACH or wire"], ["cash", "Cash"], ["card_external", "Card (taken elsewhere)"], ["other", "Other"]] }) +
        fld("pi_ref", "Reference (check number for a check)", "text", "") + fld("pi_note", "Note", "text", "", { wide: true }) + '</div><p class="hint">This only records that you were paid. No card is charged.</p>',
        buttons: [{ label: "Record payment", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
        collect: function (b) { return { p_invoice_id: id, p_amount_cents: toCents($("#pi_amt", b).value), p_method: $("#pi_m", b).value, p_ref: $("#pi_ref", b).value.trim() || null, p_note: $("#pi_note", b).value.trim() || null }; },
        validate: function (b) { var c = toCents($("#pi_amt", b).value); if (isNaN(c) || c < 1) return "Enter the amount."; } }).then(function (a) {
        if (!a) return; return rpc32("admin_rk_invoice_pay", a).then(function () { toast("Payment recorded."); return Promise.all([loadInv(), loadAg()]); });
      });
    }
    function voidInv(id) {
      return confirmAction({ title: "Void this invoice?", message: "Only an invoice with no payments can be voided. The order and its tickets are not changed.", danger: true, confirmLabel: "Void invoice" }).then(function (reason) {
        if (!reason) return; return rpc32("admin_rk_invoice_void", { p_invoice_id: id, p_reason: reason }).then(function () { toast("Invoice voided."); return Promise.all([loadInv(), loadAg()]); });
      });
    }
    function loadAg() {
      return rpc32("admin_rk_aging", { p_app: APP, p_as_of: $("#agD").value || null }).then(function (x) {
        ag = x; var t = x.totals || {};
        $s("#agBody").innerHTML = '<div class="grid tiles">' + tile("Not yet due", money(t.current_cents)) + tile("1-30 days", money(t.d1_30_cents)) + tile("31-60 days", money(t.d31_60_cents)) + tile("61-90 days", money(t.d61_90_cents)) + tile("Over 90 days", money(t.d90_plus_cents)) + tile("Total", money(t.total_cents), n0(t.invoices) + " invoice(s)") + "</div>" +
          table([["Customer", function (c) { return esc(c.customer); }], ["Not due", function (c) { return money(c.current_cents); }, 1], ["1-30", function (c) { return money(c.d1_30_cents); }, 1], ["31-60", function (c) { return money(c.d31_60_cents); }, 1],
            ["61-90", function (c) { return money(c.d61_90_cents); }, 1], ["90+", function (c) { return money(c.d90_plus_cents); }, 1], ["Total", function (c) { return money(c.total_cents); }, 1]], x.customers, "Nothing outstanding.") + '<p class="hint">' + esc(x.note) + "</p>";
      }).catch(function (e) { $s("#agBody").innerHTML = errBlock(e); });
    }
    function loadTr() {
      var f = $("#trpFrom").value || day, t = $("#trpTo").value || f;
      return rpc32("admin_rk_tender_report", { p_app: APP, p_from: f, p_to: t }).then(function (x) {
        tr = x; var c = x.cash || {};
        $s("#trBody").innerHTML = '<div class="grid tiles">' + tile("Cash sales", n0(c.sales), "Handed over " + money(c.tendered_cents)) + tile("Cash kept", money(c.applied_cents)) + tile("Change due", money(c.change_due_cents)) + tile("Change given", money(c.change_given_cents)) + tile("Over / short", money(c.over_short_cents), "Positive = over") + "</div>" +
          table([["Payment type", function (k) { return esc(String(k.kind).replace(/_/g, " ")); }], ["Payments", function (k) { return n0(k.payments); }, 1], ["Applied", function (k) { return money(k.amount_cents); }, 1]], x.by_kind, "No tender sales in this range.") +
          "<h3>Sales with an over or short</h3>" + table([["Time", function (s) { return fmtDT(s.at); }], ["Order", function (s) { return '<span class="mono">' + esc(rkShort(s.order_id)) + "</span>"; }], ["Due", function (s) { return money(s.change_due_cents); }, 1], ["Given", function (s) { return money(s.change_given_cents); }, 1], ["Over/short", function (s) { return money(s.over_short_cents); }, 1], ["Note", function (s) { return esc(s.note || ""); }]], x.over_short_sales, "None.") +
          "<h3>Checks received</h3>" + table([["Time", function (s) { return fmtDT(s.at); }], ["Check #", function (s) { return esc(s.check_number); }], ["Bank", function (s) { return esc(s.bank || "-"); }], ["Amount", function (s) { return money(s.amount_cents); }, 1], ["Order", function (s) { return '<span class="mono">' + esc(rkShort(s.order_id)) + "</span>"; }]], x.checks, "None.");
      }).catch(function (e) { $s("#trBody").innerHTML = errBlock(e); });
    }
    $("#hiForm").addEventListener("submit", function (e) { e.preventDefault(); loadInv(); });
    on("hiGo", "click", loadInv); $("#hiSt").addEventListener("change", loadInv); on("agGo", "click", loadAg); on("trpGo", "click", loadTr);
    on("hiCsv", "click", function () { download("house-account-invoices-" + todayStr() + ".csv", toCSV([["invoice", "number"], ["customer", "customer_name"], ["email", "customer_email"], ["issued", "issued_on"], ["due", "due_on"], ["amount", "amount_cents", "$"], ["paid", "paid_cents", "$"], ["balance", "balance_cents", "$"], ["status", "status"]], inv)); });
    on("agCsv", "click", function () { if (ag) download("house-account-aging-" + ag.as_of + ".csv", toCSV([["customer", "customer"], ["not_due", "current_cents", "$"], ["d1_30", "d1_30_cents", "$"], ["d31_60", "d31_60_cents", "$"], ["d61_90", "d61_90_cents", "$"], ["d90_plus", "d90_plus_cents", "$"], ["total", "total_cents", "$"]], ag.customers)); });
    on("trCsv", "click", function () { if (tr) download("tender-report-" + tr.from + ".csv", toCSV([["type", "kind"], ["payments", "payments"], ["applied", "amount_cents", "$"]], tr.by_kind)); });
    return Promise.all([loadInv(), loadAg(), loadTr()]);
  };

  // ---------------------------------------------------------------- approvals inbox
  VIEWS.approvals = function () {
    var st = store.get("adm.rkAppSt", "pending");
    main.innerHTML = '<div class="view"><div class="head"><div><h1>Approvals</h1><div class="muted">Sensitive actions that need a second admin. The person who asked can never be the one who approves.</div></div></div><div id="apBody"><p class="muted">Loading...</p></div></div>';
    function load() {
      return rpc32("admin_rk_inbox", { p_app: APP, p_status: st }).then(function (x) {
        var s = x.settings || {};
        $s("#apBody").innerHTML = '<section class="panel"><h2>Rules</h2><p>' + (s.approvals_enabled ? pill("On", "ok") : pill("Off")) + ' &nbsp;When on, these actions are reported as needing approval: ' +
          ["refund", "void", "exchange", "fee_change", "bulk_reset", "price_override"].filter(function (k) { return s["req_" + (k === "void" ? "void" : k)]; }).map(function (k) { return RK_ACTIONS[k] + (k === "refund" ? " above " + money(s.refund_threshold_cents) : ""); }).join(", ") + '.</p>' +
          '<p class="hint">While this is off, nothing changes in how orders are handled. The checkout and existing refund, void and exchange screens do not ask for approval yet; see docs/FRAUD-CUTOVER.md for how to switch enforcement on.</p>' + rkBtn("ghost", 'id="apSet"', "Change rules") + "</section>" +
          '<section class="panel"><h2>Inbox</h2><div class="btns"><div class="field"><label for="apSt">Show</label><select id="apSt"><option value="pending">Waiting</option><option value="decided">Decided</option><option value="all">All</option></select></div>' + rkBtn("ghost", 'id="apNew"', "New request") + rkBtn("ghost", 'id="apCsv"', "Download decided CSV") + "</div>" +
          (x.support_requests.length ? '<h3>Refund requests from support</h3>' + table([["Asked", function (r) { return fmtDT(r.created_at); }], ["By", function (r) { return esc(r.requested_by_name || "-"); }], ["Order", function (r) { return r.order ? esc(r.order.buyer_name || "-") + ' <span class="mono">' + esc(rkShort(r.order_id)) + "</span> " + money(r.order.total_cents) : "-"; }],
            ["Reason", function (r) { return esc(r.reason); }], ["", function (r) { return rkBtn("ghost", 'data-adopt="' + esc(r.id) + '" data-total="' + (r.order ? r.order.total_cents : 0) + '"', "Turn into approval request"); }]], x.support_requests, "") : "") +
          "<h3>Requests</h3>" + table([["Asked", function (r) { return fmtDT(r.requested_at); }], ["Action", function (r) { return esc(RK_ACTIONS[r.action] || r.action); }], ["By", function (r) { return esc(r.requested_by_name || "-") + (r.source === "support" ? " " + pill("support") : ""); }],
            ["Order", function (r) { return r.order ? esc(r.order.buyer_name || "-") + ' <span class="mono">' + esc(rkShort(r.order.id)) + "</span>" : "-"; }], ["Amount", function (r) { return r.amount_cents ? money(r.amount_cents) : "-"; }, 1], ["Reason", function (r) { return esc(r.reason) + (r.last_error ? '<div class="notice warn">Last attempt failed: ' + esc(r.last_error) + "</div>" : ""); }],
            ["Status", function (r) { return r.status === "pending" ? pill("Waiting", "warn") : r.status === "denied" || r.status === "cancelled" ? pill(r.status) : pill(r.status === "executed" ? "Approved and done" : "Approved", "ok") + (r.decided_by_name ? '<div class="muted">' + esc(r.decided_by_name) + "</div>" : ""); }],
            ["", function (r) { return r.status === "pending" ? (r.can_decide ? rkBtn("", 'data-ok="' + esc(r.id) + '"', "Approve") + " " + rkBtn("ghost", 'data-no="' + esc(r.id) + '"', "Deny") : '<span class="muted">Another admin must decide</span>') : rkBtn("ghost", 'data-trail="' + esc(r.id) + '"', "Trail"); }]], x.requests, "Nothing here.") + "</section>";
        $("#apSt").value = st;
        $("#apSt").addEventListener("change", function () { st = $("#apSt").value; store.set("adm.rkAppSt", st); load(); });
        on("apSet", "click", settings); on("apNew", "click", newReq);
        on("apCsv", "click", function () { return rpc32("admin_rk_inbox", { p_app: APP, p_status: "decided" }).then(function (d) { download("approvals-decided-" + todayStr() + ".csv", toCSV([["asked", "requested_at"], ["action", "action"], ["requested_by", "requested_by_name"], ["amount", "amount_cents", "$"], ["reason", "reason"], ["status", "status"], ["decided_by", "decided_by_name"], ["decided_at", "decided_at"], ["decision_reason", "decision_reason"]], d.requests)); }); });
        $$("[data-adopt]").forEach(function (b) { b.addEventListener("click", busy(b, function () { return adopt(b.dataset.adopt, Number(b.dataset.total)); })); });
        $$("[data-ok]").forEach(function (b) { b.addEventListener("click", busy(b, function () { return decide(b.dataset.ok, "approve"); })); });
        $$("[data-no]").forEach(function (b) { b.addEventListener("click", busy(b, function () { return decide(b.dataset.no, "deny"); })); });
        $$("[data-trail]").forEach(function (b) { b.addEventListener("click", busy(b, function () { return rpc32("admin_rk_request_events", { p_request_id: b.dataset.trail }).then(function (ev) {
          return openDialog({ title: "Request trail", body: table([["When", function (e) { return fmtDT(e.at); }], ["Event", function (e) { return esc(e.kind.replace(/_/g, " ")); }], ["By", function (e) { return esc(e.by || "-"); }], ["Note", function (e) { return esc(e.note || ""); }]], ev, ""), buttons: [{ label: "Close", value: "ok" }] }); }); })); });
      }).catch(function (e) { $s("#apBody").innerHTML = errBlock(e); });
    }
    function decide(id, d) {
      return confirmAction({ title: d === "approve" ? "Approve and carry out this request?" : "Deny this request?", message: d === "approve" ? "Approving runs the action now through the normal audited path. Refunds only run in test mode for orders with no real Stripe payment; otherwise they stay a request." : "The person who asked will see the reason.",
        danger: d === "deny", confirmLabel: d === "approve" ? "Approve" : "Deny", reasonLabel: d === "approve" ? "Note (required, saved in the audit log)" : "Reason for denying (required)" }).then(function (reason) {
        if (!reason) return; return rpc32("admin_rk_decide", { p_request_id: id, p_decision: d, p_reason: reason }).then(function (r) { toast(r.ok === false ? "Could not carry it out: " + r.error : d === "approve" ? "Approved." : "Denied."); return load(); });
      });
    }
    function adopt(id, total) {
      return openDialog({ title: "Turn into an approval request", body: '<div class="form">' + fld("ad_amt", "Refund amount ($)", "text", total ? dollars(total) : "", { attrs: ' inputmode="decimal"' }) + "</div><p class=\"hint\">Another admin will then approve or deny it. It records a refund request on the order (it only goes to the refund path in test mode with no real Stripe payment).</p>",
        buttons: [{ label: "Create request", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], collect: function (b) { return toCents($("#ad_amt", b).value); }, validate: function (b) { var c = toCents($("#ad_amt", b).value); if (isNaN(c) || c < 1) return "Enter the amount."; } }).then(function (c) {
        if (c == null) return; return rpc32("admin_rk_adopt_support", { p_app: APP, p_request_id: id, p_amount_cents: c, p_ticket_ids: null, p_execute: false }).then(function () { toast("Request created."); return load(); });
      });
    }
    function newReq() {
      return openDialog({ title: "New approval request", wide: true, body: '<div class="form">' + fld("nr_a", "Action", "select", "refund", { options: Object.keys(RK_ACTIONS).map(function (k) { return [k, RK_ACTIONS[k]]; }) }) +
        fld("nr_o", "Order number (first 8 characters, for refund and exchange)", "text", "") + fld("nr_amt", "Amount ($)", "text", "", { attrs: ' inputmode="decimal"', hint: "Refund amount, or the price authorised" }) +
        fld("nr_t", "Tickets (serials, comma separated)", "text", "", { hint: "For void, bulk reset and exchange" }) + fld("nr_x", "Reset action (bulk reset)", "select", "restore", { options: [["restore", "Restore void tickets"], ["reset_scan", "Reset scan"], ["undo_reset_scan", "Undo a scan reset"]] }) +
        fld("nr_tt", "Ticket type (fee change or exchange)", "select", "", { html: '<option value="">-</option>' + ((A.cat() && A.cat().types) || []).map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(typeLabel(t.id)) + "</option>"; }).join("") }) +
        fld("nr_fee", "New fee ($, fee change)", "text", "", { attrs: ' inputmode="decimal"' }) + fld("nr_r", "Reason (required)", "text", "", { wide: true }) + "</div>",
        buttons: [{ label: "Create request", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
        collect: function (b) { return { a: $("#nr_a", b).value, o: $("#nr_o", b).value.trim().toLowerCase(), amt: toCents($("#nr_amt", b).value), t: $("#nr_t", b).value.split(",").map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean), x: $("#nr_x", b).value, tt: $("#nr_tt", b).value, fee: toCents($("#nr_fee", b).value), r: $("#nr_r", b).value.trim() }; },
        validate: function (b) { if ($("#nr_r", b).value.trim().length < 3) return "Enter a reason."; } }).then(function (f) {
        if (!f) return;
        var payload = {}, orderP = Promise.resolve(null);
        if (f.a === "void" || f.a === "bulk_reset" || f.a === "exchange") payload.serials = f.t;
        if (f.a === "bulk_reset") payload.status_action = f.x;
        if (f.a === "fee_change") { payload.ticket_type_id = f.tt; payload.fee_cents = isNaN(f.fee) ? null : f.fee; }
        if (f.a === "exchange") payload.new_type_id = f.tt;
        if (f.o) orderP = rpc("tix", "admin_orders", { p_app: APP, p_q: f.o, p_limit: 5 }).then(function (rows) { var m = (rows || []).filter(function (r) { return String(r.id).toLowerCase().indexOf(f.o) === 0; }); if (m.length !== 1) throw new Error("No single order matches " + f.o + "."); return m[0].id; });
        return orderP.then(function (oid) {
          if (f.a === "exchange") { return rpc("tix", "admin_order_full", { p_order_id: oid }).then(function (o) { var ids = (o.tickets || []).filter(function (t) { return f.t.indexOf(String(t.serial).toUpperCase()) >= 0; }).map(function (t) { return t.id; }); payload.ticket_ids = ids; delete payload.serials; return oid; }); }
          return oid;
        }).then(function (oid) { return rpc32("rk_request_create", { p_app: APP, p_action: f.a, p_order_id: oid, p_amount_cents: isNaN(f.amt) ? 0 : f.amt, p_payload: payload, p_reason: f.r }); }).then(function () { toast("Request created."); return load(); });
      });
    }
    function settings() {
      return rpc32("admin_rk_settings", { p_app: APP }).then(function (s) {
        return openDialog({ title: "Approval rules", wide: true, body: '<div class="form">' + fld("sa_on", "Require approval for the actions ticked below", "check", s.approvals_enabled, { wide: true }) +
          fld("sa_th", "Refunds above ($)", "text", dollars(s.refund_threshold_cents), { attrs: ' inputmode="decimal"', hint: "0 = every refund" }) + fld("sa_rf", "Refunds", "check", s.req_refund) + fld("sa_vd", "Voids", "check", s.req_void) + fld("sa_ex", "Exchanges", "check", s.req_exchange) +
          fld("sa_fc", "Fee changes", "check", s.req_fee_change) + fld("sa_br", "Bulk status resets", "check", s.req_bulk_reset) + fld("sa_po", "Price overrides", "check", s.req_price_override) +
          fld("sa_nd", "House account net days", "number", s.house_net_days, { attrs: ' min="0" max="365"' }) + '</div><p class="hint">Default is off, which leaves current behavior unchanged.</p>',
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          collect: function (b) { return { approvals_enabled: $("#sa_on", b).checked, refund_threshold_cents: toCents($("#sa_th", b).value) || 0, req_refund: $("#sa_rf", b).checked, req_void: $("#sa_vd", b).checked, req_exchange: $("#sa_ex", b).checked, req_fee_change: $("#sa_fc", b).checked, req_bulk_reset: $("#sa_br", b).checked, req_price_override: $("#sa_po", b).checked, house_net_days: Number($("#sa_nd", b).value || 30) }; } });
      }).then(function (p) { if (!p) return; return rpc32("admin_rk_settings_set", { p_app: APP, p: p }).then(function () { toast("Rules saved."); return load(); }); });
    }
    return loadCatalog().then(load);
  };

  // ---------------------------------------------------------------- fraud and risk
  VIEWS.risk = function () {
    var days = store.get("adm.rkDays", 30);
    main.innerHTML = '<div class="view"><div class="head"><div><h1>Fraud and risk</h1><div class="muted">Blocked customers and a read-only report of patterns worth a look.</div></div></div>' +
      '<div class="notice">Blocking is <b>not enforced at checkout yet</b>: the list and the check are ready, and docs/FRAUD-CUTOVER.md says how to switch it on. Addresses are stored as one-way hashes only; the list shows a short fingerprint and your note.</div>' +
      '<section class="panel"><h2>Blocked customers</h2><div class="btns">' + rkBtn("", 'id="blAdd"', "Block an address or domain") + rkBtn("ghost", 'id="blChk"', "Check an address") + '</div><div id="blBody"><p class="muted">Loading...</p></div></section>' +
      '<section class="panel"><h2>Suspicious activity</h2><div class="btns" style="align-items:flex-end"><div class="field"><label for="spD">Look back (days)</label><input type="number" id="spD" min="1" max="365" value="' + esc(days) + '" style="width:6em"></div>' + rkBtn("ghost", 'id="spGo"', "Run report") + rkBtn("ghost", 'id="spSet"', "Thresholds") + rkBtn("ghost", 'id="spCsv"', "Download CSV") + '</div><div id="spBody"><p class="muted">Loading...</p></div></section></div>';
    var rep = null;
    function loadBl() {
      return rpc32("admin_rk_blocklist", { p_app: APP, p_status: "all" }).then(function (rows) {
        $s("#blBody").innerHTML = table([["Type", function (b) { return esc(b.kind.replace(/_/g, " ")); }], ["Fingerprint", function (b) { return '<span class="mono">' + esc(b.hash_prefix) + "</span>"; }], ["Note", function (b) { return esc(b.label || ""); }], ["Reason", function (b) { return esc(b.reason); }],
          ["Added", function (b) { return fmtDT(b.created_at) + (b.created_by_name ? '<div class="muted">' + esc(b.created_by_name) + "</div>" : ""); }], ["Expires", function (b) { return b.expires_on ? esc(b.expires_on) + (b.expired ? " (expired)" : "") : "never"; }],
          ["Status", function (b) { return b.active && !b.expired ? pill("Blocked", "warn") : pill(b.active ? "Expired" : "Lifted"); }], ["", function (b) { return b.active ? rkBtn("ghost", 'data-unb="' + b.id + '"', "Lift") : (b.unblock_reason ? '<span class="muted">' + esc(b.unblock_reason) + "</span>" : ""); }]], rows, "Nobody is blocked.");
        $$("[data-unb]").forEach(function (b) { b.addEventListener("click", busy(b, function () { return confirmAction({ title: "Lift this block?", message: "The address will be allowed again (once enforcement is on). The history stays.", confirmLabel: "Lift block" }).then(function (r) { if (!r) return; return rpc32("admin_rk_unblock", { p_id: Number(b.dataset.unb), p_reason: r }).then(function () { toast("Block lifted."); return loadBl(); }); }); })); });
      }).catch(function (e) { $s("#blBody").innerHTML = errBlock(e); });
    }
    function loadSp() {
      days = Number($("#spD").value || 30); store.set("adm.rkDays", days);
      return rpc32("admin_rk_suspicious", { p_app: APP, p_days: days }).then(function (x) {
        rep = x;
        $s("#spBody").innerHTML = '<p class="hint">' + x.notes.map(esc).join(" ") + "</p><p>" + n0(x.finding_count) + " finding(s) from " + n0(x.orders_in_window) + " order(s) in " + x.window_days + " days.</p>" +
          table([["Signal", function (f) { return esc(f.signal.replace(/_/g, " ")) + " " + pill(f.severity, f.severity === "high" ? "warn" : ""); }], ["Who", function (f) { return '<span class="mono">' + esc(f.who) + "</span> (" + esc(f.who_kind) + ")"; }], ["Orders", function (f) { return f.orders == null ? n0(f.distinct_names) + " names" : n0(f.orders); }, 1],
            ["When", function (f) { return fmtDT(f.first_at) + (f.last_at !== f.first_at ? " to " + fmtDT(f.last_at) : ""); }], ["Why it was flagged", function (f) { return esc(f.explanation); }],
            ["", function (f) { return f.who_kind === "email" && f.order_ids && f.order_ids.length ? rkBtn("ghost", 'data-blk="' + esc(f.order_ids[0]) + '"', "Block this buyer") : ""; }]], x.findings, "Nothing unusual in this window.");
        $$("[data-blk]").forEach(function (b) { b.addEventListener("click", busy(b, function () { return confirmAction({ title: "Block this buyer?", message: "Adds the buyer's email address (as a hash) to the block list. It does not cancel or refund any order, and is not enforced at checkout yet.", danger: true, confirmLabel: "Block" }).then(function (r) { if (!r) return; return rpc32("admin_rk_block_order", { p_order_id: b.dataset.blk, p_reason: r, p_expires_on: null }).then(function () { toast("Blocked."); return loadBl(); }); }); })); });
      }).catch(function (e) { $s("#spBody").innerHTML = errBlock(e); });
    }
    on("blAdd", "click", function () {
      return openDialog({ title: "Block an address or domain", body: '<div class="form">' + fld("bk_k", "Type", "select", "email", { options: [["email", "Email address"], ["email_domain", "Whole email domain"], ["card_fingerprint", "Card fingerprint (if you have one)"]] }) +
        fld("bk_v", "Value", "text", "", { attrs: ' autocomplete="off"', hint: "Only a hash is stored. The +tag part of a mailbox is ignored." }) + fld("bk_l", "Note (do not paste the address)", "text", "") + fld("bk_e", "Expires on (optional)", "date", "") + fld("bk_r", "Reason (required)", "text", "", { wide: true }) + "</div>",
        buttons: [{ label: "Block", value: "ok", cls: "danger" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
        collect: function (b) { return { p_app: APP, p_kind: $("#bk_k", b).value, p_value: $("#bk_v", b).value.trim(), p_reason: $("#bk_r", b).value.trim(), p_expires_on: $("#bk_e", b).value || null, p_label: $("#bk_l", b).value.trim() || null }; },
        validate: function (b) { if (!$("#bk_v", b).value.trim()) return "Enter the value."; if ($("#bk_r", b).value.trim().length < 3) return "Enter a reason."; } }).then(function (a) { if (!a) return; return rpc32("admin_rk_block", a).then(function () { toast("Blocked."); return loadBl(); }); });
    });
    on("blChk", "click", function () {
      return openDialog({ title: "Check an address", body: '<div class="form">' + fld("ck_v", "Email address", "email", "") + "</div>", buttons: [{ label: "Check", value: "ok" }, { label: "Close", value: "cancel", cls: "ghost" }], collect: function (b) { return $("#ck_v", b).value.trim(); } }).then(function (e) {
        if (!e) return; return rpc32("admin_rk_check", { p_app: APP, p_email: e }).then(function (r) { toast(r.blocked ? "Blocked: " + r.matches.map(function (m) { return m.kind.replace(/_/g, " ") + " (" + m.reason + ")"; }).join("; ") : "Not on the block list."); });
      });
    });
    on("spGo", "click", loadSp);
    on("spSet", "click", function () {
      return rpc32("admin_rk_settings", { p_app: APP }).then(function (s) {
        var d = s.susp_defaults, e = s.susp_effective, names = { many_orders_email: "Orders from one email", many_orders_ip: "Orders from one IP (2+ emails)", failed_attempts: "Failed attempts (one email or IP)", rapid_orders: "Rapid repeat orders", rapid_minutes: "Rapid window (minutes)", name_mismatch: "Different names on one email" };
        return openDialog({ title: "Report thresholds", body: '<div class="form">' + Object.keys(d).map(function (k) { return fld("th_" + k, names[k] + " (default " + d[k] + ")", "number", e[k], { attrs: ' min="1" max="1000"' }); }).join("") + "</div>",
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], collect: function (b) { var o = {}; Object.keys(d).forEach(function (k) { o[k] = Number($("#th_" + k, b).value); }); return o; } }).then(function (o) {
          if (!o) return; return rpc32("admin_rk_settings_set", { p_app: APP, p: { susp: o } }).then(function () { toast("Thresholds saved."); return loadSp(); }); });
      });
    });
    on("spCsv", "click", function () { if (rep) download("suspicious-activity-" + todayStr() + ".csv", toCSV([["signal", "signal"], ["severity", "severity"], ["who_kind", "who_kind"], ["who", "who"], ["orders", "orders"], ["first", "first_at"], ["last", "last_at"], ["why", "explanation"]], rep.findings)); });
    return Promise.all([loadBl(), loadSp()]);
  };

  // ---------------------------------------------------------------- chargeback and dispute playbook
  VIEWS.disputes = function () {
    var st = store.get("adm.rkDispSt", "open");
    main.innerHTML = '<div class="view"><div class="head"><div><h1>Disputes and chargebacks</h1><div class="muted">Status board, due dates and an evidence checklist for each dispute.</div></div></div>' +
      '<div class="notice">Dispute records arrive from Stripe. This page only tracks the work: <b>evidence is submitted in the Stripe Dashboard by a person</b>, before the due date. Have the written summary and the policy wording reviewed (counsel for the policy).</div><div id="dpBody"><p class="muted">Loading...</p></div></div>';
    var rows = [];
    function load() {
      return rpc32("admin_rk_disputes", { p_app: APP, p_status: st }).then(function (x) {
        rows = x.disputes;
        $s("#dpBody").innerHTML = '<section class="panel"><div class="grid tiles">' + tile("Overdue", n0(x.overdue)) + tile("Due within 3 days", n0(x.due_soon)) + tile("Open amount", money(x.open_amount_cents)) + '</div><div class="btns"><div class="field"><label for="dpSt">Show</label><select id="dpSt"><option value="open">Open</option><option value="closed">Closed</option><option value="all">All</option></select></div>' +
          rkBtn("ghost", 'id="dpItems"', "Edit checklist items") + rkBtn("ghost", 'id="dpCsv"', "Download CSV") + "</div>" +
          table([["Dispute", function (d) { return '<span class="mono">' + esc(d.id) + "</span>"; }], ["Amount", function (d) { return money(d.amount_cents); }, 1], ["Reason", function (d) { return esc(String(d.reason || "-").replace(/_/g, " ")); }], ["Buyer", function (d) { return esc(d.buyer_name || "-") + (d.order_id ? ' <span class="mono">' + esc(rkShort(d.order_id)) + "</span>" : ""); }],
            ["Evidence due", function (d) { return d.evidence_due_by ? fmtDT(d.evidence_due_by) + '<div class="muted">' + esc(rkDays(d.days_left)) + "</div>" : "-"; }], ["Urgency", function (d) { return d.urgency === "overdue" ? pill("Overdue", "warn") : d.urgency === "due_soon" ? pill("Due soon", "warn") : d.urgency === "closed" ? pill("Closed") : pill(d.urgency === "this_week" ? "This week" : d.urgency === "later" ? "Later" : "No date"); }],
            ["Case", function (d) { return esc(d.case_status) + (d.owner ? '<div class="muted">' + esc(d.owner) + "</div>" : ""); }], ["Checklist", function (d) { return n0(d.checklist_done) + " / " + n0(d.checklist_total); }, 1],
            ["", function (d) { return rkBtn("ghost", 'data-dp="' + esc(d.id) + '"', "Open"); }]], rows, "No disputes.") + "</section>";
        $("#dpSt").value = st; $("#dpSt").addEventListener("change", function () { st = $("#dpSt").value; store.set("adm.rkDispSt", st); load(); });
        $$("[data-dp]").forEach(function (b) { b.addEventListener("click", busy(b, function () { return openCase(b.dataset.dp); })); });
        on("dpCsv", "click", function () { download("disputes-" + todayStr() + ".csv", toCSV([["dispute", "id"], ["amount", "amount_cents", "$"], ["reason", "reason"], ["stripe_status", "stripe_status"], ["evidence_due", "evidence_due_by"], ["urgency", "urgency"], ["case_status", "case_status"], ["owner", "owner"], ["checklist_done", "checklist_done"], ["checklist_total", "checklist_total"]], rows)); });
        on("dpItems", "click", editItems);
      }).catch(function (e) { $s("#dpBody").innerHTML = errBlock(e); });
    }
    function openCase(id) {
      return rpc32("admin_rk_dispute_detail", { p_dispute_id: id }).then(function (d) {
        var o = d.order, c = d["case"], dp = d.dispute;
        return openDialog({ title: "Dispute " + id, wide: true, body: '<p>' + money(dp.amount_cents) + " - " + esc(String(dp.reason || "").replace(/_/g, " ")) + " - Stripe status " + esc(dp.stripe_status || "-") + " - due <b>" + (dp.evidence_due_by ? fmtDT(dp.evidence_due_by) : "no date") + "</b></p>" +
          (o ? '<div class="notice"><b>Order facts for the evidence</b><br>' + esc(o.buyer_name || "-") + " - " + esc(o.buyer_email || "-") + " - " + money(o.total_cents) + " (" + esc(o.status) + ", " + esc(o.channel) + ") placed " + fmtDT(o.created_at) + "<br>Tickets " + n0(o.tickets) + "; valid scans " + n0(o.valid_scans) + (o.first_valid_scan ? " (first " + fmtDT(o.first_valid_scan) + ")" : "") + "; refunded so far " + money(o.refunded_cents) + (o.client_ip ? "<br>Checkout IP " + esc(o.client_ip) : "<br>No checkout IP stored") + "</div>" : '<div class="notice warn">No order is linked to this dispute.</div>') +
          '<h3>Evidence checklist</h3>' + d.checklist.map(function (i) { return '<div class="field"><label class="check"><input type="checkbox" class="dp-ck" data-key="' + esc(i.key) + '"' + (i.done ? " checked" : "") + "> " + esc(i.label) + '</label><span class="hint">' + esc(i.help || "") + '</span><input class="dp-note" data-key="' + esc(i.key) + '" placeholder="Note" value="' + esc(i.note || "") + '"></div>'; }).join("") +
          '<h3>Case</h3><div class="form">' + fld("dc_st", "Case status", "select", c.status, { options: [["new", "New"], ["gathering", "Gathering evidence"], ["ready", "Ready to submit"], ["submitted", "Submitted in Stripe"], ["won", "Won"], ["lost", "Lost"], ["accepted", "Accepted (not contested)"]] }) + fld("dc_ow", "Owner", "text", c.owner || "") +
          fld("dc_sub", "Submitted on", "date", c.submitted_on || "") + fld("dc_no", "Notes", "textarea", c.notes || "", { wide: true }) + fld("dc_out", "Outcome note", "text", c.outcome_note || "", { wide: true }) + "</div>",
          buttons: [{ label: "Save", value: "ok" }, { label: "Close", value: "cancel", cls: "ghost" }],
          onOpen: function (b) { $$(".dp-ck", b).forEach(function (cb) { cb.addEventListener("change", function () { rpc32("admin_rk_dispute_check", { p_dispute_id: id, p_key: cb.dataset.key, p_done: cb.checked, p_note: $(".dp-note[data-key='" + cb.dataset.key + "']", b).value.trim() || null }).catch(function (e) { cb.checked = !cb.checked; toast(e.message); }); }); });
            $$(".dp-note", b).forEach(function (n) { n.addEventListener("change", function () { var cb = $(".dp-ck[data-key='" + n.dataset.key + "']", b); rpc32("admin_rk_dispute_check", { p_dispute_id: id, p_key: n.dataset.key, p_done: cb.checked, p_note: n.value.trim() || null }).catch(function (e) { toast(e.message); }); }); }); },
          collect: function (b) { return { status: $("#dc_st", b).value, owner: $("#dc_ow", b).value.trim(), submitted_on: $("#dc_sub", b).value, notes: $("#dc_no", b).value.trim(), outcome_note: $("#dc_out", b).value.trim() }; } });
      }).then(function (p) { if (!p) return load(); return rpc32("admin_rk_dispute_update", { p_dispute_id: id, p: p }).then(function () { toast("Saved."); return load(); }); });
    }
    function editItems() {
      return rpc32("admin_rk_dispute_items", { p_app: APP }).then(function (items) {
        return openDialog({ title: "Checklist items", wide: true, body: table([["Key", function (i) { return '<span class="mono">' + esc(i.key) + "</span>"; }], ["Label", function (i) { return esc(i.label) + (i.active ? "" : " " + pill("off")); }], ["Order", function (i) { return n0(i.sort); }, 1], ["", function (i) { return rkBtn("ghost", 'data-it="' + esc(i.key) + '"', i.active ? "Turn off" : "Turn on"); }]], items, "") +
          '<h3>Add an item</h3><div class="form">' + fld("it_k", "Key (letters, numbers, underscore)", "text", "") + fld("it_l", "Label", "text", "") + fld("it_h", "Help text", "text", "", { wide: true }) + "</div>",
          buttons: [{ label: "Add item", value: "ok" }, { label: "Close", value: "cancel", cls: "ghost" }],
          onOpen: function (b) { $$("[data-it]", b).forEach(function (btn) { btn.addEventListener("click", function () { var i = items.filter(function (x) { return x.key === btn.dataset.it; })[0]; rpc32("admin_rk_dispute_item_save", { p_app: APP, p_key: i.key, p_label: i.label, p_help: i.help, p_sort: i.sort, p_active: !i.active }).then(function () { toast("Updated."); closeDialog(null); return load(); }).catch(function (e) { toast(e.message); }); }); }); },
          collect: function (b) { return { p_app: APP, p_key: $("#it_k", b).value.trim(), p_label: $("#it_l", b).value.trim(), p_help: $("#it_h", b).value.trim() || null, p_sort: 50, p_active: true }; },
          validate: function (b) { if (!$("#it_k", b).value.trim() || !$("#it_l", b).value.trim()) return "Enter a key and a label."; } });
      }).then(function (a) { if (!a) return; return rpc32("admin_rk_dispute_item_save", a).then(function () { toast("Item added."); return load(); }); });
    }
    return load();
  };


})();
