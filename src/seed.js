import "dotenv/config";
import mongoose from "mongoose";
import { Category, Area } from "./models.js";
await mongoose.connect(process.env.MONGODB_URI);
const rows = [["Plastic", "Bottles, containers", 20], ["Paper", "Newspapers, cartons", 12], ["Glass", "Jars, bottles", 10], ["Metal", "Cans, tins", 30]];
await Category.insertMany(rows.map(([name, examples, pricePerKg]) => ({
  name, examples, pricePerKg, description: `${name} collection and recycling`,
  image: `https://placehold.co/600x400/0f3d2e/c9f25c?text=${name}`,
})));
await Area.create({ name: "Town Hall", city: "Mymensingh" });
await mongoose.disconnect();
