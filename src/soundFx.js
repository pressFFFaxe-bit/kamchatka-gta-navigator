// Lightweight Web Audio API synthesizer for GTA SA-style navigation cues (zero MP3/OGG assets)

const SOUND_STORAGE_KEY = 'pk_sound_enabled';

let audioCtx = null;
let soundEnabled = loadSoundPref();

function loadSoundPref() {
  try {
    const val = localStorage.getItem(SOUND_STORAGE_KEY);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
}

export function isSoundEnabled() {
  return soundEnabled;
}

export function setSoundEnabled(enabled) {
  soundEnabled = Boolean(enabled);
  try {
    localStorage.setItem(SOUND_STORAGE_KEY, String(soundEnabled));
  } catch {
    // Ignore storage errors
  }
}

function getContext() {
  if (!soundEnabled || typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(freq, startOffsetSec, durationSec, type = 'triangle', gainPeak = 0.08) {
  const ctx = getContext();
  if (!ctx) return;

  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

export function playUiTickSound() {
  playTone(440, 0, 0.05, 'triangle', 0.045);
}

export function playTargetSetSound() {
  playTone(520, 0, 0.08, 'triangle', 0.075);
  playTone(780, 0.08, 0.11, 'triangle', 0.08);
}

export function playTurnAlertSound() {
  playTone(660, 0, 0.09, 'sine', 0.09);
  playTone(660, 0.13, 0.11, 'sine', 0.09);
}

export function playArrivalSound() {
  playTone(523.25, 0, 0.11, 'triangle', 0.085);
  playTone(659.25, 0.1, 0.11, 'triangle', 0.085);
  playTone(783.99, 0.2, 0.12, 'triangle', 0.085);
  playTone(1046.5, 0.32, 0.28, 'triangle', 0.095);
}
