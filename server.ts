import "dotenv/config";
import express, { NextFunction, Request, Response } from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const NODE_ENV = process.env.NODE_ENV || "development";

const AUTH_CONFIG_FILE = path.resolve(__dirname, ".kmm-auth.json");
const SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

type UserRole = "access" | "admin";

type SheetName =
  | "Pengurus"
  | "Tupoksi"
  | "Agenda"
  | "Piket"
  | "TupoksiPiket"
  | "Panitia"
  | "Monitoring";

interface FieldRule {
  required: boolean;
  maxLength: number;
  type?: "date" | "url";
}

interface StoredAuthConfig {
  accessSalt: string;
  accessHash: string;
  adminSalt: string;
  adminHash: string;
  appsScriptUrl?: string;
  setupAt: string;
}

interface ActiveSession {
  role: UserRole;
  expiresAt: number;
  appsScriptToken?: string;
}

interface RateLimitEntry {
  count: number;
  lockedUntil: number;
}

const SHEET_FIELD_RULES: Record<SheetName, Record<string, FieldRule>> = {
  Pengurus: {
    Nama: { required: true, maxLength: 120 },
    Dapukan: { required: true, maxLength: 120 },
    Desa: { required: true, maxLength: 120 },
    Kelompok: { required: true, maxLength: 120 },
  },
  Tupoksi: {
    Dapukan: { required: true, maxLength: 120 },
    Tupoksi: { required: true, maxLength: 5000 },
  },
  Agenda: {
    Kegiatan: { required: true, maxLength: 160 },
    Tanggal: { required: true, maxLength: 10, type: "date" },
    WaktuTempat: { required: false, maxLength: 200 },
    Keterangan: { required: false, maxLength: 2000 },
  },
  Piket: {
    Bulan: { required: true, maxLength: 80 },
    NamaPetugas: { required: true, maxLength: 5000 },
    CatatanTugas: { required: false, maxLength: 3000 },
  },
  TupoksiPiket: {
    JudulBagian: { required: true, maxLength: 160 },
    IsiTupoksi: { required: true, maxLength: 5000 },
  },
  Panitia: {
    NamaKegiatan: { required: true, maxLength: 160 },
    DaftarPanitia: { required: true, maxLength: 5000 },
    Keterangan: { required: false, maxLength: 1000 },
  },
  Monitoring: {
    Kegiatan: { required: true, maxLength: 160 },
    Link: { required: true, maxLength: 2048, type: "url" },
  },
};

const sessions = new Map<string, ActiveSession>();
const loginAttempts = new Map<string, RateLimitEntry>();

