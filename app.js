// AnchorWatch Web — interface, GPS, alarme sonore, persistance.
import * as G from './core.js';

const VERSION = '1.1.0';
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

// ───────────────────────────── Persistance ─────────────────────────────

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { toast('Mémoire pleine : supprimez d’anciens mouillages du journal.'); return false; } },
  del(k) { localStorage.removeItem(k); },
};

const DEFAULT_SETTINGS = {
  warningEnabled: true, warningPercent: 85, snoozeSeconds: 120,
  maxAccuracy: 30, fixLossTimeout: 60, consecutive: 2, bowForward: 0,
  rodeLength: 30, radiusMode: 'computed', manualRadius: 40,
  depth: 5, bowHeight: 1, tideRise: 0, marginPercent: 15, fixedMargin: 5,
  nightMode: false, disclaimerAccepted: false,
  mapLayer: 'osm', seamarks: true, compassGranted: false,
};
const settings = { ...DEFAULT_SETTINGS, ...store.get('aw.settings', {}) };
const saveSettings = () => store.set('aw.settings', settings);

// ───────────────────────────── Formatage ─────────────────────────────

const fmtM = (v) => (v == null || !Number.isFinite(v) ? '—' : `${v < 10 ? v.toFixed(1) : Math.round(v)} m`);
const fmtDur = (s) => {
  if (s == null || !Number.isFinite(s)) return '—';
  s = Math.max(0, Math.round(s));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60), h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, '0')}` : `${m} min`;
};
const fmtCoord = (c) => {
  if (!c) return '—';
  const f = (v, p, n) => {
    // Arrondi sur les millièmes de minute d'abord : évite « 46°60.000′ » pour 47°.
    const t = Math.round(Math.abs(v) * 60000), d = Math.floor(t / 60000);
    return `${d}°${String(((t % 60000) / 1000).toFixed(3)).padStart(6, '0')}′${v >= 0 ? p : n}`;
  };
  return `${f(c.latitude, 'N', 'S')} ${f(c.longitude, 'E', 'O')}`;
};
const fmtDate = (t) => new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

let toastTimer;
function toast(msg, ms = 3500) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}

// ───────────────────────────── Son et vibration ─────────────────────────────

function wavURL(seconds, fn, sr = 22050) {
  const n = Math.floor(seconds * sr), buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, fn(i / sr))) * 32767, true);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}
const square = (f, t) => (Math.sin(2 * Math.PI * f * t) >= 0 ? 1 : -1);
const env = (t, len, a = 0.004) => Math.min(1, t / a, (len - t) / a);

const sound = {
  ready: false,
  els: {},
  init() {
    if (this.els.alarm) return;
    // Sirène deux tons (960 / 770 Hz), 2 s, en boucle. Onde carrée adoucie : très audible.
    const siren = wavURL(2, (t) => { const ph = t % 1, f = ph < 0.5 ? 960 : 770, tt = ph % 0.5;
      return 0.9 * env(tt, 0.5) * (0.7 * square(f, t) + 0.3 * Math.sin(2 * Math.PI * f * 2 * t)); });
    const beep = wavURL(0.9, (t) => { const k = Math.floor(t / 0.3), tt = t - k * 0.3;
      return tt < 0.15 ? 0.8 * env(tt, 0.15) * Math.sin(2 * Math.PI * 1320 * t) : 0; });
    const silence = wavURL(1, () => 0);
    for (const [k, src, loop] of [['alarm', siren, true], ['beep', beep, false], ['keep', silence, true]]) {
      const a = new Audio(src); a.loop = loop; a.preload = 'auto'; a.setAttribute('playsinline', ''); this.els[k] = a;
    }
  },
  /** À appeler depuis un geste (toucher) : iOS n'autorise le son qu'après une interaction. */
  async unlock() {
    this.init();
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
    const jobs = ['alarm', 'beep'].map(async (k) => {
      const a = this.els[k]; a.muted = true;
      try { await a.play(); } catch {}
      a.pause(); a.currentTime = 0; a.muted = false;
    });
    // Silence en boucle : garde la session audio active (et contourne le bouton silencieux pour les sons HTML).
    try { await this.els.keep.play(); } catch {}
    await Promise.all(jobs);
    this.ready = true;
  },
  stopKeepAlive() { this.els.keep?.pause(); },
  async startAlarm() {
    this.init();
    const a = this.els.alarm;
    if (!a.paused) return;
    try { await a.play(); } catch { this.ready = false; }
  },
  stopAlarm() { const a = this.els.alarm; if (a) { a.pause(); a.currentTime = 0; } },
  async beep() { this.init(); const b = this.els.beep; b.currentTime = 0; try { await b.play(); } catch {} },
};

let vibrateTimer = null;
function startVibration() {
  if (!navigator.vibrate || vibrateTimer) return;
  const buzz = () => navigator.vibrate([600, 300, 600, 300]);
  buzz(); vibrateTimer = setInterval(buzz, 1800);
}
function stopVibration() { clearInterval(vibrateTimer); vibrateTimer = null; navigator.vibrate?.(0); }

// ───────────────────────────── Écran allumé ─────────────────────────────

let wakeLock = null;
async function requestWakeLock() {
  if (!('wakeLock' in navigator)) { showWakeWarning(true); return; }
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    showWakeWarning(false);
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch { showWakeWarning(true); }
}
function releaseWakeLock() { wakeLock?.release().catch(() => {}); wakeLock = null; }
function showWakeWarning(on) {
  const el = $('#wake-warning');
  el.innerHTML = 'Impossible d’empêcher la mise en veille automatiquement : réglez <b>Réglages › Luminosité et affichage › Verrouillage automatique › Jamais</b> pendant le mouillage.';
  el.classList.toggle('hidden', !on);
}

// ───────────────────────────── GPS ─────────────────────────────

const gps = { watchId: null, last: null, recent: [], error: null, heading: null };

function startGPS() {
  if (!('geolocation' in navigator)) { gps.error = 'Ce navigateur ne fournit pas la localisation.'; renderGPS(); return; }
  if (gps.watchId != null) return;
  gps.watchId = navigator.geolocation.watchPosition(onPosition, onPositionError,
    { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
}
function restartGPS() {
  if (gps.watchId != null) navigator.geolocation.clearWatch(gps.watchId);
  gps.watchId = null; startGPS();
}

function onPosition(pos) {
  const c = pos.coords;
  const s = {
    latitude: c.latitude, longitude: c.longitude, accuracy: c.accuracy,
    // Certains navigateurs renvoient l'heure du cache : on retient la plus récente des deux.
    timestamp: Math.min(Date.now(), pos.timestamp || Date.now()),
    speed: Number.isFinite(c.speed) && c.speed >= 0 ? c.speed : null,
    course: Number.isFinite(c.heading) && c.heading >= 0 ? c.heading : null,
  };
  gps.last = s; gps.error = null;
  gps.recent.push(s);
  const cut = Date.now() - 10000;
  gps.recent = gps.recent.filter((p) => p.timestamp >= cut).slice(-30);
  renderGPS();
  if (watch.active) watchIngest(s);
  else if (screen === 'drop') renderDrop();
}

function onPositionError(err) {
  gps.error = err.code === 1
    ? 'Localisation refusée. Réglages › Confidentialité › Service de localisation › Safari (ou AnchorWatch) › « Lorsque l’app est active » + Position exacte.'
    : err.code === 3 ? 'Pas de réponse du GPS (délai dépassé)…' : 'Position indisponible.';
  renderGPS();
  if (err.code === 1 && watch.active) toast('Localisation refusée : la surveillance ne peut pas fonctionner.');
}

/** Position moyenne des fix précis des 5 dernières secondes, pondérée par 1/précision². */
function bestRecentPosition() {
  const cut = Date.now() - 5000;
  const good = gps.recent.filter((p) => p.timestamp >= cut && p.accuracy <= settings.maxAccuracy);
  if (!good.length) return gps.last && Date.now() - gps.last.timestamp < 15000 ? { ...gps.last } : null;
  let w = 0, lat = 0, lon = 0;
  for (const p of good) { const k = 1 / Math.max(1, p.accuracy) ** 2; w += k; lat += p.latitude * k; lon += p.longitude * k; }
  const acc = Math.min(...good.map((p) => p.accuracy));
  return { latitude: lat / w, longitude: lon / w, accuracy: acc, timestamp: Date.now() };
}

function renderGPS() {
  const st = $('#gps-status'), det = $('#gps-detail');
  if (gps.error && !gps.last) { st.textContent = 'Indisponible'; st.className = 'pill bad'; det.textContent = gps.error; return; }
  if (!gps.last) { st.textContent = 'Recherche…'; st.className = 'pill'; return; }
  const acc = gps.last.accuracy, age = (Date.now() - gps.last.timestamp) / 1000;
  st.textContent = `±${Math.round(acc)} m`;
  st.className = 'pill ' + (age > 15 ? 'bad' : acc <= 10 ? 'ok' : acc <= settings.maxAccuracy ? 'warn' : 'bad');
  det.textContent = `${fmtCoord(gps.last)} · il y a ${Math.round(age)} s` + (gps.error ? ` · ${gps.error}` : '');
}

// ───────────────────────────── Boussole ─────────────────────────────
// iOS : webkitCompassHeading, autorisation obligatoire lors d'un toucher.
// Android : événement deviceorientationabsolute (alpha par rapport au nord).

const compass = {
  heading: null, lastAt: 0, active: false, startedAt: 0, denied: false,
  // Seul iOS exige l'autorisation (Chrome expose aussi requestPermission, sans l'exiger).
  needsPermission: typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function'
    && (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)),
  get fresh() { return this.heading != null && Date.now() - this.lastAt < 3000; },
};

function onOrientation(e) {
  let v = Number.isFinite(e.webkitCompassHeading) ? e.webkitCompassHeading
    : (e.absolute || e.type === 'deviceorientationabsolute') && Number.isFinite(e.alpha) ? (360 - e.alpha) % 360 : null;
  if (v == null) return;
  const angle = window.screen?.orientation?.angle ?? window.orientation ?? 0; // écran tourné
  v = (v + angle + 360) % 360;
  if (compass.heading == null || !compass.fresh) compass.heading = v;
  else { // filtre passe-bas circulaire : lisse sans sauter de 359° à 0°
    const d = ((v - compass.heading + 540) % 360) - 180;
    compass.heading = (compass.heading + 0.25 * d + 360) % 360;
  }
  compass.lastAt = Date.now();
  requestRender();
}

/** Démarre la boussole. Sur iOS, doit être appelée depuis un toucher (fromGesture). */
async function startCompass(fromGesture) {
  if (compass.active) return true;
  if (compass.needsPermission) {
    if (!fromGesture) return false;
    try {
      if (await DeviceOrientationEvent.requestPermission() !== 'granted') throw new Error('refus');
    } catch { compass.denied = true; renderCompass(); toast('Boussole non autorisée.'); return false; }
    settings.compassGranted = true; saveSettings();
  }
  if (typeof DeviceOrientationEvent === 'undefined') return false;
  window.addEventListener('ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', onOrientation, true);
  compass.active = true; compass.startedAt = Date.now();
  renderCompass();
  return true;
}

/** Cap actuel (pour le bouton 🧭 du mouillage), en attendant jusqu'à 3 s une première mesure. */
async function compassHeadingNow() {
  if (!(await startCompass(true))) return null;
  for (let t = 0; t < 30 && !compass.fresh; t++) await new Promise((r) => setTimeout(r, 100));
  return compass.fresh ? Math.round(compass.heading) % 360 : null;
}

const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
const cardinal = (h) => CARDINALS[Math.round(h / 45) % 8];
const fmtHeading = (h) => `${String(Math.round(h) % 360).padStart(3, '0')}° ${cardinal(h)}`;

function drawRose(canvas, heading) {
  const dpr = devicePixelRatio, S = Math.round((canvas.clientWidth || 200) * dpr);
  if (canvas.width !== S) canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d'), c = S / 2, R = S / 2 - 6 * dpr;
  const css = getComputedStyle(document.body), col = (v) => css.getPropertyValue(v).trim();
  ctx.clearRect(0, 0, S, S);
  ctx.fillStyle = col('--card-2'); ctx.beginPath(); ctx.arc(c, c, R, 0, 2 * Math.PI); ctx.fill();
  ctx.save(); ctx.translate(c, c);
  if (heading != null) ctx.rotate((-heading * Math.PI) / 180); // la rose tourne, le repère reste en haut
  for (let d = 0; d < 360; d += 5) {
    const a = (d * Math.PI) / 180, long = d % 30 === 0, mid = d % 10 === 0;
    const r0 = R - (long ? 16 : mid ? 10 : 6) * dpr;
    ctx.strokeStyle = col(long ? '--text' : '--muted'); ctx.lineWidth = (long ? 2 : 1) * dpr;
    ctx.beginPath(); ctx.moveTo(r0 * Math.sin(a), -r0 * Math.cos(a)); ctx.lineTo(R * Math.sin(a), -R * Math.cos(a)); ctx.stroke();
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const [d, t] of [[0, 'N'], [90, 'E'], [180, 'S'], [270, 'O'], [30, '30'], [60, '60'], [120, '120'], [150, '150'], [210, '210'], [240, '240'], [300, '300'], [330, '330']]) {
    const a = (d * Math.PI) / 180, rr = R - 30 * dpr;
    const big = t.length === 1;
    ctx.font = `${big ? 700 : 500} ${(big ? 18 : 11) * dpr}px -apple-system, sans-serif`;
    ctx.fillStyle = d === 0 ? col('--danger') : big ? col('--text') : col('--muted');
    ctx.save(); ctx.translate(rr * Math.sin(a), -rr * Math.cos(a)); ctx.rotate(a); ctx.fillText(t, 0, 0); ctx.restore();
  }
  // Aiguille nord (rouge) / sud
  const n = R - 48 * dpr;
  ctx.fillStyle = col('--danger'); ctx.beginPath(); ctx.moveTo(0, -n); ctx.lineTo(7 * dpr, 0); ctx.lineTo(-7 * dpr, 0); ctx.fill();
  ctx.fillStyle = col('--muted'); ctx.beginPath(); ctx.moveTo(0, n); ctx.lineTo(7 * dpr, 0); ctx.lineTo(-7 * dpr, 0); ctx.fill();
  ctx.restore();
  // Repère fixe (ligne de foi)
  ctx.fillStyle = col('--accent'); ctx.beginPath();
  ctx.moveTo(c, 2 * dpr); ctx.lineTo(c - 8 * dpr, 16 * dpr); ctx.lineTo(c + 8 * dpr, 16 * dpr); ctx.fill();
}

function renderCompass() {
  const val = $('#compass-value'), btn = $('#btn-compass-on'), note = $('#compass-note');
  btn.classList.toggle('hidden', compass.active || !compass.needsPermission);
  if (compass.fresh) {
    val.textContent = fmtHeading(compass.heading); val.className = 'pill ok';
  } else {
    val.className = 'pill';
    val.textContent = compass.denied ? 'Refusée' : compass.active && Date.now() - compass.startedAt > 3000 ? 'Indisponible' : '—';
  }
  if (compass.active && !compass.fresh && Date.now() - compass.startedAt > 3000) {
    note.textContent = 'Aucune boussole détectée sur cet appareil.';
  }
  if (screen === 'home') drawRose($('#compass-rose'), compass.fresh ? compass.heading : null);
  if (screen === 'watch') $('#st-heading').textContent = compass.fresh ? fmtHeading(compass.heading) : '—';
}

// Rafraîchissement groupé (boussole, tuiles de carte) : au plus une fois par image.
let renderQueued = false;
function requestRender() {
  if (renderQueued) return;
  renderQueued = true;
  setTimeout(() => requestAnimationFrame(() => {
    renderQueued = false;
    renderCompass();
    if (screen === 'drop') renderDrop();
    else if (screen === 'watch' && watch.active) drawWatchRadar();
  }), 120);
}

// ───────────────────────────── Navigation ─────────────────────────────

let screen = 'home';
const navStack = [];
function go(name, push = true) {
  if (push && screen !== name) navStack.push(screen);
  screen = name;
  for (const s of ['home', 'drop', 'watch', 'log', 'settings']) $(`#screen-${s}`).classList.toggle('hidden', s !== name);
  if (name === 'home') renderCompass();
  if (name === 'log') renderLog();
  if (name === 'settings') renderSettings();
  if (name === 'drop') { resizeRadar(radarDrop); renderDrop(); }
  if (name === 'watch') { resizeRadar(radarWatch); renderWatch(); }
  window.scrollTo(0, 0);
}
function back() { const prev = navStack.pop() ?? (watch.active ? 'watch' : 'home'); go(watch.active && prev === 'home' ? 'watch' : prev, false); }

