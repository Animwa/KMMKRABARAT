import {
  ApiRequest,
  ApiResponse,
  SHEET_FIELD_RULES,
  SheetName,
  extractBearerToken,
  getAppsScriptUrl,
  neutralizeFormula,
  normalizeAdminRecord,
  parseJsonBody,
  setSecurityHeaders,
} from "../_lib/core.js";

export default async function handler(req: ApiRequest, res: ApiResponse) {
  setSecurityHeaders(res);
  if (req.method !== "POST") {
    res.status(405).json({ status: "error", message: "Method not allowed" });
    return;
  }

  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      status: "error",
      code: "UNAUTHORIZED",
      message: "Sesi berakhir. Silakan masukkan PIN kembali.",
    });
    return;
  }

  const scriptUrl = getAppsScriptUrl();
  if (!scriptUrl) {
    res.status(503).json({
      status: "error",
      message: "APPS_SCRIPT_URL belum diatur di Environment Variables Vercel.",
    });
    return;
  }

  const body = parseJsonBody(req);
  const action = typeof body.action === "string" ? body.action : "";
  if (!["create", "update", "delete"].includes(action)) {
    res.status(400).json({ status: "error", message: "Aksi tidak dikenali." });
    return;
  }

  const sheet = typeof body.sheet === "string" ? body.sheet : "";
  if (!Object.prototype.hasOwnProperty.call(SHEET_FIELD_RULES, sheet)) {
    res.status(400).json({ status: "error", message: "Target sheet tidak valid." });
    return;
  }

  const payload: Record<string, unknown> = {
    token,
    action,
    sheet,
  };

  if (action === "create" || action === "update") {
    const validated = normalizeAdminRecord(
      sheet as SheetName,
      body.record,
      action === "update"
    );
    if (!validated.ok) {
      res.status(400).json({ status: "error", message: validated.message });
      return;
    }
    const safeRecord: Record<string, string> = {};
    for (const [k, v] of Object.entries(validated.record)) {
      safeRecord[k] = k === "Link" ? v : neutralizeFormula(v);
    }
    payload.record = safeRecord;
  }

  if (action === "update" || action === "delete") {
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id || id.length > 100) {
      res.status(400).json({ status: "error", message: "ID data tidak valid." });
      return;
    }
    payload.id = id;
  }

  try {
    const upstream = await fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    });
    if (!upstream.ok) {
      throw new Error("Server Google Sheets tidak dapat dijangkau.");
    }
    const result = await upstream.json();
    if (result?.code === "UNAUTHORIZED") {
      res.status(401).json({
        status: "error",
        code: "UNAUTHORIZED",
        message: "Sesi berakhir atau tidak valid. Silakan masukkan PIN kembali.",
      });
      return;
    }
    if (result?.code === "FORBIDDEN") {
      res.status(403).json({
        status: "error",
        code: "FORBIDDEN",
        message: "Akses ditolak. Diperlukan PIN Admin.",
      });
      return;
    }
    res.status(200).json(result);
  } catch {
    res.status(502).json({
      status: "error",
      message: "Koneksi ke Google Sheets gagal. Silakan coba kembali.",
    });
  }
}
