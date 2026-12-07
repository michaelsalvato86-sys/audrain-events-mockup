/* Concours hub: Trolley map, trackers and drive routes (2026-11-27). First draft for human review. Back end: backend/74-trolley-web.sql over backend/07-concours-ops.sql.
   One place to see every route and vehicle, switch a route on or off the PUBLIC web page (order/trolley.html), see the last reported position of each vehicle, put a vehicle at a stop by hand,
   and build a DRIVE route (the Concours long drive) by clicking waypoints on a map. Defining trolley routes and stops, and issuing a vehicle's driver link / key, stays on "Parking and trolleys".
   Reading needs a staff login; listing a route, drive edits and the manual position are admin only, enforced in the database. Loaded after admin.js, which hands over its helpers as window.ADM. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, toast = A.toast, confirmAction = A.confirmAction, on = A.on, pill = A.pill,
    emptyRow = A.emptyRow, errBlock = A.errBlock, main = function () { return A.main(); };
  var NOT_ON = "Not switched on yet - needs backend/74-trolley-web.sql applied.";
  var TZ = "America/New_York";
  function r74(fn, args) {
    return A.rpc("ops", fn, args).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }
  function age(s) { if (s == null) return "never"; if (s < 90) return s + " s ago"; if (s < 5400) return Math.round(s / 60) + " min ago"; return Math.round(s / 3600) + " h ago"; }

  // ------------------------------------------------------------------ drive route editor
  function loadLeaflet() {
    if (window.L) return Promise.resolve();
    return new Promise(function (res, rej) {
      var l = document.createElement("link"); l.rel = "stylesheet"; l.href = "../order/leaflet.css"; document.head.appendChild(l);
      var sc = document.createElement("script"); sc.src = "../order/leaflet.js"; sc.onload = res; sc.onerror = function () { rej(new Error("The map library could not load.")); }; document.head.appendChild(sc);
    });
  }
  function hav(a, b) {
    var R = 6371000, r = Math.PI / 180, dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
    var h = Math.sin(dLa / 2) * Math.sin(dLa / 2) + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  // a wall-clock time in the event's time zone -> an ISO string with the right offset
  function zonedIso(local) {
    if (!local) return "";
    var asUtc = new Date(local + ":00Z"), parts = {};
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(asUtc).forEach(function (p) { parts[p.type] = p.value; });
    var seen = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    return new Date(asUtc.getTime() - (seen - asUtc.getTime())).toISOString();
  }
  function localInput(iso) {
    if (!iso) return "";
    var parts = {};
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso)).forEach(function (p) { parts[p.type] = p.value; });
    return parts.year + "-" + parts.month + "-" + parts.day + "T" + parts.hour + ":" + parts.minute;
  }
  function driveEditor(id, done) {
    var box = $("#trDrive");
    box.hidden = false; box.innerHTML = '<p class="muted" role="status">Loading the editor...</p>';
    var ED = { id: id, name: "", description: "", color: "#7a1f2b", speed: 40, start: "", wps: [], path: [], map: null, layer: null };
    function pathPts() { return ED.path.length >= 2 ? ED.path : ED.wps.map(function (w) { return [w.lat, w.lng]; }); }
    function calc() {
      var pts = pathPts(), total = 0, i;
      for (i = 1; i < pts.length; i++) total += hav(pts[i - 1], pts[i]);
      var mpm = Math.max(5, ED.speed) * 1000 / 60, dwell = 0;
      ED.wps.slice(0, -1).forEach(function (w) { dwell += +w.dwell_min || 0; });
      return { km: total / 1000, drive: total / mpm, dwell: dwell };
    }
    function draw() {
      if (!ED.map) return;
      ED.layer.clearLayers();
      var pts = pathPts();
      if (pts.length >= 2) window.L.polyline(pts, { color: ED.color, weight: 4, opacity: 0.9 }).addTo(ED.layer);
      ED.wps.forEach(function (w, i) {
        var m = window.L.marker([w.lat, w.lng], { draggable: true, title: w.name || "Waypoint " + (i + 1), icon: window.L.divIcon({ className: "", html: '<div style="width:26px;height:26px;border-radius:50%;background:#7a1f2b;color:#fff;font:700 13px/26px Arial;text-align:center;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.5)">' + (i + 1) + "</div>", iconSize: [30, 30], iconAnchor: [15, 15] }) }).addTo(ED.layer);
        m.on("dragend", function () { var p = m.getLatLng(); w.lat = +p.lat.toFixed(6); w.lng = +p.lng.toFixed(6); ED.path = []; renderList(); draw(); });
      });
    }
    function renderList() {
      var c = calc();
      $("#edSummary").textContent = ED.wps.length < 2 ? "Click the map to add at least two waypoints."
        : c.km.toFixed(1) + " km (" + (c.km / 1.609344).toFixed(1) + " mi): about " + Math.round(c.drive) + " min driving + " + c.dwell + " min at stops = " + Math.round(c.drive + c.dwell) + " min" +
          (ED.path.length >= 2 ? " (along the snapped road path)" : " (straight lines between waypoints; use Snap to roads for a road distance)");
      $("#edWps").innerHTML = ED.wps.length ? ED.wps.map(function (w, i) {
        return "<tr><td>" + (i + 1) + '</td><td><input type="text" data-f="name" data-i="' + i + '" value="' + esc(w.name) + '" aria-label="Name of waypoint ' + (i + 1) + '" maxlength="200"></td>' +
          '<td><input type="number" min="0" max="600" data-f="dwell_min" data-i="' + i + '" value="' + esc(w.dwell_min || 0) + '" aria-label="Minutes at waypoint ' + (i + 1) + '" style="width:5em"></td>' +
          '<td><input type="text" data-f="note" data-i="' + i + '" value="' + esc(w.note || "") + '" aria-label="Note for waypoint ' + (i + 1) + '" maxlength="500"></td>' +
          '<td><button type="button" class="btn ghost sm" data-mv="-1" data-i="' + i + '">Up</button> <button type="button" class="btn ghost sm" data-mv="1" data-i="' + i + '">Down</button> <button type="button" class="btn ghost sm" data-rm="' + i + '">Remove</button></td></tr>';
      }).join("") : '<tr><td colspan="5" class="muted">No waypoints yet.</td></tr>';
      $$("#edWps [data-f]").forEach(function (inp) {
        on(inp, "change", function () { ED.wps[+inp.dataset.i][inp.dataset.f] = inp.dataset.f === "dwell_min" ? (+inp.value || 0) : inp.value; renderList(); });
      });
      $$("#edWps [data-mv]").forEach(function (b) {
        on(b, "click", function () {
          var i = +b.dataset.i, j = i + +b.dataset.mv; if (j < 0 || j >= ED.wps.length) return;
          var t = ED.wps[i]; ED.wps[i] = ED.wps[j]; ED.wps[j] = t; ED.path = []; renderList(); draw();
        });
      });
      $$("#edWps [data-rm]").forEach(function (b) { on(b, "click", function () { ED.wps.splice(+b.dataset.rm, 1); ED.path = []; renderList(); draw(); }); });
    }
    function snap() {
      if (ED.wps.length < 2) return toast("Add at least two waypoints first.");
      if (ED.wps.length > 25) return toast("Snap to roads supports up to 25 waypoints.");
      var coords = ED.wps.map(function (w) { return w.lng + "," + w.lat; }).join(";");
      toast("Asking the public road-routing service (OpenStreetMap OSRM). Only these waypoint coordinates are sent.");
      return fetch("https://router.project-osrm.org/route/v1/driving/" + coords + "?overview=full&geometries=geojson").then(function (r) { return r.json(); }).then(function (j) {
        if (!j.routes || !j.routes[0]) throw new Error("No road route found between those points.");
        var line = j.routes[0].geometry.coordinates.map(function (p) { return [+p[1].toFixed(5), +p[0].toFixed(5)]; });
        while (line.length > 2900) line = line.filter(function (_, i) { return i % 2 === 0 || i === line.length - 1; });
        ED.path = line; renderList(); draw(); toast("Snapped to roads. Save to keep it.");
      }).catch(function (e) { toast("Could not snap to roads: " + (e.message || "the routing service did not answer") + ". The straight-line path still works."); });
    }
    function save() {
      var name = $("#edName").value.trim();
      if (name.length < 2) return toast("Give the drive a name.");
      if (ED.wps.length < 2) return toast("Add at least two waypoints.");
      var route = { name: name, description: $("#edDesc").value, color: ED.color, est_speed_kmh: +$("#edSpeed").value || 40, start_at: zonedIso($("#edStart").value), path: ED.path };
      if (ED.id) route.id = ED.id;
      var wps = ED.wps.map(function (w, i) { return { name: (w.name || "").trim() || "Waypoint " + (i + 1), lat: w.lat, lng: w.lng, dwell_min: +w.dwell_min || 0, note: w.note || "" }; });
      return r74("admin_save_drive", { p_app: APP, p_route: route, p_waypoints: wps }).then(function (r) {
        ED.id = r.id; toast("Saved. To show it to guests, use List on web map in the Routes table."); return done && done();
      }).catch(function (e) { toast(e.message || "Could not save."); });
    }
    function del() {
      if (!ED.id) { box.hidden = true; return; }
      return confirmAction({ title: "Delete this drive route?", message: "The route and its waypoints are removed for good. Guests will no longer see it.", confirmLabel: "Delete drive", reason: false }).then(function (ok) {
        if (!ok) return;
        return r74("admin_delete_drive", { p_app: APP, p_route: ED.id }).then(function () { toast("Deleted."); box.hidden = true; return done && done(); });
      }).catch(function (e) { toast(e.message || "Could not delete."); });
    }
    function render() {
      box.innerHTML = "<h2>" + (ED.id ? "Edit drive route" : "New drive route") + '</h2><p class="muted">Click the map to add waypoints in driving order, drag a pin to move it, and set how long the group stops at each one. The drive shows to guests only after you list it on the web map.</p>' +
        '<div class="form"><label>Name <input type="text" id="edName" maxlength="120" value="' + esc(ED.name) + '"></label> <label>Description <input type="text" id="edDesc" maxlength="2000" value="' + esc(ED.description) + '" style="min-width:20em"></label> ' +
        '<label>Start (event time) <input type="datetime-local" id="edStart" value="' + esc(ED.start) + '"></label> <label>Average speed km/h <input type="number" id="edSpeed" min="5" max="130" value="' + esc(ED.speed) + '" style="width:5em"></label></div>' +
        '<div id="edMap" style="height:420px;border:1px solid #d6dde3;border-radius:12px;margin:10px 0" role="application" aria-label="Map: click to add a waypoint"></div>' +
        '<p id="edSummary" role="status"></p><div class="tablewrap"><table><thead><tr><th scope="col">#</th><th scope="col">Name</th><th scope="col">Stay (min)</th><th scope="col">Note</th><th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th></tr></thead><tbody id="edWps"></tbody></table></div>' +
        '<div class="btns"><button type="button" class="btn" id="edSave">Save drive</button><button type="button" class="btn ghost" id="edSnap">Snap to roads</button><button type="button" class="btn ghost" id="edClearPath">Use straight lines</button><button type="button" class="btn ghost" id="edDel">' + (ED.id ? "Delete drive" : "Cancel") + "</button></div>";
      on($("#edSave"), "click", save); on($("#edSnap"), "click", snap); on($("#edDel"), "click", del);
      on($("#edClearPath"), "click", function () { ED.path = []; renderList(); draw(); });
      on($("#edSpeed"), "change", function () { ED.speed = +$("#edSpeed").value || 40; renderList(); });
      on($("#edName"), "input", function () { ED.name = $("#edName").value; });
      on($("#edDesc"), "input", function () { ED.description = $("#edDesc").value; });
      on($("#edStart"), "change", function () { ED.start = $("#edStart").value; });
      return loadLeaflet().then(function () {
        var L = window.L; ED.map = L.map("edMap").setView([41.482, -71.31], 12);
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap contributors" }).addTo(ED.map);
        ED.layer = L.layerGroup().addTo(ED.map);
        ED.map.on("click", function (e) { ED.wps.push({ name: "", lat: +e.latlng.lat.toFixed(6), lng: +e.latlng.lng.toFixed(6), dwell_min: 0, note: "" }); ED.path = []; renderList(); draw(); });
        renderList(); draw();
        var pts = pathPts(); if (pts.length) ED.map.fitBounds(pts, { padding: [30, 30], maxZoom: 15 });
        setTimeout(function () { ED.map.invalidateSize(); }, 80);
      }).catch(function (e) { $("#edMap").innerHTML = '<p class="muted" style="padding:12px">' + esc(e.message) + "</p>"; renderList(); });
    }
    var start = id ? r74("admin_drive_get", { p_app: APP, p_route: id }).then(function (d) {
      ED.name = d.name || ""; ED.description = d.description || ""; ED.color = d.color || "#7a1f2b"; ED.speed = +d.est_speed_kmh || 40; ED.start = localInput(d.start_at); ED.path = d.path || [];
      ED.wps = ((d.calc && d.calc.stops) || []).map(function (s) { return { name: s.name, lat: s.lat, lng: s.lng, dwell_min: s.dwell_min || 0, note: s.note || "" }; });
    }) : Promise.resolve();
    return start.then(render).catch(function (e) { box.innerHTML = errBlock(e); });
  }

  // ------------------------------------------------------------------ the page
  VIEWS.trolleys = function () {
    var ro = A.isRO();
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Trolley map, trackers and drives</h1><div class="muted">Choose which routes guests see on the public routes page, and watch where each vehicle last reported. ' +
      'A vehicle reports its position three ways: a driver phone (the tracker page, link and key from Parking and trolleys), a GPS device posting to the position address, or a manual position set here. ' +
      'A position older than 3 minutes is hidden from guests. Apple AirTags cannot feed this map: Apple gives no way to read an AirTag\'s location outside the owner\'s own Find My app. ' +
      'Drive routes (the Concours long drive) are built here by clicking waypoints on a map.</div></div>' +
      '<div class="btns"><a class="btn ghost" href="../order/trolley.html" target="_blank" rel="noopener">Open the public page</a>' + (ro ? "" : '<button type="button" class="btn ghost" id="trNewDrive">New drive route</button>') + '<button type="button" class="btn ghost" id="trRefresh">Refresh</button></div></div>' +
      '<section class="panel" id="trDrive" hidden></section>' +
      '<section class="panel"><h2>Routes</h2><div id="trRoutes"><p class="muted" role="status">Loading...</p></div></section>' +
      '<section class="panel"><h2>Vehicles</h2><div id="trVeh"></div></section>' +
      '<p class="muted">Trolley routes, stops and driver keys: <button type="button" class="btn ghost sm" id="trGoOps">Parking and trolleys</button></p></div>';
    function load() {
      return r74("admin_trolley_status", { p_app: APP }).then(function (d) {
        var routes = d.routes || [], vehicles = d.vehicles || [];
        $("#trRoutes").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Route</th><th scope="col">Type</th><th scope="col">Active</th><th scope="col" class="num">Stops located</th><th scope="col">Public page</th>' +
          (ro ? "" : '<th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th>') + "</tr></thead><tbody>" +
          (routes.length ? routes.map(function (r) {
            return "<tr><td><b>" + esc(r.name) + "</b>" + (r.demo ? " " + pill("demo", "warn") : "") + (r.runs ? '<div class="muted">' + esc(r.runs) + "</div>" : "") + "</td><td>" + esc(r.mode) + "</td><td>" +
              (r.active ? pill("yes", "ok") : pill("no")) + '</td><td class="num">' + esc(r.stops_located) + " of " + esc(r.stops) + "</td><td>" + (r.web_listed ? pill("Listed", "ok") : pill("Not listed")) + "</td>" +
              (ro ? "" : '<td><button type="button" class="btn ghost sm" data-web="' + esc(r.id) + '" data-on="' + (r.web_listed ? "0" : "1") + '">' + (r.web_listed ? "Remove from web page" : "List on web page") + "</button>" +
                (r.mode === "drive" ? ' <button type="button" class="btn ghost sm" data-drive="' + esc(r.id) + '">Edit drive</button>' : "") + "</td>") + "</tr>";
          }).join("") : emptyRow(ro ? 5 : 6, "No routes yet.")) + "</tbody></table></div>";
        $("#trVeh").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Vehicle</th><th scope="col">Route</th><th scope="col">Tracker</th><th scope="col">Key</th><th scope="col">Last position</th><th scope="col">Live</th>' +
          (ro ? "" : '<th scope="col">Put at a stop</th>') + "</tr></thead><tbody>" +
          (vehicles.length ? vehicles.map(function (v) {
            var rt = routes.filter(function (r) { return r.id === v.route_id; })[0];
            var stops = rt ? (rt.stop_list || []).filter(function (s) { return s.located; }) : [];
            return "<tr><td><b>" + esc(v.name) + "</b></td><td>" + esc(v.route || "none") + "</td><td>" + esc(v.tracker_kind === "gps_device" ? "GPS device" : "Driver phone") + "</td><td>" + (v.has_token ? "set" : pill("none", "warn")) + "</td><td>" +
              (v.last_fix_at ? esc(age(v.age_s)) + ' <a href="https://www.openstreetmap.org/?mlat=' + encodeURIComponent(v.lat) + "&mlon=" + encodeURIComponent(v.lng) + "#map=17/" + encodeURIComponent(v.lat) + "/" + encodeURIComponent(v.lng) + '" target="_blank" rel="noopener">map</a>' : "never reported") +
              "</td><td>" + (v.live ? pill("Live", "ok") : pill("Not reporting")) + "</td>" +
              (ro ? "" : "<td>" + (stops.length ? '<select aria-label="Stop for ' + esc(v.name) + '" data-st="' + esc(v.id) + '">' + stops.map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.seq + ". " + s.name) + "</option>"; }).join("") +
                '</select> <button type="button" class="btn ghost sm" data-pos="' + esc(v.id) + '">Put here</button>' : '<span class="muted">needs located stops</span>') + "</td>") + "</tr>";
          }).join("") : emptyRow(ro ? 6 : 7, "No vehicles yet. Add one on Parking and trolleys.")) + "</tbody></table></div>";
        $$("[data-web]").forEach(function (b) {
          on(b, "click", function () {
            var goOn = b.dataset.on === "1";
            return confirmAction({ title: goOn ? "List this route on the public page?" : "Remove this route from the public page?", message: goOn ? "Guests will see this route, its stops and times, and any live trolley on it. Check the stops are confirmed first." : "Guests will no longer see this route on the public page.", confirmLabel: goOn ? "List route" : "Remove route", reason: false }).then(function (ok) {
              if (!ok) return;
              return r74("admin_set_route_web", { p_app: APP, p_route: b.dataset.web, p_on: goOn }).then(function () { toast("Saved."); return load(); });
            }).catch(function (e) { toast(e.message || "Could not save."); });
          });
        });
        $$("[data-pos]").forEach(function (b) {
          on(b, "click", function () {
            var sel = $('[data-st="' + b.dataset.pos + '"]');
            return r74("admin_manual_position", { p_app: APP, p_vehicle: b.dataset.pos, p_stop: sel && sel.value }).then(function () { toast("Position set. It shows to guests for 3 minutes."); return load(); })
              .catch(function (e) { toast(e.message || "Could not set the position."); });
          });
        });
        $$("[data-drive]").forEach(function (b) { on(b, "click", function () { driveEditor(b.dataset.drive, load); }); });
        A.roSweep && A.roSweep();
      }).catch(function (e) { $("#trRoutes").innerHTML = errBlock(e); $("#trVeh").innerHTML = ""; });
    }
    on($("#trRefresh"), "click", load);
    if ($("#trNewDrive")) on($("#trNewDrive"), "click", function () { driveEditor(null, load); });
    on($("#trGoOps"), "click", function () { var b = $('.side button[data-view="ops"]'); if (b) b.click(); });
    return load();
  };
})();
