import { describe, expect, it } from 'vitest';

import {
  createDieOrientation,
  DEFAULT_DICE_SET,
  oppositeFace,
  orientationForTopFace,
  orientationToRotationColumns,
  rotateDieOrientation,
  SUPERSTITIOUS_PRESETS,
  swapDiceOrder,
  type DieFace,
} from '@/lib/craps/diceSet';

function determinant(cols: {
  x: [number, number, number];
  y: [number, number, number];
  z: [number, number, number];
}): number {
  const { x, y, z } = cols;
  return (
    x[0] * (y[1] * z[2] - y[2] * z[1]) -
    y[0] * (x[1] * z[2] - x[2] * z[1]) +
    z[0] * (x[1] * y[2] - x[2] * y[1])
  );
}

describe('Craps 3D dice orientation & superstitious sets', () => {
  it('preserves right-handed SO(3) chirality across all 90-degree swipes', () => {
    let cur = createDieOrientation(1, 2);
    expect(cur).toEqual({ top: 1, front: 2, right: 3 });

    const dirs = ['up', 'right', 'down', 'left', 'up', 'up', 'left'] as const;
    for (const dir of dirs) {
      cur = rotateDieOrientation(cur, dir);
      expect(cur.top).not.toBe(cur.front);
      expect(cur.top).not.toBe(oppositeFace(cur.front));
      expect(cur.top).not.toBe(cur.right);
      expect(cur.front).not.toBe(cur.right);
      expect(determinant(orientationToRotationColumns(cur))).toBe(1);
    }

    // Four swipes in the same direction return to the starting orientation
    const start = cur;
    for (let i = 0; i < 4; i += 1) {
      cur = rotateDieOrientation(cur, 'up');
    }
    expect(cur).toEqual(start);
  });

  it('produces valid orientations for every landing top face 1..6', () => {
    const faces: DieFace[] = [1, 2, 3, 4, 5, 6];
    for (const f of faces) {
      const o = orientationForTopFace(f);
      expect(o.top).toBe(f);
      expect(determinant(orientationToRotationColumns(o))).toBe(1);
    }
  });

  it('validates all superstitious presets and supports swapping dice order', () => {
    for (const preset of SUPERSTITIOUS_PRESETS) {
      expect(determinant(orientationToRotationColumns(preset.left))).toBe(1);
      expect(determinant(orientationToRotationColumns(preset.right))).toBe(1);
    }

    const swapped = swapDiceOrder({
      ...DEFAULT_DICE_SET,
      left: createDieOrientation(3, 6),
      right: createDieOrientation(5, 1),
    });
    expect(swapped.left).toEqual(createDieOrientation(5, 1));
    expect(swapped.right).toEqual(createDieOrientation(3, 6));
  });
});
