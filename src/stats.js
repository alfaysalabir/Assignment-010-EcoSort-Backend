import mongoose from "mongoose";
import { Pickup } from "./models.js";

const month = (field) => ({ $dateToString: { format: "%Y-%m", date: field, timezone: "Asia/Dhaka" } });
const group = (id, value = { $sum: 1 }) => ({ $group: { _id: id, value } });
const sorted = { $sort: { _id: 1 } };
const collected = { $match: { collectedAt: { $ne: null } } };
const unwind = { $unwind: "$items" };

export function statsRoutes(app, auth) {
  app.get("/api/admin/stats", auth("admin"), async (req, res) => {
    const users = mongoose.connection.db.collection("user");
    const [[data], revenue, customers, operators] = await Promise.all([
      Pickup.aggregate([{ $facet: {
        status: [group("$status"), sorted],
        monthlyRequests: [group(month("$createdAt")), sorted],
        monthlyWeight: [collected, unwind, group(month("$collectedAt"), { $sum: "$items.actualKg" }), sorted],
        category: [collected, unwind, group("$items.name", { $sum: "$items.actualKg" }), sorted],
        recycling: [unwind, { $match: { "items.processStatus": "PROCESSED" } },
          { $group: { _id: null, yes: { $sum: "$items.recyclableKg" }, no: { $sum: "$items.nonRecyclableKg" } } }],
        centers: [unwind, { $match: { "items.centerName": { $ne: null } } },
          group("$items.centerName", { $sum: "$items.recyclableKg" }), sorted],
        areas: [collected, unwind, group("$areaId", { $sum: "$items.actualKg" }),
          { $addFields: { areaId: { $toObjectId: "$_id" } } },
          { $lookup: { from: "areas", localField: "areaId", foreignField: "_id", as: "area" } },
          { $project: { _id: { $ifNull: [{ $first: "$area.name" }, "Removed area"] }, value: 1 } }],
      } }]),
      mongoose.model("Payment").aggregate([{ $match: { status: "PAID" } }, group(month("$paidAt"), { $sum: "$amount" }), sorted]),
      users.countDocuments({ role: "customer" }),
      users.countDocuments({ role: "operator" }),
    ]);
    res.json({ ...data, revenue, customers, operators });
  });
}
