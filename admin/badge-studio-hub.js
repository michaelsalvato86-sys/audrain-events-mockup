/* Concours hub: Badge studio (2026-11-27). First draft for human review. Back end: backend/91-badge-credentials.sql (on top of the badge functions in backend/09 and the scan zones in backend/49).
   Serialized credential badges: issue a batch of named badges (exhibitor, staff, volunteer, VIP, sponsor, media, judge, entrant, parking) from a pasted list or a CSV, print a ready sheet
   (Avery 4 x 3 in, 6 per Letter page, or one badge per page) with a signed QR, reissue a lost badge, void one, and see counts and a scan log per badge.
   Loaded after admin.js, which hands over its helpers as window.ADM. Reading works for admin, support and viewer (names masked for viewers); issuing, reissuing, voiding and editing a badge type are
   admin only, enforced in the database. The claim codes are shown ONCE (they live only in the print sheet and the CSV the admin downloads). */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, fmtDT = A.fmtDT, toast = A.toast, confirmAction = A.confirmAction, on = A.on, pill = A.pill,
    emptyRow = A.emptyRow, errBlock = A.errBlock, main = function () { return A.main(); };
  var NOT_ON = "Not switched on yet - needs backend/91-badge-credentials.sql applied.";
  var ZONES = ["general", "hospitality", "parking", "shuttle", "gala", "museum", "paddock", "vip", "media", "staff", "entrant", "vendor"];
  var state = { tab: "issue", events: [], types: [], lastSheet: null };

  function r91(fn, args) {
    return A.rpc("tix", fn, args || {}).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }
  function typeOf(code) { for (var i = 0; i < state.types.length; i++) if (state.types[i].code === code) return state.types[i]; return null; }

  /* ---- QR + print sheet -------------------------------------------------------------------------------------------------------------------- */
  function loadPass() {
    if (window.AudrainPass) return Promise.resolve(window.AudrainPass);
    return new Promise(function (res, rej) {
      var s = document.createElement("script"); s.src = "../shared/pass.js"; s.async = true;
      s.onload = function () { window.AudrainPass ? res(window.AudrainPass) : rej(new Error("QR helper missing")); };
      s.onerror = function () { rej(new Error("QR helper failed to load")); };
      document.head.appendChild(s);
    });
  }
  function signEntries(serials) {   // never fails the issue: on error the sheet prints with the online-only QR
    var out = { entries: {}, note: "" };
    if (!serials.length || !window.SB) return Promise.resolve(out);
    return SB.ready.then(function () {
      if (!SB.ok) throw new Error("no connection");
      return SB.client.functions.invoke("credential/badges", { body: { serials: serials, app: APP } });
    }).then(function (r) {
      if (r.error) throw new Error("signing failed");
      ((r.data && r.data.badges) || []).forEach(function (b) { if (b && b.serial && /^AUD1\./.test(b.entry || "")) out.entries[b.serial] = b.entry; });
      if (Object.keys(out.entries).length < serials.length) out.note = "Some badges have no signed entry: those scan online only.";
      return out;
    }).catch(function (e) { out.note = "The signing service did not answer: these badges scan online only (" + (e && e.message || "error") + ")."; return out; });
  }
  function qrDataUrl(P, text) {
    return P.renderQR(null, text, { size: 340, ecc: "L", margin: 2, dark: "#000000" }).then(function (c) { return c.toDataURL("image/png"); });
  }
  function human(serial) { return String(serial || "").replace(/[^A-Z0-9]/gi, "").replace(/(.{4})(?=.)/g, "$1-"); }
  function badgeHTML(b, t, evTitle, year, qrUrl, o) {
    var color = (t && t.color) || "#1f3a5f", tc = (t && t.text_color) || "#ffffff", label = (t && t.label) || b.badge_type || "Badge";
    var name = b.name || "", sz = name.length > 26 ? 17 : name.length > 18 ? 21 : 26;
    var zones = ((t && t.zones) || []).map(function (z) { return '<span class="z">' + esc(z) + "</span>"; }).join("");
    return '<div class="badge" data-serial="' + esc(b.serial) + '"><div class="band" style="background:' + esc(color) + ";color:" + esc(tc) + '"><b>' + esc(label.toUpperCase()) + "</b><span>" + esc(evTitle || "") + (year ? " " + esc(year) : "") + "</span></div>" +
      '<div class="body"><div class="who">' + (b.photo_url ? '<img class="ph" src="' + esc(b.photo_url) + '" alt="">' : "") + '<div class="nm" style="font-size:' + sz + 'px">' + esc(name) + "</div>" +
      (b.org ? '<div class="sub">' + esc(b.org) + "</div>" : "") + (b.title ? '<div class="sub2">' + esc(b.title) + "</div>" : "") + (b.vehicle ? '<div class="sub2">' + esc(b.vehicle) + "</div>" : "") +
      '<div class="zs">' + zones + "</div></div>" +
      '<div class="qr"><img src="' + qrUrl + '" alt="Scan QR for badge ' + esc(b.serial) + '"><div class="ser">' + esc(human(b.serial)) + "</div></div></div>" +
      '<div class="foot">' + (o && o.sample ? "SAMPLE - not valid for entry" : "Scan at the gate. Lost badge: report it to the badge desk (the serial above is voided).") + "</div></div>";
  }
  function sheetHTML(items, layout) {   // items: [{html}]
    var css = "*{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#111;background:#fff}.bar{padding:10px 14px;background:#eef;border-bottom:1px solid #99a;font-size:14px}.bar button{font-size:14px;padding:6px 12px;margin-right:8px}" +
      ".sheet{display:grid;grid-template-columns:repeat(2,4in);grid-auto-rows:3in;justify-content:center;gap:0;padding:0.5in 0.25in}" +
      ".badge{width:4in;height:3in;border:1px dashed #bbb;display:flex;flex-direction:column;overflow:hidden;page-break-inside:avoid;break-inside:avoid;background:#fff}" +
      ".band{display:flex;justify-content:space-between;align-items:center;padding:6px 12px;font-size:13px;letter-spacing:.06em}.band span{font-size:11px;opacity:.9;letter-spacing:0}" +
      ".body{flex:1;display:flex;padding:8px 12px;gap:10px;min-height:0}.who{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center}.nm{font-weight:700;line-height:1.1;word-break:break-word}" +
      ".sub{font-size:14px;margin-top:4px}.sub2{font-size:12px;color:#444;margin-top:2px}.ph{width:62px;height:62px;object-fit:cover;border-radius:4px;margin-bottom:6px}" +
      ".zs{margin-top:8px}.z{display:inline-block;font-size:9px;text-transform:uppercase;border:1px solid #777;border-radius:3px;padding:1px 4px;margin:0 3px 3px 0}" +
      ".qr{width:1.75in;display:flex;flex-direction:column;align-items:center;justify-content:center}.qr img{width:1.7in;height:1.7in;image-rendering:pixelated}.ser{font:700 12px/1.2 Consolas,'Courier New',monospace;margin-top:3px;letter-spacing:.04em}" +
      ".foot{font-size:8.5px;color:#555;padding:3px 12px 5px;border-top:1px solid #ddd}" +
      "@page{size:letter;margin:0}@media print{.bar{display:none}.badge{border:1px dashed #ddd}}";
    if (layout === "one") css += ".sheet{display:block;padding:0}.badge{margin:0.5in auto;page-break-after:always}@page{size:letter;margin:0}";
    return "<!doctype html><html><head><meta charset=\"utf-8\"><title>Badge sheet</title><style>" + css + "</style></head><body><div class=\"bar\"><button onclick=\"window.print()\">Print</button>" +
      "Print at <b>100% / Actual size</b>, no margins, Avery 5392 (4 x 3 in) or plain paper. " + items.length + " badge" + (items.length === 1 ? "" : "s") + ".</div><div class=\"sheet\">" + items.join("") + "</div></body></html>";
  }
  function buildSheet(res, entries, layout, sample) {
    return loadPass().then(function (P) {
      var t = { color: res.color, text_color: res.text_color, label: res.label, zones: res.zones };
      return Promise.all((res.badges || []).map(function (b) {
        var full = entries[b.serial] ? b.qr + "|" + entries[b.serial] : b.qr;
        return qrDataUrl(P, full).then(function (u) { return badgeHTML(b, t, res.event_title, res.year, u, { sample: sample }); });
      })).then(function (items) { return sheetHTML(items, layout); });
    });
  }
  function openSheet(html) {
    state.lastSheet = html;
    var w = window.open("", "_blank");
    if (!w) { toast("The print window was blocked. Use Download sheet."); return false; }
    w.document.open(); w.document.write(html); w.document.close(); return true;
  }
  function downloadSheet(html, name) {
    var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([html], { type: "text/html" })); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  /* ---- list parsing ------------------------------------------------------------------------------------------------------------------------- */
  function csvLine(line) {
    var out = [], cur = "", q = false;
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === ",") { out.push(cur.trim()); cur = ""; } else cur += c;
    }
    out.push(cur.trim()); return out;
  }
  function parsePeople(text) {
    var lines = String(text || "").split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean), cols = ["name", "org", "title", "vehicle", "photo_url"], out = [];
    if (lines.length && /^name\s*,/i.test(lines[0])) { cols = csvLine(lines.shift()).map(function (c) { return c.toLowerCase().replace(/[^a-z_]/g, ""); }); }
    lines.forEach(function (l) {
      var f = csvLine(l), o = {}; cols.forEach(function (c, i) { if (f[i]) o[c] = f[i]; });
      if (o.name) out.push({ name: o.name, org: o.org || null, title: o.title || null, vehicle: o.vehicle || null, photo_url: o.photo_url || o.photo || null });
    });
    return out;
  }

  /* ---- view ---------------------------------------------------------------------------------------------------------------------------------- */
  VIEWS.badgestudio = function () {
    var ro = A.isRO();
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Badge studio</h1><div class="muted">Serialized badges for exhibitors, staff, volunteers, VIPs, sponsors, media, judges, entrants and parking. Every badge has its own serial and a signed QR; the gate scan enforces the zones on the badge. ' +
      (ro ? "You can see everything here but not change it." : "Claim codes are shown once, on the print sheet and in the CSV.") + '</div></div><div class="btns"><button type="button" class="btn ghost" id="bsRefresh">Refresh</button></div></div>' +
      '<div role="tablist" id="bsTabs" aria-label="Badge studio sections" style="margin:8px 0 14px">' + [["issue", "Issue badges"], ["register", "Register"], ["counts", "Counts"], ["types", "Badge types"]].filter(function (t) { return !(ro && t[0] === "issue"); })
        .map(function (t) { return '<button type="button" role="tab" class="btn sm ghost" style="margin-right:6px" data-bs="' + t[0] + '">' + t[1] + "</button>"; }).join("") + '</div>' +
      '<section class="panel"><div id="bsBody"><p class="muted" role="status">Loading...</p></div></section></div>';
    if (ro && state.tab === "issue") state.tab = "register";
    $$("#bsTabs [data-bs]").forEach(function (b) { on(b, "click", function () { state.tab = b.dataset.bs; paint(); }); });
    on($("#bsRefresh"), "click", function () { return load().then(paint); });
    return load().then(paint);
  };
  function load() {
    return Promise.all([r91("admin_badge_types", { p_app: APP }), r91("admin_ev_display_list", { p_app: APP }).catch(function () { return []; })]).then(function (r) { state.types = r[0] || []; state.events = r[1] || []; });
  }
  function paint() {
    $$("#bsTabs [data-bs]").forEach(function (b) { b.setAttribute("aria-selected", String(b.dataset.bs === state.tab)); b.classList.toggle("ghost", b.dataset.bs !== state.tab); });
    var fn = { issue: paintIssue, register: paintRegister, counts: paintCounts, types: paintTypes }[state.tab] || paintRegister;
    return Promise.resolve(fn()).catch(function (e) { $("#bsBody").innerHTML = errBlock(e); });
  }
  function typeOptions() { return state.types.filter(function (t) { return t.active; }).map(function (t) { return '<option value="' + esc(t.code) + '">' + esc(t.label) + " (" + esc(t.zones.join(", ")) + ")</option>"; }).join(""); }

  function paintIssue() {
    var evs = state.events.map(function (e) { return '<option value="' + esc(e.id) + '">' + esc(e.title) + (e.published ? "" : " (not published)") + "</option>"; }).join("");
    $("#bsBody").innerHTML = '<div class="notice warn" style="margin-bottom:12px"><b>Claim codes are shown once.</b> Issuing opens the print sheet and offers a CSV (serial, code, qr, entry). Save them: the codes cannot be looked up again. A lost badge is replaced from the Register tab (the old serial stops scanning).</div>' +
      '<form id="bsForm" class="form" novalidate>' +
      '<div class="row"><label>Event<select id="bsEvent">' + evs + '</select></label><label>Badge type<select id="bsType">' + typeOptions() + '</select></label>' +
      '<label>Batch name<input id="bsBatch" type="text" maxlength="60" placeholder="e.g. Volunteers 2027"></label><label>Layout<select id="bsLayout"><option value="six">Avery 4 x 3 in, 6 per page</option><option value="one">One badge per page</option></select></label></div>' +
      '<label>People - one per line: <span class="mono">Name, Organization, Title, Vehicle</span> (or paste a CSV with a header row: name,org,title,vehicle,photo_url)' +
      '<textarea id="bsPeople" rows="9" placeholder="Pat Lee, Acme Motors, Exhibitor, 1957 Porsche 356&#10;Sam Ortiz, Newport Rotary, Volunteer"></textarea></label>' +
      '<div class="row"><label>Or choose a CSV file <input id="bsFile" type="file" accept=".csv,text/csv,text/plain"></label><span class="hint" id="bsCount">0 people</span></div>' +
      '<p class="err" id="bsErr" role="alert"></p><div class="btns"><button type="button" class="btn" id="bsGo">Issue badges and open print sheet</button><button type="button" class="btn ghost" id="bsSample">Preview a sample sheet (no badges created)</button></div></form>' +
      '<div id="bsOut"></div>';
    var upd = function () { $("#bsCount").textContent = parsePeople($("#bsPeople").value).length + " people"; };
    on($("#bsPeople"), "input", upd);
    on($("#bsFile"), "change", function () { var f = this.files && this.files[0]; if (!f) return; var rd = new FileReader(); rd.onload = function () { $("#bsPeople").value = String(rd.result || ""); upd(); }; rd.readAsText(f); });
    on($("#bsSample"), "click", function () {
      var tp = typeOf($("#bsType").value) || state.types[0] || {};
      var res = { color: tp.color, text_color: tp.text_color, label: tp.label, zones: tp.zones, event_title: ($("#bsEvent").selectedOptions[0] || {}).textContent || "", year: "", badges: [
        { serial: "AC27-0000000001", qr: "AUDRAIN-BADGE:AC27-0000000001:SAMPLE00", name: "Sample Person", org: "Sample Organization", title: tp.label, vehicle: "1957 Porsche 356" },
        { serial: "AC27-0000000002", qr: "AUDRAIN-BADGE:AC27-0000000002:SAMPLE00", name: "A Much Longer Sample Name Here", org: "Another Organization", title: tp.label }] };
      return buildSheet(res, {}, $("#bsLayout").value, true).then(openSheet).catch(function (e) { toast(e.message || "Could not build the sample."); });
    });
    on($("#bsGo"), "click", function () {
      var err = $("#bsErr"); err.textContent = "";
      var people = parsePeople($("#bsPeople").value);
      if (!$("#bsEvent").value) { err.textContent = "Pick an event."; return; }
      if (!people.length) { err.textContent = "Add at least one person (a name on each line)."; return; }
      if (people.length > 300) { err.textContent = "Up to 300 badges at a time."; return; }
      var tp = typeOf($("#bsType").value), batch = ($("#bsBatch").value || "").trim() || (tp.label + " " + new Date().toISOString().slice(0, 10)), evTitle = ($("#bsEvent").selectedOptions[0] || {}).textContent || "";
      return confirmAction({ title: "Issue " + people.length + " " + tp.label + " badge" + (people.length === 1 ? "" : "s") + "?", reason: false, confirmLabel: "Issue badges",
        message: "Creates " + people.length + " serialized badge" + (people.length === 1 ? "" : "es") + " for <b>" + esc(evTitle) + "</b> with access to: <b>" + esc(tp.zones.join(", ")) + "</b>.<br>The claim codes are shown once." }).then(function (ok) {
        if (!ok) return;
        var go = $("#bsGo"); go.disabled = true;
        return r91("admin_issue_badges", { p_app: APP, p_event_id: $("#bsEvent").value, p_badge_type: tp.code, p_batch: batch.replace(/[^A-Za-z0-9 ._-]/g, "-"), p_people: people, p_note: "issued in the Badge studio" }).then(function (res) {
          res.event_title = evTitle;
          return signEntries(res.badges.map(function (b) { return b.serial; })).then(function (sg) {
            var layout = $("#bsLayout").value;
            return buildSheet(res, sg.entries, layout, false).then(function (html) {
              var opened = openSheet(html);
              var rows = res.badges.map(function (b) { var en = sg.entries[b.serial] || ""; return { serial: b.serial, code: b.code, qr: en ? b.qr + "|" + en : b.qr, entry: en, name: b.name, org: b.org || "", title: b.title || "" }; });
              var csv = A.toCSV([["serial", "serial"], ["code", "code"], ["qr", "qr"], ["entry", "entry"], ["name", "name"], ["org", "org"], ["title", "title"]], rows);
              A.download("concours-badges-" + res.badge_type + "-" + A.todayStr() + ".csv", csv);
              $("#bsOut").innerHTML = '<div class="notice ok" role="status"><b>' + res.count + " badge" + (res.count === 1 ? "" : "s") + " issued</b> (batch " + esc(res.batch) + "). " + (opened ? "The print sheet opened in a new tab. " : "") + "The CSV downloaded. " +
                (sg.note ? "<b>" + esc(sg.note) + "</b> " : "Every badge carries a signed entry, so gate phones can check them with no signal. ") +
                '<button type="button" class="btn ghost sm" id="bsAgain">Open print sheet again</button> <button type="button" class="btn ghost sm" id="bsDl">Download sheet</button></div>';
              on($("#bsAgain"), "click", function () { openSheet(html); }); on($("#bsDl"), "click", function () { downloadSheet(html, "concours-badge-sheet-" + A.todayStr() + ".html"); });
              res = null; rows = null; $("#bsPeople").value = ""; upd();
            });
          });
        }).catch(function (e) { err.textContent = e.message || "Could not issue the badges."; }).then(function () { go.disabled = false; });
      });
    });
  }

  function statusPill(r) {
    if (r.replaced) return pill("Replaced", "warn");
    if (r.status === "void" || r.badge_void_at) return pill("Void", "bad");
    if (r.status === "stock") return pill("Unclaimed", "");
    return pill("Active", "ok");
  }
  function paintRegister() {
    var ro = A.isRO();
    $("#bsBody").innerHTML = '<div class="row"><label>Type<select id="brType"><option value="">All types</option>' + state.types.map(function (t) { return '<option value="' + esc(t.code) + '">' + esc(t.label) + "</option>"; }).join("") + "</select></label>" +
      '<label>Search<input id="brQ" type="search" placeholder="serial, name, organization, vehicle"></label><button type="button" class="btn ghost" id="brGo">Search</button></div><div id="brList"><p class="muted" role="status">Loading...</p></div>';
    var run = function () {
      return r91("admin_badge_register", { p_app: APP, p_type: $("#brType").value || null, p_search: $("#brQ").value || null, p_limit: 300 }).then(function (rows) {
        $("#brList").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Serial</th><th scope="col">Type</th><th scope="col">Name</th><th scope="col">Organization</th><th scope="col">Status</th><th scope="col" class="num">Tickets</th><th scope="col" class="num">Scans</th><th scope="col">Last scan</th>' +
          (ro ? "" : '<th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th>') + "</tr></thead><tbody>" +
          (rows.length ? rows.map(function (r) {
            return '<tr><td class="mono">' + esc(r.serial) + '</td><td><span class="chip" style="background:' + esc(r.color || "#999") + ";color:" + esc(r.text_color || "#fff") + ';padding:1px 8px;border-radius:10px;font-size:12px">' + esc(r.label || r.badge_type) + "</span></td><td>" + esc(r.holder_name || "") +
              "</td><td>" + esc(r.org || "") + "</td><td>" + statusPill(r) + '</td><td class="num">' + r.live_tickets + '</td><td class="num">' + r.scans + "</td><td>" + (r.last_scan_at ? esc(fmtDT(r.last_scan_at)) + " " + esc(r.last_result || "") + (r.last_gate ? " - " + esc(r.last_gate.replace(/^AUDRAIN-CHECKIN:/, "")) : "") : "-") + "</td>" +
              '<td class="btns">' + '<button type="button" class="btn ghost sm" data-log="' + esc(r.serial) + '">Scan log</button>' +
              (ro || r.replaced || r.status === "void" || r.badge_void_at ? "" : ' <button type="button" class="btn ghost sm" data-re="' + esc(r.serial) + '">Reissue</button> <button type="button" class="btn danger sm" data-vd="' + esc(r.serial) + '">Void</button>') + "</td></tr>";
          }).join("") : emptyRow(ro ? 8 : 9, "No badges issued yet.")) + "</tbody></table></div>";
        $$("[data-log]").forEach(function (b) { on(b, "click", function () { return showLog(b.dataset.log); }); });
        $$("[data-re]").forEach(function (b) { on(b, "click", function () { return reissue(b.dataset.re, rows); }); });
        $$("[data-vd]").forEach(function (b) { on(b, "click", function () { return voidIt(b.dataset.vd); }); });
        A.roSweep && A.roSweep();
      });
    };
    on($("#brGo"), "click", function () { return run().catch(function (e) { $("#brList").innerHTML = errBlock(e); }); });
    on($("#brQ"), "keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); $("#brGo").click(); } });
    return run();
  }
  function showLog(serial) {
    return r91("admin_badge_log", { p_app: APP, p_serial: serial, p_limit: 100 }).then(function (l) {
      var rows = (l.scans || []).map(function (s) { return "<tr><td>" + esc(fmtDT(s.at)) + "</td><td>" + esc((s.gate || "").replace(/^AUDRAIN-CHECKIN:/, "")) + "</td><td>" + esc(s.zone || "") + "</td><td>" + esc(s.result) + "</td><td>" + esc(s.direction || "") + "</td><td>" + (s.offline ? "offline" : "online") + "</td></tr>"; }).join("");
      var body = '<div class="tablewrap"><table><thead><tr><th>When</th><th>Gate</th><th>Zone</th><th>Result</th><th>Direction</th><th>Mode</th></tr></thead><tbody>' + (rows || emptyRow(6, "Not scanned yet.")) + "</tbody></table></div>";
      return A.openDialog({ title: "Scan log " + serial, wide: true, body: body, buttons: [{ label: "Close", value: "cancel", cls: "ghost" }] });
    }).catch(function (e) { toast(e.message || "Could not load the log."); });
  }
  function voidIt(serial) {
    return confirmAction({ title: "Void badge " + serial + "?", danger: true, confirmLabel: "Void badge", message: "The printed code on badge <b class=\"mono\">" + esc(serial) + "</b> stops working for good, online and offline. This cannot be undone." }).then(function (why) {
      if (!why) return;
      return r91("admin_void_badge", { p_app: APP, p_serial: serial, p_reason: typeof why === "string" ? why : "voided in the Badge studio" }).then(function () { toast("Badge " + serial + " voided."); return paintRegister(); });
    }).catch(function (e) { toast(e.message || "Could not void."); });
  }
  function reissue(serial, rows) {
    var row = (rows || []).filter(function (r) { return r.serial === serial; })[0] || {};
    return confirmAction({ title: "Reissue badge " + serial + "?", confirmLabel: "Void and reissue", danger: true,
      message: "Voids <b class=\"mono\">" + esc(serial) + "</b> (it stops scanning, online and offline) and creates a NEW serial for the same person with the same access. The new badge's print sheet opens next." }).then(function (why) {
      if (!why) return;
      return r91("admin_reissue_badge", { p_app: APP, p_serial: serial, p_reason: typeof why === "string" ? why : "reissued in the Badge studio" }).then(function (res) {
        var tp = typeOf(row.badge_type) || {};
        var sheet = { color: tp.color, text_color: tp.text_color, label: tp.label, zones: tp.zones, event_title: "", year: row.year || "", badges: res.badges };
        return signEntries(res.badges.map(function (b) { return b.serial; })).then(function (sg) {
          return buildSheet(sheet, sg.entries, "six", false).then(function (html) { openSheet(html); toast("Reissued as " + res.badges[0].serial + ". The old serial no longer scans."); return paintRegister(); });
        });
      });
    }).catch(function (e) { toast(e.message || "Could not reissue."); });
  }

  function paintCounts() {
    $("#bsBody").innerHTML = '<div class="row"><label>Day<input id="bcDay" type="date" value="' + A.todayStr() + '"></label><button type="button" class="btn ghost" id="bcGo">Show</button></div><div id="bcOut"><p class="muted" role="status">Loading...</p></div>';
    var run = function () {
      return r91("admin_badge_counts", { p_app: APP, p_day: $("#bcDay").value || null }).then(function (c) {
        var t = c.totals || {};
        $("#bcOut").innerHTML = '<p class="hint">Scanned in and inside now count valid scans on ' + esc(c.day) + '. Refused counts wrong-zone, revoked and unknown scans that day.</p><div class="tablewrap"><table><thead><tr><th scope="col">Badge type</th><th scope="col">Access zones</th><th scope="col" class="num">Issued</th><th scope="col" class="num">Active</th><th scope="col" class="num">Void</th><th scope="col" class="num">Scanned in</th><th scope="col" class="num">Inside now</th><th scope="col" class="num">Refused</th></tr></thead><tbody>' +
          (c.types || []).map(function (r) { return "<tr><td><b>" + esc(r.label) + '</b></td><td class="muted">' + esc((r.zones || []).join(", ")) + '</td><td class="num">' + r.issued + '</td><td class="num">' + r.active + '</td><td class="num">' + r.voided + '</td><td class="num">' + r.scanned_in + '</td><td class="num">' + r.inside_now + '</td><td class="num">' + r.refused + "</td></tr>"; }).join("") +
          '</tbody><tfoot><tr><th scope="row" colspan="2">All badges</th><th class="num">' + t.issued + '</th><th class="num">' + t.active + '</th><th class="num">' + t.voided + '</th><th class="num">' + t.scanned_in + '</th><th class="num">' + t.inside_now + '</th><th class="num">' + t.refused + "</th></tr></tfoot></table></div>";
      }).catch(function (e) { $("#bcOut").innerHTML = errBlock(e); });
    };
    on($("#bcGo"), "click", run); return run();
  }

  function paintTypes() {
    var ro = A.isRO();
    $("#bsBody").innerHTML = '<p class="hint">Access zones are what the gate scan checks (a gate has one zone; the badge must carry it). These are first-draft defaults: confirm them with Curtis before badges are printed for real.' + (ro ? "" : " Changing the zones of a type updates the badge ticket on the next issue.") + '</p><div class="tablewrap"><table><thead><tr><th scope="col">Type</th><th scope="col">Colour</th><th scope="col">Access zones</th><th scope="col">Active</th>' + (ro ? "" : '<th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th>') + "</tr></thead><tbody>" +
      state.types.map(function (t) { return '<tr><td><b>' + esc(t.label) + '</b> <span class="muted mono">' + esc(t.code) + '</span></td><td><span class="chip" style="background:' + esc(t.color) + ';color:' + esc(t.text_color) + ';padding:1px 10px;border-radius:10px">' + esc(t.color) + "</span></td><td>" + esc(t.zones.join(", ")) + "</td><td>" + (t.active ? pill("yes", "ok") : pill("no")) + "</td>" + (ro ? "" : '<td><button type="button" class="btn ghost sm" data-et="' + esc(t.code) + '">Edit zones</button></td>') + "</tr>"; }).join("") + "</tbody></table></div>";
    $$("[data-et]").forEach(function (b) { on(b, "click", function () { return editType(b.dataset.et); }); });
  }
  function editType(code) {
    var t = typeOf(code); if (!t) return;
    var boxes = ZONES.map(function (z) { return '<label style="display:inline-block;margin:0 12px 6px 0"><input type="checkbox" data-z="' + z + '"' + (t.zones.indexOf(z) >= 0 ? " checked" : "") + "> " + z + "</label>"; }).join("");
    return A.openDialog({ title: "Edit " + t.label + " badge zones", body: '<div id="etZones">' + boxes + '</div><p class="hint">Pick at least one zone.</p>',
      buttons: [{ label: "Save zones", value: "ok", cls: "primary" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!$$("[data-z]", b).some(function (c) { return c.checked; })) return "Pick at least one zone."; },
      collect: function (b) { return $$("[data-z]", b).filter(function (c) { return c.checked; }).map(function (c) { return c.dataset.z; }); } }).then(function (zs) {
      if (!zs || zs === "cancel") return;
      return r91("admin_save_badge_type", { p_app: APP, p: { code: code, zones: zs } }).then(function (r) { state.types = r; toast("Saved."); return paintTypes(); });
    }).catch(function (e) { toast(e.message || "Could not save."); });
  }
})();
