import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  LogOut,
  Menu,
  RefreshCw,
  Settings,
  Shield,
  X,
} from "lucide-react";
import {
  AgendaFilter,
  AppData,
  ConnectionState,
  EMPTY_APP_DATA,
  PUBLIC_DATA_CACHE_KEY,
  ToastItem,
  ToastType,
  UserRole,
  extractCacheablePublicData,
  formatTanggalIndo,
  getLocalISODate,
  getPiketPeriodSortKey,
  normalizeRoleData,
  parseLocalDate,
  sanitizeUrl,
  splitCleanLines,
  stripLeadingBullet,
} from "./types";
import { AdminPanelModal } from "./components/AdminModal";
import { ConfirmModal, ToastRegion } from "./components/ConfirmAndToast";
import { PinGateScreen } from "./components/PinGateScreen";

const LOGO_SRC = "/assets/aistudio/logokmm_731c46a5.jpeg";

function SkeletonCard() {
  return (
    <div className="skeleton-card" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}

export default function App() {
  // Status inisialisasi & sesi 2-PIN (token disimpan HANYA di memori React)
  const [authChecking, setAuthChecking] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<UserRole | null>(null);

  const [appData, setAppData] = useState<AppData>(EMPTY_APP_DATA);
  const [publicDataLoaded, setPublicDataLoaded] = useState(false);
  const [connectionState, setConnectionState] = useState<ConnectionState>("loading");
  const [connectionMessage, setConnectionMessage] = useState("Memuat data...");
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDesa, setSelectedDesa] = useState("");
  const [agendaFilter, setAgendaFilter] = useState<AgendaFilter>("all");
  const [adminPanelOpen, setAdminPanelOpen] = useState(false);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmMessage, setConfirmMessage] = useState<string | null>(null);

  const fetchInProgressRef = useRef(false);
  const dataLoadedRef = useRef(false);
  const toastIdRef = useRef(0);
  const confirmResolverRef = useRef<((confirmed: boolean) => void) | null>(null);
  const mobileMenuBtnRef = useRef<HTMLButtonElement>(null);

  const isAdmin = userRole === "admin";
  const yearNow = new Date().getFullYear();

  const showToast = useCallback((message: string, type: ToastType = "info") => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev, { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4800);
  }, []);

  const showConfirm = useCallback((message: string) => {
    if (confirmResolverRef.current) {
      confirmResolverRef.current(false);
    }
    setConfirmMessage(message);
    return new Promise<boolean>((resolve) => {
      confirmResolverRef.current = resolve;
    });
  }, []);

  const resolveConfirm = useCallback((confirmed: boolean) => {
    setConfirmMessage(null);
    const resolver = confirmResolverRef.current;
    confirmResolverRef.current = null;
    if (resolver) resolver(confirmed);
  }, []);

  const clearSessionState = useCallback(() => {
    setAuthToken(null);
    setUserRole(null);
    setAdminPanelOpen(false);
    setMobileMenuOpen(false);
    setAppData(EMPTY_APP_DATA);
    setPublicDataLoaded(false);
    dataLoadedRef.current = false;
    setSearchQuery("");
    setSelectedDesa("");
    setAgendaFilter("all");
  }, []);

  const handleLogout = useCallback(async () => {
    const currentToken = authToken;
    clearSessionState();
    showToast("Sesi berakhir. Silakan masukkan PIN untuk masuk kembali.", "success");
    if (!currentToken || !navigator.onLine) return;
    fetch("/api/auth/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${currentToken}` },
    }).catch(() => {});
  }, [authToken, clearSessionState, showToast]);

  const handleSessionExpired = useCallback(() => {
    clearSessionState();
    showToast("Sesi telah kedaluwarsa. Masukkan PIN kembali.", "error");
  }, [clearSessionState, showToast]);

  const loadCachedNonSensitiveData = useCallback((role: UserRole) => {
    try {
      const stored = localStorage.getItem(PUBLIC_DATA_CACHE_KEY);
      if (!stored) return false;
      const parsed = JSON.parse(stored);
      if (!parsed || !parsed.data || typeof parsed.updatedAt !== "number") return false;
      const normalized = normalizeRoleData(parsed.data, role);
      setAppData(normalized);
      setPublicDataLoaded(true);
      dataLoadedRef.current = true;
      const updated = new Date(parsed.updatedAt).toLocaleString("id-ID");
      setConnectionState(navigator.onLine ? "cached" : "offline");
      setConnectionMessage(`Data cache · diperbarui ${updated}`);
      return true;
    } catch {
      return false;
    }
  }, []);

  const fetchAllData = useCallback(
    async (options: { announce?: boolean; tokenOverride?: string; roleOverride?: UserRole } = {}) => {
      const token = options.tokenOverride ?? authToken;
      const role = options.roleOverride ?? userRole;
      if (!token || !role || fetchInProgressRef.current) return false;

      fetchInProgressRef.current = true;
      setIsRefreshing(true);
      setConnectionState("loading");
      setConnectionMessage("Memperbarui data...");

      try {
        const response = await fetch("/api/data", {
          method: "GET",
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });

        if (response.status === 401) {
          handleSessionExpired();
          return false;
        }

        const result = await response.json();
        if (!response.ok || result.status !== "success" || !result.data) {
          throw new Error(result.message || "Format data server tidak valid.");
        }

        const activeRole: UserRole = result.role === "admin" ? "admin" : "access";
        const data = normalizeRoleData(result.data, activeRole);
        const updatedAt = typeof result.updatedAt === "number" ? result.updatedAt : Date.now();
        setAppData(data);
        setPublicDataLoaded(true);
        dataLoadedRef.current = true;

        // Simpan cache lokal HANYA untuk data non-sensitif (monitoring TIDAK PERNAH dicache)
        try {
          localStorage.setItem(
            PUBLIC_DATA_CACHE_KEY,
            JSON.stringify({ data: extractCacheablePublicData(data), updatedAt })
          );
        } catch {
          // Abaikan bila quota penyimpanan penuh
        }

        setConnectionState("online");
        setConnectionMessage(
          `Data diperbarui ${new Date(updatedAt).toLocaleTimeString("id-ID", {
            hour: "2-digit",
            minute: "2-digit",
          })}`
        );
        if (options.announce) showToast("Data berhasil diperbarui.", "success");
        return true;
      } catch {
        const hasCache = dataLoadedRef.current || loadCachedNonSensitiveData(role);
        const message = hasCache
          ? "Offline atau server sibuk · menampilkan cache terakhir"
          : "Data belum tersedia · periksa koneksi lalu coba lagi";
        if (!hasCache) {
          setAppData(EMPTY_APP_DATA);
          setPublicDataLoaded(true);
          dataLoadedRef.current = true;
        }
        setConnectionState(navigator.onLine ? "error" : "offline");
        setConnectionMessage(message);
        if (options.announce || !hasCache) {
          showToast(
            hasCache
              ? "Tidak dapat memperbarui data. Cache terakhir tetap ditampilkan."
              : "Data belum dapat dimuat. Periksa koneksi Anda.",
            "error"
          );
        }
        return false;
      } finally {
        fetchInProgressRef.current = false;
        setIsRefreshing(false);
      }
    },
    [authToken, userRole, handleSessionExpired, loadCachedNonSensitiveData, showToast]
  );

  // Periksa status setup awal & daftarkan Service Worker (tanpa banner install)
  useEffect(() => {
    // Hapus cache lama versi v1 yang berpotensi berisi data monitoring
    try {
      localStorage.removeItem("kmm_public_data_v1");
      sessionStorage.removeItem("kmm_admin_token");
    } catch {
      // Abaikan
    }

    fetch("/api/auth/status", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        setSetupRequired(Boolean(data?.setupRequired));
      })
      .catch(() => {
        setSetupRequired(false);
      })
      .finally(() => {
        setAuthChecking(false);
      });

    if ("serviceWorker" in navigator && window.isSecureContext) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  // Online/offline listeners saat pengguna sudah masuk
  useEffect(() => {
    if (!authToken || !userRole) return;
    const handleOnline = () => {
      setConnectionState("loading");
      setConnectionMessage("Koneksi pulih · memperbarui data...");
      fetchAllData();
    };
    const handleOffline = () => {
      setConnectionState("offline");
      setConnectionMessage(
        dataLoadedRef.current
          ? "Offline · menampilkan cache terakhir"
          : "Offline · data akan dimuat saat tersambung"
      );
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [authToken, userRole, fetchAllData]);

  // Pintasan keyboard: Ctrl+Alt+M hanya aktif untuk role admin
  useEffect(() => {
    if (!authToken) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isAdmin && e.ctrlKey && e.altKey && (e.key === "m" || e.key === "M")) {
        e.preventDefault();
        setAdminPanelOpen(true);
      } else if (e.key === "Escape" && mobileMenuOpen && !adminPanelOpen && !confirmMessage) {
        setMobileMenuOpen(false);
        mobileMenuBtnRef.current?.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [authToken, isAdmin, mobileMenuOpen, adminPanelOpen, confirmMessage]);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const handleChange = (event: MediaQueryListEvent) => {
      if (event.matches) setMobileMenuOpen(false);
    };
    mq.addEventListener("change", handleChange);
    return () => mq.removeEventListener("change", handleChange);
  }, []);

  const handleAuthenticated = useCallback(
    (token: string, role: UserRole) => {
      setAuthToken(token);
      setUserRole(role);
      setPublicDataLoaded(false);
      dataLoadedRef.current = false;
      loadCachedNonSensitiveData(role);
      fetchAllData({ tokenOverride: token, roleOverride: role });
      showToast(
        role === "admin"
          ? "Masuk sebagai Admin. Seluruh fitur & monitoring aktif."
          : "Berhasil masuk ke portal.",
        "success"
      );
    },
    [fetchAllData, loadCachedNonSensitiveData, showToast]
  );

  // Derived data
  const desaList = useMemo(() => {
    const set = new Set(
      appData.pengurus.map((p) => String(p.Desa || "").trim()).filter(Boolean)
    );
    return [...set].sort((a, b) => a.localeCompare(b, "id"));
  }, [appData.pengurus]);

  const effectiveDesa = useMemo(
    () => (desaList.includes(selectedDesa) ? selectedDesa : ""),
    [desaList, selectedDesa]
  );

  const filteredPengurus = useMemo(() => {
    const keyword = searchQuery.trim().toLocaleLowerCase("id");
    return appData.pengurus.filter((item) => {
      const matchText =
        String(item.Nama || "").toLocaleLowerCase("id").includes(keyword) ||
        String(item.Dapukan || "").toLocaleLowerCase("id").includes(keyword) ||
        String(item.Kelompok || "").toLocaleLowerCase("id").includes(keyword) ||
        String(item.Desa || "").toLocaleLowerCase("id").includes(keyword);
      const matchDesa = effectiveDesa === "" || String(item.Desa || "") === effectiveDesa;
      return matchText && matchDesa;
    });
  }, [appData.pengurus, searchQuery, effectiveDesa]);

  const nearestAgendaText = useMemo(() => {
    if (!publicDataLoaded) return "Memuat jadwal kegiatan...";
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const upcoming = appData.agenda
      .map((item, index) => ({ item, index, date: parseLocalDate(item.Tanggal) }))
      .filter((entry): entry is { item: typeof entry.item; index: number; date: Date } =>
        Boolean(entry.date && entry.date >= today)
      )
      .sort((a, b) => a.date.getTime() - b.date.getTime() || a.index - b.index);

    if (upcoming.length === 0) return "Belum ada agenda mendatang.";
    const nearest = upcoming[0];
    const activity = String(nearest.item.Kegiatan || "Agenda kegiatan").trim();
    const date = new Intl.DateTimeFormat("id-ID", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(nearest.date);
    return `${activity} · ${date}`;
  }, [appData.agenda, publicDataLoaded]);

  const todayISO = getLocalISODate();

  const filteredAgenda = useMemo(() => {
    return appData.agenda.filter((item) => {
      const tgl = String(item.Tanggal || "");
      if (agendaFilter === "upcoming") return tgl >= todayISO;
      if (agendaFilter === "past") return tgl < todayISO;
      return true;
    });
  }, [appData.agenda, agendaFilter, todayISO]);

  const latestPiket = useMemo(() => {
    return appData.piket
      .map((item, index) => ({ item, index, period: getPiketPeriodSortKey(item.Bulan) }))
      .sort((a, b) => {
        if (a.period === null && b.period === null) return b.index - a.index;
        if (a.period === null) return 1;
        if (b.period === null) return -1;
        return b.period - a.period;
      })
      .slice(0, 3)
      .map((entry) => entry.item);
  }, [appData.piket]);

  const validMonitoring = useMemo(() => {
    if (!isAdmin) return [];
    return appData.monitoring
      .map((item) => ({ item, safeUrl: sanitizeUrl(item.Link, "") }))
      .filter((entry) => Boolean(entry.safeUrl));
  }, [appData.monitoring, isAdmin]);

  const closeMobileMenu = () => setMobileMenuOpen(false);

  // Tampilan muat awal
  if (authChecking) {
    return (
      <div className="min-h-[100dvh] bg-gradient-to-br from-emerald-950 via-emerald-900 to-emerald-850 flex items-center justify-center text-white px-4">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 rounded-full border-4 border-amber-400/30 border-t-amber-400 animate-spin" />
          <p className="text-sm text-emerald-100 font-medium">Menyiapkan portal...</p>
        </div>
      </div>
    );
  }

  // Layar utama gerbang 2-PIN (1 kolom otomatis validasi akses vs admin)
  if (!authToken || !userRole) {
    return (
      <>
        <PinGateScreen
          setupRequired={setupRequired}
          onSetupComplete={() => {
            setSetupRequired(false);
            showToast("Keamanan 2 PIN aktif. Silakan masuk menggunakan salah satu PIN.", "success");
          }}
          onAuthenticated={handleAuthenticated}
        />
        <ToastRegion toasts={toasts} />
      </>
    );
  }

  return (
    <>
      <a className="skip-link" href="#main-content">
        Lewati ke konten utama
      </a>

      <div id="main-wrapper" className="min-h-[100dvh] flex flex-col">
        {/* NAVBAR */}
        <header className="sticky top-0 z-40 bg-emerald-900/95 backdrop-blur-md border-b border-emerald-800 text-white shadow-lg">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex items-center justify-between h-16 md:h-20 gap-3">
              <a
                href="#beranda"
                className="flex items-center gap-3 text-left min-w-0 shrink-0"
              >
                <img
                  src={LOGO_SRC}
                  alt="Logo KMM"
                  className="w-10 h-10 md:w-12 md:h-12 object-contain drop-shadow-md rounded-lg shrink-0"
                />
                <div className="min-w-0">
                  <span className="font-bold text-base sm:text-lg md:text-xl tracking-tight block leading-none truncate">
                    KMM DAERAH
                  </span>
                  <span className="text-[10px] sm:text-[11px] text-emerald-300 font-medium tracking-wider uppercase block mt-0.5 truncate">
                    Karanganyar Barat
                  </span>
                </div>
              </a>

              {/* Desktop Menu */}
              <nav className="hidden xl:flex items-center gap-1" aria-label="Navigasi utama">
                <a href="#beranda" className="px-3 py-2 rounded-lg text-sm font-medium hover:bg-emerald-800 hover:text-amber-300 transition whitespace-nowrap">
                  Beranda
                </a>
                <a href="#pengurus" className="px-3 py-2 rounded-lg text-sm font-medium hover:bg-emerald-800 hover:text-amber-300 transition whitespace-nowrap">
                  Struktur
                </a>
                <a href="#tupoksi" className="px-3 py-2 rounded-lg text-sm font-medium hover:bg-emerald-800 hover:text-amber-300 transition whitespace-nowrap">
                  Tupoksi
                </a>
                <a href="#agenda" className="px-3 py-2 rounded-lg text-sm font-medium hover:bg-emerald-800 hover:text-amber-300 transition whitespace-nowrap">
                  Agenda
                </a>
                <a href="#piket" className="px-3 py-2 rounded-lg text-sm font-medium hover:bg-emerald-800 hover:text-amber-300 transition whitespace-nowrap">
                  Jadwal Piket
                </a>
                <a href="#panitia" className="px-3 py-2 rounded-lg text-sm font-medium hover:bg-emerald-800 hover:text-amber-300 transition whitespace-nowrap">
                  Panitia Kecil
                </a>
                {isAdmin && (
                  <a
                    href="#monitoring"
                    className="px-3 py-2 rounded-lg text-sm font-semibold bg-amber-500 text-emerald-950 hover:bg-amber-400 transition shadow-sm whitespace-nowrap"
                  >
                    Monitoring
                  </a>
                )}
              </nav>

              {/* Desktop Actions */}
              <div className="hidden lg:flex items-center gap-2 shrink-0">
                {isAdmin && (
                  <>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wide bg-amber-400/20 text-amber-300 border border-amber-400/30">
                      <Shield className="w-3.5 h-3.5" />
                      Admin
                    </span>
                    <button
                      type="button"
                      onClick={() => setAdminPanelOpen(true)}
                      className="px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-800 hover:bg-emerald-700 border border-emerald-700 text-white transition flex items-center gap-1.5 min-h-[2.5rem] whitespace-nowrap"
                    >
                      <Settings className="w-3.5 h-3.5" />
                      Kelola Data
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={handleLogout}
                  className="px-3 py-2 rounded-lg text-xs font-semibold bg-white/10 hover:bg-red-600/90 text-white transition flex items-center gap-1.5 min-h-[2.5rem] whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Keluar
                </button>
              </div>

              {/* Mobile & Tablet Hamburger */}
              <div className="flex xl:hidden items-center gap-1.5 shrink-0">
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setAdminPanelOpen(true)}
                    aria-label="Buka panel admin"
                    className="lg:hidden p-2 rounded-lg bg-amber-500 text-emerald-950 hover:bg-amber-400 min-h-[2.75rem] min-w-[2.75rem] flex items-center justify-center"
                  >
                    <Settings className="h-5 w-5" />
                  </button>
                )}
                <button
                  ref={mobileMenuBtnRef}
                  type="button"
                  aria-label={mobileMenuOpen ? "Tutup menu navigasi" : "Buka menu navigasi"}
                  aria-controls="mobile-menu"
                  aria-expanded={mobileMenuOpen}
                  onClick={() => setMobileMenuOpen((prev) => !prev)}
                  className="p-2 rounded-lg text-emerald-100 hover:text-white hover:bg-emerald-800 focus:outline-none min-h-[2.75rem] min-w-[2.75rem] flex items-center justify-center"
                >
                  {mobileMenuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
                </button>
              </div>
            </div>
          </div>

          {/* Mobile / Tablet Dropdown */}
          {mobileMenuOpen && (
            <div
              id="mobile-menu"
              className="xl:hidden bg-emerald-950 border-t border-emerald-800 px-4 pt-3 pb-4 space-y-1 shadow-xl"
            >
              <div className="flex items-center justify-between px-3 py-2 mb-2 rounded-xl bg-emerald-900/70 border border-emerald-800">
                <span className="inline-flex items-center gap-2 text-xs font-bold text-amber-300">
                  <Shield className="w-4 h-4" />
                  {isAdmin ? "Mode Admin" : "Portal KMM"}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-200 hover:text-white px-2.5 py-1.5 rounded-lg bg-red-900/50 hover:bg-red-700 min-h-[2.25rem]"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Keluar
                </button>
              </div>

              <a href="#beranda" onClick={closeMobileMenu} className="block px-3 py-2.5 rounded-lg text-base font-medium hover:bg-emerald-800">
                Beranda
              </a>
              <a href="#pengurus" onClick={closeMobileMenu} className="block px-3 py-2.5 rounded-lg text-base font-medium hover:bg-emerald-800">
                Struktur Pengurus
              </a>
              <a href="#tupoksi" onClick={closeMobileMenu} className="block px-3 py-2.5 rounded-lg text-base font-medium hover:bg-emerald-800">
                Tupoksi Pengurus
              </a>
              <a href="#agenda" onClick={closeMobileMenu} className="block px-3 py-2.5 rounded-lg text-base font-medium hover:bg-emerald-800">
                Agenda Kegiatan
              </a>
              <a href="#piket" onClick={closeMobileMenu} className="block px-3 py-2.5 rounded-lg text-base font-medium hover:bg-emerald-800">
                Jadwal Piket
              </a>
              <a href="#panitia" onClick={closeMobileMenu} className="block px-3 py-2.5 rounded-lg text-base font-medium hover:bg-emerald-800">
                Panitia Kecil
              </a>
              {isAdmin && (
                <>
                  <a
                    href="#monitoring"
                    onClick={closeMobileMenu}
                    className="block px-3 py-2.5 rounded-lg text-base font-semibold text-amber-400 hover:bg-emerald-800"
                  >
                    Monitoring &amp; Evaluasi
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      closeMobileMenu();
                      setAdminPanelOpen(true);
                    }}
                    className="w-full text-left px-3 py-2.5 rounded-lg text-base font-semibold text-emerald-100 bg-emerald-800/70 hover:bg-emerald-700 mt-1 flex items-center gap-2 min-h-[2.75rem]"
                  >
                    <Settings className="w-4 h-4" />
                    Panel Kelola Data Admin
                  </button>
                </>
              )}
            </div>
          )}
        </header>

        <main id="main-content" className="flex-1">
          {/* 1. BERANDA */}
          <section
            id="beranda"
            className="relative bg-gradient-to-br from-emerald-950 via-emerald-900 to-emerald-850 text-white py-12 sm:py-16 md:py-22 overflow-hidden"
          >
            <div className="absolute inset-0 opacity-10 bg-[radial-gradient(#fbbf24_1px,transparent_1px)] [background-size:24px_24px] pointer-events-none" />
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
                <div className="lg:col-span-7 space-y-5 sm:space-y-6">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-800/80 border border-emerald-700 text-amber-300 text-[11px] sm:text-xs font-semibold tracking-wide">
                    <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse shrink-0" />
                    SISTEM INFORMASI &amp; KOORDINASI TERPADU
                  </div>
                  <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-tight">
                    Sinergi Kepengurusan <span className="text-amber-400">KMM Daerah</span> yang
                    Tertib &amp; Amanah
                  </h1>
                  <p className="text-emerald-100/90 text-sm sm:text-base lg:text-lg max-w-2xl leading-relaxed">
                    {isAdmin
                      ? "Pusat informasi resmi susunan pengurus, dapukan, tupoksi, agenda kegiatan, jadwal piket bulanan, panitia kecil, serta tautan monitoring dan evaluasi."
                      : "Pusat informasi resmi susunan pengurus, dapukan, tupoksi, agenda kegiatan, jadwal piket bulanan, dan panitia kecil KMM Daerah."}
                  </p>
                  <div className="flex flex-col sm:flex-row flex-wrap gap-3 pt-1">
                    {isAdmin ? (
                      <a
                        href="#monitoring"
                        className="px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-emerald-950 font-bold text-sm shadow-lg shadow-amber-500/20 transition flex items-center justify-center gap-2 min-h-[2.85rem]"
                      >
                        <span>Buka Link Monitoring</span>
                        <ArrowRight className="w-4 h-4" />
                      </a>
                    ) : (
                      <a
                        href="#agenda"
                        className="px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-emerald-950 font-bold text-sm shadow-lg shadow-amber-500/20 transition flex items-center justify-center gap-2 min-h-[2.85rem]"
                      >
                        <span>Lihat Agenda Kegiatan</span>
                        <ArrowRight className="w-4 h-4" />
                      </a>
                    )}
                    <a
                      href="#piket"
                      className="px-6 py-3 rounded-xl bg-emerald-800/70 hover:bg-emerald-800 border border-emerald-700 text-white font-semibold text-sm transition flex items-center justify-center min-h-[2.85rem]"
                    >
                      Cek Jadwal Piket
                    </a>
                  </div>
                  <p
                    className="connection-status"
                    data-state={connectionState}
                    role="status"
                    aria-live="polite"
                  >
                    <span className="connection-indicator" aria-hidden="true" />
                    <span>{connectionMessage}</span>
                  </p>
                </div>

                {/* Statistik */}
                <div className="lg:col-span-5">
                  <div className="bg-white/10 backdrop-blur-md border border-white/15 rounded-2xl p-5 sm:p-6 shadow-2xl space-y-5 sm:space-y-6">
                    <div className="flex items-center justify-between border-b border-white/10 pb-4 gap-3">
                      <h2 className="font-bold text-base sm:text-lg text-amber-300">
                        Ringkasan Data Aktif
                      </h2>
                      <button
                        type="button"
                        disabled={isRefreshing}
                        onClick={() => fetchAllData({ announce: true })}
                        title="Muat Ulang"
                        className="text-xs bg-emerald-800 hover:bg-emerald-700 px-3 py-1.5 rounded-lg text-emerald-100 transition flex items-center gap-1.5 min-h-[2.5rem] disabled:opacity-65 shrink-0"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`}
                        />
                        Refresh
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-3 sm:gap-4">
                      <div className="bg-emerald-950/60 p-3.5 sm:p-4 rounded-xl border border-emerald-800/60">
                        <p className="text-xs text-emerald-300 font-medium">Pengurus</p>
                        <p className="text-2xl sm:text-3xl font-extrabold text-white mt-1">
                          {publicDataLoaded ? appData.pengurus.length : "-"}
                        </p>
                      </div>
                      <div className="bg-emerald-950/60 p-3.5 sm:p-4 rounded-xl border border-emerald-800/60">
                        <p className="text-xs text-emerald-300 font-medium">Piket Bulanan</p>
                        <p className="text-2xl sm:text-3xl font-extrabold text-amber-400 mt-1">
                          {publicDataLoaded ? appData.piket.length : "-"}
                        </p>
                      </div>
                      <div className="bg-emerald-950/60 p-3.5 sm:p-4 rounded-xl border border-emerald-800/60">
                        <p className="text-xs text-emerald-300 font-medium">Panitia Kecil</p>
                        <p className="text-2xl sm:text-3xl font-extrabold text-white mt-1">
                          {publicDataLoaded ? appData.panitia.length : "-"}
                        </p>
                      </div>
                      {isAdmin ? (
                        <div className="bg-emerald-950/60 p-3.5 sm:p-4 rounded-xl border border-emerald-800/60">
                          <p className="text-xs text-emerald-300 font-medium">Monitoring</p>
                          <p className="text-2xl sm:text-3xl font-extrabold text-amber-400 mt-1">
                            {publicDataLoaded ? validMonitoring.length : "-"}
                          </p>
                        </div>
                      ) : (
                        <div className="bg-emerald-950/60 p-3.5 sm:p-4 rounded-xl border border-emerald-800/60">
                          <p className="text-xs text-emerald-300 font-medium">Agenda</p>
                          <p className="text-2xl sm:text-3xl font-extrabold text-amber-400 mt-1">
                            {publicDataLoaded ? appData.agenda.length : "-"}
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="bg-amber-500/15 border border-amber-400/30 rounded-xl p-4">
                      <p className="text-xs font-semibold text-amber-300 uppercase tracking-wider mb-1">
                        Sorotan Agenda Terdekat
                      </p>
                      <p className="text-sm text-white font-medium">{nearestAgendaText}</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 2. STRUKTUR PENGURUS */}
          <section id="pengurus" className="py-12 sm:py-16 md:py-20 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between mb-6 sm:mb-8 gap-4">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-700 bg-emerald-100 px-3 py-1 rounded-full">
                  Direktori SDM
                </span>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-2">
                  Struktur Pengurus KMM Daerah
                </h2>
                <p className="text-slate-600 text-sm mt-1">
                  Daftar pengurus berdasarkan dapukan serta asal desa dan kelompok.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto">
                <input
                  type="search"
                  aria-label="Cari pengurus berdasarkan nama, dapukan, desa, atau kelompok"
                  placeholder="Cari nama atau dapukan..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-emerald-600 outline-none bg-white w-full sm:w-64 min-h-[2.75rem]"
                />
                <select
                  aria-label="Filter pengurus berdasarkan desa"
                  value={effectiveDesa}
                  onChange={(e) => setSelectedDesa(e.target.value)}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-emerald-600 outline-none bg-white min-h-[2.75rem]"
                >
                  <option value="">Semua Desa</option>
                  {desaList.map((desa) => (
                    <option key={desa} value={desa}>
                      {desa}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Sheet-Style Horizontally Scrollable Table (Semua Perangkat) */}
            <div className="pengurus-table-wrap bg-white rounded-2xl shadow-sm border border-slate-300 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="text-left border-collapse">
                  <caption className="sr-only">
                    Daftar pengurus KMM Daerah Karanganyar Barat
                  </caption>
                  <thead>
                    <tr className="bg-emerald-900 text-white text-xs uppercase tracking-wider border-b border-emerald-800">
                      <th
                        scope="col"
                        className="font-semibold text-center border-r border-emerald-800/80 w-12"
                      >
                        No
                      </th>
                      <th scope="col" className="font-semibold border-r border-emerald-800/80">
                        Nama Lengkap
                      </th>
                      <th scope="col" className="font-semibold border-r border-emerald-800/80">
                        Dapukan (Jabatan)
                      </th>
                      <th scope="col" className="font-semibold border-r border-emerald-800/80">
                        Desa
                      </th>
                      <th scope="col" className="font-semibold">
                        Kelompok
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm" aria-busy={!publicDataLoaded}>
                    {!publicDataLoaded ? (
                      <tr>
                        {Array.from({ length: 5 }).map((_, idx) => (
                          <td key={idx} className="border-r border-slate-200 last:border-r-0">
                            <span className="loading-skeleton">&nbsp;</span>
                          </td>
                        ))}
                      </tr>
                    ) : filteredPengurus.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-slate-400">
                          Data pengurus tidak ditemukan.
                        </td>
                      </tr>
                    ) : (
                      filteredPengurus.map((item, index) => (
                        <tr
                          key={item.ID || index}
                          className="even:bg-slate-50/80 hover:bg-emerald-50/70 transition-colors"
                        >
                          <td className="text-slate-500 font-medium text-center border-r border-slate-200">
                            {index + 1}
                          </td>
                          <td className="font-semibold text-slate-900 border-r border-slate-200">
                            {item.Nama || ""}
                          </td>
                          <td className="border-r border-slate-200">
                            <span className="inline-block px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 font-semibold text-xs leading-snug">
                              {item.Dapukan || ""}
                            </span>
                          </td>
                          <td className="text-slate-700 border-r border-slate-200">
                            {item.Desa || ""}
                          </td>
                          <td className="text-slate-700">{item.Kelompok || ""}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <p className="md:hidden text-[11px] text-slate-500 bg-slate-50 border-t border-slate-200 px-3 py-1.5 text-center">
                Geser tabel ke samping untuk melihat seluruh kolom &rarr;
              </p>
            </div>
          </section>

          {/* 3. TUPOKSI PENGURUS */}
          <section id="tupoksi" className="py-12 sm:py-16 md:py-20 bg-slate-100/80 border-y border-slate-200">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <div className="max-w-3xl mb-8 sm:mb-10">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-800 bg-amber-100 px-3 py-1 rounded-full">
                  Pedoman Kerja
                </span>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-2">
                  Tupoksi Pengurus
                </h2>
                <p className="text-slate-600 text-sm mt-1">
                  Rincian tugas pokok dan fungsi kegiatan untuk masing-masing dapukan.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6">
                {!publicDataLoaded ? (
                  <>
                    <SkeletonCard />
                    <SkeletonCard />
                  </>
                ) : appData.tupoksi.length === 0 ? (
                  <div className="col-span-full py-10 text-center text-slate-400">
                    Belum ada rincian tupoksi.
                  </div>
                ) : (
                  appData.tupoksi.map((item, idx) => {
                    const lines = splitCleanLines(item.Tupoksi);
                    return (
                      <div
                        key={item.ID || idx}
                        className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-sm min-w-0"
                      >
                        <div className="flex items-center gap-3 border-b border-slate-100 pb-3 mb-4">
                          <div className="w-9 h-9 rounded-lg bg-emerald-900 text-amber-400 flex items-center justify-center font-bold text-sm shrink-0">
                            📋
                          </div>
                          <h3 className="font-bold text-base sm:text-lg text-emerald-950 break-words">
                            {item.Dapukan || ""}
                          </h3>
                        </div>
                        <ol className="space-y-2 list-none">
                          {lines.map((line, lIdx) => (
                            <li
                              key={lIdx}
                              className="flex items-start gap-2.5 text-sm text-slate-700 leading-relaxed py-0.5"
                            >
                              <span className="text-amber-700 font-extrabold min-w-[1.25rem]">
                                {lIdx + 1}.
                              </span>
                              <span className="break-words min-w-0">
                                {stripLeadingBullet(line)}
                              </span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </section>

          {/* 4. AGENDA KEGIATAN */}
          <section id="agenda" className="py-12 sm:py-16 md:py-20 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between mb-6 sm:mb-8 gap-4">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-700 bg-emerald-100 px-3 py-1 rounded-full">
                  Jadwal &amp; Program
                </span>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-2">
                  Agenda Kegiatan KMM
                </h2>
                <p className="text-slate-600 text-sm mt-1">
                  Kalender kegiatan rutin maupun insidental KMM Daerah.
                </p>
              </div>
              <div className="grid grid-cols-3 md:flex gap-2 w-full md:w-auto">
                {(
                  [
                    { key: "all", label: "Semua" },
                    { key: "upcoming", label: "Mendatang" },
                    { key: "past", label: "Selesai" },
                  ] as const
                ).map((btn) => {
                  const active = agendaFilter === btn.key;
                  return (
                    <button
                      key={btn.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setAgendaFilter(btn.key)}
                      className={
                        active
                          ? "agenda-filter-btn px-3 sm:px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-900 text-white transition"
                          : "agenda-filter-btn px-3 sm:px-4 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 transition"
                      }
                    >
                      {btn.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
              {!publicDataLoaded ? (
                <>
                  <SkeletonCard />
                  <SkeletonCard />
                  <SkeletonCard />
                </>
              ) : filteredAgenda.length === 0 ? (
                <div className="col-span-full py-10 text-center text-slate-400">
                  Tidak ada agenda kegiatan.
                </div>
              ) : (
                filteredAgenda.map((item, idx) => {
                  const isUpcoming = String(item.Tanggal || "") >= todayISO;
                  return (
                    <div
                      key={item.ID || idx}
                      className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-sm flex flex-col justify-between min-w-0"
                    >
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                          <span
                            className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                              isUpcoming
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-slate-200 text-slate-600"
                            }`}
                          >
                            {isUpcoming ? "Akan Datang" : "Terlaksana"}
                          </span>
                          <span className="text-xs font-semibold text-amber-700 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200">
                            {formatTanggalIndo(item.Tanggal)}
                          </span>
                        </div>
                        <h3 className="font-bold text-base sm:text-lg text-slate-900 mb-2 break-words">
                          {item.Kegiatan || ""}
                        </h3>
                        {item.WaktuTempat && (
                          <p className="text-xs font-medium text-emerald-700 mb-2 break-words">
                            📍 {item.WaktuTempat}
                          </p>
                        )}
                        <p className="text-sm text-slate-600 leading-relaxed break-words">
                          {item.Keterangan || "-"}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* 5. JADWAL PIKET */}
          <section id="piket" className="py-12 sm:py-16 md:py-20 bg-slate-100/80 border-y border-slate-200">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <div className="max-w-3xl mb-8 sm:mb-10">
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-700 bg-emerald-100 px-3 py-1 rounded-full">
                  Piket &amp; Tugas
                </span>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-2">
                  Jadwal &amp; Tupoksi Piket Kesekretariatan
                </h2>
                <p className="text-slate-600 text-sm mt-1">
                  Pedoman tugas piket serta jadwal penanggung jawab per periode bulan.
                </p>
              </div>

              <div className="mb-10 sm:mb-12">
                <h3 className="text-base sm:text-lg font-bold text-slate-900 mb-4 flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-700 shrink-0" />
                  Tupoksi &amp; Panduan Tugas Piket
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6">
                  {!publicDataLoaded ? (
                    <>
                      <SkeletonCard />
                      <SkeletonCard />
                    </>
                  ) : appData.tupoksiPiket.length === 0 ? (
                    <div className="col-span-full py-6 text-center text-slate-400 bg-white rounded-2xl border border-slate-200">
                      Belum ada panduan tupoksi piket.
                    </div>
                  ) : (
                    appData.tupoksiPiket.map((item, idx) => {
                      const lines = splitCleanLines(item.IsiTupoksi);
                      return (
                        <div
                          key={item.ID || idx}
                          className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-sm min-w-0"
                        >
                          <h4 className="font-bold text-base text-emerald-950 mb-3 flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 text-amber-600 shrink-0" />
                            <span className="break-words">{item.JudulBagian || ""}</span>
                          </h4>
                          <ol className="space-y-2 list-none">
                            {lines.map((line, lIdx) => (
                              <li
                                key={lIdx}
                                className="flex items-start gap-2.5 text-sm text-slate-700 leading-relaxed py-0.5"
                              >
                                <span className="text-emerald-800 font-extrabold min-w-[1.25rem]">
                                  {lIdx + 1}.
                                </span>
                                <span className="break-words min-w-0">
                                  {stripLeadingBullet(line)}
                                </span>
                              </li>
                            ))}
                          </ol>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900 mb-4 flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
                  Daftar Petugas Piket Bulanan (3 Periode Terbaru)
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
                  {!publicDataLoaded ? (
                    <>
                      <SkeletonCard />
                      <SkeletonCard />
                      <SkeletonCard />
                    </>
                  ) : latestPiket.length === 0 ? (
                    <div className="col-span-full py-10 text-center text-slate-400">
                      Belum ada jadwal piket bulanan.
                    </div>
                  ) : (
                    latestPiket.map((item, idx) => {
                      const petugasList = splitCleanLines(item.NamaPetugas);
                      const catatanList = splitCleanLines(
                        item.CatatanTugas || "Menjaga kebersihan dan ketertiban sekretariat."
                      );
                      return (
                        <div
                          key={item.ID || idx}
                          className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-sm flex flex-col justify-between min-w-0"
                        >
                          <div>
                            <div className="flex justify-center mb-5">
                              <span className="px-4 py-1.5 rounded-full bg-amber-100 text-amber-900 font-extrabold text-xs sm:text-sm tracking-wide uppercase shadow-sm text-center">
                                Periode: {item.Bulan || ""}
                              </span>
                            </div>

                            <div className="mb-5">
                              <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">
                                Anggota Terjadwal:
                              </p>
                              <ol className="space-y-1 bg-slate-50/80 p-3.5 rounded-xl border border-slate-100 list-none">
                                {petugasList.length > 0 ? (
                                  petugasList.map((p, pIdx) => (
                                    <li
                                      key={pIdx}
                                      className="text-sm sm:text-base font-bold text-slate-900 flex items-start gap-2.5 py-1"
                                    >
                                      <span className="text-emerald-700 font-extrabold min-w-[1.25rem]">
                                        {pIdx + 1}.
                                      </span>
                                      <span className="break-words min-w-0">
                                        {stripLeadingBullet(p)}
                                      </span>
                                    </li>
                                  ))
                                ) : (
                                  <li>-</li>
                                )}
                              </ol>
                            </div>
                          </div>

                          <div className="bg-emerald-50/80 border border-emerald-100 p-4 rounded-xl mt-2">
                            <p className="text-xs font-bold text-emerald-950 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                              Catatan Tugas Piket:
                            </p>
                            <ol className="space-y-1 list-none">
                              {catatanList.map((c, cIdx) => (
                                <li
                                  key={cIdx}
                                  className="flex items-start gap-2 text-xs sm:text-sm text-emerald-900 leading-relaxed py-0.5"
                                >
                                  <span className="text-emerald-800 font-bold min-w-[1.1rem]">
                                    {cIdx + 1}.
                                  </span>
                                  <span className="break-words min-w-0">
                                    {stripLeadingBullet(c)}
                                  </span>
                                </li>
                              ))}
                            </ol>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* 6. PANITIA KECIL */}
          <section id="panitia" className="py-12 sm:py-16 md:py-20 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-3xl mb-8 sm:mb-10">
              <span className="text-xs font-bold uppercase tracking-wider text-amber-800 bg-amber-100 px-3 py-1 rounded-full">
                Kepanitiaan
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-2">
                Panitia Kecil Kegiatan
              </h2>
              <p className="text-slate-600 text-sm mt-1">
                Daftar penanggung jawab dan tim panitia untuk berbagai kegiatan KMM Daerah.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
              {!publicDataLoaded ? (
                <>
                  <SkeletonCard />
                  <SkeletonCard />
                  <SkeletonCard />
                </>
              ) : appData.panitia.length === 0 ? (
                <div className="col-span-full py-10 text-center text-slate-400">
                  Belum ada data panitia kecil.
                </div>
              ) : (
                appData.panitia.map((item, idx) => {
                  const panitiaList = splitCleanLines(item.DaftarPanitia);
                  return (
                    <div
                      key={item.ID || idx}
                      className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-sm flex flex-col justify-between min-w-0"
                    >
                      <div>
                        <h3 className="font-bold text-base sm:text-lg text-slate-900 mb-2 break-words">
                          {item.NamaKegiatan || ""}
                        </h3>
                        <p className="text-xs text-slate-500 mb-4 break-words">
                          {item.Keterangan || "-"}
                        </p>
                        <div className="mb-2">
                          <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
                            Daftar Panitia:
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {panitiaList.length > 0
                              ? panitiaList.map((p, pIdx) => (
                                  <span
                                    key={pIdx}
                                    className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium break-words"
                                  >
                                    {p}
                                  </span>
                                ))
                              : "-"}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* 7. MONITORING & EVALUASI (KHUSUS PIN ADMIN — TIDAK PERNAH DIKIRIM/DIRENDER UNTUK PIN AKSES) */}
          {isAdmin && (
            <section id="monitoring" className="py-12 sm:py-16 md:py-20 bg-emerald-950 text-white">
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                <div className="max-w-3xl mx-auto text-center mb-10 sm:mb-12">
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-950 bg-amber-400 px-3 py-1 rounded-full">
                    Khusus Admin · Evaluasi &amp; Tautan
                  </span>
                  <h2 className="text-2xl sm:text-3xl font-extrabold text-white mt-3">
                    Monitoring Kegiatan &amp; Musyawarah
                  </h2>
                  <p className="text-emerald-200/80 text-sm mt-1">
                    Tautan presensi, notulensi, dan lembar monitoring ini terlindungi dan hanya
                    dapat diakses melalui PIN Admin.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
                  {!publicDataLoaded ? (
                    <>
                      <SkeletonCard />
                      <SkeletonCard />
                      <SkeletonCard />
                    </>
                  ) : validMonitoring.length === 0 ? (
                    <div className="col-span-full py-10 text-center text-emerald-300">
                      Belum ada tautan monitoring dengan URL yang valid.
                    </div>
                  ) : (
                    validMonitoring.map(({ item, safeUrl }, idx) => (
                      <div
                        key={item.ID || idx}
                        className="bg-emerald-900/70 border border-emerald-800 rounded-2xl p-6 flex flex-col justify-between items-center text-center hover:border-amber-400/50 transition min-w-0"
                      >
                        <div className="w-full">
                          <h3 className="font-bold text-lg text-white mb-6 leading-snug px-2 break-words">
                            {item.Kegiatan || ""}
                          </h3>
                        </div>
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full py-3 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-emerald-950 font-bold text-sm text-center transition flex items-center justify-center gap-2 shadow-md min-h-[2.85rem]"
                        >
                          <span>Buka Tautan Kegiatan</span>
                          <ExternalLink className="w-4 h-4 shrink-0" />
                        </a>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </section>
          )}
        </main>

        {/* FOOTER */}
        <footer className="bg-emerald-950 border-t border-emerald-900 text-emerald-300/80 py-8 text-center text-xs">
          <div className="max-w-7xl mx-auto px-4 space-y-1">
            <p className="font-semibold text-white text-sm">Kepengurusan KMM Daerah</p>
            <p>&copy; {yearNow} Seluruh Hak Cipta Dilindungi.</p>
          </div>
        </footer>
      </div>

      {isAdmin && authToken && (
        <AdminPanelModal
          open={adminPanelOpen}
          authToken={authToken}
          appData={appData}
          confirmOpen={confirmMessage !== null}
          onClose={() => setAdminPanelOpen(false)}
          onLogout={handleLogout}
          onSessionExpired={handleSessionExpired}
          onRefreshData={() => fetchAllData()}
          onTokenUpdate={(nextToken) => setAuthToken(nextToken)}
          onToast={showToast}
          onConfirm={showConfirm}
        />
      )}

      <ConfirmModal
        message={confirmMessage}
        onCancel={() => resolveConfirm(false)}
        onConfirm={() => resolveConfirm(true)}
      />

      <ToastRegion toasts={toasts} />
    </>
  );
}
