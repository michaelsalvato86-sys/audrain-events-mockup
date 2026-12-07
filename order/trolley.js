/* Public routes and trolley map (2026-11-27). First draft for human review. Back end: backend/74-trolley-web.sql (ops.live_web, ops.drive_web) over backend/07-concours-ops.sql.
   Shows ONLY routes an admin has listed on the web page (web_listed). TROLLEYS: vehicle positions come rounded to about 10 m and only while fresh (under 3 minutes); a route with no
   live vehicle shows its stops and schedule text only. DRIVES: a named drive with ordered stops, the drawn path, distance, estimated drive time, start time and per-stop times,
   a print view, a share link, and Google / Apple Maps links with the waypoints for turn-by-turn. Reads two anonymous RPCs; writes nothing and stores nothing about the visitor.
   Map: Leaflet (vendored, order/leaflet.js) with OpenStreetMap tiles (no key). Distances are measured along the drawn path and the times assume the route's average speed
   plus the stop times, so they are a guide, not a navigation figure. */
(function () {
  "use strict";
  var CFG = window.ORDER_CONFIG || {};
  var $ = function (s) { return document.querySelector(s); };
  var POLL_MS = 10000;
  var qs = new URLSearchParams(location.search);
  var state = { map: null, layer: null, trolleys: null, drives: [], timer: null, fitted: false, all: [],
    focus: (qs.get("route") || "").trim(), focusDrive: (qs.get("drive") || "").trim() };
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function safeColor(c) { return /^#[0-9a-fA-F]{3,8}$/.test(c || "") ? c : "#003057"; }
  function setStatus(msg, kind) {
    var s = $("#status"); s.className = "notice" + (kind === "err" ? " err" : ""); s.textContent = msg; s.hidden = !msg;
    s.setAttribute("role", kind === "err" ? "alert" : "status");
  }
  function ago(sec) {
    if (sec == null) return "";
    if (sec < 10) return "just now";
    if (sec < 90) return sec + " seconds ago";
    return Math.round(sec / 60) + " minutes ago";
  }
  function etaText(st, r) {
    if (st.eta_basis === "vehicle" && st.eta_min != null) return st.eta_min <= 0 ? "Arriving now" : "About " + st.eta_min + " min";
    if (st.eta_basis === "headway" && st.wait_max_min != null) return "Every " + st.wait_max_min + " min";
    if (r.headway_min) return "Every " + r.headway_min + " min";
    return "Not published";
  }
  function icon(cls, label) { return window.L.divIcon({ className: "", html: '<div class="' + cls + '">' + esc(label) + "</div>", iconSize: [30, 30], iconAnchor: [15, 15] }); }
  // ---- drive helpers
  function fmtTime(iso) { return iso ? new Date(iso).toLocaleTimeString("en-US", { timeZone: CFG.tz || "America/New_York", hour: "numeric", minute: "2-digit" }) : ""; }
  function fmtDay(iso) { return iso ? new Date(iso).toLocaleDateString("en-US", { timeZone: CFG.tz || "America/New_York", weekday: "long", month: "long", day: "numeric", year: "numeric" }) : ""; }
  function dur(min) { if (min == null) return "not set"; var h = Math.floor(min / 60), m = Math.round(min % 60); return (h ? h + " h " : "") + m + " min"; }
  function dist(m) { if (m == null) return "not set"; return (m / 1000).toFixed(1) + " km (" + (m / 1609.344).toFixed(1) + " mi)"; }
  function located(d) { return (d.stops || []).filter(function (s) { return s.lat != null && s.lng != null; }); }
  function pick(list, max) {   // Google takes at most 9 waypoints between the start and the end: keep them evenly spread
    if (list.length <= max) return list;
    var out = [], step = (list.length - 1) / (max - 1);
    for (var i = 0; i < max; i++) out.push(list[Math.round(i * step)]);
    return out;
  }
  function ll(s) { return s.lat + "," + s.lng; }
  function googleUrl(d) {
    var p = located(d); if (p.length < 2) return null;
    var mid = pick(p.slice(1, -1), 9);
    return "https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=" + encodeURIComponent(ll(p[0])) + "&destination=" + encodeURIComponent(ll(p[p.length - 1])) +
      (mid.length ? "&waypoints=" + mid.map(function (s) { return encodeURIComponent(ll(s)); }).join("%7C") : "");
  }
  function appleUrl(d) {
    var p = located(d); if (p.length < 2) return null;
    return "https://maps.apple.com/?dirflg=d&saddr=" + encodeURIComponent(ll(p[0])) + "&daddr=" + p.slice(1).map(function (s) { return encodeURIComponent(ll(s)); }).join("+to:");
  }
  function driveCard(d) {
    var g = googleUrl(d), a = appleUrl(d);
    return '<section class="route" id="drive-' + esc(d.slug) + '" aria-label="' + esc(d.name) + '"><div class="top"><span class="swatch" style="background:' + esc(safeColor(d.color)) + '" aria-hidden="true"></span><h2>' + esc(d.name) + "</h2>" +
      (d.demo ? '<span class="badge">Demo</span>' : "") + "</div>" +
      (d.description ? "<p>" + esc(d.description) + "</p>" : "") +
      (d.start_at ? '<div class="muted">Starts ' + esc(fmtDay(d.start_at)) + " at " + esc(fmtTime(d.start_at)) + "</div>" : "") +
      '<div class="facts"><span><small>Distance</small>' + esc(dist(d.total_m)) + "</span><span><small>Driving</small>" + esc(dur(d.drive_min)) + "</span><span><small>Stops</small>" + esc(dur(d.dwell_min)) +
      "</span><span><small>Total</small>" + esc(dur(d.total_min)) + "</span></div>" +
      '<table><thead><tr><th scope="col">#</th><th scope="col">Stop</th><th scope="col">Arrive</th><th scope="col">Stay</th></tr></thead><tbody>' +
      (d.stops || []).map(function (s) {
        var when = s.planned_at ? fmtTime(s.planned_at) : (s.arrive_at ? fmtTime(s.arrive_at) : "");
        return "<tr><td>" + esc(s.seq) + "</td><td>" + esc(s.name) + (s.note ? '<div class="muted">' + esc(s.note) + "</div>" : "") + '</td><td class="eta">' + esc(when || (s.arrive_min != null ? "+" + dur(s.arrive_min) : "")) + "</td><td>" + (s.dwell_min ? esc(s.dwell_min + " min") : "") + "</td></tr>";
      }).join("") + "</tbody></table>" +
      '<div class="btns noprint">' + (g ? '<a class="btn" href="' + esc(g) + '" target="_blank" rel="noopener">Open in Google Maps</a>' : "") + (a ? '<a class="btn" href="' + esc(a) + '" target="_blank" rel="noopener">Open in Apple Maps</a>' : "") +
      '<button type="button" class="ghost" data-focus="' + esc(d.slug) + '">Show on map</button><button type="button" class="ghost" data-print="' + esc(d.slug) + '">Print</button><button type="button" class="ghost" data-share="' + esc(d.slug) + '">Share link</button></div>' +
      '<p class="muted noprint">Turn-by-turn directions open in your own maps app, which may choose a slightly different road than the line drawn here. Distance and times are a guide.</p></section>';
  }
  function build() {
    var t = state.trolleys || { routes: [] }, ds = state.drives || [];
    var routes = (t.routes || []).filter(function (r) { return !state.focusDrive && (!state.focus || r.slug === state.focus); });
    var drives = ds.filter(function (d) { return !state.focus && (!state.focusDrive || d.slug === state.focusDrive); });
    var live = routes.reduce(function (n, r) { return n + (r.vehicles || []).length; }, 0);
    if (!routes.length && !drives.length) {
      $("#map").hidden = true; $("#ctl").hidden = true; $("#note").hidden = true; $("#routes").innerHTML = ""; $("#drives").innerHTML = "";
      return setStatus("Routes and trolley times will appear here once they are confirmed. Check back closer to the event.");
    }
    setStatus(routes.length ? (live ? live + " trolley" + (live === 1 ? " is" : "s are") + " reporting its position now. Updated " + new Date(t.generated_at).toLocaleTimeString("en-US", { timeZone: CFG.tz || "America/New_York", hour: "numeric", minute: "2-digit", second: "2-digit" }) + "."
      : "No trolley is reporting its position right now. The stops and schedule are shown below.") : "");
    $("#map").hidden = false; $("#ctl").hidden = false; $("#note").hidden = false;
    $("#drives").innerHTML = drives.map(driveCard).join("");
    $("#routes").innerHTML = routes.map(function (r) {
      var v = r.vehicles || [];
      return '<section class="route" aria-label="' + esc(r.name) + '"><div class="top"><span class="swatch" style="background:' + esc(safeColor(r.color)) + '" aria-hidden="true"></span><h2>' + esc(r.name) + "</h2>" +
        (r.demo ? '<span class="badge">Demo</span>' : "") + (v.length ? '<span class="badge live">Live</span>' : "") + "</div>" +
        (r.runs ? '<div class="muted">' + esc(r.runs) + "</div>" : "") +
        (v.length ? '<div class="muted">' + v.map(function (x) { return esc(x.name) + ": last position " + esc(ago(x.age_s)); }).join("; ") + "</div>" : "") +
        '<table><thead><tr><th scope="col">Stop</th><th scope="col">Next trolley</th></tr></thead><tbody>' +
        (r.stops || []).map(function (st) { return "<tr><td>" + esc(st.name) + (st.lat == null ? ' <span class="muted">(location to be confirmed)</span>' : "") + '</td><td class="eta">' + esc(etaText(st, r)) + "</td></tr>"; }).join("") +
        "</tbody></table></section>";
    }).join("");
    Array.prototype.forEach.call(document.querySelectorAll("[data-focus]"), function (b) { b.addEventListener("click", function () { focusDrive(b.getAttribute("data-focus")); }); });
    Array.prototype.forEach.call(document.querySelectorAll("[data-print]"), function (b) { b.addEventListener("click", function () { window.print(); }); });
    Array.prototype.forEach.call(document.querySelectorAll("[data-share]"), function (b) { b.addEventListener("click", function () { share(b.getAttribute("data-share")); }); });
    draw(routes, drives);
  }
  function share(slug) {
    var url = location.origin + location.pathname + "?drive=" + encodeURIComponent(slug);
    if (navigator.share) { navigator.share({ title: document.title, url: url }).catch(function () {}); return; }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(function () { setStatus("Link copied: " + url); }, function () { setStatus("Copy this link: " + url); });
    else setStatus("Copy this link: " + url);
  }
  function focusDrive(slug) {
    var d = (state.drives || []).filter(function (x) { return x.slug === slug; })[0];
    if (!d || !state.map) return;
    var pts = located(d).map(function (s) { return [s.lat, s.lng]; });
    if (pts.length) state.map.fitBounds(pts, { padding: [30, 30], maxZoom: 16 });
    $("#map").scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function draw(routes, drives) {
    var L = window.L;
    if (!L) return setStatus("The map could not load. The stops and times below still work.", "err");
    if (!state.map) {
      state.map = L.map("map", { zoomControl: true, attributionControl: true }).setView([41.482, -71.31], 13);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap contributors" }).addTo(state.map);
    }
    if (state.layer) state.layer.remove();
    state.layer = L.layerGroup().addTo(state.map);
    var all = [];
    routes.forEach(function (r) {
      var pts = (r.stops || []).filter(function (s) { return s.lat != null && s.lng != null; }).map(function (s) { return [s.lat, s.lng]; });
      var path = (r.path && r.path.length >= 2) ? r.path : pts.concat(pts.length > 2 ? [pts[0]] : []);
      if (path.length >= 2) L.polyline(path, { color: safeColor(r.color), weight: 4, opacity: 0.85, dashArray: r.demo ? "6 8" : null }).addTo(state.layer);
      (r.stops || []).forEach(function (s, i) {
        if (s.lat == null || s.lng == null) return;
        all.push([s.lat, s.lng]);
        L.marker([s.lat, s.lng], { icon: icon("pin", String(i + 1)), title: s.name, keyboard: true }).bindPopup("<b>" + esc(s.name) + "</b><br>" + esc(etaText(s, r))).addTo(state.layer);
      });
      (r.vehicles || []).forEach(function (v) {
        all.push([v.lat, v.lng]);
        L.marker([v.lat, v.lng], { icon: icon("veh", "T"), title: v.name, zIndexOffset: 1000, keyboard: true }).bindPopup("<b>" + esc(v.name) + "</b><br>Position updated " + esc(ago(v.age_s))).addTo(state.layer);
      });
    });
    drives.forEach(function (d) {
      var pts = located(d).map(function (s) { return [s.lat, s.lng]; });
      var path = (d.path && d.path.length >= 2) ? d.path : pts;
      if (path.length >= 2) L.polyline(path, { color: safeColor(d.color), weight: 4, opacity: 0.9, dashArray: d.demo ? "2 8" : null }).addTo(state.layer);
      located(d).forEach(function (s) {
        all.push([s.lat, s.lng]);
        L.marker([s.lat, s.lng], { icon: icon("pin drive", String(s.seq)), title: s.name, keyboard: true }).bindPopup("<b>" + esc(s.seq + ". " + s.name) + "</b>" +
          (s.arrive_at ? "<br>Arrive about " + esc(fmtTime(s.arrive_at)) : "") + (s.dwell_min ? "<br>Stay " + esc(s.dwell_min) + " min" : "")).addTo(state.layer);
      });
    });
    state.all = all;
    if (all.length && !state.fitted) { state.map.fitBounds(all, { padding: [30, 30], maxZoom: 16 }); state.fitted = true; }
    setTimeout(function () { state.map.invalidateSize(); }, 50);
  }
  function load() {
    var app = CFG.app || "concours";
    var t = state.client.schema("ops").rpc("live_web", { p_app: app }).then(function (r) { if (r.error) throw r.error; return r.data; });
    var d = state.client.schema("ops").rpc("drive_web", { p_app: app }).then(function (r) { if (r.error) throw r.error; return r.data; }).catch(function () { return { drives: [] }; });
    return Promise.all([t, d]).then(function (x) { state.trolleys = x[0]; state.drives = (x[1] && x[1].drives) || []; build(); })
      .catch(function () { setStatus("The map could not be loaded just now. It will try again in a few seconds.", "err"); });
  }
  function schedule() {
    clearTimeout(state.timer);
    state.timer = setTimeout(function () { (document.hidden ? Promise.resolve() : load()).then(schedule); }, POLL_MS);
  }
  function init() {
    if (!window.supabase || !window.supabase.createClient) return setStatus("The page could not load. Refresh to try again.", "err");
    state.client = window.supabase.createClient(CFG.url, CFG.anon, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    $("#refresh").addEventListener("click", function () { load(); });
    $("#fit").addEventListener("click", function () { if (state.map && state.all && state.all.length) state.map.fitBounds(state.all, { padding: [30, 30], maxZoom: 16 }); });
    document.addEventListener("visibilitychange", function () { if (!document.hidden) load(); });
    load().then(schedule);
  }
  init();
})();
