# Microservicio OCR local (RapidOCR sobre CPU).
# Imagen liviana (~500 MB) y sin GPUs ni APIs externas.
FROM python:3.11-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py .

EXPOSE 8090

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8090"]
