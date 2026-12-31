import multer from "multer";
import { v2 as cloudinary } from "cloudinary";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// সর্বোচ্চ ২ MB, শুধু jpg/png/webp
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, ["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)),
});

export function uploadRoutes(app, auth) {
  app.post("/api/upload", auth(), upload.single("image"), async (req, res) => {
    if (!req.file) return res.status(400).json({ message: "Choose a jpg, png or webp image" });
    const data = `data:${req.file.mimetype};base64,${req.file.buffer.toString("base64")}`;
    const result = await cloudinary.uploader.upload(data, { folder: "ecosort", allowed_formats: ["jpg", "png", "webp"] });
    res.json({ url: result.secure_url });
  });
}
