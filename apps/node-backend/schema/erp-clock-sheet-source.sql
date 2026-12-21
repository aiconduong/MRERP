-- Bảng công (17/12/2026): where a stored day mark came from. 'hr' = typed by HR on the grid (shows the "HR đã sửa" dot);
-- 'sheet' = filled from the HR month Sheet (no dot). An HR edit of a 'sheet' day turns it back to 'hr'.
ALTER TABLE clock_domain_sheetcell ADD COLUMN IF NOT EXISTS source varchar(16) NOT NULL DEFAULT 'hr';
