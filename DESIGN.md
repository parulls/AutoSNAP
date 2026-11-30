---
name: AutoSNAP
description: Internal Bank SUMUT console for SNAP API testing.
colors:
  primary: "#5e6ad2"
  primary-hover: "#4f5bc4"
  primary-soft: "#eef0fb"
  background: "#f7f8fa"
  surface: "#ffffff"
  surface-hover: "#f4f5f8"
  inset: "#f8fafc"
  row: "#f1f5f9"
  sidebar: "#0f1117"
  sidebar-hover: "#1a1d27"
  text-primary: "#1a1d26"
  text-secondary: "#6b7280"
  text-disabled: "#9ca3af"
  button-ink: "#334155"
  slate-mid: "#475569"
  border: "#e3e5ea"
  control-border: "#cbd5e1"
  success: "#16a34a"
  danger: "#dc2626"
  skipped: "#64748b"
  focus: "#93c5fd"
  scrim: "#0f172a80"
  passed-bg: "#f0fdf4"
  passed-text: "#15803d"
  passed-border: "#bbf7d0"
  failed-bg: "#fef2f2"
  failed-text: "#b91c1c"
  failed-border: "#fecaca"
  warning-bg: "#fffbeb"
  warning-text: "#b45309"
  warning-border: "#fde68a"
  info-bg: "#eff6ff"
  info-text: "#1d4ed8"
  info-border: "#bfdbfe"
typography:
  display:
    fontFamily: "Inter, Arial, sans-serif"
    fontSize: "28px"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "normal"
    fontFeature: "tabular-nums"
  headline:
    fontFamily: "Inter, Arial, sans-serif"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.6px"
  title:
    fontFamily: "Inter, Arial, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "-0.25px"
  body:
    fontFamily: "Inter, Arial, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
  label:
    fontFamily: "Inter, Arial, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.35
    letterSpacing: "normal"
  code:
    fontFamily: "Consolas, \"Courier New\", monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.7
    letterSpacing: "normal"
rounded:
  sm: "5px"
  nav: "7px"
  md: "8px"
spacing:
  space-1: "4px"
  space-2: "8px"
  space-3: "12px"
  space-4: "16px"
  space-5: "20px"
  space-6: "24px"
  label-gap: "6px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
    height: "36px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.button-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
    height: "36px"
  button-secondary-hover:
    backgroundColor: "{colors.surface-hover}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
    height: "36px"
  button-text:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "5px 10px"
    height: "32px"
  button-text-hover:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary-hover}"
    rounded: "{rounded.md}"
    padding: "5px 10px"
    height: "32px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
    height: "36px"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
    padding: "16px"
  nav-item:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.control-border}"
    rounded: "{rounded.nav}"
    padding: "11px 12px"
  nav-item-active:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    rounded: "{rounded.nav}"
    padding: "11px 12px"
  status-badge:
    backgroundColor: "{colors.inset}"
    textColor: "{colors.slate-mid}"
    rounded: "{rounded.sm}"
    padding: "3px 8px"
  status-badge-passed:
    backgroundColor: "{colors.passed-bg}"
    textColor: "{colors.passed-text}"
    rounded: "{rounded.sm}"
    padding: "3px 8px"
  status-badge-failed:
    backgroundColor: "{colors.failed-bg}"
    textColor: "{colors.failed-text}"
    rounded: "{rounded.sm}"
    padding: "3px 8px"
  status-badge-warning:
    backgroundColor: "{colors.warning-bg}"
    textColor: "{colors.warning-text}"
    rounded: "{rounded.sm}"
    padding: "3px 8px"
  status-badge-running:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.info-text}"
    rounded: "{rounded.sm}"
    padding: "3px 8px"
  tab:
    textColor: "{colors.text-secondary}"
    padding: "10px 1px 12px"
  tab-active:
    textColor: "{colors.primary}"
    padding: "10px 1px 12px"
---

# Design System: AutoSNAP

## Overview

**Creative North Star: "The Operator Console"**

The shipped AutoSNAP workspace is an operator console for internal SNAP API testing. A near-black sidebar names the destination. A cool gray canvas holds white cards. The density is a testing bench: metrics, filters, forms, tables, and logs. It is not a marketing page.

One indigo does the pointing. It marks the active sidebar item, the primary button, links, the selected tab, and the focused field. Results use their own washes, so green, red, amber, and blue still mean pass, fail, warning, and running.

