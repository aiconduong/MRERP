---
name: "MRERP — Webcake review groups"
description: "A scoped extension of the Yellow Thread ledger for compact group review."
colors:
  thread-yellow: "#ffc400"
  ledger-white: "#ffffff"
  ledger-line: "#deded7"
  mineral: "#f5f5f1"
  review-muted: "#66665d"
  review-focus: "#806000"
typography:
  body:
    fontFamily: "DM Sans, Segoe UI, sans-serif"
    fontSize: "13px"
    lineHeight: 1.5
  detail:
    fontFamily: "DM Sans, Segoe UI, sans-serif"
    fontSize: "12px"
rounded:
  control: "4px"
spacing:
  compact: "8px"
  row: "12px"
  field: "16px"
  section: "24px"
components:
  button-primary:
    backgroundColor: "{colors.thread-yellow}"
    rounded: "{rounded.control}"
    padding: "8px 12px"
  button-secondary:
    backgroundColor: "{colors.ledger-white}"
    rounded: "{rounded.control}"
    padding: "8px 12px"
  field:
    backgroundColor: "{colors.ledger-white}"
    rounded: "{rounded.control}"
    padding: "10px"
---

# Design System: MRERP — Webcake review groups

## Overview

**Creative North Star: "The Yellow Thread"**

This extension records the implemented Webcake group-review surface in MRECRM. It inherits the [root design system](../../../DESIGN.md), keeping its flat operational ledger and concise Vietnamese controls. It does not replace the root tokens, shell, or identity. The working mode is Operate: show the cause, inspect evidence inline, select exceptions, and confirm the resulting selection once.

Evidence: [group component](../../../apps/mrerp/frontend/src/crm/WebcakeReviewGroups.tsx), [local styles](../../../apps/mrerp/frontend/src/crm/webcake-review-groups.css), and [review host](../../../apps/mrerp/frontend/src/crm/UnifiedOrderReview.tsx). Recorded from the implementation on 11/11/2026. This is visual and interaction guidance; business rules remain in [CRM requirements](../../product/crm-requirements.md) and [ADR-0074](../../decisions/0074-webcake-order-ads-attribution.md).

**Key Characteristics:**

- Compact cause headers above flat, divided groups.
- Inline evidence, native checkboxes, and an explicit selected fraction.
- One yellow confirmation action beside its selected-count summary.
- Stacked mobile controls with a locally scrolling evidence ledger.

## Colors

Yellow retains its active-navigation and primary-action roles. White rows, mineral column headers, and ledger rules keep dense evidence quiet. Review-muted text distinguishes metadata; review-focus provides the ochre checkbox and keyboard-focus signal.

**The Two Labels Rule.** Group causes use exactly “Lệch nhân sự Ads” and “Nghi trùng đơn”; both may appear together. Their warm fills reinforce the text rather than replace it. The first uses a clay tone and the second a pale amber tone, as captured in the sidecar snippets. These are local cause labels, not a new global status palette.

## Typography

The group surface uses the inherited DM Sans operational face. Body and controls remain compact; metadata, labels, and table content use the smaller detail size. Group causes are bold body text, without an added display heading or eyebrow. Tables use tabular numerals for counts and money. Preserve currency labels beside amounts and keep shipping readable beneath the goods amount.

## Layout

A collapsed group contains its cause, page/date/count/total metadata, cause labels, and “Kiểm tra nhóm”. Opening it reveals evidence, selection, the order ledger, pagination, decision fields, and confirmation in that order. The other data/file-review flow stays in its separate disclosure beneath the group surface.

Desktop evidence and decision fields use two columns. The order ledger has ten rows per page, a capped scrolling viewport (310 px), sticky column headings, and a minimum width (640 px). Selection is group-wide across those pages. Use the recurring compact/row/field/section spacing for related controls and section separation.

At 650 px and below, the group cause occupies a full row, search spans the available width, evidence and fields become one column, and selection/confirmation stack. The confirmation fills the width. The table retains its column structure with local horizontal scrolling and a minimum width (600 px); the rest of the form remains in the page flow.

## Elevation & Depth

Group headers, evidence, table rows, and the confirmation are divided by thin rules. The component adds no shadow, floating card, backdrop, or animated expansion. Sticky headings clarify the scroll region without introducing a new visual layer.

## Shapes

Controls use restrained corners; group containers and table boundaries remain square. Cause labels have small corners (3 px), keeping them distinct from rounded identity pills. Native checkboxes retain their square silhouette and checked/mixed states.

## Components

### Group header and evidence

Lead with the cause, such as the two differing personnel codes or “Cùng khách · cùng sản phẩm”. Keep page/date/count/total secondary. The expanded comparison names “Facebook Ads” and “radio_input_3” directly, with codes emphasized and source detail below. Per-order “Đối chiếu” disclosures keep the evidence next to its row; long source strings wrap.

### Selection

**The Visible Selection Rule.** Pair the group checkbox with “Đã chọn n/N” and the selected total. Partial selection uses the native indeterminate checkbox: 99/100 is visibly mixed, not fully checked. Each row has a named checkbox; changing pages must not imply a reset to that page's subset.

### Decision and confirmation

Use visible labels for decision, applicable personnel choice, reason, and notes. “Ghi chú (không bắt buộc)” is explicit for standard reasons; “Khác” requires note text in the current UI. The final summary repeats the selected count, total, and applicable personnel code. “Xác nhận n đơn” is the single primary submission action. The UI shows “Đang xử lý…” while saving and text feedback afterward.

### Controls and navigation

Primary confirmation is yellow; other buttons are white with a ledger border. Buttons have a minimum height (36 px), with toolbar/group controls at least 40 px on mobile. Disabled states reduce opacity and suppress interaction. Keyboard focus uses a visible ochre outline (2 px, 3 px offset). “Cần kiểm tra” and “Lịch sử xử lý” remain flat buttons with pressed-state semantics and a yellow rule for the active view.

## Do's and Don'ts

- **Do** keep the cause and selected fraction visible before the decision fields.
- **Do** inspect evidence within the group and preserve the selected set across row pages.
- **Do** keep the final count and the confirmation button synchronized.
- **Do** stack mobile form controls while containing table scrolling locally.
- **Don't** add a third business cause label to this surface.
- **Don't** replace the flat group ledger with decorative cards or a new visual identity.
- **Don't** turn optional notes into another required confirmation step.
- **Don't** promote fixture counts, personnel codes, or screenshot page background into design tokens.
