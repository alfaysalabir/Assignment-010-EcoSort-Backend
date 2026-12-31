import "dotenv/config";
import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { Category, Area, Center, Pickup } from "./models.js";
import { webhook, paymentRoutes } from "./payments.js";
import { aiRoutes } from "./ai.js";
import { uploadRoutes } from "./upload.js";
import { statsRoutes } from "./stats.js";
import { notifyAdmins, toCustomer, toOperator, notificationRoutes } from "./notify.js";

const app = express();
app.use(cors({ origin: process.env.CLIENT_URL }));
app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), webhook);
app.use(express.json());

const JWKS = createRemoteJWKSet(new URL(`${process.env.CLIENT_URL}/api/auth/jwks`));

// token যাচাই + role চেক
const auth = (role) => async (req, res, next) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: process.env.CLIENT_URL, audience: process.env.CLIENT_URL,
    });
    req.user = payload;
  } catch {
    return res.status(401).json({ message: "Please login again" });
  }
  if (role && req.user.role !== role) return res.status(403).json({ message: "Access denied" });
  if (role === "operator") {
    const u = await mongoose.connection.db.collection("user").findOne({ _id: new mongoose.Types.ObjectId(req.user.id) });
    if (!u || u.active === false) return res.status(403).json({ message: "Account is deactivated" });
  }
  next();
};

// ---------- Public ----------
app.get("/api/categories", async (req, res) => res.json(await Category.find({ active: true })));
app.get("/api/areas", async (req, res) => res.json(await Area.find({ active: true })));

// ---------- Admin ----------
app.post("/api/admin/categories", auth("admin"), async (req, res) =>
  res.status(201).json(await Category.create(req.body)));

app.patch("/api/admin/categories/:id", auth("admin"), async (req, res) =>
  res.json(await Category.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true })));

app.delete("/api/admin/categories/:id", auth("admin"), async (req, res) => {
  const used = await Pickup.exists({ "items.categoryId": req.params.id });
  if (used) await Category.findByIdAndUpdate(req.params.id, { active: false });
  else await Category.findByIdAndDelete(req.params.id);
  res.json({ message: used ? "Deactivated" : "Deleted" });
});

app.patch("/api/admin/requests/:id/assign", auth("admin"), async (req, res) => {
  const { operatorId } = req.body;
  const operator = mongoose.isValidObjectId(operatorId) && await mongoose.connection.db
    .collection("user").findOne({ _id: new mongoose.Types.ObjectId(operatorId), role: "operator", active: { $ne: false } });
  if (!operator) return res.status(400).json({ message: "Invalid operator" });
  const doc = await Pickup.findOneAndUpdate(
    { _id: req.params.id, status: { $in: ["REQUESTED", "APPROVED", "SCHEDULED"] } },
    { operatorId, status: "APPROVED", $unset: { scheduledDate: 1, scheduledSlot: 1 } }, { new: true });
  if (doc) await Promise.all([toCustomer(doc, "Request approved"), toOperator(doc, "New assignment")]);
  doc ? res.json(doc) : res.status(400).json({ message: "Cannot approve" });
});

app.get("/api/admin/requests", auth("admin"), async (req, res) => {
  const { search, status, payment, operatorId, sort } = req.query;
  const filter = {};
  if (status) filter.status = String(status);
  if (payment) filter.paymentStatus = String(payment);
  if (operatorId) filter.operatorId = String(operatorId);
  if (search) {
    const text = String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = ["requestNo", "customerName"].map((f) => ({ [f]: { $regex: text, $options: "i" } }));
  }
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const [rows, total] = await Promise.all([
    Pickup.find(filter).sort({ createdAt: sort === "oldest" ? 1 : -1 }).skip((page - 1) * 10).limit(10),
    Pickup.countDocuments(filter),
  ]);
  res.json({ rows, total, pages: Math.max(1, Math.ceil(total / 10)) });
});
app.get("/api/admin/categories", auth("admin"), async (req, res) => res.json(await Category.find()));
app.get("/api/admin/areas", auth("admin"), async (req, res) => res.json(await Area.find()));
app.get("/api/admin/operators", auth("admin"), async (req, res) => {
  const list = await mongoose.connection.db.collection("user")
    .find({ role: "operator" }, { projection: { name: 1, email: 1, phone: 1, active: 1 } }).toArray();
  res.json(await Promise.all(list.map(async (o) => ({ ...o,
    assigned: await Pickup.countDocuments({ operatorId: String(o._id) }),
    completed: await Pickup.countDocuments({ operatorId: String(o._id), status: "COMPLETED" }),
  }))));
});

app.patch("/api/admin/operators/:id", auth("admin"), async (req, res) => {
  const { name, phone, active } = req.body;
  const data = {};
  if (name?.trim()) data.name = name.trim();
  if (phone?.trim()) data.phone = phone.trim();
  if (typeof active === "boolean") data.active = active;
  await mongoose.connection.db.collection("user")
    .updateOne({ _id: new mongoose.Types.ObjectId(req.params.id), role: "operator" }, { $set: data });
  res.json({ message: "Updated" });
});