The materials are already shared by Dashboard, Dev Site Client, Client Simulator, Master Data, User Management, and API Workspace. New operate screens stay on those cards, underline tabs, 36px fields, existing buttons, tables, and the modal shell.

**Key Characteristics:**

- Near-black sidebar, cool-gray canvas, white hairline cards
- One indigo for the active destination, the primary action, the selected tab, and focus
- Short Inter scale with 13px controls at 36px height
- Low resting shadow on cards; deep shadow only on dialogs
- Status washes kept apart from the indigo

## Colors

The palette is a cool gray console with one indigo signal and a separate set of result washes. Values below match the custom properties and the fills that actually paint.

### Primary

- **Indigo Signal** (`colors.primary`): The active sidebar item, the primary button, links, the active tab underline, and the focused field border.
- **Indigo Pressed** (`colors.primary-hover`): Primary button hover.
- **Indigo Wash** (`colors.primary-soft`): Running badges, the active metric card, text-button hover, and the soft primary icon button.

### Neutral

- **Cool Canvas** (`colors.background`): The main column behind the cards.
- **Card White** (`colors.surface`): Cards, fields, menus, and labeled buttons.
- **Hover Gray** (`colors.surface-hover`): Secondary button and icon-button hover.
- **Inset Wash** (`colors.inset`): Table headers, code blocks, disabled fields, filter bars, and the default badge.
- **Row Line** (`colors.row`): The divider under table cells.
- **Console Black** (`colors.sidebar`): The sidebar.
- **Console Hover** (`colors.sidebar-hover`): Sidebar item hover.
- **Ink** (`colors.text-primary`): Titles and body text.
- **Slate Label** (`colors.text-secondary`): Breadcrumbs, help, table headers, and inactive tabs.
- **Disabled Gray** (`colors.text-disabled`): Placeholders.
- **Button Ink** (`colors.button-ink`): Secondary button label and response code text.
- **Slate Mid** (`colors.slate-mid`): The default badge and disclosure summaries.
- **Hairline** (`colors.border`): Card, table, and modal dividers.
- **Control Stroke** (`colors.control-border`): Field borders and inactive sidebar labels.
- **Focus Blue** (`colors.focus`): The 3px focus outline on buttons and links.
- **Modal Scrim** (`colors.scrim`): The dim layer behind dialogs.

### Status

- **Pass Green** (`colors.success`): Completed progress and the success icon button. Badge text is the darker **Pass Text** (`colors.passed-text`) on **Pass Wash** (`colors.passed-bg`), inside **Pass Line** (`colors.passed-border`).
- **Fail Red** (`colors.danger`): Errors, the danger button, invalid fields, and the modal close button. Badge text is **Fail Text** (`colors.failed-text`) on **Fail Wash** (`colors.failed-bg`), inside **Fail Line** (`colors.failed-border`).
- **Amber Wash** (`colors.warning-bg`), **Amber Line** (`colors.warning-border`), and **Amber Text** (`colors.warning-text`): Warning badges and validation notes.
- **Info Wash** (`colors.info-bg`), **Info Line** (`colors.info-border`), and **Info Text** (`colors.info-text`): Running badges, completed counts, and privilege tags.
- **Slate Skip** (`colors.skipped`): Disabled field text and the resting icon button.

### Named Rules

**The Indigo Signal Rule.** Primary indigo is reserved for the active sidebar item, the primary button, links, the active tab underline, and the focused control border.

**The Status Wash Rule.** Pass, fail, warning, and running are pale washes with darker text. They do not borrow the primary button fill. Running is info text on the indigo wash, not a solid indigo pill.

## Typography

**Display / UI font:** Inter (with Arial, then sans-serif)
**Code font:** Consolas (with Courier New, then monospace)

**Character:** One utilitarian UI face at a short scale. Titles are semibold with a little negative tracking. Controls stay at 13px. Payloads switch to monospace and do not restyle the surrounding UI.

### Hierarchy

- **Display** (600, 28px, 1.15, tabular figures): Dashboard metric figures.
- **Headline** (600, 24px, 1.35, tracking -0.6px): The page title in the top bar. Under 760px it steps to 22px.
- **Title** (600, 17px, 1.4, tracking -0.25px): Card and section titles. Modal titles step to 16px at line-height 1.35.
- **Body** (400, 14px, 1.5): The page default. Tabs use this size at weight 500.
- **Label** (500, 13px, 1.35): Field labels. Button labels and input text are 13px with an 18px line-height; inputs are weight 400.
- **Code** (400, 13px, 1.65 to 1.7): Editors and response blocks. Consolas, Courier New, monospace.
- **Help** (400, 12px, 1.5): Section descriptions, breadcrumbs, captions, and field help, in Slate Label.
- **Column title** (600, 11px, tracking 0.45px): Table headers, in Slate Label on the inset wash.

