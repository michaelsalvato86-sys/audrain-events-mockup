/* Concours hub: Settlements (2026-11-27). First draft for finance review. Back end: backend/180-stripe-settlements.sql; the data comes from deploy/stripe_settlements_import.py, which
   reads Stripe's payouts and balance transactions (GET only) on the office computer and writes them into the hub. This page only READS: it never talks to Stripe and nothing on it changes anything.
   Shows: the checks against Stripe's own numbers, every payout with what is inside it and whether it ties to the cent, what has not been paid out yet, and a line-by-line view with an order
   reference (never a name, email or Stripe's free-text description). The older Finance reports "Payout reconciliation" and "Order reconciliation against Stripe" in Reports read the same data.
   Loaded after admin.js, which hands over its helpers as window.ADM. Read roles (admin, support, viewer) see everything; nobody can change anything here. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, esc = A.esc, fmtDT = A.fmtDT, on = A.on, pill = A.pill, errBlock = A.errBlock, emptyRow = A.emptyRow, money = A.money, n0 = A.n0, main = function () { return A.main(); };
  var NOT_ON = "Not switched on yet - needs backend/180-stripe-settlements.sql applied.";
  function r180(fn, args) {
    return A.rpc("tix", fn, args).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }
  function modePill(m) { return m === "test" ? pill("Stripe test mode", "warn") : m === "live" ? pill("Live", "ok") : pill(m === "file" ? "File import" : "-", ""); }
  function tiePill(t) { return t === "ties" ? pill("Ties", "ok") : t === "differs" ? pill("Does not tie", "bad") : pill("No transactions linked", "warn"); }
  function checkPill(s) { return s === "ok" ? pill("OK", "ok") : s === "warn" ? pill("Check", "warn") : s === "info" ? pill("Note", "") : pill("Unverified", ""); }
  function short(id) { id = String(id || ""); return id.length > 18 ? id.slice(0, 7) + "..." + id.slice(-6) : id; }

  VIEWS.settlements = function () {
    var cur = null;
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Settlements</h1><div class="muted">Stripe payouts, what is inside each one, and whether it ties to the cent. Read only; a draft for finance to review.</div></div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="stRefresh">Refresh</button><button type="button" class="btn ghost" id="stCsv">Download payouts (CSV)</button></div></div>' +
      '<div id="stMode"></div>' +
      '<div class="tiles" id="stTiles"></div>' +
      '<section class="panel" aria-labelledby="stH1"><h2 id="stH1">Checks against Stripe</h2><div id="stChecks"><p class="muted" role="status">Loading...</p></div></section>' +
      '<section class="panel" aria-labelledby="stH2"><h2 id="stH2">Payouts</h2><div id="stList"><p class="muted" role="status">Loading...</p></div></section>' +
      '<section class="panel" id="stDetailPanel" aria-labelledby="stH3" hidden><h2 id="stH3">Inside this payout</h2><div id="stDetail"></div></section></div>';

    function tiles(d) {
      var ps = d.payouts || [], tie = ps.filter(function (p) { return p.tie_status === "ties"; }).length, paid = ps.reduce(function (a, p) { return a + Number(p.payout_cents || 0); }, 0);
      var np = d.not_yet_paid_out || {}, sy = (d.sync || [])[0];
      $("#stTiles").innerHTML = A.tile("Payouts", n0(ps.length), tie + " of " + ps.length + " tie to the cent") + A.tile("Paid out", money(paid), "Sum of the payouts below") +
        A.tile("Not paid out yet", money(np.net_cents || 0), n0(np.txns || 0) + " transaction(s) waiting") + A.tile("Last Stripe import", sy ? fmtDT(sy.last_run_at) : "never", sy ? "Stripe " + sy.mode + " mode" : "Everything here is unverified");
      var anyTest = ps.some(function (p) { return p.mode === "test"; }) || (d.sync || []).some(function (s) { return s.mode === "test"; });
      $("#stMode").innerHTML = anyTest ? '<div class="notice warn" role="status">These are Stripe <b>test mode</b> payments: practice money, not real. The page works the same way for live money once live keys are in.</div>' : "";
    }

    function checks(v) {
      var cs = (v && v.checks) || [];
      $("#stChecks").innerHTML = (cs.length ? '<ul class="plain" style="list-style:none;padding:0;margin:0">' + cs.map(function (c) {
        return '<li style="padding:8px 0;border-top:1px solid var(--line, #ddd)">' + checkPill(c.status) + " " + (c.mode ? modePill(c.mode) + " " : "") + "<b>" + esc(c.label) + '</b><div class="muted">' + esc(c.detail) + "</div></li>";
      }).join("") + "</ul>" : '<p class="muted">No checks yet.</p>') +
        '<p class="muted" style="margin-top:10px">Each check uses Stripe\'s own numbers, read by deploy/stripe_settlements_import.py. "Unverified" means there is nothing to check against yet, not that something is wrong. Finance should still compare to the Stripe dashboard.</p>';
    }

    function list(d) {
      var rows = d.payouts || [], np = d.not_yet_paid_out || {};
      $("#stList").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Payout</th><th scope="col">Arrives</th><th scope="col">Mode</th><th scope="col">Status</th><th scope="col" class="num">Payout</th><th scope="col" class="num">Charges</th>' +
        '<th scope="col" class="num">Refunds</th><th scope="col" class="num">Stripe fees</th><th scope="col" class="num">Other</th><th scope="col" class="num">Net inside</th><th scope="col" class="num">Difference</th>' +
        '<th scope="col" class="num">Charges with an order</th><th scope="col" class="num">Charges with no order</th><th scope="col">Ties?</th><th scope="col"><span style="position:absolute;left:-9999px">Open</span></th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (p) {
          return "<tr><td title=\"" + esc(p.payout_id) + "\">" + esc(short(p.payout_id)) + "</td><td>" + esc(p.arrival_date || "-") + "</td><td>" + modePill(p.mode) + "</td><td>" + esc(p.status) + '</td><td class="num">' + esc(money(p.payout_cents)) +
            '</td><td class="num">' + esc(money(p.charges_cents)) + '</td><td class="num">' + esc(money(p.refunds_cents)) + '</td><td class="num">' + esc(money(-Math.abs(p.fees_cents || 0))) + '</td><td class="num">' + esc(money(p.other_cents)) +
            '</td><td class="num">' + esc(money(p.txn_net_cents)) + '</td><td class="num">' + esc(money(p.diff_cents)) + '</td><td class="num">' + esc(n0(p.charges_with_order)) + '</td><td class="num">' + esc(n0(p.charges_no_order)) +
            "</td><td>" + tiePill(p.tie_status) + '</td><td><button type="button" class="btn ghost sm" data-open="' + esc(p.payout_id) + '">Open</button></td></tr>';
        }).join("") : emptyRow(15, "No payouts imported yet. Run deploy/stripe_settlements_import.py on the office computer.")) +
        '<tr><td><b>Not paid out yet</b></td><td>-</td><td></td><td>pending</td><td class="num">-</td><td class="num">' + esc(money(np.charges_cents || 0)) + '</td><td class="num">' + esc(money(np.refunds_cents || 0)) +
        '</td><td class="num">' + esc(money(-Math.abs(np.fees_cents || 0))) + '</td><td class="num">' + esc(money(np.other_cents || 0)) + '</td><td class="num">' + esc(money(np.net_cents || 0)) + '</td><td class="num">-</td><td class="num">-</td><td class="num">-</td><td>' +
        pill("Awaiting payout", "warn") + '</td><td><button type="button" class="btn ghost sm" data-open="_pending">Open</button></td></tr></tbody></table></div>' +
        '<p class="muted" style="margin-top:10px">Net inside = charges + refunds + other - Stripe fees. A payout ties when its amount equals that net. Charges with no order are payment-plan installments and anything else on the same Stripe account (for example the Museum\'s other sites), not errors.</p>';
      A.$$("[data-open]").forEach(function (b) { on(b, "click", function () { openDetail(b.dataset.open); }); });
    }

    function openDetail(id) {
      $("#stDetailPanel").hidden = false; $("#stDetail").innerHTML = '<p class="muted" role="status">Loading...</p>';
      return r180("admin_settle_detail", { p_app: APP, p_payout_id: id }).then(function (d) {
        cur = d; var p = d.payout, ls = d.lines || [];
        var head = d.pending ? "<p>Transactions Stripe has not put into a payout yet.</p>" : "<p><b>" + esc(p.payout_id) + "</b> " + modePill(p.mode) + " " + esc(p.status) + ", arrives " + esc(p.arrival_date || "-") + ", payout " + esc(money(p.amount_cents)) + ".</p>";
        var net = ls.reduce(function (a, l) { return a + Number(l.net_cents || 0); }, 0);
        $("#stDetail").innerHTML = head + '<div class="btns" style="margin-bottom:8px"><button type="button" class="btn ghost" id="stCsv2">Download these lines (CSV)</button></div><div class="tablewrap"><table><thead><tr><th scope="col">When (ET)</th><th scope="col">Type</th><th scope="col">Order</th><th scope="col">Order status</th>' +
          '<th scope="col">Stripe id</th><th scope="col" class="num">Amount</th><th scope="col" class="num">Stripe fee</th><th scope="col" class="num">Net</th></tr></thead><tbody>' +
          (ls.length ? ls.map(function (l) {
            return "<tr><td>" + esc(l.created_at || "") + "</td><td>" + esc(l.txn_type) + "</td><td>" + (l.order_ref ? esc(l.order_ref) : '<span class="muted">no Concours order</span>') + "</td><td>" + esc(l.order_status || "") + '</td><td title="' + esc(l.txn_id) + '">' + esc(short(l.source_id || l.txn_id)) +
              '</td><td class="num">' + esc(money(l.gross_cents)) + '</td><td class="num">' + esc(money(-Math.abs(l.fee_cents || 0))) + '</td><td class="num">' + esc(money(l.net_cents)) + "</td></tr>";
          }).join("") : emptyRow(8, "No transactions.")) +
          '<tr><td colspan="7"><b>Net of the lines shown</b></td><td class="num"><b>' + esc(money(net)) + "</b></td></tr></tbody></table></div>" +
          (d.pending ? "" : '<p class="muted" style="margin-top:8px">' + (net === Number(p.amount_cents) ? "These lines add up to the payout amount to the cent." : "These lines do NOT add up to the payout amount: tell finance.") + "</p>");
        on($("#stCsv2"), "click", function () {
          A.download("concours-settlement-" + (d.pending ? "not-paid-out" : p.payout_id) + "-" + A.todayStr() + ".csv", A.toCSV([["when_et", "created_at"], ["type", "txn_type"], ["order", "order_ref"], ["order_status", "order_status"], ["stripe_id", "source_id"],
            ["amount", "gross_cents", "$"], ["stripe_fee", "fee_cents", "$"], ["net", "net_cents", "$"]], ls));
        });
        $("#stDetailPanel").scrollIntoView && $("#stDetailPanel").scrollIntoView({ block: "nearest" });
      }).catch(function (e) { $("#stDetail").innerHTML = errBlock(e); });
    }

    var lastList = null;
    function load() {
      return Promise.all([r180("admin_settle_list", { p_app: APP }), r180("admin_settle_verify", { p_app: APP })]).then(function (r) {
        lastList = r[0]; tiles(r[0]); checks(r[1]); list(r[0]);
      }).catch(function (e) { $("#stChecks").innerHTML = errBlock(e); $("#stList").innerHTML = ""; $("#stTiles").innerHTML = ""; });
    }
    on($("#stRefresh"), "click", load);
    on($("#stCsv"), "click", function () {
      var rows = (lastList && lastList.payouts) || [];
      A.download("concours-settlements-" + A.todayStr() + ".csv", A.toCSV([["payout", "payout_id"], ["arrival", "arrival_date"], ["mode", "mode"], ["status", "status"], ["payout", "payout_cents", "$"], ["charges", "charges_cents", "$"],
        ["refunds", "refunds_cents", "$"], ["stripe_fees", "fees_cents", "$"], ["other", "other_cents", "$"], ["net_inside", "txn_net_cents", "$"], ["difference", "diff_cents", "$"],
        ["charges_with_order", "charges_with_order"], ["charges_no_order", "charges_no_order"], ["ties", "tie_status"]], rows));
    });
    A.roSweep && A.roSweep();
    return load();
  };
})();
