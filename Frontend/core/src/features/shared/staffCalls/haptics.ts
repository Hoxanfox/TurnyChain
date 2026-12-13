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

// ---------------------------------------------------------------------------
// Bus de salida y corte de reproducción
//
// Todos los tonos pasan por un "bus" (gain maestro) para poder silenciarlos
// al instante cuando el llamado se contesta: si el usuario responde rápido,
// no escucha el resto; si no contesta, el tono suena hasta el final.
// ---------------------------------------------------------------------------

let busGain: GainNode | null = null;
let currentAudio: HTMLAudioElement | null = null;
let customRingtoneUrl = '';

function ringtoneBus(ctx: AudioContext): GainNode {
  if (!busGain || busGain.context !== ctx) {
    busGain = ctx.createGain();
    busGain.gain.value = 1;
    busGain.connect(ringtoneBus(ctx));
  }
  return busGain;
}

function resetBus(): void {
  if (busGain && audioCtx) {
    const t = audioCtx.currentTime;
    busGain.gain.cancelScheduledValues(t);
    busGain.gain.setValueAtTime(1, t);
  }
}

function stopHtmlAudio(): void {
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.currentTime = 0;
    } catch {
      // Silencioso.
    }
    currentAudio = null;
  }
}

/** stopRingtone corta el ringtone en curso (audio propio o sintetizado). */
export function stopRingtone(): void {
  stopHtmlAudio();
  if (busGain && audioCtx) {
    const t = audioCtx.currentTime;
    busGain.gain.cancelScheduledValues(t);
    busGain.gain.setValueAtTime(busGain.gain.value, t);
    busGain.gain.linearRampToValueAtTime(0.0001, t + 0.03);
  }
}

/** setCustomRingtoneUrl define el audio propio subido desde el admin. */
export function setCustomRingtoneUrl(url: string): void {
  customRingtoneUrl = url;
}

/** getCustomRingtoneUrl devuelve el audio propio configurado ('' si no hay). */
export function getCustomRingtoneUrl(): string {
  return customRingtoneUrl;
}

/**
 * playCustomRingtone reproduce un audio propio (mp3/wav/ogg...) tal cual, con
 * la duración que tenga el archivo.
 */
export function playCustomRingtone(url: string): void {
  stopRingtone();
  resetBus();
  try {
    const audio = new Audio(url);
    audio.volume = 0.9;
    audio.onended = () => {
      if (currentAudio === audio) currentAudio = null;
    };
    currentAudio = audio;
    void audio.play().catch(() => {
      // Sin permiso de audio o archivo faltante: se ignora.
    });
  } catch {
    // Silencioso.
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
        gain.connect(ringtoneBus(ctx));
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
  master.connect(ringtoneBus(ctx));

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

/** playChimeSound: dos notas cálidas tipo "ding" discreto (~0,5 s). */
export function playChimeSound(): void {
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const notes = [659.25, 880]; // E5, A5
  const now = ctx.currentTime;

  notes.forEach((freq, index) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + index * 0.14);

    const start = now + index * 0.14;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.16, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.32);

    osc.connect(gain);
    gain.connect(ringtoneBus(ctx));
    osc.start(start);
    osc.stop(start + 0.35);
  });
}

/** playBellSound: timbre tipo puerta con cola larga (~1,2 s). */
export function playBellSound(): void {
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const base = 659.25; // E5

  // Dos parciales con decaimiento distinto = timbre de campana.
  const partials = [
    { ratio: 1, gain: 0.16, decay: 1.1 },
    { ratio: 2.76, gain: 0.06, decay: 0.7 },
    { ratio: 5.4, gain: 0.02, decay: 0.35 },
  ];

  partials.forEach(({ ratio, gain: peak, decay }) => {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(base * ratio, now);

    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.exponentialRampToValueAtTime(peak, now + 0.015);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + decay);

    osc.connect(amp);
    amp.connect(ringtoneBus(ctx));
    osc.start(now);
    osc.stop(now + decay + 0.05);
  });
}

