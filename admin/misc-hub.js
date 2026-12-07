/* Concours hub: Price rules and limits, Box office discounts, Campaigns, Recommendations, Invoice data, Misc information, plus saved report filters and
   favorites in the Reports library (2026-11-24). First draft for human review. Back end: backend/40-misc-parity.sql.
   Loaded after admin.js, which hands over its helpers as window.ADM. Nothing here changes checkout: rules, limits and recommendations are data and read-only checks until the
   cutover in docs/MISC-PARITY-CUTOVER.md. Box office discounts are recorded as a separate record and never edit the order. Reads work for admin, support and viewer
   (personal data masked for viewers); every change is admin only, enforced in the database. Nothing here sends email or charges a card. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, n0 = A.n0, money = A.money, fmtDT = A.fmtDT, toast = A.toast, openDialog = A.openDialog, confirmAction = A.confirmAction,
    fld = A.fld, v = A.v, on = A.on, pill = A.pill, tile = A.tile, emptyRow = A.emptyRow, errBlock = A.errBlock, main = function () { return A.main(); };
  var NOT_ON = "Not switched on yet - needs backend/40-misc-parity.sql applied.";
  function r40(fn, args) {
    return A.rpc("tix", fn, args).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }
  function ro() { return A.isRO(); }
  function th(t, cls) { return '<th scope="col"' + (cls ? ' class="' + cls + '"' : "") + ">" + esc(t) + "</th>"; }
  function srTh() { return '<th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th>'; }
  function head(title, sub, btns) { return '<div class="head"><div><h1>' + esc(title) + '</h1><div class="muted">' + esc(sub) + '</div></div><div class="btns">' + (btns || "") + "</div></div>"; }
  function section(cb) { return A.loadCatalog().then(cb); }
  function btn(cls, attr, label) { return '<button type="button" class="btn ' + cls + '" ' + attr + ">" + esc(label) + "</button>"; }
  function tbl(cols, rows, empty) {
    return '<div class="tablewrap"><table><thead><tr>' + cols.map(function (c) { return th(c[0], c[2] ? "num" : ""); }).join("") + "</tr></thead><tbody>" +
      (rows.length ? rows.map(function (r) { return "<tr>" + cols.map(function (c) { return "<td" + (c[2] ? ' class="num"' : "") + ">" + c[1](r) + "</td>"; }).join("") + "</tr>"; }).join("") : emptyRow(cols.length, empty)) + "</tbody></table></div>";
  }
  function typeOpts(sel0, blank) {
    var c = A.cat() || { events: [], types: [] }, out = blank ? '<option value="">' + esc(blank) + "</option>" : "";
    c.events.forEach(function (e) {
      var ts = c.types.filter(function (t) { return t.event_id === e.id; });
      if (!ts.length) return;
      out += '<optgroup label="' + esc(e.title) + '">' + ts.map(function (t) { return '<option value="' + esc(t.id) + '"' + (t.id === sel0 ? " selected" : "") + ">" + esc(t.name) + (t.price_cents != null ? " (" + money(t.price_cents) + ")" : "") + "</option>"; }).join("") + "</optgroup>";
    });
    return out;
  }
  function evOpts(sel0, blank) { return '<option value="">' + esc(blank) + "</option>" + ((A.cat() || {}).events || []).map(function (e) { return '<option value="' + esc(e.id) + '"' + (e.id === sel0 ? " selected" : "") + ">" + esc(e.title) + "</option>"; }).join(""); }
  function sel(id, label, html, o) { return fld(id, label, "select", "", Object.assign({ html: html }, o || {})); }
  function numOrNull(s) { return s === "" || s == null ? null : Number(s); }
  function codeOpts(codes, sel0, blank) { return '<option value="">' + esc(blank) + "</option>" + codes.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === sel0 ? " selected" : "") + ">" + esc(c.code + " - " + (c.label || "")) + "</option>"; }).join(""); }
  function listOr(fn, args, dflt) { return A.rpc("tix", fn, args).catch(function () { return dflt; }); }
  function flagBar(flags, names, labels, reload) {
    return '<div class="btns" role="group" aria-label="Feature switches">' + names.map(function (f) {
      var on1 = !!(flags || {})[f];
      return '<span class="pill ' + (on1 ? "ok" : "") + '">' + esc(labels[f]) + ": " + (on1 ? "ON" : "OFF") + "</span>" +
        (ro() ? "" : '<button type="button" class="btn ghost sm" data-flag="' + f + '" data-to="' + (on1 ? "0" : "1") + '">' + (on1 ? "Switch off" : "Switch on") + "</button>");
    }).join(" ") + "</div>";
  }
  function bindFlags(root, reload) {
    $$("[data-flag]", root).forEach(function (b) {
      on(b, "click", function () {
        var f = b.dataset.flag, to = b.dataset.to === "1";
        return confirmAction({ title: (to ? "Switch on " : "Switch off ") + f + "?", message: "Checkout does not read this switch until the cutover in docs/MISC-PARITY-CUTOVER.md is done. It only changes what these pages and the check functions report.", confirmLabel: to ? "Switch on" : "Switch off", reason: false })
          .then(function (ok) { if (!ok) return; return r40("admin_misc_set_flag", { p_app: APP, p_flag: f, p_enabled: to }).then(function () { toast(f + (to ? " is ON" : " is OFF")); return reload(); }); });
      });
    });
  }
  var STAY = " ";   // validate() returns this to keep a dialog open while an async check fills its own result box
  function reasonDlg(title, msg, label) { return confirmAction({ title: title, message: msg, confirmLabel: label || "Confirm", danger: true }); }
  function lineRows(prefix, n) {
    var h = "";
    for (var i = 0; i < n; i++) h += '<div class="grid">' + sel(prefix + "T" + i, "Ticket " + (i + 1), typeOpts("", "(none)")) + fld(prefix + "Q" + i, "Quantity", "number", i === 0 ? 1 : "", { attrs: ' min="1" max="50"' }) + "</div>";
    return h;
  }
  function readLines(b, prefix, n) {
    var out = [];
    for (var i = 0; i < n; i++) { var t = v(b, prefix + "T" + i), q = Number(v(b, prefix + "Q" + i)); if (t && q >= 1) out.push({ ticket_type_id: t, qty: q }); }
    return out;
  }

  // ===================================================================================== Price rules and limits
  VIEWS.mscrules = function () {
    return section(function () {
      main().innerHTML = '<div class="view">' + head("Price rules and limits", "Price code dependency (a lap ticket needs an adult) and membership ticket limits. Data and checks only.", btn("ghost", 'id="mrRefresh"', "Refresh")) +
        '<div class="notice" role="note">Dormant. Checkout does not call these checks yet. The switches below only tell a caller whether to enforce; see docs/MISC-PARITY-CUTOVER.md.</div>' +
        '<section class="panel"><h2>Switches</h2><div id="mrFlags"></div></section>' +
        '<section class="panel"><div class="head"><h2>Dependency rules</h2><div class="btns">' + btn("ghost", 'id="mrTryDep"', "Try a cart") + (ro() ? "" : btn("", 'id="mrNewDep"', "New rule")) + '</div></div><div id="mrDep"><p class="muted" role="status">Loading...</p></div></section>' +
        '<section class="panel"><div class="head"><h2>Membership ticket limits</h2><div class="btns">' + btn("ghost", 'id="mrTryLim"', "Try a cart") + (ro() ? "" : btn("", 'id="mrNewLim"', "New limit")) + '</div></div><div id="mrLim"><p class="muted" role="status">Loading...</p></div></section></div>';
      var deps = [], lims = [], codes = [], mtypes = [];
      function load() {
        return Promise.all([r40("admin_misc_flags", { p_app: APP }), r40("admin_misc_dep_rules", { p_app: APP }), r40("admin_misc_limits", { p_app: APP }),
          listOr("admin_pp_list", { p_app: APP, p_kind: "price_codes", p_arg: {} }, []), listOr("admin_pp_list", { p_app: APP, p_kind: "member_types", p_arg: {} }, [])]).then(function (r) {
          deps = r[1]; lims = r[2]; codes = r[3] || []; mtypes = r[4] || [];
          $("#mrFlags").innerHTML = flagBar(r[0], ["misc_dependency", "misc_member_limits"], { misc_dependency: "Enforce dependency", misc_member_limits: "Enforce member limits" }); bindFlags($("#mrFlags"), load);
          $("#mrDep").innerHTML = tbl([["Rule", function (x) { return "<b>" + esc(x.name) + "</b>" + (x.message ? '<div class="hint">' + esc(x.message) + "</div>" : ""); }],
            ["Ticket that needs another", function (x) { return esc(x.dependent_event + " - " + x.dependent_name); }], ["Needs one of", function (x) { return esc(x.required_names); }],
            ["Allowed per required ticket", function (x) { return n0(x.per_required); }, 1], ["State", function (x) { return x.active ? pill("on", "ok") : pill("off"); }],
            ["", function (x) { return ro() ? "" : btn("ghost sm", 'data-edep="' + esc(x.id) + '"', "Edit") + " " + btn("ghost sm", 'data-ddep="' + esc(x.id) + '"', "Delete"); }]], deps, "No dependency rules yet.");
          $("#mrLim").innerHTML = tbl([["Limit", function (x) { return "<b>" + esc(x.name) + "</b>"; }],
            ["Who", function (x) { return esc({ everyone: "Everyone", any_member: "Any active member", non_member: "Non-members", member_type: "Members: " + (x.membership_name || "") }[x.applies_to]); }],
            ["Applies to", function (x) { return esc([x.ticket_name, x.price_code, x.event_title].filter(Boolean).join(" / ") || "All tickets"); }], ["Most", function (x) { return n0(x.max_tickets); }, 1],
            ["Per", function (x) { return esc({ order: "order", day: "day", event: "event", year: "year", lifetime: "person (lifetime)" }[x.period]); }], ["State", function (x) { return x.active ? pill("on", "ok") : pill("off"); }],
            ["", function (x) { return ro() ? "" : btn("ghost sm", 'data-elim="' + esc(x.id) + '"', "Edit") + " " + btn("ghost sm", 'data-dlim="' + esc(x.id) + '"', "Delete"); }]], lims, "No membership limits yet.");
          $$("[data-edep]").forEach(function (b) { on(b, "click", function () { return depDlg(deps.find(function (x) { return x.id === b.dataset.edep; })); }); });
          $$("[data-ddep]").forEach(function (b) { on(b, "click", function () { return confirmAction({ title: "Delete this rule?", message: "The rule stops applying at once.", danger: true, reason: false, confirmLabel: "Delete" }).then(function (ok) { if (ok) return r40("admin_misc_dep_rule_delete", { p_app: APP, p_id: b.dataset.ddep }).then(function () { toast("Deleted"); return load(); }); }); }); });
          $$("[data-elim]").forEach(function (b) { on(b, "click", function () { return limDlg(lims.find(function (x) { return x.id === b.dataset.elim; })); }); });
          $$("[data-dlim]").forEach(function (b) { on(b, "click", function () { return confirmAction({ title: "Delete this limit?", message: "The limit stops applying at once.", danger: true, reason: false, confirmLabel: "Delete" }).then(function (ok) { if (ok) return r40("admin_misc_limit_delete", { p_app: APP, p_id: b.dataset.dlim }).then(function () { toast("Deleted"); return load(); }); }); }); });
          A.roSweep && A.roSweep();
        }).catch(function (e) { $("#mrDep").innerHTML = errBlock(e); $("#mrLim").innerHTML = ""; });
      }
      function depDlg(x) {
        x = x || { per_required: 1, active: true, required_type_ids: [] };
        var reqOpts = typeOpts("", "").replace(/<option value="([^"]+)"/g, function (m, id) { return '<option value="' + id + '"' + ((x.required_type_ids || []).indexOf(id) >= 0 ? " selected" : ""); });
        return openDialog({ title: x.id ? "Edit dependency rule" : "New dependency rule", wide: true,
          body: '<div class="grid">' + fld("drN", "Rule name", "text", x.name || "", { required: true, wide: true, attrs: ' maxlength="80"' }) + sel("drD", "Ticket that needs another ticket (for example lap or infant)", typeOpts(x.dependent_type_id, "(pick)"), { required: true }) +
            sel("drDC", "Only at this price code (optional)", codeOpts(codes, x.dependent_price_code_id, "Any price")) +
            '<div class="field wide"><label for="drR">Needs at least one of (hold Ctrl or Cmd to pick several)</label><select id="drR" multiple size="6">' + reqOpts + "</select></div>" +
            sel("drRC", "Required ticket must be at this price code (optional)", codeOpts(codes, x.required_price_code_id, "Any price")) +
            fld("drP", "Dependent tickets allowed per required ticket", "number", x.per_required, { required: true, attrs: ' min="1" max="50"', hint: "1 = one lap ticket per adult; 4 = four children per adult" }) +
            fld("drM", "Message shown when the cart fails (optional)", "text", x.message || "", { wide: true, attrs: ' maxlength="200"' }) + fld("drA", "Rule is on", "check", x.active) + "</div>",
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          validate: function (b) { if (!v(b, "drN") || !v(b, "drD") || !$("#drR", b).selectedOptions.length) return "Give the rule a name, the ticket that needs another, and at least one ticket it needs."; },
          collect: function (b) { return { id: x.id || null, name: v(b, "drN"), dependent_type_id: v(b, "drD"), dependent_price_code_id: v(b, "drDC") || null, required_type_ids: Array.prototype.map.call($("#drR", b).selectedOptions, function (o) { return o.value; }),
            required_price_code_id: v(b, "drRC") || null, per_required: Number(v(b, "drP")), message: v(b, "drM"), active: v(b, "drA") }; } })
          .then(function (p) { if (!p) return; return r40("admin_misc_dep_rule_save", { p_app: APP, p: p }).then(function () { toast("Saved"); return load(); }).catch(function (e) { toast(e.message); }); });
      }
      function limDlg(x) {
        x = x || { applies_to: "any_member", period: "order", active: true };
        return openDialog({ title: x.id ? "Edit membership limit" : "New membership limit", wide: true,
          body: '<div class="grid">' + fld("mlN", "Limit name", "text", x.name || "", { required: true, wide: true, attrs: ' maxlength="80"' }) +
            sel("mlW", "Who it applies to", [["any_member", "Any active member"], ["member_type", "One membership level"], ["non_member", "Non-members"], ["everyone", "Everyone"]].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === x.applies_to ? " selected" : "") + ">" + o[1] + "</option>"; }).join("")) +
            sel("mlMT", "Membership level (when one level)", '<option value="">(none)</option>' + mtypes.map(function (m) { return '<option value="' + esc(m.id) + '"' + (m.id === x.membership_type_id ? " selected" : "") + ">" + esc(m.name) + "</option>"; }).join("")) +
            sel("mlT", "Ticket type (optional)", typeOpts(x.ticket_type_id, "All tickets")) + sel("mlPC", "Price code (optional)", codeOpts(codes, x.price_code_id, "Any price")) + sel("mlE", "Event (optional)", evOpts(x.event_id, "Any event")) +
            fld("mlX", "Most tickets", "number", x.max_tickets == null ? "" : x.max_tickets, { required: true, attrs: ' min="0" max="1000"', hint: "0 blocks them entirely" }) +
            sel("mlP", "Counted per", [["order", "order"], ["day", "day (Eastern)"], ["event", "event"], ["year", "calendar year"], ["lifetime", "person, ever"]].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === x.period ? " selected" : "") + ">" + o[1] + "</option>"; }).join("")) +
            fld("mlA", "Limit is on", "check", x.active) + "</div>",
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          validate: function (b) { if (!v(b, "mlN") || v(b, "mlX") === "") return "Give the limit a name and the most tickets allowed."; },
          collect: function (b) { return { id: x.id || null, name: v(b, "mlN"), applies_to: v(b, "mlW"), membership_type_id: v(b, "mlMT") || null, ticket_type_id: v(b, "mlT") || null, price_code_id: v(b, "mlPC") || null, event_id: v(b, "mlE") || null, max_tickets: String(v(b, "mlX")), period: v(b, "mlP"), active: v(b, "mlA") }; } })
          .then(function (p) { if (!p) return; return r40("admin_misc_limit_save", { p_app: APP, p: p }).then(function () { toast("Saved"); return load(); }).catch(function (e) { toast(e.message); }); });
      }
      on("mrNewDep", "click", function () { return depDlg(null); });
      on("mrNewLim", "click", function () { return limDlg(null); });
      on("mrRefresh", "click", load);
      on("mrTryDep", "click", function () {
        return openDialog({ title: "Try a cart against the dependency rules", wide: true, body: '<p class="hint">Nothing is saved. Pick the tickets a buyer might put in a cart.</p>' + lineRows("td", 3) + '<div id="tdOut" class="notice" role="status" hidden></div>',
          buttons: [{ label: "Check", value: "ok" }, { label: "Close", value: "cancel", cls: "ghost" }],
          validate: function (b) { var cart = readLines(b, "td", 3); if (!cart.length) return "Pick at least one ticket."; r40("pp_dependency_check", { p_app: APP, p_cart: cart }).then(function (o) { $("#dlgErr").textContent = ""; var out = $("#tdOut"); out.hidden = false; out.innerHTML = o.ok ? "<b>Passes.</b> Every dependent ticket has the tickets it needs." : "<b>Fails.</b><ul>" + o.violations.map(function (x) { return "<li>" + esc(x.name + ": " + x.message) + "</li>"; }).join("") + "</ul>"; }).catch(function (e) { $("#dlgErr").textContent = e.message; }); return STAY; } });
      });
      on("mrTryLim", "click", function () {
        return openDialog({ title: "Try a cart against the membership limits", wide: true, body: '<p class="hint">Nothing is saved. Counts what the person already holds, then adds this cart.</p>' + fld("tlE", "Buyer email", "email", "", { required: true }) + lineRows("tl", 3) + '<div id="tlOut" class="notice" role="status" hidden></div>',
          buttons: [{ label: "Check", value: "ok" }, { label: "Close", value: "cancel", cls: "ghost" }],
          validate: function (b) { var cart = readLines(b, "tl", 3); if (!cart.length || !v(b, "tlE")) return "Give an email and pick at least one ticket."; r40("misc_limit_check", { p_app: APP, p_email: v(b, "tlE"), p_cart: cart }).then(function (o) { $("#dlgErr").textContent = ""; var out = $("#tlOut"); out.hidden = false; out.innerHTML = (o.member ? "An active member. " : "Not an active member. ") + (o.ok ? "<b>Within the limits.</b>" : "<b>Over a limit.</b><ul>" + o.violations.map(function (x) { return "<li>" + esc(x.name + ": " + x.message + " (holds " + x.already + ", cart " + x.in_cart + ")") + "</li>"; }).join("") + "</ul>"); }).catch(function (e) { $("#dlgErr").textContent = e.message; }); return STAY; } });
      });
      return load();
    });
  };

  // ===================================================================================== Box office discounts
  VIEWS.mscbo = function () {
    return section(function () {
      main().innerHTML = '<div class="view">' + head("Box office discounts", "Ad hoc and custom discounts at the box office, recorded as a separate adjustment record.", btn("ghost", 'id="bdRefresh"', "Refresh")) +
        '<div class="notice" role="note">The box office order keeps its list-price total. The discount is a separate record: net collected is what the counter should have taken (list total less the discount and the matching tax). Switched off by default; a second admin approves it when approvals are on.</div>' +
        '<section class="panel"><h2>Switch and limits</h2><div id="bdFlags"></div><div id="bdCfg"></div></section>' +
        '<section class="panel"><div class="head"><h2>Discount records</h2><div class="btns">' + (ro() ? "" : btn("", 'id="bdSell"', "Sell with a discount") + btn("ghost", 'id="bdAttach"', "Attach to a box office order")) + '</div></div><div id="bdList"><p class="muted" role="status">Loading...</p></div></section></div>';
      var cfg = null, reasons = [];
      function load() {
        return Promise.all([r40("admin_misc_flags", { p_app: APP }), r40("admin_misc_bo_config", { p_app: APP }), r40("admin_misc_bo_discounts", { p_app: APP })]).then(function (r) {
          cfg = r[1]; reasons = cfg.reasons.filter(function (x) { return x.active; });
          $("#bdFlags").innerHTML = flagBar(r[0], ["misc_bo_discounts"], { misc_bo_discounts: "Box office discounts" }); bindFlags($("#bdFlags"), load);
          $("#bdCfg").innerHTML = '<p>Most a percent discount can be: <b>' + n0(cfg.settings.max_percent) + '%</b>. Most an amount discount can be: <b>' + money(cfg.settings.max_amount_cents) + "</b>. Note " + (cfg.settings.note_required ? "required" : "optional") + ". Approvals are " + (cfg.approvals_on ? "<b>on</b>: a discount needs an approved price override request" : "off") + ".</p>" +
            (ro() ? "" : '<div class="btns">' + btn("ghost sm", 'id="bdEditCfg"', "Change limits") + btn("ghost sm", 'id="bdReasons"', "Reason codes") + "</div>") +
            '<p class="hint">Reasons: ' + cfg.reasons.map(function (x) { return esc(x.label) + (x.active ? "" : " (off)"); }).join(", ") + "</p>";
          $("#bdList").innerHTML = tbl([["When", function (x) { return esc(fmtDT(x.created_at)); }], ["Order", function (x) { return '<span class="mono">' + esc(String(x.order_id).slice(0, 8)) + "</span>" + (x.buyer_email ? '<div class="hint">' + esc(x.buyer_email) + "</div>" : ""); }],
            ["Reason", function (x) { return esc(x.reason || x.reason_code) + (x.note ? '<div class="hint">' + esc(x.note) + "</div>" : ""); }], ["Discount", function (x) { return x.kind === "percent" ? n0(x.value) + "%" : money(x.value); }, 1],
            ["List total", function (x) { return money(x.list_total_cents); }, 1], ["Discount $", function (x) { return money(x.discount_cents); }, 1], ["Net collected", function (x) { return money(x.net_due_cents); }, 1],
            ["Status", function (x) { return x.status === "active" ? pill("active", "ok") : pill("void", "bad"); }], ["", function (x) { return ro() || x.status !== "active" ? "" : btn("ghost sm", 'data-vdisc="' + esc(x.id) + '"', "Void"); }]], r[2], "No discount records yet.");
          on("bdEditCfg", "click", editCfg); on("bdReasons", "click", reasonsDlg);
          $$("[data-vdisc]").forEach(function (b) { on(b, "click", function () { return reasonDlg("Void this discount record?", "The order is not changed; only the record is voided, and a new one can be attached.", "Void").then(function (reason) { if (reason) return r40("admin_misc_bo_discount_void", { p_app: APP, p_id: b.dataset.vdisc, p_reason: reason }).then(function () { toast("Voided"); return load(); }); }); }); });
          A.roSweep && A.roSweep();
        }).catch(function (e) { $("#bdList").innerHTML = errBlock(e); });
      }
      function editCfg() {
        var s = cfg.settings;
        return openDialog({ title: "Discount limits", body: '<div class="grid">' + fld("bcP", "Most percent discount", "number", s.max_percent, { required: true, attrs: ' min="1" max="100"' }) + fld("bcA", "Most amount discount (dollars)", "number", (s.max_amount_cents / 100).toFixed(2), { required: true, attrs: ' min="0.01" step="0.01"' }) + fld("bcN", "A note is required with every discount", "check", s.note_required) + "</div>",
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          collect: function (b) { return { max_percent: Number(v(b, "bcP")), max_amount_cents: Math.round(Number(v(b, "bcA")) * 100), note_required: v(b, "bcN") }; } })
          .then(function (p) { if (!p) return; return r40("admin_misc_bo_config_save", { p_app: APP, p: p }).then(function () { toast("Saved"); return load(); }).catch(function (e) { toast(e.message); }); });
      }
      function reasonsDlg() {
        return openDialog({ title: "Reason codes", wide: true, body: tbl([["Code", function (x) { return '<span class="mono">' + esc(x.code) + "</span>"; }], ["Label", function (x) { return esc(x.label); }], ["State", function (x) { return x.active ? pill("on", "ok") : pill("off"); }],
            ["", function (x) { return btn("ghost sm", 'data-rtog="' + esc(x.code) + '"', x.active ? "Turn off" : "Turn on"); }]], cfg.reasons, "None") + '<div class="grid" style="margin-top:12px">' + fld("rcC", "New code (lower-case, digits, underscore)", "text", "", { attrs: ' maxlength="40"' }) + fld("rcL", "Label", "text", "", { attrs: ' maxlength="80"' }) + "</div>",
          buttons: [{ label: "Add code", value: "ok" }, { label: "Close", value: "cancel", cls: "ghost" }],
          onOpen: function (bd) { $$("[data-rtog]", bd).forEach(function (b) { on(b, "click", function () { var x = cfg.reasons.find(function (y) { return y.code === b.dataset.rtog; }); return r40("admin_misc_bo_reason_save", { p_app: APP, p_code: x.code, p_label: x.label, p_active: !x.active, p_sort: x.sort }).then(function () { A.openDialog && document.getElementById("dlg").close(); return load(); }); }); }); },
          validate: function (b) { if (!v(b, "rcC") || !v(b, "rcL")) return "Give the new code and its label."; }, collect: function (b) { return { code: v(b, "rcC"), label: v(b, "rcL") }; } })
          .then(function (p) { if (!p) return; return r40("admin_misc_bo_reason_save", { p_app: APP, p_code: p.code, p_label: p.label, p_active: true, p_sort: 50 }).then(function () { toast("Added"); return load(); }).catch(function (e) { toast(e.message); }); });
      }
      function discFields(prefix) {
        return '<div class="grid">' + sel(prefix + "K", "Type", '<option value="percent">Percent off</option><option value="amount">Amount off (dollars)</option>') + fld(prefix + "V", "Value (percent, or dollars)", "number", "", { required: true, attrs: ' min="0.01" step="0.01"' }) +
          sel(prefix + "R", "Reason", reasons.map(function (x) { return '<option value="' + esc(x.code) + '">' + esc(x.label) + "</option>"; }).join("")) + fld(prefix + "N", "Note", "text", "", { attrs: ' maxlength="300"' }) +
          fld(prefix + "A", "Approval request id (when approvals are on)", "text", "", { wide: true, hint: "Request a price override in Approvals; a different admin approves it; paste its id here." }) + "</div>";
      }
      function readDisc(b, prefix) {
        var k = v(b, prefix + "K"), val = Number(v(b, prefix + "V"));
        return { kind: k, value: k === "amount" ? Math.round(val * 100) : Math.round(val), reason_code: v(b, prefix + "R"), note: v(b, prefix + "N"), approval_request_id: v(b, prefix + "A") || null };
      }
      on("bdAttach", "click", function () {
        return openDialog({ title: "Attach a discount to a box office order", wide: true, body: fld("daO", "Order id (the full id from the order page)", "text", "", { required: true, wide: true }) + discFields("da"),
          buttons: [{ label: "Attach", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], validate: function (b) { if (!/^[0-9a-f-]{36}$/i.test(v(b, "daO"))) return "Paste the full order id."; if (!v(b, "daV")) return "Enter the discount."; },
          collect: function (b) { return { o: v(b, "daO"), d: readDisc(b, "da") }; } })
          .then(function (x) { if (!x) return; return r40("admin_misc_bo_discount_attach", { p_app: APP, p_order_id: x.o, p: x.d }).then(function (o) { toast("Recorded. Net collected " + money(o.net_due_cents)); return load(); }).catch(function (e) { toast(e.message); }); });
      });
      on("bdSell", "click", function () {
        var last = null;
        return openDialog({ title: "Box office sale with a discount", wide: true, body: '<p class="hint">Uses the existing box office sale, then records the discount. Practice first: it writes nothing.</p>' + lineRows("sl", 3) +
            '<div class="grid">' + sel("slM", "Payment", '<option value="cash">Cash</option><option value="card_in_person">Card in person</option>') + fld("slB", "Buyer name (optional)", "text", "") + fld("slE", "Buyer email (optional)", "email", "") + "</div>" + discFields("sl") + '<div id="slOut" class="notice" role="status" hidden></div>',
          buttons: [{ label: "Practice", value: "practice" }, { label: "Make the sale", value: "sell" }, { label: "Close", value: "cancel", cls: "ghost" }],
          validate: function (b, which) {
            var cart = readLines(b, "sl", 3); if (!cart.length || !v(b, "slV")) return "Pick the tickets and enter the discount.";
            var args = { p_app: APP, p_items: cart, p_method: v(b, "slM"), p_buyer: { name: v(b, "slB") || null, email: v(b, "slE") || null }, p_test: which !== "sell", p_discount: readDisc(b, "sl") };
            r40("admin_misc_bo_sale", args).then(function (o) { $("#dlgErr").textContent = ""; var out = $("#slOut"); out.hidden = false; out.innerHTML = (o.test ? "<b>Practice only, nothing saved.</b> " : "<b>Sale made.</b> ") + "List total " + money(o.total_cents) + ", discount " + money((o.discount && o.discount.discount_cents) || o.discount_cents) + ", net collected <b>" + money(o.net_due_cents) + "</b>."; if (!o.test) { toast("Sale made"); load(); } }).catch(function (e) { $("#dlgErr").textContent = e.message; });
            return STAY;
          } });
      });
      on("bdRefresh", "click", load);
      return load();
    });
  };

  // ===================================================================================== Campaigns
  VIEWS.msccamp = function () {
    return section(function () {
      var f = A.store.get("adm.cpF", { from: "", to: "" });
      main().innerHTML = '<div class="view">' + head("Campaigns", "Marketing campaigns with linked tracking links and promo codes, and what each one sold.", btn("ghost", 'id="cpRefresh"', "Refresh") + (ro() ? "" : btn("", 'id="cpNew"', "New campaign"))) +
        '<section class="panel"><form class="btns" id="cpForm">' + fld("cpFrom", "From (order date)", "date", f.from) + fld("cpTo", "To", "date", f.to) + '<button type="submit" class="btn" style="align-self:flex-end">Apply</button></form></section>' +
        '<section class="panel"><div id="cpBody"><p class="muted" role="status">Loading...</p></div><p class="hint">Web and app orders are matched to one campaign each: by a linked tracking link first, then a linked promo code, then the campaign\'s default UTM campaign. Budget is for reference only. The same numbers are in the Reports library as Campaign sales rollup.</p></section></div>';
      var rows = [], links = [], promos = [];
      function load() {
        return Promise.all([r40("admin_misc_campaigns", { p_app: APP, p_from: f.from || null, p_to: f.to || null }), listOr("admin_tracking_links", { p_app: APP }, [])]).then(function (r) {
          rows = r[0].rows; links = r[1] || [];
          $("#cpBody").innerHTML = tbl([["Campaign", function (x) { return "<b>" + esc(x.campaign) + "</b>"; }], ["Channel", function (x) { return esc(x.channel); }], ["Dates", function (x) { return esc((x.starts_on || "") + (x.ends_on ? " to " + x.ends_on : "")); }],
            ["Status", function (x) { return pill(x.status, x.status === "active" ? "ok" : ""); }], ["Links / promos", function (x) { return n0(x.links) + " / " + n0(x.promos); }, 1], ["Budget", function (x) { return money(x.budget_cents); }, 1],
            ["Orders", function (x) { return n0(x.orders); }, 1], ["Tickets", function (x) { return n0(x.tickets); }, 1], ["Gross", function (x) { return money(x.gross_cents); }, 1], ["Net of refunds", function (x) { return money(x.revenue_cents); }, 1],
            ["", function (x) { return ro() ? "" : btn("ghost sm", 'data-ecp="' + esc(x.campaign_id) + '"', "Edit") + " " + btn("ghost sm", 'data-dcp="' + esc(x.campaign_id) + '"', "Delete"); }]], rows, "No campaigns yet.") +
            '<p class="hint">' + n0(r[0].unattributed_orders) + " paid web or app order(s) in this range match no campaign.</p>";
          $$("[data-ecp]").forEach(function (b) { on(b, "click", function () { return r40("admin_misc_campaign_get", { p_app: APP, p_id: b.dataset.ecp }).then(editCp); }); });
          $$("[data-dcp]").forEach(function (b) { on(b, "click", function () { return confirmAction({ title: "Delete this campaign?", message: "Its links and promo codes are released; the orders and tracking links themselves are not touched.", danger: true, reason: false, confirmLabel: "Delete" }).then(function (ok) { if (ok) return r40("admin_misc_campaign_delete", { p_app: APP, p_id: b.dataset.dcp }).then(function () { toast("Deleted"); return load(); }); }); }); });
          A.roSweep && A.roSweep();
        }).catch(function (e) { $("#cpBody").innerHTML = errBlock(e); });
      }
      var CH = ["email", "social", "paid_search", "paid_social", "display", "print", "partner", "influencer", "organic", "other"];
      function editCp(c) {
        c = c || { channel: "other", status: "draft", budget_cents: 0, links: [], promos: [] };
        return openDialog({ title: c.id ? "Edit campaign" : "New campaign", wide: true,
          body: '<div class="grid">' + fld("cpN", "Name", "text", c.name || "", { required: true, wide: true, attrs: ' maxlength="100"' }) + sel("cpC", "Channel", CH.map(function (x) { return '<option value="' + x + '"' + (x === c.channel ? " selected" : "") + ">" + x.replace("_", " ") + "</option>"; }).join("")) +
            sel("cpS", "Status", ["draft", "active", "ended"].map(function (x) { return '<option value="' + x + '"' + (x === c.status ? " selected" : "") + ">" + x + "</option>"; }).join("")) +
            fld("cpSd", "Starts", "date", c.starts_on || "") + fld("cpEd", "Ends", "date", c.ends_on || "") + fld("cpB", "Budget (dollars, informational)", "number", ((c.budget_cents || 0) / 100).toFixed(2), { attrs: ' min="0" step="0.01"' }) +
            fld("cpUs", "Default UTM source (optional)", "text", c.utm_source || "") + fld("cpUm", "Default UTM medium (optional)", "text", c.utm_medium || "") + fld("cpUc", "Default UTM campaign (matches orders tagged with it)", "text", c.utm_campaign || "") +
            fld("cpNote", "Note", "text", c.note || "", { wide: true, attrs: ' maxlength="500"' }) + "</div>" +
            (c.id ? '<h3 style="margin:14px 0 6px">Linked tracking links</h3><div class="field"><select id="cpLk" multiple size="5">' + links.map(function (l) { var on1 = (c.links || []).some(function (x) { return x.link_id === l.id; }); return '<option value="' + esc(l.id) + '"' + (on1 ? " selected" : "") + ">" + esc(l.name + " (" + l.slug + ")") + "</option>"; }).join("") + "</select></div>" +
              '<h3 style="margin:14px 0 6px">Linked promo codes</h3>' + fld("cpPr", "Promo codes (comma separated)", "text", (c.promos || []).join(", "), { wide: true, hint: "Each must already exist under Promo codes; a code can belong to one campaign." }) : '<p class="hint">Save the campaign first, then edit it to link tracking links and promo codes.</p>'),
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], validate: function (b) { if (v(b, "cpN").length < 2) return "Give the campaign a name."; },
          collect: function (b) {
            return { p: { id: c.id || null, name: v(b, "cpN"), channel: v(b, "cpC"), status: v(b, "cpS"), starts_on: v(b, "cpSd") || null, ends_on: v(b, "cpEd") || null, budget_cents: Math.round(Number(v(b, "cpB") || 0) * 100), utm_source: v(b, "cpUs"), utm_medium: v(b, "cpUm"), utm_campaign: v(b, "cpUc"), note: v(b, "cpNote") },
              lk: c.id ? Array.prototype.map.call($("#cpLk", b).selectedOptions, function (o) { return o.value; }) : null, pr: c.id ? v(b, "cpPr").split(",").map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean) : null };
          } })
          .then(function (x) {
            if (!x) return;
            return r40("admin_misc_campaign_save", { p_app: APP, p: x.p }).then(function (saved) {
              var steps = [];
              if (x.lk) { var had = (c.links || []).map(function (l) { return l.link_id; }); x.lk.filter(function (i) { return had.indexOf(i) < 0; }).forEach(function (i) { steps.push(["admin_misc_campaign_link", { p_app: APP, p_campaign_id: saved.id, p_link_id: i, p_on: true }]); }); had.filter(function (i) { return x.lk.indexOf(i) < 0; }).forEach(function (i) { steps.push(["admin_misc_campaign_link", { p_app: APP, p_campaign_id: saved.id, p_link_id: i, p_on: false }]); }); }
              if (x.pr) { (c.promos || []).filter(function (p) { return x.pr.indexOf(p) < 0; }).forEach(function (p) { steps.push(["admin_misc_campaign_promo", { p_app: APP, p_campaign_id: saved.id, p_code: p, p_on: false }]); }); x.pr.filter(function (p) { return (c.promos || []).indexOf(p) < 0; }).forEach(function (p) { steps.push(["admin_misc_campaign_promo", { p_app: APP, p_campaign_id: saved.id, p_code: p, p_on: true }]); }); }
              return steps.reduce(function (pr, s) { return pr.then(function () { return r40(s[0], s[1]); }); }, Promise.resolve()).then(function () { toast("Saved"); return load(); });
            }).catch(function (e) { toast(e.message); });
          });
      }
      on("cpNew", "click", function () { return editCp(null); });
      on("cpRefresh", "click", load);
      $("#cpForm").addEventListener("submit", function (e) { e.preventDefault(); f = { from: $("#cpFrom").value, to: $("#cpTo").value }; A.store.set("adm.cpF", f); load(); });
      return load();
    });
  };

  // ===================================================================================== Recommendations
  VIEWS.mscreco = function () {
    return section(function () {
      main().innerHTML = '<div class="view">' + head("Recommendations", "Cross-sell: when a buyer has X in the cart, suggest Y. Data and a preview only.", btn("ghost", 'id="rcRefresh"', "Refresh") + btn("ghost", 'id="rcTry"', "Preview a cart") + (ro() ? "" : btn("", 'id="rcNew"', "New suggestion"))) +
        '<div class="notice" role="note">Dormant. The order page does not ask for suggestions yet. While the switch is off the public read returns nothing; with it on it still shows only tickets that are on sale, not sold out, in a published event, and not already in the cart.</div>' +
        '<section class="panel"><h2>Switch</h2><div id="rcFlags"></div></section><section class="panel"><div id="rcBody"><p class="muted" role="status">Loading...</p></div></section></div>';
      var rules = [];
      function load() {
        return Promise.all([r40("admin_misc_flags", { p_app: APP }), r40("admin_misc_reco_rules", { p_app: APP })]).then(function (r) {
          rules = r[1];
          $("#rcFlags").innerHTML = flagBar(r[0], ["misc_recommendations"], { misc_recommendations: "Suggestions" }); bindFlags($("#rcFlags"), load);
          $("#rcBody").innerHTML = tbl([["Suggestion", function (x) { return "<b>" + esc(x.name) + "</b>"; }], ["When the cart has", function (x) { return esc(x.trigger_type_id ? x.trigger_name : "Any ticket of " + (x.trigger_event_title || "")); }], ["Suggest", function (x) { return esc(x.suggest_event + " - " + x.suggest_name); }],
            ["Words", function (x) { return esc(x.headline) + (x.message ? '<div class="hint">' + esc(x.message) + "</div>" : ""); }], ["Priority", function (x) { return n0(x.priority); }, 1], ["State", function (x) { return x.active ? pill("on", "ok") : pill("off"); }],
            ["", function (x) { return ro() ? "" : btn("ghost sm", 'data-erc="' + esc(x.id) + '"', "Edit") + " " + btn("ghost sm", 'data-drc="' + esc(x.id) + '"', "Delete"); }]], rules, "No suggestions yet.");
          $$("[data-erc]").forEach(function (b) { on(b, "click", function () { return rcDlg(rules.find(function (x) { return x.id === b.dataset.erc; })); }); });
          $$("[data-drc]").forEach(function (b) { on(b, "click", function () { return confirmAction({ title: "Delete this suggestion?", message: "It stops being suggested at once.", danger: true, reason: false, confirmLabel: "Delete" }).then(function (ok) { if (ok) return r40("admin_misc_reco_rule_delete", { p_app: APP, p_id: b.dataset.drc }).then(function () { toast("Deleted"); return load(); }); }); }); });
          A.roSweep && A.roSweep();
        }).catch(function (e) { $("#rcBody").innerHTML = errBlock(e); });
      }
      function rcDlg(x) {
        x = x || { priority: 100, active: true, headline: "You might also like" };
        return openDialog({ title: x.id ? "Edit suggestion" : "New suggestion", wide: true,
          body: '<div class="grid">' + fld("rkN", "Name", "text", x.name || "", { required: true, wide: true, attrs: ' maxlength="80"' }) + sel("rkT", "When the cart has this ticket", typeOpts(x.trigger_type_id, "(any ticket, use the event below)")) + sel("rkE", "...or any ticket of this event", evOpts(x.trigger_event_id, "(none)")) +
            sel("rkS", "Suggest this ticket", typeOpts(x.suggest_type_id, "(pick)"), { required: true }) + fld("rkH", "Headline", "text", x.headline || "", { attrs: ' maxlength="80"' }) + fld("rkM", "Message (optional)", "text", x.message || "", { wide: true, attrs: ' maxlength="200"' }) +
            fld("rkP", "Priority (lower shows first)", "number", x.priority, { attrs: ' min="1" max="1000"' }) + fld("rkA", "Suggestion is on", "check", x.active) + "</div>",
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], validate: function (b) { if (!v(b, "rkN") || !v(b, "rkS") || (!v(b, "rkT") && !v(b, "rkE"))) return "Give a name, a trigger and a ticket to suggest."; },
          collect: function (b) { return { id: x.id || null, name: v(b, "rkN"), trigger_type_id: v(b, "rkT") || null, trigger_event_id: v(b, "rkE") || null, suggest_type_id: v(b, "rkS"), headline: v(b, "rkH"), message: v(b, "rkM"), priority: Number(v(b, "rkP") || 100), active: v(b, "rkA") }; } })
          .then(function (p) { if (!p) return; return r40("admin_misc_reco_rule_save", { p_app: APP, p: p }).then(function () { toast("Saved"); return load(); }).catch(function (e) { toast(e.message); }); });
      }
      on("rcNew", "click", function () { return rcDlg(null); });
      on("rcRefresh", "click", load);
      on("rcTry", "click", function () {
        return openDialog({ title: "Preview suggestions for a cart", wide: true, body: '<p class="hint">Staff preview: shows rules even for unpublished events and with the switch off. Nothing is saved.</p>' + lineRows("rp", 3) + '<div id="rpOut" class="notice" role="status" hidden></div>',
          buttons: [{ label: "Preview", value: "ok" }, { label: "Close", value: "cancel", cls: "ghost" }],
          validate: function (b) { var cart = readLines(b, "rp", 3); if (!cart.length) return "Pick at least one ticket."; r40("misc_reco_public", { p_app: APP, p_cart: cart, p_preview: true }).then(function (o) { $("#dlgErr").textContent = ""; var out = $("#rpOut"); out.hidden = false; out.innerHTML = o.items.length ? "<ul>" + o.items.map(function (x) { return "<li><b>" + esc(x.headline) + "</b>: " + esc(x.event + " - " + x.name) + " (" + money(x.price_cents) + ")" + (x.message ? " - " + esc(x.message) : "") + "</li>"; }).join("") + "</ul>" : "No suggestions for this cart."; }).catch(function (e) { $("#dlgErr").textContent = e.message; }); return STAY; } });
      });
      return load();
    });
  };

  // ===================================================================================== Invoice data
  VIEWS.mscinv = function () {
    return section(function () {
      main().innerHTML = '<div class="view">' + head("Invoice data", "Branding, numbering and terms for house-account and renewal invoices.", btn("ghost", 'id="ivRefresh"', "Refresh") + (ro() ? "" : btn("", 'id="ivEdit"', "Edit settings"))) +
        '<div class="notice" role="note">Draft for finance review. Stored invoice numbers are never changed: house invoices are shown as prefix plus the stored sequence, renewal invoices keep their INV-year-number and only swap the prefix. Nothing is printed or emailed from here.</div>' +
        '<section class="panel"><h2>Settings</h2><div id="ivBody"><p class="muted" role="status">Loading...</p></div></section><section class="panel"><h2>Preview an invoice</h2><div id="ivPick"></div><div id="ivPrev"></div></section></div>';
      var s = null;
      function load() {
        return r40("admin_misc_invoice_get", { p_app: APP }).then(function (r) {
          s = r;
          $("#ivBody").innerHTML = '<div class="grid">' + tile("Business name", s.business_name || "(not set)") + tile("House numbers", (s.house_prefix || "") + "0".repeat(Math.max((s.house_pad || 5) - 1, 0)) + "1", "prefix + " + s.house_pad + " digits") + tile("Renewal prefix", s.renewal_prefix || "(stored number)") + "</div>" +
            "<p><b>Address:</b> " + esc((s.address_lines || []).join(", ") || "-") + "<br><b>Contact:</b> " + esc([s.contact_email, s.contact_phone].filter(Boolean).join(" / ") || "-") + "<br><b>Remit to:</b> " + esc(s.remit_to || "-") + "<br><b>House terms:</b> " + esc(s.house_terms || "-") + "<br><b>Renewal terms:</b> " + esc(s.renewal_terms || "-") + "<br><b>Footer:</b> " + esc(s.footer_text || "-") + "</p>";
          A.roSweep && A.roSweep();
          return Promise.all([listOr("admin_rk_invoices", { p_app: APP, p_status: "open", p_q: null }, null), listOr("admin_pp_list", { p_app: APP, p_kind: "invoices", p_arg: {} }, [])]).then(function (q) {
            var hs = ((q[0] || {}).invoices || []).slice(0, 25), rn = (q[1] || []).slice(0, 25);
            $("#ivPick").innerHTML = '<div class="btns">' + sel("ivSel", "Invoice", hs.map(function (i) { return '<option value="house:' + esc(i.id) + '">House account - ' + esc(i.customer_name || "") + " " + money(i.amount_cents) + "</option>"; }).join("") + rn.map(function (i) { return '<option value="renewal:' + esc(i.id) + '">Renewal - ' + esc(i.invoice_no || "") + "</option>"; }).join("")) + btn("", 'id="ivShow" style="align-self:flex-end"', "Preview") + "</div>" +
              (hs.length + rn.length ? "" : '<p class="hint">No invoices to preview yet.</p>');
            on("ivShow", "click", function () {
              var val = ($("#ivSel") || {}).value || ""; if (!val) return; var p = val.split(":");
              return r40("misc_invoice_data", { p_app: APP, p_kind: p[0], p_id: p[1] }).then(function (d) {
                var br = d.brand || {};
                $("#ivPrev").innerHTML = '<div class="panel" style="margin-top:12px"><h3>' + esc(br.business_name || "") + " - Invoice " + esc(d.number) + "</h3><p class=\"hint\">DRAFT. " + esc((br.address_lines || []).join(", ")) + "</p>" +
                  "<p>Bill to: " + esc(d.customer_name || "") + " " + esc(d.customer_email || "") + "<br>Issued " + esc(d.issued_on) + ", due " + esc(d.due_on) + (d.net_days != null ? " (net " + d.net_days + ")" : "") + "</p>" +
                  tbl([["Description", function (x) { return esc(x.description); }], ["Amount", function (x) { return money(x.amount_cents); }, 1]], d.lines, "") + "<p><b>Total " + money(d.total_cents) + "</b>, paid " + money(d.paid_cents) + ", balance " + money(d.balance_cents) + "</p>" +
                  (d.terms ? "<p>" + esc(d.terms) + "</p>" : "") + (br.remit_to ? "<p>Remit to: " + esc(br.remit_to) + "</p>" : "") + (br.footer_text ? '<p class="hint">' + esc(br.footer_text) + "</p>" : "") + "</div>";
              }).catch(function (e) { $("#ivPrev").innerHTML = errBlock(e); });
            });
          });
        }).catch(function (e) { $("#ivBody").innerHTML = errBlock(e); });
      }
      function editIv() {
        return openDialog({ title: "Invoice settings", wide: true,
          body: '<div class="grid">' + fld("ivN", "Business name", "text", s.business_name || "", { wide: true, attrs: ' maxlength="120"' }) + fld("ivAd", "Address (one line per row, up to 6)", "textarea", (s.address_lines || []).join("\n"), { wide: true }) +
            fld("ivE", "Contact email", "email", s.contact_email || "") + fld("ivPh", "Contact phone", "text", s.contact_phone || "") + fld("ivL", "Logo address (https only)", "text", s.logo_url || "", { wide: true }) +
            fld("ivHp", "House invoice prefix", "text", s.house_prefix || "", { attrs: ' maxlength="10"' }) + fld("ivHd", "House invoice digits", "number", s.house_pad, { attrs: ' min="1" max="10"' }) + fld("ivRp", "Renewal invoice prefix", "text", s.renewal_prefix || "", { attrs: ' maxlength="10"' }) +
            fld("ivHt", "House account terms", "textarea", s.house_terms || "", { wide: true }) + fld("ivRt", "Renewal terms", "textarea", s.renewal_terms || "", { wide: true }) + fld("ivRm", "Remit to", "text", s.remit_to || "", { wide: true }) + fld("ivF", "Footer", "text", s.footer_text || "", { wide: true }) + "</div>",
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          collect: function (b) { return { business_name: v(b, "ivN"), address_lines: v(b, "ivAd").split("\n"), contact_email: v(b, "ivE"), contact_phone: v(b, "ivPh"), logo_url: v(b, "ivL"), house_prefix: v(b, "ivHp"), house_pad: Number(v(b, "ivHd")), renewal_prefix: v(b, "ivRp"), house_terms: v(b, "ivHt"), renewal_terms: v(b, "ivRt"), remit_to: v(b, "ivRm"), footer_text: v(b, "ivF") }; } })
          .then(function (p) { if (!p) return; return r40("admin_misc_invoice_save", { p_app: APP, p: p }).then(function () { toast("Saved"); return load(); }).catch(function (e) { toast(e.message); }); });
      }
      on("ivRefresh", "click", load);
      on("ivEdit", "click", function () { if (s) return editIv(); });
      return load();
    });
  };

  // ===================================================================================== Misc information
  var ENT = { event: "Events", order: "Orders", customer: "Customers" };
  VIEWS.mscattr = function () {
    return section(function () {
      main().innerHTML = '<div class="view">' + head("Misc information", "Custom fields you can attach to events, orders and customers. They show on the order page and in the Custom attributes report.", btn("ghost", 'id="maRefresh"', "Refresh") + (ro() ? "" : btn("", 'id="maNew"', "New field"))) +
        '<section class="panel"><h2>Fields</h2><div id="maBody"><p class="muted" role="status">Loading...</p></div></section>' +
        '<section class="panel"><h2>Look up a record</h2><form class="btns" id="maForm">' + sel("maEnt", "Record type", '<option value="event">Event</option><option value="order">Order (full id)</option><option value="customer">Customer (email)</option>') +
        '<div class="field" id="maKeyBox"></div><button type="submit" class="btn" style="align-self:flex-end">Open</button></form><div id="maVals"></div></section></div>';
      var defs = [];
      function keyBox() {
        var t = $("#maEnt").value;
        $("#maKeyBox").innerHTML = t === "event" ? '<label for="maKey">Event</label><select id="maKey">' + evOpts("", "(pick)") + "</select>" : '<label for="maKey">' + (t === "order" ? "Order id" : "Customer email") + '</label><input id="maKey" type="text" autocomplete="off">';
      }
      function load() {
        return r40("admin_misc_attr_defs", { p_app: APP }).then(function (r) {
          defs = r;
          $("#maBody").innerHTML = tbl([["Applies to", function (x) { return esc(ENT[x.entity]); }], ["Field", function (x) { return "<b>" + esc(x.label) + '</b><div class="hint mono">' + esc(x.key) + "</div>"; }], ["Kind", function (x) { return esc(x.kind) + (x.kind === "select" ? '<div class="hint">' + esc(x.options.join(", ")) + "</div>" : ""); }],
            ["Shown", function (x) { return (x.show_in_detail ? "order page " : "") + (x.show_in_export ? "export" : ""); }], ["State", function (x) { return x.active ? pill("on", "ok") : pill("off"); }], ["", function (x) { return ro() ? "" : btn("ghost sm", 'data-eat="' + esc(x.id) + '"', "Edit"); }]], defs, "No custom fields yet.");
          $$("[data-eat]").forEach(function (b) { on(b, "click", function () { return defDlg(defs.find(function (x) { return x.id === b.dataset.eat; })); }); });
          A.roSweep && A.roSweep();
        }).catch(function (e) { $("#maBody").innerHTML = errBlock(e); });
      }
      function defDlg(x) {
        x = x || { entity: "order", kind: "text", options: [], show_in_detail: true, show_in_export: true, active: true, sort: 0 };
        var fixed = !!x.id;
        return openDialog({ title: fixed ? "Edit field" : "New field", wide: true,
          body: '<div class="grid">' + sel("adE", "Applies to", Object.keys(ENT).map(function (k) { return '<option value="' + k + '"' + (k === x.entity ? " selected" : "") + ">" + ENT[k] + "</option>"; }).join(""), { disabled: fixed }) +
            fld("adK", "Key (lower-case letters, digits, underscore)", "text", x.key || "", { disabled: fixed, required: true, attrs: ' maxlength="40"' }) + fld("adL", "Label", "text", x.label || "", { required: true, attrs: ' maxlength="80"' }) +
            sel("adT", "Kind", ["text", "select", "number"].map(function (k) { return '<option value="' + k + '"' + (k === x.kind ? " selected" : "") + ">" + k + "</option>"; }).join(""), { disabled: fixed }) +
            fld("adO", "Options for a select (one per line)", "textarea", (x.options || []).join("\n"), { wide: true }) + fld("adS", "Sort", "number", x.sort || 0) + fld("adD", "Show on the order page and record", "check", x.show_in_detail) + fld("adX", "Include in the Custom attributes report", "check", x.show_in_export) + fld("adA", "Field is on", "check", x.active) + "</div>",
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], validate: function (b) { if (!v(b, "adK") || !v(b, "adL")) return "Give the field a key and a label."; },
          collect: function (b) { return { id: x.id || null, entity: v(b, "adE"), key: v(b, "adK"), label: v(b, "adL"), kind: v(b, "adT"), options: v(b, "adO").split("\n"), sort: Number(v(b, "adS") || 0), show_in_detail: v(b, "adD"), show_in_export: v(b, "adX"), active: v(b, "adA") }; } })
          .then(function (p) { if (!p) return; return r40("admin_misc_attr_def_save", { p_app: APP, p: p }).then(function () { toast("Saved"); return load(); }).catch(function (e) { toast(e.message); }); });
      }
      function showVals(entity, id, into, after) { return renderAttrs(entity, id, into).then(after || function () {}); }
      on("maNew", "click", function () { return defDlg(null); });
      on("maRefresh", "click", load);
      $("#maEnt").addEventListener("change", keyBox);
      $("#maForm").addEventListener("submit", function (e) { e.preventDefault(); var id = $("#maKey").value.trim(); if (!id) return; showVals($("#maEnt").value, id, $("#maVals")); });
      keyBox();
      return load();
    });
  };
  /* Editable list of one record's custom fields (used by the page above and by the order page). */
  function renderAttrs(entity, id, into) {
    return r40("admin_misc_attrs_for", { p_app: APP, p_entity: entity, p_entity_id: id, p_all: !!(into && into.dataset && into.dataset.all) }).then(function (rows) {
      if (!rows.length) { into.innerHTML = '<p class="hint">No custom fields are set up for ' + esc(ENT[entity].toLowerCase()) + " yet.</p>"; return; }
      into.innerHTML = '<div class="grid">' + rows.map(function (r, i) {
        var val = r.value || "", id0 = "mav" + i;
        if (ro()) return '<div class="field"><label>' + esc(r.label) + "</label><div>" + esc(val || "-") + "</div></div>";
        return r.kind === "select" ? fld(id0, r.label, "select", val, { options: [["", "(none)"]].concat(r.options.map(function (o) { return [o, o]; })) }) : fld(id0, r.label, r.kind === "number" ? "number" : "text", val, { attrs: r.kind === "number" ? ' step="any"' : ' maxlength="500"' });
      }).join("") + "</div>" + (ro() ? "" : '<button type="button" class="btn sm" data-mav-save>Save fields</button>');
      var sb = into.querySelector("[data-mav-save]");
      if (sb) on(sb, "click", function () {
        var jobs = rows.map(function (r, i) { var cur = ($("#mav" + i, into) || {}).value; cur = cur == null ? "" : String(cur).trim(); return cur === String(r.value || "") ? null : r40("admin_misc_attr_set", { p_app: APP, p_def_id: r.def_id, p_entity_id: id, p_value: cur }); }).filter(Boolean);
        return Promise.all(jobs).then(function () { toast(jobs.length ? "Saved" : "Nothing changed"); }).catch(function (e) { toast(e.message); });
      });
      A.roSweep && A.roSweep();
    }).catch(function (e) { into.innerHTML = e.notOn ? "" : errBlock(e); });
  }
  /* Order page hook (one line in admin.js openOrder): shows the order's custom fields under the order detail. */
  window.MISC_orderAttrs = function (orderId) {
    var box = $("#oDetail section"); if (!box || $("#miscAttrs", box) || !orderId) return;
    r40("admin_misc_attrs_for", { p_app: APP, p_entity: "order", p_entity_id: orderId }).then(function (rows) {
      if (!rows.length || $("#miscAttrs", box)) return;
      box.insertAdjacentHTML("beforeend", '<div id="miscAttrs"><h3 style="margin:12px 0 6px">Custom information</h3><div id="miscAttrsBody"></div></div>');
      renderAttrs("order", orderId, $("#miscAttrsBody", box));
    }).catch(function () {});
  };

  // ===================================================================================== Reports library: favorites and saved filters (per user)
  var FIELDS = ["rlFrom", "rlTo", "rlMonth", "rlPf", "rlPt", "rlEvent", "rlType", "rlChannel", "rlStatus", "rlSeller", "rlPromo", "rlPay", "rlKind", "rlGrain", "rlSplit"];
  window.MISC_rlLibrary = function (list) {
    var main0 = main(); if (!main0 || $("#miscFavs", main0)) return;
    r40("misc_rl_favorites", { p_app: APP }).then(function (favs) {
      var view = main0.querySelector(".view"); if (!view || $("#miscFavs", main0)) return;
      function paintStars() {
        $$("[data-rl-run]", main0).forEach(function (b) {
          var key = b.dataset.rlRun, star = b.parentNode.querySelector("[data-rl-fav]"), is = favs.indexOf(key) >= 0;
          if (!star) { star = document.createElement("button"); star.type = "button"; star.className = "btn ghost sm"; star.dataset.rlFav = key; star.style.marginLeft = "6px"; b.parentNode.appendChild(star); on(star, "click", function () { return r40("misc_rl_favorite_toggle", { p_app: APP, p_report_key: key }).then(function (o) { var i = favs.indexOf(key); if (o.favorite && i < 0) favs.push(key); if (!o.favorite && i >= 0) favs.splice(i, 1); paintStars(); paintFavs(); }).catch(function (e) { toast(e.message); }); }); }
          star.textContent = is ? "Favorite" : "Star"; star.setAttribute("aria-pressed", is ? "true" : "false"); star.title = is ? "Remove from your favorites" : "Add to your favorites";
        });
      }
      function paintFavs() {
        var items = favs.map(function (k) { return list.find(function (x) { return x.key === k; }); }).filter(Boolean), box = $("#miscFavs", main0);
        if (!box) { view.querySelector(".notice").insertAdjacentHTML("afterend", '<section class="panel" id="miscFavs"></section>'); box = $("#miscFavs", main0); }
        box.hidden = !items.length;
        box.innerHTML = items.length ? "<h2>Your favorites</h2><p>" + items.map(function (x) { return '<button type="button" class="btn sm" data-fav-run="' + esc(x.key) + '">' + esc(x.title) + "</button>"; }).join(" ") + "</p>" : "";
        $$("[data-fav-run]", box).forEach(function (b) { on(b, "click", function () { var tb = main0.querySelector('[data-rl-run="' + b.dataset.favRun + '"]'); if (tb) tb.click(); }); });
      }
      paintFavs(); paintStars();
    }).catch(function () {});
  };
  window.MISC_rlRunner = function (rep) {
    var form = $("#rlForm"); if (!form || $("#miscSaved")) return;
    var key = rep.key;
    function snap() { var o = {}; FIELDS.forEach(function (id) { var el = $("#" + id); if (!el) return; if (el.type === "checkbox") { if (el.checked) o[id] = true; } else if (el.value) o[id] = el.value; }); return o; }
    function apply(o) { FIELDS.forEach(function (id) { var el = $("#" + id); if (!el) return; if (el.type === "checkbox") el.checked = !!o[id]; else el.value = o[id] || ""; }); }
    r40("misc_rl_filters", { p_app: APP, p_report_key: key }).then(function (saved) {
      if ($("#miscSaved")) return;
      var bar = document.createElement("div"); bar.id = "miscSaved"; bar.className = "btns rl-noprint"; bar.style.margin = "0 0 10px"; form.parentNode.insertBefore(bar, form);
      function paint() {
        bar.innerHTML = '<div class="field"><label for="msSel">Saved filters (just yours)</label><select id="msSel"><option value="">(none selected)</option>' + saved.map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.name) + "</option>"; }).join("") + "</select></div>" +
          '<button type="button" class="btn ghost sm" id="msApply" style="align-self:flex-end">Use</button><button type="button" class="btn ghost sm" id="msSave" style="align-self:flex-end">Keep these filters</button><button type="button" class="btn ghost sm" id="msDel" style="align-self:flex-end">Forget filter</button>';
        on("msApply", "click", function () { var s = saved.find(function (x) { return x.id === $("#msSel").value; }); if (!s) return; apply(s.filters || {}); form.requestSubmit(); });
        on("msDel", "click", function () { var id = $("#msSel").value; if (!id) return; return r40("misc_rl_filter_delete", { p_app: APP, p_id: id }).then(function () { saved = saved.filter(function (x) { return x.id !== id; }); paint(); toast("Deleted"); }); });
        on("msSave", "click", function () {
          return openDialog({ title: "Save these filters", body: fld("msN", "Name", "text", "", { required: true, attrs: ' maxlength="60"', hint: "Saving under an existing name replaces it. Only you can see your saved filters." }), buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
            validate: function (b) { if (v(b, "msN").length < 2) return "Name it (2 or more characters)."; }, collect: function (b) { return v(b, "msN"); } })
            .then(function (name) { if (!name) return; return r40("misc_rl_filter_save", { p_app: APP, p_report_key: key, p_name: name, p_filters: snap() }).then(function () { return r40("misc_rl_filters", { p_app: APP, p_report_key: key }); }).then(function (s2) { saved = s2; paint(); toast("Saved"); }).catch(function (e) { toast(e.message); }); });
        });
      }
      paint();
    }).catch(function () {});
  };
})();
