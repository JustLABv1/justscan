'use client';

import * as React from 'react';
import * as Aria from 'react-aria-components';
import { Menu as PanelMenu } from '@/components/panelui/menu';
import { Tabs as PanelTabs } from '@/components/panelui/tabs';
import { Check, ArrowDown, ArrowUp, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Indicator, Input } from './primitives';
import { useOverlayPortal } from './overlay-portal';

import {
  NOVA_SELECTTRIGGER,
  NOVA_DROPDOWNMENUITEM,
  NOVA_TABLEHEAD,
  NOVA_TABLECELL,
} from './nova-styles';

const popupClass =
  'z-50 min-w-[var(--trigger-width)] overflow-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none entering:animate-in entering:fade-in exiting:animate-out exiting:fade-out';
const triggerClass = NOVA_SELECTTRIGGER;
const itemClass = NOVA_DROPDOWNMENUITEM + ' justify-between data-[selected]:font-medium';
function collectionText(node: React.ReactNode): string {
  return React.Children.toArray(node)
    .map((child) => {
      if (typeof child === 'string' || typeof child === 'number') return String(child);
      if (React.isValidElement<{ children?: React.ReactNode }>(child))
        return collectionText(child.props.children);
      return '';
    })
    .join(' ')
    .trim();
}
export const ListBox = Object.assign(
  function ListBox<T extends object>({ className, ...props }: Aria.ListBoxProps<T>) {
    return (
      <Aria.ListBox
        className={cn(
          'max-h-80 overflow-auto outline-none',
          typeof className === 'string' && className
        )}
        {...props}
      />
    );
  },
  {
    Item: function Item<T extends object>({ className, ...props }: Aria.ListBoxItemProps<T>) {
      return (
        <Aria.ListBoxItem
          className={cn('group', itemClass, typeof className === 'string' && className)}
          {...props}
          textValue={
            props.textValue ??
            (typeof props.children === 'function' ? undefined : collectionText(props.children))
          }
        />
      );
    },
    ItemIndicator: () => (
      <Check aria-hidden className="ml-auto size-4 opacity-0 group-data-[selected]:opacity-100" />
    ),
  }
);
export const AriaSelect = Object.assign(
  function AriaSelect<T extends object, M extends 'single' | 'multiple' = 'single'>({
    className,
    variant: _variant,
    ...props
  }: Aria.SelectProps<T, M> & { variant?: string }) {
    return (
      <Aria.Select<T, M>
        className={cn('flex min-w-0 flex-col gap-1.5', typeof className === 'string' && className)}
        {...props}
      />
    );
  },
  {
    Trigger: ({ className, ...props }: Aria.ButtonProps) => (
      <Aria.Button
        className={cn(triggerClass, typeof className === 'string' && className)}
        {...props}
      />
    ),
    Value: function Value<T extends object>({
      children,
      className,
      ...props
    }: Aria.SelectValueProps<T>) {
      return (
        <Aria.SelectValue
          className={cn('min-w-0 truncate text-left', typeof className === 'string' && className)}
          {...props}
        >
          {children ??
            (({ selectedText, isPlaceholder }) =>
              isPlaceholder ? 'Select an item' : selectedText)}
        </Aria.SelectValue>
      );
    },
    Indicator,
    Popover: ({ className, ...props }: Aria.PopoverProps) => (
      <Aria.Popover
        UNSTABLE_portalContainer={useOverlayPortal()}
        className={cn(popupClass, typeof className === 'string' && className)}
        {...props}
      />
    ),
  }
);
export const ComboBox = Object.assign(
  function ComboBox<T extends object>({ className, ...props }: Aria.ComboBoxProps<T>) {
    return (
      <Aria.ComboBox
        className={cn('flex flex-col gap-1.5', typeof className === 'string' && className)}
        {...props}
      />
    );
  },
  {
    InputGroup: ({ className, ...props }: React.ComponentProps<typeof Aria.Group>) => (
      <Aria.Group
        className={cn('flex items-center', typeof className === 'string' && className)}
        {...props}
      />
    ),
    Trigger: (props: Aria.ButtonProps) => (
      <Aria.Button
        aria-label="Show suggestions"
        className="-ml-9 flex size-8 items-center justify-center"
        {...props}
      >
        <Indicator />
      </Aria.Button>
    ),
    Popover: AriaSelect.Popover,
  }
);
export const Autocomplete = Object.assign(AriaSelect, {
  ...AriaSelect,
  ClearButton: ({ className }: { className?: string }) => {
    const state = React.useContext(Aria.SelectStateContext);
    return (
      <Aria.Button
        aria-label="Clear selection"
        className={className}
        onPress={() => state?.setSelectedKey(null)}
      >
        <X className="size-3" />
      </Aria.Button>
    );
  },
  Filter: function Filter({
    children,
    filter,
  }: {
    children: React.ReactNode;
    filter?: (text: string, input: string) => boolean;
  }) {
    const [inputValue, setInputValue] = React.useState('');
    return (
      <Aria.Autocomplete inputValue={inputValue} onInputChange={setInputValue} filter={filter}>
        <Aria.SearchField aria-label="Filter options" value={inputValue} onChange={setInputValue}>
          <Input placeholder="Search…" />
        </Aria.SearchField>
        {children}
      </Aria.Autocomplete>
    );
  },
});

