package service

import (
	"crypto/sha256"
	"encoding/hex"
	"sync"
)

// analysisCache guarda lecturas recientes por hash de imagen + configuración:
// la misma foto no se paga dos veces ni se vuelve a esperar. Es un caché
// caliente (en memoria, acotado en entradas), no un almacén: se pierde al
// reiniciar y eso está bien.
type analysisCache struct {
	mu      sync.Mutex
	entries map[string]PhotoAnalysis
	order   []string
	max     int
}

func newAnalysisCache(max int) *analysisCache {
	if max <= 0 {
		max = 100
	}
	return &analysisCache{
		entries: make(map[string]PhotoAnalysis, max),
		order:   make([]string, 0, max),
		max:     max,
	}
}

// key identifica la foto dentro de una configuración de motor concreta: si
// cambia el modelo o el modo, la lectura se vuelve a hacer.
func (c *analysisCache) key(image []byte, config string) string {
	sum := sha256.New()
	sum.Write(image)
	sum.Write([]byte(config))
	return hex.EncodeToString(sum.Sum(nil))
}

// Get devuelve una copia del análisis guardado (el resultado del caché nunca
// se comparte con quien lo consume).
func (c *analysisCache) Get(key string) (PhotoAnalysis, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	analysis, ok := c.entries[key]
	if !ok {
		return PhotoAnalysis{}, false
	}
	analysis.Weighings = append([]PhotoWeighing(nil), analysis.Weighings...)
	return analysis, true
}

// Put guarda el análisis y expulsa el más antiguo si se pasa del límite.
func (c *analysisCache) Put(key string, analysis PhotoAnalysis) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, exists := c.entries[key]; !exists {
		if len(c.order) >= c.max {
			oldest := c.order[0]
			c.order = c.order[1:]
			delete(c.entries, oldest)
		}
		c.order = append(c.order, key)
	}
	analysis.Weighings = append([]PhotoWeighing(nil), analysis.Weighings...)
	c.entries[key] = analysis
}
