-- ADR 20261225-gop-y-dong-va-xin-mo-lai (25/12/2026): Góp ý đã đóng — xin mở lại và từ chối mở lại. Chạy lại nhiều lần vẫn an toàn.
SET search_path = public;

ALTER TABLE feedback_domain_comment DROP CONSTRAINT IF EXISTS feedback_domain_comment_action_check;
ALTER TABLE feedback_domain_comment ADD CONSTRAINT feedback_domain_comment_action_check
    CHECK (action IN ('', 'approve', 'reject', 'start', 'done', 'close', 'reopen', 'ask_reopen', 'deny_reopen'));
