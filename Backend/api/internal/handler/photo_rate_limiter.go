package handler

import (
	"sync"
	"time"
)

// photoRateLimiter acota la lectura de fotos por usuario (ventana deslizante):
// evita agotar la API de visión con bucles, dobles clics o scripts. Simple a
// propósito: sin dependencias ni persistencia, suficiente para el flujo real.
type photoRateLimiter struct {
	mu      sync.Mutex
	windows map[string][]time.Time
	limit   int
	window  time.Duration
}

func newPhotoRateLimiter(limit int, window time.Duration) *photoRateLimiter {
	return &photoRateLimiter{
		windows: make(map[string][]time.Time),
		limit:   limit,
		window:  window,
	}
}

// allow registra el intento y dice si pasa del límite.
func (l *photoRateLimiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := time.Now()
	cutoff := now.Add(-l.window)
	kept := l.windows[key][:0]
	for _, at := range l.windows[key] {
		if at.After(cutoff) {
			kept = append(kept, at)
		}
	}
	if len(kept) >= l.limit {
		l.windows[key] = kept
		return false
	}
	l.windows[key] = append(kept, now)
	return true
}

// photoLimiter: máximo 20 lecturas de fotos por minuto y usuario.
var photoLimiter = newPhotoRateLimiter(20, time.Minute)
