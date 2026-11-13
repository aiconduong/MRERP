---
name: CRM order workspace mockup
description: CRM application shell with Sheet-aligned order columns and derived employee statistics.
colors:
  paper: "#ffffff"
  canvas: "#fbfbf8"
  ink: "#171815"
  primary: "#ffcf00"
  primary-ink: "#151500"
  border: "#dedfd7"
  header: "#f3f3ee"
  muted: "#7a7d72"
  total-wash: "#fff1b8"
typography:
  title:
    fontFamily: "Arial, sans-serif"
    fontSize: "28px"
    fontWeight: 750
    letterSpacing: "-.8px"
  body:
    fontFamily: "Arial, sans-serif"
    fontSize: "13px"
  cell:
    fontFamily: "Arial, sans-serif"
    fontSize: "12px"
    lineHeight: "18px"
  label:
    fontFamily: "Arial, sans-serif"
    fontSize: "11px"
rounded:
  control: "5px"
  table: "6px"
  dialog: "8px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-ink}"
    padding: "7px 10px"
  table-cell:
    backgroundColor: "{colors.paper}"
    typography: "{typography.cell}"
    height: "43px"
    padding: "9px 12px"
---

# Design System: CRM order workspace mockup

## Overview

**Creative North Star: "CRM order workspace"**

The latest user correction establishes a CRM application mockup. The supplied MR_DATA SP WIN Sheet informs the order columns and data relationships, not spreadsheet chrome. The shipped interface has a sidebar with two destinations, a page heading, filters and an order table. Formula-bar elements remain hidden implementation details; there are no visible bottom sheet tabs or column-letter headings.

This document applies only to this mockup directory. It does not establish a production ERP design system, change MRECRM ownership of orders, or authorize API integration. Arial is the observed implementation family, not a new ERP brand commitment.

**Key Characteristics:**

- White sidebar and warm off-white workspace.
- Yellow primary actions and active navigation.
- Named order columns and an employee/day statistics ledger.
- Clearly labeled synthetic, in-memory behavior.

## Colors

### Primary

Yellow identifies the add-order action and active navigation destination; dark text maintains contrast. Selected cells use a restrained pale yellow fill and inset outline.

### Secondary

Yellow-tinted totals distinguish aggregate ledger values. Review-state cells preserve textual labels alongside their warning or blocked colors.

### Neutral

White surfaces sit against a warm off-white canvas. Muted headings, subtle horizontal rules and quiet borders organize the table without spreadsheet-style vertical grid lines.

**The Meaningful Accent Rule.** Keep yellow tied to active navigation, actions, selection and totals.

## Typography

Arial serves the whole mockup. The page title is substantially larger and heavier than the compact body and table text. Table headings use a small semibold label treatment; numeric cells use tabular numerals. Mobile reduces the page title and navigation size.

## Layout

A fixed-width left sidebar holds the two destinations: Quản lý đơn hàng and Thống kê. The remaining viewport contains a top breadcrumb/mockup strip, page heading, wrapping toolbar, independently scrolling table and status line. The sidebar is 208px wide; the workspace has 26px horizontal padding. Order rows are comfortably spaced with named column headings, horizontal separators and a narrow row-number rail.

At 700px and below, the sidebar becomes a horizontal navigation strip and workspace padding reduces. The table retains horizontal scrolling. Existing 650px rules also stack the status text and adjust form controls. Statistics keep a sticky employee column and paired revenue/count rows with daily drill-through values.

## Elevation & Depth

The workspace uses flat white surfaces with thin borders. Only modal dialogs have an ambient shadow and dim backdrop. Selection is conveyed by an inset outline and pale fill. Keyboard focus retains the visible blue outline from the implementation; it is distinct from yellow active state.

## Shapes

Controls and the table container have small rounded corners. Dialogs use slightly larger corners. Data rows remain rectangular; the view does not introduce dashboard metric cards.

## Components

### Buttons

The primary action is solid yellow with dark text and a darker-yellow hover state. Secondary utilities are quiet, while replay has a white fill and border. Keyboard focus remains visible and disabled actions reduce opacity.

### Inputs / Fields

Toolbar fields are white, lightly bordered controls with compact rounded corners. Dialog inputs have additional padding. Pending-order resolution requires a reason and uses native validity feedback.

### Navigation

The sidebar offers only order management and statistics. Active navigation uses a yellow fill and bold dark text. On narrow screens these same two destinations move above the workspace.

### Order Table

Named columns follow the supplied Sheet data structure. Rows use horizontal rules and clipped values. Selecting a cell supports keyboard traversal; Enter or double-click opens details. The hidden legacy cell readout is not a visible formula-bar feature.

### Employee Ledger

The ledger uses dark column headings, yellow totals, paired revenue/count rows and a sticky employee column. Daily number buttons reveal contributing accepted orders. Shipping is excluded from revenue; missing prices retain partial-total explanations.

## Do's and Don'ts

### Do:

- **Do** keep the CRM sidebar, page heading and named order columns.
- **Do** derive statistics and drill-through from the same synthetic order collection.
- **Do** retain mockup labeling, written review states and keyboard focus indicators.

### Don't:

- **Don't** restore visible spreadsheet formula bars, column letters or bottom sheet tabs.
- **Don't** promote these scoped mockup styles into the ERP design system.
- **Don't** present simulated receipt, duplicate handling or statistics as production integration.
