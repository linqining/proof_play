export type SfxKind =
  | "click"
  | "gem"
  | "mine"
  | "win"
  | "bigwin"
  | "card"
  | "coin"
  | "tick"
  | "crash"
  | "ball";

const STORAGE_KEY = "proofplay_sound_enabled";

let soundEnabledCache: boolean | null = null;
let audioCtx: AudioContext | null = null;
let noiseBufferCache: AudioBuffer | null = null;

function readInitialEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return true;
    return raw !== "false" && raw !== "0";
  } catch {
    return true;
  }
}

export function isSoundEnabled(): boolean {
  if (soundEnabledCache === null) {
    soundEnabledCache = readInitialEnabled();
  }
  return soundEnabledCache;
}

export function setSoundEnabled(on: boolean): void {
  soundEnabledCache = Boolean(on);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, soundEnabledCache ? "true" : "false");
    } catch {
      // ignore storage quota / private mode failures
    }
    try {
      window.dispatchEvent(
        new CustomEvent("proofplay:sound-change", { detail: soundEnabledCache }),
      );
    } catch {
      // ignore
    }
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {
      // ignore autoplay gesture errors
    });
  }
  return audioCtx;
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBufferCache && noiseBufferCache.sampleRate === ctx.sampleRate) {
    return noiseBufferCache;
  }
  const length = Math.floor(ctx.sampleRate * 0.6);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBufferCache = buffer;
  return buffer;
}

function scheduleTone(
  ctx: AudioContext,
  opts: {
    type?: OscillatorType;
    freqStart: number;
    freqEnd?: number;
    startOffset?: number;
    duration: number;
    gainPeak: number;
    attack?: number;
  },
): void {
  const now = ctx.currentTime + (opts.startOffset ?? 0);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type ?? "sine";
  osc.frequency.setValueAtTime(Math.max(20, opts.freqStart), now);
  if (opts.freqEnd !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(20, opts.freqEnd),
      now + opts.duration,
    );
  }

  const attack = Math.min(opts.attack ?? 0.008, opts.duration * 0.4);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(opts.gainPeak, now + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + opts.duration + 0.02);
}

function scheduleNoise(
  ctx: AudioContext,
  opts: {
    filterType: BiquadFilterType;
    freqStart: number;
    freqEnd?: number;
    q?: number;
    startOffset?: number;
    duration: number;
    gainPeak: number;
  },
): void {
  const now = ctx.currentTime + (opts.startOffset ?? 0);
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);

  const filter = ctx.createBiquadFilter();
  filter.type = opts.filterType;
  filter.Q.value = opts.q ?? 1.2;
  filter.frequency.setValueAtTime(Math.max(40, opts.freqStart), now);
  if (opts.freqEnd !== undefined) {
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(40, opts.freqEnd),
      now + opts.duration,
    );
  }

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(opts.gainPeak, now + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(now);
  src.stop(now + opts.duration + 0.02);
}

