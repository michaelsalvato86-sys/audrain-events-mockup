/* Concours hub: Live streams (2026-11-27). First draft for human review. Back end: backend/82-live-streams.sql (tix.live_streams and the admin_live_* functions).
   Define the camera streams the public Live page (order/live.html) can show, choose who may watch, schedule them, preview them here, and switch them live or offline.
   Nothing is hard-coded: no provider is chosen and no real stream is stored. A stream's address is validated by the database (an https .m3u8 address, or a YouTube / Vimeo /
   Cloudflare / Mux id); staff never paste embed code. Reading works for staff, support and viewer logins (the stream address is shown to admins only); every change is admin
   only, enforced in the database. Loaded after admin.js, which hands over its helpers as window.ADM. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, fmtDT = A.fmtDT, toast = A.toast, confirmAction = A.confirmAction, on = A.on, pill = A.pill,
    emptyRow = A.emptyRow, errBlock = A.errBlock, openDialog = A.openDialog, fld = A.fld, v = A.v, main = function () { return A.main(); };
  var NOT_ON = "Not switched on yet - needs backend/82-live-streams.sql applied.";
  var HLS_SRC = "https://cdnjs.cloudflare.com/ajax/libs/hls.js/1.5.13/hls.min.js";
  var HLS_SRI = "sha384-w6Gb3fXHb5e1LUYa/hYA5Q41bEDglN5ZPCG7Jvnoo8/X90oGnlPqBlBJCe38mEMm";
  var TYPES = [["hls", "HLS address (ends .m3u8)"], ["youtube", "YouTube"], ["vimeo", "Vimeo"], ["cloudflare", "Cloudflare Stream"], ["mux", "Mux"]];
  var TYPE_NAME = { hls: "HLS address", youtube: "YouTube", vimeo: "Vimeo", cloudflare: "Cloudflare Stream", mux: "Mux" };
  var AUD = [["staff", "Staff only (never shown to anyone else)"], ["ticket_holders", "Ticket holders (signed-in account with a ticket)"], ["signed_in", "Signed-in guests (anyone with an account; exclusive in the app)"], ["public", "Public (anyone with the page)"]];
  var AUD_NAME = { staff: "Staff only", ticket_holders: "Ticket holders", signed_in: "Signed-in guests", "public": "Public" };
  var HINT = {
    hls: "The full https address that ends in .m3u8.", youtube: "The 11-character video id, or paste the video address.", vimeo: "The numeric id, or paste the video address.",
    cloudflare: "The 32-character uid of the live input's video.", mux: "The Mux playback id (or paste its stream.mux.com address)."
  };
  var ID_OK = { youtube: /^[A-Za-z0-9_-]{11}$/, vimeo: /^[0-9]{6,12}$/, cloudflare: /^[a-f0-9]{32}$/, mux: /^[A-Za-z0-9]{10,80}$/ };
  var hlsPromise = null, previewHls = null;

  function r82(fn, args) {
    return A.rpc("tix", fn, args).catch(function (e) {
      if (/Could not find the function|schema cache|does not exist/i.test(e && e.message || "")) { var n = new Error(NOT_ON); n.notOn = true; throw n; }
      throw e;
    });
  }
  function toLocalInput(iso) { if (!iso) return ""; var d = new Date(iso); if (isNaN(d)) return ""; d = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); }
  function fromLocalInput(s) { return s ? new Date(s).toISOString() : null; }
  // Convenience only: pull the id out of a pasted address. The database re-validates everything.
  function parseSource(type, text) {
    var s = String(text || "").trim(), m;
    if (type === "youtube") { m = s.match(/(?:[?&]v=|\/live\/|youtu\.be\/|\/embed\/)([A-Za-z0-9_-]{11})/); return m ? m[1] : s; }
    if (type === "vimeo") { m = s.match(/vimeo\.com\/(?:[A-Za-z0-9_\/]*?)(\d{6,12})(?:[/?#]|$)/); return m ? m[1] : s; }
    if (type === "cloudflare") { m = s.match(/[a-f0-9]{32}/); return m ? m[0] : s; }
    if (type === "mux") { m = s.match(/stream\.mux\.com\/([A-Za-z0-9]+)\.m3u8/); return m ? m[1] : s; }
    return s;
  }
  function maskSource(st) {
    if (st.source == null) return '<span class="muted">hidden (admins only)</span>';
    if (st.provider === "hls") { try { return esc(new URL(st.source).host); } catch (e) { return "address set"; } }
    return esc(st.source.slice(0, 4)) + "&hellip;";
  }
  function statePill(s) { return s === "live" ? pill("Live", "ok") : s === "scheduled" ? pill("Scheduled", "warn") : pill("Offline"); }

  // ---- preview player (hub only; built from the validated id, muted, click to start)
  function loadHls() {
    if (window.Hls) return Promise.resolve(window.Hls);
    if (hlsPromise) return hlsPromise;
    hlsPromise = new Promise(function (resolve, reject) {
      var el = document.createElement("script");
      el.src = HLS_SRC; el.integrity = HLS_SRI; el.crossOrigin = "anonymous"; el.referrerPolicy = "no-referrer";
      el.onload = function () { window.Hls ? resolve(window.Hls) : reject(new Error("hls")); };
      el.onerror = function () { hlsPromise = null; reject(new Error("hls")); };
      document.head.appendChild(el);
    });
    return hlsPromise;
  }
  function mountPreview(st, box) {
    if (previewHls) { try { previewHls.destroy(); } catch (e) { /* gone */ } previewHls = null; }
    box.textContent = "";
    var msg = function (t) { box.innerHTML = '<div style="padding:16px;color:#fff;text-align:center">' + esc(t) + "</div>"; };
    var emb = null, id = st.source || "";
    if (ID_OK[st.provider] && ID_OK[st.provider].test(id)) {
      if (st.provider === "youtube") emb = "https://www.youtube-nocookie.com/embed/" + id + "?autoplay=1&mute=1&playsinline=1&rel=0";
      if (st.provider === "vimeo") emb = "https://player.vimeo.com/video/" + id + "?autoplay=1&muted=1&playsinline=1";
      if (st.provider === "cloudflare") emb = "https://iframe.cloudflarestream.com/" + id + "?autoplay=true&muted=true&preload=auto";
    }
    if (emb) {
      var f = document.createElement("iframe");
      f.src = emb; f.title = "Preview: " + st.title; f.style.cssText = "position:absolute;inset:0;width:100%;height:100%;border:0";
      f.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture; fullscreen"); f.setAttribute("allowfullscreen", "");
      f.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox");
      box.appendChild(f); return;
    }
    var url = st.provider === "mux" && ID_OK.mux.test(id) ? "https://stream.mux.com/" + id + ".m3u8" : (st.provider === "hls" && /^https:\/\//.test(id) ? id : null);
    if (!url) return msg("This stream's address is not valid for its type.");
    var vid = document.createElement("video");
    vid.muted = true; vid.defaultMuted = true; vid.controls = true; vid.playsInline = true; vid.setAttribute("playsinline", ""); vid.style.cssText = "position:absolute;inset:0;width:100%;height:100%;background:#000";
    box.appendChild(vid);
    var fail = function () { msg("The preview could not start. If the camera is not sending yet, that is expected."); };
    if (vid.canPlayType("application/vnd.apple.mpegurl")) { vid.src = url; vid.addEventListener("error", fail); var p = vid.play(); if (p && p.catch) p.catch(function () { /* press play */ }); return; }
    loadHls().then(function (Hls) {
      if (!Hls.isSupported()) return fail();
      previewHls = new Hls({ lowLatencyMode: true });
      previewHls.on(Hls.Events.MANIFEST_PARSED, function () { var p2 = vid.play(); if (p2 && p2.catch) p2.catch(function () { /* press play */ }); });
      previewHls.on(Hls.Events.ERROR, function (_e, d) { if (d && d.fatal) fail(); });
      previewHls.loadSource(url); previewHls.attachMedia(vid);
    }).catch(fail);
  }
  function previewDialog(st) {
    return openDialog({
      title: "Preview: " + st.title, wide: true,
      body: '<p class="muted">Only you see this preview. It plays muted. A stream that is not sending yet will show an error, which is expected. Provider: ' + esc(TYPE_NAME[st.provider]) + ". Playing connects your browser to that provider.</p>" +
        '<div id="lvBox" style="position:relative;aspect-ratio:16/9;background:#10202e;border-radius:10px;overflow:hidden"><div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center"><button type="button" class="btn primary" id="lvStart">Start preview</button></div></div>',
      buttons: [{ label: "Close", value: "cancel", cls: "ghost" }],
      onOpen: function (body) { on($("#lvStart", body), "click", function () { mountPreview(st, $("#lvBox", body)); }); }
    }).then(function () { if (previewHls) { try { previewHls.destroy(); } catch (e) { /* gone */ } previewHls = null; } var b = $("#lvBox"); if (b) b.textContent = ""; });
  }

  // ---- add / edit
  function editDialog(st, events, locations) {
    var isNew = !st;
    st = st || { provider: "hls", audience: "staff", source: "" };
    var evOpts = [["", "Any event (or none)"]].concat(events.map(function (e) { return [e.id, e.title]; }));
    var locOpts = [["", "Not linked"]].concat(locations.map(function (l) { return [l.id, l.name]; }));
    return openDialog({
      title: isNew ? "Add a stream" : "Edit stream", wide: true,
      body: '<div class="grid">' +
        fld("lv_slug", "Short name", "text", st.slug || "", { required: true, disabled: !isNew, hint: isNew ? "Lowercase letters, numbers and hyphens. Cannot be changed later." : "Cannot be changed." }) +
        fld("lv_title", "Title", "text", st.title || "", { required: true, attrs: ' maxlength="120"' }) +
        fld("lv_desc", "Description (shown to guests)", "textarea", st.description || "", { wide: true, attrs: ' maxlength="600"' }) +
        fld("lv_label", "Camera location (words)", "text", st.location_label || "", { attrs: ' maxlength="120"', hint: "For example: Main stage" }) +
        fld("lv_loc", "Venue location (from the shared list)", "select", st.location_ref || "", { options: locOpts, hint: "Only public, active locations are named to guests." }) +
        fld("lv_type", "Stream type", "select", st.provider, { options: TYPES }) +
        fld("lv_src", "Id or address", "text", st.source || "", { required: true, attrs: ' autocomplete="off" spellcheck="false" maxlength="700"', hint: HINT[st.provider] }) +
        fld("lv_aud", "Who can watch", "select", st.audience, { options: AUD, wide: true }) +
        fld("lv_ev", "Ticket holders must hold a ticket for", "select", st.event_id || "", { options: evOpts, hint: "Only used for the Ticket holders audience." }) +
        fld("lv_t0", "Starts (your computer's time zone)", "datetime-local", toLocalInput(st.schedule_start)) +
        fld("lv_t1", "Ends", "datetime-local", toLocalInput(st.schedule_end)) + "</div>" +
        '<p class="muted">Ticket holders and Staff are a gate on the Live page. The address is only given to people who pass the gate while the stream is live, but a shared YouTube, Vimeo or HLS address can be opened by anyone who has it. Filming guests needs signs and counsel review: see the help article Camera setup for a live stream.</p>',
      buttons: [{ label: isNew ? "Add stream" : "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      onOpen: function (body) {
        on($("#lv_type", body), "change", function () {
          var t = $("#lv_type", body).value, h = $("#lv_src_h", body); if (h) h.textContent = HINT[t] || "";
        });
      },
      validate: function (body) {
        if (isNew && !/^[a-z0-9][a-z0-9-]{1,58}$/.test(v(body, "lv_slug"))) return "The short name needs 2 to 59 lowercase letters, numbers or hyphens.";
        if (!v(body, "lv_title")) return "Give the stream a title.";
        if (!v(body, "lv_src")) return "Enter the stream id or address.";
        var t0 = v(body, "lv_t0"), t1 = v(body, "lv_t1");
        if (t0 && t1 && new Date(t1) <= new Date(t0)) return "The end time must be after the start time.";
        return "";
      },
      collect: function (body) {
        var t = v(body, "lv_type");
        return { slug: isNew ? v(body, "lv_slug") : undefined, title: v(body, "lv_title"), description: v(body, "lv_desc"), location_label: v(body, "lv_label"),
          location_ref: v(body, "lv_loc"), event_id: v(body, "lv_ev"), provider: t, source: parseSource(t, v(body, "lv_src")), audience: v(body, "lv_aud"),
          schedule_start: fromLocalInput(v(body, "lv_t0")), schedule_end: fromLocalInput(v(body, "lv_t1")) };
      }
    });
  }

  VIEWS.livestreams = function () {
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Live streams</h1><div class="muted">Cameras guests can watch on the public Live page. A stream only shows to guests when it is switched live (or its schedule is running), the page switch below is on, ' +
      'and the guest is allowed to watch. No provider is chosen for you and no real camera is stored here yet.</div></div>' +
      '<div class="btns"><a class="btn ghost" href="../order/live.html" target="_blank" rel="noopener">Open the Live page</a><button type="button" class="btn ghost" id="lvRefresh">Refresh</button>' +
      '<button type="button" class="btn" id="lvAdd" hidden>Add a stream</button></div></div>' +
      '<section class="panel"><h2>Live page switch</h2><div id="lvFlag"><p class="muted" role="status">Loading...</p></div></section>' +
      '<section class="panel"><h2>Streams</h2><div id="lvList"></div></section>' +
      '<p class="muted"><b>Before the first real broadcast:</b> counsel should approve signs, ticket wording and any recording (see the help article Camera setup for a live stream). ' +
      'The Signed-in guests, Ticket holders and Staff audiences are a gate on this page, not a lock on the video itself; signed private links are not built yet.</p>' +
      '<p class="muted"><b>Plan (Michael, 11-27):</b> cameras along the drive-up route so spectators can watch the cars drive by, exclusive in the app for signed-in guests (use the Signed-in guests audience). Antonio, Sam and Steve choose the cameras and the streaming service next week; until then no real stream is set up.</p></div>';
    var cache = { events: [], locations: [] };
    function load() {
      return r82("admin_live_status", { p_app: APP }).then(function (d) {
        var ro = !d.can_edit, streams = d.streams || [];
        $("#lvAdd").hidden = ro;
        $("#lvFlag").innerHTML = '<p>The Live page is <b>' + (d.enabled ? "ON" : "OFF") + "</b>. " + (d.enabled ? "Guests can see streams you have switched live." : "Guests see \"Live video is not switched on yet\" and no stream is listed.") + "</p>" +
          (ro ? "" : '<button type="button" class="btn ghost" id="lvFlagBtn">' + (d.enabled ? "Switch the Live page off" : "Switch the Live page on") + "</button>");
        var fb = $("#lvFlagBtn");
        if (fb) on(fb, "click", function () {
          return confirmAction({ title: d.enabled ? "Switch the Live page off?" : "Switch the Live page on?", message: d.enabled ? "Guests will no longer see any stream, even a live one." : "Guests will be able to see streams you switch live. Nothing is live until you switch a stream on.", confirmLabel: d.enabled ? "Switch off" : "Switch on", reason: false })
            .then(function (ok) { if (!ok) return; return r82("admin_live_set_flag", { p_app: APP, p_on: !d.enabled }).then(function () { toast("Saved."); return load(); }); })
            .catch(function (e) { toast(e.message || "Could not save."); });
        });
        $("#lvList").innerHTML = '<div class="tablewrap"><table><thead><tr><th scope="col">Stream</th><th scope="col">Where</th><th scope="col">Type</th><th scope="col">Who can watch</th><th scope="col">Status</th><th scope="col">Address</th>' +
          (ro ? "" : '<th scope="col"><span style="position:absolute;left:-9999px">Actions</span></th>') + "</tr></thead><tbody>" +
          (streams.length ? streams.map(function (s) {
            var when = s.schedule_start ? "<div class=\"muted\">" + esc(fmtDT(s.schedule_start)) + (s.schedule_end ? " to " + esc(fmtDT(s.schedule_end)) : "") + "</div>" : "";
            var acts = "";
            if (!ro) {
              acts = '<td class="nowrap">' + (s.active ? '<button type="button" class="btn ghost sm" data-act="preview" data-id="' + esc(s.id) + '">Preview</button> ' +
                '<button type="button" class="btn ghost sm" data-act="edit" data-id="' + esc(s.id) + '">Edit</button> ' +
                (s.status === "live" ? '<button type="button" class="btn ghost sm" data-act="offline" data-id="' + esc(s.id) + '">Take offline</button> ' : '<button type="button" class="btn sm" data-act="live" data-id="' + esc(s.id) + '">Go live now</button> ') +
                (s.status !== "scheduled" ? '<button type="button" class="btn ghost sm" data-act="schedule" data-id="' + esc(s.id) + '">Schedule</button> ' : "") +
                '<button type="button" class="btn ghost sm" data-act="archive" data-id="' + esc(s.id) + '">Archive</button>' :
                '<button type="button" class="btn ghost sm" data-act="restore" data-id="' + esc(s.id) + '">Restore</button>') + "</td>";
            }
            return "<tr" + (s.active ? "" : ' style="opacity:.6"') + "><td><b>" + esc(s.title) + "</b>" + (s.demo ? " " + pill("demo", "warn") : "") + (s.active ? "" : " " + pill("archived")) +
              '<div class="muted">' + esc(s.slug) + "</div></td><td>" + esc(s.location_name || s.location_label || "") + "</td><td>" + esc(TYPE_NAME[s.provider] || s.provider) + "</td><td>" + esc(AUD_NAME[s.audience] || s.audience) + "</td><td>" +
              statePill(s.state) + (s.status !== s.state ? '<div class="muted">set to ' + esc(s.status) + "</div>" : "") + when + "</td><td>" + maskSource(s) + "</td>" + acts + "</tr>";
          }).join("") : emptyRow(ro ? 6 : 7, "No streams yet. " + (ro ? "" : "Press Add a stream."))) + "</tbody></table></div>";
        $$("[data-act]").forEach(function (b) {
          on(b, "click", function () {
            var s = streams.filter(function (x) { return x.id === b.dataset.id; })[0], act = b.dataset.act;
            if (!s) return;
            var setStatus = function (status) { return r82("admin_live_set_status", { p_app: APP, p_id: s.id, p_status: status }).then(function () { toast("Saved."); return load(); }); };
            var fail = function (e) { toast(e.message || "Could not save."); };
            if (act === "preview") return previewDialog(s);
            if (act === "edit") return editDialog(s, cache.events, cache.locations).then(function (p) {
              if (!p) return; delete p.slug;
              return r82("admin_live_save", { p_app: APP, p_id: s.id, p: p }).then(function () { toast("Saved."); return load(); });
            }).catch(fail);
            if (act === "live") return confirmAction({ title: "Go live now?", confirmLabel: "Go live", reason: false,
              message: (s.audience === "public" ? "Everyone with the Live page link will be able to watch \"" + s.title + "\" right away. " : s.audience === "ticket_holders" ? "Signed-in ticket holders will be able to watch \"" + s.title + "\" right away. " : s.audience === "signed_in" ? "Every signed-in guest will be able to watch \"" + s.title + "\" right away. " : "Staff will be able to watch \"" + s.title + "\" right away. ") +
                (d.enabled ? "" : "The Live page switch is OFF, so guests will not see it until you switch the page on. ") + "Check that signs are up and counsel has approved filming." })
              .then(function (ok) { if (ok) return setStatus("live"); }).catch(fail);
            if (act === "offline") return setStatus("offline").catch(fail);
            if (act === "schedule") return setStatus("scheduled").catch(fail);
            if (act === "archive" || act === "restore") return confirmAction({ title: act === "archive" ? "Archive this stream?" : "Restore this stream?", confirmLabel: act === "archive" ? "Archive" : "Restore", reason: false,
              message: act === "archive" ? "It is hidden from guests and forced offline." : "It comes back offline. Switch it live or schedule it when you are ready." })
              .then(function (ok) { if (!ok) return; return r82("admin_live_archive", { p_app: APP, p_id: s.id, p_archived: act === "archive" }).then(function () { toast("Saved."); return load(); }); }).catch(fail);
          });
        });
        A.roSweep && A.roSweep();
      }).catch(function (e) { $("#lvFlag").innerHTML = ""; $("#lvList").innerHTML = errBlock(e); });
    }
    on($("#lvRefresh"), "click", load);
    on($("#lvAdd"), "click", function () {
      return editDialog(null, cache.events, cache.locations).then(function (p) {
        if (!p) return;
        return r82("admin_live_save", { p_app: APP, p_id: null, p: p }).then(function () { toast("Added. It starts offline."); return load(); });
      }).catch(function (e) { toast(e.message || "Could not add."); });
    });
    // The pickers are a convenience: a login without read access to them simply sees empty lists.
    Promise.all([
      A.rpc("tix", "admin_ev_display_list", { p_app: APP }).catch(function () { return []; }),
      A.rpc("ops", "admin_locations", { p_app: APP }).catch(function () { return { locations: [] }; })
    ]).then(function (r) { cache.events = Array.isArray(r[0]) ? r[0] : []; cache.locations = ((r[1] && r[1].locations) || []).filter(function (l) { return l.active; }); });
    return load();
  };
})();
