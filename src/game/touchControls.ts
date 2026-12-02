export interface VirtualJoystickOutput {
  moveX: number;
  moveY: number;
  knobX: number;
  knobY: number;
  rawRatio: number;
  lookOnly: boolean;
  aimAngle?: number;
}

/**
 * Computes mobile-friendly virtual joystick output from raw thumb delta:
 * - Inner deadzone [0, deadzoneRatio): zero move & zero aim jitter.
 * - Look-only ring [deadzoneRatio, lookRingRatio]: rotates facing direction without stepping.
 * - Walk zone (lookRingRatio, 1]: progressive power curve for fine positioning + full speed at rim.
 */
export function computeVirtualJoystickVector(
  dx: number,
  dy: number,
  maxR: number,
  deadzoneRatio = 0.1,
  lookRingRatio = 0.22,
): VirtualJoystickOutput {
  if (maxR <= 0) {
    return { moveX: 0, moveY: 0, knobX: 0, knobY: 0, rawRatio: 0, lookOnly: false };
  }

  const dist = Math.hypot(dx, dy);
  const clampedDist = Math.min(maxR, dist);
  const rawRatio = clampedDist / maxR;

  if (dist <= 0.0001 || rawRatio < deadzoneRatio) {
    return {
      moveX: 0,
      moveY: 0,
      knobX: dist > 0.0001 ? (dx / dist) * clampedDist * 0.5 : 0,
      knobY: dist > 0.0001 ? (dy / dist) * clampedDist * 0.5 : 0,
      rawRatio,
      lookOnly: false,
    };
  }

  const ux = dx / dist;
  const uy = dy / dist;
  const knobX = ux * clampedDist;
  const knobY = uy * clampedDist;
  const aimAngle = Math.atan2(uy, ux);

  if (rawRatio <= lookRingRatio) {
    return {
      moveX: 0,
      moveY: 0,
      knobX,
      knobY,
      rawRatio,
      lookOnly: true,
      aimAngle,
    };
  }

  const walkSpan = Math.max(0.05, 1 - lookRingRatio);
  const linear = Math.min(1, (rawRatio - lookRingRatio) / walkSpan);
  const curvedMag = Math.pow(linear, 1.22);

  return {
    moveX: ux * curvedMag,
    moveY: uy * curvedMag,
    knobX,
    knobY,
    rawRatio,
    lookOnly: false,
    aimAngle,
  };
}

/**
 * Clamps floating joystick anchor shift within maxAnchorShift so touching
 * anywhere in the corner capture zone centers comfortably under the thumb.
 */
export function computeFloatingAnchorOffset(
  touchDx: number,
  touchDy: number,
  maxAnchorShift = 22,
): { anchorX: number; anchorY: number } {
  if (maxAnchorShift <= 0) return { anchorX: 0, anchorY: 0 };
  const dist = Math.hypot(touchDx, touchDy);
  if (dist <= 0.0001) return { anchorX: 0, anchorY: 0 };
  const clamped = Math.min(maxAnchorShift, dist);
  return {
    anchorX: (touchDx / dist) * clamped,
    anchorY: (touchDy / dist) * clamped,
  };
}

/**
 * Softly snaps an angle toward the nearest 8-way cardinal/diagonal direction (45° octants).
 * Locks steadily near each octant center with mild hysteresis, while easing smoothly
 * across sector transitions so thumb rotation feels continuous rather than jerky.
 */
export function snapAngleSoft8Way(
  rawAngle: number,
  prevAngle?: number,
): number {
  const STEP = Math.PI / 4;
  let octIdx = Math.round(rawAngle / STEP);
  if (typeof prevAngle === 'number' && Number.isFinite(prevAngle)) {
    const prevIdx = Math.round(prevAngle / STEP);
    const prevCenter = prevIdx * STEP;
    const diffPrev = Math.abs(
      Math.atan2(Math.sin(rawAngle - prevCenter), Math.cos(rawAngle - prevCenter)),
    );
    if (diffPrev <= STEP * 0.58) {
      octIdx = prevIdx;
    }
  }
  const octAngle = Math.atan2(Math.sin(octIdx * STEP), Math.cos(octIdx * STEP));
  const delta = Math.atan2(Math.sin(rawAngle - octAngle), Math.cos(rawAngle - octAngle));
  const norm = Math.min(1, Math.abs(delta) / (STEP * 0.58));
  if (norm <= 0.55) {
    return octAngle;
  }
  const t = (norm - 0.55) / 0.45;
  const smooth = t * t * (3 - 2 * t);
  const adjusted = octAngle + Math.sign(delta) * smooth * (STEP * 0.28);
  return Math.atan2(Math.sin(adjusted), Math.cos(adjusted));
}

export interface ActionButtonAimOptions {
  eightWay?: boolean;
  prevAngle?: number;
}

/**
 * Computes aim angle when sliding the right thumb while holding the action button.
 * Returns undefined if within minDragPx so normal hold-to-mine stays rock-steady.
 * When `opts.eightWay` is enabled, smoothly biases toward the 8 cardinal/diagonal directions.
 */
export function computeActionButtonAimAngle(
  rawDx: number,
  rawDy: number,
  forceLandscape: boolean,
  minDragPx = 10,
  opts?: ActionButtonAimOptions,
): number | undefined {
  const dx = forceLandscape ? rawDy : rawDx;
  const dy = forceLandscape ? -rawDx : rawDy;
  if (Math.hypot(dx, dy) < minDragPx) return undefined;
  const rawAngle = Math.atan2(dy, dx);
  return opts?.eightWay ? snapAngleSoft8Way(rawAngle, opts.prevAngle) : rawAngle;
}

