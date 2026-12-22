import { FormEvent, useEffect, useRef, useState } from "react";
import { ArrowRight, Eye, EyeOff, KeyRound, Lock, ShieldCheck } from "lucide-react";
import { UserRole } from "../types";

const LOGO_SRC = "/assets/aistudio/logokmm_731c46a5.jpeg";

interface PinGateScreenProps {
  setupRequired: boolean;
  onSetupComplete: () => void;
  onAuthenticated: (token: string, role: UserRole) => void;
}

export function PinGateScreen({
  setupRequired,
  onSetupComplete,
  onAuthenticated,
}: PinGateScreenProps) {
  // Single-field login state
  const [pin, setPin] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // First-run automatic setup state
  const [accessPin, setAccessPin] = useState("");
  const [accessConfirm, setAccessConfirm] = useState("");
  const [adminPin, setAdminPin] = useState("");
  const [adminConfirm, setAdminConfirm] = useState("");
  const [appsScriptUrl, setAppsScriptUrl] = useState("");
  const [showSetupPins, setShowSetupPins] = useState(false);

  const pinInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!setupRequired) {
      pinInputRef.current?.focus();
    }
  }, [setupRequired]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = pin.trim();
    if (!cleaned || submitting) return;

    setSubmitting(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: cleaned }),
      });
      const res = await response.json();
      if (response.ok && res.status === "success" && res.token && (res.role === "admin" || res.role === "access")) {
        setPin("");
        onAuthenticated(res.token, res.role);
      } else {
        setError(res.message || "PIN tidak valid. Periksa kembali lalu coba lagi.");
        pinInputRef.current?.focus();
      }
    } catch {
      setError("Koneksi ke server gagal. Periksa jaringan lalu coba lagi.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetup = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const cleanAccess = accessPin.trim();
    const cleanAdmin = adminPin.trim();

    if (cleanAccess.length < 6) {
      setError("PIN Akses Masuk minimal 6 karakter.");
      return;
    }
    if (cleanAccess !== accessConfirm.trim()) {
      setError("Konfirmasi PIN Akses Masuk tidak cocok.");
      return;
    }
    if (cleanAdmin.length < 8) {
      setError("PIN Admin minimal 8 karakter.");
      return;
    }
    if (cleanAdmin !== adminConfirm.trim()) {
      setError("Konfirmasi PIN Admin tidak cocok.");
      return;
    }
    if (cleanAccess === cleanAdmin) {
      setError("PIN Akses Masuk dan PIN Admin harus berbeda.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      const response = await fetch("/api/auth/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessPin: cleanAccess,
          adminPin: cleanAdmin,
          ...(appsScriptUrl.trim() ? { appsScriptUrl: appsScriptUrl.trim() } : {}),
        }),
      });
      const res = await response.json();
      if (response.ok && res.status === "success") {
        setAccessPin("");
        setAccessConfirm("");
        setAdminPin("");
        setAdminConfirm("");
        setAppsScriptUrl("");
        onSetupComplete();
      } else {
        setError(res.message || "Gagal menyimpan konfigurasi PIN.");
      }
    } catch {
      setError("Koneksi ke server gagal. Coba beberapa saat lagi.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-gradient-to-br from-emerald-950 via-emerald-900 to-emerald-850 flex flex-col justify-center items-center px-4 py-8 relative overflow-hidden">
      <div
        aria-hidden="true"
        className="absolute inset-0 opacity-10 bg-[radial-gradient(#fbbf24_1px,transparent_1px)] [background-size:24px_24px] pointer-events-none"
      />

      <main className="relative z-10 w-full max-w-md">
        <div className="bg-white rounded-3xl shadow-2xl border border-white/20 p-6 sm:p-8">
          <div className="flex flex-col items-center text-center mb-6">
            <div className="w-20 h-20 rounded-2xl bg-emerald-950 p-2 shadow-lg mb-4 flex items-center justify-center ring-2 ring-amber-400/40">
              <img
                src={LOGO_SRC}
                alt="Logo KMM Daerah Karanganyar Barat"
                className="w-full h-full object-contain rounded-xl"
              />
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-emerald-950 tracking-tight">
              KMM Daerah Karanganyar Barat
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed max-w-xs">
              {setupRequired
                ? "Pengaturan awal keamanan portal: tentukan kedua kode akses untuk mengaktifkan aplikasi."
                : "Masukkan PIN untuk mengakses portal informasi dan koordinasi."}
            </p>
          </div>

          {setupRequired ? (
            <form onSubmit={handleSetup} className="space-y-4">
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 flex items-start gap-2.5 text-xs text-amber-900">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                <span>
                  Halaman inisialisasi otomatis ini hanya muncul satu kali dan akan terkunci setelah
                  kedua PIN tersimpan sebagai hash aman di server.
                </span>
              </div>

              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="setup-access-pin"
                    className="block text-xs font-bold text-slate-700 mb-1"
                  >
                    PIN Akses Masuk (min. 6 karakter)
                  </label>
                  <input
                    id="setup-access-pin"
                    type={showSetupPins ? "text" : "password"}
                    required
                    minLength={6}
                    maxLength={128}
                    autoComplete="new-password"
                    value={accessPin}
                    onChange={(e) => setAccessPin(e.target.value)}
                    placeholder="Untuk anggota (tanpa akses monitoring)"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-emerald-700 outline-none bg-slate-50"
                  />
                </div>
                <div>
                  <label
                    htmlFor="setup-access-confirm"
                    className="block text-xs font-semibold text-slate-600 mb-1"
                  >
                    Ulangi PIN Akses Masuk
                  </label>
                  <input
                    id="setup-access-confirm"
                    type={showSetupPins ? "text" : "password"}
                    required
                    minLength={6}
                    maxLength={128}
                    autoComplete="new-password"
                    value={accessConfirm}
                    onChange={(e) => setAccessConfirm(e.target.value)}
                    placeholder="Konfirmasi PIN Akses"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-emerald-700 outline-none bg-slate-50"
                  />
                </div>

                <div className="border-t border-slate-200 pt-3">
                  <label
                    htmlFor="setup-admin-pin"
                    className="block text-xs font-bold text-emerald-950 mb-1"
                  >
                    PIN Admin (min. 8 karakter)
                  </label>
                  <input
                    id="setup-admin-pin"
                    type={showSetupPins ? "text" : "password"}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    value={adminPin}
                    onChange={(e) => setAdminPin(e.target.value)}
                    placeholder="Akses penuh + monitoring & kelola data"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-emerald-700 outline-none bg-slate-50"
                  />
                </div>
                <div>
                  <label
                    htmlFor="setup-admin-confirm"
                    className="block text-xs font-semibold text-slate-600 mb-1"
                  >
                    Ulangi PIN Admin
                  </label>
                  <input
                    id="setup-admin-confirm"
                    type={showSetupPins ? "text" : "password"}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    value={adminConfirm}
                    onChange={(e) => setAdminConfirm(e.target.value)}
                    placeholder="Konfirmasi PIN Admin"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-emerald-700 outline-none bg-slate-50"
                  />
                </div>
                <div className="border-t border-slate-200 pt-3">
                  <label
                    htmlFor="setup-script-url"
                    className="block text-xs font-bold text-slate-700 mb-1"
                  >
                    URL Web App Apps Script (opsional bila sudah di Secrets)
                  </label>
                  <input
                    id="setup-script-url"
                    type="url"
                    maxLength={2048}
                    autoComplete="off"
                    value={appsScriptUrl}
                    onChange={(e) => setAppsScriptUrl(e.target.value)}
                    placeholder="https://script.google.com/macros/s/.../exec"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs focus:ring-2 focus:ring-emerald-700 outline-none bg-slate-50"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showSetupPins}
                  onChange={(e) => setShowSetupPins(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-800 focus:ring-emerald-700"
                />
                Tampilkan karakter PIN
              </label>

              {error && (
                <p
                  role="alert"
                  className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2 font-medium text-center"
                >
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 px-4 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white font-bold text-sm shadow-lg transition flex items-center justify-center gap-2 min-h-[2.85rem] disabled:opacity-65"
              >
                <KeyRound className="w-4 h-4" />
                <span>{submitting ? "Menyimpan..." : "Aktifkan Keamanan 2 PIN"}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label
                  htmlFor="gate-pin-input"
                  className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2 text-center"
                >
                  Masukkan PIN
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={pinInputRef}
                    id="gate-pin-input"
                    type={showPin ? "text" : "password"}
                    required
                    maxLength={128}
                    autoComplete="current-password"
                    placeholder="••••••"
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    className="w-full pl-10 pr-12 py-3.5 rounded-xl border border-slate-300 text-center tracking-[0.22em] font-bold text-lg text-slate-900 focus:ring-2 focus:ring-emerald-700 focus:border-emerald-700 outline-none bg-slate-50 transition min-h-[3.25rem]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPin((prev) => !prev)}
                    aria-label={showPin ? "Sembunyikan PIN" : "Tampilkan PIN"}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-500 hover:text-emerald-900 rounded-lg min-h-[2.5rem] min-w-[2.5rem] flex items-center justify-center"
                  >
                    {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 text-center mt-2">
                  Hubungi pengurus apabila Anda belum memiliki PIN.
                </p>
              </div>

              {error && (
                <p
                  role="alert"
                  className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5 font-medium text-center"
                >
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting || !pin.trim()}
                className="w-full py-3.5 px-4 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white font-bold text-sm shadow-lg transition flex items-center justify-center gap-2 min-h-[3rem] disabled:opacity-60"
              >
                <span>{submitting ? "Memverifikasi..." : "Masuk ke Portal"}</span>
                {!submitting && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>
          )}
        </div>

        <p className="text-center text-[11px] text-emerald-200/80 mt-5">
          &copy; {new Date().getFullYear()} Kepengurusan KMM Daerah Karanganyar Barat
        </p>
      </main>
    </div>
  );
}
