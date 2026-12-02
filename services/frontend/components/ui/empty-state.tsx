'use client';
import { Button, Card, Chip } from '@/components/ui';
import React from 'react';

import { SurfaceIcon } from '@/components/ui/surface-icon';

interface EmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  tone?: 'default' | 'accent' | 'success' | 'warning' | 'danger';
  eyebrow?: string;
  action?: {
    label: string;
    onClick: () => void;
  };
  /** Two or three short "how to get started" steps, shown as a numbered path. */
  steps?: string[];
}

export function EmptyState({
  icon,
  title,
  description,
  tone = 'accent',
  eyebrow,
  action,
  steps,
}: EmptyStateProps) {
  return (
    <Card className="surface-card rounded-xl border border-border">
      <Card.Content className="flex flex-col items-center gap-4 px-6 py-16 text-center">
        <SurfaceIcon icon={icon} tone={tone} size="lg" />
        <div className="space-y-2">
          {eyebrow ? (
            <div className="flex justify-center">
              <Chip color={tone} size="sm" variant="soft">
                {eyebrow}
              </Chip>
            </div>
          ) : null}
          <p className="text-base font-semibold text-foreground">{title}</p>
          <p className="mx-auto max-w-xl text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
        </div>
        {steps && steps.length > 0 ? (
          <ol className="flex flex-col gap-2 text-left text-sm sm:flex-row sm:gap-6">
            {steps.map((step, index) => (
              <li key={step} className="flex items-center gap-2 text-muted-foreground">
                <span
                  aria-hidden
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand/15 text-xs font-semibold text-brand"
                >
                  {index + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
        ) : null}
        {action ? (
          <Button className="mt-1" onPress={action.onClick} variant="secondary">
            {action.label}
          </Button>
        ) : null}
      </Card.Content>
    </Card>
  );
}
