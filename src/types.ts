// Cache lokal HANYA untuk data non-sensitif (tidak pernah menyimpan monitoring/evaluasi atau token sesi).
export const PUBLIC_DATA_CACHE_KEY = "kmm_public_non_sensitive_v2";

export type UserRole = "access" | "admin";

export interface PengurusItem {
  ID?: string;
  Nama?: string;
  Dapukan?: string;
  Desa?: string;
  Kelompok?: string;
}

export interface TupoksiItem {
  ID?: string;
  Dapukan?: string;
  Tupoksi?: string;
}

export interface AgendaItem {
  ID?: string;
  Kegiatan?: string;
  Tanggal?: string;
  WaktuTempat?: string;
  Keterangan?: string;
}

export interface PiketItem {
  ID?: string;
  Bulan?: string;
  NamaPetugas?: string;
  CatatanTugas?: string;
}

export interface TupoksiPiketItem {
  ID?: string;
  JudulBagian?: string;
  IsiTupoksi?: string;
}

export interface PanitiaItem {
  ID?: string;
  NamaKegiatan?: string;
  DaftarPanitia?: string;
  Keterangan?: string;
}

export interface MonitoringItem {
  ID?: string;
  Kegiatan?: string;
  Link?: string;
}

export interface AppData {
  pengurus: PengurusItem[];
  tupoksi: TupoksiItem[];
  agenda: AgendaItem[];
  piket: PiketItem[];
  tupoksiPiket: TupoksiPiketItem[];
  panitia: PanitiaItem[];
  monitoring: MonitoringItem[];
}

export type AdminTabName =
  | "Pengurus"
  | "Tupoksi"
  | "Agenda"
  | "Piket"
  | "TupoksiPiket"
  | "Panitia"
  | "Monitoring";

export type AgendaFilter = "all" | "upcoming" | "past";

export type ConnectionState = "loading" | "online" | "cached" | "offline" | "error";

export type ToastType = "info" | "success" | "error";

export interface ToastItem {
  id: number;
  message: string;
  type: ToastType;
}

export interface AdminFieldConfig {
  name: string;
  label: string;
  type: "text" | "textarea" | "date" | "url";
  required: boolean;
  maxLength: number;
  isPanitiaField?: boolean;
}

export interface AdminDraft {
  tab: AdminTabName;
  editId: string;
  values: Record<string, string>;
}

export const TAB_TO_DATA_KEY: Record<AdminTabName, keyof AppData> = {
  Pengurus: "pengurus",
  Tupoksi: "tupoksi",
  Agenda: "agenda",
  Piket: "piket",
  TupoksiPiket: "tupoksiPiket",
  Panitia: "panitia",
  Monitoring: "monitoring",
};

export const ADMIN_TABS: { id: AdminTabName; label: string }[] = [
  { id: "Pengurus", label: "Pengurus" },
  { id: "Tupoksi", label: "Tupoksi" },
  { id: "Agenda", label: "Agenda" },
  { id: "Piket", label: "Jadwal Bulanan" },
  { id: "TupoksiPiket", label: "Tupoksi Piket" },
  { id: "Panitia", label: "Panitia Kecil" },
  { id: "Monitoring", label: "Monitoring" },
];

export const ADMIN_FIELD_CONFIGS: Record<AdminTabName, AdminFieldConfig[]> = {
  Pengurus: [
    { name: "Nama", label: "Nama Lengkap Pengurus", type: "text", required: true, maxLength: 120 },
    { name: "Dapukan", label: "Dapukan / Jabatan", type: "text", required: true, maxLength: 120 },
    { name: "Desa", label: "Asal Desa", type: "text", required: true, maxLength: 120 },
    { name: "Kelompok", label: "Asal Kelompok", type: "text", required: true, maxLength: 120 },
  ],
  Tupoksi: [
    { name: "Dapukan", label: "Nama Dapukan", type: "text", required: true, maxLength: 120 },
    {
      name: "Tupoksi",
      label: "Daftar Tupoksi (Pisahkan tiap poin dengan baris baru)",
      type: "textarea",
      required: true,
      maxLength: 5000,
    },
  ],
  Agenda: [
    { name: "Kegiatan", label: "Nama Kegiatan", type: "text", required: true, maxLength: 160 },
    { name: "Tanggal", label: "Tanggal", type: "date", required: true, maxLength: 10 },
    { name: "WaktuTempat", label: "Waktu & Tempat", type: "text", required: false, maxLength: 200 },
    { name: "Keterangan", label: "Keterangan", type: "textarea", required: false, maxLength: 2000 },
  ],
  Piket: [
    {
      name: "Bulan",
      label: "Periode Bulan (Contoh: November 2026)",
      type: "text",
      required: true,
      maxLength: 80,
    },
    {
      name: "NamaPetugas",
      label: "Daftar Anggota Terjadwal (Pisahkan dengan baris baru)",
      type: "textarea",
      required: true,
      maxLength: 5000,
    },
    {
      name: "CatatanTugas",
      label: "Catatan Tugas Piket",
      type: "textarea",
      required: false,
      maxLength: 3000,
    },
  ],
  TupoksiPiket: [
    {
      name: "JudulBagian",
      label: "Judul Bagian Tupoksi (Contoh: Tugas Umum / Kebersihan)",
      type: "text",
      required: true,
      maxLength: 160,
    },
    {
      name: "IsiTupoksi",
      label: "Daftar Poin Tupoksi Piket (Pisahkan dengan baris baru)",
      type: "textarea",
      required: true,
      maxLength: 5000,
    },
  ],
  Panitia: [
    { name: "NamaKegiatan", label: "Nama Kegiatan", type: "text", required: true, maxLength: 160 },
    {
      name: "DaftarPanitia",
      label: "Daftar Anggota Panitia (Pilih dari dropdown atau ketik manual)",
      type: "textarea",
      required: true,
      maxLength: 5000,
      isPanitiaField: true,
    },
    {
      name: "Keterangan",
      label: "Keterangan / Deskripsi",
      type: "text",
      required: false,
      maxLength: 1000,
    },
  ],
  Monitoring: [
    {
      name: "Kegiatan",
      label: "Nama Kegiatan / Musyawarah",
      type: "text",
      required: true,
      maxLength: 160,
    },
    {
      name: "Link",
      label: "URL Link Tujuan (https://...)",
      type: "url",
      required: true,
      maxLength: 2048,
    },
  ],
};

