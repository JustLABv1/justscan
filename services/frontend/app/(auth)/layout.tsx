import { ParticleField } from '@/components/ui/particle-field';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="auth-aurora-shell relative isolate overflow-hidden">
      <ParticleField
        density={1.4}
        className="absolute inset-0 -z-10 text-chart-1 [mask-image:radial-gradient(ellipse_at_center,black_45%,transparent_95%)]"
      />
      <div className="auth-aurora-center">{children}</div>
    </main>
  );
}
