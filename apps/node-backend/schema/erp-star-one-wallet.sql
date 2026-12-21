-- Sao: một ví một số dư (ADR-0159, 16/12/2026), thay hai ví của ADR-0151.
-- Số dư = tổng sổ sao. Mở ví được opening_stars (100) một lần, mỗi tháng sau được monthly_give (50).
-- Tặng ghi 'gift_sent' (âm) cho người tặng và 'gift' (dương) cho người nhận.
ALTER TABLE rewards_domain_starsettings ADD COLUMN IF NOT EXISTS opening_stars integer NOT NULL DEFAULT 100
    CHECK (opening_stars >= 0 AND opening_stars <= 100000);

-- Tháng mở ví của từng người: mốc để cộng sao hằng tháng (các tháng sau tháng này).
CREATE TABLE IF NOT EXISTS rewards_domain_starwallet (
    employee_id uuid PRIMARY KEY REFERENCES people_domain_employee (uuid),
    opened_month character varying(7) NOT NULL,
    opened_at timestamp with time zone NOT NULL
);
