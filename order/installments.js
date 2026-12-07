/* Installments add-on for the WEB order page (2026-11-27). DRAFT FOR FINANCE REVIEW. Stripe TEST mode only.
   shared/checkout.js calls AudrainInstallments.mount(ctx) once the card screen is showing. This file does nothing unless the DATABASE says this order may pay in
   installments (tix.pp_checkout_offer: switch pp_checkout ON, a plan template set, test/demo events only, order big enough). With this file absent, or the switch OFF,
   checkout behaves exactly as before. The deposit goes through the separate plan-checkout function (a PaymentIntent for the deposit only, card saved for the later parts);
   the existing checkout function and webhook are not used for it. Not in the native app (web only). */
(function () {
  "use strict";
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function day(iso) { try { return new Date(iso + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }); } catch (e) { return iso; } }

  function scheduleHtml(off, money) {
    var rows = (off.rows || []).map(function (r, i) {
      return "<tr><td>" + (i === 0 ? "Today (deposit)" : esc(day(r.due_on))) + "</td><td style=\"text-align:right\">" + esc(money(r.amount_cents, off.currency)) + "</td></tr>";
    }).join("");
    return '<table class="acx-plan-table" style="width:100%;border-collapse:collapse;margin:8px 0"><tbody>' + rows + "</tbody></table>";
  }
  function ruleText(off) {
    return off.release_rule === "deposit" ? "Your tickets are issued as soon as the deposit is paid." : "Your tickets are issued when the plan is paid in full.";
  }

  function mount(ctx) {
    var o = ctx.order, box = ctx.box, money = ctx.money;
    if (!o || !box || !ctx.rpc || !ctx.callFunction) return;
    ctx.rpc("tix", "pp_checkout_offer", { p_order_id: o.order_id }).then(function (off) {
      if (!off || !off.eligible) return;
      var anchor = box.querySelector("[data-acx-paybtn]"); if (!anchor) return;
      var wrap = document.createElement("div");
      wrap.className = "acx-plan"; wrap.setAttribute("data-acx-plan", "");
      wrap.style.cssText = "margin-top:14px;padding-top:12px;border-top:1px solid #d7dde3";
      wrap.innerHTML = '<p class="acx-msg" style="margin:0 0 4px"><b>Or pay in installments</b>' + (off.draft ? ' <span style="font-size:12px;opacity:.7">(draft terms, test mode)</span>' : "") + "</p>" +
        '<p class="acx-fine" style="margin:0">Pay ' + esc(money(off.deposit_cents, off.currency)) + " today, then " + ((off.rows || []).length - 1) + " more payments on the dates below, charged to the card you use now. " + esc(ruleText(off)) + "</p>" +
        scheduleHtml(off, money) +
        '<button type="button" class="acx-2nd" data-acx-planbtn>Pay ' + esc(money(off.deposit_cents, off.currency)) + " today and finish in installments</button>";
      anchor.parentNode.insertBefore(wrap, anchor.nextSibling);
      wrap.querySelector("[data-acx-planbtn]").addEventListener("click", function () { start(ctx, off); });
    }).catch(function () { /* never get in the way of the normal payment */ });
  }

  function start(ctx, off) {
    var o = ctx.order, modal = ctx.modal;
    if (modal.locked) return;
    modal.locked = true;
    modal.render({ state: "working", title: "Installments", body: '<div class="acx-spin" aria-hidden="true"></div><p class="acx-msg">Setting up your deposit...</p>' });
    ctx.callFunction("plan-checkout", { order_id: o.order_id, action: "begin" }).then(function (pi) {
      return ctx.loadStripe().then(function (StripeFn) { showPay(ctx, off, pi, StripeFn); });
    }).catch(function (e) {
      modal.locked = false;
      ctx.failed((e && e.message) || "Installments are not available right now. Nothing was charged.", "plan_begin");
    });
  }

  function showPay(ctx, off, pi, StripeFn) {
    var o = ctx.order, modal = ctx.modal, money = ctx.money, req = ctx.req || {};
    var stripe = StripeFn(pi.publishableKey);
    var cs = getComputedStyle(document.documentElement);
    var elements = stripe.elements({ clientSecret: pi.clientSecret, appearance: { theme: "stripe", variables: { colorPrimary: (cs.getPropertyValue("--navy") || "#003057").trim(), borderRadius: "10px", fontFamily: "Figtree, system-ui, sans-serif" } } });
    var box = modal.render({ state: "pay", title: "Pay your deposit", announce: "Pay your deposit of " + money(pi.depositCents, pi.currency),
      body: '<p class="acx-msg"><b>Deposit today: ' + esc(money(pi.depositCents, pi.currency)) + "</b> of " + esc(money(pi.totalCents, pi.currency)) + ".</p>" + scheduleHtml(off, money) +
        '<p class="acx-fine">' + esc(ruleText(off)) + " Test mode: use a Stripe test card.</p>" +
        '<div data-acx-plan-pay></div><p class="acx-err" data-acx-err role="alert" hidden></p>' +
        '<button type="button" class="acx-pay" data-acx-plan-go>Pay ' + esc(money(pi.depositCents, pi.currency)) + " deposit</button>" }, "[data-acx-plan-go]");
    modal.locked = false;
    var payment = elements.create("payment", { layout: "tabs", defaultValues: req.buyer ? { billingDetails: { email: req.buyer.email || "", name: req.buyer.name || "" } } : undefined });
    payment.mount(box.querySelector("[data-acx-plan-pay]"));
    var errEl = box.querySelector("[data-acx-err]"), go = box.querySelector("[data-acx-plan-go]");
    function showErr(m) { errEl.textContent = m; errEl.hidden = false; modal.announce && modal.announce(m); }
    go.addEventListener("click", function () {
      if (modal.locked) return;
      errEl.hidden = true; modal.locked = true; go.disabled = true; go.textContent = "Processing...";
      Promise.resolve(elements.submit ? elements.submit() : {}).then(function (sub) {
        if (sub && sub.error) return { error: sub.error };
        return stripe.confirmPayment({ elements: elements, confirmParams: { return_url: location.origin + location.pathname + "?order_id=" + encodeURIComponent(o.order_id) }, redirect: "if_required" });
      }).then(function (r) {
        if (r && r.error) { modal.locked = false; go.disabled = false; go.textContent = "Pay " + money(pi.depositCents, pi.currency) + " deposit"; return showErr((r.error.message || "Your card was declined.") + " You have not been charged."); }
        var st = r && r.paymentIntent && r.paymentIntent.status;
        if (st !== "succeeded") { modal.locked = false; go.disabled = false; go.textContent = "Pay " + money(pi.depositCents, pi.currency) + " deposit"; return showErr("The payment wasn't completed. You have not been charged."); }
        modal.render({ state: "working", title: "Deposit received", body: '<div class="acx-spin" aria-hidden="true"></div><p class="acx-msg">Setting up your payment plan...</p>' });
        return ctx.callFunction("plan-checkout", { order_id: o.order_id, action: "confirm", payment_intent_id: pi.paymentIntentId }).then(function (res) {
          if (res && res.order_status === "paid") return ctx.afterPayment("paid");          // rule 'deposit': the tickets are issued now
          modal.locked = false;
          var b = modal.render({ state: "paid", title: "Your payment plan is set up",
            body: '<p class="acx-msg">Your deposit of <b>' + esc(money(pi.depositCents, pi.currency)) + "</b> was received.</p>" + scheduleHtml(off, money) +
              '<p class="acx-fine">' + esc(res && res.notice ? res.notice : ruleText(off)) + " Reminders are sent before each payment. This is a test-mode plan.</p>" +
              '<button type="button" class="acx-pay" data-acx-plan-done>Done</button>' }, "[data-acx-plan-done]");
          b.querySelector("[data-acx-plan-done]").addEventListener("click", function () { ctx.finish({ status: "plan", order: o, orderId: o.order_id, plan: res }); });
        });
      }).catch(function (e) {
        modal.locked = false;
        ctx.failed((e && e.message) || "We couldn't finish setting up the plan. If your card was charged, contact us with your order number.", "plan_confirm");
      });
    });
  }

  window.AudrainInstallments = { mount: mount };
})();
