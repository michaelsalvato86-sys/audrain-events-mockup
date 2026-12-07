/* DRAFT text-message opt-in PREVIEW for DEMO events only (backend/120-sms-draft-wording.sql). First draft for counsel's review.
   Shows an UNTICKED checkbox with the draft wording on the details step, but only when every event in the cart is a demo (test) event and the wording is
   not yet approved. A real event never shows it. It collects NO phone number and sends NOTHING (there is no SMS sender); after payment it records that the box
   was ticked or not, on the demo order only (tix.record_sms_optin_draft). Every failure is swallowed: payment and the page are never affected.
   Plain text only (textContent). Dormant when the database answers {"draft": false}. */
(function () {
  "use strict";
  var CFG = window.ORDER_CONFIG || {};
  var client = window.ORDER_CLIENT;
  if (!client || !window.AudrainOrder) return;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var cache = {}, shown = null;   // cache: event id -> promise of the draft answer; shown: {text} while the panel is up

  function cartEventIds() {
    var st = window.AudrainOrder.state, seen = {}, out = [];
    Object.keys(st.cart || {}).forEach(function (id) {
      var t = st.types[id], ev = t && (t.event_id || (t._event && t._event.id));
      if (t && st.cart[id] > 0 && ev && !seen[ev]) { seen[ev] = 1; out.push(ev); }
    });
    return out;
  }
  function ask(ev) {
    if (!cache[ev]) {
      try {
        cache[ev] = Promise.resolve(client.schema("tix").rpc("sms_optin_draft_public", { p_app: CFG.app, p_event: ev })).then(function (r) { return (r && r.data) || { draft: false }; }, function () { return { draft: false }; });
      } catch (e) { cache[ev] = Promise.resolve({ draft: false }); }
    }
    return cache[ev];
  }
  function remove() { var o = $("#sms-draft"); if (o && o.parentNode) o.parentNode.removeChild(o); shown = null; }
  function render() {
    var det = $("#v-details");
    if (!det || det.hidden) { remove(); return; }
    var ids = cartEventIds();
    if (!ids.length) { remove(); return; }
    Promise.all(ids.map(ask)).then(function (rs) {
      var ok = rs.every(function (d) { return d && d.draft === true && d.demo_only === true && d.sms_text; });
      if (!ok) { remove(); return; }
      if ($("#sms-draft")) return;
      var panel = document.createElement("div"); panel.className = "panel"; panel.id = "sms-draft";
      var h = document.createElement("h2"); h.textContent = "Text updates (demo preview)"; panel.appendChild(h);
      var tag = document.createElement("p"); tag.className = "notice"; tag.setAttribute("role", "note");
      tag.textContent = "DRAFT - PENDING COUNSEL REVIEW. Shown on demo events only. This demo does not collect a phone number and sends no text messages.";
      panel.appendChild(tag);
      var lab = document.createElement("label"); lab.className = "check"; lab.style.cssText = "display:flex;gap:10px;align-items:flex-start;margin:12px 0";
      var cb = document.createElement("input"); cb.type = "checkbox"; cb.id = "sms-draft-cb"; cb.checked = false; cb.style.marginTop = "4px";
      var sp = document.createElement("span"); sp.textContent = rs[0].sms_text;
      lab.appendChild(cb); lab.appendChild(sp); panel.appendChild(lab);
      if (rs[0].notice) { var n = document.createElement("p"); n.className = "hint"; n.textContent = rs[0].notice; panel.appendChild(n); }
      var buyer = $("#b-name") && $("#b-name").closest(".panel");
      if (!buyer) return;
      buyer.parentNode.insertBefore(panel, buyer.nextSibling);
      shown = { text: rs[0].sms_text };
    }).catch(function () {});
  }

  function wrap() {
    var C = window.AudrainCheckout; if (!C || typeof C.open !== "function" || C.open.__sms) return;
    var orig = C.open;
    var w = function () {
      var cb = $("#sms-draft-cb"), ticked = !!(shown && cb && cb.checked);
      return orig.apply(this, arguments).then(function (r) {
        if (shown && r && (r.status === "paid" || r.status === "free")) {
          var oid = r.orderId || (r.order && r.order.order_id);
          if (oid) { try { client.schema("tix").rpc("record_sms_optin_draft", { p_order: oid, p_ticked: ticked }).then(function () {}, function () {}); } catch (e) {} }
        }
        return r;
      });
    };
    w.__sms = true; C.open = w;
  }
  wrap();
  var det = document.getElementById("v-details");
  if (det && window.MutationObserver) new MutationObserver(render).observe(det, { attributes: true, attributeFilter: ["hidden"] });
  window.AudrainSmsDraft = { render: render, shown: function () { return !!shown; } };   // test hook
})();
