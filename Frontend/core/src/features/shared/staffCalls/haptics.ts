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

let unlockInstalled = false;

/**
 * primeAudioOnFirstGesture desbloquea el AudioContext en el primer gesto del
 * usuario (política de autoplay de los navegadores). Sin esto, el primer
 * llamado puede no sonar aunque el teléfono esté en volumen: el navegador
 * bloquea el audio si todavía no hubo ningún clic/toque en la página.
 */
export function primeAudioOnFirstGesture(): void {
  if (unlockInstalled || typeof window === 'undefined') return;
  unlockInstalled = true;

  const unlock = () => {
    const ctx = ensureAudioContext();
    if (ctx) {
      // Blip casi inaudible: algunos navegadores exigen reproducir algo
      // dentro del gesto para dar por desbloqueado el audio.
      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        gain.gain.value = 0.0001;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.05);
      } catch {
        // Silencioso: lo importante es que el contexto quede activo.
      }
    }
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('touchstart', unlock);
    window.removeEventListener('keydown', unlock);
  };

  window.addEventListener('pointerdown', unlock);
  window.addEventListener('touchstart', unlock);
  window.addEventListener('keydown', unlock);
}

/**
 * playTrumpet reproduce una fanfarria corta de trompeta (suave) para avisar
 * de un llamado. El timbre se sintetiza con un diente de sierra + filtro
 * pasabajos con envolvente (tipo "brass"), vibrato ligero y volumen bajo:
 * suena como una trompeta sin ser duro ni estridente.
 */
export function playTrumpet(): void {
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;

  // Fanfarria de 3 notas ascendentes (Sol4 → Do5 → Mi5), como un toque de trompeta.
  const fanfare: Array<{ freq: number; start: number; duration: number }> = [
    { freq: 392.0, start: 0, duration: 0.2 },
    { freq: 523.25, start: 0.2, duration: 0.2 },
    { freq: 659.25, start: 0.4, duration: 0.7 },
  ];

  const master = ctx.createGain();
  master.gain.value = 0.12; // volumen general suave
  master.connect(ctx.destination);

  fanfare.forEach(({ freq, start, duration }) => {
    const t = now + start;

    // Oscilador principal (diente de sierra = armónicos de metal).
    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.setValueAtTime(freq, t);

    // Octava arriba en triángulo, aporta brillo sin aspereza.
    const shimmer = ctx.createOscillator();
    shimmer.type = 'triangle';
    shimmer.frequency.setValueAtTime(freq * 2, t);
    const shimmerGain = ctx.createGain();
    shimmerGain.gain.value = 0.22;

    // Filtro pasabajos con envolvente: abre rápido al ataque y cierra al final,
    // que es lo que le da el carácter de trompeta.
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 1;
    filter.frequency.setValueAtTime(freq * 2, t);
    filter.frequency.linearRampToValueAtTime(freq * 5, t + 0.06);
    filter.frequency.linearRampToValueAtTime(freq * 2.5, t + duration);

    // Envolvente de amplitud: ataque corto pero no seco, caída suave.
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(0.8, t + 0.05);
    amp.gain.setValueAtTime(0.8, t + duration * 0.55);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + duration);

    // Vibrato leve, típico de quien sopla una trompeta.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.5;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = freq * 0.006;
    lfo.connect(lfoGain);
    lfoGain.connect(saw.frequency);
    lfoGain.connect(shimmer.frequency);

    saw.connect(filter);
    shimmer.connect(shimmerGain);
    shimmerGain.connect(filter);
    filter.connect(amp);
    amp.connect(master);

    saw.start(t);
    saw.stop(t + duration + 0.05);
    shimmer.start(t);
    shimmer.stop(t + duration + 0.05);
    lfo.start(t);
    lfo.stop(t + duration + 0.05);
  });
}

/** playChime se mantiene como alias por compatibilidad. */
export const playChime = playTrumpet;

/** notifyCall ejecuta vibración + trompeta para un llamado entrante. */
export function notifyCall(kind = 'call'): void {
  vibrateForCall(kind);
  playTrumpet();
}
