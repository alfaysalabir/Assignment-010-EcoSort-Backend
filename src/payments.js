import Stripe from "stripe";
import mongoose from "mongoose";
import { Pickup } from "./models.js";
import { toCustomer, toOperator } from "./notify.js";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

const Payment = mongoose.model("Payment", new mongoose.Schema({
  transactionId: { type: String, unique: true },
  reference: String,
  pickupId: String,
  customerId: String,
  requestNo: String,
  amount: Number,
  method: { type: String, default: "Stripe" },
  status: { type: String, default: "PENDING" },
  paidAt: Date,
}, { timestamps: true }));

// Stripe থেকে পাওয়া session যাচাই করে PAID করা হয়। দুইবার চললেও সমস্যা নেই।
async function settle(session) {
  if (session.payment_status !== "paid") return false;
  const pickup = await Pickup.findById(session.metadata.pickupId);
  if (!pickup || session.currency !== "bdt" || session.amount_total !== Math.round(pickup.finalFee * 100)) return false;
  await Payment.updateOne({ transactionId: session.id },
    { status: "PAID", reference: session.payment_intent, paidAt: new Date(session.created * 1000) });
  const { modifiedCount } = await Pickup.updateOne({ _id: pickup.id, status: "AWAITING_PAYMENT" }, { status: "PAID", paymentStatus: "PAID" });
  if (modifiedCount) await Promise.all([toCustomer(pickup, "Payment completed"), toOperator(pickup, "Payment received")]);
  return true;
}

async function fail(session) {
  await Payment.updateOne({ transactionId: session.id, status: { $ne: "PAID" } }, { status: "FAILED" });
  await Pickup.updateOne({ _id: session.metadata.pickupId, paymentStatus: { $ne: "PAID" } }, { paymentStatus: "FAILED" });
}

export async function webhook(req, res) {
  const event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET);
  if (event.type === "checkout.session.completed") await settle(event.data.object);
  if (event.type === "checkout.session.expired") await fail(event.data.object);
  res.json({ received: true });
}

export function paymentRoutes(app, auth) {
  app.post("/api/payments/checkout/:id", auth("customer"), async (req, res) => {
    const pickup = await Pickup.findOne({ _id: req.params.id, customerId: req.user.id, status: "AWAITING_PAYMENT" });
    if (!pickup || !(pickup.finalFee > 0)) return res.status(400).json({ message: "Nothing to pay" });

    // আগের session খোলা থাকলে সেটিই আবার ব্যবহার হবে
    if (pickup.stripeSessionId) {
      const old = await stripe.checkout.sessions.retrieve(pickup.stripeSessionId);
      if (await settle(old)) return res.status(400).json({ message: "Already paid" });
      if (old.status === "open") {
        await Pickup.updateOne({ _id: pickup.id }, { paymentStatus: "PENDING" });
        return res.json({ url: old.url });
      }
      if (old.status === "complete") return res.status(400).json({ message: "Payment is processing" });
    }

    const back = `${process.env.CLIENT_URL}/dashboard/payment-result?session_id={CHECKOUT_SESSION_ID}`;
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [{ quantity: 1, price_data: {
        currency: "bdt", unit_amount: Math.round(pickup.finalFee * 100),
        product_data: { name: `Waste collection ${pickup.requestNo}` },
      } }],
      metadata: { pickupId: pickup.id, customerId: req.user.id },
      success_url: back,
      cancel_url: `${back}&cancelled=1`,
    }, { idempotencyKey: `${pickup.id}-${pickup.stripeSessionId || "first"}` });

    await Payment.updateOne({ transactionId: session.id },
      { pickupId: pickup.id, customerId: req.user.id, requestNo: pickup.requestNo, amount: pickup.finalFee },
      { upsert: true });
    await Pickup.updateOne({ _id: pickup.id }, { stripeSessionId: session.id, paymentStatus: "PENDING" });
    res.json({ url: session.url });
  });

  app.get("/api/payments/verify/:sessionId", auth("customer"), async (req, res) => {
    const session = await stripe.checkout.sessions.retrieve(req.params.sessionId);
    if (session.metadata.customerId !== req.user.id) return res.status(403).json({ message: "Access denied" });
    const paid = await settle(session);
    if (!paid && session.payment_status !== "paid") await fail(session);
    res.json({ paid, pickupId: session.metadata.pickupId });
  });

  app.get("/api/payments", auth("customer"), async (req, res) =>
    res.json(await Payment.find({ customerId: req.user.id }).sort("-createdAt")));
}
