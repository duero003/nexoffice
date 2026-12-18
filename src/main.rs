//! nexoffice v0.1.3: kantor harness lokal, inti Rust.
//!
//! Versi Rust dari mexoffice (repo lama dibekukan di v0.3.15). UI kantornya
//! sama — canvas isometrik, karakter, interior 360, chat — tetapi
//! servernya satu binary Rust: tidak perlu Node untuk menjalankan kantor.
//! UI tertanam di binary (public/), data pengguna tinggal di folder data/
//! lokal: office.json, config.json (kunci harness dan token MCP, tidak
//! pernah kembali ke browser), berkas chat, dan folder kerja karyawan.
//!
//! Otak yang bisa dipakai tiap karyawan:
//!   - API provider: OpenAI, Anthropic, Gemini, OpenRouter
//!   - Custom provider: base URL sendiri, format OpenAI- atau
//!     Anthropic-compatible
//!   - Agent CLI lokal: Claude Code, Codex, OpenCode (CLI yang sudah
//!     terpasang dan sudah login; nexoffice tidak menyimpan login-nya)
//!   - Harness eksternal: Hermes Agent dan OpenClaw lewat endpoint
//!     OpenAI-compatible resmi mereka, OpenBot lewat Local scripts API
//!     resminya, plus adapter HTTP generik
//!
//! Aksi file, terminal, dan alat MCP melewati satu lapisan alat di file
//! ini, supaya kartu izin pemilik kantor berlaku sama untuk semua otak.
//! Aksi kritis (hapus file, perintah merusak, keluar folder kerja, kirim
//! data ke luar, install, push, mengeluarkan biaya) selalu minta izin dan
//! tidak bisa dimatikan. Skill, server MCP (manual dan katalog 22 preset),
//! delegasi antar karyawan dengan batas kedalaman/jumlah/lingkaran, chat
//! langsung dan grup dengan @mention dan penyahut relevan terbatas, rapat
//! dengan notulen, serta memori karyawan dan kantor semuanya ada di sini,
//! dengan kontrak API yang sama seperti mexoffice v0.3.15.

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

type V = Value;

const VERSION: &str = "0.1.3";
const MAX_BODY_BYTES: usize = 18_000_000;
const MAX_IMAGE_DATA_URL: usize = 4_000_000;
const MAX_CHAT_GROUPS: usize = 40;
const MAX_CHAT_FILE_BYTES: usize = 8_000_000;
const MAX_CHAT_UPLOAD_BYTES: usize = 12_000_000;
const MAX_CHAT_FILES_PER_MESSAGE: usize = 3;
const MAX_EXTRACTED_TEXT: usize = 60_000;
const MAX_EMPLOYEES: usize = 8;
const MAX_TOOL_STEPS: usize = 12;
const MAX_MEMORY: usize = 12_000;
const APPROVAL_TIMEOUT: Duration = Duration::from_secs(30 * 60);
const MAX_MCP_SERVERS: usize = 32;
const MAX_SKILLS: usize = 40;
/// Tugas pemilik tingkat 0; sub-tugas boleh turun dua tingkat lagi.
const MAX_DELEGATION_DEPTH: i64 = 2;
const MAX_SUBTASKS_PER_TASK: usize = 4;
const MAX_TREE_TASKS: usize = 12;
const MCP_PROTOCOL_VERSION: &str = "2025-03-26";

/// UI tertanam: halaman, entry, stylesheet, dan chunk ber-hash (kantor,
/// interior 360, sheet sprite), masing-masing dengan kebijakan cache dan
/// ETag-nya. Dihasilkan ui/scripts/build.mjs.
mod public_assets;
use public_assets::PUBLIC_ASSETS;
/// Katalog MCP yang sama dengan UI (ui/src/mcpCatalog.mjs), dihasilkan
/// menjadi JSON supaya binary tidak perlu JavaScript untuk membacanya.
const MCP_CATALOG_JSON: &str = include_str!("mcp_catalog.json");

#[derive(Debug)]
struct HttpError(u16, String);
type Res<T> = Result<T, HttpError>;
fn bad(msg: impl Into<String>) -> HttpError { HttpError(400, msg.into()) }
fn not_found(msg: impl Into<String>) -> HttpError { HttpError(404, msg.into()) }
fn gateway(msg: impl Into<String>) -> HttpError { HttpError(502, msg.into()) }

/* ---------------- util kecil ---------------- */

fn cut(text: &str, max: usize) -> String { text.chars().take(max).collect() }
fn collapse_ws(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}
fn s(v: &V, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string()
}
fn i64_of(v: &V, key: &str) -> Option<i64> { v.get(key).and_then(|x| x.as_i64()) }
fn arr(v: &V, key: &str) -> Vec<V> {
    v.get(key).and_then(|x| x.as_array()).cloned().unwrap_or_default()
}
fn str_list(v: &V, key: &str) -> Vec<String> {
    arr(v, key).iter().filter_map(|x| x.as_str().map(String::from)).collect()
}
fn obj_mut(v: &mut V) -> &mut Map<String, V> {
    if !v.is_object() { *v = json!({}); }
    v.as_object_mut().expect("objek")
}
fn arr_mut<'a>(v: &'a mut V, key: &str) -> &'a mut Vec<V> {
    let map = obj_mut(v);
    let entry = map.entry(key.to_string()).or_insert_with(|| json!([]));
    if !entry.is_array() { *entry = json!([]); }
    entry.as_array_mut().expect("array")
}
fn set(v: &mut V, key: &str, value: V) { obj_mut(v).insert(key.to_string(), value); }

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// ISO 8601 UTC seperti Date.toISOString() di JavaScript.
fn iso_from_ms(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let millis = ms.rem_euclid(1000);
    let days = secs.div_euclid(86_400);
    let tod = secs.rem_euclid(86_400);
    // Algoritma civil-from-days (Howard Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{millis:03}Z",
        tod / 3600, (tod % 3600) / 60, tod % 60
    )
}
fn now_iso() -> String { iso_from_ms(now_ms()) }
fn today() -> String { cut(&now_iso(), 10) }

/// Baca lagi ISO yang kami tulis sendiri (untuk cooldown penyahut).
fn parse_iso_ms(text: &str) -> Option<i64> {
    let b = text.as_bytes();
    if b.len() < 19 { return None; }
    let num = |from: usize, len: usize| -> Option<i64> { text.get(from..from + len)?.parse().ok() };
    let (y, m, d) = (num(0, 4)?, num(5, 2)?, num(8, 2)?);
    let (hh, mm, ss) = (num(11, 2)?, num(14, 2)?, num(17, 2)?);
    let millis = num(20, 3).unwrap_or(0);
    let y_adj = if m <= 2 { y - 1 } else { y };
    let era = y_adj.div_euclid(400);
    let yoe = y_adj.rem_euclid(400);
    let mp = if m > 2 { m - 3 } else { m + 9 };
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(((days * 86_400 + hh * 3600 + mm * 60 + ss) * 1000) + millis)
}

fn uuid() -> String {
    let mut bytes = [0u8; 16];
    if let Ok(mut file) = std::fs::File::open("/dev/urandom") {
        let _ = file.read_exact(&mut bytes);
    } else {
        // Windows tidak punya /dev/urandom: campur waktu, pid, dan penghitung.
        use std::sync::atomic::{AtomicU64, Ordering};
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let mut seed = (now_ms() as u64)
            ^ ((std::process::id() as u64) << 32)
            ^ COUNTER.fetch_add(0x9e37_79b9_7f4a_7c15, Ordering::SeqCst);
        for byte in bytes.iter_mut() {
            seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17;
            *byte = (seed & 0xff) as u8;
        }
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let h: Vec<String> = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        h[0..4].join(""), h[4..6].join(""), h[6..8].join(""), h[8..10].join(""), h[10..16].join("")
    )
}

fn sha256_hex(text: &str) -> String {
    Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

fn url_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        if bytes[at] == b'%' && at + 2 < bytes.len() {
            if let Ok(byte) = u8::from_str_radix(&text[at + 1..at + 3], 16) {
                out.push(byte);
                at += 3;
                continue;
            }
        }
        out.push(if bytes[at] == b'+' { b' ' } else { bytes[at] });
        at += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn url_encode(text: &str) -> String {
    text.bytes().map(|b| match b {
        b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
        _ => format!("%{b:02X}"),
    }).collect()
}

/// path.resolve ala Node: absolutkan terhadap base, rapikan . dan ..
fn resolve_path(base: &Path, raw: &str) -> PathBuf {
    let candidate = Path::new(raw);
    let joined = if candidate.is_absolute() { candidate.to_path_buf() } else { base.join(candidate) };
    let mut out = PathBuf::new();
    for part in joined.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => { out.pop(); }
            other => out.push(other.as_os_str()),
        }
    }
    if out.as_os_str().is_empty() { PathBuf::from("/") } else { out }
}

/* ---------------- definisi otak ---------------- */

struct BrainDef {
    id: &'static str,
    label: &'static str,
    kind: &'static str, // api | custom | cli | external | openbot
    format: &'static str,
    default_base_url: &'static str,
    default_model: &'static str,
    default_command: &'static str,
    env_key: &'static str,
    env_model: &'static str,
    env_base_url: &'static str,
}
const fn def(id: &'static str, label: &'static str, kind: &'static str) -> BrainDef {
    BrainDef { id, label, kind, format: "openai", default_base_url: "", default_model: "",
        default_command: "", env_key: "", env_model: "", env_base_url: "" }
}
static BRAINS: &[BrainDef] = &[
    BrainDef { default_base_url: "https://api.openai.com/v1", env_key: "OPENAI_API_KEY",
        env_model: "OPENAI_MODEL", env_base_url: "OPENAI_BASE_URL", ..def("openai", "OpenAI", "api") },
    BrainDef { format: "anthropic", default_base_url: "https://api.anthropic.com/v1",
        env_key: "ANTHROPIC_API_KEY", env_model: "ANTHROPIC_MODEL",
        env_base_url: "ANTHROPIC_BASE_URL", ..def("anthropic", "Anthropic", "api") },
    BrainDef { format: "gemini", default_base_url: "https://generativelanguage.googleapis.com/v1beta",
        env_key: "GEMINI_API_KEY", env_model: "GEMINI_MODEL",
        env_base_url: "GEMINI_BASE_URL", ..def("gemini", "Gemini", "api") },
    BrainDef { default_base_url: "https://openrouter.ai/api/v1", env_key: "OPENROUTER_API_KEY",
        env_model: "OPENROUTER_MODEL", env_base_url: "OPENROUTER_BASE_URL",
        ..def("openrouter", "OpenRouter", "api") },
    def("custom", "Custom provider", "custom"),
    BrainDef { default_command: "claude", ..def("claude-code", "Claude Code", "cli") },
    BrainDef { default_command: "codex", ..def("codex", "Codex", "cli") },
    BrainDef { default_command: "opencode", ..def("opencode", "OpenCode", "cli") },
    // API server resmi Hermes Agent: endpoint OpenAI-compatible gateway-nya
    // (API_SERVER_ENABLED=true, bawaan 127.0.0.1:8642, model "hermes-agent").
    BrainDef { default_base_url: "http://127.0.0.1:8642/v1", default_model: "hermes-agent",
        ..def("hermes", "Hermes Agent", "external") },
    // HTTP API OpenAI-compatible resmi OpenClaw Gateway (mati secara bawaan,
    // gateway.http.endpoints.chatCompletions.enabled, port gateway 18789).
    BrainDef { default_base_url: "http://127.0.0.1:18789/v1", default_model: "openclaw/default",
        ..def("openclaw", "OpenClaw", "external") },
    // Local scripts API OpenBot: opt-in per agent, url + token ditulis
    // OpenBot ke <userData>/automation/ tiap start; kami tidak menyimpan token.
    def("openbot", "OpenBot", "openbot"),
    def("generic", "Adapter generik", "custom"),
];
fn brain_def(id: &str) -> Option<&'static BrainDef> { BRAINS.iter().find(|b| b.id == id) }

const PERMISSION_MODES: &[&str] = &["tanya-semua", "tanya-berbahaya", "bebas"];
const LIBRARY_IDS: &[&str] = &[
    "robot-muse", "character-1", "character-2", "character-3",
    "character-4", "character-5", "character-6", "character-7",
];
const NOTE_COLORS: &[&str] = &["kuning", "pink", "hijau", "biru", "oranye"];
const HAIR_STYLES: &[&str] = &["short", "spiky", "long", "bun", "curly", "bob", "hijab"];
const ACCESSORIES: &[&str] = &["none", "glasses", "cap", "headphones"];
const WORSHIP: &[&str] = &["masjid", "gereja", "klenteng", "pura", "vihara", "tenang"];
const PRAYER_CITIES: &[&str] = &[
    "jakarta", "bandung", "semarang", "yogyakarta", "surabaya",
    "medan", "denpasar", "makassar", "balikpapan", "jayapura",
];
/// Ruangan yang boleh punya grup tetap; namanya sama dengan denah kantor.
const CHAT_ROOMS: &[(&str, &str)] = &[
    ("atrium", "Atrium"), ("kerja", "Area kerja"), ("lab", "Lab"),
    ("robotik", "Lab Robotik"), ("meeting", "Ruang meeting"),
    ("kreatif", "Kreatif & kopi"), ("kontrol", "Ruang kontrol"),
    ("server", "Server"), ("studio", "Studio ungu"),
    ("lounge", "Meeting & lounge"), ("rapat", "Ruang rapat"),
    ("ibadah", "Tempat ibadah"), ("gym", "Gym"),
    ("kolam-renang", "Kolam renang"), ("rooftop", "Taman rooftop"),
];
const TOOL_NAMES: &[&str] = &["list_files", "read_file", "write_file", "delete_file", "run_command"];

/// Skill contoh generik yang aman: hanya instruksi dan alat kantor biasa,
/// tanpa nama orang, tanpa jobdesk bawaan, tanpa alat MCP.
fn example_skills() -> Vec<V> {
    vec![
        json!({"id":"contoh-riset","name":"Riset rapi","example":true,
            "description":"Memisahkan fakta, dugaan, dan yang belum diketahui.",
            "instructions":"Pisahkan fakta yang terverifikasi dari dugaan dan hal yang belum diketahui. Sebutkan dari mana tiap klaim penting berasal — file yang kamu baca, alat yang mengembalikannya, atau bahan dari pemilik kantor. Jangan pernah mengarang sumber, angka, tanggal, atau URL; kalau buktinya belum ada, katakan belum ada dan sebutkan apa yang perlu diperiksa. Tutup dengan ringkasan pendek yang bisa langsung dipakai.",
            "tools":["list_files","read_file"]}),
        json!({"id":"contoh-tulisan","name":"Tulisan & naskah","example":true,
            "description":"Tulisan yang jelas, satu ide per bagian, siap dibaca.",
            "instructions":"Tulis untuk pembaca yang sibuk: kalimat pertama langsung ke inti, satu ide per bagian, bahasa konkret tanpa hiasan kosong. Ikuti bahasa dan panjang yang diminta; kalau tidak disebut, tanyakan lewat hasilmu apa yang kamu asumsikan. Periksa ulang nama, angka, dan janji di tulisanmu — jangan menambah fakta yang tidak diberikan. Serahkan tulisan jadinya, bukan rencana tulisan.",
            "tools":["read_file","write_file"]}),
        json!({"id":"contoh-coding","name":"Coding hati-hati","example":true,
            "description":"Baca dulu, ubah sekecil mungkin, lalu buktikan jalan.",
            "instructions":"Baca file yang relevan sebelum mengubah apa pun, dan buat perubahan sekecil mungkin yang menyelesaikan tugasnya. Jangan mengganti gaya atau struktur yang tidak diminta. Setelah mengubah, jalankan pemeriksaan yang tersedia lewat alat terminal bila diizinkan, dan laporkan hasil aslinya — termasuk kalau gagal. Jangan menghapus file atau memasang paket tanpa alasan yang jelas di tugasnya.",
            "tools":["list_files","read_file","write_file","run_command"]}),
        json!({"id":"contoh-admin","name":"Administrasi & checklist","example":true,
            "description":"Checklist, tindak lanjut, dan catatan yang tidak ada yang hilang.",
            "instructions":"Ubah pekerjaan jadi checklist yang urut: apa, siapa, dan apa tandanya selesai. Tandai yang menunggu orang lain dan yang berisiko telat. Jangan mengarang tanggal, nama, atau status yang tidak ada di bahanmu; kosongkan dan tandai \"belum diisi\" supaya pemilik kantor yang melengkapi. Akhiri dengan tiga langkah berikutnya yang paling penting.",
            "tools":["list_files","read_file","write_file"]}),
    ]
}

/* ---------------- state lokal ---------------- */

fn empty_data() -> V {
    json!({
        "version": 3, "profile": null, "employees": [], "notes": [], "tasks": [],
        "meetings": [], "skills": [], "officeMemory": "", "chatGroups": [],
        "chatMessages": [], "chatFiles": [], "chatQueue": [], "notifications": [],
        "chatSettings": {"browser": {"messages": true, "tasks": true, "approvals": true},
            "transcriptionCommand": ""},
        "counters": {"note": 1, "task": 1, "meeting": 1, "chatMessage": 1, "notification": 1}
    })
}
fn empty_brain() -> V {
    json!({"apiKey":"", "model":"", "baseUrl":"", "format":"openai",
        "command":"", "agentId":"", "automationDir":""})
}
fn empty_config() -> V {
    let brains: Map<String, V> = BRAINS.iter().map(|b| (b.id.to_string(), empty_brain())).collect();
    json!({"version": 3, "mainHarness": "openai", "permissionMode": "tanya-semua",
        "workspaceRoot": "", "brains": brains, "brainChecks": {}, "mcpServers": []})
}

/// Isi kolom yang belum ada dari nilai bawaan, tanpa menimpa yang tersimpan.
fn fill_defaults(target: &mut V, defaults: V) {
    if let (Some(map), Some(base)) = (target.as_object_mut(), defaults.as_object()) {
        for (key, value) in base {
            map.entry(key.clone()).or_insert_with(|| value.clone());
        }
    }
}

fn normalize_data(raw: V) -> V {
    let mut data = if raw.is_object() { raw } else { json!({}) };
    fill_defaults(&mut data, empty_data());
    set(&mut data, "version", json!(3));
    for key in ["employees", "notes", "tasks", "meetings", "skills", "chatGroups",
                "chatMessages", "chatFiles", "chatQueue", "notifications"] {
        if !data[key].is_array() { set(&mut data, key, json!([])); }
    }
    if !data["officeMemory"].is_string() { set(&mut data, "officeMemory", json!("")); }
    arr_mut(&mut data, "employees").truncate(MAX_EMPLOYEES);
    for employee in arr_mut(&mut data, "employees") {
        fill_defaults(employee, json!({"harnessId": null, "permissionMode": null,
            "memory": "", "workspace": "", "skillIds": [], "mcpTools": [],
            "capabilityOverride": {"image": null, "file": null, "voice": null}}));
    }
    for task in arr_mut(&mut data, "tasks") {
        let id = task["id"].clone();
        let npc = s(task, "npcId");
        fill_defaults(task, json!({"parentTaskId": null, "rootTaskId": id, "depth": 0,
            "chain": if npc.is_empty() { json!([]) } else { json!([npc]) },
            "delegatedBy": null, "source": "pemilik", "meetingId": null,
            "playerName": "Pemilik", "chatConversationId": null, "chatMessageId": null,
            "chatAttachmentIds": []}));
    }
    for group in arr_mut(&mut data, "chatGroups") {
        fill_defaults(group, json!({"name":"Grup","kind":"grup","roomId":null,"roomName":"",
            "memory":"","lastAutoReplyAt":{},"memberIds":[],
            "autoReply":{"enabled":true,"maxResponders":2,"cooldownSeconds":120}}));
    }
    for message in arr_mut(&mut data, "chatMessages") {
        fill_defaults(message, json!({"employeeId":null,"text":"","attachmentIds":[],
            "mentionIds":[],"taskId":null,"kind":"pesan","voice":false,"transferToIds":[],
            "sourceMessageId":null,"replyToId":null,"readByIds":[],"readAt":null}));
    }
    // Job chat yang sedang jalan saat server berhenti kembali mengantre.
    for job in arr_mut(&mut data, "chatQueue") { set(job, "status", json!("antrean")); }
    let mut counters = data["counters"].clone();
    if !counters.is_object() { counters = json!({}); }
    fill_defaults(&mut counters, json!({"note":1,"task":1,"meeting":1,"chatMessage":1,"notification":1}));
    for (kind, rows) in [("note", "notes"), ("task", "tasks"), ("meeting", "meetings"),
                         ("chatMessage", "chatMessages"), ("notification", "notifications")] {
        let highest = arr(&data, rows).iter().filter_map(|r| r["id"].as_i64()).max().unwrap_or(0);
        let current = counters[kind].as_i64().unwrap_or(1);
        set(&mut counters, kind, json!(current.max(highest + 1).max(1)));
    }
    set(&mut data, "counters", counters);
    data
}

fn normalize_config(raw: V) -> V {
    let mut config = if raw.is_object() { raw } else { json!({}) };
    fill_defaults(&mut config, empty_config());
    set(&mut config, "version", json!(3));
    if brain_def(&s(&config, "mainHarness")).is_none() { set(&mut config, "mainHarness", json!("openai")); }
    if !PERMISSION_MODES.contains(&s(&config, "permissionMode").as_str()) {
        set(&mut config, "permissionMode", json!("tanya-semua"));
    }
    if !config["brains"].is_object() { set(&mut config, "brains", json!({})); }
    if !config["brainChecks"].is_object() { set(&mut config, "brainChecks", json!({})); }
    if !config["mcpServers"].is_array() { set(&mut config, "mcpServers", json!([])); }
    let mut brains = config["brains"].clone();
    for def in BRAINS {
        let entry = obj_mut(&mut brains).entry(def.id.to_string()).or_insert_with(empty_brain);
        if !entry.is_object() { *entry = empty_brain(); }
        fill_defaults(entry, empty_brain());
        if !["openai", "anthropic"].contains(&s(entry, "format").as_str()) {
            set(entry, "format", json!("openai"));
        }
    }
    set(&mut config, "brains", brains);
    config
}

fn read_json(file: &Path, fallback: fn() -> V) -> V {
    match std::fs::read_to_string(file) {
        Ok(text) => serde_json::from_str(&text)
            .unwrap_or_else(|_| panic!("File lokal rusak dan tidak bisa dibaca: {}", file.display())),
        Err(_) => fallback(),
    }
}

fn write_json(file: &Path, value: &V) {
    if let Some(parent) = file.parent() { let _ = std::fs::create_dir_all(parent); }
    let temporary = file.with_extension(format!("tmp-{}-{}", std::process::id(), now_ms()));
    let text = serde_json::to_string_pretty(value).unwrap_or_default() + "\n";
    if std::fs::write(&temporary, text).is_ok() {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&temporary, std::fs::Permissions::from_mode(0o600));
        }
        let _ = std::fs::rename(&temporary, file);
    }
}

struct Approval {
    card: V,
    answer: mpsc::Sender<bool>,
}

struct App {
    root: PathBuf,
    data_dir: PathBuf,
    data: Mutex<V>,
    config: Mutex<V>,
    approvals: Mutex<HashMap<String, Approval>>,
    running: Mutex<HashSet<String>>,
    mcp_catalog: Vec<V>,
}

impl App {
    fn data_file(&self) -> PathBuf { self.data_dir.join("office.json") }
    fn config_file(&self) -> PathBuf { self.data_dir.join("config.json") }
    fn chat_files_dir(&self) -> PathBuf { self.data_dir.join("chat-files") }
    fn data(&self) -> V { self.data.lock().expect("data").clone() }
    fn config(&self) -> V { self.config.lock().expect("config").clone() }
    fn mutate_data<T>(&self, work: impl FnOnce(&mut V) -> T) -> T {
        let mut data = self.data.lock().expect("data");
        let result = work(&mut data);
        write_json(&self.data_file(), &data);
        result
    }
    fn mutate_config<T>(&self, work: impl FnOnce(&mut V) -> T) -> T {
        let mut config = self.config.lock().expect("config");
        let result = work(&mut config);
        write_json(&self.config_file(), &config);
        result
    }
    fn employees(&self) -> Vec<V> { arr(&self.data(), "employees") }
    fn employee(&self, id: &str) -> Option<V> {
        self.employees().into_iter().find(|e| s(e, "id") == id)
    }
    fn workspace_root(&self) -> PathBuf {
        let saved = s(&self.config(), "workspaceRoot");
        if saved.is_empty() { self.data_dir.join("workspace") } else { resolve_path(&self.root, &saved) }
    }
    fn workspace_for(&self, employee: &V) -> PathBuf {
        let own = s(employee, "workspace");
        if !own.is_empty() { return resolve_path(&self.root, &own); }
        let id = s(employee, "id");
        self.workspace_root().join(if id.is_empty() { "kantor".into() } else { id })
    }
}

/* ---------------- validasi masukan browser ---------------- */

fn clean_string(value: Option<&V>, field: &str, min: usize, max: usize) -> Res<String> {
    let Some(text) = value.and_then(|v| v.as_str()) else {
        return Err(bad(format!("{field} harus berupa teks.")));
    };
    let cleaned = text.trim().to_string();
    if cleaned.chars().count() < min { return Err(bad(format!("{field} belum diisi."))); }
    if cleaned.chars().count() > max {
        return Err(bad(format!("{field} terlalu panjang. Maksimal {max} karakter.")));
    }
    Ok(cleaned)
}
fn clean_opt(body: &V, key: &str, field: &str, max: usize) -> Res<String> {
    match body.get(key) {
        None | Some(V::Null) => Ok(String::new()),
        some => clean_string(some, field, 0, max),
    }
}
fn choice(value: Option<&V>, allowed: &[&str], field: &str) -> Res<String> {
    let text = value.and_then(|v| v.as_str()).unwrap_or("");
    if allowed.contains(&text) { Ok(text.to_string()) } else { Err(bad(format!("{field} tidak dikenal."))) }
}
fn hex_color(value: Option<&V>, field: &str) -> Res<String> {
    let cleaned = clean_string(value, field, 7, 7)?;
    let ok = cleaned.starts_with('#')
        && cleaned[1..].chars().all(|c| c.is_ascii_hexdigit());
    if ok { Ok(cleaned) } else { Err(bad(format!("{field} harus warna hex."))) }
}
fn image_data_url(value: Option<&V>, field: &str) -> Res<String> {
    let Some(text) = value.and_then(|v| v.as_str()).filter(|t| !t.is_empty()) else {
        return Err(bad(format!("{field} belum dipilih.")));
    };
    if text.len() > MAX_IMAGE_DATA_URL {
        return Err(bad(format!("{field} terlalu besar. Pakai gambar yang lebih kecil ya.")));
    }
    let ok = ["png", "jpeg", "webp", "gif"].iter().any(|kind| {
        text.strip_prefix(&format!("data:image/{kind};base64,"))
            .map(|rest| !rest.is_empty() && rest.chars().all(|c| c.is_ascii_alphanumeric() || "+/=".contains(c)))
            .unwrap_or(false)
    });
    if ok { Ok(text.to_string()) } else { Err(bad(format!("{field} harus PNG, JPG, WebP, atau GIF."))) }
}
fn clean_id_list(value: Option<&V>, allowed: &HashSet<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    value.and_then(|v| v.as_array()).cloned().unwrap_or_default().iter()
        .filter_map(|x| x.as_str().map(String::from))
        .filter(|id| allowed.contains(id) && seen.insert(id.clone()))
        .collect()
}

fn validate_profile(raw: &V) -> Res<V> {
    if !raw.is_object() { return Err(bad("Profil tidak valid.")); }
    let mut profile = json!({
        "displayName": clean_string(raw.get("displayName"), "Nama karakter", 1, 40)?,
        "officeName": clean_string(raw.get("officeName"), "Nama kantor", 1, 60)?,
        "status": clean_opt(raw, "status", "Status", 80)?,
        "skin": hex_color(raw.get("skin"), "Warna kulit")?,
        "hairStyle": choice(raw.get("hairStyle"), HAIR_STYLES, "Gaya rambut")?,
        "hairColor": hex_color(raw.get("hairColor"), "Warna rambut")?,
        "shirt": hex_color(raw.get("shirt"), "Warna baju")?,
        "pants": hex_color(raw.get("pants"), "Warna celana")?,
        "accessory": choice(raw.get("accessory"), ACCESSORIES, "Aksesori")?,
        "worship": choice(raw.get("worship"), WORSHIP, "Tempat ibadah")?,
        "prayerCity": choice(raw.get("prayerCity"), PRAYER_CITIES, "Kota jadwal sholat")?,
    });
    if raw.get("imageUrl").map(|v| !v.is_null()).unwrap_or(false)
        && raw["imageUrl"].as_str().map(|t| !t.is_empty()).unwrap_or(false)
    {
        set(&mut profile, "imageUrl", json!(image_data_url(raw.get("imageUrl"), "Gambar karaktermu")?));
    }
    Ok(profile)
}

/* ---------------- harness: otak utama + per karyawan ---------------- */

#[derive(Clone)]
struct Brain {
    id: String,
    label: String,
    kind: String,
    format: String,
    api_key: String,
    api_key_source: Option<String>,
    model: String,
    base_url: String,
    command: String,
    agent_id: String,
    automation_dir: String,
}

fn env_api_key(id: &str) -> String {
    if id == "gemini" {
        return std::env::var("GEMINI_API_KEY").or_else(|_| std::env::var("GOOGLE_API_KEY")).unwrap_or_default();
    }
    brain_def(id).filter(|d| !d.env_key.is_empty())
        .and_then(|d| std::env::var(d.env_key).ok()).unwrap_or_default()
}

fn validate_base_url(value: &str, fallback: &str) -> Res<String> {
    let raw = if value.trim().is_empty() { fallback.trim() } else { value.trim() };
    if raw.is_empty() { return Ok(String::new()); }
    let raw = raw.split('#').next().unwrap_or("");
    let Some((scheme, rest)) = raw.split_once("://") else {
        return Err(bad("Base URL tidak valid."));
    };
    if scheme != "https" && scheme != "http" { return Err(bad("Base URL tidak valid.")); }
    let authority = rest.split(['/', '?']).next().unwrap_or("");
    if authority.is_empty() { return Err(bad("Base URL tidak valid.")); }
    if authority.contains('@') {
        return Err(bad("Jangan taruh username atau password di base URL."));
    }
    let host = authority.strip_prefix('[')
        .and_then(|r| r.split(']').next())
        .unwrap_or_else(|| authority.split(':').next().unwrap_or(""));
    let local = ["localhost", "127.0.0.1", "::1"].contains(&host);
    if scheme != "https" && !local {
        return Err(bad("Base URL harus HTTPS, kecuali server lokal di localhost."));
    }
    Ok(raw.trim_end_matches('/').to_string())
}

impl App {
    fn effective_brain(&self, id: &str, draft: Option<&V>) -> Res<Brain> {
        let Some(def) = brain_def(id) else { return Err(bad("Harness tidak dikenal.")); };
        let config = self.config();
        let saved = config["brains"][id].clone();
        let saved = if saved.is_object() { saved } else { empty_brain() };
        let pick = |field: &str, fallback: &str| -> String {
            match draft.and_then(|d| d.get(field)) {
                Some(value) => value.as_str().unwrap_or("").trim().to_string(),
                None => {
                    let own = s(&saved, field);
                    if own.is_empty() { fallback.to_string() } else { own }
                }
            }
        };
        let draft_key = draft.and_then(|d| d["apiKey"].as_str()).unwrap_or("").trim().to_string();
        let saved_key = s(&saved, "apiKey");
        let env_key = env_api_key(id);
        let api_key = if !draft_key.is_empty() { draft_key.clone() }
            else if !saved_key.is_empty() { saved_key.clone() } else { env_key.clone() };
        let env = |name: &str| if name.is_empty() { String::new() } else { std::env::var(name).unwrap_or_default() };
        let model_fallback = { let e = env(def.env_model); if e.is_empty() { def.default_model.to_string() } else { e } };
        let format = if def.kind == "custom" {
            let wanted = pick("format", "openai");
            if ["openai", "anthropic"].contains(&wanted.as_str()) { wanted } else { "openai".into() }
        } else { def.format.to_string() };
        Ok(Brain {
            id: id.into(), label: def.label.into(), kind: def.kind.into(), format,
            api_key,
            api_key_source: if !draft_key.is_empty() || !saved_key.is_empty() { Some("file".into()) }
                else if !env_key.is_empty() { Some("env".into()) } else { None },
            model: pick("model", &model_fallback),
            base_url: validate_base_url(&pick("baseUrl", &env(def.env_base_url)), def.default_base_url)?,
            command: pick("command", def.default_command),
            agent_id: pick("agentId", ""),
            automation_dir: pick("automationDir", ""),
        })
    }
}

/// Yang masih kurang sebelum otak ini bisa dipanggil, atau "".
fn brain_missing(brain: &Brain) -> &'static str {
    if brain.kind == "cli" { return if brain.command.is_empty() { "perintah CLI-nya" } else { "" }; }
    if brain.kind == "openbot" {
        return if brain.agent_id.is_empty() { "nama atau id agent OpenBot-nya" } else { "" };
    }
    if brain.base_url.is_empty() { return "base URL-nya"; }
    if brain.model.is_empty() { return "nama modelnya"; }
    if brain.kind == "api" && brain.api_key.is_empty() { return "API key-nya"; }
    ""
}

impl App {
    fn require_brain(&self, id: &str, draft: Option<&V>) -> Res<Brain> {
        let brain = self.effective_brain(id, draft)?;
        let missing = brain_missing(&brain);
        if !missing.is_empty() {
            return Err(bad(format!(
                "{} belum lengkap: {missing} belum diisi. Buka tombol Harness, lengkapi, lalu tes koneksi.",
                brain.label
            )));
        }
        Ok(brain)
    }

    fn openbot_automation_dir(&self, brain: &Brain) -> PathBuf {
        if !brain.automation_dir.is_empty() { return resolve_path(&self.root, &brain.automation_dir); }
        if let Ok(dir) = std::env::var("OPENBOT_AUTOMATION_DIR") { return PathBuf::from(dir); }
        let home = std::env::var("HOME").unwrap_or_default();
        let user_data = if cfg!(target_os = "macos") {
            PathBuf::from(home).join("Library/Application Support/OpenBot")
        } else if cfg!(windows) {
            PathBuf::from(std::env::var("APPDATA").unwrap_or(home)).join("OpenBot")
        } else {
            PathBuf::from(home).join(".config/OpenBot")
        };
        user_data.join("automation")
    }

