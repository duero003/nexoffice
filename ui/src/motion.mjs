// One motion language for the whole nexoffice shell (v0.3.4).
//
// This stays plain JavaScript on purpose: scripts/verify.mjs imports the
// exact same functions the browser bundle and the office canvas use, so
// the reduced-motion rules and the speech-bubble easing are tested, not
// merely described.
//
// The rules the rest of the interface follows:
// - CSS animates transform and opacity only. Nothing animates layout,
//   colour, shadow, or filter, so a sliding panel never asks the
//   browser to repaint the office canvas underneath it.
// - Entrances are a little longer than exits: a surface arrives with
//   some weight and leaves promptly, the way modern harness apps feel.
// - Reduced motion is not a lesser animation, it is no animation:
//   durations collapse to zero, surfaces swap at once, and the canvas
//   bubble stands still. The operating system's prefers-reduced-motion
//   always wins over the in-office setting.

export const MOTION_STORAGE_KEY = "nexoffice.motion.v1";

/** Milliseconds, shared by the CSS tokens in theme.css and the timers
 *  that keep a leaving surface mounted until its exit has played. */
export const MOTION_DURATIONS = Object.freeze({
  fast: 140,
  base: 220,
  panel: 300,
  exit: 180,
  chrome: 260,
});

export function normalizeMotionPreference(value) {
  return value === "dikurangi" ? "dikurangi" : "hidup";
}

/**
 * Whether motion is reduced right now. The system setting wins: a
 * person who asked their computer for less motion never has to ask
 * the office again, whatever the office setting says.
 */
export function motionIsReduced(preference, systemReduced = false) {
  return Boolean(systemReduced) || normalizeMotionPreference(preference) === "dikurangi";
}

/** The duration one kind of motion may take; zero when reduced. */
export function motionDuration(kind, reduced = false) {
  if (reduced) return 0;
  return MOTION_DURATIONS[kind] ?? MOTION_DURATIONS.base;
}

const clamp01 = (value) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));

/** Ease-out cubic: quick to arrive, gentle to settle. */
export function easeOutCubic(value) {
  const t = clamp01(value);
  return 1 - (1 - t) ** 3;
}

/**
 * How a speech bubble in the office canvas stands at one moment: it
 * pops in from a little below its place, holds still while it is read,
 * then fades where it stands. Only alpha, scale, and a few pixels of
 * rise change, and the moving windows are bounded, so the canvas can
 * stay on its idle cadence for the whole readable middle of a bubble.
 *
 * Times are the office clock's seconds. `moving` tells the render loop
 * this bubble is inside its entrance or exit window right now.
 */
export function bubbleMotion({ now = 0, startedAt = 0, until = 0, reduced = false } = {}) {
  if (reduced) return { alpha: 1, scale: 1, rise: 0, moving: false };
  const enter = MOTION_DURATIONS.base / 1000;
  const exit = MOTION_DURATIONS.exit / 1000;
  const age = now - startedAt;
  const left = until - now;
  const entered = easeOutCubic(age / enter);
  const leaving = clamp01(left / exit);
  return {
    alpha: Math.min(entered, leaving),
    // A small overshoot-free settle: 92% growing to full size.
    scale: 0.92 + 0.08 * entered,
    rise: (1 - entered) * 7,
    moving: (age >= 0 && age < enter) || (left > 0 && left < exit),
  };
}

/**
 * The three typing dots, as offsets in pixels. A slow sine per dot,
 * phased apart, so the canvas bubble and the chat indicator can share
 * one rhythm. Reduced motion keeps every dot on the baseline.
 */
export function typingDotOffsets(now = 0, reduced = false) {
  if (reduced) return [0, 0, 0];
  return [0, 1, 2].map((index) => {
    const wave = Math.sin((now * 2.4 - index * 0.55) * Math.PI);
    return -Math.max(0, wave) * 3;
  });
}
