// Panel and clean-view state for the office shell. This stays plain
// JavaScript on purpose: scripts/verify.mjs imports the exact same
// functions the browser bundle uses, so every close path is tested,
// not merely described.
//
// Why this exists (v0.3.3): in v0.3.2 clicking the navigation entry of
// the panel that was already open set that same panel again instead of
// closing it, the employee editor's close button went back to Tim
// instead of closing, a phone panel covered the whole screen so there
// was no outside left to tap, and the sidebar, top bar, and chat had
// no way to be hidden at all. The transitions below are the fix, in
// one place: a navigation entry toggles its panel, Kantor always
// closes, Esc peels off exactly one layer, and clean view hides the
// whole interface while permission cards stay above everything.
// v0.3.6 adds the sidebar's three shapes to the same place: the full
// labelled sidebar, a slim icon rail, or hidden outright with one
// small button to bring it back — the choice is kept locally.
// v0.3.7 adds where each menu lives, in this same place: management
// and long forms replace the office area as a full page, while the
// quick, living menus float over an office that keeps moving.
// v0.3.10 adds chat mode to the same place: Chat borrows the left
// sidebar for its conversation list without rewriting the owner's
// saved menu-sidebar shape, search and pins arrange that list, and a
// phone shows the list before it shows a thread.
// v0.3.13 merges the menu the owner found too long: six entries only
// (Kantor, Chat, Tim, Kerja, Alat, and the profile with Pengaturan at
// the bottom). Kerja holds Tugas, Rapat, Papan, and Delegasi as tabs;
// Alat holds Harness, Skill, the MCP catalog, and the owner's own MCP
// servers. The grouping lives here so the sidebar, the icon rail, the
// phone bar, and the verification all read the same six.
// v0.3.14 adds the clean chat thread's state here too: one draft per
// conversation, the header's one short status line, delivery ticks
// from real server state, and the date separator's calendar day.
// v0.3.15 adds the conversation row's small time stamp, after the
// owner circled bubbles floating in the middle of a wide thread and
// list rows grown into cards.

/** Every panel the shell can open, one at a time. */
export const PANEL_IDS = [
  "chat",
  "tim",
  "tugas",
  "rapat",
  "papan",
  "harness",
  "kemampuan",
  "delegasi",
  "pengaturan",
  "karyawan",
];

/** The six main-navigation entries, profile and Pengaturan included. */
export const MAIN_NAV_IDS = ["kantor", "chat", "tim", "kerja", "alat", "pengaturan"];

/** Kerja's tabs, in tab order. The first three float; Delegasi is a page. */
export const KERJA_PANEL_IDS = ["tugas", "rapat", "papan", "delegasi"];

/** Alat's panels: Harness, then Skill and MCP with their own tabs. */
export const ALAT_PANEL_IDS = ["harness", "kemampuan"];

/** Alat's tabs, in tab order. */
export const ALAT_TAB_IDS = ["harness", "skill", "mcp-katalog", "mcp-saya"];

/** Which of the six entries an open panel belongs to. */
export function navForPanel(panel) {
  if (!panel) return "kantor";
  if (panel === "karyawan") return "tim";
  if (KERJA_PANEL_IDS.includes(panel)) return "kerja";
  if (ALAT_PANEL_IDS.includes(panel)) return "alat";
  return MAIN_NAV_IDS.includes(panel) ? panel : "kantor";
}

/**
 * What a main-navigation entry does to the open panel. Kantor closes
 * whatever is open; the entry that owns the panel already open closes
 * it too, so Kerja dismisses Rapat and Pengaturan can always be
 * dismissed from the same button that opened it. Kerja opens on
 * Tugas and Alat on Harness, their first tabs. A specific panel id
 * still toggles itself, for the places that open one surface by name.
 * The employee editor ("karyawan") is not a navigation entry, so Tim
 * still leads back to the team from there.
 */
export function panelAfterNav(current, id) {
  if (id === "kantor") return null;
  if (id === "kerja") return KERJA_PANEL_IDS.includes(current) ? null : "tugas";
  if (id === "alat") return ALAT_PANEL_IDS.includes(current) ? null : "harness";
  return current === id ? null : id;
}

