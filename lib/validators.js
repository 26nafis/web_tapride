const { z } = require("zod");

function sanitizeText(input) {
  return String(input || "")
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/javascript:/gi, "")
    .replace(/on\w+\s*=/gi, "")
    .trim();
}

function formatTokenInput(raw) {
  const clean = String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 6);
  if (clean.length <= 2) return clean;
  return `${clean.slice(0, 2)}-${clean.slice(2)}`;
}

const STUDENT_EMAIL_REGEX = /^[a-z0-9._%+-]+@mail\.umy\.ac\.id$/i;
const STAFF_EMAIL_REGEX = /^[a-z0-9._%+-]+@(mail\.)?umy\.ac\.id$/i;
const NIM_REGEX = /^\d{11}$/;
const NIP_OR_NIM_REGEX = /^\d{8,18}$/;
const TOKEN_CODE_REGEX = /^P[1-9]-[A-Z0-9]{4}$/;
const STATION_CODE_REGEX = /^P[1-9]$/;

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Format email tidak valid.")
    .refine(
      (v) => STAFF_EMAIL_REGEX.test(v),
      "Gunakan email resmi kampus UMY (@mail.umy.ac.id atau @umy.ac.id)."
    ),
  password: z.string().min(6, "Kata sandi minimal 6 karakter."),
});

const registerStudentSchema = z
  .object({
    full_name: z
      .string()
      .transform(sanitizeText)
      .refine((v) => v.length >= 3 && v.length <= 120, "Nama lengkap harus 3–120 karakter."),
    nim: z
      .string()
      .trim()
      .regex(NIM_REGEX, "NIM wajib tepat 11 digit angka sesuai format UMY (contoh: 20240140013)."),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Format email tidak valid.")
      .refine(
        (v) => STUDENT_EMAIL_REGEX.test(v),
        "Registrasi mahasiswa wajib menggunakan email resmi @mail.umy.ac.id."
      ),
    password: z
      .string()
      .min(8, "Kata sandi minimal 8 karakter.")
      .max(72, "Kata sandi maksimal 72 karakter."),
  })
  .strict();

const createStaffSchema = z
  .object({
    full_name: z
      .string()
      .transform(sanitizeText)
      .refine((v) => v.length >= 3 && v.length <= 120, "Nama lengkap harus 3–120 karakter."),
    nim_or_nip: z
      .string()
      .trim()
      .regex(NIP_OR_NIM_REGEX, "NIP/ID petugas wajib 8–18 digit angka."),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Format email tidak valid.")
      .refine(
        (v) => STAFF_EMAIL_REGEX.test(v),
        "Email staf wajib domain kampus (@umy.ac.id atau @mail.umy.ac.id)."
      ),
    role: z.enum(["PETUGAS", "ADMIN_MEKANIK"]),
    password: z.string().min(8, "Kata sandi minimal 8 karakter.").max(72),
  })
  .strict();

const validateQrSchema = z.object({
  token_code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(TOKEN_CODE_REGEX, "Format token tidak valid. Gunakan format P1-84K9."),
});

const borrowLoanSchema = z.object({
  token_code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(TOKEN_CODE_REGEX, "Format token tidak valid. Gunakan format P1-84K9."),
  station_code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(STATION_CODE_REGEX, "Kode gedung/pos tidak valid (P1–P9).")
    .optional(),
  bike_id: z.coerce.number().int().positive("Unit sepeda wajib dipilih."),
  borrow_method: z.enum(["DYNAMIC_QR", "MANUAL_TOKEN"]).default("DYNAMIC_QR"),
  brake_confirmed: z.literal(true, {
    errorMap: () => ({
      message:
        "Anda wajib mencentang konfirmasi kelayakan rem depan/belakang & kesediaan kembali sebelum 18.00 WIB.",
    }),
  }),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
});

const returnQrSchema = z.object({
  token_code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(TOKEN_CODE_REGEX, "Format token tidak valid. Gunakan format P1-84K9."),
  return_method: z.enum(["DYNAMIC_QR", "MANUAL_TOKEN"]).default("DYNAMIC_QR"),
});

const returnPhotoSchema = z.object({
  station_code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(STATION_CODE_REGEX, "Pilih pos pengembalian yang valid (P1–P9)."),
  photo_base64: z
    .string()
    .min(100, "Foto bukti dari kamera langsung wajib diambil.")
    .refine(
      (v) => /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(v),
      "Format foto harus JPEG, PNG, atau WebP hasil tangkapan kamera langsung."
    ),
  capture_source: z.literal("LIVE_CAMERA", {
    errorMap: () => ({
      message: "Unggah dari galeri diblokir. Wajib menggunakan Live Camera-Only.",
    }),
  }),
});

