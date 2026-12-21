/* Checkout screens for the new ticketing features (builder CUT1b, 2026-11-24). First draft for human review.
   EVERYTHING HERE IS DORMANT. Each screen appears only when the database answers that its switch is on (see docs/CHECKOUT-V2-CUTOVER.md and
   docs/CHECKOUT-UI-APP-NOTES.md). If a function is missing, answers "off" or fails, the page looks and behaves exactly as before.
   Runs after order.js and uses its public hooks (window.ORDER_CLIENT, window.AudrainOrder, window.AudrainOrderHooks). It does not change
   shared/checkout.js. The new inputs (codes, donation, gift card, queue token) travel only to the documented functions, and to create_order
   inside p_attribution / the item list, which is where backend/43-checkout-v2.sql reads them.
   Screens: availability labels + waitlist, access/presale code box, audience price choice, packages, deal and dependency messages,
   donation prompt, gift card, waiting room, "You might also like".
   Server functions used (all optional). Existing: ev_availability, ev_waitlist_join, hd_public_config/hd_queue_* (via queue.js), pp_dependency_check,
   misc_reco_public. Public wrappers the engine functions still need (they are not granted to anon in backend 25): cx_public_config, cx_access_unlock,
   cx_price_options, cx_packages, cx_deal_preview, cx_donation_options, cx_gift_balance. Names can be changed with window.CHECKOUT_UI_CONFIG.rpc. */
