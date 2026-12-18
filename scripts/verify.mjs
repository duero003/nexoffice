// Uji ujung ke ujung nexoffice: binary Rust salinan bersih tanpa data,
// dengan mock provider HTTP (OpenAI-compatible, Anthropic, Gemini), CLI
// lokal, OpenBot, dan server MCP stdio + HTTP. Semua mock lokal; tidak ada
// akun atau kunci sungguhan. Jalankan: node scripts/verify.mjs
// (butuh binary: cargo build --release; Node hanya untuk uji ini).

import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { chmod, mkdtemp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BINARY = path.join(ROOT, "target", "release", process.platform === "win32" ? "nexoffice.exe" : "nexoffice");
const APP = "http://127.0.0.1:4317";
const MOCK = "http://127.0.0.1:4318";
let passed = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) { passed += 1; }
  else { failures.push(`${name}${detail ? ` — ${detail}` : ""}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, route, body) {
  const response = await fetch(`${APP}${route}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* berkas */ }
  return { status: response.status, data, text };
}
async function waitFor(name, probe, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value) return value;
    await sleep(200);
  }
  check(name, false, "kehabisan waktu");
  return null;
}
const office = async () => (await api("GET", "/api/office")).data;

/* ---------- mock otak: satu logika, tiga format provider ---------- */
function brainReply(system, messages) {
  const last = [...messages].reverse().find((m) => m.role === "user")?.content || "";
  const lastText = typeof last === "string" ? last : JSON.stringify(last);
  if (system.includes("sedang dites")) return "OK";
  if (system.includes("notulen rapat")) {
    const id = lastText.match(/\(id: ([0-9a-f-]{36}),/)?.[1] || "";
    return JSON.stringify({
      decisions: ["Jalan dengan rencana mock.", "Cek lagi minggu depan."],
      followups: id ? [{ npcId: id, task: "Tindak lanjut mock rapat." }] : [],
    });
  }
  if (/Hasil (write_file|delete_file|mcp:)|Hasil delegasi|menolak aksi ini/.test(lastText)) {
    return `Selesai. ${lastText.slice(0, 200)}`;
  }
  if (lastText.includes("TULISFILE")) {
    return "```nexoffice-tool\n" + JSON.stringify({ tool: "write_file",
      args: { path: "hasil.md", content: "isi hasil mock\n" }, reason: "diminta" }) + "\n```";
  }
  if (lastText.includes("HAPUSFILE")) {
    return "```nexoffice-tool\n" + JSON.stringify({ tool: "delete_file",
      args: { path: "hasil.md" }, reason: "diminta" }) + "\n```";
  }
  const delegasi = lastText.match(/DELEGASI ([0-9a-f-]{36})/);
  if (delegasi) {
    return "```nexoffice-tool\n" + JSON.stringify({ tool: "delegate_task",
      args: { employeeId: delegasi[1], brief: "Bagian rekan: ringkas bahan mock." },
      reason: "jobdesk dia" }) + "\n```";
  }
  if (lastText.includes("MCPALAT")) {
    const key = system.match(/- (mcp:[^\s]+) —/)?.[1];
    if (key) return "```nexoffice-tool\n" + JSON.stringify({ tool: key,
      args: { q: "mock" }, reason: "diminta" }) + "\n```";
    return "Tidak ada alat MCP di daftar saya.";
  }
  if (system.includes("Kamu sedang rapat tim")) return "Setuju, dari bidang saya ini bisa jalan minggu ini.";
  if (lastText.includes("RAHASIA-TEKS-42")) return "Dokumennya kubaca: ada RAHASIA-TEKS-42 di dalamnya.";
  return `Jawaban mock: ${lastText.replace(/\s+/g, " ").slice(0, 160)}`;
}

const deliveries = new Map();
const mock = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  let body = {};
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { /* kosong */ }
  const send = (status, value, headers = {}) => {
    response.writeHead(status, { "Content-Type": "application/json", ...headers });
    response.end(JSON.stringify(value));
  };
  const url = request.url || "/";
  if (url.endsWith("/chat/completions")) {
    const system = body.messages?.find((m) => m.role === "system")?.content || "";
    const messages = (body.messages || []).filter((m) => m.role !== "system");
    return send(200, { choices: [{ message: { content: brainReply(system, messages) } }] });
  }
  if (url.endsWith("/messages") && request.method === "POST" && !url.includes("/v1/agents/")) {
    return send(200, { content: [{ type: "text", text: brainReply(body.system || "", body.messages || []) }] });
  }
  if (url.includes(":generateContent")) {
    const system = body.systemInstruction?.parts?.[0]?.text || "";
    const messages = (body.contents || []).map((c) => ({
      role: c.role === "model" ? "assistant" : "user",
      content: (c.parts || []).map((p) => p.text || "").join(""),
    }));
    return send(200, { candidates: [{ content: { parts: [{ text: brainReply(system, messages) }] } }] });
  }
  // OpenBot Local scripts mock
  if (url === "/v1/agents") return send(200, [{ id: "agent-1", name: "MockBot" }]);
  if (url === "/v1/agents/agent-1/messages") {
    deliveries.set("d1", brainReply("", [{ role: "user", content: body.text || "" }]));
    return send(200, { deliveries: [{ id: "d1" }] });
  }
  if (url === "/v1/agents/agent-1/deliveries/d1") {
    return send(200, { status: "completed", answer: deliveries.get("d1") || "OK" });
  }
  // MCP HTTP mock
  if (url === "/mcp") return mcpHttp(body, send);
  return send(404, { error: { message: "mock tidak kenal " + url } });
});
function mcpHttp(body, send) {
  if (body.method === "initialize") {
    return send(200, { jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "mock", version: "1" } } },
      { "Mcp-Session-Id": "sesi-mock" });
  }
  if (body.method === "notifications/initialized") return send(202, {});
  if (body.method === "tools/list") {
    return send(200, { jsonrpc: "2.0", id: body.id, result: { tools: [
      { name: "get_mock", description: "Baca data mock", inputSchema: { type: "object" },
        annotations: { readOnlyHint: true } },
    ] } });
  }
  if (body.method === "tools/call") {
    return send(200, { jsonrpc: "2.0", id: body.id,
      result: { content: [{ type: "text", text: "data mock HTTP 42" }] } });
  }
  return send(200, { jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "tidak ada" } });
}
// Preset Figma menunjuk 127.0.0.1:3845/mcp; mock di sana membuktikan
// jalur katalognya benar-benar menyambung dan membaca alat.
const figmaMock = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  let body = {};
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { /* kosong */ }
  mcpHttp(body, (status, value, headers = {}) => {
    response.writeHead(status, { "Content-Type": "application/json", ...headers });
    response.end(JSON.stringify(value));
  });
});