// ───────────────────────────── Steppers ─────────────────────────────

function decimals(step) { return String(step).includes('.') ? String(step).split('.')[1].length : 0; }
function buildStepper(el, get, set) {
  const step = +el.dataset.step, min = +el.dataset.min, max = +el.dataset.max, unit = el.dataset.unit;
  el.innerHTML = '<button type="button" aria-label="Moins">−</button><output></output><button type="button" aria-label="Plus">+</button>';
  const out = el.querySelector('output');
  const show = () => { out.textContent = `${(+get()).toFixed(decimals(step))}${unit ? ' ' + unit : ''}`; };
  const change = (dir) => {
    const v = Math.round((+get() + dir * step) / step) * step;
    set(Math.min(max, Math.max(min, +v.toFixed(decimals(step))))); show();
  };
  const [minus, plus] = el.querySelectorAll('button');
  // Appui long = répétition.
  for (const [b, dir] of [[minus, -1], [plus, 1]]) {
    let t, r;
    const stop = () => { clearTimeout(t); clearInterval(r); };
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); change(dir); t = setTimeout(() => { r = setInterval(() => change(dir), 90); }, 450); });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, stop);
  }
  el._show = show; show();
}

// ───────────────────────────── Radar ─────────────────────────────

// ───────────────────────────── Cartes (tuiles) ─────────────────────────────
// Tuiles Web Mercator dessinées sous le radar. Le service worker les garde en cache
// pour qu'une zone déjà affichée reste visible hors ligne.

