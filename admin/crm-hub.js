/* Concours hub: Customer 360, Tiers, Tags and groups (CSV upload), Segments (2026-11-24). FIRST DRAFT for human and counsel review.
   Back end: backend/47-crm.sql (builds on backend/24 customers, 32 blocklist, 35 buyer data, 41 Showpass history, 14/15 consent). Loaded after admin.js, which hands over
   its helpers as window.ADM. Every number and list comes from an admin RPC (tix.admin_crm_*); this page never reads a table. Writes are admin only in the database.
   Viewers get aggregates with identity masked; support sees real values. Consent is shown in two separate, labelled boxes: marketing consent recorded in THIS system,
   and the Showpass "Subscribed to Email" flag, which is NOT consent here and counts for marketing only if an admin turns on the CRM setting (default OFF, counsel first).
   Nothing here sends email, and nothing here acts toward Mail Hub (switched off 2026-11-27: Mail Hub actions are done in Mail Hub). */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, money = A.money, n0 = A.n0, fmtDT = A.fmtDT, fmtD = A.fmtD, toast = A.toast, pill = A.pill, tile = A.tile,
    errBlock = A.errBlock, on = A.on, fld = A.fld, v = A.v, busy = A.busy, openDialog = A.openDialog, confirmAction = A.confirmAction, emptyRow = A.emptyRow, store = A.store,
    main = function () { return A.main(); };
  function crm(fn, args) { return A.rpc("tix", fn, Object.assign({ p_app: APP }, args || {})); }
  function RO() { return !!(A.isRO && A.isRO()); }
  function canSeeAll() { return A.role && (A.role() === "admin" || A.role() === "support"); }

  var st = document.createElement("style");
  st.textContent = ".crm-filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;align-items:end}.crm-row{cursor:pointer}.crm-row:hover{background:var(--hl)}" +
    ".crm-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px}.crm-box{border:1px solid var(--line);border-radius:10px;padding:12px;background:var(--panel)}" +
    ".crm-box h4{margin:0 0 6px}.crm-note{font-size:13px;color:var(--muted);max-width:90ch}.crm-sec{margin-top:16px}.crm-rule{display:grid;grid-template-columns:1.4fr 1fr auto auto;gap:8px;align-items:end;margin-bottom:8px}" +
    ".crm-chip{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:1px 9px;margin:0 4px 4px 0;font-size:12.5px}.crm-lbl{font-weight:600}" +
    ".crm-csv textarea{width:100%;min-height:150px;font-family:ui-monospace,Consolas,monospace}.crm-kv{display:grid;grid-template-columns:auto 1fr;gap:2px 14px;font-size:14px}" +
    "@media(max-width:640px){.crm-rule{grid-template-columns:1fr 1fr}}";
  document.head.appendChild(st);

  var S = { q: "", f: {}, offset: 0, limit: 50, open: null, tiers: [], groups: [] };
  var CONSENT_LABEL = { live: ["Live consent", "ok"], history_flag: ["Showpass flag (setting ON)", "warn"], none: ["No consent on file", ""], unsubscribed: ["Unsubscribed", "bad"], suppressed: ["Suppressed", "bad"], blocked: ["Blocked", "bad"] };
  function consentPill(b) { var c = CONSENT_LABEL[b] || [b, ""]; return pill(c[0], c[1]); }
  function parseEmails(text) { var out = [], seen = {}; String(text || "").split(/[\s,;]+/).forEach(function (t) { t = t.trim().toLowerCase(); if (t.indexOf("@") > 0 && !seen[t]) { seen[t] = 1; out.push(t); } }); return out; }
  function pager(prefix, total, offset, limit) {
    var pg = Math.floor(offset / limit) + 1, pages = Math.max(1, Math.ceil(total / limit));
    return '<div class="btns" style="margin-top:8px"><button type="button" class="btn ghost sm" id="' + prefix + 'Prev"' + (offset <= 0 ? " disabled" : "") + '>Previous</button><span class="muted">Page ' + pg + " of " + pages + " (" + n0(total) + ')</span><button type="button" class="btn ghost sm" id="' + prefix + 'Next"' + (offset + limit >= total ? " disabled" : "") + ">Next</button></div>";
  }
  function loadLists() {
    return Promise.all([crm("admin_crm_tiers").catch(function () { return []; }), crm("admin_crm_groups").catch(function () { return []; })]).then(function (r) { S.tiers = r[0] || []; S.groups = r[1] || []; });
  }
  function ruleText(r) {
    if (!r || !Object.keys(r).length) return "Manual only";
    var p = [];
    if (r.min_spend_cents) p.push("spend at least " + money(r.min_spend_cents));
    if (r.min_orders) p.push(r.min_orders + "+ orders");
    if (r.min_seasons) p.push(r.min_seasons + "+ seasons");
    if (r.min_attended) p.push(r.min_attended + "+ attended");
    if (r.since_year) p.push("from " + r.since_year);
    if (r.include_history === false) p.push("live orders only");
    return p.join(", ");
  }
  function head(title, sub) { return '<div class="head"><div><h1>' + esc(title) + '</h1><div class="muted">' + sub + "</div></div></div>"; }
  var CONSENT_NOTICE = '<div class="notice" role="note"><b>Consent is kept in two places.</b> "Live consent" is what a customer agreed to in this system (checkout tick box, app sign-up, Mail Hub). The Showpass "Subscribed to Email" flag comes from the prior vendor and is <b>not</b> consent here; counsel must review it before it is used in marketing. Unsubscribed, suppressed and blocked people are never mailable.</div>';

  // ===================================================================================================================== Customer 360
  VIEWS.crm360 = function () {
    return loadLists().then(function () {
      var tierOpts = [["", "Any tier"]].concat(S.tiers.map(function (t) { return [String(t.id), t.name]; }));
      var groupOpts = [["", "Any group"]].concat(S.groups.map(function (g) { return [String(g.id), g.name]; }));
      main().innerHTML = '<div class="view">' + head("Customer 360", "One profile per person: live orders, app sign-ins and the imported Showpass history, joined by email (merged addresses folded in).") +
        CONSENT_NOTICE + (RO() && !canSeeAll() ? '<div class="notice" role="note">View only: names, emails and phones are masked and order and note details are left out.</div>' : "") +
        '<div id="crmOverview" class="grid tiles" style="margin:10px 0"></div>' +
        '<form id="crmForm" class="panel" role="search"><div class="crm-filters">' + fld("crmQ", "Name, email or phone", "search", S.q) +
        fld("crmTier", "Tier", "select", S.f.tier_id || "", { options: tierOpts }) + fld("crmGroup", "Group", "select", S.f.group_id || "", { options: groupOpts }) +
        fld("crmTag", "Tag", "text", S.f.tag || "") +
        fld("crmBasis", "Marketing status", "select", S.f.consent_basis || "", { options: [["", "Any"], ["live", "Live consent"], ["history_flag", "Showpass flag (setting ON)"], ["none", "No consent on file"], ["unsubscribed", "Unsubscribed"], ["suppressed", "Suppressed"], ["blocked", "Blocked"]] }) +
        fld("crmYear", "Bought in season", "text", S.f.bought_year || "", { attrs: ' inputmode="numeric" maxlength="4"' }) +
        fld("crmMin", "At least this many orders", "text", S.f.min_orders || "", { attrs: ' inputmode="numeric"' }) +
        fld("crmBlk", "Blocked", "select", S.f.blocked || "", { options: [["", "Any"], ["true", "Blocked only"], ["false", "Not blocked"]] }) + "</div>" +
        '<div class="btns" style="margin-top:10px"><button class="btn" type="submit" id="crmGo">Search</button></div></form><div id="crmOut" style="margin-top:14px"></div><div id="crmDetail" style="margin-top:14px"></div></div>';
      $("#crmForm").addEventListener("submit", busy($("#crmGo"), function () { S.offset = 0; return search(); }));
      crm("admin_crm_overview").then(function (o) {
        $("#crmOverview").innerHTML = tile("People", n0(o.people), n0(o.with_history) + " in Showpass history, " + n0(o.with_live_orders) + " with live orders") + tile("Mailable now", n0(o.mailable), "live consent, not blocked or unsubscribed") +
          tile("Showpass flag, not used", n0(o.history_flag_only_not_used), "subscribed at Showpass; not consent here") + tile("Unsubscribed or suppressed", n0(o.unsubscribed + o.suppressed)) + tile("Blocked", n0(o.blocked)) + tile("App sign-ins", n0(o.with_app_signin));
        // How fresh the stored roll-up is (backend/140). Fail-soft: the line simply stays out if the call is not available.
        crm("admin_crm_snapshot_status").then(function (s) {
          if (!s || s.age_seconds == null || !$("#crmOverview")) return;
          var d = document.createElement("div"); d.className = "muted"; d.style.gridColumn = "1 / -1";
          d.textContent = "Customer totals refreshed " + (s.age_seconds < 90 ? s.age_seconds + " seconds" : Math.round(s.age_seconds / 60) + " minutes") + " ago. New purchases and edits show up within about a minute.";
          $("#crmOverview").appendChild(d);
        }).catch(function () {});
      }).catch(function () {});
      return search().then(function () { if (S.open) return openCustomer(S.open); });
    });
  };
  window.__crmOpen360 = function (email) { S.open = email; if (VIEWS.crm360 && $("#crmDetail")) return openCustomer(email); A.go("crm360"); };
  function readFilters() {
    S.q = v(document, "crmQ");
    S.f = { tier_id: v(document, "crmTier") || null, group_id: v(document, "crmGroup") || null, tag: v(document, "crmTag") || null, consent_basis: v(document, "crmBasis") || null,
      bought_year: v(document, "crmYear") || null, min_orders: v(document, "crmMin") || null, blocked: v(document, "crmBlk") || null };
    var f = {}; Object.keys(S.f).forEach(function (k) { if (S.f[k]) f[k] = S.f[k]; }); return f;
  }
  function search() {
    var f = readFilters();
    return crm("admin_crm_customer_search", { p_q: S.q || null, p_f: f, p_limit: S.limit, p_offset: S.offset }).then(function (r) {
      $("#crmOut").innerHTML = '<div class="tablewrap"><table><caption class="sr">Customers</caption><thead><tr><th scope="col">Customer</th><th scope="col">Tiers and tags</th><th scope="col" class="num">Orders</th><th scope="col" class="num">Spend</th><th scope="col">Last purchase</th><th scope="col">Marketing</th><th scope="col">Data</th></tr></thead><tbody>' +
        (r.rows.length ? r.rows.map(function (c) {
          return '<tr class="crm-row" tabindex="0" data-e="' + esc(c.email) + '"><td>' + esc(c.customer_name || "-") + '<div class="muted">' + esc(c.email) + "</div></td><td>" +
            (c.tiers || []).map(function (t) { return pill(t, "ok"); }).join(" ") + (c.tags || []).map(function (t) { return '<span class="crm-chip">' + esc(t) + "</span>"; }).join("") +
            '</td><td class="num">' + n0(c.orders) + '</td><td class="num">' + money(c.spend_cents) + "</td><td>" + fmtD(c.last_purchase) + "</td><td>" + consentPill(c.consent_basis) + (c.blocked ? " " + pill("blocked", "bad") : "") +
            "</td><td>" + (c.has_live ? pill("live") : "") + (c.has_history ? " " + pill("Showpass history") : "") + "</td></tr>"; }).join("") : emptyRow(7, "No customers match.")) + "</tbody></table></div>" + pager("crm", r.total, S.offset, S.limit);
      $$("#crmOut tr.crm-row").forEach(function (tr) { tr.addEventListener("click", function () { openCustomer(tr.dataset.e); }); tr.addEventListener("keydown", function (e) { if (e.key === "Enter") openCustomer(tr.dataset.e); }); });
      on("crmPrev", "click", function () { S.offset = Math.max(0, S.offset - S.limit); return search(); });
      on("crmNext", "click", function () { S.offset += S.limit; return search(); });
    });
  }
  function list(items, fmt) { return items && items.length ? "<ul style=\"margin:4px 0 0 18px;padding:0\">" + items.map(function (x) { return "<li>" + fmt(x) + "</li>"; }).join("") + "</ul>" : '<span class="muted">None</span>'; }
  function openCustomer(email) {
    S.open = email;
    return crm("admin_crm_customer_360", { p_email: email }).then(function (c) {
      var el = $("#crmDetail"); if (!el) return;
      if (!c.found) { el.innerHTML = '<section class="panel"><div class="notice">Nothing is held for that address.</div></section>'; return; }
      var lt = c.lifetime || {}, cs = c.consent || {}, live = cs.live || {}, hist = cs.history || {}, admin = A.role && A.role() === "admin";
      var tiers = (c.tiers || []).map(function (t) { return pill(t.name + (t.basis === "manual" ? " (set by hand)" : " (by rule)"), "ok"); }).join(" ") || '<span class="muted">No tier</span>';
      var tags = (c.tags || []).map(function (t) { return '<span class="crm-chip">' + esc(t) + (admin ? ' <button type="button" class="btn ghost sm crmUntag" data-t="' + esc(t) + '" aria-label="Remove tag ' + esc(t) + '">x</button>' : "") + "</span>"; }).join("") || '<span class="muted">No tags</span>';
      var groups = (c.groups || []).map(function (g) { return '<span class="crm-chip">' + esc(g.name) + "</span>"; }).join("") || '<span class="muted">In no group</span>';
      var pair = function (o, key, lab) { var l = (o && o.live) || [], h = (o && o.history) || [];
        return '<div class="crm-box"><h4>' + esc(lab) + "</h4><div><span class=\"crm-lbl\">Live</span>" + list(l, function (x) { return esc(x.name || x.code) + " (" + n0(x.tickets != null ? x.tickets : x.orders) + ")"; }) +
          '</div><div style="margin-top:6px"><span class="crm-lbl">Showpass history</span>' + list(h, function (x) { return esc(x.name || x.code) + " (" + n0(x.tickets != null ? x.tickets : x.lines) + ")"; }) + "</div></div>"; };
      el.innerHTML = '<section class="panel"><div class="head"><div><h2>' + esc(c.customer_name || c.email) + '</h2><div class="muted">' + esc(c.email) + (c.aliases && c.aliases.length ? " - also: " + esc(c.aliases.join(", ")) : "") +
        (c.phone ? " - " + esc(c.phone) : "") + '</div><div class="muted">Reference <span class="mono">' + esc(c.ref) + '</span> (used in the audit log instead of the address)</div></div><div class="btns"><button type="button" class="btn ghost sm" id="crmClose">Close</button></div></div>' +
        '<div class="grid tiles" style="margin:10px 0">' + tile("Lifetime orders", n0(lt.orders), n0(lt.live_orders) + " live, " + n0(lt.history_orders) + " Showpass") + tile("Lifetime spend", money(lt.spend_cents), money(lt.live_spend_cents) + " live, " + money(lt.history_spend_cents) + " Showpass") +
        tile("Tickets", n0(lt.tickets), n0(lt.comp_tickets) + " comp") + tile("First purchase", fmtD(lt.first_purchase)) + tile("Last purchase", fmtD(lt.last_purchase)) + tile("Seasons", (lt.seasons || []).join(", ") || "-") + "</div>" +
        '<p class="crm-note">' + esc(lt.basis || "") + "</p>" +
        '<div class="crm-cols crm-sec"><div class="crm-box"><h4>Tiers</h4><div>' + tiers + (admin ? '<div class="btns" style="margin-top:8px"><button type="button" class="btn ghost sm" id="crmTierAdd">Assign a tier</button></div>' : "") + '</div></div>' +
        '<div class="crm-box"><h4>Tags</h4><div>' + tags + (admin ? '<div class="btns" style="margin-top:8px"><button type="button" class="btn ghost sm" id="crmTagAdd">Add a tag</button></div>' : "") + '</div></div>' +
        '<div class="crm-box"><h4>Groups</h4><div>' + groups + (admin ? '<div class="btns" style="margin-top:8px"><button type="button" class="btn ghost sm" id="crmGroupAdd">Add to a group</button></div>' : "") + "</div></div></div>" +
        '<h3 class="crm-sec">Marketing and blocked status</h3><div class="crm-cols">' +
        '<div class="crm-box"><h4>Live marketing consent (this system)</h4><p>' + (live.status === "consented" ? pill("consented", "ok") : live.status === "unsubscribed" ? pill("unsubscribed", "bad") : pill("no consent on file")) + '</p><p class="crm-note">' + esc(live.label || "") + "</p>" +
        ((live.records || []).length ? list(live.records, function (r) { return esc(r.source || "unknown source") + (r.consented_at ? ", consented " + fmtD(r.consented_at) : "") + (r.unsubscribed_at ? ", unsubscribed " + fmtD(r.unsubscribed_at) : ""); }) : "") + "</div>" +
        '<div class="crm-box"><h4>Showpass "Subscribed to Email" flag (prior vendor)</h4><p>' + (hist.subscribed_flag ? pill("subscribed at Showpass", "warn") : pill("not flagged")) + " " + (hist.used_for_marketing ? pill("counted for marketing (setting ON)", "warn") : pill("not used for marketing")) +
        '</p><p class="crm-note">' + esc(hist.label || "") + "</p></div>" +
        '<div class="crm-box"><h4>Result</h4><p>' + (cs.mailable ? pill("mailable", "ok") : pill("not mailable", "bad")) + " " + consentPill(cs.mailable_basis) + (cs.suppressed ? " " + pill("on suppression list", "bad") : "") + "</p>" +
        '<h4 style="margin-top:10px">Blocked customer</h4><p>' + ((c.blocked || {}).blocked ? pill("BLOCKED", "bad") : pill("not blocked", "ok")) + "</p>" +
        (((c.blocked || {}).matches || []).length ? list(c.blocked.matches, function (m) { return esc(m.kind) + ": " + esc(m.reason || "") + (m.expires_on ? " (until " + esc(m.expires_on) + ")" : "") + (admin ? ' <button type="button" class="btn ghost sm crmUnblock" data-id="' + esc(m.id) + '">Lift block</button>' : ""); }) : "") +
        (admin && !(c.blocked || {}).blocked ? '<div class="btns" style="margin-top:8px"><button type="button" class="btn ghost sm" id="crmBlock">Block this customer</button></div>' : "") + "</div></div>" +
        '<h3 class="crm-sec">By season</h3><div class="tablewrap"><table><thead><tr><th scope="col">Season</th><th scope="col">Source</th><th scope="col" class="num">Orders</th><th scope="col" class="num">Spend</th><th scope="col" class="num">Tickets</th><th scope="col" class="num">Comp tickets</th></tr></thead><tbody>' +
        ((c.by_season || []).length ? c.by_season.map(function (s) { return "<tr><td>" + esc(s.season) + "</td><td>" + esc(s.source) + '</td><td class="num">' + n0(s.orders) + '</td><td class="num">' + money(s.spend_cents) + '</td><td class="num">' + n0(s.tickets) + '</td><td class="num">' + n0(s.comp_tickets) + "</td></tr>"; }).join("") : emptyRow(6, "No purchases.")) + "</tbody></table></div>" +
        '<h3 class="crm-sec">What they bought and how</h3><div class="crm-cols">' + pair(c.events, "events", "Events (tickets)") + pair(c.ticket_types, "types", "Ticket types (tickets)") + pair(c.channels, "channels", "Channel") + pair(c.promos, "promos", "Promo and discount codes") + pair(c.sold_by, "sold", "Sold by") + "</div>" +
        '<h3 class="crm-sec">App and other</h3><div class="crm-kv"><span>Signed in to the app</span><span>' + (c.app.signed_in ? "Yes, first " + fmtD(c.app.first_seen) + ", last " + fmtD(c.app.last_seen) : "No") + "</span><span>Has an account</span><span>" + (c.app.has_account ? "Yes" : "No") +
        "</span><span>On a sold-out waitlist</span><span>" + (c.waitlist ? "Yes" : "No") + "</span><span>Abandoned checkout, never bought</span><span>" + (c.abandoned_checkout ? "Yes" : "No") + "</span><span>Showpass history lines</span><span>" + n0(c.history_lines) + "</span></div>" +
        (c.orders ? '<h3 class="crm-sec">Live orders</h3><div class="tablewrap"><table><thead><tr><th scope="col">Order</th><th scope="col">Placed</th><th scope="col">Status</th><th scope="col">Channel</th><th scope="col">Promo</th><th scope="col">Sold by</th><th scope="col" class="num">Total</th></tr></thead><tbody>' +
          (c.orders.length ? c.orders.map(function (o) { return '<tr><td class="mono">' + esc(o.short) + "</td><td>" + fmtDT(o.created_at) + "</td><td>" + esc(o.status) + "</td><td>" + esc(o.channel || "") + "</td><td>" + esc(o.promo_code || "") + "</td><td>" + esc(o.sold_by || "") + '</td><td class="num">' + money(o.total_cents) + "</td></tr>"; }).join("") : emptyRow(7, "No live orders.")) + "</tbody></table></div>" : "") +
        (c.notes ? '<h3 class="crm-sec">Notes</h3>' + (admin ? '<div class="btns"><div class="field" style="flex:1;min-width:220px"><label for="crmNote">Add a note</label><input id="crmNote" maxlength="2000"></div><button type="button" class="btn sm" id="crmAddNote" style="align-self:flex-end">Add</button></div>' : "") +
          (c.notes.length ? c.notes.map(function (n) { return '<div class="crm-box" style="margin-top:6px"><div class="muted">' + fmtDT(n.created_at) + (n.by ? " - " + esc(n.by) : "") + "</div>" + esc(n.note) + "</div>"; }).join("") : '<p class="muted">No notes.</p>') : "") +
        ((c.merges || []).length ? '<h3 class="crm-sec">Merged addresses</h3><p class="muted">' + c.merges.length + " merge record(s). Manage them on the Customers page.</p>" : "") + "</section>";
      el.scrollIntoView({ block: "start" });
      on("crmClose", "click", function () { S.open = null; el.innerHTML = ""; });
      $$(".crmUntag", el).forEach(function (b) { on(b, "click", function () { return crm("admin_crm_tag_apply", { p_tag: b.dataset.t, p_emails: [c.email], p_on: false }).then(function () { toast("Tag removed"); return openCustomer(c.email); }); }); });
      on("crmTagAdd", "click", function () { return openDialog({ title: "Add a tag", body: '<div class="form">' + fld("ctTag", "Tag (free text, no email addresses)", "text", "", { required: true, attrs: ' maxlength="30"' }) + "</div>",
        buttons: [{ label: "Add tag", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], validate: function (b) { if (!v(b, "ctTag")) return "Enter a tag."; }, collect: function (b) { return v(b, "ctTag"); } }).then(function (t) {
        if (!t) return; return crm("admin_crm_tag_apply", { p_tag: t, p_emails: [c.email], p_on: true }).then(function () { toast("Tag added"); return openCustomer(c.email); }); }); });
      on("crmTierAdd", "click", function () { return openDialog({ title: "Assign a tier by hand", body: '<div class="form">' + fld("ctTier", "Tier", "select", "", { options: S.tiers.map(function (t) { return [String(t.id), t.name]; }) }) + "</div>",
        buttons: [{ label: "Assign", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], validate: function (b) { if (!v(b, "ctTier")) return "Create a tier first."; }, collect: function (b) { return v(b, "ctTier"); } }).then(function (id) {
        if (!id) return; return crm("admin_crm_tier_assign", { p_id: Number(id), p_emails: [c.email], p_on: true }).then(function () { toast("Tier assigned"); return openCustomer(c.email); }); }); });
      on("crmGroupAdd", "click", function () { return openDialog({ title: "Add to a group", body: '<div class="form">' + fld("cgGroup", "Group", "select", "", { options: S.groups.map(function (g) { return [String(g.id), g.name]; }) }) + "</div>",
        buttons: [{ label: "Add", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], validate: function (b) { if (!v(b, "cgGroup")) return "Create a group first."; }, collect: function (b) { return v(b, "cgGroup"); } }).then(function (id) {
        if (!id) return; return crm("admin_crm_group_add", { p_id: Number(id), p_emails: [c.email], p_on: true }).then(function () { toast("Added to the group"); return openCustomer(c.email); }); }); });
      on("crmBlock", "click", function () { return confirmAction({ title: "Block this customer?", confirmLabel: "Block", danger: true, message: "New purchases from this address (and the +tag spellings of it) will be refused once the block is wired into checkout (docs/FRAUD-CUTOVER.md). The customer is also never mailable." }).then(function (reason) {
        if (!reason) return; return A.rpc("tix", "admin_rk_block", { p_app: APP, p_kind: "email", p_value: c.email, p_reason: reason }).then(function () { toast("Blocked"); return openCustomer(c.email); }); }); });
      $$(".crmUnblock", el).forEach(function (b) { on(b, "click", function () { return confirmAction({ title: "Lift this block?", confirmLabel: "Lift block", message: "The customer can buy again and becomes mailable again if they have live consent." }).then(function (reason) {
        if (!reason) return; return A.rpc("tix", "admin_rk_unblock", { p_id: Number(b.dataset.id), p_reason: reason }).then(function () { toast("Block lifted"); return openCustomer(c.email); }); }); }); });
      on("crmAddNote", "click", function () { var t = v(el, "crmNote"); if (!t) return toast("Write the note first"); return A.rpc("tix", "admin_customer_note", { p_app: APP, p_email: c.email, p_note: t }).then(function () { toast("Note added"); return openCustomer(c.email); }); });
    });
  }

  // ===================================================================================================================== Tiers
  function tierDialog(t) {
    var r = (t && t.rule) || {};
    return openDialog({ title: t ? "Edit tier" : "New tier", wide: true,
      body: '<div class="notice" role="note">A tier is a named level. Give it a rule (spend, orders, seasons, attended) and people qualify automatically from live orders and the Showpass history, or leave the rule empty and assign people by hand. Anyone assigned by hand is always in the tier.</div><div class="form">' +
        fld("tdName", "Name", "text", t ? t.name : "", { required: true, attrs: ' maxlength="60"' }) + fld("tdRank", "Rank (higher is a higher level)", "text", t ? t.rank : 10, { attrs: ' inputmode="numeric"' }) +
        fld("tdColor", "Color (hex, optional)", "text", t && t.color || "", { attrs: ' maxlength="7" placeholder="#C9A24B"' }) + fld("tdDesc", "Description", "text", t && t.description || "", { wide: true, attrs: ' maxlength="300"' }) +
        fld("tdSpend", "Rule: lifetime spend at least (dollars)", "text", r.min_spend_cents ? (r.min_spend_cents / 100).toFixed(0) : "", { attrs: ' inputmode="numeric"' }) + fld("tdOrders", "Rule: at least this many orders", "text", r.min_orders || "", { attrs: ' inputmode="numeric"' }) +
        fld("tdSeasons", "Rule: bought in at least this many seasons", "text", r.min_seasons || "", { attrs: ' inputmode="numeric"' }) + fld("tdAtt", "Rule: attended at least this many orders", "text", r.min_attended || "", { attrs: ' inputmode="numeric"' }) +
        fld("tdSince", "Rule: only count seasons from (year, optional)", "text", r.since_year || "", { attrs: ' inputmode="numeric" maxlength="4"' }) + fld("tdHist", "Count the Showpass history", "check", r.include_history !== false) +
        fld("tdActive", "Active", "check", t ? t.active : true) + '</div><div class="btns"><button type="button" class="btn ghost sm" id="tdPrev">Count who qualifies</button><span id="tdPrevOut" class="muted" role="status"></span></div>',
      buttons: [{ label: t ? "Save tier" : "Create tier", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      onOpen: function (b) { on($("#tdPrev", b), "click", function () { return crm("admin_crm_tier_preview", { p_rule: collectRule(b) }).then(function (r) { $("#tdPrevOut", b).textContent = n0(r.people) + " people qualify by the rule today."; }).catch(function (e) { $("#tdPrevOut", b).textContent = e.message; }); }); },
      validate: function (b) { if (!v(b, "tdName")) return "Enter a name."; },
      collect: function (b) { var p = { name: v(b, "tdName"), rank: v(b, "tdRank") || "10", color: v(b, "tdColor") || "", description: v(b, "tdDesc"), active: v(b, "tdActive"), rule: collectRule(b) }; if (t) p.id = t.id; return p; } });
  }
  function collectRule(b) {
    var r = {}, sp = v(b, "tdSpend"), o = v(b, "tdOrders"), s = v(b, "tdSeasons"), a = v(b, "tdAtt"), y = v(b, "tdSince");
    if (sp) r.min_spend_cents = Math.round(Number(sp) * 100); if (o) r.min_orders = Number(o); if (s) r.min_seasons = Number(s); if (a) r.min_attended = Number(a); if (y) r.since_year = Number(y);
    if (Object.keys(r).length) r.include_history = !!v(b, "tdHist"); return r;
  }
  function emailsDialog(title, intro, label, extra) {
    return openDialog({ title: title, body: '<div class="notice" role="note">' + intro + '</div><div class="form">' + (extra || "") + fld("emList", label, "textarea", "", { wide: true, required: true }) + "</div>",
      buttons: [{ label: "Apply", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!parseEmails(v(b, "emList")).length) return "Enter at least one email address."; if (parseEmails(v(b, "emList")).length > 500) return "Up to 500 addresses at a time."; },
      collect: function (b) { return { emails: parseEmails(v(b, "emList")), tag: v(b, "emTag"), on: v(b, "emOn") }; } });
  }
  VIEWS.crmtiers = function () {
    return crm("admin_crm_tiers").then(function (rows) {
      S.tiers = rows;
      main().innerHTML = '<div class="view">' + head("Customer tiers", "Named levels such as VIP, set by a rule over spend and attendance (live orders plus Showpass history) or by hand.") +
        (RO() ? "" : '<div class="btns" style="margin-bottom:10px"><button type="button" class="btn" id="ctNew">New tier</button></div>') + '<div class="tablewrap"><table><caption class="sr">Tiers</caption><thead><tr><th scope="col">Tier</th><th scope="col" class="num">Rank</th><th scope="col">Rule</th><th scope="col" class="num">People</th><th scope="col" class="num">By hand</th><th scope="col" class="num">Mailable</th><th scope="col">Status</th><th scope="col"></th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (t) { return "<tr><td>" + esc(t.name) + (t.description ? '<div class="muted">' + esc(t.description) + "</div>" : "") + '</td><td class="num">' + n0(t.rank) + "</td><td>" + esc(ruleText(t.rule)) + '</td><td class="num">' + n0(t.members) + '</td><td class="num">' + n0(t.manual_members) + '</td><td class="num">' + n0(t.mailable) + "</td><td>" + (t.active ? pill("active", "ok") : pill("off")) +
          '</td><td><button type="button" class="btn ghost sm ctMem" data-id="' + t.id + '">Members</button>' + (RO() ? "" : ' <button type="button" class="btn ghost sm ctEdit" data-id="' + t.id + '">Edit</button> <button type="button" class="btn ghost sm ctAssign" data-id="' + t.id + '">Assign by hand</button> <button type="button" class="btn ghost sm ctDel" data-id="' + t.id + '">Delete</button>') + '</td></tr>'; }).join("") : emptyRow(8, "No tiers yet. Create one, for example VIP.")) +
        '</tbody></table></div><div id="ctOut" style="margin-top:14px"></div></div>';
      var byId = function (id) { return rows.filter(function (t) { return String(t.id) === String(id); })[0]; };
      on("ctNew", "click", function () { return tierDialog(null).then(function (p) { if (!p) return; return crm("admin_crm_tier_save", { p: p }).then(function () { toast("Tier created"); return VIEWS.crmtiers(); }); }); });
      $$(".ctEdit").forEach(function (b) { on(b, "click", function () { return tierDialog(byId(b.dataset.id)).then(function (p) { if (!p) return; return crm("admin_crm_tier_save", { p: p }).then(function () { toast("Tier saved"); return VIEWS.crmtiers(); }); }); }); });
      $$(".ctDel").forEach(function (b) { on(b, "click", function () { return confirmAction({ title: "Delete this tier?", danger: true, confirmLabel: "Delete tier", message: "People keep everything else; only this level is removed. Hand assignments to it are deleted." }).then(function (reason) {
        if (!reason) return; return crm("admin_crm_tier_delete", { p_id: Number(b.dataset.id), p_reason: reason }).then(function () { toast("Tier deleted"); return VIEWS.crmtiers(); }); }); }); });
      $$(".ctAssign").forEach(function (b) { on(b, "click", function () { return emailsDialog("Assign people to " + byId(b.dataset.id).name, "People you add here are in the tier whatever the rule says. Paste email addresses separated by spaces, commas or new lines.", "Email addresses", fld("emOn", "Action", "select", "add", { options: [["add", "Add to the tier"], ["remove", "Remove my hand assignment"]] })).then(function (r) {
        if (!r) return; return crm("admin_crm_tier_assign", { p_id: Number(b.dataset.id), p_emails: r.emails, p_on: r.on !== "remove" }).then(function (x) { toast(n0(x.changed) + " changed"); return VIEWS.crmtiers(); }); }); }); });
      $$(".ctMem").forEach(function (b) { on(b, "click", function () { return crm("admin_crm_tier_members", { p_id: Number(b.dataset.id), p_limit: 200, p_offset: 0 }).then(function (r) {
        $("#ctOut").innerHTML = '<section class="panel"><h2>' + esc(byId(b.dataset.id).name) + " members (" + n0(r.total) + ")</h2>" + memberTable(r.rows, true) + "</section>"; }); }); });
    });
  }
  function memberTable(rows, withBasis) {
    return '<div class="tablewrap"><table><thead><tr><th scope="col">Customer</th><th scope="col" class="num">Orders</th><th scope="col" class="num">Spend</th><th scope="col">Marketing</th>' + (withBasis ? '<th scope="col">How</th>' : "") + "</tr></thead><tbody>" +
      (rows.length ? rows.map(function (m) { return "<tr><td>" + esc(m.customer_name || "-") + '<div class="muted">' + esc(m.email) + '</div></td><td class="num">' + n0(m.orders) + '</td><td class="num">' + money(m.spend_cents) + "</td><td>" + consentPill(m.consent_basis) + "</td>" + (withBasis ? "<td>" + esc(m.basis || "") + "</td>" : "") + "</tr>"; }).join("") : emptyRow(withBasis ? 5 : 4, "No members.")) + "</tbody></table></div>";
  }

  // ===================================================================================================================== Tags and groups
  var G = { open: null, preview: null, text: "" };
  VIEWS.crmgroups = function () {
    return Promise.all([crm("admin_crm_tags"), crm("admin_crm_groups")]).then(function (res) {
      var tags = res[0], groups = res[1]; S.groups = groups;
      main().innerHTML = '<div class="view">' + head("Tags and groups", "Tags are free labels on a customer. Groups are named lists of addresses you build by hand or by uploading a CSV.") + CONSENT_NOTICE +
        '<div class="crm-cols"><section class="panel"><h2>Tags</h2><p class="crm-note">Tags are stored on the customer record the Customers page already uses. Do not put email addresses in tags.</p>' +
        (RO() ? "" : '<div class="btns"><button type="button" class="btn sm" id="tgApply">Tag some customers</button></div>') + '<div class="tablewrap"><table><thead><tr><th scope="col">Tag</th><th scope="col" class="num">Customers</th><th scope="col"></th></tr></thead><tbody>' +
        (tags.length ? tags.map(function (t) { return "<tr><td>" + esc(t.tag) + '</td><td class="num">' + n0(t.customers) + '</td><td><button type="button" class="btn ghost sm tgMem" data-t="' + esc(t.tag) + '">Members</button></td></tr>'; }).join("") : emptyRow(3, "No tags yet.")) + "</tbody></table></div><div id=\"tgOut\"></div></section>" +
        '<section class="panel"><h2>Groups</h2>' + (RO() ? "" : '<div class="btns"><button type="button" class="btn sm" id="gpNew">New group</button></div>') + '<div class="tablewrap"><table><thead><tr><th scope="col">Group</th><th scope="col" class="num">Members</th><th scope="col" class="num">Mailable</th><th scope="col" class="num">Flagged</th><th scope="col"></th></tr></thead><tbody>' +
        (groups.length ? groups.map(function (g) { return "<tr><td>" + esc(g.name) + (g.description ? '<div class="muted">' + esc(g.description) + "</div>" : "") + '</td><td class="num">' + n0(g.members) + '</td><td class="num">' + n0(g.mailable) + '</td><td class="num">' + n0(g.flagged) + '</td><td><button type="button" class="btn ghost sm gpOpen" data-id="' + g.id + '">Open</button></td></tr>'; }).join("") : emptyRow(5, "No groups yet.")) +
        '</tbody></table></div></section></div><div id="gpDetail" style="margin-top:14px"></div></div>';
      on("tgApply", "click", function () { return emailsDialog("Tag customers", "Adds or removes one tag on each address. Paste email addresses separated by spaces, commas or new lines.", "Email addresses",
        fld("emTag", "Tag", "text", "", { required: true, attrs: ' maxlength="30"' }) + fld("emOn", "Action", "select", "add", { options: [["add", "Add the tag"], ["remove", "Remove the tag"]] })).then(function (r) {
        if (!r) return; var tag = r.tag; if (!tag) return toast("Enter a tag");
        return crm("admin_crm_tag_apply", { p_tag: tag, p_emails: r.emails, p_on: r.on !== "remove" }).then(function (x) { toast(n0(x.changed) + " customer(s) changed"); return VIEWS.crmgroups(); }); }); });
      $$(".tgMem").forEach(function (b) { on(b, "click", function () { return crm("admin_crm_tag_members", { p_tag: b.dataset.t, p_limit: 200, p_offset: 0 }).then(function (r) { $("#tgOut").innerHTML = "<h3>" + esc(b.dataset.t) + " (" + n0(r.total) + ")</h3>" + memberTable(r.rows, false); }); }); });
      on("gpNew", "click", function () { return openDialog({ title: "New group", body: '<div class="form">' + fld("gnName", "Name", "text", "", { required: true, attrs: ' maxlength="80"' }) + fld("gnDesc", "Description", "text", "", { wide: true, attrs: ' maxlength="300"' }) + "</div>",
        buttons: [{ label: "Create group", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], validate: function (b) { if (!v(b, "gnName")) return "Enter a name."; }, collect: function (b) { return { name: v(b, "gnName"), description: v(b, "gnDesc") }; } }).then(function (p) {
        if (!p) return; return crm("admin_crm_group_save", { p: p }).then(function (x) { toast("Group created"); G.open = x.id; return VIEWS.crmgroups(); }); }); });
      $$(".gpOpen").forEach(function (b) { on(b, "click", function () { G.open = Number(b.dataset.id); G.preview = null; return openGroup(); }); });
      if (G.open) return openGroup();
    });
  };
  function openGroup() {
    var gid = G.open, g = S.groups.filter(function (x) { return x.id === gid; })[0]; if (!g) return;
    return crm("admin_crm_group_members", { p_id: gid, p_limit: 100, p_offset: 0 }).then(function (r) {
      var el = $("#gpDetail"); if (!el) return;
      el.innerHTML = '<section class="panel"><div class="head"><div><h2>' + esc(g.name) + '</h2><div class="muted">' + n0(g.members) + " members, " + n0(g.mailable) + " mailable, " + n0(g.flagged) + " flagged (unsubscribed, suppressed or blocked)</div></div><div class=\"btns\">" +
        (RO() ? "" : '<button type="button" class="btn ghost sm" id="gpAdd">Add or remove addresses</button><button type="button" class="btn ghost sm" id="gpTag">Tag everyone</button><button type="button" class="btn ghost sm" id="gpEdit">Rename</button><button type="button" class="btn ghost sm" id="gpDel">Delete group</button>') + '<button type="button" class="btn ghost sm" id="gpClose">Close</button></div></div>' +
        (RO() ? "" : '<div class="crm-box crm-csv" style="margin-bottom:12px"><h3>Upload a list (CSV or pasted)</h3><p class="crm-note">One address per line; the first address on each line is used and a header line is skipped. Nothing is saved until you preview and then apply. Unsubscribed, suppressed and blocked addresses are flagged; they can sit in a list but are never mailable. Addresses are not written to the audit log.</p>' +
        '<div class="field"><label for="gpFile">Choose a .csv or .txt file</label><input type="file" id="gpFile" accept=".csv,.txt,text/csv,text/plain"></div><div class="field"><label for="gpText">Or paste addresses here</label><textarea id="gpText" spellcheck="false"></textarea></div>' +
        '<div class="crm-filters">' + fld("gpMode", "Mode", "select", "add", { options: [["add", "Add to the group"], ["replace", "Replace the whole group with this list"]] }) + fld("gpSkip", "Leave out flagged addresses", "check", false) + '</div>' +
        '<div class="btns" style="margin-top:8px"><button type="button" class="btn" id="gpPreview">Preview</button><button type="button" class="btn primary" id="gpApply" disabled>Apply</button></div><div id="gpPrevOut" style="margin-top:10px" role="status"></div></div>') +
        memberTable(r.rows, false) + (r.total > 100 ? '<p class="muted">Showing the first 100 of ' + n0(r.total) + " members.</p>" : "") + "</section>";
      if (!$("#gpText")) { on("gpClose", "click", function () { G.open = null; el.innerHTML = ""; }); return; }
      $("#gpText").value = G.text || "";
      $("#gpFile").addEventListener("change", function (e) { var f = e.target.files && e.target.files[0]; if (!f) return; if (f.size > 2000000) { toast("That file is larger than 2 MB"); return; }
        var rd = new FileReader(); rd.onload = function () { $("#gpText").value = String(rd.result || ""); G.text = $("#gpText").value; G.preview = null; $("#gpApply").disabled = true; $("#gpPrevOut").innerHTML = ""; }; rd.readAsText(f); });
      $("#gpText").addEventListener("input", function () { G.text = $("#gpText").value; G.preview = null; $("#gpApply").disabled = true; });
      function opts() { return { mode: v(el, "gpMode"), skip_flagged: !!v(el, "gpSkip") }; }
      el.addEventListener("change", function (e) { if (e.target.id === "gpMode" || e.target.id === "gpSkip") { G.preview = null; $("#gpApply").disabled = true; } });
      on("gpPreview", "click", function () { G.text = $("#gpText").value; return crm("admin_crm_group_upload_preview", { p_id: gid, p_text: G.text, p_opts: opts() }).then(function (p) {
        G.preview = p; $("#gpApply").disabled = !(p.to_add_candidates > 0 || (p.mode === "replace" && p.would_remove > 0));
        function kv(l, x) { return "<span>" + esc(l) + "</span><span>" + n0(x) + "</span>"; }
        $("#gpPrevOut").innerHTML = '<div class="notice" role="note"><b>Preview only. Nothing has been saved.</b></div><div class="crm-kv">' + kv("Rows read", p.rows) + kv("Header lines skipped", p.header_skipped) + kv("Invalid lines", p.invalid) + kv("Duplicates in the file", p.duplicates) + kv("Valid unique addresses", p.valid_unique) +
          kv("Already in the group", p.already_members) + kv("New to the group", p.new_members) + (p.mode === "replace" ? kv("Would be removed", p.would_remove) : "") + kv("Flagged unsubscribed", p.flagged_unsubscribed) + kv("Flagged suppressed", p.flagged_suppressed) + kv("Flagged blocked", p.flagged_blocked) + "</div>" +
          (p.invalid_lines.length ? '<p class="muted">Invalid on lines: ' + esc(p.invalid_lines.join(", ")) + "</p>" : "") + (p.flagged_lines.length ? '<p class="muted">Flagged on lines: ' + esc(p.flagged_lines.slice(0, 40).map(function (f) { return f.line + " (" + f.reasons.join("/") + ")"; }).join(", ")) + (p.flagged_lines.length > 40 ? " ..." : "") + "</p>" : "");
      }); });
      on("gpApply", "click", function () { if (!G.preview) return toast("Preview first"); return confirmAction({ title: "Apply this list?", reason: false, confirmLabel: "Apply", message: "This saves the previewed addresses to the group (" + n0(G.preview.new_members) + " new" + (G.preview.mode === "replace" ? ", " + n0(G.preview.would_remove) + " removed" : "") + "). It does not send anything." }).then(function (ok) {
        if (!ok) return; return crm("admin_crm_group_upload_apply", { p_id: gid, p_text: G.text, p_token: G.preview.token, p_opts: opts() }).then(function (x) { toast(n0(x.added) + " added" + (x.removed ? ", " + n0(x.removed) + " removed" : "")); G.text = ""; G.preview = null; return VIEWS.crmgroups(); }); }); });
      on("gpAdd", "click", function () { return emailsDialog("Add or remove addresses", "Paste email addresses separated by spaces, commas or new lines (up to 500). For bigger lists use the CSV upload.", "Email addresses", fld("emOn", "Action", "select", "add", { options: [["add", "Add to the group"], ["remove", "Remove from the group"]] })).then(function (x) {
        if (!x) return; return crm("admin_crm_group_add", { p_id: gid, p_emails: x.emails, p_on: x.on !== "remove" }).then(function (r) { toast(n0(r.changed) + " changed"); return VIEWS.crmgroups(); }); }); });
      on("gpTag", "click", function () { return openDialog({ title: "Tag everyone in " + g.name, body: '<div class="form">' + fld("gtTag", "Tag", "text", "", { required: true, attrs: ' maxlength="30"' }) + fld("gtOn", "Action", "select", "add", { options: [["add", "Add the tag"], ["remove", "Remove the tag"]] }) + "</div>",
        buttons: [{ label: "Apply", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], validate: function (b) { if (!v(b, "gtTag")) return "Enter a tag."; }, collect: function (b) { return { tag: v(b, "gtTag"), on: v(b, "gtOn") !== "remove" }; } }).then(function (p) {
        if (!p) return; return crm("admin_crm_tag_apply_group", { p_tag: p.tag, p_group_id: gid, p_on: p.on }).then(function (r) { toast(n0(r.changed) + " customer(s) changed"); }); }); });
      on("gpEdit", "click", function () { return openDialog({ title: "Rename group", body: '<div class="form">' + fld("gnName", "Name", "text", g.name, { required: true, attrs: ' maxlength="80"' }) + fld("gnDesc", "Description", "text", g.description || "", { wide: true, attrs: ' maxlength="300"' }) + "</div>",
        buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }], validate: function (b) { if (!v(b, "gnName")) return "Enter a name."; }, collect: function (b) { return { id: gid, name: v(b, "gnName"), description: v(b, "gnDesc") }; } }).then(function (p) {
        if (!p) return; return crm("admin_crm_group_save", { p: p }).then(function () { toast("Saved"); return VIEWS.crmgroups(); }); }); });
      on("gpDel", "click", function () { return confirmAction({ title: "Delete this group?", danger: true, confirmLabel: "Delete group", message: "The list is removed (the people and their orders are not)." }).then(function (reason) {
        if (!reason) return; return crm("admin_crm_group_delete", { p_id: gid, p_reason: reason }).then(function () { toast("Group deleted"); G.open = null; return VIEWS.crmgroups(); }); }); });
      on("gpClose", "click", function () { G.open = null; el.innerHTML = ""; });
      el.scrollIntoView({ block: "start" });
    });
  }

  // ===================================================================================================================== Segments
  var RULE_TYPES = [["bought", "Bought in season"], ["repeat", "Bought in 2 or more seasons"], ["seasons_min", "Bought in at least N seasons"], ["orders_min", "At least N orders"], ["spend_min_cents", "Lifetime spend at least (dollars)"],
    ["tier", "In tier"], ["group", "In group"], ["tag", "Has tag"], ["attended", "Attended at least once"], ["app_signin", "Signed in to the app"], ["waitlist", "On a sold-out waitlist"], ["abandoned", "Abandoned checkout, never bought"]];
  var SEG = { def: { match: "all", rules: [] }, id: null };
  function ruleRow(r, i) {
    var t = r.type || "bought", val = "";
    var typeSel = '<div class="field"><label for="sgT' + i + '">Rule ' + (i + 1) + '</label><select id="sgT' + i + '" data-i="' + i + '" class="sgType">' + RULE_TYPES.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === t ? " selected" : "") + ">" + esc(x[1]) + "</option>"; }).join("") + "</select></div>";
    var valFld = "";
    if (t === "bought") valFld = fld("sgV" + i, "Season (year)", "text", r.year || new Date().getFullYear(), { attrs: ' inputmode="numeric" maxlength="4"' });
    else if (t === "seasons_min" || t === "orders_min") valFld = fld("sgV" + i, "N", "text", r.n || 2, { attrs: ' inputmode="numeric"' });
    else if (t === "spend_min_cents") valFld = fld("sgV" + i, "Dollars", "text", r.n ? (r.n / 100).toFixed(0) : 500, { attrs: ' inputmode="numeric"' });
    else if (t === "tier") valFld = fld("sgV" + i, "Tier", "select", r.id || "", { options: S.tiers.map(function (x) { return [String(x.id), x.name]; }) });
    else if (t === "group") valFld = fld("sgV" + i, "Group", "select", r.id || "", { options: S.groups.map(function (x) { return [String(x.id), x.name]; }) });
    else if (t === "tag") valFld = fld("sgV" + i, "Tag", "text", r.tag || "", { attrs: ' maxlength="30"' });
    else valFld = '<div class="field"><label>&nbsp;</label><span class="muted">No value needed</span></div>';
    return '<div class="crm-rule">' + typeSel + valFld + '<div class="field"><label class="check"><input type="checkbox" id="sgN' + i + '"' + (r.not ? " checked" : "") + "> NOT</label></div>" + '<button type="button" class="btn ghost sm sgDel" data-i="' + i + '">Remove</button></div>';
  }
  function readDef(root) {
    var rules = []; $$(".crm-rule", root).forEach(function (row, i) {
      var t = v(root, "sgT" + i), r = { type: t }, val = v(root, "sgV" + i);
      if (t === "bought") r.year = Number(val); else if (t === "seasons_min" || t === "orders_min") r.n = Number(val); else if (t === "spend_min_cents") r.n = Math.round(Number(val) * 100);
      else if (t === "tier" || t === "group") r.id = Number(val); else if (t === "tag") r.tag = val;
      if (v(root, "sgN" + i)) r.not = true; rules.push(r); });
    return { match: v(root, "sgMatch") || "all", rules: rules };
  }
  VIEWS.crmseg = function () {
    return Promise.all([crm("admin_crm_segments"), crm("admin_crm_settings"), loadLists(), crm("admin_crm_segment_presets").catch(function () { return []; })]).then(function (res) {
      var segs = res[0], settings = res[1], presets = res[3], admin = A.role && A.role() === "admin";
      main().innerHTML = '<div class="view">' + head("Segments", "Saved audiences built from rules. Marketing segments include only people with live marketing consent.") + CONSENT_NOTICE +
        '<section class="panel"><h2>Showpass flag setting</h2><p>' + (settings.allow_history_subscribed_for_marketing ? pill("ON: the Showpass subscribed flag counts as consent", "warn") : pill("OFF (default): the Showpass subscribed flag is not used", "ok")) +
        '</p><p class="crm-note">' + esc(settings.history_flag_label) + ' Leave this OFF until counsel has approved it. Even when ON, unsubscribed, suppressed and blocked people are never mailable.</p>' +
        (admin ? '<div class="btns"><button type="button" class="btn ghost sm" id="sgSetting">' + (settings.allow_history_subscribed_for_marketing ? "Turn OFF" : "Turn ON (needs a reason)") + "</button></div>" : "") + "</section>" +
        (RO() ? "" : '<div class="btns" style="margin:10px 0"><button type="button" class="btn" id="sgNew">New segment</button>' + presets.map(function (p, i) { return '<button type="button" class="btn ghost sm sgPreset" data-i="' + i + '">Start from: ' + esc(p.name) + "</button>"; }).join(" ") + '</div>') +
        '<div class="tablewrap"><table><caption class="sr">Segments</caption><thead><tr><th scope="col">Segment</th><th scope="col">Rules</th><th scope="col" class="num">People</th><th scope="col" class="num">Mailable</th><th scope="col"></th></tr></thead><tbody>' +
        (segs.length ? segs.map(function (s) { return "<tr><td>" + esc(s.name) + (s.description ? '<div class="muted">' + esc(s.description) + "</div>" : "") + "</td><td>" + esc(s.definition.match.toUpperCase()) + ": " + s.definition.rules.length + ' rule(s)</td><td class="num">' + (s.last_people == null ? "-" : n0(s.last_people)) + '</td><td class="num">' + (s.last_mailable == null ? "-" : n0(s.last_mailable)) +
          "</td><td>" + (RO() ? "" : '<button type="button" class="btn ghost sm sgEdit" data-id="' + s.id + '">Open</button> ') + '<button type="button" class="btn ghost sm sgMem" data-id="' + s.id + '">Members</button>' + (RO() ? "" : ' <button type="button" class="btn ghost sm sgDelete" data-id="' + s.id + '">Delete</button>') + '</td></tr>'; }).join("") : emptyRow(5, "No segments yet.")) +
        '</tbody></table></div><div id="sgBuilder" style="margin-top:14px"></div></div>';
      var byId = function (id) { return segs.filter(function (s) { return String(s.id) === String(id); })[0]; };
      on("sgSetting", "click", function () {
        if (settings.allow_history_subscribed_for_marketing) return confirmAction({ title: "Turn the Showpass flag OFF?", reason: false, confirmLabel: "Turn OFF", message: "Segments go back to live consent only." }).then(function (ok) { if (!ok) return; return crm("admin_crm_settings_set", { p: { allow_history_subscribed_for_marketing: false } }).then(function () { toast("Turned off"); return VIEWS.crmseg(); }); });
        return confirmAction({ title: "Use the Showpass subscribed flag for marketing?", danger: true, confirmLabel: "Turn ON", reasonLabel: "Why is this allowed? (for example: counsel approved on DATE; saved in the audit log)", message: "This is the prior vendor's flag, not consent given to us. Only turn it on after counsel has approved. Unsubscribed, suppressed and blocked people stay excluded." }).then(function (reason) {
          if (!reason) return; if (reason.length < 10) return toast("Write at least 10 characters"); return crm("admin_crm_settings_set", { p: { allow_history_subscribed_for_marketing: true, _reason: reason } }).then(function () { toast("Turned on"); return VIEWS.crmseg(); }); }); });
      on("sgNew", "click", function () { SEG = { id: null, name: "", description: "", def: { match: "all", rules: [{ type: "bought", year: new Date().getFullYear() }] } }; return builder(); });
      $$(".sgPreset").forEach(function (b) { on(b, "click", function () { var p = presets[Number(b.dataset.i)]; SEG = { id: null, name: p.name, description: p.description, def: p.definition }; return builder(); }); });
      $$(".sgEdit").forEach(function (b) { on(b, "click", function () { var s = byId(b.dataset.id); SEG = { id: s.id, name: s.name, description: s.description || "", def: s.definition }; return builder(); }); });
      $$(".sgMem").forEach(function (b) { on(b, "click", function () { return crm("admin_crm_segment_members", { p_id: Number(b.dataset.id), p_limit: 200, p_offset: 0 }).then(function (r) {
        $("#sgBuilder").innerHTML = '<section class="panel"><h2>' + esc(byId(b.dataset.id).name) + " members</h2>" + countsHtml(r.counts) + '<div class="tablewrap"><table><thead><tr><th scope="col">Customer</th><th scope="col" class="num">Orders</th><th scope="col" class="num">Spend</th><th scope="col">Marketing</th><th scope="col">Mailable</th></tr></thead><tbody>' +
          (r.rows.length ? r.rows.map(function (m) { return "<tr><td>" + esc(m.customer_name || "-") + '<div class="muted">' + esc(m.email) + '</div></td><td class="num">' + n0(m.orders) + '</td><td class="num">' + money(m.spend_cents) + "</td><td>" + consentPill(m.consent_basis) + "</td><td>" + (m.mailable ? "Yes" : "No") + "</td></tr>"; }).join("") : emptyRow(5, "No members.")) + "</tbody></table></div></section>"; }); }); });
      $$(".sgDelete").forEach(function (b) { on(b, "click", function () { return confirmAction({ title: "Delete this segment?", danger: true, confirmLabel: "Delete", message: "The saved rules are removed. Lists already in Mail Hub are not changed." }).then(function (reason) {
        if (!reason) return; return crm("admin_crm_segment_delete", { p_id: Number(b.dataset.id), p_reason: reason }).then(function () { toast("Segment deleted"); return VIEWS.crmseg(); }); }); }); });
    });
  };
  function countsHtml(c) {
    return '<div class="grid tiles" style="margin:8px 0">' + tile("People", n0(c.people)) + tile("Mailable", n0(c.mailable), "live consent, not blocked") + tile("Live consent", n0(c.live_consent)) + tile("Showpass flag, not used", n0(c.history_flag_only_not_used), "not consent here") +
      (c.history_flag_used ? tile("Showpass flag, used (setting ON)", n0(c.history_flag_used)) : "") + tile("No consent", n0(c.no_consent)) + tile("Unsubscribed or suppressed", n0(c.unsubscribed + c.suppressed)) + tile("Blocked", n0(c.blocked)) + "</div>";
  }
  function builder() {
    var el = $("#sgBuilder"); if (!el) return;
    function draw() {
      el.innerHTML = '<section class="panel"><h2>' + (SEG.id ? "Edit segment" : "New segment") + '</h2><div class="form">' + fld("sgName", "Name", "text", SEG.name, { required: true, attrs: ' maxlength="80"' }) + fld("sgDesc", "Description", "text", SEG.description || "", { wide: true, attrs: ' maxlength="300"' }) +
        fld("sgMatch", "A person matches", "select", SEG.def.match, { options: [["all", "ALL of these rules"], ["any", "ANY of these rules"]] }) + "</div><div id=\"sgRules\">" + SEG.def.rules.map(ruleRow).join("") + '</div><div class="btns"><button type="button" class="btn ghost sm" id="sgAddRule">Add a rule</button><button type="button" class="btn ghost sm" id="sgCount">Count</button>' +
        '<button type="button" class="btn" id="sgSave">Save segment</button><button type="button" class="btn ghost sm" id="sgCancel">Close</button></div><div id="sgCountOut" style="margin-top:10px" role="status"></div></section>';
      $$(".sgType", el).forEach(function (s) { s.addEventListener("change", function () { SEG.name = v(el, "sgName"); SEG.description = v(el, "sgDesc"); SEG.def = readDef(el); var i = Number(s.dataset.i); SEG.def.rules[i] = { type: s.value }; draw(); }); });
      $$(".sgDel", el).forEach(function (b) { b.addEventListener("click", function () { SEG.name = v(el, "sgName"); SEG.description = v(el, "sgDesc"); SEG.def = readDef(el); SEG.def.rules.splice(Number(b.dataset.i), 1); draw(); }); });
      on("sgAddRule", "click", function () { SEG.name = v(el, "sgName"); SEG.description = v(el, "sgDesc"); SEG.def = readDef(el); if (SEG.def.rules.length >= 12) return toast("Up to 12 rules"); SEG.def.rules.push({ type: "repeat" }); draw(); });
      on("sgCount", "click", function () { return crm("admin_crm_segment_preview", { p_definition: readDef(el) }).then(function (r) { $("#sgCountOut").innerHTML = countsHtml(r) + '<p class="crm-note">' + esc(r.consent_note) + "</p>"; }); });
      on("sgSave", "click", function () { var name = v(el, "sgName"); if (!name) return toast("Enter a name");
        return crm("admin_crm_segment_save", { p: { id: SEG.id || undefined, name: name, description: v(el, "sgDesc"), definition: readDef(el) } }).then(function () { toast("Segment saved"); return VIEWS.crmseg(); }); });
      on("sgCancel", "click", function () { el.innerHTML = ""; });
    }
    draw(); el.scrollIntoView({ block: "start" });
  }

  // ===================================================================================================================== menu items
  function install() {
    var nav = $("nav.side"); if (!nav) return;
    var items = [["crm360", "Customer 360"], ["crmtiers", "Customer tiers"], ["crmgroups", "Tags and groups"], ["crmseg", "Segments"]];
    var anchor = $('nav.side [data-view="customers"]');
    items.slice().reverse().forEach(function (it) {
      if ($('nav.side [data-view="' + it[0] + '"]')) return;
      var b = document.createElement("button"); b.type = "button"; b.dataset.view = it[0]; b.textContent = it[1];
      b.addEventListener("click", function () { A.go(it[0]); });
      nav.insertBefore(b, anchor && anchor.nextSibling ? anchor.nextSibling : nav.firstChild);
    });
  }
  install();
})();
