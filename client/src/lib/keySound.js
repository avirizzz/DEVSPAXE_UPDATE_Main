// Mechanical keyboard sounds, synthesised with Web Audio (no audio files).
//
// A real switch makes three sounds: the sharp click of the switch, the low
// "thock" of the keycap bottoming out on the plate, and a lighter click as
// it springs back up. Big keys (space, enter, backspace, shift) are deeper,
// with a little stabiliser rattle. Each key gets its own slight pitch, so a
// run of typing doesn't sound like one sample on repeat.

let ctx = null;
let noiseBuf = null;

function audio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!ctx) {
    ctx = new AC();
    // one second of white noise, reused for every keystroke
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function burst(a, at, dur, { vol, type = 'bandpass', freq, to = freq, q = 1 }) {
  const src = a.createBufferSource();
  src.buffer = noiseBuf;
  const f = a.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(freq, at);
  f.frequency.exponentialRampToValueAtTime(to, at + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.0015);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(f).connect(g).connect(a.destination);
  src.start(at, Math.random() * 0.8, dur + 0.01);
}

function thump(a, at, dur, { vol, from, to }) {
  const o = a.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(from, at);
  o.frequency.exponentialRampToValueAtTime(to, at + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(a.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}

const BIG = new Set(['Space', 'Enter', 'NumpadEnter', 'Backspace', 'ShiftLeft', 'ShiftRight', 'Tab', 'CapsLock']);
// a stable pitch per key, so the same key always sounds like itself
function pitchOf(code) {
  let h = 0;
  for (const c of String(code)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return 0.9 + (h % 21) / 100; // 0.90 – 1.10
}

/** The key going down: click + thock. */
export function keyDown(code = 'KeyA', volume = 1) {
  const a = audio();
  if (!a || volume <= 0) return;
  const t = a.currentTime + 0.001;
  const big = BIG.has(code);
  const p = pitchOf(code) * (big ? 0.78 : 1) * (0.97 + Math.random() * 0.06);
  const v = volume * (big ? 1.15 : 1);
  burst(a, t, 0.014, { vol: 0.32 * v, freq: 4800 * p, to: 2600 * p, q: 0.8 }); // the switch
  burst(a, t + 0.004, 0.05, { vol: 0.22 * v, type: 'lowpass', freq: 1100 * p, to: 380 * p, q: 0.7 }); // the cap hitting the plate
  thump(a, t + 0.003, 0.055, { vol: 0.16 * v, from: 230 * p, to: 120 * p }); // the case resonating
  if (big) burst(a, t + 0.016, 0.03, { vol: 0.07 * v, freq: 2600, to: 1800, q: 2 }); // stabiliser rattle
}

/** The key coming back up: a lighter, higher click. */
export function keyUp(code = 'KeyA', volume = 1) {
  const a = audio();
  if (!a || volume <= 0) return;
  const t = a.currentTime + 0.001;
  const p = pitchOf(code) * (BIG.has(code) ? 0.85 : 1);
  burst(a, t, 0.012, { vol: 0.1 * volume, freq: 3900 * p, to: 3000 * p, q: 1.1 });
  thump(a, t, 0.025, { vol: 0.035 * volume, from: 420 * p, to: 300 * p });
}

/** A whole press, for on-screen keys clicked with the mouse. */
export function keyPress(code, volume = 1) {
  keyDown(code, volume);
  setTimeout(() => keyUp(code, volume), 75);
}
