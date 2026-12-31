import mongoose from "mongoose";

export const Notification = mongoose.model("Notification", new mongoose.Schema({
  userId: String,
  message: String,
  link: String,
  read: { type: Boolean, default: false },
}, { timestamps: true }));

// notification ব্যর্থ হলেও মূল কাজ যেন আটকে না যায়
export async function notify(userId, message, link) {
  if (userId) await Notification.create({ userId, message, link }).catch((e) => console.error(e.message));
}

export async function notifyAdmins(message) {
  const admins = await mongoose.connection.db.collection("user").find({ role: "admin" }).toArray();
  await Promise.all(admins.map((a) => notify(String(a._id), message, "/admin/requests")));
}

export const toCustomer = (doc, message) => notify(doc.customerId, `${message}: ${doc.requestNo}`, `/dashboard/requests/${doc.id}`);
export const toOperator = (doc, message) => notify(doc.operatorId, `${message}: ${doc.requestNo}`, `/operator/requests/${doc.id}`);

export function notificationRoutes(app, auth) {
  app.get("/api/notifications", auth(), async (req, res) =>
    res.json(await Notification.find({ userId: req.user.id }).sort("-createdAt").limit(20)));
  app.patch("/api/notifications/read", auth(), async (req, res) => {
    await Notification.updateMany({ userId: req.user.id }, { read: true });
    res.json({ message: "ok" });
  });
}
