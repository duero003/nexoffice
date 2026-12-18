// The living isometric office: map, furniture, characters, walking, and small talk.
// Everything is drawn on one canvas. The eight library characters are small
// embedded sprite sheets in their own chunks; a fresh office starts with
// none of them hired, and the first frame never waits for a sheet.
import { scheduleIdle, type IdleSlice } from "./idle";
import {
  canvasPixelRatio,
  createAdaptiveResolution,
  createFramePacer,
  normalizeVisualQuality,
  visualLoopState,
  visualProfile,
  type AdaptiveResolution,
  type FramePacer,
  type VisualQuality,
} from "./visualQuality.mjs";
import { WORSHIP, prayerState, type PrayerCityId, type WorshipKind } from "./worship";
import { bubbleMotion, typingDotOffsets } from "./motion.mjs";

export type { VisualQuality } from "./visualQuality.mjs";

export type { WorshipKind } from "./worship";

export type HairStyle = "short" | "spiky" | "long" | "bun" | "curly" | "bob" | "hijab";
export type Accessory = "none" | "glasses" | "cap" | "headphones";
export type Dir = "down" | "up" | "left" | "right";

export interface Appearance {
  skin: string;
  hairStyle: HairStyle;
  hairColor: string;
  shirt: string;
  pants: string;
  accessory: Accessory;
  /** Row in the character sprite sheet, when this person has one. */
  sprite?: string;
  /** A character image uploaded by the office owner, as a data URL. */
  imageUrl?: string;
}

export interface OfficeProfile extends Appearance {
  displayName: string;
  officeName: string;
  status: string;
  /** The new wing's worship room, chosen in the settings. */
  worship: WorshipKind;
  /** City the masjid's prayer clock follows. */
  prayerCity: PrayerCityId;
}

export interface BoardNote {
  text: string;
  color: string;
}

export const WORLD_W = 1600;
export const WORLD_MIN_Y = -1120;
export const WORLD_H = 2400;

/**
 * The square recreation wing was first drawn east of the HQ. It now stands behind the office instead, with a real courtyard
 * gap and a glass link from the meeting room, so its four rooms no
 * longer crowd the lounge or stretch the diorama sideways. Its detailed
 * furniture keeps one source denah; walking, zones, labels, glows and
 * the isometric drawing all pass through this single offset.
 */
export const WING_OFFSET = { x: -1056, y: -1088 } as const;

/**
 * The ruang rapat also gets breathing room: it sits one short glass
 * link south of the HQ rather than pressing its tall whiteboard and
 * glass straight into the robotics platform.
 */
export const RAPAT_OFFSET = { x: 0, y: 72 } as const;

/**
 * The pool's water, one square with no lane ropes or lane lines in it.
 * The source rectangle is the wing denah's; POOL_WATER is where that
 * same water really stands behind the office. The walking grid,
 * swimmers and 360 interior all derive from these two, so the water
 * can never drift between them.
 */
export const POOL_WATER_SOURCE = { x: 2144, y: 520, w: 288, h: 288 };
export const POOL_WATER = {
  ...POOL_WATER_SOURCE,
  x: POOL_WATER_SOURCE.x + WING_OFFSET.x,
  y: POOL_WATER_SOURCE.y + WING_OFFSET.y,
};

const INK = "#21282f";

export interface NpcDef {
  id: string;
  name: string;
  role: string;
  /** The job description written by the office owner. */
  jobdesk: string;
  about: string;
  look: Appearance;
  homeActivity: string;
  lines: string[];
  bubbles: string[];
  /** Which neutral workstation this employee calls home. */
  homeIndex: number;
  isRobot?: boolean;
  /** Which harness this employee runs on, for the boards. */
  harnessLabel?: string;
}

export interface LibraryCharacter {
  id: string;
  label: string;
  look: Appearance;
  isRobot?: boolean;
}

/**
 * The character library, deliberately without employee names or job
 * descriptions. A character only becomes an employee after the owner
 * chooses it, names it, and writes its jobdesk.
 */
export const CHARACTER_LIBRARY: LibraryCharacter[] = [
  {
    id: "robot-muse",
    label: "Robot Muse",
    isRobot: true,
    look: { sprite: "robot-muse", skin: "#f2c9a4", hairStyle: "bun", hairColor: "#1f8a80", shirt: "#f2c14e", pants: "#1f4d4a", accessory: "headphones" },
  },
  {
    id: "character-1",
    label: "Karakter 1",
    look: { sprite: "character-1", skin: "#d99c6a", hairStyle: "spiky", hairColor: "#241a14", shirt: "#e0654a", pants: "#2e3a4a", accessory: "headphones" },
  },
  {
    id: "character-2",
    label: "Karakter 2",
    look: { sprite: "character-2", skin: "#eab086", hairStyle: "hijab", hairColor: "#c97b84", shirt: "#7a4a63", pants: "#3a3348", accessory: "glasses" },
  },
  {
    id: "character-3",
    label: "Karakter 3",
    look: { sprite: "character-3", skin: "#b97a4e", hairStyle: "curly", hairColor: "#17110d", shirt: "#3e6b8f", pants: "#26303c", accessory: "glasses" },
  },
  {
    id: "character-4",
    label: "Karakter 4",
    look: { sprite: "character-4", skin: "#f0bd93", hairStyle: "long", hairColor: "#4a2c1a", shirt: "#4f7d5a", pants: "#e8dcc8", accessory: "none" },
  },
  {
    id: "character-5",
    label: "Karakter 5",
    look: { sprite: "character-5", skin: "#e0a878", hairStyle: "short", hairColor: "#2c1e14", shirt: "#e8dcc8", pants: "#5a4632", accessory: "glasses" },
  },
  {
    id: "character-6",
    label: "Karakter 6",
    look: { sprite: "character-6", skin: "#c98a5c", hairStyle: "bob", hairColor: "#1d1410", shirt: "#2e3a4a", pants: "#c2543a", accessory: "none" },
  },
  {
    id: "character-7",
    label: "Karakter 7",
    look: { sprite: "character-7", skin: "#a96f45", hairStyle: "short", hairColor: "#140e0a", shirt: "#23272e", pants: "#3e6b8f", accessory: "cap" },
  },
];

/** Eight employee chairs fit around the meeting table in v0.1. */
export const MAX_EMPLOYEES = 8;

export const libraryCharacter = (id: string): LibraryCharacter =>
  CHARACTER_LIBRARY.find((character) => character.id === id) ?? (CHARACTER_LIBRARY[0] as LibraryCharacter);

// ---------------------------------------------------------------- geometry

interface Rect { x: number; y: number; w: number; h: number }
interface Pt { x: number; y: number }

const offsetPoint = (p: Pt, offset: Pt): Pt => ({ x: p.x + offset.x, y: p.y + offset.y });
const offsetRect = (r: Rect, offset: Pt): Rect => ({ ...r, x: r.x + offset.x, y: r.y + offset.y });
const wingPoint = (x: number, y: number): Pt => offsetPoint({ x, y }, WING_OFFSET);
const WING_ROOM_IDS = new Set(["ibadah", "gym", "kolam-renang", "rooftop"]);

const DESK_W = 124;
const DESK_H = 62;

// The denah follows the reference diorama: open office, lab and robotics
// down the west wing; glass meeting, creative corner, a curved control
// room and the server room along the back; a polished atrium with the
// reception desk in the middle; purple studio and the big blue control
// room to the east; desks and the glass meeting lounge at the front.
interface Desk {
  owner?: "player";
  employeeIndex?: number;
  x: number;
  y: number;
  screen: string;
  tint: string;
  plant?: boolean;
}
const DESKS: Desk[] = [
  { employeeIndex: 0, x: 56, y: 72, screen: "text", tint: "#c97b84", plant: true },
  { employeeIndex: 1, x: 232, y: 72, screen: "chart", tint: "#f2c14e" },
  { owner: "player", x: 56, y: 192, screen: "data", tint: "#1f8a80", plant: true },
  { employeeIndex: 2, x: 232, y: 192, screen: "data", tint: "#62d7e8" },
  { employeeIndex: 3, x: 448, y: 560, screen: "data", tint: "#62d7e8" },
  { employeeIndex: 4, x: 600, y: 560, screen: "chart", tint: "#f2c14e" },
  { employeeIndex: 5, x: 464, y: 736, screen: "chart", tint: "#62d7e8" },
  { employeeIndex: 6, x: 640, y: 736, screen: "data", tint: "#e0654a" },
  { employeeIndex: 7, x: 552, y: 840, screen: "data", tint: "#1f8a80" },
];
/** Unowned workstations in the front rows and specialized rooms. */
const DECOR_DESKS: Desk[] = [
  { x: 816, y: 816, screen: "data", tint: "#62d7e8" },
  { x: 56, y: 824, screen: "3d", tint: "#3e6b8f" },
  { x: 1016, y: 600, screen: "art", tint: "#4f7d5a", plant: true },
  { x: 1280, y: 616, screen: "timeline", tint: "#e0654a" },
];
const deskSeat = (d: Desk): Pt => ({ x: d.x + 82, y: d.y + 10 });

const BASE_COLLIDERS: Rect[] = [
  // The recreation wing behind the HQ (x 512-1432, y -1056 to -216),
  // its courtyard gap, and the one glass link through that gap at
  // x 520-584. The gap is deliberate: the wing clears the tall back
  // wall instead of stacking over the rooms in front of it.
  { x: 0, y: WORLD_MIN_Y, w: WORLD_W, h: 64 },
  { x: 0, y: -1056, w: 512, h: 840 },
  { x: 1432, y: -1056, w: 168, h: 840 },
  { x: 0, y: -216, w: 520, h: 248 },
  { x: 584, y: -216, w: 1016, h: 248 },
  // north wall of the HQ, with the rear door from the meeting room
  { x: 0, y: 0, w: 520, h: 36 },
  { x: 584, y: 0, w: 1016, h: 36 },
  { x: 0, y: 0, w: 36, h: 928 },
  { x: 1562, y: 0, w: 38, h: 936 },
  // south wall of the main HQ, with the door to the ruang rapat link
  { x: 0, y: 924, w: 448, h: 12 },
  { x: 520, y: 924, w: 1080, h: 12 },
  // breathing room south of robotics, crossed only by the glass link
  { x: 0, y: 936, w: 448, h: 64 },
  { x: 520, y: 936, w: 1080, h: 64 },
  // the ruang rapat (x 256-704, y 1000-1256) and the void beside it
  { x: 0, y: 1000, w: 250, h: 280 },
  { x: 710, y: 1000, w: 890, h: 280 },
  { x: 256, y: 994, w: 192, h: 12 },
  { x: 520, y: 994, w: 184, h: 12 },
  { x: 250, y: 1000, w: 12, h: 256 },
  { x: 698, y: 1000, w: 12, h: 256 },
  { x: 256, y: 1250, w: 448, h: 30 },
  // west wing dividers (open office | lab | robotics)
  { x: 32, y: 314, w: 384, h: 12 },
  { x: 32, y: 570, w: 384, h: 12 },
  // west wing east wall, doors at y 176-256 / 416-496 / 720-800
  { x: 410, y: 32, w: 12, h: 144 },
  { x: 410, y: 256, w: 12, h: 160 },
  { x: 410, y: 496, w: 12, h: 224 },
  { x: 410, y: 800, w: 12, h: 128 },
  // back rooms: vertical dividers
  { x: 730, y: 32, w: 12, h: 256 },
  { x: 1050, y: 32, w: 12, h: 256 },
  { x: 1274, y: 32, w: 12, h: 288 },
  // back rooms south wall, doors at x 540-620 / 856-936 / 1120-1190
  { x: 416, y: 282, w: 124, h: 12 },
  { x: 620, y: 282, w: 236, h: 12 },
  { x: 936, y: 282, w: 184, h: 12 },
  { x: 1190, y: 282, w: 90, h: 12 },
  // server room south wall, door at x 1330-1410
  { x: 1280, y: 314, w: 50, h: 12 },
  { x: 1410, y: 314, w: 158, h: 12 },
  // purple studio, door in its north wall at x 1040-1120
  { x: 992, y: 442, w: 48, h: 12 },
  { x: 1120, y: 442, w: 128, h: 12 },
  { x: 986, y: 448, w: 12, h: 256 },
  { x: 992, y: 698, w: 256, h: 12 },
  // big control room, door at the east end of its north wall
  { x: 1248, y: 378, w: 232, h: 12 },
  { x: 1242, y: 384, w: 12, h: 320 },
  { x: 1248, y: 698, w: 320, h: 12 },
  // front glass meeting, door in its west wall at y 768-848
  { x: 1050, y: 704, w: 12, h: 64 },
  { x: 1050, y: 848, w: 12, h: 80 },
  // furniture
  ...[...DESKS, ...DECOR_DESKS].map((d) => ({ x: d.x + 2, y: d.y + 20, w: DESK_W - 4, h: DESK_H - 20 })),
  { x: 500, y: 128, w: 184, h: 84 }, // glass meeting table, back
  { x: 760, y: 44, w: 210, h: 50 }, // coffee counter
  { x: 996, y: 44, w: 52, h: 56 }, // fridge
  { x: 912, y: 196, w: 128, h: 20 }, // orange sofa, creative corner
  { x: 776, y: 180, w: 72, h: 52 }, // cafe table
  { x: 1096, y: 148, w: 156, h: 74 }, // curved console, back control
  { x: 1312, y: 56, w: 38, h: 72 }, { x: 1312, y: 144, w: 38, h: 72 },
  { x: 1408, y: 56, w: 38, h: 72 }, { x: 1408, y: 144, w: 38, h: 72 },
  { x: 1504, y: 56, w: 38, h: 72 }, { x: 1504, y: 144, w: 38, h: 72 },
  { x: 264, y: 340, w: 142, h: 54 }, // green specimen tanks
  { x: 44, y: 340, w: 156, h: 46 }, // lab bench, back
  { x: 136, y: 448, w: 188, h: 56 }, // lab island
  { x: 56, y: 520, w: 168, h: 38 }, // lab bench, front
  { x: 94, y: 630, w: 80, h: 46 }, // robot arm 1
  { x: 254, y: 618, w: 80, h: 46 }, // robot arm 2
  { x: 262, y: 778, w: 80, h: 46 }, // robot arm 3
  { x: 44, y: 588, w: 58, h: 40 }, // robotics machine
  { x: 184, y: 590, w: 60, h: 14 }, // lab status monitor
  { x: 44, y: 716, w: 112, h: 40 }, // workbench
  { x: 340, y: 592, w: 60, h: 46 }, // crates
  { x: 472, y: 336, w: 156, h: 76 }, // atrium pool with cyan tanks
  { x: 704, y: 428, w: 168, h: 66 }, // curved reception
  { x: 452, y: 664, w: 184, h: 20 }, // notes board
  { x: 880, y: 336, w: 38, h: 38 }, // water dispenser
  { x: 896, y: 560, w: 66, h: 46 }, // printer
  { x: 1008, y: 488, w: 66, h: 42 }, // drawing tablet 1
  { x: 1152, y: 488, w: 66, h: 42 }, // drawing tablet 2
  { x: 1196, y: 548, w: 28, h: 28 }, // mic stand
  { x: 1144, y: 616, w: 94, h: 46 }, // mixing console
  { x: 1300, y: 462, w: 190, h: 78 }, // big curved console
  { x: 1272, y: 404, w: 196, h: 26 }, // curved video wall, back
  { x: 1258, y: 430, w: 26, h: 96 }, // curved video wall, west
  { x: 1472, y: 628, w: 72, h: 36 }, // equipment bench
  { x: 712, y: 382, w: 152, h: 14 }, // screen wall behind reception
  { x: 1196, y: 892, w: 168, h: 26 }, // lounge bookshelf
  { x: 1128, y: 764, w: 208, h: 84 }, // front meeting table
  { x: 1384, y: 820, w: 136, h: 20 }, // lounge sofa, clear of both rims
  { x: 1400, y: 744, w: 148, h: 18 }, // colourful lounge chairs
  { x: 1072, y: 864, w: 58, h: 50 }, // arcade
  ...[
    { x: 344, y: 1008, w: 272, h: 96 }, // the big meeting-room table
    { x: 556, y: 938, w: 132, h: 16 }, // presentation screen
    { x: 276, y: 938, w: 112, h: 16 }, // meeting whiteboard
    { x: 268, y: 1112, w: 62, h: 34 }, // coffee cart
  ].map((r) => offsetRect(r, RAPAT_OFFSET)),
  // ---- the rear wing, square and roomy: four rooms of exactly
  // 384x384 in a two-by-two, with real corridors between them. These
  // are its source-denah colliders; WING_OFFSET places the whole wing
  // behind the HQ, never over it.
  ...[
    // rooftop block: west wall (stair landing opens at y 32-96), south, east
    { x: 1642, y: 96, w: 12, h: 320 },
    { x: 1648, y: 410, w: 384, h: 12 },
    { x: 2026, y: 32, w: 12, h: 384 },
    // worship room: west, and the south wall with its door at x 2264-2328
    { x: 2098, y: 32, w: 12, h: 384 },
    { x: 2104, y: 410, w: 160, h: 12 },
    { x: 2328, y: 410, w: 160, h: 12 },
    // gym: north, west, south, and the east wall with its door at y 656-720
    { x: 1648, y: 482, w: 384, h: 12 },
    { x: 1642, y: 488, w: 12, h: 384 },
    { x: 1648, y: 866, w: 384, h: 12 },
    { x: 2026, y: 488, w: 12, h: 168 },
    { x: 2026, y: 720, w: 12, h: 152 },
    // pool: west, south, and the north wall with its door at x 2264-2328
    { x: 2098, y: 488, w: 12, h: 384 },
    { x: 2104, y: 866, w: 384, h: 12 },
    { x: 2104, y: 482, w: 160, h: 12 },
    { x: 2328, y: 482, w: 160, h: 12 },
    // the water itself is walkable (that is the point), but its rim only
    // opens at the west steps and the east ladder, so nobody cuts across
    // the pool in their work clothes on the way to a lounger
    { x: 2144, y: 514, w: 288, h: 12 },
    { x: 2144, y: 802, w: 288, h: 12 },
    { x: 2138, y: 520, w: 12, h: 112 },
    { x: 2138, y: 696, w: 12, h: 112 },
    { x: 2426, y: 520, w: 12, h: 112 },
    { x: 2426, y: 696, w: 12, h: 112 },
    // gym furniture (treadmill belts and bikes stay free: people use them)
    { x: 1732, y: 512, w: 52, h: 26 }, { x: 1796, y: 512, w: 52, h: 26 }, // treadmill consoles
    { x: 1932, y: 600, w: 38, h: 104 }, // dumbbell rack
    { x: 1780, y: 644, w: 96, h: 40 }, // bench press
    { x: 1880, y: 636, w: 34, h: 34 }, // punching bag
    { x: 1712, y: 496, w: 18, h: 72 }, // lockers
    // pool furniture
    { x: 2132, y: 494, w: 12, h: 30 }, // lifeguard chair legs (the deck path slips past)
    { x: 2452, y: 818, w: 24, h: 34 }, // towel shelf (deck path slips past)
    // rooftop planters, table and telescope
    { x: 1672, y: 40, w: 120, h: 26 }, { x: 1888, y: 40, w: 120, h: 26 },
    { x: 1672, y: 368, w: 104, h: 30 }, { x: 1864, y: 372, w: 88, h: 28 },
    { x: 1816, y: 196, w: 60, h: 42 }, // garden table
    { x: 1960, y: 160, w: 32, h: 32 }, // telescope
  ].map((r) => offsetRect(r, WING_OFFSET)),
];

/** The worship room's solid furniture, which changes with the choice. */
function worshipCollidersSource(kind: WorshipKind): Rect[] {
  switch (kind) {
    case "masjid":
      return [
        { x: 2260, y: 34, w: 72, h: 32 }, // mihrab
        { x: 2348, y: 40, w: 38, h: 40 }, // mimbar
        { x: 2128, y: 420, w: 120, h: 26 }, // tempat wudu, di lorong luar masjid
        { x: 2390, y: 72, w: 26, h: 84 }, // rak kitab
      ];
    case "gereja":
      return [
        { x: 2252, y: 46, w: 88, h: 34 }, // altar
        { x: 2372, y: 44, w: 42, h: 60 }, // piano
        ...[116, 164, 212, 260].flatMap((y) => [
          { x: 2204, y: y + 14, w: 64, h: 12 },
          { x: 2324, y: y + 14, w: 64, h: 12 },
        ]),
      ];
    case "klenteng":
      return [
        { x: 2232, y: 40, w: 128, h: 40 }, // altar
        { x: 2276, y: 112, w: 40, h: 36 }, // tempat dupa besar
        { x: 2182, y: 68, w: 36, h: 68 },
        { x: 2374, y: 68, w: 36, h: 68 },
      ];
    case "pura":
      return [
        { x: 2264, y: 34, w: 64, h: 46 }, // pelinggih utama
        { x: 2190, y: 42, w: 42, h: 38 },
        { x: 2360, y: 42, w: 42, h: 38 },
        { x: 2268, y: 120, w: 56, h: 28 }, // meja sesajen
      ];
    case "vihara":
      return [
        { x: 2256, y: 36, w: 80, h: 42 }, // patung Buddha
        { x: 2276, y: 108, w: 40, h: 24 }, // meja dupa
        { x: 2378, y: 56, w: 34, h: 34 }, // lonceng
        { x: 2180, y: 56, w: 30, h: 72 }, // rak kitab
      ];
    case "tenang":
      return [
        { x: 2270, y: 52, w: 52, h: 42 }, // kolam kecil
        { x: 2180, y: 52, w: 34, h: 88 },
        { x: 2378, y: 52, w: 34, h: 88 },
      ];
  }
}

function worshipColliders(kind: WorshipKind): Rect[] {
  return worshipCollidersSource(kind).map((r) => offsetRect(r, WING_OFFSET));
}

let COLLIDERS: Rect[] = [...BASE_COLLIDERS, ...worshipColliders("masjid")];

/** Colliders bucketed by 64px cell, so a tap or a path check only ever
 *  looks at the handful of furniture near the point, not the whole HQ. */
const COLLIDER_BUCKETS = new Map<number, Rect[]>();
const colliderBucketKey = (bx: number, by: number) => (bx + 8) * 128 + (by + 32);

function pointBlocked(x: number, y: number, pad: number): boolean {
  const near = pad <= 8
    ? COLLIDER_BUCKETS.get(colliderBucketKey(Math.floor(x / 64), Math.floor(y / 64))) ?? []
    : COLLIDERS;
  for (const r of near) {
    if (x > r.x - pad && x < r.x + r.w + pad && y > r.y - pad * 0.7 && y < r.y + r.h + pad * 0.7) return true;
  }
  return false;
}

// A* over a 16px grid, then line-of-sight smoothing so people walk like
// people instead of rooks.
const CELL = 16;
const COLS = WORLD_W / CELL;
const ROWS = WORLD_H / CELL;
const GRID: boolean[] = [];

/**
 * (Re)build the buckets and the walking grid. This runs once at start
 * and again only when the worship room changes identity in the
 * settings — benches are solid, prayer mats are not.
 */
function rebuildColliders() {
  COLLIDER_BUCKETS.clear();
  for (const r of COLLIDERS) {
    for (let bx = Math.floor((r.x - 8) / 64); bx <= Math.floor((r.x + r.w + 8) / 64); bx++) {
      for (let by = Math.floor((r.y - 8) / 64); by <= Math.floor((r.y + r.h + 8) / 64); by++) {
        const key = colliderBucketKey(bx, by);
        const list = COLLIDER_BUCKETS.get(key);
        if (list) list.push(r); else COLLIDER_BUCKETS.set(key, [r]);
      }
    }
  }
  GRID.length = 0;
  for (let gy = 0; gy < ROWS; gy++) {
    for (let gx = 0; gx < COLS; gx++) {
      GRID.push(pointBlocked(gx * CELL + 8, WORLD_MIN_Y + gy * CELL + 8, 7));
    }
  }
}
rebuildColliders();

let worshipLayout: WorshipKind = "masjid";
function setWorshipLayout(kind: WorshipKind) {
  if (kind === worshipLayout) return;
  worshipLayout = kind;
  COLLIDERS = [...BASE_COLLIDERS, ...worshipColliders(kind)];
  rebuildColliders();
}

const cellFree = (gx: number, gy: number) =>
  gx >= 0 && gy >= 0 && gx < COLS && gy < ROWS && !GRID[gy * COLS + gx];

function nearestFree(p: Pt): { gx: number; gy: number } {
  const gx = Math.min(COLS - 1, Math.max(0, Math.floor(p.x / CELL)));
  const gy = Math.min(ROWS - 1, Math.max(0, Math.floor((p.y - WORLD_MIN_Y) / CELL)));
  if (cellFree(gx, gy)) return { gx, gy };
  for (let ring = 1; ring < 12; ring++) {
    for (let dy = -ring; dy <= ring; dy++) {
      for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        if (cellFree(gx + dx, gy + dy)) return { gx: gx + dx, gy: gy + dy };
      }
    }
  }
  return { gx, gy };
}

function lineClear(a: Pt, b: Pt): boolean {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(1, Math.ceil(dist / 8));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (pointBlocked(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, 7)) return false;
  }
  return true;
}

export function findPath(from: Pt, to: Pt): Pt[] {
  if (lineClear(from, to)) return [to];
  const s = nearestFree(from);
  const g = nearestFree(to);
  const start = s.gy * COLS + s.gx;
  const goal = g.gy * COLS + g.gx;
  const came = new Map<number, number>();
  const cost = new Map<number, number>([[start, 0]]);
  const open: Array<{ i: number; f: number }> = [{ i: start, f: 0 }];
  const heapPush = (item: { i: number; f: number }) => {
    open.push(item);
    let i = open.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if ((open[parent]?.f ?? 0) <= (open[i]?.f ?? 0)) break;
      [open[parent], open[i]] = [open[i] as { i: number; f: number }, open[parent] as { i: number; f: number }];
      i = parent;
    }
  };
  const heapPop = () => {
    const top = open[0];
    const lastItem = open.pop();
    if (open.length && lastItem) {
      open[0] = lastItem;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < open.length && (open[l]?.f ?? 1e9) < (open[m]?.f ?? 1e9)) m = l;
        if (r < open.length && (open[r]?.f ?? 1e9) < (open[m]?.f ?? 1e9)) m = r;
        if (m === i) break;
        [open[m], open[i]] = [open[i] as { i: number; f: number }, open[m] as { i: number; f: number }];
        i = m;
      }
    }
    return top;
  };
  const dirs = [
    [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
    [1, 1, 1.41], [1, -1, 1.41], [-1, 1, 1.41], [-1, -1, 1.41],
  ] as const;
  let guard = 0;
  while (open.length && guard++ < 36000) {
    const cur = heapPop();
    if (!cur) break;
    if (cur.i === goal) break;
    const cx = cur.i % COLS;
    const cy = Math.floor(cur.i / COLS);
    for (const [dx, dy, w] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!cellFree(nx, ny)) continue;
      if (dx && dy && (!cellFree(cx + dx, cy) || !cellFree(cx, cy + dy))) continue;
      const ni = ny * COLS + nx;
      const nc = (cost.get(cur.i) ?? 0) + w;
      if (nc < (cost.get(ni) ?? 1e9)) {
        cost.set(ni, nc);
        came.set(ni, cur.i);
        heapPush({ i: ni, f: nc + Math.hypot(g.gx - nx, g.gy - ny) });
      }
    }
  }
  if (!came.has(goal) && goal !== start) return [];
  const cells: Pt[] = [];
  let cur = goal;
  while (cur !== start) {
    cells.unshift({ x: (cur % COLS) * CELL + 8, y: WORLD_MIN_Y + Math.floor(cur / COLS) * CELL + 8 });
    const prev = came.get(cur);
    if (prev === undefined) break;
    cur = prev;
  }
  cells.push(to);
  // smooth
  const out: Pt[] = [];
  let anchor = from;
  let i = 0;
  while (i < cells.length) {
    let j = cells.length - 1;
    while (j > i && !lineClear(anchor, cells[j] as Pt)) j--;
    const next = cells[j] as Pt;
    out.push(next);
    anchor = next;
    i = j + 1;
  }
  return out;
}

// ---------------------------------------------------------------- drawing

type Ctx = CanvasRenderingContext2D;

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(((n >> 16) & 255) + amt);
  const g = clamp(((n >> 8) & 255) + amt);
  const b = clamp((n & 255) + amt);
  return `rgb(${r},${g},${b})`;
}

function rr(c: Ctx, x: number, y: number, w: number, h: number, r: number) {
  if (w <= 0 || h <= 0) { c.beginPath(); return; }
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + rad, y);
  c.arcTo(x + w, y, x + w, y + h, rad);
  c.arcTo(x + w, y + h, x, y + h, rad);
  c.arcTo(x, y + h, x, y, rad);
  c.arcTo(x, y, x + w, y, rad);
  c.closePath();
}

function box(c: Ctx, x: number, y: number, w: number, h: number, fill: string, r = 3, stroke?: string) {
  rr(c, x, y, w, h, r);
  c.fillStyle = fill;
  c.fill();
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = 2;
    c.stroke();
  }
}

function ellipse(c: Ctx, x: number, y: number, rx: number, ry: number, fill: string) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  c.fillStyle = fill;
  c.fill();
}

function label(c: Ctx, text: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = "center", weight = 700) {
  c.font = `${weight} ${size}px "Trebuchet MS", Verdana, system-ui, sans-serif`;
  c.textAlign = align;
  c.textBaseline = "middle";
  c.fillStyle = color;
  c.fillText(text, x, y);
}

export interface Pose {
  dir: Dir;
  phase: number; // walk cycle; one full turn is two steps
  /** How fully the walk is in: 0 standing, 1 striding. Eased in and out
   *  with the person's speed, so nobody snaps between standing and walking. */
  gait: number;
  /** Speed relative to a normal stroll, for stride length. */
  pace: number;
  moving: boolean;
  sitting: boolean;
  typing: boolean;
  coffee: boolean;
  blink: boolean;
  time: number;
}


/**
 * The library characters: one small WebP sheet (8 characters x front,
 * right, left, back), embedded as text in its own chunk. Drawing a sprite is
 * one blit — cheaper than the code-drawn stand-in it replaces.
 */
const SPRITE_ROWS: Record<string, number> = {
  "robot-muse": 0,
  "character-1": 1,
  "character-2": 2,
  "character-3": 3,
  "character-4": 4,
  "character-5": 5,
  "character-6": 6,
  "character-7": 7,
};
const SPRITE_COLS: Record<Dir, number> = { down: 0, right: 1, left: 2, up: 3 };
const CELL_W = 112;
const CELL_H = 168;
// The sheets are separate chunks, parsed and decoded off the first-frame
// path. The standing sheet starts as soon as this module loads, in
// parallel with the boot data; the walking sheet is only asked for in
// idle time after the office is already on screen. Until a sheet is
// ready the code-drawn stand-in character covers for it, so nobody is
// ever missing from the floor.
let spriteImg: HTMLImageElement | null = null;
let walkImg: HTMLImageElement | null = null;
const spritesReady = () => Boolean(spriteImg && spriteImg.complete && spriteImg.naturalWidth > 0);
const walkReady = () => Boolean(walkImg && walkImg.complete && walkImg.naturalWidth > 0);

const characterImageListeners = new Set<() => void>();
function notifyCharacterImages() {
  for (const listener of [...characterImageListeners]) listener();
}
/** Told when a sprite sheet or an uploaded character finishes decoding. */
export function subscribeCharacterImages(listener: () => void): () => void {
  characterImageListeners.add(listener);
  return () => { characterImageListeners.delete(listener); };
}

async function decodeSheet(src: string): Promise<HTMLImageElement | null> {
  if (typeof Image === "undefined") return null;
  const img = new Image();
  img.decoding = "async";
  img.src = src;
  try {
    await img.decode();
  } catch {
    return null;
  }
  return img.naturalWidth > 0 ? img : null;
}

let standingPromise: Promise<boolean> | null = null;
export function prepareStandingSprites(): Promise<boolean> {
  if (spritesReady()) return Promise.resolve(true);
  standingPromise ??= import("./characterSheet")
    .then(async ({ CHARACTER_SHEET }) => {
      spriteImg = await decodeSheet(CHARACTER_SHEET);
      if (spriteImg) notifyCharacterImages();
      return Boolean(spriteImg);
    })
    .catch(() => false);
  return standingPromise;
}

let walkingPromise: Promise<boolean> | null = null;
export function prepareWalkingSprites(): Promise<boolean> {
  if (walkReady()) return Promise.resolve(true);
  walkingPromise ??= import("./walkingSheet")
    .then(async ({ WALKING_SHEET }) => {
      walkImg = await decodeSheet(WALKING_SHEET);
      if (walkImg) notifyCharacterImages();
      return Boolean(walkImg);
    })
    .catch(() => false);
  return walkingPromise;
}

/** Both sheets, for the 360 interior, which is itself loaded lazily. */
export async function prepareCharacterSprites(): Promise<boolean> {
  const [standing, walking] = await Promise.all([
    prepareStandingSprites(),
    prepareWalkingSprites(),
  ]);
  return standing && walking;
}

if (typeof window !== "undefined") void prepareStandingSprites();

/**
 * Walking uses separated body parts after the old
 * bug: a side-view standing sprite already contains both legs, and the
 * previous rig duplicated that whole lower body as the near and far leg,
 * so every stride carried two legs. The walking sheet instead holds a cleaned
 * upper body for each direction and genuinely individual legs for the front and side, and separate legs from the back
 * view for walking away. Columns are the four upper bodies, front left and
 * right, the side leg and its shaded far copy, then back left and right.
 * Every leg cell shares the hip pivot x=56, so a walker is still only
 * three to five small blits and the office stays light.
 */
function drawWalk(c: Ctx, row: number, dir: Dir, pose: Pose) {
  const img = walkImg;
  if (!img) return;
  const robot = row === 0;
  const hipY = robot ? 138 : 95;
  const kneeY = 130;
  const { phase: th, gait } = pose;
  const stride = gait * (0.82 + 0.22 * Math.min(1.4, pose.pace));
  // The body is highest as the legs pass each other, lowest at each landing.
  // The legs keep their own baseline, so the planted foot does not bounce.
  const bob = -Math.cos(2 * th) * (robot ? 1.6 : 2.4) * gait;
  const around = (px: number, py: number, angle: number, draw: () => void) => {
    c.save();
    c.translate(px, py);
    c.rotate(angle);
    c.translate(-px, -py);
    draw();
    c.restore();
  };
  const cell = (col: number, y0 = 0, y1 = CELL_H) => {
    c.drawImage(img, col * CELL_W, row * CELL_H + y0, CELL_W, y1 - y0, 0, y0, CELL_W, y1 - y0);
  };

  if (dir === "left" || dir === "right") {
    const facing = dir === "right" ? 1 : -1;
    const leg = (col: number, ph: number, hipRight: number) => {
      const hipX = facing > 0 ? hipRight : CELL_W - hipRight;
      const source = (y0 = 0, y1 = CELL_H) => {
        c.save();
        if (facing < 0) {
          c.translate(CELL_W, 0);
          c.scale(-1, 1);
        }
        c.translate(hipRight - 56, 0);
        cell(col, y0, y1);
        c.restore();
      };
      // Canvas rotation runs clockwise and a leg points down, so the sign
      // below is what swings the foot toward the facing direction. The two
      // legs are half a cycle apart: one steps while the other stands.
      around(hipX, hipY, -(robot ? 0.4 : 0.34) * Math.sin(ph) * stride * facing, () => {
        if (robot) {
          source();
          return;
        }
        // The knee bends only while this leg swings through, then the shin
        // straightens again before the foot lands.
        const swing = Math.max(0, Math.cos(ph + 0.2));
        const bend = (0.05 + 0.58 * Math.pow(swing, 1.35)) * gait;
        around(hipX, kneeY, bend * facing, () => source(kneeY - 3, CELL_H));
        source(0, kneeY + 3);
      });
    };
    leg(7, th + Math.PI, 52); // shaded far leg first
    leg(6, th, 56);
    // A slight lean into the walk, shoulders a touch ahead of the hips.
    c.save();
    c.translate(facing * 1.2 * gait, bob);
    around(56, hipY, 0.035 * gait * facing, () => cell(SPRITE_COLS[dir]));
    c.restore();
    return;
  }

  // Toward or away from the camera, the individual feet take turns
  // lifting while the weight shifts over the leg that stays planted.
  const sway = Math.cos(th) * 2 * gait;
  const cols = dir === "down" ? [4, 5] : [8, 9];
  const hips = robot ? [43, 68] : [46, 66];
  const parts = [
    { col: cols[0] ?? 4, ph: th, hipX: hips[0] ?? 46 },
    { col: cols[1] ?? 5, ph: th + Math.PI, hipX: hips[1] ?? 66 },
  ].sort((a, b) => Math.sin(a.ph) - Math.sin(b.ph));
  for (const part of parts) {
    const swing = Math.max(0, Math.cos(part.ph + 0.15));
    const lift = (robot ? 5 : 8) * Math.pow(swing, 1.25) * stride;
    const x = part.hipX + sway * 0.35 + (56 - part.hipX) * 0.08 * swing * gait;
    c.save();
    c.translate(x - 56, -lift);
    around(56, hipY, -0.055 * Math.sin(part.ph) * gait, () => cell(part.col));
    c.restore();
  }
  c.save();
  c.translate(sway, bob);
  cell(SPRITE_COLS[dir]);
  c.restore();
}

function drawSprite(c: Ctx, x: number, y: number, id: string, pose: Pose, height = 80): boolean {
  const row = SPRITE_ROWS[id];
  if (row === undefined || !spritesReady() || !spriteImg) return false;
  const col = SPRITE_COLS[pose.dir];
  ellipse(c, x, y + 2, pose.sitting ? 13 : 15, 4.5, "rgba(43,28,16,0.28)");
  const walking = !pose.sitting && pose.gait > 0.02 && walkReady();
  const bob = walking
    ? 0
    : pose.typing
      ? Math.sin(pose.time * 10) * 0.5
      : Math.sin(pose.time * 1.6 + x * 0.01) * 0.7;
  if (walking) {
    const k = height / CELL_H;
    c.save();
    c.translate(x - (CELL_W / 2) * k, y - CELL_H * k);
    c.scale(k, k);
    c.imageSmoothingEnabled = true;
    drawWalk(c, row, pose.dir, pose);
    c.restore();
  } else {
    // No sitting pose on the sheets: show the upper body, settled into the chair.
    const srcH = pose.sitting ? 124 : CELL_H;
    const destH = (height * srcH) / CELL_H;
    const destW = (height * CELL_W) / CELL_H;
    c.save();
    c.translate(x, y + bob);
    c.imageSmoothingEnabled = true;
    c.drawImage(
      spriteImg,
      col * CELL_W, row * CELL_H, CELL_W, srcH,
      -destW / 2, -destH + (pose.sitting ? 6 : 0), destW, destH,
    );
    c.restore();
  }
  if (pose.coffee && pose.dir === "down" && !pose.sitting) {
    const cx = x + 15;
    const cy = y - 38 + bob;
    box(c, cx - 4.5, cy - 7, 9, 11, "#f7f1e5", 2, INK);
    box(c, cx - 4.5, cy - 3, 9, 4.5, "#c2543a", 1);
    box(c, cx - 5.5, cy - 9, 11, 3, "#5a4632", 1.5, INK);
  }
  return true;
}

const uploadedImages = new Map<string, HTMLImageElement>();

function uploadedImage(url: string): HTMLImageElement | null {
  if (typeof Image === "undefined") return null;
  let img = uploadedImages.get(url);
  if (!img) {
    img = new Image();
    img.decoding = "async";
    img.src = url;
    uploadedImages.set(url, img);
    void img.decode().then(notifyCharacterImages).catch(() => {});
  }
  return img;
}

/**
 * A character uploaded by the owner. One image is used as a friendly
 * billboard in every direction (mirrored when walking left), with the
 * same small bob and shadow as everybody else. Transparent full-body
 * PNG or WebP files look best.
 */
function drawUploadedCharacter(
  c: Ctx,
  x: number,
  y: number,
  url: string,
  pose: Pose,
  height = 80,
): boolean {
  const img = uploadedImage(url);
  if (!img || !img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) return false;
  ellipse(c, x, y + 2, pose.sitting ? 13 : 15, 4.5, "rgba(43,28,16,0.28)");
  const srcH = pose.sitting ? img.naturalHeight * 0.78 : img.naturalHeight;
  const scale = Math.min(height / srcH, (height * 0.86) / img.naturalWidth);
  const destW = img.naturalWidth * scale;
  const destH = srcH * scale;
  const bob = pose.gait > 0.02
    ? -Math.cos(2 * pose.phase) * 2.2 * pose.gait
    : pose.typing
      ? Math.sin(pose.time * 10) * 0.5
      : Math.sin(pose.time * 1.6 + x * 0.01) * 0.7;
  c.save();
  c.translate(x, y + bob);
  if (pose.dir === "left") c.scale(-1, 1);
  c.imageSmoothingEnabled = true;
  c.drawImage(
    img,
    0, 0, img.naturalWidth, srcH,
    -destW / 2, -destH + (pose.sitting ? 6 : 0), destW, destH,
  );
  c.restore();
  return true;
}

/** Is this world point in the pool's water? */
export function inPoolWater(x: number, y: number): boolean {
  return x > POOL_WATER.x + 4 && x < POOL_WATER.x + POOL_WATER.w - 4 &&
    y > POOL_WATER.y + 4 && y < POOL_WATER.y + POOL_WATER.h - 4;
}

/**
 * One swimmer, waterline at (x, y). The old way — a standing sprite in
 * work clothes clipped straight across the thighs — looked wrong, so a swimmer is now what a swimmer looks like from up
 * here: head and shoulders above the surface, foam where the body meets
 * the water, ripples spreading out, and the rest of them a soft shadow
 * under the blue. No walk cycle in the water, just a gentle bob.
 */
export function drawSwimmer(c: Ctx, x: number, y: number, look: Appearance, pose: Pose) {
  const t = pose.time;
  const bob = Math.sin(t * 2.2) * 1.8;
  // the submerged body, a soft shadow trailing under the surface
  const trail = pose.dir === "left" ? 10 : pose.dir === "right" ? -10 : 0;
  ellipse(c, x + trail, y + 7, 17, 6.5, "rgba(10,70,110,0.35)");
  ellipse(c, x + trail * 1.8, y + 9, 11, 4.5, "rgba(10,70,110,0.22)");
  // ripples spreading from the swimmer
  for (let i = 0; i < 2; i++) {
    const f = (t * 0.45 + i * 0.5) % 1;
    c.strokeStyle = `rgba(225,250,255,${0.8 * (1 - f)})`;
    c.lineWidth = 2;
    c.beginPath();
    c.ellipse(x, y + 4, 15 + f * 24, 5.5 + f * 8, 0, 0, Math.PI * 2);
    c.stroke();
  }
  const uploaded = look.imageUrl ? uploadedImage(look.imageUrl) : null;
  const row = look.sprite ? SPRITE_ROWS[look.sprite] : undefined;
  if (uploaded && uploaded.complete && uploaded.naturalWidth > 0 && uploaded.naturalHeight > 0) {
    const srcH = uploaded.naturalHeight * 0.38;
    const scale = Math.min(34 / srcH, 42 / uploaded.naturalWidth);
    const destW = uploaded.naturalWidth * scale;
    const destH = srcH * scale;
    c.save();
    c.translate(x, y + 3 + bob);
    if (pose.dir === "left") c.scale(-1, 1);
    c.imageSmoothingEnabled = true;
    c.drawImage(uploaded, 0, 0, uploaded.naturalWidth, srcH, -destW / 2, -destH, destW, destH);
    c.restore();
  } else if (row !== undefined && spritesReady() && spriteImg) {
    // head and shoulders only: the top of the cell, at standing scale
    const srcH = 62;
    const destH = (80 * srcH) / CELL_H;
    const destW = (80 * CELL_W) / CELL_H;
    c.save();
    c.imageSmoothingEnabled = true;
    c.drawImage(
      spriteImg,
      SPRITE_COLS[pose.dir] * CELL_W, row * CELL_H, CELL_W, srcH,
      x - destW / 2, y + 3 + bob - destH, destW, destH,
    );
    c.restore();
  } else {
    // while the sheet is still loading: the code-drawn stand-in, sunk to the shoulders
    c.save();
    c.beginPath();
    c.rect(x - 34, y - 70, 68, 74);
    c.clip();
    drawCharacter(c, x, y + 31 + bob, { ...look, sprite: undefined, imageUrl: undefined }, {
      ...pose, gait: 0, moving: false, sitting: false, typing: false, coffee: false,
    });
    c.restore();
  }
  // foam collar where shoulders meet water, hiding the join completely
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const fx = x + Math.cos(a) * 13.5;
    const fy = y + 3.5 + Math.sin(a) * 4.6 + Math.sin(t * 3 + i * 1.7) * 0.9;
    const r = 3.4 + ((i * 7) % 3) * 1.1;
    ellipse(c, fx, fy, r + 1.6, r * 0.62, "rgba(190,235,250,0.9)");
    ellipse(c, fx, fy - 0.8, r, r * 0.55, "rgba(250,254,255,0.95)");
  }
  // a few droplets kicked up behind
  for (let i = 0; i < 4; i++) {
    const f = (t * 0.9 + i * 0.27) % 1;
    const dx = trail * (1.2 + f) + (i - 1.5) * 5;
    ellipse(c, x + dx, y + 2 - Math.sin(f * Math.PI) * 7, 1.7, 2.2,
      `rgba(230,250,255,${0.9 * (1 - f)})`);
  }
}

/** One office character, feet at (x, y): uploaded image, library sprite, or code-drawn stand-in. */
export function drawCharacter(c: Ctx, x: number, y: number, look: Appearance, pose: Pose) {
  if (look.imageUrl && drawUploadedCharacter(c, x, y, look.imageUrl, pose)) return;
  if (look.sprite && drawSprite(c, x, y, look.sprite, pose)) return;
  const { dir, sitting } = pose;
  const moving = pose.gait > 0.02;
  const swing = Math.sin(pose.phase) * pose.gait;
  // Highest as the legs pass, lowest at each landing, like the employees.
  const bob = moving
    ? -Math.cos(2 * pose.phase) * 1.5 * pose.gait
    : Math.sin(pose.time * 1.6 + x * 0.01) * 0.6;
  const side = dir === "left" ? -1 : dir === "right" ? 1 : 0;

  // shadow
  ellipse(c, x, y + 2, sitting ? 13 : 15, 4.5, "rgba(43,28,16,0.28)");

  const hipY = y - (sitting ? 12 : 17) + bob;
  const shoulderY = hipY - 17;
  const headCY = shoulderY - 13;
  const headR = 13.5;

  c.lineJoin = "round";
  c.lineCap = "round";

  // long hair / hijab fall behind the body
  if (look.hairStyle === "long" && dir !== "up") {
    box(c, x - 14, headCY - 6, 28, 34, look.hairColor, 12, INK);
  }

  // legs
  if (sitting) {
    // thighs toward the viewer, shoes below
    if (dir === "up") {
      box(c, x - 10, hipY - 2, 20, 8, look.pants, 4, INK);
    } else {
      box(c, x - 11, hipY - 3, 9, 11, look.pants, 4, INK);
      box(c, x + 2, hipY - 3, 9, 11, shade(look.pants, -14), 4, INK);
      box(c, x - 12, hipY + 7, 10, 5, "#f4ede1", 2.5, INK);
      box(c, x + 2, hipY + 7, 10, 5, "#f4ede1", 2.5, INK);
    }
  } else if (side !== 0) {
    const f = swing * 8.5;
    // The leg swinging through lifts its foot; the standing leg stays planted.
    const through = Math.cos(pose.phase) * side;
    const liftF = Math.pow(Math.max(0, through), 1.5) * 3.5 * pose.gait;
    const liftB = Math.pow(Math.max(0, -through), 1.5) * 3.5 * pose.gait;
    c.strokeStyle = shade(look.pants, -22);
    c.lineWidth = 7;
    c.beginPath(); c.moveTo(x, hipY); c.lineTo(x - f, y - 3 - liftB); c.stroke();
    c.strokeStyle = look.pants;
    c.beginPath(); c.moveTo(x, hipY); c.lineTo(x + f, y - 3 - liftF); c.stroke();
    box(c, x - f - 4 + side * 2, y - 5 - liftB, 11, 5, "#e3d8c6", 2.5, INK);
    box(c, x + f - 4 + side * 2, y - 5 - liftF, 11, 5, "#f4ede1", 2.5, INK);
  } else {
    const liftL = Math.pow(Math.max(0, Math.cos(pose.phase)), 1.2) * 4.5 * pose.gait;
    const liftR = Math.pow(Math.max(0, -Math.cos(pose.phase)), 1.2) * 4.5 * pose.gait;
    box(c, x - 9.5, hipY - 2, 8, 15 - liftL, look.pants, 3.5, INK);
    box(c, x + 1.5, hipY - 2, 8, 15 - liftR, shade(look.pants, -14), 3.5, INK);
    box(c, x - 11, y - 5 - liftL, 10.5, 5.5, "#f4ede1", 2.5, INK);
    box(c, x + 0.5, y - 5 - liftR, 10.5, 5.5, "#f4ede1", 2.5, INK);
  }

  // far arm (behind torso when walking sideways)
  const armSwing = moving ? swing * 6 : 0;
  const drawArm = (sx: number, handX: number, handY: number, color: string) => {
    c.strokeStyle = INK;
    c.lineWidth = 8.5;
    c.beginPath(); c.moveTo(sx, shoulderY + 3); c.lineTo(handX, handY); c.stroke();
    c.strokeStyle = color;
    c.lineWidth = 6;
    c.beginPath(); c.moveTo(sx, shoulderY + 3); c.lineTo(handX, handY); c.stroke();
    ellipse(c, handX, handY, 3.6, 3.6, look.skin);
    c.beginPath(); c.ellipse(handX, handY, 3.6, 3.6, 0, 0, Math.PI * 2);
    c.strokeStyle = INK; c.lineWidth = 1.4; c.stroke();
  };

  if (side !== 0 && !pose.typing) {
    drawArm(x - side * 2, x - armSwing - side * 2, hipY + 2, shade(look.shirt, -26));
  }

  // torso
  const torsoW = side !== 0 ? 19 : 25;
  box(c, x - torsoW / 2, shoulderY, torsoW, hipY - shoulderY + 5, look.shirt, 8, INK);
  // shading + collar / zip
  box(c, x + torsoW / 2 - 6, shoulderY + 3, 4.5, hipY - shoulderY, "rgba(0,0,0,0.13)", 2);
  if (dir === "down") {
    c.beginPath();
    c.moveTo(x - 5, shoulderY + 1);
    c.lineTo(x, shoulderY + 7);
    c.lineTo(x + 5, shoulderY + 1);
    c.closePath();
    c.fillStyle = shade(look.shirt, 34);
    c.fill();
    c.strokeStyle = "rgba(43,33,25,0.55)";
    c.lineWidth = 1.4;
    c.beginPath(); c.moveTo(x, shoulderY + 7); c.lineTo(x, hipY + 3); c.stroke();
    // pocket
    box(c, x + 4, shoulderY + 10, 6, 6, "rgba(0,0,0,0.14)", 1.5);
  }
  if (look.hairStyle === "hijab" && dir !== "up") {
    // drape over the shoulders
    c.beginPath();
    c.moveTo(x - 13, shoulderY + 12);
    c.quadraticCurveTo(x - 13, shoulderY - 4, x, shoulderY - 4);
    c.quadraticCurveTo(x + 13, shoulderY - 4, x + 13, shoulderY + 12);
    c.quadraticCurveTo(x, shoulderY + 18, x - 13, shoulderY + 12);
    c.closePath();
    c.fillStyle = look.hairColor;
    c.fill();
    c.strokeStyle = INK; c.lineWidth = 2; c.stroke();
  }

  // arms
  if (pose.typing) {
    const t = pose.time * 14;
    const fwd = dir === "up" ? -1 : 1;
    drawArm(x - 10, x - 8 + Math.sin(t) * 1.6, hipY + 4 * fwd + Math.abs(Math.cos(t)) * -2, look.shirt);
    drawArm(x + 10, x + 8 + Math.cos(t) * 1.6, hipY + 4 * fwd + Math.abs(Math.sin(t)) * -2, shade(look.shirt, -14));
  } else if (side !== 0) {
    drawArm(x + side * 2, x + armSwing + side * 3, hipY + 2, look.shirt);
  } else {
    const sway = moving ? swing * 3 : 0;
    drawArm(x - 11, x - 14, hipY + 3 + sway, look.shirt);
    if (pose.coffee) {
      drawArm(x + 11, x + 15, shoulderY + 13, shade(look.shirt, -14));
    } else {
      drawArm(x + 11, x + 14, hipY + 3 - sway, shade(look.shirt, -14));
    }
  }

  // coffee cup in hand
  if (pose.coffee && side === 0 && dir === "down") {
    const cx = x + 15;
    const cy = shoulderY + 10;
    box(c, cx - 4.5, cy - 7, 9, 11, "#f7f1e5", 2, INK);
    box(c, cx - 4.5, cy - 3, 9, 4.5, "#c2543a", 1);
    box(c, cx - 5.5, cy - 9, 11, 3, "#5a4632", 1.5, INK);
    c.strokeStyle = "rgba(255,255,255,0.85)";
    c.lineWidth = 1.6;
    const wob = Math.sin(pose.time * 3) * 1.6;
    c.beginPath();
    c.moveTo(cx, cy - 12);
    c.quadraticCurveTo(cx + wob, cy - 16, cx, cy - 20);
    c.stroke();
  }

  // head
  const hx = x + side * 1.5;
  ellipse(c, hx, headCY, headR, headR - 0.5, look.skin);
  c.beginPath(); c.ellipse(hx, headCY, headR, headR - 0.5, 0, 0, Math.PI * 2);
  c.strokeStyle = INK; c.lineWidth = 2; c.stroke();
  // ears
  if (dir === "down") {
    ellipse(c, hx - headR, headCY + 2, 3, 4, look.skin);
    ellipse(c, hx + headR, headCY + 2, 3, 4, look.skin);
  }

  drawHair(c, hx, headCY, headR, look, dir);

  // face
  if (dir !== "up") {
    const eyeY = headCY + 2.5;
    const eyes = side === 0 ? [hx - 5, hx + 5] : [hx + side * 6.5];
    for (const ex of eyes) {
      if (pose.blink) {
        c.strokeStyle = INK; c.lineWidth = 1.8;
        c.beginPath(); c.moveTo(ex - 2.4, eyeY); c.lineTo(ex + 2.4, eyeY); c.stroke();
      } else {
        ellipse(c, ex, eyeY, 2.1, 3, "#241a14");
        ellipse(c, ex + 0.7, eyeY - 1, 0.8, 1.1, "#ffffff");
      }
    }
    // brows
    c.strokeStyle = "rgba(36,26,20,0.8)";
    c.lineWidth = 1.6;
    for (const ex of eyes) {
      c.beginPath(); c.moveTo(ex - 2.6, eyeY - 5); c.quadraticCurveTo(ex, eyeY - 6.4, ex + 2.6, eyeY - 5); c.stroke();
    }
    // nose + mouth + cheeks
    const mx = hx + side * 7;
    c.strokeStyle = "rgba(146,90,58,0.9)";
    c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(mx, eyeY + 2); c.lineTo(mx + (side === 0 ? 1.4 : side * 1.6), eyeY + 4.4); c.stroke();
    c.strokeStyle = "#7c4630";
    c.lineWidth = 1.9;
    c.beginPath();
    if (side === 0) c.arc(hx, headCY + 7.5, 3.6, 0.15 * Math.PI, 0.85 * Math.PI);
    else c.arc(hx + side * 6, headCY + 7.5, 3, 0.1 * Math.PI, 0.8 * Math.PI);
    c.stroke();
    ellipse(c, hx - 8.5 + side * 4, headCY + 7, 3.2, 2, "rgba(232,130,110,0.4)");
    if (side === 0) ellipse(c, hx + 8.5, headCY + 7, 3.2, 2, "rgba(232,130,110,0.4)");
  }

  // accessories
  if (look.accessory === "glasses" && dir !== "up") {
    c.strokeStyle = "#23272e";
    c.lineWidth = 1.9;
    if (side === 0) {
      rr(c, hx - 10, headCY - 2.5, 9, 9, 3); c.stroke();
      rr(c, hx + 1, headCY - 2.5, 9, 9, 3); c.stroke();
      c.beginPath(); c.moveTo(hx - 1, headCY + 1); c.lineTo(hx + 1, headCY + 1); c.stroke();
    } else {
      rr(c, hx + side * 6.5 - 4.5, headCY - 2.5, 9, 9, 3); c.stroke();
      c.beginPath(); c.moveTo(hx + side * 2, headCY + 1); c.lineTo(hx - side * 9, headCY); c.stroke();
    }
  } else if (look.accessory === "cap") {
    c.beginPath();
    c.ellipse(hx, headCY - 5, headR + 0.5, 9.5, 0, Math.PI, Math.PI * 2);
    c.closePath();
    c.fillStyle = "#c2543a"; c.fill();
    c.strokeStyle = INK; c.lineWidth = 2; c.stroke();
    ellipse(c, hx, headCY - 14, 3, 2.4, "#a03f28");
    if (dir === "down") box(c, hx - 10, headCY - 7, 20, 4.5, "#a03f28", 2.2, INK);
    if (side !== 0) box(c, side > 0 ? hx + 4 : hx - 18, headCY - 7, 14, 4.5, "#a03f28", 2.2, INK);
  } else if (look.accessory === "headphones") {
    c.strokeStyle = "#23272e";
    c.lineWidth = 3.4;
    c.beginPath(); c.ellipse(hx, headCY - 1, headR + 1.5, headR, 0, Math.PI * 1.02, Math.PI * 1.98); c.stroke();
    box(c, hx - headR - 3, headCY - 3, 6.5, 11, "#2e3a4a", 3, INK);
    box(c, hx + headR - 3.5, headCY - 3, 6.5, 11, "#2e3a4a", 3, INK);
    ellipse(c, hx - headR + 0.2, headCY + 2.5, 1.7, 3, "#1f8a80");
    ellipse(c, hx + headR - 0.2, headCY + 2.5, 1.7, 3, "#1f8a80");
  }
}

function drawHair(c: Ctx, hx: number, cy: number, r: number, look: Appearance, dir: Dir) {
  const col = look.hairColor;
  const hi = shade(col, 30);
  c.fillStyle = col;
  c.strokeStyle = INK;
  c.lineWidth = 2;

  if (look.hairStyle === "hijab") {
    // full wrap, face oval left open
    c.beginPath(); c.ellipse(hx, cy - 0.5, r + 1.5, r + 1, 0, 0, Math.PI * 2);
    c.fillStyle = col; c.fill(); c.stroke();
    if (dir !== "up") {
      const side = dir === "left" ? -3 : dir === "right" ? 3 : 0;
      c.beginPath(); c.ellipse(hx + side, cy + 2.5, r - 4.5, r - 3.5, 0, 0, Math.PI * 2);
      c.fillStyle = look.skin; c.fill();
      c.strokeStyle = "rgba(43,33,25,0.65)"; c.lineWidth = 1.6; c.stroke();
    }
    c.strokeStyle = "rgba(255,255,255,0.35)"; c.lineWidth = 2;
    c.beginPath(); c.ellipse(hx, cy - 0.5, r - 1.5, r - 2, 0, Math.PI * 1.15, Math.PI * 1.55); c.stroke();
    return;
  }

  if (dir === "up") {
    // back of the head is all hair
    const extra = look.hairStyle === "long" ? 16 : look.hairStyle === "bob" ? 7 : 2;
    box(c, hx - r, cy - r, r * 2, r * 2 + extra - 2, col, 13, INK);
    if (look.hairStyle === "bun") { ellipse(c, hx, cy - r - 3, 6, 5.5, col); c.beginPath(); c.ellipse(hx, cy - r - 3, 6, 5.5, 0, 0, Math.PI * 2); c.stroke(); }
    if (look.hairStyle === "curly") {
      for (const [dx, dy] of [[-11, -8], [-5, -13], [3, -14], [10, -9], [12, -1], [-12, 0]] as const) ellipse(c, hx + dx, cy + dy, 5.5, 5.5, col);
    }
    c.strokeStyle = "rgba(255,255,255,0.22)"; c.lineWidth = 2.4;
    c.beginPath(); c.ellipse(hx, cy, r - 4, r - 4, 0, Math.PI * 1.1, Math.PI * 1.5); c.stroke();
    return;
  }

  switch (look.hairStyle) {
    case "spiky": {
      c.beginPath();
      c.moveTo(hx - r, cy + 1);
      const spikes = [[-13, -6], [-9, -3], [-8, -13], [-3, -7], [0, -17], [4, -8], [8, -15], [10, -6], [13.5, -9], [13, 1]];
      for (const [dx, dy] of spikes) c.lineTo(hx + (dx ?? 0), cy + (dy ?? 0));
      c.quadraticCurveTo(hx + 6, cy - 4, hx, cy - 3);
      c.quadraticCurveTo(hx - 7, cy - 5, hx - r, cy + 1);
      c.closePath(); c.fillStyle = col; c.fill(); c.stroke();
      break;
    }
    case "curly": {
      for (const [dx, dy, rad] of [[-11, -3, 6], [-12, -9, 6.5], [-6, -13, 7], [1, -14.5, 7], [8, -12.5, 6.5], [12, -7, 6], [11.5, -1, 5.5], [-4, -8, 6.5], [5, -8, 6.5]] as const) {
        ellipse(c, hx + dx, cy + dy, rad, rad, col);
      }
      c.strokeStyle = "rgba(255,255,255,0.2)"; c.lineWidth = 2;
      c.beginPath(); c.arc(hx - 5, cy - 12, 4, Math.PI, Math.PI * 1.7); c.stroke();
      break;
    }
    case "long":
    case "bob": {
      const fall = look.hairStyle === "long" ? 30 : 15;
      c.beginPath();
      c.moveTo(hx - r - 1, cy + fall - 8);
      c.lineTo(hx - r - 1, cy - 4);
      c.ellipse(hx, cy - 3, r + 1, r - 1, 0, Math.PI, Math.PI * 2);
      c.lineTo(hx + r + 1, cy + fall - 8);
      c.quadraticCurveTo(hx + r - 3, cy + fall - 12, hx + r - 4, cy + 2);
      c.quadraticCurveTo(hx + 8, cy - 6, hx, cy - 5);
      c.quadraticCurveTo(hx - 8, cy - 6, hx - r + 4, cy + 2);
      c.quadraticCurveTo(hx - r + 3, cy + fall - 12, hx - r - 1, cy + fall - 8);
      c.closePath(); c.fillStyle = col; c.fill(); c.stroke();
      c.strokeStyle = "rgba(255,255,255,0.25)"; c.lineWidth = 2.2;
      c.beginPath(); c.ellipse(hx, cy - 3, r - 3.5, r - 5, 0, Math.PI * 1.12, Math.PI * 1.5); c.stroke();
      break;
    }
    case "bun": {
      ellipse(c, hx, cy - r - 4, 6.5, 6, col);
      c.beginPath(); c.ellipse(hx, cy - r - 4, 6.5, 6, 0, 0, Math.PI * 2); c.stroke();
      ellipse(c, hx - 2, cy - r - 6, 2.4, 2, hi);
      c.beginPath();
      c.ellipse(hx, cy - 1, r + 0.5, r - 0.5, 0, Math.PI * 0.98, Math.PI * 2.02);
      c.quadraticCurveTo(hx + 7, cy - 7, hx, cy - 6);
      c.quadraticCurveTo(hx - 7, cy - 7, hx - r, cy - 1);
      c.closePath(); c.fillStyle = col; c.fill(); c.stroke();
      break;
    }
    default: { // short
      c.beginPath();
      c.ellipse(hx, cy - 1, r + 0.5, r - 0.5, 0, Math.PI * 0.96, Math.PI * 2.04);
      c.quadraticCurveTo(hx + 9, cy - 3, hx + 4, cy - 5.5);
      c.quadraticCurveTo(hx - 2, cy - 8.5, hx - 7, cy - 4.5);
      c.quadraticCurveTo(hx - 11, cy - 2, hx - r, cy);
      c.closePath(); c.fillStyle = col; c.fill(); c.stroke();
      c.strokeStyle = "rgba(255,255,255,0.22)"; c.lineWidth = 2.2;
      c.beginPath(); c.ellipse(hx, cy - 1, r - 4, r - 4.5, 0, Math.PI * 1.12, Math.PI * 1.48); c.stroke();
    }
  }
}

/** Big portrait for panels and dialogue. */
export function drawAvatar(canvas: HTMLCanvasElement, look: Appearance, bg: string) {
  const c = canvas.getContext("2d");
  if (!c) return;
  const w = canvas.width;
  const h = canvas.height;
  c.clearRect(0, 0, w, h);
  c.fillStyle = bg;
  c.fillRect(0, 0, w, h);
  // floorboards
  c.fillStyle = "rgba(43,28,16,0.16)";
  c.fillRect(0, h * 0.82, w, h * 0.18);
  if (look.imageUrl) {
    const img = uploadedImage(look.imageUrl);
    if (img && !img.complete) {
      img.addEventListener("load", () => drawAvatar(canvas, look, bg), { once: true });
    }
    if (drawUploadedCharacter(c, w / 2, h * 0.94, look.imageUrl, {
      dir: "down", phase: 0, gait: 0, pace: 0, moving: false, sitting: false,
      typing: false, coffee: false, blink: false, time: 1.2,
    }, h * 0.92)) return;
  }
  if (look.sprite) {
    if (!spritesReady()) {
      void prepareStandingSprites().then((ready) => {
        if (ready) drawAvatar(canvas, look, bg);
      });
    }
    if (drawSprite(c, w / 2, h * 0.94, look.sprite, {
      dir: "down", phase: 0, gait: 0, pace: 0, moving: false, sitting: false,
      typing: false, coffee: false, blink: false, time: 1.2,
    }, h * 0.92)) return;
  }
  c.save();
  const scale = h / 84;
  c.translate(w / 2, h * 0.9);
  c.scale(scale, scale);
  drawCharacter(c, 0, 0, look, {
    dir: "down", phase: 0, gait: 0, pace: 0, moving: false, sitting: false,
    typing: false, coffee: false, blink: false, time: 1.2,
  });
  c.restore();
}

// ---------------------------------------------------------------- scenery

export const NOTE_HEX: Record<string, string> = {
  kuning: "#f7d95c",
  pink: "#f4a9bc",
  hijau: "#a8d8a8",
  biru: "#9ec9e8",
  oranye: "#f6b26b",
};

interface Scene {
  t: number;
  date: Date;
  notes: BoardNote[];
  officeName: string;
  playerName: string;
  worship: WorshipKind;
  /** Names by neutral workstation index; empty desks have no nameplate. */
  employeeNames: string[];
  /** Kept false in v0.1: the lab monitor never invents a running job. */
  labWorking: boolean;
}

// ------------------------------------------------------------ siang-malam
//
// One transparent overlay over the whole scene, driven by the same clock
// the HUD shows. The target colours are keyframed through the day and the
// displayed lighting eases toward them, so a change of hour (real or
// forced from the debug control) settles over about three seconds instead
// of snapping. Windows are painted from the same state, and the things
// that make their own light get a thin glow back on top of the overlay —
// the baked background and furniture never need repainting for the hour.

type Rgb = readonly [number, number, number];

interface DayLighting {
  overlay: Rgb;
  alpha: number;
  /** How strongly monitors, lamps and neon shine through the overlay. */
  glow: number;
  skyTop: Rgb;
  skyMid: Rgb;
  skyBottom: Rgb;
  cityFar: Rgb;
  cityNear: Rgb;
  cityLit: Rgb;
  sun: number;
  sunX: number;
  sunY: number;
  moon: number;
  stars: number;
}

const NIGHT: DayLighting = {
  overlay: [9, 20, 56], alpha: 0.48, glow: 1,
  skyTop: [20, 38, 90], skyMid: [32, 58, 115], skyBottom: [56, 84, 140],
  cityFar: [28, 44, 80], cityNear: [15, 27, 54], cityLit: [255, 208, 108],
  sun: 0, sunX: 0.5, sunY: 1.15, moon: 1, stars: 1,
};
const MORNING: DayLighting = {
  overlay: [255, 192, 92], alpha: 0.17, glow: 0.28,
  skyTop: [148, 190, 222], skyMid: [246, 207, 152], skyBottom: [255, 228, 178],
  cityFar: [132, 147, 162], cityNear: [96, 111, 126], cityLit: [255, 240, 202],
  sun: 0.95, sunX: 0.2, sunY: 0.68, moon: 0, stars: 0,
};
const MIDDAY: DayLighting = {
  overlay: [255, 248, 230], alpha: 0.04, glow: 0.08,
  skyTop: [169, 201, 216], skyMid: [200, 221, 230], skyBottom: [219, 233, 236],
  cityFar: [147, 173, 185], cityNear: [114, 139, 153], cityLit: [230, 244, 248],
  sun: 0.4, sunX: 0.52, sunY: 0.2, moon: 0, stars: 0,
};
const EVENING: DayLighting = {
  overlay: [255, 120, 38], alpha: 0.24, glow: 0.6,
  skyTop: [96, 94, 156], skyMid: [238, 132, 80], skyBottom: [255, 188, 106],
  cityFar: [108, 92, 118], cityNear: [66, 60, 92], cityLit: [255, 216, 132],
  sun: 1, sunX: 0.8, sunY: 0.72, moon: 0, stars: 0.18,
};

/** Night runs 19.00-05.00; between the keyframes the colours melt. */
const DAY_KEYS: Array<{ hour: number; light: DayLighting }> = [
  { hour: 0, light: NIGHT },
  { hour: 5, light: NIGHT },
  { hour: 6.5, light: MORNING },
  { hour: 10, light: MORNING },
  { hour: 11.5, light: MIDDAY },
  { hour: 15.5, light: MIDDAY },
  { hour: 17, light: EVENING },
  { hour: 18, light: EVENING },
  { hour: 19, light: NIGHT },
  { hour: 24, light: NIGHT },
];

const rgbCss = (col: Rgb, alpha = 1) =>
  `rgba(${Math.round(col[0])},${Math.round(col[1])},${Math.round(col[2])},${alpha})`;

function blendLighting(a: DayLighting, b: DayLighting, t: number): DayLighting {
  const n = (x: number, y: number) => x + (y - x) * t;
  const rgb = (x: Rgb, y: Rgb): Rgb => [n(x[0], y[0]), n(x[1], y[1]), n(x[2], y[2])];
  return {
    overlay: rgb(a.overlay, b.overlay), alpha: n(a.alpha, b.alpha), glow: n(a.glow, b.glow),
    skyTop: rgb(a.skyTop, b.skyTop), skyMid: rgb(a.skyMid, b.skyMid),
    skyBottom: rgb(a.skyBottom, b.skyBottom), cityFar: rgb(a.cityFar, b.cityFar),
    cityNear: rgb(a.cityNear, b.cityNear), cityLit: rgb(a.cityLit, b.cityLit),
    sun: n(a.sun, b.sun), sunX: n(a.sunX, b.sunX), sunY: n(a.sunY, b.sunY),
    moon: n(a.moon, b.moon), stars: n(a.stars, b.stars),
  };
}

function lightingForHour(hour: number): DayLighting {
  const h = ((hour % 24) + 24) % 24;
  for (let i = 1; i < DAY_KEYS.length; i++) {
    const before = DAY_KEYS[i - 1];
    const after = DAY_KEYS[i];
    if (!before || !after || h > after.hour) continue;
    const span = after.hour - before.hour;
    const raw = span > 0 ? (h - before.hour) / span : 0;
    return blendLighting(before.light, after.light, raw * raw * (3 - 2 * raw));
  }
  return NIGHT;
}

/** The name of the phase an hour belongs to, for the debug control. */
export function dayPhaseLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 19 || h < 5) return "Malam";
  if (h < 10.75) return "Pagi";
  if (h < 16.25) return "Siang";
  return "Sore";
}

function paintWindow(c: Ctx, x: number, y: number, w: number, h: number, light: DayLighting) {
  box(c, x - 4, y - 4, w + 8, h + 8, "#2c353d", 2);
  c.save();
  c.beginPath(); c.rect(x, y, w, h); c.clip();
  const grad = c.createLinearGradient(0, y, 0, y + h);
  grad.addColorStop(0, rgbCss(light.skyTop));
  grad.addColorStop(0.65, rgbCss(light.skyMid));
  grad.addColorStop(1, rgbCss(light.skyBottom));
  c.fillStyle = grad;
  c.fillRect(x, y, w, h);
  if (light.stars > 0.03) {
    c.fillStyle = `rgba(235,245,255,${0.9 * light.stars})`;
    for (let i = 0; i < 26; i++) {
      const sx = x + 4 + ((i * 53 + Math.round(w)) % Math.max(8, w - 8));
      const sy = y + 3 + ((i * 29) % Math.max(6, h * 0.52));
      c.fillRect(sx, sy, i % 5 === 0 ? 2.4 : 1.6, i % 5 === 0 ? 2.4 : 1.6);
    }
  }
  if (light.sun > 0.03) {
    const sx = x + w * light.sunX;
    const sy = y + h * light.sunY;
    const r = Math.min(15, h * 0.19);
    const halo = c.createRadialGradient(sx, sy, 2, sx, sy, r * 2.6);
    halo.addColorStop(0, `rgba(255,224,150,${0.75 * light.sun})`);
    halo.addColorStop(1, "rgba(255,224,150,0)");
    c.fillStyle = halo;
    c.beginPath(); c.arc(sx, sy, r * 2.6, 0, Math.PI * 2); c.fill();
    ellipse(c, sx, sy, r, r, `rgba(255,232,168,${light.sun})`);
  }
  if (light.moon > 0.03) {
    const mx = x + w * 0.78;
    const my = y + h * 0.24;
    const r = Math.min(11, h * 0.15);
    ellipse(c, mx, my, r * 1.7, r * 1.7, `rgba(190,220,255,${0.22 * light.moon})`);
    ellipse(c, mx, my, r, r, `rgba(238,246,255,${light.moon})`);
    ellipse(c, mx - r * 0.35, my - r * 0.15, r * 0.82, r * 0.82, rgbCss(light.skyTop, light.moon));
  }
  // two rows of city silhouettes behind the glass; at night their lit
  // windows turn warm, by day they are pale reflections
  for (const [col, seed, tall] of [[light.cityFar, 7, 0.62], [light.cityNear, 23, 0.42]] as const) {
    let bx = x - 6;
    let i = 0;
    while (bx < x + w) {
      const bw = 13 + ((i * 37 + seed * 11) % 18);
      const bh = h * tall * (0.45 + ((i * 29 + seed) % 10) / 13);
      c.fillStyle = rgbCss(col);
      c.fillRect(bx, y + h - bh, bw, bh);
      if ((i + seed) % 4 === 0) c.fillRect(bx + bw / 2 - 1, y + h - bh - 7, 2, 7);
      c.fillStyle = rgbCss(light.cityLit, 0.55 + light.glow * 0.45);
      for (let wy = y + h - bh + 5; wy < y + h - 4; wy += 7) {
        for (let wx = bx + 3; wx < bx + bw - 3; wx += 6) {
          if ((Math.floor(wx) * 7 + Math.floor(wy) * 13 + seed) % 3 !== 0) c.fillRect(wx, wy, 2.4, 3.2);
        }
      }
      bx += bw + 3;
      i++;
    }
  }
  // glass sheen
  c.fillStyle = "rgba(255,255,255,0.20)";
  c.beginPath();
  c.moveTo(x + w * 0.16, y + h); c.lineTo(x + w * 0.42, y); c.lineTo(x + w * 0.58, y); c.lineTo(x + w * 0.32, y + h);
  c.closePath(); c.fill();
  c.restore();
  c.strokeStyle = "#2c353d";
  c.lineWidth = 3.6;
  c.beginPath();
  const cols = Math.max(2, Math.round(w / 42));
  for (let i = 1; i < cols; i++) { c.moveTo(x + (w / cols) * i, y); c.lineTo(x + (w / cols) * i, y + h); }
  c.moveTo(x, y + h * 0.38); c.lineTo(x + w, y + h * 0.38);
  c.stroke();
  box(c, x - 6, y + h + 3, w + 12, 5, "#46525c", 1.5);
}

/**
 * The six back-wall windows live outside the baked background, each one a
 * small sprite repainted only when the lighting has visibly moved. That
 * keeps the big floor-and-wall bake untouched by the hour, and a frame
 * still just blits them.
 */
interface WallWindow { plane: "x" | "y"; x: number; y: number; w: number; h: number }
const WALL_WINDOWS: WallWindow[] = [
  { plane: "x", x: 232, y: 16, w: 160, h: 82 },
  { plane: "x", x: 430, y: 14, w: 76, h: 84 }, // clear of the rear-wing door
  { plane: "x", x: 756, y: 16, w: 110, h: 78 },
  { plane: "y", x: 648, y: 16, w: 190, h: 82 },
  { plane: "y", x: 36, y: 14, w: 150, h: 46 },
  { plane: "y", x: 206, y: 14, w: 120, h: 46 },
];
const windowCache = new Map<number, { key: string; img: HTMLCanvasElement }>();

function windowSprite(index: number, win: WallWindow, light: DayLighting): HTMLCanvasElement {
  // Quantised, so the three-second fade repaints a window a handful of
  // times rather than every frame, and a steady hour never repaints at all.
  const key = [
    light.alpha * 40, light.glow * 20, light.sun * 20, light.moon * 20, light.stars * 20,
    light.skyTop[0] / 6, light.skyTop[2] / 6, light.skyBottom[0] / 6, light.skyBottom[2] / 6,
    light.sunX * 20, light.sunY * 20,
  ].map((v) => Math.round(v)).join("|");
  const cached = windowCache.get(index);
  if (cached?.key === key) return cached.img;
  const pad = 8;
  const img = document.createElement("canvas");
  img.width = Math.ceil((win.w + pad * 2) * BAKE_SCALE);
  img.height = Math.ceil((win.h + pad * 2) * BAKE_SCALE);
  const g = img.getContext("2d");
  if (g) {
    g.scale(BAKE_SCALE, BAKE_SCALE);
    paintWindow(g, pad, pad, win.w, win.h, light);
  }
  windowCache.set(index, { key, img });
  return img;
}

function drawWindows(c: Ctx, light: DayLighting) {
  const pad = 8;
  const blit = (plane: "x" | "y") => {
    WALL_WINDOWS.forEach((win, i) => {
      if (win.plane !== plane) return;
      c.drawImage(windowSprite(i, win, light), win.x - pad, win.y - pad, win.w + pad * 2, win.h + pad * 2);
    });
  };
  planeX(c, 32.5, WALL_H, () => blit("x"));
  planeY(c, 32.5, WALL_H, 928, () => blit("y"));
}

/** The wall clock, drawn live so the baked background ignores the minute. */
function drawWallClock(c: Ctx, date: Date) {
  planeX(c, 32.5, WALL_H, () => {
    ellipse(c, 706, 72, 17, 17, "#eef2f0");
    c.beginPath(); c.ellipse(706, 72, 17, 17, 0, 0, Math.PI * 2);
    c.strokeStyle = "#2c353d"; c.lineWidth = 4.5; c.stroke();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ellipse(c, 706 + Math.sin(a) * 12.5, 72 - Math.cos(a) * 12.5, 1.4, 1.4, "#59636b");
    }
    const hh = ((date.getHours() % 12) + date.getMinutes() / 60) / 12 * Math.PI * 2;
    const mm = (date.getMinutes() + date.getSeconds() / 60) / 60 * Math.PI * 2;
    c.lineCap = "round";
    c.strokeStyle = INK; c.lineWidth = 3.6;
    c.beginPath(); c.moveTo(706, 72); c.lineTo(706 + Math.sin(hh) * 8.5, 72 - Math.cos(hh) * 8.5); c.stroke();
    c.lineWidth = 2.6;
    c.beginPath(); c.moveTo(706, 72); c.lineTo(706 + Math.sin(mm) * 12.5, 72 - Math.cos(mm) * 12.5); c.stroke();
    ellipse(c, 706, 72, 2.4, 2.4, "#1d8aa8");
  });
}

function plant(c: Ctx, x: number, y: number, scale = 1, t = 0) {
  const sway = Math.sin(t * 0.9 + x * 0.05) * 1.6;
  ellipse(c, x, y + 3, 17 * scale, 5 * scale, "rgba(43,28,16,0.25)");
  c.strokeStyle = "#3c5a3a"; c.lineWidth = 3 * scale; c.lineCap = "round";
  const leaves: Array<[number, number, number, string]> = [
    [-20, -38, -0.7, "#4f7d5a"], [-9, -52, -0.3, "#5d8f66"], [2, -58, 0.05, "#4f7d5a"],
    [13, -50, 0.4, "#679a70"], [21, -34, 0.8, "#4f7d5a"], [-15, -24, -1, "#679a70"], [16, -22, 1.05, "#5d8f66"],
  ];
  for (const [dx, dy, rot, col] of leaves) {
    c.beginPath();
    c.moveTo(x, y - 12 * scale);
    c.quadraticCurveTo(x + dx * 0.4 * scale, y + dy * 0.6 * scale, x + (dx + sway) * scale, y + dy * scale);
    c.stroke();
    c.save();
    c.translate(x + (dx + sway) * scale, y + dy * scale);
    c.rotate(rot);
    ellipse(c, 0, -7 * scale, 6 * scale, 11 * scale, col);
    c.strokeStyle = "rgba(30,60,35,0.7)"; c.lineWidth = 1.4;
    c.beginPath(); c.moveTo(0, 3 * scale); c.lineTo(0, -16 * scale); c.stroke();
    c.restore();
    c.strokeStyle = "#3c5a3a"; c.lineWidth = 3 * scale;
  }
  c.beginPath();
  c.moveTo(x - 13 * scale, y - 16 * scale);
  c.lineTo(x + 13 * scale, y - 16 * scale);
  c.lineTo(x + 10 * scale, y + 2 * scale);
  c.lineTo(x - 10 * scale, y + 2 * scale);
  c.closePath();
  c.fillStyle = "#c2543a"; c.fill();
  c.strokeStyle = INK; c.lineWidth = 2; c.stroke();
  box(c, x - 14.5 * scale, y - 20 * scale, 29 * scale, 6.5 * scale, "#a8432c", 3, INK);
}

/** Every screen in the HQ glows the same dashboard blue; only the art stays loud. */
function drawScreenArt(c: Ctx, x: number, y: number, w: number, h: number, kind: string, t: number) {
  c.save();
  c.beginPath(); c.rect(x, y, w, h); c.clip();
  if (kind === "art") {
    const grad = c.createLinearGradient(0, y, w, y + h);
    grad.addColorStop(0, "#3b2a6e"); grad.addColorStop(0.5, "#b83a7a"); grad.addColorStop(1, "#1d8aa8");
    c.fillStyle = grad; c.fillRect(x, y, w, h);
    ellipse(c, x + w * 0.7, y + h * 0.6, h * 0.2, h * 0.2, "#f7cf5c");
    c.fillStyle = "#241a4a";
    c.beginPath(); c.moveTo(x, y + h); c.lineTo(x + w * 0.3, y + h * 0.52); c.lineTo(x + w * 0.56, y + h); c.closePath(); c.fill();
    c.beginPath(); c.moveTo(x + w * 0.44, y + h); c.lineTo(x + w * 0.82, y + h * 0.66); c.lineTo(x + w, y + h); c.closePath(); c.fill();
    c.fillStyle = "rgba(255,255,255,0.9)";
    for (let i = 0; i < 10; i++) c.fillRect(x + 3 + ((i * 37) % Math.max(4, w - 6)), y + 3 + ((i * 17) % Math.max(4, h * 0.4)), 2, 2);
    if (w > 34) label(c, "WOW!", x + w * 0.3, y + h * 0.22, Math.min(12, h * 0.26), "#ffffff");
    c.restore();
    return;
  }
  // dashboard blue
  c.fillStyle = "#14466e"; c.fillRect(x, y, w, h);
  c.fillStyle = "#0f3554"; c.fillRect(x, y, w, Math.max(5, h * 0.14));
  c.fillStyle = "#6fe3f2";
  c.fillRect(x + 3, y + 2.4, w * 0.3, 2.6);
  ellipse(c, x + w - 5, y + Math.max(5, h * 0.14) / 2, 2, 2, Math.floor(t * 1.6) % 2 ? "#5ce8a0" : "#2a7a58");
  const seed = Math.abs(Math.floor(x * 3 + y * 7 + t * 13));
  const bodyY = y + Math.max(7, h * 0.19);
  const bodyH = y + h - bodyY - 3;
  // faint grid
  c.strokeStyle = "rgba(111,227,242,0.16)"; c.lineWidth = 1;
  for (let gx = x + 8; gx < x + w; gx += 9) { c.beginPath(); c.moveTo(gx, bodyY); c.lineTo(gx, y + h - 2); c.stroke(); }
  for (let gy = bodyY + 7; gy < y + h; gy += 8) { c.beginPath(); c.moveTo(x + 2, gy); c.lineTo(x + w - 2, gy); c.stroke(); }

  if (kind === "timeline") {
    c.fillStyle = "#1d6b96"; c.fillRect(x + 3, bodyY, w - 6, bodyH * 0.4);
    ellipse(c, x + w * 0.74, bodyY + bodyH * 0.13, 4.5, 4.5, "#f7cf5c");
    c.fillStyle = "#0f3554";
    c.beginPath(); c.moveTo(x + 3, bodyY + bodyH * 0.4); c.lineTo(x + w * 0.36, bodyY + bodyH * 0.14); c.lineTo(x + w * 0.62, bodyY + bodyH * 0.4); c.closePath(); c.fill();
    const cols = ["#e0654a", "#2fd4c4", "#f2c14e"];
    cols.forEach((col, r) => {
      let bx = x + 3;
      let i = 0;
      while (bx < x + w - 7) {
        const bw = 6 + ((i * 13 + r * 7 + seed) % 11);
        c.fillStyle = col;
        c.fillRect(bx, bodyY + bodyH * (0.48 + r * 0.18), Math.min(bw, x + w - bx - 3), bodyH * 0.13);
        bx += bw + 2.4; i++;
      }
    });
    c.fillStyle = "#eafcff";
    c.fillRect(x + 4 + ((t * 9) % Math.max(6, w - 9)), bodyY + bodyH * 0.44, 1.8, bodyH * 0.54);
  } else if (kind === "audio") {
    for (let i = 0; i < 22; i++) {
      const amp = Math.abs(Math.sin(i * 1.7 + t * 6) * 0.5 + Math.sin(i * 0.6 - t * 3) * 0.5) * bodyH * 0.42;
      c.fillStyle = i % 5 === 0 ? "#f2c14e" : "#2fd4c4";
      c.fillRect(x + 4 + i * ((w - 8) / 22), bodyY + bodyH / 2 - amp, 2.4, amp * 2 + 2);
    }
  } else if (kind === "3d") {
    c.strokeStyle = "rgba(111,227,242,0.5)"; c.lineWidth = 1.2;
    for (let i = 0; i <= 4; i++) {
      c.beginPath(); c.moveTo(x + (w / 4) * i, bodyY + bodyH * 0.4); c.lineTo(x + w / 2 + ((w / 4) * i - w / 2) * 1.7, y + h); c.stroke();
    }
    const cx = x + w / 2;
    const cy = bodyY + bodyH * 0.46 + Math.sin(t * 1.4) * 2;
    const a = Math.min(11, w * 0.2);
    c.fillStyle = "#2fd4c4";
    c.beginPath(); c.moveTo(cx - a, cy); c.lineTo(cx, cy - a * 0.55); c.lineTo(cx, cy + a * 0.6); c.lineTo(cx - a, cy + a * 1.1); c.closePath(); c.fill();
    c.fillStyle = "#178a80";
    c.beginPath(); c.moveTo(cx + a, cy); c.lineTo(cx, cy - a * 0.55); c.lineTo(cx, cy + a * 0.6); c.lineTo(cx + a, cy + a * 1.1); c.closePath(); c.fill();
    c.fillStyle = "#8ff2e8";
    c.beginPath(); c.moveTo(cx - a, cy); c.lineTo(cx, cy - a * 1.1); c.lineTo(cx + a, cy); c.lineTo(cx, cy - a * 0.55); c.closePath(); c.fill();
  } else {
    // data / chart / text: bars, a rising line, and columns of tiny readouts
    const bars = Math.max(4, Math.floor(w / 11));
    for (let i = 0; i < bars; i++) {
      const bh = bodyH * (0.22 + (((i * 17 + seed) % 10) / 10) * 0.5) + Math.sin(t * 1.2 + i) * 1.4;
      c.fillStyle = i % 4 === 3 ? "#f2c14e" : i % 2 ? "#2a9fd8" : "#6fe3f2";
      c.fillRect(x + 4 + i * ((w * 0.58) / bars), y + h - 4 - bh, (w * 0.58) / bars - 2.6, bh);
    }
    c.strokeStyle = "#5ce8a0"; c.lineWidth = 1.8;
    c.beginPath();
    for (let i = 0; i <= 5; i++) {
      const lx = x + 4 + (w * 0.56 / 5) * i;
      const ly = y + h - 6 - bodyH * (0.3 + i * 0.09 + ((i * 7 + seed) % 3) * 0.05);
      if (i === 0) c.moveTo(lx, ly); else c.lineTo(lx, ly);
    }
    c.stroke();
    for (let r = 0; r < 6; r++) {
      const ly = bodyY + 2 + r * (bodyH / 6);
      if (ly > y + h - 5) break;
      c.fillStyle = r % 3 === 0 ? "#6fe3f2" : "rgba(160,225,245,0.75)";
      c.fillRect(x + w * 0.68, ly, w * (0.14 + ((r * 11 + seed) % 4) * 0.045), 2.6);
      ellipse(c, x + w * 0.64, ly + 1.3, 1.6, 1.6, r % 4 === 2 ? "#f2c14e" : "#5ce8a0");
    }
    if (kind === "text" && Math.floor(t * 1.6) % 2 === 0) {
      c.fillStyle = "#eafcff"; c.fillRect(x + w * 0.68, y + h - 9, 2, 6);
    }
  }
  // screen sheen
  c.fillStyle = "rgba(200,245,255,0.10)";
  c.beginPath();
  c.moveTo(x + w * 0.1, y + h); c.lineTo(x + w * 0.4, y); c.lineTo(x + w * 0.55, y); c.lineTo(x + w * 0.25, y + h);
  c.closePath(); c.fill();
  c.restore();
}

/**
 * Screens are the densest drawing in the building (grids, bars, readouts),
 * and there are dozens of them — so each kind/size/variant is painted once
 * into a small offscreen canvas and blitted after that. The dashboards
 * hold still; the people are what moves.
 */
const screenCache = new Map<string, HTMLCanvasElement>();
function screenArt(c: Ctx, x: number, y: number, w: number, h: number, kind: string, t: number) {
  void t;
  const variant = Math.abs(Math.floor(x * 0.13 + y * 0.29)) % 4;
  const key = `${kind}|${Math.round(w)}|${Math.round(h)}|${variant}`;
  let img = screenCache.get(key);
  if (!img) {
    img = document.createElement("canvas");
    img.width = Math.max(2, Math.ceil(w * BAKE_SCALE));
    img.height = Math.max(2, Math.ceil(h * BAKE_SCALE));
    const g = img.getContext("2d");
    if (g) {
      g.scale(BAKE_SCALE, BAKE_SCALE);
      drawScreenArt(g, 0, 0, w, h, kind, variant * 3.7 + 1.3);
    }
    if (screenCache.size > 140) screenCache.clear();
    screenCache.set(key, img);
  }
  c.drawImage(img, x, y, w, h);
}

interface Entity {
  y: number;
  draw: (c: Ctx) => void;
  lift?: number;
  sx?: number;
  sy?: number;
  /** Stable index in the furniture list, for the baked-sprite cache. */
  id?: number;
  /** Truly animated (robot arms, tank bubbles, server LEDs, the notes
   *  board): drawn live every frame instead of baked once. */
  dyn?: boolean;
}

/** One static piece of furniture, painted once and blitted after that. */
interface BakedSprite { img: HTMLCanvasElement; x: number; y: number; w: number; h: number }

/** One cell of the baked denah. The background used to be two building
 *  sized tiles painted inside the first frame; it is now a grid of small
 *  tiles baked in idle time, nearest the camera first, at exactly the
 *  same bake scale. A tile that is not baked yet is drawn live, clipped
 *  to the missing cells, so the first frame is complete and sharp. */
interface BackgroundTile { id: string; x: number; y: number; w: number; h: number }

function mug(c: Ctx, x: number, y: number, col: string) {
  box(c, x - 5, y - 8, 10, 9, col, 2.5, "rgba(43,33,25,0.7)");
  ellipse(c, x, y - 8, 5, 2.2, "#5a3d26");
  c.strokeStyle = "rgba(43,33,25,0.7)"; c.lineWidth = 1.8;
  c.beginPath(); c.arc(x + 6.5, y - 4, 3.4, -Math.PI / 2, Math.PI / 2); c.stroke();
}

// ---------------------------------------------------------------- isometric
//
// The office simulation still lives in plain world coordinates (walking,
// colliders, spots); only the drawing changed. Everything is projected
// 2:1 isometric — a dollhouse with two tall back walls, a low front rim,
// and the chibi characters standing on the floor as billboards, sorted
// back-to-front with the furniture so desks hide legs and glass hides
// nothing.

/**
 * The floor itself is spread a third wider than the first diorama. The
 * walking simulation and every room interior keep the same plain world
 * coordinates, but rooms, aisles, and the floor between pieces of
 * furniture now have real breathing room on screen. Heights and people
 * deliberately do not grow by the same amount: that is what stops glass,
 * tanks, desks, and labels from stacking over the room behind them.
 */
const ISO_KX = 0.96;
const ISO_KY = 0.48;
const WALL_H = 132;
/**
 * Static art (floors, walls, furniture, screens) is baked once at this
 * many pixels per projected pixel and blitted after that, so a frame is a
 * few dozen blits plus the people, not thousands of paths. The scale comes
 * from the visual quality setting: Automatic deliberately keeps the
 * background cells and every furniture sprite well below the old
 * always-2x memory load, Light goes lower, and Sharp is there for a
 * computer whose GPU is happy with it. The bake itself happens in idle
 * time behind the first frame, at whatever scale the mode promises.
 */
let BAKE_SCALE = visualProfile("otomatis").bakeScale;

function setBakeScale(scale: number) {
  if (BAKE_SCALE === scale) return;
  BAKE_SCALE = scale;
  windowCache.clear();
  screenCache.clear();
}
/** Projected extent of the whole diorama, for the full-screen camera. */
const ISO_BOUNDS = { minX: -990, maxX: 2420, minY: -390, maxY: 1260 };

/** Current platform height while drawing a raised room (split levels). */
let ZLIFT = 0;
/** The back L of rooms (office, lab, meeting, creative, control, server). */
const BACK_LIFT = 26;
const ROBOT_LIFT = 14;
const STUDIO_LIFT = 16;
/** The rooftop garden, a real storey over the rear wing’s back strip. */
const ROOF_LIFT = 80;

/** Floor height at a world point: raised wings, ramps where their stairs are. */
function elevationAt(x: number, y: number): number {
  // the rear wing, read through its source denah: the square rooftop
  // deck at its back corner, the stair up its west corridor, and
  // ground level for everything else in it
  const wx = x - WING_OFFSET.x;
  const wy = y - WING_OFFSET.y;
  if (wx >= 1568 && wx <= 2488 && wy >= 32 && wy <= 872) {
    if (wx >= 1648 && wx < 2032 && wy < 416) return ROOF_LIFT;
    if (wx < 1648 && wy < 208) return ROOF_LIFT * Math.min(1, Math.max(0, (208 - wy) / 144));
    return 0;
  }
  // the glass link behind the meeting room: level with the raised back
  // rooms, then real stairs down into the wing's west corridor
  if (x >= 512 && x <= 592 && y >= -216 && y < 32) {
    return y >= -120 ? BACK_LIFT : (BACK_LIFT * (y + 216)) / 96;
  }
  if (y >= 928) return 0; // the ruang rapat and its link sit on the ground
  if (x < 416 && y < 576) return BACK_LIFT;
  if (x >= 416 && x < 1280 && y < 288) return BACK_LIFT;
  if (x >= 1280 && y < 320) return BACK_LIFT;
  if (x < 416 && y >= 576) return ROBOT_LIFT;
  if (x >= 992 && x < 1248 && y >= 448 && y < 704) return STUDIO_LIFT;
  // stairs down from the west wing into the atrium
  if (x >= 416 && x < 476 && ((y > 168 && y < 264) || (y > 408 && y < 504))) {
    return (BACK_LIFT * (476 - x)) / 60;
  }
  if (x >= 416 && x < 476 && y > 712 && y < 808) return (ROBOT_LIFT * (476 - x)) / 60;
  // stairs down from the back rooms
  if (y >= 288 && y < 348 && ((x > 532 && x < 628) || (x > 848 && x < 944) || (x > 1112 && x < 1198))) {
    return (BACK_LIFT * (348 - y)) / 60;
  }
  if (y >= 320 && y < 380 && x > 1322 && x < 1418) return (BACK_LIFT * (380 - y)) / 60;
  // stairs up into the purple studio
  if (y >= 388 && y < 448 && x > 1032 && x < 1128) return (STUDIO_LIFT * (y - 388)) / 60;
  return 0;
}

function iso(x: number, y: number, z = 0): Pt {
  return { x: (x - y) * ISO_KX, y: (x + y) * ISO_KY - z - ZLIFT };
}

/** Paint a source denah where its offset really places it. */
function withIsoOffset(c: Ctx, offset: Pt, draw: () => void) {
  c.save();
  c.translate((offset.x - offset.y) * ISO_KX, (offset.x + offset.y) * ISO_KY);
  draw();
  c.restore();
}

/** Screen (isometric) point back to the floor, for tap-to-walk. */
function isoToFloor(sx: number, sy: number): Pt {
  const a = sx / ISO_KX;
  const b = sy / ISO_KY;
  return { x: (a + b) / 2, y: (b - a) / 2 };
}

function poly(c: Ctx, pts: Pt[], fill: string, stroke?: string, lw = 1.6) {
  c.beginPath();
  pts.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
  c.closePath();
  c.fillStyle = fill;
  c.fill();
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = lw;
    c.lineJoin = "round";
    c.stroke();
  }
}

const EDGE = "rgba(22,28,34,0.78)";

function floorRect(c: Ctx, x: number, y: number, w: number, h: number, fill: string, z = 0, stroke?: string) {
  poly(c, [iso(x, y, z), iso(x + w, y, z), iso(x + w, y + h, z), iso(x, y + h, z)], fill, stroke);
}

function shadow3(c: Ctx, x: number, y: number, w: number, h: number, z = 0) {
  floorRect(c, x + 7, y + 7, w, h, "rgba(43,28,16,0.20)", z + 0.4);
}

interface BoxColors { top: string; sw: string; se: string }

/** A box standing on the floor: footprint (x,y,w,h), base height z, height ht. */
function box3(c: Ctx, x: number, y: number, w: number, h: number, z: number, ht: number, colors: string | BoxColors, outline = true) {
  const col: BoxColors =
    typeof colors === "string" ? { top: shade(colors, 24), sw: colors, se: shade(colors, -28) } : colors;
  const e = outline ? EDGE : undefined;
  // south-west face (the y+h side), then south-east (x+w), then the top
  poly(c, [iso(x, y + h, z), iso(x + w, y + h, z), iso(x + w, y + h, z + ht), iso(x, y + h, z + ht)], col.sw, e);
  poly(c, [iso(x + w, y + h, z), iso(x + w, y, z), iso(x + w, y, z + ht), iso(x + w, y + h, z + ht)], col.se, e);
  poly(c, [iso(x, y, z + ht), iso(x + w, y, z + ht), iso(x + w, y + h, z + ht), iso(x, y + h, z + ht)], col.top, e);
}

/** A cylinder (stools, bottles, table tops): in 2:1 iso a circle is rx=r, ry=r/2. */
function cyl(c: Ctx, x: number, y: number, r: number, z: number, ht: number, base: string, top?: string) {
  const p = iso(x, y, z);
  c.beginPath();
  c.ellipse(p.x, p.y - ht, r, r / 2, 0, Math.PI, 0, true);
  c.lineTo(p.x + r, p.y);
  c.ellipse(p.x, p.y, r, r / 2, 0, 0, Math.PI);
  c.closePath();
  c.fillStyle = base;
  c.fill();
  c.strokeStyle = EDGE;
  c.lineWidth = 1.6;
  c.stroke();
  ellipse(c, p.x, p.y - ht, r, r / 2, top ?? shade(base, 26));
  c.beginPath();
  c.ellipse(p.x, p.y - ht, r, r / 2, 0, 0, Math.PI * 2);
  c.strokeStyle = EDGE;
  c.stroke();
}

/**
 * Draw on a south-facing vertical plane at world y. Inside, u is world x
 * and v runs down from zTop — so wall decor can be drawn with the same
 * rects and text as a flat wall, and lands correctly sheared.
 */
function planeX(c: Ctx, y: number, zTop: number, draw: () => void) {
  const o = iso(0, y, zTop);
  c.save();
  c.transform(ISO_KX, ISO_KY, 0, 1, o.x, o.y);
  draw();
  c.restore();
}

/**
 * Draw on an east-facing vertical plane at world x. u runs from y0 toward
 * the back of the office (u = y0 - worldY), v down from zTop.
 */
function planeY(c: Ctx, x: number, zTop: number, y0: number, draw: () => void) {
  const o = iso(x, y0, zTop);
  c.save();
  c.transform(ISO_KX, -ISO_KY, 0, 1, o.x, o.y);
  draw();
  c.restore();
}

/** Draw flat on the floor (or a table top at height z), in world coordinates. */
function planeFloor(c: Ctx, z: number, draw: () => void) {
  const o = iso(0, 0, z);
  c.save();
  c.transform(ISO_KX, ISO_KY, -ISO_KX, ISO_KY, o.x, o.y);
  draw();
  c.restore();
}

function drawFloors(c: Ctx, s: Scene) {
  // the cutaway slab the HQ sits on, dark slate sides, cyan LED along the rim
  const mid = iso(800, 480);
  ellipse(c, mid.x, mid.y + 505, 960, 54, "rgba(12,17,22,0.20)");
  box3(c, 32, 32, 1536, 896, -24, 24, { top: "#aeb6ba", sw: "#39434c", se: "#2b333c" });
  // the ruang rapat, out the front with a clear gap from robotics,
  // and the short slab of its glass link back to the HQ
  withIsoOffset(c, RAPAT_OFFSET, () => {
    box3(c, 256, 928, 448, 256, -24, 24, { top: "#c3a173", sw: "#39434c", se: "#2b333c" });
  });
  box3(c, 440, 928, 88, 72, -24, 24, { top: "#aeb6ba", sw: "#39434c", se: "#2b333c" });
  // entrance stairs, out the front
  box3(c, 724, 928, 84, 20, -24, 16, { top: "#9aa4aa", sw: "#5d686f", se: "#485259" });
  box3(c, 724, 948, 84, 20, -24, 8, { top: "#8b959c", sw: "#525d64", se: "#3f484f" });

  const flecks = (x: number, y: number, w: number, h: number, col: string) => {
    // One path for the whole carpet: thousands of flecks, one fill.
    c.fillStyle = col;
    c.beginPath();
    for (let fy = y + 8; fy < y + h - 4; fy += 17) {
      for (let fx = x + 8 + ((fy * 7) % 13); fx < x + w - 4; fx += 19) {
        c.rect(fx, fy, 3.2, 3.2);
        c.rect(fx + 9, fy + 8, 2.6, 2.6);
      }
    }
    c.fill();
  };
  const carpet = (x: number, y: number, w: number, h: number, base: string, fleck: string) => {
    c.fillStyle = base;
    c.fillRect(x, y, w, h);
    flecks(x, y, w, h, fleck);
    c.strokeStyle = "rgba(20,26,32,0.55)"; c.lineWidth = 2.4;
    c.strokeRect(x + 1, y + 1, w - 2, h - 2);
  };
  const tiles = (x: number, y: number, w: number, h: number, base: string, line: string, step = 32) => {
    c.fillStyle = base;
    c.fillRect(x, y, w, h);
    c.strokeStyle = line; c.lineWidth = 1.7;
    c.beginPath();
    for (let gx = x; gx <= x + w; gx += step) { c.moveTo(gx, y); c.lineTo(gx, y + h); }
    for (let gy = y; gy <= y + h; gy += step) { c.moveTo(x, gy); c.lineTo(x + w, gy); }
    c.stroke();
  };
  const wood = (x: number, y: number, w: number, h: number) => {
    c.fillStyle = "#c3a173";
    c.fillRect(x, y, w, h);
    for (let gy = y; gy < y + h; gy += 24) {
      c.fillStyle = (gy / 24) % 2 === 0 ? "rgba(255,225,180,0.12)" : "rgba(130,92,50,0.10)";
      c.fillRect(x, gy, w, 24);
      c.fillStyle = "rgba(130,92,50,0.45)";
      c.fillRect(x, gy, w, 1.8);
      for (let gx = x + ((gy * 7) % 150); gx < x + w; gx += 150) c.fillRect(gx, gy, 1.8, 24);
    }
  };
  const led = (x0: number, y0: number, x1: number, y1: number) => {
    c.strokeStyle = "rgba(80,220,240,0.30)"; c.lineWidth = 8;
    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
    c.strokeStyle = "#7deaf5"; c.lineWidth = 3;
    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
  };

  planeFloor(c, 0, () => {
    c.save();
    c.beginPath();
    c.rect(32, 32, 1536, 896);
    c.clip();
    // polished light-gray tile: the atrium and the front desks
    tiles(32, 32, 1536, 896, "#aeb6ba", "rgba(96,108,116,0.65)", 64);
    for (let y = 32; y < 928; y += 64) {
      for (let x = 32; x < 1568; x += 64) {
        if (((x + y) / 64) % 2 === 0) { c.fillStyle = "rgba(255,255,255,0.07)"; c.fillRect(x, y, 64, 64); }
      }
    }
    // big control room: deep blue with circuit traces
    carpet(1248, 384, 320, 320, "#2f4d7a", "rgba(150,210,255,0.14)");
    c.strokeStyle = "rgba(111,227,242,0.35)"; c.lineWidth = 2.2;
    for (const [x0, y0, x1, y1] of [[1280, 580, 1390, 580], [1390, 580, 1390, 660], [1460, 570, 1540, 570], [1280, 690, 1440, 690]] as const) {
      c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
      ellipse(c, x0, y0, 4, 4, "rgba(111,227,242,0.7)");
      ellipse(c, x1, y1, 4, 4, "rgba(111,227,242,0.7)");
    }
    // front glass meeting and lounge: dark carpet, like the bottom corner
    carpet(1056, 704, 512, 224, "#454f59", "rgba(190,215,230,0.12)");
    // reflecting pool under the atrium tanks
    c.fillStyle = "#256d96";
    c.fillRect(466, 330, 168, 88);
    c.fillStyle = "#2f88b5";
    c.fillRect(473, 337, 154, 74);
    c.fillStyle = "rgba(160,235,250,0.55)";
    for (let i = 0; i < 18; i++) c.fillRect(480 + ((i * 37) % 140), 344 + ((i * 23) % 60), 10, 2.6);
    c.strokeStyle = "#33404a"; c.lineWidth = 3;
    c.strokeRect(466, 330, 168, 88);
    // polished-floor reflections in the atrium
    c.fillStyle = "rgba(255,255,255,0.13)";
    for (const [x, y, w] of [[660, 330, 200], [760, 560, 160], [470, 860, 180], [850, 720, 140], [660, 660, 120]] as const) {
      c.beginPath();
      c.moveTo(x, y + 26); c.lineTo(x + 34, y); c.lineTo(x + w, y); c.lineTo(x + w - 34, y + 26);
      c.closePath(); c.fill();
    }
    // cyan LED strips tracing the walkways
    led(424, 300, 1240, 300);
    led(424, 696, 984, 696);
    led(984, 360, 984, 690);
    led(440, 918, 700, 918);
    led(832, 918, 1048, 918);
    // entrance mat
    box(c, 692, 862, 148, 58, "#26313a", 4);
    c.strokeStyle = "#62d7e8"; c.lineWidth = 2.6;
    rr(c, 699, 869, 134, 44, 3); c.stroke();
    label(c, "SELAMAT DATANG", 766, 892, 13.5, "#c9f2f8");
    c.restore();
  });

  withIsoOffset(c, RAPAT_OFFSET, () => planeFloor(c, 0, () => {
    // ruang rapat: warm wood, a deep teal rug under the big table, LED trim
    wood(256, 928, 448, 256);
    carpet(292, 964, 376, 184, "#256d6a", "rgba(190,245,235,0.14)");
    c.strokeStyle = "rgba(165,240,248,0.55)"; c.lineWidth = 2.4;
    c.strokeRect(304, 976, 352, 160);
    led(268, 1172, 692, 1172);
    led(692, 940, 692, 1172);
  }));
  planeFloor(c, 0, () => {
    tiles(440, 928, 88, 72, "#aeb6ba", "rgba(96,108,116,0.65)", 24);
    led(452, 928, 452, 1000);
    led(516, 928, 516, 1000);
  });

  // ---- split levels: the raised back wing, robotics, and the purple studio
  const platform = (x: number, y: number, w: number, h: number, lift: number, top: string) => {
    box3(c, x, y, w, h, 0, lift, { top, sw: "#39434c", se: "#2b333c" });
    c.strokeStyle = "rgba(125,234,245,0.95)"; c.lineWidth = 2.6;
    c.beginPath();
    const a = iso(x, y + h, lift - 3); const b = iso(x + w, y + h, lift - 3); const d = iso(x + w, y, lift - 3);
    c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.lineTo(d.x, d.y);
    c.stroke();
    c.strokeStyle = "rgba(15,20,25,0.55)"; c.lineWidth = 1.8;
    for (let px = x + 52; px < x + w; px += 52) {
      const t0 = iso(px, y + h, lift); const t1 = iso(px, y + h, 0);
      c.beginPath(); c.moveTo(t0.x, t0.y); c.lineTo(t1.x, t1.y); c.stroke();
    }
    for (let py = y + 52; py < y + h; py += 52) {
      const t0 = iso(x + w, py, lift); const t1 = iso(x + w, py, 0);
      c.beginPath(); c.moveTo(t0.x, t0.y); c.lineTo(t1.x, t1.y); c.stroke();
    }
  };

  platform(32, 32, 384, 544, BACK_LIFT, "#454f59");
  platform(416, 32, 864, 256, BACK_LIFT, "#4a545f");
  platform(1280, 32, 288, 288, BACK_LIFT, "#3d454e");
  planeFloor(c, BACK_LIFT, () => {
    // open office
    carpet(32, 32, 384, 288, "#454f59", "rgba(160,220,240,0.12)");
    // lab: bright white tile
    tiles(32, 320, 384, 256, "#d5e2e2", "rgba(90,130,140,0.55)", 32);
    c.fillStyle = "rgba(70,200,150,0.10)";
    c.fillRect(250, 330, 166, 80);
    // glass meeting at the top corner
    carpet(416, 32, 320, 256, "#4a545f", "rgba(190,215,230,0.13)");
    // creative corner: warm wood and the bright green rug
    wood(736, 32, 320, 256);
    carpet(764, 132, 272, 140, "#4da862", "rgba(220,255,220,0.16)");
    // back control room
    carpet(1056, 32, 224, 256, "#33517c", "rgba(150,210,255,0.14)");
    // server room: dark raised floor with cable runs
    tiles(1280, 32, 288, 288, "#3d454e", "rgba(20,26,32,0.7)", 36);
    c.lineWidth = 3;
    for (const [gx, col] of [[1372, "#e8762e"], [1382, "#2fd4c4"], [1468, "#f2c14e"], [1478, "#e0654a"]] as const) {
      c.strokeStyle = col;
      c.beginPath(); c.moveTo(gx, 48); c.lineTo(gx, 240); c.stroke();
    }
  });

  platform(32, 576, 384, 352, ROBOT_LIFT, "#98a1a6");
  planeFloor(c, ROBOT_LIFT, () => {
    tiles(32, 576, 384, 352, "#9fa8ad", "rgba(80,92,100,0.6)", 44);
    // hazard stripes around the robot cells
    for (const [x, y, w, h] of [[78, 612, 112, 82], [238, 600, 112, 82], [246, 760, 112, 82]] as const) {
      c.save();
      c.beginPath(); c.rect(x, y, w, h); c.clip();
      c.fillStyle = "#e8c33c"; c.fillRect(x, y, w, 7); c.fillRect(x, y + h - 7, w, 7);
      c.fillRect(x, y, 7, h); c.fillRect(x + w - 7, y, 7, h);
      c.fillStyle = "#23282e";
      for (let i = -2; i < 12; i++) {
        c.save(); c.translate(x + i * 16, y); c.rotate(0.7); c.fillRect(0, -6, 7, 20); c.restore();
        c.save(); c.translate(x + i * 16, y + h - 7); c.rotate(0.7); c.fillRect(0, -6, 7, 20); c.restore();
      }
      c.restore();
    }
  });

  platform(992, 448, 256, 256, STUDIO_LIFT, "#68479c");
  planeFloor(c, STUDIO_LIFT, () => {
    carpet(992, 448, 256, 256, "#68479c", "rgba(225,200,255,0.15)");
    c.strokeStyle = "rgba(255,210,240,0.35)"; c.lineWidth = 2.4;
    c.strokeRect(1010, 466, 220, 220);
    for (let y = 520; y < 680; y += 56) for (let x = 1050; x < 1230; x += 56) {
      c.save(); c.translate(x, y); c.rotate(Math.PI / 4);
      c.fillStyle = "rgba(255,190,235,0.14)"; c.fillRect(-7, -7, 14, 14); c.restore();
    }
  });

  withIsoOffset(c, WING_OFFSET, () => {
    // ============================================================ the rear wing
    // Behind the old HQ, never over it, and square and roomy: four
    // rooms of 384x384 in a two-by-two with corridors between them and a
    // courtyard gap in front, so nothing stacks over its neighbour and
    // the whole wing reads at a glance. Rooftop garden raised at the back
    // corner, the worship room beside it, gym and pool in front.
    box3(c, 1568, 32, 920, 840, -24, 24, { top: "#aeb6ba", sw: "#39434c", se: "#2b333c" });
    planeFloor(c, 0, () => {
      // corridors first, the same polished tile as the atrium, LED-guided
      tiles(1568, 32, 920, 840, "#aeb6ba", "rgba(96,108,116,0.65)", 40);
      led(1608, 352, 1608, 452);
      led(1608, 452, 2440, 452);
      led(2068, 80, 2068, 820);

      // ---- the worship room's floor, clean per choice, symbols unmixed
      if (s.worship === "masjid") {
        carpet(2104, 32, 384, 384, "#1f6b58", "rgba(190,245,220,0.13)");
        // sajadah berbaris, all facing the mihrab, room to breathe around them
        for (let row = 0; row < 5; row++) {
          for (let i = 0; i < 7; i++) {
            const mx = 2167 + i * 38;
            const my = 108 + row * 56;
            box(c, mx, my, 30, 46, row % 2 ? "#7a2e35" : "#8a3640", 3);
            c.strokeStyle = "#e3c07a"; c.lineWidth = 2;
            c.strokeRect(mx + 3, my + 3, 24, 40);
            c.beginPath();
            c.moveTo(mx + 7, my + 38); c.lineTo(mx + 7, my + 16);
            c.quadraticCurveTo(mx + 15, my + 4, mx + 23, my + 16);
            c.lineTo(mx + 23, my + 38);
            c.stroke();
          }
        }
        c.fillStyle = "rgba(227,192,122,0.85)";
        c.fillRect(2104, 86, 384, 3);
        // the wudu pad out in the corridor, where the water belongs: wet
        // tile and a drain, so the prayer carpet itself never gets wet
        tiles(2120, 416, 136, 42, "#7fa5b0", "rgba(40,70,84,0.7)", 17);
        ellipse(c, 2188, 450, 7, 7, "#2c454f");
        ellipse(c, 2188, 450, 4, 4, "#46525c");
      } else if (s.worship === "gereja") {
        wood(2104, 32, 384, 384);
        carpet(2272, 80, 48, 336, "#7a2e35", "rgba(255,220,200,0.14)"); // the aisle
        carpet(2216, 40, 160, 52, "#5d2430", "rgba(255,220,200,0.12)");
      } else if (s.worship === "klenteng") {
        tiles(2104, 32, 384, 384, "#6e3a34", "rgba(40,18,14,0.65)", 32);
        carpet(2184, 92, 224, 264, "#8a2f28", "rgba(255,210,140,0.16)");
        c.strokeStyle = "#e3c07a"; c.lineWidth = 3;
        c.strokeRect(2194, 102, 204, 244);
        ellipse(c, 2296, 238, 30, 30, "rgba(227,192,122,0.35)");
        ellipse(c, 2296, 238, 20, 20, "rgba(138,47,40,0.9)");
      } else if (s.worship === "pura") {
        tiles(2104, 32, 384, 384, "#8d9296", "rgba(60,66,70,0.7)", 32);
        // grass either side of the stone court
        carpet(2104, 176, 76, 240, "#4f7d4a", "rgba(220,255,210,0.16)");
        carpet(2412, 176, 76, 240, "#4f7d4a", "rgba(220,255,210,0.16)");
        c.strokeStyle = "rgba(240,240,230,0.8)"; c.lineWidth = 3;
        c.strokeRect(2224, 96, 144, 252);
        // black-and-white poleng trim along the court
        for (let i = 0; i < 18; i++) {
          c.fillStyle = i % 2 ? "#22282e" : "#eef0ea";
          c.fillRect(2224 + i * 8, 88, 8, 8);
        }
      } else if (s.worship === "vihara") {
        wood(2104, 32, 384, 384);
        carpet(2180, 96, 232, 272, "#6b4a35", "rgba(255,225,190,0.13)");
        // bantal meditasi in three quiet rows
        for (let row = 0; row < 3; row++) {
          for (let i = 0; i < 4; i++) {
            const cx = 2236 + i * 40;
            const cy = 184 + row * 68;
            ellipse(c, cx, cy, 15, 15, "#8a3640");
            ellipse(c, cx, cy, 10, 10, "#a04450");
            ellipse(c, cx, cy, 3.4, 3.4, "#e3c07a");
          }
        }
      } else {
        wood(2104, 32, 384, 384);
        carpet(2184, 108, 224, 248, "#7d9b8e", "rgba(230,255,240,0.15)");
        ellipse(c, 2296, 232, 52, 42, "rgba(238,244,238,0.5)");
      }

      // ---- gym: dark rubber, one coloured zone per kind of suffering,
      // and an open court at the front of the square
      carpet(1648, 488, 384, 384, "#333b44", "rgba(170,220,240,0.10)");
      c.strokeStyle = "rgba(125,234,245,0.5)"; c.lineWidth = 2.6;
      c.strokeRect(1720, 504, 144, 112);
      c.strokeStyle = "rgba(232,118,46,0.75)";
      c.strokeRect(1768, 632, 160, 72);
      carpet(1684, 640, 34, 84, "#2a7a8a", "rgba(200,245,255,0.16)"); // yoga mats
      carpet(1724, 640, 34, 84, "#c2543a", "rgba(255,220,200,0.16)");
      c.strokeStyle = "rgba(220,240,248,0.55)"; c.lineWidth = 2.6;
      c.strokeRect(1704, 748, 272, 104);
      ellipse(c, 1840, 800, 34, 34, "rgba(220,240,248,0.10)");
      c.beginPath(); c.ellipse(1840, 800, 34, 34, 0, 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.moveTo(1840, 748); c.lineTo(1840, 852); c.stroke();
      led(1664, 864, 2016, 864);

      // ---- pool deck and the water's still base (ripples are drawn live).
      // One square of water, no lane ropes and no lane lines dividing it.
      tiles(2104, 488, 384, 384, "#c9b8a0", "rgba(140,118,92,0.6)", 38);
      box(c, 2132, 508, 312, 312, "#e8e2d4", 10); // coping
      box(c, POOL_WATER_SOURCE.x, POOL_WATER_SOURCE.y, POOL_WATER_SOURCE.w, POOL_WATER_SOURCE.h, "#1d7fae", 7);
      box(c, 2154, 530, 268, 268, "#2596c4", 6);
      box(c, 2180, 556, 216, 216, "#2ea8d4", 6);
      // the tile grid shining up through the water, and nothing else in it
      c.strokeStyle = "rgba(220,250,255,0.28)"; c.lineWidth = 1.6;
      for (let gx = POOL_WATER_SOURCE.x; gx <= POOL_WATER_SOURCE.x + POOL_WATER_SOURCE.w; gx += 24) {
        c.beginPath(); c.moveTo(gx, POOL_WATER_SOURCE.y); c.lineTo(gx, POOL_WATER_SOURCE.y + POOL_WATER_SOURCE.h); c.stroke();
      }
      for (let gy = POOL_WATER_SOURCE.y; gy <= POOL_WATER_SOURCE.y + POOL_WATER_SOURCE.h; gy += 24) {
        c.beginPath(); c.moveTo(POOL_WATER_SOURCE.x, gy); c.lineTo(POOL_WATER_SOURCE.x + POOL_WATER_SOURCE.w, gy); c.stroke();
      }
      // the west steps down into the water
      for (let i = 0; i < 3; i++) {
        box(c, POOL_WATER_SOURCE.x + i * 13, 638, 13, 52, ["#bfe6f2", "#8fcfe6", "#5fb2d4"][i] as string, 2);
      }
      led(2120, 500, 2248, 500);
      led(2344, 500, 2472, 500);
    });

    // The worship room's own back wall, clean per choice.
    {
      const worshipWall = {
        masjid: "#e6dcc4", gereja: "#d9cfc0", klenteng: "#7a332c",
        pura: "#b9bcb6", vihara: "#e0d2b8", tenang: "#d5ddd2",
      }[s.worship];
      box3(c, 2104, 18, 384, 14, 0, 92, { top: "#3b454e", sw: worshipWall, se: "#39434c" });
      planeX(c, 32.6, 92, () => {
        c.fillStyle = worshipWall;
        c.fillRect(2104, 0, 384, 92);
        c.strokeStyle = "rgba(40,48,54,0.30)"; c.lineWidth = 2;
        for (let x = 2136; x < 2488; x += 32) { c.beginPath(); c.moveTo(x, 10); c.lineTo(x, 92); c.stroke(); }
        c.fillStyle = "#2c353d";
        c.fillRect(2104, 0, 384, 6);
        c.fillStyle = "#62d7e8";
        c.fillRect(2104, 6, 384, 3);
      });
    }

    // The rooftop block: a real storey over the wing's back corner, its
    // garden the same square as every other new room.
    platform(1648, 32, 384, 384, ROOF_LIFT, "#7d8a72");
    planeFloor(c, ROOF_LIFT, () => {
      // deck boards, grass at the front corners, stones from the stair in
      wood(1648, 32, 384, 384);
      carpet(1664, 248, 128, 152, "#5d8f56", "rgba(220,255,210,0.18)");
      carpet(1896, 248, 120, 152, "#5d8f56", "rgba(220,255,210,0.18)");
      carpet(1744, 56, 192, 64, "#557f4e", "rgba(220,255,210,0.16)");
      c.fillStyle = "#b9bcb6";
      for (let i = 0; i < 7; i++) {
        ellipse(c, 1688 + i * 34, 76 + (i % 2) * 12 + i * 16, 18, 12, "#b9bcb6");
      }
      for (let i = 0; i < 5; i++) {
        ellipse(c, 1840 + (i % 2) * 14 - 7, 272 + i * 30, 18, 12, "#b9bcb6");
      }
      c.strokeStyle = "rgba(60,66,70,0.55)"; c.lineWidth = 2.4;
      c.strokeRect(1652, 36, 376, 376);
    });
  });

  // The glass link from the meeting room to the rear wing: level with
  // the raised back rooms, then stairs down into the wing corridor.
  box3(c, 512, -120, 80, 152, -24, 50, { top: "#aeb6ba", sw: "#39434c", se: "#2b333c" });
  for (let i = 0; i < 8; i++) {
    box3(c, 512, -216 + i * 12, 80, 13, -24, 24 + ((i + 1) * BACK_LIFT) / 8,
      { top: "#a7b1b7", sw: "#66717a", se: "#525d66" });
  }
  planeFloor(c, BACK_LIFT, () => {
    tiles(512, -120, 80, 152, "#aeb6ba", "rgba(96,108,116,0.65)", 24);
    led(524, -116, 524, 28);
    led(580, -116, 580, 28);
  });

  // LED line on the slab edge itself
  c.strokeStyle = "rgba(125,234,245,0.9)";
  c.lineWidth = 2.6;
  c.beginPath();
  const e1 = iso(32, 928, -3); const e2 = iso(1568, 928, -3); const e3 = iso(1568, 32, -3);
  c.moveTo(e1.x, e1.y); c.lineTo(e2.x, e2.y); c.lineTo(e3.x, e3.y);
  c.stroke();
}

/** The two tall back walls and everything hanging on them. */
function drawBackWalls(c: Ctx, s: Scene) {
  const wall: BoxColors = { top: "#d8d2c6", sw: "#b9b1a2", se: "#9aa0a0" };
  box3(c, 18, 18, 14, 910, 0, WALL_H, wall); // west
  box3(c, 32, 18, 488, 14, 0, WALL_H, wall); // north, west of the rear door
  box3(c, 584, 18, 984, 14, 0, WALL_H, wall); // north, east of it
  box3(c, 520, 18, 64, 14, 112, WALL_H - 112, wall); // the door lintel
  box3(c, 16, 16, 18, 914, WALL_H, 6, "#3b454e");
  box3(c, 32, 16, 1538, 18, WALL_H, 6, "#3b454e");

  const tube = (x: number, y: number, w: number) => {
    c.fillStyle = "rgba(100,225,245,0.28)"; c.fillRect(x - 3, y - 4, w + 6, 11);
    box(c, x, y, w, 4.5, "#a5f0f8", 2.2, "rgba(30,60,70,0.6)");
  };
  const dash = (x: number, y: number, w: number, h: number, kind: string) => {
    box(c, x - 4, y - 4, w + 8, h + 8, "#232b33", 3, "rgba(15,20,25,0.8)");
    screenArt(c, x, y, w, h, kind, 0);
  };
  const vent = (x: number, y: number) => {
    box(c, x, y, 34, 16, "#8b949a", 2, "rgba(40,50,58,0.7)");
    c.fillStyle = "#59636b";
    for (let i = 0; i < 3; i++) c.fillRect(x + 4, y + 3.4 + i * 4.4, 26, 2.4);
  };

  // ---- north wall (u = world x, v down from the top)
  planeX(c, 32.5, WALL_H, () => {
    c.strokeStyle = "rgba(70,78,84,0.35)"; c.lineWidth = 2.2;
    for (let x = 96; x < 1568; x += 64) {
      if (x > 512 && x < 592) continue; // the rear-wing doorway
      c.beginPath(); c.moveTo(x, 4); c.lineTo(x, WALL_H - 26); c.stroke();
    }
    c.fillStyle = "rgba(255,255,255,0.16)"; c.fillRect(32, 0, 1536, 7);
    c.fillStyle = "#39434c"; c.fillRect(32, WALL_H - 26, 1536, 26);
    c.fillStyle = "#62d7e8"; c.fillRect(32, WALL_H - 29.5, 1536, 3.5);
    // the server room end of the wall is dark, with coloured cable trays
    c.fillStyle = "#454e57"; c.fillRect(1280, 0, 288, WALL_H - 26);
    c.lineWidth = 3.4;
    for (const [v, col] of [[16, "#e8762e"], [23, "#2fd4c4"], [30, "#f2c14e"], [37, "#e0654a"]] as const) {
      c.strokeStyle = col;
      c.beginPath(); c.moveTo(1292, v); c.lineTo(1556, v); c.stroke();
    }
    for (const x of [70, 300, 438, 780, 1090, 1340, 1470]) tube(x, 9, x === 438 ? 56 : 64);
    vent(404, 18); vent(1040, 18); vent(1510, 52);
    // the rear door itself: a dark portal in the tall wall, opening
    // onto the glass link and the square wing behind the office
    box(c, 514, 18, 8, WALL_H - 18, "#2c353d", 2);
    box(c, 582, 18, 8, WALL_H - 18, "#2c353d", 2);
    box(c, 514, 14, 76, 9, "#2c353d", 3);
    c.fillStyle = "#62d7e8"; c.fillRect(520, 23, 64, 3);
    label(c, "BELAKANG", 552, 10, 8.5, "#155e6b");

    // open office: dashboard wall and a city window
    dash(56, 26, 84, 58, "data");
    dash(152, 26, 52, 58, "chart");

    // glass meeting: the office sign and whiteboard (windows and the
    // wall clock are drawn live, so this bake never depends on the hour)
    const name = s.officeName.length > 20 ? `${s.officeName.slice(0, 19)}…` : s.officeName;
    box(c, 600, 6, 128, 34, "#1d2731", 5, "#62d7e8");
    label(c, name, 664, 23.5, name.length > 13 ? 13.5 : 16.5, "#a5f0f8");
    box(c, 602, 48, 82, 54, "#46525c", 3);
    box(c, 607, 53, 72, 44, "#eef2f0", 2);
    label(c, "IDE MINGGU INI", 613, 61, 9, "#c2543a", "left");
    c.strokeStyle = "#2a7a8a"; c.lineWidth = 2.4; c.lineCap = "round";
    for (const [y, w] of [[72, 38], [81, 30], [90, 35]] as const) {
      c.beginPath(); c.moveTo(613, y);
      for (let i = 1; i <= 5; i++) c.lineTo(613 + (w / 5) * i, y + (i % 2 ? -2.2 : 2.2));
      c.stroke();
    }
    c.strokeStyle = "#c2543a"; c.lineWidth = 2.8;
    c.beginPath(); c.moveTo(656, 94); c.lineTo(664, 84); c.lineTo(669, 88); c.lineTo(673, 72); c.stroke();

    // creative corner: shelves of jars and mugs over the coffee counter
    box(c, 886, 42, 158, 7, "#46525c", 2);
    const jars = ["#e0654a", "#f2c14e", "#4f7d5a", "#e8dcc8", "#3e6b8f"];
    jars.forEach((col, i) => {
      const jx = 898 + i * 29;
      box(c, jx, 18 - (i % 2) * 4, 17, 24 + (i % 2) * 4, col, 3, "rgba(33,40,47,0.65)");
      box(c, jx + 2, 13 - (i % 2) * 4, 13, 6, "#39434c", 2);
    });
    box(c, 886, 80, 158, 7, "#46525c", 2);
    for (let i = 0; i < 5; i++) {
      const mx = 900 + i * 30;
      box(c, mx, 63, 14, 15, jars[(i + 2) % jars.length] as string, 3, "rgba(33,40,47,0.65)");
      c.strokeStyle = "rgba(33,40,47,0.65)"; c.lineWidth = 2.2;
      c.beginPath(); c.arc(mx + 16, 70, 4.5, -Math.PI / 2, Math.PI / 2); c.stroke();
    }

    // back control room dashboards peeking over the curved wall
    dash(1076, 20, 56, 40, "data");
    dash(1200, 20, 56, 40, "chart");
    // server status board
    dash(1330, 52, 74, 48, "data");
    label(c, "SERVER", 1490, 66, 13, "#7deaf5");
  });

  // ---- west wall (u = 928 - world y: robotics at low u, lab, then office)
  planeY(c, 32.5, WALL_H, 928, () => {
    c.fillStyle = "#cfe0e2";
    c.fillRect(352, 0, 256, WALL_H - 26); // lab stretch, clean and bright
    c.strokeStyle = "rgba(50,58,64,0.35)"; c.lineWidth = 2.2;
    for (let u = 64; u < 896; u += 64) { c.beginPath(); c.moveTo(u, 4); c.lineTo(u, WALL_H - 26); c.stroke(); }
    c.fillStyle = "#2e3740"; c.fillRect(0, WALL_H - 26, 896, 26);
    c.fillStyle = "#62d7e8"; c.fillRect(0, WALL_H - 29.5, 896, 3.5);
    for (const u of [40, 220, 400, 560, 700]) tube(u, 9, 64);
    vent(330, 18); vent(850, 18);

        // lab: dashboards and a specimen chart
    dash(376, 26, 62, 56, "data");
    dash(450, 26, 62, 56, "chart");
    box(c, 526, 24, 64, 60, "#46525c", 3);
    box(c, 531, 29, 54, 50, "#eef6f2", 2);
    c.strokeStyle = "#1d7a4a"; c.lineWidth = 3; c.lineCap = "round";
    c.beginPath(); c.moveTo(558, 74); c.quadraticCurveTo(564, 54, 556, 38); c.stroke();
    for (let i = 0; i < 4; i++) {
      const side = i % 2 ? 1 : -1;
      ellipse(c, 558 + side * 10, 68 - i * 9, 8, 4.5, i % 2 ? "#24995e" : "#1d7a4a");
    }
    // robotics: a tool board, warning sign
    box(c, 56, 70, 120, 34, "#5d6a73", 3, "rgba(30,38,45,0.7)");
    for (let i = 0; i < 7; i++) {
      const tx = 70 + i * 16;
      c.strokeStyle = i % 2 ? "#e8762e" : "#2c353d"; c.lineWidth = 3.4; c.lineCap = "round";
      c.beginPath(); c.moveTo(tx, 78); c.lineTo(tx, 96); c.stroke();
      ellipse(c, tx, 76, 3.4, 3.4, "#39434c");
    }
    c.beginPath();
    c.moveTo(268, 66); c.lineTo(292, 104); c.lineTo(244, 104); c.closePath();
    c.fillStyle = "#e8c33c"; c.fill(); c.strokeStyle = INK; c.lineWidth = 2.6; c.stroke();
    label(c, "!", 268, 93, 22, "#23282e");
  });
}

/** The low front rim — drawn last, because it really is in front of everyone. */
function drawFrontRim(c: Ctx) {
  const rim: BoxColors = { top: "#4a565f", sw: "#39434c", se: "#2b333c" };
  withIsoOffset(c, WING_OFFSET, () => {
    box3(c, 1556, 32, 12, 840, 0, 15, rim); // rear wing, west
    box3(c, 2488, 32, 12, 840, 0, 15, rim); // rear wing, east
    box3(c, 1640, 872, 848, 12, 0, 15, rim); // rear wing, front of the link
    box3(c, 1554, 30, 16, 844, 15, 5, "#5d6a73");
    box3(c, 2486, 30, 16, 844, 15, 5, "#5d6a73");
    box3(c, 1638, 870, 852, 16, 15, 5, "#5d6a73");
  });
  box3(c, 1568, 32, 12, 896, 0, 15, rim); // HQ east, one clean run
  box3(c, 32, 928, 416, 12, 0, 15, rim); // south, west of the rapat link
  box3(c, 520, 928, 204, 12, 0, 15, rim); // between the link and entrance
  box3(c, 808, 928, 772, 12, 0, 15, rim); // south, east of the entrance
  withIsoOffset(c, RAPAT_OFFSET, () => {
    box3(c, 256, 1184, 448, 12, 0, 15, rim); // ruang rapat, front
    box3(c, 704, 928, 12, 256, 0, 15, rim); // ruang rapat, east
    box3(c, 254, 1182, 452, 16, 15, 5, "#5d6a73");
    box3(c, 702, 926, 16, 260, 15, 5, "#5d6a73");
  });
  box3(c, 1566, 30, 16, 900, 15, 5, "#5d6a73");
  box3(c, 30, 926, 420, 16, 15, 5, "#5d6a73");
  box3(c, 518, 926, 208, 16, 15, 5, "#5d6a73");
  box3(c, 806, 926, 776, 16, 15, 5, "#5d6a73");
  c.strokeStyle = "rgba(125,234,245,0.95)";
  c.lineWidth = 2.6;
  for (const [a, b] of [
    [iso(32, 941, 12), iso(448, 941, 12)],
    [iso(520, 941, 12), iso(724, 941, 12)],
    [iso(256, 1269, 12), iso(704, 1269, 12)],
    [iso(717, 1256, 12), iso(717, 1000, 12)],
    [iso(808, 941, 12), iso(1580, 941, 12)],
    [iso(1581, 928, 12), iso(1581, 32, 12)],
    [iso(584, -203, 12), iso(1444, -203, 12)],
    [iso(1445, -216, 12), iso(1445, -1056, 12)],
    [iso(511, -216, 12), iso(511, -1056, 12)],
  ] as const) {
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
  }
  for (const px of [714, 806]) {
    box3(c, px, 924, 12, 14, 0, 36, "#2c353d");
    const q = iso(px + 6, 931, 36);
    ellipse(c, q.x, q.y - 8, 14, 14, "rgba(100,225,245,0.35)");
    box(c, q.x - 7, q.y - 17, 14, 17, "#a5f0f8", 3, INK);
    box(c, q.x - 9, q.y - 21, 18, 5, "#2c353d", 2, INK);
  }
}

function roomSign(c: Ctx, text: string, x: number, y: number, state?: "hover" | "focus") {
  c.font = `700 11px "Trebuchet MS", Verdana, sans-serif`;
  const w = c.measureText(text).width + 18;
  if (state) box(c, x - w / 2 - 4, y - 14, w + 8, 28, "rgba(98,215,232,0.28)", 10);
  box(c, x - w / 2 + 1.5, y - 8.5, w, 20, "rgba(20,16,12,0.3)", 10);
  box(
    c, x - w / 2, y - 10, w, 20,
    state === "focus" ? "#62d7e8" : state === "hover" ? "#155e6b" : "#1d2731",
    6, state ? "#d9fbff" : "#62d7e8",
  );
  label(c, text, x, y + 0.5, 11, state === "focus" ? "#14242c" : "#c9f2f8");
}

/**
 * Every room sign, repainted over the siang-malam overlay so labels stay
 * readable at any hour. Same spots the furniture hangs them at.
 */
const ROOM_SIGNS: Array<{ text: string; roomId: string; x: number; y: number; z: number; lift: number }> = [
  { text: "RUANG MEETING", roomId: "meeting", x: 580, y: 288, z: 92, lift: BACK_LIFT },
  { text: "☕ KOPI", roomId: "kreatif", x: 840, y: 66, z: 106, lift: BACK_LIFT },
  { text: "KREATIF", roomId: "kreatif", x: 896, y: 288, z: 92, lift: BACK_LIFT },
  { text: "KONTROL", roomId: "kontrol-belakang", x: 1155, y: 288, z: 92, lift: BACK_LIFT },
  { text: "SERVER", roomId: "server", x: 1370, y: 320, z: 92, lift: BACK_LIFT },
  { text: "LAB", roomId: "lab", x: 416, y: 456, z: 92, lift: BACK_LIFT },
  { text: "AREA KERJA", roomId: "kerja", x: 416, y: 216, z: 92, lift: BACK_LIFT },
  { text: "ROBOTIK", roomId: "robotik", x: 416, y: 760, z: 92, lift: ROBOT_LIFT },
  { text: "PAPAN CATATAN", roomId: "atrium", x: 544, y: 672, z: 106, lift: 0 },
  { text: "STUDIO", roomId: "studio", x: 1080, y: 448, z: 92, lift: STUDIO_LIFT },
  { text: "RUANG KONTROL", roomId: "kontrol-besar", x: 1516, y: 384, z: 92, lift: 0 },
  { text: "MEETING & LOUNGE", roomId: "lounge", x: 1056, y: 808, z: 92, lift: 0 },
  { text: "RUANG RAPAT", roomId: "rapat", x: 484, y: 928, z: 92, lift: 0 },
  { text: "MASJID", roomId: "ibadah", x: 2296, y: 416, z: 92, lift: 0 },
  { text: "GYM", roomId: "gym", x: 1840, y: 488, z: 92, lift: 0 },
  { text: "KOLAM RENANG", roomId: "kolam-renang", x: 2296, y: 488, z: 92, lift: 0 },
  { text: "TAMAN ROOFTOP", roomId: "rooftop", x: 1840, y: 416, z: 64, lift: ROOF_LIFT },
];

for (const sign of ROOM_SIGNS) {
  const offset = WING_ROOM_IDS.has(sign.roomId) ? WING_OFFSET : sign.roomId === "rapat" ? RAPAT_OFFSET : null;
  if (offset) { sign.x += offset.x; sign.y += offset.y; }
}

/** A sign's real words: the worship room wears its chosen name. */
const signText = (sign: { text: string; roomId: string }, worship: WorshipKind): string =>
  sign.roomId === "ibadah" ? WORSHIP[worship].sign : sign.text;

/**
 * Every clickable room, in the same plain world coordinates the walking
 * simulation uses. `rects` is the floor the room really owns (the atrium
 * also takes the corridors around it); `focus` is the one rectangle the
 * zoom camera frames and the spotlight keeps bright. The status lines are
 * the room's dummy dashboard for now — who is inside is always live.
 */
export interface RoomZone {
  id: string;
  name: string;
  desc: string;
  lift: number;
  rects: Array<{ x: number; y: number; w: number; h: number }>;
  focus: { x: number; y: number; w: number; h: number };
  entry: { x: number; y: number };
  status: Array<{ label: string; value: string }>;
}

export const ROOM_ZONES: RoomZone[] = [
  {
    id: "kerja", name: "Area kerja", lift: BACK_LIFT,
    desc: "Meja-meja utama tim, termasuk mejamu.",
    rects: [{ x: 32, y: 32, w: 384, h: 288 }], focus: { x: 32, y: 32, w: 384, h: 288 },
    entry: { x: 380, y: 216 },
    status: [
      { label: "Mode", value: "Fokus" },
      { label: "Meja", value: "4 workstation" },
      { label: "Suasana", value: "Tenang" },
    ],
  },
  {
    id: "lab", name: "Lab", lift: BACK_LIFT,
    desc: "Tiga tangki hijau dan meja sampel yang belum ada yang berani kasih nama.",
    rects: [{ x: 32, y: 320, w: 384, h: 256 }], focus: { x: 32, y: 320, w: 384, h: 256 },
    entry: { x: 362, y: 456 },
    status: [
      { label: "Tangki hijau", value: "Stabil" },
      { label: "Tugas berjalan", value: "Cek sampel" },
      { label: "Suhu ruangan", value: "Sejuk" },
    ],
  },
  {
    id: "robotik", name: "Lab Robotik", lift: ROBOT_LIFT,
    desc: "Lengan robot oranye, meja bengkel, dan monitor lab.",
    rects: [{ x: 32, y: 576, w: 384, h: 352 }], focus: { x: 32, y: 576, w: 384, h: 352 },
    entry: { x: 380, y: 760 },
    status: [
      { label: "Lengan robot", value: "Siap" },
      { label: "Monitor", value: "Aktif" },
      { label: "Meja bengkel", value: "Tersedia" },
    ],
  },
  {
    id: "meeting", name: "Ruang meeting", lift: BACK_LIFT,
    desc: "Ruangan kaca di pojok belakang, buat meeting kecil.",
    rects: [{ x: 416, y: 32, w: 320, h: 256 }], focus: { x: 416, y: 32, w: 320, h: 256 },
    entry: { x: 580, y: 256 },
    status: [
      { label: "Whiteboard", value: "Ide minggu ini" },
      { label: "Kursi", value: "6 kursi" },
      { label: "Jendela", value: "Menghadap kota" },
    ],
  },
  {
    id: "kreatif", name: "Kreatif & kopi", lift: BACK_LIFT,
    desc: "Mesin kopi, kulkas, dan sofa oranye buat istirahat sebentar.",
    rects: [{ x: 736, y: 32, w: 320, h: 256 }], focus: { x: 736, y: 32, w: 320, h: 256 },
    entry: { x: 896, y: 150 },
    status: [
      { label: "Mesin kopi", value: "Siap" },
      { label: "Kulkas", value: "Camilan masih ada" },
      { label: "Karpet hijau", value: "Baru disedot" },
    ],
  },
  {
    id: "kontrol-belakang", name: "Kontrol belakang", lift: BACK_LIFT,
    desc: "Dinding monitor melengkung kecil di sayap belakang.",
    rects: [{ x: 1056, y: 32, w: 224, h: 256 }], focus: { x: 1056, y: 32, w: 224, h: 256 },
    entry: { x: 1168, y: 264 },
    status: [
      { label: "Layar", value: "Pantauan aktif" },
      { label: "Konsol", value: "Siap" },
      { label: "Sinyal", value: "Stabil" },
    ],
  },
  {
    id: "server", name: "Server", lift: BACK_LIFT,
    desc: "Enam rak server dan jalur kabel warna-warni di atasnya.",
    rects: [{ x: 1280, y: 32, w: 288, h: 288 }], focus: { x: 1280, y: 32, w: 288, h: 288 },
    entry: { x: 1380, y: 264 },
    status: [
      { label: "Status sistem", value: "Normal" },
      { label: "Rak", value: "6 rak menyala" },
      { label: "Penyimpanan", value: "Aman" },
    ],
  },
  {
    id: "studio", name: "Studio ungu", lift: STUDIO_LIFT,
    desc: "Studio ungu dengan mikrofon, konsol mixing, dan tablet gambar.",
    rects: [{ x: 992, y: 448, w: 256, h: 256 }], focus: { x: 992, y: 448, w: 256, h: 256 },
    entry: { x: 1080, y: 560 },
    status: [
      { label: "Mode", value: "Siap rekaman" },
      { label: "Mikrofon", value: "Terpasang" },
      { label: "Lampu ungu", value: "Menyala" },
    ],
  },
  {
    id: "kontrol-besar", name: "Ruang kontrol", lift: 0,
    desc: "Video wall biru besar dan konsol melengkung.",
    rects: [{ x: 1248, y: 384, w: 320, h: 320 }], focus: { x: 1248, y: 384, w: 320, h: 320 },
    entry: { x: 1380, y: 604 },
    status: [
      { label: "Video wall", value: "Aktif" },
      { label: "Konsol", value: "Siap" },
      { label: "Pantauan", value: "Semua layar aman" },
    ],
  },
  {
    id: "lounge", name: "Meeting & lounge", lift: 0,
    desc: "Meja meeting kaca, arcade, rak buku, dan sofa santai.",
    rects: [{ x: 1056, y: 704, w: 512, h: 224 }], focus: { x: 1056, y: 704, w: 512, h: 224 },
    entry: { x: 1460, y: 812 },
    status: [
      { label: "Arcade", value: "Menyala" },
      { label: "Rak buku", value: "Terbuka" },
      { label: "Suasana", value: "Santai" },
    ],
  },
  {
    id: "rapat", name: "Ruang rapat", lift: 0,
    desc: "Ruangan khusus rapat tim: meja besar, layar presentasi, troli kopi.",
    rects: [{ x: 256, y: 928, w: 448, h: 256 }], focus: { x: 256, y: 928, w: 448, h: 256 },
    entry: { x: 484, y: 966 },
    status: [
      { label: "Meja", value: "9 kursi" },
      { label: "Layar presentasi", value: "Siap" },
      { label: "Troli kopi", value: "Siap" },
    ],
  },
  {
    id: "meja-depan", name: "Meja depan", lift: 0,
    desc: "Deretan workstation depan dan pintu masuk kantor.",
    rects: [{ x: 416, y: 704, w: 640, h: 224 }], focus: { x: 416, y: 704, w: 640, h: 224 },
    entry: { x: 766, y: 856 },
    status: [
      { label: "Workstation", value: "Siap" },
      { label: "Pintu masuk", value: "Terbuka" },
      { label: "Jalur LED", value: "Menyala" },
    ],
  },
  {
    id: "ibadah", name: "Masjid", lift: 0,
    desc: "Tempat ibadah universal di sayap belakang — ganti di pengaturan Karakterku.",
    rects: [{ x: 2104, y: 32, w: 384, h: 384 }], focus: { x: 2104, y: 32, w: 384, h: 384 },
    entry: { x: 2296, y: 384 },
    status: [
      { label: "Suasana", value: "Tenang" },
    ],
  },
  {
    id: "gym", name: "Gym", lift: 0,
    desc: "Treadmill, dumbbell, samsak, dan matras — seimbang sama kolam renang.",
    rects: [{ x: 1648, y: 488, w: 384, h: 384 }], focus: { x: 1648, y: 488, w: 384, h: 384 },
    entry: { x: 1984, y: 688 },
    status: [
      { label: "Treadmill", value: "2 unit siap" },
      { label: "Dumbbell", value: "Lengkap" },
      { label: "Handuk", value: "Masih ada" },
    ],
  },
  {
    id: "kolam-renang", name: "Kolam renang", lift: 0,
    desc: "Kolam persegi yang lega tanpa pembatas: berenang, ngambang, atau duduk di pinggirnya.",
    rects: [{ x: 2104, y: 488, w: 384, h: 384 }], focus: { x: 2104, y: 488, w: 384, h: 384 },
    entry: { x: 2296, y: 504 },
    status: [
      { label: "Air", value: "Jernih" },
      { label: "Pembatas", value: "Tidak ada" },
      { label: "Pelampung", value: "Siap" },
    ],
  },
  {
    id: "rooftop", name: "Taman rooftop", lift: ROOF_LIFT,
    desc: "Taman persegi yang ditinggikan di sudut sayap belakang: pergola, lampu gantung, teleskop, dan langit yang ikut jam asli.",
    rects: [{ x: 1648, y: 32, w: 384, h: 384 }], focus: { x: 1648, y: 32, w: 384, h: 384 },
    entry: { x: 1720, y: 80 },
    status: [
      { label: "Tanaman", value: "Disiram" },
      { label: "Teleskop", value: "Siap" },
      { label: "Langit", value: "Ikut jam asli" },
    ],
  },
  {
    id: "atrium", name: "Atrium", lift: 0,
    desc: "Tengah kantor: resepsionis, tangki cyan, dan papan catatan.",
    rects: [
      { x: 416, y: 288, w: 576, h: 416 },
      { x: 992, y: 288, w: 256, h: 160 },
      { x: 1248, y: 288, w: 32, h: 96 },
      { x: 1248, y: 320, w: 320, h: 64 },
    ],
    focus: { x: 416, y: 288, w: 576, h: 416 },
    entry: { x: 800, y: 610 },
    status: [
      { label: "Resepsionis", value: "Siap" },
      { label: "Tangki cyan", value: "Menyala" },
      { label: "Kolam pantul", value: "Bersih" },
    ],
  },
];

for (const zone of ROOM_ZONES) {
  const offset = WING_ROOM_IDS.has(zone.id) ? WING_OFFSET : zone.id === "rapat" ? RAPAT_OFFSET : null;
  if (!offset) continue;
  zone.rects = zone.rects.map((r) => offsetRect(r, offset));
  zone.focus = offsetRect(zone.focus, offset);
  zone.entry = offsetPoint(zone.entry, offset);
}

/** A zone as the owner should read it: the worship room by its chosen name. */
export function displayZone(zone: RoomZone, worship: WorshipKind): RoomZone {
  if (zone.id !== "ibadah") return zone;
  const info = WORSHIP[worship];
  return { ...zone, name: info.name, desc: info.desc, status: info.status };
}

const roomZoneById = (id: string | null): RoomZone | null =>
  ROOM_ZONES.find((zone) => zone.id === id) ?? null;

/** Which room a world point stands in; specific rooms win over corridors. */
function roomAtPoint(x: number, y: number): RoomZone | null {
  for (const zone of ROOM_ZONES) {
    if (zone.rects.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)) return zone;
  }
  return null;
}

/** A room under the pointer, plus the floor point that click walks to. */
interface RoomHit {
  zone: RoomZone;
  target: Pt;
}

/**
 * The closest floor point a room really owns. Labels and tall furniture
 * project above the floor, so their clicks land on the nearest part of
 * that room instead of somewhere behind it.
 */
function nearestPointInRoom(zone: RoomZone, point: Pt): Pt {
  let best = zone.entry;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const rect of zone.rects) {
    const candidate = {
      x: Math.min(rect.x + rect.w, Math.max(rect.x, point.x)),
      y: Math.min(rect.y + rect.h, Math.max(rect.y, point.y)),
    };
    const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * The closest open walking cell that is still inside a room. A click on
 * a label, wall, or piece of furniture must not be "corrected" to the
 * corridor on the other side of that wall.
 */
function nearestFreePointInRoom(zone: RoomZone, point: Pt): Pt | null {
  let best: Pt | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const rect of zone.rects) {
    const firstGx = Math.max(0, Math.floor(rect.x / CELL));
    const lastGx = Math.min(COLS - 1, Math.floor((rect.x + rect.w) / CELL));
    const firstGy = Math.max(0, Math.floor((rect.y - WORLD_MIN_Y) / CELL));
    const lastGy = Math.min(ROWS - 1, Math.floor((rect.y + rect.h - WORLD_MIN_Y) / CELL));
    for (let gy = firstGy; gy <= lastGy; gy++) {
      for (let gx = firstGx; gx <= lastGx; gx++) {
        if (!cellFree(gx, gy)) continue;
        const candidate = { x: gx * CELL + 8, y: WORLD_MIN_Y + gy * CELL + 8 };
        if (
          candidate.x < rect.x || candidate.x > rect.x + rect.w ||
          candidate.y < rect.y || candidate.y > rect.y + rect.h
        ) continue;
        const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y);
        if (distance < bestDistance) {
          best = candidate;
          bestDistance = distance;
        }
      }
    }
  }
  return best;
}

/** How tall a room stands over its floor, for framing and the spotlight. */
const ROOM_HEIGHT = 132;

function roomFloorPts(zone: RoomZone): Pt[] {
  const r = zone.focus;
  ZLIFT = zone.lift;
  const pts = [iso(r.x, r.y), iso(r.x + r.w, r.y), iso(r.x + r.w, r.y + r.h), iso(r.x, r.y + r.h)];
  ZLIFT = 0;
  return pts;
}

/** The floor diamond stretched up over the walls, tanks, and heads. */
function roomSilhouettePts(zone: RoomZone): Pt[] {
  const [n, e, s, w] = roomFloorPts(zone) as [Pt, Pt, Pt, Pt];
  const up = (q: Pt) => ({ x: q.x, y: q.y - ROOM_HEIGHT });
  return [up(n), up(e), e, s, w, up(w)];
}

function pointInPolygon(x: number, y: number, pts: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i] as Pt;
    const b = pts[j] as Pt;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Front rooms first, so a tall tank wins over the room behind it. */
const ROOM_SILHOUETTE_ORDER = [...ROOM_ZONES].sort(
  (a, b) => b.focus.x + b.focus.w / 2 + b.focus.y + b.focus.h / 2 - (a.focus.x + a.focus.w / 2 + a.focus.y + a.focus.h / 2),
);

/** A cyan wash and rim on one room's floor, under the furniture. */
function drawRoomFloorHighlight(c: Ctx, zone: RoomZone, strength: number) {
  const pts = roomFloorPts(zone);
  poly(c, pts, `rgba(98,215,232,${0.17 * strength})`);
  c.beginPath();
  pts.forEach((q, i) => (i === 0 ? c.moveTo(q.x, q.y) : c.lineTo(q.x, q.y)));
  c.closePath();
  c.strokeStyle = `rgba(165,240,248,${0.95 * strength})`;
  c.lineWidth = 3.2;
  c.lineJoin = "round";
  c.stroke();
}

/** Everything but the zoomed room falls into shadow, with a bright rim. */
function drawRoomDim(c: Ctx, zone: RoomZone, alpha: number, vx0: number, vy0: number, vx1: number, vy1: number) {
  c.beginPath();
  c.rect(vx0 - 2, vy0 - 2, vx1 - vx0 + 4, vy1 - vy0 + 4);
  roomSilhouettePts(zone).forEach((q, i) => (i === 0 ? c.moveTo(q.x, q.y) : c.lineTo(q.x, q.y)));
  c.closePath();
  c.fillStyle = `rgba(7,12,19,${0.62 * alpha})`;
  c.fill("evenodd");
  const pts = roomFloorPts(zone);
  c.beginPath();
  pts.forEach((q, i) => (i === 0 ? c.moveTo(q.x, q.y) : c.lineTo(q.x, q.y)));
  c.closePath();
  c.strokeStyle = `rgba(98,215,232,${0.9 * alpha})`;
  c.lineWidth = 3;
  c.lineJoin = "round";
  c.stroke();
}


/**
 * What makes its own light: desk monitors and lamps, the video walls,
 * server racks, specimen tanks, the coffee machine, the arcade, the cyan
 * tube lights and LED strips. After the overlay each one gets a thin
 * radial glow back, so the office is clearly still switched on at night.
 * One cached sprite per colour, blitted — no gradients per frame.
 */
interface GlowSource { x: number; y: number; z: number; lift: number; r: number; col: string; strength: number }

const GLOW_SOURCES: GlowSource[] = (() => {
  const out: GlowSource[] = [];
  const add = (x: number, y: number, z: number, r: number, col: string, strength = 0.5, lift = elevationAt(x, y)) =>
    out.push({ x, y, z, lift, r, col, strength });
  const cyan = "98,220,245";
  const blue = "80,175,250";
  const warm = "255,205,120";
  // every desk monitor, and the desk lamps where there is no plant
  for (const d of [...DESKS, ...DECOR_DESKS]) {
    add(d.x + 35, d.y + 28, 62, 48, cyan, 0.5);
    if (!d.plant) {
      add(d.x + 109, d.y + 24, 56, 40, warm, 0.55);
    }
  }
  // video walls, consoles and big screens
  add(1168, 110, 72, 118, blue, 0.62);
  add(1168, 190, 42, 76, cyan, 0.4);
  add(1380, 452, 78, 148, blue, 0.68);
  add(1380, 530, 42, 92, cyan, 0.42);
  add(788, 392, 56, 86, cyan, 0.5);
  add(788, 462, 40, 70, cyan, 0.38);
  add(1232, 716, 58, 76, blue, 0.46);
  add(620, 944 + RAPAT_OFFSET.y, 56, 82, blue, 0.5);
  add(544, 672, 58, 78, cyan, 0.3);
  add(1506, 640, 52, 48, cyan, 0.42);
  // wall dashboards
  add(120, 36, 76, 72, blue, 0.42, 0);
  add(1104, 36, 88, 56, blue, 0.4, 0);
  add(1228, 36, 88, 56, blue, 0.4, 0);
  add(1367, 36, 62, 60, cyan, 0.45, 0);
  add(36, 470, 76, 68, blue, 0.42, 0);
  // server racks
  for (const [rx, ry] of [[1312, 56], [1312, 144], [1408, 56], [1408, 144], [1504, 56], [1504, 144]] as const) {
    add(rx + 19, ry + 38, 46, 54, cyan, 0.55);
  }
  // specimen tanks
  add(336, 374, 52, 92, "70,235,155", 0.62);
  add(550, 382, 54, 96, cyan, 0.6);
  // coffee machine, arcade, studio
  add(840, 72, 78, 52, warm, 0.62);
  add(840, 88, 52, 40, "110,240,180", 0.4);
  add(286, 1126 + RAPAT_OFFSET.y, 46, 40, warm, 0.45);
  add(1101, 892, 58, 66, "190,130,255", 0.68);
  add(1101, 906, 86, 46, "255,150,90", 0.55);
  add(1012, 566, 58, 84, "190,130,255", 0.45);
  add(1041, 498, 54, 52, "220,150,255", 0.42);
  add(1185, 498, 54, 52, "220,150,255", 0.42);
  add(1182, 628, 58, 60, cyan, 0.48);
  add(784, 126, 52, 52, "220,150,255", 0.42);
  // robot arms and the CNC window
  add(132, 652, 62, 52, cyan, 0.45);
  add(292, 640, 62, 52, cyan, 0.45);
  add(300, 800, 62, 52, cyan, 0.45);
  add(73, 612, 40, 48, cyan, 0.5);
  // cyan tube lights along the two back walls
  for (const x of [70, 300, 470, 780, 1090, 1340, 1470]) add(x + 32, 34, 120, 66, cyan, 0.42, 0);
  for (const u of [40, 220, 400, 560, 700]) add(34, 928 - (u + 32), 120, 66, cyan, 0.42, 0);
  // neon LED strips on the walkways and the entrance lamps
  for (const [x, y] of [[560, 300], [820, 300], [1080, 300], [560, 696], [820, 696], [984, 500], [570, 918], [940, 918], [480, 1172 + RAPAT_OFFSET.y], [692, 1050 + RAPAT_OFFSET.y]] as const) {
    add(x, y, 6, 62, cyan, 0.3, 0);
  }
  add(720, 931, 42, 48, cyan, 0.6, 0);
  add(812, 931, 42, 48, cyan, 0.6, 0);
  // the rear wing: pool water, worship lamps, gym, rooftop string lights
  const addWing = (x: number, y: number, z: number, r: number, col: string, strength: number, lift = 0) => {
    const q = wingPoint(x, y);
    add(q.x, q.y, z, r, col, strength, lift);
  };
  addWing(2288, 664, 10, 200, "70,200,240", 0.55);
  addWing(2296, 200, 70, 120, warm, 0.5);
  addWing(1840, 620, 66, 120, cyan, 0.4);
  addWing(1608, 430, 50, 60, cyan, 0.35);
  addWing(2068, 452, 40, 90, cyan, 0.3);
  addWing(1800, 160, 66, 110, warm, 0.6, ROOF_LIFT);
  addWing(1920, 300, 66, 100, warm, 0.6, ROOF_LIFT);
  add(552, -60, 54, 70, cyan, 0.38, BACK_LIFT); // the glass link
  add(484, 964, 46, 58, cyan, 0.32, 0); // the ruang rapat link
  return out;
})();

const glowSprites = new Map<string, HTMLCanvasElement>();
function glowSprite(col: string): HTMLCanvasElement {
  let img = glowSprites.get(col);
  if (img) return img;
  img = document.createElement("canvas");
  img.width = 128;
  img.height = 128;
  const g = img.getContext("2d");
  if (g) {
    const grad = g.createRadialGradient(64, 64, 2, 64, 64, 64);
    grad.addColorStop(0, `rgba(${col},0.85)`);
    grad.addColorStop(0.35, `rgba(${col},0.34)`);
    grad.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  }
  glowSprites.set(col, img);
  return img;
}

/** The one siang-malam overlay, then the lights shining back through it. */
function drawDayNight(c: Ctx, light: DayLighting, vx0: number, vy0: number, vx1: number, vy1: number) {
  if (light.alpha > 0.003) {
    c.fillStyle = rgbCss(light.overlay, light.alpha);
    c.fillRect(vx0 - 2, vy0 - 2, vx1 - vx0 + 4, vy1 - vy0 + 4);
  }
  if (light.glow > 0.02) {
    c.save();
    c.globalCompositeOperation = "lighter";
    for (const s of GLOW_SOURCES) {
      ZLIFT = s.lift;
      const q = iso(s.x, s.y, s.z);
      if (q.x < vx0 - s.r || q.x > vx1 + s.r || q.y < vy0 - s.r || q.y > vy1 + s.r) continue;
      c.globalAlpha = Math.min(1, light.glow * s.strength);
      c.drawImage(glowSprite(s.col), q.x - s.r, q.y - s.r, s.r * 2, s.r * 2);
    }
    c.restore();
    ZLIFT = 0;
  }
}

/**
 * Room labels last, over the siang-malam overlay and the zoom shadow, so
 * they read the same at noon and at midnight — and stay clickable.
 */
function drawRoomSigns(
  c: Ctx, vx0: number, vy0: number, vx1: number, vy1: number,
  hoveredId: string | null, focusedId: string | null, worship: WorshipKind,
) {
  for (const sign of ROOM_SIGNS) {
    ZLIFT = sign.lift;
    const q = iso(sign.x, sign.y, sign.z);
    if (q.x < vx0 - 90 || q.x > vx1 + 90 || q.y < vy0 - 30 || q.y > vy1 + 30) continue;
    roomSign(
      c, signText(sign, worship), q.x, q.y,
      sign.roomId === focusedId ? "focus" : sign.roomId === hoveredId ? "hover" : undefined,
    );
  }
  ZLIFT = 0;
}

/** An office chair; `facing` is where the sitter looks. */
function isoChair(c: Ctx, x: number, y: number, col: string, facing: "south" | "north" = "south") {
  const p = iso(x, y);
  ellipse(c, p.x, p.y + 3, 17, 6, "rgba(43,28,16,0.22)");
  c.strokeStyle = "#4a4a52"; c.lineWidth = 3.4; c.lineCap = "round";
  c.beginPath(); c.moveTo(p.x, p.y - 14); c.lineTo(p.x, p.y + 1); c.stroke();
  c.beginPath(); c.moveTo(p.x - 13, p.y + 4); c.lineTo(p.x + 13, p.y + 4); c.stroke();
  ellipse(c, p.x - 13, p.y + 5.5, 3.2, 3.2, "#23272e");
  ellipse(c, p.x + 13, p.y + 5.5, 3.2, 3.2, "#23272e");
  const backY = facing === "south" ? y - 17 : y + 9;
  if (facing === "south") {
    box3(c, x - 17, backY, 34, 8, 18, 32, col);
    box3(c, x - 13, backY + 8, 26, 3, 22, 24, shade(col, 20), false);
  }
  box3(c, x - 17, y - 11, 34, 30, 13, 7, shade(col, -8));
  if (facing === "north") {
    box3(c, x - 17, backY, 34, 8, 18, 32, col);
  }
}

/** A monitor standing on a surface at height z, screen toward the viewer. */
function isoMonitor(c: Ctx, x: number, y: number, w: number, kind: string, t: number, z: number, h = 38) {
  box3(c, x + w / 2 - 11, y - 4, 22, 12, z, 3, "#23272e");
  box3(c, x + w / 2 - 3, y - 3, 6, 5, z + 3, 8, "#23272e");
  box3(c, x - 3, y - 5, w + 6, 5, z + 8, h + 6, "#23272e");
  planeX(c, y + 0.6, z + 14 + h, () => {
    screenArt(c, x, 3, w, h, kind, t);
    ellipse(c, x + w - 1, h + 5.5, 1.8, 1.8, "#7dd8a8");
  });
}

function isoLaptop(c: Ctx, x: number, y: number, kind: string, t: number, z: number) {
  box3(c, x - 16, y - 2, 32, 20, z, 2.5, "#c9c2b4");
  box3(c, x - 15, y - 5, 30, 4, z + 2, 21, "#23272e");
  planeX(c, y - 0.4, z + 23, () => screenArt(c, x - 12.5, 2.5, 25, 16, kind, t));
}

function papers(c: Ctx, x: number, y: number, z: number, rot = 0.15) {
  planeFloor(c, z, () => {
    c.save(); c.translate(x, y); c.rotate(rot);
    box(c, -11, -8, 22, 16, "#f7f3ea", 1.5, "rgba(43,33,25,0.4)");
    c.fillStyle = "#a8b2ba";
    for (let i = 0; i < 3; i++) c.fillRect(-8, -4 + i * 4.4, 16 - i * 3, 2.2);
    c.restore();
  });
}

function drawDesk(c: Ctx, d: Desk, s: Scene) {
  const { x, y } = d;
  const topY = y + 16;
  shadow3(c, x, topY, DESK_W, 48);
  // drawer pedestal + legs
  box3(c, x + 4, topY + 4, 36, 40, 0, 27, "#6a737b");
  planeX(c, topY + 44.6, 27, () => {
    box(c, x + 9, 4, 26, 9, "#59636c", 2.5, "rgba(43,33,25,0.55)");
    box(c, x + 9, 15, 26, 9, "#59636c", 2.5, "rgba(43,33,25,0.55)");
    box(c, x + 17, 7.5, 10, 3.5, "#62d7e8", 1.8);
    box(c, x + 17, 18.5, 10, 3.5, "#62d7e8", 1.8);
  });
  box3(c, x + DESK_W - 10, topY + 4, 6, 6, 0, 27, "#333c45");
  box3(c, x + DESK_W - 10, topY + 38, 6, 6, 0, 27, "#333c45");
  box3(c, x + 44, topY + 2, 76, 5, 8, 19, "#4a545e"); // modesty panel
  // top slab
  box3(c, x - 2, topY - 2, DESK_W + 4, 52, 27, 5, { top: "#d9c5a8", sw: "#b49a7c", se: "#9a8268" });
  planeFloor(c, 32.4, () => {
    c.strokeStyle = "rgba(150,125,92,0.45)"; c.lineWidth = 1.6;
    for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(x + 4, topY + 10 + i * 14); c.lineTo(x + DESK_W - 4, topY + 10 + i * 14); c.stroke(); }
    // desk mat + keyboard + mouse, in front of the seat
    box(c, x + 44, topY + 18, 68, 26, "#2f3a44", 4);
    box(c, x + 52, topY + 23, 46, 15, "#222a32", 3, "rgba(15,20,25,0.8)");
    c.fillStyle = "#54626e";
    for (let r = 0; r < 3; r++) for (let i = 0; i < 9; i++) c.fillRect(x + 55 + i * 4.6, topY + 25.5 + r * 4.2, 3.2, 3);
    ellipse(c, x + 106, topY + 31, 5, 7, "#222a32");
  });
  isoMonitor(c, x + 8, topY + 12, 54, d.screen, s.t + x * 0.01, 32);
  papers(c, x + 108, topY + 12, 32.6);
  const mp = iso(x + 100, topY + 40, 32);
  mug(c, mp.x, mp.y, d.tint);
  if (d.plant) {
    const pp = iso(x + 118, topY + 34, 32);
    plant(c, pp.x, pp.y, 0.36, s.t);
  } else {
    const lp = iso(x + 116, topY + 8, 32);
    c.strokeStyle = "#2e3a4a"; c.lineWidth = 3.2; c.lineCap = "round";
    c.beginPath(); c.moveTo(lp.x, lp.y); c.lineTo(lp.x + 4, lp.y - 24); c.lineTo(lp.x - 7, lp.y - 32); c.stroke();
    c.beginPath();
    c.moveTo(lp.x - 17, lp.y - 24); c.lineTo(lp.x - 1, lp.y - 36); c.lineTo(lp.x + 3, lp.y - 24); c.closePath();
    c.fillStyle = "#f2c14e"; c.fill(); c.strokeStyle = INK; c.lineWidth = 1.8; c.stroke();
    ellipse(c, lp.x - 7, lp.y - 23, 5.5, 3.2, "rgba(247,227,161,0.95)");
  }
  // nameplate on the front edge
  const owner = d.owner === "player" ? s.playerName : d.employeeIndex === undefined ? "" : s.employeeNames[d.employeeIndex] ?? "";
  if (!owner) return;
  planeX(c, topY + 50.6, 32, () => {
    box(c, x + 58, 1, 52, 15, "#1d2a34", 3, "#62d7e8");
    label(c, owner.length > 10 ? `${owner.slice(0, 9)}…` : owner, x + 84, 9, 12, "#c9f2f8");
  });
}

/** A run of glass partition along x, split so people sort correctly around it. */
function glassRunX(out: Entity[], x0: number, x1: number, y: number, ht = 70, lift = 0, offset: Pt = { x: 0, y: 0 }) {
  for (let x = x0; x < x1; x += 62) {
    const w = Math.min(62, x1 - x);
    const gp = iso(x + w / 2 + offset.x, y + offset.y);
    out.push({
      y: x + w / 2 + y + offset.x + offset.y,
      lift, sx: gp.x, sy: gp.y - lift,
      draw: (c) => withIsoOffset(c, offset, () => {
        box3(c, x, y - 4, w, 8, 0, ht, { top: "rgba(170,225,240,0.55)", sw: "rgba(130,200,225,0.36)", se: "rgba(105,175,205,0.36)" });
        box3(c, x - 1, y - 6, w + 2, 12, ht, 5, "#46525c");
        box3(c, x - 1, y - 2, w + 2, 4, ht + 5, 2.4, "#62d7e8", false);
        box3(c, x - 2.5, y - 5, 5, 10, 0, ht, "#2c353d");
        planeX(c, y + 4.6, ht, () => {
          c.fillStyle = "rgba(255,255,255,0.38)";
          c.beginPath();
          c.moveTo(x + 10, ht - 4); c.lineTo(x + 26, 6); c.lineTo(x + 36, 6); c.lineTo(x + 20, ht - 4);
          c.closePath(); c.fill();
          c.fillStyle = "rgba(35,50,62,0.65)"; c.fillRect(x, ht * 0.52, w, 4);
        });
      }),
    });
  }
}

function glassRunY(out: Entity[], y0: number, y1: number, x: number, ht = 70, lift = 0, offset: Pt = { x: 0, y: 0 }) {
  for (let y = y0; y < y1; y += 62) {
    const h = Math.min(62, y1 - y);
    const gp = iso(x + offset.x, y + h / 2 + offset.y);
    out.push({
      y: x + y + h / 2 + offset.x + offset.y,
      lift, sx: gp.x, sy: gp.y - lift,
      draw: (c) => withIsoOffset(c, offset, () => {
        box3(c, x - 4, y, 8, h, 0, ht, { top: "rgba(170,225,240,0.55)", sw: "rgba(130,200,225,0.36)", se: "rgba(105,175,205,0.38)" });
        box3(c, x - 6, y - 1, 12, h + 2, ht, 5, "#46525c");
        box3(c, x - 2, y - 1, 4, h + 2, ht + 5, 2.4, "#62d7e8", false);
        box3(c, x - 5, y - 2.5, 10, 5, 0, ht, "#2c353d");
        planeY(c, x + 4.6, ht, y + h, () => {
          c.fillStyle = "rgba(255,255,255,0.34)";
          c.beginPath();
          c.moveTo(10, ht - 4); c.lineTo(26, 6); c.lineTo(36, 6); c.lineTo(20, ht - 4);
          c.closePath(); c.fill();
          c.fillStyle = "rgba(35,50,62,0.65)"; c.fillRect(0, ht * 0.52, h, 4);
        });
      }),
    });
  }
}

/** A glowing specimen tank, straight out of the reference lab. */
function specimenTank(c: Ctx, x: number, y: number, r: number, ht: number, glass: string, glow: string, t: number) {
  const q = iso(x, y);
  ellipse(c, q.x, q.y + 4, r + 9, (r + 9) / 2, glow);
  cyl(c, x, y, r + 3, 0, 8, "#46525c", "#5d6a73");
  cyl(c, x, y, r, 8, ht, glass, "rgba(210,250,235,0.85)");
  // the specimen: a stem with leaves, drifting bubbles
  const b = iso(x, y, 10);
  c.strokeStyle = "rgba(16,80,52,0.9)"; c.lineWidth = 3.4; c.lineCap = "round";
  c.beginPath();
  c.moveTo(b.x, b.y);
  c.quadraticCurveTo(b.x + 5, b.y - ht * 0.5, b.x - 2, b.y - ht * 0.92);
  c.stroke();
  for (let i = 0; i < 6; i++) {
    const ly = b.y - 8 - i * (ht * 0.14);
    const side = i % 2 ? 1 : -1;
    c.save();
    c.translate(b.x + side * r * 0.42, ly);
    c.rotate(side * 0.8);
    ellipse(c, 0, 0, r * 0.34, r * 0.16, i % 2 ? "rgba(24,130,78,0.95)" : "rgba(36,165,96,0.95)");
    c.restore();
  }
  c.fillStyle = "rgba(230,255,245,0.85)";
  for (let i = 0; i < 7; i++) {
    const rise = ((t * 9 + i * 23) % Math.max(10, ht - 8));
    ellipse(c, b.x - r * 0.55 + ((i * 31) % Math.max(6, r)), b.y - 4 - rise, 2.1, 2.1, "rgba(230,255,245,0.85)");
  }
  // glass highlight + metal cap with a status light
  c.fillStyle = "rgba(255,255,255,0.38)";
  c.fillRect(q.x - r * 0.62, q.y - 8 - ht + 5, 4.5, ht - 10);
  cyl(c, x, y, r + 2.5, 8 + ht, 9, "#39434c", "#525d66");
  const cap = iso(x, y, 17 + ht);
  ellipse(c, cap.x, cap.y - 3, 3.4, 3.4, Math.floor(t * 1.8 + x) % 2 ? "#5ce8a0" : "#1f6b48");
}

/**
 * An orange robot arm over its workbench. In v0.1 it only sways gently;
 * the standalone lab does not pretend a text task is running the arm.
 */
function robotArm(c: Ctx, x: number, y: number, t: number, working = false) {
  shadow3(c, x - 36, y - 18, 74, 38);
  box3(c, x - 34, y - 16, 70, 34, 0, 24, "#66717a");
  box3(c, x - 38, y - 20, 78, 42, 24, 5, { top: "#c7ced2", sw: "#8b959c", se: "#727d84" });
  planeFloor(c, 29.4, () => {
    c.strokeStyle = "rgba(70,82,90,0.55)"; c.lineWidth = 1.6;
    for (let i = 1; i < 4; i++) { c.beginPath(); c.moveTo(x - 38 + i * 19, y - 20); c.lineTo(x - 38 + i * 19, y + 22); c.stroke(); }
    box(c, x + 8, y - 6, 22, 16, "#39434c", 2);
    box(c, x + 12, y - 2, 14, 8, "#62d7e8", 1.5);
  });
  box3(c, x + 24, y + 8, 12, 10, 29, 9, "#e0654a");
  const sway = working ? Math.sin(t * 1.7) * 8 : Math.sin(t * 0.35) * 2.5;
  const bob = working ? Math.sin(t * 3.4 + 1.2) * 4 : 0;
  const base = iso(x - 16, y + 2, 29);
  cyl(c, x - 16, y + 2, 13, 29, 9, "#39434c", "#525d66");
  // status beacon on the bench corner: green and pulsing only on a real job
  const mast = iso(x - 32, y - 12, 29);
  c.strokeStyle = "#2c353d"; c.lineWidth = 3; c.lineCap = "round";
  c.beginPath(); c.moveTo(mast.x, mast.y); c.lineTo(mast.x, mast.y - 22); c.stroke();
  if (working) ellipse(c, mast.x, mast.y - 26, 9 + Math.sin(t * 5) * 2, 9 + Math.sin(t * 5) * 2, "rgba(92,232,160,0.28)");
  ellipse(c, mast.x, mast.y - 26, 4.6, 4.6, working ? "#5ce8a0" : "#33505a");
  const j1 = { x: base.x + 4, y: base.y - 48 };
  const j2 = { x: base.x + 40 + sway, y: base.y - 64 + bob * 0.5 };
  const tip = { x: base.x + 52 + sway, y: base.y - 34 + bob };
  c.lineCap = "round"; c.lineJoin = "round";
  for (const [col, w] of [["#21282f", 15], ["#e8762e", 10.5]] as const) {
    c.strokeStyle = col; c.lineWidth = w;
    c.beginPath();
    c.moveTo(base.x, base.y - 6); c.lineTo(j1.x, j1.y); c.lineTo(j2.x, j2.y); c.lineTo(tip.x, tip.y);
    c.stroke();
  }
  c.strokeStyle = "rgba(255,200,150,0.8)"; c.lineWidth = 3;
  c.beginPath(); c.moveTo(base.x - 2, base.y - 10); c.lineTo(j1.x - 2, j1.y + 2); c.lineTo(j2.x - 2, j2.y + 2); c.stroke();
  for (const j of [j1, j2]) {
    ellipse(c, j.x, j.y, 8.5, 8.5, "#39434c");
    ellipse(c, j.x, j.y, 4, 4, "#c7ced2");
  }
  // claw
  c.strokeStyle = "#21282f"; c.lineWidth = 4.4;
  c.beginPath();
  c.moveTo(tip.x, tip.y); c.lineTo(tip.x - 8, tip.y + 13);
  c.moveTo(tip.x, tip.y); c.lineTo(tip.x + 9, tip.y + 12);
  c.stroke();
  ellipse(c, tip.x, tip.y + 15, 5, 5, "#62d7e8");
}

/**
 * The lab's freestanding status monitor, between the two back arms. It
 * stays on SIAP in v0.1 rather than inventing lab progress.
 */
function labMonitor(c: Ctx, t: number, working: boolean) {
  shadow3(c, 182, 592, 64, 14);
  box3(c, 190, 596, 6, 6, 0, 38, "#2c353d");
  box3(c, 232, 596, 6, 6, 0, 38, "#2c353d");
  box3(c, 186, 592, 56, 12, 0, 4, "#39434c");
  box3(c, 178, 594, 72, 6, 36, 50, "#141a20");
  planeX(c, 600.6, 86, () => {
    box(c, 182, 4, 64, 42, "#0d1b22", 2, working ? "rgba(92,232,160,0.75)" : "rgba(98,215,232,0.5)");
    label(c, "LAB ROBOTIK", 214, 11.5, 7.5, "#7deaf5");
    ellipse(c, 189, 24, 3.2, 3.2, working ? (Math.floor(t * 2.4) % 2 ? "#5ce8a0" : "#2e9a68") : "#33505a");
    label(c, working ? "DIKERJAKAN" : "SIAP", 217, 24.5, 9, working ? "#5ce8a0" : "#a5f0f8");
    box(c, 188, 34, 52, 5, "rgba(255,255,255,0.12)", 2.5);
    if (working) {
      const scan = (t * 0.35) % 1;
      const at = 188 + Math.abs(scan * 2 - 1) * 34;
      box(c, at, 34, 18, 5, "#5ce8a0", 2.5);
    } else {
      box(c, 188, 34, 10, 5, "rgba(125,234,245,0.45)", 2.5);
    }
  });
}

/** A server rack against the studio's west wall, LEDs blinking. */
function serverRack(c: Ctx, x: number, y: number, h: number, t: number, seed: number) {
  shadow3(c, x, y, 38, h);
  box3(c, x, y, 38, h, 0, 96, { top: "#39434c", sw: "#232b33", se: "#1b222a" });
  planeY(c, x + 38.6, 96, y + h, () => {
    for (let r = 0; r < 8; r++) {
      const v = 6 + r * 11.2;
      box(c, 4, v, h - 8, 9, r % 2 ? "#2c3640" : "#333f4a", 1.5, "rgba(10,14,18,0.8)");
      c.fillStyle = "#141a20";
      for (let i = 0; i < 5; i++) c.fillRect(8 + i * 5, v + 2.4, 3, 4.4);
      for (let i = 0; i < 4; i++) {
        const on = Math.floor(t * 2.2 + r * 3 + i * 7 + seed) % 4 !== 0;
        ellipse(c, h - 22 + i * 5.4, v + 4.6, 1.9, 1.9, on ? (i === 3 ? "#f2c14e" : "#5ce8a0") : "#1d3a30");
      }
    }
    c.fillStyle = "rgba(98,215,232,0.85)";
    c.fillRect(4, 2, h - 8, 2.6);
  });
}

/** A prism over a world footprint — curved consoles and the reception desk. */
function prism(c: Ctx, pts: Pt[], z: number, ht: number, top: string, side: string) {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i] as Pt;
    const b = pts[(i + 1) % n] as Pt;
    poly(c, [iso(a.x, a.y, z), iso(b.x, b.y, z), iso(b.x, b.y, z + ht), iso(a.x, a.y, z + ht)], side, EDGE);
  }
  poly(c, pts.map((p) => iso(p.x, p.y, z + ht)), top, EDGE);
}

/** Footprint of an annular sector, angles in degrees (90 = south). */
function arcPts(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): Pt[] {
  const pts: Pt[] = [];
  const steps = 10;
  for (let i = 0; i <= steps; i++) {
    const a = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180;
    pts.push({ x: cx + Math.cos(a) * r1, y: cy + Math.sin(a) * r1 });
  }
  for (let i = steps; i >= 0; i--) {
    const a = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180;
    pts.push({ x: cx + Math.cos(a) * r0, y: cy + Math.sin(a) * r0 });
  }
  return pts;
}

/** One vertical panel between two floor points, drawn in local coordinates. */
function panel(c: Ctx, x1: number, y1: number, x2: number, y2: number, z: number, h: number, draw: (w: number) => void) {
  const p1 = iso(x1, y1, z + h);
  const p2 = iso(x2, y2, z + h);
  const len = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
  c.save();
  c.transform((p2.x - p1.x) / len, (p2.y - p1.y) / len, 0, 1, p1.x, p1.y);
  draw(len);
  c.restore();
}

/**
 * The curved monitor wall of a control room, screens in two rows. Each
 * panel is returned separately because the arc crosses several isometric
 * depth bands: anchoring the whole wall at its back made the nearer east
 * panels paint before the room's glass partition, so they looked as if
 * they were behind — or poking through — that wall.
 */
function curvedVideoWall(
  cx: number,
  cy: number,
  r: number,
  a0: number,
  a1: number,
  ht: number,
): Array<{ x: number; y: number; draw: (c: Ctx) => void }> {
  const segs = 7;
  const kinds = ["data", "chart", "audio", "timeline"];
  const out: Array<{ x: number; y: number; draw: (c: Ctx) => void }> = [];
  for (let i = 0; i < segs; i++) {
    const t0 = ((a0 + ((a1 - a0) * i) / segs) * Math.PI) / 180;
    const t1 = ((a0 + ((a1 - a0) * (i + 1)) / segs) * Math.PI) / 180;
    const mid = (t0 + t1) / 2;
    const x1 = cx + Math.cos(t0) * r;
    const y1 = cy + Math.sin(t0) * r;
    const x2 = cx + Math.cos(t1) * r;
    const y2 = cy + Math.sin(t1) * r;
    out.push({
      x: cx + Math.cos(mid) * r,
      y: cy + Math.sin(mid) * r,
      draw: (c) =>
        panel(c, x1, y1, x2, y2, 0, ht, (w) => {
          box(c, -1, 0, w + 2, ht, "#1b222a", 2, "rgba(10,14,18,0.8)");
          c.fillStyle = "#62d7e8"; c.fillRect(0, 0, w, 3);
          for (let row = 0; row < 2; row++) {
            const sy = 8 + row * ((ht - 22) / 2);
            box(c, 3, sy - 3, w - 6, (ht - 22) / 2 - 2, "#10161c", 2.5, "rgba(98,215,232,0.5)");
            screenArt(c, 6 + i * 0.7, sy, w - 12, (ht - 22) / 2 - 8, kinds[(i + row * 2) % 4] as string, 0);
          }
          c.fillStyle = "rgba(98,215,232,0.9)"; c.fillRect(0, ht - 7, w, 3);
        }),
    });
  }
  return out;
}

/** A curved console with glowing screens along it. */
function curvedConsole(c: Ctx, cx: number, cy: number, r0: number, r1: number, a0: number, a1: number) {
  prism(c, arcPts(cx, cy, r0, r1, a0, a1), 0, 28, "#3d454f", "#23282f");
  prism(c, arcPts(cx, cy, r0 - 3, r1 + 3, a0, a1), 28, 5, "#525d66", "#2b313a");
  const kinds = ["data", "timeline", "chart", "audio", "data"];
  for (let i = 0; i < 5; i++) {
    const a = ((a0 + 14 + ((a1 - a0 - 28) * i) / 4) * Math.PI) / 180;
    const mx = cx + Math.cos(a) * (r1 - 8);
    const my = cy + Math.sin(a) * (r1 - 8);
    const tx = -Math.sin(a);
    const ty = Math.cos(a);
    panel(c, mx - tx * 24, my - ty * 24, mx + tx * 24, my + ty * 24, 36, 30, (w) => {
      box(c, -2, -3, w + 4, 36, "#141a20", 2.5, "rgba(98,215,232,0.45)");
      screenArt(c, 2 + i * 0.9, 1, w - 4, 28, kinds[i] as string, 0);
    });
  }
}

function stairsX(c: Ctx, x0: number, y: number, w: number, d: number, lift: number, upWest: boolean) {
  const steps = 6;
  for (let i = 0; i < steps; i++) {
    const ht = upWest ? lift - (lift / steps) * i : (lift / steps) * (i + 1);
    box3(c, x0 + (w / steps) * i, y, w / steps + 1, d, 0, ht, { top: "#a7b1b7", sw: "#66717a", se: "#525d66" });
  }
  for (const ry of [y - 4, y + d + 1]) {
    box3(c, x0, ry, w, 3, lift + 18, 3, "#62d7e8", false);
    box3(c, x0 + 2, ry, 4, 4, 0, lift + 18, "#2c353d");
    box3(c, x0 + w - 6, ry, 4, 4, 0, lift + 18, "#2c353d");
  }
}

function stairsY(c: Ctx, x: number, y0: number, w: number, d: number, lift: number, upNorth: boolean) {
  const steps = 6;
  for (let i = 0; i < steps; i++) {
    const ht = upNorth ? lift - (lift / steps) * i : (lift / steps) * (i + 1);
    box3(c, x, y0 + (d / steps) * i, w, d / steps + 1, 0, ht, { top: "#a7b1b7", sw: "#66717a", se: "#525d66" });
  }
  for (const rx of [x - 4, x + w + 1]) {
    box3(c, rx, y0, 3, d, lift + 18, 3, "#62d7e8", false);
    box3(c, rx, y0 + 2, 4, 4, 0, lift + 18, "#2c353d");
    box3(c, rx, y0 + d - 6, 4, 4, 0, lift + 18, "#2c353d");
  }
}

function furniture(initial: Ctx, s: Scene): Entity[] {
  // Every closure below paints into `c`; an entity rebinds it to whatever
  // context it is asked to draw into (the screen, or its baked sprite).
  let c = initial;
  const out: Entity[] = [];
  let liftNow = 0;
  let offsetNow: Pt = { x: 0, y: 0 };
  const at = (x: number, y: number, draw: () => void, bias = 0, dyn = false) => {
    const lift = liftNow;
    const offset = offsetNow;
    const q = iso(x + offset.x, y + offset.y);
    out.push({
      y: x + y + offset.x + offset.y + bias, lift, sx: q.x, sy: q.y - lift, dyn,
      draw: (target) => { c = target; withIsoOffset(c, offset, draw); },
    });
  };
  const t = s.t;
  const plantAt = (x: number, y: number, scale = 1) =>
    at(x, y, () => { const p = iso(x, y); plant(c, p.x, p.y, scale, t); });
  const sign = (text: string, x: number, y: number, z = 92) =>
    at(x, y, () => { const p = iso(x, y, z); roomSign(c, text, p.x, p.y); }, 2);

  const sofa = (x: number, y: number, w: number, col: string, cushion: string) => {
    shadow3(c, x, y, w, 58);
    box3(c, x, y, w, 15, 0, 48, col);
    planeX(c, y + 15.6, 48, () => {
      const n = Math.max(2, Math.round(w / 62));
      for (let i = 0; i < n; i++) box(c, x + 9 + i * ((w - 18) / n), 6, (w - 18) / n - 6, 30, cushion, 10);
    });
    box3(c, x + 6, y + 13, w - 12, 42, 0, 19, shade(col, -10));
    planeFloor(c, 19.4, () => {
      const n = Math.max(2, Math.round(w / 62));
      for (let i = 0; i < n; i++) box(c, x + 11 + i * ((w - 22) / n), y + 17, (w - 22) / n - 6, 34, cushion, 8);
    });
    box3(c, x - 4, y + 6, 17, 52, 0, 33, shade(col, -14));
    box3(c, x + w - 13, y + 6, 17, 52, 0, 33, shade(col, -14));
  };

  const meetingTable = (x: number, y: number, w: number, h: number) => {
    shadow3(c, x, y, w, h);
    box3(c, x + 16, y + 14, 14, h - 28, 0, 26, "#6e4f30");
    box3(c, x + w - 30, y + 14, 14, h - 28, 0, 26, "#6e4f30");
    box3(c, x - 4, y - 4, w + 8, h + 8, 26, 7, { top: "#bd8f60", sw: "#966f42", se: "#825e36" });
    planeFloor(c, 33.4, () => {
      c.strokeStyle = "rgba(130,90,52,0.5)"; c.lineWidth = 1.8;
      for (let i = 1; i < 4; i++) { c.beginPath(); c.moveTo(x + 8, y + (h / 4) * i); c.lineTo(x + w - 8, y + (h / 4) * i); c.stroke(); }
      box(c, x + w / 2 - 22, y + h / 2 - 10, 44, 20, "#38635e", 6);
    });
    isoLaptop(c, x + 44, y + 24, "chart", 0, 33);
    isoLaptop(c, x + w - 44, y + 24, "text", 0, 33);
    papers(c, x + w / 2, y + h - 18, 33.6, -0.2);
    papers(c, x + 36, y + h - 16, 33.6, 0.3);
    const m1 = iso(x + 80, y + 18, 33); mug(c, m1.x, m1.y, "#e0654a");
    const m2 = iso(x + w - 24, y + h - 20, 33); mug(c, m2.x, m2.y, "#1f8a80");
    const pp = iso(x + w / 2, y + h / 2, 33); plant(c, pp.x, pp.y, 0.4, t);
  };

  // --- every desk row, on whatever level it stands
  for (const d of [...DESKS, ...DECOR_DESKS]) {
    liftNow = elevationAt(d.x + 60, d.y + 30);
    const seat = deskSeat(d);
    at(seat.x, seat.y, () => isoChair(c, seat.x, seat.y + 2, "#2c333a"), -16);
    at(d.x + DESK_W / 2, d.y + 40, () => drawDesk(c, d, s));
  }

  // ============================================================ back wing
  liftNow = BACK_LIFT;

  // glass meeting at the top corner
  for (const cx of [536, 592, 648]) at(cx, 112, () => isoChair(c, cx, 112, "#2c333a"), -16);
  at(592, 196, () => meetingTable(500, 128, 184, 84));
  for (const cx of [536, 592, 648]) at(cx, 238, () => isoChair(c, cx, 238, "#2c333a", "north"), 6);
  at(462, 70, () => {
    box3(c, 432, 44, 64, 30, 0, 30, "#6e4f30"); // credenza
    const pp = iso(464, 58, 30); plant(c, pp.x, pp.y, 0.5, t);
  });
  plantAt(700, 256, 0.95);
  sign("RUANG MEETING", 580, 288);

  // creative corner: coffee counter, fridge, cafe table, orange sofa
  at(865, 84, () => {
    shadow3(c, 760, 44, 210, 50);
    box3(c, 760, 44, 210, 50, 0, 36, "#66717a");
    box3(c, 757, 41, 216, 56, 36, 5, { top: "#e6ebec", sw: "#b6bfc2", se: "#9aa4a8" });
    planeX(c, 94.6, 36, () => {
      for (let x = 768; x + 40 < 970; x += 52) {
        box(c, x, 5, 44, 27, "#525d66", 3, "rgba(0,0,0,0.35)");
        box(c, x + 17, 9, 10, 4, "#62d7e8", 2);
      }
    });
    box3(c, 812, 48, 56, 38, 41, 52, "#2b2f36"); // the coffee machine
    planeX(c, 86.6, 93, () => {
      box(c, 819, 6, 42, 17, "#1c2027", 4);
      ellipse(c, 830, 14.5, 4, 4, "#7dd8a8");
      ellipse(c, 843, 14.5, 4, 4, "#f2c14e");
      box(c, 850, 10, 9, 9, "#1f8a80", 2);
      box(c, 832, 26, 17, 9, "#454b54", 2.5);
    });
    const kp = iso(840, 66, 106);
    roomSign(c, "☕ KOPI", kp.x, kp.y);
    const mp = iso(840, 90, 41); mug(c, mp.x, mp.y, "#f4ede1");
    const fp = iso(930, 70, 41);
    ellipse(c, fp.x, fp.y - 2, 18, 7, "#3e6b8f");
    ellipse(c, fp.x - 9, fp.y - 8, 6.5, 6.5, "#e0654a");
    ellipse(c, fp.x + 2, fp.y - 10, 6.5, 6.5, "#f2c14e");
    ellipse(c, fp.x + 11, fp.y - 7, 6, 6, "#7fae5a");
    box3(c, 772, 56, 30, 20, 41, 15, "#b9c4c9"); // toaster
    box3(c, 778, 62, 8, 4, 56, 9, "#e3bf92");
    box3(c, 789, 62, 8, 4, 56, 12, "#d9b183");
  });
  at(1022, 84, () => {
    shadow3(c, 996, 44, 52, 56);
    box3(c, 996, 44, 52, 56, 0, 98, "#d7dee2");
    planeX(c, 100.6, 98, () => {
      c.fillStyle = "#aeb9bf"; c.fillRect(996, 33, 52, 4.5);
      box(c, 1002, 8, 5, 19, "#7d8a92", 2.5);
      box(c, 1002, 43, 5, 25, "#7d8a92", 2.5);
      const mags = ["#e0654a", "#f2c14e", "#1f8a80", "#c97b84"];
      mags.forEach((col, i) => ellipse(c, 1020 + (i % 2) * 14, 14 + Math.floor(i / 2) * 40, 4, 4, col));
      c.save(); c.translate(1027, 68); c.rotate(-0.08);
      box(c, -11, -13, 22, 26, "#f7d95c", 1.5);
      c.fillStyle = "#8a6a2a"; for (let i = 0; i < 4; i++) c.fillRect(-8, -7 + i * 5.5, 16 - (i % 2) * 5, 2.4);
      c.restore();
    });
  });
  at(812, 210, () => {
    for (const [sx, sy] of [[762, 208], [862, 208], [812, 166], [812, 252]] as const) {
      cyl(c, sx, sy, 7, 0, 17, "#5a4632");
      cyl(c, sx, sy, 15, 17, 6, "#c2543a");
    }
    const p = iso(812, 208);
    ellipse(c, p.x + 5, p.y + 5, 42, 19, "rgba(43,28,16,0.18)");
    cyl(c, 812, 208, 8, 0, 28, "#5a4632");
    cyl(c, 812, 208, 42, 28, 5, "#b98d5c", "#e3bf92");
    const mp = iso(832, 202, 33); mug(c, mp.x, mp.y, "#1f8a80");
    const pl = iso(806, 194, 33); plant(c, pl.x, pl.y, 0.32, t);
  }, -8);
  at(976, 232, () => sofa(912, 196, 128, "#d96a3a", "#e87c4a"));
  at(784, 140, () => {
    // drawing tablet on a stand
    box3(c, 776, 128, 8, 8, 0, 26, "#39434c");
    box3(c, 752, 118, 64, 8, 24, 42, "#23272e");
    planeX(c, 126.6, 66, () => screenArt(c, 757, 5, 54, 34, "art", 0));
  });
  plantAt(766, 272, 0.9);
  sign("KREATIF", 896, 288);

  // Back control room: curved monitor wall and console. The arc ends at
  // x 1069/1268, inside the glass partitions at x 1056/1280; the wider
  // arc it replaces crossed both of them.
  for (const segment of curvedVideoWall(1168, 238, 120, 214, 326, 96)) {
    at(segment.x, segment.y, () => segment.draw(c));
  }
  at(1168, 186, () => curvedConsole(c, 1168, 238, 58, 92, 202, 338));
  for (const [cx, cy] of [[1112, 232], [1168, 244], [1224, 232]] as const) {
    at(cx, cy, () => isoChair(c, cx, cy, "#23272e", "north"), 4);
  }
  sign("KONTROL", 1155, 288);

  // server room: six racks in three rows, cable trays overhead
  for (const [rx, ry, seed] of [[1312, 56, 3], [1312, 144, 17], [1408, 56, 29], [1408, 144, 41], [1504, 56, 53], [1504, 144, 67]] as const) {
    at(rx + 19, ry + 36, () => serverRack(c, rx, ry, 72, t, seed), 0, true);
  }
  at(1424, 252, () => {
    box3(c, 1436, 236, 92, 34, 0, 30, "#39434c"); // workbench with a spare unit
    box3(c, 1452, 244, 44, 20, 30, 12, "#23272e");
    planeX(c, 264.6, 42, () => {
      for (let i = 0; i < 4; i++) ellipse(c, 1462 + i * 9, 6, 2.2, 2.2, i % 3 ? "#5ce8a0" : "#f2c14e");
    });
  });
  sign("SERVER", 1370, 320);

  // lab: green specimen tanks, benches, flasks and microscopes
  at(335, 372, () => {
    specimenTank(c, 292, 370, 15, 62, "rgba(64,205,140,0.62)", "rgba(70,230,150,0.20)", t);
    specimenTank(c, 336, 376, 16, 72, "rgba(52,195,128,0.66)", "rgba(70,230,150,0.22)", t + 2);
    specimenTank(c, 380, 370, 15, 58, "rgba(64,205,140,0.62)", "rgba(70,230,150,0.20)", t + 4);
  }, 0, true);
  const labBench = (x: number, y: number, w: number, h: number) => {
    shadow3(c, x, y, w, h);
    box3(c, x + 4, y + 4, w - 8, h - 8, 0, 28, "#8fa5ab");
    box3(c, x - 3, y - 3, w + 6, h + 6, 28, 5, { top: "#e8f0ee", sw: "#b6c4c2", se: "#9aacae" });
    planeX(c, y + h - 3.4, 28, () => {
      for (let gx = x + 10; gx + 34 < x + w; gx += 46) {
        box(c, gx, 5, 38, 19, "#7d939a", 3, "rgba(30,50,55,0.4)");
        box(c, gx + 14, 9, 10, 4, "#2fd4c4", 2);
      }
    });
    // flasks in a row
    const cols = ["#3ec98a", "#62d7e8", "#c97bdb", "#f2c14e", "#3ec98a"];
    cols.forEach((col, i) => {
      const fx = x + 24 + i * ((w - 60) / 4);
      const p = iso(fx, y + 14, 33);
      c.beginPath();
      c.moveTo(p.x - 7, p.y); c.lineTo(p.x - 2.5, p.y - 13); c.lineTo(p.x - 2.5, p.y - 19);
      c.lineTo(p.x + 2.5, p.y - 19); c.lineTo(p.x + 2.5, p.y - 13); c.lineTo(p.x + 7, p.y);
      c.closePath();
      c.fillStyle = col; c.fill();
      c.strokeStyle = "rgba(25,45,50,0.7)"; c.lineWidth = 1.6; c.stroke();
    });
    // a microscope
    const mp = iso(x + w - 26, y + h - 12, 33);
    c.strokeStyle = "#2c353d"; c.lineWidth = 4; c.lineCap = "round";
    c.beginPath(); c.moveTo(mp.x - 9, mp.y); c.lineTo(mp.x + 10, mp.y); c.moveTo(mp.x + 6, mp.y); c.lineTo(mp.x + 2, mp.y - 20); c.stroke();
    c.save(); c.translate(mp.x - 2, mp.y - 22); c.rotate(0.6);
    box(c, -4, -13, 8, 24, "#39434c", 3, INK);
    c.restore();
    box(c, mp.x - 13, mp.y - 9, 20, 4, "#39434c", 2);
  };
  at(122, 372, () => labBench(44, 340, 156, 46));
  at(230, 488, () => labBench(136, 448, 188, 56));
  at(140, 546, () => labBench(56, 520, 168, 38));
  at(360, 540, () => {
    cyl(c, 348, 532, 15, 0, 44, "#b9c8cc", "#d5e2e2"); // gas bottles
    cyl(c, 378, 538, 13, 0, 38, "#7fa8b5", "#a9c6d2");
    const p = iso(348, 532, 44);
    box(c, p.x - 4, p.y - 9, 8, 9, "#39434c", 2, INK);
  });
  sign("LAB", 416, 456);
  sign("AREA KERJA", 416, 216);
  plantAt(384, 292, 0.85);

  // ============================================================ robotics
  liftNow = ROBOT_LIFT;
  at(214, 600, () => labMonitor(c, t, s.labWorking), 0, true);
  at(132, 662, () => robotArm(c, 132, 652, t, s.labWorking), 0, true);
  at(292, 650, () => robotArm(c, 292, 640, t + 2.4, s.labWorking), 0, true);
  at(300, 810, () => robotArm(c, 300, 800, t + 4.8, s.labWorking), 0, true);
  at(73, 618, () => {
    box3(c, 44, 588, 58, 40, 0, 62, "#5d6e78"); // CNC machine with a glowing window
    planeX(c, 628.6, 62, () => {
      box(c, 52, 8, 42, 30, "#17303a", 3, "#62d7e8");
      c.fillStyle = "rgba(125,234,245,0.75)"; c.fillRect(58, 14, 30, 4); c.fillRect(58, 24, 20, 4);
      ellipse(c, 90, 48, 3.4, 3.4, "#5ce8a0");
      ellipse(c, 79, 48, 3.4, 3.4, "#e0654a");
    });
  });
  at(100, 746, () => {
    shadow3(c, 44, 716, 112, 40);
    box3(c, 48, 720, 10, 32, 0, 26, "#39434c");
    box3(c, 142, 720, 10, 32, 0, 26, "#39434c");
    box3(c, 41, 713, 118, 46, 26, 6, { top: "#c7ced2", sw: "#8b959c", se: "#727d84" });
    box3(c, 62, 726, 34, 20, 32, 14, "#e8762e"); // a half-built robot torso
    box3(c, 70, 730, 18, 12, 46, 14, "#39434c");
    planeX(c, 742.6, 60, () => {
      ellipse(c, 74, 7, 3, 3, "#7deaf5");
      ellipse(c, 84, 7, 3, 3, "#7deaf5");
    });
    papers(c, 128, 736, 32.6, 0.2);
  });
  at(370, 626, () => {
    box3(c, 340, 592, 60, 46, 0, 34, "#8a6a44");
    box3(c, 350, 600, 44, 34, 34, 26, "#9a7a50");
    planeX(c, 638.6, 34, () => {
      c.strokeStyle = "rgba(70,50,28,0.8)"; c.lineWidth = 3;
      c.beginPath(); c.moveTo(344, 4); c.lineTo(396, 30); c.moveTo(396, 4); c.lineTo(344, 30); c.stroke();
    });
  });
  at(372, 880, () => {
    box3(c, 336, 856, 68, 40, 0, 30, "#66717a"); // spare parts shelf
    box3(c, 336, 856, 68, 10, 30, 34, "#525d66");
    for (let i = 0; i < 4; i++) box3(c, 342 + i * 16, 872, 12, 14, 30, 12, ["#e8762e", "#2fd4c4", "#f2c14e", "#e0654a"][i] as string);
  });
  sign("ROBOTIK", 416, 760);

  // ============================================================ atrium
  liftNow = 0;
  at(550, 392, () => {
    specimenTank(c, 522, 378, 17, 68, "rgba(70,200,225,0.60)", "rgba(90,220,245,0.22)", t + 1);
    specimenTank(c, 580, 384, 18, 78, "rgba(60,190,220,0.64)", "rgba(90,220,245,0.24)", t + 3);
  }, 0, true);
  at(788, 478, () => {
    // curved reception desk with a cyan light strip and the office name
    const q = iso(788, 462);
    ellipse(c, q.x + 6, q.y + 16, 96, 30, "rgba(43,28,16,0.18)");
    prism(c, arcPts(788, 408, 50, 82, 12, 168), 0, 34, "#46525c", "#2e3740");
    prism(c, arcPts(788, 408, 46, 87, 12, 168), 34, 5, "#d7dee2", "#8b959c");
    panel(c, 738, 478, 838, 478, 6, 24, (w) => {
      c.fillStyle = "rgba(98,215,232,0.30)"; c.fillRect(6, 2, w - 12, 9);
      box(c, 6, 4.5, w - 12, 4, "#7deaf5", 2);
      const name = s.officeName.length > 18 ? `${s.officeName.slice(0, 17)}…` : s.officeName;
      label(c, name.toUpperCase(), w / 2, 19, 11, "#c9f2f8");
    });
    isoMonitor(c, 766, 446, 42, "data", 0, 39, 28);
    papers(c, 838, 462, 39.6, 0.2);
    const rp = iso(724, 462, 39); plant(c, rp.x, rp.y, 0.34, t);
  }, -4);
  // the screen wall behind reception, like the reference atrium
  at(788, 392, () => {
    box3(c, 712, 384, 152, 10, 0, 84, { top: "#39434c", sw: "#232b33", se: "#1b222a" });
    box3(c, 710, 382, 156, 14, 84, 5, "#46525c");
    planeX(c, 394.6, 84, () => {
      box(c, 722, 8, 62, 52, "#10161c", 3, "rgba(98,215,232,0.5)");
      screenArt(c, 726, 12, 54, 44, "data", 0);
      box(c, 792, 8, 62, 52, "#10161c", 3, "rgba(98,215,232,0.5)");
      screenArt(c, 796, 12, 54, 44, "chart", 0);
      c.fillStyle = "rgba(98,215,232,0.9)"; c.fillRect(712, 74, 152, 3);
    });
  }, -24);
  plantAt(688, 420, 1);
  plantAt(892, 430, 1);
  at(544, 682, () => {
    // notes board between the desk rows
    shadow3(c, 452, 668, 184, 16);
    box3(c, 466, 670, 7, 7, 0, 22, "#5a4632");
    box3(c, 616, 670, 7, 7, 0, 22, "#5a4632");
    box3(c, 448, 666, 192, 9, 18, 80, "#2c353d");
    planeX(c, 675.6, 98, () => {
      box(c, 455, 6, 178, 68, "#333f4a", 3, "rgba(98,215,232,0.55)");
      const shown = s.notes.slice(-12);
      if (shown.length === 0) {
        label(c, "masih kosong — tempel ide!", 544, 42, 13.5, "#a9c6d2", "center", 600);
        for (const [px, py, col] of [[482, 18, "#e0654a"], [606, 18, "#1f8a80"], [544, 64, "#f2c14e"]] as const) {
          ellipse(c, px, py, 4.2, 4.2, col);
        }
      } else {
        shown.forEach((note, i) => {
          const nx = 465 + (i % 6) * 29;
          const ny = 12 + Math.floor(i / 6) * 32;
          c.save();
          c.translate(nx + 13, ny + 13);
          c.rotate(((i * 37) % 9 - 4) * 0.03);
          box(c, -13, -13, 26, 26, NOTE_HEX[note.color] ?? "#f7d95c", 1.5);
          c.fillStyle = "rgba(0,0,0,0.14)"; c.fillRect(-13, 9, 26, 4);
          c.fillStyle = "rgba(43,33,25,0.65)";
          const lines = Math.min(4, 1 + Math.floor(note.text.length / 14));
          for (let l = 0; l < lines; l++) c.fillRect(-9.5, -6 + l * 5, 19 - ((i + l) % 3) * 4, 2.2);
          ellipse(c, 0, -12, 3.4, 3.4, i % 2 ? "#e0654a" : "#1f8a80");
          c.restore();
        });
      }
    });
    const sp = iso(544, 672, 106);
    roomSign(c, "PAPAN CATATAN", sp.x, sp.y);
  }, 0, true);
  at(899, 366, () => {
    shadow3(c, 880, 336, 38, 38);
    box3(c, 882, 338, 34, 34, 0, 48, "#d7dee2");
    planeX(c, 372.6, 48, () => {
      box(c, 890, 18, 18, 18, "#2b2f36", 3);
      ellipse(c, 895, 12, 3.6, 3.6, "#3e6b8f"); ellipse(c, 905, 12, 3.6, 3.6, "#e0654a");
    });
    cyl(c, 899, 355, 14, 48, 30, "rgba(120,185,220,0.9)", "rgba(170,220,240,0.95)");
    cyl(c, 899, 355, 6, 78, 6, "#3e6b8f");
  });
  at(929, 596, () => {
    shadow3(c, 894, 558, 70, 48);
    box3(c, 900, 564, 58, 40, 0, 22, "#5d6e68");
    box3(c, 894, 558, 70, 50, 22, 20, "#3a4048");
    box3(c, 900, 562, 58, 42, 42, 12, "#d7dee2");
    planeX(c, 608.6, 42, () => {
      box(c, 909, 6, 42, 6, "#1c2027", 3);
      box(c, 915, 11, 30, 13, "#f7f3ea", 1.5);
      ellipse(c, 955, -6, 3.6, 3.6, "#f2c14e");
    });
  });
  plantAt(462, 478, 1.05);
  plantAt(952, 690, 1);
  plantAt(448, 900, 1.1);
  plantAt(1006, 892, 1);

  // ============================================================ purple studio
  liftNow = STUDIO_LIFT;
  at(1006, 560, () => {
    // poster wall inside the west glass
    box3(c, 998, 472, 8, 190, 0, 88, { top: "#5a3f8a", sw: "#4a3374", se: "#65479b" });
    planeY(c, 1006.6, 88, 662, () => {
      box(c, 14, 12, 74, 52, "#241a3e", 3, "rgba(15,10,30,0.8)");
      screenArt(c, 19, 17, 64, 34, "art", 0);
      label(c, "SATU VIDEO BAGUS", 51, 58, 8.5, "#e6d5ff");
      box(c, 100, 14, 46, 40, "#241a3e", 3);
      screenArt(c, 104, 18, 38, 32, "art", 0);
      for (const [u, v, col] of [[156, 14, "#f7d95c"], [172, 26, "#f4a9bc"], [158, 44, "#7deaf5"]] as const) {
        box(c, u, v, 17, 17, col, 1.5, "rgba(30,20,50,0.6)");
      }
      box(c, 30, 70, 70, 15, "#141a20", 6, "#e0654a");
      label(c, "● ON AIR", 65, 78, 11.5, "#ff8a6b");
    });
  }, -20);
  const tabletDesk = (x: number, y: number) => {
    shadow3(c, x, y, 66, 42);
    box3(c, x + 4, y + 4, 8, 34, 0, 26, "#39434c");
    box3(c, x + 54, y + 4, 8, 34, 0, 26, "#39434c");
    box3(c, x - 2, y - 2, 70, 46, 26, 5, { top: "#d9c5a8", sw: "#b49a7c", se: "#9a8268" });
    box3(c, x + 6, y + 2, 54, 7, 31, 36, "#23272e");
    planeX(c, y + 9.6, 67, () => screenArt(c, x + 10, 4, 46, 29, "art", 0));
    const mp = iso(x + 56, y + 34, 31); mug(c, mp.x, mp.y, "#c97bdb");
  };
  at(1041, 520, () => tabletDesk(1008, 488));
  at(1185, 520, () => tabletDesk(1152, 488));
  for (const [bx, by, col] of [[1052, 572, "#2a9d8f"], [1128, 566, "#f2c14e"]] as const) {
    at(bx, by, () => {
      const p = iso(bx, by);
      ellipse(c, p.x + 4, p.y + 5, 30, 12, "rgba(43,28,16,0.2)");
      ellipse(c, p.x, p.y - 10, 30, 20, col);
      c.beginPath(); c.ellipse(p.x, p.y - 10, 30, 20, 0, 0, Math.PI * 2); c.strokeStyle = EDGE; c.lineWidth = 1.8; c.stroke();
      ellipse(c, p.x, p.y - 17, 17, 9, shade(col, -24));
    }, -10);
  }
  at(1210, 572, () => {
    // mic stand + pop filter
    const p = iso(1210, 568);
    ellipse(c, p.x, p.y + 4, 20, 7, "rgba(0,0,0,0.3)");
    c.strokeStyle = "#161a24"; c.lineWidth = 4.4; c.lineCap = "round";
    c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x, p.y - 74); c.stroke();
    c.beginPath();
    c.moveTo(p.x, p.y); c.lineTo(p.x - 22, p.y + 10);
    c.moveTo(p.x, p.y); c.lineTo(p.x + 22, p.y + 10);
    c.moveTo(p.x, p.y); c.lineTo(p.x, p.y + 13);
    c.stroke();
    box(c, p.x - 8.5, p.y - 108, 17, 36, "#2e3a4a", 8.5, INK);
    c.strokeStyle = "rgba(180,195,205,0.8)"; c.lineWidth = 1.7;
    for (let i = 0; i < 5; i++) { c.beginPath(); c.moveTo(p.x - 7, p.y - 101 + i * 5.6); c.lineTo(p.x + 7, p.y - 101 + i * 5.6); c.stroke(); }
    c.beginPath(); c.ellipse(p.x - 30, p.y - 92, 13, 16, 0, 0, Math.PI * 2);
    c.fillStyle = "rgba(22,26,36,0.45)"; c.fill();
    c.strokeStyle = "#161a24"; c.lineWidth = 3.2; c.stroke();
  });
  at(1191, 600, () => isoChair(c, 1191, 600, "#23272e"), -16);
  at(1191, 652, () => {
    // mixing console and chair
    shadow3(c, 1144, 616, 94, 46);
    box3(c, 1150, 622, 10, 34, 0, 28, "#23272e");
    box3(c, 1222, 622, 10, 34, 0, 28, "#23272e");
    box3(c, 1140, 612, 102, 54, 28, 6, { top: "#3d454f", sw: "#2b313a", se: "#23282f" });
    isoMonitor(c, 1156, 624, 52, "audio", 0, 34, 38);
    for (const sx of [1142, 1222]) {
      box3(c, sx, 616, 18, 16, 34, 34, "#161a24");
      planeX(c, 632.6, 68, () => {
        ellipse(c, sx + 9, 22, 7, 7, "#2e3a4a");
        ellipse(c, sx + 9, 22, 3.4, 3.4, "#f2c14e");
        ellipse(c, sx + 9, 8, 3.8, 3.8, "#2e3a4a");
      });
    }
    planeFloor(c, 34.4, () => {
      box(c, 1158, 638, 66, 22, "#1c2027", 4);
      for (let i = 0; i < 8; i++) {
        const fx = 1165 + i * 7.6;
        c.fillStyle = "#454b54"; c.fillRect(fx, 642, 2.2, 14);
        box(c, fx - 2.4, 643 + ((i * 13) % 9), 7, 4.4, i % 3 ? "#f2c14e" : "#e0654a", 1.5);
      }
    });
  });
  plantAt(1024, 688, 0.85);
  sign("STUDIO", 1080, 448);

  // ============================================================ big control room
  liftNow = 0;
  // Its west end stays at x 1261, inside the x 1248 glass partition, and
  // each panel sorts at its own depth against the north glass.
  for (const segment of curvedVideoWall(1380, 570, 144, 214, 326, 104)) {
    at(segment.x, segment.y, () => segment.draw(c));
  }
  at(1380, 508, () => curvedConsole(c, 1380, 570, 70, 108, 202, 338));
  for (const [cx, cy] of [[1312, 560], [1380, 576], [1448, 560]] as const) {
    at(cx, cy, () => isoChair(c, cx, cy, "#23272e", "north"), 4);
  }
  at(1508, 652, () => {
    box3(c, 1472, 628, 72, 36, 0, 30, "#39434c"); // equipment bench
    isoMonitor(c, 1484, 636, 44, "data", 0, 30, 30);
    papers(c, 1532, 652, 30.6, 0.2);
  });
  sign("RUANG KONTROL", 1516, 384);

  // ============================================================ front meeting + lounge
  for (const cx of [1172, 1232, 1292]) at(cx, 746, () => isoChair(c, cx, 746, "#2c333a"), -16);
  at(1232, 838, () => meetingTable(1128, 764, 208, 84));
  for (const cx of [1172, 1232, 1292]) at(cx, 876, () => isoChair(c, cx, 876, "#2c333a", "north"), 6);
  at(1232, 724, () => {
    // dashboard on the glass behind the table
    box3(c, 1176, 712, 112, 8, 26, 58, "#1b222a");
    planeX(c, 720.6, 84, () => screenArt(c, 1182, 6, 100, 46, "chart", 0));
  }, -20);
  const armchair = (x: number, y: number, col: string) => {
    shadow3(c, x, y, 44, 42);
    box3(c, x, y, 44, 12, 0, 42, col);
    box3(c, x + 4, y + 10, 36, 32, 0, 18, shade(col, -8));
    box3(c, x - 3, y + 6, 12, 38, 0, 30, shade(col, -16));
    box3(c, x + 35, y + 6, 12, 38, 0, 30, shade(col, -16));
  };
  at(1426, 786, () => armchair(1404, 748, "#4da862"));
  at(1496, 786, () => armchair(1474, 748, "#8a5fc0"));
  at(1460, 822, () => {
    const p = iso(1460, 816);
    ellipse(c, p.x + 4, p.y + 4, 30, 13, "rgba(43,28,16,0.18)");
    cyl(c, 1460, 816, 7, 0, 18, "#39434c");
    cyl(c, 1460, 816, 28, 18, 5, "#3e6b8f", "#5d8aab");
    const mp = iso(1446, 812, 23); mug(c, mp.x, mp.y, "#f2c14e");
  });
  at(1452, 868, () => sofa(1384, 820, 136, "#d96a3a", "#e87c4a"));
  at(1101, 902, () => {
    // arcade cabinet in the lounge corner
    shadow3(c, 1072, 864, 58, 50);
    box3(c, 1072, 862, 58, 52, 0, 92, "#3c3a63");
    planeX(c, 914.6, 92, () => {
      box(c, 1072, 0, 58, 17, "#e0654a", 5, INK);
      label(c, "GAME", 1101, 9, 13, "#f7e3a1");
      box(c, 1079, 21, 44, 36, "#161a24", 4, INK);
      c.save();
      rr(c, 1082, 24, 38, 30, 3); c.clip();
      c.fillStyle = "#1c2440"; c.fillRect(1082, 24, 38, 30);
      c.fillStyle = "#7dd8a8";
      for (let i = 0; i < 12; i++) c.fillRect(1084 + ((i * 29) % 34), 26 + ((i * 17) % 26), 2.4, 2.4);
      c.beginPath(); c.moveTo(1101, 38); c.lineTo(1094.5, 49); c.lineTo(1107.5, 49); c.closePath();
      c.fillStyle = "#f2c14e"; c.fill();
      c.restore();
    });
  });
  at(1280, 910, () => {
    // low bookshelf along the front
    box3(c, 1196, 892, 168, 26, 0, 46, "#6e4f30");
    planeX(c, 918.6, 46, () => {
      const cols = ["#e0654a", "#f2c14e", "#1f8a80", "#3e6b8f", "#c97b84", "#4f7d5a"];
      for (const sy of [5, 26]) {
        box(c, 1202, sy, 156, 17, "#54391f", 2);
        let bx = 1206;
        let i = 0;
        while (bx < 1348) {
          const bw = 4 + ((i * 7 + sy) % 3.5);
          box(c, bx, sy + 3, bw, 13, cols[(i + sy) % cols.length] as string, 1);
          bx += bw + 1.6; i++;
        }
      }
    });
  });
  plantAt(1092, 728, 0.95);
  sign("MEETING & LOUNGE", 1056, 808);

  // ============================================================ stairs + glass
  liftNow = 0;
  at(446, 216, () => stairsX(c, 416, 184, 60, 64, BACK_LIFT, true), -18);
  at(446, 456, () => stairsX(c, 416, 424, 60, 64, BACK_LIFT, true), -18);
  at(446, 760, () => stairsX(c, 416, 728, 60, 64, ROBOT_LIFT, true), -18);
  at(580, 318, () => stairsY(c, 548, 288, 64, 60, BACK_LIFT, true), -18);
  at(896, 318, () => stairsY(c, 864, 288, 64, 60, BACK_LIFT, true), -18);
  at(1155, 318, () => stairsY(c, 1124, 288, 62, 60, BACK_LIFT, true), -18);
  at(1370, 350, () => stairsY(c, 1338, 320, 64, 60, BACK_LIFT, true), -18);
  at(1080, 418, () => stairsY(c, 1048, 388, 64, 60, STUDIO_LIFT, false), -18);

  // west wing
  glassRunY(out, 32, 176, 416, 70, BACK_LIFT);
  glassRunY(out, 256, 416, 416, 70, BACK_LIFT);
  glassRunY(out, 496, 576, 416, 70, BACK_LIFT);
  glassRunY(out, 576, 720, 416, 70, ROBOT_LIFT);
  glassRunY(out, 800, 928, 416, 70, ROBOT_LIFT);
  glassRunX(out, 32, 416, 320, 70, BACK_LIFT);
  glassRunX(out, 32, 416, 576, 76, ROBOT_LIFT);
  // back rooms
  glassRunY(out, 32, 288, 736, 70, BACK_LIFT);
  glassRunY(out, 32, 288, 1056, 70, BACK_LIFT);
  glassRunY(out, 32, 320, 1280, 78, BACK_LIFT);
  glassRunX(out, 416, 540, 288, 70, BACK_LIFT);
  glassRunX(out, 620, 856, 288, 70, BACK_LIFT);
  glassRunX(out, 936, 1120, 288, 70, BACK_LIFT);
  glassRunX(out, 1190, 1280, 288, 70, BACK_LIFT);
  glassRunX(out, 1280, 1330, 320, 78, BACK_LIFT);
  glassRunX(out, 1410, 1568, 320, 78, BACK_LIFT);
  // purple studio and big control room
  glassRunX(out, 992, 1040, 448, 70, STUDIO_LIFT);
  glassRunX(out, 1120, 1248, 448, 70, STUDIO_LIFT);
  glassRunY(out, 448, 704, 992, 70, STUDIO_LIFT);
  glassRunX(out, 992, 1248, 704, 70, STUDIO_LIFT);
  glassRunY(out, 384, 704, 1248, 76, 0);
  glassRunX(out, 1248, 1480, 384, 76, 0);
  glassRunX(out, 1248, 1568, 704, 76, 0);
  // ============================================================ ruang rapat
  liftNow = 0;
  offsetNow = RAPAT_OFFSET;
  for (const cx of [384, 448, 512, 576]) at(cx, 986, () => isoChair(c, cx, 986, "#1f4d4a"), -16);
  at(312, 1056, () => isoChair(c, 312, 1056, "#1f4d4a"), -16);
  at(480, 1104, () => {
    meetingTable(344, 1008, 272, 96);
    // speakerphone in the middle, laptops and papers at the seats
    const sp = iso(480, 1056, 33);
    ellipse(c, sp.x, sp.y, 17, 8.5, "#232b33");
    ellipse(c, sp.x, sp.y - 2, 12, 6, "#33404a");
    ellipse(c, sp.x, sp.y - 2, 3.4, 2, "#5ce8a0");
    isoLaptop(c, 512, 1032, "data", 0, 33);
    isoLaptop(c, 576, 1032, "chart", 0, 33);
    papers(c, 416, 1084, 33.6, 0.2);
    papers(c, 544, 1084, 33.6, -0.25);
    papers(c, 600, 1056, 33.6, 0.5);
    const m3 = iso(448, 1092, 33); mug(c, m3.x, m3.y, "#f2c14e");
    const m4 = iso(528, 1022, 33); mug(c, m4.x, m4.y, "#c97b84");
  });
  for (const cx of [416, 480, 544]) at(cx, 1132, () => isoChair(c, cx, 1132, "#1f4d4a", "north"), 6);
  at(652, 1056, () => isoChair(c, 652, 1056, "#7a3b2e"), 6);
  at(620, 950, () => {
    // big presentation screen
    box3(c, 576, 944, 8, 8, 0, 22, "#2c353d");
    box3(c, 656, 944, 8, 8, 0, 22, "#2c353d");
    box3(c, 556, 938, 128, 8, 20, 66, "#1b222a");
    planeX(c, 946.6, 86, () => screenArt(c, 562, 6, 116, 54, "chart", 0));
  }, -20);
  at(332, 950, () => {
    // whiteboard, mid-brainstorm
    box3(c, 292, 944, 8, 8, 0, 20, "#2c353d");
    box3(c, 364, 944, 8, 8, 0, 20, "#2c353d");
    box3(c, 276, 938, 112, 8, 18, 60, "#39434c");
    planeX(c, 946.6, 78, () => {
      box(c, 282, 6, 100, 48, "#f2f5f4", 3);
      c.strokeStyle = "#1d8aa8"; c.lineWidth = 2.6; c.lineCap = "round";
      c.beginPath(); c.moveTo(290, 44); c.lineTo(308, 34); c.lineTo(322, 38); c.lineTo(342, 18); c.stroke();
      c.strokeStyle = "#e0654a";
      c.beginPath(); c.arc(360, 26, 9, 0, Math.PI * 2); c.stroke();
      c.fillStyle = "#5b6a72";
      for (let i = 0; i < 3; i++) c.fillRect(290, 12 + i * 6, 34 - i * 7, 2.6);
      for (const [sx, col] of [[348, "#f2c14e"], [362, "#c97b84"]] as const) box(c, sx, 40, 11, 11, col, 1.5);
    });
  }, -20);
  at(299, 1146, () => {
    // coffee cart in the corner — no meeting survives without it
    shadow3(c, 268, 1112, 62, 34);
    box3(c, 268, 1112, 62, 34, 8, 22, "#46525c");
    box3(c, 265, 1109, 68, 40, 30, 4, { top: "#d9c5a8", sw: "#b49a7c", se: "#9a8268" });
    const w1 = iso(278, 1148); ellipse(c, w1.x, w1.y, 6, 6, "#23272e");
    const w2 = iso(322, 1148); ellipse(c, w2.x, w2.y, 6, 6, "#23272e");
    cyl(c, 286, 1126, 10, 34, 20, "#2c353d", "#46525c");
    const k1 = iso(308, 1134, 34); mug(c, k1.x, k1.y, "#e0654a");
    const k2 = iso(322, 1124, 34); mug(c, k2.x, k2.y, "#62d7e8");
  });
  plantAt(282, 1164, 0.95);
  plantAt(684, 1164, 0.95);
  sign("RUANG RAPAT", 484, 928);
  offsetNow = { x: 0, y: 0 };

  // front glass meeting
  glassRunY(out, 704, 768, 1056, 70, 0);
  glassRunY(out, 848, 928, 1056, 70, 0);
  // ruang rapat: glass toward the HQ (door at x 448-520) and down the west side
  glassRunX(out, 256, 448, 928, 70, 0, RAPAT_OFFSET);
  glassRunX(out, 520, 704, 928, 70, 0, RAPAT_OFFSET);
  glassRunY(out, 928, 1184, 256, 70, 0, RAPAT_OFFSET);
  // the short glass link that gives robotics and the ruang rapat air
  glassRunY(out, 928, 1000, 440, 52, 0);
  glassRunY(out, 928, 1000, 528, 52, 0);

  // ============================================================ sayap belakang
  liftNow = 0;
  offsetNow = WING_OFFSET;
  // the stair up the west corridor to the rooftop garden
  at(1608, 150, () => {
    const steps = 10;
    for (let i = 0; i < steps; i++) {
      const ht = ROOF_LIFT - (ROOF_LIFT / steps) * i;
      box3(c, 1578, 64 + (144 / steps) * i, 60, 144 / steps + 1, 0, ht,
        { top: "#a7b1b7", sw: "#66717a", se: "#525d66" });
    }
    for (const rx of [1574, 1642]) {
      const a = iso(rx, 66, ROOF_LIFT + 26);
      const b2 = iso(rx, 208, 26);
      c.strokeStyle = "#2c353d"; c.lineWidth = 4.4; c.lineCap = "round";
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b2.x, b2.y); c.stroke();
      c.strokeStyle = "#62d7e8"; c.lineWidth = 2.4;
      c.beginPath(); c.moveTo(a.x, a.y - 3); c.lineTo(b2.x, b2.y - 3); c.stroke();
      for (let i = 0; i <= 4; i++) {
        const y = 66 + i * 35;
        const base = iso(rx, y, elevationAt(1608 + WING_OFFSET.x, y + WING_OFFSET.y));
        c.strokeStyle = "#2c353d"; c.lineWidth = 3.2;
        c.beginPath(); c.moveTo(base.x, base.y); c.lineTo(base.x, base.y - 26); c.stroke();
      }
    }
  }, -30);

  const hangingLamp = (x: number, y: number, col: string, drop = 30) => {
    const q = iso(x, y, 108);
    c.strokeStyle = "rgba(30,36,42,0.8)"; c.lineWidth = 2;
    c.beginPath(); c.moveTo(q.x, q.y); c.lineTo(q.x, q.y + drop); c.stroke();
    ellipse(c, q.x, q.y + drop + 8, 15, 15, "rgba(255,214,140,0.35)");
    c.beginPath();
    c.moveTo(q.x - 10, q.y + drop + 13); c.lineTo(q.x - 4, q.y + drop);
    c.lineTo(q.x + 4, q.y + drop); c.lineTo(q.x + 10, q.y + drop + 13);
    c.closePath();
    c.fillStyle = col; c.fill();
    c.strokeStyle = EDGE; c.lineWidth = 1.6; c.stroke();
    ellipse(c, q.x, q.y + drop + 14, 5, 3.4, "#ffe3b0");
  };
  const bookShelf = (x: number, y: number, w: number, h: number, col: string) => {
    shadow3(c, x, y, w, h);
    box3(c, x, y, w, h, 0, 72, col);
    planeY(c, x + w + 0.6, 72, y + h, () => {
      const cols = ["#7a2e35", "#1f6b58", "#e3c07a", "#3e6b8f", "#c97b84"];
      for (const v of [8, 30, 52]) {
        c.fillStyle = "rgba(20,14,10,0.55)"; c.fillRect(4, v, h - 8, 17);
        let bx = 7;
        let i = 0;
        while (bx < h - 10) {
          const bw = 4 + ((i * 7 + v) % 3.5);
          box(c, bx, v + 3, bw, 13, cols[(i + v) % cols.length] as string, 1);
          bx += bw + 1.6; i++;
        }
      }
    });
  };
  const candles = (x: number, y: number, z: number, n = 3) => {
    for (let i = 0; i < n; i++) {
      const q = iso(x + (i - (n - 1) / 2) * 13, y, z);
      box(c, q.x - 2.6, q.y - 13, 5.2, 13, "#f2ead8", 1.6, "rgba(60,48,32,0.6)");
      ellipse(c, q.x, q.y - 17, 3, 5, "#f7b54a");
      ellipse(c, q.x, q.y - 16, 1.5, 2.6, "#ffe3b0");
    }
  };

  // ---- tempat ibadah: one room, one clean identity at a time
  if (s.worship === "masjid") {
    at(2296, 52, () => {
      // mihrab: a teal arch in a gold frame, small dome over it
      planeX(c, 33.4, ROOF_LIFT, () => {
        box(c, 2256, 8, 80, 72, "#c9a45c", 4);
        c.beginPath();
        c.moveTo(2266, 80); c.lineTo(2266, 34);
        c.quadraticCurveTo(2296, 6, 2326, 34);
        c.lineTo(2326, 80); c.closePath();
        c.fillStyle = "#14524a"; c.fill();
        c.strokeStyle = "#e3c07a"; c.lineWidth = 3; c.stroke();
        c.beginPath();
        c.moveTo(2276, 80); c.lineTo(2276, 40);
        c.quadraticCurveTo(2296, 18, 2316, 40);
        c.lineTo(2316, 80); c.closePath();
        c.fillStyle = "#1f6b58"; c.fill();
        ellipse(c, 2296, 44, 7, 7, "#e3c07a");
        // jadwal board beside it (the real times live in the room panel)
        box(c, 2192, 16, 46, 38, "#1d2731", 3, "#62d7e8");
        label(c, "JADWAL", 2215, 24, 9.5, "#a5f0f8");
        c.fillStyle = "#5ce8a0";
        for (let i = 0; i < 5; i++) c.fillRect(2199, 31 + i * 4.6, 32 - (i % 3) * 5, 2.4);
        // geometric trim along the wall
        c.strokeStyle = "rgba(31,107,88,0.75)"; c.lineWidth = 2.2;
        for (let x = 2180; x < 2416; x += 24) {
          c.save(); c.translate(x, 70); c.rotate(Math.PI / 4);
          c.strokeRect(-6, -6, 12, 12); c.restore();
        }
      });
      const q = iso(2296, 38, ROOF_LIFT);
      ellipse(c, q.x, q.y + 2, 30, 9, "#14524a");
      c.beginPath();
      c.ellipse(q.x, q.y + 2, 30, 26, 0, Math.PI, 0);
      c.fillStyle = "#1f8a80"; c.fill();
      c.strokeStyle = EDGE; c.lineWidth = 1.8; c.stroke();
      c.strokeStyle = "#c9a45c"; c.lineWidth = 3; c.lineCap = "round";
      c.beginPath(); c.moveTo(q.x, q.y - 24); c.lineTo(q.x, q.y - 36); c.stroke();
      ellipse(c, q.x, q.y - 39, 4.4, 4.4, "#e3c07a");
    }, -24);
    at(2367, 70, () => {
      // mimbar: little stair to a canopied seat
      for (let i = 0; i < 3; i++) box3(c, 2350, 68 - i * 9, 34, 10, 0, 10 + i * 10, "#6e4f30");
      box3(c, 2350, 38, 34, 16, 0, 62, "#7d5a36");
      box3(c, 2346, 34, 42, 24, 62, 6, "#14524a");
      const q = iso(2367, 46, 68);
      c.beginPath(); c.ellipse(q.x, q.y, 18, 15, 0, Math.PI, 0);
      c.fillStyle = "#1f8a80"; c.fill(); c.strokeStyle = EDGE; c.stroke();
    });
    at(2188, 448, () => {
      // tempat wudu OUT in the corridor, west of the masjid door, on its
      // own wet tile with a drain — in here it would soak
      // the whole prayer carpet
      box3(c, 2128, 418, 120, 6, 0, 46, "#d5e2e2"); // tiled splash back
      planeX(c, 424.6, 46, () => {
        c.strokeStyle = "rgba(70,110,124,0.55)"; c.lineWidth = 1.6;
        for (let x = 2143; x < 2248; x += 15) { c.beginPath(); c.moveTo(x, 2); c.lineTo(x, 46); c.stroke(); }
        for (const y of [15, 30]) { c.beginPath(); c.moveTo(2128, y); c.lineTo(2248, y); c.stroke(); }
        box(c, 2162, 3, 52, 13, "#14524a", 3);
        label(c, "WUDU", 2188, 9.5, 10, "#e3c07a");
      });
      box3(c, 2128, 422, 120, 24, 0, 16, "#8fa5ab"); // the basin
      planeFloor(c, 16.4, () => {
        box(c, 2135, 428, 106, 12, "#3d9fc4", 3);
        c.strokeStyle = "rgba(220,250,255,0.8)"; c.lineWidth = 1.8; c.lineCap = "round";
        for (let i = 0; i < 6; i++) {
          c.beginPath(); c.moveTo(2146 + i * 18, 434); c.lineTo(2156 + i * 18, 434); c.stroke();
        }
      });
      for (let i = 0; i < 4; i++) {
        const tx = 2152 + i * 28;
        const q = iso(tx, 424, 38);
        c.strokeStyle = "#46525c"; c.lineWidth = 3.4; c.lineCap = "round";
        c.beginPath(); c.moveTo(q.x, q.y); c.lineTo(q.x - 9, q.y + 5); c.lineTo(q.x - 9, q.y + 11); c.stroke();
        ellipse(c, q.x, q.y - 2, 3.4, 3.4, "#62d7e8");
        c.strokeStyle = "rgba(140,220,245,0.85)"; c.lineWidth = 2;
        c.beginPath(); c.moveTo(q.x - 9, q.y + 12); c.lineTo(q.x - 9, q.y + 24); c.stroke();
        cyl(c, tx, 458, 8, 0, 12, "#d5e2e2", "#eef4f1"); // stool
      }
    });
    at(2403, 124, () => bookShelf(2390, 72, 26, 84, "#6e4f30"));
    at(2240, 154, () => hangingLamp(2240, 154, "#c9a45c"), 30);
    at(2352, 154, () => hangingLamp(2352, 154, "#c9a45c"), 30);
    plantAt(2144, 380, 0.9);
    plantAt(2448, 380, 0.9);
  } else if (s.worship === "gereja") {
    at(2296, 52, () => {
      planeX(c, 33.4, ROOF_LIFT, () => {
        // stained glass either side, one plain cross between them
        for (const wx of [2192, 2356]) {
          c.beginPath();
          c.moveTo(wx, 78); c.lineTo(wx, 30);
          c.quadraticCurveTo(wx + 22, 6, wx + 44, 30);
          c.lineTo(wx + 44, 78); c.closePath();
          c.fillStyle = "#2c3550"; c.fill();
          c.save(); c.clip();
          const cols = ["#3e6bcf", "#c2543a", "#f2c14e", "#2a9d8f", "#8a5fc0"];
          for (let r = 0; r < 6; r++) for (let i = 0; i < 4; i++) {
            c.fillStyle = cols[(i + r * 2) % cols.length] as string;
            c.fillRect(wx + i * 11 + 1, 8 + r * 12, 9, 10);
          }
          c.restore();
          c.strokeStyle = "#39434c"; c.lineWidth = 3.4; c.stroke();
        }
        c.fillStyle = "#6e4f30";
        c.fillRect(2291, 10, 10, 52);
        c.fillRect(2274, 24, 44, 10);
        c.strokeStyle = "rgba(40,28,16,0.7)"; c.lineWidth = 1.8;
        c.strokeRect(2291, 10, 10, 52);
        c.strokeRect(2274, 24, 44, 10);
      });
      // altar with cloth and candles
      shadow3(c, 2252, 46, 88, 34);
      box3(c, 2256, 50, 80, 28, 0, 30, "#6e4f30");
      box3(c, 2250, 44, 92, 40, 30, 6, { top: "#f2ead8", sw: "#ddd2ba", se: "#c9bda2" });
      planeX(c, 84.6, 36, () => {
        c.fillStyle = "#c9a45c";
        c.fillRect(2293.5, 8, 5, 20);
        c.fillRect(2286, 14, 20, 5);
      });
      candles(2272, 58, 36, 2);
      candles(2322, 58, 36, 2);
      papers(c, 2296, 64, 36.6, 0);
    }, -24);
    for (const y of [116, 164, 212, 260]) {
      for (const x of [2204, 2324]) {
        at(x + 32, y + 20, () => {
          shadow3(c, x, y, 64, 24);
          box3(c, x, y + 16, 64, 8, 0, 34, "#6e4f30"); // back
          box3(c, x + 3, y + 4, 58, 16, 14, 6, "#8a6a44"); // seat
          box3(c, x + 2, y + 4, 7, 20, 0, 26, "#5d4226");
          box3(c, x + 55, y + 4, 7, 20, 0, 26, "#5d4226");
          box3(c, x + 6, y + 6, 52, 10, 20, 4, "#7a2e35"); // cushion
        });
      }
    }
    at(2393, 86, () => {
      box3(c, 2372, 44, 42, 60, 0, 52, "#2b2119"); // piano
      planeX(c, 104.6, 40, () => {
        c.fillStyle = "#f2ead8"; c.fillRect(2376, 0, 34, 8);
        c.fillStyle = "#16110d";
        for (let i = 0; i < 10; i++) c.fillRect(2378 + i * 3.2, 0, 1.8, 5);
      });
      papers(c, 2390, 72, 52.6, 0.4);
    });
    at(2296, 164, () => hangingLamp(2296, 164, "#39434c", 24), 30);
    plantAt(2144, 380, 0.9);
    plantAt(2448, 380, 0.9);
  } else if (s.worship === "klenteng") {
    at(2296, 62, () => {
      planeX(c, 33.4, ROOF_LIFT, () => {
        c.fillStyle = "#5d2430"; c.fillRect(2216, 4, 160, 76);
        c.strokeStyle = "#e3c07a"; c.lineWidth = 3;
        c.strokeRect(2222, 10, 148, 64);
        // shrine niche with a gold tablet — no figure invented
        box(c, 2268, 16, 56, 50, "#3a1a20", 4, "#e3c07a");
        box(c, 2286, 24, 20, 36, "#c9a45c", 3);
        c.fillStyle = "#7a2e35";
        for (let i = 0; i < 4; i++) c.fillRect(2292, 29 + i * 8, 8, 3.4);
        for (const lx of [2238, 2354]) {
          ellipse(c, lx, 38, 12, 17, "#c93a30");
          c.strokeStyle = "#e3c07a"; c.lineWidth = 2;
          c.beginPath(); c.ellipse(lx, 38, 12, 17, 0, 0, Math.PI * 2); c.stroke();
          c.beginPath(); c.moveTo(lx, 8); c.lineTo(lx, 21); c.stroke();
        }
      });
      // altar table, red cloth, offerings and candle stands
      shadow3(c, 2232, 40, 128, 40);
      box3(c, 2236, 44, 120, 34, 0, 32, "#5d2430");
      box3(c, 2230, 38, 132, 46, 32, 6, { top: "#a8322a", sw: "#8a2f28", se: "#75271f" });
      planeX(c, 84.6, 32, () => {
        c.strokeStyle = "#e3c07a"; c.lineWidth = 2.6;
        c.strokeRect(2244, 6, 104, 20);
        ellipse(c, 2296, 16, 9, 9, "rgba(227,192,122,0.85)");
      });
      candles(2260, 56, 38, 3);
      candles(2334, 56, 38, 3);
      for (const [fx, col] of [[2286, "#e8762e"], [2308, "#f2c14e"]] as const) {
        const q = iso(fx, 68, 38);
        ellipse(c, q.x, q.y, 13, 5.5, "#c9a45c");
        ellipse(c, q.x - 6, q.y - 6, 5.4, 5.4, col);
        ellipse(c, q.x + 5, q.y - 7, 5.4, 5.4, col);
        ellipse(c, q.x, q.y - 12, 5.4, 5.4, col);
      }
    }, -24);
    at(2296, 140, () => {
      // the big incense burner, sticks smoking gently
      cyl(c, 2296, 130, 24, 0, 30, "#6e5a3a", "#8a744a");
      cyl(c, 2296, 130, 19, 30, 5, "#4a3d28", "#cbbfa4");
      const q = iso(2296, 130, 35);
      for (let i = 0; i < 7; i++) {
        const dx = (i - 3) * 5;
        c.strokeStyle = "#a8322a"; c.lineWidth = 2.2; c.lineCap = "round";
        c.beginPath(); c.moveTo(q.x + dx, q.y); c.lineTo(q.x + dx * 1.25, q.y - 26 - (i % 3) * 5); c.stroke();
        ellipse(c, q.x + dx * 1.25, q.y - 27 - (i % 3) * 5, 2, 2, "#f7b54a");
      }
      c.strokeStyle = "rgba(230,235,238,0.55)"; c.lineWidth = 2.4;
      c.beginPath();
      c.moveTo(q.x, q.y - 34);
      c.quadraticCurveTo(q.x + 9, q.y - 52, q.x - 3, q.y - 70);
      c.stroke();
    });
    for (const x of [2182, 2374]) {
      at(x + 18, 116, () => {
        box3(c, x, 68, 36, 68, 0, 34, "#5d2430");
        box3(c, x - 3, 65, 42, 74, 34, 5, "#a8322a");
        candles(x + 18, 92, 39, 2);
      });
    }
    for (const [lx, ly] of [[2224, 154], [2296, 184], [2368, 154]] as const) {
      at(lx, ly, () => {
        const q = iso(lx, ly, 108);
        c.strokeStyle = "rgba(30,36,42,0.8)"; c.lineWidth = 2;
        c.beginPath(); c.moveTo(q.x, q.y); c.lineTo(q.x, q.y + 20); c.stroke();
        ellipse(c, q.x, q.y + 38, 19, 19, "rgba(255,150,90,0.30)");
        ellipse(c, q.x, q.y + 38, 13, 17, "#c93a30");
        c.strokeStyle = "#e3c07a"; c.lineWidth = 2;
        c.beginPath(); c.ellipse(q.x, q.y + 38, 13, 17, 0, 0, Math.PI * 2); c.stroke();
        c.beginPath(); c.ellipse(q.x, q.y + 38, 6, 17, 0, 0, Math.PI * 2); c.stroke();
        c.beginPath(); c.moveTo(q.x, q.y + 55); c.lineTo(q.x, q.y + 68); c.stroke();
      }, 30);
    }
    plantAt(2144, 380, 0.9);
    plantAt(2448, 380, 0.9);
  } else if (s.worship === "pura") {
    const shrine = (x: number, y: number, w: number, tiers: number) => {
      shadow3(c, x, y, w, 40);
      box3(c, x + 4, y + 8, w - 8, 30, 0, 34, "#7d838a"); // stone base
      planeX(c, y + 38.6, 34, () => {
        box(c, x + w / 2 - 10, 8, 20, 26, "#39434c", 3);
        for (let i = 0; i < 5; i++) {
          c.fillStyle = i % 2 ? "#22282e" : "#eef0ea";
          c.fillRect(x + 6 + i * ((w - 12) / 5), 2, (w - 12) / 5, 6);
        }
      });
      let z = 34;
      let tw = w + 14;
      for (let i = 0; i < tiers; i++) {
        box3(c, x + w / 2 - tw / 2, y + 20 - tw * 0.28, tw, tw * 0.56, z, 7,
          { top: "#3a332c", sw: "#2c2620", se: "#221d18" });
        box3(c, x + w / 2 - tw * 0.3, y + 20 - tw * 0.17, tw * 0.6, tw * 0.34, z + 7, 10, "#6d737a");
        z += 17;
        tw *= 0.76;
      }
      const q = iso(x + w / 2, y + 20, z);
      ellipse(c, q.x, q.y - 4, 4, 6, "#c9a45c");
    };
    at(2296, 64, () => shrine(2264, 34, 64, 3), -18);
    at(2211, 64, () => shrine(2190, 42, 42, 2), -18);
    at(2381, 64, () => shrine(2360, 42, 42, 2), -18);
    at(2296, 140, () => {
      box3(c, 2268, 120, 56, 28, 0, 24, "#6e4f30"); // meja sesajen
      box3(c, 2264, 117, 64, 34, 24, 4, "#e8dcc8");
      for (const [fx, col] of [[2282, "#f4a9bc"], [2300, "#f7d95c"], [2316, "#ffffff"]] as const) {
        const q = iso(fx, 134, 28);
        ellipse(c, q.x, q.y, 9, 4, "#4f7d4a");
        ellipse(c, q.x - 4, q.y - 4, 3.6, 3.6, col);
        ellipse(c, q.x + 4, q.y - 5, 3.6, 3.6, col);
        ellipse(c, q.x, q.y - 8, 3.6, 3.6, "#e8762e");
      }
    });
    for (const [ux, col] of [[2204, "#f2c14e"], [2388, "#c93a30"]] as const) {
      at(ux, 224, () => {
        // umbul-umbul: a tall bamboo pole bowing under its banner
        const q = iso(ux, 224);
        c.strokeStyle = "#8a7a52"; c.lineWidth = 3.6; c.lineCap = "round";
        c.beginPath();
        c.moveTo(q.x, q.y);
        c.quadraticCurveTo(q.x + 4, q.y - 90, q.x + 30, q.y - 132);
        c.stroke();
        c.beginPath();
        c.moveTo(q.x + 30, q.y - 132);
        c.quadraticCurveTo(q.x + 16, q.y - 92, q.x + 22, q.y - 52);
        c.lineTo(q.x + 10, q.y - 58);
        c.quadraticCurveTo(q.x + 6, q.y - 96, q.x + 14, q.y - 126);
        c.closePath();
        c.fillStyle = col; c.fill();
        c.strokeStyle = EDGE; c.lineWidth = 1.6; c.stroke();
      }, 10);
    }
    plantAt(2196, 184, 1.05);
    plantAt(2396, 184, 1.05);
    plantAt(2168, 384, 0.85);
    plantAt(2424, 384, 0.85);
  } else if (s.worship === "vihara") {
    at(2296, 62, () => {
      planeX(c, 33.4, ROOF_LIFT, () => {
        ellipse(c, 2296, 42, 42, 42, "rgba(227,192,122,0.55)");
        ellipse(c, 2296, 42, 34, 34, "rgba(247,220,160,0.75)");
      });
      // seated Buddha, kept simple and still: base, robe, head
      shadow3(c, 2256, 36, 80, 42);
      box3(c, 2256, 38, 80, 38, 0, 18, "#6e4f30");
      box3(c, 2264, 42, 64, 30, 18, 8, "#8a6a44");
      const q = iso(2296, 60, 26);
      ellipse(c, q.x, q.y - 2, 27, 9, "#a87f3d"); // crossed legs
      c.beginPath();
      c.moveTo(q.x - 24, q.y - 4);
      c.quadraticCurveTo(q.x - 17, q.y - 38, q.x - 8, q.y - 46);
      c.lineTo(q.x + 8, q.y - 46);
      c.quadraticCurveTo(q.x + 17, q.y - 38, q.x + 24, q.y - 4);
      c.closePath();
      c.fillStyle = "#c9a45c"; c.fill();
      c.strokeStyle = "rgba(90,68,32,0.8)"; c.lineWidth = 2; c.stroke();
      c.strokeStyle = "rgba(138,106,58,0.9)";
      c.beginPath();
      c.moveTo(q.x - 12, q.y - 44);
      c.quadraticCurveTo(q.x + 2, q.y - 26, q.x + 14, q.y - 12);
      c.stroke();
      ellipse(c, q.x, q.y - 14, 8, 4.4, "#b98d4a"); // hands in the lap
      ellipse(c, q.x, q.y - 56, 10.5, 12, "#c9a45c");
      c.beginPath(); c.ellipse(q.x, q.y - 56, 10.5, 12, 0, 0, Math.PI * 2);
      c.strokeStyle = "rgba(90,68,32,0.8)"; c.stroke();
      ellipse(c, q.x, q.y - 69, 4.6, 4.6, "#a87f3d");
      c.strokeStyle = "rgba(90,68,32,0.9)"; c.lineWidth = 1.8; c.lineCap = "round";
      c.beginPath(); c.moveTo(q.x - 6, q.y - 57); c.lineTo(q.x - 2, q.y - 57); c.stroke();
      c.beginPath(); c.moveTo(q.x + 2, q.y - 57); c.lineTo(q.x + 6, q.y - 57); c.stroke();
      candles(2268, 72, 18, 2);
      candles(2326, 72, 18, 2);
    }, -24);
    at(2296, 124, () => {
      box3(c, 2276, 108, 40, 24, 0, 22, "#6e4f30");
      cyl(c, 2296, 120, 13, 22, 9, "#6e5a3a", "#cbbfa4");
      const q = iso(2296, 120, 31);
      c.strokeStyle = "#8a3640"; c.lineWidth = 2; c.lineCap = "round";
      for (const dx of [-6, 0, 6]) {
        c.beginPath(); c.moveTo(q.x + dx, q.y); c.lineTo(q.x + dx * 1.3, q.y - 20); c.stroke();
      }
      c.strokeStyle = "rgba(230,235,238,0.55)";
      c.beginPath();
      c.moveTo(q.x, q.y - 24);
      c.quadraticCurveTo(q.x + 8, q.y - 40, q.x - 2, q.y - 56);
      c.stroke();
    });
    at(2395, 82, () => {
      // lonceng kecil on a wooden frame
      box3(c, 2378, 56, 6, 6, 0, 64, "#6e4f30");
      box3(c, 2406, 56, 6, 6, 0, 64, "#6e4f30");
      box3(c, 2374, 54, 42, 10, 64, 6, "#5d4226");
      const q = iso(2395, 60, 64);
      c.beginPath();
      c.moveTo(q.x - 13, q.y + 30);
      c.quadraticCurveTo(q.x - 12, q.y + 6, q.x, q.y + 2);
      c.quadraticCurveTo(q.x + 12, q.y + 6, q.x + 13, q.y + 30);
      c.closePath();
      c.fillStyle = "#8a744a"; c.fill();
      c.strokeStyle = EDGE; c.lineWidth = 1.8; c.stroke();
      ellipse(c, q.x, q.y + 31, 13, 3.6, "#6e5a3a");
    });
    at(2195, 116, () => bookShelf(2180, 56, 30, 72, "#6e4f30"));
    at(2296, 174, () => hangingLamp(2296, 174, "#8a6a44", 26), 30);
    plantAt(2144, 380, 1);
    plantAt(2448, 380, 1);
  } else {
    at(2296, 86, () => {
      // a small fountain, and nothing else asking for attention
      cyl(c, 2296, 74, 30, 0, 16, "#8d9296", "#7fc4d8");
      cyl(c, 2296, 74, 8, 16, 22, "#7d838a", "#9aa0a4");
      cyl(c, 2296, 74, 16, 38, 5, "#8d9296", "#a8dcea");
      const q = iso(2296, 74, 43);
      c.strokeStyle = "rgba(170,225,245,0.9)"; c.lineWidth = 2.4; c.lineCap = "round";
      for (const dx of [-14, -6, 6, 14]) {
        c.beginPath();
        c.moveTo(q.x, q.y - 10);
        c.quadraticCurveTo(q.x + dx, q.y - 14, q.x + dx * 1.5, q.y + 18);
        c.stroke();
      }
    });
    for (const [x, y] of [[2216, 136], [2312, 136], [2264, 220]] as const) {
      at(x + 32, y + 16, () => {
        shadow3(c, x, y, 64, 22);
        box3(c, x + 4, y + 4, 8, 14, 0, 16, "#5d4226");
        box3(c, x + 52, y + 4, 8, 14, 0, 16, "#5d4226");
        box3(c, x, y + 2, 64, 18, 16, 6, { top: "#c7a173", sw: "#a8845c", se: "#8f6f4a" });
        box3(c, x + 8, y + 4, 20, 14, 22, 6, "#7d9b8e");
      });
    }
    at(2197, 124, () => bookShelf(2180, 52, 34, 88, "#7d8a72"));
    at(2395, 124, () => bookShelf(2378, 52, 34, 88, "#7d8a72"));
    at(2240, 174, () => hangingLamp(2240, 174, "#7d9b8e", 28), 30);
    at(2352, 174, () => hangingLamp(2352, 174, "#7d9b8e", 28), 30);
    plantAt(2148, 382, 1.05);
    plantAt(2444, 382, 1.05);
  }

  // ---- gym
  const treadmill = (x: number) => {
    shadow3(c, x, 512, 52, 92);
    box3(c, x + 4, 536, 44, 68, 0, 9, "#2c353d"); // belt deck
    planeFloor(c, 9.4, () => {
      box(c, x + 12, 542, 28, 58, "#161c22", 4);
      c.fillStyle = "#62d7e8";
      c.fillRect(x + 12, 542, 3, 58);
      c.fillRect(x + 37, 542, 3, 58);
    });
    box3(c, x + 2, 520, 6, 6, 0, 52, "#39434c");
    box3(c, x + 44, 520, 6, 6, 0, 52, "#39434c");
    box3(c, x, 514, 52, 12, 48, 24, "#1d2731");
    planeX(c, 526.6, 72, () => {
      screenArt(c, x + 7, 4, 38, 16, "audio", 0);
    });
    box3(c, x, 526, 5, 34, 44, 4, "#46525c"); // hand rails
    box3(c, x + 47, 526, 5, 34, 44, 4, "#46525c");
  };
  at(1758, 592, () => treadmill(1732));
  at(1822, 592, () => treadmill(1796));
  for (const bx of [1888, 1940]) {
    at(bx, 572, () => {
      // sepeda statis
      const q = iso(bx, 562);
      ellipse(c, q.x, q.y + 4, 30, 8, "rgba(20,26,32,0.3)");
      c.strokeStyle = "#2c353d"; c.lineWidth = 5; c.lineCap = "round";
      c.beginPath(); c.ellipse(q.x - 16, q.y - 14, 15, 15, 0, 0, Math.PI * 2); c.stroke();
      c.beginPath();
      c.moveTo(q.x - 16, q.y - 14); c.lineTo(q.x + 4, q.y - 34);
      c.lineTo(q.x + 18, q.y - 6); c.lineTo(q.x - 16, q.y - 14);
      c.moveTo(q.x + 4, q.y - 34); c.lineTo(q.x + 2, q.y - 48);
      c.moveTo(q.x + 18, q.y - 6); c.lineTo(q.x + 22, q.y - 44);
      c.stroke();
      box(c, q.x - 8, q.y - 54, 20, 7, "#161c22", 3.4, INK); // saddle
      box(c, q.x + 12, q.y - 62, 22, 15, "#1d2731", 3, "#62d7e8");
      ellipse(c, q.x + 4, q.y - 20, 7, 7, "#46525c");
    });
  }
  at(1951, 660, () => {
    // dumbbell rack down the east wall
    box3(c, 1936, 600, 30, 104, 0, 44, "#2c353d");
    for (let row = 0; row < 2; row++) {
      for (let i = 0; i < 5; i++) {
        const q = iso(1944, 614 + i * 20, 26 + row * 18);
        const r = 6 + i * 1.2;
        ellipse(c, q.x - 8, q.y, r, r, "#161c22");
        ellipse(c, q.x + 8, q.y, r, r, "#161c22");
        c.strokeStyle = "#8b959c"; c.lineWidth = 3.4;
        c.beginPath(); c.moveTo(q.x - 8, q.y); c.lineTo(q.x + 8, q.y); c.stroke();
      }
    }
  });
  at(1828, 678, () => {
    // bench press with the bar racked
    shadow3(c, 1780, 644, 96, 40);
    box3(c, 1788, 658, 72, 20, 14, 8, "#7a2e35");
    box3(c, 1796, 662, 8, 12, 0, 14, "#39434c");
    box3(c, 1844, 662, 8, 12, 0, 14, "#39434c");
    box3(c, 1784, 646, 6, 6, 0, 58, "#46525c");
    box3(c, 1866, 646, 6, 6, 0, 58, "#46525c");
    const a = iso(1772, 649, 56);
    const b2 = iso(1884, 649, 56);
    c.strokeStyle = "#c7ced2"; c.lineWidth = 4; c.lineCap = "round";
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b2.x, b2.y); c.stroke();
    for (const q of [iso(1782, 649, 56), iso(1874, 649, 56)]) {
      ellipse(c, q.x, q.y, 7, 17, "#161c22");
      ellipse(c, q.x, q.y, 4, 12, "#2c353d");
    }
  });
  at(1897, 664, () => {
    const q = iso(1897, 656, 104);
    c.strokeStyle = "rgba(30,36,42,0.85)"; c.lineWidth = 3;
    c.beginPath(); c.moveTo(q.x, q.y); c.lineTo(q.x, q.y + 18); c.stroke();
    cyl(c, 1897, 656, 15, 14, 72, "#a8322a", "#c93a30");
    const m = iso(1897, 656, 58);
    c.fillStyle = "rgba(242,234,216,0.9)";
    c.fillRect(m.x - 15, m.y - 4, 30, 8);
  });
  at(1721, 542, () => {
    box3(c, 1712, 496, 18, 72, 0, 84, "#46525c"); // lockers
    planeY(c, 1730.6, 84, 568, () => {
      for (let i = 0; i < 4; i++) {
        box(c, 4 + i * 18, 6, 15, 72, i % 2 ? "#525d66" : "#59636c", 2, "rgba(15,20,25,0.7)");
        c.fillStyle = "#2c353d";
        for (let v = 0; v < 3; v++) c.fillRect(7 + i * 18, 12 + v * 5, 9, 2.4);
        ellipse(c, 15 + i * 18, 42, 2.2, 2.2, "#62d7e8");
      }
    });
  });
  at(1790, 496, () => {
    // mirrors high on the gym's north glass, over the treadmills
    planeX(c, 494.6, 80, () => {
      for (let i = 0; i < 3; i++) {
        const mx = 1716 + i * 82;
        box(c, mx, 8, 72, 46, "#1d2731", 3);
        box(c, mx + 4, 12, 64, 38, "#7fa8b5", 2);
        c.fillStyle = "rgba(255,255,255,0.35)";
        c.beginPath();
        c.moveTo(mx + 14, 50); c.lineTo(mx + 34, 12); c.lineTo(mx + 46, 12); c.lineTo(mx + 26, 50);
        c.closePath(); c.fill();
      }
    });
  }, -24);
  at(1840, 600, () => hangingLamp(1840, 600, "#39434c", 18), 30);
  plantAt(1988, 824, 0.9);
  plantAt(1692, 824, 0.9);

  // ---- kolam renang
  const ripples = (x0: number, x1: number, seed: number) => {
    planeFloor(c, 1.2, () => {
      c.strokeStyle = "rgba(220,250,255,0.75)";
      c.lineCap = "round";
      for (let i = 0; i < 26; i++) {
        const rx = x0 + ((i * 67 + seed * 31) % Math.max(20, x1 - x0 - 30));
        const ry = POOL_WATER_SOURCE.y + 14 + ((i * 43 + seed * 17) % (POOL_WATER_SOURCE.h - 28));
        const drift = Math.sin(t * 1.4 + i * 1.7 + seed) * 6;
        const len = 12 + ((i * 13) % 16);
        c.lineWidth = i % 4 === 0 ? 3.2 : 2.2;
        c.globalAlpha = 0.45 + 0.4 * Math.abs(Math.sin(t * 0.9 + i));
        c.beginPath();
        c.moveTo(rx + drift, ry);
        c.quadraticCurveTo(rx + drift + len / 2, ry - 4, rx + drift + len, ry);
        c.stroke();
      }
      c.globalAlpha = 1;
    });
  };
  at(2216, 664, () => ripples(POOL_WATER_SOURCE.x + 12, 2288, 3), -60, true);
  at(2360, 664, () => ripples(2288, POOL_WATER_SOURCE.x + POOL_WATER_SOURCE.w - 8, 11), -60, true);
  const lounger = (x: number, y: number, col: string) => {
    shadow3(c, x, y, 76, 30);
    box3(c, x, y + 4, 52, 22, 8, 6, "#e8e2d4");
    box3(c, x + 4, y + 7, 44, 16, 14, 4, col);
    // the raised back, toward the east wall
    const a = iso(x + 52, y + 4, 12);
    const b2 = iso(x + 52, y + 26, 12);
    const d = iso(x + 74, y + 26, 42);
    const e = iso(x + 74, y + 4, 42);
    poly(c, [a, b2, d, e], col, EDGE);
    box3(c, x + 4, y + 6, 6, 6, 0, 8, "#8b959c");
    box3(c, x + 42, y + 6, 6, 6, 0, 8, "#8b959c");
  };
  const umbrella = (x: number, y: number, col: string) => {
    const q = iso(x, y);
    ellipse(c, q.x + 10, q.y + 8, 52, 17, "rgba(60,44,26,0.22)");
    c.strokeStyle = "#6e5a3a"; c.lineWidth = 4; c.lineCap = "round";
    c.beginPath(); c.moveTo(q.x, q.y); c.lineTo(q.x, q.y - 92); c.stroke();
    for (let i = 0; i < 8; i++) {
      const a0 = (i / 8) * Math.PI * 2;
      const a1 = ((i + 1) / 8) * Math.PI * 2;
      c.beginPath();
      c.moveTo(q.x, q.y - 104);
      c.lineTo(q.x + Math.cos(a0) * 58, q.y - 82 + Math.sin(a0) * 19);
      c.lineTo(q.x + Math.cos(a1) * 58, q.y - 82 + Math.sin(a1) * 19);
      c.closePath();
      c.fillStyle = i % 2 ? col : "#f2f5f6";
      c.fill();
      c.strokeStyle = "rgba(60,48,32,0.55)"; c.lineWidth = 1.4; c.stroke();
    }
    ellipse(c, q.x, q.y - 106, 4, 4, "#c9a45c");
  };
  // loungers and umbrellas along the front deck, out of the water's way
  at(2224, 846, () => lounger(2184, 822, "#2a9d8f"));
  at(2352, 846, () => lounger(2312, 822, "#e8762e"));
  at(2280, 852, () => umbrella(2280, 852, "#e0654a"), 16);
  at(2408, 852, () => umbrella(2408, 852, "#2a9d8f"), 16);
  at(2432, 664, () => {
    // the east ladder, rails over the coping and rungs into the water
    for (const ly of [646, 682]) {
      c.strokeStyle = "#aeb9c0"; c.lineWidth = 4; c.lineCap = "round";
      const a = iso(2444, ly, 0), b2 = iso(2444, ly, 30), d = iso(2428, ly, 30), e = iso(2428, ly, 0);
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b2.x, b2.y); c.lineTo(d.x, d.y); c.lineTo(e.x, e.y); c.stroke();
    }
    c.strokeStyle = "#c7ced2"; c.lineWidth = 3.2;
    for (const z of [6, 15, 24]) {
      const a = iso(2428, 646, z), b2 = iso(2428, 682, z);
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b2.x, b2.y); c.stroke();
    }
  });
  at(2132, 532, () => {
    // lifeguard chair, life ring on its side
    for (const [lx, ly] of [[2112, 496], [2136, 496], [2112, 518], [2136, 518]] as const) {
      box3(c, lx, ly, 6, 6, 0, 62, "#e8e2d4");
    }
    box3(c, 2108, 492, 36, 32, 62, 7, "#c93a30");
    box3(c, 2108, 492, 36, 8, 69, 30, "#c93a30");
    for (let i = 0; i < 4; i++) box3(c, 2114, 522, 24, 5, 10 + i * 14, 4, "#d5cdb8");
    const q = iso(2148, 510, 44);
    c.beginPath(); c.ellipse(q.x, q.y, 15, 15, 0, 0, Math.PI * 2);
    c.strokeStyle = "#f2f5f6"; c.lineWidth = 8; c.stroke();
    c.strokeStyle = "#c93a30";
    for (const a of [0.4, 1.9, 3.5, 5.1]) {
      c.beginPath(); c.ellipse(q.x, q.y, 15, 15, 0, a, a + 0.7); c.stroke();
    }
  });
  at(2456, 844, () => {
    box3(c, 2436, 818, 40, 34, 0, 58, "#7d8a94"); // towel shelf, front corner
    planeX(c, 852.6, 58, () => {
      const cols = ["#62d7e8", "#f2c14e", "#f4a9bc", "#7dd8a8"];
      for (let r = 0; r < 3; r++) for (let i = 0; i < 3; i++) {
        box(c, 2441 + i * 12, 7 + r * 17, 10, 12, cols[(i + r) % 4] as string, 3);
      }
    });
  });
  at(2144, 852, () => {
    // outdoor shower in the corner
    box3(c, 2124, 828, 8, 8, 0, 86, "#8b959c");
    const q = iso(2128, 832, 86);
    c.strokeStyle = "#8b959c"; c.lineWidth = 4.4; c.lineCap = "round";
    c.beginPath(); c.moveTo(q.x, q.y); c.lineTo(q.x + 24, q.y + 4); c.stroke();
    ellipse(c, q.x + 27, q.y + 7, 10, 4, "#46525c");
  });
  at(2360, 600, () => {
    // a beach ball drifting where it pleases
    const q = iso(2360 + Math.sin(t * 0.22) * 26, 600 + Math.cos(t * 0.17) * 14, 4);
    ellipse(c, q.x, q.y + 8, 17, 5.5, "rgba(220,250,255,0.7)");
    const cols = ["#e0654a", "#f2f5f6", "#f2c14e", "#2a9d8f"];
    for (let i = 0; i < 4; i++) {
      c.beginPath();
      c.ellipse(q.x, q.y - 6, 14, 14, 0, (i / 4) * Math.PI * 2 + 0.4, ((i + 1) / 4) * Math.PI * 2 + 0.4);
      c.lineTo(q.x, q.y - 6);
      c.closePath();
      c.fillStyle = cols[i] as string; c.fill();
    }
    c.beginPath(); c.ellipse(q.x, q.y - 6, 14, 14, 0, 0, Math.PI * 2);
    c.strokeStyle = EDGE; c.lineWidth = 1.6; c.stroke();
  }, 4, true);
  plantAt(2124, 596, 1.1);
  plantAt(2124, 744, 0.95);
  plantAt(2464, 752, 0.9);

  // ---- taman rooftop, a storey up
  liftNow = ROOF_LIFT;
  const railRun = (x0: number, y0: number, x1: number, y1: number) => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(2, Math.round(len / 44));
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n;
      const y = y0 + ((y1 - y0) * i) / n;
      box3(c, x - 2.5, y - 2.5, 5, 5, 0, 30, "#2c353d");
    }
    for (const z of [30, 17]) {
      const a = iso(x0, y0, z);
      const b2 = iso(x1, y1, z);
      c.strokeStyle = z === 30 ? "#39434c" : "rgba(140,210,230,0.65)";
      c.lineWidth = z === 30 ? 4.4 : 2.4;
      c.lineCap = "round";
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b2.x, b2.y); c.stroke();
    }
  };
  at(1744, 36, () => railRun(1652, 36, 1840, 36), -20);
  at(1936, 36, () => railRun(1840, 36, 2028, 36), -20);
  at(2028, 140, () => railRun(2028, 36, 2028, 224), 6);
  at(2028, 320, () => railRun(2028, 224, 2028, 412), 6);
  at(1744, 412, () => railRun(1652, 412, 1840, 412), 8);
  at(1936, 412, () => railRun(1840, 412, 2028, 412), 8);
  at(1652, 200, () => railRun(1652, 96, 1652, 300), 4);
  at(1652, 356, () => railRun(1652, 300, 1652, 412), 4);
  const tree = (x: number, y: number, scale = 1) => {
    const q = iso(x, y);
    ellipse(c, q.x + 6, q.y + 5, 34 * scale, 11 * scale, "rgba(30,44,28,0.28)");
    cyl(c, x, y, 17 * scale, 0, 18 * scale, "#6e4f30", "#4a3620");
    c.strokeStyle = "#5d4226"; c.lineWidth = 6 * scale; c.lineCap = "round";
    c.beginPath(); c.moveTo(q.x, q.y - 14 * scale); c.lineTo(q.x + 3, q.y - 52 * scale); c.stroke();
    c.lineWidth = 4 * scale;
    c.beginPath();
    c.moveTo(q.x + 2, q.y - 40 * scale); c.lineTo(q.x - 20 * scale, q.y - 62 * scale);
    c.moveTo(q.x + 3, q.y - 46 * scale); c.lineTo(q.x + 24 * scale, q.y - 68 * scale);
    c.stroke();
    const blobs: Array<[number, number, number, string]> = [
      [-24, -72, 24, "#3f7050"], [22, -78, 26, "#4f7d5a"], [0, -96, 30, "#5d8f66"],
      [-8, -66, 22, "#679a70"], [14, -58, 18, "#3f7050"],
    ];
    for (const [dx, dy, r, col] of blobs) {
      ellipse(c, q.x + dx * scale, q.y + dy * scale, r * scale, r * 0.86 * scale, col);
    }
    c.fillStyle = "rgba(244,169,188,0.9)";
    for (let i = 0; i < 9; i++) {
      ellipse(c, q.x + ((i * 37) % 64 - 32) * scale, q.y - (58 + ((i * 23) % 48)) * scale, 3, 3, "rgba(244,169,188,0.9)");
    }
  };
  at(1744, 80, () => tree(1744, 80, 1.05));
  at(1968, 80, () => tree(1968, 80, 0.92));
  at(1976, 348, () => tree(1976, 348, 1));
  at(1704, 344, () => tree(1704, 344, 0.9));
  const planter = (x: number, y: number, w: number, h: number) => {
    box3(c, x, y, w, h, 0, 17, "#6e4f30");
    planeFloor(c, 17.4, () => {
      box(c, x + 4, y + 4, w - 8, h - 8, "#4a3620", 3);
    });
    const cols = ["#e0654a", "#f2c14e", "#f4a9bc", "#ffffff", "#c97bdb"];
    for (let i = 0; i < Math.floor(w / 15); i++) {
      const q = iso(x + 12 + i * 15, y + h / 2 + ((i * 13) % 9) - 4, 17);
      ellipse(c, q.x, q.y - 8, 10, 8, i % 2 ? "#4f7d5a" : "#5d8f66");
      ellipse(c, q.x - 4, q.y - 14, 3.6, 3.6, cols[i % cols.length] as string);
      ellipse(c, q.x + 5, q.y - 11, 3.2, 3.2, cols[(i + 2) % cols.length] as string);
    }
  };
  at(1732, 58, () => planter(1672, 40, 120, 26), -14);
  at(1948, 58, () => planter(1888, 40, 120, 26), -14);
  at(1724, 390, () => planter(1672, 368, 104, 30));
  at(1908, 392, () => planter(1864, 372, 88, 28));
  at(1846, 220, () => {
    // pergola over the garden table
    for (const [px, py] of [[1784, 168], [1904, 168], [1784, 248], [1904, 248]] as const) {
      box3(c, px, py, 8, 8, 0, 92, "#6e4f30");
    }
    for (let i = 0; i < 7; i++) {
      box3(c, 1776 + i * 22, 162, 9, 100, 92, 6, "#8a6a44");
    }
    box3(c, 1774, 164, 148, 10, 86, 7, "#7d5a36");
    box3(c, 1774, 246, 148, 10, 86, 7, "#7d5a36");
    // vines over one corner
    for (let i = 0; i < 8; i++) {
      const q = iso(1790 + i * 15, 172 + ((i * 29) % 60), 98);
      ellipse(c, q.x, q.y, 13, 8, i % 2 ? "#4f7d5a" : "#679a70");
    }
    shadow3(c, 1816, 196, 60, 42);
    box3(c, 1822, 202, 8, 30, 0, 28, "#5d4226");
    box3(c, 1862, 202, 8, 30, 0, 28, "#5d4226");
    box3(c, 1812, 192, 68, 50, 28, 6, { top: "#c7a173", sw: "#a8845c", se: "#8f6f4a" });
    const mp = iso(1836, 212, 34); mug(c, mp.x, mp.y, "#e0654a");
    const mp2 = iso(1862, 222, 34); mug(c, mp2.x, mp2.y, "#2a9d8f");
    papers(c, 1846, 204, 34.6, 0.2);
  });
  for (const [x, y] of [[1808, 180], [1808, 252]] as const) {
    at(x + 38, y + 10, () => {
      box3(c, x, y, 76, 18, 16, 6, { top: "#c7a173", sw: "#a8845c", se: "#8f6f4a" });
      box3(c, x + 6, y + 3, 8, 12, 0, 16, "#5d4226");
      box3(c, x + 62, y + 3, 8, 12, 0, 16, "#5d4226");
    });
  }
  const stringLights = (pts: Array<[number, number]>) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay] = pts[i] as [number, number];
      const [bx, by] = pts[i + 1] as [number, number];
      const a = iso(ax, ay, 96);
      const b2 = iso(bx, by, 96);
      c.strokeStyle = "rgba(30,36,42,0.75)"; c.lineWidth = 2;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.quadraticCurveTo((a.x + b2.x) / 2, (a.y + b2.y) / 2 + 20, b2.x, b2.y);
      c.stroke();
      for (let j = 1; j < 7; j++) {
        const f = j / 7;
        const x = a.x + (b2.x - a.x) * f;
        const y = a.y + (b2.y - a.y) * f + Math.sin(f * Math.PI) * 20;
        ellipse(c, x, y + 6, 7.5, 7.5, "rgba(255,214,140,0.4)");
        ellipse(c, x, y + 6, 3.4, 4.2, "#ffe3b0");
      }
    }
  };
  at(1800, 150, () => stringLights([[1696, 112], [1788, 172], [1908, 172]]), 40);
  at(1960, 150, () => stringLights([[1908, 172], [1992, 112]]), 40);
  at(1696, 112, () => box3(c, 1692, 108, 8, 8, 0, 96, "#39434c"));
  at(1992, 112, () => box3(c, 1988, 108, 8, 8, 0, 96, "#39434c"));
  at(1976, 183, () => {
    // telescope, pointed at whatever the hour is showing
    const q = iso(1976, 176);
    c.strokeStyle = "#39434c"; c.lineWidth = 4.4; c.lineCap = "round";
    c.beginPath();
    c.moveTo(q.x, q.y - 42); c.lineTo(q.x - 20, q.y + 4);
    c.moveTo(q.x, q.y - 42); c.lineTo(q.x + 20, q.y + 4);
    c.moveTo(q.x, q.y - 42); c.lineTo(q.x, q.y + 8);
    c.stroke();
    c.save();
    c.translate(q.x, q.y - 48);
    c.rotate(-0.62);
    box(c, -34, -8, 72, 16, "#2e4a5e", 7, INK);
    box(c, 30, -10, 12, 20, "#c9a45c", 4, INK);
    box(c, -44, -4, 12, 8, "#161c22", 3);
    c.restore();
  });
  at(1736, 322, () => {
    // a bench facing the city, and a beanbag that escaped the studio
    box3(c, 1704, 312, 64, 20, 16, 6, { top: "#c7a173", sw: "#a8845c", se: "#8f6f4a" });
    box3(c, 1704, 326, 64, 7, 22, 26, "#8a6a44");
    box3(c, 1710, 315, 8, 12, 0, 16, "#5d4226");
    box3(c, 1754, 315, 8, 12, 0, 16, "#5d4226");
  });
  at(1952, 300, () => {
    const q = iso(1952, 300);
    ellipse(c, q.x + 4, q.y + 5, 30, 12, "rgba(30,44,28,0.25)");
    ellipse(c, q.x, q.y - 10, 30, 20, "#2a9d8f");
    c.beginPath(); c.ellipse(q.x, q.y - 10, 30, 20, 0, 0, Math.PI * 2);
    c.strokeStyle = EDGE; c.lineWidth = 1.8; c.stroke();
    ellipse(c, q.x, q.y - 17, 17, 9, "#1f7a6e");
  }, -8);
  plantAt(1684, 180, 0.95);
  plantAt(2000, 260, 0.95);
  liftNow = 0;

  // Wing glass, one square at a time: back and side partitions only,
  // every run stopping at its door, fronts left open so the rooms never
  // stack over each other in the cutaway.
  glassRunY(out, 32, 416, 2104, 66, 0, WING_OFFSET); // worship, west
  glassRunX(out, 2104, 2264, 416, 66, 0, WING_OFFSET); // worship, south of the door
  glassRunX(out, 2328, 2488, 416, 66, 0, WING_OFFSET);
  glassRunX(out, 1648, 2032, 488, 66, 0, WING_OFFSET); // gym, north
  glassRunY(out, 488, 872, 1648, 66, 0, WING_OFFSET); // gym, west
  glassRunY(out, 488, 656, 2032, 66, 0, WING_OFFSET); // gym, east of its door
  glassRunY(out, 720, 872, 2032, 66, 0, WING_OFFSET);
  glassRunX(out, 2104, 2264, 488, 62, 0, WING_OFFSET); // pool, north of the door
  glassRunX(out, 2328, 2488, 488, 62, 0, WING_OFFSET);
  glassRunY(out, 488, 872, 2104, 62, 0, WING_OFFSET); // pool, west

  offsetNow = { x: 0, y: 0 };
  liftNow = 0;
  // Glass sides on the level part of the rear link, then sloped rails
  // down its stairs into the wing corridor.
  glassRunY(out, -120, 32, 512, 42, BACK_LIFT);
  glassRunY(out, -120, 32, 592, 42, BACK_LIFT);
  at(512, -168, () => {
    for (const rx of [512, 592]) {
      const a = iso(rx, -216, 34);
      const b2 = iso(rx, -120, BACK_LIFT + 34);
      c.strokeStyle = "#2c353d"; c.lineWidth = 4.4; c.lineCap = "round";
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b2.x, b2.y); c.stroke();
      c.strokeStyle = "#62d7e8"; c.lineWidth = 2.4;
      c.beginPath(); c.moveTo(a.x, a.y - 3); c.lineTo(b2.x, b2.y - 3); c.stroke();
      for (let i = 0; i <= 4; i++) {
        const y = -216 + i * 24;
        const base = iso(rx, y, elevationAt(552, y));
        c.strokeStyle = "#2c353d"; c.lineWidth = 3.2;
        c.beginPath(); c.moveTo(base.x, base.y); c.lineTo(base.x, base.y - 34); c.stroke();
      }
    }
  }, -20);

  // The list is built in the same order every frame, so the index is a
  // stable name for each piece in the baked-sprite cache.
  out.forEach((e, i) => { e.id = i; });
  return out;
}

// ---------------------------------------------------------------- the people

interface Spot {
  id: string;
  x: number;
  y: number;
  dir: Dir;
  activity: string;
  sit?: boolean;
  typing?: boolean;
  coffee?: boolean;
  min: number;
  max: number;
}

const SPOTS: Spot[] = [
  { id: "kopi", x: 840, y: 132, dir: "up", activity: "Ngopi di sudut kreatif", coffee: true, min: 7, max: 13 },
  { id: "kulkas", x: 1022, y: 134, dir: "up", activity: "Cari camilan", min: 6, max: 10 },
  { id: "kafe", x: 812, y: 162, dir: "down", activity: "Ngemil sebentar", sit: true, min: 10, max: 18 },
  { id: "sofa-kreatif", x: 976, y: 242, dir: "down", activity: "Santai di sofa oranye", sit: true, min: 10, max: 18 },
  { id: "whiteboard", x: 643, y: 80, dir: "up", activity: "Coret-coret ide", min: 8, max: 14 },
  { id: "meeting1", x: 536, y: 112, dir: "down", activity: "Meeting kecil", sit: true, typing: true, min: 12, max: 20 },
  { id: "meeting2", x: 648, y: 112, dir: "down", activity: "Meeting kecil", sit: true, typing: true, min: 12, max: 20 },
  { id: "jendela", x: 468, y: 72, dir: "up", activity: "Lihat kota sebentar", min: 6, max: 11 },
  { id: "lab", x: 230, y: 428, dir: "down", activity: "Cek sampel di lab", min: 8, max: 14 },
  { id: "tangki", x: 362, y: 426, dir: "up", activity: "Lihat tangki hijau", min: 6, max: 11 },
  { id: "robot", x: 212, y: 712, dir: "up", activity: "Lihat lengan robot kerja", min: 8, max: 14 },
  { id: "bengkel", x: 110, y: 786, dir: "up", activity: "Utak-atik di bengkel", min: 8, max: 13 },
  { id: "server", x: 1380, y: 184, dir: "right", activity: "Cek rak server", min: 7, max: 12 },
  { id: "kontrol-atas", x: 1168, y: 252, dir: "up", activity: "Pantau layar kontrol", sit: true, typing: true, min: 10, max: 18 },
  { id: "kontrol-besar", x: 1380, y: 584, dir: "up", activity: "Pantau ruang kontrol", sit: true, typing: true, min: 10, max: 18 },
  { id: "papan", x: 544, y: 716, dir: "up", activity: "Baca papan catatan", min: 6, max: 11 },
  { id: "printer", x: 929, y: 642, dir: "up", activity: "Nunggu printer", min: 6, max: 10 },
  { id: "dispenser", x: 899, y: 410, dir: "up", activity: "Ambil minum", min: 5, max: 9 },
  { id: "kolam", x: 550, y: 450, dir: "up", activity: "Lihat tangki atrium", min: 6, max: 11 },
  { id: "resepsionis", x: 788, y: 538, dir: "up", activity: "Ngobrol di resepsionis", min: 7, max: 12 },
  { id: "mic", x: 1166, y: 572, dir: "right", activity: "Tes mikrofon", min: 7, max: 12 },
  { id: "bean", x: 1052, y: 578, dir: "down", activity: "Rebahan di studio", sit: true, min: 9, max: 16 },
  { id: "meeting-bawah", x: 1232, y: 880, dir: "up", activity: "Meeting di bawah", sit: true, typing: true, min: 11, max: 18 },
  { id: "lounge", x: 1452, y: 866, dir: "down", activity: "Santai di lounge", sit: true, min: 10, max: 20 },
  { id: "arcade", x: 1101, y: 838, dir: "down", activity: "Main arcade sebentar", min: 8, max: 14 },
  { id: "buku", x: 1330, y: 868, dir: "down", activity: "Lihat-lihat buku", min: 7, max: 12 },
  { id: "rapat-cek", x: 620, y: 982, dir: "up", activity: "Siapkan ruang rapat", min: 7, max: 12 },
  // sayap belakang: yang gabut punya pilihan sekarang
  { id: "gym-treadmill", x: 1758, y: 576, dir: "up", activity: "Lari di treadmill", min: 14, max: 24 },
  { id: "gym-treadmill2", x: 1822, y: 576, dir: "up", activity: "Jalan cepat di treadmill", min: 12, max: 22 },
  { id: "gym-sepeda", x: 1888, y: 564, dir: "right", activity: "Sepeda statis", sit: true, min: 12, max: 20 },
  { id: "gym-dumbbell", x: 1900, y: 652, dir: "right", activity: "Angkat dumbbell", min: 10, max: 18 },
  { id: "gym-matras", x: 1741, y: 684, dir: "down", activity: "Peregangan di matras", min: 10, max: 18 },
  { id: "gym-samsak", x: 1852, y: 680, dir: "right", activity: "Latihan sama samsak", min: 9, max: 16 },
  { id: "gym-lapangan", x: 1840, y: 800, dir: "down", activity: "Pemanasan di lapangan kecil", min: 9, max: 16 },
  { id: "renang-1", x: 2232, y: 592, dir: "right", activity: "Berenang", min: 16, max: 28 },
  { id: "renang-2", x: 2352, y: 672, dir: "left", activity: "Ngambang di kolam", min: 16, max: 30 },
  { id: "renang-3", x: 2248, y: 744, dir: "right", activity: "Berenang santai", min: 14, max: 26 },
  { id: "kolam-santai", x: 2210, y: 840, dir: "up", activity: "Santai di pinggir kolam", sit: true, min: 12, max: 22 },
  { id: "kolam-santai2", x: 2338, y: 840, dir: "up", activity: "Jemur sebentar", sit: true, min: 12, max: 20 },
  { id: "kolam-tepi", x: 2384, y: 506, dir: "down", activity: "Duduk di tepi kolam", sit: true, min: 9, max: 16 },
  { id: "rooftop-bangku", x: 1736, y: 318, dir: "up", activity: "Lihat kota dari rooftop", sit: true, min: 12, max: 22 },
  { id: "rooftop-meja", x: 1846, y: 186, dir: "down", activity: "Ngopi di taman rooftop", sit: true, coffee: true, min: 12, max: 22 },
  { id: "rooftop-teleskop", x: 1944, y: 196, dir: "right", activity: "Intip teleskop", min: 8, max: 14 },
  { id: "rooftop-bean", x: 1952, y: 306, dir: "down", activity: "Rebahan di taman rooftop", sit: true, min: 12, max: 22 },
  { id: "rooftop-tanaman", x: 1760, y: 92, dir: "up", activity: "Siram tanaman rooftop", min: 8, max: 14 },
];

for (const spot of SPOTS) {
  if (spot.id === "rapat-cek") spot.y += RAPAT_OFFSET.y;
  else if (/^(gym|renang|kolam|rooftop)-/.test(spot.id)) { spot.x += WING_OFFSET.x; spot.y += WING_OFFSET.y; }
}

export const ROOMS = [
  { id: "atrium", name: "Atrium", x: 800, y: 610 },
  { id: "kerja", name: "Area kerja", x: 380, y: 216 },
  { id: "lab", name: "Lab", x: 362, y: 456 },
  { id: "robotik", name: "Lab Robotik", x: 380, y: 760 },
  { id: "meeting", name: "Ruang meeting", x: 580, y: 256 },
  { id: "kreatif", name: "Kreatif & kopi", x: 896, y: 150 },
  { id: "kontrol", name: "Ruang kontrol", x: 1380, y: 604 },
  { id: "server", name: "Server", x: 1380, y: 264 },
  { id: "studio", name: "Studio ungu", x: 1080, y: 560 },
  { id: "lounge", name: "Meeting & lounge", x: 1460, y: 812 },
  { id: "rapat", name: "Ruang rapat", x: 484, y: 966 + RAPAT_OFFSET.y },
  { id: "ibadah", name: "Masjid", x: 2296 + WING_OFFSET.x, y: 384 + WING_OFFSET.y },
  { id: "gym", name: "Gym", x: 1984 + WING_OFFSET.x, y: 688 + WING_OFFSET.y },
  { id: "kolam-renang", name: "Kolam renang", x: 2296 + WING_OFFSET.x, y: 504 + WING_OFFSET.y },
  { id: "rooftop", name: "Taman rooftop", x: 1840 + WING_OFFSET.x, y: 280 + WING_OFFSET.y },
] as const;

function homeSpot(def: NpcDef): Spot {
  const desk =
    DESKS.find((d) => d.employeeIndex === def.homeIndex) ??
    DESKS.find((d) => d.employeeIndex === 0) ??
    (DESKS[0] as Desk);
  const seat = deskSeat(desk);
  return {
    id: `home-${def.id}`,
    x: seat.x,
    y: seat.y,
    dir: "down",
    activity: def.homeActivity,
    sit: true,
    typing: true,
    min: 18,
    max: 36,
  };
}

interface Person {
  x: number;
  y: number;
  dir: Dir;
  phase: number;
  /** Current walking speed; people ease in and out instead of snapping to full pace. */
  vel: number;
  /** Eased 0..1 walk blend, following vel, so the legs settle as they stop. */
  gait: number;
  path: Pt[];
  sitting: boolean;
  typing: boolean;
  coffeeUntil: number;
  bubbleText: string;
  bubbleUntil: number;
  /** When the bubble on screen was first drawn, for its short entrance. */
  bubbleStartedAt: number;
  bubbleSeenText: string;
  bubbleSeenUntil: number;
  blinkSeed: number;
  activity: string;
}

interface Npc extends Person {
  def: NpcDef;
  timer: number;
  spotId: string;
  arrive: Spot | null;
  holdUntil: number;
  speed: number;
  atHome: boolean;
}

export interface Nearby {
  label: string;
  kind: string;
  id?: string;
}

/** The eight employee chairs in the ruang rapat; the player takes the east end. */
const MEETING_SEATS: Array<{ x: number; y: number; dir: Dir }> = [
  { x: 384, y: 986, dir: "down" },
  { x: 448, y: 986, dir: "down" },
  { x: 512, y: 986, dir: "down" },
  { x: 576, y: 986, dir: "down" },
  { x: 416, y: 1132, dir: "up" },
  { x: 480, y: 1132, dir: "up" },
  { x: 544, y: 1132, dir: "up" },
  { x: 312, y: 1056, dir: "right" },
];

for (const seat of MEETING_SEATS) seat.y += RAPAT_OFFSET.y;

export interface GameCallbacks {
  onTalk: (npcId: string) => void;
  onOpenNotes: () => void;
  onOpenMeeting: () => void;
  onToast: (message: string) => void;
  onRoomFocus: (roomId: string | null) => void;
}

/**
 * Every room in the denah has a 3D interior now. Nobody teleports in
 * from the floor, though: a room is clicked first — three quick clicks
 * zoom to it, exactly like tahap 2 — and only the zoom panel's Masuk
 * button opens the interior. The scenes themselves live in room3d.ts
 * and are only built while somebody is inside.
 */
export const INTERIOR_ROOMS = [
  "kerja", "lab", "robotik", "meeting", "kreatif", "kontrol-belakang",
  "server", "studio", "kontrol-besar", "lounge", "rapat", "meja-depan",
  "atrium", "ibadah", "gym", "kolam-renang", "rooftop",
] as const;
export type InteriorRoomId = (typeof INTERIOR_ROOMS)[number];
export const hasInterior = (roomId: string): roomId is InteriorRoomId =>
  (INTERIOR_ROOMS as readonly string[]).includes(roomId);

/** One person really standing in a room, for the 3D interior. */
export interface InteriorPerson {
  id: string;
  name: string;
  isPlayer: boolean;
  look: Appearance;
  /** World coordinates, exactly where the isometric office has them. */
  x: number;
  y: number;
  /** Where they face in the world, so the interior can pick the sprite
   *  that matches the orbiting camera instead of the isometric one. */
  facing: { x: number; y: number };
  pose: Pose;
  activity: string;
}

/** Everything the interior needs from the living office, per frame. */
export interface InteriorState {
  t: number;
  people: InteriorPerson[];
  /** False in v0.1, so the lab arms only idle gently. */
  labWorking: boolean;
  /** The siang-malam state on screen right now, easing included, so the
   *  interior and the office are always lit by the same hour. */
  lighting: {
    overlay: readonly [number, number, number];
    alpha: number;
    glow: number;
    skyTop: readonly [number, number, number];
    skyBottom: readonly [number, number, number];
  };
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(arr: T[]): T | undefined => arr[Math.floor(Math.random() * arr.length)];

/**
 * Face where the walk goes ON SCREEN, not along a world axis. The old
 * world-axis rule showed an employee's back while they walked straight
 * right across the screen (a world diagonal), which read as walking
 * backwards. Mostly-horizontal screen movement gets a profile, mostly
 * vertical gets front or back, and the current choice is sticky so a
 * diagonal stroll does not flicker between sprites.
 */
function faceToward(p: Person, x: number, y: number) {
  const dx = x - p.x;
  const dy = y - p.y;
  if (Math.hypot(dx, dy) < 0.5) return;
  const sx = (dx - dy) * ISO_KX;
  const sy = (dx + dy) * ISO_KY;
  const ratio = Math.abs(sx) / Math.max(0.001, Math.abs(sy));
  const wasSide = p.dir === "left" || p.dir === "right";
  const side = wasSide ? ratio > 1.0 : ratio > 1.5;
  p.dir = side ? (sx > 0 ? "right" : "left") : sy > 0 ? "down" : "up";
}

/**
 * Walk-cycle turns per world pixel. A full turn is two steps, so this is
 * a step every ~46 pixels — about two steps a second at a stroll. The
 * old 0.24 ran the cycle three and a half times too fast: nine bounces
 * a second, which is most of why the walking looked aneh.
 */
const STEP_PHASE = 0.068;

/**
 * Room zoom is deliberately a triple click: every click still walks the player
 * to that point, and only the third click in a row on the same room
 * zooms. The window is between clicks, generous enough for a phone tap
 * while the camera is following the player.
 */
const ROOM_ZOOM_CLICK_WINDOW_MS = 1200;

/**
 * Walk along the path like a person: ease up to pace, slow for sharp
 * corners, and settle to a stop at the end instead of halting mid-stride.
 * Returns true when the path just finished.
 */
function followPath(p: Person, cruise: number, dt: number): boolean {
  const decel = cruise * 5.5;
  // How far is left, and how fast may we be going given the corners ahead?
  let distLeft = 0;
  let cap = cruise;
  let prev: Pt = p;
  for (let i = 0; i < p.path.length; i++) {
    const at = p.path[i] as Pt;
    const seg = Math.hypot(at.x - prev.x, at.y - prev.y);
    distLeft += seg;
    const next = p.path[i + 1];
    if (next && seg > 1) {
      const out = Math.hypot(next.x - at.x, next.y - at.y);
      if (out > 1) {
        const dot = ((at.x - prev.x) * (next.x - at.x) + (at.y - prev.y) * (next.y - at.y)) / (seg * out);
        const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
        if (angle > 0.45) {
          const cornerSpeed = cruise * Math.max(0.36, 1 - 0.58 * Math.sin(angle / 2));
          cap = Math.min(cap, Math.sqrt(cornerSpeed * cornerSpeed + 2 * decel * distLeft));
        }
      }
    }
    prev = at;
  }
  if (distLeft < 1.5) {
    p.path = [];
    p.vel = 0;
    return true;
  }
  const braking = Math.sqrt(2 * decel * Math.max(0, distLeft - 1));
  const desired = Math.min(cap, Math.max(braking, 16));
  p.vel += Math.max(-decel * dt, Math.min(cruise * 4.2 * dt, desired - p.vel));

  let remaining = p.vel * dt;
  while (remaining > 0 && p.path.length) {
    const target = p.path[0] as Pt;
    const dx = target.x - p.x;
    const dy = target.y - p.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1.5) {
      p.path.shift();
      continue;
    }
    faceToward(p, target.x, target.y);
    const step = Math.min(dist, remaining);
    p.x += (dx / dist) * step;
    p.y += (dy / dist) * step;
    p.phase += step * STEP_PHASE;
    remaining -= step;
    if (step >= dist) p.path.shift();
  }
  if (p.path.length === 0) p.vel = 0;
  return p.path.length === 0;
}

/** Polling and the full-history fetch hand back fresh objects with the
 *  same contents. Comparing values keeps an unchanged office from
 *  repainting itself just because the network answered. */
function sameProfile(a: OfficeProfile, b: OfficeProfile): boolean {
  return (
    a.displayName === b.displayName &&
    a.officeName === b.officeName &&
    a.status === b.status &&
    a.worship === b.worship &&
    a.prayerCity === b.prayerCity &&
    a.skin === b.skin &&
    a.hairStyle === b.hairStyle &&
    a.hairColor === b.hairColor &&
    a.shirt === b.shirt &&
    a.pants === b.pants &&
    a.accessory === b.accessory &&
    a.sprite === b.sprite &&
    a.imageUrl === b.imageUrl
  );
}

export class OfficeGame {
  private canvas: HTMLCanvasElement;
  private ctx: Ctx;
  private callbacks: GameCallbacks;
  private profile: OfficeProfile;
  private notes: BoardNote[] = [];
  private working: Record<string, string> = {};
  private meetingActive = false;
  private raf = 0;
  private last = 0;
  private t = 0;
  private keys = new Set<string>();
  private cam = { x: 0, y: 340 }; // isometric screen coordinates
  private camReady = false;
  private view = { w: 800, h: 600, scale: 1 };
  private bubbleTimer = 5;
  private scheduled: Array<{ at: number; run: () => void }> = [];
  private playerAfter: (() => void) | null = null;
  private followNpcId: string | null = null;
  private ro: ResizeObserver | null = null;
  private destroyed = false;
  /** Baked denah tiles by cell id, filled in idle time after the first
   *  frame. A missing cell is drawn live, never left blank. */
  private bgTiles = new Map<string, HTMLCanvasElement>();
  private bgKey = "";
  private skyCache: { key: string; img: HTMLCanvasElement } | null = null;
  private dpr = 1;
  /** Baked static furniture by entity id; null = does not fit the bake
   *  window, so it is simply drawn live. */
  private spriteCache = new Map<number, BakedSprite | null>();
  private spriteKey = "";
  private probe: HTMLCanvasElement | null = null;
  /** The warmup: denah cells and static furniture still waiting for an
   *  idle slice, plus the scene they must be baked from. Only work the
   *  camera can see is baked, nearest first, so GPU memory stays where
   *  the old in-frame bake kept it and dragging to a new wing queues
   *  that wing by itself. */
  private warmupTiles: BackgroundTile[] = [];
  private warmupFurniture: Entity[] = [];
  private warmupScene: Scene | null = null;
  private warmupNeedsQueue = true;
  private warmupCancel: (() => void) | null = null;
  private warmupSliceCount = 0;
  private firstFramePainted = false;
  private walkingCancel: (() => void) | null = null;
  private unsubscribeCharacterImages: (() => void) | null = null;
  /** Debug override for the siang-malam cycle; null follows the real clock. */
  private forcedHour: number | null = null;
  /** The room the camera is zoomed into, if any. */
  private focusedRoomId: string | null = null;
  /** Quick clicks building toward a room zoom; movement never waits for it. */
  private roomClickSequence: { roomId: string; count: number; lastAt: number } | null = null;
  private hoveredRoomId: string | null = null;
  /** The room the spotlight is cut for; kept while the shadow fades out. */
  private dimRoomId: string | null = null;
  private focusAlpha = 0;
  /** The scale on screen right now, easing between office and room. */
  private displayScale: number | null = null;
  /**
   * Manual office zoom as a fraction of the normal close view. It only
   * ever goes down from 1: the owner asked for a way out to the whole building,
   * with the current close view (and the separate room zoom) left as the
   * closest the camera gets.
   */
  private officeZoom = 1;
  /**
   * Where the owner has dragged the camera, in isometric coordinates. While
   * this is set the camera is his: it does not drift back to the player
   * until they ask it to, zooms into a room, or takes the keyboard.
   */
  private manualCam: Pt | null = null;
  private panVelocity: Pt = { x: 0, y: 0 };
  /** One pointer press, until it proves itself a click or a drag. */
  private pointerPress: {
    id: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    lastAt: number;
    dragged: boolean;
  } | null = null;
  /** Every finger currently on the canvas, so two of them can pinch. */
  private activePointers = new Map<number, Pt>();
  private pinch: { ids: [number, number]; startDistance: number; startZoom: number } | null = null;
  /** True while the 3D interior is open: the office keeps living, but
   *  nobody paints it, so the phone only ever draws one scene. */
  private interiorActive = false;
  private visualQuality: VisualQuality = "otomatis";
  private framePacer: FramePacer = createFramePacer(visualProfile("otomatis").fps);
  private adaptiveResolution: AdaptiveResolution = createAdaptiveResolution("otomatis");
  private documentHidden = typeof document !== "undefined" && document.hidden;
  /** A large sheet covers the office: its loop stops until the sheet closes. */
  private panelPaused = false;
  /** The shell's motion setting: bubbles stand still when this is on. */
  private reducedMotion = false;
  private renderDirty = true;
  private lastRenderAt = 0;
  private lastActiveRenderAt = 0;
  private resizeTimer: ReturnType<typeof setTimeout> | null = null;
  /** The lighting on screen right now, easing toward the hour's colours. */
  private lighting: DayLighting = lightingForHour(new Date().getHours() + new Date().getMinutes() / 60);

  player: Person = {
    x: 800, y: 612, dir: "down", phase: 0, vel: 0, gait: 0, path: [], sitting: false, typing: false,
    coffeeUntil: 0, bubbleText: "", bubbleUntil: 0, bubbleStartedAt: 0, bubbleSeenText: "", bubbleSeenUntil: 0, blinkSeed: 1.3, activity: "Baru sampai kantor",
  };
  npcs: Npc[] = [];

  constructor(
    canvas: HTMLCanvasElement,
    profile: OfficeProfile,
    callbacks: GameCallbacks,
    employees: NpcDef[] = [],
    visualQuality: VisualQuality = "otomatis",
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("canvas tidak tersedia");
    this.ctx = ctx;
    this.profile = { ...profile };
    setWorshipLayout(profile.worship);
    this.callbacks = callbacks;
    this.visualQuality = normalizeVisualQuality(visualQuality);
    const visual = visualProfile(this.visualQuality);
    this.framePacer = createFramePacer(visual.fps);
    this.adaptiveResolution = createAdaptiveResolution(this.visualQuality);
    setBakeScale(visual.bakeScale);

    this.npcs = employees.slice(0, MAX_EMPLOYEES).map((def, i) => this.makeNpc(def, i));
    this.cam = iso(this.player.x, this.player.y, -10);

    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerCancel);
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    canvas.addEventListener("wheel", this.onWheel, { passive: false });
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.ro = new ResizeObserver(() => this.scheduleResize());
    this.ro.observe(canvas);
    this.unsubscribeCharacterImages = subscribeCharacterImages(() => {
      if (this.destroyed) return;
      // A sheet landing mid warmup does not force one more heavy live
      // repaint: the idle render that follows the visible bake picks
      // the real sprites up. Any real movement renders them at once.
      if (!this.firstFramePainted || !this.warmupVisiblePending()) {
        this.renderDirty = true;
      }
      this.scheduleLoop();
    });
    this.resize();
    this.last = performance.now();
    this.scheduleLoop();
  }

  destroy() {
    this.destroyed = true;
    this.stopLoop();
    this.cancelWarmupSlice();
    this.walkingCancel?.();
    this.walkingCancel = null;
    this.unsubscribeCharacterImages?.();
    this.unsubscribeCharacterImages = null;
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeTimer = null;
    this.ro?.disconnect();
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerCancel);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.removeEventListener("wheel", this.onWheel);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
  }

  private onVisibilityChange = () => {
    this.documentHidden = document.hidden;
    if (this.documentHidden) {
      this.stopLoop();
      this.cancelWarmupSlice();
      this.keys.clear();
      return;
    }
    this.last = performance.now();
    this.framePacer.reset();
    this.renderDirty = true;
    this.scheduleLoop();
    this.scheduleWarmup();
  };

  /** One loop, ever: scheduling while a frame is pending does nothing. */
  private scheduleLoop() {
    if (this.destroyed || this.raf) return;
    const state = visualLoopState({
      hidden: this.documentHidden,
      panelPaused: this.panelPaused,
      interiorActive: this.interiorActive,
    });
    if (!state.runLoop) return;
    this.raf = requestAnimationFrame(this.frame);
  }

  private stopLoop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  /**
   * Whether anything on screen is really moving. Blinking, typing, the
   * player ring and the wall clock are ambient: when nobody walks and the
   * camera is settled they are repainted at the idle cadence, not at the
   * full frame rate.
   */
  private sceneActive(before: { x: number; y: number; scale: number; focusAlpha: number }): boolean {
    if (this.keys.size || this.pointerPress || this.pinch || this.meetingActive) return true;
    if (Math.abs(this.panVelocity.x) > 2 || Math.abs(this.panVelocity.y) > 2) return true;
    if (
      Math.abs(this.cam.x - before.x) > 0.05 ||
      Math.abs(this.cam.y - before.y) > 0.05 ||
      Math.abs(this.view.scale - before.scale) > 0.0005 ||
      Math.abs(this.focusAlpha - before.focusAlpha) > 0.002
    ) return true;
    return [this.player, ...this.npcs].some(
      (person) =>
        person.path.length > 0 ||
        Math.abs(person.vel) > 0.5 ||
        person.gait > 0.02 ||
        // A bubble's entrance or exit only: two short bounded windows,
        // never the readable middle, so idle cadence still rules.
        this.bubbleMoving(person),
    );
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (this.destroyed) return;
    const state = visualLoopState({
      hidden: this.documentHidden,
      panelPaused: this.panelPaused,
      interiorActive: this.interiorActive,
    });
    if (!state.runLoop) return;
    if (this.framePacer.due(now)) {
      const started = performance.now();
      const before = {
        x: this.cam.x,
        y: this.cam.y,
        scale: this.view.scale,
        focusAlpha: this.focusAlpha,
      };
      // A frame timestamp can predate the constructor; a negative dt would
      // fling the easing camera far away from the office. The ceiling
      // follows the chosen FPS so Light mode does not run in slow motion.
      const maxDt = Math.max(0.05, (this.framePacer.interval * 1.8) / 1000);
      const dt = Math.max(0, Math.min(maxDt, (now - this.last) / 1000));
      this.last = now;
      this.update(dt);
      if (state.renderOffice) {
        const profile = visualProfile(this.visualQuality);
        const active = this.renderDirty || this.sceneActive(before);
        const idleDue = now - this.lastRenderAt >= 1000 / profile.idleFps;
        // Baking no longer counts as activity. While the visible denah
        // and furniture are still warming up behind the first frame, an
        // unchanged office is not repainted live at the idle cadence:
        // the frame already on screen stays, and the idle slices get
        // the whole budget. Movement, a drag, or a real change still
        // renders at once, live where the bake has not reached.
        if (active || (idleDue && !this.warmupVisiblePending())) {
          this.render();
          this.renderDirty = false;
          this.lastRenderAt = now;
          if (!this.firstFramePainted) {
            this.firstFramePainted = true;
            this.afterFirstFrame();
          }
          if (active) {
            const sinceActive = this.lastActiveRenderAt ? now - this.lastActiveRenderAt : 0;
            this.lastActiveRenderAt = now;
            const changed = this.adaptiveResolution.observe({
              workMs: performance.now() - started,
              // A return from idle is not a slow frame.
              intervalMs: sinceActive > 0 && sinceActive < 250 ? sinceActive : 0,
              targetMs: this.framePacer.interval,
            });
            if (changed) this.resize(true);
          }
        }
      }
    }
    this.scheduleLoop();
  };

  private bubbleMoving(person: Person): boolean {
    if (this.reducedMotion || !person.bubbleText || this.t >= person.bubbleUntil) return false;
    if (person.bubbleSeenText !== person.bubbleText || person.bubbleSeenUntil !== person.bubbleUntil) {
      return true;
    }
    return bubbleMotion({
      now: this.t,
      startedAt: person.bubbleStartedAt,
      until: person.bubbleUntil,
    }).moving;
  }

  /** The owner's motion setting, from the shell. The office itself keeps
   *  living; only the bubble pop and typing dots stand still. */
  setReducedMotion(reduced: boolean) {
    if (this.reducedMotion === reduced) return;
    this.reducedMotion = reduced;
    this.renderDirty = true;
  }

  /** A large panel covers the office, so the office loop stops outright. */
  setRenderPaused(paused: boolean) {
    if (this.panelPaused === paused) return;
    this.panelPaused = paused;
    if (paused) {
      this.stopLoop();
      this.cancelWarmupSlice();
      this.keys.clear();
      return;
    }
    this.last = performance.now();
    this.framePacer.reset();
    this.renderDirty = true;
    this.scheduleLoop();
    this.scheduleWarmup();
  }

  setVisualQuality(quality: VisualQuality) {
    const next = normalizeVisualQuality(quality);
    if (next === this.visualQuality) return;
    this.visualQuality = next;
    const profile = visualProfile(next);
    this.framePacer = createFramePacer(profile.fps);
    this.adaptiveResolution = createAdaptiveResolution(next);
    setBakeScale(profile.bakeScale);
    this.bgTiles.clear();
    this.bgKey = "";
    this.skyCache = null;
    this.spriteCache.clear();
    this.spriteKey = "";
    this.warmupTiles = [];
    this.warmupFurniture = [];
    this.warmupNeedsQueue = true;
    this.renderDirty = true;
    this.lastActiveRenderAt = 0;
    this.resize(true);
    this.scheduleLoop();
  }

  setProfile(profile: OfficeProfile) {
    if (sameProfile(this.profile, profile)) return;
    this.profile = { ...profile };
    setWorshipLayout(profile.worship);
    this.renderDirty = true;
  }

  private makeNpc(def: NpcDef, index: number, atHome = true): Npc {
    const home = homeSpot(def);
    return {
      def,
      x: atHome ? home.x : 800 + (index % 3) * 34 - 34,
      y: atHome ? home.y : 692 + Math.floor(index / 3) * 28,
      dir: atHome ? home.dir : "down",
      phase: index * 1.7,
      vel: 0,
      gait: 0,
      path: [],
      sitting: atHome && Boolean(home.sit),
      typing: atHome && Boolean(home.typing),
      coffeeUntil: 0,
      bubbleText: "",
      bubbleUntil: 0,
      bubbleStartedAt: 0,
      bubbleSeenText: "",
      bubbleSeenUntil: 0,
      blinkSeed: index * 0.9 + 0.4,
      activity: atHome ? home.activity : "Baru masuk kantor",
      timer: 14 + index * 6,
      spotId: atHome ? home.id : "atrium",
      arrive: null,
      holdUntil: 0,
      speed: rand(94, 116),
      atHome,
    };
  }

  /**
   * Replace the hired team without rebuilding the office. Existing people
   * keep their feet and current walk; somebody newly added appears in the
   * atrium and walks to their own workstation.
   */
  setEmployees(defs: NpcDef[]) {
    const next = defs.slice(0, MAX_EMPLOYEES);
    if (JSON.stringify(next) === JSON.stringify(this.npcs.map((npc) => npc.def))) return;
    const existing = new Map(this.npcs.map((npc) => [npc.def.id, npc]));
    this.npcs = next.map((def, index) => {
      const old = existing.get(def.id);
      if (old) {
        old.def = def;
        return old;
      }
      const npc = this.makeNpc(def, index, false);
      npc.bubbleText = `Halo! Aku ${def.name}.`;
      npc.bubbleUntil = this.t + 5;
      this.sendNpc(npc, homeSpot(def));
      return npc;
    });
    if (this.followNpcId && !this.npcs.some((npc) => npc.def.id === this.followNpcId)) {
      this.followNpcId = null;
    }
    this.renderDirty = true;
  }

  /** Force the siang-malam cycle to an hour (debug), or null for real time. */
  setForcedHour(hour: number | null) {
    this.forcedHour = hour;
    this.renderDirty = true;
  }

  /** Zoom the camera into one room; the office keeps living around it. */
  focusRoom(id: string) {
    if (!roomZoneById(id) || this.meetingActive) return;
    this.manualCam = null;
    this.panVelocity = { x: 0, y: 0 };
    this.setRoomFocus(id);
  }

  /** Hand the camera back to the player after a manual drag. */
  returnCameraToPlayer() {
    this.manualCam = null;
    this.panVelocity = { x: 0, y: 0 };
    this.pointerPress = null;
    this.activePointers.clear();
    this.pinch = null;
    this.canvas.style.cursor = "";
  }

  /** Zoom the office out or back in, never closer than the normal view. */
  zoomOfficeBy(factor: number) {
    this.setOfficeZoom(this.effectiveOfficeZoom() * factor);
  }

  /** Pull right back until the whole diorama fits between the HUD bars. */
  showFullOffice() {
    this.setOfficeZoom(this.minOfficeZoom());
  }

  /** Back to the full office, following the player again. */
  clearRoomFocus() {
    this.roomClickSequence = null;
    if (this.focusedRoomId) this.setRoomFocus(null);
  }

  private setRoomFocus(id: string | null) {
    this.roomClickSequence = null;
    if (this.focusedRoomId === id) return;
    this.focusedRoomId = id;
    if (id) this.dimRoomId = id;
    this.callbacks.onRoomFocus(id);
  }

  /** Walk the player into a room without leaving its zoom. */
  walkToRoom(id: string) {
    const zone = roomZoneById(id);
    if (!zone || this.meetingActive) return;
    this.roomClickSequence = null;
    this.followNpcId = null;
    this.walkPlayerTo({ ...zone.entry }, null);
  }

  /**
   * The 3D interior opened or closed. The simulation never stops —
   * people keep walking, tasks keep running, the hour keeps moving —
   * only the isometric painting pauses while the interior is on screen.
   */
  setInteriorActive(active: boolean) {
    this.interiorActive = active;
    this.roomClickSequence = null;
    if (active) {
      this.cancelWarmupSlice();
      this.keys.clear();
      this.hoveredRoomId = null;
      this.pointerPress = null;
      this.activePointers.clear();
      this.pinch = null;
      this.panVelocity = { x: 0, y: 0 };
    } else {
      this.renderDirty = true;
    }
    this.scheduleLoop();
    if (!active) this.scheduleWarmup();
  }

  /**
   * Who is really inside one room right now, where their feet are, which
   * way they face in the world, and the siang-malam light on screen.
   * The interior reads this every frame, so nobody in there is a prop:
   * people walk in, check a tank or a rack, and walk out again.
   */
  interiorState(roomId: InteriorRoomId): InteriorState {
    const facingOf = (person: Person): { x: number; y: number } => {
      const next = person.path[0];
      if (next && person.vel > 4) {
        const dx = next.x - person.x;
        const dy = next.y - person.y;
        const len = Math.hypot(dx, dy);
        if (len > 1) return { x: dx / len, y: dy / len };
      }
      // Standing sprites face a screen direction; on the isometric floor
      // those are the four world diagonals.
      const d = Math.SQRT1_2;
      return person.dir === "down"
        ? { x: d, y: d }
        : person.dir === "up"
          ? { x: -d, y: -d }
          : person.dir === "right"
            ? { x: d, y: -d }
            : { x: -d, y: d };
    };
    const poseOf = (person: Person, isPlayer: boolean): Pose => ({
      dir: person.dir,
      phase: person.phase,
      gait: person.gait,
      pace: person.vel / 105,
      moving: person.path.length > 0 || (isPlayer && this.keys.size > 0 && !person.sitting),
      sitting: person.sitting,
      typing: person.typing && person.path.length === 0,
      coffee: this.t < person.coffeeUntil && !person.typing,
      blink: (this.t + person.blinkSeed) % 3.7 < 0.13,
      time: this.t + person.blinkSeed,
    });
    const people: InteriorPerson[] = [];
    if (roomAtPoint(this.player.x, this.player.y)?.id === roomId) {
      people.push({
        id: "player",
        name: this.profile.displayName,
        isPlayer: true,
        look: this.profile,
        x: this.player.x,
        y: this.player.y,
        facing: facingOf(this.player),
        pose: poseOf(this.player, true),
        activity: this.player.activity,
      });
    }
    for (const npc of this.npcs) {
      if (roomAtPoint(npc.x, npc.y)?.id !== roomId) continue;
      people.push({
        id: npc.def.id,
        name: npc.def.name,
        isPlayer: false,
        look: npc.def.look,
        x: npc.x,
        y: npc.y,
        facing: facingOf(npc),
        pose: poseOf(npc, false),
        activity: this.activityFor(npc),
      });
    }
    return {
      t: this.t,
      people,
      labWorking: false,
      lighting: {
        overlay: this.lighting.overlay,
        alpha: this.lighting.alpha,
        glow: this.lighting.glow,
        skyTop: this.lighting.skyTop,
        skyBottom: this.lighting.skyBottom,
      },
    };
  }

  /** The clock the office lives by: the HUD's real time, unless forced. */
  private officeDate(): Date {
    const date = new Date();
    if (this.forcedHour !== null) {
      date.setHours(Math.floor(this.forcedHour), Math.round((this.forcedHour % 1) * 60), 0, 0);
    }
    return date;
  }
  setNotes(notes: BoardNote[]) {
    if (
      notes.length === this.notes.length &&
      notes.every((note, i) => note.text === this.notes[i]?.text && note.color === this.notes[i]?.color)
    ) return;
    this.notes = notes;
    this.renderDirty = true;
  }

  /**
   * Employees with a real task running: they head back to their own desk
   * (or studio, or lobby post) and stay there working until it is done.
   */
  setWorking(working: Record<string, string>) {
    const keys = Object.keys(working);
    if (
      keys.length === Object.keys(this.working).length &&
      keys.every((key) => this.working[key] === working[key])
    ) return;
    this.working = working;
    this.renderDirty = true;
  }

  private sendToWork(npc: Npc) {
    const home = homeSpot(npc.def);
    this.sendNpc(npc, { ...home, activity: this.working[npc.def.id] ?? home.activity, min: 9999, max: 9999 });
  }

  /** Call the whole team into the ruang rapat and take the end chair. */
  startMeeting() {
    if (this.meetingActive) return;
    this.meetingActive = true;
    this.officeZoom = 1;
    this.returnCameraToPlayer();
    this.clearRoomFocus();
    this.hoveredRoomId = null;
    this.followNpcId = null;
    this.npcs.forEach((npc, index) => {
      const seat = MEETING_SEATS[index];
      if (!seat) return;
      npc.holdUntil = 0;
      npc.bubbleUntil = 0;
      this.sendNpc(npc, {
        id: `rapat-${npc.def.id}`, x: seat.x, y: seat.y, dir: seat.dir,
        activity: "Rapat tim", sit: true, min: 9999, max: 9999,
      });
    });
    this.walkPlayerTo({ x: 652, y: 1056 + RAPAT_OFFSET.y }, () => {
      this.player.dir = "left";
      this.player.sitting = true;
      this.player.typing = false;
      this.player.activity = "Mimpin rapat";
    });
  }

  /** Meeting over: everyone drifts back to their day. */
  endMeeting() {
    if (!this.meetingActive) return;
    this.meetingActive = false;
    this.player.sitting = false;
    this.player.activity = "Di ruang rapat";
    for (const npc of this.npcs) {
      npc.holdUntil = 0;
      npc.bubbleUntil = 0;
      npc.timer = rand(0.4, 4);
    }
  }

  /**
   * Coalesce a burst of ResizeObserver callbacks into one canvas resize.
   * Reallocating a full-screen canvas for every intermediate window size
   * is needless GPU churn; the latest size is read when the timer fires.
   */
  private scheduleResize() {
    if (this.resizeTimer) return;
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = null;
      this.resize();
    }, 60);
  }

  private resize(force = false) {
    const rect = this.canvas.getBoundingClientRect();
    // A momentary zero size during a layout change must not poison the camera.
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = canvasPixelRatio({
      quality: this.visualQuality,
      width: rect.width,
      height: rect.height,
      devicePixelRatio: window.devicePixelRatio || 1,
      adaptiveScale: this.adaptiveResolution.scale,
    });
    const nextW = Math.max(1, Math.round(rect.width * dpr));
    const nextH = Math.max(1, Math.round(rect.height * dpr));
    // Setting canvas.width wipes the canvas even when nothing changed,
    // and panels opening and closing can poke the ResizeObserver.
    if (!force && this.canvas.width === nextW && this.canvas.height === nextH &&
        Math.abs(this.view.w - rect.width) < 1 && Math.abs(this.view.h - rect.height) < 1) return;
    this.dpr = dpr;
    if (this.canvas.width !== nextW) this.canvas.width = nextW;
    if (this.canvas.height !== nextH) this.canvas.height = nextH;
    this.view.w = rect.width;
    this.view.h = rect.height;
    this.view.scale = this.displayScale ?? this.baseScale();
    this.renderDirty = true;
  }

  /**
   * The enlarged office no longer pretends to fit on one screen. This
   * scale keeps people and furniture comfortably readable on a phone or
   * a desktop, and the rest of the building is reached by dragging the
   * camera (or by letting it follow the player). It is still capped
   * around one projected pixel per CSS pixel, so the baked art stays
   * readable without making the device paint a heavier scene.
   */
  private baseScale(): number {
    const { w, h } = this.view;
    if (w < 10 || h < 10) return 1;
    const desired = w < 700 ? h / 880 : Math.max(w / 1600, h / 980);
    return Math.min(1.08, Math.max(0.78, desired));
  }

  /**
   * The scale at which the whole diorama fits on the stage. The top bar,
   * sidebar, and phone bottom bar live outside the canvas now, so the
   * only reserve left is the chat composer along the bottom edge.
   */
  private fullOfficeScale(): number {
    const { w, h } = this.view;
    return Math.min(
      Math.max(40, w - 20) / (ISO_BOUNDS.maxX - ISO_BOUNDS.minX),
      Math.max(40, h - 84) / (ISO_BOUNDS.maxY - ISO_BOUNDS.minY),
    );
  }

  private minOfficeZoom(base = this.baseScale()): number {
    return Math.min(1, this.fullOfficeScale() / Math.max(0.1, base));
  }

  private effectiveOfficeZoom(base = this.baseScale()): number {
    return Math.min(1, Math.max(this.minOfficeZoom(base), this.officeZoom));
  }

  private officeScale(base = this.baseScale()): number {
    return base * this.effectiveOfficeZoom(base);
  }

  /**
   * Change the manual office zoom. The ceiling is always the normal close
   * view; the floor is the full building. A pinch or wheel anchor keeps
   * the floor under the fingers or cursor in place while the scale moves.
   */
  private setOfficeZoom(next: number, anchor?: Pt, immediate = false) {
    if (this.focusedRoomId || this.meetingActive || this.interiorActive || !Number.isFinite(next)) return;
    const base = this.baseScale();
    const before = this.effectiveOfficeZoom(base);
    const clamped = Math.min(1, Math.max(this.minOfficeZoom(base), next));
    this.officeZoom = clamped;
    if (Math.abs(clamped - before) < 0.0005) return;
    const targetScale = base * clamped;
    if (anchor) {
      const rect = this.canvas.getBoundingClientRect();
      const offset = {
        x: anchor.x - rect.left - rect.width / 2,
        y: anchor.y - rect.top - rect.height / 2,
      };
      const currentScale = Math.max(0.1, this.view.scale);
      const world = {
        x: this.cam.x + offset.x / currentScale,
        y: this.cam.y + offset.y / currentScale,
      };
      this.manualCam = this.clampCamera(
        { x: world.x - offset.x / targetScale, y: world.y - offset.y / targetScale },
        targetScale,
      );
      this.cam = { ...this.manualCam };
      this.panVelocity = { x: 0, y: 0 };
    }
    if (immediate) {
      this.displayScale = targetScale;
      this.view.scale = targetScale;
    }
    this.renderDirty = true;
  }

  /** Keep a camera centre inside the building at a given scale. */
  private clampCamera(point: Pt, scale = this.view.scale): Pt {
    const safeScale = Math.max(0.1, scale);
    const viewW = this.view.w / safeScale;
    const viewH = this.view.h / safeScale;
    const clampAxis = (v: number, view: number, min: number, max: number) =>
      view >= max - min ? (min + max) / 2 : Math.min(max - view / 2, Math.max(min + view / 2, v));
    return {
      x: clampAxis(point.x, viewW, ISO_BOUNDS.minX, ISO_BOUNDS.maxX),
      y: clampAxis(point.y, viewH, ISO_BOUNDS.minY, ISO_BOUNDS.maxY),
    };
  }

  /** A pointer event in isometric screen coordinates. */
  private screenPoint(e: PointerEvent): Pt {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: this.cam.x + (e.clientX - rect.left - rect.width / 2) / this.view.scale,
      y: this.cam.y + (e.clientY - rect.top - rect.height / 2) / this.view.scale,
    };
  }

  /** The frontmost employee under a screen point, if any. */
  private npcAt(sx: number, sy: number): Npc | null {
    return this.npcs
      .filter((n) => {
        const q = iso(n.x, n.y);
        const qy = q.y - elevationAt(n.x, n.y);
        return Math.abs(q.x - sx) < 31 && sy > qy - 92 && sy < qy + 12;
      })
      .sort((a, b) => b.x + b.y - (a.x + a.y))[0] ?? null;
  }

  private boardAt(sx: number, sy: number): boolean {
    const board = iso(544, 672, 58);
    return Math.abs(sx - board.x) < 84 && Math.abs(sy - board.y) < 52;
  }

  /** A room label under the point; front labels win, touch gets padding. */
  private roomLabelHitAt(sx: number, sy: number): RoomHit | null {
    const c = this.ctx;
    c.font = `700 11px "Trebuchet MS", Verdana, sans-serif`;
    for (const sign of [...ROOM_SIGNS].reverse()) {
      ZLIFT = sign.lift;
      const q = iso(sign.x, sign.y, sign.z);
      ZLIFT = 0;
      const halfW = (c.measureText(signText(sign, this.profile.worship)).width + 18) / 2 + 10 / this.view.scale;
      const halfH = Math.max(15, 19 / this.view.scale);
      if (Math.abs(sx - q.x) > halfW || Math.abs(sy - q.y) > halfH) continue;
      const zone = roomZoneById(sign.roomId);
      if (!zone) continue;
      // Drop the sign straight back to the floor it hangs over.
      return {
        zone,
        target: nearestPointInRoom(zone, isoToFloor(sx, sy + sign.z + sign.lift)),
      };
    }
    return null;
  }

  /**
   * The room under a screen point: its label first, then its floor
   * diamond at its own level, then the tall silhouette, so tapping a
   * specimen tank or a server rack still lands in the right room. The
   * target is where the player walks on every one of those clicks.
   */
  private roomHitAtScreen(sx: number, sy: number): RoomHit | null {
    const labelHit = this.roomLabelHitAt(sx, sy);
    if (labelHit) return labelHit;
    for (const zone of ROOM_ZONES) {
      const floor = isoToFloor(sx, sy + zone.lift);
      if (zone.rects.some((r) => floor.x >= r.x && floor.x <= r.x + r.w && floor.y >= r.y && floor.y <= r.y + r.h)) {
        return { zone, target: floor };
      }
    }
    for (const zone of ROOM_SILHOUETTE_ORDER) {
      if (pointInPolygon(sx, sy, roomSilhouettePts(zone))) {
        return {
          zone,
          target: nearestPointInRoom(zone, isoToFloor(sx, sy + zone.lift)),
        };
      }
    }
    return null;
  }

  /** Walk the player to a clicked floor point, stepping around furniture. */
  private walkToClickedPoint(point: Pt, zone?: RoomZone) {
    this.followNpcId = null;
    this.playerAfter = null;
    // Derive the click bounds from the current world, never from one
    // denah's numbers: the rear wing lives at negative y, and an old
    // positive-only clamp silently pulled every click there back into
    // the main office.
    let target = {
      x: Math.min(WORLD_W - 8, Math.max(8, point.x)),
      y: Math.min(WORLD_MIN_Y + WORLD_H - 8, Math.max(WORLD_MIN_Y + 8, point.y)),
    };
    if (pointBlocked(target.x, target.y, 7)) {
      if (zone) {
        target = nearestFreePointInRoom(zone, target) ?? { ...zone.entry };
      } else {
        const free = nearestFree(target);
        target = { x: free.gx * CELL + 8, y: WORLD_MIN_Y + free.gy * CELL + 8 };
      }
    }
    if (!this.walkPlayerTo(target, null) && zone) {
      // A decorative pocket with no walking route still counts as a
      // click on its room, so use that room's real entrance point.
      this.walkPlayerTo({ ...zone.entry }, null);
    }
  }

  /** True only when this is the third quick click on the same room. */
  private roomClickCompletesZoom(roomId: string, at: number): boolean {
    const previous = this.roomClickSequence;
    const elapsed = previous ? at - previous.lastAt : Number.POSITIVE_INFINITY;
    const count =
      previous?.roomId === roomId && elapsed >= 0 && elapsed <= ROOM_ZOOM_CLICK_WINDOW_MS
        ? previous.count + 1
        : 1;
    if (count >= 3) {
      this.roomClickSequence = null;
      return true;
    }
    this.roomClickSequence = { roomId, count, lastAt: at };
    return false;
  }

  /**
   * A room click always moves the player first. One or two clicks do nothing
   * else; the third quick click on that same room also zooms the camera.
   * Clicks inside the room already zoomed in are simply walking.
   */
  private handleRoomClick(hit: RoomHit, at: number) {
    this.walkToClickedPoint(hit.target, hit.zone);
    if (hit.zone.id === this.focusedRoomId) {
      this.roomClickSequence = null;
      return;
    }
    if (this.roomClickCompletesZoom(hit.zone.id, at)) this.focusRoom(hit.zone.id);
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || this.interiorActive || this.meetingActive) return;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // A synthetic or already-released pointer can still click normally.
    }
    if (this.activePointers.size === 2 && !this.focusedRoomId) {
      const [first, second] = [...this.activePointers.entries()];
      if (first && second) {
        // A second finger means pinch, never a click or the start of a
        // triple-click room zoom.
        this.pointerPress = null;
        this.roomClickSequence = null;
        this.hoveredRoomId = null;
        this.panVelocity = { x: 0, y: 0 };
        this.pinch = {
          ids: [first[0], second[0]],
          startDistance: Math.max(1, Math.hypot(second[1].x - first[1].x, second[1].y - first[1].y)),
          startZoom: this.effectiveOfficeZoom(),
        };
        this.canvas.style.cursor = "grabbing";
      }
      return;
    }
    if (!e.isPrimary || this.activePointers.size > 1) return;
    // Do not decide yet. A press that stays put is the old click, with
    // exactly the old rules; only real movement becomes a camera drag.
    this.pointerPress = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      lastAt: e.timeStamp,
      dragged: false,
    };
    this.panVelocity = { x: 0, y: 0 };
  };

  private onPointerMove = (e: PointerEvent) => {
    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (this.pinch && this.pinch.ids.includes(e.pointerId)) {
      const first = this.activePointers.get(this.pinch.ids[0]);
      const second = this.activePointers.get(this.pinch.ids[1]);
      if (first && second) {
        const distance = Math.max(1, Math.hypot(second.x - first.x, second.y - first.y));
        this.setOfficeZoom(
          this.pinch.startZoom * (distance / this.pinch.startDistance),
          { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
          true,
        );
      }
      return;
    }
    const press = this.pointerPress;
    if (press && e.pointerId === press.id) {
      const total = Math.hypot(e.clientX - press.startX, e.clientY - press.startY);
      if (!press.dragged && total <= 10) return;
      if (!press.dragged) {
        press.dragged = true;
        press.lastX = press.startX;
        press.lastY = press.startY;
        this.roomClickSequence = null;
        this.hoveredRoomId = null;
        // Grabbing the office while a room is zoomed takes the camera
        // back from the panel, then eases out to the enlarged office.
        if (this.focusedRoomId) this.clearRoomFocus();
        this.manualCam = { ...this.cam };
        this.canvas.style.cursor = "grabbing";
      }
      const manual = this.manualCam;
      if (!manual) return;
      const scale = Math.max(0.1, this.view.scale);
      const moved = {
        x: manual.x - (e.clientX - press.lastX) / scale,
        y: manual.y - (e.clientY - press.lastY) / scale,
      };
      const clamped = this.clampCamera(moved, scale);
      const dt = Math.max(0.008, (e.timeStamp - press.lastAt) / 1000);
      const instant = {
        x: (clamped.x - manual.x) / dt,
        y: (clamped.y - manual.y) / dt,
      };
      // A little smoothing keeps one noisy touch sample from becoming
      // the whole flick, while a real flick still carries on release.
      const cap = 1600;
      this.panVelocity = {
        x: Math.min(cap, Math.max(-cap, this.panVelocity.x * 0.35 + instant.x * 0.65)),
        y: Math.min(cap, Math.max(-cap, this.panVelocity.y * 0.35 + instant.y * 0.65)),
      };
      this.manualCam = clamped;
      this.cam = { ...clamped };
      press.lastX = e.clientX;
      press.lastY = e.clientY;
      press.lastAt = e.timeStamp;
      return;
    }
    if (e.pointerType !== "mouse" || this.meetingActive || this.interiorActive) return;
    const { x: sx, y: sy } = this.screenPoint(e);
    const zone = this.roomHitAtScreen(sx, sy)?.zone ?? null;
    const hovered = zone?.id ?? null;
    if (hovered !== this.hoveredRoomId) {
      this.hoveredRoomId = hovered;
      this.renderDirty = true;
    }
    this.canvas.style.cursor = zone || this.npcAt(sx, sy) || this.boardAt(sx, sy) ? "pointer" : "grab";
  };

  private onPointerUp = (e: PointerEvent) => {
    this.activePointers.delete(e.pointerId);
    if (this.pinch?.ids.includes(e.pointerId)) {
      // The finger still down does not become a click or a drag; the next
      // fresh press starts again with the old rules.
      this.pinch = null;
      this.pointerPress = null;
      this.canvas.style.cursor = "";
      return;
    }
    const press = this.pointerPress;
    if (!press || e.pointerId !== press.id) return;
    this.pointerPress = null;
    this.canvas.style.cursor = "";
    if (press.dragged) {
      // Holding still before letting go is placing the camera, not a flick.
      if (e.timeStamp - press.lastAt > 90) this.panVelocity = { x: 0, y: 0 };
      return;
    }
    this.handleClick(e);
  };

  private onPointerCancel = (e: PointerEvent) => {
    this.activePointers.delete(e.pointerId);
    if (this.pinch?.ids.includes(e.pointerId)) {
      this.pinch = null;
      this.canvas.style.cursor = "";
    }
    if (this.pointerPress?.id !== e.pointerId) return;
    this.pointerPress = null;
    this.panVelocity = { x: 0, y: 0 };
    this.canvas.style.cursor = "";
  };

  private onWheel = (e: WheelEvent) => {
    if (this.interiorActive || this.meetingActive) return;
    e.preventDefault();
    if (this.focusedRoomId) return;
    // A trackpad pinch arrives as ctrl+wheel with smaller deltas.
    const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.0025 : 0.0015));
    this.setOfficeZoom(this.effectiveOfficeZoom() * factor, { x: e.clientX, y: e.clientY }, true);
  };

  private onPointerLeave = () => {
    if (this.hoveredRoomId) this.renderDirty = true;
    this.hoveredRoomId = null;
    if (!this.pointerPress?.dragged) this.canvas.style.cursor = "";
  };

  private handleClick(e: PointerEvent) {
    if (!e.isPrimary) return;
    if (this.interiorActive) return;
    if (this.meetingActive) return; // the table has your full attention
    const { x: sx, y: sy } = this.screenPoint(e);
    // tapped a person? go and talk to them — staying in the zoom when
    // they are in this room, following the player again when they are not
    const npc = this.npcAt(sx, sy);
    if (npc) {
      this.roomClickSequence = null;
      if (this.focusedRoomId && roomAtPoint(npc.x, npc.y)?.id !== this.focusedRoomId) this.clearRoomFocus();
      this.followNpc(npc.def.id);
      return;
    }
    // A room label always wins, even over the notes board behind it,
    // but it never teleports: labels follow the same rule as floors.
    // One or two clicks only walk the player to the floor under the label, the
    // third quick click zooms to the room, and the zoom panel's Masuk
    // button is the one way into its 360 interior.
    const labelHit = this.roomLabelHitAt(sx, sy);
    if (labelHit) {
      this.handleRoomClick(labelHit, e.timeStamp);
      return;
    }
    if (this.boardAt(sx, sy)) {
      this.roomClickSequence = null;
      if (this.focusedRoomId && this.focusedRoomId !== "atrium") this.clearRoomFocus();
      this.walkPlayerTo({ x: 544, y: 716 }, () => {
        this.player.dir = "up";
        this.callbacks.onOpenNotes();
      });
      return;
    }
    // Room floors and silhouettes walk the player to the clicked point. Only
    // the third quick click on the same unfocused room zooms there.
    const hit = this.roomHitAtScreen(sx, sy);
    if (hit) {
      this.handleRoomClick(hit, e.timeStamp);
      return;
    }
    this.roomClickSequence = null;
    let floor = isoToFloor(sx, sy);
    const floorLift = elevationAt(floor.x, floor.y);
    if (floorLift) floor = isoToFloor(sx, sy + floorLift);
    this.walkToClickedPoint(floor);
  }

  private onKeyDown = (e: KeyboardEvent) => {
    // Inside a room the interior owns the keys, Esc included, so leaving
    // the 3D scene never also cancels the zoom waiting underneath.
    if (this.interiorActive) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
    const key = e.key.toLowerCase();
    if (key === "escape" && this.focusedRoomId) {
      this.clearRoomFocus();
      return;
    }
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) e.preventDefault();
    if (key === "e" || key === " ") {
      this.interact();
      return;
    }
    this.keys.add(key);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.key.toLowerCase());
  };

  walkPlayerTo(target: Pt, after: (() => void) | null): boolean {
    this.player.sitting = false;
    this.player.typing = false;
    this.player.path = findPath({ x: this.player.x, y: this.player.y }, target);
    this.playerAfter = after;
    if (this.player.path.length === 0 && after) {
      this.playerAfter = null;
      after();
    }
    return this.player.path.length > 0;
  }

  goTo(x: number, y: number) {
    this.returnCameraToPlayer();
    this.clearRoomFocus();
    this.followNpcId = null;
    this.walkPlayerTo({ x, y }, null);
  }

  goToNpc(id: string) {
    this.returnCameraToPlayer();
    this.clearRoomFocus();
    this.followNpc(id);
  }

  private followNpc(id: string) {
    const npc = this.npcs.find((n) => n.def.id === id);
    if (!npc) return;
    this.followNpcId = id;
    this.playerAfter = null;
    this.chaseNpc(npc);
  }

  private chaseNpc(npc: Npc) {
    const dist = Math.hypot(npc.x - this.player.x, npc.y - this.player.y);
    if (dist < 66 && npc.path.length === 0) {
      this.followNpcId = null;
      this.talkTo(npc);
      return;
    }
    const offsets = [[0, 46], [46, 18], [-46, 18], [0, -40], [52, -8], [-52, -8]] as const;
    let target: Pt = { x: npc.x, y: npc.y + 46 };
    for (const [dx, dy] of offsets) {
      const p = { x: npc.x + dx, y: npc.y + dy };
      if (!pointBlocked(p.x, p.y, 7)) { target = p; break; }
    }
    this.player.sitting = false;
    this.player.typing = false;
    this.player.path = findPath({ x: this.player.x, y: this.player.y }, target);
  }

  private talkTo(npc: Npc) {
    npc.path = [];
    npc.arrive = null;
    npc.holdUntil = this.t + 40;
    npc.timer = Math.max(npc.timer, 24);
    npc.typing = false;
    faceToward(npc, this.player.x, this.player.y);
    if (npc.sitting) npc.dir = "down";
    faceToward(this.player, npc.x, npc.y);
    this.callbacks.onTalk(npc.def.id);
  }

  /**
   * The player says something out loud. Returns the nearest employee close
   * enough to hear it (who stops, turns around, and thinks), or null when
   * nobody is within earshot — the caller asks that employee for a real
   * reply and hands it back through npcSay.
   */
  say(text: string): { id: string; activity: string } | null {
    this.player.bubbleText = text;
    this.player.bubbleUntil = this.t + 5.5;
    this.renderDirty = true;
    const near = this.npcs
      .map((n) => ({ n, d: Math.hypot(n.x - this.player.x, n.y - this.player.y) }))
      .filter((x) => x.d < 300)
      .sort((a, b) => a.d - b.d)[0];
    if (!near) return null;
    this.npcThinking(near.n.def.id);
    return { id: near.n.def.id, activity: near.n.activity };
  }

  /** An employee pauses what they were doing to answer. */
  npcThinking(id: string) {
    const npc = this.npcs.find((n) => n.def.id === id);
    if (!npc) return;
    npc.path = [];
    npc.arrive = null;
    npc.typing = false;
    npc.holdUntil = this.t + 45;
    npc.timer = Math.max(npc.timer, 24);
    if (!npc.sitting) faceToward(npc, this.player.x, this.player.y);
    npc.bubbleText = "…";
    npc.bubbleUntil = this.t + 45;
    this.renderDirty = true;
  }

  npcSay(id: string, text: string) {
    const npc = this.npcs.find((n) => n.def.id === id);
    if (!npc) return;
    npc.holdUntil = Math.max(npc.holdUntil, this.t + 30);
    if (!npc.sitting) faceToward(npc, this.player.x, this.player.y);
    npc.bubbleText = text;
    // Long enough to actually read it.
    npc.bubbleUntil = this.t + Math.min(16, 4.5 + text.length / 16);
    this.renderDirty = true;
  }

  clearNpcBubble(id: string) {
    const npc = this.npcs.find((n) => n.def.id === id);
    if (npc) npc.bubbleUntil = 0;
    this.renderDirty = true;
  }

  emote(symbol: string) {
    this.player.bubbleText = symbol;
    this.player.bubbleUntil = this.t + 2.6;
    this.renderDirty = true;
    const near = this.npcs.find((n) => Math.hypot(n.x - this.player.x, n.y - this.player.y) < 170);
    if (near && (symbol === "👋" || symbol === "🎉" || symbol === "❤️")) {
      this.scheduled.push({
        at: this.t + 0.7,
        run: () => {
          near.bubbleText = symbol;
          near.bubbleUntil = this.t + 2.4;
          if (!near.sitting) faceToward(near, this.player.x, this.player.y);
        },
      });
    }
  }

  nearby(): Nearby | null {
    const p = this.player;
    const candidates: Array<Nearby & { score: number }> = [];
    const consider = (kind: string, labelText: string, x: number, y: number, range: number, id?: string, bonus = 0) => {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < range) candidates.push({ kind, label: labelText, id, score: d - bonus });
    };
    for (const n of this.npcs) consider("npc", `Ngobrol sama ${n.def.name}`, n.x, n.y, 82, n.def.id, 30);
    consider("kopi", "Ambil kopi", 840, 132, 80);
    consider("papan", "Lihat papan catatan", 544, 716, 96);
    consider("meja", "Duduk di mejaku", 138, 202, 100);
    consider("sofa", "Santai di lounge", 1452, 866, 100);
    consider("lab", "Lihat tangki hijau", 362, 426, 86);
    consider("robot", "Lihat lengan robot", 212, 712, 90);
    consider("server", "Cek rak server", 1380, 184, 90);
    consider("kontrol", "Pantau ruang kontrol", 1380, 584, 94);
    consider("mic", "Tes mikrofon", 1166, 572, 82);
    consider("arcade", "Main arcade", 1101, 838, 78);
    consider("buku", "Lihat-lihat buku", 1330, 868, 80);
    consider("whiteboard", "Lihat whiteboard", 643, 80, 82);
    if (!this.meetingActive) consider("rapat", "Mulai rapat tim", 480, 1056 + RAPAT_OFFSET.y, 165);
    const considerWing = (kind: string, text: string, x: number, y: number, range: number) => {
      const q = wingPoint(x, y);
      consider(kind, text, q.x, q.y, range);
    };
    considerWing("renang", "Berenang", 2288, 664, 250);
    considerWing("gym", "Olahraga di gym", 1840, 680, 230);
    considerWing("rooftop", "Santai di taman rooftop", 1840, 224, 260);
    considerWing("ibadah", `Mampir ke ${WORSHIP[this.profile.worship].name.toLowerCase()}`, 2296, 224, 240);
    candidates.sort((a, b) => a.score - b.score);
    const best = candidates[0];
    return best ? { label: best.label, kind: best.kind, id: best.id } : null;
  }

  interact() {
    const near = this.nearby();
    if (!near) return;
    const p = this.player;
    const goLook = (x: number, y: number, dir: Dir, activity: string, bubble: string, toast?: string) => {
      this.walkPlayerTo({ x, y }, () => {
        p.dir = dir;
        p.activity = activity;
        p.bubbleText = bubble;
        p.bubbleUntil = this.t + 3.2;
        if (toast) this.callbacks.onToast(toast);
      });
    };
    switch (near.kind) {
      case "npc": {
        const npc = this.npcs.find((n) => n.def.id === near.id);
        if (npc) this.talkTo(npc);
        break;
      }
      case "papan":
        this.callbacks.onOpenNotes();
        break;
      case "rapat":
        this.callbacks.onOpenMeeting();
        break;
      case "kopi":
        this.walkPlayerTo({ x: 840, y: 132 }, () => {
          p.dir = "up";
          p.coffeeUntil = this.t + 70;
          p.activity = "Ngopi di sudut kreatif";
          this.scheduled.push({
            at: this.t + 0.9,
            run: () => {
              p.dir = "down";
              p.bubbleText = "☕";
              p.bubbleUntil = this.t + 2.4;
              this.callbacks.onToast("Kopi susu gula aren. Hari resmi dimulai.");
            },
          });
        });
        break;
      case "meja": {
        const desk = DESKS.find((d) => d.owner === "player") as Desk;
        const seat = deskSeat(desk);
        this.walkPlayerTo(seat, () => {
          p.dir = "down"; p.sitting = true; p.typing = true;
          p.activity = "Kerja di mejaku";
          this.callbacks.onToast("Mejamu. Semua siap, tinggal gas.");
        });
        break;
      }
      case "sofa":
        this.walkPlayerTo({ x: 1452, y: 866 }, () => {
          p.dir = "down"; p.sitting = true; p.typing = false;
          p.activity = "Santai di lounge";
          p.bubbleText = "Ahh. 😌";
          p.bubbleUntil = this.t + 2.6;
        });
        break;
      case "lab":
        goLook(362, 426, "up", "Lihat tangki hijau", "🧪",
          "Tiga tangki hijau, isinya tanaman yang belum ada yang berani kasih nama.");
        break;
      case "robot":
        goLook(212, 712, "up", "Lihat lengan robot", "🦾",
          "Lengan robot oranye ini lagi standby. Kabelnya jangan disentuh ya.");
        break;
      case "server":
        goLook(1380, 184, "right", "Cek rak server", "🖥️",
          "Semua lampu hijau. Servernya aman.");
        break;
      case "kontrol":
        this.walkPlayerTo({ x: 1380, y: 584 }, () => {
          p.dir = "up"; p.sitting = true; p.typing = true;
          p.activity = "Pantau ruang kontrol";
          p.bubbleText = "Semua layar aman 📺";
          p.bubbleUntil = this.t + 3;
        });
        break;
      case "mic":
        goLook(1166, 572, "right", "Tes mikrofon", "Tes, tes. Satu, dua. 🎙️");
        break;
      case "arcade":
        goLook(1101, 838, "down", "Main arcade", "Satu koin lagi… 🕹️");
        break;
      case "buku":
        p.dir = "down";
        this.callbacks.onToast(pick([
          "Rak buku: panduan kerja, komik, dan satu buku masak yang tidak ada yang mengaku punya.",
          "Ada buku catatan ide di sini. Separuh halamannya sudah ditandai.",
          "Buku paling tebal di rak: 'Cara Rapat Singkat Tapi Jelas'.",
        ]) ?? "Rak buku kantor.");
        break;
      case "renang":
        this.walkPlayerTo(wingPoint(2288, 664), () => {
          p.dir = "right";
          p.activity = "Berenang";
          p.bubbleText = "🏊";
          p.bubbleUntil = this.t + 3;
          this.callbacks.onToast("Airnya pas. Yang gabut biasanya nyusul sendiri.");
        });
        break;
      case "gym":
        this.walkPlayerTo(wingPoint(1758, 576), () => {
          p.dir = "up";
          p.activity = "Lari di treadmill";
          p.bubbleText = "💪";
          p.bubbleUntil = this.t + 3;
        });
        break;
      case "rooftop":
        this.walkPlayerTo(wingPoint(1736, 318), () => {
          p.dir = "up"; p.sitting = true; p.typing = false;
          p.activity = "Lihat kota dari rooftop";
          this.callbacks.onToast("Taman rooftop di sudut sayap belakang. Langitnya ikut jam asli.");
        });
        break;
      case "ibadah": {
        const info = WORSHIP[this.profile.worship];
        this.walkPlayerTo(wingPoint(2296, 384), () => {
          p.dir = "up";
          p.activity = `Di ${info.name.toLowerCase()}`;
        });
        break;
      }
      case "whiteboard":
        p.dir = "up";
        this.callbacks.onToast("Whiteboard minggu ini: satu grafik naik, tiga sticky note, dan tanda tanya besar.");
        break;
    }
  }

  room(): string {
    const { x, y } = this.player;
    if (y < 32) {
      const zone = roomAtPoint(x, y);
      return zone ? displayZone(zone, this.profile.worship).name : "Sayap belakang";
    }
    if (y >= 928) return "Ruang rapat";
    if (x < 416) return y < 320 ? "Area kerja" : y < 576 ? "Lab" : "Lab Robotik";
    if (y < 288) return x < 736 ? "Ruang meeting" : x < 1056 ? "Kreatif & kopi" : x < 1280 ? "Ruang kontrol" : "Server";
    if (x >= 1280 && y < 320) return "Server";
    if (x >= 992 && x < 1248 && y >= 448 && y < 704) return "Studio ungu";
    if (x >= 1248 && y >= 384 && y < 704) return "Ruang kontrol";
    if (x >= 1056 && y >= 704) return "Meeting & lounge";
    if (y >= 696) return "Meja depan";
    return "Atrium";
  }

  private activityFor(npc: Npc): string {
    if (this.meetingActive) return npc.path.length ? "Ke ruang rapat" : "Rapat tim";
    return this.working[npc.def.id] ?? (npc.path.length ? "Jalan-jalan" : npc.activity);
  }

  snapshot() {
    const focused = roomZoneById(this.focusedRoomId);
    const base = this.baseScale();
    return {
      room: this.room(),
      nearby: this.nearby(),
      playerActivity: this.player.activity,
      activities: Object.fromEntries(this.npcs.map((n) => [n.def.id, this.activityFor(n)])),
      focusedRoomId: this.focusedRoomId,
      cameraManual: Boolean(this.manualCam),
      officeZoom: this.effectiveOfficeZoom(base),
      officeZoomMin: this.minOfficeZoom(base),
      // Who is really inside the zoomed room right now, from their feet.
      roomPeople: focused
        ? [
            ...(roomAtPoint(this.player.x, this.player.y)?.id === focused.id
              ? [{ id: "player", activity: this.player.activity }]
              : []),
            ...this.npcs
              .filter((n) => roomAtPoint(n.x, n.y)?.id === focused.id)
              .map((n) => ({ id: n.def.id, activity: this.activityFor(n) })),
          ]
        : [],
      meetingArrived: this.meetingActive
        ? this.npcs.filter((n) => n.path.length === 0 && n.spotId.startsWith("rapat-")).length
        : 0,
    };
  }
  private sendNpc(npc: Npc, spot: Spot) {
    npc.sitting = false;
    npc.typing = false;
    npc.spotId = spot.id;
    npc.arrive = spot;
    npc.atHome = spot.id.startsWith("home-");
    npc.path = findPath({ x: npc.x, y: npc.y }, { x: spot.x, y: spot.y });
    if (npc.path.length === 0) this.arriveNpc(npc);
  }

  private arriveNpc(npc: Npc) {
    const spot = npc.arrive;
    npc.arrive = null;
    if (!spot) { npc.timer = rand(6, 12); return; }
    npc.dir = spot.dir;
    npc.sitting = Boolean(spot.sit);
    npc.typing = Boolean(spot.typing);
    npc.activity = spot.activity;
    npc.timer = rand(spot.min, spot.max);
    if (spot.coffee) npc.coffeeUntil = this.t + 80;
    if (!this.meetingActive && Math.random() < 0.4) {
      npc.bubbleText = pick(npc.def.bubbles) ?? "";
      npc.bubbleUntil = this.t + 3.2;
    }
  }

  /**
   * A visit to the worship room, always the employee's own idea. The
   * masjid follows the real prayer clock: in the first half hour of a
   * prayer, whoever is free may head over for it; outside that window
   * it is just a quiet room somebody occasionally sits in. The other
   * choices are visited the same gentle way, and the robot never prays.
   */
  private worshipSpotFor(npc: Npc, claimed: Set<string>): Spot | null {
    if (npc.def.isRobot || npc.spotId.startsWith("ibadah-")) return null;
    const kind = this.profile.worship;
    let activity = WORSHIP[kind].activity;
    let chance = kind === "tenang" ? 0.16 : 0.1;
    if (kind === "masjid") {
      const state = prayerState(this.profile.prayerCity, this.officeDate());
      if (state.justEntered && state.current) {
        chance = 0.62;
        activity = `Sholat ${state.current.name} di masjid`;
      } else {
        chance = 0.05;
        activity = "Duduk tenang di masjid";
      }
    }
    if (Math.random() > chance) return null;
    const places: Record<WorshipKind, Array<{ x: number; y: number; sit?: boolean }>> = {
      masjid: [{ x: 2231, y: 136 }, { x: 2269, y: 136 }, { x: 2307, y: 136 }, { x: 2345, y: 136 }, { x: 2288, y: 192 }],
      gereja: [
        { x: 2236, y: 126, sit: true }, { x: 2356, y: 126, sit: true },
        { x: 2236, y: 174, sit: true }, { x: 2356, y: 222, sit: true },
      ],
      klenteng: [{ x: 2252, y: 184 }, { x: 2340, y: 184 }, { x: 2296, y: 224 }],
      pura: [{ x: 2252, y: 190 }, { x: 2340, y: 190 }, { x: 2296, y: 228 }],
      vihara: [
        { x: 2244, y: 160, sit: true }, { x: 2316, y: 160, sit: true },
        { x: 2280, y: 218, sit: true }, { x: 2352, y: 218, sit: true },
      ],
      tenang: [
        { x: 2248, y: 148, sit: true }, { x: 2344, y: 148, sit: true },
        { x: 2296, y: 232, sit: true },
      ],
    };
    const free = places[kind]
      .map((place, i) => ({ ...place, ...wingPoint(place.x, place.y), id: `ibadah-${i}` }))
      .filter((place) => !claimed.has(place.id));
    const place = pick(free);
    if (!place) return null;
    return {
      id: place.id, x: place.x, y: place.y, dir: "up", activity,
      sit: place.sit, min: 38, max: 78,
    };
  }

  private decide(npc: Npc) {
    const claimed = new Set(this.npcs.filter((n) => n !== npc).map((n) => n.spotId));
    const worship = this.worshipSpotFor(npc, claimed);
    if (worship) {
      this.sendNpc(npc, worship);
      return;
    }
    // sometimes just go and chat with a colleague
    if (Math.random() < 0.2) {
      const others = this.npcs.filter((n) => n !== npc && n.path.length === 0 && !n.sitting);
      const other = pick(others.length ? others : this.npcs.filter((n) => n !== npc && n.path.length === 0));
      if (other) {
        const offsets = [[0, 48], [50, 14], [-50, 14], [0, -44]] as const;
        for (const [dx, dy] of offsets) {
          const p = { x: other.x + dx, y: other.y + dy };
          if (!pointBlocked(p.x, p.y, 7)) {
            this.sendNpc(npc, {
              id: `chat-${other.def.id}`, x: p.x, y: p.y,
              dir: dy > 20 ? "up" : dy < -20 ? "down" : dx > 0 ? "left" : "right",
              activity: `Ngobrol sama ${other.def.name}`, min: 8, max: 15,
            });
            this.scheduled.push({
              at: this.t + 6,
              run: () => {
                if (Math.hypot(other.x - npc.x, other.y - npc.y) < 90) {
                  other.bubbleText = pick(other.def.bubbles) ?? "";
                  other.bubbleUntil = this.t + 3.2;
                }
              },
            });
            return;
          }
        }
      }
    }
    if (!npc.atHome && Math.random() < 0.62) {
      this.sendNpc(npc, homeSpot(npc.def));
      return;
    }
    const free = SPOTS.filter((sp) =>
      !claimed.has(sp.id) && sp.id !== npc.spotId &&
      // the robot waters the rooftop; it does not get in the pool
      (!npc.def.isRobot || (!sp.id.startsWith("renang") && !sp.id.startsWith("gym"))));
    const weighted = [...free];
    if (npc.def.isRobot) {
      weighted.push(...free.filter((sp) => sp.id === "rooftop-tanaman" || sp.id === "rooftop-teleskop"));
    }
    const spot = pick(weighted);
    if (spot) this.sendNpc(npc, spot);
    else npc.timer = 8;
  }

  private update(dt: number) {
    // Some viewport changes (rotation, webview resize) never fire the
    // ResizeObserver; a stale view size would leave the camera off-screen.
    if (
      this.canvas.clientWidth > 10 &&
      (Math.abs(this.canvas.clientWidth - this.view.w) > 1 ||
        Math.abs(this.canvas.clientHeight - this.view.h) > 1)
    ) {
      this.scheduleResize();
    }
    this.t += dt;
    // Siang-malam: ease the displayed lighting toward this hour's colours.
    // The time constant settles a change in about three seconds, and the
    // real clock moves so slowly that it simply tracks it.
    {
      const date = this.officeDate();
      const target = lightingForHour(date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600);
      this.lighting = blendLighting(this.lighting, target, 1 - Math.exp(-dt / 0.8));
    }
    const p = this.player;

    // keyboard walking
    let kx = 0;
    let ky = 0;
    if (this.keys.has("a") || this.keys.has("arrowleft")) kx -= 1;
    if (this.keys.has("d") || this.keys.has("arrowright")) kx += 1;
    if (this.keys.has("w") || this.keys.has("arrowup")) ky -= 1;
    if (this.keys.has("s") || this.keys.has("arrowdown")) ky += 1;
    if ((kx || ky) && !this.meetingActive) {
      // Taking the keys means walking the office again, not watching a
      // room or a manually parked camera somewhere across the building.
      this.returnCameraToPlayer();
      this.clearRoomFocus();
      p.path = [];
      p.sitting = false;
      p.typing = false;
      this.playerAfter = null;
      this.followNpcId = null;
      // keys move relative to the screen: W walks up the screen, into the
      // back corner of the isometric floor, not along a world axis
      const want = isoToFloor(kx, ky);
      const len = Math.hypot(want.x, want.y) || 1;
      // Quick off the mark so the keys still feel responsive, but not a
      // teleport to full pace; and the legs only move as far as he does,
      // so walking into a wall no longer marches on the spot.
      p.vel = Math.min(188, p.vel + 1500 * dt);
      const wasX = p.x;
      const wasY = p.y;
      const nx = p.x + (want.x / len) * p.vel * dt;
      const ny = p.y + (want.y / len) * p.vel * dt;
      if (!pointBlocked(nx, p.y, 8)) p.x = nx;
      if (!pointBlocked(p.x, ny, 8)) p.y = ny;
      faceToward(p, p.x + want.x, p.y + want.y);
      const moved = Math.hypot(p.x - wasX, p.y - wasY);
      p.phase += moved * STEP_PHASE;
      if (moved < p.vel * dt * 0.25) p.vel = Math.min(p.vel, 40);
      p.activity = "Jalan-jalan";
    } else if (p.path.length) {
      p.activity = "Jalan-jalan";
      if (followPath(p, 196, dt)) {
        if (this.followNpcId) {
          const npc = this.npcs.find((n) => n.def.id === this.followNpcId);
          if (npc) this.chaseNpc(npc);
          else this.followNpcId = null;
        } else if (this.playerAfter) {
          const after = this.playerAfter;
          this.playerAfter = null;
          after();
        } else {
          p.activity = "Di " + this.room().toLowerCase();
        }
      }
    } else {
      p.vel = 0;
    }

    for (const npc of this.npcs) {
      const job = this.working[npc.def.id];
      if (npc.path.length) {
        if (followPath(npc, npc.speed * (this.meetingActive ? 1.4 : 1), dt)) this.arriveNpc(npc);
      } else if (this.meetingActive) {
        // seated around the table until the meeting is dismissed
      } else if (this.t > npc.holdUntil) {
        if (job) {
          const home = homeSpot(npc.def);
          if (Math.hypot(npc.x - home.x, npc.y - home.y) > 6) {
            this.sendToWork(npc);
          } else {
            npc.dir = home.dir;
            npc.sitting = Boolean(home.sit);
            npc.typing = Boolean(home.typing);
            npc.activity = job;
          }
        } else {
          if (npc.timer > 60) npc.timer = rand(4, 10);
          npc.timer -= dt;
          if (npc.timer <= 0) this.decide(npc);
        }
      }
    }

    // Nobody walks through a colleague: a walker sidesteps gently around
    // anyone standing or walking in the way, as long as the sidestep itself
    // is open floor. The path pulls them back on course right after.
    for (const npc of this.npcs) {
      if (!npc.path.length || npc.vel < 12) continue;
      for (const other of [this.player, ...this.npcs]) {
        if (other === npc || other.sitting) continue;
        const dx = npc.x - other.x;
        const dy = npc.y - other.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.5 || dist >= 32) continue;
        const push = ((32 - dist) / 32) * 30 * dt;
        const nx = npc.x + (dx / dist) * push;
        const ny = npc.y + (dy / dist) * push;
        if (!pointBlocked(nx, ny, 7)) {
          npc.x = nx;
          npc.y = ny;
        }
      }
    }

    // Legs follow speed: the stride fades in as someone sets off and
    // settles back to standing as they arrive.
    for (const person of [this.player, ...this.npcs]) {
      const target = person.sitting ? 0 : Math.min(1, person.vel / 62);
      person.gait += (target - person.gait) * Math.min(1, dt * 8);
      if (Math.abs(target - person.gait) < 0.01) person.gait = target;
    }

    // ambient small talk
    this.bubbleTimer -= dt;
    if (this.bubbleTimer <= 0) {
      this.bubbleTimer = rand(5, 10);
      const idle = this.meetingActive ? [] : this.npcs.filter((n) => n.path.length === 0 && this.t > n.bubbleUntil);
      const npc = pick(idle);
      if (npc) {
        npc.bubbleText = this.working[npc.def.id]
          ? pick(["Fokus… 💻", "Sedikit lagi…", "Lagi ngerjain tugas nih", "Hmm, oke, gini…"]) ?? ""
          : pick(npc.def.bubbles) ?? "";
        npc.bubbleUntil = this.t + 3.4;
      }
    }

    const due = this.scheduled.filter((s) => s.at <= this.t);
    this.scheduled = this.scheduled.filter((s) => s.at > this.t);
    for (const s of due) s.run();

    // The zoom shadow fades in and out with the camera move.
    {
      const targetAlpha = this.focusedRoomId ? 1 : 0;
      this.focusAlpha += (targetAlpha - this.focusAlpha) * (1 - Math.exp(-dt * 5.2));
      if (Math.abs(targetAlpha - this.focusAlpha) < 0.01) this.focusAlpha = targetAlpha;
      if (!this.focusedRoomId && this.focusAlpha === 0) this.dimRoomId = null;
    }

    // Camera, in order: the zoomed room, a camera the owner dragged,
    // the meeting table, and otherwise the player as the office always
    // has. A manual camera is never quietly taken back.
    const base = this.baseScale();
    const office = this.officeScale(base);
    const focused = roomZoneById(this.focusedRoomId);
    let targetScale = this.meetingActive ? base : office;
    let tx = 0;
    let ty = 0;
    if (focused) {
      const framed = this.focusCamera(focused, base);
      tx = framed.x;
      ty = framed.y;
      targetScale = framed.scale;
    } else if (this.manualCam && !this.meetingActive) {
      if (!this.pointerPress?.dragged && (Math.abs(this.panVelocity.x) > 2 || Math.abs(this.panVelocity.y) > 2)) {
        const before = this.manualCam;
        const moved = this.clampCamera(
          { x: before.x + this.panVelocity.x * dt, y: before.y + this.panVelocity.y * dt },
          office,
        );
        // Hitting the building's edge stops that axis instead of storing
        // up a bounce for later.
        if (moved.x === before.x) this.panVelocity.x = 0;
        if (moved.y === before.y) this.panVelocity.y = 0;
        this.manualCam = moved;
        const decay = Math.exp(-dt * 4.6);
        this.panVelocity.x *= decay;
        this.panVelocity.y *= decay;
      } else {
        // Also settles the centre after a resize or after easing out of
        // a room zoom, where the wider office view has tighter bounds.
        this.manualCam = this.clampCamera(this.manualCam, this.pointerPress?.dragged ? this.view.scale : office);
      }
      tx = this.manualCam.x;
      ty = this.manualCam.y;
    } else {
      const pq = this.meetingActive ? iso(480, 1036) : iso(p.x, p.y);
      if (!this.meetingActive) pq.y -= elevationAt(p.x, p.y);
      // Sit the player a little above centre, clear of the floating chat bar.
      // Zoomed right out, the clamp centres the whole building instead.
      const clamped = this.clampCamera({ x: pq.x, y: pq.y + 26 }, this.meetingActive ? base : office);
      tx = clamped.x;
      ty = clamped.y;
    }
    if (this.displayScale === null || !Number.isFinite(this.displayScale)) this.displayScale = base;
    const zooming = Boolean(focused) || this.focusAlpha > 0 || Math.abs(targetScale - this.displayScale) > 0.002;
    const ease = zooming ? 1 - Math.exp(-dt * 4.8) : 1 - Math.pow(0.0015, dt);
    this.displayScale += (targetScale - this.displayScale) * (1 - Math.exp(-dt * 4.8));
    if (Math.abs(targetScale - this.displayScale) < 0.0015) this.displayScale = targetScale;
    this.view.scale = this.displayScale;
    if (!this.camReady || !Number.isFinite(this.cam.x) || !Number.isFinite(this.cam.y)) {
      this.cam = { x: tx, y: ty };
      this.camReady = true;
    } else if (this.manualCam && !focused && !this.meetingActive) {
      // A dragged camera stays under the finger; inertia above is the
      // only easing it needs.
      this.cam = { x: tx, y: ty };
    } else {
      this.cam.x += (tx - this.cam.x) * ease;
      this.cam.y += (ty - this.cam.y) * ease;
    }
  }
  /**
   * Where the camera sits for one room: the room framed in the part of
   * the screen the info panel does not cover (a sheet below on a phone,
   * a card on the right on a bigger screen). The zoom is capped so the
   * baked art and the character sprites stay sharp, and floored so a
   * phone — already close to the player in the enlarged office — still
   * clearly zooms in without throwing most of the room off screen.
   */
  private focusCamera(zone: RoomZone, base: number): { x: number; y: number; scale: number } {
    const pts = roomFloorPts(zone);
    const minX = Math.min(...pts.map((q) => q.x)) - 18;
    const maxX = Math.max(...pts.map((q) => q.x)) + 18;
    const minY = Math.min(...pts.map((q) => q.y)) - ROOM_HEIGHT;
    const maxY = Math.max(...pts.map((q) => q.y)) + 18;
    const { w, h } = this.view;
    const phone = w < 768;
    const availW = phone ? w - 20 : w - 372;
    const availH = phone ? Math.max(200, h * 0.56 - 82) : h - 120;
    const fit = Math.min(availW / (maxX - minX), availH / (maxY - minY));
    const cap = Math.min(base * 2.2, 3.4 / this.dpr);
    const scale = Math.max(Math.min(base * 1.18, cap), Math.min(cap, fit));
    const desiredX = phone ? w / 2 : 16 + availW / 2;
    const desiredY = phone ? 70 + availH / 2 : 64 + availH / 2;
    return {
      x: (minX + maxX) / 2 - (desiredX - w / 2) / scale,
      y: (minY + maxY) / 2 - (desiredY - h / 2) / scale,
      scale,
    };
  }
  /** What the camera can see right now, in isometric world coordinates. */
  private viewBounds(): { x0: number; y0: number; x1: number; y1: number } {
    const { w, h, scale } = this.view;
    return {
      x0: this.cam.x - w / scale / 2,
      y0: this.cam.y - h / scale / 2,
      x1: this.cam.x + w / scale / 2,
      y1: this.cam.y + h / scale / 2,
    };
  }

  /** The denah as a grid of small cells: six across, four down. At the
   *  Sharp bake scale of 2 one cell is about a megapixel, against the
   *  two 11.7 megapixel tiles the first frame used to paint at once.
   *  The scale itself is unchanged, so Sharp stays exactly as sharp. */
  private backgroundGeometry(): BackgroundTile[] {
    const pad = 24;
    const ox = ISO_BOUNDS.minX - pad;
    const oy = ISO_BOUNDS.minY - pad;
    const fullW = ISO_BOUNDS.maxX - ISO_BOUNDS.minX + pad * 2;
    const fullH = ISO_BOUNDS.maxY - ISO_BOUNDS.minY + pad * 2;
    const cols = 6;
    const rows = 4;
    const tileW = Math.ceil(fullW / cols);
    const tileH = Math.ceil(fullH / rows);
    const tiles: BackgroundTile[] = [];
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const x = col * tileW;
        const y = row * tileH;
        tiles.push({
          id: `${col}x${row}`,
          x: ox + x,
          y: oy + y,
          w: Math.min(tileW, fullW - x),
          h: Math.min(tileH, fullH - y),
        });
      }
    }
    return tiles;
  }

  private tileVisible(tile: BackgroundTile, b: { x0: number; y0: number; x1: number; y1: number }): boolean {
    return tile.x < b.x1 + 60 && tile.x + tile.w > b.x0 - 60 &&
      tile.y < b.y1 + 60 && tile.y + tile.h > b.y0 - 60;
  }

  /** The same reach the renderer uses: an unbaked piece can paint this
   *  far from its anchor, so this is what counts as on screen. */
  private entityNear(e: Entity, b: { x0: number; y0: number; x1: number; y1: number }): boolean {
    return e.sx === undefined || e.sy === undefined ||
      (e.sx > b.x0 - 360 && e.sx < b.x1 + 360 && e.sy > b.y0 - 190 && e.sy < b.y1 + 340);
  }

  /** Whether bake work the camera can actually see is still waiting. */
  private warmupVisiblePending(): boolean {
    if (!this.warmupTiles.length && !this.warmupFurniture.length) return false;
    const b = this.viewBounds();
    return this.warmupTiles.some((tile) => this.tileVisible(tile, b)) ||
      this.warmupFurniture.some((e) => this.entityNear(e, b));
  }

  /** The office is on screen. Only now may the heavy opening work start:
   *  the bake warmup in idle slices, and the walking sheet behind it. */
  private afterFirstFrame() {
    this.scheduleWarmup();
    this.walkingCancel = scheduleIdle(() => {
      this.walkingCancel = null;
      void prepareWalkingSprites();
    }, 3000);
  }

  private cancelWarmupSlice() {
    this.warmupCancel?.();
    this.warmupCancel = null;
  }

  private scheduleWarmup() {
    if (
      this.destroyed || this.documentHidden || this.panelPaused || this.interiorActive ||
      this.warmupCancel || !this.warmupVisiblePending()
    ) return;
    this.warmupCancel = scheduleIdle((slice) => {
      this.warmupCancel = null;
      this.runWarmupSlice(slice);
    }, 500);
  }

  /** The visible waiting cell nearest the camera. */
  private takeWarmupTile(): BackgroundTile | null {
    const b = this.viewBounds();
    const pool = this.warmupTiles.filter((tile) => this.tileVisible(tile, b));
    let best: BackgroundTile | null = null;
    let bestDist = Infinity;
    for (const tile of pool) {
      const dist = Math.hypot(tile.x + tile.w / 2 - this.cam.x, tile.y + tile.h / 2 - this.cam.y);
      if (dist < bestDist) { best = tile; bestDist = dist; }
    }
    if (best) this.warmupTiles = this.warmupTiles.filter((tile) => tile !== best);
    return best;
  }

  /** The visible waiting furniture piece nearest the camera. */
  private takeWarmupFurniture(): Entity | null {
    const b = this.viewBounds();
    const pool = this.warmupFurniture.filter((e) => this.entityNear(e, b));
    let best: Entity | null = null;
    let bestDist = Infinity;
    for (const e of pool) {
      const dist = Math.hypot((e.sx ?? this.cam.x) - this.cam.x, (e.sy ?? this.cam.y) - this.cam.y);
      if (dist < bestDist) { best = e; bestDist = dist; }
    }
    if (best) this.warmupFurniture = this.warmupFurniture.filter((e) => e !== best);
    return best;
  }

  /**
   * One idle slice of opening work. A denah cell is a whole slice by
   * itself, because painting floors and walls is a full traversal even
   * clipped small; furniture pieces share a slice until the budget the
   * browser offered is used. The two alternate, so the part of the
   * office on screen becomes cheap blits within the first second. The
   * rest of the building waits until the camera goes there, exactly
   * like the old bake, so idle time never grows GPU memory on its own.
   */
  private runWarmupSlice(slice: IdleSlice) {
    if (this.destroyed || this.documentHidden || this.panelPaused || this.interiorActive) return;
    const scene = this.warmupScene;
    if (!scene) return;
    const b = this.viewBounds();
    const visibleTile = this.warmupTiles.some((tile) => this.tileVisible(tile, b));
    const visibleFurniture = this.warmupFurniture.some((e) => this.entityNear(e, b));
    if (!visibleTile && !visibleFurniture) return;
    const tileTurn = this.warmupSliceCount % 2 === 1;
    this.warmupSliceCount++;
    const doTile = visibleTile && (!visibleFurniture || tileTurn);
    if (doTile) {
      const tile = this.takeWarmupTile();
      if (tile && !this.bgTiles.has(tile.id)) this.bakeBackgroundTile(tile, scene);
    } else {
      const budget = slice.didTimeout ? 4 : Math.min(8, Math.max(3, slice.timeRemaining()));
      const started = performance.now();
      let baked = 0;
      while (this.warmupFurniture.length && (baked === 0 || performance.now() - started < budget)) {
        const e = this.takeWarmupFurniture();
        if (!e) break;
        if (e.id !== undefined && !this.spriteCache.has(e.id)) {
          this.spriteCache.set(e.id, this.bakeEntity(e));
        }
        baked++;
      }
    }
    this.scheduleWarmup();
  }

  private bakeBackgroundTile(tile: BackgroundTile, scene: Scene) {
    const img = document.createElement("canvas");
    img.width = Math.ceil(tile.w * BAKE_SCALE);
    img.height = Math.ceil(tile.h * BAKE_SCALE);
    const g = img.getContext("2d");
    if (!g) return;
    g.scale(BAKE_SCALE, BAKE_SCALE);
    g.beginPath();
    g.rect(0, 0, tile.w, tile.h);
    g.clip();
    g.translate(-tile.x, -tile.y);
    ZLIFT = 0;
    drawFloors(g, scene);
    drawBackWalls(g, scene);
    this.drawLighting(g, scene.date);
    this.bgTiles.set(tile.id, img);
  }

  private render() {
    const c = this.ctx;
    const dpr = this.dpr;
    const { w, h, scale } = this.view;
    // what the camera can see, in isometric world coordinates
    const vx0 = this.cam.x - w / scale / 2;
    const vx1 = this.cam.x + w / scale / 2;
    const vy0 = this.cam.y - h / scale / 2;
    const vy1 = this.cam.y + h / scale / 2;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const date = this.officeDate();
    this.drawSky(c, w, h, date);

    c.translate(w / 2, h / 2);
    c.scale(scale, scale);
    c.translate(-this.cam.x, -this.cam.y);

    const scene: Scene = {
      t: this.t,
      date,
      notes: this.notes,
      officeName: this.profile.officeName,
      playerName: this.profile.displayName,
      worship: this.profile.worship,
      employeeNames: this.npcs.map((npc) => npc.def.name),
      labWorking: false,
    };

    // What the baked art depends on. The denah carries the office name
    // and the worship room; nameplates and the reception desk also carry
    // everybody's names, so a rename rebakes the furniture and nothing
    // else. A change only empties the cache it really invalidates and
    // asks for a fresh warmup queue: this frame draws live, the bake
    // follows in idle time.
    const bgKey = `${BAKE_SCALE}|${scene.officeName}|${scene.worship}`;
    const namesKey = `${BAKE_SCALE}|${scene.playerName}|${scene.officeName}|${scene.worship}|${scene.employeeNames.join("\u0000")}`;
    if (bgKey !== this.bgKey) {
      this.bgKey = bgKey;
      this.bgTiles.clear();
      this.warmupNeedsQueue = true;
    }
    if (namesKey !== this.spriteKey) {
      this.spriteKey = namesKey;
      this.spriteCache.clear();
      this.warmupNeedsQueue = true;
    }

    this.drawBackground(c, scene, vx0, vy0, vx1, vy1);
    // windows and the wall clock follow the hour, over the baked walls
    // and under everyone who might stand in front of them
    ZLIFT = 0;
    drawWindows(c, this.lighting);
    drawWallClock(c, date);
    // The room under the cursor lights up on its floor, under everyone.
    {
      const hovered = roomZoneById(this.hoveredRoomId);
      if (hovered && hovered.id !== this.focusedRoomId && !this.meetingActive) {
        drawRoomFloorHighlight(c, hovered, 0.85 + Math.sin(this.t * 4) * 0.15);
      }
      const focused = roomZoneById(this.focusedRoomId);
      if (focused) drawRoomFloorHighlight(c, focused, 0.45);
      // a soft ring on the floor under the player so you never lose yourself
      const ring = iso(this.player.x, this.player.y);
      ring.y -= elevationAt(this.player.x, this.player.y);
      c.strokeStyle = `rgba(90,225,245,${0.65 + Math.sin(this.t * 3) * 0.2})`;
      c.lineWidth = 2.8;
      c.beginPath();
      c.ellipse(ring.x, ring.y + 3, 23, 11.5, 0, 0, Math.PI * 2);
      c.stroke();
    }
    const entities = furniture(c, scene);
    if (this.warmupNeedsQueue) {
      this.warmupNeedsQueue = false;
      this.warmupScene = scene;
      this.warmupTiles = this.backgroundGeometry().filter((tile) => !this.bgTiles.has(tile.id));
      this.warmupFurniture = entities.filter(
        (e) => e.id !== undefined && !e.dyn && !this.spriteCache.has(e.id),
      );
    }
    // The first frame schedules its own warmup once it is on screen.
    // Every later render may have brought unbaked rooms into view, by
    // drag, zoom, rename, or quality change, so it asks again here.
    if (this.firstFramePainted) this.scheduleWarmup();
    const people: Array<{ person: Person; look: Appearance; name: string; isPlayer: boolean }> = [
      ...this.npcs.map((n) => ({ person: n as Person, look: n.def.look, name: n.def.name, isPlayer: false })),
      { person: this.player, look: this.profile, name: this.profile.displayName, isPlayer: true },
    ];
    for (const { person, look, isPlayer } of people) {
      entities.push({
        // back-to-front along the isometric view; sitters tuck behind their desk
        y: person.x + person.y + (person.sitting ? -12 : 0) + (isPlayer ? 0.5 : 0),
        lift: elevationAt(person.x, person.y),
        sx: iso(person.x, person.y).x,
        sy: iso(person.x, person.y).y,
        draw: (c) => {
          const q = iso(person.x, person.y);
          const swimming = inPoolWater(person.x, person.y);
          const pose: Pose = {
            dir: person.dir,
            phase: person.phase,
            gait: person.gait,
            pace: person.vel / 105,
            moving: person.path.length > 0 || (isPlayer && this.keys.size > 0 && !person.sitting),
            sitting: person.sitting,
            typing: person.typing && person.path.length === 0,
            coffee: this.t < person.coffeeUntil && !person.typing,
            blink: (this.t + person.blinkSeed) % 3.7 < 0.13,
            time: this.t + person.blinkSeed,
          };
          c.save();
          c.translate(q.x, q.y);
          // People grow a little with the office, but much less than the
          // floor did, so desks and aisles stay visibly looser.
          c.scale(1.1, 1.1);
          if (swimming) drawSwimmer(c, 0, 0, look, pose);
          else drawCharacter(c, 0, person.sitting ? -8 : 0, look, pose);
          c.restore();
        },
      });
    }
    entities.sort((a, b) => a.y - b.y);
    // No baking inside a frame, ever. A piece the idle warmup has
    // reached is one blit; a piece it has not reached yet is drawn live
    // at full detail, which is what makes the first frame complete
    // without paying for the whole building's bake up front.
    for (const e of entities) {
      // An unbaked piece can reach this far from its anchor (the bake
      // window); a baked one is culled by its real painted bounds.
      const near = e.sx === undefined || e.sy === undefined ||
        (e.sx > vx0 - 360 && e.sx < vx1 + 360 && e.sy > vy0 - 190 && e.sy < vy1 + 340);
      if (e.id !== undefined && !e.dyn) {
        const sprite = this.spriteCache.get(e.id);
        if (sprite) {
          if (sprite.x < vx1 && sprite.x + sprite.w > vx0 && sprite.y < vy1 && sprite.y + sprite.h > vy0) {
            c.drawImage(sprite.img, sprite.x, sprite.y, sprite.w, sprite.h);
          }
          continue;
        }
      }
      if (!near) continue;
      ZLIFT = e.lift ?? 0;
      e.draw(c);
    }
    ZLIFT = 0;
    drawFrontRim(c);
    // one transparent siang-malam overlay over the whole scene, the
    // office lights glowing back through it, and the room labels on top
    drawDayNight(c, this.lighting, vx0, vy0, vx1, vy1);
    // Zoomed in, every other room falls into shadow; labels stay on top.
    const dimZone = roomZoneById(this.dimRoomId);
    if (dimZone && this.focusAlpha > 0.01) drawRoomDim(c, dimZone, this.focusAlpha, vx0, vy0, vx1, vy1);
    drawRoomSigns(
      c, vx0, vy0, vx1, vy1,
      this.meetingActive ? null : this.hoveredRoomId,
      this.focusedRoomId,
      this.profile.worship,
    );

    // name tags + speech, always readable — quieter outside the spotlight
    const personAlpha = (person: Person) =>
      dimZone && this.focusAlpha > 0.01 && roomAtPoint(person.x, person.y)?.id !== dimZone.id
        ? 1 - 0.55 * this.focusAlpha
        : 1;
    for (const { person, name, isPlayer, look } of people) {
      ZLIFT = elevationAt(person.x, person.y);
      c.globalAlpha = personAlpha(person);
      this.drawNameTag(c, person, name, isPlayer, inPoolWater(person.x, person.y) ? 46 : look.sprite || look.imageUrl ? 100 : 84);
    }
    for (const { person, look } of people) {
      ZLIFT = elevationAt(person.x, person.y);
      c.globalAlpha = personAlpha(person);
      if (this.t < person.bubbleUntil && person.bubbleText) this.drawBubble(c, person, inPoolWater(person.x, person.y) ? 60 : look.sprite || look.imageUrl ? 114 : 98);
    }
    c.globalAlpha = 1;
    ZLIFT = 0;
  }

  /**
   * Paint one static piece of furniture into its own small canvas, once.
   * Its real painted bounds are found from a quarter-size probe (a few
   * thousand pixels to scan, not a full-size readback), then it is painted
   * for real at BAKE_SCALE, trimmed to those bounds. A piece that touches
   * the probe window's edge is bigger than the window and returns null, so
   * it is drawn live rather than ever clipped.
   */
  private bakeEntity(e: Entity): BakedSprite | null {
    if (e.sx === undefined || e.sy === undefined) return null;
    const WIN_W = 704;
    const WIN_H = 512;
    const PROBE = 0.25;
    const x0 = e.sx - WIN_W / 2;
    const y0 = e.sy - 330;
    if (!this.probe) {
      this.probe = document.createElement("canvas");
      this.probe.width = WIN_W * PROBE;
      this.probe.height = WIN_H * PROBE;
    }
    const g = this.probe.getContext("2d", { willReadFrequently: true });
    if (!g) return null;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.probe.width, this.probe.height);
    g.scale(PROBE, PROBE);
    g.translate(-x0, -y0);
    ZLIFT = e.lift ?? 0;
    e.draw(g);
    ZLIFT = 0;
    const { data, width, height } = g.getImageData(0, 0, this.probe.width, this.probe.height);
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] === 0) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (maxX < 0 || minX <= 0 || minY <= 0 || maxX >= width - 1 || maxY >= height - 1) return null;
    const pad = 6;
    const bx = x0 + minX / PROBE - pad;
    const by = y0 + minY / PROBE - pad;
    const bw = (maxX - minX + 1) / PROBE + pad * 2;
    const bh = (maxY - minY + 1) / PROBE + pad * 2;
    const img = document.createElement("canvas");
    img.width = Math.ceil(bw * BAKE_SCALE);
    img.height = Math.ceil(bh * BAKE_SCALE);
    const f = img.getContext("2d");
    if (!f) return null;
    f.scale(BAKE_SCALE, BAKE_SCALE);
    f.translate(-bx, -by);
    ZLIFT = e.lift ?? 0;
    e.draw(f);
    ZLIFT = 0;
    return { img, x: bx, y: by, w: bw, h: bh };
  }

  /**
   * Floors, platforms, walls and glows never move, but they are thousands
   * of tiles, flecks and window panes. They are baked once at BAKE_SCALE
   * into a grid of small cells, in idle time after the first frame (the
   * windows, wall clock and siang-malam light are drawn over them). A
   * frame blits the cells that exist and draws the missing ones live in
   * one traversal clipped to their union, so the office is complete and
   * sharp from the first frame and no frame ever pays for the bake.
   */
  private drawBackground(c: Ctx, scene: Scene, vx0: number, vy0: number, vx1: number, vy1: number) {
    const missing: BackgroundTile[] = [];
    for (const tile of this.backgroundGeometry()) {
      if (tile.x >= vx1 || tile.x + tile.w <= vx0 || tile.y >= vy1 || tile.y + tile.h <= vy0) continue;
      const img = this.bgTiles.get(tile.id);
      if (img) {
        // The canvas was ceiled to whole pixels; blitting it back at
        // canvas size over bake scale keeps the painted part exact and
        // the transparent remainder harmless, so cells meet cleanly.
        c.drawImage(img, tile.x, tile.y, img.width / BAKE_SCALE, img.height / BAKE_SCALE);
      } else {
        missing.push(tile);
      }
    }
    if (!missing.length) return;
    c.save();
    c.beginPath();
    for (const tile of missing) c.rect(tile.x, tile.y, tile.w, tile.h);
    c.clip();
    ZLIFT = 0;
    drawFloors(c, scene);
    drawBackWalls(c, scene);
    this.drawLighting(c, scene.date);
    c.restore();
  }

  /** Flat dark-slate backdrop with a soft vignette, like the reference diorama. */
  private drawSky(c: Ctx, w: number, h: number, date: Date) {
    void date;
    const key = `${Math.round(w)}x${Math.round(h)}x${this.dpr}`;
    if (this.skyCache?.key === key) {
      c.drawImage(this.skyCache.img, 0, 0, w, h);
      return;
    }
    const img = document.createElement("canvas");
    img.width = Math.max(2, Math.round(w * this.dpr));
    img.height = Math.max(2, Math.round(h * this.dpr));
    const g = img.getContext("2d");
    if (!g) return;
    g.scale(this.dpr, this.dpr);
    this.paintSky(g, w, h);
    this.skyCache = { key, img };
    c.drawImage(img, 0, 0, w, h);
  }

  private paintSky(c: Ctx, w: number, h: number) {
    const grad = c.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#4b565f");
    grad.addColorStop(0.55, "#454f57");
    grad.addColorStop(1, "#39424a");
    c.fillStyle = grad;
    c.fillRect(0, 0, w, h);
    // pixel dither, one path per tone
    c.fillStyle = "rgba(255,255,255,0.045)";
    c.beginPath();
    for (let y = 6; y < h; y += 26) {
      for (let x = 6 + ((y * 7) % 17); x < w; x += 29) c.rect(x, y, 3, 3);
    }
    c.fill();
    c.fillStyle = "rgba(10,14,18,0.10)";
    c.beginPath();
    for (let y = 19; y < h; y += 26) {
      for (let x = 16 + ((y * 11) % 13); x < w; x += 29) c.rect(x, y, 3, 3);
    }
    c.fill();
    const vig = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.36, w / 2, h / 2, Math.max(w, h) * 0.78);
    vig.addColorStop(0, "rgba(10,14,18,0)");
    vig.addColorStop(1, "rgba(10,14,18,0.34)");
    c.fillStyle = vig;
    c.fillRect(0, 0, w, h);
  }

  private drawLighting(c: Ctx, date: Date) {
    void date;
    // The HQ is lit the same at every hour; only the screens and tanks glow.
    c.save();
    c.globalCompositeOperation = "lighter";
    const glows: Array<[number, number, number, string]> = [
      [335, 375, 130, "rgba(70,230,150,0.13)"],
      [550, 385, 140, "rgba(90,220,245,0.13)"],
      [1380, 500, 220, "rgba(70,170,240,0.12)"],
      [1168, 170, 160, "rgba(70,170,240,0.10)"],
      [1120, 570, 170, "rgba(180,120,255,0.10)"],
    ];
    for (const [lx, ly, r, col] of glows) {
      const q = iso(lx, ly, 44);
      const grad = c.createRadialGradient(q.x, q.y, 8, q.x, q.y, r);
      grad.addColorStop(0, col);
      grad.addColorStop(1, "rgba(90,220,245,0)");
      c.fillStyle = grad;
      c.beginPath(); c.arc(q.x, q.y, r, 0, Math.PI * 2); c.fill();
    }
    c.restore();
  }

  private drawNameTag(c: Ctx, p: Person, name: string, isPlayer: boolean, lift = 76) {
    c.font = `700 11.5px "Trebuchet MS", Verdana, system-ui, sans-serif`;
    const w = c.measureText(name).width + 22;
    const q = iso(p.x, p.y);
    const y = q.y - lift;
    box(c, q.x - w / 2, y - 9.5, w, 19, isPlayer ? "#1d2731" : "rgba(242,247,248,0.95)", 7, isPlayer ? "#62d7e8" : "rgba(25,33,40,0.45)");
    ellipse(c, q.x - w / 2 + 9, y, 3.2, 3.2, "#4caf7d");
    label(c, name, q.x + 5, y + 0.5, 11.5, isPlayer ? "#a5f0f8" : "#222b32");
  }

  private drawBubble(c: Ctx, p: Person, lift = 90) {
    const text = p.bubbleText;
    if (p.bubbleSeenText !== text || p.bubbleSeenUntil !== p.bubbleUntil) {
      p.bubbleSeenText = text;
      p.bubbleSeenUntil = p.bubbleUntil;
      p.bubbleStartedAt = this.t;
    }
    const typing = text === "…";
    const isEmote = !typing && text.length <= 3 && !/[a-zA-Z0-9]/.test(text);
    const fontSize = isEmote ? 19 : 12.5;
    c.font = `600 ${fontSize}px "Trebuchet MS", Verdana, system-ui, sans-serif`;
    const maxW = 196;
    const words = text.split(" ");
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (c.measureText(next).width > maxW && line) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    if (line) lines.push(line);
    const textW = Math.max(...lines.map((l) => c.measureText(l).width));
    const w = typing ? 54 : textW + 20;
    const h = typing ? 28 : lines.length * (fontSize + 4) + 12;
    const motion = bubbleMotion({
      now: this.t,
      startedAt: p.bubbleStartedAt,
      until: p.bubbleUntil,
      reduced: this.reducedMotion,
    });
    const q = iso(p.x, p.y);
    const baseY = q.y - lift + motion.rise;
    const x = Math.min(ISO_BOUNDS.maxX - w - 4, Math.max(ISO_BOUNDS.minX + 4, q.x - w / 2));
    const y = baseY - h;
    c.save();
    c.globalAlpha *= motion.alpha;
    // Grow from the tail, the way a speech bubble should.
    c.translate(q.x, y + h + 8);
    c.scale(motion.scale, motion.scale);
    c.translate(-q.x, -(y + h + 8));
    box(c, x + 2, y + 3, w, h, "rgba(20,16,12,0.25)", 10);
    box(c, x, y, w, h, "#f4f8f9", 8, "rgba(25,33,40,0.6)");
    c.beginPath();
    c.moveTo(q.x - 6, y + h - 1);
    c.lineTo(q.x + 6, y + h - 1);
    c.lineTo(q.x, y + h + 8);
    c.closePath();
    c.fillStyle = "#f4f8f9"; c.fill();
    c.strokeStyle = "rgba(43,33,25,0.55)"; c.lineWidth = 1.6;
    c.beginPath(); c.moveTo(q.x - 6, y + h); c.lineTo(q.x, y + h + 8); c.lineTo(q.x + 6, y + h); c.stroke();
    if (typing) {
      // The same three-dot rhythm as the chat card, on the idle cadence.
      typingDotOffsets(this.t, this.reducedMotion).forEach((offset, i) => {
        ellipse(c, x + w / 2 + (i - 1) * 11, y + h / 2 + 1 + offset, 3, 3, "#61706a");
      });
    } else {
      lines.forEach((l, i) => {
        label(c, l, x + w / 2, y + 8 + (fontSize + 4) * (i + 0.5), fontSize, "#2b2119", "center", 600);
      });
    }
    c.restore();
  }
}
