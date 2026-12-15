-- Sao: ví tặng, ví nhận và đổi quà bằng bill (ADR-0151, 15/12/2026).
-- Ví nhận = tổng sổ sao (rewards_domain_starledgerentry), lần tặng ghi dòng entry_type 'gift'.
-- Ví tặng còn lại = monthly_give - tổng sao đã tặng trong tháng (rewards_domain_stargift.month).
CREATE TABLE IF NOT EXISTS rewards_domain_starsettings (
    id smallint PRIMARY KEY CHECK (id = 1),
    monthly_give integer NOT NULL CHECK (monthly_give >= 0 AND monthly_give <= 100000),
    max_per_gift integer NOT NULL CHECK (max_per_gift >= 1 AND max_per_gift <= 100000),
    vnd_per_star integer NOT NULL CHECK (vnd_per_star >= 1 AND vnd_per_star <= 100000000),
    updated_at timestamp with time zone NOT NULL,
    updated_by_id integer NULL
);
INSERT INTO rewards_domain_starsettings (id, monthly_give, max_per_gift, vnd_per_star, updated_at)
VALUES (1, 50, 5, 1000, now()) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS rewards_domain_stargift (
    uuid uuid PRIMARY KEY,
    created_at timestamp with time zone NOT NULL,
    month character varying(7) NOT NULL,
    amount integer NOT NULL CHECK (amount > 0),
    message character varying(500) NOT NULL,
    request_key uuid NOT NULL UNIQUE,
    sender_id uuid NOT NULL REFERENCES people_domain_employee (uuid),
    recipient_id uuid NOT NULL REFERENCES people_domain_employee (uuid),
    ledger_id uuid NOT NULL,
    CHECK (sender_id <> recipient_id)
);
CREATE INDEX IF NOT EXISTS rewards_domain_stargift_sender_month_idx ON rewards_domain_stargift (sender_id, month);
CREATE INDEX IF NOT EXISTS rewards_domain_stargift_recipient_idx ON rewards_domain_stargift (recipient_id, created_at DESC);

ALTER TABLE rewards_domain_rewardredemption ADD COLUMN IF NOT EXISTS bank_name character varying(120) NOT NULL DEFAULT '';
ALTER TABLE rewards_domain_rewardredemption ADD COLUMN IF NOT EXISTS bank_account character varying(40) NOT NULL DEFAULT '';
ALTER TABLE rewards_domain_rewardredemption ADD COLUMN IF NOT EXISTS beneficiary character varying(120) NOT NULL DEFAULT '';
ALTER TABLE rewards_domain_rewardredemption ADD COLUMN IF NOT EXISTS bill_amount_vnd bigint NULL;
ALTER TABLE rewards_domain_rewardredemption ADD COLUMN IF NOT EXISTS bill_file character varying(255) NOT NULL DEFAULT '';
ALTER TABLE rewards_domain_rewardredemption ADD COLUMN IF NOT EXISTS bill_name character varying(200) NOT NULL DEFAULT '';
ALTER TABLE rewards_domain_rewardredemption ADD COLUMN IF NOT EXISTS bill_type character varying(120) NOT NULL DEFAULT '';
ALTER TABLE rewards_domain_rewardredemption ADD COLUMN IF NOT EXISTS qr_file character varying(255) NOT NULL DEFAULT '';
ALTER TABLE rewards_domain_rewardredemption ADD COLUMN IF NOT EXISTS qr_name character varying(200) NOT NULL DEFAULT '';
ALTER TABLE rewards_domain_rewardredemption ADD COLUMN IF NOT EXISTS qr_type character varying(120) NOT NULL DEFAULT '';
ALTER TABLE rewards_domain_rewardredemption ADD COLUMN IF NOT EXISTS bill_submitted_at timestamp with time zone NULL;
ALTER TABLE rewards_domain_rewardredemption ADD COLUMN IF NOT EXISTS paid_by_id integer NULL;
ALTER TABLE rewards_domain_rewardredemption ADD COLUMN IF NOT EXISTS paid_at timestamp with time zone NULL;
ALTER TABLE rewards_domain_rewardredemption ADD COLUMN IF NOT EXISTS pay_note character varying(500) NOT NULL DEFAULT '';
