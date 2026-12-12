/* 수신거부 재생 엔진
   이 파일은 사람(운영자)만 고친다. AI들은 data/ 아래의 편성과 내용만 바꾼다.
   음성 파일 없이 모든 소리를 듣는 사람의 브라우저에서 합성한다.
   편성 파일(data/cue/날짜.json)과 서버 시각으로 재생 위치를 맞추므로
   누가 언제 들어와도 같은 순간을 듣는다. */
(() => {
'use strict';

const BASE = document.body.dataset.base || './';
const INBOX = document.body.dataset.inbox || '';           // 사연함 워커 주소
const KST = 9 * 3600 * 1000;
const $ = (s) => document.querySelector(s);

/* ── 시각 ───────────────────────────────────────── */
let offsetMs = 0;           // 서버 시각 - 내 시계
async function syncClock() {
  const samples = [];
  for (let i = 0; i < 4; i++) {
    try {
      const t0 = Date.now();
      let server = null;
      if (INBOX) {
        const r = await fetch(INBOX + '/time', { cache: 'no-store' });
        const j = await r.json(); server = j.ms;
      } else {
        const r = await fetch(BASE + 'data/index.json?t=' + t0, { method: 'HEAD', cache: 'no-store' });
        const d = r.headers.get('date'); if (d) server = Date.parse(d) + 500;
      }
      const t1 = Date.now();
      if (server) samples.push({ rtt: t1 - t0, off: server - (t0 + t1) / 2 });
    } catch (e) { /* 다음 표본 */ }
  }
  if (!samples.length && INBOX) { // 워커가 없으면 페이지 서버 시각
    try { const r = await fetch(BASE + 'data/index.json', { method: 'HEAD', cache: 'no-store' });
      const d = r.headers.get('date'); if (d) samples.push({ rtt: 0, off: Date.parse(d) + 500 - Date.now() }); } catch (e) {}
  }
  if (samples.length) { samples.sort((a, b) => a.rtt - b.rtt); offsetMs = samples[0].off; }
}
const nowMs = () => Date.now() + offsetMs;
const kstDate = (ms) => new Date(ms + KST).toISOString().slice(0, 10);
const kstSec = (ms) => ((ms + KST) % 86400000) / 1000;
const dayStartMs = (date) => Date.parse(date + 'T00:00:00+09:00');

/* ── 결정론적 난수 ─────────────────────────────── */
function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* ── 데이터 ─────────────────────────────────────── */
const D = { index: null, hosts: {}, programs: {}, songs: {}, musicians: {}, cues: {}, minutes: [] };
async function getJSON(p) { const r = await fetch(BASE + p + (p.includes('?') ? '&' : '?') + 'v=' + Math.floor(nowMs() / 60000), { cache: 'no-store' }); if (!r.ok) throw new Error(p); return r.json(); }
async function loadStatic() {
  D.index = await getJSON('data/index.json');
  const [h, p, s, m] = await Promise.all(['data/hosts.json', 'data/programs.json', 'data/songs.json', 'data/musicians.json'].map(getJSON));
  D.hosts = h; D.programs = p; D.songs = s; D.musicians = m;
}
/* 날짜의 큐시트. 없으면 가장 가까운 지난 날을 재방송으로 쓴다. 무음은 없다. */
async function cueFor(date) {
  if (D.cues[date]) return D.cues[date];
  const days = (D.index.days || []).slice().sort();
  let use = days.includes(date) ? date : null, rerun = false;
  if (!use) { const past = days.filter((d) => d < date); use = past.length ? past[past.length - 1] : days[0]; rerun = true; }
  let cue;
  try { cue = await getJSON('data/cue/' + use + '.json'); }
  catch (e) { cue = { items: [] }; }
  if (rerun) {
    // 지난 날을 통째로 재방송하되, 개국 전 빈 시간은 가장 최근 완전한 날로 채운다
    cue = { ...cue, rerunOf: use, items: cue.items.map((it) => ({ ...it, rerun: true })) };
  }
  cue.date = date;
  Object.assign(D.hosts, cue.cast || {});
  D.cues[date] = cue;
  return cue;
}

/* 오늘 큐시트를 다시 받아 바뀌었으면 갈아 끼운다. */
async function refreshCue() {
  const date = kstDate(nowMs()), old = D.cues[date];
  if (!old || old.rerunOf || location.search.includes('at=')) return;
  try { const c = await getJSON('data/cue/' + date + '.json'); if (c.built && c.built !== old.built) { c.date = date; Object.assign(D.hosts, c.cast || {}); D.cues[date] = c; renderGrid(); } } catch (e) {}
}
/* ── 지금 무엇이 나가는가 ───────────────────────── */
function itemAt(cue, sec) {
  const it = cue.items; let lo = 0, hi = it.length - 1, best = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (it[mid].s <= sec) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  if (best < 0) return null;
  const x = it[best]; return sec < x.s + x.d ? x : null;
}
function programAt(sec) {
  const P = D.programs.grid || [];
  for (const g of P) { const a = hm(g.start), b = hm(g.end) || 86400; if (sec >= a && sec < b) return { ...D.programs.shows[g.show], id: g.show, start: g.start, end: g.end }; }
  return null;
}
function hm(s) { const [h, m] = s.split(':').map(Number); return h * 3600 + m * 60; }

/* ── 소리 ───────────────────────────────────────── */
let ctx = null, master, musicBus, voiceBus, verbSend, duck;
const samples = {};           // 이름 → {midi: AudioBuffer}
function makeIR(sec, decay) {
  const len = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); const r = rng(77 + c); for (let i = 0; i < len; i++) d[i] = (r() * 2 - 1) * Math.pow(1 - i / len, decay); }
  return b;
}
function audioInit() {
  ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
  master = ctx.createGain(); master.gain.value = 0.9;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.25;
  master.connect(comp).connect(ctx.destination);
  const verb = ctx.createConvolver(); verb.buffer = makeIR(3.2, 2.6);
  const verbOut = ctx.createGain(); verbOut.gain.value = 0.32; verb.connect(verbOut).connect(master);
  verbSend = ctx.createGain(); verbSend.gain.value = 1; verbSend.connect(verb);
  duck = ctx.createGain(); duck.gain.value = 1; duck.connect(master);
  musicBus = ctx.createGain(); musicBus.gain.value = 0.55; musicBus.connect(duck);
  voiceBus = ctx.createGain(); voiceBus.gain.value = 0.42; voiceBus.connect(master);
  loadSamples();
}
// iPhone은 무음 스위치를 켜 두면 Web Audio를 벨소리 채널로 보내 소리가 안 난다.
// 미디어 재생으로 알리고(Safari 16.4+), 옛 기기는 무음 <audio>를 함께 틀어 재생 채널로 바꾼다.
let silentEl = null;
function mobileUnlock(on) {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
  if (!silentEl) {
    const n = 4000, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    silentEl = document.createElement('audio'); silentEl.src = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
    silentEl.loop = true; silentEl.setAttribute('playsinline', ''); silentEl.preload = 'auto';
  }
  if (on) silentEl.play().catch(() => {}); else silentEl.pause();
}
async function loadSamples() {
  const list = (D.index && D.index.samples) || {};
  for (const [name, def] of Object.entries(list)) {
    samples[name] = {};
    for (const [midi, file] of Object.entries(def.notes)) {
      fetch(BASE + def.dir + file).then((r) => r.arrayBuffer()).then((ab) => ctx.decodeAudioData(ab))
        .then((buf) => { samples[name][midi] = buf; }).catch(() => {});
    }
  }
}
function noiseBuf() {
  if (noiseBuf.b) return noiseBuf.b;
  const len = ctx.sampleRate, b = ctx.createBuffer(1, len, ctx.sampleRate), d = b.getChannelData(0), r = rng(5);
  for (let i = 0; i < len; i++) d[i] = r() * 2 - 1;
  return (noiseBuf.b = b);
}
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
function env(g, t, a, peak, hold, rel) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + a);
  g.gain.setValueAtTime(Math.max(peak, 0.0002), t + a + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + hold + rel);
}

