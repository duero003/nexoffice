// Katalog MCP bawaan nexoffice (v0.3.13).
//
// Satu daftar preset yang dipakai persis sama oleh browser, server
// lokal, dan scripts/verify.mjs: perintah atau endpoint resminya sudah
// diisi, pemilik kantor hanya mengisi token, kunci, atau folder yang
// memang dibutuhkan server itu. Token tidak pernah ada di file ini dan
// tidak pernah kembali ke browser; server lokal yang menyimpannya.
//
// Jujur soal OAuth: nexoffice belum bisa menyelesaikan login OAuth
// browser untuk server MCP. Preset yang server remote-nya OAuth saja
// karena itu memakai jalur token resmi yang memang ada (Notion dan
// Sentry lewat paket lokalnya, Figma lewat server desktop lokalnya),
// atau ditandai perlu OAuth tanpa pura-pura tersambung (Slack).
// Google Workspace menerima access token OAuth, tetapi token itu
// berumur pendek dan catatannya bilang begitu.

const token = (label, help, extra = {}) => ({
  id: "token", label, kind: "secret", required: true, help, target: "token", ...extra,
});
const envSecret = (id, label, env, help, extra = {}) => ({
  id, label, kind: "secret", required: true, help, target: "env", env, ...extra,
});

export const MCP_CATALOG = [
  {
    id: "filesystem",
    name: "Filesystem",
    category: "Lokal",
    publisher: "Resmi",
    description: "Baca, tulis, dan cari file, hanya di folder yang kamu pilih.",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem"],
    fields: [{
      id: "folder", label: "Folder yang boleh diakses", kind: "text", required: true,
      target: "arg", placeholder: "/Users/kamu/Proyek",
      help: "Satu folder saja. Server ini tidak bisa keluar dari folder itu.",
    }],
    note: "Server referensi resmi MCP. Butuh Node.js; npx mengunduh paketnya saat pertama dipakai.",
  },
  {
    id: "fetch",
    name: "Fetch",
    category: "Web",
    publisher: "Resmi",
    description: "Ambil satu halaman web dan ubah jadi teks bersih untuk dibaca karyawan.",
    transport: "stdio",
    command: "uvx",
    args: ["mcp-server-fetch"],
    fields: [],
    note: "Server referensi resmi MCP. Butuh uv (perintah uvx) terpasang di komputer ini.",
  },
  {
    id: "git",
    name: "Git",
    category: "Kode",
    publisher: "Resmi",
    description: "Status, diff, log, dan commit di satu repository Git lokal.",
    transport: "stdio",
    command: "uvx",
    args: ["mcp-server-git"],
    fields: [{
      id: "repository", label: "Folder repository", kind: "text", required: true,
      target: "argFlag", flag: "--repository", placeholder: "/Users/kamu/Proyek/repo",
      help: "Folder yang berisi .git. Commit dan perubahan lain tetap lewat kartu izin.",
    }],
    note: "Server referensi resmi MCP. Butuh uv (perintah uvx) dan Git terpasang.",
  },
  {
    id: "memory",
    name: "Memory",
    category: "Lokal",
    publisher: "Resmi",
    description: "Grafik pengetahuan lokal: fakta dan hubungan yang bertahan antar tugas.",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-memory"],
    fields: [],
    note: "Server referensi resmi MCP. Datanya tinggal di folder data nexoffice.",
  },
  {
    id: "sequential-thinking",
    name: "Sequential Thinking",
    category: "Lokal",
    publisher: "Resmi",
    description: "Memecah masalah sulit jadi langkah berpikir yang bisa direvisi.",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-sequential-thinking"],
    fields: [],
    note: "Server referensi resmi MCP, tanpa akun dan tanpa kunci.",
  },
  {
    id: "time",
    name: "Time",
    category: "Lokal",
    publisher: "Resmi",
    description: "Jam sekarang dan konversi zona waktu, supaya karyawan tidak menebak tanggal.",
    transport: "stdio",
    command: "uvx",
    args: ["mcp-server-time"],
    fields: [{
      id: "timezone", label: "Zona waktu lokal (boleh kosong)", kind: "text", required: false,
      target: "argFlag", flag: "--local-timezone", placeholder: "Asia/Jakarta",
      help: "Nama zona IANA, misalnya Asia/Jakarta. Kosong berarti zona komputer ini.",
    }],
    note: "Server referensi resmi MCP. Butuh uv (perintah uvx) terpasang.",
  },
  {
    id: "playwright",
    name: "Playwright",
    category: "Web",
    publisher: "Resmi",
    description: "Browser sungguhan dari Microsoft: buka halaman, klik, isi formulir, cek hasilnya.",
    transport: "stdio",
    command: "npx",
    args: ["@playwright/mcp@latest"],
    fields: [],
    note: "Butuh Node.js. Browsernya bisa membawa login di profilnya, jadi pasang hanya ke karyawan yang memang perlu.",
  },
  {
    id: "context7",
    name: "Context7",
    category: "Kode",
    publisher: "Resmi",
    description: "Dokumentasi library versi terbaru dari Upstash, supaya kode tidak memakai API lama.",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@upstash/context7-mcp"],
    fields: [envSecret(
      "apiKey", "API key Context7 (boleh kosong)", ["CONTEXT7_API_KEY"],
      "Tanpa kunci tetap jalan dengan batas lebih kecil. Kunci gratis dari dashboard Context7 menaikkan batasnya.",
      { required: false },
    )],
    note: "Paket resmi Upstash, jalan lokal lewat npx.",
  },
  {
    id: "github",
    name: "GitHub",
    category: "Kode",
    publisher: "Resmi",
    description: "Repository, issue, pull request, dan pencarian kode GitHub.",
    transport: "http",
    url: "https://api.githubcopilot.com/mcp/",
    fields: [token(
      "Personal access token GitHub",
      "Buat fine-grained token di GitHub, Settings, Developer settings, Personal access tokens. Batasi ke repository yang perlu saja.",
    )],
    note: "Server remote resmi GitHub. Jalur OAuth-nya belum bisa diselesaikan nexoffice, jadi preset ini memakai token.",
  },
  {
    id: "notion",
    name: "Notion",
    category: "Kerja tim",
    publisher: "Resmi",
    description: "Cari, baca, dan ubah halaman serta database Notion yang dibagikan ke integrasimu.",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@notionhq/notion-mcp-server"],
    remoteUrl: "https://mcp.notion.com/mcp",
    fields: [envSecret(
      "token", "Token integrasi Notion", ["NOTION_TOKEN"],
      "Buat integrasi internal di notion.so/my-integrations, salin tokennya, lalu bagikan halaman yang boleh dibaca ke integrasi itu.",
    )],
    note: "Remote resmi Notion hanya menerima login OAuth dan nexoffice belum bisa menyelesaikannya, jadi preset ini memakai paket lokal resmi Notion dengan token integrasi.",
  },
  {
    id: "linear",
    name: "Linear",
    category: "Kerja tim",
    publisher: "Resmi",
    description: "Issue, proyek, dan cycle Linear timmu.",
    transport: "http",
    url: "https://mcp.linear.app/mcp",
    fields: [token(
      "API key Linear",
      "Buat personal API key di Linear, Settings, Account, Security & Access.",
    )],
    note: "Server remote resmi Linear, disambungkan dengan API key sebagai Bearer token.",
  },
  {
    id: "slack",
    name: "Slack",
    category: "Kerja tim",
    publisher: "Resmi",
    description: "Cari pesan dan channel Slack workspace.",
    transport: "http",
    url: "https://mcp.slack.com/mcp",
    fields: [],
    oauthOnly: true,
    note: "Server resmi Slack hanya menerima OAuth lewat aplikasi Slack internal atau Marketplace, dan nexoffice belum bisa menyelesaikan login OAuth itu. Belum ada jalur token resmi, jadi preset ini belum bisa disambungkan dari sini.",
  },
  {
    id: "sentry",
    name: "Sentry",
    category: "Kode",
    publisher: "Resmi",
    description: "Error, issue, dan trace produksi dari Sentry.",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@sentry/mcp-server"],
    remoteUrl: "https://mcp.sentry.dev/mcp",
    fields: [envSecret(
      "token", "Access token Sentry", ["SENTRY_ACCESS_TOKEN", "SENTRY_AUTH_TOKEN"],
      "Buat user auth token di Sentry, Settings, Account, API, Auth Tokens, dengan scope sekecil yang perlu.",
    )],
    note: "Remote resmi Sentry memakai OAuth yang belum bisa diselesaikan nexoffice, jadi preset ini memakai paket lokal resmi Sentry dengan access token.",
  },
  {
    id: "supabase",
    name: "Supabase",
    category: "Data",
    publisher: "Resmi",
    description: "Tabel, SQL, migrasi, log, dan Edge Function proyek Supabase.",
    transport: "http",
    url: "https://mcp.supabase.com/mcp",
    fields: [
      token(
        "Personal access token Supabase",
        "Buat di dashboard Supabase, Account, Access Tokens. Token ini membawa izin developer akunmu.",
      ),
      {
        id: "projectRef", label: "Project ref (sangat disarankan)", kind: "text", required: false,
        target: "query", query: "project_ref", placeholder: "abcdefghijklmnopqrst",
        help: "Ada di URL dashboard proyekmu. Mengisinya mengunci server ini ke satu proyek saja.",
      },
    ],
    note: "Server remote resmi Supabase. SQL dan migrasi tetap lewat kartu izin nexoffice.",
  },
  {
    id: "gmail",
    name: "Gmail",
    category: "Google",
    publisher: "Resmi",
    description: "Cari dan baca email, buat draf, dan atur label Gmail.",
    transport: "http",
    url: "https://gmailmcp.googleapis.com/mcp/v1",
    fields: [token(
      "Access token OAuth Google",
      "Butuh proyek Google Cloud dengan Gmail MCP API aktif dan access token OAuth untuk akunmu. Token Google berumur pendek, jadi sambungkan ulang saat kedaluwarsa.",
    )],
    note: "Server remote resmi Google Workspace. Login OAuth browser-nya belum bisa diselesaikan nexoffice.",
  },
  {
    id: "google-drive",
    name: "Google Drive",
    category: "Google",
    publisher: "Resmi",
    description: "Cari, baca, dan buat berkas di Google Drive.",
    transport: "http",
    url: "https://drivemcp.googleapis.com/mcp/v1",
    fields: [token(
      "Access token OAuth Google",
      "Butuh proyek Google Cloud dengan Drive MCP API aktif dan access token OAuth untuk akunmu. Token Google berumur pendek, jadi sambungkan ulang saat kedaluwarsa.",
    )],
    note: "Server remote resmi Google Workspace. Login OAuth browser-nya belum bisa diselesaikan nexoffice.",
  },
  {
    id: "google-calendar",
    name: "Google Calendar",
    category: "Google",
    publisher: "Resmi",
    description: "Lihat, cari, dan atur acara Google Calendar.",
    transport: "http",
    url: "https://calendarmcp.googleapis.com/mcp/v1",
    fields: [token(
      "Access token OAuth Google",
      "Butuh proyek Google Cloud dengan Calendar MCP API aktif dan access token OAuth untuk akunmu. Token Google berumur pendek, jadi sambungkan ulang saat kedaluwarsa.",
    )],
    note: "Server remote resmi Google Workspace. Login OAuth browser-nya belum bisa diselesaikan nexoffice.",
  },
  {
    id: "figma",
    name: "Figma",
    category: "Desain",
    publisher: "Resmi",
    description: "Konteks desain dari Figma: frame, komponen, layout, dan variabel yang kamu pilih.",
    transport: "http",
    url: "http://127.0.0.1:3845/mcp",
    remoteUrl: "https://mcp.figma.com/mcp",
    fields: [],
    note: "Remote resmi Figma hanya menerima login OAuth, jadi preset ini menyambung ke server MCP di aplikasi Figma desktop: buka Figma, nyalakan MCP server di Dev Mode, lalu sambungkan. Butuh paket dan kursi Figma yang mendukung Dev Mode.",
  },
  {
    id: "stripe",
    name: "Stripe",
    category: "Bisnis",
    publisher: "Resmi",
    description: "Pelanggan, pembayaran, invoice, dan langganan Stripe, plus dokumentasinya.",
    transport: "http",
    url: "https://mcp.stripe.com",
    fields: [token(
      "Agent API key Stripe",
      "Buat restricted key khusus agent di Dashboard Stripe, API keys, dengan izin sekecil yang perlu. Jangan pakai secret key penuh.",
    )],
    note: "Server remote resmi Stripe. Aksi uang selalu berhenti di kartu izin nexoffice.",
  },
  {
    id: "brave-search",
    name: "Brave Search",
    category: "Web",
    publisher: "Resmi",
    description: "Pencarian web, berita, dan lokal dari indeks Brave sendiri.",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@brave/brave-search-mcp-server", "--transport", "stdio"],
    fields: [envSecret(
      "apiKey", "API key Brave Search", ["BRAVE_API_KEY"],
      "Dari dashboard Brave Search API. Brave tidak menyediakan server MCP hosted, jadi paket resminya jalan lokal.",
    )],
    note: "Paket resmi Brave, jalan lokal lewat npx.",
  },
  {
    id: "exa",
    name: "Exa",
    category: "Web",
    publisher: "Resmi",
    description: "Pencarian web dan ambil isi halaman untuk riset.",
    transport: "http",
    url: "https://mcp.exa.ai/mcp",
    fields: [{
      id: "apiKey", label: "API key Exa (boleh kosong)", kind: "secret", required: false,
      target: "header", header: "x-api-key",
      help: "Tanpa kunci tetap jalan dengan batas gratis. Kunci dari dashboard Exa menaikkan batasnya.",
    }],
    note: "Server remote resmi Exa.",
  },
  {
    id: "tavily",
    name: "Tavily",
    category: "Web",
    publisher: "Resmi",
    description: "Pencarian, ekstrak halaman, crawl, dan peta situs untuk riset.",
    transport: "http",
    url: "https://mcp.tavily.com/mcp/",
    fields: [token(
      "API key Tavily",
      "Dari dashboard Tavily. Dikirim sebagai Bearer token, tidak ditaruh di URL.",
    )],
    note: "Server remote resmi Tavily.",
  },
];

