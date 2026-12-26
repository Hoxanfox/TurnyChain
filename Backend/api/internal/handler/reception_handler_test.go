package handler

import (
	"bytes"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/service"
	"github.com/gofiber/fiber/v2"
)

type visionServiceStub struct {
	err error
}

func (s visionServiceStub) AnalyzePhoto(string, io.Reader) (*service.PhotoAnalysis, error) {
	return nil, s.err
}

func TestAnalyzePhotoMapsInvalidImageToBadRequest(t *testing.T) {
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	part, err := writer.CreateFormFile("photo", "receipt.jpg")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write([]byte("invalid image")); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}

	app := fiber.New()
	handler := NewReceptionHandler(nil, visionServiceStub{err: errors.Join(service.ErrInvalidPhoto, errors.New("bad image"))})
	app.Post("/receptions/analyze-photo", handler.AnalyzePhoto)

	req := httptest.NewRequest(http.MethodPost, "/receptions/analyze-photo", body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	resp, err := app.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected status %d, got %d", http.StatusBadRequest, resp.StatusCode)
	}
}
