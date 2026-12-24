'use client';

import { useEffect, useRef } from 'react';

import { cn } from '@/lib/utils';

/**
 * What the particles form. One shape per kind of work, so the picture says what
 * the scanner is doing: waiting, collecting layers, scanning them, sorting the
 * results, writing the report.
 */
export type HologramShape = 'orbit' | 'layers' | 'scan' | 'vortex' | 'report';

type Particle = {
  x: number;
  y: number;
  z: number;
  /** Fixed random numbers; every shape derives its own layout from them. */
  a: number;
  b: number;
  c: number;
  /** How fast the particle follows its target, so a change of shape ripples. */
  pull: number;
  /** Last position in a looping path, to notice the jump back to its start. */
  loop: number;
};

type Target = { x: number; y: number; z: number; alpha: number; glow: number; loop: number };

type Dust = { x: number; y: number; depth: number; angle: number };

const LAYERS = 6;
const LAYER_GAP = 0.3;
const LAYER_HALF = 0.82;
const TILT = 0.5;
const REPORT_LINES = [0.55, 0.95, 0.8, 0.95, 0.6, 0.9, 0.95, 0.7, 0.85, 0.4];
const ALPHA_STEPS = 10;
const TURN = Math.PI * 2;

const layerY = (layer: number) => (layer - (LAYERS - 1) / 2) * LAYER_GAP;
const fraction = (value: number) => value - Math.floor(value);
/** Height of the scan plane: eased at both ends, slightly past the stack. */
const planeY = (time: number) => Math.sin(time * 0.95) * (layerY(LAYERS - 1) + 0.16);

/** Distance from the centre to the outline of a layer: a square with soft corners. */
const outline = (angle: number) =>
  (Math.abs(Math.cos(angle)) ** 7 + Math.abs(Math.sin(angle)) ** 7) ** (-1 / 7);

/** A point on one layer: a crisp rim, and a grid of cells inside it. */
function layerPoint(p: Particle, index: number, out: Target) {
  out.y = layerY(index % LAYERS);
  if (p.a < 0.42) {
    const angle = p.c * TURN;
    const reach = outline(angle) * LAYER_HALF;
    out.x = Math.cos(angle) * reach;
    out.z = Math.sin(angle) * reach;
  } else {
    const cells = 13;
    out.x = ((Math.round(p.b * cells) / cells) * 2 - 1) * LAYER_HALF * 0.84;
    out.z = ((Math.round(p.c * cells) / cells) * 2 - 1) * LAYER_HALF * 0.84;
  }
}

