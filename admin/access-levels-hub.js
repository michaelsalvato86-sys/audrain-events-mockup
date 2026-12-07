/* Concours hub: Access levels (2026-11-27). First draft for human review. Back end: backend/130-access-levels.sql, docs/ACCESS-LEVELS-2026-11-27.md.
   Named bundles of capabilities + scan zones + device rules, given to one person for one event (or all), with an expiry. A level only NARROWS what a person's role allows in the
   Staff app (scan, lookups, door sale, comps, refunds, changes, lanyards); it never widens a role and never touches an admin. Everything here is read for admin, support and viewer
   (names masked for the read-only roles) and changed by admin only, enforced in the database. Loaded after admin.js, which hands over its helpers as window.ADM. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, fmtDT = A.fmtDT, toast = A.toast, confirmAction = A.confirmAction, on = A.on, pill = A.pill,
    emptyRow = A.emptyRow, errBlock = A.errBlock, main = function () { return A.main(); };
  var NOT_ON = "Not switched on yet - needs backend/130-access-levels.sql applied.";
  function call(fn, args) {
    return A.rpc("staff", fn, args).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }
  function opt(v, label, sel) { return '<option value="' + esc(v) + '"' + (sel ? " selected" : "") + ">" + esc(label) + "</option>"; }
  function zl(z) { return z === "all" ? "Every zone" : z === "general" ? "General (main gate)" : z === "hospitality" ? "Hospitality (VIP)" : z.charAt(0).toUpperCase() + z.slice(1); }
  function zones(l) { return (l || []).length ? l.map(zl).join(", ") : "None (does not scan)"; }
  function localISO(d) { var p = function (n) { return (n < 10 ? "0" : "") + n; }; return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes()); }
  function statusPill(s) { return s === "active" ? pill("Active", "ok") : s === "scheduled" ? pill("Scheduled", "warn") : s === "expired" ? pill("Expired") : pill("Revoked"); }

  VIEWS.accesslevels = function () {
    var ro = A.isRO(), cat = null, tab = "assign", state = "active", evFilter = "";
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Access levels</h1><div class="muted">Give a person a level for an event and they can do only what that level allows in the Staff app: which gates they can scan at, whether they must use a registered device, and whether they can sell, comp or refund. ' +
      '<b>A level only limits.</b> It never gives someone more than their role, and admins are never limited. A person with no level works exactly as before. Access ends by itself at the expiry, or the moment you revoke it.</div></div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="alRefresh">Refresh</button></div></div><div id="alNotice"></div>' +
      '<div class="tabs" role="tablist" id="alTabs"><button type="button" class="btn sm" data-tab="assign">Assignments</button> <button type="button" class="btn ghost sm" data-tab="who">Who can scan where</button> ' +
      '<button type="button" class="btn ghost sm" data-tab="levels">Levels</button> <button type="button" class="btn ghost sm" data-tab="audit">Audit</button></div>' +
      '<div id="alBody"><p class="muted" role="status">Loading...</p></div></div>';

    function setTab(t) {
      tab = t;
      $$("#alTabs [data-tab]").forEach(function (b) { b.className = "btn sm" + (b.dataset.tab === t ? "" : " ghost"); });
      return render();
    }
    function loadCat() { return call("admin_al_catalog", { p_app: APP }).then(function (c) { cat = c; return c; }); }
    function notice() {
      $("#alNotice").innerHTML = cat && !cat.enforcement_on ? '<div class="notice warn" role="status">Access-level enforcement is switched OFF. Assignments are saved but nobody is limited until it is switched on.</div>' : "";
    }
    function render() {
      var b = $("#alBody");
      b.innerHTML = '<p class="muted" role="status">Loading...</p>';
      var p = !cat ? loadCat() : Promise.resolve(cat);
      return p.then(function () {
        notice();
        return tab === "assign" ? viewAssign(b) : tab === "who" ? viewWho(b) : tab === "levels" ? viewLevels(b) : viewAudit(b);
      }).catch(function (e) { b.innerHTML = e.notOn ? '<div class="notice" role="status">' + esc(e.message) + "</div>" : errBlock(e); });
    }
    function levelOf(k) { return (cat.levels || []).filter(function (l) { return l.key === k; })[0]; }

    // ------------------------------------------------------------------ 1. assignments
    function viewAssign(b) {
      var people = (cat.roster || []).filter(function (m) { return m.active && m.role !== "admin"; });
      b.innerHTML = (ro ? "" : '<section class="panel"><h2>Assign a level</h2><form id="alForm" class="form" novalidate>' +
        '<label>Person<select id="alPerson">' + people.map(function (m) { return opt(m.user_id, m.name + " (" + m.role + (m.team ? ", " + m.team : "") + ")"); }).join("") + "</select></label>" +
        '<label>Level<select id="alLevel">' + (cat.levels || []).map(function (l) { return opt(l.key, l.label); }).join("") + "</select></label>" +
        '<label>Event<select id="alEvent">' + opt("", "All events") + (cat.events || []).map(function (e) { return opt(e.id, e.name || e.slug); }).join("") + "</select></label>" +
        '<label>Scanner device<select id="alDevice"><option value="">Level default</option><option value="1">Must use a registered device</option></select></label>' +
        '<fieldset class="wide" id="alZones"><legend>Zones they can scan at</legend></fieldset>' +
        '<label>Access ends<input type="datetime-local" id="alExpires"></label>' +
        '<div class="btns" id="alPresets"><button type="button" class="btn ghost sm" data-h="eod">End of today</button> <button type="button" class="btn ghost sm" data-h="8">+8 hours</button> <button type="button" class="btn ghost sm" data-h="24">+24 hours</button> <button type="button" class="btn ghost sm" data-h="48">+48 hours</button></div>' +
        '<label class="wide">Reason (saved in the audit log)<input id="alReason" maxlength="200" style="width:100%;min-width:320px" placeholder="Saturday main gate volunteer"></label>' +
        '<p class="muted wide" id="alHint"></p><p class="err wide" id="alErr" role="alert"></p><div class="btns wide"><button type="submit" class="btn">Assign</button></div></form></section>') +
        '<section class="panel"><h2>Assignments</h2><div class="btns"><label>Show <select id="alState">' + [["active", "Active now"], ["scheduled", "Scheduled"], ["ended", "Ended"], ["all", "All"]].map(function (s) { return opt(s[0], s[1], s[0] === state); }).join("") +
        "</select></label></div><div id=\"alList\"><p class=\"muted\" role=\"status\">Loading...</p></div></section>";
      function fillZones() {
        var l = levelOf($("#alLevel").value) || {}, all = (cat.zones || []);
        var avail = (l.zones || []).indexOf("all") >= 0 ? all : (l.zones || []);
        $("#alZones").innerHTML = "<legend>Zones they can scan at</legend>" + (avail.length ? avail.map(function (z) { return '<label class="check"><input type="checkbox" data-z="' + esc(z) + '" checked> ' + esc(zl(z)) + "</label> "; }).join("") : '<span class="muted">This level does not scan, so there are no zones.</span>');
        $("#alHint").textContent = (l.description || "") + (l.max_hours ? " Runs at most " + l.max_hours + " hours." : "") + " Suggested role: " + (l.suggested_role || "-") + (l.require_device ? ". Needs a registered scanner device." : ".");
        $("#alDevice").value = "";
      }
      function preset(h) {
        var d = new Date();
        if (h === "eod") { d.setHours(23, 59, 0, 0); } else { d = new Date(Date.now() + Number(h) * 3600000); }
        $("#alExpires").value = localISO(d);
      }
      function loadList() {
        return call("admin_al_list", { p_app: APP, p_event_id: evFilter || null, p_state: state }).then(function (rows) {
          $("#alList").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Person</th><th scope="col">Level</th><th scope="col">Event</th><th scope="col">Zones</th><th scope="col">Device</th><th scope="col">Ends</th><th scope="col">Status</th><th scope="col">Reason</th>' +
            (ro ? "" : '<th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th>') + "</tr></thead><tbody>" +
            (rows.length ? rows.map(function (r) {
              return "<tr><td><b>" + esc(r.name || "") + "</b><div class=\"muted\">" + esc(r.role || "") + (r.member_active === false ? " (inactive)" : "") + "</div></td><td>" + esc(r.level_label) + "</td><td>" + esc(r.event || "All events") + "</td><td>" + esc(zones(r.zones)) +
                "</td><td>" + (r.require_device ? pill("registered only", "warn") : '<span class="muted">any</span>') + "</td><td>" + (r.expires_at ? esc(fmtDT(r.expires_at)) : '<span class="muted">no end</span>') + "</td><td>" + statusPill(r.status) +
                (r.revoked_reason ? '<div class="muted">' + esc(r.revoked_reason) + "</div>" : "") + '</td><td class="muted">' + esc(r.reason || "") + "</td>" +
                (ro ? "" : "<td>" + (r.status === "active" || r.status === "scheduled" ? '<button type="button" class="btn ghost sm" data-rev="' + esc(r.id) + '">Revoke now</button>' : "") + "</td>") + "</tr>";
            }).join("") : emptyRow(ro ? 8 : 9, "Nothing here yet. Without an assignment a person works exactly as their role allows.")) + "</tbody></table></div>";
          $$("[data-rev]").forEach(function (btn) {
            on(btn, "click", function () {
              return confirmAction({ title: "Revoke this access level now?", message: "It stops on the very next call from that person's phone. Their role is unchanged.", confirmLabel: "Revoke now", danger: true }).then(function (why) {
                if (!why) return;
                return call("admin_al_revoke", { p_app: APP, p_id: btn.dataset.rev, p_reason: why }).then(function () { toast("Revoked."); return loadList(); });
              }).catch(function (e) { toast(e.message || "Could not revoke."); });
            });
          });
          A.roSweep && A.roSweep();
        }).catch(function (e) { $("#alList").innerHTML = errBlock(e); });
      }
      on($("#alState"), "change", function () { state = $("#alState").value; loadList(); });
      if (!ro) {
        fillZones(); preset("8");
        on($("#alLevel"), "change", fillZones);
        $$("#alPresets [data-h]").forEach(function (x) { on(x, "click", function () { preset(x.dataset.h); }); });
        $("#alForm").addEventListener("submit", function (ev) {
          ev.preventDefault();
          var err = $("#alErr"); err.textContent = "";
          var l = levelOf($("#alLevel").value) || {}, chk = $$("#alZones [data-z]"), picked = chk.filter(function (c) { return c.checked; }).map(function (c) { return c.dataset.z; });
          if (!$("#alPerson").value) { err.textContent = "Choose a person."; return; }
          if (!$("#alExpires").value) { err.textContent = "Choose when the access ends."; return; }
          if (chk.length && !picked.length) { err.textContent = "Tick at least one zone."; return; }
          var narrowed = chk.length && picked.length < chk.length;
          return call("admin_al_assign", { p_app: APP, p_user_id: $("#alPerson").value, p_level: l.key, p_event_id: $("#alEvent").value || null, p_zones: narrowed ? picked : null,
            p_require_device: $("#alDevice").value === "1" ? true : null, p_reason: $("#alReason").value.trim(), p_expires_at: new Date($("#alExpires").value).toISOString() }).then(function (r) {
            toast(r && r.warning ? "Assigned. " + r.warning : "Assigned.");
            $("#alReason").value = "";
            return loadCat().then(function () { return loadList(); });
          }).catch(function (e) { err.textContent = e.message || "Could not assign."; });
        });
      }
      return loadList();
    }

    // ------------------------------------------------------------------ 2. who can scan where
    function viewWho(b) {
      b.innerHTML = '<section class="panel"><h2>Who can scan where</h2><div id="alWho"><p class="muted" role="status">Loading...</p></div></section>' +
        '<section class="panel"><h2>Test a person</h2><form id="alTest" class="form" novalidate><label>Person<select id="tuPerson">' + (cat.roster || []).filter(function (m) { return m.active; }).map(function (m) { return opt(m.user_id, m.name + " (" + m.role + ")"); }).join("") + "</select></label>" +
        '<label>Gate zone<select id="tuGate"><option value="">General (main gate)</option>' + (cat.zones || []).map(function (z) { return opt(z, zl(z)); }).join("") + "</select></label>" +
        '<label>Event<select id="tuEvent">' + opt("", "Any event") + (cat.events || []).map(function (e) { return opt(e.id, e.name || e.slug); }).join("") + "</select></label>" +
        '<label>Scanner device id (optional)<input id="tuDevice" maxlength="80"></label><div class="btns wide"><button type="submit" class="btn">Test</button></div><div id="tuOut" class="wide" role="status"></div></form></section>';
      var gateOf = {};
      call("admin_al_who_can_scan", { p_app: APP, p_event_id: null }).then(function (w) {
        (w.zones || []).forEach(function (z) { gateOf[z.zone] = (z.gates || [])[0]; });
        $("#alWho").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Zone</th><th scope="col">Gates</th><th scope="col">People limited to this zone by a level</th></tr></thead><tbody>' +
          ((w.zones || []).length ? w.zones.map(function (z) {
            return "<tr><td><b>" + esc(zl(z.zone)) + "</b></td><td class=\"muted\">" + esc((z.gates || []).map(function (g) { return g.split(":").pop(); }).join(", ")) + "</td><td>" +
              (z.restricted.length ? z.restricted.map(function (p) { return esc(p.name) + " (" + esc(p.level) + (p.device_required ? ", registered device" : "") + (p.event ? ", " + esc(p.event) : "") + (p.expires_at ? ", until " + esc(fmtDT(p.expires_at)) : "") + ")"; }).join("<br>") : '<span class="muted">nobody is limited to this zone</span>') + "</td></tr>";
          }).join("") : emptyRow(3, "No active gates.")) + "</tbody></table></div>" +
          '<p class="muted">People with <b>no level</b> keep their role default and can scan at every zone (the ticket itself still has to be valid for that gate): ' + esc((w.unrestricted || []).map(function (u) { return u.name + " (" + u.role + ")"; }).join(", ") || "nobody") + ".</p>";
      }).catch(function (e) { $("#alWho").innerHTML = errBlock(e); });
      $("#alTest").addEventListener("submit", function (ev) {
        ev.preventDefault();
        var z = $("#tuGate").value, out = $("#tuOut"); out.textContent = "Testing...";
        return call("admin_al_test", { p_app: APP, p_user_id: $("#tuPerson").value, p_gate: z ? (gateOf[z] || z) : "MAIN", p_event_id: $("#tuEvent").value || null, p_device: $("#tuDevice").value.trim() || null }).then(function (t) {
          var s = t.scan || {};
          out.innerHTML = (s.allowed ? pill("Allowed", "ok") : pill("Refused", "warn")) + " " + esc(s.allowed ? (s.note || (s.level ? "by level " + s.level : "")) : "reason: " + s.reason) +
            '<div class="muted">Role ' + esc(t.role) + (t.restricted ? ", limited by a level" : ", no level (role default)") + (t.enforcement_on ? "" : "; enforcement is OFF, so nobody is limited yet") + ". Capabilities from levels: " + esc((t.capabilities || []).join(", ") || "none") + "</div>";
        }).catch(function (e) { out.innerHTML = errBlock(e); });
      });
    }

    // ------------------------------------------------------------------ 3. levels
    function viewLevels(b) {
      b.innerHTML = '<section class="panel"><h2>Levels</h2><div id="lvList"></div></section>' + (ro ? "" : '<section class="panel" id="lvEditor"><h2 id="lvTitle">New level</h2><form id="lvForm" class="form" novalidate></form></section>');
      $("#lvList").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Level</th><th scope="col">Zones</th><th scope="col">Device</th><th scope="col">Longest</th><th scope="col">Can do</th><th scope="col">Assigned</th>' +
        (ro ? "" : '<th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th>') + "</tr></thead><tbody>" +
        (cat.levels || []).map(function (l) {
          return "<tr><td><b>" + esc(l.label) + "</b>" + (l.builtin ? "" : " " + pill("custom")) + '<div class="muted">' + esc(l.description) + '</div><div class="muted">Suggested role: ' + esc(l.suggested_role) + "</div></td><td>" + esc(zones(l.zones)) + "</td><td>" + (l.require_device ? pill("registered only", "warn") : '<span class="muted">any</span>') +
            "</td><td>" + (l.max_hours ? esc(l.max_hours) + " h" : '<span class="muted">no limit</span>') + '</td><td class="muted">' + esc((l.capabilities || []).join(", ")) + "</td><td>" + esc(l.active_assignments) + "</td>" +
            (ro ? "" : '<td><button type="button" class="btn ghost sm" data-edit="' + esc(l.key) + '">Edit</button>' + (l.builtin ? "" : ' <button type="button" class="btn ghost sm" data-del="' + esc(l.key) + '">Delete</button>') + "</td>") + "</tr>";
        }).join("") + "</tbody></table></div>" +
        '<p class="muted">Enforced today in the Staff app calls: scan, scan_pass, scan_badge (scan.use, with zone, event and device checks), lookups (scan.lookup, orders.view), door sale, comps, refunds, ticket changes and lanyard linking. Other capabilities are listed for planning and are not enforced yet (the hub\'s own admin pages are still governed by roles; see the access levels doc).</p>';
      if (ro) { A.roSweep && A.roSweep(); return; }
      var groups = {};
      (cat.capabilities || []).forEach(function (c) { (groups[c.group] = groups[c.group] || []).push(c); });
      function editor(l) {
        l = l || { key: "", label: "", description: "", suggested_role: "volunteer", zones: [], require_device: false, max_hours: null, capabilities: [] };
        var allZ = cat.zones || [];
        $("#lvTitle").textContent = l.key ? "Edit " + l.label : "New level";
        $("#lvForm").innerHTML = '<label>Key (letters and underscores)<input id="lvKey" maxlength="40" value="' + esc(l.key) + '"' + (l.key ? " disabled" : "") + "></label>" +
          '<label>Name<input id="lvLabel" maxlength="80" value="' + esc(l.label) + '"></label><label class="wide">What it is for<input id="lvDesc" maxlength="300" style="width:100%;min-width:320px" value="' + esc(l.description) + '"></label>' +
          '<label>Suggested role<select id="lvRole">' + ["volunteer", "staff", "lead", "viewer", "support", "admin"].map(function (r) { return opt(r, r, r === l.suggested_role); }).join("") + "</select></label>" +
          '<label>Longest assignment (hours, blank = no limit)<input id="lvMax" type="number" min="1" max="720" value="' + esc(l.max_hours == null ? "" : l.max_hours) + '"></label>' +
          '<label class="check"><input type="checkbox" id="lvDev"' + (l.require_device ? " checked" : "") + "> Must scan from a registered device</label>" +
          '<fieldset class="wide"><legend>Zones</legend><label class="check"><input type="checkbox" data-lz="all"' + ((l.zones || []).indexOf("all") >= 0 ? " checked" : "") + "> Every zone</label> " +
          allZ.map(function (z) { return '<label class="check"><input type="checkbox" data-lz="' + esc(z) + '"' + ((l.zones || []).indexOf(z) >= 0 ? " checked" : "") + "> " + esc(zl(z)) + "</label>"; }).join(" ") + "</fieldset>" +
          '<fieldset class="wide"><legend>Capabilities</legend>' + Object.keys(groups).map(function (g) {
            return '<div><b>' + esc(g) + "</b><br>" + groups[g].map(function (c) {
              return '<label class="check" title="' + esc(c.enforced_in && c.enforced_in.length ? "Enforced in: " + c.enforced_in.join(", ") : "Not enforced in the Staff app yet") + '"><input type="checkbox" data-lc="' + esc(c.key) + '"' + ((l.capabilities || []).indexOf(c.key) >= 0 ? " checked" : "") + "> " +
                esc(c.label) + (c.enforced_in && c.enforced_in.length ? " " + pill("enforced", "ok") : "") + "</label>";
            }).join(" ") + "</div>";
          }).join("") + "</fieldset>" +
          '<p class="err wide" id="lvErr" role="alert"></p><div class="btns wide"><button type="submit" class="btn">Save level</button> <button type="button" class="btn ghost" id="lvNew">New level</button></div>';
        on($("#lvNew"), "click", function () { editor(null); });
      }
      editor(null);
      $$("[data-edit]").forEach(function (x) { on(x, "click", function () { editor(levelOf(x.dataset.edit)); $("#lvEditor").scrollIntoView({ behavior: "smooth", block: "start" }); }); });
      $$("[data-del]").forEach(function (x) {
        on(x, "click", function () {
          return confirmAction({ title: "Delete this level?", message: "Only a custom level with no assignments can be deleted.", confirmLabel: "Delete", danger: true, reason: false }).then(function (ok) {
            if (!ok) return;
            return call("admin_al_delete_level", { p_app: APP, p_key: x.dataset.del }).then(function () { toast("Deleted."); return loadCat().then(function () { return render(); }); });
          }).catch(function (e) { toast(e.message || "Could not delete."); });
        });
      });
      $("#lvForm").addEventListener("submit", function (ev) {
        ev.preventDefault();
        var err = $("#lvErr"); err.textContent = "";
        var key = $("#lvKey").value.trim(), zs = $$("[data-lz]").filter(function (c) { return c.checked; }).map(function (c) { return c.dataset.lz; });
        if (zs.indexOf("all") >= 0) zs = ["all"];
        var caps = $$("[data-lc]").filter(function (c) { return c.checked; }).map(function (c) { return c.dataset.lc; });
        return call("admin_al_save_level", { p_app: APP, p_key: key, p_label: $("#lvLabel").value.trim(), p_description: $("#lvDesc").value.trim(), p_suggested_role: $("#lvRole").value, p_zones: zs,
          p_require_device: $("#lvDev").checked, p_max_hours: $("#lvMax").value === "" ? null : Number($("#lvMax").value), p_capabilities: caps }).then(function () {
          toast("Level saved.");
          return loadCat().then(function () { return render(); });
        }).catch(function (e) { err.textContent = e.message || "Could not save."; });
      });
    }

    // ------------------------------------------------------------------ 4. audit
    function viewAudit(b) {
      b.innerHTML = '<section class="panel"><h2>Audit</h2><p class="muted">Every assignment, revoke and level change, and every scan an access level refused at a gate. Refused sales, comps and refunds show the person a 403 message and are not logged here.</p><div id="auList"><p class="muted" role="status">Loading...</p></div></section>';
      return call("admin_al_audit", { p_app: APP, p_limit: 150 }).then(function (rows) {
        $("#auList").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">When</th><th scope="col">What</th><th scope="col">Person</th><th scope="col">By</th><th scope="col">Detail</th></tr></thead><tbody>' +
          (rows.length ? rows.map(function (r) {
            var what = r.kind === "refused" ? pill("Scan refused", "warn") + " " + esc(r.reason || "") : esc((r.action || "").replace(/^al_/, "").replace(/_/g, " ")) + (r.level ? " (" + esc(r.level) + ")" : "");
            var d = r.detail || {}, det = r.kind === "refused" ? "gate " + esc(String(d.gate || "").split(":").pop() || "-") + ", zone " + esc(d.zone || "-") + (d.device ? ", device " + esc(d.device) : "") : esc(r.reason || "");
            return "<tr><td>" + esc(fmtDT(r.at)) + "</td><td>" + what + "</td><td>" + esc(r.who || "") + "</td><td>" + esc(r.by || "") + '</td><td class="muted">' + det + "</td></tr>";
          }).join("") : emptyRow(5, "Nothing yet.")) + "</tbody></table></div>";
      }).catch(function (e) { $("#auList").innerHTML = errBlock(e); });
    }

    $$("#alTabs [data-tab]").forEach(function (x) { on(x, "click", function () { setTab(x.dataset.tab); }); });
    on($("#alRefresh"), "click", function () { cat = null; render(); });
    return render();
  };
})();
