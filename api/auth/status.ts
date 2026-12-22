import { ApiRequest, ApiResponse, getEnvConfig, setSecurityHeaders } from "../_lib/core.js";

export default function handler(req: ApiRequest, res: ApiResponse) {
  setSecurityHeaders(res);
  if (req.method !== "GET") {
    res.status(405).json({ status: "error", message: "Method not allowed" });
    return;
  }
  const { configured, appsScriptUrl } = getEnvConfig();
  res.status(200).json({
    status: "success",
    setupRequired: false,
    envConfigured: configured && Boolean(appsScriptUrl),
  });
}
