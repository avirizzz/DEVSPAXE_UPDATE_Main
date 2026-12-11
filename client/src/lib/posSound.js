// Sounds for the study till, made on the fly with Web Audio (no files):
// key clicks, the scanner's beep, the printer's chatter, the paper tearing.
// Muting is remembered per browser.

import { keyPress } from './keySound';

const MUTE_KEY = 'devspaxe_pos_muted';
let ctx = null;

export const isMuted = () => { try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; } };
export const setMuted = (m) => { try { localStorage.setItem(MUTE_KEY, m ? '1' : '0'); } catch { /* private mode */ } };

function audio() {
  if (isMuted()) return null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!ctx) ctx = new AC();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(freq, dur, { type = 'square', vol = 0.04, at = 0 } = {}) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + at;
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(vol, t + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(gain).connect(a.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function noise(dur, { vol = 0.05, at = 0, from = 2500, to = 800, q = 0.8 } = {}) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + at;
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * dur), a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = a.createBufferSource();
  src.buffer = buf;
  const band = a.createBiquadFilter();
  band.type = 'bandpass';
  band.Q.value = q;
  band.frequency.setValueAtTime(from, t);
  band.frequency.exponentialRampToValueAtTime(to, t + dur);
  const gain = a.createGain();
  gain.gain.setValueAtTime(vol, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(band).connect(gain).connect(a.destination);
  src.start(t);
  src.stop(t + dur);
}

export const sound = {
  // the same mechanical switch as the typing sounds; bigger keys land heavier
  key: () => { if (!isMuted()) keyPress(`Key${'ASDFGHJKL'[Math.floor(Math.random() * 9)]}`); },
  fn: () => { if (!isMuted()) keyPress('Enter'); },
  scan: () => { tone(1870, 0.11, { vol: 0.05 }); },
  error: () => { tone(330, 0.12, { type: 'sawtooth', vol: 0.035 }); tone(260, 0.16, { type: 'sawtooth', vol: 0.035, at: 0.13 }); },
  // a thermal printer: a burst of short ticks under a soft motor whirr
  print: (seconds = 2.6) => {
    const steps = Math.round(seconds / 0.075);
    for (let i = 0; i < steps; i++) noise(0.03, { vol: 0.03, at: i * 0.075, from: 3200, to: 2400, q: 2 });
    tone(110, seconds, { type: 'triangle', vol: 0.012 });
  },
  tear: () => { noise(0.28, { vol: 0.09, from: 4200, to: 600, q: 0.6 }); noise(0.12, { vol: 0.05, at: 0.06, from: 2000, to: 900 }); },
  done: () => { tone(988, 0.08, { vol: 0.035 }); tone(1319, 0.12, { vol: 0.035, at: 0.09 }); },
};
