# Design Rules

Visual system and UI conventions for `apps/web`, plus the domain error-handling convention shared by loaders and application queries. Tokens live in `apps/web/src/app.css`; components consume them through Tailwind classes. Routes, page contracts and accessibility patterns are in [Frontend Surface](FRONTEND.md); layout archetypes and page-level UI decisions are in the [decision log](../decisions/product-ui.md).

## Key code

- `apps/web/src/app.css` — all tokens (`:root`, `.dark`), `@theme inline` mapping, keyframes, base layer, utility classes
- `apps/web/src/lib/components/primitives/ui/` — styled primitives (Bits UI wrappers and custom)
- `apps/web/src/lib/components/primitives/visual/` — `GlassPanel`, `TabStrip`, `FilterTabs`, `Countdown`, `Crumbs`, `DifficultyTick`, `DotGrid`, `RankBadge`
- `apps/web/src/lib/components/primitives/layout/` — `PageHeader`, `PageHero`, `PageContainer`, `MarkdownRenderer`, `ThemeToggle`, `Footer`
- `apps/web/src/lib/components/features/coursework/` — assessment surfaces, `StatusPill`, `type-accent.ts`
- `apps/web/src/lib/utils/verdict-style.ts`, `theme-colors.ts`, `css.ts` (`cn()`), `monaco-themes.ts`
- `apps/web/src/lib/stores/theme.ts`
- `scripts/check-retired-colors.mjs`, `scripts/check-design-tokens.mjs`, `scripts/check-query-returns.mjs`

## Styling stack

- Tailwind CSS 4 (`@tailwindcss/vite`) with `tw-animate-css`. `@theme inline` maps every custom property to a utility (`bg-primary`, `text-success-strong`, `shadow-rest`, `rounded-xl`, `text-title`, `z-[var(--z-toast)]`).
- `tailwind-variants` (`tv()`) for components with variants; export the variant type (`ButtonVariant`, `BadgeVariant`, `CardVariant`).
- `cn()` (`clsx` + `tailwind-merge`) for conditional classes.
- Dark mode: `.dark` class on `<html>` (`@custom-variant dark`). Theme mode is `light` / `dark` / `system` (default `system`), persisted in `localStorage` key `nojv-theme`.

## Tokens

All colors are CSS custom properties in `app.css`, redefined under `.dark`. Components never hardcode hex; `scripts/check-retired-colors.mjs` (`pnpm lint:retired-colors`, part of `pnpm lint:repo` and `pnpm ci:verify`) fails if retired burnt-orange/brown palette values appear in `apps/web/src/**/*.{svelte,ts,css}`.

| Group        | Tokens                                                                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Brand        | `--primary` teal (`#1d8c9c` light, `#36a3b0` dark), `--primary-foreground`                                                                              |
| Surfaces     | `--background`, `--card`, `--popover`, `--panel`, `--panel-strong`, `--sidebar-*`                                                                       |
| Borders      | `--border`, `--border-subtle` (dividers), `--border-strong` (outline-only treatments)                                                                   |
| Status       | `--success`, `--warning`, `--destructive`, `--info` (OKLCH), each with a `*-strong` text variant (except info); `--muted-foreground`                    |
| Verdict-only | `--verdict-orange` (RE), `--verdict-purple` (MLE), `--verdict-cyan` (pending)                                                                           |
| Charts       | `--chart-1` teal, `--chart-2` slate, `--chart-3` green, `--chart-4` amber, `--chart-5` sage                                                             |
| Type accents | `--type-assignment` (primary), `--type-exam` (indigo), `--type-contest` (`--chart-4`)                                                                   |
| Ranks        | `--rank-gold`, `--rank-silver`, `--rank-bronze`, `--rank-foreground`                                                                                    |
| Navbar       | `--nav-bg`, `--nav-rule`, `--nav-idle`, `--nav-logo`, `--nav-active-bg`, `--nav-active-fg` (always-dark bar)                                            |
| Radius       | `--radius-xs` 6px, `sm` 8, `md` 12 (`--radius`), `lg` 16, `xl` 24, `2xl` 32, `3xl` 40, `full`                                                           |
| Shadow       | `--shadow-rest`, `--shadow-hover`, `--shadow-modal`, `--shadow-focus`, `--shadow-inset-highlight`                                                       |
| Motion       | `--duration-instant` 80ms, `fast` 160, `normal` 240, `slow` 320, `page` 400; `--ease-out-soft`, `--ease-in-soft`, `--ease-in-out-soft`, `--ease-spring` |
| Z-index      | `--z-base` 0, `docked` 10, `sticky` 20, `overlay` 30, `dropdown` 40, `modal` 50, `toast` 60, `tooltip` 70                                               |
| Type scale   | `--text-micro` 11px … `--text-display-lg` 60px (1.25 ratio); `--leading-tight` / `snug` / `normal` / `relaxed`                                          |

