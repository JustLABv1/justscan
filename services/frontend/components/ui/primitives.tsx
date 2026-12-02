'use client';

import * as React from 'react';
import * as Aria from 'react-aria-components';
import { ChevronDown, ChevronLeft, ChevronRight, Search, X, Check, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Alert as PanelAlert, type AlertTone } from '@/components/panelui/alert';
import { Avatar as PanelAvatar } from '@/components/panelui/avatar';
import { Badge as PanelBadge, type BadgeVariant } from '@/components/panelui/badge';
import { Spinner as PanelSpinner } from '@/components/panelui/spinner';
import { Switch as PanelSwitch } from '@/components/panelui/switch';
import { Textarea as PanelTextarea } from '@/components/panelui/textarea';
import { Button, buttonVariants } from './button';
export { Button, buttonVariants };
export type { Key, SortDescriptor } from 'react-aria-components';
export { useFilter, parseColor } from 'react-aria-components';

import {
  Card as NovaCard,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from './card';
import { NOVA_INPUT } from './nova-styles';

type BoxProps = React.ComponentProps<'div'> & { variant?: string; orientation?: string };
function Box({ variant: _variant, orientation: _orientation, ...props }: BoxProps) {
  return <div {...props} />;
}
function part(tag: 'div' | 'span' | 'h3' | 'p', classes = '') {
  return function Part({ className, ...props }: React.ComponentProps<'div'>) {
    return React.createElement(tag, { ...props, className: cn(classes, className) });
  };
}
export const Card = Object.assign(
  function Card({
    variant: _variant,
    ...props
  }: React.ComponentProps<typeof NovaCard> & { variant?: string }) {
    return <NovaCard {...props} />;
  },
  {
    Header: CardHeader,
    Title: CardTitle,
    Description: CardDescription,
    Content: CardContent,
    Footer: CardFooter,
  }
);
export const Surface = Box;
export const Typography = {
  Paragraph: ({
    size: _size,
    color,
    className,
    ...props
  }: React.ComponentProps<'p'> & { size?: string; color?: string }) => (
    <p
      className={cn('leading-normal', color === 'muted' && 'text-muted-foreground', className)}
      {...props}
    />
  ),
};
export const Header = Aria.Header;
// Block by default: an inline label ignores the vertical margin from `space-y-*` parents.
export const Label = ({ className, ...props }: React.ComponentProps<typeof Aria.Label>) => (
  <Aria.Label
    data-slot="label"
    className={typeof className === 'function' ? className : cn('block', className)}
    {...props}
  />
);
export const Description = (props: React.ComponentProps<typeof Aria.Text>) => (
  <Aria.Text data-slot="description" slot="description" {...props} />
);
export const FieldError = Aria.FieldError;
export const Form = Aria.Form;
export const Toolbar = Aria.Toolbar;
export const EmptyState = Box;
export const ScrollShadow = ({
  className,
  hideScrollBar: _hide,
  orientation: _orientation,
  size: _size,
  visibility: _visibility,
  ...props
}: BoxProps & { hideScrollBar?: boolean; size?: number; visibility?: string }) => (
  <div className={cn('overflow-auto', className)} {...props} />
);
export function Separator({
  orientation = 'horizontal',
  className,
  variant: _variant,
  ...props
}: React.ComponentProps<typeof Aria.Separator> & { variant?: string }) {
  return (
    <Aria.Separator
      orientation={orientation}
      className={cn(
        orientation === 'vertical' ? 'w-px self-stretch bg-border' : 'h-px w-full bg-border',
        typeof className === 'string' && className
      )}
      {...props}
    />
  );
}
/**
 * A static label. It keeps the app's `color`/`size` call shape and draws the
 * PanelUI Badge: PanelUI's own Chip is a control (a toggle or a removable
 * value), and these labels are never pressed.
 */
const CHIP_BADGE_VARIANT: Record<string, BadgeVariant> = {
  default: 'secondary',
  accent: 'info',
  success: 'success',
  warning: 'warning',
  danger: 'destructive',
};
export const Chip = Object.assign(
  function Chip({
    color = 'default',
    size = 'md',
    variant = 'soft',
    className,
    ...props
  }: Omit<React.ComponentProps<'span'>, 'color'> & {
    color?: string;
    size?: string;
    variant?: string;
  }) {
    return (
      <PanelBadge
        {...props}
        size={size === 'lg' ? 'md' : 'sm'}
        variant={variant === 'outline' ? 'outline' : (CHIP_BADGE_VARIANT[color] ?? 'secondary')}
        className={className}
      />
    );
  },
  { Label: part('span') }
);
export const Badge = Object.assign(
  function Badge({
    children,
    content,
    className,
    color = 'danger',
    size: _size,
    placement: _placement,
    variant: _variant,
    ...props
  }: Omit<React.ComponentProps<'span'>, 'color'> & {
    content?: React.ReactNode;
    color?: string;
    size?: string;
    placement?: string;
    variant?: string;
  }) {
    const value = content ?? children;
    const tones: Record<string, string> = {
      danger: 'bg-destructive text-destructive-foreground',
      warning: 'bg-warning text-warning-foreground',
      success: 'bg-success text-white',
      accent: 'bg-primary text-primary-foreground',
    };
    return (
      <span
        className={cn(
          'absolute -right-1 -top-1 inline-flex items-center justify-center rounded-full ring-2 ring-background',
          value == null ? 'size-2' : 'h-4 min-w-4 px-1 text-xs font-medium',
          tones[color] ?? tones.accent,
          className
        )}
        {...props}
      >
        {value}
      </span>
    );
  },
  { Anchor: part('span', 'relative inline-flex') }
);
/** The PanelUI ring spinner; `sm` is the inline size, anything else the block size. */
export function Spinner({
  size = 'md',
  color: _color,
  className,
  'aria-label': ariaLabel,
}: {
  size?: string;
  color?: string;
  className?: string;
  'aria-label'?: string;
}) {
  return (
    <PanelSpinner
      size={size === 'sm' ? 'md' : 'lg'}
      label={ariaLabel ?? 'Loading'}
      className={className}
    />
  );
}
export function Skeleton({
  className,
  animationType: _animation,
  ...props
}: BoxProps & { animationType?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-secondary', className)} {...props} />;
}
const ALERT_TONE: Record<string, AlertTone> = {
  default: 'neutral',
  accent: 'info',
  success: 'success',
  warning: 'warning',
  danger: 'destructive',
};
/**
 * The app's `status` alert drawn by PanelUI's Alert in its `plain` look, the
 * one meant for inside a page or a form. PanelUI lays the parts out by column,
 * so `Content` dissolves into the grid and anything that is not a title or a
 * description joins the text column.
 */
export const Alert = Object.assign(
  function Alert({
    className,
    status = 'default',
    variant: _variant,
    orientation: _orientation,
    ...props
  }: BoxProps & { status?: string }) {
    return (
      <PanelAlert
        tone={ALERT_TONE[status] ?? 'neutral'}
        variant="plain"
        className={className}
        {...props}
      />
    );
  },
  {
    Content: part('div', 'contents [&>*:not([data-slot])]:col-start-2'),
    Title: PanelAlert.Title,
    Description: PanelAlert.Description,
    Actions: PanelAlert.Actions,
    Indicator: ({ children, className }: { children?: React.ReactNode; className?: string }) => (
      <PanelAlert.Icon className={className}>{children}</PanelAlert.Icon>
    ),
  }
);
export const Link = Object.assign(
  function Link({ className, ...props }: React.ComponentProps<typeof Aria.Link>) {
    return (
      <Aria.Link
        className={cn(
          'inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline',
          typeof className === 'string' && className
        )}
        {...props}
      />
    );
  },
  { Icon: part('span', 'inline-flex') }
);
export const Kbd = Object.assign(
  function Kbd({ children, className, ...props }: React.ComponentProps<'kbd'>) {
    return (
      <kbd
        className={cn(
          'inline-flex items-center gap-1 rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-xs',
          className
        )}
        {...props}
      >
        {children}
      </kbd>
    );
  },
  {
    Abbr: ({
      keyValue,
      children,
      ...props
    }: React.ComponentProps<'span'> & { keyValue?: string }) => (
      <span {...props}>
        {children ??
          { command: '⌘', ctrl: 'Ctrl', shift: '⇧', enter: '↵', escape: 'Esc' }[keyValue ?? ''] ??
          keyValue}
      </span>
    ),
    Content: part('span'),
  }
);
export const ButtonGroup = Object.assign(
  ({
    className,
    size: _size,
    fullWidth: _fullWidth,
    ...props
  }: BoxProps & { size?: string; fullWidth?: boolean }) => (
    <div role="group" className={cn('inline-flex gap-1', className)} {...props} />
  ),
  { Separator }
);
export const Breadcrumbs = Object.assign(
  function Breadcrumbs<T extends object>({ className, ...props }: Aria.BreadcrumbsProps<T>) {
    return (
      <Aria.Breadcrumbs
        className={cn(
          'flex min-w-0 items-center gap-2 whitespace-nowrap [&>li]:min-w-0',
          typeof className === 'string' && className
        )}
        {...props}
      />
    );
  },
  {
    Item: ({
      href,
      children,
      className,
      ...props
    }: Omit<Aria.BreadcrumbProps, 'children'> & { href?: string; children?: React.ReactNode }) => (
      <Aria.Breadcrumb
        className={cn(
          'flex min-w-0 items-center gap-2 [&:not(:first-child)]:before:content-["/"] before:text-muted-foreground/50',
          typeof className === 'string' && className
        )}
        {...props}
      >
        {href ? (
          <Aria.Link
            className="truncate text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            href={href}
          >
            {children}
          </Aria.Link>
        ) : (
          <span className="truncate font-medium">{children}</span>
        )}
      </Aria.Breadcrumb>
    ),
  }
);
/** Pulls the text out of an `Avatar.Fallback` child. */
function fallbackText(children: React.ReactNode): string | undefined {
  let text: string | undefined;
  React.Children.forEach(children, (child) => {
    if (React.isValidElement<{ children?: React.ReactNode }>(child)) {
      const inner = child.props.children;
      if (typeof inner === 'string' || typeof inner === 'number') text = String(inner);
    }
  });
  return text;
}
/**
 * PanelUI's Avatar under the old `<Avatar><Avatar.Fallback>J</Avatar.Fallback></Avatar>`
 * shape. Pass `name` so the tint matches the same person everywhere else.
 */
export const Avatar = Object.assign(
  function Avatar({
    className,
    size,
    color: _color,
    variant: _variant,
    name,
    children,
  }: {
    className?: string;
    size?: string;
    color?: string;
    variant?: string;
    name?: string;
    children?: React.ReactNode;
  }) {
    const text = fallbackText(children);
    return (
      <PanelAvatar
        name={name ?? text}
        fallback={name ? undefined : text}
        size={size === 'sm' ? 'sm' : size === 'lg' ? 'lg' : 'md'}
        className={className}
      />
    );
  },
  { Fallback: part('span') }
);

export const Input = ({
  className,
  variant: _variant,
  ...props
}: React.ComponentProps<typeof Aria.Input> & { variant?: string }) => (
  <Aria.Input className={cn(NOVA_INPUT, typeof className === 'string' && className)} {...props} />
);
/** PanelUI's growing textarea; `rows` becomes the starting height. */
export const TextArea = ({
  className,
  variant: _variant,
  fullWidth: _fullWidth,
  rows,
  ...props
}: Omit<React.ComponentProps<'textarea'>, 'size'> & { variant?: string; fullWidth?: boolean }) => (
  <PanelTextarea
    minRows={rows ?? 3}
    maxRows={Math.max(rows ?? 3, 12)}
    className={typeof className === 'string' ? className : undefined}
    {...props}
  />
);
export const TextField = ({
  fullWidth: _fullWidth,
  ...props
}: Aria.TextFieldProps & { fullWidth?: boolean }) => <Aria.TextField {...props} />;
/** The `aria-label` of the first descendant element that carries one. */
function findInputAriaLabel(node: unknown): string | undefined {
  if (!React.isValidElement<{ children?: React.ReactNode; 'aria-label'?: string }>(node)) {
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = findInputAriaLabel(child);
        if (found) return found;
      }
    }
    return undefined;
  }
  if (typeof node.props['aria-label'] === 'string') return node.props['aria-label'];
  return findInputAriaLabel(node.props.children);
}