    /// Sidik jari satu arah konfigurasi persis yang dipakai satu jalur.
    /// Kunci ikut di-hash supaya kunci yang diganti tidak mewarisi status
    /// kunci lama; nilai kuncinya sendiri tidak disimpan di catatan.
    fn brain_fingerprint(&self, brain: &Brain) -> String {
        let automation = if brain.kind == "openbot" {
            self.openbot_automation_dir(brain).display().to_string()
        } else { brain.automation_dir.clone() };
        sha256_hex(&json!([brain.id, brain.kind, brain.format, brain.model, brain.base_url,
            brain.command, brain.agent_id, automation, brain.api_key]).to_string())
    }

    /// Status koneksi yang bisa dibuktikan: kolom lengkap saja belum
    /// berarti terhubung; hanya tes atau panggilan nyata yang menentukan.
    fn brain_connection(&self, brain: &Brain) -> V {
        let missing = brain_missing(brain);
        if !missing.is_empty() {
            let mut detail = missing.to_string();
            if let Some(first) = detail.get_mut(0..1) { first.make_ascii_uppercase(); }
            return json!({"state":"belum-diatur","label":"Belum diatur",
                "detail": format!("{detail} belum diisi."), "checkedAt": null, "source": null});
        }
        let config = self.config();
        let check = config["brainChecks"][&brain.id][self.brain_fingerprint(brain)].clone();
        if !check.is_object() {
            return json!({"state":"belum-dites","label":"Belum dites",
                "detail":"Konfigurasinya lengkap, tetapi belum ada tes atau panggilan untuk konfigurasi persis ini.",
                "checkedAt": null, "source": null});
        }
        let ok = check["ok"].as_bool().unwrap_or(false);
        json!({
            "state": if ok { "terhubung" } else { "gagal" },
            "label": if ok { "Terhubung" } else { "Gagal" },
            "detail": ({ let m = s(&check, "message");
                if m.is_empty() { if ok { "Panggilan terakhir berhasil." } else { "Tes atau panggilan terakhir gagal." }.to_string() } else { m } }),
            "checkedAt": check["at"], "source": check["source"],
        })
    }

    fn record_brain_check(&self, brain: &Brain, ok: bool, message: &str, source: &str) -> V {
        let fingerprint = self.brain_fingerprint(brain);
        let check = json!({"ok": ok, "at": now_iso(),
            "message": cut(&redact(message, &brain.api_key), 500), "source": source});
        self.mutate_config(|config| {
            if !config["brainChecks"].is_object() { set(config, "brainChecks", json!({})); }
            let mut checks = config["brainChecks"][&brain.id].clone();
            if !checks.is_object() { checks = json!({}); }
            set(&mut checks, &fingerprint, check);
            // Empat konfigurasi terakhir per jalur dipertahankan.
            let mut entries: Vec<(String, V)> = checks.as_object().cloned().unwrap_or_default()
                .into_iter().collect();
            entries.sort_by(|a, b| s(&b.1, "at").cmp(&s(&a.1, "at")));
            entries.truncate(4);
            let kept: Map<String, V> = entries.into_iter().collect();
            let mut all = config["brainChecks"].clone();
            set(&mut all, &brain.id, V::Object(kept));
            set(config, "brainChecks", all);
        });
        self.brain_connection(brain)
    }

    fn brain_status_view(&self, brain: &Brain) -> V {
        json!({"id": brain.id, "label": brain.label,
            "configured": brain_missing(brain).is_empty(),
            "connection": self.brain_connection(brain)})
    }

    fn harness_status(&self) -> V {
        let config = self.config();
        let main = self.effective_brain(&s(&config, "mainHarness"), None)
            .unwrap_or_else(|_| self.effective_brain("openai", None).expect("openai"));
        let brains: Map<String, V> = BRAINS.iter().filter_map(|def| {
            self.effective_brain(def.id, None).ok()
                .map(|brain| (def.id.to_string(), self.brain_status_view(&brain)))
        }).collect();
        json!({
            "mainHarness": main.id, "label": main.label,
            "model": if main.kind == "cli" { &main.command } else if main.kind == "openbot" { &main.agent_id } else { &main.model },
            "configured": brain_missing(&main).is_empty(),
            "connection": brains.get(&main.id).map(|b| b["connection"].clone()).unwrap_or(V::Null),
            "brains": brains, "permissionMode": config["permissionMode"],
        })
    }

    fn harness_settings(&self) -> V {
        let config = self.config();
        let brains: Map<String, V> = BRAINS.iter().filter_map(|def| {
            let brain = self.effective_brain(def.id, None).ok()?;
            // API key dan token tidak pernah kembali ke browser.
            Some((def.id.to_string(), json!({
                "id": brain.id, "label": brain.label, "kind": brain.kind, "format": brain.format,
                "model": brain.model, "baseUrl": brain.base_url, "command": brain.command,
                "agentId": brain.agent_id, "automationDir": brain.automation_dir,
                "hasApiKey": !brain.api_key.is_empty(), "apiKeySource": brain.api_key_source,
                "configured": brain_missing(&brain).is_empty(),
                "connection": self.brain_connection(&brain),
            })))
        }).collect();
        json!({"mainHarness": config["mainHarness"], "permissionMode": config["permissionMode"],
            "workspaceRoot": config["workspaceRoot"], "officeMemory": self.data()["officeMemory"],
            "brains": brains})
    }

    fn brain_id_for(&self, employee: &V) -> String {
        let own = s(employee, "harnessId");
        if brain_def(&own).is_some() { own } else { s(&self.config(), "mainHarness") }
    }

    fn capabilities_for(&self, employee: &V) -> V {
        let brain = self.effective_brain(&self.brain_id_for(employee), None)
            .unwrap_or_else(|_| self.effective_brain("openai", None).expect("openai"));
        let detected = detected_capabilities(&brain);
        let mut over = employee["capabilityOverride"].clone();
        if !over.is_object() { over = json!({"image":null,"file":null,"voice":null}); }
        fill_defaults(&mut over, json!({"image":null,"file":null,"voice":null}));
        let effective = |key: &str| over[key].as_bool().unwrap_or(detected[key].as_bool().unwrap_or(false));
        // Local scripts API OpenBot menerima teks; koreksi manual tidak
        // bisa mengubah transport itu jadi pengirim gambar.
        json!({
            "image": if brain.kind == "openbot" { false } else { effective("image") },
            "file": effective("file"), "voice": effective("voice"),
            "detected": detected, "override": over,
            "brainId": brain.id, "brainLabel": brain.label,
            "model": if brain.kind == "cli" { if brain.model.is_empty() { &brain.command } else { &brain.model } }
                else if brain.kind == "openbot" { &brain.agent_id } else { &brain.model },
            "note": if brain.kind == "openbot" {
                    "OpenBot Local scripts hanya menerima teks; dokumen tetap bisa masuk sebagai teks lokal."
                } else if brain.kind == "cli" {
                    "Gambar CLI hanya menyala kalau kamu mengoreksinya manual dan CLI itu boleh membaca path berkas lokalnya."
                } else {
                    "Dikenali dari provider dan nama model, bisa kamu koreksi di editor karyawan."
                },
        })
    }
}

/// Kemampuan yang dikenali dari provider dan nama model, sengaja
/// konservatif: model tak dikenal tidak dianggap bisa melihat gambar.
fn detected_capabilities(brain: &Brain) -> V {
    let model = brain.model.to_lowercase();
    let vision = ["gpt-4o", "gpt-4.1", "gpt-5", "chatgpt-4o", "claude-3", "claude-4",
        "claude-sonnet-4", "claude-opus-4", "claude-haiku-4", "claude-sonnet-5",
        "claude-opus-5", "gemini", "vision", "pixtral", "mistral-small-3"]
        .iter().any(|needle| model.contains(needle))
        || model.split(['/', '_', '-']).any(|part| ["o3", "o4", "vl"].contains(&part))
        || (model.contains("qwen") && model.contains("vl"));
    let image = if brain.id == "gemini" {
        !model.is_empty() && !model.contains("embedding")
    } else if ["openai", "anthropic", "openrouter", "custom", "generic", "hermes", "openclaw"]
        .contains(&brain.id.as_str()) { vision } else { false };
    let voice = if brain.id == "gemini" {
        !model.is_empty() && !model.contains("embedding")
    } else {
        ["audio", "realtime", "gemini"].iter().any(|n| model.contains(n))
            && ["openai", "openrouter", "custom", "generic", "hermes", "openclaw"]
                .contains(&brain.id.as_str())
    };
    json!({"image": image, "file": true, "voice": voice})
}

fn redact(text: &str, secret: &str) -> String {
    let mut safe = cut(text, 800);
    if !secret.is_empty() { safe = safe.replace(secret, "[kunci disembunyikan]"); }
    redact_bearer(&safe)
}
fn redact_bearer(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    loop {
        let lower = rest.to_lowercase();
        let Some(at) = lower.find("bearer ") else { out.push_str(rest); break; };
        out.push_str(&rest[..at]);
        out.push_str("Bearer [disembunyikan]");
        let after = &rest[at + 7..];
        let skip = after.char_indices()
            .find(|(_, c)| !(c.is_ascii_alphanumeric() || "._~+/=-".contains(*c)))
            .map(|(index, _)| index).unwrap_or(after.len());
        rest = &after[skip..];
    }
    out
}
fn redact_secrets(text: &str, secrets: &[String]) -> String {
    let mut safe = text.to_string();
    for secret in secrets { safe = safe.replace(secret.as_str(), "[kunci disembunyikan]"); }
    redact_bearer(&safe)
}

/* ---------------- memanggil otak ---------------- */

#[derive(Clone)]
struct ImagePayload { id: String, name: String, mime: String, base64: String, path: PathBuf }

/* ---------------- transport HTTP provider & MCP ---------------- */
//
// Windows tidak membawa stack TLS apa pun di binary ini, dan itu disengaja
// setelah dua kali kena di laptop pengguna sungguhan:
//
//   - v0.1.0 rustls+ring: ring mengompilasi C, jadi toolchain GNU polos
//     tanpa Visual Studio gagal dengan `failed to find tool "gcc.exe"`.
//   - v0.1.1 Schannel (native-tls): binding-nya memakai raw-dylib
//     (windows_link), dan untuk target GNU rustc membuat import library
//     raw-dylib dengan dlltool.exe dari MinGW — yang juga tidak ada di
//     profil minimal: `error calling dlltool 'dlltool.exe': program not
//     found`.
//
// Jadi di Windows, HTTPS lewat curl.exe bawaan Windows sendiri
// (System32, ada sejak Windows 10 1803 dan di semua Windows 11), dan
// build-nya tidak menyentuh gcc, dlltool, MinGW, atau Visual Studio sama
// sekali: `cargo tree --target x86_64-pc-windows-gnu` bersih dari
// ring/cc/schannel/native-tls. HTTP (provider lokal, OpenBot, MCP lokal)
// tetap langsung lewat ureq tanpa proses tambahan. Platform lain tetap
// rustls seperti sebelumnya.
//
// Keamanan jalur curl:
//   - Tanpa shell: Command langsung ke System32\curl.exe, argumennya cuma
//     `-q --config -`. -q mematikan .curlrc pengguna, jadi tidak ada
//     opsi nyasar (insecure, trace) yang ikut terbaca.
//   - URL, header, dan kunci masuk lewat config di stdin, tidak pernah
//     jadi argumen proses, jadi tidak kelihatan di daftar proses.
//   - Body (prompt/gambar, bukan kunci) lewat berkas sementara per-
//     pengguna yang dihapus begitu panggilan selesai, karena stdin sudah
//     dipakai config dan baris config curl lama punya batas panjang.
//   - Verifikasi sertifikat bawaan curl menyala (tidak ada -k di mana
//     pun), protokol dikunci ke skema URL-nya, proxy dari environment
//     dimatikan (ureq sebelumnya juga tidak memakainya).
//   - Pengalihan diikuti sendiri, maksimal 5: HTTPS tidak boleh turun ke
//     HTTP, dan pindah origin membuang semua header kecuali Content-Type,
//     Accept, dan MCP-Protocol-Version — curl sendiri cuma membuang
//     Authorization, x-api-key dan kawan-kawan akan ikut bocor kalau
//     --location yang dipakai.
//   - Header dengan CR/LF ditolak, pesan error curl disensor dari nilai
//     header dan URL sebelum naik ke UI.

struct HttpReply { status: u16, headers: Vec<(String, String)>, body: String }
impl HttpReply {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

/// Satu panggilan HTTP(S) untuk provider dan MCP HTTP. Header terakhir
/// dengan nama yang sama menang, seperti `set` di ureq sebelumnya.
fn http_send(
    url: &str, method: &str, headers: &[(String, String)], body: Option<&str>,
    timeout: Duration,
) -> Result<HttpReply, String> {
    let mut clean: Vec<(String, String)> = Vec::new();
    for (key, value) in headers {
        clean.retain(|(existing, _)| !existing.eq_ignore_ascii_case(key));
        clean.push((key.clone(), value.clone()));
    }
    #[cfg(windows)]
    if url_scheme(url).as_deref() == Some("https") {
        return windows_curl_send(url, method, &clean, body, timeout);
    }
    ureq_send(url, method, &clean, body, timeout)
}

fn ureq_send(
    url: &str, method: &str, headers: &[(String, String)], body: Option<&str>,
    timeout: Duration,
) -> Result<HttpReply, String> {
    let agent = ureq::AgentBuilder::new().timeout(timeout).build();
    let mut request = agent.request(method, url);
    for (key, value) in headers { request = request.set(key, value); }
    let outcome = match body {
        Some(text) => request.send_string(text),
        None => request.call(),
    };
    let response = match outcome {
        Ok(response) => response,
        Err(ureq::Error::Status(_, response)) => response,
        Err(error) => return Err(error.to_string()),
    };
    let status = response.status();
    let headers = response.headers_names().iter()
        .flat_map(|name| response.all(name).into_iter()
            .map(|value| (name.clone(), value.to_string())).collect::<Vec<_>>())
        .collect();
    Ok(HttpReply { status, headers, body: response.into_string().unwrap_or_default() })
}

#[cfg(any(windows, test))]
fn url_scheme(url: &str) -> Option<String> {
    url.split_once("://").map(|(scheme, _)| scheme.to_ascii_lowercase())
}

/// HTTPS Windows: curl.exe bawaan Windows di System32, bukan curl dari
/// PATH (bisa apa saja). Kalau tidak ada, katakan apa adanya — tidak ada
/// fallback diam-diam yang pura-pura aman.
#[cfg(windows)]
fn windows_curl_send(
    url: &str, method: &str, headers: &[(String, String)], body: Option<&str>,
    timeout: Duration,
) -> Result<HttpReply, String> {
    let root = std::env::var_os("SystemRoot").map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    let curl = root.join("System32").join("curl.exe");
    if !curl.is_file() {
        return Err(format!(
            "curl.exe bawaan Windows tidak ketemu di {}. HTTPS di Windows memakai curl bawaan Windows 10/11; perbarui Windows-nya, atau pakai otak CLI/lokal dulu. Kuncinya tidak dikirim lewat program lain.",
            curl.display()));
    }
    curl_send(&curl, url, method, headers, body, timeout)
}

/// Jalur curl-nya sendiri, dipisah dari pencarian curl.exe supaya bisa
/// diuji utuh melawan mock lokal di platform mana pun yang punya curl.
#[cfg(any(windows, test))]
fn curl_send(
    curl: &Path, url: &str, method: &str, headers: &[(String, String)],
    body: Option<&str>, timeout: Duration,
) -> Result<HttpReply, String> {
    let mut method = method.to_ascii_uppercase();
    if !["GET", "POST", "PUT", "PATCH", "DELETE"].contains(&method.as_str()) {
        return Err(format!("Method HTTP {method} tidak didukung jalur HTTPS Windows."));
    }
    let mut url = url.to_string();
    let mut headers = headers.to_vec();
    // Berkas body hidup selama seluruh rantai pengalihan, lalu dihapus
    // Drop-nya — juga saat error atau timeout.
    let body_file = match body {
        Some(text) => Some(temp_body(text)?),
        None => None,
    };
    let mut send_body = body_file.is_some();
    let deadline = Instant::now() + timeout;
    for hop in 0..=5 {
        let left = deadline.saturating_duration_since(Instant::now());
        if left < Duration::from_millis(50) {
            return Err(format!("curl bawaan Windows timed out setelah {} detik", timeout.as_secs()));
        }
        let reply = curl_once(curl, &url, &method, &headers,
            if send_body { body_file.as_ref().map(|file| file.0.as_path()) } else { None },
            left)?;
        if ![301, 302, 303, 307, 308].contains(&reply.status) { return Ok(reply); }
        let Some(location) = reply.header("location").map(String::from) else { return Ok(reply) };
        if hop == 5 {
            return Err("terlalu banyak pengalihan (redirect) dari servernya".into());
        }
        let next = resolve_redirect(&url, &location)
            .ok_or_else(|| format!("server mengalihkan ke alamat yang tidak bisa dibaca ({})", reply.status))?;
        match (url_scheme(&url).as_deref(), url_scheme(&next).as_deref()) {
            (Some("https"), Some("https")) | (Some("http"), Some("http" | "https")) => {}
            (Some("https"), _) => return Err(
                "server mencoba mengalihkan HTTPS turun ke alamat yang tidak aman; pengalihannya ditolak".into()),
            _ => return Err("server mengalihkan ke protokol yang tidak didukung".into()),
        }
        if url_origin(&next) != url_origin(&url) {
            // Pindah origin: kunci dan header sendiri tidak ikut.
            headers.retain(|(key, _)| ["content-type", "accept", "mcp-protocol-version"]
                .contains(&key.to_ascii_lowercase().as_str()));
        }
        if reply.status == 303 || ((reply.status == 301 || reply.status == 302) && method == "POST") {
            method = "GET".into();
            send_body = false;
            headers.retain(|(key, _)| !key.eq_ignore_ascii_case("content-type"));
        }
        url = next;
    }
    unreachable!("rantai pengalihan selalu kembali atau error di hop terakhir")
}

#[cfg(any(windows, test))]
fn split_url(url: &str) -> Option<(String, String, String)> {
    let (scheme, rest) = url.split_once("://")?;
    let (authority, path) = match rest.find('/') {
        Some(at) => (&rest[..at], &rest[at..]),
        None => (rest, "/"),
    };
    if authority.is_empty() { return None; }
    Some((scheme.to_ascii_lowercase(), authority.to_string(), path.to_string()))
}

#[cfg(any(windows, test))]
fn url_origin(url: &str) -> String {
    match split_url(url) {
        Some((scheme, authority, _)) => {
            let host = authority.rsplit('@').next().unwrap_or(&authority);
            format!("{scheme}://{}", host.to_ascii_lowercase())
        }
        None => url.to_ascii_lowercase(),
    }
}

/// Location pengalihan jadi URL mutlak: mutlak, //host, /path, ?query,
/// atau relatif terhadap folder path sekarang. Fragment dibuang.
#[cfg(any(windows, test))]
fn resolve_redirect(current: &str, location: &str) -> Option<String> {
    let location = location.trim().split('#').next().unwrap_or("").replace(' ', "%20");
    if location.is_empty() || location.chars().any(|c| c.is_control()) { return None; }
    if let Some((scheme, _)) = location.split_once("://") {
        if !scheme.is_empty() && scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c)) {
            return Some(location);
        }
        return None;
    }
    let (scheme, authority, path) = split_url(current)?;
    if let Some(rest) = location.strip_prefix("//") {
        return Some(format!("{scheme}://{rest}"));
    }
    if location.starts_with('/') {
        return Some(format!("{scheme}://{authority}{location}"));
    }
    let path_only = path.split('?').next().unwrap_or("/");
    if location.starts_with('?') {
        return Some(format!("{scheme}://{authority}{path_only}{location}"));
    }
    let folder = &path_only[..=path_only.rfind('/').unwrap_or(0)];
    Some(format!("{scheme}://{authority}{folder}{location}"))
}

/// Berkas sementara isi body; terhapus saat Drop. Folder sementara
/// Windows itu per-pengguna, dan isinya prompt/gambar — kunci tidak
/// pernah menyentuh disk, ia lewat stdin.
#[cfg(any(windows, test))]
struct TempBody(PathBuf);
#[cfg(any(windows, test))]
impl Drop for TempBody {
    fn drop(&mut self) { let _ = std::fs::remove_file(&self.0); }
}
#[cfg(any(windows, test))]
fn temp_body(body: &str) -> Result<TempBody, String> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    for _ in 0..20 {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos()).unwrap_or(0);
        let path = std::env::temp_dir().join(format!(
            "nexoffice-https-{}-{}-{stamp}.tmp",
            std::process::id(), COUNTER.fetch_add(1, Ordering::Relaxed)));
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        match options.open(&path) {
            Ok(mut file) => {
                let guard = TempBody(path);
                file.write_all(body.as_bytes())
                    .map_err(|e| format!("tidak bisa menulis berkas sementara untuk HTTPS: {e}"))?;
                return Ok(guard);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("tidak bisa membuat berkas sementara untuk HTTPS: {error}")),
        }
    }
    Err("tidak bisa membuat berkas sementara untuk HTTPS".into())
}

/// Nilai config curl dalam tanda kutip: curl membaca \\ dan \" sebagai
/// escape, sisanya apa adanya.
#[cfg(any(windows, test))]
fn curl_quoted(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
}

/// Seluruh config satu panggilan curl. Opsi-opsinya sengaja tua semua
/// (ada di curl Windows 10 paling awal sekalipun), dan tidak ada satu pun
/// yang mematikan verifikasi sertifikat.
#[cfg(any(windows, test))]
fn curl_config(
    url: &str, method: &str, headers: &[(String, String)],
    body_file: Option<&Path>, timeout: Duration,
) -> Result<String, String> {
    let scheme = url_scheme(url).filter(|s| s == "https" || s == "http")
        .ok_or_else(|| "URL-nya harus http atau https.".to_string())?;
    if url.chars().any(|c| c.is_control() || c == ' ') {
        return Err("URL-nya mengandung spasi atau karakter kontrol.".into());
    }
    let mut lines = vec![
        "silent".to_string(),
        "show-error".to_string(),
        "compressed".to_string(),
        "dump-header = \"-\"".to_string(),
        "proxy = \"\"".to_string(),
        format!("proto = {}", curl_quoted(&format!("={scheme}"))),
        format!("max-time = \"{:.3}\"", timeout.as_secs_f64()),
        format!("user-agent = {}", curl_quoted(&format!("nexoffice/{VERSION}"))),
        format!("request = {}", curl_quoted(method)),
        format!("url = {}", curl_quoted(url)),
    ];
    if !headers.iter().any(|(key, _)| key.eq_ignore_ascii_case("expect")) {
        // Tanpa ini curl menunggu 100-continue untuk body besar.
        lines.push("header = \"Expect:\"".to_string());
    }
    for (key, value) in headers {
        // curl yang menghitung panjang dan framing-nya sendiri.
        if key.eq_ignore_ascii_case("content-length") || key.eq_ignore_ascii_case("transfer-encoding") {
            continue;
        }
        let token = !key.is_empty() && key.chars().all(|c| c.is_ascii_alphanumeric()
            || "!#$%&'*+-.^_`|~".contains(c));
        if !token || value.chars().any(|c| c == '\r' || c == '\n' || c == '\0') {
            return Err(format!("Header \"{}\" tidak valid.", cut(key, 60)));
        }
        // "Nama:" di curl artinya hapus header; nilai kosong itu "Nama;".
        let line = if value.is_empty() { format!("{key};") } else { format!("{key}: {value}") };
        lines.push(format!("header = {}", curl_quoted(&line)));
    }
    if let Some(path) = body_file {
        lines.push(format!("data-binary = {}", curl_quoted(&format!("@{}", path.display()))));
    }
    Ok(lines.join("\n") + "\n")
}

/// Baca sampai habis tetapi simpan paling banyak `limit`, supaya balasan
/// raksasa tidak menelan memori dan curl tidak macet di pipa penuh.
#[cfg(any(windows, test))]
fn read_capped(mut source: impl Read, limit: usize) -> (Vec<u8>, bool) {
    let mut out = Vec::new();
    let mut over = false;
    let mut buffer = [0u8; 16384];
    loop {
        match source.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let room = limit.saturating_sub(out.len());
                out.extend_from_slice(&buffer[..n.min(room)]);
                if n > room { over = true; }
            }
        }
    }
    (out, over)
}

/// Header + body dari `dump-header = "-"`. Blok 1xx (100 Continue, 103)
/// dilewati; body sesudah blok terakhir apa adanya, termasuk baris kosong
/// di dalamnya.
#[cfg(any(windows, test))]
fn parse_curl_reply(bytes: &[u8]) -> Result<HttpReply, String> {
    let mut rest = bytes;
    loop {
        let (head, tail) = match rest.windows(4).position(|w| w == b"\r\n\r\n") {
            Some(at) => (&rest[..at], &rest[at + 4..]),
            None => match rest.windows(2).position(|w| w == b"\n\n") {
                Some(at) => (&rest[..at], &rest[at + 2..]),
                None => return Err("balasan server tidak punya header HTTP yang lengkap".into()),
            },
        };
        let text = String::from_utf8_lossy(head);
        let mut lines = text.lines();
        let first = lines.next().unwrap_or("");
        let status: u16 = first.strip_prefix("HTTP/")
            .and_then(|rest| rest.split_whitespace().nth(1))
            .and_then(|code| code.parse().ok())
            .ok_or_else(|| format!("balasan server tidak terbaca ({})", cut(first, 80)))?;
        if (100..200).contains(&status) && status != 101 { rest = tail; continue; }
        let headers = lines.filter_map(|line| {
            let (key, value) = line.split_once(':')?;
            Some((key.trim().to_string(), value.trim().to_string()))
        }).collect();
        return Ok(HttpReply { status, headers, body: String::from_utf8_lossy(tail).into_owned() });
    }
}

/// Pesan error curl tanpa nilai header, URL, atau token Bearer di dalamnya.
#[cfg(any(windows, test))]
fn curl_error(text: &str, url: &str, headers: &[(String, String)]) -> String {
    let mut safe = text.trim().replace(url, "[url]");
    for (_, value) in headers {
        if value.len() >= 4 { safe = safe.replace(value.as_str(), "[disembunyikan]"); }
    }
    cut(&redact_bearer(&safe), 400)
}

#[cfg(any(windows, test))]
fn curl_once(
    curl: &Path, url: &str, method: &str, headers: &[(String, String)],
    body_file: Option<&Path>, timeout: Duration,
) -> Result<HttpReply, String> {
    let config = curl_config(url, method, headers, body_file, timeout)?;
    let mut command = Command::new(curl);
    // -q harus pertama: .curlrc pengguna tidak ikut terbaca. Selain itu
    // tidak ada argumen — URL dan kunci semuanya di config stdin.
    command.args(["-q", "--config", "-"])
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn()
        .map_err(|e| format!("curl bawaan Windows tidak bisa dijalankan: {e}"))?;
    let mut stdin = child.stdin.take().expect("stdin curl");
    let writer = std::thread::spawn(move || {
        let _ = stdin.write_all(config.as_bytes());
    });
    let stdout = child.stdout.take().expect("stdout curl");
    let stderr = child.stderr.take().expect("stderr curl");
    let out_thread = std::thread::spawn(move || read_capped(stdout, 32_000_000));
    let err_thread = std::thread::spawn(move || read_capped(stderr, 64_000));
    // max-time curl yang menjaga waktunya; ini jaring pengaman kalau
    // prosesnya sendiri macet di luar jangkauan max-time.
    let deadline = Instant::now() + timeout + Duration::from_secs(5);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(15)),
            Err(error) => return Err(format!("curl bawaan Windows hilang di tengah jalan: {error}")),
        }
    };
    let _ = writer.join();
    let (out, over) = out_thread.join().unwrap_or_default();
    let (err, _) = err_thread.join().unwrap_or_default();
    let Some(status) = status else {
        return Err(format!("curl bawaan Windows timed out setelah {} detik", timeout.as_secs()));
    };
    if !status.success() {
        let message = curl_error(&String::from_utf8_lossy(&err), url, headers);
        return Err(if message.is_empty() {
            format!("curl bawaan Windows berhenti dengan kode {}", status.code().unwrap_or(-1))
        } else { message });
    }
    if over {
        return Err("balasan server lebih besar dari 32 MB; panggilan dihentikan".into());
    }
    parse_curl_reply(&out)
}

/// Satu panggilan HTTP JSON; error provider diterjemahkan apa adanya,
/// dengan kunci disembunyikan.
fn fetch_json(
    url: &str, method: &str, headers: &[(String, String)], body: Option<&V>,
    timeout: Duration, label: &str, secret: &str,
) -> Res<V> {
    let payload = body.map(|value| value.to_string());
    let reply = http_send(url, method, headers, payload.as_deref(), timeout)
        .map_err(|error| HttpError(0, error))?;
    let (status, text) = (reply.status, reply.body);
    let parsed: V = serde_json::from_str(&text).unwrap_or(V::Null);
    if !(200..300).contains(&status) {
        let raw = parsed["error"]["message"].as_str()
            .or_else(|| parsed["error"].as_str())
            .or_else(|| parsed["message"].as_str())
            .unwrap_or(&text).to_string();
        return Err(HttpError(
            if (400..500).contains(&status) { 400 } else { 502 },
            format!("{label} menolak permintaan ({status}): {}", redact(&raw, secret)),
        ));
    }
    Ok(parsed)
}

fn text_from_content(content: &V) -> String {
    if let Some(text) = content.as_str() { return text.to_string(); }
    content.as_array().map(|parts| parts.iter().map(|part| {
        part.as_str().map(String::from)
            .or_else(|| part["text"].as_str().map(String::from))
            .or_else(|| part["content"].as_str().map(String::from))
            .unwrap_or_default()
    }).collect()).unwrap_or_default()
}

/// Gambar chat menempel pada pesan pemilik pertama, dalam format provider.
fn messages_with_images(messages: &[V], images: &[ImagePayload], format: &str) -> Vec<V> {
    if images.is_empty() { return messages.to_vec(); }
    let mut attached = false;
    messages.iter().map(|message| {
        if attached || s(message, "role") != "user" { return message.clone(); }
        attached = true;
        let text = s(message, "content");
        if format == "gemini" {
            let mut own = message.clone();
            set(&mut own, "images", json!(images.iter()
                .map(|i| json!({"mime": i.mime, "base64": i.base64})).collect::<Vec<_>>()));
            return own;
        }
        let content = if format == "anthropic" {
            let mut parts: Vec<V> = images.iter().map(|i| json!({"type":"image",
                "source":{"type":"base64","media_type":i.mime,"data":i.base64}})).collect();
            parts.push(json!({"type":"text","text":text}));
            parts
        } else {
            let mut parts = vec![json!({"type":"text","text":text})];
            parts.extend(images.iter().map(|i| json!({"type":"image_url",
                "image_url":{"url": format!("data:{};base64,{}", i.mime, i.base64)}})));
            parts
        };
        json!({"role": message["role"], "content": content})
    }).collect()
}

fn call_http_brain(
    brain: &Brain, system: &str, messages: &[V], max_tokens: u32,
    timeout: Duration, images: &[ImagePayload],
) -> Res<String> {
    let messages = messages_with_images(messages, images, &brain.format);
    let json_header = ("Content-Type".to_string(), "application/json".to_string());
    if brain.format == "anthropic" {
        let endpoint = if brain.base_url.ends_with("/messages") { brain.base_url.clone() }
            else { format!("{}/messages", brain.base_url) };
        let mut headers = vec![json_header, ("anthropic-version".into(), "2023-06-01".into())];
        if !brain.api_key.is_empty() { headers.push(("x-api-key".into(), brain.api_key.clone())); }
        let body = fetch_json(&endpoint, "POST", &headers,
            Some(&json!({"model": brain.model, "max_tokens": max_tokens,
                "system": system, "messages": messages})),
            timeout, &brain.label, &brain.api_key)?;
        return Ok(text_from_content(&body["content"]));
    }
    if brain.format == "gemini" {
        let model_path = if brain.model.starts_with("models/") { brain.model.clone() }
            else { format!("models/{}", brain.model) };
        let encoded = model_path.split('/').map(url_encode).collect::<Vec<_>>().join("/");
        let endpoint = if brain.base_url.contains(":generateContent") { brain.base_url.clone() }
            else { format!("{}/{encoded}:generateContent", brain.base_url) };
        let contents: Vec<V> = messages.iter().map(|message| {
            let mut parts: Vec<V> = arr(message, "images").iter()
                .map(|i| json!({"inlineData": {"mimeType": i["mime"], "data": i["base64"]}})).collect();
            parts.push(json!({"text": s(message, "content")}));
            json!({"role": if s(message, "role") == "assistant" { "model" } else { "user" },
                "parts": parts})
        }).collect();
        let body = fetch_json(&endpoint, "POST",
            &[json_header, ("x-goog-api-key".into(), brain.api_key.clone())],
            Some(&json!({"systemInstruction": {"parts": [{"text": system}]},
                "contents": contents, "generationConfig": {"maxOutputTokens": max_tokens}})),
            timeout, &brain.label, &brain.api_key)?;
        return Ok(text_from_content(&body["candidates"][0]["content"]["parts"]));
    }
    // OpenAI-compatible: OpenAI, OpenRouter, custom, Hermes, OpenClaw, generik.
    let endpoint = if brain.base_url.ends_with("/chat/completions") { brain.base_url.clone() }
        else { format!("{}/chat/completions", brain.base_url) };
    let mut headers = vec![json_header];
    if !brain.api_key.is_empty() {
        headers.push(("Authorization".into(), format!("Bearer {}", brain.api_key)));
    }
    if brain.id == "openrouter" { headers.push(("X-Title".into(), "nexoffice".into())); }
    let mut all = vec![json!({"role":"system","content":system})];
    all.extend(messages);
    let body = fetch_json(&endpoint, "POST", &headers,
        Some(&json!({"model": brain.model, "messages": all})),
        timeout, &brain.label, &brain.api_key)?;
    Ok(text_from_content(&body["choices"][0]["message"]["content"]))
}

/// Satu prompt datar untuk otak yang menerima teks, bukan array pesan.
fn flatten_prompt(system: &str, messages: &[V], images: &[ImagePayload]) -> String {
    let mut parts = vec![system.to_string(), String::new()];
    if !images.is_empty() {
        parts.push("Gambar yang dikirim pemilik khusus untuk pesan ini ada di path lokal berikut. Hanya buka berkas ini, dan katakan jujur kalau CLI-mu tidak bisa membacanya:".into());
        parts.extend(images.iter().map(|i| format!("- {}: {}", i.name, i.path.display())));
        parts.push(String::new());
    }
    parts.extend(messages.iter().map(|m| {
        if s(m, "role") == "assistant" { format!("Jawabanmu sebelumnya:\n{}", s(m, "content")) }
        else { s(m, "content") }
    }));
    parts.join("\n\n")
}

struct ProcessResult {
    code: Option<i32>, stdout: String, stderr: String,
    not_found: bool, error: String, timed_out: bool,
}

