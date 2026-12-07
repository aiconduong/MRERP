--
-- PostgreSQL database dump
--


-- Dumped from database version 16.15
-- Dumped by pg_dump version 16.15

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: approval_domain_approvalposition; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.approval_domain_approvalposition (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    "position" character varying(24) NOT NULL,
    employee_id uuid NOT NULL
);


--
-- Name: approval_domain_ceodelegation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.approval_domain_ceodelegation (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    day date NOT NULL,
    revoked_at timestamp with time zone,
    created_by_id uuid NOT NULL,
    delegate_id uuid NOT NULL
);


--
-- Name: approval_domain_officialrequest; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.approval_domain_officialrequest (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    number integer NOT NULL,
    kind character varying(24) NOT NULL,
    "group" character varying(16),
    quantity integer,
    amount bigint,
    due_date date,
    level character varying(8),
    content text NOT NULL,
    status character varying(16) NOT NULL,
    current_step smallint NOT NULL,
    furthest_step smallint NOT NULL,
    round smallint NOT NULL,
    rejected_step smallint,
    sent_at timestamp with time zone NOT NULL,
    step_started_at timestamp with time zone NOT NULL,
    rejected_at timestamp with time zone,
    paused_minutes integer NOT NULL,
    closed_at timestamp with time zone,
    version integer NOT NULL,
    requester_id uuid NOT NULL,
    requester_team_id uuid,
    resource_type_id uuid,
    parent_id uuid,
    voucher_no character varying(60) NOT NULL,
    category_id uuid,
    chosen_quote_id uuid,
    CONSTRAINT approval_domain_officialrequest_amount_check CHECK ((amount >= 0)),
    CONSTRAINT approval_domain_officialrequest_current_step_check CHECK ((current_step >= 0)),
    CONSTRAINT approval_domain_officialrequest_furthest_step_check CHECK ((furthest_step >= 0)),
    CONSTRAINT approval_domain_officialrequest_number_check CHECK ((number >= 0)),
    CONSTRAINT approval_domain_officialrequest_paused_minutes_check CHECK ((paused_minutes >= 0)),
    CONSTRAINT approval_domain_officialrequest_quantity_check CHECK ((quantity >= 0)),
    CONSTRAINT approval_domain_officialrequest_rejected_step_check CHECK ((rejected_step >= 0)),
    CONSTRAINT approval_domain_officialrequest_round_check CHECK ((round >= 0)),
    CONSTRAINT approval_domain_officialrequest_version_check CHECK ((version >= 0)),
    CONSTRAINT official_request_due_level CHECK ((((due_date IS NULL) AND ((kind)::text = 'payment_approval'::text) AND (level IS NULL)) OR ((NOT ((kind)::text = 'payment_approval'::text)) AND (due_date IS NOT NULL) AND (level IS NOT NULL)))),
    CONSTRAINT official_request_money_fields_v4 CHECK ((((amount > 0) AND ("group" IS NOT NULL) AND ((kind)::text = ANY ((ARRAY['payment_request'::character varying, 'payment_approval'::character varying])::text[]))) OR ((amount IS NULL) AND ("group" IS NULL) AND ((kind)::text = ANY ((ARRAY['signature'::character varying, 'other'::character varying])::text[]))) OR (("group" IS NULL) AND ((kind)::text = 'purchase'::text) AND (parent_id IS NULL)) OR ((amount > 0) AND ("group" IS NULL) AND ((kind)::text = 'payment'::text)))),
    CONSTRAINT official_request_resource_fields CHECK ((((("group")::text = 'resource'::text) AND (quantity > 0) AND (resource_type_id IS NOT NULL)) OR (((NOT ((("group")::text = 'resource'::text) AND ("group" IS NOT NULL))) OR ("group" IS NULL)) AND (quantity IS NULL) AND (resource_type_id IS NULL)))),
    CONSTRAINT official_request_step_range_v3 CHECK (((current_step <= 8) AND (furthest_step <= 8)))
);


--
-- Name: approval_domain_purchasecategory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.approval_domain_purchasecategory (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    name character varying(80) NOT NULL,
    is_active boolean NOT NULL,
    sort smallint NOT NULL,
    buyer_id uuid,
    CONSTRAINT approval_domain_purchasecategory_sort_check CHECK ((sort >= 0))
);


--
-- Name: approval_domain_requestdecision; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.approval_domain_requestdecision (
    uuid uuid NOT NULL,
    round smallint NOT NULL,
    step smallint NOT NULL,
    action character varying(12) NOT NULL,
    via character varying(16) NOT NULL,
    delegation_day date,
    note text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    actor_id uuid,
    actor_user_id integer,
    request_id uuid NOT NULL,
    CONSTRAINT approval_domain_requestdecision_round_check CHECK ((round >= 0)),
    CONSTRAINT approval_domain_requestdecision_step_check CHECK ((step >= 0))
);


--
-- Name: approval_domain_requestfile; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.approval_domain_requestfile (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    round smallint NOT NULL,
    original_name character varying(240) NOT NULL,
    storage_key character varying(300) NOT NULL,
    content_type character varying(160) NOT NULL,
    size bigint NOT NULL,
    request_id uuid NOT NULL,
    uploaded_by_id uuid NOT NULL,
    CONSTRAINT approval_domain_requestfile_round_check CHECK ((round >= 0)),
    CONSTRAINT approval_domain_requestfile_size_check CHECK ((size >= 0))
);


--
-- Name: approval_domain_requestquote; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.approval_domain_requestquote (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    vendor character varying(120) NOT NULL,
    description character varying(240) NOT NULL,
    price bigint NOT NULL,
    created_by_id uuid NOT NULL,
    file_id uuid,
    request_id uuid NOT NULL,
    CONSTRAINT approval_domain_requestquote_price_check CHECK ((price >= 0)),
    CONSTRAINT request_quote_price_positive CHECK ((price > 0))
);


--
-- Name: approval_domain_requeststandin; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.approval_domain_requeststandin (
    id bigint NOT NULL,
    key character varying(24) NOT NULL,
    created_at timestamp with time zone NOT NULL,
    employee_id uuid NOT NULL,
    request_id uuid NOT NULL
);


--
-- Name: approval_domain_requeststandin_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.approval_domain_requeststandin ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.approval_domain_requeststandin_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: approval_domain_resourcetype; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.approval_domain_resourcetype (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    code character varying(40) NOT NULL,
    name character varying(80) NOT NULL,
    is_active boolean NOT NULL,
    sort smallint NOT NULL,
    CONSTRAINT approval_domain_resourcetype_sort_check CHECK ((sort >= 0))
);


--
-- Name: auth_group; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_group (
    id integer NOT NULL,
    name character varying(150) NOT NULL
);


--
-- Name: auth_group_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.auth_group ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.auth_group_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: auth_group_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_group_permissions (
    id bigint NOT NULL,
    group_id integer NOT NULL,
    permission_id integer NOT NULL
);


--
-- Name: auth_group_permissions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.auth_group_permissions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.auth_group_permissions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: auth_permission; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_permission (
    id integer NOT NULL,
    name character varying(255) NOT NULL,
    content_type_id integer NOT NULL,
    codename character varying(100) NOT NULL
);


--
-- Name: auth_permission_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.auth_permission ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.auth_permission_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: auth_user; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_user (
    id integer NOT NULL,
    password character varying(128) NOT NULL,
    last_login timestamp with time zone,
    is_superuser boolean NOT NULL,
    username character varying(150) NOT NULL,
    first_name character varying(150) NOT NULL,
    last_name character varying(150) NOT NULL,
    email character varying(254) NOT NULL,
    is_staff boolean NOT NULL,
    is_active boolean NOT NULL,
    date_joined timestamp with time zone NOT NULL
);


--
-- Name: auth_user_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_user_groups (
    id bigint NOT NULL,
    user_id integer NOT NULL,
    group_id integer NOT NULL
);


--
-- Name: auth_user_groups_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.auth_user_groups ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.auth_user_groups_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: auth_user_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.auth_user ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.auth_user_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: auth_user_user_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_user_user_permissions (
    id bigint NOT NULL,
    user_id integer NOT NULL,
    permission_id integer NOT NULL
);


--
-- Name: auth_user_user_permissions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.auth_user_user_permissions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.auth_user_user_permissions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: dashboard_domain_notification; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dashboard_domain_notification (
    uuid uuid NOT NULL,
    kind character varying(16) NOT NULL,
    title character varying(180) NOT NULL,
    body character varying(500) NOT NULL,
    target_type character varying(40) NOT NULL,
    target_uuid uuid,
    deduplication_key character varying(160),
    read_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    recipient_id uuid NOT NULL
);


--
-- Name: django_admin_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.django_admin_log (
    id integer NOT NULL,
    action_time timestamp with time zone NOT NULL,
    object_id text,
    object_repr character varying(200) NOT NULL,
    action_flag smallint NOT NULL,
    change_message text NOT NULL,
    content_type_id integer,
    user_id integer NOT NULL,
    CONSTRAINT django_admin_log_action_flag_check CHECK ((action_flag >= 0))
);


--
-- Name: django_admin_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.django_admin_log ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.django_admin_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: django_content_type; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.django_content_type (
    id integer NOT NULL,
    app_label character varying(100) NOT NULL,
    model character varying(100) NOT NULL
);


--
-- Name: django_content_type_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.django_content_type ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.django_content_type_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: django_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.django_migrations (
    id bigint NOT NULL,
    app character varying(255) NOT NULL,
    name character varying(255) NOT NULL,
    applied timestamp with time zone NOT NULL
);


--
-- Name: django_migrations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.django_migrations ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.django_migrations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: django_session; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.django_session (
    session_key character varying(40) NOT NULL,
    session_data text NOT NULL,
    expire_date timestamp with time zone NOT NULL
);


--
-- Name: documents_domain_document; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.documents_domain_document (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    title character varying(180) NOT NULL,
    description text NOT NULL,
    category character varying(80) NOT NULL,
    scope character varying(24) NOT NULL,
    archived_at timestamp with time zone,
    archived_by_id integer,
    owner_id uuid NOT NULL,
    external_url character varying(2048) NOT NULL,
    folder_id uuid DEFAULT '46072b6e-e720-45c6-b013-99ba27c1695a'::uuid NOT NULL
);


--
-- Name: documents_domain_document_audience_employees; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.documents_domain_document_audience_employees (
    id bigint NOT NULL,
    document_id uuid NOT NULL,
    employee_id uuid NOT NULL
);


--
-- Name: documents_domain_document_audience_employees_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.documents_domain_document_audience_employees ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.documents_domain_document_audience_employees_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: documents_domain_document_audience_teams; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.documents_domain_document_audience_teams (
    id bigint NOT NULL,
    document_id uuid NOT NULL,
    team_id uuid NOT NULL
);


--
-- Name: documents_domain_document_audience_teams_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.documents_domain_document_audience_teams ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.documents_domain_document_audience_teams_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: documents_domain_documentfile; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.documents_domain_documentfile (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    original_name character varying(240) NOT NULL,
    storage_key character varying(300) NOT NULL,
    content_type character varying(160) NOT NULL,
    size bigint NOT NULL,
    version_id uuid NOT NULL,
    CONSTRAINT documents_domain_documentfile_size_check CHECK ((size >= 0))
);


--
-- Name: documents_domain_documentfolder; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.documents_domain_documentfolder (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    name character varying(120) NOT NULL,
    version integer NOT NULL,
    CONSTRAINT documents_domain_documentfolder_version_check CHECK ((version >= 0))
);


--
-- Name: documents_domain_documentversion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.documents_domain_documentversion (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    number integer NOT NULL,
    note character varying(500) NOT NULL,
    document_id uuid NOT NULL,
    uploaded_by_id integer,
    uploaded_by_name_snapshot character varying(255) DEFAULT ''::character varying NOT NULL,
    CONSTRAINT documents_domain_documentversion_number_check CHECK ((number >= 0))
);


--
-- Name: feed_domain_comment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feed_domain_comment (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    content text NOT NULL,
    deleted_at timestamp with time zone,
    deletion_mode character varying(16) NOT NULL,
    author_id uuid NOT NULL,
    deleted_by_id integer,
    parent_id uuid,
    post_id uuid NOT NULL
);


--
-- Name: feed_domain_commentreaction; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feed_domain_commentreaction (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    kind character varying(16) NOT NULL,
    actor_id uuid NOT NULL,
    comment_id uuid NOT NULL
);


--
-- Name: feed_domain_post; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feed_domain_post (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    content text NOT NULL,
    company_scope boolean NOT NULL,
    is_official boolean NOT NULL,
    deleted_at timestamp with time zone,
    deletion_mode character varying(16) NOT NULL,
    author_id uuid NOT NULL,
    deleted_by_id integer,
    shared_from_id uuid,
    edited_at timestamp with time zone,
    pinned_at timestamp with time zone,
    pinned_by_id integer
);


--
-- Name: feed_domain_post_audience_employees; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feed_domain_post_audience_employees (
    id bigint NOT NULL,
    post_id uuid NOT NULL,
    employee_id uuid NOT NULL
);


--
-- Name: feed_domain_post_audience_employees_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.feed_domain_post_audience_employees ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.feed_domain_post_audience_employees_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: feed_domain_post_audience_teams; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feed_domain_post_audience_teams (
    id bigint NOT NULL,
    post_id uuid NOT NULL,
    team_id uuid NOT NULL
);


--
-- Name: feed_domain_post_audience_teams_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.feed_domain_post_audience_teams ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.feed_domain_post_audience_teams_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: feed_domain_postattachment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feed_domain_postattachment (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    original_name character varying(240) NOT NULL,
    storage_key character varying(300) NOT NULL,
    content_type character varying(160) NOT NULL,
    size bigint NOT NULL,
    deleted_at timestamp with time zone,
    post_id uuid NOT NULL,
    CONSTRAINT feed_domain_postattachment_size_check CHECK ((size >= 0))
);


--
-- Name: feed_domain_postreaction; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feed_domain_postreaction (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    kind character varying(16) NOT NULL,
    actor_id uuid NOT NULL,
    post_id uuid NOT NULL
);


--
-- Name: identity_domain_accountoperation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.identity_domain_accountoperation (
    id uuid NOT NULL,
    action character varying(32) NOT NULL,
    status character varying(24) NOT NULL,
    error character varying(100) NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    actor_id integer,
    employee_id uuid NOT NULL,
    sequence bigint NOT NULL,
    CONSTRAINT identity_domain_accountoperation_sequence_check CHECK ((sequence >= 0))
);


--
-- Name: identity_domain_identitylink; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.identity_domain_identitylink (
    id bigint NOT NULL,
    issuer character varying(500) NOT NULL,
    subject character varying(255) NOT NULL,
    sync_state character varying(24) NOT NULL,
    desired_active boolean NOT NULL,
    user_id integer NOT NULL
);


--
-- Name: identity_domain_identitylink_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.identity_domain_identitylink ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.identity_domain_identitylink_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: identity_domain_identitysession; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.identity_domain_identitysession (
    id uuid NOT NULL,
    sid character varying(255) NOT NULL,
    tokens text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    last_seen timestamp with time zone NOT NULL,
    revoked boolean NOT NULL,
    user_id integer NOT NULL
);


