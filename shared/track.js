/* Audrain first-party attribution and events. Contract: audrain-apps/docs/2027-BUILD-CONTRACT.md.
   - First-party visitor id (localStorage) + session id (30-minute idle window, sessionStorage).
   - On landing: UTMs and click ids (fbclid, gclid, gbraid, wbraid, ttclid, msclkid) kept as first touch
     and last touch; Meta _fbp / _fbc first-party cookies (fb.1.<ms>.<value>).
   - AudrainTrack.event(name, data) -> analytics.track RPC with an event_id; the same event_id goes to any
     pixel loaded through loadPixels() so the conversions relay and the pixel de-duplicate.
   - AudrainTrack.attribution() is what checkout passes into tix.create_order.
   - Consent is OPT-IN (changed 2026-11-27, Michael: "we always want them opting in"): nothing is stored, recorded or loaded
     (no first-party id or analytics event, no Meta / Google / TikTok script) until the visitor presses Accept on the consent banner.
     Decline, the browser's Global Privacy Control, Do Not Track and ?internal=1 all mean "no". Undecided means "no". The choice is
     remembered per browser (aud_consent) and can be changed from the "Your privacy choices" link (AudrainTrack.openChoices()).
     UTM and click ids seen before the choice are held in memory only and saved only if the visitor accepts.
     No third-party script loads unless loadPixels() is called with ids.
   Storage can throw (private mode, blocked site data): every read and write is wrapped. */
