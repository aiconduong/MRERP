# CRM order workspace mockup

Open [the local mockup](http://localhost:4203/mockups/orders-sheet/) while the frontend development server runs on port 4203.

A CRM application mockup with two sidebar destinations: **Quản lý đơn hàng** and **Thống kê**. The MR_DATA SP WIN Sheet supplies the order-column structure; the interface uses named table headers, yellow actions and a CRM shell, without visible spreadsheet formula bars or bottom sheet tabs.

All data is synthetic, stored in memory and reset on reload. There are no API calls, Webcake deliveries, database writes or ERP integrations.

- Filter orders by month, employee, status or search where enabled; double-click a row or use Enter on a selected cell to inspect details.
- **+ Đơn thử** appends an accepted order. **Gửi lại đơn** increments its simulated receipt count without increasing order count or revenue.
- In **Thống kê**, click an employee's daily number to inspect the contributing accepted orders. Revenue excludes shipping; missing prices are marked as partial totals.
- A suspected duplicate can be kept or excluded after entering a reason; this illustrates behavior only.

Data arithmetic verified in the mockup: 77 accepted orders and 73,824 PHP, including one order with no price. Adding a 799 PHP order gives 78 accepted orders and 74,623 PHP; replay leaves both totals unchanged.

`DESIGN.md` and `.impeccable/design.json` describe this directory only. Root product requirements and ERP design guidance remain authoritative elsewhere.
