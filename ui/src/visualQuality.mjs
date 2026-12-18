// Visual quality and frame pacing for the office canvas and the 360°
// interiors. This stays plain JavaScript on purpose: scripts/verify.mjs
// imports the exact same functions the browser bundle uses, so the FPS
// caps and adaptive resolution are tested, not merely described.
//
// The default is deliberately conservative. A living isometric office
// does not need to chase a 120 Hz or 240 Hz display, and a weak laptop
// GPU should never be handed an unbounded full-screen canvas just
// because the browser reports a high devicePixelRatio.

export const VISUAL_QUALITY_STORAGE_KEY = "nexoffice.visualQuality.v1";

const PROFILES = {
  otomatis: {
    fps: 30,
    idleFps: 5,
    peopleFps: 15,
    maxDpr: 1.5,
    maxPixels: 3_000_000,
    bakeScale: 1.35,
    adaptive: true,
    antialias: false,
    powerPreference: "low-power",
  },
  ringan: {
    fps: 20,
    idleFps: 4,
    peopleFps: 10,
    maxDpr: 1,
    maxPixels: 2_200_000,
    bakeScale: 1,
    adaptive: false,
    antialias: false,
    powerPreference: "low-power",
  },
  tajam: {
    fps: 60,
    idleFps: 8,
    peopleFps: 30,
    maxDpr: 2,
    maxPixels: 8_500_000,
    bakeScale: 2,
    adaptive: false,
    antialias: true,
    powerPreference: "high-performance",
  },
};

export function normalizeVisualQuality(value) {
  return value === "ringan" || value === "tajam" ? value : "otomatis";
}

export function visualProfile(quality) {
  return { ...PROFILES[normalizeVisualQuality(quality)] };
}

/**
 * The canvas pixel ratio for one CSS size. Three separate ceilings apply:
 * the display's own ratio, the quality mode's DPR cap, and a total-pixel
 * budget, so a large high-DPI window cannot quietly become an 8K canvas.
 * Automatic mode may multiply the result by its adaptive scale after slow
 * frames. The floor keeps the office readable instead of turning it to
 * soup on the first hiccup, but it never overrides the total-pixel budget.
 */
export function canvasPixelRatio({
  quality = "otomatis",
  width = 1,
  height = 1,
  devicePixelRatio = 1,
  adaptiveScale = 1,
} = {}) {
  const profile = visualProfile(quality);
  const cssWidth = Math.max(1, Number.isFinite(width) ? width : 1);
  const cssHeight = Math.max(1, Number.isFinite(height) ? height : 1);
  const actual =
    Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const budget = Math.sqrt(profile.maxPixels / (cssWidth * cssHeight));
  const base = Math.min(actual, profile.maxDpr, budget);
  const scale = Math.min(1, Math.max(0.55, Number.isFinite(adaptiveScale) ? adaptiveScale : 1));
  const floor = Math.min(0.55, actual);
  const ratio = Math.min(actual, profile.maxDpr, budget, Math.max(floor, base * scale));
  // Floor, rather than round, so the published ratio cannot creep back
  // over the pixel budget or make the canvas resize over tiny fractions.
  return Math.floor((ratio + 1e-9) * 100) / 100;
}

/**
 * A deadline pacer for requestAnimationFrame. The browser may call back
 * at the display's refresh rate, but work only happens when a frame is
 * due. Missed deadlines are skipped rather than caught up in a burst.
 */
export function createFramePacer(fps) {
  const interval = 1000 / Math.max(1, Number.isFinite(fps) ? fps : 30);
  let deadline = 0;
  return {
    interval,
    reset(now = 0) {
      deadline = Number.isFinite(now) && now > 0 ? now : 0;
    },
    due(now) {
      if (!Number.isFinite(now)) return false;
      if (!deadline) {
        deadline = now + interval;
        return true;
      }
      if (now + 0.5 < deadline) return false;
      deadline += interval * Math.max(1, Math.floor((now + 0.5 - deadline) / interval) + 1);
      return true;
    },
  };
}

/**
 * Automatic resolution, in a few stable steps. It ignores the opening
 * bake, needs repeated slow frames before acting, then waits before it
 * may step down again. It never steps back up during a session: resizing
 * a canvas back and forth is exactly the sort of driver churn this is
 * meant to avoid. Changing the quality setting starts it fresh.
 */
export function createAdaptiveResolution(quality = "otomatis") {
  const profile = visualProfile(quality);
  const steps = [1, 0.85, 0.72, 0.62];
  let step = 0;
  let warmup = 12;
  let slowFrames = 0;
  let cooldown = 0;
  return {
    get scale() {
      return steps[step];
    },
    get step() {
      return step;
    },
    reset() {
      step = 0;
      warmup = 12;
      slowFrames = 0;
      cooldown = 0;
    },
    observe({ workMs = 0, intervalMs = 0, targetMs = 1000 / 30 } = {}) {
      if (!profile.adaptive || step >= steps.length - 1) return false;
      if (warmup > 0) {
        warmup--;
        return false;
      }
      if (cooldown > 0) {
        cooldown--;
        return false;
      }
      const slow =
        workMs > Math.max(14, targetMs * 0.58) ||
        (intervalMs > 0 && intervalMs > targetMs * 1.38);
      slowFrames = slow ? slowFrames + 1 : Math.max(0, slowFrames - 2);
      if (slowFrames < 8) return false;
      step++;
      slowFrames = 0;
      cooldown = 45;
      return true;
    },
  };
}

/**
 * Whether the isometric office loop should exist at all, and whether it
 * may paint. A hidden tab or a large panel stops the loop completely.
 * Inside a 360° room the simulation keeps living so people really walk
 * through the room, but the office canvas underneath is never painted.
 */
export function visualLoopState({
  hidden = false,
  panelPaused = false,
  interiorActive = false,
} = {}) {
  if (hidden || panelPaused) return { runLoop: false, renderOffice: false };
  return { runLoop: true, renderOffice: !interiorActive };
}