type DropdownMenuState = {
  onAction?: (key: Aria.Key) => void;
  selected?: Set<Aria.Key>;
};
const dropdownMenuContext = React.createContext<DropdownMenuState>({});
const dropdownItemSelected = React.createContext(false);

/** "bottom end" / "right bottom" → PanelUI's side and align. */
function placementOf(placement?: string) {
  const [side = 'bottom', edge] = (placement ?? 'bottom').split(' ');
  const align =
    edge === 'end' || edge === 'bottom' || edge === 'right'
      ? 'end'
      : edge === 'start' || edge === 'top' || edge === 'left'
        ? 'start'
        : 'start';
  return { side: side as 'top' | 'bottom' | 'left' | 'right', align: align as 'start' | 'end' };
}

/**
 * PanelUI's Menu under the app's React Aria call shape: `Dropdown.Trigger`,
 * `Dropdown.Popover placement`, `Dropdown.Menu onAction`, `Dropdown.Item id`.
 * Pressing an item calls `onAction` with its `id`; a single-selection menu
 * marks the chosen item through `Dropdown.ItemIndicator`.
 */
export const Dropdown = Object.assign(
  function Dropdown({ children }: { children?: React.ReactNode }) {
    return <PanelMenu>{children}</PanelMenu>;
  },
  {
    Trigger: function Trigger({
      className,
      isDisabled,
      children,
      ...props
    }: Omit<React.ComponentProps<'button'>, 'className' | 'disabled'> & {
      className?: string;
      isDisabled?: boolean;
    }) {
      return (
        <PanelMenu.Trigger
          className={cn('inline-flex items-center justify-center', className)}
          disabled={isDisabled}
          {...props}
        >
          {children}
        </PanelMenu.Trigger>
      );
    },
    Popover: function Popover({
      placement,
      className,
      children,
    }: {
      placement?: string;
      className?: string;
      children?: React.ReactNode;
    }) {
      return (
        <PanelMenu.Content {...placementOf(placement)} className={className}>
          {children}
        </PanelMenu.Content>
      );
    },
    Menu: function Menu({
      onAction,
      selectedKeys,
      children,
    }: {
      onAction?: (key: Aria.Key) => void;
      selectionMode?: 'single' | 'multiple' | 'none';
      selectedKeys?: Iterable<Aria.Key>;
      'aria-label'?: string;
      className?: string;
      children?: React.ReactNode;
    }) {
      const value = React.useMemo(
        () => ({ onAction, selected: selectedKeys ? new Set(selectedKeys) : undefined }),
        [onAction, selectedKeys]
      );
      return <dropdownMenuContext.Provider value={value}>{children}</dropdownMenuContext.Provider>;
    },
    Item: function Item({
      id,
      variant,
      isDisabled,
      onAction,
      textValue,
      className,
      children,
    }: {
      id?: Aria.Key;
      variant?: string;
      isDisabled?: boolean;
      onAction?: () => void;
      textValue?: string;
      className?: string;
      children?: React.ReactNode;
    }) {
      const menu = React.useContext(dropdownMenuContext);
      const selected = id != null && Boolean(menu.selected?.has(id));
      return (
        <dropdownItemSelected.Provider value={selected}>
          <PanelMenu.Item
            variant={variant === 'danger' ? 'destructive' : 'default'}
            disabled={isDisabled}
            label={textValue}
            data-selected={selected ? '' : undefined}
            className={className}
            onClick={() => {
              onAction?.();
              if (id != null) menu.onAction?.(id);
            }}
          >
            {children}
          </PanelMenu.Item>
        </dropdownItemSelected.Provider>
      );
    },
    Section: function Section({ children }: { children?: React.ReactNode }) {
      return <PanelMenu.Group>{children}</PanelMenu.Group>;
    },
    ItemIndicator: function ItemIndicator() {
      const selected = React.useContext(dropdownItemSelected);
      return (
        <Check
          aria-hidden
          className={cn('ms-auto size-4', selected ? 'opacity-100' : 'opacity-0')}
        />
      );
    },
  }
);
export const TagGroup = Object.assign(Aria.TagGroup, { List: Aria.TagList });
export function Tag({
  children,
  className,
  variant: _variant,
  ...props
}: Aria.TagProps & { variant?: string }) {
  return (
    <Aria.Tag
      className={cn(
        'inline-flex items-center gap-1 rounded-md border border-border bg-secondary px-2 py-1 text-xs outline-none data-[focus-visible]:ring-2 data-[focus-visible]:ring-ring',
        typeof className === 'string' && className
      )}
      {...props}
    >
      {typeof children === 'function' ? (
        children
      ) : (
        <>
          {children}
          <Aria.Button slot="remove" aria-label="Remove value">
            <X className="size-3" />
          </Aria.Button>
        </>
      )}
    </Aria.Tag>
  );
}