const MAP_LAYERS = {
  osm: { name: 'Plan', max: 19, attr: '© OpenStreetMap',
    url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png` },
  sat: { name: 'Satellite', max: 19, attr: '© Esri',
    url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}` },
};
const SEAMARKS = { max: 18, attr: 'OpenSeaMap', url: (z, x, y) => `https://tiles.openseamap.org/seamark/${z}/${x}/${y}.png` };
const MAP_CYCLE = ['osm', 'sat', 'none'];

const tiles = new Map(); // url → Image (cache mémoire limité)
function getTile(url, load = true) {
  let img = tiles.get(url);
  if (!img) {
    if (!load) return null;
    img = new Image();
    img.decoding = 'async';
    img.onload = requestRender;
    img.onerror = () => { img.failed = true; };
    img.src = url;
    tiles.set(url, img);
    if (tiles.size > 400) tiles.delete(tiles.keys().next().value);
  }
  return img.complete && img.naturalWidth && !img.failed ? img : null;
}

/** Dessine une couche de tuiles centrée sur `center` à l'échelle `scale` (px canvas par mètre). */
function drawTileLayer(ctx, layer, center, scale, W) {
  const dpr = devicePixelRatio, lat = center.latitude, cosl = Math.cos((lat * Math.PI) / 180);
  // Zoom tel qu'un pixel de tuile ≈ un pixel CSS.
  let z = Math.round(Math.log2((156543.03392 * cosl * scale) / dpr));
  z = Math.max(2, Math.min(layer.max, z));
  const n = 2 ** z, k = (scale * 156543.03392 * cosl) / n; // px canvas par px de tuile
  const wx = ((center.longitude + 180) / 360) * n * 256;
  const sl = Math.sin((lat * Math.PI) / 180);
  const wy = (0.5 - Math.log((1 + sl) / (1 - sl)) / (4 * Math.PI)) * n * 256;
  const half = W / 2 / k;
  const x0 = Math.floor((wx - half) / 256), x1 = Math.floor((wx + half) / 256);
  const y0 = Math.max(0, Math.floor((wy - half) / 256)), y1 = Math.min(n - 1, Math.floor((wy + half) / 256));
  const size = 256 * k + 0.5; // +0.5 : évite les fines lignes entre tuiles
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const x = ((tx % n) + n) % n;
      const dx = W / 2 + (tx * 256 - wx) * k, dy = W / 2 + (ty * 256 - wy) * k;
      const img = getTile(layer.url(z, x, ty));
      if (img) { ctx.drawImage(img, dx, dy, size, size); continue; }
      // En attendant : morceau agrandi d'une tuile parente déjà chargée.
      for (let d = 1; d <= 4 && z - d >= 0; d++) {
        const p = getTile(layer.url(z - d, x >> d, ty >> d), false);
        if (!p) continue;
        const sub = 256 >> d;
        ctx.drawImage(p, (x - ((x >> d) << d)) * sub, (ty - ((ty >> d) << d)) * sub, sub, sub, dx, dy, size, size);
        break;
      }
    }
  }
}

