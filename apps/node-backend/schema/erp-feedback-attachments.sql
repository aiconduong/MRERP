-- ADR-0177 (22/12/2026): Đính kèm ảnh chụp màn hình cho Góp ý & Báo lỗi. Chạy lại nhiều lần vẫn an toàn.
SET search_path = public;

CREATE TABLE IF NOT EXISTS feedback_domain_attachment (
    uuid uuid PRIMARY KEY,
    issue_id uuid NOT NULL REFERENCES feedback_domain_issue(uuid) ON DELETE CASCADE,
    comment_id uuid NULL REFERENCES feedback_domain_comment(uuid) ON DELETE CASCADE,
    original_name character varying(240) NOT NULL,
    storage_key character varying(255) NOT NULL,
    content_type character varying(100) NOT NULL,
    size integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS feedback_domain_attachment_issue_idx ON feedback_domain_attachment (issue_id, created_at);
