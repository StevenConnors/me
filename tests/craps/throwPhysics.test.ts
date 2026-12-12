import { describe, expect, it } from 'vitest';

import {
  createDefaultSweetThrow,
  evaluateSwipeThrow,
  OVERPOWER_THRESHOLD,
  SHORT_POWER_THRESHOLD,
} from '@/lib/craps/throwPhysics';

describe('Craps Pokémon GO-style swipe throw physics', () => {
  it('classifies a weak slow swipe as a short roll that does not reach the backwall', () => {
    const res = evaluateSwipeThrow({
      dx: 6,
      dy: -65,
      durationMs: 420,
      peakSpeedPxPerMs: 0.2,
      surfaceHeight: 320,
    });
    expect(res.outcome).toBe('short');
    expect(res.power).toBeLessThan(SHORT_POWER_THRESHOLD);
    expect(res.peakZ).toBeGreaterThan(-3.0);
    expect(res.foulCallout).toMatch(/short roll/i);
  });

  it('classifies a medium confident swipe as a valid sweet-spot throw hitting the backwall', () => {
    const res = evaluateSwipeThrow({
      dx: 38,
      dy: -165,
      durationMs: 210,
      peakSpeedPxPerMs: 0.95,
      surfaceHeight: 320,
    });
    expect(res.outcome).toBe('valid');
    expect(res.power).toBeGreaterThanOrEqual(SHORT_POWER_THRESHOLD);
    expect(res.power).toBeLessThanOrEqual(OVERPOWER_THRESHOLD);
    expect(res.peakZ).toBeCloseTo(-3.02, 2);
    expect(res.wallImpactX).toBeGreaterThan(0);
    expect(res.foulCallout).toBeNull();
  });

  it('steers left vs right based on swipe direction', () => {
    const leftThrow = evaluateSwipeThrow({
      dx: -90,
      dy: -170,
      durationMs: 200,
      peakSpeedPxPerMs: 0.9,
      surfaceHeight: 320,
    });
    const rightThrow = evaluateSwipeThrow({
      dx: 90,
      dy: -170,
      durationMs: 200,
      peakSpeedPxPerMs: 0.9,
      surfaceHeight: 320,
    });
    expect(leftThrow.outcome).toBe('valid');
    expect(rightThrow.outcome).toBe('valid');
    expect(leftThrow.aimAngleRad).toBeLessThan(0);
    expect(leftThrow.wallImpactX).toBeLessThan(0);
    expect(rightThrow.aimAngleRad).toBeGreaterThan(0);
    expect(rightThrow.wallImpactX).toBeGreaterThan(0);
  });

  it('classifies an overpowered fast swipe as dice flying off the table', () => {
    const res = evaluateSwipeThrow({
      dx: 10,
      dy: -290,
      durationMs: 110,
      peakSpeedPxPerMs: 2.8,
      surfaceHeight: 320,
    });
    expect(res.outcome).toBe('off_table');
    expect(res.power).toBeGreaterThan(OVERPOWER_THRESHOLD);
    expect(res.offTableExit).toBe('back');
    expect(res.peakZ).toBeLessThan(-5);
    expect(res.foulCallout).toMatch(/off the table/i);
  });

  it('detects off-table exit over the side rails when aimed sharply sideways with heat', () => {
    const res = evaluateSwipeThrow({
      dx: -180,
      dy: -160,
      durationMs: 140,
      peakSpeedPxPerMs: 1.7,
      surfaceHeight: 300,
    });
    expect(res.outcome).toBe('off_table');
    expect(res.offTableExit).toBe('left');
    expect(res.wallImpactX).toBeLessThan(-4);
  });

  it('creates a valid spectator throw trajectory', () => {
    const res = createDefaultSweetThrow(3.14);
    expect(res.outcome).toBe('valid');
    expect(res.peakZ).toBe(-3.02);
  });
});
