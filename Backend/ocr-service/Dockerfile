# Microservicio OCR local (RapidOCR sobre CPU).
# Imagen liviana (~500 MB) y sin GPUs ni APIs externas.
FROM python:3.11-slim

WORKDIR /app

# Librerías del sistema que necesita OpenCV (cv2) para arrancar en slim.
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    libxcb1 \
    libx11-6 \
    libsm6 \
    libxext6 \
    libxrender1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py .

EXPOSE 8090

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8090"]