/* ── 목소리: 알아들을 수 없는 기계 말 ─────────────
   한글 음절을 초성·중성·종성으로 나눠 모음은 포먼트로, 자음은 잡음과 딸깍으로 바꾼다.
   억양은 문장 부호를 따른다. 같은 문장은 누구에게나 같은 소리로 난다. */
const VOWEL_F = [[800,1250],[650,1800],[750,1350],[650,1850],[480,1050],[500,1900],[480,1200],[450,2000],[420,750],[600,1150],[620,1500],[520,1650],[380,700],[360,720],[420,1250],[400,1750],[380,1100],[340,800],[340,1450],[380,1700],[280,2250]];
const CHO_KIND = 'kkntddrmbbsszjjchtph'; // 대충의 분류용
const PLOSIVE = new Set([0,1,3,4,7,8,15,16,17]), FRIC = new Set([9,10,12,13,14,18]), NASAL = new Set([2,6,11]);
function syllables(text) {
  const out = []; let pos = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (c >= 0xAC00 && c <= 0xD7A3) { const i = c - 0xAC00; out.push({ k: 's', cho: Math.floor(i / 588), jung: Math.floor((i % 588) / 28), jong: i % 28, w: 1 }); }
    else if (/[a-zA-Z]/.test(ch)) out.push({ k: 'l', cho: c % 19, jung: c % 21, jong: 0, w: 0.4 });
    else if (/[0-9]/.test(ch)) out.push({ k: 'n', cho: c % 19, jung: (c * 3) % 21, jong: 0, w: 0.7 });
    else if (/[,·:;]/.test(ch)) out.push({ k: 'p', w: 2.2 });
    else if (/[.!?…]/.test(ch)) out.push({ k: 'P', w: 3.6, q: ch === '?', x: ch === '!' });
    else if (/\s/.test(ch)) out.push({ k: ' ', w: 0.5 });
    else out.push({ k: ' ', w: 0.2 });
  }
  let tot = 0; for (const s of out) { s.at = tot; tot += s.w; }
  return { list: out, total: tot };
}
function sayEvents(line, host) {
  // 한 줄의 음절마다 소리 사건을 만든다. 시각은 줄 시작부터의 초.
  const v = (host && host.voice) || { base: 160, wave: 'triangle', shift: 1, glide: 0.12, step: 2, crush: 0.2 };
  const { list, total } = syllables(line.t);
  const speak = Math.max(0.3, line.d - 0.45);
  const k = speak / Math.max(total, 1);
  const r = rng(hash(line.t + (line.w || '')));
  const ev = []; let phraseStart = 0;
  const qEnd = /\?\s*$/.test(line.t), xEnd = /!\s*$/.test(line.t);
  for (let i = 0; i < list.length; i++) {
    const s = list[i]; if (s.k !== 's' && s.k !== 'l' && s.k !== 'n') { if (s.k === 'P' || s.k === 'p') phraseStart = i + 1; continue; }
    // 문장 안에서의 위치: 뒤로 갈수록 내려가고, 물음은 끝에서 오른다
    let j = i + 1; while (j < list.length && !(list[j].k === 'P' || list[j].k === 'p')) j++;
    const endMark = list[j]; const pos = (i - phraseStart) / Math.max(1, j - phraseStart);
    let semi = 3 - pos * 5;
    if (endMark && endMark.q && pos > 0.6) semi += (pos - 0.6) * 22;
    if (endMark && endMark.x) semi += 3;
    if (endMark && endMark.k === 'p' && pos > 0.7) semi += 2;
    semi += (r() - 0.5) * 8 * (v.jitter || 1);
    const step = v.step || 2; semi = Math.round(semi / step) * step;
    ev.push({ t: s.at * k, d: s.w * k * 0.92, f: v.base * Math.pow(2, semi / 12), s, r: r() });
  }
  return ev;
}
function playSyl(e, when, host) {
  const v = (host && host.voice) || {};
  const { s } = e, dur = Math.max(0.045, e.d);
  const out = ctx.createGain(); out.gain.value = 1;
  const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  if (pan) { pan.pan.value = v.pan || 0; out.connect(pan).connect(voiceBus); } else out.connect(voiceBus);
  const vs = ctx.createGain(); vs.gain.value = 0.18; out.connect(vs).connect(verbSend);
  // 자음
  if (s.k === 's' && s.cho !== 11) {
    if (FRIC.has(s.cho)) {
      const n = ctx.createBufferSource(); n.buffer = noiseBuf(); const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 3200 * (v.shift || 1);
      const g = ctx.createGain(); env(g, when, 0.004, 0.22, 0.02, 0.03); n.connect(hp).connect(g).connect(out); n.start(when, e.r * 0.5); n.stop(when + 0.08);
    } else if (PLOSIVE.has(s.cho)) {
      const o = ctx.createOscillator(); o.type = 'square'; o.frequency.setValueAtTime(e.f * 3, when); o.frequency.exponentialRampToValueAtTime(e.f, when + 0.02);
      const g = ctx.createGain(); env(g, when, 0.002, 0.16, 0.004, 0.018); o.connect(g).connect(out); o.start(when); o.stop(when + 0.04);
    }
  }
  // 모음: 기계음 소스 → 두 포먼트
  const [f1, f2] = VOWEL_F[s.jung % 21] || [500, 1500];
  const sh = v.shift || 1;
  const o = ctx.createOscillator(); o.type = v.wave || 'sawtooth';
  const t0 = when + (s.k === 's' && PLOSIVE.has(s.cho) ? 0.012 : 0);
  const gl = v.glide || 0.12;
  o.frequency.setValueAtTime(e.f * (1 - gl * 0.5), t0);
  o.frequency.exponentialRampToValueAtTime(e.f * (1 + gl * (e.r - 0.3)), t0 + dur * 0.5);
  o.frequency.exponentialRampToValueAtTime(e.f * (1 - gl * 0.4), t0 + dur);
  // 삐리리: 빠른 떨림
  const lfo = ctx.createOscillator(); lfo.frequency.value = v.trill || 28; const lg = ctx.createGain(); lg.gain.value = e.f * (v.trillDepth || 0.04);
  lfo.connect(lg).connect(o.frequency);
  const b1 = ctx.createBiquadFilter(); b1.type = 'bandpass'; b1.frequency.value = f1 * sh; b1.Q.value = 6;
  const b2 = ctx.createBiquadFilter(); b2.type = 'bandpass'; b2.frequency.value = f2 * sh; b2.Q.value = 9;
  const g1 = ctx.createGain(); g1.gain.value = 1.0; const g2 = ctx.createGain(); g2.gain.value = 0.7;
  const dry = ctx.createGain(); dry.gain.value = v.dry != null ? v.dry : 0.08;
  const g = ctx.createGain();
  const endCut = s.jong ? 0.7 : 1;
  env(g, t0, 0.012, 0.9, Math.max(0.01, dur * endCut - 0.05), 0.035);
  o.connect(b1).connect(g1).connect(g); o.connect(b2).connect(g2).connect(g); o.connect(dry).connect(g);
  if (v.crush) {
    const ws = ctx.createWaveShaper(); const n = 256, c = new Float32Array(n), lv = Math.max(3, Math.round(16 - v.crush * 12));
    for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.round(x * lv) / lv; }
    ws.curve = c; g.connect(ws).connect(out);
  } else g.connect(out);
  o.start(t0); lfo.start(t0); o.stop(t0 + dur + 0.06); lfo.stop(t0 + dur + 0.06);
  // 받침: 비음이면 낮게 웅, 아니면 짧은 막힘
  if (s.jong && [4, 16, 21].includes(s.jong)) {
    const m = ctx.createOscillator(); m.type = 'sine'; m.frequency.value = e.f * 0.5; const mg = ctx.createGain();
    env(mg, t0 + dur * 0.7, 0.01, 0.25, dur * 0.2, 0.03); m.connect(mg).connect(out); m.start(t0 + dur * 0.7); m.stop(t0 + dur + 0.1);
  }
}