- Nested radii follow `inner = outer - padding` (for example `rounded-xl` + `p-4` → inner `rounded-sm`).
- Type-accent tokens are identity, not status; use them only for the icon badge, left stripe and hero wash, via `typeAccentVar(kind)`.
- Charts read live token values with `getComputedStyle` through `readThemeColors()` in `lib/utils/theme-colors.ts` (dashboard, admin and profile pages), which tracks theme class changes and falls back to hex values for SSR.

## Typography

| Token         | Fonts (self-hosted `@fontsource`)           | Use                           |
| ------------- | ------------------------------------------- | ----------------------------- |
| `--font-sans` | Manrope 400–700, Noto Sans TC 400–700 (CJK) | All UI text                   |
| `--font-mono` | JetBrains Mono 400, 500, 700                | Code, sample I/O, tabular ids |

Monaco uses JetBrains Mono at 12px with no minimap (`monaco-themes.ts`); read-only source views share the theme. `code`, `time`, `kbd` and `.font-mono` use tabular numerals.

- Font sizes come only from the type scale (`text-micro` … `text-display-lg`). Tailwind's default sizes (`text-xs` … `text-9xl`) and arbitrary `text-[Npx]` sizes are not used; anything below 12px is `text-micro`. Type-scale classes set only the font size; line height is inherited (1.5 from the root) unless a `leading-*` class sets it.
- Small labels use one of two eyebrows. `.eyebrow` (caption size, weight 500, 0.025em tracking, no case change) is for every translated label, including table headers whose cells are words. `.eyebrow-mono` (mono, `text-micro`, uppercase, 0.08em tracking) is only for Latin or numeric codes that never get translated, such as points (`100 pts`) and verdict codes; locale-formatted dates and months are translated text and use `.eyebrow`. Chinese text is never `uppercase` or widely tracked (UI-19). Pills and badges keep their own size and drop `uppercase` and tracking when they show translated text.
- `scripts/check-design-tokens.mjs` (`pnpm lint:design-tokens`, part of `pnpm lint:repo`) fails on Tailwind's default `text-xs` … `text-9xl` sizes, arbitrary `text-[Npx]` / `text-[Nrem]` sizes, and inline `border-color: var(--border-subtle)` in `apps/web/src`.

## Semantic color map

Consume through Tailwind token classes (`text-success`, `bg-warning/15`), never raw Tailwind palette names or hex.

| Meaning                             | Token                                                                                                                                                                                   |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC                                  | `success`                                                                                                                                                                               |
| WA                                  | `destructive`                                                                                                                                                                           |
| RE / MLE                            | `verdict-orange` / `verdict-purple`                                                                                                                                                     |
| TLE / partial                       | `warning`                                                                                                                                                                               |
| CE                                  | `info`                                                                                                                                                                                  |
| SE                                  | `muted-foreground`                                                                                                                                                                      |
| Pending, queued, compiling, running | `verdict-cyan` (badge pulses)                                                                                                                                                           |
| Difficulty easy / medium / hard     | `success` / `warning` / `destructive` at `/15` bg, `*-strong` text                                                                                                                      |
| Assessment state (`StatusPill`)     | upcoming, scheduled, not started, submitted → `info`; open / in progress (assignment) → `primary`; exam in progress, contest live → `destructive`; draft, closed, ended → neutral muted |