fn run_process(
    command: &str, args: &[String], cwd: &Path, input: &str, timeout: Duration,
    extra_env: &[(String, String)],
) -> ProcessResult {
    let _ = std::fs::create_dir_all(cwd);
    // Di Windows CLI sering berupa .cmd, jadi lewat cmd /C seperti versi Node.
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(command).args(args);
        c
    } else {
        let mut c = Command::new(command);
        c.args(args);
        c
    };
    cmd.current_dir(cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for (key, value) in extra_env { cmd.env(key, value); }
    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(error) => return ProcessResult {
            code: None, stdout: String::new(), stderr: String::new(),
            not_found: error.kind() == std::io::ErrorKind::NotFound,
            error: error.to_string(), timed_out: false,
        },
    };
    if let Some(mut stdin) = child.stdin.take() {
        let input = input.to_string();
        std::thread::spawn(move || { let _ = stdin.write_all(input.as_bytes()); });
    }
    let drain = |pipe: Option<Box<dyn Read + Send>>, limit: usize| {
        std::thread::spawn(move || {
            let mut text = String::new();
            if let Some(mut pipe) = pipe { let _ = pipe.read_to_string(&mut text); }
            let chars: Vec<char> = text.chars().collect();
            if chars.len() > limit { chars[chars.len() - limit..].iter().collect() } else { text }
        })
    };
    let out_thread = drain(child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>), 1_000_000);
    let err_thread = drain(child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>), 200_000);
    let started = Instant::now();
    let (code, timed_out) = loop {
        match child.try_wait() {
            Ok(Some(status)) => break (status.code(), false),
            Ok(None) if started.elapsed() > timeout => {
                let _ = child.kill();
                let _ = child.wait();
                break (None, true);
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(_) => break (None, false),
        }
    };
    ProcessResult {
        code, timed_out, not_found: false, error: String::new(),
        stdout: out_thread.join().unwrap_or_default(),
        stderr: err_thread.join().unwrap_or_default(),
    }
}

fn cli_args(brain: &Brain) -> Vec<String> {
    // Flag paling ketat yang stabil di tiap CLI, supaya aksi file/terminal
    // lewat alat nexoffice yang ada kartu izinnya:
    // - Claude Code dontAsk: alat yang butuh izin ditolak, bukan dijalankan.
    // - Codex read-only sandbox. - OpenCode agent plan: edit ditolak.
    let mut args: Vec<String> = match brain.id.as_str() {
        "claude-code" => vec!["-p".into(), "--permission-mode".into(), "dontAsk".into()],
        "codex" => vec!["exec".into(), "--sandbox".into(), "read-only".into(),
            "--skip-git-repo-check".into()],
        _ => vec!["run".into(), "--agent".into(), "plan".into()],
    };
    if !brain.model.is_empty() {
        args.push(if brain.id == "claude-code" { "--model".into() } else { "-m".into() });
        args.push(brain.model.clone());
    }
    if brain.id == "codex" { args.push("-".into()); }
    args
}

fn call_cli_brain(
    brain: &Brain, system: &str, messages: &[V], timeout: Duration,
    cwd: &Path, images: &[ImagePayload],
) -> Res<String> {
    let result = run_process(&brain.command, &cli_args(brain), cwd,
        &flatten_prompt(system, messages, images), timeout, &[]);
    if result.not_found {
        return Err(bad(format!(
            "{} tidak ketemu di komputer ini (perintah \"{}\"). Pasang dan login dulu di CLI-nya, atau ganti perintahnya di tombol Harness.",
            brain.label, brain.command)));
    }
    if result.timed_out {
        return Err(HttpError(504, format!(
            "{} terlalu lama menjawab. Coba lagi, atau pecah tugasnya jadi lebih kecil.", brain.label)));
    }
    if result.code != Some(0) {
        let detail = redact(if result.stderr.is_empty() { &result.stdout } else { &result.stderr }, &brain.api_key);
        return Err(gateway(format!(
            "{} berhenti dengan kode {}: {}. Cek login CLI-nya di terminal.",
            brain.label, result.code.map(|c| c.to_string()).unwrap_or_else(|| "?".into()),
            if detail.is_empty() { "tanpa pesan".into() } else { detail })));
    }
    Ok(result.stdout)
}

impl App {
    fn openbot_session(&self, brain: &Brain) -> Res<(String, Vec<(String, String)>, V, String)> {
        let dir = self.openbot_automation_dir(brain);
        let read = |name: &str| std::fs::read_to_string(dir.join(name)).ok();
        let (Some(url), Some(token)) = (read("url"), read("token")) else {
            return Err(bad("OpenBot belum bisa dihubungi: pastikan OpenBot jalan dan Local scripts dinyalakan untuk agent-nya (pengaturan agent → Permissions)."));
        };
        let url = url.trim().trim_end_matches('/').to_string();
        let token = token.trim().to_string();
        let headers = vec![
            ("Authorization".to_string(), format!("Bearer {token}")),
            ("Content-Type".to_string(), "application/json".to_string()),
        ];
        let agents = fetch_json(&format!("{url}/v1/agents"), "GET", &headers, None,
            Duration::from_secs(30), &brain.label, &token)
            .map_err(|e| if e.0 == 0 { gateway(format!("Tidak bisa menghubungi OpenBot. {}", redact(&e.1, &token))) } else { e })?;
        let wanted = brain.agent_id.to_lowercase();
        let agent = agents.as_array().cloned().unwrap_or_default().into_iter()
            .find(|c| s(c, "id") == brain.agent_id || s(c, "name").to_lowercase() == wanted);
        match agent {
            Some(agent) => Ok((url, headers, agent, token)),
            None => Err(bad(format!(
                "Agent OpenBot \"{}\" tidak ketemu di antara agent yang Local scripts-nya menyala. Cek nama/id-nya di tombol Harness.",
                brain.agent_id))),
        }
    }

    fn call_openbot(&self, brain: &Brain, system: &str, messages: &[V], timeout: Duration) -> Res<String> {
        let (url, headers, agent, token) = self.openbot_session(brain)?;
        let receipt = fetch_json(
            &format!("{url}/v1/agents/{}/messages", url_encode(&s(&agent, "id"))),
            "POST", &headers,
            Some(&json!({"text": flatten_prompt(system, messages, &[]),
                "clientMessageId": format!("nexoffice-{}", uuid())})),
            Duration::from_secs(30), &brain.label, &token)?;
        let delivery_id = s(&receipt["deliveries"][0], "id");
        if delivery_id.is_empty() {
            return Err(gateway("OpenBot menerima pesan tanpa id pengiriman. Coba lagi ya."));
        }
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(1500));
            let delivery = fetch_json(
                &format!("{url}/v1/agents/{}/deliveries/{}", url_encode(&s(&agent, "id")), url_encode(&delivery_id)),
                "GET", &headers, None, Duration::from_secs(30), &brain.label, &token)?;
            match s(&delivery, "status").as_str() {
                "completed" => return Ok(s(&delivery, "answer")),
                status @ ("failed" | "interrupted" | "cancelled") => {
                    let detail = s(&delivery, "error");
                    return Err(gateway(format!("OpenBot {status}: {}",
                        redact(if detail.is_empty() { "tanpa pesan" } else { &detail }, &token))));
                }
                _ => {}
            }
        }
        Err(HttpError(504, "OpenBot terlalu lama menjawab. Agent-nya mungkin masih kerja di OpenBot; cek di sana, lalu coba lagi.".into()))
    }

    /// Tanya satu otak, apa pun jenisnya. Mengembalikan teks polos, dan
    /// mencatat hasil nyatanya sebagai status koneksi.
    #[allow(clippy::too_many_arguments)]
    fn call_brain(
        &self, brain_id: &str, draft: Option<&V>, system: &str, messages: &[V],
        max_tokens: u32, timeout: Duration, cwd: &Path, images: &[ImagePayload],
        check_source: &str,
    ) -> Res<String> {
        let brain = self.require_brain(brain_id, draft)?;
        if !images.is_empty() && brain.kind == "openbot" {
            return Err(bad("OpenBot Local scripts hanya menerima teks, jadi gambarnya tidak dikirim."));
        }
        let outcome = if brain.kind == "cli" {
            call_cli_brain(&brain, system, messages, timeout, cwd, images)
        } else if brain.kind == "openbot" {
            self.call_openbot(&brain, system, messages, timeout)
        } else {
            call_http_brain(&brain, system, messages, max_tokens, timeout, images)
        };
        let answer = match outcome {
            Ok(answer) => answer,
            Err(error) => {
                // Status 0 = jaringan tidak sampai (dari fetch_json).
                let failure = if error.0 == 0 {
                    if error.1.to_lowercase().contains("timed out") || error.1.to_lowercase().contains("timeout") {
                        HttpError(504, format!("{} terlalu lama menjawab. Coba lagi sebentar ya.", brain.label))
                    } else {
                        gateway(format!("Tidak bisa menghubungi {}. Cek apakah ia jalan, internet, dan pengaturannya. {}",
                            brain.label, redact(&error.1, &brain.api_key)).trim().to_string())
                    }
                } else { error };
                self.record_brain_check(&brain, false, &failure.1, check_source);
                return Err(failure);
            }
        };
        let cleaned = answer.trim().to_string();
        if cleaned.is_empty() {
            let failure = gateway(format!("{} menjawab kosong. Cek pengaturannya lalu coba lagi.", brain.label));
            self.record_brain_check(&brain, false, &failure.1, check_source);
            return Err(failure);
        }
        self.record_brain_check(&brain, true,
            if check_source == "tes" { "Tes koneksi terakhir berhasil." } else { "Panggilan terakhir berhasil." },
            check_source);
        Ok(cleaned)
    }

    fn test_brain(&self, id: &str, draft: &V) -> Res<(String, V)> {
        let brain = self.require_brain(id, Some(draft))?;
        let outcome: Res<String> = (|| {
            if brain.kind == "cli" {
                let result = run_process(&brain.command, &["--version".into()], &self.root, "",
                    Duration::from_secs(30), &[]);
                if result.not_found {
                    return Err(bad(format!("{} tidak ketemu (perintah \"{}\"). Pasang CLI-nya dulu, atau isi path perintahnya.",
                        brain.label, brain.command)));
                }
                if result.timed_out {
                    return Err(HttpError(504, format!("{} terlalu lama menjawab --version. Cek CLI-nya di terminal lalu coba lagi.", brain.label)));
                }
                if result.code != Some(0) {
                    let detail = redact(if result.stderr.is_empty() { &result.stdout } else { &result.stderr }, "");
                    return Err(gateway(format!("{} ada, tapi --version berhenti dengan kode {}: {}",
                        brain.label, result.code.map(|c| c.to_string()).unwrap_or_else(|| "?".into()),
                        if detail.is_empty() { "tanpa pesan".into() } else { detail })));
                }
                let version = format!("{}{}", result.stdout, result.stderr);
                let version = version.trim().lines().next().unwrap_or("terpasang").to_string();
                Ok(format!("{} ketemu: {version}. Tes ini menjalankan --version; pastikan CLI-nya sudah login di terminal sebelum karyawan mulai kerja.", brain.label))
            } else if brain.kind == "openbot" {
                let (_, _, agent, _) = self.openbot_session(&brain)?;
                let name = s(&agent, "name");
                Ok(format!("OpenBot tersambung, agent \"{}\" siap menerima tugas.",
                    if name.is_empty() { s(&agent, "id") } else { name }))
            } else {
                self.call_brain(id, Some(draft),
                    "Kamu sedang dites oleh nexoffice. Balas sangat singkat.",
                    &[json!({"role":"user","content":"Balas hanya: OK"})],
                    128, Duration::from_secs(60), &self.root, &[], "tes")?;
                Ok(format!("{} tersambung dengan model {}.", brain.label, brain.model))
            }
        })();
        match outcome {
            Ok(message) => {
                let connection = self.record_brain_check(&brain, true, &message, "tes");
                Ok((message, connection))
            }
            Err(error) => {
                if brain.kind == "cli" || brain.kind == "openbot" {
                    self.record_brain_check(&brain, false, &error.1, "tes");
                }
                Err(error)
            }
        }
    }
}

/* ---------------- alat nexoffice + kartu izin ----------------
 * biasa:    baca file / lihat folder di folder kerja
 * berisiko: tulis file, jalankan perintah terminal
 * kritis:   hapus file, perintah merusak, keluar folder kerja, kirim
 *           data ke luar, install, push, mengeluarkan biaya
 * Kritis SELALU minta izin, apa pun modenya. Tidak ada saklarnya. */

struct ToolRequest { tool: String, args: V, reason: String, error: Option<String> }

fn parse_tool_request(text: &str) -> Option<ToolRequest> {
    let start = text.find("```nexoffice-tool")?;
    let rest = &text[start + "```nexoffice-tool".len()..];
    let end = rest.find("```")?;
    let body = rest[..end].trim();
    let parsed: V = match serde_json::from_str(body) {
        Ok(value) => value,
        Err(_) => return Some(ToolRequest { tool: String::new(), args: json!({}),
            reason: String::new(),
            error: Some("Blok nexoffice-tool bukan JSON valid. Kirim satu blok JSON persis seperti contoh.".into()) }),
    };
    if !parsed.is_object() || s(&parsed, "tool").trim().is_empty() {
        return Some(ToolRequest { tool: String::new(), args: json!({}), reason: String::new(),
            error: Some("Blok nexoffice-tool harus menyebut satu alat di field tool.".into()) });
    }
    Some(ToolRequest {
        tool: s(&parsed, "tool"),
        args: if parsed["args"].is_object() { parsed["args"].clone() } else { json!({}) },
        reason: cut(&s(&parsed, "reason"), 400),
        error: None,
    })
}

struct Action {
    level: String, critical_reason: String, title: String, detail: String,
    abs: Option<PathBuf>, content: String, run: Option<(String, Vec<String>)>,
}

impl App {
    fn resolve_work_path(&self, employee: &V, raw: &str) -> (PathBuf, bool, PathBuf) {
        let workspace = self.workspace_for(employee);
        let abs = resolve_path(&workspace, if raw.is_empty() { "." } else { raw });
        let inside = abs == workspace || abs.starts_with(&workspace);
        (abs, inside, workspace)
    }

    fn critical_command_reason(&self, employee: &V, command: &str, list: &[String]) -> &'static str {
        let base_full = Path::new(command).file_name()
            .map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
        let base = [".exe", ".cmd", ".bat", ".ps1"].iter()
            .fold(base_full.as_str(), |b, ext| b.strip_suffix(ext).unwrap_or(b)).to_string();
        let joined = format!("{base} {}", list.join(" ")).to_lowercase();
        let first = list.first().map(|f| f.to_lowercase()).unwrap_or_default();
        let is = |names: &[&str]| names.contains(&base.as_str());
        if is(&["rm","rmdir","del","erase","shred","dd","mkfs","format","diskpart","shutdown",
                "reboot","poweroff","halt","kill","killall","sudo","doas","chmod","chown",
                "takeown","icacls","reg","sfc","dism"]) {
            return "perintah terminal merusak atau mengubah sistem";
        }
        if is(&["bash","sh","zsh","fish","powershell","pwsh","cmd"]) {
            return "shell bebas bisa melakukan apa saja";
        }
        if is(&["node","python","python3","ruby","perl","php"])
            && list.iter().any(|a| ["-e", "-c", "--eval"].contains(&a.as_str())) {
            return "kode bebas dari terminal";
        }
        if is(&["curl","wget","ssh","scp","sftp","rsync","ftp","nc","ncat","telnet","gh"]) {
            return "menghubungi atau mengirim data ke luar";
        }
        if joined.contains("http://") || joined.contains("https://") {
            return "menghubungi alamat di luar komputer ini";
        }
        if is(&["apt","apt-get","dnf","yum","pacman","choco","winget","scoop"]) {
            return "install atau mengubah paket sistem";
        }
        if is(&["npm","pnpm","yarn","bun"])
            && ["install","i","add","dlx","create","publish","update","upgrade","remove","uninstall"]
                .contains(&first.as_str()) {
            return if first == "publish" { "menerbitkan paket ke luar" } else { "install atau mengubah paket" };
        }
        if is(&["pip","pip3","uv","cargo","gem","go","brew","composer"])
            && ["install","add","update","upgrade","publish","get","require"].contains(&first.as_str()) {
            return "install atau mengubah paket";
        }
        if base == "npx" || base == "bunx" { return "mengunduh dan menjalankan paket dari luar"; }
        if base == "git" && ["push","pull","fetch","clone","remote"].contains(&first.as_str()) {
            return if first == "push" { "push ke GitHub/remote" } else { "menghubungi remote git" };
        }
        if base == "git" && ["reset","clean","checkout","restore","rebase"].contains(&first.as_str())
            && (joined.contains("--hard") || joined.contains("-fd") || joined.contains("--force")
                || list.iter().any(|a| a == "-f")) {
            return "perintah git yang bisa menghapus pekerjaan";
        }
        if is(&["aws","gcloud","az","terraform","pulumi","kubectl","vercel","netlify","fly",
                "flyctl","railway","heroku","stripe"]) {
            return "layanan cloud/berbayar yang bisa mengeluarkan biaya";
        }
        if base == "docker" && ["push","run","rm","rmi","prune","system"].contains(&first.as_str()) {
            return "aksi docker yang mengubah atau mengirim sesuatu";
        }
        for item in list {
            if item.starts_with('-') { continue; }
            if Path::new(item).is_absolute() || item.split(['\\', '/']).any(|p| p == "..") {
                let (_, inside, _) = self.resolve_work_path(employee, item);
                if !inside { return "menyentuh path di luar folder kerja"; }
            }
        }
        ""
    }

    fn describe_action(&self, employee: &V, request: &ToolRequest) -> Result<Action, String> {
        let tool = request.tool.as_str();
        let args = &request.args;
        let base = |level: &str, critical: &str, title: &str, detail: String| Action {
            level: level.into(), critical_reason: critical.into(), title: title.into(),
            detail, abs: None, content: String::new(), run: None,
        };
        if tool == "run_command" {
            let mut command = s(args, "command").trim().to_string();
            let mut list: Vec<String> = arr(args, "args").iter()
                .map(|a| a.as_str().map(String::from).unwrap_or_else(|| a.to_string())).collect();
            if list.is_empty() && command.contains(char::is_whitespace) {
                let parts: Vec<String> = command.split_whitespace().map(String::from).collect();
                command = parts.first().cloned().unwrap_or_default();
                list = parts.into_iter().skip(1).collect();
            }
            if command.is_empty() { return Err("Perintahnya kosong.".into()); }
            let critical = self.critical_command_reason(employee, &command, &list);
            let mut action = base(if critical.is_empty() { "berisiko" } else { "kritis" }, critical,
                "Jalankan perintah terminal",
                format!("$ {}\n\nDi folder: {}",
                    std::iter::once(command.clone()).chain(list.clone()).collect::<Vec<_>>().join(" "),
                    self.workspace_for(employee).display()));
            action.run = Some((command, list));
            return Ok(action);
        }
        let raw_path = {
            let own = s(args, "path");
            if own.trim().is_empty() && tool == "list_files" { ".".to_string() } else { own.trim().to_string() }
        };
        if raw_path.is_empty() { return Err("Path-nya kosong.".into()); }
        let (abs, inside, _) = self.resolve_work_path(employee, &raw_path);
        let shown = abs.display().to_string();
        let name = abs.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
        let sensitive = name == ".env" || name.starts_with(".env.") || name == "config.json"
            || name.ends_with(".pem") || name.ends_with(".key") || name.starts_with("id_rsa");
        if tool == "delete_file" {
            let mut action = base("kritis", "menghapus file", "Hapus file", shown);
            action.abs = Some(abs);
            return Ok(action);
        }
        if tool == "write_file" {
            let content = args["content"].as_str().unwrap_or("").to_string();
            if content.chars().count() > 60_000 {
                return Err("Isi file terlalu besar untuk satu aksi (maksimal 60.000 karakter).".into());
            }
            let critical = if !inside { "menulis di luar folder kerja" }
                else if sensitive { "menulis file kunci/rahasia" } else { "" };
            let mut action = base(if critical.is_empty() { "berisiko" } else { "kritis" }, critical,
                "Tulis file",
                format!("{shown}\n\nIsi lengkap ({} karakter):\n{content}", content.chars().count()));
            action.abs = Some(abs);
            action.content = content;
            return Ok(action);
        }
        let critical = if !inside { "keluar dari folder kerja" }
            else if sensitive && tool == "read_file" { "membaca file kunci/rahasia" } else { "" };
        let mut action = base(if critical.is_empty() { "biasa" } else { "kritis" }, critical,
            if tool == "read_file" { "Baca file" } else { "Lihat isi folder" }, shown);
        action.abs = Some(abs);
        Ok(action)
    }

    fn needs_approval(&self, employee: &V, level: &str) -> bool {
        if level == "kritis" { return true; }
        let own = s(employee, "permissionMode");
        let mode = if PERMISSION_MODES.contains(&own.as_str()) { own }
            else { s(&self.config(), "permissionMode") };
        match mode.as_str() {
            "tanya-semua" => true,
            "tanya-berbahaya" => level == "berisiko",
            _ => false,
        }
    }

    /// Parkir karyawan di kartu izin sampai pemilik menjawab.
    fn request_approval(&self, task_id: i64, employee: &V, request: &ToolRequest, action: &Action) -> (bool, String) {
        let id = uuid();
        let (tx, rx) = mpsc::channel();
        self.approvals.lock().expect("izin").insert(id.clone(), Approval {
            card: json!({"id": id, "taskId": task_id, "npcId": employee["id"],
                "employeeName": employee["name"], "tool": request.tool, "title": action.title,
                "detail": action.detail, "reason": request.reason, "level": action.level,
                "criticalReason": action.critical_reason, "createdAt": now_iso()}),
            answer: tx,
        });
        match rx.recv_timeout(APPROVAL_TIMEOUT) {
            Ok(approved) => (approved, String::new()),
            Err(_) => {
                self.approvals.lock().expect("izin").remove(&id);
                (false, "Tidak ada jawaban dalam 30 menit, jadi aksi ini tidak dijalankan.".into())
            }
        }
    }

    fn execute_tool(&self, employee: &V, request: &ToolRequest, action: &Action) -> Result<String, String> {
        let abs = action.abs.clone().unwrap_or_default();
        match request.tool.as_str() {
            "list_files" => {
                let entries = std::fs::read_dir(&abs).map_err(|e| e.to_string())?;
                let lines: Vec<String> = entries.filter_map(|e| e.ok()).take(200).map(|entry| {
                    let name = entry.file_name().to_string_lossy().into_owned();
                    if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) { format!("{name}/") } else { name }
                }).collect();
                Ok(if lines.is_empty() { "(folder kosong)".into() } else { lines.join("\n") })
            }
            "read_file" => {
                let text = std::fs::read_to_string(&abs).map_err(|e| e.to_string())?;
                let count = text.chars().count();
                Ok(if count > 60_000 {
                    format!("{}\n…(dipotong, file {count} karakter)", cut(&text, 60_000))
                } else { text })
            }
            "write_file" => {
                if let Some(parent) = abs.parent() { let _ = std::fs::create_dir_all(parent); }
                std::fs::write(&abs, &action.content).map_err(|e| e.to_string())?;
                Ok(format!("Tersimpan: {} ({} karakter)", abs.display(), action.content.chars().count()))
            }
            "delete_file" => {
                if !abs.is_file() {
                    return Err("Yang bisa dihapus lewat alat ini hanya satu file, bukan folder.".into());
                }
                std::fs::remove_file(&abs).map_err(|e| e.to_string())?;
                Ok(format!("Terhapus: {}", abs.display()))
            }
            _ => {
                let (command, list) = action.run.clone().unwrap_or_default();
                let result = run_process(&command, &list, &self.workspace_for(employee), "",
                    Duration::from_secs(120), &[]);
                if !result.error.is_empty() {
                    return Err(format!("Perintah tidak bisa dijalankan: {}", result.error));
                }
                if result.timed_out { return Err("Perintah berhenti karena lebih dari 2 menit.".into()); }
                let mut parts = vec![format!("Kode keluar: {}", result.code.map(|c| c.to_string()).unwrap_or_else(|| "?".into()))];
                if !result.stdout.trim().is_empty() {
                    parts.push(format!("stdout:\n{}", cut(result.stdout.trim(), 20_000)));
                }
                if !result.stderr.trim().is_empty() {
                    parts.push(format!("stderr:\n{}", cut(result.stderr.trim(), 10_000)));
                }
                Ok(parts.join("\n\n"))
            }
        }
    }
}

/* ---------------- skill & MCP ----------------
 * Alat MCP hanya terlihat karyawan yang dipasangi — langsung atau lewat
 * skill — dan server menolak yang tidak dipasangkan. Yang dinyatakan
 * hanya membaca adalah biasa, yang tidak merusak berisiko, sisanya kritis. */

impl App {
    fn all_skills(&self) -> Vec<V> {
        let mut skills = example_skills();
        skills.extend(arr(&self.data(), "skills"));
        skills
    }
    fn skills_for(&self, employee: &V) -> Vec<V> {
        let wanted: HashSet<String> = str_list(employee, "skillIds").into_iter().collect();
        self.all_skills().into_iter().filter(|sk| wanted.contains(&s(sk, "id"))).collect()
    }
    fn mcp_catalog_tools(&self) -> Vec<V> {
        arr(&self.config(), "mcpServers").iter().flat_map(|server| {
            arr(server, "tools").into_iter().map(|tool| {
                let (level, reason) = classify_mcp_tool(&tool);
                json!({"key": format!("mcp:{}:{}", s(server, "id"), s(&tool, "name")),
                    "serverId": server["id"], "serverName": server["name"],
                    "name": tool["name"], "description": s(&tool, "description"),
                    "inputSchema": if tool["inputSchema"].is_object() { tool["inputSchema"].clone() } else { json!({"type":"object"}) },
                    "annotations": if tool["annotations"].is_object() { tool["annotations"].clone() } else { json!({}) },
                    "level": level, "criticalReason": reason})
            }).collect::<Vec<_>>()
        }).collect()
    }
    fn mcp_tools_for(&self, employee: &V) -> Vec<V> {
        let mut wanted: HashSet<String> = str_list(employee, "mcpTools").into_iter().collect();
        for skill in self.skills_for(employee) { wanted.extend(str_list(&skill, "tools")); }
        self.mcp_catalog_tools().into_iter().filter(|t| wanted.contains(&s(t, "key"))).collect()
    }
    fn validate_skill(&self, raw: &V) -> Res<V> {
        if !raw.is_object() { return Err(bad("Skill tidak valid.")); }
        let mut allowed: HashSet<String> = TOOL_NAMES.iter().map(|t| t.to_string()).collect();
        allowed.extend(self.mcp_catalog_tools().iter().map(|t| s(t, "key")));
        Ok(json!({
            "name": clean_string(raw.get("name"), "Nama skill", 1, 60)?,
            "description": clean_opt(raw, "description", "Keterangan skill", 300)?,
            "instructions": clean_string(raw.get("instructions"), "Instruksi skill", 3, 6000)?,
            "tools": clean_id_list(raw.get("tools"), &allowed),
        }))
    }
    fn validate_employee(&self, raw: &V) -> Res<V> {
        if !raw.is_object() { return Err(bad("Data karyawan tidak valid.")); }
        let character = &raw["character"];
        if !character.is_object() { return Err(bad("Karakternya belum dipilih.")); }
        let clean_character = match s(character, "type").as_str() {
            "library" => {
                if !LIBRARY_IDS.contains(&s(character, "id").as_str()) {
                    return Err(bad("Karakter pustaka tidak dikenal."));
                }
                json!({"type": "library", "id": character["id"]})
            }
            "upload" => json!({"type": "upload",
                "imageDataUrl": image_data_url(character.get("imageDataUrl"), "Gambar karakter")?}),
            _ => return Err(bad("Pilih karakter dari pustaka atau upload gambar sendiri.")),
        };
        let harness_id = raw.get("harnessId").cloned().unwrap_or(V::Null);
        if !harness_id.is_null() && brain_def(harness_id.as_str().unwrap_or("")).is_none() {
            return Err(bad("Harness karyawan tidak dikenal."));
        }
        let permission = raw.get("permissionMode").cloned().unwrap_or(V::Null);
        if !permission.is_null() && !PERMISSION_MODES.contains(&permission.as_str().unwrap_or("")) {
            return Err(bad("Mode izin karyawan tidak dikenal."));
        }
        let mut capability = json!({});
        for key in ["image", "file", "voice"] {
            let value = raw["capabilityOverride"].get(key).cloned().unwrap_or(V::Null);
            if !value.is_null() && !value.is_boolean() {
                return Err(bad("Koreksi kemampuan model tidak dikenal."));
            }
            set(&mut capability, key, value);
        }
        let role = clean_opt(raw, "role", "Jabatan", 60)?;
        Ok(json!({
            "name": clean_string(raw.get("name"), "Nama karyawan", 1, 40)?,
            "role": if role.is_empty() { "Karyawan".to_string() } else { role },
            "jobdesk": clean_string(raw.get("jobdesk"), "Jobdesk", 3, 2000)?,
            "character": clean_character,
            // null = ikuti harness utama / izin kantor.
            "harnessId": harness_id, "permissionMode": permission,
            "memory": clean_opt(raw, "memory", "Memori karyawan", MAX_MEMORY)?,
            "workspace": clean_opt(raw, "workspace", "Folder kerja", 500)?,
            "skillIds": clean_id_list(raw.get("skillIds"),
                &self.all_skills().iter().map(|sk| s(sk, "id")).collect()),
            "mcpTools": clean_id_list(raw.get("mcpTools"),
                &self.mcp_catalog_tools().iter().map(|t| s(t, "key")).collect()),
            "capabilityOverride": capability,
        }))
    }
}

/// Kenapa alat MCP biasa, berisiko, atau kritis. Tidak dikenal = kritis.
fn classify_mcp_tool(tool: &V) -> (&'static str, String) {
    let annotations = &tool["annotations"];
    let mut spaced = String::new();
    let name = s(tool, "name");
    let mut previous = ' ';
    for c in name.chars() {
        if (previous.is_ascii_lowercase() || previous.is_ascii_digit()) && c.is_ascii_uppercase() {
            spaced.push(' ');
        }
        spaced.push(c);
        previous = c;
    }
    let tokens: Vec<String> = spaced.to_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric()).filter(|t| !t.is_empty())
        .map(String::from).collect();
    let first = tokens.first().cloned().unwrap_or_default();
    let categories: &[(&str, &[&str])] = &[
        ("menghapus atau merusak", &["delete","remove","destroy","drop","purge","erase","hapus","uninstall","terminate","kill","wipe"]),
        ("mengirim atau menerbitkan ke luar", &["send","email","publish","post","push","deploy","upload","share","invite","kirim","terbit","unggah","bagikan"]),
        ("mengeluarkan biaya atau memindah uang", &["pay","payment","purchase","buy","checkout","transfer","bayar","beli"]),
        ("menjalankan kode, perintah, atau install", &["install","exec","execute","shell","terminal","command","run"]),
    ];
    let hard = ["delete","destroy","purge","hapus","uninstall","deploy","publish","payment","checkout","wipe"];
    for (reason, words) in categories {
        if words.contains(&first.as_str())
            || tokens.iter().any(|t| hard.contains(&t.as_str()) && words.contains(&t.as_str())) {
            return ("kritis", format!("alat MCP ini {reason}"));
        }
    }
    if annotations["destructiveHint"] == json!(true) {
        return ("kritis", "server MCP menandai alat ini merusak".into());
    }
    if annotations["readOnlyHint"] == json!(true) { return ("biasa", String::new()); }
    if annotations["destructiveHint"] == json!(false) { return ("berisiko", String::new()); }
    ("kritis", "server MCP tidak menyatakan alat ini hanya membaca atau tidak merusak".into())
}

fn clean_string_map(value: Option<&V>, field: &str) -> Res<V> {
    let Some(map) = value.and_then(|v| v.as_object()) else { return Ok(json!({})); };
    if map.len() > 40 { return Err(bad(format!("{field} terlalu banyak. Maksimal 40 baris."))); }
    let mut cleaned = Map::new();
    for (raw_key, raw_value) in map {
        let key = raw_key.trim().to_string();
        let ok = (1..=120).contains(&key.len())
            && key.chars().all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c));
        if !ok { return Err(bad(format!("{field} \"{key}\" tidak valid."))); }
        let Some(text) = raw_value.as_str().filter(|t| t.chars().count() <= 2000) else {
            return Err(bad(format!("{field} {key} harus teks maksimal 2.000 karakter.")));
        };
        cleaned.insert(key, json!(text));
    }
    Ok(V::Object(cleaned))
}

fn validate_mcp_server(raw: &V) -> Res<V> {
    if !raw.is_object() { return Err(bad("Server MCP tidak valid.")); }
    let transport = choice(raw.get("transport"), &["stdio", "http"], "Jenis server MCP")?;
    let mut base = json!({"name": clean_string(raw.get("name"), "Nama server MCP", 1, 60)?,
        "transport": transport, "command": "", "args": [], "env": {}, "url": "",
        "token": "", "headers": {}});
    if transport == "stdio" {
        set(&mut base, "command", json!(clean_string(raw.get("command"), "Perintah server MCP", 1, 500)?));
        let args = arr(raw, "args");
        if args.len() > 40 || args.iter().any(|a| a.as_str().map(|t| t.chars().count() > 1000).unwrap_or(true)) {
            return Err(bad("Argumen server MCP maksimal 40 baris, tiap baris maksimal 1.000 karakter."));
        }
        set(&mut base, "args", json!(args));
        set(&mut base, "env", clean_string_map(raw.get("env"), "Environment variable MCP")?);
        return Ok(base);
    }
    let url = validate_base_url(&s(raw, "url"), "")?;
    if url.is_empty() { return Err(bad("URL server MCP belum diisi.")); }
    let token = s(raw, "token").trim().to_string();
    if token.len() > 2000 { return Err(bad("Token MCP terlalu panjang.")); }
    set(&mut base, "url", json!(url));
    set(&mut base, "token", json!(token));
    set(&mut base, "headers", clean_string_map(raw.get("headers"), "Header MCP")?);
    Ok(base)
}

impl App {
    /// Yang boleh dilihat browser dari server MCP: tidak pernah nilai rahasia.
    fn mcp_server_view(&self, server: &V) -> V {
        let url = s(server, "url");
        let shown = url.split('?').next().unwrap_or("").to_string();
        let keys = |key: &str| server[key].as_object()
            .map(|m| m.keys().cloned().collect::<Vec<_>>()).unwrap_or_default();
        json!({
            "id": server["id"],
            "presetId": server["presetId"].as_str().unwrap_or(""),
            "name": server["name"], "transport": server["transport"],
            "command": if s(server, "transport") == "stdio" { s(server, "command") } else { String::new() },
            // Argumen bisa membawa kunci; yang ditampilkan cuma jumlahnya.
            "argsCount": arr(server, "args").len(),
            "envKeys": keys("env"), "url": if url.is_empty() { String::new() } else { shown },
            "hasToken": !s(server, "token").is_empty(), "headerKeys": keys("headers"),
            "tools": self.mcp_catalog_tools().into_iter()
                .filter(|t| s(t, "serverId") == s(server, "id")).collect::<Vec<_>>(),
            "lastError": s(server, "lastError"),
            "createdAt": s(server, "createdAt"), "updatedAt": s(server, "updatedAt"),
        })
    }
}

