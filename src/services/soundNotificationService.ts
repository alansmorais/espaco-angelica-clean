/**
 * Serviço de alerta sonoro (campainha alta contínua) e notificação nativa do navegador
 * para o Painel Administrativo do Espaço Angélica do Carmo.
 *
 * Usa a Web Audio API nativa (sem arquivos externos) com múltiplos harmônicos metálicos
 * de campainha + DynamicsCompressorNode para volume alto e nítido, tocando em loop
 * contínuo até o usuário fechar o pop-up de alerta.
 */

const BELL_ENABLED_STORAGE_KEY = 'angelica_admin_bell_enabled';

let sharedAudioContext: AudioContext | null = null;
let hasUserInteracted = false;
let alarmIntervalId: ReturnType<typeof setInterval> | null = null;
let alarmActive = false;
let alarmBlockedByAutoplay = false;
let activeOscillators: OscillatorNode[] = [];
let activeGainNodes: GainNode[] = [];
let activeBrowserNotification: Notification | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;

  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return null;

    if (!sharedAudioContext) {
      sharedAudioContext = new AudioContextClass();
    }
    return sharedAudioContext;
  } catch {
    return null;
  }
}

export function isAdminBellEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(BELL_ENABLED_STORAGE_KEY);
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function setAdminBellEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BELL_ENABLED_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {}
  if (!enabled) {
    stopLoudBookingBellAlarm();
  }
}

export function isAudioUnlocked(): boolean {
  const ctx = sharedAudioContext;
  return Boolean(ctx && ctx.state === 'running');
}

export function isLoudBookingBellRinging(): boolean {
  return alarmActive;
}

export function isLoudBookingBellBlocked(): boolean {
  return alarmBlockedByAutoplay;
}

function stopActiveBurstNodes(): void {
  for (const osc of activeOscillators) {
    try {
      osc.stop();
      osc.disconnect();
    } catch {}
  }
  for (const gain of activeGainNodes) {
    try {
      gain.disconnect();
    } catch {}
  }
  activeOscillators = [];
  activeGainNodes = [];
}

/**
 * Toca uma rajada alta de campainha metálica clássica (3 badaladas fortes: DING-DING-DING!).
 * Retorna true se o áudio foi disparado com o AudioContext em estado running.
 */
export function playLoudBellBurst(): boolean {
  try {
    const ctx = getAudioContext();
    if (!ctx) return false;

    if (ctx.state === 'suspended') {
      if (hasUserInteracted) {
        void ctx.resume().catch(() => {});
      }
      if (ctx.state === 'suspended') {
        return false;
      }
    }

    const now = ctx.currentTime;

    // Master limiter/compressor: maximiza o volume percebido sem distorção digital agressiva
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-6, now);
    compressor.knee.setValueAtTime(12, now);
    compressor.ratio.setValueAtTime(10, now);
    compressor.attack.setValueAtTime(0.002, now);
    compressor.release.setValueAtTime(0.15, now);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(1.0, now);
    masterGain.connect(compressor);
    compressor.connect(ctx.destination);
    activeGainNodes.push(masterGain);

    // 3 badaladas fortes estilo campainha de recepção / alarme de balcão
    const strikes = [
      { offset: 0.0, pitchScale: 1.0, decay: 0.65 },
      { offset: 0.24, pitchScale: 1.06, decay: 0.65 },
      { offset: 0.48, pitchScale: 1.12, decay: 1.05 }
    ];

    // Harmônicos metálicos de sino (fundamental + parciais brilhantes de alta audibilidade)
    const partials: Array<{ freq: number; type: OscillatorType; weight: number; decayScale: number }> = [
      { freq: 1046.5, type: 'triangle', weight: 0.95, decayScale: 1.0 },   // C6 fundamental
      { freq: 1567.98, type: 'sine', weight: 0.72, decayScale: 0.85 },     // G6 5ª justa
      { freq: 2093.0, type: 'triangle', weight: 0.68, decayScale: 0.78 },  // C7 oitava brilhante
      { freq: 2793.83, type: 'sine', weight: 0.48, decayScale: 0.55 },     // F7 brilho metálico
      { freq: 3520.0, type: 'sine', weight: 0.32, decayScale: 0.35 }       // A7 ataque de campainha
    ];

    for (const strike of strikes) {
      const startTime = now + strike.offset;
      for (const partial of partials) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = partial.type;
        osc.frequency.setValueAtTime(partial.freq * strike.pitchScale, startTime);

        const peak = partial.weight;
        const duration = strike.decay * partial.decayScale;

        gain.gain.setValueAtTime(0.0001, startTime);
        gain.gain.linearRampToValueAtTime(peak, startTime + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

        osc.connect(gain);
        gain.connect(masterGain);

        osc.start(startTime);
        osc.stop(startTime + duration + 0.03);

        activeOscillators.push(osc);
        activeGainNodes.push(gain);

        osc.onended = () => {
          try {
            osc.disconnect();
            gain.disconnect();
          } catch {}
          activeOscillators = activeOscillators.filter(item => item !== osc);
          activeGainNodes = activeGainNodes.filter(item => item !== gain);
        };
      }
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate([260, 100, 260, 100, 420]);
      } catch {}
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * Desbloqueia o áudio do navegador a partir de uma interação do usuário.
 * Se o alarme estiver ativo mas bloqueado por autoplay, começa a tocar imediatamente.
 */
export async function unlockAdminAudio(): Promise<boolean> {
  hasUserInteracted = true;
  const ctx = getAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    // Buffer silencioso curto para garantir desbloqueio no iOS Safari / WebKit
    const buffer = ctx.createBuffer(1, 1, 22050);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
  } catch {
    return false;
  }

  const unlocked = ctx.state === 'running';
  if (unlocked && alarmActive && alarmBlockedByAutoplay) {
    alarmBlockedByAutoplay = false;
    playLoudBellBurst();
  }
  return unlocked;
}

