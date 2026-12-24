'use client';

import { type ReactNode } from 'react';
import { DashboardPanel } from '@/components/dashboard/dashboard-panel';
import { cn } from '@/lib/utils';
import { Label, ListBox, Select } from '@/components/ui';

export function DashboardChartPanel({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  description: string;
  actions: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <DashboardPanel aria-label={title} className={cn('flex flex-col p-5', className)}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-medium">{title}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
        </div>
        {actions}
      </div>
      {children}
    </DashboardPanel>
  );
}

export function ChartRangeSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { id: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <Select
      aria-label={label}
      value={value}
      onChange={(value) => onChange(String(value))}
      className="w-36"
    >
      <Label className="sr-only">{label}</Label>
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {options.map((option) => (
            <ListBox.Item key={option.id} id={option.id}>
              {option.label}
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}
