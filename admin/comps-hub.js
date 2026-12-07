/* Concours hub: Comp tools (2026-11-27). First draft for human review. Back end: backend/84-comp-handout.sql and 85-comp-form-data.sql.
   Four things on one page: the optional comp approval limit (OFF until an admin sets one), requests and second-admin approvals, comps by issuer for finance,
   and print links for comp recipients (the print-at-home ticket page; raw tokens are shown once, in a download). Sends no email.
   Loaded after admin.js, which hands over its helpers as window.ADM. Read roles see everything with emails masked; the database enforces who can change anything. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, fmtDT = A.fmtDT, toast = A.toast, confirmAction = A.confirmAction, on = A.on, pill = A.pill,
    emptyRow = A.emptyRow, errBlock = A.errBlock, main = function () { return A.main(); }, EMAIL_RE = A.EMAIL_RE;
  var NOT_ON = "Not switched on yet - needs backend/84-comp-handout.sql and 85-comp-form-data.sql applied.";
  function r84(fn, args) {
    return A.rpc("tix", fn, args).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }
  function ticketLink(o, k) { return new URL("../order/tickets.html", location.href).href + "?o=" + encodeURIComponent(o) + "&k=" + encodeURIComponent(k); }

  VIEWS.comptools = function () {
    var ro = A.isRO(), data = {};
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Comp tools</h1><div class="muted">Hand out comps with a safety net: an optional approval limit, a second-admin approval, comps by issuer, and print links for recipients. Nothing here sends email. Issue comps on the Comps page.</div></div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="ctRefresh">Refresh</button></div></div>' +
      '<section class="panel" aria-labelledby="ctH1"><h2 id="ctH1">Approval limit</h2><div id="ctLimit"><p class="muted" role="status">Loading...</p></div></section>' +
      '<section class="panel" aria-labelledby="ctH2"><h2 id="ctH2">Approvals</h2><div id="ctApprovals"><p class="muted">Loading...</p></div><div id="ctRequest"></div></section>' +
      '<section class="panel" aria-labelledby="ctH3"><h2 id="ctH3">Comps by issuer</h2><div id="ctIssuer"><p class="muted">Loading...</p></div></section>' +
      '<section class="panel" aria-labelledby="ctH4"><h2 id="ctH4">Print links for recipients</h2><div id="ctLinks"></div></section></div>';

    function paintLimit(s) {
      $("#ctLimit").innerHTML = '<p>' + (s.enabled ? 'A single issue action of more than <b>' + esc(s.approval_limit) + '</b> tickets needs a ' + (s.require_second_admin ? 'second admin\'s ' : '') + 'approval.' : 'No limit is set (OFF). Comps are issued exactly as before.') +
        ' <span class="muted">Pending requests: ' + esc(s.pending || 0) + '.</span></p>' +
        (ro ? "" : '<form class="form" id="ctLimitForm" novalidate>' + A.fld("ctLimitN", "Approval limit (tickets in one action)", "number", s.approval_limit == null ? "" : s.approval_limit, { attrs: ' min="1" max="1000" step="1"', hint: "Leave blank to turn the limit off. Finance decides the number." }) +
          A.fld("ctSecond", "A second admin must approve", "check", s.require_second_admin) + '<div class="btns wide"><button type="submit" class="btn" id="ctLimitSave">Save limit</button></div><p class="err wide" id="ctLimitErr" role="alert"></p></form>');
      var f = $("#ctLimitForm"); if (!f) return;
      f.addEventListener("submit", function (ev) {
        ev.preventDefault(); $("#ctLimitErr").textContent = "";
        var n = $("#ctLimitN").value.trim();
        if (n !== "" && (!/^\d+$/.test(n) || Number(n) < 1 || Number(n) > 1000)) { $("#ctLimitErr").textContent = "Enter a whole number from 1 to 1000, or leave it blank."; return; }
        return confirmAction({ title: n === "" ? "Turn the approval limit off?" : "Set the limit to " + n + " tickets?", message: "This changes who can issue comps in one go. It is logged.", confirmLabel: "Save", reason: false }).then(function (ok) {
          if (!ok) return;
          return r84("admin_comp_settings_set", { p_app: APP, p: { approval_limit: n === "" ? null : Number(n), require_second_admin: $("#ctSecond").checked, _reason: "comp approval settings" } })
            .then(function () { toast("Saved."); return load(); });
        }).catch(function (e) { $("#ctLimitErr").textContent = e.message || "Could not save."; });
      });
    }

    function paintApprovals(rows) {
      $("#ctApprovals").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Requested</th><th scope="col">By</th><th scope="col">What</th><th scope="col" class="num">Tickets</th><th scope="col">Status</th>' +
        (ro ? "" : '<th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th>') + "</tr></thead><tbody>" +
        (rows.length ? rows.map(function (a) {
          var st = a.status === "pending" ? pill("pending", "warn") : a.status === "approved" ? pill("approved", "ok") : pill(a.status);
          return "<tr><td>" + esc(fmtDT(a.requested_at)) + "</td><td>" + esc(a.requested_email || "-") + "</td><td>" + esc(a.ticket_type || "-") + " x " + esc(a.qty) + " for " + esc(a.people || 1) + " (" + esc(a.reason_code) + ")" + (a.note ? '<div class="muted">' + esc(a.note) + "</div>" : "") +
            '</td><td class="num">' + esc(a.total) + "</td><td>" + st + (a.decided_email ? '<div class="muted">' + esc(a.decided_email) + (a.decision_note ? ": " + esc(a.decision_note) : "") + "</div>" : "") + "</td>" +
            (ro ? "" : "<td>" + (a.status === "pending" ? '<button type="button" class="btn sm" data-ap="' + esc(a.id) + '" data-do="approve">Approve</button> <button type="button" class="btn ghost sm" data-ap="' + esc(a.id) + '" data-do="reject">Reject</button> <button type="button" class="btn ghost sm" data-ap="' + esc(a.id) + '" data-do="cancel">Cancel mine</button>' : "") + "</td>") + "</tr>";
        }).join("") : emptyRow(ro ? 5 : 6, "No requests yet. A request is only needed when a limit is set and a batch is over it.")) + "</tbody></table></div>";
      $$("[data-ap]").forEach(function (b) {
        on(b, "click", function () {
          var d = b.dataset["do"], id = b.dataset.ap;
          return confirmAction({ title: d === "approve" ? "Approve and issue these comps?" : d === "reject" ? "Reject this request?" : "Cancel your request?",
            message: d === "approve" ? "The comps are issued now and the approval is recorded. No email is sent." : "Nothing is issued.", confirmLabel: d === "approve" ? "Approve and issue" : d === "reject" ? "Reject" : "Cancel request", reason: true }).then(function (res) {
            if (!res) return;
            var note = typeof res === "string" ? res : null;
            var p = d === "approve" ? r84("admin_comp_approve", { p_app: APP, p_id: id, p_note: note }) : r84("admin_comp_decide_no", { p_app: APP, p_id: id, p_note: note || "no reason given", p_cancel: d === "cancel" });
            return p.then(function (r) { toast(d === "approve" ? (r.issued || 0) + " comp ticket(s) issued." : "Done."); return load(); });
          }).catch(function (e) { toast(e.message || "Could not complete that."); });
        });
      });
    }

    function paintRequest(form) {
      if (ro) { $("#ctRequest").innerHTML = ""; return; }
      var cat = A.cat() || { events: [], types: [] };
      var typeOpts = '<option value="">Choose a ticket type</option>' + cat.events.map(function (e) {
        var ts = cat.types.filter(function (t) { return t.event_id === e.id; });
        return ts.length ? '<optgroup label="' + esc(e.title) + '">' + ts.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.name) + "</option>"; }).join("") + "</optgroup>" : "";
      }).join("");
      $("#ctRequest").innerHTML = '<details style="margin-top:12px"><summary><b>Request approval for a big batch</b></summary><form class="form" id="ctReqForm" novalidate>' +
        A.fld("ctrType", "Ticket type", "select", "", { html: typeOpts, required: true }) + A.fld("ctrQty", "Tickets per person", "number", 1, { attrs: ' min="1" max="50" step="1"' }) +
        A.fld("ctrReason", "Reason", "select", "", { required: true, options: [["", "Choose a reason"]].concat((form.reasons || []).map(function (x) { return [x.code, x.label]; })) }) +
        A.fld("ctrPool", "Comp pool", "select", "", { options: [["", "No pool"]].concat((form.pools || []).map(function (p) { return [p.id, p.name + " (" + Math.max(0, (p.allotment || 0) - (p.used || 0)) + " left)"]; })) }) +
        A.fld("ctrNote", "Note (who asked, why)", "textarea", "", { wide: true }) +
        A.fld("ctrList", "People (one per line: email,name)", "textarea", "", { wide: true, required: true, hint: "Up to 200 people." }) +
        '<p class="err wide" id="ctrErr" role="alert"></p><div class="btns wide"><button type="submit" class="btn" id="ctrGo">File request</button></div></form></details>';
      $("#ctReqForm").addEventListener("submit", function (ev) {
        ev.preventDefault(); var err = $("#ctrErr"); err.textContent = "";
        var people = $("#ctrList").value.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
          var i = l.indexOf(","); return { email: (i < 0 ? l : l.slice(0, i)).trim().toLowerCase(), name: i < 0 ? null : l.slice(i + 1).trim() || null };
        });
        if (!$("#ctrType").value || !$("#ctrReason").value) { err.textContent = "Choose a ticket type and a reason."; return; }
        if (!people.length || people.length > 200) { err.textContent = "Add 1 to 200 people."; return; }
        var bad = people.filter(function (p) { return !EMAIL_RE.test(p.email); }); if (bad.length) { err.textContent = "Not a valid email: " + bad[0].email; return; }
        return r84("admin_comp_request", { p_app: APP, p_ticket_type_id: $("#ctrType").value, p_qty: Number($("#ctrQty").value) || 1, p_reason_code: $("#ctrReason").value,
          p_note: $("#ctrNote").value.trim() || null, p_pool_id: $("#ctrPool").value || null, p_recipients: people })
          .then(function (r) { toast(r.message || "Done."); return load(); }).catch(function (e) { err.textContent = e.message || "Could not file the request."; });
      });
    }

    function paintIssuer(rep) {
      var rows = rep.by_issuer || [];
      $("#ctIssuer").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Issued by</th><th scope="col" class="num">Comps</th><th scope="col" class="num">Sponsor</th><th scope="col" class="num">Straight</th><th scope="col" class="num">Face value</th><th scope="col" class="num">Claimed</th><th scope="col" class="num">Attended</th><th scope="col">Last issued</th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (x) {
          return "<tr><td>" + esc(x.issuer_email) + '</td><td class="num">' + esc(x.issued) + '</td><td class="num">' + esc(x.sponsor_comps) + '</td><td class="num">' + esc(x.straight_comps) + '</td><td class="num">' + esc(A.money(x.face_value_cents)) +
            '</td><td class="num">' + esc(x.claimed) + '</td><td class="num">' + esc(x.attended) + "</td><td>" + esc(fmtDT(x.last_issued)) + "</td></tr>";
        }).join("") : emptyRow(8, "No comps issued yet.")) + "</tbody></table></div>" +
        '<p class="hint">Face value is the ticket price the comp would have cost. It is not revenue.</p>';
    }

    function paintLinks() {
      if (ro) { $("#ctLinks").innerHTML = '<p class="muted">Admins make print links.</p>'; return; }
      var d = new Date(); d.setHours(0, 0, 0, 0);
      var local = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      $("#ctLinks").innerHTML = '<p>Make a link for every comp order issued since a date. Each link opens that guest\'s printable ticket page (no login). It identifies the ticket at the box office or will-call desk; entry at the gate is the app pass (guest signs in with the same email) or the door name list. Tokens are shown once, in the file you download, and expire in 30 days. Share each link only with its guest.</p>' +
        '<form class="form" id="ctLinkForm" novalidate>' + A.fld("ctSince", "Comp orders issued since", "datetime-local", local, { required: true }) + '<div class="btns wide"><button type="submit" class="btn" id="ctLinkGo">Make links and download CSV</button></div><p class="err wide" id="ctLinkErr" role="alert"></p></form>';
      $("#ctLinkForm").addEventListener("submit", function (ev) {
        ev.preventDefault(); var err = $("#ctLinkErr"); err.textContent = "";
        var since = new Date($("#ctSince").value); if (isNaN(since)) { err.textContent = "Pick a date and time."; return; }
        return confirmAction({ title: "Make print links?", message: "Links are made for comp orders issued since " + esc(since.toLocaleString()) + ". Older links for the same orders stop working after four newer ones.", confirmLabel: "Make links", reason: false }).then(function (ok) {
          if (!ok) return;
          return r84("admin_comp_links", { p_app: APP, p_order_ids: null, p_since: since.toISOString(), p_days: 30 }).then(function (r) {
            if (!r.count) { toast("No comp orders in that window."); return; }
            var rows = r.links.map(function (l) { return { order_number: l.order_number, name: l.name || "", email: l.email || "", tickets: l.tickets, link: ticketLink(l.order_id, l.token), expires: l.expires_at }; });
            A.download("concours-comp-links-" + A.todayStr() + ".csv", A.toCSV([["order_number", "order_number"], ["name", "name"], ["email", "email"], ["tickets", "tickets"], ["link", "link"], ["expires", "expires"]], rows));
            toast(r.count + " link(s) downloaded. Keep the file private.");
          });
        }).catch(function (e) { err.textContent = e.message || "Could not make links."; });
      });
    }

    function load() {
      return A.loadCatalog().then(function () {
        return Promise.all([r84("admin_comp_settings", { p_app: APP }), r84("admin_comp_approvals", { p_app: APP, p_status: null }), r84("admin_comp_by_issuer", { p_app: APP, p_year: null }),
          r84("admin_comp_form_data", { p_app: APP }).catch(function () { return { reasons: [], pools: [] }; })]);
      }).then(function (r) { data.s = r[0]; paintLimit(r[0]); paintApprovals(r[1] || []); paintRequest(r[3] || {}); paintIssuer(r[2] || {}); paintLinks(); A.roSweep && A.roSweep(); })
        .catch(function (e) { $("#ctLimit").innerHTML = errBlock(e); });
    }
    on($("#ctRefresh"), "click", load);
    return load();
  };
})();
