require("dotenv").config();

const express = require("express");
const cors = require("cors");
const { admin, db } = require("./firebase");
const rzp = require("./razorpay");
const webhookHandler = require("./webhook");

const app = express();
app.use(cors());

// Webhook ko raw body chahiye (signature verify ke liye) — isliye express.json se pehle
app.post("/api/webhook", express.raw({ type: "application/json" }), webhookHandler);

app.use(express.json());

app.get("/health", (req, res) => res.json({ ok: true, ts: Date.now() }));

async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: "Token missing" });
    const decoded = await admin.auth().verifyIdToken(token);
    req.uid = decoded.uid;
    next();
  } catch (e) {
    res.status(401).json({ error: "Invalid token" });
  }
}

const PERIOD_MAP = {
  monthly: { period: "monthly", interval: 1 },
  quarterly: { period: "monthly", interval: 3 },
  yearly: { period: "yearly", interval: 1 }
};

app.post("/api/subscriptions", requireAuth, async (req, res) => {
  try {
    const planId = (req.body || {}).planId;
    if (!planId) return res.status(400).json({ error: "planId chahiye" });

    const planRef = db.collection("plans").doc(planId);
    const planSnap = await planRef.get();
    if (!planSnap.exists) return res.status(404).json({ error: "Plan nahi mila" });

    const plan = planSnap.data();
    if (plan.active === false) return res.status(400).json({ error: "Plan band hai" });

    let rzpPlanId = plan.razorpayPlanId;
    if (!rzpPlanId) {
      const p = PERIOD_MAP[plan.interval] || PERIOD_MAP.monthly;
      const created = await rzp.plans.create({
        period: p.period,
        interval: p.interval,
        item: {
          name: plan.name,
          amount: plan.price,
          currency: plan.currency || "INR",
          description: plan.tagline || plan.name
        },
        notes: { firestorePlanId: planId }
      });
      rzpPlanId = created.id;
      await planRef.update({ razorpayPlanId: rzpPlanId });
    }

    const userSnap = await db.collection("users").doc(req.uid).get();
    const user = userSnap.data() || {};

    const subscription = await rzp.subscriptions.create({
      plan_id: rzpPlanId,
      total_count: 100,
      quantity: 1,
      customer_notify: 1,
      notes: { uid: req.uid, planId: planId, planName: plan.name }
    });

    await db
      .collection("users")
      .doc(req.uid)
      .set(
        {
          subscription: {
            status: "pending",
            planId: planId,
            planName: plan.name,
            subscriptionId: subscription.id,
            autoRenew: false,
            updatedAt: Date.now()
          }
        },
        { merge: true }
      );

    res.json({
      subscriptionId: subscription.id,
      keyId: process.env.RAZORPAY_KEY_ID,
      amount: plan.price,
      currency: plan.currency || "INR",
      name: user.name || "",
      email: user.email || "",
      phone: user.phone || ""
    });
  } catch (e) {
    console.error("create subscription error", e);
    res.status(500).json({ error: (e && e.message) || "Subscription create fail" });
  }
});

app.post("/api/subscriptions/cancel", requireAuth, async (req, res) => {
  try {
    const subscriptionId = (req.body || {}).subscriptionId;
    if (!subscriptionId) return res.status(400).json({ error: "subscriptionId chahiye" });

    const ref = db.collection("users").doc(req.uid);
    const snap = await ref.get();
    const sub = (snap.data() || {}).subscription || {};

    if (sub.subscriptionId !== subscriptionId) {
      return res.status(403).json({ error: "Ye subscription tumhari nahi hai" });
    }

    await rzp.subscriptions.cancel(subscriptionId, true);
    await ref.set(
      {
        subscription: Object.assign({}, sub, {
          autoRenew: false,
          updatedAt: Date.now()
        })
      },
      { merge: true }
    );

    res.json({ ok: true });
  } catch (e) {
    console.error("cancel error", e);
    res.status(500).json({ error: (e && e.message) || "Cancel fail" });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("SubPay backend running on " + PORT));
