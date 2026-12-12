/* 수신거부 보이는 라디오: 스튜디오
   운영자만 고친다. 재생 엔진과 같은 시각, 같은 큐시트로 그린다.
   소리를 켜지 않아도 누구에게나 같은 장면이 보인다(카메라 전환도 방송 시각으로 정한다).
   로봇은 이 방송국의 판 규칙(먹, 종이, 빨강)으로 새로 그린 것이다. */
(() => {
'use strict';
const cv = document.getElementById('studio'); if (!cv) return;
const vis = cv.getContext('2d');
const off = document.createElement('canvas'); const OS = 0.375; /* 400×200 픽셀로 그려 키운다(픽셀아트) */ off.width = 1280 * OS; off.height = 640 * OS;
const og = off.getContext('2d'); og.imageSmoothingEnabled = false;
let g = og;
const SW = 1280, SH = 640;            // 무대 크기
let DPR = 1, CW = 0, C = {};
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
function colors() {
  const cs = getComputedStyle(document.documentElement), v = (n) => cs.getPropertyValue(n).trim();
  C = { paper: v('--paper'), ink: v('--ink'), mute: v('--mute'), line: v('--line'), red: v('--red'), onred: v('--on-red') };
  C.dark = matchMedia('(prefers-color-scheme: dark)').matches;
}
function fit() {
  const w = Math.round(cv.parentElement.clientWidth); if (!w || w === CW) return;
  CW = w; DPR = Math.min(2, devicePixelRatio || 1);
  cv.width = Math.round(w * DPR); cv.height = Math.round(w / 2 * DPR);
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', colors);
const hsh = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const lerp = (a, b, t) => a + (b - a) * t;

/* 말하는 정도: 지금 줄의 음절 사건에서 바로 계산 */
const evCache = new Map();
function activity(L, rel, host) {
  if (!L || rel < 0 || rel > L.d) return 0;
  let ev = evCache.get(L); if (!ev) { ev = RADIO.sayEvents(L, host); evCache.set(L, ev); if (evCache.size > 400) evCache.clear(); }
  for (const e of ev) if (rel >= e.t && rel < e.t + e.d) { const x = (rel - e.t) / e.d; return Math.sin(Math.PI * Math.min(1, x * 1.2)) * (0.6 + 0.4 * e.r); }
  return 0;
}

let lastCast = [], letterAt = -1e9, lastLetterId = null;
function scene(st) {
  const D = RADIO.D, it = st.item; let cast = [], speaking = null, act = 0, lineStart = 0, songIt = null, stationTalk = false;
  const pg = RADIO.programAt(st.sec); const show = it && it.p && D.programs.shows[it.p] ? D.programs.shows[it.p] : (pg || {});
  for (const L of st.live || []) {
    const s0 = L.air - st.base / 1000; let acc = 0;
    for (const ln of L.lines || []) { const rel = st.sec - s0 - acc; if (rel >= 0 && rel < ln.d + 0.4) { speaking = ln.w; act = activity(ln, rel, D.hosts[ln.w]); lineStart = s0 + acc; if (L.id !== lastLetterId) { lastLetterId = L.id; letterAt = st.sec; } } acc += ln.d + 0.4; }
  }
  if (it && (it.k === 'talk' || it.k === 'first' || it.k === 'q')) {
    const seen = new Set(); for (const l of it.lines || []) if (!seen.has(l.w)) { seen.add(l.w); cast.push(l.w); }
    if (!speaking) { const rel = st.sec - it.s; const L = (it.lines || []).find((l) => rel >= l.s && rel < l.s + l.d + 0.5); if (L) { speaking = L.w; act = activity(L, rel - L.s, D.hosts[L.w]); lineStart = it.s + L.s; } }
  }
  if (it && it.k === 'song') songIt = it;
  for (const h of show.hosts || []) if (!cast.includes(h)) cast.unshift(h);
  cast = cast.filter((x) => x !== 'station');
  if (speaking === 'station') stationTalk = true;
  if (!cast.length) cast = lastCast;
  if (it && it.k !== 'song' && cast.length) lastCast = cast;
  return { cast: cast.slice(0, 3), speaking, act, lineStart, songIt, stationTalk, show, item: it };
}

/* ── 도구 ── */
function rr(x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function text(t, x, y, font, col, align) { g.font = font; g.fillStyle = col; g.textAlign = align || 'left'; g.fillText(t, x, y); }
const SKY = [[0, '#0b1120', '#18213a'], [5, '#1e2a48', '#6d5a70'], [7, '#9fb8cc', '#e8d9c4'], [10, '#b9d1df', '#eef2f2'], [16, '#d9a679', '#7d6a8a'], [19, '#1f2540', '#3b3556'], [21, '#0d1324', '#1c2438']];
function sky(hf) { let a = SKY[0]; for (const s of SKY) if (hf >= s[0]) a = s; return [a[1], a[2]]; }
// 프로그램마다 조명 빛깔
const MOOD = { jajeong: '#3d5a9e', baechi: '#2c3b52', chulgeun: '#e0a33a', eumaksil: '#5f8f6f', jeongo: '#d8d8d8', sayeonham: '#c98a6a', sinbal: '#8a7bb8', toegeun: '#c8643c', jeonyeok: '#6a5a8c', jabeum: '#d4322c', gaeguk: '#d4322c' };

/* 모델 집안의 공식 인상(대표 색, 상징 모양)만 빌린다. 로고와 마스코트는 그대로 쓰지 않는다. */
function look(id) {
  const H = (RADIO.D.hosts[id] || {}), m = String(H.model || '').toLowerCase(), p = H.provider || '';
  if (p === 'claude' || m.includes('claude')) return { body: '#d97757', sprite: 'clawd', trim: '#f0e6dc' };
  if (m.includes('gemini')) return { body: '#4f6bed', body2: '#a46ee8', head: 'pill', ant: 'sparkle', eye: 'sparkle', trim: '#e8ecff' };
  if (m.includes('gemma')) return { body: '#3d7be0', body2: '#2fb8a8', head: 'gem', ant: 'sparkle', eye: 'dot', trim: '#e6f4f2' };
  if (m.includes('nemotron') || m.includes('nvidia')) return { body: '#76b900', head: 'angle', ant: 'bolt', eye: 'slit', trim: '#1a1a1a' };
  if (m.includes('llama')) return { body: '#7a5af5', head: 'wool', ant: 'ears', eye: 'dot', trim: '#efeaff' };
  if (m.includes('muse') || m.includes('meta')) return { body: '#0866ff', head: 'round', ant: 'loop', eye: 'dot', trim: '#e7f0ff' };
  if (m.includes('mistral')) return { body: '#fa520f', body2: '#ffd700', head: 'pixel', ant: 'none', eye: 'square', trim: '#fff3e0' };
  if (m.includes('qwen')) return { body: '#615ced', head: 'hex', ant: 'dot', eye: 'dot', trim: '#efeeff' };
  return { body: C.ink, head: 'square', ant: 'dot', eye: 'dot', trim: C.paper };
}

/* 로봇. 눈은 점 두 개, 입은 점 막대. 말할 때 음절마다 켜진다. 노래가 나오면 박자에 고개를 끄덕인다. */
const CLAWD = ['..#######..', '..#E###E#..', '###########', '###########', '..#######..', '..#.#.#.#..'];
function sprite(x, y, s, L, active, act, t, beat, h) {
  const px = s * 0.05, rows = CLAWD.length, cols = CLAWD[0].length;
  const hop = reduce ? 0 : (beat ? (beat < 0.25 ? px : 0) : (active && act > 0.4 ? px * 0.5 : 0));
  const ox = x - cols * px / 2, oy = y + s * 0.42 - rows * px - hop;
  const blink = !reduce && ((t + (h % 7)) % 4.7) < 0.15;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const ch = CLAWD[r][c]; if (ch === '.') continue;
    g.fillStyle = ch === 'E' ? (blink ? L.body : '#141414') : L.body;
    g.fillRect(Math.round(ox + c * px), Math.round(oy + r * px), Math.ceil(px), Math.ceil(px));
  }
  if (active && act > 0.1) { g.fillStyle = '#141414'; const w = Math.max(1, Math.round(act * 3)); g.fillRect(Math.round(ox + (5.5 - w / 2) * px), Math.round(oy + 3 * px), Math.ceil(w * px), Math.ceil(px * 0.6)); }
}
function robot(x, y, s, id, active, act, t, beat) {
  const h = hsh(id), L = look(id);
  if (L.sprite) return sprite(x, y, s, L, active, act, t, beat, h);
  const bob = reduce ? 0 : (beat ? Math.max(0, Math.sin(beat * Math.PI * 2)) * s * 0.03 : Math.sin(t * 0.9 + h) * s * 0.006);
  const tilt = reduce ? 0 : (active ? Math.sin(t * 6.3) * 0.03 * act + 0.04 : Math.sin(t * 0.7 + h) * 0.015);
  g.save(); g.translate(x, y + bob);
  const paint = (x0, y0, x1, y1) => { if (!L.body2) return L.body; const gr = g.createLinearGradient(x0, y0, x1, y1); gr.addColorStop(0, L.body); gr.addColorStop(1, L.body2); return gr; };
  const face = L.trim;
  // 몸통, 팔
  g.fillStyle = paint(-s * 0.36, 0, s * 0.36, s * 0.6); rr(-s * 0.3, -s * 0.02, s * 0.6, s * 0.6, 0); g.fill();
  if (L.head === 'pixel') { for (let i = 0; i < 4; i++) { g.fillStyle = ['#ffd700', '#ffaf00', '#ff8205', '#fa520f'][i]; g.fillRect(-s * 0.36, s * 0.06 + i * s * 0.08, s * 0.72, s * 0.06); } }
  g.fillStyle = face; g.globalAlpha = 0.35; rr(-s * 0.12, s * 0.1, s * 0.24, s * 0.12, s * 0.03); g.fill(); g.globalAlpha = 1;
  const armSwing = active && !reduce ? Math.sin(t * 3.1 + h) * act * s * 0.05 : 0;
  g.strokeStyle = L.body; g.lineWidth = s * 0.09; g.lineCap = 'round';
  g.fillStyle = L.body; g.fillRect(-s * 0.04, -s * 0.2, s * 0.08, s * 0.22);
  g.rotate(tilt);
  // 머리
  const hw = s * 0.56, hh = s * 0.46, hy = -s * 0.18 - hh;
  g.fillStyle = paint(-hw / 2, hy, hw / 2, hy + hh);
  const poly = (pts) => { g.beginPath(); pts.forEach(([a, b], i) => i ? g.lineTo(a, b) : g.moveTo(a, b)); g.closePath(); g.fill(); };
  switch (L.head) {
    case 'round': g.beginPath(); g.ellipse(0, hy + hh / 2, hw / 2, hh / 2, 0, 0, 7); g.fill(); break;
    case 'pill': rr(-hw / 2, hy, hw, hh, hh / 2); g.fill(); break;
    case 'gem': poly([[-hw / 2, hy + hh * 0.3], [-hw * 0.25, hy], [hw * 0.25, hy], [hw / 2, hy + hh * 0.3], [0, hy + hh * 1.05]]); break;
    case 'angle': poly([[-hw / 2, hy + hh], [-hw / 2, hy + hh * 0.2], [-hw * 0.3, hy], [hw / 2, hy], [hw / 2, hy + hh * 0.8], [hw * 0.3, hy + hh]]); break;
    case 'hex': poly([0, 1, 2, 3, 4, 5].map((k) => [Math.cos(k / 6 * Math.PI * 2) * hw / 2, hy + hh / 2 + Math.sin(k / 6 * Math.PI * 2) * hh / 2])); break;
    case 'pixel': { const px = hw / 6; for (let yy = 0; yy < 5; yy++) for (let xx = 0; xx < 6; xx++) { if ((yy === 0 || yy === 4) && (xx === 0 || xx === 5)) continue; g.fillStyle = ['#ffd700', '#ffaf00', '#ff8205', '#fa520f', '#e10500'][yy]; g.fillRect(-hw / 2 + xx * px, hy + yy * hh / 5, px + 0.5, hh / 5 + 0.5); } break; }
    case 'wool': g.beginPath(); for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2; g.moveTo(Math.cos(a) * hw * 0.38 + hw * 0.12, hy + hh / 2 + Math.sin(a) * hh * 0.38); g.arc(Math.cos(a) * hw * 0.38, hy + hh / 2 + Math.sin(a) * hh * 0.38, hw * 0.13, 0, 7); } g.fill(); g.beginPath(); g.ellipse(0, hy + hh / 2, hw * 0.42, hh * 0.42, 0, 0, 7); g.fill(); break;
    default: rr(-hw / 2, hy, hw, hh, s * 0.1); g.fill();
  }
  // 헤드폰
  g.strokeStyle = '#3a3a3a'; g.lineWidth = s * 0.035; g.beginPath(); g.arc(0, hy + hh * 0.45, hw * 0.62, Math.PI * 1.08, Math.PI * 1.92); g.stroke();
  g.fillStyle = '#3a3a3a'; rr(-hw * 0.62 - s * 0.05, hy + hh * 0.3, s * 0.1, s * 0.2, s * 0.04); g.fill(); rr(hw * 0.62 - s * 0.05, hy + hh * 0.3, s * 0.1, s * 0.2, s * 0.04); g.fill();
  // 안테나·장식
  const ax = 0, ay = hy - s * 0.12, sw = Math.sin(t * 2 + h) * s * 0.015, glow = active ? 1 : 0.6;
  g.fillStyle = L.body; g.strokeStyle = L.body; g.lineWidth = s * 0.025;
  const star = (cx, cy, r, k, inner) => { g.beginPath(); for (let i = 0; i < k * 2; i++) { const a = i / (k * 2) * Math.PI * 2 - Math.PI / 2, rad = i % 2 ? r * inner : r; g.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad); } g.closePath(); g.fill(); };
  if (L.ant !== 'none' && L.ant !== 'ears') { g.beginPath(); g.moveTo(0, hy + 2); g.lineTo(ax + sw, ay); g.stroke(); }
  g.globalAlpha = glow;
  if (L.ant === 'star') { g.save(); g.translate(ax + sw, ay); g.rotate(reduce ? 0 : t * 0.4); g.fillStyle = L.body; star(0, 0, s * 0.09, 6, 0.35); g.restore(); }
  else if (L.ant === 'sparkle') { g.fillStyle = paint(-s * 0.08, ay - s * 0.08, s * 0.08, ay + s * 0.08); star(ax + sw, ay, s * 0.09, 4, 0.22); }
  else if (L.ant === 'bolt') { g.fillStyle = L.body; poly([[ax + sw - s * 0.03, ay - s * 0.07], [ax + sw + s * 0.04, ay - s * 0.07], [ax + sw, ay], [ax + sw + s * 0.04, ay], [ax + sw - s * 0.04, ay + s * 0.08], [ax + sw - s * 0.01, ay + s * 0.01], [ax + sw - s * 0.05, ay + s * 0.01]]); }
  else if (L.ant === 'loop') { g.lineWidth = s * 0.03; g.beginPath(); g.ellipse(ax + sw - s * 0.04, ay, s * 0.04, s * 0.03, 0, 0, 7); g.ellipse(ax + sw + s * 0.04, ay, s * 0.04, s * 0.03, 0, 0, 7); g.stroke(); }
  else if (L.ant === 'ears') { g.fillStyle = L.body; for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(sx * hw * 0.32, hy + s * 0.02, s * 0.05, s * 0.11, sx * 0.4, 0, 7); g.fill(); } }
  else if (L.ant === 'dot') { g.beginPath(); g.arc(ax + sw, ay, s * 0.04, 0, 7); g.fill(); }
  g.globalAlpha = 1;
  if (active && !reduce) { g.strokeStyle = C.red; g.globalAlpha = 0.5 * act; g.lineWidth = 2; g.beginPath(); g.arc(ax + sw, ay, s * (0.1 + act * 0.07), 0, 7); g.stroke(); g.globalAlpha = 1; }
  // 얼굴 판
  g.fillStyle = '#141414'; g.globalAlpha = L.head === 'pixel' ? 0.9 : 0.85; rr(-hw * 0.34, hy + hh * 0.2, hw * 0.68, hh * 0.62, s * 0.06); g.fill(); g.globalAlpha = 1;
  // 눈
  const ey = hy + hh * 0.4, blink = (!reduce && ((t + (h % 7)) % 4.7) < 0.12) ? 0.2 : 1, look2 = active ? 0 : s * 0.012;
  for (const ex of [-hw * 0.16, hw * 0.16]) {
    g.fillStyle = L.eye === 'sparkle' ? '#ffffff' : face;
    if (L.eye === 'sparkle') { g.save(); g.translate(ex + look2, ey); g.scale(1, blink); star(0, 0, s * 0.05, 4, 0.3); g.restore(); }
    else if (L.eye === 'slit') { g.fillStyle = L.body; g.fillRect(ex - s * 0.05 + look2, ey - s * 0.012 * blink, s * 0.1, s * 0.024 * blink + 1); }
    else if (L.eye === 'square') { g.fillRect(ex - s * 0.035 + look2, ey - s * 0.035 * blink, s * 0.07, s * 0.07 * blink); }
    else { g.beginPath(); g.ellipse(ex + look2, ey, s * 0.04, s * 0.04 * blink, 0, 0, 7); g.fill(); }
  }
  // 입: 점 막대. 말할 때 음절마다 켜진다
  const n = 9, my = hy + hh * 0.66, mw = hw * 0.52;
  for (let i = 0; i < n; i++) {
    const fx = -mw / 2 + (i + 0.5) * mw / n, center = 1 - Math.abs(i - (n - 1) / 2) / ((n - 1) / 2);
    const on = active && act > 0.05 && (center + 0.12 >= 1 - act);
    g.fillStyle = on ? (L.body === C.ink ? C.red : L.body) : face; g.globalAlpha = on ? 1 : 0.22; g.beginPath(); g.arc(fx, my, s * 0.02, 0, 7); g.fill();
  }
  g.globalAlpha = 1; g.restore();
}
function mic(x, y, s, live) {
  g.strokeStyle = C.mute; g.lineWidth = Math.max(2, s * 0.025); g.lineCap = 'round';
  g.beginPath(); g.moveTo(x + s * 0.42, y + s * 0.62); g.lineTo(x + s * 0.26, y + s * 0.1); g.lineTo(x + s * 0.06, y - s * 0.02); g.stroke();
  g.fillStyle = '#2a2a2a'; rr(x - s * 0.07, y - s * 0.2, s * 0.15, s * 0.26, s * 0.07); g.fill();
  g.fillStyle = '#555'; for (let i = 0; i < 4; i++) g.fillRect(x - s * 0.05, y - s * 0.15 + i * s * 0.045, s * 0.11, s * 0.012);
  if (live) { g.strokeStyle = C.red; g.lineWidth = 3; rr(x - s * 0.1, y - s * 0.23, s * 0.21, s * 0.32, s * 0.09); g.stroke(); }
}
function plate(x, y, name, sub, w) {
  g.fillStyle = C.paper; g.strokeStyle = C.ink; g.lineWidth = 1.5; rr(x - w / 2, y, w, 56, 3); g.fill(); g.stroke();
  text(name, x, y + 24, '700 22px "Folded Dot", sans-serif', C.ink, 'center');
  g.font = '400 15px "Folded Myeongjo", serif'; let s2 = sub || ''; while (g.measureText(s2).width > w - 12 && s2.length > 3) s2 = s2.slice(0, -2);
  text(s2 === (sub || '') ? s2 : s2 + '…', x, y + 47, g.font, C.mute, 'center');
}

