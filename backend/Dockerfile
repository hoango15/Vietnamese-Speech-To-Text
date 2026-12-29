FROM python:3.12-slim AS runtime
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources && apt-get update && apt-get install -y --no-install-recommends ffmpeg tesseract-ocr tesseract-ocr-vie tesseract-ocr-eng fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace
COPY backend/requirements.txt /tmp/requirements.txt
ENV PIP_DEFAULT_TIMEOUT=120
RUN pip install --no-cache-dir -r /tmp/requirements.txt
ENV PYTHONPATH=/workspace/backend
RUN useradd --create-home app && mkdir -p /data /models && chown app:app /data /models

FROM runtime AS base
COPY database/stt_full_database_v2.sql ./database/
COPY backend ./backend
USER app
WORKDIR /workspace/backend
CMD ["uvicorn","app.main:app","--host","0.0.0.0","--port","8000"]

FROM runtime AS worker
ENV OMP_NUM_THREADS=2
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev && rm -rf /var/lib/apt/lists/*
COPY backend/requirements-worker.txt /tmp/requirements-worker.txt
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu && pip install --no-cache-dir -r /tmp/requirements-worker.txt
COPY database/stt_full_database_v2.sql ./database/
COPY backend ./backend
USER app
WORKDIR /workspace/backend
CMD ["celery","-A","app.worker:celery","worker","--loglevel=info"]

