import mongoose from "mongoose";
const { Schema, model } = mongoose;

export const Category = model("Category", new Schema({
  name: { type: String, required: true, unique: true },
  description: { type: String, required: true },
  examples: String,
  image: { type: String, required: true },
  pricePerKg: { type: Number, required: true, min: 0 },
  active: { type: Boolean, default: true },
}));

export const Area = model("Area", new Schema({
  name: { type: String, required: true },
  city: { type: String, required: true },
  description: String,
  active: { type: Boolean, default: true },
}));

export const Center = model("Center", new Schema({
  name: { type: String, required: true },
  location: { type: String, required: true },
  active: { type: Boolean, default: true },
}));

export const Pickup = model("Pickup", new Schema({
  requestNo: { type: String, unique: true },
  customerId: String,
  customerName: String,
  operatorId: String,
  items: [{ categoryId: String, name: String, price: Number, estimatedKg: Number, actualKg: Number, description: String, image: String,
    recyclableKg: Number, nonRecyclableKg: Number, centerName: String, processNote: String,
    processStatus: { type: String, default: "PENDING" } }],
  address: { type: String, required: true },
  areaId: { type: String, required: true },
  date: { type: Date, required: true },
  slot: { type: String, required: true },
  note: String,
  rejectReason: String,
  collectionNote: String,
  proofImage: String,
  stripeSessionId: String,
  scheduledDate: Date,
  scheduledSlot: String,
  collectedAt: Date,
  estimatedFee: Number,
  finalFee: Number,
  status: { type: String, default: "REQUESTED" },
  paymentStatus: { type: String, default: "UNPAID" },
}, { timestamps: true }));