function placeTarget(shape: HologramShape, p: Particle, index: number, time: number, out: Target) {
  out.alpha = 0.55;
  out.glow = 0;
  out.loop = 0;

  if (shape === 'orbit') {
    const core = p.a < 0.16;
    if (core) {
      // A small turning sphere: the scan that is waiting.
      const up = p.b * 2 - 1;
      const ring = Math.sqrt(1 - up * up) * 0.3;
      const angle = p.c * TURN + time * 0.9;
      out.x = Math.cos(angle) * ring;
      out.z = Math.sin(angle) * ring;
      out.y = up * 0.3;
      out.glow = 0.3;
      return;
    }
    const radius = 0.72 + p.b * p.b * 0.72;
    const angle = p.c * TURN + (time * 0.32) / radius;
    out.x = Math.cos(angle) * radius;
    out.z = Math.sin(angle) * radius;
    out.y = (p.a - 0.58) * 0.16 + Math.sin(angle * 2 + time * 0.6) * 0.05;
    // A bright arc travels round the ring, like a request waiting for its turn.
    const lead = fraction((angle - time * 0.9) / TURN + p.b * 0.06);
    out.glow = Math.min(1, lead * 14) * Math.max(0, 1 - lead * 4);
    out.alpha = 0.3 + p.a * 0.4;
    return;
  }

  if (shape === 'layers' || shape === 'scan') {
    layerPoint(p, index, out);
    if (shape === 'layers') {
      const courier = index % 5 === 0;
      if (courier) {
        // Couriers rain down and settle on their layer: data is still arriving.
        const loop = fraction(time * (0.16 + p.b * 0.12) + p.c);
        const fall = Math.min(1, loop / 0.72);
        const from = -2.1;
        out.y = from + (out.y - from) * (1 - (1 - fall) ** 2);
        out.loop = loop;
        out.glow = fall < 1 ? 0.75 : Math.max(0, 1 - (loop - 0.72) * 6);
        out.alpha = Math.min(1, loop * 8) * Math.min(1, (1 - loop) * 8) * 0.9;
      } else {
        const wave = fraction(time * 0.22 - (index % LAYERS) / LAYERS / 1.6);
        out.glow = Math.max(0, 1 - wave * 5) * 0.55;
      }
      return;
    }
    const distance = out.y - planeY(time);
    const near = Math.max(0, 1 - Math.abs(distance) / 0.2);
    out.glow = near;
    out.alpha = 0.32 + near * 0.6;
    // The plane lifts what it touches a little.
    out.y -= near * near * 0.04;
    return;
  }

  if (shape === 'vortex') {
    const loop = fraction(time * (0.07 + p.a * 0.05) + p.c);
    const radius = 0.1 + (1 - loop) ** 1.7 * 1.25 * (0.75 + p.b * 0.35);
    const arm = Math.floor(p.b * 3) / 3;
    const angle = arm * TURN + loop * 9 + time * 0.8 + (p.a - 0.5) * 0.9;
    out.x = Math.cos(angle) * radius;
    out.z = Math.sin(angle) * radius;
    out.y = -0.95 + loop * 2;
    out.loop = loop;
    out.glow = Math.max(0, loop - 0.55) * 1.9;
    out.alpha = Math.min(1, loop * 7) * Math.min(1, (1 - loop) * 7) * (0.35 + loop * 0.6);
    return;
  }

  // Report: a sheet with lines of text, written from top to bottom over and over.
  const width = 0.74;
  const height = 1.02;
  out.z = 0;
  if (p.a < 0.3) {
    const along = p.c * 2 - 1;
    const upright = p.b < height / (width + height);
    const near = fraction(p.b * 97) < 0.5 ? -1 : 1;
    out.x = upright ? near * width : along * width;
    out.y = upright ? along * height : near * height;
    out.alpha = 0.65;
    return;
  }
  const line = index % REPORT_LINES.length;
  const across = p.c * REPORT_LINES[line];
  const thickness = line === 0 ? 0.09 : 0.028;
  out.x = -width * 0.8 + across * width * 1.6;
  out.y = -height * 0.78 + line * 0.172 + (p.b - 0.5) * thickness;
  const written = fraction(time * 0.13) * (REPORT_LINES.length + 2.5);
  const behind = written - (line + across);
  out.alpha = behind > 0 ? 0.75 : 0.14;
  out.glow = behind > 0 ? Math.max(0, 1 - behind * 2.2) : 0;
}

/**
 * The container image as a hologram of particles. Decorative: the stage is
 * always written next to it. It rests off screen and in hidden tabs, and shows
 * one still frame per stage when reduced motion is requested.
 */
