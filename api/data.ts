import {
  ApiRequest,
  ApiResponse,
  extractBearerToken,
  fetchAppsScriptDataByToken,
  filterDataByRole,
  setSecurityHeaders,
} from "./_lib/core.js";

export default async function handler(req: ApiRequest, res: ApiResponse) {
  setSecurityHeaders(res);
  if (req.method !== "GET") {
    res.status(405).json({ status: "error", message: "Method not allowed" });
    return;
  }

  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      status: "error",
      code: "UNAUTHORIZED",
      message: "Sesi berakhir atau tidak valid. Silakan masukkan PIN kembali.",
    });
    return;
  }

  const result = await fetchAppsScriptDataByToken(token);
  if (!result.ok) {
    res.status(result.statusCode).json({
      status: "error",
      code: result.code,
      message: result.message,
    });
    return;
  }

  // Lapisan ganda privasi: filter kembali berdasarkan role resmi dari Apps Script
  const scopedData = filterDataByRole(result.data, result.role);
  res.status(200).json({
    status: "success",
    role: result.role,
    data: scopedData,
    updatedAt: Date.now(),
  });
}