fn mcp_secrets(server: &V) -> Vec<String> {
    let mut secrets = vec![s(server, "token")];
    for key in ["env", "headers"] {
        if let Some(map) = server[key].as_object() {
            secrets.extend(map.values().filter_map(|v| v.as_str().map(String::from)));
        }
    }
    secrets.into_iter().filter(|v| v.len() >= 4).collect()
}
fn mcp_error_text(error: &V) -> String {
    let message = s(error, "message");
    if message.is_empty() { "server MCP mengembalikan error tanpa pesan".into() } else { message }
}
fn mcp_initialize() -> V {
    json!({"protocolVersion": MCP_PROTOCOL_VERSION, "capabilities": {},
        "clientInfo": {"name": "nexoffice", "version": VERSION}})
}

/// Satu sesi MCP: initialize, kerjakan, tutup. Server hanya dijalankan
/// saat kantor membutuhkannya, jadi MCP rusak tidak menghalangi kantor.
struct McpSession {
    request: Box<dyn FnMut(&str, V, Duration) -> Result<V, String> + Send>,
    child: Option<std::process::Child>,
}
impl Drop for McpSession {
    fn drop(&mut self) {
        if let Some(child) = &mut self.child { let _ = child.kill(); let _ = child.wait(); }
    }
}
impl McpSession {
    fn request(&mut self, method: &str, params: V, timeout: Duration) -> Result<V, String> {
        (self.request)(method, params, timeout)
    }
}

impl App {
    fn mcp_session(&self, server: &V) -> Result<McpSession, String> {
        if s(server, "transport") == "http" { return self.mcp_http_session(server); }
        let command = s(server, "command");
        let args = str_list(server, "args");
        let mut cmd = if cfg!(windows) {
            let mut c = Command::new("cmd");
            c.arg("/C").arg(&command).args(&args);
            c
        } else {
            let mut c = Command::new(&command);
            c.args(&args);
            c
        };
        cmd.current_dir(&self.data_dir)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        if let Some(env) = server["env"].as_object() {
            for (key, value) in env { if let Some(v) = value.as_str() { cmd.env(key, v); } }
        }
        let mut child = cmd.spawn().map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                format!("perintah \"{command}\" tidak ketemu di komputer ini")
            } else { e.to_string() }
        })?;
        let mut stdin = child.stdin.take().ok_or("stdin MCP tidak ada")?;
        let stdout = child.stdout.take().ok_or("stdout MCP tidak ada")?;
        let stderr_text = Arc::new(Mutex::new(String::new()));
        if let Some(mut stderr) = child.stderr.take() {
            let shared = stderr_text.clone();
            std::thread::spawn(move || {
                let mut text = String::new();
                let _ = stderr.read_to_string(&mut text);
                *shared.lock().expect("stderr") = cut(&text.chars().rev().take(4000).collect::<String>()
                    .chars().rev().collect::<String>(), 4000);
            });
        }
        let (tx, rx) = mpsc::channel::<V>();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if line.trim().is_empty() { continue; }
                // Log server yang nyasar ke stdout bukan jawaban MCP.
                if let Ok(message) = serde_json::from_str::<V>(line.trim()) {
                    if tx.send(message).is_err() { break; }
                }
            }
        });
        let mut next_id = 1i64;
        let request = move |method: &str, params: V, timeout: Duration| -> Result<V, String> {
            let id = next_id;
            next_id += 1;
            let send = |stdin: &mut std::process::ChildStdin, payload: &V| {
                let _ = writeln!(stdin, "{payload}");
                let _ = stdin.flush();
            };
            if method == "__initialized__" {
                send(&mut stdin, &json!({"jsonrpc":"2.0","method":"notifications/initialized"}));
                return Ok(json!({}));
            }
            send(&mut stdin, &json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}));
            let deadline = Instant::now() + timeout;
            loop {
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return Err(format!("server MCP tidak menjawab {method} dalam {} detik", timeout.as_secs()));
                }
                match rx.recv_timeout(left) {
                    Ok(message) => {
                        if message["id"].as_i64() == Some(id) && message.get("method").is_none() {
                            if !message["error"].is_null() { return Err(mcp_error_text(&message["error"])); }
                            return Ok(if message["result"].is_null() { json!({}) } else { message["result"].clone() });
                        }
                        if message.get("method").is_some() && !message["id"].is_null() {
                            // Permintaan dari server: ping dijawab, sisanya tidak didukung.
                            let reply = if s(&message, "method") == "ping" {
                                json!({"jsonrpc":"2.0","id":message["id"],"result":{}})
                            } else {
                                json!({"jsonrpc":"2.0","id":message["id"],
                                    "error":{"code":-32601,"message":"nexoffice tidak mendukung permintaan ini."}})
                            };
                            send(&mut stdin, &reply);
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        return Err(format!("server MCP tidak menjawab {method} dalam {} detik", timeout.as_secs()));
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => {
                        let stderr = stderr_text.lock().expect("stderr").trim().to_string();
                        let tail: Vec<&str> = stderr.lines().rev().take(3).collect();
                        return Err(format!("server MCP berhenti{}",
                            if tail.is_empty() { String::new() }
                            else { format!(": {}", tail.into_iter().rev().collect::<Vec<_>>().join(" ")) }));
                    }
                }
            }
        };
        let mut session = McpSession { request: Box::new(request), child: Some(child) };
        session.request("initialize", mcp_initialize(), Duration::from_secs(30))?;
        let _ = session.request("__initialized__", json!({}), Duration::from_secs(5));
        Ok(session)
    }

    fn mcp_http_session(&self, server: &V) -> Result<McpSession, String> {
        let url = s(server, "url");
        let token = s(server, "token");
        let extra: Vec<(String, String)> = server["headers"].as_object()
            .map(|m| m.iter().filter_map(|(k, v)| v.as_str().map(|v| (k.clone(), v.to_string()))).collect())
            .unwrap_or_default();
        let mut session_id = String::new();
        let mut next_id = 1i64;
        let post = move |payload: &V, timeout: Duration,
                             session_id: &mut String| -> Result<String, String> {
            let mut headers = vec![
                ("Content-Type".to_string(), "application/json".to_string()),
                ("Accept".to_string(), "application/json, text/event-stream".to_string()),
                ("MCP-Protocol-Version".to_string(), MCP_PROTOCOL_VERSION.to_string()),
            ];
            headers.extend(extra.iter().cloned());
            if !token.is_empty() { headers.push(("Authorization".into(), format!("Bearer {token}"))); }
            if !session_id.is_empty() { headers.push(("Mcp-Session-Id".into(), session_id.clone())); }
            match http_send(&url, "POST", &headers, Some(&payload.to_string()), timeout) {
                Ok(reply) if reply.status >= 400 => {
                    Err(format!("server MCP HTTP menolak ({}){}", reply.status,
                        if reply.body.trim().is_empty() { String::new() }
                        else { format!(": {}", cut(reply.body.trim(), 400)) }))
                }
                Ok(reply) => {
                    if let Some(id) = reply.header("mcp-session-id") { *session_id = id.to_string(); }
                    Ok(reply.body)
                }
                Err(error) => Err(if error.to_lowercase().contains("timed out") {
                    "server MCP HTTP terlalu lama menjawab".into()
                } else { error }),
            }
        };
        let request = move |method: &str, params: V, timeout: Duration| -> Result<V, String> {
            if method == "__initialized__" {
                let _ = post(&json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
                    Duration::from_secs(30), &mut session_id);
                return Ok(json!({}));
            }
            let id = next_id;
            next_id += 1;
            let text = post(&json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}),
                timeout, &mut session_id)?;
            let message = mcp_message_for(&text, id)
                .ok_or_else(|| format!("server MCP HTTP tidak mengembalikan jawaban untuk {method}"))?;
            if !message["error"].is_null() { return Err(mcp_error_text(&message["error"])); }
            Ok(if message["result"].is_null() { json!({}) } else { message["result"].clone() })
        };
        let mut session = McpSession { request: Box::new(request), child: None };
        session.request("initialize", mcp_initialize(), Duration::from_secs(30))?;
        let _ = session.request("__initialized__", json!({}), Duration::from_secs(30));
        Ok(session)
    }

    fn discover_mcp_tools(&self, server: &V) -> Result<Vec<V>, String> {
        let mut session = self.mcp_session(server)?;
        let mut tools: Vec<V> = Vec::new();
        let mut cursor = String::new();
        for _ in 0..10 {
            let result = session.request("tools/list",
                if cursor.is_empty() { json!({}) } else { json!({"cursor": cursor}) },
                Duration::from_secs(30))?;
            for raw in arr(&result, "tools") {
                if let Some(tool) = clean_mcp_tool(&raw) {
                    if !tools.iter().any(|t| s(t, "name") == s(&tool, "name")) { tools.push(tool); }
                }
            }
            cursor = s(&result, "nextCursor");
            if cursor.is_empty() || tools.len() >= 200 { break; }
        }
        tools.truncate(200);
        Ok(tools)
    }

    /// Tanya alatnya lagi; kegagalan mempertahankan daftar lama.
    fn refresh_mcp_server(&self, id: &str) -> Res<V> {
        let server = arr(&self.config(), "mcpServers").into_iter()
            .find(|c| s(c, "id") == id).ok_or_else(|| not_found("Server MCP-nya tidak ketemu."))?;
        match self.discover_mcp_tools(&server) {
            Ok(tools) => {
                self.mutate_config(|config| {
                    if let Some(saved) = arr_mut(config, "mcpServers").iter_mut().find(|c| s(c, "id") == id) {
                        set(saved, "tools", json!(tools));
                        set(saved, "lastError", json!(""));
                        set(saved, "updatedAt", json!(now_iso()));
                    }
                });
            }
            Err(error) => {
                let message = cut(&redact_secrets(&error, &mcp_secrets(&server)), 600);
                self.mutate_config(|config| {
                    if let Some(saved) = arr_mut(config, "mcpServers").iter_mut().find(|c| s(c, "id") == id) {
                        set(saved, "lastError", json!(message.clone()));
                    }
                });
                return Err(gateway(format!("Server MCP \"{}\" belum bisa dihubungi: {message}", s(&server, "name"))));
            }
        }
        arr(&self.config(), "mcpServers").into_iter().find(|c| s(c, "id") == id)
            .ok_or_else(|| not_found("Server MCP-nya tidak ketemu."))
    }

    fn call_mcp_tool(&self, tool: &V, args: &V) -> Result<String, String> {
        let server = arr(&self.config(), "mcpServers").into_iter()
            .find(|c| s(c, "id") == s(tool, "serverId"))
            .ok_or("Server MCP-nya sudah dihapus dari kantor.".to_string())?;
        let outcome = (|| -> Result<String, String> {
            let mut session = self.mcp_session(&server)?;
            let result = session.request("tools/call",
                json!({"name": tool["name"], "arguments": args}), Duration::from_secs(120))?;
            let text = mcp_result_text(&result);
            if result["isError"] == json!(true) {
                return Err(if text.is_empty() { "alat MCP mengembalikan error tanpa pesan".into() } else { text });
            }
            Ok(if text.is_empty() { "(alat MCP selesai tanpa mengembalikan teks)".into() } else { text })
        })();
        outcome.map_err(|e| cut(&redact_secrets(&e, &mcp_secrets(&server)), 1000))
    }
}

fn mcp_message_for(text: &str, id: i64) -> Option<V> {
    let trimmed = text.trim();
    if trimmed.is_empty() { return None; }
    if let Ok(parsed) = serde_json::from_str::<V>(trimmed) {
        let items = parsed.as_array().cloned().unwrap_or_else(|| vec![parsed]);
        return items.into_iter().find(|item| item["id"].as_i64() == Some(id));
    }
    for line in trimmed.lines() {
        if let Some(data) = line.strip_prefix("data:") {
            if let Ok(parsed) = serde_json::from_str::<V>(data.trim()) {
                if parsed["id"].as_i64() == Some(id) { return Some(parsed); }
            }
        }
    }
    None
}

fn clean_mcp_tool(raw: &V) -> Option<V> {
    if !raw.is_object() || s(raw, "name").trim().is_empty() { return None; }
    let mut annotations = Map::new();
    for hint in ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] {
        if let Some(value) = raw["annotations"][hint].as_bool() {
            annotations.insert(hint.into(), json!(value));
        }
    }
    let schema = if raw["inputSchema"].is_object() && raw["inputSchema"].to_string().len() <= 12_000 {
        raw["inputSchema"].clone()
    } else { json!({"type": "object"}) };
    Some(json!({"name": cut(s(raw, "name").trim(), 128),
        "description": cut(&s(raw, "description"), 2000),
        "inputSchema": schema, "annotations": annotations}))
}

fn mcp_result_text(result: &V) -> String {
    let mut parts = Vec::new();
    for item in arr(result, "content") {
        match s(&item, "type").as_str() {
            "text" => parts.push(s(&item, "text")),
            "image" => parts.push(format!("[gambar dari alat MCP: {}, tidak ditampilkan sebagai teks]",
                { let m = s(&item, "mimeType"); if m.is_empty() { "image".into() } else { m } })),
            "audio" => parts.push(format!("[audio dari alat MCP: {}, tidak ditampilkan sebagai teks]",
                { let m = s(&item, "mimeType"); if m.is_empty() { "audio".into() } else { m } })),
            "resource" => {
                let text = s(&item["resource"], "text");
                parts.push(if text.is_empty() {
                    let uri = s(&item["resource"], "uri");
                    if uri.is_empty() { "[resource MCP]".into() } else { uri }
                } else { text });
            }
            "resource_link" => parts.push(format!("{}: {}",
                { let n = s(&item, "name"); if n.is_empty() { "Resource".into() } else { n } },
                s(&item, "uri")).trim().to_string()),
            _ => {}
        }
    }
    if !result["structuredContent"].is_null() {
        parts.push(serde_json::to_string_pretty(&result["structuredContent"]).unwrap_or_default());
    }
    cut(&parts.into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join("\n\n"), 60_000)
}

fn describe_mcp_action(tool: &V, request: &ToolRequest) -> Result<Action, String> {
    let args_json = serde_json::to_string_pretty(&request.args).unwrap_or_default();
    if args_json.len() > 20_000 {
        return Err("Argumen alat MCP terlalu besar untuk satu aksi (maksimal 20.000 karakter).".into());
    }
    let description = s(tool, "description");
    Ok(Action {
        level: s(tool, "level"), critical_reason: s(tool, "criticalReason"),
        title: format!("Alat MCP {}", s(tool, "name")),
        detail: [
            format!("Server: {} ({})", s(tool, "serverName"), s(tool, "serverId")),
            format!("Alat: {}", s(tool, "name")),
            if description.is_empty() { String::new() } else { format!("\n{description}") },
            format!("\nArgumen lengkap:\n{args_json}"),
        ].into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join("\n"),
        abs: None, content: String::new(), run: None,
    })
}

/* ---------------- prompt karyawan, memori ---------------- */

impl App {
    fn team_summary(&self) -> String {
        let employees = self.employees();
        if employees.is_empty() { return "Belum ada karyawan lain.".into(); }
        employees.iter().map(|e| format!("- {} ({}, otak: {}): {}",
            s(e, "name"), s(e, "role"),
            brain_def(&self.brain_id_for(e)).map(|d| d.label).unwrap_or("?"),
            s(e, "jobdesk"))).collect::<Vec<_>>().join("\n")
    }

    fn employee_system(&self, employee: &V, player_name: &str) -> String {
        let skills = self.skills_for(employee);
        let office_memory = s(&self.data(), "officeMemory");
        let mut memory = Vec::new();
        if !office_memory.trim().is_empty() {
            memory.push(format!("Memori kantor bersama (ditulis dan bisa diedit pemilik kantor):\n{}", office_memory.trim()));
        }
        if !s(employee, "memory").trim().is_empty() {
            memory.push(format!("Memorimu sendiri, {} (bisa dilihat dan diedit pemilik kantor):\n{}",
                s(employee, "name"), s(employee, "memory").trim()));
        }
        let mut lines = vec![
            format!("Kamu adalah {}, {}, di kantor harness lokal milik {player_name}. Otakmu: {}. Folder kerjamu: {}",
                s(employee, "name"), s(employee, "role"),
                brain_def(&self.brain_id_for(employee)).map(|d| d.label).unwrap_or("?"),
                self.workspace_for(employee).display()),
            "Jobdesk yang ditulis pemilik kantor untukmu:".into(),
            s(employee, "jobdesk"),
        ];
        if !skills.is_empty() {
            lines.push("Skill yang dipasangkan pemilik kantor ke kamu. Ikuti instruksinya saat relevan dengan pekerjaanmu:".into());
            lines.extend(skills.iter().map(|sk| format!("\nSkill \"{}\":\n{}", s(sk, "name"), s(sk, "instructions"))));
        }
        lines.push("Tim kantor saat ini:".into());
        lines.push(self.team_summary());
        if !memory.is_empty() { lines.push(format!("\n{}", memory.join("\n"))); }
        lines.extend([
            "Batas yang harus jujur:".into(),
            "- Aksi file, terminal, dan alat MCP hanya lewat alat nexoffice saat mengerjakan tugas, dan pemilik kantor bisa diminta izin dulu. Aksi kritis selalu minta izin, termasuk di sub-tugas delegasi.".into(),
            "- Kamu hanya bisa memakai alat MCP yang dipasangkan ke kamu. Jangan mengaku sudah membaca file, membuka internet, mengirim pesan, atau mengubah aplikasi lain kalau alat nexoffice tidak benar-benar mengembalikan hasil itu.".into(),
            "- Kalau pekerjaan butuh data terkini atau akses yang tidak ada, katakan batasnya dan minta bahan yang diperlukan. Jangan mengarang fakta, angka, sumber, atau URL.".into(),
            "- Tetap pada jobdesk-mu. Saat mengerjakan tugas, bagian yang jelas jobdesk rekan lain boleh kamu delegasikan sesuai batas di instruksi alat; di luar tugas, sebutkan siapa yang cocok untuk sisanya.".into(),
        ]);
        lines.into_iter().filter(|l| !l.is_empty()).collect::<Vec<_>>().join("\n")
    }

    /// Alat yang bisa dilihat satu karyawan pada satu tugas.
    fn tool_instructions(&self, employee: &V, task: &V) -> String {
        let mcp = self.mcp_tools_for(employee);
        let employees = self.employees();
        let chain = { let c = str_list(task, "chain");
            if c.is_empty() { vec![s(employee, "id")] } else { c } };
        let name_of = |id: &str| employees.iter().find(|e| s(e, "id") == id)
            .map(|e| s(e, "name")).unwrap_or_else(|| "Karyawan lama".into());
        let colleagues: Vec<&V> = employees.iter().filter(|e| !chain.contains(&s(e, "id"))).collect();
        let depth = i64_of(task, "depth").unwrap_or(0);
        let mut lines: Vec<String> = [
            "Alat nexoffice yang bisa kamu pakai untuk tugas ini:",
            "- list_files {\"path\":\".\"} — lihat isi folder kerja",
            "- read_file {\"path\":\"catatan.md\"} — baca satu file teks",
            "- write_file {\"path\":\"hasil.md\",\"content\":\"...\"} — tulis satu file",
            "- delete_file {\"path\":\"lama.md\"} — hapus satu file",
            "- run_command {\"command\":\"node\",\"args\":[\"--version\"]} — satu perintah terminal tanpa shell, di folder kerjamu",
        ].iter().map(|l| l.to_string()).collect();
        if !mcp.is_empty() {
            lines.push(String::new());
            lines.push("Alat MCP yang dipasangkan ke kamu (pakai nama lengkapnya persis):".into());
            for tool in &mcp {
                let description = s(tool, "description");
                lines.push(format!("- {} — [{}] {}", s(tool, "key"), s(tool, "serverName"),
                    if description.is_empty() { s(tool, "name") } else { description }));
                lines.push(format!("  Argumen (JSON Schema): {}", cut(&tool["inputSchema"].to_string(), 2000)));
            }
        } else {
            lines.push(String::new());
            lines.push("Tidak ada alat MCP yang dipasangkan ke kamu untuk tugas ini.".into());
        }
        lines.push(String::new());
        lines.push(format!("Id karyawanmu: {}", s(employee, "id")));
        lines.push(format!("Rantai delegasi tugas ini: {}",
            chain.iter().map(|id| format!("{} (id: {id})", name_of(id))).collect::<Vec<_>>().join(" → ")));
        if depth < MAX_DELEGATION_DEPTH && !colleagues.is_empty() {
            lines.push(String::new());
            lines.push("Delegasi: kalau sebagian tugas ini jelas masuk jobdesk rekan lain, kamu boleh mendelegasikan sub-tugas yang berdiri sendiri ke dia. Sub-tugas masuk antreannya, hasilnya kembali ke kamu, lalu kamulah yang merangkum hasil akhir. Jangan delegasikan seluruh tugasmu begitu saja, dan jangan delegasi kalau kamu bisa menyelesaikannya sendiri dengan baik.".into());
            lines.push(format!("Batasnya ditegakkan server: kedalaman maksimal {MAX_DELEGATION_DEPTH} (tugas ini tingkat {depth}), maksimal {MAX_SUBTASKS_PER_TASK} sub-tugas per tugas, tidak boleh ke diri sendiri, dan tidak boleh melingkar ke orang yang sudah ada di rantai di atas. Izin alat berbahaya di sub-tugas tetap minta izin pemilik kantor."));
            lines.push("Rekan yang bisa menerima delegasi darimu:".into());
            lines.extend(colleagues.iter().map(|c| format!("- {} (id: {}, {}): {}",
                s(c, "name"), s(c, "id"), s(c, "role"), cut(&collapse_ws(&s(c, "jobdesk")), 300))));
            lines.extend([
                "Bentuknya sama seperti alat lain:".into(), "```nexoffice-tool".into(),
                "{\"tool\":\"delegate_task\",\"args\":{\"employeeId\":\"id rekan\",\"brief\":\"sub-tugas lengkap yang berdiri sendiri\"},\"reason\":\"bagian ini jobdesk dia\"}".into(),
                "```".into(),
            ]);
        } else {
            lines.push(String::new());
            lines.push(if depth >= MAX_DELEGATION_DEPTH {
                format!("Delegasi tidak tersedia lagi: tugas ini sudah di batas kedalaman delegasi ({MAX_DELEGATION_DEPTH}). Selesaikan bagianmu sendiri.")
            } else {
                "Delegasi tidak tersedia: tidak ada rekan di luar rantai tugas ini.".into()
            });
        }
        lines.extend([
            String::new(),
            "Kalau butuh alat atau delegasi, balas HANYA dengan satu blok seperti ini, tanpa teks lain:".into(),
            "```nexoffice-tool".into(),
            "{\"tool\":\"read_file\",\"args\":{\"path\":\"catatan.md\"},\"reason\":\"perlu isinya untuk tugas ini\"}".into(),
            "```".into(),
            "Satu alat per balasan. Hasilnya (atau penolakan pemilik kantor) akan dikirim balik, lalu kamu lanjut. Pemilik kantor bisa diminta izin dulu sebelum aksi jalan; kalau ditolak, jangan coba mengakali — kerjakan yang bisa tanpa aksi itu dan katakan batasnya.".into(),
            "JANGAN memakai alat bawaan harness/CLI-mu sendiri untuk file, terminal, jaringan, atau MCP: semua aksi lewat alat nexoffice di atas supaya izin pemilik kantor berlaku. Alat yang tidak ada di daftar di atas tidak dipasangkan ke kamu dan akan ditolak server. Kalau tugasnya cukup dijawab dengan teks, jangan pakai alat sama sekali — langsung tulis hasil lengkapnya.".into(),
        ]);
        lines.join("\n")
    }
}

fn append_memory(current: &str, line: &str) -> String {
    let next = [current.trim(), line].into_iter().filter(|p| !p.is_empty())
        .collect::<Vec<_>>().join("\n");
    let chars: Vec<char> = next.chars().collect();
    if chars.len() > MAX_MEMORY { chars[chars.len() - MAX_MEMORY..].iter().collect() } else { next }
}

/* ---------------- data chat (fungsi murni atas office.json) ---------------- */

fn conversation_members(current: &V, conversation_id: &str) -> Option<Vec<String>> {
    if let Some(id) = conversation_id.strip_prefix("direct:") {
        return arr(current, "employees").iter().any(|e| s(e, "id") == id)
            .then(|| vec![id.to_string()]);
    }
    let group = arr(current, "chatGroups").into_iter().find(|g| s(g, "id") == conversation_id)?;
    let employees = arr(current, "employees");
    Some(str_list(&group, "memberIds").into_iter()
        .filter(|id| employees.iter().any(|e| s(e, "id") == *id)).collect())
}
fn conversation_label(current: &V, conversation_id: &str) -> String {
    if let Some(id) = conversation_id.strip_prefix("direct:") {
        return arr(current, "employees").into_iter().find(|e| s(e, "id") == id)
            .map(|e| format!("Chat dengan {}", s(&e, "name")))
            .unwrap_or_else(|| "Chat langsung".into());
    }
    arr(current, "chatGroups").into_iter().find(|g| s(g, "id") == conversation_id)
        .map(|g| s(&g, "name")).unwrap_or_else(|| "Grup chat".into())
}
fn next_counter(current: &mut V, kind: &str) -> i64 {
    let id = current["counters"][kind].as_i64().unwrap_or(1);
    let mut counters = current["counters"].clone();
    set(&mut counters, kind, json!(id + 1));
    set(current, "counters", counters);
    id
}
fn add_notification(current: &mut V, fields: V) -> V {
    let mut item = json!({"id": next_counter(current, "notification"), "taskId": null,
        "conversationId": null, "messageId": null, "readAt": null, "createdAt": now_iso()});
    if let Some(map) = fields.as_object() {
        for (key, value) in map { set(&mut item, key, value.clone()); }
    }
    let rows = arr_mut(current, "notifications");
    rows.push(item.clone());
    if rows.len() > 300 { rows.drain(..rows.len() - 300); }
    item
}
/// Riwayat utuh tetap di chatMessages; baris pendek ini membuat isi
/// pentingnya ikut terbaca saat karyawan mengerjakan tugas atau rapat.
fn remember_chat(current: &mut V, message: &V) {
    if !["pesan", "tugas", "hasil-tugas"].contains(&s(message, "kind").as_str()) { return; }
    let text = cut(&collapse_ws(&s(message, "text")), 220);
    if text.is_empty() { return; }
    let author = if s(message, "authorType") == "bos" {
        let name = s(&current["profile"], "displayName");
        if name.is_empty() { "Pemilik".into() } else { name }
    } else {
        arr(current, "employees").into_iter().find(|e| s(e, "id") == s(message, "employeeId"))
            .map(|e| s(&e, "name")).unwrap_or_else(|| "Karyawan".into())
    };
    let conversation = s(message, "conversationId");
    let line = format!("[{}] {}: {author}: {text}", today(), conversation_label(current, &conversation));
    let office = append_memory(&s(current, "officeMemory"), &line);
    set(current, "officeMemory", json!(office));
    if let Some(group) = arr_mut(current, "chatGroups").iter_mut().find(|g| s(g, "id") == conversation) {
        let memory = append_memory(&s(group, "memory"), &line);
        set(group, "memory", json!(memory));
    }
    let mut remembered = conversation_members(current, &conversation).unwrap_or_default();
    if s(message, "authorType") == "karyawan" && !s(message, "employeeId").is_empty() {
        remembered.push(s(message, "employeeId"));
    }
    remembered.sort(); remembered.dedup();
    for employee in arr_mut(current, "employees") {
        if remembered.contains(&s(employee, "id")) {
            let memory = append_memory(&s(employee, "memory"), &line);
            set(employee, "memory", json!(memory));
        }
    }
}
/// Centang dibaca hanya menyala saat job chat atau tugas benar-benar mulai.
fn mark_chat_message_read(current: &mut V, message_id: i64, employee_id: &str) {
    if let Some(message) = arr_mut(current, "chatMessages").iter_mut()
        .find(|m| m["id"].as_i64() == Some(message_id)) {
        let mut read = str_list(message, "readByIds");
        if !employee_id.is_empty() && !read.iter().any(|id| id == employee_id) {
            read.push(employee_id.to_string());
            set(message, "readByIds", json!(read));
        }
    }
}
fn add_chat_message(current: &mut V, fields: V) -> V {
    let mut message = json!({"id": next_counter(current, "chatMessage"), "employeeId": null,
        "text": "", "attachmentIds": [], "mentionIds": [], "taskId": null, "kind": "pesan",
        "voice": false, "transferToIds": [], "sourceMessageId": null, "replyToId": null,
        "readByIds": [],
        "readAt": if s(&fields, "authorType") == "bos" { json!(now_iso()) } else { V::Null },
        "createdAt": now_iso()});
    if let Some(map) = fields.as_object() {
        for (key, value) in map { set(&mut message, key, value.clone()); }
    }
    arr_mut(current, "chatMessages").push(message.clone());
    remember_chat(current, &message);
    if s(&message, "authorType") != "bos" && s(&message, "kind") != "hasil-tugas" {
        let employee = arr(current, "employees").into_iter()
            .find(|e| s(e, "id") == s(&message, "employeeId"));
        add_notification(current, json!({"type": "pesan",
            "title": employee.map(|e| format!("Pesan dari {}", s(&e, "name")))
                .unwrap_or_else(|| "Pesan baru di kantor".into()),
            "body": cut(&collapse_ws(&s(&message, "text")), 180),
            "conversationId": message["conversationId"], "messageId": message["id"]}));
    }
    message
}
fn add_task(current: &mut V, fields: V) -> V {
    let id = next_counter(current, "task");
    let mut task = json!({"id": id, "status": "antrean", "result": null,
        "createdAt": now_iso(), "completedAt": null, "parentTaskId": null,
        "rootTaskId": id, "depth": 0, "chain": [fields["npcId"]], "delegatedBy": null,
        "source": "pemilik", "meetingId": null, "chatConversationId": null,
        "chatMessageId": null, "chatAttachmentIds": []});
    if let Some(map) = fields.as_object() {
        for (key, value) in map { set(&mut task, key, value.clone()); }
    }
    arr_mut(current, "tasks").push(task.clone());
    task
}

impl App {
    fn chat_status_for(&self, employee: &V) -> V {
        self.chat_status_in(&self.data(), employee)
    }
    /// Status dari snapshot yang sudah ada. Jalur kantor dulu mengkloning
    /// seluruh office.json sekali per karyawan hanya untuk status ini;
    /// sekarang snapshot yang sama dipakai bersama, dan snapshot boot
    /// yang hanya membawa tugas aktif tetap memberi status yang benar.
    fn chat_status_in(&self, data: &V, employee: &V) -> V {
        let brain = self.effective_brain(&self.brain_id_for(employee), None)
            .unwrap_or_else(|_| self.effective_brain("openai", None).expect("openai"));
        let id = s(employee, "id");
        let empty: Vec<V> = Vec::new();
        let tasks = data["tasks"].as_array().unwrap_or(&empty);
        let queue = data["chatQueue"].as_array().unwrap_or(&empty);
        let running_task = tasks.iter()
            .find(|t| s(t, "npcId") == id && s(t, "status") == "dikerjakan");
        let running_chat = queue.iter()
            .any(|j| s(j, "employeeId") == id && s(j, "status") == "dikerjakan");
        let mut base = json!({
            "queuedChat": queue.iter()
                .filter(|j| s(j, "employeeId") == id && s(j, "status") == "antrean").count(),
            "queuedTasks": tasks.iter()
                .filter(|t| s(t, "npcId") == id && s(t, "status") == "antrean").count(),
            "taskId": running_task.map(|t| t["id"].clone()).unwrap_or(V::Null),
        });
        let (state, label) = if let Some(task) = running_task {
            ("sibuk", format!("Sibuk: {}", cut(&collapse_ws(&s(task, "brief")), 90)))
        } else if running_chat {
            ("sibuk", "Sibuk menjawab chat".into())
        } else if !brain_missing(&brain).is_empty() {
            ("tidak-tersambung", format!("Otak tidak tersambung: {} belum diisi", brain_missing(&brain)))
        } else {
            let connection = self.brain_connection(&brain);
            match s(&connection, "state").as_str() {
                "gagal" => ("tidak-tersambung", format!("Otak tidak tersambung: {}", s(&connection, "detail"))),
                "belum-dites" => ("belum-dites", "Harness belum dites".into()),
                _ => ("online", "Online".into()),
            }
        };
        set(&mut base, "state", json!(state));
        set(&mut base, "label", json!(label));
        base
    }
    fn chat_view(&self, data: &V) -> V {
        let mut messages = arr(data, "chatMessages");
        messages.sort_by_key(|m| m["id"].as_i64().unwrap_or(0));
        if messages.len() > 1500 { messages.drain(..messages.len() - 1500); }
        let mut notifications = arr(data, "notifications");
        notifications.sort_by_key(|n| std::cmp::Reverse(n["id"].as_i64().unwrap_or(0)));
        notifications.truncate(100);
        json!({
            "groups": data["chatGroups"], "messages": messages,
            "files": arr(data, "chatFiles").iter().map(|file| {
                let mut view = file.clone();
                let has = !s(file, "extractedText").is_empty();
                if let Some(map) = view.as_object_mut() {
                    map.remove("extractedText"); map.remove("storedName");
                }
                set(&mut view, "hasExtractedText", json!(has));
                view
            }).collect::<Vec<_>>(),
            "queue": data["chatQueue"], "notifications": notifications,
            "settings": data["chatSettings"],
            "statuses": arr(data, "employees").iter()
                .map(|e| (s(e, "id"), self.chat_status_in(data, e))).collect::<Map<_, _>>(),
            "capabilities": arr(data, "employees").iter()
                .map(|e| (s(e, "id"), self.capabilities_for(e))).collect::<Map<_, _>>(),
            "rooms": CHAT_ROOMS.iter().map(|(id, name)| json!({"id": id, "name": name})).collect::<Vec<_>>(),
        })
    }
    /// Kantor untuk frame pertama saja: profil, karyawan, papan catatan,
    /// tugas yang benar-benar aktif, kartu izin, dan status harness.
    /// Riwayat chat, berkas, rapat lama, skill, server MCP, dan memori
    /// kantor tidak ikut; browser mengambil data penuhnya di waktu idle
    /// setelah kantor tampil. Bidang yang diambil dikloning satu-satu di
    /// bawah lock, jadi office.json yang besar tidak pernah dikloning
    /// utuh untuk membuka kantor. Notifikasi ikut supaya yang belum
    /// dibaca tidak meletup sebagai notifikasi baru saat data penuh tiba.
    fn office_boot(&self) -> V {
        let (profile, employees, mut notes, tasks, groups, queue, settings, mut notifications) = {
            let data = self.data.lock().expect("data");
            let empty: Vec<V> = Vec::new();
            let tasks: Vec<V> = data["tasks"].as_array().unwrap_or(&empty).iter()
                .filter(|t| ["dikerjakan", "antrean"].contains(&s(t, "status").as_str()))
                .cloned().collect();
            (
                data["profile"].clone(),
                arr(&data, "employees"),
                arr(&data, "notes"),
                tasks,
                data["chatGroups"].clone(),
                data["chatQueue"].clone(),
                data["chatSettings"].clone(),
                arr(&data, "notifications"),
            )
        };
        notes.sort_by_key(|n| n["id"].as_i64().unwrap_or(0));
        notifications.sort_by_key(|n| std::cmp::Reverse(n["id"].as_i64().unwrap_or(0)));
        notifications.truncate(100);
        // Snapshot kecil untuk status: tugas aktif plus antrean chat
        // memang semua yang dibaca chat_status_in.
        let snapshot = json!({"tasks": tasks, "chatQueue": queue});
        let statuses: Map<String, V> = employees.iter()
            .map(|e| (s(e, "id"), self.chat_status_in(&snapshot, e))).collect();
        let capabilities: Map<String, V> = employees.iter()
            .map(|e| (s(e, "id"), self.capabilities_for(e))).collect();
        json!({
            "boot": true,
            "profile": profile, "employees": employees, "notes": notes,
            "tasks": snapshot["tasks"], "meetings": [], "skills": [],
            "mcpServers": [], "officeMemory": "",
            "approvals": self.approvals.lock().expect("izin").values()
                .map(|a| a.card.clone()).collect::<Vec<_>>(),
            "harness": self.harness_status(),
            "chat": {
                "groups": groups, "messages": [], "files": [],
                "queue": snapshot["chatQueue"], "notifications": notifications,
                "settings": settings,
                "statuses": statuses,
                "capabilities": capabilities,
                "rooms": CHAT_ROOMS.iter()
                    .map(|(id, name)| json!({"id": id, "name": name}))
                    .collect::<Vec<_>>(),
            },
        })
    }
    fn validate_chat_group(&self, raw: &V) -> Res<V> {
        if !raw.is_object() { return Err(bad("Data grup tidak valid.")); }
        let kind = s(raw, "kind");
        if kind != "ruangan" && kind != "grup" { return Err(bad("Jenis grup tidak dikenal.")); }
        let room_id = if kind == "ruangan" {
            Some(clean_string(raw.get("roomId"), "Ruangan", 1, 60)?)
        } else { None };
        if let Some(room) = &room_id {
            if !CHAT_ROOMS.iter().any(|(id, _)| id == room) {
                return Err(bad("Ruangan grup tidak dikenal."));
            }
        }
        let member_ids = clean_id_list(raw.get("memberIds"),
            &self.employees().iter().map(|e| s(e, "id")).collect());
        if member_ids.is_empty() { return Err(bad("Pilih minimal satu anggota grup.")); }
        let auto = &raw["autoReply"];
        let max_responders = auto["maxResponders"].as_i64().unwrap_or(2);
        let cooldown = auto["cooldownSeconds"].as_i64().unwrap_or(120);
        if !(0..=4).contains(&max_responders) {
            return Err(bad("Maksimum penyahut harus 0 sampai 4 orang."));
        }
        if !(0..=3600).contains(&cooldown) {
            return Err(bad("Cooldown penyahut harus 0 sampai 3.600 detik."));
        }
        Ok(json!({
            "name": clean_string(raw.get("name"), "Nama grup", 1, 80)?,
            "kind": kind, "roomId": room_id,
            "roomName": room_id.as_ref().and_then(|r| CHAT_ROOMS.iter()
                .find(|(id, _)| id == r).map(|(_, n)| *n)).unwrap_or(""),
            "memberIds": member_ids,
            "autoReply": {"enabled": auto["enabled"] != json!(false),
                "maxResponders": max_responders, "cooldownSeconds": cooldown},
        }))
    }
}
fn chat_can_run_now(status: &V) -> bool {
    ["online", "belum-dites"].contains(&s(status, "state").as_str())
}

