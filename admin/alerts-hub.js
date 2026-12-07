/* Concours hub: Venue locations (GPS), Attendee announcements and Staff dispatch (2026-11-27). First draft for human review.
   Back end: backend/76-venue-locations.sql, 77-attendee-announcements.sql, 78-staff-dispatch.sql. Three separate pages, each with its own switch (tix.brands.features:
   venue_locations, attendee_announce, staff_dispatch). Nothing here sends a push, an email or an SMS: announcements reach ticket holders in the app and on the tickets page;
   a dispatch shows in the staff app's alerts and incident feed. Real Concours places have NO coordinates yet: they are listed as "needs Michael/Curtis to enter" and are set here by
   clicking the map. Reading needs a staff login (viewer is read only); changes are admin only, enforced in the database. Loaded after admin.js, which hands over its helpers as window.ADM. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, toast = A.toast, confirmAction = A.confirmAction, on = A.on, pill = A.pill,
    emptyRow = A.emptyRow, errBlock = A.errBlock, fmtDT = A.fmtDT, main = function () { return A.main(); };
  var NOT_ON = "Not switched on yet - needs backend/76, 77 and 78 applied.";
  function call(schema, fn, args) {
    return A.rpc(schema, fn, args).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }
  var KINDS = [["parking", "Parking field"], ["accessible", "Accessible parking"], ["gate", "Gate"], ["stage", "Stage"], ["restroom", "Restrooms"], ["first_aid", "First aid"], ["shuttle_stop", "Shuttle stop"],
    ["food", "Food"], ["vendor", "Vendor"], ["info", "Information"], ["vip", "VIP"], ["other", "Other"]];
  function kindLabel(k) { var x = KINDS.filter(function (o) { return o[0] === k; })[0]; return x ? x[1] : k; }
  function opt(v, label, sel) { return '<option value="' + esc(v) + '"' + (sel ? " selected" : "") + ">" + esc(label) + "</option>"; }
  function loadLeaflet() {
    if (window.L) return Promise.resolve();
    return new Promise(function (res, rej) {
      var l = document.createElement("link"); l.rel = "stylesheet"; l.href = "../order/leaflet.css"; document.head.appendChild(l);
      var sc = document.createElement("script"); sc.src = "../order/leaflet.js"; sc.onload = res; sc.onerror = function () { rej(new Error("The map library could not load.")); }; document.head.appendChild(sc);
    });
  }
  function ago(iso) { if (!iso) return ""; var s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000)); if (s < 90) return s + " s ago"; if (s < 5400) return Math.round(s / 60) + " min ago"; return Math.round(s / 3600) + " h ago"; }
  function navLinks(nav) { return nav ? '<a href="' + esc(nav.apple) + '" target="_blank" rel="noopener">Apple Maps</a> &middot; <a href="' + esc(nav.google) + '" target="_blank" rel="noopener">Google Maps</a>' : ""; }

  // ===================================================================== 1. Venue locations (GPS)
  VIEWS.venues = function () {
    var ro = A.isRO(), map = null, marker = null, DEFAULT = [41.4776, -71.3395];   // Fort Adams area, only the starting view of the map, never saved
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Venue locations (GPS)</h1><div class="muted">Parking fields, gates, stages, restrooms, first aid and shuttle stops. Guests get a tap-to-navigate link on the public ' +
      '<a href="../order/parking.html" target="_blank" rel="noopener">Parking and directions</a> page; staff pick from the same list when they send a dispatch. ' +
      'The real Concours places are not entered yet: rows marked "needs entry" are for Michael or Curtis to set by clicking the map. Rows marked DEMO are placeholders only and never show to the public unless the page is opened with ?demo=1.</div></div>' +
      '<div class="btns"><a class="btn ghost" href="../order/parking.html?demo=1" target="_blank" rel="noopener">Open the public page (with demo points)</a><button type="button" class="btn ghost" id="lcRefresh">Refresh</button></div></div>' +
      '<section class="panel"><h2>Locations</h2><div id="lcList"><p class="muted" role="status">Loading...</p></div></section>' +
      (ro ? "" : '<section class="panel" id="lcEditor"><h2 id="lcEdTitle">Add or set a location</h2><p class="hint">Click the map to place the point, or type the latitude and longitude. A point can be moved later by choosing Edit.</p>' +
        '<form id="lcForm" class="form" novalidate><input type="hidden" id="lcId"><label>Name<input id="lcName" maxlength="120" required></label>' +
        '<label>Type<select id="lcKind">' + KINDS.map(function (k) { return opt(k[0], k[1]); }).join("") + '</select></label>' +
        '<label>Latitude<input id="lcLat" inputmode="decimal" placeholder="41.4776"></label><label>Longitude<input id="lcLng" inputmode="decimal" placeholder="-71.3395"></label>' +
        '<label class="wide">Notes (shown to guests)<input id="lcNotes" maxlength="500"></label>' +
        '<label><input type="checkbox" id="lcPublic" checked> Show on the public page</label>' +
        '<div id="lcMap" class="wide" role="region" aria-label="Map: click to place the point" style="height:320px;border:1px solid #d6dde3;border-radius:10px"></div>' +
        '<p class="err wide" id="lcErr" role="alert"></p><div class="btns wide"><button type="submit" class="btn">Save location</button><button type="button" class="btn ghost" id="lcClear">Clear form</button></div></form></section>') + "</div>";
    var rows = [];
    function setPoint(lat, lng, pan) {
      if (!map) return;
      if (marker) marker.setLatLng([lat, lng]); else marker = window.L.marker([lat, lng]).addTo(map);
      if (pan) map.setView([lat, lng], Math.max(map.getZoom(), 17));
    }
    function clearForm() {
      ["lcId", "lcName", "lcLat", "lcLng", "lcNotes"].forEach(function (i) { $("#" + i).value = ""; }); $("#lcPublic").checked = true; $("#lcKind").value = "parking"; $("#lcErr").textContent = "";
      $("#lcEdTitle").textContent = "Add or set a location"; if (marker && map) { map.removeLayer(marker); marker = null; }
    }
    function load() {
      return call("ops", "admin_locations", { p_app: APP }).then(function (d) {
        rows = d.locations || [];
        $("#lcList").innerHTML = (d.enabled ? "" : '<div class="notice" role="status">The venue locations switch is OFF: the public page shows nothing until it is switched on.</div>') +
          '<div class="tablewrap"><table><thead><tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Position</th><th scope="col">Public</th><th scope="col">Navigate</th>' +
          (ro ? "" : '<th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th>') + "</tr></thead><tbody>" +
          (rows.length ? rows.map(function (l) {
            return "<tr><td><b>" + esc(l.name) + "</b>" + (l.demo ? " " + pill("demo", "warn") : "") + (l.needs_entry ? " " + pill("needs entry", "warn") : "") + (l.active ? "" : " " + pill("hidden")) +
              (l.notes ? '<div class="muted">' + esc(l.notes) + "</div>" : "") + "</td><td>" + esc(kindLabel(l.kind)) + "</td><td>" +
              (l.lat != null ? esc(Number(l.lat).toFixed(5) + ", " + Number(l.lng).toFixed(5)) : '<span class="muted">not set</span>') + "</td><td>" + (l.public && l.active ? pill("yes", "ok") : pill("no")) + "</td><td>" + navLinks(l.nav) + "</td>" +
              (ro ? "" : "<td>" + (l.demo ? "" : '<button type="button" class="btn ghost sm" data-edit="' + esc(l.id) + '">' + (l.needs_entry ? "Set position" : "Edit") + "</button> ") +
                '<button type="button" class="btn ghost sm" data-del="' + esc(l.id) + '">' + (l.demo ? "Remove demo row" : "Hide") + "</button></td>") + "</tr>";
          }).join("") : emptyRow(ro ? 5 : 6, "No locations yet.")) + "</tbody></table></div>";
        $$("[data-edit]").forEach(function (b) {
          on(b, "click", function () {
            var l = rows.filter(function (x) { return x.id === b.dataset.edit; })[0]; if (!l) return;
            $("#lcId").value = l.id; $("#lcName").value = l.needs_entry ? l.name.replace(/\s*-\s*needs Michael\/Curtis to enter\s*$/i, "") : l.name; $("#lcKind").value = l.kind; $("#lcNotes").value = l.notes || "";
            $("#lcLat").value = l.lat != null ? l.lat : ""; $("#lcLng").value = l.lng != null ? l.lng : ""; $("#lcPublic").checked = !!l.public; $("#lcEdTitle").textContent = "Edit " + l.name;
            if (l.lat != null) setPoint(l.lat, l.lng, true);
            $("#lcEditor").scrollIntoView({ behavior: "smooth", block: "start" });
          });
        });
        $$("[data-del]").forEach(function (b) {
          on(b, "click", function () {
            var l = rows.filter(function (x) { return x.id === b.dataset.del; })[0];
            return confirmAction({ title: l && l.demo ? "Remove this demo row?" : "Hide this location?", message: l && l.demo ? "The demo placeholder is deleted." : "Guests and staff stop seeing it. It can be shown again by editing it.", confirmLabel: l && l.demo ? "Remove" : "Hide", reason: false }).then(function (ok) {
              if (!ok) return;
              return call("ops", "admin_delete_location", { p_app: APP, p_id: b.dataset.del }).then(function () { toast("Saved."); return load(); });
            }).catch(function (e) { toast(e.message || "Could not save."); });
          });
        });
        A.roSweep && A.roSweep();
      }).catch(function (e) { $("#lcList").innerHTML = e.notOn ? '<div class="notice" role="status">' + esc(e.message) + "</div>" : errBlock(e); });
    }
    on($("#lcRefresh"), "click", load);
    if (!ro) {
      loadLeaflet().then(function () {
        map = window.L.map("lcMap").setView(DEFAULT, 15);
        window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap contributors" }).addTo(map);
        map.on("click", function (ev) { $("#lcLat").value = ev.latlng.lat.toFixed(6); $("#lcLng").value = ev.latlng.lng.toFixed(6); setPoint(ev.latlng.lat, ev.latlng.lng, false); });
      }).catch(function () { var m = $("#lcMap"); if (m) m.textContent = "The map could not load. Type the latitude and longitude instead."; });
      on($("#lcClear"), "click", clearForm);
      $("#lcForm").addEventListener("submit", function (ev) {
        ev.preventDefault();
        var lat = $("#lcLat").value.trim(), lng = $("#lcLng").value.trim(), err = $("#lcErr"); err.textContent = "";
        if ((lat === "") !== (lng === "")) { err.textContent = "Give both a latitude and a longitude, or leave both empty."; return; }
        if (lat !== "" && (isNaN(+lat) || isNaN(+lng) || +lat < -90 || +lat > 90 || +lng < -180 || +lng > 180)) { err.textContent = "That position is not valid."; return; }
        var p = { id: $("#lcId").value || null, name: $("#lcName").value.trim(), kind: $("#lcKind").value, lat: lat === "" ? null : +lat, lng: lng === "" ? null : +lng, notes: $("#lcNotes").value.trim(), "public": $("#lcPublic").checked };
        if (!p.name) { err.textContent = "Give the location a name."; return; }
        return call("ops", "admin_upsert_location", { p_app: APP, p: p }).then(function () { toast("Location saved."); clearForm(); return load(); }).catch(function (e) { err.textContent = e.message || "Could not save."; });
      });
    }
    return load();
  };

  // ===================================================================== 2. Attendee announcements
  var PRESETS = [["all", "All ticket holders", { all: true }], ["gala", "Gala guests", { zones: ["gala"] }], ["vip", "VIP and hospitality", { zones: ["hospitality", "vip"] }],
    ["parking", "Parking pass holders", { zones: ["parking"] }], ["shuttle", "Shuttle riders", { zones: ["shuttle"] }], ["in", "Checked in (already inside)", { checked_in: true }], ["notin", "Not checked in yet", { checked_in: false }]];
  function presetOf(seg) { var s = JSON.stringify(seg || {}); var m = PRESETS.filter(function (p) { return JSON.stringify(p[2]) === s; })[0]; return m ? m[1] : "Custom: " + s; }
  VIEWS.announce = function () {
    var ro = A.isRO();
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Attendee announcements</h1><div class="muted">Short messages to ticket holders, like "Car unveiling in 10 minutes at the Main Stage": pick who gets it, preview, approve, and send now or in a number of minutes. ' +
      'It reaches people inside the app and on their tickets page. <b>No push, email or text is sent</b> (the push sender is not built and the email provider is off). ' +
      'Until real sends are switched on, only demo events can send, and nothing posts to the public News tab.</div></div><div class="btns"><button type="button" class="btn ghost" id="anRefresh">Refresh</button></div></div>' +
      '<div id="anNotice"></div><section class="panel"><h2>Messages</h2><div id="anList"><p class="muted" role="status">Loading...</p></div></section>' +
      (ro ? "" : '<section class="panel"><h2>New message</h2><form id="anForm" class="form" novalidate><label>Event<select id="anEvent"></select></label>' +
        '<label>Who gets it<select id="anWho">' + PRESETS.map(function (p) { return opt(p[0], p[1]); }).join("") + '</select></label>' +
        '<label class="wide">Title (short)<input id="anTitle" maxlength="120" placeholder="Car unveiling in 10 minutes"></label>' +
        '<label class="wide">Details<input id="anBody" maxlength="500" placeholder="Main Stage, front of the show field"></label>' +
        '<label>Where<select id="anLoc"><option value="">No location</option></select></label>' +
        '<label><input type="checkbox" id="anPublic"> Also show on the public page (only when it goes to everyone)</label>' +
        '<p class="err wide" id="anErr" role="alert"></p><div class="btns wide"><button type="submit" class="btn">Save as draft</button></div></form></section>') + "</div>";
    var data = { announcements: [] };
    function row(a) {
      var st = a.status === "approved" ? (a.seconds_to_send > 0 ? pill("Scheduled in " + Math.ceil(a.seconds_to_send / 60) + " min", "warn") : pill("Sending", "warn")) : a.status === "sent" ? pill("Sent", "ok") : a.status === "cancelled" ? pill("Cancelled") : pill("Draft");
      return "<tr><td><b>" + esc(a.title) + "</b>" + (a.demo ? " " + pill("demo", "warn") : "") + (a.body ? '<div class="muted">' + esc(a.body) + "</div>" : "") + (a.location ? '<div class="muted">At ' + esc(a.location) + "</div>" : "") + "</td><td>" + esc(a.event || "All events") +
        "</td><td>" + esc(presetOf(a.segment)) + "</td><td>" + st + "</td><td>" + (a.recipients != null ? esc(a.recipients) + " people" : "-") + (a.sent_at ? '<div class="muted">' + esc(fmtDT(a.sent_at)) + "</div>" : "") + "</td>" +
        (ro ? "" : "<td>" + (a.status === "draft" ? '<button type="button" class="btn ghost sm" data-prev="' + esc(a.id) + '">Preview</button> <button type="button" class="btn ghost sm" data-appr="' + esc(a.id) + '">Approve...</button> ' : "") +
          (a.status === "draft" || a.status === "approved" ? '<button type="button" class="btn ghost sm" data-canc="' + esc(a.id) + '">Cancel</button>' : "") + "</td>") + "</tr>";
    }
    function load() {
      return call("tix", "admin_announce_list", { p_app: APP }).then(function (d) {
        data = d;
        $("#anNotice").innerHTML = (d.enabled ? "" : '<div class="notice" role="status">The attendee announcements switch is OFF.</div>') +
          (d.real_sends_allowed ? '<div class="notice" role="status">Real sends are switched ON.</div>' : '<div class="notice" role="status">Real sends are OFF: only demo events can send, and nothing posts to the News tab.</div>');
        $("#anList").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Message</th><th scope="col">Event</th><th scope="col">Audience</th><th scope="col">Status</th><th scope="col">Reached</th>' +
          (ro ? "" : '<th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th>') + "</tr></thead><tbody>" +
          ((d.announcements || []).length ? d.announcements.map(row).join("") : emptyRow(ro ? 5 : 6, "No messages yet.")) + "</tbody></table></div>" +
          '<h3 style="margin:14px 0 6px">Send log</h3><div class="tablewrap"><table><thead><tr><th scope="col">When</th><th scope="col">What</th><th scope="col">By</th><th scope="col">Detail</th></tr></thead><tbody>' +
          ((d.log || []).length ? d.log.slice(0, 30).map(function (g) { return "<tr><td>" + esc(fmtDT(g.at)) + "</td><td>" + esc(g.action) + "</td><td>" + esc(g.by || "system") + "</td><td>" + esc(g.detail || "") + "</td></tr>"; }).join("") : emptyRow(4, "Nothing logged yet.")) + "</tbody></table></div>";
        $$("[data-prev]").forEach(function (b) {
          on(b, "click", function () {
            return call("tix", "admin_announce_preview", { p_app: APP, p_id: b.dataset.prev }).then(function (p) {
              return A.openDialog({ title: "Preview", body: '<p><b>' + esc(p.title) + "</b></p><p>" + esc(p.body || "") + "</p>" + (p.location ? "<p>At " + esc(p.location.name) + " " + navLinks(p.location.nav) + "</p>" : "") +
                "<p>Reaches <b>" + esc(p.people) + " people</b> (" + esc(p.tickets) + " tickets). " + (p.would_send_blocked ? "<b>" + esc(p.blocked_reason) + "</b>" : "Ready to approve.") + "</p>" });
            }).catch(function (e) { toast(e.message || "Could not preview."); });
          });
        });
        $$("[data-appr]").forEach(function (b) {
          on(b, "click", function () {
            return A.openDialog({ title: "Approve and send", body: '<p>Send this message now, or in a number of minutes.</p><label>Send in (minutes, 0 = now)<input id="anMin" type="number" min="0" max="10080" value="0"></label>', buttons: [{ label: "Approve and send", value: "ok", cls: "primary" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
              collect: function (b) { var m = parseInt(($("#anMin", b) || {}).value || "0", 10); return isNaN(m) || m < 0 ? 0 : m; } }).then(function (m) {
              if (m === null || m === undefined) return;
              return call("tix", "admin_announce_approve", { p_app: APP, p_id: b.dataset.appr, p_in_minutes: m }).then(function () { toast(m ? "Scheduled." : "Sent in the app."); return load(); });
            }).catch(function (e) { toast(e.message || "Could not approve."); });
          });
        });
        $$("[data-canc]").forEach(function (b) {
          on(b, "click", function () {
            return confirmAction({ title: "Cancel this message?", message: "It will not be sent.", confirmLabel: "Cancel message", reason: false }).then(function (ok) {
              if (!ok) return; return call("tix", "admin_announce_cancel", { p_app: APP, p_id: b.dataset.canc }).then(function () { toast("Cancelled."); return load(); });
            }).catch(function (e) { toast(e.message || "Could not cancel."); });
          });
        });
        A.roSweep && A.roSweep();
      }).catch(function (e) { $("#anList").innerHTML = e.notOn ? '<div class="notice" role="status">' + esc(e.message) + "</div>" : errBlock(e); });
    }
    on($("#anRefresh"), "click", load);
    if (!ro) {
      A.loadCatalog().then(function (cat) { $("#anEvent").innerHTML = opt("", "All events") + (cat.events || []).map(function (e) { return opt(e.id, e.title); }).join(""); });
      call("ops", "admin_locations", { p_app: APP }).then(function (d) { $("#anLoc").innerHTML = opt("", "No location") + (d.locations || []).filter(function (l) { return l.lat != null; }).map(function (l) { return opt(l.id, l.name); }).join(""); }).catch(function () {});
      $("#anForm").addEventListener("submit", function (ev) {
        ev.preventDefault(); var err = $("#anErr"); err.textContent = "";
        var preset = PRESETS.filter(function (p) { return p[0] === $("#anWho").value; })[0];
        var p = { title: $("#anTitle").value.trim(), body: $("#anBody").value.trim(), event_id: $("#anEvent").value || null, location_id: $("#anLoc").value || null, segment: preset[2], show_public: $("#anPublic").checked };
        if (!p.title) { err.textContent = "Give the message a short title."; return; }
        return call("tix", "admin_announce_save", { p_app: APP, p: p }).then(function () { toast("Saved as a draft. Preview, then approve."); $("#anTitle").value = ""; $("#anBody").value = ""; return load(); }).catch(function (e) { err.textContent = e.message || "Could not save."; });
      });
    }
    var t = setInterval(function () { if (!document.getElementById("anList")) { clearInterval(t); return; } load(); }, 30000);
    return load();
  };

  // ===================================================================== 3. Staff dispatch
  var D_KINDS = [["help", "Help needed"], ["medical", "Medical"], ["security", "Security"], ["parking", "Parking"], ["hospitality", "Hospitality"], ["av", "AV and sound"], ["lost_child", "Lost child"],
    ["facilities", "Facilities"], ["vip", "VIP"], ["other", "Other"]];
  var TEAMS = ["field", "gates", "guest", "ops", "parking", "town", "vip"];
  function dKind(k) { var x = D_KINDS.filter(function (o) { return o[0] === k; })[0]; return x ? x[1] : k; }
  function stPill(s) { return s === "resolved" ? pill("Resolved", "ok") : s === "cancelled" ? pill("Cancelled") : s === "open" ? pill("Open", "warn") : pill(s === "en_route" ? "En route" : s === "on_scene" ? "On scene" : "Acknowledged", "warn"); }
  VIEWS.dispatch = function () {
    var ro = A.isRO(), locs = [];
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Staff dispatch</h1><div class="muted">Ping help, a team or a person to a place. Each ping shows in the staff app\'s alerts list and incident feed, and the log below shows who answered and how fast. ' +
      'No push is sent yet (the push sender is not built). Staff in the field answer from the app; admins can answer here.</div></div><div class="btns"><button type="button" class="btn ghost" id="dsRefresh">Refresh</button></div></div>' +
      '<div id="dsStats"></div><section class="panel"><h2>Dispatches</h2><div id="dsList"><p class="muted" role="status">Loading...</p></div></section>' +
      (ro ? "" : '<section class="panel"><h2>Send a ping</h2><form id="dsForm" class="form" novalidate><label>Type<select id="dsKind">' + D_KINDS.map(function (k) { return opt(k[0], k[1]); }).join("") + "</select></label>" +
        '<label>Priority<select id="dsPri"><option value="normal">Normal</option><option value="urgent">Urgent</option><option value="critical">Critical</option></select></label>' +
        '<label>To<select id="dsTeam"><option value="">Everyone on staff</option>' + TEAMS.map(function (t) { return opt(t, "Team: " + t); }).join("") + "</select></label>" +
        '<label>Where<select id="dsLoc"><option value="">No location</option></select></label>' +
        '<label class="wide">What is needed<input id="dsMsg" maxlength="500" placeholder="Guest feeling faint, first aid please"></label>' +
        '<p class="err wide" id="dsErr" role="alert"></p><div class="btns wide"><button type="submit" class="btn">Send ping</button></div></form></section>') + "</div>";
    function respond(id, status) {
      return call("staff", "dispatch_respond", { p_id: id, p_status: status, p_note: null }).then(function () { toast("Saved."); return load(); }).catch(function (e) { toast(e.message || "Could not save."); });
    }
    function load() {
      return call("staff", "admin_dispatch_list", { p_app: APP }).then(function (d) {
        var s = d.stats || {};
        $("#dsStats").innerHTML = (d.enabled ? "" : '<div class="notice" role="status">The staff dispatch switch is OFF.</div>') +
          '<div class="tiles">' + A.tile("Open", String(s.open || 0)) + A.tile("Resolved", String(s.resolved || 0)) + A.tile("Average time to acknowledge", s.avg_seconds_to_ack == null ? "-" : Math.round(s.avg_seconds_to_ack) + " s") +
          A.tile("Average time to resolve", s.avg_minutes_to_resolve == null ? "-" : s.avg_minutes_to_resolve + " min") + "</div>";
        var rows = d.dispatches || [];
        $("#dsList").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Ping</th><th scope="col">Where</th><th scope="col">To</th><th scope="col">Status</th><th scope="col">Who answered</th>' +
          (ro ? "" : '<th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th>') + "</tr></thead><tbody>" +
          (rows.length ? rows.map(function (x) {
            var tl = (x.timeline || []).map(function (t) { return esc(t.who || "staff") + " " + esc(String(t.status).replace("_", " ")) + " " + esc(ago(t.at)) + (t.note ? " (" + esc(t.note) + ")" : ""); }).join("<br>");
            var open = x.status !== "resolved" && x.status !== "cancelled";
            return "<tr><td><b>" + esc(dKind(x.kind)) + "</b> " + (x.priority !== "normal" ? pill(x.priority, "warn") : "") + (x.demo ? " " + pill("demo", "warn") : "") + "<div>" + esc(x.message) + '</div><div class="muted">' + esc(x.created_by_name || "staff") + ", " + esc(ago(x.created_at)) + "</div></td>" +
              "<td>" + esc((x.location || {}).name || "-") + (x.location && x.location.nav ? "<div>" + navLinks(x.location.nav) + "</div>" : "") + "</td><td>" + esc(x.target_name || (x.target_team ? "Team: " + x.target_team : "Everyone")) + "</td><td>" + stPill(x.status) +
              (x.seconds_to_ack != null ? '<div class="muted">answered in ' + esc(x.seconds_to_ack) + " s</div>" : "") + "</td><td>" + (tl || '<span class="muted">nobody yet</span>') + "</td>" +
              (ro ? "" : "<td>" + (open ? ["acked", "en_route", "on_scene", "resolved"].map(function (st) { return '<button type="button" class="btn ghost sm" data-r="' + esc(x.id) + '" data-s="' + st + '">' + (st === "acked" ? "Ack" : st === "en_route" ? "En route" : st === "on_scene" ? "On scene" : "Resolved") + "</button>"; }).join(" ") : "") + "</td>") + "</tr>";
          }).join("") : emptyRow(ro ? 5 : 6, "No dispatches yet.")) + "</tbody></table></div>";
        $$("[data-r]").forEach(function (b) { on(b, "click", function () { return respond(b.dataset.r, b.dataset.s); }); });
        A.roSweep && A.roSweep();
      }).catch(function (e) { $("#dsList").innerHTML = e.notOn ? '<div class="notice" role="status">' + esc(e.message) + "</div>" : errBlock(e); });
    }
    on($("#dsRefresh"), "click", load);
    if (!ro) {
      call("ops", "dispatch_locations", { p_app: APP }).then(function (l) {
        locs = l || []; $("#dsLoc").innerHTML = opt("", "No location") + locs.map(function (x) { return opt(x.source + ":" + x.id, x.name + (x.demo ? " (demo)" : "")); }).join("");
      }).catch(function () {});
      $("#dsForm").addEventListener("submit", function (ev) {
        ev.preventDefault(); var err = $("#dsErr"); err.textContent = "";
        var p = { kind: $("#dsKind").value, priority: $("#dsPri").value, message: $("#dsMsg").value.trim(), target_team: $("#dsTeam").value || null };
        var lv = $("#dsLoc").value; if (lv) { var i = lv.indexOf(":"); p.location_source = lv.slice(0, i); p.location_id = lv.slice(i + 1); }
        if (!p.message) { err.textContent = "Say what is needed."; return; }
        return call("staff", "dispatch_create", { p_app: APP, p: p }).then(function () { toast("Ping sent to the staff app."); $("#dsMsg").value = ""; return load(); }).catch(function (e) { err.textContent = e.message || "Could not send."; });
      });
    }
    var t = setInterval(function () { if (!document.getElementById("dsList")) { clearInterval(t); return; } load(); }, 15000);
    return load();
  };
})();
