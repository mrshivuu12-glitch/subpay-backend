const crypto = require("crypto");
const { db } = require("./firebase");

module.exports = async function webhook(req, res) {
  const signature = req.headers["x-razorpay-signature"];
  const expected = crypto
    .createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET)
    .update(req.body)
    .digest("hex");

  if (!signature || expected !== signature) {
    return res.status(400).json({ error: "Invalid signature" });
  }

  let body;
  try {
    body = JSON.parse(req.body.toString("utf8"));
  } catch (e) {
    return res.status(400).json({ error: "Bad JSON" });
  }

  const event = body.event;
  const sub = body.payload && body.payload.subscription && body.payload.subscription.entity;
  const pay = body.payload && body.payload.payment && body.payload.payment.entity;
  const uid = (sub && sub.notes && sub.notes.uid) || (pay && pay.notes && pay.notes.uid);

  try {
    if (sub && uid) {
      const ref = db.collection("users").doc(uid);
      const snap = await ref.get();
      const current = (snap.data() || {}).subscription || {};

      const base = {
        subscriptionId: sub.id,
        planId: (sub.notes && sub.notes.planId) || current.planId || "",
        planName: (sub.notes && sub.notes.planName) || current.planName || "",
        startAt: (sub.current_start || 0) * 1000,
        currentEnd: (sub.current_end || 0) * 1000,
        updatedAt: Date.now()
      };

      if (
        event === "subscription.activated" ||
        event === "subscription.charged" ||
        event === "subscription.resumed"
      ) {
        await ref.set(
          { subscription: Object.assign({}, base, { status: "active", autoRenew: true }) },
          { merge: true }
        );
      } else if (event === "subscription.cancelled") {
        await ref.set(
          { subscription: Object.assign({}, base, { status: "cancelled", autoRenew: false }) },
          { merge: true }
        );
      } else if (
        event === "subscription.completed" ||
        event === "subscription.expired"
      ) {
        await ref.set(
          { subscription: Object.assign({}, base, { status: "expired", autoRenew: false }) },
          { merge: true }
        );
      } else if (
        event === "subscription.halted" ||
        event === "subscription.paused" ||
        event === "subscription.pending"
      ) {
        await ref.set(
          { subscription: Object.assign({}, base, { status: "pending", autoRenew: false }) },
          { merge: true }
        );
      }
    }

    if (pay && uid) {
      const status =
        pay.status === "captured" ? "paid" : pay.status === "failed" ? "failed" : pay.status;

      await db
        .collection("users")
        .doc(uid)
        .collection("payments")
        .doc(pay.id)
        .set(
          {
            planId: (pay.notes && pay.notes.planId) || "",
            planName: (pay.notes && pay.notes.planName) || "",
            razorpayOrderId: pay.order_id || "",
            razorpayPaymentId: pay.id,
            amount: pay.amount || 0,
            currency: pay.currency || "INR",
            status: status,
            createdAt: (pay.created_at || Math.floor(Date.now() / 1000)) * 1000
          },
          { merge: true }
        );
    }

    res.json({ ok: true });
  } catch (e) {
    console.error("webhook error", e);
    res.status(500).json({ error: "Webhook processing failed" });
  }
};