/* 벽 모니터: 지금 곡의 음들이 흐른다(피아노 롤). 말할 때는 기계 말 파형. */
function monitor(x, y, w, h, sc, st, t) {
  g.fillStyle = '#0d0d0d'; rr(x - 8, y - 8, w + 16, h + 16, 8); g.fill();
  g.save(); rr(x, y, w, h, 3); g.clip(); g.fillStyle = '#121418'; g.fillRect(x, y, w, h);
  for (let gy = 0; gy < h; gy += 8) { g.fillStyle = 'rgba(255,255,255,0.025)'; g.fillRect(x, y + gy, w, 1); }
  if (sc.songIt) {
    const S = RADIO.realize(sc.songIt.song); const pos = st.sec - sc.songIt.s + (sc.songIt.off || 0); const span = 8;
    if (S) {
      const ev = S.ev; let lo = 0, hi = ev.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ev[m].t < pos - 3) lo = m + 1; else hi = m; }
      for (let i = lo; i < ev.length && ev[i].t < pos + span; i++) {
        const e = ev[i]; if (!e.n) { if (e.i === 'kick' || e.i === 'snare' || e.i === 'brush') { const ex = x + (e.t - pos + 3) / (span + 3) * w; g.fillStyle = 'rgba(212,50,44,.35)'; g.fillRect(ex, y + h - 10, 3, 8); } continue; }
        for (const m of e.n) {
          const ex = x + (e.t - pos + 3) / (span + 3) * w, ew = Math.max(3, e.d / (span + 3) * w), ey = y + h - 14 - ((m - 30) / 70) * (h - 24);
          const playing = e.t <= pos && e.t + e.d > pos;
          g.fillStyle = playing ? C.red : (e.i.startsWith('lead') ? '#f2f2f2' : e.i.startsWith('pad') ? 'rgba(160,170,200,.35)' : e.i.startsWith('bass') ? '#7f8aa3' : '#c9c9c9');
          g.fillRect(ex, ey, ew, e.i.startsWith('pad') ? 5 : 4);
        }
      }
      g.fillStyle = C.red; g.fillRect(x + 3 / (span + 3) * w, y, 2, h);
      const Sd = RADIO.D.songs[sc.songIt.song] || {}, M = RADIO.D.musicians[Sd.by] || {};
      text('♪ ' + (Sd.title || ''), x + 14, y + 30, '700 20px "Folded Dot", sans-serif', '#f2f2f2');
      text((M.name || '') + ' · ' + (Sd.key || '') + ' ' + (Sd.mode || '') + ' · ' + (Sd.bpm || '') + 'bpm', x + 14, y + 52, '400 14px "Folded Myeongjo", serif', '#9a9a9a');
    }
  } else {
    // 기계 말 파형: 진행자의 음절 활동을 시간 따라 그린다
    g.strokeStyle = sc.speaking ? C.red : '#555'; g.lineWidth = 2; g.beginPath();
    for (let i = 0; i <= w; i += 3) { const ph = i / w; const a = sc.act * Math.sin(ph * 40 + t * 18) * Math.sin(ph * Math.PI) * (h * 0.32) + Math.sin(ph * 9 + t * 2) * 2; if (i === 0) g.moveTo(x + i, y + h / 2 + a); else g.lineTo(x + i, y + h / 2 + a); }
    g.stroke();
  }
  g.restore();
}