Verdict helpers: `formatVerdictLabel` (short codes AC/WA/TLE/MLE/RE/CE/SE), `verdictTone`, `verdictBadgeVariant`, `difficultyClass` (badge) and `difficultyTextClass` (text only) in `verdict-style.ts`. Verdicts always pair color with the short code.

## Components

Bits UI integrations: Dialog, Select, Tabs, Tooltip, Popover, RadioGroup, DropdownMenu.

| Primitive (`primitives/ui/`) | Variants / notes                                                                                                                                                                                                                                                                                                      |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `button`                     | `default`, `destructive`, `outline`, `secondary`, `ghost`, `link`; sizes `default`, `sm`, `lg`, `icon`, `icon-sm`, `icon-lg`; `IconButton`, `LinkButton`                                                                                                                                                              |
| `badge`                      | `default`, `secondary`, `destructive`, `outline`, `success`, `warning`, `info`, `muted`, `verdict-*`; sizes `xs`, `sm`, `md`; `<a>` or `<span>`                                                                                                                                                                       |
| `card`                       | `surface` (default), `strong`, `flat`, `elevated`, `outline`; sizes `sm`, `md`, `lg`, `hero`; `interactive` lift                                                                                                                                                                                                      |
| `dialog`, `select`           | Bits UI wrappers (full part sets, portal)                                                                                                                                                                                                                                                                             |
| `tooltip`                    | `Tooltip` wraps Bits UI Tooltip: the caller renders the trigger through a `child` snippet that spreads `props`, and passes click handlers to `Tooltip` so they chain with Bits; `TooltipProvider` is mounted once in the root layout, and a `Tooltip` mounted outside it supplies its own                             |
| `tabs`                       | Bits UI Tabs on `GlassPanel` for panel tabs; `visual/TabStrip` is the pill toggle for section switches (buttons, or links when items carry `href`, as on `/problems`); `visual/FilterTabs` is the underline filter bar on list pages, with a `dense` size for the editor bottom panel, roving tabindex and arrow keys |
| `input`, `skeleton`, `toast` | `Skeleton` + `SkeletonTable`; `ToastProvider` + `toast/ToastItem`                                                                                                                                                                                                                                                     |
| Custom                       | `EmptyState`, `TagSelect`, `HelpTooltip`, `ImageDropZone`, `ConfirmDialog`, `CodeBlock`, `CopyButton`, `FilterChips`, `FormField`, `FormError`, `Section`, `StatCard`, `ToggleSwitch`, `VerdictBadge`, `MonacoScriptEditor`, `TableTextColumnFilter`, `TableSelectColumnFilter`, `TableSortButton`                    |

Tables are feature-specific (for example `features/admin/users/UsersTable.svelte`, `features/course/submissions/MatrixTable.svelte`).

Table column controls (UI-12):

- Filters (`TableTextColumnFilter`, `TableSelectColumnFilter`) go on categorical or free-text columns; sorts (`TableSortButton`) go on ordered columns (dates, counts, scores, sizes); no column gets both. An active filter's ✕ clears it, re-applies and returns focus to the header trigger.
- A table with an ordered column always has exactly one active sort (`lib/utils/table-sort.ts`), which is never cleared: clicking the active column flips ↓/↑, clicking another column makes it active at ↓. Inactive sortable headers show a muted ⇅, and only the active `<th>` carries `aria-sort`. Tables without an ordered column have no sort control.
- Right-aligned headers pass `class="ml-0 -mr-1"` to `TableSortButton`.
- Rank-ordered scoreboards, static reference tables and small dashboard widgets are exempt.

## Utility classes (`app.css`)

