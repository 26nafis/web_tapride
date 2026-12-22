const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const { getWibParts } = require("./validators");

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_FORMATS = new Set(["jpeg", "png", "webp"]);

function escapeXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function getUploadDir() {
  if (process.env.UPLOAD_DIR) return process.env.UPLOAD_DIR;
  if (process.env.VERCEL || process.env.K_SERVICE || process.env.FUNCTION_TARGET) {
    return path.join("/tmp", "tapride-uploads");
  }
  return path.join(__dirname, "..", "uploads");
}

async function validateAndWatermarkPhoto({
  photoBase64,
  stationCode,
  stationName,
  unitCode,
  userNim,
  trxCode,
}) {
  const match = String(photoBase64 || "").match(/^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/i);
  if (!match) {
    throw new Error("Format gambar tidak didukung. Wajib JPEG, PNG, atau WebP.");
  }

  const rawBuffer = Buffer.from(match[2], "base64");
  if (rawBuffer.length === 0 || rawBuffer.length > MAX_BYTES) {
    throw new Error("Ukuran foto melebihi batas maksimal 5 MB atau kosong.");
  }

  const photoHash = crypto.createHash("sha256").update(rawBuffer).digest("hex");

  const meta = await sharp(rawBuffer).metadata();
  if (!meta.format || !ALLOWED_FORMATS.has(meta.format)) {
    throw new Error("Isi berkas bukan gambar JPEG/PNG/WebP yang valid.");
  }
  const width = meta.width || 0;
  const height = meta.height || 0;
  if (width < 100 || height < 100 || width > 6000 || height > 6000) {
    throw new Error("Dimensi foto tidak wajar (minimal 100x100 px, maksimal 6000x6000 px).");
  }

  const targetWidth = Math.min(Math.max(width, 640), 1280);
  const resized = await sharp(rawBuffer)
    .rotate()
    .resize({ width: targetWidth, withoutEnlargement: false })
    .toBuffer({ resolveWithObject: true });

  const w = resized.info.width;
  const h = resized.info.height;
  const wibTime = getWibParts().formatted;

  const line1 = "TAPRIDE UMY • AUTO-WATERMARK SERVER (LIVE CAMERA)";
  const line2 = `${wibTime}  |  POS: ${stationCode} ${stationName}`;
  const line3 = `UNIT: ${unitCode}  |  NIM: ${userNim}  |  ${trxCode}`;

  const barHeight = Math.max(82, Math.round(h * 0.16));
  const fontSize1 = Math.max(13, Math.round(w * 0.02));
  const fontSize2 = Math.max(12, Math.round(w * 0.018));

  const svgOverlay = Buffer.from(`
    <svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="${h - barHeight}" width="${w}" height="${barHeight}" fill="rgba(16, 69, 48, 0.88)" />
      <text x="18" y="${h - barHeight + Math.round(barHeight * 0.30)}" fill="#7cd9ad" font-family="Arial, sans-serif" font-size="${fontSize1}" font-weight="bold">${escapeXml(line1)}</text>
      <text x="18" y="${h - barHeight + Math.round(barHeight * 0.60)}" fill="#ffffff" font-family="Arial, sans-serif" font-size="${fontSize2}" font-weight="bold">${escapeXml(line2)}</text>
      <text x="18" y="${h - barHeight + Math.round(barHeight * 0.86)}" fill="#d6f5e3" font-family="Arial, sans-serif" font-size="${fontSize2}">${escapeXml(line3)}</text>
    </svg>
  `);

  const uploadDir = getUploadDir();
  fs.mkdirSync(uploadDir, { recursive: true });
  const filename = `ret-${trxCode}-${Date.now()}.jpg`;
  const filePath = path.join(uploadDir, filename);

  await sharp(resized.data)
    .composite([{ input: svgOverlay, top: 0, left: 0 }])
    .jpeg({ quality: 82 })
    .toFile(filePath);

  return {
    photoUrl: `/api/uploads/${filename}`,
    photoHash,
    watermarkedAtWib: wibTime,
  };
}

module.exports = { validateAndWatermarkPhoto, getUploadDir };
