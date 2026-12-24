'use client';

import { useEffect, useRef } from 'react';

import { cn } from '@/lib/utils';

export type FindingsLevel = 'critical' | 'high' | 'medium' | 'low' | 'unknown';

type Dot = {
  level: number;
  /** Position within its level. */
  index: number;
  /** Direction on the unit sphere and distance from the centre. */
  x: number;
  y: number;
  z: number;
  radius: number;
  phase: number;
  /** 0 is scattered, 1 has arrived. */
  arrived: number;
  pace: number;
};

/** From the core outwards: the worse a finding, the closer to the centre and the larger. */
const SHELLS: { level: FindingsLevel; token: string; from: number; to: number; size: number }[] = [
  { level: 'critical', token: '--severity-critical', from: 0.05, to: 0.26, size: 2.5 },
  { level: 'high', token: '--severity-high', from: 0.38, to: 0.56, size: 1.7 },
  { level: 'medium', token: '--severity-medium', from: 0.66, to: 0.78, size: 1.35 },
  { level: 'low', token: '--severity-low', from: 0.9, to: 1, size: 1.2 },
  { level: 'unknown', token: '--muted-foreground', from: 1.1, to: 1.16, size: 1 },
];
/** Index of the shell for `rest`: dots without a finding, around everything else. */
const REST = SHELLS.length;
const REST_SHELL = { from: 0.94, to: 1.04, size: 1.15 };
/** Up to this many findings, each one glows, so it stands out from the rest. */
const GLOW_LIMIT = 60;
const MAX_DOTS = 2400;
const CLEAN_DOTS = 420;
const TURN = Math.PI * 2;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const TILT = 0.38;
const COS_TILT = Math.cos(TILT);
const SIN_TILT = Math.sin(TILT);
/** Trail length per shell, as an angle; outer shells cover more way per degree. */
const TRAIL = [0.5, 0.42, 0.3, 0.22, 0.14, 0.16];

/** `counts` follow the shells, with the rest at the end. */
function buildDots(counts: number[]): Dot[] {
  const total = counts.reduce((sum, count) => sum + count, 0);
  const scale = total > MAX_DOTS ? MAX_DOTS / total : 1;
  // Without findings a calm outer shell remains.
  const shown = total === 0 ? [0, 0, 0, CLEAN_DOTS] : counts;
  return shown.flatMap((count, level) => {
    const amount = count === 0 ? 0 : Math.max(1, Math.round(count * (total === 0 ? 1 : scale)));
    const { from, to } = SHELLS[level] ?? REST_SHELL;
    return Array.from({ length: amount }, (_, index) => {
      // Evenly spread over the sphere, so a shell looks full with few dots, too.
      const y = 1 - (2 * (index + 0.5)) / amount;
      const ring = Math.sqrt(1 - y * y);
      const angle = index * GOLDEN_ANGLE + level;
      return {
        level,
        index,
        x: Math.cos(angle) * ring,
        y,
        z: Math.sin(angle) * ring,
        radius: from + Math.random() * (to - from),
        phase: Math.random() * TURN,
        arrived: 0,
        pace: 0.014 + Math.random() * 0.022,
      };
    });
  });
}

/**
 * Every finding as one dot (above 2,400 in proportion), sorted into shells by
 * severity. Decorative: the numbers are written next to it. Rests off screen
 * and in hidden tabs, and stands still when reduced motion is requested.
 *
 * With `rest` the picture shows a whole, such as the packages of an image: the
 * dots without a finding form a pale shell around the ones that have one.
 */
