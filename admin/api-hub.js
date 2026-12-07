/* Concours hub: API and webhooks (2026-11-24). FIRST DRAFT for human and counsel review.
   Back end: backend/50-public-api.sql (admin_api_* and admin_webhook_* RPCs; the public-api and webhook-runner edge functions do the serving and delivering).
   Loaded after admin.js, which hands over its helpers as window.ADM. Adds an "API and webhooks" page and menu item, ADMIN ONLY (the database enforces it too).
   What it does: two master switches (both default OFF: while the API switch is off every route answers 503 "API disabled"; while the webhook switch is off nothing is
   queued or sent), API keys (the full key is shown ONCE at creation or rotation; only a hash is stored; expiry warning 14 days ahead; rotate with an overlap window;
   revoke), a scope picker with risk labels (no refund or payment scope exists), usage charts (inline SVG, each with its data table), webhook endpoints (add, edit,
   test, pause, rotate secret; the signing secret is shown once) and a delivery log with attempt detail and retry. This file never sends anything itself: the "Test"
   button queues a signed ping that the webhook-runner delivers, and only while the webhook switch is on. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, n0 = A.n0, fmtDT = A.fmtDT, toast = A.toast, pill = A.pill, tile = A.tile, errBlock = A.errBlock,
    fld = A.fld, v = A.v, openDialog = A.openDialog, confirmAction = A.confirmAction, busy = A.busy;
  function rpc(fn, args) { args = args || {}; args.p_app = APP; return A.rpc("tix", fn, args); }
  function main() { return A.main(); }
  function isAdmin() { return A.role && A.role() === "admin"; }

  var st = document.createElement("style");
  st.textContent = ".ah-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}.ah-scopes{display:grid;gap:8px;margin:8px 0}" +
    ".ah-scope{display:grid;grid-template-columns:auto 1fr;gap:4px 10px;padding:8px 10px;border:1px solid var(--line);border-radius:6px;align-items:start}" +
    ".ah-scope.off{opacity:.55}.ah-scope .d{grid-column:2;font-size:13px;color:var(--muted)}.ah-key{width:100%;font-family:var(--mono);font-size:14px;padding:10px;word-break:break-all}" +
    ".ah-chart{width:100%;height:auto;max-width:100%;display:block}.ah-ax{fill:var(--muted);font-size:11px}.ah-g{stroke:var(--grid);stroke-width:1}" +
    ".ah-legend{display:flex;gap:16px;flex-wrap:wrap;margin:6px 0;font-size:13.5px}.ah-sw{display:inline-block;width:12px;height:12px;border-radius:2px;margin-right:6px;vertical-align:-1px}" +
    ".ah-tbl{max-height:240px;overflow:auto;margin-top:8px}.ah-mono{font-family:var(--mono);font-size:12.5px;word-break:break-all}.ah-acts{display:flex;gap:6px;flex-wrap:wrap}" +
    ".ah-sw1{background:var(--s1)}.ah-sw2{background:var(--warn)}.ah-sw3{background:var(--danger)}.ah-sw4{background:var(--muted)}.ah-ev{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:6px;margin:6px 0}";
  document.head.appendChild(st);

  var S = { ov: null, days: 14, dstatus: "" };

  function ago(ts) {
    if (!ts) return "never";
    var m = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
    return m < 1 ? "just now" : m < 90 ? m + " min ago" : m < 2880 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " days ago";
  }
  function riskPill(r) { return pill(r + " risk", r === "high" ? "bad" : r === "medium" ? "warn" : "ok"); }

  // ---------------------------------------------------------------------------------------------------- page
  VIEWS.apihub = function () {
    if (!isAdmin()) { main().innerHTML = '<div class="view"><div class="head"><div><h1>API and webhooks</h1></div></div><div class="notice warn" role="alert">Admins only.</div></div>'; return Promise.resolve(); }
    return Promise.all([rpc("admin_api_overview"), rpc("admin_api_usage", { p_days: S.days }), rpc("admin_webhook_deliveries", { p_limit: 100, p_status: S.dstatus || null })]).then(function (r) {
      S.ov = r[0]; draw(r[0], r[1], r[2]);
    }).catch(function (e) {
      var missing = /Could not find the function|schema cache|does not exist/i.test(e && e.message || "");
      main().innerHTML = '<div class="view"><div class="head"><div><h1>API and webhooks</h1></div></div>' +
        (missing ? '<div class="notice warn" role="alert">The public API back end (backend/50-public-api.sql) is not applied to this project yet.</div>' : errBlock(e)) + "</div>";
    });
  };

  function draw(ov, usage, deliveries) {
    var s = ov.settings || {}, keys = ov.keys || [], eps = ov.endpoints || [], q = ov.queue || {}, u24 = ov.usage_24h || {};
    var expiring = keys.filter(function (k) { return k.state === "active" && k.days_left <= 14; });
    main().innerHTML = '<div class="view"><div class="head"><div><h1>API and webhooks</h1><div class="muted">Partner API keys, usage and outbound webhooks. Draft for human and counsel review.</div></div></div>' +
      '<div class="notice" role="status"><b>Both switches start OFF.</b> While the API switch is off, every API route answers 503 "API disabled" and no key is even checked. While the webhook switch is off, no event is queued and nothing is sent. ' +
      'There are no refund, payment or order-write routes. Docs: docs/PUBLIC-API.md.</div>' +
      (expiring.length ? '<div class="notice warn" role="alert"><b>' + expiring.length + " key" + (expiring.length > 1 ? "s expire" : " expires") + " within 14 days:</b> " + expiring.map(function (k) { return esc(k.name) + " (" + k.days_left + " days)"; }).join(", ") + ". Rotate before they stop working.</div>" : "") +
      '<div class="grid tiles">' + tile("API", s.api_enabled ? "ON" : "OFF", s.api_enabled ? "Routes answer requests" : "Every route answers 503") + tile("Webhooks", s.webhooks_enabled ? "ON" : "OFF", s.webhooks_enabled ? "Events are queued and delivered" : "Nothing queued or sent") +
      tile("Requests, last 24 h", n0(u24.total || 0), n0(u24.errors || 0) + " were errors") + tile("Webhook queue", n0(q.pending || 0), n0(q.dead || 0) + " dead-lettered") + "</div>" +
      switchesPanel(s) + keysPanel(keys, ov) + usagePanel(usage) + endpointsPanel(eps, ov) + deliveriesPanel(deliveries, eps) + "</div>";
    wire(ov);
  }

  // ---------------------------------------------------------------------------------------------------- switches
  function switchesPanel(s) {
    return '<section class="panel" aria-labelledby="ahSw"><h2 id="ahSw">Master switches</h2><div class="form">' +
      fld("ahApi", "Public API enabled", "check", !!s.api_enabled, { hint: "Off = every route answers 503 'API disabled'." }) +
      fld("ahWh", "Outbound webhooks enabled", "check", !!s.webhooks_enabled, { hint: "Off = nothing is queued, tested or delivered." }) +
      fld("ahCors", "Browser (CORS) origins allowed, one per line", "textarea", (s.cors_origins || []).join("\n"), { wide: true, hint: "Empty = CORS off, which is right for server-to-server partners. Example: https://partner.example.com" }) +
      '</div><div class="btns"><button type="button" class="btn" id="ahSaveSw">Save switches</button></div></section>';
  }

  // ---------------------------------------------------------------------------------------------------- keys
  function keysPanel(keys) {
    var rows = keys.length ? keys.map(function (k) {
      var warn = k.state === "active" && k.days_left <= 14;
      var stp = k.state === "active" ? pill(warn ? "Expires in " + Math.max(k.days_left, 0) + " d" : "Active", warn ? "warn" : "ok") : k.state === "rotating_out" ? pill("Rotating out", "warn") : pill(k.state === "revoked" ? "Revoked" : "Expired", "bad");
      var live = k.state === "active" || k.state === "rotating_out";
      return "<tr><td>" + esc(k.name) + '</td><td class="ah-mono">' + esc(k.key_prefix) + "...</td><td>" + (k.scopes || []).map(esc).join(", ") + "</td><td>" + stp + "</td><td>" + esc(fmtDT(k.expires_at)) + "</td><td>" + esc(ago(k.last_used_at)) + '</td><td class="num">' + n0(k.rate_limit_per_min) + '/min</td><td><div class="ah-acts">' +
        (k.state === "active" ? '<button type="button" class="btn sm" data-ak="rotate" data-id="' + esc(k.id) + '">Rotate</button>' : "") +
        (live ? '<button type="button" class="btn sm danger" data-ak="revoke" data-id="' + esc(k.id) + '">Revoke</button>' : "") + "</div></td></tr>";
    }).join("") : '<tr><td colspan="8" class="empty">No API keys yet.</td></tr>';
    return '<section class="panel" aria-labelledby="ahK"><h2 id="ahK">API keys</h2><div class="btns"><button type="button" class="btn" id="ahNewKey">Create key</button></div>' +
      '<div class="tablewrap"><table id="ahKeys"><thead><tr><th scope="col">Name</th><th scope="col">Key</th><th scope="col">Scopes</th><th scope="col">State</th><th scope="col">Expires</th><th scope="col">Last used</th><th scope="col" class="num">Rate limit</th><th scope="col">Actions</th></tr></thead><tbody>' + rows + "</tbody></table></div>" +
      '<p class="hint">A key is shown once, when it is created or rotated. Only a hash is stored, so it cannot be looked up later: if it is lost, rotate it. Keys expire after 90 days by default. Rotating leaves the old key working for an overlap window you choose, then it stops.</p></section>';
  }

  function scopePicker(ov) {
    return '<div class="ah-scopes" role="group" aria-label="Scopes">' + (ov.scopes || []).map(function (c) {
      var off = c.status === "reserved";
      return '<label class="ah-scope' + (off ? " off" : "") + '"><input type="checkbox" name="ahScope" value="' + esc(c.scope) + '"' + (off ? " disabled" : "") + '><span><b>' + esc(c.label) + "</b> <code>" + esc(c.scope) + "</code> " +
        riskPill(c.risk) + (c.writes ? " " + pill("can change data", "warn") : "") + (off ? " " + pill("not available yet", "") : "") + '</span><span class="d">' + esc(c.description) + "</span></label>";
    }).join("") + "</div>";
  }

  function showOnce(title, label, value, note) {
    return openDialog({ title: title, body: '<div class="notice warn" role="alert"><b>Copy it now.</b> ' + esc(note) + '</div><div class="field"><label for="ahOnce">' + esc(label) + '</label><input id="ahOnce" class="ah-key" readonly value="' + esc(value) + '"></div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="ahCopy">Copy to clipboard</button></div>',
      buttons: [{ label: "I have copied it", value: "ok" }],
      onOpen: function (b) {
        var i = $("#ahOnce", b); if (i) i.select();
        var c = $("#ahCopy", b); if (c) c.addEventListener("click", function (e) { e.preventDefault(); try { navigator.clipboard.writeText(value).then(function () { toast("Copied"); }, function () { i.select(); toast("Select the text and copy it"); }); } catch (x) { i.select(); } });
      } }).then(function (r) { var body = $("#dlgBody"); if (body) body.innerHTML = ""; return r; });   // the shared dialog keeps its markup after closing: wipe the secret
  }

  function createKey(ov) {
    return openDialog({ title: "Create API key", wide: true, body: '<div class="form">' + fld("ahKName", "Name (who or what uses it)", "text", "", { required: true, wide: true, attrs: ' maxlength="80"' }) +
      fld("ahKDays", "Expires after", "select", "90", { options: [["30", "30 days"], ["60", "60 days"], ["90", "90 days (default)"], ["180", "180 days"], ["365", "365 days (maximum)"]] }) +
      fld("ahKRate", "Rate limit (requests per minute)", "number", 60, { attrs: ' min="1" max="6000"' }) + "</div><h3>Scopes</h3>" + scopePicker(ov) +
      '<p class="hint">Give a key only the scopes it needs. High-risk scopes can change data or expose order detail. No scope can refund or take payment.</p>',
      buttons: [{ label: "Create key", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (v(b, "ahKName").length < 2) return "Give the key a name."; if (!$$('input[name="ahScope"]:checked', b).length) return "Pick at least one scope."; var r = Number(v(b, "ahKRate")); if (!(r >= 1 && r <= 6000)) return "Rate limit must be 1 to 6000."; },
      collect: function (b) { return { name: v(b, "ahKName"), days: Number(v(b, "ahKDays")), rate: Number(v(b, "ahKRate")), scopes: $$('input[name="ahScope"]:checked', b).map(function (x) { return x.value; }) }; } }).then(function (c) {
      if (!c) return;
      return rpc("admin_api_create_key", { p_name: c.name, p_scopes: c.scopes, p_days: c.days, p_rate: c.rate }).then(function (r) {
        return showOnce("Your new API key", "API key", r.key, "This is the only time the full key is shown. Only a hash is stored.").then(function () { return VIEWS.apihub(); });
      });
    });
  }

  function rotateKey(id) {
    return openDialog({ title: "Rotate API key", body: '<p>A new key is issued with the same name and scopes. The old key keeps working for the overlap window so the partner can switch over, then it stops.</p><div class="form">' +
      fld("ahOv", "Old key keeps working for", "select", "24", { options: [["0", "No overlap (stops now)"], ["1", "1 hour"], ["24", "24 hours (default)"], ["72", "3 days"], ["168", "7 days"]] }) + "</div>",
      buttons: [{ label: "Rotate", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], collect: function (b) { return Number(v(b, "ahOv")); } }).then(function (h) {
      if (h === null) return;
      return rpc("admin_api_rotate_key", { p_key_id: id, p_overlap_hours: h }).then(function (r) {
        return showOnce("Your new API key", "New API key", r.key, "This is the only time the full key is shown. The old key stops working " + (h ? "in " + h + " hour" + (h > 1 ? "s" : "") : "now") + ".").then(function () { return VIEWS.apihub(); });
      });
    });
  }

  function revokeKey(id) {
    return confirmAction({ title: "Revoke API key", danger: true, confirmLabel: "Revoke now", message: "The key stops working immediately and cannot be restored. The partner will get 401 key_revoked." }).then(function (reason) {
      if (!reason) return;
      return rpc("admin_api_revoke_key", { p_key_id: id, p_reason: reason }).then(function () { toast("Key revoked"); return VIEWS.apihub(); });
    });
  }

  // ---------------------------------------------------------------------------------------------------- usage chart (inline SVG + data table)
  function niceMax(x) { if (x <= 0) return 1; var p = Math.pow(10, Math.floor(Math.log10(x))), m = x / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; }
  function usagePanel(u) {
    var d = u.daily || [], tot = d.reduce(function (a, r) { return a + r.ok + r.client_error + r.server_error + r.limited; }, 0);
    var W = 760, H = 260, L = 44, R = 10, T = 12, B = 40, pw = W - L - R, ph = H - T - B, n = Math.max(d.length, 1), step = pw / n, bw = Math.max(4, Math.min(34, step * 0.7));
    var ymax = niceMax(Math.max.apply(null, d.map(function (r) { return r.ok + r.client_error + r.server_error + r.limited; }).concat([1]))), g = "";
    for (var i = 0; i <= 4; i++) { var yv = ymax * i / 4, y = T + ph - ph * yv / ymax; g += '<line class="ah-g" x1="' + L + '" x2="' + (W - R) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"/><text class="ah-ax" x="' + (L - 6) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end">' + Math.round(yv) + "</text>"; }
    d.forEach(function (r, k) {
      var cx = L + step * k + step / 2, y0 = T + ph, parts = [[r.ok, "var(--s1)"], [r.limited, "var(--warn)"], [r.client_error, "var(--muted)"], [r.server_error, "var(--danger)"]];
      parts.forEach(function (p) { var h = ph * p[0] / ymax; if (h > 0) { y0 -= h; g += '<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + y0.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" fill="' + p[1] + '"/>'; } });
      if (n <= 14 || k % Math.ceil(n / 14) === 0) g += '<text class="ah-ax" x="' + cx.toFixed(1) + '" y="' + (H - B + 14) + '" text-anchor="middle">' + esc(String(r.day).slice(5)) + "</text>";
    });
    var desc = "Requests per day for the last " + u.days + " days: " + n0(tot) + " in total.";
    var tbl = '<div class="tablewrap ah-tbl"><table id="ahUsageTbl"><thead><tr><th scope="col">Day</th><th scope="col" class="num">OK</th><th scope="col" class="num">Rate limited</th><th scope="col" class="num">Client errors</th><th scope="col" class="num">Server errors</th></tr></thead><tbody>' +
      (d.length ? d.map(function (r) { return "<tr><td>" + esc(r.day) + '</td><td class="num">' + n0(r.ok) + '</td><td class="num">' + n0(r.limited) + '</td><td class="num">' + n0(r.client_error) + '</td><td class="num">' + n0(r.server_error) + "</td></tr>"; }).join("") : '<tr><td colspan="5" class="empty">No data.</td></tr>') + "</tbody></table></div>";
    var routes = (u.routes || []).length ? '<div class="tablewrap ah-tbl"><table id="ahRoutes"><thead><tr><th scope="col">Route</th><th scope="col">Method</th><th scope="col" class="num">Requests</th><th scope="col" class="num">Errors</th><th scope="col" class="num">Avg ms</th></tr></thead><tbody>' +
      u.routes.map(function (r) { return '<tr><td class="ah-mono">' + esc(r.route) + "</td><td>" + esc(r.method) + '</td><td class="num">' + n0(r.n) + '</td><td class="num">' + n0(r.errors) + '</td><td class="num">' + n0(r.avg_ms) + "</td></tr>"; }).join("") + "</tbody></table></div>" : "";
    return '<section class="panel" aria-labelledby="ahU"><h2 id="ahU">Usage</h2><div class="form"><div class="field"><label for="ahDays">Period</label><select id="ahDays">' +
      [7, 14, 30, 90].map(function (x) { return '<option value="' + x + '"' + (x === S.days ? " selected" : "") + ">Last " + x + " days</option>"; }).join("") + "</select></div></div>" +
      '<svg class="ah-chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-labelledby="ahUT ahUD"><title id="ahUT">API requests per day</title><desc id="ahUD">' + esc(desc) + "</desc>" + g + "</svg>" +
      '<div class="ah-legend"><span><span class="ah-sw ah-sw1"></span>OK</span><span><span class="ah-sw ah-sw2"></span>Rate limited</span><span><span class="ah-sw ah-sw4"></span>Client errors</span><span><span class="ah-sw ah-sw3"></span>Server errors</span></div>' +
      '<p class="hint">' + esc(desc) + " The log keeps the route template, status and time only: no request bodies, emails or addresses.</p>" + tbl + routes + "</section>";
  }

  // ---------------------------------------------------------------------------------------------------- webhook endpoints
  function endpointsPanel(eps) {
    var rows = eps.length ? eps.map(function (e) {
      var stp = e.status === "active" ? pill("Active", "ok") : pill("Paused", "warn");
      return '<tr><td class="ah-mono">' + esc(e.url) + (e.description ? "<br><span class=\"muted\">" + esc(e.description) + "</span>" : "") + "</td><td>" + (e.events || []).map(esc).join(", ") + "</td><td>" + stp + (e.pause_reason ? '<br><span class="muted">' + esc(e.pause_reason) + "</span>" : "") + "</td><td>" +
        esc(ago(e.last_success_at)) + "</td><td>" + esc(ago(e.last_failure_at)) + '</td><td class="ah-mono">...' + esc(e.secret_hint) + '</td><td><div class="ah-acts"><button type="button" class="btn sm" data-ae="test" data-id="' + esc(e.id) + '">Test</button>' +
        '<button type="button" class="btn sm" data-ae="edit" data-id="' + esc(e.id) + '">Edit</button><button type="button" class="btn sm" data-ae="' + (e.status === "active" ? "pause" : "resume") + '" data-id="' + esc(e.id) + '">' + (e.status === "active" ? "Pause" : "Resume") + "</button>" +
        '<button type="button" class="btn sm" data-ae="secret" data-id="' + esc(e.id) + '">Rotate secret</button></div></td></tr>';
    }).join("") : '<tr><td colspan="7" class="empty">No webhook endpoints yet.</td></tr>';
    return '<section class="panel" aria-labelledby="ahW"><h2 id="ahW">Webhook endpoints</h2><div class="btns"><button type="button" class="btn" id="ahNewEp">Add endpoint</button></div>' +
      '<div class="tablewrap"><table id="ahEps"><thead><tr><th scope="col">URL</th><th scope="col">Events</th><th scope="col">Status</th><th scope="col">Last success</th><th scope="col">Last failure</th><th scope="col">Secret</th><th scope="col">Actions</th></tr></thead><tbody>' + rows + "</tbody></table></div>" +
      '<p class="hint">Endpoints must be https on a public host. Each delivery is signed (HMAC-SHA256 over the timestamp and body, header X-Audrain-Signature) and carries ids and amounts only, never a name, email or phone number. The signing secret is shown once; rotating gives a new one and keeps the old one signing for an overlap window. <b>Test</b> queues one signed ping and only works while the webhook switch is on.</p></section>';
  }

  function eventPicker(ov, chosen) {
    var all = (chosen || []).indexOf("*") >= 0;
    return '<div class="field wide"><label class="check"><input type="checkbox" id="ahEvAll"' + (all ? " checked" : "") + '> All events (including future ones)</label></div><div class="ah-ev" role="group" aria-label="Events">' +
      (ov.event_types || []).filter(function (t) { return t.type !== "ping"; }).map(function (t) {
        return '<label class="check"><input type="checkbox" name="ahEv" value="' + esc(t.type) + '"' + (all || (chosen || []).indexOf(t.type) >= 0 ? " checked" : "") + "> <code>" + esc(t.type) + "</code> " + esc(t.label) + "</label>";
      }).join("") + "</div>";
  }
  function endpointDialog(ov, ep) {
    return openDialog({ title: ep ? "Edit webhook endpoint" : "Add webhook endpoint", wide: true, body: '<div class="form">' + fld("ahEUrl", "Endpoint URL (https)", "url", ep ? ep.url : "", { required: true, wide: true, attrs: ' maxlength="500" placeholder="https://partner.example.com/webhooks"' }) +
      fld("ahEDesc", "Description (optional)", "text", ep ? ep.description || "" : "", { wide: true, attrs: ' maxlength="200"' }) + "</div><h3>Events</h3>" + eventPicker(ov, ep ? ep.events : []),
      buttons: [{ label: ep ? "Save" : "Add endpoint", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      onOpen: function (b) { var all = $("#ahEvAll", b); all.addEventListener("change", function () { $$('input[name="ahEv"]', b).forEach(function (x) { x.checked = all.checked; }); }); },
      validate: function (b) { if (!/^https:\/\/[^\s]+$/i.test(v(b, "ahEUrl"))) return "The URL must start with https://"; if (!$$('input[name="ahEv"]:checked', b).length) return "Pick at least one event."; },
      collect: function (b) { return { url: v(b, "ahEUrl"), desc: v(b, "ahEDesc"), events: $("#ahEvAll", b).checked ? ["*"] : $$('input[name="ahEv"]:checked', b).map(function (x) { return x.value; }) }; } });
  }
  function addEndpoint(ov) {
    return endpointDialog(ov, null).then(function (c) {
      if (!c) return;
      return rpc("admin_webhook_save_endpoint", { p_url: c.url, p_events: c.events, p_desc: c.desc || null }).then(function (r) {
        return showOnce("Webhook signing secret", "Signing secret", r.secret, "This is the only time the secret is shown. The receiver uses it to check the X-Audrain-Signature header.").then(function () { return VIEWS.apihub(); });
      });
    });
  }
  function editEndpoint(ov, id) {
    var ep = (ov.endpoints || []).filter(function (e) { return e.id === id; })[0]; if (!ep) return;
    return endpointDialog(ov, ep).then(function (c) {
      if (!c) return;
      return rpc("admin_webhook_save_endpoint", { p_url: c.url, p_events: c.events, p_desc: c.desc || null, p_id: id }).then(function () { toast("Endpoint saved"); return VIEWS.apihub(); });
    });
  }

  // ---------------------------------------------------------------------------------------------------- deliveries
  function deliveriesPanel(rows, eps) {
    var body = (rows || []).length ? rows.map(function (r) {
      var k = r.status === "delivered" ? "ok" : r.status === "dead" ? "bad" : "warn";
      return "<tr><td>" + esc(fmtDT(r.created_at)) + '</td><td class="ah-mono">' + esc(r.event_type) + '</td><td class="ah-mono">' + esc(String(r.url).replace(/^https:\/\//, "")) + "</td><td>" + pill(r.status, k) + '</td><td class="num">' + n0(r.attempts) + '</td><td class="num">' + (r.last_status == null ? "-" : esc(r.last_status)) + "</td><td>" +
        esc(r.last_error || "") + (r.status === "pending" && r.attempts ? " (next " + esc(fmtDT(r.next_attempt_at)) + ")" : "") + '</td><td><div class="ah-acts"><button type="button" class="btn sm" data-ad="attempts" data-id="' + esc(r.id) + '">Attempts</button>' +
        (r.status === "dead" ? '<button type="button" class="btn sm" data-ad="retry" data-id="' + esc(r.id) + '">Retry</button>' : "") + "</div></td></tr>";
    }).join("") : '<tr><td colspan="8" class="empty">No deliveries.</td></tr>';
    return '<section class="panel" aria-labelledby="ahD"><h2 id="ahD">Delivery log</h2><div class="form"><div class="field"><label for="ahDst">Show</label><select id="ahDst">' +
      [["", "All"], ["pending", "Waiting or retrying"], ["delivered", "Delivered"], ["dead", "Dead-lettered"]].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === S.dstatus ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select></div></div>" +
      '<div class="tablewrap"><table id="ahDeliv"><thead><tr><th scope="col">Created</th><th scope="col">Event</th><th scope="col">Endpoint</th><th scope="col">Status</th><th scope="col" class="num">Attempts</th><th scope="col" class="num">Last code</th><th scope="col">Note</th><th scope="col">Actions</th></tr></thead><tbody>' + body + "</tbody></table></div>" +
      '<p class="hint">Failed deliveries retry after 1 min, 5 min, 30 min, 2 h and 6 h; the sixth failure is dead-lettered. A dead-lettered delivery can be retried here once the receiver is fixed. Receivers should de-duplicate on the event id.</p></section>';
  }
  function showAttempts(id) {
    return rpc("admin_webhook_attempts", { p_delivery: id }).then(function (a) {
      return openDialog({ title: "Delivery attempts", wide: true, body: '<div class="tablewrap"><table><thead><tr><th scope="col" class="num">#</th><th scope="col">When</th><th scope="col" class="num">Status code</th><th scope="col" class="num">ms</th><th scope="col">Result</th><th scope="col">Error</th></tr></thead><tbody>' +
        (a.length ? a.map(function (x) { return '<tr><td class="num">' + n0(x.attempt) + "</td><td>" + esc(fmtDT(x.at)) + '</td><td class="num">' + (x.status_code == null ? "-" : esc(x.status_code)) + '</td><td class="num">' + (x.ms == null ? "-" : n0(x.ms)) + "</td><td>" + esc(x.outcome) + "</td><td>" + esc(x.error || "") + "</td></tr>"; }).join("") : '<tr><td colspan="6" class="empty">No attempts yet.</td></tr>') + "</tbody></table></div>" });
    });
  }

  // ---------------------------------------------------------------------------------------------------- wiring
  function wire(ov) {
    var m = main();
    A.on("ahSaveSw", "click", function () {
      var api = $("#ahApi", m).checked, wh = $("#ahWh", m).checked, cors = $("#ahCors", m).value.split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean);
      return confirmAction({ title: "Change master switches", danger: api || wh, confirmLabel: "Save", message: "API: <b>" + (api ? "ON" : "OFF") + "</b>. Webhooks: <b>" + (wh ? "ON" : "OFF") + "</b>. " +
        (api ? "Partners holding a valid key can read the data their scopes allow. " : "Every API route will answer 503. ") + (wh ? "Events will be queued and delivered to the endpoints below." : "No events will be queued or sent.") }).then(function (reason) {
        if (!reason) return;
        return rpc("admin_api_set_switches", { p_api: api, p_webhooks: wh, p_cors: cors, p_reason: reason }).then(function () { toast("Switches saved"); return VIEWS.apihub(); });
      });
    });
    A.on("ahNewKey", "click", function () { return createKey(ov); });
    $$("[data-ak]", m).forEach(function (b) { b.addEventListener("click", busy(b, function () { return b.dataset.ak === "rotate" ? rotateKey(b.dataset.id) : revokeKey(b.dataset.id); })); });
    var days = $("#ahDays", m); if (days) days.addEventListener("change", function () { S.days = Number(days.value); VIEWS.apihub(); });
    A.on("ahNewEp", "click", function () { return addEndpoint(ov); });
    $$("[data-ae]", m).forEach(function (b) {
      b.addEventListener("click", busy(b, function () {
        var id = b.dataset.id, act = b.dataset.ae;
        if (act === "edit") return editEndpoint(ov, id);
        if (act === "test") return rpc("admin_webhook_test", { p_id: id }).then(function () { toast("Test ping queued. The webhook runner delivers it shortly."); return VIEWS.apihub(); });
        if (act === "pause" || act === "resume") return rpc("admin_webhook_set_paused", { p_id: id, p_paused: act === "pause" }).then(function () { toast(act === "pause" ? "Endpoint paused" : "Endpoint resumed"); return VIEWS.apihub(); });
        if (act === "secret") return confirmAction({ title: "Rotate signing secret", confirmLabel: "Rotate", reason: false, message: "A new signing secret is created. The old one keeps signing for 24 hours, so the receiver can switch over without dropping events." }).then(function (ok) {
          if (!ok) return;
          return rpc("admin_webhook_rotate_secret", { p_id: id, p_overlap_hours: 24 }).then(function (r) { return showOnce("New signing secret", "Signing secret", r.secret, "This is the only time the secret is shown.").then(function () { return VIEWS.apihub(); }); });
        });
      }));
    });
    var ds = $("#ahDst", m); if (ds) ds.addEventListener("change", function () { S.dstatus = ds.value; VIEWS.apihub(); });
    $$("[data-ad]", m).forEach(function (b) {
      b.addEventListener("click", busy(b, function () {
        if (b.dataset.ad === "attempts") return showAttempts(b.dataset.id);
        return rpc("admin_webhook_retry", { p_delivery: b.dataset.id }).then(function () { toast("Queued for retry"); return VIEWS.apihub(); });
      }));
    });
    if (A.roSweep) A.roSweep();
  }

  // ---------------------------------------------------------------------------------------------------- menu item (admins only)
  function install() {
    var nav = $("nav.side");
    if (!nav || $('nav.side [data-view="apihub"]')) return;
    var b = document.createElement("button"); b.type = "button"; b.dataset.view = "apihub"; b.textContent = "API and webhooks";
    b.addEventListener("click", function () { A.go("apihub"); });
    var anchor = $('nav.side [data-view="exports"]') || $('nav.side [data-view="audit"]');
    if (anchor) nav.insertBefore(b, anchor); else nav.appendChild(b);
  }
  install();
})();