/* ---------------- berkas chat: ekstraksi lokal ---------------- */

fn chat_file_type(extension: &str) -> Option<(&'static str, &'static str)> {
    Some(match extension {
        ".png" => ("gambar", "image/png"),
        ".jpg" | ".jpeg" => ("gambar", "image/jpeg"),
        ".webp" => ("gambar", "image/webp"),
        ".gif" => ("gambar", "image/gif"),
        ".txt" => ("dokumen", "text/plain"),
        ".md" => ("dokumen", "text/markdown"),
        ".csv" => ("dokumen", "text/csv"),
        ".json" => ("dokumen", "application/json"),
        ".pdf" => ("dokumen", "application/pdf"),
        ".docx" => ("dokumen", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        ".webm" => ("voice", "audio/webm"),
        ".ogg" => ("voice", "audio/ogg"),
        ".mp3" => ("voice", "audio/mpeg"),
        ".wav" => ("voice", "audio/wav"),
        ".m4a" => ("voice", "audio/mp4"),
        _ => return None,
    })
}
fn task_output_type(extension: &str) -> Option<(&'static str, &'static str)> {
    chat_file_type(extension).or(match extension {
        ".html" => Some(("berkas", "text/html")),
        ".css" => Some(("berkas", "text/css")),
        ".js" | ".mjs" => Some(("berkas", "text/javascript")),
        ".ts" | ".tsx" => Some(("berkas", "text/plain")),
        ".py" => Some(("berkas", "text/x-python")),
        ".svg" => Some(("gambar", "image/svg+xml")),
        ".zip" => Some(("berkas", "application/zip")),
        _ => None,
    })
}
fn extension_of(name: &str) -> String {
    Path::new(name).extension().map(|e| format!(".{}", e.to_string_lossy().to_lowercase()))
        .unwrap_or_default()
}
fn safe_chat_file_name(value: Option<&V>) -> Res<String> {
    let raw = clean_string(value, "Nama berkas", 1, 180)?;
    let base = Path::new(&raw).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let name: String = base.chars().map(|c| {
        if "\\/:*?\"<>|".contains(c) || (c as u32) < 0x20 { '-' } else { c }
    }).collect();
    let name = name.trim().to_string();
    if name.is_empty() || name == "." || name == ".." { return Err(bad("Nama berkas tidak valid.")); }
    Ok(cut(&name, 160))
}
fn chat_file_magic_ok(extension: &str, bytes: &[u8]) -> bool {
    let starts = |magic: &[u8]| bytes.starts_with(magic);
    let text = |from: usize, len: usize| bytes.get(from..from + len)
        .map(|b| String::from_utf8_lossy(b).into_owned()).unwrap_or_default();
    match extension {
        ".png" => starts(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        ".jpg" | ".jpeg" => starts(&[0xff, 0xd8, 0xff]),
        ".gif" => text(0, 4) == "GIF8",
        ".webp" => text(0, 4) == "RIFF" && text(8, 4) == "WEBP",
        ".pdf" => text(0, 5) == "%PDF-",
        ".docx" => starts(&[0x50, 0x4b, 0x03, 0x04]),
        ".wav" => text(0, 4) == "RIFF" && text(8, 4) == "WAVE",
        ".ogg" => text(0, 4) == "OggS",
        ".webm" => starts(&[0x1a, 0x45, 0xdf, 0xa3]),
        ".mp3" => text(0, 3) == "ID3"
            || (bytes.first() == Some(&0xff) && bytes.get(1).map(|b| b & 0xe0 == 0xe0).unwrap_or(false)),
        ".m4a" => text(4, 4) == "ftyp",
        _ => !bytes.contains(&0),
    }
}
fn decode_xml_text(value: &str) -> String {
    let mut out = String::new();
    let mut rest = value;
    while let Some(at) = rest.find("&#") {
        out.push_str(&rest[..at]);
        let after = &rest[at + 2..];
        let Some(end) = after.find(';') else { out.push_str(&rest[at..]); rest = ""; break; };
        let code = &after[..end];
        let parsed = code.strip_prefix(['x', 'X'])
            .map(|hex| u32::from_str_radix(hex, 16).ok())
            .unwrap_or_else(|| code.parse().ok());
        if let Some(c) = parsed.and_then(char::from_u32) { out.push(c); }
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    out.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"")
        .replace("&apos;", "'").replace("&amp;", "&")
}
/// Satu entri ZIP, cukup untuk word/document.xml di DOCX.
fn zip_entry(bytes: &[u8], wanted: &str) -> Result<Vec<u8>, String> {
    let u16le = |at: usize| bytes.get(at..at + 2)
        .map(|b| u16::from_le_bytes([b[0], b[1]]) as usize).unwrap_or(0);
    let u32le = |at: usize| bytes.get(at..at + 4)
        .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).unwrap_or(0);
    let mut eocd = None;
    if bytes.len() >= 22 {
        for at in (bytes.len().saturating_sub(65_557)..=bytes.len() - 22).rev() {
            if u32le(at) == 0x0605_4b50 { eocd = Some(at); break; }
        }
    }
    let eocd = eocd.ok_or("ZIP-nya tidak lengkap")?;
    let count = u16le(eocd + 10);
    let mut at = u32le(eocd + 16) as usize;
    for _ in 0..count {
        if u32le(at) != 0x0201_4b50 { break; }
        let method = u16le(at + 10);
        let compressed_size = u32le(at + 20) as usize;
        let name_length = u16le(at + 28);
        let extra_length = u16le(at + 30);
        let comment_length = u16le(at + 32);
        let local_at = u32le(at + 42) as usize;
        let name = String::from_utf8_lossy(bytes.get(at + 46..at + 46 + name_length).unwrap_or(&[])).into_owned();
        if name == wanted {
            if u32le(local_at) != 0x0403_4b50 { return Err("Entri ZIP rusak".into()); }
            let start = local_at + 30 + u16le(local_at + 26) + u16le(local_at + 28);
            let compressed = bytes.get(start..start + compressed_size).unwrap_or(&[]);
            return match method {
                0 => Ok(compressed.to_vec()),
                8 => {
                    let mut out = Vec::new();
                    flate2::read::DeflateDecoder::new(compressed).read_to_end(&mut out)
                        .map_err(|e| e.to_string())?;
                    Ok(out)
                }
                _ => Err("Kompresi DOCX tidak didukung".into()),
            };
        }
        at += 46 + name_length + extra_length + comment_length;
    }
    Err("Isi dokumen DOCX tidak ketemu".into())
}
fn docx_text(bytes: &[u8]) -> Result<String, String> {
    let xml = String::from_utf8_lossy(&zip_entry(bytes, "word/document.xml")?).into_owned();
    let mut out = String::new();
    let mut rest = xml.as_str();
    while let Some(at) = rest.find('<') {
        out.push_str(&rest[..at]);
        let Some(end) = rest[at..].find('>') else { break };
        let tag = &rest[at..at + end + 1];
        if tag.starts_with("<w:tab") { out.push('\t'); }
        else if tag.starts_with("<w:br") || tag == "</w:p>" { out.push('\n'); }
        rest = &rest[at + end + 1..];
    }
    out.push_str(rest);
    let decoded = decode_xml_text(&out);
    let mut cleaned = decoded.trim().to_string();
    while cleaned.contains("\n\n\n") { cleaned = cleaned.replace("\n\n\n", "\n\n"); }
    Ok(cleaned)
}
fn pdf_literal(bytes: &[u8]) -> String {
    let mut out = String::new();
    let mut at = 0;
    while at < bytes.len() {
        if bytes[at] != b'\\' { out.push(bytes[at] as char); at += 1; continue; }
        at += 1;
        let Some(&next) = bytes.get(at) else { break };
        if (b'0'..=b'7').contains(&next) {
            let mut octal = (next as char).to_string();
            while octal.len() < 3 && bytes.get(at + 1).map(|b| (b'0'..=b'7').contains(b)).unwrap_or(false) {
                at += 1;
                octal.push(bytes[at] as char);
            }
            if let Ok(code) = u32::from_str_radix(&octal, 8) {
                if let Some(c) = char::from_u32(code) { out.push(c); }
            }
        } else {
            out.push(match next { b'n' => '\n', b'r' => '\r', b't' => '\t',
                b'b' => '\u{8}', b'f' => '\u{c}', other => other as char });
        }
        at += 1;
    }
    out
}
/// Teks PDF yang memang tersimpan sebagai teks. PDF hasil pindai tidak
/// dikarang isinya: ekstraksinya kosong dan catatannya mengatakan itu.
fn pdf_text(bytes: &[u8]) -> String {
    let mut pieces: Vec<String> = Vec::new();
    let mut search = 0;
    while let Some(found) = find_bytes(bytes, b"stream", search) {
        let mut start = found + 6;
        if bytes.get(start..start + 2) == Some(b"\r\n") { start += 2; }
        else if bytes.get(start) == Some(&b'\n') { start += 1; }
        else { search = start; continue; }
        let Some(end) = find_bytes(bytes, b"endstream", start) else { break };
        search = end + 9;
        let mut stream = bytes[start..end].to_vec();
        let mut inflated = Vec::new();
        if flate2::read::ZlibDecoder::new(&stream[..]).read_to_end(&mut inflated).is_ok()
            && !inflated.is_empty() {
            stream = inflated;
        }
        let content = String::from_utf8_lossy(&stream).into_owned();
        if !content.contains("Tj") && !content.contains("TJ") { continue; }
        // Semua string literal di stream teks, urut seperti tertulis.
        let mut at = 0;
        while at < stream.len() {
            if stream[at] == b'(' {
                let mut depth = 1;
                let mut end = at + 1;
                while end < stream.len() && depth > 0 {
                    match stream[end] {
                        b'\\' => end += 1,
                        b'(' => depth += 1,
                        b')' => depth -= 1,
                        _ => {}
                    }
                    end += 1;
                }
                if depth == 0 && end >= at + 2 {
                    pieces.push(pdf_literal(&stream[at + 1..end - 1]));
                    pieces.push(" ".into());
                }
                at = end;
            } else {
                at += 1;
            }
        }
        pieces.push("\n".into());
    }
    let mut text = pieces.join("");
    while text.contains(" \n") { text = text.replace(" \n", "\n"); }
    while text.contains("\n\n\n") { text = text.replace("\n\n\n", "\n\n"); }
    text.trim().to_string()
}
fn find_bytes(haystack: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if from >= haystack.len() { return None; }
    haystack[from..].windows(needle.len()).position(|w| w == needle).map(|at| from + at)
}
fn extract_document(extension: &str, bytes: &[u8]) -> (String, String) {
    let outcome: Result<String, String> = if [".txt", ".md", ".csv", ".json"].contains(&extension) {
        Ok(String::from_utf8_lossy(bytes).replace('\0', "").trim().to_string())
    } else if extension == ".docx" {
        docx_text(bytes)
    } else if extension == ".pdf" {
        Ok(pdf_text(bytes))
    } else {
        Ok(String::new())
    };
    match outcome {
        Ok(text) => {
            let note = if !text.is_empty() {
                if text.chars().count() > MAX_EXTRACTED_TEXT {
                    "Teks diekstrak lokal; 60.000 karakter pertama yang dikirim ke karyawan.".into()
                } else { "Teks diekstrak lokal di komputer ini.".into() }
            } else if extension == ".pdf" {
                "PDF ini tidak menyimpan teks yang bisa diekstrak, mungkin hasil pindai. Isinya tidak dikarang.".into()
            } else { "Dokumennya kosong setelah diekstrak lokal.".into() };
            (cut(&text, MAX_EXTRACTED_TEXT), note)
        }
        Err(error) => (String::new(), format!("Dokumen belum bisa diekstrak lokal: {error}.")),
    }
}

impl App {
    /// Voice note hanya pergi ke perintah lokal pilihan pemilik: satu
    /// executable menerima path berkas dan mencetak transkrip ke stdout.
    fn transcribe_voice(&self, file_path: &Path) -> (String, String) {
        let command = s(&self.data()["chatSettings"], "transcriptionCommand").trim().to_string();
        if command.is_empty() {
            return (String::new(),
                "Voice note tersimpan lokal, tapi perintah transkripsi lokal belum diatur di Pengaturan.".into());
        }
        let result = run_process(&command, &[file_path.display().to_string()], &self.data_dir, "",
            Duration::from_secs(300), &[]);
        if result.not_found {
            return (String::new(), format!("Perintah transkripsi lokal \"{command}\" tidak ketemu."));
        }
        if result.timed_out {
            return (String::new(), "Transkripsi lokal terlalu lama dan dihentikan.".into());
        }
        if result.code != Some(0) {
            let detail = redact(if result.stderr.is_empty() { &result.stdout } else { &result.stderr }, "");
            return (String::new(), format!("Transkripsi lokal gagal: {}",
                if detail.is_empty() { format!("kode {}", result.code.unwrap_or(-1)) } else { detail }));
        }
        let transcript = cut(result.stdout.trim(), MAX_EXTRACTED_TEXT);
        let note = if transcript.is_empty() {
            "Perintah transkripsi lokal tidak mengembalikan teks.".into()
        } else { "Ditranskrip oleh perintah lokal pilihanmu.".into() };
        (transcript, note)
    }

    fn save_chat_bytes(
        &self, conversation_id: &str, name: &str, bytes: &[u8],
        recipient_ids: &[String], uploader_type: &str, employee_id: Option<&str>,
    ) -> Res<V> {
        let extension = extension_of(name);
        let Some((kind, mime)) = chat_file_type(&extension) else {
            return Err(bad(format!("Jenis berkas {} belum didukung di chat.",
                if extension.is_empty() { "tanpa ekstensi".into() } else { extension })));
        };
        if bytes.is_empty() { return Err(bad(format!("Berkas {name} kosong."))); }
        if bytes.len() > MAX_CHAT_FILE_BYTES {
            return Err(HttpError(413, format!("Berkas {name} terlalu besar. Maksimal 8 MB per berkas.")));
        }
        if !chat_file_magic_ok(&extension, bytes) {
            return Err(bad(format!("Isi {name} tidak cocok dengan jenis berkasnya.")));
        }
        let id = uuid();
        let stored_name = format!("{id}{extension}");
        let _ = std::fs::create_dir_all(self.chat_files_dir());
        let file_path = self.chat_files_dir().join(&stored_name);
        std::fs::write(&file_path, bytes).map_err(|e| gateway(e.to_string()))?;
        let (extracted, extracted_note) = if kind == "dokumen" {
            extract_document(&extension, bytes)
        } else { (String::new(), String::new()) };
        let (transcript, voice_note) = if kind == "voice" && uploader_type == "bos" {
            self.transcribe_voice(&file_path)
        } else { (String::new(), String::new()) };
        let mut recipients: Vec<String> = Vec::new();
        for id in recipient_ids { if !recipients.contains(id) { recipients.push(id.clone()); } }
        Ok(json!({"id": id, "conversationId": conversation_id, "name": name, "mime": mime,
            "size": bytes.len(), "kind": kind, "storedName": stored_name,
            "recipientIds": recipients, "uploaderType": uploader_type,
            "employeeId": employee_id, "extractedText": extracted,
            "extractionNote": if voice_note.is_empty() { extracted_note } else { voice_note },
            "transcript": transcript, "createdAt": now_iso()}))
    }

    fn save_chat_uploads(&self, raw: Option<&V>, conversation_id: &str, recipient_ids: &[String]) -> Res<Vec<V>> {
        let uploads = raw.and_then(|v| v.as_array()).cloned().unwrap_or_default();
        if uploads.len() > MAX_CHAT_FILES_PER_MESSAGE {
            return Err(bad(format!("Maksimal {MAX_CHAT_FILES_PER_MESSAGE} berkas per pesan.")));
        }
        let mut prepared = Vec::new();
        for upload in &uploads {
            let Some(data) = upload["dataBase64"].as_str() else {
                return Err(bad("Berkas chat tidak valid."));
            };
            let clean: String = data.rsplit(',').next().unwrap_or("")
                .chars().filter(|c| !c.is_whitespace()).collect();
            let bytes = B64.decode(&clean).map_err(|_| bad("Data berkas chat rusak."))?;
            prepared.push((safe_chat_file_name(upload.get("name"))?, bytes));
        }
        if prepared.iter().map(|(_, b)| b.len()).sum::<usize>() > MAX_CHAT_UPLOAD_BYTES {
            return Err(HttpError(413, "Total berkas satu pesan maksimal 12 MB.".into()));
        }
        prepared.iter()
            .map(|(name, bytes)| self.save_chat_bytes(conversation_id, name, bytes, recipient_ids, "bos", None))
            .collect()
    }

    fn image_payloads(&self, files: &[V]) -> Vec<ImagePayload> {
        files.iter().filter_map(|file| {
            let stored = Path::new(&s(file, "storedName")).file_name()?.to_string_lossy().into_owned();
            let path = self.chat_files_dir().join(stored);
            let bytes = std::fs::read(&path).ok()?;
            Some(ImagePayload { id: s(file, "id"), name: s(file, "name"), mime: s(file, "mime"),
                base64: B64.encode(bytes), path })
        }).collect()
    }

    fn workspace_snapshot(&self, root: &Path) -> HashMap<String, String> {
        fn walk(dir: &Path, prefix: &str, found: &mut HashMap<String, String>) {
            if found.len() >= 600 { return; }
            let Ok(entries) = std::fs::read_dir(dir) else { return };
            for entry in entries.filter_map(|e| e.ok()) {
                let name = entry.file_name().to_string_lossy().into_owned();
                if [".git", "node_modules"].contains(&name.as_str()) { continue; }
                let relative = if prefix.is_empty() { name } else { format!("{prefix}/{name}") };
                let full = entry.path();
                if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                    walk(&full, &relative, found);
                } else if let Ok(info) = entry.metadata() {
                    let modified = info.modified().ok()
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_millis()).unwrap_or(0);
                    found.insert(relative, format!("{}:{modified}", info.len()));
                }
                if found.len() >= 600 { return; }
            }
        }
        let _ = std::fs::create_dir_all(root);
        let mut found = HashMap::new();
        walk(root, "", &mut found);
        found
    }

    /// Berkas hasil tugas bukan tebakan: hanya berkas folder kerja yang
    /// baru atau berubah selama tugas itu, disalin ke penyimpanan chat.
    fn collect_task_output_files(&self, task: &V, employee: &V, before: &HashMap<String, String>) -> Vec<V> {
        let root = self.workspace_for(employee);
        let after = self.workspace_snapshot(&root);
        let mut changed: Vec<String> = after.iter()
            .filter(|(relative, mark)| before.get(*relative) != Some(*mark))
            .map(|(relative, _)| relative.clone())
            .filter(|relative| task_output_type(&extension_of(relative)).is_some())
            .collect();
        changed.sort();
        changed.truncate(5);
        let mut files = Vec::new();
        let mut total = 0usize;
        for relative in changed {
            let Ok(bytes) = std::fs::read(root.join(&relative)) else { continue };
            if bytes.is_empty() || bytes.len() > MAX_CHAT_FILE_BYTES
                || total + bytes.len() > MAX_CHAT_UPLOAD_BYTES { continue; }
            total += bytes.len();
            let extension = extension_of(&relative);
            let (kind, mime) = task_output_type(&extension).expect("sudah disaring");
            let id = uuid();
            let stored_name = format!("{id}{extension}");
            let _ = std::fs::create_dir_all(self.chat_files_dir());
            if std::fs::write(self.chat_files_dir().join(&stored_name), &bytes).is_err() { continue; }
            let base = Path::new(&relative).file_name()
                .map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| relative.clone());
            files.push(json!({"id": id, "conversationId": task["chatConversationId"],
                "name": safe_chat_file_name(Some(&json!(base))).unwrap_or(base),
                "mime": mime, "size": bytes.len(), "kind": kind, "storedName": stored_name,
                "recipientIds": [employee["id"]], "uploaderType": "karyawan",
                "employeeId": employee["id"], "extractedText": "",
                "extractionNote": format!("Berkas kerja {relative} yang berubah selama tugas #{}.", task["id"]),
                "transcript": "", "createdAt": now_iso()}));
        }
        files
    }
}

fn attachment_prompt(files: &[V], images: &[ImagePayload], limit: usize) -> String {
    if files.is_empty() { return String::new(); }
    let image_ids: HashSet<&str> = images.iter().map(|i| i.id.as_str()).collect();
    let mut lines = vec!["Berkas yang dikirim khusus untukmu di pesan ini:".to_string()];
    lines.extend(files.iter().map(|file| {
        if s(file, "kind") == "gambar" {
            if image_ids.contains(s(file, "id").as_str()) {
                format!("- Gambar {}: terlampir sebagai gambar sungguhan.", s(file, "name"))
            } else {
                format!("- Gambar {}: tidak dikirim ke otakmu karena kemampuan gambar tidak menyala. Jangan mengarang isinya.", s(file, "name"))
            }
        } else if s(file, "kind") == "voice" {
            if !s(file, "transcript").is_empty() {
                format!("- Voice note {}, transkrip lokal:\n{}", s(file, "name"), cut(&s(file, "transcript"), limit))
            } else {
                let note = s(file, "extractionNote");
                format!("- Voice note {}: {}", s(file, "name"),
                    if note.is_empty() { "belum ada transkrip.".into() } else { note })
            }
        } else if !s(file, "extractedText").is_empty() {
            format!("- Dokumen {}, teks hasil ekstraksi lokal:\n{}", s(file, "name"), cut(&s(file, "extractedText"), limit))
        } else {
            let note = s(file, "extractionNote");
            format!("- Dokumen {}: {}", s(file, "name"),
                if note.is_empty() { "teksnya tidak tersedia.".into() } else { note })
        }
    }));
    lines.join("\n\n")
}

/* ---------------- antrean tugas & delegasi ----------------
 * Satu karyawan satu tugas dalam satu waktu. Batas delegasi ditegakkan
 * di sini, bukan cuma di prompt. Kartu izin berlaku di setiap tingkat. */

impl App {
    fn pump_tasks(self: &Arc<Self>) {
        let mut queued: Vec<V> = arr(&self.data(), "tasks").into_iter()
            .filter(|t| s(t, "status") == "antrean").collect();
        queued.sort_by_key(|t| t["id"].as_i64().unwrap_or(0));
        for task in queued {
            let npc = s(&task, "npcId");
            let data = self.data();
            if self.running.lock().expect("jalan").contains(&npc) { continue; }
            if arr(&data, "tasks").iter().any(|t| s(t, "npcId") == npc && s(t, "status") == "dikerjakan") {
                continue;
            }
            let Some(employee) = arr(&data, "employees").into_iter().find(|e| s(e, "id") == npc) else {
                self.mutate_data(|current| {
                    if let Some(row) = arr_mut(current, "tasks").iter_mut()
                        .find(|t| t["id"] == task["id"] && s(t, "status") == "antrean") {
                        set(row, "status", json!("gagal"));
                        set(row, "result", json!("Karyawannya sudah dihapus sebelum tugas ini mulai."));
                        set(row, "completedAt", json!(now_iso()));
                    }
                });
                continue;
            };
            if self.effective_brain(&self.brain_id_for(&employee), None)
                .map(|b| !brain_missing(&b).is_empty()).unwrap_or(true) { continue; }
            if !self.running.lock().expect("jalan").insert(npc.clone()) { continue; }
            let started = self.mutate_data(|current| {
                let Some(row) = arr_mut(current, "tasks").iter_mut()
                    .find(|t| t["id"] == task["id"] && s(t, "status") == "antrean") else { return false };
                set(row, "status", json!("dikerjakan"));
                let chat_message = row["chatMessageId"].as_i64();
                let npc = s(row, "npcId");
                if let Some(message_id) = chat_message { mark_chat_message_read(current, message_id, &npc); }
                true
            });
            if !started {
                self.running.lock().expect("jalan").remove(&npc);
                continue;
            }
            let app = self.clone();
            let task_id = task["id"].as_i64().unwrap_or(0);
            std::thread::spawn(move || {
                let data = app.data();
                if let Some(task) = arr(&data, "tasks").into_iter().find(|t| t["id"].as_i64() == Some(task_id)) {
                    if let Some(employee) = app.employee(&s(&task, "npcId")) {
                        app.run_task(&task, &employee);
                    }
                }
                app.running.lock().expect("jalan").remove(&npc);
                app.pump_tasks();
                app.pump_chat_queue();
            });
        }
    }

    fn wait_for_task(&self, id: i64) -> Option<V> {
        loop {
            let task = arr(&self.data(), "tasks").into_iter().find(|t| t["id"].as_i64() == Some(id));
            match &task {
                Some(task) if ["antrean", "dikerjakan"].contains(&s(task, "status").as_str()) => {
                    std::thread::sleep(Duration::from_millis(300));
                }
                _ => return task,
            }
        }
    }

    /// Satu percobaan delegasi; semua batas diperiksa di sini.
    fn delegate_from(self: &Arc<Self>, parent: &V, employee: &V, request: &ToolRequest) -> (String, String) {
        let refuse = |reason: String| (
            format!("Delegasi ditolak: {reason} Selesaikan yang bisa kamu kerjakan sendiri, atau jelaskan batasnya di hasil akhir."),
            format!("✕ Delegasi ditolak — {reason}"),
        );
        let depth = i64_of(parent, "depth").unwrap_or(0);
        if depth >= MAX_DELEGATION_DEPTH {
            return refuse(format!("tugas ini sudah di batas kedalaman delegasi ({MAX_DELEGATION_DEPTH})."));
        }
        let wanted = {
            let own = s(&request.args, "employeeId");
            if own.trim().is_empty() { s(&request.args, "npcId").trim().to_string() } else { own.trim().to_string() }
        };
        let wanted_name = s(&request.args, "employeeName").trim().to_lowercase();
        let target = self.employees().into_iter().find(|c| {
            if !wanted.is_empty() { s(c, "id") == wanted }
            else { !wanted_name.is_empty() && s(c, "name").to_lowercase() == wanted_name }
        });
        let Some(target) = target else {
            return refuse("rekan tujuannya tidak ketemu di kantor ini.".into());
        };
        if s(&target, "id") == s(employee, "id") {
            return refuse("karyawan tidak bisa mendelegasikan ke dirinya sendiri.".into());
        }
        let chain = { let c = str_list(parent, "chain");
            if c.is_empty() { vec![s(employee, "id")] } else { c } };
        if chain.contains(&s(&target, "id")) {
            return refuse(format!("{} sudah ada di rantai tugas ini, jadi delegasi itu melingkar.", s(&target, "name")));
        }
        // Dua pohon tugas juga tidak boleh saling menunggu.
        let data = self.data();
        let waiting_on = |employee_id: &str| -> String {
            let Some(running) = arr(&data, "tasks").into_iter()
                .find(|t| s(t, "npcId") == employee_id && s(t, "status") == "dikerjakan") else {
                return String::new();
            };
            arr(&data, "tasks").into_iter()
                .find(|t| t["parentTaskId"] == running["id"]
                    && ["antrean", "dikerjakan"].contains(&s(t, "status").as_str()))
                .map(|t| s(&t, "npcId")).unwrap_or_default()
        };
        let mut at = s(&target, "id");
        for _ in 0..=MAX_EMPLOYEES {
            at = waiting_on(&at);
            if at.is_empty() { break; }
            if at == s(employee, "id") {
                return refuse(format!("{} sedang menunggu hasil darimu, jadi delegasi ini akan saling menunggu.", s(&target, "name")));
            }
        }
        let brief = s(&request.args, "brief").trim().to_string();
        if brief.chars().count() < 3 {
            return refuse("sub-tugasnya kosong. Tulis sub-tugas yang berdiri sendiri.".into());
        }
        if brief.chars().count() > 4000 {
            return refuse("sub-tugasnya terlalu panjang (maksimal 4.000 karakter).".into());
        }
        if let Err(error) = self.require_brain(&self.brain_id_for(&target), None) {
            return refuse(error.1);
        }
        let root = parent["rootTaskId"].as_i64().unwrap_or_else(|| parent["id"].as_i64().unwrap_or(0));
        let mut new_chain = chain.clone();
        new_chain.push(s(&target, "id"));
        let fields = json!({"npcId": target["id"], "brief": brief,
            "harnessId": self.brain_id_for(&target),
            "playerName": ({ let p = s(parent, "playerName"); if p.is_empty() { "Pemilik".to_string() } else { p } }),
            "parentTaskId": parent["id"], "rootTaskId": root, "depth": depth + 1,
            "chain": new_chain, "delegatedBy": employee["id"], "source": "delegasi",
            "meetingId": parent["meetingId"]});
        let subtask = self.mutate_data(|current| -> Result<V, String> {
            if arr(current, "tasks").iter().filter(|t| t["parentTaskId"] == parent["id"]).count()
                >= MAX_SUBTASKS_PER_TASK {
                return Err(format!("tugas ini sudah punya {MAX_SUBTASKS_PER_TASK} sub-tugas, batasnya segitu."));
            }
            if arr(current, "tasks").iter().filter(|t| t["rootTaskId"].as_i64() == Some(root)).count()
                >= MAX_TREE_TASKS {
                return Err(format!("pohon tugas ini sudah {MAX_TREE_TASKS} tugas, batasnya segitu."));
            }
            Ok(add_task(current, fields))
        });
        let subtask = match subtask { Ok(task) => task, Err(reason) => return refuse(reason) };
        self.pump_tasks();
        let finished = self.wait_for_task(subtask["id"].as_i64().unwrap_or(0));
        let status = finished.as_ref().map(|t| s(t, "status")).unwrap_or_else(|| "gagal".into());
        let result = finished.as_ref().map(|t| s(t, "result")).unwrap_or_default();
        (
            [
                format!("Hasil delegasi dari {} (sub-tugas #{}, {}):", s(&target, "name"), subtask["id"],
                    if status == "selesai" { "selesai" } else { "belum berhasil" }),
                cut(if result.is_empty() { "Sub-tugasnya tidak mengembalikan hasil." } else { &result }, 30_000),
                String::new(),
                "Kamulah yang merangkum hasil akhir tugas induknya. Pakai hasil rekanmu apa adanya — jangan mengarang bagian yang tidak ia kerjakan, dan sebutkan kalau ada yang belum berhasil.".into(),
            ].join("\n"),
            format!("{} Delegasi ke {} — {} ({})",
                if status == "selesai" { "✓" } else { "✕" }, s(&target, "name"),
                cut(&collapse_ws(&brief), 120),
                if status == "selesai" { "selesai" } else { "belum berhasil" }),
        )
    }

