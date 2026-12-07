/* Concours hub: Help center (2026-11-24). First draft for human review.
   Back end: backend/30-help-center.sql (articles, search, votes as counts only, contact requests stored, What's new).
   Loaded after admin.js, which hands over its helpers as window.ADM. Adds a Help page, a Help item in the menu, and ONE shared
   "?" button in the top bar that opens the article for the page you are on (the article-to-page link is the article's view_key
   in the database, so no page needs editing). Article text is a safe markup subset: it is escaped first, then only headings,
   lists, notes, bold, code and https / help: links are turned into tags. Nothing here sends email. */
(function () {
  "use strict";
  var A = window.ADM;
  if (!A) return;
  var APP = A.APP, VIEWS = A.VIEWS, $ = A.$, $$ = A.$$, esc = A.esc, toast = A.toast, fld = A.fld, v = A.v, on = A.on, busy = A.busy,
    openDialog = A.openDialog, confirmAction = A.confirmAction, pill = A.pill, errBlock = A.errBlock, fmtD = A.fmtD, store = A.store;
  function rpc(fn, args) { return A.rpc("tix", fn, args || {}); }
  function main() { return A.main(); }
  var isAdmin = function () { return A.role && A.role() === "admin"; };

  var H = { tab: "browse", slug: null, q: "", list: null, support: null, pending: null, from: null };

  // ---- one small style block, so admin.css (edited by others) is not touched
  var st = document.createElement("style");
  st.textContent = ".hp-body h2{margin:18px 0 6px;font-size:1.15rem}.hp-body h3{margin:14px 0 4px;font-size:1rem}.hp-body p{margin:8px 0;line-height:1.55;max-width:70ch}" +
    ".hp-body ul,.hp-body ol{margin:8px 0 8px 22px;line-height:1.55;max-width:70ch}.hp-body li{margin:3px 0}.hp-body code{font-family:var(--mono,ui-monospace,monospace);font-size:.92em;background:rgba(127,127,127,.15);padding:1px 5px;border-radius:4px}" +
    ".hp-body blockquote{margin:12px 0;padding:10px 14px;border-left:4px solid var(--accent,#003057);background:rgba(127,127,127,.1);max-width:70ch}" +
    ".hp-cats{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px}.hp-cats ul{list-style:none;margin:8px 0 0;padding:0}.hp-cats li{margin:4px 0}" +
    ".hp-link{background:none;border:0;padding:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit;text-align:left}.hp-res{list-style:none;margin:10px 0 0;padding:0}" +
    ".hp-res li{padding:10px 0;border-bottom:1px solid var(--line,#ddd)}.hp-tabs{margin:10px 0 14px}.hp-meta{color:var(--muted,#667);font-size:.9rem}";
  document.head.appendChild(st);

  // ===================================================================================== markup (escape first)
  function inline(raw) {
    var codes = [];
    var s = String(raw).replace(/`([^`]+)`/g, function (m, c) { codes.push(c); return "\u0000" + (codes.length - 1) + "\u0000"; });
    s = esc(s);
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\[([^\]]+)\]\((help:[a-z0-9-]+|https:\/\/[^\s)]+)\)/g, function (m, t, u) {
      if (u.indexOf("help:") === 0) return '<a href="#help" data-help="' + u.slice(5) + '">' + t + "</a>";
      return '<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + t + "</a>";
    });
    return s.replace(/\u0000(\d+)\u0000/g, function (m, i) { return "<code>" + esc(codes[Number(i)]) + "</code>"; });
  }
  function renderMarkup(text) {
    var lines = String(text == null ? "" : text).replace(/\r/g, "").split("\n"), out = [], i = 0;
    function para() {
      var buf = [];
      while (i < lines.length && lines[i].trim() !== "" && !/^(#{2,3} |- |\d+\. |> )/.test(lines[i])) buf.push(lines[i++].trim());
      return buf.length ? "<p>" + inline(buf.join(" ")) + "</p>" : "";
    }
    while (i < lines.length) {
      var l = lines[i], m;
      if (l.trim() === "") { i++; continue; }
      if ((m = /^### (.+)$/.exec(l))) { out.push("<h3>" + inline(m[1]) + "</h3>"); i++; continue; }
      if ((m = /^## (.+)$/.exec(l))) { out.push("<h2>" + inline(m[1]) + "</h2>"); i++; continue; }
      if (/^- /.test(l)) { var li = []; while (i < lines.length && /^- /.test(lines[i])) li.push("<li>" + inline(lines[i++].slice(2)) + "</li>"); out.push("<ul>" + li.join("") + "</ul>"); continue; }
      if (/^\d+\. /.test(l)) { var ol = []; while (i < lines.length && /^\d+\. /.test(lines[i])) ol.push("<li>" + inline(lines[i++].replace(/^\d+\. /, "")) + "</li>"); out.push("<ol>" + ol.join("") + "</ol>"); continue; }
      if (/^> /.test(l)) { var q = []; while (i < lines.length && /^> /.test(lines[i])) q.push(lines[i++].slice(2)); out.push("<blockquote>" + inline(q.join(" ")) + "</blockquote>"); continue; }
      var p = para(); if (p) out.push(p); else i++;
    }
    return out.join("");
  }
  A.renderHelpMarkup = renderMarkup;   // exposed so the test and later screens use the same renderer

  // ===================================================================================== data
  function loadList(force) {
    if (H.list && !force) return Promise.resolve(H.list);
    return rpc("help_hub_list", { p_app: APP }).then(function (d) { H.list = d.categories || []; H.support = d.support_email || null; return H.list; });
  }
  function slugTitle(slug) {
    var t = null; (H.list || []).forEach(function (c) { c.articles.forEach(function (a) { if (a.slug === slug) t = a.title; }); }); return t;
  }

  // ===================================================================================== the page
  VIEWS.help = function () {
    var open = H.pending; H.pending = null;
    if (open && open.slug) { H.tab = "browse"; H.slug = open.slug; H.from = open.from || null; }
    var tabs = [["browse", "Browse"], ["new", "What's new"], ["contact", "Contact support"]];
    if (isAdmin()) tabs.push(["manage", "Manage articles"]);
    main().innerHTML = '<div class="view"><div class="head"><div><h1>Help</h1><div class="muted">How the hub and the staff app work. First draft for review: if a screen and an article disagree, trust the screen and tell support.</div></div></div>' +
      '<form id="hpForm" class="btns" role="search"><div class="field" style="flex:1;min-width:240px"><label for="hpQ">Search help</label><input type="search" id="hpQ" placeholder="For example: refund, scan, cash drawer" value="' + esc(H.q) + '"></div>' +
      '<button class="btn" type="submit" id="hpGo" style="align-self:flex-end">Search</button></form>' +
      '<div class="segmented hp-tabs" role="group" aria-label="Help sections">' + tabs.map(function (t) { return '<button type="button" data-hptab="' + t[0] + '" aria-pressed="' + (H.tab === t[0]) + '">' + esc(t[1]) + "</button>"; }).join("") + "</div>" +
      '<div id="hpBody" class="hp-body"><p class="muted" role="status">Loading...</p></div></div>';
    $("#hpForm").addEventListener("submit", function (e) { e.preventDefault(); H.q = $("#hpQ").value.trim(); H.tab = "browse"; H.slug = null; return draw(); });
    $$("[data-hptab]").forEach(function (b) { b.addEventListener("click", function () { H.tab = b.dataset.hptab; H.slug = null; H.q = ""; var q = $("#hpQ"); if (q) q.value = ""; $$("[data-hptab]").forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); }); draw(); }); });
    return loadList().then(draw);
  };

  function draw() {
    var body = $("#hpBody"); if (!body) return Promise.resolve();
    $$("[data-hptab]").forEach(function (x) { x.setAttribute("aria-pressed", x.dataset.hptab === H.tab ? "true" : "false"); });
    var p;
    if (H.tab === "new") p = drawNew(body);
    else if (H.tab === "contact") p = drawContact(body);
    else if (H.tab === "manage" && isAdmin()) p = drawManage(body);
    else if (H.slug) p = drawArticle(body, H.slug);
    else if (H.q) p = drawSearch(body, H.q);
    else p = Promise.resolve(drawBrowse(body));
    return p.catch(function (e) { body.innerHTML = errBlock(e); });
  }
  function bindLinks(root) {
    $$("[data-help]", root).forEach(function (a) { a.addEventListener("click", function (e) { e.preventDefault(); openArticle(a.dataset.help); }); });
    $$("[data-art]", root).forEach(function (b) { b.addEventListener("click", function () { openArticle(b.dataset.art); }); });
  }
  function openArticle(slug) { H.tab = "browse"; H.slug = slug; H.q = ""; var q = $("#hpQ"); if (q) q.value = ""; draw(); window.scrollTo(0, 0); }

  function drawBrowse(body) {
    var cats = H.list || [];
    body.innerHTML = cats.length ? '<div class="hp-cats">' + cats.map(function (c) {
      return '<section class="panel" aria-label="' + esc(c.title) + '"><h2>' + esc(c.title) + '</h2><div class="hint">' + esc(c.blurb || "") + "</div><ul>" +
        c.articles.map(function (a) { return '<li><button type="button" class="hp-link" data-art="' + esc(a.slug) + '">' + esc(a.title) + "</button></li>"; }).join("") + "</ul></section>";
    }).join("") + "</div>" : '<div class="panel empty">No help articles are published yet.</div>';
    bindLinks(body);
  }

  function drawSearch(body, q) {
    return rpc("help_hub_search", { p_app: APP, p_q: q, p_limit: 20 }).then(function (rows) {
      rows = rows || [];
      body.innerHTML = '<p class="hp-meta">' + rows.length + " result" + (rows.length === 1 ? "" : "s") + " for <b>" + esc(q) + '</b>. <button type="button" class="hp-link" id="hpClear">Show all topics</button></p>' +
        (rows.length ? '<ul class="hp-res">' + rows.map(function (r) {
          return '<li><button type="button" class="hp-link" data-art="' + esc(r.slug) + '"><b>' + esc(r.title) + '</b></button><div class="hp-meta">' + esc(r.category) + "</div><div>" + esc(r.summary || "") + "</div></li>";
        }).join("") + "</ul>" : '<div class="panel empty" style="margin-top:10px">Nothing matches. Try one or two plain words, or <button type="button" class="hp-link" id="hpToContact">ask support</button>.</div>');
      bindLinks(body);
      var c = $("#hpClear"); if (c) c.addEventListener("click", function () { H.q = ""; $("#hpQ").value = ""; draw(); });
      var t = $("#hpToContact"); if (t) t.addEventListener("click", function () { H.tab = "contact"; draw(); });
    });
  }

  function drawArticle(body, slug) {
    return rpc("help_hub_article", { p_app: APP, p_slug: slug }).then(function (a) {
      if (!a) { body.innerHTML = '<div class="panel empty">That article is not available. <button type="button" class="hp-link" id="hpBack">Back to all topics</button></div>'; $("#hpBack").addEventListener("click", function () { H.slug = null; draw(); }); return; }
      var voted = store.get("help.voted." + a.slug, null);
      body.innerHTML = '<p class="hp-meta"><button type="button" class="hp-link" id="hpBack">All topics</button> / ' + esc(a.category.title) + "</p>" +
        '<article class="panel"><div class="head"><h2 style="margin:0">' + esc(a.title) + "</h2>" + (isAdmin() ? '<button type="button" class="btn ghost sm" id="hpEdit">Edit this article</button>' : "") + "</div>" +
        '<p class="hp-meta">For ' + esc(a.audience === "all" ? "everyone" : a.audience === "staff" ? "staff app users" : "hub admins") + " - updated " + esc(fmtD(a.updated_at)) + " - version " + esc(a.version) + "</p>" +
        renderMarkup(a.body) +
        '<hr><div id="hpVote" role="group" aria-label="Was this helpful?"><b>Was this helpful?</b> ' +
        (voted ? '<span class="muted">Thanks, you said ' + esc(voted) + ".</span>" : '<button type="button" class="btn ghost sm" data-vote="yes">Yes</button> <button type="button" class="btn ghost sm" data-vote="no">No</button>') + "</div>" +
        '<p class="hint">Still stuck? <button type="button" class="hp-link" id="hpAsk">Contact support</button></p></article>' +
        (a.related && a.related.length ? '<section class="panel"><h3>Related</h3><ul class="hp-res">' + a.related.map(function (r) { return '<li><button type="button" class="hp-link" data-art="' + esc(r.slug) + '">' + esc(r.title) + "</button></li>"; }).join("") + "</ul></section>" : "");
      bindLinks(body);
      $("#hpBack").addEventListener("click", function () { H.slug = null; draw(); });
      $("#hpAsk").addEventListener("click", function () { H.tab = "contact"; H.about = a.slug; draw(); });
      $$("[data-vote]", body).forEach(function (b) {
        on(b, "click", function () {
          var yes = b.dataset.vote === "yes";
          return rpc("help_vote", { p_app: APP, p_slug: a.slug, p_helpful: yes }).then(function () {
            store.set("help.voted." + a.slug, yes ? "yes" : "no");
            $("#hpVote").innerHTML = "<b>Was this helpful?</b> <span class=\"muted\">Thanks, you said " + (yes ? "yes" : "no") + ".</span>";
          });
        });
      });
      var ed = $("#hpEdit"); if (ed) on(ed, "click", function () { return rpc("admin_help_list", { p_app: APP }).then(function (d) { var r = d.articles.find(function (x) { return x.slug === a.slug; }); return r ? editArticle(r.id, d.categories) : null; }); });
    });
  }

  function drawNew(body) {
    return rpc("help_whats_new", { p_app: APP, p_limit: 20 }).then(function (rows) {
      rows = rows || [];
      body.innerHTML = rows.length ? rows.map(function (r) {
        return '<section class="panel"><h2>' + esc(r.title) + '</h2><div class="hp-meta">' + esc(fmtD(r.published_at)) + "</div>" + renderMarkup(r.body) + "</section>";
      }).join("") : '<div class="panel empty">Nothing new to report yet.</div>';
    });
  }

  // ---- Contact support: stores a request, sends no email, shows the brand support email
  function drawContact(body) {
    var me = (window.SB && SB.email && SB.email()) || "";
    var about = H.about || null; H.about = null;
    body.innerHTML = '<section class="panel"><h2>Contact support</h2>' +
      '<div class="notice" role="status">This form <b>saves your request in the hub</b> for an admin to read. <b>No email is sent from here.</b>' +
      (H.support ? ' To write directly, use <a href="mailto:' + esc(H.support) + '">' + esc(H.support) + "</a>." : "") + " On event day, call your lead instead of using a form.</div>" +
      '<form id="hpC" class="form" novalidate>' + fld("hc_name", "Your name", "text", "") + fld("hc_email", "Your email (so support can reply)", "email", me, { required: true }) +
      fld("hc_sub", "Subject", "text", about ? "Question about: " + (slugTitle(about) || about) : "", { required: true, wide: true, attrs: ' maxlength="160"' }) +
      fld("hc_msg", "What went wrong, and what did you expect?", "textarea", "", { required: true, wide: true, attrs: ' rows="6" maxlength="4000"', hint: "Include the page you were on and what you tried. Never type a password or card number." }) +
      '<p class="err wide" id="hcErr" role="alert"></p><div class="btns wide"><button type="submit" class="btn" id="hcGo">Submit request</button></div></form><div id="hcOut"></div></section>';
    $("#hpC").addEventListener("submit", busy($("#hcGo"), function () {
      $("#hcErr").textContent = "";
      var email = v(body, "hc_email"), sub = v(body, "hc_sub"), msg = v(body, "hc_msg");
      if (!A.EMAIL_RE.test(email)) { $("#hcErr").textContent = "Enter a valid email."; return; }
      if (sub.length < 3) { $("#hcErr").textContent = "Add a short subject."; return; }
      if (msg.length < 5) { $("#hcErr").textContent = "Tell us what is wrong."; return; }
      return rpc("help_contact", { p_app: APP, p_name: v(body, "hc_name") || null, p_email: email, p_subject: sub, p_message: msg, p_view: A.state.view || null, p_article: about }).then(function (r) {
        if (r && r.support_email) H.support = r.support_email;
        $("#hcOut").innerHTML = '<div class="notice" role="status">Saved. Nothing was emailed. ' + (H.support ? "Support can also be reached at " + esc(H.support) + "." : "") + "</div>";
        $("#hpC").reset();
      }).catch(function (er) { $("#hcErr").textContent = er.message || "Could not save the request"; });
    }));
    return Promise.resolve();
  }

  // ===================================================================================== admin: manage
  var MARKUP_HINT = "Formatting: ## Heading, ### Subheading, - bullet, 1. step, > note, **bold**, `code`, [text](help:article-slug), [text](https://...). Blank line = new paragraph. No HTML.";
  function drawManage(body) {
    return Promise.all([rpc("admin_help_list", { p_app: APP }), rpc("admin_help_requests", { p_app: APP, p_status: "open" }), rpc("admin_help_whats_new_list", { p_app: APP })]).then(function (r) {
      var d = r[0], reqs = r[1] || [], news = r[2] || [], cats = {}; d.categories.forEach(function (c) { cats[c.slug] = c.title; });
      body.innerHTML = '<section class="panel"><div class="head"><h2>Articles</h2><div class="btns"><button type="button" class="btn" id="mgNew">New article</button><button type="button" class="btn ghost" id="mgCat">New category</button></div></div>' +
        '<p class="hint">Saving never publishes. An article marked review (refunds, tax, disputes, privacy) should be read by a manager before you publish it. Editing an article marks it hand-edited, so re-running the seed never overwrites it.</p>' +
        '<div class="tablewrap"><table><thead><tr><th scope="col">Title</th><th scope="col">Category</th><th scope="col">For</th><th scope="col">Status</th><th scope="col" class="num">Version</th><th scope="col" class="num">Helpful</th><th scope="col">Updated</th><th scope="col"></th></tr></thead><tbody>' +
        d.articles.map(function (a) {
          return "<tr><td>" + esc(a.title) + (a.needs_review ? " " + pill("review", "warn") : "") + '<div class="muted mono">' + esc(a.slug) + (a.view_key ? " - page: " + esc(a.view_key) : "") + "</div></td><td>" + esc(cats[a.category] || a.category) + "</td><td>" + esc(a.audience) + "</td><td>" +
            (a.published ? pill("published", "ok") : pill("draft", "warn")) + '</td><td class="num">' + esc(a.version) + '</td><td class="num">' + esc(a.helpful_yes) + " yes / " + esc(a.helpful_no) + " no</td><td>" + esc(fmtD(a.updated_at)) +
            '</td><td><button type="button" class="btn ghost sm" data-mg-edit="' + esc(a.id) + '">Edit</button> <button type="button" class="btn ghost sm" data-mg-pub="' + esc(a.id) + '" data-to="' + (a.published ? "0" : "1") + '">' + (a.published ? "Unpublish" : "Publish") +
            '</button> <button type="button" class="btn ghost sm" data-mg-hist="' + esc(a.id) + '">History</button></td></tr>';
        }).join("") + "</tbody></table></div></section>" +
        '<section class="panel"><h2>Support requests (' + reqs.length + ' open)</h2>' + (reqs.length ? '<div class="tablewrap"><table><thead><tr><th scope="col">When</th><th scope="col">From</th><th scope="col">Subject</th><th scope="col">Message</th><th scope="col"></th></tr></thead><tbody>' +
        reqs.map(function (q) { return "<tr><td>" + esc(A.fmtDT(q.created_at)) + "</td><td>" + esc(q.name || "") + '<div class="muted">' + esc(q.email) + "</div></td><td>" + esc(q.subject) + (q.article_slug ? '<div class="muted">about ' + esc(q.article_slug) + "</div>" : "") + "</td><td>" + esc(q.message) +
          '</td><td><button type="button" class="btn ghost sm" data-mg-close="' + esc(q.id) + '">Mark closed</button></td></tr>'; }).join("") + "</tbody></table></div>" : '<p class="muted">No open requests.</p>') + "</section>" +
        '<section class="panel"><div class="head"><h2>What\'s new entries</h2><button type="button" class="btn ghost" id="mgNewsNew">New entry</button></div>' +
        (news.length ? '<ul class="hp-res">' + news.map(function (n) { return "<li><b>" + esc(n.title) + "</b> " + (n.published ? pill("published", "ok") : pill("draft", "warn")) + ' <button type="button" class="btn ghost sm" data-mg-news="' + esc(n.id) + '">Edit</button></li>'; }).join("") + "</ul>" : '<p class="muted">None yet.</p>') + "</section>";
      on("mgNew", "click", function () { return editArticle(null, d.categories); });
      on("mgCat", "click", function () { return editCategory(); });
      on("mgNewsNew", "click", function () { return editNews(null); });
      $$("[data-mg-edit]").forEach(function (b) { on(b, "click", function () { return editArticle(b.dataset.mgEdit, d.categories); }); });
      $$("[data-mg-pub]").forEach(function (b) { on(b, "click", function () {
        var to = b.dataset.to === "1", row = d.articles.find(function (x) { return x.id === b.dataset.mgPub; });
        var go = function () { return rpc("admin_help_set_published", { p_app: APP, p_id: b.dataset.mgPub, p_published: to }).then(function () { H.list = null; toast(to ? "Published" : "Unpublished"); return drawManage(body); }); };
        if (to && row && row.needs_review) return confirmAction({ title: "Publish a review article?", reason: false, confirmLabel: "Publish", message: "This article touches refunds, tax, disputes or privacy. Confirm a manager has read it." }).then(function (ok) { if (ok) return go(); });
        return go();
      }); });
      $$("[data-mg-hist]").forEach(function (b) { on(b, "click", function () { return rpc("admin_help_versions", { p_app: APP, p_id: b.dataset.mgHist }).then(function (vs) {
        return openDialog({ title: "Earlier versions", wide: true, body: vs.length ? vs.map(function (x) { return "<h3>Version " + esc(x.version) + " - " + esc(A.fmtDT(x.saved_at)) + '</h3><pre style="white-space:pre-wrap;max-height:200px;overflow:auto">' + esc(x.body) + "</pre>"; }).join("") : "<p>No earlier versions: this article has not been edited.</p>" });
      }); }); });
      $$("[data-mg-close]").forEach(function (b) { on(b, "click", function () { return rpc("admin_help_set_request_status", { p_app: APP, p_id: Number(b.dataset.mgClose), p_status: "closed" }).then(function () { toast("Closed"); return drawManage(body); }); }); });
      $$("[data-mg-news]").forEach(function (b) { on(b, "click", function () { return editNews(news.find(function (x) { return x.id === b.dataset.mgNews; })); }); });
    });
  }

  function editArticle(id, cats) {
    return (id ? rpc("admin_help_get", { p_app: APP, p_id: id }) : Promise.resolve({ audience: "admin", category: (cats[0] || {}).slug, tags: [], sort: 0 })).then(function (a) {
      return openDialog({
        title: id ? "Edit article" : "New article", wide: true,
        body: '<div class="form">' + fld("ha_title", "Title", "text", a.title || "", { required: true, wide: true, attrs: ' maxlength="160"' }) +
          fld("ha_slug", "Short name for links", "text", a.slug || "", { required: true, hint: "Lower case letters, numbers and dashes" }) +
          fld("ha_cat", "Category", "select", a.category, { options: cats.map(function (c) { return [c.slug, c.title]; }) }) +
          fld("ha_aud", "Who sees it", "select", a.audience, { options: [["admin", "Hub admins only"], ["staff", "Staff app users"], ["all", "Everyone (hub and staff app)"]], hint: "Staff and everyone articles can be read by the staff app without a hub sign-in once published" }) +
          fld("ha_view", "Hub page it explains", "text", a.view_key || "", { hint: "Optional. The page name the ? button uses, for example orders" }) +
          fld("ha_sort", "Order in its category", "number", a.sort == null ? 0 : a.sort, { attrs: ' step="1"' }) +
          fld("ha_tags", "Search tags", "text", (a.tags || []).join(", "), { wide: true, hint: "Comma separated" }) +
          fld("ha_sum", "One-line summary", "text", a.summary || "", { wide: true, attrs: ' maxlength="300"' }) +
          fld("ha_body", "Article text", "textarea", a.body || "", { required: true, wide: true, attrs: ' rows="16" spellcheck="true"', hint: MARKUP_HINT }) +
          fld("ha_rev", "Needs a manager's review before publishing", "check", !!a.needs_review, { wide: true }) +
          fld("ha_why", "What changed (optional)", "text", "", { wide: true }) + "</div>",
        buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
        validate: function (b) { if (v(b, "ha_title").length < 3) return "The title needs at least 3 characters."; if (!/^[a-z0-9-]{2,80}$/.test(v(b, "ha_slug"))) return "Short name: 2 to 80 lower case letters, numbers or dashes."; if (!v(b, "ha_body")) return "Write the article text."; if (/<[A-Za-z\/!?]/.test(v(b, "ha_body"))) return "HTML is not allowed. Use the simple formatting listed under the box."; },
        collect: function (b) { return { id: id || null, title: v(b, "ha_title"), slug: v(b, "ha_slug"), category: v(b, "ha_cat"), audience: v(b, "ha_aud"), view_key: v(b, "ha_view") || null, sort: Number(v(b, "ha_sort") || 0),
          tags: v(b, "ha_tags").split(",").map(function (x) { return x.trim(); }).filter(Boolean), summary: v(b, "ha_sum"), body: $("#ha_body", b).value, needs_review: v(b, "ha_rev"), _reason: v(b, "ha_why") || null }; }
      }).then(function (art) {
        if (!art) return;
        return rpc("admin_help_save_article", { p_app: APP, p_article: art }).then(function () { H.list = null; toast("Saved as a draft change. Use Publish to make it visible."); H.tab = "manage"; H.slug = null; return draw(); });
      });
    });
  }
  function editCategory() {
    return openDialog({ title: "New category", body: '<div class="form">' + fld("hk_t", "Title", "text", "", { required: true }) + fld("hk_s", "Short name", "text", "", { required: true, hint: "Lower case letters, numbers and dashes" }) + fld("hk_b", "Short description", "text", "", { wide: true }) + fld("hk_o", "Order", "number", 50, { attrs: ' step="1"' }) + "</div>",
      buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (!v(b, "hk_t")) return "Enter a title."; if (!/^[a-z0-9-]{2,60}$/.test(v(b, "hk_s"))) return "Short name: 2 to 60 lower case letters, numbers or dashes."; },
      collect: function (b) { return { title: v(b, "hk_t"), slug: v(b, "hk_s"), blurb: v(b, "hk_b"), sort: Number(v(b, "hk_o") || 0) }; } }).then(function (c) {
      if (!c) return; return rpc("admin_help_save_category", { p_app: APP, p_cat: c }).then(function () { H.list = null; toast("Category saved"); return draw(); }); });
  }
  function editNews(n) {
    n = n || {};
    return openDialog({ title: n.id ? "Edit entry" : "New What's new entry", body: '<div class="form">' + fld("hn_t", "Title", "text", n.title || "", { required: true, wide: true }) + fld("hn_b", "Text", "textarea", n.body || "", { wide: true, attrs: ' rows="5"', hint: MARKUP_HINT }) + fld("hn_p", "Published (visible to everyone who can read Help)", "check", !!n.published, { wide: true }) + "</div>",
      buttons: [{ label: "Save", value: "ok" }, { label: "Cancel", value: "cancel", cls: "ghost" }],
      validate: function (b) { if (v(b, "hn_t").length < 3) return "Add a short title."; if (/<[A-Za-z\/!?]/.test($("#hn_b", b).value)) return "HTML is not allowed."; },
      collect: function (b) { return { id: n.id || null, title: v(b, "hn_t"), body: $("#hn_b", b).value, published: v(b, "hn_p") }; } }).then(function (it) {
      if (!it) return; return rpc("admin_help_save_whats_new", { p_app: APP, p_item: it }).then(function () { toast("Saved"); return draw(); }); });
  }

  // ===================================================================================== shared "?" button + menu item
  function openForCurrentView() {
    var view = A.state.view;
    if (view === "help") { H.tab = "browse"; H.slug = null; return VIEWS.help(); }
    return rpc("help_hub_for_view", { p_app: APP, p_view: view }).then(function (slug) {
      H.pending = slug ? { slug: slug, from: view } : null;
      if (!slug) { H.tab = "browse"; H.slug = null; toast("There is no article for this page yet. Showing all topics."); }
      A.go("help");
    }).catch(function (e) { toast(e.message || "Help is not available right now"); });
  }
  function install() {
    var top = $(".topright"), out = $("#signOut");
    if (top && !$("#helpBtn")) {
      var b = document.createElement("button");
      b.type = "button"; b.id = "helpBtn"; b.className = "btn ghost sm onnavy"; b.textContent = "?"; b.setAttribute("aria-label", "Help for this page"); b.title = "Help for this page";
      b.addEventListener("click", function () { return openForCurrentView(); });
      top.insertBefore(b, out || null);
    }
    var nav = $("nav.side");
    if (nav && !$('nav.side [data-view="help"]')) {
      var nb = document.createElement("button"); nb.type = "button"; nb.dataset.view = "help"; nb.textContent = "Help";
      nb.addEventListener("click", function () { H.tab = "browse"; H.slug = null; H.q = ""; A.go("help"); });
      var ask = $('nav.side [data-view="ask"]'); nav.insertBefore(nb, ask || nav.firstChild);
    }
  }
  install();
})();
