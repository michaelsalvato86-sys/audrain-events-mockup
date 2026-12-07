/* Concours hub: Payments and fees (2026-11-27). First draft for finance review. Back end: backend/110-payments-fees-funnel.sql and 111-payment-plan-charging.sql.
   One page for: (1) the fee check (there is NO service fee or markup: the only cost is Stripe's processing fee), (2) what Stripe has reported (fee, net, card brand are written when a payment succeeds),
   (3) the fee pass-through MODEL (percent and fixed amount; checkout does not read it), (4) payment plan settings (when tickets are released, reminders, retry spacing).
   The reports themselves are in Reports: "Payments: order total, Stripe fee and net", "Card brand and credit or debit", "Sales funnel", "Payment plans".
   Loaded after admin.js, which hands over its helpers as window.ADM. Read roles see everything; every change is admin only, enforced in the database. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, esc = A.esc, fmtDT = A.fmtDT, toast = A.toast, on = A.on, pill = A.pill, errBlock = A.errBlock, main = function () { return A.main(); };
  var NOT_ON = "Not switched on yet - needs backend/110-payments-fees-funnel.sql and 111-payment-plan-charging.sql applied.";
  function r110(fn, args) {
    return A.rpc("tix", fn, args).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }
  VIEWS.payments = function () {
    var ro = A.isRO();
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Payments and fees</h1><div class="muted">Stripe is the only fee. Everything here is a draft for finance to review. Reports are in Reports.</div></div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="pyRefresh">Refresh</button></div></div>' +
      '<section class="panel" aria-labelledby="pyH1"><h2 id="pyH1">Fee check</h2><div id="pyCheck"><p class="muted" role="status">Loading...</p></div></section>' +
      '<section class="panel" aria-labelledby="pyH2"><h2 id="pyH2">Fee pass-through model</h2><div id="pyModel"><p class="muted">Loading...</p></div></section>' +
      '<section class="panel" aria-labelledby="pyH3"><h2 id="pyH3">Payment plan settings</h2><div id="pyPlans"><p class="muted">Loading...</p></div></section></div>';

    function paint(d, pl) {
      var c = d.fee_check || {}, s = d.settings || {}, rec = d.stripe_records || {}, ex = d.example || {};
      $("#pyCheck").innerHTML = '<p>' + (c.no_markup ? pill("No markup", "ok") : pill("Fee configured", "warn")) + " " + esc(c.text || "") + "</p>" +
        '<ul class="muted"><li>Active fee rules: <b>' + esc(c.active_fee_rules) + "</b></li><li>Fee split rows with a percentage: <b>" + esc(c.fee_split_rows) + "</b></li><li>Ticket types with a fee: <b>" + esc(c.ticket_types_with_a_fee) +
        "</b></li><li>Fees charged on paid orders: <b>" + esc(A.money(c.fees_charged_on_paid_orders_cents || 0)) + "</b></li></ul>" +
        '<p class="muted">Stripe has reported the fee for <b>' + esc(rec.orders_with_stripe_fee || 0) + "</b> payment(s): " + esc(rec.test_records || 0) + " test, " + esc(rec.live_records || 0) + " live" +
        (rec.last_recorded ? ". Last recorded " + esc(fmtDT(rec.last_recorded)) : "") + ". Fee, net and card brand are written when a payment succeeds and filled in nightly if Stripe was late.</p>";
      $("#pyModel").innerHTML = '<p class="muted">MODEL ONLY. Checkout does not add any fee to the buyer today. This shows what a buyer-pays-the-fee price would be, worked backwards so that after Stripe takes its cut the organization still receives the base price. The rate below is Stripe\'s published US card rate as a placeholder; replace it with the Museum\'s actual rate.</p>' +
        '<div class="grid2"><label>Percent <input id="pyPct" type="number" step="0.01" min="0" max="15" value="' + esc((s.pass_fee_pct_bp || 0) / 100) + '"' + (ro ? " disabled" : "") + '></label>' +
        '<label>Fixed amount (dollars) <input id="pyFixed" type="number" step="0.01" min="0" max="5" value="' + esc(((s.pass_fee_fixed_cents || 0) / 100).toFixed(2)) + '"' + (ro ? " disabled" : "") + '></label></div>' +
        '<p>Example: a <b>$100.00</b> ticket would be <b>' + esc(A.money(ex.total_cents || 0)) + "</b> with the fee passed to the buyer (fee " + esc(A.money(ex.fee_cents || 0)) + ").</p>" +
        '<p class="muted">Passing the fee to buyers is switched ' + (s.pass_fee_to_buyer ? pill("on in settings (model only)", "warn") : pill("off", "ok")) + ". Turning it into a real checkout change is a separate decision that edits live checkout.</p>" +
        (ro ? "" : '<div class="btns"><button type="button" class="btn" id="pySaveModel">Save rate</button></div>');
      var p = (pl && pl.settings) || {};
      $("#pyPlans").innerHTML = '<p class="muted">Plans themselves, templates and schedules are in Demand and plans. These settings control the charging step (Stripe test mode today; a card on file is a Stripe reference only).</p>' +
        '<div class="grid2"><label>Release tickets <select id="ppRule"' + (ro ? " disabled" : "") + '><option value="completion"' + (p.issue_tickets_on === "completion" ? " selected" : "") + '>when the plan is paid in full</option><option value="deposit"' + (p.issue_tickets_on === "deposit" ? " selected" : "") + '>when the deposit is paid</option></select></label>' +
        '<label>Reminder days before due <input id="ppRem" type="number" min="0" max="30" value="' + esc(p.reminder_days_before) + '"' + (ro ? " disabled" : "") + '></label>' +
        '<label>Retry a failed card after (hours) <input id="ppRetry" type="number" min="1" max="240" value="' + esc(p.retry_after_hours) + '"' + (ro ? " disabled" : "") + "></label></div>" +
        '<p class="muted">Charging runs from the plan runner on the office computer, in Stripe test mode only, and queues reminders to the email outbox (nothing is sent while email is off). Checkout does not read the release rule yet.</p>' +
        (ro ? "" : '<div class="btns"><button type="button" class="btn" id="ppSave">Save plan settings</button></div>');
      if (!ro) {
        on($("#pySaveModel"), "click", function () {
          return r110("admin_pay_settings_save", { p_app: APP, p: { pass_fee_pct_bp: Math.round(parseFloat($("#pyPct").value) * 100), pass_fee_fixed_cents: Math.round(parseFloat($("#pyFixed").value) * 100) } })
            .then(function () { toast("Saved."); return load(); }).catch(function (e) { toast(e.message || "Could not save."); });
        });
        on($("#ppSave"), "click", function () {
          return r110("admin_pp_charge_settings_save", { p_app: APP, p: { issue_tickets_on: $("#ppRule").value, reminder_days_before: parseInt($("#ppRem").value, 10), retry_after_hours: parseInt($("#ppRetry").value, 10) } })
            .then(function () { toast("Saved."); return load(); }).catch(function (e) { toast(e.message || "Could not save."); });
        });
      }
      A.roSweep && A.roSweep();
    }
    function load() {
      return Promise.all([r110("admin_pay_settings", { p_app: APP }), r110("admin_pp_charge_settings", { p_app: APP }).catch(function () { return null; })]).then(function (r) { paint(r[0], r[1]); })
        .catch(function (e) { $("#pyCheck").innerHTML = errBlock(e); $("#pyModel").innerHTML = ""; $("#pyPlans").innerHTML = ""; });
    }
    on($("#pyRefresh"), "click", load);
    return load();
  };
})();
