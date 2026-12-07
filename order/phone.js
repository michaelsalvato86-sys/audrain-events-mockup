/* OPTIONAL mobile number box on the details step (backend/191-phone-gate.sql). First draft; wording is DRAFT pending counsel review.
   Shown only when an admin has turned "Ask for a number" on for an event in the cart (tix.cx_phone_field) AND the rk_phone_checkout switch is on. The number is used for ONE thing:
   after the order is created and before payment, the database checks it against our block list (tix.set_order_phone). A match cancels the order and releases the hold; the buyer sees a
   neutral message. The number is NOT stored anywhere and is never sent to a tracker. An empty box changes nothing at all. Every other failure is swallowed so payment is never affected.
   Plain text only (textContent). Dormant when the database answers {"ask": false}. Hooks: wraps AudrainCheckout.open (validates the format first) and defines
   window.AudrainPhoneGate.after(order, ctx), which shared/checkout.js calls between order creation and payment when it exists. */
(function () {
  "use strict";
  var CFG = window.ORDER_CONFIG || {};
  var client = window.ORDER_CLIENT;
  if (!client || !window.AudrainOrder) return;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var cache = {}, shown = null, pending = null;   // cache: event id -> promise of the answer; shown: {hint} while the box is up; pending: the number captured at checkout open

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
        cache[ev] = Promise.resolve(client.schema("tix").rpc("cx_phone_field", { p_app: CFG.app, p_event: ev })).then(function (r) { return (r && r.data) || { ask: false }; }, function () { return { ask: false }; });
      } catch (e) { cache[ev] = Promise.resolve({ ask: false }); }
    }
    return cache[ev];
  }
  function remove() { var o = $("#phone-gate"); if (o && o.parentNode) o.parentNode.removeChild(o); shown = null; }
  function validFormat(v) { var d = String(v || "").replace(/[^0-9]/g, ""); return /^\+/.test(String(v).trim()) ? (d.length >= 8 && d.length <= 15) : (d.length === 10 || (d.length === 11 && d.charAt(0) === "1")); }
  function render() {
    var det = $("#v-details");
    if (!det || det.hidden) { remove(); return; }
    var ids = cartEventIds();
    if (!ids.length) { remove(); return; }
    Promise.all(ids.map(ask)).then(function (rs) {
      var one = rs.filter(function (d) { return d && d.ask === true; })[0];
      if (!one) { remove(); return; }
      if ($("#phone-gate")) return;
      var panel = document.createElement("div"); panel.className = "panel"; panel.id = "phone-gate";
      var lab = document.createElement("label"); lab.setAttribute("for", "phone-gate-in"); lab.textContent = one.label || "Mobile number (optional)"; lab.style.cssText = "display:block;font-weight:600;margin-bottom:6px";
      var inp = document.createElement("input"); inp.type = "tel"; inp.id = "phone-gate-in"; inp.autocomplete = "tel"; inp.inputMode = "tel"; inp.maxLength = 24; inp.setAttribute("aria-describedby", "phone-gate-h");
      var hint = document.createElement("p"); hint.className = "hint"; hint.id = "phone-gate-h"; hint.textContent = one.hint || "";
      panel.appendChild(lab); panel.appendChild(inp); panel.appendChild(hint);
      var buyer = $("#b-name") && $("#b-name").closest(".panel");
      if (!buyer) return;
      buyer.parentNode.insertBefore(panel, buyer.nextSibling);
      shown = { hint: one.hint || "" };
    }).catch(function () {});
  }

  function wrap() {
    var C = window.AudrainCheckout; if (!C || typeof C.open !== "function" || C.open.__phone) return;
    var orig = C.open;
    var w = function () {
      var inp = $("#phone-gate-in"), v = shown && inp ? inp.value.trim() : "";
      pending = null;
      if (v) {
        if (!validFormat(v)) return Promise.resolve({ status: "failed", reason: "phone_invalid", message: "Enter the phone number with area code, or leave it blank." });
        pending = v;
      }
      return orig.apply(this, arguments).then(function (r) { pending = null; return r; }, function (e) { pending = null; throw e; });
    };
    w.__phone = true; C.open = w;
  }
  wrap();
  window.AudrainPhoneGate = {
    /* called by shared/checkout.js after create_order succeeded and before payment starts; never rejects */
    after: function (order, ctx) {
      var v = pending; pending = null;
      if (!v || !order || !order.order_id || !ctx || typeof ctx.rpc !== "function") return Promise.resolve({ blocked: false });
      return Promise.resolve(ctx.rpc("tix", "set_order_phone", { p_order: order.order_id, p_phone: v })).then(function (r) {
        if (r && r.ok === false && r.blocked) return { blocked: true, message: r.message || "We cannot complete this order online. Please contact the box office." };
        if (r && r.ok === false && r.invalid) return { blocked: true, message: r.message || "Enter the phone number with area code, or leave it blank." };
        return { blocked: false };
      }, function (e) {
        return /Too many attempts/i.test((e && e.message) || "") ? { blocked: true, message: "Too many attempts. Please try again later." } : { blocked: false };
      });
    }
  };
  var det = document.getElementById("v-details");
  if (det && window.MutationObserver) new MutationObserver(render).observe(det, { attributes: true, attributeFilter: ["hidden"] });
  window.AudrainPhone = { render: render, shown: function () { return !!shown; } };   // test hook
})();