export const SearchField = Object.assign(
  function SearchField({
    className,
    variant: _variant,
    ...props
  }: React.ComponentProps<typeof Aria.SearchField> & { variant?: string }) {
    // React Aria labels the field from its root. Several call sites only put
    // `aria-label` on the inner input, so lift it up when the root has none.
    const ariaLabel =
      props['aria-label'] ??
      (props['aria-labelledby'] ? undefined : findInputAriaLabel(props.children));
    return (
      <Aria.SearchField
        className={cn('min-w-0', typeof className === 'string' && className)}
        {...props}
        aria-label={ariaLabel}
      />
    );
  },
  {
    Group: ({ className, ...props }: React.ComponentProps<typeof Aria.Group>) => (
      <Aria.Group
        className={cn(
          'flex h-8 items-center gap-1.5 rounded-lg border border-input bg-transparent px-2.5 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30',
          typeof className === 'string' && className
        )}
        {...props}
      />
    ),
    Input: ({ className, ...props }: React.ComponentProps<typeof Aria.Input>) => (
      <Aria.Input
        className={cn(
          'min-w-0 flex-1 bg-transparent py-1 text-base outline-none md:text-sm',
          typeof className === 'string' && className
        )}
        {...props}
      />
    ),
    SearchIcon: ({ className }: { className?: string }) => (
      <Search aria-hidden className={cn('size-4 text-muted-foreground', className)} />
    ),
    ClearButton: ({ className, ...props }: React.ComponentProps<typeof Aria.Button>) => (
      <Aria.Button
        aria-label="Clear search"
        className={cn(
          'rounded p-1 text-muted-foreground',
          typeof className === 'string' && className
        )}
        {...props}
      >
        <X className="size-3" />
      </Aria.Button>
    ),
  }
);

