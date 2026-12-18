export type VisualQuality = "otomatis" | "ringan" | "tajam";

export interface VisualProfile {
  fps: number;
  idleFps: number;
  peopleFps: number;
  maxDpr: number;
  maxPixels: number;
  bakeScale: number;
  adaptive: boolean;
  antialias: boolean;
  powerPreference: WebGLPowerPreference;
}

export interface FramePacer {
  readonly interval: number;
  reset(now?: number): void;
  due(now: number): boolean;
}

export interface AdaptiveResolution {
  readonly scale: number;
  readonly step: number;
  reset(): void;
  observe(sample?: { workMs?: number; intervalMs?: number; targetMs?: number }): boolean;
}

export const VISUAL_QUALITY_STORAGE_KEY: string;
export function normalizeVisualQuality(value: unknown): VisualQuality;
export function visualProfile(quality: VisualQuality): VisualProfile;
export function canvasPixelRatio(options?: {
  quality?: VisualQuality;
  width?: number;
  height?: number;
  devicePixelRatio?: number;
  adaptiveScale?: number;
}): number;
export function createFramePacer(fps: number): FramePacer;
export function createAdaptiveResolution(quality?: VisualQuality): AdaptiveResolution;
export function visualLoopState(options?: {
  hidden?: boolean;
  panelPaused?: boolean;
  interiorActive?: boolean;
}): { runLoop: boolean; renderOffice: boolean };
