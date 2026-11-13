---
name: Leadership demo · Yellow Thread
description: Scoped visual record for the static interactive leadership demo.
colors:
  chrome: "#090909"
  yellow: "#ffc400"
  ink: "#11110f"
  muted: "#686863"
  line: "#deded7"
  paper: "#f5f5f1"
---

# Leadership demo · Yellow Thread

## Overview

Mode: Operate. This record applies only to `prototype/leadership-demo`; the global design system and production policy remain owned by their existing sources. The demo preserves the MR ECOM logo, black product bar, yellow active indicator, white work surfaces and quiet neutral context.

## Colors

Yellow marks selected navigation, progress and primary actions. Ink carries primary text; muted text and line dividers support dense lists. Paper backgrounds distinguish filters and secondary surfaces without adding decorative cards.

## Typography

No font files or external font requests are included. CSS names `DM` for body text and `Barlow` for display text, but neither is defined with `@font-face`. The demo therefore uses system fallbacks: body and main headings fall back to Segoe UI and sans-serif; brand and several compact display elements fall back directly to sans-serif. Do not describe the rendered demo as using an embedded condensed font.

Body text is 14px with a 1.5 line height. Main headings are 48px on desktop and 39px on mobile; section headings are 29px. Weight and spacing provide hierarchy within the available system fonts.

## Layout

The MRERP overview starts with an actionable list, followed by company announcements; a secondary rail holds team context and demo guidance. Desktop uses a 196px navigation rail and a 260px context rail. At 1200px the context rail narrows to 220px; at 980px it is hidden and the product navigation becomes a select. At 640px section navigation becomes a horizontally scrolling labeled row and content uses the full width. Role preview remains available on mobile. CRM tables scroll horizontally and Kanban columns stack on mobile.

## Elevation & Depth

Work surfaces are mostly flat, separated by rules and neutral backgrounds. The right-edge detail dialog uses a translucent backdrop and a restrained left shadow. Its short entrance animation runs only when reduced motion is not requested.

## Shapes

Buttons and textareas use small 5px corners. Avatars are circular; list rows and table surfaces rely on straight dividers. Visible keyboard focus uses a 3px contrasting outline.

## Components

List filters expose selected state and counts. Each work item opens its own illustrative detail. A native modal `dialog` provides browser focus containment, a visible close action and Escape dismissal, with focus returned to the trigger when it remains present. The dialog is 510px wide, constrained to the viewport on small screens.

KPI inputs update the illustrative weighted score. Completion requires a comment and valid values from 0 to 100, with an inline alert and focus on the invalid field. Successful actions remove the item from pending work and announce feedback through a live status message.

Role and product controls are explicit simulations. ASSETCONTROL is omitted for the Staff preview; this is not production authorization. Demo actions live in memory; resetting restores completed items and filters, while reloading also restores the default role. Product navigation uses URL hashes and supports browser Back/Forward.

## Do's and Don'ts

- Do keep daily actions prominent and simulation labels visible.
- Do retain labeled mobile navigation, keyboard focus and reduced-motion behavior.
- Don't infer production permissions, business statistics, SSO or integration behavior from this demo.
- Don't introduce real personnel data, secrets or persistent storage into this static sample.