const sortContext = React.createContext<{
  sortDescriptor?: Aria.SortDescriptor;
  onSortChange?: (sort: Aria.SortDescriptor) => void;
}>({});
export const Table = Object.assign(
  function Table({
    className,
    variant: _variant,
    ...props
  }: React.ComponentProps<'div'> & { variant?: string }) {
    return <div className={cn('w-full text-sm', className)} {...props} />;
  },
  {
    /** Show labelled cards on narrow screens while retaining the accessible table on desktop.
     * Omit cards to stack the existing table cells (label them with data-label).
     * This keeps selection, expanded rows and action controls in a single DOM tree.
     */
    Responsive: function Responsive({
      cards,
      children,
      breakpoint = 'lg',
    }: {
      cards?: React.ReactNode;
      children: React.ReactNode;
      breakpoint?: 'md' | 'lg' | 'xl';
    }) {
      if (cards === undefined) {
        return (
          <div data-stacked-table={breakpoint} className="min-w-0">
            {children}
          </div>
        );
      }
      const visibility = {
        md: ['md:hidden', 'hidden md:block'],
        lg: ['lg:hidden', 'hidden lg:block'],
        xl: ['xl:hidden', 'hidden xl:block'],
      } as const;
      return (
        <>
          <div className={visibility[breakpoint][0]}>{cards}</div>
          <div className={visibility[breakpoint][1]}>{children}</div>
        </>
      );
    },
    ScrollContainer: ({ className, ...props }: React.ComponentProps<'div'>) => (
      <div
        className={cn('w-full overflow-auto rounded-md border border-border', className)}
        {...props}
      />
    ),
    Content: function Content({
      className,
      sortDescriptor,
      onSortChange,
      ...props
    }: Aria.TableProps) {
      return (
        <sortContext.Provider value={{ sortDescriptor, onSortChange }}>
          <Aria.Table
            sortDescriptor={sortDescriptor}
            onSortChange={onSortChange}
            className={cn(
              'w-full caption-bottom text-sm outline-none',
              typeof className === 'string' && className
            )}
            {...props}
          />
        </sortContext.Provider>
      );
    },
    Header: function Header<T extends object>({ className, ...props }: Aria.TableHeaderProps<T>) {
      return (
        <Aria.TableHeader
          className={cn('[&_tr]:border-b', typeof className === 'string' && className)}
          {...props}
        />
      );
    },
    Column: function Column({ className, children, ...props }: Aria.ColumnProps) {
      return (
        <Aria.Column
          className={cn(
            NOVA_TABLEHEAD +
              ' outline-none first:pl-4 last:pr-4 data-[focus-visible]:ring-3 data-[focus-visible]:ring-ring/50',
            typeof className === 'string' && className
          )}
          {...props}
        >
          {children}
        </Aria.Column>
      );
    },
    Body: function Body<T extends object>(props: Aria.TableBodyProps<T>) {
      return <Aria.TableBody {...props} />;
    },
    Row: function Row<T extends object>({ className, ...props }: Aria.RowProps<T>) {
      return (
        <Aria.Row
          className={cn(
            'border-b border-border transition-colors last:border-0 hover:bg-muted/50 data-[selected]:bg-muted data-[focus-visible]:outline-2 data-[focus-visible]:outline-ring',
            typeof className === 'string' && className
          )}
          {...props}
        />
      );
    },
    Cell: ({ className, ...props }: Aria.CellProps) => (
      <Aria.Cell
        className={cn(
          NOVA_TABLECELL +
            ' outline-none first:pl-4 last:pr-4 data-[focus-visible]:ring-3 data-[focus-visible]:ring-ring/50',
          typeof className === 'string' && className
        )}
        {...props}
      />
    ),
    Collection: Aria.Collection,
    Footer: ({ className, ...props }: React.ComponentProps<'div'>) => (
      <div className={cn('border-t border-border p-4', className)} {...props} />
    ),
    SortableColumnHeader: function SortableColumnHeader({
      children,
      column,
      className,
      sortDirection,
    }: {
      children?: React.ReactNode;
      column?: Aria.Key;
      className?: string;
      sortDirection?: Aria.SortDescriptor['direction'];
    }) {
      const { sortDescriptor } = React.useContext(sortContext);
      return (
        <span className={cn('inline-flex items-center gap-1', className)}>
          {children}
          {sortDirection || (sortDescriptor && sortDescriptor.column === column) ? (
            (sortDirection ?? sortDescriptor?.direction) === 'ascending' ? (
              <ArrowUp className="size-3" />
            ) : (
              <ArrowDown className="size-3" />
            )
          ) : null}
        </span>
      );
    },
    LoadMore: Aria.TableLoadMoreItem,
    LoadMoreContent: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  }
);
/**
 * PanelUI's Tabs under the app's React Aria call shape (`selectedKey`,
 * `onSelectionChange`, `Tabs.Tab id`, `Tabs.Panel id`). `variant="underline"`
 * is for the sections of a page; the default segmented track is for switching
 * what one panel shows.
 */
