export type MotionPreference = "hidup" | "dikurangi";
export type MotionKind = "fast" | "base" | "panel" | "exit" | "chrome";

export const MOTION_STORAGE_KEY: string;
export const MOTION_DURATIONS: Readonly<Record<MotionKind, number>>;
export function normalizeMotionPreference(value: unknown): MotionPreference;
export function motionIsReduced(preference: MotionPreference, systemReduced?: boolean): boolean;
export function motionDuration(kind: MotionKind, reduced?: boolean): number;
export function easeOutCubic(value: number): number;
export function bubbleMotion(options?: {
  now?: number;
  startedAt?: number;
  until?: number;
  reduced?: boolean;
}): { alpha: number; scale: number; rise: number; moving: boolean };
export function typingDotOffsets(now?: number, reduced?: boolean): number[];
