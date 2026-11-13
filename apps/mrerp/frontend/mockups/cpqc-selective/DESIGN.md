---
name: "CPQC selective sync — review mockup"
description: "A narrow MRERP operational extension that exposes partial freshness without claiming complete reconciliation."
colors:
  primary: "#ffc400"
  primary-hover: "#e8b200"
  carbon: "#090909"
  ink: "#11110f"
  paper: "#fbfbf8"
  surface: "#ffffff"
  mineral: "#f5f5f1"
  line: "#deded7"
  muted: "#686863"
rounded:
  control: "5px"
---

## Overview

Operate mode for CEO/Leader review of the proposed five-slot CPQC collection workflow. This is a local mockup, not an operational release or new visual identity. It extends the repository's Yellow Thread design language and preserves the existing CRMAdsLedger component and stylesheet.

The defining interaction is a compact freshness line opening a right-side inspection drawer. The user can distinguish updated sources, retained snapshots, pending verification and discrepancies without leaving the table.

## Colors

Carbon belongs to the simulation ribbon. Yellow marks the primary collection button and current schedule slot. White and mineral separate controls, source rows and inspection sections; thin neutral rules provide structure. The ledger retains its incumbent yellow totals and blue percentage rows.

## Typography

The inherited Barlow Condensed headings and DM Sans operational text remain authoritative. The page title is 34 px; the drawer heading is 30 px. Toolbar labels, source records and explanatory text use compact 11–13 px sizes. Numerical summaries use tabular figures.

## Layout

Desktop uses a compact heading, one wrapping toolbar, a freshness line and the full-width existing ledger. The ledger keeps all dates and horizontal scrolling rather than compressing the month to viewport width.

The drawer is at most 640 px wide and fills viewport height. Its header and mockup footer frame a scrolling body containing five time slots, progress, source filtering, the source table and collapsed details. At 700 px and below, the toolbar wraps and the drawer fills the viewport. The source table has its own bounded scrolling region.

## Elevation & Depth

Flat surfaces and hairline boundaries carry hierarchy. A translucent dark backdrop separates the open native dialog from the report; there are no decorative shadows or cards.

## Shapes

Controls have small corners. Tables and schedule cells retain square geometry. The progress indicator is a thin horizontal bar rather than a large decorative metric.

## Components

- **Simulation ribbon:** persistent “MOCKUP · DỮ LIỆU MINH HỌA”, scenario selector and explicit next-step control.
- **Freshness line:** priority progress, outstanding sources and an explicit mixed-new/old-data statement; one button opens details.
- **Inspection drawer:** source freshness, pause/resume, full reconciliation, monetary comparison, elapsed-time breakdown and schedule simulation.
- **Ledger:** imported production component; synthetic fixtures only. Wrapper control rules exclude ledger controls.
- **Feedback:** short inline notices; keyboard focus ring, native dialog focus containment and Escape handling.

## Do's and Don'ts

- Keep simulation labels visible on both the report and drawer. The 126 sources, cost values and elapsed times are illustrative, not measurements or production evidence.
- Keep the original table layout, fonts, column dimensions and date-window behavior.
- Distinguish partial publication from complete verification. A zero discrepancy on available data does not prove every source was checked.
- Keep expensive implementation and scheduling changes outside this mockup until approval.
- Do not infer production permissions, rates or API contracts from the prototype.

Provenance: extracted from this folder's main.tsx, style.css and index.html, with desktop.png, drawer.png, mobile.png and mobile-drawer.png serving as local browser captures. Raster files are screenshots of synthetic UI; no external or generated artwork is used. Global PRODUCT.md and DESIGN.md remain unchanged.
`nPanel rút gọn theo phản hồi: rộng 480px, một trạng thái và tiến độ, một hành động theo tình huống. Bỏ timeline 5 ô và nút bước tiếp trong drawer; nguồn/đối chiếu/thời gian/lịch đóng mặc định. Kiểm tra bằng verify-simple.cjs.