export const EMPTY_APP_DATA: AppData = {
  pengurus: [],
  tupoksi: [],
  agenda: [],
  piket: [],
  tupoksiPiket: [],
  panitia: [],
  monitoring: [],
};

export function normalizeRoleData(data: unknown, role: UserRole): AppData {
  const obj = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  return {
    pengurus: Array.isArray(obj.pengurus) ? (obj.pengurus as PengurusItem[]) : [],
    tupoksi: Array.isArray(obj.tupoksi) ? (obj.tupoksi as TupoksiItem[]) : [],
    agenda: Array.isArray(obj.agenda) ? (obj.agenda as AgendaItem[]) : [],
    piket: Array.isArray(obj.piket) ? (obj.piket as PiketItem[]) : [],
    tupoksiPiket: Array.isArray(obj.tupoksiPiket) ? (obj.tupoksiPiket as TupoksiPiketItem[]) : [],
    panitia: Array.isArray(obj.panitia) ? (obj.panitia as PanitiaItem[]) : [],
    // Privasi ketat: jangan pernah mengisi monitoring untuk selain admin
    monitoring:
      role === "admin" && Array.isArray(obj.monitoring)
        ? (obj.monitoring as MonitoringItem[])
        : [],
  };
}

export function extractCacheablePublicData(data: AppData) {
  return {
    pengurus: data.pengurus,
    tupoksi: data.tupoksi,
    agenda: data.agenda,
    piket: data.piket,
    tupoksiPiket: data.tupoksiPiket,
    panitia: data.panitia,
  };
}

export function sanitizeUrl(rawUrl: unknown, fallback = "#"): string {
  const value = String(rawUrl || "").trim();
  if (!value || value.length > 2048 || /[\u0000-\u0020\\]/.test(value)) return fallback;
  try {
    const parsed = new URL(value);
    if (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname &&
      !parsed.username &&
      !parsed.password
    ) {
      return parsed.href;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

export function parseLocalDate(value: unknown): Date | null {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(year, month, day);
  if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day) {
    return null;
  }
  return date;
}

export function getLocalISODate(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatTanggalIndo(dateStr: unknown): string {
  if (!dateStr) return "-";
  const months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  const parts = String(dateStr).split("-");
  if (parts.length !== 3) return String(dateStr);
  const monthIdx = parseInt(parts[1], 10) - 1;
  if (monthIdx < 0 || monthIdx > 11) return String(dateStr);
  return `${parts[2]} ${months[monthIdx]} ${parts[0]}`;
}

export function getPiketPeriodSortKey(value: unknown): number | null {
  const period = String(value || "").trim();
  const iso = period.match(/^(\d{4})-(\d{2})$/);
  if (iso && Number(iso[2]) >= 1 && Number(iso[2]) <= 12) {
    return Number(iso[1]) * 12 + Number(iso[2]) - 1;
  }
  const match = period.toLocaleLowerCase("id").match(/^([a-z]+)\s+(\d{4})$/);
  if (!match) return null;
  const monthMap: Record<string, number> = {
    januari: 0,
    jan: 0,
    februari: 1,
    feb: 1,
    maret: 2,
    mar: 2,
    april: 3,
    apr: 3,
    mei: 4,
    juni: 5,
    jun: 5,
    juli: 6,
    jul: 6,
    agustus: 7,
    agu: 7,
    agt: 7,
    september: 8,
    sep: 8,
    oktober: 9,
    okt: 9,
    november: 10,
    nov: 10,
    desember: 11,
    des: 11,
  };
  const monthIndex = monthMap[match[1]];
  return monthIndex === undefined ? null : Number(match[2]) * 12 + monthIndex;
}

export function splitCleanLines(text: unknown): string[] {
  return String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export function stripLeadingBullet(line: string): string {
  return line.replace(/^([-•*]|\d+[.)])\s*/, "");
}