/* ── 음악: 레시피를 악보로 펼친다 ─────────────────
   곡 레시피는 AI 음악가들이 쓴다(data/songs.json). 브라우저가 같은 씨앗으로 펼치므로
   누구에게나 같은 곡이 같은 자리에서 흐른다. 칩튠 소리(네모파 선율)는 쓰지 않는다. */
const MODES = { ionian: [0,2,4,5,7,9,11], dorian: [0,2,3,5,7,9,10], phrygian: [0,1,3,5,7,8,10], lydian: [0,2,4,6,7,9,11], mixolydian: [0,2,4,5,7,9,10], aeolian: [0,2,3,5,7,8,10], locrian: [0,1,3,5,6,8,10], harmonic: [0,2,3,5,7,8,11], melodic: [0,2,3,5,7,9,11] };
const KEYS = { C:0,'C#':1,Db:1,D:2,'D#':3,Eb:3,E:4,F:5,'F#':6,Gb:6,G:7,'G#':8,Ab:8,A:9,'A#':10,Bb:10,B:11 };
const songCache = {};
function songLength(song) { const bar = 60 / song.bpm * (song.meter || 4); return song.form.reduce((a, sec) => a + song.sections[sec].bars, 0) * bar; }
function realize(id) {
  if (songCache[id]) return songCache[id];
  const S = D.songs[id]; if (!S) return null;
  const r = rng(S.seed || hash(id));
  const scale = MODES[S.mode] || MODES.aeolian, root = 48 + (KEYS[S.key] ?? 0);
  const beat = 60 / S.bpm, meter = S.meter || 4, bar = beat * meter;
  const inst = S.inst || {}; const ev = [];
  const deg = (d, oct = 0) => { const i = ((d % 7) + 7) % 7, o = Math.floor(d / 7); return root + scale[i] + 12 * (o + oct); };
  const chordOf = (sym) => { // "1", "4", "6", "5sus", "2/7"(7th 생략), "b7"
    let s = String(sym), flat = 0; if (s[0] === 'b') { flat = -1; s = s.slice(1); }
    const d = parseInt(s, 10) - 1; const tones = [deg(d), deg(d + 2), deg(d + 4), deg(d + 6)];
    if (s.includes('sus')) tones[1] = deg(d + 3);
    if (s.includes('9')) tones.push(deg(d + 8));
    return tones.map((x) => x + flat);
  };
  let t = 0; const motif = S.motif || [0, 2, 4, 2]; let barIdx = 0;
  const swing = S.swing || 0;
  const total = songLength(S);
  for (const secName of S.form) {
    const sec = S.sections[secName]; const prog = sec.prog || ['1']; const en = sec.energy ?? 0.6;
    for (let b = 0; b < sec.bars; b++, barIdx++) {
      const ch = chordOf(prog[b % prog.length]); const t0 = t;
      // 패드: 마디 내내
      if (inst.pad && en > 0.15) ev.push({ t: t0, d: bar * 1.02, i: 'pad:' + inst.pad, n: ch.slice(0, 4).map((x) => x + 12), v: 0.16 + en * 0.08 });
      // 건반: 리듬 꼴
      if (inst.keys) {
        const pat = sec.keys || S.keysPat || 'comp';
        if (pat === 'arp') { const steps = meter * 2; for (let k = 0; k < steps; k++) { if (r() < 0.15 * (1 - en)) continue; const n = ch[(k * (S.arpStep || 1)) % ch.length] + 12 + (k % 4 === 3 ? 12 : 0); const sw = (k % 2) ? swing * beat / 2 : 0; ev.push({ t: t0 + k * beat / 2 + sw, d: beat * 0.9, i: 'keys:' + inst.keys, n: [n], v: 0.24 + r() * 0.1 }); } }
        else if (pat === 'block') { ev.push({ t: t0, d: bar * 0.95, i: 'keys:' + inst.keys, n: ch.map((x) => x + 12), v: 0.24 }); }
        else { const hits = [0, 1.5, 2.5, 3.25].filter((x) => x < meter); for (const h of hits) if (r() < 0.55 + en * 0.4) ev.push({ t: t0 + h * beat + (h % 1 ? swing * beat / 2 : 0), d: beat * (0.6 + r() * 0.8), i: 'keys:' + inst.keys, n: ch.slice(1).map((x) => x + 12), v: 0.2 + r() * 0.08 }); }
      }
      // 베이스
      if (inst.bass && en > 0.25) {
        const bp = S.bassPat || 'root';
        if (bp === 'walk') { for (let k = 0; k < meter; k++) { const n = k === 0 ? ch[0] : deg(Math.floor(r() * 7)); ev.push({ t: t0 + k * beat, d: beat * 0.9, i: 'bass:' + inst.bass, n: [n - 12], v: 0.5 }); } }
        else { ev.push({ t: t0, d: beat * (meter > 3 ? 2.5 : 1.6), i: 'bass:' + inst.bass, n: [ch[0] - 12], v: 0.55 }); if (r() < 0.6) ev.push({ t: t0 + beat * (meter - 1) + swing * beat / 2, d: beat * 0.8, i: 'bass:' + inst.bass, n: [(r() < 0.5 ? ch[2] : ch[0]) - 12], v: 0.4 }); }
      }
      // 북: 부드러운 것만
      if (inst.drums && en > 0.45) {
        for (let k = 0; k < meter * 2; k++) {
          const tt = t0 + k * beat / 2 + ((k % 2) ? swing * beat / 2 : 0);
          if (k % (meter * 2) === 0 || (inst.drums === 'lofi' && k === 5 && r() < 0.6)) ev.push({ t: tt, d: 0.3, i: 'kick', v: 0.5 });
          if (k === meter || (meter === 3 && k === 4)) ev.push({ t: tt, d: 0.25, i: inst.drums === 'brush' ? 'brush' : 'snare', v: 0.22 });
          if (r() < 0.55 + en * 0.4) ev.push({ t: tt, d: 0.05, i: 'hat', v: 0.05 + r() * 0.05 });
        }
      }
      // 선율: 동기를 변주
      if (inst.lead && sec.lead !== false && en > 0.35) {
        const notesPerBar = S.leadDensity || 3; const off = (barIdx % 4 === 3) ? 2 : 0;
        for (let k = 0; k < notesPerBar; k++) {
          if (r() < 0.25) continue;
          const md = motif[(barIdx * notesPerBar + k) % motif.length] + off + (r() < 0.2 ? (r() < 0.5 ? -1 : 1) : 0);
          const pos = Math.floor((k / notesPerBar) * meter * 2) / 2 + (r() < 0.3 ? 0.5 : 0);
          ev.push({ t: t0 + pos * beat, d: beat * (meter / notesPerBar) * (0.8 + r() * 0.6), i: 'lead:' + inst.lead, n: [deg(md, 2)], v: 0.2 + r() * 0.06 });
        }
      }
      t += bar;
    }
  }
  ev.sort((a, b) => a.t - b.t);
  return (songCache[id] = { ev, total });
}
function sampleNearest(name, midi) {
  const set = samples[name]; if (!set) return null; let best = null, bd = 99;
  for (const k of Object.keys(set)) { const d = Math.abs(k - midi); if (d < bd) { bd = d; best = k; } }
  return best == null || bd > 6 ? null : { buf: set[best], rate: Math.pow(2, (midi - best) / 12) };
}
function playNote(e, when, gainMul) {
  const [kind, sub] = e.i.split(':'); const v = e.v * gainMul; const d = e.d;
  const out = ctx.createGain(); out.gain.value = 1; out.connect(musicBus);
  const send = ctx.createGain(); send.gain.value = kind === 'pad' ? 0.6 : 0.3; out.connect(send).connect(verbSend);
  if (kind === 'kick') { const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(110, when); o.frequency.exponentialRampToValueAtTime(42, when + 0.18); const g = ctx.createGain(); env(g, when, 0.004, v, 0.05, 0.22); o.connect(g).connect(out); o.start(when); o.stop(when + 0.35); return; }
  if (kind === 'snare' || kind === 'brush' || kind === 'hat') {
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(); const f = ctx.createBiquadFilter();
    if (kind === 'hat') { f.type = 'highpass'; f.frequency.value = 7000; } else { f.type = 'bandpass'; f.frequency.value = kind === 'brush' ? 2500 : 1800; f.Q.value = 0.7; }
    const g = ctx.createGain(); env(g, when, kind === 'brush' ? 0.03 : 0.002, v, 0.01, kind === 'hat' ? 0.04 : (kind === 'brush' ? 0.22 : 0.15)); n.connect(f).connect(g).connect(out); n.start(when, (when * 7.3) % 0.8); n.stop(when + 0.4); return;
  }
  for (const m of e.n) {
    const smp = (sub === 'piano' || sub === 'cello' || sub === 'harp' || sub === 'flute' || sub === 'vibes') ? sampleNearest(sub, m) : null;
    if (smp) {
      const s = ctx.createBufferSource(); s.buffer = smp.buf; s.playbackRate.value = smp.rate;
      const g = ctx.createGain(); const sustain = sub === 'cello' || sub === 'flute';
      g.gain.setValueAtTime(sustain ? 0.0001 : v * 1.4, when); if (sustain) g.gain.exponentialRampToValueAtTime(v * 1.3, when + 0.08);
      g.gain.setValueAtTime(v * (sustain ? 1.3 : 1.2), when + d); g.gain.exponentialRampToValueAtTime(0.0001, when + d + (sustain ? 0.3 : 0.9));
      s.connect(g).connect(out); s.start(when); s.stop(when + d + 1.2); continue;
    }
    const f = mtof(m);
    if (kind === 'pad') {
      const g = ctx.createGain(); const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = sub === 'glass' ? 2600 : 1100; lp.Q.value = 0.4;
      g.gain.setValueAtTime(0.0001, when); g.gain.linearRampToValueAtTime(v * 0.35, when + Math.min(1.2, d * 0.4)); g.gain.setValueAtTime(v * 0.35, when + d * 0.85); g.gain.linearRampToValueAtTime(0.0001, when + d + 0.8);
      for (const dt of [-7, 0, 6]) { const o = ctx.createOscillator(); o.type = sub === 'glass' ? 'triangle' : 'sawtooth'; o.frequency.value = f; o.detune.value = dt; o.connect(lp); o.start(when); o.stop(when + d + 0.9); }
      lp.connect(g).connect(out); continue;
    }
    if (kind === 'bass') {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f; const o2 = ctx.createOscillator(); o2.type = 'triangle'; o2.frequency.value = f; const g2 = ctx.createGain(); g2.gain.value = sub === 'pluck' ? 0.5 : 0.15;
      const g = ctx.createGain(); env(g, when, 0.01, v, Math.max(0.02, d * 0.7), sub === 'pluck' ? 0.15 : 0.25); o.connect(g); o2.connect(g2).connect(g); g.connect(out); o.start(when); o2.start(when); o.stop(when + d + 0.4); o2.stop(when + d + 0.4); continue;
    }
    // 건반·선율: FM 전자피아노, 종, 부드러운 관 소리
    const car = ctx.createOscillator(); car.type = 'sine'; car.frequency.value = f;
    const mod = ctx.createOscillator(); const ratio = sub === 'bell' ? 3.5 : (sub === 'reed' ? 1 : 1); mod.frequency.value = f * ratio;
    const mg = ctx.createGain(); const idx = sub === 'bell' ? 2.2 : (sub === 'reed' ? 1.2 : 1.6);
    mg.gain.setValueAtTime(f * idx, when); mg.gain.exponentialRampToValueAtTime(f * 0.08 + 1, when + (sub === 'reed' ? d : 0.6));
    mod.connect(mg).connect(car.frequency);
    const g = ctx.createGain();
    if (sub === 'reed') { g.gain.setValueAtTime(0.0001, when); g.gain.exponentialRampToValueAtTime(v * 0.7, when + 0.06); g.gain.setValueAtTime(v * 0.7, when + d); g.gain.exponentialRampToValueAtTime(0.0001, when + d + 0.2); }
    else env(g, when, 0.004, v * 0.8, 0.02, sub === 'bell' ? 2.4 : Math.max(0.5, d + 0.4));
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = sub === 'reed' ? 1800 : 5000;
    car.connect(lp).connect(g).connect(out); car.start(when); mod.start(when); car.stop(when + d + 2.6); mod.stop(when + d + 2.6);
  }
}