/** playDigitalSound: arpegio tipo marimba moderna (~0,7 s). */
export function playDigitalSound(): void {
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const notes = [523.25, 659.25, 783.99, 1046.5]; // Do5, Mi5, Sol5, Do6
  const now = ctx.currentTime;

  notes.forEach((freq, index) => {
    const start = now + index * 0.09;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, start);

    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.exponentialRampToValueAtTime(0.16, start + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + 0.3);

    osc.connect(amp);
    amp.connect(ringtoneBus(ctx));
    osc.start(start);
    osc.stop(start + 0.33);
  });
}

/** playAlarmSound: dos tonos alternos tipo llamada de teléfono (~1,4 s). */
export function playAlarmSound(): void {
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const tones = [
    { freq: 440, start: 0, duration: 0.32 },
    { freq: 587.33, start: 0.36, duration: 0.32 },
    { freq: 440, start: 0.72, duration: 0.32 },
    { freq: 587.33, start: 1.08, duration: 0.32 },
  ];

  tones.forEach(({ freq, start, duration }) => {
    const t = now + start;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    const filter = ctx.createBiquadFilter();

    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, t);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1600, t);

    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(0.11, t + 0.02);
    amp.gain.setValueAtTime(0.11, t + duration - 0.05);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + duration);

    osc.connect(filter);
    filter.connect(amp);
    amp.connect(ringtoneBus(ctx));
    osc.start(t);
    osc.stop(t + duration + 0.05);
  });
}

/**
 * playChristmasSound: motivo de "Jingle Bells" con timbre de campana
 * (Mi Mi Mi | Mi Mi Mi | Mi Sol Do Re Mi) — alegre y reconocible (~2 s).
 */
export function playChristmasSound(): void {
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const E5 = 659.25;
  const G5 = 783.99;
  const C5 = 523.25;
  const D5 = 587.33;

  // [frecuencia, inicio, duración]
  const melody: Array<[number, number, number]> = [
    [E5, 0, 0.13], [E5, 0.13, 0.13], [E5, 0.26, 0.26],
    [E5, 0.55, 0.13], [E5, 0.68, 0.13], [E5, 0.81, 0.26],
    [E5, 1.1, 0.13], [G5, 1.23, 0.13], [C5, 1.36, 0.13], [D5, 1.49, 0.13], [E5, 1.62, 0.55],
  ];

  const master = ctx.createGain();
  master.gain.value = 0.13;
  master.connect(ringtoneBus(ctx));

  melody.forEach(([freq, start, duration]) => {
    const t = now + start;

    const osc = ctx.createOscillator();
    const partial = ctx.createOscillator();
    const partialGain = ctx.createGain();
    const amp = ctx.createGain();

    // Timbre de campana: triángulo + parcial alto con decaimiento rápido.
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    partial.type = 'sine';
    partial.frequency.setValueAtTime(freq * 2, t);
    partialGain.gain.value = 0.35;

    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(0.85, t + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + duration + 0.12);

    osc.connect(amp);
    partial.connect(partialGain);
    partialGain.connect(amp);
    amp.connect(master);

    osc.start(t);
    osc.stop(t + duration + 0.15);
    partial.start(t);
    partial.stop(t + duration + 0.15);
  });
}

/**
 * playSleighBells: cascabeles de trineo (ruido filtrado con brillo) + dos
 * campanitas agudas. Muy navideño y discreto (~1,5 s).
 */
