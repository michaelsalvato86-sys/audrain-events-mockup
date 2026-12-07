/* Concours hub: Attendance board, Guest list, Scanners and reset (2026-11-24). First draft for human review.
   Back end: backend/29-scanning-attendance.sql. Loaded after admin.js, which hands over its helpers as window.ADM.
   Reads work for admin, support and viewer (aggregates only for viewers); check-in and pickup names are staff level; the device registry and the
   bulk reset are admin only. All of it is enforced in the database. Nothing here sends email. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, n0 = A.n0, fmtDT = A.fmtDT, toast = A.toast, openDialog = A.openDialog, confirmAction = A.confirmAction,
    fld = A.fld, v = A.v, on = A.on, pill = A.pill, tile = A.tile, emptyRow = A.emptyRow, errBlock = A.errBlock, toCSV = A.toCSV, download = A.download, store = A.store,
    todayStr = A.todayStr, main = function () { return A.main(); };
  function eventById(id) { var c = A.cat(); return c && c.events.find(function (e) { return e.id === id; }); }
  // ===================================================================================== Scanning and attendance (backend/29-scanning-attendance.sql) 2026-11-24
  /* Live attendance board, guest list with alternate pickup names and check-in, scanner devices and profile report, bulk reset of
     redeemed scans. Reads work for admin, support and viewer; check-in and pickup names are staff level; the device registry and the bulk
     reset are admin only. All enforced in the database. Nothing here sends email. */
  var NOT_ON29 = "Not switched on yet - needs backend/29-scanning-attendance.sql applied.";
  function rpc29(fn, args) { return A.rpc("tix", fn, args).catch(function (e) { if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON29); n.notOn = true; throw n; } throw e; }); }
  function scEventOptions(sel0, allLabel) {
    return '<option value="">' + esc(allLabel || "All events") + "</option>" + ((A.cat() || {}).events || []).map(function (e) { return '<option value="' + esc(e.id) + '"' + (e.id === sel0 ? " selected" : "") + ">" + esc(e.title) + "</option>"; }).join("");
  }
  function scPrint(title, html) {
    var doc = '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>body{font:13px/1.35 Arial,Helvetica,sans-serif;color:#111;margin:18px}h1{font-size:18px;margin:0 0 4px}.sub{color:#555;margin-bottom:10px}' +
      "table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:4px 6px;text-align:left;vertical-align:top}th{background:#eee}.box{display:inline-block;width:14px;height:14px;border:1px solid #333}.r{text-align:right}" +
      '@media print{body{margin:8mm}tr{page-break-inside:avoid}}</style></head><body>' + html + "</body></html>";
    return doc;
  }
  function scPrintFrame(id, doc) {
    return '<iframe id="' + id + '" title="Print preview" style="width:100%;height:420px;border:1px solid var(--line);border-radius:8px;background:#fff" srcdoc="' + esc(doc) + '"></iframe>' +
      '<div class="btns" style="margin-top:8px"><button type="button" class="btn" data-sc-print="' + id + '">Print</button></div>';
  }
  function scBindPrint(root) {
    $$("[data-sc-print]", root).forEach(function (b) { b.addEventListener("click", function () { var f = $("#" + b.dataset.scPrint); if (f && f.contentWindow) { f.contentWindow.focus(); f.contentWindow.print(); } }); });
  }

  // ---------------------------------------------------------------- live attendance board
  VIEWS.attendance = function () {
    var evSel = store.get("adm.atEv", ""), day = store.get("adm.atDay", "") || todayStr(), auto = store.get("adm.atAuto", true);
    return A.loadCatalog().then(function () {
      main().innerHTML = '<div class="view"><div class="head"><div><h1>Attendance board</h1><div class="muted">Who has come in, by gate, ticket type and time. Eastern time.</div></div>' +
        '<div class="btns"><button type="button" class="btn ghost" id="atRefresh">Refresh</button><button type="button" class="btn ghost" id="atCsv">Download CSV</button></div></div>' +
        '<section class="panel"><form id="atForm" class="btns">' + '<div class="field"><label for="atEv">Event</label><select id="atEv">' + scEventOptions(evSel) + "</select></div>" +
        '<div class="field"><label for="atDay">Day</label><input type="date" id="atDay" value="' + esc(day) + '"></div>' +
        '<div class="field"><label class="check"><input type="checkbox" id="atAuto"' + (auto ? " checked" : "") + '> Refresh every 30 seconds</label></div></form>' +
        '<p class="hint" id="atAsOf" role="status"></p></section><div id="atBody"><p class="muted" role="status">Loading...</p></div></div>';
      var last = null, seq = 0;
      function bar(n, max) { return '<div class="meter" role="img" aria-label="' + n0(n) + '"><i style="width:' + (max ? Math.max(2, Math.round(100 * n / max)) : 0) + '%"></i></div>'; }
      function render(b) {
        last = b; var t = b.totals || {}, rt = b.rate || {};
        var maxSlot = Math.max.apply(null, [1].concat((b.by_15_min || []).map(function (x) { return x.admitted; })));
        var rej = Object.keys(b.rejected_by_result || {}).map(function (k) { return k.replace(/_/g, " ") + ": " + n0(b.rejected_by_result[k]); }).join(", ");
        $("#atAsOf").textContent = "As of " + fmtDT(b.as_of) + (b.is_today ? "" : " (a past or future day: no auto refresh)") + ".";
        $("#atBody").innerHTML = '<section class="panel"><div class="grid tiles">' +
          tile("Admitted", n0(t.admitted), "People counted once") + tile("Entries", n0(t.entries), "All valid in-scans") + tile("Re-entries", n0(t.re_entries), "In again after leaving") +
          tile("Duplicates", n0(t.duplicates), "Already used scans") + tile("Rejected", n0(t.rejected), rej || "None") + tile("No-shows", n0(t.no_shows), "of " + n0(t.expected) + " expected") +
          tile("Attendance", t.attendance_pct == null ? "-" : t.attendance_pct + "%", "Admitted of expected") + tile("Inside now", n0(t.inside_now), "Last scan was an entry") +
          tile("Last 15 min", n0(rt.last_15_min), "Previous 15: " + n0(rt.previous_15_min)) + tile("Exits", n0(t.exits), "Exit-gate scans") + tile("Offline scans", n0(t.offline_scans), "Synced from a device later") + "</div>" +
          (b.unattributed_rejected ? '<p class="hint">' + n0(b.unattributed_rejected) + " rejected scan(s) on this day could not be tied to a ticket (unreadable or unknown codes); they are not in the event figures above.</p>" : "") + "</section>" +
          '<section class="panel"><h2>Entry rate per 15 minutes</h2><div class="tablewrap"><table><thead><tr><th scope="col">From</th><th scope="col" class="num">Admitted</th><th scope="col"></th><th scope="col" class="num">Duplicates</th><th scope="col" class="num">Rejected</th></tr></thead><tbody>' +
          ((b.by_15_min || []).length ? b.by_15_min.map(function (x) { return "<tr><td class=\"mono\">" + esc(x.slot) + '</td><td class="num">' + n0(x.admitted) + "</td><td style=\"width:45%\">" + bar(x.admitted, maxSlot) + '</td><td class="num">' + n0(x.duplicates) + '</td><td class="num">' + n0(x.rejected) + "</td></tr>"; }).join("") : emptyRow(5, "No scans on this day yet.")) + "</tbody></table></div></section>" +
          '<div class="grid two"><section class="panel"><h2>By gate</h2><div class="tablewrap"><table><thead><tr><th scope="col">Gate</th><th scope="col" class="num">Admitted</th><th scope="col" class="num">Entries</th><th scope="col" class="num">Re-entries</th><th scope="col" class="num">Dupes</th><th scope="col" class="num">Rejected</th></tr></thead><tbody>' +
          ((b.by_gate || []).length ? b.by_gate.map(function (g) { return "<tr><td>" + esc(g.name || g.gate) + '<div class="muted mono">' + esc(g.gate) + '</div></td><td class="num">' + n0(g.admitted) + '</td><td class="num">' + n0(g.entries) + '</td><td class="num">' + n0(g.re_entries) + '</td><td class="num">' + n0(g.duplicates) + '</td><td class="num">' + n0(g.rejected) + "</td></tr>"; }).join("") : emptyRow(6, "No scans.")) + "</tbody></table></div></section>" +
          '<section class="panel"><h2>By ticket type</h2><div class="tablewrap"><table><thead><tr><th scope="col">Ticket type</th><th scope="col" class="num">Expected</th><th scope="col" class="num">Admitted</th><th scope="col" class="num">No-shows</th><th scope="col" class="num">Dupes</th></tr></thead><tbody>' +
          ((b.by_type || []).length ? b.by_type.map(function (x) { return "<tr><td>" + esc(x.ticket_type) + '<div class="muted">' + esc(x.event) + '</div></td><td class="num">' + n0(x.expected) + '</td><td class="num">' + n0(x.admitted) + '</td><td class="num">' + n0(x.no_shows) + '</td><td class="num">' + n0(x.duplicates) + "</td></tr>"; }).join("") : emptyRow(5, "No tickets expected on this day.")) + "</tbody></table></div></section></div>" +
          '<section class="panel"><h2>Admitted by day</h2><div class="tablewrap"><table><thead><tr><th scope="col">Day</th><th scope="col" class="num">Admitted</th></tr></thead><tbody>' +
          ((b.by_day || []).length ? b.by_day.map(function (x) { return "<tr><td>" + esc(x.day) + '</td><td class="num">' + n0(x.admitted) + "</td></tr>"; }).join("") : emptyRow(2, "No admissions in the last 14 days.")) + "</tbody></table></div></section>" +
          '<p class="hint">Admitted counts each ticket once per day. Re-entries are extra valid in-scans after the first. No-shows are live admission tickets for the day with no valid in-scan. Figures come from the scan log; check them before quoting them outside the team.</p>';
      }
      function load() {
        evSel = $("#atEv").value; day = $("#atDay").value || todayStr(); store.set("adm.atEv", evSel); store.set("adm.atDay", day); store.set("adm.atAuto", $("#atAuto").checked);
        var my = ++seq;   // a slower, older answer must not overwrite a newer one
        return rpc29("admin_attendance_board", { p_app: APP, p_event_id: evSel || null, p_day: day }).then(function (b) { if (my === seq) render(b); }).catch(function (e) { if (my === seq) $("#atBody").innerHTML = errBlock(e); });
      }
      $("#atForm").addEventListener("submit", function (e) { e.preventDefault(); load(); });
      $("#atEv").addEventListener("change", load); $("#atDay").addEventListener("change", load);
      on("atRefresh", "click", load);
      on("atCsv", "click", function () {
        if (!last) return;
        var rows = [];
        (last.by_gate || []).forEach(function (g) { rows.push({ section: "gate", label: g.gate, admitted: g.admitted, entries: g.entries, re_entries: g.re_entries, duplicates: g.duplicates, rejected: g.rejected }); });
        (last.by_type || []).forEach(function (x) { rows.push({ section: "ticket_type", label: x.event + " / " + x.ticket_type, admitted: x.admitted, entries: "", re_entries: "", duplicates: x.duplicates, rejected: "", expected: x.expected, no_shows: x.no_shows }); });
        (last.by_15_min || []).forEach(function (x) { rows.push({ section: "15_min", label: x.slot, admitted: x.admitted, entries: "", re_entries: "", duplicates: x.duplicates, rejected: x.rejected }); });
        download("concours-attendance-" + (last.day || todayStr()) + ".csv", toCSV([["section", "section"], ["label", "label"], ["admitted", "admitted"], ["entries", "entries"], ["re_entries", "re_entries"], ["duplicates", "duplicates"], ["rejected", "rejected"], ["expected", "expected"], ["no_shows", "no_shows"]], rows));
      });
      A.state.timers.push(setInterval(function () { if ($("#atAuto") && $("#atAuto").checked && $("#atDay").value === todayStr()) load(); }, 30000));
      return load();
    });
  };

  // ---------------------------------------------------------------- guest list
  VIEWS.guestlist = function () {
    var evSel = store.get("adm.glEv", ""), day = store.get("adm.glDay", ""), q = "", st = "all", data = null, seq = 0;
    return A.loadCatalog().then(function () {
      main().innerHTML = '<div class="view"><div class="head"><div><h1>Guest list</h1><div class="muted">Search the event-day list, record an alternate pickup name, check people in</div></div>' +
        '<div class="btns"><button type="button" class="btn ghost" id="glRefresh">Refresh</button><button type="button" class="btn ghost" id="glPrintBtn">Print view</button><button type="button" class="btn ghost" id="glCsv">Download CSV</button></div></div>' +
        '<section class="panel"><form id="glForm" class="btns"><div class="field"><label for="glEv">Event</label><select id="glEv">' + scEventOptions(evSel) + "</select></div>" +
        '<div class="field"><label for="glDay">Day (optional)</label><input type="date" id="glDay" value="' + esc(day) + '"></div>' +
        '<div class="field"><label for="glState">Show</label><select id="glState"><option value="all">Everyone</option><option value="not_in">Not in yet</option><option value="in">Checked in</option></select></div>' +
        '<div class="field" style="min-width:240px"><label for="glQ">Search name, email, order number, serial or pickup name</label><input type="search" id="glQ" autocomplete="off"></div>' +
        '<button class="btn" type="submit" style="align-self:flex-end">Search</button></form><p class="hint" id="glCount" role="status"></p></section>' +
        '<section class="panel"><div class="btns"><button type="button" class="btn" id="glCheckSel" disabled>Check in selected</button></div><div id="glBody"><p class="muted">Loading...</p></div></section><div id="glPrint"></div></div>';
      function badge(r) { return r.checked_in ? pill("In " + fmtDT(r.checked_at), "ok") : pill("Not in", "warn"); }
      function load() {
        evSel = $("#glEv").value; day = $("#glDay").value; q = $("#glQ").value.trim(); st = $("#glState").value; store.set("adm.glEv", evSel); store.set("adm.glDay", day);
        var my = ++seq;   // a slower, older answer must not overwrite a newer one
        return rpc29("admin_guestlist", { p_app: APP, p_event_id: evSel || null, p_day: day || null, p_q: q || null, p_state: st, p_limit: 500, p_offset: 0 }).then(function (r) {
          if (my !== seq) return;
          data = r; var rows = r.rows || [];
          $("#glCount").textContent = n0(r.total) + " ticket(s): " + n0(r.checked_in) + " checked in, " + n0(r.not_in) + " not in" + (day ? " on " + day : "") + (rows.length < r.total ? " (showing the first " + rows.length + ")" : "") + ".";
          $("#glBody").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col"><span style="position:absolute;left:-9999px">Select</span></th><th scope="col">Guest</th><th scope="col">Pickup name</th><th scope="col">Ticket</th><th scope="col">Order</th><th scope="col">Status</th><th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th></tr></thead><tbody>' +
            (rows.length ? rows.map(function (x) {
              return "<tr><td><input type=\"checkbox\" data-pick=\"" + esc(x.ticket_id) + '" aria-label="Select ' + esc(x.serial) + '"' + (x.checked_in && st !== "in" ? "" : "") + "></td><td>" + esc(x.holder_name || x.buyer_name || "-") + '<div class="muted">' + esc(x.buyer_name || "") + " " + esc(x.buyer_email || "") + "</div></td><td>" + (x.pickup_name ? esc(x.pickup_name) : '<span class="muted">-</span>') +
                ' <button type="button" class="btn ghost sm" data-pn="' + esc(x.order_id) + '" data-cur="' + esc(x.pickup_name || "") + '">Edit</button></td><td>' + esc(x.ticket_type) + '<div class="muted mono">' + esc(x.serial) + '</div></td><td class="mono">' + esc(x.order_number) +
                (x.hold ? " " + pill(x.hold, "bad") : "") + "</td><td>" + badge(x) + (x.scans_in > 1 ? ' <span class="muted">' + n0(x.scans_in) + " entries</span>" : "") + '</td><td><button type="button" class="btn sm" data-in="' + esc(x.ticket_id) + '">Check in</button> <button type="button" class="btn ghost sm" data-order="' + esc(x.order_id) + '">Whole order</button></td></tr>';
            }).join("") : emptyRow(7, "Nobody matches.")) + "</tbody></table></div>";
          bindRows();
        }).catch(function (e) { if (my === seq) $("#glBody").innerHTML = errBlock(e); });
      }
      function showResults(res) {
        var bad = (res.results || []).filter(function (x) { return x.result !== "valid"; });
        toast("Checked in " + res.checked_in + " of " + res.requested + (bad.length ? ". " + bad.map(function (x) { return x.serial + ": " + String(x.result).replace(/_/g, " ") + (x.note ? " (" + x.note + ")" : ""); }).join("; ") : "."));
        return load();
      }
      function bindRows() {
        var sel = $$("[data-pick]"), btn = $("#glCheckSel");
        function upd() { var n = sel.filter(function (c) { return c.checked; }).length; btn.disabled = !n; btn.textContent = n ? "Check in selected (" + n + ")" : "Check in selected"; }
        sel.forEach(function (c) { c.addEventListener("change", upd); }); upd();
        $$("[data-in]").forEach(function (b) { on(b, "click", function () { return rpc29("admin_guestlist_checkin", { p_app: APP, p_ticket_ids: [b.dataset.in], p_order_id: null, p_gate: null }).then(showResults).catch(function (e) { toast(e.message); }); }); });
        $$("[data-order]").forEach(function (b) { on(b, "click", function () { return rpc29("admin_guestlist_checkin", { p_app: APP, p_ticket_ids: null, p_order_id: b.dataset.order, p_gate: null }).then(showResults).catch(function (e) { toast(e.message); }); }); });
        $$("[data-pn]").forEach(function (b) {
          on(b, "click", function () {
            return openDialog({ title: "Alternate pickup name", body: '<p class="hint">Someone else may collect these tickets. Leave empty to remove the name.</p>' + fld("pnName", "Pickup name", "text", b.dataset.cur || "", { attrs: ' maxlength="120"' }),
              buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
              validate: function (r) { var n = v(r, "pnName"); if (n && n.length < 2) return "Use at least 2 characters, or leave it empty."; }, collect: function (r) { return v(r, "pnName"); } }).then(function (name) {
              if (name === null) return;
              return rpc29("admin_set_pickup_name", { p_app: APP, p_order_id: b.dataset.pn, p_name: name || null }).then(function () { toast(name ? "Pickup name saved." : "Pickup name removed."); return load(); }).catch(function (e) { toast(e.message); });
            });
          });
        });
      }
      on("glCheckSel", "click", function () {
        var ids = $$("[data-pick]").filter(function (c) { return c.checked; }).map(function (c) { return c.dataset.pick; });
        if (!ids.length) return;
        return rpc29("admin_guestlist_checkin", { p_app: APP, p_ticket_ids: ids.slice(0, 50), p_order_id: null, p_gate: null }).then(showResults).catch(function (e) { toast(e.message); });
      });
      $("#glForm").addEventListener("submit", function (e) { e.preventDefault(); load(); });
      $("#glEv").addEventListener("change", load); $("#glState").addEventListener("change", load); $("#glDay").addEventListener("change", load);
      on("glRefresh", "click", load);
      on("glCsv", "click", function () {
        if (!data) return;
        download("concours-guest-list-" + (day || "all") + ".csv", toCSV([["order_number", "order_number"], ["buyer_name", "buyer_name"], ["holder_name", "holder_name"], ["pickup_name", "pickup_name"], ["ticket_type", "ticket_type"], ["serial", "serial"], ["event", "event"], ["checked_in", function (r) { return r.checked_in ? "yes" : "no"; }], ["checked_at", "checked_at"]], data.rows || []));
      });
      on("glPrintBtn", "click", function () {
        if (!data) return;
        var title = "Guest list" + (day ? " " + day : "");
        var html = "<h1>" + esc(title) + '</h1><div class="sub">' + esc(evSel ? ((eventById(evSel) || {}).title || "") : "All events") + " - printed " + esc(fmtDT(new Date().toISOString())) + " - " + n0(data.total) + " tickets, " + n0(data.checked_in) + " in</div>" +
          '<table><thead><tr><th>In</th><th>Guest</th><th>Pickup name</th><th>Ticket</th><th>Order</th><th>Serial</th></tr></thead><tbody>' + (data.rows || []).map(function (x) {
            return '<tr><td><span class="box">' + (x.checked_in ? "&#10003;" : "") + "</span></td><td>" + esc(x.buyer_name || x.holder_name || "") + (x.holder_name && x.holder_name !== x.buyer_name ? "<br>" + esc(x.holder_name) : "") + "</td><td>" + esc(x.pickup_name || "") + "</td><td>" + esc(x.ticket_type) + "</td><td>" + esc(x.order_number) + "</td><td>" + esc(x.serial) + "</td></tr>"; }).join("") + "</tbody></table>";
        $("#glPrint").innerHTML = '<section class="panel"><h2>Print view</h2>' + scPrintFrame("glFrame", scPrint(title, html)) + "</section>"; scBindPrint($("#glPrint")); $("#glPrint").scrollIntoView();
      });
      return load();
    });
  };

  // ---------------------------------------------------------------- scanners: devices, profile report, bulk reset
  VIEWS.scanners = function () {
    var RO = !!(A.isRO && A.isRO());
    var from = store.get("adm.scFrom", ""), to = store.get("adm.scTo", ""), rep = null, devs = null;
    return A.loadCatalog().then(function () {
      main().innerHTML = '<div class="view"><div class="head"><div><h1>Scanners and reset</h1><div class="muted">Scanner devices, the profile report, and the redeemed-scan reset tool</div></div><div class="btns"><button type="button" class="btn ghost" id="scRefresh">Refresh</button></div></div>' +
        '<section class="panel" aria-labelledby="scDT"><h2 id="scDT">Devices</h2><div id="scDevices"><p class="muted">Loading...</p></div><p class="hint">A device that has scanned is listed automatically. Devices report their app version and offline queue only when the staff app sends heartbeats (see docs/SCANNER-HEARTBEAT.md); until then those columns stay empty.</p></section>' +
        '<section class="panel" aria-labelledby="scRT"><div class="head"><h2 id="scRT">Scanner profile report</h2><form id="scRForm" class="btns"><div class="field"><label for="scFrom">From</label><input type="date" id="scFrom" value="' + esc(from) + '"></div><div class="field"><label for="scTo">To</label><input type="date" id="scTo" value="' + esc(to) + '"></div><button class="btn ghost" type="submit" style="align-self:flex-end">Run</button><button class="btn ghost" type="button" id="scRCsv" style="align-self:flex-end">CSV</button><button class="btn ghost" type="button" id="scRPrint" style="align-self:flex-end">Print view</button></form></div><div id="scReport"></div><div id="scRPrintBox"></div></section>' +
        (RO ? "" : '<section class="panel" aria-labelledby="scBT"><h2 id="scBT">Reset redeemed scans</h2><div class="notice warn">Puts scanned tickets back to unused so they can be scanned again (for example after a wrong day was scanned in a test). Choose an event, ticket type or serials, look at the preview, then run it with a reason. Every reset is logged and can be undone below.</div>' +
        '<div class="form" id="scBulk"><div class="field"><label for="brEv">Event</label><select id="brEv">' + scEventOptions("") + '</select></div><div class="field"><label for="brType">Ticket type (optional)</label><select id="brType"><option value="">All types of the event</option></select></div>' +
        '<div class="field"><label for="brDay">Entry day (optional)</label><input type="date" id="brDay"></div><div class="field"><label for="brGate">Gate (optional)</label><input id="brGate" placeholder="gate code"></div>' +
        '<div class="field wide"><label for="brSerials">Or a list of ticket serials (one per line, optional)</label><textarea id="brSerials" rows="3"></textarea></div>' +
        '<div class="field wide"><label for="brReason">Reason (required, saved in the audit log)</label><textarea id="brReason" rows="2" maxlength="500"></textarea></div></div>' +
        '<div class="btns"><button type="button" class="btn ghost" id="brPreview">Preview</button><button type="button" class="btn danger" id="brRun" disabled>Run the reset</button></div><div id="brOut" role="status"></div>' +
        '<h3>Recent resets</h3><div id="brHist"></div></section>') + '</div>';
      function statusP(s) { return pill(s, { active: "ok", idle: "warn", quiet: "", never: "" }[s]); }
      function loadDevices() {
        return rpc29("admin_scanner_devices", { p_app: APP, p_days: 30 }).then(function (r) {
          devs = r; var list = r.devices || [];
          $("#scDevices").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Device</th><th scope="col">Gate</th><th scope="col">Last seen</th><th scope="col">App version</th><th scope="col" class="num">Offline queue</th><th scope="col" class="num">Scans (30 d)</th><th scope="col"><span style="position:absolute;left:-9999px">Edit</span></th></tr></thead><tbody>' +
            (list.length ? list.map(function (d) {
              return "<tr><td>" + esc(d.name || d.device_id) + (d.registered ? "" : " " + pill("unregistered")) + (d.active === false ? " " + pill("retired", "bad") : "") + '<div class="muted mono">' + esc(d.device_id) + "</div></td><td>" + esc(d.gate || (d.gates_scanned || []).join(", ") || "-") + "</td><td>" + statusP(d.status) + " " + esc(fmtDT(d.last_seen)) +
                "</td><td>" + esc(d.app_version || "-") + '</td><td class="num">' + (d.queue_size == null ? "-" : n0(d.queue_size)) + '</td><td class="num">' + n0(d.scans) + (d.offline_scans ? ' <span class="muted">(' + n0(d.offline_scans) + " offline)</span>" : "") + '</td><td>' + (RO ? "" : '<button type="button" class="btn ghost sm" data-dev="' + esc(d.device_id) + '">Edit</button>') + '</td></tr>';
            }).join("") : emptyRow(7, "No devices have scanned or reported in the last 30 days.")) + "</tbody></table></div>";
          $$("[data-dev]").forEach(function (b) { on(b, "click", function () { return editDevice(list.find(function (x) { return x.device_id === b.dataset.dev; }), r.gates || []); }); });
        }).catch(function (e) { $("#scDevices").innerHTML = errBlock(e); });
      }
      function editDevice(d, gates) {
        var opts = '<option value="">(none)</option>' + gates.map(function (g) { return '<option value="' + esc(g.code) + '"' + (g.code === d.gate ? " selected" : "") + ">" + esc(g.name || g.code) + "</option>"; }).join("");
        return openDialog({ title: "Scanner device", body: '<p class="mono">' + esc(d.device_id) + "</p>" + fld("dvName", "Name", "text", d.name || "", { attrs: ' maxlength="80"', hint: "For example Front table, Gate B handheld" }) + fld("dvGate", "Assigned gate", "select", d.gate || "", { html: opts }) +
          fld("dvNotes", "Notes", "textarea", d.notes || "", { attrs: ' maxlength="500"' }) + fld("dvActive", "In service", "check", d.active !== false),
          buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
          collect: function (r) { return { device_id: d.device_id, name: v(r, "dvName"), gate: v(r, "dvGate"), notes: v(r, "dvNotes"), active: v(r, "dvActive"), _reason: "device registry edit" }; } }).then(function (p) {
          if (!p) return;
          return rpc29("admin_scanner_device_save", { p_app: APP, p: p }).then(function () { toast("Device saved."); return loadDevices(); }).catch(function (e) { toast(e.message); });
        });
      }
      function loadReport() {
        from = $("#scFrom").value; to = $("#scTo").value; store.set("adm.scFrom", from); store.set("adm.scTo", to);
        return rpc29("admin_scanner_profile_report", { p_app: APP, p_from: from || null, p_to: to || null }).then(function (r) {
          rep = r;
          function tbl(head, rows) { return '<div class="tablewrap"><table><thead><tr>' + head.map(function (h) { return '<th scope="col"' + (h[1] ? ' class="num"' : "") + ">" + esc(h[0]) + "</th>"; }).join("") + "</tr></thead><tbody>" + (rows.length ? rows.join("") : emptyRow(head.length, "Nothing scanned in this range.")) + "</tbody></table></div>"; }
          $("#scReport").innerHTML = '<p class="hint">' + esc(r.from) + " to " + esc(r.to) + ", generated " + esc(fmtDT(r.generated_at)) + "</p><h3>By gate</h3>" +
            tbl([["Gate"], ["Scans", 1], ["Valid", 1], ["Not valid", 1], ["Devices", 1], ["People", 1]], (r.gates || []).map(function (g) { return "<tr><td>" + esc(g.name || g.gate) + '<div class="muted mono">' + esc(g.gate) + '</div></td><td class="num">' + n0(g.scans) + '</td><td class="num">' + n0(g.valid) + '</td><td class="num">' + n0(g.rejected) + '</td><td class="num">' + n0(g.devices) + '</td><td class="num">' + n0(g.people) + "</td></tr>"; })) +
            "<h3>By device</h3>" + tbl([["Device"], ["Gates"], ["Scans", 1], ["Valid", 1], ["Offline", 1], ["Avg sync delay", 1], ["Used by"]], (r.devices || []).filter(function (d) { return d.scans > 0; }).map(function (d) { return "<tr><td>" + esc(d.name || d.device_id) + '<div class="muted mono">' + esc(d.device_id) + "</div></td><td>" + esc((d.gates_scanned || []).join(", ")) + '</td><td class="num">' + n0(d.scans) + '</td><td class="num">' + n0(d.valid) + '</td><td class="num">' + n0(d.offline_scans) + '</td><td class="num">' + (d.avg_offline_sync_secs == null ? "-" : Math.round(d.avg_offline_sync_secs / 60) + " min") + "</td><td>" + esc((d.person_name || []).join(", ")) + "</td></tr>"; })) +
            "<h3>By person</h3>" + tbl([["Person"], ["Role"], ["Scans", 1], ["Valid", 1], ["Not valid", 1], ["Devices", 1]], (r.people || []).map(function (p) { return "<tr><td>" + esc(p.person_name) + '</td><td>' + esc(p.role || "-") + '</td><td class="num">' + n0(p.scans) + '</td><td class="num">' + n0(p.valid) + '</td><td class="num">' + n0(p.rejected) + '</td><td class="num">' + n0(p.devices) + "</td></tr>"; }));
        }).catch(function (e) { $("#scReport").innerHTML = errBlock(e); });
      }
      $("#scRForm").addEventListener("submit", function (e) { e.preventDefault(); loadReport(); });
      on("scRCsv", "click", function () {
        if (!rep) return;
        download("concours-scanner-profile-" + rep.from + "-to-" + rep.to + ".csv", toCSV([["device_id", "device_id"], ["name", "name"], ["gate", "gate"], ["gates_scanned", function (d) { return (d.gates_scanned || []).join("; "); }], ["app_version", "app_version"], ["queue_size", "queue_size"], ["scans", "scans"], ["valid", "valid"], ["rejected", "rejected"], ["offline_scans", "offline_scans"], ["last_seen", "last_seen"], ["used_by", function (d) { return (d.person_name || []).join("; "); }]], rep.devices || []));
      });
      on("scRPrint", "click", function () {
        if (!rep) return;
        var html = "<h1>Scanner profile report</h1><div class=\"sub\">" + esc(rep.from) + " to " + esc(rep.to) + " - generated " + esc(fmtDT(rep.generated_at)) + "</div><table><thead><tr><th>Device</th><th>Assigned gate</th><th>Gates scanned</th><th class=\"r\">Scans</th><th class=\"r\">Valid</th><th class=\"r\">Offline</th><th>App version</th><th>Last seen</th><th>Used by</th></tr></thead><tbody>" +
          (rep.devices || []).map(function (d) { return "<tr><td>" + esc(d.name || d.device_id) + "<br>" + esc(d.device_id) + "</td><td>" + esc(d.gate || "") + "</td><td>" + esc((d.gates_scanned || []).join(", ")) + '</td><td class="r">' + n0(d.scans) + '</td><td class="r">' + n0(d.valid) + '</td><td class="r">' + n0(d.offline_scans) + "</td><td>" + esc(d.app_version || "") + "</td><td>" + esc(fmtDT(d.last_seen)) + "</td><td>" + esc((d.person_name || []).join(", ")) + "</td></tr>"; }).join("") + "</tbody></table>";
        $("#scRPrintBox").innerHTML = scPrintFrame("scFrame", scPrint("Scanner profile report", html)); scBindPrint($("#scRPrintBox")); $("#scRPrintBox").scrollIntoView();
      });
      if (RO) { on("scRefresh", "click", function () { return Promise.all([loadDevices(), loadReport()]); }); return Promise.all([loadDevices(), loadReport()]); }
      // bulk reset
      var preview = null;
      function brFilter() {
        var f = {}, ev = $("#brEv").value, ty = $("#brType").value, d = $("#brDay").value, g = $("#brGate").value.trim(), s = $("#brSerials").value.split(/[\s,;]+/).filter(Boolean);
        if (ev) f.event_id = ev; if (ty) f.ticket_type_id = ty; if (d) f.day = d; if (g) f.gate = g; if (s.length) f.serials = s;
        return f;
      }
      $("#brEv").addEventListener("change", function () {
        var ev = $("#brEv").value; $("#brType").innerHTML = '<option value="">All types of the event</option>' + ((A.cat() || {}).types || []).filter(function (t) { return t.event_id === ev; }).map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.name) + "</option>"; }).join("");
        preview = null; $("#brRun").disabled = true;
      });
      ["brType", "brDay", "brGate", "brSerials"].forEach(function (id) { $("#" + id).addEventListener("input", function () { preview = null; $("#brRun").disabled = true; }); });
      on("brPreview", "click", function () {
        var reason = $("#brReason").value.trim();
        if (reason.length < 3) { $("#brOut").innerHTML = errBlock(new Error("Enter a reason first (at least 3 characters).")); return; }
        return rpc29("admin_bulk_reset_redeemed", { p_app: APP, p_filter: brFilter(), p_reason: reason, p_preview: true, p_expect: null }).then(function (r) {
          preview = r; $("#brRun").disabled = !r.scans;
          $("#brOut").innerHTML = '<div class="notice"><b>' + n0(r.scans) + " scan(s) on " + n0(r.tickets) + " ticket(s)</b> would go back to unused. Nothing has changed yet.</div>" +
            '<div class="tablewrap"><table><thead><tr><th scope="col">Event</th><th scope="col">Ticket type</th><th scope="col" class="num">Scans</th></tr></thead><tbody>' + (r.by_type || []).map(function (x) { return "<tr><td>" + esc(x.event) + "</td><td>" + esc(x.ticket_type) + '</td><td class="num">' + n0(x.scans) + "</td></tr>"; }).join("") + "</tbody></table></div>" +
            ((r.sample || []).length ? '<p class="hint">Newest scans: ' + r.sample.slice(0, 8).map(function (x) { return esc(x.serial) + " (" + esc(x.ticket_type) + ")"; }).join(", ") + (r.scans > 8 ? " ..." : "") + "</p>" : "");
        }).catch(function (e) { preview = null; $("#brRun").disabled = true; $("#brOut").innerHTML = errBlock(e); });
      });
      on("brRun", "click", function () {
        if (!preview || !preview.scans) return;
        var n = preview.scans;
        return confirmAction({ title: "Reset " + n + " scan(s)?", danger: true, message: "These <b>" + n0(n) + "</b> scan(s) will be marked reset and the tickets can be scanned again. You can undo it from the list below.", reason: false, confirmLabel: "Reset " + n }).then(function (ok) {
          if (!ok) return;
          return rpc29("admin_bulk_reset_redeemed", { p_app: APP, p_filter: brFilter(), p_reason: $("#brReason").value.trim(), p_preview: false, p_expect: n }).then(function (r) {
            preview = null; $("#brRun").disabled = true; $("#brOut").innerHTML = '<div class="notice">Reset ' + n0(r.reset) + " scan(s) on " + n0(r.tickets) + " ticket(s).</div>"; toast("Reset " + r.reset + " scans."); return loadHistory();
          }).catch(function (e) { $("#brOut").innerHTML = errBlock(e); });
        });
      });
      function loadHistory() {
        return rpc29("admin_bulk_reset_history", { p_app: APP, p_limit: 20 }).then(function (rows) {
          $("#brHist").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">When</th><th scope="col">Reason</th><th scope="col" class="num">Scans</th><th scope="col" class="num">Tickets</th><th scope="col"><span style="position:absolute;left:-9999px">Undo</span></th></tr></thead><tbody>' +
            (rows.length ? rows.map(function (h) { return "<tr><td>" + esc(fmtDT(h.at)) + "</td><td>" + esc(h.reason) + '</td><td class="num">' + n0(h.scans) + '</td><td class="num">' + n0(h.tickets) + "</td><td>" + (h.undone ? pill("undone") : '<button type="button" class="btn ghost sm" data-undo="' + esc(h.log_id) + '">Undo</button>') + "</td></tr>"; }).join("") : emptyRow(5, "No resets yet.")) + "</tbody></table></div>";
          $$("[data-undo]").forEach(function (b) { on(b, "click", function () {
            return confirmAction({ title: "Undo this reset?", message: "The scans in this batch go back to counted (valid). Tickets scanned again since then are not changed." , confirmLabel: "Undo reset" }).then(function (reason) {
              if (!reason) return;
              return rpc29("admin_bulk_reset_undo", { p_app: APP, p_log_id: Number(b.dataset.undo), p_reason: reason }).then(function (r) { toast("Restored " + r.restored + " scans."); return loadHistory(); }).catch(function (e) { toast(e.message); });
            });
          }); });
        }).catch(function (e) { $("#brHist").innerHTML = errBlock(e); });
      }
      on("scRefresh", "click", function () { return Promise.all([loadDevices(), loadReport(), loadHistory()]); });
      A.state.timers.push(setInterval(loadDevices, 60000));
      return Promise.all([loadDevices(), loadReport(), loadHistory()]);
    });
  };

})();