export function FindingsGlobe({
  counts,
  rest = 0,
  highlight,
  pinned,
  className,
}: {
  counts: Record<FindingsLevel, number>;
  /** Brings one severity forward and dims the others. */
  highlight?: FindingsLevel | null;
  /** How many more dots there are without a finding. */
  rest?: number;
  /** Brings a single dot forward: the one at `index` of its level. */
  pinned?: { level: FindingsLevel; index: number } | null;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const focusRef = useRef({ highlight, pinned });
  const refreshRef = useRef<(() => void) | null>(null);
  const key = [...SHELLS.map((shell) => counts[shell.level]), rest].join(',');

  useEffect(() => {
    focusRef.current = { highlight, pinned };
    refreshRef.current?.();
  }, [highlight, pinned]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return undefined;

    const amounts = key.split(',').map(Number);
    const found = amounts.slice(0, REST).reduce((sum, amount) => sum + amount, 0);
    const clean = found === 0;
    const spotlight = amounts[REST] > 0 && found <= GLOW_LIMIT;
    const dots = buildDots(amounts);
    const sizeBoost = Math.min(1.9, Math.max(1, Math.sqrt(700 / Math.max(1, dots.length))));
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const strength = [...SHELLS, REST_SHELL].map(() => 1);
    let colors: string[] = [];
    let sprites: HTMLCanvasElement[] = [];
    let width = 0;
    let height = 0;
    let frame = 0;
    let last = 0;
    let time = 0;
    let lean = 0;
    let pointer = 0;
    let onScreen = true;

    const project = (dot: Dot, turn: number, radius: number, scale: number) => {
      const x = dot.x * Math.cos(turn) + dot.z * Math.sin(turn);
      const z = dot.z * Math.cos(turn) - dot.x * Math.sin(turn);
      const depth = z * COS_TILT + dot.y * SIN_TILT;
      const near = 1 / (1 + depth * radius * 0.32);
      return {
        left: width / 2 + x * radius * scale * near,
        top: height / 2 + (dot.y * COS_TILT - z * SIN_TILT) * radius * scale * near,
        near,
        depth,
      };
    };

    const draw = (still: boolean, step: number) => {
      const scale = Math.min(width * 0.44, height * 0.4);
      lean += (pointer * 0.7 - lean) * (still ? 1 : 0.05 * step);
      const focus = focusRef.current;
      strength.forEach((_, index) => {
        const level = SHELLS[index]?.level;
        const dimmed = focus.pinned || (focus.highlight && focus.highlight !== level);
        const wanted = dimmed ? 0.14 : 1;
        strength[index] += (wanted - strength[index]) * (still ? 1 : 0.12 * step);
      });
      // Inner shells turn faster than outer ones.
      const turns = strength.map((_, index) => time * (0.3 - index * 0.05) + lean);
      context.clearRect(0, 0, width, height);
      for (const dot of dots) {
        if (still) dot.arrived = 1;
        else dot.arrived += (1 - dot.arrived) * (1 - (1 - dot.pace) ** step);
        const shell = SHELLS[dot.level] ?? REST_SHELL;
        const isPinned =
          focus.pinned?.index === dot.index && focus.pinned.level === SHELLS[dot.level]?.level;
        const glows = !clean && (dot.level === 0 || isPinned || (spotlight && dot.level < REST));
        const breath = still ? 0 : Math.sin(time * 1.1 + dot.phase) * 0.012;
        const radius = (dot.radius + breath) * (1 + (1 - dot.arrived) * 1.5);
        const turn = turns[dot.level] + (1 - dot.arrived) * 1.8;
        const { left, top, near, depth } = project(dot, turn, radius, scale);
        const front = 0.5 - depth * 0.5;
        const alpha =
          (glows
            ? 0.8 + front * 0.2
            : dot.level === REST && !clean
              ? 0.12 + front * 0.4
              : 0.34 + front * 0.66) *
          dot.arrived *
          (isPinned ? 1 : strength[dot.level]);
        const size =
          shell.size *
          (dot.level < REST && spotlight ? 2 : sizeBoost) *
          (isPinned ? 1.5 : 1) *
          near ** 1.4 *
          (scale > 130 ? 1.12 : 0.82);
        if (glows) {
          const pulse = still ? 0.8 : 0.65 + 0.35 * Math.sin(time * 1.8 + dot.phase);
          const glow = size * (spotlight ? 8 : 11);
          context.globalAlpha = alpha * pulse * 0.7;
          context.drawImage(sprites[dot.level], left - glow / 2, top - glow / 2, glow, glow);
        }
        // A short trail along the orbit makes the shells readable.
        const tail = project(dot, turn - TRAIL[dot.level], radius, scale);
        const middle = project(dot, turn - TRAIL[dot.level] / 2, radius, scale);
        context.strokeStyle = colors[dot.level];
        context.lineWidth = size * 0.7;
        context.globalAlpha = alpha * 0.36;
        context.beginPath();
        context.moveTo(left, top);
        context.quadraticCurveTo(
          2 * middle.left - (left + tail.left) / 2,
          2 * middle.top - (top + tail.top) / 2,
          tail.left,
          tail.top
        );
        context.stroke();
        context.globalAlpha = alpha;
        context.fillStyle = colors[dot.level];
        context.beginPath();
        context.arc(left, top, size, 0, TURN);
        context.fill();
      }
      context.globalAlpha = 1;
    };

    const loop = (now: number) => {
      const step = last ? Math.min((now - last) / 16.7, 3) : 1;
      last = now;
      time += (step * 16.7) / 1000;
      draw(false, step);
      frame = window.requestAnimationFrame(loop);
    };
    const update = () => {
      window.cancelAnimationFrame(frame);
      last = 0;
      if (!width || !height) return;
      if (reducedMotion.matches) {
        pointer = 0;
        draw(true, 1);
      } else if (onScreen && !document.hidden) frame = window.requestAnimationFrame(loop);
    };
    const readColors = () => {
      const style = getComputedStyle(canvas);
      const token = (name: string) => style.getPropertyValue(name).trim() || style.color;
      colors = [...SHELLS.map((shell) => shell.token), '--muted-foreground'].map((name) =>
        clean ? style.color : token(name)
      );
      sprites = colors.slice(0, REST).map((color) => {
        const sprite = document.createElement('canvas');
        sprite.width = 48;
        sprite.height = 48;
        const paint = sprite.getContext('2d');
        if (paint) {
          paint.fillStyle = color;
          paint.fillRect(0, 0, 48, 48);
          const mask = paint.createRadialGradient(24, 24, 0, 24, 24, 24);
          mask.addColorStop(0, 'rgb(0 0 0 / 0.9)');
          mask.addColorStop(0.35, 'rgb(0 0 0 / 0.3)');
          mask.addColorStop(1, 'transparent');
          paint.globalCompositeOperation = 'destination-in';
          paint.fillStyle = mask;
          paint.fillRect(0, 0, 48, 48);
        }
        return sprite;
      });
      update();
    };
    const resize = () => {
      const box = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = box.width;
      height = box.height;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      update();
    };
    const movePointer = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') pointer = event.clientX / window.innerWidth - 0.5;
    };

    readColors();
    refreshRef.current = update;
    const sizes = new ResizeObserver(resize);
    sizes.observe(canvas);
    const visibility = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      update();
    });
    visibility.observe(canvas);
    const theme = new MutationObserver(readColors);
    theme.observe(document.documentElement, { attributeFilter: ['class', 'data-theme'] });
    window.addEventListener('pointermove', movePointer, { passive: true });
    document.addEventListener('visibilitychange', update);
    reducedMotion.addEventListener('change', update);
    return () => {
      window.cancelAnimationFrame(frame);
      refreshRef.current = null;
      sizes.disconnect();
      visibility.disconnect();
      theme.disconnect();
      window.removeEventListener('pointermove', movePointer);
      document.removeEventListener('visibilitychange', update);
      reducedMotion.removeEventListener('change', update);
    };
  }, [key]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className={cn('pointer-events-none size-full text-chart-1', className)}
    />
  );
}
