/* Public Live page (2026-11-27). First draft for human review. Back end: backend/82-live-streams.sql (tix.live_list).
   One anonymous-or-signed-in RPC; the database decides what this visitor may see: a stream's address is only returned while it is LIVE and this visitor is allowed to watch it
   (public / ticket holders / staff). The page never asks for, stores or sends anything about the visitor, and nothing loads from a video provider until the visitor taps Watch live.
   Players are BUILT here from a validated id or https address (no embed code from the database). Video is always muted at start and never autoplays with sound.
   HLS plays natively on Safari and iOS; elsewhere hls.js (pinned 1.5.13 from cdnjs, with a subresource-integrity hash) is loaded only when a visitor taps Watch live on an HLS stream. */
(function () {
  "use strict";
  var CFG = window.ORDER_CONFIG || {};
  var $ = function (s) { return document.querySelector(s); };
  var POLL_MS = 20000;
  var HLS_SRC = "https://cdnjs.cloudflare.com/ajax/libs/hls.js/1.5.13/hls.min.js";
  var HLS_SRI = "sha384-w6Gb3fXHb5e1LUYa/hYA5Q41bEDglN5ZPCG7Jvnoo8/X90oGnlPqBlBJCe38mEMm";
  var PROVIDERS = { hls: "the stream host", youtube: "YouTube", vimeo: "Vimeo", cloudflare: "Cloudflare Stream", mux: "Mux" };
  var ID_OK = { youtube: /^[A-Za-z0-9_-]{11}$/, vimeo: /^[0-9]{6,12}$/, cloudflare: /^[a-f0-9]{32}$/, mux: /^[A-Za-z0-9]{10,80}$/ };
  var state = { client: null, sigs: {}, playing: {}, hls: {}, timer: null, busy: false, hlsPromise: null };

  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function setStatus(msg, kind) {
    var s = $("#status"); s.className = "notice" + (kind === "err" ? " err" : ""); s.textContent = msg; s.hidden = !msg;
    s.setAttribute("role", kind === "err" ? "alert" : "status");
  }
  function fmt(iso) {
    try { return new Date(iso).toLocaleString("en-US", { timeZone: CFG.tz || "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }); }
    catch (e) { return ""; }
  }
  function sigOf(s) { return [s.state, s.locked, s.lock_reason, s.provider, s.source, s.title, s.description, s.location_name, s.location_label, s.next_start, s.demo, s.audience].join("\u0001"); }

  // ---- players: every address is re-validated here even though the database already did
  function embedUrl(s) {
    var id = s.source || "";
    if (!ID_OK[s.provider] || !ID_OK[s.provider].test(id)) return null;
    if (s.provider === "youtube") return "https://www.youtube-nocookie.com/embed/" + id + "?autoplay=1&mute=1&playsinline=1&rel=0";
    if (s.provider === "vimeo") return "https://player.vimeo.com/video/" + id + "?autoplay=1&muted=1&playsinline=1";
    if (s.provider === "cloudflare") return "https://iframe.cloudflarestream.com/" + id + "?autoplay=true&muted=true&preload=auto";
    return null;
  }
  function hlsUrl(s) {
    if (s.provider === "mux") return ID_OK.mux.test(s.source || "") ? "https://stream.mux.com/" + s.source + ".m3u8" : null;
    if (s.provider === "hls") return /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{2,5})?\/[^\s"'<>\\]+\.m3u8(\?[^\s"'<>\\]*)?$/.test(s.source || "") ? s.source : null;
    return null;
  }
  function loadHls() {
    if (window.Hls) return Promise.resolve(window.Hls);
    if (state.hlsPromise) return state.hlsPromise;
    state.hlsPromise = new Promise(function (resolve, reject) {
      var el = document.createElement("script");
      el.src = HLS_SRC; el.integrity = HLS_SRI; el.crossOrigin = "anonymous"; el.referrerPolicy = "no-referrer";
      el.onload = function () { window.Hls ? resolve(window.Hls) : reject(new Error("hls")); };
      el.onerror = function () { state.hlsPromise = null; reject(new Error("hls")); };
      document.head.appendChild(el);
    });
    return state.hlsPromise;
  }
  function teardown(slug) {
    if (state.hls[slug]) { try { state.hls[slug].destroy(); } catch (e) { /* already gone */ } delete state.hls[slug]; }
  }
  function boxMsg(box, text) { box.className = "player off"; box.innerHTML = '<div class="msg">' + esc(text) + "</div>"; }
  function mount(s, box) {
    teardown(s.slug);
    box.className = "player"; box.textContent = "";
    var emb = embedUrl(s);
    if (emb) {
      var f = document.createElement("iframe");
      f.src = emb; f.title = "Live video: " + s.title; f.loading = "lazy";
      f.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture; fullscreen");
      f.setAttribute("allowfullscreen", "");
      f.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
      f.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox");
      box.appendChild(f); return;
    }
    var url = hlsUrl(s);
    if (!url) return boxMsg(box, "This stream is not set up correctly yet. Please check back soon.");
    var v = document.createElement("video");
    v.muted = true; v.defaultMuted = true; v.controls = true; v.playsInline = true; v.preload = "auto";
    v.setAttribute("playsinline", ""); v.setAttribute("aria-label", "Live video: " + s.title);
    box.appendChild(v);
    var fail = function () { delete state.playing[s.slug]; delete state.sigs[s.slug]; teardown(s.slug); boxMsg(box, "The video could not start. Check your connection and tap Refresh now."); };
    if (!/[?&]player=hlsjs/.test(location.search) && v.canPlayType("application/vnd.apple.mpegurl")) {   // native HLS (Safari, iOS, recent Chrome) first; ?player=hlsjs forces hls.js for testing
      v.src = url; v.addEventListener("error", fail); var p = v.play(); if (p && p.catch) p.catch(function () { /* the viewer can press play */ });
      return;
    }
    loadHls().then(function (Hls) {
      if (!Hls.isSupported()) return fail();
      var h = new Hls({ lowLatencyMode: true });
      state.hls[s.slug] = h;
      h.on(Hls.Events.MANIFEST_PARSED, function () { var p2 = v.play(); if (p2 && p2.catch) p2.catch(function () { /* the viewer can press play */ }); });
      h.on(Hls.Events.ERROR, function (_e, d) { if (d && d.fatal) fail(); });
      h.loadSource(url); h.attachMedia(v);
    }).catch(fail);
  }

  // ---- cards
  function cardHtml(s) {
    var where = s.location_name || s.location_label;
    var badges = (s.state === "live" && !s.locked ? '<span class="badge live">Live</span>' : "") + (s.locked ? '<span class="badge lock">' + (s.audience === "staff" ? "Staff" : s.audience === "signed_in" ? "Signed-in guests" : "Ticket holders") + "</span>" : "") +
      (s.state === "scheduled" && !s.locked ? '<span class="badge">Scheduled</span>' : "") + (s.demo ? '<span class="badge">Demo</span>' : "");
    var body;
    if (s.locked) {
      body = '<div class="player off"><div class="msg">' + (s.audience === "signed_in"
        ? 'This stream is exclusive to signed-in guests. Sign in with your email (<a href="./#lookup">sign-in link</a>) or in the Audrain Concours app under Account, then come back to this page.'
        : s.lock_reason === "sign_in"
        ? 'This stream is for ticket holders. <a href="./#lookup">Sign in with the email you used to buy</a>, then come back to this page.'
        : "This stream is for ticket holders, and this account does not hold a ticket for it yet.") + "</div></div>";
    } else if (s.state === "live" && s.source && s.provider) {
      body = '<div class="player" data-box="' + esc(s.slug) + '"><div class="msg"><button type="button" data-play="' + esc(s.slug) + '">Watch live</button>' +
        '<p class="muted" style="color:#d6dde3;margin:10px 0 0;font-size:14px">Starts muted. Playing connects your device to ' + esc(PROVIDERS[s.provider] || "the video provider") + ".</p></div></div>";
    } else if (s.state === "scheduled" && s.next_start) {
      body = '<div class="player off"><div class="msg"><b>Offline.</b> Next broadcast: ' + esc(fmt(s.next_start)) + ".</div></div>";
    } else {
      body = '<div class="player off"><div class="msg"><b>Offline.</b> Not broadcasting right now.</div></div>';
    }
    return '<div class="top"><h2>' + esc(s.title) + "</h2>" + badges + "</div>" + (where ? '<div class="muted">' + esc(where) + "</div>" : "") +
      (s.description ? "<p>" + esc(s.description) + "</p>" : "") + body;
  }
  function wire(el, s) {
    var b = el.querySelector("[data-play]");
    if (b) b.addEventListener("click", function () { state.playing[s.slug] = true; mount(s, el.querySelector("[data-box]")); });
    if (state.playing[s.slug] && s.state === "live" && !s.locked) mount(s, el.querySelector("[data-box]"));
  }
  function render(d) {
    var wrap = $("#streams");
    if (!d.enabled) {
      Object.keys(state.sigs).forEach(function (k) { teardown(k); }); state.sigs = {}; state.playing = {}; wrap.textContent = "";
      $("#ctl").hidden = true; $("#note").hidden = true;
      return setStatus("Live video is not switched on yet. Check back closer to the event.");
    }
    var list = d.streams || [];
    var live = list.filter(function (s) { return s.state === "live" && !s.locked; }).length;
    $("#ctl").hidden = false; $("#note").hidden = !list.length;
    setStatus(!list.length ? "No live cameras are listed yet. Check back closer to the event."
      : live ? live + (live === 1 ? " camera is" : " cameras are") + " live now." : "No camera is live right now.");
    var seen = {};
    list.forEach(function (s, i) {
      seen[s.slug] = true;
      var sig = sigOf(s), el = wrap.querySelector('[data-slug="' + CSS.escape(s.slug) + '"]');
      if (el && state.sigs[s.slug] === sig) return;
      if (!(s.state === "live" && !s.locked)) { teardown(s.slug); delete state.playing[s.slug]; }
      if (!el) { el = document.createElement("section"); el.className = "stream"; el.setAttribute("data-slug", s.slug); el.setAttribute("aria-label", s.title); }
      el.innerHTML = cardHtml(s); state.sigs[s.slug] = sig; wire(el, s);
      var at = wrap.children[i];
      if (at !== el) wrap.insertBefore(el, at || null);
    });
    Array.prototype.slice.call(wrap.children).forEach(function (el) {
      var k = el.getAttribute("data-slug");
      if (!seen[k]) { teardown(k); delete state.sigs[k]; delete state.playing[k]; el.remove(); }
    });
  }
  function load() {
    if (state.busy) return Promise.resolve();
    state.busy = true;
    return state.client.schema("tix").rpc("live_list", { p_app: CFG.app || "concours" }).then(function (r) {
      if (r.error) throw r.error; render(r.data || { enabled: false, streams: [] });
    }).catch(function () { setStatus("The live page could not load. Check your connection and tap Refresh now.", "err"); $("#ctl").hidden = false; })
      .then(function () { state.busy = false; });
  }
  function schedule() {
    clearInterval(state.timer);
    if (!document.hidden) state.timer = setInterval(load, POLL_MS);
  }
  function init() {
    if (!window.supabase || !window.supabase.createClient) return setStatus("The page could not load. Refresh to try again.", "err");
    state.client = window.supabase.createClient(CFG.url, CFG.anon, { auth: { storageKey: CFG.storageKey || "sb-concours-order", persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    $("#refresh").addEventListener("click", load);
    document.addEventListener("visibilitychange", function () { schedule(); if (!document.hidden) load(); });
    load().then(schedule);
  }
  init();
})();
