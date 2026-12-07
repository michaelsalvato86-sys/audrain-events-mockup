/* Concours hub: Roles and permissions, Security settings, idle sign-out (2026-11-24). First draft for human review.
   Back end: backend/48-permissions.sql (additive capability layer; staff.has_role and every existing gate are untouched).
   Loaded after admin.js, which hands over its helpers as window.ADM. Adds two admin-only pages (nav buttons are added here; admin.js hides
   them for viewer and support because they are NOT in RO_NAV, and its rpc() refuses them client-side too). Nothing here changes who can
   do anything today: staff.can() is used by new code only, and every enforcement switch starts OFF.
   Idle sign-out is a separate small module: OFF unless an admin turns it on in Security settings; it only reads the caller's own setting. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, toast = A.toast, fld = A.fld, v = A.v, on = A.on,
    openDialog = A.openDialog, confirmAction = A.confirmAction, pill = A.pill, errBlock = A.errBlock, fmtD = A.fmtD, fmtDT = A.fmtDT;
  function rpc(fn, args) { return A.rpc("staff", fn, args || {}); }
  function main() { return A.main(); }
  function isAdmin() { return A.role && A.role() === "admin"; }

  var st = document.createElement("style");
  st.textContent = ".pm-matrix{border-collapse:collapse;font-size:.88rem}.pm-matrix th,.pm-matrix td{border:1px solid var(--line,#ddd);padding:4px 8px;text-align:center;white-space:nowrap}" +
    ".pm-matrix th:first-child,.pm-matrix td:first-child{text-align:left;position:sticky;left:0;background:var(--panel,#fff);z-index:1;max-width:260px;white-space:normal}" +
    ".pm-matrix tr.grp th{background:rgba(127,127,127,.12);text-align:left}.pm-src-admin{color:#1b6e3c}.pm-src-template{color:#1b6e3c}.pm-src-grant{color:#0b5cab;font-weight:600}.pm-src-deny{color:#b3261e;font-weight:700}" +
    ".pm-risk-critical{color:#b3261e;font-weight:600}.pm-risk-high{color:#9a5b00;font-weight:600}.pm-cbgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:4px 16px}" +
    ".pm-cbgrid label{display:flex;gap:6px;align-items:flex-start;font-size:.9rem}.pm-tabs{margin:10px 0 14px}.pm-key{font-family:var(--mono,ui-monospace,monospace);font-size:.82rem}";
  document.head.appendChild(st);

  var P = { tab: "templates", cat: null, mx: null, ar: null, map: null };
  var RISK_LABEL = { low: "low", medium: "medium", high: "high", critical: "critical" };
  function riskCell(r) { return '<span class="pm-risk-' + esc(r) + '">' + esc(RISK_LABEL[r] || r) + "</span>"; }
  function load() {
    return Promise.all([rpc("admin_perm_catalog", { p_app: APP }), rpc("admin_perm_matrix", { p_app: APP, p_history: 100 }), rpc("admin_user_access_report", { p_app: APP, p_expiring_days: 30 })])
      .then(function (r) { P.cat = r[0]; P.mx = r[1]; P.ar = r[2]; });
  }
  function groupsOf(caps) {
    var g = [], by = {};
    caps.forEach(function (c) { if (!by[c.group]) { by[c.group] = []; g.push(c.group); } by[c.group].push(c); });
    return g.map(function (n) { return { name: n, caps: by[n] }; });
  }
  function csvDownload(kind, name) {
    return rpc("admin_perm_csv", { p_app: APP, p_kind: kind }).then(function (t) { A.download(name + "-" + A.todayStr() + ".csv", "﻿" + t); toast("CSV downloaded"); });
  }

  // ===================================================================================== Roles and permissions
  VIEWS.perm = function () {
    if (!isAdmin()) { main().innerHTML = '<div class="view"><h1>Roles and permissions</h1><p class="muted">Admins only.</p></div>'; return; }
    return load().then(draw);
  };
  function draw() {
    var tabs = [["templates", "Role templates"], ["grants", "People: grants and denies"], ["matrix", "Who can do what"], ["access", "User access report"], ["switches", "Enforcement plan"]];
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Roles and permissions</h1><div class="muted">Fine-grained capabilities layered on the existing roles. Today every admin screen still checks the role; nothing changes for current admins until a switch is turned on for a specific action (see Enforcement plan). First draft for review.</div></div></div>' +
      '<div class="segmented pm-tabs" role="group" aria-label="Sections">' + tabs.map(function (t) { return '<button type="button" data-pmtab="' + t[0] + '" aria-pressed="' + (P.tab === t[0]) + '">' + esc(t[1]) + "</button>"; }).join("") + "</div>" +
      '<div id="pmBody"></div></div>';
    $$("[data-pmtab]").forEach(function (b) { b.addEventListener("click", function () { P.tab = b.dataset.pmtab; draw(); }); });
    var body = $("#pmBody");
    ({ templates: drawTemplates, grants: drawGrants, matrix: drawMatrix, access: drawAccess, switches: drawSwitches })[P.tab](body);
  }
  function refresh() { return load().then(draw); }

  // ---- templates
  function drawTemplates(body) {
    var c = P.cat, total = c.capabilities.length;
    body.innerHTML = '<section class="panel"><div class="head"><h2>Role templates</h2><button type="button" class="btn" id="pmNewTpl">New template</button></div>' +
      '<p class="hint">A template is a named bundle of capabilities. A person without a template of their own gets the one their role maps to (below). Admins always hold everything; the Owner / Admin template is fixed.</p>' +
      '<div class="tablewrap"><table><thead><tr><th scope="col">Template</th><th scope="col" class="num">Capabilities</th><th scope="col" class="num">People with it</th><th scope="col"></th></tr></thead><tbody>' +
      c.templates.map(function (t) {
        return "<tr><td><b>" + esc(t.label) + "</b>" + (t.builtin ? " " + pill("built in") : "") + '<div class="muted">' + esc(t.description) + '</div><div class="muted pm-key">' + esc(t.key) + '</div></td><td class="num">' + t.capabilities.length + " of " + total +
          '</td><td class="num">' + t.members + '</td><td><button type="button" class="btn ghost sm" data-pm-tpl="' + esc(t.key) + '">' + (t.key === "owner_admin" ? "View" : "Edit") + "</button>" +
          (t.builtin ? "" : ' <button type="button" class="btn ghost sm" data-pm-deltpl="' + esc(t.key) + '">Delete</button>') + "</td></tr>";
      }).join("") + "</tbody></table></div></section>" +
      '<section class="panel"><h2>Which template each role gets by default</h2><ul>' + Object.keys(c.role_map).map(function (r) { return "<li><b>" + esc(r) + "</b> resolves to " + esc((c.templates.find(function (t) { return t.key === c.role_map[r]; }) || {}).label || c.role_map[r]) + "</li>"; }).join("") + "</ul></section>" +
      '<section class="panel"><h2>Capability catalog (' + total + ")</h2>" + groupsOf(c.capabilities).map(function (g) {
        return "<h3>" + esc(g.name) + '</h3><div class="tablewrap"><table><thead><tr><th scope="col">Capability</th><th scope="col">What it allows</th><th scope="col">Risk</th></tr></thead><tbody>' +
          g.caps.map(function (k) { return "<tr><td>" + esc(k.label) + '<div class="muted pm-key">' + esc(k.key) + "</div></td><td>" + esc(k.description) + "</td><td>" + riskCell(k.risk) + "</td></tr>"; }).join("") + "</tbody></table></div>";
      }).join("") + "</section>";
    on("pmNewTpl", "click", function () { return editTemplate(null); });
    $$("[data-pm-tpl]").forEach(function (b) { on(b, "click", function () { return editTemplate(c.templates.find(function (t) { return t.key === b.dataset.pmTpl; })); }); });
    $$("[data-pm-deltpl]").forEach(function (b) { on(b, "click", function () {
      return confirmAction({ title: "Delete template?", message: "Delete the template " + esc(b.dataset.pmDeltpl) + "? It must not be in use.", reason: false, danger: true, confirmLabel: "Delete" }).then(function (ok) {
        if (ok) return rpc("admin_delete_template", { p_app: APP, p_key: b.dataset.pmDeltpl }).then(function () { toast("Template deleted"); return refresh(); }); });
    }); });
  }
  function editTemplate(t) {
    var fixed = t && t.key === "owner_admin", have = {};
    (t ? t.capabilities : []).forEach(function (k) { have[k] = 1; });
    var boxes = groupsOf(P.cat.capabilities).map(function (g) {
      return "<h3>" + esc(g.name) + '</h3><div class="pm-cbgrid">' + g.caps.map(function (k) {
        return '<label><input type="checkbox" data-cap="' + esc(k.key) + '"' + (have[k.key] ? " checked" : "") + (fixed ? " disabled" : "") + "> <span>" + esc(k.label) + (k.risk === "critical" || k.risk === "high" ? " (" + esc(k.risk) + ")" : "") + "</span></label>";
      }).join("") + "</div>";
    }).join("");
    return openDialog({ title: t ? (fixed ? "Owner / Admin (fixed)" : "Edit template: " + t.label) : "New template", wide: true,
      body: (t ? "" : fld("pt_key", "Key", "text", "", { required: true, hint: "Lowercase letters and underscores, for example night_manager." })) + fld("pt_label", "Name", "text", t ? t.label : "", { required: true, disabled: fixed }) +
        fld("pt_desc", "Description", "textarea", t ? t.description : "", { wide: true, disabled: fixed }) + boxes,
      buttons: fixed ? [{ label: "Close", value: "cancel", cls: "ghost" }] : [{ label: "Save template", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!t && !/^[a-z_]{2,40}$/.test(v(b, "pt_key"))) return "The key is 2 to 40 lowercase letters or underscores."; if (v(b, "pt_label").length < 2) return "Add a name."; },
      collect: function (b) { return { key: t ? t.key : v(b, "pt_key"), label: v(b, "pt_label"), description: $("#pt_desc", b).value, caps: $$("[data-cap]", b).filter(function (x) { return x.checked; }).map(function (x) { return x.dataset.cap; }) }; }
    }).then(function (r) {
      if (!r || r === "cancel" || fixed) return;
      return rpc("admin_save_template", { p_app: APP, p_key: r.key, p_label: r.label, p_description: r.description, p_capabilities: r.caps }).then(function () { toast("Template saved"); return refresh(); });
    });
  }

  // ---- grants and denies
  function capOptions() {
    return groupsOf(P.cat.capabilities).map(function (g) { return '<optgroup label="' + esc(g.name) + '">' + g.caps.map(function (k) { return '<option value="' + esc(k.key) + '">' + esc(k.label) + " (" + esc(k.key) + ")</option>"; }).join("") + "</optgroup>"; }).join("");
  }
  function drawGrants(body) {
    var rows = P.ar.rows, tplOpts = '<option value="">Role default</option>' + P.cat.templates.filter(function (t) { return t.key !== "owner_admin"; }).map(function (t) { return '<option value="' + esc(t.key) + '">' + esc(t.label) + "</option>"; }).join("");
    body.innerHTML = '<section class="panel"><div class="head"><h2>People</h2><button type="button" class="btn" id="pmAddGrant">Add a grant or deny</button></div>' +
      '<p class="hint">A grant adds a capability to a person on top of their role or template. A deny takes one away, even from an admin, and always wins. Both need a reason and can expire. Admins cannot be given a narrower template: use a deny. These layers apply to new code only until a switch is turned on.</p>' +
      '<div class="tablewrap"><table><thead><tr><th scope="col">Person</th><th scope="col">Role</th><th scope="col">Template</th><th scope="col">Extra grants</th><th scope="col">Denies</th></tr></thead><tbody>' +
      rows.map(function (r) {
        var item = function (x, kind) { return '<div>' + esc(x.capability) + (x.expires_at ? ' <span class="muted">until ' + esc(fmtD(x.expires_at)) + "</span>" : "") + ' <button type="button" class="btn ghost sm" data-pm-rev="' + esc(x.id) + '" title="' + esc(x.reason) + '">Revoke ' + kind + "</button></div>"; };
        return "<tr><td>" + esc(r.name || r.email) + '<div class="muted">' + esc(r.email) + (r.active ? "" : " (inactive)") + "</div></td><td>" + esc(r.role) + "</td><td>" +
          (r.role === "admin" ? '<span class="muted">Full access</span>' : '<select data-pm-assign="' + esc(r.user_id) + '" aria-label="Template for ' + esc(r.email) + '">' + tplOpts.replace('value="' + esc(r.template) + '"', 'value="' + esc(r.template) + '"') + "</select>") +
          "</td><td>" + (r.extra_grants.length ? r.extra_grants.map(function (x) { return item(x, "grant"); }).join("") : '<span class="muted">none</span>') + "</td><td>" + (r.denies.length ? r.denies.map(function (x) { return item(x, "deny"); }).join("") : '<span class="muted">none</span>') + "</td></tr>";
      }).join("") + "</tbody></table></div></section>";
    // show the person's own template (only when they have one); otherwise leave "Role default"
    rows.forEach(function (r) { var sel = $('[data-pm-assign="' + r.user_id + '"]'); if (!sel) return; var own = P.mx.users.find(function (u) { return u.user_id === r.user_id; }); sel.value = own && own.own_template ? own.template : ""; });
    $$("[data-pm-assign]").forEach(function (s) { s.addEventListener("change", function () {
      rpc("admin_assign_template", { p_app: APP, p_user_id: s.dataset.pmAssign, p_template: s.value || null }).then(function () { toast("Template updated"); return refresh(); }).catch(function (e) { toast(e.message || "Could not change the template"); return refresh(); });
    }); });
    $$("[data-pm-rev]").forEach(function (b) { on(b, "click", function () {
      return confirmAction({ title: "Revoke?", message: "Remove this grant or deny.", confirmLabel: "Revoke", reasonLabel: "Reason (saved in the history)" }).then(function (reason) {
        if (reason) return rpc("admin_revoke_grant", { p_app: APP, p_grant_id: b.dataset.pmRev, p_reason: reason }).then(function () { toast("Revoked"); return refresh(); }); });
    }); });
    on("pmAddGrant", "click", function () {
      return openDialog({ title: "Add a grant or deny", wide: true,
        body: fld("pg_user", "Person", "select", "", { options: rows.map(function (r) { return [r.user_id, (r.name || r.email) + " (" + r.role + ")"]; }) }) + fld("pg_effect", "Effect", "select", "grant", { options: [["grant", "Grant (add this capability)"], ["deny", "Deny (take it away, even from an admin)"]] }) +
          fld("pg_cap", "Capability", "select", "", { html: capOptions(), wide: true }) + fld("pg_reason", "Reason (required, saved in the history)", "textarea", "", { required: true, wide: true }) + fld("pg_exp", "Expires (optional)", "date", "", { hint: "The grant or deny ends at the start of that day, Eastern." }),
        buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
        validate: function (b) { if (v(b, "pg_reason").length < 3) return "Enter a reason (at least 3 characters)."; if (v(b, "pg_exp") && new Date(v(b, "pg_exp") + "T00:00") <= new Date()) return "The expiry must be in the future."; },
        collect: function (b) { return { user: v(b, "pg_user"), effect: v(b, "pg_effect"), cap: v(b, "pg_cap"), reason: v(b, "pg_reason"), exp: v(b, "pg_exp") }; }
      }).then(function (r) {
        if (!r || r === "cancel") return;
        return rpc("admin_set_grant", { p_app: APP, p_user_id: r.user, p_capability: r.cap, p_effect: r.effect, p_reason: r.reason, p_expires_at: r.exp ? new Date(r.exp + "T00:00").toISOString() : null }).then(function () { toast(r.effect === "deny" ? "Deny saved" : "Grant saved"); return refresh(); });
      });
    });
  }

  // ---- who can do what
  function drawMatrix(body) {
    var mx = P.mx, users = mx.users.filter(function (u) { return u.active; }), mark = { admin: "yes", template: "yes", grant: "+", deny: "NO" };
    var head = "<tr><th scope=\"col\">Capability</th>" + users.map(function (u) { return '<th scope="col" title="' + esc(u.email) + '">' + esc(u.name || u.email.split("@")[0]) + '<div class="muted">' + esc(u.role) + "</div></th>"; }).join("") + "</tr>";
    var rowsHtml = groupsOf(mx.capabilities).map(function (g) {
      return '<tr class="grp"><th colspan="' + (users.length + 1) + '">' + esc(g.name) + "</th></tr>" + g.caps.map(function (k) {
        return "<tr><td>" + esc(k.label) + ' <span class="muted pm-key">' + esc(k.key) + "</span> " + (k.risk === "critical" || k.risk === "high" ? riskCell(k.risk) : "") + "</td>" + users.map(function (u) {
          var s = u.caps[k.key]; return '<td class="pm-src-' + esc(s || "") + '" title="' + esc(s ? "from " + (s === "admin" ? "the admin role" : s === "template" ? "template " + u.template : s === "grant" ? "an extra grant" : "an explicit deny") : "no access") + '">' + (s ? mark[s] : "-") + "</td>";
        }).join("") + "</tr>";
      }).join("");
    }).join("");
    var tkeys = Object.keys(mx.templates), tplRows = groupsOf(mx.capabilities).map(function (g) {
      return '<tr class="grp"><th colspan="' + (tkeys.length + 1) + '">' + esc(g.name) + "</th></tr>" + g.caps.map(function (k) {
        return "<tr><td>" + esc(k.label) + "</td>" + tkeys.map(function (t) { return "<td>" + (mx.templates[t].indexOf(k.key) >= 0 ? "yes" : "-") + "</td>"; }).join("") + "</tr>";
      }).join("");
    }).join("");
    body.innerHTML = '<section class="panel"><div class="head"><h2>Who can do what</h2><div class="btns"><button type="button" class="btn ghost" id="pmCsvM">Download CSV</button></div></div>' +
      '<p class="hint">yes = through the admin role or the person\'s template, + = an extra grant, NO = an explicit deny. Active roster members only. This is what the new capability check would answer; today\'s screens still check the role.</p>' +
      '<div class="tablewrap"><table class="pm-matrix"><thead>' + head + "</thead><tbody>" + rowsHtml + "</tbody></table></div></section>" +
      '<section class="panel"><h2>Templates against capabilities</h2><div class="tablewrap"><table class="pm-matrix"><thead><tr><th scope="col">Capability</th>' + tkeys.map(function (t) { return '<th scope="col">' + esc(t.replace(/_/g, " ")) + "</th>"; }).join("") + "</tr></thead><tbody>" + tplRows + "</tbody></table></div></section>" +
      '<section class="panel"><h2>Changes history</h2>' + (mx.history.length ? '<div class="tablewrap"><table><thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Change</th><th scope="col">About</th><th scope="col">Reason</th></tr></thead><tbody>' +
      mx.history.map(function (h) { return "<tr><td>" + esc(fmtDT(h.at)) + "</td><td>" + esc(h.by_email || "-") + "</td><td>" + esc(h.action.replace(/_/g, " ")) + "</td><td>" + esc([h.target_email, h.capability, h.template].filter(Boolean).join(" / ") || "-") + "</td><td>" + esc((h.detail && h.detail.reason) || "") + "</td></tr>"; }).join("") + "</tbody></table></div>" : '<p class="muted">No changes yet.</p>') + "</section>";
    on("pmCsvM", "click", function () { return csvDownload("matrix", "concours-who-can-do-what"); });
  }

  // ---- user access report
  function drawAccess(body) {
    var rows = P.ar.rows, flag = P.ar.password_max_age_days;
    body.innerHTML = '<section class="panel"><div class="head"><h2>User access report</h2><button type="button" class="btn ghost" id="pmCsvA">Download CSV</button></div>' +
      '<p class="hint">Everyone on the roster with their role, template, last sign-in and what they can do. Grants and denies that expire in the next 30 days are flagged. People who have not signed in for 90 days or ever are worth a look. Password age: the database does not record when a password changed, so the ' + esc(flag) + '-day limit is a policy note here (see Security settings).</p>' +
      '<div class="tablewrap"><table><thead><tr><th scope="col">Person</th><th scope="col">Role</th><th scope="col">Template</th><th scope="col">Last sign-in</th><th scope="col" class="num">Capabilities</th><th scope="col">Extra / denied</th><th scope="col">Expiring soon</th></tr></thead><tbody>' +
      rows.map(function (r) {
        var stale = r.active && (r.days_since_sign_in == null || r.days_since_sign_in >= 90);
        return "<tr><td>" + esc(r.name || r.email) + '<div class="muted">' + esc(r.email) + "</div>" + (r.active ? "" : " " + pill("inactive", "bad")) + (r.can_override ? " " + pill("override") : "") + "</td><td>" + esc(r.role) + "</td><td>" + esc(r.template) + "</td><td>" +
          (r.last_sign_in ? esc(fmtDT(r.last_sign_in)) + '<div class="muted">' + esc(r.days_since_sign_in) + " days ago</div>" : "never") + (stale ? " " + pill("review", "warn") : "") + '</td><td class="num">' + esc(r.capability_count) + "</td><td>" +
          (r.extra_grants.length ? "+" + r.extra_grants.length + " " : "") + (r.denies.length ? "-" + r.denies.length : "") + (!r.extra_grants.length && !r.denies.length ? '<span class="muted">none</span>' : "") + "</td><td>" +
          (r.expiring.length ? r.expiring.map(function (x) { return "<div>" + esc(x.effect) + " " + esc(x.capability) + ' <span class="muted">' + esc(fmtD(x.expires_at)) + "</span></div>"; }).join("") : '<span class="muted">none</span>') + "</td></tr>";
      }).join("") + "</tbody></table></div></section>";
    on("pmCsvA", "click", function () { return csvDownload("access", "concours-user-access"); });
  }

  // ---- enforcement plan (switches)
  function drawSwitches(body) {
    return rpc("admin_rpc_capability_map", { p_app: APP }).then(function (map) {
      P.map = map;
      var by = {}; map.forEach(function (m) { var k = m.capability || "(needs a human decision)"; (by[k] = by[k] || []).push(m); });
      var sw = P.cat.switches, keys = Object.keys(by).sort();
      body.innerHTML = '<section class="panel"><h2>Enforcement plan</h2><p>Each screen action ("RPC") is mapped to the capability that should guard it. Switching an action over means its function calls <code>staff.gate(app, capability, today\'s role check)</code>: with the switch OFF the old role check decides (no change), with it ON <code>staff.can()</code> decides. Turning a switch ON here does nothing until that function is edited to call the gate: the exact steps, the generated mapping table and the rollback are in <code>docs/PERMISSIONS-CUTOVER.md</code>. All switches start OFF.</p>' +
        '<p class="hint">' + map.length + " actions mapped from the live function list; " + (by["(needs a human decision)"] || []).length + ' need a human decision.</p>' +
        '<div class="tablewrap"><table><thead><tr><th scope="col">Capability</th><th scope="col" class="num">Actions mapped</th><th scope="col">Of which write</th><th scope="col">Switch</th></tr></thead><tbody>' +
        keys.map(function (k) { var list = by[k], real = list[0].capability;
          return "<tr><td>" + esc(k) + '</td><td class="num">' + list.length + '</td><td class="num">' + list.filter(function (x) { return x.is_write; }).length + "</td><td>" +
            (real ? '<label class="check"><input type="checkbox" data-pm-sw="' + esc(real) + '"' + (sw[real] ? " checked" : "") + "> " + (sw[real] ? "ON" : "OFF") + "</label>" : '<span class="muted">-</span>') + "</td></tr>"; }).join("") + "</tbody></table></div></section>";
      $$("[data-pm-sw]").forEach(function (c) { c.addEventListener("change", function () {
        var to = c.checked;
        confirmAction({ title: "Turn the " + c.dataset.pmSw + " switch " + (to ? "ON" : "OFF") + "?", message: "This changes nothing today unless a function already calls staff.gate for this capability. Confirm you have read the cutover plan.", reason: false, confirmLabel: to ? "Turn ON" : "Turn OFF" }).then(function (ok) {
          if (!ok) { c.checked = !to; return; }
          return rpc("admin_set_cap_switch", { p_app: APP, p_capability: c.dataset.pmSw, p_enabled: to }).then(function () { toast("Switch " + (to ? "ON" : "OFF")); return refresh(); });
        });
      }); });
    });
  }

  // ===================================================================================== Security settings
  var S = null;
  VIEWS.security = function () {
    if (!isAdmin()) { main().innerHTML = '<div class="view"><h1>Security settings</h1><p class="muted">Admins only.</p></div>'; return; }
    return Promise.all([rpc("admin_security_get", { p_app: APP }), rpc("admin_mfa_readiness", { p_app: APP })]).then(function (r) { S = r[0]; drawSecurity(r[1]); });
  };
  var ROLE_ORDER = [["admin", "Admin"], ["support", "Support"], ["viewer", "Viewer"], ["lead", "Lead"], ["staff", "Staff"], ["volunteer", "Volunteer"]];
  function drawSecurity(mfa) {
    var mins = S.idle_timeout_minutes || {};
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Security settings</h1><div class="muted">Admin account security. Nothing on this page changes Supabase authentication settings. First draft for review.</div></div></div>' +
      '<form id="secForm" class="panel" novalidate><h2>Passwords and keys</h2>' +
      fld("sc_age", "Password maximum age (days)", "number", S.password_max_age_days, { attrs: ' min="0" max="730"', hint: "Default 90. 0 means no limit. This is a policy flag only: Supabase auth cannot enforce password expiry (steps below)." }) +
      fld("sc_flag", "Flag people whose password is due for a change in the access report", "check", S.password_age_flag) +
      fld("sc_key", "API key maximum age (days)", "number", S.api_key_max_age_days, { attrs: ' min="0" max="730"', hint: "Stored target (default 90). No key table here enforces it; rotate Supabase and Stripe keys on this schedule." }) +
      fld("sc_mfa", "We intend to require MFA for admins (marker only)", "check", S.mfa_required_note) +
      '<h2>Idle sign-out</h2><p class="hint">When ON, this hub signs a person out after the minutes below with no mouse, keyboard or touch activity. It runs in the browser only, so it is a convenience for shared computers, not a server-side session limit. Default OFF.</p>' +
      fld("sc_idle", "Sign out idle sessions", "check", S.idle_signout_enabled) +
      '<div class="grid2">' + ROLE_ORDER.map(function (r) { return fld("sc_m_" + r[0], r[1] + " time-out (minutes)", "number", mins[r[0]] == null ? "" : mins[r[0]], { attrs: ' min="1" max="720"' }); }).join("") + "</div>" +
      '<div class="btns"><button type="submit" class="btn" id="scSave">Save settings</button></div><p class="err" id="scErr" role="alert"></p></form>' +
      '<section class="panel"><h2>Two-factor (MFA) readiness</h2>' + mfaBlock(mfa) + "</section>" +
      '<section class="panel"><h2>How to enforce a 90-day password change</h2><ol><li>Supabase auth has no password-expiry setting. Check the Supabase dashboard under Authentication > Policies for the current options before relying on this.</li>' +
      "<li>Until then, use the User access report (Roles and permissions) to see who has not signed in lately, and have an owner send a password reset to each admin every " + esc(S.password_max_age_days) + " days (Authentication > Users > Send password recovery).</li>" +
      "<li>A server-side enforcement would need a small scheduled job that records the date of each password change and blocks sign-in after the limit. That is not built; it needs a decision first.</li></ol></section></div>";
    var form = $("#secForm");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var m = {}, bad = null;
      ROLE_ORDER.forEach(function (r) { var x = $("#sc_m_" + r[0]).value.trim(); if (x === "") return; var n = Number(x); if (!Number.isInteger(n) || n < 1 || n > 720) bad = r[1] + " time-out is 1 to 720 minutes."; else m[r[0]] = n; });
      var age = Number($("#sc_age").value), key = Number($("#sc_key").value);
      if (!Number.isInteger(age) || age < 0 || age > 730) bad = bad || "Password age is 0 to 730 days.";
      if (!Number.isInteger(key) || key < 0 || key > 730) bad = bad || "API key age is 0 to 730 days.";
      if (bad) { $("#scErr").textContent = bad; return; }
      $("#scErr").textContent = "";
      rpc("admin_security_set", { p_app: APP, p: { password_max_age_days: age, password_age_flag: $("#sc_flag").checked, api_key_max_age_days: key, mfa_required_note: $("#sc_mfa").checked, idle_signout_enabled: $("#sc_idle").checked, idle_timeout_minutes: m } })
        .then(function () { toast("Security settings saved"); IDLE.refresh(); return VIEWS.security(); }).catch(function (er) { $("#scErr").textContent = er.message || "Could not save"; });
    });
  }
  function mfaBlock(m) {
    if (!m || !m.queryable) return '<p>' + esc((m && m.reason) || "MFA status could not be read.") + "</p>" + mfaSteps();
    var s = m.summary;
    return "<p><b>" + esc(s.admins_with_mfa) + " of " + esc(s.admins) + "</b> active admins have a verified MFA factor. This page only reads; it never turns anything on.</p>" +
      '<div class="tablewrap"><table><thead><tr><th scope="col">Person</th><th scope="col">Role</th><th scope="col">MFA</th></tr></thead><tbody>' +
      m.members.filter(function (x) { return x.active; }).map(function (x) { return "<tr><td>" + esc(x.name || x.email) + '<div class="muted">' + esc(x.email) + "</div></td><td>" + esc(x.role) + "</td><td>" + (x.verified_factors > 0 ? pill("enrolled", "ok") : pill("not enrolled", "warn")) + "</td></tr>"; }).join("") + "</tbody></table></div>" + mfaSteps();
  }
  function mfaSteps() {
    return '<h3>Dashboard steps to get ready</h3><ol><li>Supabase dashboard > Authentication > Sign In / Providers (or Multi-Factor): confirm TOTP is enabled.</li><li>Each admin enrolls an authenticator app. The hub does not have an enrollment screen yet, so enrollment needs a small addition to the sign-in page first.</li><li>Only after every admin is enrolled, consider requiring MFA. Do that in a controlled change with an owner standing by, never from this page.</li></ol>';
  }

  // ===================================================================================== idle sign-out (OFF unless the admin turns it on)
  var IDLE = (function () {
    var m = { on: false, limitMs: 0, last: Date.now(), timer: null, refreshT: null, bound: false, warned: false, signedOut: false };
    var KEY = "adm.idle.last";
    function lsGet() { try { return Number(localStorage.getItem(KEY)) || 0; } catch (e) { return 0; } }
    function lsSet(t) { try { localStorage.setItem(KEY, String(t)); } catch (e) { /* storage blocked: this tab only */ } }
    var lastWrite = 0;
    function activity() { var n = Date.now(); m.last = n; m.warned = false; if (n - lastWrite > 1000) { lastWrite = n; lsSet(n); } }
    function bind() { if (m.bound) return; m.bound = true; ["mousemove", "mousedown", "keydown", "scroll", "touchstart", "click"].forEach(function (e) { window.addEventListener(e, activity, { passive: true, capture: true }); }); }
    function lastActive() { return Math.max(m.last, lsGet()); }
    function tick() {
      if (!m.on) return;
      var idle = Date.now() - lastActive();
      if (idle >= m.limitMs) { m.on = false; m.signedOut = true; stopTimers(); doSignOut(); return; }
      if (!m.warned && m.limitMs - idle <= 60000 && m.limitMs > 120000) { m.warned = true; toast("You will be signed out in about a minute because of inactivity. Move the mouse to stay signed in."); }
    }
    function doSignOut() {
      var C = window.SB && window.SB.client; if (!C) return;
      C.auth.signOut().then(function () {
        var e = document.getElementById("siErr"); if (e) e.textContent = "You were signed out after a period of inactivity. Sign in again to continue.";
      }, function () { /* offline: the next request will fail anyway */ });
    }
    function stopTimers() { clearInterval(m.timer); clearInterval(m.refreshT); m.timer = m.refreshT = null; }
    function start() {
      stopTimers(); m.on = false; m.signedOut = false;
      if (!window.SB || !window.SB.ok || !window.SB.user || window.SB.user.is_anonymous) return Promise.resolve();
      // reads the caller's OWN setting through SB.rpc on purpose: it is read-only, and it must work for every role (no RO allow-list entry is added)
      return window.SB.rpc("staff", "security_for_me", { p_app: APP }).then(function (r) {
        if (!r || !r.enabled || !r.minutes) { m.on = false; return; }
        m.on = true; m.limitMs = Number(r.minutes) * 60000; m.last = Date.now(); lsSet(m.last); bind();
        m.timer = setInterval(tick, 5000);
        m.refreshT = setInterval(function () { refresh(); }, 15 * 60000);
      }).catch(function () { m.on = false; });
    }
    function refresh() { return start(); }
    function stop() { stopTimers(); m.on = false; }
    // test hooks (no effect unless called): let the browser test shorten the limit instead of waiting minutes
    window.ADM_SEC = {
      status: function () { return { on: m.on, limitMs: m.limitMs, signedOut: m.signedOut }; },
      _setLimitMs: function (ms) { m.limitMs = ms; clearInterval(m.timer); m.timer = setInterval(tick, 250); },
      _tick: tick
    };
    return { start: start, refresh: refresh, stop: stop };
  })();
  if (window.SB && SB.onAuth) SB.onAuth(function (u) { if (u && !u.is_anonymous) IDLE.start(); else IDLE.stop(); });

  // ===================================================================================== nav
  function install() {
    var nav = $("nav.side");
    if (!nav) return;
    var anchor = $('nav.side [data-view="staff"]');
    [["perm", "Roles and permissions"], ["security", "Security settings"]].forEach(function (x) {
      if ($('nav.side [data-view="' + x[0] + '"]')) return;
      var b = document.createElement("button"); b.type = "button"; b.dataset.view = x[0]; b.textContent = x[1];
      b.addEventListener("click", function () { A.go(x[0]); });
      nav.insertBefore(b, anchor ? anchor.nextSibling : null);
      anchor = b;
    });
  }
  install();
})();