    fn finish_task(&self, task: &V, employee: &V, status: &str, result: &str,
                   memory_text: Option<&str>, output_files: Vec<V>) {
        self.mutate_data(|current| {
            let Some(row) = arr_mut(current, "tasks").iter_mut()
                .find(|t| t["id"] == task["id"] && s(t, "status") == "dikerjakan") else { return };
            set(row, "status", json!(status));
            set(row, "result", json!(cut(result, 60_000)));
            set(row, "completedAt", json!(now_iso()));
            let brief_short = cut(&collapse_ws(&s(task, "brief")), 160);
            let first_line = memory_text.unwrap_or(result).lines()
                .find(|l| !l.trim().is_empty()).unwrap_or("").to_string();
            if let Some(owner) = arr_mut(current, "employees").iter_mut()
                .find(|e| s(e, "id") == s(employee, "id")) {
                let label = if !task["parentTaskId"].is_null() { "Sub-tugas delegasi" }
                    else if s(task, "source") == "rapat" { "Tugas rapat" } else { "Tugas" };
                let memory = append_memory(&s(owner, "memory"),
                    &format!("[{}] {label}: {brief_short} → {}", today(), cut(&first_line, 200)));
                set(owner, "memory", json!(memory));
            }
            if !s(task, "delegatedBy").is_empty() {
                let mut delegator_name = "Karyawan lama".to_string();
                if let Some(delegator) = arr_mut(current, "employees").iter_mut()
                    .find(|e| s(e, "id") == s(task, "delegatedBy")) {
                    delegator_name = s(delegator, "name");
                    let memory = append_memory(&s(delegator, "memory"),
                        &format!("[{}] Delegasi ke {}: {brief_short} → {}", today(),
                            s(employee, "name"), cut(&first_line, 200)));
                    set(delegator, "memory", json!(memory));
                }
                let office = append_memory(&s(current, "officeMemory"),
                    &format!("[{}] Delegasi {delegator_name} → {}: {brief_short} → {}", today(),
                        s(employee, "name"), cut(&first_line, 200)));
                set(current, "officeMemory", json!(office));
            } else if s(task, "source") == "rapat" {
                let office = append_memory(&s(current, "officeMemory"),
                    &format!("[{}] Tindak lanjut rapat oleh {}: {brief_short} → {}", today(),
                        s(employee, "name"), cut(&first_line, 200)));
                set(current, "officeMemory", json!(office));
            }
            if task["parentTaskId"].is_null() {
                add_notification(current, json!({
                    "type": if status == "selesai" { "tugas-selesai" } else { "tugas-gagal" },
                    "title": if status == "selesai" { format!("Tugas {} selesai", s(employee, "name")) }
                        else { format!("Tugas {} belum berhasil", s(employee, "name")) },
                    "body": brief_short, "taskId": task["id"],
                    "conversationId": task["chatConversationId"]}));
            }
            let conversation = s(task, "chatConversationId");
            if !conversation.is_empty() && conversation_members(current, &conversation).is_some() {
                for file in &output_files {
                    if !arr(current, "chatFiles").iter().any(|f| s(f, "id") == s(file, "id")) {
                        arr_mut(current, "chatFiles").push(file.clone());
                    }
                }
                let mut text = format!("{}\n\n{}",
                    if status == "selesai" { format!("Tugas #{} selesai.", task["id"]) }
                    else { format!("Tugas #{} belum berhasil.", task["id"]) },
                    cut(result, 60_000));
                if !output_files.is_empty() {
                    text.push_str(&format!("\n\nBerkas hasil kerja yang berubah di tugas ini: {}.",
                        output_files.iter().map(|f| s(f, "name")).collect::<Vec<_>>().join(", ")));
                }
                add_chat_message(current, json!({"conversationId": conversation,
                    "authorType": "karyawan", "employeeId": employee["id"],
                    "kind": "hasil-tugas", "taskId": task["id"], "text": text,
                    "attachmentIds": output_files.iter().map(|f| s(f, "id")).collect::<Vec<_>>()}));
            }
        });
    }

    fn run_task(self: &Arc<Self>, task: &V, employee: &V) {
        let task_id = task["id"].as_i64().unwrap_or(0);
        let brief = s(task, "brief");
        let player_name = { let p = s(task, "playerName");
            if p.is_empty() { "Pemilik".into() } else { p } };
        let brain_id = self.brain_id_for(employee);
        let delegator = self.employee(&s(task, "delegatedBy"));
        let data = self.data();
        let chat_files: Vec<V> = str_list(task, "chatAttachmentIds").iter()
            .filter_map(|id| arr(&data, "chatFiles").into_iter().find(|f| s(f, "id") == *id))
            .filter(|f| str_list(f, "recipientIds").contains(&s(employee, "id"))).collect();
        let images = if self.capabilities_for(employee)["image"] == json!(true) {
            self.image_payloads(&chat_files.iter().filter(|f| s(f, "kind") == "gambar")
                .cloned().collect::<Vec<_>>())
        } else { Vec::new() };
        let before = (!s(task, "chatConversationId").is_empty())
            .then(|| self.workspace_snapshot(&self.workspace_for(employee)));
        let system = [
            self.employee_system(employee, &player_name),
            String::new(),
            self.tool_instructions(employee, task),
            String::new(),
            if !task["parentTaskId"].is_null() {
                format!("Ini sub-tugas delegasi tingkat {} dari {}. Kerjakan bagian ini saja sampai selesai; hasilmu kembali ke dia untuk dirangkum jadi hasil akhir, dan juga tersimpan di papan tugas.",
                    task["depth"], delegator.as_ref().map(|d| s(d, "name")).unwrap_or_else(|| "rekanmu".into()))
            } else if !s(task, "chatConversationId").is_empty() {
                "Kamu sedang mengerjakan tugas yang dikirim dari chat. Hasil akhir dan berkas kerja yang benar-benar berubah akan dilaporkan balik ke chat yang sama.".into()
            } else {
                "Kamu sedang mengerjakan tugas dari papan tugas.".into()
            },
            "Simpan hasil lengkap yang siap dipakai, bukan janji. Tulis teks polos yang rapi dibaca di HP. Ikuti bahasa yang diminta di tugas; kalau tidak disebut, pakai Bahasa Indonesia. Kalau kamu menulis file, sebutkan path-nya di hasil akhir.".into(),
        ].join("\n");
        let origin = if !task["parentTaskId"].is_null() {
            format!("Tugas dari {} (delegasi tingkat {}, tugas induk #{})",
                delegator.as_ref().map(|d| s(d, "name")).unwrap_or_else(|| "rekanmu".into()),
                task["depth"], task["parentTaskId"])
        } else if s(task, "source") == "rapat" {
            format!("Tugas dari rapat tim (dijalankan {player_name})")
        } else {
            format!("Tugas dari {player_name}")
        };
        let first = [format!("{origin}:\n\n{brief}"), attachment_prompt(&chat_files, &images, 24_000)]
            .into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join("\n\n");
        let mut messages = vec![json!({"role": "user", "content": first})];
        let mut actions: Vec<String> = Vec::new();
        let outcome = (|| -> Res<String> {
            for step in 0..=MAX_TOOL_STEPS {
                let answer = self.call_brain(&brain_id, None, &system, &messages, 4000,
                    Duration::from_secs(300), &self.workspace_for(employee), &images, "panggilan")?;
                let Some(request) = parse_tool_request(&answer) else { return Ok(answer) };
                if step == MAX_TOOL_STEPS {
                    messages.push(json!({"role":"assistant","content":answer}));
                    messages.push(json!({"role":"user","content":"Batas langkah alat sudah habis. Tulis hasil akhir sekarang dengan apa yang sudah kamu punya, tanpa alat atau delegasi lagi."}));
                    return self.call_brain(&brain_id, None, &system, &messages, 4000,
                        Duration::from_secs(300), &self.workspace_for(employee), &images, "panggilan");
                }
                let tool_result = if let Some(error) = &request.error {
                    format!("Alat tidak jalan: {error}")
                } else if request.tool == "delegate_task" {
                    let (text, action) = self.delegate_from(task, employee, &request);
                    actions.push(action);
                    text
                } else {
                    let mcp_tool = self.mcp_tools_for(employee).into_iter()
                        .find(|t| s(t, "key") == request.tool);
                    if !TOOL_NAMES.contains(&request.tool.as_str()) && mcp_tool.is_none() {
                        actions.push(format!("✕ Alat tidak dipasangkan: {}", cut(&request.tool, 120)));
                        format!("Alat \"{}\" tidak dipasangkan ke kamu, jadi server menolaknya. Pakai hanya alat di daftarmu, atau selesaikan tugasnya tanpa alat itu dan katakan batasnya.", request.tool)
                    } else {
                        let described = match &mcp_tool {
                            Some(tool) => describe_mcp_action(tool, &request),
                            None => self.describe_action(employee, &request),
                        };
                        match described {
                            Err(error) => format!("Alat tidak jalan: {error}"),
                            Ok(action) => {
                                let (approved, note) = if self.needs_approval(employee, &action.level) {
                                    self.request_approval(task_id, employee, &request, &action)
                                } else { (true, String::new()) };
                                let first = action.detail.lines().next().unwrap_or("").to_string();
                                if !approved {
                                    actions.push(format!("✕ Ditolak pemilik: {} — {first}", action.title));
                                    format!("Pemilik kantor menolak aksi ini{}. Aksi tidak dijalankan. Lanjut tanpa aksi itu, atau jelaskan di hasil akhir kenapa tugasnya berhenti di sini.",
                                        if note.is_empty() { String::new() } else { format!(" ({note})") })
                                } else {
                                    let output = match &mcp_tool {
                                        Some(tool) => self.call_mcp_tool(tool, &request.args),
                                        None => self.execute_tool(employee, &request, &action),
                                    };
                                    match output {
                                        Ok(output) => {
                                            actions.push(format!("✓ {} — {first}", action.title));
                                            format!("Hasil {}:\n{output}", request.tool)
                                        }
                                        Err(error) => {
                                            actions.push(format!("✕ Gagal: {} — {first}", action.title));
                                            format!("Alat gagal: {error}")
                                        }
                                    }
                                }
                            }
                        }
                    }
                };
                messages.push(json!({"role":"assistant","content":answer}));
                messages.push(json!({"role":"user","content":
                    format!("{tool_result}\n\nLanjut. Pakai satu alat atau delegasi lagi kalau memang perlu, atau tulis hasil akhir lengkapnya.")}));
            }
            Ok(String::new())
        })();
        match outcome {
            Ok(result) => {
                let full = if actions.is_empty() { result.clone() }
                    else { format!("{result}\n\n— Aksi alat dan delegasi di tugas ini:\n{}", actions.join("\n")) };
                let outputs = before.as_ref()
                    .map(|b| self.collect_task_output_files(task, employee, b)).unwrap_or_default();
                self.finish_task(task, employee, "selesai", &full, Some(&result), outputs);
            }
            Err(error) => {
                let outputs = before.as_ref()
                    .map(|b| self.collect_task_output_files(task, employee, b)).unwrap_or_default();
                self.finish_task(task, employee, "gagal", &error.1, None, outputs);
            }
        }
    }

    /// Rapat sungguhan: tiap karyawan bicara lewat otaknya sendiri,
    /// mendengar yang sebelumnya; harness utama hanya menulis notulen.
    fn hold_meeting(&self, topic: &str, player_name: &str) -> Res<V> {
        let employees = self.employees();
        if employees.is_empty() {
            return Err(bad("Kantornya masih kosong. Tambah minimal satu karyawan dulu ya."));
        }
        for employee in &employees { self.require_brain(&self.brain_id_for(employee), None)?; }
        let main = s(&self.config(), "mainHarness");
        self.require_brain(&main, None)?;
        let data = self.data();
        let mut context = Vec::new();
        if !arr(&data, "notes").is_empty() {
            context.push(format!("Catatan papan kantor: {}",
                arr(&data, "notes").iter().map(|n| format!("\"{}\"", s(n, "text")))
                    .collect::<Vec<_>>().join("; ")));
        }
        if !arr(&data, "tasks").is_empty() {
            let tasks = arr(&data, "tasks");
            context.push(format!("Tugas terakhir: {}",
                tasks[tasks.len().saturating_sub(8)..].iter().map(|t| {
                    let owner = employees.iter().find(|e| s(e, "id") == s(t, "npcId"));
                    format!("{} — {} ({})",
                        owner.map(|e| s(e, "name")).unwrap_or_else(|| "Karyawan lama".into()),
                        s(t, "brief"), s(t, "status"))
                }).collect::<Vec<_>>().join("; ")));
        }
        let mut discussion: Vec<V> = Vec::new();
        for employee in &employees {
            let heard = if discussion.is_empty() { "(kamu yang bicara pertama)".to_string() }
                else { discussion.iter().map(|turn| {
                    let speaker = employees.iter().find(|e| s(e, "id") == s(turn, "npcId"));
                    format!("{}: {}", speaker.map(|e| s(e, "name")).unwrap_or_else(|| "?".into()), s(turn, "text"))
                }).collect::<Vec<_>>().join("\n") };
            let mut prompt = vec![format!("{player_name} membuka rapat dengan topik: \"{topic}\"")];
            prompt.extend(context.clone());
            prompt.extend([String::new(), format!("Yang sudah dikatakan di rapat:\n{heard}"),
                String::new(), "Giliranmu bicara.".into()]);
            let text = self.call_brain(&self.brain_id_for(employee), None,
                &[
                    self.employee_system(employee, player_name), String::new(),
                    "Kamu sedang rapat tim. Bicara hanya sebagai dirimu, dari jobdesk dan memorimu. Tanggapi yang sudah bicara kalau ada. 1-3 kalimat, maksimal sekitar 50 kata, tanpa markdown, tanpa nama di depan kalimat, tanpa alat. Jangan mengarang data terkini, angka, harga, atau URL; kalau butuh data, bilang itu perlu diperiksa dulu.".into(),
                ].join("\n"),
                &[json!({"role":"user","content":prompt.join("\n")})],
                500, Duration::from_secs(300), &self.workspace_for(employee), &[], "panggilan")
                .map_err(|e| HttpError(e.0, format!("Rapat berhenti di {} ({}): {}",
                    s(employee, "name"),
                    brain_def(&self.brain_id_for(employee)).map(|d| d.label).unwrap_or("?"), e.1)))?;
            discussion.push(json!({"npcId": employee["id"],
                "text": cut(&collapse_ws(&text), 700)}));
        }
        let transcript = discussion.iter().map(|turn| {
            let speaker = employees.iter().find(|e| s(e, "id") == s(turn, "npcId"));
            format!("{} (id: {}, {}): {}",
                speaker.map(|e| s(e, "name")).unwrap_or_default(), s(turn, "npcId"),
                speaker.map(|e| s(e, "role")).unwrap_or_default(), s(turn, "text"))
        }).collect::<Vec<_>>().join("\n");
        let office_memory = s(&self.data(), "officeMemory");
        let system = [
            format!("Kamu menulis notulen rapat kantor harness lokal milik {player_name}, dari diskusi yang benar-benar terjadi."),
            if office_memory.trim().is_empty() { String::new() }
                else { format!("\nMemori kantor:\n{}", office_memory.trim()) },
            String::new(), "Aturan:".into(),
            "- decisions: 2-5 keputusan jelas yang memang muncul dari diskusi, tiap satu kalimat.".into(),
            "- followups: tugas yang berdiri sendiri, maksimal satu per karyawan, sesuai jobdesk, memakai npcId persis seperti di diskusi.".into(),
            "- Jangan menambah data, angka, atau keputusan yang tidak dibahas.".into(),
            "- Balas hanya JSON valid tanpa markdown:".into(),
            "{\"decisions\":[\"...\"],\"followups\":[{\"npcId\":\"id\",\"task\":\"...\"}]}".into(),
        ].join("\n");
        let prompt = format!("Topik rapat: \"{topic}\"\n\nDiskusi:\n{transcript}\n\nTulis keputusan dan tindak lanjutnya.");
        let mut previous = String::new();
        let mut last_error = String::new();
        for attempt in 0..2 {
            let content = if attempt == 0 { prompt.clone() } else {
                format!("{prompt}\n\nJawaban sebelumnya belum valid ({}). Perbaiki menjadi JSON valid saja:\n{}",
                    if last_error.is_empty() { "format salah".into() } else { last_error.clone() },
                    cut(&previous, 4000))
            };
            let answer = self.call_brain(&main, None, &system,
                &[json!({"role":"user","content":content})],
                2000, Duration::from_secs(300), &self.workspace_root(), &[], "panggilan")?;
            previous = answer.clone();
            match parse_json_object(&answer) {
                Ok(raw) => {
                    let ids: HashSet<String> = employees.iter().map(|e| s(e, "id")).collect();
                    let decisions: Vec<String> = arr(&raw, "decisions").iter()
                        .filter_map(|d| d.as_str().map(|t| cut(t.trim(), 400)))
                        .filter(|d| !d.is_empty()).take(6).collect();
                    let mut seen = HashSet::new();
                    let followups: Vec<V> = arr(&raw, "followups").into_iter()
                        .filter(|f| f.is_object() && ids.contains(&s(f, "npcId")) && f["task"].is_string())
                        .map(|f| json!({"npcId": f["npcId"], "task": cut(s(&f, "task").trim(), 1000)}))
                        .filter(|f| !s(f, "task").is_empty() && seen.insert(s(f, "npcId")))
                        .collect();
                    if decisions.is_empty() {
                        last_error = "Keputusan rapat kosong".into();
                        continue;
                    }
                    return Ok(json!({"discussion": discussion, "decisions": decisions,
                        "followups": followups}));
                }
                Err(error) => last_error = error,
            }
        }
        Err(gateway("Diskusinya jalan, tapi harness utama belum mengembalikan notulen yang valid. Coba rapat lagi ya."))
    }
}

fn parse_json_object(text: &str) -> Result<V, String> {
    let cleaned = text.trim()
        .strip_prefix("```json").or_else(|| text.trim().strip_prefix("```"))
        .map(|r| r.trim()).unwrap_or(text.trim());
    let cleaned = cleaned.strip_suffix("```").map(|r| r.trim()).unwrap_or(cleaned);
    if let Ok(value) = serde_json::from_str::<V>(cleaned) { return Ok(value); }
    let start = cleaned.find('{').ok_or("JSON tidak ditemukan")?;
    let end = cleaned.rfind('}').ok_or("JSON tidak ditemukan")?;
    if end <= start { return Err("JSON tidak ditemukan".into()); }
    serde_json::from_str(&cleaned[start..=end]).map_err(|e| e.to_string())
}

/* ---------------- chat langsung, grup, notifikasi ----------------
 * Hanya pesan pemilik yang membuat pekerjaan chat. Jawaban karyawan
 * tidak pernah membangunkan rekan lain. */

fn mention_in(text: &str, name: &str) -> bool {
    let haystack = text.to_lowercase();
    let needle = format!("@{}", name.to_lowercase());
    let mut from = 0;
    while let Some(found) = haystack[from..].find(&needle) {
        let end = from + found + needle.len();
        let next = haystack[end..].chars().next();
        if next.map(|c| !(c.is_alphanumeric() || c == '_' || c == '-')).unwrap_or(true) {
            return true;
        }
        from = end;
    }
    false
}
fn mention_ids_in(text: &str, members: &[V]) -> Vec<String> {
    if mention_in(text, "semua") { return members.iter().map(|e| s(e, "id")).collect(); }
    let mut sorted: Vec<&V> = members.iter().collect();
    sorted.sort_by_key(|e| std::cmp::Reverse(s(e, "name").len()));
    sorted.into_iter().filter(|e| mention_in(text, &s(e, "name"))).map(|e| s(e, "id")).collect()
}
const CHAT_STOPWORDS: &[&str] = &[
    "yang","dan","atau","untuk","dengan","dari","ini","itu","aku","kamu","saya","tolong",
    "bisa","ada","tidak","nggak","dong","ya","di","ke","the","and","for","with","this",
    "that","please","can","you",
];
fn chat_tokens(value: &str) -> HashSet<String> {
    value.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() >= 3 && !CHAT_STOPWORDS.contains(w))
        .map(String::from).collect()
}

impl App {
    fn relevance_score(&self, text: &str, employee: &V) -> i64 {
        let wanted = chat_tokens(text);
        if wanted.is_empty() { return 0; }
        let fields = [
            (s(employee, "role"), 3),
            (s(employee, "jobdesk"), 2),
            (self.skills_for(employee).iter()
                .map(|sk| format!("{} {}", s(sk, "name"), s(sk, "description")))
                .collect::<Vec<_>>().join(" "), 2),
        ];
        fields.iter().map(|(value, weight)| {
            let tokens = chat_tokens(value);
            wanted.iter().filter(|w| tokens.contains(*w)).count() as i64 * weight
        }).sum()
    }

    /// (mentionIds, [(employeeId, reason)], notice)
    fn select_chat_responders(&self, conversation_id: &str, text: &str) -> (Vec<String>, Vec<(String, String)>, String) {
        let data = self.data();
        let member_ids = conversation_members(&data, conversation_id).unwrap_or_default();
        let members: Vec<V> = member_ids.iter()
            .filter_map(|id| arr(&data, "employees").into_iter().find(|e| s(e, "id") == *id)).collect();
        if conversation_id.starts_with("direct:") {
            return (Vec::new(),
                members.iter().map(|e| (s(e, "id"), "langsung".into())).collect(), String::new());
        }
        let group = arr(&data, "chatGroups").into_iter().find(|g| s(g, "id") == conversation_id);
        let mention_ids = mention_ids_in(text, &members);
        let mut jobs: Vec<(String, String)> = mention_ids.iter()
            .map(|id| (id.clone(), "mention".into())).collect();
        let auto = group.as_ref().map(|g| g["autoReply"].clone()).unwrap_or(json!({}));
        if auto["enabled"] != json!(true) || auto["maxResponders"].as_i64().unwrap_or(0) == 0 {
            let notice = if jobs.is_empty() {
                "Penyahut otomatis grup ini mati. Sebut @nama supaya karyawan wajib menjawab.".into()
            } else { String::new() };
            return (mention_ids, jobs, notice);
        }
        let mut relevance_text = text.to_string();
        for name in std::iter::once("semua".to_string()).chain(members.iter().map(|m| s(m, "name"))) {
            // Buang @nama supaya nama orang tidak dihitung relevansi.
            let lower = relevance_text.to_lowercase();
            let needle = format!("@{}", name.to_lowercase());
            if let Some(at) = lower.find(&needle) {
                relevance_text.replace_range(at..at + needle.len(), " ");
            }
        }
        let group = group.expect("grup ada");
        let mut relevant: Vec<(usize, i64, V)> = members.iter().enumerate()
            .filter(|(_, e)| !mention_ids.contains(&s(e, "id")))
            .map(|(index, e)| (index, self.relevance_score(&relevance_text, e), e.clone()))
            .filter(|(_, score, e)| {
                if *score == 0 { return false; }
                match parse_iso_ms(&s(&group["lastAutoReplyAt"], &s(e, "id"))) {
                    None => true,
                    Some(last) => now_ms() - last >= auto["cooldownSeconds"].as_i64().unwrap_or(120) * 1000,
                }
            }).collect();
        relevant.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        relevant.truncate(auto["maxResponders"].as_i64().unwrap_or(2).max(0) as usize);
        jobs.extend(relevant.iter().map(|(_, _, e)| (s(e, "id"), "relevan".into())));
        let notice = if jobs.is_empty() {
            "Belum ada yang relevan atau penyahutnya masih cooldown. Sebut @nama kalau satu orang wajib menjawab.".into()
        } else { String::new() };
        (mention_ids, jobs, notice)
    }

    fn capability_refusal(&self, conversation_id: &str, employee: &V, files: &[V]) -> Option<(String, Vec<String>)> {
        let capabilities = self.capabilities_for(employee);
        let need = if files.iter().any(|f| s(f, "kind") == "gambar") && capabilities["image"] != json!(true) {
            "image"
        } else if files.iter().any(|f| s(f, "kind") == "dokumen") && capabilities["file"] != json!(true) {
            "file"
        } else { return None };
        let data = self.data();
        let member_ids = conversation_members(&data, conversation_id).unwrap_or_default();
        let employees = self.employees();
        let mut ordered: Vec<&V> = employees.iter().filter(|e| member_ids.contains(&s(e, "id"))).collect();
        ordered.extend(employees.iter().filter(|e| !member_ids.contains(&s(e, "id"))));
        let colleagues: Vec<&V> = ordered.into_iter()
            .filter(|c| s(c, "id") != s(employee, "id") && self.capabilities_for(c)[need] == json!(true))
            .take(3).collect();
        let brain = format!("{}{}", s(&capabilities, "brainLabel"),
            if s(&capabilities, "model").is_empty() { String::new() }
            else { format!(", {}", s(&capabilities, "model")) });
        Some((
            [
                if need == "image" {
                    format!("Otakku ({brain}) tidak ditandai bisa melihat gambar, jadi gambarnya tidak dikirim ke aku dan aku tidak akan mengarang isinya.")
                } else {
                    format!("Otakku ({brain}) ditandai tidak menerima file, jadi dokumennya tidak kubaca.")
                },
                if colleagues.is_empty() {
                    "Belum ada rekan yang ditandai bisa menerimanya. Koreksi kemampuan model di editor karyawan kalau deteksinya salah.".into()
                } else {
                    format!("Yang bisa menerimanya: {}. Pakai tombol alihkan di bawah kalau mau.",
                        colleagues.iter().map(|c| s(c, "name")).collect::<Vec<_>>().join(", "))
                },
            ].join(" "),
            colleagues.iter().map(|c| s(c, "id")).collect(),
        ))
    }

    fn chat_history_prompt(&self, conversation_id: &str, employee: &V, through_id: i64, player_name: &str) -> String {
        let data = self.data();
        let mut messages: Vec<V> = arr(&data, "chatMessages").into_iter()
            .filter(|m| s(m, "conversationId") == conversation_id
                && m["id"].as_i64().unwrap_or(0) <= through_id).collect();
        messages.sort_by_key(|m| m["id"].as_i64().unwrap_or(0));
        if messages.len() > 30 { messages.drain(..messages.len() - 30); }
        messages.iter().map(|message| {
            let author = chat_author(&data, message, player_name);
            let files: Vec<V> = if message["id"].as_i64() == Some(through_id) { Vec::new() }
                else { str_list(message, "attachmentIds").iter()
                    .filter_map(|id| arr(&data, "chatFiles").into_iter().find(|f| s(f, "id") == *id))
                    .filter(|f| str_list(f, "recipientIds").contains(&s(employee, "id"))).collect() };
            let quoted = message["replyToId"].as_i64().and_then(|id| {
                arr(&data, "chatMessages").into_iter()
                    .find(|m| m["id"].as_i64() == Some(id) && s(m, "conversationId") == conversation_id)
            });
            let mut parts = Vec::new();
            if let Some(quoted) = quoted {
                parts.push(format!("(membalas kutipan {})", quoted_chat_text(&data, &quoted, player_name)));
            }
            let text = s(message, "text");
            parts.push(format!("{author}: {}", if text.is_empty() { "(berkas)".into() } else { text }));
            if !files.is_empty() { parts.push(attachment_prompt(&files, &[], 3000)); }
            parts.join("\n")
        }).collect::<Vec<_>>().join("\n\n")
    }

    fn employee_reply_file(&self, answer: &str, conversation_id: &str, employee: &V) -> (String, Vec<V>) {
        let Some(start) = answer.find("```nexoffice-file") else {
            return (answer.to_string(), Vec::new());
        };
        let rest = &answer[start + "```nexoffice-file".len()..];
        let Some(end) = rest.find("```") else { return (answer.to_string(), Vec::new()) };
        let body = &rest[..end];
        let text = format!("{}{}", &answer[..start], &rest[end + 3..]).trim().to_string();
        let outcome = (|| -> Result<V, String> {
            let raw: V = serde_json::from_str(body.trim()).map_err(|_| "format tidak valid".to_string())?;
            let name = safe_chat_file_name(raw.get("name")).map_err(|e| e.1)?;
            if ![".txt", ".md", ".csv", ".json"].contains(&extension_of(&name).as_str()) {
                return Err("berkas chat karyawan harus TXT, MD, CSV, atau JSON".into());
            }
            let content = s(&raw, "content");
            if content.trim().is_empty() || content.chars().count() > 500_000 {
                return Err("isi berkasnya kosong atau terlalu panjang".into());
            }
            self.save_chat_bytes(conversation_id, &name, content.as_bytes(),
                &[s(employee, "id")], "karyawan", Some(&s(employee, "id"))).map_err(|e| e.1)
        })();
        match outcome {
            Ok(file) => {
                let name = s(&file, "name");
                (if text.is_empty() { format!("Berkas {name} sudah kubuat.") } else { text }, vec![file])
            }
            Err(error) => (format!("{text}\n\nBerkas balasannya belum bisa disimpan: {error}.").trim().to_string(), Vec::new()),
        }
    }

    fn execute_chat_job(self: &Arc<Self>, job_id: &str) {
        let data = self.data();
        let job = arr(&data, "chatQueue").into_iter().find(|j| s(j, "id") == job_id);
        let employee = job.as_ref().and_then(|j| self.employee(&s(j, "employeeId")));
        let message = job.as_ref().and_then(|j| arr(&data, "chatMessages").into_iter()
            .find(|m| m["id"] == j["messageId"]));
        let outcome = (|| -> Res<()> {
            let (Some(job), Some(employee), Some(message)) = (&job, &employee, &message) else {
                self.mutate_data(|current| {
                    arr_mut(current, "chatQueue").retain(|j| s(j, "id") != job_id);
                });
                return Ok(());
            };
            if conversation_members(&self.data(), &s(job, "conversationId")).is_none() {
                self.mutate_data(|current| {
                    arr_mut(current, "chatQueue").retain(|j| s(j, "id") != job_id);
                });
                return Ok(());
            }
            let data = self.data();
            let files: Vec<V> = str_list(message, "attachmentIds").iter()
                .filter_map(|id| arr(&data, "chatFiles").into_iter().find(|f| s(f, "id") == *id))
                .filter(|f| str_list(f, "recipientIds").contains(&s(employee, "id"))).collect();
            if let Some((text, transfer)) = self.capability_refusal(&s(job, "conversationId"), employee, &files) {
                self.mutate_data(|current| {
                    arr_mut(current, "chatQueue").retain(|j| s(j, "id") != job_id);
                    add_chat_message(current, json!({"conversationId": job["conversationId"],
                        "authorType": "karyawan", "employeeId": employee["id"], "text": text,
                        "transferToIds": transfer, "sourceMessageId": message["id"]}));
                });
                return Ok(());
            }
            let capabilities = self.capabilities_for(employee);
            let images = if capabilities["image"] == json!(true) {
                self.image_payloads(&files.iter().filter(|f| s(f, "kind") == "gambar")
                    .cloned().collect::<Vec<_>>())
            } else { Vec::new() };
            let group = arr(&data, "chatGroups").into_iter()
                .find(|g| s(g, "id") == s(job, "conversationId"));
            let player_name = {
                let own = s(job, "playerName");
                if !own.is_empty() { own }
                else { let p = s(&data["profile"], "displayName");
                    if p.is_empty() { "Pemilik".into() } else { p } }
            };
            let mut system = vec![self.employee_system(employee, &player_name)];
            if let Some(group) = &group {
                if !s(group, "memory").trim().is_empty() {
                    system.push(format!("\nMemori grup {}:\n{}", s(group, "name"), s(group, "memory").trim()));
                }
            }
            system.push(String::new());
            system.push(match &group {
                Some(group) => format!("Kamu ada di grup {}{}. Anggota tetapnya: {}.",
                    s(group, "name"),
                    if s(group, "roomName").is_empty() { String::new() }
                        else { format!(" untuk {}", s(group, "roomName")) },
                    conversation_members(&data, &s(group, "id")).unwrap_or_default().iter()
                        .filter_map(|id| self.employee(id).map(|e| s(&e, "name")))
                        .collect::<Vec<_>>().join(", ")),
                None => "Ini chat langsung dengan pemilik kantor.".into(),
            });
            system.push(match s(job, "reason").as_str() {
                "mention" => "Pemilik menyebut @namamu, jadi kamu wajib menjawab pesan terakhirnya.".into(),
                "relevan" => "Kamu dipilih karena pesan pemilik relevan dengan jobdesk atau skill-mu. Jawab hanya bagian yang memang bidangmu.".into(),
                _ => "Jawab pesan terakhir pemilik.".into(),
            });
            system.extend([
                "Jangan memulai obrolan dengan rekan lain dan jangan menjawab atas nama mereka. Karyawan di kantor ini tidak chat sesama mereka tanpa pemilik; delegasi hanya terjadi di dalam tugas.".into(),
                "Chat ini tanpa alat file, terminal, atau MCP. Jangan mengaku sudah membuka berkas lain, mengubah file, atau menjalankan sesuatu. Kalau pekerjaannya perlu alat atau hasil lengkap, minta pemilik mengirimnya sebagai Tugas dari chat ini.".into(),
                "Kalau pemilik meminta satu berkas teks jadi di chat, kamu boleh menyertakan tepat satu blok ```nexoffice-file dengan JSON {\"name\":\"hasil.md\",\"content\":\"isi lengkap\"}```. Nama harus berakhiran .txt, .md, .csv, atau .json. Jangan pakai blok itu kalau berkas tidak diminta.".into(),
                "Jawab konkret dan rapi dibaca di HP. Ikuti bahasa pemilik. Jangan mengarang isi berkas, gambar, fakta terkini, angka, atau URL.".into(),
            ]);
            let voice = job["voice"] == json!(true);
            let prompt = [
                "Riwayat percakapan sampai pesan pemilik yang harus kamu jawab:".to_string(),
                self.chat_history_prompt(&s(job, "conversationId"), employee,
                    message["id"].as_i64().unwrap_or(0), &player_name),
                attachment_prompt(&files, &images, 24_000),
                if voice && capabilities["voice"] != json!(true) {
                    "Pemilik meminta balasan voice, tapi otakmu tidak ditandai bisa voice. Awali dengan mengatakan itu singkat, lalu jawab dengan teks.".into()
                } else { String::new() },
                "Tulis balasanmu sekarang, hanya sebagai dirimu.".into(),
            ].into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join("\n\n");
            let answer = self.call_brain(&self.brain_id_for(employee), None,
                &system.into_iter().filter(|l| !l.is_empty()).collect::<Vec<_>>().join("\n"),
                &[json!({"role":"user","content":prompt})],
                1800, Duration::from_secs(300), &self.workspace_for(employee), &images, "panggilan")?;
            let (text, reply_files) = self.employee_reply_file(&answer, &s(job, "conversationId"), employee);
            self.mutate_data(|current| {
                arr_mut(current, "chatQueue").retain(|j| s(j, "id") != job_id);
                for file in &reply_files { arr_mut(current, "chatFiles").push(file.clone()); }
                add_chat_message(current, json!({"conversationId": job["conversationId"],
                    "authorType": "karyawan", "employeeId": employee["id"],
                    "text": cut(&text, 60_000),
                    "attachmentIds": reply_files.iter().map(|f| s(f, "id")).collect::<Vec<_>>(),
                    "voice": voice && capabilities["voice"] == json!(true),
                    "sourceMessageId": message["id"]}));
            });
            Ok(())
        })();
        if let Err(error) = outcome {
            self.mutate_data(|current| {
                arr_mut(current, "chatQueue").retain(|j| s(j, "id") != job_id);
                if let (Some(job), Some(employee)) = (&job, &employee) {
                    if conversation_members(current, &s(job, "conversationId")).is_some() {
                        add_chat_message(current, json!({"conversationId": job["conversationId"],
                            "authorType": "sistem", "employeeId": employee["id"], "kind": "status",
                            "text": format!("{} belum bisa menjawab: {}", s(employee, "name"), error.1)}));
                    }
                }
            });
        }
        if let Some(employee) = &employee {
            self.running.lock().expect("jalan").remove(&s(employee, "id"));
        }
        self.pump_tasks();
        self.pump_chat_queue();
    }

