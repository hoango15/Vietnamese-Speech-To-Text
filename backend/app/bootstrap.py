"""Run once with a migration owner; never reset an existing database."""
import argparse
from getpass import getpass
from pathlib import Path
import psycopg
from .core import config
from .core.security import hash_password
from .api.auth import valid_password


def migrate():
    root = Path(__file__).resolve().parents[2]
    with psycopg.connect(config.MIGRATION_DATABASE_URL, autocommit=True) as conn:
        conn.execute('CREATE TABLE IF NOT EXISTS schema_migration(version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now())')
        conn.execute("SELECT pg_advisory_lock(72363411)")
        try:
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=1').fetchone():
                if conn.execute("SELECT to_regclass('public.app_user')").fetchone()[0]:
                    # The provided v2 SQL may already have been applied by its owner.
                    if not conn.execute("SELECT to_regclass('public.refresh_token')").fetchone()[0]:
                        raise RuntimeError('Database hiện có chưa phải schema v2; hãy sao lưu và nâng cấp trước.')
                else:
                    conn.execute((root / 'database' / 'stt_full_database_v2.sql').read_text(encoding='utf-8'))
                conn.execute('INSERT INTO schema_migration(version) VALUES (1)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=2').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/002_workspace.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (2)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=3').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/003_session_families.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (3)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=4').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/004_personal_projects.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (4)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=5').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/005_listening.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (5)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=6').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/006_diarization.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (6)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=7').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/007_personal_sharing.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (7)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=8').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/008_companies.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (8)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=9').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/009_multiple_media.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (9)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=10').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/010_payments.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (10)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=11').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/011_resources.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (11)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=12').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/012_activity_logs.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (12)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=13').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/013_email_challenges.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (13)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=14').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/014_meeting_workflow.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (14)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=15').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/015_assistant.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (15)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=16').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/016_vnpay_refunds.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (16)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=17').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/017_voice_profiles.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (17)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=18').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/018_job_stage_cancel.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (18)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=19').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/019_role_processing_allowance.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (19)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=20').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/020_admin_resources.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (20)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=21').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/021_project_trash.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (21)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=22').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/022_auto_project_language.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (22)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=23').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/023_transcript_language.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (23)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=24').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/024_cancel_job_resources.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (24)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=25').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/025_user_avatar.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (25)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=26').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/026_assistant_message_edit_attachment.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (26)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=27').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/027_glossary_company_scope.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (27)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=28').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/028_file_trash.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (28)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=29').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/029_workspace_season.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (29)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=30').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/030_mid_autumn.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (30)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=31').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/031_job_notifications.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (31)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=32').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/032_bilingual_segments.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (32)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=33').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/033_email_delivery.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (33)')
            if not conn.execute('SELECT 1 FROM schema_migration WHERE version=34').fetchone():
                with conn.transaction():
                    conn.execute((root / 'backend/migrations/034_project_manager.sql').read_text(encoding='utf-8'))
                    conn.execute('INSERT INTO schema_migration(version) VALUES (34)')
            conn.execute('''INSERT INTO organization(organization_id,organization_name) VALUES (%s,'Thanh Âm Workspace')
                         ON CONFLICT(organization_id) DO NOTHING''', (config.ORGANIZATION_ID,))
        finally:
            conn.execute('SELECT pg_advisory_unlock(72363411)')


def create_admin(email, name, password):
    from pydantic import TypeAdapter, EmailStr
    email = str(TypeAdapter(EmailStr).validate_python(email)).lower()
    valid_password(password)
    with psycopg.connect(config.MIGRATION_DATABASE_URL) as conn:
        conn.execute('''INSERT INTO app_user(organization_id,email,full_name,password_hash,user_role_code)
            VALUES (%s,%s,%s,%s,'ADMIN')''', (config.ORGANIZATION_ID, email, name, hash_password(password)))


def provision_login():
    import os
    from psycopg import sql
    password=os.environ.get('APP_DB_PASSWORD','')
    if len(password)<16:raise RuntimeError('APP_DB_PASSWORD cần ít nhất 16 ký tự')
    with psycopg.connect(config.MIGRATION_DATABASE_URL) as conn:
        if not conn.execute("SELECT 1 FROM pg_roles WHERE rolname='thanh_am_api'").fetchone():
            conn.execute('CREATE ROLE thanh_am_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS')
        conn.execute(sql.SQL('ALTER ROLE thanh_am_api PASSWORD {}').format(sql.Literal(password)))
        conn.execute('GRANT role_app_api TO thanh_am_api')


if __name__ == '__main__':
    import sys
    sys.stdout.reconfigure(encoding='utf-8')
    parser = argparse.ArgumentParser()
    parser.add_argument('command', choices=['migrate','admin','provision'])
    parser.add_argument('--email')
    parser.add_argument('--name', default='Quản trị viên')
    args = parser.parse_args()
    if args.command == 'provision':
        migrate();provision_login()
        print('Database và tài khoản API đã sẵn sàng.')
    elif args.command == 'migrate':
        migrate()
        print('Database đã được cập nhật; dữ liệu hiện có được giữ lại.')
    else:
        if not args.email:
            parser.error('--email bắt buộc')
        password = getpass('Mật khẩu admin: ')
        if password != getpass('Nhập lại mật khẩu: '):
            parser.error('Mật khẩu xác nhận không khớp')
        create_admin(args.email, args.name, password)
        print('Đã tạo admin. Không ghi mật khẩu vào log.')
