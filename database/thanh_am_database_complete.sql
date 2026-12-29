-- Thanh Am | PostgreSQL 18 | Complete clean-install schema (versions 1-20)
-- Run as a PostgreSQL administrator against a NEW, empty database:
--   psql -X -v ON_ERROR_STOP=1 -d thanh_am -f database/thanh_am_database_complete.sql
-- Then run app.bootstrap provision using the target migration DSN and APP_DB_PASSWORD.
-- Use app.bootstrap admin to create the first account. No account data or passwords are included.
-- Existing databases should use the application's versioned migrations instead.

BEGIN;
SET LOCAL search_path TO public;
CREATE TABLE schema_migration (
    version INTEGER PRIMARY KEY,
    applied_at TIMESTAMPTZ DEFAULT now()
);

-- Version 1: stt_full_database_v2.sql
-- =============================================================================
-- HE THONG CHUYEN GIONG NOI TIENG VIET -> VAN BAN, PHU DE, BIEN BAN
-- Database: PostgreSQL 14+ (UUIDv7 neu PostgreSQL 18+)
-- Chuan ap dung:
--   * ANSI/SPARC 3-Level (External: view/role | Conceptual: bang 3NF | Internal: index/storage)
--   * Keys & Integrity Rules (Entity, Referential, Domain, User-defined)
--   * Naming & Data Types (snake_case, so it, pk_/fk_/uq_/ck_/ix_, TIMESTAMPTZ, DOMAIN)
-- Thu tu: 0 Extension -> 1 Domain -> 2 Ref -> 3 Core -> 4 Trigger -> 5 Index -> 6 View -> 7 Role/RLS
-- =============================================================================


-- =============================================================================
-- 0. EXTENSIONS
-- =============================================================================
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE SCHEMA IF NOT EXISTS ref;
COMMENT ON SCHEMA ref IS 'Bang tra cuu (lookup tables) - domain integrity';