    fn pump_chat_queue(self: &Arc<Self>) {
        let mut queued: Vec<V> = arr(&self.data(), "chatQueue").into_iter()
            .filter(|j| s(j, "status") == "antrean").collect();
        queued.sort_by(|a, b| a["messageId"].as_i64().cmp(&b["messageId"].as_i64())
            .then(s(a, "createdAt").cmp(&s(b, "createdAt"))));
        for job in queued {
            let Some(employee) = self.employee(&s(&job, "employeeId")) else { continue };
            let id = s(&employee, "id");
            if self.running.lock().expect("jalan").contains(&id) { continue; }
            if arr(&self.data(), "tasks").iter()
                .any(|t| s(t, "npcId") == id && s(t, "status") == "dikerjakan") { continue; }
            if self.effective_brain(&self.brain_id_for(&employee), None)
                .map(|b| !brain_missing(&b).is_empty()).unwrap_or(true) { continue; }
            if !self.running.lock().expect("jalan").insert(id.clone()) { continue; }
            let job_id = s(&job, "id");
            let started = self.mutate_data(|current| {
                let Some(row) = arr_mut(current, "chatQueue").iter_mut()
                    .find(|j| s(j, "id") == job_id && s(j, "status") == "antrean") else { return false };
                set(row, "status", json!("dikerjakan"));
                let (message_id, employee_id) = (row["messageId"].as_i64().unwrap_or(0), s(row, "employeeId"));
                mark_chat_message_read(current, message_id, &employee_id);
                true
            });
            if !started {
                self.running.lock().expect("jalan").remove(&id);
                continue;
            }
            let app = self.clone();
            std::thread::spawn(move || app.execute_chat_job(&job_id));
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn send_chat(
        self: &Arc<Self>, conversation_id: &str, text: &str, player_name: &str,
        uploads: Option<&V>, existing_files: Vec<V>, mode: &str, task_employee_id: &str,
        voice_reply: bool, forced_employee_id: &str, reply_to_id: Option<i64>,
    ) -> Res<V> {
        let data = self.data();
        let members = conversation_members(&data, conversation_id).filter(|m| !m.is_empty())
            .ok_or_else(|| not_found("Percakapannya tidak ketemu atau anggotanya sudah tidak ada."))?;
        let quoted = match reply_to_id {
            None => None,
            Some(id) => Some(arr(&data, "chatMessages").into_iter()
                .find(|m| m["id"].as_i64() == Some(id) && s(m, "conversationId") == conversation_id)
                .ok_or_else(|| bad("Pesan yang dikutip tidak ada di percakapan ini."))?),
        };
        let task_employee = if mode == "tugas" {
            let wanted = if task_employee_id.is_empty() { members[0].clone() } else { task_employee_id.into() };
            Some(self.employee(&wanted)
                .filter(|e| members.contains(&s(e, "id")))
                .ok_or_else(|| bad("Pilih karyawan anggota percakapan ini untuk tugasnya."))?)
        } else { None };
        let recipient_ids = task_employee.as_ref()
            .map(|e| vec![s(e, "id")]).unwrap_or_else(|| members.clone());
        let new_files = self.save_chat_uploads(uploads, conversation_id, &recipient_ids)?;
        let mut files = existing_files.clone();
        files.extend(new_files.clone());
        if text.is_empty() && files.is_empty() {
            return Err(bad("Tulis pesan atau pilih berkas dulu."));
        }
        let transcript = files.iter().map(|f| s(f, "transcript"))
            .filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n");
        let effective_text = if text.is_empty() { transcript } else { text.to_string() };
        let voice_without_transcript = text.is_empty()
            && files.iter().any(|f| s(f, "kind") == "voice" && s(f, "transcript").is_empty());
        let (mention_ids, jobs, mut notice) = if mode == "pesan" && !voice_without_transcript {
            if !forced_employee_id.is_empty() {
                (vec![forced_employee_id.to_string()],
                 vec![(forced_employee_id.to_string(), "mention".into())], String::new())
            } else {
                self.select_chat_responders(conversation_id, &effective_text)
            }
        } else { (Vec::new(), Vec::new(), String::new()) };
        let refusal = task_employee.as_ref().filter(|_| !voice_without_transcript)
            .and_then(|e| self.capability_refusal(conversation_id, e, &files));
        if voice_without_transcript {
            notice = files.iter().find(|f| s(f, "kind") == "voice")
                .map(|f| s(f, "extractionNote")).filter(|n| !n.is_empty())
                .unwrap_or_else(|| "Voice note tersimpan, tapi transkrip lokalnya belum ada.".into());
        } else {
            let waiting: Vec<String> = jobs.iter()
                .filter_map(|(id, _)| self.employee(id))
                .map(|e| { let status = self.chat_status_for(&e); (e, status) })
                .filter(|(_, status)| !chat_can_run_now(status))
                .map(|(e, status)| format!("{} {}; pesanmu masuk antrean.",
                    s(&e, "name"), s(&status, "label").to_lowercase()))
                .collect();
            if !waiting.is_empty() {
                notice = waiting.join(" ");
            } else if let Some(employee) = &task_employee {
                let status = self.chat_status_for(employee);
                if !chat_can_run_now(&status) && refusal.is_none() {
                    notice = format!("{} {}; tugasnya masuk antrean.",
                        s(employee, "name"), s(&status, "label").to_lowercase());
                }
            }
        }
        let result = self.mutate_data(|current| {
            for file in &new_files { arr_mut(current, "chatFiles").push(file.clone()); }
            for file in &existing_files {
                if let Some(row) = arr_mut(current, "chatFiles").iter_mut()
                    .find(|f| s(f, "id") == s(file, "id")) {
                    let mut recipients = str_list(row, "recipientIds");
                    for id in &recipient_ids {
                        if !recipients.contains(id) { recipients.push(id.clone()); }
                    }
                    set(row, "recipientIds", json!(recipients));
                }
            }
            let mut message = add_chat_message(current, json!({
                "conversationId": conversation_id, "authorType": "bos", "text": text,
                "attachmentIds": files.iter().map(|f| s(f, "id")).collect::<Vec<_>>(),
                "mentionIds": mention_ids,
                "replyToId": quoted.as_ref().map(|q| q["id"].clone()).unwrap_or(V::Null),
                "kind": if mode == "tugas" && refusal.is_none() && !voice_without_transcript { "tugas" } else { "pesan" },
            }));
            let mut task = V::Null;
            if let (Some(employee), Some((refusal_text, transfer))) = (&task_employee, &refusal) {
                mark_chat_message_read(current, message["id"].as_i64().unwrap_or(0), &s(employee, "id"));
                add_chat_message(current, json!({"conversationId": conversation_id,
                    "authorType": "karyawan", "employeeId": employee["id"],
                    "text": refusal_text, "transferToIds": transfer,
                    "sourceMessageId": message["id"]}));
            } else if let Some(employee) = &task_employee {
                if !voice_without_transcript {
                    let mut brief = if effective_text.is_empty() {
                        "Kerjakan berkas yang terlampir di chat.".to_string()
                    } else { effective_text.clone() };
                    if let Some(quoted) = &quoted {
                        brief.push_str(&format!("\n\nKonteks kutipan dari chat: {}",
                            quoted_chat_text(current, quoted, player_name)));
                    }
                    task = add_task(current, json!({"npcId": employee["id"],
                        "brief": cut(&brief, 4000),
                        "harnessId": self.brain_id_for(employee), "playerName": player_name,
                        "source": "chat", "chatConversationId": conversation_id,
                        "chatMessageId": message["id"],
                        "chatAttachmentIds": files.iter().map(|f| s(f, "id")).collect::<Vec<_>>()}));
                    set(&mut message, "taskId", task["id"].clone());
                    if let Some(row) = arr_mut(current, "chatMessages").iter_mut()
                        .find(|m| m["id"] == message["id"]) {
                        set(row, "taskId", task["id"].clone());
                    }
                }
            }
            let queued: Vec<V> = jobs.iter().map(|(employee_id, reason)| {
                let row = json!({"id": uuid(), "conversationId": conversation_id,
                    "messageId": message["id"], "employeeId": employee_id, "reason": reason,
                    "voice": voice_reply, "playerName": player_name, "status": "antrean",
                    "createdAt": now_iso()});
                arr_mut(current, "chatQueue").push(row.clone());
                if reason == "relevan" {
                    if let Some(group) = arr_mut(current, "chatGroups").iter_mut()
                        .find(|g| s(g, "id") == conversation_id) {
                        let mut last = group["lastAutoReplyAt"].clone();
                        if !last.is_object() { last = json!({}); }
                        set(&mut last, employee_id, row["createdAt"].clone());
                        set(group, "lastAutoReplyAt", last);
                    }
                }
                row
            }).collect();
            json!({"message": message, "task": task, "queued": queued})
        });
        self.pump_tasks();
        self.pump_chat_queue();
        let mut result = result;
        set(&mut result, "notice", json!(notice));
        Ok(result)
    }
}

fn chat_author(current: &V, message: &V, player_name: &str) -> String {
    match s(message, "authorType").as_str() {
        "bos" => player_name.to_string(),
        "sistem" => "Kantor".into(),
        _ => arr(current, "employees").into_iter()
            .find(|e| s(e, "id") == s(message, "employeeId"))
            .map(|e| s(&e, "name")).unwrap_or_else(|| "Karyawan lama".into()),
    }
}
fn quoted_chat_text(current: &V, message: &V, player_name: &str) -> String {
    let body = s(message, "text");
    let body = collapse_ws(if body.is_empty() { "(berkas terlampir)" } else { &body });
    format!("{}: \"{}\"", chat_author(current, message, player_name), cut(&body, 500))
}

/* ---------------- HTTP lokal ---------------- */

struct Response {
    status: u16, content_type: String, body: Vec<u8>, headers: Vec<(String, String)>,
}
fn json_response(status: u16, value: V) -> Response {
    Response { status, content_type: "application/json; charset=utf-8".into(),
        body: value.to_string().into_bytes(),
        headers: vec![("Cache-Control".into(), "no-store".into())] }
}

fn brain_draft(id: &str, raw: &V) -> Res<V> {
    let def = brain_def(id).ok_or_else(|| bad("Harness tidak dikenal."))?;
    let draft = if raw.is_object() { raw.clone() } else { json!({}) };
    let api_key = draft["apiKey"].as_str().unwrap_or("").trim().to_string();
    if api_key.len() > 1000 { return Err(bad(format!("Kunci {} terlalu panjang.", def.label))); }
    Ok(json!({
        "model": clean_opt(&draft, "model", &format!("Model {}", def.label), 200)?,
        "baseUrl": validate_base_url(&s(&draft, "baseUrl"), def.default_base_url)?,
        "format": if ["openai", "anthropic"].contains(&s(&draft, "format").as_str()) {
            s(&draft, "format") } else { "openai".into() },
        "command": clean_opt(&draft, "command", &format!("Perintah {}", def.label), 500)?,
        "agentId": clean_opt(&draft, "agentId", "Agent OpenBot", 200)?,
        "automationDir": clean_opt(&draft, "automationDir", "Folder automation OpenBot", 500)?,
        "apiKey": api_key, "clearApiKey": draft["clearApiKey"] == json!(true),
    }))
}

/// Satu preset katalog plus isian pemilik menjadi pengaturan server MCP
/// yang sama bentuknya dengan server manual. Preset OAuth saja tidak
/// pernah menjadi server.
fn build_mcp_preset_server(preset: &V, values: &V) -> Result<V, String> {
    if preset["oauthOnly"] == json!(true) {
        return Err(format!("{} perlu login OAuth yang belum bisa diselesaikan nexoffice, jadi belum bisa disambungkan dari sini.", s(preset, "name")));
    }
    let mut server = json!({"name": preset["name"], "transport": preset["transport"],
        "command": s(preset, "command"), "args": arr(preset, "args"), "env": {},
        "url": s(preset, "url"), "token": "", "headers": {}});
    for field in arr(preset, "fields") {
        let value = s(values, &s(&field, "id")).trim().to_string();
        if value.is_empty() {
            if field["required"] == json!(true) {
                return Err(format!("{} belum diisi.", s(&field, "label")));
            }
            continue;
        }
        match s(&field, "target").as_str() {
            "token" => set(&mut server, "token", json!(value)),
            "env" => {
                let mut env = server["env"].clone();
                for key in str_list(&field, "env") { set(&mut env, &key, json!(value)); }
                set(&mut server, "env", env);
            }
            "header" => {
                let mut headers = server["headers"].clone();
                set(&mut headers, &s(&field, "header"), json!(value));
                set(&mut server, "headers", headers);
            }
            "arg" => arr_mut(&mut server, "args").push(json!(value)),
            "argFlag" => {
                arr_mut(&mut server, "args").push(json!(s(&field, "flag")));
                arr_mut(&mut server, "args").push(json!(value));
            }
            "query" => {
                let url = s(&server, "url");
                let joiner = if url.contains('?') { "&" } else { "?" };
                set(&mut server, "url",
                    json!(format!("{url}{joiner}{}={}", s(&field, "query"), url_encode(&value))));
            }
            _ => {}
        }
    }
    Ok(server)
}

fn path_id(path: &str, prefix: &str, suffix: &str) -> Option<String> {
    let rest = path.strip_prefix(prefix)?.strip_suffix(suffix)?;
    (!rest.is_empty() && !rest.contains('/')).then(|| url_decode(rest))
}
fn path_number(path: &str, prefix: &str, suffix: &str) -> Option<i64> {
    path_id(path, prefix, suffix)?.parse().ok()
}

fn handle_api(app: &Arc<App>, method: &str, path: &str, query: &str, body: &V) -> Res<Response> {
    let ok = |value: V| Ok(json_response(200, value));
    let created = |value: V| Ok(json_response(201, value));

    if method == "GET" && path == "/api/health" {
        return ok(json!({"ok": true, "name": "nexoffice", "version": VERSION}));
    }
    if method == "GET" && path == "/api/office/boot" {
        return ok(app.office_boot());
    }
    if method == "GET" && path == "/api/office" {
        let data = app.data();
        let mut notes = arr(&data, "notes");
        notes.sort_by_key(|n| n["id"].as_i64().unwrap_or(0));
        let mut tasks = arr(&data, "tasks");
        tasks.sort_by_key(|t| std::cmp::Reverse(t["id"].as_i64().unwrap_or(0)));
        tasks.truncate(200);
        let mut meetings = arr(&data, "meetings");
        meetings.sort_by_key(|m| std::cmp::Reverse(m["id"].as_i64().unwrap_or(0)));
        meetings.truncate(50);
        return ok(json!({
            "profile": data["profile"], "employees": data["employees"], "notes": notes,
            "tasks": tasks, "meetings": meetings, "skills": app.all_skills(),
            "mcpServers": arr(&app.config(), "mcpServers").iter()
                .map(|s| app.mcp_server_view(s)).collect::<Vec<_>>(),
            "officeMemory": data["officeMemory"],
            "approvals": app.approvals.lock().expect("izin").values()
                .map(|a| a.card.clone()).collect::<Vec<_>>(),
            "harness": app.harness_status(), "chat": app.chat_view(&data),
        }));
    }
    if method == "PUT" && path == "/api/profile" {
        let profile = validate_profile(body)?;
        app.mutate_data(|current| set(current, "profile", profile.clone()));
        return ok(json!({"profile": profile}));
    }
    if method == "PUT" && path == "/api/memory" {
        let memory = clean_opt(body, "officeMemory", "Memori kantor", MAX_MEMORY)?;
        app.mutate_data(|current| set(current, "officeMemory", json!(memory.clone())));
        return ok(json!({"officeMemory": memory}));
    }
    if let Some(id) = path_id(path, "/api/approvals/", "") {
        if method == "POST" {
            let card = app.approvals.lock().expect("izin").remove(&id)
                .ok_or_else(|| not_found("Kartu izinnya sudah tidak ada. Mungkin tugasnya sudah berhenti."))?;
            let approved = body["approved"] == json!(true);
            let _ = card.answer.send(approved);
            return ok(json!({"ok": true, "approved": approved}));
        }
    }
    if method == "POST" && path == "/api/employees" {
        let input = app.validate_employee(body)?;
        let employee = app.mutate_data(|current| -> Res<V> {
            if arr(current, "employees").len() >= MAX_EMPLOYEES {
                return Err(bad("Kantor ini menampung maksimal 8 karyawan, sesuai kursi ruang rapat."));
            }
            let now = now_iso();
            let mut created = json!({"id": uuid(), "createdAt": now, "updatedAt": now});
            if let Some(map) = input.as_object() {
                for (key, value) in map { set(&mut created, key, value.clone()); }
            }
            arr_mut(current, "employees").push(created.clone());
            Ok(created)
        })?;
        let _ = std::fs::create_dir_all(app.workspace_for(&employee));
        return created(json!({"employee": employee}));
    }
    if let Some(id) = path_id(path, "/api/employees/", "") {
        if method == "PUT" {
            let input = app.validate_employee(body)?;
            let employee = app.mutate_data(|current| -> Res<V> {
                let existing = arr_mut(current, "employees").iter_mut().find(|e| s(e, "id") == id)
                    .ok_or_else(|| not_found("Karyawannya tidak ketemu."))?;
                if let Some(map) = input.as_object() {
                    for (key, value) in map { set(existing, key, value.clone()); }
                }
                set(existing, "updatedAt", json!(now_iso()));
                Ok(existing.clone())
            })?;
            return ok(json!({"employee": employee}));
        }
        if method == "DELETE" {
            app.mutate_data(|current| -> Res<()> {
                let before = arr(current, "employees").len();
                arr_mut(current, "employees").retain(|e| s(e, "id") != id);
                if arr(current, "employees").len() == before {
                    return Err(not_found("Karyawannya tidak ketemu."));
                }
                for group in arr_mut(current, "chatGroups") {
                    let members: Vec<String> = str_list(group, "memberIds")
                        .into_iter().filter(|m| m != &id).collect();
                    set(group, "memberIds", json!(members));
                    if let Some(map) = group["lastAutoReplyAt"].as_object_mut() { map.remove(&id); }
                }
                arr_mut(current, "chatQueue").retain(|j| s(j, "employeeId") != id);
                Ok(())
            })?;
            return ok(json!({"ok": true}));
        }
    }
    if method == "POST" && path == "/api/notes" {
        let text = clean_string(body.get("text"), "Catatan", 1, 280)?;
        let color = choice(body.get("color"), NOTE_COLORS, "Warna catatan")?;
        let note = app.mutate_data(|current| {
            let note = json!({"id": next_counter(current, "note"), "text": text,
                "color": color, "createdAt": now_iso()});
            arr_mut(current, "notes").push(note.clone());
            note
        });
        return created(json!({"note": note}));
    }
    if let Some(id) = path_number(path, "/api/notes/", "") {
        if method == "PUT" {
            let text = clean_string(body.get("text"), "Catatan", 1, 280)?;
            let color = choice(body.get("color"), NOTE_COLORS, "Warna catatan")?;
            app.mutate_data(|current| -> Res<()> {
                let note = arr_mut(current, "notes").iter_mut().find(|n| n["id"].as_i64() == Some(id))
                    .ok_or_else(|| not_found("Catatannya tidak ketemu."))?;
                set(note, "text", json!(text));
                set(note, "color", json!(color));
                Ok(())
            })?;
            return ok(json!({"ok": true}));
        }
        if method == "DELETE" {
            app.mutate_data(|current| arr_mut(current, "notes").retain(|n| n["id"].as_i64() != Some(id)));
            return ok(json!({"ok": true}));
        }
    }
    if method == "POST" && path == "/api/skills" {
        let input = app.validate_skill(body)?;
        let skill = app.mutate_data(|current| -> Res<V> {
            if arr(current, "skills").len() >= MAX_SKILLS {
                return Err(bad(format!("Kantor ini menyimpan maksimal {MAX_SKILLS} skill sendiri.")));
            }
            let mut created = json!({"id": uuid(), "example": false});
            if let Some(map) = input.as_object() {
                for (key, value) in map { set(&mut created, key, value.clone()); }
            }
            arr_mut(current, "skills").push(created.clone());
            Ok(created)
        })?;
        return created(json!({"skill": skill}));
    }
    if let Some(id) = path_id(path, "/api/skills/", "") {
        if method == "PUT" {
            let input = app.validate_skill(body)?;
            let skill = app.mutate_data(|current| -> Res<V> {
                let existing = arr_mut(current, "skills").iter_mut().find(|sk| s(sk, "id") == id)
                    .ok_or_else(|| not_found("Skill sendiri itu tidak ketemu. Skill contoh tidak bisa diedit."))?;
                if let Some(map) = input.as_object() {
                    for (key, value) in map { set(existing, key, value.clone()); }
                }
                Ok(existing.clone())
            })?;
            return ok(json!({"skill": skill}));
        }
        if method == "DELETE" {
            app.mutate_data(|current| -> Res<()> {
                let before = arr(current, "skills").len();
                arr_mut(current, "skills").retain(|sk| s(sk, "id") != id);
                if arr(current, "skills").len() == before {
                    return Err(not_found("Skill sendiri itu tidak ketemu. Skill contoh tidak bisa dihapus."));
                }
                for employee in arr_mut(current, "employees") {
                    let kept: Vec<String> = str_list(employee, "skillIds")
                        .into_iter().filter(|sk| sk != &id).collect();
                    set(employee, "skillIds", json!(kept));
                }
                Ok(())
            })?;
            return ok(json!({"ok": true}));
        }
    }
    if let Some(preset_id) = path_id(path, "/api/mcp/catalog/", "/connect") {
        if method == "POST" {
            // Perintah atau endpoint dari preset, bukan dari browser;
            // browser hanya mengirim token, kunci, atau foldernya.
            let preset = app.mcp_catalog.iter().find(|p| s(p, "id") == preset_id).cloned()
                .ok_or_else(|| not_found("Preset MCP-nya tidak ketemu."))?;
            let values = if body["values"].is_object() { body["values"].clone() } else { json!({}) };
            let built = build_mcp_preset_server(&preset, &values).map_err(bad)?;
            let input = validate_mcp_server(&built)?;
            let employee_ids: Vec<String> = arr(body, "employeeIds").iter()
                .filter_map(|id| id.as_str().map(String::from))
                .filter(|id| app.employee(id).is_some()).collect();
            let saved = app.mutate_config(|current| -> Res<V> {
                let now = now_iso();
                if let Some(existing) = arr_mut(current, "mcpServers").iter_mut()
                    .find(|sv| s(sv, "presetId") == preset_id) {
                    if let Some(map) = input.as_object() {
                        for (key, value) in map { set(existing, key, value.clone()); }
                    }
                    set(existing, "presetId", json!(preset_id));
                    set(existing, "updatedAt", json!(now));
                    return Ok(existing.clone());
                }
                if arr(current, "mcpServers").len() >= MAX_MCP_SERVERS {
                    return Err(bad(format!("Kantor ini menampung maksimal {MAX_MCP_SERVERS} server MCP.")));
                }
                let mut id = preset_id.clone();
                let mut n = 2;
                while arr(current, "mcpServers").iter().any(|sv| s(sv, "id") == id) {
                    id = format!("{preset_id}-{n}");
                    n += 1;
                }
                let mut server = json!({"id": id, "presetId": preset_id, "tools": [],
                    "lastError": "", "createdAt": now, "updatedAt": now});
                if let Some(map) = input.as_object() {
                    for (key, value) in map { set(&mut server, key, value.clone()); }
                }
                arr_mut(current, "mcpServers").push(server.clone());
                Ok(server)
            })?;
            // Tes koneksinya membaca alatnya beneran; gagal tetap tersimpan
            // dengan alasannya, statusnya Gagal, bukan terhubung.
            let _ = app.refresh_mcp_server(&s(&saved, "id"));
            let tested = arr(&app.config(), "mcpServers").into_iter()
                .find(|sv| s(sv, "id") == s(&saved, "id")).unwrap_or(saved);
            let mut assigned = Vec::new();
            if s(&tested, "lastError").is_empty() && !arr(&tested, "tools").is_empty()
                && !employee_ids.is_empty() {
                let keys: Vec<String> = arr(&tested, "tools").iter()
                    .map(|t| format!("mcp:{}:{}", s(&tested, "id"), s(t, "name"))).collect();
                assigned = app.mutate_data(|current| {
                    let mut assigned = Vec::new();
                    for employee in arr_mut(current, "employees") {
                        if !employee_ids.contains(&s(employee, "id")) { continue; }
                        let mut tools = str_list(employee, "mcpTools");
                        for key in &keys { if !tools.contains(key) { tools.push(key.clone()); } }
                        set(employee, "mcpTools", json!(tools));
                        assigned.push(s(employee, "id"));
                    }
                    assigned
                });
            }
            return created(json!({"server": app.mcp_server_view(&tested),
                "assignedEmployeeIds": assigned}));
        }
    }
    if method == "POST" && path == "/api/mcp/servers" {
        let input = validate_mcp_server(body)?;
        let server = app.mutate_config(|current| -> Res<V> {
            if arr(current, "mcpServers").len() >= MAX_MCP_SERVERS {
                return Err(bad(format!("Kantor ini menampung maksimal {MAX_MCP_SERVERS} server MCP.")));
            }
            let slug: String = s(&input, "name").to_lowercase().chars()
                .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
            let slug = cut(slug.trim_matches('-'), 32);
            let slug = if slug.is_empty() { "mcp".to_string() } else { slug };
            let mut id = slug.clone();
            let mut n = 2;
            while arr(current, "mcpServers").iter().any(|sv| s(sv, "id") == id) {
                id = format!("{slug}-{n}");
                n += 1;
            }
            let now = now_iso();
            let mut server = json!({"id": id, "tools": [], "lastError": "",
                "createdAt": now, "updatedAt": now});
            if let Some(map) = input.as_object() {
                for (key, value) in map { set(&mut server, key, value.clone()); }
            }
            arr_mut(current, "mcpServers").push(server.clone());
            Ok(server)
        })?;
        let _ = app.refresh_mcp_server(&s(&server, "id"));
        let saved = arr(&app.config(), "mcpServers").into_iter()
            .find(|sv| s(sv, "id") == s(&server, "id")).unwrap_or(server);
        return created(json!({"server": app.mcp_server_view(&saved)}));
    }
    if let Some(id) = path_id(path, "/api/mcp/servers/", "/refresh") {
        if method == "POST" {
            let server = app.refresh_mcp_server(&id)?;
            return ok(json!({"server": app.mcp_server_view(&server)}));
        }
    }
    if let Some(id) = path_id(path, "/api/mcp/servers/", "") {
        if method == "DELETE" {
            app.mutate_config(|current| -> Res<()> {
                let before = arr(current, "mcpServers").len();
                arr_mut(current, "mcpServers").retain(|sv| s(sv, "id") != id);
                if arr(current, "mcpServers").len() == before {
                    return Err(not_found("Server MCP-nya tidak ketemu."));
                }
                Ok(())
            })?;
            app.mutate_data(|current| {
                for employee in arr_mut(current, "employees") {
                    let kept: Vec<String> = str_list(employee, "mcpTools").into_iter()
                        .filter(|k| !k.starts_with(&format!("mcp:{id}:"))).collect();
                    set(employee, "mcpTools", json!(kept));
                }
                for skill in arr_mut(current, "skills") {
                    let kept: Vec<String> = str_list(skill, "tools").into_iter()
                        .filter(|k| !k.starts_with(&format!("mcp:{id}:"))).collect();
                    set(skill, "tools", json!(kept));
                }
            });
            return ok(json!({"ok": true}));
        }
    }
    if method == "POST" && path == "/api/chat/groups" {
        let input = app.validate_chat_group(body)?;
        let group = app.mutate_data(|current| -> Res<V> {
            if arr(current, "chatGroups").len() >= MAX_CHAT_GROUPS {
                return Err(bad(format!("Kantor ini menyimpan maksimal {MAX_CHAT_GROUPS} grup chat.")));
            }
            let now = now_iso();
            let mut created = json!({"id": uuid(), "memory": "", "lastAutoReplyAt": {},
                "createdAt": now, "updatedAt": now});
            if let Some(map) = input.as_object() {
                for (key, value) in map { set(&mut created, key, value.clone()); }
            }
            arr_mut(current, "chatGroups").push(created.clone());
            Ok(created)
        })?;
        return created(json!({"group": group}));
    }
    if let Some(id) = path_id(path, "/api/chat/groups/", "") {
        if method == "PUT" {
            let input = app.validate_chat_group(body)?;
            let group = app.mutate_data(|current| -> Res<V> {
                let existing = arr_mut(current, "chatGroups").iter_mut().find(|g| s(g, "id") == id)
                    .ok_or_else(|| not_found("Grup chatnya tidak ketemu."))?;
                if let Some(map) = input.as_object() {
                    for (key, value) in map { set(existing, key, value.clone()); }
                }
                set(existing, "updatedAt", json!(now_iso()));
                let group = existing.clone();
                let members = str_list(&input, "memberIds");
                arr_mut(current, "chatQueue").retain(|j| s(j, "conversationId") != id
                    || members.contains(&s(j, "employeeId")));
                Ok(group)
            })?;
            return ok(json!({"group": group}));
        }
        if method == "DELETE" {
            let stored = app.mutate_data(|current| -> Res<Vec<String>> {
                let before = arr(current, "chatGroups").len();
                arr_mut(current, "chatGroups").retain(|g| s(g, "id") != id);
                if arr(current, "chatGroups").len() == before {
                    return Err(not_found("Grup chatnya tidak ketemu."));
                }
                let stored: Vec<String> = arr(current, "chatFiles").iter()
                    .filter(|f| s(f, "conversationId") == id).map(|f| s(f, "storedName")).collect();
                arr_mut(current, "chatMessages").retain(|m| s(m, "conversationId") != id);
                arr_mut(current, "chatFiles").retain(|f| s(f, "conversationId") != id);
                arr_mut(current, "chatQueue").retain(|j| s(j, "conversationId") != id);
                arr_mut(current, "notifications").retain(|n| s(n, "conversationId") != id);
                Ok(stored)
            })?;
            for name in stored {
                if let Some(base) = Path::new(&name).file_name() {
                    let _ = std::fs::remove_file(app.chat_files_dir().join(base));
                }
            }
            return ok(json!({"ok": true}));
        }
    }
    if method == "POST" && path == "/api/chat/messages" {
        let conversation_id = clean_string(body.get("conversationId"), "Percakapan", 1, 160)?;
        let text = clean_opt(body, "text", "Pesan", 4000)?;
        let player_name = player_name_of(body)?;
        let mode = match s(body, "mode").as_str() {
            "tugas" => "tugas",
            "pesan" | "" => "pesan",
            _ => return Err(bad("Mode chat tidak dikenal.")),
        };
        let reply_to = match body.get("replyToId") {
            None | Some(V::Null) => None,
            Some(value) => Some(value.as_i64().filter(|id| *id > 0)
                .ok_or_else(|| bad("Kutipan pesannya tidak valid."))?),
        };
        let result = app.send_chat(&conversation_id, &text, &player_name, body.get("files"),
            Vec::new(), mode, &s(body, "taskEmployeeId"),
            body["voiceReply"] == json!(true), "", reply_to)?;
        return created(result);
    }
    if let Some(conversation_id) = path_id(path, "/api/chat/conversations/", "/read") {
        if method == "POST" {
            app.mutate_data(|current| {
                let now = now_iso();
                for message in arr_mut(current, "chatMessages") {
                    if s(message, "conversationId") == conversation_id && message["readAt"].is_null() {
                        set(message, "readAt", json!(now.clone()));
                    }
                }
                for item in arr_mut(current, "notifications") {
                    if s(item, "conversationId") == conversation_id && s(item, "type") == "pesan"
                        && item["readAt"].is_null() {
                        set(item, "readAt", json!(now.clone()));
                    }
                }
            });
            return ok(json!({"ok": true}));
        }
    }
    if let Some(id) = path_number(path, "/api/chat/messages/", "/transfer") {
        if method == "POST" {
            let data = app.data();
            let refusal = arr(&data, "chatMessages").into_iter()
                .find(|m| m["id"].as_i64() == Some(id))
                .ok_or_else(|| not_found("Pesannya tidak ketemu."))?;
            let source = refusal["sourceMessageId"].as_i64()
                .and_then(|sid| arr(&data, "chatMessages").into_iter()
                    .find(|m| m["id"].as_i64() == Some(sid)))
                .unwrap_or_else(|| refusal.clone());
            if str_list(&source, "attachmentIds").is_empty() {
                return Err(bad("Pesan ini tidak punya berkas untuk dialihkan."));
            }
            let employee = app.employee(&clean_string(body.get("employeeId"), "Karyawan", 1, 100)?)
                .ok_or_else(|| not_found("Karyawannya tidak ketemu. Mungkin sudah dihapus."))?;
            let player_name = player_name_of(body)?;
            let conversation_id = if conversation_members(&data, &s(&source, "conversationId"))
                .map(|m| m.contains(&s(&employee, "id"))).unwrap_or(false) {
                s(&source, "conversationId")
            } else { format!("direct:{}", s(&employee, "id")) };
            let existing: Vec<V> = str_list(&source, "attachmentIds").iter()
                .filter_map(|fid| arr(&data, "chatFiles").into_iter().find(|f| s(f, "id") == *fid))
                .collect();
            let text = s(&source, "text");
            let mut result = app.send_chat(&conversation_id,
                if text.is_empty() { "Tolong lihat berkas ini." } else { &text },
                &player_name, None, existing, "pesan", "", false, &s(&employee, "id"), None)?;
            set(&mut result, "conversationId", json!(conversation_id));
            return created(result);
        }
    }
    if method == "PUT" && path == "/api/chat/settings" {
        let browser = &body["browser"];
        let settings = json!({
            "browser": {"messages": browser["messages"] != json!(false),
                "tasks": browser["tasks"] != json!(false),
                "approvals": browser["approvals"] != json!(false)},
            "transcriptionCommand": clean_opt(body, "transcriptionCommand",
                "Perintah transkripsi lokal", 500)?,
        });
        if s(&settings, "transcriptionCommand").contains(char::is_whitespace) {
            return Err(bad("Perintah transkripsi harus satu executable tanpa argumen. Berkas audio dikirim sebagai argumen pertama."));
        }
        app.mutate_data(|current| set(current, "chatSettings", settings.clone()));
        return ok(json!({"settings": settings}));
    }
    if method == "POST" && path == "/api/notifications/read" {
        let types: Vec<String> = arr(body, "types").iter()
            .filter_map(|t| t.as_str().map(String::from))
            .filter(|t| ["pesan", "tugas-selesai", "tugas-gagal"].contains(&t.as_str())).collect();
        app.mutate_data(|current| {
            let now = now_iso();
            for item in arr_mut(current, "notifications") {
                if item["readAt"].is_null() && (types.is_empty() || types.contains(&s(item, "type"))) {
                    set(item, "readAt", json!(now.clone()));
                }
            }
        });
        return ok(json!({"ok": true}));
    }
    if let Some(id) = path_id(path, "/api/chat/files/", "") {
        if method == "GET" {
            let file = arr(&app.data(), "chatFiles").into_iter().find(|f| s(f, "id") == id)
                .ok_or_else(|| not_found("Berkas chatnya tidak ketemu."))?;
            let base = Path::new(&s(&file, "storedName")).file_name()
                .map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let bytes = std::fs::read(app.chat_files_dir().join(base))
                .map_err(|_| not_found("Berkas chatnya sudah tidak ada di folder lokal."))?;
            let download = query.split('&').any(|p| p == "download=1");
            return Ok(Response {
                status: 200, content_type: s(&file, "mime"), body: bytes,
                headers: vec![
                    ("Content-Disposition".into(), format!("{}; filename*=UTF-8''{}",
                        if download { "attachment" } else { "inline" }, url_encode(&s(&file, "name")))),
                    ("Cache-Control".into(), "private, no-store".into()),
                    ("Content-Security-Policy".into(), "sandbox".into()),
                ],
            });
        }
    }
    if method == "POST" && path == "/api/chat" {
        let employee = app.employee(&clean_string(body.get("npcId"), "Karyawan", 1, 100)?)
            .ok_or_else(|| not_found("Karyawannya tidak ketemu. Mungkin sudah dihapus."))?;
        let message = clean_string(body.get("message"), "Pesan", 1, 1000)?;
        let player_name = player_name_of(body)?;
        let activity = clean_opt(body, "activity", "Aktivitas", 160)?;
        let room = clean_opt(body, "room", "Ruangan", 80)?;
        let history_all = arr(body, "history");
        let history: Vec<V> = history_all[history_all.len().saturating_sub(12)..].iter()
            .filter(|t| t.is_object() && ["user", "employee"].contains(&s(t, "role").as_str()))
            .filter_map(|t| {
                let content = clean_opt(t, "text", "Riwayat obrolan", 2000).ok()?;
                (!content.is_empty()).then(|| json!({
                    "role": if s(t, "role") == "employee" { "assistant" } else { "user" },
                    "content": content}))
            }).collect();
        if !chat_can_run_now(&app.chat_status_for(&employee)) {
            let queued = app.send_chat(&format!("direct:{}", s(&employee, "id")), &message,
                &player_name, None, Vec::new(), "pesan", "", false, "", None)?;
            let notice = s(&queued, "notice");
            return Ok(json_response(202, json!({
                "reply": if notice.is_empty() { "Pesanmu masuk antrean chat.".into() } else { notice },
                "queued": true})));
        }
        app.running.lock().expect("jalan").insert(s(&employee, "id"));
        let mut messages = history;
        messages.push(json!({"role":"user","content":message}));
        let reply = app.call_brain(&app.brain_id_for(&employee), None,
            &[
                app.employee_system(&employee, &player_name),
                if activity.is_empty() { String::new() } else { format!("Saat ini kamu lagi: {activity}.") },
                if room.is_empty() { String::new() } else { format!("{player_name} sedang berada di {room}.") },
                String::new(),
                "Ini obrolan singkat di kantor, tanpa alat. Jawab isi pesannya secara konkret dalam 1-3 kalimat, maksimal sekitar 55 kata, tanpa markdown. Ikuti bahasa pengguna. Kalau dia meminta pekerjaan yang perlu file, terminal, atau hasil lengkap, arahkan untuk mengirimnya lewat tombol Tugas dan memilih namamu — di sana kamu punya alat nexoffice, alat MCP yang dipasangkan ke kamu, dan delegasi ke rekan, semuanya dengan kartu izin.".into(),
            ].into_iter().filter(|l| !l.is_empty()).collect::<Vec<_>>().join("\n"),
            &messages, 600, Duration::from_secs(180), &app.workspace_for(&employee), &[], "panggilan");
        app.running.lock().expect("jalan").remove(&s(&employee, "id"));
        let reply = reply?;
        app.mutate_data(|current| {
            let conversation = format!("direct:{}", s(&employee, "id"));
            let own = add_chat_message(current, json!({"conversationId": conversation,
                "authorType": "bos", "text": message, "readByIds": [employee["id"]]}));
            add_chat_message(current, json!({"conversationId": conversation,
                "authorType": "karyawan", "employeeId": employee["id"], "text": reply,
                "sourceMessageId": own["id"]}));
        });
        app.pump_tasks();
        app.pump_chat_queue();
        return ok(json!({"reply": reply}));
    }
    if method == "POST" && path == "/api/tasks" {
        let employee = app.employee(&clean_string(body.get("npcId"), "Karyawan", 1, 100)?)
            .ok_or_else(|| not_found("Karyawannya tidak ketemu. Mungkin sudah dihapus."))?;
        let brief = clean_string(body.get("brief"), "Tugas", 1, 4000)?;
        let player_name = player_name_of(body)?;
        app.require_brain(&app.brain_id_for(&employee), None)?;
        let task = app.mutate_data(|current| -> Res<V> {
            if arr(current, "tasks").iter().any(|t| s(t, "npcId") == s(&employee, "id")
                && ["antrean", "dikerjakan"].contains(&s(t, "status").as_str())) {
                return Err(HttpError(409, format!("{} lagi mengerjakan atau mengantre tugas lain. Tunggu selesai dulu ya.", s(&employee, "name"))));
            }
            Ok(add_task(current, json!({"npcId": employee["id"], "brief": brief,
                "harnessId": app.brain_id_for(&employee), "playerName": player_name})))
        })?;
        app.pump_tasks();
        return created(json!({"task": task}));
    }
    if let Some(id) = path_number(path, "/api/tasks/", "") {
        if method == "DELETE" {
            app.mutate_data(|current| -> Res<()> {
                // Satu pohon dihapus utuh, dan tidak ada yang dihapus selagi jalan.
                let mut doomed: HashSet<i64> = [id].into_iter().collect();
                loop {
                    let before = doomed.len();
                    for task in arr(current, "tasks") {
                        if task["parentTaskId"].as_i64().map(|p| doomed.contains(&p)).unwrap_or(false) {
                            if let Some(tid) = task["id"].as_i64() { doomed.insert(tid); }
                        }
                    }
                    if doomed.len() == before { break; }
                }
                if arr(current, "tasks").iter().any(|t| {
                    t["id"].as_i64().map(|i| doomed.contains(&i)).unwrap_or(false)
                        && ["antrean", "dikerjakan"].contains(&s(t, "status").as_str())
                }) {
                    return Err(HttpError(409, "Tugas ini atau sub-tugasnya masih jalan atau mengantre. Tunggu selesai dulu ya.".into()));
                }
                arr_mut(current, "tasks").retain(|t| {
                    !t["id"].as_i64().map(|i| doomed.contains(&i)).unwrap_or(false)
                });
                Ok(())
            })?;
            return ok(json!({"ok": true}));
        }
    }
    if method == "POST" && path == "/api/meetings" {
        let topic = clean_string(body.get("topic"), "Topik rapat", 1, 500)?;
        let player_name = player_name_of(body)?;
        let result = app.hold_meeting(&topic, &player_name)?;
        let meeting = app.mutate_data(|current| {
            let mut created = json!({"id": next_counter(current, "meeting"),
                "topic": topic, "createdAt": now_iso()});
            if let Some(map) = result.as_object() {
                for (key, value) in map { set(&mut created, key, value.clone()); }
            }
            arr_mut(current, "meetings").push(created.clone());
            let decisions = arr(&result, "decisions").iter()
                .filter_map(|d| d.as_str().map(String::from)).collect::<Vec<_>>().join(" ");
            let office = append_memory(&s(current, "officeMemory"),
                &format!("[{}] Rapat \"{}\": {}", today(), cut(&topic, 120), cut(&decisions, 500)));
            set(current, "officeMemory", json!(office));
            created
        });
        return created(json!({"meeting": meeting}));
    }
    if let Some(id) = path_number(path, "/api/meetings/", "/delegate") {
        if method == "POST" {
            let meeting = arr(&app.data(), "meetings").into_iter()
                .find(|m| m["id"].as_i64() == Some(id))
                .ok_or_else(|| not_found("Rapatnya tidak ketemu."))?;
            let player_name = player_name_of(body)?;
            let only = s(body, "npcId");
            let followups: Vec<V> = arr(&meeting, "followups").into_iter()
                .filter(|f| only.is_empty() || s(f, "npcId") == only).collect();
            if followups.is_empty() {
                return Err(bad("Rapat ini tidak punya tindak lanjut untuk dijalankan."));
            }
            let (tasks, skipped) = app.mutate_data(|current| {
                let (mut created, mut skipped) = (Vec::new(), Vec::new());
                for followup in &followups {
                    let Some(employee) = arr(current, "employees").into_iter()
                        .find(|e| s(e, "id") == s(followup, "npcId")) else {
                        skipped.push("Karyawan tindak lanjutnya sudah dihapus.".to_string());
                        continue;
                    };
                    let already = arr(current, "tasks").iter().any(|t| {
                        t["meetingId"] == meeting["id"] && s(t, "npcId") == s(&employee, "id")
                            && t["parentTaskId"].is_null()
                            && ["antrean", "dikerjakan", "selesai"].contains(&s(t, "status").as_str())
                    });
                    if already {
                        skipped.push(format!("Tindak lanjut {} sudah pernah dijalankan.", s(&employee, "name")));
                        continue;
                    }
                    if let Err(error) = app.require_brain(&app.brain_id_for(&employee), None) {
                        skipped.push(error.1);
                        continue;
                    }
                    // Karyawan yang lagi sibuk tetap dapat tugasnya: antre.
                    created.push(add_task(current, json!({"npcId": employee["id"],
                        "brief": followup["task"], "harnessId": app.brain_id_for(&employee),
                        "playerName": player_name, "source": "rapat",
                        "meetingId": meeting["id"]})));
                }
                (created, skipped)
            });
            app.pump_tasks();
            return created(json!({"tasks": tasks, "skipped": skipped}));
        }
    }
    if let Some(id) = path_number(path, "/api/meetings/", "") {
        if method == "DELETE" {
            app.mutate_data(|current| {
                arr_mut(current, "meetings").retain(|m| m["id"].as_i64() != Some(id));
            });
            return ok(json!({"ok": true}));
        }
    }
    if method == "GET" && path == "/api/settings/harness" {
        return ok(app.harness_settings());
    }
    if method == "PUT" && path == "/api/settings/harness" {
        if brain_def(&s(body, "mainHarness")).is_none() {
            return Err(bad("Harness utama tidak dikenal."));
        }
        if !PERMISSION_MODES.contains(&s(body, "permissionMode").as_str()) {
            return Err(bad("Mode izin tidak dikenal."));
        }
        if !body["brains"].is_object() { return Err(bad("Pengaturan harness tidak valid.")); }
        let workspace_root = clean_opt(body, "workspaceRoot", "Folder kerja kantor", 500)?;
        let mut drafts = Map::new();
        for def in BRAINS {
            drafts.insert(def.id.to_string(), brain_draft(def.id, &body["brains"][def.id])?);
        }
        app.mutate_config(|current| {
            set(current, "mainHarness", body["mainHarness"].clone());
            set(current, "permissionMode", body["permissionMode"].clone());
            set(current, "workspaceRoot", json!(workspace_root));
            let mut brains = current["brains"].clone();
            for def in BRAINS {
                let draft = &drafts[def.id];
                let mut saved = brains[def.id].clone();
                if !saved.is_object() { saved = empty_brain(); }
                for field in ["model", "baseUrl", "format", "command", "agentId", "automationDir"] {
                    set(&mut saved, field, draft[field].clone());
                }
                if draft["clearApiKey"] == json!(true) { set(&mut saved, "apiKey", json!("")); }
                else if !s(draft, "apiKey").is_empty() { set(&mut saved, "apiKey", draft["apiKey"].clone()); }
                set(&mut brains, def.id, saved);
            }
            set(current, "brains", brains);
        });
        // Catatan koneksi tidak dihapus: sidik jari yang cocok tetap berlaku.
        app.pump_tasks();
        app.pump_chat_queue();
        return ok(app.harness_settings());
    }
    if method == "POST" && path == "/api/settings/harness/test" {
        let id = s(body, "brain");
        if brain_def(&id).is_none() { return Err(bad("Harness tidak dikenal.")); }
        let draft = brain_draft(&id, body)?;
        let (message, connection) = app.test_brain(&id, &draft)?;
        return ok(json!({"ok": true, "brain": id, "message": message, "connection": connection}));
    }
    Err(not_found("Endpoint lokal tidak ditemukan."))
}

fn player_name_of(body: &V) -> Res<String> {
    let raw = s(body, "playerName");
    clean_string(Some(&json!(if raw.is_empty() { "Pemilik".into() } else { raw })),
        "Nama pemilik", 1, 40)
}

/// UI tertanam di binary; tidak ada file lain yang disajikan. Chunk
/// ber-hash boleh di-cache browser selamanya karena build baru memberi
/// nama baru; halaman, entry, dan stylesheet namanya tetap, jadi mereka
/// revalidasi lewat ETag dan menjawab 304 kalau tidak berubah. Buka
/// kantor kedua kali tidak mengunduh ulang UI-nya.
fn handle_static(method: &str, path: &str, if_none_match: Option<&str>) -> Res<Response> {
    if method != "GET" && method != "HEAD" {
        return Err(HttpError(405, "Method tidak didukung.".into()));
    }
    let wanted = if path == "/" { "/index.html" } else { path };
    let asset = match PUBLIC_ASSETS.iter().find(|asset| asset.path == wanted) {
        Some(asset) => asset,
        None if Path::new(wanted).extension().is_some() => {
            return Err(not_found("File tidak ditemukan."));
        }
        None => PUBLIC_ASSETS.iter().find(|asset| asset.path == "/index.html")
            .expect("index.html tertanam"),
    };
    let headers = vec![
        ("Cache-Control".into(), asset.cache_control.into()),
        ("ETag".into(), asset.etag.into()),
        ("Content-Security-Policy".into(),
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'".into()),
    ];
    let unchanged = if_none_match.is_some_and(|value| {
        value.split(',').any(|candidate| {
            let candidate = candidate.trim().trim_start_matches("W/");
            candidate == "*" || candidate == asset.etag
        })
    });
    if unchanged {
        return Ok(Response {
            status: 304, content_type: asset.content_type.into(),
            body: Vec::new(), headers,
        });
    }
    Ok(Response {
        status: 200, content_type: asset.content_type.into(),
        body: if method == "HEAD" { Vec::new() } else { asset.bytes.to_vec() },
        headers,
    })
}

fn serve_connection(app: Arc<App>, mut stream: std::net::TcpStream) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(120)));
    let mut reader = BufReader::new(match stream.try_clone() { Ok(s) => s, Err(_) => return });
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).is_err() { return; }
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("GET").to_string();
    let target = parts.next().unwrap_or("/").to_string();
    let mut content_length = 0usize;
    let mut if_none_match: Option<String> = None;
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                if line == "\r\n" || line == "\n" { break; }
                if let Some((key, value)) = line.split_once(':') {
                    if key.trim().eq_ignore_ascii_case("content-length") {
                        content_length = value.trim().parse().unwrap_or(0);
                    } else if key.trim().eq_ignore_ascii_case("if-none-match") {
                        if_none_match = Some(value.trim().to_string());
                    }
                }
            }
        }
    }
    let (path, query) = match target.split_once('?') {
        Some((path, query)) => (path.to_string(), query.to_string()),
        None => (target, String::new()),
    };
    let outcome = (|| -> Res<Response> {
        if path.starts_with("/api/") {
            let body = if method == "POST" || method == "PUT" {
                if content_length > MAX_BODY_BYTES {
                    return Err(HttpError(413, "Kiriman terlalu besar.".into()));
                }
                let mut bytes = vec![0u8; content_length];
                reader.read_exact(&mut bytes).map_err(|_| bad("Body JSON tidak valid."))?;
                if bytes.is_empty() { json!({}) }
                else { serde_json::from_slice(&bytes).map_err(|_| bad("Body JSON tidak valid."))? }
            } else { json!({}) };
            handle_api(&app, &method, &path, &query, &body)
        } else {
            handle_static(&method, &url_decode(&path), if_none_match.as_deref())
        }
    })();
    let response = match outcome {
        Ok(response) => response,
        Err(error) => json_response(if error.0 == 0 { 500 } else { error.0 },
            json!({"error": error.1})),
    };
    let reason = match response.status {
        200 => "OK", 201 => "Created", 202 => "Accepted", 304 => "Not Modified",
        400 => "Bad Request",
        403 => "Forbidden", 404 => "Not Found", 405 => "Method Not Allowed",
        409 => "Conflict", 413 => "Payload Too Large", 502 => "Bad Gateway",
        504 => "Gateway Timeout", _ => "Internal Server Error",
    };
    let mut head = format!(
        "HTTP/1.1 {} {reason}\r\nContent-Type: {}\r\nContent-Length: {}\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n",
        response.status, response.content_type, response.body.len());
    for (key, value) in &response.headers { head.push_str(&format!("{key}: {value}\r\n")); }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(&response.body);
    let _ = stream.flush();
}

