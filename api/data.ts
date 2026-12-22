import {
  ApiRequest,
  ApiResponse,
  fetchAppsScriptData,
  filterDataByRole,
  getAppsScriptUrl,
  setSecurityHeaders,
  verifyRequestSession,
} from "./_lib/core.js";

export default async function handler(req: ApiRequest, res: ApiResponse) {
  setSecurityHeaders(res);
  if (req.method !== "GET") {
    res.status(405).json({ status: "error", message: "Method not allowed" });
    return;
  }

  const session = verifyRequestSession(req);
  if (!session) {
    res.status(401).json({
      status: "error",
      code: "UNAUTHORIZED",
      message: "Sesi berakhir atau tidak valid. Silakan masukkan PIN kembali.",
    });
    return;
  }

  if (!getAppsScriptUrl()) {
    res.status(503).json({
      status: "error",
      message: "APPS_SCRIPT_URL belum diatur di Environment Variables Vercel.",
    });
    return;
  }

  try {
    const rawData = await fetchAppsScriptData(session.gasToken);
    const scopedData = filterDataByRole(rawData, session.role);
    res.status(200).json({
      status: "success",
      role: session.role,
      data: scopedData,
      updatedAt: Date.now(),
    });
  } catch (err) {
    res.status(502).json({
      status: "error",
      message:
        err instanceof Error ? err.message : "Tidak dapat memuat data dari server database.",
    });
  }
}