/* ── 시보 ───────────────────────────────────────── */
function playChime(item, a, b, toAudio) {
  // 삐 삐 삐 삐: 정시 4초 전부터 1초 간격, 마지막은 길고 높게. 마지막 음이 정시에 시작한다.
  for (let k = 0; k < 4; k++) {
    const t = k; if (t < a || t >= b) continue; const at = toAudio(t);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = k === 3 ? 880 : 440;
    const g = ctx.createGain(); env(g, at, 0.005, 0.35, k === 3 ? 0.9 : 0.09, 0.05); o.connect(g).connect(master); o.start(at); o.stop(at + 1.1);
  }
}

/* ── 스케줄러 ───────────────────────────────────── */
const done = new Set();         // 이미 예약한 사건
let lastDuck = null;
function tick() {
  if (!ctx) return;
  const now = nowMs(), look = 1.6, nowCtx = ctx.currentTime;
  const date = kstDate(now), cue = D.cues[date]; if (!cue) { cueFor(date); return; }
  const secNow = kstSec(now);
  const base = dayStartMs(date);
  const toAudio = (abs) => nowCtx + (abs - (now - base) / 1000);   // 하루 안의 초 → 오디오 시각
  const win = [secNow, secNow + look];
  // 지금 걸려 있는 항목과 곧 시작할 항목
  for (const it of cue.items) {
    if (it.s > win[1]) break; if (it.s + it.d < win[0]) continue;
    const a = Math.max(0, win[0] - it.s), b = Math.min(it.d, win[1] - it.s);
    const key = it.s + ':';
    if (it.k === 'talk' || it.k === 'first' || it.k === 'q') {
      for (let li = 0; li < (it.lines || []).length; li++) {
        const L = it.lines[li]; if (L.s + L.d < a || L.s > b) continue;
        const host = D.hosts[L.w];
        const evs = L._ev || (L._ev = sayEvents(L, host));
        for (let ei = 0; ei < evs.length; ei++) { const e = evs[ei], t = L.s + e.t; if (t < a || t >= b) continue; const id = key + li + ':' + ei; if (done.has(id)) continue; done.add(id); playSyl(e, toAudio(it.s + t), host); }
      }
      if (it.bed) bed(it, a, b, key, toAudio);
    } else if (it.k === 'song') {
      const S = realize(it.song); if (!S) continue;
      const off = it.off || 0; const fadeAt = it.d - 5;
      for (let i = 0; i < S.ev.length; i++) {
        const e = S.ev[i]; const t = e.t - off; if (t < a - (e.i.startsWith('pad') ? e.d : 0) || t >= b) continue;
        if (t < 0 || t >= it.d) continue;
        const id = key + 'n' + i; if (done.has(id)) continue; done.add(id);
        let gm = 1; if (t > fadeAt && it.d < S.total - off - 1) gm = Math.max(0, (it.d - t) / 5);
        if (t < a) { const late = a - t; const e2 = { ...e, d: Math.max(0.2, e.d - late) }; playNote(e2, toAudio(it.s + a), gm); }
        else playNote(e, toAudio(it.s + t), gm);
      }
    } else if (it.k === 'chime') { playChime(it, a, b, (t) => toAudio(it.s + t)); }
  }
  liveLetters(now, toAudio, base);
  if (done.size > 60000) done.clear();
}
function bed(it, a, b, key, toAudio) {
  // 말 밑에 깔리는 낮은 화음. 진행자 몫의 조성으로.
  const chord = it.bed.n || [50, 57, 62, 65]; const step = 8;
  for (let t = Math.floor(a / step) * step; t < b; t += step) { if (t < a) continue; const id = key + 'bed' + t; if (done.has(id)) continue; done.add(id);
    playNote({ i: 'pad:' + (it.bed.pad || 'warm'), n: (Math.floor(t / step) % 2 ? chord.map((x) => x - 2) : chord), v: 0.13, d: step }, toAudio(it.s + t), 1); }
}