function isValidAppsScriptUrl(raw: string): string | null {
  const candidate = raw.trim();
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (
      parsed.protocol === "https:" &&
      parsed.hostname === "script.google.com" &&
      parsed.pathname.startsWith("/macros/s/")
    ) {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

function getAppsScriptUrl(): string | null {
  const fromEnv = isValidAppsScriptUrl(process.env.APPS_SCRIPT_URL || "");
  if (fromEnv) return fromEnv;
  const stored = readStoredAuthConfig();
  if (stored?.appsScriptUrl) {
    return isValidAppsScriptUrl(stored.appsScriptUrl);
  }
  return null;
}

function hashPin(pin: string, salt: string): string {
  return crypto.scryptSync(pin, salt, 64).toString("hex");
}

function safeCompareHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function safeComparePlain(a: string, b: string): boolean {
  const salt = "kmm-env-compare-salt";
  const hashA = hashPin(a, salt);
  const hashB = hashPin(b, salt);
  return safeCompareHex(hashA, hashB);
}

function readStoredAuthConfig(): StoredAuthConfig | null {
  try {
    if (!fs.existsSync(AUTH_CONFIG_FILE)) return null;
    const raw = fs.readFileSync(AUTH_CONFIG_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<StoredAuthConfig>;
    if (
      parsed.accessSalt &&
      parsed.accessHash &&
      parsed.adminSalt &&
      parsed.adminHash
    ) {
      return parsed as StoredAuthConfig;
    }
  } catch {
    return null;
  }
  return null;
}

function writeStoredAuthConfig(config: StoredAuthConfig): void {
  const tmpFile = `${AUTH_CONFIG_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(config, null, 2), { mode: 0o600 });
  fs.renameSync(tmpFile, AUTH_CONFIG_FILE);
}

function getEnvPins(): { accessPin: string; adminPin: string; configured: boolean } {
  const accessPin = (process.env.ACCESS_PIN || "").trim();
  const adminPin = (process.env.ADMIN_PIN || "").trim();
  return {
    accessPin,
    adminPin,
    configured: accessPin.length > 0 && adminPin.length > 0,
  };
}

function isSetupRequired(): boolean {
  const env = getEnvPins();
  if (env.configured) return false;
  if (readStoredAuthConfig()) return false;
  return true;
}

function verifyPinRole(rawPin: string): UserRole | null {
  const pin = rawPin.trim();
  if (!pin || pin.length > 128) return null;

  const env = getEnvPins();
  if (env.configured) {
    const isAdmin = safeComparePlain(pin, env.adminPin);
    const isAccess = safeComparePlain(pin, env.accessPin);
    if (isAdmin) return "admin";
    if (isAccess) return "access";
    return null;
  }

  const stored = readStoredAuthConfig();
  if (!stored) return null;

  const isAdmin = safeCompareHex(hashPin(pin, stored.adminSalt), stored.adminHash);
  const isAccess = safeCompareHex(hashPin(pin, stored.accessSalt), stored.accessHash);
  if (isAdmin) return "admin";
  if (isAccess) return "access";
  return null;
}

function sanitizeText(value: unknown): string {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim();
}

function stripFormulaEscape(value: string): string {
  return value.startsWith("'") && /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
}

function neutralizeFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function sanitizeHttpUrl(rawUrl: unknown): string {
  const value = String(rawUrl ?? "").trim();
  if (!value || value.length > 2048 || /[\u0000-\u0020\\]/.test(value)) return "";
  try {
    const parsed = new URL(value);
    if (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname &&
      !parsed.username &&
      !parsed.password
    ) {
      return parsed.href;
    }
  } catch {
    return "";
  }
  return "";
}

function cleanRows(rows: unknown, allowedKeys: string[]): Record<string, string>[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => {
      const cleaned: Record<string, string> = {};
      for (const key of allowedKeys) {
        if (key in item) {
          const val = stripFormulaEscape(sanitizeText(item[key]));
          cleaned[key] = key === "Link" ? sanitizeHttpUrl(val) : val;
        }
      }
      return cleaned;
    });
}

function filterDataByRole(rawData: unknown, role: UserRole): Record<string, unknown> {
  const obj = rawData && typeof rawData === "object" ? (rawData as Record<string, unknown>) : {};
  const payload: Record<string, unknown> = {
    pengurus: cleanRows(obj.pengurus, ["ID", "Nama", "Dapukan", "Desa", "Kelompok"]),
    tupoksi: cleanRows(obj.tupoksi, ["ID", "Dapukan", "Tupoksi"]),
    agenda: cleanRows(obj.agenda, ["ID", "Kegiatan", "Tanggal", "WaktuTempat", "Keterangan"]),
    piket: cleanRows(obj.piket, ["ID", "Bulan", "NamaPetugas", "CatatanTugas"]),
    tupoksiPiket: cleanRows(obj.tupoksiPiket, ["ID", "JudulBagian", "IsiTupoksi"]),
    panitia: cleanRows(obj.panitia, ["ID", "NamaKegiatan", "DaftarPanitia", "Keterangan"]),
  };

  // Privasi ketat: properti monitoring hanya ditambahkan untuk sesi admin.
  if (role === "admin") {
    payload.monitoring = cleanRows(obj.monitoring, ["ID", "Kegiatan", "Link"]).filter(
      (row) => Boolean(row.Link)
    );
  }

  return payload;
}

function validatePinFormat(raw: unknown, minLen: number): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw.trim();
  if (clean.length < minLen || clean.length > 128 || /[\u0000-\u001f\u007f]/.test(clean)) {
    return null;
  }
  return clean;
}

function getClientKey(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  const ip = typeof forwarded === "string" ? forwarded.split(",")[0].trim() : req.ip || "local";
  return ip;
}

function purgeExpiredSessions(): void {
  const now = Date.now();
  for (const [token, session] of sessions.entries()) {
    if (session.expiresAt <= now) {
      sessions.delete(token);
    }
  }
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  if (!/^[a-f0-9]{64}$/i.test(token)) return null;
  return token;
}

interface AuthedRequest extends Request {
  sessionToken?: string;
  sessionData?: ActiveSession;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  purgeExpiredSessions();
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ status: "error", code: "UNAUTHORIZED", message: "Silakan masukkan PIN terlebih dahulu." });
    return;
  }
  const session = sessions.get(token);
  if (!session || session.expiresAt <= Date.now()) {
    sessions.delete(token);
    res.status(401).json({ status: "error", code: "UNAUTHORIZED", message: "Sesi berakhir. Silakan masukkan PIN kembali." });
    return;
  }
  session.expiresAt = Date.now() + SESSION_TTL_MS;
  req.sessionToken = token;
  req.sessionData = session;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (req.sessionData?.role !== "admin") {
    res.status(403).json({ status: "error", code: "FORBIDDEN", message: "Akses ditolak. Diperlukan PIN Admin." });
    return;
  }
  next();
}

function normalizeAdminRecord(
  sheet: SheetName,
  record: unknown,
  partial: boolean
): { ok: true; record: Record<string, string> } | { ok: false; message: string } {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return { ok: false, message: "Format data tidak valid." };
  }
  const rules = SHEET_FIELD_RULES[sheet];
  const src = record as Record<string, unknown>;
  const normalized: Record<string, string> = {};

  for (const [key, rule] of Object.entries(rules)) {
    if (!(key in src)) {
      if (!partial && rule.required) {
        return { ok: false, message: "Lengkapi semua isian wajib." };
      }
      continue;
    }
    const rawVal = src[key];
    if (typeof rawVal !== "string") {
      return { ok: false, message: "Setiap nilai harus berupa teks yang valid." };
    }
    const clean = sanitizeText(rawVal);
    if (clean.length > rule.maxLength) {
      return { ok: false, message: `Isian "${key}" melebihi batas maksimum ${rule.maxLength} karakter.` };
    }
    if (rule.required && !clean) {
      return { ok: false, message: "Lengkapi semua isian wajib." };
    }
    if (clean && rule.type === "date" && !isValidIsoDate(clean)) {
      return { ok: false, message: "Format tanggal harus YYYY-MM-DD yang valid." };
    }
    if (clean && rule.type === "url") {
      const safeUrl = sanitizeHttpUrl(clean);
      if (!safeUrl) {
        return { ok: false, message: "Link harus berupa URL http:// atau https:// yang valid." };
      }
      normalized[key] = safeUrl;
      continue;
    }
    normalized[key] = clean;
  }

  if (Object.keys(normalized).length === 0) {
    return { ok: false, message: "Tidak ada kolom valid untuk disimpan." };
  }
  return { ok: true, record: normalized };
}

async function fetchAppsScriptData(session: ActiveSession): Promise<unknown> {
  const scriptUrl = getAppsScriptUrl();
  if (!scriptUrl) {
    throw new Error("URL Apps Script belum valid.");
  }

  // Coba endpoint role-scoped baru (doPost action=getData) bila tersedia token Apps Script
  if (session.appsScriptToken) {
    try {
      const postRes = await fetch(scriptUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "getData", token: session.appsScriptToken }),
      });
      if (postRes.ok) {
        const parsed = await postRes.json();
        if (parsed && parsed.status === "success" && parsed.data) {
          return parsed.data;
        }
      }
    } catch {
      // Lanjut ke fallback GET bila deployment lama masih aktif
    }
  }

  const getRes = await fetch(scriptUrl, { method: "GET", cache: "no-store" });
  if (!getRes.ok) throw new Error("Server Google Sheets tidak dapat dijangkau.");
  const result = await getRes.json();
  if (result && result.status === "success" && result.data) {
    return result.data;
  }
  throw new Error(
    result?.authRequired
      ? "Backend Apps Script memerlukan autentikasi token. Pastikan PIN Admin sesuai dengan Script Properties."
      : "Format data server tidak valid."
  );
}

async function tryAppsScriptLogin(pin: string): Promise<string | undefined> {
  const scriptUrl = getAppsScriptUrl();
  if (!scriptUrl) return undefined;
  try {
    const res = await fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "login", pin }),
    });
    if (!res.ok) return undefined;
    const data = await res.json();
    if (data && data.status === "success" && typeof data.token === "string") {
      return data.token;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", true);
app.use(express.json({ limit: "64kb" }));

// Header keamanan dasar untuk seluruh rute API
app.use("/api", (_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  next();
});

// 1. Status setup awal (apakah 2 PIN sudah dikonfigurasi?)
app.get("/api/auth/status", (_req, res) => {
  res.json({
    status: "success",
    setupRequired: isSetupRequired(),
  });
});

// 2. Utilitas setup otomatis 2 PIN (hanya berjalan 1 kali saat belum dikonfigurasi)
app.post("/api/auth/setup", (req, res) => {
  if (!isSetupRequired()) {
    res.status(403).json({
      status: "error",
      message: "Konfigurasi PIN sudah aktif dan terkunci.",
    });
    return;
  }

  const accessPin = validatePinFormat(req.body?.accessPin, 6);
  const adminPin = validatePinFormat(req.body?.adminPin, 8);
  if (!accessPin) {
    res.status(400).json({
      status: "error",
      message: "PIN Akses Masuk minimal 6 karakter yang valid.",
    });
    return;
  }
  if (!adminPin) {
    res.status(400).json({
      status: "error",
      message: "PIN Admin minimal 8 karakter yang valid.",
    });
    return;
  }
  if (accessPin === adminPin) {
    res.status(400).json({
      status: "error",
      message: "PIN Akses Masuk dan PIN Admin harus berbeda.",
    });
    return;
  }

  const rawUrl = typeof req.body?.appsScriptUrl === "string" ? req.body.appsScriptUrl.trim() : "";
  const validatedUrl = rawUrl ? isValidAppsScriptUrl(rawUrl) : null;
  if (rawUrl && !validatedUrl) {
    res.status(400).json({
      status: "error",
      message: "URL Apps Script harus diawali https://script.google.com/macros/s/...",
    });
    return;
  }

  const accessSalt = crypto.randomBytes(16).toString("hex");
  const adminSalt = crypto.randomBytes(16).toString("hex");
  const config: StoredAuthConfig = {
    accessSalt,
    accessHash: hashPin(accessPin, accessSalt),
    adminSalt,
    adminHash: hashPin(adminPin, adminSalt),
    ...(validatedUrl ? { appsScriptUrl: validatedUrl } : {}),
    setupAt: new Date().toISOString(),
  };

  try {
    writeStoredAuthConfig(config);
    res.json({
      status: "success",
      message: "PIN Akses Masuk dan PIN Admin berhasil diatur.",
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Gagal menyimpan konfigurasi PIN di server.",
    });
  }
});

// 3. Login satu kolom PIN -> validasi apakah PIN Akses Masuk atau PIN Admin
app.post("/api/auth/login", async (req, res) => {
  const clientKey = getClientKey(req);
  const now = Date.now();
  const attempt = loginAttempts.get(clientKey);
  if (attempt && attempt.lockedUntil > now) {
    const minutes = Math.ceil((attempt.lockedUntil - now) / 60000);
    res.status(429).json({
      status: "error",
      code: "LOCKED",
      message: `Terlalu banyak percobaan gagal. Coba lagi dalam ${minutes} menit.`,
    });
    return;
  }

  if (isSetupRequired()) {
    res.status(400).json({
      status: "error",
      code: "SETUP_REQUIRED",
      message: "Silakan lakukan pengaturan 2 PIN terlebih dahulu.",
    });
    return;
  }

  const rawPin = typeof req.body?.pin === "string" ? req.body.pin : "";
  const role = verifyPinRole(rawPin);
  if (!role) {
    const nextCount = (attempt && attempt.lockedUntil <= now ? 0 : attempt?.count || 0) + 1;
    loginAttempts.set(clientKey, {
      count: nextCount,
      lockedUntil: nextCount >= MAX_LOGIN_ATTEMPTS ? now + LOCKOUT_MS : 0,
    });
    res.status(401).json({
      status: "error",
      code: "INVALID_PIN",
      message:
        nextCount >= MAX_LOGIN_ATTEMPTS
          ? "Terlalu banyak percobaan gagal. Akses dikunci 15 menit."
          : "PIN tidak valid. Periksa kembali lalu coba lagi.",
    });
    return;
  }

  loginAttempts.delete(clientKey);

  // Negosiasikan token Apps Script secara server-side (tidak pernah dikirim ke browser)
  const appsScriptToken = await tryAppsScriptLogin(rawPin.trim());
  const sessionToken = crypto.randomBytes(32).toString("hex");
  sessions.set(sessionToken, {
    role,
    expiresAt: now + SESSION_TTL_MS,
    appsScriptToken,
  });

  res.json({
    status: "success",
    role,
    token: sessionToken,
    message: role === "admin" ? "Akses Admin diaktifkan." : "Akses Masuk berhasil.",
  });
});

// 4. Logout & cabut token sesi
app.post("/api/auth/logout", requireAuth, async (req: AuthedRequest, res) => {
  const token = req.sessionToken!;
  const appsScriptToken = req.sessionData?.appsScriptToken;
  sessions.delete(token);

  const scriptUrl = getAppsScriptUrl();
  if (appsScriptToken && scriptUrl) {
    fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "logout", token: appsScriptToken }),
    }).catch(() => {});
  }

  res.json({ status: "success", message: "Sesi berhasil diakhiri." });
});

// 5. Ambil data sesuai role (monitoring/evaluasi tidak pernah dikirim untuk role access)
app.get("/api/data", requireAuth, async (req: AuthedRequest, res) => {
  const role = req.sessionData!.role;
  if (!getAppsScriptUrl()) {
    res.status(503).json({
      status: "error",
      message:
        "APPS_SCRIPT_URL belum diatur di environment/Secrets server. Atur terlebih dahulu agar data dapat dimuat.",
    });
    return;
  }
  try {
    const rawData = await fetchAppsScriptData(req.sessionData!);
    const scopedData = filterDataByRole(rawData, role);
    res.json({
      status: "success",
      role,
      data: scopedData,
      updatedAt: Date.now(),
    });
  } catch (err) {
    res.status(502).json({
      status: "error",
      message:
        err instanceof Error ? err.message : "Tidak dapat memuat data dari server database.",
    });
  }
});

// 6. Verifikasi ulang PIN Apps Script khusus admin (bila deployment Apps Script memakai PIN terpisah)
app.post("/api/admin/sync-token", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const rawPin = typeof req.body?.pin === "string" ? req.body.pin.trim() : "";
  if (!rawPin || rawPin.length > 128) {
    res.status(400).json({ status: "error", message: "Masukkan PIN Apps Script yang valid." });
    return;
  }
  const appsScriptToken = await tryAppsScriptLogin(rawPin);
  if (!appsScriptToken) {
    res.status(401).json({
      status: "error",
      message: "PIN tidak cocok dengan PIN Admin di Google Apps Script.",
    });
    return;
  }
  req.sessionData!.appsScriptToken = appsScriptToken;
  res.json({ status: "success", message: "Koneksi tulis ke Google Sheets aktif." });
});

// 7. CRUD Admin (khusus role admin, sanitasi & anti-formula injection)
app.post("/api/admin/record", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const scriptUrl = getAppsScriptUrl();
  if (!scriptUrl) {
    res.status(500).json({ status: "error", message: "Konfigurasi APPS_SCRIPT_URL belum valid." });
    return;
  }

  const action = typeof req.body?.action === "string" ? req.body.action : "";
  if (!["create", "update", "delete"].includes(action)) {
    res.status(400).json({ status: "error", message: "Aksi tidak dikenali." });
    return;
  }

  const sheet = typeof req.body?.sheet === "string" ? req.body.sheet : "";
  if (!Object.prototype.hasOwnProperty.call(SHEET_FIELD_RULES, sheet)) {
    res.status(400).json({ status: "error", message: "Target sheet tidak valid." });
    return;
  }

  const appsScriptToken = req.sessionData?.appsScriptToken;
  if (!appsScriptToken) {
    res.status(409).json({
      status: "error",
      code: "SCRIPT_AUTH_REQUIRED",
      message:
        "Sesi tulis Google Sheets belum tersambung. Masukkan PIN Admin Apps Script pada panel admin.",
    });
    return;
  }

  let payload: Record<string, unknown> = {
    token: appsScriptToken,
    action,
    sheet,
  };

  if (action === "create" || action === "update") {
    const validated = normalizeAdminRecord(
      sheet as SheetName,
      req.body?.record,
      action === "update"
    );
    if (!validated.ok) {
      res.status(400).json({ status: "error", message: validated.message });
      return;
    }
    // Kirim nilai yang sudah disanitasi dan diamankan dari formula injection
    const safeRecord: Record<string, string> = {};
    for (const [k, v] of Object.entries(validated.record)) {
      safeRecord[k] = k === "Link" ? v : neutralizeFormula(v);
    }
    payload.record = safeRecord;
  }

  if (action === "update" || action === "delete") {
    const id = typeof req.body?.id === "string" ? req.body.id.trim() : "";
    if (!id || id.length > 100) {
      res.status(400).json({ status: "error", message: "ID data tidak valid." });
      return;
    }
    payload.id = id;
  }

  try {
    const upstream = await fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    });
    if (!upstream.ok) {
      throw new Error("Server Google Sheets tidak dapat dijangkau.");
    }
    const result = await upstream.json();
    if (result?.code === "UNAUTHORIZED") {
      delete req.sessionData!.appsScriptToken;
      res.status(409).json({
        status: "error",
        code: "SCRIPT_AUTH_REQUIRED",
        message: "Token tulis Google Sheets kedaluwarsa. Sambungkan ulang PIN Apps Script.",
      });
      return;
    }
    res.json(result);
  } catch {
    res.status(502).json({
      status: "error",
      message: "Koneksi ke Google Sheets gagal. Silakan coba kembali.",
    });
  }
});

async function startServer() {
  if (NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`KMM Daerah server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