| Class                           | Effect                                                                            |
| ------------------------------- | --------------------------------------------------------------------------------- |
| `.glass`                        | `--panel` background, 12px backdrop blur, `--border` outline                      |
| `.hover-lift`                   | 160ms `ease-out-soft`; hover lifts 2px and adds `shadow-hover`                    |
| `.fade-up`                      | `fade-up` keyframe (8px rise), `--duration-slow` `ease-out-soft`; first load only |
| `.live-dot`                     | Pulsing primary dot                                                               |
| `.verdict-ac/-wa/-tle/-pending` | Token-tinted verdict chips                                                        |
| `.eyebrow`                      | Caption size, weight 500, 0.025em tracking; translated labels                     |
| `.eyebrow-mono`                 | Mono `text-micro`, uppercase, 0.08em tracking; Latin and numeric codes only       |
| `.focus-ring`                   | 3px `ring` at 50% with offset                                                     |

Keyframes: `fade-up`, `fade-in`, `pulse-soft`, `shimmer`, `pulse-dot`, `marquee`, `verdict-pop`.

## Motion

- Cross-page navigation runs only the view transition (`--duration-fast`); the top bar is excluded and has no entrance animation. After the first client navigation the root layout sets `data-navigated` on `<html>`, which turns `.fade-up` off.
- Hover lift (`.hover-lift`, interactive `Card`) is reserved for clickable cards and list rows. Buttons, tabs and chips change background or border only; `Button` keeps the pressed `scale-[0.98]`.
- No staggered list entrances; rows render in place.
- Svelte `transition:`, `in:`, `out:` and `animate:` take their timing from `#lib/utils/motion.js`: `duration.instant` / `fast` / `normal` / `slow` / `page` mirror the `--duration-*` tokens and `easeOutSoft` mirrors `--ease-out-soft`. Never write millisecond literals or `svelte/easing` curves.
- Svelte transitions run through the Web Animations API, so the global `prefers-reduced-motion` CSS rule does not reach them. Movement (`fly`, `slide`, `flip`) wraps its duration in `motion(...)`, which returns 0 under reduced motion; opacity-only fades may use `duration.*` directly.
- `prefers-reduced-motion` collapses CSS animations and transitions (spinners keep spinning).

`TabStrip` and `FilterTabs` share one selection indicator (`visual/tab-indicator.svelte.ts`): it renders inside the active tab, so it is placed correctly before hydration, and slides from the previous tab over `--duration-normal` with `ease-out-soft`. Under `prefers-reduced-motion` it jumps.

## Surfaces and layout

