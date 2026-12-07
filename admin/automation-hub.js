/* Concours hub: Email automation (2026-11-24). First draft for human review.
   Back end: backend/39-email-automation.sql. Loaded after admin.js, which hands over its helpers as window.ADM.
   Rules (all OFF by default), a master switch, counts per rule, a "Run dry run now" button that shows what WOULD be queued, and run history.
   Admins change rules and run the dry run; every other reader sees the rules, counts and history read-only (the database decides, this page only lays it out).
   NOTHING HERE SENDS EMAIL: a rule only queues a message in the outbox, and the outbox provider is switched off until Michael chooses one (docs/EMAIL-AUTOMATION.md). */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, n0 = A.n0, fmtDT = A.fmtDT, toast = A.toast, openDialog = A.openDialog, confirmAction = A.confirmAction,
    fld = A.fld, v = A.v, on = A.on, pill = A.pill, emptyRow = A.emptyRow, errBlock = A.errBlock, main = function () { return A.main(); };
  var NOT_ON39 = "Not switched on yet - needs backend/39-email-automation.sql applied.";
  function rpc39(fn, args) { return A.rpc("tix", fn, args).catch(function (e) { if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON39); n.notOn = true; throw n; } throw e; }); }
  var KIND_HELP = {
    order_paid: "Fills in a confirmation the order trigger missed (same dedupe key, never a second copy).",
    comp_issued: "Fills in a comp notice the trigger missed.",
    refund_done: "Fills in a refund notice the trigger missed.",
    transfer_received: "Tells the new holder when tickets are transferred to them.",
    day_before_event: "Reminds holders of live tickets the day before, at the send time (event time zone).",
    day_after_event: "Thanks holders the day after the event, at the send time.",
    presale_opens_soon: "Marketing mail to the event waitlist shortly before a presale opens. Needs marketing consent.",
    low_tickets_threshold: "Staff-only alert when availability falls to the low-ticket threshold. Once per crossing.",
    event_staff_recap: "Staff recap numbers after the event. Active staff only.",
    support_request: "Alerts the support mailbox (a staff address or allow-listed domain) about a new Contact support request."
  };
  var DAY_KINDS = { day_before_event: 1, day_after_event: 1, event_staff_recap: 1 };
  var LIST_KINDS = { low_tickets_threshold: 1, event_staff_recap: 1, support_request: 1 };
  var COUNT_LABEL = { queued: "Queued", sent: "Sent", dryrun: "Dry run", suppressed: "Suppressed", failed: "Failed", cancelled: "Cancelled", expired: "Expired", sending: "Sending" };
  var DRY_LABEL = { would_queue: ["Would queue", "ok"], duplicate: ["Already queued", ""], suppressed: ["Suppressed", "warn"] };
  function timeLabel(t) { var p = String(t || "09:00").split(":"), h = Number(p[0]), ap = h >= 12 ? "PM" : "AM"; return ((h % 12) || 12) + ":" + p[1] + " " + ap; }
  function countsText(c) {
    var keys = Object.keys(c || {}); if (!keys.length) return '<span class="muted">none yet</span>';
    return keys.map(function (k) { return esc((COUNT_LABEL[k] || k) + " " + n0(c[k])); }).join(", ");
  }
  function hasErr(x) { return x && x.error; }

  VIEWS.automation = function () {
    var RO = !!(A.isRO && A.isRO());
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Email automation</h1><div class="muted">Rules that queue emails by themselves. They only queue: nothing is sent until a provider is chosen.</div></div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="eaRefresh">Refresh</button>' + (RO ? "" : '<button type="button" class="btn primary" id="eaDry">Run dry run now</button>') + '</div></div>' +
      '<div id="eaBanner"></div>' +
      '<section class="panel" aria-labelledby="eaRT"><h2 id="eaRT">Rules</h2><div id="eaRules"><p class="muted">Loading...</p></div></section>' +
      '<section class="panel" aria-labelledby="eaHT"><h2 id="eaHT">History</h2><p class="hint">Each pass of the runner, with counts only (no addresses).</p><div id="eaHist"></div></section></div>';
    var state = { d: null };
    function banner() {
      var d = state.d, prov = d.provider || "disabled", h = "";
      if (prov === "disabled") h += '<div class="notice" role="status"><b>Email provider: DISABLED.</b> Nothing is sent. Messages that rules queue wait in the Email outbox and expire after ' + n0(d.expire_hours || 72) + ' hours unsent.</div>';
      else if (prov === "dryrun") h += '<div class="notice" role="status"><b>Email provider: DRY RUN.</b> Messages are rendered and stored, nothing is sent.</div>';
      else h += '<div class="notice warn" role="status"><b>Email provider: ' + esc(String(prov).toUpperCase()) + '.</b> Messages queued by a rule can be sent as soon as the sender runs.</div>';
      h += '<div class="notice' + (d.master_enabled ? " warn" : "") + '" role="status">' + (d.master_enabled ? "<b>Automation is ON.</b> Rules that are switched on queue messages when the runner is scheduled." : "<b>Automation is OFF.</b> The runner does nothing, whatever the rules below say.") +
        " " + (d.last_run_at ? "Last live pass: " + esc(fmtDT(d.last_run_at)) + (d.last_run_summary ? " (" + n0(d.last_run_summary.queued || 0) + " queued)" : "") + "." : "No live pass has run yet; nothing calls the runner automatically (docs/EMAIL-AUTOMATION.md).") +
        (RO ? "" : ' <button type="button" class="btn ghost sm" id="eaMaster">' + (d.master_enabled ? "Pause automation" : "Turn automation on") + "</button>") + "</div>";
      $("#eaBanner").innerHTML = h;
      on("eaMaster", "click", function () {
        var turnOn = !d.master_enabled;
        var go = turnOn ? confirmAction({ title: "Turn automation on?", reason: false, confirmLabel: "Turn on", message: "Rules that are switched on will queue messages whenever the runner is scheduled. With the provider " + esc(prov) + ", " + (prov === "disabled" || prov === "dryrun" ? "nothing is sent." : "<b>queued messages can be sent</b>.") }) : Promise.resolve(true);
        return go.then(function (ok) { if (ok) return rpc39("admin_email_automation_master", { p_app: APP, p_enabled: turnOn }).then(function () { toast(turnOn ? "Automation on" : "Automation paused"); return load(); }); });
      });
    }
    function drawRules() {
      var rules = state.d.rules || [];
      $("#eaRules").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Rule</th><th scope="col">Who gets it</th><th scope="col">When</th><th scope="col">Messages so far</th><th scope="col">On</th><th scope="col"></th></tr></thead><tbody>' +
        (rules.length ? rules.map(function (r) {
          var when = DAY_KINDS[r.kind] ? "At " + timeLabel(r.send_time) + " (event time)" : (r.delay_minutes ? "After " + n0(r.delay_minutes) + " min" : "As soon as found");
          var rec = (r.recipients || []).length ? '<div class="muted">To: ' + esc(r.recipients.join(", ")) + "</div>" : "";
          return '<tr data-rid="' + esc(r.id) + '"><td><b>' + esc(r.name) + '</b><div class="muted">' + esc(KIND_HELP[r.kind] || "") + '</div><div class="muted">Template: ' + esc(r.template_key) + (r.category === "marketing" ? " - marketing" : "") + "</div></td>" +
            "<td>" + esc(r.audience) + rec + "</td><td>" + esc(when) + "</td><td>" + countsText(r.counts) + "</td><td>" +
            (RO ? pill(r.enabled ? "On" : "Off", r.enabled ? "ok" : "") : '<label class="check"><input type="checkbox" class="eaToggle" data-rid="' + esc(r.id) + '"' + (r.enabled ? " checked" : "") + ' aria-label="' + esc(r.name) + ' on"> ' + (r.enabled ? "On" : "Off") + "</label>") + "</td><td>" +
            (RO ? "" : '<button type="button" class="btn ghost sm" data-ea-edit="' + esc(r.id) + '">Edit</button>') + "</td></tr>";
        }).join("") : emptyRow(6, "No rules found.")) + "</tbody></table></div>";
      $$(".eaToggle").forEach(function (cb) {
        on(cb, "change", function () {
          var r = rules.find(function (x) { return x.id === cb.dataset.rid; }), want = cb.checked;
          var go = want ? confirmAction({ title: "Turn on \"" + r.name + "\"?", reason: false, confirmLabel: "Turn on", message: "When the runner passes and automation is on, this rule queues messages. " + (r.category === "marketing" ? "It is marketing mail, so only people with consent are queued. " : "") + "Nothing is sent while the provider is " + esc(state.d.provider) + "." }) : Promise.resolve(true);
          return go.then(function (ok) {
            if (!ok) { cb.checked = !want; return; }
            return rpc39("admin_email_automation_rule_save", { p_app: APP, p_id: r.id, p: { enabled: want } }).then(function () { toast(want ? "Rule on" : "Rule off"); return load(); }).catch(function (e) { cb.checked = !want; toast(e.message); });
          });
        });
      });
      $$("[data-ea-edit]").forEach(function (b) { on(b, "click", function () { return edit(rules.find(function (x) { return x.id === b.dataset.eaEdit; })); }); });
    }
    function edit(r) {
      var p = r.params || {};
      var body = '<p class="hint">' + esc(KIND_HELP[r.kind] || "") + "</p>" +
        fld("eaDelay", "Wait before queueing (minutes)", "number", r.delay_minutes || 0, { attrs: ' min="0" max="10080"' }) +
        (DAY_KINDS[r.kind] ? fld("eaTime", "Send time (event time zone)", "time", String(r.send_time || "09:00").slice(0, 5)) : "") +
        (LIST_KINDS[r.kind] ? fld("eaRecips", "Recipients (one per line)", "textarea", (r.recipients || []).join("\n"), { wide: true, attrs: ' rows="3"', hint: r.kind === "support_request" ? "Staff addresses or an allow-listed domain. Empty = the support address from Brand settings." : r.kind === "event_staff_recap" ? "Active staff only. Empty = every active admin." : "Active staff only. Empty = the recipients set for the event's low-ticket alert." }) : "") +
        (r.kind === "day_after_event" ? fld("eaFeed", "Feedback link (https, optional)", "text", p.feedback_link || "", { wide: true, hint: "Empty = the message says to reply to it" }) : "") +
        (r.kind === "presale_opens_soon" ? fld("eaTix", "Ticket link (https, optional)", "text", p.ticket_link || "", { wide: true }) + fld("eaLead", "Hours before the presale opens", "number", p.lead_hours || 24, { attrs: ' min="1" max="720"' }) : "") +
        ((r.kind === "day_after_event" || r.kind === "event_staff_recap") ? fld("eaGrace", "Catch-up days if a pass was missed", "number", p.grace_days == null ? 1 : p.grace_days, { attrs: ' min="0" max="14"' }) : "") +
        (/^(order_paid|comp_issued|refund_done|transfer_received|support_request)$/.test(r.kind) ? fld("eaLook", "Look back (hours)", "number", p.lookback_hours || 48, { attrs: ' min="1" max="720"' }) : "");
      return openDialog({ title: "Edit rule: " + r.name, wide: true, body: '<div class="form">' + body + "</div>", buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
        collect: function (root) {
          var q = { delay_minutes: Number(v(root, "eaDelay") || 0) }, pr = {};
          if ($("#eaTime", root)) q.send_time = v(root, "eaTime") || r.send_time;
          if ($("#eaRecips", root)) q.recipients = v(root, "eaRecips").split(/[\s,;]+/).filter(Boolean);
          if ($("#eaFeed", root)) pr.feedback_link = v(root, "eaFeed");
          if ($("#eaTix", root)) pr.ticket_link = v(root, "eaTix");
          if ($("#eaLead", root)) pr.lead_hours = Number(v(root, "eaLead"));
          if ($("#eaGrace", root)) pr.grace_days = Number(v(root, "eaGrace"));
          if ($("#eaLook", root)) pr.lookback_hours = Number(v(root, "eaLook"));
          if (Object.keys(pr).length) q.params = pr;
          return q;
        } }).then(function (q) {
        if (!q) return;
        return rpc39("admin_email_automation_rule_save", { p_app: APP, p_id: r.id, p: q }).then(function () { toast("Rule saved"); return load(); }).catch(function (e) { toast(e.message); });
      });
    }
    function drawHist() {
      var hs = state.d.history || [];
      $("#eaHist").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">When</th><th scope="col">Kind</th><th scope="col" class="num">Queued</th><th scope="col">Per rule</th></tr></thead><tbody>' +
        (hs.length ? hs.map(function (h) {
          var s = h.summary || {}, rs = (s.rules || []).filter(function (x) { return (x.candidates || 0) > 0 || x.error; });
          var tot = s.total || 0;
          return "<tr><td>" + esc(fmtDT(h.started_at)) + "</td><td>" + pill(h.dry ? "Dry run" : "Live", h.dry ? "" : "ok") + '</td><td class="num">' + n0(tot) + "</td><td>" +
            (rs.length ? rs.map(function (x) { return esc(x.kind + ": " + n0(x.would_queue != null ? x.would_queue : x.queued || 0) + (x.error ? " (error)" : "")); }).join("; ") : '<span class="muted">nothing due</span>') + "</td></tr>";
        }).join("") : emptyRow(4, "Nothing has run yet.")) + "</tbody></table></div>";
    }
    function dry() {
      return rpc39("admin_email_automation_dry_run", { p_app: APP }).then(function (r) {
        var items = r.items || [];
        var tbl = '<div class="tablewrap" style="max-height:260px"><table id="eaDryTable"><thead><tr><th scope="col">Rule</th><th scope="col">To</th><th scope="col">Template</th><th scope="col">Result</th></tr></thead><tbody>' +
          (items.length ? items.map(function (i) { var st = DRY_LABEL[i.status] || [i.status, ""]; return "<tr><td>" + esc(i.rule) + "</td><td>" + esc(i.to) + "</td><td>" + esc(i.template) + "</td><td>" + pill(st[0], st[1]) + "</td></tr>"; }).join("") : emptyRow(4, "Nothing is due right now.")) + "</tbody></table></div>";
        var sum = '<ul>' + (r.rules || []).map(function (x) {
          return "<li><b>" + esc(x.name) + "</b> (" + (x.enabled ? "on" : "off") + "): " + (x.error ? '<span class="err">' + esc(x.error) + "</span>" : n0(x.would_queue) + " would be queued, " + n0(x.duplicates) + " already queued, " + n0(x.suppressed) + " suppressed") + "</li>";
        }).join("") + "</ul>";
        return openDialog({ title: "Dry run: what would be queued", wide: true, body: '<div class="notice" role="status"><b>Dry run only.</b> Nothing was queued or sent, and no rule state changed. Rules that are OFF are shown too. <b>' + n0(r.would_queue || 0) + "</b> message(s) would be queued now.</div>" + sum + tbl,
          buttons: [{ label: "Close", value: "cancel", cls: "ghost" }] }).then(function () { return load(); });
      });
    }
    function load() {
      return rpc39("admin_email_automation", { p_app: APP }).then(function (d) { state.d = d; banner(); drawRules(); drawHist(); })
        .catch(function (e) { $("#eaBanner").innerHTML = ""; $("#eaRules").innerHTML = e.notOn ? '<div class="notice" role="status">' + esc(e.message) + "</div>" : errBlock(e); $("#eaHist").innerHTML = ""; });
    }
    on("eaRefresh", "click", load);
    on("eaDry", "click", function () { return dry().catch(function (e) { toast(e.message); }); });
    return load();
  };
})();