-- =============================================================================
-- 1. DOMAIN (Domain Integrity)
-- =============================================================================
CREATE DOMAIN dom_percent   AS SMALLINT     CHECK (VALUE BETWEEN 0 AND 100);
CREATE DOMAIN dom_ms        AS INTEGER      CHECK (VALUE >= 0);
CREATE DOMAIN dom_score     AS NUMERIC(5,4) CHECK (VALUE BETWEEN 0 AND 1);
CREATE DOMAIN dom_color_hex AS CHAR(7)      CHECK (VALUE ~ '^#[0-9A-Fa-f]{6}$');
CREATE DOMAIN dom_sha256    AS CHAR(64)     CHECK (VALUE ~ '^[0-9a-f]{64}$');
CREATE DOMAIN dom_lang_code AS VARCHAR(10)  CHECK (VALUE ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$');

-- =============================================================================
-- 2. REFERENCE TABLES
-- =============================================================================
CREATE TABLE ref.user_role (
  user_role_code VARCHAR(20)  CONSTRAINT pk_user_role PRIMARY KEY,
  description    VARCHAR(200) NOT NULL
);
CREATE TABLE ref.project_status (
  project_status_code VARCHAR(20)  CONSTRAINT pk_project_status PRIMARY KEY,
  description         VARCHAR(200) NOT NULL
);
CREATE TABLE ref.media_kind (
  media_kind_code VARCHAR(30)  CONSTRAINT pk_media_kind PRIMARY KEY,
  description     VARCHAR(200) NOT NULL
);
CREATE TABLE ref.job_status (
  job_status_code VARCHAR(20)  CONSTRAINT pk_job_status PRIMARY KEY,
  description     VARCHAR(200) NOT NULL
);
CREATE TABLE ref.stage_status (
  stage_status_code VARCHAR(20)  CONSTRAINT pk_stage_status PRIMARY KEY,
  description       VARCHAR(200) NOT NULL
);
CREATE TABLE ref.job_stage_type (
  job_stage_type_code VARCHAR(30)  CONSTRAINT pk_job_stage_type PRIMARY KEY,
  stage_order         SMALLINT     NOT NULL CONSTRAINT uq_job_stage_type_order UNIQUE,
  progress_weight     dom_percent  NOT NULL,
  description         VARCHAR(200) NOT NULL
);
CREATE TABLE ref.transcript_source (
  transcript_source_code VARCHAR(20)  CONSTRAINT pk_transcript_source PRIMARY KEY,
  description            VARCHAR(200) NOT NULL
);
CREATE TABLE ref.export_kind (
  export_kind_code VARCHAR(30)  CONSTRAINT pk_export_kind PRIMARY KEY,
  description      VARCHAR(200) NOT NULL
);
CREATE TABLE ref.action_item_status (
  action_item_status_code VARCHAR(20)  CONSTRAINT pk_action_item_status PRIMARY KEY,
  description             VARCHAR(200) NOT NULL
);

INSERT INTO ref.user_role VALUES
  ('ADMIN','Quan tri to chuc'),('MEMBER','Thanh vien'),('VIEWER','Chi xem');
INSERT INTO ref.project_status VALUES
  ('DRAFT','Nhap'),('PROCESSING','Dang xu ly'),('READY','San sang'),('FAILED','Loi');
INSERT INTO ref.media_kind VALUES
  ('ORIGINAL_VIDEO','Video goc'),('AUDIO_WAV','Audio mono 16kHz'),('BURNED_VIDEO','Video gan phu de');
INSERT INTO ref.job_status VALUES
  ('QUEUED','Cho xu ly'),('RUNNING','Dang chay'),('SUCCEEDED','Thanh cong'),
  ('FAILED','Loi'),('CANCELED','Da huy');
INSERT INTO ref.stage_status VALUES
  ('PENDING','Cho'),('RUNNING','Dang chay'),('SUCCEEDED','Xong'),('FAILED','Loi'),('SKIPPED','Bo qua');
INSERT INTO ref.job_stage_type VALUES
  ('EXTRACT_AUDIO',1, 5,'Tach audio bang FFmpeg'),
  ('VAD',          2, 5,'Phat hien giong noi'),
  ('ASR',          3,45,'Nhan dang giong noi'),
  ('ALIGN',        4,10,'Can chinh timestamp muc tu'),
  ('DIARIZE',      5,15,'Phan tach nguoi noi'),
  ('POSTPROCESS',  6, 5,'Hau xu ly, dau cau, glossary'),
  ('MINUTES',      7,15,'Sinh bien ban bang LLM');
INSERT INTO ref.transcript_source VALUES
  ('ASR','Do model sinh'),('EDITED','Nguoi dung chinh sua');
INSERT INTO ref.export_kind VALUES
  ('SRT','Phu de SRT'),('VTT','Phu de WebVTT'),('DOCX','Bien ban Word'),
  ('PDF','Bien ban PDF'),('BURNED_VIDEO','Video gan phu de');
INSERT INTO ref.action_item_status VALUES
  ('OPEN','Mo'),('IN_PROGRESS','Dang lam'),('DONE','Hoan thanh'),('CANCELED','Huy');

-- =============================================================================
-- 3. CORE TABLES (Conceptual level - 3NF)
-- =============================================================================

-- 3.1 To chuc & nguoi dung ----------------------------------------------------
CREATE TABLE organization (
  organization_id   UUID         CONSTRAINT pk_organization PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_name VARCHAR(200) NOT NULL,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT uq_organization_name UNIQUE (organization_name)
);

CREATE TABLE app_user (
  user_id         UUID         CONSTRAINT pk_app_user PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID         NOT NULL,
  email           CITEXT       NOT NULL,
  password_hash   VARCHAR(255) NOT NULL,
  full_name       VARCHAR(200),
  user_role_code  VARCHAR(20)  NOT NULL DEFAULT 'MEMBER',
  is_active       BOOLEAN      NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT uq_app_user_email UNIQUE (email),
  CONSTRAINT fk_app_user_organization FOREIGN KEY (organization_id)
    REFERENCES organization (organization_id) ON DELETE RESTRICT,
  CONSTRAINT fk_app_user_role FOREIGN KEY (user_role_code)
    REFERENCES ref.user_role (user_role_code) ON UPDATE CASCADE
);

-- 3.2 Du an & media -----------------------------------------------------------
CREATE TABLE project (
  project_id          UUID          CONSTRAINT pk_project PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     UUID          NOT NULL,
  owner_user_id       UUID          NOT NULL,
  project_title       VARCHAR(300)  NOT NULL,
  project_description TEXT,
  language_code       dom_lang_code NOT NULL DEFAULT 'vi',
  project_status_code VARCHAR(20)   NOT NULL DEFAULT 'DRAFT',
  created_at          TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ   NOT NULL DEFAULT now(),
  deleted_at          TIMESTAMPTZ,
  CONSTRAINT fk_project_organization FOREIGN KEY (organization_id)
    REFERENCES organization (organization_id) ON DELETE RESTRICT,
  CONSTRAINT fk_project_owner_user FOREIGN KEY (owner_user_id)
    REFERENCES app_user (user_id) ON DELETE RESTRICT,
  CONSTRAINT fk_project_status FOREIGN KEY (project_status_code)
    REFERENCES ref.project_status (project_status_code),
  CONSTRAINT ck_project_deleted_after_created CHECK (deleted_at IS NULL OR deleted_at >= created_at)
);

CREATE TABLE media_file (
  media_file_id      UUID          CONSTRAINT pk_media_file PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id         UUID          NOT NULL,
  media_kind_code    VARCHAR(30)   NOT NULL,
  storage_key        VARCHAR(1024) NOT NULL,
  mime_type          VARCHAR(100),
  file_size_bytes    BIGINT        CHECK (file_size_bytes >= 0),
  duration_ms        dom_ms,
  checksum_sha256    dom_sha256,
  technical_metadata JSONB,   -- codec, fps, sample rate (khong dung de join/loc nghiep vu)
  created_at         TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CONSTRAINT uq_media_file_storage_key UNIQUE (storage_key),
  CONSTRAINT uq_media_file_project_media UNIQUE (project_id, media_file_id),
  CONSTRAINT fk_media_file_project FOREIGN KEY (project_id)
    REFERENCES project (project_id) ON DELETE CASCADE,
  CONSTRAINT fk_media_file_kind FOREIGN KEY (media_kind_code)
    REFERENCES ref.media_kind (media_kind_code)
);

-- 3.3 Tu dien thuat ngu (1NF: tach alias) -----------------------------------
CREATE TABLE glossary (
  glossary_id     UUID         CONSTRAINT pk_glossary PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID         NOT NULL,
  glossary_name   VARCHAR(200) NOT NULL,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT uq_glossary_org_name UNIQUE (organization_id, glossary_name),
  CONSTRAINT fk_glossary_organization FOREIGN KEY (organization_id)
    REFERENCES organization (organization_id) ON DELETE CASCADE
);

CREATE TABLE glossary_term (
  glossary_term_id UUID         CONSTRAINT pk_glossary_term PRIMARY KEY DEFAULT gen_random_uuid(),
  glossary_id      UUID         NOT NULL,
  term_text        VARCHAR(300) NOT NULL,
  CONSTRAINT uq_glossary_term UNIQUE (glossary_id, term_text),
  CONSTRAINT fk_glossary_term_glossary FOREIGN KEY (glossary_id)
    REFERENCES glossary (glossary_id) ON DELETE CASCADE
);

CREATE TABLE glossary_term_alias (
  glossary_term_alias_id UUID         CONSTRAINT pk_glossary_term_alias PRIMARY KEY DEFAULT gen_random_uuid(),
  glossary_term_id       UUID         NOT NULL,
  alias_text             VARCHAR(300) NOT NULL,
  CONSTRAINT uq_glossary_term_alias UNIQUE (glossary_term_id, alias_text),
  CONSTRAINT fk_glossary_term_alias_term FOREIGN KEY (glossary_term_id)
    REFERENCES glossary_term (glossary_term_id) ON DELETE CASCADE
);

-- 3.4 Job xu ly ---------------------------------------------------------------
CREATE TABLE processing_job (
  job_id                 UUID         CONSTRAINT pk_processing_job PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id             UUID         NOT NULL,
  media_file_id          UUID         NOT NULL,
  requested_by_user_id   UUID         NOT NULL,
  glossary_id            UUID,
  asr_model_name         VARCHAR(100) NOT NULL,
  expected_speaker_count SMALLINT     CHECK (expected_speaker_count BETWEEN 1 AND 50),
  is_minutes_requested   BOOLEAN      NOT NULL DEFAULT true,
  job_status_code        VARCHAR(20)  NOT NULL DEFAULT 'QUEUED',
  progress_percent       dom_percent  NOT NULL DEFAULT 0,  -- denormalization co kiem soat (trigger cap nhat)
  error_message          TEXT,
  worker_task_id         VARCHAR(100),
  created_at             TIMESTAMPTZ  NOT NULL DEFAULT now(),
  started_at             TIMESTAMPTZ,
  finished_at            TIMESTAMPTZ,
  CONSTRAINT uq_processing_job_project_job UNIQUE (project_id, job_id),
  CONSTRAINT fk_processing_job_project_media FOREIGN KEY (project_id, media_file_id)
    REFERENCES media_file (project_id, media_file_id),
  CONSTRAINT fk_processing_job_requested_by FOREIGN KEY (requested_by_user_id)
    REFERENCES app_user (user_id),
  CONSTRAINT fk_processing_job_glossary FOREIGN KEY (glossary_id)
    REFERENCES glossary (glossary_id) ON DELETE SET NULL,
  CONSTRAINT fk_processing_job_status FOREIGN KEY (job_status_code)
    REFERENCES ref.job_status (job_status_code),
  CONSTRAINT ck_processing_job_time
    CHECK (finished_at IS NULL OR started_at IS NULL OR finished_at >= started_at)
);

CREATE TABLE job_stage (
  job_stage_id        UUID          CONSTRAINT pk_job_stage PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id              UUID          NOT NULL,
  job_stage_type_code VARCHAR(30)   NOT NULL,
  stage_status_code   VARCHAR(20)   NOT NULL DEFAULT 'PENDING',
  attempt_count       SMALLINT      NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  output_storage_key  VARCHAR(1024),   -- checkpoint tren S3
  error_message       TEXT,
  started_at          TIMESTAMPTZ,
  finished_at         TIMESTAMPTZ,
  CONSTRAINT uq_job_stage_job_type UNIQUE (job_id, job_stage_type_code),
  CONSTRAINT fk_job_stage_job FOREIGN KEY (job_id)
    REFERENCES processing_job (job_id) ON DELETE CASCADE,
  CONSTRAINT fk_job_stage_type FOREIGN KEY (job_stage_type_code)
    REFERENCES ref.job_stage_type (job_stage_type_code),
  CONSTRAINT fk_job_stage_status FOREIGN KEY (stage_status_code)
    REFERENCES ref.stage_status (stage_status_code)
);

-- 3.5 Nguoi noi, transcript, segment, word -----------------------------------
CREATE TABLE speaker (
  speaker_id    UUID          CONSTRAINT pk_speaker PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    UUID          NOT NULL,
  speaker_label VARCHAR(50)   NOT NULL,     -- SPEAKER_00 do model sinh
  display_name  VARCHAR(200),
  color_hex     dom_color_hex,
  CONSTRAINT uq_speaker_project_label UNIQUE (project_id, speaker_label),
  CONSTRAINT uq_speaker_project_speaker UNIQUE (project_id, speaker_id),
  CONSTRAINT fk_speaker_project FOREIGN KEY (project_id)
    REFERENCES project (project_id) ON DELETE CASCADE
);

CREATE TABLE transcript (
  transcript_id          UUID         CONSTRAINT pk_transcript PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id             UUID         NOT NULL,
  job_id                 UUID,
  version_no             INTEGER      NOT NULL CHECK (version_no >= 1),
  transcript_source_code VARCHAR(20)  NOT NULL,
  asr_model_name         VARCHAR(100),
  is_current             BOOLEAN      NOT NULL DEFAULT true,
  created_by_user_id     UUID,
  created_at             TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT uq_transcript_project_version UNIQUE (project_id, version_no),
  CONSTRAINT fk_transcript_project FOREIGN KEY (project_id)
    REFERENCES project (project_id) ON DELETE CASCADE,
  CONSTRAINT fk_transcript_job FOREIGN KEY (job_id)
    REFERENCES processing_job (job_id) ON DELETE SET NULL,
  CONSTRAINT fk_transcript_source FOREIGN KEY (transcript_source_code)
    REFERENCES ref.transcript_source (transcript_source_code),
  CONSTRAINT fk_transcript_created_by FOREIGN KEY (created_by_user_id)
    REFERENCES app_user (user_id) ON DELETE SET NULL
);
-- Business rule: toi da 1 transcript hien hanh / project
CREATE UNIQUE INDEX uq_transcript_current_per_project
  ON transcript (project_id) WHERE is_current;

CREATE TABLE transcript_segment (
  segment_id       UUID        CONSTRAINT pk_transcript_segment PRIMARY KEY DEFAULT gen_random_uuid(),
  transcript_id    UUID        NOT NULL,
  segment_no       INTEGER     NOT NULL CHECK (segment_no >= 1),
  speaker_id       UUID,
  start_ms         dom_ms      NOT NULL,
  end_ms           dom_ms      NOT NULL,
  segment_text     TEXT        NOT NULL,
  confidence_score dom_score,
  is_edited        BOOLEAN     NOT NULL DEFAULT false,
  search_vector    TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', segment_text)) STORED,
  CONSTRAINT uq_transcript_segment_no UNIQUE (transcript_id, segment_no),
  CONSTRAINT ck_transcript_segment_time CHECK (end_ms > start_ms),
  CONSTRAINT fk_transcript_segment_transcript FOREIGN KEY (transcript_id)
    REFERENCES transcript (transcript_id) ON DELETE CASCADE,
  CONSTRAINT fk_transcript_segment_speaker FOREIGN KEY (speaker_id)
    REFERENCES speaker (speaker_id) ON DELETE SET NULL
) WITH (fillfactor = 85);   -- hay sua -> uu tien HOT update

CREATE TABLE transcript_word (
  word_id          BIGINT GENERATED ALWAYS AS IDENTITY,
  segment_id       UUID         NOT NULL,
  word_no          INTEGER      NOT NULL CHECK (word_no >= 1),
  word_text        VARCHAR(100) NOT NULL,
  start_ms         dom_ms       NOT NULL,
  end_ms           dom_ms       NOT NULL,
  confidence_score dom_score,
  CONSTRAINT pk_transcript_word PRIMARY KEY (segment_id, word_no),
  CONSTRAINT uq_transcript_word_id UNIQUE (word_id),
  CONSTRAINT ck_transcript_word_time CHECK (end_ms >= start_ms),
  CONSTRAINT fk_transcript_word_segment FOREIGN KEY (segment_id)
    REFERENCES transcript_segment (segment_id) ON DELETE CASCADE
);

-- 3.6 Bien ban ---------------------------------------------------------------
CREATE TABLE minutes (
  minutes_id         UUID         CONSTRAINT pk_minutes PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id         UUID         NOT NULL,
  transcript_id      UUID         NOT NULL,
  version_no         INTEGER      NOT NULL CHECK (version_no >= 1),
  meeting_title      VARCHAR(300),
  meeting_date       DATE,
  summary_text       TEXT,
  llm_model_name     VARCHAR(100),
  prompt_version     VARCHAR(50),
  input_token_count  INTEGER      CHECK (input_token_count >= 0),
  output_token_count INTEGER      CHECK (output_token_count >= 0),
  created_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT uq_minutes_project_version UNIQUE (project_id, version_no),
  CONSTRAINT fk_minutes_project FOREIGN KEY (project_id)
    REFERENCES project (project_id) ON DELETE CASCADE,
  CONSTRAINT fk_minutes_transcript FOREIGN KEY (transcript_id)
    REFERENCES transcript (transcript_id) ON DELETE RESTRICT
);

CREATE TABLE minutes_topic (
  minutes_topic_id UUID         CONSTRAINT pk_minutes_topic PRIMARY KEY DEFAULT gen_random_uuid(),
  minutes_id       UUID         NOT NULL,
  topic_no         SMALLINT     NOT NULL CHECK (topic_no >= 1),
  topic_title      VARCHAR(300) NOT NULL,
  topic_summary    TEXT,
  source_start_ms  dom_ms,
  CONSTRAINT uq_minutes_topic_no UNIQUE (minutes_id, topic_no),
  CONSTRAINT fk_minutes_topic_minutes FOREIGN KEY (minutes_id)
    REFERENCES minutes (minutes_id) ON DELETE CASCADE
);

CREATE TABLE minutes_decision (
  minutes_decision_id UUID     CONSTRAINT pk_minutes_decision PRIMARY KEY DEFAULT gen_random_uuid(),
  minutes_id          UUID     NOT NULL,
  decision_no         SMALLINT NOT NULL CHECK (decision_no >= 1),
  decision_text       TEXT     NOT NULL,
  source_start_ms     dom_ms,
  CONSTRAINT uq_minutes_decision_no UNIQUE (minutes_id, decision_no),
  CONSTRAINT fk_minutes_decision_minutes FOREIGN KEY (minutes_id)
    REFERENCES minutes (minutes_id) ON DELETE CASCADE
);

CREATE TABLE action_item (
  action_item_id          UUID         CONSTRAINT pk_action_item PRIMARY KEY DEFAULT gen_random_uuid(),
  minutes_id              UUID         NOT NULL,
  item_description        TEXT         NOT NULL,
  assignee_speaker_id     UUID,
  assignee_name           VARCHAR(200),   -- khi nguoi phu trach khong phai speaker trong video
  due_date                DATE,
  action_item_status_code VARCHAR(20)  NOT NULL DEFAULT 'OPEN',
  source_start_ms         dom_ms,
  CONSTRAINT fk_action_item_minutes FOREIGN KEY (minutes_id)
    REFERENCES minutes (minutes_id) ON DELETE CASCADE,
  CONSTRAINT fk_action_item_assignee_speaker FOREIGN KEY (assignee_speaker_id)
    REFERENCES speaker (speaker_id) ON DELETE SET NULL,
  CONSTRAINT fk_action_item_status FOREIGN KEY (action_item_status_code)
    REFERENCES ref.action_item_status (action_item_status_code)
);

-- 3.7 File xuat & audit -------------------------------------------------------
CREATE TABLE export_file (
  export_file_id         UUID          CONSTRAINT pk_export_file PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id             UUID          NOT NULL,
  transcript_id          UUID          NOT NULL,
  export_kind_code       VARCHAR(30)   NOT NULL,
  storage_key            VARCHAR(1024) NOT NULL,
  max_chars_per_line     SMALLINT      CHECK (max_chars_per_line > 0),
  includes_speaker_label BOOLEAN       NOT NULL DEFAULT false,
  created_by_user_id     UUID,
  created_at             TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CONSTRAINT uq_export_file_storage_key UNIQUE (storage_key),
  CONSTRAINT fk_export_file_project FOREIGN KEY (project_id)
    REFERENCES project (project_id) ON DELETE CASCADE,
  CONSTRAINT fk_export_file_transcript FOREIGN KEY (transcript_id)
    REFERENCES transcript (transcript_id) ON DELETE RESTRICT,
  CONSTRAINT fk_export_file_kind FOREIGN KEY (export_kind_code)
    REFERENCES ref.export_kind (export_kind_code),
  CONSTRAINT fk_export_file_created_by FOREIGN KEY (created_by_user_id)
    REFERENCES app_user (user_id) ON DELETE SET NULL
);

CREATE TABLE audit_log (
  audit_log_id  BIGINT GENERATED ALWAYS AS IDENTITY CONSTRAINT pk_audit_log PRIMARY KEY,
  user_id       UUID,
  action_name   VARCHAR(50)  NOT NULL,   -- CREATE | UPDATE | DELETE | EXPORT | LOGIN
  entity_name   VARCHAR(100) NOT NULL,
  entity_id     VARCHAR(64)  NOT NULL,
  change_detail JSONB,
  occurred_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT fk_audit_log_user FOREIGN KEY (user_id)
    REFERENCES app_user (user_id) ON DELETE SET NULL
);

-- =============================================================================
-- 4. FUNCTIONS & TRIGGERS (User-defined integrity)
-- =============================================================================

-- 4.1 Tu cap nhat updated_at ---------------------------------------------------
CREATE FUNCTION fn_set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE TRIGGER trg_organization_set_updated_at BEFORE UPDATE ON organization
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_app_user_set_updated_at BEFORE UPDATE ON app_user
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_project_set_updated_at BEFORE UPDATE ON project
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

-- 4.2 Speaker cua segment phai cung project voi transcript --------------------
CREATE FUNCTION fn_check_segment_speaker_project() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.speaker_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM transcript t
    JOIN speaker s ON s.project_id = t.project_id
    WHERE t.transcript_id = NEW.transcript_id
      AND s.speaker_id    = NEW.speaker_id
  ) THEN
    RAISE EXCEPTION 'Speaker % khong thuoc cung project voi transcript %',
      NEW.speaker_id, NEW.transcript_id;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_transcript_segment_check_speaker
  BEFORE INSERT OR UPDATE OF speaker_id, transcript_id ON transcript_segment
  FOR EACH ROW EXECUTE FUNCTION fn_check_segment_speaker_project();