const verifyLoanSchema = z
  .object({
    decision: z.enum(["APPROVE", "REJECT"]),
    rejection_reason: z
      .string()
      .optional()
      .transform((v) => (v ? sanitizeText(v) : undefined)),
  })
  .superRefine((val, ctx) => {
    if (val.decision === "REJECT" && (!val.rejection_reason || val.rejection_reason.length < 10)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["rejection_reason"],
        message: "Alasan penolakan wajib diisi minimal 10 karakter.",
      });
    }
  });

const createTicketSchema = z.object({
  loan_id: z.coerce.number().int().positive("Transaksi TRX wajib dipilih."),
  issue_type: z.enum([
    "REM_BLONG",
    "REM_KURANG_PAKEM",
    "BAN_KEMPES",
    "RANTAI_BERMASALAH",
    "IOT_LOCK_ERROR",
    "LAINNYA",
  ]),
  description: z
    .string()
    .transform(sanitizeText)
    .refine(
      (v) => v.length >= 10 && v.length <= 500,
      "Deskripsi kendala minimal 10 karakter dan maksimal 500 karakter."
    ),
});

const updateTicketSchema = z
  .object({
    status: z.enum(["OPEN", "IN_PROGRESS", "RESOLVED"]),
    resolution_note: z
      .string()
      .optional()
      .transform((v) => (v ? sanitizeText(v) : undefined)),
  })
  .superRefine((val, ctx) => {
    if (val.status === "RESOLVED" && (!val.resolution_note || val.resolution_note.length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["resolution_note"],
        message: "Catatan penyelesaian perbaikan (resolution_note) wajib diisi minimal 5 karakter.",
      });
    }
  });

const unsuspendUserSchema = z.object({
  berita_acara: z
    .string()
    .transform(sanitizeText)
    .refine(
      (v) => v.length >= 10 && v.length <= 500,
      "Berita acara pemulihan akun wajib diisi minimal 10 karakter."
    ),
});

const iotTapKtmSchema = z.object({
  rfid_uid: z.string().trim().min(4, "RFID UID tidak valid.").max(64),
  station_code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(STATION_CODE_REGEX, "Kode pos tidak valid (P1–P9)."),
  bike_unit_code: z.string().trim().toUpperCase().optional(),
  brake_confirmed: z.boolean().default(true),
});

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function getWibParts(date = new Date()) {
  const wib = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const year = wib.getUTCFullYear();
  const month = wib.getUTCMonth() + 1;
  const day = wib.getUTCDate();
  const hour = wib.getUTCHours();
  const minute = wib.getUTCMinutes();
  const sec = wib.getUTCSeconds();
  const pad = (n) => String(n).padStart(2, "0");
  return {
    year,
    month,
    day,
    hour,
    minute,
    formatted: `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(minute)}:${pad(sec)} WIB`,
  };
}

function isOutsideOperationalHours(date = new Date()) {
  const { hour } = getWibParts(date);
  return hour < 6 || hour >= 18;
}

function isPastReturnCutoff(borrowedAt, now = new Date()) {
  const b = getWibParts(borrowedAt);
  const n = getWibParts(now);
  if (n.year > b.year || n.month > b.month || n.day > b.day) return true;
  if (b.hour < 18 && n.hour >= 18) return true;
  return false;
}

function formatZodErrors(issues) {
  const fieldErrors = {};
  for (const issue of issues) {
    const key = issue.path.join(".") || "_root";
    if (!fieldErrors[key]) fieldErrors[key] = issue.message;
  }
  return {
    message: issues[0]?.message || "Data yang dikirim tidak valid.",
    fieldErrors,
  };
}

module.exports = {
  sanitizeText,
  formatTokenInput,
  STUDENT_EMAIL_REGEX,
  STAFF_EMAIL_REGEX,
  NIM_REGEX,
  NIP_OR_NIM_REGEX,
  TOKEN_CODE_REGEX,
  STATION_CODE_REGEX,
  loginSchema,
  registerStudentSchema,
  createStaffSchema,
  validateQrSchema,
  borrowLoanSchema,
  returnQrSchema,
  returnPhotoSchema,
  verifyLoanSchema,
  createTicketSchema,
  updateTicketSchema,
  unsuspendUserSchema,
  iotTapKtmSchema,
  haversineMeters,
  getWibParts,
  isOutsideOperationalHours,
  isPastReturnCutoff,
  formatZodErrors,
};
