/* Concours hub: Report schedules (2026-11-24). First draft for human review.
   Back end: backend/34-report-schedules.sql. Loaded after admin.js, which hands over its helpers as window.ADM.
   Admins create, edit, pause, preview and delete schedules; every other reader sees the list, history and stored copies read-only (the database
   decides, this page only lays it out). NOTHING HERE SENDS EMAIL: a due run only stores a copy of the report and queues a message in the outbox,
   and the outbox provider is switched off until Michael chooses one (docs/REPORT-SCHEDULING.md). */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, n0 = A.n0, fmtDT = A.fmtDT, toast = A.toast, openDialog = A.openDialog, confirmAction = A.confirmAction,
    fld = A.fld, v = A.v, on = A.on, pill = A.pill, emptyRow = A.emptyRow, errBlock = A.errBlock, download = A.download,
    main = function () { return A.main(); };
  var NOT_ON34 = "Not switched on yet - needs backend/34-report-schedules.sql applied.";
  function rpc34(fn, args) { return A.rpc("tix", fn, args).catch(function (e) { if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON34); n.notOn = true; throw n; } throw e; }); }
  var DOW = [["1", "Monday"], ["2", "Tuesday"], ["3", "Wednesday"], ["4", "Thursday"], ["5", "Friday"], ["6", "Saturday"], ["7", "Sunday"]];
  var RANGES = [["none", "Dates as saved (fixed)"], ["yesterday", "Yesterday"], ["last_7_days", "Last 7 days"], ["last_30_days", "Last 30 days"], ["last_week", "Last week (Mon to Sun)"],
    ["month_to_date", "Month to date"], ["last_month", "Last month"], ["year_to_date", "Year to date"]];
  var FREQ = [["daily", "Every day"], ["weekly", "Every week"], ["monthly", "Every month"], ["one_time", "One time"]];
  var STATUS = { active: ["Active", "ok"], paused: ["Paused", "warn"], done: ["Done", ""], error: ["Stopped after errors", "bad"] };
  var RUN_STATUS = { ok: ["Queued", "ok"], failed: ["Failed", "bad"], skipped: ["Skipped", "warn"], running: ["Running", "warn"] };
  var CH = [["", "All channels"], ["web", "Web"], ["app", "App"], ["door", "Box office"], ["kiosk", "Kiosk"], ["admin", "Admin entered"], ["comp", "Comp"]];
  function timeLabel(t) { var p = String(t || "07:00").split(":"), h = Number(p[0]), ap = h >= 12 ? "PM" : "AM"; return ((h % 12) || 12) + ":" + p[1] + " " + ap; }
  function when(s) {
    var t = timeLabel(s.send_time) + " Eastern";
    if (s.frequency === "daily") return "Every day at " + t;
    if (s.frequency === "weekly") return "Every " + (DOW[(s.dow || 1) - 1] || ["", "?"])[1] + " at " + t;
    if (s.frequency === "monthly") return "Day " + s.dom + " of each month at " + t + (s.dom > 28 ? " (last day if shorter)" : "");
    return "Once on " + s.run_on + " at " + t;
  }
  function rangeLabel(s) { return (RANGES.find(function (r) { return r[0] === s.date_range; }) || ["", s.date_range])[1]; }
  function reportTitle(cat, key) { var c = (cat || []).find(function (x) { return x.key === key; }); return c ? c.title : key; }
  function opts(list, sel) { return list.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(sel) ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join(""); }
  function reportOptions(cat, sel) {
    var groups = {}; (cat || []).forEach(function (c) { (groups[c.group || "Other"] = groups[c.group || "Other"] || []).push(c); });
    return Object.keys(groups).map(function (g) {
      return '<optgroup label="' + esc(g) + '">' + groups[g].map(function (c) { return '<option value="' + esc(c.key) + '"' + (c.key === sel ? " selected" : "") + ">" + esc(c.title + (c.pii ? " (personal details)" : "")) + "</option>"; }).join("") + "</optgroup>";
    }).join("");
  }
  function eventOptions(sel) {
    var evs = ((A.cat() || {}).events || []);
    return '<option value="">All events</option>' + evs.map(function (e) { return '<option value="' + esc(e.id) + '"' + (e.id === sel ? " selected" : "") + ">" + esc(e.title) + "</option>"; }).join("");
  }
  function dlgFrame(html) { return '<iframe sandbox="" title="Stored report copy" style="width:100%;height:340px;border:1px solid var(--line);border-radius:8px;background:#fff" srcdoc="' + esc(html || "<p>No summary was stored for this copy.</p>") + '"></iframe>'; }

  VIEWS.schedules = function () {
    var RO = !!(A.isRO && A.isRO());
    return A.loadCatalog().then(function () {
      main().innerHTML = '<div class="view"><div class="head"><div><h1>Report schedules</h1><div class="muted">Run a report on a schedule and queue it to staff. Times are America/New_York.</div></div>' +
        '<div class="btns"><button type="button" class="btn ghost" id="rsRefresh">Refresh</button>' + (RO ? "" : '<button type="button" class="btn primary" id="rsNew">New schedule</button>') + '</div></div>' +
        '<div id="rsBanner"></div>' +
        '<section class="panel" aria-labelledby="rsLT"><h2 id="rsLT">Schedules</h2><div id="rsList"><p class="muted">Loading...</p></div></section>' +
        '<section class="panel" aria-labelledby="rsHT"><h2 id="rsHT">Run history and failures</h2><div id="rsHist"><p class="muted">Loading...</p></div></section>' +
        (RO ? "" : '<section class="panel" aria-labelledby="rsDT"><h2 id="rsDT">Who can receive reports</h2><p class="hint">Staff e-mail addresses are always allowed. Add a company domain here to allow anyone at it. Public mail providers (Gmail and similar) are refused.</p><div id="rsDomains"></div></section>') + "</div>";
      var state = { cat: [], list: [], setup: null };
      function banner() {
        var s = state.setup || {}, prov = s.email_provider || "disabled", last = s.last_runner_at;
        var h = "";
        if (prov === "disabled") h += '<div class="notice" role="status"><b>E-mail provider: DISABLED.</b> Nothing is sent. Due reports are still rendered and stored here, and a message is queued in the outbox; queued messages expire after ' + n0(s.outbox_expire_hours || 72) + ' hours unsent.</div>';
        else if (prov === "dryrun") h += '<div class="notice" role="status"><b>E-mail provider: DRY RUN.</b> Messages are rendered and stored, nothing is sent.</div>';
        else h += '<div class="notice warn" role="status"><b>E-mail provider: ' + esc(String(prov).toUpperCase()) + '.</b> Queued report messages can be sent as soon as the sender runs.</div>';
        h += '<div class="notice' + (last ? "" : " warn") + '" role="status">' + (last ? "<b>Runner last seen</b> " + esc(fmtDT(last)) + (s.last_runner_summary ? " (" + n0(s.last_runner_summary.due) + " due, " + n0(s.last_runner_summary.failed) + " failed)" : "") + "." :
          "<b>The runner has not run yet.</b> Nothing calls it automatically; see docs/REPORT-SCHEDULING.md. Schedules wait until it is wired.") +
          (s.enabled === false ? " <b>The whole scheduler is PAUSED.</b>" : "") + (RO ? "" : ' <button type="button" class="btn ghost sm" id="rsMaster">' + (s.enabled === false ? "Resume the scheduler" : "Pause the whole scheduler") + "</button>") + "</div>";
        $("#rsBanner").innerHTML = h;
        on("rsMaster", "click", function () { return rpc34("admin_report_scheduler_enable", { p_app: APP, p_enabled: s.enabled === false }).then(function () { toast("Saved"); return load(); }); });
      }
      function drawList() {
        var list = state.list;
        $("#rsList").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Name</th><th scope="col">Report</th><th scope="col">When</th><th scope="col" class="num">Recipients</th><th scope="col">Status</th><th scope="col">Next run</th><th scope="col">Last run</th><th scope="col"></th></tr></thead><tbody>' +
          (list.length ? list.map(function (s) {
            var st = STATUS[s.status] || [s.status, ""], ls = s.last_status ? ' <span class="muted">' + esc(s.last_status) + "</span>" : "";
            return '<tr data-sid="' + esc(s.id) + '"><td><b>' + esc(s.name) + "</b>" + (s.last_error ? '<div class="muted">' + esc(s.last_error) + "</div>" : "") + "</td><td>" + esc(reportTitle(state.cat, s.report_key)) + '<div class="muted">' + esc(rangeLabel(s)) + " - " + esc((s.formats || []).join(" + ").toUpperCase()) + "</div></td><td>" + esc(when(s)) + '</td><td class="num">' + n0((s.recipients || []).length) + "</td><td>" + pill(st[0], st[1]) + "</td><td>" +
              (s.next_run ? esc(fmtDT(s.next_run)) : "-") + "</td><td>" + (s.last_run ? esc(fmtDT(s.last_run)) + ls : "-") + "</td><td>" + (RO ? "" :
              '<button type="button" class="btn ghost sm" data-rs-edit="' + esc(s.id) + '">Edit</button> <button type="button" class="btn ghost sm" data-rs-prev="' + esc(s.id) + '">Preview</button> ' +
              (s.status === "active" ? '<button type="button" class="btn ghost sm" data-rs-pause="' + esc(s.id) + '">Pause</button>' : '<button type="button" class="btn ghost sm" data-rs-resume="' + esc(s.id) + '">' + (s.status === "paused" ? "Resume" : "Re-arm") + "</button>") +
              ' <button type="button" class="btn ghost sm" data-rs-del="' + esc(s.id) + '">Delete</button>') + "</td></tr>";
          }).join("") : emptyRow(8, "No schedules yet." + (RO ? "" : " Press New schedule."))) + "</tbody></table></div>";
        $$("[data-rs-edit]").forEach(function (b) { on(b, "click", function () { return edit(state.list.find(function (x) { return x.id === b.dataset.rsEdit; })); }); });
        $$("[data-rs-prev]").forEach(function (b) { on(b, "click", function () { return preview({ id: b.dataset.rsPrev }); }); });
        $$("[data-rs-pause]").forEach(function (b) { on(b, "click", function () { return rpc34("admin_report_schedule_set_status", { p_app: APP, p_id: b.dataset.rsPause, p_status: "paused" }).then(function () { toast("Paused"); return load(); }); }); });
        $$("[data-rs-resume]").forEach(function (b) { on(b, "click", function () { return rpc34("admin_report_schedule_set_status", { p_app: APP, p_id: b.dataset.rsResume, p_status: "active" }).then(function () { toast("Active again"); return load(); }); }); });
        $$("[data-rs-del]").forEach(function (b) { on(b, "click", function () {
          var s = state.list.find(function (x) { return x.id === b.dataset.rsDel; });
          return confirmAction({ title: "Delete this schedule?", reason: false, danger: true, confirmLabel: "Delete", message: "Deletes <b>" + esc(s.name) + "</b>, its stored copies and any of its messages still waiting in the outbox." }).then(function (ok) {
            if (ok) return rpc34("admin_report_schedule_delete", { p_app: APP, p_id: s.id }).then(function (r) { toast("Deleted" + (r.cancelled_messages ? "; " + n0(r.cancelled_messages) + " waiting message(s) cancelled" : "")); return load(); });
          });
        }); });
      }
      function drawHist(runs) {
        $("#rsHist").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Due</th><th scope="col">Schedule</th><th scope="col">Result</th><th scope="col" class="num">Rows</th><th scope="col" class="num">Queued</th><th scope="col">Detail</th><th scope="col"></th></tr></thead><tbody>' +
          (runs.length ? runs.map(function (r) {
            var st = RUN_STATUS[r.status] || [r.status, ""], d = r.details || {};
            var detail = r.error ? esc(r.error) : (d.period ? "Period " + esc(d.period) : "") + (d.skipped_recipients ? " - " + n0(d.skipped_recipients) + " recipient(s) skipped" : "") + (d.truncated ? " - truncated at the row limit" : "") + (r.provider ? ' <span class="muted">provider ' + esc(r.provider) + "</span>" : "");
            return "<tr><td>" + esc(fmtDT(r.scheduled_for)) + "</td><td>" + esc(r.schedule_name || "(deleted)") + "</td><td>" + pill(st[0], st[1]) + '</td><td class="num">' + (r.row_count == null ? "-" : n0(r.row_count)) + '</td><td class="num">' + (r.enqueued == null ? "-" : n0(r.enqueued)) + "</td><td>" + detail + "</td><td>" +
              ((r.snapshot_ids || []).map(function (id, i) { return '<button type="button" class="btn ghost sm" data-rs-snap="' + esc(id) + '">Open copy' + (r.snapshot_ids.length > 1 ? " " + (i + 1) : "") + "</button>"; }).join(" ")) + "</td></tr>";
          }).join("") : emptyRow(7, "Nothing has run yet.")) + "</tbody></table></div>";
        $$("[data-rs-snap]").forEach(function (b) { on(b, "click", function () { return openSnap(b.dataset.rsSnap); }); });
      }
      function drawDomains() {
        if (RO || !$("#rsDomains")) return;
        var ds = (state.setup && state.setup.domains) || [];
        $("#rsDomains").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Domain</th><th scope="col">Note</th><th scope="col"></th></tr></thead><tbody>' +
          (ds.length ? ds.map(function (d) { return "<tr><td>@" + esc(d.domain) + "</td><td>" + esc(d.note || "") + '</td><td><button type="button" class="btn ghost sm" data-rs-dd="' + esc(d.domain) + '">Remove</button></td></tr>'; }).join("") : emptyRow(3, "No domains allow-listed: only staff addresses can receive reports.")) +
          '</tbody></table></div><form class="btns" id="rsDomForm"><div class="field"><label for="rsDomIn">Allow a domain</label><input id="rsDomIn" placeholder="example.org" autocomplete="off"></div><button type="submit" class="btn ghost" id="rsDomAdd">Add domain</button></form>';
        $$("[data-rs-dd]").forEach(function (b) { on(b, "click", function () { return rpc34("admin_report_domain_delete", { p_app: APP, p_domain: b.dataset.rsDd }).then(function () { toast("Removed"); return load(); }); }); });
        on("rsDomForm", "submit", function () { return rpc34("admin_report_domain_set", { p_app: APP, p_domain: $("#rsDomIn").value, p_note: null }).then(function () { toast("Domain allowed"); return load(); }); });
      }
      function openSnap(id) {
        return rpc34("admin_report_snapshot_get", { p_app: APP, p_id: id }).then(function (s) {
          return openDialog({ title: s.title + " (" + s.period_label + ")", wide: true, body: '<p class="hint">' + n0(s.row_count) + " row(s), " + (s.variant === "masked" ? "personal details masked" : "full copy") + ", kept until " + esc(fmtDT(s.expires_at)) + (s.truncated ? ". Truncated at the row limit." : "") + "</p>" + dlgFrame(s.html_summary) +
            (s.csv ? '<p><button type="button" class="btn ghost" id="rsSnapCsv">Download the CSV</button></p>' : ""),
            buttons: [{ label: "Close", value: "cancel", cls: "ghost" }],
            onOpen: function () { var b = $("#rsSnapCsv"); if (b) b.addEventListener("click", function () { download("report-" + String(s.id).slice(0, 8) + ".csv", s.csv); }); } });
        });
      }
      function preview(p) {
        return rpc34("admin_report_schedule_preview", { p_app: APP, p: p }).then(function (r) {
          var cols = r.columns || [];
          var table = '<div class="tablewrap" style="max-height:220px"><table><thead><tr>' + cols.map(function (c) { return '<th scope="col">' + esc(c.label) + "</th>"; }).join("") + "</tr></thead><tbody>" +
            ((r.rows || []).length ? r.rows.map(function (row) { return "<tr>" + cols.map(function (c) { var x = row[c.key]; return "<td>" + esc(c.type === "money" && x != null ? "$" + (Number(x) / 100).toFixed(2) : x == null ? "" : x) + "</td>"; }).join("") + "</tr>"; }).join("") : emptyRow(Math.max(cols.length, 1), "No rows for this period.")) + "</tbody></table></div>";
          return openDialog({ title: "Preview: " + r.title, wide: true, body: '<div class="notice" role="status"><b>Preview only.</b> Nothing was saved, queued or sent.</div><p><b>Period:</b> ' + esc(r.period) + " - <b>Rows:</b> " + n0(r.row_count) + (r.truncated ? " (preview shows up to 500)" : "") + "</p><p><b>Subject:</b> " + esc(r.subject) + "</p><p><b>Totals in the message:</b> " + esc(r.totals_line) + "</p>" + table +
            '<h3>Who gets what</h3><ul>' + (r.recipients || []).map(function (x) { return "<li>" + esc(x.email) + " - " + (x.variant === "masked" ? "personal details masked" : "full detail") + "</li>"; }).join("") + "</ul>" +
            '<p class="hint">Next runs (Eastern): ' + (r.next_runs || []).map(function (t) { return esc(fmtDT(t)); }).join("; ") + "</p>", buttons: [{ label: "Close", value: "cancel", cls: "ghost" }] });
        });
      }
      function edit(s) {
        var isNew = !s; s = s || { frequency: "daily", send_time: "07:00:00", date_range: "yesterday", formats: ["csv", "html"], recipients: [], filters: {}, report_key: (state.cat[0] || {}).key, dow: 1, dom: 1 };
        var f = s.filters || {}, staff = (state.setup && state.setup.staff) || [];
        var body = fld("rsName", "Name", "text", s.name || "", { attrs: ' maxlength="120"', wide: true }) +
          fld("rsReport", "Report", "select", s.report_key, { html: reportOptions(state.cat, s.report_key), hint: "Any report in the Reports library" }) +
          fld("rsRange", "Period covered", "select", s.date_range, { html: opts(RANGES, s.date_range), hint: "Relative periods move with the run date (Eastern)" }) +
          fld("rsFrom", "Fixed from (only for 'Dates as saved')", "date", f.from || "") + fld("rsTo", "Fixed to", "date", f.to || "") +
          fld("rsEvent", "Event", "select", f.event || "", { html: eventOptions(f.event || "") }) + fld("rsChan", "Channel", "select", f.channel || "", { html: opts(CH, f.channel || "") }) +
          fld("rsFreq", "How often", "select", s.frequency, { html: opts(FREQ, s.frequency) }) +
          fld("rsTime", "Send time (Eastern)", "time", String(s.send_time || "07:00").slice(0, 5)) +
          fld("rsDow", "Weekday (weekly)", "select", String(s.dow || 1), { html: opts(DOW, String(s.dow || 1)) }) +
          fld("rsDom", "Day of month (monthly; 31 = last day)", "number", s.dom || 1, { attrs: ' min="1" max="31"' }) +
          fld("rsOn", "Date (one time)", "date", s.run_on || "") +
          fld("rsStart", "Start date (optional)", "date", s.start_date || "") + fld("rsEnd", "End date (optional)", "date", s.end_date || "") +
          fld("rsRecips", "Recipients (one per line)", "textarea", (s.recipients || []).join("\n"), { wide: true, attrs: ' rows="4"', hint: "Staff addresses, or addresses at an allow-listed domain. " + (staff.length ? "Staff: " + staff.slice(0, 8).map(function (x) { return x.email; }).join(", ") + (staff.length > 8 ? " ..." : "") : "") }) +
          fld("rsCsv", "Store a CSV file", "check", (s.formats || []).indexOf("csv") >= 0) + fld("rsHtml", "Store an HTML summary", "check", (s.formats || []).indexOf("html") >= 0) +
          '<p class="hint">The e-mail carries the totals and tells readers to open this page; the CSV and summary are kept here for 30 to 90 days. Reports with personal details show real names and addresses only to admin recipients.</p>';
        return openDialog({ title: isNew ? "New report schedule" : "Edit schedule", wide: true, body: '<div class="form">' + body + "</div>",
          buttons: [{ label: "Save", value: "ok" }, { label: "Preview", value: "preview", cls: "ghost" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          validate: function (root) { if (!v(root, "rsName")) return "Give the schedule a name."; if (!v(root, "rsRecips")) return "Add at least one recipient."; if (!v(root, "rsCsv") && !v(root, "rsHtml")) return "Choose CSV, HTML or both."; return ""; },
          collect: function (root, btn) {
            var nf = Object.assign({}, f); delete nf.from; delete nf.to; delete nf.event; delete nf.channel;
            if (v(root, "rsRange") === "none") { if (v(root, "rsFrom")) nf.from = v(root, "rsFrom"); if (v(root, "rsTo")) nf.to = v(root, "rsTo"); }
            if (v(root, "rsEvent")) nf.event = v(root, "rsEvent"); if (v(root, "rsChan")) nf.channel = v(root, "rsChan");
            var fr = v(root, "rsFreq");
            var p = { name: v(root, "rsName"), report_key: v(root, "rsReport"), date_range: v(root, "rsRange"), filters: nf, frequency: fr, send_time: v(root, "rsTime") || "07:00",
              recipients: v(root, "rsRecips").split(/[\s,;]+/).filter(Boolean), formats: [v(root, "rsCsv") ? "csv" : null, v(root, "rsHtml") ? "html" : null].filter(Boolean),
              start_date: v(root, "rsStart") || null, end_date: v(root, "rsEnd") || null };
            if (fr === "weekly") p.dow = Number(v(root, "rsDow")); if (fr === "monthly") p.dom = Number(v(root, "rsDom")); if (fr === "one_time") p.run_on = v(root, "rsOn");
            if (!isNew) p.id = s.id;
            return { act: btn, p: p };
          } }).then(function (r) {
          if (!r) return;
          if (r.act === "preview") return preview(r.p).then(function () { return edit(Object.assign({}, s, r.p, { id: s.id })); }).catch(function (e) { toast(e.message); return edit(Object.assign({}, s, r.p, { id: s.id })); });
          return rpc34("admin_report_schedule_save", { p_app: APP, p: r.p }).then(function () { toast("Schedule saved"); return load(); }).catch(function (e) { toast(e.message); return edit(Object.assign({}, s, r.p, { id: s.id })); });
        });
      }
      function load() {
        return Promise.all([rpc34("admin_report_scheduler_setup", { p_app: APP }), rpc34("admin_report_schedules", { p_app: APP }), rpc34("admin_report_schedule_runs", { p_app: APP, p_limit: 100 }),
          rpc34("admin_report_schedule_catalog", { p_app: APP }).catch(function () { return []; })]).then(function (r) {
          state.setup = r[0]; state.list = r[1]; state.cat = r[3]; banner(); drawList(); drawHist(r[2]); drawDomains();
        }).catch(function (e) { $("#rsList").innerHTML = errBlock(e); $("#rsHist").innerHTML = ""; });
      }
      on("rsRefresh", "click", load);
      on("rsNew", "click", function () { return edit(null); });
      return load();
    });
  };
})();