(function () {
  "use strict";
  var K = { vid: "aud_vid", attr: "aud_attr", consent: "aud_consent", sid: "aud_sid", internal: "aud_internal", testctx: "aud_test_ctx" };
  var UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id"];
  var CLICK = ["fbclid", "gclid", "gbraid", "wbraid", "ttclid", "msclkid"];
  var SESSION_IDLE_MS = 30 * 60 * 1000;
  var cfg = { supabase: null, app: "concours", source: "web" };
  var queue = [];
  var pixels = { meta: false, ga: false, tiktok: false };
  /* Config-driven pixels (2026-11-24, tracking hub). OFF unless configure({pixels:true}) is called AND the database flag
     tix.tracking_settings.client_enabled is true. state: idle -> pending -> on | off. Only ids are ever held here. */
  var pxCfg = { state: "idle", cfg: null, queue: [], fired: [], custom: [], promise: null, suppressed: false, extra: [], noted: {} };
  var SLOT_HOSTS = ["connect.facebook.net", "www.googletagmanager.com", "www.google-analytics.com", "analytics.tiktok.com", "snap.licdn.com",
    "s.pinimg.com", "static.ads-twitter.com", "bat.bing.com", "sc-static.net", "www.clarity.ms", "www.redditstatic.com", "cdn.segment.com"];
  var ID_RE = { meta: /^[0-9]{8,20}$/, ga4: /^G-[A-Z0-9]{6,12}$/, ads: /^AW-[0-9]{6,15}$/, label: /^[A-Za-z0-9_-]{6,40}$/, tiktok: /^[A-Z0-9]{10,32}$/ };

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function ssGet(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function ssSet(k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} }
  function jget(k) { try { return JSON.parse(lsGet(k) || "null"); } catch (e) { return null; } }
  function uuid() {
    try { if (crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
    var b = new Uint8Array(16); crypto.getRandomValues(b); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join("");
    return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
  }
  function getCookie(n) {
    try { var m = document.cookie.match(new RegExp("(?:^|; )" + n + "=([^;]*)")); return m ? decodeURIComponent(m[1]) : null; } catch (e) { return null; }
  }
  function setCookie(n, v, days) {
    try {
      var secure = location.protocol === "https:" ? "; Secure" : "";
      document.cookie = n + "=" + encodeURIComponent(v) + "; Max-Age=" + days * 86400 + "; Path=/; SameSite=Lax" + secure;
    } catch (e) {}
  }

  /* ---------- consent ---------- */
  /* 'granted' only after an explicit Accept. 'denied' = Decline, GPC, DNT or an internal browser. 'undecided' = the banner has not been answered yet (treated as no). */
  function consentStatus() {
    if (lsGet(K.internal) === "1") return "denied";   // internal / team browser (?internal=1): nothing recorded, no pixels
    if (gpc() || dnt()) return "denied";              // browser signals always mean decline (stricter than the law requires)
    var c = lsGet(K.consent);
    return c === "granted" ? "granted" : (c === "denied" ? "denied" : "undecided");
  }
  function consented() { return consentStatus() === "granted"; }
  function gpc() { try { return navigator.globalPrivacyControl === true; } catch (e) { return false; } }
  function dnt() { try { return navigator.doNotTrack === "1" || window.doNotTrack === "1" || navigator.msDoNotTrack === "1"; } catch (e) { return false; } }
  function pixelConsent() { return consented(); }
  var listeners = [];
  function notify() { listeners.slice().forEach(function (f) { try { f(consentStatus()); } catch (e) {} }); }
  function pageName() { return /\/order\//.test(location.pathname) ? "order" : "app"; }
  function setConsent(granted) {
    if (granted && (gpc() || dnt() || lsGet(K.internal) === "1")) granted = false;   // a browser signal or an internal browser can never be turned into a yes
    lsSet(K.consent, granted ? "granted" : "denied");
    if (!granted) {
      setCookie("_fbp", "", 0); setCookie("_fbc", "", 0); setCookie("_ttp", "", 0); setCookie("_gcl_au", "", 0);
      try { document.cookie.split("; ").forEach(function (c) { var n = c.split("=")[0]; if (/^_ga(_|$)/.test(n)) setCookie(n, "", 0); }); } catch (e) {}
      try { localStorage.removeItem(K.vid); localStorage.removeItem(K.attr); sessionStorage.removeItem(K.sid); } catch (e) {}
      pxCfg.queue = [];
      /* Best effort for scripts already running on this page; a reload unloads them completely. */
      try { if (window.fbq && pixels.meta) window.fbq("consent", "revoke"); } catch (e) {}
      try { if (window.gtag && pixels.ga) window.gtag("consent", "update", { ad_storage: "denied", analytics_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" }); } catch (e) {}
      try { if (window.ttq && pixels.tiktok && window.ttq.disableCookie) window.ttq.disableCookie(); } catch (e) {}
    } else {
      capture();
      /* Start the configured pixels now (they were skipped while undecided) and replay this page view, so the first events carry the same ids on every channel. */
      if (cfg.pixels && cfg.supabase && (pxCfg.state === "off" || pxCfg.state === "idle")) { pxCfg.promise = null; pxCfg.state = "idle"; loadConfig(); }
      event("page_view", { props: { page: pageName(), after_consent: true } });
    }
    notify();
  }

  /* ---------- ids ---------- */
  var memVid = null;
  function visitorId() {
    var v = lsGet(K.vid);
    if (!v) { v = memVid || uuid(); memVid = v; lsSet(K.vid, v); }
    return v;
  }
  var memSid = null;
  function sessionId() {
    var now = Date.now(), raw = ssGet(K.sid), s = null;
    try { s = JSON.parse(raw || "null"); } catch (e) {}
    if (!s && memSid) s = memSid;
    if (!s || now - s.at > SESSION_IDLE_MS) s = { id: uuid(), at: now, start: now };
    s.at = now; memSid = s; ssSet(K.sid, JSON.stringify(s));
    return s.id;
  }

  /* ---------- landing capture ---------- */
  var memAttr = null;
  function capture() {
    var q;
    try { q = new URLSearchParams(location.search); } catch (e) { return; }
    /* ?internal=1 marks this browser as team traffic (kept out of analytics and every pixel); ?internal=0 clears it. */
    if (q.get("internal") === "1") lsSet(K.internal, "1"); else if (q.get("internal") === "0") { try { localStorage.removeItem(K.internal); } catch (e) {} }
    var touch = {}, any = false;
    UTM.concat(CLICK).forEach(function (k) { var v = q.get(k); if (v) { touch[k] = v.slice(0, 500); any = true; } });
    var ref = "";
    try { ref = document.referrer && new URL(document.referrer).origin !== location.origin ? document.referrer : ""; } catch (e) {}
    if (ref) { touch.referrer = ref.slice(0, 500); any = true; }
    var attr = jget(K.attr) || memAttr || {};
    if (any) {
      touch.at = new Date().toISOString();
      touch.landing = (location.origin + location.pathname).slice(0, 300);
      if (!attr.first) attr.first = touch;
      attr.last = touch;
    }
    memAttr = attr;
    if (!consented()) return;
    lsSet(K.attr, JSON.stringify(attr));
    visitorId();
    /* Meta cookies: _fbp = fb.1.<ms>.<random>; _fbc = fb.1.<ms>.<fbclid> (only when an fbclid lands). */
    if (!getCookie("_fbp")) setCookie("_fbp", "fb.1." + Date.now() + "." + Math.floor(1e9 + Math.random() * 9e9), 90);
    var fbclid = q.get("fbclid");
    if (fbclid) {
      var cur = getCookie("_fbc");
      if (!cur || cur.split(".").slice(3).join(".") !== fbclid) setCookie("_fbc", "fb.1." + Date.now() + "." + fbclid, 90);
    }
  }

  function clickIds() {
    var a = jget(K.attr) || memAttr || {}, last = a.last || {}, first = a.first || {}, out = {};
    CLICK.forEach(function (k) { var v = last[k] || first[k]; if (v) out[k] = v; });
    var fbp = getCookie("_fbp"), fbc = getCookie("_fbc");
    if (fbp) out.fbp = fbp;
    if (fbc) out.fbc = fbc;
    return out;
  }
  function utms() {
    var a = jget(K.attr) || memAttr || {}, last = a.last || {}, out = {};
    UTM.forEach(function (k) { if (last[k]) out[k] = last[k]; });
    return out;
  }

  /* What tix.create_order stores in orders.attribution. */
  function attribution() {
    if (!consented()) return { consent: false, source: cfg.source };
    var a = jget(K.attr) || memAttr || {};
    return {
      consent: true, source: cfg.source, visitor_id: visitorId(), session_id: sessionId(),
      utm: utms(), click: clickIds(), first: a.first || null, last: a.last || null,
      page: (location.origin + location.pathname).slice(0, 300)
    };
  }

  /* ---------- events ---------- */
  var PIXEL_NAMES = {
    page_view: { meta: "PageView", ga: "page_view", tt: "Pageview" },
    view_content: { meta: "ViewContent", ga: "view_item", tt: "ViewContent" },
    add_to_cart: { meta: "AddToCart", ga: "add_to_cart", tt: "AddToCart" },
    initiate_checkout: { meta: "InitiateCheckout", ga: "begin_checkout", tt: "InitiateCheckout" },
    purchase: { meta: "Purchase", ga: "purchase", tt: "CompletePayment" }
  };
  function firePixels(name, data, eventId) {
    var m = PIXEL_NAMES[name]; if (!m) return;
    /* A test (demo) event is in this visitor's cart: no pixel ever fires for this session. */
    if (pxCfg.suppressed || ssGet(K.testctx) === "1") return;
    /* Config still loading: hold the event (same id) and replay it once the pixels exist; dropped if they never load. */
    if (pxCfg.state === "pending") { if (pxCfg.queue.length < 50) pxCfg.queue.push([name, data, eventId]); return; }
    var value = data.value_cents != null ? data.value_cents / 100 : undefined, currency = (data.currency || "usd").toUpperCase();
    var tt = data.props && data.props.ticket_type_id ? String(data.props.ticket_type_id).slice(0, 64) : null;
    var mp = value != null ? { value: value, currency: currency } : {};
    if (tt) { mp.content_ids = [tt]; mp.content_type = "product"; }
    var any = false;
    try { if (pixels.meta && window.fbq) { window.fbq("track", m.meta, mp, { eventID: eventId }); any = true; } } catch (e) {}
    try {
      if (pixels.ga && window.gtag) {
        var gp = { value: value, currency: currency, transaction_id: data.order_id, event_id: eventId };
        if (tt) gp.items = [{ item_id: tt, quantity: 1 }];
        window.gtag("event", m.ga, gp); any = true;
        var c = pxCfg.cfg;
        if (name === "purchase" && c && c.google_ads_id && c.google_ads_purchase_label && ID_RE.ads.test(c.google_ads_id) && ID_RE.label.test(c.google_ads_purchase_label)) {
          window.gtag("event", "conversion", { send_to: c.google_ads_id + "/" + c.google_ads_purchase_label, value: value, currency: currency, transaction_id: data.order_id });
        }
      }
    } catch (e) {}
    try { if (pixels.tiktok && window.ttq) { window.ttq.track(m.tt, value != null ? { value: value, currency: currency } : {}, { event_id: eventId }); any = true; } } catch (e) {}
    if (any) { pxCfg.fired.push({ name: name, event_id: eventId }); if (pxCfg.fired.length > 50) pxCfg.fired.shift(); }
  }
  function send(p) {
    if (!cfg.supabase) { queue.push(p); return Promise.resolve(false); }
    try {
      return Promise.resolve(cfg.supabase.schema("analytics").rpc("track", { p_event: p }))
        .then(function (r) { return !(r && r.error); }, function () { return false; });
    } catch (e) { return Promise.resolve(false); }
  }
  /* event(name, {value_cents, currency, order_id, serial, event_id, ...}) -> event_id (string) or null when
     opted out. Browser can only record page_view, view_content, add_to_cart, initiate_checkout (server
     whitelist); purchase is written by the server and only mirrored to pixels via purchase(). */
  function event(name, data) {
    data = data || {};
    if (!consented()) return null;
    var id = data.event_id || (name + ":" + uuid());
    /* analytics.track stores browser ids as "web:<id>" and the relay sends that id, so the pixel must use it too
       or Meta / TikTok cannot de-duplicate. Server ids (purchase:<order_id>) are never prefixed. */
    if (name !== "purchase" && id.indexOf("web:") !== 0) id = "web:" + id;
    var click = clickIds(), url = (location.href || "").slice(0, 500);
    click.url = url;   // the relay reads click.url for event_source_url
    var p = {
      event_id: id, name: name, app: cfg.app, source: cfg.source, at: new Date().toISOString(),
      visitor_id: visitorId(), session_id: sessionId(), utm: utms(), click: click, consent: true,
      value_cents: data.value_cents != null ? Math.round(data.value_cents) : null, currency: data.currency || "usd",
      order_id: data.order_id || null, serial: data.serial || null,
      props: data.props || null, url: url
    };
    if (name !== "purchase") send(p);
    firePixels(name, data, id);
    return id;
  }
  /* Browser mirror of the server's purchase event: same event_id ('purchase:'||order_id) for dedup. */
  function purchase(orderId, valueCents, currency) {
    return event("purchase", { event_id: "purchase:" + orderId, order_id: orderId, value_cents: valueCents, currency: currency });
  }

  function addScript(src) { var s = document.createElement("script"); s.async = true; s.src = src; document.head.appendChild(s); }
  /* Third-party pixels load only when called with ids and consent is in place. */
  function loadPixels(ids) {
    ids = ids || {};
    if (!pixelConsent()) return false;
    if (ids.metaPixelId && !pixels.meta) {
      var f = window.fbq = window.fbq || function () { f.callMethod ? f.callMethod.apply(f, arguments) : f.queue.push(arguments); };
      if (!window._fbq) window._fbq = f;
      f.push = f; f.loaded = true; f.version = "2.0"; f.queue = f.queue || [];
      addScript("https://connect.facebook.net/en_US/fbevents.js");
      window.fbq("init", String(ids.metaPixelId));
      pixels.meta = true;
    }
    if ((ids.gaId || ids.googleAdsId) && !pixels.ga) {
      window.dataLayer = window.dataLayer || [];
      window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
      addScript("https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(ids.gaId || ids.googleAdsId));
      window.gtag("js", new Date());
      if (ids.gaId) window.gtag("config", String(ids.gaId), { send_page_view: false });
      (Array.isArray(ids.gaExtra) ? ids.gaExtra : []).slice(0, 3).forEach(function (g) { if (ID_RE.ga4.test(g || "")) window.gtag("config", String(g), { send_page_view: false }); });
      if (ids.googleAdsId) window.gtag("config", String(ids.googleAdsId));
      pixels.ga = true;
    }
    if (ids.tiktokId && !pixels.tiktok) {
      var t = window.ttq = window.ttq || [];
      ["page", "track", "identify", "instances", "debug", "on", "off", "once", "ready", "alias", "group", "enableCookie", "disableCookie"].forEach(function (m) {
        t[m] = t[m] || function () { t.push([m].concat(Array.prototype.slice.call(arguments, 0))); };
      });
      addScript("https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=" + encodeURIComponent(ids.tiktokId) + "&lib=ttq");
      pixels.tiktok = true;
    }
    return true;
  }

  /* Custom pixel slots: https script URLs on an allow-listed host only (the database enforces the same rule). No inline code. */
  function slotOk(s) {
    var m = s && typeof s.src === "string" ? /^https:\/\/([a-z0-9.-]+)\/[^\s"'<>\\]{0,250}$/.exec(s.src) : null;
    return !!(m && SLOT_HOSTS.indexOf(m[1]) >= 0 && !/(token|secret|password|passwd|api[_-]?key|access[_-]?key)=/i.test(s.src));
  }
  function loadCustom(slots) {
    (Array.isArray(slots) ? slots : []).slice(0, 5).forEach(function (s) {
      if (!slotOk(s)) return;
      var el = document.createElement("script"); el.async = true; el.src = s.src; el.setAttribute("data-aud-slot", String(s.label || "").slice(0, 60));
      document.head.appendChild(el); pxCfg.custom.push(s.src);
    });
  }
  function settle(state) {
    pxCfg.state = state;
    var q = pxCfg.queue; pxCfg.queue = [];
    if (state === "on") q.forEach(function (a) { if (consented()) firePixels(a[0], a[1], a[2]); });
  }
  /* Reads tix.tracking_public (ids only, and only when the master switch is on) and loads the configured pixels. Needs
     configure({pixels:true, supabase}). Returns a promise of true when pixels were loaded. */
  function loadConfig() {
    if (pxCfg.promise) return pxCfg.promise;
    if (!cfg.pixels || !cfg.supabase) return Promise.resolve(false);
    pxCfg.state = "pending";
    pxCfg.promise = new Promise(function (resolve) {
      var done = false;
      function fin(state, ok) { if (done) return; done = true; settle(state); resolve(ok); }
      setTimeout(function () { fin("off", false); }, 6000);
      try {
        Promise.resolve(cfg.supabase.schema("tix").rpc("tracking_public2", { p_app: cfg.app })).then(function (r) {
          var c = r && r.data;
          if (!c || c.enabled !== true) return fin("off", false);
          pxCfg.cfg = c;                                           // kept for the thank-you link even when pixels stay off
          if (c.suppress_all === true) { pxCfg.suppressed = true; return fin("off", false); }   // only test (demo) events are on sale: pixel-silent
          if (!pixelConsent() || (cfg.source === "app" && c.app_pixels !== true)) return fin("off", false);
          loadPixels({
            metaPixelId: ID_RE.meta.test(c.meta_pixel_id || "") ? c.meta_pixel_id : null,
            gaId: ID_RE.ga4.test(c.ga4_id || "") ? c.ga4_id : null,
            googleAdsId: ID_RE.ads.test(c.google_ads_id || "") ? c.google_ads_id : null,
            gaExtra: Array.isArray(c.ga4_extra) ? c.ga4_extra : [],
            tiktokId: ID_RE.tiktok.test(c.tiktok_pixel_id || "") ? c.tiktok_pixel_id : null
          });
          loadCustom(c.custom_slots);
          fin("on", true);
        }, function () { fin("off", false); });
      } catch (e) { fin("off", false); }
    });
    return pxCfg.promise;
  }
  /* External thank-you / conversion page. Builds the address with the order id, value, currency and the same event id the
     pixels and the relay use (purchase:<order id>). No name, email or phone ever goes in the address. */
  function thankYouUrl(order) {
    var c = pxCfg.cfg;
    if (!c || c.thankyou_mode !== "external" || !c.thankyou_url || !order || !order.order_id) return null;
    if (!/^https:\/\/[a-z0-9.-]+(:[0-9]{2,5})?(\/[A-Za-z0-9._~%\/-]*)?$/i.test(c.thankyou_url)) return null;
    var q = ["order_id=" + encodeURIComponent(order.order_id)];
    if (pixelConsent()) {
      q.push("event_id=" + encodeURIComponent("purchase:" + order.order_id));
      if (order.total_cents != null) q.push("value=" + (Math.round(order.total_cents) / 100).toFixed(2));
      q.push("currency=" + encodeURIComponent(String(order.currency || "usd").toUpperCase().slice(0, 3)));
    }
    return c.thankyou_url + "?" + q.join("&");
  }
  function thankYou(order) {
    return (pxCfg.promise || Promise.resolve(false)).then(function () {
      var url = thankYouUrl(order);
      if (!url) return null;
      try {
        var host = document.getElementById("done-sub"), a = document.getElementById("tp-thanks");
        if (!a && host && host.parentNode) {
          a = document.createElement("p"); a.id = "tp-thanks"; a.style.margin = "10px 0";
          a.innerHTML = '<a rel="noopener"></a>'; host.parentNode.insertBefore(a, host.nextSibling);
        }
        if (a) { var l = a.firstChild; l.href = url; l.textContent = "Continue"; }
        if (pxCfg.cfg.thankyou_auto) setTimeout(function () { location.href = url; }, 8000);
      } catch (e) {}
      return url;
    });
  }

  /* The order page tells us which event a ticket belongs to (cart add / cart restore). Reads tix.tracking_public2(app, event):
     suppress=true (a demo/test event, or one an admin muted) stops every pixel for this session (sticky) and the server marks the
     event rows so the conversions relay can never send them; override ids (per-event pixels) are initialised in ADDITION to the brand's. */
  function noteEvent(eventId) {
    if (!eventId || !cfg.supabase) return Promise.resolve(false);
    if (pxCfg.noted[eventId]) return pxCfg.noted[eventId];    // same promise: a second call waits for the first answer
    var wait = pxCfg.promise || Promise.resolve(false);
    return pxCfg.noted[eventId] = wait.then(function () {
      return Promise.resolve(cfg.supabase.schema("tix").rpc("tracking_public2", { p_app: cfg.app, p_event: eventId }));
    }).then(function (r) {
      var c = r && r.data, ev = c && c.event;
      if (!ev) return false;
      if (ev.suppress === true) { pxCfg.suppressed = true; ssSet(K.testctx, "1"); pxCfg.queue = []; return "suppressed"; }
      if (!pixelConsent() || pxCfg.state !== "on") return false;
      if (ev.meta_pixel_id && ID_RE.meta.test(ev.meta_pixel_id) && pixels.meta && window.fbq && pxCfg.extra.indexOf("m" + ev.meta_pixel_id) < 0) {
        window.fbq("init", String(ev.meta_pixel_id)); pxCfg.extra.push("m" + ev.meta_pixel_id);
      }
      if (pixels.ga && window.gtag) {
        [ev.ga4_id, ev.google_ads_id].forEach(function (g) {
          if (g && (ID_RE.ga4.test(g) || ID_RE.ads.test(g)) && pxCfg.extra.indexOf("g" + g) < 0) { window.gtag("config", String(g), ID_RE.ga4.test(g) ? { send_page_view: false } : {}); pxCfg.extra.push("g" + g); }
        });
      }
      return "override";
    }).catch(function () { return false; });
  }
  function debug() {
    return { state: pxCfg.state, loaded: { meta: pixels.meta, ga: pixels.ga, tiktok: pixels.tiktok, custom: pxCfg.custom.slice() },
      fired: pxCfg.fired.slice(), queued: pxCfg.queue.length, consented: consented(), consent_status: consentStatus(), pixel_consent: pixelConsent(), gpc: gpc(), dnt: dnt(),
      suppressed: pxCfg.suppressed || ssGet(K.testctx) === "1", internal: lsGet(K.internal) === "1", extra: pxCfg.extra.slice() };
  }

  function configure(o) {
    o = o || {};
    if (o.supabase) cfg.supabase = o.supabase;
    if (o.app) cfg.app = o.app;
    if (o.source) cfg.source = o.source;
    else if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) cfg.source = "app";
    if (o.pixels === true) cfg.pixels = true;
    var q = queue; queue = [];
    q.forEach(send);
    if (cfg.pixels) loadConfig();
  }

  /* ---------- consent banner (Accept / Decline / Manage) and the "Your privacy choices" panel ---------- */
  var BASE = "";
  try { var cs = document.currentScript; if (cs && cs.src) BASE = cs.src.replace(/shared\/track\.js.*$/, ""); } catch (e) {}
  function privacyUrl() { return BASE ? BASE + "order/privacy.html" : "order/privacy.html"; }
  function banner() { return document.getElementById("aud-consent"); }
  /* The banner is fixed to the bottom. Pages with their own fixed bottom bar (the order page's Checkout bar, the app's tab bar) are lifted above it while it is open,
     so nothing is ever covered or unreachable. */
  function setBannerSpace() {
    try { var b = banner(); if (!b) return; document.documentElement.style.setProperty("--aud-ch", b.offsetHeight + "px"); document.documentElement.classList.add("aud-consent-open"); } catch (e) {}
  }
  function closeBanner() {
    var b = banner(); if (b && b.parentNode) b.parentNode.removeChild(b);
    try { document.documentElement.classList.remove("aud-consent-open"); document.documentElement.style.removeProperty("--aud-ch"); } catch (e) {}
  }
  function buildBanner(manage) {
    var st = consentStatus(), locked = gpc() || dnt() || lsGet(K.internal) === "1";
    closeBanner();
    if (!document.getElementById("aud-consent-style")) {
      var s = document.createElement("style"); s.id = "aud-consent-style";
      s.textContent = "#aud-consent{position:fixed;left:0;right:0;bottom:0;z-index:2147483000;background:var(--card,#fff);color:var(--ink,#1a1a1a);border-top:3px solid var(--gold,#b08d3c);box-shadow:0 -4px 18px rgba(0,0,0,.25);padding:12px 16px;font:15px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-height:45vh;overflow:auto}" +
        "html.aud-consent-open .cartbar,html.aud-consent-open .tabs{bottom:var(--aud-ch,0px)!important}html.aud-consent-open body{padding-bottom:var(--aud-ch,0px)}" + +
        "@media (prefers-color-scheme:dark){#aud-consent{background:var(--card,#1c1c1e);color:var(--ink,#f2f2f2)}}" +
        "#aud-consent .ac-in{max-width:760px;margin:0 auto}#aud-consent p{margin:0 0 8px}#aud-consent a{color:inherit;text-decoration:underline}" +
        "#aud-consent .ac-row{display:flex;flex-wrap:wrap;gap:10px;margin-top:10px;align-items:center}" +
        "#aud-consent button{min-height:44px;min-width:96px;padding:8px 16px;border-radius:8px;border:2px solid var(--navy,#14284b);background:var(--navy,#14284b);color:#fff;font:inherit;font-weight:600;cursor:pointer}" +
        "#aud-consent button.ac-alt{background:transparent;color:inherit;border-color:currentColor}" +
        "#aud-consent button.ac-link{background:transparent;border:0;color:inherit;text-decoration:underline;min-width:0;font-weight:400}" +
        "#aud-consent button:focus-visible,#aud-consent a:focus-visible,#aud-consent input:focus-visible{outline:3px solid var(--gold,#b08d3c);outline-offset:2px}" +
        "#aud-consent label{display:flex;gap:10px;align-items:flex-start;margin:8px 0}#aud-consent input[type=checkbox]{width:22px;height:22px;margin-top:2px}";
      document.head.appendChild(s);
    }
    var d = document.createElement("div"); d.id = "aud-consent"; d.setAttribute("role", "dialog"); d.setAttribute("aria-modal", "false");
    d.setAttribute("aria-labelledby", "aud-consent-t"); d.setAttribute("aria-describedby", "aud-consent-d");
    var inn = document.createElement("div"); inn.className = "ac-in"; d.appendChild(inn);
    function p(id, html) { var e = document.createElement("p"); if (id) e.id = id; e.innerHTML = html; inn.appendChild(e); return e; }
    function btn(label, cls, fn) { var b = document.createElement("button"); b.type = "button"; b.textContent = label; if (cls) b.className = cls; b.addEventListener("click", fn); return b; }
    p("aud-consent-t", "<b>Your privacy choices</b>");
    if (locked) {
      p("aud-consent-d", "Your browser is sending a privacy signal (Global Privacy Control or Do Not Track), or this is a team browser, so we treat that as <b>Decline</b>: no analytics or advertising tools run. You can still buy tickets as usual. <a href=\"" + privacyUrl() + "\">Privacy policy</a>");
    } else {
      p("aud-consent-d", "With your permission we use cookies and similar tools to measure how our pages are used and how our ads perform (including Meta, Google and TikTok). They stay <b>off</b> unless you choose Accept, and buying tickets works the same either way. <a href=\"" + privacyUrl() + "\">Privacy policy</a>" +
        (st === "granted" ? " Right now you have chosen: <b>Accept</b>." : st === "denied" ? " Right now you have chosen: <b>Decline</b>." : ""));
    }
    var row = document.createElement("div"); row.className = "ac-row";
    var mg = document.createElement("div"); mg.id = "aud-consent-manage"; mg.hidden = !manage || locked;
    mg.innerHTML = "<p><b>Essential</b> (always on): remembering this choice on this device. Nothing else is stored.</p>";
    var lab = document.createElement("label"), cb = document.createElement("input"); cb.type = "checkbox"; cb.id = "aud-consent-cb"; cb.checked = st === "granted";
    var sp = document.createElement("span"); sp.textContent = "Analytics and advertising: measure our pages and ads, and share purchase events with Meta, Google and TikTok.";
    lab.appendChild(cb); lab.appendChild(sp); mg.appendChild(lab);
    mg.appendChild(btn("Save my choice", "", function () { setConsent(!!cb.checked); closeBanner(); }));
    if (!locked) row.appendChild(btn("Accept", "", function () { setConsent(true); closeBanner(); }));
    if (!locked) row.appendChild(btn("Decline", "", function () { setConsent(false); closeBanner(); }));
    if (!locked) row.appendChild(btn("Manage", "ac-link", function () { mg.hidden = !mg.hidden; this.setAttribute("aria-expanded", mg.hidden ? "false" : "true"); setBannerSpace(); }));
    if (st !== "undecided" || locked) row.appendChild(btn("Close", "ac-alt", closeBanner));
    inn.appendChild(row); inn.appendChild(mg);
    (document.body || document.documentElement).appendChild(d);
    setBannerSpace();
    var first = d.querySelector("button"); try { if (manage || st !== "undecided") first.focus(); } catch (e) {}
  }
  function openChoices() { buildBanner(true); }
  function initBanner() {
    if (consentStatus() !== "undecided") return;       // already answered, or a signal / internal browser already says no: nothing to ask
    if (document.body) buildBanner(false);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initBanner); else initBanner();

  capture();
  window.AudrainTrack = {
    configure: configure, event: event, purchase: purchase, attribution: attribution,
    pageView: function (props) { return event("page_view", { props: props }); },
    openChoices: openChoices, consentStatus: consentStatus, onConsent: function (f) { if (typeof f === "function") listeners.push(f); },
    loadPixels: loadPixels, setConsent: setConsent, consented: consented,
    loadConfig: loadConfig, noteEvent: noteEvent, thankYou: thankYou, thankYouUrl: thankYouUrl, debug: debug, pixelConsent: pixelConsent,
    visitorId: function () { return consented() ? visitorId() : null; }, sessionId: sessionId,
    _capture: capture
  };
})();