/**
 * The one layer Esc closes, most recent first: the phone Menu sheet,
 * the emote popover, the open panel, a conversation, the debug card,
 * and finally clean view itself. A permission card is never in this
 * list — Esc cannot dismiss a dangerous-action approval. While a
 * room is zoomed the office canvas owns Esc for the zoom, so clean
 * view stays on until the zoom is cleared.
 */
export function escapeUiAction({
  menuOpen = false,
  emotesOpen = false,
  panel = null,
  dialogueOpen = false,
  debugOpen = false,
  uiHidden = false,
  roomFocused = false,
} = {}) {
  if (menuOpen) return "menu";
  if (emotesOpen) return "emote";
  if (panel) return "panel";
  if (dialogueOpen) return "obrolan";
  if (debugOpen) return "debug";
  if (uiHidden && !roomFocused) return "tampilkan-ui";
  return null;
}

/**
 * Entering clean view ("lihat kantor bersih"): every panel, sheet,
 * popover, conversation, and the 360° interior close, and the shell
 * hides its sidebar (or the phone bottom bar) and the stage controls.
 * The slim top bar stays — v0.3.6, the owner's correction: only the
 * side sidebar is ever hidden, never the top bar — and it carries the
 * small show-interface button. Permission cards remain above
 * everything; they are rendered outside this state on purpose.
 */
export function cleanViewState() {
  return {
    uiHidden: true,
    panel: null,
    menuOpen: false,
    emotesOpen: false,
    dialogueOpen: false,
    debugOpen: false,
    interiorOpen: false,
    topBarVisible: true,
  };
}

/** The keyboard shortcut that toggles clean view, outside text fields. */
export function isCleanViewKey(event) {
  if (!event || event.metaKey || event.ctrlKey || event.altKey) return false;
  const target = event.target;
  if (
    target &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable)
  ) {
    return false;
  }
  return String(event.key ?? "").toLowerCase() === "h";
}

/**
 * The panels that replace the office area: Chat, Tim, Delegasi,
 * Harness, Skill and MCP, and Pengaturan need a whole work surface,
 * so they get the office area as a page. Alat became a page in
 * v0.3.13 because the MCP catalog is a searchable list, not a quick
 * card. The employee editor is not a menu, but it is Tim's own long
 * form and follows Tim.
 */
export const PAGE_MENU_IDS = ["chat", "tim", "delegasi", "harness", "kemampuan", "pengaturan"];

/**
 * The panels that float over the office: Tugas, Rapat, and Papan,
 * Kerja's quick tabs. A meeting is exactly when the owner wants to
 * watch the employees, the board is only sticky notes, and a task is
 * a quick card. None of them may take the office away.
 */
export const FLOATING_MENU_IDS = ["tugas", "rapat", "papan"];

/** Where one open panel lives: "halaman" (full page) or "melayang" (floating). */
export function panelSurface(id) {
  if (PAGE_MENU_IDS.includes(id) || id === "karyawan") return "halaman";
  if (FLOATING_MENU_IDS.includes(id)) return "melayang";
  return null;
}

/**
 * Whether the office canvas stops for what is open. A full page has
 * replaced the office, so drawing it underneath would be pure waste;
 * a floating panel must never pause it, so the employees stay alive
 * behind Rapat, Tugas, and Papan. The phone Menu sheet
 * still pauses it briefly, as it always did.
 */
export function officePausedForUi(panel, menuOpen = false) {
  return panelSurface(panel) === "halaman" || Boolean(menuOpen);
}

/** Where the sidebar shape is kept, in this browser only. */
export const SIDEBAR_STORAGE_KEY = "nexoffice.sidebar.v1";

/** The sidebar's three shapes on a wide screen. A phone keeps its bottom bar. */
export const SIDEBAR_MODES = ["penuh", "rel", "sembunyi"];

/** A stored shape this office does not know is the full sidebar, never a guess. */
export function normalizeSidebarMode(value) {
  return SIDEBAR_MODES.includes(value) ? value : "penuh";
}

