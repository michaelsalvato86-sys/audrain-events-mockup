/* Concours hub: Sponsors and comp desk, plus the Ticket transfers report (2026-11-27). First draft for human review. Back end: backend/100-sponsor-deals.sql,
   101-ticket-transfer-guard.sql and 102-sponsor-ticket-picker.sql.
   Curtis (or an admin) enters a sponsor DEAL (sponsor, deal value, how many tickets of which type), approves it (the approval IS the comp approval), then makes CLAIM LINKS.
   The sponsor hands a link to each employee, friend or family member; each person opens the link, gives a name and email (no payment) and gets a comp ticket on their own pass.
   Mail Hub: this page sends nothing. The links are a CSV download that Curtis sends himself from Mail Hub.
   Loaded after admin.js, which hands over its helpers as window.ADM. Read roles see everything with emails masked; the database decides who can change anything:
   an admin, or a support/viewer login holding sponsors.manage (enter deals, links) and comps.approve (approve deals). */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, fmtDT = A.fmtDT, toast = A.toast, confirmAction = A.confirmAction, on = A.on, pill = A.pill,
    emptyRow = A.emptyRow, errBlock = A.errBlock, main = function () { return A.main(); }, EMAIL_RE = A.EMAIL_RE;
  var NOT_ON = "Not switched on yet - needs backend/100-sponsor-deals.sql, 101 and 102 applied.";
  function r(fn, args) {
    return A.rpc("tix", fn, args).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }
  function claimUrl(tok) { return new URL("../order/claim.html", location.href).href + "?t=" + encodeURIComponent(tok); }
  function usd(c) { return "$" + (Number(c || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
  function statusPill(s) { return s === "approved" ? pill("approved", "ok") : s === "pending" ? pill("waiting for approval", "warn") : s === "draft" ? pill("draft") : pill(s); }

  VIEWS.sponsordesk = function () {
    var sel = null, lastLinks = {}, list = null, types = null;
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Sponsors and comp desk</h1><div class="muted">Enter a sponsor deal, approve it, then make claim links the sponsor can hand to guests. This page sends no email: download the links and send them from Mail Hub.</div></div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="spRefresh">Refresh</button></div></div>' +
      '<div id="spNote"></div><section class="panel" aria-labelledby="spH1"><h2 id="spH1">Deals</h2><div id="spList"><p class="muted" role="status">Loading...</p></div><div id="spNew"></div></section>' +
      '<section class="panel" id="spDetailPanel" aria-labelledby="spH2" hidden><h2 id="spH2">Deal</h2><div id="spDetail"></div></section></div>';
    on($("#spRefresh"), "click", function () { return load(); });

    function btn(cls, attrs, label) { return "<button " + (/type="submit"/.test(attrs) ? "" : 'type="button" ') + 'class="btn ' + cls + '" data-rr="1" ' + attrs + ">" + esc(label) + "</button>"; }
    function typeOpts(sel0) {
      var evs = (types && types.events) || [], tys = (types && types.types) || [];
      return '<option value="">Choose a ticket type</option>' + evs.map(function (e) {
        var ts = tys.filter(function (t) { return t.event_id === e.id && t.kind !== "addon"; });
        return ts.length ? '<optgroup label="' + esc(e.title + (e.published ? "" : " (not published)")) + '">' + ts.map(function (t) {
          return '<option value="' + esc(t.id) + '"' + (t.id === sel0 ? " selected" : "") + ">" + esc(t.name + " - " + usd(t.price_cents)) + "</option>"; }).join("") + "</optgroup>" : "";
      }).join("");
    }

    function paintList() {
      var can = list.can_manage;
      $("#spNote").innerHTML = list.enabled ? "" : '<div class="notice warn" role="status">Claim links are switched OFF (switch <b>sponsor_links</b>), so guests cannot open them yet. Deals, approvals and link making still work.</div>';
      var rows = list.deals || [];
      $("#spList").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Sponsor</th><th scope="col">Deal</th><th scope="col" class="num">Value</th><th scope="col" class="num">Promised</th><th scope="col" class="num">Approved</th>' +
        '<th scope="col" class="num">Links</th><th scope="col" class="num">Claimed</th><th scope="col" class="num">Attended</th><th scope="col">Status</th><th scope="col"><span style="position:absolute;left:-9999px">Open</span></th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (d) {
          return "<tr><td>" + esc(d.sponsor.name) + (d.sponsor.tier ? ' <span class="muted">' + esc(d.sponsor.tier) + "</span>" : "") + "</td><td>" + esc(d.title) + '</td><td class="num">' + esc(usd(d.deal_cents)) + '</td><td class="num">' + esc(d.promised) +
            '</td><td class="num">' + esc(d.approved) + '</td><td class="num">' + esc(d.links_made) + '</td><td class="num">' + esc(d.claimed) + '</td><td class="num">' + esc(d.attended) + "</td><td>" + statusPill(d.status) + '</td><td><button type="button" class="btn ghost sm" data-open="' + esc(d.id) + '">Open</button></td></tr>';
        }).join("") : emptyRow(10, "No sponsor deals yet." + (can ? " Use New deal to enter the first one." : ""))) + "</tbody></table></div>" +
        (can ? '<div class="btns" style="margin-top:12px">' + btn("", 'id="spNewBtn"', "New deal") + "</div>" : "");
      $$("[data-open]").forEach(function (b) { on(b, "click", function () { openDeal(b.dataset.open); }); });
      var nb = $("#spNewBtn"); if (nb) on(nb, "click", paintNew);
      if (sel) openDeal(sel, true);
    }

    // ---------------------------------------------------------------- new deal
    function allocRow(i) {
      return '<div class="field wide" data-alloc="' + i + '" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end"><div class="field" style="flex:2 1 260px"><label for="nd_t' + i + '">Ticket type</label><select id="nd_t' + i + '">' + typeOpts("") + "</select></div>" +
        '<div class="field" style="flex:0 0 110px"><label for="nd_q' + i + '">Tickets</label><input type="number" id="nd_q' + i + '" min="1" max="500" step="1" value="10"></div>' +
        '<div class="field" style="flex:1 1 160px"><label for="nd_l' + i + '">Label (optional)</label><input type="text" id="nd_l' + i + '" placeholder="e.g. Gala table"></div></div>';
    }
    function paintNew() {
      var n = 1;
      $("#spNew").innerHTML = '<details open style="margin-top:12px"><summary><b>New sponsor deal</b></summary><form class="form" id="ndForm" novalidate>' +
        A.fld("ndName", "Sponsor name", "text", "", { required: true, wide: true }) + A.fld("ndTier", "Tier (optional)", "text", "") + A.fld("ndYear", "Year", "number", new Date().getFullYear() + 1, { attrs: ' min="2024" max="2100" step="1"' }) +
        A.fld("ndContact", "Contact name (optional)", "text", "") + A.fld("ndEmail", "Contact email (optional)", "email", "") +
        A.fld("ndTitle", "Deal title", "text", "", { required: true, wide: true, hint: "For example: 2027 Gala sponsorship" }) +
        A.fld("ndValue", "Deal value ($)", "text", "", { hint: "What the sponsor is paying, for the report. Leave blank if not set." }) + A.fld("ndNotes", "Notes", "textarea", "", { wide: true }) +
        '<div class="wide"><b>Tickets the sponsor gets</b><div id="ndAllocs">' + allocRow(1) + '</div><button type="button" class="btn ghost sm" id="ndMore" data-rr="1">Add another ticket type</button></div>' +
        '<div class="btns wide">' + btn("", 'id="ndSave" type="submit"', "Save and submit for approval") + '</div><p class="err wide" id="ndErr" role="alert"></p></form></details>';
      on($("#ndMore"), "click", function () { n++; $("#ndAllocs").insertAdjacentHTML("beforeend", allocRow(n)); });
      $("#ndForm").addEventListener("submit", function (ev) {
        ev.preventDefault(); $("#ndErr").textContent = "";
        var allocs = [];
        for (var i = 1; i <= n; i++) {
          var t = $("#nd_t" + i).value, q = $("#nd_q" + i).value.trim();
          if (!t && !q) continue;
          if (!t) { $("#ndErr").textContent = "Choose a ticket type for every line (or clear the line)."; return; }
          if (!/^\d+$/.test(q) || Number(q) < 1 || Number(q) > 500) { $("#ndErr").textContent = "Tickets must be a whole number from 1 to 500."; return; }
          allocs.push({ ticket_type_id: t, qty: Number(q), label: $("#nd_l" + i).value.trim() || null });
        }
        if (!allocs.length) { $("#ndErr").textContent = "Add at least one ticket type."; return; }
        var val = $("#ndValue").value.trim().replace(/[$,\s]/g, ""), cents = null;
        if (val !== "") { if (!/^\d+(\.\d{1,2})?$/.test(val)) { $("#ndErr").textContent = "Deal value must be a dollar amount like 15000 or 15000.00."; return; } cents = Math.round(Number(val) * 100); }
        var em = $("#ndEmail").value.trim(); if (em && !EMAIL_RE.test(em)) { $("#ndErr").textContent = "That contact email does not look right."; return; }
        if ($("#ndName").value.trim().length < 2 || $("#ndTitle").value.trim().length < 2) { $("#ndErr").textContent = "Enter the sponsor name and a deal title."; return; }
        var p = { sponsor: { name: $("#ndName").value.trim(), tier: $("#ndTier").value.trim() || null, year: Number($("#ndYear").value) || null, contact_name: $("#ndContact").value.trim() || null, contact_email: em || null },
          title: $("#ndTitle").value.trim(), deal_cents: cents == null ? 0 : cents, notes: $("#ndNotes").value.trim() || null, allocations: allocs, submit: true };
        return confirmAction({ title: "Save this deal?", message: "It is saved and sent for approval. Nothing is issued until a comp approver approves it and links are made. It is logged.", confirmLabel: "Save", reason: false }).then(function (ok) {
          if (!ok) return;
          return r("admin_sponsor_deal_save", { p_app: APP, p: p }).then(function (d) { toast("Deal saved."); sel = d.id; $("#spNew").innerHTML = ""; return load(); });
        }).catch(function (e) { $("#ndErr").textContent = e.message || "Could not save."; });
      });
    }

    // ---------------------------------------------------------------- one deal
    function openDeal(id, quiet) {
      sel = id;
      return r("admin_sponsor_deal", { p_app: APP, p_id: id }).then(function (d) { paintDeal(d); if (!quiet) $("#spDetailPanel").scrollIntoView && $("#spDetailPanel").scrollIntoView({ block: "start" }); })
        .catch(function (e) { toast(e.message || "Could not open that deal."); });
    }
    function csvFor(d, al, links) {
      var rows = links.map(function (l) {
        return { label: l.label || "", name: l.name || "", email: l.email || "", link: claimUrl(l.token), sponsor: d.sponsor.name, event: al.event, ticket_type: al.ticket_type, expires: fmtDT(l.expires_at) };
      });
      A.download("concours-sponsor-links-" + d.sponsor.name.replace(/[^A-Za-z0-9]+/g, "-") + "-" + A.todayStr() + ".csv",
        A.toCSV([["label", "label"], ["name", "name"], ["email", "email"], ["link", "link"], ["sponsor", "sponsor"], ["event", "event"], ["ticket_type", "ticket type"], ["expires", "expires"]], rows));
      toast(rows.length + " link(s) downloaded. Keep the file private; send them from Mail Hub.");
    }
    function paintDeal(d) {
      var can = list.can_manage, appr = list.can_approve;
      $("#spDetailPanel").hidden = false; $("#spH2").textContent = d.sponsor.name + " - " + d.title;
      var h = '<p>' + statusPill(d.status) + ' <span class="muted">Deal value ' + esc(usd(d.deal_cents)) + (d.sponsor.contact_name ? " - contact " + esc(d.sponsor.contact_name) : "") + (d.decided_email ? " - decided by " + esc(d.decided_email) + (d.decision_note ? ": " + esc(d.decision_note) : "") : "") + "</span></p>";
      if (d.status === "pending" || d.status === "draft") {
        h += '<p class="muted">Approving fixes the number of comp tickets the sponsor can hand out. ' + (appr ? "You can approve this deal." : "Only a comp approver (or an admin) can approve it.") + "</p>" +
          (appr ? '<div class="btns">' + btn("", 'data-dec="approve"', "Approve deal") + " " + btn("ghost", 'data-dec="reject"', "Reject") + "</div>" : "");
      }
      if (can && (d.status === "approved" || d.status === "pending" || d.status === "draft")) h += '<div class="btns" style="margin-top:8px">' + btn("ghost sm", 'data-dec="cancel"', "Cancel deal") + "</div>";
      (d.allocations || []).forEach(function (al) {
        var left = al.approved_qty - al.links_open - al.links_claimed;
        h += '<section class="panel" style="margin-top:12px"><h3>' + esc(al.ticket_type) + (al.label ? " (" + esc(al.label) + ")" : "") + ' <span class="muted">' + esc(al.event) + "</span></h3>" +
          '<p>Promised <b>' + esc(al.qty) + "</b> - approved <b>" + esc(al.approved_qty) + "</b> - links open <b>" + esc(al.links_open) + "</b> - claimed <b>" + esc(al.links_claimed) + "</b> - attended <b>" + esc(al.attended) + "</b> - void " + esc(al.links_void) + (d.status === "approved" ? " - left to link <b>" + esc(Math.max(left, 0)) + "</b>" : "") + "</p>";
        if (can && d.status === "approved") {
          h += '<details><summary><b>Make claim links</b></summary><form class="form" data-mk="' + esc(al.id) + '" novalidate>' +
            A.fld("mkN_" + al.id, "How many links", "number", Math.max(left, 1), { attrs: ' min="1" max="200" step="1"' }) + A.fld("mkD_" + al.id, "Valid for (days)", "number", 60, { attrs: ' min="1" max="365" step="1"' }) +
            A.fld("mkL_" + al.id, "Optional: one guest per line as  name, email  (links are made for these people first)", "textarea", "", { wide: true }) +
            '<div class="btns wide">' + btn("", 'type="submit"', "Make links and download CSV") + " " + btn("ghost", 'data-regen="' + esc(al.id) + '"', "Regenerate the open links") + '</div><p class="err wide" role="alert"></p></form></details>';
        }
        if (al.links && al.links.length) {
          h += '<div class="tablewrap"><table><thead><tr><th scope="col">Label</th><th scope="col">For</th><th scope="col">Status</th><th scope="col">Claimed by</th><th scope="col">Ticket</th><th scope="col">Attended</th>' +
            (can ? '<th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th>' : "") + "</tr></thead><tbody>" + al.links.map(function (l) {
              var st = l.status === "claimed" ? pill("claimed", "ok") : l.status === "void" ? pill("void") : pill("open", "warn");
              return "<tr><td>" + esc(l.label || "-") + "</td><td>" + esc(l.intended_name || l.intended_email || "-") + "</td><td>" + st + "</td><td>" + (l.name ? esc(l.name) + '<div class="muted">' + esc(l.email || "") + " " + esc(fmtDT(l.claimed_at)) + "</div>" : "-") +
                "</td><td>" + esc(l.ticket_serial || "-") + "</td><td>" + (l.status === "claimed" ? (l.attended ? pill("yes", "ok") : pill("not yet")) : "-") + "</td>" +
                (can ? "<td>" + (l.status === "open" ? '<button type="button" class="btn ghost sm" data-rr="1" data-void="' + esc(l.id) + '">Void</button>' : "") + "</td>" : "") + "</tr>";
            }).join("") + "</tbody></table></div>";
        }
        h += "</section>";
      });
      if (can && d.status === "approved") h += '<p class="muted" style="margin-top:8px">Links are shown once. If you lose the file, use Regenerate the open links to get fresh ones (the old ones stop working). Send them from Mail Hub; this page does not send email.</p>';
      $("#spDetail").innerHTML = h;
      $$("[data-dec]").forEach(function (b) {
        on(b, "click", function () {
          var dec = b.dataset.dec;
          return confirmAction({ title: dec === "approve" ? "Approve this deal?" : dec === "reject" ? "Reject this deal?" : "Cancel this deal?",
            message: dec === "approve" ? "The sponsor can then hand out up to the approved number of comp tickets. It is logged." : dec === "reject" ? "No tickets are issued." : "Open links stop working. Tickets already claimed stay.", confirmLabel: dec === "approve" ? "Approve" : dec === "reject" ? "Reject" : "Cancel deal", reason: true }).then(function (res) {
            if (!res) return;
            return r("admin_sponsor_deal_decide", { p_app: APP, p_id: d.id, p_decision: dec, p_note: typeof res === "string" ? res : null }).then(function () { toast("Done."); return load(); });
          }).catch(function (e) { toast(e.message || "Could not do that."); });
        });
      });
      $$("form[data-mk]").forEach(function (f) {
        f.addEventListener("submit", function (ev) {
          ev.preventDefault(); var alid = f.dataset.mk, err = $(".err", f); err.textContent = "";
          var n = $("#mkN_" + alid).value.trim(), days = $("#mkD_" + alid).value.trim(), raw = $("#mkL_" + alid).value.split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean), labels = [];
          if (!/^\d+$/.test(n) || Number(n) < 1 || Number(n) > 200) { err.textContent = "How many links: a whole number from 1 to 200."; return; }
          if (!/^\d+$/.test(days) || Number(days) < 1 || Number(days) > 365) { err.textContent = "Valid for: 1 to 365 days."; return; }
          for (var i = 0; i < raw.length; i++) {
            var parts = raw[i].split(/[,;\t]/).map(function (x) { return x.trim(); }), em = parts.filter(function (x) { return x.indexOf("@") >= 0; })[0] || "", nm = parts.filter(function (x) { return x.indexOf("@") < 0; })[0] || "";
            if (em && !EMAIL_RE.test(em)) { err.textContent = "Line " + (i + 1) + ": that email does not look right."; return; }
            labels.push({ label: nm || em, name: nm || null, email: em || null });
          }
          var count = Math.max(Number(n), labels.length);
          return confirmAction({ title: "Make " + count + " claim link(s)?", message: "Each link gives one person one comp ticket, no payment. It is logged. Nothing is emailed.", confirmLabel: "Make links", reason: false }).then(function (ok) {
            if (!ok) return;
            var al = d.allocations.filter(function (x) { return x.id === alid; })[0];
            return r("admin_sponsor_links_make", { p_app: APP, p_allocation_id: alid, p_count: count, p_labels: labels, p_days: Number(days) }).then(function (res) { csvFor(d, al, res.links); return load(); });
          }).catch(function (e) { err.textContent = e.message || "Could not make links."; });
        });
      });
      $$("[data-regen]").forEach(function (b) {
        on(b, "click", function () {
          var alid = b.dataset.regen, al = d.allocations.filter(function (x) { return x.id === alid; })[0];
          return confirmAction({ title: "Regenerate the open links?", message: "Every unclaimed link for this allocation gets a new address and the old ones stop working. You get a CSV of the new ones.", confirmLabel: "Regenerate", reason: false }).then(function (ok) {
            if (!ok) return;
            return r("admin_sponsor_links_regenerate", { p_app: APP, p_allocation_id: alid, p_days: 60 }).then(function (res) { if (res.links.length) csvFor(d, al, res.links); else toast("There are no open links."); return load(); });
          }).catch(function (e) { toast(e.message || "Could not regenerate."); });
        });
      });
      $$("[data-void]").forEach(function (b) {
        on(b, "click", function () {
          return confirmAction({ title: "Void this link?", message: "The link stops working. It cannot be undone.", confirmLabel: "Void link", reason: true }).then(function (res) {
            if (!res) return;
            return r("admin_sponsor_link_void", { p_app: APP, p_link_id: b.dataset["void"], p_reason: typeof res === "string" && res.length >= 3 ? res : "voided on the Sponsors page" }).then(function () { toast("Link voided."); return load(); });
          }).catch(function (e) { toast(e.message || "Could not void."); });
        });
      });
      if (A.isRO()) $$("#spDetail button").forEach(function (b) { b.dataset.rr = "1"; });
    }

    function load() {
      return Promise.all([r("admin_sponsor_deals", { p_app: APP, p_year: null }), r("admin_sponsor_ticket_types", { p_app: APP }).catch(function () { return { events: [], types: [] }; })]).then(function (rs) {
        list = rs[0]; types = rs[1]; paintList();
      }).catch(function (e) { $("#spList").innerHTML = e.notOn ? '<p class="muted">' + esc(e.message) + "</p>" : errBlock(e); });
    }
    return load();
  };

  // ------------------------------------------------------------------ Ticket transfers (backend/101)
  VIEWS.transfers = function () {
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Ticket transfers</h1><div class="muted">Every time a ticket holder sends a ticket to someone else (in the Audrain Concours app). A ticket can be passed on at most 3 times, a person can send 50 a day, and nothing can be sent after the event is over. Read only.</div></div></div>' +
      '<div id="trNote"></div><section class="panel"><div id="trList"><p class="muted" role="status">Loading...</p></div></section></div>';
    return r("admin_ticket_transfers", { p_app: APP, p_days: 90 }).then(function (d) {
      $("#trNote").innerHTML = d.enabled ? "" : '<div class="notice warn" role="status">The transfer limits and audit are switched OFF (switch <b>ticket_transfer</b>). Sending still works as before; nothing is recorded here.</div>';
      var rows = d.rows || [];
      $("#trList").innerHTML = '<p class="muted">' + esc(d.total) + " transfer(s) in the last 90 days.</p><div class=\"tablewrap\"><table><thead><tr><th scope=\"col\">When</th><th scope=\"col\">From</th><th scope=\"col\">To</th><th scope=\"col\">Ticket</th><th scope=\"col\">Type</th><th scope=\"col\">Now</th><th scope=\"col\" class=\"num\">Times passed on</th></tr></thead><tbody>" +
        (rows.length ? rows.map(function (x) {
          return "<tr><td>" + esc(fmtDT(x.at)) + "</td><td>" + esc(x.from_email || "-") + "</td><td>" + esc(x.to_email) + '</td><td class="mono">' + esc(x.serial) + "</td><td>" + esc(x.ticket_type || "-") + "</td><td>" + (x.claimed ? pill("claimed by the recipient", "ok") : pill("waiting for the recipient", "warn")) + '</td><td class="num">' + esc(x.transfers_of_ticket) + "</td></tr>";
        }).join("") : emptyRow(7, "No transfers yet.")) + "</tbody></table></div>";
    }).catch(function (e) { $("#trList").innerHTML = e.notOn ? '<p class="muted">' + esc(e.message) + "</p>" : errBlock(e); });
  };
})();