-- 4.3 Word phai nam trong khoang thoi gian cua segment ------------------------
CREATE FUNCTION fn_check_word_within_segment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_start dom_ms;
  v_end   dom_ms;
BEGIN
  SELECT start_ms, end_ms INTO v_start, v_end
  FROM transcript_segment WHERE segment_id = NEW.segment_id;
  -- Cho phep lech 500ms do sai so alignment
  IF NEW.start_ms < v_start - 500 OR NEW.end_ms > v_end + 500 THEN
    RAISE EXCEPTION 'Word (%-% ms) nam ngoai segment (%-% ms)',
      NEW.start_ms, NEW.end_ms, v_start, v_end;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_transcript_word_check_time
  BEFORE INSERT OR UPDATE OF start_ms, end_ms, segment_id ON transcript_word
  FOR EACH ROW EXECUTE FUNCTION fn_check_word_within_segment();

-- 4.4 Kiem soat chuyen trang thai job ------------------------------------------
--   QUEUED   -> RUNNING | CANCELED
--   RUNNING  -> SUCCEEDED | FAILED | CANCELED
--   FAILED   -> QUEUED (retry)
CREATE FUNCTION fn_check_job_status_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.job_status_code = OLD.job_status_code THEN
    RETURN NEW;
  END IF;

  IF NOT (
       (OLD.job_status_code = 'QUEUED'  AND NEW.job_status_code IN ('RUNNING','CANCELED'))
    OR (OLD.job_status_code = 'RUNNING' AND NEW.job_status_code IN ('SUCCEEDED','FAILED','CANCELED'))
    OR (OLD.job_status_code = 'FAILED'  AND NEW.job_status_code = 'QUEUED')
  ) THEN
    RAISE EXCEPTION 'Chuyen trang thai job khong hop le: % -> %',
      OLD.job_status_code, NEW.job_status_code;
  END IF;

  IF NEW.job_status_code = 'RUNNING' AND NEW.started_at IS NULL THEN
    NEW.started_at := now();
  END IF;
  IF NEW.job_status_code IN ('SUCCEEDED','FAILED','CANCELED') AND NEW.finished_at IS NULL THEN
    NEW.finished_at := now();
  END IF;
  IF NEW.job_status_code = 'SUCCEEDED' THEN
    NEW.progress_percent := 100;
  END IF;
  IF NEW.job_status_code = 'QUEUED' THEN   -- retry
    NEW.finished_at := NULL;
    NEW.error_message := NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_processing_job_status_transition
  BEFORE UPDATE OF job_status_code ON processing_job
  FOR EACH ROW EXECUTE FUNCTION fn_check_job_status_transition();

-- 4.5 Tu tao cac stage khi tao job ---------------------------------------------
CREATE FUNCTION fn_create_job_stages() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO job_stage (job_id, job_stage_type_code, stage_status_code)
  SELECT NEW.job_id,
         t.job_stage_type_code,
         CASE WHEN t.job_stage_type_code = 'MINUTES' AND NOT NEW.is_minutes_requested
              THEN 'SKIPPED' ELSE 'PENDING' END
  FROM ref.job_stage_type t
  ORDER BY t.stage_order;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_processing_job_create_stages
  AFTER INSERT ON processing_job
  FOR EACH ROW EXECUTE FUNCTION fn_create_job_stages();

-- 4.6 Tinh lai tien do job tu cac stage (cung transaction voi worker) ---------
CREATE FUNCTION fn_recalc_job_progress() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE processing_job j
  SET progress_percent = LEAST(100, COALESCE((
        SELECT SUM(t.progress_weight)
        FROM job_stage s
        JOIN ref.job_stage_type t USING (job_stage_type_code)
        WHERE s.job_id = NEW.job_id
          AND s.stage_status_code IN ('SUCCEEDED','SKIPPED')
      ), 0))::SMALLINT
  WHERE j.job_id = NEW.job_id
    AND j.job_status_code = 'RUNNING';
  RETURN NEW;
END $$;

CREATE TRIGGER trg_job_stage_recalc_progress
  AFTER UPDATE OF stage_status_code ON job_stage
  FOR EACH ROW EXECUTE FUNCTION fn_recalc_job_progress();

-- 4.7 Khi tao transcript moi la current -> tu bo co current o ban cu ----------
CREATE FUNCTION fn_single_current_transcript() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.is_current THEN
    UPDATE transcript
    SET is_current = false
    WHERE project_id = NEW.project_id
      AND transcript_id <> NEW.transcript_id
      AND is_current;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_transcript_single_current
  BEFORE INSERT OR UPDATE OF is_current ON transcript
  FOR EACH ROW EXECUTE FUNCTION fn_single_current_transcript();

-- =============================================================================
-- 5. INDEX (Internal level)
-- =============================================================================
-- Index cho FK va truy van chinh (PostgreSQL khong tu tao index cho FK)
CREATE INDEX ix_app_user__organization_id
  ON app_user (organization_id);