/** Kategori katalog, urutan tampilnya, tanpa duplikat. */
export const MCP_CATEGORIES = [...new Set(MCP_CATALOG.map((preset) => preset.category))];

export function mcpPresetById(id) {
  return MCP_CATALOG.find((preset) => preset.id === id) || null;
}

/** Katalog setelah pencarian dan saringan kategori. Kategori kosong berarti semua. */
export function filterMcpCatalog(query = "", category = "") {
  const needle = String(query ?? "").trim().toLocaleLowerCase("id-ID");
  return MCP_CATALOG.filter((preset) =>
    (!category || preset.category === category) &&
    (!needle ||
      `${preset.name} ${preset.description} ${preset.category} ${preset.publisher}`
        .toLocaleLowerCase("id-ID")
        .includes(needle)));
}

/**
 * Satu preset plus isian pemilik kantor menjadi pengaturan server MCP
 * yang sama bentuknya dengan server manual. Kolom wajib yang kosong
 * adalah error yang menyebut kolomnya; preset OAuth saja tidak pernah
 * menjadi server. Nilai rahasia hanya lewat di sini menuju server
 * lokal, tidak pernah disimpan di browser.
 */
export function buildMcpPresetServer(preset, values = {}) {
  if (!preset) throw new Error("Preset MCP-nya tidak ketemu.");
  if (preset.oauthOnly) {
    throw new Error(
      `${preset.name} perlu login OAuth yang belum bisa diselesaikan nexoffice, jadi belum bisa disambungkan dari sini.`,
    );
  }
  const server = {
    name: preset.name,
    transport: preset.transport,
    command: preset.command || "",
    args: [...(preset.args || [])],
    env: {},
    url: preset.url || "",
    token: "",
    headers: {},
  };
  for (const field of preset.fields) {
    const raw = values?.[field.id];
    const value = typeof raw === "string" ? raw.trim() : "";
    if (!value) {
      if (field.required) throw new Error(`${field.label} belum diisi.`);
      continue;
    }
    if (field.target === "token") server.token = value;
    else if (field.target === "env") for (const key of field.env) server.env[key] = value;
    else if (field.target === "header") server.headers[field.header] = value;
    else if (field.target === "arg") server.args.push(value);
    else if (field.target === "argFlag") server.args.push(field.flag, value);
    else if (field.target === "query") {
      const url = new URL(server.url);
      url.searchParams.set(field.query, value);
      server.url = url.toString();
    }
  }
  return server;
}

/** Perintah atau endpoint yang ditampilkan di kartu katalog, tanpa rahasia. */
export function mcpPresetAddress(preset) {
  return preset.transport === "stdio"
    ? [preset.command, ...(preset.args || [])].join(" ")
    : preset.url;
}