export function ScanHologram({ shape, className }: { shape: HologramShape; className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shapeRef = useRef(shape);
  const refreshRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    shapeRef.current = shape;
    refreshRef.current?.();
  }, [shape]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return undefined;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const glowSprite = document.createElement('canvas');
    const target: Target = { x: 0, y: 0, z: 0, alpha: 0, glow: 0, loop: 0 };
    let particles: Particle[] = [];
    let dust: Dust[] = [];
    let width = 0;
    let height = 0;
    let color = '';
    let bright = '';
    let frame = 0;
    let last = 0;
    let time = 0;
    let yaw = 0.6;
    let tilt = TILT;
    let lean = 0;
    let pointer = 0;
    let onScreen = true;

    // One path per color and opacity keeps thousands of particles to ~20 fills.
    let dim: number[][] = [];
    let lit: number[][] = [];

    const project = (x: number, y: number, z: number, scale: number) => {
      const turn = yaw + lean;
      const px = x * Math.cos(turn) + z * Math.sin(turn);
      const pz = z * Math.cos(turn) - x * Math.sin(turn);
      const depth = pz * Math.cos(tilt) + y * Math.sin(tilt);
      const perspective = 1 / (1 + depth * 0.2);
      return {
        x: width / 2 + px * scale * perspective,
        y: height * 0.47 + (y * Math.cos(tilt) - pz * Math.sin(tilt)) * scale * perspective,
        near: perspective,
      };
    };

    const tracePlane = (y: number, half: number, scale: number) => {
      context.beginPath();
      for (let i = 0; i < 120; i += 1) {
        const angle = (i / 120) * TURN;
        const reach = outline(angle) * half;
        const at = project(Math.cos(angle) * reach, y, Math.sin(angle) * reach, scale);
        if (i) context.lineTo(at.x, at.y);
        else context.moveTo(at.x, at.y);
      }
      context.closePath();
    };

    const draw = (still: boolean, step: number) => {
      const current = shapeRef.current;
      const scale = Math.min(width * 0.31, height * 0.29);
      const flat = current === 'report';
      const settle = still ? 1 : 1 - 0.95 ** step;

      if (flat) {
        // Face the reader, by the shorter way round.
        const front = Math.round(yaw / TURN) * TURN + (still ? 0.3 : Math.sin(time * 0.5) * 0.32);
        yaw += (front - yaw) * settle;
      } else if (still) yaw = 0.6;
      else yaw += 0.0042 * step;
      tilt += ((flat ? 0.12 : TILT) - tilt) * settle;
      lean += (pointer * 0.35 - lean) * settle;

      context.clearRect(0, 0, width, height);
      context.fillStyle = color;
      for (const speck of dust) {
        if (!still) {
          const speed = (0.05 + speck.depth * 0.14) * step;
          speck.x = (speck.x + Math.cos(speck.angle) * speed + width) % width;
          speck.y = (speck.y + Math.sin(speck.angle) * speed + height) % height;
        }
        context.globalAlpha = 0.1 + speck.depth * 0.28;
        const size = 0.7 + speck.depth * 1.3;
        context.beginPath();
        context.arc(speck.x, speck.y, size / 2, 0, TURN);
        context.fill();
      }

      // Ripples of dots on the floor the hologram stands on, fading outwards.
      for (let ring = 0; ring < 9; ring += 1) {
        const radius = 0.35 + ring * 0.2;
        const wave = 0.5 + 0.5 * Math.sin(ring * 0.9 - time * 1.6);
        const dots = Math.round(radius * 52);
        context.globalAlpha = (0.1 + wave * 0.3) * (1 - ring / 9);
        context.beginPath();
        for (let i = 0; i < dots; i += 1) {
          const angle = (i / dots) * TURN;
          const at = project(Math.cos(angle) * radius, 1.12, Math.sin(angle) * radius, scale);
          const size = 0.75 * at.near;
          context.moveTo(at.x + size, at.y);
          context.arc(at.x, at.y, size, 0, TURN);
        }
        context.fill();
      }

      dim = Array.from({ length: ALPHA_STEPS + 1 }, () => []);
      lit = Array.from({ length: ALPHA_STEPS + 1 }, () => []);
      const sprite = 18;
      particles.forEach((p, index) => {
        placeTarget(current, p, index, time, target);
        const restarted = target.loop < p.loop - 0.5;
        p.loop = target.loop;
        if (still || restarted) {
          p.x = target.x;
          p.y = target.y;
          p.z = target.z;
        } else {
          const follow = 1 - (1 - p.pull) ** step;
          p.x += (target.x - p.x) * follow;
          p.y += (target.y - p.y) * follow;
          p.z += (target.z - p.z) * follow;
        }
        const at = project(p.x, p.y, p.z, scale);
        const depthShade = Math.min(1.25, Math.max(0.35, (at.near - 0.72) * 2.1 + 0.35));
        const alpha = Math.min(1, (target.alpha + target.glow * 0.4) * depthShade);
        const size =
          (0.5 + p.b * 0.3 + target.glow * 0.4) * at.near ** 1.6 * (scale > 130 ? 1.25 : 1);
        const level = Math.round(alpha * ALPHA_STEPS);
        if (level > 0) (target.glow > 0.45 ? lit : dim)[level].push(at.x, at.y, size);
        if (target.glow > 0.6 && index % 3 === 0) {
          context.globalAlpha = (target.glow - 0.5) * 0.38 * Math.min(1, target.alpha * 1.5);
          context.drawImage(glowSprite, at.x - sprite / 2, at.y - sprite / 2, sprite, sprite);
        }
      });
      for (const [groups, fill] of [
        [dim, color],
        [lit, bright],
      ] as const) {
        context.fillStyle = fill;
        groups.forEach((points, level) => {
          if (!points.length) return;
          context.globalAlpha = level / ALPHA_STEPS;
          context.beginPath();
          for (let i = 0; i < points.length; i += 3) {
            const size = points[i + 2];
            context.moveTo(points[i] + size, points[i + 1]);
            context.arc(points[i], points[i + 1], size, 0, TURN);
          }
          context.fill();
        });
      }

      if (current === 'scan') {
        // A blade of light with a trail behind it, rather than a drawn frame.
        const y = planeY(time);
        const behind = Math.cos(time * 0.95) * -0.024;
        context.fillStyle = color;
        for (let i = 0; i < 6; i += 1) {
          tracePlane(y + behind * i * 1.6, LAYER_HALF + 0.12, scale);
          context.globalAlpha = 0.028 - i * 0.003;
          context.fill();
        }
        tracePlane(y, LAYER_HALF + 0.12, scale);
        context.strokeStyle = bright;
        context.lineWidth = 1;
        context.globalAlpha = 0.45;
        context.stroke();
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
        // A moment at which every shape reads well: plane on the stack, report half written.
        time = 4.2;
        pointer = 0;
        draw(true, 1);
      } else if (onScreen && !document.hidden) frame = window.requestAnimationFrame(loop);
    };
    const readColors = () => {
      const style = getComputedStyle(canvas);
      color = style.color;
      bright = style.getPropertyValue('--hologram-bright').trim() || color;
      glowSprite.width = 32;
      glowSprite.height = 32;
      const paint = glowSprite.getContext('2d');
      if (paint) {
        // Fade by masking: a gradient to `transparent` would pass through grey.
        paint.fillStyle = color;
        paint.fillRect(0, 0, 32, 32);
        const mask = paint.createRadialGradient(16, 16, 0, 16, 16, 16);
        mask.addColorStop(0, '#000');
        mask.addColorStop(1, 'transparent');
        paint.globalCompositeOperation = 'destination-in';
        paint.fillStyle = mask;
        paint.fillRect(0, 0, 32, 32);
      }
      update();
    };
    const resize = () => {
      const box = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const count = box.width * box.height > 150_000 ? 4200 : 1800;
      if (particles.length !== count) {
        particles = Array.from({ length: count }, (_, index) => {
          const angle = Math.random() * TURN;
          return (
            particles[index] ?? {
              // Starts scattered, so the first shape gathers itself.
              x: Math.cos(angle) * 2.4,
              y: (Math.random() - 0.5) * 2.6,
              z: Math.sin(angle) * 2.4,
              a: Math.random(),
              b: Math.random(),
              c: Math.random(),
              pull: 0.03 + Math.random() * 0.06,
              loop: 0,
            }
          );
        });
      }
      dust = Array.from({ length: Math.round((box.width * box.height) / 5000) }, () => ({
        x: Math.random() * box.width,
        y: Math.random() * box.height,
        depth: Math.random(),
        angle: Math.random() * TURN,
      }));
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
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className={cn(
        'pointer-events-none size-full text-chart-1 [--hologram-bright:#0b4f4a] dark:[--hologram-bright:#d5fff8]',
        className
      )}
    />
  );
}