/**
 * Registra interação do usuário para permitir reprodução de áudio.
 */
export function registerUserInteraction(): void {
  hasUserInteracted = true;
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().then(() => {
      if (ctx.state === 'running' && alarmActive && alarmBlockedByAutoplay) {
        alarmBlockedByAutoplay = false;
        playLoudBellBurst();
      }
    }).catch(() => {});
  } else if (ctx && ctx.state === 'running' && alarmActive && alarmBlockedByAutoplay) {
    alarmBlockedByAutoplay = false;
    playLoudBellBurst();
  }
}

/**
 * Inicia a campainha alta em loop contínuo (a cada 1,85s) até `stopLoudBookingBellAlarm()` ser chamado.
 * Respeita a preferência `isAdminBellEnabled()` (a menos que `force === true`, ex.: botão Testar Campainha).
 */
export function startLoudBookingBellAlarm(options?: { force?: boolean }): { started: boolean; blocked: boolean } {
  const force = options?.force === true;
  if (!force && !isAdminBellEnabled()) {
    return { started: false, blocked: false };
  }

  if (alarmIntervalId !== null) {
    clearInterval(alarmIntervalId);
    alarmIntervalId = null;
  }

  alarmActive = true;
  const playedNow = playLoudBellBurst();
  alarmBlockedByAutoplay = !playedNow;

  // Se o AudioContext estava suspenso, tenta retomar assincronamente (funciona após interação prévia)
  if (!playedNow) {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended' && hasUserInteracted) {
      void ctx.resume().then(() => {
        if (alarmActive && ctx.state === 'running') {
          alarmBlockedByAutoplay = false;
          playLoudBellBurst();
        }
      }).catch(() => {});
    }
  }

  alarmIntervalId = setInterval(() => {
    if (!alarmActive) {
      if (alarmIntervalId !== null) {
        clearInterval(alarmIntervalId);
        alarmIntervalId = null;
      }
      return;
    }
    const ok = playLoudBellBurst();
    alarmBlockedByAutoplay = !ok;
  }, 1850);

  return { started: true, blocked: alarmBlockedByAutoplay };
}

/**
 * Interrompe IMEDIATAMENTE a campainha contínua e fecha qualquer notificação nativa ativa.
 */
export function stopLoudBookingBellAlarm(): void {
  alarmActive = false;
  alarmBlockedByAutoplay = false;

  if (alarmIntervalId !== null) {
    clearInterval(alarmIntervalId);
    alarmIntervalId = null;
  }

  stopActiveBurstNodes();

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(0);
    } catch {}
  }

  if (activeBrowserNotification) {
    try {
      activeBrowserNotification.close();
    } catch {}
    activeBrowserNotification = null;
  }
}

/**
 * Solicita permissão de Notificações do Navegador (para alertas mesmo em outra aba).
 */
export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

/**
 * Dispara uma notificação nativa do navegador (com requireInteraction: true) quando permitido.
 */
export function showBrowserBookingNotification(details: {
  clientName: string;
  serviceTitle: string;
  date: string;
  time: string;
  count?: number;
}): void {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;

  try {
    if (activeBrowserNotification) {
      try { activeBrowserNotification.close(); } catch {}
    }
    const extraCount = details.count && details.count > 1 ? ` (+${details.count - 1})` : '';
    const notification = new Notification(`🔔 Novo Agendamento!${extraCount}`, {
      body: `${details.clientName} • ${details.serviceTitle} (${details.date} às ${details.time})`,
      tag: 'angelica-new-booking-bell',
      requireInteraction: true
    });
    notification.onclick = () => {
      try { window.focus(); } catch {}
    };
    activeBrowserNotification = notification;
  } catch {}
}

/**
 * Compatibilidade: mantém a função legada tocando o novo alerta de campainha.
 */
export function playDiscreteAdminNotificationSound(): boolean {
  return playLoudBellBurst();
}
