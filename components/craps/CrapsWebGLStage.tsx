'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

import {
  DEFAULT_DICE_SET,
  orientationForTopFace,
  orientationToRotationColumns,
  rotateDieOrientation,
  SUPERSTITIOUS_PRESETS,
  swapDiceOrder,
  type DicePairSet,
  type DieFace,
  type DieOrientation,
  type SwipeDirection,
} from '@/lib/craps/diceSet';
import type { RollRecord } from '@/lib/craps/schemas';
import {
  createDefaultSweetThrow,
  evaluateSwipeThrow,
  type ThrowOutcome,
  type ThrowTrajectory,
} from '@/lib/craps/throwPhysics';

import styles from './craps.module.css';

interface CrapsWebGLStageProps {
  open: boolean;
  mode: 'setting' | 'rolling' | 'result';
  canRoll: boolean;
  isSubmitting: boolean;
  shooterName: string;
  point: number | null;
  lastRoll: RollRecord | null;
  diceSet: DicePairSet;
  activeThrowTrajectory: ThrowTrajectory | null;
  onChangeDiceSet: (next: DicePairSet) => void;
  onThrowDice: (trajectory: ThrowTrajectory) => void;
  onRollSettled: () => void;
  onResetToSetting: () => void;
  onClose: () => void;
}

const PIP_LAYOUTS: Record<DieFace, Array<[number, number]>> = {
  1: [[0.5, 0.5]],
  2: [
    [0.27, 0.27],
    [0.73, 0.73],
  ],
  3: [
    [0.27, 0.27],
    [0.5, 0.5],
    [0.73, 0.73],
  ],
  4: [
    [0.27, 0.27],
    [0.73, 0.27],
    [0.27, 0.73],
    [0.73, 0.73],
  ],
  5: [
    [0.27, 0.27],
    [0.73, 0.27],
    [0.5, 0.5],
    [0.27, 0.73],
    [0.73, 0.73],
  ],
  6: [
    [0.27, 0.24],
    [0.73, 0.24],
    [0.27, 0.5],
    [0.73, 0.5],
    [0.27, 0.76],
    [0.73, 0.76],
  ],
};

function createDieFaceTexture(face: DieFace): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Rich translucent casino ruby-red base
    const grad = ctx.createRadialGradient(
      size * 0.35,
      size * 0.3,
      size * 0.08,
      size * 0.5,
      size * 0.5,
      size * 0.75,
    );
    grad.addColorStop(0, '#ef3232');
    grad.addColorStop(0.55, '#b91c1c');
    grad.addColorStop(1, '#7f1111');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Subtle precision edge highlight
    ctx.strokeStyle = 'rgba(255, 195, 195, 0.36)';
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, size - 16, size - 16);

    // Subtle Vegas serial stamp on ace face
    if (face === 1) {
      ctx.fillStyle = 'rgba(246, 226, 161, 0.38)';
      ctx.font = 'bold 14px serif';
      ctx.textAlign = 'center';
      ctx.fillText('HOUSE CRAPS', size / 2, size - 24);
    }

    // Crisp recessed ivory pips
    const radius = face === 1 ? 30 : 22;
    for (const [nx, ny] of PIP_LAYOUTS[face]) {
      const cx = nx * size;
      const cy = ny * size;
      // Recessed outer ring shadow
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(55, 6, 6, 0.55)';
      ctx.fill();

      // Ivory pip fill
      const pipGrad = ctx.createRadialGradient(
        cx - radius * 0.25,
        cy - radius * 0.25,
        2,
        cx,
        cy,
        radius,
      );
      pipGrad.addColorStop(0, '#ffffff');
      pipGrad.addColorStop(0.8, '#f6f2e6');
      pipGrad.addColorStop(1, '#d6cfb8');
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = pipGrad;
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFeltTexture(): THREE.CanvasTexture {
  const width = 1024;
  const height = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.45,
      60,
      width * 0.5,
      height * 0.5,
      width * 0.65,
    );
    grad.addColorStop(0, '#166b4c');
    grad.addColorStop(0.55, '#0e4c35');
    grad.addColorStop(1, '#083021');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Subtle baize weave grain
    ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
    for (let y = 0; y < height; y += 6) {
      for (let x = (y % 12 === 0 ? 0 : 3); x < width; x += 6) {
        ctx.fillRect(x, y, 2, 2);
      }
    }

    // Authentic painted gold/cream craps layout lines on the 3D table felt
    ctx.strokeStyle = 'rgba(244, 214, 128, 0.55)';
    ctx.lineWidth = 5;
    ctx.strokeRect(56, 56, width - 112, height - 112);

    // Point boxes near far end
    const boxY = 120;
    const boxH = 170;
    const boxW = (width - 180) / 6;
    const labels = ['4', '5', 'SIX', 'EIGHT', '9', '10'];
    ctx.font = 'bold 46px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    labels.forEach((lbl, i) => {
      const bx = 90 + i * boxW;
      ctx.strokeStyle = 'rgba(244, 214, 128, 0.55)';
      ctx.lineWidth = 4;
      ctx.strokeRect(bx, boxY, boxW, boxH);
      ctx.fillStyle = 'rgba(255, 246, 214, 0.62)';
      ctx.fillText(lbl, bx + boxW / 2, boxY + boxH / 2);
    });

    // COME band
    ctx.strokeRect(90, 325, width - 180, 150);
    ctx.fillStyle = 'rgba(244, 214, 128, 0.34)';
    ctx.font = 'bold 74px Georgia, serif';
    ctx.fillText('C O M E', width / 2, 402);

    // FIELD band
    ctx.strokeRect(90, 505, width - 180, 140);
    ctx.fillStyle = 'rgba(255, 246, 214, 0.45)';
    ctx.font = 'bold 34px Georgia, serif';
    ctx.fillText('2  •  3  •  4  •  9  •  10  •  11  •  12', width / 2, 576);

    // PASS LINE near shooter
    ctx.strokeRect(90, 680, width - 180, 120);
    ctx.fillStyle = 'rgba(244, 214, 128, 0.48)';
    ctx.font = 'bold 44px Georgia, serif';
    ctx.fillText('P A S S   L I N E', width / 2, 742);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function orientationToQuaternion(o: DieOrientation, yawRad = 0): THREE.Quaternion {
  const cols = orientationToRotationColumns(o);
  const m = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(...cols.x),
    new THREE.Vector3(...cols.y),
    new THREE.Vector3(...cols.z),
  );
  const q = new THREE.Quaternion().setFromRotationMatrix(m);
  if (yawRad !== 0) {
    const yawQ = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      yawRad,
    );
    q.premultiply(yawQ);
  }
  return q;
}

