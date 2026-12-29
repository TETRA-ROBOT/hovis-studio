// Little synthesized sounds (no audio files): pops, chirps and a camera "snap".
let ctx = null;
let enabled = true;

export function setSoundEnabled(on) { enabled = on; }

function tone(freq, start, duration, type = 'sine', volume = 0.12) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
  gain.gain.setValueAtTime(volume, ctx.currentTime + start);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(ctx.currentTime + start);
  osc.stop(ctx.currentTime + start + duration + 0.02);
}

const SOUNDS = {
  click: () => tone(660, 0, 0.06, 'triangle', 0.06),
  tick: () => tone(1200, 0, 0.02, 'square', 0.015),
  pop: () => { tone(520, 0, 0.08); tone(880, 0.06, 0.12); },
  success: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.08, 0.16, 'triangle', 0.09)),
  error: () => { tone(220, 0, 0.18, 'sawtooth', 0.05); tone(180, 0.15, 0.25, 'sawtooth', 0.05); },
  snap: () => { tone(1800, 0, 0.03, 'square', 0.05); tone(900, 0.04, 0.08, 'triangle', 0.08); },
  boop: () => tone(330, 0, 0.12, 'sine', 0.1),
};

export function sound(name) {
  if (!enabled || !SOUNDS[name]) return;
  try {
    ctx ??= new AudioContext();
    SOUNDS[name]();
  } catch { /* audio is a bonus; never break the app over it */ }
}
