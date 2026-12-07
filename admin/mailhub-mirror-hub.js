/* Concours hub: "Email and Mail Hub" page (2026-11-24). First draft for human review.
   Back end: backend/45-mailhub-mirror.sql (tix.mh_mirror_get for admin, viewer and support; tix.admin_mh_settings_get/_set for admins only).
   Loaded after admin.js, which hands over its helpers as window.ADM. Adds a menu item and one page that MIRRORS what Mail Hub is doing for the
   Concours brand: campaigns with status and stats, charts (inline SVG, each with its data table beneath), lists and segments (names and counts),
   and the bridge status. The data is aggregates only: no recipient email address is ever stored or shown here.
   There are NO compose, schedule or send controls in the hub. Blasts are made and sent in Mail Hub; the admin-only button opens Mail Hub in a new tab.
   Read-only roles (viewer, support) see the same page without the button or the address setting. Nothing here sends email. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, n0 = A.n0, fmtDT = A.fmtDT, pill = A.pill, tile = A.tile, on = A.on, toast = A.toast,
    errBlock = A.errBlock, emptyRow = A.emptyRow;
  function rpc(fn, args) { return A.rpc("tix", fn, args || {}); }
  function isAdmin() { return A.role && A.role() === "admin"; }

  var st = document.createElement("style");
  st.textContent = ".mm-chart{width:100%;height:auto;display:block;max-width:760px}.mm-chart text{fill:var(--muted,#667);font-size:11px;font-family:inherit}" +
    ".mm-b1{fill:var(--info,#1d5c94)}.mm-b2{fill:var(--ok,#1b6e40)}.mm-b3{fill:var(--danger,#b42318)}.mm-ax{stroke:var(--line,#ccc);stroke-width:1}" +
    ".mm-leg{display:flex;gap:16px;flex-wrap:wrap;margin:6px 0;font-size:13px}.mm-sw{display:inline-block;width:12px;height:12px;border-radius:2px;margin-right:6px;vertical-align:-1px}" +
    ".mm-cta{display:inline-block;text-decoration:none;font-size:1.05rem;padding:12px 22px}.mm-cta-row{margin:12px 0}.mm-det summary{cursor:pointer;margin:8px 0}";
  document.head.appendChild(st);

  var S = { d: null, url: null };

  function ago(ts) {
    if (!ts) return "never";
    var m = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
    if (!isFinite(m)) return "never";
    return m < 1 ? "just now" : m < 90 ? m + " min ago" : m < 2880 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " days ago";
  }
  function pct(a, b) { return b > 0 ? Math.round(a / b * 1000) / 10 : null; }
  function pctTxt(v) { return v == null ? "-" : v.toFixed(1) + "%"; }
  function dShort(ts) { return ts ? fmtDT(ts) : "-"; }
  function statusPill(s) {
    var k = s === "sent" ? "ok" : s === "sending" || s === "scheduled" ? "info" : "";
    return pill(s || "draft", k);
  }
  function newsPill(c) {
    if (!c.hub_draft_id) return '<span class="muted">No linked post</span>';
    if (!c.news_status) return '<span class="muted">No News post</span>';
    var lbl = c.news_status === "published" ? "News post live" : c.news_status === "unpublished" ? "News post unpublished" :
      (c.news_publish_on_send ? "News post waits for send" : "News post draft");
    return pill(lbl, c.news_status === "published" ? "ok" : "");
  }
  function rates(c) {
    var s = c.stats || {}, base = s.delivered > 0 ? s.delivered : s.recipients;
    return { open: pct(s.unique_opens, base), click: pct(s.unique_clicks, base), unsub: pct(s.unsubscribes, base) };
  }

  // ---------------------------------------------------------------- charts (inline SVG; each is followed by its data table)
  function svgBars(days) {
    if (!days.length) return '<p class="muted">No sends mirrored yet.</p>';
    var W = 720, H = 220, L = 46, B = 34, T = 12, R = 8, pw = W - L - R, ph = H - T - B, max = Math.max.apply(null, days.map(function (x) { return x.n; })) || 1;
    var bw = Math.max(4, Math.min(34, pw / days.length - 4)), out = '<svg class="mm-chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Emails sent per day through Mail Hub (campaign recipients), ' + days.length + ' days with sends">';
    out += '<line class="mm-ax" x1="' + L + '" y1="' + (T + ph) + '" x2="' + (W - R) + '" y2="' + (T + ph) + '"/><line class="mm-ax" x1="' + L + '" y1="' + T + '" x2="' + L + '" y2="' + (T + ph) + '"/>';
    out += '<text x="' + (L - 6) + '" y="' + (T + 8) + '" text-anchor="end">' + esc(n0(max)) + '</text><text x="' + (L - 6) + '" y="' + (T + ph) + '" text-anchor="end">0</text>';
    days.forEach(function (x, i) {
      var h = Math.round(x.n / max * ph), cx = L + (i + 0.5) * (pw / days.length);
      out += '<rect class="mm-b1" x="' + (cx - bw / 2).toFixed(1) + '" y="' + (T + ph - h) + '" width="' + bw + '" height="' + h + '"><title>' + esc(x.day + ": " + n0(x.n)) + "</title></rect>";
      if (days.length <= 12 || i % Math.ceil(days.length / 10) === 0) out += '<text x="' + cx.toFixed(1) + '" y="' + (H - 14) + '" text-anchor="middle">' + esc(x.day.slice(5)) + "</text>";
    });
    return out + "</svg>";
  }
  function svgRates(rows) {
    if (!rows.length) return '<p class="muted">No sent campaigns with results yet.</p>';
    var W = 720, rowH = 34, H = 26 + rows.length * rowH, L = 210, R = 56, pw = W - L - R;
    var max = Math.max(10, Math.ceil(Math.max.apply(null, rows.map(function (r) { return Math.max(r.open || 0, r.click || 0, r.unsub || 0); })) / 10) * 10);
    var out = '<svg class="mm-chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Open, click and unsubscribe rate for each sent campaign">';
    out += '<line class="mm-ax" x1="' + L + '" y1="8" x2="' + L + '" y2="' + (H - 12) + '"/><text x="' + L + '" y="' + (H - 1) + '">0%</text><text x="' + (L + pw) + '" y="' + (H - 1) + '" text-anchor="end">' + max + "%</text>";
    rows.forEach(function (r, i) {
      var y = 12 + i * rowH, nm = r.name.length > 28 ? r.name.slice(0, 27) + "..." : r.name;
      out += '<text x="' + (L - 8) + '" y="' + (y + 14) + '" text-anchor="end">' + esc(nm) + "</text>";
      [["mm-b1", r.open], ["mm-b2", r.click], ["mm-b3", r.unsub]].forEach(function (b, j) {
        var w = Math.max(0, Math.round((b[1] || 0) / max * pw));
        out += '<rect class="' + b[0] + '" x="' + L + '" y="' + (y + j * 8) + '" width="' + w + '" height="6"/><text x="' + (L + w + 4) + '" y="' + (y + j * 8 + 6) + '">' + esc(pctTxt(b[1])) + "</text>";
      });
    });
    return out + "</svg>";
  }

  // ---------------------------------------------------------------- page
  function draw() {
    var d = S.d, camps = d.campaigns || [], lists = d.lists || [], act = d.activity || [], sy = d.sync || {}, br = d.bridge || {}, bc = br.counts || {};
    var sent = camps.filter(function (c) { return c.status === "sent"; }), sched = camps.filter(function (c) { return c.status === "scheduled"; }),
      drafts = camps.filter(function (c) { return c.status === "draft"; });
    var tot = sent.reduce(function (a, c) { return a + ((c.stats || {}).recipients || 0); }, 0);
    var h = "";
    if (sy.last_error) h += '<div class="notice warn" role="status"><b>The last sync could not read Mail Hub</b> (' + esc(ago(sy.last_error_at)) + "): " + esc(sy.last_error) + ". The numbers below are from the last good sync.</div>";
    else if (!sy.last_ok_at) h += '<div class="notice" role="status"><b>Nothing has been mirrored yet.</b> The sync runs on THEMATRIX (docs/MAILHUB-BRIDGE.md). Until it runs, this page is empty.</div>';
    else if (Date.now() - new Date(sy.last_ok_at).getTime() > 45 * 60000) h += '<div class="notice warn" role="status"><b>The mirror is ' + esc(ago(sy.last_ok_at)) + " old.</b> The sync normally runs every 10 minutes. Check the scheduled task on THEMATRIX.</div>";
    if (isAdmin()) {
      h += '<div class="mm-cta-row">' + (S.url ? '<a class="btn primary mm-cta" id="mmOpen" href="' + esc(S.url) + '" target="_blank" rel="noopener noreferrer">Create or edit a blast in Mail Hub</a>' : "") +
        ' <button type="button" class="btn ghost sm" id="mmUrl">Mail Hub address</button></div>' +
        '<p class="hint">Blasts are written, scheduled and sent in Mail Hub, our own email platform. This page only shows what is happening there. Mail Hub opens in a new tab; it is reachable from THEMATRIX and other computers on our private network.</p>';
    } else h += '<p class="hint">Blasts are written, scheduled and sent in Mail Hub by an administrator. This page shows what is happening there. It is read-only and shows totals only, never anyone\'s email address.</p>';
    h += '<div class="grid tiles">' + tile("Campaigns", n0(camps.length), "In Mail Hub for Concours") + tile("Sent", n0(sent.length), n0(tot) + " recipients in all") +
      tile("Scheduled", n0(sched.length), "Waiting to go out") + tile("Drafts", n0(drafts.length), "Not scheduled") +
      tile("Last sync", sy.last_ok_at ? ago(sy.last_ok_at) : "never", sy.last_ok_at ? fmtDT(sy.last_ok_at) : "") + "</div>";

    // schedule of sends: what is coming up (soonest first) and what went out most recently. Display only: nothing here can create, move, pause or send a blast.
    var upcoming = camps.filter(function (c) { return c.status === "scheduled" || c.status === "sending"; }).sort(function (a, b) {
      return new Date(a.scheduled_at || a.started_at || 8.64e15).getTime() - new Date(b.scheduled_at || b.started_at || 8.64e15).getTime(); });
    var recent = sent.slice().sort(function (a, b) { return new Date(b.sent_at || 0).getTime() - new Date(a.sent_at || 0).getTime(); }).slice(0, 8);
    var schedRow = function (c, when) {
      return "<tr><td>" + esc(when ? dShort(when) : "-") + "</td><td><b>" + esc(c.name || "(unnamed)") + '</b><div class="muted">' + esc(c.subject || "") + "</div></td><td>" + statusPill(c.status) + "</td><td>" +
        esc(c.audience_name || "-") + (c.audience_size ? '<div class="muted">' + esc(n0(c.audience_size)) + " people</div>" : "") + "</td></tr>";
    };
    var schedHead = "<thead><tr><th scope=\"col\">When</th><th scope=\"col\">Campaign</th><th scope=\"col\">Status</th><th scope=\"col\">Audience</th></tr></thead>";
    h += '<section class="panel" aria-labelledby="mmSch"><h2 id="mmSch">Schedule of sends</h2><p class="hint">Read-only calendar of what Mail Hub has lined up for Concours. Changes are made in Mail Hub by people with Mail Hub access, not here.</p>' +
      "<h3>Coming up</h3>" + (upcoming.length ? '<div class="tablewrap"><table>' + schedHead + "<tbody>" + upcoming.map(function (c) { return schedRow(c, c.scheduled_at || c.started_at); }).join("") + "</tbody></table></div>" :
        '<p class="muted">Nothing is scheduled in Mail Hub for Concours right now.</p>') +
      "<h3>Recently sent</h3>" + (recent.length ? '<div class="tablewrap"><table>' + schedHead + "<tbody>" + recent.map(function (c) { return schedRow(c, c.sent_at); }).join("") + "</tbody></table></div>" :
        '<p class="muted">No Concours blast has gone out through Mail Hub yet.</p>') + "</section>";

    // campaigns table
    h += '<section class="panel" aria-labelledby="mmCT"><h2 id="mmCT">Campaigns</h2><div class="tablewrap"><table><thead><tr><th scope="col">Campaign</th><th scope="col">Status</th><th scope="col">Scheduled or sent</th>' +
      '<th scope="col">Audience</th><th scope="col" class="num">Recipients</th><th scope="col" class="num">Delivered</th><th scope="col" class="num">Opened (unique)</th><th scope="col" class="num">Clicked (unique)</th>' +
      '<th scope="col" class="num">Unsubscribed</th><th scope="col" class="num">Bounced</th><th scope="col">In-app News post</th></tr></thead><tbody>' +
      (camps.length ? camps.map(function (c) {
        var s = c.stats || {}, r = rates(c);
        return "<tr><td><b>" + esc(c.name || "(unnamed)") + '</b><div class="muted">' + esc(c.subject) + "</div></td><td>" + statusPill(c.status) + "</td><td>" + esc(c.sent_at ? "Sent " + dShort(c.sent_at) : c.scheduled_at ? dShort(c.scheduled_at) : "-") + "</td>" +
          "<td>" + esc(c.audience_name || "-") + (c.audience_size ? '<div class="muted">' + esc(n0(c.audience_size)) + " people</div>" : "") + '</td><td class="num">' + esc(n0(s.recipients)) + '</td><td class="num">' + esc(n0(s.delivered)) + "</td>" +
          '<td class="num">' + esc(n0(s.unique_opens)) + '<div class="muted">' + esc(pctTxt(r.open)) + '</div></td><td class="num">' + esc(n0(s.unique_clicks)) + '<div class="muted">' + esc(pctTxt(r.click)) + "</div></td>" +
          '<td class="num">' + esc(n0(s.unsubscribes)) + '<div class="muted">' + esc(pctTxt(r.unsub)) + '</div></td><td class="num">' + esc(n0(s.bounces)) + "</td><td>" + newsPill(c) + "</td></tr>";
      }).join("") : emptyRow(11, "No Mail Hub campaigns for Concours yet. Create one in Mail Hub and it appears here within about 10 minutes.")) + "</tbody></table></div>" +
      '<p class="hint">Opens by Apple Mail and similar privacy features are counted as opens, so open rates run high. Rates use delivered messages when Mail Hub reports them, otherwise recipients.</p></section>';

    // chart 1: sends over time
    var byDay = {};
    act.filter(function (a) { return a.kind === "campaign_recipients"; }).forEach(function (a) { byDay[a.day] = (byDay[a.day] || 0) + a.n; });
    var days = Object.keys(byDay).sort().map(function (k) { return { day: k, n: byDay[k] }; });
    h += '<section class="panel" aria-labelledby="mmS"><h2 id="mmS">Sends over time</h2><p class="hint">Campaign recipients per day, most recent days with sends.</p>' + svgBars(days.slice(-30)) +
      '<details class="mm-det"><summary>Show the numbers</summary><div class="tablewrap"><table><thead><tr><th scope="col">Day</th><th scope="col" class="num">Recipients</th></tr></thead><tbody>' +
      (days.length ? days.slice(-30).reverse().map(function (x) { return "<tr><td>" + esc(x.day) + '</td><td class="num">' + esc(n0(x.n)) + "</td></tr>"; }).join("") : emptyRow(2, "No sends yet.")) + "</tbody></table></div></details></section>";

    // chart 2: rates per sent campaign
    var rr = sent.filter(function (c) { return (c.stats || {}).recipients > 0; }).slice(0, 10).map(function (c) { var r = rates(c); return { name: c.name || "(unnamed)", open: r.open, click: r.click, unsub: r.unsub }; });
    h += '<section class="panel" aria-labelledby="mmR"><h2 id="mmR">Open, click and unsubscribe rates</h2><div class="mm-leg"><span><i class="mm-sw mm-b1"></i>Opened</span><span><i class="mm-sw mm-b2"></i>Clicked</span><span><i class="mm-sw mm-b3"></i>Unsubscribed</span></div>' + svgRates(rr) +
      '<details class="mm-det"><summary>Show the numbers</summary><div class="tablewrap"><table><thead><tr><th scope="col">Campaign</th><th scope="col" class="num">Opened</th><th scope="col" class="num">Clicked</th><th scope="col" class="num">Unsubscribed</th></tr></thead><tbody>' +
      (rr.length ? rr.map(function (r) { return "<tr><td>" + esc(r.name) + '</td><td class="num">' + esc(pctTxt(r.open)) + '</td><td class="num">' + esc(pctTxt(r.click)) + '</td><td class="num">' + esc(pctTxt(r.unsub)) + "</td></tr>"; }).join("") : emptyRow(4, "No sent campaigns yet.")) +
      "</tbody></table></div></details></section>";

    // lists and segments
    h += '<section class="panel" aria-labelledby="mmL"><h2 id="mmL">Lists and segments</h2><div class="tablewrap"><table><thead><tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col" class="num">People</th><th scope="col" class="num">Can receive email</th></tr></thead><tbody>' +
      (lists.length ? lists.map(function (l) { return "<tr><td>" + esc(l.name) + "</td><td>" + esc(l.kind === "segment" ? "Segment" : "List") + '</td><td class="num">' + esc(l.members == null ? "-" : n0(l.members)) + '</td><td class="num">' + esc(l.mailable == null ? "-" : n0(l.mailable)) + "</td></tr>"; }).join("") : emptyRow(4, "No lists mirrored yet.")) +
      '</tbody></table></div><p class="hint">Counts only. Segments shown are the ones a Concours campaign uses.</p></section>';

    // bridge
    h += '<section class="panel" aria-labelledby="mmB"><h2 id="mmB">Ticketing emails (bridge status)</h2><div class="grid tiles">' +
      tile("Provider", String(br.provider || "disabled"), br.active ? "Mail Hub is the sender" : "The bridge does nothing") + tile("Last hand-off", br.last_handoff_at ? ago(br.last_handoff_at) : "none yet", "") +
      tile("Handed to Mail Hub", n0(bc.handed_off), "") + tile("Delivered", n0(bc.sent), "") + tile("Due now", n0(br.due_now), "Queued and ready") + tile("Failed", n0(bc.failed), "") + "</div>" +
      (br.last_error ? '<p class="hint"><b>Last bridge error:</b> ' + esc(br.last_error) + "</p>" : "") +
      '<p class="hint">Receipts, tickets and reminders are queued by the hub and handed to Mail Hub by the bridge on THEMATRIX. While Mail Hub is in outbox mode it writes files and sends nothing.</p></section>';
    $("#mmBody").innerHTML = h;
    on("mmUrl", "click", editUrl);
  }

  function editUrl() {
    return A.openDialog({ title: "Mail Hub address", body: '<p>The address the button opens. It must start with http:// or https://. Mail Hub is reachable on our private network only.</p><div class="form">' + A.fld("mmu", "Address", "text", S.url || "", { required: true, wide: true }) + "</div>",
      buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!/^https?:\/\/[^\s<>"]+$/i.test(A.v(b, "mmu"))) return "Enter a full address that starts with http:// or https://"; },
      collect: function (b) { return { url: A.v(b, "mmu") }; } }).then(function (r) {
      if (!r) return;
      return rpc("admin_mh_settings_set", { p_app: APP, p_url: r.url }).then(function (x) { S.url = x && x.mailhub_url || r.url; toast("Saved"); draw(); });
    });
  }

  function load() {
    var p = [rpc("mh_mirror_get", { p_app: APP })];
    if (isAdmin()) p.push(rpc("admin_mh_settings_get", { p_app: APP }).catch(function () { return null; }));
    return Promise.all(p).then(function (r) { S.d = r[0] || {}; S.url = r[1] && r[1].mailhub_url || null; draw(); })
      .catch(function (e) { $("#mmBody").innerHTML = errBlock(e); });
  }

  VIEWS.mailhub = function () {
    A.main().innerHTML = '<div class="view"><div class="head"><div><h1>Email and Mail Hub</h1><div class="muted">What Mail Hub is doing for Concours: campaigns, results and lists. Read-only mirror; totals only.</div></div>' +
      '<div class="btns"><button type="button" class="btn ghost" id="mmRefresh">Refresh</button></div></div><div id="mmBody"><p class="muted" role="status">Loading...</p></div></div>';
    on("mmRefresh", "click", load);
    return load();
  };

  // menu item (next to Email outbox)
  (function install() {
    var nav = $("nav.side");
    if (nav && !$('nav.side [data-view="mailhub"]')) {
      var nb = document.createElement("button"); nb.type = "button"; nb.dataset.view = "mailhub"; nb.textContent = "Email and Mail Hub";
      nb.addEventListener("click", function () { A.go("mailhub"); });
      var ob = $('nav.side [data-view="outbox"]');
      if (ob && ob.parentNode) ob.parentNode.insertBefore(nb, ob); else nav.appendChild(nb);
    }
  })();
})();
