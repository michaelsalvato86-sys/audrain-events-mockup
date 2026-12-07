/* Public Parking and directions page (2026-11-27). First draft for human review. Back end: backend/76-venue-locations.sql (ops.public_locations).
   Lists parking fields, gates, stages, restrooms, first aid and shuttle stops with a tap-to-navigate link (Apple Maps / Google Maps) and a map (Leaflet + OpenStreetMap, no key).
   Reads one anonymous RPC; writes nothing and stores nothing about the visitor. Placeholder DEMO points are hidden unless the page is opened with ?demo=1 (used for the preview). */
(function () {
  "use strict";
  var CFG = window.ORDER_CONFIG || {};
  var $ = function (s) { return document.querySelector(s); };
  var qs = new URLSearchParams(location.search), DEMO = qs.get("demo") === "1";
  var LABEL = { parking: "Parking", accessible: "Accessible parking", gate: "Gates", stage: "Stages", restroom: "Restrooms", first_aid: "First aid", shuttle_stop: "Shuttle stops", food: "Food", vendor: "Vendors", info: "Information", vip: "VIP", other: "Other" };
  var ORDER = ["parking", "accessible", "gate", "stage", "first_aid", "restroom", "shuttle_stop", "food", "vendor", "vip", "info", "other"];
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function safeUrl(u) { return /^https:\/\/(maps\.apple\.com|www\.google\.com\/maps)\//.test(u || "") ? u : "#"; }
  function status(msg, err) { var s = $("#status"); s.className = "notice" + (err ? " err" : ""); s.textContent = msg; s.hidden = !msg; s.setAttribute("role", err ? "alert" : "status"); }
  function render(list) {
    var by = {}; list.forEach(function (l) { (by[l.kind] = by[l.kind] || []).push(l); });
    $("#groups").innerHTML = ORDER.filter(function (k) { return by[k]; }).map(function (k) {
      return '<section class="grp"><h2>' + esc(LABEL[k] || k) + "</h2>" + by[k].map(function (l) {
        return '<div class="loc"><div><div class="nm">' + esc(l.name) + "</div>" + (l.notes ? '<div class="muted">' + esc(l.notes) + "</div>" : "") + "</div>" +
          '<div class="btns" style="margin:0"><a class="btn" href="' + esc(safeUrl(l.nav && l.nav.apple)) + '" target="_blank" rel="noopener">Apple Maps</a><a class="btn ghost" href="' + esc(safeUrl(l.nav && l.nav.google)) + '" target="_blank" rel="noopener">Google Maps</a></div></div>';
      }).join("") + "</section>";
    }).join("");
    $("#note").hidden = false;
  }
  function draw(list) {
    if (!window.L || !list.length) return;
    var el = $("#map"); el.hidden = false;
    var m = window.L.map(el), b = [];
    window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap contributors" }).addTo(m);
    list.forEach(function (l) { window.L.marker([l.lat, l.lng], { title: l.name, alt: l.name }).addTo(m).bindPopup(esc(l.name)); b.push([l.lat, l.lng]); });
    m.fitBounds(b, { padding: [30, 30], maxZoom: 17 });
  }
  if (!window.supabase || !window.supabase.createClient) return status("The page could not load. Refresh to try again.", true);
  var client = window.supabase.createClient(CFG.url, CFG.anon, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  client.schema("ops").rpc("public_locations", { p_app: CFG.app || "concours", p_kind: null, p_include_demo: DEMO }).then(function (r) {
    if (r.error) return status("We could not load the locations right now. Please try again.", true);
    var d = r.data || {}, list = d.locations || [];
    if (!d.enabled || !list.length) return status("Parking fields and directions will be posted here before the event.");
    status(DEMO ? "Preview: these are DEMO placeholder points, not real lots." : "");
    render(list); draw(list);
  }, function () { status("We could not reach the server. Check your connection and try again.", true); });
})();
