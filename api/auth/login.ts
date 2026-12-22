import {
  ApiRequest,
  ApiResponse,
  hashClientKey,
  loginWithAppsScript,
  parseJsonBody,
  setSecurityHeaders,
} from "../_lib/core.js";

const attempts = new Map<string, { count: number; lockedUntil: number }>();
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

function getClientKey(req: ApiRequest): string {
  const fwd = req.headers["x-forwarded-for"];
  const raw = Array.isArray(fwd) ? fwd[0] : fwd;
  const ip = typeof raw === "string" ? raw.split(",")[0].trim() : "client";
  return hashClientKey(ip);
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  setSecurityHeaders(res);
  if (req.method !== "POST") {
    res.status(405).json({ status: "error", message: "Method not allowed" });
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
  const result = await loginWithAppsScript(rawPin);

  if (!result.ok) {
    if (result.code === "INVALID_PIN") {
      const nextCount = (entry && entry.lockedUntil <= now ? 0 : entry?.count || 0) + 1;
      attempts.set(clientKey, {
        count: nextCount,
        lockedUntil: nextCount >= MAX_ATTEMPTS ? now + LOCKOUT_MS : 0,
      });
    }
    res.status(result.statusCode).json({
      status: "error",
      code: result.code,
      message: result.message,
    });
    return;
  }

  attempts.delete(clientKey);
  res.status(200).json({
    status: "success",
    role: result.role,
    token: result.token,
    message: result.message,
  });
}
