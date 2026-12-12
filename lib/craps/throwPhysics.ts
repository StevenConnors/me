export type ThrowOutcome = 'short' | 'valid' | 'off_table';

export type OffTableExit = 'back' | 'left' | 'right' | null;

export interface SwipeThrowInput {
  dx: number;
  dy: number;
  durationMs: number;
  peakSpeedPxPerMs: number;
  surfaceHeight: number;
}

export interface ThrowTrajectory {
  /** Normalized strength: < 0.34 short, 0.34..0.92 valid sweet spot, > 0.92 off table */
  power: number;
  /** Lateral aim angle in radians (-0.65 left .. +0.65 right) */
  aimAngleRad: number;
  /** Resulting table physics outcome */
  outcome: ThrowOutcome;
  /** Which rail the dice flew over when outcome === 'off_table' */
  offTableExit: OffTableExit;
  /** Live HUD label during drag */
  zoneLabel: 'Too Soft' | 'Sweet Spot' | 'Too Strong!';
  /** Callout shown for foul throws */
  foulCallout: string | null;
  /** X coordinate along the table where dice hit the backwall or exit */
  wallImpactX: number;
  /** Furthest Z coordinate reached (backwall is at -3.15, shooter is at +2.35) */
  peakZ: number;
  /** Peak arc height above felt */
  arcHeight: number;
  /** Total 3D animation duration in ms */
  flightDurationMs: number;
  /** Landing center X after backwall rebound (for valid rolls) or short stop */
  landCenterX: number;
  /** Landing center Z after backwall rebound (for valid rolls) or short stop */
  landCenterZ: number;
  /** Spin multiplier driven by swipe speed */
  spinFactor: number;
}

export const SHORT_POWER_THRESHOLD = 0.34;
export const OVERPOWER_THRESHOLD = 0.92;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Evaluate a Pokémon GO-style upward swipe into 3D craps throw physics:
 * speed + distance + lateral direction -> trajectory, backwall impact, and foul checks.
 */