/** Fond de carte + voile pour garder le radar lisible. Renvoie le texte d'attribution, ou null. */
function drawMap(ctx, center, scale, W, night) {
  const base = MAP_LAYERS[settings.mapLayer];
  if (!base && !settings.seamarks) return null;
  ctx.save();
  if (base) drawTileLayer(ctx, base, center, scale, W);
  if (base) {
    if (night) { // carte en rouge sombre : préserve la vision nocturne
      ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = '#ff2000'; ctx.fillRect(0, 0, W, W);
      ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, 0, W, W);
    } else {
      ctx.fillStyle = settings.mapLayer === 'sat' ? 'rgba(7,18,32,.15)' : 'rgba(7,18,32,.35)'; ctx.fillRect(0, 0, W, W);
    }
  }
  if (settings.seamarks) drawTileLayer(ctx, SEAMARKS, center, scale, W);
  ctx.restore();
  return [base?.attr, settings.seamarks ? SEAMARKS.attr : null].filter(Boolean).join(' · ');
}

function makeRadar(canvas, opts) {
  const r = { canvas, ctx: canvas.getContext('2d'), center: null, scale: 1, dragging: null, zoom: 1, ...opts };
  canvas.addEventListener('pointerdown', (e) => {
    if (!r.editable()) return;
    canvas.setPointerCapture(e.pointerId);
    r.dragging = { x: e.clientX, y: e.clientY, anchor: { ...r.getAnchor() }, center: r.center };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!r.dragging) return;
    const k = (canvas.clientWidth / canvas.width) * devicePixelRatio; // px CSS → px canvas
    const dx = (e.clientX - r.dragging.x) * devicePixelRatio / k / r.scale;
    const dy = (e.clientY - r.dragging.y) * devicePixelRatio / k / r.scale;
    r.setAnchor(G.offset(r.dragging.anchor, dx, -dy));
  });
  const end = () => { if (r.dragging) { r.dragging = null; r.onDragEnd?.(); } };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  return r;
}
function resizeRadar(r) {
  const w = r.canvas.clientWidth || 340;
  r.canvas.width = r.canvas.height = Math.round(w * devicePixelRatio);
}

function niceStep(range) {
  const raw = range / 3, p = 10 ** Math.floor(Math.log10(raw)), n = raw / p;
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p;
}

