FROM python:3.13-slim

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 REPLAY_DATA_DIR=/data

COPY backend/requirements.txt backend/requirements.txt
RUN python -m pip install --no-cache-dir -r backend/requirements.txt
COPY backend/ backend/
COPY frontend/ frontend/

CMD ["gunicorn", "--bind", "0.0.0.0:8080", "--threads", "4", "backend.app:app"]
