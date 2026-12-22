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

export interface AppsScriptLoginResult {
  ok: true;
  role: UserRole;
  token: string;
  message: string;
}

export interface AppsScriptLoginFailure {
  ok: false;
  statusCode: number;
  code: string;
  message: string;
}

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

export function isValidAppsScriptToken(token: unknown): token is string {
  if (typeof token !== "string") return false;
  const clean = token.trim();
  return clean.length >= 60 && clean.length <= 80 && /^[a-f0-9-]+$/i.test(clean);
}

export function extractBearerToken(req: ApiRequest): string | null {
  const authHeader = req.headers.authorization;
  const headerStr = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (typeof headerStr !== "string" || !headerStr.startsWith("Bearer ")) return null;
  const token = headerStr.slice(7).trim();
  return isValidAppsScriptToken(token) ? token : null;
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

  // Privasi ketat: properti monitoring hanya ditambahkan jika Apps Script mengonfirmasi role admin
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

export function hashClientKey(rawIp: string): string {
  return crypto.createHash("sha256").update(rawIp).digest("hex").slice(0, 16);
}

export async function loginWithAppsScript(
  rawPin: string
): Promise<AppsScriptLoginResult | AppsScriptLoginFailure> {
  const scriptUrl = getAppsScriptUrl();
  if (!scriptUrl) {
    return {
      ok: false,
      statusCode: 503,
      code: "MISSING_CONFIG",
      message: "APPS_SCRIPT_URL belum diatur di Environment Variables Vercel.",
    };
  }

  const pin = rawPin.trim();
  if (!pin || pin.length > 128) {
    return {
      ok: false,
      statusCode: 400,
      code: "INVALID_PIN",
      message: "PIN tidak valid. Periksa kembali lalu coba lagi.",
    };
  }

  try {
    const res = await fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "login", pin }),
    });
    if (!res.ok) {
      return {
        ok: false,
        statusCode: 502,
        code: "UPSTREAM_ERROR",
        message: "Server autentikasi Google Apps Script sedang tidak dapat dijangkau.",
      };
    }
    const data = await res.json();
    if (
      data &&
      data.status === "success" &&
      (data.role === "admin" || data.role === "access") &&
      isValidAppsScriptToken(data.token)
    ) {
      return {
        ok: true,
        role: data.role,
        token: data.token.trim(),
        message: data.role === "admin" ? "Akses Admin aktif." : "Berhasil masuk.",
      };
    }

    if (data?.code === "LOCKED") {
      return {
        ok: false,
        statusCode: 429,
        code: "LOCKED",
        message: data.message || "Terlalu banyak percobaan gagal. Coba kembali dalam 15 menit.",
      };
    }

    return {
      ok: false,
      statusCode: 401,
      code: "INVALID_PIN",
      message: data?.message || "PIN tidak valid. Periksa kembali lalu coba lagi.",
    };
  } catch {
    return {
      ok: false,
      statusCode: 502,
      code: "UPSTREAM_ERROR",
      message: "Koneksi ke server autentikasi gagal. Silakan coba lagi.",
    };
  }
}

export async function fetchAppsScriptDataByToken(
  token: string
): Promise<
  | { ok: true; role: UserRole; data: unknown }
  | { ok: false; statusCode: number; code: string; message: string }
> {
  const scriptUrl = getAppsScriptUrl();
  if (!scriptUrl) {
    return {
      ok: false,
      statusCode: 503,
      code: "MISSING_CONFIG",
      message: "APPS_SCRIPT_URL belum diatur di Environment Variables Vercel.",
    };
  }

  try {
    const postRes = await fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "getData", token }),
    });
    if (!postRes.ok) {
      return {
        ok: false,
        statusCode: 502,
        code: "UPSTREAM_ERROR",
        message: "Server Google Sheets tidak dapat dijangkau.",
      };
    }
    const parsed = await postRes.json();
    if (parsed?.code === "UNAUTHORIZED") {
      return {
        ok: false,
        statusCode: 401,
        code: "UNAUTHORIZED",
        message: parsed.message || "Sesi berakhir atau tidak valid. Silakan masukkan PIN kembali.",
      };
    }
    if (
      parsed &&
      parsed.status === "success" &&
      parsed.data &&
      (parsed.role === "admin" || parsed.role === "access")
    ) {
      return { ok: true, role: parsed.role, data: parsed.data };
    }
    return {
      ok: false,
      statusCode: 502,
      code: "INVALID_RESPONSE",
      message: "Format respons Google Apps Script tidak sesuai.",
    };
  } catch {
    return {
      ok: false,
      statusCode: 502,
      code: "UPSTREAM_ERROR",
      message: "Tidak dapat memuat data dari server database.",
    };
  }
}