CREATE INDEX ix_project__organization_id_created_at
  ON project (organization_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX ix_project__owner_user_id
  ON project (owner_user_id);
CREATE INDEX ix_media_file__project_id
  ON media_file (project_id);
CREATE INDEX ix_glossary_term_alias__alias_text
  ON glossary_term_alias (alias_text);
CREATE INDEX ix_processing_job__project_id_created_at
  ON processing_job (project_id, created_at DESC);
CREATE INDEX ix_processing_job__active_status
  ON processing_job (job_status_code) WHERE job_status_code IN ('QUEUED','RUNNING');
CREATE INDEX ix_processing_job__media_file_id
  ON processing_job (project_id, media_file_id);
CREATE INDEX ix_speaker__project_id
  ON speaker (project_id);
CREATE INDEX ix_transcript__job_id
  ON transcript (job_id);
CREATE INDEX ix_transcript_segment__transcript_id_start_ms
  ON transcript_segment (transcript_id, start_ms);
CREATE INDEX ix_transcript_segment__speaker_id
  ON transcript_segment (speaker_id);
CREATE INDEX ix_transcript_segment__search_vector
  ON transcript_segment USING GIN (search_vector);
CREATE INDEX ix_transcript_segment__text_trgm
  ON transcript_segment USING GIN (segment_text gin_trgm_ops);
CREATE INDEX ix_minutes__transcript_id
  ON minutes (transcript_id);
CREATE INDEX ix_action_item__minutes_id
  ON action_item (minutes_id);
CREATE INDEX ix_action_item__open_due_date
  ON action_item (due_date) WHERE action_item_status_code IN ('OPEN','IN_PROGRESS');
CREATE INDEX ix_export_file__project_id
  ON export_file (project_id, created_at DESC);
CREATE INDEX ix_audit_log__entity
  ON audit_log (entity_name, entity_id);
CREATE INDEX ix_audit_log__occurred_at
  ON audit_log USING BRIN (occurred_at);

-- =============================================================================
-- 6. VIEWS (External level)
-- =============================================================================

-- 6.1 Dashboard danh sach project
CREATE VIEW vw_project_dashboard AS
SELECT p.project_id,
       p.organization_id,
       p.project_title,
       p.project_status_code,
       p.created_at,
       u.full_name        AS owner_name,
       m.duration_ms,
       j.job_status_code  AS latest_job_status,
       j.progress_percent AS latest_job_progress
FROM project p
JOIN app_user u ON u.user_id = p.owner_user_id
LEFT JOIN LATERAL (
  SELECT duration_ms
  FROM media_file
  WHERE project_id = p.project_id AND media_kind_code = 'ORIGINAL_VIDEO'
  ORDER BY created_at DESC LIMIT 1
) m ON true
LEFT JOIN LATERAL (
  SELECT job_status_code, progress_percent
  FROM processing_job
  WHERE project_id = p.project_id
  ORDER BY created_at DESC LIMIT 1
) j ON true
WHERE p.deleted_at IS NULL;

-- 6.2 Editor: segment kem ten nguoi noi (transcript hien hanh)
CREATE VIEW vw_editor_segment AS
SELECT t.project_id,
       s.transcript_id,
       s.segment_id,
       s.segment_no,
       s.start_ms,
       s.end_ms,
       s.segment_text,
       s.confidence_score,
       s.is_edited,
       sp.speaker_id,
       COALESCE(sp.display_name, sp.speaker_label) AS speaker_name,
       sp.color_hex
FROM transcript t
JOIN transcript_segment s ON s.transcript_id = t.transcript_id
LEFT JOIN speaker sp      ON sp.speaker_id   = s.speaker_id
WHERE t.is_current;

-- 6.3 Phu de: cue de sinh SRT/VTT
CREATE VIEW vw_subtitle_cue AS
SELECT t.project_id,
       s.segment_no AS cue_no,
       s.start_ms,
       s.end_ms,
       s.segment_text,
       COALESCE(sp.display_name, sp.speaker_label) AS speaker_name
FROM transcript t
JOIN transcript_segment s ON s.transcript_id = t.transcript_id
LEFT JOIN speaker sp      ON sp.speaker_id   = s.speaker_id
WHERE t.is_current
ORDER BY s.segment_no;

-- 6.4 Tien do job theo tung stage
CREATE VIEW vw_job_progress AS
SELECT j.job_id,
       j.project_id,
       j.job_status_code,
       j.progress_percent,
       t.stage_order,
       s.job_stage_type_code,
       s.stage_status_code,
       s.attempt_count,
       s.started_at,
       s.finished_at,
       s.error_message
FROM processing_job j
JOIN job_stage s          ON s.job_id = j.job_id
JOIN ref.job_stage_type t ON t.job_stage_type_code = s.job_stage_type_code
ORDER BY j.job_id, t.stage_order;

-- 6.5 Bien ban moi nhat cua moi project
CREATE VIEW vw_latest_minutes AS
SELECT DISTINCT ON (m.project_id)
       m.project_id, m.minutes_id, m.version_no, m.meeting_title,
       m.meeting_date, m.summary_text, m.created_at
FROM minutes m
ORDER BY m.project_id, m.version_no DESC;

-- 6.6 Viec can lam chua hoan thanh
CREATE VIEW vw_open_action_item AS
SELECT a.action_item_id,
       mi.project_id,
       a.item_description,
       COALESCE(sp.display_name, a.assignee_name) AS assignee,
       a.due_date,
       a.action_item_status_code,
       a.source_start_ms
FROM action_item a
JOIN minutes mi      ON mi.minutes_id = a.minutes_id
LEFT JOIN speaker sp ON sp.speaker_id = a.assignee_speaker_id
WHERE a.action_item_status_code IN ('OPEN','IN_PROGRESS');

-- =============================================================================
-- 7. ROLES, PRIVILEGES, ROW-LEVEL SECURITY
-- =============================================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_app_api') THEN
    CREATE ROLE role_app_api NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_worker') THEN
    CREATE ROLE role_worker NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_readonly') THEN
    CREATE ROLE role_readonly NOLOGIN;
  END IF;
END $$;

-- API: doc qua view, ghi vao cac bang nghiep vu can thiet
GRANT USAGE ON SCHEMA ref TO role_app_api, role_worker, role_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA ref TO role_app_api, role_worker, role_readonly;

GRANT SELECT ON vw_project_dashboard, vw_editor_segment, vw_subtitle_cue,
                vw_job_progress, vw_latest_minutes, vw_open_action_item
  TO role_app_api, role_readonly;

GRANT SELECT, INSERT, UPDATE ON
  project, media_file, processing_job, speaker, transcript, transcript_segment,
  minutes, minutes_topic, minutes_decision, action_item, export_file,
  glossary, glossary_term, glossary_term_alias
  TO role_app_api;
GRANT SELECT ON organization, app_user, job_stage, transcript_word TO role_app_api;
GRANT SELECT, INSERT ON audit_log TO role_app_api;
GRANT DELETE ON transcript_segment, glossary_term, glossary_term_alias TO role_app_api;

-- Worker (Celery): ghi ket qua pipeline
GRANT SELECT, INSERT, UPDATE ON
  processing_job, job_stage, media_file, speaker, transcript, transcript_segment,
  transcript_word, minutes, minutes_topic, minutes_decision, action_item, export_file
  TO role_worker;
GRANT SELECT ON project, glossary, glossary_term, glossary_term_alias TO role_worker;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO role_app_api, role_worker;

-- Row-Level Security cach ly da tenant theo organization_id.
-- Ung dung dat: SET LOCAL app.current_organization_id = '<uuid>';
ALTER TABLE project  ENABLE ROW LEVEL SECURITY;
ALTER TABLE glossary ENABLE ROW LEVEL SECURITY;

CREATE POLICY pol_project_tenant ON project
  USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

CREATE POLICY pol_glossary_tenant ON glossary
  USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

-- Worker can doc/ghi xuyen tenant: bo qua RLS
ALTER ROLE role_worker BYPASSRLS;

-- =============================================================================
-- 8. COMMENT (Data Dictionary tom tat)
-- =============================================================================
COMMENT ON TABLE  organization        IS 'To chuc (tenant)';
COMMENT ON TABLE  app_user            IS 'Nguoi dung he thong (khong dat ten user vi trung tu khoa)';
COMMENT ON TABLE  project             IS 'Du an = 1 cuoc hop / 1 video; ho tro soft delete qua deleted_at';
COMMENT ON TABLE  media_file          IS 'Metadata file media; noi dung nhi phan nam o S3 (storage_key)';
COMMENT ON TABLE  processing_job      IS 'Mot lan chay pipeline xu ly tren 1 media';
COMMENT ON TABLE  job_stage           IS 'Tung buoc pipeline, luu checkpoint de retry theo stage';
COMMENT ON TABLE  speaker             IS 'Nguoi noi trong project (nhan do diarization + ten hien thi)';
COMMENT ON TABLE  transcript          IS 'Phien ban transcript: ASR goc hoac da chinh sua';
COMMENT ON TABLE  transcript_segment  IS 'Doan loi thoai co moc thoi gian (ms) va nguoi noi';
COMMENT ON TABLE  transcript_word     IS 'Tu co timestamp (phuc vu phu de chinh xac, highlight)';
COMMENT ON TABLE  minutes             IS 'Bien ban cuoc hop do LLM sinh, co version';
COMMENT ON TABLE  action_item         IS 'Viec can lam trich tu bien ban';
COMMENT ON COLUMN transcript_segment.start_ms IS 'Thoi diem bat dau (mili giay) tinh tu dau media';
COMMENT ON COLUMN processing_job.progress_percent IS 'Denormalized: tong progress_weight cac stage hoan tat, cap nhat boi trigger';


-- =============================================================================
-- 9. BO SUNG TOAN VEN DU LIEU, UPLOAD, EXPORT, EVENT VA VERSIONING
-- =============================================================================

-- 9.1 Composite keys: dam bao cac quan he khong xuyen organization/project.
ALTER TABLE app_user
  ADD CONSTRAINT uq_app_user_org_user UNIQUE (organization_id, user_id);

ALTER TABLE project
  ADD CONSTRAINT uq_project_org_project UNIQUE (organization_id, project_id),
  ADD CONSTRAINT fk_project_owner_same_org
    FOREIGN KEY (organization_id, owner_user_id)
    REFERENCES app_user (organization_id, user_id) ON DELETE RESTRICT;

ALTER TABLE glossary
  ADD CONSTRAINT uq_glossary_org_glossary UNIQUE (organization_id, glossary_id);

-- processing_job co organization_id de kiem tra requester, project va glossary
-- deu thuoc cung mot organization.
ALTER TABLE processing_job
  ADD COLUMN organization_id UUID;

UPDATE processing_job j
SET organization_id = p.organization_id
FROM project p
WHERE p.project_id = j.project_id;

ALTER TABLE processing_job
  ALTER COLUMN organization_id SET NOT NULL,
  ADD CONSTRAINT uq_processing_job_org_job UNIQUE (organization_id, job_id),
  ADD CONSTRAINT fk_processing_job_org_project
    FOREIGN KEY (organization_id, project_id)
    REFERENCES project (organization_id, project_id) ON DELETE CASCADE,
  ADD CONSTRAINT fk_processing_job_org_requester
    FOREIGN KEY (organization_id, requested_by_user_id)
    REFERENCES app_user (organization_id, user_id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_processing_job_org_glossary
    FOREIGN KEY (organization_id, glossary_id)
    REFERENCES glossary (organization_id, glossary_id) ON DELETE RESTRICT;

CREATE INDEX ix_processing_job__organization_id
  ON processing_job (organization_id, created_at DESC);

-- Tu dong lay organization_id tu project, khong tin organization_id do client gui len.
CREATE FUNCTION fn_set_job_organization() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_org_id UUID;
BEGIN
  SELECT organization_id INTO v_org_id
  FROM project
  WHERE project_id = NEW.project_id;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'Project % khong ton tai', NEW.project_id;
  END IF;

  NEW.organization_id := v_org_id;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_processing_job_set_organization
  BEFORE INSERT OR UPDATE OF project_id ON processing_job
  FOR EACH ROW EXECUTE FUNCTION fn_set_job_organization();

-- Dam bao transcript/job cung project.
ALTER TABLE transcript
  ADD CONSTRAINT uq_transcript_project_transcript
    UNIQUE (project_id, transcript_id),
  ADD CONSTRAINT fk_transcript_project_job
    FOREIGN KEY (project_id, job_id)
    REFERENCES processing_job (project_id, job_id) ON DELETE RESTRICT;

-- Dam bao minutes va export tham chieu transcript cua dung project.
ALTER TABLE minutes
  ADD CONSTRAINT fk_minutes_project_transcript
    FOREIGN KEY (project_id, transcript_id)
    REFERENCES transcript (project_id, transcript_id) ON DELETE RESTRICT;

ALTER TABLE export_file
  ADD CONSTRAINT fk_export_project_transcript
    FOREIGN KEY (project_id, transcript_id)
    REFERENCES transcript (project_id, transcript_id) ON DELETE RESTRICT;

-- Segment co unique pair de cac bang lien ket co the rang buoc transcript.
ALTER TABLE transcript_segment
  ADD CONSTRAINT uq_segment_transcript_segment UNIQUE (transcript_id, segment_id);

-- 9.2 Trang thai export va thong tin file dau ra.
CREATE TABLE ref.export_status (
  export_status_code VARCHAR(20) PRIMARY KEY,
  description        VARCHAR(200) NOT NULL
);

INSERT INTO ref.export_status VALUES
  ('QUEUED', 'Cho xuat file'),
  ('RUNNING', 'Dang tao file'),
  ('SUCCEEDED', 'Xuat file thanh cong'),
  ('FAILED', 'Xuat file that bai'),
  ('CANCELED', 'Da huy');

ALTER TABLE export_file
  ADD COLUMN export_status_code VARCHAR(20) NOT NULL DEFAULT 'SUCCEEDED',
  ADD COLUMN error_message TEXT,
  ADD COLUMN file_size_bytes BIGINT CHECK (file_size_bytes IS NULL OR file_size_bytes >= 0),
  ADD COLUMN finished_at TIMESTAMPTZ,
  ADD CONSTRAINT fk_export_file_status
    FOREIGN KEY (export_status_code)
    REFERENCES ref.export_status (export_status_code),
  ADD CONSTRAINT ck_export_file_finished_time
    CHECK (finished_at IS NULL OR finished_at >= created_at);

CREATE INDEX ix_export_file__status_created
  ON export_file (export_status_code, created_at DESC);

-- 9.3 Upload session: chi can dung khi ho tro upload phan manh/resumable.
CREATE TABLE ref.upload_status (
  upload_status_code VARCHAR(20) PRIMARY KEY,
  description        VARCHAR(200) NOT NULL
);

INSERT INTO ref.upload_status VALUES
  ('INITIATED', 'Da khoi tao'),
  ('UPLOADING', 'Dang tai len'),
  ('COMPLETED', 'Tai len hoan tat'),
  ('FAILED', 'Tai len that bai'),
  ('CANCELED', 'Da huy'),
  ('EXPIRED', 'Het han');

CREATE TABLE upload_session (
  upload_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id         UUID NOT NULL,
  user_id            UUID NOT NULL,
  file_name          VARCHAR(512) NOT NULL,
  mime_type          VARCHAR(100),
  expected_size_bytes BIGINT NOT NULL CHECK (expected_size_bytes > 0),
  uploaded_size_bytes BIGINT NOT NULL DEFAULT 0
    CHECK (uploaded_size_bytes >= 0 AND uploaded_size_bytes <= expected_size_bytes),
  checksum_sha256    dom_sha256,
  storage_key        VARCHAR(1024),
  provider_upload_id VARCHAR(512),
  upload_status_code VARCHAR(20) NOT NULL DEFAULT 'INITIATED',
  expires_at         TIMESTAMPTZ NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_upload_session_project
    FOREIGN KEY (project_id) REFERENCES project (project_id) ON DELETE CASCADE,
  CONSTRAINT fk_upload_session_user
    FOREIGN KEY (user_id) REFERENCES app_user (user_id) ON DELETE RESTRICT,
  CONSTRAINT fk_upload_session_status
    FOREIGN KEY (upload_status_code) REFERENCES ref.upload_status (upload_status_code),
  CONSTRAINT ck_upload_session_completed_size
    CHECK (upload_status_code <> 'COMPLETED' OR uploaded_size_bytes = expected_size_bytes)
);

CREATE INDEX ix_upload_session__project_created
  ON upload_session (project_id, created_at DESC);
CREATE INDEX ix_upload_session__status_expiry
  ON upload_session (upload_status_code, expires_at);

CREATE TRIGGER trg_upload_session_set_updated_at
  BEFORE UPDATE ON upload_session
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

-- 9.4 Job event: lu lich su su kien de frontend polling/SSE va audit tien trinh.
CREATE TABLE job_event (
  job_event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id       UUID NOT NULL,
  event_type   VARCHAR(80) NOT NULL,
  event_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_job_event_job
    FOREIGN KEY (job_id) REFERENCES processing_job (job_id) ON DELETE CASCADE
);

CREATE INDEX ix_job_event__job_time
  ON job_event (job_id, occurred_at, job_event_id);

-- 9.5 Refresh token: chi luu hash, khong luu token goc.
CREATE TABLE refresh_token (
  refresh_token_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL,
  token_hash       dom_sha256 NOT NULL UNIQUE,
  expires_at       TIMESTAMPTZ NOT NULL,
  revoked_at       TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_refresh_token_user
    FOREIGN KEY (user_id) REFERENCES app_user (user_id) ON DELETE CASCADE,
  CONSTRAINT ck_refresh_token_revoked
    CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

CREATE INDEX ix_refresh_token__user_expiry
  ON refresh_token (user_id, expires_at DESC);

-- 9.6 Lien ket nguon: mot muc minutes co the duoc chung minh boi nhieu segment.
ALTER TABLE minutes
  ADD CONSTRAINT uq_minutes_id_transcript UNIQUE (minutes_id, transcript_id);

CREATE TABLE minutes_source_segment (
  minutes_id    UUID NOT NULL,
  transcript_id UUID NOT NULL,
  segment_id    UUID NOT NULL,
  source_role   VARCHAR(30) NOT NULL DEFAULT 'SUPPORTING',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pk_minutes_source_segment
    PRIMARY KEY (minutes_id, segment_id),
  CONSTRAINT fk_minutes_source_minutes_transcript
    FOREIGN KEY (minutes_id, transcript_id)
    REFERENCES minutes (minutes_id, transcript_id) ON DELETE CASCADE,
  CONSTRAINT fk_minutes_source_transcript_segment
    FOREIGN KEY (transcript_id, segment_id)
    REFERENCES transcript_segment (transcript_id, segment_id) ON DELETE CASCADE,
  CONSTRAINT ck_minutes_source_role
    CHECK (source_role IN ('SUPPORTING', 'PRIMARY', 'CONTEXT'))
);

CREATE INDEX ix_minutes_source_segment__segment
  ON minutes_source_segment (segment_id);

-- 9.7 RLS: bat them tren cac bang chua du lieu theo project/organization.
-- Ung dung phai SET LOCAL app.current_organization_id trong moi transaction.
CREATE FUNCTION fn_current_organization_id() RETURNS UUID
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_organization_id', true), '')::uuid
$$;

ALTER TABLE organization ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_user ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_file ENABLE ROW LEVEL SECURITY;
ALTER TABLE processing_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_stage ENABLE ROW LEVEL SECURITY;
ALTER TABLE speaker ENABLE ROW LEVEL SECURITY;
ALTER TABLE transcript ENABLE ROW LEVEL SECURITY;
ALTER TABLE transcript_segment ENABLE ROW LEVEL SECURITY;
ALTER TABLE transcript_word ENABLE ROW LEVEL SECURITY;
ALTER TABLE minutes ENABLE ROW LEVEL SECURITY;
ALTER TABLE minutes_topic ENABLE ROW LEVEL SECURITY;
ALTER TABLE minutes_decision ENABLE ROW LEVEL SECURITY;
ALTER TABLE action_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE export_file ENABLE ROW LEVEL SECURITY;
ALTER TABLE upload_session ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE refresh_token ENABLE ROW LEVEL SECURITY;
ALTER TABLE minutes_source_segment ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY pol_organization_tenant ON organization
  USING (organization_id = fn_current_organization_id())
  WITH CHECK (organization_id = fn_current_organization_id());

CREATE POLICY pol_app_user_tenant ON app_user
  USING (organization_id = fn_current_organization_id())
  WITH CHECK (organization_id = fn_current_organization_id());

CREATE POLICY pol_media_file_tenant ON media_file
  USING (EXISTS (
    SELECT 1 FROM project p
    WHERE p.project_id = media_file.project_id
      AND p.organization_id = fn_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM project p
    WHERE p.project_id = media_file.project_id
      AND p.organization_id = fn_current_organization_id()
  ));

CREATE POLICY pol_processing_job_tenant ON processing_job
  USING (organization_id = fn_current_organization_id())
  WITH CHECK (organization_id = fn_current_organization_id());

CREATE POLICY pol_job_stage_tenant ON job_stage
  USING (EXISTS (
    SELECT 1 FROM processing_job j
    WHERE j.job_id = job_stage.job_id
      AND j.organization_id = fn_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM processing_job j
    WHERE j.job_id = job_stage.job_id
      AND j.organization_id = fn_current_organization_id()
  ));

CREATE POLICY pol_speaker_tenant ON speaker
  USING (EXISTS (
    SELECT 1 FROM project p
    WHERE p.project_id = speaker.project_id
      AND p.organization_id = fn_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM project p
    WHERE p.project_id = speaker.project_id
      AND p.organization_id = fn_current_organization_id()
  ));

CREATE POLICY pol_transcript_tenant ON transcript
  USING (EXISTS (
    SELECT 1 FROM project p
    WHERE p.project_id = transcript.project_id
      AND p.organization_id = fn_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM project p
    WHERE p.project_id = transcript.project_id
      AND p.organization_id = fn_current_organization_id()
  ));

CREATE POLICY pol_transcript_segment_tenant ON transcript_segment
  USING (EXISTS (
    SELECT 1
    FROM transcript t JOIN project p ON p.project_id = t.project_id
    WHERE t.transcript_id = transcript_segment.transcript_id
      AND p.organization_id = fn_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1
    FROM transcript t JOIN project p ON p.project_id = t.project_id
    WHERE t.transcript_id = transcript_segment.transcript_id
      AND p.organization_id = fn_current_organization_id()
  ));

CREATE POLICY pol_transcript_word_tenant ON transcript_word
  USING (EXISTS (
    SELECT 1
    FROM transcript_segment s
    JOIN transcript t ON t.transcript_id = s.transcript_id
    JOIN project p ON p.project_id = t.project_id
    WHERE s.segment_id = transcript_word.segment_id
      AND p.organization_id = fn_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1
    FROM transcript_segment s
    JOIN transcript t ON t.transcript_id = s.transcript_id
    JOIN project p ON p.project_id = t.project_id
    WHERE s.segment_id = transcript_word.segment_id
      AND p.organization_id = fn_current_organization_id()
  ));

CREATE POLICY pol_minutes_tenant ON minutes
  USING (EXISTS (
    SELECT 1 FROM project p
    WHERE p.project_id = minutes.project_id
      AND p.organization_id = fn_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM project p
    WHERE p.project_id = minutes.project_id
      AND p.organization_id = fn_current_organization_id()
  ));

CREATE POLICY pol_minutes_topic_tenant ON minutes_topic
  USING (EXISTS (
    SELECT 1 FROM minutes m JOIN project p ON p.project_id = m.project_id
    WHERE m.minutes_id = minutes_topic.minutes_id
      AND p.organization_id = fn_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM minutes m JOIN project p ON p.project_id = m.project_id
    WHERE m.minutes_id = minutes_topic.minutes_id
      AND p.organization_id = fn_current_organization_id()
  ));

CREATE POLICY pol_minutes_decision_tenant ON minutes_decision
  USING (EXISTS (
    SELECT 1 FROM minutes m JOIN project p ON p.project_id = m.project_id
    WHERE m.minutes_id = minutes_decision.minutes_id
      AND p.organization_id = fn_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM minutes m JOIN project p ON p.project_id = m.project_id
    WHERE m.minutes_id = minutes_decision.minutes_id
      AND p.organization_id = fn_current_organization_id()
  ));

CREATE POLICY pol_action_item_tenant ON action_item
  USING (EXISTS (
    SELECT 1 FROM minutes m JOIN project p ON p.project_id = m.project_id
    WHERE m.minutes_id = action_item.minutes_id
      AND p.organization_id = fn_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM minutes m JOIN project p ON p.project_id = m.project_id
    WHERE m.minutes_id = action_item.minutes_id
      AND p.organization_id = fn_current_organization_id()
  ));

CREATE POLICY pol_export_file_tenant ON export_file
  USING (EXISTS (
    SELECT 1 FROM project p
    WHERE p.project_id = export_file.project_id
      AND p.organization_id = fn_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM project p
    WHERE p.project_id = export_file.project_id
      AND p.organization_id = fn_current_organization_id()
  ));

CREATE POLICY pol_upload_session_tenant ON upload_session
  USING (EXISTS (
    SELECT 1 FROM project p
    WHERE p.project_id = upload_session.project_id
      AND p.organization_id = fn_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM project p
    WHERE p.project_id = upload_session.project_id
      AND p.organization_id = fn_current_organization_id()
  ));

CREATE POLICY pol_job_event_tenant ON job_event
  USING (EXISTS (
    SELECT 1 FROM processing_job j
    WHERE j.job_id = job_event.job_id
      AND j.organization_id = fn_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM processing_job j
    WHERE j.job_id = job_event.job_id
      AND j.organization_id = fn_current_organization_id()
  ));

CREATE POLICY pol_refresh_token_tenant ON refresh_token
  USING (EXISTS (
    SELECT 1 FROM app_user u
    WHERE u.user_id = refresh_token.user_id
      AND u.organization_id = fn_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM app_user u
    WHERE u.user_id = refresh_token.user_id
      AND u.organization_id = fn_current_organization_id()
  ));

CREATE POLICY pol_minutes_source_segment_tenant ON minutes_source_segment
  USING (EXISTS (
    SELECT 1
    FROM minutes m JOIN project p ON p.project_id = m.project_id
    WHERE m.minutes_id = minutes_source_segment.minutes_id
      AND p.organization_id = fn_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1
    FROM minutes m JOIN project p ON p.project_id = m.project_id
    WHERE m.minutes_id = minutes_source_segment.minutes_id
      AND p.organization_id = fn_current_organization_id()
  ));

CREATE POLICY pol_audit_log_tenant ON audit_log
  USING (
    user_id IS NULL OR EXISTS (
      SELECT 1 FROM app_user u
      WHERE u.user_id = audit_log.user_id
        AND u.organization_id = fn_current_organization_id()
    )
  )
  WITH CHECK (
    user_id IS NULL OR EXISTS (
      SELECT 1 FROM app_user u
      WHERE u.user_id = audit_log.user_id
        AND u.organization_id = fn_current_organization_id()
    )
  );

-- 9.8 Trigger updated_at cho upload_session.
-- fn_set_updated_at() da duoc dinh nghia o muc 4.1.

-- 9.9 Bo sung view theo doi export va upload.
CREATE VIEW vw_export_status AS
SELECT export_file_id, project_id, transcript_id, export_kind_code,
       export_status_code, file_size_bytes, error_message, created_at, finished_at
FROM export_file;

CREATE VIEW vw_upload_progress AS
SELECT upload_id, project_id, file_name, expected_size_bytes,
       uploaded_size_bytes, upload_status_code, expires_at, created_at, updated_at
FROM upload_session;

GRANT SELECT ON vw_export_status, vw_upload_progress
  TO role_app_api, role_readonly;

GRANT SELECT, INSERT, UPDATE, DELETE ON upload_session TO role_app_api;
GRANT SELECT, INSERT ON job_event TO role_app_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON refresh_token TO role_app_api;
GRANT SELECT, INSERT, UPDATE ON minutes_source_segment TO role_app_api;
GRANT SELECT, INSERT, UPDATE ON job_event TO role_worker;
GRANT SELECT, INSERT, UPDATE ON export_file TO role_worker;

-- Luu y van hanh:
-- 1) API phai SET LOCAL app.current_organization_id = '<uuid>' trong transaction.
-- 2) Worker la service role noi bo; khong cap credentials worker cho client.
-- 3) role_worker BYPASSRLS chi duoc dung boi worker tin cay.
-- 4) Khi retry job, worker can reset cac stage phu thuoc theo checkpoint.
-- 5) Refresh token chi luu SHA-256 hash, token goc chi gui mot lan cho client.
-- =============================================================================
INSERT INTO schema_migration(version) VALUES (1);

