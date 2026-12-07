/* Concours hub: Staff location sharing (2026-11-27). First draft for human review (counsel to confirm the retention period and the notice text). Back end: backend/150-staff-location.sql, docs/STAFF-LOCATION-2026-11-27.md.
   Trolley drivers (and other designated staff) use the Staff app. An admin switches location sharing ON for a person here (optionally as the driver of a vehicle); the person then switches themselves ON
   SHIFT in their app profile. Only then does their phone's position feed the live trolley map and "nearest staff" for dispatch. Admins and leads see who is where; viewer and support see counts only.
   Everything is enforced in the database; this page only shows it. Loaded after admin.js, which hands over its helpers as window.ADM. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, fmtDT = A.fmtDT, toast = A.toast, confirmAction = A.confirmAction, on = A.on, pill = A.pill,
    emptyRow = A.emptyRow, errBlock = A.errBlock, main = function () { return A.main(); };
  var NOT_ON = "Not switched on yet - needs backend/150-staff-location.sql applied.";
  function call(fn, args) {
    return A.rpc("staff", fn, args).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }
  function opt(v, label, sel) { return '<option value="' + esc(v) + '"' + (sel ? " selected" : "") + ">" + esc(label) + "</option>"; }
  function ago(s) { if (s == null) return "never"; if (s < 90) return s + " s ago"; if (s < 5400) return Math.round(s / 60) + " min ago"; return Math.round(s / 3600) + " h ago"; }

  VIEWS.stafflocation = function () {
    var ro = A.isRO(), role = A.role(), isAdmin = role === "admin", lead = role === "admin" || role === "lead";
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Staff location sharing</h1><div class="muted">Trolley drivers and other designated staff can share their phone\'s location from the Staff app. ' +
      '<b>Three things must all be true</b> before one position is stored: this feature is switched on, an admin has enabled the person here, and the person has switched themselves on shift in their app profile. Off shift, nothing is stored and nothing is shown. ' +
      'The public only ever sees the trolley marker (rounded to about 11 m, hidden after 3 minutes), never a name. Admins and leads see who is where; view-only roles see counts only.</div></div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="slRefresh">Refresh</button></div></div><div id="slNotice"></div><div id="slBody"><p class="muted" role="status">Loading...</p></div></div>';

    function loadAll() {
      var b = $("#slBody");
      var s = call("admin_loc_summary", { p_app: APP });
      var l = lead ? call("admin_loc_list", { p_app: APP }) : Promise.resolve(null);
      return Promise.all([s, l]).then(function (r) { draw(b, r[0], r[1]); }).catch(function (e) { b.innerHTML = e.notOn ? '<div class="notice" role="status">' + esc(e.message) + "</div>" : errBlock(e); });
    }

    function draw(b, sm, lst) {
      $("#slNotice").innerHTML = sm.feature_on ? "" : '<div class="notice warn" role="status">Location sharing is switched OFF. You can set people up now, but no phone can go on shift or send a position until it is switched on.</div>';
      var html = '<section class="panel"><h2>Right now</h2><div class="cards">' +
        card("Enabled people", sm.enabled_people) + card("On shift", sm.on_shift) + card("Sending a position now", sm.reporting_now) + card("Vehicles with a driver", sm.vehicles_with_driver) + card("Positions kept for", sm.retention_days + " days") +
        '</div><p class="muted">Last position received: ' + (sm.last_update ? esc(fmtDT(sm.last_update)) : "none yet") + '. A position older than ' + Math.round(sm.stale_seconds / 60 * 10) / 10 + ' minutes counts as stale and is hidden.</p></section>';
      if (lst) {
        html += '<section class="panel"><h2>People</h2><div class="tablewrap"><table><thead><tr><th scope="col">Person</th><th scope="col">Role</th><th scope="col">Vehicle</th><th scope="col">Shift</th><th scope="col">Last position</th>' +
          (isAdmin ? '<th scope="col"></th>' : "") + "</tr></thead><tbody>" +
          ((lst.people || []).length ? lst.people.map(function (p) {
            var pos = p.fresh && p.lat != null ? '<a target="_blank" rel="noopener" href="https://www.google.com/maps?q=' + p.lat + "," + p.lng + '">' + ago(p.age_s) + " (map)</a>" : (p.last_at ? "stale or off shift (" + ago(p.age_s) + ")" : "never");
            return "<tr><td>" + esc(p.name) + '<div class="muted">' + esc(p.email || "") + (p.note ? " - " + esc(p.note) : "") + "</div></td><td>" + esc(p.role) + (p.team ? ", " + esc(p.team) : "") + "</td><td>" + (p.vehicle ? esc(p.vehicle.name) : '<span class="muted">none (dispatch only)</span>') + "</td><td>" +
              (p.on_shift ? pill("On shift", "ok") : pill("Off shift")) + "</td><td>" + pos + "</td>" +
              (isAdmin ? '<td><button type="button" class="btn ghost sm" data-revoke="' + esc(p.user_id) + '" data-name="' + esc(p.name) + '">Turn off</button></td>' : "") + "</tr>";
          }).join("") : emptyRow(isAdmin ? 6 : 5, "Nobody has location sharing enabled yet.")) + "</tbody></table></div></section>";
        if (isAdmin) {
          html += '<section class="panel"><h2>Enable location sharing for a person</h2><form id="slForm" class="form" novalidate>' +
            '<label>Person<select id="slPerson">' + (lst.candidates || []).map(function (m) { return opt(m.user_id, m.name + " (" + m.role + (m.team ? ", " + m.team : "") + ")"); }).join("") + "</select></label>" +
            '<label>Drives vehicle (optional)<select id="slVeh">' + opt("", "None: dispatch only, not shown on the trolley map") + (lst.vehicles || []).map(function (v) { return opt(v.id, v.name + (v.route ? " (" + v.route + ")" : "")); }).join("") + "</select></label>" +
            '<label class="wide">Note (saved in the audit log)<input id="slNote" maxlength="200" style="width:100%;min-width:320px" placeholder="Trolley driver, Saturday shift"></label>' +
            '<p class="muted wide">The person must still switch themselves on shift in the Staff app (Signed in menu, Location sharing). A new setup always starts off shift. They see a notice that explains what is collected before the phone asks for permission.</p>' +
            '<p class="err wide" id="slErr" role="alert"></p><div class="btns wide"><button type="submit" class="btn">Enable</button></div></form></section>' +
            '<section class="panel"><h2>Retention</h2><form id="slSet" class="form" novalidate><label>Keep positions for (days, 1 to 90)<input type="number" id="slRet" min="1" max="90" value="' + esc(lst.retention_days) + '"></label>' +
            '<label>Treat a position as stale after (seconds, 30 to 3600)<input type="number" id="slStale" min="30" max="3600" value="' + esc(lst.stale_seconds) + '"></label>' +
            '<p class="err wide" id="slSetErr" role="alert"></p><div class="btns wide"><button type="submit" class="btn">Save</button></div></form></section>';
        }
        html += '<section class="panel"><h2>Nearest staff to a place</h2><div class="muted">Uses the last position of people who are on shift (and fresh). For dispatch: who can get to a location fastest.</div>' +
          '<form id="slNear" class="form" novalidate><label>Place<select id="slPlace"><option value="">Loading places...</option></select></label><div class="btns wide"><button type="submit" class="btn">Find nearest</button></div><div id="slNearOut" class="wide" role="status"></div></form></section>';
      } else {
        html += '<div class="notice" role="status">View-only: you can see the counts above. Names and positions are visible to leads and admins only, and nothing on this page can be changed from a view-only login.</div>';
      }
      b.innerHTML = html;
      if (!lst) return;
      if (isAdmin) {
        $$("#slBody [data-revoke]").forEach(function (x) {
          on(x, "click", function () {
            return confirmAction({ title: "Turn off location sharing for " + x.dataset.name + "?", message: "It stops on the very next call from their phone, and the marker leaves the trolley map at once. Their stored positions are kept until the retention period ends unless you delete them below.", confirmLabel: "Turn off", danger: true, reason: false }).then(function (ok) {
              if (!ok) return;
              return confirmAction({ title: "Also delete their stored positions?", message: "Choose Confirm to delete their position history now, or Cancel to keep it until it is purged automatically.", confirmLabel: "Delete history too", reason: false }).then(function (del) {
                return call("admin_loc_revoke", { p_app: APP, p_user_id: x.dataset.revoke, p_delete_history: !!del }).then(function () { toast("Turned off."); return loadAll(); }).catch(function (e) { toast(e.message || "Could not turn off."); });
              });
            });
          });
        });
        if ($("#slForm")) $("#slForm").addEventListener("submit", function (ev) {
          ev.preventDefault(); var err = $("#slErr"); err.textContent = "";
          if (!$("#slPerson").value) { err.textContent = "Choose a person."; return; }
          return call("admin_loc_grant", { p_app: APP, p_user_id: $("#slPerson").value, p_vehicle_id: $("#slVeh").value || null, p_note: $("#slNote").value.trim() || null }).then(function () { toast("Enabled. They switch themselves on shift in the Staff app."); return loadAll(); })
            .catch(function (e) { err.textContent = e.message || "Could not enable."; });
        });
        $("#slSet").addEventListener("submit", function (ev) {
          ev.preventDefault(); var err = $("#slSetErr"); err.textContent = "";
          return call("admin_loc_settings", { p_app: APP, p_retention_days: parseInt($("#slRet").value, 10), p_stale_seconds: parseInt($("#slStale").value, 10) }).then(function () { toast("Saved."); return loadAll(); })
            .catch(function (e) { err.textContent = e.message || "Could not save."; });
        });
      }
      A.rpc("ops", "dispatch_locations", { p_app: APP }).then(function (places) {
        $("#slPlace").innerHTML = opt("", "Choose a place") + (places || []).map(function (p) { return opt(p.source + ":" + p.id, p.name + (p.demo ? " (demo)" : "")); }).join("");
      }).catch(function () { $("#slPlace").innerHTML = opt("", "No places available"); });
      $("#slNear").addEventListener("submit", function (ev) {
        ev.preventDefault(); var v = $("#slPlace").value, out = $("#slNearOut"); out.textContent = "";
        if (!v) { out.textContent = "Choose a place."; return; }
        var sp = v.split(":");
        return call("admin_loc_nearest_to_place", { p_app: APP, p_source: sp[0], p_id: sp.slice(1).join(":"), p_limit: 5 }).then(function (r) {
          out.innerHTML = (r.staff || []).length ? '<ol>' + r.staff.map(function (s) { return "<li>" + esc(s.name) + " (" + esc(s.role) + (s.team ? ", " + esc(s.team) : "") + (s.vehicle ? ", driving " + esc(s.vehicle) : "") + "): about " + (s.distance_m >= 1000 ? (s.distance_m / 1000).toFixed(1) + " km" : s.distance_m + " m") + " away, position " + ago(s.age_s) + "</li>"; }).join("") + "</ol>"
            : '<span class="muted">Nobody on shift has a fresh position near ' + esc(r.place) + ".</span>";
        }).catch(function (e) { out.textContent = e.message || "Could not search."; });
      });
    }
    function card(label, val) { return '<div class="card"><div class="muted">' + esc(label) + '</div><div class="big">' + esc(val == null ? "0" : String(val)) + "</div></div>"; }
    on($("#slRefresh"), "click", loadAll);
    return loadAll();
  };
})();
