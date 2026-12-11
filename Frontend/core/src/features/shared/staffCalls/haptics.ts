// Hápticos de los llamados: vibración del dispositivo y un "ding" corto.
//
// La vibración usa la Vibration API (funciona en Android Chrome; en iOS Safari
// no vibra, así que el sonido y la notificación visual son el respaldo).
// El audio se habilita tras el primer gesto del usuario por la política de
// autoplay de los navegadores.

let audioCtx: AudioContext | null = null;

/** Patrones de vibración por tipo de llamado (milisegundos). */
export const CALL_VIBRATION_PATTERNS: Record<string, number[]> = {
  call: [300, 120, 300, 120, 500],
  help: [500, 120, 500, 120, 500, 120, 500],
  payment: [200, 80, 200, 80, 200, 80, 400],
  custom: [300, 120, 300, 120, 500],
};

/** vibrate dispara el patrón de vibración del llamado (si el dispositivo lo permite). */
export function vibrateForCall(kind = 'call'): void {
  const pattern = CALL_VIBRATION_PATTERNS[kind] ?? CALL_VIBRATION_PATTERNS.call;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Silencioso: algunos navegadores no soportan vibración.
  }
}

/** ensureAudioContext crea/reutiliza el contexto de audio tras un gesto del usuario. */
function ensureAudioContext(): AudioContext | null {
  try {
    if (!audioCtx) {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      audioCtx = new Ctor();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    return audioCtx;
  } catch {
    return null;
  }
}

/** playChime reproduce un "ding" corto y discreto para avisar de un llamado. */
export function playChime(): void {
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const notes = [880, 1174.66]; // A5, D6
  const now = ctx.currentTime;

  notes.forEach((freq, index) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + index * 0.12);

    const start = now + index * 0.12;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.3);
  });
}

/** notifyCall ejecuta vibración + sonido para un llamado entrante. */
export function notifyCall(kind = 'call'): void {
  vibrateForCall(kind);
  playChime();
}