-- Version 2: 002_workspace.sql
INSERT INTO ref.user_role VALUES ('MANAGER','Quan ly du an') ON CONFLICT DO NOTHING;
INSERT INTO ref.media_kind VALUES ('ORIGINAL_AUDIO','Audio goc'),('ORIGINAL_IMAGE','Anh goc') ON CONFLICT DO NOTHING;
INSERT INTO ref.export_kind VALUES ('TXT','Van ban thuan') ON CONFLICT DO NOTHING;

ALTER TABLE media_file ADD COLUMN file_name VARCHAR(512) NOT NULL DEFAULT 'media',
  ADD COLUMN is_current BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX uq_media_current_source ON media_file(project_id) WHERE is_current;
ALTER TABLE transcript ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE processing_job ADD COLUMN job_kind VARCHAR(20) NOT NULL DEFAULT 'TRANSCRIBE'
  CHECK (job_kind IN ('TRANSCRIBE','OCR','BURN_IN'));
ALTER TABLE export_file ALTER COLUMN transcript_id DROP NOT NULL;
ALTER TABLE export_file ADD COLUMN file_name VARCHAR(512) NOT NULL DEFAULT 'export',
  ADD COLUMN source VARCHAR(20) NOT NULL DEFAULT 'transcript' CHECK(source IN ('transcript','minutes','ocr'));

