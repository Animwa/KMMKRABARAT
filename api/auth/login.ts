import {
  ApiRequest,
  ApiResponse,
  createSessionToken,
  getEnvConfig,
  parseJsonBody,
  setSecurityHeaders,
  tryAppsScriptLogin,
  verifyPinRole,
} from "../_lib/core.js";

const attempts = new Map<string, { count: number; lockedUntil: number }>();
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

function getClientKey(req: ApiRequest): string {
  const fwd = req.headers["x-forwarded-for"];
  const raw = Array.isArray(fwd) ? fwd[0] : fwd;
  return typeof raw === "string" ? raw.split(",")[0].trim() : "client";
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  setSecurityHeaders(res);
  if (req.method !== "POST") {
    res.status(405).json({ status: "error", message: "Method not allowed" });
    return;
  }

  const { configured } = getEnvConfig();
  if (!configured) {
    res.status(503).json({
      status: "error",
      message: "ACCESS_PIN dan ADMIN_PIN belum diatur di Environment Variables Vercel.",
    });
    return;
  }

  const clientKey = getClientKey(req);
  const now = Date.now();
  const entry = attempts.get(clientKey);
  if (entry && entry.lockedUntil > now) {
    const minutes = Math.ceil((entry.lockedUntil - now) / 60000);
    res.status(429).json({
      status: "error",
      code: "LOCKED",
      message: `Terlalu banyak percobaan gagal. Coba lagi dalam ${minutes} menit.`,
    });
    return;
  }

  const body = parseJsonBody(req);
  const rawPin = typeof body.pin === "string" ? body.pin : "";
  const role = verifyPinRole(rawPin);

  if (!role) {
    const nextCount = (entry && entry.lockedUntil <= now ? 0 : entry?.count || 0) + 1;
    attempts.set(clientKey, {
      count: nextCount,
      lockedUntil: nextCount >= MAX_ATTEMPTS ? now + LOCKOUT_MS : 0,
    });
    res.status(401).json({
      status: "error",
      code: "INVALID_PIN",
      message:
        nextCount >= MAX_ATTEMPTS
          ? "Terlalu banyak percobaan gagal. Coba lagi dalam 15 menit."
          : "PIN tidak valid. Periksa kembali lalu coba lagi.",
    });
    return;
  }

  attempts.delete(clientKey);

  const gasToken = await tryAppsScriptLogin(rawPin.trim());
  const sessionToken = createSessionToken(role, gasToken);
  if (!sessionToken) {
    res.status(500).json({ status: "error", message: "Gagal membuat sesi aman." });
    return;
  }

  res.status(200).json({
    status: "success",
    role,
    token: sessionToken,
    message: role === "admin" ? "Akses Admin aktif." : "Berhasil masuk.",
  });
}