- Page archetypes Index / Hub / Workspace with `PageHeader` / `PageHero`; horizontal padding comes only from the `(app)` layout `<main>` (UI-09).
- Top-level surfaces are glass panels (`GlassPanel`, `Card`, `.glass`), not opaque fills.
- Border weight follows elevation: panels with `shadow-rest` / `shadow-hover` use `border-border-subtle`; flat shadowless surfaces use `border-border`; internal dividers always `border-border-subtle` (`divide-border-subtle` on `divide-y` lists; a parent's inline `border-color` does not reach the children because the base layer sets every element's border color); floating overlays on unknown backgrounds (toasts, tooltips, popovers) keep `border-border`; `border-border-strong` only for deliberate outline-only treatments.
- Header (`features/layout/Header.svelte`): full-width always-dark `.app-nav` bar on `--nav-*` tokens, icon + label nav items, active item on `--nav-active-bg`; pill locale switcher (active `bg-primary text-primary-foreground`), `ThemeToggle`, avatar `UserMenu`; `MobileNavDrawer` below `lg`.
- Tooltips: one look for every tooltip (`Tooltip`, `HelpTooltip`): `bg-popover`, `border-border`, `rounded-md`, `text-caption`, `shadow-hover`, arrow, at `--z-tooltip`, opening after 200ms. Icon-only buttons and links carry an `aria-label` and show it in a `Tooltip`, never a native `title`; `title` is for the full text of truncated content. `HelpTooltip` is a `CircleHelp` icon beside a field label for concept explanations; what stays as visible help text follows UI-26.
- Form fields: `FormField` owns label, required `*`, help, hint and error. `layout="stacked"` (default) puts the label above the control; `layout="inline"` puts it in a 220px column at `md+` for settings pages. `help` renders a `HelpTooltip` beside the label; `hint` stays on screen and is only for limits and consequences (UI-26). The hint and error get the ids `<for>-hint` and `<for>-error` for the control's `aria-describedby`. Contest schedule inputs show `UTC+8` beside the field instead of a separate time-zone line; `LateSubmissionFields` (assignment and exam schedules) still shows one time-zone line above its fields.
- Dialog overlays use `bg-background/50` with a 1px backdrop blur at `--z-modal`. New overlays take their z-index from a `--z-*` token; menus and popovers that still use `z-50` predate this rule.
- Toasts: bottom-right stack (full width on mobile) at `--z-toast`; types `success`, `error`, `warning`, `info`, each with an icon on a `/15` token tint and a dismiss button. Each toast is its own `status` (or `alert` for errors) live region; the stack is not. Errors stay 8s, others 4s; hover or focus pauses the timer. Remaining toasts slide into place (`animate:flip`) when one leaves.
- Loading: `Skeleton` / `SkeletonTable`; buttons show an inline spinner; disabled controls `opacity-50`–`60` and `cursor-not-allowed`.
- `EmptyState`: centered icon tile on `primary/10`, title, optional description and CTA.

### Problem workspace

