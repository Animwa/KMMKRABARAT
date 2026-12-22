import { ApiRequest, ApiResponse, getAppsScriptUrl, setSecurityHeaders } from "../_lib/core.js";

export default function handler(req: ApiRequest, res: ApiResponse) {
  setSecurityHeaders(res);
  if (req.method !== "GET") {
    res.status(405).json({ status: "error", message: "Method not allowed" });
    return;
  }
  res.status(200).json({
    status: "success",
    setupRequired: false,
    envConfigured: Boolean(getAppsScriptUrl()),
    authMode: "apps-script",
  });
}
