import {
  ApiRequest,
  ApiResponse,
  getAppsScriptUrl,
  setSecurityHeaders,
  verifyRequestSession,
} from "../_lib/core.js";

export default async function handler(req: ApiRequest, res: ApiResponse) {
  setSecurityHeaders(res);
  if (req.method !== "POST") {
    res.status(405).json({ status: "error", message: "Method not allowed" });
    return;
  }

  const session = verifyRequestSession(req);
  const scriptUrl = getAppsScriptUrl();
  if (session?.gasToken && scriptUrl) {
    fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "logout", token: session.gasToken }),
    }).catch(() => {});
  }

  res.status(200).json({ status: "success", message: "Sesi berhasil diakhiri." });
}