export function playSfx(kind: SfxKind, pitchMultiplier = 1): void {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const pitch = Number.isFinite(pitchMultiplier)
    ? Math.min(3, Math.max(0.35, pitchMultiplier))
    : 1;

  try {
    switch (kind) {
      case "click": {
        scheduleTone(ctx, {
          type: "triangle",
          freqStart: 540 * pitch,
          freqEnd: 240 * pitch,
          duration: 0.045,
          gainPeak: 0.09,
          attack: 0.003,
        });
        break;
      }
      case "tick": {
        scheduleTone(ctx, {
          type: "sine",
          freqStart: 1180 * pitch,
          freqEnd: 880 * pitch,
          duration: 0.028,
          gainPeak: 0.055,
          attack: 0.002,
        });
        break;
      }
      case "ball": {
        scheduleTone(ctx, {
          type: "sine",
          freqStart: 760 * pitch,
          freqEnd: 520 * pitch,
          duration: 0.048,
          gainPeak: 0.065,
          attack: 0.002,
        });
        scheduleTone(ctx, {
          type: "triangle",
          freqStart: 1520 * pitch,
          freqEnd: 1120 * pitch,
          duration: 0.03,
          gainPeak: 0.025,
          attack: 0.002,
        });
        break;
      }
      case "gem": {
        scheduleTone(ctx, {
          type: "sine",
          freqStart: 784 * pitch,
          freqEnd: 1046 * pitch,
          duration: 0.22,
          gainPeak: 0.11,
          attack: 0.004,
        });
        scheduleTone(ctx, {
          type: "triangle",
          freqStart: 1568 * pitch,
          freqEnd: 2093 * pitch,
          startOffset: 0.02,
          duration: 0.18,
          gainPeak: 0.05,
          attack: 0.004,
        });
        break;
      }
      case "mine": {
        scheduleTone(ctx, {
          type: "sawtooth",
          freqStart: 155 * pitch,
          freqEnd: 34,
          duration: 0.38,
          gainPeak: 0.16,
          attack: 0.005,
        });
        scheduleNoise(ctx, {
          filterType: "lowpass",
          freqStart: 1400,
          freqEnd: 160,
          q: 0.9,
          duration: 0.42,
          gainPeak: 0.18,
        });
        break;
      }
      case "crash": {
        scheduleTone(ctx, {
          type: "sawtooth",
          freqStart: 320 * pitch,
          freqEnd: 42,
          duration: 0.48,
          gainPeak: 0.14,
          attack: 0.004,
        });
        scheduleNoise(ctx, {
          filterType: "bandpass",
          freqStart: 1100,
          freqEnd: 180,
          q: 0.8,
          duration: 0.46,
          gainPeak: 0.16,
        });
        break;
      }
      case "card": {
        scheduleNoise(ctx, {
          filterType: "bandpass",
          freqStart: 2200 * pitch,
          freqEnd: 820 * pitch,
          q: 1.5,
          duration: 0.068,
          gainPeak: 0.1,
        });
        scheduleTone(ctx, {
          type: "triangle",
          freqStart: 420 * pitch,
          freqEnd: 210 * pitch,
          duration: 0.036,
          gainPeak: 0.035,
          attack: 0.002,
        });
        break;
      }
      case "coin": {
        scheduleTone(ctx, {
          type: "sine",
          freqStart: 1975 * pitch,
          freqEnd: 2093 * pitch,
          duration: 0.24,
          gainPeak: 0.085,
          attack: 0.003,
        });
        scheduleTone(ctx, {
          type: "sine",
          freqStart: 2960 * pitch,
          freqEnd: 3136 * pitch,
          startOffset: 0.015,
          duration: 0.2,
          gainPeak: 0.05,
          attack: 0.003,
        });
        break;
      }
      case "win": {
        const notes = [523.25, 659.25, 783.99];
        notes.forEach((freq, idx) => {
          scheduleTone(ctx, {
            type: "triangle",
            freqStart: freq * pitch,
            duration: 0.2,
            startOffset: idx * 0.055,
            gainPeak: 0.095,
            attack: 0.006,
          });
        });
        break;
      }
      case "bigwin": {
        const notes = [523.25, 659.25, 783.99, 987.77, 1046.5];
        notes.forEach((freq, idx) => {
          scheduleTone(ctx, {
            type: "triangle",
            freqStart: freq * pitch,
            duration: 0.34,
            startOffset: idx * 0.065,
            gainPeak: 0.1,
            attack: 0.008,
          });
          scheduleTone(ctx, {
            type: "sine",
            freqStart: freq * 2 * pitch,
            duration: 0.24,
            startOffset: idx * 0.065 + 0.01,
            gainPeak: 0.04,
            attack: 0.006,
          });
        });
        break;
      }
    }
  } catch {
    // Never break gameplay on audio synthesis errors
  }
}