app.delete("/api/admin/operators/:id", auth("admin"), async (req, res) => {
  const db = mongoose.connection.db;
  const _id = new mongoose.Types.ObjectId(req.params.id);
  const filter = { _id, role: "operator" };
  if (!(await db.collection("user").findOne(filter))) return res.status(404).json({ message: "Not found" });
  if (await Pickup.exists({ operatorId: req.params.id })) {
    await db.collection("user").updateOne(filter, { $set: { active: false } });
    return res.json({ message: "Deactivated (has records)" });
  }
  await Promise.all([db.collection("user").deleteOne(filter),
    db.collection("account").deleteMany({ userId: _id }), db.collection("session").deleteMany({ userId: _id })]);
  res.json({ message: "Deleted" });
});

app.post("/api/admin/areas", auth("admin"), async (req, res) => res.status(201).json(await Area.create(req.body)));
app.patch("/api/admin/areas/:id", auth("admin"), async (req, res) =>
  res.json(await Area.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true })));
app.delete("/api/admin/areas/:id", auth("admin"), async (req, res) => {
  const used = await Pickup.exists({ areaId: req.params.id });
  if (used) await Area.findByIdAndUpdate(req.params.id, { active: false });
  else await Area.findByIdAndDelete(req.params.id);
  res.json({ message: used ? "Deactivated" : "Deleted" });
});

app.patch("/api/admin/requests/:id/reject", auth("admin"), async (req, res) => {
  if (!req.body.reason?.trim()) return res.status(400).json({ message: "Reason required" });
  const doc = await Pickup.findOneAndUpdate(
    { _id: req.params.id, status: { $in: ["REQUESTED", "APPROVED", "SCHEDULED"] } },
    { status: "REJECTED", rejectReason: req.body.reason }, { new: true });
  if (doc) await toCustomer(doc, "Request rejected");
  doc ? res.json(doc) : res.status(400).json({ message: "Cannot reject" });
});

app.get("/api/admin/centers", auth("admin"), async (req, res) => res.json(await Center.find()));
app.post("/api/admin/centers", auth("admin"), async (req, res) => res.status(201).json(await Center.create(req.body)));
app.patch("/api/admin/centers/:id", auth("admin"), async (req, res) =>
  res.json(await Center.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true })));
app.delete("/api/admin/centers/:id", auth("admin"), async (req, res) => {
  const center = await Center.findById(req.params.id);
  const used = center && await Pickup.exists({ "items.centerName": center.name });
  if (used) await center.set({ active: false }).save();
  else await center?.deleteOne();
  res.json({ message: used ? "Deactivated" : "Deleted" });
});

app.patch("/api/admin/requests/:id/cancel", auth("admin"), async (req, res) => {
  const doc = await Pickup.findOneAndUpdate(
    { _id: req.params.id, status: { $in: ["REQUESTED", "APPROVED", "SCHEDULED"] } },
    { status: "CANCELLED" }, { new: true });
  if (!doc) return res.status(400).json({ message: "Cannot cancel" });
  await Promise.all([toCustomer(doc, "Request cancelled"), toOperator(doc, "Request cancelled")]);
  res.json(doc);
});

// ---------- Customer ----------
app.post("/api/requests", auth("customer"), async (req, res) => {
  const { items = [], address, areaId, date, slot, note } = req.body;
  if (!items.length || items.some((i) => !(Number(i.estimatedKg) > 0)))
    return res.status(400).json({ message: "Select category and enter weight" });
  if (!(await Area.exists({ _id: areaId, active: true })))
    return res.status(400).json({ message: "Area not available" });

  // দাম frontend থেকে নয়, database থেকে নেওয়া হয়
  const saved = [];
  for (const i of items) {
    const c = await Category.findOne({ _id: i.categoryId, active: true });
    if (!c) return res.status(400).json({ message: "Category not available" });
    saved.push({ categoryId: c.id, name: c.name, price: c.pricePerKg, estimatedKg: Number(i.estimatedKg), description: i.description, image: i.image });
  }
  const doc = await Pickup.create({
    requestNo: `ECO-${new mongoose.Types.ObjectId()}`,
    customerId: req.user.id, customerName: req.user.name,
    items: saved, address, areaId, date, slot, note,
    estimatedFee: saved.reduce((s, i) => s + i.price * i.estimatedKg, 0),
  });
  await notifyAdmins(`New collection request: ${doc.requestNo}`);
  res.status(201).json(doc);
});

app.get("/api/requests", auth("customer"), async (req, res) =>
  res.json(await Pickup.find({ customerId: req.user.id }).sort("-createdAt")));

app.patch("/api/requests/:id/cancel", auth("customer"), async (req, res) => {
  const doc = await Pickup.findOneAndUpdate(
    { _id: req.params.id, customerId: req.user.id, status: { $in: ["REQUESTED", "APPROVED", "SCHEDULED"] } },
    { status: "CANCELLED" }, { new: true });
  doc ? res.json(doc) : res.status(400).json({ message: "Cannot cancel" });
});

