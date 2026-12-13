FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DATA_DIR=/data RUN_WORKER=0
RUN apt-get update && apt-get install -y --no-install-recommends ghostscript ocrmypdf tesseract-ocr-chi-sim tesseract-ocr-eng fonts-noto-cjk && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir --no-compile -r requirements.txt
COPY backend/app ./app
COPY frontend/dist /app/frontend/dist
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/api/health')"
CMD ["uvicorn","app.main:app","--host","0.0.0.0","--port","8765"]