CREATE TABLE project_member (
  project_id UUID NOT NULL REFERENCES project(project_id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
  permission VARCHAR(10) NOT NULL DEFAULT 'EDITOR' CHECK(permission IN ('EDITOR','VIEWER')),
  added_by_user_id UUID REFERENCES app_user(user_id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(project_id,user_id)
);
CREATE INDEX ix_project_member_user ON project_member(user_id,project_id);
CREATE FUNCTION fn_member_same_org() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM project p JOIN app_user u ON u.organization_id=p.organization_id
   WHERE p.project_id=NEW.project_id AND u.user_id=NEW.user_id) THEN
  RAISE EXCEPTION 'Thanh vien va du an phai cung to chuc';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_member_same_org BEFORE INSERT OR UPDATE ON project_member
FOR EACH ROW EXECUTE FUNCTION fn_member_same_org();

CREATE TABLE ocr_document (
 ocr_document_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id UUID NOT NULL REFERENCES project(project_id), media_file_id UUID NOT NULL REFERENCES media_file(media_file_id),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0), document_text TEXT NOT NULL,
 language_code VARCHAR(20) NOT NULL DEFAULT 'vie+eng', created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 is_current BOOLEAN NOT NULL DEFAULT true,
 FOREIGN KEY(project_id,media_file_id) REFERENCES media_file(project_id,media_file_id)
);
CREATE UNIQUE INDEX uq_ocr_current ON ocr_document(project_id) WHERE is_current;
CREATE TABLE ocr_version (
 ocr_version_id UUID PRIMARY KEY DEFAULT gen_random_uuid(), ocr_document_id UUID NOT NULL REFERENCES ocr_document(ocr_document_id),
 revision INTEGER NOT NULL, document_text TEXT NOT NULL, created_by_user_id UUID REFERENCES app_user(user_id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(ocr_document_id,revision)
);
CREATE TABLE transcript_snapshot (
 snapshot_id UUID PRIMARY KEY DEFAULT gen_random_uuid(), transcript_id UUID NOT NULL REFERENCES transcript(transcript_id),
 revision INTEGER NOT NULL, segments JSONB NOT NULL, created_by_user_id UUID REFERENCES app_user(user_id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(transcript_id,revision)
);
CREATE TABLE notification (
 notification_id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID NOT NULL REFERENCES app_user(user_id),
 project_id UUID REFERENCES project(project_id), title VARCHAR(200) NOT NULL, body TEXT NOT NULL DEFAULT '',
 is_read BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_notification_user ON notification(user_id,created_at DESC);

ALTER TABLE project_member ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_project_member_org ON project_member USING (
 EXISTS(SELECT 1 FROM project p WHERE p.project_id=project_member.project_id
 AND p.organization_id=fn_current_organization_id())) WITH CHECK (
 EXISTS(SELECT 1 FROM project p WHERE p.project_id=project_member.project_id
 AND p.organization_id=fn_current_organization_id()));
ALTER TABLE ocr_document ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_ocr_org ON ocr_document USING (
 EXISTS(SELECT 1 FROM project p WHERE p.project_id=ocr_document.project_id
 AND p.organization_id=fn_current_organization_id()));
ALTER TABLE ocr_version ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_ocr_version_org ON ocr_version USING (
 EXISTS(SELECT 1 FROM ocr_document d WHERE d.ocr_document_id=ocr_version.ocr_document_id));
ALTER TABLE transcript_snapshot ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_snapshot_org ON transcript_snapshot USING (
 EXISTS(SELECT 1 FROM transcript t WHERE t.transcript_id=transcript_snapshot.transcript_id));
ALTER TABLE notification ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_notification_org ON notification USING (
 EXISTS(SELECT 1 FROM app_user u WHERE u.user_id=notification.user_id
 AND u.organization_id=fn_current_organization_id()));

GRANT SELECT,INSERT,UPDATE,DELETE ON organization,app_user,project,project_member,media_file,upload_session,
 processing_job,job_stage,job_event,speaker,transcript,transcript_segment,transcript_word,transcript_snapshot,
 minutes,minutes_topic,minutes_decision,action_item,minutes_source_segment,export_file,glossary,glossary_term,
 glossary_term_alias,refresh_token,ocr_document,ocr_version,notification TO role_app_api;
GRANT SELECT,INSERT ON audit_log TO role_app_api;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO role_app_api;
INSERT INTO schema_migration(version) VALUES (2);

-- Version 3: 003_session_families.sql
ALTER TABLE refresh_token ADD COLUMN session_family_id UUID NOT NULL DEFAULT gen_random_uuid();
CREATE INDEX ix_refresh_session_family ON refresh_token(session_family_id);
INSERT INTO schema_migration(version) VALUES (3);

-- Version 4: 004_personal_projects.sql
ALTER TABLE project
 ADD COLUMN project_scope VARCHAR(10) NOT NULL DEFAULT 'TEAM' CHECK(project_scope IN ('PERSONAL','TEAM')),
 ADD COLUMN project_type VARCHAR(10) CHECK(project_type IN ('VIDEO','IMAGE','LECTURE','AUDIO')),
 ADD CONSTRAINT ck_personal_project_type CHECK(project_scope <> 'PERSONAL' OR project_type IS NOT NULL);

UPDATE project p SET project_type=CASE m.media_kind_code
 WHEN 'ORIGINAL_VIDEO' THEN 'VIDEO'
 WHEN 'ORIGINAL_IMAGE' THEN 'IMAGE'
 WHEN 'ORIGINAL_AUDIO' THEN 'AUDIO' END
FROM media_file m WHERE m.project_id=p.project_id AND m.is_current
 AND m.media_kind_code IN ('ORIGINAL_VIDEO','ORIGINAL_IMAGE','ORIGINAL_AUDIO');
INSERT INTO schema_migration(version) VALUES (4);

-- Version 5: 005_listening.sql
CREATE TABLE IF NOT EXISTS bookmark (
 bookmark_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id UUID NOT NULL REFERENCES project(project_id) ON DELETE CASCADE,
 media_file_id UUID NOT NULL,
 user_id UUID NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
 timestamp_ms dom_ms NOT NULL,
 note TEXT NOT NULL DEFAULT '' CHECK(char_length(note)<=2000),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(project_id,media_file_id) REFERENCES media_file(project_id,media_file_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_bookmark_user_source ON bookmark(user_id,project_id,media_file_id,timestamp_ms);

ALTER TABLE bookmark ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='bookmark' AND policyname='pol_bookmark_org') THEN
  CREATE POLICY pol_bookmark_org ON bookmark USING (
   EXISTS(SELECT 1 FROM project p JOIN app_user u ON u.organization_id=p.organization_id
    WHERE p.project_id=bookmark.project_id AND u.user_id=bookmark.user_id
    AND p.organization_id=fn_current_organization_id())) WITH CHECK (
   EXISTS(SELECT 1 FROM project p JOIN app_user u ON u.organization_id=p.organization_id
    WHERE p.project_id=bookmark.project_id AND u.user_id=bookmark.user_id
    AND p.organization_id=fn_current_organization_id()));
 END IF;
END $$;

GRANT SELECT,INSERT,UPDATE,DELETE ON bookmark TO role_app_api;
INSERT INTO schema_migration(version) VALUES (5);

-- Version 6: 006_diarization.sql
ALTER TABLE processing_job ADD COLUMN IF NOT EXISTS is_diarization_requested boolean NOT NULL DEFAULT false;
INSERT INTO schema_migration(version) VALUES (6);

-- Version 7: 007_personal_sharing.sql
-- Existing PERSONAL memberships remain private until ADMIN explicitly grants access.
ALTER TABLE project_member ADD COLUMN personal_access_granted BOOLEAN NOT NULL DEFAULT false;
INSERT INTO schema_migration(version) VALUES (7);

-- Version 8: 008_companies.sql
-- Do not guess ownership for installations with legacy team data.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM project WHERE project_scope='TEAM') OR
    EXISTS(SELECT 1 FROM app_user WHERE user_role_code='MANAGER') THEN
  RAISE EXCEPTION 'Map legacy TEAM projects and MANAGER accounts to companies before applying migration 008';
 END IF;
END $$;

INSERT INTO ref.user_role VALUES ('COMPANY_OWNER','Chu cong ty') ON CONFLICT DO NOTHING;
CREATE TABLE company (
 company_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id UUID NOT NULL REFERENCES organization(organization_id),
 company_name VARCHAR(200) NOT NULL CHECK(length(trim(company_name))>0),
 owner_user_id UUID NOT NULL UNIQUE REFERENCES app_user(user_id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(organization_id,company_id),
 FOREIGN KEY(organization_id,owner_user_id) REFERENCES app_user(organization_id,user_id)
);
ALTER TABLE app_user
 ADD COLUMN company_id UUID,
 ADD COLUMN company_projects_enabled BOOLEAN NOT NULL DEFAULT true,
 ADD CONSTRAINT fk_user_company FOREIGN KEY(organization_id,company_id) REFERENCES company(organization_id,company_id),
 ADD CONSTRAINT uq_user_company UNIQUE(company_id,user_id);
ALTER TABLE company ADD CONSTRAINT fk_company_owner_membership
 FOREIGN KEY(company_id,owner_user_id) REFERENCES app_user(company_id,user_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE project ADD COLUMN company_id UUID,
 ADD CONSTRAINT fk_project_company FOREIGN KEY(organization_id,company_id) REFERENCES company(organization_id,company_id),
 ADD CONSTRAINT ck_project_company CHECK((project_scope='PERSONAL' AND company_id IS NULL) OR (project_scope='TEAM' AND company_id IS NOT NULL));
ALTER TABLE audit_log ADD COLUMN company_id UUID REFERENCES company(company_id);
CREATE INDEX ix_user_company ON app_user(company_id);
CREATE INDEX ix_project_company ON project(company_id,created_at DESC);
CREATE INDEX ix_audit_company ON audit_log(company_id,occurred_at DESC);
CREATE TRIGGER trg_company_updated BEFORE UPDATE ON company FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
ALTER TABLE company ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_company_workspace ON company USING(organization_id=fn_current_organization_id())
 WITH CHECK(organization_id=fn_current_organization_id());
GRANT SELECT,INSERT,UPDATE,DELETE ON company TO role_app_api;

CREATE OR REPLACE FUNCTION fn_member_same_org() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM project p JOIN app_user u ON u.organization_id=p.organization_id
  WHERE p.project_id=NEW.project_id AND u.user_id=NEW.user_id
  AND (p.project_scope='PERSONAL' OR (u.company_id=p.company_id AND u.company_projects_enabled))) THEN
  RAISE EXCEPTION 'Thanh vien phai cung cong ty va duoc phep tham gia du an';
 END IF;
 RETURN NEW;
END $$;
INSERT INTO schema_migration(version) VALUES (8);

-- Version 9: 009_multiple_media.sql
-- Each original keeps its own results; is_current on media remains the default selection.
ALTER TABLE transcript ADD COLUMN media_file_id UUID,
 ADD CONSTRAINT fk_transcript_media FOREIGN KEY(project_id,media_file_id) REFERENCES media_file(project_id,media_file_id);
ALTER TABLE speaker ADD COLUMN media_file_id UUID,
 ADD CONSTRAINT fk_speaker_media FOREIGN KEY(project_id,media_file_id) REFERENCES media_file(project_id,media_file_id);
ALTER TABLE export_file ADD COLUMN media_file_id UUID,
 ADD CONSTRAINT fk_export_media FOREIGN KEY(project_id,media_file_id) REFERENCES media_file(project_id,media_file_id);

UPDATE transcript t SET media_file_id=j.media_file_id FROM processing_job j WHERE t.job_id=j.job_id;
UPDATE transcript t SET media_file_id=m.media_file_id FROM media_file m
 WHERE t.project_id=m.project_id AND t.job_id IS NULL AND t.is_current AND m.is_current;

DROP INDEX uq_transcript_current_per_project;
CREATE OR REPLACE FUNCTION fn_single_current_transcript() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.media_file_id IS NULL THEN
  IF NEW.job_id IS NOT NULL THEN
   SELECT media_file_id INTO NEW.media_file_id FROM processing_job WHERE job_id=NEW.job_id;
  END IF;
 END IF;
 IF NEW.is_current THEN
  UPDATE transcript SET is_current=false WHERE project_id=NEW.project_id
   AND media_file_id IS NOT DISTINCT FROM NEW.media_file_id AND transcript_id<>NEW.transcript_id AND is_current;
 END IF;
 RETURN NEW;
END $$;
-- Preserve restored versions; only initialize sources without a current transcript.
UPDATE transcript t SET is_current=true FROM (
 SELECT DISTINCT ON(project_id,media_file_id) transcript_id FROM transcript candidate
 WHERE media_file_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM transcript selected WHERE selected.project_id=candidate.project_id
   AND selected.media_file_id=candidate.media_file_id AND selected.is_current
 )
 ORDER BY project_id,media_file_id,version_no DESC
) latest WHERE t.transcript_id=latest.transcript_id;
CREATE UNIQUE INDEX uq_transcript_current_source ON transcript(project_id,media_file_id) NULLS NOT DISTINCT WHERE is_current;

DROP INDEX uq_ocr_current;
UPDATE ocr_document SET is_current=false;
UPDATE ocr_document d SET is_current=true FROM (
 SELECT DISTINCT ON(project_id,media_file_id) ocr_document_id FROM ocr_document
 ORDER BY project_id,media_file_id,created_at DESC,ocr_document_id DESC
) latest WHERE d.ocr_document_id=latest.ocr_document_id;
CREATE UNIQUE INDEX uq_ocr_current_source ON ocr_document(project_id,media_file_id) WHERE is_current;

UPDATE speaker s SET media_file_id=links.media_file_id FROM (
 SELECT ts.speaker_id,(array_agg(DISTINCT t.media_file_id))[1] AS media_file_id
 FROM transcript_segment ts JOIN transcript t USING(transcript_id)
 WHERE ts.speaker_id IS NOT NULL GROUP BY ts.speaker_id
 HAVING count(DISTINCT t.media_file_id)=1 AND bool_and(t.media_file_id IS NOT NULL)
) links WHERE s.speaker_id=links.speaker_id;
UPDATE speaker s SET media_file_id=m.media_file_id FROM media_file m
 WHERE s.project_id=m.project_id AND m.is_current AND s.media_file_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM transcript_segment ts WHERE ts.speaker_id=s.speaker_id);
UPDATE export_file e SET media_file_id=t.media_file_id FROM transcript t WHERE e.transcript_id=t.transcript_id;
UPDATE export_file e SET media_file_id=d.media_file_id FROM audit_log a,ocr_document d
 WHERE e.source='ocr' AND a.action_name='EXPORT' AND a.change_detail->>'export_file_id'=e.export_file_id::text
 AND a.change_detail->>'ocr_document_id'=d.ocr_document_id::text AND d.project_id=e.project_id;
CREATE INDEX ix_transcript_media ON transcript(project_id,media_file_id);
CREATE INDEX ix_speaker_media ON speaker(project_id,media_file_id);
CREATE INDEX ix_export_media ON export_file(project_id,media_file_id);
INSERT INTO schema_migration(version) VALUES (9);

-- Version 10: 010_payments.sql
-- Adapted from docs.zip/008_payments.sql; 008 is already used by companies.
CREATE TABLE payment (
    payment_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL DEFAULT fn_current_organization_id() REFERENCES organization(organization_id),
    user_id UUID NOT NULL REFERENCES app_user(user_id),
    project_id UUID REFERENCES project(project_id) ON DELETE SET NULL,
    media_file_id UUID REFERENCES media_file(media_file_id) ON DELETE SET NULL,
    job_id UUID UNIQUE REFERENCES processing_job(job_id) ON DELETE SET NULL,
    job_options JSONB NOT NULL,
    amount BIGINT NOT NULL CHECK (amount >= 100),
    currency TEXT NOT NULL DEFAULT 'VND' CHECK (currency = 'VND'),
    order_info TEXT NOT NULL,
    vnp_txn_ref TEXT NOT NULL UNIQUE,
    payment_url TEXT NOT NULL,
    vnp_transaction_no TEXT,
    vnp_response_code TEXT,
    vnp_payment_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (vnp_payment_status IN ('PENDING', 'SUCCESS', 'FAILED')),
    vnp_pay_date TEXT,
    vnp_bank_code TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_payment_user_history ON payment(user_id, created_at DESC);
CREATE INDEX ix_payment_source ON payment(media_file_id);
ALTER TABLE payment ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_payment_tenant ON payment
    USING (organization_id = fn_current_organization_id())
    WITH CHECK (organization_id = fn_current_organization_id());
GRANT SELECT, INSERT, UPDATE ON payment TO role_app_api;
COMMENT ON TABLE payment IS 'VNPAY orders; server-priced processing options and IPN-confirmed status';
INSERT INTO schema_migration(version) VALUES (10);

-- Version 11: 011_resources.sql
CREATE TABLE resource_wallet (
    wallet_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL DEFAULT fn_current_organization_id() REFERENCES organization(organization_id),
    user_id UUID UNIQUE,
    company_id UUID UNIQUE,
    balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, wallet_id),
    CHECK ((user_id IS NOT NULL) <> (company_id IS NOT NULL)),
    FOREIGN KEY (organization_id,user_id) REFERENCES app_user(organization_id,user_id),
    FOREIGN KEY (organization_id,company_id) REFERENCES company(organization_id,company_id)
);

CREATE TABLE resource_daily_usage (
    organization_id UUID NOT NULL DEFAULT fn_current_organization_id() REFERENCES organization(organization_id),
    user_id UUID NOT NULL,
    usage_date DATE NOT NULL,
    used INTEGER NOT NULL DEFAULT 0 CHECK (used BETWEEN 0 AND 3),
    PRIMARY KEY (user_id,usage_date),
    FOREIGN KEY (organization_id,user_id) REFERENCES app_user(organization_id,user_id)
);

ALTER TABLE payment
    ADD COLUMN payment_kind TEXT NOT NULL DEFAULT 'PROCESSING' CHECK (payment_kind IN ('PROCESSING','TOPUP')),
    ADD COLUMN wallet_id UUID,
    ADD COLUMN package_code TEXT,
    ADD COLUMN credit_amount BIGINT,
    ADD COLUMN topup_request_id UUID,
    ADD CONSTRAINT uq_topup_request UNIQUE (user_id,topup_request_id),
    ADD CONSTRAINT fk_payment_wallet FOREIGN KEY (organization_id,wallet_id)
        REFERENCES resource_wallet(organization_id,wallet_id),
    ADD CONSTRAINT ck_payment_resources CHECK (
        (payment_kind='PROCESSING' AND wallet_id IS NULL AND package_code IS NULL AND credit_amount IS NULL AND topup_request_id IS NULL)
        OR (payment_kind='TOPUP' AND wallet_id IS NOT NULL AND package_code IS NOT NULL AND credit_amount>0
            AND credit_amount IS NOT NULL AND topup_request_id IS NOT NULL
            AND project_id IS NULL AND media_file_id IS NULL AND job_id IS NULL));

CREATE TABLE resource_entry (
    entry_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL DEFAULT fn_current_organization_id() REFERENCES organization(organization_id),
    wallet_id UUID NOT NULL,
    user_id UUID NOT NULL,
    payment_id UUID UNIQUE REFERENCES payment(payment_id),
    job_id UUID UNIQUE REFERENCES processing_job(job_id),
    entry_kind TEXT NOT NULL CHECK (entry_kind IN ('TOPUP','PROCESS','FREE')),
    amount BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (organization_id,wallet_id) REFERENCES resource_wallet(organization_id,wallet_id),
    FOREIGN KEY (organization_id,user_id) REFERENCES app_user(organization_id,user_id),
    CHECK ((entry_kind='TOPUP' AND amount>0 AND payment_id IS NOT NULL AND job_id IS NULL)
        OR (entry_kind='PROCESS' AND amount<0 AND job_id IS NOT NULL AND payment_id IS NULL)
        OR (entry_kind='FREE' AND amount=0 AND job_id IS NOT NULL AND payment_id IS NULL))
);
CREATE INDEX ix_resource_history ON resource_entry(wallet_id,created_at DESC);

ALTER TABLE resource_wallet ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_resource_wallet_tenant ON resource_wallet
    USING (organization_id=fn_current_organization_id()) WITH CHECK (organization_id=fn_current_organization_id());
ALTER TABLE resource_daily_usage ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_resource_daily_tenant ON resource_daily_usage
    USING (organization_id=fn_current_organization_id()) WITH CHECK (organization_id=fn_current_organization_id());
ALTER TABLE resource_entry ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_resource_entry_tenant ON resource_entry
    USING (organization_id=fn_current_organization_id()) WITH CHECK (organization_id=fn_current_organization_id());
GRANT SELECT,INSERT,UPDATE ON resource_wallet,resource_daily_usage TO role_app_api;
GRANT SELECT,INSERT ON resource_entry TO role_app_api;
COMMENT ON TABLE resource_wallet IS 'Durable Redis-points balance: personal or shared company wallet';
COMMENT ON TABLE resource_entry IS 'Append-only points ledger; one credit per payment and one usage per job';
INSERT INTO schema_migration(version) VALUES (11);

-- Version 12: 012_activity_logs.sql
GRANT DELETE ON audit_log TO role_app_api;
INSERT INTO schema_migration(version) VALUES (12);

-- Version 13: 013_email_challenges.sql
CREATE TABLE email_challenge (
    challenge_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL DEFAULT fn_current_organization_id() REFERENCES organization(organization_id),
    email TEXT NOT NULL,
    purpose TEXT NOT NULL CHECK (purpose IN ('REGISTER', 'PASSWORD_RESET')),
    user_id UUID REFERENCES app_user(user_id),
    full_name TEXT,
    password_hash TEXT,
    code_hash TEXT,
    delivery_id UUID,
    expires_at TIMESTAMPTZ,
    consumed_at TIMESTAMPTZ,
    failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
    sent_count INTEGER NOT NULL DEFAULT 0 CHECK (sent_count >= 0),
    window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_sent_at TIMESTAMPTZ,
    reset_token_hash TEXT,
    reset_expires_at TIMESTAMPTZ,
    UNIQUE (organization_id, email, purpose)
);
ALTER TABLE email_challenge ENABLE ROW LEVEL SECURITY;
CREATE POLICY pol_email_challenge_tenant ON email_challenge
    USING (organization_id = fn_current_organization_id())
    WITH CHECK (organization_id = fn_current_organization_id());
GRANT SELECT, INSERT, UPDATE ON email_challenge TO role_app_api;
INSERT INTO schema_migration(version) VALUES (13);

-- Version 14: 014_meeting_workflow.sql
ALTER TABLE minutes
    ADD COLUMN meeting_time TIME,
    ADD COLUMN participants TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN notes_text TEXT NOT NULL DEFAULT '';

ALTER TABLE action_item
    ADD COLUMN item_title VARCHAR(300),
    ALTER COLUMN action_item_status_code DROP NOT NULL,
    ALTER COLUMN action_item_status_code DROP DEFAULT;
INSERT INTO schema_migration(version) VALUES (14);

-- Version 15: 015_assistant.sql
CREATE TABLE assistant_conversation (
    conversation_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    user_id UUID NOT NULL,
    creation_request_id UUID,
    scope TEXT NOT NULL CHECK (scope IN ('SUPPORT', 'PROJECT')),
    project_id UUID,
    title TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days'),
    inflight_request_id UUID,
    inflight_until TIMESTAMPTZ,
    UNIQUE (user_id, creation_request_id),
    UNIQUE (organization_id, user_id, conversation_id),
    FOREIGN KEY (organization_id, user_id)
        REFERENCES app_user (organization_id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, project_id)
        REFERENCES project (organization_id, project_id) ON DELETE CASCADE,
    CHECK ((scope = 'PROJECT') = (project_id IS NOT NULL)),
    CHECK ((inflight_request_id IS NULL) = (inflight_until IS NULL))
);

CREATE INDEX assistant_conversation_owner_updated_idx
    ON assistant_conversation (organization_id, user_id, updated_at DESC);
CREATE INDEX assistant_conversation_expiry_idx ON assistant_conversation (expires_at);

CREATE TABLE assistant_message (
    message_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES assistant_conversation (conversation_id) ON DELETE CASCADE,
    request_id UUID NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    response_type TEXT CHECK (response_type IN ('ANSWER', 'CLARIFICATION', 'REFUSAL', 'ACTION_PROPOSAL', 'ERROR')),
    citations JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(citations) = 'array'),
    cards JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(cards) = 'array'),
    resource_bindings JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(resource_bindings) = 'array'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (conversation_id, request_id, role),
    CHECK ((role = 'assistant') = (response_type IS NOT NULL))
);