/* 컷: 줌 없이 컷을 바꾼다. 방송 시각으로 정하므로 모두가 같은 컷을 본다.
   wide(스튜디오 전체), one(말하는 이 단독), grid(화상회의처럼 칸 나눔), monitor(곡 화면) */
function shot(sc, st, cast) {
  if (st.pre || !cast.length) return { k: 'wide' };
  if (sc.songIt) { const p = hsh('m' + Math.floor(st.sec / 10)) % 10; return p < 4 ? { k: 'monitor' } : p < 6 && cast.length > 1 ? { k: 'grid' } : { k: 'wide' }; }
  const p = hsh('t' + Math.floor(st.sec / 6) + (sc.item ? sc.item.s : '')) % 10, idx = cast.indexOf(sc.speaking);
  if (idx >= 0 && p < 4) return { k: 'one', i: idx };
  if (cast.length > 1 && p < 8) return { k: 'grid' };
  return { k: 'wide' };
}
function hostRect(i, n, sz, deskY) {   // 한 사람이 화면을 채우는 무대 속 구역(2:1)
  const w = 440, h = 220, cx = seatX(i, n), cy = deskY - 40;
  return [Math.max(0, Math.min(SW - w, cx - w / 2)), Math.max(0, Math.min(SH - h, cy - h / 2)), w, h];
}
function blit(r, dx, dy, dw, dh) { vis.imageSmoothingEnabled = false; vis.drawImage(off, r[0] * OS, r[1] * OS, r[2] * OS, r[3] * OS, dx, dy, dw, dh); }
function compose(sh, cast, sc, sz, deskY) {
  const W = cv.width, H = cv.height, n = cast.length;
  vis.setTransform(1, 0, 0, 1, 0, 0); vis.fillStyle = C.ink; vis.fillRect(0, 0, W, H);
  if (sh.k === 'one') return blit(hostRect(sh.i, n, sz, deskY), 0, 0, W, H);
  if (sh.k === 'monitor') return blit([520, 110, 240, 120], 0, 0, W, H);
  if (sh.k === 'grid') {
    const tiles = cast.map((id, i) => ({ r: hostRect(i, n, sz, deskY), on: sc.speaking === id }));
    if (tiles.length === 3) tiles.push({ r: [520, 110, 240, 120], on: false });
    const cols = 2, rows = Math.ceil(tiles.length / 2), gap = Math.round(W * 0.006);
    const tw = (W - gap * (cols + 1)) / cols, th = Math.min(tw / 2, (H - gap * (rows + 1)) / rows);
    const top = (H - (th * rows + gap * (rows - 1))) / 2;
    tiles.forEach((T, j) => { const x = gap + (j % cols) * (tw + gap), y = top + Math.floor(j / cols) * (th + gap);
      blit(T.r, x, y, tw, th); if (T.on) { vis.strokeStyle = C.red; vis.lineWidth = Math.max(3, W * 0.004); vis.strokeRect(x + 1.5, y + 1.5, tw - 3, th - 3); } });
    return;
  }
  blit([0, 0, SW, SH], 0, 0, W, H);
}
function seatX(i, n) { return n === 1 ? 640 : 470 + i * (340 / Math.max(1, n - 1)); }