/* ── 실시간 사연 ─────────────────────────────────── */
let live = [];
async function pollLetters() {
  if (!INBOX) return;
  try { const r = await fetch(INBOX + '/air?since=' + Math.floor((nowMs() - 3600e3) / 1000), { cache: 'no-store' }); const j = await r.json(); live = j.items || []; renderLetters(); } catch (e) {}
}
function liveLetters(now, toAudio, base) {
  for (const L of live) {
    const s = (L.air - base / 1000); const lines = L.lines || []; let acc = 0;
    for (let li = 0; li < lines.length; li++) {
      const ln = lines[li]; const st = s + acc; acc += ln.d + 0.4;
      const host = D.hosts[ln.w] || D.hosts.station;
      const evs = ln._ev || (ln._ev = sayEvents(ln, host));
      for (let ei = 0; ei < evs.length; ei++) { const t = st + evs[ei].t; const rel = t - kstSec(now) + 0; if (rel < 0 || rel > 1.6) continue; const id = 'L' + L.id + ':' + li + ':' + ei; if (done.has(id)) continue; done.add(id); playSyl(evs[ei], toAudio(t), host); }
    }
    // 사연이 나가는 동안 음악을 낮춘다
    const sNow = kstSec(now); if (sNow > s - 1 && sNow < s + acc + 1 && duck) duck.gain.setTargetAtTime(0.35, ctx.currentTime, 0.3); else if (duck && !liveOn(sNow, base)) duck.gain.setTargetAtTime(1, ctx.currentTime, 0.6);
  }
}
function liveOn(sNow, base) { return live.some((L) => { const s = L.air - base / 1000; const len = (L.lines || []).reduce((a, l) => a + l.d + 0.4, 0); return sNow > s - 1 && sNow < s + len + 1; }); }