export function playSleighBells(): void {
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;

  // Ruido blanco corto = base de los cascabeles.
  const bufferSize = Math.floor(ctx.sampleRate * 1.5);
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    data[i] = Math.random() * 2 - 1;
  }

  const noise = ctx.createBufferSource();
  noise.buffer = buffer;

  const bandpass = ctx.createBiquadFilter();
  bandpass.type = 'bandpass';
  bandpass.frequency.setValueAtTime(6500, now);
  bandpass.Q.value = 1.2;

  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.0001, now);

  // Tres sacudidas de cascabeles (envolventes cortas y brillantes).
  const shakes = [0, 0.35, 0.75];
  shakes.forEach((t) => {
    noiseGain.gain.setValueAtTime(0.0001, now + t);
    noiseGain.gain.exponentialRampToValueAtTime(0.06, now + t + 0.03);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + t + 0.3);
  });

  noise.connect(bandpass);
  bandpass.connect(noiseGain);
  noiseGain.connect(ringtoneBus(ctx));
  noise.start(now);
  noise.stop(now + 1.5);

  // Dos campanitas agudas encima.
  const chimes: Array<[number, number]> = [[1318.5, 0.1], [1760, 0.5]];
  chimes.forEach(([freq, t]) => {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + t);

    amp.gain.setValueAtTime(0.0001, now + t);
    amp.gain.exponentialRampToValueAtTime(0.09, now + t + 0.015);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + t + 0.6);

    osc.connect(amp);
    amp.connect(ringtoneBus(ctx));
    osc.start(now + t);
    osc.stop(now + t + 0.65);
  });
}

// ---------------------------------------------------------------------------
// Selector de ringtone (configurable desde Admin > Configuración)
// ---------------------------------------------------------------------------

export interface RingtonePreset {
  id: string;
  label: string;
  /** Incluye la duración aproximada del tono. */
  description: string;
  play: () => void;
}

export const RINGTONE_PRESETS: RingtonePreset[] = [
  { id: 'trumpet', label: 'Trompeta', description: 'Fanfarria de trompeta (unos 1,1 s)', play: playTrumpet },
  { id: 'chime', label: 'Campana suave', description: 'Dos notas cálidas y discretas (unos 0,5 s)', play: playChimeSound },
  { id: 'bell', label: 'Timbre de puerta', description: 'Campana con cola larga (unos 1,2 s)', play: playBellSound },
  { id: 'digital', label: 'Marimba', description: 'Arpegio digital moderno (unos 0,7 s)', play: playDigitalSound },
  { id: 'alarm', label: 'Llamada', description: 'Dos tonos alternos tipo teléfono (unos 1,4 s)', play: playAlarmSound },
  { id: 'christmas', label: 'Navidad (Jingle Bells)', description: 'Motivo de Jingle Bells en campana (unos 2 s)', play: playChristmasSound },
  { id: 'sleighbells', label: 'Campanitas de navidad', description: 'Cascabeles de trineo con campanitas (unos 1,5 s)', play: playSleighBells },
  {
    id: 'custom',
    label: 'Audio personalizado',
    description: 'El audio que subas desde aquí, con su duración completa',
    play: () => {
      if (customRingtoneUrl) {
        playCustomRingtone(customRingtoneUrl);
      } else {
        // Sin audio subido aún: suena el tono por defecto.
        playTrumpet();
      }
    },
  },
];

const DEFAULT_RINGTONE = 'trumpet';
let currentRingtone = DEFAULT_RINGTONE;

/** setRingtone guarda el tono elegido (id de RINGTONE_PRESETS). */
export function setRingtone(id: string): void {
  if (RINGTONE_PRESETS.some((p) => p.id === id)) {
    currentRingtone = id;
  }
}

/** getRingtone devuelve el tono configurado. */
export function getRingtone(): string {
  return currentRingtone;
}

/**
 * playRingtone reproduce el tono configurado (o el indicado por id). Si había
 * otro sonido en curso, se corta antes de empezar.
 */
export function playRingtone(id?: string): void {
  stopHtmlAudio();
  resetBus();
  const preset = RINGTONE_PRESETS.find((p) => p.id === (id ?? currentRingtone)) ?? RINGTONE_PRESETS[0];
  preset.play();
}

/** playChime se mantiene como alias por compatibilidad. */
export const playChime = playTrumpet;

/**
 * notifyCall ejecuta vibración + el ringtone configurado para un llamado
 * entrante. La reproducción sigue hasta el final salvo que se llame a
 * stopRingtone() (p. ej. cuando el destinatario contesta con "Voy").
 */
export function notifyCall(kind = 'call'): void {
  vibrateForCall(kind);
  playRingtone();
}
