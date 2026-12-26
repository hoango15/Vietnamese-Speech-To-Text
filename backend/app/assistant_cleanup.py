"""Run daily: python -m app.assistant_cleanup. Retains business audit records."""
import argparse
import logging
import time

import psycopg

from .core.db import connection


def cleanup():
    with connection() as conn:
        expired = conn.execute('DELETE FROM assistant_conversation WHERE expires_at<clock_timestamp()').rowcount
        conn.execute("UPDATE assistant_action SET status='EXPIRED' WHERE status='PENDING' AND expires_at<clock_timestamp()")
    return expired


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--daily', action='store_true', help='Run every 24 hours; retry database errors after one minute')
    args = parser.parse_args()
    if not args.daily:
        print(f'Expired assistant conversations deleted: {cleanup()}')
    else:
        logging.basicConfig(level=logging.INFO)
        while True:
            try:
                logging.info('assistant_cleanup conversations_deleted=%d', cleanup())
                delay = 86400
            except psycopg.Error as error:
                logging.error('assistant_cleanup failed type=%s', type(error).__name__)
                delay = 60
            time.sleep(delay)