function drawRadar(r, { anchor, radius, warnRadius, boat, track, editing }) {
  const { ctx, canvas } = r, W = canvas.width, dpr = devicePixelRatio;
  const css = getComputedStyle(document.body);
  const col = (v) => css.getPropertyValue(v).trim();
  const night = document.body.classList.contains('night');
  ctx.clearRect(0, 0, W, W);
  if (!anchor) return;
  // Le centre reste fixe pendant un glissement, pour que l'ancre suive le doigt.
  const center = r.dragging ? r.dragging.center : anchor;
  r.center = center;
  const bOff = boat ? G.localOffset(center, boat) : null;
  const aOff = G.localOffset(center, anchor);
  let range = Math.max(radius * 1.2, 15);
  if (bOff && !r.dragging) range = Math.max(range, Math.hypot(bOff.east, bOff.north) * 1.1 + (boat.accuracy ?? 0) * 0.3);
  range *= r.zoom;
  if (r.dragging && r.range) range = r.range; else r.range = range;
  r.scale = (W / 2 - 12 * dpr) / range;
  const X = (e) => W / 2 + e * r.scale, Y = (n) => W / 2 - n * r.scale;

  // Fond de carte
  const attribution = drawMap(ctx, center, r.scale, W, night);
  const tag = (text, x, y, align = 'left') => { // texte sur pastille, lisible sur la carte
    ctx.font = `600 ${11 * dpr}px -apple-system, sans-serif`;
    const w = ctx.measureText(text).width, h = 16 * dpr, p = 4 * dpr;
    const x0 = align === 'right' ? x - w - 2 * p : x;
    if (attribution) { ctx.fillStyle = night ? 'rgba(0,0,0,.7)' : 'rgba(7,18,32,.7)'; ctx.fillRect(x0, y - h + 3 * dpr, w + 2 * p, h); }
    ctx.fillStyle = night ? 'rgba(255,60,40,.8)' : 'rgba(190,210,230,.9)';
    ctx.fillText(text, x0 + p, y - 1 * dpr);
  };

  // Grille
  const step = niceStep(range);
  ctx.strokeStyle = night ? 'rgba(255,60,40,.18)' : attribution ? 'rgba(220,235,250,.22)' : 'rgba(150,180,210,.15)';
  ctx.lineWidth = dpr;
  for (let d = step; d <= range * 1.5; d += step) {
    ctx.beginPath(); ctx.arc(X(aOff.east), Y(aOff.north), d * r.scale, 0, 2 * Math.PI); ctx.stroke();
  }
  tag(`grille ${step} m`, 8 * dpr, W - 8 * dpr);
  tag('N ▲', W - 8 * dpr, 20 * dpr, 'right');
  if (attribution) tag(attribution, W - 8 * dpr, W - 8 * dpr, 'right');

  // Cercles d'alarme
  const ax = X(aOff.east), ay = Y(aOff.north);
  if (warnRadius) {
    ctx.setLineDash([6 * dpr, 6 * dpr]); ctx.strokeStyle = col('--warn'); ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath(); ctx.arc(ax, ay, warnRadius * r.scale, 0, 2 * Math.PI); ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.strokeStyle = col('--accent'); ctx.lineWidth = 3 * dpr;
  ctx.fillStyle = night ? 'rgba(255,40,20,.06)' : 'rgba(245,165,36,.08)';
  ctx.beginPath(); ctx.arc(ax, ay, radius * r.scale, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();

  // Trace
  if (track?.length > 1) {
    ctx.strokeStyle = night ? 'rgba(255,90,60,.55)' : 'rgba(90,200,250,.6)'; ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath();
    track.forEach((p, i) => { const o = G.localOffset(center, p); i ? ctx.lineTo(X(o.east), Y(o.north)) : ctx.moveTo(X(o.east), Y(o.north)); });
    ctx.stroke();
  }

  // Bateau
  if (bOff) {
    const bx = X(bOff.east), by = Y(bOff.north);
    ctx.strokeStyle = night ? 'rgba(255,90,60,.5)' : 'rgba(255,255,255,.35)'; ctx.lineWidth = dpr;
    ctx.setLineDash([3 * dpr, 4 * dpr]); ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); ctx.setLineDash([]);
    if (boat.accuracy) {
      ctx.fillStyle = night ? 'rgba(255,60,40,.15)' : 'rgba(47,128,237,.18)';
      ctx.beginPath(); ctx.arc(bx, by, Math.max(4 * dpr, boat.accuracy * r.scale), 0, 2 * Math.PI); ctx.fill();
    }
    if (boat.course != null && (boat.speed ?? 0) > 0.3) {
      const h = (boat.course * Math.PI) / 180, L = 26 * dpr;
      ctx.strokeStyle = col('--text'); ctx.lineWidth = 2 * dpr;
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + L * Math.sin(h), by - L * Math.cos(h)); ctx.stroke();
    }
    ctx.fillStyle = night ? col('--text') : '#fff'; ctx.strokeStyle = col('--primary'); ctx.lineWidth = 3 * dpr;
    if (compass.fresh) { // bateau orienté selon la boussole
      ctx.save(); ctx.translate(bx, by); ctx.rotate((compass.heading * Math.PI) / 180);
      ctx.beginPath(); ctx.moveTo(0, -13 * dpr); ctx.lineTo(8 * dpr, 9 * dpr); ctx.lineTo(0, 5 * dpr); ctx.lineTo(-8 * dpr, 9 * dpr); ctx.closePath();
      ctx.lineJoin = 'round'; ctx.stroke(); ctx.fill(); ctx.restore();
    } else {
      ctx.beginPath(); ctx.arc(bx, by, 7 * dpr, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    }
  }

  // Ancre
  ctx.font = `${(editing ? 30 : 24) * dpr}px -apple-system, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('⚓', ax, ay);
  ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
  if (editing) {
    ctx.strokeStyle = col('--primary'); ctx.lineWidth = 2 * dpr; ctx.setLineDash([4 * dpr, 4 * dpr]);
    ctx.beginPath(); ctx.arc(ax, ay, 22 * dpr, 0, 2 * Math.PI); ctx.stroke(); ctx.setLineDash([]);
  }
}

// ───────────────────────────── Mouillage (préparation) ─────────────────────────────

const draft = { devicePos: null, anchor: null, manualAnchor: false, heading: null, droppedAt: null };

function draftRadius() {
  if (settings.radiusMode === 'manual') return { radius: settings.manualRadius, result: null };
  const result = G.computeSwingRadius({
    rodeLength: settings.rodeLength, soundedDepth: settings.depth, bowHeight: settings.bowHeight,
    expectedTideRise: settings.tideRise, deviceToBowDistance: settings.bowForward,
    safetyMarginFraction: settings.marginPercent / 100, fixedMargin: settings.fixedMargin,
  });
  return { radius: result.radius, result };
}

function recomputeDraftAnchor() {
  if (draft.manualAnchor || !draft.devicePos) return;
  draft.anchor = settings.bowForward > 0 && Number.isFinite(draft.heading)
    ? G.bowPosition(draft.devicePos, draft.heading, settings.bowForward)
    : { ...draft.devicePos };
}

function startDrop() {
  const p = bestRecentPosition();
  if (!p) { toast(gps.error ?? 'Pas encore de position GPS précise. Patientez quelques secondes à l’extérieur.'); return; }
  sound.unlock(); // geste utilisateur : on en profite pour autoriser le son
  Object.assign(draft, { devicePos: p, manualAnchor: false, heading: null, droppedAt: Date.now() });
  recomputeDraftAnchor();
  const d = new Date();
  $('#drop-time').value = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  $('#drop-heading').value = '';
  go('drop');
}

function renderDrop() {
  if (screen !== 'drop') return;
  $('#bow-row').classList.toggle('hidden', !(settings.bowForward > 0));
  $('#bow-dist').textContent = settings.bowForward;
  $('#drop-pos').textContent = fmtCoord(draft.anchor) + (draft.manualAnchor ? ' (déplacée)' : '');
  for (const b of $$('#radius-mode button')) b.classList.toggle('on', b.dataset.mode === settings.radiusMode);
  $('#computed-fields').classList.toggle('hidden', settings.radiusMode !== 'computed');
  $('#manual-fields').classList.toggle('hidden', settings.radiusMode !== 'manual');
  const { radius, result } = draftRadius();
  $('#drop-radius').textContent = `${radius} m`;
  if (result) {
    $('#radius-detail').textContent = `Hauteur davier → fond ${result.verticalHeight.toFixed(1)} m · portée horizontale ${result.horizontalReach.toFixed(1)} m` +
      (Number.isFinite(result.scopeRatio) ? ` · touage ${result.scopeRatio.toFixed(1)}:1` : '');
    $('#radius-warnings').innerHTML = result.warnings.map((w) => `<li>${w.message}</li>`).join('');
  }
  const w = settings.warningEnabled ? radius * settings.warningPercent / 100 : null;
  drawRadar(radarDrop, { anchor: draft.anchor, radius, warnRadius: w, boat: gps.last, editing: true });
}

function dropTimeMillis() {
  const v = $('#drop-time').value;
  if (!v) return draft.droppedAt;
  const [h, m] = v.split(':').map(Number), d = new Date(draft.droppedAt);
  d.setHours(h, m, 0, 0);
  if (d.getTime() > Date.now() + 60000) d.setDate(d.getDate() - 1); // heure saisie « hier soir »
  return d.getTime();
}

// ───────────────────────────── Surveillance ─────────────────────────────

const watch = { active: false, session: null, evaluator: null, assessment: null, drift: new G.DriftAnalyzer(), editing: false, tickTimer: null, hiddenAt: null, lastSave: 0 };

function watchConfig(anchor, radius) {
  return G.makeConfig(anchor, radius, {
    warningFraction: settings.warningEnabled ? settings.warningPercent / 100 : null,
    maxHorizontalAccuracy: settings.maxAccuracy,
    fixLossTimeout: settings.fixLossTimeout,
    requiredConsecutiveOutside: settings.consecutive,
  });
}

function addEvent(text, kind = 'info') {
  if (!watch.session) return;
  watch.session.events.push({ t: Date.now(), kind, text });
  if (watch.session.events.length > 500) watch.session.events.shift();
}

async function arm() {
  await sound.unlock();
  const { radius } = draftRadius();
  const now = Date.now();
  watch.session = {
    id: `s${now}`, droppedAt: dropTimeMillis(), armedAt: now, anchor: { ...draft.anchor }, radius,
    rodeLength: settings.rodeLength, radiusMode: settings.radiusMode, track: [], events: [], alarmCount: 0, maxDistance: 0,
  };
  watch.evaluator = new G.AnchorAlarmEvaluator(watchConfig(draft.anchor, radius), now);
  watch.drift.reset();
  watch.active = true; watch.editing = false;
  addEvent(`Ancre mouillée : rayon ${radius} m, chaîne ${settings.rodeLength} m.`);
  persistActive(true);
  navStack.length = 0;
  go('watch', false);
  startWatchLoop();
  if (gps.last) watchIngest(gps.last);
}

function startWatchLoop() {
  clearInterval(watch.tickTimer);
  watch.tickTimer = setInterval(() => { if (watch.active) handleAssessment(watch.evaluator.tick(Date.now())); }, 1000);
  requestWakeLock();
}

function watchIngest(s) {
  const a = watch.evaluator.ingest(s, Date.now());
  // Trace et dérive : seulement les fix retenus par le moteur (précis et récents).
  if (a.lastGoodFixDate === s.timestamp && a.distance != null) {
    watch.drift.add(a.distance, s.timestamp);
    const tr = watch.session.track, last = tr[tr.length - 1];
    if (G.shouldKeepTrackPoint(last, s)) {
      tr.push({ latitude: s.latitude, longitude: s.longitude, accuracy: s.accuracy, timestamp: s.timestamp, distance: +a.distance.toFixed(1) });
      if (tr.length > 6000) tr.splice(0, tr.length - 6000);
    }
  }
  handleAssessment(a);
}

function handleAssessment(a) {
  watch.assessment = a;
  const s = watch.session;
  s.maxDistance = Math.max(s.maxDistance, a.maxDistance);
  for (const e of a.events) {
    switch (e.type) {
      case 'enteredWarning': addEvent('Pré-alarme : approche de la limite.', 'warning'); break;
      case 'leftWarning': addEvent('Retour dans la zone sûre.'); break;
      case 'alarmTriggered': s.alarmCount += 1; addEvent(`ALARME — ${G.reasonTitle(e.reason)} : ${G.reasonDetail(e.reason)}`, 'alarm'); persistActive(true); break;
      case 'alarmSnoozed': addEvent('Alarme acquittée (sourdine).'); break;
      case 'alarmResumed': addEvent(`Alarme reprise — ${G.reasonTitle(e.reason)}.`, 'alarm'); break;
      case 'alarmCleared': addEvent('Alarme levée.'); break;
      case 'fixRecovered': addEvent('Signal GPS retrouvé.'); break;
    }
  }
  if (a.shouldSoundAlarm) { sound.startAlarm(); startVibration(); }
  else { sound.stopAlarm(); stopVibration(); }
  if (a.shouldSoundWarning) { sound.beep(); navigator.vibrate?.([200, 100, 200]); }
  persistActive(false);
  renderWatch();
  renderAlarm();
}

function persistActive(force) {
  if (!watch.active) return;
  const now = Date.now();
  if (!force && now - watch.lastSave < 10000) return;
  watch.lastSave = now;
  store.set('aw.active', { session: watch.session, evaluator: watch.evaluator.toJSON() });
}

function restoreActive() {
  const saved = store.get('aw.active', null);
  if (!saved?.session || !saved?.evaluator) return false;
  watch.session = saved.session;
  watch.evaluator = G.AnchorAlarmEvaluator.fromJSON(saved.evaluator);
  watch.active = true;
  for (const p of watch.session.track.slice(-40)) if (p.distance != null) watch.drift.add(p.distance, p.timestamp);
  addEvent('Surveillance reprise après réouverture de l’app.', 'warning');
  return true;
}

function acknowledge() {
  handleAssessment(watch.evaluator.acknowledge(Date.now(), settings.snoozeSeconds));
}

function raiseAnchor() {
  if (!confirm('Relever l’ancre et arrêter la surveillance ?')) return;
  const s = watch.session;
  s.raisedAt = Date.now();
  addEvent('Ancre relevée.');
  // Journal : trace allégée pour tenir dans le stockage local.
  const log = store.get('aw.log', []);
  const step = Math.ceil(s.track.length / 2000) || 1;
  log.unshift({ ...s, track: s.track.filter((_, i) => i % step === 0 || i === s.track.length - 1) });
  while (log.length > 30) log.pop();
  store.set('aw.log', log);
  store.del('aw.active');
  watch.active = false; watch.session = null; watch.evaluator = null; watch.assessment = null;
  clearInterval(watch.tickTimer);
  sound.stopAlarm(); stopVibration(); sound.stopKeepAlive(); releaseWakeLock();
  renderAlarm();
  navStack.length = 0;
  go('home', false);
  toast('Surveillance arrêtée. Le mouillage est dans le journal.');
}

function applyEdit(newAnchor, newRadius) {
  const s = watch.session;
  if (newAnchor) s.anchor = newAnchor;
  if (newRadius) s.radius = newRadius;
  watch.evaluator.updateConfiguration(watchConfig(s.anchor, s.radius));
  watch.drift.reset();
}

function renderWatch() {
  if (screen !== 'watch' || !watch.active) return;
  const a = watch.assessment, s = watch.session, now = Date.now();
  const banner = $('#status-banner');
  let text = 'En attente du GPS…', cls = '';
  if (a?.latchedReason) { text = a.snoozedUntil ? `🔕 ${G.reasonTitle(a.latchedReason)} (sourdine)` : `🚨 ${G.reasonTitle(a.latchedReason)}`; cls = 'alarm'; }
  else if (a?.zone === 'inside') { text = '✅ Au mouillage'; cls = 'inside'; }
  else if (a?.zone === 'warning') { text = '⚠️ Proche de la limite'; cls = 'warning'; }
  else if (a?.zone === 'outside') { text = '🚨 Hors du cercle'; cls = 'outside'; }
  if (watch.editing) { text = '✏️ Modification — ancre déverrouillée'; cls = ''; }
  banner.textContent = text; banner.className = `status-banner ${cls}`;

  $('#st-distance').textContent = fmtM(a?.distance);
  $('#st-radius').textContent = fmtM(s.radius);
  $('#st-accuracy').textContent = a?.lastAccuracy != null ? `±${Math.round(a.lastAccuracy)} m` : '—';
  $('#st-age').textContent = a?.lastGoodFixDate ? `il y a ${fmtDur((now - a.lastGoodFixDate) / 1000)}` : '—';
  $('#st-max').textContent = fmtM(s.maxDistance);
  const v = watch.drift.radialSpeed, eta = watch.drift.timeToCross(s.radius);
  $('#st-drift').textContent = v == null ? '—' : Math.abs(v) < 0.005 ? 'stable'
    : `${v > 0 ? '↗' : '↙'} ${(Math.abs(v) * 60).toFixed(1)} m/min${eta != null && eta < 1800 ? ` · limite ~${fmtDur(eta)}` : ''}`;
  const L = gps.last;
  $('#st-sog').textContent = L?.speed != null ? `${(L.speed * 1.943844).toFixed(1)} nd${L.course != null && L.speed > 0.3 ? ` · ${Math.round(L.course)}°` : ''}` : '—';
  $('#st-elapsed').textContent = fmtDur((now - s.droppedAt) / 1000);
  $('#st-heading').textContent = compass.fresh ? fmtHeading(compass.heading) : compass.active ? '—' : 'touchez ici pour activer';
  drawWatchRadar();
}

function drawWatchRadar() {
  const s = watch.session;
  const warn = settings.warningEnabled ? s.radius * settings.warningPercent / 100 : null;
  drawRadar(radarWatch, { anchor: s.anchor, radius: s.radius, warnRadius: warn, boat: gps.last, track: s.track.slice(-1500), editing: watch.editing });
}

function renderAlarm() {
  const a = watch.assessment, el = $('#alarm');
  const show = !!(watch.active && a?.latchedReason);
  el.classList.toggle('hidden', !show);
  if (!show) return;
  el.classList.toggle('snoozed', !!a.snoozedUntil);
  $('#alarm-title').textContent = G.reasonTitle(a.latchedReason);
  $('#alarm-detail').textContent = G.reasonDetail(a.latchedReason);
  $('#al-distance').textContent = fmtM(a.distance);
  $('#al-radius').textContent = fmtM(watch.session.radius);
  $('#alarm-snooze').textContent = a.snoozedUntil
    ? `Sourdine encore ${fmtDur((a.snoozedUntil - Date.now()) / 1000)} — l’alarme reprendra si le problème persiste.`
    : !sound.ready ? 'Touchez l’écran si vous n’entendez pas la sirène.' : '';
  $('#btn-ack').textContent = a.snoozedUntil ? 'Sourdine active' : a.activeCondition ? `Sourdine ${fmtDur(settings.snoozeSeconds)}` : 'Acquitter';
}

// ───────────────────────────── Journal et export ─────────────────────────────

async function shareFile(name, text, mime) {
  const file = new File([text], name, { type: mime });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file), a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function exportSession(session, fmt) {
  const map = {
    gpx: [G.exportGPX, 'application/gpx+xml'], csv: [G.exportCSV, 'text/csv'], json: [G.exportJSON, 'application/json'],
  };
  const [fn, mime] = map[fmt];
  shareFile(G.suggestedFileName(session, fmt), fn(session), mime);
}

function chooseExport(session) {
  const f = prompt('Format d’export : gpx, csv ou json', 'gpx');
  if (!f) return;
  const k = f.trim().toLowerCase();
  if (!['gpx', 'csv', 'json'].includes(k)) { toast('Format inconnu.'); return; }
  exportSession(session, k);
}

function renderLog() {
  const log = store.get('aw.log', []), el = $('#log-list');
  if (!log.length) { el.innerHTML = '<p class="muted center">Aucun mouillage enregistré.</p>'; return; }
  el.innerHTML = log.map((s, i) => `
    <div class="log-item">
      <div class="row between"><b>${fmtDate(s.droppedAt)}</b><span class="muted small">${fmtDur(((s.raisedAt ?? Date.now()) - s.droppedAt) / 1000)}</span></div>
      <div class="small muted">Rayon ${s.radius} m · max ${fmtM(s.maxDistance)} · chaîne ${s.rodeLength} m · ${s.alarmCount || 0} alarme(s) · ${s.track.length} points</div>
      <div class="small mono">${fmtCoord(s.anchor)}</div>
      <details class="small"><summary>Événements (${s.events.length})</summary>
        ${s.events.map((e) => `<div>${new Date(e.t).toLocaleTimeString('fr-FR')} — ${e.text}</div>`).join('')}</details>
      <div class="row gap">
        <button class="btn" data-exp="${i}:gpx">GPX</button><button class="btn" data-exp="${i}:csv">CSV</button>
        <button class="btn" data-exp="${i}:json">JSON</button><button class="btn danger-outline" data-del="${i}">🗑</button>
      </div>
    </div>`).join('');
}

// ───────────────────────────── Réglages ─────────────────────────────

function renderSettings() {
  $('#set-warning-on').checked = settings.warningEnabled;
  $('#set-night').checked = settings.nightMode;
  $('#set-map').value = settings.mapLayer;
  $('#set-seamarks').checked = settings.seamarks;
  $('#app-version').textContent = VERSION;
  $$('[data-setting]').forEach((el) => el._show?.());
}

function settingsChanged() {
  saveSettings();
  if (watch.active && !watch.editing) {
    watch.evaluator.updateConfiguration(watchConfig(watch.session.anchor, watch.session.radius));
    renderWatch();
  }
}

// ───────────────────────────── Initialisation ─────────────────────────────

const radarDrop = makeRadar($('#radar-drop'), {
  editable: () => true,
  getAnchor: () => draft.anchor,
  setAnchor: (p) => { draft.anchor = p; draft.manualAnchor = true; renderDrop(); },
  onDragEnd: () => renderDrop(),
});
const radarWatch = makeRadar($('#radar-watch'), {
  editable: () => watch.editing,
  getAnchor: () => watch.session.anchor,
  setAnchor: (p) => { watch.session.anchor = p; renderWatch(); },
  onDragEnd: () => renderWatch(),
});

function bind() {
  document.body.classList.toggle('night', settings.nightMode);
  $$('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
  $$('[data-back]').forEach((b) => b.addEventListener('click', back));

  $('#btn-drop').addEventListener('click', startDrop);
  $('#drop-cancel').addEventListener('click', () => { navStack.length = 0; go('home', false); });
  $('#drop-recapture').addEventListener('click', () => {
    const p = bestRecentPosition();
    if (!p) return toast('Pas de position GPS précise.');
    draft.devicePos = p; draft.manualAnchor = false; recomputeDraftAnchor(); renderDrop();
  });
  $('#drop-heading').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    draft.heading = Number.isFinite(v) ? G.normalizeDegrees(v) : null; recomputeDraftAnchor(); renderDrop();
  });
  $('#btn-compass').addEventListener('click', async () => {
    toast('Pointez le haut du téléphone vers l’étrave…', 2500);
    const h = await compassHeadingNow();
    if (h == null) return toast('Boussole indisponible : saisissez le cap.');
    $('#drop-heading').value = h; draft.heading = h; recomputeDraftAnchor(); renderDrop();
  });
  $$('#radius-mode button').forEach((b) => b.addEventListener('click', () => { settings.radiusMode = b.dataset.mode; saveSettings(); renderDrop(); }));
  $$('#screen-drop .stepper[data-field]').forEach((el) => buildStepper(el, () => settings[el.dataset.field],
    (v) => { settings[el.dataset.field] = v; saveSettings(); renderDrop(); }));
  $$('#screen-drop [data-nudge]').forEach((b) => b.addEventListener('click', () => {
    const [e, n] = b.dataset.nudge.split(',').map(Number);
    if (!draft.anchor) return;
    draft.anchor = G.offset(draft.anchor, e, n); draft.manualAnchor = true; renderDrop();
  }));
  $('#btn-arm').addEventListener('click', () => {
    if (!draft.anchor) return toast('Pas de position d’ancre.');
    arm();
  });

  // Surveillance
  $('#btn-edit').addEventListener('click', () => {
    watch.editing = true;
    $('#edit-panel').classList.remove('hidden'); $('#watch-edit-hint').classList.remove('hidden');
    $('#edit-radius')._show(); renderWatch();
  });
  buildStepper($('#edit-radius'), () => watch.session?.radius ?? 40, (v) => { watch.session.radius = v; renderWatch(); });
  $$('#edit-panel [data-nudge]').forEach((b) => b.addEventListener('click', () => {
    const [e, n] = b.dataset.nudge.split(',').map(Number);
    watch.session.anchor = G.offset(watch.session.anchor, e, n); renderWatch();
  }));
  $('#edit-done').addEventListener('click', () => {
    applyEdit(watch.session.anchor, watch.session.radius);
    addEvent(`Mouillage modifié : rayon ${watch.session.radius} m, ancre ${fmtCoord(watch.session.anchor)}.`);
    watch.editing = false;
    $('#edit-panel').classList.add('hidden'); $('#watch-edit-hint').classList.add('hidden');
    persistActive(true); renderWatch();
  });
  $('#btn-raise').addEventListener('click', raiseAnchor);
  $('#btn-export-current').addEventListener('click', () => chooseExport(watch.session));

  // Alarme
  $('#btn-ack').addEventListener('click', () => { sound.unlock(); acknowledge(); });
  $('#btn-alarm-raise').addEventListener('click', raiseAnchor);
  $('#alarm').addEventListener('click', () => { if (!sound.ready) sound.unlock().then(() => watch.assessment?.shouldSoundAlarm && sound.startAlarm()); });

  // Journal
  $('#log-list').addEventListener('click', (e) => {
    const log = store.get('aw.log', []);
    const exp = e.target.closest('[data-exp]'), del = e.target.closest('[data-del]');
    if (exp) { const [i, f] = exp.dataset.exp.split(':'); exportSession(log[+i], f); }
    if (del && confirm('Supprimer ce mouillage du journal ?')) { log.splice(+del.dataset.del, 1); store.set('aw.log', log); renderLog(); }
  });

  // Réglages
  $('#set-warning-on').addEventListener('change', (e) => { settings.warningEnabled = e.target.checked; settingsChanged(); });
  $('#set-night').addEventListener('change', (e) => {
    settings.nightMode = e.target.checked; saveSettings(); document.body.classList.toggle('night', settings.nightMode);
  });
  // Carte
  $('#set-map').addEventListener('change', (e) => { settings.mapLayer = e.target.value; saveSettings(); });
  $('#set-seamarks').addEventListener('change', (e) => { settings.seamarks = e.target.checked; saveSettings(); });
  $$('.radar-tools').forEach((box) => {
    const radar = box.dataset.radar === 'drop' ? radarDrop : radarWatch;
    box.querySelectorAll('[data-zoom]').forEach((b) => b.addEventListener('click', () => {
      radar.zoom = Math.min(64, Math.max(0.125, radar.zoom * (+b.dataset.zoom > 0 ? 2 : 0.5)));
      requestRender();
    }));
    box.querySelector('[data-map]').addEventListener('click', () => {
      settings.mapLayer = MAP_CYCLE[(MAP_CYCLE.indexOf(settings.mapLayer) + 1) % MAP_CYCLE.length];
      saveSettings();
      toast(settings.mapLayer === 'none' ? 'Carte masquée' : `Carte : ${MAP_LAYERS[settings.mapLayer].name}`, 1500);
      requestRender();
    });
  });

  // Boussole
  $('#btn-compass-on').addEventListener('click', () => startCompass(true));
  $('#st-heading').closest('.stat').addEventListener('click', () => startCompass(true));

  $$('[data-setting]').forEach((el) => buildStepper(el, () => settings[el.dataset.setting],
    (v) => { settings[el.dataset.setting] = v; settingsChanged(); }));
  $('#btn-test-alarm').addEventListener('click', async () => {
    await sound.unlock(); sound.startAlarm(); startVibration();
    setTimeout(() => { if (!watch.assessment?.shouldSoundAlarm) { sound.stopAlarm(); stopVibration(); } if (!watch.active) sound.stopKeepAlive(); }, 5000);
  });
  $('#btn-disclaimer').addEventListener('click', () => $('#disclaimer').classList.remove('hidden'));
  $('#btn-accept').addEventListener('click', () => { settings.disclaimerAccepted = true; saveSettings(); $('#disclaimer').classList.add('hidden'); });

  // Arrière-plan : iOS suspend la page (et le GPS). On le signale au retour.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      watch.hiddenAt = Date.now(); persistActive(true);
    } else {
      if (watch.active) {
        const gap = watch.hiddenAt ? (Date.now() - watch.hiddenAt) / 1000 : 0;
        if (gap > 5) { addEvent(`App en arrière-plan ${fmtDur(gap)} : surveillance interrompue.`, 'warning'); toast(`Surveillance interrompue ${fmtDur(gap)} pendant que l’app était masquée.`, 6000); }
        requestWakeLock(); restartGPS();
        handleAssessment(watch.evaluator.tick(Date.now()));
      }
      watch.hiddenAt = null;
    }
  });
  window.addEventListener('pagehide', () => persistActive(true));
  window.addEventListener('resize', () => { resizeRadar(radarDrop); resizeRadar(radarWatch); if (screen === 'drop') renderDrop(); if (screen === 'watch') renderWatch(); });
  setInterval(() => { renderGPS(); if (screen === 'drop') renderDrop(); }, 2000);
}

function init() {
  bind();
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  $('#install-hint').classList.toggle('hidden', !(ios && !standalone));
  if (!settings.disclaimerAccepted) $('#disclaimer').classList.remove('hidden');
  startGPS();
  // Boussole : directe sur Android ; sur iOS, au premier toucher si déjà autorisée une fois.
  if (!compass.needsPermission) startCompass(false);
  else if (settings.compassGranted) document.addEventListener('pointerdown', () => startCompass(true), { once: true });
  setInterval(renderCompass, 1000); // état « indisponible » / perte du signal boussole
  if (restoreActive()) {
    go('watch', false);
    startWatchLoop();
    handleAssessment(watch.evaluator.tick(Date.now()));
    toast('Surveillance reprise. Touchez l’écran pour réactiver le son.', 6000);
    document.addEventListener('pointerdown', () => sound.unlock(), { once: true });
  } else go('home', false);
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

init();
