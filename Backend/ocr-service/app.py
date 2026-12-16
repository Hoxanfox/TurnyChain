"""
Microservicio de OCR local para TurnyChain.

Recibe una foto (ticket de báscula, planilla marcada, etiqueta de bolsa) y
devuelve el texto reconocido. Usa RapidOCR (modelos de PaddleOCR en ONNX):
precisión alta, funciona en CPU y sin depender de APIs pagas.

Endpoints:
  GET  /health -> {"status": "ok"}
  POST /ocr    -> multipart con campo "image" (o "file") -> {"lines": [...], "text": "..."}
"""
import io

from fastapi import FastAPI, File, HTTPException, UploadFile
from PIL import Image
from rapidocr_onnxruntime import RapidOCR

app = FastAPI(title="TurnyChain OCR", version="1.0")
engine = RapidOCR()


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "engine": "rapidocr"}


@app.post("/ocr")
async def ocr(file: UploadFile = File(...)) -> dict:
    if file.content_type and not file.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Se requiere una imagen")

    data = await file.read()
    try:
        img = Image.open(io.BytesIO(data)).convert("RGB")
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="Imagen invalida") from exc

    result, _ = engine(img)

    lines = []
    if result:
        for _box, text, score in result:
            lines.append({"text": str(text), "score": float(score)})

    return {
        "lines": lines,
        "text": "\n".join(line["text"] for line in lines),
    }