function playDiceSound(kind: 'click' | 'throw' | 'settle', muted: boolean): void {
  if (muted || typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const triggerClick = (offset: number, freq: number, gainPeak: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + offset);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.42, now + offset + 0.055);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + offset + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.065);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.07);
    };

    if (kind === 'click') {
      triggerClick(0, 620, 0.07);
    } else if (kind === 'throw') {
      triggerClick(0.05, 520, 0.08);
      triggerClick(0.42, 340, 0.12); // pyramid backwall impact
      triggerClick(0.68, 460, 0.09); // first felt bounce
      triggerClick(0.92, 510, 0.06); // second felt bounce
      triggerClick(1.12, 560, 0.04); // settle
    } else {
      triggerClick(0, 740, 0.05);
    }

    window.setTimeout(() => {
      void ctx.close();
    }, 1500);
  } catch {
    // AudioContext optional
  }
}

interface RollAnimState {
  active: boolean;
  kind: ThrowOutcome;
  startTime: number;
  durationMs: number;
  arcHeight: number;
  spinFactor: number;
  targetDie1: DieFace;
  targetDie2: DieFace;
  startPos1: THREE.Vector3;
  startPos2: THREE.Vector3;
  wallPos1: THREE.Vector3;
  wallPos2: THREE.Vector3;
  endPos1: THREE.Vector3;
  endPos2: THREE.Vector3;
  startQuat1: THREE.Quaternion;
  startQuat2: THREE.Quaternion;
  endQuat1: THREE.Quaternion;
  endQuat2: THREE.Quaternion;
  spinAxis1: THREE.Vector3;
  spinAxis2: THREE.Vector3;
  settledNotified: boolean;
}

interface LiveAimPreview {
  dx: number;
  dy: number;
  trajectory: ThrowTrajectory;
}