--
-- Name: identity_domain_logoutreceipt; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.identity_domain_logoutreceipt (
    id bigint NOT NULL,
    jti character varying(255) NOT NULL,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: identity_domain_logoutreceipt_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.identity_domain_logoutreceipt ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.identity_domain_logoutreceipt_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: leave_domain_attendanceadjustment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_domain_attendanceadjustment (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    month date NOT NULL,
    days smallint NOT NULL,
    reason character varying(500) NOT NULL,
    adjusted_by_id integer NOT NULL,
    employee_id uuid NOT NULL,
    CONSTRAINT attendance_adjustment_days_range CHECK (((days >= '-31'::integer) AND (days <= 31)))
);


--
-- Name: leave_domain_attendanceemployeemapping; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_domain_attendanceemployeemapping (
    id bigint NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    source_code character varying(64) NOT NULL,
    employee_id uuid NOT NULL
);


--
-- Name: leave_domain_attendanceemployeemapping_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.leave_domain_attendanceemployeemapping ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.leave_domain_attendanceemployeemapping_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: leave_domain_attendanceimport; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_domain_attendanceimport (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    filename character varying(255) NOT NULL,
    sha256 character varying(64) NOT NULL,
    month date NOT NULL,
    source jsonb NOT NULL,
    baseline jsonb NOT NULL,
    mappings jsonb NOT NULL,
    committed_at timestamp with time zone,
    replaced_count integer NOT NULL,
    imported_by_id integer NOT NULL,
    CONSTRAINT leave_domain_attendanceimport_replaced_count_check CHECK ((replaced_count >= 0))
);


--
-- Name: leave_domain_attendancerecord; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_domain_attendancerecord (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    date date NOT NULL,
    data jsonb NOT NULL,
    version integer NOT NULL,
    batch_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    CONSTRAINT leave_domain_attendancerecord_version_check CHECK ((version >= 0))
);


--
-- Name: leave_domain_leaverequest; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_domain_leaverequest (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    reason text NOT NULL,
    status character varying(16) NOT NULL,
    review_note text NOT NULL,
    reviewed_at timestamp with time zone,
    version integer NOT NULL,
    requester_id uuid NOT NULL,
    requester_team_id uuid,
    reviewer_id integer,
    end_period character varying(2) NOT NULL,
    start_period character varying(2) NOT NULL,
    assigned_approver_id uuid,
    CONSTRAINT leave_domain_leaverequest_version_check CHECK ((version >= 0)),
    CONSTRAINT leave_end_on_or_after_start CHECK ((end_date >= start_date)),
    CONSTRAINT leave_period_order CHECK (((end_date > start_date) OR ((start_period)::text = 'am'::text) OR ((end_period)::text = 'pm'::text)))
);


--
-- Name: leave_domain_publicholiday; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_domain_publicholiday (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    date date NOT NULL,
    name character varying(160) NOT NULL,
    source character varying(240) NOT NULL,
    is_active boolean NOT NULL
);


--
-- Name: leave_domain_teamattendanceboard; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_domain_teamattendanceboard (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    month date NOT NULL,
    version integer NOT NULL,
    team_id uuid NOT NULL,
    period character varying(16) NOT NULL,
    CONSTRAINT leave_domain_teamattendanceboard_version_check CHECK ((version >= 0))
);


--
-- Name: leave_domain_teamattendancepublication; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_domain_teamattendancepublication (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    title character varying(200) NOT NULL,
    note text NOT NULL,
    filename character varying(240) NOT NULL,
    storage_key character varying(300) NOT NULL,
    content_type character varying(100) NOT NULL,
    size integer NOT NULL,
    preview jsonb NOT NULL,
    published_at timestamp with time zone,
    baseline_version integer NOT NULL,
    version integer NOT NULL,
    board_id uuid NOT NULL,
    created_by_id integer NOT NULL,
    attendance_import_id uuid,
    file_deleted_at timestamp with time zone,
    CONSTRAINT leave_domain_teamattendancepublication_baseline_version_check CHECK ((baseline_version >= 0)),
    CONSTRAINT leave_domain_teamattendancepublication_size_check CHECK ((size >= 0)),
    CONSTRAINT leave_domain_teamattendancepublication_version_check CHECK ((version >= 0))
);


--
-- Name: people_domain_accounthandover; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.people_domain_accounthandover (
    uuid uuid NOT NULL,
    username character varying(150) NOT NULL,
    ended_on date NOT NULL,
    joined_on date NOT NULL,
    note text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    actor_id integer NOT NULL,
    previous_employee_id uuid NOT NULL,
    successor_id uuid NOT NULL,
    CONSTRAINT handover_dates_ordered CHECK ((ended_on <= joined_on)),
    CONSTRAINT handover_distinct_people CHECK ((NOT (previous_employee_id = successor_id)))
);


--
-- Name: people_domain_auditevent; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.people_domain_auditevent (
    uuid uuid NOT NULL,
    action character varying(80) NOT NULL,
    target_type character varying(80) NOT NULL,
    target_uuid character varying(64) NOT NULL,
    changes jsonb NOT NULL,
    correlation_id uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    actor_id integer
);


--
-- Name: people_domain_crmaccessgrant; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.people_domain_crmaccessgrant (
    id bigint NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    role character varying(16) NOT NULL,
    version integer NOT NULL,
    employee_id uuid NOT NULL,
    CONSTRAINT people_domain_crmaccessgrant_version_check CHECK ((version >= 0))
);


--
-- Name: people_domain_crmaccessgrant_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.people_domain_crmaccessgrant ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.people_domain_crmaccessgrant_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: people_domain_department; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.people_domain_department (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    code character varying(24) NOT NULL,
    name character varying(120) NOT NULL,
    is_active boolean NOT NULL
);


--
-- Name: people_domain_employee; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.people_domain_employee (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    employee_code character varying(64) NOT NULL,
    display_name character varying(160) NOT NULL,
    national_id character varying(32),
    date_of_birth date,
    address text NOT NULL,
    job_title character varying(120) NOT NULL,
    rank character varying(16) NOT NULL,
    employment_status character varying(16) NOT NULL,
    version integer NOT NULL,
    department_id uuid,
    identity_user_id integer,
    team_id uuid,
    joined_on date,
    market character varying(8) NOT NULL,
    ads_code character varying(20) NOT NULL,
    CONSTRAINT people_domain_employee_version_check CHECK ((version >= 0))
);


--
-- Name: people_domain_employeeaccountstate; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.people_domain_employeeaccountstate (
    id bigint NOT NULL,
    must_change_password boolean NOT NULL,
    revoked_group_names jsonb NOT NULL,
    previous_active_status character varying(16),
    updated_at timestamp with time zone NOT NULL,
    employee_id uuid NOT NULL
);


--
-- Name: people_domain_employeeaccountstate_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.people_domain_employeeaccountstate ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.people_domain_employeeaccountstate_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: people_domain_employmenttransition; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.people_domain_employmenttransition (
    uuid uuid NOT NULL,
    from_status character varying(16) NOT NULL,
    to_status character varying(16) NOT NULL,
    note text NOT NULL,
    effective_at timestamp with time zone NOT NULL,
    actor_id integer NOT NULL,
    employee_id uuid NOT NULL
);


--
-- Name: people_domain_team; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.people_domain_team (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    code character varying(24) NOT NULL,
    name character varying(120) NOT NULL,
    is_active boolean NOT NULL,
    department_id uuid,
    ads_unit_split boolean NOT NULL
);


--
-- Name: people_domain_teamleadership; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.people_domain_teamleadership (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    leader_id uuid NOT NULL,
    team_id uuid NOT NULL
);


--
-- Name: people_domain_teammembershiphistory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.people_domain_teammembershiphistory (
    uuid uuid NOT NULL,
    effective_at timestamp with time zone NOT NULL,
    actor_id integer NOT NULL,
    employee_id uuid NOT NULL,
    from_team_id uuid,
    to_team_id uuid
);


--
-- Name: performance_domain_monthlymilestone; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.performance_domain_monthlymilestone (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    month date NOT NULL,
    target bigint NOT NULL,
    status character varying(16) NOT NULL,
    note character varying(1000) NOT NULL,
    reason character varying(1000) NOT NULL,
    version integer NOT NULL,
    history jsonb NOT NULL,
    approver_id uuid,
    employee_id uuid NOT NULL,
    team_id uuid NOT NULL,
    CONSTRAINT performance_domain_monthlymilestone_target_check CHECK ((target >= 0)),
    CONSTRAINT performance_domain_monthlymilestone_version_check CHECK ((version >= 0))
);


--
-- Name: performance_domain_performancekpi; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.performance_domain_performancekpi (
    uuid uuid NOT NULL,
    "position" integer NOT NULL,
    title character varying(180) NOT NULL,
    description text NOT NULL,
    weight numeric(5,2) NOT NULL,
    completion numeric(5,2),
    comment text NOT NULL,
    review_id uuid NOT NULL,
    CONSTRAINT kpi_completion_range CHECK (((completion IS NULL) OR ((completion >= (0)::numeric) AND (completion <= (100)::numeric)))),
    CONSTRAINT kpi_weight_range CHECK (((weight >= (0)::numeric) AND (weight <= (100)::numeric))),
    CONSTRAINT performance_domain_performancekpi_position_check CHECK (("position" >= 0))
);


--
-- Name: performance_domain_performancereview; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.performance_domain_performancereview (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    month date NOT NULL,
    status character varying(16) NOT NULL,
    total_score numeric(5,2),
    leader_comment text NOT NULL,
    employee_feedback text NOT NULL,
    finalized_at timestamp with time zone,
    acknowledged_at timestamp with time zone,
    version integer NOT NULL,
    employee_id uuid NOT NULL,
    leader_id uuid NOT NULL,
    team_id uuid NOT NULL,
    CONSTRAINT performance_domain_performancereview_version_check CHECK ((version >= 0))
);


--
-- Name: performance_domain_performancereviewrevision; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.performance_domain_performancereviewrevision (
    uuid uuid NOT NULL,
    event character varying(20) NOT NULL,
    reason character varying(1000) NOT NULL,
    snapshot jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    actor_id integer NOT NULL,
    review_id uuid NOT NULL
);


--
-- Name: preferences_domain_notificationpreference; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.preferences_domain_notificationpreference (
    id bigint NOT NULL,
    social_notifications_enabled boolean NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    employee_id uuid NOT NULL
);


--
-- Name: preferences_domain_notificationpreference_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.preferences_domain_notificationpreference ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.preferences_domain_notificationpreference_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: recruitment_domain_application; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recruitment_domain_application (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    stage character varying(16) NOT NULL,
    retention_until timestamp with time zone,
    version integer NOT NULL,
    candidate_id uuid NOT NULL,
    converted_employee_id uuid,
    created_by_id integer,
    opening_id uuid NOT NULL,
    consent_at timestamp with time zone,
    introduction text NOT NULL,
    interview_at timestamp with time zone,
    interviewer_name character varying(160) NOT NULL,
    recruiter_note text NOT NULL,
    CONSTRAINT recruitment_domain_application_version_check CHECK ((version >= 0))
);


--
-- Name: recruitment_domain_applicationtransition; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recruitment_domain_applicationtransition (
    uuid uuid NOT NULL,
    from_stage character varying(16) NOT NULL,
    to_stage character varying(16) NOT NULL,
    note character varying(500) NOT NULL,
    created_at timestamp with time zone NOT NULL,
    actor_id integer NOT NULL,
    application_id uuid NOT NULL
);


--
-- Name: recruitment_domain_candidate; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recruitment_domain_candidate (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    full_name character varying(160) NOT NULL,
    email character varying(254) NOT NULL,
    phone character varying(32) NOT NULL,
    source character varying(120) NOT NULL,
    anonymized_at timestamp with time zone
);


--
-- Name: recruitment_domain_candidateattachment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recruitment_domain_candidateattachment (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    original_name character varying(240) NOT NULL,
    storage_key character varying(300) NOT NULL,
    content_type character varying(160) NOT NULL,
    size bigint NOT NULL,
    application_id uuid NOT NULL,
    uploaded_by_id integer,
    CONSTRAINT recruitment_domain_candidateattachment_size_check CHECK ((size >= 0))
);


--
-- Name: recruitment_domain_hiringrequest; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recruitment_domain_hiringrequest (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    title character varying(160) NOT NULL,
    headcount smallint NOT NULL,
    justification text NOT NULL,
    status character varying(16) NOT NULL,
    review_note character varying(500) NOT NULL,
    reviewed_at timestamp with time zone,
    requester_id uuid NOT NULL,
    reviewer_id integer,
    team_id uuid NOT NULL,
    benefits text NOT NULL,
    deadline date,
    description text NOT NULL,
    employment_type character varying(120) NOT NULL,
    location character varying(240) NOT NULL,
    requirements text NOT NULL,
    utilization_plan text NOT NULL,
    jd_document_id uuid,
    jd_url character varying(2048) NOT NULL,
    CONSTRAINT recruitment_domain_hiringrequest_headcount_check CHECK ((headcount >= 0))
);


--
-- Name: recruitment_domain_jobopening; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recruitment_domain_jobopening (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    title character varying(160) NOT NULL,
    status character varying(16) NOT NULL,
    hiring_request_id uuid NOT NULL,
    team_id uuid NOT NULL,
    closed_at timestamp with time zone,
    published_at timestamp with time zone,
    slug character varying(220)
);


--
-- Name: recruitment_domain_recruitmentjdcontent; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recruitment_domain_recruitmentjdcontent (
    id bigint NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    source_url character varying(2048) NOT NULL,
    content text NOT NULL,
    document_id uuid NOT NULL
);


--
-- Name: recruitment_domain_recruitmentjdcontent_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.recruitment_domain_recruitmentjdcontent ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.recruitment_domain_recruitmentjdcontent_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: rewards_domain_rankingsnapshot; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rewards_domain_rankingsnapshot (
    id bigint NOT NULL,
    month character varying(7) NOT NULL,
    generation bigint NOT NULL,
    ads_generation bigint NOT NULL,
    test_generation bigint NOT NULL,
    ads_data jsonb NOT NULL,
    test_data jsonb NOT NULL,
    ads_updated_at timestamp with time zone,
    test_updated_at timestamp with time zone,
    ads_failed boolean NOT NULL,
    test_failed boolean NOT NULL,
    ads_attempts integer NOT NULL,
    test_attempts integer NOT NULL,
    ads_retry_at timestamp with time zone,
    test_retry_at timestamp with time zone,
    CONSTRAINT rewards_domain_rankingsnapshot_ads_attempts_check CHECK ((ads_attempts >= 0)),
    CONSTRAINT rewards_domain_rankingsnapshot_ads_generation_check CHECK ((ads_generation >= 0)),
    CONSTRAINT rewards_domain_rankingsnapshot_generation_check CHECK ((generation >= 0)),
    CONSTRAINT rewards_domain_rankingsnapshot_test_attempts_check CHECK ((test_attempts >= 0)),
    CONSTRAINT rewards_domain_rankingsnapshot_test_generation_check CHECK ((test_generation >= 0))
);


--
-- Name: rewards_domain_rankingsnapshot_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.rewards_domain_rankingsnapshot ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.rewards_domain_rankingsnapshot_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: rewards_domain_rankingsyncstate; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rewards_domain_rankingsyncstate (
    id bigint NOT NULL,
    cursor bigint NOT NULL,
    lease_until timestamp with time zone,
    error boolean NOT NULL,
    CONSTRAINT rewards_domain_rankingsyncstate_cursor_check CHECK ((cursor >= 0))
);


--
-- Name: rewards_domain_rankingsyncstate_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.rewards_domain_rankingsyncstate ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.rewards_domain_rankingsyncstate_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: rewards_domain_recognition; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rewards_domain_recognition (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    category character varying(80) NOT NULL,
    message text NOT NULL,
    moderated_at timestamp with time zone,
    moderated_by_id integer,
    sender_id uuid NOT NULL
);


--
-- Name: rewards_domain_recognition_recipients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rewards_domain_recognition_recipients (
    id bigint NOT NULL,
    recognition_id uuid NOT NULL,
    employee_id uuid NOT NULL
);


--
-- Name: rewards_domain_recognition_recipients_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.rewards_domain_recognition_recipients ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.rewards_domain_recognition_recipients_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: rewards_domain_rewardgift; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rewards_domain_rewardgift (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    title character varying(180) NOT NULL,
    description text NOT NULL,
    category character varying(80) NOT NULL,
    cost integer NOT NULL,
    stock integer NOT NULL,
    active boolean NOT NULL,
    CONSTRAINT gift_positive_cost CHECK ((cost > 0)),
    CONSTRAINT rewards_domain_rewardgift_cost_check CHECK ((cost >= 0)),
    CONSTRAINT rewards_domain_rewardgift_stock_check CHECK ((stock >= 0))
);


--
-- Name: rewards_domain_rewardredemption; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rewards_domain_rewardredemption (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    gift_title character varying(180) NOT NULL,
    cost integer NOT NULL,
    status character varying(16) NOT NULL,
    request_key uuid NOT NULL,
    note character varying(500) NOT NULL,
    employee_id uuid NOT NULL,
    gift_id uuid NOT NULL,
    processed_by_id integer,
    CONSTRAINT rewards_domain_rewardredemption_cost_check CHECK ((cost >= 0))
);


--
-- Name: rewards_domain_starledgerentry; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rewards_domain_starledgerentry (
    uuid uuid NOT NULL,
    amount integer NOT NULL,
    entry_type character varying(16) NOT NULL,
    reason character varying(500) NOT NULL,
    idempotency_key character varying(120),
    created_at timestamp with time zone NOT NULL,
    actor_id integer NOT NULL,
    employee_id uuid NOT NULL,
    allowance_id bigint,
    CONSTRAINT star_ledger_amount_nonzero CHECK ((NOT (amount = 0)))
);


--
-- Name: rewards_domain_teamstarallowance; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rewards_domain_teamstarallowance (
    id bigint NOT NULL,
    month date NOT NULL,
    "limit" integer NOT NULL,
    team_id uuid NOT NULL,
    CONSTRAINT rewards_domain_teamstarallowance_limit_check CHECK (("limit" >= 0))
);


--
-- Name: rewards_domain_teamstarallowance_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.rewards_domain_teamstarallowance ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.rewards_domain_teamstarallowance_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: task_domain_goal; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_domain_goal (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    title character varying(180) NOT NULL,
    description text NOT NULL,
    scope character varying(12) NOT NULL,
    period character varying(12) NOT NULL,
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    is_active boolean NOT NULL,
    created_by_id uuid NOT NULL,
    team_id uuid,
    CONSTRAINT goal_end_on_or_after_start CHECK ((ends_on >= starts_on))
);


--
-- Name: task_domain_recurrence; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_domain_recurrence (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    title character varying(180) NOT NULL,
    description text NOT NULL,
    frequency character varying(12) NOT NULL,
    "interval" smallint NOT NULL,
    start_at timestamp with time zone NOT NULL,
    next_occurrence_at timestamp with time zone NOT NULL,
    anchor_day smallint,
    deadline_offset_minutes integer NOT NULL,
    end_date date,
    status character varying(12) NOT NULL,
    assignee_id uuid NOT NULL,
    creator_id uuid NOT NULL,
    goal_id uuid,
    team_id uuid NOT NULL,
    CONSTRAINT task_domain_recurrence_anchor_day_check CHECK ((anchor_day >= 0)),
    CONSTRAINT task_domain_recurrence_deadline_offset_minutes_check CHECK ((deadline_offset_minutes >= 0)),
    CONSTRAINT task_domain_recurrence_interval_check CHECK (("interval" >= 0))
);


--
-- Name: task_domain_task; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_domain_task (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    title character varying(180) NOT NULL,
    description text NOT NULL,
    due_at timestamp with time zone NOT NULL,
    progress smallint NOT NULL,
    status character varying(20) NOT NULL,
    review_note text NOT NULL,
    accepted_at timestamp with time zone,
    scheduled_for timestamp with time zone,
    version integer NOT NULL,
    accepted_by_id uuid,
    assignee_id uuid NOT NULL,
    creator_id uuid NOT NULL,
    goal_id uuid,
    recurrence_id uuid,
    team_id uuid NOT NULL,
    CONSTRAINT task_domain_task_progress_check CHECK ((progress >= 0)),
    CONSTRAINT task_domain_task_version_check CHECK ((version >= 0)),
    CONSTRAINT task_progress_0_100 CHECK (((progress >= 0) AND (progress <= 100)))
);


--
-- Name: task_domain_taskattachment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_domain_taskattachment (
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    uuid uuid NOT NULL,
    kind character varying(12) NOT NULL,
    original_name character varying(240) NOT NULL,
    storage_key character varying(300) NOT NULL,
    content_type character varying(160) NOT NULL,
    size bigint NOT NULL,
    deleted_at timestamp with time zone,
    task_id uuid NOT NULL,
    uploaded_by_id uuid NOT NULL,
    CONSTRAINT task_domain_taskattachment_size_check CHECK ((size >= 0))
);


--
-- Name: approval_domain_approvalposition approval_domain_approvalposition_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_approvalposition
    ADD CONSTRAINT approval_domain_approvalposition_pkey PRIMARY KEY (uuid);


--
-- Name: approval_domain_ceodelegation approval_domain_ceodelegation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_ceodelegation
    ADD CONSTRAINT approval_domain_ceodelegation_pkey PRIMARY KEY (uuid);


--
-- Name: approval_domain_officialrequest approval_domain_officialrequest_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_officialrequest
    ADD CONSTRAINT approval_domain_officialrequest_number_key UNIQUE (number);


--
-- Name: approval_domain_officialrequest approval_domain_officialrequest_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_officialrequest
    ADD CONSTRAINT approval_domain_officialrequest_pkey PRIMARY KEY (uuid);


--
-- Name: approval_domain_purchasecategory approval_domain_purchasecategory_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_purchasecategory
    ADD CONSTRAINT approval_domain_purchasecategory_name_key UNIQUE (name);


--
-- Name: approval_domain_purchasecategory approval_domain_purchasecategory_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_purchasecategory
    ADD CONSTRAINT approval_domain_purchasecategory_pkey PRIMARY KEY (uuid);


--
-- Name: approval_domain_requestdecision approval_domain_requestdecision_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requestdecision
    ADD CONSTRAINT approval_domain_requestdecision_pkey PRIMARY KEY (uuid);


--
-- Name: approval_domain_requestfile approval_domain_requestfile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requestfile
    ADD CONSTRAINT approval_domain_requestfile_pkey PRIMARY KEY (uuid);


--
-- Name: approval_domain_requestfile approval_domain_requestfile_storage_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requestfile
    ADD CONSTRAINT approval_domain_requestfile_storage_key_key UNIQUE (storage_key);


--
-- Name: approval_domain_requestquote approval_domain_requestquote_file_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requestquote
    ADD CONSTRAINT approval_domain_requestquote_file_id_key UNIQUE (file_id);


--
-- Name: approval_domain_requestquote approval_domain_requestquote_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requestquote
    ADD CONSTRAINT approval_domain_requestquote_pkey PRIMARY KEY (uuid);


--
-- Name: approval_domain_requeststandin approval_domain_requeststandin_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requeststandin
    ADD CONSTRAINT approval_domain_requeststandin_pkey PRIMARY KEY (id);


--
-- Name: approval_domain_resourcetype approval_domain_resourcetype_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_resourcetype
    ADD CONSTRAINT approval_domain_resourcetype_code_key UNIQUE (code);


--
-- Name: approval_domain_resourcetype approval_domain_resourcetype_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_resourcetype
    ADD CONSTRAINT approval_domain_resourcetype_pkey PRIMARY KEY (uuid);


--
-- Name: approval_domain_approvalposition approval_position_unique_holder; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_approvalposition
    ADD CONSTRAINT approval_position_unique_holder UNIQUE ("position", employee_id);


--
-- Name: approval_domain_requeststandin approval_stand_in_one_per_person_step; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requeststandin
    ADD CONSTRAINT approval_stand_in_one_per_person_step UNIQUE (request_id, key, employee_id);


--
-- Name: auth_group auth_group_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_group
    ADD CONSTRAINT auth_group_name_key UNIQUE (name);


--
-- Name: auth_group_permissions auth_group_permissions_group_id_permission_id_0cd325b0_uniq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_group_permissions
    ADD CONSTRAINT auth_group_permissions_group_id_permission_id_0cd325b0_uniq UNIQUE (group_id, permission_id);


--
-- Name: auth_group_permissions auth_group_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_group_permissions
    ADD CONSTRAINT auth_group_permissions_pkey PRIMARY KEY (id);


--
-- Name: auth_group auth_group_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_group
    ADD CONSTRAINT auth_group_pkey PRIMARY KEY (id);


--
-- Name: auth_permission auth_permission_content_type_id_codename_01ab375a_uniq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_permission
    ADD CONSTRAINT auth_permission_content_type_id_codename_01ab375a_uniq UNIQUE (content_type_id, codename);


--
-- Name: auth_permission auth_permission_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_permission
    ADD CONSTRAINT auth_permission_pkey PRIMARY KEY (id);


--
-- Name: auth_user_groups auth_user_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_user_groups
    ADD CONSTRAINT auth_user_groups_pkey PRIMARY KEY (id);


--
-- Name: auth_user_groups auth_user_groups_user_id_group_id_94350c0c_uniq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_user_groups
    ADD CONSTRAINT auth_user_groups_user_id_group_id_94350c0c_uniq UNIQUE (user_id, group_id);


--
-- Name: auth_user auth_user_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_user
    ADD CONSTRAINT auth_user_pkey PRIMARY KEY (id);


--
-- Name: auth_user_user_permissions auth_user_user_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_user_user_permissions
    ADD CONSTRAINT auth_user_user_permissions_pkey PRIMARY KEY (id);


--
-- Name: auth_user_user_permissions auth_user_user_permissions_user_id_permission_id_14a6b632_uniq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_user_user_permissions
    ADD CONSTRAINT auth_user_user_permissions_user_id_permission_id_14a6b632_uniq UNIQUE (user_id, permission_id);


--
-- Name: auth_user auth_user_username_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_user
    ADD CONSTRAINT auth_user_username_key UNIQUE (username);


--
-- Name: dashboard_domain_notification dashboard_domain_notification_deduplication_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dashboard_domain_notification
    ADD CONSTRAINT dashboard_domain_notification_deduplication_key_key UNIQUE (deduplication_key);


--
-- Name: dashboard_domain_notification dashboard_domain_notification_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dashboard_domain_notification
    ADD CONSTRAINT dashboard_domain_notification_pkey PRIMARY KEY (uuid);


--
-- Name: django_admin_log django_admin_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.django_admin_log
    ADD CONSTRAINT django_admin_log_pkey PRIMARY KEY (id);


--
-- Name: django_content_type django_content_type_app_label_model_76bd3d3b_uniq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.django_content_type
    ADD CONSTRAINT django_content_type_app_label_model_76bd3d3b_uniq UNIQUE (app_label, model);


--
-- Name: django_content_type django_content_type_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.django_content_type
    ADD CONSTRAINT django_content_type_pkey PRIMARY KEY (id);


--
-- Name: django_migrations django_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.django_migrations
    ADD CONSTRAINT django_migrations_pkey PRIMARY KEY (id);


--
-- Name: django_session django_session_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.django_session
    ADD CONSTRAINT django_session_pkey PRIMARY KEY (session_key);


--
-- Name: documents_domain_document_audience_employees documents_domain_documen_document_id_employee_id_70383b4f_uniq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_document_audience_employees
    ADD CONSTRAINT documents_domain_documen_document_id_employee_id_70383b4f_uniq UNIQUE (document_id, employee_id);


--
-- Name: documents_domain_document_audience_teams documents_domain_documen_document_id_team_id_ea5c8f2f_uniq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_document_audience_teams
    ADD CONSTRAINT documents_domain_documen_document_id_team_id_ea5c8f2f_uniq UNIQUE (document_id, team_id);


--
-- Name: documents_domain_document_audience_employees documents_domain_document_audience_employees_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_document_audience_employees
    ADD CONSTRAINT documents_domain_document_audience_employees_pkey PRIMARY KEY (id);


--
-- Name: documents_domain_document_audience_teams documents_domain_document_audience_teams_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_document_audience_teams
    ADD CONSTRAINT documents_domain_document_audience_teams_pkey PRIMARY KEY (id);


--
-- Name: documents_domain_document documents_domain_document_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_document
    ADD CONSTRAINT documents_domain_document_pkey PRIMARY KEY (uuid);


--
-- Name: documents_domain_documentfile documents_domain_documentfile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_documentfile
    ADD CONSTRAINT documents_domain_documentfile_pkey PRIMARY KEY (uuid);


--
-- Name: documents_domain_documentfile documents_domain_documentfile_storage_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_documentfile
    ADD CONSTRAINT documents_domain_documentfile_storage_key_key UNIQUE (storage_key);


--
-- Name: documents_domain_documentfolder documents_domain_documentfolder_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_documentfolder
    ADD CONSTRAINT documents_domain_documentfolder_pkey PRIMARY KEY (uuid);


--
-- Name: documents_domain_documentversion documents_domain_documentversion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_documentversion
    ADD CONSTRAINT documents_domain_documentversion_pkey PRIMARY KEY (uuid);


--
-- Name: feed_domain_comment feed_domain_comment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_comment
    ADD CONSTRAINT feed_domain_comment_pkey PRIMARY KEY (uuid);


--
-- Name: feed_domain_commentreaction feed_domain_commentreaction_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_commentreaction
    ADD CONSTRAINT feed_domain_commentreaction_pkey PRIMARY KEY (uuid);


--
-- Name: feed_domain_post_audience_employees feed_domain_post_audienc_post_id_employee_id_f12c73b5_uniq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_post_audience_employees
    ADD CONSTRAINT feed_domain_post_audienc_post_id_employee_id_f12c73b5_uniq UNIQUE (post_id, employee_id);


--
-- Name: feed_domain_post_audience_employees feed_domain_post_audience_employees_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_post_audience_employees
    ADD CONSTRAINT feed_domain_post_audience_employees_pkey PRIMARY KEY (id);


--
-- Name: feed_domain_post_audience_teams feed_domain_post_audience_teams_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_post_audience_teams
    ADD CONSTRAINT feed_domain_post_audience_teams_pkey PRIMARY KEY (id);


--
-- Name: feed_domain_post_audience_teams feed_domain_post_audience_teams_post_id_team_id_063514ce_uniq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_post_audience_teams
    ADD CONSTRAINT feed_domain_post_audience_teams_post_id_team_id_063514ce_uniq UNIQUE (post_id, team_id);


--
-- Name: feed_domain_post feed_domain_post_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_post
    ADD CONSTRAINT feed_domain_post_pkey PRIMARY KEY (uuid);


--
-- Name: feed_domain_postattachment feed_domain_postattachment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_postattachment
    ADD CONSTRAINT feed_domain_postattachment_pkey PRIMARY KEY (uuid);


--
-- Name: feed_domain_postattachment feed_domain_postattachment_storage_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_postattachment
    ADD CONSTRAINT feed_domain_postattachment_storage_key_key UNIQUE (storage_key);


--
-- Name: feed_domain_postreaction feed_domain_postreaction_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_postreaction
    ADD CONSTRAINT feed_domain_postreaction_pkey PRIMARY KEY (uuid);


--
-- Name: identity_domain_accountoperation identity_domain_accountoperation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identity_domain_accountoperation
    ADD CONSTRAINT identity_domain_accountoperation_pkey PRIMARY KEY (id);


--
-- Name: identity_domain_identitylink identity_domain_identitylink_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identity_domain_identitylink
    ADD CONSTRAINT identity_domain_identitylink_pkey PRIMARY KEY (id);


--
-- Name: identity_domain_identitylink identity_domain_identitylink_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identity_domain_identitylink
    ADD CONSTRAINT identity_domain_identitylink_user_id_key UNIQUE (user_id);


--
-- Name: identity_domain_identitysession identity_domain_identitysession_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identity_domain_identitysession
    ADD CONSTRAINT identity_domain_identitysession_pkey PRIMARY KEY (id);


--
-- Name: identity_domain_logoutreceipt identity_domain_logoutreceipt_jti_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identity_domain_logoutreceipt
    ADD CONSTRAINT identity_domain_logoutreceipt_jti_key UNIQUE (jti);


--
-- Name: identity_domain_logoutreceipt identity_domain_logoutreceipt_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identity_domain_logoutreceipt
    ADD CONSTRAINT identity_domain_logoutreceipt_pkey PRIMARY KEY (id);


--
-- Name: identity_domain_identitylink identity_unique_subject; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identity_domain_identitylink
    ADD CONSTRAINT identity_unique_subject UNIQUE (issuer, subject);


--
-- Name: leave_domain_attendanceadjustment leave_domain_attendanceadjustment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_attendanceadjustment
    ADD CONSTRAINT leave_domain_attendanceadjustment_pkey PRIMARY KEY (uuid);


--
-- Name: leave_domain_attendanceemployeemapping leave_domain_attendanceemployeemapping_employee_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_attendanceemployeemapping
    ADD CONSTRAINT leave_domain_attendanceemployeemapping_employee_id_key UNIQUE (employee_id);


--
-- Name: leave_domain_attendanceemployeemapping leave_domain_attendanceemployeemapping_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_attendanceemployeemapping
    ADD CONSTRAINT leave_domain_attendanceemployeemapping_pkey PRIMARY KEY (id);


--
-- Name: leave_domain_attendanceemployeemapping leave_domain_attendanceemployeemapping_source_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_attendanceemployeemapping
    ADD CONSTRAINT leave_domain_attendanceemployeemapping_source_code_key UNIQUE (source_code);


--
-- Name: leave_domain_attendanceimport leave_domain_attendanceimport_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_attendanceimport
    ADD CONSTRAINT leave_domain_attendanceimport_pkey PRIMARY KEY (uuid);


--
-- Name: leave_domain_attendancerecord leave_domain_attendancerecord_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_attendancerecord
    ADD CONSTRAINT leave_domain_attendancerecord_pkey PRIMARY KEY (uuid);


--
-- Name: leave_domain_leaverequest leave_domain_leaverequest_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_leaverequest
    ADD CONSTRAINT leave_domain_leaverequest_pkey PRIMARY KEY (uuid);


--
-- Name: leave_domain_publicholiday leave_domain_publicholiday_date_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_publicholiday
    ADD CONSTRAINT leave_domain_publicholiday_date_key UNIQUE (date);


--
-- Name: leave_domain_publicholiday leave_domain_publicholiday_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_publicholiday
    ADD CONSTRAINT leave_domain_publicholiday_pkey PRIMARY KEY (uuid);


--
-- Name: leave_domain_teamattendanceboard leave_domain_teamattendanceboard_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_teamattendanceboard
    ADD CONSTRAINT leave_domain_teamattendanceboard_pkey PRIMARY KEY (uuid);


--
-- Name: leave_domain_teamattendancepublication leave_domain_teamattendancepublication_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_teamattendancepublication
    ADD CONSTRAINT leave_domain_teamattendancepublication_pkey PRIMARY KEY (uuid);


--
-- Name: people_domain_accounthandover people_domain_accounthandover_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_accounthandover
    ADD CONSTRAINT people_domain_accounthandover_pkey PRIMARY KEY (uuid);


--
-- Name: people_domain_accounthandover people_domain_accounthandover_previous_employee_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_accounthandover
    ADD CONSTRAINT people_domain_accounthandover_previous_employee_id_key UNIQUE (previous_employee_id);


--
-- Name: people_domain_accounthandover people_domain_accounthandover_successor_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_accounthandover
    ADD CONSTRAINT people_domain_accounthandover_successor_id_key UNIQUE (successor_id);


--
-- Name: people_domain_auditevent people_domain_auditevent_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_auditevent
    ADD CONSTRAINT people_domain_auditevent_pkey PRIMARY KEY (uuid);


--
-- Name: people_domain_crmaccessgrant people_domain_crmaccessgrant_employee_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_crmaccessgrant
    ADD CONSTRAINT people_domain_crmaccessgrant_employee_id_key UNIQUE (employee_id);


--
-- Name: people_domain_crmaccessgrant people_domain_crmaccessgrant_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_crmaccessgrant
    ADD CONSTRAINT people_domain_crmaccessgrant_pkey PRIMARY KEY (id);


--
-- Name: people_domain_department people_domain_department_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_department
    ADD CONSTRAINT people_domain_department_code_key UNIQUE (code);


--
-- Name: people_domain_department people_domain_department_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_department
    ADD CONSTRAINT people_domain_department_pkey PRIMARY KEY (uuid);


--
-- Name: people_domain_employee people_domain_employee_identity_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_employee
    ADD CONSTRAINT people_domain_employee_identity_user_id_key UNIQUE (identity_user_id);


--
-- Name: people_domain_employee people_domain_employee_national_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_employee
    ADD CONSTRAINT people_domain_employee_national_id_key UNIQUE (national_id);


--
-- Name: people_domain_employee people_domain_employee_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_employee
    ADD CONSTRAINT people_domain_employee_pkey PRIMARY KEY (uuid);


--
-- Name: people_domain_employeeaccountstate people_domain_employeeaccountstate_employee_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_employeeaccountstate
    ADD CONSTRAINT people_domain_employeeaccountstate_employee_id_key UNIQUE (employee_id);


--
-- Name: people_domain_employeeaccountstate people_domain_employeeaccountstate_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_employeeaccountstate
    ADD CONSTRAINT people_domain_employeeaccountstate_pkey PRIMARY KEY (id);


--
-- Name: people_domain_employmenttransition people_domain_employmenttransition_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_employmenttransition
    ADD CONSTRAINT people_domain_employmenttransition_pkey PRIMARY KEY (uuid);


--
-- Name: people_domain_team people_domain_team_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_team
    ADD CONSTRAINT people_domain_team_code_key UNIQUE (code);


--
-- Name: people_domain_team people_domain_team_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_team
    ADD CONSTRAINT people_domain_team_pkey PRIMARY KEY (uuid);


--
-- Name: people_domain_teamleadership people_domain_teamleadership_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_teamleadership
    ADD CONSTRAINT people_domain_teamleadership_pkey PRIMARY KEY (uuid);


--
-- Name: people_domain_teammembershiphistory people_domain_teammembershiphistory_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_teammembershiphistory
    ADD CONSTRAINT people_domain_teammembershiphistory_pkey PRIMARY KEY (uuid);


--
-- Name: performance_domain_monthlymilestone performance_domain_monthlymilestone_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_domain_monthlymilestone
    ADD CONSTRAINT performance_domain_monthlymilestone_pkey PRIMARY KEY (uuid);


--
-- Name: performance_domain_performancekpi performance_domain_performancekpi_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_domain_performancekpi
    ADD CONSTRAINT performance_domain_performancekpi_pkey PRIMARY KEY (uuid);


--
-- Name: performance_domain_performancereview performance_domain_performancereview_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_domain_performancereview
    ADD CONSTRAINT performance_domain_performancereview_pkey PRIMARY KEY (uuid);


--
-- Name: performance_domain_performancereviewrevision performance_domain_performancereviewrevision_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_domain_performancereviewrevision
    ADD CONSTRAINT performance_domain_performancereviewrevision_pkey PRIMARY KEY (uuid);


--
-- Name: preferences_domain_notificationpreference preferences_domain_notificationpreference_employee_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.preferences_domain_notificationpreference
    ADD CONSTRAINT preferences_domain_notificationpreference_employee_id_key UNIQUE (employee_id);


--
-- Name: preferences_domain_notificationpreference preferences_domain_notificationpreference_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.preferences_domain_notificationpreference
    ADD CONSTRAINT preferences_domain_notificationpreference_pkey PRIMARY KEY (id);


--
-- Name: recruitment_domain_application recruitment_domain_application_converted_employee_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_application
    ADD CONSTRAINT recruitment_domain_application_converted_employee_id_key UNIQUE (converted_employee_id);


--
-- Name: recruitment_domain_application recruitment_domain_application_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_application
    ADD CONSTRAINT recruitment_domain_application_pkey PRIMARY KEY (uuid);


--
-- Name: recruitment_domain_applicationtransition recruitment_domain_applicationtransition_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_applicationtransition
    ADD CONSTRAINT recruitment_domain_applicationtransition_pkey PRIMARY KEY (uuid);


--
-- Name: recruitment_domain_candidate recruitment_domain_candidate_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_candidate
    ADD CONSTRAINT recruitment_domain_candidate_pkey PRIMARY KEY (uuid);


--
-- Name: recruitment_domain_candidateattachment recruitment_domain_candidateattachment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_candidateattachment
    ADD CONSTRAINT recruitment_domain_candidateattachment_pkey PRIMARY KEY (uuid);


--
-- Name: recruitment_domain_candidateattachment recruitment_domain_candidateattachment_storage_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_candidateattachment
    ADD CONSTRAINT recruitment_domain_candidateattachment_storage_key_key UNIQUE (storage_key);


--
-- Name: recruitment_domain_hiringrequest recruitment_domain_hiringrequest_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_hiringrequest
    ADD CONSTRAINT recruitment_domain_hiringrequest_pkey PRIMARY KEY (uuid);


--
-- Name: recruitment_domain_jobopening recruitment_domain_jobopening_hiring_request_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_jobopening
    ADD CONSTRAINT recruitment_domain_jobopening_hiring_request_id_key UNIQUE (hiring_request_id);


--
-- Name: recruitment_domain_jobopening recruitment_domain_jobopening_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_jobopening
    ADD CONSTRAINT recruitment_domain_jobopening_pkey PRIMARY KEY (uuid);


--
-- Name: recruitment_domain_jobopening recruitment_domain_jobopening_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_jobopening
    ADD CONSTRAINT recruitment_domain_jobopening_slug_key UNIQUE (slug);


--
-- Name: recruitment_domain_recruitmentjdcontent recruitment_domain_recruitmentjdcontent_document_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_recruitmentjdcontent
    ADD CONSTRAINT recruitment_domain_recruitmentjdcontent_document_id_key UNIQUE (document_id);


--
-- Name: recruitment_domain_recruitmentjdcontent recruitment_domain_recruitmentjdcontent_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_recruitmentjdcontent
    ADD CONSTRAINT recruitment_domain_recruitmentjdcontent_pkey PRIMARY KEY (id);


--
-- Name: rewards_domain_rankingsnapshot rewards_domain_rankingsnapshot_month_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_rankingsnapshot
    ADD CONSTRAINT rewards_domain_rankingsnapshot_month_key UNIQUE (month);


--
-- Name: rewards_domain_rankingsnapshot rewards_domain_rankingsnapshot_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_rankingsnapshot
    ADD CONSTRAINT rewards_domain_rankingsnapshot_pkey PRIMARY KEY (id);


--
-- Name: rewards_domain_rankingsyncstate rewards_domain_rankingsyncstate_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_rankingsyncstate
    ADD CONSTRAINT rewards_domain_rankingsyncstate_pkey PRIMARY KEY (id);


--
-- Name: rewards_domain_recognition_recipients rewards_domain_recogniti_recognition_id_employee__cac2bb5d_uniq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_recognition_recipients
    ADD CONSTRAINT rewards_domain_recogniti_recognition_id_employee__cac2bb5d_uniq UNIQUE (recognition_id, employee_id);


--
-- Name: rewards_domain_recognition rewards_domain_recognition_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_recognition
    ADD CONSTRAINT rewards_domain_recognition_pkey PRIMARY KEY (uuid);


--
-- Name: rewards_domain_recognition_recipients rewards_domain_recognition_recipients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_recognition_recipients
    ADD CONSTRAINT rewards_domain_recognition_recipients_pkey PRIMARY KEY (id);


--
-- Name: rewards_domain_rewardgift rewards_domain_rewardgift_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_rewardgift
    ADD CONSTRAINT rewards_domain_rewardgift_pkey PRIMARY KEY (uuid);


--
-- Name: rewards_domain_rewardredemption rewards_domain_rewardredemption_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_rewardredemption
    ADD CONSTRAINT rewards_domain_rewardredemption_pkey PRIMARY KEY (uuid);


--
-- Name: rewards_domain_rewardredemption rewards_domain_rewardredemption_request_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_rewardredemption
    ADD CONSTRAINT rewards_domain_rewardredemption_request_key_key UNIQUE (request_key);


--
-- Name: rewards_domain_starledgerentry rewards_domain_starledgerentry_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_starledgerentry
    ADD CONSTRAINT rewards_domain_starledgerentry_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: rewards_domain_starledgerentry rewards_domain_starledgerentry_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_starledgerentry
    ADD CONSTRAINT rewards_domain_starledgerentry_pkey PRIMARY KEY (uuid);


--
-- Name: rewards_domain_teamstarallowance rewards_domain_teamstarallowance_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_teamstarallowance
    ADD CONSTRAINT rewards_domain_teamstarallowance_pkey PRIMARY KEY (id);


--
-- Name: task_domain_goal task_domain_goal_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_goal
    ADD CONSTRAINT task_domain_goal_pkey PRIMARY KEY (uuid);


--
-- Name: task_domain_recurrence task_domain_recurrence_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_recurrence
    ADD CONSTRAINT task_domain_recurrence_pkey PRIMARY KEY (uuid);


--
-- Name: task_domain_task task_domain_task_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_task
    ADD CONSTRAINT task_domain_task_pkey PRIMARY KEY (uuid);


--
-- Name: task_domain_taskattachment task_domain_taskattachment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_taskattachment
    ADD CONSTRAINT task_domain_taskattachment_pkey PRIMARY KEY (uuid);


--
-- Name: task_domain_taskattachment task_domain_taskattachment_storage_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_taskattachment
    ADD CONSTRAINT task_domain_taskattachment_storage_key_key UNIQUE (storage_key);


--
-- Name: leave_domain_attendancerecord unique_actual_attendance_day; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_attendancerecord
    ADD CONSTRAINT unique_actual_attendance_day UNIQUE (employee_id, date);


--
-- Name: leave_domain_attendanceadjustment unique_attendance_adjustment_per_month; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_attendanceadjustment
    ADD CONSTRAINT unique_attendance_adjustment_per_month UNIQUE (employee_id, month);


--
-- Name: recruitment_domain_application unique_candidate_opening; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_application
    ADD CONSTRAINT unique_candidate_opening UNIQUE (candidate_id, opening_id);


--
-- Name: feed_domain_commentreaction unique_comment_reaction_actor; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_commentreaction
    ADD CONSTRAINT unique_comment_reaction_actor UNIQUE (comment_id, actor_id);


--
-- Name: documents_domain_documentversion unique_document_version_number; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_documentversion
    ADD CONSTRAINT unique_document_version_number UNIQUE (document_id, number);


--
-- Name: performance_domain_performancereview unique_employee_review_month; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_domain_performancereview
    ADD CONSTRAINT unique_employee_review_month UNIQUE (employee_id, month);


--
-- Name: performance_domain_monthlymilestone unique_milestone_employee_month; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_domain_monthlymilestone
    ADD CONSTRAINT unique_milestone_employee_month UNIQUE (employee_id, month);


--
-- Name: feed_domain_postreaction unique_post_reaction_actor; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_postreaction
    ADD CONSTRAINT unique_post_reaction_actor UNIQUE (post_id, actor_id);


--
-- Name: leave_domain_teamattendanceboard unique_team_attendance_board_period; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_teamattendanceboard
    ADD CONSTRAINT unique_team_attendance_board_period UNIQUE (team_id, month, period);


--
-- Name: people_domain_teamleadership unique_team_leader; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_teamleadership
    ADD CONSTRAINT unique_team_leader UNIQUE (team_id, leader_id);


--
-- Name: rewards_domain_teamstarallowance unique_team_star_month; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_teamstarallowance
    ADD CONSTRAINT unique_team_star_month UNIQUE (team_id, month);


--
-- Name: approval_do_sent_at_569b19_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_do_sent_at_569b19_idx ON public.approval_domain_officialrequest USING btree (sent_at);


--
-- Name: approval_do_status_9226f3_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_do_status_9226f3_idx ON public.approval_domain_officialrequest USING btree (status, current_step);


--
-- Name: approval_domain_approvalposition_employee_id_e3893ea8; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_approvalposition_employee_id_e3893ea8 ON public.approval_domain_approvalposition USING btree (employee_id);


--
-- Name: approval_domain_ceodelegation_created_by_id_57936980; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_ceodelegation_created_by_id_57936980 ON public.approval_domain_ceodelegation USING btree (created_by_id);


--
-- Name: approval_domain_ceodelegation_delegate_id_61dc94ab; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_ceodelegation_delegate_id_61dc94ab ON public.approval_domain_ceodelegation USING btree (delegate_id);


--
-- Name: approval_domain_officialrequest_category_id_658f4e69; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_officialrequest_category_id_658f4e69 ON public.approval_domain_officialrequest USING btree (category_id);


--
-- Name: approval_domain_officialrequest_chosen_quote_id_05e97db3; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_officialrequest_chosen_quote_id_05e97db3 ON public.approval_domain_officialrequest USING btree (chosen_quote_id);


--
-- Name: approval_domain_officialrequest_parent_id_30f31ec0; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_officialrequest_parent_id_30f31ec0 ON public.approval_domain_officialrequest USING btree (parent_id);


--
-- Name: approval_domain_officialrequest_requester_id_ba769b8a; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_officialrequest_requester_id_ba769b8a ON public.approval_domain_officialrequest USING btree (requester_id);


--
-- Name: approval_domain_officialrequest_requester_team_id_f6024184; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_officialrequest_requester_team_id_f6024184 ON public.approval_domain_officialrequest USING btree (requester_team_id);


--
-- Name: approval_domain_officialrequest_resource_type_id_be0e19fd; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_officialrequest_resource_type_id_be0e19fd ON public.approval_domain_officialrequest USING btree (resource_type_id);


--
-- Name: approval_domain_purchasecategory_buyer_id_fd424804; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_purchasecategory_buyer_id_fd424804 ON public.approval_domain_purchasecategory USING btree (buyer_id);


--
-- Name: approval_domain_purchasecategory_name_ea6272fd_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_purchasecategory_name_ea6272fd_like ON public.approval_domain_purchasecategory USING btree (name varchar_pattern_ops);


--
-- Name: approval_domain_requestdecision_actor_id_c46405ef; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_requestdecision_actor_id_c46405ef ON public.approval_domain_requestdecision USING btree (actor_id);


--
-- Name: approval_domain_requestdecision_actor_user_id_89733048; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_requestdecision_actor_user_id_89733048 ON public.approval_domain_requestdecision USING btree (actor_user_id);


--
-- Name: approval_domain_requestdecision_request_id_643d7355; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_requestdecision_request_id_643d7355 ON public.approval_domain_requestdecision USING btree (request_id);


--
-- Name: approval_domain_requestfile_request_id_e2e15bf8; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_requestfile_request_id_e2e15bf8 ON public.approval_domain_requestfile USING btree (request_id);


--
-- Name: approval_domain_requestfile_storage_key_3173bd4e_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_requestfile_storage_key_3173bd4e_like ON public.approval_domain_requestfile USING btree (storage_key varchar_pattern_ops);


--
-- Name: approval_domain_requestfile_uploaded_by_id_4c8a1389; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_requestfile_uploaded_by_id_4c8a1389 ON public.approval_domain_requestfile USING btree (uploaded_by_id);


--
-- Name: approval_domain_requestquote_created_by_id_45b5d853; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_requestquote_created_by_id_45b5d853 ON public.approval_domain_requestquote USING btree (created_by_id);


--
-- Name: approval_domain_requestquote_request_id_25d987d6; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_requestquote_request_id_25d987d6 ON public.approval_domain_requestquote USING btree (request_id);


--
-- Name: approval_domain_requeststandin_employee_id_c694a8ff; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_requeststandin_employee_id_c694a8ff ON public.approval_domain_requeststandin USING btree (employee_id);


--
-- Name: approval_domain_requeststandin_request_id_4bd5476e; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_requeststandin_request_id_4bd5476e ON public.approval_domain_requeststandin USING btree (request_id);


--
-- Name: approval_domain_resourcetype_code_f6f2b9c2_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_domain_resourcetype_code_f6f2b9c2_like ON public.approval_domain_resourcetype USING btree (code varchar_pattern_ops);


--
-- Name: approval_one_active_delegation_per_day; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX approval_one_active_delegation_per_day ON public.approval_domain_ceodelegation USING btree (day) WHERE (revoked_at IS NULL);


--
-- Name: approval_one_decision_per_person_round_step_v2; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX approval_one_decision_per_person_round_step_v2 ON public.approval_domain_requestdecision USING btree (request_id, round, step, actor_id) WHERE ((action)::text = ANY (ARRAY[('approve'::character varying)::text, ('reject'::character varying)::text, ('refuse'::character varying)::text]));


--
-- Name: approval_position_single_holder_v2; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX approval_position_single_holder_v2 ON public.approval_domain_approvalposition USING btree ("position") WHERE (("position")::text = ANY (ARRAY[('payment_accountant'::character varying)::text, ('chief_accountant'::character varying)::text, ('general_accountant'::character varying)::text, ('purchase_head'::character varying)::text]));


--
-- Name: auth_group_name_a6ea08ec_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_group_name_a6ea08ec_like ON public.auth_group USING btree (name varchar_pattern_ops);


--
-- Name: auth_group_permissions_group_id_b120cbf9; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_group_permissions_group_id_b120cbf9 ON public.auth_group_permissions USING btree (group_id);


--
-- Name: auth_group_permissions_permission_id_84c5c92e; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_group_permissions_permission_id_84c5c92e ON public.auth_group_permissions USING btree (permission_id);


--
-- Name: auth_permission_content_type_id_2f476e4b; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_permission_content_type_id_2f476e4b ON public.auth_permission USING btree (content_type_id);


--
-- Name: auth_user_groups_group_id_97559544; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_user_groups_group_id_97559544 ON public.auth_user_groups USING btree (group_id);


--
-- Name: auth_user_groups_user_id_6a12ed8b; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_user_groups_user_id_6a12ed8b ON public.auth_user_groups USING btree (user_id);


--
-- Name: auth_user_user_permissions_permission_id_1fbb5f2c; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_user_user_permissions_permission_id_1fbb5f2c ON public.auth_user_user_permissions USING btree (permission_id);


--
-- Name: auth_user_user_permissions_user_id_a95ead1b; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_user_user_permissions_user_id_a95ead1b ON public.auth_user_user_permissions USING btree (user_id);


--
-- Name: auth_user_username_6821ab7c_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_user_username_6821ab7c_like ON public.auth_user USING btree (username varchar_pattern_ops);


--
-- Name: dashboard_d_recipie_9f023b_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX dashboard_d_recipie_9f023b_idx ON public.dashboard_domain_notification USING btree (recipient_id, read_at, created_at DESC);


--
-- Name: dashboard_domain_notification_deduplication_key_1ddbeba9_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX dashboard_domain_notification_deduplication_key_1ddbeba9_like ON public.dashboard_domain_notification USING btree (deduplication_key varchar_pattern_ops);


--
-- Name: dashboard_domain_notification_recipient_id_24f2797c; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX dashboard_domain_notification_recipient_id_24f2797c ON public.dashboard_domain_notification USING btree (recipient_id);


--
-- Name: django_admin_log_content_type_id_c4bce8eb; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX django_admin_log_content_type_id_c4bce8eb ON public.django_admin_log USING btree (content_type_id);


--
-- Name: django_admin_log_user_id_c564eba6; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX django_admin_log_user_id_c564eba6 ON public.django_admin_log USING btree (user_id);


--
-- Name: django_session_expire_date_a5c62663; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX django_session_expire_date_a5c62663 ON public.django_session USING btree (expire_date);


--
-- Name: django_session_session_key_c0390e0f_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX django_session_session_key_c0390e0f_like ON public.django_session USING btree (session_key varchar_pattern_ops);


--
-- Name: documents_domain_document__document_id_1c30c0ad; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_domain_document__document_id_1c30c0ad ON public.documents_domain_document_audience_employees USING btree (document_id);


--
-- Name: documents_domain_document__employee_id_008c9d6c; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_domain_document__employee_id_008c9d6c ON public.documents_domain_document_audience_employees USING btree (employee_id);


--
-- Name: documents_domain_document_archived_by_id_55690a7f; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_domain_document_archived_by_id_55690a7f ON public.documents_domain_document USING btree (archived_by_id);


--
-- Name: documents_domain_document_audience_teams_document_id_e56f4158; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_domain_document_audience_teams_document_id_e56f4158 ON public.documents_domain_document_audience_teams USING btree (document_id);


--
-- Name: documents_domain_document_audience_teams_team_id_76962534; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_domain_document_audience_teams_team_id_76962534 ON public.documents_domain_document_audience_teams USING btree (team_id);


--
-- Name: documents_domain_document_folder_id_a6b4f34d; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_domain_document_folder_id_a6b4f34d ON public.documents_domain_document USING btree (folder_id);


--
-- Name: documents_domain_document_owner_id_5c509a41; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_domain_document_owner_id_5c509a41 ON public.documents_domain_document USING btree (owner_id);


--
-- Name: documents_domain_documentfile_storage_key_aa710f1d_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_domain_documentfile_storage_key_aa710f1d_like ON public.documents_domain_documentfile USING btree (storage_key varchar_pattern_ops);


--
-- Name: documents_domain_documentfile_version_id_461d1051; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_domain_documentfile_version_id_461d1051 ON public.documents_domain_documentfile USING btree (version_id);


--
-- Name: documents_domain_documentversion_document_id_7972b13f; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_domain_documentversion_document_id_7972b13f ON public.documents_domain_documentversion USING btree (document_id);


--
-- Name: documents_domain_documentversion_uploaded_by_id_c36764e3; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_domain_documentversion_uploaded_by_id_c36764e3 ON public.documents_domain_documentversion USING btree (uploaded_by_id);


--
-- Name: feed_domain_comment_author_id_36962991; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_comment_author_id_36962991 ON public.feed_domain_comment USING btree (author_id);


--
-- Name: feed_domain_comment_deleted_by_id_a20715ba; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_comment_deleted_by_id_a20715ba ON public.feed_domain_comment USING btree (deleted_by_id);


--
-- Name: feed_domain_comment_parent_id_8a658387; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_comment_parent_id_8a658387 ON public.feed_domain_comment USING btree (parent_id);


--
-- Name: feed_domain_comment_post_id_27359319; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_comment_post_id_27359319 ON public.feed_domain_comment USING btree (post_id);


--
-- Name: feed_domain_commentreaction_actor_id_e264c221; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_commentreaction_actor_id_e264c221 ON public.feed_domain_commentreaction USING btree (actor_id);


--
-- Name: feed_domain_commentreaction_comment_id_991d6ed4; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_commentreaction_comment_id_991d6ed4 ON public.feed_domain_commentreaction USING btree (comment_id);


--
-- Name: feed_domain_post_audience_employees_employee_id_680063ab; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_post_audience_employees_employee_id_680063ab ON public.feed_domain_post_audience_employees USING btree (employee_id);


--
-- Name: feed_domain_post_audience_employees_post_id_409c6664; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_post_audience_employees_post_id_409c6664 ON public.feed_domain_post_audience_employees USING btree (post_id);


--
-- Name: feed_domain_post_audience_teams_post_id_53aa154a; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_post_audience_teams_post_id_53aa154a ON public.feed_domain_post_audience_teams USING btree (post_id);


--
-- Name: feed_domain_post_audience_teams_team_id_5e46a21b; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_post_audience_teams_team_id_5e46a21b ON public.feed_domain_post_audience_teams USING btree (team_id);


--
-- Name: feed_domain_post_author_id_2cdf66bf; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_post_author_id_2cdf66bf ON public.feed_domain_post USING btree (author_id);


--
-- Name: feed_domain_post_deleted_by_id_b1e72fec; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_post_deleted_by_id_b1e72fec ON public.feed_domain_post USING btree (deleted_by_id);


--
-- Name: feed_domain_post_pinned_by_id_caaf1074; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_post_pinned_by_id_caaf1074 ON public.feed_domain_post USING btree (pinned_by_id);


--
-- Name: feed_domain_post_shared_from_id_57db7d0a; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_post_shared_from_id_57db7d0a ON public.feed_domain_post USING btree (shared_from_id);


--
-- Name: feed_domain_postattachment_post_id_38566fbc; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_postattachment_post_id_38566fbc ON public.feed_domain_postattachment USING btree (post_id);


--
-- Name: feed_domain_postattachment_storage_key_e511071c_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_postattachment_storage_key_e511071c_like ON public.feed_domain_postattachment USING btree (storage_key varchar_pattern_ops);


--
-- Name: feed_domain_postreaction_actor_id_719e2f37; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_postreaction_actor_id_719e2f37 ON public.feed_domain_postreaction USING btree (actor_id);


--
-- Name: feed_domain_postreaction_post_id_cdc25516; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feed_domain_postreaction_post_id_cdc25516 ON public.feed_domain_postreaction USING btree (post_id);


--
-- Name: identity_domain_accountoperation_actor_id_40e09f89; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX identity_domain_accountoperation_actor_id_40e09f89 ON public.identity_domain_accountoperation USING btree (actor_id);


--
-- Name: identity_domain_accountoperation_employee_id_d7f5a441; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX identity_domain_accountoperation_employee_id_d7f5a441 ON public.identity_domain_accountoperation USING btree (employee_id);


--
-- Name: identity_domain_identitysession_user_id_406d5f90; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX identity_domain_identitysession_user_id_406d5f90 ON public.identity_domain_identitysession USING btree (user_id);


--
-- Name: identity_domain_logoutreceipt_jti_d9e4a7c5_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX identity_domain_logoutreceipt_jti_d9e4a7c5_like ON public.identity_domain_logoutreceipt USING btree (jti varchar_pattern_ops);


--
-- Name: leave_domain_attendanceadjustment_adjusted_by_id_a91ec32e; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_domain_attendanceadjustment_adjusted_by_id_a91ec32e ON public.leave_domain_attendanceadjustment USING btree (adjusted_by_id);


--
-- Name: leave_domain_attendanceadjustment_employee_id_410a3af6; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_domain_attendanceadjustment_employee_id_410a3af6 ON public.leave_domain_attendanceadjustment USING btree (employee_id);


--
-- Name: leave_domain_attendancee_source_code_b90018ae_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_domain_attendancee_source_code_b90018ae_like ON public.leave_domain_attendanceemployeemapping USING btree (source_code varchar_pattern_ops);


--
-- Name: leave_domain_attendanceimport_imported_by_id_f537b3c8; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_domain_attendanceimport_imported_by_id_f537b3c8 ON public.leave_domain_attendanceimport USING btree (imported_by_id);


--
-- Name: leave_domain_attendancerecord_batch_id_a914eae1; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_domain_attendancerecord_batch_id_a914eae1 ON public.leave_domain_attendancerecord USING btree (batch_id);


--
-- Name: leave_domain_attendancerecord_employee_id_087263ea; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_domain_attendancerecord_employee_id_087263ea ON public.leave_domain_attendancerecord USING btree (employee_id);


--
-- Name: leave_domain_leaverequest_assigned_approver_id_899a409a; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_domain_leaverequest_assigned_approver_id_899a409a ON public.leave_domain_leaverequest USING btree (assigned_approver_id);


--
-- Name: leave_domain_leaverequest_requester_id_efd07962; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_domain_leaverequest_requester_id_efd07962 ON public.leave_domain_leaverequest USING btree (requester_id);


--
-- Name: leave_domain_leaverequest_requester_team_id_1f8fd79d; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_domain_leaverequest_requester_team_id_1f8fd79d ON public.leave_domain_leaverequest USING btree (requester_team_id);


--
-- Name: leave_domain_leaverequest_reviewer_id_b7dc7947; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_domain_leaverequest_reviewer_id_b7dc7947 ON public.leave_domain_leaverequest USING btree (reviewer_id);


--
-- Name: leave_domain_teamattendanc_attendance_import_id_ab4790ee; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_domain_teamattendanc_attendance_import_id_ab4790ee ON public.leave_domain_teamattendancepublication USING btree (attendance_import_id);


--
-- Name: leave_domain_teamattendanceboard_team_id_f3173918; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_domain_teamattendanceboard_team_id_f3173918 ON public.leave_domain_teamattendanceboard USING btree (team_id);


--
-- Name: leave_domain_teamattendancepublication_board_id_a5255693; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_domain_teamattendancepublication_board_id_a5255693 ON public.leave_domain_teamattendancepublication USING btree (board_id);


--
-- Name: leave_domain_teamattendancepublication_created_by_id_b8bf24c9; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_domain_teamattendancepublication_created_by_id_b8bf24c9 ON public.leave_domain_teamattendancepublication USING btree (created_by_id);


--
-- Name: leave_domain_teamattendancepublication_file_deleted_at_e878e831; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_domain_teamattendancepublication_file_deleted_at_e878e831 ON public.leave_domain_teamattendancepublication USING btree (file_deleted_at);


--
-- Name: people_domain_accounthandover_actor_id_0c182418; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_accounthandover_actor_id_0c182418 ON public.people_domain_accounthandover USING btree (actor_id);


--
-- Name: people_domain_auditevent_actor_id_dcf080ce; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_auditevent_actor_id_dcf080ce ON public.people_domain_auditevent USING btree (actor_id);


--
-- Name: people_domain_department_code_cc8fb3db_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_department_code_cc8fb3db_like ON public.people_domain_department USING btree (code varchar_pattern_ops);


--
-- Name: people_domain_employee_department_id_7445945e; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_employee_department_id_7445945e ON public.people_domain_employee USING btree (department_id);


--
-- Name: people_domain_employee_national_id_bca1330c_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_employee_national_id_bca1330c_like ON public.people_domain_employee USING btree (national_id varchar_pattern_ops);


--
-- Name: people_domain_employee_team_id_efa4e6e0; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_employee_team_id_efa4e6e0 ON public.people_domain_employee USING btree (team_id);


--
-- Name: people_domain_employmenttransition_actor_id_dbc20b2f; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_employmenttransition_actor_id_dbc20b2f ON public.people_domain_employmenttransition USING btree (actor_id);


--
-- Name: people_domain_employmenttransition_employee_id_fa38a836; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_employmenttransition_employee_id_fa38a836 ON public.people_domain_employmenttransition USING btree (employee_id);


--
-- Name: people_domain_team_code_a7d351fd_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_team_code_a7d351fd_like ON public.people_domain_team USING btree (code varchar_pattern_ops);


--
-- Name: people_domain_team_department_id_02d74089; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_team_department_id_02d74089 ON public.people_domain_team USING btree (department_id);


--
-- Name: people_domain_teamleadership_leader_id_a258f919; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_teamleadership_leader_id_a258f919 ON public.people_domain_teamleadership USING btree (leader_id);


--
-- Name: people_domain_teamleadership_team_id_f405998f; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_teamleadership_team_id_f405998f ON public.people_domain_teamleadership USING btree (team_id);


--
-- Name: people_domain_teammembershiphistory_actor_id_47d1cc9a; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_teammembershiphistory_actor_id_47d1cc9a ON public.people_domain_teammembershiphistory USING btree (actor_id);


--
-- Name: people_domain_teammembershiphistory_employee_id_3bf6ddbb; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_teammembershiphistory_employee_id_3bf6ddbb ON public.people_domain_teammembershiphistory USING btree (employee_id);


--
-- Name: people_domain_teammembershiphistory_from_team_id_2dafde82; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_teammembershiphistory_from_team_id_2dafde82 ON public.people_domain_teammembershiphistory USING btree (from_team_id);


--
-- Name: people_domain_teammembershiphistory_to_team_id_61ee0cc0; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_domain_teammembershiphistory_to_team_id_61ee0cc0 ON public.people_domain_teammembershiphistory USING btree (to_team_id);


--
-- Name: performance_domain_monthlymilestone_approver_id_173dfe28; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX performance_domain_monthlymilestone_approver_id_173dfe28 ON public.performance_domain_monthlymilestone USING btree (approver_id);


--
-- Name: performance_domain_monthlymilestone_employee_id_3ac575e7; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX performance_domain_monthlymilestone_employee_id_3ac575e7 ON public.performance_domain_monthlymilestone USING btree (employee_id);


--
-- Name: performance_domain_monthlymilestone_team_id_5b089b74; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX performance_domain_monthlymilestone_team_id_5b089b74 ON public.performance_domain_monthlymilestone USING btree (team_id);


--
-- Name: performance_domain_performancekpi_review_id_c9f44960; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX performance_domain_performancekpi_review_id_c9f44960 ON public.performance_domain_performancekpi USING btree (review_id);


--
-- Name: performance_domain_performancereview_employee_id_74ea822f; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX performance_domain_performancereview_employee_id_74ea822f ON public.performance_domain_performancereview USING btree (employee_id);


--
-- Name: performance_domain_performancereview_leader_id_475d1130; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX performance_domain_performancereview_leader_id_475d1130 ON public.performance_domain_performancereview USING btree (leader_id);


--
-- Name: performance_domain_performancereview_team_id_56e78fba; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX performance_domain_performancereview_team_id_56e78fba ON public.performance_domain_performancereview USING btree (team_id);


--
-- Name: performance_domain_performancereviewrevision_actor_id_ee58f7e0; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX performance_domain_performancereviewrevision_actor_id_ee58f7e0 ON public.performance_domain_performancereviewrevision USING btree (actor_id);


--
-- Name: performance_domain_performancereviewrevision_review_id_95b7e1c1; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX performance_domain_performancereviewrevision_review_id_95b7e1c1 ON public.performance_domain_performancereviewrevision USING btree (review_id);


--
-- Name: recruitment_domain_applica_application_id_d8f68330; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recruitment_domain_applica_application_id_d8f68330 ON public.recruitment_domain_applicationtransition USING btree (application_id);


--
-- Name: recruitment_domain_application_candidate_id_4bdb82f4; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recruitment_domain_application_candidate_id_4bdb82f4 ON public.recruitment_domain_application USING btree (candidate_id);


--
-- Name: recruitment_domain_application_created_by_id_8541a59d; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recruitment_domain_application_created_by_id_8541a59d ON public.recruitment_domain_application USING btree (created_by_id);


--
-- Name: recruitment_domain_application_opening_id_7c849f97; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recruitment_domain_application_opening_id_7c849f97 ON public.recruitment_domain_application USING btree (opening_id);


--
-- Name: recruitment_domain_applicationtransition_actor_id_1a7ad4c2; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recruitment_domain_applicationtransition_actor_id_1a7ad4c2 ON public.recruitment_domain_applicationtransition USING btree (actor_id);


--
-- Name: recruitment_domain_candi_storage_key_5cc8b76f_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recruitment_domain_candi_storage_key_5cc8b76f_like ON public.recruitment_domain_candidateattachment USING btree (storage_key varchar_pattern_ops);


--
-- Name: recruitment_domain_candidateattachment_application_id_f703bb1b; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recruitment_domain_candidateattachment_application_id_f703bb1b ON public.recruitment_domain_candidateattachment USING btree (application_id);


--
-- Name: recruitment_domain_candidateattachment_uploaded_by_id_8769591b; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recruitment_domain_candidateattachment_uploaded_by_id_8769591b ON public.recruitment_domain_candidateattachment USING btree (uploaded_by_id);


--
-- Name: recruitment_domain_hiringrequest_jd_document_id_c5112388; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recruitment_domain_hiringrequest_jd_document_id_c5112388 ON public.recruitment_domain_hiringrequest USING btree (jd_document_id);


--
-- Name: recruitment_domain_hiringrequest_requester_id_ad784da0; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recruitment_domain_hiringrequest_requester_id_ad784da0 ON public.recruitment_domain_hiringrequest USING btree (requester_id);


--
-- Name: recruitment_domain_hiringrequest_reviewer_id_5201d5c2; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recruitment_domain_hiringrequest_reviewer_id_5201d5c2 ON public.recruitment_domain_hiringrequest USING btree (reviewer_id);


--
-- Name: recruitment_domain_hiringrequest_team_id_28fba02c; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recruitment_domain_hiringrequest_team_id_28fba02c ON public.recruitment_domain_hiringrequest USING btree (team_id);


--
-- Name: recruitment_domain_jobopening_slug_d69e1200_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recruitment_domain_jobopening_slug_d69e1200_like ON public.recruitment_domain_jobopening USING btree (slug varchar_pattern_ops);


--
-- Name: recruitment_domain_jobopening_team_id_82ffe35c; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recruitment_domain_jobopening_team_id_82ffe35c ON public.recruitment_domain_jobopening USING btree (team_id);


--
-- Name: rewards_domain_rankingsnapshot_month_e1ec49be_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewards_domain_rankingsnapshot_month_e1ec49be_like ON public.rewards_domain_rankingsnapshot USING btree (month varchar_pattern_ops);


--
-- Name: rewards_domain_recognition_moderated_by_id_200ff610; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewards_domain_recognition_moderated_by_id_200ff610 ON public.rewards_domain_recognition USING btree (moderated_by_id);


--
-- Name: rewards_domain_recognition_recipients_employee_id_272bf6c7; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewards_domain_recognition_recipients_employee_id_272bf6c7 ON public.rewards_domain_recognition_recipients USING btree (employee_id);


--
-- Name: rewards_domain_recognition_recipients_recognition_id_dfb92fdb; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewards_domain_recognition_recipients_recognition_id_dfb92fdb ON public.rewards_domain_recognition_recipients USING btree (recognition_id);


--
-- Name: rewards_domain_recognition_sender_id_d228bbb1; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewards_domain_recognition_sender_id_d228bbb1 ON public.rewards_domain_recognition USING btree (sender_id);


--
-- Name: rewards_domain_rewardredemption_employee_id_426462cf; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewards_domain_rewardredemption_employee_id_426462cf ON public.rewards_domain_rewardredemption USING btree (employee_id);


--
-- Name: rewards_domain_rewardredemption_gift_id_a7ab6b1c; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewards_domain_rewardredemption_gift_id_a7ab6b1c ON public.rewards_domain_rewardredemption USING btree (gift_id);


--
-- Name: rewards_domain_rewardredemption_processed_by_id_c572c42e; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewards_domain_rewardredemption_processed_by_id_c572c42e ON public.rewards_domain_rewardredemption USING btree (processed_by_id);


--
-- Name: rewards_domain_starledgerentry_actor_id_0444533f; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewards_domain_starledgerentry_actor_id_0444533f ON public.rewards_domain_starledgerentry USING btree (actor_id);


--
-- Name: rewards_domain_starledgerentry_allowance_id_91e68b05; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewards_domain_starledgerentry_allowance_id_91e68b05 ON public.rewards_domain_starledgerentry USING btree (allowance_id);


--
-- Name: rewards_domain_starledgerentry_employee_id_1e9329d2; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewards_domain_starledgerentry_employee_id_1e9329d2 ON public.rewards_domain_starledgerentry USING btree (employee_id);


--
-- Name: rewards_domain_starledgerentry_idempotency_key_496dc0e0_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewards_domain_starledgerentry_idempotency_key_496dc0e0_like ON public.rewards_domain_starledgerentry USING btree (idempotency_key varchar_pattern_ops);


--
-- Name: rewards_domain_teamstarallowance_team_id_cc433152; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewards_domain_teamstarallowance_team_id_cc433152 ON public.rewards_domain_teamstarallowance USING btree (team_id);


--
-- Name: task_domain_goal_created_by_id_a85416b4; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_domain_goal_created_by_id_a85416b4 ON public.task_domain_goal USING btree (created_by_id);


--
-- Name: task_domain_goal_team_id_2c8ee519; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_domain_goal_team_id_2c8ee519 ON public.task_domain_goal USING btree (team_id);


--
-- Name: task_domain_recurrence_assignee_id_a0cf22d8; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_domain_recurrence_assignee_id_a0cf22d8 ON public.task_domain_recurrence USING btree (assignee_id);


--
-- Name: task_domain_recurrence_creator_id_df574b4c; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_domain_recurrence_creator_id_df574b4c ON public.task_domain_recurrence USING btree (creator_id);


--
-- Name: task_domain_recurrence_goal_id_41becc1e; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_domain_recurrence_goal_id_41becc1e ON public.task_domain_recurrence USING btree (goal_id);


--
-- Name: task_domain_recurrence_team_id_565996c7; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_domain_recurrence_team_id_565996c7 ON public.task_domain_recurrence USING btree (team_id);


--
-- Name: task_domain_task_accepted_by_id_5dd087cb; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_domain_task_accepted_by_id_5dd087cb ON public.task_domain_task USING btree (accepted_by_id);


--
-- Name: task_domain_task_assignee_id_7b9b66b8; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_domain_task_assignee_id_7b9b66b8 ON public.task_domain_task USING btree (assignee_id);


--
-- Name: task_domain_task_creator_id_0123a690; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_domain_task_creator_id_0123a690 ON public.task_domain_task USING btree (creator_id);


--
-- Name: task_domain_task_goal_id_24f37e6d; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_domain_task_goal_id_24f37e6d ON public.task_domain_task USING btree (goal_id);


--
-- Name: task_domain_task_recurrence_id_0e50e9d6; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_domain_task_recurrence_id_0e50e9d6 ON public.task_domain_task USING btree (recurrence_id);


--
-- Name: task_domain_task_team_id_41126636; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_domain_task_team_id_41126636 ON public.task_domain_task USING btree (team_id);


--
-- Name: task_domain_taskattachment_storage_key_7c0f0703_like; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_domain_taskattachment_storage_key_7c0f0703_like ON public.task_domain_taskattachment USING btree (storage_key varchar_pattern_ops);


--
-- Name: task_domain_taskattachment_task_id_a5aa53af; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_domain_taskattachment_task_id_a5aa53af ON public.task_domain_taskattachment USING btree (task_id);


--
-- Name: task_domain_taskattachment_uploaded_by_id_7dee8ba2; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_domain_taskattachment_uploaded_by_id_7dee8ba2 ON public.task_domain_taskattachment USING btree (uploaded_by_id);


--
-- Name: unique_ads_code_per_team; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX unique_ads_code_per_team ON public.people_domain_employee USING btree (team_id, ads_code) WHERE (NOT ((ads_code)::text = ''::text));


--
-- Name: unique_document_folder_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX unique_document_folder_name ON public.documents_domain_documentfolder USING btree (lower((name)::text));


--
-- Name: unique_employee_code_case_insensitive; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX unique_employee_code_case_insensitive ON public.people_domain_employee USING btree (lower((employee_code)::text));


--
-- Name: unique_recurrence_occurrence; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX unique_recurrence_occurrence ON public.task_domain_task USING btree (recurrence_id, scheduled_for) WHERE (recurrence_id IS NOT NULL);


--
-- Name: unique_team_attendance_published_version; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX unique_team_attendance_published_version ON public.leave_domain_teamattendancepublication USING btree (board_id, version) WHERE (version > 0);


--
-- Name: approval_domain_approvalposition approval_domain_appr_employee_id_e3893ea8_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_approvalposition
    ADD CONSTRAINT approval_domain_appr_employee_id_e3893ea8_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_ceodelegation approval_domain_ceod_created_by_id_57936980_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_ceodelegation
    ADD CONSTRAINT approval_domain_ceod_created_by_id_57936980_fk_people_do FOREIGN KEY (created_by_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_ceodelegation approval_domain_ceod_delegate_id_61dc94ab_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_ceodelegation
    ADD CONSTRAINT approval_domain_ceod_delegate_id_61dc94ab_fk_people_do FOREIGN KEY (delegate_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_officialrequest approval_domain_offi_category_id_658f4e69_fk_approval_; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_officialrequest
    ADD CONSTRAINT approval_domain_offi_category_id_658f4e69_fk_approval_ FOREIGN KEY (category_id) REFERENCES public.approval_domain_purchasecategory(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_officialrequest approval_domain_offi_chosen_quote_id_05e97db3_fk_approval_; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_officialrequest
    ADD CONSTRAINT approval_domain_offi_chosen_quote_id_05e97db3_fk_approval_ FOREIGN KEY (chosen_quote_id) REFERENCES public.approval_domain_requestquote(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_officialrequest approval_domain_offi_parent_id_30f31ec0_fk_approval_; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_officialrequest
    ADD CONSTRAINT approval_domain_offi_parent_id_30f31ec0_fk_approval_ FOREIGN KEY (parent_id) REFERENCES public.approval_domain_officialrequest(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_officialrequest approval_domain_offi_requester_id_ba769b8a_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_officialrequest
    ADD CONSTRAINT approval_domain_offi_requester_id_ba769b8a_fk_people_do FOREIGN KEY (requester_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_officialrequest approval_domain_offi_requester_team_id_f6024184_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_officialrequest
    ADD CONSTRAINT approval_domain_offi_requester_team_id_f6024184_fk_people_do FOREIGN KEY (requester_team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_officialrequest approval_domain_offi_resource_type_id_be0e19fd_fk_approval_; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_officialrequest
    ADD CONSTRAINT approval_domain_offi_resource_type_id_be0e19fd_fk_approval_ FOREIGN KEY (resource_type_id) REFERENCES public.approval_domain_resourcetype(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_purchasecategory approval_domain_purc_buyer_id_fd424804_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_purchasecategory
    ADD CONSTRAINT approval_domain_purc_buyer_id_fd424804_fk_people_do FOREIGN KEY (buyer_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_requestdecision approval_domain_requ_actor_id_c46405ef_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requestdecision
    ADD CONSTRAINT approval_domain_requ_actor_id_c46405ef_fk_people_do FOREIGN KEY (actor_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_requestdecision approval_domain_requ_actor_user_id_89733048_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requestdecision
    ADD CONSTRAINT approval_domain_requ_actor_user_id_89733048_fk_auth_user FOREIGN KEY (actor_user_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_requestquote approval_domain_requ_created_by_id_45b5d853_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requestquote
    ADD CONSTRAINT approval_domain_requ_created_by_id_45b5d853_fk_people_do FOREIGN KEY (created_by_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_requeststandin approval_domain_requ_employee_id_c694a8ff_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requeststandin
    ADD CONSTRAINT approval_domain_requ_employee_id_c694a8ff_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_requestquote approval_domain_requ_file_id_a315fb01_fk_approval_; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requestquote
    ADD CONSTRAINT approval_domain_requ_file_id_a315fb01_fk_approval_ FOREIGN KEY (file_id) REFERENCES public.approval_domain_requestfile(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_requestquote approval_domain_requ_request_id_25d987d6_fk_approval_; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requestquote
    ADD CONSTRAINT approval_domain_requ_request_id_25d987d6_fk_approval_ FOREIGN KEY (request_id) REFERENCES public.approval_domain_officialrequest(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_requeststandin approval_domain_requ_request_id_4bd5476e_fk_approval_; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requeststandin
    ADD CONSTRAINT approval_domain_requ_request_id_4bd5476e_fk_approval_ FOREIGN KEY (request_id) REFERENCES public.approval_domain_officialrequest(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_requestdecision approval_domain_requ_request_id_643d7355_fk_approval_; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requestdecision
    ADD CONSTRAINT approval_domain_requ_request_id_643d7355_fk_approval_ FOREIGN KEY (request_id) REFERENCES public.approval_domain_officialrequest(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_requestfile approval_domain_requ_request_id_e2e15bf8_fk_approval_; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requestfile
    ADD CONSTRAINT approval_domain_requ_request_id_e2e15bf8_fk_approval_ FOREIGN KEY (request_id) REFERENCES public.approval_domain_officialrequest(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: approval_domain_requestfile approval_domain_requ_uploaded_by_id_4c8a1389_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_domain_requestfile
    ADD CONSTRAINT approval_domain_requ_uploaded_by_id_4c8a1389_fk_people_do FOREIGN KEY (uploaded_by_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: auth_group_permissions auth_group_permissio_permission_id_84c5c92e_fk_auth_perm; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_group_permissions
    ADD CONSTRAINT auth_group_permissio_permission_id_84c5c92e_fk_auth_perm FOREIGN KEY (permission_id) REFERENCES public.auth_permission(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: auth_group_permissions auth_group_permissions_group_id_b120cbf9_fk_auth_group_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_group_permissions
    ADD CONSTRAINT auth_group_permissions_group_id_b120cbf9_fk_auth_group_id FOREIGN KEY (group_id) REFERENCES public.auth_group(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: auth_permission auth_permission_content_type_id_2f476e4b_fk_django_co; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_permission
    ADD CONSTRAINT auth_permission_content_type_id_2f476e4b_fk_django_co FOREIGN KEY (content_type_id) REFERENCES public.django_content_type(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: auth_user_groups auth_user_groups_group_id_97559544_fk_auth_group_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_user_groups
    ADD CONSTRAINT auth_user_groups_group_id_97559544_fk_auth_group_id FOREIGN KEY (group_id) REFERENCES public.auth_group(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: auth_user_groups auth_user_groups_user_id_6a12ed8b_fk_auth_user_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_user_groups
    ADD CONSTRAINT auth_user_groups_user_id_6a12ed8b_fk_auth_user_id FOREIGN KEY (user_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: auth_user_user_permissions auth_user_user_permi_permission_id_1fbb5f2c_fk_auth_perm; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_user_user_permissions
    ADD CONSTRAINT auth_user_user_permi_permission_id_1fbb5f2c_fk_auth_perm FOREIGN KEY (permission_id) REFERENCES public.auth_permission(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: auth_user_user_permissions auth_user_user_permissions_user_id_a95ead1b_fk_auth_user_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_user_user_permissions
    ADD CONSTRAINT auth_user_user_permissions_user_id_a95ead1b_fk_auth_user_id FOREIGN KEY (user_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: dashboard_domain_notification dashboard_domain_not_recipient_id_24f2797c_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dashboard_domain_notification
    ADD CONSTRAINT dashboard_domain_not_recipient_id_24f2797c_fk_people_do FOREIGN KEY (recipient_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: django_admin_log django_admin_log_content_type_id_c4bce8eb_fk_django_co; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.django_admin_log
    ADD CONSTRAINT django_admin_log_content_type_id_c4bce8eb_fk_django_co FOREIGN KEY (content_type_id) REFERENCES public.django_content_type(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: django_admin_log django_admin_log_user_id_c564eba6_fk_auth_user_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.django_admin_log
    ADD CONSTRAINT django_admin_log_user_id_c564eba6_fk_auth_user_id FOREIGN KEY (user_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: documents_domain_document documents_domain_doc_archived_by_id_55690a7f_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_document
    ADD CONSTRAINT documents_domain_doc_archived_by_id_55690a7f_fk_auth_user FOREIGN KEY (archived_by_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: documents_domain_document_audience_employees documents_domain_doc_document_id_1c30c0ad_fk_documents; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_document_audience_employees
    ADD CONSTRAINT documents_domain_doc_document_id_1c30c0ad_fk_documents FOREIGN KEY (document_id) REFERENCES public.documents_domain_document(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: documents_domain_documentversion documents_domain_doc_document_id_7972b13f_fk_documents; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_documentversion
    ADD CONSTRAINT documents_domain_doc_document_id_7972b13f_fk_documents FOREIGN KEY (document_id) REFERENCES public.documents_domain_document(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: documents_domain_document_audience_teams documents_domain_doc_document_id_e56f4158_fk_documents; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_document_audience_teams
    ADD CONSTRAINT documents_domain_doc_document_id_e56f4158_fk_documents FOREIGN KEY (document_id) REFERENCES public.documents_domain_document(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: documents_domain_document_audience_employees documents_domain_doc_employee_id_008c9d6c_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_document_audience_employees
    ADD CONSTRAINT documents_domain_doc_employee_id_008c9d6c_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: documents_domain_document documents_domain_doc_folder_id_a6b4f34d_fk_documents; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_document
    ADD CONSTRAINT documents_domain_doc_folder_id_a6b4f34d_fk_documents FOREIGN KEY (folder_id) REFERENCES public.documents_domain_documentfolder(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: documents_domain_document documents_domain_doc_owner_id_5c509a41_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_document
    ADD CONSTRAINT documents_domain_doc_owner_id_5c509a41_fk_people_do FOREIGN KEY (owner_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: documents_domain_document_audience_teams documents_domain_doc_team_id_76962534_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_document_audience_teams
    ADD CONSTRAINT documents_domain_doc_team_id_76962534_fk_people_do FOREIGN KEY (team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: documents_domain_documentversion documents_domain_doc_uploaded_by_id_c36764e3_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_documentversion
    ADD CONSTRAINT documents_domain_doc_uploaded_by_id_c36764e3_fk_auth_user FOREIGN KEY (uploaded_by_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: documents_domain_documentfile documents_domain_doc_version_id_461d1051_fk_documents; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_domain_documentfile
    ADD CONSTRAINT documents_domain_doc_version_id_461d1051_fk_documents FOREIGN KEY (version_id) REFERENCES public.documents_domain_documentversion(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_comment feed_domain_comment_author_id_36962991_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_comment
    ADD CONSTRAINT feed_domain_comment_author_id_36962991_fk_people_do FOREIGN KEY (author_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_comment feed_domain_comment_deleted_by_id_a20715ba_fk_auth_user_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_comment
    ADD CONSTRAINT feed_domain_comment_deleted_by_id_a20715ba_fk_auth_user_id FOREIGN KEY (deleted_by_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_comment feed_domain_comment_parent_id_8a658387_fk_feed_doma; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_comment
    ADD CONSTRAINT feed_domain_comment_parent_id_8a658387_fk_feed_doma FOREIGN KEY (parent_id) REFERENCES public.feed_domain_comment(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_comment feed_domain_comment_post_id_27359319_fk_feed_domain_post_uuid; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_comment
    ADD CONSTRAINT feed_domain_comment_post_id_27359319_fk_feed_domain_post_uuid FOREIGN KEY (post_id) REFERENCES public.feed_domain_post(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_commentreaction feed_domain_commentr_actor_id_e264c221_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_commentreaction
    ADD CONSTRAINT feed_domain_commentr_actor_id_e264c221_fk_people_do FOREIGN KEY (actor_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_commentreaction feed_domain_commentr_comment_id_991d6ed4_fk_feed_doma; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_commentreaction
    ADD CONSTRAINT feed_domain_commentr_comment_id_991d6ed4_fk_feed_doma FOREIGN KEY (comment_id) REFERENCES public.feed_domain_comment(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_post_audience_employees feed_domain_post_aud_employee_id_680063ab_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_post_audience_employees
    ADD CONSTRAINT feed_domain_post_aud_employee_id_680063ab_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_post_audience_employees feed_domain_post_aud_post_id_409c6664_fk_feed_doma; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_post_audience_employees
    ADD CONSTRAINT feed_domain_post_aud_post_id_409c6664_fk_feed_doma FOREIGN KEY (post_id) REFERENCES public.feed_domain_post(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_post_audience_teams feed_domain_post_aud_post_id_53aa154a_fk_feed_doma; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_post_audience_teams
    ADD CONSTRAINT feed_domain_post_aud_post_id_53aa154a_fk_feed_doma FOREIGN KEY (post_id) REFERENCES public.feed_domain_post(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_post_audience_teams feed_domain_post_aud_team_id_5e46a21b_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_post_audience_teams
    ADD CONSTRAINT feed_domain_post_aud_team_id_5e46a21b_fk_people_do FOREIGN KEY (team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_post feed_domain_post_author_id_2cdf66bf_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_post
    ADD CONSTRAINT feed_domain_post_author_id_2cdf66bf_fk_people_do FOREIGN KEY (author_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_post feed_domain_post_deleted_by_id_b1e72fec_fk_auth_user_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_post
    ADD CONSTRAINT feed_domain_post_deleted_by_id_b1e72fec_fk_auth_user_id FOREIGN KEY (deleted_by_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_post feed_domain_post_pinned_by_id_caaf1074_fk_auth_user_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_post
    ADD CONSTRAINT feed_domain_post_pinned_by_id_caaf1074_fk_auth_user_id FOREIGN KEY (pinned_by_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_post feed_domain_post_shared_from_id_57db7d0a_fk_feed_doma; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_post
    ADD CONSTRAINT feed_domain_post_shared_from_id_57db7d0a_fk_feed_doma FOREIGN KEY (shared_from_id) REFERENCES public.feed_domain_post(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_postattachment feed_domain_postatta_post_id_38566fbc_fk_feed_doma; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_postattachment
    ADD CONSTRAINT feed_domain_postatta_post_id_38566fbc_fk_feed_doma FOREIGN KEY (post_id) REFERENCES public.feed_domain_post(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_postreaction feed_domain_postreac_actor_id_719e2f37_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_postreaction
    ADD CONSTRAINT feed_domain_postreac_actor_id_719e2f37_fk_people_do FOREIGN KEY (actor_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: feed_domain_postreaction feed_domain_postreac_post_id_cdc25516_fk_feed_doma; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feed_domain_postreaction
    ADD CONSTRAINT feed_domain_postreac_post_id_cdc25516_fk_feed_doma FOREIGN KEY (post_id) REFERENCES public.feed_domain_post(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: identity_domain_accountoperation identity_domain_acco_actor_id_40e09f89_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identity_domain_accountoperation
    ADD CONSTRAINT identity_domain_acco_actor_id_40e09f89_fk_auth_user FOREIGN KEY (actor_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: identity_domain_accountoperation identity_domain_acco_employee_id_d7f5a441_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identity_domain_accountoperation
    ADD CONSTRAINT identity_domain_acco_employee_id_d7f5a441_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: identity_domain_identitysession identity_domain_iden_user_id_406d5f90_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identity_domain_identitysession
    ADD CONSTRAINT identity_domain_iden_user_id_406d5f90_fk_auth_user FOREIGN KEY (user_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: identity_domain_identitylink identity_domain_identitylink_user_id_9d9e4f7f_fk_auth_user_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identity_domain_identitylink
    ADD CONSTRAINT identity_domain_identitylink_user_id_9d9e4f7f_fk_auth_user_id FOREIGN KEY (user_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: leave_domain_attendanceadjustment leave_domain_attenda_adjusted_by_id_a91ec32e_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_attendanceadjustment
    ADD CONSTRAINT leave_domain_attenda_adjusted_by_id_a91ec32e_fk_auth_user FOREIGN KEY (adjusted_by_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: leave_domain_attendancerecord leave_domain_attenda_batch_id_a914eae1_fk_leave_dom; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_attendancerecord
    ADD CONSTRAINT leave_domain_attenda_batch_id_a914eae1_fk_leave_dom FOREIGN KEY (batch_id) REFERENCES public.leave_domain_attendanceimport(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: leave_domain_attendancerecord leave_domain_attenda_employee_id_087263ea_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_attendancerecord
    ADD CONSTRAINT leave_domain_attenda_employee_id_087263ea_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: leave_domain_attendanceadjustment leave_domain_attenda_employee_id_410a3af6_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_attendanceadjustment
    ADD CONSTRAINT leave_domain_attenda_employee_id_410a3af6_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: leave_domain_attendanceemployeemapping leave_domain_attenda_employee_id_92a7bb41_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_attendanceemployeemapping
    ADD CONSTRAINT leave_domain_attenda_employee_id_92a7bb41_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: leave_domain_attendanceimport leave_domain_attenda_imported_by_id_f537b3c8_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_attendanceimport
    ADD CONSTRAINT leave_domain_attenda_imported_by_id_f537b3c8_fk_auth_user FOREIGN KEY (imported_by_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: leave_domain_leaverequest leave_domain_leavere_assigned_approver_id_899a409a_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_leaverequest
    ADD CONSTRAINT leave_domain_leavere_assigned_approver_id_899a409a_fk_people_do FOREIGN KEY (assigned_approver_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: leave_domain_leaverequest leave_domain_leavere_requester_id_efd07962_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_leaverequest
    ADD CONSTRAINT leave_domain_leavere_requester_id_efd07962_fk_people_do FOREIGN KEY (requester_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: leave_domain_leaverequest leave_domain_leavere_requester_team_id_1f8fd79d_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_leaverequest
    ADD CONSTRAINT leave_domain_leavere_requester_team_id_1f8fd79d_fk_people_do FOREIGN KEY (requester_team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: leave_domain_leaverequest leave_domain_leaverequest_reviewer_id_b7dc7947_fk_auth_user_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_leaverequest
    ADD CONSTRAINT leave_domain_leaverequest_reviewer_id_b7dc7947_fk_auth_user_id FOREIGN KEY (reviewer_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: leave_domain_teamattendancepublication leave_domain_teamatt_attendance_import_id_ab4790ee_fk_leave_dom; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_teamattendancepublication
    ADD CONSTRAINT leave_domain_teamatt_attendance_import_id_ab4790ee_fk_leave_dom FOREIGN KEY (attendance_import_id) REFERENCES public.leave_domain_attendanceimport(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: leave_domain_teamattendancepublication leave_domain_teamatt_board_id_a5255693_fk_leave_dom; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_teamattendancepublication
    ADD CONSTRAINT leave_domain_teamatt_board_id_a5255693_fk_leave_dom FOREIGN KEY (board_id) REFERENCES public.leave_domain_teamattendanceboard(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: leave_domain_teamattendancepublication leave_domain_teamatt_created_by_id_b8bf24c9_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_teamattendancepublication
    ADD CONSTRAINT leave_domain_teamatt_created_by_id_b8bf24c9_fk_auth_user FOREIGN KEY (created_by_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: leave_domain_teamattendanceboard leave_domain_teamatt_team_id_f3173918_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_domain_teamattendanceboard
    ADD CONSTRAINT leave_domain_teamatt_team_id_f3173918_fk_people_do FOREIGN KEY (team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_accounthandover people_domain_accoun_previous_employee_id_2de8522d_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_accounthandover
    ADD CONSTRAINT people_domain_accoun_previous_employee_id_2de8522d_fk_people_do FOREIGN KEY (previous_employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_accounthandover people_domain_accoun_successor_id_22f1b6d4_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_accounthandover
    ADD CONSTRAINT people_domain_accoun_successor_id_22f1b6d4_fk_people_do FOREIGN KEY (successor_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_accounthandover people_domain_accounthandover_actor_id_0c182418_fk_auth_user_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_accounthandover
    ADD CONSTRAINT people_domain_accounthandover_actor_id_0c182418_fk_auth_user_id FOREIGN KEY (actor_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_auditevent people_domain_auditevent_actor_id_dcf080ce_fk_auth_user_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_auditevent
    ADD CONSTRAINT people_domain_auditevent_actor_id_dcf080ce_fk_auth_user_id FOREIGN KEY (actor_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_crmaccessgrant people_domain_crmacc_employee_id_a784bbfd_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_crmaccessgrant
    ADD CONSTRAINT people_domain_crmacc_employee_id_a784bbfd_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_employmenttransition people_domain_employ_actor_id_dbc20b2f_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_employmenttransition
    ADD CONSTRAINT people_domain_employ_actor_id_dbc20b2f_fk_auth_user FOREIGN KEY (actor_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_employee people_domain_employ_department_id_7445945e_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_employee
    ADD CONSTRAINT people_domain_employ_department_id_7445945e_fk_people_do FOREIGN KEY (department_id) REFERENCES public.people_domain_department(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_employeeaccountstate people_domain_employ_employee_id_e80feab1_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_employeeaccountstate
    ADD CONSTRAINT people_domain_employ_employee_id_e80feab1_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_employmenttransition people_domain_employ_employee_id_fa38a836_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_employmenttransition
    ADD CONSTRAINT people_domain_employ_employee_id_fa38a836_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_employee people_domain_employ_identity_user_id_9aab165c_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_employee
    ADD CONSTRAINT people_domain_employ_identity_user_id_9aab165c_fk_auth_user FOREIGN KEY (identity_user_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_employee people_domain_employ_team_id_efa4e6e0_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_employee
    ADD CONSTRAINT people_domain_employ_team_id_efa4e6e0_fk_people_do FOREIGN KEY (team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_team people_domain_team_department_id_02d74089_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_team
    ADD CONSTRAINT people_domain_team_department_id_02d74089_fk_people_do FOREIGN KEY (department_id) REFERENCES public.people_domain_department(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_teamleadership people_domain_teamle_leader_id_a258f919_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_teamleadership
    ADD CONSTRAINT people_domain_teamle_leader_id_a258f919_fk_people_do FOREIGN KEY (leader_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_teamleadership people_domain_teamle_team_id_f405998f_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_teamleadership
    ADD CONSTRAINT people_domain_teamle_team_id_f405998f_fk_people_do FOREIGN KEY (team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_teammembershiphistory people_domain_teamme_actor_id_47d1cc9a_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_teammembershiphistory
    ADD CONSTRAINT people_domain_teamme_actor_id_47d1cc9a_fk_auth_user FOREIGN KEY (actor_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_teammembershiphistory people_domain_teamme_employee_id_3bf6ddbb_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_teammembershiphistory
    ADD CONSTRAINT people_domain_teamme_employee_id_3bf6ddbb_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_teammembershiphistory people_domain_teamme_from_team_id_2dafde82_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_teammembershiphistory
    ADD CONSTRAINT people_domain_teamme_from_team_id_2dafde82_fk_people_do FOREIGN KEY (from_team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: people_domain_teammembershiphistory people_domain_teamme_to_team_id_61ee0cc0_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people_domain_teammembershiphistory
    ADD CONSTRAINT people_domain_teamme_to_team_id_61ee0cc0_fk_people_do FOREIGN KEY (to_team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: performance_domain_monthlymilestone performance_domain_m_approver_id_173dfe28_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_domain_monthlymilestone
    ADD CONSTRAINT performance_domain_m_approver_id_173dfe28_fk_people_do FOREIGN KEY (approver_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: performance_domain_monthlymilestone performance_domain_m_employee_id_3ac575e7_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_domain_monthlymilestone
    ADD CONSTRAINT performance_domain_m_employee_id_3ac575e7_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: performance_domain_monthlymilestone performance_domain_m_team_id_5b089b74_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_domain_monthlymilestone
    ADD CONSTRAINT performance_domain_m_team_id_5b089b74_fk_people_do FOREIGN KEY (team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: performance_domain_performancereviewrevision performance_domain_p_actor_id_ee58f7e0_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_domain_performancereviewrevision
    ADD CONSTRAINT performance_domain_p_actor_id_ee58f7e0_fk_auth_user FOREIGN KEY (actor_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: performance_domain_performancereview performance_domain_p_employee_id_74ea822f_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_domain_performancereview
    ADD CONSTRAINT performance_domain_p_employee_id_74ea822f_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: performance_domain_performancereview performance_domain_p_leader_id_475d1130_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_domain_performancereview
    ADD CONSTRAINT performance_domain_p_leader_id_475d1130_fk_people_do FOREIGN KEY (leader_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: performance_domain_performancereviewrevision performance_domain_p_review_id_95b7e1c1_fk_performan; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_domain_performancereviewrevision
    ADD CONSTRAINT performance_domain_p_review_id_95b7e1c1_fk_performan FOREIGN KEY (review_id) REFERENCES public.performance_domain_performancereview(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: performance_domain_performancekpi performance_domain_p_review_id_c9f44960_fk_performan; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_domain_performancekpi
    ADD CONSTRAINT performance_domain_p_review_id_c9f44960_fk_performan FOREIGN KEY (review_id) REFERENCES public.performance_domain_performancereview(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: performance_domain_performancereview performance_domain_p_team_id_56e78fba_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_domain_performancereview
    ADD CONSTRAINT performance_domain_p_team_id_56e78fba_fk_people_do FOREIGN KEY (team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: preferences_domain_notificationpreference preferences_domain_n_employee_id_b6576faf_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.preferences_domain_notificationpreference
    ADD CONSTRAINT preferences_domain_n_employee_id_b6576faf_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: recruitment_domain_applicationtransition recruitment_domain_a_actor_id_1a7ad4c2_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_applicationtransition
    ADD CONSTRAINT recruitment_domain_a_actor_id_1a7ad4c2_fk_auth_user FOREIGN KEY (actor_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: recruitment_domain_applicationtransition recruitment_domain_a_application_id_d8f68330_fk_recruitme; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_applicationtransition
    ADD CONSTRAINT recruitment_domain_a_application_id_d8f68330_fk_recruitme FOREIGN KEY (application_id) REFERENCES public.recruitment_domain_application(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: recruitment_domain_application recruitment_domain_a_candidate_id_4bdb82f4_fk_recruitme; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_application
    ADD CONSTRAINT recruitment_domain_a_candidate_id_4bdb82f4_fk_recruitme FOREIGN KEY (candidate_id) REFERENCES public.recruitment_domain_candidate(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: recruitment_domain_application recruitment_domain_a_converted_employee_i_b9ee6b03_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_application
    ADD CONSTRAINT recruitment_domain_a_converted_employee_i_b9ee6b03_fk_people_do FOREIGN KEY (converted_employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: recruitment_domain_application recruitment_domain_a_created_by_id_8541a59d_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_application
    ADD CONSTRAINT recruitment_domain_a_created_by_id_8541a59d_fk_auth_user FOREIGN KEY (created_by_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: recruitment_domain_application recruitment_domain_a_opening_id_7c849f97_fk_recruitme; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_application
    ADD CONSTRAINT recruitment_domain_a_opening_id_7c849f97_fk_recruitme FOREIGN KEY (opening_id) REFERENCES public.recruitment_domain_jobopening(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: recruitment_domain_candidateattachment recruitment_domain_c_application_id_f703bb1b_fk_recruitme; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_candidateattachment
    ADD CONSTRAINT recruitment_domain_c_application_id_f703bb1b_fk_recruitme FOREIGN KEY (application_id) REFERENCES public.recruitment_domain_application(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: recruitment_domain_candidateattachment recruitment_domain_c_uploaded_by_id_8769591b_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_candidateattachment
    ADD CONSTRAINT recruitment_domain_c_uploaded_by_id_8769591b_fk_auth_user FOREIGN KEY (uploaded_by_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: recruitment_domain_hiringrequest recruitment_domain_h_jd_document_id_c5112388_fk_documents; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_hiringrequest
    ADD CONSTRAINT recruitment_domain_h_jd_document_id_c5112388_fk_documents FOREIGN KEY (jd_document_id) REFERENCES public.documents_domain_document(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: recruitment_domain_hiringrequest recruitment_domain_h_requester_id_ad784da0_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_hiringrequest
    ADD CONSTRAINT recruitment_domain_h_requester_id_ad784da0_fk_people_do FOREIGN KEY (requester_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: recruitment_domain_hiringrequest recruitment_domain_h_reviewer_id_5201d5c2_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_hiringrequest
    ADD CONSTRAINT recruitment_domain_h_reviewer_id_5201d5c2_fk_auth_user FOREIGN KEY (reviewer_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: recruitment_domain_hiringrequest recruitment_domain_h_team_id_28fba02c_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_hiringrequest
    ADD CONSTRAINT recruitment_domain_h_team_id_28fba02c_fk_people_do FOREIGN KEY (team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: recruitment_domain_jobopening recruitment_domain_j_hiring_request_id_0699815d_fk_recruitme; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_jobopening
    ADD CONSTRAINT recruitment_domain_j_hiring_request_id_0699815d_fk_recruitme FOREIGN KEY (hiring_request_id) REFERENCES public.recruitment_domain_hiringrequest(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: recruitment_domain_jobopening recruitment_domain_j_team_id_82ffe35c_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_jobopening
    ADD CONSTRAINT recruitment_domain_j_team_id_82ffe35c_fk_people_do FOREIGN KEY (team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: recruitment_domain_recruitmentjdcontent recruitment_domain_r_document_id_1195e67d_fk_documents; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recruitment_domain_recruitmentjdcontent
    ADD CONSTRAINT recruitment_domain_r_document_id_1195e67d_fk_documents FOREIGN KEY (document_id) REFERENCES public.documents_domain_document(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: rewards_domain_recognition_recipients rewards_domain_recog_employee_id_272bf6c7_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_recognition_recipients
    ADD CONSTRAINT rewards_domain_recog_employee_id_272bf6c7_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: rewards_domain_recognition rewards_domain_recog_moderated_by_id_200ff610_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_recognition
    ADD CONSTRAINT rewards_domain_recog_moderated_by_id_200ff610_fk_auth_user FOREIGN KEY (moderated_by_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: rewards_domain_recognition_recipients rewards_domain_recog_recognition_id_dfb92fdb_fk_rewards_d; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_recognition_recipients
    ADD CONSTRAINT rewards_domain_recog_recognition_id_dfb92fdb_fk_rewards_d FOREIGN KEY (recognition_id) REFERENCES public.rewards_domain_recognition(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: rewards_domain_recognition rewards_domain_recog_sender_id_d228bbb1_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_recognition
    ADD CONSTRAINT rewards_domain_recog_sender_id_d228bbb1_fk_people_do FOREIGN KEY (sender_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: rewards_domain_rewardredemption rewards_domain_rewar_employee_id_426462cf_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_rewardredemption
    ADD CONSTRAINT rewards_domain_rewar_employee_id_426462cf_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: rewards_domain_rewardredemption rewards_domain_rewar_gift_id_a7ab6b1c_fk_rewards_d; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_rewardredemption
    ADD CONSTRAINT rewards_domain_rewar_gift_id_a7ab6b1c_fk_rewards_d FOREIGN KEY (gift_id) REFERENCES public.rewards_domain_rewardgift(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: rewards_domain_rewardredemption rewards_domain_rewar_processed_by_id_c572c42e_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_rewardredemption
    ADD CONSTRAINT rewards_domain_rewar_processed_by_id_c572c42e_fk_auth_user FOREIGN KEY (processed_by_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: rewards_domain_starledgerentry rewards_domain_starl_actor_id_0444533f_fk_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_starledgerentry
    ADD CONSTRAINT rewards_domain_starl_actor_id_0444533f_fk_auth_user FOREIGN KEY (actor_id) REFERENCES public.auth_user(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: rewards_domain_starledgerentry rewards_domain_starl_allowance_id_91e68b05_fk_rewards_d; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_starledgerentry
    ADD CONSTRAINT rewards_domain_starl_allowance_id_91e68b05_fk_rewards_d FOREIGN KEY (allowance_id) REFERENCES public.rewards_domain_teamstarallowance(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: rewards_domain_starledgerentry rewards_domain_starl_employee_id_1e9329d2_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_starledgerentry
    ADD CONSTRAINT rewards_domain_starl_employee_id_1e9329d2_fk_people_do FOREIGN KEY (employee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: rewards_domain_teamstarallowance rewards_domain_teams_team_id_cc433152_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewards_domain_teamstarallowance
    ADD CONSTRAINT rewards_domain_teams_team_id_cc433152_fk_people_do FOREIGN KEY (team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: task_domain_goal task_domain_goal_created_by_id_a85416b4_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_goal
    ADD CONSTRAINT task_domain_goal_created_by_id_a85416b4_fk_people_do FOREIGN KEY (created_by_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: task_domain_goal task_domain_goal_team_id_2c8ee519_fk_people_domain_team_uuid; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_goal
    ADD CONSTRAINT task_domain_goal_team_id_2c8ee519_fk_people_domain_team_uuid FOREIGN KEY (team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: task_domain_recurrence task_domain_recurren_assignee_id_a0cf22d8_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_recurrence
    ADD CONSTRAINT task_domain_recurren_assignee_id_a0cf22d8_fk_people_do FOREIGN KEY (assignee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: task_domain_recurrence task_domain_recurren_creator_id_df574b4c_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_recurrence
    ADD CONSTRAINT task_domain_recurren_creator_id_df574b4c_fk_people_do FOREIGN KEY (creator_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: task_domain_recurrence task_domain_recurren_goal_id_41becc1e_fk_task_doma; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_recurrence
    ADD CONSTRAINT task_domain_recurren_goal_id_41becc1e_fk_task_doma FOREIGN KEY (goal_id) REFERENCES public.task_domain_goal(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: task_domain_recurrence task_domain_recurren_team_id_565996c7_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_recurrence
    ADD CONSTRAINT task_domain_recurren_team_id_565996c7_fk_people_do FOREIGN KEY (team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: task_domain_task task_domain_task_accepted_by_id_5dd087cb_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_task
    ADD CONSTRAINT task_domain_task_accepted_by_id_5dd087cb_fk_people_do FOREIGN KEY (accepted_by_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: task_domain_task task_domain_task_assignee_id_7b9b66b8_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_task
    ADD CONSTRAINT task_domain_task_assignee_id_7b9b66b8_fk_people_do FOREIGN KEY (assignee_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: task_domain_task task_domain_task_creator_id_0123a690_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_task
    ADD CONSTRAINT task_domain_task_creator_id_0123a690_fk_people_do FOREIGN KEY (creator_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: task_domain_task task_domain_task_goal_id_24f37e6d_fk_task_domain_goal_uuid; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_task
    ADD CONSTRAINT task_domain_task_goal_id_24f37e6d_fk_task_domain_goal_uuid FOREIGN KEY (goal_id) REFERENCES public.task_domain_goal(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: task_domain_task task_domain_task_recurrence_id_0e50e9d6_fk_task_doma; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_task
    ADD CONSTRAINT task_domain_task_recurrence_id_0e50e9d6_fk_task_doma FOREIGN KEY (recurrence_id) REFERENCES public.task_domain_recurrence(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: task_domain_task task_domain_task_team_id_41126636_fk_people_domain_team_uuid; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_task
    ADD CONSTRAINT task_domain_task_team_id_41126636_fk_people_domain_team_uuid FOREIGN KEY (team_id) REFERENCES public.people_domain_team(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: task_domain_taskattachment task_domain_taskatta_task_id_a5aa53af_fk_task_doma; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_taskattachment
    ADD CONSTRAINT task_domain_taskatta_task_id_a5aa53af_fk_task_doma FOREIGN KEY (task_id) REFERENCES public.task_domain_task(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: task_domain_taskattachment task_domain_taskatta_uploaded_by_id_7dee8ba2_fk_people_do; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_domain_taskattachment
    ADD CONSTRAINT task_domain_taskatta_uploaded_by_id_7dee8ba2_fk_people_do FOREIGN KEY (uploaded_by_id) REFERENCES public.people_domain_employee(uuid) DEFERRABLE INITIALLY DEFERRED;


--
-- PostgreSQL database dump complete
--