app.get("/api/requests/:id", auth("customer"), async (req, res) => {
  const doc = await Pickup.findOne({ _id: req.params.id, customerId: req.user.id }).lean();
  if (!doc) return res.status(404).json({ message: "Request not found" });
  if (doc.operatorId) {
    const op = await mongoose.connection.db.collection("user")
      .findOne({ _id: new mongoose.Types.ObjectId(doc.operatorId) });
    doc.operator = op && { name: op.name, phone: op.phone };
  }
  res.json(doc);
});

paymentRoutes(app, auth);
aiRoutes(app, auth);
notificationRoutes(app, auth);
uploadRoutes(app, auth);
statsRoutes(app, auth);

// ---------- Operator ----------
app.get("/api/operator/requests", auth("operator"), async (req, res) =>
  res.json(await Pickup.find({ operatorId: req.user.id }).sort("-createdAt")));

app.get("/api/operator/requests/:id", auth("operator"), async (req, res) => {
  const doc = await Pickup.findOne({ _id: req.params.id, operatorId: req.user.id }).lean();
  if (!doc) return res.status(404).json({ message: "Request not found" });
  const c = await mongoose.connection.db.collection("user")
    .findOne({ _id: new mongoose.Types.ObjectId(doc.customerId) });
  doc.customer = { name: c?.name, phone: c?.phone, email: c?.email };
  res.json(doc);
});

app.patch("/api/operator/requests/:id/schedule", auth("operator"), async (req, res) => {
  const { date, slot } = req.body;
  if (!date || !slot) return res.status(400).json({ message: "Date and slot required" });
  const doc = await Pickup.findOneAndUpdate(
    { _id: req.params.id, operatorId: req.user.id, status: "APPROVED" },
    { scheduledDate: date, scheduledSlot: slot, status: "SCHEDULED" }, { new: true });
  if (doc) await toCustomer(doc, "Pickup scheduled");
  doc ? res.json(doc) : res.status(400).json({ message: "Cannot schedule" });
});

app.patch("/api/operator/requests/:id/collect", auth("operator"), async (req, res) => {
  const doc = await Pickup.findOne({ _id: req.params.id, operatorId: req.user.id, status: "SCHEDULED" });
  if (!doc) return res.status(400).json({ message: "Cannot collect" });
  for (const item of doc.items) {
    const kg = Number(req.body.weights?.[item.categoryId]);
    if (!(kg >= 0)) return res.status(400).json({ message: `Weight missing: ${item.name}` });
    item.actualKg = kg;
  }
  doc.finalFee = doc.items.reduce((s, i) => s + i.actualKg * i.price, 0);
  doc.collectedAt = new Date();
  doc.collectionNote = req.body.note;
  doc.proofImage = req.body.proofImage;
  doc.status = "AWAITING_PAYMENT";
  await doc.save();
  await toCustomer(doc, "Waste collected, payment due");
  res.json(await doc.save());
});

app.get("/api/operator/centers", auth("operator"), async (req, res) => res.json(await Center.find({ active: true })));

app.patch("/api/operator/requests/:id/recycle", auth("operator"), async (req, res) => {
  const { categoryId, recyclableKg, nonRecyclableKg, centerId, note } = req.body;
  const doc = await Pickup.findOne({ _id: req.params.id, operatorId: req.user.id, status: "PAID" });
  const item = doc?.items.find((i) => i.categoryId === categoryId);
  if (!item) return res.status(400).json({ message: "Cannot record recycling" });

  const yes = Number(recyclableKg), no = Number(nonRecyclableKg);
  if (!(yes >= 0 && no >= 0) || Math.abs(yes + no - item.actualKg) > 0.001)
    return res.status(400).json({ message: `Total must equal ${item.actualKg} kg` });
  const center = centerId ? await Center.findOne({ _id: centerId, active: true }) : null;
  if (centerId && !center) return res.status(400).json({ message: "Center not available" });

  Object.assign(item, { recyclableKg: yes, nonRecyclableKg: no, centerName: center?.name, processNote: note, processStatus: "PROCESSED" });
  res.json(await doc.save());
});

app.patch("/api/operator/requests/:id/complete", auth("operator"), async (req, res) => {
  const doc = await Pickup.findOne({ _id: req.params.id, operatorId: req.user.id, status: "PAID" });
  if (!doc || doc.items.some((i) => i.processStatus !== "PROCESSED"))
    return res.status(400).json({ message: "Process all categories first" });
  doc.status = "COMPLETED";
  await doc.save();
  await toCustomer(doc, "Recycling completed");
  res.json(await doc.save());
});

app.use((err, req, res, next) => res.status(400).json({ message: err.message }));

await mongoose.connect(process.env.MONGODB_URI);
app.listen(process.env.PORT, () => console.log("API running"));
