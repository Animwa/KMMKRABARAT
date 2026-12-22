import crypto from "node:crypto";

export type UserRole = "access" | "admin";

export type SheetName =
  | "Pengurus"
  | "Tupoksi"
  | "Agenda"
  | "Piket"
  | "TupoksiPiket"
  | "Panitia"
  | "Monitoring";

export interface FieldRule {
  required: boolean;
  maxLength: number;
  type?: "date" | "url";
}

export interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
  end: () => void;
}

export interface VerifiedSession {
  role: UserRole;
  exp: number;
  gasToken?: string;
}

const SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour

export const SHEET_FIELD_RULES: Record<SheetName, Record<string, FieldRule>> = {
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

export function setSecurityHeaders(res: ApiResponse): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
}

export function parseJsonBody(req: ApiRequest): Record<string, unknown> {
  if (!req.body) return {};
  if (typeof req.body === "string") {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (typeof req.body === "object" && !Array.isArray(req.body)) {
    return req.body as Record<string, unknown>;
  }
  return {};
}

export function getEnvConfig() {
  const accessPin = (process.env.ACCESS_PIN || "").trim();
  const adminPin = (process.env.ADMIN_PIN || "").trim();
  const appsScriptUrl = getAppsScriptUrl();
  const configured = accessPin.length > 0 && adminPin.length > 0;
  return { accessPin, adminPin, appsScriptUrl, configured };
}

export function getAppsScriptUrl(): string | null {
  const candidate = (process.env.APPS_SCRIPT_URL || "").trim();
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

function getMasterKey(): Buffer | null {
  const explicit = (process.env.SESSION_SECRET || "").trim();
  const accessPin = (process.env.ACCESS_PIN || "").trim();
  const adminPin = (process.env.ADMIN_PIN || "").trim();
  const seed = explicit || (accessPin && adminPin ? `${adminPin}:${accessPin}:kmm-v1` : "");
  if (!seed) return null;
  return crypto.createHash("sha256").update(seed).digest();
}

function hashPin(pin: string, salt: string): string {
  return crypto.scryptSync(pin, salt, 64).toString("hex");
}

function safeComparePlain(a: string, b: string): boolean {
  const salt = "kmm-vercel-pin-salt";
  const bufA = Buffer.from(hashPin(a, salt), "hex");
  const bufB = Buffer.from(hashPin(b, salt), "hex");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyPinRole(rawPin: string): UserRole | null {
  const pin = rawPin.trim();
  if (!pin || pin.length > 128) return null;
  const { accessPin, adminPin, configured } = getEnvConfig();
  if (!configured) return null;
  const isAdmin = safeComparePlain(pin, adminPin);
  const isAccess = safeComparePlain(pin, accessPin);
  if (isAdmin) return "admin";
  if (isAccess) return "access";
  return null;
}

function encryptGasToken(gasToken: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(gasToken, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString("base64url"), tag.toString("base64url"), encrypted.toString("base64url")].join(".");
}

function decryptGasToken(sealed: string, key: Buffer): string | undefined {
  try {
    const [ivB64, tagB64, dataB64] = sealed.split(".");
    if (!ivB64 || !tagB64 || !dataB64) return undefined;
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, "base64url")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  } catch {
    return undefined;
  }
}

export function createSessionToken(role: UserRole, gasToken?: string): string | null {
  const key = getMasterKey();
  if (!key) return null;
  const payload: { role: UserRole; exp: number; g?: string } = {
    role,
    exp: Date.now() + SESSION_TTL_MS,
  };
  if (gasToken) {
    payload.g = encryptGasToken(gasToken, key);
  }
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", key).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyRequestSession(req: ApiRequest): VerifiedSession | null {
  const key = getMasterKey();
  if (!key) return null;
  const authHeader = req.headers.authorization;
  const headerStr = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (typeof headerStr !== "string" || !headerStr.startsWith("Bearer ")) return null;
  const token = headerStr.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac("sha256", key).update(encoded).digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as {
      role?: string;
      exp?: number;
      g?: string;
    };
    if (parsed.role !== "admin" && parsed.role !== "access") return null;
    if (typeof parsed.exp !== "number" || parsed.exp <= Date.now()) return null;
    const gasToken = typeof parsed.g === "string" ? decryptGasToken(parsed.g, key) : undefined;
    return { role: parsed.role, exp: parsed.exp, gasToken };
  } catch {
    return null;
  }
}

export function sanitizeText(value: unknown): string {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim();
}

export function stripFormulaEscape(value: string): string {
  return value.startsWith("'") && /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
}

export function neutralizeFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function sanitizeHttpUrl(rawUrl: unknown): string {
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

export function filterDataByRole(rawData: unknown, role: UserRole): Record<string, unknown> {
  const obj = rawData && typeof rawData === "object" ? (rawData as Record<string, unknown>) : {};
  const payload: Record<string, unknown> = {
    pengurus: cleanRows(obj.pengurus, ["ID", "Nama", "Dapukan", "Desa", "Kelompok"]),
    tupoksi: cleanRows(obj.tupoksi, ["ID", "Dapukan", "Tupoksi"]),
    agenda: cleanRows(obj.agenda, ["ID", "Kegiatan", "Tanggal", "WaktuTempat", "Keterangan"]),
    piket: cleanRows(obj.piket, ["ID", "Bulan", "NamaPetugas", "CatatanTugas"]),
    tupoksiPiket: cleanRows(obj.tupoksiPiket, ["ID", "JudulBagian", "IsiTupoksi"]),
    panitia: cleanRows(obj.panitia, ["ID", "NamaKegiatan", "DaftarPanitia", "Keterangan"]),
  };

  if (role === "admin") {
    payload.monitoring = cleanRows(obj.monitoring, ["ID", "Kegiatan", "Link"]).filter((row) =>
      Boolean(row.Link)
    );
  }

  return payload;
}

export function normalizeAdminRecord(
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

export async function tryAppsScriptLogin(pin: string): Promise<string | undefined> {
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

export async function fetchAppsScriptData(gasToken?: string): Promise<unknown> {
  const scriptUrl = getAppsScriptUrl();
  if (!scriptUrl) {
    throw new Error("APPS_SCRIPT_URL belum diatur di Environment Variables Vercel.");
  }

  if (gasToken) {
    try {
      const postRes = await fetch(scriptUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "getData", token: gasToken }),
      });
      if (postRes.ok) {
        const parsed = await postRes.json();
        if (parsed && parsed.status === "success" && parsed.data) {
          return parsed.data;
        }
      }
    } catch {
      // Fallback ke GET bila deployment Apps Script versi lama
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
      ? "Backend Apps Script memerlukan autentikasi token. Pastikan PIN sesuai dengan Script Properties."
      : "Format data server tidak valid."
  );
}
