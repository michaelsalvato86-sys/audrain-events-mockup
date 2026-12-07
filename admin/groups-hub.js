/* Concours hub: Brands and groups, Group roll-up (2026-11-24). First draft for human review.
   Back end: backend/46-brand-groups.sql (tix.brand_groups, group settings with brand > group > default resolution, group-scope roles, cross-brand roll-up reports).
   Loaded after admin.js, which hands over its helpers as window.ADM (same wiring as orders-hub.js and help-hub.js). Adds two menu items next to Brand settings:
     Brands and groups  the groups you can see, their brands, each brand's resolved settings with an "inherited from" label, group defaults (group admins edit),
                        brand admins can switch a setting to "use the group value", group admins manage group roles.
     Group roll-up      the cross-brand reports (sales, tickets, refunds and comps, fees and tax, ad spend), only for brands you can see. Aggregates only.
   Adding a brand to a group is built in the database (tix.admin_group_add_brand) but the button stays disabled until a second brand exists.
   Nothing here sends email, touches a payment or changes a published page. Writes are admin only in the database; viewers get read-only pages. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, toast = A.toast, fld = A.fld, on = A.on, openDialog = A.openDialog, confirmAction = A.confirmAction,
    pill = A.pill, errBlock = A.errBlock, money = A.money, n0 = A.n0, store = A.store;
  function rpc(fn, args) { return A.rpc("tix", fn, args || {}); }
  function main() { return A.main(); }
  var canWrite = function () { return !A.isRO(); };

  var S = { group: null, list: null };

  // ---- one small style block, so admin.css (edited by others) is not touched
  var st = document.createElement("style");
  st.textContent = ".gp-src{font-size:12.5px;color:var(--muted,#667)}.gp-val{max-width:360px;overflow-wrap:anywhere}.gp-set{display:grid;grid-template-columns:minmax(150px,220px) 1fr auto;gap:8px 12px;align-items:start;padding:10px 0;border-bottom:1px solid var(--line,#ddd)}" +
    ".gp-set label{font-weight:600}.gp-set .hint{display:block;margin-top:2px}@media (max-width:700px){.gp-set{grid-template-columns:1fr}}.gp-h{margin:18px 0 6px}";
  document.head.appendChild(st);

  // ===================================================================================== helpers
  function shortVal(v) {
    if (v == null || v === "") return "-";
    var s = typeof v === "object" ? JSON.stringify(v) : String(v);
    return s.length > 90 ? s.slice(0, 87) + "..." : s;
  }
  function srcLabel(s, groupName) {
    if (s.source === "group") return "Inherited from " + (s.group_name || groupName || "the group");
    if (s.source === "brand") return s.inherit && s.group_value == null ? "Set on this brand (group has no value)" : "Set on this brand";
    if (s.source === "default") return "System default";
    return "Not set";
  }
  function srcPill(s, groupName) {
    return pill(srcLabel(s, groupName), s.source === "group" ? "ok" : s.source === "brand" ? "" : "warn");
  }
  function pickGroup() {
    return rpc("admin_group_list", {}).then(function (list) {
      S.list = list || [];
      var saved = store.get("adm.group", null);
      var cur = S.list.filter(function (g) { return g.id === S.group; })[0] || S.list.filter(function (g) { return g.id === saved; })[0] || S.list[0] || null;
      S.group = cur ? cur.id : null; if (cur) store.set("adm.group", cur.id);
      return S.list;
    });
  }
  function groupSelect(id) {
    if (!S.list || S.list.length < 2) return "";
    return '<div class="field"><label for="' + id + '">Group</label><select id="' + id + '">' + S.list.map(function (g) {
      return '<option value="' + esc(g.id) + '"' + (g.id === S.group ? " selected" : "") + ">" + esc(g.name) + "</option>"; }).join("") + "</select></div>";
  }
  function noGroup(title) {
    main().innerHTML = '<div class="view"><div class="head"><div><h1>' + esc(title) + '</h1></div></div><div class="notice" role="status">You are not in any group yet. A group admin can give you a group role, or a brand admin can create a group.</div></div>';
  }

  // ===================================================================================== Brands and groups
  function settingInput(s, can) {
    var id = "grp_" + s.key, val = s.value, dis = !can;
    if (s.kind === "policy" || s.kind === "longtext") return fld(id, s.label, "textarea", val == null ? "" : val, { wide: true, disabled: dis, attrs: ' rows="3"', hint: s.default != null ? "Default: " + s.default : "Leave empty to use no group value" });
    if (s.kind === "json") return fld(id, s.label, "textarea", val == null ? "" : JSON.stringify(val), { wide: true, disabled: dis, attrs: ' rows="2" spellcheck="false"', hint: 'JSON object of short text values, for example {"accent": "#003057"}' });
    if (s.kind === "days") return fld(id, s.label, "number", val == null ? "" : val, { disabled: dis, attrs: ' min="30" max="3650" step="1"', hint: "30 to 3650 days" });
    return fld(id, s.label, "text", val == null ? "" : val, { disabled: dis, hint: s.default != null ? "System default: " + s.default : (s.kind === "uuid_fee" || s.kind === "uuid_tax" ? "A rule id" : "Leave empty to use no group value") });
  }
  function readSetting(s) {
    var el = $("#grp_" + s.key); if (!el) return null;
    var t = el.value.trim();
    if (t === "") return null;
    if (s.kind === "json") { try { return JSON.parse(t); } catch (e) { throw new Error("Cobrand tokens must be valid JSON."); } }
    if (s.kind === "days") return Number(t);
    return t;
  }
  function brandTable(b, groupName, canInherit) {
    var rows = (b.settings || []).map(function (s) {
      var tog = "";
      if (canInherit) tog = '<label class="check"><input type="checkbox" data-inh="' + esc(b.app) + '|' + esc(s.key) + '"' + (s.inherit ? " checked" : "") + '> Use the group value</label>';
      return "<tr><td>" + esc(s.label) + '</td><td class="gp-val">' + esc(shortVal(s.value)) + "</td><td>" + srcPill(s, groupName) + "</td>" + (canInherit ? "<td>" + tog + "</td>" : "") + "</tr>";
    }).join("");
    return '<section class="panel"><h3 class="gp-h">' + esc(b.display_name) + ' <span class="muted">(' + esc(b.app) + ", " + esc((b.currency || "").toUpperCase()) + ')</span></h3>' +
      (b.visible ? '<div class="tablewrap"><table><thead><tr><th scope="col">Setting</th><th scope="col">Value used</th><th scope="col">Where it comes from</th>' + (canInherit ? '<th scope="col">Inherit</th>' : "") + "</tr></thead><tbody>" + rows + "</tbody></table></div>" +
        '<p class="hint">Order: the brand\'s own value, then the group value, then the system default. Switching a setting to "use the group value" makes the group value win when the group has one.</p>'
        : '<p class="hint">You can see this brand is in the group but not its settings (you have no role on it).</p>') + "</section>";
  }
  function membersPanel(d) {
    return '<section class="panel" id="grpRoles"><h3 class="gp-h">Group roles</h3><p class="hint">A group <b>viewer</b> reads the roll-up reports across every brand in the group. A group <b>admin</b> also edits group defaults and roles. Group roles do not give access to any one brand\'s own pages.</p>' +
      '<div id="grpRoleList"><p class="muted">Loading...</p></div>' +
      '<div class="btns" style="margin-top:10px"><div class="field"><label for="grpRoleEmail">Email of an existing account</label><input type="email" id="grpRoleEmail" autocomplete="off"></div>' +
      '<div class="field"><label for="grpRoleRole">Role</label><select id="grpRoleRole"><option value="viewer">Viewer</option><option value="admin">Admin</option></select></div>' +
      '<button type="button" class="btn" id="grpRoleAdd" style="align-self:flex-end">Grant role</button></div></section>';
  }
  function loadMembers() {
    var box = $("#grpRoleList"); if (!box) return;
    rpc("admin_group_members", { p_group: S.group }).then(function (rows) {
      box.innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Email</th><th scope="col">Role</th><th scope="col"></th></tr></thead><tbody>' +
        ((rows || []).length ? rows.map(function (m) {
          return "<tr><td>" + esc(m.email) + "</td><td>" + pill(m.role === "admin" ? "Group admin" : "Group viewer", m.role === "admin" ? "ok" : "") + '</td><td><button type="button" class="btn ghost sm" data-rmrole="' + esc(m.email) + '">Remove</button></td></tr>'; }).join("") : A.emptyRow(3, "No group roles yet.")) +
        "</tbody></table></div>";
      $$("[data-rmrole]", box).forEach(function (b) {
        on(b, "click", function () {
          return confirmAction({ title: "Remove group role", message: "Remove the group role of " + b.dataset.rmrole + "?", confirmLabel: "Remove" }).then(function (ok) {
            if (!ok) return;
            return rpc("admin_group_member_remove", { p_group: S.group, p_email: b.dataset.rmrole }).then(function () { toast("Group role removed"); loadMembers(); });
          });
        });
      });
    }).catch(function (e) { box.innerHTML = errBlock(e); });
  }
  function addBrandDialog(d) {
    return openDialog({ title: "Add a brand to " + d.group.name, confirmLabel: "Add",
      body: '<p>You must be an admin of the brand you add. A brand can be in one group.</p>' + fld("grpAddApp", "Brand", "select", "", { options: d.unassigned_brands.map(function (u) { return [u.app, u.display_name + " (" + u.app + ")"]; }) }),
      buttons: [{ label: "Add brand", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      collect: function (b) { return $("#grpAddApp", b).value; } }).then(function (app) {
      if (!app) return;
      return rpc("admin_group_add_brand", { p_group: S.group, p_app: app }).then(function () { toast("Brand added to the group"); return VIEWS.groups(); });
    });
  }
  VIEWS.groups = function () {
    return pickGroup().then(function () {
      if (!S.group) return noGroup("Brands and groups");
      return rpc("admin_group_overview", { p_group: S.group }).then(function (d) {
        var can = !!d.can_edit && canWrite(), g = d.group;
        var groupRows = (d.group_settings || []).map(function (s) {
          return '<div class="gp-set"><div><b>' + esc(s.label) + '</b><span class="hint">' + esc(s.group) + "</span></div><div>" + settingInput(s, can) + "</div>" +
            "<div>" + (can ? '<button type="button" class="btn sm" id="grpSave_' + esc(s.key) + '" data-key="' + esc(s.key) + '">Save</button>' : "") + "</div></div>";
        }).join("");
        main().innerHTML = '<div class="view"><div class="head"><div><h1>Brands and groups</h1><div class="muted">A group sits above its brands, like an Etix organization above its venues: group defaults apply to every brand that has no value of its own. First draft for review.</div></div></div>' +
          '<div class="btns">' + groupSelect("grpPick") + "</div>" +
          '<div class="notice" role="status">' + (can ? "You are an admin of this group: you can edit the group defaults below." : "<b>View only.</b> You can read the group, its brands and their settings.") +
          " <b>Nothing on this page sends email or touches a payment.</b> No live page reads these group values yet; they take effect as each page is wired to them.</div>" +
          '<section class="panel"><h2>' + esc(g.name) + "</h2><p>" + esc(g.description || "") + "</p><p>" + pill(d.my_group_role ? "Your group role: " + d.my_group_role : "Seen through your brand role") + " " +
          pill(d.brands.length + (d.brands.length === 1 ? " brand" : " brands")) + "</p>" +
          (d.can_edit ? '<div class="btns"><button type="button" class="btn" id="grpAddBrand"' + (d.add_brand_enabled ? "" : " disabled") + '>Add brand</button>' +
            (d.add_brand_enabled ? "" : '<span class="hint">Adding a brand is built but stays off until a second brand exists (none is waiting to join). See docs/BRAND-GROUPS.md.</span>') + "</div>" : "") + "</section>" +
          '<h2 class="gp-h">Brands in this group</h2>' + d.brands.map(function (b) { return brandTable(b, g.name, canWrite() && b.can_edit_brand && b.visible); }).join("") +
          '<section class="panel"><h2>Group defaults</h2><p class="hint">Only these settings can be set for a group. A brand\'s own value wins unless the brand switches that setting to use the group value. Leave a field empty and save to remove the group value.</p>' + groupRows + "</section>" +
          (can ? membersPanel(d) : "") + "</div>";
        if ($("#grpPick")) $("#grpPick").addEventListener("change", function () { S.group = this.value; store.set("adm.group", S.group); VIEWS.groups(); });
        $$("[data-key]").forEach(function (b) {
          on(b, "click", function () {
            var s = (d.group_settings || []).filter(function (x) { return x.key === b.dataset.key; })[0], val = readSetting(s);
            return rpc("admin_group_setting_set", { p_group: S.group, p_key: s.key, p_value: val }).then(function () { toast(val == null ? "Group value removed" : "Group default saved"); return VIEWS.groups(); });
          });
        });
        $$("[data-inh]").forEach(function (cb) {
          cb.addEventListener("change", function () {
            var p = cb.dataset.inh.split("|");
            rpc("admin_brand_inherit_set", { p_app: p[0], p_key: p[1], p_inherit: cb.checked }).then(function () { toast(cb.checked ? "This brand now uses the group value when there is one" : "This brand uses its own value again"); return VIEWS.groups(); })
              .catch(function (e) { cb.checked = !cb.checked; toast(e.message || String(e)); });
          });
        });
        if (d.add_brand_enabled) on("grpAddBrand", "click", function () { return addBrandDialog(d); });
        if (can) {
          loadMembers();
          on("grpRoleAdd", "click", function () {
            var email = $("#grpRoleEmail").value.trim(), role = $("#grpRoleRole").value;
            if (!A.EMAIL_RE.test(email)) throw new Error("Enter the email of an account that has signed up.");
            return rpc("admin_group_member_set", { p_group: S.group, p_email: email, p_role: role }).then(function () { toast("Group role saved"); $("#grpRoleEmail").value = ""; loadMembers(); });
          });
        }
      });
    }).catch(function (e) { main().innerHTML = '<div class="view"><div class="head"><div><h1>Brands and groups</h1></div></div>' + errBlock(e) + "</div>"; });
  };

  // ===================================================================================== Group roll-up
  function fmt(type, v) {
    if (v == null || v === "") return "";
    if (type === "money") return money(v);
    if (type === "int") return n0(v);
    return esc(v);
  }
  function table(res) {
    var cols = res.columns || [], tot = Object.assign({}, res.totals || {});
    function cls(c) { return c.type === "money" || c.type === "int" ? ' class="num"' : ""; }
    var body = (res.rows || []).length ? res.rows.map(function (r) { return "<tr>" + cols.map(function (c) { return "<td" + cls(c) + ">" + fmt(c.type, r[c.key]) + "</td>"; }).join("") + "</tr>"; }).join("") : A.emptyRow(cols.length, "No rows for these filters.");
    var foot = "<tr>" + cols.map(function (c, i) {
      if (i === 0) return "<th scope=\"row\">Total</th>";
      return "<td" + cls(c) + "><b>" + (tot[c.key] == null ? "" : fmt(c.type, tot[c.key])) + "</b></td>";
    }).join("") + "</tr>";
    return '<div class="tablewrap"><table><thead><tr>' + cols.map(function (c) { return '<th scope="col"' + cls(c) + ">" + esc(c.label) + "</th>"; }).join("") + "</tr></thead><tbody>" + body + "</tbody><tfoot>" + foot + "</tfoot></table></div>";
  }
  VIEWS.grouprollup = function () {
    return pickGroup().then(function () {
      if (!S.group) return noGroup("Group roll-up");
      return rpc("admin_report_catalog_group", { p_group: S.group }).then(function (cat) {
        var last = store.get("adm.grpRep", cat[0] && cat[0].key);
        main().innerHTML = '<div class="view"><div class="head"><div><h1>Group roll-up</h1><div class="muted">Sales, tickets, refunds and comps, fees and tax, and ad spend side by side for every brand in a group that you can see. Aggregates only: no names or emails. First draft for finance review: check figures against Stripe and the per-brand reports before any use outside the team.</div></div></div>' +
          '<section class="panel"><div class="btns">' + groupSelect("grpPick") +
          fld("grpRep", "Report", "select", last, { options: cat.map(function (c) { return [c.key, c.title]; }) }) +
          fld("grpFrom", "From", "date", store.get("adm.grpFrom", "")) + fld("grpTo", "To", "date", store.get("adm.grpTo", "")) +
          '<button type="button" class="btn" id="grpRun" style="align-self:flex-end">Run report</button><button type="button" class="btn ghost" id="grpCsv" style="align-self:flex-end" hidden>Download CSV</button></div>' +
          '<p class="hint" id="grpDesc"></p></section><div id="grpOut"></div></div>';
        var cur = null;
        function desc() { var c = cat.filter(function (x) { return x.key === $("#grpRep").value; })[0]; $("#grpDesc").textContent = c ? c.description : ""; }
        desc(); $("#grpRep").addEventListener("change", desc);
        if ($("#grpPick")) $("#grpPick").addEventListener("change", function () { S.group = this.value; store.set("adm.group", S.group); VIEWS.grouprollup(); });
        on("grpRun", "click", function () {
          var key = $("#grpRep").value, f = {}, from = $("#grpFrom").value, to = $("#grpTo").value;
          if (from) f.from = from; if (to) f.to = to;
          store.set("adm.grpRep", key); store.set("adm.grpFrom", from); store.set("adm.grpTo", to);
          return rpc("admin_rpt_" + key, { p_group: S.group, p_filters: f }).then(function (res) {
            cur = res;
            $("#grpOut").innerHTML = '<section class="panel"><h2>' + esc(res.title) + "</h2>" +
              '<p class="hint">' + esc(res.group_name || "") + ": " + n0(res.brands) + (res.brands === 1 ? " brand" : " brands") + " included (only brands you can see). " + esc(res.note || "") + "</p>" +
              (res.mixed_currency ? '<div class="notice warn" role="status">These brands use different currencies, so money totals are not added up.</div>' : "") + table(res) + "</section>";
            $("#grpCsv").hidden = false;
          });
        });
        on("grpCsv", "click", function () {
          if (!cur) return;
          var cols = cur.columns.map(function (c) { return c.type === "money" ? [c.label, c.key, "$"] : [c.label, c.key]; });
          A.download("group-" + (cur.group || "group") + "-" + cur.report + "-" + A.todayStr() + ".csv", A.toCSV(cols, cur.rows));
        });
      });
    }).catch(function (e) { main().innerHTML = '<div class="view"><div class="head"><div><h1>Group roll-up</h1></div></div>' + errBlock(e) + "</div>"; });
  };

  // ===================================================================================== menu
  function install() {
    var nav = $("nav.side");
    if (!nav) return;
    var anchor = nav.querySelector('[data-view="brand"]');
    [["groups", "Brands and groups"], ["grouprollup", "Group roll-up"]].forEach(function (x) {
      if (nav.querySelector('[data-view="' + x[0] + '"]')) return;
      var b = document.createElement("button"); b.type = "button"; b.dataset.view = x[0]; b.textContent = x[1];
      b.addEventListener("click", function () { A.go(x[0]); });
      if (anchor && anchor.nextSibling) anchor.parentNode.insertBefore(b, anchor.nextSibling); else nav.appendChild(b);
      anchor = b;
    });
  }
  install();
})();
