import type { OfficeProfile } from "./office";

/** Every brain an employee can run on, in settings-page order. */
export const BRAIN_OPTIONS = [
  { id: "openai", label: "OpenAI", group: "API provider", note: "Chat Completions" },
  { id: "anthropic", label: "Anthropic", group: "API provider", note: "Messages API" },
  { id: "gemini", label: "Gemini", group: "API provider", note: "GenerateContent" },
  { id: "openrouter", label: "OpenRouter", group: "API provider", note: "Banyak model, satu kunci" },
  { id: "custom", label: "Custom provider", group: "API provider", note: "Base URL sendiri" },
  { id: "claude-code", label: "Claude Code", group: "Agent CLI lokal", note: "CLI terpasang & sudah login" },
  { id: "codex", label: "Codex", group: "Agent CLI lokal", note: "CLI terpasang & sudah login" },
  { id: "opencode", label: "OpenCode", group: "Agent CLI lokal", note: "CLI terpasang & sudah login" },
  { id: "hermes", label: "Hermes Agent", group: "Harness eksternal", note: "API server resmi Hermes" },
  { id: "openclaw", label: "OpenClaw", group: "Harness eksternal", note: "HTTP API resmi Gateway" },
  { id: "openbot", label: "OpenBot", group: "Harness eksternal", note: "Local scripts API resmi" },
  { id: "generic", label: "Adapter generik", group: "Harness eksternal", note: "Endpoint harness lain" },
] as const;

export type BrainId = (typeof BRAIN_OPTIONS)[number]["id"];
export type PermissionMode = "tanya-semua" | "tanya-berbahaya" | "bebas";
export type NoteColor = "kuning" | "pink" | "hijau" | "biru" | "oranye";

export const PERMISSION_OPTIONS: Array<{ id: PermissionMode; label: string; note: string }> = [
  { id: "tanya-semua", label: "Tanya semua", note: "Setiap aksi alat minta izin dulu. Bawaan awal." },
  { id: "tanya-berbahaya", label: "Tanya yang berbahaya", note: "Baca file bebas; tulis file dan terminal ditanya." },
  { id: "bebas", label: "Bebas", note: "Jalan sendiri di folder kerjanya." },
];

export function brainLabel(id: string): string {
  return BRAIN_OPTIONS.find((brain) => brain.id === id)?.label ?? id;
}

/** The office's own tools, standard for every employee. */
export const BUILTIN_TOOLS = [
  { id: "list_files", label: "Lihat folder kerja" },
  { id: "read_file", label: "Baca file" },
  { id: "write_file", label: "Tulis file" },
  { id: "delete_file", label: "Hapus file" },
  { id: "run_command", label: "Perintah terminal" },
] as const;

export type ToolLevel = "biasa" | "berisiko" | "kritis";

/** One tool an installed MCP server offers, as the office classifies it. */
export interface McpTool {
  /** mcp:<server>:<tool> — the exact name an employee calls. */
  key: string;
  serverId: string;
  serverName: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, boolean>;
  level: ToolLevel;
  criticalReason: string;
}

/** An MCP server as the browser may see it: never a secret value. */
export interface McpServer {
  id: string;
  /** Katalog bawaan yang melahirkan server ini; kosong untuk server manual. */
  presetId: string;
  name: string;
  transport: "stdio" | "http";
  command: string;
  argsCount: number;
  envKeys: string[];
  url: string;
  hasToken: boolean;
  headerKeys: string[];
  tools: McpTool[];
  lastError: string;
  createdAt: string;
  updatedAt: string;
}

export interface McpServerInput {
  name: string;
  transport: "stdio" | "http";
  command: string;
  args: string[];
  env: Record<string, string>;
  url: string;
  token: string;
  headers: Record<string, string>;
}

/** Instructions plus the tools they allow, installed per employee. */
export interface Skill {
  id: string;
  name: string;
  description: string;
  instructions: string;
  /** Built-in tool ids and/or MCP tool keys. */
  tools: string[];
  example: boolean;
}

export type SkillInput = Omit<Skill, "id" | "example">;

export type EmployeeCharacter =
  | { type: "library"; id: string }
  | { type: "upload"; imageDataUrl: string };

export interface CapabilityOverride {
  image: boolean | null;
  file: boolean | null;
  voice: boolean | null;
}