export const Tabs = Object.assign(
  function Tabs({
    className,
    variant,
    selectedKey,
    defaultSelectedKey,
    onSelectionChange,
    children,
  }: {
    className?: string;
    variant?: string;
    selectedKey?: Aria.Key | null;
    defaultSelectedKey?: Aria.Key;
    onSelectionChange?: (key: Aria.Key) => void;
    'aria-label'?: string;
    children?: React.ReactNode;
  }) {
    return (
      <PanelTabs
        variant={
          variant === 'underline' ? 'underline' : variant === 'pills' ? 'pills' : 'segmented'
        }
        value={selectedKey ?? undefined}
        defaultValue={defaultSelectedKey}
        onValueChange={(value) => onSelectionChange?.(value as Aria.Key)}
        className={cn('flex flex-col gap-2', className)}
      >
        {children}
      </PanelTabs>
    );
  },
  {
    ListContainer: ({ children, className }: React.ComponentProps<'div'>) => (
      <div className={className}>{children}</div>
    ),
    List: function List({
      className,
      children,
      'aria-label': ariaLabel,
    }: {
      className?: string;
      children?: React.ReactNode;
      'aria-label'?: string;
    }) {
      return (
        <PanelTabs.List aria-label={ariaLabel} className={className}>
          {children}
        </PanelTabs.List>
      );
    },
    Tab: ({
      id,
      className,
      isDisabled,
      children,
    }: {
      id: Aria.Key;
      className?: string;
      isDisabled?: boolean;
      children?: React.ReactNode;
    }) => (
      <PanelTabs.Trigger value={id} disabled={isDisabled} className={className}>
        {children}
      </PanelTabs.Trigger>
    ),
    Indicator: () => null,
    Badge: PanelTabs.Badge,
    Panel: ({
      id,
      className,
      children,
    }: {
      id: Aria.Key;
      className?: string;
      children?: React.ReactNode;
    }) => (
      <PanelTabs.Content value={id} className={className}>
        {children}
      </PanelTabs.Content>
    ),
  }
);