CREATE INDEX assistant_message_timeline_idx ON assistant_message (conversation_id, created_at);

CREATE TABLE assistant_action (
    action_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    user_id UUID NOT NULL,
    conversation_id UUID NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('create_project', 'update_project_metadata', 'soft_delete_project', 'restore_project')),
    project_id UUID,
    params JSONB NOT NULL CHECK (jsonb_typeof(params) = 'object'),
    snapshot JSONB NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
    status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'SUCCEEDED', 'REJECTED', 'EXPIRED', 'CANCELED')),
    result JSONB CHECK (result IS NULL OR jsonb_typeof(result) = 'object'),
    execution_request_id UUID,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '5 minutes'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (organization_id, user_id, conversation_id)
        REFERENCES assistant_conversation (organization_id, user_id, conversation_id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, project_id)
        REFERENCES project (organization_id, project_id) ON DELETE CASCADE,
    CHECK ((kind = 'create_project') = (project_id IS NULL)),
    CHECK ((status IN ('SUCCEEDED', 'REJECTED')) = (result IS NOT NULL AND execution_request_id IS NOT NULL))
);

CREATE INDEX assistant_action_conversation_idx ON assistant_action (organization_id, user_id, conversation_id);

CREATE TABLE assistant_generation_slot (
    slot_id INTEGER PRIMARY KEY DEFAULT 1 CHECK (slot_id = 1),
    lease_id UUID,
    lease_until TIMESTAMPTZ,
    CHECK ((lease_id IS NULL) = (lease_until IS NULL))
);
INSERT INTO assistant_generation_slot DEFAULT VALUES;

