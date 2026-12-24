'use client';

import { useEffect, useRef } from 'react';

import { cn } from '@/lib/utils';

type Particle = {
  x: number;
  y: number;
  /** 0 is far away (small, faint, slow), 1 is close. */
  depth: number;
  angle: number;
  phase: number;
  offsetX: number;
  offsetY: number;
};

const LINK_DISTANCE = 110;
const POINTER_RADIUS = 130;

/**
 * Slowly drifting brand-coloured particles behind a hero. Decorative only: it
 * ignores the pointer for clicks, stops while off screen or in a hidden tab,
 * and draws a single still frame when reduced motion is requested.
 */
export function ParticleField({
  className,
  density = 1,
}: {
  className?: string;
  /** 1 is about one particle per 9,000 px². */
  density?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return undefined;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const pointer = { x: -9999, y: -9999 };
    let particles: Particle[] = [];
    let width = 0;
    let height = 0;
    let color = '';
    let frame = 0;
    let last = 0;
    let onScreen = true;

    const draw = (time: number) => {
      const step = last ? Math.min((time - last) / 16.7, 3) : 1;
      last = time;
      const moving = !reducedMotion.matches;
      context.clearRect(0, 0, width, height);
      context.fillStyle = color;
      context.strokeStyle = color;

      for (const particle of particles) {
        if (moving) {
          const speed = (0.06 + particle.depth * 0.18) * step;
          particle.x = (particle.x + Math.cos(particle.angle) * speed + width) % width;
          particle.y = (particle.y + Math.sin(particle.angle) * speed + height) % height;
          const dx = particle.x - pointer.x;
          const dy = particle.y - pointer.y;
          const distance = Math.hypot(dx, dy) || 1;
          const push = Math.max(0, 1 - distance / POINTER_RADIUS) * 26 * particle.depth;
          particle.offsetX += ((dx / distance) * push - particle.offsetX) * 0.06 * step;
          particle.offsetY += ((dy / distance) * push - particle.offsetY) * 0.06 * step;
        }
        const twinkle = moving ? 0.75 + 0.25 * Math.sin(time / 1400 + particle.phase) : 0.9;
        context.globalAlpha = (0.2 + particle.depth * 0.6) * twinkle;
        context.beginPath();
        context.arc(
          particle.x + particle.offsetX,
          particle.y + particle.offsetY,
          0.6 + particle.depth * 1.3,
          0,
          Math.PI * 2
        );
        context.fill();
      }

      // Only near particles are linked, which keeps the net loose and the loop short.
      const near = particles.filter((particle) => particle.depth > 0.55);
      context.lineWidth = 0.75;
      for (let i = 0; i < near.length; i += 1) {
        for (let j = i + 1; j < near.length; j += 1) {
          const ax = near[i].x + near[i].offsetX;
          const ay = near[i].y + near[i].offsetY;
          const bx = near[j].x + near[j].offsetX;
          const by = near[j].y + near[j].offsetY;
          const distance = Math.hypot(ax - bx, ay - by);
          if (distance > LINK_DISTANCE) continue;
          context.globalAlpha = (1 - distance / LINK_DISTANCE) * 0.22;
          context.beginPath();
          context.moveTo(ax, ay);
          context.lineTo(bx, by);
          context.stroke();
        }
      }
      context.globalAlpha = 1;
    };

    const loop = (time: number) => {
      draw(time);
      frame = window.requestAnimationFrame(loop);
    };
    const update = () => {
      window.cancelAnimationFrame(frame);
      last = 0;
      if (!width || !height) return;
      if (reducedMotion.matches) draw(0);
      else if (onScreen && !document.hidden) frame = window.requestAnimationFrame(loop);
    };
    const readColor = () => {
      color = getComputedStyle(canvas).color;
      update();
    };
    const resize = () => {
      const box = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const count = Math.min(240, Math.round(((box.width * box.height) / 9000) * density));
      particles = Array.from({ length: count }, (_, index) => {
        const existing = particles[index];
        return {
          x: existing ? (existing.x / width) * box.width : Math.random() * box.width,
          y: existing ? (existing.y / height) * box.height : Math.random() * box.height,
          depth: existing?.depth ?? Math.random(),
          angle: existing?.angle ?? Math.random() * Math.PI * 2,
          phase: existing?.phase ?? Math.random() * Math.PI * 2,
          offsetX: 0,
          offsetY: 0,
        };
      });
      width = box.width;
      height = box.height;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      update();
    };
    const movePointer = (event: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      pointer.x = event.clientX - box.left;
      pointer.y = event.clientY - box.top;
    };

    readColor();
    const sizes = new ResizeObserver(resize);
    sizes.observe(canvas);
    const visibility = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      update();
    });
    visibility.observe(canvas);
    const theme = new MutationObserver(readColor);
    theme.observe(document.documentElement, { attributeFilter: ['class', 'data-theme'] });
    window.addEventListener('pointermove', movePointer, { passive: true });
    document.addEventListener('visibilitychange', update);
    reducedMotion.addEventListener('change', update);

    return () => {
      window.cancelAnimationFrame(frame);
      sizes.disconnect();
      visibility.disconnect();
      theme.disconnect();
      window.removeEventListener('pointermove', movePointer);
      document.removeEventListener('visibilitychange', update);
      reducedMotion.removeEventListener('change', update);
    };
  }, [density]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className={cn('pointer-events-none size-full text-primary', className)}
    />
  );
}