const work = await mkdtemp(path.join(tmpdir(), "nexoffice-verify-"));
await mkdir(path.join(work, "openbot"), { recursive: true });
await writeFile(path.join(work, "openbot", "url"), MOCK);
await writeFile(path.join(work, "openbot", "token"), "token-mock-openbot");
const cliPath = path.join(work, "mock-cli");
await writeFile(cliPath, `#!/bin/sh
if [ "$1" = "--version" ]; then echo "mock-cli 1.0.0"; exit 0; fi
cat > /dev/null
echo "Jawaban CLI mock."
`);
await chmod(cliPath, 0o755);
const mcpStdio = path.join(work, "mcp-stdio.mjs");
await writeFile(mcpStdio, `
import { createInterface } from "node:readline";
for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const m = JSON.parse(line);
  if (m.id === undefined) continue;
  const result = m.method === "initialize"
    ? { protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "mock", version: "1" } }
    : m.method === "tools/list"
      ? { tools: [{ name: "get_stdio", description: "Baca stdio mock",
          inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] }
      : m.method === "tools/call"
        ? { content: [{ type: "text", text: "data mock stdio 7" }] }
        : {};
  console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
}
`);

await new Promise((r) => mock.listen(4318, "127.0.0.1", r));
let figmaUp = true;
await new Promise((r) => { figmaMock.once("error", () => { figmaUp = false; r(); }); figmaMock.listen(3845, "127.0.0.1", r); });