export function evaluateSwipeThrow(input: SwipeThrowInput): ThrowTrajectory {
  const safeHeight = Math.max(120, input.surfaceHeight);
  const upwardPx = Math.max(0, -input.dy);
  const safeDuration = Math.max(30, input.durationMs);
  const avgSpeed = upwardPx / safeDuration; // px/ms
  const effectiveSpeed = Math.max(avgSpeed, input.peakSpeedPxPerMs * 0.92);

  // Combine normalized drag distance (0..1+) and release velocity (px/ms)
  // Typical sweet-spot swipe on mobile (180px) or desktop (340px):
  // ~45%-78% of canvas height at 0.55..1.45 px/ms -> power ~0.48..0.82
  const distanceFactor = upwardPx / (safeHeight * 0.82);
  const speedFactor = effectiveSpeed / 1.85;
  const rawPower = distanceFactor * 0.52 + speedFactor * 0.62;
  const power = Math.round(clamp(rawPower, 0.05, 1.55) * 1000) / 1000;

  // Lateral direction angle from dx / upwardPx
  const rawAngle = Math.atan2(input.dx, Math.max(40, upwardPx));
  const aimAngleRad = Math.round(clamp(rawAngle, -0.68, 0.68) * 1000) / 1000;

  // Project aim from shooter z=+2.35 toward backwall z=-3.15 (travel ~5.5 units)
  const projectedX = Math.tan(aimAngleRad) * 4.8;
  const wallImpactX = Math.round(clamp(projectedX, -2.85, 2.85) * 100) / 100;

  let outcome: ThrowOutcome = 'valid';
  let offTableExit: OffTableExit = null;
  let zoneLabel: ThrowTrajectory['zoneLabel'] = 'Sweet Spot';
  let foulCallout: string | null = null;

  if (power < SHORT_POWER_THRESHOLD) {
    outcome = 'short';
    zoneLabel = 'Too Soft';
    foulCallout =
      'Short Roll! Dice did not reach the pyramid backwall — no roll, swipe stronger!';
  } else if (power > OVERPOWER_THRESHOLD) {
    outcome = 'off_table';
    zoneLabel = 'Too Strong!';
    if (aimAngleRad < -0.34) {
      offTableExit = 'left';
      foulCallout =
        'Dice Off the Table (Left Rail)! Too much heat — no roll, stickman returns the dice.';
    } else if (aimAngleRad > 0.34) {
      offTableExit = 'right';
      foulCallout =
        'Dice Off the Table (Right Rail)! Too much heat — no roll, stickman returns the dice.';
    } else {
      offTableExit = 'back';
      foulCallout =
        'Dice Off the Table (Over the Backwall)! Way too strong — no roll, ease up on the flick!';
    }
  } else if (power > 0.68 && Math.abs(aimAngleRad) > 0.5) {
    outcome = 'off_table';
    zoneLabel = 'Too Strong!';
    offTableExit = aimAngleRad < 0 ? 'left' : 'right';
    foulCallout =
      offTableExit === 'left'
        ? 'Dice Flew Over the Left Rail! Aim toward the backwall — no roll, shoot again!'
        : 'Dice Flew Over the Right Rail! Aim toward the backwall — no roll, shoot again!';
  }

  if (outcome === 'short') {
    const t = clamp(power / SHORT_POWER_THRESHOLD, 0.15, 0.96);
    const stopZ = 2.0 - t * 3.4; // stops well short of -3.15 backwall
    const landX = clamp(Math.tan(aimAngleRad) * (2.35 - stopZ) * 0.75, -2.4, 2.4);
    return {
      power,
      aimAngleRad,
      outcome,
      offTableExit: null,
      zoneLabel,
      foulCallout,
      wallImpactX: Math.round(landX * 100) / 100,
      peakZ: Math.round(stopZ * 100) / 100,
      arcHeight: Math.round((0.85 + t * 0.65) * 100) / 100,
      flightDurationMs: Math.round(1050 + t * 250),
      landCenterX: Math.round(landX * 100) / 100,
      landCenterZ: Math.round(stopZ * 100) / 100,
      spinFactor: Math.round((0.45 + t * 0.35) * 100) / 100,
    };
  }

  if (outcome === 'off_table') {
    const excess = clamp((power - OVERPOWER_THRESHOLD) / 0.5, 0.15, 1);
    const exitX =
      offTableExit === 'left'
        ? -5.6
        : offTableExit === 'right'
          ? 5.6
          : clamp(projectedX * 1.35, -4.6, 4.6);
    const exitZ = offTableExit === 'back' ? -6.2 - excess * 1.4 : -2.6;
    return {
      power,
      aimAngleRad,
      outcome,
      offTableExit,
      zoneLabel,
      foulCallout,
      wallImpactX: Math.round(exitX * 100) / 100,
      peakZ: Math.round(exitZ * 100) / 100,
      arcHeight: Math.round((2.65 + excess * 1.1) * 100) / 100,
      flightDurationMs: 1350,
      landCenterX: Math.round(exitX * 100) / 100,
      landCenterZ: Math.round(exitZ * 100) / 100,
      spinFactor: 1.85,
    };
  }

  // Valid sweet-spot throw: hits pyramid backwall at z=-3.02 and rebounds onto felt
  const normalizedSweet = clamp(
    (power - SHORT_POWER_THRESHOLD) / (OVERPOWER_THRESHOLD - SHORT_POWER_THRESHOLD),
    0,
    1,
  );
  // Stronger valid throws rebound slightly further back toward center of felt
  const reboundZ = -1.65 + normalizedSweet * 1.55;
  // Rebound bounces laterally off the angled pyramids
  const reboundX = clamp(wallImpactX * 0.62, -1.95, 1.95);
  const flightDurationMs = Math.round(1680 - normalizedSweet * 300);

  return {
    power,
    aimAngleRad,
    outcome: 'valid',
    offTableExit: null,
    zoneLabel: 'Sweet Spot',
    foulCallout: null,
    wallImpactX,
    peakZ: -3.02,
    arcHeight: Math.round((1.55 + normalizedSweet * 0.95) * 100) / 100,
    flightDurationMs,
    landCenterX: Math.round(reboundX * 100) / 100,
    landCenterZ: Math.round(reboundZ * 100) / 100,
    spinFactor: Math.round((0.9 + normalizedSweet * 0.55) * 100) / 100,
  };
}

/**
 * Default sweet-spot trajectory for remote spectators (or keyboard throw fallback)
 * when another player threw the dice.
 */
export function createDefaultSweetThrow(seed: number): ThrowTrajectory {
  const angle = Math.sin(seed * 1.13) * 0.22;
  const wallX = Math.round(clamp(Math.tan(angle) * 4.8, -1.6, 1.6) * 100) / 100;
  return {
    power: 0.64,
    aimAngleRad: Math.round(angle * 1000) / 1000,
    outcome: 'valid',
    offTableExit: null,
    zoneLabel: 'Sweet Spot',
    foulCallout: null,
    wallImpactX: wallX,
    peakZ: -3.02,
    arcHeight: 1.95,
    flightDurationMs: 1480,
    landCenterX: Math.round(wallX * 0.55 * 100) / 100,
    landCenterZ: Math.round((-0.55 + Math.cos(seed) * 0.45) * 100) / 100,
    spinFactor: 1.15,
  };
}
