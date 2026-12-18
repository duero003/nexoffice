export type PanelId =
  | "chat"
  | "tim"
  | "tugas"
  | "rapat"
  | "papan"
  | "harness"
  | "kemampuan"
  | "delegasi"
  | "pengaturan"
  | "karyawan";

export type EscapeUiAction =
  | "menu"
  | "emote"
  | "panel"
  | "obrolan"
  | "debug"
  | "tampilkan-ui"
  | null;

export const PANEL_IDS: PanelId[];
export type MainNavId = "kantor" | "chat" | "tim" | "kerja" | "alat" | "pengaturan";
export const MAIN_NAV_IDS: MainNavId[];
export const KERJA_PANEL_IDS: PanelId[];
export const ALAT_PANEL_IDS: PanelId[];
export type AlatTabId = "harness" | "skill" | "mcp-katalog" | "mcp-saya";
export const ALAT_TAB_IDS: AlatTabId[];
export function navForPanel(panel: PanelId | null | undefined): MainNavId;
export function panelAfterNav(
  current: PanelId | null,
  id: PanelId | MainNavId,
): PanelId | null;
export function escapeUiAction(options?: {
  menuOpen?: boolean;
  emotesOpen?: boolean;
  panel?: PanelId | null;
  dialogueOpen?: boolean;
  debugOpen?: boolean;
  uiHidden?: boolean;
  roomFocused?: boolean;
}): EscapeUiAction;
export function cleanViewState(): {
  uiHidden: true;
  panel: null;
  menuOpen: false;
  emotesOpen: false;
  dialogueOpen: false;
  debugOpen: false;
  interiorOpen: false;
  topBarVisible: true;
};
export function isCleanViewKey(event: KeyboardEvent): boolean;
export const PAGE_MENU_IDS: PanelId[];
export const FLOATING_MENU_IDS: PanelId[];
export function panelSurface(id: PanelId | null | undefined): "halaman" | "melayang" | null;
export function officePausedForUi(panel: PanelId | null | undefined, menuOpen?: boolean): boolean;

export type SidebarMode = "penuh" | "rel" | "sembunyi";
export const SIDEBAR_STORAGE_KEY: string;
export const SIDEBAR_MODES: SidebarMode[];
export function normalizeSidebarMode(value: string | null | undefined): SidebarMode;
export function sidebarAfterAction(
  current: SidebarMode,
  action: "lipat" | "sembunyikan" | "tampilkan",
): SidebarMode;
export type SidebarSurface = SidebarMode | "chat";
export function sidebarSurface(
  panel: PanelId | null | undefined,
  sidebarMode: SidebarMode,
): SidebarSurface;

export const CHAT_PINNED_STORAGE_KEY: string;
export function normalizePinnedConversationIds(value: unknown): string[];
export function togglePinnedConversation(current: unknown, id: string): string[];
export interface ChatConversationLike {
  id: string;
  title?: string;
  searchText?: string;
  group?: unknown;
}
export type ChatConversationFilter = "semua" | "langsung" | "grup";
export function arrangeChatConversations<T extends ChatConversationLike>(
  conversations: T[],
  query?: string,
  pinnedIds?: string[],
  filter?: ChatConversationFilter,
): { pinned: T[]; direct: T[]; groups: T[]; total: number };
export function chatPhoneSurface(options?: {
  selectedId?: string | null;
  editorOpen?: boolean;
  profileOpen?: boolean;
}): "daftar" | "utas";
export const CHAT_DRAFTS_STORAGE_KEY: string;
export interface ChatDraft {
  text: string;
  mode: "pesan" | "tugas";
  replyToId: number | null;
  voiceReply: boolean;
  taskEmployeeId: string;
}
export const EMPTY_CHAT_DRAFT: ChatDraft;
export function normalizeChatDrafts(value: unknown): Record<string, ChatDraft>;
export function updateChatDraft(
  current: unknown,
  conversationId: string,
  patch: Partial<ChatDraft>,
): Record<string, ChatDraft>;
export function shortChatStatus(
  status: { state: string; label: string } | null | undefined,
  queue?: Array<{ status: string }>,
): string;
export function chatDeliveryState(
  message: { authorType: string; readByIds?: string[] } | null | undefined,
): "terkirim" | "dibaca" | null;
export function chatDayKey(iso: string): string;
export function chatListStamp(iso: string, now?: Date): string;