const startedAt = Date.now();
const child = spawn(BINARY, [], {
  cwd: work,
  env: { ...process.env, PORT: "4317", HOST: "127.0.0.1", OPENBOT_AUTOMATION_DIR: path.join(work, "openbot") },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
child.stdout.on("data", (c) => { serverLog += c; });
child.stderr.on("data", (c) => { serverLog += c; });
let health = null;
while (Date.now() - startedAt < 10000) {
  try { health = await api("GET", "/api/health"); if (health.status === 200) break; } catch { /* belum */ }
  await sleep(25);
}
const startupMs = Date.now() - startedAt;
check("health", health?.data?.name === "nexoffice" && health?.data?.version === "0.1.3", serverLog);
const home = await fetch(`${APP}/`).then((r) => r.text());
check("UI tertanam", home.includes("nexoffice") && home.includes("app.js"));
const appJs = await fetch(`${APP}/app.js`);
const appJsText = await appJs.text();
check("app.js tertanam", appJs.status === 200 && appJsText.length > 300000);
check("entry revalidasi, bukan cache selamanya",
  appJs.headers.get("cache-control") === "no-cache" && Boolean(appJs.headers.get("etag")));
const revalidated = await fetch(`${APP}/app.js`,
  { headers: { "If-None-Match": appJs.headers.get("etag") } });
check("ETag cocok menjawab 304", revalidated.status === 304 && (await revalidated.text()) === "");
// Jalur frame pertama: app.js plus chunk bersama yang di-preload halaman.
// Interior 360 dan dua sheet sprite hanya boleh muncul sebagai dynamic
// import, tidak pernah di-preload.
const preloads = [...home.matchAll(/modulepreload" href="\.\/([^"]+)"/g)].map((m) => m[1]);
check("chunk bersama di-preload", preloads.length >= 1, preloads.join(", "));
let sharedText = "";
let sharedImmutable = true;
for (const file of preloads) {
  const response = await fetch(`${APP}/${file}`);
  sharedImmutable &&= response.status === 200
    && (response.headers.get("cache-control") || "").includes("immutable");
  sharedText += await response.text();
}
check("chunk ber-hash immutable", sharedImmutable);
const lazyChunks = [...new Set(
  [...`${appJsText}\n${sharedText}`.matchAll(/import\("\.\/([^"]+\.js)"\)/g)].map((m) => m[1]),
)];
check("interior dan sheet sprite lazy",
  ["room3d-", "characterSheet-", "walkingSheet-"].every((prefix) =>
    lazyChunks.some((file) => file.startsWith(prefix)))
  && lazyChunks.every((file) => !preloads.includes(file)),
  lazyChunks.join(", "));
let lazyServed = true;
for (const file of lazyChunks) {
  const response = await fetch(`${APP}/${file}`);
  lazyServed &&= response.status === 200
    && (response.headers.get("cache-control") || "").includes("immutable");
  await response.text();
}
check("chunk lazy tersaji dari binary", lazyServed);
check("JS frame pertama di bawah bundle lama",
  appJsText.length + sharedText.length < 800000,
  `${appJsText.length + sharedText.length} byte`);

let data = await office();
check("kantor awal kosong", data.employees.length === 0 && data.profile === null);
check("skill contoh", data.skills.length === 4 && data.skills.every((s) => s.example));
check("15 ruangan grup", data.chat.rooms.length === 15);
check("12 otak", Object.keys(data.harness.brains).length === 12);
check("openai belum diatur", data.harness.brains.openai.connection.state === "belum-diatur");
check("hermes belum dites, bukan terhubung", data.harness.brains.hermes.connection.state === "belum-dites");

// Harness: semua jalur ke mock
const settings = (await api("GET", "/api/settings/harness")).data;
const brains = {};
for (const [id, brain] of Object.entries(settings.brains)) {
  brains[id] = { model: brain.model, baseUrl: brain.baseUrl, format: brain.format,
    command: brain.command, agentId: brain.agentId, automationDir: brain.automationDir };
}
Object.assign(brains.custom, { model: "mock-model", baseUrl: `${MOCK}/v1`, format: "openai", apiKey: "kunci-rahasia-mock" });
Object.assign(brains.openai, { model: "mock-model", baseUrl: `${MOCK}/v1`, apiKey: "kunci-openai-mock" });
Object.assign(brains.anthropic, { model: "mock-model", baseUrl: `${MOCK}/v1`, apiKey: "kunci-anthropic-mock" });
Object.assign(brains.gemini, { model: "mock-model", baseUrl: `${MOCK}/v1beta`, apiKey: "kunci-gemini-mock" });
Object.assign(brains.openrouter, { model: "mock-model", baseUrl: `${MOCK}/v1`, apiKey: "kunci-or-mock" });
Object.assign(brains.hermes, { baseUrl: `${MOCK}/v1` });
Object.assign(brains.openclaw, { baseUrl: `${MOCK}/v1` });
Object.assign(brains.generic, { model: "mock-model", baseUrl: `${MOCK}/v1`, format: "anthropic" });
for (const id of ["claude-code", "codex", "opencode"]) brains[id].command = cliPath;
brains.openbot.agentId = "MockBot";
let saved = await api("PUT", "/api/settings/harness",
  { mainHarness: "custom", permissionMode: "bebas", workspaceRoot: "", brains });
check("simpan harness", saved.status === 200, JSON.stringify(saved.data).slice(0, 200));
check("kunci tidak kembali ke browser", !JSON.stringify(saved.data).includes("kunci-rahasia-mock")
  && saved.data.brains.custom.hasApiKey === true);
for (const id of Object.keys(brains)) {
  const test = await api("POST", "/api/settings/harness/test", { brain: id, ...brains[id], apiKey: "" });
  check(`tes koneksi ${id}`, test.status === 200 && test.data.connection.state === "terhubung",
    JSON.stringify(test.data).slice(0, 200));
}

// Karyawan + profil + catatan
const profile = await api("PUT", "/api/profile", {
  displayName: "Bos", officeName: "Kantor Mock", status: "", skin: "#c98a5e",
  hairStyle: "short", hairColor: "#222222", shirt: "#335577", pants: "#222233",
  accessory: "none", worship: "masjid", prayerCity: "jakarta",
});
check("profil", profile.status === 200);
const employeeInput = (name, jobdesk, character, extra = {}) => ({
  name, role: "Staf", jobdesk, character, harnessId: null, permissionMode: null,
  memory: "", workspace: "", skillIds: [], mcpTools: [],
  capabilityOverride: { image: null, file: null, voice: null }, ...extra,
});
const dadang = (await api("POST", "/api/employees",
  employeeInput("dadang", "Naskah konten video dan tulisan.", { type: "library", id: "robot-muse" },
    { skillIds: ["contoh-tulisan"] }))).data.employee;
const sari = (await api("POST", "/api/employees",
  employeeInput("sari", "Desain thumbnail dan visual.", { type: "library", id: "character-1" }))).data.employee;
check("dua karyawan pustaka", Boolean(dadang?.id && sari?.id));
const upload = await api("POST", "/api/employees",
  employeeInput("unggah", "Administrasi kantor.", { type: "upload",
    imageDataUrl: "data:image/png;base64,iVBORw0KGgo=" }));
check("karyawan upload", upload.status === 201);
await api("DELETE", `/api/employees/${upload.data.employee.id}`);
check("catatan", (await api("POST", "/api/notes", { text: "Catatan mock", color: "kuning" })).status === 201);
check("memori kantor", (await api("PUT", "/api/memory", { officeMemory: "Kantor mock untuk uji." })).status === 200);

// Skill sendiri
const skill = await api("POST", "/api/skills", { name: "Skill mock", description: "uji",
  instructions: "Kerjakan dengan rapi.", tools: ["read_file"] });
check("skill sendiri", skill.status === 201);

// MCP manual stdio + HTTP, katalog
const mcp1 = await api("POST", "/api/mcp/servers", { name: "Mock Stdio", transport: "stdio",
  command: process.execPath, args: [mcpStdio], env: { TOKEN_MOCK: "rahasia-env-mock" },
  url: "", token: "", headers: {} });
check("MCP stdio alat terbaca", mcp1.data.server.tools.length === 1, JSON.stringify(mcp1.data).slice(0, 300));
check("env MCP tidak bocor", !JSON.stringify(mcp1.data).includes("rahasia-env-mock"));
const mcp2 = await api("POST", "/api/mcp/servers", { name: "Mock HTTP", transport: "http",
  command: "", args: [], env: {}, url: `${MOCK}/mcp`, token: "token-http-mock", headers: {} });
check("MCP HTTP alat terbaca", mcp2.data.server.tools.length === 1, JSON.stringify(mcp2.data).slice(0, 300));
const slack = await api("POST", "/api/mcp/catalog/slack/connect", { values: {}, employeeIds: [] });
check("Slack OAuth ditolak jujur", slack.status === 400 && slack.data.error.includes("OAuth"));
const fsPreset = await api("POST", "/api/mcp/catalog/filesystem/connect", { values: {}, employeeIds: [] });
check("preset kolom wajib", fsPreset.status === 400);
if (figmaUp) {
  const figma = await api("POST", "/api/mcp/catalog/figma/connect",
    { values: {}, employeeIds: [sari.id] });
  check("preset katalog tersambung + alat dipasang",
    figma.data.server.tools.length === 1 && figma.data.assignedEmployeeIds.includes(sari.id),
    JSON.stringify(figma.data).slice(0, 300));
}
// Pasang alat stdio ke dadang
data = await office();
const dadangNow = data.employees.find((e) => e.id === dadang.id);
await api("PUT", `/api/employees/${dadang.id}`, {
  ...employeeInput("dadang", dadangNow.jobdesk, dadangNow.character),
  skillIds: ["contoh-tulisan"], mcpTools: [mcp1.data.server.tools[0].key],
});

// Tugas dengan alat tulis (mode bebas)
let task = (await api("POST", "/api/tasks",
  { npcId: dadang.id, brief: "TULISFILE hasil kerja", playerName: "Bos" })).data.task;
let done = await waitFor("tugas tulis selesai", async () => {
  const row = (await office()).tasks.find((t) => t.id === task.id);
  return row && ["selesai", "gagal"].includes(row.status) ? row : null;
});
check("tugas tulis file beneran", done?.status === "selesai", done?.result?.slice(0, 200));
check("file ada di workspace",
  (await readFile(path.join(work, "data", "workspace", dadang.id, "hasil.md"), "utf8").catch(() => ""))
    .includes("isi hasil mock"));

// Aksi kritis selalu minta izin walau mode bebas; tolak
task = (await api("POST", "/api/tasks",
  { npcId: dadang.id, brief: "HAPUSFILE sekarang", playerName: "Bos" })).data.task;
const card = await waitFor("kartu izin kritis", async () => (await office()).approvals[0] || null);
check("kartu izin kritis di mode bebas", card?.level === "kritis" && card?.criticalReason.includes("menghapus"));
if (card) await api("POST", `/api/approvals/${card.id}`, { approved: false });
done = await waitFor("tugas ditolak selesai", async () => {
  const row = (await office()).tasks.find((t) => t.id === task.id);
  return row && ["selesai", "gagal"].includes(row.status) ? row : null;
});
check("penolakan dicatat, file tetap ada", done?.result?.includes("Ditolak pemilik")
  && Boolean(await stat(path.join(work, "data", "workspace", dadang.id, "hasil.md")).catch(() => null)));

// Alat MCP lewat tugas
task = (await api("POST", "/api/tasks",
  { npcId: dadang.id, brief: "MCPALAT tolong", playerName: "Bos" })).data.task;
done = await waitFor("tugas MCP", async () => {
  const row = (await office()).tasks.find((t) => t.id === task.id);
  return row && ["selesai", "gagal"].includes(row.status) ? row : null;
});
check("alat MCP stdio jalan", done?.result?.includes("data mock stdio 7"), done?.result?.slice(0, 200));

// Delegasi
task = (await api("POST", "/api/tasks",
  { npcId: dadang.id, brief: `DELEGASI ${sari.id} bagian desain`, playerName: "Bos" })).data.task;
done = await waitFor("delegasi selesai", async () => {
  const row = (await office()).tasks.find((t) => t.id === task.id);
  return row && ["selesai", "gagal"].includes(row.status) ? row : null;
}, 30000);
data = await office();
const subtask = data.tasks.find((t) => t.parentTaskId === task.id);
check("sub-tugas delegasi", subtask?.status === "selesai" && subtask?.depth === 1
  && subtask?.chain.length === 2, JSON.stringify(subtask).slice(0, 200));
check("hasil induk merangkum delegasi", done?.result?.includes("Delegasi ke sari"));

// Rapat + tindak lanjut
const meeting = await api("POST", "/api/meetings", { topic: "Rencana mock", playerName: "Bos" });
check("rapat semua bicara + notulen", meeting.status === 201
  && meeting.data.meeting.discussion.length === 2
  && meeting.data.meeting.decisions.length === 2, JSON.stringify(meeting.data).slice(0, 300));
const delegate = await api("POST", `/api/meetings/${meeting.data.meeting.id}/delegate`,
  { playerName: "Bos", npcId: "" });
check("tindak lanjut rapat jadi tugas", delegate.data.tasks.length === 1);

// Chat langsung + dokumen
let sent = await api("POST", "/api/chat/messages", {
  conversationId: `direct:${dadang.id}`, text: "Baca dokumen ini", playerName: "Bos",
  files: [{ name: "bahan.txt", dataBase64: Buffer.from("Isi bahan RAHASIA-TEKS-42 selesai.").toString("base64") }],
  mode: "pesan", taskEmployeeId: "", voiceReply: false,
});
check("chat langsung terkirim", sent.status === 201 && sent.data.queued.length === 1);
let reply = await waitFor("balasan chat dokumen", async () =>
  (await office()).chat.messages.find((m) => m.authorType === "karyawan"
    && m.conversationId === `direct:${dadang.id}` && m.text.includes("RAHASIA-TEKS-42")) || null);
check("dokumen diekstrak lokal dan dibaca", Boolean(reply));
data = await office();
check("centang dibaca menyala saat job mulai",
  data.chat.messages.find((m) => m.id === sent.data.message.id)?.readByIds.includes(dadang.id));
const fileId = data.chat.files[0]?.id;
const downloaded = await fetch(`${APP}/api/chat/files/${fileId}?download=1`).then((r) => r.text());
check("unduh berkas chat", downloaded.includes("RAHASIA-TEKS-42"));

// Grup: mention wajib, relevan terbatas
const group = (await api("POST", "/api/chat/groups", { name: "Tim mock", kind: "grup",
  roomId: null, memberIds: [dadang.id, sari.id],
  autoReply: { enabled: true, maxResponders: 1, cooldownSeconds: 0 } })).data.group;
sent = await api("POST", "/api/chat/messages", { conversationId: group.id,
  text: "@sari tolong cek ini", playerName: "Bos", files: [], mode: "pesan",
  taskEmployeeId: "", voiceReply: false });
check("@mention wajib menjawab", sent.data.queued.some((j) => j.employeeId === sari.id && j.reason === "mention"),
  JSON.stringify(sent.data.queued));
await waitFor("balasan mention", async () =>
  (await office()).chat.messages.find((m) => m.conversationId === group.id && m.employeeId === sari.id) || null);
sent = await api("POST", "/api/chat/messages", { conversationId: group.id,
  text: "Siapa yang pegang naskah konten video?", playerName: "Bos", files: [], mode: "pesan",
  taskEmployeeId: "", voiceReply: false });
check("penyahut relevan terbatas", sent.data.queued.length <= 1
  && sent.data.queued.every((j) => j.reason === "relevan"), JSON.stringify(sent.data.queued));
await sleep(600);

// Grup ruangan + tugas dari chat
const room = await api("POST", "/api/chat/groups", { name: "Studio", kind: "ruangan",
  roomId: "studio", memberIds: [sari.id],
  autoReply: { enabled: true, maxResponders: 2, cooldownSeconds: 120 } });
check("grup ruangan", room.status === 201 && room.data.group.roomName === "Studio ungu");
sent = await api("POST", "/api/chat/messages", { conversationId: `direct:${sari.id}`,
  text: "Kerjakan ringkasan mock", playerName: "Bos", files: [], mode: "tugas",
  taskEmployeeId: sari.id, voiceReply: false });
check("tugas dari chat", Boolean(sent.data.task?.id));
await waitFor("hasil tugas balik ke chat", async () =>
  (await office()).chat.messages.find((m) => m.kind === "hasil-tugas"
    && m.taskId === sent.data.task.id) || null, 30000);
check("hasil tugas di chat yang sama", true);

// Obrolan singkat kantor + otak CLI per karyawan
data = await office();
const sariNow = data.employees.find((e) => e.id === sari.id);
await api("PUT", `/api/employees/${sari.id}`, {
  ...employeeInput("sari", sariNow.jobdesk, sariNow.character),
  harnessId: "opencode", mcpTools: sariNow.mcpTools,
});
const chat = await api("POST", "/api/chat", { npcId: sari.id, message: "Halo, lagi apa?",
  history: [], playerName: "Bos", activity: "kerja", room: "Studio" });
check("obrolan lewat CLI lokal", chat.data.reply?.includes("CLI mock"), JSON.stringify(chat.data));

// Persistensi: restart binary, data tetap
child.kill("SIGTERM");
await sleep(300);
const again = spawn(BINARY, [], { cwd: work,
  env: { ...process.env, PORT: "4317", HOST: "127.0.0.1" }, stdio: "ignore" });
await waitFor("server nyala lagi", async () => {
  try { return (await api("GET", "/api/health")).status === 200 || null; } catch { return null; }
});
data = await office();
check("data persisten setelah restart", data.employees.length === 2 && data.meetings.length === 1
  && data.chat.groups.length === 2);
check("status koneksi persisten", data.harness.brains.custom.connection.state === "terhubung");
// Boot frame pertama: orang dan statusnya ada, riwayatnya menyusul.
const boot = (await api("GET", "/api/office/boot")).data;
check("boot membawa kantor, bukan riwayat", boot.boot === true
  && boot.employees.length === data.employees.length
  && boot.notes.length === data.notes.length
  && boot.chat.messages.length === 0 && boot.chat.files.length === 0
  && boot.meetings.length === 0 && boot.skills.length === 0
  && boot.mcpServers.length === 0
  && boot.tasks.every((t) => t.status === "dikerjakan" || t.status === "antrean")
  && Object.keys(boot.chat.statuses).length === data.employees.length
  && data.chat.messages.length > 0 && data.meetings.length === 1);
check("boot lebih kecil dari data penuh",
  JSON.stringify(boot).length < JSON.stringify(data).length,
  `${JSON.stringify(boot).length} lawan ${JSON.stringify(data).length} byte`);
again.kill("SIGTERM");
mock.close();
figmaMock.close();

const size = (await stat(BINARY)).size;
console.log(`Binary: ${(size / 1024 / 1024).toFixed(2)} MB · start sampai health: ${startupMs} ms`);
console.log(`${passed} pemeriksaan lolos, ${failures.length} gagal.`);
for (const failure of failures) console.log("GAGAL:", failure);
process.exit(failures.length ? 1 : 0);
