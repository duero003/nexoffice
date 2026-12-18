import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { OneScreen } from "./layout";
import {
  BRAIN_OPTIONS,
  BUILTIN_TOOLS,
  PERMISSION_OPTIONS,
  api,
  brainLabel,
  type Approval,
  type BrainConnection,
  type BrainId,
  type CapabilityOverride,
  type ChatData,
  type ChatFile,
  type ChatGroup,
  type ChatGroupInput,
  type ChatMessage,
  type ChatSettings,
  type Employee,
  type EmployeeInput,
  type HarnessSettings,
  type HarnessStatus,
  type McpServer,
  type McpTool,
  type Meeting,
  type ModelCapabilities,
  type Note,
  type NoteColor,
  type OfficeTask,
  type PermissionMode,
  type Skill,
  type ToolLevel,
} from "./api";
import {
  CHARACTER_LIBRARY,
  MAX_EMPLOYEES,
  NOTE_HEX,
  OfficeGame,
  ROOMS,
  ROOM_ZONES,
  dayPhaseLabel,
  displayZone,
  drawAvatar,
  hasInterior,
  libraryCharacter,
  prepareCharacterSprites,
  type Accessory,
  type Appearance,
  type HairStyle,
  type InteriorRoomId,
  type NpcDef,
  type OfficeProfile,
  type RoomZone,
} from "./office";
import type { InteriorHudPerson, RoomInterior } from "./room3d";
import { scheduleIdle } from "./idle";
import {
  VISUAL_QUALITY_STORAGE_KEY,
  normalizeVisualQuality,
  type VisualQuality,
} from "./visualQuality.mjs";
import {
  CHAT_DRAFTS_STORAGE_KEY,
  CHAT_PINNED_STORAGE_KEY,
  EMPTY_CHAT_DRAFT,
  SIDEBAR_STORAGE_KEY,
  arrangeChatConversations,
  chatDayKey,
  chatDeliveryState,
  chatListStamp,
  chatPhoneSurface,
  cleanViewState,
  escapeUiAction,
  isCleanViewKey,
  navForPanel,
  normalizeChatDrafts,
  normalizePinnedConversationIds,
  normalizeSidebarMode,
  officePausedForUi,
  panelAfterNav,
  panelSurface,
  shortChatStatus,
  sidebarAfterAction,
  sidebarSurface,
  togglePinnedConversation,
  updateChatDraft,
  type ChatConversationFilter,
  type ChatDraft,
  type MainNavId,
  type PanelId,
  type SidebarMode,
} from "./uiState.mjs";
import {
  MCP_CATALOG,
  MCP_CATEGORIES,
  filterMcpCatalog,
  mcpPresetAddress,
  type McpPreset,
} from "./mcpCatalog.mjs";
import {
  MOTION_STORAGE_KEY,
  motionDuration,
  motionIsReduced,
  normalizeMotionPreference,
  type MotionPreference,
} from "./motion.mjs";
import {
  PRAYER_CITIES,
  WORSHIP,
  WORSHIP_CHOICES,
  formatMinutes,
  prayerState,
  type PrayerCityId,
  type WorshipKind,
} from "./worship";

/** The same input limits the local server enforces. */
const LIMITS = {
  chat: 1000,
  task: 4000,
  meetingTopic: 500,
  note: 280,
  name: 40,
  officeName: 60,
  status: 80,
  role: 60,
  jobdesk: 2000,
  model: 200,
  baseUrl: 500,
  apiKey: 1000,
} as const;

/**
 * One panel at a time, all of them reached from the six entries of the
 * one main navigation (v0.3.13). Kerja's tabs are Tugas, Rapat, Papan,
 * and Delegasi; Alat's are Harness, Skill, MCP Katalog, and MCP Saya.
 * The character editor and the visual quality live under Pengaturan.
 */
type Panel =
  | "chat"
  | "tim"
  | "tugas"
  | "papan"
  | "rapat"
  | "harness"
  | "karyawan"
  | "kemampuan"
  | "delegasi"
  | "pengaturan"
  | null;
/** Enam menu saja, dimiliki uiState.mjs: Kantor, Chat, Tim, Kerja,
 *  Alat, dan profil dengan Pengaturan di bawah. */
type NavId = MainNavId;
interface MeetingSession {
  topic: string;
  phase: "kumpul" | "diskusi" | "selesai" | "gagal";
  meeting: Meeting | null;
  turn: number;
  error: string;
  startedAt: number;
}
type Task = OfficeTask;
type ChatTurn = { role: "user" | "employee"; text: string };
const GENERIC_LOOK: Appearance = {
  skin: "#d99c6a",
  hairStyle: "short",
  hairColor: "#241a14",
  shirt: "#1f8a80",
  pants: "#2e3a4a",
  accessory: "none",
};

const DEFAULT_PROFILE: OfficeProfile = {
  ...GENERIC_LOOK,
  displayName: "Pemilik",
  officeName: "Kantor Virtual",
  status: "",
  worship: "masjid",
  prayerCity: "jakarta",
};

const EMOTES: Array<{ symbol: string; label: string }> = [
  { symbol: "👋", label: "Lambai tangan" },
  { symbol: "😂", label: "Ketawa" },
  { symbol: "💡", label: "Dapat ide" },
  { symbol: "🎉", label: "Rayakan" },
  { symbol: "❤️", label: "Kirim hati" },
];

function Icon({ d, size = 17 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
const ICONS = {
  tim: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75",
  papan: "M4 4h16v12H4z M4 20h16 M12 16v4 M8 8h5 M8 11.5h8",
  karakter: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2 M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8",
  tutup: "M18 6 6 18 M6 6l12 12",
  kirim: "M22 2 11 13 M22 2l-7 20-4-9-9-4z",
  pin: "M12 21s-7-5.5-7-11a7 7 0 0 1 14 0c0 5.5-7 11-7 11z M12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5",
  rapat: "M3 4h18v11H3z M12 15v3 M8 21l4-3 4 3 M7 11l3-3 2.5 2L16 7",
  kembali: "M19 12H5 M11 6l-6 6 6 6",
  zoom: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M21 21l-4.3-4.3 M11 8v6 M8 11h6",
  masuk: "M14 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5 M3 12h12 M11 8l4 4-4 4",
  putarKiri: "M9 14 4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3",
  putarKanan: "m15 14 5-5-5-5 M20 9H10a6 6 0 0 0 0 12h3",
  zoomKeluar: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M21 21l-4.3-4.3 M8 11h6",
  aturUlang: "M12 3v3 M12 18v3 M3 12h3 M18 12h3 M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  kamera: "M4 8V5a1 1 0 0 1 1-1h3 M16 4h3a1 1 0 0 1 1 1v3 M20 16v3a1 1 0 0 1-1 1h-3 M8 20H5a1 1 0 0 1-1-1v-3 M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  tugas: "M9 3h6v3H9z M9 4.5H6.5A1.5 1.5 0 0 0 5 6v13.5A1.5 1.5 0 0 0 6.5 21h11A1.5 1.5 0 0 0 19 19.5V6a1.5 1.5 0 0 0-1.5-1.5H15 M9 13.5l2 2 4-4.5",
  provider: "M4 21v-7 M4 10V3 M12 21v-9 M12 8V3 M20 21v-5 M20 12V3 M2 14h4 M10 8h4 M18 16h4",
  tambah: "M12 5v14 M5 12h14",
  upload: "M12 16V4 M7 9l5-5 5 5 M4 20h16",
  skill: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z M19 16l.7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7z",
  mcp: "M9 2v6 M15 2v6 M7 8h10v3a5 5 0 0 1-10 0z M12 16v6",
  delegasi: "M6 5a2 2 0 1 0 0-4 2 2 0 0 0 0 4 M6 23a2 2 0 1 0 0-4 2 2 0 0 0 0 4 M18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4 M6 5v14 M18 9c0 5-12 3-12 8",
  visual: "M3 5h18v12H3z M8 21h8 M12 17v4 M7 13l3-3 2 2 4-5",
  kantor: "M5 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16 M3 21h18 M16 10h1.5A1.5 1.5 0 0 1 19 11.5V21 M8.5 7h1.5 M8.5 11h1.5 M8.5 15h1.5 M12.5 7h.01 M12.5 11h.01",
  cpu: "M7 7h10v10H7z M10.5 10.5h3v3h-3z M9.5 7V3.5 M14.5 7V3.5 M9.5 20.5V17 M14.5 20.5V17 M7 9.5H3.5 M7 14.5H3.5 M20.5 9.5H17 M20.5 14.5H17",
  menu: "M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z",
  emote: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M8.5 10h.01 M15.5 10h.01 M8 14.5c1 1.2 2.4 1.8 4 1.8s3-.6 4-1.8",
  mata: "M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7S2.5 12 2.5 12z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  panelKiri: "M4 4h16v16H4z M9.5 4v16",
  lipatKiri: "M11 7l-5 5 5 5 M18 7l-5 5 5 5",
  mataTutup: "M4 4l16 16 M9.9 5.2A9.6 9.6 0 0 1 12 5c6 0 9.5 7 9.5 7a17.6 17.6 0 0 1-2.7 3.2 M6.1 6.8A16.9 16.9 0 0 0 2.5 12S6 19 12 19c1.2 0 2.3-.3 3.3-.7 M9.9 9.9a3 3 0 0 0 4.2 4.2",
  chat: "M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z M8 9h8 M8 13h5",
  berkas: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5 M9 13h6 M9 17h4",
  lampiran: "M21 12.5l-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8L13 5a3.7 3.7 0 0 1 5.2 5.2l-8.2 8.2a1.8 1.8 0 0 1-2.6-2.6L15 8.2",
  mikrofon: "M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z M5 11a7 7 0 0 0 14 0 M12 18v3 M8 21h8",
  unduh: "M12 4v11 M7 10l5 5 5-5 M4 20h16",
  putar: "M8 5v14l11-7z",
  berhenti: "M7 7h10v10H7z",
  cari: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M21 21l-4.3-4.3",
  semat: "M9 3.5h6 M10 3.5v6l-2.2 3.5h8.4L14 9.5v-6 M12 13v7.5",
  lanjut: "M9 6l6 6-6 6",
  balas: "M9 15 4 10l5-5 M4 10h9a7 7 0 0 1 7 7v1",
};

/**
 * The one main navigation, six entries everywhere (v0.3.13, the owner
 * found the old list too long): Kantor, Chat, Tim, Kerja, and Alat in
 * the list, the profile with Pengaturan at the bottom. Kerja holds
 * Tugas, Rapat, Papan, and Delegasi as tabs; Alat holds Harness,
 * Skill, MCP Katalog, and MCP Saya. A flat sidebar on a wide screen,
 * a bottom bar plus a Lainnya sheet on a phone.
 */
const NAV_ITEMS: Record<NavId, { label: string; aria: string; icon: string }> = {
  kantor: { label: "Kantor", aria: "Kantor", icon: ICONS.kantor },
  chat: { label: "Chat", aria: "Chat dan grup", icon: ICONS.chat },
  tim: { label: "Tim", aria: "Tim", icon: ICONS.tim },
  kerja: { label: "Kerja", aria: "Kerja: tugas, rapat, papan, delegasi", icon: ICONS.tugas },
  alat: { label: "Alat", aria: "Alat: harness, skill, dan MCP", icon: ICONS.mcp },
  pengaturan: { label: "Pengaturan", aria: "Pengaturan", icon: ICONS.provider },
};
const NAV_SECTIONS: Array<{ label: string | null; items: NavId[] }> = [
  { label: null, items: ["kantor", "chat", "tim", "kerja", "alat"] },
];
/** Phone bottom bar: Kantor, Chat, Tim, Kerja, then Lainnya for Alat
 *  and Pengaturan. */
const MOBILE_PRIMARY_ITEMS: NavId[] = ["kantor", "chat", "tim", "kerja"];
const MOBILE_MENU_ITEMS: NavId[] = ["alat", "pengaturan"];
const VISUAL_LABEL: Record<VisualQuality, string> = {
  otomatis: "Otomatis",
  ringan: "Ringan",
  tajam: "Tajam",
};

/**
 * The shell's motion, in one place (v0.3.4): whether motion is reduced
 * right now, and whether the open panel is playing its exit. The
 * panel and the permission cards read this instead of each inventing
 * their own timing.
 */
const MotionShellContext = createContext({ reduced: false, panelLeaving: false });

/**
 * Keeps a surface mounted for exactly its exit animation after its
 * state has gone, so nothing in the office vanishes mid-sentence.
 * A new value replaces the old one at once (its entrance plays), and
 * reduced motion keeps nothing waiting: the duration is zero.
 */
function usePresence<T>(value: T | null, reduced: boolean): { value: T | null; leaving: boolean } {
  const last = useRef<T | null>(value);
  if (value !== null) last.current = value;
  const [mounted, setMounted] = useState(value !== null);
  const absent = value === null;
  useEffect(() => {
    if (!absent) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    if (reduced) {
      setMounted(false);
      return;
    }
    const id = setTimeout(() => setMounted(false), motionDuration("exit", reduced));
    return () => clearTimeout(id);
  }, [absent, mounted, reduced]);
  return {
    value: value ?? (mounted ? last.current : null),
    leaving: absent && mounted && !reduced,
  };
}

/** Somebody is typing — three dots, one rhythm, no percentage invented. */
function TypingDots({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 ${className}`} aria-hidden="true">
      <span className="typing-dot h-1.5 w-1.5 rounded-full bg-current" />
      <span className="typing-dot h-1.5 w-1.5 rounded-full bg-current" />
      <span className="typing-dot h-1.5 w-1.5 rounded-full bg-current" />
    </span>
  );
}

/** Somebody is working: a scanning bar, never a made-up percentage. */
function WorkingBar() {
  return (
    <span className="block h-1.5 overflow-hidden rounded-full bg-black/10" aria-hidden="true">
      <span className="lab-scan block h-full w-[30%] rounded-full bg-[var(--ink)]" />
    </span>
  );
}

/**
 * One connection language for the sidebar, top bar, Harness menu,
 * team cards, and chat. Colour never carries it alone: every state
 * also says Terhubung, Belum dites, Belum diatur, or Gagal in text.
 * The server derives the state from the exact saved configuration
 * and its last recorded test or real call.
 */
const CONNECTION_PILL: Record<BrainConnection["state"], string> = {
  terhubung: "ui-pill-teal",
  "belum-dites": "ui-pill-blue",
  "belum-diatur": "ui-pill-soft",
  gagal: "ui-pill-wood",
};

function connectionDotClass(connection: BrainConnection): string {
  return connection.state === "terhubung"
    ? "bg-[var(--office-teal)]"
    : connection.state === "belum-dites"
      ? "bg-[var(--office-blue)]"
      : connection.state === "gagal"
        ? "bg-[var(--office-wood)]"
        : "bg-[var(--surface)] ring-2 ring-[var(--gray-mid)]";
}

function HarnessConnectionPill({ connection }: { connection: BrainConnection }) {
  return (
    <span className={`ui-pill shrink-0 ${CONNECTION_PILL[connection.state]}`}>
      <span className={`h-2 w-2 shrink-0 rounded-full ${connectionDotClass(connection)}`} aria-hidden="true" />
      {connection.label}
    </span>
  );
}

function connectedBrainCount(provider: HarnessStatus): number {
  return Object.values(provider.brains).filter(
    (brain) => brain.connection.state === "terhubung",
  ).length;
}

/** The brain an employee really uses, including whether it follows main. */
function employeeHarness(provider: HarnessStatus, employee: Employee) {
  const id = employee.harnessId ?? provider.mainHarness;
  return {
    id,
    status: provider.brains[id],
    followsMain: employee.harnessId === null,
  };
}

function EmployeeHarnessLine({
  provider,
  employee,
  className = "",
}: {
  provider: HarnessStatus;
  employee: Employee;
  className?: string;
}) {
  const harness = employeeHarness(provider, employee);
  return (
    <span className={`flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 ${className}`}>
      <span className="ui-wrap-text">
        Otak {harness.status.label}
        {harness.followsMain ? " · utama" : ""}
      </span>
      <HarnessConnectionPill connection={harness.status.connection} />
    </span>
  );
}

/** Tab di dalam Kerja dan Alat. Empat tab membungkus dua-dua di HP,
 *  satu baris di layar lebar, teksnya tidak pernah terpotong. */
function PanelTabs<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: Array<{ id: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  label: string;
}) {
  return (
    <div className="mb-4 flex flex-wrap gap-1 rounded-[24px] bg-[var(--chip)] p-1.5 sm:rounded-full" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={value === option.id}
          onClick={() => onChange(option.id)}
          className={`relative min-h-11 min-w-0 flex-1 basis-[42%] rounded-full px-3 py-2.5 text-[13.5px] font-extrabold active:scale-[0.98] sm:basis-0 ${
            value === option.id
              ? "text-white"
              : "text-[var(--dim)] hover:text-[var(--text)]"
          }`}
        >
          {value === option.id && (
            <span className="motion-pill absolute inset-0 rounded-full bg-[var(--ink)]" aria-hidden="true" />
          )}
          <span className="relative">{option.label}</span>
        </button>
      ))}
    </div>
  );
}

const AVATAR_BGS = ["#e0e9e4", "#dfe7eb", "#eee2d3", "#ece5d9"];
function avatarBg(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_BGS[hash % AVATAR_BGS.length] ?? "#ece5d9";
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** A hired employee, in the shape the living office draws and walks. */
function employeeToNpc(employee: Employee, index: number, mainHarness: BrainId = "openai"): NpcDef {
  const library = employee.character.type === "library" ? libraryCharacter(employee.character.id) : null;
  return {
    id: employee.id,
    name: employee.name,
    role: employee.role,
    jobdesk: employee.jobdesk,
    about: employee.jobdesk,
    look: library
      ? library.look
      : { ...GENERIC_LOOK, imageUrl: employee.character.type === "upload" ? employee.character.imageDataUrl : undefined },
    homeActivity: "Di mejanya",
    lines: [`Halo! Aku ${employee.name}, ${employee.role}. Tanya aku sesuai jobdesk yang kamu tulis ya.`],
    bubbles: library?.isRobot
      ? ["Siap membantu.", "Memeriksa jadwal…", "Semua aman.", "Satu-satu ya."]
      : ["Fokus dulu…", "Catat, catat.", "Satu-satu ya.", "Kopi dulu?"],
    homeIndex: index,
    isRobot: Boolean(library?.isRobot),
    harnessLabel: brainLabel(employee.harnessId ?? mainHarness),
  };
}

/** Downscale an uploaded full-body character before it is stored locally. */
async function characterImageFromFile(file: File): Promise<string> {
  if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) {
    throw new Error("Gambarnya harus PNG, JPG, WebP, atau GIF.");
  }
  if (file.size > 12_000_000) throw new Error("Gambarnya terlalu besar. Pakai file di bawah 12 MB ya.");
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const candidate = new Image();
      candidate.onload = () => resolve(candidate);
      candidate.onerror = () => reject(new Error("Gambarnya tidak bisa dibaca. Coba file lain ya."));
      candidate.src = url;
    });
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("Gambarnya kosong. Coba file lain ya.");
    const scale = Math.min(1, 640 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Browser ini belum bisa mengolah gambarnya.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function Avatar({ look, bg, className = "" }: { look: Appearance; bg: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawAvatar(ref.current, look, bg);
  }, [look, bg]);
  return <canvas ref={ref} width={168} height={196} className={className} aria-hidden="true" />;
}

/** The real hired characters, overlapped like a dashboard team card. */
function AvatarStack({
  people,
  limit = 5,
  className = "",
  compact = false,
}: {
  people: NpcDef[];
  limit?: number;
  className?: string;
  compact?: boolean;
}) {
  if (people.length === 0) return null;
  const shown = people.slice(0, limit);
  const extra = people.length - shown.length;
  const face = compact ? "h-10 w-[34px] rounded-[12px]" : "h-12 w-10 rounded-[16px]";
  return (
    <div className={`flex -space-x-2 ${className}`} aria-hidden="true">
      {shown.map((person) => (
        <Avatar
          key={person.id}
          look={person.look}
          bg={avatarBg(person.id)}
          className={`${face} shrink-0 border-2 border-white`}
        />
      ))}
      {extra > 0 && (
        <span className={`grid ${compact ? "h-10 min-w-[34px] rounded-[12px]" : "h-12 min-w-10 rounded-[16px]"} shrink-0 place-items-center border-2 border-white bg-[var(--ink)] px-1 text-[12px] font-extrabold text-white`}>
          +{extra}
        </span>
      )}
    </div>
  );
}

/** MCP tools an employee really has: direct ones plus their skills'. */
function effectiveMcpTools(employee: Employee, skills: Skill[], servers: McpServer[]): McpTool[] {
  const wanted = new Set([
    ...employee.mcpTools,
    ...skills.filter((skill) => employee.skillIds.includes(skill.id)).flatMap((skill) => skill.tools),
  ]);
  return servers.flatMap((server) => server.tools).filter((tool) => wanted.has(tool.key));
}

const TOOL_LEVEL_LABEL: Record<ToolLevel, string> = {
  biasa: "hanya membaca",
  berisiko: "mengubah sesuatu",
  kritis: "berbahaya — selalu tanya",
};

function ToolLevelBadge({ level }: { level: ToolLevel }) {
  return (
    <span
      className={`shrink-0 rounded-full px-2.5 py-1 text-[10.5px] font-extrabold ${
        level === "kritis"
          ? "bg-[var(--ink)] text-white"
          : level === "berisiko"
            ? "bg-white text-[var(--ink)] ring-1 ring-[var(--ink)]"
            : "bg-[var(--chip)] text-[var(--ink)]"
      }`}
    >
      {TOOL_LEVEL_LABEL[level]}
    </span>
  );
}

/** The 360 interior is its own chunk, fetched when a room is focused
 *  or opened, never while the office itself is opening. The promise is
 *  kept, so the second room opens from cache. */
let room3dPromise: Promise<typeof import("./room3d")> | null = null;
function loadRoom3d(): Promise<typeof import("./room3d")> {
  room3dPromise ??= import("./room3d").catch((error: unknown) => {
    room3dPromise = null;
    throw error;
  });
  return room3dPromise;
}

const EMPTY_CHAT: ChatData = {
  groups: [],
  messages: [],
  files: [],
  queue: [],
  notifications: [],
  settings: {
    browser: { messages: true, tasks: true, approvals: true },
    transcriptionCommand: "",
  },
  statuses: {},
  capabilities: {},
  rooms: [],
};

export function App() {
  const queryClient = useQueryClient();
  /** The office opens on the boot payload alone: profile, employees,
   *  notes, active tasks, approvals, harness status. Chat history, old
   *  meetings, skills, and MCP servers arrive in idle time after the
   *  first frame, or at once when a panel that needs them opens. Only
   *  then does polling start, so nothing piles onto the opening. */
  const fullOfficeRef = useRef(false);
  const fullOfficePromise = useRef<Promise<void> | null>(null);
  const [fullOfficeAttempt, setFullOfficeAttempt] = useState(0);
  const loadFullOffice = useCallback((): Promise<void> => {
    if (fullOfficeRef.current) return Promise.resolve();
    fullOfficePromise.current ??= api.getOffice({})
      .then((data) => {
        fullOfficeRef.current = true;
        queryClient.setQueryData(["office"], data);
      })
      .catch(() => {
        // The boot office keeps working; the effect below tries again.
        fullOfficePromise.current = null;
        setTimeout(() => setFullOfficeAttempt((attempt) => attempt + 1), 5000);
      });
    return fullOfficePromise.current;
  }, [queryClient]);
  const office = useQuery({
    queryKey: ["office"],
    queryFn: () => (fullOfficeRef.current ? api.getOffice({}) : api.getOfficeBoot()),
    // While somebody is working — or parked on a permission card — keep
    // an eye out, so the card appears while they are still waiting.
    refetchInterval: (query) =>
      !query.state.data || query.state.data.boot
        ? false
        : query.state.data.tasks.some((t) => t.status === "dikerjakan" || t.status === "antrean") ||
            query.state.data.approvals.length > 0 ||
            query.state.data.chat.queue.length > 0
          ? 2000
          : 10000,
  });
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<OfficeGame | null>(null);
  /**
   * Motion (v0.3.4): the owner's own setting, stored in this browser,
   * under the operating system's prefers-reduced-motion — the system
   * always wins. Reduced means no animation at all, in the CSS and in
   * every timer below.
   */
  const [motionPreference, setMotionPreference] = useState<MotionPreference>(() => {
    try {
      return normalizeMotionPreference(localStorage.getItem(MOTION_STORAGE_KEY));
    } catch {
      return "hidup";
    }
  });
  const [systemReduced, setSystemReduced] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const reducedMotion = motionIsReduced(motionPreference, systemReduced);
  const reducedRef = useRef(reducedMotion);
  reducedRef.current = reducedMotion;
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setSystemReduced(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.motion = reducedMotion ? "dikurangi" : "hidup";
  }, [reducedMotion]);

  const [panel, setPanelState] = useState<Panel>(null);
  const [panelLeaving, setPanelLeaving] = useState(false);
  const panelRef = useRef<Panel>(null);
  panelRef.current = panel;
  const panelTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * Every panel change in the office goes through here, so the drawer
   * always slides out before it is replaced or closed — navigation,
   * Esc, the scrim, a saved form, clean view, all the same motion.
   * The panel stays mounted (and the canvas loop stays paused) for
   * exactly the exit, then the next panel, if any, slides in. Reduced
   * motion swaps at once.
   */
  const setPanel = useCallback((next: Panel | ((current: Panel) => Panel)) => {
    const current = panelRef.current;
    const target = typeof next === "function" ? next(current) : next;
    if (panelTimer.current) clearTimeout(panelTimer.current);
    if (target === current) {
      setPanelLeaving(false);
      return;
    }
    if (current === null || reducedRef.current) {
      panelRef.current = target;
      setPanelLeaving(false);
      setPanelState(target);
      return;
    }
    setPanelLeaving(true);
    panelTimer.current = setTimeout(() => {
      panelRef.current = target;
      setPanelState(target);
      setPanelLeaving(false);
    }, motionDuration("exit"));
  }, []);
  const [menuOpen, setMenuOpen] = useState(false);
  /** Clean view: the sidebar and stage controls step back, the slim
   *  top bar stays. The leaving chrome fades first; the layout (and
   *  the canvas size) changes once, after the fade — and in reverse. */
  const [uiHidden, setUiHiddenState] = useState(false);
  const [uiLeaving, setUiLeaving] = useState(false);
  const [uiEntering, setUiEntering] = useState(true);
  const uiTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setUiHidden = useCallback((hidden: boolean) => {
    if (uiTimer.current) clearTimeout(uiTimer.current);
    if (hidden) {
      setUiEntering(false);
      if (reducedRef.current) {
        setUiLeaving(false);
        setUiHiddenState(true);
        return;
      }
      setUiLeaving(true);
      uiTimer.current = setTimeout(() => {
        setUiHiddenState(true);
        setUiLeaving(false);
      }, motionDuration("exit"));
      return;
    }
    setUiLeaving(false);
    setUiHiddenState(false);
    if (!reducedRef.current) {
      setUiEntering(true);
      uiTimer.current = setTimeout(() => setUiEntering(false), motionDuration("chrome") + 60);
    }
  }, []);
  // The shell arrives once, gently, when the office first opens.
  useEffect(() => {
    const id = setTimeout(() => setUiEntering(false), motionDuration("chrome") + 60);
    return () => clearTimeout(id);
  }, []);
  /**
   * The sidebar's shape (v0.3.6): full, a slim icon rail, or hidden
   * outright, kept in this browser. Only the side sidebar folds or
   * hides — the slim top bar is always there, clean view included,
   * and a phone keeps its bottom bar whatever this says.
   */
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>(() => {
    try {
      return normalizeSidebarMode(localStorage.getItem(SIDEBAR_STORAGE_KEY));
    } catch {
      return "penuh";
    }
  });
  const changeSidebar = (action: "lipat" | "sembunyikan" | "tampilkan") => {
    const next = sidebarAfterAction(sidebarMode, action);
    setSidebarMode(next);
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, next);
    } catch {
      // The shape still applies now if this browser refuses storage.
    }
  };
  const [emotesOpen, setEmotesOpen] = useState(false);
  const [abilitiesTab, setAbilitiesTab] = useState<"skill" | "mcp-katalog" | "mcp-saya">("skill");
  const [settingsTab, setSettingsTab] = useState<"umum" | "profil" | "bahasa" | "aksesibilitas" | "bantuan">("umum");
  const [taskFor, setTaskFor] = useState<string>("");
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [employeeEditorFocus, setEmployeeEditorFocus] = useState<"skill" | null>(null);
  const [visualQuality, setVisualQuality] = useState<VisualQuality>(() => {
    try {
      return normalizeVisualQuality(localStorage.getItem(VISUAL_QUALITY_STORAGE_KEY));
    } catch {
      return "otomatis";
    }
  });
  const visualQualityRef = useRef(visualQuality);
  visualQualityRef.current = visualQuality;
  const [deletingEmployeeId, setDeletingEmployeeId] = useState<string | null>(null);
  const [setupHidden, setSetupHidden] = useState(false);
  const npcsRef = useRef<NpcDef[]>([]);
  const taskStatusRef = useRef<Map<number, string> | null>(null);
  const seenChatMessageRef = useRef<number | null>(null);
  const seenNotificationRef = useRef<Set<string> | null>(null);
  const [dialogue, setDialogue] = useState<{ npc: NpcDef } | null>(null);
  const [greetings, setGreetings] = useState<Record<string, string>>({});
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [chatError, setChatError] = useState("");
  const [ask, setAsk] = useState("");
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const [toast, setToast] = useState("");
  const [snap, setSnap] = useState<ReturnType<OfficeGame["snapshot"]> | null>(null);
  const [hintSeen, setHintSeen] = useState(false);
  const [session, setSession] = useState<MeetingSession | null>(null);
  const [openMeetingId, setOpenMeetingId] = useState<number | null>(null);
  const meetingSeq = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [forcedHour, setForcedHour] = useState<number | null>(null);
  const [debugOpen, setDebugOpen] = useState(false);
  const [focusedRoomId, setFocusedRoomId] = useState<string | null>(null);
  const [interiorRoom, setInteriorRoom] = useState<InteriorRoomId | null>(null);
  const clockTaps = useRef({ count: 0, last: 0 });
  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 4200);
  }, []);

  const savedProfile = office.data?.profile;
  const profile: OfficeProfile = useMemo(
    () => ({ ...DEFAULT_PROFILE, ...(savedProfile ?? {}), sprite: undefined }),
    [savedProfile],
  );
  const employees = useMemo(() => office.data?.employees ?? [], [office.data?.employees]);
  const provider: HarnessStatus = office.data?.harness ?? {
    mainHarness: "openai",
    label: "OpenAI",
    model: "",
    configured: false,
    connection: {
      state: "belum-diatur",
      label: "Belum diatur",
      detail: "Pengaturan harness belum dibaca.",
      checkedAt: null,
      source: null,
    },
    brains: Object.fromEntries(BRAIN_OPTIONS.map((brain) => [brain.id, {
      id: brain.id,
      label: brain.label,
      configured: false,
      connection: {
        state: "belum-diatur",
        label: "Belum diatur",
        detail: "Pengaturan harness belum dibaca.",
        checkedAt: null,
        source: null,
      },
    }])) as HarnessStatus["brains"],
    permissionMode: "tanya-semua",
  };
  const npcs = useMemo(
    () => employees.map((employee, index) => employeeToNpc(employee, index, provider.mainHarness)),
    [employees, provider.mainHarness],
  );
  npcsRef.current = npcs;
  const notes = office.data?.notes ?? [];
  const tasks = office.data?.tasks ?? [];
  const meetings = office.data?.meetings ?? [];
  const approvals = office.data?.approvals ?? [];
  const skills = office.data?.skills ?? [];
  const mcpServers = office.data?.mcpServers ?? [];
  const chat = office.data?.chat ?? EMPTY_CHAT;
  const conversations = useMemo(() => {
    const all: Record<string, ChatTurn[]> = {};
    for (const employee of employees) {
      const saved = chat.messages
        .filter((message) => message.conversationId === `direct:${employee.id}`)
        .map((message) => ({
          role: message.authorType === "bos" ? "user" as const : "employee" as const,
          text: message.text || (message.attachmentIds.length ? "Berkas terlampir. Buka menu Chat untuk melihatnya." : ""),
        }))
        .filter((turn) => turn.text);
      all[employee.id] = saved.length
        ? saved
        : greetings[employee.id]
          ? [{ role: "employee", text: greetings[employee.id] ?? "Halo!" }]
          : [];
    }
    return all;
  }, [chat.messages, employees, greetings]);
  const isChatPending = (employeeId: string) =>
    pendingId === employeeId || chat.queue.some((job) => job.employeeId === employeeId);
  const runningTasks = tasks.filter((t) => t.status === "dikerjakan" || t.status === "antrean");
  const ready = Boolean(office.data);
  const focusedRaw = ROOM_ZONES.find((zone) => zone.id === focusedRoomId) ?? null;
  const focusedZone = focusedRaw ? displayZone(focusedRaw, profile.worship) : null;
  const setupNeeded = !provider.configured || employees.length === 0;
  const bootData = office.data?.boot === true;
  // The full history, after the office is really on screen: two frames
  // for the canvas to paint, then an idle slice. A failed fetch retries
  // through fullOfficeAttempt instead of leaving the boot office alone.
  useEffect(() => {
    if (!bootData) return;
    let inner = 0;
    let cancelIdle: (() => void) | null = null;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        cancelIdle = scheduleIdle(() => { void loadFullOffice(); }, 2500);
      });
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
      cancelIdle?.();
    };
  }, [bootData, fullOfficeAttempt, loadFullOffice]);
  // A panel, a conversation, or a meeting needs the history now.
  useEffect(() => {
    if (panel || dialogue || session) void loadFullOffice();
  }, [panel, dialogue, session, loadFullOffice]);
  // A focused room is a room the owner may walk into, so its 360 chunk
  // may warm up in idle time. Nothing prefetches it at boot.
  useEffect(() => {
    if (!focusedRoomId || !hasInterior(focusedRoomId)) return;
    return scheduleIdle(() => { void loadRoom3d().catch(() => {}); }, 1500);
  }, [focusedRoomId]);
  /**
   * Every stage surface keeps its place for one short exit after its
   * state has gone (usePresence), so a conversation, a room card, the
   * Menu sheet, a toast, and the 360° interior all leave the way they
   * arrived instead of blinking out. The conditions are the ones the
   * office always used; only the leaving is new.
   */
  const stageFree = !uiHidden && !dialogue && !session && !focusedZone && !panel && !interiorRoom;
  const menuPresence = usePresence(menuOpen ? true : null, reducedMotion);
  const dialoguePresence = usePresence(!uiHidden ? dialogue : null, reducedMotion);
  const sessionPresence = usePresence(!uiHidden ? session : null, reducedMotion);
  const roomPresence = usePresence(
    !uiHidden && !dialogue && !session ? focusedZone : null,
    reducedMotion,
  );
  const toastPresence = usePresence(!uiHidden && toast ? toast : null, reducedMotion);
  const debugPresence = usePresence(!uiHidden && debugOpen ? true : null, reducedMotion);
  const setupPresence = usePresence(
    !uiHidden && setupNeeded && !setupHidden && !dialogue && !panel && !interiorRoom &&
      !session && !focusedZone && !debugOpen
      ? true
      : null,
    reducedMotion,
  );
  const hintPresence = usePresence(
    !uiHidden && !hintSeen && !(setupNeeded && !setupHidden) && !dialogue && !debugOpen && !focusedZone
      ? true
      : null,
    reducedMotion,
  );
  const zoomPresence = usePresence(stageFree ? true : null, reducedMotion);
  const emotePresence = usePresence(stageFree && !menuOpen ? true : null, reducedMotion);
  const emotesPresence = usePresence(emotesOpen ? true : null, reducedMotion);
  const nearbyPresence = usePresence(
    !uiHidden && !dialogue && !panel && !session && !focusedZone ? (snap?.nearby ?? null) : null,
    reducedMotion,
  );
  const cameraPresence = usePresence(
    !uiHidden && snap?.cameraManual && !dialogue && !session && !focusedZone ? true : null,
    reducedMotion,
  );
  const interiorPresence = usePresence(interiorRoom, reducedMotion);
  const openAddEmployee = () => {
    setEditingEmployee(null);
    setEmployeeEditorFocus(null);
    setPanel("karyawan");
  };
  const openEmployeeSkills = (employee: Employee) => {
    setEditingEmployee(employee);
    setEmployeeEditorFocus("skill");
    setPanel("karyawan");
  };
  const changeMotionPreference = (next: MotionPreference) => {
    setMotionPreference(next);
    try {
      localStorage.setItem(MOTION_STORAGE_KEY, next);
    } catch {
      // The setting still applies now if this browser refuses storage.
    }
  };
  const changeVisualQuality = (next: VisualQuality) => {
    setVisualQuality(next);
    try {
      localStorage.setItem(VISUAL_QUALITY_STORAGE_KEY, next);
    } catch {
      // The setting still applies now if this browser refuses storage.
    }
    gameRef.current?.setVisualQuality(next);
  };

  // Boot the office once the saved avatar and board are in.
  useEffect(() => {
    if (!ready || !canvasRef.current || gameRef.current) return;
    const game = new OfficeGame(canvasRef.current, profile, {
      onTalk: (id) => {
        const npc = npcsRef.current.find((n) => n.id === id);
        if (!npc) return;
        setUiHidden(false);
        setChatError("");
        setAsk("");
        // First time we meet, they open with something of their own; after
        // that the conversation is whatever the two of you actually said.
        setGreetings((all) =>
          all[npc.id]
            ? all
            : { ...all, [npc.id]: npc.lines[Math.floor(Math.random() * npc.lines.length)] ?? "Halo!" },
        );
        setDialogue({ npc });
      },
      onOpenNotes: () => { setUiHidden(false); setPanel("papan"); },
      onOpenMeeting: () => { setUiHidden(false); setPanel("rapat"); },
      onToast: showToast,
      onRoomFocus: (id) => {
        setFocusedRoomId(id);
        if (id) setHintSeen(true);
        if (gameRef.current) setSnap(gameRef.current.snapshot());
      },
    }, npcsRef.current, visualQualityRef.current);
    gameRef.current = game;
    setSnap(game.snapshot());
    return () => {
      game.destroy();
      gameRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, showToast]);

  useEffect(() => {
    gameRef.current?.setProfile(profile);
  }, [profile]);
  useEffect(() => {
    gameRef.current?.setNotes(notes);
  }, [notes]);
  useEffect(() => {
    gameRef.current?.setEmployees(npcs);
    if (taskFor && !npcs.some((npc) => npc.id === taskFor)) setTaskFor(npcs[0]?.id ?? "");
    if (!taskFor && npcs[0]) setTaskFor(npcs[0].id);
    setDialogue((current) =>
      current && !npcs.some((npc) => npc.id === current.npc.id) ? null : current,
    );
  }, [npcs, taskFor]);
  // Whoever has a real job running heads to their desk and works on it.
  useEffect(() => {
    gameRef.current?.setWorking(
      Object.fromEntries(
        tasks
          .filter((t) => t.status === "dikerjakan")
          .map((t) => [t.npcId, `Ngerjain tugas: ${t.brief.length > 42 ? `${t.brief.slice(0, 42)}…` : t.brief}`]),
      ),
    );
    const before = taskStatusRef.current;
    if (before) {
      for (const t of tasks) {
        if (before.get(t.id) === "dikerjakan" && t.status === "selesai") {
          const npc = npcsRef.current.find((n) => n.id === t.npcId);
          showToast(`Tugas ${npc?.name ?? "tim"} selesai! Hasilnya ada di papan tugas.`);
          gameRef.current?.npcSay(t.npcId, "Selesai! Cek papan tugas ya ✅");
        } else if (before.get(t.id) === "dikerjakan" && t.status === "gagal") {
          const npc = npcsRef.current.find((n) => n.id === t.npcId);
          showToast(`Tugas ${npc?.name ?? "tim"} belum berhasil. Coba kasih lagi dari papan tugas.`);
        }
      }
    }
    taskStatusRef.current = new Map(tasks.map((t) => [t.id, t.status]));
  }, [tasks, showToast]);
  // A real chat answer also happens in the living office. The first
  // full load only sets the baseline, so old history never replays
  // itself; the boot payload carries no messages and sets nothing.
  useEffect(() => {
    if (bootData) return;
    const latest = chat.messages.reduce((max, message) => Math.max(max, message.id), 0);
    if (seenChatMessageRef.current === null) {
      seenChatMessageRef.current = latest;
      return;
    }
    for (const message of chat.messages) {
      if (message.id <= seenChatMessageRef.current) continue;
      if (message.authorType === "karyawan" && message.employeeId) {
        const text = message.text.replace(/\s+/g, " ").trim();
        gameRef.current?.npcSay(
          message.employeeId,
          text.length > 150 ? `${text.slice(0, 147)}…` : text,
        );
      }
    }
    seenChatMessageRef.current = Math.max(seenChatMessageRef.current, latest);
  }, [bootData, chat.messages]);

  // Browser and phone notifications are opt-in through the browser's
  // own permission, then filtered by the owner's per-kind settings.
  // Permission cards are live state, so they join the saved message
  // and task notifications here without pretending to be history.
  useEffect(() => {
    const items = [
      ...chat.notifications
        .filter((item) => !item.readAt)
        .map((item) => ({
          id: `tersimpan:${item.id}`,
          kind: item.type === "pesan" ? "messages" as const : "tasks" as const,
          title: item.title,
          body: item.body,
        })),
      ...approvals.map((card) => ({
        id: `izin:${card.id}`,
        kind: "approvals" as const,
        title: `${card.employeeName} menunggu izin`,
        body: card.title,
      })),
    ];
    if (seenNotificationRef.current === null) {
      seenNotificationRef.current = new Set(items.map((item) => item.id));
      return;
    }
    for (const item of items) {
      if (seenNotificationRef.current.has(item.id)) continue;
      seenNotificationRef.current.add(item.id);
      if (
        chat.settings.browser[item.kind] &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        new Notification(item.title, { body: item.body, tag: item.id });
      }
    }
  }, [approvals, chat.notifications, chat.settings.browser]);

  useEffect(() => {
    const id = setInterval(() => {
      if (!gameRef.current || document.hidden) return;
      const next = gameRef.current.snapshot();
      // Only re-render the HUD when something actually changed — the
      // canvas is busy enough without React repainting on a timer.
      setSnap((before) => (JSON.stringify(before) === JSON.stringify(next) ? before : next));
    }, 500);
    return () => clearInterval(id);
  }, []);

  // The HUD clock (and the siang-malam light behind it) is real time.
  useEffect(() => {
    const id = setInterval(() => {
      setNow((before) => {
        const next = new Date();
        return next.getMinutes() === before.getMinutes() && next.getHours() === before.getHours() ? before : next;
      });
    }, 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    gameRef.current?.setForcedHour(forcedHour);
  }, [forcedHour, ready]);

  // Panels follow the office clock into the night (19.00-05.00, the
  // same hours the canvas darkens); by day the system theme rules.
  useEffect(() => {
    const hour = forcedHour ?? now.getHours() + now.getMinutes() / 60;
    document.documentElement.dataset.office = hour >= 19 || hour < 5 ? "malam" : "terang";
  }, [now, forcedHour]);

  // Inside a room the office keeps living, but only the 3D scene is drawn.
  useEffect(() => {
    gameRef.current?.setInteriorActive(Boolean(interiorRoom));
  }, [interiorRoom, ready]);

  // A full page (Tim, Delegasi, Alat, Pengaturan) has replaced the
  // office, so its canvas loop stops until the page closes. A floating
  // Kerja tab never pauses it: the employees stay alive behind Rapat,
  // Tugas, and Papan. Server work and permission cards continue.
  useEffect(() => {
    gameRef.current?.setRenderPaused(officePausedForUi(panel, Boolean(menuPresence.value)));
  }, [panel, menuPresence.value, ready]);

  useEffect(() => {
    gameRef.current?.setVisualQuality(visualQuality);
  }, [visualQuality, ready]);

  // The canvas bubble follows the same motion setting as the shell.
  useEffect(() => {
    gameRef.current?.setReducedMotion(reducedMotion);
  }, [reducedMotion, ready]);

  // The phone Menu sheet has no place on a wide screen, and Esc closes
  // the one open panel or sheet like every other harness app.
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth >= 768) setMenuOpen(false);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  /** Lihat kantor bersih: panels close, the sidebar leaves, the top bar stays. */
  const enterCleanView = useCallback(() => {
    const clean = cleanViewState();
    setHintSeen(true);
    setPanel(clean.panel);
    setMenuOpen(clean.menuOpen);
    setEmotesOpen(clean.emotesOpen);
    setDialogue(null);
    setDebugOpen(clean.debugOpen);
    setInteriorRoom(null);
    setUiHidden(clean.uiHidden);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isCleanViewKey(event)) {
        if (uiHidden) setUiHidden(false);
        else enterCleanView();
        return;
      }
      if (event.key !== "Escape") return;
      // Inside a 360° room the interior owns Esc and exits first.
      if (interiorRoom) return;
      const action = escapeUiAction({
        menuOpen,
        emotesOpen,
        panel,
        dialogueOpen: Boolean(dialogue),
        debugOpen,
        uiHidden,
        roomFocused: Boolean(focusedRoomId),
      });
      if (action === "menu") setMenuOpen(false);
      else if (action === "emote") setEmotesOpen(false);
      else if (action === "panel") setPanel(null);
      else if (action === "obrolan") setDialogue(null);
      else if (action === "debug") setDebugOpen(false);
      else if (action === "tampilkan-ui") setUiHidden(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel, menuOpen, emotesOpen, dialogue, debugOpen, uiHidden, focusedRoomId, interiorRoom, enterCleanView]);

  const enterRoom = (id: InteriorRoomId) => {
    setHintSeen(true);
    setDialogue(null);
    setPanel(null);
    setInteriorRoom(id);
  };

  /** Five quick taps on the clock open the hidden siang-malam debug. */
  const tapClock = () => {
    const at = Date.now();
    clockTaps.current.count = at - clockTaps.current.last > 2500 ? 1 : clockTaps.current.count + 1;
    clockTaps.current.last = at;
    if (clockTaps.current.count >= 5) {
      clockTaps.current.count = 0;
      setDebugOpen((open) => !open);
    }
  };

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["office"] });

  useEffect(() => {
    if (!dialogue) return;
    const conversationId = `direct:${dialogue.npc.id}`;
    if (!chat.messages.some((message) => message.conversationId === conversationId && !message.readAt)) return;
    void api.readConversation(conversationId).then(invalidate);
    // invalidate is a stable query-client call for this mounted office.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.messages, dialogue]);

  const deleteEmployee = useMutation({
    mutationFn: (id: string) => api.deleteEmployee(id),
    onSuccess: () => {
      setDeletingEmployeeId(null);
      invalidate();
      showToast("Karyawan dihapus dari kantor. Tugas dan notulen lamanya tetap tersimpan.");
    },
    onError: (error) => showToast(errorMessage(error, "Karyawan gagal dihapus. Coba lagi ya.")),
  });

  const reply = useMutation({
    mutationFn: (vars: { npc: NpcDef; text: string }) =>
      api.sendChatMessage({
        conversationId: `direct:${vars.npc.id}`,
        text: vars.text,
        playerName: profile.displayName,
        files: [],
        mode: "pesan",
        taskEmployeeId: "",
        voiceReply: false,
      }),
    onSuccess: ({ notice }) => {
      invalidate();
      if (notice) showToast(notice);
    },
    onError: (error, vars) => {
      gameRef.current?.clearNpcBubble(vars.npc.id);
      setChatError(errorMessage(error, `${vars.npc.name} lagi susah dihubungi. Coba kirim lagi sebentar ya.`));
    },
    onSettled: () => setPendingId(null),
  });

  /** The quick office conversation is the same saved direct chat. */
  const askEmployee = (npc: NpcDef, raw: string) => {
    const text = raw.trim();
    if (!text || pendingId) return;
    setChatError("");
    setPendingId(npc.id);
    gameRef.current?.npcThinking(npc.id);
    reply.mutate({ npc, text });
  };

  const holdMeeting = useMutation({
    mutationFn: (vars: { topic: string; seq: number }) =>
      api.holdMeeting({ topic: vars.topic, playerName: profile.displayName }),
    onSuccess: ({ meeting }, vars) => {
      invalidate();
      if (vars.seq !== meetingSeq.current) return;
      setSession((s) => (s ? { ...s, meeting } : s));
    },
    onError: (e, vars) => {
      if (vars.seq !== meetingSeq.current) return;
      setSession((s) =>
        s ? { ...s, phase: "gagal", error: e instanceof Error && e.message ? e.message : "Rapatnya belum jalan. Coba lagi sebentar ya." } : s,
      );
    },
  });

  /** Everyone walks to the ruang rapat while the discussion is being held. */
  const beginMeeting = (topic: string) => {
    const seq = ++meetingSeq.current;
    setPanel(null);
    setDialogue(null);
    setHintSeen(true);
    setSession({ topic, phase: "kumpul", meeting: null, turn: 0, error: "", startedAt: Date.now() });
    gameRef.current?.startMeeting();
    holdMeeting.mutate({ topic, seq });
  };
  const dismissMeeting = () => {
    meetingSeq.current++;
    gameRef.current?.endMeeting();
    setSession(null);
  };

  // Start talking once the minutes exist and the team is seated (or after
  // half a minute, in case somebody took the scenic route).
  useEffect(() => {
    if (!session || session.phase !== "kumpul" || !session.meeting) return;
    if ((snap?.meetingArrived ?? 0) >= npcs.length || Date.now() - session.startedAt > 30000) {
      setSession((s) => (s && s.phase === "kumpul" ? { ...s, phase: "diskusi", turn: 0 } : s));
    }
  }, [snap, session, npcs.length]);

  // Play the discussion back around the table, one voice at a time.
  useEffect(() => {
    if (!session || session.phase !== "diskusi" || !session.meeting) return;
    const turn = session.meeting.discussion[session.turn];
    if (!turn) {
      setSession((s) => (s ? { ...s, phase: "selesai" } : s));
      return;
    }
    gameRef.current?.npcSay(turn.npcId, turn.text);
    const id = setTimeout(
      () => setSession((s) => (s && s.phase === "diskusi" ? { ...s, turn: s.turn + 1 } : s)),
      Math.min(9500, 3000 + turn.text.length * 42),
    );
    return () => clearTimeout(id);
  }, [session]);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [conversations, dialogue, pendingId]);
  const shown = new Date(now);
  if (forcedHour !== null) shown.setHours(Math.floor(forcedHour), Math.round((forcedHour % 1) * 60), 0, 0);
  const clock = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit" }).format(shown);
  const day = new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short" }).format(now);
  const shownHour = forcedHour ?? now.getHours() + now.getMinutes() / 60;
  /**
   * Chat mode owns one state and hands the shell two surfaces: the
   * conversation list that replaces the left sidebar, and the thread
   * that fills the main area. The hook stays mounted with the office
   * so those surfaces can sit in different parts of the shell without
   * copying chat state or inventing a second conversation list.
   */
  const chatWorkspace = useChatWorkspace({
    open: panel === "chat",
    employees,
    npcs,
    chat,
    activities: snap?.activities ?? {},
    provider,
    skills,
    mcpServers,
    playerName: profile.displayName,
    onChanged: invalidate,
    showToast,
    onAddEmployee: openAddEmployee,
    onEditEmployee: (employee) => {
      setEditingEmployee(employee);
      setEmployeeEditorFocus(null);
      setPanel("karyawan");
    },
    onOpenTasks: () => setPanel("tugas"),
    onClose: () => setPanel(null),
  });

  if (office.isPending) {
    return (
      <OneScreen maxWidth="100%" className="design-shell">
        <OneScreen.Fill className="grid place-items-center px-5">
          <div className="ui-card w-full max-w-sm p-7 text-center">
            <span className="office-breathe mx-auto grid h-14 w-14 place-items-center rounded-[20px] bg-[var(--ink)] text-white" aria-hidden="true">
              <Icon d={ICONS.kantor} size={26} />
            </span>
            <p className="mt-4 text-[22px] font-extrabold tracking-[-0.035em] text-[var(--text)]">Membuka kantor…</p>
            <p className="mt-1 text-sm text-[var(--dim)]">Menyiapkan ruangan, lampu, dan mesin kopi.</p>
            <p className="mt-4 text-[var(--ink)]"><TypingDots /></p>
          </div>
      </OneScreen.Fill>
      </OneScreen>
    );
  }
  if (office.error) {
    return (
      <OneScreen maxWidth="100%" className="design-shell">
        <OneScreen.Fill className="grid place-items-center px-5">
          <div className="sheet-up ui-card w-full max-w-sm p-7 text-center">
            <span className="ui-pill ui-pill-black">Server lokal</span>
            <p className="mt-3 text-[22px] font-extrabold tracking-[-0.035em] text-[var(--text)]">Kantornya belum bisa dibuka.</p>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">Server lokalnya belum menjawab. Pastikan perintah nexoffice masih jalan di terminal, lalu coba lagi.</p>
            <button type="button" onClick={() => office.refetch()} className="ui-button-black mt-5 min-h-11 rounded-full px-6 py-3 text-sm font-extrabold active:scale-95">
              Coba lagi
            </button>
          </div>
        </OneScreen.Fill>
      </OneScreen>
    );
  }

  const zoomAtClose = !snap || snap.officeZoom >= 0.999;
  const zoomAtFull = !snap || snap.officeZoom <= snap.officeZoomMin + 0.001;
  /* ----- The one main navigation, six entries ---------------------- */
  const activeNav: NavId = navForPanel(panel);
  const activeDelegations = tasks.filter(
    (t) => t.parentTaskId && (t.status === "dikerjakan" || t.status === "antrean"),
  );
  const unreadMessages = chat.messages.filter(
    (message) => message.authorType !== "bos" && !message.readAt,
  ).length;
  const unreadTaskNotifications = chat.notifications.filter(
    (item) => item.type !== "pesan" && !item.readAt,
  ).length;
  const navBadge = (id: NavId): number =>
    id === "chat"
      ? unreadMessages
      : id === "kerja"
        ? runningTasks.length + unreadTaskNotifications + approvals.length
        : 0;
  const navWarning = (id: NavId): boolean =>
    id === "alat" &&
    (provider.connection.state === "belum-diatur" || provider.connection.state === "gagal");
  /**
   * Every menu entry opens from here, and only one panel is ever open.
   * The entry that owns the panel already open closes it again, Kerja
   * opens on Tugas, Alat on Harness, and Kantor closes whatever is
   * open. A panel can always be dismissed from the same navigation
   * that opened it.
   */
  const goNav = (id: NavId) => {
    setHintSeen(true);
    setMenuOpen(false);
    setEmotesOpen(false);
    setDialogue(null);
    setInteriorRoom(null);
    if (id === "kerja" && activeNav !== "kerja" && unreadTaskNotifications > 0) {
      void api.readNotifications(["tugas-selesai", "tugas-gagal"]).then(invalidate);
    }
    setPanel((current) => panelAfterNav(current, id));
  };
  /** Buka satu permukaan persisnya: status harness, aktivitas terakhir,
   *  dan tab di dalam Kerja atau Alat. Tidak pernah menutup sebagai
   *  kejutan, tidak seperti entri menu. */
  const openPanel = (next: Exclude<Panel, null>) => {
    setHintSeen(true);
    setMenuOpen(false);
    setEmotesOpen(false);
    setDialogue(null);
    setInteriorRoom(null);
    if (next === "tugas" && panel !== "tugas" && unreadTaskNotifications > 0) {
      void api.readNotifications(["tugas-selesai", "tugas-gagal"]).then(invalidate);
    }
    setPanel(next);
  };
  /** Tab Kerja yang sama di empat permukaannya. Tugas, Rapat, dan Papan
   *  tetap melayang di atas kantor; Delegasi halaman penuh. */
  const kerjaTabs = (value: "tugas" | "rapat" | "papan" | "delegasi") => (
    <PanelTabs
      label="Tab Kerja"
      value={value}
      onChange={(next) => openPanel(next)}
      options={[
        { id: "tugas", label: "Tugas" },
        { id: "rapat", label: "Rapat" },
        { id: "papan", label: "Papan" },
        { id: "delegasi", label: activeDelegations.length ? `Delegasi · ${activeDelegations.length}` : "Delegasi" },
      ]}
    />
  );
  /** Tab Alat yang sama: Harness, Skill, MCP Katalog, MCP Saya. */
  const alatTabs = (value: "harness" | "skill" | "mcp-katalog" | "mcp-saya") => (
    <PanelTabs
      label="Tab Alat"
      value={value}
      onChange={(next) => {
        if (next === "harness") {
          openPanel("harness");
          return;
        }
        setAbilitiesTab(next);
        openPanel("kemampuan");
      }}
      options={[
        { id: "harness", label: "Harness" },
        { id: "skill", label: `Skill · ${skills.length}` },
        { id: "mcp-katalog", label: `MCP Katalog · ${MCP_CATALOG.length}` },
        { id: "mcp-saya", label: `MCP Saya · ${mcpServers.length}` },
      ]}
    />
  );
  /** The one close every drawer uses: back to the office, never a detour. */
  const closePanel = () => setPanel(null);
  /**
   * Chat borrows the left sidebar without rewriting its saved shape.
   * The same pure state function the verification imports decides
   * whether this render shows chat, the full menu, the rail, or no
   * menu sidebar at all.
   */
  const shownSidebar = sidebarSurface(panel, sidebarMode);
  const navBadgePill = (id: NavId, className: string) =>
    navBadge(id) > 0 ? (
      <span key={navBadge(id)} className={`motion-pop grid h-6 min-w-6 place-items-center rounded-full bg-white px-1.5 text-[11px] font-extrabold text-[var(--ink)] ring-1 ring-black/20 ${className}`}>
        {navBadge(id)}
      </span>
    ) : navWarning(id) ? (
      <span className={`motion-pop h-2.5 w-2.5 rounded-full bg-white ring-2 ring-[var(--ink)] ${className}`} aria-hidden="true" />
    ) : null;
  const pendingEmployeeId =
    pendingId ?? chat.queue.find((job) => job.status === "dikerjakan")?.employeeId;
  const pendingNpc = pendingEmployeeId
    ? npcs.find((n) => n.id === pendingEmployeeId)
    : undefined;
  /** Recent activity is the office's own record, never filler: the
   *  newest saved tasks, meetings, and chat messages, each opening
   *  the real surface it came from. */
  const recentActivity = [
    ...tasks.map((task) => ({
      id: `tugas-${task.id}`,
      label: task.brief,
      detail: `${employees.find((employee) => employee.id === task.npcId)?.name ?? "Karyawan lama"} · ${task.status}`,
      at: task.completedAt ?? task.createdAt,
      panel: "tugas" as Exclude<Panel, null>,
      icon: ICONS.tugas,
    })),
    ...meetings.map((meeting) => ({
      id: `rapat-${meeting.id}`,
      label: meeting.topic,
      detail: "Notulen rapat",
      at: meeting.createdAt,
      panel: "rapat" as Exclude<Panel, null>,
      icon: ICONS.rapat,
    })),
    ...chat.messages.map((message) => {
      const group = chat.groups.find((item) => item.id === message.conversationId);
      const directId = message.conversationId.startsWith("direct:")
        ? message.conversationId.slice("direct:".length)
        : message.employeeId;
      const person = employees.find((employee) => employee.id === directId)?.name;
      return {
        id: `chat-${message.id}`,
        label: message.text || "Berkas terlampir",
        detail: group ? `Grup ${group.name}` : person ? `Chat ${person}` : "Chat kantor",
        at: message.createdAt,
        panel: "chat" as Exclude<Panel, null>,
        icon: ICONS.chat,
      };
    }),
  ]
    .filter((item) => Number.isFinite(Date.parse(item.at)))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 4);
  const sidebarItem = (id: NavId) => {
    const item = NAV_ITEMS[id];
    const active = activeNav === id;
    return (
      <button
        key={id}
        type="button"
        aria-label={item.aria}
        aria-current={active ? "page" : undefined}
        onClick={() => goNav(id)}
        className={`relative flex min-h-10 w-full items-center gap-3 rounded-full px-4 py-2.5 text-left active:scale-[0.98] [@media(min-height:840px)]:min-h-12 ${
          id === "alat" ? "mt-3" : ""
        } ${
          active
            ? "text-white"
            : "text-[#2b2b2b] hover:bg-[var(--surface-soft)] hover:text-[var(--ink)]"
        }`}
      >
        {active && (
          <span className="motion-pill absolute inset-0 rounded-full bg-[var(--ink)]" aria-hidden="true" />
        )}
        <span className="relative shrink-0">
          <Icon d={item.icon} size={19} />
        </span>
        <span className="ui-wrap-text relative flex-1 text-[14.5px] font-bold lg:text-[15px]">
          {item.label}
        </span>
        {navBadgePill(id, "relative shrink-0")}
      </button>
    );
  };
  /** The same menu, folded: one icon per entry, its name on hover. */
  const railItem = (id: NavId) => {
    const item = NAV_ITEMS[id];
    const active = activeNav === id;
    return (
      <button
        key={id}
        type="button"
        aria-label={item.aria}
        aria-current={active ? "page" : undefined}
        title={item.label}
        onClick={() => goNav(id)}
        className={`relative mx-auto grid h-10 w-10 shrink-0 place-items-center rounded-full active:scale-90 [@media(min-height:840px)]:h-11 [@media(min-height:840px)]:w-11 ${
          id === "alat" ? "mt-3" : ""
        } ${
          active
            ? "text-white"
            : "text-[#2b2b2b] hover:bg-[var(--surface-soft)] hover:text-[var(--ink)]"
        }`}
      >
        {active && (
          <span className="motion-pill absolute inset-0 rounded-full bg-[var(--ink)]" aria-hidden="true" />
        )}
        <span className="relative">
          <Icon d={item.icon} size={19} />
        </span>
        {navBadgePill(id, "absolute -right-1 -top-1")}
      </button>
    );
  };
  const bottomItem = (id: NavId) => {
    const item = NAV_ITEMS[id];
    const active = activeNav === id && !menuOpen;
    return (
      <button
        key={id}
        type="button"
        aria-label={item.aria}
        aria-current={active ? "page" : undefined}
        onClick={() => goNav(id)}
        className={`relative flex min-h-[58px] flex-1 flex-col items-center justify-center gap-1 rounded-full px-1 py-2 active:scale-95 ${
          active ? "text-white" : "text-[#555555]"
        }`}
      >
        {active && <span className="motion-indicator absolute inset-0 rounded-full bg-[var(--ink)]" aria-hidden="true" />}
        <span className="relative"><Icon d={item.icon} size={21} /></span>
        <span className="ui-wrap-text relative text-center text-[10.5px] font-extrabold">{item.label}</span>
        {navBadgePill(id, "absolute left-[calc(50%+7px)] top-1.5")}
      </button>
    );
  };
  const menuNeedsAttention =
    provider.connection.state === "belum-diatur" ||
    provider.connection.state === "gagal";
  const shownDialogue = dialoguePresence.value;
  const shownDialogueEmployee = shownDialogue
    ? employees.find((employee) => employee.id === shownDialogue.npc.id)
    : undefined;
  const shownSession = sessionPresence.value;
  const shownZone = roomPresence.value;
  const shownInterior = interiorPresence.value;

  return (
    <MotionShellContext.Provider value={{ reduced: reducedMotion, panelLeaving }}>
    <div className="design-shell flex h-dvh w-full overflow-hidden">
      {/* The one flat left sidebar from the owner's Figma frames,
          attached to the screen edge with no frame around the office.
          Chat replaces it with its wider conversation list and no icon
          rail beside it. Leaving Chat restores the saved full menu,
          rail, or hidden shape. A hidden menu sidebar is not rendered
          and one small top-bar button brings it back. Clean view hides
          the sidebar too, never the top bar. */}
      {shownSidebar !== "sembunyi" && (
      <aside
        key={shownSidebar}
        className={uiHidden ? "hidden" : `ui-sidebar-shell hidden shrink-0 md:block ${
          shownSidebar === "rel"
            ? "ui-sidebar-rail"
            : shownSidebar === "chat"
              ? "ui-sidebar-chat"
              : ""
        } ${uiLeaving || (shownSidebar === "chat" && panelLeaving) ? "chrome-left-out" : "chrome-left-in"}`}
      >
      {shownSidebar === "chat" ? chatWorkspace.sidebar : (
      <div className={`ui-sidebar flex h-full flex-col overflow-hidden ${
        sidebarMode === "rel" ? "px-2 py-3" : "px-3 py-4 lg:px-4"
      }`}>
        {sidebarMode === "rel" ? (
          <div className="flex shrink-0 flex-col items-center gap-2 pb-3 pt-1">
            <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-[16px] bg-[var(--ink)] text-white">
              <Icon d={ICONS.kantor} size={21} />
            </span>
            <button
              type="button"
              onClick={() => changeSidebar("lipat")}
              aria-label="Buka sidebar penuh"
              title="Buka sidebar penuh"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#555555] hover:bg-[var(--surface-soft)] hover:text-[var(--ink)] active:scale-90"
            >
              <Icon d={ICONS.panelKiri} size={17} />
            </button>
          </div>
        ) : (
          <div className="shrink-0 px-1 pb-4 pt-2 lg:px-2">
            <div className="flex items-center gap-2 lg:gap-3">
              <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-[16px] bg-[var(--ink)] text-white">
                <Icon d={ICONS.kantor} size={21} />
              </span>
              <span className="ui-wrap-text flex-1 text-[18px] font-extrabold tracking-[-0.045em] text-[var(--ink)] lg:text-[20px]">nexoffice</span>
              <button
                type="button"
                onClick={() => changeSidebar("lipat")}
                aria-label="Lipat sidebar jadi rel ikon"
                title="Lipat sidebar jadi rel ikon"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#555555] hover:bg-[var(--surface-soft)] hover:text-[var(--ink)] active:scale-90"
              >
                <Icon d={ICONS.panelKiri} size={17} />
              </button>
            </div>
            <p className="ui-wrap-text mt-2 px-1 text-[11.5px] font-semibold text-[var(--dim)]">
              {profile.officeName} · v0.1.0
            </p>
          </div>
        )}
        <nav
          aria-label="Navigasi utama"
          className={`flex min-h-0 flex-1 flex-col overflow-y-auto px-0.5 py-1 ${
            sidebarMode === "rel" ? "ui-rail-scroll" : ""
          }`}
        >
          {NAV_SECTIONS.map((section, index) => (
            <div key={section.label ?? "kantor"} className={index ? "mt-4" : ""}>
              {section.label && sidebarMode !== "rel" && (
                <p className="px-4 pb-2 text-[11px] font-extrabold text-[var(--dim)]">
                  {section.label}
                </p>
              )}
              <div className="flex flex-col gap-1">
                {section.items.map(sidebarMode === "rel" ? railItem : sidebarItem)}
              </div>
            </div>
          ))}
          {sidebarMode !== "rel" && (
            <section aria-label="Aktivitas terakhir" className="mt-6 border-t border-[var(--border)] pt-4">
              <h2 className="px-2 text-[12px] font-extrabold text-[var(--dim)]">Aktivitas terakhir</h2>
              {recentActivity.length ? (
                <div className="mt-2 flex flex-col">
                  {recentActivity.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-label={`Buka aktivitas: ${item.label}`}
                      onClick={() => {
                        if (panel !== item.panel) openPanel(item.panel);
                      }}
                      className="flex min-h-11 min-w-0 items-start gap-2.5 rounded-[12px] px-2 py-2 text-left hover:bg-[var(--surface-soft)] active:scale-[0.99]"
                    >
                      <span className="mt-0.5 shrink-0 text-[var(--office-teal)]"><Icon d={item.icon} size={15} /></span>
                      <span className="min-w-0 flex-1">
                        <span className="ui-one-line text-[12.5px] font-bold text-[var(--text)]" title={item.label}>{item.label}</span>
                        <span className="ui-wrap-text mt-0.5 block text-[11px] font-semibold text-[var(--dim)]">{item.detail} · {taskTime(item.at)}</span>
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="px-2 pt-2 text-[12px] font-semibold leading-snug text-[var(--dim)]">
                  Belum ada tugas, rapat, atau pesan. Aktivitas pertamamu akan muncul di sini.
                </p>
              )}
            </section>
          )}
        </nav>
        {sidebarMode === "rel" ? (
          <div className="mt-3 flex shrink-0 flex-col items-center gap-2 pb-1">
            <button
              type="button"
              onClick={() => openPanel("harness")}
              aria-label={`Harness utama ${provider.label}: ${provider.connection.label}. ${connectedBrainCount(provider)} dari ${BRAIN_OPTIONS.length} harness terhubung. Buka Harness`}
              title={`${provider.label} · ${provider.connection.label} · ${connectedBrainCount(provider)}/${BRAIN_OPTIONS.length} terhubung${pendingNpc ? ` · ${pendingNpc.name} lagi mengetik` : runningTasks.length > 0 ? ` · ${runningTasks.length} tugas lagi jalan` : ""}`}
              className="grid h-11 w-11 place-items-center rounded-full hover:bg-[var(--surface-soft)] active:scale-90"
            >
              <span
                className={`h-2.5 w-2.5 rounded-full ${connectionDotClass(provider.connection)} ${pendingNpc || runningTasks.length > 0 ? "status-pulse" : ""}`}
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              onClick={() => goNav("pengaturan")}
              aria-label="Pengaturan"
              aria-current={activeNav === "pengaturan" ? "page" : undefined}
              title="Pengaturan"
              className={`grid h-11 w-11 place-items-center rounded-full active:scale-90 ${activeNav === "pengaturan" ? "bg-[var(--ink)] text-white" : "text-[var(--gray-strong)] hover:bg-[var(--surface-soft)]"}`}
            >
              <Icon d={ICONS.provider} size={17} />
            </button>
            <button
              type="button"
              onClick={enterCleanView}
              aria-label="Lihat kantor bersih"
              title="Lihat kantor bersih (H)"
              className="ui-button-black grid h-11 w-11 place-items-center rounded-full active:scale-90"
            >
              <Icon d={ICONS.mataTutup} size={17} />
            </button>
            <button
              type="button"
              onClick={() => changeSidebar("sembunyikan")}
              aria-label="Sembunyikan sidebar"
              title="Sembunyikan sidebar"
              className="grid h-9 w-9 place-items-center rounded-full text-[#555555] hover:bg-[var(--surface-soft)] hover:text-[var(--ink)] active:scale-90"
            >
              <Icon d={ICONS.lipatKiri} size={16} />
            </button>
          </div>
        ) : (
        <section aria-label="Status kantor dan profil pemilik" className="mt-3 shrink-0 border-t border-[var(--border)] pt-3">
          <button
            type="button"
            onClick={() => {
              if (panel !== "harness") openPanel("harness");
            }}
            aria-label={`Harness utama ${provider.label}: ${provider.connection.label}. ${connectedBrainCount(provider)} dari ${BRAIN_OPTIONS.length} harness terhubung. Buka Harness`}
            className="w-full min-w-0 rounded-[12px] px-2 py-2 text-left hover:bg-[var(--surface-soft)] active:scale-[0.99]"
          >
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="ui-wrap-text text-[12.5px] font-extrabold text-[var(--gray-strong)]">
                {provider.label} · utama
              </span>
              <HarnessConnectionPill connection={provider.connection} />
            </span>
            <span className="ui-wrap-text mt-1 block text-[11.5px] font-semibold text-[var(--dim)]">
              {connectedBrainCount(provider)} dari {BRAIN_OPTIONS.length} harness terhubung
              {pendingNpc
                ? ` · ${pendingNpc.name} lagi mengetik`
                : runningTasks.length > 0
                  ? ` · ${runningTasks.length} tugas lagi jalan`
                  : ""}
            </span>
          </button>
          <div className="mt-1">
            <button
              type="button"
              onClick={() => {
                setSettingsTab("profil");
                if (panel !== "pengaturan") goNav("pengaturan");
              }}
              aria-label={`Profil pemilik ${profile.displayName}, buka Pengaturan`}
              aria-current={activeNav === "pengaturan" ? "page" : undefined}
              className={`flex min-h-14 w-full min-w-0 items-center gap-3 rounded-[14px] px-2.5 py-2 text-left active:scale-[0.99] ${activeNav === "pengaturan" ? "bg-[var(--ink)] text-white" : "hover:bg-[var(--surface-soft)]"}`}
            >
              <Avatar look={profile} bg={avatarBg("player")} className="h-11 w-10 shrink-0 rounded-[12px]" />
              <span className="min-w-0 flex-1">
                <span className="ui-wrap-text block text-[13.5px] font-extrabold">{profile.displayName}</span>
                <span className={`ui-wrap-text mt-0.5 block text-[11.5px] font-semibold ${activeNav === "pengaturan" ? "text-[var(--hud-dim)]" : "text-[var(--dim)]"}`}>
                  Pemilik kantor
                </span>
              </span>
              <span className="shrink-0"><Icon d={ICONS.provider} size={16} /></span>
            </button>
            <div className="mt-1.5 flex items-center gap-1.5">
              <button
                type="button"
                onClick={enterCleanView}
                aria-label="Lihat kantor bersih"
                title="Lihat kantor bersih (H)"
                className="flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-[var(--chip)] px-3 py-2 text-[12px] font-extrabold text-[var(--ink)] active:scale-[0.98]"
              >
                <Icon d={ICONS.mataTutup} size={16} />
                <span className="ui-wrap-text">Bersih</span>
              </button>
              <button
                type="button"
                onClick={() => changeSidebar("sembunyikan")}
                aria-label="Sembunyikan sidebar"
                title="Sembunyikan sidebar"
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--gray-strong)] hover:bg-[var(--surface-soft)] hover:text-[var(--ink)] active:scale-90"
              >
                <Icon d={ICONS.lipatKiri} size={16} />
              </button>
            </div>
          </div>
        </section>
        )}
      </div>
      )}
      </aside>
      )}

      {/* Everything that is not the sidebar. Main fills this column
          to the top screen edge under the flat top bar. When the
          sidebar is hidden, the column and bar start at the left. */}
      <div className="ui-office-column flex min-w-0 flex-1 flex-col">
        {/* One fixed 56px line: office name, real harness and visual
            status, room, and clock. Chat is the one exception the
            owner circled (v0.3.14): there the office bar is gone
            outright, so the thread reads like a chat app, and the
            Kantor button in the chat list is the way back. */}
        {panel !== "chat" && (
        <header className="ui-top-bar flex items-center gap-2 px-4 lg:px-6">
          {uiHidden ? (
            <button
              type="button"
              onClick={() => setUiHidden(false)}
              aria-label="Tampilkan UI lagi"
              title="Tampilkan UI lagi (H atau Esc)"
              className="motion-pop grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--chip)] text-[var(--ink)] active:scale-90"
            >
              <Icon d={ICONS.mata} size={17} />
            </button>
          ) : shownSidebar === "sembunyi" ? (
            <button
              type="button"
              onClick={() => changeSidebar("tampilkan")}
              aria-label="Tampilkan sidebar"
              title="Tampilkan sidebar"
              className="motion-pop hidden h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--chip)] text-[var(--ink)] active:scale-90 md:grid"
            >
              <Icon d={ICONS.panelKiri} size={17} />
            </button>
          ) : null}
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <p className="ui-one-line min-w-0 flex-1 text-[17px] font-extrabold tracking-[-0.04em] text-[var(--ink)] min-[520px]:flex-[0_1_auto] sm:text-[18px]" title={profile.officeName}>{profile.officeName}</p>
            <button
              type="button"
              onClick={() => {
                if (panel !== "harness") openPanel("harness");
              }}
              aria-label={`Harness utama ${provider.label}: ${provider.connection.label}. ${connectedBrainCount(provider)} dari ${BRAIN_OPTIONS.length} harness terhubung. Buka Harness`}
              title={`${provider.label} · ${provider.connection.label} · ${connectedBrainCount(provider)}/${BRAIN_OPTIONS.length} terhubung`}
              className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-2 text-[11.5px] font-semibold text-[var(--dim)] hover:bg-[var(--surface-soft)] active:scale-[0.98] min-[520px]:min-h-9 min-[520px]:min-w-0 min-[520px]:shrink"
            >
              <span
                key={provider.connection.state}
                className={`motion-pop h-2 w-2 shrink-0 rounded-full ${connectionDotClass(provider.connection)}`}
                aria-hidden="true"
              />
              <span className="shrink-0 leading-[1.35] min-[520px]:hidden">{provider.connection.label}</span>
              <span className="ui-one-line hidden min-[520px]:block">
                {provider.label} · {provider.connection.label} · {connectedBrainCount(provider)}/{BRAIN_OPTIONS.length}
              </span>
              <span className="hidden shrink-0 lg:inline">· Visual {VISUAL_LABEL[visualQuality]}</span>
            </button>
          </div>
          <p className="hidden min-w-0 items-center gap-1.5 rounded-full bg-[var(--surface-soft)] px-3 py-1.5 text-[11.5px] font-bold text-[var(--dim)] xl:flex">
            <span className="shrink-0 text-[var(--ink)]"><Icon d={ICONS.pin} size={13} /></span>
            <span className="ui-one-line max-w-[180px] text-[var(--ink)]" title={snap?.room ?? "Atrium"}>{snap?.room ?? "Atrium"}</span>
            <span className="shrink-0">· {npcs.length + 1} orang di kantor</span>
          </p>
          {!uiHidden && (
            <button
              type="button"
              onClick={enterCleanView}
              aria-label="Lihat kantor bersih"
              title="Lihat kantor bersih (H)"
              className={`grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--chip)] text-[var(--ink)] active:scale-95 ${
                shownSidebar === "sembunyi" || shownSidebar === "chat" ? "" : "md:hidden"
              }`}
            >
              <Icon d={ICONS.mataTutup} size={16} />
            </button>
          )}
          <button
            type="button"
            onClick={tapClock}
            aria-label={`Jam kantor ${clock}, ${dayPhaseLabel(shownHour).toLowerCase()}`}
            className="flex h-9 shrink-0 items-center gap-2 rounded-full bg-[var(--ink)] px-3.5 text-white active:scale-[0.98]"
          >
            <span className="font-game text-[13.5px] font-extrabold leading-[1.35] text-white">{clock}</span>
            <span className="text-[10.5px] font-semibold leading-[1.35] text-[#bdbdbd]">
              <span className="hidden sm:inline">{day} · </span>
              <span className="hidden min-[520px]:inline">{dayPhaseLabel(shownHour)}</span>
              {forcedHour !== null && <span className="font-extrabold text-white"><span className="hidden min-[520px]:inline"> · </span>debug</span>}
            </span>
          </button>
        </header>
        )}

        {/* The office itself, with no frame and no stage card around
            it. Full-page menus replace this area; floating menus live
            over it while the employees keep moving. */}
        <main className={`relative min-h-0 flex-1 overflow-hidden bg-[var(--ink-soft)] ${uiLeaving ? "stage-ui-leaving" : ""}`}>
        <canvas
          ref={canvasRef}
          className="absolute inset-0 block h-full w-full touch-none"
          role="img"
          aria-label="Kantor virtual isometrik layar penuh. Seret layar untuk menggeser kamera keliling kantor, lalu pakai tombol Ke karakterku untuk kembali mengikuti karakter. Cubit, scroll, atau pakai tombol zoom untuk zoom keluar sampai kantor terlihat penuh; zoom masuk berhenti di tampilan dekat yang sekarang. Ketuk lantai untuk berjalan. Untuk zoom ke ruangan, ketuk ruangan yang sama tiga kali cepat berturut-turut; satu atau dua ketukan hanya memindahkan karakter ke titik itu. Setelah zoom ruangan, tombol Masuk di panel ruangan membuka interior kamera 360 derajatnya. Di belakang kantor ada sayap belakang yang terpisah oleh jarak dan tersambung lorong kaca dari ruang meeting, berisi empat ruangan persegi yang lega: tempat ibadah, gym, kolam renang tanpa pembatas, dan taman rooftop yang ditinggikan. Ruang rapat juga diberi jarak dari robotik dengan lorong kaca pendek. Ketuk karakter untuk ngobrol. Di keyboard pakai WASD atau tombol panah, E untuk berinteraksi, dan Esc untuk kembali dari zoom ruangan."
          onPointerDown={() => setHintSeen(true)}
        />

        {setupPresence.value && (
          <section
            aria-label="Panduan awal"
            className={`${setupPresence.leaving ? "sheet-down pointer-events-none" : "sheet-up"} ui-card-black ui-shadow-card absolute left-3 top-[68px] z-20 w-[340px] max-w-[calc(100%-84px)] p-5 sm:left-4 sm:max-w-[340px]`}
          >
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-[24px] font-extrabold leading-[1.02] tracking-[-0.04em]">
                  {employees.length === 0 ? "Kantormu masih kosong" : "Harness belum diatur"}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Sembunyikan panduan awal"
                onClick={() => setSetupHidden(true)}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-[var(--ink)] active:scale-95"
              >
                <Icon d={ICONS.tutup} size={15} />
              </button>
            </div>
            <p className="mt-2 text-[13.5px] font-semibold leading-snug text-[#c9c9c9]">
              Ruangan sudah siap. Kamu yang memilih karyawan, memberi nama, dan menulis jobdesk-nya sesuai pekerjaanmu.
            </p>
            <ul className="mt-4 grid gap-2 rounded-[20px] bg-white/10 p-3.5 text-[13px] font-bold leading-snug">
              <li className="flex gap-2">
                <span aria-hidden="true">{provider.connection.state === "terhubung" ? "✓" : "1."}</span>
                <span>{provider.configured ? `${provider.label} jadi harness utama · ${provider.connection.label}` : "Pilih harness utama: API, CLI lokal, atau harness eksternal"}</span>
              </li>
              <li className="flex gap-2">
                <span aria-hidden="true">{employees.length ? "✓" : "2."}</span>
                <span>{employees.length ? `${employees.length} karyawan sudah masuk` : "Tambah karakter + nama + jobdesk"}</span>
              </li>
            </ul>
            <div className="mt-3.5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setPanel("harness")}
                className="flex min-h-11 items-center gap-1.5 rounded-full bg-white px-4 py-2.5 text-[13px] font-extrabold text-[var(--ink)] active:scale-95"
              >
                <Icon d={ICONS.provider} size={15} />
                Atur harness
              </button>
              <button
                type="button"
                onClick={openAddEmployee}
                className="flex min-h-11 items-center gap-1.5 rounded-full bg-white/10 px-4 py-2.5 text-[13px] font-extrabold text-white ring-1 ring-white/25 active:scale-95"
              >
                <Icon d={ICONS.tambah} size={15} />
                Tambah karyawan
              </button>
            </div>
          </section>
        )}

        {debugPresence.value && (
          <div className={`${debugPresence.leaving ? "sheet-down pointer-events-none" : "sheet-up"} ui-card-black ui-shadow-card absolute left-3 top-[68px] z-40 w-[280px] max-w-[86vw] p-5`}>
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold">Debug siang-malam</p>
              <button
                type="button"
                aria-label="Tutup debug siang-malam"
                onClick={() => setDebugOpen(false)}
                className="rounded-full bg-white/10 p-1.5 hover:bg-white/20 active:scale-95"
              >
                <Icon d={ICONS.tutup} size={14} />
              </button>
            </div>
            <p className="mt-1 text-xs text-[var(--hud-dim)]">
              {forcedHour === null ? "Mengikuti jam asli" : "Jam dipaksa"} · <span className="font-game text-[var(--hud-text)]">{clock}</span> · {dayPhaseLabel(shownHour)}
            </p>
            <input
              type="range"
              min={0}
              max={23.5}
              step={0.5}
              value={Math.round(shownHour * 2) / 2 % 24}
              onChange={(e) => setForcedHour(Number(e.target.value))}
              aria-label="Paksa jam kantor"
              className="mt-3 w-full accent-white"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {([["Pagi", 7.5], ["Siang", 12.5], ["Sore", 17.5], ["Malam", 21]] as const).map(([labelText, hour]) => (
                <button
                  key={labelText}
                  type="button"
                  onClick={() => setForcedHour(hour)}
                  className={`min-h-10 rounded-full px-3.5 py-2 text-xs font-extrabold active:scale-95 ${forcedHour === hour ? "bg-white text-[var(--ink)]" : "bg-white/10 text-white hover:bg-white/20"}`}
                >
                  {labelText}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setForcedHour(null)}
                className={`min-h-10 rounded-full px-3.5 py-2 text-xs font-extrabold active:scale-95 ${forcedHour === null ? "bg-white text-[var(--ink)]" : "bg-white/10 text-white hover:bg-white/20"}`}
              >
                Jam asli
              </button>
            </div>
          </div>
        )}

        {hintPresence.value && (
          <p className={`${hintPresence.leaving ? "motion-fade-out" : "motion-fade-in"} ui-shadow-card pointer-events-none absolute left-3 top-[68px] z-10 max-w-[248px] rounded-[24px] bg-white px-4 py-3.5 text-[12.5px] font-semibold leading-snug text-[#3f3f3f] sm:left-4`}>
            Seret layar buat geser kamera. Cubit atau tombol zoom buat zoom keluar sampai kantor penuh. Ketuk lantai buat jalan; ketuk ruangan yang sama 3 kali cepat buat zoom ke situ, lalu tombol Masuk buat lihat dalamnya 360°.
          </p>
        )}

        {zoomPresence.value && (
          <div
            aria-label="Zoom kantor"
            className={`${zoomPresence.leaving ? "motion-pop-out pointer-events-none" : "motion-pop"} ui-shadow-card absolute right-3 top-[68px] z-20 flex flex-col gap-0.5 rounded-full bg-white p-1.5 text-[var(--ink)] sm:right-4`}
          >
            <button
              type="button"
              aria-label="Zoom masuk kantor"
              title="Zoom masuk, maksimal tampilan dekat sekarang"
              disabled={zoomAtClose}
              onClick={() => { setHintSeen(true); gameRef.current?.zoomOfficeBy(1.54); }}
              className="grid h-11 w-11 place-items-center rounded-full hover:bg-[var(--surface-soft)] active:scale-90 disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <Icon d={ICONS.zoom} size={18} />
            </button>
            <button
              type="button"
              aria-label="Lihat kantor penuh"
              title="Lihat kantor penuh"
              disabled={zoomAtFull}
              onClick={() => { setHintSeen(true); gameRef.current?.showFullOffice(); }}
              className="grid h-11 w-11 place-items-center rounded-full bg-[var(--ink)] text-white active:scale-90 disabled:cursor-default disabled:opacity-30"
            >
              <Icon d={ICONS.kamera} size={18} />
            </button>
            <button
              type="button"
              aria-label="Zoom keluar kantor"
              title="Zoom keluar"
              disabled={zoomAtFull}
              onClick={() => { setHintSeen(true); gameRef.current?.zoomOfficeBy(0.65); }}
              className="grid h-11 w-11 place-items-center rounded-full hover:bg-[var(--surface-soft)] active:scale-90 disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <Icon d={ICONS.zoomKeluar} size={18} />
            </button>
          </div>
        )}

        {cameraPresence.value && (
          <button
            type="button"
            aria-label="Ke karakterku"
            onClick={() => gameRef.current?.returnCameraToPlayer()}
            className={`${cameraPresence.leaving ? "sheet-down pointer-events-none" : "sheet-up"} ui-button-black ui-shadow-card absolute bottom-3 left-3 z-20 sm:bottom-4 flex min-h-11 items-center gap-1.5 rounded-full px-4 py-2.5 text-sm font-extrabold active:scale-95 sm:left-4`}
          >
            <Icon d={ICONS.kamera} size={16} />
            Ke karakterku
          </button>
        )}

        {nearbyPresence.value && (
          <button
            type="button"
            onClick={() => { setHintSeen(true); gameRef.current?.interact(); }}
            className={`${nearbyPresence.leaving ? "sheet-down pointer-events-none" : "sheet-up"} ui-button-black ui-shadow-card ui-wrap-text absolute bottom-[68px] left-1/2 z-20 min-h-12 w-max max-w-[calc(100%-24px)] -translate-x-1/2 rounded-full px-5 py-3 text-center text-[15px] font-extrabold active:scale-95`}
          >
            {nearbyPresence.value.label}
          </button>
        )}

        {toastPresence.value && (
          <p key={toastPresence.value} role="status" className={`${toastPresence.leaving ? "toast-out" : "toast-in"} ui-shadow-card pointer-events-none absolute left-1/2 top-[68px] z-[75] flex w-max max-w-[88%] -translate-x-1/2 items-center gap-2 rounded-full bg-[var(--ink)] px-4 py-3 text-center text-sm font-extrabold text-white`}>
            <span className="h-2 w-2 shrink-0 rounded-full bg-white" aria-hidden="true" />
            {toastPresence.value}
          </p>
        )}

        {shownZone && (
          <RoomInfoPanel
            zone={shownZone}
            leaving={roomPresence.leaving}
            people={snap?.focusedRoomId === shownZone.id ? snap.roomPeople : []}
            profile={profile}
            runningIds={new Set(runningTasks.map((t) => t.npcId))}
            notesCount={notes.length}
            now={shown}
            employees={npcs}
            onBack={() => gameRef.current?.clearRoomFocus()}
            onWalk={() => {
              gameRef.current?.walkToRoom(shownZone.id);
              showToast(`Karaktermu jalan ke ${shownZone.name}.`);
            }}
            onEnter={() => { if (hasInterior(shownZone.id)) enterRoom(shownZone.id); }}
          />
        )}

        {shownDialogue && (
          <div className={`${dialoguePresence.leaving ? "sheet-down pointer-events-none" : "sheet-up"} ui-shadow-card absolute inset-x-3 bottom-3 z-30 mx-auto max-w-xl rounded-[24px] bg-white p-4 text-[var(--ink)] sm:bottom-4 sm:p-5`}>
            <div className="flex items-center gap-3">
              <Avatar look={shownDialogue.npc.look} bg={avatarBg(shownDialogue.npc.id)} className="h-16 w-14 shrink-0 rounded-[20px]" />
              <div className="min-w-0 flex-1">
                <p className="ui-wrap-text text-[17px] font-extrabold tracking-[-0.025em]">
                  {shownDialogue.npc.name}{" "}
                  <span className="ui-pill ui-pill-black align-middle">{shownDialogue.npc.role}</span>
                </p>
                <p className="mt-0.5 flex min-w-0 items-start gap-1.5 text-[12.5px] font-semibold text-[var(--dim)]">
                  <span key={isChatPending(shownDialogue.npc.id) ? "ngetik" : (chat.statuses[shownDialogue.npc.id]?.label ?? snap?.activities[shownDialogue.npc.id] ?? shownDialogue.npc.homeActivity)} className="ui-wrap-text motion-fade-in">
                    {isChatPending(shownDialogue.npc.id) ? "lagi ngetik atau antre" : (chat.statuses[shownDialogue.npc.id]?.label ?? snap?.activities[shownDialogue.npc.id] ?? shownDialogue.npc.homeActivity)}
                  </span>
                  {isChatPending(shownDialogue.npc.id) && <TypingDots className="shrink-0 text-[var(--dim)]" />}
                </p>
                {shownDialogueEmployee && (
                  <EmployeeHarnessLine
                    provider={provider}
                    employee={shownDialogueEmployee}
                    className="mt-1 text-[11.5px] font-bold text-[var(--gray-strong)]"
                  />
                )}
              </div>
              <button
                type="button"
                aria-label={`Selesai ngobrol sama ${shownDialogue.npc.name}`}
                onClick={() => setDialogue(null)}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--chip)] text-[var(--ink)] active:scale-95"
              >
                <Icon d={ICONS.tutup} />
              </button>
            </div>

            <div ref={chatScrollRef} className="mt-2.5 max-h-48 space-y-1.5 overflow-y-auto pr-1 sm:max-h-56">
              {(conversations[shownDialogue.npc.id] ?? []).map((turn, i) => (
                <p
                  key={i}
                  className={
                    turn.role === "user"
                      ? "motion-rise ml-auto w-fit max-w-[86%] rounded-[20px] rounded-br-md bg-[var(--ink)] px-4 py-2.5 text-[14.5px] leading-snug text-white"
                      : "motion-rise w-fit max-w-[86%] rounded-[20px] rounded-bl-md bg-[var(--surface-soft)] px-4 py-2.5 text-[14.5px] leading-snug"
                  }
                >
                  {turn.text}
                </p>
              ))}
              {isChatPending(shownDialogue.npc.id) && (
                <p role="status" aria-label={`${shownDialogue.npc.name} lagi ngetik atau antre`} className="motion-rise w-fit rounded-[20px] rounded-bl-md bg-[var(--surface-soft)] px-4 py-3 text-[var(--dim)]">
                  <TypingDots />
                </p>
              )}
            </div>

            {(conversations[shownDialogue.npc.id] ?? []).length <= 1 && !pendingId && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {["Lagi ngapain?", "Kasih ide dong", "Gimana kabar kantor?"].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => askEmployee(shownDialogue.npc, q)}
                    className="min-h-10 rounded-full bg-[var(--chip)] px-3.5 py-2 text-[12.5px] font-extrabold text-[var(--ink)] active:scale-95"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setTaskFor(shownDialogue.npc.id);
                setDialogue(null);
                setPanel("tugas");
              }}
              className="ui-button-outline mt-3 flex min-h-11 items-center gap-1.5 rounded-full px-4 py-2.5 text-[13px] font-extrabold active:scale-95"
            >
              <Icon d={ICONS.tugas} size={15} />
              {runningTasks.some((t) => t.npcId === shownDialogue.npc.id)
                ? `${shownDialogue.npc.name} lagi ngerjain tugas — lihat papan tugas`
                : `Kasih tugas ke ${shownDialogue.npc.name}`}
            </button>

            {chatError && <p role="alert" className="motion-rise mt-2 text-[13px] font-semibold text-[var(--ink)]">{chatError}</p>}

            <form
              className="mt-2.5 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!ask.trim() || pendingId) return;
                askEmployee(shownDialogue.npc, ask);
                setAsk("");
              }}
            >
              <input
                maxLength={LIMITS.chat} required
                aria-label={`Tanya ${shownDialogue.npc.name}`}
                value={ask}
                onChange={(event) => setAsk(event.target.value)}
                placeholder={`Tanya ${shownDialogue.npc.name} apa aja…`}
                className="min-h-12 min-w-0 flex-1 rounded-full bg-[var(--surface-soft)] px-4 py-3 text-[15px] text-[var(--ink)] outline-none placeholder:text-[var(--dim)] focus:ring-2 focus:ring-[var(--ink)]"
              />
              <button
                type="submit"
                disabled={Boolean(pendingId)}
                className="ui-button-black flex min-h-12 shrink-0 items-center gap-1.5 rounded-full px-4 py-3 text-sm font-extrabold active:scale-95 disabled:opacity-50"
              >
                <Icon d={ICONS.kirim} size={15} />
                Kirim
              </button>
            </form>
          </div>
        )}
        {/* No chat column across the bottom of the office (v0.3.6):
            chat gets its own menu next, and talking to somebody is
            still one click on them. The emotes keep one small button
            in the corner of the stage. */}
        {emotePresence.value && (
          <div className={`${emotePresence.leaving ? "sheet-down pointer-events-none" : "sheet-up"} absolute bottom-3 right-3 z-20 sm:bottom-4 sm:right-4`}>
            <button
              type="button"
              aria-label="Emote"
              aria-expanded={emotesOpen}
              onClick={() => setEmotesOpen((open) => !open)}
              className={`ui-shadow-card grid h-11 w-11 place-items-center rounded-full active:scale-90 ${
                emotesOpen ? "bg-[var(--ink)] text-white" : "bg-white text-[#555555] hover:text-[var(--ink)]"
              }`}
            >
              <Icon d={ICONS.emote} size={21} />
            </button>
            {emotesPresence.value && (
              <div className={`${emotesPresence.leaving ? "motion-pop-out pointer-events-none" : "motion-pop"} ui-shadow-card absolute bottom-[calc(100%+10px)] right-0 flex gap-0.5 rounded-full bg-white p-1.5`}>
                {EMOTES.map((e) => (
                  <button
                    key={e.symbol}
                    type="button"
                    aria-label={e.label}
                    onClick={() => {
                      setEmotesOpen(false);
                      gameRef.current?.emote(e.symbol);
                    }}
                    className="grid h-11 w-11 place-items-center rounded-full text-[19px] hover:bg-[var(--surface-soft)] active:scale-90"
                  >
                    {e.symbol}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
          {shownSession && (
          <MeetingCard
            employees={npcs}
            session={shownSession}
            leaving={sessionPresence.leaving}
            arrived={snap?.meetingArrived ?? 0}
            onNext={() => setSession((s) => (s ? { ...s, turn: s.turn + 1 } : s))}
            onSkip={() => {
              for (const n of npcs) gameRef.current?.clearNpcBubble(n.id);
              setSession((s) => (s ? { ...s, phase: "selesai" } : s));
            }}
            onRetry={() => beginMeeting(shownSession.topic)}
            onDismiss={dismissMeeting}
            onSeeResult={() => {
              if (shownSession.meeting) setOpenMeetingId(shownSession.meeting.id);
              dismissMeeting();
              setPanel("rapat");
            }}
          />
        )}
        {shownInterior && (
          <RoomInteriorView
            key={shownInterior}
            roomId={shownInterior}
            leaving={interiorPresence.leaving}
            zone={displayZone(ROOM_ZONES.find((zone) => zone.id === shownInterior) ?? (ROOM_ZONES[0] as RoomZone), profile.worship)}
            clock={clock}
            phase={dayPhaseLabel(shownHour)}
            getState={() => gameRef.current?.interiorState(shownInterior) ?? null}
            officeName={profile.officeName}
            playerName={profile.displayName}
            notes={notes}
            worship={profile.worship}
            prayerCity={profile.prayerCity}
            now={shown}
            deskNames={employees.map((employee) => employee.name)}
            visualQuality={visualQuality}
            onExit={() => setInteriorRoom(null)}
          />
        )}

        {/* Enam menu, permukaannya: Chat, Tim, Delegasi, Alat, dan
            Pengaturan menggantikan area kantor; tab cepat Kerja
            (Tugas, Rapat, Papan) melayang di atas kantor yang tetap
            hidup di belakangnya. panelSurface in uiState.mjs owns the
            split. Chat is the one full surface with its own shell
            shape: its list has already replaced the left sidebar, so
            this area is the thread alone on a wide screen and one full
            chat surface on a phone. */}

      {panel === "chat" && (
        <div className="absolute inset-0 z-40" role="region" aria-label="Chat">
          <div className={`${panelLeaving ? "page-out pointer-events-none" : "page-in"} ui-page absolute inset-0 flex flex-col overflow-hidden`}>
            {chatWorkspace.main}
          </div>
        </div>
      )}

      {panel === "tim" && (
        <Sheet panelId="tim" title="Tim di kantor" onClose={closePanel}>
          <div className="grid gap-3 sm:grid-cols-[1.35fr_0.85fr]">
            <section aria-label="Ringkasan tim" className="ui-card-outline p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="ui-card-label">Tim kantor</p>
                  <p className="mt-3 flex items-end gap-2">
                    <span className="ui-stat-number">{employees.length}</span>
                    <span className="pb-1 text-[13px] font-extrabold text-[#6f6f6f]">/ {MAX_EMPLOYEES} karyawan</span>
                  </p>
                </div>
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--ink)] text-white" aria-hidden="true">
                  <Icon d={ICONS.tim} size={19} />
                </span>
              </div>
              <AvatarStack people={npcs} limit={6} className="mt-4" />
              <p className="mt-3 text-[13px] font-semibold leading-snug text-[#6f6f6f]">
                {employees.length
                  ? "Nama, jabatan, dan jobdesk mereka semuanya tulisanmu. Bisa diedit kapan saja."
                  : "Belum ada karyawan. Pilih karakter dari pustaka atau upload sendiri, lalu tulis nama dan jobdesk-nya."}
              </p>
              <button
                type="button"
                disabled={employees.length >= MAX_EMPLOYEES}
                onClick={openAddEmployee}
                className="ui-button-black mt-4 flex min-h-11 items-center gap-1.5 rounded-full px-4 py-2.5 text-sm font-extrabold active:scale-95 disabled:opacity-45"
              >
                <Icon d={ICONS.tambah} size={16} />
                Tambah karyawan
              </button>
              {employees.length >= MAX_EMPLOYEES && (
                <p className="mt-3 rounded-[16px] bg-[var(--chip)] px-3.5 py-2.5 text-[12.5px] font-bold leading-snug">
                  Kantor ini menampung maksimal 8 karyawan, sesuai kursi ruang rapat.
                </p>
              )}
            </section>
            <section aria-label="Status kerja tim" className="ui-card-black p-5">
              <div className="flex items-start justify-between gap-3">
                <p className="ui-card-label text-[#c9c9c9]">Lagi kerja</p>
                <span className={`h-2.5 w-2.5 rounded-full bg-white ${runningTasks.length ? "status-pulse" : "opacity-40"}`} aria-hidden="true" />
              </div>
              <p className="ui-stat-number mt-3">{runningTasks.length}</p>
              <p className="mt-2 text-[13px] font-semibold leading-snug text-[#bdbdbd]">
                {runningTasks.length ? "Tugas dikerjakan atau mengantre sekarang." : "Belum ada tugas yang jalan."}
              </p>
              <div className="mt-4 flex flex-wrap gap-1.5">
                <span className="ui-pill ui-pill-white">{tasks.filter((t) => t.status === "selesai").length} selesai</span>
                <span className="ui-pill bg-white/10 text-white">{meetings.length} rapat</span>
              </div>
            </section>
          </div>

          <section aria-label="Pindah ruangan" className="ui-card mt-3 p-5">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-[17px] font-extrabold text-[var(--text)]">Mau ke mana?</h3>
              <span className="ui-pill ui-pill-soft">{ROOMS.length} tujuan</span>
            </div>
            <p className="mt-1 text-[13px] font-semibold text-[var(--dim)]">Ketuk ruangan, karaktermu jalan sendiri ke sana.</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
            {ROOMS.map((room) => (
              <button
                key={room.id}
                type="button"
                onClick={() => {
                  gameRef.current?.goTo(room.x, room.y);
                  setPanel(null);
                }}
                className="min-h-10 rounded-full bg-[var(--chip)] px-3.5 py-2 text-[13px] font-extrabold text-[var(--text)] active:scale-95"
              >
                {room.id === "ibadah" ? WORSHIP[profile.worship].name : room.name}
              </button>
            ))}
            </div>
            <div className="mt-5 border-t border-[var(--border)] pt-4">
              <h3 className="flex items-center gap-2 text-[15px] font-extrabold text-[var(--text)]">
                <span className="grid h-8 w-8 place-items-center rounded-full bg-[var(--ink)] text-white"><Icon d={ICONS.zoom} size={15} /></span>
                Zoom ke ruangan
              </h3>
              <p className="mt-2 text-[13px] font-semibold leading-snug text-[var(--dim)]">
                Ruangan lain meredup, kamu bisa lihat siapa yang lagi di dalam, lalu tombol Masuk membuka interior 360°-nya. Semua ruangan bisa.
              </p>
              <div className="mt-3 flex flex-wrap gap-1.5">
            {ROOM_ZONES.map((rawZone) => {
              const zone = displayZone(rawZone, profile.worship);
              return (
              <button
                key={zone.id}
                type="button"
                aria-label={`Zoom ke ${zone.name}`}
                onClick={() => {
                  setPanel(null);
                  setHintSeen(true);
                  gameRef.current?.focusRoom(zone.id);
                }}
                className="ui-button-outline min-h-10 rounded-full px-3.5 py-2 text-[13px] font-extrabold active:scale-95"
              >
                {zone.name}
              </button>
              );
            })}
              </div>
            </div>
          </section>

          <div className="ui-card-black mt-3 flex gap-4 p-4">
            <Avatar look={profile} bg={avatarBg("player")} className="h-24 w-20 shrink-0 rounded-[20px]" />
            <div className="min-w-0 flex-1 py-1">
              <p className="text-[17px] font-extrabold tracking-[-0.025em]">{profile.displayName} <span className="ui-pill ui-pill-white ml-1 align-middle">kamu</span></p>
              <p className="mt-1 text-[13px] font-semibold text-[#bdbdbd]">{snap?.playerActivity ?? "Di kantor"}{profile.status ? ` · “${profile.status}”` : ""}</p>
              <button type="button" onClick={() => { setSettingsTab("profil"); setPanel("pengaturan"); }} className="mt-3 min-h-10 rounded-full bg-white px-4 py-2 text-[13px] font-extrabold text-[var(--ink)] active:scale-95">
                Ganti tampilan
              </button>
            </div>
          </div>

          {employees.length === 0 ? (
            <div className="ui-card mt-3 p-7 text-center">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--ink)] text-white" aria-hidden="true"><Icon d={ICONS.tim} size={20} /></span>
              <p className="mt-3 text-[18px] font-extrabold tracking-[-0.025em] text-[var(--text)]">Mejanya masih kosong.</p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-[var(--dim)]">
                Pustaka karakter tidak membawa nama atau jobdesk. Karakter baru menjadi karyawan setelah kamu menambahkannya.
              </p>
              <button
                type="button"
                onClick={openAddEmployee}
                className="ui-button-black mt-4 min-h-11 rounded-full px-5 py-2.5 text-sm font-extrabold active:scale-95"
              >
                Tambah karyawan pertama
              </button>
            </div>
          ) : (
          <ul className="motion-stagger mt-3 grid gap-3">
            {npcs.map((npc, index) => {
              const employee = employees[index];
              if (!employee) return null;
              return (
              <li key={npc.id} className="motion-card ui-card flex gap-4 p-4 sm:p-5">
                <Avatar look={npc.look} bg={avatarBg(npc.id)} className="h-28 w-24 shrink-0 rounded-[24px]" />
                <div className="min-w-0 flex-1">
                  <p className="ui-wrap-text text-[18px] font-extrabold tracking-[-0.025em] text-[var(--text)]">{npc.name}</p>
                  <p className="mt-1.5"><span className="ui-pill ui-pill-black">{npc.role}</span></p>
                  <p className="mt-1 flex min-w-0 items-start gap-1.5 text-[13px] font-semibold text-[var(--text)]">
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${runningTasks.some((t) => t.npcId === npc.id) ? "status-pulse bg-[var(--ink)]" : "bg-[var(--gray-mid)]"}`} />
                    <span key={snap?.activities[npc.id] ?? npc.homeActivity} className="ui-wrap-text motion-fade-in">
                      {snap?.activities[npc.id] ?? npc.homeActivity}
                    </span>
                  </p>
                  <div className="mt-1.5 text-[12px] font-bold text-[var(--dim)]">
                    <EmployeeHarnessLine provider={provider} employee={employee} />
                    {employee.memory.trim() && <p className="mt-1">Punya memori tersimpan</p>}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <ChatStatusLabel status={displayChatStatus(chat, npc.id, snap?.activities[npc.id])} />
                    <CapabilityBadges capabilities={chat.capabilities[npc.id]} />
                  </div>
                  <p className="mt-1 line-clamp-4 whitespace-pre-wrap break-words text-[13px] leading-[1.45] text-[var(--dim)]" title={npc.jobdesk}>{npc.jobdesk}</p>
                  {(() => {
                    const ownSkills = skills.filter((skill) => employee.skillIds.includes(skill.id));
                    const ownTools = effectiveMcpTools(employee, skills, mcpServers);
                    return (
                      <div className="mt-2">
                        <p className="ui-card-label text-[var(--dim)]">
                          Skill &amp; alat
                        </p>
                        {ownSkills.length || ownTools.length ? (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {ownSkills.map((skill) => (
                              <span key={skill.id} className="ui-pill ui-pill-outline">
                                {skill.name}
                              </span>
                            ))}
                            {ownTools.map((tool) => (
                              <span key={tool.key} className="font-game ui-pill ui-pill-soft">
                                {tool.serverName}: {tool.name}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-0.5 text-[12px] font-semibold text-[var(--dim)]">
                            Alat kantor saja. Ketuk Skill &amp; alat untuk memasang skill atau alat MCP.
                          </p>
                        )}
                      </div>
                    );
                  })()}
                  {deletingEmployeeId === npc.id ? (
                    <div className="mt-3 rounded-[20px] bg-[var(--surface-soft)] p-3.5 ring-1 ring-[var(--ink)]">
                      <p className="text-[12.5px] font-semibold leading-snug text-[var(--text)]">
                        Hapus {npc.name} dari kantor? Tugas dan notulen lamanya tetap ada.
                      </p>
                      <div className="mt-2 flex gap-1.5">
                        <button
                          type="button"
                          disabled={deleteEmployee.isPending}
                          onClick={() => deleteEmployee.mutate(npc.id)}
                          className="min-h-10 rounded-full bg-[var(--ink)] px-4 py-2 text-[12.5px] font-extrabold text-white active:scale-95 disabled:opacity-55"
                        >
                          Ya, hapus
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingEmployeeId(null)}
                          className="min-h-10 rounded-full bg-[var(--chip)] px-4 py-2 text-[12.5px] font-bold text-[var(--text)] active:scale-95"
                        >
                          Batal
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        aria-label={`Chat dengan ${npc.name}`}
                        onClick={() => {
                          chatWorkspace.openConversation(`direct:${npc.id}`);
                          setPanel("chat");
                        }}
                        className="ui-button-black flex min-h-11 items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-extrabold active:scale-95"
                      >
                        <Icon d={ICONS.chat} size={14} />
                        Chat
                      </button>
                      <button
                        type="button"
                        aria-label={`Samperin ${npc.name}`}
                        onClick={() => {
                          gameRef.current?.goToNpc(npc.id);
                          setPanel(null);
                        }}
                        className="min-h-11 rounded-[12px] bg-[var(--chip)] px-4 py-2 text-[13px] font-extrabold active:scale-95"
                      >
                        Samperin &amp; ngobrol
                      </button>
                      <button
                        type="button"
                        aria-label={`Kasih tugas ke ${npc.name}`}
                        onClick={() => {
                          setTaskFor(npc.id);
                          setPanel("tugas");
                        }}
                        className="ui-button-outline min-h-11 rounded-full px-4 py-2 text-[13px] font-extrabold active:scale-95"
                      >
                        Tugas
                      </button>
                      <button
                        type="button"
                        aria-label={`Skill dan alat ${npc.name}`}
                        onClick={() => openEmployeeSkills(employee)}
                        className="flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--chip)] px-4 py-2 text-[13px] font-extrabold text-[var(--text)] active:scale-95"
                      >
                        <Icon d={ICONS.skill} size={14} />
                        Skill &amp; alat
                      </button>
                      <button
                        type="button"
                        aria-label={`Edit ${npc.name}`}
                        onClick={() => {
                          setEditingEmployee(employee);
                          setEmployeeEditorFocus(null);
                          setPanel("karyawan");
                        }}
                        className="min-h-10 rounded-full bg-[var(--chip)] px-4 py-2 text-[13px] font-bold text-[var(--text)] active:scale-95"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        aria-label={`Hapus ${npc.name}`}
                        onClick={() => setDeletingEmployeeId(npc.id)}
                        className="min-h-10 rounded-full bg-[var(--chip)] px-4 py-2 text-[13px] font-bold text-[var(--ink)] active:scale-95"
                      >
                        Hapus
                      </button>
                    </div>
                  )}
                </div>
              </li>
              );
            })}
          </ul>
          )}
        </Sheet>
      )}

      {panel === "tugas" && (
        <Sheet panelId="tugas" title="Tugas tim" onClose={closePanel}>
          {kerjaTabs("tugas")}
          <TasksBoard
            employees={npcs}
            employeeRecords={employees}
            provider={provider}
            tasks={tasks}
            selectedId={taskFor}
            onSelect={setTaskFor}
            playerName={profile.displayName}
            onChanged={invalidate}
            onAddEmployee={openAddEmployee}
            onOpenProvider={() => setPanel("harness")}
            onOpenDelegation={() => setPanel("delegasi")}
            onAssigned={(npc) => {
              invalidate();
              setPanel(null);
              gameRef.current?.npcSay(npc.id, "Siap, aku kerjain! 💪");
              showToast(`${npc.name} mulai kerja. Kalau dia butuh izin alat, kartunya muncul di sini.`);
            }}
          />
        </Sheet>
      )}

      {panel === "delegasi" && (
        <Sheet panelId="delegasi" title="Delegasi tugas" onClose={closePanel}>
          {kerjaTabs("delegasi")}
          <TasksBoard
            mode="delegasi"
            employees={npcs}
            employeeRecords={employees}
            provider={provider}
            tasks={tasks}
            selectedId={taskFor}
            onSelect={setTaskFor}
            playerName={profile.displayName}
            onChanged={invalidate}
            onAddEmployee={openAddEmployee}
            onOpenProvider={() => setPanel("harness")}
            onAssigned={(npc) => {
              invalidate();
              setPanel(null);
              gameRef.current?.npcSay(npc.id, "Siap, aku koordinasikan! 💪");
              showToast(`${npc.name} mulai kerja. Pohon delegasinya kelihatan di tab Delegasi di Kerja.`);
            }}
          />
        </Sheet>
      )}

      {panel === "rapat" && (
        <Sheet panelId="rapat" title="Rapat tim" onClose={closePanel}>
          {kerjaTabs("rapat")}
          <MeetingsBoard
            key={openMeetingId ?? "rapat"}
            employees={npcs}
            provider={provider}
            meetings={meetings}
            tasks={tasks}
            playerName={profile.displayName}
            initialOpenId={openMeetingId}
            onChanged={invalidate}
            onAddEmployee={openAddEmployee}
            onOpenProvider={() => setPanel("harness")}
            onStart={beginMeeting}
            onGoRoom={() => {
              setPanel(null);
              gameRef.current?.goTo(484, 966);
            }}
          />
        </Sheet>
      )}

      {panel === "papan" && (
        <Sheet panelId="papan" title="Papan catatan" onClose={closePanel}>
          {kerjaTabs("papan")}
          <NotesBoard notes={notes} onChanged={invalidate} showToast={showToast} />
        </Sheet>
      )}

      {panel === "karyawan" && (
        <Sheet
          panelId="karyawan"
          title={
            editingEmployee && employeeEditorFocus === "skill"
              ? `Skill & alat ${editingEmployee.name}`
              : editingEmployee
                ? "Edit karyawan"
                : "Tambah karyawan"
          }
          onClose={closePanel}
        >
          <EmployeeEditor
            key={`${editingEmployee?.id ?? "karyawan-baru"}-${employeeEditorFocus ?? "edit"}`}
            initial={editingEmployee}
            provider={provider}
            skills={skills}
            mcpServers={mcpServers}
            capabilities={editingEmployee ? chat.capabilities[editingEmployee.id] : undefined}
            focusSkills={employeeEditorFocus === "skill"}
            onCancel={() => setPanel("tim")}
            onSaved={(employee, created) => {
              invalidate();
              setTaskFor(employee.id);
              // The editor keeps its form while the drawer slides out;
              // opening it again always sets who is being edited.
              setPanel(created ? null : "tim");
              showToast(
                created
                  ? `${employee.name} masuk kantor dan jalan ke mejanya.`
                  : `Perubahan ${employee.name} tersimpan.`,
              );
            }}
          />
        </Sheet>
      )}

      {panel === "harness" && (
        <Sheet panelId="harness" title="Harness kantor" onClose={closePanel}>
          {alatTabs("harness")}
          <HarnessSettingsPanel onChanged={invalidate} showToast={showToast} />
        </Sheet>
      )}

      {panel === "kemampuan" && (
        <Sheet panelId="kemampuan" title="Alat" onClose={closePanel}>
          {alatTabs(abilitiesTab)}
          <div className={abilitiesTab === "skill" ? "motion-rise" : "hidden"}>
            <AbilitiesPanel
              section="skill"
              employees={employees}
              skills={skills}
              mcpServers={mcpServers}
              onChanged={invalidate}
              showToast={showToast}
              onEditEmployeeSkills={openEmployeeSkills}
            />
          </div>
          <div className={abilitiesTab === "mcp-katalog" ? "motion-rise" : "hidden"}>
            <McpCatalogPanel
              employees={employees}
              mcpServers={mcpServers}
              onChanged={invalidate}
              showToast={showToast}
              onOpenMine={() => setAbilitiesTab("mcp-saya")}
            />
          </div>
          <div className={abilitiesTab === "mcp-saya" ? "motion-rise" : "hidden"}>
            <AbilitiesPanel
              section="mcp"
              employees={employees}
              skills={skills}
              mcpServers={mcpServers}
              onChanged={invalidate}
              showToast={showToast}
              onEditEmployeeSkills={openEmployeeSkills}
            />
          </div>
        </Sheet>
      )}

      {panel === "pengaturan" && (
        <Sheet panelId="pengaturan" title="Pengaturan" onClose={closePanel}>
          <div className="grid items-start gap-5 sm:grid-cols-[176px_minmax(0,1fr)]">
            <nav aria-label="Kategori pengaturan" className="flex flex-wrap gap-1.5 sm:sticky sm:top-0 sm:flex-col">
              {([
                { id: "umum", label: "Umum" },
                { id: "profil", label: "Profil" },
                { id: "bahasa", label: "Bahasa" },
                { id: "aksesibilitas", label: "Aksesibilitas" },
                { id: "bantuan", label: "Bantuan" },
              ] as Array<{ id: typeof settingsTab; label: string }>).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-current={settingsTab === item.id ? "page" : undefined}
                  onClick={() => setSettingsTab(item.id)}
                  className={`min-h-11 rounded-full px-4 py-2.5 text-left text-[13.5px] font-extrabold active:scale-[0.98] sm:w-full ${settingsTab === item.id ? "bg-[var(--ink)] text-white" : "bg-[var(--surface)] text-[var(--gray-strong)] ring-1 ring-[var(--border)] hover:bg-[var(--surface-soft)]"}`}
                >
                  {item.label}
                </button>
              ))}
            </nav>
            <div className="min-w-0">
              <div className={settingsTab === "umum" ? "motion-rise" : "hidden"}>
                <section aria-label="Ringkasan kantor" className="ui-card mb-4 p-5">
                  <h3 className="text-[20px] font-extrabold tracking-[-0.03em]">{profile.officeName}</h3>
                  <p className="mt-1 text-[13px] font-semibold leading-snug text-[var(--dim)]">
                    {employees.length} karyawan · Visual {VISUAL_LABEL[visualQuality]} · {provider.label} utama · {provider.connection.label} · {connectedBrainCount(provider)} dari {BRAIN_OPTIONS.length} harness terhubung
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button type="button" onClick={() => setPanel("harness")} className="ui-button-outline min-h-11 rounded-full px-4 py-2.5 text-[13px] font-extrabold active:scale-95">
                      Atur harness dan izin
                    </button>
                    <button type="button" onClick={() => setSettingsTab("profil")} className="min-h-11 rounded-full bg-[var(--chip)] px-4 py-2.5 text-[13px] font-extrabold active:scale-95">
                      Profil dan kantor
                    </button>
                  </div>
                </section>
                <ChatSettingsPanel
                  key={JSON.stringify(chat.settings)}
                  initial={chat.settings}
                  onChanged={invalidate}
                  showToast={showToast}
                />
              </div>
              <div className={settingsTab === "profil" ? "motion-rise" : "hidden"}>
                <CharacterEditor
                  initial={profile}
                  onSaved={(saved) => {
                    gameRef.current?.setProfile(saved);
                    invalidate();
                    setPanel(null);
                    showToast("Pengaturan kantor tersimpan.");
                  }}
                />
              </div>
              <div className={settingsTab === "bahasa" ? "motion-rise" : "hidden"}>
                <section aria-label="Bahasa nexoffice" className="ui-card p-5">
                  <p className="ui-pill ui-pill-teal">Bahasa antarmuka</p>
                  <h3 className="mt-3 text-[22px] font-extrabold tracking-[-0.03em]">Bahasa Indonesia</h3>
                  <p className="mt-2 text-sm font-semibold leading-relaxed text-[var(--dim)]">
                    Menu dan pengaturan nexoffice saat ini memakai Bahasa Indonesia, jadi tidak ada saklar bahasa yang pura-pura mengubah layar. Panduan Inggris tersedia di berkas <span className="font-game text-[var(--text)]">README.en.md</span> dalam package. Tugas dan pesan boleh kamu tulis dalam bahasa lain; hasilnya mengikuti kemampuan harness karyawan yang mengerjakannya.
                  </p>
                </section>
              </div>
              <div className={settingsTab === "aksesibilitas" ? "motion-rise" : "hidden"}>
                <VisualSettingsPanel
                  value={visualQuality}
                  onChange={changeVisualQuality}
                  motion={motionPreference}
                  onMotionChange={changeMotionPreference}
                  systemReduced={systemReduced}
                />
              </div>
              <div className={settingsTab === "bantuan" ? "motion-rise" : "hidden"}>
                <section aria-label="Bantuan nexoffice" className="ui-card p-5">
                  <h3 className="text-[22px] font-extrabold tracking-[-0.03em]">Yang paling sering dipakai</h3>
                  <dl className="mt-4 divide-y divide-[var(--border)]">
                    {[
                      ["Jalan di kantor", "Ketuk lantai, atau pakai WASD dan tombol panah. E untuk berinteraksi."],
                      ["Mode bersih", "Tekan H untuk menyembunyikan sidebar dan kontrol panggung. Bilah atas tetap terlihat."],
                      ["Tutup lapisan", "Esc menutup lapisan paling baru. Kartu izin berbahaya tidak bisa ditutup dengan Esc."],
                      ["Izin alat", "Tugas berbahaya selalu berhenti di kartu izin, dalam mode izin apa pun."],
                      ["Data kantor", "Karyawan, chat, tugas, rapat, dan pengaturan disimpan oleh server lokal package ini."],
                    ].map(([term, detail]) => (
                      <div key={term} className="py-3.5">
                        <dt className="text-[14px] font-extrabold">{term}</dt>
                        <dd className="mt-0.5 text-[13px] font-semibold leading-snug text-[var(--dim)]">{detail}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button type="button" onClick={() => setSettingsTab("aksesibilitas")} className="ui-button-black min-h-11 rounded-full px-4 py-2.5 text-[13px] font-extrabold active:scale-95">
                      Gerak dan visual ringan
                    </button>
                    <button type="button" onClick={() => setPanel("harness")} className="ui-button-outline min-h-11 rounded-full px-4 py-2.5 text-[13px] font-extrabold active:scale-95">
                      Harness dan izin
                    </button>
                  </div>
                </section>
              </div>
            </div>
          </div>
        </Sheet>
      )}

        {/* Phone Menu: the rest of the one navigation, in one sheet */}
        {menuPresence.value && (
          <div className="absolute inset-0 z-[60] md:hidden">
            <button
              type="button"
              aria-label="Tutup menu"
              onClick={() => setMenuOpen(false)}
              className={`${menuPresence.leaving ? "scrim-out pointer-events-none" : "scrim-in"} absolute inset-0 cursor-default bg-black/25`}
            />
            <section
              aria-label="Menu lainnya"
              className={`${menuPresence.leaving ? "sheet-down pointer-events-none" : "sheet-up"} ui-shadow-card absolute inset-x-3 bottom-3 rounded-[16px] border border-[var(--border)] bg-white p-4 text-[var(--ink)]`}
            >
              <div className="flex items-center justify-between px-1.5 pb-2">
                <h2 className="text-[20px] font-extrabold tracking-[-0.035em]">Lainnya</h2>
                <button
                  type="button"
                  aria-label="Tutup menu lain"
                  onClick={() => setMenuOpen(false)}
                  className="grid h-11 w-11 place-items-center rounded-full bg-[var(--chip)] active:scale-95"
                >
                  <Icon d={ICONS.tutup} size={15} />
                </button>
              </div>
              <button
                type="button"
                onClick={() => openPanel("harness")}
                aria-label={`Harness utama ${provider.label}: ${provider.connection.label}. ${connectedBrainCount(provider)} dari ${BRAIN_OPTIONS.length} harness terhubung. Buka Harness`}
                className="mb-2 w-full min-w-0 rounded-[14px] bg-[var(--surface-soft)] px-3.5 py-3 text-left active:scale-[0.99]"
              >
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="ui-wrap-text text-[13px] font-extrabold">{provider.label} · utama</span>
                  <HarnessConnectionPill connection={provider.connection} />
                </span>
                <span className="ui-wrap-text mt-1 block text-[11.5px] font-semibold text-[var(--dim)]">
                  {connectedBrainCount(provider)} dari {BRAIN_OPTIONS.length} harness terhubung
                </span>
              </button>
              <div className="motion-stagger grid grid-cols-2 gap-2">
                {MOBILE_MENU_ITEMS.map((id) => {
                  const item = NAV_ITEMS[id];
                  const active = activeNav === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-label={item.aria}
                      aria-current={active ? "page" : undefined}
                      onClick={() => goNav(id)}
                      className={`flex min-h-[62px] items-center gap-3 rounded-[14px] px-3.5 py-3 text-left active:scale-[0.98] ${
                        active
                          ? "bg-[var(--ink)] text-white"
                          : "bg-[var(--surface-soft)] text-[var(--ink)]"
                      }`}
                    >
                      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${active ? "bg-white text-[var(--ink)]" : "bg-white text-[var(--ink)]"}`}>
                        <Icon d={item.icon} size={18} />
                      </span>
                      <span className="ui-wrap-text flex-1 text-[14px] font-extrabold">{item.label}</span>
                      {navBadgePill(id, "shrink-0")}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={enterCleanView}
                className="ui-button-black mt-3 flex min-h-[54px] w-full items-center justify-center gap-2 rounded-full px-3.5 py-3 text-[14px] font-extrabold active:scale-[0.98]"
              >
                <Icon d={ICONS.mataTutup} size={18} />
                Lihat kantor bersih
              </button>
            </section>
          </div>
        )}

        {/* A permission card outranks every panel and sheet, clean view included */}
        <ApprovalCards approvals={approvals} onChanged={invalidate} />
        </main>

        {/* Phone bottom bar: Kantor, Chat, Tim, Kerja, Lainnya. Chat
            mode uses the whole area under the top bar for its list or
            thread, with Kantor and back controls inside chat itself. */}
        <nav
          aria-label="Navigasi utama"
          className={uiHidden || panel === "chat" ? "hidden" : `ui-mobile-nav flex shrink-0 items-stretch gap-1 px-2 pt-1.5 pb-safe-offset-2 md:hidden ${uiLeaving ? "chrome-bottom-out" : uiEntering ? "chrome-bottom-in" : ""}`}
        >
          {MOBILE_PRIMARY_ITEMS.map(bottomItem)}
          <button
            type="button"
            aria-label="Lainnya"
            aria-expanded={menuOpen}
            onClick={() => {
              setHintSeen(true);
              setEmotesOpen(false);
              setMenuOpen((open) => !open);
            }}
            className={`relative flex min-h-[58px] flex-1 flex-col items-center justify-center gap-1 rounded-full px-1 py-2 active:scale-95 ${
              menuOpen || MOBILE_MENU_ITEMS.includes(activeNav) ? "text-white" : "text-[#555555]"
            }`}
          >
            {(menuOpen || MOBILE_MENU_ITEMS.includes(activeNav)) && (
              <span className="motion-indicator absolute inset-0 rounded-full bg-[var(--ink)]" aria-hidden="true" />
            )}
            <span className="relative"><Icon d={ICONS.menu} size={21} /></span>
            <span className="ui-wrap-text relative text-center text-[10.5px] font-extrabold">Lainnya</span>
            {menuNeedsAttention && (
              <span className="absolute left-[calc(50%+9px)] top-1.5 h-2.5 w-2.5 rounded-full bg-white ring-2 ring-[var(--ink)]" aria-hidden="true" />
            )}
          </button>
        </nav>
      </div>
    </div>
    </MotionShellContext.Provider>
  );
}



type DisplayChatStatus = {
  state: "online" | "belum-dites" | "sibuk" | "istirahat" | "tidak-tersambung";
  label: string;
};

const REST_ACTIVITY =
  /ngopi|camilan|ngemil|santai|rebahan|arcade|treadmill|sepeda statis|dumbbell|peregangan|samsak|pemanasan|berenang|ngambang|kolam|jemur|rooftop|teleskop|masjid|gereja|klenteng|pura|vihara|ruang tenang|sholat|duduk tenang|lihat kota|ambil minum|lihat-lihat buku/i;

/**
 * Server state wins for work and connection. Only an online employee
 * can be shown resting, and only from the activity the living office
 * is actually drawing for them.
 */
function displayChatStatus(
  chat: ChatData,
  employeeId: string,
  activity?: string,
): DisplayChatStatus {
  const status = chat.statuses[employeeId];
  if (!status) return { state: "tidak-tersambung", label: "Otak tidak tersambung" };
  if (status.state === "online" && activity && REST_ACTIVITY.test(activity)) {
    return { state: "istirahat", label: `Istirahat: ${activity}` };
  }
  return { state: status.state, label: status.label };
}

function ChatStatusLabel({ status, compact = false }: { status: DisplayChatStatus; compact?: boolean }) {
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-[11.5px] font-bold text-[var(--dim)]">
      <span
        className={`h-2 w-2 shrink-0 rounded-full ${
          status.state === "online"
            ? "bg-[var(--office-teal)]"
            : status.state === "belum-dites"
              ? "bg-[var(--office-blue)]"
              : status.state === "sibuk"
                ? "status-pulse bg-[var(--office-blue)]"
                : status.state === "istirahat"
                ? "bg-[var(--office-wood)]"
                : "bg-white ring-2 ring-[var(--gray-mid)]"
        }`}
        aria-hidden="true"
      />
      <span className={compact ? "ui-one-line" : "ui-wrap-text"} title={compact ? status.label : undefined}>{status.label}</span>
    </span>
  );
}

function CapabilityBadges({ capabilities }: { capabilities?: ModelCapabilities }) {
  if (!capabilities) return <span className="ui-pill ui-pill-soft">Teks saja</span>;
  const labels = [
    capabilities.image ? "Gambar" : "",
    capabilities.file ? "File" : "",
    capabilities.voice ? "Voice" : "",
  ].filter(Boolean);
  return (
    <>
      {(labels.length ? labels : ["Teks saja"]).map((label) => (
        <span key={label} className="ui-pill ui-pill-soft">{label}</span>
      ))}
    </>
  );
}

/** The bubble's clock only. The day belongs to the date separator. */
function chatClock(iso: string): string {
  return new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function chatDateLabel(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (chatDayKey(iso) === chatDayKey(today.toISOString())) return "Hari ini";
  if (chatDayKey(iso) === chatDayKey(yesterday.toISOString())) return "Kemarin";
  return new Intl.DateTimeFormat("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" as const }),
  }).format(date);
}

/**
 * One tick once the local server stored the owner's message, two
 * once an employee's job for it really started. The label says it
 * in words too, so colour never carries the state alone.
 */
function ChatTicks({ message }: { message: ChatMessage }) {
  const state = chatDeliveryState(message);
  if (!state) return null;
  const label = state === "dibaca" ? "Dibaca karyawan" : "Terkirim";
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={state === "dibaca" ? "text-[#8fd8c8]" : "text-[#c9c9c9]"}
    >
      <svg
        width={state === "dibaca" ? 18 : 13}
        height="11"
        viewBox={state === "dibaca" ? "0 0 18 11" : "0 0 13 11"}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M1 6.5 4.5 10 11 1.5" />
        {state === "dibaca" && <path d="M7 6.5 10.5 10 17 1.5" />}
      </svg>
    </span>
  );
}

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString("id-ID", { maximumFractionDigits: 1 })} MB`;
}

const CHAT_FILE_ACCEPT =
  ".png,.jpg,.jpeg,.webp,.gif,.txt,.md,.csv,.json,.pdf,.docx,.webm,.ogg,.mp3,.wav,.m4a";
const CHAT_FILE_EXTENSIONS = new Set(CHAT_FILE_ACCEPT.split(","));

async function fileBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let index = 0; index < bytes.length; index += 32768) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 32768));
  }
  return btoa(binary);
}

function ChatAttachment({ file, dark }: { file: ChatFile; dark: boolean }) {
  const url = `/api/chat/files/${encodeURIComponent(file.id)}`;
  return (
    <div className={`mt-2 overflow-hidden rounded-[16px] ${dark ? "bg-white text-[var(--ink)]" : "bg-white ring-1 ring-[var(--border)]"}`}>
      {file.kind === "gambar" && (
        <img
          src={url}
          alt={file.name}
          width={640}
          height={420}
          loading="lazy"
          className="aspect-[4/3] max-h-72 w-full bg-[var(--surface-soft)] object-contain"
        />
      )}
      {file.kind === "voice" && (
        <audio controls preload="metadata" src={url} className="w-full px-3 pt-3" aria-label={`Voice note ${file.name}`} />
      )}
      <div className="flex min-w-0 items-start gap-3 p-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--chip)]" aria-hidden="true">
          <Icon d={file.kind === "voice" ? ICONS.mikrofon : ICONS.berkas} size={17} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[13px] font-extrabold leading-snug">{file.name}</span>
          <span className="mt-0.5 block text-[11.5px] font-semibold text-[var(--dim)]">
            {file.kind} · {fileSize(file.size)}
            {file.hasExtractedText ? " · teks terbaca lokal" : ""}
          </span>
          {file.transcript && (
            <span className="mt-1.5 block whitespace-pre-wrap text-[12.5px] leading-snug text-[var(--gray-strong)]">
              Transkrip: {file.transcript}
            </span>
          )}
          {file.extractionNote && (
            <span className="mt-1 block text-[11.5px] font-semibold leading-snug text-[var(--dim)]">
              {file.extractionNote}
            </span>
          )}
        </span>
        <a
          href={`${url}?download=1`}
          download={file.name}
          aria-label={`Unduh ${file.name}`}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--ink)] text-white active:scale-95"
        >
          <Icon d={ICONS.unduh} size={16} />
        </a>
      </div>
    </div>
  );
}

function ChatGroupEditor({
  initial,
  employees,
  npcs,
  rooms,
  onCancel,
  onSaved,
  onDeleted,
}: {
  initial: ChatGroup | null;
  employees: Employee[];
  npcs: NpcDef[];
  rooms: ChatData["rooms"];
  onCancel: () => void;
  onSaved: (group: ChatGroup) => void;
  onDeleted: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<"grup" | "ruangan">(initial?.kind ?? "grup");
  const [roomId, setRoomId] = useState(initial?.roomId ?? rooms[0]?.id ?? "");
  const [memberIds, setMemberIds] = useState<string[]>(initial?.memberIds ?? []);
  const [enabled, setEnabled] = useState(initial?.autoReply.enabled ?? true);
  const [maxResponders, setMaxResponders] = useState(initial?.autoReply.maxResponders ?? 2);
  const [cooldownSeconds, setCooldownSeconds] = useState(initial?.autoReply.cooldownSeconds ?? 120);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = useMutation({
    mutationFn: async (input: ChatGroupInput) =>
      initial ? await api.updateChatGroup(initial.id, input) : await api.addChatGroup(input),
    onSuccess: ({ group }) => onSaved(group),
    onError: (e) => setError(errorMessage(e, "Grupnya gagal disimpan. Coba lagi ya.")),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteChatGroup(initial?.id ?? ""),
    onSuccess: onDeleted,
    onError: (e) => setError(errorMessage(e, "Grupnya gagal dihapus. Coba lagi ya.")),
  });

  return (
    <form
      className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) {
          setError("Nama grupnya belum diisi.");
          return;
        }
        if (!memberIds.length) {
          setError("Pilih minimal satu anggota tetap.");
          return;
        }
        if (kind === "ruangan" && !roomId) {
          setError("Ruangannya belum dipilih.");
          return;
        }
        setError("");
        save.mutate({
          name: name.trim(),
          kind,
          roomId: kind === "ruangan" ? roomId : null,
          memberIds,
          autoReply: { enabled, maxResponders, cooldownSeconds },
        });
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[22px] font-extrabold tracking-[-0.035em]">
            {initial ? "Pengaturan grup" : "Grup baru"}
          </h3>
          <p className="mt-1 text-[13px] font-semibold leading-snug text-[var(--dim)]">
            Anggota grup tetap sampai kamu mengubahnya di sini. Karyawan hanya bangun oleh pesanmu.
          </p>
        </div>
        <button type="button" onClick={onCancel} aria-label="Batal mengedit grup" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--chip)] active:scale-95">
          <Icon d={ICONS.tutup} size={15} />
        </button>
      </div>

      <label htmlFor="chat-group-name" className="mt-5 block text-[13px] font-extrabold">Nama grup</label>
      <input
        id="chat-group-name"
        value={name}
        maxLength={80}
        required
        onChange={(event) => setName(event.target.value)}
        placeholder="Misalnya: Produksi minggu ini"
        className={`${INPUT_CLASS} mt-1.5`}
      />

      <Field label="Jenis grup">
        <ChoiceRow
          options={[
            { id: "grup", label: "Grup buatanmu" },
            { id: "ruangan", label: "Grup ruangan" },
          ]}
          value={kind}
          onChange={(next) => {
            setKind(next);
            if (next === "ruangan" && !name.trim()) {
              const room = rooms.find((candidate) => candidate.id === roomId) ?? rooms[0];
              if (room) setName(`Grup ${room.name}`);
            }
          }}
        />
      </Field>

      {kind === "ruangan" && (
        <>
          <label htmlFor="chat-group-room" className="mt-4 block text-[13px] font-extrabold">Ruangan</label>
          <select
            id="chat-group-room"
            value={roomId}
            onChange={(event) => {
              setRoomId(event.target.value);
              if (!initial) {
                const room = rooms.find((candidate) => candidate.id === event.target.value);
                if (room) setName(`Grup ${room.name}`);
              }
            }}
            className={`${INPUT_CLASS} mt-1.5`}
          >
            {rooms.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
          </select>
        </>
      )}

      <Field label="Anggota tetap">
        <div className="grid gap-2 sm:grid-cols-2">
          {employees.map((employee) => {
            const npc = npcs.find((candidate) => candidate.id === employee.id);
            const checked = memberIds.includes(employee.id);
            return (
              <label
                key={employee.id}
                className={`flex min-h-16 cursor-pointer items-center gap-3 rounded-[16px] border-2 px-3 py-2 ${checked ? "border-[var(--ink)] bg-white" : "border-transparent bg-[var(--surface-soft)]"}`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  aria-label={`Anggota grup ${employee.name}`}
                  onChange={() => setMemberIds((current) =>
                    checked ? current.filter((id) => id !== employee.id) : [...current, employee.id])}
                  className="h-5 w-5 shrink-0 accent-black"
                />
                {npc && <Avatar look={npc.look} bg={avatarBg(npc.id)} className="h-12 w-10 shrink-0 rounded-[16px]" />}
                <span className="min-w-0 flex-1">
                  <span className="ui-wrap-text block text-[14px] font-extrabold">{employee.name}</span>
                  <span className="ui-wrap-text block text-[11.5px] font-semibold text-[var(--dim)]">{employee.role || "Karyawan"}</span>
                </span>
              </label>
            );
          })}
        </div>
      </Field>

      <div className="mt-5 border-t border-[var(--border)] pt-4">
        <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4">
          <span>
            <span className="block text-[14px] font-extrabold">Penyahut relevan</span>
            <span className="mt-0.5 block text-[12px] font-semibold leading-snug text-[var(--dim)]">
              Yang jobdesk atau skill-nya nyambung boleh menyahut. Mention tetap wajib dan melewati cooldown.
            </span>
          </span>
          <input
            type="checkbox"
            checked={enabled}
            aria-label="Nyalakan penyahut relevan"
            onChange={(event) => setEnabled(event.target.checked)}
            className="h-6 w-6 shrink-0 accent-black"
          />
        </label>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="chat-max-responders" className="text-[12.5px] font-extrabold">Maksimum penyahut</label>
            <input
              id="chat-max-responders"
              type="number"
              min={0}
              max={4}
              step={1}
              value={maxResponders}
              disabled={!enabled}
              onChange={(event) => setMaxResponders(Number(event.target.value))}
              className={`${INPUT_CLASS} mt-1.5 disabled:opacity-45`}
            />
          </div>
          <div>
            <label htmlFor="chat-cooldown" className="text-[12.5px] font-extrabold">Cooldown, detik</label>
            <input
              id="chat-cooldown"
              type="number"
              min={0}
              max={3600}
              step={1}
              value={cooldownSeconds}
              disabled={!enabled}
              onChange={(event) => setCooldownSeconds(Number(event.target.value))}
              className={`${INPUT_CLASS} mt-1.5 disabled:opacity-45`}
            />
          </div>
        </div>
      </div>

      {error && <p role="alert" className="mt-3 text-sm font-bold">{error}</p>}
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" onClick={onCancel} className="min-h-11 rounded-full bg-[var(--chip)] px-5 py-2.5 text-sm font-extrabold active:scale-95">
          Batal
        </button>
        <button type="submit" disabled={save.isPending || remove.isPending} className="ui-button-black min-h-11 flex-1 rounded-full px-5 py-2.5 text-sm font-extrabold active:scale-[0.98] disabled:opacity-50">
          {save.isPending ? "Menyimpan…" : initial ? "Simpan grup" : "Buat grup"}
        </button>
      </div>

      {initial && (
        <div className="mt-6 border-t border-[var(--border)] pt-4">
          {confirmDelete ? (
            <div className="rounded-[16px] bg-[var(--surface-soft)] p-4 ring-1 ring-[var(--ink)]">
              <p className="text-[13px] font-bold leading-snug">
                Hapus grup ini beserta riwayat chat dan berkas lokalnya? Tugas yang sudah dibuat tetap ada di papan tugas.
              </p>
              <div className="mt-3 flex gap-2">
                <button type="button" disabled={remove.isPending} onClick={() => remove.mutate()} className="min-h-11 rounded-full bg-[var(--ink)] px-4 py-2.5 text-[13px] font-extrabold text-white active:scale-95 disabled:opacity-50">
                  {remove.isPending ? "Menghapus…" : "Ya, hapus grup"}
                </button>
                <button type="button" onClick={() => setConfirmDelete(false)} className="min-h-11 rounded-full bg-white px-4 py-2.5 text-[13px] font-extrabold active:scale-95">
                  Batal
                </button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)} className="min-h-11 rounded-full bg-[var(--chip)] px-4 py-2.5 text-[13px] font-extrabold active:scale-95">
              Hapus grup
            </button>
          )}
        </div>
      )}
    </form>
  );
}

type ChatConversation = {
  id: string;
  title: string;
  memberIds: string[];
  group: ChatGroup | null;
  employee: Employee | null;
};

type ChatListItem = ChatConversation & { searchText: string };

/**
 * Chat mode as one workspace with two shell surfaces. The list is
 * not a card inside a page any more: on a wide screen it replaces
 * the menu sidebar, while the thread fills the main area. A phone
 * receives the same list and thread one at a time. Keeping the state
 * here means search, pins, the selected conversation, group editor,
 * profile, composer, files, and voice note all agree by construction.
 */
function useChatWorkspace({
  open,
  employees,
  npcs,
  chat,
  activities,
  provider,
  skills,
  mcpServers,
  playerName,
  onChanged,
  showToast,
  onAddEmployee,
  onEditEmployee,
  onOpenTasks,
  onClose,
}: {
  open: boolean;
  employees: Employee[];
  npcs: NpcDef[];
  chat: ChatData;
  activities: Record<string, string>;
  provider: HarnessStatus;
  skills: Skill[];
  mcpServers: McpServer[];
  playerName: string;
  onChanged: () => void;
  showToast: (message: string) => void;
  onAddEmployee: () => void;
  onEditEmployee: (employee: Employee) => void;
  onOpenTasks: () => void;
  onClose: () => void;
}): { sidebar: ReactNode; main: ReactNode; openConversation: (id: string) => void } {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editor, setEditor] = useState<ChatGroup | "baru" | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [conversationFilter, setConversationFilter] = useState<ChatConversationFilter>("semua");
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    try {
      return normalizePinnedConversationIds(localStorage.getItem(CHAT_PINNED_STORAGE_KEY));
    } catch {
      return [];
    }
  });
  // One draft per conversation, kept in this browser. Leaving Chat
  // for another menu, or closing the office, never throws a
  // half-written message away. Picked files cannot go to local
  // storage, so they stay in memory per conversation instead.
  const [drafts, setDrafts] = useState<Record<string, ChatDraft>>(() => {
    try {
      return normalizeChatDrafts(localStorage.getItem(CHAT_DRAFTS_STORAGE_KEY));
    } catch {
      return {};
    }
  });
  const [filesByConversation, setFilesByConversation] = useState<Record<string, File[]>>({});
  const [notice, setNotice] = useState<{ conversationId: string; text: string } | null>(null);
  const [error, setError] = useState("");
  const [attachOpen, setAttachOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [speakingId, setSpeakingId] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const longPressRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingStreamRef = useRef<MediaStream | null>(null);

  const conversations = useMemo<ChatConversation[]>(() => [
    ...employees.map((employee) => ({
      id: `direct:${employee.id}`,
      title: employee.name,
      memberIds: [employee.id],
      group: null,
      employee,
    })),
    ...chat.groups.map((group) => ({
      id: group.id,
      title: group.name,
      memberIds: group.memberIds.filter((id) => employees.some((employee) => employee.id === id)),
      group,
      employee: null,
    })),
  ], [chat.groups, employees]);
  const active = conversations.find((conversation) => conversation.id === selectedId) ?? conversations[0];
  const messages = active
    ? chat.messages.filter((message) => message.conversationId === active.id)
    : [];
  const queue = active ? chat.queue.filter((job) => job.conversationId === active.id) : [];
  const unreadActive = messages.filter((message) => message.authorType !== "bos" && !message.readAt).length;
  const draft = (active ? drafts[active.id] : undefined) ?? EMPTY_CHAT_DRAFT;
  const { text, mode, voiceReply } = draft;
  const taskEmployeeId = active && active.memberIds.includes(draft.taskEmployeeId)
    ? draft.taskEmployeeId
    : active?.memberIds[0] ?? "";
  const files = active ? filesByConversation[active.id] ?? [] : [];
  const quotedMessage = draft.replyToId
    ? messages.find((message) => message.id === draft.replyToId) ?? null
    : null;
  const saveDraft = (conversationId: string, patch: Partial<ChatDraft>) => {
    setDrafts((current) => {
      const next = updateChatDraft(current, conversationId, patch);
      try {
        localStorage.setItem(CHAT_DRAFTS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // The draft still applies now if this browser refuses storage.
      }
      return next;
    });
  };
  const patchDraft = (patch: Partial<ChatDraft>) => {
    if (active) saveDraft(active.id, patch);
  };
  const setText = (next: string | ((current: string) => string)) =>
    patchDraft({ text: typeof next === "function" ? next(text) : next });
  const setFilesFor = (conversationId: string, next: File[]) =>
    setFilesByConversation((current) => ({ ...current, [conversationId]: next }));
  const setFiles = (next: File[] | ((current: File[]) => File[])) => {
    if (active) setFilesFor(active.id, typeof next === "function" ? next(files) : next);
  };
  const employeeName = (id: string | null) =>
    employees.find((employee) => employee.id === id)?.name ?? "Karyawan lama";
  const npcFor = (id: string | null) => npcs.find((npc) => npc.id === id);
  const lastMessage = (conversationId: string) => {
    const own = chat.messages.filter((message) => message.conversationId === conversationId);
    return own[own.length - 1];
  };
  const conversationPreview = (conversation: ChatConversation) => {
    const ownDraft = drafts[conversation.id]?.text.replace(/\s+/g, " ").trim();
    if (ownDraft) return `Draf: ${ownDraft}`;
    const last = lastMessage(conversation.id);
    if (!last) return "Belum ada pesan";
    const body = (last.text || "Berkas terlampir").replace(/\s+/g, " ").trim();
    if (last.authorType === "bos") return `Kamu: ${body}`;
    if (conversation.group && last.employeeId) return `${employeeName(last.employeeId)}: ${body}`;
    return body;
  };
  const conversationStatus = (conversation: ChatConversation) =>
    conversation.employee
      ? displayChatStatus(chat, conversation.employee.id, activities[conversation.employee.id]).label
      : conversation.group?.roomName
        ? `${conversation.group.roomName} · ${conversation.memberIds.length} anggota tetap`
        : `${conversation.memberIds.length} anggota tetap`;
  const listItems: ChatListItem[] = conversations.map((conversation) => ({
    ...conversation,
    searchText: [
      conversation.title,
      conversation.employee?.role ?? "",
      conversation.employee?.jobdesk ?? "",
      conversation.group?.roomName ?? "",
      ...conversation.memberIds.map((id) => employeeName(id)),
      conversationStatus(conversation),
      conversation.employee
        ? `${employeeHarness(provider, conversation.employee).status.label} ${employeeHarness(provider, conversation.employee).status.connection.label}`
        : "",
      conversationPreview(conversation),
    ].join(" "),
  }));
  const arranged = arrangeChatConversations(listItems, query, pinnedIds, conversationFilter);
  const changePinned = (id: string) => {
    const next = togglePinnedConversation(pinnedIds, id)
      .filter((candidate) => conversations.some((conversation) => conversation.id === candidate));
    setPinnedIds(next);
    try {
      localStorage.setItem(CHAT_PINNED_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // The pin still applies now if this browser refuses storage.
    }
  };
  const chooseConversation = (id: string) => {
    setSelectedId(id);
    setEditor(null);
    setProfileOpen(false);
  };

  useEffect(() => {
    // A conversation change only closes the small surfaces. The
    // draft itself belongs to its conversation and stays put.
    setError("");
    setAttachOpen(false);
    setProfileOpen(false);
  }, [active?.id]);

  useEffect(() => {
    if (open) return;
    setSelectedId(null);
    setEditor(null);
    setProfileOpen(false);
    setQuery("");
    setConversationFilter("semua");
    setAttachOpen(false);
    setError("");
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recordingChunksRef.current = [];
      recorderRef.current.stop();
    }
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    recordingStreamRef.current = null;
    setRecording(false);
    setSpeakingId(null);
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }, [open]);

  useEffect(() => {
    if (!open || !active || !unreadActive || editor || profileOpen) return;
    if (!selectedId && !window.matchMedia("(min-width: 768px)").matches) return;
    void api.readConversation(active.id).then(onChanged).catch(() => undefined);
    // The conversation id and unread count are the real triggers; a
    // polling render with the same values must not repeat the write.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id, editor, open, profileOpen, selectedId, unreadActive]);

  useEffect(() => {
    if (!open || editor || profileOpen) return;
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [active?.id, editor, messages.length, notice, open, profileOpen, queue.length]);

  // One line to start, like a chat app, then the column grows with
  // the message up to a ceiling instead of eating the thread.
  useEffect(() => {
    const element = composerRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 132)}px`;
  }, [active?.id, editor, open, profileOpen, text]);

  useEffect(() => () => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop();
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }, []);

  const send = useMutation({
    mutationFn: async (vars: {
      conversationId: string;
      text: string;
      files: File[];
      mode: "pesan" | "tugas";
      taskEmployeeId: string;
      voiceReply: boolean;
      replyToId: number | null;
    }) =>
      api.sendChatMessage({
        conversationId: vars.conversationId,
        text: vars.text,
        playerName,
        files: await Promise.all(vars.files.map(async (file) => ({
          name: file.name,
          dataBase64: await fileBase64(file),
        }))),
        mode: vars.mode,
        taskEmployeeId: vars.mode === "tugas" ? vars.taskEmployeeId : "",
        voiceReply: vars.mode === "pesan" && vars.voiceReply,
        replyToId: vars.replyToId,
      }),
    onSuccess: (result, vars) => {
      saveDraft(vars.conversationId, { ...EMPTY_CHAT_DRAFT });
      setFilesFor(vars.conversationId, []);
      setAttachOpen(false);
      setError("");
      const line = result.notice ||
        (result.task ? `Tugas #${result.task.id} dibuat · hasilnya kembali ke chat ini` : "");
      setNotice(line ? { conversationId: vars.conversationId, text: line } : null);
      onChanged();
    },
    onError: (e) => setError(errorMessage(e, "Pesan gagal dikirim. Coba lagi ya.")),
  });

  const transfer = useMutation({
    mutationFn: (vars: { messageId: number; employeeId: string }) =>
      api.transferChatMessage(vars.messageId, vars.employeeId, playerName),
    onSuccess: (result) => {
      chooseConversation(result.conversationId);
      setNotice(result.notice
        ? { conversationId: result.conversationId, text: result.notice }
        : null);
      setError("");
      onChanged();
      showToast("Berkas dialihkan ke rekan yang mampu.");
    },
    onError: (e) => setError(errorMessage(e, "Berkas gagal dialihkan. Coba lagi ya.")),
  });

  const addFiles = (incoming: File[]) => {
    const next = [...files, ...incoming];
    if (next.length > 3) {
      setError("Maksimal 3 berkas per pesan.");
      return;
    }
    for (const file of incoming) {
      const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
      if (!CHAT_FILE_EXTENSIONS.has(extension)) {
        setError(`${file.name} belum didukung. Pakai gambar, TXT, MD, CSV, JSON, PDF, DOCX, atau audio.`);
        return;
      }
      if (!file.size || file.size > 8_000_000) {
        setError(`${file.name} harus berisi data dan maksimal 8 MB.`);
        return;
      }
    }
    if (next.reduce((total, file) => total + file.size, 0) > 12_000_000) {
      setError("Total berkas satu pesan maksimal 12 MB.");
      return;
    }
    setError("");
    setFiles(next);
  };

  const stopRecordingTracks = () => {
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    recordingStreamRef.current = null;
  };

  const toggleRecording = async () => {
    if (recording) {
      recorderRef.current?.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Browser ini belum bisa merekam voice note. Berkas audio tetap bisa dilampirkan.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"]
        .find((candidate) => MediaRecorder.isTypeSupported(candidate));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recordingChunksRef.current = [];
      recordingStreamRef.current = stream;
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size) recordingChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        setRecording(false);
        stopRecordingTracks();
        const type = recorder.mimeType || "audio/webm";
        const extension = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        const blob = new Blob(recordingChunksRef.current, { type });
        if (blob.size) {
          addFiles([new File([blob], `voice-note-${Date.now()}.${extension}`, { type })]);
        }
      };
      recorder.start();
      setRecording(true);
      setError("");
    } catch {
      stopRecordingTracks();
      setError("Mikrofon belum bisa dipakai. Periksa izin browser, atau lampirkan berkas audio.");
    }
  };

  const speak = (message: ChatMessage) => {
    if (!("speechSynthesis" in window)) {
      setError("Browser ini tidak punya suara perangkat untuk memutar balasan voice.");
      return;
    }
    if (speakingId === message.id) {
      window.speechSynthesis.cancel();
      setSpeakingId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(message.text);
    utterance.lang = "id-ID";
    utterance.onend = () => setSpeakingId(null);
    utterance.onerror = () => setSpeakingId(null);
    setSpeakingId(message.id);
    window.speechSynthesis.speak(utterance);
  };

  const forgetPin = (id: string) => {
    const next = pinnedIds.filter((candidate) => candidate !== id);
    setPinnedIds(next);
    try {
      localStorage.setItem(CHAT_PINNED_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // A stale pin matches nothing if this browser refuses storage.
    }
  };

  // One conversation row, the size a chat list keeps it (v0.3.15,
  // from the owner's circled screenshot): a small avatar, the name
  // and the last message's stamp on one line, a one-line preview and
  // the unread badge under it, and a small pin. Brain, connection,
  // and online status are profile facts, not row furniture, so the
  // active row is a quiet warm tint instead of a giant card. Direct
  // chats and groups share the row on desktop and phone alike.
  const conversationRow = (conversation: ChatConversation) => {
    const ownMessages = chat.messages.filter((message) => message.conversationId === conversation.id);
    const unread = ownMessages.filter((message) => message.authorType !== "bos" && !message.readAt).length;
    const last = ownMessages[ownMessages.length - 1];
    const preview = conversationPreview(conversation);
    const directNpc = conversation.employee ? npcFor(conversation.employee.id) : undefined;
    const memberNpcs = conversation.memberIds
      .map((id) => npcFor(id))
      .filter((npc): npc is NpcDef => Boolean(npc));
    const faceNpc = directNpc ?? memberNpcs[0];
    const selected = active?.id === conversation.id && !editor;
    const pinned = pinnedIds.includes(conversation.id);
    return (
      <div
        key={conversation.id}
        className={`flex min-w-0 items-center rounded-[12px] ${selected ? "bg-[var(--chip)]" : "hover:bg-[var(--surface-soft)]"}`}
      >
        <button
          type="button"
          aria-current={selected ? "page" : undefined}
          aria-label={`${conversation.title}${unread ? `, ${unread} belum dibaca` : ""}`}
          onClick={() => chooseConversation(conversation.id)}
          className="flex min-h-[60px] min-w-0 flex-1 items-center gap-2.5 rounded-[12px] py-2 pl-2 text-left active:scale-[0.99]"
        >
          <span className="relative h-11 w-[38px] shrink-0">
            {faceNpc ? (
              <Avatar look={faceNpc.look} bg={avatarBg(faceNpc.id)} className="h-11 w-[38px] rounded-[14px]" />
            ) : (
              <span className="grid h-11 w-[38px] place-items-center rounded-[14px] bg-[var(--chip)] text-[var(--gray-strong)]" aria-hidden="true">
                <Icon d={ICONS.tim} size={17} />
              </span>
            )}
            {conversation.group && conversation.memberIds.length > 1 && (
              <span className="absolute -bottom-0.5 -right-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[var(--ink)] px-1 text-[10px] font-extrabold text-white ring-2 ring-white" aria-hidden="true">
                {conversation.memberIds.length}
              </span>
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="ui-one-line min-w-0 flex-1 text-[14.5px] font-extrabold" title={conversation.title}>{conversation.title}</span>
              {last && (
                <time
                  dateTime={last.createdAt}
                  className={`shrink-0 text-[11px] ${unread ? "font-extrabold text-[var(--office-teal)]" : "font-semibold text-[var(--dim)]"}`}
                >
                  {chatListStamp(last.createdAt)}
                </time>
              )}
            </span>
            <span className="mt-0.5 flex min-w-0 items-center gap-2">
              <span className={`ui-chat-preview flex-1 text-[12.5px] ${unread ? "font-bold text-[var(--ink)]" : "font-semibold text-[var(--gray-strong)]"}`} title={preview}>
                {preview}
              </span>
              {unread > 0 && (
                <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-[var(--office-teal)] px-1.5 text-[10.5px] font-extrabold text-white">
                  {unread}
                </span>
              )}
            </span>
          </span>
        </button>
        <button
          type="button"
          aria-label={pinned ? `Lepas sematan ${conversation.title}` : `Sematkan ${conversation.title}`}
          aria-pressed={pinned}
          title={pinned ? `Lepas sematan ${conversation.title}` : `Sematkan ${conversation.title}`}
          onClick={() => changePinned(conversation.id)}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:text-[var(--ink)] active:scale-95"
        >
          <span className={`grid h-6 w-6 place-items-center rounded-full ${pinned ? "bg-[var(--ink)] text-white" : ""}`}>
            <Icon d={ICONS.semat} size={13} />
          </span>
        </button>
      </div>
    );
  };

  const listContent = (phone = false) => {
    const searchId = phone ? "chat-search-phone" : "chat-search-sidebar";
    const section = (label: string, items: ChatListItem[]) =>
      items.length ? (
        <div key={label} className="mt-4 first:mt-1">
          <p className="px-2 pb-1.5 text-[12px] font-extrabold text-[var(--dim)]">{label}</p>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-1">{items.map(conversationRow)}</div>
        </div>
      ) : null;
    return (
      <>
        <div className="shrink-0">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onClose}
              aria-label="Keluar chat dan kembali ke kantor"
              className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-[var(--chip)] px-3.5 py-2.5 text-[12.5px] font-extrabold active:scale-95"
            >
              <Icon d={ICONS.kantor} size={15} />
              Kantor
            </button>
            <button
              type="button"
              disabled={!employees.length}
              onClick={() => {
                setProfileOpen(false);
                setEditor("baru");
              }}
              className="ui-button-black flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2.5 text-[12.5px] font-extrabold active:scale-95 disabled:opacity-45"
            >
              <Icon d={ICONS.tambah} size={14} />
              Grup baru
            </button>
          </div>
          <h2 className="ui-wrap-text mt-4 px-1 text-[22px] font-extrabold tracking-[-0.035em]">Percakapan</h2>
          <p className="mt-1.5 px-1 text-[11.5px] font-semibold text-[var(--dim)]" role="status">
            {chat.queue.length ? `${chat.queue.length} jawaban jalan atau antre` : "Riwayat tersimpan lokal"}
          </p>
          {employees.length > 0 && (
            <>
              <label htmlFor={searchId} className="mt-4 block px-1 text-[12px] font-extrabold">
                Cari percakapan
              </label>
              <div className="relative mt-1.5">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]" aria-hidden="true">
                  <Icon d={ICONS.cari} size={16} />
                </span>
                <input
                  id={searchId}
                  type="text"
                  inputMode="search"
                  value={query}
                  maxLength={120}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Nama, grup, ruangan, atau pesan"
                  className="min-h-11 w-full min-w-0 rounded-[12px] border border-[var(--border)] bg-[var(--surface-soft)] py-2.5 pl-10 pr-12 text-[13.5px] font-semibold outline-none placeholder:text-[var(--dim)] focus:border-[var(--office-teal)] focus:ring-2 focus:ring-[var(--office-teal)]"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Hapus pencarian percakapan"
                    title="Hapus pencarian"
                    onClick={() => setQuery("")}
                    className="absolute right-1 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-white active:scale-95"
                  >
                    <Icon d={ICONS.tutup} size={13} />
                  </button>
                )}
              </div>
              <div className="mt-3 grid grid-cols-3 gap-1 rounded-[12px] bg-[var(--chip)] p-1" role="group" aria-label="Filter percakapan">
                {([
                  { id: "semua", label: "Semua" },
                  { id: "langsung", label: "Langsung" },
                  { id: "grup", label: "Grup" },
                ] as Array<{ id: ChatConversationFilter; label: string }>).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={conversationFilter === option.id}
                    onClick={() => setConversationFilter(option.id)}
                    className={`min-h-10 rounded-[9px] px-2 py-2 text-[12.5px] font-extrabold active:scale-[0.98] ${conversationFilter === option.id ? "bg-[var(--ink)] text-white" : "text-[var(--gray-strong)] hover:bg-[var(--surface)]"}`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="mt-2 min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto pr-0.5" aria-label="Daftar percakapan">
          {!employees.length ? (
            <div className="px-2 py-6">
              <p className="text-[16px] font-extrabold leading-snug tracking-[-0.025em]">Belum ada yang bisa diajak chat.</p>
              <p className="mt-2 text-[13px] font-semibold leading-snug text-[var(--dim)]">
                Tambah karyawan pertama, tulis nama dan jobdesk-nya, lalu chat langsung dan grup akan muncul di sini.
              </p>
              <button type="button" onClick={onAddEmployee} className="ui-button-black mt-4 min-h-11 rounded-full px-5 py-2.5 text-sm font-extrabold active:scale-95">
                Tambah karyawan
              </button>
            </div>
          ) : arranged.total === 0 ? (
            <div className="px-2 py-6">
              <p className="text-[16px] font-extrabold leading-snug tracking-[-0.025em]">Tidak ada percakapan yang cocok.</p>
              <p className="mt-2 text-[13px] font-semibold leading-snug text-[var(--dim)]">
                {conversationFilter === "grup" && chat.groups.length === 0
                  ? "Belum ada grup. Buat grup baru, lalu pilih anggota tetapnya."
                  : "Coba nama karyawan, nama grup, ruangan, jobdesk, atau kata dari pesan terakhir."}
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setConversationFilter("semua");
                }}
                className="mt-4 min-h-11 rounded-full bg-[var(--chip)] px-4 py-2.5 text-[13px] font-extrabold active:scale-95"
              >
                Tampilkan semua
              </button>
            </div>
          ) : (
            <>
              {section("Disematkan", arranged.pinned)}
              {section("Langsung", arranged.direct)}
              {section("Grup", arranged.groups)}
              {conversationFilter === "semua" && !query.trim() && chat.groups.length === 0 && (
                <div className="mt-4">
                  <p className="px-2 pb-1.5 text-[12px] font-extrabold text-[var(--dim)]">Grup</p>
                  <p className="px-2 pb-3 text-[12.5px] font-semibold leading-snug text-[var(--dim)]">
                    Belum ada grup. Buat grup biasa atau grup ruangan, lalu pilih anggota tetapnya.
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </>
    );
  };

  const sidebar = (
    <div className="ui-sidebar flex h-full min-w-0 flex-col overflow-hidden px-3 py-4 lg:px-4">
      {listContent()}
    </div>
  );

  if (!active) {
    return {
      sidebar,
      openConversation: chooseConversation,
      main: (
        <section className="ui-chat-shell min-h-0 flex-1 overflow-hidden bg-white" aria-label="Chat kosong">
          <div className="flex h-full min-h-0 flex-col px-3 pb-safe-offset-3 pt-3 md:hidden">{listContent(true)}</div>
          <div className="hidden h-full place-items-center p-6 text-center md:grid">
            <div className="max-w-sm">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--ink)] text-white" aria-hidden="true">
                <Icon d={ICONS.chat} size={20} />
              </span>
              <h3 className="mt-4 text-[22px] font-extrabold tracking-[-0.035em]">Belum ada yang bisa diajak chat.</h3>
              <p className="mt-2 text-sm font-semibold leading-snug text-[var(--dim)]">
                Tambah karyawan pertama dari daftar di kiri. Chat langsung dan grupnya akan mengisi ruangan ini.
              </p>
            </div>
          </div>
        </section>
      ),
    };
  }

  const activeNpc = active.employee ? npcFor(active.employee.id) : undefined;
  const activeMemberNpcs = active.memberIds
    .map((id) => npcFor(id))
    .filter((npc): npc is NpcDef => Boolean(npc));
  const profileEmployee = profileOpen ? active.employee : null;
  const profileCapabilities = profileEmployee ? chat.capabilities[profileEmployee.id] : undefined;
  const profileSkills = profileEmployee
    ? skills.filter((skill) => profileEmployee.skillIds.includes(skill.id))
    : [];
  const profileTools = profileEmployee ? effectiveMcpTools(profileEmployee, skills, mcpServers) : [];
  const profileContent = profileEmployee ? (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 pb-safe-offset-5 sm:p-6" aria-label={`Profil ${profileEmployee.name}`}>
      <button
        type="button"
        onClick={() => setProfileOpen(false)}
        className="flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--chip)] px-4 py-2.5 text-[13px] font-extrabold active:scale-95"
      >
        <Icon d={ICONS.kembali} size={15} />
        Kembali ke chat
      </button>
      <div className="mx-auto mt-6 w-full max-w-2xl">
        <div className="flex flex-wrap items-center gap-4">
          {activeNpc && (
            <Avatar look={activeNpc.look} bg={avatarBg(activeNpc.id)} className="h-32 w-28 shrink-0 rounded-[24px]" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-extrabold text-[var(--dim)]">Profil karyawan</p>
            <h3 className="ui-wrap-text mt-1 text-[28px] font-extrabold tracking-[-0.04em]">{profileEmployee.name}</h3>
            <p className="mt-2"><span className="ui-pill ui-pill-black">{profileEmployee.role}</span></p>
            <p className="mt-3">
              <ChatStatusLabel status={displayChatStatus(chat, profileEmployee.id, activities[profileEmployee.id])} />
            </p>
            {activities[profileEmployee.id] && (
              <p className="mt-1 text-[13px] font-semibold text-[var(--dim)]">{activities[profileEmployee.id]}</p>
            )}
            <div className="mt-3 flex flex-wrap gap-1">
              <CapabilityBadges capabilities={profileCapabilities} />
            </div>
          </div>
        </div>

        <div className="mt-7 divide-y divide-[var(--border)] border-y border-[var(--border)]">
          <section className="py-5" aria-label="Jobdesk">
            <h4 className="text-[14px] font-extrabold">Jobdesk</h4>
            <p className="mt-2 whitespace-pre-wrap break-words text-[14.5px] leading-relaxed text-[var(--gray-strong)]">{profileEmployee.jobdesk}</p>
          </section>
          <section className="py-5" aria-label="Otak dan kemampuan model">
            <h4 className="text-[14px] font-extrabold">Otak dan model</h4>
            <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-[14px] font-semibold text-[var(--gray-strong)]">
              <span className="ui-wrap-text">
                {profileCapabilities
                  ? `${profileCapabilities.brainLabel}${profileCapabilities.model ? ` · ${profileCapabilities.model}` : ""}`
                  : activeNpc?.harnessLabel ?? "Harness kantor"}
                {profileEmployee.harnessId ? "" : " · mengikuti harness utama kantor"}
              </span>
              <HarnessConnectionPill connection={employeeHarness(provider, profileEmployee).status.connection} />
            </div>
            <p className="ui-wrap-text mt-1.5 text-[12.5px] font-semibold text-[var(--dim)]">
              {employeeHarness(provider, profileEmployee).status.connection.detail}
            </p>
            {profileCapabilities?.note && (
              <p className="mt-1 text-[12.5px] font-semibold leading-snug text-[var(--dim)]">{profileCapabilities.note}</p>
            )}
          </section>
          <section className="py-5" aria-label="Skill dan alat MCP">
            <h4 className="text-[14px] font-extrabold">Skill &amp; alat</h4>
            {profileSkills.length || profileTools.length ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {profileSkills.map((skill) => (
                  <span key={skill.id} className="ui-pill ui-pill-outline">{skill.name}</span>
                ))}
                {profileTools.map((tool) => (
                  <span key={tool.key} className="font-game ui-pill ui-pill-soft">{tool.serverName}: {tool.name}</span>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-[13px] font-semibold text-[var(--dim)]">Alat kantor saja. Belum ada skill atau alat MCP yang terpasang.</p>
            )}
          </section>
          <section className="py-5" aria-label="Workspace dan memori">
            <h4 className="text-[14px] font-extrabold">Workspace dan memori</h4>
            <p className="font-game mt-2 break-all text-[12.5px] font-semibold leading-relaxed text-[var(--gray-strong)]">
              {profileEmployee.workspace || "Workspace kantor bawaan"}
            </p>
            <p className="mt-1 text-[12.5px] font-semibold text-[var(--dim)]">
              {profileEmployee.memory.trim() ? "Karyawan ini punya memori tersimpan." : "Belum ada memori karyawan yang tersimpan."}
            </p>
          </section>
        </div>

        <button
          type="button"
          onClick={() => onEditEmployee(profileEmployee)}
          className="ui-button-black mt-6 min-h-12 rounded-full px-6 py-3 text-sm font-extrabold active:scale-95"
        >
          Edit karyawan
        </button>
      </div>
    </div>
  ) : null;

  // The clean thread (v0.3.14), from the owner's circled screenshot:
  // one header row, the messages, one composer row. Brain, connection,
  // and capabilities live in the profile the header opens; voice reply
  // and file limits live in the attachment menu; a task is one small
  // toggle beside the column, not half the screen. v0.3.15 fixes where
  // the bubbles sit, from his next screenshot: the message column is
  // the whole thread, never a centred measure, so an employee bubble
  // starts at the left edge and the owner's ends at the right, each
  // at most about two thirds to three quarters of the thread. Only
  // the small date and task lines stay in the middle.
  const authorName = (message: ChatMessage) =>
    message.authorType === "bos"
      ? playerName
      : message.authorType === "sistem"
        ? "Kantor"
        : employeeName(message.employeeId);
  const quoteExcerpt = (message: ChatMessage) =>
    (message.text ||
      message.attachmentIds
        .map((id) => chat.files.find((file) => file.id === id)?.name)
        .filter(Boolean)
        .join(", ") ||
      "Berkas terlampir").replace(/\s+/g, " ").trim();
  const runningJob = queue.find((job) => job.status === "dikerjakan");
  const queuedJob = queue.find((job) => job.status === "antrean");
  const headerStatus = active.employee
    ? shortChatStatus(
        displayChatStatus(chat, active.employee.id, activities[active.employee.id]),
        queue,
      )
    : runningJob
      ? `${employeeName(runningJob.employeeId)} lagi menjawab…`
      : queuedJob
        ? `${employeeName(queuedJob.employeeId)} antre menjawab`
        : `${active.group?.roomName ? `${active.group.roomName} · ` : ""}${active.memberIds.length} anggota`;
  const startReply = (message: ChatMessage) => {
    patchDraft({ replyToId: message.id });
    composerRef.current?.focus();
  };
  const clearLongPress = () => {
    if (longPressRef.current !== null) window.clearTimeout(longPressRef.current);
    longPressRef.current = null;
  };
  const longPressReply = (message: ChatMessage) => ({
    onPointerDown: (event: ReactPointerEvent) => {
      // Touch only: on a desktop the reply button does this job, and a
      // mouse held down is someone selecting text to copy.
      if (event.pointerType === "mouse") return;
      if ((event.target as HTMLElement).closest("button, a, audio, input, select, textarea")) return;
      clearLongPress();
      longPressRef.current = window.setTimeout(() => startReply(message), 500);
    },
    onPointerUp: clearLongPress,
    onPointerLeave: clearLongPress,
    onPointerCancel: clearLongPress,
    onContextMenu: (event: ReactMouseEvent) => {
      if (longPressRef.current !== null) event.preventDefault();
    },
  });
  const mentionMatch = mode === "pesan" && active.group
    ? text.match(/(?:^|\s)@([^\s@]*)$/)
    : null;
  const mentionQuery = mentionMatch?.[1]?.toLocaleLowerCase("id-ID") ?? "";
  const mentionOptions = mentionMatch
    ? [
        ...active.memberIds
          .map((id) => employeeName(id))
          .filter((name) => name.toLocaleLowerCase("id-ID").includes(mentionQuery)),
        ...("semua".includes(mentionQuery) ? ["semua"] : []),
      ]
    : [];

  const threadContent = editor ? (
          <ChatGroupEditor
            key={editor === "baru" ? "baru" : editor.id}
            initial={editor === "baru" ? null : editor}
            employees={employees}
            npcs={npcs}
            rooms={chat.rooms}
            onCancel={() => setEditor(null)}
            onSaved={(group) => {
              chooseConversation(group.id);
              onChanged();
              showToast(`Grup ${group.name} tersimpan.`);
            }}
            onDeleted={() => {
              if (editor !== "baru") forgetPin(editor.id);
              setEditor(null);
              setSelectedId(null);
              setProfileOpen(false);
              onChanged();
              showToast("Grup dan riwayat chatnya dihapus.");
            }}
          />
  ) : profileContent ? profileContent : (
    <>
            <header className="flex shrink-0 items-center gap-1 border-b border-[var(--border)] bg-white px-2 py-1.5 sm:px-3">
              <button
                type="button"
                onClick={() => {
                  setSelectedId(null);
                  setProfileOpen(false);
                }}
                aria-label="Kembali ke daftar percakapan"
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full active:scale-95 md:hidden"
              >
                <Icon d={ICONS.kembali} size={16} />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (active.employee) setProfileOpen(true);
                  else if (active.group) setEditor(active.group);
                }}
                aria-label={active.employee ? `Buka profil ${active.title}` : `Buka pengaturan grup ${active.title}`}
                title={active.employee ? `Profil ${active.title}` : `Pengaturan grup ${active.title}`}
                className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-[12px] px-1.5 py-1 text-left hover:bg-[var(--surface-soft)] active:scale-[0.99]"
              >
                {activeNpc ? (
                  <Avatar look={activeNpc.look} bg={avatarBg(activeNpc.id)} className="h-10 w-[34px] shrink-0 rounded-[12px]" />
                ) : (
                  <AvatarStack people={activeMemberNpcs} limit={3} className="shrink-0" compact />
                )}
                <span className="min-w-0 flex-1">
                  <span className="ui-wrap-text block text-[15.5px] font-extrabold tracking-[-0.02em]">{active.title}</span>
                  <span
                    className={`ui-one-line text-[11.5px] font-semibold ${runningJob ? "text-[var(--office-teal)]" : "text-[var(--dim)]"}`}
                    title={headerStatus}
                    role="status"
                  >
                    {headerStatus}
                  </span>
                </span>
              </button>
            </header>

            <div ref={scrollRef} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto bg-[var(--surface-soft)] px-3 py-4 sm:px-5" aria-label={`Riwayat ${active.title}`}>
              {!messages.length && (
                <div className="mx-auto max-w-sm py-10 text-center">
                  <p className="text-[18px] font-extrabold tracking-[-0.03em]">Mulai dari pesanmu.</p>
                  <p className="mt-2 text-[13px] font-semibold leading-snug text-[var(--dim)]">
                    {active.group
                      ? "Sebut @nama untuk jawaban wajib, atau tulis topiknya dan karyawan yang relevan boleh menyahut dalam batas grup."
                      : "Tanya langsung, lampirkan berkas, atau rekam voice note. Tombol tugas di samping kolom mengirimnya sebagai tugas beralat."}
                  </p>
                </div>
              )}
              <div className="flex w-full flex-col gap-1.5">
                {messages.map((message, index) => {
                  const own = message.authorType === "bos";
                  const system = message.authorType === "sistem";
                  const senderNpc = npcFor(message.employeeId);
                  const attachments = message.attachmentIds
                    .map((id) => chat.files.find((file) => file.id === id))
                    .filter((file): file is ChatFile => Boolean(file));
                  const quoted = message.replyToId
                    ? messages.find((candidate) => candidate.id === message.replyToId)
                    : undefined;
                  const previous = messages[index - 1];
                  const separator = !previous ||
                    chatDayKey(previous.createdAt) !== chatDayKey(message.createdAt)
                    ? (
                      <p className="mx-auto my-3 w-fit max-w-full rounded-full bg-white px-3 py-1 text-center text-[11px] font-extrabold text-[var(--dim)] ring-1 ring-[var(--border)]">
                        {chatDateLabel(message.createdAt)}
                      </p>
                    )
                    : null;
                  if (system) {
                    return (
                      <div key={message.id} className="contents">
                        {separator}
                        <p role="status" className="motion-rise mx-auto my-1 max-w-[92%] rounded-full bg-white px-3.5 py-1.5 text-center text-[11.5px] font-bold leading-snug text-[var(--gray-strong)] ring-1 ring-[var(--border)]">
                          {message.text} · {chatClock(message.createdAt)}
                        </p>
                      </div>
                    );
                  }
                  return (
                    <div key={message.id} className="contents">
                      {separator}
                      <article
                        className={`group motion-rise flex min-w-0 gap-2 ${own ? "justify-end" : "justify-start"}`}
                        {...longPressReply(message)}
                      >
                        {!own && active.group && senderNpc && (
                          <Avatar look={senderNpc.look} bg={avatarBg(senderNpc.id)} className="mt-0.5 h-9 w-[31px] shrink-0 rounded-[12px]" />
                        )}
                        <div className={`relative min-w-0 max-w-[75%] rounded-[16px] px-3.5 py-2.5 sm:max-w-[70%] xl:max-w-[65%] ${own ? "rounded-br-md bg-[var(--ink)] text-white" : "rounded-bl-md bg-white ring-1 ring-[var(--border)]"}`}>
                          <button
                            type="button"
                            onClick={() => startReply(message)}
                            aria-label={`Balas dengan kutipan pesan ${authorName(message)}`}
                            title="Balas dengan kutipan"
                            className={`pointer-events-none absolute top-0 z-10 grid h-11 w-11 place-items-center rounded-full bg-white text-[var(--gray-strong)] opacity-0 ring-1 ring-[var(--border)] active:scale-95 group-hover:pointer-events-auto group-hover:opacity-100 focus:pointer-events-auto focus:opacity-100 ${own ? "-left-11" : "-right-11"}`}
                          >
                            <Icon d={ICONS.balas} size={16} />
                          </button>
                          {!own && active.group && (
                            <p className="text-[11.5px] font-extrabold text-[var(--office-teal)]">
                              {employeeName(message.employeeId)}
                            </p>
                          )}
                          {quoted && (
                            <div className={`mb-1.5 rounded-[12px] px-2.5 py-1.5 ${own ? "bg-white/10" : "bg-[var(--surface-soft)]"}`}>
                              <p className={`text-[11px] font-extrabold ${own ? "text-[#8fd8c8]" : "text-[var(--office-teal)]"}`}>
                                {authorName(quoted)}
                              </p>
                              <p className={`line-clamp-2 text-[12px] leading-snug ${own ? "text-[#d7dcde]" : "text-[var(--gray-strong)]"}`}>
                                {quoteExcerpt(quoted)}
                              </p>
                            </div>
                          )}
                          {message.text && (
                            <p className="whitespace-pre-wrap break-words text-[14.5px] leading-relaxed">{message.text}</p>
                          )}
                        {attachments.map((file) => <ChatAttachment key={file.id} file={file} dark={own} />)}
                        {(message.voice || message.kind === "hasil-tugas" || message.transferToIds.length > 0) && (
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {message.voice && message.text && (
                              <button type="button" onClick={() => speak(message)} className="flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--ink)] px-3.5 py-2.5 text-[12px] font-extrabold text-white active:scale-95">
                                <Icon d={speakingId === message.id ? ICONS.berhenti : ICONS.putar} size={14} />
                                {speakingId === message.id ? "Berhenti" : "Putar suara perangkat"}
                              </button>
                            )}
                            {message.kind === "hasil-tugas" && (
                              <button type="button" onClick={onOpenTasks} className="min-h-11 rounded-full bg-[var(--chip)] px-3.5 py-2.5 text-[12px] font-extrabold text-[var(--ink)] active:scale-95">
                                Lihat papan tugas
                              </button>
                            )}
                            {message.transferToIds.map((id) => (
                              <button
                                key={id}
                                type="button"
                                disabled={transfer.isPending}
                                onClick={() => transfer.mutate({ messageId: message.id, employeeId: id })}
                                className="min-h-11 rounded-full bg-[var(--ink)] px-3.5 py-2.5 text-[12px] font-extrabold text-white active:scale-95 disabled:opacity-50"
                              >
                                Alihkan ke {employeeName(id)}
                              </button>
                            ))}
                          </div>
                        )}
                          <p className={`mt-1 flex items-center justify-end gap-1.5 text-[10.5px] font-semibold ${own ? "text-[#c9c9c9]" : "text-[var(--dim)]"}`}>
                            {message.kind === "tugas" && (
                              <span className="mr-auto inline-flex items-center gap-1 font-extrabold">
                                <Icon d={ICONS.tugas} size={12} />
                                Jadi tugas #{message.taskId}
                              </span>
                            )}
                            {message.kind === "hasil-tugas" && (
                              <span className="mr-auto font-extrabold">Hasil tugas #{message.taskId}</span>
                            )}
                            <span>{chatClock(message.createdAt)}</span>
                            <ChatTicks message={message} />
                          </p>
                        </div>
                      </article>
                    </div>
                  );
                })}
                {notice?.conversationId === active.id && (
                  <p role="status" className="motion-rise mx-auto my-1 max-w-[92%] rounded-full bg-white px-3.5 py-1.5 text-center text-[11.5px] font-bold leading-snug text-[var(--gray-strong)] ring-1 ring-[var(--border)]">
                    {notice.text}
                  </p>
                )}
                {queue.map((job) => (
                  <p key={job.id} role="status" className="motion-rise mt-1 flex w-fit max-w-[92%] items-center gap-2 rounded-[16px] rounded-bl-md bg-white px-3.5 py-2 text-[12px] font-bold text-[var(--gray-strong)] ring-1 ring-[var(--border)]">
                    <TypingDots className="shrink-0 text-[var(--dim)]" />
                    <span>
                      {employeeName(job.employeeId)} {job.status === "dikerjakan" ? "lagi menjawab" : "antre menjawab"}
                    </span>
                  </p>
                ))}
              </div>
            </div>

            <form
              className="relative shrink-0 border-t border-[var(--border)] bg-white px-2 pb-safe-offset-3 pt-2 sm:px-3 md:pb-3"
              onKeyDown={(event) => {
                if (event.key === "Escape" && attachOpen) {
                  event.stopPropagation();
                  setAttachOpen(false);
                }
              }}
              onSubmit={(event) => {
                event.preventDefault();
                if (!active.memberIds.length) {
                  setError("Grup ini belum punya anggota yang masih ada. Edit grup dan pilih anggota dulu.");
                  return;
                }
                if (!text.trim() && !files.length) {
                  setError("Tulis pesan, lampirkan berkas, atau rekam voice note dulu.");
                  return;
                }
                if (mode === "tugas" && !taskEmployeeId) {
                  setError("Pilih karyawan untuk tugas ini.");
                  return;
                }
                setError("");
                send.mutate({
                  conversationId: active.id,
                  text: text.trim(),
                  files,
                  mode,
                  taskEmployeeId,
                  voiceReply,
                  replyToId: quotedMessage?.id ?? null,
                });
              }}
            >
              {attachOpen && (
                <div
                  className="ui-shadow-card absolute bottom-full left-2 z-20 mb-2 w-[min(300px,calc(100%-16px))] rounded-[16px] bg-white p-2 ring-1 ring-[var(--border)]"
                  role="group"
                  aria-label="Lampiran dan balasan voice"
                >
                  <label className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[12px] px-3 py-2 text-[13px] font-extrabold hover:bg-[var(--surface-soft)] active:scale-[0.98] ${files.length >= 3 ? "pointer-events-none opacity-45" : ""}`}>
                    <Icon d={ICONS.lampiran} size={16} />
                    Berkas, gambar, atau audio
                    <input
                      type="file"
                      multiple
                      accept={CHAT_FILE_ACCEPT}
                      aria-label="Lampirkan gambar, dokumen, atau audio"
                      disabled={files.length >= 3}
                      onChange={(event) => {
                        addFiles([...(event.target.files ?? [])]);
                        event.target.value = "";
                        setAttachOpen(false);
                      }}
                      className="sr-only"
                    />
                  </label>
                  {mode === "pesan" && (
                    <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[12px] px-3 py-2 text-[13px] font-extrabold hover:bg-[var(--surface-soft)]">
                      <input
                        type="checkbox"
                        checked={voiceReply}
                        aria-label="Minta balasan voice"
                        onChange={(event) => patchDraft({ voiceReply: event.target.checked })}
                        className="h-5 w-5 accent-black"
                      />
                      Balasan voice
                    </label>
                  )}
                  <p className="px-3 py-2 text-[11.5px] font-semibold leading-snug text-[var(--dim)]">
                    Maksimal 3 berkas, 8 MB per berkas, 12 MB total. Dokumen diekstrak lokal.
                    {mode === "tugas" ? " Tugas boleh memakai alat, skill, dan MCP; kartu izin tetap berlaku." : ""}
                  </p>
                </div>
              )}
              {error && <p role="alert" className="mb-2 px-1 text-[13px] font-bold">{error}</p>}
              {recording && (
                <p role="status" className="mb-2 px-1 text-[12.5px] font-extrabold text-[var(--office-teal)]">
                  Merekam voice note… ketuk mikrofon untuk berhenti.
                </p>
              )}
              {quotedMessage && (
                <div className="mb-2 flex items-center gap-2 rounded-[12px] bg-[var(--surface-soft)] py-1.5 pl-3 pr-1.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-extrabold text-[var(--office-teal)]">
                      Membalas {authorName(quotedMessage)}
                    </p>
                    <p className="ui-one-line text-[12px] font-semibold text-[var(--gray-strong)]" title={quoteExcerpt(quotedMessage)}>
                      {quoteExcerpt(quotedMessage)}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Batalkan kutipan"
                    onClick={() => patchDraft({ replyToId: null })}
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-full active:scale-95"
                  >
                    <Icon d={ICONS.tutup} size={14} />
                  </button>
                </div>
              )}
              {mode === "tugas" && (
                <div className="mb-2 flex items-center gap-2 px-1">
                  <Icon d={ICONS.tugas} size={15} />
                  <label htmlFor="chat-task-employee" className="shrink-0 text-[12.5px] font-extrabold">Tugas untuk</label>
                  <select
                    id="chat-task-employee"
                    aria-label="Pelaksana tugas"
                    value={taskEmployeeId}
                    onChange={(event) => patchDraft({ taskEmployeeId: event.target.value })}
                    className="min-h-11 min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--surface-soft)] px-3.5 text-[13px] font-extrabold outline-none focus:ring-2 focus:ring-[var(--ink)] sm:max-w-56"
                  >
                    {active.memberIds.map((id) => <option key={id} value={id}>{employeeName(id)}</option>)}
                  </select>
                  <span className="hidden text-[11.5px] font-semibold text-[var(--dim)] sm:block">
                    alat + kartu izin berlaku
                  </span>
                  <button
                    type="button"
                    aria-label="Batalkan mode tugas"
                    onClick={() => patchDraft({ mode: "pesan" })}
                    className="ml-auto grid h-11 w-11 shrink-0 place-items-center rounded-full active:scale-95"
                  >
                    <Icon d={ICONS.tutup} size={14} />
                  </button>
                </div>
              )}
              {mentionOptions.length > 0 && (
                <div className="mb-2 flex min-w-0 flex-wrap gap-1 px-1" aria-label="Mention anggota grup">
                  {mentionOptions.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => {
                        setText((current) => current.replace(/@([^\s@]*)$/, `@${name} `));
                        composerRef.current?.focus();
                      }}
                      className="min-h-11 rounded-full bg-[var(--surface-soft)] px-3.5 py-2 text-[12px] font-extrabold active:scale-95"
                    >
                      @{name}
                    </button>
                  ))}
                </div>
              )}

              {files.length > 0 && (
                <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Berkas yang akan dikirim">
                  {files.map((file, index) => (
                    <li key={`${file.name}-${index}`} className="flex min-h-11 max-w-full items-center gap-2 rounded-full bg-[var(--surface-soft)] py-1.5 pl-3.5 pr-1.5 text-[12px] font-bold">
                      <span className="ui-one-line max-w-[220px]" title={`${file.name} · ${fileSize(file.size)}`}>{file.name} · {fileSize(file.size)}</span>
                      <button type="button" aria-label={`Batalkan berkas ${file.name}`} onClick={() => setFiles((current) => current.filter((_, candidate) => candidate !== index))} className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white active:scale-95">
                        <Icon d={ICONS.tutup} size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="flex items-end gap-1.5">
                <button
                  type="button"
                  aria-label="Lampiran"
                  title="Lampiran"
                  aria-expanded={attachOpen}
                  onClick={() => setAttachOpen((current) => !current)}
                  className={`grid h-11 w-11 shrink-0 place-items-center rounded-full active:scale-95 ${attachOpen ? "bg-[var(--chip)] text-[var(--ink)]" : "text-[var(--gray-strong)] hover:bg-[var(--surface-soft)]"}`}
                >
                  <Icon d={ICONS.lampiran} size={18} />
                </button>
                <button
                  type="button"
                  aria-pressed={mode === "tugas"}
                  aria-label={mode === "tugas" ? "Mode tugas menyala. Kembali ke pesan" : "Kirim sebagai tugas"}
                  title={mode === "tugas" ? "Mode tugas menyala" : "Kirim sebagai tugas"}
                  onClick={() => patchDraft({ mode: mode === "tugas" ? "pesan" : "tugas" })}
                  className={`grid h-11 w-11 shrink-0 place-items-center rounded-full active:scale-95 ${mode === "tugas" ? "bg-[var(--ink)] text-white" : "text-[var(--gray-strong)] hover:bg-[var(--surface-soft)]"}`}
                >
                  <Icon d={ICONS.tugas} size={18} />
                </button>
                <label htmlFor="chat-message" className="sr-only">
                  {mode === "tugas" ? "Brief tugas" : "Pesan"}
                </label>
                <textarea
                  ref={composerRef}
                  id="chat-message"
                  value={text}
                  maxLength={4000}
                  rows={1}
                  onChange={(event) => setText(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder={mode === "tugas"
                    ? "Tulis tugasnya"
                    : active.group
                      ? "Tulis pesan · @nama"
                      : "Tulis pesan"}
                  className="max-h-[132px] min-h-11 min-w-0 flex-1 resize-none overflow-y-auto rounded-[22px] border border-[var(--border)] bg-[var(--surface-soft)] px-4 py-2.5 text-[15px] font-semibold leading-snug outline-none placeholder:text-[var(--dim)] focus:border-[var(--ink)] focus:ring-2 focus:ring-[var(--ink)]"
                />
                <button
                  type="button"
                  disabled={files.length >= 3 && !recording}
                  onClick={() => void toggleRecording()}
                  aria-pressed={recording}
                  aria-label={recording ? "Berhenti rekam" : "Voice note"}
                  title={recording ? "Berhenti rekam" : "Voice note"}
                  className={`grid h-11 w-11 shrink-0 place-items-center rounded-full active:scale-95 disabled:opacity-45 ${recording ? "bg-[var(--ink)] text-white" : "text-[var(--gray-strong)] hover:bg-[var(--surface-soft)]"}`}
                >
                  <Icon d={recording ? ICONS.berhenti : ICONS.mikrofon} size={18} />
                </button>
                <button
                  type="submit"
                  disabled={send.isPending || recording || (!text.trim() && !files.length)}
                  aria-label={send.isPending ? "Mengirim…" : mode === "tugas" ? "Kirim tugas" : "Kirim pesan"}
                  title={mode === "tugas" ? "Kirim tugas" : "Kirim pesan"}
                  className="ui-button-black grid h-11 w-11 shrink-0 place-items-center rounded-full active:scale-95 disabled:opacity-40"
                >
                  <Icon d={ICONS.kirim} size={17} />
                </button>
              </div>
            </form>
    </>
  );
  const phoneSurface = chatPhoneSurface({
    selectedId,
    editorOpen: Boolean(editor),
    profileOpen,
  });

  return {
    sidebar,
    openConversation: chooseConversation,
    main: (
      <section className="ui-chat-shell min-h-0 flex-1 overflow-hidden bg-white" aria-label="Chat dan grup">
        <div className={`${phoneSurface === "daftar" ? "flex" : "hidden"} h-full min-h-0 flex-col px-3 pb-safe-offset-3 pt-3 md:hidden`}>
          {listContent(true)}
        </div>
        <div className={`${phoneSurface === "utas" ? "flex" : "hidden"} h-full min-h-0 min-w-0 flex-col md:flex`}>
          {threadContent}
        </div>
      </section>
    ),
  };
}

function ChatSettingsPanel({
  initial,
  onChanged,
  showToast,
}: {
  initial: ChatSettings;
  onChanged: () => void;
  showToast: (message: string) => void;
}) {
  const [settings, setSettings] = useState<ChatSettings>(initial);
  const [error, setError] = useState("");
  const [permission, setPermission] = useState(() =>
    "Notification" in window ? Notification.permission : "unsupported",
  );
  const save = useMutation({
    mutationFn: () => api.saveChatSettings(settings),
    onSuccess: () => {
      onChanged();
      showToast("Pengaturan chat dan notifikasi tersimpan.");
    },
    onError: (e) => setError(errorMessage(e, "Pengaturan chat gagal disimpan. Coba lagi ya.")),
  });
  const rows: Array<{
    id: keyof ChatSettings["browser"];
    label: string;
    note: string;
  }> = [
    { id: "messages", label: "Pesan baru", note: "Jawaban karyawan dan kabar chat yang belum dibaca." },
    { id: "tasks", label: "Tugas selesai atau gagal", note: "Hasil tugas akar, termasuk tugas dari chat." },
    { id: "approvals", label: "Kartu izin menunggu", note: "Alat yang berhenti sampai kamu menjawab kartunya." },
  ];

  return (
    <form
      className="ui-card p-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (/\s/.test(settings.transcriptionCommand.trim())) {
          setError("Perintah transkripsi harus satu executable tanpa argumen. Berkas audio dikirim sebagai argumen pertama.");
          return;
        }
        setError("");
        save.mutate();
      }}
    >
      <h3 className="text-[20px] font-extrabold tracking-[-0.03em]">Notifikasi browser dan HP</h3>
      <p className="mt-1 text-[13px] font-semibold leading-snug text-[var(--dim)]">
        Tanda belum dibaca di kantor selalu ada. Notifikasi perangkat hanya muncul kalau jenisnya menyala dan browser ini sudah memberi izin.
      </p>
      <div className="mt-4 divide-y divide-[var(--border)] border-y border-[var(--border)]">
        {rows.map((row) => (
          <label key={row.id} className="flex min-h-16 cursor-pointer items-center justify-between gap-4 py-3">
            <span>
              <span className="block text-[14px] font-extrabold">{row.label}</span>
              <span className="mt-0.5 block text-[12px] font-semibold leading-snug text-[var(--dim)]">{row.note}</span>
            </span>
            <input
              type="checkbox"
              checked={settings.browser[row.id]}
              aria-label={`Notifikasi browser ${row.label.toLowerCase()}`}
              onChange={(event) => setSettings((current) => ({
                ...current,
                browser: { ...current.browser, [row.id]: event.target.checked },
              }))}
              className="h-6 w-6 shrink-0 accent-black"
            />
          </label>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={permission === "unsupported" || permission === "granted"}
          onClick={() => {
            if (!("Notification" in window)) return;
            void Notification.requestPermission().then(setPermission);
          }}
          className="ui-button-outline min-h-11 rounded-full px-4 py-2.5 text-[13px] font-extrabold active:scale-95 disabled:opacity-45"
        >
          {permission === "granted" ? "Izin browser sudah diberikan" : "Minta izin browser"}
        </button>
        <p className="text-[12.5px] font-semibold text-[var(--dim)]" role="status">
          {permission === "unsupported"
            ? "Browser ini tidak menyediakan notifikasi perangkat."
            : permission === "denied"
              ? "Izin ditolak di browser ini. Ubah dari pengaturan situs kalau mau dinyalakan."
              : permission === "granted"
                ? "Perangkat ini boleh menampilkan notifikasi nexoffice."
                : "Izin perangkat belum diminta."}
        </p>
      </div>

      <h3 className="mt-7 text-[20px] font-extrabold tracking-[-0.03em]">Transkripsi voice note lokal</h3>
      <p className="mt-1 text-[13px] font-semibold leading-snug text-[var(--dim)]">
        Audio tidak dikirim ke layanan transkripsi cloud. Isi satu executable lokal pilihanmu. Mexoffice memanggilnya dengan path audio sebagai argumen pertama dan membaca transkrip dari stdout.
      </p>
      <label htmlFor="chat-transcription-command" className="mt-4 block text-[13px] font-extrabold">
        Perintah transkripsi lokal <span className="font-semibold text-[var(--dim)]">(boleh kosong)</span>
      </label>
      <input
        id="chat-transcription-command"
        value={settings.transcriptionCommand}
        maxLength={500}
        onChange={(event) => setSettings((current) => ({
          ...current,
          transcriptionCommand: event.target.value,
        }))}
        placeholder="/path/ke/transcribe-lokal"
        className={`${INPUT_CLASS} font-game mt-1.5`}
      />
      <p className="mt-1.5 text-[12px] font-semibold leading-snug text-[var(--dim)]">
        Kalau kosong, voice note tetap tersimpan dan bisa diputar, tetapi karyawan tidak dibangunkan dari audio tanpa teks.
      </p>
      {error && <p role="alert" className="mt-3 text-sm font-bold">{error}</p>}
      <button type="submit" disabled={save.isPending} className="ui-button-black mt-5 min-h-12 w-full rounded-full px-5 py-3 text-sm font-extrabold active:scale-[0.98] disabled:opacity-50">
        {save.isPending ? "Menyimpan…" : "Simpan pengaturan chat"}
      </button>
    </form>
  );
}

function VisualSettingsPanel({
  value,
  onChange,
  motion,
  onMotionChange,
  systemReduced,
}: {
  value: VisualQuality;
  onChange: (next: VisualQuality) => void;
  motion: MotionPreference;
  onMotionChange: (next: MotionPreference) => void;
  /** The operating system asked for less motion; it always wins. */
  systemReduced: boolean;
}) {
  const motionOptions: Array<{ id: MotionPreference; label: string; note: string }> = [
    {
      id: "hidup",
      label: "Hidup",
      note: "Panel meluncur masuk dan keluar, kartu tugas dan izin muncul dengan gerakan lembut, karyawan yang mengetik dan bekerja kelihatan, gelembung bicara muncul halus, dan mode bersih memudar. Animasinya hanya menggeser dan memudarkan lapisan UI — kantor di bawahnya tidak digambar ulang.",
    },
    {
      id: "dikurangi",
      label: "Dikurangi",
      note: "Tanpa animasi UI sama sekali: panel, kartu, dan mode bersih berganti seketika, indikator diam, gelembung bicara berdiri tenang. Kantormu sendiri tetap hidup seperti biasa.",
    },
  ];
  const options: Array<{ id: VisualQuality; label: string; note: string }> = [
    {
      id: "otomatis",
      label: "Otomatis",
      note: "Bawaan yang aman untuk laptop lemah. Kantor dan interior 360° maksimal 30 FPS, resolusi canvas dibatasi lalu turun sendiri kalau frame lambat, dan kantor yang diam hanya digambar 5 kali per detik.",
    },
    {
      id: "ringan",
      label: "Ringan",
      note: "Maksimal 20 FPS, resolusi canvas tidak melebihi ukuran layar CSS, dan lapisan gambar statis lebih kecil. Pilih ini kalau laptop terasa berat, panas, atau layarnya pernah berkedip.",
    },
    {
      id: "tajam",
      label: "Tajam",
      note: "Maksimal 60 FPS, resolusi sampai dua kali, dan antialias di interior 360°. Untuk komputer dengan GPU kuat; batas total piksel tetap berlaku.",
    },
  ];
  return (
    <div>
      <h3 className="text-[17px] font-extrabold text-[var(--text)]">Animasi UI</h3>
      <p className="mt-1 text-sm leading-snug text-[var(--dim)]">
        Tersimpan lokal di browser ini, dan berlaku seketika di seluruh kantor.
        {systemReduced
          ? " Komputer atau HP-mu sendiri sedang meminta gerak dikurangi, jadi animasi tetap mati apa pun pilihan di sini sampai pengaturan sistem itu diubah."
          : " Kalau komputer atau HP-mu meminta gerak dikurangi, permintaan sistem itu selalu menang."}
      </p>
      <div className="mt-3 grid gap-2" role="group" aria-label="Animasi UI">
        {motionOptions.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-label={`Animasi UI ${option.label}`}
            aria-pressed={motion === option.id}
            onClick={() => onMotionChange(option.id)}
            className={`rounded-[20px] border-2 px-5 py-4 text-left active:scale-[0.99] ${
              motion === option.id
                ? "ui-shadow-soft border-[var(--ink)] bg-white"
                : "border-transparent bg-[var(--chip)]"
            }`}
          >
            <span className="flex items-center gap-2 text-[15px] font-bold text-[var(--text)]">
              {option.label}
              {motion === option.id && (
                <span className="ui-pill ui-pill-black motion-pop ml-auto">dipakai</span>
              )}
            </span>
            <span className="mt-1 block text-[13px] font-semibold leading-snug text-[var(--dim)]">
              {option.note}
            </span>
          </button>
        ))}
      </div>

      <h3 className="mt-7 text-[17px] font-extrabold text-[var(--text)]">Kualitas visual kantor</h3>
      <p className="mt-1 text-sm leading-snug text-[var(--dim)]">
        Pilihan ini tersimpan lokal di browser ini. Di semua mode, loop kantor berhenti saat tab
        tidak terlihat atau panel besar terbuka, dan interior 360° hanya dibuat saat kamu masuk
        ruangan lalu dibuang saat keluar.
      </p>
      <div className="mt-4 grid gap-2" role="group" aria-label="Mode kualitas visual">
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-label={`Kualitas visual ${option.label}`}
            aria-pressed={value === option.id}
            onClick={() => onChange(option.id)}
            className={`rounded-[20px] border-2 px-5 py-4 text-left active:scale-[0.99] ${
              value === option.id
                ? "border-[var(--ink)] bg-white ui-shadow-soft"
                : "border-transparent bg-[var(--chip)]"
            }`}
          >
            <span className="flex items-center gap-2 text-[15px] font-bold text-[var(--text)]">
              {option.label}
              {option.id === "otomatis" && (
                <span className="ui-pill ui-pill-black">
                  bawaan aman
                </span>
              )}
              {value === option.id && <span className="ui-pill ui-pill-black motion-pop ml-auto">dipakai</span>}
            </span>
            <span className="mt-1 block text-[13px] font-semibold leading-snug text-[var(--dim)]">
              {option.note}
            </span>
          </button>
        ))}
      </div>
      <section aria-label="Kalau layar berkedip" className="ui-card-outline mt-4 p-5">
        <h3 className="text-[17px] font-extrabold text-[var(--text)]">Kalau seluruh layar berkedip</h3>
        <p className="mt-1 text-[13px] leading-snug text-[var(--dim)]">
          Pilih <strong className="text-[var(--text)]">Ringan</strong>, tutup tab nexoffice, lalu
          restart browser atau laptopnya. Perbarui driver GPU dan browser juga. Kalau layar tetap
          berkedip tanpa nexoffice dibuka, penyebabnya kemungkinan driver atau hardware laptop,
          bukan kantornya.
        </p>
      </section>
    </div>
  );
}

/**
 * Tahap 3: inside one room. The 3D scene is built when this mounts and
 * thrown away when it leaves, so the isometric office underneath stays
 * exactly as light as it was. Drag turns a full circle, pinch or scroll
 * zooms, and the buttons do the same for anyone who would rather tap.
 */
function RoomInteriorView({
  roomId,
  leaving = false,
  zone,
  clock,
  phase,
  getState,
  officeName,
  playerName,
  notes,
  worship,
  prayerCity,
  now,
  deskNames,
  visualQuality,
  onExit,
}: {
  roomId: InteriorRoomId;
  /** Playing its one short fade out; the scene is thrown away right after. */
  leaving?: boolean;
  zone: RoomZone;
  clock: string;
  phase: string;
  getState: () => ReturnType<OfficeGame["interiorState"]> | null;
  officeName: string;
  playerName: string;
  notes: Note[];
  worship: WorshipKind;
  prayerCity: PrayerCityId;
  now: Date;
  /** Hired employee names by neutral workstation index. */
  deskNames: string[];
  visualQuality: VisualQuality;
  onExit: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<RoomInterior | null>(null);
  const stateRef = useRef(getState);
  stateRef.current = getState;
  const [people, setPeople] = useState<InteriorHudPerson[]>(() =>
    (getState()?.people ?? [])
      .filter((person) =>
        person.x >= zone.focus.x - 2 && person.x <= zone.focus.x + zone.focus.w + 2 &&
        person.y >= zone.focus.y - 2 && person.y <= zone.focus.y + zone.focus.h + 2)
      .slice(0, 9)
      .map((person) => ({
        id: person.id,
        name: person.name,
        activity: person.activity,
        isPlayer: person.isPlayer,
      })),
  );
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let engine: RoomInterior | null = null;
    let cancelled = false;
    // The 360 chunk and both sprite sheets, only now that somebody is
    // really walking in. Leaving before they land cancels the build.
    void Promise.all([loadRoom3d(), prepareCharacterSprites()])
      .then(([{ RoomInterior: Engine }]) => {
        if (cancelled) return;
        try {
          engine = new Engine(canvas, roomId, () => stateRef.current(), setPeople, {
            officeName,
            playerName,
            notes: notes.map((note) => ({ text: note.text, color: note.color })),
            deskNames,
            worship,
            prayerCity,
            now,
          }, visualQuality);
          engineRef.current = engine;
        } catch {
          setFailed(true);
        }
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
        setLoading(false);
      });
    return () => {
      cancelled = true;
      engine?.destroy();
      engineRef.current = null;
    };
    // The room is built once, as it stands when the owner walks in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === "escape") {
        e.preventDefault();
        onExit();
      } else if (key === "arrowright") engineRef.current?.rotateBy(30);
      else if (key === "arrowleft") engineRef.current?.rotateBy(-30);
      else if (key === "arrowup" || key === "+" || key === "=") engineRef.current?.zoomBy(0.82);
      else if (key === "arrowdown" || key === "-") engineRef.current?.zoomBy(1.22);
      else if (key === "0") engineRef.current?.resetView();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onExit]);

  const control = (
    labelText: string,
    icon: string,
    run: () => void,
    wide = false,
  ) => (
    <button
      type="button"
      aria-label={labelText}
      onClick={run}
      className={`flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--chip)] px-3.5 py-2.5 text-[12.5px] font-extrabold text-[var(--ink)] hover:bg-[#e2e2e2] active:scale-95 ${wide ? "" : "min-w-11"}`}
    >
      <Icon d={icon} size={16} />
      {wide && <span className="hidden sm:inline">{labelText}</span>}
    </button>
  );

  return (
    <div
      className={`${leaving ? "interior-out pointer-events-none" : "interior-in"} absolute inset-0 z-50 bg-[var(--ink)]`}
      role="dialog"
      aria-modal={true}
      aria-label={`Di dalam ${zone.name}`}
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 block h-full w-full touch-none"
        role="img"
        aria-label={`Interior 3D ${zone.name}. Geser untuk memutar kamera 360 derajat, cubit atau scroll untuk zoom. Tombol Keluar atau Esc kembali ke kantor.`}
      />

      <header className="chrome-top-in pointer-events-none absolute inset-x-0 top-[68px] z-10 flex items-start gap-2 px-3 sm:px-4">
        <div className="ui-shadow-card min-w-0 rounded-[24px] bg-white px-4 py-3 text-[var(--ink)]">
          <p className="flex items-center gap-2 text-[18px] font-extrabold leading-tight tracking-[-0.03em]">
            {zone.name}
            <span className="ui-pill ui-pill-black">360°</span>
          </p>
          <p className="mt-0.5 text-xs font-semibold leading-tight text-[var(--dim)]">
            <span className="font-game">{clock}</span> · {phase} ·{" "}
            {people.length ? `${people.length} orang di dalam` : "lagi kosong"}
          </p>
        </div>
        <div className="flex-1" />
        <button
          type="button"
          onClick={onExit}
          className="ui-button-black ui-shadow-card pointer-events-auto flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-4 py-2.5 text-sm font-extrabold active:scale-95"
        >
          <Icon d={ICONS.kembali} size={16} />
          Keluar
        </button>
      </header>

      {loading && !failed && (
        <div className="absolute inset-0 grid place-items-center px-6" role="status">
          <p className="ui-shadow-card rounded-full bg-white px-5 py-2.5 text-sm font-extrabold text-[var(--ink)]">
            Menyiapkan {zone.name}…
          </p>
        </div>
      )}

      {failed && (
        <div className="absolute inset-0 grid place-items-center px-6">
          <div className="sheet-up ui-card ui-shadow-card max-w-sm p-7 text-center">
            <p className="text-[20px] font-extrabold leading-tight tracking-[-0.03em]">Ruangan 3D-nya belum bisa dibuka di perangkat ini.</p>
            <p className="mt-2 text-sm font-semibold leading-relaxed text-[var(--dim)]">
              Kantormu tetap aman dan jalan seperti biasa. Coba lagi dari HP atau browser lain ya.
            </p>
            <button
              type="button"
              onClick={onExit}
              className="ui-button-black mt-5 min-h-11 rounded-full px-5 py-2.5 text-sm font-extrabold active:scale-95"
            >
              Kembali ke kantor
            </button>
          </div>
        </div>
      )}

      {!failed && (
        <div className="chrome-bottom-in ui-shadow-card absolute inset-x-3 bottom-3 z-10 mx-auto max-w-2xl rounded-[24px] bg-white px-3.5 py-3 text-[var(--ink)] sm:bottom-4">
          <p className="ui-wrap-text px-1 text-[12.5px] font-semibold text-[var(--dim)]" role="status">
            {people.length ? (
              <>
                <span className="font-extrabold text-[var(--ink)]">
                  {people.map((person) => person.name).join(" · ")}
                </span>
                {" — "}
                {people[0]?.activity}
              </>
            ) : (
              "Lagi kosong — belum ada orang di sini."
            )}
          </p>
          <div className="mt-1.5 flex items-center gap-1.5">
            {control("Putar ke kiri", ICONS.putarKiri, () => engineRef.current?.rotateBy(-45), true)}
            {control("Putar ke kanan", ICONS.putarKanan, () => engineRef.current?.rotateBy(45), true)}
            {control("Zoom masuk", ICONS.zoom, () => engineRef.current?.zoomBy(0.78))}
            {control("Zoom keluar", ICONS.zoomKeluar, () => engineRef.current?.zoomBy(1.28))}
            {control("Atur ulang tampilan", ICONS.aturUlang, () => engineRef.current?.resetView())}
            <p className="ui-wrap-text flex-1 pl-1 text-right text-[11.5px] font-semibold text-[var(--dim)]">
              Geser · cubit
            </p>
          </div>
        </div>
      )}

    </div>
  );
}


/**
 * The zoomed room's card: what it is, its clearly labelled example
 * dashboard, and — always live — who is really inside it
 * and what they are doing.
 */
function RoomInfoPanel({
  zone,
  leaving = false,
  people,
  profile,
  runningIds,
  notesCount,
  now,
  employees,
  onBack,
  onWalk,
  onEnter,
}: {
  zone: RoomZone;
  leaving?: boolean;
  people: Array<{ id: string; activity: string }>;
  profile: OfficeProfile;
  runningIds: Set<string>;
  notesCount: number;
  /** The office clock on screen, debug hour included. */
  now: Date;
  employees: NpcDef[];
  onBack: () => void;
  onWalk: () => void;
  /** Into the 360 interior — every room has one, and this is the door. */
  onEnter: () => void;
}) {
  const status =
    zone.id === "atrium"
      ? [...zone.status, { label: "Papan catatan", value: notesCount ? `${notesCount} catatan` : "Kosong" }]
      : zone.status;
  const prayer = zone.id === "ibadah" && profile.worship === "masjid"
    ? prayerState(profile.prayerCity, now)
    : null;
  return (
    <section
      aria-label={`Info ${zone.name}`}
      className={`${leaving ? "sheet-down pointer-events-none" : "sheet-up"} ui-shadow-card absolute inset-x-3 bottom-3 z-30 max-h-[48dvh] overflow-y-auto rounded-[24px] bg-white p-5 text-[var(--ink)] md:inset-x-auto md:bottom-auto md:right-4 md:top-[68px] md:max-h-[calc(100%-84px)] md:w-[348px]`}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="ui-wrap-text text-[24px] font-extrabold tracking-[-0.04em]">{zone.name}</h2>
          <p className="mt-2 text-[13px] font-semibold leading-snug text-[var(--dim)]">{zone.desc}</p>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-[var(--chip)] px-4 py-2.5 text-[13px] font-extrabold text-[var(--ink)] active:scale-95"
        >
          <Icon d={ICONS.kembali} size={15} />
          Kembali
        </button>
      </div>

      <button
        type="button"
        onClick={onEnter}
        aria-label={`Masuk ke ${zone.name}`}
        className="ui-button-black mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-4 py-3 text-[14.5px] font-extrabold active:scale-95"
      >
        <Icon d={ICONS.masuk} size={17} />
        Masuk ke dalam · kamera 360°
      </button>

      {prayer && (
        <section aria-label={`Jadwal sholat ${prayer.city.name} hari ini`} className="ui-card-black mt-4 p-4">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h3 className="text-[13px] font-bold text-white">Jadwal sholat hari ini</h3>
            <p className="text-[11.5px] font-semibold text-[#bdbdbd]">{prayer.city.name} · {prayer.city.zone}</p>
          </div>
          <p className="mt-1 text-[12.5px] font-semibold text-white">
            {prayer.justEntered && prayer.current
              ? `Waktu ${prayer.current.name} baru masuk. Yang mau sholat jalan sendiri ke masjid.`
              : `Berikutnya ${prayer.next.name} pukul ${formatMinutes(prayer.next.minutes)}.`}
          </p>
          <ul className="mt-2 grid gap-1">
            {prayer.times.map((time) => {
              const isNext = time.name === prayer.next.name && time.minutes === prayer.next.minutes;
              const isCurrent = prayer.current?.name === time.name;
              return (
                <li
                  key={time.name}
                  className={`flex items-center gap-2 rounded-xl px-2.5 py-1.5 ${isNext ? "bg-white/10" : "bg-white/5"}`}
                >
                  <span className={`h-2 w-2 shrink-0 rounded-full ${isCurrent ? "bg-white" : "bg-white/20"}`} />
                  <span className="min-w-0 flex-1 text-[13px] font-bold">{time.name}</span>
                  {isCurrent && <span className="text-[10.5px] font-bold text-[#bdbdbd]">terakhir masuk</span>}
                  {isNext && <span className="ui-pill ui-pill-white">berikutnya</span>}
                  <span className="font-game text-[14px] font-extrabold text-white">{formatMinutes(time.minutes)}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-[11px] leading-snug text-[#9a9a9a]">
            Perhitungan astronomis dari koordinat pusat {prayer.city.name}; bisa berbeda beberapa menit dari jadwal resmi setempat. Kota bisa diganti di Karakterku.
          </p>
        </section>
      )}

      <div className="mt-3.5 flex items-center gap-2">
        <h3 className="text-[15px] font-extrabold">Status ruangan</h3>
        <span className="ui-pill ui-pill-soft">data contoh</span>
      </div>
      <dl className="ui-card-black mt-2 flex flex-wrap gap-x-4 gap-y-3 p-4">
        {status.map((row) => (
          <div key={row.label} className="min-w-[86px] flex-1">
            <dt className="text-[10.5px] font-extrabold text-[#9a9a9a]">{row.label}</dt>
            <dd className="mt-1 flex items-center gap-1.5 text-[13px] font-extrabold leading-tight text-white">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-white" />
              {row.value}
            </dd>
          </div>
        ))}
      </dl>

      <h3 className="mt-4 text-[15px] font-extrabold">
        Di dalam sekarang
        <span className="ui-pill ui-pill-black ml-2 align-middle">{people.length}</span>
      </h3>
      {people.length === 0 ? (
        <p className="mt-1.5 text-[13px] font-semibold text-[var(--dim)]">Lagi kosong. Jalan ke sini kalau mau mampir.</p>
      ) : (
        <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto pr-1 md:max-h-64">
          {people.map((person) => {
            const npc = employees.find((n) => n.id === person.id);
            return (
              <li key={person.id} className="ui-inner-card flex items-center gap-3 px-3 py-2">
                <Avatar
                  look={npc?.look ?? profile}
                  bg={avatarBg(person.id)}
                  className="h-12 w-10 shrink-0 rounded-[16px]"
                />
                <div className="min-w-0 flex-1">
                  <p className="ui-wrap-text text-[13.5px] font-bold">
                    {npc?.name ?? profile.displayName}{" "}
                    <span className="text-[11px] font-bold text-[var(--dim)]">{npc?.role ?? "kamu"}</span>{" "}
                    {runningIds.has(person.id) && (
                      <span className="ui-pill ui-pill-black">lagi ngerjain tugas</span>
                    )}
                  </p>
                  <p className="ui-wrap-text text-[12px] font-semibold text-[var(--dim)]">{person.activity}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3.5 flex items-center gap-2.5">
        <button
          type="button"
          onClick={onWalk}
          className="ui-button-black flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-4 py-2.5 text-[13px] font-extrabold active:scale-95"
        >
          <Icon d={ICONS.pin} size={15} />
          Jalan ke sini
        </button>
        <p className="text-[11.5px] font-semibold leading-snug text-[var(--dim)]">
          Ketuk lantai buat jalan ke titik itu. Buat pindah zoom, ketuk ruangan lain 3 kali cepat berturut-turut. Esc juga kembali.
        </p>
      </div>
    </section>
  );
}

/**
 * Where a panel lives (the owner's split, owned by panelSurface in
 * uiState.mjs). Tim, Delegasi, Alat, and Pengaturan, and Tim's
 * employee editor, replace the office area as one opaque full page:
 * no scrim, no office peeking around it, the canvas paused underneath
 * instead of unmounted, and a labelled Kantor button (plus the
 * navigation and Esc) leading back. Tugas, Rapat, and Papan float as
 * a card over the office, which keeps living behind them undimmed on
 * a wide screen. A meeting is exactly when the owner wants to watch
 * the employees. On a phone a floating card leaves a strip of office
 * above it and the bottom bar below it; a page takes the whole office
 * area between the top bar and that bar. Closing is never a puzzle
 * either way.
 */
function Sheet({
  panelId,
  title,
  onClose,
  wide = false,
  children,
}: {
  panelId: PanelId;
  title: string;
  onClose: () => void;
  wide?: boolean;
  children: ReactNode;
}) {
  const { panelLeaving } = useContext(MotionShellContext);
  if (panelSurface(panelId) === "halaman") {
    const width = wide ? "max-w-[1180px]" : "max-w-[880px]";
    return (
      <div className="absolute inset-0 z-40" role="region" aria-label={title}>
        <div className={`${panelLeaving ? "page-out pointer-events-none" : "page-in"} ui-page absolute inset-0 flex flex-col overflow-hidden`}>
          <div className={`mx-auto flex w-full ${width} shrink-0 items-center justify-between gap-3 px-5 pb-3 pt-[76px] sm:px-8 sm:pt-[84px]`}>
            <h2 className="ui-wrap-text text-[32px] font-extrabold tracking-[-0.045em] text-[var(--ink)] sm:text-[36px]">{title}</h2>
            <button type="button" aria-label={`Kembali ke kantor dari ${title.toLowerCase()}`} onClick={onClose} className="ui-button-black flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-4 py-2.5 text-[13.5px] font-extrabold active:scale-95">
              <Icon d={ICONS.kembali} size={15} />
              Kantor
            </button>
          </div>
          <div className={`panel-content-in min-h-0 flex-1 ${wide ? "overflow-hidden" : "overflow-y-auto"}`}>
            <div className={`mx-auto w-full ${width} px-4 pt-2 sm:px-8 ${wide ? "h-full pb-4" : "pb-safe-offset-6"}`}>{children}</div>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="absolute inset-0 z-40" role="dialog" aria-label={title}>
      <button type="button" aria-label="Tutup panel" onClick={onClose} className={`${panelLeaving ? "scrim-out pointer-events-none" : "scrim-in"} absolute inset-0 cursor-default bg-black/10 sm:bg-transparent`} />
      <div className={`${panelLeaving ? "panel-out pointer-events-none" : "panel-in"} ui-panel absolute inset-x-2 bottom-2 top-[68px] flex flex-col overflow-hidden sm:inset-x-auto sm:bottom-3 sm:right-3 sm:top-[68px] sm:w-[min(540px,calc(100%-24px))]`}>
        <div className="flex shrink-0 items-center justify-between gap-3 px-5 pb-3 pt-5 sm:px-6 sm:pt-6">
          <h2 className="ui-wrap-text text-[26px] font-extrabold tracking-[-0.045em] text-[var(--ink)]">{title}</h2>
          <button type="button" aria-label={`Tutup ${title.toLowerCase()}`} onClick={onClose} className="ui-button-black flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-4 py-2.5 text-[13.5px] font-extrabold active:scale-95">
            <Icon d={ICONS.tutup} size={15} />
            Tutup
          </button>
        </div>
        <div className="panel-content-in min-h-0 flex-1 overflow-y-auto px-4 pb-safe-offset-5 pt-2 sm:px-5">{children}</div>
        <div className="shrink-0 bg-[var(--panel)] p-3 pb-safe-offset-3 sm:hidden">
          <button type="button" aria-label={`Tutup panel ${title.toLowerCase()}`} onClick={onClose} className="ui-button-black flex min-h-[54px] w-full items-center justify-center gap-2 rounded-full px-4 py-3 text-[15px] font-extrabold active:scale-[0.98]">
            <Icon d={ICONS.tutup} size={16} />
            Tutup panel
          </button>
        </div>
      </div>
    </div>
  );
}

function taskTime(iso: string) {
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  }).format(new Date(iso));
}

/**
 * The permission card. An employee who wants to use a tool stops here and
 * waits: the exact action is on the card, and nothing runs until the
 * owner answers. Critical actions land here in every permission mode.
 */
function ApprovalCards({
  approvals,
  onChanged,
}: {
  approvals: Approval[];
  onChanged: () => void;
}) {
  const [error, setError] = useState("");
  const answer = useMutation({
    mutationFn: (vars: { id: string; approved: boolean }) =>
      api.answerApproval(vars.id, vars.approved),
    onSuccess: () => {
      setError("");
      onChanged();
    },
    onError: (e) => setError(errorMessage(e, "Jawaban izin gagal dikirim. Coba lagi ya.")),
  });
  const { reduced } = useContext(MotionShellContext);
  // Answered, the card leaves the way it arrived; the next card in the
  // queue, if any, arrives as itself. It stays above everything either way.
  const presence = usePresence(approvals[0] ?? null, reduced);
  const card = presence.value;
  if (!card) return null;
  const critical = card.level === "kritis";
  return (
    <div className="approval-layer absolute inset-x-3 bottom-3 z-[80] mx-auto max-w-xl">
      <section
        key={card.id}
        role="alertdialog"
        aria-label={`Kartu izin: ${card.employeeName} mau ${card.title.toLowerCase()}`}
        className={`${presence.leaving ? "sheet-down pointer-events-none" : "approval-in"} ui-shadow-card rounded-[24px] bg-[var(--ink)] p-5 text-white ${
          critical ? "border-4 border-white" : "border border-white/20"
        }`}
      >
        <p className="flex flex-wrap items-center gap-2">
          <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wide ${critical ? "bg-white text-[var(--ink)]" : "bg-white/12 text-white"}`}>
            <span className={`status-pulse h-2 w-2 shrink-0 rounded-full ${critical ? "bg-[var(--ink)]" : "bg-white"}`} aria-hidden="true" />
            {critical ? "Tugas berbahaya — selalu minta izin" : "Minta izin alat"}
          </span>
          {approvals.length > 1 && (
            <span className="ui-pill bg-white/12 text-white">
              +{approvals.length - 1} kartu lagi menunggu
            </span>
          )}
        </p>
        <h2 className="mt-3 text-[20px] font-extrabold leading-tight tracking-[-0.03em]">
          {card.employeeName} mau: {card.title}
        </h2>
        {card.criticalReason && (
          <p className="mt-2.5 rounded-[16px] bg-white px-3.5 py-2.5 text-[13px] font-extrabold leading-snug text-[var(--ink)]">
            Kenapa berbahaya: {card.criticalReason}.
          </p>
        )}
        {card.reason && (
          <p className="mt-1 text-[13px] leading-snug text-[#bdbdbd]">Alasannya: {card.reason}</p>
        )}
        <pre className="font-game mt-2.5 max-h-[32dvh] overflow-auto whitespace-pre-wrap break-words rounded-[20px] bg-[var(--ink-soft)] px-4 py-3 ring-1 ring-white/15 text-[12.5px] leading-relaxed text-white">
          {card.detail}
        </pre>
        <p className="mt-2 text-[12px] font-semibold text-[#bdbdbd]">
          {card.employeeName} berhenti dan menunggu jawabanmu. Belum ada yang dijalankan.
        </p>
        {error && (
          <p role="alert" className="motion-rise mt-2.5 rounded-[16px] bg-white px-3.5 py-2.5 text-[13px] font-extrabold text-[var(--ink)]">{error}</p>
        )}
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            disabled={answer.isPending || presence.leaving}
            onClick={() => answer.mutate({ id: card.id, approved: false })}
            className="min-h-12 flex-1 rounded-full bg-white/12 px-4 py-3 text-sm font-extrabold active:scale-95 disabled:opacity-55"
          >
            Tolak
          </button>
          <button
            type="button"
            disabled={answer.isPending || presence.leaving}
            onClick={() => answer.mutate({ id: card.id, approved: true })}
            className={`min-h-12 flex-[1.4] rounded-full bg-white px-4 py-3 text-sm font-extrabold text-[var(--ink)] active:scale-95 disabled:opacity-55 ${
              critical ? "ring-4 ring-white/30" : ""
            }`}
          >
            {answer.isPending ? "Mengirim…" : critical ? "Ya, izinkan aksi berbahaya ini" : "Setuju, jalankan"}
          </button>
        </div>
      </section>
    </div>
  );
}

function ProviderNotice({
  provider,
  onOpenProvider,
}: {
  provider: HarnessStatus;
  onOpenProvider: () => void;
}) {
  if (provider.configured) {
    return (
      <p className="ui-card mt-3 flex flex-wrap items-center gap-2 px-4 py-3 text-[13px] font-bold text-[var(--text)]">
        <span className="ui-wrap-text">Harness utama: {provider.label}{provider.model ? ` · ${provider.model}` : ""}</span>
        <HarnessConnectionPill connection={provider.connection} />
        <span className="text-[12px] font-semibold text-[var(--dim)]">{connectedBrainCount(provider)} dari {BRAIN_OPTIONS.length} terhubung</span>
        <button type="button" onClick={onOpenProvider} className="ml-auto min-h-10 rounded-full bg-[var(--chip)] px-4 py-2 text-[12.5px] font-extrabold active:scale-95">
          Ganti
        </button>
      </p>
    );
  }
  return (
    <div className="ui-card-outline mt-3 p-5 text-[13px] leading-snug">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[15px] font-extrabold">Harness utama belum lengkap.</p>
        <HarnessConnectionPill connection={provider.connection} />
      </div>
      <p className="mt-0.5 text-[var(--dim)]">
        Pilih harness utama — API provider, Claude Code, Codex, OpenCode, Hermes, OpenClaw, OpenBot, atau custom — supaya karyawan bisa kerja. Karyawan yang otaknya sudah diganti sendiri tetap bisa jalan.
      </p>
      <button
        type="button"
        onClick={onOpenProvider}
        className="ui-button-black mt-3 min-h-11 rounded-full px-4 py-2.5 text-[13px] font-extrabold active:scale-95"
      >
        Atur harness
      </button>
    </div>
  );
}

function TasksBoard({
  mode = "tugas",
  employees, employeeRecords, provider, tasks, selectedId, onSelect, playerName, onChanged, onAddEmployee, onOpenProvider, onOpenDelegation, onAssigned,
}: {
  mode?: "tugas" | "delegasi";
  employees: NpcDef[];
  employeeRecords: Employee[];
  provider: HarnessStatus;
  tasks: Task[];
  selectedId: string;
  onSelect: (id: string) => void;
  playerName: string;
  onChanged: () => void;
  onAddEmployee: () => void;
  onOpenProvider: () => void;
  onOpenDelegation?: () => void;
  onAssigned: (npc: NpcDef) => void;
}) {
  const [brief, setBrief] = useState("");
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const npc = employees.find((n) => n.id === selectedId) ?? employees[0];
  const npcRecord = npc ? employeeRecords.find((employee) => employee.id === npc.id) : undefined;
  const busyTask = npc
    ? tasks.find((t) => t.npcId === npc.id && (t.status === "dikerjakan" || t.status === "antrean"))
    : undefined;
  // Pohon tugas: induk dulu, sub-tugasnya menjorok di bawahnya.
  const orderedTasks = (() => {
    const ids = new Set(tasks.map((t) => t.id));
    const children = new Map<number, Task[]>();
    for (const task of tasks) {
      if (task.parentTaskId && ids.has(task.parentTaskId)) {
        children.set(task.parentTaskId, [...(children.get(task.parentTaskId) ?? []), task]);
      }
    }
    const flat: Task[] = [];
    const walk = (task: Task) => {
      flat.push(task);
      for (const child of [...(children.get(task.id) ?? [])].sort((a, b) => a.id - b.id)) walk(child);
    };
    for (const root of tasks.filter((t) => !t.parentTaskId || !ids.has(t.parentTaskId))) walk(root);
    return flat;
  })();

  const assign = useMutation({
    mutationFn: () => {
      if (!npc) throw new Error("Tambah karyawan dulu ya.");
      return api.assignTask({ npcId: npc.id, brief: brief.trim(), playerName });
    },
    onSuccess: () => {
      setBrief("");
      setError("");
      if (npc) onAssigned(npc);
    },
    onError: (e) => setError(errorMessage(e, "Tugasnya gagal dikirim. Coba lagi ya.")),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteTask({ id }),
    onSuccess: onChanged,
    onError: () => setError("Tugas gagal dihapus. Coba lagi ya."),
  });
  const activeTaskCount = tasks.filter((t) => t.status === "dikerjakan" || t.status === "antrean").length;
  const completedTaskCount = tasks.filter((t) => t.status === "selesai").length;
  const subtaskCount = tasks.filter((t) => t.parentTaskId).length;
  const delegationExample =
    "Koordinasikan pekerjaan ini: [tulis tujuan proyeknya]. Pecah jadi bagian-bagian yang jelas. Kerjakan sendiri bagian yang sesuai jobdeskmu, lalu delegasikan minimal satu sub-tugas yang berdiri sendiri ke rekan yang jobdesk-nya paling cocok. Tunggu hasilnya, periksa, lalu rangkum jadi hasil akhir yang rapi. Sebutkan siapa mengerjakan bagian apa.";

  return (
    <div>
      <section aria-label={mode === "delegasi" ? "Statistik delegasi" : "Statistik tugas"} className="mb-3 grid grid-cols-3 gap-2 sm:gap-3">
        <div className="ui-card p-4 sm:p-5">
          <p className="ui-card-label text-[var(--dim)]">{mode === "delegasi" ? "Sub-tugas" : "Semua tugas"}</p>
          <p className="ui-stat-number mt-2">{mode === "delegasi" ? subtaskCount : tasks.length}</p>
        </div>
        <div className="ui-card-black p-4 sm:p-5">
          <p className="ui-card-label text-[#bdbdbd]">Lagi jalan</p>
          <p className="ui-stat-number mt-2">{activeTaskCount}</p>
        </div>
        <div className="ui-card-outline p-4 sm:p-5">
          <p className="ui-card-label text-[var(--dim)]">Selesai</p>
          <p className="ui-stat-number mt-2">{completedTaskCount}</p>
        </div>
      </section>
      {mode === "delegasi" ? (
        <section aria-label="Delegasi antar karyawan" className="ui-card-black p-5">
          <h3 className="flex items-center gap-2.5 text-[18px] font-extrabold">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-white text-[var(--ink)]"><Icon d={ICONS.delegasi} size={17} /></span>
            Delegasi antar karyawan
          </h3>
          <p className="mt-1.5 text-[13px] leading-snug text-[#bdbdbd]">
            Delegasi jalan saat tugas dikerjakan, bukan tombol terpisah di tengah jalan. Pilih satu
            koordinator, kasih tugas besar yang memang punya bagian jobdesk rekan lain, lalu dia
            membagi sub-tugasnya. Sub-tugas masuk antrean rekan itu, hasilnya kembali untuk
            dirangkum, dan pohon tugasnya kelihatan di bawah.
          </p>
          <ol className="mt-3 grid gap-1.5 text-[13px] font-semibold leading-snug">
            <li>1. Pastikan ada minimal dua karyawan dengan jobdesk yang berbeda.</li>
            <li>2. Pilih koordinatornya di bawah.</li>
            <li>3. Tulis tujuan besar dan minta bagian yang cocok didelegasikan.</li>
            <li>4. Lihat induk, sub-tugas, antrean, dan hasil akhirnya di pohon tugas.</li>
          </ol>
          {employees.length < 2 ? (
            <p className="mt-3 rounded-[20px] bg-white px-4 py-3 text-[13px] font-extrabold leading-snug text-[var(--ink)]">
              Kantor ini baru punya {employees.length} karyawan. Tambah minimal satu rekan lagi
              supaya ada orang yang bisa menerima delegasi.
            </p>
          ) : (
            <>
              <p className="mt-3 text-[12px] font-extrabold text-white">
                Contoh tugas yang memicu delegasi
              </p>
              <p className="mt-1.5 rounded-[20px] bg-white/10 px-4 py-3 text-[13px] leading-snug">
                {delegationExample}
              </p>
              <button
                type="button"
                onClick={() => { setBrief(delegationExample); setError(""); }}
                className="mt-3 min-h-11 rounded-full bg-white px-4 py-2.5 text-[13px] font-extrabold text-[var(--ink)] active:scale-95"
              >
                Pakai contoh tugas delegasi
              </button>
              <p className="mt-2 text-[12px] leading-snug text-[#bdbdbd]">
                Ganti bagian dalam kurung dengan proyekmu. Tugas kecil yang bisa selesai sendiri
                memang tidak perlu didelegasikan. Batas server: kedalaman 2, maksimal 4 sub-tugas
                per tugas, tidak melingkar, dan izin berbahaya tetap berlaku.
              </p>
            </>
          )}
        </section>
      ) : (
        <>
          <p className="text-sm text-[var(--dim)]">
            Kasih kerjaan sesuai jobdesk yang kamu tulis. Karyawan kerja dengan otaknya sendiri dan bisa memakai alat nexoffice serta alat MCP yang dipasangkan ke dia. Tugas berbahaya selalu minta izin dulu lewat kartu izin, di tingkat mana pun.
          </p>
          <section aria-label="Delegasi antar karyawan" className="ui-card-outline mt-3 flex flex-wrap items-center gap-3 p-5">
            <div className="min-w-[210px] flex-1">
              <h3 className="flex items-center gap-2.5 text-[16px] font-extrabold">
                <span className="grid h-9 w-9 place-items-center rounded-full bg-[var(--ink)] text-white"><Icon d={ICONS.delegasi} size={16} /></span>
                Delegasi antar karyawan
              </h3>
              <p className="mt-1.5 text-[12.5px] font-semibold leading-snug text-[var(--dim)]">
                Tugas besar bisa dipecah koordinator ke rekan sesuai jobdesk. Panduan, contoh tugas,
                antrean, dan pohon tugasnya ada di tab Delegasi di Kerja.
              </p>
            </div>
            {onOpenDelegation && (
              <button
                type="button"
                onClick={onOpenDelegation}
                className="ui-button-black min-h-11 shrink-0 rounded-full px-4 py-2.5 text-[13px] font-extrabold active:scale-95"
              >
                Buka Delegasi
              </button>
            )}
          </section>
        </>
      )}
      <ProviderNotice provider={provider} onOpenProvider={onOpenProvider} />

      {!npc ? (
        <div className="mt-3 ui-card p-7 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--ink)] text-white" aria-hidden="true"><Icon d={ICONS.tim} size={20} /></span>
          <p className="mt-3 text-[17px] font-extrabold text-[var(--text)]">Belum ada karyawan.</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-[var(--dim)]">
            Pilih karakter, beri nama, dan tulis jobdesk-nya dulu. Setelah itu dia bisa menerima tugas di sini.
          </p>
          <button
            type="button"
            onClick={onAddEmployee}
            className="mt-3 min-h-11 rounded-full bg-[var(--ink)] px-4 py-2.5 text-sm font-extrabold text-white active:scale-95"
          >
            Tambah karyawan
          </button>
        </div>
      ) : (
        <>
          <div className="motion-stagger mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
            {employees.map((n) => {
              const busy = tasks.some((t) => t.npcId === n.id && (t.status === "dikerjakan" || t.status === "antrean"));
              return (
                <button
                  key={n.id}
                  type="button"
                  aria-label={`Pilih ${n.name}, ${n.role}${busy ? ", lagi kerja" : ""}`}
                  aria-pressed={npc.id === n.id}
                  onClick={() => { onSelect(n.id); setError(""); }}
                  className={`relative rounded-[20px] border-2 px-1 py-2 text-center active:scale-95 ${
                    npc.id === n.id
                      ? "border-[var(--ink)] bg-white ui-shadow-soft"
                      : "border-transparent bg-[var(--chip)]"
                  }`}
                >
                  <Avatar look={n.look} bg={avatarBg(n.id)} className="mx-auto h-14 w-12 rounded-xl" />
                  <span className="ui-wrap-text mt-1 block px-1 text-[12.5px] font-bold text-[var(--text)]">{n.name}</span>
                  <span className="ui-wrap-text block px-1 text-[10.5px] font-semibold text-[var(--dim)]">{n.role}</span>
                  {busy && (
                    <span className="motion-pop absolute right-1.5 top-1.5 flex items-center gap-1 rounded-full bg-[var(--ink)] px-1.5 py-0.5 text-[9.5px] font-bold text-white">
                      <span className="h-1.5 w-1.5 status-pulse rounded-full bg-white" />
                      kerja
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <form
            className="mt-3 ui-card p-5"
            onSubmit={(event) => {
              event.preventDefault();
              if (!brief.trim()) {
                setError("Tulis dulu tugasnya.");
                return;
              }
              setError("");
              assign.mutate();
            }}
          >
            <div className="min-w-0">
              <p className="ui-wrap-text text-[15px] font-bold text-[var(--text)]">
                {npc.name} <span className="ui-pill ui-pill-black align-middle">{npc.role}</span>
              </p>
              {npcRecord && (
                <EmployeeHarnessLine
                  provider={provider}
                  employee={npcRecord}
                  className="mt-1.5 text-[12px] font-bold text-[var(--gray-strong)]"
                />
              )}
            </div>
            <p className="mt-2 text-[11px] font-extrabold text-[var(--ink)]">Jobdesk tulisanmu</p>
            <p className="mt-0.5 whitespace-pre-wrap text-[13px] leading-snug text-[var(--dim)]">{npc.jobdesk}</p>

            {busyTask ? (
              <div className="motion-rise mt-3 rounded-[20px] bg-[var(--surface-soft)] px-4 py-3">
                <WorkingBar />
                <p className="mt-2 text-[13.5px] font-semibold text-[var(--text)]">
                  {npc.name} lagi ngerjain: “{busyTask.brief}” — tunggu selesai dulu, atau pilih karyawan lain.
                </p>
              </div>
            ) : (
              <>
                <label htmlFor="task-brief" className="mt-3.5 block text-[13px] font-bold text-[var(--text)]">
                  {mode === "delegasi" ? `Tugas besar buat koordinator ${npc.name}` : `Tugas buat ${npc.name}`}
                </label>
                <textarea
                  maxLength={LIMITS.task}
                  required
                  id="task-brief"
                  aria-label={mode === "delegasi" ? `Tugas besar buat koordinator ${npc.name}` : `Tugas buat ${npc.name}`}
                  value={brief}
                  onChange={(event) => setBrief(event.target.value)}
                  placeholder={mode === "delegasi" ? "Tulis tujuan besarnya, bagian yang harus dikerjakan koordinator, dan bagian yang cocok didelegasikan ke rekan lain…" : "Tulis tugasnya: hasil yang kamu butuhkan, file yang harus dibaca atau dibuat, dan format jawabannya…"}
                  rows={4}
                  className="mt-1.5 w-full resize-none rounded-[20px] border border-[var(--border)] bg-[var(--surface-soft)] px-4 py-3 text-[15px] text-[var(--text)] outline-none placeholder:text-[var(--dim)] focus:ring-2 focus:border-[var(--ink)] focus:ring-[var(--ink)]"
                />
                <button
                  type="submit"
                  disabled={assign.isPending}
                  className="mt-3 min-h-12 w-full rounded-full bg-[var(--ink)] py-3 text-[15px] font-extrabold text-white active:scale-[0.98] disabled:opacity-60"
                >
                  {assign.isPending ? "Mengirim tugas…" : mode === "delegasi" ? `Mulai delegasi lewat ${npc.name}` : `Kasih tugas ke ${npc.name}`}
                </button>
                <p className="mt-2 text-center text-[12px] text-[var(--dim)]">
                  Server lokal tetap harus jalan selama karyawan kerja. Hasil dan aksi alatnya tersimpan di papan ini.
                </p>
              </>
            )}
            {error && <p role="alert" className="mt-2 text-sm font-semibold text-[var(--ink)]">{error}</p>}
          </form>
        </>
      )}

      <h3 className="mt-6 text-[18px] font-extrabold text-[var(--text)]">
        {mode === "delegasi" ? "Pohon tugas delegasi" : "Papan tugas"}
        {tasks.length > 0 && (
          <span className="ml-2 text-[12.5px] font-semibold text-[var(--dim)]">
            {tasks.filter((t) => t.status === "dikerjakan").length} dikerjakan · {tasks.filter((t) => t.status === "antrean").length} antre · {tasks.filter((t) => t.status === "selesai").length} selesai
          </span>
        )}
      </h3>
      {tasks.length === 0 ? (
        <div className="mt-2.5 ui-card p-7 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--ink)] text-white" aria-hidden="true"><Icon d={ICONS.tugas} size={20} /></span>
          <p className="mt-3 text-[17px] font-extrabold text-[var(--text)]">Belum ada tugas.</p>
          <p className="mx-auto mt-1 max-w-xs text-sm text-[var(--dim)]">
            {mode === "delegasi" ? "Kasih satu tugas besar di atas. Induknya muncul di sini, lalu sub-tugasnya menjorok di bawahnya." : "Kasih satu tugas di atas, nanti karyawan yang dipilih balik ke mejanya dan kerja dengan otaknya sendiri."}
          </p>
        </div>
      ) : (
        <ul className="motion-stagger mt-2.5 grid gap-2.5">
          {orderedTasks.map((task) => {
            const owner = employees.find((n) => n.id === task.npcId);
            const delegator = task.delegatedBy ? employees.find((n) => n.id === task.delegatedBy) : undefined;
            const subtasks = tasks.filter((t) => t.parentTaskId === task.id).length;
            const open = expanded.has(task.id);
            const result = task.result ?? "";
            const long = result.length > 420;
            return (
              <li
                key={task.id}
                style={{ marginLeft: `${Math.min(task.depth, 2) * 18}px` }}
                className="motion-card ui-card p-5"
              >
                <div className="flex items-center gap-2.5">
                  {owner && <Avatar look={owner.look} bg={avatarBg(owner.id)} className="h-11 w-10 shrink-0 rounded-xl" />}
                  <div className="min-w-0 flex-1">
                    <p className="ui-wrap-text text-[14px] font-bold text-[var(--text)]">
                      {owner?.name ?? "Karyawan lama"} <span className="font-semibold text-[var(--dim)]">· {owner?.role ?? "sudah dihapus"}</span>
                    </p>
                    <p className="text-[11.5px] font-semibold text-[var(--dim)]">
                      {taskTime(task.createdAt)}{task.completedAt && task.status === "selesai" ? ` → selesai ${taskTime(task.completedAt)}` : ""}
                    </p>
                    {(task.parentTaskId || task.source === "rapat" || subtasks > 0) && (
                      <p className="mt-0.5 flex flex-wrap gap-1">
                        {task.parentTaskId ? (
                          <span className="rounded-full bg-[var(--chip)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--text)]">
                            ↳ sub-tugas tingkat {task.depth} dari {delegator?.name ?? "rekan"} · induk #{task.parentTaskId}
                          </span>
                        ) : task.source === "rapat" ? (
                          <span className="rounded-full bg-[var(--chip)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--text)]">
                            tindak lanjut rapat
                          </span>
                        ) : null}
                        {subtasks > 0 && (
                          <span className="rounded-full bg-[var(--chip)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--text)]">
                            {subtasks} sub-tugas di bawah
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                  <span
                    key={task.status}
                    className={`motion-pop flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] font-extrabold ${
                      task.status === "dikerjakan"
                        ? "bg-[var(--ink)] text-white"
                        : task.status === "antrean"
                          ? "bg-[var(--chip)] text-[var(--ink)]"
                          : task.status === "selesai"
                            ? "bg-[var(--surface-soft)] text-[var(--ink)] ring-1 ring-[var(--border)]"
                            : "bg-white text-[var(--ink)] ring-2 ring-[var(--ink)]"
                    }`}
                  >
                    {task.status === "dikerjakan" && <span className="h-1.5 w-1.5 status-pulse rounded-full bg-white" />}
                    {task.status === "dikerjakan" ? "Dikerjakan" : task.status === "antrean" ? "Antrean" : task.status === "selesai" ? "Selesai" : "Belum berhasil"}
                  </span>
                </div>

                <p className="mt-2.5 text-[14.5px] font-bold leading-snug text-[var(--text)]">{task.brief}</p>

                {task.status === "dikerjakan" && (
                  <div className="motion-rise mt-2.5">
                    <WorkingBar />
                    <p className="mt-1.5 text-[13px] text-[var(--dim)]">
                      {owner?.name ?? "Karyawan ini"} lagi fokus di mejanya. Halaman ini ngecek sendiri — hasilnya muncul begitu selesai.
                    </p>
                  </div>
                )}
                {task.status === "antrean" && (
                  <p className="mt-1.5 text-[13px] text-[var(--dim)]">
                    Mengantre di {owner?.name ?? "karyawan ini"} — mulai sendiri begitu tugas sebelumnya selesai.
                  </p>
                )}
                {task.status === "gagal" && owner && (
                  <p className="mt-1.5 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[var(--dim)]">
                    {result || "Tugas ini belum sempat selesai. Cek harness-nya, lalu kasih lagi ya."}
                  </p>
                )}


                {task.status === "selesai" && result && (
                  <div className="motion-rise mt-2.5 ui-inner-card px-4 py-3.5">
                    <p className="whitespace-pre-wrap break-words text-[14px] leading-relaxed text-[var(--text)]">
                      {open || !long ? result : `${result.slice(0, 420)}…`}
                    </p>
                    {long && (
                      <button
                        type="button"
                        aria-label={`${open ? "Tutup" : "Baca selengkapnya"} hasil tugas ${owner?.name ?? ""}: ${task.brief.slice(0, 40)}`}
                        onClick={() =>
                          setExpanded((all) => {
                            const next = new Set(all);
                            if (next.has(task.id)) next.delete(task.id);
                            else next.add(task.id);
                            return next;
                          })
                        }
                        className="mt-2 min-h-10 rounded-full bg-white px-4 py-2 text-[12.5px] font-bold text-[var(--text)] active:scale-95"
                      >
                        {open ? "Tutup" : "Baca selengkapnya"}
                      </button>
                    )}
                  </div>
                )}

                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {task.status === "selesai" && result && (
                    <button
                      type="button"
                      aria-label={`Salin hasil tugas ${owner?.name ?? ""}: ${task.brief.slice(0, 40)}`}
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(result);
                          setCopiedId(task.id);
                        } catch {
                          setError("Belum bisa menyalin dari sini — buka hasilnya lalu salin manual ya.");
                        }
                      }}
                      className="min-h-10 rounded-full bg-[var(--chip)] px-4 py-2 text-[12.5px] font-bold text-[var(--text)] active:scale-95"
                    >
                      {copiedId === task.id ? "Tersalin ✓" : "Salin hasil"}
                    </button>
                  )}
                  {task.status === "gagal" && (
                    <button
                      type="button"
                      aria-label={`Kasih lagi tugas ke ${owner?.name ?? "tim"}: ${task.brief.slice(0, 40)}`}
                      onClick={() => { onSelect(task.npcId); setBrief(task.brief); setError(""); }}
                      className="rounded-full bg-[var(--ink)] px-3.5 py-1.5 text-[12.5px] font-bold text-white active:scale-95"
                    >
                      Kasih lagi
                    </button>
                  )}
                  {task.status !== "dikerjakan" && task.status !== "antrean" && (
                    <button
                      type="button"
                      aria-label={`Hapus tugas ${owner?.name ?? ""}: ${task.brief.slice(0, 40)}`}
                      onClick={() => remove.mutate(task.id)}
                      className="min-h-10 rounded-full bg-[var(--chip)] px-4 py-2 text-[12.5px] font-bold text-[var(--ink)] active:scale-95"
                    >
                      Hapus
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The card at the bottom of the screen while a meeting is happening. */
function MeetingCard({
  employees, session, leaving = false, arrived, onNext, onSkip, onRetry, onDismiss, onSeeResult,
}: {
  employees: NpcDef[];
  session: MeetingSession;
  leaving?: boolean;
  arrived: number;
  onNext: () => void;
  onSkip: () => void;
  onRetry: () => void;
  onDismiss: () => void;
  onSeeResult: () => void;
}) {
  const turn = session.phase === "diskusi" ? session.meeting?.discussion[session.turn] : undefined;
  const speaker = turn ? employees.find((n) => n.id === turn.npcId) : undefined;
  const total = session.meeting?.discussion.length ?? 0;
  return (
    <div className={`${leaving ? "sheet-down pointer-events-none" : "sheet-up"} ui-shadow-card absolute inset-x-3 bottom-3 z-30 mx-auto max-w-xl rounded-[24px] bg-white p-5 text-[var(--ink)] sm:bottom-4`}>
      <p className="ui-pill ui-pill-black">
        <span className="h-2 w-2 shrink-0 status-pulse rounded-full bg-white" />
        Rapat tim · ruang rapat
      </p>
      <p className="mt-3 text-[19px] font-extrabold leading-tight tracking-[-0.03em]">{session.topic}</p>

      {session.phase === "kumpul" && (
        <>
          <p role="status" className="motion-rise mt-2 flex items-center gap-2 text-[14px] leading-snug text-[#555555]">
            {arrived >= employees.length
              ? "Semua sudah kumpul. Tiap karyawan bicara dengan otaknya sendiri, satu-satu…"
              : `Tim lagi jalan ke ruang rapat… ${arrived} dari ${employees.length} sudah duduk.`}
          </p>
          <div className="mt-2.5 flex gap-1" aria-hidden="true">
            {employees.map((n, i) => (
              <span key={`${n.id}-${i < arrived}`} className={`ui-motion h-2 flex-1 rounded-full ${i < arrived ? "motion-pop bg-[var(--office-teal)]" : "bg-[var(--border)]"}`} />
            ))}
          </div>
          <button type="button" onClick={onDismiss} className="mt-3 rounded-full bg-[var(--chip)] px-4 py-2 text-[13px] font-bold text-[var(--gray-strong)] active:scale-95">
            Batalkan rapat
          </button>
        </>
      )}

      {session.phase === "diskusi" && turn && speaker && (
        <>
          <div key={session.turn} className="motion-rise mt-2.5 flex items-start gap-3">
            <Avatar look={speaker.look} bg={avatarBg(speaker.id)} className="h-16 w-14 shrink-0 rounded-[20px]" />
            <div className="min-w-0 flex-1">
              <p className="text-[14.5px] font-bold leading-tight">
                {speaker.name}
                <span className="ui-pill ui-pill-black ml-2 align-middle">{speaker.role}</span>
              </p>
              <p className="mt-1 text-[14.5px] leading-snug">{turn.text}</p>
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <span className="text-[11.5px] font-bold text-[#6f6f6f]">{session.turn + 1}/{total}</span>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--border)]" aria-hidden="true">
              <div className="ui-motion h-full w-full origin-left rounded-full bg-[var(--office-teal)]" style={{ transform: `scaleX(${total ? (session.turn + 1) / total : 0})` }} />
            </div>
            <button type="button" onClick={onSkip} className="shrink-0 rounded-full bg-[var(--chip)] px-3.5 py-2 text-[12.5px] font-bold text-[var(--gray-strong)] active:scale-95">
              Lewati diskusi
            </button>
            <button type="button" onClick={onNext} className="shrink-0 rounded-full bg-[var(--ink)] px-4 py-2 text-[13px] font-bold text-white active:scale-95">
              Berikutnya
            </button>
          </div>
        </>
      )}

      {session.phase === "selesai" && session.meeting && (
        <>
          <p role="status" className="motion-rise mt-2 text-[14px] font-bold text-[var(--office-teal)]">Rapat selesai. Notulennya tersimpan.</p>
          {session.meeting.decisions.length > 0 && (
            <ul className="motion-stagger mt-1.5 grid gap-1">
              {session.meeting.decisions.map((d) => (
                <li key={d} className="flex gap-2 text-[13.5px] leading-snug">
                  <span aria-hidden="true" className="font-bold text-[var(--office-teal)]">•</span>
                  <span>{d}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={onSeeResult} className="rounded-full bg-[var(--ink)] px-4 py-2.5 text-[13.5px] font-bold text-white active:scale-95">
              Lihat hasil &amp; tindak lanjut
            </button>
            <button type="button" onClick={onDismiss} className="rounded-full bg-[var(--chip)] px-4 py-2.5 text-[13.5px] font-bold text-[var(--gray-strong)] active:scale-95">
              Selesai, bubarkan
            </button>
          </div>
        </>
      )}

      {session.phase === "gagal" && (
        <>
          <p role="alert" className="mt-2 text-[14px] font-semibold text-[var(--ink)]">{session.error}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={onRetry} className="rounded-full bg-[var(--ink)] px-4 py-2.5 text-[13.5px] font-bold text-white active:scale-95">
              Coba lagi
            </button>
            <button type="button" onClick={onDismiss} className="rounded-full bg-[var(--chip)] px-4 py-2.5 text-[13.5px] font-bold text-[var(--gray-strong)] active:scale-95">
              Bubarkan
            </button>
          </div>
        </>
      )}
    </div>
  );
}

const MEETING_PRESETS = [
  "Apa prioritas kita minggu ini?",
  "Gimana cara menyelesaikan proyek ini dengan rapi?",
  "Apa yang perlu diperbaiki dari alur kerja kita?",
  "Bagi pekerjaan berikutnya sesuai jobdesk masing-masing",
];

function MeetingsBoard({
  employees, provider, meetings, tasks, playerName, initialOpenId, onChanged, onAddEmployee, onOpenProvider, onStart, onGoRoom,
}: {
  employees: NpcDef[];
  provider: HarnessStatus;
  meetings: Meeting[];
  tasks: Task[];
  playerName: string;
  initialOpenId: number | null;
  onChanged: () => void;
  onAddEmployee: () => void;
  onOpenProvider: () => void;
  onStart: (topic: string) => void;
  onGoRoom: () => void;
}) {
  const [topic, setTopic] = useState("");
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<number | null>(initialOpenId);
  const [notice, setNotice] = useState("");
  const [copiedId, setCopiedId] = useState<number | null>(null);
  useEffect(() => {
    if (initialOpenId) document.getElementById(`meeting-${initialOpenId}`)?.scrollIntoView({ block: "start" });
  }, [initialOpenId]);

  // Tindak lanjut rapat jadi tugas beneran: yang lagi sibuk mengantre,
  // dan tiap tugasnya boleh mendelegasikan lagi ke rekan sesuai batas.
  const delegate = useMutation({
    mutationFn: (vars: { id: number; npcId?: string }) =>
      api.delegateMeeting({ id: vars.id, playerName, npcId: vars.npcId }),
    onSuccess: (data) => {
      setError(data.tasks.length ? "" : data.skipped.join(" "));
      setNotice(
        data.tasks.length
          ? `${data.tasks.length} tindak lanjut masuk papan tugas${data.skipped.length ? `. Dilewati: ${data.skipped.join(" ")}` : "."}`
          : "",
      );
      onChanged();
    },
    onError: (e) => setError(errorMessage(e, "Tindak lanjutnya gagal dijalankan. Coba lagi ya.")),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteMeeting({ id }),
    onSuccess: onChanged,
    onError: () => setError("Notulen gagal dihapus. Coba lagi ya."),
  });

  return (
    <div>
      <p className="text-sm text-[var(--dim)]">
        Tulis topiknya, semua karyawan kumpul dan bahas dari jobdesk yang kamu tulis — keputusan dan tindak lanjutnya tersimpan di sini, dan tindak lanjutnya bisa dijalankan jadi tugas delegasi beneran.
      </p>
      {notice && (
        <p role="status" className="mt-2 rounded-[20px] bg-[var(--surface-soft)] px-4 py-3 text-[13px] font-semibold text-[var(--text)]">
          {notice}
        </p>
      )}
      <ProviderNotice provider={provider} onOpenProvider={onOpenProvider} />
      <button type="button" onClick={onGoRoom} className="mt-2 min-h-10 rounded-full bg-[var(--chip)] px-4 py-2 text-[12.5px] font-bold text-[var(--text)] active:scale-95">
        Lihat ruangannya dulu
      </button>

      {employees.length === 0 ? (
        <div className="mt-3 ui-card p-7 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--ink)] text-white" aria-hidden="true"><Icon d={ICONS.tim} size={20} /></span>
          <p className="mt-3 text-[17px] font-extrabold text-[var(--text)]">Belum ada yang bisa diajak rapat.</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-[var(--dim)]">
            Tambah karyawan dan jobdesk-nya dulu. Setelah itu mereka bisa kumpul di ruang rapat.
          </p>
          <button
            type="button"
            onClick={onAddEmployee}
            className="mt-3 min-h-11 rounded-full bg-[var(--ink)] px-4 py-2.5 text-sm font-extrabold text-white active:scale-95"
          >
            Tambah karyawan
          </button>
        </div>
      ) : (
      <form
        className="mt-3 ui-card p-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!topic.trim()) {
            setError("Tulis dulu topik rapatnya, atau ketuk salah satu contoh di bawah.");
            return;
          }
          setError("");
          onStart(topic.trim());
        }}
      >
        <div className="flex flex-wrap gap-1.5">
          {MEETING_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => { setTopic(preset); setError(""); }}
              className="min-h-10 rounded-full bg-[var(--chip)] px-3.5 py-2 text-left text-[12.5px] font-semibold leading-snug text-[var(--text)] active:scale-95"
            >
              {preset}
            </button>
          ))}
        </div>
        <label htmlFor="meeting-topic" className="mt-3.5 block text-[13px] font-bold text-[var(--text)]">
          Topik rapat
        </label>
        <textarea
          maxLength={LIMITS.meetingTopic} required
          id="meeting-topic"
          aria-label="Topik rapat"
          value={topic}
          onChange={(event) => setTopic(event.target.value)}
          placeholder="Misalnya: apa yang harus kita selesaikan lebih dulu minggu ini?"
          rows={2}
          className="mt-1.5 w-full resize-none rounded-[20px] border border-[var(--border)] bg-[var(--surface-soft)] px-4 py-3 text-[15px] text-[var(--text)] outline-none placeholder:text-[var(--dim)] focus:ring-2 focus:border-[var(--ink)] focus:ring-[var(--ink)]"
        />
        <button type="submit" className="mt-3 min-h-12 w-full rounded-full bg-[var(--ink)] py-3 text-[15px] font-extrabold text-white active:scale-[0.98]">
          Panggil semua ke ruang rapat
        </button>
        {error && <p role="alert" className="mt-2 text-sm font-semibold text-[var(--ink)]">{error}</p>}
      </form>
      )}

      <h3 className="mt-6 text-[18px] font-extrabold text-[var(--text)]">
        Hasil rapat
        {meetings.length > 0 && <span className="ml-2 text-[12.5px] font-semibold text-[var(--dim)]">{meetings.length} rapat tersimpan</span>}
      </h3>
      {meetings.length === 0 ? (
        <div className="mt-2.5 ui-card p-7 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--ink)] text-white" aria-hidden="true"><Icon d={ICONS.rapat} size={20} /></span>
          <p className="mt-3 text-[17px] font-extrabold text-[var(--text)]">Belum pernah rapat.</p>
          <p className="mx-auto mt-1 max-w-xs text-sm text-[var(--dim)]">
            Ruangannya sudah siap. Kasih satu topik di atas, nanti karyawanmu jalan sendiri ke sana.
          </p>
        </div>
      ) : (
        <ul className="motion-stagger mt-2.5 grid gap-2.5">
          {meetings.map((meeting) => {
            const open = openId === meeting.id;
            return (
              <li key={meeting.id} id={`meeting-${meeting.id}`} className="scroll-mt-3 ui-card p-5">
                <p className="text-[11.5px] font-semibold text-[var(--dim)]">{taskTime(meeting.createdAt)}</p>
                <p className="mt-0.5 text-[15px] font-bold leading-snug text-[var(--text)]">{meeting.topic}</p>

                {meeting.decisions.length > 0 && (
                  <>
                    <p className="mt-2.5 text-[12px] font-extrabold text-[var(--ink)]">Keputusan</p>
                    <ul className="mt-1 grid gap-1">
                      {meeting.decisions.map((d) => (
                        <li key={d} className="flex gap-2 text-[13.5px] leading-snug text-[var(--text)]">
                          <span aria-hidden="true" className="font-bold text-[var(--accent)]">•</span>
                          <span>{d}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}

                {meeting.followups.length > 0 && (
                  <>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <p className="text-[12px] font-extrabold text-[var(--ink)]">Tindak lanjut</p>
                      <button
                        type="button"
                        disabled={delegate.isPending}
                        aria-label={`Jalankan semua tindak lanjut rapat: ${meeting.topic.slice(0, 40)}`}
                        onClick={() => delegate.mutate({ id: meeting.id })}
                        className="ml-auto rounded-full bg-[var(--ink)] px-3.5 py-1.5 text-[12.5px] font-bold text-white active:scale-95 disabled:opacity-55"
                      >
                        Jalankan semua tindak lanjut
                      </button>
                    </div>
                    <ul className="mt-1.5 grid gap-2">
                      {meeting.followups.map((f) => {
                        const owner = employees.find((n) => n.id === f.npcId);
                        const key = `${meeting.id}-${f.npcId}`;
                        const busy = tasks.some(
                          (task) => task.npcId === f.npcId && (task.status === "dikerjakan" || task.status === "antrean"),
                        );
                        const existing = tasks.find(
                          (task) =>
                            task.meetingId === meeting.id && task.npcId === f.npcId &&
                            !task.parentTaskId && task.status !== "gagal",
                        );
                        return (
                          <li key={key} className="flex items-start gap-2.5 ui-inner-card px-3.5 py-3">
                            {owner && <Avatar look={owner.look} bg={avatarBg(owner.id)} className="h-11 w-10 shrink-0 rounded-xl" />}
                            <div className="min-w-0 flex-1">
                              <p className="text-[13px] font-bold leading-tight text-[var(--text)]">
                                {owner?.name ?? "Karyawan lama"} <span className="font-semibold text-[var(--dim)]">· {owner?.role ?? "sudah dihapus"}</span>
                              </p>
                              <p className="mt-0.5 text-[13.5px] leading-snug text-[var(--text)]">{f.task}</p>
                              <button
                                type="button"
                                disabled={!owner || Boolean(existing) || delegate.isPending}
                                aria-label={`Jalankan tugas tindak lanjut ke ${owner?.name ?? f.npcId}: ${f.task.slice(0, 40)}`}
                                onClick={() => delegate.mutate({ id: meeting.id, npcId: f.npcId })}
                                className="mt-1.5 min-h-10 rounded-full bg-[var(--ink)] px-4 py-2 text-[12.5px] font-bold text-white active:scale-95 disabled:opacity-55"
                              >
                                {!owner
                                  ? "Karyawan sudah dihapus"
                                  : existing?.status === "selesai"
                                    ? "Selesai ✓ — lihat papan tugas"
                                    : existing?.status === "dikerjakan"
                                      ? "Lagi dikerjakan"
                                      : existing
                                        ? "Mengantre di papan tugas"
                                        : busy
                                          ? "Antrekan tugas ini"
                                          : "Jalankan tugas ini"}
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}

                {open && (
                  <>
                    <p className="mt-3 text-[12px] font-extrabold text-[var(--ink)]">Diskusinya</p>
                    <div className="mt-1.5 grid gap-2">
                      {meeting.discussion.map((turn, i) => {
                        const speaker = employees.find((n) => n.id === turn.npcId);
                        return (
                          <div key={i} className="flex items-start gap-2.5">
                            {speaker && <Avatar look={speaker.look} bg={avatarBg(speaker.id)} className="h-10 w-9 shrink-0 rounded-lg" />}
                            <p className="min-w-0 flex-1 text-[13.5px] leading-snug text-[var(--text)]">
                              <span className="font-bold">{speaker?.name ?? "Karyawan lama"}: </span>
                              {turn.text}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                <div className="mt-3 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    aria-label={`${open ? "Tutup" : "Baca"} diskusi rapat: ${meeting.topic.slice(0, 40)}`}
                    onClick={() => setOpenId(open ? null : meeting.id)}
                    className="min-h-10 rounded-full bg-[var(--chip)] px-4 py-2 text-[12.5px] font-bold text-[var(--text)] active:scale-95"
                  >
                    {open ? "Tutup diskusi" : "Baca diskusinya"}
                  </button>
                  <button
                    type="button"
                    aria-label={`Salin notulen rapat: ${meeting.topic.slice(0, 40)}`}
                    onClick={async () => {
                      const name = (id: string) => employees.find((n) => n.id === id)?.name ?? "Karyawan lama";
                      const text = [
                        `RAPAT TIM — ${meeting.topic}`,
                        taskTime(meeting.createdAt),
                        "",
                        "KEPUTUSAN",
                        ...meeting.decisions.map((d) => `- ${d}`),
                        "",
                        "TINDAK LANJUT",
                        ...meeting.followups.map((f) => `- ${name(f.npcId)}: ${f.task}`),
                        "",
                        "DISKUSI",
                        ...meeting.discussion.map((turn) => `${name(turn.npcId)}: ${turn.text}`),
                      ].join("\n");
                      try {
                        await navigator.clipboard.writeText(text);
                        setCopiedId(meeting.id);
                      } catch {
                        setError("Belum bisa menyalin dari sini — buka diskusinya lalu salin manual ya.");
                      }
                    }}
                    className="min-h-10 rounded-full bg-[var(--chip)] px-4 py-2 text-[12.5px] font-bold text-[var(--text)] active:scale-95"
                  >
                    {copiedId === meeting.id ? "Tersalin ✓" : "Salin notulen"}
                  </button>
                  <button
                    type="button"
                    aria-label={`Hapus rapat: ${meeting.topic.slice(0, 40)}`}
                    onClick={() => remove.mutate(meeting.id)}
                    className="min-h-10 rounded-full bg-[var(--chip)] px-4 py-2 text-[12.5px] font-bold text-[var(--ink)] active:scale-95"
                  >
                    Hapus
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const NOTE_COLORS: Array<{ id: NoteColor; label: string }> = [
  { id: "kuning", label: "Kuning" },
  { id: "pink", label: "Pink" },
  { id: "hijau", label: "Hijau" },
  { id: "biru", label: "Biru" },
  { id: "oranye", label: "Oranye" },
];

function ColorDots<T extends string>({
  options, value, onChange, labelPrefix,
}: {
  options: Array<{ id: T; label: string; hex: string }>;
  value: T;
  onChange: (v: T) => void;
  labelPrefix: string;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-label={`${labelPrefix} ${o.label}`}
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={`h-10 w-10 rounded-full border-2 active:scale-90 ${value === o.id ? "border-[var(--ink)] ring-2 ring-[var(--ink)] ring-offset-2 ring-offset-white" : "border-black/20"}`}
          style={{ backgroundColor: o.hex }}
        />
      ))}
    </div>
  );
}

function NotesBoard({ notes, onChanged, showToast }: { notes: Note[]; onChanged: () => void; showToast: (m: string) => void }) {
  const [text, setText] = useState("");
  const [color, setColor] = useState<NoteColor>("kuning");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{ id: number; text: string; color: NoteColor } | null>(null);

  const add = useMutation({
    mutationFn: () => api.addNote({ text: text.trim(), color }),
    onSuccess: () => {
      setText("");
      setError("");
      onChanged();
      showToast("Catatan ditempel di papan. Kelihatan juga di kantornya!");
    },
    onError: () => setError("Catatan gagal ditempel. Coba lagi ya."),
  });
  const update = useMutation({
    mutationFn: (note: { id: number; text: string; color: NoteColor }) => api.updateNote(note),
    onSuccess: () => {
      setEditing(null);
      onChanged();
    },
    onError: () => setError("Perubahan gagal disimpan. Coba lagi ya."),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteNote({ id }),
    onSuccess: onChanged,
    onError: () => setError("Catatan gagal dicopot. Coba lagi ya."),
  });

  return (
    <div>
      <p className="text-sm text-[var(--dim)]">Ide, pengingat, atau daftar garapan — tempel di sini, nanti muncul beneran di papan di atrium.</p>
      <form
        className="mt-3 ui-card p-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!text.trim()) {
            setError("Tulis dulu catatannya, baru ditempel.");
            return;
          }
          add.mutate();
        }}
      >
        <label htmlFor="note-text" className="text-[13px] font-bold text-[var(--text)]">Catatan baru</label>
        <textarea
          maxLength={LIMITS.note} required
          id="note-text" aria-label="Catatan baru"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Misalnya: ingat cek prioritas minggu ini…"
          rows={2}
          className="mt-1.5 w-full resize-none rounded-[20px] border border-[var(--border)] bg-[var(--surface-soft)] px-4 py-3 text-[15px] text-[var(--text)] outline-none placeholder:text-[var(--dim)] focus:ring-2 focus:border-[var(--ink)] focus:ring-[var(--ink)]"
        />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <ColorDots
            options={NOTE_COLORS.map((c) => ({ ...c, hex: NOTE_HEX[c.id] as string }))}
            value={color}
            onChange={setColor}
            labelPrefix="Warna catatan"
          />
          <button type="submit" disabled={add.isPending} className="rounded-full bg-[var(--ink)] px-5 py-2.5 text-sm font-extrabold text-white active:scale-95 disabled:opacity-60">
            {add.isPending ? "Nempel…" : "Tempel catatan"}
          </button>
        </div>
        {error && <p role="alert" className="mt-2 text-sm font-semibold text-[var(--ink)]">{error}</p>}
      </form>

      {notes.length === 0 ? (
        <div className="ui-card-black mt-4 p-7 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-white text-[var(--ink)]" aria-hidden="true"><Icon d={ICONS.papan} size={20} /></span>
          <p className="mt-3 text-[17px] font-extrabold text-white">Papannya masih kosong.</p>
          <p className="mx-auto mt-1 max-w-xs text-sm text-[#bdbdbd]">Ide pertama biasanya yang paling berani. Tempel satu di atas.</p>
        </div>
      ) : (
        <ul className="ui-card-black mt-4 grid grid-cols-2 gap-3 p-4 sm:grid-cols-3">
          {notes.map((note) => (
            <li
              key={note.id}
              className="relative flex min-h-[140px] flex-col rounded-[20px] p-3.5 pt-4 text-[var(--ink)]"
              style={{ backgroundColor: NOTE_HEX[note.color] }}
            >
              <span className="absolute -top-1.5 left-1/2 h-3.5 w-3.5 -translate-x-1/2 rounded-full bg-[var(--ink)] ring-2 ring-white" />
              {editing?.id === note.id ? (
                <>
                  <textarea
                    maxLength={LIMITS.note} required
                    aria-label="Isi catatan"
                    value={editing.text}
                    onChange={(event) => setEditing({ ...editing, text: event.target.value })}
                    rows={3}
                    className="w-full resize-none rounded-lg bg-white/60 px-2 py-1.5 text-sm outline-none"
                  />
                  <div className="mt-2 flex gap-1.5">
                    {NOTE_COLORS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        aria-label={`Ganti warna jadi ${c.label}`}
                        onClick={() => setEditing({ ...editing, color: c.id })}
                        className={`h-6 w-6 rounded-full border ${editing.color === c.id ? "border-[var(--ink)] ring-2 ring-white" : "border-black/20"}`}
                        style={{ backgroundColor: NOTE_HEX[c.id] }}
                      />
                    ))}
                  </div>
                  <div className="mt-auto flex gap-1.5 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (!editing.text.trim()) {
                          setError("Catatannya jangan dikosongkan — copot saja kalau sudah tidak perlu.");
                          return;
                        }
                        update.mutate({ ...editing, text: editing.text.trim() });
                      }}
                      className="min-h-9 rounded-full bg-[var(--ink)] px-3.5 py-2 text-xs font-extrabold text-white"
                    >
                      Simpan
                    </button>
                    <button type="button" onClick={() => setEditing(null)} className="min-h-9 rounded-full bg-black/10 px-3.5 py-2 text-xs font-extrabold">
                      Batal
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="whitespace-pre-wrap break-words text-[14px] font-semibold leading-snug">{note.text}</p>
                  <p className="mt-auto pt-2 text-[11px] font-semibold text-black/45">
                    {new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(note.createdAt))}
                  </p>
                  <div className="mt-1.5 flex gap-1.5">
                    <button type="button" aria-label={`Ubah catatan: ${note.text.slice(0, 40)}`} onClick={() => setEditing({ id: note.id, text: note.text, color: note.color })} className="min-h-9 rounded-full bg-black/10 px-3.5 py-2 text-xs font-extrabold active:scale-95">
                      Ubah
                    </button>
                    <button type="button" aria-label={`Copot catatan: ${note.text.slice(0, 40)}`} onClick={() => remove.mutate(note.id)} className="min-h-9 rounded-full bg-black/10 px-3.5 py-2 text-xs font-extrabold text-[var(--ink)] active:scale-95">
                      Copot
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ChoiceRow<T extends string>({ options, value, onChange }: { options: Array<{ id: T; label: string }>; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={`min-h-11 rounded-full px-4 py-2.5 text-[13px] font-extrabold active:scale-95 ${value === o.id ? "bg-[var(--ink)] text-white" : "bg-[var(--chip)] text-[var(--text)]"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Field({ label: labelText, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mt-4">
      <p className="mb-2 text-[13px] font-extrabold text-[var(--ink)]">{labelText}</p>
      {children}
    </div>
  );
}

const INPUT_CLASS =
  "min-h-12 w-full rounded-[20px] border border-[var(--border)] bg-[var(--surface-soft)] px-4 py-3 text-[15px] font-semibold text-[var(--text)] outline-none placeholder:font-semibold placeholder:text-[var(--dim)] focus:border-[var(--ink)] focus:ring-2 focus:ring-[var(--ink)]";

function EmployeeEditor({
  initial,
  provider,
  skills,
  mcpServers,
  capabilities,
  focusSkills = false,
  onCancel,
  onSaved,
}: {
  initial: Employee | null;
  provider: HarnessStatus;
  skills: Skill[];
  mcpServers: McpServer[];
  capabilities?: ModelCapabilities;
  focusSkills?: boolean;
  onCancel: () => void;
  onSaved: (employee: Employee, created: boolean) => void;
}) {
  const [source, setSource] = useState<"library" | "upload">(initial?.character.type ?? "library");
  const [libraryId, setLibraryId] = useState(
    initial?.character.type === "library" ? initial.character.id : (CHARACTER_LIBRARY[0]?.id ?? "robot-muse"),
  );
  const [imageDataUrl, setImageDataUrl] = useState(
    initial?.character.type === "upload" ? initial.character.imageDataUrl : "",
  );
  const [name, setName] = useState(initial?.name ?? "");
  const [role, setRole] = useState(initial?.role ?? "");
  const [jobdesk, setJobdesk] = useState(initial?.jobdesk ?? "");
  const [harnessId, setHarnessId] = useState<string>(initial?.harnessId ?? "");
  const [permissionMode, setPermissionMode] = useState<string>(initial?.permissionMode ?? "");
  const [memory, setMemory] = useState(initial?.memory ?? "");
  const [workspace, setWorkspace] = useState(initial?.workspace ?? "");
  const [skillIds, setSkillIds] = useState<string[]>(initial?.skillIds ?? []);
  const [mcpTools, setMcpTools] = useState<string[]>(initial?.mcpTools ?? []);
  const [capabilityOverride, setCapabilityOverride] = useState<CapabilityOverride>(
    initial?.capabilityOverride ?? { image: null, file: null, voice: null },
  );
  const toggle = (list: string[], set: (next: string[]) => void, id: string) =>
    set(list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);
  const [error, setError] = useState("");
  const [imageBusy, setImageBusy] = useState(false);
  const skillsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!focusSkills) return;
    const id = setTimeout(() => skillsRef.current?.scrollIntoView({ block: "start" }), 60);
    return () => clearTimeout(id);
  }, [focusSkills]);

  const save = useMutation({
    mutationFn: async (input: EmployeeInput) =>
      initial ? await api.updateEmployee(initial.id, input) : await api.addEmployee(input),
    onSuccess: ({ employee }) => onSaved(employee, !initial),
    onError: (e) => setError(errorMessage(e, "Karyawan gagal disimpan. Coba lagi ya.")),
  });

  const chooseImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImageBusy(true);
    setError("");
    try {
      setImageDataUrl(await characterImageFromFile(file));
      setSource("upload");
    } catch (e) {
      setError(errorMessage(e, "Gambarnya gagal dibaca. Coba file lain ya."));
    } finally {
      setImageBusy(false);
    }
  };

  return (
    <form
      className="ui-card p-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) {
          setError("Nama karyawannya belum diisi.");
          return;
        }
        if (jobdesk.trim().length < 3) {
          setError("Jobdesk-nya belum diisi. Tulis pekerjaan dan batas tanggung jawabnya ya.");
          return;
        }
        if (source === "upload" && !imageDataUrl) {
          setError("Gambar karakternya belum dipilih.");
          return;
        }
        setError("");
        save.mutate({
          name: name.trim(),
          role: role.trim(),
          jobdesk: jobdesk.trim(),
          character:
            source === "library"
              ? { type: "library", id: libraryId }
              : { type: "upload", imageDataUrl },
          harnessId: (harnessId || null) as BrainId | null,
          permissionMode: (permissionMode || null) as PermissionMode | null,
          memory: memory.trim(),
          workspace: workspace.trim(),
          skillIds,
          mcpTools,
          capabilityOverride,
        });
      }}
    >
      <p className="text-sm leading-snug text-[var(--dim)]">
        Pustaka hanya berisi karakter. Nama, jabatan, dan jobdesk tidak dibawakan dari kantor mana pun — semuanya kamu yang menentukan.
      </p>

      <Field label="Sumber karakter">
        <ChoiceRow
          options={[
            { id: "library", label: "Pustaka karakter" },
            { id: "upload", label: "Upload sendiri" },
          ]}
          value={source}
          onChange={setSource}
        />
      </Field>

      {source === "library" ? (
        <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4" role="group" aria-label="Pustaka karakter">
          {CHARACTER_LIBRARY.map((character) => (
            <button
              key={character.id}
              type="button"
              aria-label={`Pilih ${character.label}`}
              aria-pressed={libraryId === character.id}
              onClick={() => setLibraryId(character.id)}
              className={`rounded-[20px] border-2 px-1 py-2 text-center active:scale-95 ${
                libraryId === character.id
                  ? "border-[var(--ink)] bg-white ui-shadow-soft"
                  : "border-transparent bg-[var(--chip)]"
              }`}
            >
              <Avatar look={character.look} bg={avatarBg(character.id)} className="mx-auto h-20 w-[64px] rounded-xl sm:w-[68px]" />
              <span className="mt-1 block text-[11.5px] font-bold leading-tight text-[var(--text)]">{character.label}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="ui-inner-card mt-3 p-4">
          <div className="flex flex-wrap items-center gap-4">
            {imageDataUrl ? (
              <Avatar
                look={{ ...GENERIC_LOOK, imageUrl: imageDataUrl }}
                bg="#ece5d9"
                className="h-32 w-28 shrink-0 rounded-[20px]"
              />
            ) : (
              <div className="grid h-32 w-28 shrink-0 place-items-center rounded-[20px] bg-[var(--chip)] text-[var(--dim)]" aria-hidden="true"><Icon d={ICONS.karakter} size={34} /></div>
            )}
            <div className="min-w-[190px] flex-1">
              <p className="font-bold text-[var(--text)]">Gambar karakter sendiri</p>
              <p className="mt-1 text-[13px] leading-snug text-[var(--dim)]">
                Paling rapi memakai gambar satu karakter tampak penuh, latar transparan, PNG atau WebP. Gambar diperkecil otomatis dan disimpan lokal.
              </p>
              <label className="mt-3 inline-flex cursor-pointer items-center gap-1.5 min-h-11 rounded-full bg-[var(--ink)] px-4 py-2.5 text-sm font-extrabold text-white active:scale-95">
                <Icon d={ICONS.upload} size={16} />
                {imageBusy ? "Mengolah gambar…" : imageDataUrl ? "Ganti gambar" : "Pilih gambar"}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  aria-label="Upload gambar karakter karyawan"
                  disabled={imageBusy}
                  onChange={chooseImage}
                  className="sr-only"
                />
              </label>
            </div>
          </div>
        </div>
      )}

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="employee-name" className="text-[13px] font-extrabold text-[var(--ink)]">
            Nama karyawan
          </label>
          <input
            id="employee-name"
            aria-label="Nama karyawan"
            maxLength={LIMITS.name}
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Nama yang kamu pilih"
            className={`${INPUT_CLASS} mt-1.5`}
          />
        </div>
        <div>
          <label htmlFor="employee-role" className="text-[13px] font-extrabold text-[var(--ink)]">
            Jabatan <span className="normal-case">(boleh kosong)</span>
          </label>
          <input
            id="employee-role"
            aria-label="Jabatan karyawan"
            maxLength={LIMITS.role}
            value={role}
            onChange={(event) => setRole(event.target.value)}
            placeholder="Misalnya: Admin, Akuntan, Marketing"
            className={`${INPUT_CLASS} mt-1.5`}
          />
        </div>
      </div>

      <label htmlFor="employee-jobdesk" className="mt-4 block text-[13px] font-extrabold text-[var(--ink)]">
        Jobdesk
      </label>
      <textarea
        id="employee-jobdesk"
        aria-label="Jobdesk karyawan"
        maxLength={LIMITS.jobdesk}
        required
        value={jobdesk}
        onChange={(event) => setJobdesk(event.target.value)}
        placeholder="Contoh: Mengurus administrasi, merapikan catatan rapat, dan membuat daftar tindak lanjut. Selalu tanya kalau datanya belum lengkap."
        rows={5}
        className={`${INPUT_CLASS} mt-1.5 resize-none leading-relaxed`}
      />
      <p className="mt-1.5 text-[12.5px] leading-snug text-[var(--dim)]">
        Jobdesk ini dipakai saat karyawan diajak ngobrol, diberi tugas, dan ikut rapat. Tulis juga gaya jawaban atau batasnya kalau perlu.
      </p>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="employee-harness" className="text-[13px] font-extrabold text-[var(--ink)]">
            Otak (harness)
          </label>
          <select
            id="employee-harness"
            aria-label="Otak karyawan"
            value={harnessId}
            onChange={(event) => setHarnessId(event.target.value)}
            className={`${INPUT_CLASS} mt-1.5`}
          >
            <option value="">Ikuti harness utama ({provider.label} · {provider.connection.label})</option>
            {BRAIN_OPTIONS.map((brain) => (
              <option key={brain.id} value={brain.id}>
                {brain.label} · {provider.brains[brain.id].connection.label} — {brain.group}
              </option>
            ))}
          </select>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <HarnessConnectionPill
              connection={provider.brains[(harnessId || provider.mainHarness) as BrainId].connection}
            />
            <span className="text-[12px] font-semibold text-[var(--dim)]">
              {provider.brains[(harnessId || provider.mainHarness) as BrainId].label}
              {harnessId ? "" : " · utama"}
            </span>
          </div>
          <p className="mt-1 text-[12px] leading-snug text-[var(--dim)]">
            Karyawan baru otomatis memakai harness utama. Ganti di sini kalau karyawan ini otaknya mau beda sendiri.
          </p>
        </div>
        <div>
          <label htmlFor="employee-permission" className="text-[13px] font-extrabold text-[var(--ink)]">
            Izin alat
          </label>
          <select
            id="employee-permission"
            aria-label="Izin alat karyawan"
            value={permissionMode}
            onChange={(event) => setPermissionMode(event.target.value)}
            className={`${INPUT_CLASS} mt-1.5`}
          >
            <option value="">Ikuti pengaturan kantor</option>
            {PERMISSION_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
          <p className="mt-1 text-[12px] leading-snug text-[var(--dim)]">
            Tugas berbahaya tetap selalu minta izin, apa pun pilihannya.
          </p>
        </div>
      </div>

      <Field label="Kemampuan model di chat">
        <p className="mb-3 text-[12.5px] font-semibold leading-snug text-[var(--dim)]">
          {capabilities
            ? `${capabilities.brainLabel}${capabilities.model ? ` · ${capabilities.model}` : ""}. Deteksi: gambar ${capabilities.detected.image ? "bisa" : "tidak"}, file ${capabilities.detected.file ? "bisa" : "tidak"}, voice ${capabilities.detected.voice ? "bisa" : "tidak"}. ${capabilities.note}`
            : "Setelah karyawan disimpan, nexoffice mendeteksi kemampuan dari provider dan nama modelnya secara konservatif. Koreksi di sini kalau model baru belum dikenal."}
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          {([
            ["image", "Gambar"],
            ["file", "File"],
            ["voice", "Voice"],
          ] as const).map(([id, label]) => (
            <div key={id}>
              <label htmlFor={`employee-capability-${id}`} className="text-[12.5px] font-extrabold">
                {label}
              </label>
              <select
                id={`employee-capability-${id}`}
                aria-label={`Koreksi kemampuan ${label.toLowerCase()} karyawan`}
                value={capabilityOverride[id] === null ? "otomatis" : capabilityOverride[id] ? "bisa" : "tidak"}
                onChange={(event) => setCapabilityOverride((current) => ({
                  ...current,
                  [id]: event.target.value === "otomatis" ? null : event.target.value === "bisa",
                }))}
                className={`${INPUT_CLASS} mt-1.5`}
              >
                <option value="otomatis">Otomatis</option>
                <option value="bisa">Bisa</option>
                <option value="tidak">Tidak bisa</option>
              </select>
            </div>
          ))}
        </div>
        <p className="mt-2 text-[12px] font-semibold leading-snug text-[var(--dim)]">
          Gambar hanya dikirim kalau kemampuan gambar menyala. Dokumen diekstrak menjadi teks lokal. Balasan voice diputar dengan suara perangkat dan hanya ditawarkan untuk model yang ditandai bisa voice.
        </p>
      </Field>

      <label htmlFor="employee-workspace" className="mt-4 block text-[13px] font-extrabold text-[var(--ink)]">
        Folder kerja <span className="normal-case">(boleh kosong)</span>
      </label>
      <input
        id="employee-workspace"
        aria-label="Folder kerja karyawan"
        maxLength={500}
        value={workspace}
        onChange={(event) => setWorkspace(event.target.value)}
        placeholder="Kosong = subfolder sendiri di folder kerja kantor"
        className={`${INPUT_CLASS} mt-1.5 font-game`}
      />

      <div ref={skillsRef} className="scroll-mt-4">
      <Field label="Skill terpasang">
        <p className="mb-2 text-[12.5px] leading-snug text-[var(--dim)]">
          Instruksi skill yang dipilih ikut dibaca karyawan ini, dan alat MCP di dalam skill ikut
          terpasang. Skill sendiri dibuat di tab Skill di Alat.
        </p>
        <div className="grid gap-2">
          {skills.map((skill) => (
            <label
              key={skill.id}
              className={`flex cursor-pointer items-start gap-2.5 rounded-[20px] border-2 px-3.5 py-2.5 ${
                skillIds.includes(skill.id)
                  ? "border-[var(--ink)] bg-white"
                  : "border-transparent bg-[var(--chip)]"
              }`}
            >
              <input
                type="checkbox"
                aria-label={`Pasang skill ${skill.name}`}
                checked={skillIds.includes(skill.id)}
                onChange={() => toggle(skillIds, setSkillIds, skill.id)}
                className="mt-1 h-5 w-5 shrink-0 accent-black"
              />
              <span className="min-w-0 flex-1">
                <span className="text-[14px] font-bold text-[var(--text)]">
                  {skill.name}
                  {skill.example && (
                    <span className="ml-2 rounded-full bg-[var(--chip)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--dim)]">
                      contoh
                    </span>
                  )}
                </span>
                {skill.description && (
                  <span className="block text-[12.5px] font-semibold leading-snug text-[var(--dim)]">
                    {skill.description}
                  </span>
                )}
              </span>
            </label>
          ))}
        </div>
      </Field>

      <Field label="Alat MCP karyawan ini">
        {mcpServers.every((server) => server.tools.length === 0) ? (
          <p className="text-[12.5px] leading-snug text-[var(--dim)]">
            Belum ada alat MCP di kantor. Sambungkan satu dari MCP Katalog di Alat,
            lalu alatnya bisa dipilih di sini. Alat kantor bawaan — file dan terminal di
            folder kerjanya — tetap ada, sesuai mode izin.
          </p>
        ) : (
          <>
            <p className="mb-2 text-[12.5px] leading-snug text-[var(--dim)]">
              Karyawan ini hanya melihat alat MCP yang dicentang di sini atau yang ada di
              skill-nya. Yang berbahaya selalu minta izinmu, apa pun mode izinnya.
            </p>
            <div className="grid gap-3">
              {mcpServers.filter((server) => server.tools.length > 0).map((server) => (
                <div key={server.id}>
                  <p className="text-[12px] font-bold text-[var(--text)]">
                    {server.name}{" "}
                    <span className="font-semibold text-[var(--dim)]">
                      ({server.transport === "stdio" ? "stdio lokal" : "HTTP"})
                    </span>
                  </p>
                  <div className="mt-1.5 grid gap-1.5">
                    {server.tools.map((tool) => (
                      <label
                        key={tool.key}
                        className={`flex cursor-pointer items-start gap-2.5 rounded-[20px] border-2 px-3.5 py-2.5 ${
                          mcpTools.includes(tool.key)
                            ? "border-[var(--ink)] bg-white"
                            : "border-transparent bg-[var(--chip)]"
                        }`}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Izinkan alat MCP ${tool.name} dari ${server.name}`}
                          checked={mcpTools.includes(tool.key)}
                          onChange={() => toggle(mcpTools, setMcpTools, tool.key)}
                          className="mt-1 h-5 w-5 shrink-0 accent-black"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="font-game text-[13px] font-bold text-[var(--text)]">{tool.name}</span>
                            <ToolLevelBadge level={tool.level} />
                          </span>
                          {tool.description && (
                            <span className="mt-0.5 block text-[12.5px] font-semibold leading-snug text-[var(--dim)]">
                              {tool.description}
                            </span>
                          )}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </Field>
      </div>

      <label htmlFor="employee-memory" className="mt-4 block text-[13px] font-extrabold text-[var(--ink)]">
        Memori karyawan
      </label>
      <textarea
        id="employee-memory"
        aria-label="Memori karyawan"
        maxLength={12000}
        value={memory}
        onChange={(event) => setMemory(event.target.value)}
        placeholder="Yang harus diingat karyawan ini. Hasil tugasnya ditambahkan sendiri ke sini; kamu bisa mengedit atau menghapusnya kapan saja."
        rows={4}
        className={`${INPUT_CLASS} mt-1.5 resize-none leading-relaxed`}
      />

      {error && <p role="alert" className="mt-3 text-sm font-semibold text-[var(--ink)]">{error}</p>}
      <div className="mt-5 flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-full bg-[var(--chip)] px-5 py-3 text-sm font-bold text-[var(--text)] active:scale-95"
        >
          Batal
        </button>
        <button
          type="submit"
          disabled={save.isPending || imageBusy}
          className="flex-1 rounded-full bg-[var(--ink)] px-5 py-3 text-[15px] font-extrabold text-white active:scale-[0.98] disabled:opacity-55"
        >
          {save.isPending ? "Menyimpan…" : initial ? "Simpan perubahan" : "Masukkan ke kantor"}
        </button>
      </div>
    </form>
  );
}

type BrainFormDraft = {
  model: string;
  baseUrl: string;
  format: string;
  command: string;
  agentId: string;
  automationDir: string;
  apiKey: string;
  clearApiKey: boolean;
};
type HarnessForm = {
  mainHarness: BrainId;
  permissionMode: PermissionMode;
  workspaceRoot: string;
  officeMemory: string;
  brains: Record<BrainId, BrainFormDraft>;
};

const BRAIN_HELP: Record<BrainId, string> = {
  openai: "API key dan nama model dari akun OpenAI-mu.",
  anthropic: "API key dan nama model dari akun Anthropic-mu.",
  gemini: "API key dan nama model dari Google AI Studio.",
  openrouter: "Satu kunci OpenRouter untuk banyak model.",
  custom:
    "Provider apa pun dengan base URL sendiri — Ollama, LM Studio, gateway kantor, DeepSeek, dan sejenisnya. Pilih format yang ia pakai.",
  "claude-code":
    "Menjalankan Claude Code yang sudah terpasang dan sudah login di komputer ini. Tidak ada API key di kantor; login tetap milik CLI-nya.",
  codex:
    "Menjalankan Codex yang sudah terpasang dan sudah login di komputer ini, dalam sandbox read-only. Aksi file lewat alat nexoffice yang ada kartu izinnya.",
  opencode:
    "Menjalankan OpenCode yang sudah terpasang dan sudah login di komputer ini, dengan agent plan. Aksi file lewat alat nexoffice.",
  hermes:
    "API server resmi Hermes Agent. Nyalakan API_SERVER_ENABLED=true dan isi API_SERVER_KEY di ~/.hermes/.env, jalankan hermes gateway, lalu tempel kuncinya di sini.",
  openclaw:
    "HTTP API resmi OpenClaw Gateway. Nyalakan gateway.http.endpoints.chatCompletions.enabled di konfigurasi OpenClaw; kuncinya token gateway, dan model memilih agent-nya (misalnya openclaw/default).",
  openbot:
    "Local scripts API resmi OpenBot. Nyalakan Local scripts untuk agent-nya di OpenBot (pengaturan agent → Permissions), lalu isi nama atau id agent itu. Token dibaca server lokal dari file OpenBot saat tugas jalan dan tidak disimpan di sini.",
  generic:
    "Adapter untuk harness lain yang punya endpoint HTTP OpenAI- atau Anthropic-compatible. Isi endpoint dan formatnya sendiri.",
};

function harnessFormFromSettings(settings: HarnessSettings): HarnessForm {
  return {
    mainHarness: settings.mainHarness,
    permissionMode: settings.permissionMode,
    workspaceRoot: settings.workspaceRoot,
    officeMemory: settings.officeMemory,
    brains: Object.fromEntries(
      BRAIN_OPTIONS.map((brain) => {
        const saved = settings.brains[brain.id];
        return [
          brain.id,
          {
            model: saved.model,
            baseUrl: saved.baseUrl,
            format: saved.format === "anthropic" ? "anthropic" : "openai",
            command: saved.command,
            agentId: saved.agentId,
            automationDir: saved.automationDir,
            apiKey: "",
            clearApiKey: false,
          },
        ];
      }),
    ) as Record<BrainId, BrainFormDraft>,
  };
}

function HarnessSettingsPanel({
  onChanged,
  showToast,
}: {
  onChanged: () => void;
  showToast: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: ["harness"],
    queryFn: () => api.getHarness(),
  });
  const [form, setForm] = useState<HarnessForm | null>(null);
  const [selected, setSelected] = useState<BrainId>("openai");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (settings.data && !form) {
      setForm(harnessFormFromSettings(settings.data));
      setSelected(settings.data.mainHarness);
    }
  }, [settings.data, form]);

  const save = useMutation({
    mutationFn: async (value: HarnessForm) => {
      const saved = await api.saveHarness({
        mainHarness: value.mainHarness,
        permissionMode: value.permissionMode,
        workspaceRoot: value.workspaceRoot,
        brains: value.brains,
      });
      await api.saveOfficeMemory(value.officeMemory);
      return { ...saved, officeMemory: value.officeMemory };
    },
    onSuccess: (data) => {
      queryClient.setQueryData(["harness"], data);
      setForm(harnessFormFromSettings(data));
      setError("");
      setNotice("Pengaturan harness dan memori kantor tersimpan lokal. Kunci tidak ditampilkan lagi di browser.");
      onChanged();
      showToast("Pengaturan harness tersimpan lokal.");
    },
    onError: (e) => {
      setNotice("");
      setError(errorMessage(e, "Pengaturan harness gagal disimpan."));
    },
  });

  const test = useMutation({
    mutationFn: () => {
      if (!form) throw new Error("Pengaturan harness belum siap.");
      return api.testBrain({ brain: selected, ...form.brains[selected] });
    },
    onSuccess: (data) => {
      setError("");
      setNotice(data.message);
      void settings.refetch();
      onChanged();
    },
    onError: (e) => {
      setNotice("");
      setError(errorMessage(e, "Tes koneksi gagal."));
      void settings.refetch();
      onChanged();
    },
  });

  if (settings.isPending || (!form && !settings.isError)) {
    return <p className="text-sm font-semibold text-[var(--dim)]">Membuka pengaturan harness…</p>;
  }
  if (settings.isError || !settings.data || !form) {
    return (
      <div className="rounded-3xl bg-[var(--surface-soft)] ring-1 ring-[var(--ink)] p-4">
        <p className="font-bold text-[var(--text)]">Pengaturan harness belum bisa dibuka.</p>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Pastikan server lokal nexoffice masih jalan, lalu coba lagi.
        </p>
        <button
          type="button"
          onClick={() => settings.refetch()}
          className="mt-3 min-h-11 rounded-full bg-[var(--ink)] px-4 py-2.5 text-sm font-extrabold text-white active:scale-95"
        >
          Coba lagi
        </button>
      </div>
    );
  }

  const draft = form.brains[selected];
  const saved = settings.data.brains[selected];
  const update = (patch: Partial<BrainFormDraft>) => {
    setForm((current) =>
      current
        ? {
            ...current,
            brains: {
              ...current.brains,
              [selected]: { ...current.brains[selected], ...patch },
            },
          }
        : current,
    );
    setNotice("");
    setError("");
  };
  const groups = ["API provider", "Agent CLI lokal", "Harness eksternal"] as const;
  const keyLabel =
    selected === "hermes"
      ? "API_SERVER_KEY Hermes"
      : selected === "openclaw"
        ? "Token gateway OpenClaw"
        : "API key";

  const mainSaved = settings.data.brains[form.mainHarness];
  const mainDraft = form.brains[form.mainHarness];
  const permissionLabel =
    PERMISSION_OPTIONS.find((option) => option.id === form.permissionMode)?.label ?? form.permissionMode;
  const connectedBrains = Object.values(settings.data.brains).filter(
    (brain) => brain.connection.state === "terhubung",
  );
  const draftChanged =
    draft.model !== saved.model ||
    draft.baseUrl !== saved.baseUrl ||
    draft.format !== (saved.format === "anthropic" ? "anthropic" : "openai") ||
    draft.command !== saved.command ||
    draft.agentId !== saved.agentId ||
    draft.automationDir !== saved.automationDir ||
    Boolean(draft.apiKey) ||
    draft.clearApiKey;
  const mainChanged = form.mainHarness !== settings.data.mainHarness;

  return (
    <div>
      {connectedBrains.length === 0 && (
        <section aria-label="Belum ada harness tersambung" className="ui-card mb-4 p-5">
          <span className="grid h-12 w-12 place-items-center rounded-[14px] bg-[var(--office-blue-soft)] text-[var(--office-blue)]" aria-hidden="true">
            <Icon d={ICONS.cpu} size={21} />
          </span>
          <h3 className="mt-4 text-[22px] font-extrabold tracking-[-0.03em]">Belum ada harness yang terhubung.</h3>
          <p className="mt-2 max-w-2xl text-sm font-semibold leading-relaxed text-[var(--dim)]">
            Pilih satu dari 12 jalur di bawah, isi hanya yang jalur itu butuhkan, tes koneksinya, lalu simpan. Kolom yang lengkap saja ditandai Belum dites, bukan Terhubung. Karyawan belum bisa mengerjakan tugas sampai harness utamanya lengkap, tetapi kantor, tim, papan, dan pengaturan tetap bisa kamu siapkan.
          </p>
          <div className="mt-4 flex flex-wrap gap-1.5" aria-label="Jenis jalur harness">
            <span className="ui-pill ui-pill-blue">API provider</span>
            <span className="ui-pill ui-pill-teal">Agent CLI lokal</span>
            <span className="ui-pill ui-pill-wood">Harness eksternal</span>
          </div>
        </section>
      )}
      <section aria-label="Ringkasan harness" className="ui-card-black p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <p className="ui-card-label text-[#bdbdbd]">Harness utama</p>
            <h3 className="ui-wrap-text mt-2 text-[26px] font-extrabold tracking-[-0.04em]">{mainSaved.label}</h3>
            <p className="ui-wrap-text mt-2 text-[13px] font-semibold text-[#bdbdbd]">
              {mainDraft.model || "Model bawaan atau belum diisi"}
            </p>
            {mainChanged && (
              <p className="ui-wrap-text mt-1.5 text-[12px] font-bold text-white">
                Pilihan utama ini belum disimpan.
              </p>
            )}
          </div>
          <HarnessConnectionPill connection={mainSaved.connection} />
        </div>
        <div className="mt-5 flex flex-wrap items-end justify-between gap-3 border-t border-white/15 pt-4">
          <div className="min-w-0">
            <p className="ui-stat-number">{connectedBrains.length}</p>
            <p className="ui-wrap-text mt-1 text-[12px] font-bold text-[#bdbdbd]">
              dari {BRAIN_OPTIONS.length} harness terhubung
              {connectedBrains.length ? `: ${connectedBrains.map((brain) => brain.label).join(", ")}` : ""}
            </p>
          </div>
          <span className="ui-pill bg-white/12 text-white">Izin: {permissionLabel}</span>
        </div>
      </section>
      <p className="mt-4 text-sm leading-snug text-[var(--dim)]">
        Kantor ini punya satu <strong className="text-[var(--text)]">harness utama</strong> — semua
        karyawan baru otomatis memakainya. Otak karyawan tertentu bisa diganti sendiri dari panel Tim,
        jadi satu kantor bisa isinya campuran API, Claude Code, Codex, OpenCode, Hermes, OpenClaw, dan
        OpenBot. Kunci disimpan server lokal di{" "}
        <span className="font-game text-[12.5px]">data/config.json</span>, masuk .gitignore, dan tidak
        pernah dikirim balik ke halaman ini. Status tiap jalur berasal dari konfigurasi tersimpan dan
        tes atau panggilan terakhir untuk konfigurasi persis itu; konfigurasi yang berubah mulai
        Belum dites lagi.
      </p>

      {groups.map((group) => (
        <div key={group} className="mt-4">
          <p className="text-[13px] font-extrabold text-[var(--ink)]">{group}</p>
          <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label={group}>
            {BRAIN_OPTIONS.filter((brain) => brain.group === group).map((brain) => {
              const item = settings.data.brains[brain.id];
              const isMain = form.mainHarness === brain.id;
              return (
                <button
                  key={brain.id}
                  type="button"
                  aria-label={`Atur ${brain.label}${isMain ? ", harness utama" : ""}, ${item.connection.label}`}
                  aria-pressed={selected === brain.id}
                  onClick={() => {
                    setSelected(brain.id);
                    setNotice("");
                    setError("");
                  }}
                  className={`relative min-h-[68px] rounded-[20px] border-2 px-3.5 py-3 text-left active:scale-95 ${
                    selected === brain.id
                      ? "border-[var(--ink)] bg-white ui-shadow-soft"
                      : "border-transparent bg-[var(--chip)]"
                  }`}
                >
                  <span className="ui-wrap-text block text-[13.5px] font-bold text-[var(--text)]">
                    {brain.label}
                  </span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <HarnessConnectionPill connection={item.connection} />
                    {isMain && <span className="ui-pill ui-pill-black">Utama</span>}
                  </span>
                  <span className="ui-wrap-text mt-1.5 block text-[11px] font-semibold text-[var(--dim)]">
                    {brain.note}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}

      <section aria-label={`Pengaturan ${saved.label}`} className="mt-4 ui-card p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="min-w-0 flex-1 text-[18px] font-extrabold text-[var(--text)]">{saved.label}</h3>
          {form.mainHarness === selected ? (
            <span className="ui-pill ui-pill-black">Harness utama</span>
          ) : (
            <button
              type="button"
              onClick={() => setForm({ ...form, mainHarness: selected })}
              className="min-h-10 rounded-full bg-[var(--ink)] px-4 py-2 text-[12.5px] font-extrabold text-white active:scale-95"
            >
              Jadikan harness utama
            </button>
          )}
        </div>
        <p className="mt-1.5 text-[13px] leading-snug text-[var(--dim)]">{BRAIN_HELP[selected]}</p>
        <div className="mt-3 rounded-[14px] bg-[var(--surface-soft)] px-4 py-3" role="status">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12.5px] font-extrabold text-[var(--gray-strong)]">Status tersimpan</span>
            <HarnessConnectionPill connection={saved.connection} />
            {saved.connection.checkedAt && (
              <span className="text-[11.5px] font-semibold text-[var(--dim)]">
                {saved.connection.source === "tes" ? "Tes" : "Panggilan"} terakhir {taskTime(saved.connection.checkedAt)}
              </span>
            )}
          </div>
          <p className="ui-wrap-text mt-1.5 text-[12.5px] font-semibold text-[var(--dim)]">
            {saved.connection.detail}
          </p>
          {draftChanged && (
            <p className="ui-wrap-text mt-1.5 text-[12.5px] font-bold text-[var(--gray-strong)]">
              Formulir ini punya perubahan yang belum disimpan. Status di atas masih untuk konfigurasi tersimpan; tes lalu simpan supaya status barunya berlaku.
            </p>
          )}
        </div>

        {saved.kind === "cli" ? (
          <>
            <label htmlFor="brain-command" className="mt-4 block text-[13px] font-bold text-[var(--text)]">
              Perintah CLI
            </label>
            <input
              id="brain-command"
              aria-label={`Perintah ${saved.label}`}
              maxLength={500}
              value={draft.command}
              onChange={(event) => update({ command: event.target.value })}
              className={`${INPUT_CLASS} mt-1.5 font-game`}
            />
            <p className="mt-1 text-[12px] text-[var(--dim)]">
              Nama perintahnya saja kalau sudah ada di PATH, atau path lengkapnya. Tes koneksi hanya
              menjalankan --version, tidak memakai kuota.
            </p>
            <label htmlFor="brain-model" className="mt-4 block text-[13px] font-bold text-[var(--text)]">
              Model <span className="font-semibold text-[var(--dim)]">(boleh kosong — pakai bawaan CLI)</span>
            </label>
            <input
              id="brain-model"
              aria-label={`Model ${saved.label}`}
              maxLength={LIMITS.model}
              value={draft.model}
              onChange={(event) => update({ model: event.target.value })}
              className={`${INPUT_CLASS} mt-1.5`}
            />
          </>
        ) : saved.kind === "openbot" ? (
          <>
            <label htmlFor="brain-agent" className="mt-4 block text-[13px] font-bold text-[var(--text)]">
              Nama atau id agent OpenBot
            </label>
            <input
              id="brain-agent"
              aria-label="Nama atau id agent OpenBot"
              maxLength={200}
              value={draft.agentId}
              onChange={(event) => update({ agentId: event.target.value })}
              placeholder="Nama agent yang Local scripts-nya menyala"
              className={`${INPUT_CLASS} mt-1.5`}
            />
            <label htmlFor="brain-automation" className="mt-4 block text-[13px] font-bold text-[var(--text)]">
              Folder automation <span className="font-semibold text-[var(--dim)]">(boleh kosong — dicari sendiri)</span>
            </label>
            <input
              id="brain-automation"
              aria-label="Folder automation OpenBot"
              maxLength={500}
              value={draft.automationDir}
              onChange={(event) => update({ automationDir: event.target.value })}
              className={`${INPUT_CLASS} mt-1.5 font-game`}
            />
          </>
        ) : (
          <>
            <label htmlFor="brain-key" className="mt-4 block text-[13px] font-bold text-[var(--text)]">
              {keyLabel}
            </label>
            <input
              id="brain-key"
              aria-label={keyLabel}
              type="password"
              autoComplete="off"
              maxLength={LIMITS.apiKey}
              value={draft.apiKey}
              onChange={(event) => update({ apiKey: event.target.value, clearApiKey: false })}
              placeholder={saved.hasApiKey ? "Sudah tersimpan — isi hanya kalau mau mengganti" : "Tempel kuncinya di sini"}
              className={`${INPUT_CLASS} mt-1.5`}
            />
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-[var(--dim)]">
              {saved.hasApiKey
                ? saved.apiKeySource === "env"
                  ? "Kunci terbaca dari environment variable."
                  : "Kunci tersimpan lokal dan tidak ditampilkan lagi."
                : saved.kind === "api"
                  ? "Belum ada kunci tersimpan."
                  : "Boleh kosong hanya kalau endpoint-nya memang tanpa kunci."}
              {saved.hasApiKey && saved.apiKeySource === "file" && (
                <button
                  type="button"
                  onClick={() => update({ apiKey: "", clearApiKey: true })}
                  className="rounded-full bg-[var(--chip)] px-2.5 py-1 font-bold text-[var(--ink)] active:scale-95"
                >
                  {draft.clearApiKey ? "Kunci akan dihapus saat disimpan" : "Hapus kunci"}
                </button>
              )}
            </p>
            {saved.kind === "custom" && (
              <>
                <p className="mt-4 text-[13px] font-bold text-[var(--text)]">Format endpoint</p>
                <div className="mt-1.5">
                  <ChoiceRow
                    options={[
                      { id: "openai", label: "OpenAI-compatible" },
                      { id: "anthropic", label: "Anthropic-compatible" },
                    ]}
                    value={draft.format === "anthropic" ? "anthropic" : "openai"}
                    onChange={(format) => update({ format })}
                  />
                </div>
              </>
            )}
            <label htmlFor="brain-model" className="mt-4 block text-[13px] font-bold text-[var(--text)]">
              {selected === "openclaw" ? "Agent (kolom model OpenClaw)" : "Model"}
            </label>
            <input
              id="brain-model"
              aria-label={`Model ${saved.label}`}
              maxLength={LIMITS.model}
              value={draft.model}
              onChange={(event) => update({ model: event.target.value })}
              placeholder="Nama persis dari harness/provider-mu"
              className={`${INPUT_CLASS} mt-1.5`}
            />
            <label htmlFor="brain-base-url" className="mt-4 block text-[13px] font-bold text-[var(--text)]">
              Base URL
            </label>
            <input
              id="brain-base-url"
              aria-label={`Base URL ${saved.label}`}
              maxLength={LIMITS.baseUrl}
              value={draft.baseUrl}
              onChange={(event) => update({ baseUrl: event.target.value })}
              placeholder="https://… atau http://127.0.0.1:…"
              className={`${INPUT_CLASS} mt-1.5 font-game`}
            />
          </>
        )}

        {notice && (
          <p role="status" className="mt-3 rounded-[20px] bg-[var(--surface-soft)] px-4 py-3 text-[13px] font-semibold text-[var(--text)]">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 rounded-2xl bg-[var(--surface-soft)] ring-1 ring-[var(--ink)] px-3.5 py-2.5 text-[13px] font-semibold leading-snug text-[var(--text)]">
            {error}
          </p>
        )}
        <button
          type="button"
          disabled={test.isPending || save.isPending}
          onClick={() => test.mutate()}
          className="mt-4 min-h-11 rounded-full bg-[var(--chip)] px-5 py-2.5 text-sm font-extrabold text-[var(--text)] active:scale-95 disabled:opacity-55"
        >
          {test.isPending ? `Menghubungi ${saved.label}…` : `Tes koneksi ${saved.label}`}
        </button>
      </section>

      <section aria-label="Izin alat kantor" className="mt-4 ui-card p-5">
        <h3 className="text-[18px] font-extrabold text-[var(--text)]">Izin alat kantor</h3>
        <p className="mt-1 text-[13px] leading-snug text-[var(--dim)]">
          Berlaku untuk semua karyawan, dan bisa diganti per karyawan di panel Tim. Saat kartu izin
          muncul, karyawan berhenti dan menunggu jawabanmu — aksinya ditampilkan persis.
        </p>
        <div className="mt-3 grid gap-2" role="group" aria-label="Mode izin alat">
          {PERMISSION_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-label={`Mode izin ${option.label}`}
              aria-pressed={form.permissionMode === option.id}
              onClick={() => setForm({ ...form, permissionMode: option.id })}
              className={`rounded-[20px] border-2 px-3.5 py-2.5 text-left active:scale-[0.99] ${
                form.permissionMode === option.id
                  ? "border-[var(--ink)] bg-white ui-shadow-soft"
                  : "border-transparent bg-[var(--chip)]"
              }`}
            >
              <span className="text-[14px] font-bold text-[var(--text)]">{option.label}</span>
              <span className="block text-[12.5px] font-semibold leading-snug text-[var(--dim)]">{option.note}</span>
            </button>
          ))}
        </div>
        <p className="mt-3 rounded-2xl bg-[var(--surface-soft)] ring-1 ring-[var(--ink)] px-3.5 py-2.5 text-[12.5px] font-semibold leading-snug text-[var(--text)]">
          Tugas berbahaya selalu minta izin dan tidak bisa dimatikan: hapus file, perintah terminal
          merusak, keluar folder kerja, kirim data ke luar, install, push ke GitHub, dan yang
          mengeluarkan biaya. Harness eksternal juga punya alat bawaannya sendiri — atur izin di
          harness itu juga.
        </p>
        <label htmlFor="workspace-root" className="mt-4 block text-[13px] font-bold text-[var(--text)]">
          Folder kerja kantor <span className="font-semibold text-[var(--dim)]">(boleh kosong — data/workspace)</span>
        </label>
        <input
          id="workspace-root"
          aria-label="Folder kerja kantor"
          maxLength={500}
          value={form.workspaceRoot}
          onChange={(event) => setForm({ ...form, workspaceRoot: event.target.value })}
          placeholder="Tiap karyawan dapat subfoldernya sendiri di sini"
          className={`${INPUT_CLASS} mt-1.5 font-game`}
        />
      </section>

      <section aria-label="Memori kantor" className="mt-4 ui-card p-5">
        <h3 className="text-[18px] font-extrabold text-[var(--text)]">Memori kantor</h3>
        <p className="mt-1 text-[13px] leading-snug text-[var(--dim)]">
          Dibaca semua karyawan saat ngobrol, tugas, dan rapat. Keputusan rapat ditambahkan sendiri ke
          sini; kamu bisa melihat dan mengedit semuanya. Memori tiap karyawan ada di panel Tim.
        </p>
        <textarea
          aria-label="Memori kantor bersama"
          maxLength={12000}
          value={form.officeMemory}
          onChange={(event) => setForm({ ...form, officeMemory: event.target.value })}
          rows={5}
          placeholder="Hal yang harus diingat seluruh kantor: proyek yang jalan, gaya kerja, keputusan penting…"
          className={`${INPUT_CLASS} mt-2.5 resize-none leading-relaxed`}
        />
      </section>

      <button
        type="button"
        disabled={save.isPending || test.isPending}
        onClick={() => save.mutate(form)}
        className="mt-4 min-h-12 w-full rounded-full bg-[var(--ink)] px-5 py-3.5 text-[15px] font-extrabold text-white active:scale-[0.98] disabled:opacity-55"
      >
        {save.isPending ? "Menyimpan…" : "Simpan pengaturan harness"}
      </button>
      <p className="mt-2 text-[12px] leading-snug text-[var(--dim)]">
        Tes koneksi API mengirim satu prompt sangat pendek dan bisa memakai sedikit kuota akunmu.
        Jangan buka server lokal ini ke internet tanpa autentikasi tambahan.
      </p>
    </div>
  );
}


/** "KUNCI=nilai" per baris, untuk env dan header MCP. */
function parseKeyValues(text: string): Record<string, string> | null {
  const map: Record<string, string> = {};
  for (const line of text.split("\n").map((item) => item.trim()).filter(Boolean)) {
    const at = line.indexOf("=");
    if (at < 1) return null;
    map[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return map;
}

/**
 * Katalog MCP bawaan (v0.3.13): preset resmi yang perintah atau
 * endpoint-nya sudah diisi di src/mcpCatalog.mjs. Pemilik hanya
 * mengisi token, kunci, atau folder yang diminta preset itu, memilih
 * karyawan yang boleh memakai alatnya, lalu server lokal mengetes
 * koneksinya beneran dengan membaca alatnya. Statusnya dari tes itu,
 * bukan dari kolom yang terisi. Yang hanya menerima OAuth ditandai
 * perlu OAuth dan tidak punya formulir pura-pura.
 */
function McpCatalogPanel({
  employees,
  mcpServers,
  onChanged,
  showToast,
  onOpenMine,
}: {
  employees: Employee[];
  mcpServers: McpServer[];
  onChanged: () => void;
  showToast: (message: string) => void;
  onOpenMine: () => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [openId, setOpenId] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [employeeIds, setEmployeeIds] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{ presetId: string; text: string } | null>(null);
  const shown = filterMcpCatalog(query, category);
  const serverOf = (preset: McpPreset) =>
    mcpServers.find((server) => server.presetId === preset.id);
  const statusOf = (preset: McpPreset): { label: string; className: string } => {
    const server = serverOf(preset);
    if (preset.oauthOnly) return { label: "Perlu OAuth", className: "ui-pill-wood" };
    if (!server) return { label: "Belum tersambung", className: "ui-pill-soft" };
    if (server.lastError) return { label: "Gagal", className: "ui-pill-wood" };
    return { label: `Terhubung · ${server.tools.length} alat`, className: "ui-pill-teal" };
  };
  const connect = useMutation({
    mutationFn: (preset: McpPreset) => api.connectMcpPreset(preset.id, values, employeeIds),
    onSuccess: ({ server, assignedEmployeeIds }, preset) => {
      setValues({});
      setEmployeeIds([]);
      setError("");
      onChanged();
      if (server.lastError) {
        setNotice(null);
        setError(`${preset.name} tersimpan, tapi tes koneksinya gagal: ${server.lastError}`);
        showToast(`${preset.name} belum terhubung.`);
        return;
      }
      setOpenId("");
      const names = employees
        .filter((employee) => assignedEmployeeIds.includes(employee.id))
        .map((employee) => employee.name);
      setNotice({
        presetId: preset.id,
        text:
          `${preset.name} terhubung dengan ${server.tools.length} alat.` +
          (names.length
            ? ` Alatnya dipasangkan ke ${names.join(", ")}.`
            : server.tools.length
              ? " Belum dipasangkan ke karyawan mana pun; pilih dari tombol Skill & alat di kartu Tim."
              : " Servernya tidak menawarkan alat."),
      });
      showToast(`${preset.name} terhubung.`);
    },
    onError: (e) => {
      setNotice(null);
      setError(errorMessage(e, "Preset MCP gagal disambungkan."));
    },
  });
  const submit = (preset: McpPreset) => {
    const missing = preset.fields.find((field) => field.required && !(values[field.id] ?? "").trim());
    if (missing) {
      setNotice(null);
      setError(`${missing.label} belum diisi.`);
      return;
    }
    setError("");
    connect.mutate(preset);
  };

  return (
    <div>
      <section aria-label="Katalog MCP bawaan" className="ui-card-black p-5">
        <h3 className="text-[18px] font-extrabold">Tinggal sambungkan</h3>
        <p className="mt-1 text-[12.5px] leading-snug text-[#bdbdbd]">
          {MCP_CATALOG.length} server MCP resmi dengan perintah atau endpoint siap pakai. Kamu hanya
          mengisi token, kunci, atau foldernya, lalu nexoffice mengetes koneksinya dan menyimpan
          rahasianya di server lokal saja. Alat berbahaya tetap selalu minta izinmu, dan karyawan
          hanya melihat alat yang kamu pasangkan ke dia.
        </p>
      </section>

      <div className="mt-4">
        <label className="block">
          <span className="mb-2 block text-[13px] font-extrabold text-[var(--ink)]">Cari katalog</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="GitHub, email, browser, riset…"
            className={INPUT_CLASS}
          />
        </label>
        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Saring katalog per kategori">
          {["", ...MCP_CATEGORIES].map((item) => (
            <button
              key={item || "semua"}
              type="button"
              aria-pressed={category === item}
              onClick={() => setCategory(item)}
              className={`min-h-11 rounded-full px-4 py-2 text-[12.5px] font-extrabold active:scale-95 ${
                category === item
                  ? "bg-[var(--ink)] text-white"
                  : "bg-[var(--chip)] text-[var(--text)] hover:bg-[var(--surface-soft)]"
              }`}
            >
              {item || "Semua"}
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="mt-4 rounded-[20px] bg-[var(--chip)] px-4 py-3 text-[13px] font-semibold text-[var(--dim)]">
          Tidak ada preset yang cocok dengan pencarian dan kategori itu. Server lain tetap bisa
          ditambah manual di MCP Saya.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-[var(--border)]">
          {shown.map((preset) => {
            const server = serverOf(preset);
            const status = statusOf(preset);
            const open = openId === preset.id;
            return (
              <li key={preset.id} className="py-4">
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-[220px] flex-1">
                    <p className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[16px] font-extrabold text-[var(--text)]">{preset.name}</span>
                      <span className="ui-pill ui-pill-outline">{preset.publisher}</span>
                      <span className="ui-pill ui-pill-soft">{preset.category}</span>
                      <span className={`ui-pill ${status.className}`}>{status.label}</span>
                    </p>
                    <p className="mt-1 text-[13px] font-semibold leading-snug text-[var(--dim)]">
                      {preset.description}
                    </p>
                    <p className="font-game mt-1.5 break-all text-[11.5px] text-[var(--dim)]">
                      {preset.transport === "stdio" ? "stdio lokal · " : "HTTP · "}
                      {mcpPresetAddress(preset)}
                      {preset.remoteUrl ? ` · remote resmi: ${preset.remoteUrl}` : ""}
                    </p>
                    <p className="mt-1 text-[12px] font-semibold leading-snug text-[var(--dim)]">
                      {preset.oauthOnly
                        ? preset.note
                        : preset.fields.length
                          ? `Yang kamu isi: ${preset.fields.map((field) => field.label).join(", ")}.`
                          : "Tidak perlu token atau kunci."}
                    </p>
                    {server?.lastError && (
                      <p className="mt-1.5 text-[12px] font-semibold leading-snug text-[var(--text)]">
                        Tes terakhir gagal: {server.lastError}
                      </p>
                    )}
                  </div>
                  {!preset.oauthOnly && (
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-label={`${server ? "Sambungkan ulang" : "Sambungkan"} ${preset.name}`}
                      onClick={() => {
                        setOpenId(open ? "" : preset.id);
                        setValues({});
                        setEmployeeIds([]);
                        setError("");
                        setNotice(null);
                      }}
                      className={`min-h-11 shrink-0 rounded-full px-4 py-2.5 text-[12.5px] font-extrabold active:scale-95 ${
                        open ? "bg-[var(--chip)] text-[var(--text)]" : "bg-[var(--ink)] text-white"
                      }`}
                    >
                      {open ? "Tutup" : server ? "Sambungkan ulang" : "Sambungkan"}
                    </button>
                  )}
                </div>

                {notice?.presetId === preset.id && (
                  <div role="status" className="mt-3 flex flex-wrap items-center gap-3 rounded-[20px] bg-[var(--surface-soft)] px-4 py-3">
                    <p className="min-w-[220px] flex-1 text-[13px] font-semibold leading-snug text-[var(--text)]">
                      {notice.text}
                    </p>
                    <button
                      type="button"
                      onClick={onOpenMine}
                      className="min-h-11 shrink-0 rounded-full bg-[var(--ink)] px-4 py-2 text-[12.5px] font-extrabold text-white active:scale-95"
                    >
                      Lihat di MCP Saya
                    </button>
                  </div>
                )}

                {open && !preset.oauthOnly && (
                  <form
                    className="motion-rise mt-3 rounded-[20px] bg-[var(--surface-soft)] p-4"
                    aria-label={`Sambungkan ${preset.name}`}
                    onSubmit={(event) => {
                      event.preventDefault();
                      submit(preset);
                    }}
                  >
                    <p className="text-[12.5px] font-semibold leading-snug text-[var(--dim)]">{preset.note}</p>
                    {preset.fields.map((field) => (
                      <label key={field.id} className="mt-4 block">
                        <span className="mb-2 block text-[13px] font-extrabold text-[var(--ink)]">{field.label}</span>
                        <input
                          type={field.kind === "secret" ? "password" : "text"}
                          autoComplete="off"
                          value={values[field.id] ?? ""}
                          placeholder={field.placeholder}
                          maxLength={2000}
                          onChange={(event) =>
                            setValues((current) => ({ ...current, [field.id]: event.target.value }))}
                          className={INPUT_CLASS}
                        />
                        <span className="mt-1.5 block text-[12px] font-semibold leading-snug text-[var(--dim)]">
                          {field.help}
                        </span>
                      </label>
                    ))}
                    <fieldset className="mt-4">
                      <legend className="text-[13px] font-extrabold text-[var(--ink)]">
                        Karyawan yang boleh memakai
                      </legend>
                      {employees.length === 0 ? (
                        <p className="mt-2 text-[12.5px] font-semibold leading-snug text-[var(--dim)]">
                          Belum ada karyawan. Servernya tetap bisa disambungkan sekarang dan
                          dipasangkan nanti dari kartu Tim.
                        </p>
                      ) : (
                        <>
                          <div className="mt-2 flex flex-wrap gap-2">
                            {employees.map((employee) => (
                              <label
                                key={employee.id}
                                className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-3.5 py-2 text-[12.5px] font-extrabold ${
                                  employeeIds.includes(employee.id)
                                    ? "bg-[var(--ink)] text-white"
                                    : "bg-[var(--surface)] text-[var(--text)] ring-1 ring-[var(--border)]"
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={employeeIds.includes(employee.id)}
                                  onChange={(event) =>
                                    setEmployeeIds((current) =>
                                      event.target.checked
                                        ? [...current, employee.id]
                                        : current.filter((id) => id !== employee.id))}
                                  className="h-4 w-4 shrink-0"
                                />
                                {employee.name}
                              </label>
                            ))}
                          </div>
                          <p className="mt-2 text-[12px] font-semibold leading-snug text-[var(--dim)]">
                            Semua alat server ini dipasangkan ke karyawan yang dicentang setelah tes
                            koneksinya lolos. Bisa dikurangi satu-satu dari tombol Skill &amp; alat
                            di kartu Tim, dan alat berbahaya tetap selalu minta izinmu.
                          </p>
                        </>
                      )}
                    </fieldset>
                    {error && (
                      <p role="alert" className="mt-4 rounded-2xl bg-[var(--surface)] px-3.5 py-2.5 text-[13px] font-semibold leading-snug text-[var(--text)] ring-1 ring-[var(--ink)]">
                        {error}
                      </p>
                    )}
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        type="submit"
                        disabled={connect.isPending}
                        className="min-h-11 rounded-full bg-[var(--ink)] px-5 py-2.5 text-[13px] font-extrabold text-white active:scale-95 disabled:opacity-55"
                      >
                        {connect.isPending ? "Mengetes koneksi…" : "Sambungkan dan tes"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setOpenId("")}
                        className="min-h-11 rounded-full bg-[var(--surface)] px-4 py-2.5 text-[13px] font-bold text-[var(--text)] active:scale-95"
                      >
                        Batal
                      </button>
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * Skill dan MCP saya, tab-tab Alat di samping Harness dan katalog.
 * Server MCP dipasang ke
 * kantor (stdio lokal atau HTTP), alatnya ditanyakan langsung ke
 * server itu, dan pemilik memilih karyawan mana yang boleh memakai
 * alat mana dari editor karyawan. Token, env, dan header tinggal di
 * server lokal; halaman ini hanya pernah melihat namanya.
 */
function AbilitiesPanel({
  section,
  employees,
  skills,
  mcpServers,
  onChanged,
  showToast,
  onEditEmployeeSkills,
}: {
  section: "skill" | "mcp";
  employees: Employee[];
  skills: Skill[];
  mcpServers: McpServer[];
  onChanged: () => void;
  showToast: (message: string) => void;
  onEditEmployeeSkills: (employee: Employee) => void;
}) {
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmId, setConfirmId] = useState("");
  const [serverFormOpen, setServerFormOpen] = useState(false);
  const [serverName, setServerName] = useState("");
  const [transport, setTransport] = useState<"stdio" | "http">("stdio");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [envText, setEnvText] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [headersText, setHeadersText] = useState("");
  const [skillFormOpen, setSkillFormOpen] = useState(false);
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [skillName, setSkillName] = useState("");
  const [skillDescription, setSkillDescription] = useState("");
  const [skillInstructions, setSkillInstructions] = useState("");
  const [skillTools, setSkillTools] = useState<string[]>([]);

  const done = (message: string) => {
    setError("");
    setNotice(message);
    setConfirmId("");
    onChanged();
  };
  const failed = (fallback: string) => (e: unknown) => {
    setNotice("");
    setError(errorMessage(e, fallback));
  };

  const addServer = useMutation({
    mutationFn: () => {
      const env = parseKeyValues(envText);
      const headers = parseKeyValues(headersText);
      if (!env || !headers) throw new Error("Env dan header ditulis satu per baris: NAMA=nilai.");
      return api.addMcpServer({
        name: serverName.trim(),
        transport,
        command: command.trim(),
        args: argsText.split("\n").map((line) => line.trim()).filter(Boolean),
        env,
        url: url.trim(),
        token: token.trim(),
        headers,
      });
    },
    onSuccess: ({ server }) => {
      setServerFormOpen(false);
      setServerName("");
      setCommand("");
      setArgsText("");
      setEnvText("");
      setUrl("");
      setToken("");
      setHeadersText("");
      done(
        server.lastError
          ? `${server.name} tersimpan, tapi belum bisa dihubungi: ${server.lastError}`
          : `${server.name} terpasang dengan ${server.tools.length} alat. Pilih karyawan yang boleh memakainya dari tombol Skill & alat di kartu Tim-nya.`,
      );
      showToast(server.lastError ? "Server MCP tersimpan, belum terhubung." : "Server MCP terpasang.");
    },
    onError: failed("Server MCP gagal dipasang."),
  });
  const refreshServer = useMutation({
    mutationFn: (id: string) => api.refreshMcpServer(id),
    onSuccess: ({ server }) => done(`${server.name}: ${server.tools.length} alat terbaca dari servernya.`),
    onError: failed("Alat MCP belum bisa dibaca lagi."),
  });
  const removeServer = useMutation({
    mutationFn: (id: string) => api.deleteMcpServer(id),
    onSuccess: () => done("Server MCP dihapus, dan alatnya dilepas dari semua karyawan dan skill."),
    onError: failed("Server MCP gagal dihapus."),
  });
  const saveSkill = useMutation({
    mutationFn: async () => {
      const input = {
        name: skillName.trim(),
        description: skillDescription.trim(),
        instructions: skillInstructions.trim(),
        tools: skillTools,
      };
      return editingSkillId ? await api.updateSkill(editingSkillId, input) : await api.addSkill(input);
    },
    onSuccess: ({ skill }) => {
      setSkillFormOpen(false);
      setEditingSkillId(null);
      done(`Skill "${skill.name}" tersimpan. Pasang ke karyawan dari tombol Skill & alat di kartu Tim-nya.`);
      showToast("Skill tersimpan.");
    },
    onError: failed("Skill gagal disimpan."),
  });
  const removeSkill = useMutation({
    mutationFn: (id: string) => api.deleteSkill(id),
    onSuccess: () => done("Skill dihapus dan dilepas dari semua karyawan."),
    onError: failed("Skill gagal dihapus."),
  });

  const toolLabel = (key: string) => {
    const builtin = BUILTIN_TOOLS.find((tool) => tool.id === key);
    if (builtin) return builtin.label;
    const mcp = mcpServers.flatMap((server) => server.tools).find((tool) => tool.key === key);
    return mcp ? `${mcp.serverName}: ${mcp.name}` : key;
  };
  const usersOf = (toolKey: string) =>
    employees
      .filter((employee) => effectiveMcpTools(employee, skills, mcpServers).some((tool) => tool.key === toolKey))
      .map((employee) => employee.name);

  return (
    <div>
      {notice && (
        <p role="status" className="mb-4 rounded-[20px] bg-[var(--surface-soft)] px-4 py-3 text-[13px] font-semibold leading-snug text-[var(--text)]">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="mb-4 rounded-2xl bg-[var(--surface-soft)] ring-1 ring-[var(--ink)] px-3.5 py-2.5 text-[13px] font-semibold leading-snug text-[var(--text)]">
          {error}
        </p>
      )}

      <section aria-label="Skill dan alat per karyawan" className="ui-card-black p-5">
        <h3 className="text-[18px] font-extrabold">
          {section === "skill" ? "Pasang skill ke karyawan" : "Pilih alat MCP per karyawan"}
        </h3>
        <p className="mt-1 text-[12.5px] leading-snug text-[#bdbdbd]">
          {section === "skill"
            ? "Skill di bawah belum otomatis dipakai siapa pun. Ketuk nama karyawan untuk langsung membuka Skill & alat miliknya."
            : "Karyawan hanya melihat alat yang kamu pasangkan ke dia, dari katalog atau dari sini. Ketuk nama karyawan untuk memilih alat yang boleh dia lihat."}
        </p>
        {employees.length === 0 ? (
          <p className="mt-3 rounded-[20px] bg-white/10 px-4 py-3 text-[13px] font-semibold">
            Belum ada karyawan. Tambah karyawan dari menu Tim dulu.
          </p>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            {employees.map((employee) => (
              <button
                key={employee.id}
                type="button"
                aria-label={`Skill dan alat ${employee.name}`}
                onClick={() => onEditEmployeeSkills(employee)}
                className="min-h-11 rounded-full bg-white px-4 py-2.5 text-[13px] font-extrabold text-[var(--ink)] active:scale-95"
              >
                {employee.name} · Skill &amp; alat
              </button>
            ))}
          </div>
        )}
      </section>

      {section === "mcp" && (
      <section aria-label="Server MCP" className="mt-4 ui-card p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="min-w-0 flex-1 text-[18px] font-extrabold text-[var(--text)]">Server MCP saya</h3>
          <button
            type="button"
            onClick={() => setServerFormOpen((open) => !open)}
            className="min-h-10 rounded-full bg-[var(--ink)] px-4 py-2 text-[12.5px] font-extrabold text-white active:scale-95"
          >
            {serverFormOpen ? "Tutup formulir" : "Tambah manual"}
          </button>
        </div>
        <p className="mt-1 text-[13px] leading-snug text-[var(--dim)]">
          Server yang sudah tersambung, dari MCP Katalog atau ditambah manual di sini. Stdio
          menjalankan perintah lokal saat alatnya dipakai; HTTP memanggil endpoint MCP-nya.
          Karyawan hanya melihat alat yang kamu pasangkan ke dia, izin kantor dan karyawan berlaku
          sama, dan alat berbahaya, termasuk yang tidak dinyatakan aman oleh servernya, selalu
          minta izinmu.
        </p>

        {mcpServers.length === 0 && !serverFormOpen && (
          <p className="mt-3 rounded-[20px] bg-[var(--chip)] px-4 py-3 text-[13px] font-semibold text-[var(--dim)]">
            Belum ada server MCP. Sambungkan satu dari MCP Katalog, atau tambah manual di sini.
            Karyawan tetap punya alat kantor bawaan.
          </p>
        )}

        <div className="mt-3 grid gap-3">
          {mcpServers.map((server) => (
            <article key={server.id} className="ui-inner-card px-4 py-3.5">
              <p className="flex flex-wrap items-center gap-1.5 text-[14px] font-bold text-[var(--text)]">
                {server.name}
                <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--dim)]">
                  {server.transport === "stdio" ? "stdio lokal" : "HTTP"}
                </span>
                <span className={`ui-pill ${server.lastError ? "ui-pill-wood" : "ui-pill-teal"}`}>
                  {server.lastError ? "Gagal" : "Terhubung"}
                </span>
                <span className="text-[12px] font-semibold text-[var(--dim)]">
                  {server.tools.length} alat · {server.presetId ? "dari katalog" : "manual"}
                </span>
              </p>
              <p className="font-game mt-0.5 break-all text-[11.5px] text-[var(--dim)]">
                {server.transport === "stdio"
                  ? `${server.command}${server.argsCount ? ` · ${server.argsCount} argumen` : ""}${server.envKeys.length ? ` · env: ${server.envKeys.join(", ")}` : ""}`
                  : `${server.url}${server.hasToken ? " · token tersimpan lokal" : ""}${server.headerKeys.length ? ` · header: ${server.headerKeys.join(", ")}` : ""}`}
              </p>
              {server.lastError && (
                <p className="mt-1.5 rounded-[16px] bg-white px-3.5 py-2.5 ring-1 ring-[var(--ink)] text-[12.5px] font-semibold leading-snug text-[var(--text)]">
                  Belum terhubung: {server.lastError}
                </p>
              )}
              {server.tools.length > 0 && (
                <ul className="mt-2 grid gap-1.5">
                  {server.tools.map((tool) => {
                    const users = usersOf(tool.key);
                    return (
                      <li key={tool.key} className="rounded-[16px] bg-white px-3.5 py-2.5">
                        <p className="flex flex-wrap items-center gap-1.5">
                          <span className="font-game text-[12.5px] font-bold text-[var(--text)]">{tool.name}</span>
                          <ToolLevelBadge level={tool.level} />
                        </p>
                        {tool.description && (
                          <p className="mt-0.5 text-[12px] font-semibold leading-snug text-[var(--dim)]">{tool.description}</p>
                        )}
                        <p className="mt-0.5 text-[11.5px] font-semibold text-[var(--dim)]">
                          {users.length ? `Dipakai: ${users.join(", ")}` : "Belum dipasangkan ke karyawan mana pun."}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={refreshServer.isPending}
                  aria-label={`Lihat alat ${server.name} lagi`}
                  onClick={() => refreshServer.mutate(server.id)}
                  className="min-h-10 rounded-full bg-white px-4 py-2 text-[12.5px] font-bold text-[var(--text)] active:scale-95 disabled:opacity-55"
                >
                  {refreshServer.isPending ? "Menghubungi server…" : "Lihat alat lagi"}
                </button>
                {confirmId === `mcp-${server.id}` ? (
                  <>
                    <button
                      type="button"
                      disabled={removeServer.isPending}
                      onClick={() => removeServer.mutate(server.id)}
                      className="min-h-10 rounded-full bg-[var(--ink)] px-4 py-2 text-[12.5px] font-bold text-white active:scale-95 disabled:opacity-55"
                    >
                      Ya, hapus server ini
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmId("")}
                      className="min-h-10 rounded-full bg-white px-4 py-2 text-[12.5px] font-bold text-[var(--text)] active:scale-95"
                    >
                      Batal
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    aria-label={`Hapus server MCP ${server.name}`}
                    onClick={() => setConfirmId(`mcp-${server.id}`)}
                    className="min-h-10 rounded-full bg-white px-4 py-2 text-[12.5px] font-bold text-[var(--ink)] active:scale-95"
                  >
                    Hapus
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>

        {serverFormOpen && (
          <form
            className="ui-inner-card mt-3 p-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!serverName.trim()) return setError("Nama server MCP belum diisi.");
              if (transport === "stdio" && !command.trim()) return setError("Perintah server MCP belum diisi.");
              if (transport === "http" && !url.trim()) return setError("URL server MCP belum diisi.");
              setError("");
              addServer.mutate();
            }}
          >
            <p className="text-[14px] font-bold text-[var(--text)]">Pasang server MCP</p>
            <p className="mt-1 text-[12.5px] leading-snug text-[var(--dim)]">
              Hanya pasang server yang kamu percaya: server stdio adalah program lokal di
              komputermu. Token, env, dan header disimpan server lokal di data/config.json dan
              tidak pernah ditampilkan lagi di sini — taruh kunci di kolom itu, bukan di argumen.
            </p>
            <label htmlFor="mcp-name" className="mt-3 block text-[13px] font-bold text-[var(--text)]">Nama server</label>
            <input id="mcp-name" aria-label="Nama server MCP" maxLength={60} required value={serverName}
              onChange={(event) => setServerName(event.target.value)}
              placeholder="Misalnya: Catatan lokal, GitHub, Kalender" className={`${INPUT_CLASS} mt-1.5`} />
            <p className="mt-3 text-[13px] font-bold text-[var(--text)]">Jenis sambungan</p>
            <div className="mt-1.5">
              <ChoiceRow
                options={[
                  { id: "stdio", label: "Stdio lokal" },
                  { id: "http", label: "HTTP" },
                ]}
                value={transport}
                onChange={setTransport}
              />
            </div>
            {transport === "stdio" ? (
              <>
                <label htmlFor="mcp-command" className="mt-3 block text-[13px] font-bold text-[var(--text)]">Perintah</label>
                <input id="mcp-command" aria-label="Perintah server MCP" maxLength={500} required value={command}
                  onChange={(event) => setCommand(event.target.value)}
                  placeholder="npx, node, uvx, atau path programnya" className={`${INPUT_CLASS} font-game mt-1.5`} />
                <label htmlFor="mcp-args" className="mt-3 block text-[13px] font-bold text-[var(--text)]">
                  Argumen <span className="font-semibold text-[var(--dim)]">(satu per baris, boleh kosong)</span>
                </label>
                <textarea id="mcp-args" aria-label="Argumen server MCP, satu per baris" value={argsText}
                  onChange={(event) => setArgsText(event.target.value)} rows={3}
                  placeholder={"-y\n@contoh/server-mcp"} className={`${INPUT_CLASS} font-game mt-1.5 resize-none`} />
                <label htmlFor="mcp-env" className="mt-3 block text-[13px] font-bold text-[var(--text)]">
                  Environment variable <span className="font-semibold text-[var(--dim)]">(NAMA=nilai per baris, boleh kosong)</span>
                </label>
                <textarea id="mcp-env" aria-label="Environment variable server MCP" value={envText}
                  onChange={(event) => setEnvText(event.target.value)} rows={2} autoComplete="off"
                  placeholder="API_KEY=…" className={`${INPUT_CLASS} font-game mt-1.5 resize-none`} />
              </>
            ) : (
              <>
                <label htmlFor="mcp-url" className="mt-3 block text-[13px] font-bold text-[var(--text)]">URL endpoint MCP</label>
                <input id="mcp-url" aria-label="URL server MCP" maxLength={500} required value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder="https://…/mcp atau http://127.0.0.1:…/mcp" className={`${INPUT_CLASS} font-game mt-1.5`} />
                <label htmlFor="mcp-token" className="mt-3 block text-[13px] font-bold text-[var(--text)]">
                  Token bearer <span className="font-semibold text-[var(--dim)]">(boleh kosong)</span>
                </label>
                <input id="mcp-token" aria-label="Token server MCP" type="password" autoComplete="off" maxLength={2000} value={token}
                  onChange={(event) => setToken(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} />
                <label htmlFor="mcp-headers" className="mt-3 block text-[13px] font-bold text-[var(--text)]">
                  Header lain <span className="font-semibold text-[var(--dim)]">(Nama=nilai per baris, boleh kosong)</span>
                </label>
                <textarea id="mcp-headers" aria-label="Header server MCP" value={headersText}
                  onChange={(event) => setHeadersText(event.target.value)} rows={2} autoComplete="off"
                  className={`${INPUT_CLASS} font-game mt-1.5 resize-none`} />
              </>
            )}
            <button
              type="submit"
              disabled={addServer.isPending}
              className="mt-4 min-h-12 w-full rounded-full bg-[var(--ink)] px-5 py-3 text-[14px] font-extrabold text-white active:scale-[0.98] disabled:opacity-55"
            >
              {addServer.isPending ? "Menghubungi server dan membaca alatnya…" : "Pasang dan lihat alatnya"}
            </button>
          </form>
        )}
      </section>
      )}

      {section === "skill" && (
      <section aria-label="Skill kantor" className="mt-4 ui-card p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="min-w-0 flex-1 text-[18px] font-extrabold text-[var(--text)]">Skill</h3>
          <button
            type="button"
            onClick={() => {
              setEditingSkillId(null);
              setSkillName("");
              setSkillDescription("");
              setSkillInstructions("");
              setSkillTools([]);
              setSkillFormOpen((open) => !open);
            }}
            className="min-h-10 rounded-full bg-[var(--ink)] px-4 py-2 text-[12.5px] font-extrabold text-white active:scale-95"
          >
            {skillFormOpen ? "Tutup formulir" : "Buat skill sendiri"}
          </button>
        </div>
        <p className="mt-1 text-[13px] leading-snug text-[var(--dim)]">
          Skill adalah paket instruksi dan alat yang diizinkan, seperti peralatan di meja karyawan.
          Empat skill contoh generik sudah tersedia; skill sendiri kamu yang menulis instruksinya.
          Pasang atau lepas per karyawan dari nama karyawan di atas atau Skill & alat di kartu Tim.
        </p>

        <div className="mt-3 grid gap-2.5">
          {skills.map((skill) => {
            const users = employees.filter((employee) => employee.skillIds.includes(skill.id));
            return (
              <article key={skill.id} className="ui-inner-card px-4 py-3.5">
                <p className="flex flex-wrap items-center gap-1.5 text-[14px] font-bold text-[var(--text)]">
                  {skill.name}
                  {skill.example && (
                    <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--dim)]">contoh</span>
                  )}
                </p>
                {skill.description && (
                  <p className="mt-0.5 text-[12.5px] font-semibold leading-snug text-[var(--dim)]">{skill.description}</p>
                )}
                <details className="mt-1.5">
                  <summary className="cursor-pointer text-[12.5px] font-bold text-[var(--text)]">
                    Instruksi skill {skill.name}
                  </summary>
                  <p className="mt-1 whitespace-pre-wrap text-[12.5px] leading-snug text-[var(--dim)]">{skill.instructions}</p>
                </details>
                <div className="mt-2 flex flex-wrap gap-1">
                  {skill.tools.length ? skill.tools.map((key) => (
                    <span key={key} className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-[11px] font-bold text-[var(--text)]">
                      {toolLabel(key)}
                    </span>
                  )) : (
                    <span className="text-[11.5px] font-semibold text-[var(--dim)]">Tanpa alat tambahan.</span>
                  )}
                </div>
                <p className="mt-1.5 text-[11.5px] font-semibold text-[var(--dim)]">
                  {users.length ? `Dipasang ke: ${users.map((employee) => employee.name).join(", ")}` : "Belum dipasang ke karyawan mana pun."}
                </p>
                {!skill.example && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      aria-label={`Edit skill ${skill.name}`}
                      onClick={() => {
                        setEditingSkillId(skill.id);
                        setSkillName(skill.name);
                        setSkillDescription(skill.description);
                        setSkillInstructions(skill.instructions);
                        setSkillTools(skill.tools);
                        setSkillFormOpen(true);
                      }}
                      className="min-h-10 rounded-full bg-white px-4 py-2 text-[12.5px] font-bold text-[var(--text)] active:scale-95"
                    >
                      Edit
                    </button>
                    {confirmId === `skill-${skill.id}` ? (
                      <>
                        <button
                          type="button"
                          disabled={removeSkill.isPending}
                          onClick={() => removeSkill.mutate(skill.id)}
                          className="min-h-10 rounded-full bg-[var(--ink)] px-4 py-2 text-[12.5px] font-bold text-white active:scale-95 disabled:opacity-55"
                        >
                          Ya, hapus skill ini
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmId("")}
                          className="min-h-10 rounded-full bg-white px-4 py-2 text-[12.5px] font-bold text-[var(--text)] active:scale-95"
                        >
                          Batal
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Hapus skill ${skill.name}`}
                        onClick={() => setConfirmId(`skill-${skill.id}`)}
                        className="min-h-10 rounded-full bg-white px-4 py-2 text-[12.5px] font-bold text-[var(--ink)] active:scale-95"
                      >
                        Hapus
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>

        {skillFormOpen && (
          <form
            className="ui-inner-card mt-3 p-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!skillName.trim()) return setError("Nama skill belum diisi.");
              if (skillInstructions.trim().length < 3) return setError("Instruksi skill belum diisi.");
              setError("");
              saveSkill.mutate();
            }}
          >
            <p className="text-[14px] font-bold text-[var(--text)]">
              {editingSkillId ? "Edit skill" : "Buat skill sendiri"}
            </p>
            <label htmlFor="skill-name" className="mt-3 block text-[13px] font-bold text-[var(--text)]">Nama skill</label>
            <input id="skill-name" aria-label="Nama skill" maxLength={60} required value={skillName}
              onChange={(event) => setSkillName(event.target.value)}
              placeholder="Misalnya: Riset pasar, Naskah pendek, Review kode" className={`${INPUT_CLASS} mt-1.5`} />
            <label htmlFor="skill-description" className="mt-3 block text-[13px] font-bold text-[var(--text)]">
              Keterangan singkat <span className="font-semibold text-[var(--dim)]">(boleh kosong)</span>
            </label>
            <input id="skill-description" aria-label="Keterangan skill" maxLength={300} value={skillDescription}
              onChange={(event) => setSkillDescription(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} />
            <label htmlFor="skill-instructions" className="mt-3 block text-[13px] font-bold text-[var(--text)]">Instruksi</label>
            <textarea id="skill-instructions" aria-label="Instruksi skill" maxLength={6000} required value={skillInstructions}
              onChange={(event) => setSkillInstructions(event.target.value)} rows={5}
              placeholder="Cara karyawan mengerjakan pekerjaan jenis ini: langkahnya, gaya hasilnya, dan batas yang tidak boleh dilanggar…"
              className={`${INPUT_CLASS} mt-1.5 resize-none leading-relaxed`} />
            <p className="mt-3 text-[13px] font-bold text-[var(--text)]">Alat yang diizinkan skill ini</p>
            <p className="mt-0.5 text-[12px] leading-snug text-[var(--dim)]">
              Alat MCP yang dicentang ikut terpasang ke karyawan yang memakai skill ini. Izin alat
              dan kartu izin berbahaya tetap berlaku.
            </p>
            <div className="mt-2 grid gap-1.5">
              {BUILTIN_TOOLS.map((tool) => (
                <label key={tool.id} className="flex cursor-pointer items-center gap-2.5 rounded-[20px] bg-[var(--chip)] px-4 py-3">
                  <input
                    type="checkbox"
                    aria-label={`Izinkan ${tool.label} di skill ini`}
                    checked={skillTools.includes(tool.id)}
                    onChange={() => setSkillTools((list) =>
                      list.includes(tool.id) ? list.filter((item) => item !== tool.id) : [...list, tool.id])}
                    className="h-5 w-5 shrink-0 accent-black"
                  />
                  <span className="text-[13px] font-bold text-[var(--text)]">{tool.label}</span>
                  <span className="font-game text-[11px] text-[var(--dim)]">{tool.id}</span>
                </label>
              ))}
              {mcpServers.flatMap((server) => server.tools).map((tool) => (
                <label key={tool.key} className="flex cursor-pointer items-start gap-2.5 rounded-[20px] bg-[var(--chip)] px-4 py-3">
                  <input
                    type="checkbox"
                    aria-label={`Izinkan alat MCP ${tool.name} dari ${tool.serverName} di skill ini`}
                    checked={skillTools.includes(tool.key)}
                    onChange={() => setSkillTools((list) =>
                      list.includes(tool.key) ? list.filter((item) => item !== tool.key) : [...list, tool.key])}
                    className="mt-0.5 h-5 w-5 shrink-0 accent-black"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="font-game text-[12.5px] font-bold text-[var(--text)]">{tool.serverName}: {tool.name}</span>
                      <ToolLevelBadge level={tool.level} />
                    </span>
                    {tool.description && (
                      <span className="mt-0.5 block text-[12px] font-semibold leading-snug text-[var(--dim)]">{tool.description}</span>
                    )}
                  </span>
                </label>
              ))}
            </div>
            <button
              type="submit"
              disabled={saveSkill.isPending}
              className="mt-4 min-h-12 w-full rounded-full bg-[var(--ink)] px-5 py-3 text-[14px] font-extrabold text-white active:scale-[0.98] disabled:opacity-55"
            >
              {saveSkill.isPending ? "Menyimpan…" : editingSkillId ? "Simpan skill" : "Buat skill"}
            </button>
          </form>
        )}
      </section>
      )}
    </div>
  );
}

const SKIN_OPTIONS = [
  { id: "#f0bd93", label: "Terang", hex: "#f0bd93" },
  { id: "#e0a878", label: "Sawo terang", hex: "#e0a878" },
  { id: "#d99c6a", label: "Sawo", hex: "#d99c6a" },
  { id: "#b97a4e", label: "Coklat", hex: "#b97a4e" },
  { id: "#8a5a36", label: "Coklat gelap", hex: "#8a5a36" },
];
const HAIR_COLOR_OPTIONS = [
  { id: "#140e0a", label: "Hitam", hex: "#140e0a" },
  { id: "#2c1e14", label: "Coklat gelap", hex: "#2c1e14" },
  { id: "#4a2c1a", label: "Coklat", hex: "#4a2c1a" },
  { id: "#7a4a2a", label: "Coklat terang", hex: "#7a4a2a" },
  { id: "#b8b0a4", label: "Abu-abu", hex: "#b8b0a4" },
  { id: "#c97b84", label: "Pink", hex: "#c97b84" },
  { id: "#1f8a80", label: "Tosca", hex: "#1f8a80" },
];
const SHIRT_OPTIONS = [
  { id: "#1f8a80", label: "Tosca", hex: "#1f8a80" },
  { id: "#e0654a", label: "Oranye", hex: "#e0654a" },
  { id: "#3e6b8f", label: "Biru", hex: "#3e6b8f" },
  { id: "#f2c14e", label: "Kuning", hex: "#f2c14e" },
  { id: "#7a4a63", label: "Ungu", hex: "#7a4a63" },
  { id: "#4f7d5a", label: "Hijau", hex: "#4f7d5a" },
  { id: "#e8dcc8", label: "Krem", hex: "#e8dcc8" },
  { id: "#23272e", label: "Hitam", hex: "#23272e" },
];
const PANTS_OPTIONS = [
  { id: "#2e3a4a", label: "Navy", hex: "#2e3a4a" },
  { id: "#26303c", label: "Abu gelap", hex: "#26303c" },
  { id: "#5a4632", label: "Coklat", hex: "#5a4632" },
  { id: "#3e6b8f", label: "Biru", hex: "#3e6b8f" },
  { id: "#e8dcc8", label: "Krem", hex: "#e8dcc8" },
  { id: "#23272e", label: "Hitam", hex: "#23272e" },
];
const HAIR_STYLE_OPTIONS: Array<{ id: HairStyle; label: string }> = [
  { id: "short", label: "Pendek" },
  { id: "spiky", label: "Spike" },
  { id: "long", label: "Panjang" },
  { id: "bun", label: "Cepol" },
  { id: "curly", label: "Keriting" },
  { id: "bob", label: "Bob" },
  { id: "hijab", label: "Hijab" },
];
const ACCESSORY_OPTIONS: Array<{ id: Accessory; label: string }> = [
  { id: "none", label: "Tanpa aksesori" },
  { id: "glasses", label: "Kacamata" },
  { id: "cap", label: "Topi" },
  { id: "headphones", label: "Headphone" },
];

function CharacterEditor({ initial, onSaved }: { initial: OfficeProfile; onSaved: (p: OfficeProfile) => void }) {
  const [draft, setDraft] = useState<OfficeProfile>({ ...initial, sprite: undefined });
  const [error, setError] = useState("");
  const [imageBusy, setImageBusy] = useState(false);
  const set = (patch: Partial<OfficeProfile>) => setDraft((d) => ({ ...d, ...patch }));

  const save = useMutation({
    mutationFn: () =>
      api.saveProfile({
        ...draft,
        sprite: undefined,
        displayName: draft.displayName.trim(),
        officeName: draft.officeName.trim(),
        status: draft.status.trim(),
      }),
    onSuccess: ({ profile }) => onSaved(profile),
    onError: (e) => setError(errorMessage(e, "Pengaturan gagal disimpan. Coba lagi ya.")),
  });

  const chooseImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImageBusy(true);
    setError("");
    try {
      set({ imageUrl: await characterImageFromFile(file) });
    } catch (e) {
      setError(errorMessage(e, "Gambarnya gagal dibaca. Coba file lain ya."));
    } finally {
      setImageBusy(false);
    }
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!draft.displayName.trim() || !draft.officeName.trim()) {
          setError("Nama karakter dan nama kantor perlu diisi dulu.");
          return;
        }
        setError("");
        save.mutate();
      }}
    >
      <div className="ui-card flex flex-col gap-4 p-5 sm:flex-row">
        <div className="shrink-0 text-center">
          <Avatar look={draft} bg="#ece5d9" className="mx-auto h-44 w-[150px] rounded-[14px]" />
          <p className="ui-wrap-text mx-auto mt-2 max-w-[150px] text-sm font-extrabold text-[var(--text)]">{draft.displayName || "Tanpa nama"}</p>
        </div>
        <div className="min-w-0 flex-1">
          <label htmlFor="display-name" className="text-[13px] font-extrabold text-[var(--ink)]">Nama karakter</label>
          <input id="display-name" aria-label="Nama karakter" maxLength={LIMITS.name} required value={draft.displayName} onChange={(e) => set({ displayName: e.target.value })} className={`${INPUT_CLASS} mt-1.5`} />
          <label htmlFor="office-name" className="mt-3.5 block text-[13px] font-extrabold text-[var(--ink)]">Nama kantor</label>
          <input id="office-name" aria-label="Nama kantor" maxLength={LIMITS.officeName} required value={draft.officeName} onChange={(e) => set({ officeName: e.target.value })} className={`${INPUT_CLASS} mt-1.5`} />
          <label htmlFor="status" className="mt-3.5 block text-[13px] font-extrabold text-[var(--ink)]">Status</label>
          <input id="status" aria-label="Status" maxLength={LIMITS.status} value={draft.status} onChange={(e) => set({ status: e.target.value })} placeholder="Misalnya: fokus kerja, jangan diganggu" className={`${INPUT_CLASS} mt-1.5`} />
        </div>
      </div>

      <div className="mt-6 ui-card p-5">
        <h3 className="text-[17px] font-extrabold text-[var(--text)]">Gambar karakter sendiri</h3>
        <p className="mt-1 text-[13px] leading-snug text-[var(--dim)]">
          Boleh kosong. Kalau diupload, gambar satu karakter tampak penuh dengan latar transparan akan menggantikan karakter generik di bawah.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 min-h-11 rounded-full bg-[var(--ink)] px-4 py-2.5 text-sm font-extrabold text-white active:scale-95">
            <Icon d={ICONS.upload} size={16} />
            {imageBusy ? "Mengolah gambar…" : draft.imageUrl ? "Ganti gambar" : "Upload gambar"}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              aria-label="Upload gambar karakterku"
              disabled={imageBusy}
              onChange={chooseImage}
              className="sr-only"
            />
          </label>
          {draft.imageUrl && (
            <button
              type="button"
              onClick={() => set({ imageUrl: undefined })}
              className="min-h-11 rounded-full bg-[var(--chip)] px-4 py-2.5 text-sm font-extrabold text-[var(--ink)] active:scale-95"
            >
              Hapus gambar
            </button>
          )}
        </div>
      </div>

      <div className="mt-4 ui-card p-5">
        <h3 className="text-[17px] font-extrabold text-[var(--text)]">Karakter generik</h3>
        {draft.imageUrl && (
          <p className="mt-1 text-[12.5px] text-[var(--dim)]">Gambar upload sedang dipakai; pilihan ini kembali terlihat kalau gambarnya dihapus.</p>
        )}
        <Field label="Warna kulit">
          <ColorDots options={SKIN_OPTIONS} value={draft.skin} onChange={(skin) => set({ skin })} labelPrefix="Kulit" />
        </Field>
        <Field label="Rambut atau hijab">
          <ChoiceRow options={HAIR_STYLE_OPTIONS} value={draft.hairStyle} onChange={(hairStyle) => set({ hairStyle })} />
        </Field>
        <Field label="Warna rambut atau hijab">
          <ColorDots options={HAIR_COLOR_OPTIONS} value={draft.hairColor} onChange={(hairColor) => set({ hairColor })} labelPrefix="Rambut" />
        </Field>
        <Field label="Warna baju">
          <ColorDots options={SHIRT_OPTIONS} value={draft.shirt} onChange={(shirt) => set({ shirt })} labelPrefix="Baju" />
        </Field>
        <Field label="Warna celana">
          <ColorDots options={PANTS_OPTIONS} value={draft.pants} onChange={(pants) => set({ pants })} labelPrefix="Celana" />
        </Field>
        <Field label="Aksesori">
          <ChoiceRow options={ACCESSORY_OPTIONS} value={draft.accessory} onChange={(accessory) => set({ accessory })} />
        </Field>
      </div>

      <div className="mt-4 ui-card p-5">
        <h3 className="text-[17px] font-extrabold text-[var(--text)]">Sayap belakang</h3>
        <p className="mt-1 text-[13px] leading-snug text-[var(--dim)]">
          Satu ruangan ibadah universal di sebelah gym dan kolam. Pilihannya mengubah label, isi ruangan, panel, dan interior 360°-nya. Karyawan tidak dipaksa beribadah; yang mau saja yang mampir.
        </p>
        <Field label="Tempat ibadah">
          <ChoiceRow options={WORSHIP_CHOICES} value={draft.worship} onChange={(worship) => set({ worship })} />
          <p className="mt-2 text-[13px] leading-snug text-[var(--dim)]">{WORSHIP[draft.worship].desc}</p>
        </Field>
        {draft.worship === "masjid" && (
          <Field label="Kota jadwal sholat">
            <select
              aria-label="Kota jadwal sholat"
              value={draft.prayerCity}
              onChange={(e) => set({ prayerCity: e.target.value as PrayerCityId })}
              className={INPUT_CLASS}
            >
              {PRAYER_CITIES.map((city) => (
                <option key={city.id} value={city.id}>{city.name} · {city.zone}</option>
              ))}
            </select>
            <p className="mt-2 text-[12.5px] leading-snug text-[var(--dim)]">
              Jadwalnya dihitung dari koordinat pusat kota dan mengikuti jam asli. Bisa berbeda beberapa menit dari jadwal resmi setempat.
            </p>
          </Field>
        )}
      </div>

      {error && <p role="alert" className="mt-3 text-sm font-semibold text-[var(--ink)]">{error}</p>}
      <button type="submit" disabled={save.isPending || imageBusy} className="mt-5 min-h-12 w-full rounded-full bg-[var(--ink)] py-3.5 text-[15px] font-extrabold text-white active:scale-[0.98] disabled:opacity-60">
        {save.isPending ? "Menyimpan…" : "Simpan & masuk kantor"}
      </button>
    </form>
  );
}