ALTER TABLE assistant_conversation ENABLE ROW LEVEL SECURITY;
CREATE POLICY assistant_conversation_tenant ON assistant_conversation
    USING (organization_id = fn_current_organization_id())
    WITH CHECK (organization_id = fn_current_organization_id());

ALTER TABLE assistant_message ENABLE ROW LEVEL SECURITY;
CREATE POLICY assistant_message_tenant ON assistant_message
    USING (EXISTS (SELECT 1 FROM assistant_conversation c WHERE c.conversation_id = assistant_message.conversation_id));

ALTER TABLE assistant_action ENABLE ROW LEVEL SECURITY;
CREATE POLICY assistant_action_tenant ON assistant_action
    USING (organization_id = fn_current_organization_id())
    WITH CHECK (organization_id = fn_current_organization_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON assistant_conversation, assistant_message, assistant_action TO role_app_api;
GRANT SELECT, UPDATE ON assistant_generation_slot TO role_app_api;
INSERT INTO schema_migration(version) VALUES (15);

-- Version 16: 016_vnpay_refunds.sql
ALTER TABLE payment
    ADD COLUMN refund_status TEXT CHECK (refund_status IN ('IN_REVIEW','PROCESSING','SUCCESS','FAILED')),
    ADD COLUMN refund_request_id UUID UNIQUE,
    ADD COLUMN refund_requested_by UUID,
    ADD COLUMN refund_response_id TEXT,
    ADD COLUMN refund_response_code TEXT,
    ADD COLUMN refund_transaction_no TEXT,
    ADD COLUMN refund_updated_at TIMESTAMPTZ,
    ADD CONSTRAINT fk_payment_refund_admin FOREIGN KEY (organization_id,refund_requested_by)
        REFERENCES app_user(organization_id,user_id),
    ADD CONSTRAINT ck_payment_refund CHECK (
        (refund_status IS NULL AND refund_request_id IS NULL AND refund_requested_by IS NULL AND refund_updated_at IS NULL)
        OR (refund_status IS NOT NULL AND refund_request_id IS NOT NULL AND refund_requested_by IS NOT NULL
            AND refund_updated_at IS NOT NULL AND vnp_payment_status='SUCCESS'));

ALTER TABLE resource_entry
    DROP CONSTRAINT resource_entry_payment_id_key,
    DROP CONSTRAINT resource_entry_entry_kind_check,
    DROP CONSTRAINT resource_entry_check,
    ADD CONSTRAINT uq_resource_entry_payment_kind UNIQUE (payment_id,entry_kind),
    ADD CONSTRAINT ck_resource_entry_amount CHECK (
        (entry_kind IN ('TOPUP','REFUND_RELEASE') AND amount>0 AND payment_id IS NOT NULL AND job_id IS NULL)
        OR (entry_kind='REFUND_DEBIT' AND amount<0 AND payment_id IS NOT NULL AND job_id IS NULL)
        OR (entry_kind='PROCESS' AND amount<0 AND job_id IS NOT NULL AND payment_id IS NULL)
        OR (entry_kind='FREE' AND amount=0 AND job_id IS NOT NULL AND payment_id IS NULL));
COMMENT ON TABLE resource_entry IS 'Append-only points ledger for top-ups, refund debits and releases, and job usage';
INSERT INTO schema_migration(version) VALUES (16);

-- Version 17: 017_voice_profiles.sql
CREATE TABLE voice_profile (
    voice_profile_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES project(project_id) ON DELETE CASCADE,
    media_file_id UUID NOT NULL REFERENCES media_file(media_file_id) ON DELETE CASCADE,
    display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
    start_ms INTEGER NOT NULL CHECK (start_ms >= 0),
    end_ms INTEGER NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT true,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','READY','FAILED')),
    registration_version INTEGER NOT NULL DEFAULT 1,
    embedding DOUBLE PRECISION[],
    encoder_version TEXT,
    error_message TEXT,
    created_by_user_id UUID REFERENCES app_user(user_id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (end_ms - start_ms BETWEEN 5000 AND 30000),
    CHECK (status <> 'READY' OR (embedding IS NOT NULL AND array_length(embedding, 1) = 256 AND encoder_version IS NOT NULL))
);
CREATE INDEX voice_profile_project_idx ON voice_profile(project_id);
ALTER TABLE voice_profile ENABLE ROW LEVEL SECURITY;
CREATE POLICY voice_profile_workspace ON voice_profile
    USING (EXISTS (SELECT 1 FROM project p WHERE p.project_id = voice_profile.project_id
                  AND p.organization_id = fn_current_organization_id()))
    WITH CHECK (EXISTS (SELECT 1 FROM project p WHERE p.project_id = voice_profile.project_id
                       AND p.organization_id = fn_current_organization_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON voice_profile TO role_app_api;

ALTER TABLE speaker
    ADD COLUMN voice_profile_id UUID REFERENCES voice_profile(voice_profile_id) ON DELETE SET NULL,
    ADD COLUMN voice_similarity DOUBLE PRECISION CHECK (voice_similarity BETWEEN 0 AND 1),
    ADD COLUMN name_source TEXT NOT NULL DEFAULT 'manual' CHECK (name_source IN ('manual','anonymous','profile'));
INSERT INTO schema_migration(version) VALUES (17);

-- Version 18: 018_job_stage_cancel.sql
INSERT INTO ref.stage_status(stage_status_code, description)
VALUES ('CANCELED', 'Da huy') ON CONFLICT DO NOTHING;

UPDATE job_stage s
SET stage_status_code = 'CANCELED', finished_at = GREATEST(j.finished_at, s.started_at)
FROM processing_job j
WHERE j.job_id = s.job_id AND j.job_status_code = 'CANCELED'
  AND s.stage_status_code IN ('PENDING', 'RUNNING');
INSERT INTO schema_migration(version) VALUES (18);

-- Version 19: 019_role_processing_allowance.sql
ALTER TABLE resource_daily_usage
    DROP CONSTRAINT resource_daily_usage_used_check,
    ADD CONSTRAINT resource_daily_usage_used_check CHECK (used BETWEEN 0 AND 5);
INSERT INTO schema_migration(version) VALUES (19);

-- Version 20: 020_admin_resources.sql
CREATE TABLE resource_package_override (
    organization_id UUID NOT NULL DEFAULT fn_current_organization_id() REFERENCES organization(organization_id),
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    audience TEXT NOT NULL CHECK (audience IN ('PERSONAL','BUSINESS')),
    package_kind TEXT NOT NULL CHECK (package_kind IN ('TOPUP','SERVICE')),
    amount_vnd BIGINT NOT NULL CHECK (amount_vnd BETWEEN 1000 AND 100000000),
    enabled BOOLEAN NOT NULL DEFAULT true,
    PRIMARY KEY (organization_id,code)
);
ALTER TABLE resource_package_override ENABLE ROW LEVEL SECURITY;
CREATE POLICY resource_package_tenant ON resource_package_override
    USING (organization_id=fn_current_organization_id()) WITH CHECK (organization_id=fn_current_organization_id());
GRANT SELECT,INSERT,UPDATE ON resource_package_override TO role_app_api;

ALTER TABLE resource_entry ADD COLUMN adjustment_request_id UUID,
    ADD COLUMN adjustment_actor_id UUID,
    ADD COLUMN adjustment_reason TEXT,
    ADD CONSTRAINT resource_adjustment_actor FOREIGN KEY (organization_id,adjustment_actor_id)
        REFERENCES app_user(organization_id,user_id),
    ADD CONSTRAINT resource_adjustment_request UNIQUE (organization_id,adjustment_request_id),
    DROP CONSTRAINT ck_resource_entry_amount;
ALTER TABLE resource_entry ADD CONSTRAINT ck_resource_entry_amount CHECK (
    (entry_kind='ADMIN_CREDIT' AND amount>0 AND payment_id IS NULL AND job_id IS NULL
        AND adjustment_request_id IS NOT NULL AND adjustment_actor_id IS NOT NULL AND adjustment_reason IS NOT NULL)
    OR (adjustment_request_id IS NULL AND adjustment_actor_id IS NULL AND adjustment_reason IS NULL AND (
        (entry_kind IN ('TOPUP','REFUND_RELEASE') AND amount>0 AND payment_id IS NOT NULL AND job_id IS NULL)
        OR (entry_kind='REFUND_DEBIT' AND amount<0 AND payment_id IS NOT NULL AND job_id IS NULL)
        OR (entry_kind='PROCESS' AND amount<0 AND job_id IS NOT NULL AND payment_id IS NULL)
        OR (entry_kind='FREE' AND amount=0 AND job_id IS NOT NULL AND payment_id IS NULL))));
INSERT INTO schema_migration(version) VALUES (20);

INSERT INTO organization(organization_id, organization_name)
VALUES ('01900000-0000-7000-8000-000000000001', 'Thanh Âm Workspace')
ON CONFLICT (organization_id) DO NOTHING;

COMMIT;