fn load_dotenv(root: &Path) {
    let Ok(text) = std::fs::read_to_string(root.join(".env")) else { return };
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') { continue; }
        let Some((key, value)) = trimmed.split_once('=') else { continue };
        let key = key.trim();
        let mut value = value.trim().to_string();
        if (value.starts_with('"') && value.ends_with('"') && value.len() >= 2)
            || (value.starts_with('\'') && value.ends_with('\'') && value.len() >= 2) {
            value = value[1..value.len() - 1].to_string();
        }
        if !key.is_empty() && std::env::var(key).is_err() {
            std::env::set_var(key, value);
        }
    }
}

fn main() {
    let root = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    load_dotenv(&root);
    let host = std::env::var("HOST").unwrap_or_else(|_| "127.0.0.1".into());
    let port: u16 = std::env::var("PORT").ok()
        .and_then(|p| p.parse().ok()).unwrap_or(4173);
    let data_dir = std::env::var("NEXOFFICE_DATA_DIR")
        .map(|dir| resolve_path(&root, &dir))
        .unwrap_or_else(|_| root.join("data"));
    let _ = std::fs::create_dir_all(&data_dir);
    let mut data = normalize_data(read_json(&data_dir.join("office.json"), empty_data));
    let config = normalize_config(read_json(&data_dir.join("config.json"), empty_config));
    // Panggilan otak tidak selamat dari server berhenti; katakan apa adanya.
    // Tugas yang masih antre belum mulai, jadi jalan lagi saat kantor kembali.
    let mut interrupted = false;
    for task in arr_mut(&mut data, "tasks") {
        if s(task, "status") == "dikerjakan" {
            set(task, "status", json!("gagal"));
            set(task, "result", json!("Server lokal berhenti sebelum tugasnya selesai. Kasih tugasnya lagi ya."));
            set(task, "completedAt", json!(now_iso()));
            interrupted = true;
        }
    }
    if interrupted { write_json(&data_dir.join("office.json"), &data); }
    let app = Arc::new(App {
        root, data_dir: data_dir.clone(),
        data: Mutex::new(data), config: Mutex::new(config),
        approvals: Mutex::new(HashMap::new()), running: Mutex::new(HashSet::new()),
        mcp_catalog: serde_json::from_str::<V>(MCP_CATALOG_JSON)
            .ok().and_then(|v| v.as_array().cloned()).unwrap_or_default(),
    });
    app.pump_tasks();
    app.pump_chat_queue();
    let listener = std::net::TcpListener::bind((host.as_str(), port))
        .unwrap_or_else(|e| panic!("Tidak bisa membuka {host}:{port}: {e}"));
    println!("nexoffice v{VERSION}: kantor harness jalan di http://{host}:{port}");
    println!("Data lokal: {}", data_dir.display());
    println!("Tekan Ctrl+C untuk berhenti.");
    for stream in listener.incoming() {
        if let Ok(stream) = stream {
            let app = app.clone();
            std::thread::spawn(move || serve_connection(app, stream));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_roundtrip() {
        assert_eq!(iso_from_ms(0), "1970-01-01T00:00:00.000Z");
        for ms in [0, 1_700_000_000_123, 1_797_000_000_000] {
            assert_eq!(parse_iso_ms(&iso_from_ms(ms)), Some(ms));
        }
    }
    #[test]
    fn katalog_mcp_22_preset() {
        let catalog: V = serde_json::from_str(MCP_CATALOG_JSON).expect("json");
        assert_eq!(catalog.as_array().map(|a| a.len()), Some(22));
        let slack = catalog.as_array().unwrap().iter()
            .find(|p| s(p, "id") == "slack").expect("slack");
        assert!(build_mcp_preset_server(slack, &json!({})).is_err());
    }
    #[test]
    fn alat_mcp_tak_dikenal_kritis() {
        assert_eq!(classify_mcp_tool(&json!({"name": "do_thing"})).0, "kritis");
        assert_eq!(classify_mcp_tool(&json!({"name": "get_page",
            "annotations": {"readOnlyHint": true}})).0, "biasa");
        assert_eq!(classify_mcp_tool(&json!({"name": "delete_page",
            "annotations": {"readOnlyHint": true}})).0, "kritis");
    }
    #[test]
    fn base_url_harus_https_atau_lokal() {
        assert!(validate_base_url("http://contoh.com/v1", "").is_err());
        assert!(validate_base_url("http://127.0.0.1:8642/v1", "").is_ok());
        assert!(validate_base_url("https://api.openai.com/v1/", "").is_ok());
        assert!(validate_base_url("https://user:rahasia@contoh.com", "").is_err());
    }
    #[test]
    fn mention_dan_redaksi() {
        assert!(mention_in("halo @Dadang, tolong", "dadang"));
        assert!(!mention_in("halo @dadangan", "dadang"));
        assert!(!redact("Bearer abc123 rahasia", "").contains("abc123"));
    }
    #[test]
    fn blok_alat_dibaca() {
        let request = parse_tool_request("```nexoffice-tool\n{\"tool\":\"read_file\",\"args\":{\"path\":\"a.md\"}}\n```")
            .expect("ada");
        assert_eq!(request.tool, "read_file");
        assert!(parse_tool_request("jawaban biasa").is_none());
    }

    /* ----- jalur HTTPS Windows (curl), diuji melawan mock lokal ----- */

    #[test]
    fn config_curl_aman_dan_terescape() {
        let headers = vec![
            ("Authorization".to_string(), "Bearer rahasia-123".to_string()),
            ("x-api-key".to_string(), "a\"b\\c".to_string()),
            ("Content-Length".to_string(), "999".to_string()),
            ("X-Kosong".to_string(), String::new()),
        ];
        let config = curl_config("https://api.contoh.com/v1/chat", "POST", &headers,
            Some(Path::new(r"C:\Users\a b\AppData\Local\Temp\body.tmp")),
            Duration::from_secs(30)).expect("config");
        assert!(config.contains("proto = \"=https\""));
        assert!(config.contains(r#"header = "x-api-key: a\"b\\c""#), "{config}");
        assert!(config.contains("header = \"X-Kosong;\""));
        assert!(config.contains(r#"data-binary = "@C:\\Users\\a b\\AppData\\Local\\Temp\\body.tmp""#));
        assert!(!config.contains("Content-Length"));
        assert!(!config.contains("insecure"));
        // Suntikan header dan URL nakal ditolak sebelum curl jalan.
        assert!(curl_config("https://a.com", "GET",
            &[("X".into(), "a\r\nJahat: 1".into())], None, Duration::from_secs(5)).is_err());
        assert!(curl_config("https://a.com/ada spasi", "GET", &[], None,
            Duration::from_secs(5)).is_err());
        assert!(curl_config("file:///etc/passwd", "GET", &[], None,
            Duration::from_secs(5)).is_err());
        // Error curl tidak membawa kunci atau URL.
        let safe = curl_error("curl: (6) https://a.com/x Bearer rahasia-123 gagal",
            "https://a.com/x", &headers);
        assert!(!safe.contains("rahasia-123") && !safe.contains("https://a.com/x"), "{safe}");
    }

    #[test]
    fn balasan_curl_dibaca() {
        let reply = parse_curl_reply(
            b"HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nMcp-Session-Id: sesi-9\r\nContent-Type: application/json\r\n\r\n{\"a\":1}\r\n\r\nsisa")
            .expect("balasan");
        assert_eq!(reply.status, 200);
        assert_eq!(reply.header("mcp-session-id"), Some("sesi-9"));
        assert_eq!(reply.body, "{\"a\":1}\r\n\r\nsisa");
        let h2 = parse_curl_reply(b"HTTP/2 401 \r\ncontent-type: application/json\r\n\r\n{}")
            .expect("h2");
        assert_eq!(h2.status, 401);
        assert!(parse_curl_reply(b"bukan http").is_err());
    }

    #[test]
    fn pengalihan_diresolusi() {
        let now = "https://api.contoh.com/v1/chat?x=1";
        assert_eq!(resolve_redirect(now, "/v2/chat").as_deref(),
            Some("https://api.contoh.com/v2/chat"));
        assert_eq!(resolve_redirect(now, "models").as_deref(),
            Some("https://api.contoh.com/v1/models"));
        assert_eq!(resolve_redirect(now, "?x=2").as_deref(),
            Some("https://api.contoh.com/v1/chat?x=2"));
        assert_eq!(resolve_redirect(now, "//lain.com/a#f").as_deref(),
            Some("https://lain.com/a"));
        assert_eq!(resolve_redirect(now, "https://lain.com/b").as_deref(),
            Some("https://lain.com/b"));
        assert_ne!(url_origin(now), url_origin("https://api.contoh.com:8443/v1"));
        assert_eq!(url_origin("HTTPS://API.Contoh.com/v1"), "https://api.contoh.com");
    }

    struct SeenRequest { line: String, headers: Vec<(String, String)>, body: String }
    impl SeenRequest {
        fn header(&self, name: &str) -> Option<&str> {
            self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name))
                .map(|(_, v)| v.as_str())
        }
    }
    fn mock_reply(status: &str, headers: &[(&str, &str)], body: &[u8]) -> Vec<u8> {
        let mut out = format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\n", body.len());
        for (key, value) in headers { out += &format!("{key}: {value}\r\n"); }
        let mut bytes = (out + "\r\n").into_bytes();
        bytes.extend_from_slice(body);
        bytes
    }
    /// Server mock sekali jalan per balasan; mencatat permintaan aslinya.
    fn mock_http(responses: Vec<Vec<u8>>) -> (String, Arc<Mutex<Vec<SeenRequest>>>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("mock");
        let url = format!("http://{}", listener.local_addr().expect("alamat"));
        let seen = Arc::new(Mutex::new(Vec::new()));
        let recorded = seen.clone();
        std::thread::spawn(move || {
            for response in responses {
                let Ok((mut stream, _)) = listener.accept() else { return };
                let mut reader = BufReader::new(stream.try_clone().expect("klon"));
                let mut line = String::new();
                let _ = reader.read_line(&mut line);
                let mut headers = Vec::new();
                loop {
                    let mut text = String::new();
                    if reader.read_line(&mut text).unwrap_or(0) == 0 || text.trim().is_empty() { break; }
                    if let Some((key, value)) = text.split_once(':') {
                        headers.push((key.trim().to_string(), value.trim().to_string()));
                    }
                }
                let length: usize = headers.iter()
                    .find(|(k, _)| k.eq_ignore_ascii_case("content-length"))
                    .and_then(|(_, v)| v.parse().ok()).unwrap_or(0);
                let mut body = vec![0u8; length];
                let _ = reader.read_exact(&mut body);
                recorded.lock().expect("catatan").push(SeenRequest {
                    line: line.trim().to_string(), headers,
                    body: String::from_utf8_lossy(&body).into_owned(),
                });
                let _ = stream.write_all(&response);
                let _ = stream.flush();
            }
        });
        (url, seen)
    }
    fn curl_ada() -> bool {
        Command::new("curl").arg("--version").output().map(|o| o.status.success()).unwrap_or(false)
    }

    #[test]
    fn curl_mock_provider_utuh() {
        if !curl_ada() { return; }
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all("{\"ok\":true,\"teks\":\"héllo\"}".as_bytes()).expect("gzip");
        let zipped = encoder.finish().expect("gzip selesai");
        let (url, seen) = mock_http(vec![
            mock_reply("200 OK", &[("Content-Type", "application/json"),
                ("Content-Encoding", "gzip"), ("Mcp-Session-Id", "sesi-123")], &zipped),
            mock_reply("401 Unauthorized", &[("Content-Type", "application/json")],
                b"{\"error\":{\"message\":\"kunci salah\"}}"),
        ]);
        let body = format!("{{\"prompt\":\"a\\\"b\\\\c é {}\"}}", "y".repeat(200_000));
        let headers = vec![
            ("Authorization".to_string(), "Bearer rahasia-123".to_string()),
            ("x-api-key".to_string(), "a\"b\\c".to_string()),
            ("Content-Type".to_string(), "application/json".to_string()),
        ];
        let reply = curl_send(Path::new("curl"), &format!("{url}/v1/chat?k=1"), "POST",
            &headers, Some(&body), Duration::from_secs(10)).expect("panggilan curl");
        assert_eq!(reply.status, 200);
        assert_eq!(reply.header("mcp-session-id"), Some("sesi-123"));
        assert_eq!(reply.body, "{\"ok\":true,\"teks\":\"héllo\"}");
        {
            let seen = seen.lock().expect("catatan");
            let first = &seen[0];
            assert!(first.line.starts_with("POST /v1/chat?k=1"), "{}", first.line);
            assert_eq!(first.header("authorization"), Some("Bearer rahasia-123"));
            assert_eq!(first.header("x-api-key"), Some("a\"b\\c"));
            assert_eq!(first.body, body);
            assert!(first.header("expect").is_none());
        }
        // Status error kembali sebagai balasan, bukan kegagalan jaringan,
        // supaya pesan provider-nya tetap sampai ke pengguna.
        let denied = curl_send(Path::new("curl"), &format!("{url}/v1/chat"), "POST",
            &headers, Some("{}"), Duration::from_secs(10)).expect("401 tetap balasan");
        assert_eq!(denied.status, 401);
        assert!(denied.body.contains("kunci salah"));
    }

    #[test]
    fn curl_pengalihan_aman() {
        if !curl_ada() { return; }
        let headers = vec![
            ("Authorization".to_string(), "Bearer rahasia-123".to_string()),
            ("x-api-key".to_string(), "kunci-456".to_string()),
            ("Content-Type".to_string(), "application/json".to_string()),
        ];
        // 307 satu origin: method, body, dan kunci ikut.
        let (url, seen) = mock_http(vec![
            mock_reply("307 Temporary Redirect", &[("Location", "/baru")], b""),
            mock_reply("200 OK", &[], b"sampai"),
        ]);
        let reply = curl_send(Path::new("curl"), &format!("{url}/lama"), "POST",
            &headers, Some("{\"a\":1}"), Duration::from_secs(10)).expect("307");
        assert_eq!(reply.body, "sampai");
        {
            let seen = seen.lock().expect("catatan");
            assert!(seen[1].line.starts_with("POST /baru"), "{}", seen[1].line);
            assert_eq!(seen[1].header("authorization"), Some("Bearer rahasia-123"));
            assert_eq!(seen[1].body, "{\"a\":1}");
        }
        // Pindah origin (port lain): kunci dibuang, body dan jenisnya tetap.
        let (other, other_seen) = mock_http(vec![mock_reply("200 OK", &[], b"seberang")]);
        let (url, _) = mock_http(vec![
            mock_reply("307 Temporary Redirect", &[("Location", &format!("{other}/mcp"))], b""),
        ]);
        let reply = curl_send(Path::new("curl"), &format!("{url}/mcp"), "POST",
            &headers, Some("{\"a\":1}"), Duration::from_secs(10)).expect("lintas origin");
        assert_eq!(reply.body, "seberang");
        {
            let seen = other_seen.lock().expect("catatan");
            assert!(seen[0].header("authorization").is_none());
            assert!(seen[0].header("x-api-key").is_none());
            assert_eq!(seen[0].header("content-type"), Some("application/json"));
            assert_eq!(seen[0].body, "{\"a\":1}");
        }
        // 303: jadi GET tanpa body.
        let (url, seen) = mock_http(vec![
            mock_reply("303 See Other", &[("Location", "/hasil")], b""),
            mock_reply("200 OK", &[], b"hasil"),
        ]);
        curl_send(Path::new("curl"), &format!("{url}/kirim"), "POST",
            &headers, Some("{\"a\":1}"), Duration::from_secs(10)).expect("303");
        let seen = seen.lock().expect("catatan");
        assert!(seen[1].line.starts_with("GET /hasil"), "{}", seen[1].line);
        assert!(seen[1].body.is_empty());
    }

    #[test]
    fn curl_timeout_dan_gagal_sambung() {
        if !curl_ada() { return; }
        let headers = vec![("Authorization".to_string(), "Bearer rahasia-123".to_string())];
        // Server yang diam: max-time curl yang memutus, pesannya "timed out"
        // supaya pemanggil menerjemahkannya jadi "terlalu lama menjawab".
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("mock diam");
        let url = format!("http://{}", listener.local_addr().expect("alamat"));
        std::thread::spawn(move || {
            if let Ok((_stream, _)) = listener.accept() {
                std::thread::sleep(Duration::from_secs(5));
            }
        });
        let error = curl_send(Path::new("curl"), &url, "GET", &headers, None,
            Duration::from_millis(400)).err().expect("harus timeout");
        assert!(error.to_lowercase().contains("timed out"), "{error}");
        assert!(!error.contains("rahasia-123"));
        // Tidak ada yang mendengarkan: error jelas, tanpa kunci.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("port bebas");
        let url = format!("http://{}", listener.local_addr().expect("alamat"));
        drop(listener);
        let error = curl_send(Path::new("curl"), &url, "GET", &headers, None,
            Duration::from_secs(5)).err().expect("harus gagal sambung");
        assert!(!error.contains("rahasia-123"), "{error}");
    }
}
