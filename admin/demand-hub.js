/* Concours hub: Waiting room, Bot protection, Payment plans, Exchanges and forwarding (2026-11-24). First draft for human review.
   Back end: backend/37-demand-plans.sql. Loaded after admin.js, which hands over its helpers as window.ADM.
   Everything here is a data model plus screens: checkout behaviour is NOT changed (see docs/HIGH-DEMAND-CUTOVER.md). No card is ever charged from these pages.
   Reads work for admin, support and viewer (viewers get counts and masked names); every change is admin only, enforced in the database. Nothing here sends email. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, n0 = A.n0, money = A.money, fmtDT = A.fmtDT, toast = A.toast, openDialog = A.openDialog, confirmAction = A.confirmAction,
    fld = A.fld, v = A.v, on = A.on, pill = A.pill, tile = A.tile, emptyRow = A.emptyRow, errBlock = A.errBlock, toCSV = A.toCSV, download = A.download,
    main = function () { return A.main(); };
  var NOT_ON = "Not switched on yet - needs backend/37-demand-plans.sql applied.";
  function r37(fn, args) {
    return A.rpc("tix", fn, args).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }
  function ro() { return A.isRO(); }
  function th(t, cls) { return '<th scope="col"' + (cls ? ' class="' + cls + '"' : "") + ">" + esc(t) + "</th>"; }
  function srTh() { return '<th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th>'; }
  function evOptions(sel0, allLabel) {
    return (allLabel ? '<option value="">' + esc(allLabel) + "</option>" : "") + ((A.cat() || {}).events || []).map(function (e) { return '<option value="' + esc(e.id) + '"' + (e.id === sel0 ? " selected" : "") + ">" + esc(e.title) + "</option>"; }).join("");
  }
  function evTitle(id) { var e = ((A.cat() || {}).events || []).find(function (x) { return x.id === id; }); return e ? e.title : "-"; }
  function isoLocal(ts) { if (!ts) return ""; var d = new Date(ts); if (isNaN(d)) return ""; var p = function (n) { return ("0" + n).slice(-2); }; return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes()); }
  function numOrNull(s) { return s === "" || s == null ? null : Number(s); }
  function flagBar(flags, names, labels) {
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
        return confirmAction({ title: (to ? "Switch on " : "Switch off ") + f + "?", message: "This flag changes nothing at checkout until the cutover in docs/HIGH-DEMAND-CUTOVER.md is done. It only enables the feature's own pages and calls.", confirmLabel: to ? "Switch on" : "Switch off", reason: false })
          .then(function (ok) { if (!ok) return; return r37("hd_admin_set_flag", { p_app: APP, p_flag: f, p_enabled: to }).then(function () { toast(f + (to ? " is ON" : " is OFF")); return reload(); }); });
      });
    });
  }
  function head(title, sub, btns) { return '<div class="head"><div><h1>' + esc(title) + '</h1><div class="muted">' + esc(sub) + '</div></div><div class="btns">' + (btns || "") + "</div></div>"; }
  function section(cb) { return A.loadCatalog().then(cb); }

  // ===================================================================================== Waiting room
  VIEWS.hdqueue = function () {
    return section(function () {
      main().innerHTML = '<div class="view">' + head("Waiting room", "A virtual line for a high-demand on-sale. Built and tested, not connected to checkout.", '<button type="button" class="btn ghost" id="hqRefresh">Refresh</button>') +
        '<div class="notice" role="note">Dormant. Switching it on does not change checkout: the order page does not load the line and create_order does not ask for a token until the steps in docs/HIGH-DEMAND-CUTOVER.md are approved and done.</div>' +
        '<section class="panel"><h2>Switch</h2><div id="hqFlags"></div></section><section class="panel"><h2>Events</h2><div id="hqBody"><p class="muted" role="status">Loading...</p></div></section></div>';
      function load() {
        return r37("hd_admin_queue_list", { p_app: APP }).then(function (r) {
          $("#hqFlags").innerHTML = flagBar(r.flags, ["hd_queue"], { hd_queue: "Waiting room" }); bindFlags($("#hqFlags"), load);
          var rows = r.events.map(function (e) {
            var c = e.counts;
            return "<tr><td>" + esc(e.title) + "<div class=\"muted\">" + esc(e.starts_at ? fmtDT(e.starts_at) : "") + "</div></td><td>" + (e.enabled ? pill("on", "ok") : pill("off")) + (e.opens_at ? '<div class="muted">opens ' + esc(fmtDT(e.opens_at)) + "</div>" : "") + "</td>" +
              '<td class="num">' + n0(e.admit_per_minute) + '</td><td class="num">' + n0(e.hold_minutes) + '</td><td class="num">' + n0(c.waiting) + '</td><td class="num">' + n0(c.admitted) + '</td><td class="num">' + n0(c.used) + '</td><td class="num">' + n0(c.expired + c.left) + "</td>" +
              "<td>" + (ro() ? "" : '<button type="button" class="btn ghost sm" data-edit="' + esc(e.event_id) + '">Settings</button> <button type="button" class="btn ghost sm" data-admit="' + esc(e.event_id) + '">Admit next</button> <button type="button" class="btn ghost sm" data-reset="' + esc(e.event_id) + '">Clear line</button> <button type="button" class="btn ghost sm" data-ent="' + esc(e.event_id) + '">Entries</button>') + "</td></tr>";
          }).join("");
          $("#hqBody").innerHTML = '<div class="tablewrap"><table><thead><tr>' + th("Event") + th("Line") + th("Admit per minute", "num") + th("Hold (min)", "num") + th("Waiting", "num") + th("Admitted", "num") + th("Used", "num") + th("Expired or left", "num") + srTh() + "</tr></thead><tbody>" + (rows || emptyRow(9, "No events.")) + "</tbody></table></div>" +
            '<p class="hint">Admission is first in, first out at the admit rate. An admitted browser has the hold time to buy; a waiting browser that stops polling loses its place. Counts refresh every 15 seconds.</p>';
          var byId = {}; r.events.forEach(function (e) { byId[e.event_id] = e; });
          $$("[data-edit]", $("#hqBody")).forEach(function (b) { on(b, "click", function () { return editQ(byId[b.dataset.edit]); }); });
          $$("[data-admit]", $("#hqBody")).forEach(function (b) { on(b, "click", function () {
            return openDialog({ title: "Admit the next people", body: fld("aqN", "How many (1 to 500)", "number", 5, { required: true, attrs: ' min="1" max="500"' }) + '<div class="field"><label for="aqR">Reason (saved in the audit log)</label><textarea id="aqR" required minlength="3"></textarea></div>',
              buttons: [{ label: "Admit", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], validate: function (bd) { if (v(bd, "aqR").length < 3) return "Enter a reason."; }, collect: function (bd) { return { n: Number(v(bd, "aqN")), r: v(bd, "aqR") }; } })
              .then(function (x) { if (!x) return; return r37("hd_admin_queue_admit", { p_app: APP, p_event_id: b.dataset.admit, p_n: x.n, p_reason: x.r }).then(function (o) { toast("Admitted " + o.admitted); return load(); }); });
          }); });
          $$("[data-reset]", $("#hqBody")).forEach(function (b) { on(b, "click", function () {
            return confirmAction({ title: "Clear the line?", message: "Everyone waiting or admitted for this event loses their place and must join again at the back.", danger: true, confirmLabel: "Clear the line" })
              .then(function (reason) { if (!reason) return; return r37("hd_admin_queue_reset", { p_app: APP, p_event_id: b.dataset.reset, p_reason: reason }).then(function (o) { toast("Cleared " + o.expired); return load(); }); });
          }); });
          $$("[data-ent]", $("#hqBody")).forEach(function (b) { on(b, "click", function () {
            return r37("hd_admin_queue_entries", { p_app: APP, p_event_id: b.dataset.ent, p_limit: 200 }).then(function (rows2) {
              return openDialog({ title: "Line entries (latest 200)", wide: true, body: '<p class="hint">No personal data is kept: a short reference of the hashed token, position and times.</p><div class="tablewrap"><table><thead><tr>' + th("Position", "num") + th("Ref") + th("State") + th("Joined") + th("Admitted") + th("Expires") + "</tr></thead><tbody>" +
                (rows2.map(function (x) { return '<tr><td class="num">' + n0(x.pos) + '</td><td class="mono">' + esc(x.ref) + "</td><td>" + esc(x.state) + "</td><td>" + esc(fmtDT(x.joined_at)) + "</td><td>" + esc(x.admitted_at ? fmtDT(x.admitted_at) : "") + "</td><td>" + esc(fmtDT(x.expires_at)) + "</td></tr>"; }).join("") || emptyRow(6, "Nobody has joined.")) + "</tbody></table></div>" });
            });
          }); });
        }).catch(function (e) { $("#hqBody").innerHTML = errBlock(e); });
      }
      function editQ(e) {
        return openDialog({ title: "Waiting room: " + e.title, wide: true,
          body: '<div class="grid">' + fld("hqOn", "Line is on for this event", "check", e.enabled) + fld("hqOpen", "Line opens at (blank = now)", "datetime-local", isoLocal(e.opens_at)) +
            fld("hqRate", "Admit per minute", "number", e.admit_per_minute, { required: true, attrs: ' min="1" max="5000"' }) + fld("hqHold", "Hold window (minutes to buy once admitted)", "number", e.hold_minutes, { required: true, attrs: ' min="1" max="180"' }) +
            fld("hqMax", "Most people buying at once (blank = no cap)", "number", e.max_active == null ? "" : e.max_active, { attrs: ' min="1"' }) + fld("hqIdle", "Lose place after minutes without polling", "number", e.idle_minutes, { required: true, attrs: ' min="1" max="240"' }) +
            fld("hqPer", "Places one device address may hold", "number", e.max_per_client, { required: true, attrs: ' min="1" max="50"' }) + fld("hqMsg", "Message shown in the line (500 characters)", "textarea", e.message || "", { wide: true }) + "</div>",
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          collect: function (b) { return { enabled: v(b, "hqOn"), opens_at: v(b, "hqOpen") ? new Date(v(b, "hqOpen")).toISOString() : "", admit_per_minute: Number(v(b, "hqRate")), hold_minutes: Number(v(b, "hqHold")), max_active: numOrNull(v(b, "hqMax")), idle_minutes: Number(v(b, "hqIdle")), max_per_client: Number(v(b, "hqPer")), message: v(b, "hqMsg") }; } })
          .then(function (p) { if (!p) return; return r37("hd_admin_queue_save", { p_app: APP, p_event_id: e.event_id, p: p }).then(function () { toast("Saved"); return load(); }); });
      }
      on("hqRefresh", "click", load);
      A.state.timers.push(setInterval(load, 15000));
      return load();
    });
  };

  // ===================================================================================== Bot protection
  VIEWS.hdprotect = function () {
    return section(function () {
      main().innerHTML = '<div class="view">' + head("Bot protection", "Rate limits, risk score and the CAPTCHA provider placeholder. Data and settings only.", '<button type="button" class="btn ghost" id="bpRefresh">Refresh</button>') +
        '<div class="notice" role="note">Nothing here blocks a buyer at checkout today. The settings hold names only: no CAPTCHA key or secret is ever typed or stored here. Where each one would be enforced is listed at the bottom.</div><div id="bpBody"><p class="muted" role="status">Loading...</p></div></div>';
      var data;
      function load() {
        return r37("hd_admin_protect_get", { p_app: APP }).then(function (d) {
          data = d; var s = d.settings;
          var rules = d.rules.map(function (r) { return "<tr><td class=\"mono\">" + esc(r.scope) + "</td><td>" + esc(r.note || "") + '</td><td class="num">' + n0(r.max_hits) + " per " + n0(r.window_seconds) + " s</td><td>" + (r.enabled ? pill("on", "ok") : pill("off")) + "</td><td>" + (ro() ? "" : '<button type="button" class="btn ghost sm" data-rule="' + esc(r.scope) + '">Edit</button>') + "</td></tr>"; }).join("");
          var busy = d.busiest_clients_1h.map(function (c) { return '<tr><td class="mono">' + esc(c.client) + "</td><td>" + esc(c.scope) + '</td><td class="num">' + n0(c.hits) + "</td></tr>"; }).join("");
          $("#bpBody").innerHTML = '<section class="panel"><h2>Switch</h2>' + flagBar(d.flags, ["hd_risk"], { hd_risk: "Risk block in the line" }) + '<p class="hint">When on, a waiting-room join whose risk score reaches the block threshold is refused. Scores are always recorded.</p></section>' +
            '<section class="panel"><h2>Rate limits</h2><div class="tablewrap"><table><thead><tr>' + th("Rule") + th("What it limits") + th("Limit", "num") + th("State") + srTh() + "</tr></thead><tbody>" + rules + "</tbody></table></div></section>" +
            '<section class="panel"><h2>CAPTCHA provider and risk thresholds</h2><form id="bpForm" class="grid">' +
            fld("bpProv", "Provider (placeholder)", "select", s.captcha_provider, { options: [["none", "None"], ["turnstile", "Cloudflare Turnstile"], ["hcaptcha", "hCaptcha"], ["recaptcha", "reCAPTCHA"]], disabled: ro() }) +
            fld("bpFor", "Required for", "select", s.captcha_required_for, { options: [["none", "Nothing"], ["queue_join", "Joining the line"], ["checkout", "Checkout"], ["both", "Both"]], disabled: ro() }) +
            fld("bpSite", "Site key NAME (not the key)", "text", s.captcha_site_key_name || "", { hint: "a setting name such as TURNSTILE_SITE_KEY", disabled: ro() }) + fld("bpSec", "Secret NAME (not the secret)", "text", s.captcha_secret_name || "", { hint: "the secret itself lives outside the database", disabled: ro() }) +
            fld("bpCh", "Challenge at score", "number", s.risk_challenge, { attrs: ' min="1" max="100"', disabled: ro() }) + fld("bpBl", "Block at score", "number", s.risk_block, { attrs: ' min="1" max="100"', disabled: ro() }) +
            (ro() ? "" : '<div class="field wide"><button type="submit" class="btn" id="bpSave">Save</button></div>') + "</form></section>" +
            '<section class="panel"><h2>Risk score tester</h2><p class="hint">Try signals to see the score. Signals: ip_velocity, distinct_emails_ip_1h, failed_payments_1h, queue_joins_ip_active, qty_requested (numbers); no_user_agent, new_session, honeypot, disposable_email (true or false).</p>' +
            (ro() ? '<p class="muted">Admins only.</p>' : '<div class="field wide"><label for="bpSig">Signals (JSON)</label><textarea id="bpSig">{"honeypot": true, "ip_velocity": 25}</textarea></div><div class="btns"><button type="button" class="btn ghost" id="bpTry">Score it</button></div><pre id="bpOut" class="mono" role="status"></pre>') + "</section>" +
            '<section class="panel"><h2>Busiest clients, last hour</h2><p class="hint">Hashed identifiers only, so a person cannot be traced from this list.</p><div class="tablewrap"><table><thead><tr>' + th("Client ref") + th("Rule") + th("Hits", "num") + "</tr></thead><tbody>" + (busy || emptyRow(3, "No traffic recorded.")) + "</tbody></table></div>" +
            '<p class="hint">Risk scores in the last 24 hours: ' + n0(d.risk_24h.low) + " low, " + n0(d.risk_24h.challenge) + " challenge, " + n0(d.risk_24h.block) + " block.</p></section>" +
            '<section class="panel"><h2>Where each protection is enforced</h2><div class="tablewrap"><table><thead><tr>' + th("Point") + th("State") + th("Uses") + "</tr></thead><tbody>" +
            d.enforcement_points.map(function (p) { return "<tr><td>" + esc(p.point) + "</td><td>" + (/NOT wired/.test(p.state) ? pill("not wired", "warn") : pill("dormant")) + " " + esc(p.state) + "</td><td>" + esc(p.uses) + "</td></tr>"; }).join("") + "</tbody></table></div></section>";
          bindFlags($("#bpBody"), load);
          $$("[data-rule]", $("#bpBody")).forEach(function (b) { on(b, "click", function () {
            var r = data.rules.find(function (x) { return x.scope === b.dataset.rule; });
            return openDialog({ title: "Rate rule: " + r.scope, body: fld("rlWin", "Window (seconds, 10 to 86400)", "number", r.window_seconds, { required: true }) + fld("rlMax", "Allowed per window", "number", r.max_hits, { required: true, attrs: ' min="1"' }) + fld("rlOn", "Rule is on", "check", r.enabled),
              buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], collect: function (bd) { return { w: Number(v(bd, "rlWin")), m: Number(v(bd, "rlMax")), e: v(bd, "rlOn") }; } })
              .then(function (x) { if (!x) return; return r37("hd_admin_rate_rule_save", { p_app: APP, p_scope: r.scope, p_window_seconds: x.w, p_max_hits: x.m, p_enabled: x.e }).then(function () { toast("Saved"); return load(); }); });
          }); });
          on("bpForm", "submit", function () {
            return r37("hd_admin_protect_save", { p_app: APP, p: { captcha_provider: v($("#bpForm"), "bpProv"), captcha_required_for: v($("#bpForm"), "bpFor"), captcha_site_key_name: v($("#bpForm"), "bpSite"), captcha_secret_name: v($("#bpForm"), "bpSec"), risk_challenge: Number(v($("#bpForm"), "bpCh")), risk_block: Number(v($("#bpForm"), "bpBl")) } })
              .then(function () { toast("Saved"); return load(); });
          });
          on("bpTry", "click", function () {
            var sig; try { sig = JSON.parse($("#bpSig").value); } catch (e) { throw new Error("The signals are not valid JSON."); }
            return r37("hd_admin_risk_try", { p_app: APP, p_signals: sig }).then(function (r) { $("#bpOut").textContent = "Score " + r.score + " (" + r.level + ")\n" + (r.reasons || []).map(function (x) { return "  " + x.signal + " = " + x.value + " -> +" + x.points; }).join("\n"); });
          });
        }).catch(function (e) { $("#bpBody").innerHTML = errBlock(e); });
      }
      on("bpRefresh", "click", load);
      return load();
    });
  };

  // ===================================================================================== Payment plans
  VIEWS.hdplans = function () {
    return section(function () {
      main().innerHTML = '<div class="view">' + head("Payment plans", "Installment schedules and a ledger. Records only: no card is charged from here.", '<button type="button" class="btn ghost" id="ppRefresh">Refresh</button>') +
        '<div class="notice" role="note">Dormant and record-keeping only. Charging an installment automatically (Stripe off-session payments) needs counsel and finance review and Michael\'s approval; see docs/HIGH-DEMAND-CUTOVER.md. Marking an installment paid here only records that it was paid some other way.</div>' +
        '<section class="panel"><h2>Switch and totals</h2><div id="ppTop"></div></section>' +
        '<section class="panel"><h2>Due installments</h2><form id="ppDueForm" class="btns"><div class="field"><label for="ppFrom">From</label><input type="date" id="ppFrom"></div><div class="field"><label for="ppTo">To</label><input type="date" id="ppTo"></div><button type="button" class="btn ghost" id="ppDueGo">Show</button><button type="button" class="btn ghost" id="ppDueCsv">Download CSV</button></form><div id="ppDue"></div></section>' +
        '<section class="panel"><h2>Plans</h2><div class="btns"><div class="field"><label for="ppSt">Status</label><select id="ppSt"><option value="">All</option><option>active</option><option>defaulted</option><option>completed</option><option>cancelled</option></select></div>' + (ro() ? "" : '<button type="button" class="btn" id="ppNew">Set up a plan for an order</button>') + '</div><div id="ppList"></div></section>' +
        '<section class="panel"><h2>Templates</h2>' + (ro() ? "" : '<div class="btns"><button type="button" class="btn ghost" id="ppTplNew">New template</button></div>') + '<div id="ppTpl"></div></section></div>';
      var dueRows = [], tpls = [];
      function status(s) { return pill(s, s === "paid" || s === "completed" ? "ok" : s === "failed" || s === "defaulted" ? "warn" : ""); }
      function loadTop() {
        return r37("pp_admin_summary", { p_app: APP }).then(function (s) {
          $("#ppTop").innerHTML = flagBar(s.flags, ["hd_payment_plans"], { hd_payment_plans: "Payment plans" }) + '<div class="grid tiles">' + tile("Active", n0(s.plans.active), "") + tile("Defaulted", n0(s.plans.defaulted), "") + tile("Completed", n0(s.plans.completed), "") + tile("Cancelled", n0(s.plans.cancelled), "") +
            tile("Still to collect", money(s.money.scheduled_cents), "") + tile("Recorded paid", money(s.money.paid_cents), "") + tile("Overdue", money(s.money.overdue_cents), "") + "</div>";
          bindFlags($("#ppTop"), loadAll);
        });
      }
      function loadDue() {
        return r37("pp_admin_due_report", { p_app: APP, p_from: $("#ppFrom").value || null, p_to: $("#ppTo").value || null }).then(function (d) {
          dueRows = d.rows; var t = d.totals;
          $("#ppDue").innerHTML = '<p class="hint">' + n0(t.installments) + " installment(s), " + money(t.amount_cents) + " in total; overdue " + n0(t.overdue_count) + " (" + money(t.overdue_cents) + "); due today " + money(t.due_today_cents) + ".</p>" +
            '<div class="tablewrap"><table><thead><tr>' + th("Order") + th("Buyer") + th("Installment") + th("Due") + th("Days late", "num") + th("Amount", "num") + th("Late fee", "num") + th("Status") + "</tr></thead><tbody>" +
            (d.rows.map(function (r) { return '<tr><td class="mono">' + esc(r.order_code) + "</td><td>" + esc(r.buyer_name || "") + "<div class=\"muted\">" + esc(r.buyer_email || "") + "</div></td><td>" + (r.seq === 0 ? "Deposit" : "#" + r.seq) + "</td><td>" + esc(r.due_on) + '</td><td class="num">' + n0(r.days_overdue) + '</td><td class="num">' + money(r.amount_cents) + '</td><td class="num">' + money(r.late_fee_cents) + "</td><td>" + status(r.status) + "</td></tr>"; }).join("") || emptyRow(8, "Nothing due in this range.")) + "</tbody></table></div>";
        });
      }
      function loadList() {
        return r37("pp_admin_enrollments", { p_app: APP, p_status: $("#ppSt").value || null, p_limit: 200 }).then(function (rows) {
          $("#ppList").innerHTML = '<div class="tablewrap"><table><thead><tr>' + th("Order") + th("Buyer") + th("Template") + th("Status") + th("Total", "num") + th("Paid", "num") + th("Outstanding", "num") + th("Next due") + srTh() + "</tr></thead><tbody>" +
            (rows.map(function (e) { return '<tr><td class="mono">' + esc(e.order_code) + "</td><td>" + esc(e.buyer_name || "") + "<div class=\"muted\">" + esc(e.buyer_email || "") + "</div></td><td>" + esc(e.template || "") + "</td><td>" + status(e.status) + '</td><td class="num">' + money(e.total_cents) + '</td><td class="num">' + money(e.paid_cents) + '</td><td class="num">' + money(e.outstanding_cents) + "</td><td>" + esc(e.next_due || "") + '</td><td><button type="button" class="btn ghost sm" data-open="' + esc(e.id) + '">Open</button></td></tr>'; }).join("") || emptyRow(9, "No plans.")) + "</tbody></table></div>";
          $$("[data-open]", $("#ppList")).forEach(function (b) { on(b, "click", function () { return openPlan(rows.find(function (x) { return x.id === b.dataset.open; })); }); });
        });
      }
      function openPlan(e) {
        function body(e2) {
          return '<p>' + esc(e2.template || "") + " &middot; " + status(e2.status) + " &middot; total " + money(e2.total_cents) + '</p><div class="tablewrap"><table><thead><tr>' + th("#") + th("Due") + th("Amount", "num") + th("Late fee", "num") + th("Status") + th("Failed", "num") + srTh() + "</tr></thead><tbody>" +
            e2.installments.map(function (i) {
              var act = ro() || e2.status === "completed" || e2.status === "cancelled" ? "" :
                (i.status === "paid" ? esc(i.paid_ref || "") : (i.status === "skipped" ? '<button type="button" class="btn ghost sm" data-act="unskip" data-id="' + i.id + '">Unskip</button> ' : '<button type="button" class="btn ghost sm" data-act="skip" data-id="' + i.id + '">Skip</button> <button type="button" class="btn ghost sm" data-act="record_failed" data-id="' + i.id + '">Record failed</button> ') + (i.status !== "paid" ? '<button type="button" class="btn sm" data-act="mark_paid" data-id="' + i.id + '">Mark paid</button>' : ""));
              return "<tr><td>" + (i.seq === 0 ? "Deposit" : i.seq) + "</td><td>" + esc(i.due_on) + (i.clamped ? " " + pill("moved", "warn") : "") + '</td><td class="num">' + money(i.amount_cents) + '</td><td class="num">' + money(i.late_fee_cents) + "</td><td>" + status(i.status) + '</td><td class="num">' + n0(i.failed_attempts) + "</td><td>" + act + "</td></tr>";
            }).join("") + '</tbody></table></div><div id="plLedger" class="hint"></div>' + (ro() || e2.status === "completed" || e2.status === "cancelled" ? "" : '<div class="btns"><button type="button" class="btn danger" id="plCancel">Cancel this plan</button></div>');
        }
        openDialog({ title: "Plan for order " + e.order_code, wide: true, body: body(e), buttons: [{ label: "Close", value: "cancel", cls: "ghost" }],
          onOpen: function (root) { bindPlan(root, e); } });
        function reopen() { return r37("pp_admin_enrollments", { p_app: APP, p_limit: 1000 }).then(function (rows) { var f = rows.find(function (x) { return x.id === e.id; }); loadAll(); return openPlan(f); }); }   /* the one shared dialog was used by the sub-dialog, so open the plan again with fresh numbers */
        function bindPlan(root, e2) {
          r37("pp_admin_ledger", { p_enrollment_id: e2.id }).then(function (led) { var l = $("#plLedger", root); if (l) l.innerHTML = "<strong>Ledger</strong><br>" + led.map(function (x) { return esc(fmtDT(x.at)) + " - " + esc(x.kind) + (x.amount_cents != null ? " " + money(x.amount_cents) : "") + (x.note ? " - " + esc(x.note) : "") + (x.ref ? " (" + esc(x.ref) + ")" : ""); }).join("<br>"); });
          $$("[data-act]", root).forEach(function (b) { on(b, "click", function () {
            var act = b.dataset.act, id = Number(b.dataset.id);
            var ask = act === "mark_paid" ? openDialog({ title: "Mark installment paid", body: '<p class="hint">Records that it was paid. No card is charged by this.</p>' + fld("mpRef", "Reference (check number, receipt)", "text", "", { required: true }), buttons: [{ label: "Mark paid", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], collect: function (bd) { return { ref: v(bd, "mpRef"), note: null }; } })
              : confirmAction({ title: act === "skip" ? "Skip this installment?" : act === "unskip" ? "Put it back on the schedule?" : "Record a failed attempt?", message: act === "record_failed" ? "Records a failed collection attempt. After the grace days it adds the template's late fee once; after the maximum failures the plan is marked defaulted (nothing is done to the order)." : "A skipped installment is not on the due report until it is put back, and the plan cannot complete while it is skipped.", confirmLabel: "Confirm" }).then(function (r) { return r ? { ref: null, note: r } : null; });
            return ask.then(function (x) { if (!x) return; return r37("pp_admin_installment", { p_installment_id: id, p_action: act, p_ref: x.ref, p_note: x.note }).then(function () { toast("Recorded"); return reopen(); }); });
          }); });
          on($("#plCancel", root), "click", function () {
            return confirmAction({ title: "Cancel this plan?", message: "Remaining installments are cancelled. Anything already paid stays recorded and is NOT refunded by this.", danger: true, confirmLabel: "Cancel plan" })
              .then(function (reason) { if (!reason) return; return r37("pp_admin_cancel", { p_enrollment_id: e2.id, p_reason: reason }).then(function () { toast("Plan cancelled"); return reopen(); }); });
          });
        }
      }
      function loadTpl() {
        return r37("pp_admin_templates", { p_app: APP }).then(function (rows) {
          tpls = rows;
          $("#ppTpl").innerHTML = '<div class="tablewrap"><table><thead><tr>' + th("Name") + th("Deposit", "num") + th("Installments", "num") + th("Schedule") + th("Late rule") + th("State") + srTh() + "</tr></thead><tbody>" +
            (rows.map(function (t) { return "<tr><td>" + esc(t.name) + (t.event_id ? '<div class="muted">' + esc(evTitle(t.event_id)) + "</div>" : "") + '</td><td class="num">' + esc(t.deposit_pct) + '%</td><td class="num">' + n0(t.installments) + "</td><td>" + (t.schedule_mode === "interval" ? "every " + t.interval_days + " days, first after " + t.first_due_days : (t.offsets_days || []).join(", ") + " days before the event") + "</td><td>" + esc(t.grace_days) + " grace day(s), " + money(t.late_fee_cents) + (Number(t.late_fee_pct) ? " + " + t.late_fee_pct + "%" : "") + ", " + t.max_failed_attempts + " tries, then " + esc(t.on_final_failure) + "</td><td>" + (t.active ? pill("on", "ok") : pill("off")) + "</td><td>" + (ro() ? "" : '<button type="button" class="btn ghost sm" data-tpl="' + esc(t.id) + '">Edit</button>') + "</td></tr>"; }).join("") || emptyRow(7, "No templates yet.")) + "</tbody></table></div>";
          $$("[data-tpl]", $("#ppTpl")).forEach(function (b) { on(b, "click", function () { return editTpl(tpls.find(function (x) { return x.id === b.dataset.tpl; })); }); });
        });
      }
      function editTpl(t) {
        t = t || { name: "", active: true, deposit_pct: 25, installments: 3, schedule_mode: "interval", interval_days: 30, first_due_days: 30, offsets_days: [], grace_days: 3, late_fee_cents: 0, late_fee_pct: 0, max_failed_attempts: 3, on_final_failure: "notify_only", min_order_cents: 0, allow_early_payoff: true };
        return openDialog({ title: t.id ? "Edit plan template" : "New plan template", wide: true,
          body: '<div class="grid">' + fld("tpName", "Name", "text", t.name, { required: true, wide: true }) + fld("tpAct", "Template is on", "check", t.active) + fld("tpEv", "Only for this event (blank = any)", "select", t.event_id || "", { html: evOptions(t.event_id || "", "Any event") }) +
            fld("tpDep", "Deposit percent", "number", t.deposit_pct, { required: true, attrs: ' min="0" max="100" step="0.01"' }) + fld("tpN", "Installments after the deposit", "number", t.installments, { required: true, attrs: ' min="1" max="24"' }) +
            fld("tpMode", "Due dates", "select", t.schedule_mode, { options: [["interval", "Every N days from sign-up"], ["before_event", "Set days before the event"]] }) + fld("tpIv", "Days between installments", "number", t.interval_days, { attrs: ' min="1" max="365"' }) + fld("tpFirst", "Days to the first installment", "number", t.first_due_days, { attrs: ' min="0" max="365"' }) +
            fld("tpOffs", "Days before the event, one per installment (for example 90, 60, 30)", "text", (t.offsets_days || []).join(", "), { wide: true }) + fld("tpLast", "No installment later than this many days before the event (blank = none)", "number", t.last_due_days_before == null ? "" : t.last_due_days_before, { attrs: ' min="0" max="365"' }) +
            fld("tpMin", "Order total at least (cents)", "number", t.min_order_cents, { attrs: ' min="0"' }) + fld("tpMax", "Order total at most (cents, blank = no limit)", "number", t.max_order_cents == null ? "" : t.max_order_cents, { attrs: ' min="1"' }) +
            fld("tpGr", "Grace days before a late fee", "number", t.grace_days, { attrs: ' min="0" max="60"' }) + fld("tpLf", "Late fee (cents)", "number", t.late_fee_cents, { attrs: ' min="0"' }) + fld("tpLp", "Late fee percent of the installment", "number", t.late_fee_pct, { attrs: ' min="0" max="100" step="0.01"' }) +
            fld("tpMf", "Failed tries before the plan is marked defaulted", "number", t.max_failed_attempts, { attrs: ' min="1" max="10"' }) + fld("tpFin", "Rule on final failure (recorded only)", "select", t.on_final_failure, { options: [["notify_only", "Notify only"], ["hold_tickets", "Hold tickets"], ["cancel_order", "Cancel order"]] }) +
            fld("tpEarly", "Early payoff allowed", "check", t.allow_early_payoff) + fld("tpNotes", "Notes", "textarea", t.notes || "", { wide: true }) +
            '<div class="field wide"><label for="tpPrev">Preview on an order total (cents)</label><div class="btns"><input type="number" id="tpPrev" value="100001" min="1"> <button type="button" class="btn ghost sm" id="tpPrevGo">Preview</button></div><div id="tpPrevOut" class="hint" role="status"></div></div></div>',
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          onOpen: function (b) { on($("#tpPrevGo", b), "click", function () { var p = collect(b); return r37("pp_preview", { p_app: APP, p_total_cents: Number($("#tpPrev", b).value), p_template: p, p_event_id: p.event_id || null, p_start: null }).then(function (r) {
            $("#tpPrevOut", b).innerHTML = r.rows.map(function (x) { return (x.seq === 0 ? "Deposit" : "#" + x.seq) + " " + esc(x.due_on) + " " + money(x.amount_cents) + (x.clamped ? " (moved)" : ""); }).join("<br>") + "<br><strong>Total " + money(r.sum_cents) + "</strong>"; }).catch(function (e) { $("#tpPrevOut", b).textContent = e.message; }); }); },
          collect: collect }).then(function (p) { if (!p) return; if (t.id) p.id = t.id; return r37("pp_admin_template_save", { p_app: APP, p: p }).then(function () { toast("Template saved"); return loadTpl(); }); });
        function collect(b) {
          return { name: v(b, "tpName"), active: v(b, "tpAct"), event_id: v(b, "tpEv") || "", deposit_pct: Number(v(b, "tpDep")), installments: Number(v(b, "tpN")), schedule_mode: v(b, "tpMode"), interval_days: Number(v(b, "tpIv")), first_due_days: Number(v(b, "tpFirst")),
            offsets_days: v(b, "tpOffs") ? v(b, "tpOffs").split(/[ ,]+/).filter(Boolean).map(Number) : [], last_due_days_before: numOrNull(v(b, "tpLast")), min_order_cents: Number(v(b, "tpMin") || 0), max_order_cents: numOrNull(v(b, "tpMax")),
            grace_days: Number(v(b, "tpGr")), late_fee_cents: Number(v(b, "tpLf") || 0), late_fee_pct: Number(v(b, "tpLp") || 0), max_failed_attempts: Number(v(b, "tpMf")), on_final_failure: v(b, "tpFin"), allow_early_payoff: v(b, "tpEarly"), notes: v(b, "tpNotes") };
        }
      }
      function loadAll() { return Promise.all([loadTop(), loadDue(), loadList(), loadTpl()]).catch(function (e) { $("#ppTop").innerHTML = errBlock(e); }); }
      on("ppRefresh", "click", loadAll); on("ppDueGo", "click", loadDue); on("ppSt", "change", loadList); on("ppTplNew", "click", function () { return editTpl(null); });
      on("ppDueCsv", "click", function () { return loadDue().then(function () { download("payment-plan-due.csv", toCSV(["order_code", "buyer_name", "buyer_email", "seq", "due_on", "days_overdue", "amount_cents", "late_fee_cents", "status"].map(function (k) { return [k, k]; }), dueRows)); }); });
      on("ppNew", "click", function () {
        return openDialog({ title: "Set up a plan for an order", body: '<p class="hint">Records a schedule only. The order and its payment are not changed.</p>' + fld("enOrd", "Order code or order id", "text", "", { required: true, hint: "the 8-character code from the Orders page works" }) +
          fld("enTpl", "Template", "select", "", { html: tpls.filter(function (t) { return t.active; }).map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.name) + "</option>"; }).join("") }) + '<div class="field"><label for="enR">Reason (saved in the audit log)</label><textarea id="enR" required minlength="3"></textarea></div>',
          buttons: [{ label: "Set up plan", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], validate: function (b) { if (v(b, "enR").length < 3) return "Enter a reason."; }, collect: function (b) { return { o: v(b, "enOrd"), t: v(b, "enTpl"), r: v(b, "enR") }; } })
          .then(function (x) {
            if (!x) return;
            var look = /^[0-9a-f-]{36}$/i.test(x.o) ? Promise.resolve(x.o) : A.rpc("tix", "admin_orders_search", { p_app: APP, p_f: { q: x.o }, p_limit: 5, p_offset: 0 }).then(function (r) { var hit = (r.rows || r.orders || []).find(function (o) { return String(o.id || o.order_id || "").toLowerCase().indexOf(x.o.toLowerCase()) === 0; }); if (!hit) throw new Error("No order found for that code."); return hit.id || hit.order_id; });
            return look.then(function (oid) { return r37("pp_admin_enroll", { p_app: APP, p_order_id: oid, p_template_id: x.t, p_reason: x.r }); }).then(function (r) { toast("Plan recorded (" + r.rows.length + " installments)"); return loadAll(); });
          });
      });
      return loadAll();
    });
  };

  // ===================================================================================== Exchanges and forwarding
  VIEWS.hdexchange = function () {
    return section(function () {
      var evSel = "";
      main().innerHTML = '<div class="view">' + head("Exchanges and forwarding", "Guest exchange requests for approval, and the rules for exchanging and forwarding tickets.", '<button type="button" class="btn ghost" id="gxRefresh">Refresh</button>') +
        '<div class="notice" role="note">Guests only ask. Nothing moves until an admin approves, and approval uses the existing exchange tool: tickets are reissued and the price difference is recorded for you to settle by hand. No card is charged or refunded here. Forwarding rules are stored as data; the forward button is not connected to them yet.</div>' +
        '<section class="panel"><h2>Switches</h2><div id="gxTop"></div></section><section class="panel"><h2>Requests</h2><div class="btns"><div class="field"><label for="gxSt">Status</label><select id="gxSt"><option value="requested">Waiting for approval</option><option value="">All</option><option>completed</option><option>declined</option><option>cancelled</option></select></div></div><div id="gxReq"></div></section>' +
        '<section class="panel"><h2>Rules</h2><div class="btns"><div class="field"><label for="gxEv">Applies to</label><select id="gxEv"><option value="">Organization default</option>' + evOptions("") + '</select></div></div><div id="gxRules"></div></section></div>';
      function loadTop() { return r37("gx_admin_summary", { p_app: APP }).then(function (s) { $("#gxTop").innerHTML = flagBar(s.flags, ["hd_exchange", "hd_forwarding"], { hd_exchange: "Guest exchange", hd_forwarding: "Forwarding rules" }) + '<div class="grid tiles">' + tile("Waiting", n0(s.requests.requested), "") + tile("Completed", n0(s.requests.completed), "") + tile("Declined", n0(s.requests.declined), "") + tile("Cancelled by guest", n0(s.requests.cancelled), "") + "</div>"; bindFlags($("#gxTop"), loadAll); }); }
      function loadReq() {
        return r37("gx_admin_requests", { p_app: APP, p_status: $("#gxSt").value || null, p_limit: 200 }).then(function (rows) {
          $("#gxReq").innerHTML = '<div class="tablewrap"><table><thead><tr>' + th("Asked") + th("Order") + th("Buyer") + th("Tickets") + th("Move to") + th("Price difference", "num") + th("Fee", "num") + th("Status") + srTh() + "</tr></thead><tbody>" +
            (rows.map(function (r) { return "<tr><td>" + esc(fmtDT(r.requested_at)) + '</td><td class="mono">' + esc(r.order_code) + "</td><td>" + esc(r.buyer_name || "") + "<div class=\"muted\">" + esc(r.buyer_email || "") + "</div></td><td>" + n0(r.tickets) + "<div class=\"muted\">" + esc((r.serials || []).join(", ")) + "</div></td><td>" + esc(r.to_type) + "<div class=\"muted\">" + esc(r.to_event) + "</div>" + (r.guest_note ? '<div class="muted">"' + esc(r.guest_note) + '"</div>' : "") + '</td><td class="num">' + money(r.diff_cents) + '</td><td class="num">' + money(r.fee_cents) + "</td><td>" + pill(r.status, r.status === "completed" ? "ok" : "") + "</td><td>" + (!ro() && r.status === "requested" ? '<button type="button" class="btn sm" data-ap="' + esc(r.id) + '">Approve</button> <button type="button" class="btn ghost sm" data-dec="' + esc(r.id) + '">Decline</button>' : esc(r.decision_note || "")) + "</td></tr>"; }).join("") || emptyRow(9, "No requests.")) + "</tbody></table></div>";
          $$("[data-ap]", $("#gxReq")).forEach(function (b) { on(b, "click", function () {
            return confirmAction({ title: "Approve this exchange?", message: "The tickets are reissued on the new type and the price difference and fee are recorded as amounts the guest owes (or a refund due). No card is charged or refunded; settle those by hand.", confirmLabel: "Approve", reasonLabel: "Note (saved in the audit log)" })
              .then(function (note) { if (!note) return; return r37("gx_admin_decide", { p_request_id: b.dataset.ap, p_action: "approve", p_note: note, p_accept_new_price: false }).then(function () { toast("Exchange approved"); return loadAll(); }); });
          }); });
          $$("[data-dec]", $("#gxReq")).forEach(function (b) { on(b, "click", function () {
            return confirmAction({ title: "Decline this request?", message: "The guest is not charged and their tickets stay as they are.", danger: true, confirmLabel: "Decline", reasonLabel: "Reason shown to staff (required)" })
              .then(function (note) { if (!note) return; return r37("gx_admin_decide", { p_request_id: b.dataset.dec, p_action: "decline", p_note: note, p_accept_new_price: false }).then(function () { toast("Declined"); return loadAll(); }); });
          }); });
        });
      }
      function loadRules() {
        evSel = $("#gxEv").value;
        return r37("gx_admin_settings", { p_app: APP, p_event_id: evSel || null }).then(function (r) {
          var e = r.effective, own = !!r.own;
          var types = ((A.cat() || {}).types || []).filter(function (t) { return !evSel || t.event_id === evSel; });
          $("#gxRules").innerHTML = '<p class="hint">' + (own ? "These rules are saved for this " + (evSel ? "event." : "organization default.") : "Showing the " + esc(e.source) + " rules. Saving creates rules of their own for this " + (evSel ? "event" : "organization default") + ".") + "</p>" +
            '<form id="gxForm" class="grid">' + fld("gxEx", "Guests may ask to exchange tickets", "check", e.exchange_allowed, { disabled: ro() }) + fld("gxDl", "Exchange deadline (hours before the event, blank = until it starts)", "number", e.exchange_deadline_hours == null ? "" : e.exchange_deadline_hours, { attrs: ' min="0" max="8760"', disabled: ro() }) +
            fld("gxFee", "Fee per ticket (cents)", "number", e.exchange_fee_cents, { attrs: ' min="0"', disabled: ro() }) + fld("gxDiff", "Price difference", "select", e.diff_handling, { options: [["even_only", "Even exchanges only"], ["upgrade_only", "Upgrades only (guest pays the difference)"], ["upgrade_refund_downgrade", "Upgrades paid, downgrades refunded"], ["upgrade_keep_downgrade", "Upgrades paid, downgrades get no refund"]], disabled: ro() }) +
            fld("gxMax", "Exchanges per order", "number", e.max_exchanges_per_order, { attrs: ' min="1" max="20"', disabled: ro() }) + fld("gxOther", "May move to another event", "check", e.allow_other_event, { disabled: ro() }) +
            '<div class="field wide"><label for="gxTypes">Allowed new ticket types (none selected = any type of the same event)</label><select id="gxTypes" multiple size="5"' + (ro() ? " disabled" : "") + ">" + types.map(function (t) { return '<option value="' + esc(t.id) + '"' + ((e.allowed_target_type_ids || []).indexOf(t.id) >= 0 ? " selected" : "") + ">" + esc(t.name) + "</option>"; }).join("") + "</select></div>" +
            fld("gxIns", "Instructions shown to the guest", "textarea", e.instructions || "", { wide: true, disabled: ro() }) +
            fld("gxFw", "Guests may forward tickets (rules only)", "check", e.forward_allowed, { disabled: ro() }) + fld("gxFdl", "Forwarding deadline (hours before the event)", "number", e.forward_deadline_hours == null ? "" : e.forward_deadline_hours, { attrs: ' min="0" max="8760"', disabled: ro() }) +
            fld("gxFmax", "Forwards per ticket", "number", e.forward_max_per_ticket, { attrs: ' min="0" max="20"', disabled: ro() }) + fld("gxFany", "May forward to any email", "check", e.forward_any_email, { disabled: ro() }) +
            fld("gxFdom", "If not any email: allowed domains (comma separated)", "text", (e.forward_domain_allowlist || []).join(", "), { wide: true, disabled: ro() }) + (ro() ? "" : '<div class="field wide"><button type="submit" class="btn">Save rules</button></div>') + "</form>";
          on("gxForm", "submit", function () {
            var f = $("#gxForm");
            return r37("gx_admin_settings_save", { p_app: APP, p_event_id: evSel || null, p: { exchange_allowed: v(f, "gxEx"), exchange_deadline_hours: numOrNull(v(f, "gxDl")), exchange_fee_cents: Number(v(f, "gxFee") || 0), diff_handling: v(f, "gxDiff"), max_exchanges_per_order: Number(v(f, "gxMax")), allow_other_event: v(f, "gxOther"),
              allowed_target_type_ids: Array.prototype.map.call($("#gxTypes").selectedOptions, function (o) { return o.value; }), instructions: v(f, "gxIns"), forward_allowed: v(f, "gxFw"), forward_deadline_hours: numOrNull(v(f, "gxFdl")), forward_max_per_ticket: Number(v(f, "gxFmax")), forward_any_email: v(f, "gxFany"),
              forward_domain_allowlist: v(f, "gxFdom") ? v(f, "gxFdom").split(/[ ,]+/).filter(Boolean) : [] } }).then(function () { toast("Rules saved"); return loadRules(); });
          });
        });
      }
      function loadAll() { return Promise.all([loadTop(), loadReq(), loadRules()]).catch(function (e) { $("#gxTop").innerHTML = errBlock(e); }); }
      on("gxRefresh", "click", loadAll); on("gxSt", "change", loadReq); on("gxEv", "change", loadRules);
      return loadAll();
    });
  };
})();
