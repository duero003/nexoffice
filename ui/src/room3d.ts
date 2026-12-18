// The 3D interiors: every room in the denah, Lab and Server first.
//
// A separate scene from the isometric office, built only while somebody
// is inside a room and thrown away on the way out, so the office itself
// never carries a 3D engine around. It is deliberately not three.js:
// this artifact ships as one bundle, and a full 3D library would make
// the office heavy to open for a scene most visits never enter. What a
// small room actually needs — textured boxes and cylinders, a depth
// buffer, one shader with the siang-malam overlay in it — fits in this
// file, and the whole scene is a few dozen draw calls.
//
// The rooms are the same rooms: furniture sits at the world coordinates
// the isometric denah already uses (40 world pixels to the metre), the
// people are whoever is really inside right now, walking their real
// walk cycle, and the light is the office's own siang-malam state,
// easing included. The camera orbits a full 360 degrees and zooms, but
// its position is always clamped inside the walls and pushed out of
// the furniture, so it can never clip through either.
import {
POOL_WATER_SOURCE,
RAPAT_OFFSET,
WING_OFFSET,
ROOM_ZONES,
drawCharacter,
drawSwimmer,
inPoolWater,
type Dir,
type InteriorPerson,
type InteriorRoomId,
type InteriorState,
} from "./office";
import {
  canvasPixelRatio,
  createAdaptiveResolution,
  createFramePacer,
  normalizeVisualQuality,
  visualProfile,
  type AdaptiveResolution,
  type FramePacer,
  type VisualQuality,
} from "./visualQuality.mjs";
import { WORSHIP, formatMinutes, prayerState, type WorshipKind } from "./worship";

type V3 = readonly [number, number, number];
type Ctx = CanvasRenderingContext2D;

/** World pixels per metre in the interiors. */
const PX = 40;
const WALL_H = 3.4;

// Draw passes, back to front where transparency cares.
const OPAQUE = 0;
const DECAL = 1; // floor shadows and light pools, over the floor
const LIQUID = 4; // tank liquid, after the plants and people inside it
const GLASS = 5;

interface Mat {
  tex?: string;
  /** Hex tint multiplied over the texture. */
  color?: string;
  alpha?: number;
  /** 0 = lit by the hour, 1 = makes its own light (screens, neon, LEDs). */
  emissive?: number;
  /** Baked face shading; false keeps the colour flat. */
  shade?: boolean;
  uv?: readonly [number, number, number, number];
}

const rgbCache = new Map<string, [number, number, number]>();
function rgb(hex: string): [number, number, number] {
  const cached = rgbCache.get(hex);
  if (cached) return cached;
  const n = parseInt(hex.slice(1), 16);
  const out: [number, number, number] = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  rgbCache.set(hex, out);
  return out;
}

const sub = (a: V3, b: V3): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): [number, number, number] => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
function norm(a: V3): [number, number, number] {
  const len = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / len, a[1] / len, a[2] / len];
}

/**
 * Vertex soup, batched by pass and texture. One vertex is position,
 * uv, colour with alpha, and how emissive it is — everything the one
 * shader needs, so a room is a handful of buffers.
 */
class Geo {
  batches = new Map<string, number[]>();

  private batch(pass: number, tex: string): number[] {
    const key = `${pass}|${tex}`;
    const found = this.batches.get(key);
    if (found) return found;
    const made: number[] = [];
    this.batches.set(key, made);
    return made;
  }

  private shadeOf(a: V3, b: V3, d: V3, mat: Mat): number {
    if (mat.shade === false || (mat.emissive ?? 0) > 0.65) return 1;
    const n = norm(cross(sub(b, a), sub(d, a)));
    // One soft ceiling key from above the south-east, like the office's
    // own baked light, over a high ambient so no wall goes muddy.
    const diff = Math.max(0, n[0] * 0.32 + n[1] * 0.86 + n[2] * 0.4);
    return 0.76 + 0.3 * diff;
  }

  /** A quad seen from its front: bottom-left, bottom-right, top-right, top-left. */
  quad(pass: number, mat: Mat, a: V3, b: V3, c: V3, d: V3) {
    const out = this.batch(pass, mat.tex ?? "white");
    const [r, g, bl] = rgb(mat.color ?? "#ffffff");
    const s = this.shadeOf(a, b, d, mat);
    const [u0, v0, u1, v1] = mat.uv ?? [0, 0, 1, 1];
    const alpha = mat.alpha ?? 1;
    const em = mat.emissive ?? 0;
    const verts: Array<[V3, number, number]> = [
      [a, u0, v0], [b, u1, v0], [c, u1, v1],
      [a, u0, v0], [c, u1, v1], [d, u0, v1],
    ];
    for (const [p, u, v] of verts) out.push(p[0], p[1], p[2], u, v, r * s, g * s, bl * s, alpha, em);
  }

  tri(pass: number, mat: Mat, a: V3, b: V3, c: V3, uvs?: Array<[number, number]>) {
    const out = this.batch(pass, mat.tex ?? "white");
    const [r, g, bl] = rgb(mat.color ?? "#ffffff");
    const s = this.shadeOf(a, b, c, mat);
    const alpha = mat.alpha ?? 1;
    const em = mat.emissive ?? 0;
    const pts = [a, b, c];
    pts.forEach((p, i) => {
      const uv = uvs?.[i] ?? [0.5, 0.5];
      out.push(p[0], p[1], p[2], uv[0], uv[1], r * s, g * s, bl * s, alpha, em);
    });
  }

  box(
    pass: number,
    cx: number, cy: number, cz: number,
    sx: number, sy: number, sz: number,
    faces: Mat | { px?: Mat; nx?: Mat; pz?: Mat; nz?: Mat; py?: Mat; ny?: Mat; all?: Mat },
    rotY = 0,
  ) {
    const f = "tex" in faces || "color" in faces || "emissive" in faces || "alpha" in faces
      ? { all: faces as Mat }
      : (faces as { px?: Mat; nx?: Mat; pz?: Mat; nz?: Mat; py?: Mat; ny?: Mat; all?: Mat });
    const m = (k: "px" | "nx" | "pz" | "nz" | "py" | "ny") => f[k] ?? f.all ?? { color: "#39434c" };
    const x0 = cx - sx / 2, x1 = cx + sx / 2;
    const y0 = cy - sy / 2, y1 = cy + sy / 2;
    const z0 = cz - sz / 2, z1 = cz + sz / 2;
    const cos = Math.cos(rotY), sin = Math.sin(rotY);
    const at = (x: number, y: number, z: number): V3 => rotY
      ? [cx + (x - cx) * cos + (z - cz) * sin, y, cz - (x - cx) * sin + (z - cz) * cos]
      : [x, y, z];
    this.quad(pass, m("pz"), at(x0, y0, z1), at(x1, y0, z1), at(x1, y1, z1), at(x0, y1, z1));
    this.quad(pass, m("nz"), at(x1, y0, z0), at(x0, y0, z0), at(x0, y1, z0), at(x1, y1, z0));
    this.quad(pass, m("px"), at(x1, y0, z1), at(x1, y0, z0), at(x1, y1, z0), at(x1, y1, z1));
    this.quad(pass, m("nx"), at(x0, y0, z0), at(x0, y0, z1), at(x0, y1, z1), at(x0, y1, z0));
    this.quad(pass, m("py"), at(x0, y1, z1), at(x1, y1, z1), at(x1, y1, z0), at(x0, y1, z0));
    this.quad(pass, m("ny"), at(x0, y0, z0), at(x1, y0, z0), at(x1, y0, z1), at(x0, y0, z1));
  }

  /** An upright cylinder standing on y0. */
  cyl(
    pass: number, cx: number, y0: number, cz: number, r: number, h: number,
    mat: Mat, capMat?: Mat, seg = 24, rTop = r,
  ) {
    const at = (a: number, y: number, rr: number): V3 => [cx + Math.sin(a) * rr, y, cz + Math.cos(a) * rr];
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      this.quad(pass, { ...mat, uv: [i / seg, 0, (i + 1) / seg, 1] },
        at(a0, y0, r), at(a1, y0, r), at(a1, y0 + h, rTop), at(a0, y0 + h, rTop));
      if (capMat) {
        const uvOf = (a: number): [number, number] => [0.5 + Math.sin(a) / 2, 0.5 - Math.cos(a) / 2];
        this.tri(pass, capMat, [cx, y0 + h, cz], at(a0, y0 + h, rTop), at(a1, y0 + h, rTop),
          [[0.5, 0.5], uvOf(a0), uvOf(a1)]);
      }
    }
  }

  /** A tube between two points — pipes, stems, microscope arms, cables. */
  tube(pass: number, a: V3, b: V3, r: number, mat: Mat, seg = 10) {
    const axis = norm(sub(b, a));
    const helper: V3 = Math.abs(axis[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = norm(cross(axis, helper));
    const v = norm(cross(axis, u));
    const at = (p: V3, t: number): V3 => [
      p[0] + (u[0] * Math.cos(t) + v[0] * Math.sin(t)) * r,
      p[1] + (u[1] * Math.cos(t) + v[1] * Math.sin(t)) * r,
      p[2] + (u[2] * Math.cos(t) + v[2] * Math.sin(t)) * r,
    ];
    for (let i = 0; i < seg; i++) {
      const t0 = (i / seg) * Math.PI * 2;
      const t1 = ((i + 1) / seg) * Math.PI * 2;
      this.quad(pass, mat, at(a, t0), at(a, t1), at(b, t1), at(b, t0));
    }
  }

  /** A flat quad on the floor (or ceiling), texture bottom edge to the south. */
  floorQuad(pass: number, mat: Mat, cx: number, y: number, cz: number, sx: number, sz: number) {
    this.quad(pass, mat,
      [cx - sx / 2, y, cz + sz / 2], [cx + sx / 2, y, cz + sz / 2],
      [cx + sx / 2, y, cz - sz / 2], [cx - sx / 2, y, cz - sz / 2]);
  }
}

// ---------------------------------------------------------- canvas textures
// Painted once, when the room is entered, in the office's own palette:
// dark slate, cyan neon, orange accents. Screens and rack fronts carry
// their detail here, so the geometry can stay simple and light.

function canvasOf(w: number, h: number, draw: (c: Ctx, w: number, h: number) => void): HTMLCanvasElement {
  const img = document.createElement("canvas");
  img.width = w;
  img.height = h;
  const c = img.getContext("2d");
  if (c) draw(c, w, h);
  return img;
}

function rr(c: Ctx, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function fill(c: Ctx, col: string, x: number, y: number, w: number, h: number, r = 0) {
  c.fillStyle = col;
  if (r > 0) {
    rr(c, x, y, w, h, r);
    c.fill();
  } else c.fillRect(x, y, w, h);
}

function dot(c: Ctx, col: string, x: number, y: number, r: number) {
  c.fillStyle = col;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}

function text(c: Ctx, s: string, x: number, y: number, size: number, col: string, align: CanvasTextAlign = "left", weight = 700) {
  c.font = `${weight} ${size}px "Trebuchet MS", Verdana, system-ui, sans-serif`;
  c.fillStyle = col;
  c.textAlign = align;
  c.textBaseline = "middle";
  c.fillText(s, x, y);
}

/** Deterministic little random, so a room looks the same every visit. */
function seeded(seed: number) {
  let n = seed * 7919 + 13;
  return () => {
    n = (n * 16807) % 2147483647;
    return (n % 10000) / 10000;
  };
}

/** A dashboard screen: dark glass, cyan panels, one honest-looking graph. */
type ScreenKind = "data" | "chart" | "status" | "timeline" | "script" | "art" | "audio" | "grid" | "present" | "viewport";

function screenTexture(title: string, accent: string, seed: number, kind: ScreenKind) {
  return canvasOf(512, 320, (c, w, h) => {
    const rnd = seeded(seed);
    const grad = c.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#122a38");
    grad.addColorStop(1, "#0a1a26");
    c.fillStyle = grad;
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "rgba(98,215,232,0.13)";
    c.lineWidth = 1;
    for (let x = 32; x < w; x += 32) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); }
    for (let y = 32; y < h; y += 32) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
    fill(c, "rgba(98,215,232,0.16)", 0, 0, w, 44);
    dot(c, "#5ce8a0", 26, 22, 7);
    text(c, title, 46, 23, 21, "#c9f2f8");
    text(c, "● LIVE", w - 20, 23, 16, accent, "right");
    if (kind === "chart") {
      // bars and the line that matters
      for (let i = 0; i < 14; i++) {
        const bh = 40 + rnd() * 150;
        fill(c, i % 4 === 3 ? accent : "rgba(98,215,232,0.55)", 34 + i * 32, h - 38 - bh, 19, bh, 3);
      }
      c.strokeStyle = "#f2c14e";
      c.lineWidth = 4;
      c.lineJoin = "round";
      c.beginPath();
      for (let i = 0; i <= 13; i++) {
        const x = 43 + i * 32;
        const y = h - 70 - i * 9 - rnd() * 36;
        if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
        dot(c, "#f2c14e", x, y, 4);
      }
      c.stroke();
    } else if (kind === "status") {
      const rows = ["SISTEM", "RENDER", "CADANGAN", "JARINGAN", "PENDINGIN"];
      rows.forEach((row, i) => {
        const y = 74 + i * 47;
        fill(c, "rgba(255,255,255,0.06)", 22, y - 19, w - 44, 38, 8);
        dot(c, i === 3 ? "#f2c14e" : "#5ce8a0", 48, y, 8);
        text(c, row, 72, y + 1, 18, "#c9f2f8");
        const bw = 120 + rnd() * 130;
        fill(c, "rgba(98,215,232,0.18)", 230, y - 7, 190, 14, 7);
        fill(c, i === 3 ? "#f2c14e" : "#62d7e8", 230, y - 7, bw, 14, 7);
        text(c, i === 3 ? "CEK" : "OK", w - 36, y + 1, 16, i === 3 ? "#f2c14e" : "#5ce8a0", "right");
      });
    } else if (kind === "timeline") {
      // a preview over the timeline tracks
      fill(c, "#f4e8c8", 22, 60, 218, 142, 10);
      dot(c, "#f2c14e", 196, 94, 24);
      c.strokeStyle = "#26313a";
      c.lineWidth = 6;
      c.lineCap = "round";
      c.beginPath(); c.arc(105, 108, 24, 0, Math.PI * 2); c.stroke();
      c.beginPath();
      c.moveTo(105, 132); c.lineTo(105, 170);
      c.moveTo(105, 144); c.lineTo(72, 160); c.moveTo(105, 144); c.lineTo(142, 128);
      c.moveTo(105, 170); c.lineTo(82, 196); c.moveTo(105, 170); c.lineTo(130, 196);
      c.stroke();
      dot(c, "#26313a", 97, 104, 3.5); dot(c, "#26313a", 114, 104, 3.5);
      c.strokeStyle = "#c2543a"; c.lineWidth = 5;
      c.beginPath(); c.moveTo(38, 202); c.lineTo(224, 202); c.stroke();
      fill(c, "rgba(255,255,255,0.07)", 258, 60, 232, 142, 10);
      text(c, "HOOK 3 DETIK", 278, 84, 17, accent);
      for (let i = 0; i < 4; i++) {
        fill(c, i === 0 ? "#e8762e" : "rgba(98,215,232,0.55)", 278, 106 + i * 23, 150 - i * 18, 11, 5);
      }
      const tracks = ["#2fd4c4", "#e8762e", "#c97bdb"];
      tracks.forEach((col, row) => {
        fill(c, "rgba(255,255,255,0.07)", 22, 222 + row * 30, w - 44, 23, 6);
        let x = 30;
        let i = 0;
        while (x < w - 70) {
          const cw = 42 + ((i * 37 + row * 19 + seed) % 56);
          fill(c, col, x, 226 + row * 30, Math.min(cw, w - 36 - x), 15, 4);
          x += cw + 8; i++;
        }
      });
      fill(c, "#f2c14e", 318, 216, 4, 94);
      dot(c, "#f2c14e", 320, 216, 8);
    } else if (kind === "script") {
      // a document page with one line circled
      fill(c, "#eef2ee", 42, 58, 300, 244, 8);
      text(c, "HOOK", 68, 82, 15, "#c2543a");
      for (let i = 0; i < 11; i++) {
        const lw = i % 4 === 3 ? 150 : 238 - ((i * 23) % 36);
        fill(c, i < 2 ? "#f2c14e" : "#aebbb4", 68, 102 + i * 17, lw, 8, 4);
      }
      c.strokeStyle = "#e0654a"; c.lineWidth = 4;
      c.beginPath(); c.ellipse(192, 112, 138, 27, -0.02, 0, Math.PI * 2); c.stroke();
      c.strokeStyle = accent; c.lineWidth = 4; c.lineCap = "round";
      c.beginPath();
      c.moveTo(330, 282); c.quadraticCurveTo(414, 282, 414, 190);
      c.quadraticCurveTo(414, 104, 336, 104);
      c.stroke();
      c.beginPath(); c.moveTo(336, 104); c.lineTo(356, 92); c.moveTo(336, 104); c.lineTo(358, 114); c.stroke();
      text(c, "balik ke awal", 414, 190, 16, "#c9f2f8", "center");
    } else if (kind === "art") {
      // a poster in progress: three big words, one shape
      fill(c, "#175e6b", 22, 60, 330, 244, 12);
      dot(c, "#f2c14e", 286, 128, 54);
      c.strokeStyle = "#10222c"; c.lineWidth = 7; c.lineCap = "round";
      c.beginPath(); c.arc(286, 128, 54, 0, Math.PI * 2); c.stroke();
      text(c, "?", 286, 132, 74, "#10222c", "center");
      text(c, "KOK BISA", 48, 108, 43, "#ffffff");
      text(c, "GINI?!", 48, 158, 43, "#f2c14e");
      c.strokeStyle = "#ffffff"; c.lineWidth = 7;
      c.beginPath(); c.arc(112, 224, 27, 0, Math.PI * 2); c.stroke();
      c.beginPath();
      c.moveTo(112, 251); c.lineTo(112, 286);
      c.moveTo(112, 262); c.lineTo(74, 282); c.moveTo(112, 262); c.lineTo(158, 240);
      c.stroke();
      dot(c, "#ffffff", 103, 220, 4); dot(c, "#ffffff", 122, 220, 4);
      const palette = ["#e8762e", "#f2c14e", "#2fd4c4", "#c97bdb", "#e0654a", "#5ce8a0"];
      palette.forEach((col, i) => dot(c, col, 392 + (i % 2) * 52, 92 + Math.floor(i / 2) * 56, 20));
      for (let i = 0; i < 3; i++) fill(c, "rgba(98,215,232,0.55)", 374, 252 + i * 18, 96 - i * 16, 9, 4);
    } else if (kind === "audio") {
      // an audio waveform, faders under it
      for (let i = 0; i < 56; i++) {
        const bh = 18 + Math.abs(Math.sin(i * 0.55 + seed)) * 92 + rnd() * 22;
        fill(c, i % 9 === 4 ? accent : "#2fd4c4", 28 + i * 8.2, 138 - bh / 2, 5, bh, 2.5);
      }
      fill(c, "#f2c14e", 292, 62, 4, 152);
      for (let i = 0; i < 8; i++) {
        const x = 52 + i * 58;
        fill(c, "rgba(255,255,255,0.14)", x, 238, 6, 62, 3);
        fill(c, i % 3 ? "#f2c14e" : "#e0654a", x - 11, 246 + ((i * 29 + seed) % 42), 28, 12, 5);
        dot(c, "#5ce8a0", x + 3, 228, 5);
      }
    } else if (kind === "grid") {
      // the office watching itself: one feed per wing
      const feeds = ["#175e6b", "#274b73", "#1d5c46", "#4a3374", "#6b4a1f", "#263f52"];
      feeds.forEach((col, i) => {
        const x = 22 + (i % 3) * 160;
        const y = 60 + Math.floor(i / 3) * 128;
        fill(c, col, x, y, 148, 116, 9);
        c.fillStyle = "rgba(8,14,20,0.55)";
        c.beginPath();
        c.moveTo(x, y + 116); c.lineTo(x + 34, y + 66); c.lineTo(x + 70, y + 82);
        c.lineTo(x + 104, y + 58); c.lineTo(x + 148, y + 84); c.lineTo(x + 148, y + 116);
        c.closePath(); c.fill();
        for (let j = 0; j < 7; j++) {
          fill(c, j % 2 ? "#7deaf5" : "#f2c14e", x + 16 + ((j * 31 + i * 13) % 116), y + 72 + ((j * 17) % 32), 8, 6, 2);
        }
        dot(c, "#e0654a", x + 16, y + 16, 6);
        text(c, `KAM ${i + 1}`, x + 30, y + 17, 13, "#e6f7fa");
      });
    } else if (kind === "present") {
      // one idea in the middle, the team around it
      const cx = w / 2, cy = 184;
      const nodes: Array<[number, number, string]> = [
        [92, 104, "#2fd4c4"], [92, 264, "#f2c14e"], [420, 104, "#c97bdb"], [420, 264, "#5ce8a0"],
      ];
      c.strokeStyle = "rgba(125,234,245,0.65)"; c.lineWidth = 4;
      for (const [x, y] of nodes) { c.beginPath(); c.moveTo(cx, cy); c.lineTo(x, y); c.stroke(); }
      dot(c, accent, cx, cy, 58);
      dot(c, "#122a38", cx, cy, 49);
      text(c, "IDE", cx, cy - 8, 30, "#ffffff", "center");
      text(c, "VIDEO", cx, cy + 22, 17, "#a5f0f8", "center");
      nodes.forEach(([x, y, col], i) => {
        dot(c, col, x, y, 34);
        dot(c, "#122a38", x, y, 27);
        text(c, ["NASKAH", "EDIT", "VISUAL", "SOUND"][i] ?? "", x, y, 12.5, "#e6f7fa", "center");
      });
    } else if (kind === "viewport") {
      // a 3D viewport: a bridge wireframe over the grid
      c.strokeStyle = "rgba(98,215,232,0.30)"; c.lineWidth = 2;
      for (let i = 0; i <= 10; i++) {
        c.beginPath(); c.moveTo(56 + i * 40, 292); c.lineTo(150 + i * 22, 208); c.stroke();
      }
      for (let i = 0; i < 4; i++) {
        c.beginPath(); c.moveTo(56 + i * 31, 292 - i * 28); c.lineTo(456 - i * 31, 292 - i * 28); c.stroke();
      }
      c.strokeStyle = accent; c.lineWidth = 5; c.lineJoin = "round";
      c.beginPath();
      c.moveTo(66, 238); c.quadraticCurveTo(256, 92, 446, 238);
      c.moveTo(66, 238); c.lineTo(446, 238);
      c.stroke();
      c.lineWidth = 3;
      for (let i = 1; i < 9; i++) {
        const x = 66 + i * 47.5;
        const y = 238 - Math.sin((i / 9) * Math.PI) * 104;
        c.beginPath(); c.moveTo(x, y); c.lineTo(x, 238); c.stroke();
        dot(c, "#7deaf5", x, y, 5);
      }
      dot(c, "#f2c14e", 256, 92, 18);
      text(c, "SENJA · KAMERA 2", 34, 78, 16, "#a5f0f8");
    } else {
      // panels of readings, a waveform, and a ring
      for (let i = 0; i < 3; i++) {
        const x = 22 + i * 112;
        fill(c, "rgba(255,255,255,0.07)", x, 60, 100, 76, 10);
        text(c, ["SUHU", "ALIRAN", "CAHAYA"][i] ?? "", x + 14, 80, 13, "#7fb8c8");
        text(c, ["SEJUK", "STABIL", "SIANG"][i] ?? "", x + 14, 108, 19, i === 1 ? accent : "#e6f7fa");
      }
      c.strokeStyle = "rgba(98,215,232,0.25)";
      c.lineWidth = 10;
      c.beginPath(); c.arc(432, 98, 36, 0, Math.PI * 2); c.stroke();
      c.strokeStyle = accent;
      c.beginPath(); c.arc(432, 98, 36, -Math.PI / 2, Math.PI * 0.9); c.stroke();
      c.strokeStyle = "#62d7e8";
      c.lineWidth = 3.5;
      c.lineJoin = "round";
      c.beginPath();
      for (let x = 22; x <= w - 22; x += 8) {
        const y = 218 + Math.sin(x / 34 + seed) * 30 + Math.sin(x / 9) * 8;
        if (x === 22) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.stroke();
      c.strokeStyle = "rgba(242,193,78,0.8)";
      c.beginPath();
      for (let x = 22; x <= w - 22; x += 8) {
        const y = 272 + Math.cos(x / 44 + seed * 2) * 16;
        if (x === 22) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.stroke();
    }
    // glass sheen
    c.fillStyle = "rgba(255,255,255,0.07)";
    c.beginPath();
    c.moveTo(w * 0.12, h); c.lineTo(w * 0.4, 0); c.lineTo(w * 0.56, 0); c.lineTo(w * 0.28, h);
    c.closePath(); c.fill();
  });
}

function signTexture(labelText: string, sub: string) {
  return canvasOf(512, 128, (c, w, h) => {
    fill(c, "#141e28", 0, 0, w, h, 18);
    c.strokeStyle = "#62d7e8";
    c.lineWidth = 5;
    rr(c, 5, 5, w - 10, h - 10, 15);
    c.stroke();
    dot(c, "#5ce8a0", 44, h / 2, 10);
    text(c, labelText, 74, h / 2 - 14, 46, "#a5f0f8");
    text(c, sub, 76, h / 2 + 30, 19, "#7fb8c8", "left", 600);
  });
}

/** Slate wall panels, one tile of 2.4 m by the full wall height. */
function wallTexture(base: string, panel: string, band: string) {
  return canvasOf(512, 512, (c, w, h) => {
    const rnd = seeded(7);
    c.fillStyle = base;
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 2; i++) {
      const x = i * 256;
      fill(c, panel, x + 7, 26, 242, 330, 8);
      c.strokeStyle = "rgba(10,16,22,0.55)";
      c.lineWidth = 3;
      rr(c, x + 7, 26, 242, 330, 8);
      c.stroke();
      c.strokeStyle = "rgba(255,255,255,0.09)";
      c.lineWidth = 2;
      c.beginPath(); c.moveTo(x + 12, 31); c.lineTo(x + 244, 31); c.stroke();
      for (const [bx, by] of [[22, 42], [234, 42], [22, 340], [234, 340]] as const) {
        dot(c, "rgba(12,18,24,0.8)", x + bx, by, 4);
        dot(c, "rgba(255,255,255,0.22)", x + bx - 1, by - 1, 1.6);
      }
    }
    // vents low on the panel
    for (let i = 0; i < 6; i++) fill(c, "rgba(10,16,22,0.5)", 36, 292 + i * 9, 84, 4.5, 2);
    // the dark skirting band the whole HQ wears, cyan line over it
    fill(c, band, 0, 408, w, h - 408);
    fill(c, "#62d7e8", 0, 400, w, 7);
    fill(c, "rgba(255,255,255,0.10)", 0, 0, w, 12);
    // pixel dither, like the diorama
    for (let i = 0; i < 260; i++) {
      c.fillStyle = rnd() > 0.5 ? "rgba(255,255,255,0.05)" : "rgba(8,12,18,0.09)";
      c.fillRect(rnd() * w, rnd() * h, 4, 4);
    }
    // soft shadow where wall meets floor and ceiling
    const ao = c.createLinearGradient(0, h - 90, 0, h);
    ao.addColorStop(0, "rgba(5,9,14,0)");
    ao.addColorStop(1, "rgba(5,9,14,0.42)");
    c.fillStyle = ao;
    c.fillRect(0, h - 90, w, 90);
    const top = c.createLinearGradient(0, 0, 0, 60);
    top.addColorStop(0, "rgba(5,9,14,0.4)");
    top.addColorStop(1, "rgba(5,9,14,0)");
    c.fillStyle = top;
    c.fillRect(0, 0, w, 60);
  });
}

function ceilingTexture() {
  return canvasOf(512, 512, (c, w, h) => {
    c.fillStyle = "#242d36";
    c.fillRect(0, 0, w, h);
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
      fill(c, "#2b353f", x * 256 + 6, y * 256 + 6, 244, 244, 6);
      c.strokeStyle = "rgba(8,12,18,0.7)";
      c.lineWidth = 3;
      rr(c, x * 256 + 6, y * 256 + 6, 244, 244, 6);
      c.stroke();
      for (let i = 0; i < 7; i++) fill(c, "rgba(10,16,22,0.55)", x * 256 + 34, y * 256 + 180 + i * 8, 70, 4, 2);
    }
  });
}

function radialTexture(inner: string, outer: string) {
  return canvasOf(128, 128, (c, w, h) => {
    const g = c.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    g.addColorStop(0, inner);
    g.addColorStop(0.55, outer);
    g.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  });
}

/** The lab's pale tile, painted whole: grout, safety line, tank glow stain. */
function labFloorTexture() {
  return canvasOf(1200, 800, (c, w, h) => {
    const rnd = seeded(21);
    const m = 125; // pixels per metre, north-west corner at 0,0
    c.fillStyle = "#b9cdd0";
    c.fillRect(0, 0, w, h);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 12; x++) {
      const tones = ["#c7d9da", "#bfd3d5", "#cddede", "#b7cbce"];
      fill(c, tones[Math.floor(rnd() * tones.length)] ?? "#c7d9da", x * 100 + 2, y * 100 + 2, 96, 96, 4);
      c.fillStyle = "rgba(255,255,255,0.20)";
      c.fillRect(x * 100 + 2, y * 100 + 2, 96, 5);
    }
    for (let i = 0; i < 900; i++) {
      c.fillStyle = rnd() > 0.5 ? "rgba(255,255,255,0.13)" : "rgba(60,90,100,0.10)";
      c.fillRect(rnd() * w, rnd() * h, 3.5, 3.5);
    }
    // the green the tanks spill, and the orange line nobody crosses with kopi
    const gx = 5.7 * m, gy = 0.35 * m, gw = 3.75 * m, gh = 1.7 * m;
    const spill = c.createRadialGradient(gx + gw / 2, gy + gh / 2, 30, gx + gw / 2, gy + gh / 2, gw / 1.5);
    spill.addColorStop(0, "rgba(64,220,150,0.34)");
    spill.addColorStop(1, "rgba(64,220,150,0)");
    c.fillStyle = spill;
    c.fillRect(gx - 90, gy - 60, gw + 180, gh + 170);
    c.strokeStyle = "#e8762e";
    c.lineWidth = 7;
    c.setLineDash([30, 16]);
    rr(c, gx - 14, gy - 12, gw + 28, gh + 34, 16);
    c.stroke();
    c.setLineDash([]);
    // cyan guide line from the door to the island
    c.strokeStyle = "rgba(47,180,200,0.75)";
    c.lineWidth = 6;
    c.beginPath();
    c.moveTo(w - 6, 3.2 * m);
    c.lineTo(7.6 * m, 3.2 * m);
    c.quadraticCurveTo(7.1 * m, 3.2 * m, 7.1 * m, 3.75 * m);
    c.lineTo(7.1 * m, 4.6 * m);
    c.stroke();
    for (const [dx, dy] of [[2.2, 2.6], [5.2, 5.4], [8.4, 4.9]] as const) {
      dot(c, "#7d939a", dx * m, dy * m, 17);
      dot(c, "#54666e", dx * m, dy * m, 12);
      for (let i = 0; i < 5; i++) fill(c, "#39474f", dx * m - 9, dy * m - 8 + i * 4.5, 18, 2.4);
    }
    // edges fall into shadow under the walls
    const edge = (x: number, y: number, ew: number, eh: number, horiz: boolean, flip: boolean) => {
      const g = horiz ? c.createLinearGradient(0, y, 0, y + eh) : c.createLinearGradient(x, 0, x + ew, 0);
      g.addColorStop(flip ? 1 : 0, "rgba(20,34,40,0.34)");
      g.addColorStop(flip ? 0 : 1, "rgba(20,34,40,0)");
      c.fillStyle = g;
      c.fillRect(x, y, ew, eh);
    };
    edge(0, 0, w, 60, true, false);
    edge(0, h - 60, w, 60, true, true);
    edge(0, 0, 60, h, false, false);
    edge(w - 60, 0, 60, h, false, true);
  });
}

/** The server room's raised floor: perforated cold aisles, cable runs. */
function serverFloorTexture() {
  return canvasOf(900, 900, (c, w, h) => {
    const rnd = seeded(33);
    const m = 125;
    c.fillStyle = "#272f38";
    c.fillRect(0, 0, w, h);
    const tile = 112.5;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      fill(c, (x + y) % 2 ? "#303a44" : "#2c353f", x * tile + 2, y * tile + 2, tile - 4, tile - 4, 5);
      c.fillStyle = "rgba(255,255,255,0.07)";
      c.fillRect(x * tile + 2, y * tile + 2, tile - 4, 4);
      for (const [bx, by] of [[12, 12], [tile - 12, 12], [12, tile - 12], [tile - 12, tile - 12]] as const) {
        dot(c, "rgba(10,15,20,0.8)", x * tile + bx, y * tile + by, 3.4);
      }
    }
    // perforated cold-aisle panels in front of every rack row
    for (const ax of [1.95, 4.35, 6.7]) {
      for (let y = 0.55; y < 4.7; y += 0.9) {
        fill(c, "#232b34", ax * m, y * m, 0.62 * m, 0.82 * m, 6);
        c.fillStyle = "rgba(98,215,232,0.20)";
        for (let py = 0; py < 9; py++) for (let px = 0; px < 6; px++) {
          c.beginPath();
          c.arc(ax * m + 12 + px * 12.5, y * m + 12 + py * 10.5, 3.2, 0, Math.PI * 2);
          c.fill();
        }
      }
    }
    // the coloured cable runs the isometric room already has
    for (const [gx, col] of [[2.3, "#e8762e"], [2.55, "#2fd4c4"], [4.7, "#f2c14e"], [4.95, "#e0654a"]] as const) {
      c.strokeStyle = col;
      c.lineWidth = 5;
      c.beginPath();
      c.moveTo(gx * m, 0.4 * m);
      c.lineTo(gx * m, 5.2 * m);
      c.stroke();
    }
    // cyan aisle light, and hazard teeth at the door
    fill(c, "rgba(98,215,232,0.85)", 0.25 * m, 5.55 * m, 6.7 * m, 6);
    c.save();
    c.beginPath();
    c.rect(1.15 * m, h - 34, 2.1 * m, 30);
    c.clip();
    fill(c, "#e8c33c", 1.15 * m, h - 34, 2.1 * m, 30);
    c.fillStyle = "#23282e";
    for (let i = -2; i < 14; i++) {
      c.save();
      c.translate(1.15 * m + i * 26, h - 34);
      c.rotate(0.7);
      c.fillRect(0, -10, 12, 60);
      c.restore();
    }
    c.restore();
    for (let i = 0; i < 500; i++) {
      c.fillStyle = rnd() > 0.5 ? "rgba(255,255,255,0.05)" : "rgba(5,9,14,0.12)";
      c.fillRect(rnd() * w, rnd() * h, 4, 4);
    }
    const vig = c.createRadialGradient(w / 2, h / 2, w * 0.3, w / 2, h / 2, w * 0.74);
    vig.addColorStop(0, "rgba(4,8,13,0)");
    vig.addColorStop(1, "rgba(4,8,13,0.4)");
    c.fillStyle = vig;
    c.fillRect(0, 0, w, h);
  });
}

/** One double server rack from the front: units, vents, handles, dim LEDs. */
function rackTexture(seed: number, labelText: string) {
  return canvasOf(512, 640, (c, w, h) => {
    const rnd = seeded(seed);
    c.fillStyle = "#171e26";
    c.fillRect(0, 0, w, h);
    for (let col = 0; col < 2; col++) {
      const x = col * 256 + 10;
      fill(c, "#1f2832", x, 8, 236, h - 16, 10);
      c.strokeStyle = "rgba(98,215,232,0.28)";
      c.lineWidth = 2.5;
      rr(c, x, 8, 236, h - 16, 10);
      c.stroke();
      // header with the rack's name and its cyan strip
      fill(c, "#62d7e8", x + 12, 18, 212, 6, 3);
      text(c, col === 0 ? labelText : `${labelText}·B`, x + 14, 46, 19, "#a5f0f8");
      dot(c, "#5ce8a0", x + 214, 46, 6);
      let y = 70;
      let row = 0;
      while (y < h - 46) {
        const uh = row % 5 === 4 ? 62 : 34;
        const tones = ["#2b3641", "#323f4b", "#27313c", "#36434f"];
        fill(c, tones[Math.floor(rnd() * tones.length)] ?? "#2b3641", x + 12, y, 212, uh - 6, 6);
        c.fillStyle = "rgba(255,255,255,0.10)";
        c.fillRect(x + 12, y, 212, 4);
        // vent slots
        c.fillStyle = "#121922";
        const slots = uh > 40 ? 4 : 2;
        for (let s = 0; s < slots; s++) {
          for (let i = 0; i < 9; i++) c.fillRect(x + 26 + i * 11, y + 8 + s * 12, 6.5, 7);
        }
        // drive bays on the tall units
        if (uh > 40) {
          for (let i = 0; i < 4; i++) {
            fill(c, "#1a232d", x + 132 + (i % 2) * 44, y + 8 + Math.floor(i / 2) * 24, 38, 19, 4);
            dot(c, i === 2 ? "#f2c14e" : "#2c7a5c", x + 140 + (i % 2) * 44, y + 17 + Math.floor(i / 2) * 24, 3);
          }
        } else {
          // dim LEDs; the bright blinking ones are real geometry over these
          for (let i = 0; i < 5; i++) {
            dot(c, i === 4 ? "#6b5a26" : "#1f5c46", x + 148 + i * 15, y + 14, 4.2);
          }
          fill(c, "rgba(10,15,20,0.75)", x + 196, y + 6, 18, uh - 18, 4);
        }
        if (row % 6 === 2) fill(c, "#e8762e", x + 12, y, 7, uh - 6, 3);
        y += uh;
        row++;
      }
      fill(c, "#121922", x + 12, h - 34, 212, 16, 5);
      for (let i = 0; i < 16; i++) fill(c, "#0b1118", x + 22 + i * 13, h - 30, 7, 8);
    }
  });
}

function rackSideTexture() {
  return canvasOf(256, 512, (c, w, h) => {
    c.fillStyle = "#202933";
    c.fillRect(0, 0, w, h);
    fill(c, "#252f3a", 14, 14, w - 28, h - 28, 10);
    c.strokeStyle = "rgba(8,12,18,0.65)";
    c.lineWidth = 3;
    rr(c, 14, 14, w - 28, h - 28, 10);
    c.stroke();
    c.fillStyle = "rgba(10,15,20,0.8)";
    for (let y = 0; y < 18; y++) for (let x = 0; x < 8; x++) {
      c.beginPath();
      c.arc(48 + x * 23, 70 + y * 17, 5, 0, Math.PI * 2);
      c.fill();
    }
    fill(c, "#62d7e8", 14, 30, w - 28, 5);
    text(c, "ORIVEX", w / 2, h - 44, 20, "rgba(165,240,248,0.55)", "center");
  });
}

/** Lab bench cabinets: drawers, cupboards, teal handles. */
function cabinetTexture() {
  return canvasOf(512, 256, (c, w, h) => {
    c.fillStyle = "#5d747c";
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 3; i++) {
      const x = i * 171 + 8;
      fill(c, "#6d868f", x, 12, 155, 62, 8);
      fill(c, "#2fd4c4", x + 52, 36, 52, 10, 5);
      fill(c, i === 1 ? "#647c85" : "#6d868f", x, 86, 155, 156, 8);
      c.strokeStyle = "rgba(20,36,42,0.5)";
      c.lineWidth = 3;
      rr(c, x, 86, 155, 156, 8);
      c.stroke();
      fill(c, "#39474f", x + (i % 2 ? 14 : 128), 104, 9, 52, 4);
      if (i === 1) {
        // one glass cupboard, bottles inside
        fill(c, "#22343e", x + 14, 100, 127, 128, 6);
        const cols = ["#3ec98a", "#62d7e8", "#c97bdb", "#f2c14e"];
        for (let s = 0; s < 2; s++) {
          fill(c, "rgba(165,240,248,0.35)", x + 14, 158 + s * 62, 127, 4);
          cols.forEach((col, b) => {
            fill(c, col, x + 28 + b * 30, 118 + s * 62, 17, 40, 5);
            fill(c, "#e8f0ee", x + 32 + b * 30, 130 + s * 62, 9, 13, 2);
          });
        }
      }
    }
    fill(c, "rgba(10,20,26,0.45)", 0, h - 18, w, 18);
  });
}

function posterTexture(kind: "plant" | "safety" | "cables") {
  return canvasOf(320, 420, (c, w, h) => {
    fill(c, "#eef4f1", 0, 0, w, h, 10);
    if (kind === "plant") {
      fill(c, "#17452f", 0, 0, w, 64);
      text(c, "SAMPEL 03", 24, 33, 26, "#c9f2dc");
      c.strokeStyle = "#1d7a4a";
      c.lineWidth = 7;
      c.lineCap = "round";
      c.beginPath();
      c.moveTo(w / 2, 360);
      c.quadraticCurveTo(w / 2 + 26, 240, w / 2 - 8, 110);
      c.stroke();
      for (let i = 0; i < 7; i++) {
        const side = i % 2 ? 1 : -1;
        const y = 330 - i * 34;
        c.save();
        c.translate(w / 2 + side * 46, y);
        c.rotate(side * 0.65);
        c.fillStyle = i % 2 ? "#24995e" : "#1d7a4a";
        c.beginPath();
        c.ellipse(0, 0, 52, 19, 0, 0, Math.PI * 2);
        c.fill();
        c.restore();
      }
      text(c, "belum ada yang berani", w / 2, 388, 17, "#54666e", "center", 600);
      text(c, "kasih nama", w / 2, 408, 17, "#54666e", "center", 600);
    } else if (kind === "safety") {
      fill(c, "#e8762e", 0, 0, w, 74);
      text(c, "ATURAN LAB", 24, 38, 30, "#fff3e6");
      const rules = ["1. Tangki jangan diketuk", "2. Kopi di luar garis", "3. Sampel bukan camilan", "4. Jaga kabelnya"];
      rules.forEach((rule, i) => {
        fill(c, i % 2 ? "#e2ebe8" : "#d5e2de", 20, 104 + i * 66, w - 40, 52, 10);
        text(c, rule, 38, 131 + i * 66, 19, "#2c3a40");
      });
    } else {
      fill(c, "#1d2731", 0, 0, w, 74);
      text(c, "PETA KABEL", 24, 38, 28, "#a5f0f8");
      const cols = ["#e8762e", "#2fd4c4", "#f2c14e", "#e0654a", "#62d7e8"];
      cols.forEach((col, i) => {
        c.strokeStyle = col;
        c.lineWidth = 7;
        c.lineCap = "round";
        c.beginPath();
        c.moveTo(36, 120 + i * 34);
        c.lineTo(150 + (i % 3) * 36, 120 + i * 34);
        c.quadraticCurveTo(190 + (i % 3) * 36, 120 + i * 34, 190 + (i % 3) * 36, 180 + i * 40);
        c.lineTo(190 + (i % 3) * 36, 330);
        c.stroke();
        dot(c, col, 36, 120 + i * 34, 9);
      });
      text(c, "jangan cabut yang oranye", w / 2, 384, 17, "#c2543a", "center");
    }
  });
}

/** What glows beyond a glass door: the office, out of focus. */
function corridorTexture() {
  return canvasOf(384, 512, (c, w, h) => {
    const rnd = seeded(55);
    const grad = c.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#3d5a6b");
    grad.addColorStop(0.62, "#2b4250");
    grad.addColorStop(1, "#1c2c38");
    c.fillStyle = grad;
    c.fillRect(0, 0, w, h);
    fill(c, "rgba(165,240,248,0.8)", 0, 58, w, 7);
    for (let i = 0; i < 9; i++) {
      const x = 16 + i * 42;
      fill(c, i % 3 === 1 ? "rgba(232,118,46,0.75)" : "rgba(98,215,232,0.65)", x, 120 + (i % 2) * 26, 30, 52, 5);
      fill(c, "rgba(10,18,26,0.65)", x - 4, 300, 40, 120, 6);
    }
    fill(c, "rgba(125,234,245,0.5)", 0, 432, w, 5);
    for (let i = 0; i < 160; i++) {
      c.fillStyle = `rgba(200,240,250,${0.05 + rnd() * 0.12})`;
      c.beginPath();
      c.arc(rnd() * w, rnd() * h, 3 + rnd() * 13, 0, Math.PI * 2);
      c.fill();
    }
  });
}

function acTexture() {
  return canvasOf(384, 512, (c, w, h) => {
    c.fillStyle = "#39434c";
    c.fillRect(0, 0, w, h);
    fill(c, "#424e58", 14, 14, w - 28, h - 28, 12);
    text(c, "PENDINGIN", 34, 48, 22, "#a5f0f8");
    dot(c, "#5ce8a0", w - 44, 48, 8);
    for (const cy of [170, 360]) {
      dot(c, "#171f28", w / 2, cy, 82);
      c.strokeStyle = "rgba(165,240,248,0.35)";
      c.lineWidth = 4;
      for (const r of [78, 58, 38]) {
        c.beginPath();
        c.arc(w / 2, cy, r, 0, Math.PI * 2);
        c.stroke();
      }
      for (let i = 0; i < 7; i++) {
        c.save();
        c.translate(w / 2, cy);
        c.rotate((i / 7) * Math.PI * 2 + 0.4);
        c.fillStyle = "#54636f";
        c.beginPath();
        c.ellipse(42, 0, 34, 15, 0.5, 0, Math.PI * 2);
        c.fill();
        c.restore();
      }
      dot(c, "#2c353d", w / 2, cy, 20);
      dot(c, "#62d7e8", w / 2, cy, 7);
    }
  });
}

function fridgeTexture() {
  return canvasOf(320, 512, (c, w, h) => {
    c.fillStyle = "#d5e2e2";
    c.fillRect(0, 0, w, h);
    fill(c, "#1d2731", 0, 0, w, 58);
    text(c, "SAMPEL DINGIN", 22, 30, 21, "#a5f0f8");
    dot(c, "#5ce8a0", w - 32, 30, 7);
    fill(c, "#17303a", 22, 78, w - 44, h - 130, 12);
    const cols = ["#3ec98a", "#62d7e8", "#c97bdb", "#f2c14e", "#e0654a"];
    for (let s = 0; s < 4; s++) {
      const y = 150 + s * 82;
      fill(c, "rgba(165,240,248,0.5)", 22, y + 34, w - 44, 5);
      for (let i = 0; i < 6; i++) {
        const col = cols[(i + s * 2) % cols.length] ?? "#62d7e8";
        fill(c, col, 44 + i * 42, y - 26, 24, 60, 7);
        fill(c, "#eef6f6", 49 + i * 42, y - 6, 14, 20, 3);
        fill(c, "#39434c", 50 + i * 42, y - 34, 12, 10, 3);
      }
    }
    c.fillStyle = "rgba(255,255,255,0.16)";
    c.beginPath();
    c.moveTo(70, h); c.lineTo(150, 58); c.lineTo(196, 58); c.lineTo(116, h);
    c.closePath(); c.fill();
    fill(c, "#39434c", w - 40, 120, 10, 130, 5);
  });
}

/** Tank glass: mostly nothing, with the streaks that say "glass". */
function glassTexture() {
  return canvasOf(512, 256, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    c.fillStyle = "rgba(190,245,230,0.10)";
    c.fillRect(0, 0, w, h);
    for (const [x, gw, a] of [[60, 34, 0.5], [108, 12, 0.65], [316, 34, 0.5], [364, 12, 0.65]] as const) {
      const g = c.createLinearGradient(x, 0, x + gw, 0);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.5, `rgba(255,255,255,${a})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = g;
      c.fillRect(x, 6, gw, h - 12);
    }
    c.fillStyle = "rgba(220,255,245,0.55)";
    c.fillRect(0, 0, w, 5);
    c.fillRect(0, h - 5, w, 5);
  });
}

/**
 * The city beyond the windows, sky left transparent: the sky itself is
 * painted every frame from the office's siang-malam state, so a window
 * in here shows the same pagi, sore or malam as the isometric office.
 */
function cityTexture() {
  return canvasOf(512, 320, (c, w, h) => {
    const rnd = seeded(71);
    c.clearRect(0, 0, w, h);
    const row = (base: number, col: string, lit: string, tall: number) => {
      let x = -8;
      while (x < w + 8) {
        const bw = 34 + rnd() * 52;
        const bh = tall * (0.45 + rnd() * 0.75);
        fill(c, col, x, base - bh, bw, bh);
        if (rnd() > 0.55) fill(c, col, x + bw / 2 - 2, base - bh - 22, 4, 22);
        for (let wy = base - bh + 12; wy < base - 10; wy += 15) {
          for (let wx = x + 7; wx < x + bw - 7; wx += 13) {
            if (rnd() > 0.52) fill(c, lit, wx, wy, 6, 8);
          }
        }
        x += bw + 5;
      }
    };
    row(h, "rgba(70,96,118,0.72)", "rgba(190,230,240,0.55)", 190);
    row(h, "#22313e", "#f2c14e", 132);
    // a bridge and its lamps, because this city has one
    c.strokeStyle = "#1a2833";
    c.lineWidth = 7;
    c.beginPath(); c.moveTo(0, h - 34); c.quadraticCurveTo(w / 2, h - 128, w, h - 34); c.stroke();
    c.lineWidth = 4;
    c.beginPath(); c.moveTo(0, h - 30); c.lineTo(w, h - 30); c.stroke();
    for (let i = 1; i < 10; i++) {
      const x = (i / 10) * w;
      const y = h - 34 - Math.sin((i / 10) * Math.PI) * 62;
      c.beginPath(); c.moveTo(x, y); c.lineTo(x, h - 30); c.stroke();
      dot(c, "#a5f0f8", x, y - 4, 4);
    }
  });
}

// ---------------------------------------------------------------- the rooms

interface Glow { p: V3; r: number; color: string; strength: number; flat?: boolean }
interface Led { quad: [V3, V3, V3, V3]; color: string; seed: number }
interface Tank { x: number; z: number; r: number; y0: number; y1: number; seed: number }
interface Collider { x0: number; x1: number; z0: number; z1: number; top: number }
/** A pane of sky: corners bottom-left, bottom-right, top-right, top-left. */
interface WindowPane { corners: [V3, V3, V3, V3] }
/** A robot arm that keeps working while somebody watches it. */
interface RobotArm { x: number; z: number; y: number; seed: number; yaw: number }

/** The real office, as it stands when a room is entered. */
export interface InteriorContext {
  officeName: string;
  playerName: string;
  notes: Array<{ text: string; color: string }>;
  /** Hired employee names by neutral workstation index. */
  deskNames?: string[];
  /** The worship room's one chosen identity, and the masjid's city. */
  worship: WorshipKind;
  prayerCity: string;
  /** The office clock at entry, so the prayer board shows the same day. */
  now?: Date;
}

interface RoomScene {
  geo: Geo;
  textures: Map<string, HTMLCanvasElement>;
  colliders: Collider[];
  glows: Glow[];
  leds: Led[];
  tanks: Tank[];
  windows: WindowPane[];
  robots: RobotArm[];
  /** A slowly turning hologram ring, where the room has one. */
  holo: { x: number; y: number; z: number; r: number; color: string } | null;
  target: [number, number, number];
  home: { yaw: number; elevation: number; radius: number };
  w: number;
  d: number;
}

type Wall = "north" | "south" | "west" | "east";

/** Shared carpentry: shell, ceiling, doors, screens, stools. */
class RoomBuilder {
  geo = new Geo();
  textures = new Map<string, HTMLCanvasElement>();
  colliders: Collider[] = [];
  glows: Glow[] = [];
  leds: Led[] = [];
  tanks: Tank[] = [];
  windows: WindowPane[] = [];
  robots: RobotArm[] = [];
  context: InteriorContext;
  holo: RoomScene["holo"] = null;
  w: number;
  d: number;
  private rect: { x: number; y: number; w: number; h: number };

  constructor(roomId: InteriorRoomId, context: InteriorContext = { officeName: "Kantor", playerName: "Pemilik", notes: [], worship: "masjid", prayerCity: "jakarta" }) {
    this.context = context;
    const zone = ROOM_ZONES.find((z) => z.id === roomId);
    const focus = zone?.focus ?? { x: 0, y: 0, w: 320, h: 256 };
    // Furniture below keeps the source denah for the rear wing and ruang
    // rapat. People still use the real focus rectangle in RoomInterior.
    const offset = ["ibadah", "gym", "kolam-renang", "rooftop"].includes(roomId)
      ? WING_OFFSET : roomId === "rapat" ? RAPAT_OFFSET : { x: 0, y: 0 };
    this.rect = { ...focus, x: focus.x - offset.x, y: focus.y - offset.y };
    this.w = this.rect.w / PX;
    this.d = this.rect.h / PX;
    this.textures.set("white", canvasOf(4, 4, (c) => { c.fillStyle = "#ffffff"; c.fillRect(0, 0, 4, 4); }));
    this.textures.set("glow", radialTexture("rgba(255,255,255,1)", "rgba(255,255,255,0.28)"));
    this.textures.set("shadow", radialTexture("rgba(4,9,14,0.62)", "rgba(4,9,14,0.28)"));
    this.textures.set("ceiling", ceilingTexture());
    this.textures.set("corridor", corridorTexture());
    this.textures.set("bubble", canvasOf(64, 64, (c) => {
      c.strokeStyle = "rgba(230,255,245,0.95)";
      c.lineWidth = 5;
      c.beginPath(); c.arc(32, 32, 24, 0, Math.PI * 2); c.stroke();
      c.fillStyle = "rgba(220,255,240,0.28)";
      c.beginPath(); c.arc(32, 32, 24, 0, Math.PI * 2); c.fill();
      dot(c, "rgba(255,255,255,0.95)", 22, 20, 6);
    }));
  }

  /** World coordinates from the denah to metres in here. */
  x(worldX: number) { return (worldX - this.rect.x) / PX - this.w / 2; }
  z(worldY: number) { return (worldY - this.rect.y) / PX - this.d / 2; }
  s(worldSize: number) { return worldSize / PX; }

  collide(cx: number, cz: number, sx: number, sz: number, top: number) {
    this.colliders.push({ x0: cx - sx / 2, x1: cx + sx / 2, z0: cz - sz / 2, z1: cz + sz / 2, top });
  }

  shadow(cx: number, cz: number, sx: number, sz: number, alpha = 0.85) {
    this.geo.floorQuad(DECAL, { tex: "shadow", alpha, shade: false }, cx, 0.012, cz, sx, sz);
  }

  shell(floorTex: string, wallTex: string) {
    const { w, d } = this;
    const g = this.geo;
    g.floorQuad(OPAQUE, { tex: floorTex }, 0, 0, 0, w, d);
    // ceiling, seen from below
    g.quad(OPAQUE, { tex: "ceiling", uv: [0, 0, w / 2.4, d / 2.4] },
      [-w / 2, WALL_H, -d / 2], [w / 2, WALL_H, -d / 2], [w / 2, WALL_H, d / 2], [-w / 2, WALL_H, d / 2]);
    const wall = (len: number): Mat => ({ tex: wallTex, uv: [0, 0, len / 2.4, 1] });
    g.quad(OPAQUE, wall(w), [-w / 2, 0, -d / 2], [w / 2, 0, -d / 2], [w / 2, WALL_H, -d / 2], [-w / 2, WALL_H, -d / 2]);
    g.quad(OPAQUE, wall(w), [w / 2, 0, d / 2], [-w / 2, 0, d / 2], [-w / 2, WALL_H, d / 2], [w / 2, WALL_H, d / 2]);
    g.quad(OPAQUE, wall(d), [-w / 2, 0, d / 2], [-w / 2, 0, -d / 2], [-w / 2, WALL_H, -d / 2], [-w / 2, WALL_H, d / 2]);
    g.quad(OPAQUE, wall(d), [w / 2, 0, -d / 2], [w / 2, 0, d / 2], [w / 2, WALL_H, d / 2], [w / 2, WALL_H, -d / 2]);
    // the cyan tube light that runs around the whole HQ, up high
    const tube: Mat = { color: "#7deaf5", emissive: 1, shade: false };
    const y = WALL_H - 0.32;
    g.box(OPAQUE, 0, y, -d / 2 + 0.07, w - 0.3, 0.055, 0.055, tube);
    g.box(OPAQUE, 0, y, d / 2 - 0.07, w - 0.3, 0.055, 0.055, tube);
    g.box(OPAQUE, -w / 2 + 0.07, y, 0, 0.055, 0.055, d - 0.3, tube);
    g.box(OPAQUE, w / 2 - 0.07, y, 0, 0.055, 0.055, d - 0.3, tube);
    // corner posts
    for (const [cx, cz] of [[-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2]] as const) {
      g.box(OPAQUE, cx * 0.995, WALL_H / 2, cz * 0.995, 0.14, WALL_H, 0.14, { color: "#2b333c" });
    }
  }

  ceilingLights(spots: Array<[number, number]>, tint = "#e8fbff") {
    for (const [x, z] of spots) {
      this.geo.box(OPAQUE, x, WALL_H - 0.05, z, 1.5, 0.09, 0.52, { color: "#1d252e" });
      this.geo.box(OPAQUE, x, WALL_H - 0.11, z, 1.34, 0.05, 0.38,
        { color: tint, emissive: 1, shade: false });
      this.glows.push({ p: [x, WALL_H - 0.35, z], r: 1.05, color: "#bdeef8", strength: 0.2 });
    }
  }

  /** The four corners of a plane flat on a wall, texture the right way round. */
  wallCorners(wall: Wall, along: number, cy: number, w: number, h: number, off = 0.035): [V3, V3, V3, V3] {
    const y0 = cy - h / 2, y1 = cy + h / 2;
    const a = along - w / 2, b = along + w / 2;
    if (wall === "north") {
      const z = -this.d / 2 + off;
      return [[a, y0, z], [b, y0, z], [b, y1, z], [a, y1, z]];
    }
    if (wall === "south") {
      const z = this.d / 2 - off;
      return [[b, y0, z], [a, y0, z], [a, y1, z], [b, y1, z]];
    }
    if (wall === "west") {
      const x = -this.w / 2 + off;
      return [[x, y0, b], [x, y0, a], [x, y1, a], [x, y1, b]];
    }
    const x = this.w / 2 - off;
    return [[x, y0, a], [x, y0, b], [x, y1, b], [x, y1, a]];
  }

  /** A plane flat on a wall, texture the right way round from inside. */
  onWall(wall: Wall, along: number, cy: number, w: number, h: number, mat: Mat, off = 0.035, pass = OPAQUE) {
    this.geo.quad(pass, mat, ...this.wallCorners(wall, along, cy, w, h, off));
  }

  /** A thin box hugging a wall: frames, mullions, rails. */
  wallBar(wall: Wall, at: number, cy: number, bw: number, bh: number, col = "#1d2731", depth = 0.1) {
    if (wall === "north" || wall === "south") {
      const z = wall === "north" ? -this.d / 2 + depth / 2 + 0.01 : this.d / 2 - depth / 2 - 0.01;
      this.geo.box(OPAQUE, at, cy, z, bw, bh, depth, { color: col });
    } else {
      const x = wall === "west" ? -this.w / 2 + depth / 2 + 0.01 : this.w / 2 - depth / 2 - 0.01;
      this.geo.box(OPAQUE, x, cy, at, depth, bh, bw, { color: col });
    }
  }

  /**
   * A real window: the siang-malam sky painted live behind the city,
   * mullions and a sill in front. The sky is a dynamic pane, so sore
   * in here is the same sore as outside.
   */
  window(wall: Wall, along: number, w = 2.4, cy = 1.92, h = 1.78) {
    if (!this.textures.has("city")) this.textures.set("city", cityTexture());
    this.windows.push({ corners: this.wallCorners(wall, along, cy, w, h, 0.045) });
    this.onWall(wall, along, cy, w, h, { tex: "city", emissive: 0.55, shade: false }, 0.065, GLASS);
    this.wallBar(wall, along - w / 2 - 0.045, cy, 0.1, h + 0.14);
    this.wallBar(wall, along + w / 2 + 0.045, cy, 0.1, h + 0.14);
    this.wallBar(wall, along, cy + h / 2 + 0.045, w + 0.18, 0.1);
    this.wallBar(wall, along, cy - h / 2 - 0.04, w + 0.24, 0.09, "#39434c", 0.2);
    const panes = Math.max(2, Math.round(w / 0.85));
    for (let i = 1; i < panes; i++) {
      this.wallBar(wall, along - w / 2 + (w / panes) * i, cy, 0.055, h, "#2c3944", 0.08);
    }
    this.wallBar(wall, along, cy + h * 0.16, w, 0.05, "#2c3944", 0.08);
    // the light a window spills, thin and cool
    const p: V3 = wall === "north" ? [along, cy, -this.d / 2 + 0.45]
      : wall === "south" ? [along, cy, this.d / 2 - 0.45]
      : wall === "west" ? [-this.w / 2 + 0.45, cy, along]
      : [this.w / 2 - 0.45, cy, along];
    this.glows.push({ p, r: Math.max(w, h) * 0.62, color: "#8fc8dc", strength: 0.13 });
  }

  /** A stretch of the HQ's glass partition, the office glowing beyond it. */
  glassWall(wall: Wall, from: number, to: number, h = 2.72) {
    const w = Math.abs(to - from);
    const along = (from + to) / 2;
    if (w < 0.4) return;
    this.onWall(wall, along, h / 2, w, h,
      { tex: "corridor", emissive: 0.32, shade: false, uv: [0, 0, w / 2.4, 1] }, 0.03);
    this.onWall(wall, along, h / 2, w, h,
      { color: "#9fdcea", alpha: 0.12, emissive: 0.25, shade: false }, 0.085, GLASS);
    this.wallBar(wall, along, h + 0.05, w + 0.08, 0.11, "#39434c");
    this.wallBar(wall, along, 0.05, w + 0.08, 0.1, "#2c353d");
    this.wallBar(wall, along, h * 0.52, w, 0.045, "#2c3944", 0.07);
    const panes = Math.max(1, Math.round(w / 1.35));
    for (let i = 0; i <= panes; i++) {
      this.wallBar(wall, Math.min(from, to) + (w / panes) * i, h / 2, 0.075, h, "#232c36");
    }
    // cyan tube over the glass, like the diorama
    if (wall === "north" || wall === "south") {
      const z = wall === "north" ? -this.d / 2 + 0.1 : this.d / 2 - 0.1;
      this.geo.box(OPAQUE, along, h + 0.15, z, w, 0.045, 0.045, { color: "#7deaf5", emissive: 1, shade: false });
    } else {
      const x = wall === "west" ? -this.w / 2 + 0.1 : this.w / 2 - 0.1;
      this.geo.box(OPAQUE, x, h + 0.15, along, 0.045, 0.045, w, { color: "#7deaf5", emissive: 1, shade: false });
    }
  }

  /** A framed screen or poster standing a little proud of its wall. */
  panel(wall: Wall, along: number, cy: number, w: number, h: number, tex: string, emissive = 0.92) {
    const depth = 0.07;
    const frame: Mat = { color: "#161e27" };
    if (wall === "north" || wall === "south") {
      const z = wall === "north" ? -this.d / 2 + depth / 2 : this.d / 2 - depth / 2;
      this.geo.box(OPAQUE, along, cy, z, w + 0.09, h + 0.09, depth, frame);
    } else {
      const x = wall === "west" ? -this.w / 2 + depth / 2 : this.w / 2 - depth / 2;
      this.geo.box(OPAQUE, x, cy, along, depth, h + 0.09, w + 0.09, frame);
    }
    this.onWall(wall, along, cy, w, h, { tex, emissive, shade: false }, depth + 0.012);
    if (emissive > 0.5) {
      const p: V3 = wall === "north" ? [along, cy, -this.d / 2 + 0.3]
        : wall === "south" ? [along, cy, this.d / 2 - 0.3]
        : wall === "west" ? [-this.w / 2 + 0.3, cy, along]
        : [this.w / 2 - 0.3, cy, along];
      this.glows.push({ p, r: Math.max(w, h) * 0.75, color: "#4fc8dc", strength: 0.2 });
    }
  }

  /** The glass door back to the office, where the denah puts the opening. */
  door(wall: Wall, along: number, w: number, signTex?: string) {
    const h = 2.42;
    this.onWall(wall, along, h / 2, w, h, { tex: "corridor", emissive: 0.35, shade: false }, 0.02);
    // frame, mullions and handles, as thin boxes hugging the wall
    const bar = (at: number, cy: number, bw: number, bh: number, col = "#1d2731") => {
      if (wall === "north" || wall === "south") {
        const z = wall === "north" ? -this.d / 2 + 0.06 : this.d / 2 - 0.06;
        this.geo.box(OPAQUE, at, cy, z, bw, bh, 0.1, { color: col });
      } else {
        const x = wall === "west" ? -this.w / 2 + 0.06 : this.w / 2 - 0.06;
        this.geo.box(OPAQUE, x, cy, at, 0.1, bh, bw, { color: col });
      }
    };
    bar(along - w / 2 - 0.05, h / 2, 0.11, h + 0.1);
    bar(along + w / 2 + 0.05, h / 2, 0.11, h + 0.1);
    bar(along, h + 0.05, w + 0.2, 0.11);
    bar(along, h / 2, 0.07, h);
    bar(along, 0.06, w, 0.12);
    bar(along - w / 4, h / 2, 0.045, h, "#2c3944");
    bar(along + w / 4, h / 2, 0.045, h, "#2c3944");
    bar(along, h * 0.72, w, 0.045, "#2c3944");
    // orange pull handles and the cyan strip over the door
    bar(along - 0.14, 1.08, 0.05, 0.72, "#e8762e");
    bar(along + 0.14, 1.08, 0.05, 0.72, "#e8762e");
    if (wall === "north" || wall === "south") {
      const z = wall === "north" ? -this.d / 2 + 0.09 : this.d / 2 - 0.09;
      this.geo.box(OPAQUE, along, h + 0.16, z, w + 0.2, 0.05, 0.05, { color: "#7deaf5", emissive: 1, shade: false });
    } else {
      const x = wall === "west" ? -this.w / 2 + 0.09 : this.w / 2 - 0.09;
      this.geo.box(OPAQUE, x, h + 0.16, along, 0.05, 0.05, w + 0.2, { color: "#7deaf5", emissive: 1, shade: false });
    }
    this.onWall(wall, along, h / 2, w, h,
      { color: "#9fdcEA", alpha: 0.13, emissive: 0.25, shade: false }, 0.085, GLASS);
    if (signTex) this.panel(wall, along, h + 0.42, 1.35, 0.34, signTex, 0.95);
  }

  stool(x: number, z: number, col = "#e8762e") {
    this.shadow(x, z, 0.62, 0.62, 0.7);
    this.geo.cyl(OPAQUE, x, 0.02, z, 0.24, 0.035, { color: "#2c353d" }, { color: "#39434c" }, 18);
    this.geo.cyl(OPAQUE, x, 0.05, z, 0.035, 0.52, { color: "#8b959c" }, undefined, 10);
    this.geo.cyl(OPAQUE, x, 0.57, z, 0.21, 0.09, { color: col }, { color: col }, 20);
  }

  chair(x: number, z: number, rotY: number, col = "#232b34") {
    this.shadow(x, z, 0.7, 0.7, 0.7);
    this.geo.cyl(OPAQUE, x, 0.03, z, 0.27, 0.04, { color: "#1a2129" }, { color: "#232b34" }, 16);
    this.geo.cyl(OPAQUE, x, 0.07, z, 0.04, 0.38, { color: "#6d7a84" }, undefined, 10);
    this.geo.box(OPAQUE, x, 0.5, z, 0.52, 0.1, 0.5, { color: col }, rotY);
    const bx = x + Math.sin(rotY) * 0.26;
    const bz = z + Math.cos(rotY) * 0.26;
    this.geo.box(OPAQUE, bx, 0.88, bz, 0.5, 0.68, 0.09, { color: col }, rotY);
    this.geo.box(OPAQUE, bx, 1.2, bz, 0.3, 0.12, 0.1, { color: "#2fd4c4" }, rotY);
  }

  /** A monitor on a stand; rotY 0 faces south, like the desks do. */
  monitor(x: number, y: number, z: number, rotY: number, tex: string, w = 0.72) {
    const h = w * 0.6;
    this.geo.box(OPAQUE, x, y + 0.02, z, 0.3, 0.035, 0.22, { color: "#1a2129" }, rotY);
    this.geo.box(OPAQUE, x, y + 0.17, z - Math.cos(rotY) * 0.03, 0.07, 0.3, 0.05, { color: "#232b34" }, rotY);
    const cy = y + 0.32 + h / 2;
    this.geo.box(OPAQUE, x, cy, z, w + 0.05, h + 0.05, 0.055, { color: "#141b23" }, rotY);
    const fx = x + Math.sin(rotY) * 0.035;
    const fz = z + Math.cos(rotY) * 0.035;
    const rx = Math.cos(rotY), rz = -Math.sin(rotY);
    this.geo.quad(OPAQUE, { tex, emissive: 0.95, shade: false },
      [fx - rx * w / 2, cy - h / 2, fz - rz * w / 2],
      [fx + rx * w / 2, cy - h / 2, fz + rz * w / 2],
      [fx + rx * w / 2, cy + h / 2, fz + rz * w / 2],
      [fx - rx * w / 2, cy + h / 2, fz - rz * w / 2]);
    this.glows.push({ p: [fx + Math.sin(rotY) * 0.2, cy, fz + Math.cos(rotY) * 0.2], r: 0.65, color: "#4fc8dc", strength: 0.32 });
  }

  keyboard(x: number, y: number, z: number, rotY: number) {
    this.geo.box(OPAQUE, x, y + 0.02, z, 0.46, 0.035, 0.17, { color: "#232b34" }, rotY);
    this.geo.box(OPAQUE, x, y + 0.045, z, 0.4, 0.012, 0.12, { color: "#39434c" }, rotY);
  }

  plant(x: number, z: number, scale = 1) {
    this.shadow(x, z, 0.7 * scale, 0.7 * scale, 0.75);
    this.geo.cyl(OPAQUE, x, 0, z, 0.24 * scale, 0.42 * scale, { color: "#39434c" }, { color: "#241a14" }, 16, 0.28 * scale);
    this.geo.cyl(OPAQUE, x, 0.4 * scale, z, 0.035 * scale, 0.55 * scale, { color: "#2c4a34" }, undefined, 8);
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * Math.PI * 2 + i * 0.7;
      const y = (0.82 + (i % 4) * 0.17) * scale;
      const r = (0.3 + (i % 3) * 0.09) * scale;
      const tip: V3 = [x + Math.sin(a) * r, y + 0.16 * scale, z + Math.cos(a) * r];
      const side = 0.11 * scale;
      const px = Math.cos(a) * side, pz = -Math.sin(a) * side;
      const mat: Mat = { color: i % 2 ? "#24995e" : "#1d7a4a" };
      this.geo.tri(OPAQUE, mat, [x, y - 0.1 * scale, z], [x + px, y, z + pz], tip);
      this.geo.tri(OPAQUE, mat, [x, y - 0.1 * scale, z], tip, [x - px, y, z - pz]);
    }
  }

  finish(target: [number, number, number], home: RoomScene["home"]): RoomScene {
    return {
      geo: this.geo, textures: this.textures, colliders: this.colliders,
      glows: this.glows, leds: this.leds, tanks: this.tanks, windows: this.windows,
      robots: this.robots, holo: this.holo,
      target, home, w: this.w, d: this.d,
    };
  }
}

function buildLab(): RoomScene {
  const b = new RoomBuilder("lab");
  const g = b.geo;
  b.textures.set("floor", labFloorTexture());
  b.textures.set("wall", wallTexture("#33404a", "#3b4954", "#232c34"));
  b.textures.set("cabinet", cabinetTexture());
  b.textures.set("glass", glassTexture());
  b.textures.set("screenData", screenTexture("TANGKI · LAB", "#3ec98a", 5, "data"));
  b.textures.set("screenChart", screenTexture("SAMPEL MINGGU INI", "#e8762e", 11, "chart"));
  b.textures.set("screenStatus", screenTexture("LAB · STATUS", "#62d7e8", 17, "status"));
  b.textures.set("posterPlant", posterTexture("plant"));
  b.textures.set("posterSafety", posterTexture("safety"));
  b.textures.set("fridge", fridgeTexture());
  b.textures.set("sign", signTexture("LAB", "tangki hijau · sampel"));
  b.shell("floor", "wall");
  b.ceilingLights([[-3.1, -1.5], [0, -1.5], [3.1, -1.5], [-3.1, 1.6], [0, 1.6], [3.1, 1.6]]);

  // ceiling duct and the pipes that feed the tanks
  g.box(OPAQUE, -0.6, WALL_H - 0.22, -2.98, 7.6, 0.32, 0.42, { color: "#46525c" });
  for (let i = 0; i < 7; i++) g.box(OPAQUE, -4 + i * 1.15, WALL_H - 0.22, -2.98, 0.07, 0.38, 0.48, { color: "#39434c" });
  g.tube(OPAQUE, [-4.5, WALL_H - 0.5, -3.04], [4.5, WALL_H - 0.5, -3.04], 0.042, { color: "#2fd4c4" });
  g.tube(OPAQUE, [-4.5, WALL_H - 0.63, -3.04], [4.5, WALL_H - 0.63, -3.04], 0.038, { color: "#e8762e" });

  // walls: dashboards and the specimen chart west, status north, rules south
  b.panel("west", -1.75, 2.0, 1.7, 1.06, "screenData");
  b.panel("west", 0.05, 2.0, 1.7, 1.06, "screenChart");
  b.panel("west", 1.85, 1.95, 1.05, 1.38, "posterPlant", 0.08);
  b.panel("north", 0.25, 2.05, 1.55, 0.97, "screenStatus");
  b.panel("south", -2.4, 2.15, 1.0, 1.31, "posterSafety", 0.08);
  b.panel("south", 2.35, 2.1, 1.7, 1.06, "screenChart");
  b.panel("east", 2.35, 2.05, 1.25, 0.78, "screenData");
  // the denah's door in the east wall, y 416-496
  b.door("east", b.z(456), b.s(80), "sign");

  // shelves of bottles over the back bench
  for (const sy of [1.85, 2.35]) {
    g.box(OPAQUE, -2.55, sy, -b.d / 2 + 0.2, 3.5, 0.05, 0.36, { color: "#46525c" });
    const cols = ["#3ec98a", "#62d7e8", "#c97bdb", "#f2c14e", "#e0654a", "#2fd4c4"];
    for (let i = 0; i < 12; i++) {
      const x = -4.1 + i * 0.29 + (sy > 2 ? 0.1 : 0);
      const h = 0.24 + ((i * 7) % 3) * 0.07;
      g.cyl(OPAQUE, x, sy + 0.03, -b.d / 2 + 0.2, 0.075, h,
        { color: cols[(i + (sy > 2 ? 3 : 0)) % cols.length] ?? "#62d7e8", emissive: 0.22 },
        { color: "#39434c" }, 12);
      g.cyl(OPAQUE, x, sy + 0.03 + h, -b.d / 2 + 0.2, 0.04, 0.06, { color: "#232b34" }, undefined, 8);
    }
  }

  const flask = (x: number, y: number, z: number, col: string, scale = 1) => {
    g.cyl(OPAQUE, x, y, z, 0.095 * scale, 0.17 * scale, { color: col, emissive: 0.3 }, undefined, 14, 0.038 * scale);
    g.cyl(OPAQUE, x, y + 0.17 * scale, z, 0.036 * scale, 0.1 * scale,
      { color: "#cfe8e4", emissive: 0.15 }, { color: "#e8f4f2" }, 10);
  };
  const microscope = (x: number, y: number, z: number, rotY: number) => {
    const dx = Math.sin(rotY), dz = Math.cos(rotY);
    g.box(OPAQUE, x, y + 0.025, z, 0.24, 0.05, 0.34, { color: "#232b34" }, rotY);
    g.box(OPAQUE, x, y + 0.17, z, 0.2, 0.03, 0.2, { color: "#39434c" }, rotY);
    g.tube(OPAQUE, [x - dx * 0.13, y + 0.05, z - dz * 0.13], [x - dx * 0.1, y + 0.42, z - dz * 0.1], 0.035, { color: "#2c353d" });
    g.tube(OPAQUE, [x - dx * 0.16, y + 0.52, z - dz * 0.16], [x + dx * 0.05, y + 0.24, z + dz * 0.05], 0.045, { color: "#39434c" });
    g.tube(OPAQUE, [x + dx * 0.05, y + 0.24, z + dz * 0.05], [x + dx * 0.08, y + 0.18, z + dz * 0.08], 0.028, { color: "#62d7e8", emissive: 0.5 });
    g.cyl(OPAQUE, x + Math.cos(rotY) * 0.09, y + 0.3, z - Math.sin(rotY) * 0.09, 0.045, 0.035, { color: "#e8762e" }, { color: "#e8762e" }, 12);
  };
  const tubeRack = (x: number, y: number, z: number, rotY = 0) => {
    g.box(OPAQUE, x, y + 0.09, z, 0.52, 0.05, 0.16, { color: "#46525c" }, rotY);
    g.box(OPAQUE, x, y + 0.02, z, 0.52, 0.04, 0.16, { color: "#39434c" }, rotY);
    const cols = ["#3ec98a", "#62d7e8", "#c97bdb", "#f2c14e", "#e0654a", "#2fd4c4"];
    cols.forEach((col, i) => {
      const lx = -0.2 + i * 0.08;
      const tx = x + lx * Math.cos(rotY);
      const tz = z - lx * Math.sin(rotY);
      g.cyl(OPAQUE, tx, y + 0.05, tz, 0.026, 0.19, { color: col, emissive: 0.35 }, { color: "#e8f4f2" }, 8);
    });
  };

  /** One bench from the denah, dressed with the lab's things. */
  const bench = (wx0: number, wy0: number, ww: number, wh: number, dress: (cx: number, cz: number, top: number, sx: number, sz: number) => void) => {
    const cx = b.x(wx0 + ww / 2), cz = b.z(wy0 + wh / 2);
    const sx = b.s(ww), sz = b.s(wh);
    const top = 0.96;
    b.shadow(cx, cz, sx + 0.5, sz + 0.5);
    g.box(OPAQUE, cx, 0.44, cz, sx - 0.1, 0.88, sz - 0.1, {
      all: { color: "#647c85" },
      pz: { tex: "cabinet", uv: [0, 0, Math.max(1, Math.round(sx / 1.6)), 1] },
      nz: { tex: "cabinet", uv: [0, 0, Math.max(1, Math.round(sx / 1.6)), 1] },
    });
    g.box(OPAQUE, cx, top - 0.04, cz, sx + 0.08, 0.08, sz + 0.08, {
      all: { color: "#9aacae" }, py: { color: "#e8f0ee" },
    });
    // cyan light under the counter lip
    g.box(OPAQUE, cx, top - 0.11, cz + sz / 2 + 0.01, sx, 0.03, 0.03, { color: "#7deaf5", emissive: 1, shade: false });
    b.collide(cx, cz, sx, sz, top + 0.5);
    dress(cx, cz, top, sx, sz);
  };

  bench(44, 340, 156, 46, (cx, cz, top, sx) => {
    // fume hood at the west end
    const hx = cx - sx / 2 + 0.75;
    g.box(OPAQUE, hx, top + 0.62, cz - 0.08, 1.35, 1.24, 0.92, { color: "#54666e" });
    g.box(OPAQUE, hx, top + 1.3, cz - 0.08, 1.1, 0.14, 0.7, { color: "#39474f" });
    g.quad(GLASS, { color: "#bde8dc", alpha: 0.22, emissive: 0.3, shade: false },
      [hx - 0.56, top + 0.18, cz + 0.4], [hx + 0.56, top + 0.18, cz + 0.4],
      [hx + 0.56, top + 1.05, cz + 0.4], [hx - 0.56, top + 1.05, cz + 0.4]);
    g.box(OPAQUE, hx, top + 1.08, cz + 0.4, 1.2, 0.07, 0.06, { color: "#e8762e" });
    flask(hx - 0.25, top + 0.02, cz + 0.05, "#3ec98a", 1.2);
    flask(hx + 0.22, top + 0.02, cz, "#c97bdb");
    b.glows.push({ p: [hx, top + 0.6, cz + 0.3], r: 0.8, color: "#5ce8a0", strength: 0.4 });
    microscope(cx + 0.35, top, cz + 0.12, 0.3);
    tubeRack(cx + 1.05, top, cz - 0.18);
    b.monitor(cx + 1.62, top, cz - 0.22, 0.25, "screenData", 0.66);
    b.keyboard(cx + 1.58, top, cz + 0.24, 0.25);
    flask(cx - 0.15, top, cz - 0.28, "#62d7e8");
    flask(cx + 0.08, top, cz - 0.3, "#f2c14e", 0.85);
  });

  bench(136, 448, 188, 56, (cx, cz, top) => {
    microscope(cx - 1.75, top, cz + 0.25, -0.4);
    tubeRack(cx - 1.05, top, cz - 0.32, 0.15);
    flask(cx - 0.55, top, cz + 0.38, "#3ec98a", 1.25);
    flask(cx - 0.28, top, cz + 0.42, "#62d7e8");
    flask(cx - 0.05, top, cz + 0.36, "#c97bdb", 0.9);
    // sample trays and a little centrifuge
    for (let i = 0; i < 3; i++) {
      g.box(OPAQUE, cx + 0.75 + i * 0.42, top + 0.035, cz + 0.42, 0.36, 0.07, 0.26,
        { color: ["#39474f", "#46525c", "#39474f"][i] ?? "#39474f" }, i * 0.12 - 0.1);
      for (let j = 0; j < 4; j++) {
        g.cyl(OPAQUE, cx + 0.63 + i * 0.42 + j * 0.085, top + 0.07, cz + 0.42, 0.028, 0.07,
          { color: ["#3ec98a", "#f2c14e", "#62d7e8", "#e0654a"][j] ?? "#3ec98a", emissive: 0.3 }, { color: "#e8f4f2" }, 8);
      }
    }
    g.box(OPAQUE, cx + 1.95, top + 0.17, cz - 0.3, 0.58, 0.34, 0.5, { color: "#d5e2e2" });
    g.cyl(OPAQUE, cx + 1.95, top + 0.34, cz - 0.3, 0.2, 0.06, { color: "#39474c" }, { color: "#2fd4c4", emissive: 0.6 }, 20);
    g.box(OPAQUE, cx + 1.95, top + 0.2, cz - 0.03, 0.3, 0.14, 0.03, { color: "#122a38", emissive: 0.8, shade: false });
    b.monitor(cx + 1.35, top, cz - 0.42, -0.2, "screenStatus", 0.7);
    b.keyboard(cx + 1.3, top, cz + 0.02, -0.2);
    // the hologram projector the ring turns over
    g.cyl(OPAQUE, cx + 0.15, top, cz - 0.25, 0.17, 0.07, { color: "#232b34" }, { color: "#2fd4c4", emissive: 0.9 }, 20);
    b.holo = { x: cx + 0.15, y: top + 0.62, z: cz - 0.25, r: 0.34, color: "#3ec98a" };
    b.glows.push({ p: [cx + 0.15, top + 0.55, cz - 0.25], r: 0.75, color: "#3ec98a", strength: 0.5 });
    // papers nobody has filed
    g.box(OPAQUE, cx - 1.3, top + 0.012, cz + 0.45, 0.42, 0.02, 0.3, { color: "#eef4f1" }, 0.35);
    g.box(OPAQUE, cx - 1.22, top + 0.03, cz + 0.42, 0.4, 0.015, 0.28, { color: "#dfe9e6" }, 0.12);
  });

  bench(56, 520, 168, 38, (cx, cz, top) => {
    b.monitor(cx - 1.5, top, cz + 0.12, Math.PI + 0.2, "screenChart", 0.7);
    b.keyboard(cx - 1.45, top, cz - 0.3, Math.PI + 0.2);
    microscope(cx - 0.35, top, cz - 0.05, 2.8);
    tubeRack(cx + 0.35, top, cz + 0.18, -0.1);
    flask(cx + 0.95, top, cz - 0.1, "#e0654a", 1.1);
    flask(cx + 1.22, top, cz + 0.05, "#3ec98a");
    // sink with a gooseneck tap
    g.box(OPAQUE, cx + 1.72, top + 0.01, cz, 0.62, 0.05, 0.52, { color: "#8fa5ab" });
    g.box(OPAQUE, cx + 1.72, top + 0.035, cz, 0.5, 0.03, 0.4, { color: "#54666e" });
    g.tube(OPAQUE, [cx + 1.72, top, cz + 0.32], [cx + 1.72, top + 0.42, cz + 0.32], 0.028, { color: "#8b959c" });
    g.tube(OPAQUE, [cx + 1.72, top + 0.42, cz + 0.32], [cx + 1.72, top + 0.46, cz + 0.05], 0.028, { color: "#8b959c" });
    g.tube(OPAQUE, [cx + 1.72, top + 0.46, cz + 0.05], [cx + 1.72, top + 0.34, cz + 0.02], 0.024, { color: "#8b959c" });
  });

  b.stool(-1.5, -0.22);
  b.stool(1.5, -0.22, "#2fd4c4");
  b.stool(0.6, 1.68);
  b.stool(-2.9, 1.52, "#f2c14e");
  b.chair(-3.4, 1.35, Math.PI);

  // the three green tanks, straight from the denah
  const tankAt = (wx: number, wy: number, h: number, seed: number) => {
    const x = b.x(wx), z = b.z(wy);
    const r = 0.44;
    b.shadow(x, z, 1.5, 1.5);
    b.glows.push({ p: [x, 0.03, z], r: 1.05, color: "#3ec98a", strength: 0.55, flat: true });
    g.cyl(OPAQUE, x, 0, z, r + 0.09, 0.1, { color: "#2c353d" }, { color: "#39434c" }, 28);
    g.cyl(OPAQUE, x, 0.1, z, r + 0.05, 0.2, { color: "#46525c" }, { color: "#5d6a73" }, 28);
    // control panel on the base, facing the room
    g.box(OPAQUE, x, 0.32, z + r + 0.1, 0.42, 0.34, 0.09, { color: "#1d2731" });
    g.quad(OPAQUE, { tex: "screenData", emissive: 0.95, shade: false },
      [x - 0.17, 0.2, z + r + 0.15], [x + 0.17, 0.2, z + r + 0.15],
      [x + 0.17, 0.44, z + r + 0.15], [x - 0.17, 0.44, z + r + 0.15]);
    const y0 = 0.3, y1 = 0.3 + h;
    // the specimen: a stem nobody has named, with leaves
    const lean = (seed % 3 - 1) * 0.09;
    let px = x, py = y0, pz = z;
    for (let i = 0; i < 5; i++) {
      const ny = y0 + ((i + 1) / 5) * (h - 0.18);
      const nx = x + Math.sin(i * 1.4 + seed) * 0.07 + lean * i * 0.4;
      const nz = z + Math.cos(i * 1.1 + seed) * 0.05;
      g.tube(OPAQUE, [px, py, pz], [nx, ny, nz], 0.032 - i * 0.004, { color: "#14532f", emissive: 0.18 }, 8);
      px = nx; py = ny; pz = nz;
    }
    for (let i = 0; i < 13; i++) {
      const t = i / 12;
      const y = y0 + 0.22 + t * (h - 0.42);
      const a = i * 2.4 + seed;
      const rLeaf = 0.3 - t * 0.1;
      const sx = x + Math.sin(t * 5 + seed) * 0.06 + lean * t * 1.6;
      const tip: V3 = [sx + Math.sin(a) * rLeaf, y + 0.13, z + Math.cos(a) * rLeaf];
      const side = 0.1;
      const ox = Math.cos(a) * side, oz = -Math.sin(a) * side;
      const mat: Mat = { color: i % 2 ? "#1f9d63" : "#177a4c", emissive: 0.22 };
      g.tri(OPAQUE, mat, [sx, y - 0.06, z], [sx + ox, y + 0.04, z + oz], tip);
      g.tri(OPAQUE, mat, [sx, y - 0.06, z], tip, [sx - ox, y + 0.04, z - oz]);
    }
    // roots in the gravel
    g.cyl(OPAQUE, x, y0, z, r - 0.04, 0.09, { color: "#1d3a30" }, { color: "#26503e" }, 24);
    // liquid, then glass over it
    g.cyl(LIQUID, x, y0, z, r - 0.015, h - 0.06,
      { color: "#159a63", alpha: 0.33, emissive: 0.38, shade: false },
      { color: "#7de8b5", alpha: 0.55, emissive: 0.55, shade: false }, 28);
    g.cyl(GLASS, x, y0 - 0.02, z, r, h + 0.04, { tex: "glass", alpha: 0.9, emissive: 0.3, shade: false }, undefined, 28);
    // cap, status light, and the pipe up to the ceiling run
    g.cyl(OPAQUE, x, y1, z, r + 0.05, 0.16, { color: "#39434c" }, { color: "#525d66" }, 28);
    g.cyl(OPAQUE, x, y1 + 0.16, z, 0.14, 0.12, { color: "#2c353d" }, { color: "#39434c" }, 16);
    g.tube(OPAQUE, [x, y1 + 0.24, z], [x, WALL_H - 0.5, z], 0.04, { color: "#54636f" });
    g.tube(OPAQUE, [x, WALL_H - 0.5, z], [x, WALL_H - 0.5, -3.04], 0.04, { color: "#54636f" });
    b.leds.push({
      quad: [[x - 0.045, y1 + 0.05, z + r + 0.06], [x + 0.045, y1 + 0.05, z + r + 0.06],
        [x + 0.045, y1 + 0.14, z + r + 0.06], [x - 0.045, y1 + 0.14, z + r + 0.06]],
      color: "#5ce8a0", seed: seed * 3,
    });
    b.glows.push({ p: [x, y0 + h / 2, z + 0.25], r: 0.88, color: "#3ec98a", strength: 0.42 });
    b.tanks.push({ x, z, r: r - 0.08, y0: y0 + 0.1, y1: y1 - 0.12, seed });
    b.collide(x, z, (r + 0.08) * 2, (r + 0.08) * 2, y1 + 0.3);
  };
  tankAt(292, 370, 1.78, 3);
  tankAt(336, 376, 2.0, 7);
  tankAt(380, 370, 1.66, 11);

  // gas bottles in the south-east, sample fridge, cart, extinguisher
  for (const [wx, wy, col, h] of [[348, 532, "#7fa8b5", 1.5], [378, 538, "#5d8a96", 1.32], [402, 528, "#e8762e", 1.1]] as const) {
    const x = b.x(wx), z = b.z(wy);
    b.shadow(x, z, 0.7, 0.7, 0.75);
    g.cyl(OPAQUE, x, 0, z, 0.2, h, { color: col }, { color: col }, 18, 0.13);
    g.cyl(OPAQUE, x, h, z, 0.07, 0.14, { color: "#39434c" }, { color: "#2c353d" }, 10);
    g.cyl(OPAQUE, x, h + 0.14, z, 0.11, 0.035, { color: "#e0654a" }, { color: "#e0654a" }, 14);
    g.cyl(OPAQUE, x + 0.13, h - 0.08, z + 0.1, 0.07, 0.04, { color: "#e8f0ee", emissive: 0.2 }, { color: "#39434c" }, 14);
    b.collide(x, z, 0.46, 0.46, h + 0.2);
  }
  {
    const x = 0.95, z = b.d / 2 - 0.38;
    b.shadow(x, z, 1.3, 1.0);
    g.box(OPAQUE, x, 1.05, z, 1.0, 2.1, 0.68, {
      all: { color: "#a9bcbe" }, nz: { tex: "fridge", emissive: 0.35 },
    });
    b.collide(x, z, 1.05, 0.72, 2.15);
    b.glows.push({ p: [x, 1.2, z - 0.5], r: 0.85, color: "#7dd8e8", strength: 0.35 });
  }
  {
    // rolling cart with sample boxes, parked by the island
    const x = 3.15, z = 1.15;
    b.shadow(x, z, 1.0, 0.8, 0.75);
    for (const [ox, oz] of [[-0.38, -0.24], [0.38, -0.24], [-0.38, 0.24], [0.38, 0.24]] as const) {
      g.tube(OPAQUE, [x + ox, 0.08, z + oz], [x + ox, 0.92, z + oz], 0.025, { color: "#8b959c" }, 8);
      g.cyl(OPAQUE, x + ox, 0.02, z + oz, 0.07, 0.05, { color: "#1a2129" }, undefined, 10);
    }
    g.box(OPAQUE, x, 0.94, z, 0.92, 0.05, 0.62, { color: "#54666e" });
    g.box(OPAQUE, x, 0.42, z, 0.92, 0.05, 0.62, { color: "#46525c" });
    g.box(OPAQUE, x - 0.2, 1.12, z, 0.46, 0.3, 0.4, { color: "#2fd4c4" }, 0.08);
    g.box(OPAQUE, x + 0.26, 1.08, z + 0.05, 0.34, 0.22, 0.32, { color: "#e8762e" }, -0.15);
    tubeRack(x, 0.45, z, 0.1);
    b.collide(x, z, 0.95, 0.65, 1.3);
  }
  {
    const x = b.w / 2 - 0.28, z = 1.55;
    g.cyl(OPAQUE, x, 0.06, z, 0.11, 0.52, { color: "#d64533" }, { color: "#b23a2a" }, 14, 0.07);
    g.tube(OPAQUE, [x, 0.62, z], [x - 0.14, 0.78, z], 0.025, { color: "#1a2129" }, 8);
    g.box(OPAQUE, x, 0.34, z - 0.105, 0.13, 0.18, 0.02, { color: "#eef4f1" });
  }
  b.plant(-4.35, 2.72, 0.95);

  return b.finish([0.45, 1.12, -0.35], { yaw: -0.72, elevation: 0.47, radius: 5.1 });
}

function buildServer(): RoomScene {
  const b = new RoomBuilder("server");
  const g = b.geo;
  b.textures.set("floor", serverFloorTexture());
  b.textures.set("wall", wallTexture("#2b333d", "#323c47", "#1c232c"));
  b.textures.set("rack0", rackTexture(3, "RENDER"));
  b.textures.set("rack1", rackTexture(17, "ORIVEX"));
  b.textures.set("rack2", rackTexture(29, "ARSIP"));
  b.textures.set("rackSide", rackSideTexture());
  b.textures.set("screenStatus", screenTexture("SERVER · STATUS", "#62d7e8", 23, "status"));
  b.textures.set("screenData", screenTexture("RENDER SEMALAM", "#e8762e", 31, "data"));
  b.textures.set("screenChart", screenTexture("BEBAN SISTEM", "#2fd4c4", 37, "chart"));
  b.textures.set("posterCables", posterTexture("cables"));
  b.textures.set("ac", acTexture());
  b.textures.set("sign", signTexture("SERVER", "enam rak · jangan cabut kabel"));
  b.shell("floor", "wall");
  b.ceilingLights([[-2.2, -2.2], [0.2, -2.2], [2.4, -2.2], [-2.2, 0.6], [0.2, 0.6], [2.4, 0.6], [-1.2, 2.7], [1.6, 2.7]], "#d8f4fb");

  // the status board over the racks, screens and cooling on the walls
  b.panel("north", 0.1, 2.82, 2.7, 0.82, "screenStatus");
  b.panel("south", 2.15, 2.25, 1.8, 1.12, "screenData");
  b.panel("south", 0.35, 2.05, 0.95, 1.25, "posterCables", 0.08);
  b.panel("west", 1.7, 2.1, 1.6, 1.0, "screenChart");
  b.panel("west", -1.2, 1.75, 1.15, 1.55, "ac", 0.1);
  b.panel("east", -2.0, 1.75, 1.15, 1.55, "ac", 0.1);
  b.panel("east", 0.35, 1.75, 1.15, 1.55, "ac", 0.1);
  // the denah's door in the south wall, x 1330-1410
  b.door("south", b.x(1370), b.s(80), "sign");

  // cooling pipes along the ceiling, cyan and orange like the floor runs
  g.tube(OPAQUE, [3.32, WALL_H - 0.3, -3.4], [3.32, WALL_H - 0.3, 3.4], 0.07, { color: "#54636f" });
  g.tube(OPAQUE, [3.14, WALL_H - 0.48, -3.4], [3.14, WALL_H - 0.48, 3.4], 0.045, { color: "#2fd4c4" });
  g.tube(OPAQUE, [3.14, WALL_H - 0.62, -3.4], [3.14, WALL_H - 0.62, 3.4], 0.045, { color: "#e8762e" });
  g.box(OPAQUE, -3.25, WALL_H - 0.26, 0, 0.55, 0.36, 6.6, { color: "#3d4852" });
  for (let i = 0; i < 6; i++) g.box(OPAQUE, -3.25, WALL_H - 0.26, -2.8 + i * 1.12, 0.62, 0.42, 0.07, { color: "#2c353d" });

  /** One rack from the denah, front to the east, LEDs alive. */
  const rackAt = (wx: number, wy: number, seed: number, tex: string) => {
    const cx = b.x(wx + 19), cz = b.z(wy + 36);
    const sx = b.s(38), sz = b.s(72);
    const h = 2.3;
    b.shadow(cx, cz, sx + 0.55, sz + 0.55);
    b.glows.push({ p: [cx + sx / 2 + 0.45, 0.03, cz], r: 0.9, color: "#2b8aa8", strength: 0.34, flat: true });
    g.box(OPAQUE, cx, 0.05, cz, sx + 0.08, 0.1, sz + 0.08, { color: "#141b23" });
    g.box(OPAQUE, cx, 0.1 + h / 2, cz, sx, h, sz, {
      all: { color: "#232c36" },
      px: { tex, emissive: 0.42 },
      pz: { tex: "rackSide" },
      nz: { tex: "rackSide" },
      nx: { tex: "rackSide", color: "#8b98a4" },
      py: { color: "#2c353d" },
    });
    // cyan strip and orange corner post, so the row reads at night
    g.box(OPAQUE, cx + sx / 2 + 0.015, 0.1 + h - 0.05, cz, 0.035, 0.05, sz - 0.08,
      { color: "#7deaf5", emissive: 1, shade: false });
    g.box(OPAQUE, cx + sx / 2, 0.1 + h / 2, cz + sz / 2, 0.06, h, 0.06, { color: "#e8762e" });
    g.box(OPAQUE, cx + sx / 2, 0.1 + h / 2, cz - sz / 2, 0.06, h, 0.06, { color: "#39434c" });
    // blinking LEDs over the dim ones in the texture
    const fx = cx + sx / 2 + 0.018;
    for (const colZ of [cz - 0.45, cz + 0.45]) {
      for (let row = 0; row < 12; row++) {
        const y = 0.38 + row * 0.163;
        for (let i = 0; i < 3; i++) {
          const z = colZ - 0.18 + i * 0.13;
          const s = 0.032;
          b.leds.push({
            quad: [[fx, y - s / 2, z + s / 2], [fx, y - s / 2, z - s / 2],
              [fx, y + s / 2, z - s / 2], [fx, y + s / 2, z + s / 2]],
            color: i === 2 && row % 4 === 1 ? "#f2c14e" : i === 1 ? "#7deaf5" : "#5ce8a0",
            seed: seed + row * 3 + i * 7 + (colZ > cz ? 31 : 0),
          });
        }
      }
    }
    b.glows.push({ p: [cx + sx / 2 + 0.3, 1.25, cz], r: 0.85, color: "#2b9db8", strength: 0.26 });
    b.collide(cx, cz, sx + 0.06, sz + 0.06, 0.1 + h);
    return { cx, cz };
  };

  const rows: number[] = [];
  for (const [rx, seed, tex] of [[1312, 3, "rack0"], [1408, 29, "rack1"], [1504, 53, "rack2"]] as const) {
    rackAt(rx, 56, seed, tex);
    const second = rackAt(rx, 144, seed + 14, tex);
    rows.push(second.cx);
  }

  // overhead cable trays, one per row, with the coloured cables in them
  const cableCols = ["#e8762e", "#2fd4c4", "#f2c14e", "#e0654a"];
  for (const cx of rows) {
    const y = 2.86;
    g.box(OPAQUE, cx, y, -1.0, 0.62, 0.05, 4.5, { color: "#2c353d" });
    g.box(OPAQUE, cx - 0.32, y + 0.09, -1.0, 0.045, 0.18, 4.5, { color: "#39434c" });
    g.box(OPAQUE, cx + 0.32, y + 0.09, -1.0, 0.045, 0.18, 4.5, { color: "#39434c" });
    for (let i = 0; i < 9; i++) g.box(OPAQUE, cx, y + 0.02, -3.1 + i * 0.53, 0.62, 0.035, 0.06, { color: "#1d252e" });
    cableCols.forEach((col, i) => {
      const ox = -0.2 + i * 0.13;
      g.tube(OPAQUE, [cx + ox, y + 0.09 + (i % 2) * 0.05, -3.25], [cx + ox, y + 0.09 + (i % 2) * 0.05, 1.25],
        0.032, { color: col, emissive: 0.12 }, 8);
    });
    for (const z of [-2.7, -1.5, -0.3, 0.8]) {
      g.tube(OPAQUE, [cx, y + 0.16, z], [cx, WALL_H, z], 0.025, { color: "#54636f" }, 8);
      // a cable dropping into the rack below
      g.tube(OPAQUE, [cx - 0.12, y, z + 0.2], [cx - 0.12, 2.42, z + 0.2], 0.028,
        { color: cableCols[Math.abs(Math.round(z * 3)) % cableCols.length] ?? "#2fd4c4" }, 8);
    }
  }
  // the tray that ties the rows together at the north end
  g.box(OPAQUE, 0.1, 2.98, -3.25, 5.6, 0.05, 0.5, { color: "#2c353d" });
  cableCols.forEach((col, i) => {
    g.tube(OPAQUE, [-2.7, 3.06 + (i % 2) * 0.05, -3.38 + i * 0.1], [2.9, 3.06 + (i % 2) * 0.05, -3.38 + i * 0.1],
      0.03, { color: col, emissive: 0.12 }, 8);
  });

  // workbench with a spare unit, where the denah puts it
  {
    const cx = b.x(1436 + 46), cz = b.z(236 + 17);
    const sx = b.s(92), sz = b.s(34);
    const top = 0.95;
    b.shadow(cx, cz, sx + 0.5, sz + 0.5);
    for (const [ox, oz] of [[-sx / 2 + 0.1, -sz / 2 + 0.1], [sx / 2 - 0.1, -sz / 2 + 0.1], [-sx / 2 + 0.1, sz / 2 - 0.1], [sx / 2 - 0.1, sz / 2 - 0.1]] as const) {
      g.box(OPAQUE, cx + ox, 0.44, cz + oz, 0.09, 0.88, 0.09, { color: "#2c353d" });
    }
    g.box(OPAQUE, cx, 0.22, cz, sx - 0.2, 0.05, sz - 0.16, { color: "#39434c" });
    g.box(OPAQUE, cx, top - 0.04, cz, sx + 0.08, 0.08, sz + 0.08, {
      all: { color: "#54636f" }, py: { color: "#7d8b96" },
    });
    g.box(OPAQUE, cx, top - 0.11, cz - sz / 2 - 0.01, sx, 0.03, 0.03, { color: "#7deaf5", emissive: 1, shade: false });
    // the spare unit, open, with its lights on
    g.box(OPAQUE, cx - 0.55, top + 0.14, cz + 0.05, 1.05, 0.28, 0.62, {
      all: { color: "#232c36" }, nz: { tex: "rack1", emissive: 0.5 }, py: { color: "#171f28" },
    }, 0.06);
    for (let i = 0; i < 6; i++) {
      g.box(OPAQUE, cx - 0.92 + i * 0.15, top + 0.3, cz + 0.05, 0.09, 0.05, 0.4,
        { color: i % 2 ? "#1f6b4a" : "#14532f", emissive: 0.25 }, 0.06);
    }
    b.monitor(cx + 0.72, top, cz + 0.18, Math.PI - 0.25, "screenStatus", 0.78);
    b.keyboard(cx + 0.68, top, cz - 0.22, Math.PI - 0.25);
    // tools, a mug, and cable coils
    g.box(OPAQUE, cx + 0.1, top + 0.03, cz - 0.28, 0.4, 0.05, 0.24, { color: "#e8762e" }, 0.3);
    g.cyl(OPAQUE, cx - 1.25, top, cz - 0.25, 0.055, 0.11, { color: "#e8f0ee" }, { color: "#4a3220" }, 12);
    for (const [ox, col] of [[-0.75, "#2fd4c4"], [-0.35, "#e8762e"], [0.55, "#f2c14e"]] as const) {
      g.cyl(OPAQUE, cx + ox, 0.25, cz, 0.19, 0.09, { color: col }, { color: "#1d252e" }, 18);
    }
    b.collide(cx, cz, sx, sz, top + 0.45);
    b.chair(cx + 0.65, cz - 0.85, Math.PI, "#1f2a36");
    b.stool(cx - 0.7, cz - 0.8, "#2fd4c4");
  }

  // standing console by the door, UPS cabinets, crates and a cable spool
  {
    const x = -0.15, z = 2.95;
    b.shadow(x, z, 1.0, 0.7, 0.8);
    g.box(OPAQUE, x, 0.55, z, 0.85, 1.1, 0.42, { color: "#232c36" });
    g.box(OPAQUE, x, 1.13, z - 0.05, 0.9, 0.07, 0.5, { color: "#39434c" });
    b.monitor(x, 1.17, z + 0.08, Math.PI, "screenChart", 0.8);
    b.keyboard(x, 1.17, z - 0.18, Math.PI);
    g.box(OPAQUE, x, 0.28, z - 0.22, 0.6, 0.36, 0.03, { color: "#122a38", emissive: 0.7, shade: false });
    b.collide(x, z, 0.9, 0.5, 1.9);
  }
  for (let i = 0; i < 2; i++) {
    const x = -b.w / 2 + 0.34, z = 2.15 + i * 0.95;
    b.shadow(x, z, 0.9, 1.1, 0.8);
    g.box(OPAQUE, x, 0.85, z, 0.62, 1.7, 0.86, {
      all: { color: "#2c353d" }, px: { tex: "rack0", emissive: 0.35, color: "#c8b490" },
    });
    g.box(OPAQUE, x + 0.33, 1.62, z, 0.04, 0.06, 0.7, { color: "#f2c14e", emissive: 0.9, shade: false });
    b.collide(x, z, 0.66, 0.9, 1.75);
  }
  {
    const x = 3.0, z = 2.75;
    b.shadow(x, z, 1.2, 1.0, 0.8);
    g.box(OPAQUE, x - 0.25, 0.26, z, 0.72, 0.52, 0.58, { color: "#39434c" }, 0.1);
    g.box(OPAQUE, x - 0.2, 0.72, z - 0.04, 0.58, 0.4, 0.48, { color: "#46525c" }, -0.12);
    g.box(OPAQUE, x + 0.42, 0.2, z + 0.18, 0.44, 0.4, 0.4, { color: "#e8762e" }, 0.3);
    // cable spool
    const sx = 2.35, sz = 1.55;
    g.cyl(OPAQUE, sx, 0.04, sz, 0.34, 0.06, { color: "#6b4a2f" }, { color: "#7d5a3a" }, 20);
    g.cyl(OPAQUE, sx, 0.1, sz, 0.27, 0.42, { color: "#1d2731" }, undefined, 20);
    for (let i = 0; i < 5; i++) g.cyl(OPAQUE, sx, 0.14 + i * 0.085, sz, 0.285, 0.035, { color: i % 2 ? "#2fd4c4" : "#1a8a9c" }, undefined, 20);
    g.cyl(OPAQUE, sx, 0.52, sz, 0.34, 0.06, { color: "#6b4a2f" }, { color: "#7d5a3a" }, 20);
    b.collide(x, z, 1.25, 0.85, 1.0);
    b.collide(sx, sz, 0.7, 0.7, 0.65);
  }
  {
    // rolling ladder in the south aisle
    const x = -2.45, z = 1.75;
    b.shadow(x, z, 0.9, 0.8, 0.7);
    for (const oz of [-0.26, 0.26]) {
      g.tube(OPAQUE, [x - 0.3, 0.06, z + oz], [x + 0.18, 1.85, z + oz], 0.032, { color: "#e8762e" }, 8);
      g.tube(OPAQUE, [x + 0.34, 0.06, z + oz], [x + 0.18, 1.85, z + oz], 0.032, { color: "#c85f22" }, 8);
    }
    for (let i = 0; i < 6; i++) {
      const t = i / 5;
      g.box(OPAQUE, x - 0.24 + t * 0.4, 0.3 + t * 1.4, z, 0.3, 0.045, 0.56, { color: "#39434c" });
    }
    b.collide(x, z, 0.8, 0.65, 1.9);
  }

  // down the cold aisle, rack fronts on the left, so a phone sees the
  // room and not one rack's side
  return b.finish([-0.72, 1.12, -0.75], { yaw: -0.06, elevation: 0.36, radius: 5.0 });
}

// ------------------------------------------------- every other room
// The same carpentry Lab and Server were built with, pointed at the
// rest of the denah. Furniture keeps the world coordinates and sizes
// the isometric office uses, so whoever is really sitting at a desk,
// checking a robot or reading the notes board is sitting, checking or
// reading in here too. Only the room entered is ever built.

interface FloorMap {
  X: (wx: number) => number;
  Y: (wy: number) => number;
  S: (world: number) => number;
  ppm: number;
}

/** One room's floor painted whole: carpet, polished tile or wood. */
function roomFloor(
  b: RoomBuilder, kind: "carpet" | "tile" | "wood", base: string, seed: number,
  paint?: (c: Ctx, m: FloorMap) => void,
) {
  const ppm = Math.min(115, 1400 / Math.max(b.w, b.d));
  const m: FloorMap = {
    X: (wx) => (b.x(wx) + b.w / 2) * ppm,
    Y: (wy) => (b.z(wy) + b.d / 2) * ppm,
    S: (world) => (world / PX) * ppm,
    ppm,
  };
  return canvasOf(Math.round(b.w * ppm), Math.round(b.d * ppm), (c, w, h) => {
    const rnd = seeded(seed);
    c.fillStyle = base;
    c.fillRect(0, 0, w, h);
    if (kind === "wood") {
      const row = ppm * 0.3;
      for (let y = 0, i = 0; y < h; y += row, i++) {
        c.fillStyle = i % 2 ? "rgba(255,225,180,0.13)" : "rgba(130,92,50,0.11)";
        c.fillRect(0, y, w, row);
        c.fillStyle = "rgba(120,84,44,0.55)";
        c.fillRect(0, y, w, 2);
        for (let x = (i * 173) % 340; x < w; x += 340) c.fillRect(x, y, 2, row);
        c.strokeStyle = "rgba(140,100,58,0.28)";
        c.lineWidth = 1.6;
        for (let g = 0; g < 3; g++) {
          c.beginPath();
          c.moveTo(0, y + row * (0.25 + g * 0.25));
          c.bezierCurveTo(w * 0.3, y + row * (0.18 + g * 0.25), w * 0.7, y + row * (0.34 + g * 0.25), w, y + row * (0.25 + g * 0.25));
          c.stroke();
        }
      }
    } else if (kind === "tile") {
      const tile = ppm * 0.8;
      for (let y = 0; y * tile < h; y++) for (let x = 0; x * tile < w; x++) {
        if ((x + y) % 2 === 0) {
          c.fillStyle = "rgba(255,255,255,0.10)";
          c.fillRect(x * tile + 2, y * tile + 2, tile - 4, tile - 4);
        }
        c.fillStyle = "rgba(255,255,255,0.16)";
        c.fillRect(x * tile + 2, y * tile + 2, tile - 4, 4);
      }
      c.strokeStyle = "rgba(82,96,104,0.65)";
      c.lineWidth = 2.4;
      for (let x = 0; x <= w; x += tile) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); }
      for (let y = 0; y <= h; y += tile) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
      // the long reflections a polished floor keeps
      for (let i = 0; i < 7; i++) {
        const x = rnd() * w * 0.85, y = rnd() * h, len = 120 + rnd() * 220;
        c.fillStyle = "rgba(255,255,255,0.12)";
        c.beginPath();
        c.moveTo(x, y + 26); c.lineTo(x + 38, y); c.lineTo(x + len, y); c.lineTo(x + len - 38, y + 26);
        c.closePath(); c.fill();
      }
    } else {
      const tile = ppm * 1.2;
      for (let y = 0; y * tile < h; y++) for (let x = 0; x * tile < w; x++) {
        if ((x + y) % 2 === 0) {
          c.fillStyle = "rgba(255,255,255,0.045)";
          c.fillRect(x * tile, y * tile, tile, tile);
        }
      }
      c.strokeStyle = "rgba(10,16,22,0.35)";
      c.lineWidth = 2;
      for (let x = 0; x <= w; x += tile) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); }
      for (let y = 0; y <= h; y += tile) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
    }
    for (let i = 0; i < 1100; i++) {
      c.fillStyle = rnd() > 0.5 ? "rgba(255,255,255,0.07)" : "rgba(8,12,18,0.09)";
      c.fillRect(rnd() * w, rnd() * h, 3.5, 3.5);
    }
    paint?.(c, m);
    const edge = (x: number, y: number, ew: number, eh: number, horiz: boolean, flip: boolean) => {
      const g = horiz ? c.createLinearGradient(0, y, 0, y + eh) : c.createLinearGradient(x, 0, x + ew, 0);
      g.addColorStop(flip ? 1 : 0, "rgba(8,14,20,0.36)");
      g.addColorStop(flip ? 0 : 1, "rgba(8,14,20,0)");
      c.fillStyle = g;
      c.fillRect(x, y, ew, eh);
    };
    edge(0, 0, w, 64, true, false);
    edge(0, h - 64, w, 64, true, true);
    edge(0, 0, 64, h, false, false);
    edge(w - 64, 0, 64, h, false, true);
  });
}

function paintRug(c: Ctx, m: FloorMap, wx: number, wy: number, ww: number, wh: number, col: string, trim = "rgba(190,245,235,0.6)") {
  const rnd = seeded(Math.round(wx + wy));
  fill(c, col, m.X(wx), m.Y(wy), m.S(ww), m.S(wh), 10);
  for (let i = 0; i < 420; i++) {
    c.fillStyle = rnd() > 0.5 ? "rgba(255,255,255,0.10)" : "rgba(6,12,14,0.12)";
    c.fillRect(m.X(wx) + rnd() * m.S(ww), m.Y(wy) + rnd() * m.S(wh), 3.5, 3.5);
  }
  c.strokeStyle = trim;
  c.lineWidth = 3;
  rr(c, m.X(wx) + 13, m.Y(wy) + 13, m.S(ww) - 26, m.S(wh) - 26, 8);
  c.stroke();
}

function paintLed(c: Ctx, m: FloorMap, x0: number, y0: number, x1: number, y1: number) {
  c.strokeStyle = "rgba(80,220,240,0.32)";
  c.lineWidth = 11;
  c.lineCap = "round";
  c.beginPath(); c.moveTo(m.X(x0), m.Y(y0)); c.lineTo(m.X(x1), m.Y(y1)); c.stroke();
  c.strokeStyle = "#7deaf5";
  c.lineWidth = 4;
  c.beginPath(); c.moveTo(m.X(x0), m.Y(y0)); c.lineTo(m.X(x1), m.Y(y1)); c.stroke();
}

function paintCircuits(c: Ctx, m: FloorMap, runs: Array<Array<[number, number]>>) {
  c.strokeStyle = "rgba(111,227,242,0.42)";
  c.lineWidth = 3.4;
  c.lineJoin = "round";
  for (const run of runs) {
    c.beginPath();
    run.forEach(([wx, wy], i) => (i === 0 ? c.moveTo(m.X(wx), m.Y(wy)) : c.lineTo(m.X(wx), m.Y(wy))));
    c.stroke();
    for (const [wx, wy] of run) dot(c, "rgba(125,234,245,0.85)", m.X(wx), m.Y(wy), 6);
  }
}

function whiteboardTexture(title: string, accent: string, seed: number) {
  return canvasOf(512, 320, (c, w, h) => {
    const rnd = seeded(seed);
    fill(c, "#eef3f1", 0, 0, w, h, 8);
    text(c, title, 30, 40, 27, "#c2543a");
    c.strokeStyle = "#2a7a8a";
    c.lineWidth = 4;
    c.lineCap = "round";
    for (let row = 0; row < 5; row++) {
      const y = 92 + row * 34;
      const len = 150 + rnd() * 90;
      c.beginPath();
      c.moveTo(34, y);
      for (let i = 1; i <= 8; i++) c.lineTo(34 + (len / 8) * i, y + (i % 2 ? -5 : 5));
      c.stroke();
      dot(c, row % 2 ? "#e8762e" : "#2a7a8a", 20, y, 5);
    }
    // the graph that only ever goes up, and the idea circled twice
    c.strokeStyle = accent;
    c.lineWidth = 6;
    c.lineJoin = "round";
    c.beginPath();
    c.moveTo(310, 268); c.lineTo(356, 226); c.lineTo(388, 242); c.lineTo(452, 128);
    c.stroke();
    c.beginPath(); c.moveTo(452, 128); c.lineTo(424, 130); c.moveTo(452, 128); c.lineTo(448, 158); c.stroke();
    c.strokeStyle = "#c2543a";
    c.lineWidth = 4.5;
    c.beginPath(); c.ellipse(392, 82, 82, 34, -0.04, 0, Math.PI * 2); c.stroke();
    text(c, "HOOK!", 392, 83, 30, "#c2543a", "center");
    for (const [x, col] of [[330, "#f7d95c"], [386, "#f4a9bc"], [442, "#7deaf5"]] as const) {
      c.save();
      c.translate(x, 282);
      c.rotate((x % 7 - 3) * 0.03);
      fill(c, col, -22, -22, 44, 44, 3);
      c.restore();
    }
    fill(c, "#39434c", 24, h - 16, w - 48, 7, 3);
    fill(c, "#c2543a", 60, h - 22, 42, 9, 4);
    fill(c, "#2a7a8a", 116, h - 22, 42, 9, 4);
  });
}

function artPosterTexture(title: string, sub: string, bg: string, accent: string, seed: number) {
  return canvasOf(320, 420, (c, w, h) => {
    fill(c, bg, 0, 0, w, h, 10);
    dot(c, accent, 238, 118, 62);
    c.strokeStyle = "rgba(10,18,26,0.85)";
    c.lineWidth = 7;
    c.beginPath(); c.arc(238, 118, 62, 0, Math.PI * 2); c.stroke();
    text(c, "?", 238, 122, 82, "rgba(10,18,26,0.9)", "center");
    c.strokeStyle = "#ffffff";
    c.lineWidth = 8;
    c.lineCap = "round";
    c.beginPath(); c.arc(104, 168, 38, 0, Math.PI * 2); c.stroke();
    c.beginPath();
    c.moveTo(104, 206); c.lineTo(104, 268);
    c.moveTo(104, 226); c.lineTo(56, 256); c.moveTo(104, 226); c.lineTo(168, 196);
    c.moveTo(104, 268); c.lineTo(70, 312); c.moveTo(104, 268); c.lineTo(142, 312);
    c.stroke();
    dot(c, "#ffffff", 92, 162, 5); dot(c, "#ffffff", 117, 162, 5);
    c.strokeStyle = accent;
    c.lineWidth = 5;
    c.beginPath(); c.arc(104, 176, 16, 0.2, Math.PI - 0.2); c.stroke();
    text(c, title, w / 2, 356, title.length > 15 ? 25 : 31, "#ffffff", "center");
    text(c, sub, w / 2, 392, 17, "rgba(230,245,250,0.82)", "center", 600);
    void seed;
  });
}

function booksTexture() {
  return canvasOf(512, 256, (c, w, h) => {
    const rnd = seeded(43);
    c.fillStyle = "#54391f";
    c.fillRect(0, 0, w, h);
    const cols = ["#e0654a", "#f2c14e", "#1f8a80", "#3e6b8f", "#c97b84", "#4f7d5a", "#c97bdb", "#e8762e"];
    for (const sy of [14, 138]) {
      fill(c, "#3d2a16", 10, sy, w - 20, 104, 5);
      let x = 20;
      let i = 0;
      while (x < w - 36) {
        if (i % 11 === 7) {
          // one book lying down, one little plant's worth of gap
          fill(c, cols[i % cols.length] ?? "#e0654a", x, sy + 82, 52, 13, 3);
          fill(c, cols[(i + 3) % cols.length] ?? "#f2c14e", x + 5, sy + 68, 44, 13, 3);
          x += 66; i++;
          continue;
        }
        const bw = 13 + rnd() * 12;
        const bh = 76 + rnd() * 22;
        const col = cols[Math.floor(rnd() * cols.length)] ?? "#3e6b8f";
        fill(c, col, x, sy + 104 - bh, bw, bh, 3);
        fill(c, "rgba(255,255,255,0.75)", x + 3, sy + 104 - bh + 12, bw - 6, 5);
        fill(c, "rgba(10,14,18,0.35)", x + bw - 4, sy + 104 - bh, 4, bh);
        x += bw + 3.5; i++;
      }
      fill(c, "#6e4f30", 6, sy + 104, w - 12, 12, 4);
    }
  });
}

function arcadeTexture() {
  return canvasOf(320, 512, (c, w, h) => {
    const rnd = seeded(59);
    c.fillStyle = "#2c2a52";
    c.fillRect(0, 0, w, h);
    fill(c, "#e0654a", 12, 12, w - 24, 66, 14);
    text(c, "GAME", w / 2, 46, 46, "#f7e3a1", "center");
    fill(c, "#12162a", 26, 96, w - 52, 218, 16);
    c.save();
    rr(c, 38, 108, w - 76, 194, 12);
    c.clip();
    c.fillStyle = "#1c2440";
    c.fillRect(38, 108, w - 76, 194);
    for (let i = 0; i < 70; i++) {
      c.fillStyle = i % 3 ? "#7dd8a8" : "#a5f0f8";
      c.fillRect(44 + rnd() * (w - 92), 114 + rnd() * 180, 4, 4);
    }
    for (let i = 0; i < 5; i++) {
      const x = 74 + i * 44;
      fill(c, i % 2 ? "#c97bdb" : "#2fd4c4", x - 15, 138, 30, 22, 7);
      dot(c, "#12162a", x - 6, 148, 4); dot(c, "#12162a", x + 6, 148, 4);
    }
    c.beginPath();
    c.moveTo(w / 2, 222); c.lineTo(w / 2 - 30, 282); c.lineTo(w / 2 + 30, 282);
    c.closePath();
    c.fillStyle = "#f2c14e";
    c.fill();
    fill(c, "#7deaf5", w / 2 - 3, 176, 6, 34, 3);
    c.restore();
    fill(c, "#1d1b3a", 20, 334, w - 40, 74, 12);
    c.strokeStyle = "#0f0e22";
    c.lineWidth = 7;
    c.beginPath(); c.moveTo(82, 392); c.lineTo(96, 352); c.stroke();
    dot(c, "#e0654a", 98, 346, 17);
    ["#f2c14e", "#2fd4c4", "#c97bdb", "#5ce8a0"].forEach((col, i) => {
      dot(c, col, 176 + (i % 2) * 52, 356 + Math.floor(i / 2) * 36, 16);
    });
    fill(c, "#17152e", 52, 438, w - 104, 52, 9);
    fill(c, "#f2c14e", w / 2 - 4, 450, 8, 26, 4);
  });
}

function kitchenFridgeTexture() {
  return canvasOf(320, 512, (c, w, h) => {
    c.fillStyle = "#c9d4d8";
    c.fillRect(0, 0, w, h);
    fill(c, "#d7dee2", 12, 12, w - 24, 150, 14);
    fill(c, "#d7dee2", 12, 174, w - 24, h - 186, 14);
    fill(c, "#8b979e", 30, 54, 10, 82, 5);
    fill(c, "#8b979e", 30, 196, 10, 116, 5);
    fill(c, "#1d2731", 196, 44, 82, 52, 9);
    text(c, "SEJUK", 237, 71, 19, "#7deaf5", "center");
    const mags = ["#e0654a", "#f2c14e", "#1f8a80", "#c97b84", "#2fd4c4"];
    mags.forEach((col, i) => dot(c, col, 92 + (i % 3) * 54, 232 + Math.floor(i / 3) * 128, 13));
    c.save();
    c.translate(196, 330);
    c.rotate(-0.07);
    fill(c, "#f7d95c", -58, -66, 116, 132, 5);
    c.fillStyle = "#8a6a2a";
    for (let i = 0; i < 6; i++) c.fillRect(-42, -38 + i * 18, 84 - (i % 2) * 22, 7);
    dot(c, "#e0654a", 0, -62, 11);
    c.restore();
    c.fillStyle = "rgba(255,255,255,0.22)";
    c.beginPath();
    c.moveTo(70, h); c.lineTo(150, 0); c.lineTo(192, 0); c.lineTo(112, h);
    c.closePath(); c.fill();
  });
}

function coffeeMachineTexture() {
  return canvasOf(320, 384, (c, w, h) => {
    c.fillStyle = "#23272e";
    c.fillRect(0, 0, w, h);
    fill(c, "#2e343c", 16, 16, w - 32, h - 32, 18);
    fill(c, "#122a38", 52, 42, 142, 72, 12);
    text(c, "KOPI", 74, 70, 30, "#7deaf5");
    text(c, "siap", 74, 100, 19, "#5ce8a0", "left", 600);
    dot(c, "#5ce8a0", 232, 62, 11);
    dot(c, "#f2c14e", 268, 62, 11);
    fill(c, "#1f8a80", 218, 92, 58, 24, 12);
    fill(c, "#171c22", 62, 150, w - 124, 142, 14);
    fill(c, "#454b54", 118, 158, 84, 34, 8);
    fill(c, "#8b959c", 150, 190, 20, 26, 5);
    c.strokeStyle = "#8a5a34";
    c.lineWidth = 6;
    c.beginPath(); c.moveTo(160, 216); c.lineTo(160, 248); c.stroke();
    fill(c, "#eef2f0", 126, 248, 68, 40, 8);
    c.strokeStyle = "#eef2f0";
    c.lineWidth = 7;
    c.beginPath(); c.arc(202, 268, 15, -Math.PI / 2, Math.PI / 2); c.stroke();
    for (let i = 0; i < 9; i++) fill(c, "#11161c", 66 + i * 22, 316, 12, 10, 4);
    // beans in the hopper
    fill(c, "rgba(160,210,225,0.35)", 92, 8, 136, 30, 10);
    for (let i = 0; i < 18; i++) dot(c, "#5a3a22", 104 + (i * 29) % 112, 16 + (i % 3) * 8, 7);
  });
}

function toolBoardTexture() {
  return canvasOf(512, 320, (c, w, h) => {
    c.fillStyle = "#46525c";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "rgba(10,16,22,0.55)";
    for (let y = 24; y < h; y += 28) for (let x = 24; x < w; x += 28) {
      c.beginPath(); c.arc(x, y, 3.4, 0, Math.PI * 2); c.fill();
    }
    text(c, "ALAT LAB", 30, 38, 24, "#a5f0f8");
    for (let i = 0; i < 7; i++) {
      const x = 62 + i * 64;
      const col = i % 2 ? "#e8762e" : "#2fd4c4";
      c.strokeStyle = "#c7ced2";
      c.lineWidth = 9;
      c.lineCap = "round";
      c.beginPath(); c.moveTo(x, 92); c.lineTo(x, 196); c.stroke();
      dot(c, "#39434c", x, 86, 17);
      dot(c, "#46525c", x, 86, 8);
      fill(c, col, x - 11, 196, 22, 72, 10);
    }
    // the warning triangle from the diorama wall
    c.beginPath();
    c.moveTo(452, 52); c.lineTo(496, 128); c.lineTo(408, 128);
    c.closePath();
    c.fillStyle = "#e8c33c";
    c.fill();
    c.strokeStyle = "#23282e";
    c.lineWidth = 6;
    c.stroke();
    text(c, "!", 452, 104, 46, "#23282e", "center");
  });
}

const NOTE_COLS: Record<string, string> = {
  kuning: "#f7d95c", pink: "#f4a9bc", hijau: "#a8e0b0", biru: "#7deaf5", oranye: "#f4b183",
};

/** The notes board with the owner's real notes on it, exactly as saved. */
function notesBoardTexture(notes: InteriorContext["notes"]) {
  return canvasOf(1024, 420, (c, w, h) => {
    c.fillStyle = "#2c353d";
    c.fillRect(0, 0, w, h);
    fill(c, "#333f4a", 18, 18, w - 36, h - 36, 14);
    c.strokeStyle = "rgba(98,215,232,0.6)";
    c.lineWidth = 4;
    rr(c, 18, 18, w - 36, h - 36, 14);
    c.stroke();
    const shown = notes.slice(-12);
    if (shown.length === 0) {
      text(c, "masih kosong — tempel ide!", w / 2, h / 2, 34, "#a9c6d2", "center", 600);
      for (const [x, y, col] of [[180, 90, "#e0654a"], [844, 90, "#1f8a80"], [512, 330, "#f2c14e"]] as const) {
        dot(c, col, x, y, 11);
      }
      return;
    }
    shown.forEach((note, i) => {
      const x = 52 + (i % 6) * 158;
      const y = 44 + Math.floor(i / 6) * 178;
      c.save();
      c.translate(x + 68, y + 74);
      c.rotate(((i * 37) % 9 - 4) * 0.018);
      c.fillStyle = "rgba(5,9,14,0.35)";
      c.fillRect(-62, -62, 136, 148);
      fill(c, NOTE_COLS[note.color] ?? "#f7d95c", -68, -68, 136, 148, 5);
      c.fillStyle = "rgba(0,0,0,0.13)";
      c.fillRect(-68, 58, 136, 22);
      // the note's own words, wrapped small
      c.font = `600 17px "Trebuchet MS", Verdana, system-ui, sans-serif`;
      c.fillStyle = "#33302a";
      c.textAlign = "left";
      c.textBaseline = "top";
      const words = note.text.split(/\s+/);
      const lines: string[] = [];
      let line = "";
      for (const word of words) {
        if (c.measureText(`${line} ${word}`.trim()).width > 112 && line) {
          lines.push(line);
          line = word;
        } else line = `${line} ${word}`.trim();
        if (lines.length >= 6) break;
      }
      if (line && lines.length < 6) lines.push(line);
      lines.slice(0, 6).forEach((row, j) => c.fillText(row, -56, -46 + j * 21));
      dot(c, i % 2 ? "#e0654a" : "#1f8a80", 0, -64, 9);
      c.restore();
    });
  });
}

function nameplateTexture(name: string) {
  return canvasOf(320, 80, (c, w, h) => {
    fill(c, "#1d2a34", 0, 0, w, h, 14);
    c.strokeStyle = "#62d7e8";
    c.lineWidth = 4;
    rr(c, 4, 4, w - 8, h - 8, 12);
    c.stroke();
    dot(c, "#5ce8a0", 34, h / 2, 8);
    text(c, name, w / 2 + 14, h / 2 + 1, name.length > 12 ? 26 : 32, "#c9f2f8", "center");
  });
}

function beginRoom(
  id: InteriorRoomId, context: InteriorContext,
  wall: [string, string, string], sign: [string, string],
) {
  const b = new RoomBuilder(id, context);
  b.textures.set("wall", wallTexture(wall[0], wall[1], wall[2]));
  b.textures.set("sign", signTexture(sign[0], sign[1]));
  return b;
}

function addScreens(b: RoomBuilder, entries: Array<[string, string, string, number, ScreenKind]>) {
  for (const [name, title, accent, seed, kind] of entries) {
    b.textures.set(name, screenTexture(title, accent, seed, kind));
  }
}

/** Ceiling lights in a grid that fits the room it is in. */
function roomLights(b: RoomBuilder, cols: number, rows: number, tint = "#e8fbff") {
  const spots: Array<[number, number]> = [];
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    spots.push([
      cols === 1 ? 0 : -b.w / 2 + 1.4 + ((b.w - 2.8) / (cols - 1)) * i,
      rows === 1 ? 0 : -b.d / 2 + 1.3 + ((b.d - 2.6) / (rows - 1)) * j,
    ]);
  }
  b.ceilingLights(spots, tint);
}

function pendant(b: RoomBuilder, x: number, z: number, col = "#e8762e", drop = 0.72) {
  const y = WALL_H - drop;
  b.geo.tube(OPAQUE, [x, WALL_H, z], [x, y + 0.16, z], 0.016, { color: "#1a2129" }, 6);
  b.geo.cyl(OPAQUE, x, y, z, 0.3, 0.2, { color: col }, { color: col }, 20, 0.09);
  b.geo.cyl(OPAQUE, x, y - 0.045, z, 0.13, 0.05,
    { color: "#ffe3b0", emissive: 1, shade: false }, { color: "#ffe3b0", emissive: 1, shade: false }, 16);
  b.glows.push({ p: [x, y - 0.18, z], r: 0.85, color: "#f2c14e", strength: 0.42 });
}

function mug(b: RoomBuilder, x: number, y: number, z: number, col: string) {
  b.geo.cyl(OPAQUE, x, y, z, 0.055, 0.11, { color: col }, { color: "#4a3220" }, 12);
}

function papers(b: RoomBuilder, x: number, y: number, z: number, rot = 0.2) {
  b.geo.box(OPAQUE, x, y + 0.012, z, 0.42, 0.02, 0.3, { color: "#eef4f1" }, rot);
  b.geo.box(OPAQUE, x + 0.05, y + 0.03, z - 0.03, 0.4, 0.015, 0.28, { color: "#dfe9e6" }, rot - 0.22);
}

function laptop(b: RoomBuilder, x: number, y: number, z: number, rotY: number, tex: string) {
  b.geo.box(OPAQUE, x, y + 0.018, z, 0.44, 0.035, 0.3, { color: "#2c353d" }, rotY);
  b.geo.box(OPAQUE, x, y + 0.04, z, 0.38, 0.012, 0.2, { color: "#1a2129" }, rotY);
  const dx = Math.sin(rotY), dz = Math.cos(rotY);
  const rx = Math.cos(rotY), rz = -Math.sin(rotY);
  const bx = x - dx * 0.15, bz = z - dz * 0.15;
  const tx = bx - dx * 0.07, tz = bz - dz * 0.07;
  b.geo.quad(OPAQUE, { color: "#141b23" },
    [bx - rx * 0.23, y + 0.03, bz - rz * 0.23], [bx + rx * 0.23, y + 0.03, bz + rz * 0.23],
    [tx + rx * 0.23, y + 0.34, tz + rz * 0.23], [tx - rx * 0.23, y + 0.34, tz - rz * 0.23]);
  const fx = dx * 0.012, fz = dz * 0.012;
  b.geo.quad(OPAQUE, { tex, emissive: 0.95, shade: false },
    [bx + fx - rx * 0.21, y + 0.05, bz + fz - rz * 0.21],
    [bx + fx + rx * 0.21, y + 0.05, bz + fz + rz * 0.21],
    [tx + fx + rx * 0.21, y + 0.325, tz + fz + rz * 0.21],
    [tx + fx - rx * 0.21, y + 0.325, tz + fz - rz * 0.21]);
}

function deskLamp(b: RoomBuilder, x: number, y: number, z: number, rotY: number) {
  const dx = Math.sin(rotY), dz = Math.cos(rotY);
  b.geo.cyl(OPAQUE, x, y, z, 0.11, 0.035, { color: "#232b34" }, { color: "#2c353d" }, 14);
  b.geo.tube(OPAQUE, [x, y + 0.03, z], [x - dx * 0.08, y + 0.42, z - dz * 0.08], 0.02, { color: "#2c353d" }, 8);
  b.geo.tube(OPAQUE, [x - dx * 0.08, y + 0.42, z - dz * 0.08],
    [x + dx * 0.18, y + 0.52, z + dz * 0.18], 0.02, { color: "#2c353d" }, 8);
  b.geo.cyl(OPAQUE, x + dx * 0.22, y + 0.4, z + dz * 0.22, 0.13, 0.15,
    { color: "#f2c14e" }, { color: "#f2c14e" }, 14, 0.06);
  b.glows.push({ p: [x + dx * 0.22, y + 0.36, z + dz * 0.22], r: 0.5, color: "#f2c14e", strength: 0.5 });
}

function potted(b: RoomBuilder, x: number, y: number, z: number, scale = 1) {
  b.geo.cyl(OPAQUE, x, y, z, 0.11 * scale, 0.17 * scale,
    { color: "#b45a3a" }, { color: "#3a2a1c" }, 12, 0.13 * scale);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + i * 0.6;
    const ly = y + (0.3 + (i % 3) * 0.09) * scale;
    const tip: V3 = [x + Math.sin(a) * 0.2 * scale, ly + 0.12 * scale, z + Math.cos(a) * 0.2 * scale];
    const mat: Mat = { color: i % 2 ? "#24995e" : "#1d7a4a" };
    b.geo.tri(OPAQUE, mat, [x, y + 0.16 * scale, z],
      [x + Math.cos(a) * 0.07 * scale, ly, z - Math.sin(a) * 0.07 * scale], tip);
    b.geo.tri(OPAQUE, mat, [x, y + 0.16 * scale, z], tip,
      [x - Math.cos(a) * 0.07 * scale, ly, z + Math.sin(a) * 0.07 * scale]);
  }
}


/** One workstation from the denah, chair and all, at its real desk. */
function workstation(
  b: RoomBuilder, wx: number, wy: number,
  opts: { screen: string; second?: string; tint: string; name?: string; plant?: boolean },
) {
  const g = b.geo;
  const cx = b.x(wx + 62), cz = b.z(wy + 40);
  const sx = 3.2, sz = 1.32, top = 0.78;
  b.shadow(cx, cz, sx + 0.55, sz + 0.6);
  // drawer pedestal west, legs east, modesty panel, wooden slab
  g.box(OPAQUE, cx - sx / 2 + 0.48, 0.37, cz, 0.86, 0.74, sz - 0.18, { color: "#6a737b" });
  for (let i = 0; i < 3; i++) {
    g.box(OPAQUE, cx - sx / 2 + 0.48, 0.16 + i * 0.23, cz + sz / 2 - 0.075, 0.72, 0.18, 0.035, { color: "#59636c" });
    g.box(OPAQUE, cx - sx / 2 + 0.48, 0.2 + i * 0.23, cz + sz / 2 - 0.05, 0.26, 0.035, 0.03,
      { color: "#62d7e8", emissive: 0.7, shade: false });
  }
  for (const oz of [-sz / 2 + 0.12, sz / 2 - 0.12]) {
    g.box(OPAQUE, cx + sx / 2 - 0.12, 0.37, cz + oz, 0.09, 0.74, 0.09, { color: "#333c45" });
  }
  g.box(OPAQUE, cx + 0.35, 0.42, cz - sz / 2 + 0.1, 2.0, 0.52, 0.06, { color: "#4a545e" });
  g.box(OPAQUE, cx, top - 0.04, cz, sx + 0.08, 0.08, sz + 0.08, {
    all: { color: "#b49a7c" }, py: { color: "#d9c5a8" },
  });
  g.box(OPAQUE, cx, top - 0.11, cz + sz / 2 + 0.02, sx - 0.2, 0.028, 0.028,
    { color: "#7deaf5", emissive: 1, shade: false });
  const seatX = b.x(wx + 82);
  // desk mat, keyboard and mouse in front of the real seat
  g.box(OPAQUE, seatX, top + 0.012, b.z(wy + 34), 1.35, 0.025, 0.58, { color: "#2f3a44" });
  b.monitor(seatX, top, b.z(wy + 57), Math.PI, opts.screen, 0.98);
  if (opts.second) b.monitor(seatX - 1.12, top, b.z(wy + 52), Math.PI - 0.42, opts.second, 0.8);
  b.keyboard(seatX - 0.08, top + 0.02, b.z(wy + 32), Math.PI);
  g.box(OPAQUE, seatX + 0.42, top + 0.035, b.z(wy + 32), 0.11, 0.045, 0.17, { color: "#222a32" });
  // the PC under the east end, its strip awake
  g.box(OPAQUE, cx + sx / 2 - 0.42, 0.3, cz + 0.18, 0.34, 0.6, 0.78, { color: "#1d252e" });
  g.box(OPAQUE, cx + sx / 2 - 0.42, 0.52, cz - 0.22, 0.26, 0.04, 0.03,
    { color: opts.tint, emissive: 1, shade: false });
  b.glows.push({ p: [cx + sx / 2 - 0.42, 0.35, cz - 0.35], r: 0.42, color: opts.tint, strength: 0.3 });
  papers(b, cx + 1.18, top, cz + 0.32, 0.18);
  mug(b, seatX + 0.68, top, b.z(wy + 46), opts.tint);
  if (opts.plant) potted(b, cx + sx / 2 - 0.22, top, cz - 0.42, 1.1);
  else deskLamp(b, cx + sx / 2 - 0.2, top, cz + 0.42, Math.PI + 0.5);
  // headphones resting by the keyboard
  const hx = seatX - 0.62, hz = b.z(wy + 28);
  for (let i = 0; i < 8; i++) {
    const a0 = (i / 8) * Math.PI, a1 = ((i + 1) / 8) * Math.PI;
    g.tube(OPAQUE,
      [hx + Math.cos(a0) * 0.13, top + 0.03 + Math.sin(a0) * 0.13, hz],
      [hx + Math.cos(a1) * 0.13, top + 0.03 + Math.sin(a1) * 0.13, hz], 0.018, { color: "#232b34" }, 6);
  }
  g.box(OPAQUE, hx - 0.13, top + 0.07, hz, 0.06, 0.14, 0.11, { color: opts.tint });
  g.box(OPAQUE, hx + 0.13, top + 0.07, hz, 0.06, 0.14, 0.11, { color: opts.tint });
  if (opts.name) {
    const tex = `plate-${opts.name}`;
    if (!b.textures.has(tex)) b.textures.set(tex, nameplateTexture(opts.name));
    g.box(OPAQUE, seatX, 0.6, cz + sz / 2 + 0.035, 0.92, 0.24, 0.045, { color: "#161e27" });
    g.quad(OPAQUE, { tex, emissive: 0.8, shade: false },
      [seatX - 0.44, 0.49, cz + sz / 2 + 0.062], [seatX + 0.44, 0.49, cz + sz / 2 + 0.062],
      [seatX + 0.44, 0.71, cz + sz / 2 + 0.062], [seatX - 0.44, 0.71, cz + sz / 2 + 0.062]);
  }
  b.chair(seatX, b.z(wy + 8), Math.PI, "#2c333a");
  b.collide(cx, cz, sx, sz, top + 0.62);
}

/** A meeting table from the denah: runner, laptops, speakerphone, kopi. */
function bigTable(
  b: RoomBuilder, wx: number, wy: number, ww: number, wh: number,
  screenA: string, screenB: string,
) {
  const g = b.geo;
  const cx = b.x(wx + ww / 2), cz = b.z(wy + wh / 2);
  const sx = b.s(ww) + 0.2, sz = b.s(wh) + 0.2, top = 0.78;
  b.shadow(cx, cz, sx + 0.6, sz + 0.6);
  for (const ox of [-sx / 2 + 0.55, sx / 2 - 0.55]) {
    g.box(OPAQUE, cx + ox, 0.37, cz, 0.22, 0.74, sz - 0.7, { color: "#6e4f30" });
  }
  g.box(OPAQUE, cx, 0.18, cz, sx - 1.1, 0.1, 0.3, { color: "#54391f" });
  g.box(OPAQUE, cx, top - 0.055, cz, sx, 0.11, sz, {
    all: { color: "#966f42" }, py: { color: "#bd8f60" },
  });
  g.box(OPAQUE, cx, top + 0.012, cz, sx - 1.2, 0.025, 0.62, { color: "#38635e" });
  // speakerphone in the middle, listening
  g.cyl(OPAQUE, cx, top + 0.02, cz, 0.24, 0.07, { color: "#232b33" }, { color: "#33404a" }, 20);
  g.cyl(OPAQUE, cx, top + 0.09, cz, 0.07, 0.035,
    { color: "#5ce8a0", emissive: 1, shade: false }, { color: "#5ce8a0", emissive: 1, shade: false }, 14);
  laptop(b, cx - sx / 2 + 1.0, top, cz - sz / 2 + 0.55, Math.PI, screenA);
  laptop(b, cx + sx / 2 - 1.0, top, cz - sz / 2 + 0.55, Math.PI, screenB);
  laptop(b, cx + 0.7, top, cz + sz / 2 - 0.55, 0, screenA);
  papers(b, cx - 0.6, top, cz + sz / 2 - 0.5, -0.2);
  papers(b, cx + sx / 2 - 0.55, top, cz + 0.2, 0.5);
  papers(b, cx - sx / 2 + 0.6, top, cz + sz / 2 - 0.45, 0.3);
  mug(b, cx - 1.2, top, cz - sz / 2 + 0.42, "#e0654a");
  mug(b, cx + 1.5, top, cz + sz / 2 - 0.42, "#1f8a80");
  mug(b, cx + 0.15, top, cz - sz / 2 + 0.4, "#f2c14e");
  potted(b, cx - 0.85, top + 0.02, cz, 0.95);
  b.collide(cx, cz, sx, sz, top + 0.35);
  return { cx, cz, sx, sz, top };
}

function sofa3d(b: RoomBuilder, wx: number, wy: number, ww: number, col = "#d96a3a", cushion = "#e87c4a") {
  const g = b.geo;
  const cx = b.x(wx + ww / 2), cz = b.z(wy + 29);
  const sx = b.s(ww) + 0.25;
  b.shadow(cx, cz, sx + 0.5, 1.9);
  g.box(OPAQUE, cx, 0.52, cz - 0.58, sx, 1.04, 0.34, { color: col });
  g.box(OPAQUE, cx, 0.28, cz + 0.08, sx - 0.2, 0.42, 1.05, { color: col });
  for (const ox of [-sx / 2 + 0.16, sx / 2 - 0.16]) {
    g.box(OPAQUE, cx + ox, 0.42, cz, 0.34, 0.84, 1.42, { color: col });
  }
  const n = Math.max(2, Math.round(sx / 1.15));
  for (let i = 0; i < n; i++) {
    const x = cx - sx / 2 + 0.42 + ((sx - 0.84) / n) * (i + 0.5);
    const w = (sx - 0.84) / n - 0.09;
    g.box(OPAQUE, x, 0.54, cz + 0.12, w, 0.18, 0.92, { color: cushion });
    g.box(OPAQUE, x, 0.82, cz - 0.36, w, 0.58, 0.2, { color: cushion });
  }
  g.box(OPAQUE, cx - sx / 2 + 0.62, 0.78, cz - 0.18, 0.46, 0.46, 0.15, { color: "#f2c14e" }, 0.3);
  g.box(OPAQUE, cx + sx / 2 - 0.62, 0.78, cz - 0.18, 0.46, 0.46, 0.15, { color: "#2a9d8f" }, -0.25);
  b.collide(cx, cz, sx, 1.45, 1.1);
}

function armchair3d(b: RoomBuilder, wx: number, wy: number, col: string) {
  const g = b.geo;
  const cx = b.x(wx + 22), cz = b.z(wy + 21);
  b.shadow(cx, cz, 1.5, 1.5);
  g.box(OPAQUE, cx, 0.55, cz - 0.44, 1.1, 1.1, 0.3, { color: col });
  g.box(OPAQUE, cx, 0.3, cz + 0.05, 0.92, 0.44, 0.92, { color: col });
  for (const ox of [-0.52, 0.52]) g.box(OPAQUE, cx + ox, 0.44, cz, 0.26, 0.88, 1.14, { color: col });
  g.box(OPAQUE, cx, 0.58, cz + 0.1, 0.78, 0.16, 0.78, { color: "#e8e2d4" });
  g.box(OPAQUE, cx + 0.12, 0.82, cz - 0.24, 0.42, 0.42, 0.13, { color: "#f2c14e" }, 0.35);
  b.collide(cx, cz, 1.25, 1.15, 1.15);
}

function roundTable(b: RoomBuilder, wx: number, wy: number, r: number, topCol = "#e3bf92") {
  const x = b.x(wx), z = b.z(wy);
  b.shadow(x, z, r * 2 + 0.4, r * 2 + 0.4, 0.8);
  b.geo.cyl(OPAQUE, x, 0.02, z, r * 0.42, 0.05, { color: "#39434c" }, { color: "#46525c" }, 20);
  b.geo.cyl(OPAQUE, x, 0.07, z, 0.07, 0.66, { color: "#5a4632" }, undefined, 12);
  b.geo.cyl(OPAQUE, x, 0.73, z, r, 0.07, { color: "#b98d5c" }, { color: topCol }, 28);
  b.collide(x, z, r * 1.7, r * 1.7, 0.9);
  return { x, z, top: 0.8 };
}

function crate(b: RoomBuilder, x: number, y: number, z: number, sx: number, sz: number, h: number, col = "#8a6a44", rot = 0) {
  b.geo.box(OPAQUE, x, y + h / 2, z, sx, h, sz, { color: col }, rot);
  b.geo.box(OPAQUE, x, y + h - 0.05, z, sx + 0.05, 0.09, sz + 0.05, { color: "#6e4f30" }, rot);
  b.geo.box(OPAQUE, x, y + 0.06, z, sx + 0.05, 0.09, sz + 0.05, { color: "#6e4f30" }, rot);
}

/** An annular sector standing on the floor — consoles, reception. */
function arcPrism(
  b: RoomBuilder, cx: number, cz: number, r0: number, r1: number,
  a0: number, a1: number, y0: number, h: number, topCol: string, sideCol: string,
) {
  const at = (r: number, aDeg: number, y: number): V3 => {
    const a = (aDeg * Math.PI) / 180;
    return [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
  };
  const seg = 16;
  for (let i = 0; i < seg; i++) {
    const d0 = a0 + ((a1 - a0) * i) / seg;
    const d1 = a0 + ((a1 - a0) * (i + 1)) / seg;
    b.geo.quad(OPAQUE, { color: sideCol },
      at(r1, d1, y0), at(r1, d0, y0), at(r1, d0, y0 + h), at(r1, d1, y0 + h));
    b.geo.quad(OPAQUE, { color: sideCol },
      at(r0, d0, y0), at(r0, d1, y0), at(r0, d1, y0 + h), at(r0, d0, y0 + h));
    b.geo.quad(OPAQUE, { color: topCol },
      at(r1, d0, y0 + h), at(r0, d0, y0 + h), at(r0, d1, y0 + h), at(r1, d1, y0 + h));
  }
  for (const d of [a0, a1]) {
    b.geo.quad(OPAQUE, { color: sideCol },
      at(r0, d, y0), at(r1, d, y0), at(r1, d, y0 + h), at(r0, d, y0 + h));
  }
}

/** The curved monitor wall of a control room, screens in two rows. */
function videoWall(
  b: RoomBuilder, wx: number, wy: number, rPx: number,
  a0: number, a1: number, h: number, screens: string[],
) {
  const g = b.geo;
  const cx = b.x(wx), cz = b.z(wy), r = b.s(rPx);
  arcPrism(b, cx, cz, r - 0.07, r + 0.1, a0, a1, 0, h, "#2c3944", "#1b222a");
  arcPrism(b, cx, cz, r - 0.1, r + 0.13, a0, a1, h, 0.07, "#39434c", "#232c36");
  const at = (rr: number, aDeg: number, y: number): V3 => {
    const a = (aDeg * Math.PI) / 180;
    return [cx + Math.cos(a) * rr, y, cz + Math.sin(a) * rr];
  };
  // cyan strips top and bottom, following the curve
  for (const y of [0.16, h - 0.1]) {
    for (let i = 0; i < 24; i++) {
      const d0 = a0 + ((a1 - a0) * i) / 24;
      const d1 = a0 + ((a1 - a0) * (i + 1)) / 24;
      g.quad(OPAQUE, { color: "#7deaf5", emissive: 1, shade: false },
        at(r - 0.085, d0, y), at(r - 0.085, d1, y), at(r - 0.085, d1, y + 0.05), at(r - 0.085, d0, y + 0.05));
    }
  }
  const segs = 7;
  for (let i = 0; i < segs; i++) {
    const d0 = a0 + ((a1 - a0) * i) / segs + 1.6;
    const d1 = a0 + ((a1 - a0) * (i + 1)) / segs - 1.6;
    for (let row = 0; row < 2; row++) {
      const y0 = 0.34 + row * ((h - 0.62) / 2);
      const y1 = y0 + (h - 0.62) / 2 - 0.12;
      g.quad(OPAQUE, { color: "#0d141b" },
        at(r - 0.085, d0 - 0.7, y0 - 0.05), at(r - 0.085, d1 + 0.7, y0 - 0.05),
        at(r - 0.085, d1 + 0.7, y1 + 0.05), at(r - 0.085, d0 - 0.7, y1 + 0.05));
      g.quad(OPAQUE, {
        tex: screens[(i + row * 3) % screens.length] ?? screens[0] ?? "white",
        emissive: 0.95, shade: false,
      }, at(r - 0.105, d0, y0), at(r - 0.105, d1, y0), at(r - 0.105, d1, y1), at(r - 0.105, d0, y1));
    }
    const mid = ((d0 + d1) / 2 * Math.PI) / 180;
    b.collide(cx + Math.cos(mid) * r, cz + Math.sin(mid) * r, 0.6, 0.6, h);
    if (i % 2 === 1) {
      b.glows.push({
        p: [cx + Math.cos(mid) * (r - 0.5), h / 2, cz + Math.sin(mid) * (r - 0.5)],
        r: 1.05, color: "#3f9ec4", strength: 0.3,
      });
    }
  }
}

/** A curved console with glowing screens along it, chairs at the real seats. */
function curvedConsole3d(
  b: RoomBuilder, wx: number, wy: number, r0Px: number, r1Px: number,
  a0: number, a1: number, screens: string[],
) {
  const cx = b.x(wx), cz = b.z(wy);
  const r0 = b.s(r0Px), r1 = b.s(r1Px), top = 0.82;
  arcPrism(b, cx, cz, r0, r1, a0, a1, 0, top - 0.07, "#3d454f", "#23282f");
  arcPrism(b, cx, cz, r0 - 0.08, r1 + 0.08, a0, a1, top - 0.07, 0.07, "#525d66", "#2b313a");
  // the light strip around its belly
  for (let i = 0; i < 24; i++) {
    const d0 = ((a0 + ((a1 - a0) * i) / 24) * Math.PI) / 180;
    const d1 = ((a0 + ((a1 - a0) * (i + 1)) / 24) * Math.PI) / 180;
    const at = (a: number, y: number): V3 => [cx + Math.cos(a) * (r0 - 0.02), y, cz + Math.sin(a) * (r0 - 0.02)];
    b.geo.quad(OPAQUE, { color: "#7deaf5", emissive: 1, shade: false },
      at(d0, 0.62), at(d1, 0.62), at(d1, 0.67), at(d0, 0.67));
  }
  for (let i = 0; i < 5; i++) {
    const aDeg = a0 + 16 + ((a1 - a0 - 32) * i) / 4;
    const a = (aDeg * Math.PI) / 180;
    const rotY = Math.atan2(-Math.cos(a), -Math.sin(a));
    const mx = cx + Math.cos(a) * (r1 - 0.22);
    const mz = cz + Math.sin(a) * (r1 - 0.22);
    b.monitor(mx, top, mz, rotY, screens[i % screens.length] ?? "white", 0.92);
    b.keyboard(cx + Math.cos(a) * (r0 + 0.3), top, cz + Math.sin(a) * (r0 + 0.3), rotY);
    if (i % 2 === 0) mug(b, cx + Math.cos(a + 0.14) * (r0 + 0.35), top, cz + Math.sin(a + 0.14) * (r0 + 0.35), "#e8762e");
    b.collide(cx + Math.cos(a) * ((r0 + r1) / 2), cz + Math.sin(a) * ((r0 + r1) / 2), 0.95, 0.95, top + 0.55);
  }
}

/** A glowing specimen tank, the lab's own, in another room's colour. */
function specimenTank3d(b: RoomBuilder, wx: number, wy: number, h: number, col: string, seed: number, r = 0.46) {
  const g = b.geo;
  if (!b.textures.has("glass")) b.textures.set("glass", glassTexture());
  const x = b.x(wx), z = b.z(wy);
  b.shadow(x, z, 1.6, 1.6);
  b.glows.push({ p: [x, 0.035, z], r: 1.15, color: col, strength: 0.55, flat: true });
  g.cyl(OPAQUE, x, 0, z, r + 0.1, 0.12, { color: "#2c353d" }, { color: "#39434c" }, 28);
  g.cyl(OPAQUE, x, 0.12, z, r + 0.05, 0.2, { color: "#46525c" }, { color: "#5d6a73" }, 28);
  const y0 = 0.32, y1 = 0.32 + h;
  let px = x, py = y0, pz = z;
  for (let i = 0; i < 5; i++) {
    const ny = y0 + ((i + 1) / 5) * (h - 0.16);
    const nx = x + Math.sin(i * 1.4 + seed) * 0.07;
    const nz = z + Math.cos(i * 1.1 + seed) * 0.05;
    g.tube(OPAQUE, [px, py, pz], [nx, ny, nz], 0.032 - i * 0.004, { color: "#14532f", emissive: 0.18 }, 8);
    px = nx; py = ny; pz = nz;
  }
  for (let i = 0; i < 13; i++) {
    const t = i / 12;
    const y = y0 + 0.22 + t * (h - 0.42);
    const a = i * 2.4 + seed;
    const leaf = 0.31 - t * 0.1;
    const sx = x + Math.sin(t * 5 + seed) * 0.06;
    const tip: V3 = [sx + Math.sin(a) * leaf, y + 0.14, z + Math.cos(a) * leaf];
    const ox = Math.cos(a) * 0.1, oz = -Math.sin(a) * 0.1;
    const mat: Mat = { color: i % 2 ? "#1f9d63" : "#177a4c", emissive: 0.22 };
    g.tri(OPAQUE, mat, [sx, y - 0.06, z], [sx + ox, y + 0.04, z + oz], tip);
    g.tri(OPAQUE, mat, [sx, y - 0.06, z], tip, [sx - ox, y + 0.04, z - oz]);
  }
  g.cyl(OPAQUE, x, y0, z, r - 0.04, 0.09, { color: "#1d3a3a" }, { color: "#26504e" }, 24);
  g.cyl(LIQUID, x, y0, z, r - 0.015, h - 0.06,
    { color: col, alpha: 0.34, emissive: 0.42, shade: false },
    { color: "#a5f0f8", alpha: 0.55, emissive: 0.55, shade: false }, 28);
  g.cyl(GLASS, x, y0 - 0.02, z, r, h + 0.04, { tex: "glass", alpha: 0.9, emissive: 0.3, shade: false }, undefined, 28);
  g.cyl(OPAQUE, x, y1, z, r + 0.05, 0.16, { color: "#39434c" }, { color: "#525d66" }, 28);
  g.cyl(OPAQUE, x, y1 + 0.16, z, 0.14, 0.12, { color: "#2c353d" }, { color: "#39434c" }, 16);
  b.leds.push({
    quad: [[x - 0.05, y1 + 0.05, z + r + 0.06], [x + 0.05, y1 + 0.05, z + r + 0.06],
      [x + 0.05, y1 + 0.15, z + r + 0.06], [x - 0.05, y1 + 0.15, z + r + 0.06]],
    color: "#5ce8a0", seed: seed * 3,
  });
  b.glows.push({ p: [x, y0 + h / 2, z + 0.25], r: 0.95, color: col, strength: 0.45 });
  b.tanks.push({ x, z, r: r - 0.08, y0: y0 + 0.1, y1: y1 - 0.12, seed });
  b.collide(x, z, (r + 0.08) * 2, (r + 0.08) * 2, y1 + 0.3);
}

/** A low credenza with the office's boxes and a plant on it. */
function credenza(b: RoomBuilder, x: number, z: number, sx: number, sz: number, col = "#6e4f30") {
  b.shadow(x, z, sx + 0.4, sz + 0.4, 0.8);
  b.geo.box(OPAQUE, x, 0.4, z, sx, 0.8, sz, { color: col });
  b.geo.box(OPAQUE, x, 0.83, z, sx + 0.08, 0.06, sz + 0.08, { all: { color: "#54391f" }, py: { color: "#8a6a44" } });
  const n = Math.max(2, Math.round(sx / 0.8));
  for (let i = 0; i < n; i++) {
    const ox = -sx / 2 + (sx / n) * (i + 0.5);
    for (const side of [-1, 1]) {
      b.geo.box(OPAQUE, x + ox, 0.42, z + side * (sz / 2 + 0.02), sx / n - 0.12, 0.62, 0.035, { color: "#5d4326" });
      b.geo.box(OPAQUE, x + ox, 0.68, z + side * (sz / 2 + 0.05), 0.22, 0.035, 0.03, { color: "#c9a86a" });
    }
  }
  b.collide(x, z, sx, sz, 0.95);
}


function buildKerja(context: InteriorContext): RoomScene {
  const b = beginRoom("kerja", context, ["#3a454f", "#434f59", "#262f38"], ["AREA KERJA", "meja utama tim"]);
  const g = b.geo;
  b.textures.set("floor", roomFloor(b, "carpet", "#454f59", 13, (c, m) => {
    paintRug(c, m, 48, 52, 330, 224, "#2e4a52", "rgba(125,234,245,0.45)");
    paintLed(c, m, 400, 216, 392, 216);
    paintLed(c, m, 392, 216, 392, 300);
  }));
  addScreens(b, [
    ["script", "DOKUMEN", "#c97b84", 5, "script"],
    ["chart", "DATA", "#f2c14e", 11, "chart"],
    ["timeline", "PEKERJAAN", "#2fd4c4", 17, "timeline"],
    ["data", "KANTOR · HARI INI", "#62d7e8", 23, "data"],
    ["status", "KANTOR", "#62d7e8", 29, "status"],
  ]);
  b.textures.set("board", whiteboardTexture("IDE MINGGU INI", "#2fd4c4", 7));
  b.textures.set("poster", artPosterTexture("SATU LANGKAH RAPI", "lebih baik dari tiga yang buru-buru", "#175e6b", "#f2c14e", 3));
  b.textures.set("books", booksTexture());
  b.shell("floor", "wall");
  roomLights(b, 3, 2);

  // the dashboard wall and city windows of the diorama's back wall
  b.panel("north", -3.35, 2.05, 1.85, 1.16, "data");
  b.panel("north", -1.55, 2.05, 1.35, 1.16, "chart");
  b.window("north", 1.55, 2.7);
  b.window("north", 3.95, 1.5);
  b.window("west", -1.7, 2.5);
  b.window("west", 1.35, 2.3);
  b.panel("south", -2.5, 2.0, 2.3, 1.44, "board", 0.08);
  b.panel("south", 0.35, 2.0, 1.12, 1.47, "poster", 0.12);
  b.panel("south", 2.35, 2.05, 1.7, 1.06, "status");
  // glass to the atrium, door where the denah puts it (y 176-256)
  b.glassWall("east", -b.d / 2, b.z(172));
  b.glassWall("east", b.z(260), b.d / 2);
  b.door("east", b.z(216), b.s(80), "sign");

  workstation(b, 56, 72, { screen: "script", second: "data", tint: "#c97b84", name: context.deskNames?.[0], plant: true });
  workstation(b, 232, 72, { screen: "chart", second: "data", tint: "#f2c14e", name: context.deskNames?.[1] });
  workstation(b, 56, 192, { screen: "data", second: "chart", tint: "#1f8a80", name: context.playerName, plant: true });
  workstation(b, 232, 192, { screen: "data", tint: "#62d7e8", name: context.deskNames?.[2] });

  // bookshelf and credenza along the south wall, the plant in the corner
  {
    const x = -3.4, z = b.d / 2 - 0.3;
    b.shadow(x, z, 2.6, 0.9, 0.8);
    g.box(OPAQUE, x, 1.05, z, 2.4, 2.1, 0.5, {
      all: { color: "#6e4f30" }, nz: { tex: "books", uv: [0, 0, 1.6, 2.2] },
    });
    b.collide(x, z, 2.45, 0.55, 2.15);
  }
  credenza(b, 1.4, b.d / 2 - 0.34, 2.6, 0.6);
  crate(b, 0.65, 0.86, b.d / 2 - 0.34, 0.55, 0.42, 0.36, "#2fd4c4", 0.08);
  crate(b, 1.35, 0.86, b.d / 2 - 0.34, 0.48, 0.4, 0.3, "#e8762e", -0.1);
  potted(b, 2.35, 0.86, b.d / 2 - 0.34, 1.5);
  b.plant(b.x(384), b.z(292), 1.05);
  b.plant(-b.w / 2 + 0.55, -b.d / 2 + 0.55, 0.95);
  return b.finish([0, 1.05, -0.3], { yaw: 0.22, elevation: 0.42, radius: 6.1 });
}

function buildRobotik(context: InteriorContext): RoomScene {
  const b = beginRoom("robotik", context, ["#39434c", "#424d57", "#242c34"], ["ROBOTIK", "lengan oranye"]);
  const g = b.geo;
  b.textures.set("floor", roomFloor(b, "tile", "#9fa8ad", 19, (c, m) => {
    // hazard stripes around the three robot cells, as painted outside
    for (const [wx, wy, ww, wh] of [[78, 612, 112, 82], [238, 600, 112, 82], [246, 760, 112, 82]] as const) {
      const x = m.X(wx), y = m.Y(wy), w = m.S(ww), h = m.S(wh);
      c.fillStyle = "rgba(70,84,94,0.20)";
      c.fillRect(x, y, w, h);
      c.save();
      c.beginPath(); c.rect(x, y, w, h); c.clip();
      c.fillStyle = "#e8c33c";
      c.fillRect(x, y, w, 13); c.fillRect(x, y + h - 13, w, 13);
      c.fillRect(x, y, 13, h); c.fillRect(x + w - 13, y, 13, h);
      c.fillStyle = "#23282e";
      for (let i = -2; i < 18; i++) {
        for (const yy of [y, y + h - 13]) {
          c.save(); c.translate(x + i * 24, yy); c.rotate(0.7); c.fillRect(0, -8, 11, 34); c.restore();
        }
        for (const xx of [x, x + w - 13]) {
          c.save(); c.translate(xx, y + i * 24); c.rotate(0.7); c.fillRect(-8, 0, 34, 11); c.restore();
        }
      }
      c.restore();
    }
    paintLed(c, m, 400, 760, 210, 760);
    paintLed(c, m, 210, 760, 210, 700);
    c.strokeStyle = "rgba(60,74,84,0.5)";
    c.lineWidth = 5;
    c.setLineDash([22, 14]);
    c.beginPath(); c.moveTo(m.X(52), m.Y(690)); c.lineTo(m.X(390), m.Y(690)); c.stroke();
    c.setLineDash([]);
  }));
  addScreens(b, [
    ["viewport", "SCENE 3D", "#62d7e8", 7, "viewport"],
    ["status", "LENGAN ROBOT", "#e8762e", 13, "status"],
    ["data", "PERAKITAN", "#2fd4c4", 19, "data"],
    ["chart", "RENDER", "#f2c14e", 23, "chart"],
  ]);
  b.textures.set("tools", toolBoardTexture());
  b.textures.set("board", whiteboardTexture("JANGAN SENTUH KABELNYA", "#e8762e", 11));
  b.shell("floor", "wall");
  roomLights(b, 3, 3, "#e2f2f8");

  b.window("west", -2.6, 2.6, 2.25, 1.35);
  b.window("west", 2.9, 2.2, 2.25, 1.35);
  b.panel("west", 0.2, 1.95, 2.5, 1.56, "tools", 0.1);
  b.panel("north", -2.6, 2.1, 2.1, 1.31, "viewport");
  b.panel("north", 0.15, 2.1, 2.1, 1.31, "status");
  b.panel("north", 2.9, 2.1, 1.9, 1.19, "data");
  b.panel("south", 2.4, 2.05, 2.3, 1.44, "board", 0.08);
  b.panel("south", -0.4, 2.1, 1.8, 1.12, "chart");
  b.glassWall("east", -b.d / 2, b.z(716));
  b.glassWall("east", b.z(804), b.d / 2);
  b.door("east", b.z(760), b.s(80), "sign");

  // the yellow gantry over the cells, and the ducts along the ceiling
  g.box(OPAQUE, 0, WALL_H - 0.34, -1.5, b.w - 0.5, 0.22, 0.3, { color: "#e8c33c" });
  g.box(OPAQUE, 0, WALL_H - 0.34, 1.7, b.w - 0.5, 0.22, 0.3, { color: "#39434c" });
  for (const x of [-2.6, 1.4]) {
    g.box(OPAQUE, x, WALL_H - 0.58, -1.5, 0.55, 0.3, 0.45, { color: "#2c353d" });
    g.tube(OPAQUE, [x, WALL_H - 0.72, -1.5], [x, 2.25, -1.5], 0.022, { color: "#1a2129" }, 6);
    g.tube(OPAQUE, [x, 2.25, -1.5], [x - 0.14, 2.05, -1.5], 0.035, { color: "#e8762e" }, 8);
    g.tube(OPAQUE, [x, 2.25, -1.5], [x + 0.14, 2.05, -1.5], 0.035, { color: "#e8762e" }, 8);
  }
  g.tube(OPAQUE, [-b.w / 2 + 0.25, WALL_H - 0.42, -b.d / 2 + 0.3], [b.w / 2 - 0.25, WALL_H - 0.42, -b.d / 2 + 0.3], 0.09, { color: "#54636f" });
  g.tube(OPAQUE, [-b.w / 2 + 0.25, WALL_H - 0.62, -b.d / 2 + 0.3], [b.w / 2 - 0.25, WALL_H - 0.62, -b.d / 2 + 0.3], 0.045, { color: "#e8762e" });

  /** One robot cell: bench, parts, control pedestal, and the arm itself. */
  const cell = (wx: number, wy: number, seed: number, yaw: number) => {
    const cx = b.x(wx), cz = b.z(wy);
    const top = 0.88;
    b.shadow(cx, cz, 2.6, 1.7);
    g.box(OPAQUE, cx, 0.4, cz, 1.95, 0.8, 1.05, { color: "#66717a" });
    g.box(OPAQUE, cx, top - 0.04, cz, 2.08, 0.09, 1.18, {
      all: { color: "#8b959c" }, py: { color: "#c7ced2" },
    });
    g.box(OPAQUE, cx, top - 0.13, cz + 0.6, 1.9, 0.035, 0.035,
      { color: "#f2c14e", emissive: 1, shade: false });
    for (let i = 0; i < 4; i++) {
      g.box(OPAQUE, cx - 0.72 + i * 0.48, 0.42, cz + 0.545, 0.38, 0.58, 0.035, { color: "#525d66" });
    }
    // parts waiting their turn, and the glowing cell tray
    g.box(OPAQUE, cx + 0.62, top + 0.05, cz - 0.22, 0.62, 0.1, 0.44, { color: "#39434c" });
    for (let i = 0; i < 6; i++) {
      g.box(OPAQUE, cx + 0.42 + (i % 3) * 0.2, top + 0.16, cz - 0.32 + Math.floor(i / 3) * 0.2,
        0.13, 0.13, 0.13, { color: i % 2 ? "#2fd4c4" : "#62d7e8", emissive: 0.75, shade: false }, i * 0.2);
    }
    g.box(OPAQUE, cx + 0.78, top + 0.14, cz + 0.32, 0.36, 0.28, 0.3, { color: "#e0654a" }, 0.15);
    g.cyl(OPAQUE, cx - 0.05, top, cz + 0.38, 0.16, 0.1, { color: "#39434c" }, { color: "#525d66" }, 16);
    b.robots.push({ x: b.x(wx - 16), z: b.z(wy + 2), y: top, seed, yaw });
    b.glows.push({ p: [cx + 0.5, top + 0.5, cz], r: 0.8, color: "#2fd4c4", strength: 0.32 });
    b.collide(cx, cz, 2.1, 1.2, top + 0.9);
    // control pedestal at the cell's south-east, screen awake
    const px = cx + 1.45, pz = cz + 0.75;
    b.shadow(px, pz, 0.8, 0.7, 0.8);
    g.box(OPAQUE, px, 0.55, pz, 0.55, 1.1, 0.4, { color: "#232c36" });
    b.monitor(px, 1.12, pz + 0.05, -0.5, "status", 0.72);
    g.cyl(OPAQUE, px - 0.16, 1.12, pz + 0.24, 0.07, 0.06,
      { color: "#e0654a", emissive: 0.8, shade: false }, { color: "#e0654a", emissive: 0.8, shade: false }, 12);
    b.collide(px, pz, 0.6, 0.5, 1.8);
  };
  cell(132, 652, 3, Math.PI / 2);
  cell(292, 640, 9, Math.PI / 2 - 0.5);
  cell(300, 800, 15, Math.PI / 2 + 0.4);

  // the CNC machine with its glowing window
  {
    const x = b.x(73), z = b.z(608);
    b.shadow(x, z, 2.0, 1.6);
    g.box(OPAQUE, x, 0.95, z, 1.55, 1.9, 1.1, { color: "#5d6e78" });
    g.box(OPAQUE, x, 1.98, z, 1.35, 0.16, 0.9, { color: "#39434c" });
    g.quad(OPAQUE, { tex: "viewport", emissive: 0.9, shade: false },
      [x - 0.58, 0.85, z + 0.565], [x + 0.58, 0.85, z + 0.565],
      [x + 0.58, 1.68, z + 0.565], [x - 0.58, 1.68, z + 0.565]);
    g.box(OPAQUE, x, 0.45, z + 0.58, 1.1, 0.5, 0.05, { color: "#39434c" });
    for (const [ox, col] of [[-0.3, "#5ce8a0"], [0, "#f2c14e"], [0.3, "#e0654a"]] as const) {
      g.cyl(OPAQUE, x + ox, 2.06, z + 0.3, 0.055, 0.12,
        { color: col, emissive: 1, shade: false }, { color: col, emissive: 1, shade: false }, 10);
    }
    b.glows.push({ p: [x, 1.25, z + 0.8], r: 0.85, color: "#4fc8dc", strength: 0.35 });
    b.collide(x, z, 1.6, 1.15, 2.1);
  }
  // the workbench with the half-built robot
  {
    const cx = b.x(100), cz = b.z(736), top = 0.92;
    b.shadow(cx, cz, 3.4, 1.6);
    for (const ox of [-1.3, 1.3]) g.box(OPAQUE, cx + ox, 0.44, cz, 0.24, 0.88, 0.95, { color: "#39434c" });
    g.box(OPAQUE, cx, top - 0.05, cz, 3.05, 0.1, 1.18, { all: { color: "#8b959c" }, py: { color: "#c7ced2" } });
    // torso, head, one arm attached and one still on the bench
    g.box(OPAQUE, cx - 0.55, top + 0.34, cz, 0.72, 0.68, 0.46, { color: "#e8762e" });
    g.box(OPAQUE, cx - 0.55, top + 0.38, cz + 0.245, 0.44, 0.34, 0.04, { color: "#122a38", emissive: 0.8, shade: false });
    g.box(OPAQUE, cx - 0.55, top + 0.92, cz, 0.52, 0.46, 0.42, { color: "#39434c" });
    g.box(OPAQUE, cx - 0.55, top + 0.94, cz + 0.225, 0.4, 0.24, 0.04, { color: "#0e2432", emissive: 0.7, shade: false });
    for (const ox of [-0.11, 0.11]) {
      g.cyl(OPAQUE, cx - 0.55 + ox, top + 0.92, cz + 0.26, 0.05, 0.04,
        { color: "#7deaf5", emissive: 1, shade: false }, { color: "#7deaf5", emissive: 1, shade: false }, 10);
    }
    g.tube(OPAQUE, [cx - 0.95, top + 0.6, cz], [cx - 1.25, top + 0.25, cz + 0.1], 0.09, { color: "#e8762e" }, 10);
    g.tube(OPAQUE, [cx + 0.35, top + 0.08, cz + 0.3], [cx + 1.05, top + 0.08, cz - 0.05], 0.08, { color: "#e8762e" }, 10);
    g.box(OPAQUE, cx + 1.18, top + 0.09, cz - 0.1, 0.2, 0.16, 0.2, { color: "#2c353d" }, 0.4);
    papers(b, cx + 0.85, top, cz + 0.38, 0.2);
    deskLamp(b, cx - 1.35, top, cz - 0.4, 0.7);
    b.monitor(cx + 1.3, top, cz - 0.32, -0.35, "data", 0.72);
    b.collide(cx, cz, 3.05, 1.2, top + 0.8);
    b.stool(cx - 0.4, cz + 1.0, "#e8762e");
  }
  workstation(b, 56, 824, { screen: "viewport", second: "chart", tint: "#3e6b8f" });
  // crates, spare parts, cones and a cable spool
  {
    const x = b.x(370), z = b.z(615);
    b.shadow(x, z, 1.9, 1.6);
    crate(b, x, 0, z, 1.5, 1.15, 0.85, "#8a6a44", 0.05);
    crate(b, x - 0.08, 0.85, z - 0.05, 1.1, 0.9, 0.68, "#9a7a50", -0.12);
    crate(b, x + 0.35, 1.53, z, 0.62, 0.52, 0.44, "#2fd4c4", 0.3);
    b.collide(x, z, 1.6, 1.25, 2.0);
  }
  {
    const x = b.x(370), z = b.z(876);
    b.shadow(x, z, 2.1, 1.2);
    for (const y of [0.25, 0.85, 1.45, 2.0]) g.box(OPAQUE, x, y, z, 1.9, 0.07, 0.62, { color: "#525d66" });
    for (const ox of [-0.9, 0.9]) g.box(OPAQUE, x + ox, 1.05, z, 0.09, 2.1, 0.62, { color: "#39434c" });
    const cols = ["#e8762e", "#2fd4c4", "#f2c14e", "#e0654a", "#62d7e8", "#5ce8a0"];
    for (let shelf = 0; shelf < 3; shelf++) {
      for (let i = 0; i < 4; i++) {
        g.box(OPAQUE, x - 0.68 + i * 0.45, 0.48 + shelf * 0.6, z, 0.36, 0.38, 0.46,
          { color: cols[(i + shelf * 2) % cols.length] ?? "#e8762e" }, (i % 2) * 0.08 - 0.04);
      }
    }
    b.collide(x, z, 1.95, 0.7, 2.15);
  }
  for (const [x, z] of [[-1.2, -0.55], [2.2, 0.6], [-3.6, 2.4]] as const) {
    g.cyl(OPAQUE, x, 0, z, 0.21, 0.05, { color: "#c2543a" }, { color: "#c2543a" }, 14);
    g.cyl(OPAQUE, x, 0.05, z, 0.17, 0.52, { color: "#e8762e" }, { color: "#e8762e" }, 14, 0.05);
    g.cyl(OPAQUE, x, 0.28, z, 0.125, 0.11, { color: "#eef2f0" }, undefined, 14, 0.1);
  }
  return b.finish([0, 1.12, -0.5], { yaw: 0.08, elevation: 0.42, radius: 6.8 });
}

function buildMeeting(context: InteriorContext): RoomScene {
  const b = beginRoom("meeting", context, ["#3a454f", "#434f59", "#262f38"], ["RUANG MEETING", "meeting kecil"]);
  b.textures.set("floor", roomFloor(b, "carpet", "#4a545f", 31, (c, m) => {
    paintRug(c, m, 470, 92, 244, 168, "#256d6a");
    paintLed(c, m, 580, 284, 580, 262);
    paintLed(c, m, 552, 36, 552, 88);
  }));
  addScreens(b, [
    ["present", "MEETING KECIL", "#2fd4c4", 7, "present"],
    ["chart", "MINGGU INI", "#f2c14e", 13, "chart"],
    ["data", "CATATAN", "#62d7e8", 19, "data"],
  ]);
  b.textures.set("board", whiteboardTexture("IDE MINGGU INI", "#e8762e", 17));
  b.textures.set("office", signTexture(context.officeName.toUpperCase(), "ruang meeting"));
  b.textures.set("rear", signTexture("BELAKANG", "ibadah · gym · kolam"));
  b.shell("floor", "wall");
  roomLights(b, 2, 2);

  b.window("north", -2.95, 1.75);
  b.door("north", b.x(552), b.s(64), "rear");
  b.panel("north", 1.35, 2.82, 2.2, 0.5, "office", 0.95);
  b.panel("north", 1.35, 1.85, 2.2, 1.38, "board", 0.08);
  b.window("north", 3.45, 1.15);
  b.panel("east", -0.4, 2.0, 2.5, 1.56, "present");
  b.panel("east", 2.05, 2.05, 1.5, 0.94, "chart");
  b.glassWall("west", -b.d / 2, b.d / 2);
  b.glassWall("south", -b.w / 2, b.x(536));
  b.glassWall("south", b.x(624), b.w / 2);
  b.door("south", b.x(580), b.s(80), "sign");

  const table = bigTable(b, 500, 128, 184, 84, "chart", "data");
  for (const cx of [536, 592, 648]) {
    b.chair(b.x(cx), b.z(112), Math.PI, "#2c333a");
    b.chair(b.x(cx), b.z(238), 0, "#2c333a");
  }
  pendant(b, table.cx - 1.3, table.cz, "#1f8a80");
  pendant(b, table.cx + 1.3, table.cz, "#1f8a80");
  credenza(b, b.x(464), b.z(59), 1.75, 0.75);
  potted(b, b.x(464), 0.86, b.z(59), 1.7);
  papers(b, b.x(464) + 0.55, 0.86, b.z(59), 0.3);
  b.plant(b.x(700), b.z(256), 1.15);
  b.plant(-b.w / 2 + 0.6, b.d / 2 - 0.6, 0.95);
  // flip chart in the corner, mid-brainstorm
  {
    const x = b.w / 2 - 0.7, z = 0.95;
    for (const [ox, oz] of [[-0.42, 0.25], [0.42, 0.25], [0, -0.35]] as const) {
      b.geo.tube(OPAQUE, [x + ox, 0, z + oz], [x, 1.05, z], 0.028, { color: "#39434c" }, 8);
    }
    b.geo.box(OPAQUE, x, 1.55, z + 0.08, 1.05, 1.3, 0.06, { color: "#46525c" }, -0.5);
    const dx = Math.sin(-0.5), dz = Math.cos(-0.5);
    const rx = Math.cos(-0.5), rz = -Math.sin(-0.5);
    const fx = x + dx * 0.05, fz = z + 0.08 + dz * 0.05;
    b.geo.quad(OPAQUE, { tex: "board", emissive: 0.08, shade: false },
      [fx - rx * 0.48, 0.98, fz - rz * 0.48], [fx + rx * 0.48, 0.98, fz + rz * 0.48],
      [fx + rx * 0.48, 2.12, fz + rz * 0.48], [fx - rx * 0.48, 2.12, fz - rz * 0.48]);
    b.collide(x, z, 1.0, 1.0, 2.2);
  }
  return b.finish([0, 1.05, -0.2], { yaw: 0.72, elevation: 0.4, radius: 5.2 });
}

function buildKreatif(context: InteriorContext): RoomScene {
  const b = beginRoom("kreatif", context, ["#4a4038", "#554a40", "#2e2822"], ["KREATIF", "kopi · sudut santai"]);
  const g = b.geo;
  b.textures.set("floor", roomFloor(b, "wood", "#c3a173", 37, (c, m) => {
    paintRug(c, m, 764, 132, 272, 140, "#4da862", "rgba(230,255,230,0.65)");
    paintLed(c, m, 896, 284, 896, 272);
  }));
  addScreens(b, [
    ["art", "THUMBNAIL", "#f2c14e", 7, "art"],
    ["chart", "IDE & RISET", "#2fd4c4", 13, "chart"],
  ]);
  b.textures.set("fridge", kitchenFridgeTexture());
  b.textures.set("coffee", coffeeMachineTexture());
  b.textures.set("poster", artPosterTexture("KOPI DULU", "ide menyusul", "#6b3a22", "#f2c14e", 5));
  b.textures.set("poster2", artPosterTexture("KOK BISA GINI?!", "ide minggu ini", "#175e6b", "#e8762e", 9));
  b.textures.set("board", whiteboardTexture("MENU HARI INI", "#f2c14e", 23));
  b.shell("floor", "wall");
  roomLights(b, 2, 2, "#ffe8c8");

  b.window("north", -3.15, 1.5, 2.15, 1.45);
  b.panel("east", -1.5, 2.05, 1.15, 1.51, "poster", 0.12);
  b.panel("east", 0.6, 2.05, 1.15, 1.51, "poster2", 0.12);
  b.panel("east", 2.45, 2.1, 1.35, 0.84, "chart");
  b.panel("west", 1.9, 2.0, 2.0, 1.25, "board", 0.08);
  b.glassWall("west", -b.d / 2, 0.55);
  b.glassWall("south", -b.w / 2, b.x(852));
  b.glassWall("south", b.x(940), b.w / 2);
  b.door("south", b.x(896), b.s(80), "sign");

  // shelves of jars and mugs over the counter, like the back wall outside
  for (const sy of [2.02, 2.52]) {
    g.box(OPAQUE, 0.25, sy, -b.d / 2 + 0.22, 4.0, 0.06, 0.38, { color: "#46525c" });
    const cols = ["#e0654a", "#f2c14e", "#4f7d5a", "#e8dcc8", "#3e6b8f", "#c97bdb"];
    for (let i = 0; i < 11; i++) {
      const x = -1.55 + i * 0.36 + (sy > 2.2 ? 0.14 : 0);
      if (sy > 2.2) {
        g.cyl(OPAQUE, x, sy + 0.03, -b.d / 2 + 0.22, 0.1, 0.3,
          { color: cols[i % cols.length] ?? "#e0654a" }, { color: "#39434c" }, 12);
        g.cyl(OPAQUE, x, sy + 0.33, -b.d / 2 + 0.22, 0.085, 0.06, { color: "#39434c" }, undefined, 12);
      } else {
        mug(b, x, sy + 0.03, -b.d / 2 + 0.22, cols[(i + 2) % cols.length] ?? "#f2c14e");
        g.cyl(OPAQUE, x, sy + 0.03, -b.d / 2 + 0.22, 0.075, 0.14,
          { color: cols[(i + 2) % cols.length] ?? "#f2c14e" }, { color: "#eef2f0" }, 12);
      }
    }
  }
  // the coffee counter itself
  {
    const cx = b.x(865), cz = b.z(69), sx = b.s(210), sz = b.s(50), top = 0.98;
    b.shadow(cx, cz, sx + 0.5, sz + 0.5);
    g.box(OPAQUE, cx, 0.46, cz, sx, 0.92, sz, { color: "#66717a" });
    for (let i = 0; i < 5; i++) {
      const x = cx - sx / 2 + (sx / 5) * (i + 0.5);
      g.box(OPAQUE, x, 0.46, cz + sz / 2 + 0.02, sx / 5 - 0.14, 0.7, 0.04, { color: "#525d66" });
      g.box(OPAQUE, x, 0.74, cz + sz / 2 + 0.055, 0.28, 0.04, 0.03,
        { color: "#62d7e8", emissive: 0.8, shade: false });
    }
    g.box(OPAQUE, cx, top - 0.04, cz, sx + 0.14, 0.08, sz + 0.14, {
      all: { color: "#9aa4a8" }, py: { color: "#e6ebec" },
    });
    // the machine, with its face on
    const mx = b.x(840);
    g.box(OPAQUE, mx, top + 0.42, cz - 0.08, 1.05, 0.84, 0.78, {
      all: { color: "#2b2f36" }, pz: { tex: "coffee", emissive: 0.55 },
    });
    b.glows.push({ p: [mx, top + 0.45, cz + 0.55], r: 0.7, color: "#f2c14e", strength: 0.4 });
    mug(b, mx + 0.75, top, cz + 0.35, "#f4ede1");
    mug(b, mx - 0.72, top, cz + 0.3, "#1f8a80");
    // toaster, toast up
    const tx = b.x(787);
    g.box(OPAQUE, tx, top + 0.14, cz - 0.1, 0.52, 0.28, 0.34, { color: "#b9c4c9" });
    g.box(OPAQUE, tx - 0.12, top + 0.36, cz - 0.1, 0.16, 0.2, 0.05, { color: "#e3bf92" });
    g.box(OPAQUE, tx + 0.12, top + 0.4, cz - 0.1, 0.16, 0.26, 0.05, { color: "#d9b183" });
    // fruit bowl and snack jars
    const fx = b.x(930);
    g.cyl(OPAQUE, fx, top, cz + 0.05, 0.3, 0.13, { color: "#3e6b8f" }, { color: "#2c4a63" }, 18, 0.36);
    for (const [ox, oz, col] of [[-0.15, 0, "#e0654a"], [0.02, -0.1, "#f2c14e"], [0.17, 0.06, "#7fae5a"], [0, 0.14, "#e8762e"]] as const) {
      g.cyl(OPAQUE, fx + ox, top + 0.1, cz + 0.05 + oz, 0.1, 0.16, { color: col }, { color: col }, 12, 0.07);
    }
    for (let i = 0; i < 3; i++) {
      g.cyl(OPAQUE, cx + 1.95 + i * 0.3, top, cz - 0.32, 0.11, 0.34,
        { color: ["#f2c14e", "#c97bdb", "#2fd4c4"][i] ?? "#f2c14e", emissive: 0.15 }, { color: "#39434c" }, 12);
    }
    // sink at the west end
    g.box(OPAQUE, cx - sx / 2 + 0.45, top + 0.015, cz + 0.05, 0.72, 0.05, 0.55, { color: "#8fa5ab" });
    g.box(OPAQUE, cx - sx / 2 + 0.45, top + 0.04, cz + 0.05, 0.6, 0.03, 0.43, { color: "#54666e" });
    g.tube(OPAQUE, [cx - sx / 2 + 0.45, top, cz - 0.32], [cx - sx / 2 + 0.45, top + 0.42, cz - 0.32], 0.028, { color: "#8b959c" }, 8);
    g.tube(OPAQUE, [cx - sx / 2 + 0.45, top + 0.42, cz - 0.32], [cx - sx / 2 + 0.45, top + 0.46, cz - 0.02], 0.028, { color: "#8b959c" }, 8);
    b.collide(cx, cz, sx, sz + 0.1, top + 0.7);
    for (const ox of [-1.7, 0, 1.7]) pendant(b, cx + ox, cz + 0.55, "#e8762e", 0.6);
  }
  // the fridge, magnets and all
  {
    const x = b.x(1022), z = b.z(72);
    b.shadow(x, z, 1.7, 1.7);
    g.box(OPAQUE, x, 1.08, z, 1.25, 2.16, 1.15, {
      all: { color: "#aeb9bf" }, pz: { tex: "fridge", emissive: 0.18 },
    });
    b.collide(x, z, 1.3, 1.2, 2.2);
  }
  // cafe table and stools on the green rug
  {
    const table = roundTable(b, 812, 208, 0.92);
    mug(b, table.x + 0.4, table.top, table.z - 0.15, "#1f8a80");
    mug(b, table.x - 0.3, table.top, table.z + 0.35, "#e0654a");
    potted(b, table.x, table.top, table.z, 0.9);
    papers(b, table.x - 0.45, table.top, table.z - 0.3, 0.5);
    for (const [wx, wy] of [[762, 208], [862, 208], [812, 166], [812, 252]] as const) {
      b.stool(b.x(wx), b.z(wy), "#c2543a");
    }
    pendant(b, table.x, table.z, "#f2c14e", 0.85);
  }
  sofa3d(b, 912, 196, 128);
  // drawing tablet on its stand
  {
    const x = b.x(784), z = b.z(128);
    b.shadow(x, z, 1.8, 1.0, 0.8);
    g.box(OPAQUE, x, 0.4, z, 0.16, 0.8, 0.16, { color: "#39434c" });
    g.box(OPAQUE, x, 0.04, z, 0.8, 0.07, 0.55, { color: "#2c353d" });
    g.box(OPAQUE, x, 1.32, z, 1.6, 1.05, 0.09, { color: "#23272e" }, 0.35);
    const dx = Math.sin(0.35), dz = Math.cos(0.35);
    const rx = Math.cos(0.35), rz = -Math.sin(0.35);
    const fx = x + dx * 0.06, fz = z + dz * 0.06;
    g.quad(OPAQUE, { tex: "art", emissive: 0.95, shade: false },
      [fx - rx * 0.74, 0.86, fz - rz * 0.74], [fx + rx * 0.74, 0.86, fz + rz * 0.74],
      [fx + rx * 0.74, 1.78, fz + rz * 0.74], [fx - rx * 0.74, 1.78, fz - rz * 0.74]);
    b.glows.push({ p: [fx + dx * 0.3, 1.32, fz + dz * 0.3], r: 0.9, color: "#4fc8dc", strength: 0.35 });
    b.collide(x, z, 1.5, 0.7, 1.9);
  }
  b.plant(b.x(766), b.z(272), 1.05);
  b.plant(b.w / 2 - 0.55, b.d / 2 - 0.55, 0.9);
  return b.finish([0, 1.05, -0.3], { yaw: -0.28, elevation: 0.4, radius: 5.6 });
}


function buildKontrolBelakang(context: InteriorContext): RoomScene {
  const b = beginRoom("kontrol-belakang", context, ["#2b3644", "#333f4e", "#1c242e"], ["KONTROL", "dinding monitor belakang"]);
  const g = b.geo;
  b.textures.set("floor", roomFloor(b, "carpet", "#33517c", 41, (c, m) => {
    paintCircuits(c, m, [
      [[1080, 250], [1130, 250], [1130, 272]],
      [[1210, 240], [1260, 240]],
      [[1080, 90], [1080, 180], [1100, 180]],
      [[1256, 80], [1256, 170]],
    ]);
    paintLed(c, m, 1155, 284, 1155, 266);
  }));
  addScreens(b, [
    ["data", "PANTAUAN", "#62d7e8", 7, "data"],
    ["chart", "SINYAL", "#f2c14e", 13, "chart"],
    ["grid", "KAMERA KANTOR", "#2fd4c4", 19, "grid"],
    ["status", "SISTEM", "#62d7e8", 23, "status"],
    ["audio", "SUARA", "#c97bdb", 29, "audio"],
  ]);
  b.textures.set("rack", rackTexture(31, "KONTROL"));
  b.shell("floor", "wall");
  roomLights(b, 2, 2, "#d8f4fb");

  b.panel("west", 1.9, 2.05, 1.9, 1.19, "grid");
  b.panel("east", 1.9, 2.05, 1.9, 1.19, "status");
  b.panel("west", -2.2, 2.75, 1.4, 0.7, "data");
  b.panel("east", -2.2, 2.75, 1.4, 0.7, "chart");
  b.glassWall("south", -b.w / 2, b.x(1116));
  b.glassWall("south", b.x(1194), b.w / 2);
  b.door("south", b.x(1155), b.s(70), "sign");

  videoWall(b, 1168, 238, 128, 198, 342, 2.55, ["grid", "data", "chart", "audio", "status"]);
  curvedConsole3d(b, 1168, 238, 58, 92, 202, 338, ["data", "grid", "chart", "status", "audio"]);
  for (const [cx, cy, rot] of [[1112, 232, -0.5], [1168, 244, 0], [1224, 232, 0.5]] as const) {
    b.chair(b.x(cx), b.z(cy), rot, "#23272e");
  }
  // equipment cabinets in the south corners, lights blinking
  for (const side of [-1, 1]) {
    const x = side * (b.w / 2 - 0.42), z = b.d / 2 - 0.75;
    b.shadow(x, z, 1.0, 1.4, 0.85);
    g.box(OPAQUE, x, 1.0, z, 0.72, 2.0, 1.15, {
      all: { color: "#232c36" },
      ...(side < 0 ? { px: { tex: "rack", emissive: 0.45 } } : { nx: { tex: "rack", emissive: 0.45 } }),
    });
    g.box(OPAQUE, x - side * 0.38, 1.92, z, 0.04, 0.06, 0.95,
      { color: "#7deaf5", emissive: 1, shade: false });
    for (let i = 0; i < 10; i++) {
      const y = 0.35 + i * 0.16;
      const fx = x - side * 0.375;
      b.leds.push({
        quad: [[fx, y, z - 0.3], [fx, y, z - 0.24], [fx, y + 0.05, z - 0.24], [fx, y + 0.05, z - 0.3]],
        color: i % 4 === 1 ? "#f2c14e" : "#5ce8a0", seed: i * 3 + (side > 0 ? 17 : 0),
      });
    }
    b.collide(x, z, 0.78, 1.2, 2.05);
  }
  return b.finish([0, 1.18, -0.55], { yaw: 0.18, elevation: 0.36, radius: 4.9 });
}

function buildStudio(context: InteriorContext): RoomScene {
  const b = beginRoom("studio", context, ["#3d2c5c", "#463468", "#281c40"], ["STUDIO", "mikrofon · tablet · neon"]);
  const g = b.geo;
  b.textures.set("floor", roomFloor(b, "carpet", "#68479c", 47, (c, m) => {
    c.strokeStyle = "rgba(255,210,240,0.4)";
    c.lineWidth = 4;
    c.strokeRect(m.X(1010), m.Y(466), m.S(220), m.S(220));
    for (let wy = 520; wy < 690; wy += 56) for (let wx = 1050; wx < 1240; wx += 56) {
      c.save();
      c.translate(m.X(wx), m.Y(wy));
      c.rotate(Math.PI / 4);
      c.fillStyle = "rgba(255,190,235,0.16)";
      const s = m.S(15);
      c.fillRect(-s / 2, -s / 2, s, s);
      c.restore();
    }
    paintLed(c, m, 1080, 452, 1080, 480);
  }));
  addScreens(b, [
    ["art", "VISUAL", "#f2c14e", 7, "art"],
    ["audio", "REKAMAN", "#c97bdb", 13, "audio"],
    ["timeline", "SHORTS", "#2fd4c4", 19, "timeline"],
    ["data", "STUDIO", "#ff9ad5", 23, "data"],
  ]);
  b.textures.set("poster", artPosterTexture("BUAT YANG JELAS", "studio ungu", "#241a3e", "#ff9ad5", 3));
  b.textures.set("poster2", artPosterTexture("KOK BISA GINI?!", "tiga kata besar", "#175e6b", "#f2c14e", 9));
  b.textures.set("onair", canvasOf(512, 128, (c, w, h) => {
    fill(c, "#141a20", 0, 0, w, h, 22);
    c.strokeStyle = "#e0654a";
    c.lineWidth = 6;
    rr(c, 6, 6, w - 12, h - 12, 18);
    c.stroke();
    dot(c, "#ff6b4a", 72, h / 2, 20);
    text(c, "ON AIR", 122, h / 2 + 2, 58, "#ff8a6b");
  }));
  b.shell("floor", "wall");
  roomLights(b, 2, 2, "#f0dcff");

  // acoustic panels and neon, the studio's own weather
  const acoustic = (wall: Wall, from: number, to: number) => {
    const cols = ["#5a3f8a", "#4a3374", "#65479b", "#3d2c5c"];
    const n = Math.max(2, Math.floor(Math.abs(to - from) / 0.62));
    for (let i = 0; i < n; i++) {
      const at = from + ((to - from) / n) * (i + 0.5);
      for (let row = 0; row < 3; row++) {
        b.wallBar(wall, at, 0.75 + row * 0.72, 0.52, 0.62, cols[(i + row) % cols.length] ?? "#5a3f8a", 0.09);
      }
    }
  };
  acoustic("south", -0.4, b.w / 2 - 0.2);
  acoustic("north", 1.2, b.w / 2 - 0.2);
  for (const [wall, col] of [["west", "#ff9ad5"], ["east", "#62d7e8"], ["south", "#c97bdb"]] as const) {
    if (wall === "south") {
      g.box(OPAQUE, 0, 2.95, b.d / 2 - 0.09, b.w - 0.4, 0.05, 0.05, { color: col, emissive: 1, shade: false });
    } else {
      g.box(OPAQUE, wall === "west" ? -b.w / 2 + 0.09 : b.w / 2 - 0.09, 2.95, 0, 0.05, 0.05, b.d - 0.4,
        { color: col, emissive: 1, shade: false });
    }
  }
  b.glows.push({ p: [-b.w / 2 + 0.5, 2.6, 0], r: 1.6, color: "#c97bdb", strength: 0.35 });
  b.glows.push({ p: [b.w / 2 - 0.5, 2.6, 0.6], r: 1.6, color: "#4fc8dc", strength: 0.3 });

  // poster wall west, ON AIR over it
  b.panel("west", -1.55, 1.9, 1.25, 1.64, "poster", 0.15);
  b.panel("west", 0.05, 1.9, 1.25, 1.64, "poster2", 0.15);
  b.panel("west", -0.75, 2.95, 1.7, 0.43, "onair", 1);
  b.panel("west", 1.75, 2.0, 1.5, 0.94, "timeline");
  b.glassWall("north", -b.w / 2, b.x(1036));
  b.door("north", b.x(1080), b.s(80), "sign");

  // the green screen behind the microphone, lit and ready
  {
    const z = b.z(568);
    b.onWall("east", z, 1.62, 2.5, 2.75, { color: "#1e9e57", emissive: 0.34, shade: false }, 0.06);
    b.onWall("east", z, 1.62, 2.3, 2.55, { color: "#25b364", emissive: 0.4, shade: false }, 0.075);
    b.wallBar("east", z - 1.28, 1.62, 0.07, 2.85, "#1a2129");
    b.wallBar("east", z + 1.28, 1.62, 0.07, 2.85, "#1a2129");
    b.wallBar("east", z, 3.05, 2.65, 0.08, "#1a2129");
    b.glows.push({ p: [b.w / 2 - 0.55, 1.7, z], r: 1.4, color: "#3ec98a", strength: 0.3 });
  }
  // microphone, pop filter, camera and softboxes aimed at it
  {
    const x = b.x(1210), z = b.z(568);
    b.shadow(x, z, 1.0, 1.0, 0.8);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      g.tube(OPAQUE, [x + Math.sin(a) * 0.42, 0.02, z + Math.cos(a) * 0.42], [x, 0.42, z], 0.025, { color: "#161a24" }, 8);
    }
    g.tube(OPAQUE, [x, 0.1, z], [x, 1.62, z], 0.03, { color: "#161a24" }, 8);
    g.cyl(OPAQUE, x, 1.56, z, 0.11, 0.42, { color: "#2e3a4a" }, { color: "#39434c" }, 16, 0.09);
    for (let i = 0; i < 5; i++) {
      g.cyl(OPAQUE, x, 1.64 + i * 0.07, z, 0.115, 0.018, { color: "#8b959c" }, undefined, 16);
    }
    g.box(OPAQUE, x, 1.5, z, 0.2, 0.1, 0.2, { color: "#c97bdb", emissive: 0.5 });
    // pop filter on its gooseneck
    const fx = x - 0.42;
    g.tube(OPAQUE, [x, 1.35, z], [fx + 0.1, 1.5, z], 0.016, { color: "#161a24" }, 6);
    for (let i = 0; i < 18; i++) {
      const a0 = (i / 18) * Math.PI * 2, a1 = ((i + 1) / 18) * Math.PI * 2;
      g.tube(OPAQUE,
        [fx, 1.76 + Math.sin(a0) * 0.21, z + Math.cos(a0) * 0.21],
        [fx, 1.76 + Math.sin(a1) * 0.21, z + Math.cos(a1) * 0.21], 0.018, { color: "#161a24" }, 6);
    }
    g.quad(GLASS, { color: "#161a24", alpha: 0.42, shade: false },
      [fx, 1.58, z + 0.18], [fx, 1.58, z - 0.18], [fx, 1.94, z - 0.18], [fx, 1.94, z + 0.18]);
    b.collide(x, z, 0.55, 0.55, 2.05);

    const tripod = (tx: number, tz: number, h: number) => {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.3;
        g.tube(OPAQUE, [tx + Math.sin(a) * 0.45, 0.02, tz + Math.cos(a) * 0.45], [tx, h * 0.55, tz], 0.024, { color: "#1a2129" }, 8);
      }
      g.tube(OPAQUE, [tx, h * 0.4, tz], [tx, h, tz], 0.028, { color: "#1a2129" }, 8);
    };
    // camera facing the green screen
    const cx = x - 1.02;
    tripod(cx, z, 1.5);
    g.box(OPAQUE, cx, 1.66, z, 0.55, 0.32, 0.34, { color: "#1d252e" });
    g.tube(OPAQUE, [cx + 0.28, 1.66, z], [cx + 0.52, 1.66, z], 0.11, { color: "#141b23" }, 14);
    g.tube(OPAQUE, [cx + 0.52, 1.66, z], [cx + 0.56, 1.66, z], 0.085,
      { color: "#2b6a8a", emissive: 0.7, shade: false }, 14);
    g.quad(OPAQUE, { tex: "timeline", emissive: 0.95, shade: false },
      [cx - 0.29, 1.78, z + 0.2], [cx - 0.29, 1.78, z - 0.2],
      [cx - 0.29, 2.02, z - 0.2], [cx - 0.29, 2.02, z + 0.2]);
    b.leds.push({
      quad: [[cx + 0.2, 1.86, z + 0.18], [cx + 0.28, 1.86, z + 0.18],
        [cx + 0.28, 1.93, z + 0.18], [cx + 0.2, 1.93, z + 0.18]],
      color: "#ff6b4a", seed: 5,
    });
    b.collide(cx, z, 0.7, 0.7, 2.05);
    // studio lights on a ceiling rail over the microphone
    g.box(OPAQUE, x - 0.55, WALL_H - 0.18, z, 0.09, 0.09, 2.6, { color: "#1a2129" });
    for (const side of [-1, 1]) {
      const sz = z + side * 0.95;
      g.tube(OPAQUE, [x - 0.55, WALL_H - 0.2, sz], [x - 0.55, WALL_H - 0.52, sz], 0.024, { color: "#1a2129" }, 8);
      g.box(OPAQUE, x - 0.55, WALL_H - 0.72, sz, 0.16, 0.5, 0.62, { color: "#1a2129" }, side * 0.45);
      g.box(OPAQUE, x - 0.45, WALL_H - 0.72, sz - side * 0.05, 0.06, 0.42, 0.52,
        { color: "#fff1d8", emissive: 1, shade: false }, side * 0.45);
      b.glows.push({ p: [x - 0.2, WALL_H - 0.85, sz], r: 0.95, color: "#ffe3b0", strength: 0.55 });
    }
  }

  // drawing tablet desks along the north
  const tabletDesk = (wx: number, wy: number, tex: string) => {
    const cx = b.x(wx + 33), cz = b.z(wy + 21), top = 0.8;
    b.shadow(cx, cz, 2.1, 1.5);
    for (const ox of [-0.78, 0.78]) g.box(OPAQUE, cx + ox, 0.4, cz, 0.14, 0.8, 0.9, { color: "#39434c" });
    g.box(OPAQUE, cx, top - 0.04, cz, 1.85, 0.08, 1.15, { all: { color: "#b49a7c" }, py: { color: "#d9c5a8" } });
    // the tablet, tilted up like an easel
    g.quad(OPAQUE, { color: "#23272e" },
      [cx - 0.72, top + 0.06, cz + 0.18], [cx + 0.72, top + 0.06, cz + 0.18],
      [cx + 0.72, top + 0.92, cz - 0.34], [cx - 0.72, top + 0.92, cz - 0.34]);
    g.quad(OPAQUE, { tex, emissive: 0.95, shade: false },
      [cx - 0.66, top + 0.1, cz + 0.2], [cx + 0.66, top + 0.1, cz + 0.2],
      [cx + 0.66, top + 0.88, cz - 0.31], [cx - 0.66, top + 0.88, cz - 0.31]);
    g.tube(OPAQUE, [cx + 0.45, top + 0.05, cz + 0.42], [cx + 0.72, top + 0.05, cz + 0.3], 0.018,
      { color: "#eef2f0" }, 6);
    mug(b, cx + 0.78, top, cz + 0.38, "#c97bdb");
    b.glows.push({ p: [cx, top + 0.6, cz + 0.35], r: 0.8, color: "#c97bdb", strength: 0.35 });
    b.collide(cx, cz, 1.85, 1.15, top + 0.95);
  };
  tabletDesk(1008, 488, "art");
  tabletDesk(1152, 488, "timeline");
  workstation(b, 1016, 600, { screen: "art", second: "data", tint: "#4f7d5a", plant: true });

  // bean bags in the middle
  for (const [wx, wy, col] of [[1052, 572, "#2a9d8f"], [1128, 566, "#f2c14e"]] as const) {
    const x = b.x(wx), z = b.z(wy);
    b.shadow(x, z, 1.5, 1.5);
    g.cyl(OPAQUE, x, 0, z, 0.62, 0.34, { color: col }, { color: col }, 20, 0.52);
    g.cyl(OPAQUE, x, 0.32, z - 0.08, 0.48, 0.24, { color: col }, { color: col }, 20, 0.34);
    g.cyl(OPAQUE, x, 0.5, z + 0.08, 0.3, 0.08, { color: "#3d2c5c" }, { color: "#3d2c5c" }, 16, 0.24);
    b.collide(x, z, 1.15, 1.15, 0.65);
  }

  // mixing console, speakers either side
  {
    const cx = b.x(1191), cz = b.z(639), top = 0.82;
    b.shadow(cx, cz, 3.0, 1.7);
    for (const ox of [-1.15, 1.15]) g.box(OPAQUE, cx + ox, 0.4, cz, 0.18, 0.8, 0.95, { color: "#23272e" });
    g.box(OPAQUE, cx, top - 0.05, cz, 2.7, 0.1, 1.25, { all: { color: "#2b313a" }, py: { color: "#3d454f" } });
    // the mixer, faders and all
    g.box(OPAQUE, cx + 0.15, top + 0.06, cz - 0.28, 1.65, 0.1, 0.58, { color: "#1c2027" });
    for (let i = 0; i < 9; i++) {
      const x = cx - 0.52 + i * 0.17;
      g.box(OPAQUE, x, top + 0.12, cz - 0.28, 0.025, 0.02, 0.42, { color: "#454b54" });
      g.box(OPAQUE, x, top + 0.14, cz - 0.44 + ((i * 29) % 30) / 100, 0.09, 0.045, 0.06,
        { color: i % 3 ? "#f2c14e" : "#e0654a", emissive: 0.5 });
      g.cyl(OPAQUE, x, top + 0.11, cz - 0.02, 0.035, 0.04, { color: "#62d7e8", emissive: 0.7 }, undefined, 10);
    }
    b.monitor(cx - 0.35, top, cz + 0.34, Math.PI, "audio", 1.05);
    b.monitor(cx + 0.72, top, cz + 0.32, Math.PI + 0.4, "timeline", 0.78);
    for (const side of [-1, 1]) {
      const sx = cx + side * 1.18;
      g.box(OPAQUE, sx, top + 0.42, cz + 0.3, 0.42, 0.84, 0.4, { color: "#161a24" });
      g.tube(OPAQUE, [sx, top + 0.3, cz + 0.12], [sx, top + 0.3, cz + 0.06], 0.15, { color: "#2e3a4a" }, 18);
      g.tube(OPAQUE, [sx, top + 0.3, cz + 0.07], [sx, top + 0.3, cz + 0.04], 0.07, { color: "#46525c" }, 14);
      g.tube(OPAQUE, [sx, top + 0.68, cz + 0.12], [sx, top + 0.68, cz + 0.06], 0.075,
        { color: "#f2c14e", emissive: 0.6 }, 14);
    }
    mug(b, cx - 1.05, top, cz - 0.4, "#c97bdb");
    b.chair(b.x(1191), b.z(600), Math.PI, "#23272e");
    b.collide(cx, cz, 2.7, 1.25, top + 0.9);
  }
  b.plant(b.x(1024), b.z(688), 0.95);
  return b.finish([0.35, 1.1, -0.15], { yaw: -0.62, elevation: 0.4, radius: 5.4 });
}

function buildKontrolBesar(context: InteriorContext): RoomScene {
  const b = beginRoom("kontrol-besar", context, ["#2b3644", "#333f4e", "#1c242e"], ["RUANG KONTROL", "video wall"]);
  const g = b.geo;
  b.textures.set("floor", roomFloor(b, "carpet", "#2f4d7a", 53, (c, m) => {
    paintCircuits(c, m, [
      [[1280, 580], [1390, 580], [1390, 660]],
      [[1460, 570], [1540, 570]],
      [[1280, 690], [1440, 690]],
      [[1520, 430], [1520, 520], [1480, 520]],
    ]);
    paintLed(c, m, 1270, 690, 1270, 610);
  }));
  addScreens(b, [
    ["grid", "KAMERA KANTOR", "#2fd4c4", 7, "grid"],
    ["data", "PANTAUAN", "#62d7e8", 13, "data"],
    ["chart", "DATA", "#f2c14e", 19, "chart"],
    ["timeline", "TIMELINE", "#e0654a", 23, "timeline"],
    ["audio", "SUARA", "#c97bdb", 29, "audio"],
    ["status", "SEMUA LAYAR", "#5ce8a0", 31, "status"],
  ]);
  b.textures.set("rack", rackTexture(37, "KONTROL"));
  b.shell("floor", "wall");
  roomLights(b, 3, 3, "#d8f4fb");

  b.window("east", 1.6, 2.4, 2.2, 1.4);
  b.panel("east", -1.4, 2.1, 1.9, 1.19, "status");
  b.panel("south", 2.6, 2.15, 2.0, 1.25, "grid");
  b.glassWall("west", -b.d / 2, b.d / 2);
  b.glassWall("south", -b.w / 2, 1.35);
  b.glassWall("north", -b.w / 2, b.x(1476));
  b.door("north", b.x(1524), b.s(80), "sign");

  videoWall(b, 1380, 570, 152, 198, 342, 2.7, ["grid", "chart", "data", "timeline", "audio", "status"]);
  curvedConsole3d(b, 1380, 570, 70, 108, 202, 338, ["timeline", "grid", "data", "chart", "audio"]);
  for (const [cx, cy, rot] of [[1312, 560, -0.55], [1380, 576, 0], [1448, 560, 0.55]] as const) {
    b.chair(b.x(cx), b.z(cy), rot, "#23272e");
  }
  workstation(b, 1280, 616, { screen: "timeline", second: "grid", tint: "#e0654a" });

  // equipment bench south-east, hologram turning over it
  {
    const cx = b.x(1508), cz = b.z(646), top = 0.92;
    b.shadow(cx, cz, 2.3, 1.4);
    g.box(OPAQUE, cx, 0.44, cz, 1.95, 0.88, 0.95, { color: "#39434c" });
    g.box(OPAQUE, cx, top - 0.04, cz, 2.05, 0.08, 1.05, { all: { color: "#54636f" }, py: { color: "#7d8b96" } });
    b.monitor(cx - 0.55, top, cz + 0.18, Math.PI - 0.3, "status", 0.82);
    b.keyboard(cx - 0.5, top, cz - 0.22, Math.PI - 0.3);
    papers(b, cx + 0.65, top, cz - 0.25, 0.2);
    g.box(OPAQUE, cx + 0.72, top + 0.13, cz + 0.28, 0.55, 0.26, 0.42, {
      all: { color: "#232c36" }, nz: { tex: "rack", emissive: 0.5 },
    });
    g.cyl(OPAQUE, cx + 0.05, top, cz + 0.3, 0.16, 0.07, { color: "#232b34" },
      { color: "#2fd4c4", emissive: 0.9 }, 18);
    b.holo = { x: cx + 0.05, y: top + 0.62, z: cz + 0.3, r: 0.34, color: "#62d7e8" };
    b.glows.push({ p: [cx + 0.05, top + 0.55, cz + 0.3], r: 0.8, color: "#62d7e8", strength: 0.45 });
    b.collide(cx, cz, 2.0, 1.0, top + 0.6);
    b.stool(cx - 0.4, cz - 0.95, "#2fd4c4");
  }
  // rack cabinets flanking the south glass
  for (const x of [-3.35, 3.35]) {
    const z = b.d / 2 - 0.42;
    if (x < 0) continue; // the workstation has the south-west
    b.shadow(x, z, 1.3, 1.0, 0.85);
    g.box(OPAQUE, x, 1.05, z, 1.05, 2.1, 0.7, {
      all: { color: "#232c36" }, nz: { tex: "rack", emissive: 0.45 },
    });
    b.collide(x, z, 1.1, 0.75, 2.15);
  }
  return b.finish([0, 1.18, -0.5], { yaw: 0.34, elevation: 0.38, radius: 6.0 });
}


function buildLounge(context: InteriorContext): RoomScene {
  const b = beginRoom("lounge", context, ["#3a4149", "#434c56", "#262d34"], ["MEETING & LOUNGE", "arcade · buku · sofa"]);
  const g = b.geo;
  b.textures.set("floor", roomFloor(b, "carpet", "#454f59", 59, (c, m) => {
    paintRug(c, m, 1096, 728, 272, 168, "#2e4a52", "rgba(125,234,245,0.45)");
    paintRug(c, m, 1380, 728, 176, 176, "#6b4a3a", "rgba(242,193,78,0.55)");
    paintLed(c, m, 1062, 808, 1090, 808);
  }));
  addScreens(b, [
    ["chart", "MINGGU INI", "#f2c14e", 7, "chart"],
    ["data", "LOUNGE", "#62d7e8", 13, "data"],
    ["timeline", "VIDEO", "#2fd4c4", 19, "timeline"],
  ]);
  b.textures.set("books", booksTexture());
  b.textures.set("arcade", arcadeTexture());
  b.textures.set("poster", artPosterTexture("ISTIRAHAT DULU", "kopi dulu sebentar", "#4a3374", "#f2c14e", 5));
  b.shell("floor", "wall");
  roomLights(b, 4, 2, "#ffe8c8");

  b.glassWall("north", -b.w / 2, b.x(1152));
  b.panel("north", b.x(1232), 2.05, 2.6, 1.62, "chart");
  b.glassWall("north", b.x(1312), b.w / 2);
  b.window("south", b.x(1232), 2.6, 2.25, 1.35);
  b.window("south", b.x(1460), 2.4, 2.25, 1.35);
  b.window("east", 0, 2.6);
  b.panel("south", b.x(1101), 2.75, 1.15, 0.72, "data");
  b.door("west", b.z(808), b.s(80), "sign");
  b.panel("west", -1.85, 2.0, 1.1, 1.44, "poster", 0.12);

  const table = bigTable(b, 1128, 764, 208, 84, "chart", "timeline");
  for (const cx of [1172, 1232, 1292]) {
    b.chair(b.x(cx), b.z(746), Math.PI, "#2c333a");
    b.chair(b.x(cx), b.z(876), 0, "#2c333a");
  }
  pendant(b, table.cx - 1.5, table.cz, "#1f8a80");
  pendant(b, table.cx + 1.5, table.cz, "#1f8a80");

  // the arcade cabinet, screen to whoever stands at it
  {
    const x = b.x(1101), z = b.z(888);
    b.shadow(x, z, 1.7, 1.5);
    g.box(OPAQUE, x, 1.02, z, 1.25, 2.04, 0.95, {
      all: { color: "#3c3a63" }, nz: { tex: "arcade", emissive: 0.72 },
    });
    g.box(OPAQUE, x, 0.92, z - 0.58, 1.15, 0.09, 0.34, { color: "#2c2a52" });
    b.glows.push({ p: [x, 1.35, z - 0.75], r: 1.0, color: "#c97bdb", strength: 0.5 });
    b.glows.push({ p: [x, 0.04, z - 0.8], r: 0.9, color: "#7a5fc0", strength: 0.45, flat: true });
    b.collide(x, z, 1.3, 1.1, 2.1);
  }
  // low bookshelf along the front, plant and boxes on top
  {
    const x = b.x(1280), z = b.z(905);
    b.shadow(x, z, 4.6, 1.0, 0.85);
    g.box(OPAQUE, x, 0.58, z, 4.3, 1.16, 0.62, {
      all: { color: "#6e4f30" }, nz: { tex: "books", uv: [0, 0, 2.4, 1] },
    });
    g.box(OPAQUE, x, 1.19, z, 4.38, 0.07, 0.7, { all: { color: "#54391f" }, py: { color: "#8a6a44" } });
    potted(b, x - 1.8, 1.23, z, 1.4);
    crate(b, x + 1.55, 1.23, z, 0.62, 0.44, 0.36, "#2a9d8f", 0.1);
    papers(b, x + 0.4, 1.23, z, 0.3);
    b.collide(x, z, 4.35, 0.7, 1.35);
  }
  armchair3d(b, 1404, 748, "#4da862");
  armchair3d(b, 1474, 748, "#8a5fc0");
  {
    const table2 = roundTable(b, 1460, 816, 0.68, "#5d8aab");
    mug(b, table2.x - 0.3, table2.top, table2.z - 0.1, "#f2c14e");
    papers(b, table2.x + 0.22, table2.top, table2.z + 0.18, 0.6);
    // a board game left mid-argument
    g.box(OPAQUE, table2.x + 0.05, table2.top + 0.03, table2.z - 0.28, 0.52, 0.05, 0.38, { color: "#263f52" }, 0.2);
    for (let i = 0; i < 8; i++) {
      g.cyl(OPAQUE, table2.x - 0.14 + (i % 4) * 0.12, table2.top + 0.055, table2.z - 0.36 + Math.floor(i / 4) * 0.16,
        0.035, 0.05, { color: i % 2 ? "#e0654a" : "#f2c14e" }, undefined, 10);
    }
  }
  sofa3d(b, 1384, 820, 136);
  // floor lamp by the sofa
  {
    const x = b.x(1372), z = b.z(884);
    g.cyl(OPAQUE, x, 0.02, z, 0.2, 0.05, { color: "#2c353d" }, { color: "#39434c" }, 16);
    g.tube(OPAQUE, [x, 0.05, z], [x, 1.72, z], 0.024, { color: "#39434c" }, 8);
    g.cyl(OPAQUE, x, 1.62, z, 0.3, 0.34, { color: "#f2d8a8", emissive: 0.55 },
      { color: "#ffe3b0", emissive: 0.8 }, 18, 0.22);
    b.glows.push({ p: [x, 1.78, z], r: 1.0, color: "#f2c14e", strength: 0.55 });
  }
  b.plant(b.x(1092), b.z(728), 1.1);
  b.plant(b.w / 2 - 0.6, -b.d / 2 + 0.6, 1.0);
  return b.finish([-0.8, 1.05, -0.1], { yaw: 1.08, elevation: 0.4, radius: 7.4 });
}

function buildRapat(context: InteriorContext): RoomScene {
  const b = beginRoom("rapat", context, ["#37424c", "#404b55", "#242d34"], ["RUANG RAPAT", "sembilan kursi · satu keputusan"]);
  const g = b.geo;
  b.textures.set("floor", roomFloor(b, "wood", "#c3a173", 61, (c, m) => {
    paintRug(c, m, 292, 964, 376, 184, "#256d6a");
    paintLed(c, m, 268, 1172, 692, 1172);
    paintLed(c, m, 692, 940, 692, 1172);
  }));
  addScreens(b, [
    ["present", "RAPAT TIM", "#2fd4c4", 7, "present"],
    ["chart", "MINGGU INI", "#f2c14e", 13, "chart"],
    ["data", "NOTULEN", "#62d7e8", 19, "data"],
  ]);
  b.textures.set("board", whiteboardTexture("KEPUTUSAN", "#2fd4c4", 29));
  b.textures.set("office", signTexture(context.officeName.toUpperCase(), "ruang rapat"));
  b.shell("floor", "wall");
  roomLights(b, 3, 2);

  // glass toward the HQ and down the west side, windows to the city
  b.glassWall("north", -b.w / 2, b.x(444));
  b.glassWall("north", b.x(524), b.w / 2);
  b.door("north", b.x(484), b.s(72), "sign");
  b.glassWall("west", -b.d / 2, 0.7);
  b.window("south", -2.6, 3.0);
  b.window("south", 1.2, 3.0);
  b.window("east", 0.2, 2.8);
  b.panel("east", -2.2, 2.1, 1.5, 0.94, "data");
  b.panel("south", 4.35, 2.1, 1.7, 1.06, "chart");

  // presentation screen and whiteboard on their stands, as outside
  const stand = (wx: number, w: number, h: number, tex: string, emissive: number) => {
    const x = b.x(wx), z = -b.d / 2 + 0.42;
    for (const ox of [-w / 2 + 0.25, w / 2 - 0.25]) {
      g.box(OPAQUE, x + ox, 0.45, z, 0.1, 0.9, 0.42, { color: "#2c353d" });
    }
    g.box(OPAQUE, x, 0.9 + h / 2, z, w + 0.1, h + 0.1, 0.09, { color: "#1b222a" });
    g.quad(OPAQUE, { tex, emissive, shade: false },
      [x - w / 2, 0.9, z + 0.06], [x + w / 2, 0.9, z + 0.06],
      [x + w / 2, 0.9 + h, z + 0.06], [x - w / 2, 0.9 + h, z + 0.06]);
    if (emissive > 0.5) b.glows.push({ p: [x, 0.9 + h / 2, z + 0.45], r: 1.5, color: "#4fc8dc", strength: 0.35 });
    b.collide(x, z, w, 0.5, 0.95 + h);
  };
  stand(332, 2.7, 1.55, "board", 0.08);
  stand(620, 3.1, 1.75, "present", 0.95);
  b.panel("north", b.x(484), 3.05, 1.9, 0.42, "office", 0.95);

  const table = bigTable(b, 344, 1008, 272, 96, "data", "chart");
  for (const cx of [384, 448, 512, 576]) b.chair(b.x(cx), b.z(986), Math.PI, "#1f4d4a");
  for (const cx of [416, 480, 544]) b.chair(b.x(cx), b.z(1132), 0, "#1f4d4a");
  b.chair(b.x(312), b.z(1056), -Math.PI / 2, "#1f4d4a");
  b.chair(b.x(652), b.z(1056), Math.PI / 2, "#7a3b2e");
  for (const ox of [-2.2, 0, 2.2]) pendant(b, table.cx + ox, table.cz, "#1f8a80", 0.66);

  // the coffee cart in the corner — no meeting survives without it
  {
    const x = b.x(299), z = b.z(1129), top = 0.92;
    b.shadow(x, z, 1.9, 1.2);
    g.box(OPAQUE, x, 0.52, z, 1.6, 0.62, 0.85, { color: "#46525c" });
    g.box(OPAQUE, x, top - 0.04, z, 1.72, 0.08, 0.97, { all: { color: "#b49a7c" }, py: { color: "#d9c5a8" } });
    g.box(OPAQUE, x, 0.24, z, 1.5, 0.06, 0.78, { color: "#39434c" });
    for (const [ox, oz] of [[-0.68, -0.36], [0.68, -0.36], [-0.68, 0.36], [0.68, 0.36]] as const) {
      g.cyl(OPAQUE, x + ox, 0.02, z + oz, 0.11, 0.07, { color: "#23272e" }, undefined, 12);
      g.tube(OPAQUE, [x + ox, 0.08, z + oz], [x + ox, 0.24, z + oz], 0.024, { color: "#8b959c" }, 8);
    }
    g.tube(OPAQUE, [x - 0.88, 0.65, z - 0.36], [x - 0.88, 0.98, z - 0.36], 0.024, { color: "#8b959c" }, 8);
    g.tube(OPAQUE, [x - 0.88, 0.65, z + 0.36], [x - 0.88, 0.98, z + 0.36], 0.024, { color: "#8b959c" }, 8);
    g.tube(OPAQUE, [x - 0.88, 0.98, z - 0.36], [x - 0.88, 0.98, z + 0.36], 0.024, { color: "#8b959c" }, 8);
    // urn, mugs, snacks
    g.cyl(OPAQUE, x - 0.42, top, z - 0.08, 0.24, 0.52, { color: "#2c353d" }, { color: "#46525c" }, 18);
    g.cyl(OPAQUE, x - 0.42, top + 0.52, z - 0.08, 0.1, 0.09, { color: "#39434c" }, undefined, 12);
    g.box(OPAQUE, x - 0.42, top + 0.16, z + 0.2, 0.12, 0.1, 0.1, { color: "#e0654a", emissive: 0.6 });
    mug(b, x + 0.18, top, z + 0.22, "#e0654a");
    mug(b, x + 0.42, top, z - 0.12, "#62d7e8");
    mug(b, x + 0.62, top, z + 0.24, "#f2c14e");
    g.cyl(OPAQUE, x + 0.28, top, z - 0.3, 0.2, 0.08, { color: "#e6ebec" }, { color: "#e6ebec" }, 16, 0.24);
    for (let i = 0; i < 5; i++) {
      g.cyl(OPAQUE, x + 0.16 + (i % 3) * 0.13, top + 0.07, z - 0.36 + Math.floor(i / 3) * 0.14,
        0.06, 0.07, { color: "#d9b183" }, { color: "#c9a86a" }, 10);
    }
    b.collide(x, z, 1.7, 0.95, 1.5);
  }
  b.plant(b.x(282), b.z(1164), 1.1);
  b.plant(b.x(684), b.z(1164), 1.1);
  return b.finish([0, 1.08, -0.2], { yaw: 0.38, elevation: 0.4, radius: 6.8 });
}

function buildMejaDepan(context: InteriorContext): RoomScene {
  const b = beginRoom("meja-depan", context, ["#3a454f", "#434f59", "#262f38"], ["MEJA DEPAN", "pintu masuk kantor"]);
  const g = b.geo;
  b.textures.set("floor", roomFloor(b, "tile", "#aeb6ba", 67, (c, m) => {
    paintLed(c, m, 440, 918, 700, 918);
    paintLed(c, m, 832, 918, 1048, 918);
    paintLed(c, m, 766, 862, 766, 800);
    // the entrance mat, words and all
    fill(c, "#26313a", m.X(692), m.Y(862), m.S(148), m.S(58), 8);
    c.strokeStyle = "#62d7e8";
    c.lineWidth = 4;
    rr(c, m.X(699), m.Y(869), m.S(134), m.S(44), 6);
    c.stroke();
    text(c, "SELAMAT DATANG", m.X(766), m.Y(892), m.S(17), "#c9f2f8", "center");
    paintRug(c, m, 448, 716, 340, 92, "#2e4a52", "rgba(125,234,245,0.4)");
  }));
  addScreens(b, [
    ["chart", "PEKERJAAN", "#f2c14e", 7, "chart"],
    ["data", "KANTOR · HARI INI", "#62d7e8", 13, "data"],
    ["timeline", "AKTIVITAS", "#2fd4c4", 19, "timeline"],
    ["status", "JADWAL", "#5ce8a0", 23, "status"],
  ]);
  b.textures.set("board", whiteboardTexture("JADWAL KANTOR", "#2fd4c4", 31));
  b.textures.set("poster", artPosterTexture("SELAMAT DATANG", context.officeName, "#175e6b", "#f2c14e", 5));
  b.textures.set("office", signTexture(context.officeName.toUpperCase(), "pintu masuk"));
  b.shell("floor", "wall");
  roomLights(b, 5, 2);

  // windows and the entrance south, glass to the atrium north
  b.window("south", b.x(520), 2.8, 2.15, 1.55);
  b.window("south", b.x(950), 2.6, 2.15, 1.55);
  b.door("south", b.x(766), b.s(92), "office");
  b.glassWall("north", -b.w / 2, b.x(696));
  b.glassWall("north", b.x(836), b.w / 2);
  b.door("north", b.x(766), b.s(128));
  b.door("east", b.z(808), b.s(80), "sign");
  b.panel("west", -0.6, 2.0, 2.4, 1.5, "board", 0.08);
  b.panel("west", 1.75, 2.0, 1.1, 1.44, "poster", 0.12);
  b.panel("north", b.x(520), 2.95, 1.8, 0.6, "status");
  b.panel("north", b.x(950), 2.95, 1.8, 0.6, "data");

  workstation(b, 464, 736, { screen: "chart", second: "data", tint: "#62d7e8", name: context.deskNames?.[5] });
  workstation(b, 640, 736, { screen: "data", tint: "#e0654a", name: context.deskNames?.[6] });
  workstation(b, 552, 840, { screen: "data", second: "chart", tint: "#1f8a80", name: context.deskNames?.[7] });
  workstation(b, 816, 816, { screen: "data", second: "status", tint: "#62d7e8" });

  // waiting bench and parcel shelf by the entrance
  {
    const x = b.x(880), z = b.d / 2 - 0.55;
    b.shadow(x, z, 2.4, 1.0, 0.85);
    g.box(OPAQUE, x, 0.46, z, 2.2, 0.16, 0.72, { color: "#1f8a80" });
    g.box(OPAQUE, x, 0.78, z + 0.3, 2.2, 0.62, 0.16, { color: "#1a756c" });
    for (const ox of [-0.95, 0.95]) g.box(OPAQUE, x + ox, 0.2, z, 0.1, 0.4, 0.6, { color: "#39434c" });
    g.box(OPAQUE, x - 0.6, 0.68, z + 0.12, 0.42, 0.42, 0.13, { color: "#f2c14e" }, 0.25);
    b.collide(x, z, 2.25, 0.8, 1.1);
  }
  {
    const x = b.x(980), z = -b.d / 2 + 0.4;
    for (const y of [0.3, 0.95, 1.6]) g.box(OPAQUE, x, y, z, 1.9, 0.07, 0.62, { color: "#525d66" });
    for (const ox of [-0.9, 0.9]) g.box(OPAQUE, x + ox, 0.95, z, 0.09, 1.9, 0.62, { color: "#39434c" });
    crate(b, x - 0.5, 0.34, z, 0.72, 0.5, 0.5, "#8a6a44", 0.06);
    crate(b, x + 0.42, 0.34, z, 0.6, 0.46, 0.42, "#2fd4c4", -0.08);
    crate(b, x - 0.35, 0.99, z, 0.62, 0.46, 0.44, "#9a7a50", -0.05);
    crate(b, x + 0.5, 1.64, z, 0.55, 0.42, 0.38, "#e8762e", 0.12);
    b.collide(x, z, 1.95, 0.7, 2.05);
  }
  // coat stand by the door
  {
    const x = b.x(672), z = b.d / 2 - 0.55;
    g.cyl(OPAQUE, x, 0.02, z, 0.24, 0.05, { color: "#2c353d" }, { color: "#39434c" }, 14);
    g.tube(OPAQUE, [x, 0.05, z], [x, 1.85, z], 0.03, { color: "#39434c" }, 8);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      g.tube(OPAQUE, [x, 1.72, z], [x + Math.sin(a) * 0.3, 1.86, z + Math.cos(a) * 0.3], 0.02, { color: "#39434c" }, 6);
    }
    g.box(OPAQUE, x + 0.26, 1.32, z + 0.08, 0.14, 0.78, 0.42, { color: "#2a9d8f" }, 0.2);
    g.box(OPAQUE, x - 0.24, 1.38, z - 0.06, 0.13, 0.66, 0.38, { color: "#e8762e" }, -0.15);
    g.cyl(OPAQUE, x + 0.05, 1.86, z - 0.28, 0.17, 0.07, { color: "#263f52" }, { color: "#263f52" }, 14);
  }
  b.plant(b.x(448), b.z(900), 1.2);
  b.plant(b.x(1006), b.z(892), 1.1);
  b.plant(b.x(700), b.z(892), 0.9);
  b.plant(b.x(832), b.z(892), 0.9);
  return b.finish([-0.8, 1.05, -0.1], { yaw: 1.1, elevation: 0.42, radius: 8.2 });
}

function buildAtrium(context: InteriorContext): RoomScene {
  const b = beginRoom("atrium", context, ["#37424c", "#404b55", "#242d34"], ["ATRIUM", "resepsionis · tangki cyan"]);
  const g = b.geo;
  b.textures.set("floor", roomFloor(b, "tile", "#aeb6ba", 71, (c, m) => {
    // the reflecting pool under the cyan tanks
    fill(c, "#256d96", m.X(466), m.Y(330), m.S(168), m.S(88), 10);
    fill(c, "#2f88b5", m.X(473), m.Y(337), m.S(154), m.S(74), 8);
    c.fillStyle = "rgba(160,235,250,0.6)";
    for (let i = 0; i < 42; i++) {
      c.fillRect(m.X(480 + ((i * 37) % 140)), m.Y(344 + ((i * 23) % 60)), m.S(11), 3.4);
    }
    c.strokeStyle = "#33404a";
    c.lineWidth = 5;
    rr(c, m.X(466), m.Y(330), m.S(168), m.S(88), 10);
    c.stroke();
    paintLed(c, m, 424, 300, 984, 300);
    paintLed(c, m, 424, 696, 984, 696);
    paintLed(c, m, 984, 360, 984, 690);
    paintLed(c, m, 788, 696, 788, 540);
    paintRug(c, m, 436, 548, 320, 96, "#2e4a52", "rgba(125,234,245,0.4)");
    // a compass ring in the polished floor, where the wings meet
    c.strokeStyle = "rgba(47,140,165,0.65)";
    c.lineWidth = 5;
    c.beginPath(); c.arc(m.X(788), m.Y(610), m.S(52), 0, Math.PI * 2); c.stroke();
    c.lineWidth = 3;
    c.beginPath(); c.arc(m.X(788), m.Y(610), m.S(40), 0, Math.PI * 2); c.stroke();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      dot(c, "rgba(125,234,245,0.9)", m.X(788) + Math.cos(a) * m.S(46), m.Y(610) + Math.sin(a) * m.S(46), 5);
    }
  }));
  addScreens(b, [
    ["data", "KANTOR · HARI INI", "#62d7e8", 7, "data"],
    ["chart", "PEKERJAAN", "#f2c14e", 13, "chart"],
    ["status", "SEMUA RUANGAN", "#5ce8a0", 19, "status"],
    ["grid", "KAMERA", "#2fd4c4", 23, "grid"],
  ]);
  b.textures.set("notes", notesBoardTexture(context.notes));
  b.textures.set("office", signTexture(context.officeName.toUpperCase(), "resepsionis"));
  b.shell("floor", "wall");
  roomLights(b, 4, 3);

  // glass on every side, with the denah's real doors in it
  b.glassWall("north", -b.w / 2, b.x(536));
  b.glassWall("north", b.x(624), b.x(852));
  b.glassWall("north", b.x(940), b.w / 2);
  b.door("north", b.x(580), b.s(80));
  b.door("north", b.x(896), b.s(80));
  b.glassWall("west", -b.d / 2, b.z(412));
  b.glassWall("west", b.z(500), b.d / 2);
  b.door("west", b.z(456), b.s(80), "sign");
  b.glassWall("east", -b.d / 2, b.d / 2);
  b.glassWall("south", -b.w / 2, b.x(696));
  b.glassWall("south", b.x(836), b.w / 2);
  b.door("south", b.x(766), b.s(128));

  // the skylight: real siang-malam sky over the middle of the office
  {
    const cx = b.x(720), cz = b.z(470), sx = 6.4, sz = 3.6, y = WALL_H - 0.03;
    b.windows.push({
      corners: [
        [cx - sx / 2, y, cz + sz / 2], [cx + sx / 2, y, cz + sz / 2],
        [cx + sx / 2, y, cz - sz / 2], [cx - sx / 2, y, cz - sz / 2],
      ],
    });
    for (const oz of [-sz / 2, sz / 2]) g.box(OPAQUE, cx, y - 0.04, cz + oz, sx + 0.16, 0.09, 0.12, { color: "#232c36" });
    for (const ox of [-sx / 2, sx / 2]) g.box(OPAQUE, cx + ox, y - 0.04, cz, 0.12, 0.09, sz + 0.16, { color: "#232c36" });
    for (let i = 1; i < 5; i++) {
      g.box(OPAQUE, cx - sx / 2 + (sx / 5) * i, y - 0.035, cz, 0.07, 0.07, sz, { color: "#2c3944" });
    }
    g.box(OPAQUE, cx, y - 0.035, cz, sx, 0.07, 0.07, { color: "#2c3944" });
    b.glows.push({ p: [cx, y - 0.5, cz], r: 2.4, color: "#8fc8dc", strength: 0.16 });
  }

  // cyan tanks in their pool, benches around it
  specimenTank3d(b, 522, 378, 1.85, "#1593b5", 5, 0.5);
  specimenTank3d(b, 580, 384, 2.1, "#1287ad", 11, 0.54);
  {
    const z = b.z(448);
    for (const x of [b.x(505), b.x(600)]) {
      g.box(OPAQUE, x, 0.44, z, 1.7, 0.13, 0.55, { all: { color: "#8a6a44" }, py: { color: "#bd8f60" } });
      for (const ox of [-0.7, 0.7]) g.box(OPAQUE, x + ox, 0.2, z, 0.1, 0.4, 0.45, { color: "#39434c" });
      b.collide(x, z, 1.75, 0.6, 0.6);
    }
  }

  // curved reception with the office's real name, screen wall behind it
  {
    const cx = b.x(788), cz = b.z(408);
    arcPrism(b, cx, cz, b.s(50), b.s(82), 12, 168, 0, 1.02, "#46525c", "#2e3740");
    arcPrism(b, cx, cz, b.s(46), b.s(87), 12, 168, 1.02, 0.09, "#d7dee2", "#8b959c");
    for (let i = 0; i < 24; i++) {
      const d0 = ((12 + (156 * i) / 24) * Math.PI) / 180;
      const d1 = ((12 + (156 * (i + 1)) / 24) * Math.PI) / 180;
      const at = (a: number, y: number): V3 =>
        [cx + Math.cos(a) * (b.s(82) + 0.02), y, cz + Math.sin(a) * (b.s(82) + 0.02)];
      g.quad(OPAQUE, { color: "#7deaf5", emissive: 1, shade: false },
        at(d1, 0.82), at(d0, 0.82), at(d0, 0.88), at(d1, 0.88));
    }
    const fz = cz + b.s(82) + 0.04;
    g.quad(OPAQUE, { tex: "office", emissive: 0.9, shade: false },
      [cx - 1.05, 0.28, fz], [cx + 1.05, 0.28, fz], [cx + 1.05, 0.8, fz], [cx - 1.05, 0.8, fz]);
    b.monitor(b.x(766), 1.11, b.z(472), Math.PI, "data", 0.9);
    b.monitor(b.x(828), 1.11, b.z(464), Math.PI + 0.45, "status", 0.74);
    papers(b, b.x(800), 1.11, b.z(482), 0.2);
    potted(b, b.x(722), 1.11, b.z(466), 1.1);
    mug(b, b.x(756), 1.11, b.z(486), "#62d7e8");
    for (const aDeg of [35, 65, 90, 115, 145]) {
      const a = (aDeg * Math.PI) / 180;
      b.collide(cx + Math.cos(a) * b.s(66), cz + Math.sin(a) * b.s(66), 1.0, 1.0, 1.5);
    }
    b.glows.push({ p: [cx, 0.7, fz + 0.4], r: 1.3, color: "#4fc8dc", strength: 0.35 });

    const wz = b.z(389);
    g.box(OPAQUE, cx, 1.35, wz, b.s(152), 2.7, 0.28, { color: "#232b33" });
    g.box(OPAQUE, cx, 2.78, wz, b.s(156), 0.14, 0.38, { color: "#46525c" });
    for (const [ox, tex] of [[-0.98, "data"], [0.98, "chart"]] as const) {
      g.quad(OPAQUE, { tex, emissive: 0.95, shade: false },
        [cx + ox - 0.88, 0.72, wz + 0.16], [cx + ox + 0.88, 0.72, wz + 0.16],
        [cx + ox + 0.88, 2.28, wz + 0.16], [cx + ox - 0.88, 2.28, wz + 0.16]);
    }
    g.box(OPAQUE, cx, 0.42, wz + 0.16, b.s(152) - 0.2, 0.06, 0.04,
      { color: "#7deaf5", emissive: 1, shade: false });
    b.collide(cx, wz, b.s(152), 0.4, 2.85);
    b.glows.push({ p: [cx, 1.6, wz + 0.6], r: 1.8, color: "#4fc8dc", strength: 0.35 });
  }

  workstation(b, 448, 560, { screen: "data", tint: "#62d7e8", name: context.deskNames?.[3] });
  workstation(b, 600, 560, { screen: "chart", second: "grid", tint: "#f2c14e", name: context.deskNames?.[4] });

  // the notes board between the desk rows, real notes and all
  {
    const x = b.x(544), z = b.z(670);
    b.shadow(x, z, 5.2, 1.0);
    for (const ox of [-2.1, 2.1]) g.box(OPAQUE, x + ox, 0.35, z, 0.14, 0.7, 0.5, { color: "#5a4632" });
    g.box(OPAQUE, x, 1.55, z, 4.9, 2.0, 0.14, { color: "#2c353d" });
    g.quad(OPAQUE, { tex: "notes", emissive: 0.22, shade: false },
      [x - 2.36, 0.64, z + 0.085], [x + 2.36, 0.64, z + 0.085],
      [x + 2.36, 2.46, z + 0.085], [x - 2.36, 2.46, z + 0.085]);
    g.box(OPAQUE, x, 2.62, z, 5.0, 0.09, 0.2, { color: "#39434c" });
    g.box(OPAQUE, x, 2.7, z + 0.06, 4.7, 0.045, 0.045, { color: "#7deaf5", emissive: 1, shade: false });
    b.collide(x, z, 4.9, 0.35, 2.7);
  }

  // water dispenser, printer, info kiosk
  {
    const x = b.x(899), z = b.z(355);
    b.shadow(x, z, 1.0, 1.0, 0.85);
    g.box(OPAQUE, x, 0.55, z, 0.72, 1.1, 0.68, { color: "#d7dee2" });
    g.box(OPAQUE, x, 0.72, z + 0.36, 0.42, 0.42, 0.05, { color: "#2b2f36" });
    for (const [ox, col] of [[-0.12, "#3e6b8f"], [0.12, "#e0654a"]] as const) {
      g.cyl(OPAQUE, x + ox, 0.98, z + 0.38, 0.05, 0.06, { color: col, emissive: 0.5 }, undefined, 10);
    }
    g.cyl(GLASS, x, 1.1, z, 0.3, 0.68,
      { color: "#78b9dc", alpha: 0.72, emissive: 0.35, shade: false },
      { color: "#a9dcf0", alpha: 0.8, emissive: 0.4, shade: false }, 18, 0.24);
    g.cyl(OPAQUE, x, 1.78, z, 0.12, 0.12, { color: "#3e6b8f" }, undefined, 12);
    b.collide(x, z, 0.78, 0.74, 1.95);
  }
  {
    const x = b.x(929), z = b.z(583);
    b.shadow(x, z, 1.9, 1.4);
    g.box(OPAQUE, x, 0.28, z, 1.35, 0.56, 0.95, { color: "#5d6e68" });
    g.box(OPAQUE, x, 0.78, z, 1.55, 0.46, 1.1, { color: "#3a4048" });
    g.box(OPAQUE, x, 1.1, z - 0.05, 1.35, 0.2, 0.95, { color: "#d7dee2" });
    g.box(OPAQUE, x, 0.86, z + 0.57, 0.95, 0.09, 0.05, { color: "#1c2027" });
    g.box(OPAQUE, x, 0.8, z + 0.72, 0.72, 0.025, 0.42, { color: "#f7f3ea" });
    g.quad(OPAQUE, { tex: "status", emissive: 0.9, shade: false },
      [x + 0.32, 1.02, z + 0.56], [x + 0.72, 1.02, z + 0.56],
      [x + 0.72, 1.24, z + 0.56], [x + 0.32, 1.24, z + 0.56]);
    b.leds.push({
      quad: [[x - 0.6, 1.14, z + 0.56], [x - 0.5, 1.14, z + 0.56],
        [x - 0.5, 1.22, z + 0.56], [x - 0.6, 1.22, z + 0.56]],
      color: "#5ce8a0", seed: 9,
    });
    crate(b, x + 1.15, 0, z + 0.2, 0.62, 0.5, 0.55, "#9a7a50", 0.1);
    b.collide(x, z, 1.6, 1.15, 1.3);
  }
  {
    // a hologram over the compass ring, projected from the ceiling so
    // the walkway under it stays a walkway
    const x = b.x(788), z = b.z(610);
    g.tube(OPAQUE, [x, WALL_H, z], [x, WALL_H - 0.34, z], 0.03, { color: "#1a2129" }, 8);
    g.cyl(OPAQUE, x, WALL_H - 0.46, z, 0.2, 0.13, { color: "#232b34" },
      { color: "#2fd4c4", emissive: 0.9 }, 18, 0.14);
    b.holo = { x, y: 2.05, z, r: 0.52, color: "#62d7e8" };
    b.glows.push({ p: [x, 1.95, z], r: 1.15, color: "#62d7e8", strength: 0.5 });
    b.glows.push({ p: [x, 0.04, z], r: 1.25, color: "#2b8aa8", strength: 0.4, flat: true });
  }
  b.plant(b.x(688), b.z(420), 1.15);
  b.plant(b.x(892), b.z(430), 1.15);
  b.plant(b.x(462), b.z(478), 1.2);
  b.plant(b.x(952), b.z(690), 1.1);
  b.plant(b.x(462), b.z(690), 1.0);
  return b.finish([0.7, 1.12, -0.7], { yaw: 1.02, elevation: 0.42, radius: 8.8 });
}


// ---------------------------------------------------------- the rear wing
// The worship room, gym, pool and rooftop garden, at the same world
// coordinates as the isometric wing. The worship room is built from the
// owner's one chosen identity only — no symbol from another choice is
// ever in the scene — and the rooftop has no shell at all: a parapet,
// the city, and the office's own live siang-malam sky on every side.

/** A box from a denah rectangle: world x/y/w/h, then height in metres. */
function boxW(
  b: RoomBuilder, wx: number, wy: number, ww: number, wh: number,
  y0: number, h: number, mat: Mat | string,
) {
  b.geo.box(OPAQUE, b.x(wx + ww / 2), y0 + h / 2, b.z(wy + wh / 2),
    b.s(ww), h, b.s(wh), typeof mat === "string" ? { color: mat } : mat);
}

function collideW(b: RoomBuilder, wx: number, wy: number, ww: number, wh: number, top: number) {
  b.collide(b.x(wx + ww / 2), b.z(wy + wh / 2), b.s(ww), b.s(wh), top);
}

function candles3d(b: RoomBuilder, wx: number, wy: number, y: number, n = 3, col = "#f2e3c2") {
  for (let i = 0; i < n; i++) {
    const x = b.x(wx) + (i - (n - 1) / 2) * 0.17;
    const z = b.z(wy) + (i % 2 ? 0.05 : -0.04);
    const h = 0.2 + (i % 3) * 0.07;
    b.geo.cyl(OPAQUE, x, y, z, 0.035, h, { color: col }, { color: "#fff3d8" }, 10);
    b.geo.cyl(OPAQUE, x, y + h + 0.015, z, 0.02, 0.075,
      { color: "#ffcf7a", emissive: 1, shade: false },
      { color: "#fff0c0", emissive: 1, shade: false }, 8, 0.004);
  }
  b.glows.push({ p: [b.x(wx), y + 0.42, b.z(wy)], r: 0.62, color: "#f2c14e", strength: 0.5 });
}

function bookcase3d(
  b: RoomBuilder, wx: number, wy: number, ww: number, wh: number,
  face: "px" | "nx" | "pz" | "nz", col = "#6e4f30",
) {
  if (!b.textures.has("books")) b.textures.set("books", booksTexture());
  b.shadow(b.x(wx + ww / 2), b.z(wy + wh / 2), b.s(ww) + 0.35, b.s(wh) + 0.35, 0.8);
  b.geo.box(OPAQUE, b.x(wx + ww / 2), 0.95, b.z(wy + wh / 2), b.s(ww), 1.9, b.s(wh), {
    all: { color: col },
    [face]: { tex: "books", uv: [0, 0, Math.max(0.7, b.s(Math.max(ww, wh)) / 1.6), 2] },
  });
  boxW(b, wx - 2, wy - 2, ww + 4, wh + 4, 1.9, 0.07, "#54391f");
  collideW(b, wx, wy, ww, wh, 2);
}

/** The focal wall of the worship room, painted clean for one choice. */
function worshipFocalTexture(kind: WorshipKind) {
  return canvasOf(1024, 512, (c, w, h) => {
    const rnd = seeded(97);
    const dither = (n: number) => {
      for (let i = 0; i < n; i++) {
        c.fillStyle = rnd() > 0.5 ? "rgba(255,255,255,0.06)" : "rgba(20,14,8,0.08)";
        c.fillRect(rnd() * w, rnd() * h, 4, 4);
      }
    };
    const arch = (x: number, y: number, aw: number, ah: number, col: string) => {
      c.fillStyle = col;
      c.beginPath();
      c.moveTo(x, y + ah);
      c.lineTo(x, y + aw * 0.42);
      c.quadraticCurveTo(x, y, x + aw / 2, y);
      c.quadraticCurveTo(x + aw, y, x + aw, y + aw * 0.42);
      c.lineTo(x + aw, y + ah);
      c.closePath();
      c.fill();
    };
    if (kind === "masjid") {
      c.fillStyle = "#e6dcc4"; c.fillRect(0, 0, w, h);
      // teal geometric tilework either side of the mihrab
      for (const x0 of [0, w - 300]) {
        c.fillStyle = "#175e52"; c.fillRect(x0, 0, 300, h);
        for (let y = 24; y < h; y += 62) for (let x = x0 + 26; x < x0 + 300; x += 62) {
          c.strokeStyle = "rgba(227,192,122,0.8)"; c.lineWidth = 3;
          c.beginPath();
          c.moveTo(x, y - 19); c.lineTo(x + 19, y); c.lineTo(x, y + 19); c.lineTo(x - 19, y);
          c.closePath(); c.stroke();
          dot(c, "#e3c07a", x, y, 4.5);
          c.strokeStyle = "rgba(125,234,245,0.35)";
          c.strokeRect(x - 27, y - 27, 54, 54);
        }
      }
      c.fillStyle = "#c9a45c"; c.fillRect(0, 0, w, 14); c.fillRect(0, h - 18, w, 18);
      arch(w / 2 - 132, 38, 264, h - 38, "#c9a45c");
      arch(w / 2 - 116, 54, 232, h - 54, "#14524a");
      arch(w / 2 - 94, 82, 188, h - 82, "#1f6b58");
      // a hanging lamp painted into the niche, and quiet gold stars
      c.strokeStyle = "#e3c07a"; c.lineWidth = 3;
      c.beginPath(); c.moveTo(w / 2, 82); c.lineTo(w / 2, 150); c.stroke();
      dot(c, "rgba(255,227,176,0.35)", w / 2, 182, 42);
      dot(c, "#ffe3b0", w / 2, 182, 17);
      c.fillStyle = "#c9a45c"; c.fillRect(w / 2 - 22, 148, 44, 9);
      for (let i = 0; i < 26; i++) dot(c, "rgba(227,192,122,0.75)", w / 2 - 82 + rnd() * 164, 110 + rnd() * 330, 3);
    } else if (kind === "gereja") {
      c.fillStyle = "#d9cfc0"; c.fillRect(0, 0, w, h);
      c.fillStyle = "#b7a68e"; c.fillRect(0, h - 54, w, 54);
      for (let x = 0; x < w; x += 86) { c.fillStyle = "rgba(110,92,70,0.35)"; c.fillRect(x, 0, 3, h); }
      // two stained-glass windows, colour whatever the hour
      const cols = ["#3e6bcf", "#c2543a", "#f2c14e", "#2a9d8f", "#8a5fc0", "#e8762e"];
      for (const wx of [86, w - 86 - 196]) {
        arch(wx - 12, 30, 220, 402, "#5d4a36");
        c.save();
        c.beginPath();
        c.moveTo(wx, 432); c.lineTo(wx, 128);
        c.quadraticCurveTo(wx, 44, wx + 98, 44);
        c.quadraticCurveTo(wx + 196, 44, wx + 196, 128);
        c.lineTo(wx + 196, 432); c.closePath(); c.clip();
        for (let r = 0; r < 8; r++) for (let i = 0; i < 4; i++) {
          c.fillStyle = cols[(r * 3 + i * 2 + (wx > 400 ? 2 : 0)) % cols.length] as string;
          c.fillRect(wx + i * 49, 40 + r * 50, 49, 50);
          c.fillStyle = "rgba(255,255,255,0.20)";
          c.fillRect(wx + i * 49 + 5, 45 + r * 50, 16, 40);
        }
        dot(c, "#f2c14e", wx + 98, 150, 42);
        dot(c, "#c2543a", wx + 98, 150, 27);
        c.strokeStyle = "#33261a"; c.lineWidth = 5;
        for (let i = 0; i <= 4; i++) { c.beginPath(); c.moveTo(wx + i * 49, 36); c.lineTo(wx + i * 49, 436); c.stroke(); }
        for (let r = 0; r <= 8; r++) { c.beginPath(); c.moveTo(wx, 40 + r * 50); c.lineTo(wx + 196, 40 + r * 50); c.stroke(); }
        c.restore();
      }
      // a plain wooden cross over where the altar stands
      c.fillStyle = "rgba(255,236,190,0.5)";
      c.beginPath(); c.ellipse(w / 2, 190, 130, 170, 0, 0, Math.PI * 2); c.fill();
      fill(c, "#6e4f30", w / 2 - 15, 58, 30, 252, 5);
      fill(c, "#6e4f30", w / 2 - 78, 128, 156, 28, 5);
      fill(c, "rgba(255,225,180,0.35)", w / 2 - 15, 58, 8, 252);
    } else if (kind === "klenteng") {
      c.fillStyle = "#5d2430"; c.fillRect(0, 0, w, h);
      // gold lattice, red pillars, a roofline over the altar niche
      c.strokeStyle = "rgba(227,192,122,0.4)"; c.lineWidth = 3;
      for (let x = -h; x < w + h; x += 54) {
        c.beginPath(); c.moveTo(x, 0); c.lineTo(x + h, h); c.stroke();
        c.beginPath(); c.moveTo(x + h, 0); c.lineTo(x, h); c.stroke();
      }
      for (const x of [54, w - 94]) {
        fill(c, "#a8322a", x, 0, 40, h);
        fill(c, "#c9a45c", x - 7, 34, 54, 16);
        fill(c, "#c9a45c", x - 7, h - 54, 54, 16);
      }
      c.fillStyle = "#33261a";
      c.beginPath();
      c.moveTo(w / 2 - 250, 108);
      c.quadraticCurveTo(w / 2, 26, w / 2 + 250, 108);
      c.quadraticCurveTo(w / 2, 72, w / 2 - 250, 108);
      c.fill();
      c.strokeStyle = "#c9a45c"; c.lineWidth = 6;
      c.beginPath(); c.moveTo(w / 2 - 250, 108); c.quadraticCurveTo(w / 2, 26, w / 2 + 250, 108); c.stroke();
      fill(c, "#7a2e35", w / 2 - 170, 112, 340, h - 112);
      c.strokeStyle = "#e3c07a"; c.lineWidth = 7; c.strokeRect(w / 2 - 170, 112, 340, h - 112);
      fill(c, "#3d1620", w / 2 - 104, 148, 208, 252, 10);
      c.strokeStyle = "#c9a45c"; c.lineWidth = 5; rr(c, w / 2 - 104, 148, 208, 252, 10); c.stroke();
      // a gold medallion in the niche — no invented deity, no fake script
      dot(c, "#c9a45c", w / 2, 252, 72);
      dot(c, "#a8322a", w / 2, 252, 56);
      dot(c, "#e3c07a", w / 2, 252, 34);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        dot(c, "#e3c07a", w / 2 + Math.cos(a) * 64, 252 + Math.sin(a) * 64, 6);
      }
      fill(c, "#c9a45c", w / 2 - 70, 356, 140, 12, 5);
    } else if (kind === "pura") {
      c.fillStyle = "#9aa39c"; c.fillRect(0, 0, w, h);
      // a stone court wall under planting, poleng band along it
      for (let y = 120; y < h; y += 56) {
        for (let x = ((y / 56) % 2) * 60 - 60; x < w; x += 120) {
          c.fillStyle = (x + y) % 240 ? "#8d9296" : "#7d838a";
          c.fillRect(x + 3, y + 3, 114, 50);
          c.fillStyle = "rgba(255,255,255,0.14)"; c.fillRect(x + 3, y + 3, 114, 6);
        }
      }
      for (let i = 0; i < 64; i++) {
        c.fillStyle = i % 2 ? "#22282e" : "#eef0ea";
        c.fillRect(i * 16, 104, 16, 16);
      }
      for (let i = 0; i < 46; i++) {
        const x = rnd() * w, y = 12 + rnd() * 82;
        c.fillStyle = i % 2 ? "#3f6b42" : "#557f4e";
        c.beginPath(); c.ellipse(x, y, 34 + rnd() * 30, 18 + rnd() * 12, rnd() - 0.5, 0, Math.PI * 2); c.fill();
      }
      for (let i = 0; i < 22; i++) dot(c, i % 2 ? "#f4a9bc" : "#f7d95c", rnd() * w, 16 + rnd() * 76, 5);
    } else if (kind === "vihara") {
      c.fillStyle = "#6b4a35"; c.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 64) {
        c.fillStyle = (x / 64) % 2 ? "#75523c" : "#63452f";
        c.fillRect(x, 0, 64, h);
        c.fillStyle = "rgba(30,18,10,0.55)"; c.fillRect(x, 0, 3, h);
      }
      c.fillStyle = "#e0d2b8"; c.fillRect(w / 2 - 210, 26, 420, h - 26);
      c.strokeStyle = "#c9a45c"; c.lineWidth = 7; c.strokeRect(w / 2 - 210, 26, 420, h - 26);
      // the halo the statue sits in front of, rings of quiet gold
      for (const [r, col] of [[168, "#c9a45c"], [148, "#e8d9b8"], [126, "#d8b978"], [104, "#efe2c4"]] as const) {
        dot(c, col, w / 2, 218, r);
      }
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        dot(c, "#a8823f", w / 2 + Math.cos(a) * 158, 218 + Math.sin(a) * 158, 5);
      }
      for (const x of [92, w - 92]) {
        c.strokeStyle = "rgba(227,192,122,0.75)"; c.lineWidth = 4;
        c.beginPath(); c.ellipse(x, 220, 52, 150, 0, 0, Math.PI * 2); c.stroke();
        dot(c, "rgba(227,192,122,0.8)", x, 220, 8);
      }
    } else {
      c.fillStyle = "#d5ddd2"; c.fillRect(0, 0, w, h);
      // pale timber slats and one round, soft window — no symbol at all
      for (let x = 0; x < w; x += 42) {
        c.fillStyle = (x / 42) % 2 ? "#c7a173" : "#bd9668";
        c.fillRect(x, 0, 26, h);
        c.fillStyle = "rgba(255,240,215,0.35)"; c.fillRect(x, 0, 5, h);
      }
      dot(c, "#8a6a44", w / 2, 205, 142);
      dot(c, "#dcebe2", w / 2, 205, 128);
      const g = c.createLinearGradient(0, 77, 0, 333);
      g.addColorStop(0, "#bcd9e2"); g.addColorStop(0.62, "#e6efe0"); g.addColorStop(1, "#8fae8e");
      c.fillStyle = g;
      c.beginPath(); c.arc(w / 2, 205, 128, 0, Math.PI * 2); c.fill();
      c.save();
      c.beginPath(); c.arc(w / 2, 205, 128, 0, Math.PI * 2); c.clip();
      for (let i = 0; i < 18; i++) {
        c.fillStyle = i % 2 ? "rgba(63,107,66,0.85)" : "rgba(85,127,78,0.85)";
        c.beginPath();
        c.ellipse(w / 2 - 120 + rnd() * 240, 282 + rnd() * 52, 34 + rnd() * 26, 18, 0, 0, Math.PI * 2);
        c.fill();
      }
      c.restore();
      c.strokeStyle = "#8a6a44"; c.lineWidth = 7;
      c.beginPath(); c.moveTo(w / 2 - 128, 205); c.lineTo(w / 2 + 128, 205); c.stroke();
      c.beginPath(); c.moveTo(w / 2, 77); c.lineTo(w / 2, 333); c.stroke();
    }
    dither(500);
  });
}

/** The masjid's prayer board: the chosen city's real computed times. */
function prayerBoardTexture(cityId: string, now: Date) {
  const state = prayerState(cityId, now);
  return canvasOf(512, 640, (c, w, h) => {
    fill(c, "#10241f", 0, 0, w, h, 18);
    c.strokeStyle = "#c9a45c"; c.lineWidth = 6; rr(c, 8, 8, w - 16, h - 16, 15); c.stroke();
    text(c, "JADWAL SHOLAT", w / 2, 62, 38, "#e3c07a", "center");
    text(c, `${state.city.name} · ${state.city.zone}`, w / 2, 108, 27, "#a8d8c8", "center", 600);
    state.times.forEach((t, i) => {
      const y = 158 + i * 82;
      const isNext = t.name === state.next.name && t.minutes === state.next.minutes;
      const isCurrent = state.current?.name === t.name;
      if (isNext) fill(c, "rgba(227,192,122,0.20)", 34, y - 34, w - 68, 68, 12);
      if (isCurrent) dot(c, "#5ce8a0", 58, y, 9);
      text(c, t.name, 86, y, 34, isNext ? "#ffe3b0" : "#e6f2ec");
      text(c, formatMinutes(t.minutes), w - 58, y, 38, isNext ? "#e3c07a" : "#a8d8c8", "right");
      if (isNext) text(c, "BERIKUTNYA", 86, y + 27, 15, "#c9a45c", "left", 700);
    });
    text(c, "perhitungan astronomis pusat kota", w / 2, h - 34, 17, "#7fa898", "center", 600);
  });
}

function buildIbadah(context: InteriorContext): RoomScene {
  const kind = context.worship;
  const info = WORSHIP[kind];
  const walls: Record<WorshipKind, [string, string, string]> = {
    masjid: ["#cfc4a8", "#d9cfb6", "#175e52"],
    gereja: ["#c4b6a2", "#cfc2ae", "#6e5a44"],
    klenteng: ["#6e3a34", "#7a4038", "#3d1620"],
    pura: ["#9aa39c", "#a4aba4", "#5d6660"],
    vihara: ["#cbb99c", "#d5c5a8", "#6b4a35"],
    tenang: ["#bcc8ba", "#c6d0c2", "#6d7f72"],
  };
  const b = beginRoom("ibadah", context, walls[kind], [info.sign, "sayap belakang"]);
  const g = b.geo;
  const floorKind = kind === "masjid" ? "carpet" : kind === "klenteng" || kind === "pura" ? "tile" : "wood";
  const floorBase = {
    masjid: "#1f6b58", gereja: "#a8845c", klenteng: "#6e3a34",
    pura: "#8d9296", vihara: "#a8845c", tenang: "#b08d63",
  }[kind];
  b.textures.set("floor", roomFloor(b, floorKind, floorBase, 61, (c, m) => {
    if (kind === "masjid") {
      for (let row = 0; row < 5; row++) for (let i = 0; i < 7; i++) {
        const mx = 2167 + i * 38, my = 108 + row * 56;
        fill(c, row % 2 ? "#7a2e35" : "#8a3640", m.X(mx), m.Y(my), m.S(30), m.S(46), 5);
        c.strokeStyle = "#e3c07a"; c.lineWidth = 3;
        c.strokeRect(m.X(mx + 3), m.Y(my + 3), m.S(24), m.S(40));
        c.beginPath();
        c.moveTo(m.X(mx + 7), m.Y(my + 38));
        c.lineTo(m.X(mx + 7), m.Y(my + 16));
        c.quadraticCurveTo(m.X(mx + 15), m.Y(my + 4), m.X(mx + 23), m.Y(my + 16));
        c.lineTo(m.X(mx + 23), m.Y(my + 38));
        c.stroke();
      }
      c.fillStyle = "rgba(227,192,122,0.9)";
      c.fillRect(m.X(2104), m.Y(86), m.S(384), 4);
    } else if (kind === "gereja") {
      paintRug(c, m, 2272, 80, 48, 336, "#7a2e35", "rgba(227,192,122,0.7)");
      paintRug(c, m, 2216, 40, 160, 52, "#5d2430", "rgba(227,192,122,0.55)");
    } else if (kind === "klenteng") {
      paintRug(c, m, 2184, 92, 224, 264, "#8a2f28", "rgba(227,192,122,0.85)");
      c.strokeStyle = "#e3c07a"; c.lineWidth = 4;
      c.beginPath(); c.arc(m.X(2296), m.Y(238), m.S(30), 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.arc(m.X(2296), m.Y(238), m.S(20), 0, Math.PI * 2); c.stroke();
    } else if (kind === "pura") {
      paintRug(c, m, 2104, 176, 76, 240, "#4f7d4a", "rgba(220,255,210,0.3)");
      paintRug(c, m, 2412, 176, 76, 240, "#4f7d4a", "rgba(220,255,210,0.3)");
      c.strokeStyle = "rgba(240,240,230,0.85)"; c.lineWidth = 4;
      c.strokeRect(m.X(2224), m.Y(96), m.S(144), m.S(252));
      for (let i = 0; i < 18; i++) {
        c.fillStyle = i % 2 ? "#22282e" : "#eef0ea";
        c.fillRect(m.X(2224 + i * 8), m.Y(88), m.S(8), m.S(8));
      }
    } else if (kind === "vihara") {
      paintRug(c, m, 2180, 96, 232, 272, "#6b4a35", "rgba(227,192,122,0.6)");
    } else {
      paintRug(c, m, 2184, 108, 224, 248, "#7d9b8e", "rgba(230,255,240,0.55)");
      c.fillStyle = "rgba(238,244,238,0.45)";
      c.beginPath(); c.ellipse(m.X(2296), m.Y(232), m.S(52), m.S(42), 0, 0, Math.PI * 2); c.fill();
    }
  }));
  b.textures.set("focal", worshipFocalTexture(kind));
  b.shell("floor", "wall");
  // the focal wall whole, then glass to the corridor, gym and hall
  b.onWall("north", 0, WALL_H / 2, b.w, WALL_H, { tex: "focal", emissive: 0.14, shade: false }, 0.045);
  b.glassWall("west", -b.d / 2 + 0.4, b.d / 2);
  b.glassWall("east", -b.d / 2 + 0.4, b.d / 2);
  b.glassWall("south", -b.w / 2, b.x(2264));
  b.glassWall("south", b.x(2328), b.w / 2);
  b.door("south", b.x(2296), b.s(64), "sign");
  roomLights(b, 2, 2, "#ffe8c8");

  if (kind === "masjid") {
    b.textures.set("jadwal", prayerBoardTexture(context.prayerCity, context.now ?? new Date()));
    b.panel("north", b.x(2212), 1.78, 0.92, 1.15, "jadwal", 0.85);
    // mimbar: steps up to a small canopied seat, east of the mihrab
    for (let i = 0; i < 3; i++) boxW(b, 2350, 68 - i * 9, 34, 10, 0, 0.24 + i * 0.24, "#6e4f30");
    boxW(b, 2350, 38, 34, 16, 0, 1.35, "#7d5a36");
    boxW(b, 2346, 34, 42, 24, 2.02, 0.1, "#14524a");
    for (const [px, py] of [[2348, 36], [2382, 36], [2348, 50], [2382, 50]] as const) {
      boxW(b, px, py, 4, 4, 1.35, 0.67, "#c9a45c");
    }
    g.cyl(OPAQUE, b.x(2367), 2.12, b.z(46), 0.2, 0.24, { color: "#1f6b58" }, { color: "#c9a45c" }, 16, 0.03);
    collideW(b, 2346, 34, 42, 46, 2.2);
    // no wudu in here: it lives out in the corridor, west of the
    // door, so the prayer carpet stays dry
    bookcase3d(b, 2390, 72, 26, 84, "nx");
    pendant(b, b.x(2240), b.z(154), "#c9a45c", 0.62);
    pendant(b, b.x(2352), b.z(154), "#c9a45c", 0.62);
  } else if (kind === "gereja") {
    // altar with cloth, candles and an open book
    boxW(b, 2256, 50, 80, 28, 0, 0.92, "#6e4f30");
    boxW(b, 2250, 44, 92, 40, 0.92, 0.12, "#f2ead8");
    boxW(b, 2288, 82, 16, 3, 0.42, 0.5, "#7a2e35");
    candles3d(b, 2272, 62, 1.04, 2);
    candles3d(b, 2322, 62, 1.04, 2);
    papers(b, b.x(2296), 1.05, b.z(66), 0);
    collideW(b, 2250, 44, 92, 40, 1.15);
    for (const y of [116, 164, 212, 260]) for (const x of [2204, 2324]) {
      b.shadow(b.x(x + 32), b.z(y + 12), b.s(64) + 0.3, 0.9, 0.8);
      boxW(b, x, y + 16, 64, 8, 0.42, 0.62, "#6e4f30");
      boxW(b, x + 3, y + 4, 58, 16, 0.4, 0.09, "#8a6a44");
      boxW(b, x + 6, y + 6, 52, 12, 0.49, 0.07, "#7a2e35");
      boxW(b, x + 2, y + 4, 7, 20, 0, 0.78, "#5d4226");
      boxW(b, x + 55, y + 4, 7, 20, 0, 0.78, "#5d4226");
      collideW(b, x, y + 12, 64, 14, 1.1);
    }
    // piano in the north-east corner, keys to the room
    boxW(b, 2372, 44, 42, 60, 0.12, 1.18, "#2b2119");
    boxW(b, 2368, 60, 6, 34, 0.68, 0.07, "#f2ead8");
    for (let i = 0; i < 9; i++) boxW(b, 2367, 63 + i * 3.6, 4, 1.8, 0.75, 0.025, "#16110d");
    b.stool(b.x(2352), b.z(76), "#5d4226");
    collideW(b, 2372, 44, 42, 60, 1.4);
    pendant(b, b.x(2296), b.z(164), "#39434c", 0.58);
  } else if (kind === "klenteng") {
    boxW(b, 2236, 44, 120, 34, 0, 0.95, "#5d2430");
    boxW(b, 2230, 38, 132, 46, 0.95, 0.1, "#a8322a");
    boxW(b, 2230, 38, 132, 5, 1.05, 0.07, "#c9a45c");
    candles3d(b, 2260, 62, 1.05, 3, "#c93a30");
    candles3d(b, 2334, 62, 1.05, 3, "#c93a30");
    for (const [fx, col] of [[2286, "#e8762e"], [2308, "#f2c14e"]] as const) {
      g.cyl(OPAQUE, b.x(fx), 1.05, b.z(66), 0.17, 0.07, { color: "#c9a45c" }, { color: "#e3c07a" }, 16, 0.2);
      for (let i = 0; i < 5; i++) {
        g.cyl(OPAQUE, b.x(fx) + Math.sin(i * 2.5) * 0.09, 1.13 + (i === 4 ? 0.1 : 0),
          b.z(66) + Math.cos(i * 2.5) * 0.09, 0.065, 0.12, { color: col }, { color: col }, 10, 0.045);
      }
    }
    collideW(b, 2230, 38, 132, 46, 1.2);
    // the big incense burner, sticks in, in front of the altar
    g.cyl(OPAQUE, b.x(2296), 0, b.z(130), 0.34, 0.16, { color: "#5d4226" }, { color: "#6e4f30" }, 20);
    g.cyl(OPAQUE, b.x(2296), 0.16, b.z(130), 0.27, 0.5, { color: "#8a6a3a" }, { color: "#3d2a16" }, 22, 0.36);
    for (let i = 0; i < 9; i++) {
      const dx = (i - 4) * 0.045;
      g.tube(OPAQUE, [b.x(2296) + dx, 0.66, b.z(130) + (i % 3 - 1) * 0.06],
        [b.x(2296) + dx * 1.7, 1.28, b.z(130) + (i % 3 - 1) * 0.09], 0.008, { color: "#a8322a" }, 5);
      g.cyl(OPAQUE, b.x(2296) + dx * 1.7, 1.28, b.z(130) + (i % 3 - 1) * 0.09, 0.014, 0.035,
        { color: "#ff9a5c", emissive: 1, shade: false }, { color: "#ffcf7a", emissive: 1, shade: false }, 6);
    }
    b.glows.push({ p: [b.x(2296), 1.15, b.z(130)], r: 0.55, color: "#e8762e", strength: 0.4 });
    collideW(b, 2280, 114, 32, 32, 1);
    for (const x of [2182, 2374]) {
      boxW(b, x, 68, 36, 68, 0, 0.92, "#5d2430");
      boxW(b, x - 3, 65, 42, 74, 0.92, 0.09, "#a8322a");
      candles3d(b, x + 18, 92, 1.01, 2, "#c93a30");
      collideW(b, x, 68, 36, 68, 1.1);
    }
    // lampion overhead
    for (const [lx, ly] of [[2224, 154], [2296, 184], [2368, 154]] as const) {
      const x = b.x(lx), z = b.z(ly);
      g.tube(OPAQUE, [x, WALL_H, z], [x, 2.78, z], 0.012, { color: "#33261a" }, 6);
      g.cyl(OPAQUE, x, 2.34, z, 0.17, 0.13, { color: "#c93a30", emissive: 0.45 }, undefined, 18, 0.24);
      g.cyl(OPAQUE, x, 2.47, z, 0.24, 0.16, { color: "#d84438", emissive: 0.5 }, undefined, 18);
      g.cyl(OPAQUE, x, 2.63, z, 0.24, 0.13, { color: "#c93a30", emissive: 0.45 },
        { color: "#c9a45c" }, 18, 0.15);
      g.tube(OPAQUE, [x, 2.34, z], [x, 2.12, z], 0.018, { color: "#e3c07a", emissive: 0.5 }, 6);
      b.glows.push({ p: [x, 2.5, z], r: 0.85, color: "#e0654a", strength: 0.55 });
    }
  } else if (kind === "pura") {
    const shrine = (wx: number, wy: number, ww: number, tiers: number) => {
      boxW(b, wx + 4, wy + 8, ww - 8, 30, 0, 0.85, "#7d838a");
      boxW(b, wx + ww / 2 - 8, wy + 34, 16, 5, 0.18, 0.5, "#3d444a");
      // poleng cloth round the base
      for (let i = 0; i < 8; i++) {
        boxW(b, wx + 4 + ((ww - 8) / 8) * i, wy + 37, (ww - 8) / 8, 2, 0.52, 0.2,
          i % 2 ? "#22282e" : "#eef0ea");
      }
      let y = 0.85;
      for (let i = 0; i < tiers; i++) {
        const tw = ww - i * 13;
        // ijuk thatch: a dark, overhanging, tapered roof per tier
        const cx = b.x(wx + ww / 2), cz = b.z(wy + 22);
        g.cyl(OPAQUE, cx, y + 0.34, cz, b.s(tw) * 0.62, 0.3, { color: "#3a3128" },
          { color: "#4a3f32" }, 4, b.s(tw) * 0.34);
        boxW(b, wx + ww / 2 - tw * 0.3, wy + 22 - tw * 0.17, tw * 0.6, tw * 0.34, y, 0.36, "#6d737a");
        y += 0.62;
      }
      g.cyl(OPAQUE, b.x(wx + ww / 2), y, b.z(wy + 22), 0.05, 0.22,
        { color: "#c9a45c" }, { color: "#e3c07a" }, 8, 0.01);
      collideW(b, wx, wy + 6, ww, 36, 2.4);
    };
    shrine(2264, 34, 64, 3);
    shrine(2190, 42, 42, 2);
    shrine(2360, 42, 42, 2);
    boxW(b, 2268, 120, 56, 28, 0, 0.62, "#6e4f30");
    boxW(b, 2264, 117, 64, 34, 0.62, 0.07, "#e8dcc8");
    for (const [fx, col] of [[2282, "#f4a9bc"], [2300, "#f7d95c"], [2316, "#ffffff"]] as const) {
      g.cyl(OPAQUE, b.x(fx), 0.69, b.z(134), 0.13, 0.05, { color: "#c7a173" }, { color: "#e8dcc8" }, 12, 0.16);
      for (let i = 0; i < 6; i++) {
        g.cyl(OPAQUE, b.x(fx) + Math.sin(i * 2.4) * 0.08, 0.76, b.z(134) + Math.cos(i * 2.4) * 0.08,
          0.04, 0.06, { color: col }, { color: col }, 8, 0.02);
      }
    }
    collideW(b, 2264, 117, 64, 34, 0.85);
    // umbul-umbul either side of the court
    for (const [ux, col] of [[2204, "#f2c14e"], [2388, "#c93a30"]] as const) {
      const x = b.x(ux), z = b.z(224);
      g.tube(OPAQUE, [x, 0, z], [x, 2.9, z], 0.025, { color: "#8a6a44" }, 8);
      g.tube(OPAQUE, [x, 2.9, z], [x + 0.55, 3.08, z], 0.018, { color: "#8a6a44" }, 8);
      for (let i = 0; i < 6; i++) {
        const y = 3.02 - i * 0.3;
        const sway = Math.sin(i * 1.3) * 0.09;
        g.quad(OPAQUE, { color: i % 2 ? "#eef0ea" : col, shade: false },
          [x + 0.5 + sway, y - 0.3, z], [x + 0.68 + sway, y - 0.3, z],
          [x + 0.68 + sway * 0.5, y, z], [x + 0.5 + sway * 0.5, y, z]);
      }
    }
    b.plant(b.x(2196), b.z(184), 1.15);
    b.plant(b.x(2396), b.z(184), 1.15);
  } else if (kind === "vihara") {
    boxW(b, 2256, 38, 80, 38, 0, 0.48, "#6e4f30");
    boxW(b, 2264, 42, 64, 30, 0.48, 0.2, "#8a6a44");
    // a seated statue, simple and gold, in front of the halo
    const x = b.x(2296), z = b.z(60);
    g.cyl(OPAQUE, x, 0.68, z, 0.42, 0.18, { color: "#c9a45c" }, { color: "#d8b978" }, 22, 0.34);
    g.cyl(OPAQUE, x, 0.82, z, 0.3, 0.52, { color: "#d8b978" }, undefined, 20, 0.19);
    g.cyl(OPAQUE, x, 1.3, z, 0.2, 0.16, { color: "#d8b978" }, { color: "#e3c07a" }, 18, 0.13);
    g.cyl(OPAQUE, x, 1.46, z, 0.135, 0.24, { color: "#e3c07a" }, { color: "#e3c07a" }, 18, 0.105);
    g.cyl(OPAQUE, x, 1.7, z, 0.07, 0.1, { color: "#c9a45c" }, { color: "#c9a45c" }, 12, 0.03);
    for (const side of [-1, 1]) {
      g.tube(OPAQUE, [x + side * 0.19, 1.34, z], [x + side * 0.3, 0.98, z + 0.08], 0.065,
        { color: "#d8b978" }, 10);
      g.tube(OPAQUE, [x + side * 0.3, 0.98, z + 0.08], [x + side * 0.07, 0.88, z + 0.2], 0.055,
        { color: "#e3c07a" }, 10);
    }
    candles3d(b, 2268, 76, 0.48, 2);
    candles3d(b, 2326, 76, 0.48, 2);
    collideW(b, 2256, 38, 80, 38, 1.9);
    // incense table and the cushions from the denah
    boxW(b, 2276, 108, 40, 24, 0, 0.55, "#6e4f30");
    g.cyl(OPAQUE, b.x(2296), 0.55, b.z(120), 0.16, 0.14, { color: "#8a6a3a" }, { color: "#3d2a16" }, 18, 0.19);
    for (const dx of [-0.07, 0, 0.07]) {
      g.tube(OPAQUE, [b.x(2296) + dx, 0.69, b.z(120)], [b.x(2296) + dx * 1.8, 1.12, b.z(120)],
        0.008, { color: "#a8322a" }, 5);
    }
    collideW(b, 2276, 108, 40, 24, 0.8);
    for (let row = 0; row < 3; row++) for (let i = 0; i < 4; i++) {
      const cx = b.x(2236 + i * 40), cz = b.z(184 + row * 68);
      g.cyl(OPAQUE, cx, 0.015, cz, 0.34, 0.13, { color: "#8a3640" }, { color: "#a04450" }, 20, 0.29);
      g.cyl(OPAQUE, cx, 0.145, cz, 0.07, 0.025, { color: "#e3c07a" }, { color: "#e3c07a" }, 12);
    }
    // the bell on its frame, east side
    boxW(b, 2378, 56, 6, 6, 0, 1.7, "#6e4f30");
    boxW(b, 2406, 56, 6, 6, 0, 1.7, "#6e4f30");
    boxW(b, 2374, 54, 42, 10, 1.7, 0.12, "#5d4226");
    g.tube(OPAQUE, [b.x(2395), 1.7, b.z(59)], [b.x(2395), 1.48, b.z(59)], 0.018, { color: "#33261a" }, 6);
    g.cyl(OPAQUE, b.x(2395), 0.92, b.z(59), 0.24, 0.52, { color: "#8a6a3a" }, { color: "#c9a45c" }, 20, 0.15);
    collideW(b, 2374, 52, 42, 16, 1.9);
    bookcase3d(b, 2180, 56, 30, 72, "px");
    pendant(b, b.x(2296), b.z(174), "#8a6a44", 0.6);
  } else {
    // a small fountain, benches, shelves, plants — nothing else asking
    const x = b.x(2296), z = b.z(74);
    g.cyl(OPAQUE, x, 0, z, 0.72, 0.42, { color: "#8fa5ab" }, { color: "#d5e2e2" }, 26, 0.78);
    g.cyl(LIQUID, x, 0.36, z, 0.66, 0.035,
      { color: "#2596c4", alpha: 0.82, emissive: 0.25, shade: false },
      { color: "#4fc0dc", alpha: 0.82, emissive: 0.3, shade: false }, 26);
    g.cyl(OPAQUE, x, 0.4, z, 0.11, 0.62, { color: "#7d8a94" }, { color: "#9fb2b8" }, 14);
    g.cyl(OPAQUE, x, 1.0, z, 0.3, 0.09, { color: "#8fa5ab" }, { color: "#d5e2e2" }, 20, 0.34);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      g.tube(LIQUID, [x + Math.sin(a) * 0.08, 1.22, z + Math.cos(a) * 0.08],
        [x + Math.sin(a) * 0.52, 0.42, z + Math.cos(a) * 0.52], 0.012,
        { color: "#bfe6f2", alpha: 0.75, emissive: 0.45, shade: false }, 5);
    }
    b.collide(x, z, 1.55, 1.55, 1.25);
    for (const [wx, wy] of [[2216, 136], [2312, 136], [2264, 220]] as const) {
      boxW(b, wx + 4, wy + 4, 8, 14, 0, 0.4, "#5d4226");
      boxW(b, wx + 52, wy + 4, 8, 14, 0, 0.4, "#5d4226");
      boxW(b, wx, wy + 2, 64, 18, 0.4, 0.1, "#c7a173");
      boxW(b, wx + 8, wy + 4, 20, 14, 0.5, 0.09, "#7d9b8e");
      collideW(b, wx, wy + 2, 64, 18, 0.7);
    }
    bookcase3d(b, 2180, 52, 34, 88, "px", "#7d8a72");
    bookcase3d(b, 2378, 52, 34, 88, "nx", "#7d8a72");
    pendant(b, b.x(2240), b.z(174), "#7d9b8e", 0.62);
    pendant(b, b.x(2352), b.z(174), "#7d9b8e", 0.62);
  }
  b.plant(b.x(2144), b.z(380), 1);
  b.plant(b.x(2448), b.z(380), 1);
  return b.finish([0, 1.08, -0.35], { yaw: 0.38, elevation: 0.4, radius: 7.2 });
}

/** The gym's mirror wall: the room's own colours, smeared in glass. */
function mirrorTexture() {
  return canvasOf(1024, 384, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "#9fc4d2"); g.addColorStop(0.55, "#6d8a96"); g.addColorStop(1, "#46565f");
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    // reflected treadmills, orange zone and ceiling tubes, all soft
    for (const x of [120, 360, 640, 840]) {
      c.fillStyle = "rgba(28,36,44,0.55)";
      c.fillRect(x, 150, 130, 34);
      c.fillRect(x + 12, 184, 16, 130);
      c.fillRect(x + 102, 184, 16, 130);
      c.fillStyle = "rgba(98,215,232,0.75)";
      c.fillRect(x + 22, 160, 86, 14);
    }
    c.fillStyle = "rgba(232,118,46,0.4)"; c.fillRect(0, h - 42, w, 10);
    c.fillStyle = "rgba(190,245,255,0.85)"; c.fillRect(0, 26, w, 7);
    for (const [x, gw] of [[80, 70], [470, 46], [780, 84]] as const) {
      const s = c.createLinearGradient(x, 0, x + gw, 0);
      s.addColorStop(0, "rgba(255,255,255,0)");
      s.addColorStop(0.5, "rgba(255,255,255,0.42)");
      s.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = s;
      c.beginPath();
      c.moveTo(x + 60, 0); c.lineTo(x + gw + 60, 0); c.lineTo(x + gw, h); c.lineTo(x, h);
      c.closePath(); c.fill();
    }
    c.fillStyle = "#232c36";
    for (let i = 0; i <= 4; i++) c.fillRect((w / 4) * i - 4, 0, 8, h);
  });
}

function buildGym(context: InteriorContext): RoomScene {
  const b = beginRoom("gym", context, ["#39434c", "#424d57", "#232b34"], ["GYM", "seimbang sama kolam"]);
  const g = b.geo;
  b.textures.set("floor", roomFloor(b, "carpet", "#333b44", 67, (c, m) => {
    c.strokeStyle = "rgba(125,234,245,0.65)"; c.lineWidth = 5;
    c.strokeRect(m.X(1720), m.Y(504), m.S(144), m.S(112));
    c.strokeStyle = "rgba(232,118,46,0.85)";
    c.strokeRect(m.X(1768), m.Y(632), m.S(160), m.S(72));
    paintRug(c, m, 1684, 640, 34, 84, "#2a7a8a", "rgba(200,245,255,0.6)");
    paintRug(c, m, 1724, 640, 34, 84, "#c2543a", "rgba(255,220,200,0.6)");
    c.strokeStyle = "rgba(220,240,248,0.65)";
    c.strokeRect(m.X(1704), m.Y(748), m.S(272), m.S(104));
    c.beginPath(); c.arc(m.X(1840), m.Y(800), m.S(34), 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.moveTo(m.X(1840), m.Y(748)); c.lineTo(m.X(1840), m.Y(852)); c.stroke();
    paintLed(c, m, 1664, 864, 2016, 864);
  }));
  addScreens(b, [
    ["lari", "LARI · HARI INI", "#2fd4c4", 31, "chart"],
    ["jadwal", "GYM KANTOR", "#e8762e", 37, "status"],
  ]);
  b.textures.set("mirror", mirrorTexture());
  b.textures.set("poster", artPosterTexture("GABUT?", "kolam di sebelah, gym di sini", "#175e6b", "#f2c14e", 9));
  b.shell("floor", "wall");
  b.onWall("north", b.x(1792), 1.72, 4.3, 1.72, { tex: "mirror", emissive: 0.22, shade: false }, 0.05);
  b.wallBar("north", b.x(1792), 2.62, 4.42, 0.09, "#1d2731", 0.1);
  b.wallBar("north", b.x(1792), 0.82, 4.42, 0.09, "#1d2731", 0.1);
  b.panel("north", b.x(1928), 2.2, 1.35, 0.82, "lari");
  b.glassWall("west", -b.d / 2 + 0.4, b.d / 2);
  b.glassWall("east", -b.d / 2, b.z(656));
  b.glassWall("east", b.z(720), b.d / 2);
  b.door("east", b.z(688), b.s(64), "sign");
  b.window("south", b.x(1760), 2.6);
  b.window("south", b.x(1920), 2.6);
  b.panel("west", b.z(700), 1.9, 0.92, 1.25, "poster", 0.25);
  roomLights(b, 3, 3, "#e8fbff");

  const treadmill = (wx: number) => {
    boxW(b, wx + 4, 536, 44, 68, 0.03, 0.16, "#2c353d");
    boxW(b, wx + 11, 542, 30, 56, 0.19, 0.025, "#161c22");
    boxW(b, wx + 4, 536, 5, 68, 0.19, 0.05, "#62d7e8");
    boxW(b, wx + 43, 536, 5, 68, 0.19, 0.05, "#62d7e8");
    boxW(b, wx + 2, 520, 6, 6, 0, 1.28, "#39434c");
    boxW(b, wx + 44, 520, 6, 6, 0, 1.28, "#39434c");
    boxW(b, wx, 514, 52, 12, 1.2, 0.55, "#1d2731");
    const x = b.x(wx + 26), z = b.z(527);
    g.quad(OPAQUE, { tex: "lari", emissive: 0.95, shade: false },
      [x - 0.5, 1.3, z], [x + 0.5, 1.3, z], [x + 0.5, 1.68, z - 0.05], [x - 0.5, 1.68, z - 0.05]);
    for (const side of [wx + 3, wx + 49]) {
      g.tube(OPAQUE, [b.x(side), 1.14, b.z(524)], [b.x(side), 1.14, b.z(562)], 0.028, { color: "#46525c" }, 8);
    }
    b.glows.push({ p: [x, 1.45, z + 0.2], r: 0.6, color: "#4fc8dc", strength: 0.3 });
    collideW(b, wx, 514, 52, 92, 1.85);
  };
  treadmill(1732);
  treadmill(1796);
  for (const bx of [1888, 1940]) {
    const x = b.x(bx), z = b.z(562);
    g.cyl(OPAQUE, x, 0.03, z + 0.28, 0.3, 0.09, { color: "#232b34" }, { color: "#39434c" }, 20);
    g.tube(OPAQUE, [x, 0.12, z + 0.28], [x, 0.72, z + 0.12], 0.045, { color: "#46525c" }, 10);
    g.tube(OPAQUE, [x, 0.72, z + 0.12], [x, 1.02, z - 0.34], 0.04, { color: "#39434c" }, 10);
    g.box(OPAQUE, x, 0.98, z + 0.3, 0.34, 0.09, 0.42, { color: "#1d2731" });
    g.tube(OPAQUE, [x - 0.3, 1.16, z - 0.38], [x + 0.3, 1.16, z - 0.38], 0.028, { color: "#232b34" }, 8);
    g.box(OPAQUE, x, 1.34, z - 0.42, 0.46, 0.32, 0.06, { color: "#141b23" });
    g.quad(OPAQUE, { tex: "jadwal", emissive: 0.9, shade: false },
      [x - 0.2, 1.21, z - 0.38], [x + 0.2, 1.21, z - 0.38],
      [x + 0.2, 1.47, z - 0.38], [x - 0.2, 1.47, z - 0.38]);
    b.collide(x, z, 0.75, 1.25, 1.55);
  }
  // dumbbell rack down the east wall
  boxW(b, 1936, 600, 30, 104, 0, 0.14, "#232b34");
  for (const y of [0.42, 0.86]) boxW(b, 1934, 600, 32, 104, y, 0.07, "#39434c");
  for (const wy of [602, 698]) boxW(b, 1938, wy, 24, 6, 0, 1.02, "#2c353d");
  for (let row = 0; row < 2; row++) for (let i = 0; i < 5; i++) {
    const z = b.z(618 + i * 20), y = row ? 1.02 : 0.58, r = 0.1 + i * 0.018;
    g.tube(OPAQUE, [b.x(1942), y, z], [b.x(1960), y, z], 0.025, { color: "#8b959c" }, 8);
    for (const wx of [1944, 1958]) {
      g.tube(OPAQUE, [b.x(wx - 2), y, z], [b.x(wx + 2), y, z], r, { color: "#1a2129" }, 14);
    }
  }
  collideW(b, 1934, 600, 32, 104, 1.2);
  // bench press, bar loaded
  boxW(b, 1788, 658, 72, 20, 0.42, 0.13, "#7a2e35");
  boxW(b, 1796, 662, 8, 12, 0, 0.42, "#39434c");
  boxW(b, 1844, 662, 8, 12, 0, 0.42, "#39434c");
  boxW(b, 1784, 646, 6, 6, 0, 1.42, "#46525c");
  boxW(b, 1866, 646, 6, 6, 0, 1.42, "#46525c");
  g.tube(OPAQUE, [b.x(1772), 1.36, b.z(649)], [b.x(1884), 1.36, b.z(649)], 0.028, { color: "#aeb9c0" }, 10);
  for (const wx of [1778, 1786, 1864, 1872]) {
    g.tube(OPAQUE, [b.x(wx), 1.36, b.z(649)], [b.x(wx + 4), 1.36, b.z(649)],
      wx % 8 ? 0.3 : 0.24, { color: "#1a2129" }, 20);
  }
  collideW(b, 1776, 642, 104, 40, 1.6);
  // samsak on its chain
  {
    const x = b.x(1897), z = b.z(656);
    g.tube(OPAQUE, [x, WALL_H, z], [x, 2.28, z], 0.018, { color: "#39434c" }, 6);
    g.cyl(OPAQUE, x, 0.62, z, 0.27, 1.58, { color: "#a8322a" }, { color: "#7a2e35" }, 20, 0.24);
    g.cyl(OPAQUE, x, 1.28, z, 0.285, 0.16, { color: "#eef0ea" }, undefined, 20);
    g.cyl(OPAQUE, x, 2.08, z, 0.255, 0.12, { color: "#22282e" }, undefined, 20);
    b.collide(x, z, 0.62, 0.62, 2.3);
  }
  // lockers, towels, a plant that is doing its best
  boxW(b, 1712, 496, 18, 72, 0, 2.05, "#46525c");
  for (let i = 0; i < 4; i++) {
    boxW(b, 1729, 499 + i * 18, 3, 15, 0.08, 1.88, i % 2 ? "#525d66" : "#4a555f");
    boxW(b, 1731, 510 + i * 18, 2, 3, 1.02, 0.18, "#c9a45c");
  }
  collideW(b, 1712, 496, 20, 72, 2.15);
  pendant(b, b.x(1840), b.z(600), "#e8762e", 0.5);
  b.plant(b.x(1988), b.z(824), 0.95);
  b.plant(b.x(1692), b.z(824), 0.95);
  return b.finish([0.15, 1.08, -0.3], { yaw: -0.42, elevation: 0.4, radius: 7.2 });
}

function buildKolam(context: InteriorContext): RoomScene {
  const b = beginRoom("kolam-renang", context, ["#4a5a63", "#54646d", "#2c3a42"], ["KOLAM RENANG", "buat yang gabut"]);
  const g = b.geo;
  b.textures.set("floor", roomFloor(b, "tile", "#c9b8a0", 71, (c, m) => {
    // the pool floor shining up through the water that sits over it
    fill(c, "#e8e2d4", m.X(2132), m.Y(508), m.S(312), m.S(312), 14);
    fill(c, "#1d7fae", m.X(POOL_WATER_SOURCE.x), m.Y(POOL_WATER_SOURCE.y), m.S(POOL_WATER_SOURCE.w), m.S(POOL_WATER_SOURCE.h), 10);
    fill(c, "#2596c4", m.X(2154), m.Y(530), m.S(268), m.S(268), 8);
    c.strokeStyle = "rgba(220,250,255,0.38)"; c.lineWidth = 2.4;
    for (let gx = POOL_WATER_SOURCE.x; gx <= POOL_WATER_SOURCE.x + POOL_WATER_SOURCE.w; gx += 24) {
      c.beginPath(); c.moveTo(m.X(gx), m.Y(POOL_WATER_SOURCE.y)); c.lineTo(m.X(gx), m.Y(POOL_WATER_SOURCE.y + POOL_WATER_SOURCE.h)); c.stroke();
    }
    for (let gy = POOL_WATER_SOURCE.y; gy <= POOL_WATER_SOURCE.y + POOL_WATER_SOURCE.h; gy += 24) {
      c.beginPath(); c.moveTo(m.X(POOL_WATER_SOURCE.x), m.Y(gy)); c.lineTo(m.X(POOL_WATER_SOURCE.x + POOL_WATER_SOURCE.w), m.Y(gy)); c.stroke();
    }
    // no lane lines, no ropes: one open square of water
    paintLed(c, m, 2120, 500, 2248, 500);
    paintLed(c, m, 2344, 500, 2472, 500);
  }));
  b.textures.set("poster", artPosterTexture("YANG GABUT", "berenang dulu, kerja lagi nanti", "#1287ad", "#f2c14e", 13));
  b.shell("floor", "wall");
  // glass to the hall, city windows south and east
  b.glassWall("north", -b.w / 2, b.x(2264));
  b.glassWall("north", b.x(2328), b.w / 2);
  b.door("north", b.x(2296), b.s(64), "sign");
  b.glassWall("west", -b.d / 2, b.d / 2);
  b.window("south", b.x(2200), 3.0, 1.95, 1.9);
  b.window("south", b.x(2380), 3.0, 1.95, 1.9);
  b.window("east", b.z(664), 4.2, 1.95, 1.9);
  b.panel("west", b.z(664), 1.95, 1.15, 1.5, "poster", 0.25);
  roomLights(b, 3, 3, "#d8f4ff");

  // a low coping rim, then the water itself on the liquid pass.
  // Whoever is really swimming is painted as a swimmer — head and
  // shoulders, foam and ripples — never a standing sprite cut in half.
  boxW(b, 2132, 508, 312, 12, 0, 0.16, "#e8e2d4");
  boxW(b, 2132, 808, 312, 12, 0, 0.16, "#e8e2d4");
  boxW(b, 2132, 520, 12, 288, 0, 0.16, "#e8e2d4");
  boxW(b, 2432, 520, 12, 288, 0, 0.16, "#e8e2d4");
  boxW(b, 2132, 508, 312, 4, 0.16, 0.03, "#62d7e8");
  boxW(b, 2132, 816, 312, 4, 0.16, 0.03, "#62d7e8");
  g.floorQuad(LIQUID, { color: "#1d8fbc", alpha: 0.62, emissive: 0.3, shade: false },
    b.x(POOL_WATER_SOURCE.x + POOL_WATER_SOURCE.w / 2), 0.12, b.z(POOL_WATER_SOURCE.y + POOL_WATER_SOURCE.h / 2),
    b.s(POOL_WATER_SOURCE.w), b.s(POOL_WATER_SOURCE.h));
  g.floorQuad(LIQUID, { color: "#7fd4ec", alpha: 0.2, emissive: 0.45, shade: false },
    b.x(2288), 0.135, b.z(664), b.s(252), b.s(252));
  // west steps and the east ladder, where the denah lets people in
  for (let i = 0; i < 3; i++) {
    boxW(b, POOL_WATER_SOURCE.x + i * 13, 638, 13, 52, 0, 0.14 - i * 0.045, ["#bfe6f2", "#8fcfe6", "#5fb2d4"][i] as string);
  }
  for (const wy of [646, 682]) {
    g.tube(OPAQUE, [b.x(2444), 0.16, b.z(wy)], [b.x(2444), 0.72, b.z(wy)], 0.028, { color: "#aeb9c0" }, 8);
    g.tube(OPAQUE, [b.x(2444), 0.72, b.z(wy)], [b.x(2428), 0.72, b.z(wy)], 0.028, { color: "#aeb9c0" }, 8);
    g.tube(OPAQUE, [b.x(2428), 0.72, b.z(wy)], [b.x(2428), 0.02, b.z(wy)], 0.028, { color: "#aeb9c0" }, 8);
  }
  for (let i = 0; i < 3; i++) {
    g.tube(OPAQUE, [b.x(2428), 0.12 + i * 0.18, b.z(646)], [b.x(2428), 0.12 + i * 0.18, b.z(682)],
      0.024, { color: "#aeb9c0" }, 8);
  }
  // a beach ball, left where somebody left it
  {
    const x = b.x(2360), z = b.z(600);
    g.cyl(OPAQUE, x, 0.06, z, 0.2, 0.16, { color: "#e0654a" }, undefined, 18, 0.24);
    g.cyl(OPAQUE, x, 0.22, z, 0.24, 0.14, { color: "#f2f5f6" }, undefined, 18);
    g.cyl(OPAQUE, x, 0.36, z, 0.24, 0.14, { color: "#f2c14e" }, { color: "#2a9d8f" }, 18, 0.1);
  }
  b.glows.push({ p: [b.x(2288), 0.2, b.z(664)], r: 3.2, color: "#2b8aa8", strength: 0.34, flat: true });

  const lounger = (wx: number, wy: number, col: string) => {
    b.shadow(b.x(wx + 38), b.z(wy + 15), 2.2, 1, 0.8);
    boxW(b, wx, wy + 4, 52, 22, 0.24, 0.1, "#e8e2d4");
    boxW(b, wx + 4, wy + 7, 44, 16, 0.34, 0.08, col);
    // the raised back, a slab leaning east
    const z0 = b.z(wy + 4), z1 = b.z(wy + 26);
    g.quad(OPAQUE, { color: col },
      [b.x(wx + 52), 0.36, z1], [b.x(wx + 52), 0.36, z0],
      [b.x(wx + 76), 1.02, z0], [b.x(wx + 76), 1.02, z1]);
    g.quad(OPAQUE, { color: "#e8e2d4" },
      [b.x(wx + 54), 0.32, z0], [b.x(wx + 54), 0.32, z1],
      [b.x(wx + 78), 0.98, z1], [b.x(wx + 78), 0.98, z0]);
    for (const [lx, ly] of [[wx + 5, wy + 7], [wx + 44, wy + 7], [wx + 5, wy + 20], [wx + 44, wy + 20]] as const) {
      boxW(b, lx, ly, 5, 5, 0, 0.24, "#8b959c");
    }
    collideW(b, wx, wy + 4, 78, 22, 1.05);
  };
  lounger(2184, 822, "#2a9d8f");
  lounger(2312, 822, "#e8762e");
    const umbrella = (wx: number, wy: number, col: string) => {
    const x = b.x(wx), z = b.z(wy);
    g.cyl(OPAQUE, x, 0, z, 0.22, 0.08, { color: "#39434c" }, { color: "#46525c" }, 16);
    g.tube(OPAQUE, [x, 0.06, z], [x, 2.35, z], 0.03, { color: "#8a6a44" }, 8);
    for (let i = 0; i < 8; i++) {
      const a0 = (i / 8) * Math.PI * 2, a1 = ((i + 1) / 8) * Math.PI * 2;
      g.tri(OPAQUE, { color: i % 2 ? "#f2ead8" : col },
        [x, 2.62, z],
        [x + Math.sin(a0) * 1.05, 2.18, z + Math.cos(a0) * 1.05],
        [x + Math.sin(a1) * 1.05, 2.18, z + Math.cos(a1) * 1.05]);
    }
    b.collide(x, z, 0.4, 0.4, 2.6);
  };
  umbrella(2280, 852, "#e0654a");
  umbrella(2408, 852, "#2a9d8f");
  // lifeguard chair and its life ring, north-west
  for (const [lx, ly] of [[2112, 496], [2136, 496], [2112, 518], [2136, 518]] as const) {
    boxW(b, lx, ly, 6, 6, 0, 1.55, "#e8e2d4");
  }
  boxW(b, 2108, 492, 36, 32, 1.55, 0.12, "#c93a30");
  boxW(b, 2108, 492, 36, 8, 1.67, 0.68, "#c93a30");
  for (let i = 0; i < 4; i++) boxW(b, 2114, 522, 24, 5, 0.28 + i * 0.34, 0.07, "#d5cdb8");
  {
    const x = b.x(2150), z = b.z(510);
    let prev: V3 | null = null;
    for (let i = 0; i <= 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const p: V3 = [x, 1.25 + Math.sin(a) * 0.3, z + Math.cos(a) * 0.3];
      if (prev) {
        g.tube(OPAQUE, prev, p, 0.075,
          { color: Math.floor(i / 2.5) % 2 ? "#e0654a" : "#f2f5f6" }, 8);
      }
      prev = p;
    }
  }
  collideW(b, 2108, 492, 38, 34, 2.4);
  // towel shelf and the shower
  boxW(b, 2436, 818, 40, 34, 0, 1.45, "#7d8a94");
  {
    const cols = ["#62d7e8", "#f2c14e", "#f4a9bc", "#7dd8a8"];
    for (let r = 0; r < 3; r++) for (let i = 0; i < 3; i++) {
      boxW(b, 2440 + i * 12, 848, 10, 6, 0.18 + r * 0.44, 0.3, cols[(r + i) % cols.length] as string);
    }
  }
  collideW(b, 2436, 818, 40, 36, 1.55);
  g.tube(OPAQUE, [b.x(2128), 0, b.z(832)], [b.x(2128), 2.2, b.z(832)], 0.035, { color: "#8b959c" }, 10);
  g.tube(OPAQUE, [b.x(2128), 2.2, b.z(832)], [b.x(2154), 2.2, b.z(832)], 0.03, { color: "#8b959c" }, 8);
  g.cyl(OPAQUE, b.x(2156), 2.06, b.z(832), 0.16, 0.07, { color: "#aeb9c0" }, { color: "#8b959c" }, 16, 0.07);
  b.plant(b.x(2124), b.z(596), 1.15);
  b.plant(b.x(2124), b.z(744), 1);
  b.plant(b.x(2464), b.z(752), 0.9);
  return b.finish([0, 1.02, 0], { yaw: 2.35, elevation: 0.42, radius: 7.2 });
}

function buildRooftop(context: InteriorContext): RoomScene {
  const b = beginRoom("rooftop", context, ["#39434c", "#424d57", "#232b34"], ["TAMAN ROOFTOP", "taman di sudut sayap belakang"]);
  const g = b.geo;
  b.textures.set("floor", roomFloor(b, "wood", "#9a7a55", 79, (c, m) => {
    // grass at the front corners, stepping stones from the stair in
    paintRug(c, m, 1664, 248, 128, 152, "#4f7d4a", "rgba(220,255,210,0.3)");
    paintRug(c, m, 1896, 248, 120, 152, "#557f4e", "rgba(220,255,210,0.3)");
    paintRug(c, m, 1744, 56, 192, 64, "#557f4e", "rgba(220,255,210,0.3)");
    for (let i = 0; i < 7; i++) {
      c.fillStyle = i % 2 ? "#c9c2b2" : "#b7ae9c";
      c.beginPath();
      c.ellipse(m.X(1688 + i * 34), m.Y(76 + (i % 2) * 12 + i * 16), m.S(18), m.S(12), 0.2, 0, Math.PI * 2);
      c.fill();
    }
    for (let i = 0; i < 5; i++) {
      c.fillStyle = i % 2 ? "#b7ae9c" : "#c9c2b2";
      c.beginPath();
      c.ellipse(m.X(1840 + (i % 2) * 14 - 7), m.Y(272 + i * 30), m.S(18), m.S(12), 0.2, 0, Math.PI * 2);
      c.fill();
    }
    paintLed(c, m, 1664, 404, 2016, 404);
  }));
  if (!b.textures.has("city")) b.textures.set("city", cityTexture());
  g.floorQuad(OPAQUE, { color: "#2c3a44" }, 0, -2.25, 0, b.w + 11, b.d + 11);
  g.box(OPAQUE, 0, -1.13, 0, b.w + 0.3, 2.2, b.d + 0.3, { color: "#46525c" });
  g.floorQuad(OPAQUE, { tex: "floor" }, 0, 0, 0, b.w, b.d);
  // No shell: the live siang-malam sky on all four sides, the city in
  // front of it, both beyond the parapet the camera is clamped inside.
  {
    const X = b.w / 2 + 5.5, Z = b.d / 2 + 5.5, top = 11.5, low = -2.4;
    const sides: Array<[V3, V3, V3, V3]> = [
      [[-X, low, -Z], [X, low, -Z], [X, top, -Z], [-X, top, -Z]],
      [[X, low, Z], [-X, low, Z], [-X, top, Z], [X, top, Z]],
      [[-X, low, Z], [-X, low, -Z], [-X, top, -Z], [-X, top, Z]],
      [[X, low, -Z], [X, low, Z], [X, top, Z], [X, top, -Z]],
    ];
    for (const corners of sides) b.windows.push({ corners });
    const city = (a: V3, bb: V3) => {
      g.quad(GLASS, { tex: "city", emissive: 0.55, shade: false, uv: [0, 0, 3, 1] },
        [a[0], -2.2, a[2]], [bb[0], -2.2, bb[2]], [bb[0], 2.5, bb[2]], [a[0], 2.5, a[2]]);
    };
    const cx = b.w / 2 + 4.6, cz = b.d / 2 + 4.6;
    city([-cx, 0, -cz], [cx, 0, -cz]);
    city([cx, 0, cz], [-cx, 0, cz]);
    city([-cx, 0, cz], [-cx, 0, -cz]);
    city([cx, 0, -cz], [cx, 0, cz]);
  }
  // parapet and railing, with the stair landing left open to the west
  const rail = (wx0: number, wy0: number, wx1: number, wy1: number) => {
    const len = Math.hypot(wx1 - wx0, wy1 - wy0);
    const n = Math.max(2, Math.round(len / 44));
    // low solid parapet under the rails
    if (wy0 === wy1) boxW(b, Math.min(wx0, wx1), wy0 - 4, len, 8, 0, 0.34, "#7d8a94");
    else boxW(b, wx0 - 4, Math.min(wy0, wy1), 8, len, 0, 0.34, "#7d8a94");
    for (let i = 0; i <= n; i++) {
      const x = b.x(wx0 + ((wx1 - wx0) * i) / n);
      const z = b.z(wy0 + ((wy1 - wy0) * i) / n);
      g.box(OPAQUE, x, 0.62, z, 0.07, 1.24, 0.07, { color: "#2c353d" });
    }
    for (const y of [1.22, 0.78]) {
      g.tube(OPAQUE, [b.x(wx0), y, b.z(wy0)], [b.x(wx1), y, b.z(wy1)], y > 1 ? 0.045 : 0.028,
        { color: y > 1 ? "#8a6a44" : "#39434c" }, 8);
    }
  };
  rail(1652, 36, 2028, 36);
  rail(2028, 36, 2028, 412);
  rail(1652, 412, 2028, 412);
  rail(1652, 96, 1652, 412);
  // the stair mouth in the west edge, steps heading down to the corridor
  for (let i = 0; i < 4; i++) {
    boxW(b, 1648, 44 + i * 13, 16, 13, -0.18 - i * 0.22, 0.09, "#9fb2b8");
  }

  const tree = (wx: number, wy: number, scale: number) => {
    const x = b.x(wx), z = b.z(wy);
    b.shadow(x, z, 1.5 * scale, 1.5 * scale, 0.75);
    g.tube(OPAQUE, [x, 0.35, z], [x + 0.08 * scale, 1.35 * scale, z], 0.075 * scale,
      { color: "#5d4226" }, 10);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + wx * 0.01;
      g.tube(OPAQUE, [x + 0.08 * scale, 1.25 * scale, z],
        [x + Math.sin(a) * 0.55 * scale, (1.75 + (i % 3) * 0.18) * scale, z + Math.cos(a) * 0.55 * scale],
        0.035 * scale, { color: "#6e4f30" }, 8);
    }
    for (let i = 0; i < 26; i++) {
      const a = i * 2.4 + wx * 0.013;
      const r = (0.35 + ((i * 37) % 10) / 16) * scale;
      const y = (1.72 + ((i * 29) % 10) / 13) * scale;
      const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
      g.cyl(OPAQUE, px, y, pz, 0.3 * scale, 0.22 * scale,
        { color: i % 2 ? "#3f6b42" : "#557f4e" }, { color: "#679a70" }, 9, 0.2 * scale);
      if (i % 3 === 0) {
        g.cyl(OPAQUE, px + 0.16, y + 0.18, pz, 0.055, 0.07,
          { color: "#f4a9bc" }, { color: "#f7c3d2" }, 8, 0.03);
      }
    }
    b.collide(x, z, 0.5, 0.5, 2.4);
  };
  const planter = (wx: number, wy: number, ww: number, wh: number) => {
    boxW(b, wx, wy, ww, wh, 0, 0.42, "#6e4f30");
    boxW(b, wx + 3, wy + 3, ww - 6, wh - 6, 0.42, 0.06, "#3a2a1c");
    const n = Math.max(4, Math.round(ww / 14));
    for (let i = 0; i < n; i++) {
      const x = b.x(wx + 10 + ((ww - 20) / Math.max(1, n - 1)) * i);
      const z = b.z(wy + wh / 2 + Math.sin(i * 2.7) * wh * 0.22);
      g.cyl(OPAQUE, x, 0.48, z, 0.17, 0.24, { color: i % 2 ? "#3f6b42" : "#557f4e" },
        { color: "#679a70" }, 9, 0.11);
      g.cyl(OPAQUE, x + 0.08, 0.72, z, 0.055, 0.08,
        { color: ["#f4a9bc", "#f7d95c", "#e8762e"][i % 3] as string },
        { color: ["#f4a9bc", "#f7d95c", "#e8762e"][i % 3] as string }, 8, 0.03);
    }
    collideW(b, wx, wy, ww, wh, 0.85);
  };
  planter(1672, 40, 120, 26);
  planter(1888, 40, 120, 26);
  planter(1672, 368, 104, 30);
  planter(1864, 372, 88, 28);
  tree(1744, 80, 1.05);
  tree(1968, 80, 0.92);
  tree(1976, 348, 1);
  tree(1704, 344, 0.9);

  // pergola over the garden table, vines over one corner
  for (const [px, py] of [[1784, 168], [1904, 168], [1784, 248], [1904, 248]] as const) {
    boxW(b, px, py, 8, 8, 0, 2.5, "#6e4f30");
    collideW(b, px, py, 8, 8, 2.6);
  }
  for (let i = 0; i < 7; i++) boxW(b, 1776 + i * 22, 162, 9, 100, 2.58, 0.11, "#8a6a44");
  boxW(b, 1774, 164, 148, 10, 2.44, 0.14, "#7d5a36");
  boxW(b, 1774, 246, 148, 10, 2.44, 0.14, "#7d5a36");
  for (let i = 0; i < 12; i++) {
    const x = b.x(1790 + i * 11), z = b.z(172 + ((i * 29) % 64));
    g.cyl(OPAQUE, x, 2.62, z, 0.24, 0.16, { color: i % 2 ? "#4f7d5a" : "#679a70" },
      { color: "#679a70" }, 9, 0.16);
  }
  boxW(b, 1822, 202, 8, 30, 0, 0.72, "#5d4226");
  boxW(b, 1862, 202, 8, 30, 0, 0.72, "#5d4226");
  boxW(b, 1812, 192, 68, 50, 0.72, 0.1, "#c7a173");
  mug(b, b.x(1836), 0.82, b.z(212), "#e0654a");
  mug(b, b.x(1862), 0.82, b.z(222), "#2a9d8f");
  papers(b, b.x(1846), 0.82, b.z(204), 0.2);
  potted(b, b.x(1856), 0.82, b.z(202), 0.9);
  collideW(b, 1812, 192, 68, 50, 0.95);
  for (const [wx, wy] of [[1808, 180], [1808, 252]] as const) {
    boxW(b, wx, wy, 76, 18, 0.4, 0.1, "#c7a173");
    boxW(b, wx + 6, wy + 3, 8, 12, 0, 0.4, "#5d4226");
    boxW(b, wx + 62, wy + 3, 8, 12, 0, 0.4, "#5d4226");
    collideW(b, wx, wy, 76, 18, 0.65);
  }
  // string lights on their poles, warm whatever the sky is doing
  for (const [px, py] of [[1696, 112], [1992, 112]] as const) {
    boxW(b, px - 4, py - 4, 8, 8, 0, 2.6, "#39434c");
    collideW(b, px - 4, py - 4, 8, 8, 2.7);
  }
  const stringLights = (pts: Array<[number, number]>) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay] = pts[i] as [number, number];
      const [bx, by] = pts[i + 1] as [number, number];
      let prev: V3 = [b.x(ax), 2.62, b.z(ay)];
      for (let j = 1; j <= 12; j++) {
        const f = j / 12;
        const p: V3 = [
          b.x(ax + (bx - ax) * f),
          2.62 - Math.sin(f * Math.PI) * 0.34,
          b.z(ay + (by - ay) * f),
        ];
        g.tube(OPAQUE, prev, p, 0.012, { color: "#232c36" }, 5);
        if (j < 12 && j % 2 === 0) {
          g.cyl(OPAQUE, p[0], p[1] - 0.17, p[2], 0.055, 0.11,
            { color: "#ffe3b0", emissive: 1, shade: false },
            { color: "#fff0c0", emissive: 1, shade: false }, 10, 0.035);
          b.glows.push({ p: [p[0], p[1] - 0.12, p[2]], r: 0.42, color: "#f2c14e", strength: 0.5 });
        }
        prev = p;
      }
    }
  };
  stringLights([[1696, 112], [1788, 172], [1908, 172]]);
  stringLights([[1908, 172], [1992, 112]]);
  // telescope, pointed at whatever the hour is showing
  {
    const x = b.x(1976), z = b.z(176);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      g.tube(OPAQUE, [x, 1.08, z], [x + Math.sin(a) * 0.42, 0, z + Math.cos(a) * 0.42], 0.028,
        { color: "#39434c" }, 8);
    }
    g.tube(OPAQUE, [x - 0.42, 0.98, z + 0.18], [x + 0.5, 1.62, z - 0.2], 0.11,
      { color: "#2e4a5e" }, 14);
    g.tube(OPAQUE, [x + 0.42, 1.56, z - 0.17], [x + 0.58, 1.67, z - 0.23], 0.13,
      { color: "#c9a45c" }, 14);
    g.tube(OPAQUE, [x - 0.56, 0.9, z + 0.24], [x - 0.4, 1.0, z + 0.17], 0.045,
      { color: "#161c22" }, 8);
    b.collide(x, z, 0.9, 0.9, 1.8);
  }
  // a bench facing the city, and the beanbag that escaped the studio
  boxW(b, 1704, 312, 64, 20, 0.42, 0.1, "#c7a173");
  boxW(b, 1704, 326, 64, 7, 0.52, 0.58, "#8a6a44");
  boxW(b, 1710, 315, 8, 12, 0, 0.42, "#5d4226");
  boxW(b, 1754, 315, 8, 12, 0, 0.42, "#5d4226");
  collideW(b, 1704, 312, 64, 22, 1.15);
  {
    const x = b.x(1952), z = b.z(300);
    g.cyl(OPAQUE, x, 0.02, z, 0.52, 0.3, { color: "#2a9d8f" }, undefined, 20, 0.44);
    g.cyl(OPAQUE, x, 0.32, z, 0.44, 0.18, { color: "#249485" }, { color: "#1f7a6e" }, 20, 0.28);
    b.collide(x, z, 1, 1, 0.6);
  }
  b.plant(b.x(1684), b.z(180), 1);
  b.plant(b.x(2000), b.z(260), 1);
  return b.finish([0, 1.05, -0.3], { yaw: 0.12, elevation: 0.42, radius: 7.0 });
}

/** The one room entered, built then and there; the rest cost nothing. */
function buildRoom(id: InteriorRoomId, context: InteriorContext): RoomScene {
  switch (id) {
    case "kerja": return buildKerja(context);
    case "lab": return buildLab();
    case "robotik": return buildRobotik(context);
    case "meeting": return buildMeeting(context);
    case "kreatif": return buildKreatif(context);
    case "kontrol-belakang": return buildKontrolBelakang(context);
    case "server": return buildServer();
    case "studio": return buildStudio(context);
    case "kontrol-besar": return buildKontrolBesar(context);
    case "lounge": return buildLounge(context);
    case "rapat": return buildRapat(context);
    case "meja-depan": return buildMejaDepan(context);
    case "atrium": return buildAtrium(context);
    case "ibadah": return buildIbadah(context);
    case "gym": return buildGym(context);
    case "kolam-renang": return buildKolam(context);
    case "rooftop": return buildRooftop(context);
  }
}


// ------------------------------------------------------------------ engine

type Mat4 = Float32Array;

function perspective(fovDeg: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

function lookAt(eye: V3, target: V3): Mat4 {
  const fwd = norm(sub(target, eye));
  const right = norm(cross(fwd, [0, 1, 0]));
  const up = cross(right, fwd);
  const m = new Float32Array(16);
  m[0] = right[0]; m[4] = right[1]; m[8] = right[2];
  m[1] = up[0]; m[5] = up[1]; m[9] = up[2];
  m[2] = -fwd[0]; m[6] = -fwd[1]; m[10] = -fwd[2];
  m[12] = -(right[0] * eye[0] + right[1] * eye[1] + right[2] * eye[2]);
  m[13] = -(up[0] * eye[0] + up[1] * eye[1] + up[2] * eye[2]);
  m[14] = fwd[0] * eye[0] + fwd[1] * eye[1] + fwd[2] * eye[2];
  m[15] = 1;
  return m;
}

function multiply(a: Mat4, b: Mat4): Mat4 {
  const m = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += (a[k * 4 + row] ?? 0) * (b[col * 4 + k] ?? 0);
      m[col * 4 + row] = sum;
    }
  }
  return m;
}

const VERT = `
attribute vec3 aPos;
attribute vec2 aUv;
attribute vec4 aColor;
attribute float aEmissive;
uniform mat4 uMvp;
varying vec2 vUv;
varying vec4 vColor;
varying float vEmissive;
void main() {
  vUv = aUv;
  vColor = aColor;
  vEmissive = aEmissive;
  gl_Position = uMvp * vec4(aPos, 1.0);
}`;

const FRAG = `
precision mediump float;
uniform sampler2D uTex;
uniform vec4 uOverlay;
uniform float uGlow;
uniform float uAlphaTest;
varying vec2 vUv;
varying vec4 vColor;
varying float vEmissive;
void main() {
  vec4 tex = texture2D(uTex, vUv);
  vec4 c = vec4(tex.rgb * vColor.rgb, tex.a * vColor.a);
  if (c.a < uAlphaTest) discard;
  float e = clamp(vEmissive, 0.0, 1.0);
  c.rgb *= 1.0 + uGlow * 0.22 * e;
  // the office's own siang-malam overlay, exactly as the 2D canvas
  // lays it on: the room takes the hour's colour, what makes its own
  // light keeps shining through it
  c.rgb = mix(c.rgb, uOverlay.rgb, uOverlay.a * (1.0 - e));
  gl_FragColor = c;
}`;

const CELL_W = 140;
const CELL_H = 244;
const MAX_PEOPLE = 9;

export interface InteriorHudPerson {
  id: string;
  name: string;
  activity: string;
  isPlayer: boolean;
}

/**
 * One room, alive. Built when the room is entered, destroyed when it is
 * left — textures, buffers and the GL context itself.
 */
export class RoomInterior {
  private canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext;
  private isGL2: boolean;
  private scene: RoomScene;
  private rect: { x: number; y: number; w: number; h: number };
  private getState: () => InteriorState | null;
  private onPeople: (people: InteriorHudPerson[]) => void;
  private program: WebGLProgram;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private textures = new Map<string, WebGLTexture>();
  private staticBuffers = new Map<string, { buffer: WebGLBuffer; count: number }>();
  private dynamicBuffers = new Map<string, WebGLBuffer>();
  private peopleCanvas: HTMLCanvasElement;
  private peopleTexture: WebGLTexture | null = null;
  private peopleDrawnAt = 0;
  private hudSignature = "";
  private goal: { yaw: number; elevation: number; radius: number };
  private cam: { yaw: number; elevation: number; radius: number };
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchAt = 0;
  private raf = 0;
  private last = 0;
  private destroyed = false;
  private ro: ResizeObserver | null = null;
  private visualQuality: VisualQuality = "otomatis";
  private framePacer: FramePacer = createFramePacer(visualProfile("otomatis").fps);
  private adaptiveResolution: AdaptiveResolution = createAdaptiveResolution("otomatis");
  private documentHidden = typeof document !== "undefined" && document.hidden;
  private lastRenderAt = 0;
  private resizeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    roomId: InteriorRoomId,
    getState: () => InteriorState | null,
    onPeople: (people: InteriorHudPerson[]) => void,
    context: InteriorContext = { officeName: "Kantor", playerName: "Pemilik", notes: [], worship: "masjid", prayerCity: "jakarta" },
    visualQuality: VisualQuality = "otomatis",
  ) {
    this.canvas = canvas;
    this.getState = getState;
    this.onPeople = onPeople;
    this.visualQuality = normalizeVisualQuality(visualQuality);
    const visual = visualProfile(this.visualQuality);
    this.framePacer = createFramePacer(visual.fps);
    this.adaptiveResolution = createAdaptiveResolution(this.visualQuality);
    const attributes: WebGLContextAttributes = {
      antialias: visual.antialias,
      alpha: false,
      powerPreference: visual.powerPreference,
    };
    const gl2 = canvas.getContext("webgl2", attributes);
    const gl = (gl2 ?? canvas.getContext("webgl", attributes)) as WebGLRenderingContext | null;
    if (!gl) throw new Error("WebGL tidak tersedia di perangkat ini.");
    this.gl = gl;
    this.isGL2 = Boolean(gl2);
    this.scene = buildRoom(roomId, context);
    const zone = ROOM_ZONES.find((z) => z.id === roomId);
    this.rect = zone?.focus ?? { x: 0, y: 0, w: 320, h: 256 };
    this.goal = { ...this.scene.home };
    // step in a little closer and lower, then settle into the room
    this.cam = {
      yaw: this.scene.home.yaw - 0.38,
      elevation: Math.max(0.14, this.scene.home.elevation - 0.16),
      radius: Math.max(2.2, this.scene.home.radius - 1.2),
    };

    this.program = this.makeProgram();
    for (const name of ["uMvp", "uTex", "uOverlay", "uGlow", "uAlphaTest"]) {
      this.uniforms[name] = gl.getUniformLocation(this.program, name);
    }
    for (const [name, img] of this.scene.textures) this.textures.set(name, this.upload(img, name));
    for (const [key, verts] of this.scene.geo.batches) {
      const buffer = gl.createBuffer();
      if (!buffer) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
      this.staticBuffers.set(key, { buffer, count: verts.length / 10 });
    }
    this.peopleCanvas = document.createElement("canvas");
    this.peopleCanvas.width = CELL_W * MAX_PEOPLE;
    this.peopleCanvas.height = CELL_H;

    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerUp);
    canvas.addEventListener("wheel", this.onWheel, { passive: false });
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.ro = new ResizeObserver(() => this.scheduleResize());
    this.ro.observe(canvas);
    this.resize();
    this.last = performance.now();
    this.scheduleLoop();
  }

  destroy() {
    this.destroyed = true;
    this.stopLoop();
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeTimer = null;
    this.ro?.disconnect();
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("wheel", this.onWheel);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    // Hand every texture, buffer and the program back before losing the
    // context; the office underneath does not need any of this GPU memory.
    for (const texture of this.textures.values()) this.gl.deleteTexture(texture);
    if (this.peopleTexture) this.gl.deleteTexture(this.peopleTexture);
    for (const { buffer } of this.staticBuffers.values()) this.gl.deleteBuffer(buffer);
    for (const buffer of this.dynamicBuffers.values()) this.gl.deleteBuffer(buffer);
    this.gl.deleteProgram(this.program);
    this.textures.clear();
    this.staticBuffers.clear();
    this.dynamicBuffers.clear();
    this.peopleTexture = null;
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  private onVisibilityChange = () => {
    this.documentHidden = document.hidden;
    if (this.documentHidden) {
      this.stopLoop();
      return;
    }
    this.last = performance.now();
    this.framePacer.reset();
    this.scheduleLoop();
  };

  /** One interior loop, ever, and none at all while the tab is hidden. */
  private scheduleLoop() {
    if (this.destroyed || this.documentHidden || this.raf) return;
    this.raf = requestAnimationFrame(this.loop);
  }

  private stopLoop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private loop = (now: number) => {
    this.raf = 0;
    if (this.destroyed || this.documentHidden) return;
    if (this.framePacer.due(now)) {
      const started = performance.now();
      const maxDt = Math.max(0.05, (this.framePacer.interval * 1.8) / 1000);
      const dt = Math.max(0, Math.min(maxDt, (now - this.last) / 1000));
      this.last = now;
      try {
        this.frame(dt, now);
      } catch {
        // one bad frame must not freeze the room
      }
      const sinceRender = this.lastRenderAt ? now - this.lastRenderAt : 0;
      this.lastRenderAt = now;
      const changed = this.adaptiveResolution.observe({
        workMs: performance.now() - started,
        intervalMs: sinceRender > 0 && sinceRender < 250 ? sinceRender : 0,
        targetMs: this.framePacer.interval,
      });
      if (changed) this.resize();
    }
    this.scheduleLoop();
  };

  /** Turn the view; positive degrees look to the right. */
  rotateBy(degrees: number) {
    this.goal.yaw -= (degrees * Math.PI) / 180;
  }

  zoomBy(factor: number) {
    // a long room needs a longer orbit than the server room does; the
    // eye itself is always clamped back inside the walls
    const far = Math.max(6.8, Math.min(11.5, Math.hypot(this.scene.w, this.scene.d) * 0.74));
    this.goal.radius = Math.min(far, Math.max(1.9, this.goal.radius * factor));
  }

  resetView() {
    // keep the turns already made, so reset never spins the long way round
    const turn = Math.PI * 2;
    const yaw = this.scene.home.yaw + Math.round((this.goal.yaw - this.scene.home.yaw) / turn) * turn;
    this.goal = { ...this.scene.home, yaw };
  }

  private pixelRatio(width: number, height: number): number {
    return canvasPixelRatio({
      quality: this.visualQuality,
      width,
      height,
      devicePixelRatio: window.devicePixelRatio || 1,
      adaptiveScale: this.adaptiveResolution.scale,
    });
  }

  private makeProgram(): WebGLProgram {
    const gl = this.gl;
    const compile = (type: number, src: string) => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("shader");
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
      return shader;
    };
    const program = gl.createProgram();
    if (!program) throw new Error("program");
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("link");
    return program;
  }

  private upload(img: HTMLCanvasElement, name: string): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture() as WebGLTexture;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    const pot = (n: number) => (n & (n - 1)) === 0;
    const mips = this.isGL2 || (pot(img.width) && pot(img.height));
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const repeat = ["wall", "ceiling", "cabinet", "corridor", "books", "city"].includes(name);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    return tex;
  }

  private scheduleResize() {
    if (this.resizeTimer) return;
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = null;
      this.resize();
    }, 60);
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    // The same DPR and total-pixel ceilings as the office, adaptive
    // step included; a 360° room never gets an unbounded canvas either.
    const dpr = this.pixelRatio(rect.width, rect.height);
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  private onPointerDown = (e: PointerEvent) => {
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.pinchAt = 0;
  };

  private onPointerMove = (e: PointerEvent) => {
    const before = this.pointers.get(e.pointerId);
    if (!before) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinchAt > 0 && dist > 0) this.zoomBy(this.pinchAt / dist);
      this.pinchAt = dist;
      return;
    }
    if (this.pointers.size !== 1) return;
    const dx = e.clientX - before.x;
    const dy = e.clientY - before.y;
    // grab the room and turn it, a full circle with no stops
    this.goal.yaw += dx * 0.0056;
    this.goal.elevation = Math.min(0.88, Math.max(0.08, this.goal.elevation - dy * 0.0038));
  };

  private onPointerUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    this.pinchAt = 0;
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.zoomBy(Math.exp(e.deltaY * 0.0013));
  };

  /**
   * Where the camera really is: the orbit the user asked for, clamped
   * inside the walls and pushed out of tanks, racks and benches, so no
   * drag or zoom can ever put it through a wall.
   */
  private eye(): [number, number, number] {
    const { target, w, d } = this.scene;
    const { yaw, elevation, radius } = this.cam;
    const horiz = radius * Math.cos(elevation);
    let x = target[0] + Math.sin(yaw) * horiz;
    let z = target[2] + Math.cos(yaw) * horiz;
    const y = Math.min(WALL_H - 0.66, Math.max(0.72, target[1] + radius * Math.sin(elevation)));
    const margin = 0.42;
    const clampWalls = () => {
      x = Math.min(w / 2 - margin, Math.max(-w / 2 + margin, x));
      z = Math.min(d / 2 - margin, Math.max(-d / 2 + margin, z));
    };
    clampWalls();
    for (let pass = 0; pass < 3; pass++) {
      for (const c of this.scene.colliders) {
        if (y > c.top + 0.14) continue;
        const pad = 0.2;
        if (x <= c.x0 - pad || x >= c.x1 + pad || z <= c.z0 - pad || z >= c.z1 + pad) continue;
        const outs: Array<[number, () => void]> = [
          [x - (c.x0 - pad), () => { x = c.x0 - pad; }],
          [c.x1 + pad - x, () => { x = c.x1 + pad; }],
          [z - (c.z0 - pad), () => { z = c.z0 - pad; }],
          [c.z1 + pad - z, () => { z = c.z1 + pad; }],
        ];
        outs.sort((a, b2) => a[0] - b2[0]);
        outs[0]?.[1]();
        clampWalls();
      }
    }
    return [x, y, z];
  }

  private bindVerts(buffer: WebGLBuffer) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    const stride = 10 * 4;
    const at = (name: string, size: number, off: number) => {
      const loc = gl.getAttribLocation(this.program, name);
      if (loc < 0) return;
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off * 4);
    };
    at("aPos", 3, 0);
    at("aUv", 2, 3);
    at("aColor", 4, 5);
    at("aEmissive", 1, 9);
  }

  private drawStatic(pass: number) {
    const gl = this.gl;
    for (const [key, entry] of this.staticBuffers) {
      const [p, tex] = key.split("|") as [string, string];
      if (Number(p) !== pass) continue;
      const texture = this.textures.get(tex);
      if (!texture) continue;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      this.bindVerts(entry.buffer);
      gl.drawArrays(gl.TRIANGLES, 0, entry.count);
    }
  }

  private drawDynamic(geo: Geo, pass: number) {
    const gl = this.gl;
    for (const [key, verts] of geo.batches) {
      const [p, tex] = key.split("|") as [string, string];
      if (Number(p) !== pass || verts.length === 0) continue;
      const texture = tex === "people" ? this.peopleTexture : this.textures.get(tex);
      if (!texture) continue;
      let buffer = this.dynamicBuffers.get(key);
      if (!buffer) {
        buffer = gl.createBuffer() as WebGLBuffer;
        this.dynamicBuffers.set(key, buffer);
      }
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
      this.bindVerts(buffer);
      gl.drawArrays(gl.TRIANGLES, 0, verts.length / 10);
    }
  }

  /**
   * The people, painted with the office's own character art — same
   * sprites, same walk cycle, same name tags — into one small atlas.
   * The sprite is picked against this camera, so somebody walking
   * toward you shows their front wherever you have orbited to.
   */
  private paintPeople(people: InteriorPerson[], eye: V3, right: V3, places: Array<[number, number]>) {
    const c = this.peopleCanvas.getContext("2d");
    if (!c) return;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.peopleCanvas.width, this.peopleCanvas.height);
    people.slice(0, MAX_PEOPLE).forEach((person, i) => {
      const [px, pz] = places[i] ?? [0, 0];
      const toCam = norm([eye[0] - px, 0, eye[2] - pz]);
      const f: V3 = [person.facing.x, 0, person.facing.y];
      const toward = f[0] * toCam[0] + f[2] * toCam[2];
      const side = f[0] * right[0] + f[2] * right[2];
      const dir: Dir = toward > 0.42 ? "down" : toward < -0.42 ? "up" : side > 0 ? "right" : "left";
      const cx = i * CELL_W + CELL_W / 2;
      const swimming = inPoolWater(person.x, person.y);
      const tagY = swimming ? 112 : 18;
      // name tag, the office's own
      c.font = `700 18px "Trebuchet MS", Verdana, system-ui, sans-serif`;
      const w = Math.min(CELL_W - 6, c.measureText(person.name).width + 34);
      fill(c, person.isPlayer ? "#1d2731" : "rgba(242,247,248,0.96)", cx - w / 2, tagY, w, 30, 11);
      if (person.isPlayer) {
        c.strokeStyle = "#62d7e8";
        c.lineWidth = 2.5;
        rr(c, cx - w / 2, tagY, w, 30, 11);
        c.stroke();
      }
      dot(c, "#4caf7d", cx - w / 2 + 15, tagY + 15, 5);
      text(c, person.name, cx + 7, tagY + 16, 18, person.isPlayer ? "#a5f0f8" : "#222b32", "center");
      c.save();
      c.translate(cx, CELL_H - 12);
      c.scale(2.1, 2.1);
      if (swimming) drawSwimmer(c, 0, -5, person.look, { ...person.pose, dir });
      else drawCharacter(c, 0, 0, person.look, { ...person.pose, dir });
      c.restore();
    });
    const gl = this.gl;
    if (!this.peopleTexture) this.peopleTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.peopleTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.peopleCanvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private frame(dt: number, now: number) {
    const gl = this.gl;
    const state = this.getState();
    if (!state) return;
    if (
      this.canvas.clientWidth > 10 &&
      Math.abs(
        this.canvas.clientWidth * this.pixelRatio(this.canvas.clientWidth, this.canvas.clientHeight) -
          this.canvas.width,
      ) > 3
    ) {
      this.scheduleResize();
    }
    const ease = 1 - Math.exp(-dt * 6.5);
    this.cam.yaw += (this.goal.yaw - this.cam.yaw) * ease;
    this.cam.elevation += (this.goal.elevation - this.cam.elevation) * ease;
    this.cam.radius += (this.goal.radius - this.cam.radius) * ease;

    const eye = this.eye();
    const { target } = this.scene;
    const fwd = norm(sub(target, eye));
    const right = norm(cross(fwd, [0, 1, 0]));
    const up = cross(right, fwd);
    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    // A phone held upright still has to see the room, not a keyhole.
    const fov = Math.min(84, Math.max(56, 90 - aspect * 19));

    // Who is in here, in metres. The atrium's zone also takes the
    // corridors around it, so only the floor this scene really has
    // counts — nobody stands inside a wall.
    const people = state.people
      .filter((person) =>
        person.x >= this.rect.x - 2 && person.x <= this.rect.x + this.rect.w + 2 &&
        person.y >= this.rect.y - 2 && person.y <= this.rect.y + this.rect.h + 2)
      .slice(0, MAX_PEOPLE);
    const places = people.map((p): [number, number] => [
      (p.x - this.rect.x) / PX - this.scene.w / 2,
      (p.y - this.rect.y) / PX - this.scene.d / 2,
    ]);
    const signature = people.map((p) => `${p.id}:${p.activity}`).join("|");
    if (signature !== this.hudSignature) {
      this.hudSignature = signature;
      this.onPeople(people.map((p) => ({ id: p.id, name: p.name, activity: p.activity, isPlayer: p.isPlayer })));
    }
    // The walk cycle does not need a texture upload on every frame;
    // Automatic and Light repaint people at their own lower cadence.
    if (
      people.length &&
      (now - this.peopleDrawnAt >= 1000 / visualProfile(this.visualQuality).peopleFps ||
        !this.peopleTexture)
    ) {
      this.peopleDrawnAt = now;
      this.paintPeople(people, eye, right, places);
    }

    const dyn = new Geo();
    const t = state.t;
    // the sky in every window, the office's own siang-malam colours
    const hexOf = (col: readonly [number, number, number]) =>
      `#${col.map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0")).join("")}`;
    for (const pane of this.scene.windows) {
      const [a, b, c2, d2] = pane.corners;
      const lerp = (p: V3, q: V3, f: number): V3 =>
        [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f];
      const strips = 16;
      for (let i = 0; i < strips; i++) {
        const f0 = i / strips;
        const f1 = (i + 1) / strips;
        const mix = (f: number): [number, number, number] => [
          state.lighting.skyBottom[0] + (state.lighting.skyTop[0] - state.lighting.skyBottom[0]) * f,
          state.lighting.skyBottom[1] + (state.lighting.skyTop[1] - state.lighting.skyBottom[1]) * f,
          state.lighting.skyBottom[2] + (state.lighting.skyTop[2] - state.lighting.skyBottom[2]) * f,
        ];
        dyn.quad(DECAL, { color: hexOf(mix((f0 + f1) / 2)), emissive: 1, shade: false },
          lerp(a, d2, f0), lerp(b, c2, f0), lerp(b, c2, f1), lerp(a, d2, f1));
      }
    }
    // Robot arms: turret turning, elbow lifting, claw carrying its glowing
    // cell from one side of the bench to the other. They only work at full
    // pace if a future lab job exists; in v0.1 they only idle gently.
    for (const robot of this.scene.robots) {
      const yaw = robot.yaw + (state.labWorking
        ? Math.sin(t * 0.55 + robot.seed) * 0.78
        : Math.sin(t * 0.12 + robot.seed) * 0.3);
      const lift = state.labWorking
        ? Math.sin(t * 1.1 + robot.seed * 1.7)
        : Math.sin(t * 0.24 + robot.seed * 1.7) * 0.35;
      const dx = Math.sin(yaw), dz = Math.cos(yaw);
      const px = Math.cos(yaw), pz = -Math.sin(yaw);
      const orange: Mat = { color: "#e8762e" };
      const dark: Mat = { color: "#2c353d" };
      dyn.cyl(OPAQUE, robot.x, robot.y, robot.z, 0.27, 0.2, dark, { color: "#39434c" }, 20);
      dyn.cyl(OPAQUE, robot.x, robot.y + 0.2, robot.z, 0.2, 0.18, orange, orange, 18);
      const shoulder: V3 = [robot.x, robot.y + 0.42, robot.z];
      const elbow: V3 = [
        robot.x + dx * (0.42 + lift * 0.08), robot.y + 1.32 + lift * 0.1,
        robot.z + dz * (0.42 + lift * 0.08),
      ];
      const wrist: V3 = [
        elbow[0] + dx * (0.82 - lift * 0.14), elbow[1] - 0.34 - lift * 0.3,
        elbow[2] + dz * (0.82 - lift * 0.14),
      ];
      const tip: V3 = [wrist[0] + dx * 0.16, wrist[1] - 0.3, wrist[2] + dz * 0.16];
      dyn.tube(OPAQUE, shoulder, elbow, 0.115, orange, 12);
      dyn.tube(OPAQUE, elbow, wrist, 0.09, orange, 12);
      dyn.tube(OPAQUE, wrist, tip, 0.06, dark, 10);
      // the cable along the arm's back
      dyn.tube(OPAQUE,
        [shoulder[0] - dx * 0.13, shoulder[1] + 0.06, shoulder[2] - dz * 0.13],
        [elbow[0] - dx * 0.13, elbow[1] + 0.08, elbow[2] - dz * 0.13], 0.03, dark, 8);
      for (const [joint, r] of [[shoulder, 0.17], [elbow, 0.15], [wrist, 0.11]] as const) {
        dyn.tube(OPAQUE,
          [joint[0] - px * r, joint[1], joint[2] - pz * r],
          [joint[0] + px * r, joint[1], joint[2] + pz * r], r * 0.84, dark, 14);
        dyn.tube(OPAQUE,
          [joint[0] + px * r, joint[1], joint[2] + pz * r],
          [joint[0] + px * (r + 0.025), joint[1], joint[2] + pz * (r + 0.025)],
          r * 0.42, { color: "#7deaf5", emissive: 0.9, shade: false }, 12);
      }
      for (const side of [-1, 1]) {
        const knee: V3 = [tip[0] + px * 0.13 * side, tip[1] - 0.08, tip[2] + pz * 0.13 * side];
        dyn.tube(OPAQUE, tip, knee, 0.028, dark, 8);
        dyn.tube(OPAQUE, knee, [knee[0] - px * 0.05 * side, knee[1] - 0.17, knee[2] - pz * 0.05 * side], 0.024, dark, 8);
      }
      dyn.box(OPAQUE, tip[0], tip[1] - 0.2, tip[2], 0.17, 0.17, 0.17,
        { color: "#2fd4c4", emissive: 0.85, shade: false }, yaw);
    }
    // floor shadows under everyone
    places.forEach(([px, pz]) => {
      dyn.floorQuad(DECAL, { tex: "shadow", alpha: 0.9, shade: false }, px, 0.02, pz, 0.72, 0.5);
    });
    // blinking LEDs and tank lights
    for (const led of this.scene.leds) {
      if (led.seed % 5 !== 0 && Math.floor(t * 2.4 + led.seed) % 4 === 0) continue;
      dyn.quad(2, { color: led.color, emissive: 1, shade: false }, ...led.quad);
    }
    // bubbles rising in the tanks
    const billboard = (pass: number, mat: Mat, p: V3, w: number, h: number, upright = false) => {
      const u: V3 = upright ? [0, 1, 0] : up;
      const a: V3 = [p[0] - right[0] * w / 2 - u[0] * h / 2, p[1] - right[1] * w / 2 - u[1] * h / 2, p[2] - right[2] * w / 2 - u[2] * h / 2];
      const b2: V3 = [p[0] + right[0] * w / 2 - u[0] * h / 2, p[1] + right[1] * w / 2 - u[1] * h / 2, p[2] + right[2] * w / 2 - u[2] * h / 2];
      const c2: V3 = [p[0] + right[0] * w / 2 + u[0] * h / 2, p[1] + right[1] * w / 2 + u[1] * h / 2, p[2] + right[2] * w / 2 + u[2] * h / 2];
      const d2: V3 = [p[0] - right[0] * w / 2 + u[0] * h / 2, p[1] - right[1] * w / 2 + u[1] * h / 2, p[2] - right[2] * w / 2 + u[2] * h / 2];
      dyn.quad(pass, mat, a, b2, c2, d2);
    };
    for (const tank of this.scene.tanks) {
      for (let i = 0; i < 16; i++) {
        const rise = (t * 0.11 + i / 16 + tank.seed * 0.17) % 1;
        const a = i * 2.7 + tank.seed;
        const rr2 = tank.r * (0.25 + ((i * 37) % 10) / 14);
        const x = tank.x + Math.sin(a + t * 0.6) * rr2;
        const z = tank.z + Math.cos(a) * rr2;
        const size = 0.04 + ((i * 13) % 4) * 0.014;
        billboard(2, { tex: "bubble", alpha: 0.9, emissive: 0.7, shade: false },
          [x, tank.y0 + rise * (tank.y1 - tank.y0), z], size, size);
      }
    }
    // the hologram over the lab island, turning slowly
    if (this.scene.holo) {
      const { x, y, z, r, color } = this.scene.holo;
      const bob = Math.sin(t * 1.4) * 0.035;
      const ring = (cy: number, cr: number, tilt: number, spin: number) => {
        let prev: V3 | null = null;
        for (let i = 0; i <= 30; i++) {
          const a = (i / 30) * Math.PI * 2 + spin;
          const p: V3 = [x + Math.sin(a) * cr, cy + Math.cos(a) * cr * tilt, z + Math.cos(a) * cr * (1 - Math.abs(tilt) * 0.4)];
          if (prev) dyn.tube(2, prev, p, 0.011, { color, emissive: 1, shade: false, alpha: 0.95 }, 5);
          prev = p;
        }
      };
      ring(y + bob, r, 0, t * 0.5);
      ring(y + bob + 0.05, r * 0.78, 0.55, -t * 0.8);
      dyn.tube(2, [x, y - 0.42 + bob, z], [x, y + 0.34 + bob, z], 0.014, { color, emissive: 1, shade: false }, 6);
      for (let i = 0; i < 7; i++) {
        const a = i * 2.4 + t * 0.5;
        const ly = y - 0.28 + i * 0.1 + bob;
        const tip: V3 = [x + Math.sin(a) * 0.2, ly + 0.09, z + Math.cos(a) * 0.2];
        dyn.tri(2, { color, emissive: 1, shade: false, alpha: 0.85 },
          [x, ly - 0.04, z], [x + Math.cos(a) * 0.07, ly + 0.03, z - Math.sin(a) * 0.07], tip);
      }
    }
    // the people themselves, upright billboards with real depth
    people.forEach((person, i) => {
      const [px, pz] = places[i] ?? [0, 0];
      const w = (CELL_W / 2.1) * 0.0215;
      const h = (CELL_H / 2.1) * 0.0215;
      const lift = person.pose.sitting ? 0.16 : 0;
      billboard(3, {
        tex: "people", emissive: 0.22, shade: false,
        uv: [i / MAX_PEOPLE, 0, (i + 1) / MAX_PEOPLE, 1],
      }, [px, h / 2 - 0.12 + lift, pz], w, h, true);
    });
    // light itself: thin glows that grow as the hour darkens
    const glowStrength = 0.3 + state.lighting.glow * 0.85;
    for (const glow of this.scene.glows) {
      const mat: Mat = {
        tex: "glow", color: glow.color, emissive: 1, shade: false,
        alpha: Math.min(0.85, glow.strength * glowStrength),
      };
      if (glow.flat) dyn.floorQuad(6, mat, glow.p[0], glow.p[1], glow.p[2], glow.r * 2, glow.r * 2);
      else billboard(6, mat, glow.p, glow.r * 2, glow.r * 2);
    }

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0.07, 0.1, 0.13, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.uniforms.uMvp ?? null, false, multiply(perspective(fov, aspect, 0.07, 40), lookAt(eye, target)));
    gl.uniform1i(this.uniforms.uTex ?? null, 0);
    const [or, og, ob] = state.lighting.overlay;
    // lamps live in here, so the hour lands a little softer than outside
    gl.uniform4f(this.uniforms.uOverlay ?? null, or / 255, og / 255, ob / 255, state.lighting.alpha * 0.8);
    gl.uniform1f(this.uniforms.uGlow ?? null, state.lighting.glow);

    const pass = (alphaTest: number, blend: boolean, depthWrite: boolean, additive = false) => {
      gl.uniform1f(this.uniforms.uAlphaTest ?? null, alphaTest);
      if (blend) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
      } else gl.disable(gl.BLEND);
      gl.depthMask(depthWrite);
    };
    pass(0, false, true);
    this.drawStatic(OPAQUE);
    this.drawDynamic(dyn, OPAQUE);
    pass(0, true, false);
    this.drawStatic(DECAL);
    this.drawDynamic(dyn, DECAL);
    this.drawDynamic(dyn, 2);
    pass(0.35, false, true);
    this.drawDynamic(dyn, 3);
    pass(0, true, false);
    this.drawStatic(LIQUID);
    this.drawStatic(GLASS);
    pass(0, true, false, true);
    this.drawDynamic(dyn, 6);
    gl.depthMask(true);
  }
}
