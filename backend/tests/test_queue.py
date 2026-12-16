"""Exercise the real Celery Redis transport without running a user job."""
import os
import unittest
from uuid import uuid4


@unittest.skipUnless(os.getenv('TEST_REDIS_URL'), 'Set TEST_REDIS_URL to run the real queue smoke test')
class QueueTransportTests(unittest.TestCase):
    def test_api_can_publish_a_job_to_redis(self):
        from app.worker import celery, process_job
        name = 'transport-test-' + uuid4().hex
        job_id = str(uuid4())
        with celery.connection_for_write(url=os.environ['TEST_REDIS_URL']) as connection:
            channel = connection.channel()
            try:
                process_job.apply_async(args=[job_id], task_id=job_id, queue=name,
                                       connection=connection, retry=False)
                message = channel.basic_get(queue=name)
                self.assertIsNotNone(message)
                self.assertEqual(message.headers['task'], 'thanh_am.process_job')
                self.assertEqual(message.payload[0], [job_id])
                message.ack()
            finally:
                channel.queue_delete(name)


if __name__ == '__main__':
    unittest.main()