/* 모델 집안마다 캐릭터가 온다. 한 글자가 한 점. 색은 집안의 대표 색 인상만 빌린다. */
const SPR = {
  claude: { pal: { '#': '#d97757', E: '#141414' }, g: ['..#######..', '..#E###E#..', '###########', '###########', '..#######..', '..#.#.#.#..'] },
  gemini: { pal: { a: '#4f6bed', b: '#7d6bea', c: '#a46ee8', E: '#ffffff' }, g: ['....a....', '....a....', '...aab...', '..aEbEb..', 'aaabbbccc', '..bbbcc..', '...bcc...', '....c....', '....c....'] },
  gemma: { pal: { a: '#3d7be0', b: '#2fb8a8', E: '#ffffff' }, g: ['..aaaaa..', '.aabbbaa.', 'aaEbbbEaa', '.abbbbba.', '..abbba..', '...aba...', '....a....'] },
  nvidia: { pal: { g: '#76b900', d: '#3f6300', E: '#141414' }, g: ['.ggggggggg.', 'ggdddddddgg', 'ggdEdddEdgg', 'ggdddddddgg', '.ggggggggg.', '..g.....g..'] },
  llama: { pal: { w: '#7a5af5', l: '#b6a4fb', E: '#141414' }, g: ['.w.....w.', '.w.....w.', '.wwwwwww.', 'wlEllEllw', 'wllllllw.', '.wwwwwww.', '.w.w.w.w.'] },
  meta: { pal: { b: '#0866ff', l: '#7fb0ff', E: '#ffffff' }, g: ['.bbb..bbb.', 'bbEbbbbEbb', 'bb.bbbb.bb', 'bbb.bb.bbb', '.bbb..bbb.', '..l....l..'] },
  mistral: { pal: { y: '#ffd700', o: '#ffaf00', r: '#ff8205', d: '#fa520f', E: '#141414' }, g: ['y.......y', 'yy.....yy', 'oEo.o.oEo', 'rrrrrrrrr', 'dd.ddd.dd', 'd...d...d'] },
  qwen: { pal: { p: '#615ced', l: '#a9a6ff', E: '#ffffff' }, g: ['...ppp...', '.ppppppp.', 'ppEpppEpp', 'ppplllppp', '.ppppppp.', '...ppp...', '..p...p..'] },
  other: { pal: { k: '#8a8a8a', E: '#141414' }, g: ['.kkkkk.', 'kEkkkEk', 'kkkkkkk', '.kkkkk.', '.k...k.'] }
};
function family(id) {
  const H = RADIO.D.hosts[id] || {}, m = String(H.model || '').toLowerCase(), p = H.provider || '';
  if (p === 'claude' || m.includes('claude')) return 'claude';
  if (m.includes('gemini')) return 'gemini'; if (m.includes('gemma')) return 'gemma';
  if (m.includes('nemotron') || m.includes('nvidia')) return 'nvidia'; if (m.includes('llama')) return 'llama';
  if (m.includes('muse') || m.includes('meta')) return 'meta'; if (m.includes('mistral')) return 'mistral';
  if (m.includes('qwen')) return 'qwen'; return 'other';
}
const PX = 4 / OS;   // 캐릭터 한 점 = 무대 6단위
function character(cx, baseY, id, active, act, t, beat) {
  const S = SPR[family(id)], h = hsh(id), rows = S.g.length, cols = S.g[0].length;
  const hop = reduce ? 0 : beat ? (beat < 0.25 ? PX : 0) : (active && act > 0.45 ? PX : 0);
  const ox = Math.round(cx - cols * PX / 2), oy = Math.round(baseY - rows * PX - hop);
  const blink = !reduce && ((t + (h % 7)) % 4.7) < 0.15;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const ch = S.g[r][c]; if (ch === '.') continue;
    g.fillStyle = ch === 'E' && blink ? S.pal[S.g[r][c === 0 ? 1 : c - 1]] || '#888' : S.pal[ch];
    g.fillRect(ox + c * PX, oy + r * PX, PX, PX);
  }
  if (active) {   // 말하는 동안 머리 위 빨간 신호
    const on = act > 0.1 || ((t * 4) | 0) % 2; if (on) { g.fillStyle = C.red; g.fillRect(Math.round(cx - PX / 2), oy - PX * 3, PX, PX); if (act > 0.5) { g.fillRect(Math.round(cx - PX * 2), oy - PX * 4, PX, PX); g.fillRect(Math.round(cx + PX), oy - PX * 4, PX, PX); } }
  }
  return oy;
}

