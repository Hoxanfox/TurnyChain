package handler

import (
	"testing"
	"time"
)

func TestPhotoRateLimiterAllowsBurstThenBlocks(t *testing.T) {
	limiter := newPhotoRateLimiter(2, time.Minute)

	if !limiter.allow("usuario-1") {
		t.Fatal("el primer intento debe pasar")
	}
	if !limiter.allow("usuario-1") {
		t.Fatal("el segundo intento debe pasar")
	}
	if limiter.allow("usuario-1") {
		t.Fatal("el tercer intento debe bloquearse")
	}
	if !limiter.allow("usuario-2") {
		t.Fatal("otro usuario no debe verse afectado por la ventana de otro")
	}
}
