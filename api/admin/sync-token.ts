import {
  ApiRequest,
  ApiResponse,
  createSessionToken,
  parseJsonBody,
  setSecurityHeaders,
  tryAppsScriptLogin,
  verifyRequestSession,
} from "../_lib/core.js";

export default async function handler(req: ApiRequest, res: ApiResponse) {
  setSecurityHeaders(res);
  if (req.method !== "POST") {
    res.status(405).json({ status: "error", message: "Method not allowed" });
    return;
  }

  const session = verifyRequestSession(req);
  if (!session) {
    res.status(401).json({
      status: "error",
      code: "UNAUTHORIZED",
      message: "Sesi berakhir. Silakan masukkan PIN kembali.",
    });
    return;
  }
  if (session.role !== "admin") {
    res.status(403).json({
      status: "error",
      code: "FORBIDDEN",
      message: "Akses ditolak. Diperlukan PIN Admin.",
    });
    return;
  }

  const body = parseJsonBody(req);
  const rawPin = typeof body.pin === "string" ? body.pin.trim() : "";
  if (!rawPin || rawPin.length > 128) {
    res.status(400).json({ status: "error", message: "Masukkan PIN Apps Script yang valid." });
    return;
  }

  const gasToken = await tryAppsScriptLogin(rawPin);
  if (!gasToken) {
    res.status(401).json({
      status: "error",
      message: "PIN tidak cocok dengan PIN Admin di Google Apps Script.",
    });
    return;
  }

  const refreshedToken = createSessionToken("admin", gasToken);
  if (!refreshedToken) {
    res.status(500).json({ status: "error", message: "Gagal memperbarui sesi." });
    return;
  }

  res.status(200).json({
    status: "success",
    token: refreshedToken,
    message: "Koneksi tulis ke Google Sheets aktif.",
  });
}
