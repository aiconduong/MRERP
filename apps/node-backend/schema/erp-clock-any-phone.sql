-- ADR-0188: a person who clocks in by office wifi may register the phone / browser they use without waiting for HR
-- (a browser that forgets its data on every close). Counts only while wifi_only is in force. Adds one column.
ALTER TABLE clock_domain_workmode ADD COLUMN IF NOT EXISTS any_phone boolean NOT NULL DEFAULT false;