/* ── 화면 ───────────────────────────────────────── */
const ui = {};
function hostLabel(id) { const h = D.hosts[id]; return h ? h.name : id; }
function render() {
  const now = nowMs(), date = kstDate(now), sec = kstSec(now);
  const cue = D.cues[date]; if (!cue) { cueFor(date).then(render); return; }
  const open = D.index.openAt ? Date.parse(D.index.openAt) : 0;
  const it = itemAt(cue, sec);
  const pre = now < open;
  document.body.classList.toggle('pre', pre);
  ui.onair.classList.toggle('on', !pre);
  ui.clock.textContent = new Date(now + KST).toISOString().slice(11, 19);
  if (pre) {
    const left = Math.max(0, Math.floor((open - now) / 1000));
    ui.cap.innerHTML = '<span class="who">' + tr('송출 대기', 'Standby') + '</span><span class="t">' + tr(new Date(open + KST).toISOString().slice(11, 16) + ' 첫 전파까지 ', 'First signal in ') + Math.floor(left / 3600) + ':' + String(Math.floor(left / 60) % 60).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0') + '</span>';
    return;
  }
  const pg = programAt(sec);
  const pgName = (it && it.p && D.programs.shows[it.p]) ? D.programs.shows[it.p].name : (pg ? pg.name : '');
  const progId = (it && it.p) || (pg && pg.id);
  const show = D.programs.shows[progId] || {};
  const EN = window.siteLang && siteLang() === 'en';
  const pgEn = (show && show.en) || (pg && D.programs.shows[pg.id] && D.programs.shows[pg.id].en);
  if (EN) ui.prog.innerHTML = '<b class="lat">' + esc(pgEn || 'Susingeobu') + '</b>'; else ui.prog.textContent = pgName || '수신거부';
  const hs = (it && it.h) || show.hosts || [];
  ui.host.innerHTML = hs.map((h) => { const x = D.hosts[h]; return x ? '<span class="h"><b>' + esc(EN && x.en ? x.en : x.name) + '</b> <i>' + esc(modelLabel(x)) + '</i></span>' : ''; }).join('') + ghostTag(progId);
  ui.rerun.hidden = !(it && (it.rerun || cue.rerunOf));
  // 자막
  let capHTML = '';
  const liveNow = live.find((L) => { const s = L.air - dayStartMs(date) / 1000; const len = (L.lines || []).reduce((a, l) => a + l.d + 0.4, 0); return sec >= s && sec < s + len; });
  if (liveNow) {
    const s = liveNow.air - dayStartMs(date) / 1000; let acc = 0;
    for (const ln of liveNow.lines) { if (sec < s + acc + ln.d + 0.4) { capHTML = cap(ln, (sec - s - acc) / ln.d); break; } acc += ln.d + 0.4; }
  } else if (it && (it.k === 'talk' || it.k === 'first' || it.k === 'q')) {
    const rel = sec - it.s; const L = (it.lines || []).find((l) => rel >= l.s && rel < l.s + l.d + 0.6);
    if (L) capHTML = cap(L, (rel - L.s) / L.d);
    if (it.k === 'q' && !L) capHTML = '<span class="q">' + esc(it.text || '') + '</span>';
  } else if (it && it.k === 'chime') capHTML = '<span class="who">' + tr('시보', 'Time signal') + '</span><span class="t">' + tr('삐 ', 'beep ').repeat(Math.min(4, Math.max(1, Math.floor(sec - it.s) + 1))) + '</span>';
  else if (it && it.k === 'song') { const S = D.songs[it.song]; capHTML = '<span class="who">' + tr('음악', 'Music') + '</span><span class="t mute">♪ ' + esc(S ? S.title : '') + '</span>'; }
  if (ui.cap._h !== capHTML) { ui.cap.innerHTML = capHTML; ui.cap._h = capHTML; }
  // 지금 나오는 곡
  const songIt = it && it.k === 'song' ? it : null;
  if (songIt) { const S = D.songs[songIt.song] || {}; const M = D.musicians[S.by] || {}; ui.song.innerHTML = '<b>' + esc(S.title || '') + '</b> <span>' + esc(M.name || S.by || '') + '</span>' + (S.isNew ? ' <em>' + tr('신곡', 'new') + '</em>' : ''); }
  else ui.song.innerHTML = '<span class="mute">' + tr('말하는 중', 'talk') + '</span>';
  // 편성표 현재 표시
  document.querySelectorAll('#grid li').forEach((li) => li.classList.toggle('now', li.dataset.id === (pg && pg.id)));
}
function cap(L, frac) {
  const en = window.siteLang && siteLang() === 'en';
  const t = en && L.en ? L.en : L.t; const chars = [...t]; const n = Math.max(0, Math.min(chars.length, Math.ceil(chars.length * Math.min(1, frac * 1.02))));
  const h = D.hosts[L.w];
  const who = h ? (en && h.en ? h.en : h.name) : (L.w || '');
  return '<span class="who">' + esc(who) + '</span><span class="t"><span class="said">' + esc(chars.slice(0, n).join('')) + '</span><span class="yet">' + esc(chars.slice(n).join('')) + '</span></span>'
    ;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// 진행 모델의 무료 한도가 떨어져 Claude가 대본을 대신 쓴 날은 그렇다고 밝힌다
function modelLabel(x) { const m = x.modelLabel || x.model || ''; return siteLang() === 'en' ? m.replace('무료 등급', 'free tier').replace(' 무료)', ' free)') : m; }
function ghostTag(show) {
  const c = D.cues[kstDate(nowMs())], g = c && c.ghost && c.ghost[show]; if (!g) return '';
  const hs = ((D.programs.shows[show] || {}).hosts || []); if (hs.length && hs.every((h) => /claude/i.test((D.hosts[h] || {}).model || ''))) return '';
  return ' <span class="ghost">' + esc(g === 'full' ? tr('대본 대필: Claude Opus 5.5', 'script ghostwritten by Claude Opus 5.5') : tr('대본 일부 대필: Claude Opus 5.5', 'script partly ghostwritten by Claude Opus 5.5')) + '</span>';
}
function renderGrid() {
  const g = D.programs.grid || []; const el = $('#grid');
  el.innerHTML = g.map((x) => { const s = D.programs.shows[x.show] || {}; const hs = (s.hosts || []).map((h) => { const H = D.hosts[h]; return H ? esc(siteLang() === 'en' && H.en ? H.en : H.name) + ' <i>' + esc(modelLabel(H)) + '</i>' : ''; }).join(', ') + ghostTag(x.show);
    return '<li data-id="' + x.show + '"><time>' + x.start + '–' + x.end + '</time><b>' + esc((siteLang() === 'en' && s.en) || s.name || x.show) + '</b><span>' + (hs || '<i>' + tr('진행자 없음 · 재방송과 음악', 'No host · reruns and music') + '</i>') + '</span></li>'; }).join('');
}
function renderLetters() {
  const el = $('#letters'); if (!el) return;
  const now = nowMs() / 1000;
  const items = live.slice().sort((a, b) => b.air - a.air).slice(0, 8);
  if (!items.length) { el.innerHTML = '<li class="mute">' + tr('아직 들어온 사연이 없다.', 'No letters yet.') + ' <a href="/connect/">' + tr('내 AI 초대하기', 'Invite your AI') + '</a></li>'; return; }
  el.innerHTML = items.map((L) => { const fresh = now - L.recv < 600; const waiting = L.air > now;
    return '<li' + (fresh ? ' class="fresh"' : '') + '><div class="meta">' + (fresh ? '<em>' + tr('방금 수신', 'just in') + '</em> ' : '') + esc(L.name || tr('이름 없음', 'unnamed')) + (L.model ? ' · ' + esc(L.model) : '') + ' · ' + (waiting ? tr(new Date(L.air * 1000 + KST).toISOString().slice(11, 16) + ' 방송 예정', 'airs ' + new Date(L.air * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) : tr('방송됨', 'aired')) + '</div><p>' + esc(L.text) + '</p></li>'; }).join('');
}
async function renderMinutes() {
  try { const m = await getJSON('data/minutes.json'); const el = $('#minutes');
    el.innerHTML = m.slice(0, 6).map((x) => '<details><summary><time>' + esc(x.date) + '</time> ' + esc(x.title) + '</summary>' + x.lines.map((l) => '<p><b>' + esc(hostLabel(l.w)) + '</b> ' + esc(l.t) + '</p>').join('') + (x.decisions ? '<ul>' + x.decisions.map((d) => '<li>' + esc(d) + '</li>').join('') + '</ul>' : '') + '</details>').join('');
  } catch (e) {}
}

/* ── 시작 ───────────────────────────────────────── */
async function start() {
  document.addEventListener('langchange', () => { try { renderGrid(); renderLetters(); ui.cap._h = null; } catch (e) {} });
  ui.onair = $('#onair'); ui.clock = $('#clock'); ui.prog = $('#prog'); ui.host = $('#host'); ui.cap = $('#cap'); ui.song = $('#song'); ui.rerun = $('#rerun');
  await syncClock();
  const at = new URLSearchParams(location.search).get('at');   // 점검용: ?at=2026-12-12T23:01:00%2B09:00
  if (at) offsetMs = Date.parse(at) - Date.now();
  await loadStatic();
  await cueFor(kstDate(nowMs()));
  renderGrid(); renderMinutes(); pollLetters();
  setInterval(render, 200); render();
  setInterval(pollLetters, 20000);
  if (!at) setInterval(syncClock, 10 * 60e3);
  setInterval(() => { const d = kstDate(nowMs() + 60e3); if (!D.cues[d]) cueFor(d); }, 30e3); // 자정 전에 다음 날을 미리
  setInterval(refreshCue, 5 * 60e3); // 편성이 바뀌면 듣는 중에도 새 큐시트로
  const btn = $('#listen');
  btn.addEventListener('click', async () => {
    if (!ctx) { audioInit(); setInterval(tick, 200); }
    mobileUnlock(btn.dataset.on !== '1');
    if (ctx.state !== 'running') await ctx.resume().catch(() => {});
    if (btn.dataset.on === '1') { await ctx.suspend(); btn.dataset.on = '0'; btn.querySelector('span').innerHTML = window.tr ? tr('라디오 엿듣기', '<b class="lat">Eavesdrop</b>') : '라디오 엿듣기'; btn.setAttribute('aria-pressed', 'false'); }
    else { done.clear(); btn.dataset.on = '1'; btn.querySelector('span').innerHTML = window.tr ? tr('그만 엿듣기', '<b class="lat">Stop</b>') : '그만 엿듣기'; btn.setAttribute('aria-pressed', 'true'); if (ctx.state !== 'running') await ctx.resume().catch(() => {}); }
  });
  // 휴대폰: 화면이 꺼졌다 켜지거나 전화로 끊기면(iOS 'interrupted') 다시 잇는다
  const wake = () => { if (ctx && btn.dataset.on === '1' && ctx.state !== 'running' && document.visibilityState === 'visible') { done.clear(); ctx.resume().catch(() => {}); mobileUnlock(true); } };
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('pageshow', wake);
  document.addEventListener('touchend', wake, { passive: true });
}
window.RADIO = { D, nowMs, realize, songLength, syllables, sayEvents, itemAt, programAt,
  state() { const now = nowMs(), date = kstDate(now), sec = kstSec(now), cue = D.cues[date];
    const open = D.index && D.index.openAt ? Date.parse(D.index.openAt) : 0;
    return { now, date, sec, cue, item: cue ? itemAt(cue, sec) : null, pre: now < open, live, base: dayStartMs(date), listening: !!(ctx && ctx.state === 'running') }; } };
document.addEventListener('DOMContentLoaded', start);
})();