const CheckboxIndeterminateContext = React.createContext(false);
function CheckboxIndicator() {
  const indeterminate = React.useContext(CheckboxIndeterminateContext);
  const Icon = indeterminate ? Minus : Check;
  return (
    <Icon
      aria-hidden
      className="size-3 opacity-0 group-data-[selected]:opacity-100 group-data-[indeterminate]:opacity-100"
    />
  );
}

export const AriaCheckbox = Object.assign(
  function AriaCheckbox({
    className,
    variant: _variant,
    children,
    ...props
  }: React.ComponentProps<typeof Aria.Checkbox> & { variant?: string }) {
    return (
      <Aria.Checkbox
        className={cn(
          'group inline-flex cursor-pointer items-center gap-2 text-sm data-[disabled]:cursor-default data-[disabled]:opacity-50',
          typeof className === 'string' && className
        )}
        {...props}
      >
        {(state) => (
          <CheckboxIndeterminateContext.Provider value={state.isIndeterminate}>
            {typeof children === 'function' ? children(state) : children}
          </CheckboxIndeterminateContext.Provider>
        )}
      </Aria.Checkbox>
    );
  },
  {
    Control: ({ children, className, ...props }: React.ComponentProps<'span'>) => (
      <span
        className={cn(
          'flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input dark:bg-input/30 group-data-[selected]:border-primary group-data-[selected]:bg-primary group-data-[selected]:text-primary-foreground group-data-[indeterminate]:border-primary group-data-[indeterminate]:bg-primary group-data-[indeterminate]:text-primary-foreground dark:group-data-[selected]:bg-primary dark:group-data-[indeterminate]:bg-primary group-data-[focus-visible]:ring-3 group-data-[focus-visible]:ring-ring/50',
          className
        )}
        {...props}
      >
        {children}
      </span>
    ),
    Indicator: CheckboxIndicator,
    Content: part('span', 'inline-flex items-center gap-2'),
  }
);
type SwitchState = {
  id?: string;
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
  size?: 'sm' | 'md' | 'lg';
};
const SwitchStateContext = React.createContext<SwitchState>({});
/**
 * PanelUI's Switch under the app's `isSelected`/`onChange` shape. The old
 * `Control` renders the switch, `Thumb` is drawn by it, and the whole row is a
 * label so pressing the text flips it too.
 */
