/* Attendee announcement banner (2026-11-27). First draft for human review. Back end: backend/77-attendee-announcements.sql.
   Shows, at the top of the page, short messages staff sent to ticket holders ("Car unveiling in 10 minutes at the Main Stage"):
     - signed in on this browser: the messages meant for this person (tix.my_announcements, the database decides who is in each audience)
     - everyone: messages an admin marked "also show on the public page" and that go to all attendees (tix.public_announcements)
   Polls every 30 seconds, reads only, writes nothing. A visitor can dismiss a message on this device (kept for the tab session only). Shows nothing when there is nothing to show. */
(function () {
  "use strict";
  var CFG = window.ORDER_CONFIG || {};
  if (!window.supabase || !window.supabase.createClient || !CFG.url) return;
  var APP = CFG.app || "concours", seen = {};
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function safeUrl(u) { return /^https:\/\/(maps\.apple\.com|www\.google\.com\/maps)\//.test(u || "") ? u : "#"; }
  function dismissed() { try { return JSON.parse(sessionStorage.getItem("ann-dismissed") || "[]"); } catch (e) { return []; } }
  function dismiss(id) { try { var d = dismissed(); d.push(id); sessionStorage.setItem("ann-dismissed", JSON.stringify(d)); } catch (e) { /* no storage: it simply reappears on refresh */ } }
  var client = window.supabase.createClient(CFG.url, CFG.anon, { auth: { storageKey: CFG.storageKey || "sb-concours-order", persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  var bar = document.createElement("div");
  bar.id = "announceBar"; bar.setAttribute("role", "status"); bar.setAttribute("aria-live", "polite"); bar.style.cssText = "max-width:960px;margin:0 auto;padding:0 16px";
  var host = document.querySelector("main") || document.body;
  host.insertBefore(bar, host.firstChild);
  function paint(list) {
    var skip = dismissed();
    var shown = list.filter(function (a) { return skip.indexOf(a.id) < 0; });
    bar.innerHTML = shown.map(function (a) {
      var loc = a.location ? '<div>At <b>' + esc(a.location.name) + "</b>" + (a.location.nav ? ' &middot; <a href="' + esc(safeUrl(a.location.nav.apple)) + '" target="_blank" rel="noopener">Apple Maps</a> &middot; <a href="' + esc(safeUrl(a.location.nav.google)) + '" target="_blank" rel="noopener">Google Maps</a>' : "") + "</div>" : "";
      return '<div class="notice" data-ann="' + esc(a.id) + '" style="border:1px solid #b08d3e;background:#fffaf0;border-radius:10px;padding:12px 14px;margin:12px 0"><b>' + esc(a.title) + "</b>" +
        (a.body ? "<div>" + esc(a.body) + "</div>" : "") + loc + '<button type="button" data-x="' + esc(a.id) + '" style="margin-top:6px;font:inherit;border:1px solid #003057;background:#fff;color:#003057;border-radius:8px;padding:4px 10px;cursor:pointer">Dismiss</button></div>';
    }).join("");
    Array.prototype.forEach.call(bar.querySelectorAll("[data-x]"), function (b) { b.addEventListener("click", function () { dismiss(b.getAttribute("data-x")); paint(list); }); });
  }
  function load() {
    return Promise.all([
      client.schema("tix").rpc("public_announcements", { p_app: APP }).then(function (r) { return r.error ? [] : (r.data || []); }, function () { return []; }),
      client.auth.getSession().then(function (s) {
        if (!(s && s.data && s.data.session)) return [];
        return client.schema("tix").rpc("my_announcements", { p_app: APP }).then(function (r) { return r.error ? [] : (r.data || []); }, function () { return []; });
      }, function () { return []; })
    ]).then(function (parts) {
      var map = {}; parts[0].concat(parts[1]).forEach(function (a) { map[a.id] = a; });
      var list = Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return String(b.sent_at).localeCompare(String(a.sent_at)); });
      paint(list);
    });
  }
  load(); setInterval(load, 30000);
})();
