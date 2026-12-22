import "dotenv/config";
import express, { Request, Response } from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const NODE_ENV = process.env.NODE_ENV || "development";

const CONFIG_FILE = path.resolve(__dirname, ".kmm-auth.json");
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

interface StoredConfig {
  appsScriptUrl?: string;
  setupAt?: string;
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

function readStoredConfig(): StoredConfig | null {
  try {
    if (!fs.existsSync(CONFIG_FILE)) return null;
    const raw = fs.readFileSync(CONFIG_FILE, "utf8");
    const parsed = JSON.parse(raw) as StoredConfig;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredConfig(config: StoredConfig): void {
  const tmpFile = `${CONFIG_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(config, null, 2), { mode: 0o600 });
  fs.renameSync(tmpFile, CONFIG_FILE);
}

function getAppsScriptUrl(): string | null {
  const fromEnv = isValidAppsScriptUrl(process.env.APPS_SCRIPT_URL || "");
  if (fromEnv) return fromEnv;
  const stored = readStoredConfig();
  if (stored?.appsScriptUrl) {
    return isValidAppsScriptUrl(stored.appsScriptUrl);
  }
  return null;
}

function isSetupRequired(): boolean {
  return !getAppsScriptUrl();
}

function isValidAppsScriptToken(token: unknown): token is string {
  if (typeof token !== "string") return false;
  const clean = token.trim();
  return clean.length >= 60 && clean.length <= 80 && /^[a-f0-9-]+$/i.test(clean);
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return isValidAppsScriptToken(token) ? token : null;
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

  // Privasi ketat: monitoring hanya disertakan jika Apps Script mengonfirmasi role admin.
  if (role === "admin") {
    payload.monitoring = cleanRows(obj.monitoring, ["ID", "Kegiatan", "Link"]).filter(
      (row) => Boolean(row.Link)
    );
  }

  return payload;
}

function getClientKey(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  const ip = typeof forwarded === "string" ? forwarded.split(",")[0].trim() : req.ip || "local";
  return crypto.createHash("sha256").update(ip).digest("hex").slice(0, 16);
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

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", true);
app.use(express.json({ limit: "64kb" }));

app.use("/api", (_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  next();
});

// 1. Status konfigurasi URL Apps Script (validasi PIN terpusat di Apps Script)
app.get("/api/auth/status", (_req, res) => {
  const configured = Boolean(getAppsScriptUrl());
  res.json({
    status: "success",
    setupRequired: !configured,
    envConfigured: configured,
    authMode: "apps-script",
  });
});

// 2. Pengaturan satu kali URL Web App Apps Script (hanya bila belum disetel)
app.post("/api/auth/setup", (req, res) => {
  if (!isSetupRequired()) {
    res.status(403).json({
      status: "error",
      message: "URL Apps Script sudah terkonfigurasi dan terkunci.",
    });
    return;
  }

  const rawUrl = typeof req.body?.appsScriptUrl === "string" ? req.body.appsScriptUrl.trim() : "";
  const validatedUrl = isValidAppsScriptUrl(rawUrl);
  if (!validatedUrl) {
    res.status(400).json({
      status: "error",
      message: "URL Apps Script harus diawali https://script.google.com/macros/s/...",
    });
    return;
  }

  try {
    writeStoredConfig({
      appsScriptUrl: validatedUrl,
      setupAt: new Date().toISOString(),
    });
    res.json({
      status: "success",
      message: "URL Google Apps Script berhasil disimpan.",
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Gagal menyimpan konfigurasi di server.",
    });
  }
});

// 3. Login — validasi PIN sepenuhnya oleh Google Apps Script
app.post("/api/auth/login", async (req, res) => {
  const scriptUrl = getAppsScriptUrl();
  if (!scriptUrl) {
    res.status(503).json({
      status: "error",
      code: "SETUP_REQUIRED",
      message: "APPS_SCRIPT_URL belum diatur di server.",
    });
    return;
  }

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

  const rawPin = typeof req.body?.pin === "string" ? req.body.pin.trim() : "";
  if (!rawPin || rawPin.length > 128) {
    res.status(400).json({
      status: "error",
      code: "INVALID_PIN",
      message: "PIN tidak valid. Periksa kembali lalu coba lagi.",
    });
    return;
  }

  try {
    const upstream = await fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "login", pin: rawPin }),
    });
    if (!upstream.ok) {
      res.status(502).json({
        status: "error",
        message: "Server autentikasi Google Apps Script sedang tidak dapat dijangkau.",
      });
      return;
    }

    const data = await upstream.json();
    if (
      data &&
      data.status === "success" &&
      (data.role === "admin" || data.role === "access") &&
      isValidAppsScriptToken(data.token)
    ) {
      loginAttempts.delete(clientKey);
      res.json({
        status: "success",
        role: data.role,
        token: data.token.trim(),
        message: data.role === "admin" ? "Akses Admin diaktifkan." : "Berhasil masuk.",
      });
      return;
    }

    if (data?.code === "LOCKED") {
      res.status(429).json({
        status: "error",
        code: "LOCKED",
        message: data.message || "Terlalu banyak percobaan gagal. Coba kembali dalam 15 menit.",
      });
      return;
    }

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
          : data?.message || "PIN tidak valid. Periksa kembali lalu coba lagi.",
    });
  } catch {
    res.status(502).json({
      status: "error",
      message: "Koneksi ke server autentikasi gagal. Silakan coba lagi.",
    });
  }
});

// 4. Logout & cabut token sesi langsung di Google Apps Script
app.post("/api/auth/logout", async (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  const scriptUrl = getAppsScriptUrl();
  if (token && scriptUrl) {
    try {
      await fetch(scriptUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "logout", token }),
      });
    } catch {
      // Abaikan gangguan jaringan saat logout
    }
  }
  res.json({ status: "success", message: "Sesi berhasil diakhiri." });
});

// 5. Ambil data sesuai role resmi dari Google Apps Script
app.get("/api/data", async (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      status: "error",
      code: "UNAUTHORIZED",
      message: "Sesi berakhir atau tidak valid. Silakan masukkan PIN kembali.",
    });
    return;
  }

  const scriptUrl = getAppsScriptUrl();
  if (!scriptUrl) {
    res.status(503).json({
      status: "error",
      message: "APPS_SCRIPT_URL belum diatur di server.",
    });
    return;
  }

  try {
    const postRes = await fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "getData", token }),
    });
    if (!postRes.ok) {
      throw new Error("Server Google Sheets tidak dapat dijangkau.");
    }
    const parsed = await postRes.json();
    if (parsed?.code === "UNAUTHORIZED") {
      res.status(401).json({
        status: "error",
        code: "UNAUTHORIZED",
        message: parsed.message || "Sesi berakhir atau tidak valid. Silakan masukkan PIN kembali.",
      });
      return;
    }
    if (
      !parsed ||
      parsed.status !== "success" ||
      !parsed.data ||
      (parsed.role !== "admin" && parsed.role !== "access")
    ) {
      throw new Error("Format respons Google Apps Script tidak sesuai.");
    }
    const role: UserRole = parsed.role;
    const scopedData = filterDataByRole(parsed.data, role);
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

// 6. CRUD Admin (validasi token & role admin dilakukan di Google Apps Script)
app.post("/api/admin/record", async (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      status: "error",
      code: "UNAUTHORIZED",
      message: "Sesi berakhir. Silakan masukkan PIN kembali.",
    });
    return;
  }

  const scriptUrl = getAppsScriptUrl();
  if (!scriptUrl) {
    res.status(503).json({ status: "error", message: "Konfigurasi APPS_SCRIPT_URL belum valid." });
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

  const payload: Record<string, unknown> = {
    token,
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
      res.status(401).json({
        status: "error",
        code: "UNAUTHORIZED",
        message: "Sesi berakhir atau tidak valid. Silakan masukkan PIN kembali.",
      });
      return;
    }
    if (result?.code === "FORBIDDEN") {
      res.status(403).json({
        status: "error",
        code: "FORBIDDEN",
        message: "Akses ditolak. Diperlukan PIN Admin.",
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
