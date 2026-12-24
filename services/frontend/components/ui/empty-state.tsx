'use client';
import { Button } from '@/components/ui';
import { cn } from '@/lib/utils';
import React from 'react';

interface EmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: {
    label: string;
    onClick: () => void;
  };
  /** Two or three short "how to get started" steps, shown as a numbered path. */
  steps?: string[];
  /** Draws the list's own frame when the note replaces a whole list. */
  framed?: boolean;
}

/** A quiet, unboxed note where a list would be: what is missing and what to do next. */
export function EmptyState({ icon, title, description, action, steps, framed }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-3 px-6 py-12 text-center',
        framed && 'rounded-lg border border-border bg-card'
      )}
    >
      <span aria-hidden className="text-muted-foreground [&_svg]:size-6">
        {icon}
      </span>
      <div className="space-y-1">
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="mx-auto max-w-md text-sm text-muted-foreground">{description}</p>
      </div>
      {steps && steps.length > 0 ? (
        <ol className="list-decimal space-y-1 pl-5 text-left text-sm text-muted-foreground">
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      ) : null}
      {action ? (
        <Button className="mt-1" size="sm" onPress={action.onClick} variant="secondary">
          {action.label}
        </Button>
      ) : null}
    </div>
  );
}
