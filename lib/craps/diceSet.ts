export type DieFace = 1 | 2 | 3 | 4 | 5 | 6;

export type SwipeDirection = 'up' | 'down' | 'left' | 'right';

export interface DieOrientation {
  top: DieFace;
  front: DieFace;
  right: DieFace;
}

export interface DicePairSet {
  left: DieOrientation;
  right: DieOrientation;
  presetName: string;
  vibeNote: string;
}

export interface DiceSetPreset {
  id: string;
  name: string;
  tagline: string;
  left: DieOrientation;
  right: DieOrientation;
}

/**
 * Standard right-handed Vegas casino die:
 * +X = 3, -X = 4, +Y = 1, -Y = 6, +Z = 2, -Z = 5.
 * Opposite faces always sum to 7.
 */
export function oppositeFace(face: DieFace): DieFace {
  return (7 - face) as DieFace;
}

const LOCAL_NORMALS: Record<DieFace, readonly [number, number, number]> = {
  1: [0, 1, 0],
  6: [0, -1, 0],
  2: [0, 0, 1],
  5: [0, 0, -1],
  3: [1, 0, 0],
  4: [-1, 0, 0],
};

function cross(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalToFace(n: readonly [number, number, number]): DieFace {
  if (n[1] === 1) return 1;
  if (n[1] === -1) return 6;
  if (n[2] === 1) return 2;
  if (n[2] === -1) return 5;
  if (n[0] === 1) return 3;
  return 4;
}

/**
 * Computes the unique valid right-handed `right` face given `top` and `front`.
 * In world space, right = top × front (since +Y × +Z = +X).
 */
export function createDieOrientation(top: DieFace, front: DieFace): DieOrientation {
  if (top === front || top === oppositeFace(front)) {
    throw new Error(`Invalid die orientation: top=${top} and front=${front} cannot coincide or be opposite.`);
  }
  const rightNormal = cross(LOCAL_NORMALS[top], LOCAL_NORMALS[front]);
  return {
    top,
    front,
    right: normalToFace(rightNormal),
  };
}

/**
 * Rotates a die 90 degrees in the direction of a shooter's swipe.
 * Preserves opposite-face sum = 7 and casino die chirality.
 */
export function rotateDieOrientation(
  o: DieOrientation,
  direction: SwipeDirection,
): DieOrientation {
  switch (direction) {
    case 'up':
      // Swipe away from shooter: front rolls onto top, bottom rolls onto front
      return {
        top: o.front,
        front: oppositeFace(o.top),
        right: o.right,
      };
    case 'down':
      // Swipe toward shooter: back rolls onto top, top rolls onto front
      return {
        top: oppositeFace(o.front),
        front: o.top,
        right: o.right,
      };
    case 'right':
      // Swipe right: left rolls onto top, top rolls onto right
      return {
        top: oppositeFace(o.right),
        front: o.front,
        right: o.top,
      };
    case 'left':
      // Swipe left: right rolls onto top, top rolls onto left
      return {
        top: o.right,
        front: o.front,
        right: oppositeFace(o.top),
      };
  }
}

export function swapDiceOrder(pair: DicePairSet): DicePairSet {
  return {
    left: pair.right,
    right: pair.left,
    presetName: 'Custom Set',
    vibeNote: 'Swapped left & right dice — fresh mojo.',
  };
}

/**
 * Returns a valid orientation whose `top` face equals `targetTop`.
 */
export function orientationForTopFace(targetTop: DieFace): DieOrientation {
  const defaultFront: Record<DieFace, DieFace> = {
    1: 2,
    2: 6,
    3: 2,
    4: 2,
    5: 1,
    6: 5,
  };
  return createDieOrientation(targetTop, defaultFront[targetTop]);
}

function worldDirOfFace(
  face: DieFace,
  o: DieOrientation,
): [number, number, number] {
  if (face === o.right) return [1, 0, 0];
  if (face === oppositeFace(o.right)) return [-1, 0, 0];
  if (face === o.top) return [0, 1, 0];
  if (face === oppositeFace(o.top)) return [0, -1, 0];
  if (face === o.front) return [0, 0, 1];
  return [0, 0, -1];
}

/**
 * Returns the 3x3 rotation matrix columns [colX, colY, colZ] mapping local die space
 * (+X=3, +Y=1, +Z=2) to world space (+X=right, +Y=top, +Z=front).
 */
export function orientationToRotationColumns(o: DieOrientation): {
  x: [number, number, number];
  y: [number, number, number];
  z: [number, number, number];
} {
  return {
    x: worldDirOfFace(3, o),
    y: worldDirOfFace(1, o),
    z: worldDirOfFace(2, o),
  };
}

export const SUPERSTITIOUS_PRESETS: readonly DiceSetPreset[] = [
  {
    id: 'hardways',
    name: 'Hardways Set',
    tagline: '6s on top, 5s facing — classic Vegas rhythm',
    left: createDieOrientation(6, 5),
    right: createDieOrientation(6, 5),
  },
  {
    id: 'three_v',
    name: '3-V Set',
    tagline: '3s on top forming a V — hunting 6s & 8s',
    left: createDieOrientation(3, 6),
    right: createDieOrientation(3, 2),
  },
  {
    id: 'all_sevens',
    name: 'All-7s Set',
    tagline: '1 & 6 on top — come-out natural hunter',
    left: createDieOrientation(1, 2),
    right: createDieOrientation(6, 5),
  },
  {
    id: 'two_v',
    name: '2-V Set',
    tagline: '2s on top — smooth on-axis toss',
    left: createDieOrientation(2, 3),
    right: createDieOrientation(2, 4),
  },
];

export const DEFAULT_DICE_SET: DicePairSet = {
  left: SUPERSTITIOUS_PRESETS[0].left,
  right: SUPERSTITIOUS_PRESETS[0].right,
  presetName: SUPERSTITIOUS_PRESETS[0].name,
  vibeNote: SUPERSTITIOUS_PRESETS[0].tagline,
};