### Named Rules

**The One Face Rule.** Workspace text is Inter, with Arial and sans-serif behind it. Payloads, editors, and response blocks are Consolas, with Courier New behind them.

**The Workspace Scale Rule.** Metrics are 28px at weight 600. Page titles are 24px at weight 600. Section titles are 17px at weight 600. Body copy is 14px at weight 400. Controls are 13px. Help and captions are 12px. Column titles are 11px at weight 600.

## Layout

The shell is a full-viewport grid, `100dvh`, with a `232px` sidebar and a scrolling main column. Collapsing the sidebar sets the rail to `72px`. At `760px` the shell becomes a `64px` rail, nav labels hide, and the main padding tightens from `20px` to `18px 14px`. The page title and a 12px breadcrumb sit in a top bar, with the account menu at the right.

Spacing follows a 4px scale: 4, 8, 12, 16, 20, and 24. Field labels sit 6px above the control. Fields in a grid gap 12px. Sections gap 16px. The main column is padded 20px. Cards are padded 16px.

Page grids that already ship:

- Dashboard metrics: auto-fit columns with a `160px` minimum, gap `14px`. Two columns under `1150px`, one column under `760px`.
- Dev Site Client and Client Simulator: two columns, `minmax(0, 1.12fr)` and `minmax(0, 1fr)`, stacking at `1150px`.
- API Workspace: three columns, `minmax(220px, 280px)`, `minmax(0, 1fr)`, and `minmax(240px, 320px)`, gap `16px`, stacking at `1100px`.
- Forms: two columns, one column under `760px`.

### Named Rules

**The Fixed Shell Rule.** The app is a 100dvh grid: a 232px sidebar and a scrolling main column padded 20px. The sidebar collapses to 72px, and at 760px the shell becomes a 64px rail with labels hidden.

## Elevation & Depth

Depth is a hybrid of tonal layering and a very low shadow. The canvas is Cool Canvas, the card is Card White, and the sidebar is Console Black. Cards carry a hairline plus the resting elevation. Menus float a step higher. Dialogs are the only deep shadow. The run log is a dark inset, not a lifted card.

### Shadow Vocabulary

- **Resting card** (`box-shadow: 0 1px 2px #0f111714, 0 1px 3px #0f11170a`): Cards at rest.
- **Control** (`box-shadow: 0 1px 2px #0f111714`): Labeled buttons and icon buttons.
- **Menu** (`box-shadow: 0 12px 30px #0f172a1a`): The profile menu.
- **Dialog** (`box-shadow: 0 16px 48px #0f111728`): Modals.
- **Field focus** (`box-shadow: 0 0 0 3px #2563eb18`): Focused inputs and selects, with the border switched to indigo. Buttons and links use a separate 3px Focus Blue outline, offset 3px.

### Named Rules

**The Hairline Card Rule.** Content cards rest on a 1px hairline and the low elevation shadow. The deep shadow is for dialogs. Metric cards are the hover exception: a faint blue shadow, not a hard offset.

## Shapes

Corners are small and consistent. The shared radius token is 8px, used by cards, fields, labeled buttons, menus, and dialogs. Sidebar rows, the sidebar toggle, icon buttons, and pagination use 7px. Status badges and privilege tags use 5px. Tabs are not rounded; the active tab is a 2px indigo underline. The run log and code blocks use the same 8px radius as cards, on the inset wash or on a near-black ground.

### Named Rules

**The Shared Radius Rule.** Cards, fields, and labeled buttons use the 8px radius token. Sidebar rows and icon buttons use 7px. Status badges use 5px.

## Components

Buttons, fields, and cards are compact and operational. They share a 36px control height, a hairline or an indigo fill, and a 150ms color transition. Disabled buttons drop to 55% opacity.

### Buttons

- **Shape:** 8px radius, min-height 36px, padding 6px 12px, 13px type at weight 500, gap 6px, plus the control shadow.
- **Primary:** Indigo Signal fill and border, white label. Hover switches fill and border to Indigo Pressed.
- **Secondary:** Card White, Hairline border, Button Ink label. Hover fills with Hover Gray and darkens the label to Ink.
- **Text:** Card White, Hairline border, indigo label, min-height 32px, padding 5px 10px. Hover fills with Indigo Wash.
- **Icon button:** 34px square, 7px radius, Hairline border, Slate Skip icon, control shadow. Hover uses Hover Gray. Primary, success, and danger variants recolor the border and glyph with Indigo Wash, Pass Line, or Fail Line. Press scales to 0.96.
- **Focus:** 3px Focus Blue outline, offset 3px.
- **Danger:** The existing danger button is the destructive confirm. It uses Fail Red as fill and label. Do not mint a new destructive style.

