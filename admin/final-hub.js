/* Concours hub: Event date display (2026-11-26). First draft for human review. Back end: backend/57-etix-final-gaps.sql.
   Etix "Display Date & Time" lets staff hide the date and time of a performance on the public page. Here the choice is stored per event and shown in the Performance schedule
   report. The public order page does not read it yet (storefront cutover reads tix.ev_display_flags), so nothing changes for visitors today.
   Loaded after admin.js, which hands over its helpers as window.ADM. Reads work for admin, support and viewer; the change is admin only, enforced in the database. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, fmtDT = A.fmtDT, toast = A.toast, confirmAction = A.confirmAction, on = A.on, pill = A.pill,
    emptyRow = A.emptyRow, errBlock = A.errBlock, main = function () { return A.main(); };
  var NOT_ON = "Not switched on yet - needs backend/57-etix-final-gaps.sql applied.";
  function r57(fn, args) {
    return A.rpc("tix", fn, args).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }
  VIEWS.evdisplay = function () {
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Event date display</h1><div class="muted">Choose whether an event shows its date and time on the public page. The choice is saved now; the order page starts reading it at the storefront cutover, so visitors see no change yet. Time zones are edited on the Event setup page.</div></div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="edRefresh">Refresh</button></div></div>' +
      '<section class="panel"><div id="edBody"><p class="muted" role="status">Loading...</p></div></section></div>';
    function load() {
      return r57("admin_ev_display_list", { p_app: APP }).then(function (rows) {
        var ro = A.isRO();
        $("#edBody").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Event</th><th scope="col">Starts</th><th scope="col">Time zone</th><th scope="col">Published</th><th scope="col">Date on public page</th>' +
          (ro ? "" : '<th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th>') + "</tr></thead><tbody>" +
          (rows.length ? rows.map(function (e) {
            return "<tr><td><b>" + esc(e.title) + "</b></td><td>" + esc(fmtDT(e.starts_at)) + "</td><td>" + esc(e.timezone) + "</td><td>" + (e.published ? pill("yes", "ok") : pill("no")) + "</td><td>" +
              (e.show_date_time ? pill("Shown", "ok") : pill("Hidden", "warn")) + "</td>" +
              (ro ? "" : '<td><button type="button" class="btn ghost sm" data-ed="' + esc(e.id) + '" data-show="' + (e.show_date_time ? "0" : "1") + '">' + (e.show_date_time ? "Hide date" : "Show date") + "</button></td>") + "</tr>";
          }).join("") : emptyRow(ro ? 5 : 6, "No events yet.")) + "</tbody></table></div>";
        $$("[data-ed]").forEach(function (b) {
          on(b, "click", function () {
            var show = b.dataset.show === "1";
            return confirmAction({ title: show ? "Show the date and time?" : "Hide the date and time?", message: "This is saved for the event. The public order page does not read it until the storefront cutover.", confirmLabel: show ? "Show date" : "Hide date", reason: false }).then(function (ok) {
              if (!ok) return;
              return r57("admin_ev_display_set", { p_app: APP, p_event: b.dataset.ed, p_show: show }).then(function () { toast("Saved."); return load(); });
            }).catch(function (e) { toast(e.message || "Could not save."); });
          });
        });
        A.roSweep && A.roSweep();
      }).catch(function (e) { $("#edBody").innerHTML = errBlock(e); });
    }
    on($("#edRefresh"), "click", load);
    return load();
  };
})();
