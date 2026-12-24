# Frontend components

The frontend owns its component source. `components.json` configures shadcn/ui
with the `radix-nova` style and the public `@reui` registry. HeroUI is no longer a
dependency.

The visual baseline is ReUI’s default preview: **Inter, neutral colors, and Nova**.
Inter is self-hosted through `@fontsource-variable/inter`. `app/ui-theme.css` owns
the light/dark palette, sidebar tokens, chart tokens, and semantic status colors.
The base radius is 0.625rem; standard body copy is 14px. Inputs retain 16px text
on mobile to avoid browser input zoom.

`card.tsx` and the classes in `nova-styles.ts` come from the official
`https://ui.shadcn.com/r/styles/radix-nova/` registry; the button variants follow
the same source. State selectors are adapted for React Aria where necessary.
Compatibility aliases such as `Button`’s `primary`/`tertiary` and `md` map onto
Nova’s default/secondary variants and default size.

Use `muted` and `accent` for backgrounds and their `*-foreground` tokens for text.
Use `primary` for emphasis and primary actions. Avoid fixed neutral colors,
sub-12px UI copy, and page-level overrides of shared control sizes/radii. Domain
severity colors, user-defined tag colors, print-document layouts, and decorative
marketing artwork are content rather than additional component themes.
Compact stat cards retain their established 110px layout and use these tokens.

- `button.tsx`, `card.tsx`, and `dialog.tsx` provide Nova-styled primitives. Prefer
  `asChild` when a button renders a link, so the result has one interactive element.
- `badge.tsx` comes from ReUI's public Radix registry. `Chip` maps the app's status
  tones to its variants.
- `primitives.tsx`, `collections.tsx`, `overlays.tsx`, and `date-controls.tsx` expose
  the app's existing compound composition API through `index.ts`. They keep page
  changes small while centralizing styling. Collections, form fields, dates, and
  colors use React Aria for keyboard navigation, validation, and accessible state.
- `overlay-portal.tsx` keeps collection and date popovers inside the containing
  Radix dialog's focus scope. Use it for any additional portalled controls.
- `app/ui-theme.css` defines light/dark shadcn and ReUI tokens and the app's surface
  aliases. Keep these aliases when extending the theme; charts use them too.
- `components/toast.tsx` adapts the app's toast API to Sonner, including durations
  and actions.

Install additional components from `services/frontend` with the shadcn CLI, for
example `pnpm dlx shadcn@latest add @reui/badge`. Review overwrite prompts: installed
components are local source and may contain app-specific integration changes.
Do not overwrite an existing shared component without migrating its consumers.

Use `pnpm lint`, `pnpm exec tsc --noEmit`, and `pnpm build` after changing shared
controls. Also exercise selection, keyboard focus, and nested overlays in the
browser; a type check cannot verify these behaviors.

### Charts and particles

Charts come from [Bklit](https://ui.bklit.com) (`@bklit` in `components.json`). The
installed sources in `components/charts/` stay as shipped; do not edit or import them
in pages. Use the wrappers here, which add tokens, tooltips, and a table for screen readers:

- `ParticleTrend`: one value over time, drawn as a particle line.
- `SeverityTrend`: `ParticleTrend` with a severity selector above it.
- `DayBars`: one small bar per day for a table row, with a tooltip and link per day.
- `RankedBars`: categories compared by length, such as the most used tools.
- `ShareBar`: one thin bar split into shares, such as the severity mix in a list row.
  Always put the values next to it as text.
- `StackedBars` and `ChartLegend`: parts of a whole per day or per scan, with optional
  totals and click targets.

`pnpm dlx shadcn@latest add @bklit/<name>` appends its own `--chart-*` colors and a dark
variant to `app/globals.css`. Remove that block again: the chart tokens live in
`app/ui-theme.css`.

`ScanHologram` (`components/scans/`) is the particle picture of a pending or running scan. Each
pipeline stage maps to a shape in `scan-live-view.tsx`; add new stages there.

`FindingsGlobe` shows findings as dots, the worst at the center: one dot per finding on the
dashboard, one per package on a scan (`rest` adds the packages without findings). It is
decorative, so write the numbers next to it, and leave it out when there are only a few dots.

`ParticleField` draws drifting particles behind a hero. It is
decorative, takes its color from `currentColor`, pauses off screen, and stands still with
reduced motion. Keep it away from tables and forms.

### Statistics

Use `StatStrip` with `StatStripItem` for the figures of a page: one bordered card with a
cell per figure. Numbers roll when they change, `tone` takes a status or a severity, and
`onPress` turns a cell into a filter. Do not restyle a `Card` or `Button` for another
metric design.

Figures that are parts of one whole, such as severities, are not a strip: show the total
with its breakdown, as in `FindingsOverview` on the dashboard.

### Which component for what

| Need                                | Use                            | Not                                                          |
| ----------------------------------- | ------------------------------ | ------------------------------------------------------------ |
| Records compared by column          | `Table` in a `ListPanel`       | PanelUI Table: no row links, selection, or keyboard rows     |
| Things with one or two details      | `ResourceList`                 | `Table`                                                      |
| Figures of a page                   | `StatStrip`                    | PanelUI Kpi or Stat: one card per figure takes too much room |
| One choice, with pictures or prices | `ChoiceCards`                  | radio buttons                                                |
| One choice, two to four short words | `SegmentedControl`             | `Tabs`, which switch content                                 |
| Chat turns and the field below them | PanelUI `Message` and `Prompt` | `Card` and `TextArea`                                        |
| Progress of a running job           | `ProgressBar`                  | a chart                                                      |
| Missing page                        | PanelUI `NotFound`             | `EmptyState`, which is for empty lists                       |

PanelUI's Timeline, Toolbar, Inspector, Day Grid, Range Meter, and Usage are made for
editors, habits, and model budgets; nothing in JustScan needs them today.
