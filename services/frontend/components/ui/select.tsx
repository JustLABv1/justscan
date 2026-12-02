'use client';

import * as React from 'react';
import { Select as PanelSelect } from '@/components/panelui/select';
import { cn } from '@/lib/utils';
import { AriaSelect, ListBox } from './collections';
import { Label } from './primitives';

type Key = string | number;

type ItemElement = React.ReactElement<{
  id?: Key;
  children?: React.ReactNode;
  isDisabled?: boolean;
  textValue?: string;
  className?: string;
}>;

type ParentProps = { children?: React.ReactNode; className?: string };

function isElementOf(
  node: React.ReactNode,
  type: unknown
): node is React.ReactElement<ParentProps> {
  return React.isValidElement(node) && node.type === type;
}

function collectItems(node: React.ReactNode, out: ItemElement[] = []) {
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement<ParentProps>(child)) return;
    if (child.type === ListBox.Item) {
      out.push(child as ItemElement);
      return;
    }
    collectItems(child.props.children, out);
  });
  return out;
}

function withoutItemIndicators(node: React.ReactNode): React.ReactNode {
  return React.Children.map(node, (child) => {
    if (!React.isValidElement<ParentProps>(child)) return child;
    if (child.type === ListBox.ItemIndicator) return null;
    if (child.props.children === undefined) return child;
    return React.cloneElement(child, undefined, withoutItemIndicators(child.props.children));
  });
}

/** Finds `Select.Value` at any depth inside the trigger's children. */
function findValueElement(node: React.ReactNode): React.ReactElement<ParentProps> | undefined {
  for (const child of React.Children.toArray(node)) {
    if (!React.isValidElement<ParentProps>(child)) continue;
    if (child.type === AriaSelect.Value) return child;
    const nested = findValueElement(child.props.children);
    if (nested) return nested;
  }
  return undefined;
}

/**
 * Swaps the React Aria `Select.Value` for PanelUI's value at any depth, so
 * triggers that wrap the value with an icon keep their layout. The React Aria
 * part cannot render here: it needs a React Aria Select around it.
 */
function replaceValueElement(node: React.ReactNode, value: React.ReactNode): React.ReactNode {
  return React.Children.map(node, (child) => {
    if (!React.isValidElement<ParentProps>(child)) return child;
    if (child.type === AriaSelect.Value) return value;
    if (child.props.children === undefined) return child;
    return React.cloneElement(child, undefined, replaceValueElement(child.props.children, value));
  });
}

export interface SelectProps {
  value?: Key | Key[] | null;
  defaultValue?: Key | Key[] | null;
  onChange?: (key: any) => void; //
  isDisabled?: boolean;
  isRequired?: boolean;
  placeholder?: string;
  name?: string;
  id?: string;
  className?: string;
  /** Kept for source compatibility; the PanelUI trigger has one look. */
  variant?: string;
  selectionMode?: 'single' | 'multiple';
  'aria-label'?: string;
  children?: React.ReactNode;
  [key: string]: unknown;
}

/**
 * Select built on PanelUI. It keeps the call shape the app already uses
 * (`value`/`onChange`, `Select.Trigger`, `Select.Popover`, `ListBox.Item`) so
 * the options are read from the children and handed to PanelUI's `items`.
 * Multi-selects still use the React Aria implementation.
 */
function SelectRoot(props: SelectProps) {
  if (props.selectionMode === 'multiple') {
    return <AriaSelect {...(props as any)} />;
  }
  return <PanelSelectAdapter {...props} />;
}

function PanelSelectAdapter({
  value,
  defaultValue,
  onChange,
  isDisabled,
  isRequired,
  placeholder,
  name,
  id,
  className,
  variant: _variant,
  selectionMode: _selectionMode,
  'aria-label': ariaLabel,
  children,
}: SelectProps) {
  const autoId = React.useId();
  const triggerId = id ?? autoId;

  const nodes = React.Children.toArray(children);
  const label = nodes.find((node) => isElementOf(node, Label));
  const trigger = nodes.find((node) => isElementOf(node, AriaSelect.Trigger));
  const popover = nodes.find((node) => isElementOf(node, AriaSelect.Popover));
  const rest = nodes.filter((node) => node !== label && node !== trigger && node !== popover);

  const itemElements = collectItems(popover ?? nodes);
  const originalKeys = new Map<string, Key>();
  const items = itemElements.map((element) => {
    const key = element.props.id ?? '';
    originalKeys.set(String(key), key);
    return {
      value: String(key),
      // The trigger shows this label. Rich option content (a name with a
      // description underneath) would not fit there, so a plain `textValue` wins.
      label: element.props.textValue || withoutItemIndicators(element.props.children),
      disabled: element.props.isDisabled,
    };
  });

  const known = (key: Key | Key[] | null | undefined) =>
    key !== null && key !== undefined && !Array.isArray(key) && originalKeys.has(String(key))
      ? String(key)
      : null;

  const valueProps =
    value !== undefined
      ? { value: known(value) }
      : defaultValue !== undefined
        ? { defaultValue: known(defaultValue) }
        : {};

  const triggerElement = trigger as React.ReactElement<ParentProps> | undefined;
  const triggerChildren = React.Children.toArray(triggerElement?.props.children).filter(
    (node) => !isElementOf(node, AriaSelect.Indicator)
  );
  const valueElement = findValueElement(triggerChildren);
  const panelValue = (
    <PanelSelect.Value
      placeholder={placeholder ?? 'Select an item'}
      className={valueElement?.props.className}
    />
  );
  const directValue = triggerChildren.some((node) => isElementOf(node, AriaSelect.Value));
  const labelElement = label as React.ReactElement<ParentProps> | undefined;
  const hiddenLabel =
    labelElement && /\bsr-only\b/.test(String(labelElement.props.className ?? ''));

  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      {labelElement && !hiddenLabel ? (
        <label htmlFor={triggerId} className={labelElement.props.className}>
          {labelElement.props.children}
        </label>
      ) : null}
      <PanelSelect
        {...valueProps}
        items={items}
        name={name}
        disabled={isDisabled}
        required={isRequired}
        onValueChange={(next) => {
          if (!onChange) return;
          onChange(next === null ? null : (originalKeys.get(String(next)) ?? next));
        }}
      >
        <PanelSelect.Trigger
          id={triggerId}
          aria-label={
            ariaLabel ??
            (hiddenLabel && typeof labelElement?.props.children === 'string'
              ? labelElement.props.children
              : undefined)
          }
          className={triggerElement?.props.className}
        >
          {directValue
            ? panelValue
            : valueElement
              ? replaceValueElement(triggerChildren, panelValue)
              : triggerChildren}
        </PanelSelect.Trigger>
        {/* Portalled to the body on purpose: Base UI tracks nested popups itself,
            and a dialog or sheet popup carries a transform that would offset a
            fixed-position list rendered inside it. */}
        <PanelSelect.Content
          className={(popover as React.ReactElement<ParentProps> | undefined)?.props.className}
        >
          {itemElements.map((element) => (
            <PanelSelect.Item
              key={String(element.props.id)}
              value={String(element.props.id ?? '')}
              disabled={element.props.isDisabled}
              className={element.props.className}
            >
              {withoutItemIndicators(element.props.children)}
            </PanelSelect.Item>
          ))}
        </PanelSelect.Content>
      </PanelSelect>
      {rest}
    </div>
  );
}

export const Select = Object.assign(SelectRoot, {
  Trigger: AriaSelect.Trigger,
  Value: AriaSelect.Value,
  Indicator: AriaSelect.Indicator,
  Popover: AriaSelect.Popover,
});
