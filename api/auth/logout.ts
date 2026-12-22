import {
  ApiRequest,
  ApiResponse,
  extractBearerToken,
  getAppsScriptUrl,
  setSecurityHeaders,
} from "../_lib/core.js";

export default async function handler(req: ApiRequest, res: ApiResponse) {
  setSecurityHeaders(res);
  if (req.method !== "POST") {
    res.status(405).json({ status: "error", message: "Method not allowed" });
    return;
  }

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
      // Tetap selesaikan logout lokal
    }
  }

  res.status(200).json({ status: "success", message: "Sesi berhasil diakhiri." });
}