/**
 * What the sidebar buttons do, like the AI apps this office sits next
 * to: "lipat" folds the full sidebar into a slim icon rail and opens
 * the rail back up, "sembunyikan" hides it outright so the office
 * gets the whole width, and "tampilkan" — the one small button left
 * in the top bar — brings the full sidebar back. Clean view is a
 * different thing and never rewrites this choice.
 */
export function sidebarAfterAction(current, action) {
  const mode = normalizeSidebarMode(current);
  if (action === "sembunyikan") return "sembunyi";
  if (action === "tampilkan") return "penuh";
  if (action === "lipat") return mode === "penuh" ? "rel" : "penuh";
  return mode;
}

/**
 * What the left sidebar is right now. Chat mode replaces the menu
 * sidebar with the wider conversation list, even when the saved menu
 * shape is the icon rail or hidden. Leaving Chat returns that saved
 * shape exactly, because chat mode never rewrites it.
 */
export function sidebarSurface(panel, sidebarMode) {
  return panel === "chat" ? "chat" : normalizeSidebarMode(sidebarMode);
}

/** Where pinned chat conversations are kept, in this browser only. */
export const CHAT_PINNED_STORAGE_KEY = "nexoffice.chatPinned.v1";

/**
 * Pinned conversation ids from local storage or from code. Broken
 * JSON, non-text entries, blanks, and duplicates never become pins.
 * An id whose conversation has gone is harmless: it matches nothing
 * in the list.
 */
export function normalizePinnedConversationIds(value) {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return [
    ...new Set(
      parsed
        .filter((id) => typeof id === "string" && id.trim())
        .map((id) => id.trim()),
    ),
  ];
}

/** Pin one conversation, or take its pin away, without touching the rest. */
export function togglePinnedConversation(current, id) {
  const pinned = normalizePinnedConversationIds(current);
  if (typeof id !== "string" || !id.trim()) return pinned;
  const cleanId = id.trim();
  return pinned.includes(cleanId)
    ? pinned.filter((candidate) => candidate !== cleanId)
    : [...pinned, cleanId];
}

/**
 * The conversation list after its Semua, Langsung, or Grup filter,
 * search, and pins. The browser prepares one honest search text per
 * conversation from its title, people, room, job, and latest message.
 * A pinned conversation appears once, in the pinned section, never
 * again under direct chats or groups. An unknown filter means Semua.
 */
export function arrangeChatConversations(conversations, query = "", pinnedIds = [], filter = "semua") {
  const pinned = new Set(normalizePinnedConversationIds(pinnedIds));
  const needle = String(query ?? "").trim().toLocaleLowerCase("id-ID");
  const kind = filter === "langsung" || filter === "grup" ? filter : "semua";
  const visible = (Array.isArray(conversations) ? conversations : []).filter((conversation) =>
    (kind === "semua" || (kind === "grup" ? Boolean(conversation?.group) : !conversation?.group)) &&
    (!needle ||
      String(conversation?.searchText ?? conversation?.title ?? "")
        .toLocaleLowerCase("id-ID")
        .includes(needle)));
  return {
    pinned: visible.filter((conversation) => pinned.has(conversation.id)),
    direct: visible.filter((conversation) => !pinned.has(conversation.id) && !conversation.group),
    groups: visible.filter((conversation) => !pinned.has(conversation.id) && conversation.group),
    total: visible.length,
  };
}

/**
 * A phone has room for one chat surface at a time. It starts on the
 * full conversation list; choosing a conversation, making a group,
 * or opening a profile shows that thread surface with a way back.
 */
export function chatPhoneSurface({ selectedId = null, editorOpen = false, profileOpen = false } = {}) {
  return selectedId || editorOpen || profileOpen ? "utas" : "daftar";
}

/** Where unsent chat drafts are kept, in this browser only. */
export const CHAT_DRAFTS_STORAGE_KEY = "nexoffice.chatDrafts.v1";

/** One conversation's unsent composer. Files stay in memory: a File
 * object cannot be written to local storage, and pretending it was
 * saved would lose it silently on reload. */