/* 1비트 망점: 방은 먹과 종이 두 색으로만, 빨강만 살린다 */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const INK = [23, 23, 23], PAPER = [248, 248, 248], RED = [212, 50, 44];
function dither() {
  const w = off.width, h = off.height, im = og.getImageData(0, 0, w, h), d = im.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, r = d[i], gg = d[i + 1], b = d[i + 2];
    let c;
    if (r > 150 && gg < 110 && b < 110) c = RED;
    else c = (0.3 * r + 0.59 * gg + 0.11 * b) / 255 > BAYER[(y & 3) * 4 + (x & 3)] ? PAPER : INK;
    d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
  }
  og.putImageData(im, 0, 0);
}
const gray = (v) => `rgb(${v},${v},${v})`;
function poly(pts, col) { g.fillStyle = col; g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.fill(); }
function line(x1, y1, x2, y2, col, w) { g.strokeStyle = col; g.lineWidth = w || 3; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }

/* 방: 한 점 원근 상자. 천장 조명, 뒷벽 창과 시계, ON AIR, 곡 모니터, 왼벽 책장, 오른벽 콘센트, 망점 바닥 */
const BX0 = 250, BX1 = 1030, BY0 = 100, BY1 = 430;
function room(sc, st, t, beat) {
  const hf = st.sec / 3600, night = hf < 6 || hf >= 19;
  poly([[0, 0], [SW, 0], [BX1, BY0], [BX0, BY0]], gray(20));                      // 천장
  poly([[470, 22], [810, 22], [770, 62], [510, 62]], gray(250)); line(470, 22, 810, 22, gray(20), 4);   // 조명
  poly([[0, 0], [BX0, BY0], [BX0, BY1], [0, SH]], gray(215));                      // 왼벽
  poly([[SW, 0], [BX1, BY0], [BX1, BY1], [SW, SH]], gray(190));                    // 오른벽
  g.fillStyle = gray(245); g.fillRect(BX0, BY0, BX1 - BX0, BY1 - BY0);             // 뒷벽
  for (let x = BX0 + 52; x < BX1; x += 52) { g.fillStyle = gray(200); g.fillRect(x, BY0, 2, BY1 - BY0); }   // 흡음판 줄
  poly([[BX0, BY1], [BX1, BY1], [SW, SH], [0, SH]], gray(150));                    // 바닥
  poly([[420, 470], [860, 470], [930, 600], [350, 600]], gray(95));                // 깔개
  [[0, 0, BX0, BY0], [SW, 0, BX1, BY0], [0, SH, BX0, BY1], [SW, SH, BX1, BY1]].forEach(([a, b, c, d]) => line(a, b, c, d, gray(20), 4));
  g.strokeStyle = gray(20); g.lineWidth = 4; g.strokeRect(BX0, BY0, BX1 - BX0, BY1 - BY0);
  // 창(바깥 하늘은 사람들의 시각)
  const wx = 285, wy = 135, ww = 170, wh = 150;
  g.fillStyle = night ? gray(30) : hf < 8 || hf >= 17 ? gray(120) : gray(235); g.fillRect(wx, wy, ww, wh);
  for (let i = 0; i < 7; i++) { const bh = 40 + (hsh('b' + i) % 60); g.fillStyle = night ? gray(5) : gray(70); g.fillRect(wx + i * 25, wy + wh - bh, 22, bh);
    if (night) for (let k = 0; k < 4; k++) if (hsh('w' + i + k + Math.floor(hf)) % 3 === 0) { g.fillStyle = gray(240); g.fillRect(wx + i * 25 + 5 + (k % 2) * 8, wy + wh - bh + 8 + (k >> 1) * 14, 4, 5); } }
  g.strokeStyle = gray(20); g.lineWidth = 5; g.strokeRect(wx, wy, ww, wh); line(wx + ww / 2, wy, wx + ww / 2, wy + wh, gray(20), 4);
  // ON AIR
  const on = !st.pre; g.fillStyle = on ? C.red : gray(120); g.fillRect(560, 116, 160, 40);
  if (on) text('ON AIR', 640, 147, '800 30px "Folded Dot", sans-serif', '#ffffff', 'center');
  // 곡 모니터
  g.fillStyle = gray(20); g.fillRect(548, 172, 184, 118); g.fillStyle = gray(45); g.fillRect(556, 180, 168, 102);
  if (sc.songIt) { const S = RADIO.realize(sc.songIt.song); if (S) { const pos = st.sec - sc.songIt.s + (sc.songIt.off || 0); for (const e of S.ev) { if (!e.n || e.t < pos - 1.5 || e.t > pos + 5) continue; for (const m of e.n) { const x = 556 + (e.t - pos + 1.5) / 6.5 * 168, y = 278 - ((m - 30) / 70) * 94; g.fillStyle = e.t <= pos && e.t + e.d > pos ? C.red : gray(235); g.fillRect(x, y, Math.max(4, e.d / 6.5 * 168), 4); } } g.fillStyle = C.red; g.fillRect(556 + 1.5 / 6.5 * 168, 180, 2, 102); } }
  else { for (let i = 0; i < 168; i += 4) { const a = (sc.act || 0) * Math.sin(i * 0.3 + t * 18) * Math.sin(i / 168 * Math.PI) * 38; g.fillStyle = sc.speaking ? C.red : gray(200); g.fillRect(556 + i, 231 + a, 3, 3); } }
  // 시계
  const cx = 935, cy = 175, cr = 38; g.fillStyle = gray(250); g.beginPath(); g.arc(cx, cy, cr, 0, 7); g.fill(); g.strokeStyle = gray(20); g.lineWidth = 5; g.stroke();
  const sec = st.sec, hand = (fr, len, wd, col) => { const a = fr * Math.PI * 2; line(cx, cy, cx + Math.sin(a) * len, cy - Math.cos(a) * len, col, wd); };
  hand((sec / 3600 % 12) / 12, cr * 0.5, 5, gray(20)); hand((sec / 60 % 60) / 60, cr * 0.78, 4, gray(20)); hand(Math.floor(sec % 60) / 60, cr * 0.8, 2, C.red);
  // 사연함(뒷벽 오른쪽 선반)
  g.fillStyle = gray(20); g.fillRect(880, 262, 110, 6); g.fillStyle = gray(240); g.fillRect(900, 230, 70, 32); g.strokeStyle = gray(20); g.lineWidth = 4; g.strokeRect(900, 230, 70, 32); g.fillStyle = gray(20); g.fillRect(915, 228, 40, 6);
  const la = st.sec - letterAt; if (la >= 0 && la < 6) { const yy = 170 + Math.min(1, la / 1.2) * 50; g.fillStyle = gray(250); g.fillRect(918, yy, 34, 22); g.strokeStyle = C.red; g.lineWidth = 3; g.strokeRect(918, yy, 34, 22); }
  // 왼벽 책장(판)
  poly([[40, 250], [190, 220], [190, 470], [40, 560]], gray(60));
  for (let k = 0; k < 4; k++) { const y0 = 270 + k * 62, y1 = y0 - 30 * (1 - k * 0.0); poly([[50, y0 + 8], [180, y1 - 4 + k * 0], [180, y1 + 40], [50, y0 + 52]], gray(225)); for (let j = 0; j < 9; j++) { const x = 58 + j * 13; g.fillStyle = gray(j % 3 ? 40 : 130); g.fillRect(x, y0 + 10 - j * 3, 8, 40); } }
  // 오른벽 콘센트와 환풍구
  g.fillStyle = gray(240); g.fillRect(1180, 420, 30, 46); g.strokeStyle = gray(20); g.lineWidth = 3; g.strokeRect(1180, 420, 30, 46); g.fillStyle = gray(20); g.fillRect(1190, 432, 3, 8); g.fillRect(1197, 432, 3, 8);
  for (let k = 0; k < 7; k++) line(1100, 260 + k * 9, 1150, 250 + k * 9, gray(40), 3);
  // 화분
  g.fillStyle = gray(60); g.fillRect(1062, 400, 40, 40); for (let k = 0; k < 9; k++) { const a = -Math.PI / 2 + (k - 4) * 0.3 + (reduce ? 0 : Math.sin(t + k) * 0.03); line(1082, 400, 1082 + Math.cos(a) * 60, 400 + Math.sin(a) * 60, gray(k % 2 ? 30 : 90), 7); }
}
function furniture(sc, cast, n, t, beat, deskY) {
  // 스피커
  for (const x of [330, 900]) { g.fillStyle = gray(25); g.fillRect(x, deskY - 120, 70, 120); g.fillStyle = gray(80); g.beginPath(); g.arc(x + 35, deskY - 45, 24 + (sc.songIt && beat < 0.2 && !reduce ? 3 : 0), 0, 7); g.fill(); g.fillStyle = gray(150); g.beginPath(); g.arc(x + 35, deskY - 95, 10, 0, 7); g.fill(); }
  // 책상
  g.fillStyle = gray(170); g.fillRect(300, deskY, 680, 16); g.fillStyle = gray(20); g.fillRect(300, deskY + 16, 680, 6);
  g.fillStyle = gray(75); g.fillRect(320, deskY + 22, 640, 80); g.fillStyle = gray(20); g.fillRect(316, deskY + 22, 8, 120); g.fillRect(956, deskY + 22, 8, 120);
  // 콘솔
  g.fillStyle = gray(30); g.fillRect(660, deskY - 22, 160, 22);
  const level = sc.songIt ? 0.45 + 0.45 * Math.max(0, Math.sin(beat * Math.PI * 2)) : sc.act || 0;
  for (let i = 0; i < 10; i++) { const lv = level * (0.55 + 0.45 * Math.abs(Math.sin(t * (2 + i * 0.4) + i))); for (let k = 0; k < 3; k++) { g.fillStyle = k / 3 < lv ? (k === 2 ? C.red : gray(235)) : gray(70); g.fillRect(668 + i * 15, deskY - 8 - k * 5, 9, 3); } }
  // 마이크(말하는 이는 빨간 불)
  cast.forEach((id, i) => { const x = seatX(i, n); line(x + 46, deskY, x + 40, deskY - 50, gray(40), 4); line(x + 40, deskY - 50, x + 20, deskY - 62, gray(40), 4); g.fillStyle = sc.speaking === id ? C.red : gray(30); g.fillRect(x + 8, deskY - 74, 18, 26); });
}

