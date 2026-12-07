/* Storefront settings for the order page (tix.storefront_public, backend/28-storefront-settings.sql).
   DORMANT BY DEFAULT: unless the database says enabled:true, or if the call fails, nothing on the page changes. Everything is plain text (set with
   textContent / escaped), https-only links, and no secrets. Runs after order.js and uses its public hooks (window.ORDER_CLIENT, window.AudrainOrder,
   window.AudrainCheckout). Adds, when switched on and set: policies + public info panel with "last updated" dates, cobrand colours / logo / header text,
   fee disclosure text, opt-in checkbox wording (never pre-ticked), custom checkout questions (answers saved after payment), confirmation message /
   what-to-bring / add-to-calendar / allow-listed thank-you link, and an order-number lookup form (masked result, sends nothing). */
(function () {
  "use strict";
  var CFG = window.ORDER_CONFIG || {};
  var client = window.ORDER_CLIENT;
  if (!client || !window.AudrainOrder) return;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var SF = null, answers = {}, lastEvents = [], justPaid = false, redirectTimer = null;
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function lines(s) { return esc(s).replace(/\r?\n/g, "<br>"); }
  function okUrl(u) { return /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(:[0-9]+)?(\/[^\s"'<>?#]*)?$/i.test(String(u || "")); }
  function okLink(u) { return /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(:[0-9]+)?(\/[^\s"'<>]*)?$/i.test(String(u || "")); }
  function hostOf(u) { var m = /^https:\/\/([a-z0-9.-]+)/i.exec(u || ""); return m ? m[1].toLowerCase() : ""; }
  function hostAllowed(u) {
    var h = hostOf(u), b = window.ORDER_BRAND || {}, list = ((SF && SF.confirmation && SF.confirmation.redirect_hosts) || []).slice();
    ["public_site_url", "app_url", "order_url"].forEach(function (k) { if (b[k]) list.push(hostOf(b[k])); });
    return !!h && list.some(function (x) { x = String(x || "").toLowerCase(); return x && (h === x || h.slice(-(x.length + 1)) === "." + x); });
  }
  function fmtDate(iso) { try { return new Intl.DateTimeFormat("en-US", { timeZone: CFG.tz || "America/New_York", year: "numeric", month: "long", day: "numeric" }).format(new Date(iso)); } catch (e) { return ""; } }
  function fmtWhen(iso) { try { return new Intl.DateTimeFormat("en-US", { timeZone: CFG.tz || "America/New_York", weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso)); } catch (e) { return ""; } }
  function st() { return window.AudrainOrder.state; }
  function cartEvents() {
    var seen = {}, out = [];
    Object.keys(st().cart || {}).forEach(function (id) { var t = st().types[id]; if (t && st().cart[id] > 0 && t._event && !seen[t._event.id]) { seen[t._event.id] = 1; out.push(t._event); } });
    return out;
  }
  function addStyle() {
    var s = document.createElement("style");
    s.textContent = ".sf-logo{height:34px;max-width:160px;object-fit:contain;margin-right:10px;vertical-align:middle}#sf-panel h3{margin:14px 0 4px}#sf-panel .hint,.sf-q .hint{font-size:14px;color:var(--muted)}" +
      ".sf-q textarea,.sf-q select,.sf-q input[type=text]{width:100%}";
    document.head.appendChild(s);
  }

  /* ---------- cobrand, fee text, opt-in ---------- */
  function applyCobrand(c) {
    var root = document.documentElement, dark = false;
    try { dark = window.matchMedia("(prefers-color-scheme: dark)").matches || root.getAttribute("data-theme") === "dark"; } catch (e) {}
    if (c.primary && /^#[0-9a-f]{6}$/i.test(c.primary)) { root.style.setProperty("--bar", c.primary); root.style.setProperty("--navy", c.primary); if (!dark) root.style.setProperty("--btn", c.primary); }
    if (c.accent && /^#[0-9a-f]{6}$/i.test(c.accent)) root.style.setProperty("--gold", c.accent);
    var mk = $("#brand-mark");
    if (c.header_text && mk) { var sm = mk.querySelector("small"); if (sm) sm.textContent = c.header_text; }
    if (c.logo_url && okLink(c.logo_url) && mk && mk.parentNode) {
      var img = document.createElement("img"); img.className = "sf-logo"; img.src = c.logo_url; img.alt = c.logo_alt || ""; img.decoding = "async";
      mk.parentNode.insertBefore(img, mk);
    }
  }
  function applyFeeText(p) {
    var el = $("#v-shop .hero p");
    if (p && p.fee_disclosure_text && el) { var sp = document.createElement("span"); sp.className = "sf-fee"; sp.textContent = " " + p.fee_disclosure_text; el.appendChild(sp); }
  }
  function applyOptin(o) {
    var box = $("#b-news"); if (!box || !o || !o.checkbox_text) return;
    var sp = box.parentNode.querySelector("span"); if (!sp) return;
    sp.textContent = o.checkbox_text + " ";
    var a = document.createElement("a"); a.href = "privacy.html"; a.textContent = "Privacy"; sp.appendChild(a);
    box.checked = false;
  }

  /* ---------- policies + public info panel ---------- */
  var KINDS = [["refund", "Refund policy"], ["exchange", "Exchange policy"], ["transfer", "Ticket transfer policy"], ["age", "Age policy"], ["vehicle", "Vehicle policy"], ["ada", "Accessibility information"]];
  function applyPanel() {
    var html = "", info = SF.info, pol = SF.policies;
    if (info && Object.keys(info).length) {
      var soc = info.socials || {}, links = [["x", "X"], ["facebook", "Facebook"], ["youtube", "YouTube"], ["instagram", "Instagram"]].filter(function (k) { return okLink(soc[k[0]]); })
        .map(function (k) { return '<a href="' + esc(soc[k[0]]) + '" target="_blank" rel="noopener noreferrer">' + k[1] + '<span class="sr"> (opens in a new tab)</span></a>'; });
      var contact = [];
      if (info.email) contact.push('<a href="mailto:' + esc(info.email) + '">' + esc(info.email) + "</a>");
      if (info.phone) contact.push('<a href="tel:' + esc(String(info.phone).replace(/[^0-9+]/g, "")) + '">' + esc(info.phone) + "</a>");
      if (info.website && okLink(info.website)) contact.push('<a href="' + esc(info.website) + '" target="_blank" rel="noopener noreferrer">Website<span class="sr"> (opens in a new tab)</span></a>');
      html += "<h2>About</h2>" + (info.about ? "<p>" + lines(info.about) + "</p>" : "") + (info.address ? "<p>" + lines(info.address) + "</p>" : "") +
        (info.hours ? "<p><b>Hours:</b> " + lines(info.hours) + "</p>" : "") + (contact.length ? "<p>" + contact.join(" &middot; ") + "</p>" : "") +
        (info.map_url && okLink(info.map_url) ? '<p><a href="' + esc(info.map_url) + '" target="_blank" rel="noopener noreferrer">Map and directions<span class="sr"> (opens in a new tab)</span></a></p>' : "") +
        (links.length ? "<p>" + links.join(" &middot; ") + "</p>" : "");
    }
    if (pol) {
      var ph = KINDS.filter(function (k) { return pol[k[0]] && pol[k[0]].body; }).map(function (k) {
        var p = pol[k[0]];
        return "<h3>" + k[1] + "</h3><p>" + lines(p.body) + '</p><p class="hint">Last updated ' + esc(fmtDate(p.updated_at)) + "</p>";
      }).join("");
      if (ph) html += "<h2>Venue policies</h2>" + ph;
    }
    if (!html) return;
    var panel = document.createElement("section"); panel.className = "panel"; panel.id = "sf-panel"; panel.setAttribute("aria-label", "Venue information and policies"); panel.innerHTML = html;
    var foot = $("main footer"); if (foot) foot.parentNode.insertBefore(panel, foot); else $("main").appendChild(panel);
  }

  /* ---------- custom checkout questions ---------- */
  function visibleQuestions() {
    var evs = cartEvents().map(function (e) { return e.id; });
    return ((SF && SF.questions) || []).filter(function (q) { return !q.event_id || evs.indexOf(q.event_id) >= 0; });
  }
  function renderQuestions() {
    var old = $("#sf-questions"); if (old) old.parentNode.removeChild(old);
    if (!SF || !SF.questions || !SF.questions.length || $("#v-details").hidden) return;
    var qs = visibleQuestions(); if (!qs.length) return;
    var html = "<h2>A few questions</h2>" + qs.map(function (q) {
      var id = "sfq-" + q.id, req = q.required ? ' <span class="hint">(required)</span>' : "", hint = q.help ? '<div class="hint" id="' + id + '-h">' + esc(q.help) + "</div>" : "", d = q.help ? ' aria-describedby="' + id + '-h"' : "", cur = answers[q.id];
      if (q.kind === "checkbox") return '<label class="check" style="display:flex;gap:10px;align-items:flex-start;margin:12px 0"><input type="checkbox" id="' + id + '" data-q="' + esc(q.id) + '"' + (cur ? " checked" : "") + d + ' style="margin-top:4px"><span>' + esc(q.label) + req + "</span></label>" + hint;
      if (q.kind === "select") return '<label class="field"><span>' + esc(q.label) + req + '</span><select id="' + id + '" data-q="' + esc(q.id) + '"' + d + '><option value="">Choose...</option>' +
        (q.options || []).map(function (o) { return '<option value="' + esc(o) + '"' + (cur === o ? " selected" : "") + ">" + esc(o) + "</option>"; }).join("") + "</select>" + hint + "</label>";
      return '<label class="field"><span>' + esc(q.label) + req + '</span><input type="text" maxlength="500" id="' + id + '" data-q="' + esc(q.id) + '" value="' + esc(cur || "") + '"' + d + ">" + hint + "</label>";
    }).join("");
    var panel = document.createElement("div"); panel.className = "panel sf-q"; panel.id = "sf-questions"; panel.innerHTML = html;
    var buyer = $("#b-name") && $("#b-name").closest(".panel"); if (buyer) buyer.parentNode.insertBefore(panel, buyer.nextSibling);
  }
  document.addEventListener("input", function (e) {
    var q = e.target && e.target.getAttribute && e.target.getAttribute("data-q"); if (!q) return;
    answers[q] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    e.target.removeAttribute("aria-invalid");
  });
  document.addEventListener("change", function (e) {
    var q = e.target && e.target.getAttribute && e.target.getAttribute("data-q"); if (!q) return;
    answers[q] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
  });
  function collect() {
    var out = {}, missing = [];
    visibleQuestions().forEach(function (q) {
      var v = answers[q.id], el = document.getElementById("sfq-" + q.id);
      if (el) v = el.type === "checkbox" ? el.checked : el.value;
      var has = q.kind === "checkbox" ? v === true : typeof v === "string" && v.trim() !== "";
      if (has) out[q.id] = q.kind === "checkbox" ? true : v.trim().slice(0, 500);
      else if (q.required) { missing.push(q); if (el) el.setAttribute("aria-invalid", "true"); }
    });
    return { answers: out, missing: missing };
  }

  /* ---------- checkout wrapper: validate required answers (through the page's own error path), save answers after payment ---------- */
  function wrap() {
    var C = window.AudrainCheckout; if (!C || typeof C.open !== "function" || C.open.__sf) return;
    var orig = C.open;
    var w = function (opts) {
      var c = { answers: {}, missing: [] };
      if (SF && SF.questions && SF.questions.length) {
        c = collect();
        if (c.missing.length) {
          var first = document.getElementById("sfq-" + c.missing[0].id); if (first && first.focus) try { first.focus(); } catch (e) {}
          return Promise.resolve({ status: "failed", message: "Please answer the required question" + (c.missing.length > 1 ? "s" : "") + " (" + c.missing.length + ")." });
        }
      }
      var bd = BD ? bdCollect() : null;
      if (bd && bd.problems.length) {
        var bf = document.getElementById(bd.problems[0].id); if (bf && bf.focus) try { bf.focus(); } catch (e) {}
        return Promise.resolve({ status: "failed", message: bd.problems[0].msg + (bd.problems.length > 1 ? " (" + bd.problems.length + " details need attention.)" : "") });
      }
      var evs = cartEvents().map(function (e) { return { title: e.title, starts_at: e.starts_at, ends_at: e.ends_at, venue: e.venue }; });
      return orig.apply(this, arguments).then(function (r) {
        if (r && (r.status === "paid" || r.status === "free")) {
          justPaid = true; lastEvents = evs;
          var oid = r.orderId || (r.order && r.order.order_id);
          if (oid && Object.keys(c.answers).length) { try { client.schema("tix").rpc("record_order_answers", { p_order: oid, p_answers: c.answers }).then(function () {}, function () {}); } catch (e) {} }
          if (oid && bd && Object.keys(bd.vals).length) { try { client.schema("tix").rpc("record_order_buyer_data", { p_order: oid, p_answers: bd.vals }).then(function () {}, function () {}); } catch (e) {} }
          bdVals = {};
          answers = {};
        }
        return r;
      });
    };
    w.__sf = true; C.open = w;
  }

  /* ---------- confirmation extras ---------- */
  function ics() {
    var esc2 = function (s) { return String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n"); };
    var z = function (d) { return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""); };
    var out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Audrain//Tickets//EN", "CALSCALE:GREGORIAN"], now = z(new Date());
    lastEvents.slice(0, 5).forEach(function (e, i) {
      if (!e.starts_at) return;
      var s = new Date(e.starts_at); if (isNaN(s)) return;
      var en = e.ends_at ? new Date(e.ends_at) : new Date(s.getTime() + 2 * 3600 * 1000); if (isNaN(en)) en = new Date(s.getTime() + 2 * 3600 * 1000);
      out.push("BEGIN:VEVENT", "UID:" + z(s) + "-" + i + "@tickets.audrain", "DTSTAMP:" + now, "DTSTART:" + z(s), "DTEND:" + z(en), "SUMMARY:" + esc2(e.title), (e.venue ? "LOCATION:" + esc2(e.venue) : "X-NOTE:"), "END:VEVENT");
    });
    out.push("END:VCALENDAR");
    return out.filter(function (l) { return l !== "X-NOTE:"; }).join("\r\n");
  }
  function renderDone() {
    var old = $("#sf-done"); if (old) old.parentNode.removeChild(old);
    clearInterval(redirectTimer);
    if (!SF || !SF.confirmation || $("#v-done").hidden) return;
    var c = SF.confirmation, html = "";
    if (c.message) html += "<p>" + lines(c.message) + "</p>";
    if (c.what_to_bring) html += "<h2>What to bring</h2><ul>" + String(c.what_to_bring).split(/\r?\n/).filter(function (x) { return x.trim(); }).map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>";
    var hasCal = c.add_to_calendar && lastEvents.some(function (e) { return e.starts_at; });
    if (hasCal) html += '<p><a class="btn ghost" download="tickets.ics" href="data:text/calendar;charset=utf-8,' + encodeURIComponent(ics()) + '">Add to my calendar</a></p>';
    var go = justPaid && c.redirect_url && okUrl(c.redirect_url) && hostAllowed(c.redirect_url);
    if (go) html += '<p><a class="btn" href="' + esc(c.redirect_url) + '">Continue</a>' + (c.redirect_auto ? ' <span id="sf-redir-msg" class="hint" role="status"></span> <button type="button" class="btn ghost" id="sf-redir-stop">Stay on this page</button>' : "") + "</p>";
    if (!html) return;
    var panel = document.createElement("div"); panel.className = "panel"; panel.id = "sf-done"; panel.innerHTML = html;
    var hero = $("#v-done .hero"); hero.parentNode.insertBefore(panel, hero.nextSibling);
    var autoGo = go && c.redirect_auto; justPaid = false;
    if (autoGo) {
      var left = 8, msg = $("#sf-redir-msg");
      var tick = function () { if (msg) msg.textContent = "Continuing in " + left + " seconds."; };
      tick();
      redirectTimer = setInterval(function () { left--; if (left <= 0) { clearInterval(redirectTimer); window.location.assign(c.redirect_url); } else tick(); }, 1000);
      var stop = $("#sf-redir-stop"); if (stop) stop.addEventListener("click", function () { clearInterval(redirectTimer); if (msg) msg.textContent = "Okay, staying here."; });
    }
  }

  /* ---------- guest order lookup (masked, sends nothing) ---------- */
  var STATUS = { paid: "Paid", comp: "Complimentary", refunded: "Refunded", partially_refunded: "Partially refunded" };
  function applyLookup() {
    if (!SF.lookup || $("#lookup-code-form")) return;
    var host = $("#v-lookup"), after = $("#lookup-form"); if (!host || !after) return;
    var f = document.createElement("form"); f.id = "lookup-code-form"; f.className = "panel"; f.noValidate = true;
    f.innerHTML = '<h2>Or look up with your order number</h2><p class="hint">Enter the email used for the order and the 8-character order number from your confirmation. We show a summary only; nothing is emailed.</p>' +
      '<label class="field"><span>Email used for the order</span><input id="lc-email" type="email" autocomplete="email" inputmode="email" required></label>' +
      '<label class="field"><span>Order number</span><input id="lc-code" type="text" autocomplete="off" autocapitalize="characters" maxlength="12" required></label>' +
      '<p id="lc-msg" class="notice" role="status" hidden></p><div class="row"><button class="btn" type="submit">Look up order</button></div><div id="lookup-code-result" role="status" aria-live="polite"></div>';
    after.parentNode.insertBefore(f, after.nextSibling);
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var em = $("#lc-email").value.trim().toLowerCase(), code = $("#lc-code").value.trim(), msg = $("#lc-msg"), out = $("#lookup-code-result");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em) || code.replace(/[^0-9a-z]/gi, "").length < 8) { msg.textContent = "Enter the email and the 8-character order number."; msg.hidden = false; return; }
      msg.hidden = true; out.textContent = "Looking...";
      client.schema("tix").rpc("order_lookup", { p_app: CFG.app, p_email: em, p_order: code }).then(function (r) {
        var d = r && r.data;
        if (r.error || !d) { out.innerHTML = '<p class="notice err">Lookup is not available right now. Please contact us.</p>'; return; }
        if (!d.ok) { out.innerHTML = '<p class="notice">' + esc(d.message || "We could not find an order with those details.") + "</p>"; return; }
        var o = d.order || {};
        out.innerHTML = '<table class="sum"><caption class="sr">Order summary</caption><tbody><tr><td>Order</td><td>' + esc(o.code) + "</td></tr><tr><td>Placed</td><td>" + esc(o.placed_on) + "</td></tr><tr><td>Status</td><td>" + esc(STATUS[o.status] || o.status) +
          "</td></tr><tr><td>Tickets</td><td>" + esc(o.tickets) + "</td></tr>" + (o.events || []).map(function (ev) { return "<tr><td>Event</td><td>" + esc(ev.title) + (ev.starts_at ? "<br><small>" + esc(fmtWhen(ev.starts_at)) + "</small>" : "") + "</td></tr>"; }).join("") +
          "<tr><td>Name</td><td>" + esc(o.name) + "</td></tr><tr><td>Email</td><td>" + esc(o.email) + "</td></tr></tbody></table><p class=\"hint\">" + esc(d.message || "") + "</p>";
      }, function () { out.innerHTML = '<p class="notice err">Lookup is not available right now. Please contact us.</p>'; });
    });
  }

  /* ---------- optional buyer data: ZIP / phone / address / country (tix.buyer_data_public, backend/35-buyer-data.sql) ---------- */
  /* Dormant unless the database says enabled:true with at least one field on (and counsel has approved the wording). Plain text only (textContent / escaped).
     Required fields are checked here, before payment, through the page's own error path (same as the custom questions); optional ones never block.
     The values are saved AFTER payment with tix.record_order_buyer_data (the buyer's own session, own order only); the server validates again and
     drops anything it cannot read, and a failure there never touches the payment or the tickets. */
  var BD = null, bdVals = {};
  var BD_COUNTRIES = [["US", "United States"], ["CA", "Canada"], ["GB", "United Kingdom"], ["IE", "Ireland"], ["AU", "Australia"], ["NZ", "New Zealand"], ["MX", "Mexico"], ["DE", "Germany"], ["FR", "France"],
    ["IT", "Italy"], ["ES", "Spain"], ["NL", "Netherlands"], ["CH", "Switzerland"], ["SE", "Sweden"], ["NO", "Norway"], ["DK", "Denmark"], ["BE", "Belgium"], ["AT", "Austria"], ["PT", "Portugal"],
    ["JP", "Japan"], ["CN", "China"], ["IN", "India"], ["BR", "Brazil"], ["AE", "United Arab Emirates"], ["SA", "Saudi Arabia"], ["ZA", "South Africa"], ["__other", "Another country (enter its 2-letter code)"]];
  function bdZip(raw, c) {
    var s = String(raw || "").toUpperCase().trim(), t;
    if (!s) return null;
    if (c === "US") { if (/^\d{5}$/.test(s)) return s === "00000" ? null : s; if (/^\d{5}[ -]?\d{4}$/.test(s)) { t = s.replace(/\D/g, ""); return t.slice(0, 5) === "00000" ? null : t.slice(0, 5) + "-" + t.slice(5); } return null; }
    if (c === "CA") { t = s.replace(/[ -]/g, ""); return /^[ABCEGHJKLMNPRSTVXY]\d[ABCEGHJKLMNPRSTVWXYZ]\d[ABCEGHJKLMNPRSTVWXYZ]\d$/.test(t) ? t.slice(0, 3) + " " + t.slice(3) : null; }
    s = s.replace(/\s+/g, " "); return /^[A-Z0-9][A-Z0-9 -]{1,8}[A-Z0-9]$/.test(s) ? s : null;
  }
  function bdPhone(raw, c) {
    var s = String(raw || "").trim(), d, r;
    if (!s || !/^[0-9+()\s.-]+$/.test(s)) return null;
    if (s.charAt(0) === "+") { if (/\+/.test(s.slice(1))) return null; d = s.slice(1).replace(/\D/g, ""); }
    else {
      if (/\+/.test(s) || (c && c !== "US" && c !== "CA")) return null;
      d = s.replace(/\D/g, ""); if (d.length === 10) d = "1" + d; else if (!(d.length === 11 && d.charAt(0) === "1")) return null;
    }
    r = "+" + d;
    if (!/^\+[1-9]\d{7,14}$/.test(r)) return null;
    if (d.charAt(0) === "1" && !/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(r)) return null;
    return r;
  }
  function bdValue(id) { var el = document.getElementById(id); return el ? String(el.value || "").trim() : (bdVals[id] || ""); }
  function bdCollect() {
    var f = BD.fields, vals = {}, problems = [], code = null, v, c;
    function bad(id, msg) { var el = document.getElementById(id); if (el) el.setAttribute("aria-invalid", "true"); problems.push({ id: id, msg: msg }); }
    if (f.country) {
      v = bdValue("bd-country");
      if (v === "__other") v = bdValue("bd-country-other").toUpperCase();
      if (!v) { if (f.country === "required") bad("bd-country", "Choose your country."); }
      else if (!/^[A-Z]{2}$/.test(v)) bad(bdValue("bd-country") === "__other" ? "bd-country-other" : "bd-country", "Choose your country from the list, or enter its 2-letter code.");
      else { code = v; vals.country = v; }
    }
    if (f.zip) {
      v = bdValue("bd-zip");
      if (!v) { if (f.zip === "required") bad("bd-zip", "Enter your ZIP or postal code."); }
      else {
        c = code || (bdZip(v, "US") ? "US" : bdZip(v, "CA") ? "CA" : null);
        if (!c) bad("bd-zip", "Enter a US ZIP code or a Canadian postal code" + (f.country ? ", or choose your country first." : "."));
        else if (!bdZip(v, c)) bad("bd-zip", c === "US" ? "Enter a 5-digit ZIP code (or ZIP+4 like 02840-1234)." : c === "CA" ? "Enter a Canadian postal code like K1A 0B1." : "Enter your postal code (3 to 10 letters or digits).");
        else { vals.zip = v; if (!code) { code = c; } }
      }
    }
    if (f.phone) {
      v = bdValue("bd-phone");
      if (!v) { if (f.phone === "required") bad("bd-phone", "Enter a phone number."); }
      else if (!bdPhone(v, code)) bad("bd-phone", "Enter a phone number with area code, or start with + and the country code.");
      else vals.phone = v;
    }
    if (f.address) {
      var a1 = bdValue("bd-addr1"), a2 = bdValue("bd-addr2"), city = bdValue("bd-city"), reg = bdValue("bd-region").toUpperCase(), cc = code || "US";
      if (a1) vals.address_line1 = a1; else if (f.address === "required") bad("bd-addr1", "Enter your street address.");
      if (a2) vals.address_line2 = a2;
      if (city) vals.city = city; else if (f.address === "required") bad("bd-city", "Enter your city.");
      if (reg) { if ((cc === "US" || cc === "CA") && !/^[A-Z]{2}$/.test(reg)) bad("bd-region", cc === "US" ? "Enter the 2-letter state code, like RI." : "Enter the 2-letter province code, like ON."); else vals.region = reg; }
      else if (f.address === "required" && (cc === "US" || cc === "CA")) bad("bd-region", "Enter your state or province.");
    }
    return { vals: vals, problems: problems };
  }
  function bdStyle() {
    if (document.getElementById("bd-style")) return;
    var s = document.createElement("style"); s.id = "bd-style"; s.textContent = ".bd-panel select,.bd-panel input[type=text],.bd-panel input[type=tel]{width:100%}.bd-panel .hint{font-size:14px;color:var(--muted)}";
    document.head.appendChild(s);
  }
  function renderBD() {
    var old = $("#bd-panel"); if (old) old.parentNode.removeChild(old);
    if (!BD || !BD.fields || $("#v-details").hidden) return;
    bdStyle();
    var f = BD.fields, h = '<h2 id="bd-h">A few more details</h2>' + (BD.notice ? '<p class="hint" id="bd-notice"></p>' : "");
    function mark(k, opt) { return f[k] === "required" && !opt ? ' <span class="hint">(required)</span>' : ' <span class="hint">(optional)</span>'; }
    function inp(id, label, k, attrs, extra, opt) { return '<label class="field"><span>' + label + mark(k, opt) + '</span><input type="text" id="' + id + '" data-bd="' + id + '" value="' + esc(bdVals[id] || "") + '" ' + attrs + ">" + (extra || "") + "</label>"; }
    if (f.country) {
      h += '<label class="field"><span>Country' + mark("country") + '</span><select id="bd-country" data-bd="bd-country" autocomplete="country"><option value="">Choose...</option>' +
        BD_COUNTRIES.map(function (c) { return '<option value="' + c[0] + '"' + (bdVals["bd-country"] === c[0] ? " selected" : "") + ">" + esc(c[1]) + "</option>"; }).join("") + "</select></label>" +
        '<label class="field" id="bd-other-row"' + (bdVals["bd-country"] === "__other" ? "" : " hidden") + '><span>Country code (2 letters)</span><input type="text" id="bd-country-other" data-bd="bd-country-other" maxlength="2" value="' + esc(bdVals["bd-country-other"] || "") + '"></label>';
    }
    if (f.address) {
      h += inp("bd-addr1", "Street address", "address", 'maxlength="100" autocomplete="address-line1"') + inp("bd-addr2", "Apartment, suite, etc.", "address", 'maxlength="60" autocomplete="address-line2"', "", true) +
        inp("bd-city", "City", "address", 'maxlength="60" autocomplete="address-level2"') + inp("bd-region", "State or province", "address", 'maxlength="60" autocomplete="address-level1"');
    }
    if (f.zip) h += inp("bd-zip", "ZIP or postal code", "zip", 'maxlength="12" autocomplete="postal-code"');
    if (f.phone) h += '<label class="field"><span>Phone' + mark("phone") + '</span><input type="tel" id="bd-phone" data-bd="bd-phone" maxlength="30" autocomplete="tel" inputmode="tel" value="' + esc(bdVals["bd-phone"] || "") + '" aria-describedby="bd-phone-h"><div class="hint" id="bd-phone-h">Outside the US and Canada, start with + and your country code.</div></label>';
    var panel = document.createElement("div"); panel.className = "panel sf-q bd-panel"; panel.id = "bd-panel"; panel.setAttribute("aria-labelledby", "bd-h"); panel.innerHTML = h;
    var nt = $("#bd-notice", panel); if (nt) nt.textContent = BD.notice;
    var buyer = $("#b-name") && $("#b-name").closest(".panel"); if (buyer) buyer.parentNode.insertBefore(panel, buyer.nextSibling); else return;
  }
  document.addEventListener("input", function (e) {
    var k = e.target && e.target.getAttribute && e.target.getAttribute("data-bd"); if (!k) return;
    bdVals[k] = e.target.value; e.target.removeAttribute("aria-invalid");
  });
  document.addEventListener("change", function (e) {
    var k = e.target && e.target.getAttribute && e.target.getAttribute("data-bd"); if (!k) return;
    bdVals[k] = e.target.value; e.target.removeAttribute("aria-invalid");
    if (k === "bd-country") { var row = document.getElementById("bd-other-row"); if (row) row.hidden = e.target.value !== "__other"; }
  });

  /* ---------- wire up ---------- */
  function apply() {
    addStyle();
    if (SF.cobrand) applyCobrand(SF.cobrand);
    if (SF.pricing) applyFeeText(SF.pricing);
    if (SF.optin) applyOptin(SF.optin);
    applyPanel();
    applyLookup();
    renderQuestions(); renderDone();
  }
  wrap();
  var mo = function (id, fn) { var el = document.getElementById(id); if (el && window.MutationObserver) new MutationObserver(fn).observe(el, { attributes: true, attributeFilter: ["hidden"] }); };
  mo("v-details", function () { if (SF) renderQuestions(); });
  mo("v-details", function () { if (BD) renderBD(); });
  mo("v-done", function () { if (SF) renderDone(); });
  try {
    client.schema("tix").rpc("storefront_public", { p_app: CFG.app }).then(function (r) {
      var d = r && r.data; if (!d || d.enabled !== true) return;
      SF = d; try { apply(); } catch (e) { console.warn("[storefront]", e); }
    }, function () {}).catch(function () {});
  } catch (e) {}
  try {
    client.schema("tix").rpc("buyer_data_public", { p_app: CFG.app }).then(function (r) {
      var d = r && r.data; if (!d || d.enabled !== true || !d.fields || typeof d.fields !== "object" || !Object.keys(d.fields).length) return;
      BD = d; try { renderBD(); } catch (e) { console.warn("[buyer data]", e); }
    }, function () {}).catch(function () {});
  } catch (e) {}
  window.AudrainStorefront = { rewrap: wrap, state: function () { return SF; } };   // test hooks
})();