export const EMPTY_CHAT_DRAFT = {
  text: "",
  mode: "pesan",
  replyToId: null,
  voiceReply: false,
  taskEmployeeId: "",
};

function normalizeChatDraft(value) {
  if (!value || typeof value !== "object") return null;
  const draft = {
    text: typeof value.text === "string" ? value.text.slice(0, 4000) : "",
    mode: value.mode === "tugas" ? "tugas" : "pesan",
    replyToId: Number.isInteger(value.replyToId) && value.replyToId > 0
      ? value.replyToId
      : null,
    voiceReply: Boolean(value.voiceReply),
    taskEmployeeId: typeof value.taskEmployeeId === "string" ? value.taskEmployeeId : "",
  };
  return draft.text || draft.mode === "tugas" || draft.replyToId || draft.voiceReply
    ? draft
    : null;
}

/**
 * Drafts from local storage or from code, keyed by conversation.
 * Broken JSON, unknown shapes, and empty composers never become
 * drafts, so a sent message cannot come back from storage.
 */
export function normalizeChatDrafts(value) {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return {};
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const drafts = {};
  for (const [id, draft] of Object.entries(parsed)) {
    const clean = normalizeChatDraft(draft);
    if (id.trim() && clean) drafts[id] = clean;
  }
  return drafts;
}

/**
 * Change one conversation's draft without touching the others.
 * Clearing the text, quote, and switches removes the draft outright.
 * This is what lets the owner leave Chat, open another menu, and
 * find the half-written message still in its own conversation.
 */
export function updateChatDraft(current, conversationId, patch) {
  const drafts = normalizeChatDrafts(current);
  if (typeof conversationId !== "string" || !conversationId) return drafts;
  const next = normalizeChatDraft({
    ...EMPTY_CHAT_DRAFT,
    ...(drafts[conversationId] ?? {}),
    ...(patch && typeof patch === "object" ? patch : {}),
  });
  if (next) drafts[conversationId] = next;
  else delete drafts[conversationId];
  return drafts;
}

/**
 * The thread header's one short status line. A job that is really
 * running wins, then a real queue, then the employee's own state.
 * Brain, connection detail, and capabilities live in the profile,
 * so the header stays one row like a chat app.
 */
export function shortChatStatus(status, queue = []) {
  const jobs = Array.isArray(queue) ? queue : [];
  if (jobs.some((job) => job?.status === "dikerjakan")) return "lagi menjawab…";
  if (jobs.some((job) => job?.status === "antrean")) return "antre menjawab";
  if (!status) return "tidak tersambung";
  if (status.state === "online") return "online";
  if (status.state === "belum-dites") return "belum dites";
  if (status.state === "istirahat") return "istirahat";
  if (status.state === "sibuk") {
    return /menjawab/i.test(String(status.label ?? "")) ? "lagi menjawab…" : "sibuk";
  }
  return "tidak tersambung";
}

/**
 * Ticks on the owner's own bubble, from real server state only:
 * "terkirim" once the local server stored the message, "dibaca"
 * once an employee's chat or task job for it really started.
 * Employee and system messages get no ticks.
 */
export function chatDeliveryState(message) {
  if (!message || message.authorType !== "bos") return null;
  return Array.isArray(message.readByIds) && message.readByIds.length
    ? "dibaca"
    : "terkirim";
}

/** Local calendar day of one message, for the date separator. */
export function chatDayKey(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/**
 * The one small stamp on the right of a conversation row (v0.3.15),
 * the way a chat list reads: today's last message shows its clock,
 * yesterday says Kemarin, and anything older shows its short date.
 * A conversation with no message gets no stamp at all, because there
 * is no real time to show.
 */
export function chatListStamp(iso, now = new Date()) {
  const date = new Date(iso);
  const today = new Date(now);
  if (Number.isNaN(date.getTime()) || Number.isNaN(today.getTime())) return "";
  if (chatDayKey(date) === chatDayKey(today)) {
    return new Intl.DateTimeFormat("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  }
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (chatDayKey(date) === chatDayKey(yesterday)) return "Kemarin";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  }).format(date);
}
