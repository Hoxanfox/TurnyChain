
// =================================================================
// ARCHIVO 6: /internal/service/category_service.go
// =================================================================
package service

import (
	"fmt"
	"io"
	"mime/multipart"
	"os"
	"path/filepath"
	"strings"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/repository"
	"github.com/google/uuid"
)

type CategoryService interface {
	Create(name string, stationID *uuid.UUID, tracksStock bool) (*domain.Category, error)
	GetAll() ([]domain.Category, error)
	Update(id uuid.UUID, name string, stationID *uuid.UUID, tracksStock bool) (*domain.Category, error)
	Delete(id uuid.UUID) error
	UploadImage(id uuid.UUID, file *multipart.FileHeader) (*domain.Category, error)
}

type categoryService struct { repo repository.CategoryRepository }
func NewCategoryService(repo repository.CategoryRepository) CategoryService { return &categoryService{repo: repo} }

func (s *categoryService) Create(name string, stationID *uuid.UUID, tracksStock bool) (*domain.Category, error) { return s.repo.Create(name, stationID, tracksStock) }
func (s *categoryService) GetAll() ([]domain.Category, error) { return s.repo.GetAll() }
func (s *categoryService) Update(id uuid.UUID, name string, stationID *uuid.UUID, tracksStock bool) (*domain.Category, error) { return s.repo.Update(id, name, stationID, tracksStock) }
func (s *categoryService) Delete(id uuid.UUID) error { return s.repo.Delete(id) }

// UploadImage guarda la imagen de la categoría en ./uploads/categories y
// actualiza su URL (mismo esquema que las imágenes de los items del menú).
func (s *categoryService) UploadImage(id uuid.UUID, file *multipart.FileHeader) (*domain.Category, error) {
	if file == nil {
		return nil, fmt.Errorf("image file is required")
	}
	ext := strings.ToLower(filepath.Ext(file.Filename))
	if ext != ".jpg" && ext != ".jpeg" && ext != ".png" && ext != ".webp" {
		return nil, fmt.Errorf("image must be JPG, PNG or WebP")
	}
	if file.Size > 5*1024*1024 {
		return nil, fmt.Errorf("image must be smaller than 5 MB")
	}

	src, err := file.Open()
	if err != nil {
		return nil, err
	}
	defer src.Close()

	uploadDir := filepath.Join("uploads", "categories")
	if err := os.MkdirAll(uploadDir, os.ModePerm); err != nil {
		return nil, err
	}
	filename := id.String() + ext
	// Limpia versiones anteriores con otra extensión.
	for _, oldExt := range []string{".jpg", ".jpeg", ".png", ".webp"} {
		_ = os.Remove(filepath.Join(uploadDir, id.String()+oldExt))
	}
	dst, err := os.Create(filepath.Join(uploadDir, filename))
	if err != nil {
		return nil, err
	}
	defer dst.Close()
	if _, err := io.Copy(dst, src); err != nil {
		return nil, err
	}

	imageURL := "/api/static/categories/" + filename
	return s.repo.SetImage(id, imageURL)
}