### Chips

- **Status badge:** Inline, 5px radius, padding 3px 8px, 12px type at weight 500, with a 5px dot in the current text color. Default is Inset Wash, Control Stroke, and Slate Mid. Passed, failed, warning, and running use the status washes above. Running uses Indigo Wash with Info Text and Info Line.
- **Privilege tag:** The same 5px radius on Info Wash with Info Text, at 11px.

### Cards / Containers

- **Corner style:** 8px.
- **Background:** Card White on Cool Canvas.
- **Shadow strategy:** Resting card shadow. See Elevation & Depth.
- **Border:** 1px Hairline.
- **Internal padding:** 16px. A section header holds a 17px title and a 12px description, then the body.

### Inputs / Fields

- **Style:** Card White, 1px Control Stroke, 8px radius, min-height 36px, padding 8px 12px, 13px type at weight 400. The label above is 13px at weight 500, 6px away. Placeholder is Disabled Gray.
- **Focus:** Border becomes Indigo Signal and the field-focus ring appears. Select chevrons recolor to indigo on focus.
- **Error:** Border and message use Fail Red. The message is 12px at weight 400.
- **Disabled:** Inset Wash background and Slate Skip text.
- **Textarea:** Min-height 96px, vertical resize. Code editors use the code face on Inset Wash.

### Navigation

The sidebar is Console Black. Items are full width, transparent, 7px radius, padded 11px 12px, with Control Stroke labels. Hover fills Console Hover and turns the label white. The active item is a solid Indigo Signal fill with a white label. Items are 5px apart. Under 760px only the icon rail remains.

### Tabs

Tabs sit on a Hairline, in a row with a 20px gap. Each tab is text only: 14px, weight 500, Slate Label, padding 10px 1px 12px, with a transparent 2px bottom border. Hover turns the label indigo. Active keeps the indigo label and turns that 2px border indigo. Inside a master-data card the same underline gains 12px of horizontal padding and an inset wash on hover. Do not replace this with a pill or a segment.

### Tables

Tables are 13px, full width, left aligned. Headers are the column-title style on Inset Wash, padded 11px 12px, with a Hairline rule above and below. Cells are padded 14px 12px with a Row Line divider. Row hover is the inset wash. A caption under a cell is 12px Slate Label. An empty table says so in 13px Slate Label, centered, with 40px of vertical padding.

### Modals

Dialogs use the card shell at 8px radius and the dialog shadow, centered on the Modal Scrim. The default width is `min(720px, 100%)`. Confirmations are `440px`. Wide run dialogs are `960px`. The header, body, and footer are three rows: the header and footer stay put, and the body scrolls. Header and footer are separated by a Hairline. The title is 16px at weight 600, with optional 12px help. The close control is a 34px Fail Wash square with Fail Red, in the header row. Footer actions align to the end, using secondary, primary, or the existing danger button. Nested confirms stack above the form; they do not add a second blur.

## Do's and Don'ts

### Do:

- **Do** keep every workspace page in the fixed shell: a 232px console-black sidebar and a cool-canvas column padded 20px.
- **Do** place tools and records on white cards with a 1px hairline, 8px radius, 16px padding, and the low elevation shadow.
- **Do** use indigo for the active sidebar item, the primary button, links, the active tab underline, and the focused field border.
- **Do** size labeled buttons and text fields to 36px height and 13px type. Fields are padded 8px by 12px. Primary and secondary buttons are padded 6px by 12px.
- **Do** show pass, fail, warning, and running as status washes in a 5px badge.
- **Do** open editing and confirmation in the modal shell: dim scrim, fixed header, scrolling body, and end-aligned footer actions.

### Don't:

- **Don't** invent a second palette, a new typeface, or a marketing hero on workspace pages.
- **Don't** copy the sign-in gate (gradient slab, 40px headline) into a tool screen.
- **Don't** drop the card hairline or switch the low elevation for a hard offset shadow.
- **Don't** turn tabs into pills or a segmented control. Tabs are text on a hairline with a 2px indigo underline when active.
- **Don't** paint pass, fail, or warning with the primary indigo fill.