(function () {
  "use strict";
  var CFG = window.ORDER_CONFIG || {};
  var client = window.ORDER_CLIENT, O = window.AudrainOrder;
  if (!client || !O) return;
  var UI = window.CHECKOUT_UI_CONFIG || {};
  var FN = { config: "cx_public_config", access: "cx_access_unlock", prices: "cx_price_options", packages: "cx_packages", deals: "cx_deal_preview",
    donation: "cx_donation_options", gift: "cx_gift_balance" };
  Object.keys(UI.rpc || {}).forEach(function (k) { FN[k] = UI.rpc[k]; });
  var DEFAULT_CONSENT = "Email me about future events and ticket releases. (Optional. We use your email for the waitlist either way.)";
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var S = { cfg: null, avail: null, availOn: false, codes: [], opts: {}, choice: {}, packages: [], don: { opts: null, cents: 0, roundUp: false, invalid: false }, gift: { code: "", balance: 0 },
    queue: { token: null, off: {}, handle: null, timer: null, expires: 0 }, dep: null, depBad: [], reco: null, deal: null, sig: "", wrapped: false, styled: false, lastEmail: "" };

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function money(c) { try { return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((c || 0) / 100); } catch (e) { return "$" + ((c || 0) / 100).toFixed(2); } }
  function el(tag, attrs, text) { var n = document.createElement(tag); Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); }); if (text != null) n.textContent = text; return n; }
  function say(t) { try { O.say(t); } catch (e) {} }
  function types() { return O.state.types; }
  function cartTypeIds() { return Object.keys(O.state.cart).filter(function (id) { return O.state.cart[id] > 0 && types()[id]; }); }
  function realTypeIds() { return cartTypeIds().filter(function (id) { return id.indexOf("pkg:") !== 0; }); }
  function cartEventId() { var ids = realTypeIds(); return ids.length ? types()[ids[0]].event_id : null; }
  function isUuid(s) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || "")); }

  /* ---------- server calls: every failure resolves to null so a missing function simply means "nothing to show" ---------- */
  var schema = client.schema.bind(client);
  function call(fn, args) {
    try { return Promise.resolve(schema("tix").rpc(fn, args)).then(function (r) { return r && !r.error ? r.data : null; }, function () { return null; }); }
    catch (e) { return Promise.resolve(null); }
  }
  function callStrict(fn, args) {   // distinguishes "the server said no" (data) from "could not reach it" (rejects)
    return Promise.resolve(schema("tix").rpc(fn, args)).then(function (r) { if (r && r.error) { var e = new Error(r.error.message || "error"); e.server = true; throw e; } return r.data; });
  }

  /* ---------- styles, added the first time a screen is shown ---------- */
  function style() {
    if (S.styled) return; S.styled = true;
    var s = el("style"); s.id = "cx-css";
    s.textContent = ".tt.cx-x{flex-wrap:wrap}.cx-x>.cx-wl,.cx-x>.cx-aud,.cx-x>.cx-pkg{flex:1 0 100%;min-width:0}" +
      ".cx-avail{font-size:13px;font-weight:600;margin-top:2px}.cx-avail.cx-few{color:var(--warn)}.cx-avail.cx-out{color:var(--full)}.cx-avail.cx-ok{color:var(--ok)}" +
      ".cx-link{background:none;border:0;padding:10px 0;min-height:44px;font-weight:700;color:var(--gold-text);text-decoration:underline;cursor:pointer}" +
      ".cx-box{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:10px 16px;margin:12px 0}.cx-box h2{font-size:22px;margin:4px 0 8px}" +
      ".cx-row{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end}.cx-row .field{flex:1 1 180px;min-width:0;margin:0}" +
      ".cx-box label.f,.cx-box legend{font-weight:600;display:block;margin-bottom:4px}.cx-box input[type=text],.cx-box input[type=email],.cx-box input[type=number]{width:100%;min-height:44px;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--bg);max-width:100%}" +
      ".cx-box input[aria-invalid=true]{border-color:var(--full)}.cx-msg{font-size:14px;margin:6px 0;overflow-wrap:anywhere}.cx-msg.err{color:var(--full);font-weight:600}.cx-msg.good{color:var(--ok);font-weight:600}" +
      ".cx-check{display:flex;gap:10px;align-items:flex-start;margin:10px 0}.cx-check input{margin-top:4px;width:20px;height:20px;flex:none}" +
      ".cx-aud{border:0;margin:6px 0 0;padding:0;min-width:0}.cx-aud label{display:flex;gap:8px;align-items:flex-start;min-height:44px;padding:6px 0;font-size:14px}.cx-aud input{margin-top:3px;width:20px;height:20px;flex:none}" +
      ".cx-aud .why{display:block;color:var(--muted);font-size:13px}.cx-contents{margin:4px 0 0;padding-left:18px;font-size:13px;color:var(--muted)}" +
      ".cx-pills{display:flex;flex-wrap:wrap;gap:8px}.cx-pills label{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 14px;border:1px solid var(--line);border-radius:999px;font-weight:600}" +
      ".cx-pills input{width:18px;height:18px}.cx-note{border:1px solid var(--line);background:var(--surface);border-radius:10px;padding:10px 12px;margin:10px 0;font-size:14px}" +
      ".cx-note.warn{border-color:var(--warn)}.cx-reco ul{list-style:none;margin:0;padding:0}.cx-reco li{display:flex;gap:10px;justify-content:space-between;align-items:center;border-top:1px solid var(--line);padding:10px 0;flex-wrap:wrap}" +
      ".cx-reco li:first-child{border-top:0}.cx-reco .t{min-width:0;flex:1 1 180px}.cx-reco .t b{display:block}.cx-reco small{color:var(--muted)}" +
      ".cx-pos{font-family:var(--display);font-size:56px;line-height:1;margin:6px 0}.cx-timer{font-size:14px;margin:8px 0}" +
      ".cx-btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border-radius:12px;border:1px solid var(--line);background:var(--btn);color:var(--btn-fg);font-weight:700}" +
      ".cx-btn.ghost{background:transparent;color:var(--fg)}.cx-btn[disabled]{opacity:.5;cursor:not-allowed}.tot-cx td{font-weight:700}";
    document.head.appendChild(s);
  }

  /* ---------- decorate create_order: the new inputs ride inside p_attribution and the item list (see 43-checkout-v2.sql) ---------- */
  function extras() {
    var x = {};
    if (S.codes.length && S.cfg && S.cfg.access_codes) x.access_codes = S.codes.slice(0, 10);
    if (S.cfg && S.cfg.donations && S.don.cents > 0 && !S.don.invalid) x.donation_cents = S.don.cents;
    if (S.cfg && S.cfg.donations && S.don.roundUp && !(S.don.cents > 0)) x.donation_round_up = true;
    if (S.cfg && S.cfg.gift_cards && S.gift.code && S.gift.applied > 0) { x.gift_card = S.gift.code; x.gift_apply_cents = S.gift.applied; }
    if (S.queue.token) x.queue_token = S.queue.token;
    return x;
  }
  function decorate(a) {
    if (!a || !Array.isArray(a.p_items)) return a;
    var ex = extras(), items = a.p_items, changed = false;
    var out = a.p_items.map(function (it) {
      if (it && typeof it.ticket_type_id === "string" && it.ticket_type_id.indexOf("pkg:") === 0) { changed = true; return { package_id: it.ticket_type_id.slice(4), qty: it.qty }; }
      var pc = it && S.choice[it.ticket_type_id];
      if (pc && S.cfg && S.cfg.price_codes) { changed = true; var c = {}; Object.keys(it).forEach(function (k) { c[k] = it[k]; }); c.price_code = pc; return c; }
      return it;
    });
    if (!changed && !Object.keys(ex).length) return a;
    var n = {}; Object.keys(a).forEach(function (k) { n[k] = a[k]; });
    n.p_items = changed ? out : items;
    if (Object.keys(ex).length) { var at = {}; var o = a.p_attribution; if (o && typeof o === "object") Object.keys(o).forEach(function (k) { at[k] = o[k]; }); Object.keys(ex).forEach(function (k) { at[k] = ex[k]; }); n.p_attribution = at; }
    return n;
  }
  function wrap() {
    if (S.wrapped) return; S.wrapped = true;
    client.schema = function (name) {
      var q = schema(name);
      if (name === "tix" && q && q.rpc && !q.__cx) {
        var orig = q.rpc.bind(q);
        q.rpc = function (fn, args, o) { return orig(fn, fn === "create_order" ? decorate(args) : args, o); };
        q.__cx = true;
      }
      return q;
    };
  }

  /* tix.catalog (frozen for the apps) still lists ticket types that need an access code; the page hides them until a code unlocks them.
     The list comes from cx_public_config.hidden_type_ids (ticket types of access offers that gate public sale). */
  function hideGated() {
    var ids = (S.cfg && S.cfg.hidden_type_ids) || []; if (!ids.length) return;
    ids.forEach(function (id) {
      var t = types()[id]; if (!t || t._cx_unlocked) return;
      $$('.tt[data-type="' + id + '"]').forEach(function (row) { var ev = row.closest(".ev"); row.parentNode.removeChild(row); if (ev && !$(".tt", ev)) ev.hidden = true; });
    });
  }

  /* ---------- 1 availability labels + waitlist ---------- */
  var LABELS = { available: ["Available", "cx-ok"], few_left: ["Few left", "cx-few"], sold_out: ["Sold out", "cx-out"], presale: ["Presale. Enter your code above to buy.", ""],
    not_on_sale: ["Not on sale right now", ""], suspended: ["Sales are paused for now", ""] };
  function availFor(id) {
    var found = null;
    ((S.avail && S.avail.events) || []).forEach(function (e) { (e.types || []).forEach(function (t) { if (t.ticket_type_id === id) found = t; }); });
    return found;
  }
  function decorateAvailability() {
    if (!S.availOn) return;
    style();
    $$(".tt[data-type]").forEach(function (row) {
      var id = row.getAttribute("data-type"), t = types()[id], a = availFor(id); if (!t || !a) return;
      var lab = LABELS[a.status]; if (!lab) return;
      $$('[data-cx="avail"],.cx-wl', row).forEach(function (n) { n.remove(); });
      t._cx_sold_out = a.status === "sold_out";
      row.classList.add("cx-x");
      var info = $(".tt-info", row), text = lab[0];
      if (a.status === "few_left" && a.remaining != null) text = "Few left (" + a.remaining + " remaining)";
      var st = $(".tt-state", info);
      if (st && /^(Sold out|Only \d+ left)/.test(st.textContent)) st.parentNode.removeChild(st);     // ours replaces the page's own wording, so it is not said twice
      if (a.status === "not_on_sale" && $(".tt-state", info)) return;                                  // the page already says when it opens
      var d = el("div", { "class": "tt-state cx-avail " + lab[1], "data-cx": "avail" });
      d.appendChild(el("span", { "class": "sr" }, "Availability: "));
      d.appendChild(document.createTextNode(text));
      info.appendChild(d);
      if (a.status === "sold_out" && a.waitlist_open) addWaitlist(row, t);
    });
    O.refreshSteppers();
  }
  function addWaitlist(row, t) {
    var id = t.id, wrapEl = el("div", { "class": "cx-wl" }), btn = el("button", { type: "button", "class": "cx-link", "aria-expanded": "false", "aria-controls": "cx-wl-" + id.replace(/[^a-z0-9-]/gi, "") }, "Join the waitlist");
    btn.setAttribute("aria-label", "Join the waitlist for " + t.name);
    var f = el("form", { id: "cx-wl-" + id.replace(/[^a-z0-9-]/gi, ""), novalidate: "novalidate", hidden: "hidden", "class": "cx-box" });
    var lid = "cx-wle-" + id.replace(/[^a-z0-9-]/gi, ""), cid = "cx-wlc-" + id.replace(/[^a-z0-9-]/gi, ""), mid = "cx-wlm-" + id.replace(/[^a-z0-9-]/gi, "");
    var l1 = el("label", { "class": "f", "for": lid }, "Email for the waitlist");
    var inp = el("input", { type: "email", id: lid, autocomplete: "email", inputmode: "email", required: "required", "aria-describedby": mid });
    var ck = el("label", { "class": "cx-check", "for": cid }); var cb = el("input", { type: "checkbox", id: cid });     // never pre-ticked
    ck.appendChild(cb); ck.appendChild(el("span", {}, (S.avail && S.avail.waitlist_consent_text) || S.consentText || DEFAULT_CONSENT));
    var go = el("button", { type: "submit", "class": "cx-btn" }, "Join the waitlist");
    var msg = el("p", { id: mid, "class": "cx-msg", role: "status", "aria-live": "polite" });
    f.appendChild(l1); f.appendChild(inp); f.appendChild(ck); f.appendChild(go); f.appendChild(msg);
    btn.addEventListener("click", function () { var open = f.hidden; f.hidden = !open; btn.setAttribute("aria-expanded", open ? "true" : "false"); if (open) inp.focus(); });
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var v = inp.value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) { inp.setAttribute("aria-invalid", "true"); msg.className = "cx-msg err"; msg.textContent = "Enter a valid email address."; inp.focus(); return; }
      inp.removeAttribute("aria-invalid"); go.disabled = true; msg.className = "cx-msg"; msg.textContent = "Sending...";
      callStrict("ev_waitlist_join", { p_app: CFG.app, p_event_id: t.event_id, p_ticket_type_id: t.id, p_email: v, p_name: null, p_qty: 1, p_consent_marketing: !!cb.checked }).then(function () {
        msg.className = "cx-msg good"; msg.textContent = "You are on the list. We will email you if tickets open up."; go.hidden = true; inp.disabled = true; cb.disabled = true;
      }, function (e) {
        go.disabled = false; msg.className = "cx-msg err";
        msg.textContent = e && e.server ? "We could not add you to the waitlist right now. Tickets may be available again, so please check the list." : "We could not reach the box office. Check your connection and try again.";
      });
    });
    wrapEl.appendChild(btn); wrapEl.appendChild(f); row.appendChild(wrapEl);
  }
  function loadAvailability() {
    return call("ev_availability", { p_app: CFG.app, p_event_id: null, p_channel: "web", p_codes: S.codes.slice() }).then(function (r) {
      if (!r || r.enabled !== true) return;
      S.avail = r; S.availOn = true; decorateAvailability();
    });
  }

  /* ---------- 2 access / presale code box ---------- */
  var fails = 0, lockUntil = 0;
  function buildCodeBox() {
    if ($("#cx-code")) return;
    style();
    var box = el("div", { id: "cx-code", "class": "cx-box" });
    var btn = el("button", { type: "button", "class": "cx-link", "aria-expanded": "false", "aria-controls": "cx-code-form" }, "Have a code?");
    var f = el("form", { id: "cx-code-form", novalidate: "novalidate", hidden: "hidden" });
    var row = el("div", { "class": "cx-row" }), fld = el("div", { "class": "field" });
    fld.appendChild(el("label", { "class": "f", "for": "cx-code-in" }, "Access or presale code"));
    var inp = el("input", { type: "text", id: "cx-code-in", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", maxlength: "64", "aria-describedby": "cx-code-msg" });
    fld.appendChild(inp); row.appendChild(fld);
    var go = el("button", { type: "submit", "class": "cx-btn" }, "Apply code"); row.appendChild(go);
    var msg = el("p", { id: "cx-code-msg", "class": "cx-msg", role: "status", "aria-live": "polite" });
    f.appendChild(row); f.appendChild(msg); box.appendChild(btn); box.appendChild(f);
    var hero = $("#v-shop .hero"); hero.parentNode.insertBefore(box, hero.nextSibling);
    btn.addEventListener("click", function () { var open = f.hidden; f.hidden = !open; btn.setAttribute("aria-expanded", open ? "true" : "false"); if (open) inp.focus(); });
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var code = inp.value.trim().toUpperCase().replace(/\s+/g, "");
      if (!code) { msg.className = "cx-msg err"; msg.textContent = "Type your code first."; inp.setAttribute("aria-invalid", "true"); inp.focus(); return; }
      if (Date.now() < lockUntil) { msg.className = "cx-msg err"; msg.textContent = "Please wait a few seconds before trying again."; return; }
      if (S.codes.indexOf(code) >= 0) { msg.className = "cx-msg"; msg.textContent = "That code is already applied."; return; }
      inp.removeAttribute("aria-invalid"); go.disabled = true; msg.className = "cx-msg"; msg.textContent = "Checking...";
      callStrict(FN.access, { p_app: CFG.app, p_code: code, p_event_id: null }).then(function (r) {
        go.disabled = false;
        if (!r || r.ok !== true) throw Object.assign(new Error("no"), { server: true });
        fails = 0; S.codes.push(code); var n = mergeUnlocked(r);
        msg.className = "cx-msg good"; msg.textContent = n > 0 ? "Code applied. " + n + (n === 1 ? " more ticket option is" : " more ticket options are") + " now available." : "Code applied. Your prices are updated where it applies.";
        inp.value = ""; loadAvailability(); loadPrices(); say(msg.textContent);
      }).catch(function (err) {
        go.disabled = false; inp.setAttribute("aria-invalid", "true");
        if (err && err.server) { fails++; if (fails >= 3) { lockUntil = Date.now() + 10000; } msg.textContent = "That code cannot be used for these tickets. Check the spelling, or contact us."; }
        else msg.textContent = "We could not check the code right now. Please try again.";
        msg.className = "cx-msg err";
      });
    });
  }
  function mergeUnlocked(r) {
    var n = 0, st = O.state, ids = (r.ticket_type_ids || []).slice();
    (r.types || []).forEach(function (t) {
      if (!t || !isUuid(t.id)) return;
      if (!st.types[t.id]) {
        var ev = null; st.events.forEach(function (e) { if (e.id === t.event_id) ev = e; });
        if (!ev) return;
        t.kind = t.kind || "ticket"; t.fee_cents = t.fee_cents || 0; t.allin_cents = (t.price_cents || 0) + t.fee_cents; t.event_id = ev.id; t._event = ev;
        ev.ticket_types.push(t); st.types[t.id] = t; n++;
      }
      ids.push(t.id);
    });
    ids.forEach(function (id) { var t = st.types[id]; if (t) { if (!t._cx_unlocked) { t._cx_unlocked = true; if (!(r.types || []).some(function (x) { return x && x.id === id; })) n++; } } });
    O.renderCatalog();
    return n;
  }

  /* ---------- 3 audience price choice ---------- */
  function loadPrices() {
    if (!S.cfg || !S.cfg.price_codes) return Promise.resolve();
    var email = ($("#b-email") && $("#b-email").value.trim().toLowerCase()) || "";
    var evs = {}; O.state.events.forEach(function (e) { if (e.id && isUuid(e.id)) evs[e.id] = 1; });
    return Promise.all(Object.keys(evs).map(function (id) {
      return call(FN.prices, { p_app: CFG.app, p_event_id: id, p_email: email || null, p_codes: S.codes.slice() });
    })).then(function (lists) {
      var by = {};
      lists.forEach(function (l) { var a = Array.isArray(l) ? l : (l && l.options) || []; a.forEach(function (o) { if (o && o.ticket_type_id) (by[o.ticket_type_id] = by[o.ticket_type_id] || []).push(o); }); });
      S.opts = by;
      Object.keys(S.choice).forEach(function (id) { var ok = (by[id] || []).some(function (o) { return o.price_code_id === S.choice[id] && o.eligible; }); if (!ok) setChoice(id, ""); });
      decoratePrices(); S.lastEmail = email;
    });
  }
  function priceText(t) { return (t.allin_cents ? money(t.allin_cents) : "Free") + (t.fee_cents ? " <small>incl. " + money(t.fee_cents) + " fee</small>" : "") + (t.tax_rate_bp ? " <small>+ tax</small>" : ""); }
  function setChoice(id, pcid) {
    var t = types()[id]; if (!t) return;
    if (t._cx_base == null) t._cx_base = { price: t.price_cents, allin: t.allin_cents };
    if (!pcid) { t.price_cents = t._cx_base.price; t.allin_cents = t._cx_base.allin; delete S.choice[id]; }
    else {
      var o = (S.opts[id] || []).filter(function (x) { return x.price_code_id === pcid; })[0]; if (!o) return;
      S.choice[id] = pcid; t.price_cents = o.price_cents; t.allin_cents = o.price_cents + (t.fee_cents || 0);
    }
    var pe = $('.tt[data-type="' + id + '"] .tt-price'); if (pe) pe.innerHTML = priceText(t);
    wrap();
  }
  function decoratePrices() {
    if (!S.cfg || !S.cfg.price_codes) return;
    $$(".tt[data-type]").forEach(function (row) {
      var id = row.getAttribute("data-type"), list = S.opts[id], t = types()[id]; if (!t || !list || !list.length) return;
      var old = $(".cx-aud", row); if (old) old.parentNode.removeChild(old);
      style(); row.classList.add("cx-x");
      var fs = el("fieldset", { "class": "cx-aud" }); fs.appendChild(el("legend", { "class": "sr" }, "Ticket price for " + t.name));
      var base = t._cx_base ? t._cx_base.price : t.price_cents, fee = t.fee_cents || 0;
      var mk = function (value, label, price, ok, why, checked, note) {
        var l = el("label"), r = el("input", { type: "radio", name: "cx-aud-" + id, value: value }); if (!ok) r.disabled = true; if (checked) r.checked = true;
        var s = el("span"); s.appendChild(document.createTextNode(label + " - " + (price + fee ? money(price + fee) : "Free")));
        if (!ok && why) s.appendChild(el("span", { "class": "why" }, why)); if (ok && note) s.appendChild(el("span", { "class": "why" }, note));
        l.appendChild(r); l.appendChild(s); fs.appendChild(l);
        r.addEventListener("change", function () { setChoice(id, value); O.refreshSteppers(); say(t.name + ": " + label + " price selected. Total " + money(O.cartTotal())); });
      };
      mk("", "Standard", base, true, "", !S.choice[id]);
      list.forEach(function (o) {
        var lim = o.min_qty > 1 || o.max_qty ? " (" + (o.min_qty > 1 ? "at least " + o.min_qty : "") + (o.min_qty > 1 && o.max_qty ? ", " : "") + (o.max_qty ? "up to " + o.max_qty + " per order" : "") + ")" : "";
        mk(o.price_code_id, String(o.label || o.audience || "Special price"), o.price_cents, !!o.eligible, o.reason ? String(o.reason) : "", S.choice[id] === o.price_code_id, (o.proof_note ? String(o.proof_note) : "") + lim);
      });
      $(".tt-info", row).appendChild(fs);
    });
  }

  /* ---------- 4 packages as one selectable item with its contents ---------- */
  function loadPackages() {
    if (!S.cfg || !S.cfg.packages) return Promise.resolve();
    return call(FN.packages, { p_app: CFG.app, p_event_id: null }).then(function (r) {
      var list = Array.isArray(r) ? r : (r && r.packages) || []; list = list.filter(function (p) { return p && isUuid(p.package_id) && p.bookable !== false && p.price_cents >= 0; });
      if (!list.length) return;
      var ev = { id: "cx-pkg", title: "Packages", description: "One price for a bundle. What is inside is listed under each package.", sold_in_app: true, ticket_types: [], starts_at: null };
      list.forEach(function (p) {
        var t = { id: "pkg:" + p.package_id, event_id: ev.id, _event: ev, name: String(p.name || "Package"), kind: "package", price_cents: p.price_cents | 0, fee_cents: p.fee_cents | 0, tax_rate_bp: 0,
          currency: "usd", per_order_max: p.max_per_order || 10, remaining: null, sales_open: true, sort: 0, description: "", _cx_pkg: p };
        t.allin_cents = t.price_cents + t.fee_cents; ev.ticket_types.push(t); O.state.types[t.id] = t;
      });
      S.packages = list; O.state.events.push(ev); O.renderCatalog();
    });
  }
  function decoratePackages() {
    $$('.tt[data-type^="pkg:"]').forEach(function (row) {
      var t = types()[row.getAttribute("data-type")], p = t && t._cx_pkg; if (!p) return;
      style(); row.classList.add("cx-x"); $$(".cx-contents", row).forEach(function (n) { n.remove(); });
      var ul = el("ul", { "class": "cx-contents", "aria-label": "Included in " + t.name });
      (p.lines || []).forEach(function (l) { ul.appendChild(el("li", {}, (l.qty || 1) + " x " + String(l.name || "Item") + (l.is_addon && !/add-on/i.test(String(l.name || "")) ? " (add-on)" : ""))); });
      if (p.savings_cents > 0) ul.appendChild(el("li", {}, "You save " + money(p.savings_cents) + " compared with buying these separately."));
      $(".tt-info", row).appendChild(ul);
    });
  }

  /* ---------- 5 deal messages and dependency errors ---------- */
  function cartSig() { return JSON.stringify([O.state.cart, S.choice, S.codes]); }
  function msgBox() {
    var b = $("#cx-deals"); if (b) return b;
    style(); b = el("div", { id: "cx-deals", "aria-live": "polite", "class": "cx-note", hidden: "hidden" });
    var cat = $("#catalog"); cat.parentNode.insertBefore(b, cat.nextSibling); return b;
  }
  function renderMsgs() {
    var lines = [], warn = S.depBad.length > 0;
    S.depBad.forEach(function (v) { lines.push(String(v.message || "A ticket in your order needs another ticket.")); });
    var d = S.deal;
    if (d && d.applied) d.applied.forEach(function (a) { var n = a.name || a.rule_name; if (n && a.discount_cents > 0) lines.push("Deal applied: " + n + ". You save " + money(a.discount_cents) + "."); });
    if (d && d.nudges) d.nudges.forEach(function (n) { if (n && n.message) lines.push(String(n.message)); });
    var b = $("#cx-deals"); if (!lines.length && !b) return;
    b = msgBox(); b.hidden = !lines.length; b.className = "cx-note" + (warn ? " warn" : ""); b.textContent = "";
    var ul = el("ul", { style: "margin:0;padding-left:18px" }); lines.forEach(function (l) { ul.appendChild(el("li", {}, l)); }); b.appendChild(ul);
  }
  var cartTimer = null;
  function onCart() {
    var sig = cartSig(); if (sig === S.sig) return; S.sig = sig;
    clearTimeout(cartTimer); cartTimer = setTimeout(runCart, 350);
  }
  function runCart() {
    var ids = realTypeIds();
    if (!ids.length) { var had = S.depBad.length || S.deal; S.depBad = []; S.deal = null; if (had) { renderMsgs(); O.refreshSteppers(); } renderReco([]); return; }
    var cart = ids.map(function (id) { var it = { ticket_type_id: id, qty: O.state.cart[id] }; if (S.choice[id]) it.price_code_id = S.choice[id]; return it; });
    var jobs = [];
    if (S.dep !== false) jobs.push(call("pp_dependency_check", { p_app: CFG.app, p_cart: cart }).then(function (r) {
      if (!r || r.enforce !== true) { if (r) S.dep = false; S.depBad = []; return; }
      S.dep = true; S.depBad = r.ok === false && Array.isArray(r.violations) ? r.violations : [];
    }));
    if (S.cfg && S.cfg.deals) jobs.push(call(FN.deals, { p_app: CFG.app, p_items: cart.map(function (c) { return { ticket_type_id: c.ticket_type_id, qty: c.qty }; }) }).then(function (r) { S.deal = r && !r.error ? r : null; }));
    if (S.reco !== false) jobs.push(call("misc_reco_public", { p_app: CFG.app, p_cart: cart.map(function (c) { return { ticket_type_id: c.ticket_type_id, qty: c.qty }; }) }).then(function (r) {
      if (!r || r.enabled !== true) { if (r) S.reco = false; renderReco([]); return; }
      S.reco = true; renderReco(r.items || []);
    }));
    var before = S.depBad.map(function (v) { return v.message; }).join("|");
    Promise.all(jobs).then(function () {
      renderMsgs(); var after = S.depBad.map(function (v) { return v.message; }).join("|");
      if (after !== before) { O.refreshSteppers(); if (after) say(S.depBad[0].message || "Add the required ticket to continue."); }
      if ($("#v-details") && !$("#v-details").hidden) updateSummary();
    });
  }
  function dependencyProblem() { return S.depBad.length ? String(S.depBad[0].message || "Add the required ticket to continue") : null; }

  /* ---------- 9 recommendations ---------- */
  function renderReco(items) {
    var box = $("#cx-reco");
    items = (items || []).filter(function (i) { return i && types()[i.ticket_type_id] && !O.state.cart[i.ticket_type_id]; }).slice(0, 3);
    if (!items.length) { if (box) box.hidden = true; return; }
    style();
    if (!box) { box = el("section", { id: "cx-reco", "class": "cx-box cx-reco", "aria-labelledby": "cx-reco-h" }); var cat = $("#catalog"); cat.parentNode.insertBefore(box, ($("#cx-deals") || cat).nextSibling); }
    box.hidden = false; box.textContent = "";
    box.appendChild(el("h2", { id: "cx-reco-h" }, "You might also like"));
    var ul = el("ul");
    items.forEach(function (i) {
      var t = types()[i.ticket_type_id], li = el("li"), tx = el("div", { "class": "t" });
      tx.appendChild(el("b", {}, i.headline ? String(i.headline) : t.name));
      var sub = el("small", {}, (i.headline ? t.name + ". " : "") + (i.message ? String(i.message) + " " : "") + (t.allin_cents ? money(t.allin_cents) + " with fees" : "No charge")); tx.appendChild(sub);
      var b = el("button", { type: "button", "class": "cx-btn ghost" }, "Add to order"); b.setAttribute("aria-label", "Add " + t.name + " to your order");
      b.addEventListener("click", function () { O.changeQty(i.ticket_type_id, 1); });
      li.appendChild(tx); li.appendChild(b); ul.appendChild(li);
    });
    box.appendChild(ul);
  }

  /* ---------- 6 donation + 7 gift card + summary (details step) ---------- */
  function parseDollars(v) { v = String(v || "").replace(/[$,\s]/g, ""); if (!/^\d{1,7}(\.\d{1,2})?$/.test(v)) return NaN; return Math.round(parseFloat(v) * 100); }
  function baseTotal() { return O.estimate().total_cents; }
  function dealDiscount() { return S.deal && S.deal.discount_cents > 0 ? S.deal.discount_cents | 0 : 0; }
  function donationNow(afterDeals) {
    if (!S.cfg || !S.cfg.donations || !S.don.opts) return 0;
    if (S.don.roundUp && !(S.don.cents > 0)) return S.don.opts.round_up_cents > 0 ? S.don.opts.round_up_cents : 0;
    return S.don.invalid ? 0 : S.don.cents;
  }
  function giftApplied(total) {
    if (!S.cfg || !S.cfg.gift_cards || !S.gift.code || !(S.gift.balance > 0)) return 0;
    var cap = total; if (S.cfg.gift_full_cover === false) cap = Math.max(0, total - 50);   // below the card processor's minimum charge: leave 50 cents until full cover is switched on
    return Math.max(0, Math.min(S.gift.balance, cap));
  }
  function renderExtras(rebuild) {
    var det = $("#details"); if (!det) return;
    var any = S.cfg && (S.cfg.donations || S.cfg.gift_cards);
    var panel = $("#cx-extras");
    if (panel && rebuild) { panel.parentNode.removeChild(panel); panel = null; }
    if (any && !panel) {
      style(); panel = el("div", { id: "cx-extras", "class": "panel" });
      var sum = $("#est").closest(".panel"); det.insertBefore(panel, sum);
      buildDonation(panel); buildGift(panel);
    }
    updateSummary();
  }
  function buildDonation(panel) {
    if (!S.cfg.donations) return;
    var sec = el("div", { id: "cx-don", hidden: "hidden" }); panel.appendChild(sec);
    var evId = cartEventId(), sub = baseTotal();
    call(FN.donation, { p_app: CFG.app, p_event_id: evId, p_subtotal_cents: sub }).then(function (o) {
      if (!o || o.enabled !== true) { S.don.opts = null; return; }
      S.don.opts = o; sec.hidden = false; sec.textContent = "";
      var fs = el("fieldset", { "class": "cx-box", style: "border:1px solid var(--line)" });
      fs.appendChild(el("legend", {}, String(o.headline || "Add a donation")));
      if (o.body) fs.appendChild(el("p", { "class": "cx-msg" }, String(o.body)));
      var pills = el("div", { "class": "cx-pills" });
      var mk = function (val, label, id) { var l = el("label"); var r = el("input", { type: "radio", name: "cx-don", value: String(val), id: id }); l.appendChild(r); l.appendChild(document.createTextNode(label)); pills.appendChild(l); return r; };
      var none = mk(0, "No donation", "cx-don-0"); none.checked = !(S.don.cents > 0 || S.don.roundUp);
      (o.presets_cents || []).forEach(function (c, i) { var r = mk(c, money(c), "cx-don-p" + i); r.checked = S.don.cents === c && !S.don.roundUp; });
      var other = null;
      if (o.allow_custom !== false) other = mk("other", "Other amount", "cx-don-o");
      var isPreset = (o.presets_cents || []).indexOf(S.don.cents) >= 0;
      fs.appendChild(pills);
      var cwrap = el("div", { "class": "field", hidden: "hidden", style: "margin-top:8px" });
      cwrap.appendChild(el("label", { "class": "f", "for": "cx-don-amt" }, "Donation amount in US dollars (" + money(o.min_cents) + " to " + money(o.max_cents) + ")"));
      var amt = el("input", { type: "text", id: "cx-don-amt", inputmode: "decimal", autocomplete: "off", "aria-describedby": "cx-don-msg" }); cwrap.appendChild(amt); fs.appendChild(cwrap);
      if (other && S.don.cents > 0 && !isPreset && !S.don.roundUp) { none.checked = false; other.checked = true; amt.value = (S.don.cents / 100).toFixed(2); }
      var rup = null;
      if (o.round_up_cents > 0) {
        var rl = el("label", { "class": "cx-check", "for": "cx-don-ru" }); rup = el("input", { type: "checkbox", id: "cx-don-ru" });    // never pre-ticked
        rl.appendChild(rup); rl.appendChild(el("span", {}, "Round my order up by " + money(o.round_up_cents) + " as a donation")); fs.appendChild(rl);
      }
      var msg = el("p", { id: "cx-don-msg", "class": "cx-msg", role: "status", "aria-live": "polite" }); fs.appendChild(msg);
      sec.appendChild(fs);
      var apply = function () {
        var sel = $$('input[name="cx-don"]', fs).filter(function (x) { return x.checked; })[0], v = sel ? sel.value : "0";
        S.don.invalid = false; msg.textContent = ""; msg.className = "cx-msg"; amt.removeAttribute("aria-invalid");
        cwrap.hidden = v !== "other";
        if (v === "other") {
          var c = parseDollars(amt.value);
          if (amt.value.trim() === "") { S.don.cents = 0; S.don.invalid = true; }
          else if (isNaN(c)) { S.don.invalid = true; msg.textContent = "Enter an amount like 25 or 25.50."; }
          else if (c < o.min_cents) { S.don.invalid = true; msg.textContent = "The smallest donation is " + money(o.min_cents) + "."; }
          else if (c > o.max_cents) { S.don.invalid = true; msg.textContent = "The largest donation is " + money(o.max_cents) + "."; }
          else S.don.cents = c;
          if (S.don.invalid && msg.textContent) { msg.className = "cx-msg err"; setTimeout(function () { amt.setAttribute("aria-invalid", "true"); }, 0); }   // after order.js's page-wide input listener, which clears aria-invalid while typing
        } else S.don.cents = parseInt(v, 10) || 0;
        if (S.don.cents > 0 || S.don.roundUp) wrap();
        updateSummary();
      };
      fs.addEventListener("change", function (e) {
        if (e.target === rup) { S.don.roundUp = rup.checked; if (rup.checked) { none.checked = true; S.don.cents = 0; cwrap.hidden = true; } }
        else if (rup && rup.checked && e.target.name === "cx-don" && e.target.value !== "0") { rup.checked = false; S.don.roundUp = false; }
        apply();
      });
      amt.addEventListener("input", apply);
      apply();
    });
  }
  function buildGift(panel) {
    if (!S.cfg.gift_cards) return;
    var sec = el("fieldset", { id: "cx-gift", "class": "cx-box", style: "border:1px solid var(--line);margin-top:12px" }); panel.appendChild(sec);
    sec.appendChild(el("legend", {}, "Gift card"));
    var row = el("div", { "class": "cx-row" }), fld = el("div", { "class": "field" });
    fld.appendChild(el("label", { "class": "f", "for": "cx-gift-in" }, "Gift card code (optional)"));
    var inp = el("input", { type: "text", id: "cx-gift-in", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", maxlength: "40", "aria-describedby": "cx-gift-msg" });
    fld.appendChild(inp); row.appendChild(fld);
    var go = el("button", { type: "button", "class": "cx-btn" }, "Apply gift card"), rm = el("button", { type: "button", "class": "cx-btn ghost", hidden: "hidden" }, "Remove");
    row.appendChild(go); row.appendChild(rm); sec.appendChild(row);
    var msg = el("p", { id: "cx-gift-msg", "class": "cx-msg", role: "status", "aria-live": "polite" }); sec.appendChild(msg);
    if (S.gift.code) { rm.hidden = false; inp.placeholder = "Card applied"; msg.className = "cx-msg good"; msg.textContent = "Gift card applied."; }
    if (S.cfg.gift_full_cover === false) sec.appendChild(el("p", { "class": "cx-msg" }, "A gift card that covers the whole order is coming soon. For now it can pay part of the total and the rest goes on your card."));
    go.addEventListener("click", function () {
      var code = inp.value.trim().toUpperCase().replace(/[\s]+/g, ""); inp.removeAttribute("aria-invalid");
      if (!code) { msg.className = "cx-msg err"; msg.textContent = "Type your gift card code first."; inp.setAttribute("aria-invalid", "true"); inp.focus(); return; }
      go.disabled = true; msg.className = "cx-msg"; msg.textContent = "Checking...";
      callStrict(FN.gift, { p_app: CFG.app, p_code: code }).then(function (r) {
        go.disabled = false;
        if (!r || r.ok !== true || !(r.balance_cents > 0)) throw Object.assign(new Error("no"), { server: true });
        S.gift.code = code; S.gift.balance = r.balance_cents | 0; wrap(); rm.hidden = false; inp.value = ""; inp.placeholder = "Card applied";
        msg.className = "cx-msg good"; updateSummary(); say(msg.textContent);
      }).catch(function (err) {
        go.disabled = false; inp.setAttribute("aria-invalid", "true"); msg.className = "cx-msg err";
        msg.textContent = err && err.server ? "That gift card could not be used. Check the code, or contact us." : "We could not check the gift card right now. Please try again.";
      });
    });
    rm.addEventListener("click", function () { S.gift = { code: "", balance: 0, applied: 0 }; rm.hidden = true; inp.placeholder = ""; msg.className = "cx-msg"; msg.textContent = "Gift card removed."; updateSummary(); inp.focus(); });
  }
  function updateSummary() {
    var tb = $("#est tbody"); if (!tb) return;
    $$("tr[data-cx]", tb).forEach(function (r) { r.parentNode.removeChild(r); });
    var btn = $("#go-pay"); if (btn && btn.getAttribute("data-cx-label")) { btn.textContent = btn.getAttribute("data-cx-label"); btn.removeAttribute("data-cx-label"); }
    var est = O.estimate(), tot = $("tr.tot", tb), rows = [], total = est.total_cents;
    var dd = S.cfg && S.cfg.deals ? dealDiscount() : 0;
    if (dd > 0) { rows.push(["Deal discount", "−" + money(dd)]); total -= dd; }
    var don = donationNow(); if (don > 0) { rows.push(["Donation", money(don)]); total += don; }
    var g = giftApplied(total); S.gift.applied = g;
    if (g > 0) { rows.push(["Gift card (balance " + money(S.gift.balance) + ")", "−" + money(g)]); total -= g; }
    if (!rows.length) return;
    rows.forEach(function (r) { var tr = el("tr", { "data-cx": "1" }); tr.appendChild(el("td", {}, r[0])); tr.appendChild(el("td", {}, r[1])); tb.insertBefore(tr, tot); });
    var fin = el("tr", { "data-cx": "1", "class": "tot-cx" });
    fin.appendChild(el("td", {}, total <= 0 ? "Covered by gift card" : g > 0 ? "Left to pay by card" : "Estimated total with extras"));
    fin.appendChild(el("td", {}, money(Math.max(0, total))));
    tb.appendChild(fin);
    if (total <= 0 && btn) { btn.setAttribute("data-cx-label", btn.textContent); btn.textContent = "Place order"; }
  }
  function guardSubmit(e) {
    if (S.cfg && S.cfg.donations && S.don.invalid) {
      e.preventDefault(); e.stopImmediatePropagation();
      var amt = $("#cx-don-amt"); var err = $("#det-err"); err.textContent = "Please fix the donation amount, or choose No donation."; err.hidden = false; if (amt && !amt.closest("[hidden]")) amt.focus();
    }
  }

  /* ---------- 8 waiting room ---------- */
  function waitView() {
    var v = $("#v-wait"); if (v) return v;
    style();
    v = el("section", { id: "v-wait", "aria-labelledby": "wait-h" });
    var hero = el("div", { "class": "hero" }); hero.appendChild(el("h1", { id: "wait-h", tabindex: "-1" }, "You are in line")); hero.appendChild(el("p", { id: "wait-sub" }, "Keep this page open. We will take you to checkout when it is your turn."));
    var p = el("div", { "class": "panel" });
    var pl = el("p", {}, "Your place in line"); p.appendChild(pl);
    p.appendChild(el("div", { "class": "cx-pos", id: "cx-pos" }, "-"));
    p.appendChild(el("p", { id: "cx-eta" }, ""));
    p.appendChild(el("p", { id: "cx-wait-note", "class": "cx-msg" }, ""));
    p.appendChild(el("div", { "class": "sr", role: "status", "aria-live": "polite", id: "cx-wait-live" }));
    var lv = el("button", { type: "button", "class": "cx-btn ghost", id: "cx-leave" }, "Leave the line"); p.appendChild(lv);
    v.appendChild(hero); v.appendChild(p);
    var foot = $("main footer"); foot.parentNode.insertBefore(v, foot);
    lv.addEventListener("click", function () { if (S.queue.handle) S.queue.handle.leave(); endWaiting(); O.show("shop"); });
    return v;
  }
  var lastAnnounce = 0, lastPos = null;
  function waitUpdate(i) {
    var v = waitView(); v.hidden = false;
    ["shop", "details", "done", "lookup"].forEach(function (n) { var s = $("#v-" + n); if (s) s.hidden = true; }); $("#cartbar").hidden = true;
    var live = $("#cx-wait-live");
    if (i.state === "waiting") {
      $("#cx-pos").textContent = String(i.position); $("#cx-eta").textContent = i.etaText ? "Estimated wait: " + i.etaText + "." : "";
      $("#cx-wait-note").textContent = i.message || "";
      var now = Date.now();
      if (lastPos !== i.position && (now - lastAnnounce > 20000 || lastPos == null)) { live.textContent = ""; setTimeout(function () { live.textContent = "Your place in line is " + i.position + (i.etaText ? ". Estimated wait " + i.etaText + "." : "."); }, 30); lastAnnounce = now; }
      lastPos = i.position;
      if (!v.getAttribute("data-focused")) { v.setAttribute("data-focused", "1"); $("#wait-h").focus(); }
    } else if (i.state === "notice") {
      $("#wait-h").textContent = i.title || "One moment"; $("#cx-wait-note").textContent = i.text || ""; $("#wait-sub").textContent = i.sub || "Keep this page open.";
      live.textContent = ""; setTimeout(function () { live.textContent = (i.title || "") + ". " + (i.text || ""); }, 30);
    }
  }
  function endWaiting() { var v = $("#v-wait"); if (v && v.parentNode) v.parentNode.removeChild(v); lastPos = null; lastAnnounce = 0; }
  function proceed() { O.renderDetails(); O.show("details"); }
  function checkoutGate(e) {
    if (S.queue.token || !window.AudrainQueue) return;
    var evId = cartEventId(); if (!evId || S.queue.off[evId]) return;
    e.stopImmediatePropagation(); e.preventDefault();
    if (S.queue.busy) return; S.queue.busy = true;
    var shown = false;
    window.AudrainQueue.gate({ app: CFG.app, eventId: evId, silent: true, rpc: function (sc, fn, args) { return schema(sc).rpc(fn, args); },
      onHandle: function (h) { S.queue.handle = h; },
      onUpdate: function (i) { if (i.state === "admitted") return; shown = true; waitUpdate(i); },
      onExpire: function () { S.queue.token = null; wrap(); expired(); } }).then(function (g) {
      S.queue.busy = false;
      if (!g.enabled) { S.queue.off[evId] = true; endWaiting(); if (shown) O.show("shop"); proceed(); return; }
      S.queue.token = g.token; S.queue.expires = Date.now() + (g.secondsLeft || 0) * 1000; wrap(); endWaiting(); proceed(); timerBanner();
    }, function () { S.queue.busy = false; S.queue.off[evId] = true; endWaiting(); O.show("shop"); proceed(); });
  }
  function timerBanner() {
    var d = $("#v-details .hero"); if (!d || !S.queue.expires) return;
    var b = $("#cx-timer"); if (!b) { b = el("p", { id: "cx-timer", "class": "cx-timer", role: "timer" }); d.appendChild(b); }
    clearInterval(S.queue.timer);
    var tick = function () { var s = Math.max(0, Math.round((S.queue.expires - Date.now()) / 1000)); b.textContent = "Your turn. Please finish checking out within " + Math.ceil(s / 60) + (Math.ceil(s / 60) === 1 ? " minute." : " minutes."); if (s === 60) say("One minute left to check out."); };
    tick(); S.queue.timer = setInterval(tick, 15000);
  }
  function expired() {
    clearInterval(S.queue.timer); var b = $("#cx-timer"); if (b) b.parentNode.removeChild(b);
    O.show("shop"); say("Your time to check out ended. Join the line again to continue.");
    var n = el("p", { "class": "notice err", role: "alert" }, "Your time to check out ended. Select Checkout to join the line again."); var h = $("#v-shop .hero"); h.appendChild(n); setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 15000);
  }

  /* ---------- hooks from order.js ---------- */
  window.AudrainOrderHooks = {
    catalog: function () { hideGated(); decorateAvailability(); decoratePrices(); decoratePackages(); },
    cart: function () { onCart(); },
    problem: function () { return dependencyProblem(); },
    details: function () { renderExtras(true); },
    ordered: function () { S.don = { opts: null, cents: 0, roundUp: false, invalid: false }; S.gift = { code: "", balance: 0, applied: 0 }; S.queue.token = null; clearInterval(S.queue.timer);
      var p = $("#cx-extras"); if (p && p.parentNode) p.parentNode.removeChild(p); Object.keys(S.choice).forEach(function (id) { setChoice(id, ""); }); }
  };

  /* ---------- boot ---------- */
  function start() {
    $("#cart-go").addEventListener("click", checkoutGate, true);
    $("#details").addEventListener("submit", guardSubmit, true);
    var em = $("#b-email"); if (em) em.addEventListener("change", function () { var v = em.value.trim().toLowerCase(); if (S.cfg && S.cfg.price_codes && v !== S.lastEmail && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) loadPrices().then(function () { O.refreshSteppers(); updateSummary(); }); });
    loadAvailability();
    call(FN.config, { p_app: CFG.app, p_event_id: null }).then(function (c) {
      if (c && typeof c.waitlist_consent_text === "string" && c.waitlist_consent_text) S.consentText = c.waitlist_consent_text;   // brand wording from the settings (ev_availability does not return it)
      if (!c || c.enabled !== true) return;
      S.cfg = c; wrap(); hideGated();
      if (c.access_codes) buildCodeBox();
      loadPackages().then(function () { return loadPrices(); }).then(function () { decoratePackages(); });
      S.sig = ""; onCart();
    });
    onCart();
  }
  (function waitLoaded(n) { if (O.state.loaded) return start(); if (n > 300) return; setTimeout(function () { waitLoaded(n + 1); }, 100); })(0);
  window.AudrainCheckoutUI = { state: S, decorate: decorate };   // test hook
})();