export interface Employee {
  id: string;
  name: string;
  role: string;
  jobdesk: string;
  character: EmployeeCharacter;
  /** null = ikuti harness utama kantor. */
  harnessId: BrainId | null;
  /** null = ikuti mode izin kantor. */
  permissionMode: PermissionMode | null;
  memory: string;
  workspace: string;
  /** Skills installed for this employee. */
  skillIds: string[];
  /** MCP tool keys installed directly; skills can add more. */
  mcpTools: string[];
  capabilityOverride: CapabilityOverride;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeInput {
  name: string;
  role: string;
  jobdesk: string;
  character: EmployeeCharacter;
  harnessId: BrainId | null;
  permissionMode: PermissionMode | null;
  memory: string;
  workspace: string;
  skillIds: string[];
  mcpTools: string[];
  capabilityOverride: CapabilityOverride;
}

export interface Note {
  id: number;
  text: string;
  color: NoteColor;
  createdAt: string;
}

export interface OfficeTask {
  id: number;
  npcId: string;
  brief: string;
  status: "antrean" | "dikerjakan" | "selesai" | "gagal";
  result: string | null;
  harnessId?: string;
  createdAt: string;
  completedAt: string | null;
  /** Delegation tree: null parent is a root task. */
  parentTaskId: number | null;
  rootTaskId: number;
  depth: number;
  chain: string[];
  delegatedBy: string | null;
  source: "pemilik" | "delegasi" | "rapat" | "chat";
  meetingId: number | null;
  playerName?: string;
  chatConversationId: string | null;
  chatMessageId: number | null;
  chatAttachmentIds: string[];
}

export interface Meeting {
  id: number;
  topic: string;
  discussion: Array<{ npcId: string; text: string }>;
  decisions: string[];
  followups: Array<{ npcId: string; task: string }>;
  createdAt: string;
}

/** One permission card an employee is parked on. */
export interface Approval {
  id: string;
  taskId: number;
  npcId: string;
  employeeName: string;
  tool: string;
  title: string;
  detail: string;
  reason: string;
  level: "biasa" | "berisiko" | "kritis";
  criticalReason: string;
  createdAt: string;
}

export type BrainConnectionState =
  | "terhubung"
  | "belum-dites"
  | "belum-diatur"
  | "gagal";

/**
 * What the local server can prove about one exact configuration.
 * Complete fields alone are "belum-dites", never "terhubung": only a
 * recorded connection test or real call can connect or fail a brain.
 */
export interface BrainConnection {
  state: BrainConnectionState;
  label: string;
  detail: string;
  checkedAt: string | null;
  source: "tes" | "panggilan" | null;
}

export interface HarnessBrainStatus {
  id: BrainId;
  label: string;
  configured: boolean;
  connection: BrainConnection;
}

export interface HarnessStatus {
  mainHarness: BrainId;
  label: string;
  model: string;
  configured: boolean;
  connection: BrainConnection;
  brains: Record<BrainId, HarnessBrainStatus>;
  permissionMode: PermissionMode;
}

export interface ChatGroup {
  id: string;
  name: string;
  kind: "grup" | "ruangan";
  roomId: string | null;
  roomName: string;
  memberIds: string[];
  autoReply: { enabled: boolean; maxResponders: number; cooldownSeconds: number };
  memory: string;
  lastAutoReplyAt: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export type ChatGroupInput = Pick<ChatGroup, "name" | "kind" | "roomId" | "memberIds" | "autoReply">;

export interface ChatMessage {
  id: number;
  conversationId: string;
  authorType: "bos" | "karyawan" | "sistem";
  employeeId: string | null;
  text: string;
  attachmentIds: string[];
  mentionIds: string[];
  taskId: number | null;
  kind: "pesan" | "tugas" | "hasil-tugas" | "status";
  voice: boolean;
  transferToIds: string[];
  sourceMessageId: number | null;
  /** The quoted message in this same conversation, if any. */
  replyToId: number | null;
  /** Employees whose chat or task job for this message really started. */
  readByIds: string[];
  readAt: string | null;
  createdAt: string;
}

export interface ChatFile {
  id: string;
  conversationId: string;
  name: string;
  mime: string;
  size: number;
  kind: "gambar" | "dokumen" | "voice" | "berkas";
  recipientIds: string[];
  uploaderType: "bos" | "karyawan";
  employeeId: string | null;
  extractionNote: string;
  transcript: string;
  hasExtractedText: boolean;
  createdAt: string;
}

export interface ChatQueueJob {
  id: string;
  conversationId: string;
  messageId: number;
  employeeId: string;
  reason: "langsung" | "mention" | "relevan";
  voice: boolean;
  status: "antrean" | "dikerjakan";
  createdAt: string;
}

export interface OfficeNotification {
  id: number;
  type: "pesan" | "tugas-selesai" | "tugas-gagal";
  title: string;
  body: string;
  taskId: number | null;
  conversationId: string | null;
  messageId: number | null;
  readAt: string | null;
  createdAt: string;
}

export interface ChatSettings {
  browser: { messages: boolean; tasks: boolean; approvals: boolean };
  transcriptionCommand: string;
}

export interface ChatStatus {
  state: "online" | "belum-dites" | "sibuk" | "tidak-tersambung";
  label: string;
  queuedChat: number;
  queuedTasks: number;
  taskId: number | null;
}

export interface ModelCapabilities {
  image: boolean;
  file: boolean;
  voice: boolean;
  detected: { image: boolean; file: boolean; voice: boolean };
  override: CapabilityOverride;
  brainId: BrainId;
  brainLabel: string;
  model: string;
  note: string;
}

export interface ChatData {
  groups: ChatGroup[];
  messages: ChatMessage[];
  files: ChatFile[];
  queue: ChatQueueJob[];
  notifications: OfficeNotification[];
  settings: ChatSettings;
  statuses: Record<string, ChatStatus>;
  capabilities: Record<string, ModelCapabilities>;
  rooms: Array<{ id: string; name: string }>;
}

export interface OfficeData {
  /** True only for the first-frame payload: profile, employees, notes,
   *  active tasks, approvals, and harness status, with chat history,
   *  old meetings, skills, and MCP servers still on their way. */
  boot?: boolean;
  profile: OfficeProfile | null;
  employees: Employee[];
  notes: Note[];
  tasks: OfficeTask[];
  meetings: Meeting[];
  officeMemory: string;
  skills: Skill[];
  mcpServers: McpServer[];
  approvals: Approval[];
  harness: HarnessStatus;
  chat: ChatData;
}

export interface BrainConfigView {
  id: BrainId;
  label: string;
  kind: "api" | "custom" | "cli" | "external" | "openbot";
  format: "openai" | "anthropic" | "gemini";
  model: string;
  baseUrl: string;
  command: string;
  agentId: string;
  automationDir: string;
  hasApiKey: boolean;
  apiKeySource: "file" | "env" | null;
  configured: boolean;
  connection: BrainConnection;
}

export interface HarnessSettings {
  mainHarness: BrainId;
  permissionMode: PermissionMode;
  workspaceRoot: string;
  officeMemory: string;
  brains: Record<BrainId, BrainConfigView>;
}

export interface BrainDraft {
  model: string;
  baseUrl: string;
  format: string;
  command: string;
  agentId: string;
  automationDir: string;
  apiKey?: string;
  clearApiKey?: boolean;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    const message =
      data && typeof data === "object" && "error" in data && typeof data.error === "string"
        ? data.error
        : `Server lokal menjawab ${response.status}. Coba lagi ya.`;
    throw new Error(message);
  }
  return data as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

export const api = {
  getOffice: (_args: Record<string, never> = {}) => request<OfficeData>("/api/office"),

  /** Just enough office for the first frame; the full history follows
   *  in idle time. See OfficeData.boot. */
  getOfficeBoot: () => request<OfficeData>("/api/office/boot"),

  saveProfile: (profile: OfficeProfile) =>
    request<{ profile: OfficeProfile }>("/api/profile", json("PUT", profile)),

  saveOfficeMemory: (officeMemory: string) =>
    request<{ officeMemory: string }>("/api/memory", json("PUT", { officeMemory })),

  answerApproval: (id: string, approved: boolean) =>
    request<{ ok: boolean; approved: boolean }>(
      `/api/approvals/${encodeURIComponent(id)}`,
      json("POST", { approved }),
    ),

  addEmployee: (input: EmployeeInput) =>
    request<{ employee: Employee }>("/api/employees", json("POST", input)),

  updateEmployee: (id: string, input: EmployeeInput) =>
    request<{ employee: Employee }>(`/api/employees/${encodeURIComponent(id)}`, json("PUT", input)),

  deleteEmployee: (id: string) =>
    request<{ ok: boolean }>(`/api/employees/${encodeURIComponent(id)}`, { method: "DELETE" }),

  addNote: (args: { text: string; color: NoteColor }) =>
    request<{ note: Note }>("/api/notes", json("POST", args)),

  updateNote: (args: { id: number; text: string; color: NoteColor }) =>
    request<{ ok: boolean }>(`/api/notes/${args.id}`, json("PUT", args)),

  deleteNote: (args: { id: number }) =>
    request<{ ok: boolean }>(`/api/notes/${args.id}`, { method: "DELETE" }),

  chatWithEmployee: (args: {
    npcId: string;
    message: string;
    history: Array<{ role: "user" | "employee"; text: string }>;
    playerName: string;
    activity: string;
    room: string;
  }) => request<{ reply: string }>("/api/chat", json("POST", args)),

  addChatGroup: (input: ChatGroupInput) =>
    request<{ group: ChatGroup }>("/api/chat/groups", json("POST", input)),

  updateChatGroup: (id: string, input: ChatGroupInput) =>
    request<{ group: ChatGroup }>(`/api/chat/groups/${encodeURIComponent(id)}`, json("PUT", input)),

  deleteChatGroup: (id: string) =>
    request<{ ok: boolean }>(`/api/chat/groups/${encodeURIComponent(id)}`, { method: "DELETE" }),

  sendChatMessage: (args: {
    conversationId: string;
    text: string;
    playerName: string;
    files: Array<{ name: string; dataBase64: string }>;
    mode: "pesan" | "tugas";
    taskEmployeeId: string;
    voiceReply: boolean;
    replyToId?: number | null;
  }) =>
    request<{
      message: ChatMessage;
      task: OfficeTask | null;
      queued: ChatQueueJob[];
      notice: string;
    }>("/api/chat/messages", json("POST", args)),

  readConversation: (conversationId: string) =>
    request<{ ok: boolean }>(
      `/api/chat/conversations/${encodeURIComponent(conversationId)}/read`,
      json("POST", {}),
    ),

  transferChatMessage: (id: number, employeeId: string, playerName: string) =>
    request<{ message: ChatMessage; notice: string; conversationId: string }>(
      `/api/chat/messages/${id}/transfer`,
      json("POST", { employeeId, playerName }),
    ),

  saveChatSettings: (settings: ChatSettings) =>
    request<{ settings: ChatSettings }>("/api/chat/settings", json("PUT", settings)),

  readNotifications: (types: OfficeNotification["type"][]) =>
    request<{ ok: boolean }>("/api/notifications/read", json("POST", { types })),

  assignTask: (args: { npcId: string; brief: string; playerName: string }) =>
    request<{ task: OfficeTask }>("/api/tasks", json("POST", args)),

  deleteTask: (args: { id: number }) =>
    request<{ ok: boolean }>(`/api/tasks/${args.id}`, { method: "DELETE" }),

  holdMeeting: (args: { topic: string; playerName: string }) =>
    request<{ meeting: Meeting }>("/api/meetings", json("POST", args)),

  deleteMeeting: (args: { id: number }) =>
    request<{ ok: boolean }>(`/api/meetings/${args.id}`, { method: "DELETE" }),

  /** Turn meeting follow-ups (all, or one employee's) into queued tasks. */
  delegateMeeting: (args: { id: number; playerName: string; npcId?: string }) =>
    request<{ tasks: OfficeTask[]; skipped: string[] }>(
      `/api/meetings/${args.id}/delegate`,
      json("POST", { playerName: args.playerName, npcId: args.npcId ?? "" }),
    ),

  addSkill: (input: SkillInput) =>
    request<{ skill: Skill }>("/api/skills", json("POST", input)),

  updateSkill: (id: string, input: SkillInput) =>
    request<{ skill: Skill }>(`/api/skills/${encodeURIComponent(id)}`, json("PUT", input)),

  deleteSkill: (id: string) =>
    request<{ ok: boolean }>(`/api/skills/${encodeURIComponent(id)}`, { method: "DELETE" }),

  addMcpServer: (input: McpServerInput) =>
    request<{ server: McpServer }>("/api/mcp/servers", json("POST", input)),

  /** Sambungkan satu preset katalog: server lokal yang mengisi perintah
   *  atau endpoint-nya, mengetes alatnya, dan menyimpan tokennya. */
  connectMcpPreset: (presetId: string, values: Record<string, string>, employeeIds: string[]) =>
    request<{ server: McpServer; assignedEmployeeIds: string[] }>(
      `/api/mcp/catalog/${encodeURIComponent(presetId)}/connect`,
      json("POST", { values, employeeIds }),
    ),

  refreshMcpServer: (id: string) =>
    request<{ server: McpServer }>(
      `/api/mcp/servers/${encodeURIComponent(id)}/refresh`,
      json("POST", {}),
    ),

  deleteMcpServer: (id: string) =>
    request<{ ok: boolean }>(`/api/mcp/servers/${encodeURIComponent(id)}`, { method: "DELETE" }),

  getHarness: () => request<HarnessSettings>("/api/settings/harness"),

  saveHarness: (args: {
    mainHarness: BrainId;
    permissionMode: PermissionMode;
    workspaceRoot: string;
    brains: Record<BrainId, BrainDraft>;
  }) => request<HarnessSettings>("/api/settings/harness", json("PUT", args)),

  testBrain: (args: { brain: BrainId } & BrainDraft) =>
    request<{ ok: boolean; brain: BrainId; message: string; connection: BrainConnection }>(
      "/api/settings/harness/test",
      json("POST", args),
    ),
};