- Split pane per [Frontend Surface](FRONTEND.md#shared-ui-contracts); solve pages fill the viewport and motion stays restrained (UI-14).
- Action bar: Run is a bordered `rounded-full` pill; Submit is a `rounded-full` `bg-success` pill with `text-primary-foreground`; both are `h-8 text-body-sm`. Why either button is disabled is written in the one `role="status"` line beside them (never only a `title`). Autosave reads neutral "Saving…" while dirty and a green check once saved; only a failed save uses `warning`.
- Test results: each case tab is a lucide `Check` / `X` / `Circle` in its `verdictTone`, and failing cases add the short code (`Case 2 TLE`); the tabs follow the tablist pattern (roving focus, arrow keys).
- Submission history: a new submission row slides in and the list reflows with `animate:flip`; pending rows use the `verdict-pending` badge; a row's verdict plays `verdict-pop` once when it turns final, never on first render (UI-14).
- Problem editor: sticky `EditRail` section nav (Basic, Workspace for multi-file, Testcase, Judge, Reference solution) with the publish checklist and actions in the rail (UI-15).

### Course navigation

`CourseTabBar` keeps course links on one horizontally scrollable row and brings the active link into view on navigation and resize.

### Assessment surfaces

Assignment, exam and contest pages share one grammar:

- Detail pages: `AssessmentHero` holds the title and summary on the left and a full-height `HeroSchedule` timeline on the right. `HeroStatus` sits at the bottom left with one clock (the countdown or date that matters now) and, for assignments and exams, the score as `earned/total` (`–` when there is no score). Contests list participants, scoring and scoreboard mode under the clock instead of a score.
- `HeroSchedule` is a borderless vertical timeline of start, deadline and, when late submission is allowed, final close. The line fills and a marker moves with server time; exams label the first segment with the duration. A draft's timeline is neutral and unfilled.
- Drafts are drawn, not labelled: a dashed `border-border-strong` outline on a plain panel, without the type stripe or wash, on every draft surface (assessment heroes and rows, contest list rows, My Problems cards, admin announcements). Status text stays available to screen readers through `sr-only`.
- List pages: `AssessmentRow` shows the title, context and compact Taipei time range together. Countdown and score sit alongside them when the row has room and below them in narrow containers. `AssignmentCard`, `ExamRow`, `ContestPoster`, `ContestRowPast` delegate to it.
- Every published surface carries a 6px (`w-1.5`) left stripe in the type-accent color.
- Manage tabs: see `AssessmentManageTabs` in [Frontend Surface](FRONTEND.md#shared-ui-contracts).

### Markdown and email

- `MarkdownRenderer` renders statements, posts and announcements (`marked`, `marked-katex-extension` for `$…$` / `$$…$$`, `isomorphic-dompurify` with a KaTeX MathML allowlist, `katex.min.css`). Trust and image-proxy rules: SEC-10, SEC-11.
- Home cards share two equal columns on large screens and stack in one shrinkable column on smaller screens. Long announcement and assessment text must stay inside the card.
- List previews (home, course overview, admin announcements) show `markdownToPlainText` from `@nojv/core`, never raw Markdown.
- Announcement bodies are edited with `ImageDropZone`, which uploads through `/api/uploads/image` and inserts the image reference.
- Transactional email look is owned by `@nojv/mailer` (`renderEmail`, `renderMarkdownForEmail`; see [its README](../../packages/mailer/README.md)): one white card, zh-TW first then English, inline styles only, light-theme colors as literal hex because clients cannot read CSS variables.

## Change rules

1. Use existing tokens; raw hex only in `app.css` (and email templates). Verify every change in light and dark.
2. Follow the semantic color map for any new status, verdict or difficulty indicator.
3. Headless behavior (dialogs, menus, tooltips, popovers, selects) uses Bits UI, wrapped under `primitives/ui/`; table filters and row editors use Bits UI, not native `<select>` (UI-12).
4. More than two visual variants → `tv()` with an exported variant type.
5. Share a component only when content converges, not just shape (UI-11).
6. Fonts are fixed: Manrope (+ Noto Sans TC) for UI, JetBrains Mono for code.
7. Prefer Tailwind utilities; custom CSS lives only in `app.css`.
8. Interactive elements set `type="button"` unless they submit; custom widgets carry `role` / `aria-*`. Focus styles: text inputs, textareas and selects use the `Input` primitive's `focus-ring focus-visible:border-ring`, every other control uses `.focus-ring`, and peer-styled controls (`ToggleSwitch`) copy its 3px `ring-ring/50` with offset. Table rows and full-cell links, where a ring cannot render, use an inset `outline-primary`.
9. Motion is subtle: entrance ≤ 700ms `ease-out-soft`, hover lift 1–2px on clickable cards only, respect reduced motion; JS transitions follow [Motion](#motion).

## Domain error handling

Application queries throw `NotFoundError` (or another `HttpError`) when the caller expects a known entity. They return `T | null` only when absence is a valid business state. Loaders wrap in `handleLoad()` and API/form handlers in their wrappers, which map `HttpError` to the matching SvelteKit status, so routes never hand-roll `if (!x) error(404)` (see WEB-03).

Allowed nullable patterns:

- Toggle helpers where "nothing to flip" is a no-op (`toggleUserDisabled`, `toggleAnnouncementPin`, `toggleAnnouncementPublish`).
- Already-in-target-state no-ops (`unfreezeContest` returns `null` when not frozen).
- `find*` lookups whose miss is a normal outcome (`contestRepo.findByInviteCode`).

Infrastructure:

- `packages/application/src/shared/require.ts` — exists-else-throw helpers (`requireProblem`, `requireContest`, `requireCourse`, `requireUser`, `requireCourseAssignment`).
- `apps/web/src/lib/server/shared/load-wrapper.ts` — `handleLoad()`; rethrows redirects and sub-500 SvelteKit errors, converts `HttpError` via `classifyRequestError`.

Enforcement: `scripts/check-query-returns.mjs` (`pnpm lint:application-queries`, part of `pnpm lint:repo` and `pnpm ci:verify`) scans `packages/application/src/` for exported `get*` / `load*` / `fetch*` / `require*` functions that `return null`. Escape hatch: a leading `// intentional-nullable: <why>` comment, only for the patterns above.
