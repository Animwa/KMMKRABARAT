import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

const IGNORED_DIRS = new Set(["node_modules", "dist", ".git", "build", "coverage"]);
const ALLOWED_ENV_FILES = new Set([".env.example"]);

const FORBIDDEN_FILE_PATTERNS = [
  { regex: /^\.env(\..+)?$/i, label: "File environment (.env) tidak boleh di-push" },
  { regex: /^\.kmm-auth\.json$/i, label: "File konfigurasi hash PIN/URL lokal (.kmm-auth.json)" },
  { regex: /\.gs$/i, label: "File Google Apps Script (.gs) hanya disimpan lokal" },
  { regex: /\.(pem|key|p12|pfx)$/i, label: "File kunci privat / sertifikat" },
];

const TEXT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".gs",
  ".json",
  ".html",
  ".css",
  ".md",
  ".example",
  ".yml",
  ".yaml",
  ".txt",
]);

const CONTENT_RULES = [
  {
    name: "Google API Key literal",
    regex: /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  },
  {
    name: "OpenAI / Secret API Key literal",
    regex: /\bsk-[0-9A-Za-z_-]{20,}\b/g,
  },
  {
    name: "GitHub Token literal",
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{30,}\b/g,
  },
  {
    name: "AWS Access Key literal",
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
  },
  {
    name: "Private Key block",
    regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
  },
  {
    name: "URL Google Apps Script deployment sensitif",
    regex: /https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{10,}/g,
  },
  {
    name: "URL Google Sheets langsung",
    regex: /https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{10,}/g,
  },
  {
    name: "URL Google Drive langsung",
    regex: /https:\/\/drive\.google\.com\/(?:file\/d|drive\/folders|open\?id=)[A-Za-z0-9_-]+/g,
  },
  {
    name: "URL Webhook sensitif (Slack / Discord)",
    regex: /https:\/\/(?:hooks\.slack\.com\/services|discord(?:app)?\.com\/api\/webhooks)\//g,
  },
  {
    name: "URL preview privat AI Studio",
    regex: /https:\/\/ais-(?:dev|pre)-[A-Za-z0-9._-]+/g,
  },
  {
    name: "Variabel rahasia diawali VITE_ (bisa terekspos ke browser)",
    regex: /\bVITE_(?:ADMIN_PIN|ACCESS_PIN|APPS_SCRIPT_URL|SECRET|TOKEN|PRIVATE_KEY|PASSWORD)\b/g,
  },
  {
    name: "Nilai PIN hardcoded di file kode/config",
    regex: /\b(?:ACCESS_PIN|ADMIN_PIN)\s*[:=]\s*["'](?!MY_)[A-Za-z0-9!@#$%^&*._-]{4,}["']/g,
  },
  {
    name: "Pola DOM berisiko XSS (dangerouslySetInnerHTML / document.write / eval)",
    regex: /\b(?:dangerouslySetInnerHTML|document\.write\s*\(|eval\s*\()/g,
    skipSelf: true,
  },
];

function loadGitignorePatterns() {
  const ignorePath = path.join(ROOT, ".gitignore");
  if (!fs.existsSync(ignorePath)) return [];
  return fs
    .readFileSync(ignorePath, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && !line.startsWith("!"));
}

function globToRegExp(pattern) {
  const clean = pattern.replace(/^\/+/, "").replaceAll("\\", "/");
  const escaped = clean
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replaceAll("*", "[^/]*");
  return new RegExp(`^(?:.+/)?${escaped}$`, "i");
}

function isIgnoredByGitignore(relPath, patterns) {
  const normalized = relPath.replaceAll("\\", "/");
  const baseName = path.basename(normalized);
  if (ALLOWED_ENV_FILES.has(baseName)) return false;
  return patterns.some((pattern) => {
    const clean = pattern.replace(/^\/+/, "");
    if (clean === ".env*" && baseName.startsWith(".env")) return true;
    if (clean === normalized || clean === baseName) return true;
    if (clean.includes("/")) {
      const regex = new RegExp(
        `^${clean.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*")}$`,
        "i"
      );
      return regex.test(normalized);
    }
    if (clean.includes("*")) {
      return globToRegExp(clean).test(baseName);
    }
    return false;
  });
}

function collectFiles() {
  try {
    const out = execFileSync("git", ["ls-files", "-z"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const tracked = out.split("\0").filter(Boolean);
    if (tracked.length > 0) {
      return { mode: "git", files: tracked };
    }
  } catch {
    // Belum diinisialisasi git; pindai seluruh workspace secara lokal
  }

  const results = [];
  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        results.push(path.relative(ROOT, full).replaceAll("\\", "/"));
      }
    }
  }
  walk(ROOT);
  return { mode: "workspace", files: results };
}

function isBinaryOrLarge(fullPath) {
  const ext = path.extname(fullPath).toLowerCase();
  if (!TEXT_EXTENSIONS.has(ext) && !ALLOWED_ENV_FILES.has(path.basename(fullPath))) {
    return true;
  }
  const stat = fs.statSync(fullPath);
  return stat.size > 1_000_000;
}

const { mode, files } = collectFiles();
const ignorePatterns = mode === "workspace" ? loadGitignorePatterns() : [];
const issues = [];
const protectedLocal = [];
let scannedCount = 0;

for (const relPath of files) {
  const normalized = relPath.replaceAll("\\", "/");
  const baseName = path.basename(normalized);
  const fullPath = path.join(ROOT, normalized);
  if (!fs.existsSync(fullPath)) continue;

  const ignored = mode === "workspace" && isIgnoredByGitignore(normalized, ignorePatterns);

  // 1. File lokal yang sudah diabaikan .gitignore (tidak akan ikut di-push)
  if (ignored) {
    protectedLocal.push(normalized);
    continue;
  }

  // 2. Cek nama file terlarang (jika sampai terlacak di git atau tidak ada di .gitignore)
  if (!ALLOWED_ENV_FILES.has(baseName)) {
    for (const rule of FORBIDDEN_FILE_PATTERNS) {
      if (rule.regex.test(baseName)) {
        issues.push({ file: normalized, line: 0, reason: rule.label });
      }
    }
    if (/^public\/assets\/aistudio\/.+\.(?:js|html|css|gs|json)$/i.test(normalized)) {
      issues.push({
        file: normalized,
        line: 0,
        reason: "File lampiran non-gambar di public/assets/aistudio/ tidak boleh di-push",
      });
    }
  }

  // 3. Cek isi file teks
  if (isBinaryOrLarge(fullPath)) continue;
  const content = fs.readFileSync(fullPath, "utf8");
  scannedCount += 1;

  const isSelf = normalized === "scripts/pre-push-check.mjs";
  const lines = content.split(/\r?\n/);

  for (const rule of CONTENT_RULES) {
    if (rule.skipSelf && isSelf) continue;

    for (let idx = 0; idx < lines.length; idx += 1) {
      rule.regex.lastIndex = 0;
      if (rule.regex.test(lines[idx])) {
        issues.push({ file: normalized, line: idx + 1, reason: rule.name });
      }
    }
  }
}

console.log(
  `\n[Validasi Keamanan Push] Mode: ${mode === "git" ? "File Git Terlacak" : "Seluruh Workspace"} | File dipindai: ${scannedCount}`
);

if (protectedLocal.length > 0) {
  console.log("File lokal terlindungi .gitignore (tidak akan ikut di-push):");
  for (const entry of protectedLocal) {
    console.log(`  - ${entry}`);
  }
}

if (issues.length === 0) {
  console.log(
    "AMAN: Tidak ditemukan URL Apps Script/Sheets, file rahasia, kunci API, PIN hardcoded, atau pola berisiko.\n"
  );
  process.exit(0);
} else {
  console.error(`DITEMUKAN ${issues.length} POTENSI MASALAH (push dibatalkan):`);
  for (const item of issues) {
    const loc = item.line > 0 ? `${item.file}:${item.line}` : item.file;
    console.error(`  - ${loc} -> ${item.reason}`);
  }
  console.error("\nPerbaiki item di atas sebelum melakukan git push.\n");
  process.exit(1);
}