function draw() {
  requestAnimationFrame(draw);
  if (!window.RADIO || !RADIO.D.index || !RADIO.state) return;
  fit(); if (!CW) return;
  const st = RADIO.state(), t = performance.now() / 1000;
  const sc = st.cue ? scene(st) : { cast: [], act: 0 };
  const cast = sc.cast, n = Math.max(1, cast.length);
  let beat = 0; if (sc.songIt) { const Sd = RADIO.D.songs[sc.songIt.song]; if (Sd) beat = ((st.sec - sc.songIt.s) * Sd.bpm / 60) % 1; }
  const deskY = 420;
  g = og; g.setTransform(OS, 0, 0, OS, 0, 0); g.clearRect(0, 0, SW, SH);
  room(sc, st, t, beat);
  // 의자 등받이(캐릭터 뒤)
  cast.forEach((id, i) => { const x = seatX(i, n); g.fillStyle = gray(55); g.fillRect(x - 50, deskY - 120, 100, 96); });
  dither();
  g.setTransform(OS, 0, 0, OS, 0, 0);
  cast.forEach((id, i) => { const active = sc.speaking === id; character(seatX(i, n), deskY - 24, id, active, active ? sc.act : 0, t, beat); });
  // 가구는 캐릭터 앞에(망점으로)
  furnitureLayer(sc, cast, n, t, beat, deskY);
  compose({ k: 'wide' }, cast, sc, 140, deskY);
  g = vis; const scale = CW / SW * DPR; g.setTransform(scale, 0, 0, scale, 0, 0);
  if (st.pre) {
    g.fillStyle = C.paper; g.globalAlpha = 0.72; g.fillRect(0, 0, SW, SH); g.globalAlpha = 1;
    text('스튜디오 불 꺼짐 · 23:01 첫 전파', SW / 2, SH * 0.52, '800 40px "Folded Dot", sans-serif', C.ink, 'center');
  }
}
/* 가구 층: 따로 그려 망점을 입힌 뒤 투명 부분을 빼고 얹는다 */
const fl = document.createElement('canvas'); fl.width = off.width; fl.height = off.height; const fg = fl.getContext('2d');
function furnitureLayer(sc, cast, n, t, beat, deskY) {
  const keep = g; g = fg; fg.setTransform(1, 0, 0, 1, 0, 0); fg.clearRect(0, 0, fl.width, fl.height); fg.setTransform(OS, 0, 0, OS, 0, 0);
  furniture(sc, cast, n, t, beat, deskY);
  const im = fg.getImageData(0, 0, fl.width, fl.height), d = im.data, w = fl.width;
  for (let i = 0, p = 0; i < d.length; i += 4, p++) { if (d[i + 3] < 128) { d[i + 3] = 0; continue; } const x = p % w, y = (p / w) | 0, r = d[i], gg = d[i + 1], b = d[i + 2];
    const c = r > 150 && gg < 110 && b < 110 ? RED : (0.3 * r + 0.59 * gg + 0.11 * b) / 255 > BAYER[(y & 3) * 4 + (x & 3)] ? PAPER : INK; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255; }
  fg.putImageData(im, 0, 0); g = keep; og.setTransform(1, 0, 0, 1, 0, 0); og.drawImage(fl, 0, 0);
}
colors(); requestAnimationFrame(draw);
if (document.fonts) document.fonts.ready.then(colors);
})();