export function CrapsWebGLStage({
  open,
  mode,
  canRoll,
  isSubmitting,
  shooterName,
  point,
  lastRoll,
  diceSet,
  activeThrowTrajectory,
  onChangeDiceSet,
  onThrowDice,
  onRollSettled,
  onResetToSetting,
  onClose,
}: CrapsWebGLStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [muted, setMuted] = useState(false);
  const [activeDie, setActiveDie] = useState<'left' | 'right'>('left');
  const [swipeFeedback, setSwipeFeedback] = useState<string | null>(null);
  const [foulNotice, setFoulNotice] = useState<{
    kind: 'short' | 'off_table';
    message: string;
  } | null>(null);
  const [liveAim, setLiveAim] = useState<LiveAimPreview | null>(null);
  const [swapAnimTick, setSwapAnimTick] = useState(0);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const onRollSettledRef = useRef(onRollSettled);
  onRollSettledRef.current = onRollSettled;

  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const diceSetRef = useRef<DicePairSet>(diceSet);
  diceSetRef.current = diceSet;

  const modeRef = useRef(mode);
  modeRef.current = mode;

  const activeThrowRef = useRef<ThrowTrajectory | null>(activeThrowTrajectory);
  activeThrowRef.current = activeThrowTrajectory;

  const swapAnimStartRef = useRef<number>(0);
  const rollAnimRef = useRef<RollAnimState | null>(null);
  const lastAnimatedRollIdRef = useRef<string | null>(null);
  const foulResetTimerRef = useRef<number | null>(null);

  const dragStartRef = useRef<{
    x: number;
    y: number;
    side: 'left' | 'right';
    time: number;
    surfaceHeight: number;
    samples: Array<{ x: number; y: number; t: number }>;
  } | null>(null);

  const showFeedback = useCallback((msg: string) => {
    setSwipeFeedback(msg);
  }, []);

  useEffect(() => {
    if (!open) return;
    const dialogEl = dialogRef.current;
    if (!dialogEl) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const isObscuredByRotatePrompt = () => {
      const promptEl = document.querySelector<HTMLElement>('[data-testid="landscape-prompt"]');
      return Boolean(promptEl && window.getComputedStyle(promptEl).display !== 'none');
    };

    const getFocusable = () =>
      Array.from(
        dialogEl.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );

    if (!isObscuredByRotatePrompt()) {
      const focusables = getFocusable();
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        dialogEl.focus();
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isObscuredByRotatePrompt()) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const items = getFocusable();
      if (items.length === 0) {
        event.preventDefault();
        dialogEl.focus();
        return;
      }

      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!dialogEl.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [open]);

  useEffect(() => {
    if (!swipeFeedback) return;
    const t = window.setTimeout(() => setSwipeFeedback(null), 1800);
    return () => window.clearTimeout(t);
  }, [swipeFeedback]);

  // Cleanup foul reset timer on unmount or close
  useEffect(() => {
    if (!open) {
      setLiveAim(null);
      setFoulNotice(null);
      if (foulResetTimerRef.current) {
        window.clearTimeout(foulResetTimerRef.current);
        foulResetTimerRef.current = null;
      }
    }
  }, [open]);

  // Trigger 3D physics roll animation whenever a new authoritative roll arrives
  useEffect(() => {
    if (!open || !lastRoll) return;
    if (mode !== 'rolling' && mode !== 'result') return;
    if (lastAnimatedRollIdRef.current === lastRoll.id) return;

    lastAnimatedRollIdRef.current = lastRoll.id;
    if (foulResetTimerRef.current) {
      window.clearTimeout(foulResetTimerRef.current);
      foulResetTimerRef.current = null;
    }
    setFoulNotice(null);
    setLiveAim(null);

    const d1 = Math.min(6, Math.max(1, lastRoll.die1)) as DieFace;
    const d2 = Math.min(6, Math.max(1, lastRoll.die2)) as DieFace;
    const seed = lastRoll.rollNumber * 1.37 + d1 * 0.71 + d2 * 0.43;
    const traj = activeThrowRef.current ?? createDefaultSweetThrow(seed);

    // Spread the two dice slightly around the shooter's aim trajectory & rebound center
    const wallX1 = Math.max(-2.95, Math.min(2.95, traj.wallImpactX - 0.55));
    const wallX2 = Math.max(-2.95, Math.min(2.95, traj.wallImpactX + 0.55));
    const endX1 = Math.max(-2.45, Math.min(2.45, traj.landCenterX - 0.62 + Math.sin(seed) * 0.2));
    const endZ1 = Math.max(-2.2, Math.min(1.4, traj.landCenterZ - 0.18 + Math.cos(seed * 1.3) * 0.28));
    const endX2 = Math.max(-2.45, Math.min(2.45, traj.landCenterX + 0.62 + Math.cos(seed * 0.9) * 0.2));
    const endZ2 = Math.max(-2.2, Math.min(1.4, traj.landCenterZ + 0.18 + Math.sin(seed * 1.7) * 0.28));

    rollAnimRef.current = {
      active: true,
      kind: 'valid',
      startTime: performance.now(),
      durationMs: traj.flightDurationMs,
      arcHeight: traj.arcHeight,
      spinFactor: traj.spinFactor,
      targetDie1: d1,
      targetDie2: d2,
      startPos1: new THREE.Vector3(-0.68, 0.38, 2.35),
      startPos2: new THREE.Vector3(0.68, 0.38, 2.35),
      wallPos1: new THREE.Vector3(wallX1, 0.92, -2.96),
      wallPos2: new THREE.Vector3(wallX2, 1.02, -2.96),
      endPos1: new THREE.Vector3(endX1, 0.38, endZ1),
      endPos2: new THREE.Vector3(endX2, 0.38, endZ2),
      startQuat1: orientationToQuaternion(diceSetRef.current.left),
      startQuat2: orientationToQuaternion(diceSetRef.current.right),
      endQuat1: orientationToQuaternion(
        orientationForTopFace(d1),
        Math.sin(seed) * 0.55,
      ),
      endQuat2: orientationToQuaternion(
        orientationForTopFace(d2),
        Math.cos(seed) * 0.65,
      ),
      spinAxis1: new THREE.Vector3(0.82, 0.35 + traj.aimAngleRad * 0.4, 0.45).normalize(),
      spinAxis2: new THREE.Vector3(-0.75, 0.4 - traj.aimAngleRad * 0.4, 0.52).normalize(),
      settledNotified: false,
    };
    playDiceSound('throw', mutedRef.current);

    if (webglUnavailable) {
      const timer = window.setTimeout(() => {
        playDiceSound('settle', mutedRef.current);
        onRollSettledRef.current();
      }, 1050);
      return () => window.clearTimeout(timer);
    }
  }, [open, mode, lastRoll, webglUnavailable]);

  // Trigger swap arc animation
  useEffect(() => {
    if (swapAnimTick > 0) {
      swapAnimStartRef.current = performance.now();
    }
  }, [swapAnimTick]);

  // Mount Three.js WebGL Craps Table scene
  useEffect(() => {
    if (!open) return;
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    setWebglUnavailable(false);
    const width = Math.max(240, container.clientWidth);
    const height = Math.max(120, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#06150f');
    scene.fog = new THREE.Fog('#06150f', 9, 19);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 40);
    camera.position.set(0, 3.6, 5.4);
    camera.lookAt(0, 0.25, 0.8);

    // Casino overhead lighting
    const hemiLight = new THREE.HemisphereLight('#fff4d6', '#0b2d1f', 0.72);
    scene.add(hemiLight);

    const spot = new THREE.SpotLight('#fff5db', 68, 22, Math.PI * 0.38, 0.45, 1.4);
    spot.position.set(0.6, 8.2, 2.2);
    spot.castShadow = true;
    spot.shadow.mapSize.width = 1024;
    spot.shadow.mapSize.height = 1024;
    spot.shadow.bias = -0.0005;
    scene.add(spot);

    const rimLight = new THREE.PointLight('#f5c85b', 14, 14, 1.8);
    rimLight.position.set(-3.4, 3.5, -2.8);
    scene.add(rimLight);

    // 1. Emerald Baize Felt Surface
    const feltTexture = createFeltTexture();
    const feltGeo = new THREE.PlaneGeometry(7.2, 8.2);
    const feltMat = new THREE.MeshStandardMaterial({
      map: feltTexture,
      roughness: 0.88,
      metalness: 0.04,
    });
    const feltMesh = new THREE.Mesh(feltGeo, feltMat);
    feltMesh.rotation.x = -Math.PI / 2;
    feltMesh.receiveShadow = true;
    scene.add(feltMesh);

    // 2. Dark Mahogany Wood Rails + Brass Trim
    const woodMat = new THREE.MeshStandardMaterial({
      color: '#4a1f10',
      roughness: 0.35,
      metalness: 0.15,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: '#d9b34a',
      roughness: 0.28,
      metalness: 0.78,
    });

    const railConfigs: Array<[number, number, number, number, number, number]> = [
      [0, 0.65, -3.75, 7.8, 1.3, 0.55], // back rail
      [-3.75, 0.65, 0, 0.55, 1.3, 8.0], // left rail
      [3.75, 0.65, 0, 0.55, 1.3, 8.0], // right rail
      [0, 0.45, 3.85, 7.8, 0.9, 0.45], // near rail
    ];
    for (const [x, y, z, w, h, d] of railConfigs) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), woodMat);
      rail.position.set(x, y, z);
      rail.castShadow = true;
      rail.receiveShadow = true;
      scene.add(rail);
    }

    const brassTrim = new THREE.Mesh(new THREE.BoxGeometry(7.3, 0.07, 0.07), brassMat);
    brassTrim.position.set(0, 1.32, -3.48);
    scene.add(brassTrim);

    // 3. Iconic Diamond-Pyramid Rubber Backwall
    const rubberMat = new THREE.MeshStandardMaterial({
      color: '#8e1b24',
      roughness: 0.62,
      metalness: 0.08,
    });
    const backWallPlate = new THREE.Mesh(new THREE.BoxGeometry(6.95, 1.15, 0.14), rubberMat);
    backWallPlate.position.set(0, 0.58, -3.42);
    backWallPlate.receiveShadow = true;
    scene.add(backWallPlate);

    const pyramidGeo = new THREE.ConeGeometry(0.16, 0.22, 4);
    const pyramidGroup = new THREE.Group();
    for (let row = 0; row < 3; row += 1) {
      for (let col = -11; col <= 11; col += 1) {
        const pyr = new THREE.Mesh(pyramidGeo, rubberMat);
        pyr.rotation.x = Math.PI / 2;
        pyr.rotation.z = Math.PI / 4;
        pyr.position.set(col * 0.29, 0.24 + row * 0.34, -3.28);
        pyramidGroup.add(pyr);
      }
    }
    scene.add(pyramidGroup);

    // 4. Precision Casino Ruby-Red Dice (+X=3, -X=4, +Y=1, -Y=6, +Z=2, -Z=5)
    const faceOrder: DieFace[] = [3, 4, 1, 6, 2, 5];
    const dieTextures = faceOrder.map((f) => createDieFaceTexture(f));
    const dieMaterials = dieTextures.map(
      (tex) =>
        new THREE.MeshPhysicalMaterial({
          map: tex,
          roughness: 0.14,
          metalness: 0.04,
          clearcoat: 0.85,
          clearcoatRoughness: 0.1,
        }),
    );

    const dieGeo = new THREE.BoxGeometry(0.76, 0.76, 0.76);
    const leftDie = new THREE.Mesh(dieGeo, dieMaterials);
    leftDie.castShadow = true;
    leftDie.receiveShadow = true;
    leftDie.position.set(-0.68, 0.38, 2.35);
    leftDie.quaternion.copy(orientationToQuaternion(diceSetRef.current.left));
    scene.add(leftDie);

    const rightDie = new THREE.Mesh(dieGeo, dieMaterials);
    rightDie.castShadow = true;
    rightDie.receiveShadow = true;
    rightDie.position.set(0.68, 0.38, 2.35);
    rightDie.quaternion.copy(orientationToQuaternion(diceSetRef.current.right));
    scene.add(rightDie);

    // Subtle golden selection ring on the felt in setting mode
    const ringGeo = new THREE.RingGeometry(0.56, 0.65, 36);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#f0d27a',
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    });
    const leftRing = new THREE.Mesh(ringGeo, ringMat);
    leftRing.rotation.x = -Math.PI / 2;
    leftRing.position.set(-0.68, 0.015, 2.35);
    scene.add(leftRing);

    const rightRing = new THREE.Mesh(ringGeo, ringMat.clone());
    rightRing.rotation.x = -Math.PI / 2;
    rightRing.position.set(0.68, 0.015, 2.35);
    scene.add(rightRing);

    let rafId = 0;
    const camTargetPos = new THREE.Vector3(0, 3.6, 5.4);
    const camLookTarget = new THREE.Vector3(0, 0.25, 0.8);
    const currentLook = new THREE.Vector3(0, 0.25, 0.8);

    const animate = (now: number) => {
      rafId = window.requestAnimationFrame(animate);
      const roll = rollAnimRef.current;

      if (roll && roll.active) {
        leftRing.visible = false;
        rightRing.visible = false;

        const elapsed = now - roll.startTime;
        const t = Math.min(1, elapsed / roll.durationMs);

        const updateDie = (
          mesh: THREE.Mesh,
          startP: THREE.Vector3,
          wallP: THREE.Vector3,
          endP: THREE.Vector3,
          startQ: THREE.Quaternion,
          endQ: THREE.Quaternion,
          spinAxis: THREE.Vector3,
          phaseOffset: number,
        ) => {
          const lt = Math.min(1, Math.max(0, (t - phaseOffset) / (1 - phaseOffset)));

          if (roll.kind === 'off_table') {
            // Overpowered throw: dice rocket over the backwall or side rail and fall off the table!
            mesh.position.lerpVectors(startP, endP, lt);
            if (lt < 0.68) {
              const p = lt / 0.68;
              mesh.position.y = 0.38 + Math.sin(p * Math.PI * 0.85) * roll.arcHeight + p * 0.9;
            } else {
              const drop = (lt - 0.68) / 0.32;
              mesh.position.y = 1.45 - drop * drop * 4.4;
            }
            const spinQ = new THREE.Quaternion().setFromAxisAngle(
              spinAxis,
              lt * Math.PI * 7.5 * roll.spinFactor,
            );
            mesh.quaternion.copy(startQ).premultiply(spinQ);
            return;
          }

          if (roll.kind === 'short') {
            // Short roll: gentle arc that dies on the felt well before the pyramid backwall
            const easeOut = 1 - Math.pow(1 - lt, 2.2);
            mesh.position.lerpVectors(startP, endP, easeOut);
            const bounce =
              lt < 0.48
                ? Math.sin((lt / 0.48) * Math.PI) * roll.arcHeight
                : Math.abs(Math.sin(((lt - 0.48) / 0.52) * Math.PI * 1.8)) *
                  Math.pow(1 - (lt - 0.48) / 0.52, 1.8) *
                  0.45;
            mesh.position.y = 0.38 + bounce;
            const spinRemaining = Math.pow(1 - lt, 1.9) * Math.PI * 3.4 * roll.spinFactor;
            const tumbleQ = new THREE.Quaternion().setFromAxisAngle(spinAxis, spinRemaining);
            mesh.quaternion.copy(endQ).premultiply(tumbleQ);
            return;
          }

          // Valid sweet-spot craps throw:
          // Phase A (0 -> 0.42): Fly forward from shooter's hand to pyramid backwall
          // Phase B (0.42 -> 1.0): Rebound off backwall with 2 damped felt bounces & settle
          if (lt < 0.42) {
            const p = lt / 0.42;
            mesh.position.lerpVectors(startP, wallP, p);
            mesh.position.y = 0.38 + Math.sin(p * Math.PI) * roll.arcHeight + p * 0.52;
            const spinQ = new THREE.Quaternion().setFromAxisAngle(
              spinAxis,
              p * Math.PI * 4.8 * roll.spinFactor,
            );
            mesh.quaternion.copy(startQ).premultiply(spinQ);
          } else {
            const p = (lt - 0.42) / 0.58;
            const easeOut = 1 - Math.pow(1 - p, 2.4);
            mesh.position.lerpVectors(wallP, endP, easeOut);
            const bounce =
              Math.abs(Math.sin(p * Math.PI * 2.5)) *
              Math.pow(1 - p, 1.8) *
              (0.75 + roll.arcHeight * 0.2);
            mesh.position.y = 0.38 + bounce;

            const spinRemaining = Math.pow(1 - p, 2.2) * Math.PI * 3.8 * roll.spinFactor;
            const tumbleQ = new THREE.Quaternion().setFromAxisAngle(
              spinAxis,
              spinRemaining,
            );
            mesh.quaternion.copy(endQ).premultiply(tumbleQ);
          }
        };

        updateDie(
          leftDie,
          roll.startPos1,
          roll.wallPos1,
          roll.endPos1,
          roll.startQuat1,
          roll.endQuat1,
          roll.spinAxis1,
          0,
        );
        updateDie(
          rightDie,
          roll.startPos2,
          roll.wallPos2,
          roll.endPos2,
          roll.startQuat2,
          roll.endQuat2,
          roll.spinAxis2,
          0.03,
        );

        // Camera follows the dice toward the backwall then settles above the result
        if (roll.kind === 'off_table') {
          camTargetPos.set(roll.endPos1.x * 0.25, 5.2, 4.4);
          camLookTarget.set(roll.endPos1.x * 0.5, 0.8, Math.max(-4.5, roll.endPos1.z * 0.7));
        } else if (t < 0.5) {
          camTargetPos.set(roll.wallPos1.x * 0.18, 4.7, 4.9);
          camLookTarget.set(roll.wallPos1.x * 0.35, 0.3, -1.3);
        } else {
          const midX = (roll.endPos1.x + roll.endPos2.x) * 0.5;
          const midZ = (roll.endPos1.z + roll.endPos2.z) * 0.5;
          camTargetPos.set(midX * 0.35, 3.85, Math.min(3.5, midZ + 3.0));
          camLookTarget.set(midX * 0.75, 0.3, midZ);
        }

        if (t >= 1) {
          roll.active = false;
          if (roll.kind !== 'off_table') {
            leftDie.position.copy(roll.endPos1);
            rightDie.position.copy(roll.endPos2);
            leftDie.quaternion.copy(roll.endQuat1);
            rightDie.quaternion.copy(roll.endQuat2);
          }
          if (!roll.settledNotified) {
            roll.settledNotified = true;
            playDiceSound('settle', mutedRef.current);
            if (roll.kind === 'valid') {
              onRollSettledRef.current();
            }
          }
        }
      } else if (modeRef.current === 'setting') {
        leftRing.visible = true;
        rightRing.visible = true;

        // Smooth swap arc if shooter just reordered dice
        const swapElapsed = now - swapAnimStartRef.current;
        const swapping = swapAnimStartRef.current > 0 && swapElapsed < 320;
        if (swapping) {
          const p = swapElapsed / 320;
          const arc = Math.sin(p * Math.PI) * 0.45;
          leftDie.position.set(-0.68, 0.38 + arc, 2.35 - arc * 0.5);
          rightDie.position.set(0.68, 0.38 + arc * 0.7, 2.35 + arc * 0.5);
        } else {
          const hover = Math.sin(now * 0.003) * 0.025;
          leftDie.position.lerp(new THREE.Vector3(-0.68, 0.38 + hover, 2.35), 0.16);
          rightDie.position.lerp(new THREE.Vector3(0.68, 0.38 - hover, 2.35), 0.16);
        }

        const targetLeftQ = orientationToQuaternion(diceSetRef.current.left);
        const targetRightQ = orientationToQuaternion(diceSetRef.current.right);
        leftDie.quaternion.slerp(targetLeftQ, 0.22);
        rightDie.quaternion.slerp(targetRightQ, 0.22);

        camTargetPos.set(0, 3.05, 5.15);
        camLookTarget.set(0, 0.35, 1.55);
      } else {
        leftRing.visible = false;
        rightRing.visible = false;
        camTargetPos.set(0, 3.85, 2.7);
        camLookTarget.set(0, 0.3, -0.25);
      }

      camera.position.lerp(camTargetPos, 0.08);
      currentLook.lerp(camLookTarget, 0.09);
      camera.lookAt(currentLook);
      renderer?.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    const handleResize = () => {
      if (!container || !renderer) return;
      const w = Math.max(240, container.clientWidth);
      const h = Math.max(120, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    resizeObserver?.observe(container);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      resizeObserver?.disconnect();
      feltTexture.dispose();
      dieTextures.forEach((t) => t.dispose());
      dieMaterials.forEach((m) => m.dispose());
      feltGeo.dispose();
      feltMat.dispose();
      dieGeo.dispose();
      woodMat.dispose();
      brassMat.dispose();
      rubberMat.dispose();
      pyramidGeo.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      renderer?.dispose();
    };
  }, [open]);

  if (!open) return null;

  const rotateSide = (side: 'left' | 'right', dir: SwipeDirection) => {
    const next: DicePairSet =
      side === 'left'
        ? {
            ...diceSet,
            left: rotateDieOrientation(diceSet.left, dir),
            presetName: 'Custom Set',
            vibeNote: `Refaced Left Die (${dir}) — trust the rhythm.`,
          }
        : {
            ...diceSet,
            right: rotateDieOrientation(diceSet.right, dir),
            presetName: 'Custom Set',
            vibeNote: `Refaced Right Die (${dir}) — locked in.`,
          };
    onChangeDiceSet(next);
    playDiceSound('click', muted);
    showFeedback(
      `${side === 'left' ? 'Left' : 'Right'} die -> ${
        side === 'left' ? next.left.top : next.right.top
      } on top`,
    );
  };

  const handleSwapOrder = () => {
    onChangeDiceSet(swapDiceOrder(diceSet));
    setSwapAnimTick((n) => n + 1);
    playDiceSound('click', muted);
    showFeedback('Swapped Left & Right dice order');
  };

  const computePeakReleaseSpeed = (
    samples: Array<{ x: number; y: number; t: number }>,
    endX: number,
    endY: number,
    endT: number,
  ): number => {
    // Smooth release speed over the final ~90ms window (avoids 1-frame mouse spikes)
    const all = [...samples, { x: endX, y: endY, t: endT }];
    let anchor = all[0];
    for (let i = all.length - 1; i >= 0; i -= 1) {
      anchor = all[i];
      if (endT - anchor.t >= 85) break;
    }
    const dt = Math.max(35, endT - anchor.t);
    const dist = Math.hypot(endX - anchor.x, endY - anchor.y);
    return dist / dt;
  };

  const launchFoulThrow = (traj: ThrowTrajectory) => {
    if (foulResetTimerRef.current) {
      window.clearTimeout(foulResetTimerRef.current);
      foulResetTimerRef.current = null;
    }
    const kind = traj.outcome === 'off_table' ? 'off_table' : 'short';
    const d1 = diceSetRef.current.left.top;
    const d2 = diceSetRef.current.right.top;

    rollAnimRef.current = {
      active: true,
      kind,
      startTime: performance.now(),
      durationMs: traj.flightDurationMs,
      arcHeight: traj.arcHeight,
      spinFactor: traj.spinFactor,
      targetDie1: d1,
      targetDie2: d2,
      startPos1: new THREE.Vector3(-0.68, 0.38, 2.35),
      startPos2: new THREE.Vector3(0.68, 0.38, 2.35),
      wallPos1: new THREE.Vector3(traj.wallImpactX - 0.5, 0.9, traj.peakZ),
      wallPos2: new THREE.Vector3(traj.wallImpactX + 0.5, 0.95, traj.peakZ),
      endPos1: new THREE.Vector3(traj.landCenterX - 0.55, 0.38, traj.landCenterZ - 0.15),
      endPos2: new THREE.Vector3(traj.landCenterX + 0.55, 0.38, traj.landCenterZ + 0.15),
      startQuat1: orientationToQuaternion(diceSetRef.current.left),
      startQuat2: orientationToQuaternion(diceSetRef.current.right),
      endQuat1: orientationToQuaternion(orientationForTopFace(d1), 0.35),
      endQuat2: orientationToQuaternion(orientationForTopFace(d2), -0.4),
      spinAxis1: new THREE.Vector3(0.85, 0.3, 0.4).normalize(),
      spinAxis2: new THREE.Vector3(-0.75, 0.35, 0.5).normalize(),
      settledNotified: false,
    };

    playDiceSound('throw', muted);
    setFoulNotice({
      kind,
      message:
        traj.foulCallout ??
        (kind === 'off_table'
          ? 'Dice off the table! No roll — shoot again.'
          : 'Short roll! Hit the backwall — shoot again.'),
    });

    foulResetTimerRef.current = window.setTimeout(() => {
      if (rollAnimRef.current && rollAnimRef.current.kind !== 'valid') {
        rollAnimRef.current = null;
      }
      foulResetTimerRef.current = null;
    }, traj.flightDurationMs + 500);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== 'setting' || !canRoll) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer events that cannot be captured
    }
    // Cancel any lingering foul animation & timer immediately so shooter can re-throw right away
    if (foulResetTimerRef.current) {
      window.clearTimeout(foulResetTimerRef.current);
      foulResetTimerRef.current = null;
    }
    if (rollAnimRef.current && rollAnimRef.current.kind !== 'valid') {
      rollAnimRef.current = null;
    }
    setFoulNotice(null);

    const rect = e.currentTarget.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    const side: 'left' | 'right' = relX < rect.width / 2 ? 'left' : 'right';
    const now = performance.now();
    setActiveDie(side);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      side,
      time: now,
      surfaceHeight: rect.height || 260,
      samples: [{ x: e.clientX, y: e.clientY, t: now }],
    };
  };

  const isThrowSwipeGesture = (dx: number, dy: number): boolean =>
    dy < -52 && Math.abs(dy) > Math.abs(dx) * 0.85;

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== 'setting' || !canRoll || !dragStartRef.current) return;
    const start = dragStartRef.current;
    const now = performance.now();
    start.samples.push({ x: e.clientX, y: e.clientY, t: now });
    if (start.samples.length > 12) {
      start.samples.shift();
    }

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    // Show Pokémon GO-style live aim arc + power bar using the exact same throw threshold as release
    if (isThrowSwipeGesture(dx, dy)) {
      const peakSpeed = computePeakReleaseSpeed(start.samples, e.clientX, e.clientY, now);
      const trajectory = evaluateSwipeThrow({
        dx,
        dy,
        durationMs: Math.max(30, now - start.time),
        peakSpeedPxPerMs: peakSpeed,
        surfaceHeight: start.surfaceHeight,
      });
      setLiveAim({ dx, dy, trajectory });
    } else if (liveAim) {
      setLiveAim(null);
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartRef.current = null;
    setLiveAim(null);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic pointer events
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic pointer events
    }
    setLiveAim(null);
    if (mode !== 'setting' || !canRoll || !dragStartRef.current) return;
    const start = dragStartRef.current;
    dragStartRef.current = null;

    const now = performance.now();
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    const dt = Math.max(25, now - start.time);

    if (Math.max(absX, absY) < 22) return;

    // Wide horizontal swipe across the pair swaps left/right dice order
    if (absX > 125 && absX > absY * 1.8) {
      handleSwapOrder();
      return;
    }

    // Pokémon GO-style upward swipe throws the dice with real speed, strength & direction!
    if (isThrowSwipeGesture(dx, dy) && !isSubmitting) {
      const peakSpeed = computePeakReleaseSpeed(start.samples, e.clientX, e.clientY, now);
      const trajectory = evaluateSwipeThrow({
        dx,
        dy,
        durationMs: dt,
        peakSpeedPxPerMs: peakSpeed,
        surfaceHeight: start.surfaceHeight,
      });

      if (trajectory.outcome === 'short' || trajectory.outcome === 'off_table') {
        launchFoulThrow(trajectory);
        return;
      }

      showFeedback('Dice are flying!');
      onThrowDice(trajectory);
      return;
    }

    // Short directional swipe refaces the chosen die by 90 degrees
    if (absX > absY) {
      rotateSide(start.side, dx > 0 ? 'right' : 'left');
    } else {
      rotateSide(start.side, dy < 0 ? 'up' : 'down');
    }
  };

  const handleSurfaceKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (mode !== 'setting' || !canRoll || isSubmitting) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      showFeedback('Dice are flying!');
      onThrowDice(createDefaultSweetThrow(performance.now() * 0.001));
    }
  };

  return (
    <div
      className={styles.webglBackdrop}
      role="dialog"
      aria-modal="true"
      aria-label="3D Craps Dice Table"
      data-testid="craps-webgl-stage"
    >
      <div className={styles.webglModal} ref={dialogRef} tabIndex={-1}>
        <div className={styles.webglHeader}>
          <div>
            <div className={styles.webglEyebrow}>
              {mode === 'setting'
                ? 'Dice Are Out — Set Your Lucky Faces'
                : mode === 'rolling'
                  ? 'Dice In The Air!'
                  : `Roll #${lastRoll?.rollNumber ?? ''} Result`}
            </div>
            <div className={styles.webglSub}>
              Shooter: <strong>{shooterName}</strong> • Point:{' '}
              <strong>
                {mode === 'rolling'
                  ? 'Rolling...'
                  : point
                    ? `ON (${point})`
                    : 'OFF (Come-Out)'}
              </strong>
            </div>
          </div>

          <div className={styles.webglHeaderActions}>
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? 'Unmute dice sound' : 'Mute dice sound'}
            >
              {muted ? 'Sound Off' : 'Sound On'}
            </button>
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={onClose}
              aria-label="Close 3D dice table"
            >
              Back to Felt
            </button>
          </div>
        </div>

        {/* Interactive 3D WebGL Table Canvas */}
        <div
          className={styles.webglCanvasWrap}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onKeyDown={handleSurfaceKeyDown}
          tabIndex={mode === 'setting' && canRoll ? 0 : -1}
          aria-label={
            mode === 'setting' && canRoll
              ? '3D craps table swipe surface. Swipe upward to throw the dice with speed and direction, swipe sideways to reface or swap, or press Enter to shoot.'
              : '3D craps table view'
          }
          data-testid="webgl-swipe-surface"
        >
          {!webglUnavailable ? (
            <div ref={mountRef} className={styles.webglCanvasHost} />
          ) : (
            <div className={styles.webglFallback} data-testid="webgl-fallback-table">
              <div className={styles.webglFallbackFelt}>
                <div className={styles.webglFallbackWall}>PYRAMID BACKWALL</div>
                <div className={styles.webglFallbackDiceRow}>
                  <div className={styles.webglFallbackDie}>
                    <span>Left</span>
                    <strong>
                      {mode === 'result'
                        ? (lastRoll?.die1 ?? diceSet.left.top)
                        : mode === 'rolling'
                          ? '•'
                          : diceSet.left.top}
                    </strong>
                    <small>Front {diceSet.left.front}</small>
                  </div>
                  <div className={styles.webglFallbackDie}>
                    <span>Right</span>
                    <strong>
                      {mode === 'result'
                        ? (lastRoll?.die2 ?? diceSet.right.top)
                        : mode === 'rolling'
                          ? '•'
                          : diceSet.right.top}
                    </strong>
                    <small>Front {diceSet.right.front}</small>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Live Pokémon GO-style Swipe Trajectory Arc & Power Meter */}
          {liveAim && mode === 'setting' ? (
            <div className={styles.aimOverlay} aria-hidden="true" data-testid="webgl-aim-meter">
              <svg viewBox="0 0 200 120" className={styles.aimSvg}>
                <path
                  d={`M 100 112 Q ${100 + Math.max(-75, Math.min(75, liveAim.trajectory.aimAngleRad * 110))} ${
                    62 - Math.min(40, liveAim.trajectory.power * 34)
                  } ${100 + Math.max(-88, Math.min(88, liveAim.trajectory.wallImpactX * 26))} ${Math.max(
                    10,
                    104 - Math.min(92, liveAim.trajectory.power * 88),
                  )}`}
                  fill="none"
                  stroke={
                    liveAim.trajectory.outcome === 'off_table'
                      ? '#ef4444'
                      : liveAim.trajectory.outcome === 'short'
                        ? '#f59e0b'
                        : '#34d399'
                  }
                  strokeWidth="4"
                  strokeDasharray="7 5"
                  strokeLinecap="round"
                />
                <circle
                  cx={100 + Math.max(-88, Math.min(88, liveAim.trajectory.wallImpactX * 26))}
                  cy={Math.max(10, 104 - Math.min(92, liveAim.trajectory.power * 88))}
                  r="6"
                  fill={
                    liveAim.trajectory.outcome === 'off_table'
                      ? '#ef4444'
                      : liveAim.trajectory.outcome === 'short'
                        ? '#f59e0b'
                        : '#34d399'
                  }
                />
              </svg>
              <div className={styles.aimPowerPill}>
                <span
                  className={
                    liveAim.trajectory.outcome === 'off_table'
                      ? styles.aimLabelHot
                      : liveAim.trajectory.outcome === 'short'
                        ? styles.aimLabelSoft
                        : styles.aimLabelSweet
                  }
                >
                  {liveAim.trajectory.zoneLabel}
                </span>
                <div className={styles.aimPowerTrack}>
                  <div
                    className={styles.aimPowerFill}
                    style={{
                      width: `${Math.min(100, Math.round((liveAim.trajectory.power / 1.15) * 100))}%`,
                      background:
                        liveAim.trajectory.outcome === 'off_table'
                          ? '#ef4444'
                          : liveAim.trajectory.outcome === 'short'
                            ? '#f59e0b'
                            : '#34d399',
                    }}
                  />
                </div>
              </div>
            </div>
          ) : null}

          {/* Foul throw callout (Short Roll or Dice Off the Table) */}
          {foulNotice && mode === 'setting' ? (
            <div
              className={
                foulNotice.kind === 'off_table'
                  ? styles.foulBannerHot
                  : styles.foulBannerSoft
              }
              role="status"
              data-testid="webgl-foul-banner"
            >
              {foulNotice.message}
            </div>
          ) : null}

          {/* Live HUD overlay */}
          {mode === 'setting' ? (
            <div className={styles.webglHudTop}>
              <span className={styles.webglPill} data-testid="dice-set-readout">
                L: {diceSet.left.top}-up / {diceSet.left.front}-front &nbsp;|&nbsp; R:{' '}
                {diceSet.right.top}-up / {diceSet.right.front}-front
              </span>
              {swipeFeedback ? (
                <span className={styles.webglFeedbackPill}>{swipeFeedback}</span>
              ) : (
                <span className={styles.webglHintPill}>
                  Swipe UP to throw (aim &amp; speed count!) • Short swipe to reface • Wide swipe to swap
                </span>
              )}
            </div>
          ) : null}
        </div>

        {/* Result & Payout strip is strictly hidden until the 3D dice finish settling! */}
        {lastRoll && mode === 'result' ? (
          <div className={styles.webglResultOverlay} data-testid="webgl-roll-result">
            <div className={styles.webglResultHeader}>
              <span className={styles.webglResultBig}>
                {lastRoll.die1} + {lastRoll.die2} = {lastRoll.total}
              </span>
              <span className={styles.webglResultCallout}>{lastRoll.callout}</span>
            </div>
            {lastRoll.playerSummaries.length > 0 ? (
              <div className={styles.payoutRow} style={{ justifyContent: 'center' }}>
                {lastRoll.playerSummaries.map((ps) => {
                  const isWin = ps.profit >= 0;
                  return (
                    <span
                      key={ps.playerId}
                      className={isWin ? styles.payoutChipWin : styles.payoutChipLoss}
                    >
                      {ps.nickname}: {isWin ? `+$${ps.profit}` : `-$${Math.abs(ps.profit)}`}
                    </span>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Superstitious Dice-Setting Controls */}
        <div className={styles.webglFooter}>
          {mode === 'setting' && canRoll ? (
            <>
              <div className={styles.presetRow}>
                {SUPERSTITIOUS_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`${styles.quickPromptBtn} ${
                      diceSet.presetName === preset.name ? styles.presetBtnActive : ''
                    }`}
                    onClick={() => {
                      onChangeDiceSet({
                        left: preset.left,
                        right: preset.right,
                        presetName: preset.name,
                        vibeNote: preset.tagline,
                      });
                      playDiceSound('click', muted);
                      showFeedback(`${preset.name} locked in`);
                    }}
                  >
                    {preset.name}
                  </button>
                ))}
                <button
                  type="button"
                  className={styles.quickPromptBtn}
                  onClick={handleSwapOrder}
                  data-testid="swap-dice-order-btn"
                >
                  Swap L/R
                </button>
                <button
                  type="button"
                  className={styles.quickPromptBtn}
                  onClick={() => rotateSide('left', 'up')}
                  data-testid="reface-left-btn"
                >
                  Reface Left
                </button>
                <button
                  type="button"
                  className={styles.quickPromptBtn}
                  onClick={() => rotateSide('right', 'up')}
                  data-testid="reface-right-btn"
                >
                  Reface Right
                </button>
              </div>

              <div className={styles.webglThrowRow}>
                <span className={styles.rollSub}>
                  <strong>{diceSet.presetName}:</strong> {diceSet.vibeNote}{' '}
                  <span style={{ opacity: 0.75 }}>
                    (Active: {activeDie === 'left' ? 'Left' : 'Right'} die)
                  </span>
                </span>
                <span className={styles.swipePromptBadge} data-testid="swipe-to-roll-cue">
                  ↑ Swipe Up on Table to Roll
                </span>
              </div>
            </>
          ) : (
            <div className={styles.webglThrowRow}>
              <span className={styles.rollSub}>
                {mode === 'rolling'
                  ? 'Dice are tumbling across the felt...'
                  : canRoll
                    ? 'Ready for the next toss? Grab the dice to swipe again or head back to the felt.'
                    : `${shooterName} is shooting — live roll synced to every seat.`}
              </span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {canRoll && mode === 'result' ? (
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    disabled={isSubmitting}
                    onClick={onResetToSetting}
                    data-testid="webgl-set-again-btn"
                  >
                    Grab Dice &amp; Swipe Again
                  </button>
                ) : null}
                <button type="button" className={styles.secondaryBtn} onClick={onClose}>
                  Return to Board
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export { DEFAULT_DICE_SET };
