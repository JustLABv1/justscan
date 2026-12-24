import { ParticleField } from '@/components/ui/particle-field';

/**
 * Decorative particles and a soft brand glow behind a public page's hero. Uses
 * theme tokens, so it follows light and dark mode. Place it first inside a
 * `relative` page.
 */
export function PublicBackdrop() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[38rem] overflow-hidden"
    >
      <div className="absolute left-1/2 top-[-16rem] size-[44rem] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,color-mix(in_oklab,var(--chart-1)_18%,transparent),transparent)] blur-2xl" />
      <ParticleField
        density={1.8}
        className="absolute inset-0 text-chart-1 [mask-image:linear-gradient(to_bottom,black_45%,transparent)]"
      />
    </div>
  );
}
