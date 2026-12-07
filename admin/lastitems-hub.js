/* Concours hub: last Etix items (2026-11-27). First draft for finance review. Back end: backend/190-price-code-categories.sql, 191-phone-gate.sql, 192-plan-default-refund.sql.
   Three small pages:
   1. Price code categories  - set the category of each price code (Member, Student, Military ...). The four price-code-category reports are in Reports.
   2. Phone block check      - choose which events ask for an OPTIONAL mobile number at checkout. The number is only checked against our block list and is NOT kept.
   3. Defaulted plans        - what happens to the money when an installment plan defaults (rule, and every default listed for finance to review).
   Loaded after admin.js, which hands over its helpers as window.ADM. Read roles see everything; every change is admin only, enforced in the database. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, esc = A.esc, toast = A.toast, on = A.on, pill = A.pill, errBlock = A.errBlock, fmtDT = A.fmtDT, money = A.money, main = function () { return A.main(); };
  var NOT_ON = "Not switched on yet - needs backend/190, 191 and 192 applied.";
  function call(fn, args) {
    return A.rpc("tix", fn, args).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }

  /* ---------------------------------------------------------------- 1. price code categories */
  VIEWS.pricecat = function () {
    var ro = A.isRO();
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Price code categories</h1><div class="muted">Group price codes the way Etix does (Member, Student, Military ...). If you leave a category blank the code\'s audience is used. The reports are in Reports: Price code categories.</div></div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="pcRefresh">Refresh</button></div></div>' +
      '<section class="panel" aria-labelledby="pcH"><h2 id="pcH">Price codes</h2><div id="pcBody"><p class="muted" role="status">Loading...</p></div></section></div>';
    function paint(d) {
      var rows = d.codes || [];
      var dl = '<datalist id="pcSug">' + (d.suggestions || []).map(function (s) { return '<option value="' + esc(s) + '">'; }).join("") + "</datalist>";
      if (!rows.length) { $("#pcBody").innerHTML = '<p class="muted">No price codes yet. Create them in Pricing, Price codes by audience.</p>'; return; }
      $("#pcBody").innerHTML = dl + '<div class="tablewrap"><table><thead><tr><th scope="col">Event and ticket</th><th scope="col">Code</th><th scope="col">Audience</th><th scope="col">Category</th>' + (ro ? "" : '<th scope="col"></th>') + "</tr></thead><tbody>" +
        rows.map(function (r) {
          return "<tr><td>" + esc(r.event) + '<br><span class="hint">' + esc(r.ticket_type) + "</span></td><td><b>" + esc(r.label) + '</b><br><span class="mono">' + esc(r.code) + "</span>" + (r.hidden ? " " + pill("hidden") : "") + (r.active ? "" : " " + pill("off")) + "</td><td>" + esc(r.audience) + "</td><td>" +
            (ro ? esc(r.effective_category) + (r.category ? "" : ' <span class="hint">(from audience)</span>') :
              '<input type="text" maxlength="40" list="pcSug" class="pc-cat" data-id="' + esc(r.id) + '" value="' + esc(r.category || "") + '" placeholder="' + esc(r.effective_category) + '" aria-label="Category for ' + esc(r.label) + '" style="width:14em">') + "</td>" +
            (ro ? "" : '<td><button type="button" class="btn sm" data-pcsave="' + esc(r.id) + '">Save</button></td>') + "</tr>";
        }).join("") + "</tbody></table></div>";
      if (!ro) {
        A.$$("[data-pcsave]").forEach(function (b) {
          on(b, "click", function () {
            var inp = $('.pc-cat[data-id="' + b.dataset.pcsave + '"]');
            return call("admin_pc_set_category", { p_app: APP, p_id: b.dataset.pcsave, p_category: inp ? inp.value : "" }).then(function () { toast("Saved."); return load(); })
              .catch(function (e) { toast(e.message || "Could not save."); });
          });
        });
      }
    }
    function load() { return call("admin_pc_categories", { p_app: APP }).then(paint).catch(function (e) { $("#pcBody").innerHTML = errBlock(e); }); }
    on($("#pcRefresh"), "click", load);
    return load();
  };

  /* ---------------------------------------------------------------- 2. phone block check */
  VIEWS.phonegate = function () {
    var ro = A.isRO();
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Phone block check</h1><div class="muted">An optional mobile number box at checkout, used ONLY to check our block list before payment. DRAFT: wording is pending counsel review.</div></div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="pgRefresh">Refresh</button></div></div>' +
      '<div class="notice" role="note">The number is checked and then forgotten: only the result (blocked or not) is logged, never the number. A blocked buyer sees a neutral message and the order is cancelled. The box office check works the same way when a number is typed on the Box office page. Add numbers to the list in Fraud and risk.</div>' +
      '<section class="panel" aria-labelledby="pgH"><h2 id="pgH">Events that ask for a number</h2><div id="pgBody"><p class="muted" role="status">Loading...</p></div></section></div>';
    function paint(d) {
      var ev = d.events || [];
      $("#pgBody").innerHTML = '<p>Switch ' + (d.switch_on ? pill("on", "ok") : pill("off", "warn")) + ' &middot; phone numbers on the block list: <b>' + esc(d.phone_blocks) + '</b> &middot; checks in 30 days: <b>' + esc(d.checks_30d) + '</b> &middot; blocked: <b>' + esc(d.blocked_30d) + "</b></p>" +
        (ev.length ? '<div class="tablewrap"><table><thead><tr><th scope="col">Event</th><th scope="col">Starts</th><th scope="col">Ask for a number</th></tr></thead><tbody>' +
          ev.map(function (e) { return "<tr><td>" + esc(e.title) + "</td><td>" + (e.starts_at ? esc(fmtDT(e.starts_at)) : "-") + '</td><td><label><input type="checkbox" class="pg-ask" data-id="' + esc(e.id) + '"' + (e.ask_phone ? " checked" : "") + (ro ? " disabled" : "") + "> Ask</label></td></tr>"; }).join("") + "</tbody></table></div>" : '<p class="muted">No events.</p>');
      if (!ro) {
        A.$$(".pg-ask").forEach(function (c) {
          on(c, "change", function () {
            return call("admin_phone_gate_set", { p_app: APP, p_event: c.dataset.id, p_ask: c.checked }).then(function () { toast("Saved."); })
              .catch(function (e) { c.checked = !c.checked; toast(e.message || "Could not save."); });
          });
        });
      }
    }
    function load() { return call("admin_phone_gate", { p_app: APP }).then(paint).catch(function (e) { $("#pgBody").innerHTML = errBlock(e); }); }
    on($("#pgRefresh"), "click", load);
    return load();
  };

  /* ---------------------------------------------------------------- 3. defaulted plans */
  var RULE = { refund_all: "Refund everything the buyer paid (default)", keep_deposit: "Keep what was paid", review_only: "Do nothing automatically; list for a person" };
  VIEWS.plandefaults = function () {
    var ro = A.isRO();
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Defaulted plans</h1><div class="muted">When an installment card fails three times the plan is marked defaulted. This page shows what was done with the money. Every default is listed here for finance to review. Stripe test mode only; draft rules.</div></div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="pdRefresh">Refresh</button></div></div>' +
      '<section class="panel" aria-labelledby="pdH1"><h2 id="pdH1">Rule</h2><div id="pdRule"><p class="muted">Loading...</p></div></section>' +
      '<section class="panel" aria-labelledby="pdH2"><h2 id="pdH2">Defaults</h2><div id="pdList"><p class="muted">Loading...</p></div></section></div>';
    function paint(d) {
      $("#pdRule").innerHTML = '<div class="form"><label>When a plan defaults <select id="pdSel"' + (ro ? " disabled" : "") + ">" +
        Object.keys(RULE).map(function (k) { return '<option value="' + k + '"' + (d.rule === k ? " selected" : "") + ">" + esc(RULE[k]) + "</option>"; }).join("") + "</select></label></div>" +
        '<p class="muted">The plan runner (office computer) applies this rule when it next runs. "Keep what was paid" is off by default and needs finance to choose it on purpose. Tickets already issued are never refunded automatically.</p>' +
        (ro ? "" : '<div class="btns"><button type="button" class="btn" id="pdSave">Save rule</button></div>');
      if (!ro) on($("#pdSave"), "click", function () {
        return call("admin_pp_default_rule_save", { p_app: APP, p_rule: $("#pdSel").value }).then(function () { toast("Saved."); return load(); }).catch(function (e) { toast(e.message || "Could not save."); });
      });
      var rows = d.actions || [];
      $("#pdList").innerHTML = rows.length ? '<div class="tablewrap"><table><thead><tr><th scope="col">When</th><th scope="col">Order</th><th scope="col">What was done</th><th scope="col" class="num">Paid</th><th scope="col" class="num">Refunded</th><th scope="col" class="num">Kept</th><th scope="col">State</th><th scope="col">Finance review</th></tr></thead><tbody>' +
        rows.map(function (r) {
          return "<tr><td>" + esc(fmtDT(r.created_at)) + '</td><td class="mono">' + esc(r.order) + "</td><td>" + esc(r.action === "refund" ? "Refund" : r.action === "keep_deposit" ? "Kept" : "Listed only") + (r.note ? '<br><span class="hint">' + esc(r.note) + "</span>" : "") + '</td><td class="num">' + money(r.paid_cents) + '</td><td class="num">' + money(r.refunded_cents) +
            '</td><td class="num">' + money(r.kept_cents) + "</td><td>" + pill(r.status === "done" ? "done" : r.status === "pending" ? "refund pending" : "needs review", r.status === "done" ? "ok" : "warn") + (r.refund_status ? '<br><span class="hint">' + esc(r.refund_status) + "</span>" : "") + "</td><td>" +
            (r.reviewed ? pill("reviewed", "ok") + (r.review_note ? '<br><span class="hint">' + esc(r.review_note) + "</span>" : "") : (ro ? pill("to review", "warn") : '<button type="button" class="btn sm" data-pdrev="' + esc(r.id) + '">Mark reviewed</button>')) + "</td></tr>";
        }).join("") + "</tbody></table></div>" : '<p class="muted">No plan has defaulted yet.</p>';
      if (!ro) A.$$("[data-pdrev]").forEach(function (b) {
        on(b, "click", function () {
          var note = window.prompt("Finance review note (optional)", "") || "";
          return call("admin_pp_default_review", { p_app: APP, p_id: Number(b.dataset.pdrev), p_note: note }).then(function () { toast("Marked reviewed."); return load(); }).catch(function (e) { toast(e.message || "Could not save."); });
        });
      });
    }
    function load() { return call("admin_pp_default_actions", { p_app: APP }).then(paint).catch(function (e) { $("#pdRule").innerHTML = errBlock(e); $("#pdList").innerHTML = ""; }); }
    on($("#pdRefresh"), "click", load);
    return load();
  };
})();
