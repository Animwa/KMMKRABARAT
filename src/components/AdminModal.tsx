import { FormEvent, useEffect, useRef, useState } from "react";
import { KeyRound, X } from "lucide-react";
import {
  ADMIN_FIELD_CONFIGS,
  ADMIN_TABS,
  AdminTabName,
  AppData,
  TAB_TO_DATA_KEY,
  ToastType,
  sanitizeUrl,
} from "../types";

interface AdminPanelModalProps {
  open: boolean;
  authToken: string;
  appData: AppData;
  confirmOpen: boolean;
  onClose: () => void;
  onLogout: () => void;
  onSessionExpired: () => void;
  onRefreshData: () => Promise<boolean>;
  onTokenUpdate?: (nextToken: string) => void;
  onToast: (message: string, type?: ToastType) => void;
  onConfirm: (message: string) => Promise<boolean>;
}

export function AdminPanelModal({
  open,
  authToken,
  appData,
  confirmOpen,
  onClose,
  onLogout,
  onSessionExpired,
  onRefreshData,
  onTokenUpdate,
  onToast,
  onConfirm,
}: AdminPanelModalProps) {
  const [activeTab, setActiveTab] = useState<AdminTabName>("Pengurus");
  const [mobileView, setMobileView] = useState<"form" | "list">("form");
  const [editId, setEditId] = useState("");
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [mutationPending, setMutationPending] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [needsScriptSync, setNeedsScriptSync] = useState(false);
  const [scriptPin, setScriptPin] = useState("");
  const [syncingScript, setSyncingScript] = useState(false);

  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => titleRef.current?.focus(), 0);
    setActiveTab("Pengurus");
    setEditId("");
    setFormValues({});
    setMobileView("form");
    setNeedsScriptSync(false);
    setScriptPin("");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !confirmOpen) {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [open, confirmOpen, onClose]);

  if (!open) return null;

  const fields = ADMIN_FIELD_CONFIGS[activeTab];
  const dataKey = TAB_TO_DATA_KEY[activeTab];
  const items = (appData[dataKey] || []) as Record<string, unknown>[];

  const handleTabSwitch = (tab: AdminTabName) => {
    setActiveTab(tab);
    setEditId("");
    setFormValues({});
    setMobileView("form");
  };

  const resetForm = () => {
    setEditId("");
    setFormValues({});
  };

  const handleEdit = (item: Record<string, unknown>) => {
    setMobileView("form");
    setEditId(String(item.ID || ""));
    const nextValues: Record<string, string> = {};
    fields.forEach((f) => {
      nextValues[f.name] = String(item[f.name] || "");
    });
    setFormValues(nextValues);
  };

  const handleSyncScriptPin = async (e: FormEvent) => {
    e.preventDefault();
    if (!scriptPin.trim() || syncingScript) return;
    setSyncingScript(true);
    try {
      const response = await fetch("/api/admin/sync-token", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ pin: scriptPin.trim() }),
      });
      const res = await response.json();
      if (response.status === 401 && res.code === "UNAUTHORIZED") {
        onSessionExpired();
        return;
      }
      if (response.ok && res.status === "success") {
        if (typeof res.token === "string" && onTokenUpdate) {
          onTokenUpdate(res.token);
        }
        setNeedsScriptSync(false);
        setScriptPin("");
        onToast(res.message || "Koneksi tulis Google Sheets aktif.", "success");
      } else {
        onToast(res.message || "PIN tidak cocok dengan Google Apps Script.", "error");
      }
    } catch {
      onToast("Koneksi gagal. Silakan coba kembali.", "error");
    } finally {
      setSyncingScript(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (mutationPending) return;

    const record: Record<string, string> = {};
    fields.forEach((f) => {
      record[f.name] = (formValues[f.name] || "").trim();
    });

    if (activeTab === "Monitoring") {
      const validLink = sanitizeUrl(record.Link, "");
      if (!validLink) {
        onToast("URL Monitoring harus berupa tautan http:// atau https:// yang valid.", "error");
        return;
      }
      record.Link = validLink;
    }

    setMutationPending(true);
    try {
      const response = await fetch("/api/admin/record", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          action: editId ? "update" : "create",
          sheet: activeTab,
          id: editId,
          record,
        }),
      });
      const res = await response.json();
      if (response.status === 401) {
        onSessionExpired();
        return;
      }
      if (res.code === "SCRIPT_AUTH_REQUIRED") {
        setNeedsScriptSync(true);
        onToast(res.message || "Sambungkan PIN Admin Apps Script terlebih dahulu.", "error");
        return;
      }
      if (response.ok && res.status === "success") {
        resetForm();
        const refreshed = await onRefreshData();
        onToast(res.message || "Data berhasil disimpan.", "success");
        if (!refreshed) {
          onToast("Data tersimpan, tetapi daftar terbaru belum berhasil dimuat.", "error");
        }
      } else {
        onToast(res.message || "Operasi gagal. Periksa kembali isian Anda.", "error");
      }
    } catch {
      onToast("Koneksi gagal. Isian formulir tetap tersedia untuk dicoba kembali.", "error");
    } finally {
      setMutationPending(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (mutationPending) return;
    const confirmed = await onConfirm(
      "Data yang dihapus tidak dapat dipulihkan. Lanjutkan menghapus data ini?"
    );
    if (!confirmed) return;

    setMutationPending(true);
    setDeletingId(id);
    try {
      const response = await fetch("/api/admin/record", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          action: "delete",
          sheet: activeTab,
          id,
        }),
      });
      const res = await response.json();
      if (response.status === 401) {
        onSessionExpired();
        return;
      }
      if (res.code === "SCRIPT_AUTH_REQUIRED") {
        setNeedsScriptSync(true);
        onToast(res.message || "Sambungkan PIN Admin Apps Script terlebih dahulu.", "error");
        return;
      }
      if (response.ok && res.status === "success") {
        const refreshed = await onRefreshData();
        onToast(res.message || "Data berhasil dihapus.", "success");
        if (!refreshed) {
          onToast("Data dihapus, tetapi daftar terbaru belum berhasil dimuat.", "error");
        }
      } else {
        onToast(res.message || "Data gagal dihapus.", "error");
      }
    } catch {
      onToast("Koneksi gagal. Data belum dapat dihapus.", "error");
    } finally {
      setMutationPending(false);
      setDeletingId(null);
    }
  };

  return (
    <div
      id="admin-panel-modal"
      className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-sm overflow-y-auto p-2 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-panel-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-2xl max-w-5xl mx-auto my-1 sm:my-4 shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-3rem)]">
        <div className="bg-emerald-900 text-white px-4 sm:px-6 py-4 flex items-center justify-between shrink-0 gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-wrap">
            <span className="hidden sm:inline-flex px-2.5 py-1 rounded bg-amber-400 text-emerald-950 font-extrabold text-xs">
              ADMIN MODE
            </span>
            <h3
              ref={titleRef}
              id="admin-panel-title"
              tabIndex={-1}
              className="font-bold text-sm sm:text-lg truncate"
            >
              Manajemen Data KMM Daerah
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onLogout}
              className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition min-h-[2.5rem]"
            >
              Keluar
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup panel admin"
              className="p-2 rounded-lg bg-emerald-800 hover:bg-emerald-700 text-white min-h-[2.5rem] min-w-[2.5rem] flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {needsScriptSync && (
          <form
            onSubmit={handleSyncScriptPin}
            className="bg-amber-50 border-b border-amber-200 px-4 sm:px-6 py-3 flex flex-col sm:flex-row sm:items-center gap-2.5 shrink-0"
          >
            <div className="flex items-center gap-2 text-xs text-amber-950 font-medium flex-1 min-w-0">
              <KeyRound className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                Masukkan PIN Admin Google Apps Script untuk mengaktifkan penyimpanan ke Spreadsheet:
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="password"
                required
                maxLength={128}
                placeholder="PIN Apps Script..."
                value={scriptPin}
                onChange={(e) => setScriptPin(e.target.value)}
                className="px-3 py-2 rounded-lg border border-amber-300 bg-white text-xs focus:ring-2 focus:ring-amber-500 outline-none min-w-[10rem]"
              />
              <button
                type="submit"
                disabled={syncingScript}
                className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold whitespace-nowrap disabled:opacity-60 min-h-[2.4rem]"
              >
                {syncingScript ? "Menyambung..." : "Sambungkan"}
              </button>
            </div>
          </form>
        )}

        <div
          className="border-b border-slate-200 bg-slate-50 px-4 sm:px-6 flex overflow-x-auto gap-4 shrink-0"
          role="tablist"
          aria-label="Pilih data yang dikelola"
        >
          {ADMIN_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleTabSwitch(tab.id)}
                className={
                  active
                    ? "py-3.5 text-sm font-bold border-b-2 border-emerald-800 text-emerald-900 whitespace-nowrap"
                    : "py-3.5 text-sm font-medium border-b-2 border-transparent text-slate-500 hover:text-slate-800 whitespace-nowrap"
                }
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="admin-mobile-nav shrink-0" role="tablist" aria-label="Panel admin">
          <button
            type="button"
            role="tab"
            aria-selected={mobileView === "form"}
            className={`admin-mobile-tab ${mobileView === "form" ? "active" : ""}`}
            onClick={() => setMobileView("form")}
          >
            Form Input
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileView === "list"}
            className={`admin-mobile-tab ${mobileView === "list" ? "active" : ""}`}
            onClick={() => setMobileView("list")}
          >
            Daftar Data ({items.length})
          </button>
        </div>

        <div
          className="admin-panel-content p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 overflow-y-auto overscroll-contain flex-1 min-h-0"
          data-mobile-view={mobileView}
        >
          <div className="admin-form-panel lg:col-span-5 bg-slate-50 p-4 sm:p-5 rounded-xl border border-slate-200 h-fit">
            <div className="flex items-center justify-between mb-4">
              <h4 className="font-bold text-slate-800 text-sm">
                {editId ? `Edit Data ${activeTab}` : `Tambah Data ${activeTab}`}
              </h4>
              {editId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs text-red-600 hover:underline font-medium"
                >
                  Batal Edit
                </button>
              )}
            </div>
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div className="space-y-3">
                {fields.map((f) => {
                  const val = formValues[f.name] || "";
                  if (f.isPanitiaField) {
                    return (
                      <div key={f.name}>
                        <label
                          htmlFor={`field-${f.name}`}
                          className="block text-xs font-semibold text-slate-700 mb-1"
                        >
                          {f.label}
                        </label>
                        <div className="mb-2 flex flex-wrap gap-1">
                          <span className="text-[11px] text-slate-500">
                            Pilih cepat dari data pengurus:
                          </span>
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              const picked = e.target.value;
                              if (!picked) return;
                              setFormValues((prev) => ({
                                ...prev,
                                [f.name]: prev[f.name] ? `${prev[f.name]}\n${picked}` : picked,
                              }));
                              e.target.value = "";
                            }}
                            className="w-full text-xs px-2 py-2 rounded-lg border border-slate-300 bg-white min-h-[2.5rem]"
                          >
                            <option value="">-- Tarik Nama dari Struktur Pengurus --</option>
                            {appData.pengurus.map((p, idx) => (
                              <option
                                key={p.ID || idx}
                                value={`${p.Nama || ""} - ${p.Dapukan || ""}`}
                              >
                                {p.Nama || ""} ({p.Dapukan || ""})
                              </option>
                            ))}
                          </select>
                        </div>
                        <textarea
                          id={`field-${f.name}`}
                          rows={5}
                          maxLength={f.maxLength}
                          required={f.required}
                          value={val}
                          onChange={(e) =>
                            setFormValues((prev) => ({ ...prev, [f.name]: e.target.value }))
                          }
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:ring-2 focus:ring-emerald-700 outline-none bg-white"
                        />
                      </div>
                    );
                  }
                  if (f.type === "textarea") {
                    return (
                      <div key={f.name}>
                        <label
                          htmlFor={`field-${f.name}`}
                          className="block text-xs font-semibold text-slate-700 mb-1"
                        >
                          {f.label}
                        </label>
                        <textarea
                          id={`field-${f.name}`}
                          rows={5}
                          maxLength={f.maxLength}
                          required={f.required}
                          value={val}
                          onChange={(e) =>
                            setFormValues((prev) => ({ ...prev, [f.name]: e.target.value }))
                          }
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:ring-2 focus:ring-emerald-700 outline-none bg-white"
                        />
                      </div>
                    );
                  }
                  return (
                    <div key={f.name}>
                      <label
                        htmlFor={`field-${f.name}`}
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        {f.label}
                      </label>
                      <input
                        type={f.type}
                        id={`field-${f.name}`}
                        maxLength={f.maxLength}
                        required={f.required}
                        value={val}
                        onChange={(e) =>
                          setFormValues((prev) => ({ ...prev, [f.name]: e.target.value }))
                        }
                        className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm focus:ring-2 focus:ring-emerald-700 outline-none bg-white min-h-[2.75rem]"
                      />
                    </div>
                  );
                })}
              </div>
              <button
                type="submit"
                disabled={mutationPending}
                className="w-full py-2.5 rounded-xl bg-emerald-800 hover:bg-emerald-700 text-white font-semibold text-sm shadow transition disabled:opacity-65 min-h-[2.85rem]"
              >
                {mutationPending && !deletingId ? "Menyimpan..." : "Simpan ke Spreadsheet"}
              </button>
            </form>
          </div>

          <div className="admin-list-panel lg:col-span-7">
            <h4 className="font-bold text-slate-800 text-sm mb-3">
              Daftar Data ({items.length})
            </h4>
            <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1 overscroll-contain">
              {items.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">Belum ada data.</p>
              ) : (
                items.map((item, idx) => {
                  const id = String(item.ID || "");
                  const title = String(
                    item.Nama ||
                      item.Dapukan ||
                      item.Kegiatan ||
                      item.Bulan ||
                      item.NamaKegiatan ||
                      item.JudulBagian ||
                      "Item"
                  );
                  const subtitle = item.Nama
                    ? `${String(item.Dapukan || "")} • ${String(item.Desa || "")}`
                    : String(
                        item.NamaPetugas || item.DaftarPanitia || item.IsiTupoksi || item.Link || ""
                      );
                  return (
                    <div
                      key={id || idx}
                      className="p-3.5 rounded-xl border border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-sm text-slate-900 truncate">{title}</p>
                        <p className="text-xs text-slate-500 truncate">{subtitle}</p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                        <button
                          type="button"
                          disabled={mutationPending}
                          onClick={() => handleEdit(item)}
                          className="px-3 py-1.5 rounded-lg bg-amber-100 text-amber-800 text-xs font-semibold disabled:opacity-60 min-h-[2.4rem]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={mutationPending}
                          onClick={() => handleDelete(id)}
                          className="px-3 py-1.5 rounded-lg bg-red-100 text-red-700 text-xs font-semibold disabled:opacity-60 min-h-[2.4rem]"
                        >
                          {deletingId === id ? "Menghapus..." : "Hapus"}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
