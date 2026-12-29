"""Clean up expired uploads and projects in the trash."""
import argparse
import logging
import time

import psycopg

from .core import config
from .core.db import all_rows, connection
from .services.project_trash import cleanup_project_files, purge_expired_projects

logger = logging.getLogger(__name__)


def cleanup():
    removed = 0
    with connection() as conn:
        rows = all_rows(conn, """SELECT upload_id, storage_key FROM upload_session
            WHERE upload_status_code IN ('INITIATED', 'UPLOADING') AND expires_at <= now()
            ORDER BY expires_at LIMIT 256 FOR UPDATE SKIP LOCKED""")
        for row in rows:
            try:
                path = config.storage_path(row['storage_key'])
                if path.parent != config.storage_path('uploads'):
                    raise ValueError('Not an upload staging file')
                path.unlink(missing_ok=True)
            except (OSError, ValueError) as error:
                logger.warning('Upload cleanup deferred for %s (%s)', row['upload_id'], type(error).__name__)
                continue
            conn.execute("UPDATE upload_session SET upload_status_code='EXPIRED' WHERE upload_id=%s", (row['upload_id'],))
            removed += 1
    return removed


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--continuous', action='store_true')
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    while True:
        try:
            count = cleanup()
            if count:
                logger.info('Expired upload files cleared: %d', count)
        except psycopg.Error as error:
            if not args.continuous:
                raise
            logger.warning('Upload cleanup deferred (%s)', type(error).__name__)
        for task in (purge_expired_projects, cleanup_project_files):
            try:
                task()
            except psycopg.Error as error:
                if not args.continuous:
                    raise
                logger.warning('%s deferred (%s)', task.__name__, type(error).__name__)
        if not args.continuous:
            break
        time.sleep(60)