export const Switch = Object.assign(
  function Switch({
    className,
    size,
    id,
    isSelected,
    defaultSelected,
    onChange,
    isDisabled,
    'aria-label': ariaLabel,
    children,
  }: {
    className?: string;
    size?: string;
    id?: string;
    isSelected?: boolean;
    defaultSelected?: boolean;
    onChange?: (selected: boolean) => void;
    isDisabled?: boolean;
    'aria-label'?: string;
    children?: React.ReactNode;
  }) {
    const state: SwitchState = {
      id,
      checked: isSelected,
      defaultChecked: defaultSelected,
      onChange,
      disabled: isDisabled,
      label: ariaLabel,
      size: size === 'sm' ? 'sm' : size === 'lg' ? 'lg' : 'md',
    };
    return (
      <SwitchStateContext.Provider value={state}>
        <label
          className={cn(
            'inline-flex cursor-pointer items-center gap-3 text-sm',
            isDisabled && 'cursor-not-allowed opacity-50',
            className
          )}
        >
          {children ?? <SwitchControl />}
        </label>
      </SwitchStateContext.Provider>
    );
  },
  {
    Control: SwitchControl,
    Thumb: () => null,
    Content: part('span', 'inline-flex items-center gap-2'),
  }
);
function SwitchControl({ className }: { className?: string; children?: React.ReactNode }) {
  const state = React.useContext(SwitchStateContext);
  return (
    <PanelSwitch
      id={state.id}
      checked={state.checked}
      defaultChecked={state.defaultChecked}
      onCheckedChange={(checked) => state.onChange?.(checked)}
      disabled={state.disabled}
      label={state.label}
      size={state.size}
      className={className}
    />
  );
}
export const RadioGroup = ({
  variant: _variant,
  ...props
}: Aria.RadioGroupProps & { variant?: string }) => <Aria.RadioGroup {...props} />;
export const Radio = Object.assign(
  function Radio({ className, ...props }: React.ComponentProps<typeof Aria.Radio>) {
    return (
      <Aria.Radio
        className={cn(
          'group flex cursor-pointer items-center gap-2 text-sm',
          typeof className === 'string' && className
        )}
        {...props}
      />
    );
  },
  {
    Control: ({ children, className, ...props }: React.ComponentProps<'span'>) => (
      <span
        className={cn(
          'flex size-4 items-center justify-center rounded-full border border-input dark:bg-input/30 group-data-[selected]:border-primary group-data-[selected]:bg-primary group-data-[selected]:text-primary-foreground',
          className
        )}
        {...props}
      >
        {children}
      </span>
    ),
    Indicator: ({ className }: { className?: string }) => (
      <span
        className={cn(
          'size-2 rounded-full bg-current opacity-0 group-data-[selected]:opacity-100',
          className
        )}
      />
    ),
    Content: part('span'),
  }
);
export const ToggleButton = ({
  className,
  variant: _variant,
  size: _size,
  ...props
}: React.ComponentProps<typeof Aria.ToggleButton> & { variant?: string; size?: string }) => (
  <Aria.ToggleButton
    className={cn(
      'rounded-md px-3 py-2 text-sm data-[selected]:bg-secondary data-[focus-visible]:ring-2 data-[focus-visible]:ring-ring',
      typeof className === 'string' && className
    )}
    {...props}
  />
);
export const ToggleButtonGroup = Object.assign(
  ({ size: _size, ...props }: Aria.ToggleButtonGroupProps & { size?: string }) => (
    <Aria.ToggleButtonGroup {...props} />
  ),
  { Separator }
);
const ProgressContext = React.createContext({ percentage: 0, indeterminate: false });
export const ProgressBar = Object.assign(
  function ProgressBar({
    color: _color,
    size: _size,
    value = 0,
    minValue = 0,
    maxValue = 100,
    isIndeterminate = false,
    children,
    ...props
  }: Aria.ProgressBarProps & { color?: string; size?: string }) {
    const percentage = Math.max(
      0,
      Math.min(100, ((value - minValue) / (maxValue - minValue)) * 100)
    );
    return (
      <ProgressContext.Provider value={{ percentage, indeterminate: isIndeterminate }}>
        <Aria.ProgressBar
          {...props}
          value={value}
          minValue={minValue}
          maxValue={maxValue}
          isIndeterminate={isIndeterminate}
        >
          {children}
        </Aria.ProgressBar>
      </ProgressContext.Provider>
    );
  },
  {
    Track: part('div', 'h-2 overflow-hidden rounded-full bg-secondary'),
    Fill: function Fill({ className, style, ...props }: React.ComponentProps<'div'>) {
      const state = React.useContext(ProgressContext);
      return (
        <div
          className={cn(
            'h-full bg-primary transition-all',
            state.indeterminate && 'animate-pulse',
            className
          )}
          style={{ width: state.indeterminate ? '50%' : `${state.percentage}%`, ...style }}
          {...props}
        />
      );
    },
    Output: function Output(props: React.ComponentProps<'span'>) {
      const { percentage } = React.useContext(ProgressContext);
      return <span {...props}>{props.children ?? `${Math.round(percentage)}%`}</span>;
    },
  }
);
export const Pagination = Object.assign(
  function Pagination({ className, size: _size, ...props }: BoxProps & { size?: string }) {
    return (
      <nav aria-label="Pagination" className={cn('flex items-center', className)} {...props} />
    );
  },
  {
    Content: part('div', 'flex items-center gap-1'),
    Item: part('span'),
    Link: ({
      isActive,
      className,
      ...props
    }: React.ComponentProps<typeof Button> & { isActive?: boolean }) => (
      <Button
        aria-current={isActive ? 'page' : undefined}
        variant={isActive ? 'outline' : 'ghost'}
        size="sm"
        className={className}
        {...props}
      />
    ),
    Previous: (props: React.ComponentProps<typeof Button>) => (
      <Button aria-label="Previous page" variant="ghost" size="sm" {...props} />
    ),
    Next: (props: React.ComponentProps<typeof Button>) => (
      <Button aria-label="Next page" variant="ghost" size="sm" {...props} />
    ),
    PreviousIcon: () => <ChevronLeft className="size-4" />,
    NextIcon: () => <ChevronRight className="size-4" />,
    Ellipsis: () => (
      <span aria-hidden className="px-2">
        …
      </span>
    ),
    Summary: part('span', 'text-sm text-muted-foreground'),
  }
);
export const Indicator = ({ className }: { className?: string }) => (
  <ChevronDown aria-hidden className={cn('size-4 shrink-0 text-muted-foreground', className)} />
);
