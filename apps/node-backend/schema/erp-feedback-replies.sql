-- TASK-019 (ADR-0177): trả lời bình luận, một cấp.
SET search_path = public;

ALTER TABLE feedback_domain_comment
    ADD COLUMN IF NOT EXISTS parent_id uuid NULL REFERENCES feedback_domain_comment(uuid) ON DELETE CASCADE;
