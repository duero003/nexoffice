// Idle work for the office warmup. The first frame is painted live and
// sharp; baked tiles, furniture sprites, the walking sheet, and the full
// office history arrive afterwards in slices the browser says it has
// room for. Safari still has no requestIdleCallback in some versions, so
// the fallback is a short timer with the same small budget.

export interface IdleSlice {
  didTimeout: boolean;
  timeRemaining: () => number;
}

export function scheduleIdle(
  callback: (slice: IdleSlice) => void,
  timeout = 500,
): () => void {
  if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(
      (deadline) => callback({
        didTimeout: deadline.didTimeout,
        timeRemaining: () => deadline.timeRemaining(),
      }),
      { timeout },
    );
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(() => {
    const started = performance.now();
    callback({
      didTimeout: false,
      timeRemaining: () => Math.max(0, 8 - (performance.now() - started)),
    });
  }, 16);
  return () => clearTimeout(id);
}
