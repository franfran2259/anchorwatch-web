// Vigie (ex-AnchorWatch Web) — interface, GPS, alarme sonore, persistance.
import * as G from './core.js';
import { MEMO } from './memo.js';
import { BOATS } from './boats.js';
import { readRouteFile, simplifyRoute } from './routeimport.js';
import { t, tn, i18n, LANGS, loadLang, detectLang, applyI18n } from './i18n.js';

const VERSION = '1.10.0';
const APP = 'Vigie';
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

// ───────────────────────────── Persistance ─────────────────────────────

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { toast(t('storage.full')); return false; } },
  del(k) { localStorage.removeItem(k); },
};

const DEFAULT_SETTINGS = {
  warningEnabled: true, warningPercent: 85, snoozeSeconds: 120,
  maxAccuracy: 30, fixLossTimeout: 60, consecutive: 2, bowForward: 0,
  rodeLength: 30, radiusMode: 'computed', manualRadius: 40,
  depth: 5, bowHeight: 1, tideRise: 0, marginPercent: 15, fixedMargin: 5,
  nightMode: false, disclaimerAccepted: false,
  mapLayer: 'osm', seamarks: true, compassGranted: false,
  heelOffset: 0, avgWindow: 5,
  logbookOn: false, logbookInterval: 30,
  // Réglages ajoutés en 1.5
  lang: 'auto', startTab: 'anchor', keepAwake: false,
  theme: 'dark', color: 'blue', fontScale: 1,
  uLen: 'm', uSpeed: 'kn', uDist: 'nm', coordFmt: 'dm',
  headingRef: 'mag', declination: 0,
  alarmTone: 'siren', vibrate: true,
  // 1.6 : style voilier ou bateau à moteur
  boatType: 'sail',
  // 1.8 : carte de navigation et routes (distances en mètres ; 0 = désactivé)
  xteLimit: 185.2, arriveRadius: 92.6, dangerRadius: 185.2, chartMpp: 8,
};
const settings = { ...DEFAULT_SETTINGS, ...store.get('aw.settings', {}) };
const saveSettings = () => store.set('aw.settings', settings);
// Mon bateau : identité et dimensions (longueurs en mètres), gardé à part des réglages
// pour survivre à « Réglages par défaut ».
const boat = { name: '', mmsi: '', callsign: '', reg: '', brand: '', model: '',
  loa: null, beam: null, draft: null, disp: null, ...store.get('aw.boat', {}) };
const saveBoat = () => store.set('aw.boat', boat);

// ───────────────────────────── Formatage (unités au choix) ─────────────────────────────

const FT = 3.28084;
const lenK = () => (settings.uLen === 'ft' ? FT : 1);
const lenU = () => (settings.uLen === 'ft' ? 'ft' : 'm');
/** Longueur en mètres → texte dans l'unité choisie. */
const fmtM = (v) => {
  if (v == null || !Number.isFinite(v)) return '—';
  const x = v * lenK();
  return `${x < 10 ? x.toFixed(1) : Math.round(x)} ${lenU()}`;
};
const fmtAcc = (v) => `±${Math.round(v * lenK())} ${lenU()}`;
/** Vitesse en m/s. */
const SPEED = { kn: [1.943844, () => t('u.kn')], kmh: [3.6, () => 'km/h'], ms: [1, () => 'm/s'] };
const speedU = () => SPEED[settings.uSpeed][1]();
const fmtSpeed = (ms) => (ms == null ? '—' : `${(ms * SPEED[settings.uSpeed][0]).toFixed(1)} ${speedU()}`);
/** Distance parcourue en mètres. */
const distU = () => (settings.uDist === 'km' ? 'km' : t('u.nm'));
const distV = (m) => m / (settings.uDist === 'km' ? 1000 : 1852);
const fmtDist = (m) => { const v = distV(m); return `${v < 10 ? v.toFixed(2) : v.toFixed(1)} ${distU()}`; };

const fmtDur = (s) => {
  if (s == null || !Number.isFinite(s)) return '—';
  s = Math.max(0, Math.round(s));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60), h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, '0')}` : `${m} min`;
};
const fmtCoord = (c) => {
  if (!c) return '—';
  const [N, S, E, W] = t('hemi').split(',');
  const f = (v, p, n, w) => {
    const h = v >= 0 ? p : n, a = Math.abs(v);
    if (settings.coordFmt === 'dd') return `${a.toFixed(5)}°${h}`;
    if (settings.coordFmt === 'dms') {
      const ts = Math.round(a * 36000), d = Math.floor(ts / 36000), m = Math.floor((ts % 36000) / 600), s = (ts % 600) / 10;
      return `${d}°${String(m).padStart(2, '0')}′${s.toFixed(1).padStart(4, '0')}″${h}`;
    }
    // Arrondi sur les millièmes de minute d'abord : évite « 46°60.000′ » pour 47°.
    const tm = Math.round(a * 60000), d = Math.floor(tm / 60000);
    return `${String(d).padStart(w, '0')}°${((tm % 60000) / 1000).toFixed(3).padStart(6, '0')}′${h}`;
  };
  return `${f(c.latitude, N, S, 2)} ${f(c.longitude, E, W, 3)}`;
};
const fmtDate = (ts) => new Date(ts).toLocaleString(i18n.locale, { dateStyle: 'short', timeStyle: 'short' });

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

// Sons d'alarme (2 s, en boucle), générés à la volée : rien à télécharger.
const TONES = {
  // Sirène deux tons (960 / 770 Hz). Onde carrée adoucie : très audible.
  siren: (x) => { const ph = x % 1, f = ph < 0.5 ? 960 : 770, tt = ph % 0.5;
    return 0.9 * env(tt, 0.5) * (0.7 * square(f, x) + 0.3 * Math.sin(2 * Math.PI * f * 2 * x)); },
  // Bips rapides aigus, par groupes de 4.
  beeps: (x) => { const ph = x % 1, k = Math.floor(ph / 0.125), tt = ph - k * 0.125;
    return k < 6 && k % 2 === 0 ? 0.9 * env(tt, 0.125) * square(2400, x) * 0.8 + 0.1 * Math.sin(2 * Math.PI * 4800 * x) : 0; },
  // Corne de brume : accord grave et puissant, 1,5 s puis silence.
  horn: (x) => { if (x >= 1.5) return 0;
    return 0.9 * env(x, 1.5, 0.03) * (0.5 * square(370, x) + 0.3 * square(466, x) + 0.2 * Math.sin(2 * Math.PI * 740 * x)); },
};

const sound = {
  ready: false,
  els: {},
  tone: null,
  init() {
    if (this.els.alarm && this.tone === settings.alarmTone) return;
    if (!this.els.beep) {
      const beep = wavURL(0.9, (x) => { const k = Math.floor(x / 0.3), tt = x - k * 0.3;
        return tt < 0.15 ? 0.8 * env(tt, 0.15) * Math.sin(2 * Math.PI * 1320 * x) : 0; });
      const silence = wavURL(1, () => 0);
      for (const [k, src, loop] of [['beep', beep, false], ['keep', silence, true]]) {
        const a = new Audio(src); a.loop = loop; a.preload = 'auto'; a.setAttribute('playsinline', ''); this.els[k] = a;
      }
    }
    // Son d'alarme choisi dans les réglages (recréé s'il change).
    const old = this.els.alarm;
    if (old) { old.pause(); URL.revokeObjectURL(old.src); this.ready = false; }
    this.tone = settings.alarmTone in TONES ? settings.alarmTone : 'siren';
    const a = new Audio(wavURL(2, TONES[this.tone])); a.loop = true; a.preload = 'auto'; a.setAttribute('playsinline', '');
    this.els.alarm = a;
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
  if (!navigator.vibrate || vibrateTimer || !settings.vibrate) return;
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
function showWakeWarning(on) { $('#wake-warning').classList.toggle('hidden', !on); }
/** Écran allumé : surveillance, carnet, onglet Navigation, ou réglage « toujours ». */
const wantWake = () => watch.active || mob.active || rnav || settings.logbookOn || settings.keepAwake || ['nav', 'guide', 'chart'].includes(screen);
function updateWakeLock() { if (wantWake()) { if (!wakeLock) requestWakeLock(); } else releaseWakeLock(); }

// ───────────────────────────── GPS ─────────────────────────────

const gps = { watchId: null, last: null, recent: [], error: null, heading: null };

function startGPS() {
  if (!('geolocation' in navigator)) { gps.error = 'gps.noGeo'; renderGPS(); return; }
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
  navIngest(s);
  trackIngest(s);
  routeTick();
  if (watch.active) watchIngest(s);
  else if (screen === 'drop') renderDrop();
  if (screen === 'guide') renderGuide();
  renderMobBtn();
}

function onPositionError(err) {
  // Clé de traduction (le texte suit la langue choisie).
  gps.error = err.code === 1 ? 'gps.denied' : err.code === 3 ? 'gps.timeout' : 'gps.none';
  renderGPS();
  if (err.code === 1 && watch.active) toast(t('gps.deniedWatch'));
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
  if (gps.error && !gps.last) { st.textContent = t('gps.unavail'); st.className = 'pill bad'; det.textContent = t(gps.error); return; }
  if (!gps.last) { st.textContent = t('gps.searching'); st.className = 'pill'; det.textContent = t('gps.allow'); return; }
  const acc = gps.last.accuracy, age = (Date.now() - gps.last.timestamp) / 1000;
  st.textContent = fmtAcc(acc);
  st.className = 'pill ' + (age > 15 ? 'bad' : acc <= 10 ? 'ok' : acc <= settings.maxAccuracy ? 'warn' : 'bad');
  det.textContent = `${fmtCoord(gps.last)} · ${t('gps.ago', { s: Math.round(age) })}` + (gps.error ? ` · ${t(gps.error)}` : '');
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
    // Les deux demandes partent dans le même geste (iOS exige un toucher pour chacune).
    const motionAsk = typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function'
      ? DeviceMotionEvent.requestPermission().catch(() => 'denied') : Promise.resolve('granted');
    try {
      if (await DeviceOrientationEvent.requestPermission() !== 'granted') throw new Error('refus');
    } catch { compass.denied = true; renderCompass(); toast(t('compass.notAllowed')); return false; }
    if (await motionAsk !== 'granted') toast(t('motion.denied'));
    settings.compassGranted = true; saveSettings();
  }
  if (typeof DeviceOrientationEvent === 'undefined') return false;
  window.addEventListener('ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', onOrientation, true);
  window.addEventListener('devicemotion', onMotion, true);
  compass.active = true; compass.startedAt = Date.now();
  renderCompass();
  return true;
}

/** Cap actuel (pour le bouton 🧭 du mouillage), en attendant jusqu'à 3 s une première mesure. */
async function compassHeadingNow() {
  if (!(await startCompass(true))) return null;
  for (let t = 0; t < 30 && !compass.fresh; t++) await new Promise((r) => setTimeout(r, 100));
  return compass.fresh ? Math.round(shownHeading()) % 360 : null;
}

// Cap vrai = cap magnétique + déclinaison (Est positive). Le cap affiché suit le réglage.
const trueHeading = () => (compass.heading + settings.declination + 360) % 360;
const shownHeading = () => (settings.headingRef === 'true' ? trueHeading() : compass.heading);
const refLabel = () => t(settings.headingRef === 'true' ? 'ref.true' : 'ref.mag');
/** Cap affiché (saisi ou boussole) → cap vrai, pour la géométrie. */
const toTrue = (h) => (settings.headingRef === 'true' ? h : (h + settings.declination + 360) % 360);

const cardinal = (h) => t('card8').split(',')[Math.round(h / 45) % 8];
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
  const c8 = t('card8').split(',');
  for (const [d, label] of [[0, c8[0]], [90, c8[2]], [180, c8[4]], [270, c8[6]], [30, '30'], [60, '60'], [120, '120'], [150, '150'], [210, '210'], [240, '240'], [300, '300'], [330, '330']]) {
    const a = (d * Math.PI) / 180, rr = R - 30 * dpr;
    const big = d % 90 === 0;
    ctx.font = `${big ? 700 : 500} ${(big ? 18 : 11) * dpr}px -apple-system, sans-serif`;
    ctx.fillStyle = d === 0 ? col('--danger') : big ? col('--text') : col('--muted');
    ctx.save(); ctx.translate(rr * Math.sin(a), -rr * Math.cos(a)); ctx.rotate(a); ctx.fillText(label, 0, 0); ctx.restore();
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
  $('#nv-sensors-on').classList.toggle('hidden', compass.active || !compass.needsPermission);
  if (compass.fresh) {
    val.textContent = fmtHeading(shownHeading()); val.className = 'pill ok';
  } else {
    val.className = 'pill';
    val.textContent = compass.denied ? t('compass.denied') : compass.active && Date.now() - compass.startedAt > 3000 ? t('compass.unavail') : '—';
  }
  note.textContent = compass.active && !compass.fresh && Date.now() - compass.startedAt > 3000
    ? t('compass.none') : t('compass.note', { ref: refLabel() });
  if (screen === 'home') drawRose($('#compass-rose'), compass.fresh ? shownHeading() : null);
  if (screen === 'watch') $('#st-heading').textContent = compass.fresh ? fmtHeading(shownHeading()) : '—';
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
    else if (screen === 'nav') renderNav();
    else if (screen === 'guide') renderGuide();
    else if (screen === 'chart') drawChart();
  }), 120);
}

// ───────────────────────────── Navigation ─────────────────────────────

const KN = 1.943844, NM = 1852;
const nav = {
  last: null, sog: null, cog: null, samples: [],
  heel: null, heelAt: 0, heelSeenAt: 0, maxPort: 0, maxStbd: 0,
  trip: { distance: 0, since: Date.now(), maxSog: 0, ref: null, ...store.get('aw.trip', {}) },
  lastSave: 0,
};
const saveTrip = (force) => {
  if (!force && Date.now() - nav.lastSave < 10000) return;
  nav.lastSave = Date.now(); store.set('aw.trip', nav.trip);
};

/** Chaque position GPS : vitesse et route fond, échantillons pour les moyennes, distance parcourue. */
function navIngest(s) {
  if (s.accuracy > settings.maxAccuracy) return;
  let sog = s.speed, cog = s.course;
  // Navigateurs sans vitesse/route : on les déduit d'une position précise vieille de 2 à 10 s.
  const prev = gps.recent.filter((p) => p.accuracy <= settings.maxAccuracy && s.timestamp - p.timestamp >= 2000).pop();
  if (prev && (sog == null || cog == null)) {
    const dt = (s.timestamp - prev.timestamp) / 1000;
    if (dt < 30) {
      const o = G.localOffset(prev, s), d = Math.hypot(o.east, o.north);
      if (sog == null) sog = d / dt;
      if (cog == null && d > Math.max(3, s.accuracy / 2)) cog = G.normalizeDegrees((Math.atan2(o.east, o.north) * 180) / Math.PI);
    }
  }
  nav.last = s;
  nav.sog = sog;
  nav.cog = sog != null && sog >= 0.25 ? cog : null; // sous ~0,5 nd la route GPS n'a pas de sens
  nav.samples.push({ t: s.timestamp, sog, cog: nav.cog });
  const cut = Date.now() - 15 * 60000;
  while (nav.samples.length && nav.samples[0].t < cut) nav.samples.shift();

  // Distance : segments d'au moins 10 m (et plus que l'imprécision), seulement en route (> ~1 nd),
  // pour ne pas compter le bruit GPS ni l'évitage au mouillage.
  const t = nav.trip;
  if (!t.ref) t.ref = { latitude: s.latitude, longitude: s.longitude };
  else if (sog != null && sog >= 0.5) {
    const o = G.localOffset(t.ref, s), d = Math.hypot(o.east, o.north);
    if (d >= Math.max(10, s.accuracy * 1.5)) { t.distance += d; t.ref = { latitude: s.latitude, longitude: s.longitude }; }
  }
  if (sog != null && s.accuracy <= 15) t.maxSog = Math.max(t.maxSog, sog);
  saveTrip(false);
  if (screen === 'nav') renderNav();
}

/** Moyennes sur la fenêtre choisie : SOG arithmétique, COG vectorielle (pondérée par la vitesse). */
function navAverages() {
  const cut = Date.now() - settings.avgWindow * 60000;
  let e = 0, n = 0, sum = 0, count = 0;
  for (const p of nav.samples) {
    if (p.t < cut || p.sog == null) continue;
    sum += p.sog; count++;
    if (p.cog != null) { const a = (p.cog * Math.PI) / 180; e += p.sog * Math.sin(a); n += p.sog * Math.cos(a); }
  }
  return {
    sog: count ? sum / count : null,
    cog: Math.hypot(e, n) > 0.1 * count ? G.normalizeDegrees((Math.atan2(e, n) * 180) / Math.PI) : null,
  };
}

// Gîte : composante latérale de la gravité (accéléromètre), indépendante de la façon dont le
// téléphone est fixé (à plat ou debout) tant que son axe gauche-droite est celui du bateau.
function onMotion(e) {
  const g = e.accelerationIncludingGravity;
  if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.y) || !Number.isFinite(g.z)) return;
  const norm = Math.hypot(g.x, g.y, g.z);
  if (norm < 3) return;
  // Le signe des axes diffère entre iOS et Android : on l'aligne sur l'axe dominant
  // (z si le téléphone est à plat écran vers le haut, y s'il est debout).
  const sign = Math.sign(Math.abs(g.z) > Math.abs(g.y) ? g.z : g.y) || 1;
  const raw = (-Math.asin(Math.max(-1, Math.min(1, (g.x * sign) / norm))) * 180) / Math.PI;
  const now = performance.now(), dt = nav.heelAt ? Math.min(1, (now - nav.heelAt) / 1000) : 1;
  nav.heelAt = now;
  nav.heel = nav.heel == null ? raw : nav.heel + (1 - Math.exp(-dt / 0.8)) * (raw - nav.heel); // lissage ~1 s (vagues)
  nav.heelSeenAt = Date.now();
  const h = nav.heel - settings.heelOffset;
  nav.maxStbd = Math.max(nav.maxStbd, h); nav.maxPort = Math.max(nav.maxPort, -h);
  if (screen === 'nav') requestRender();
}
const heelFresh = () => nav.heel != null && Date.now() - nav.heelSeenAt < 3000;
const fmtHeel = (h) => (Math.round(Math.abs(h)) === 0 ? '0°' : `${Math.round(Math.abs(h))}° ${t(h > 0 ? 'stbd' : 'port')}`);
const fmtKn = fmtSpeed;
const fmtDeg = (v) => (v == null ? '—' : `${String(Math.round(v) % 360).padStart(3, '0')}°`);

function drawHeelGauge(canvas, heel) {
  const dpr = devicePixelRatio, W = Math.round((canvas.clientWidth || 320) * dpr), H = Math.round(W / 2 * 1.15);
  if (canvas.width !== W) { canvas.width = W; canvas.height = H; }
  const ctx = canvas.getContext('2d'), css = getComputedStyle(document.body), col = (v) => css.getPropertyValue(v).trim();
  ctx.clearRect(0, 0, W, H);
  // Inclinomètre vu de l'arrière : échelle en arc au-dessus du bateau, le mât indique la gîte
  // (tribord à droite). Centre de rotation au pont.
  const cx = W / 2, cy = H - 34 * dpr, R = Math.min(W / 2 - 34 * dpr, cy - 22 * dpr);
  const ang = (d) => -Math.PI / 2 + (d * Math.PI) / 180; // 0° = vertical
  ctx.lineWidth = 2 * dpr; ctx.strokeStyle = col('--muted');
  ctx.beginPath(); ctx.arc(cx, cy, R, ang(-50), ang(50)); ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let d = -50; d <= 50; d += 5) {
    const a = ang(d), big = d % 10 === 0, r0 = R - (big ? 14 : 7) * dpr;
    ctx.strokeStyle = Math.abs(d) >= 30 ? col('--danger') : col(big ? '--text' : '--muted');
    ctx.lineWidth = (big ? 2 : 1.5) * dpr;
    ctx.beginPath(); ctx.moveTo(cx + r0 * Math.cos(a), cy + r0 * Math.sin(a)); ctx.lineTo(cx + R * Math.cos(a), cy + R * Math.sin(a)); ctx.stroke();
    if (big) {
      ctx.fillStyle = col('--muted'); ctx.font = `${11 * dpr}px -apple-system, sans-serif`;
      ctx.fillText(String(Math.abs(d)), cx + (R + 13 * dpr) * Math.cos(a), cy + (R + 13 * dpr) * Math.sin(a));
    }
  }
  ctx.font = `700 ${14 * dpr}px -apple-system, sans-serif`;
  ctx.fillStyle = col('--danger'); ctx.fillText(t('port'), cx - R * 0.82, cy - R * 0.28);
  ctx.fillStyle = col('--ok'); ctx.fillText(t('stbd'), cx + R * 0.82, cy - R * 0.28);
  // Valeur au centre de l'arc
  const ok = heel != null;
  ctx.fillStyle = ok ? col('--text') : col('--muted'); ctx.font = `800 ${30 * dpr}px -apple-system, sans-serif`;
  ctx.fillText(ok ? fmtHeel(heel) : '—', cx, cy - R * 0.42);
  // Bateau
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(((ok ? heel : 0) * Math.PI) / 180);
  const hw = R * 0.3;
  ctx.strokeStyle = col('--accent'); ctx.lineWidth = 3 * dpr; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -R + 18 * dpr); ctx.stroke(); // mât = aiguille
  ctx.strokeStyle = col('--text'); ctx.fillStyle = col('--card-2'); ctx.lineWidth = 2.5 * dpr;
  ctx.beginPath(); ctx.moveTo(-hw, 0); ctx.lineTo(hw, 0); ctx.quadraticCurveTo(hw * 0.8, hw * 0.5, 0, hw * 0.55);
  ctx.quadraticCurveTo(-hw * 0.8, hw * 0.5, -hw, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
}

function renderNav() {
  if (screen !== 'nav') return;
  const stale = !nav.last || Date.now() - nav.last.timestamp > 15000;
  $('#nv-sog').textContent = stale ? '—' : fmtKn(nav.sog);
  $('#nv-cog').textContent = stale ? '—' : fmtDeg(nav.cog);
  $('#nv-heading').textContent = compass.fresh ? fmtDeg(shownHeading()) : '—';
  $('#nv-ref').textContent = `(${refLabel()})`;
  const avg = navAverages();
  $('#nv-avg-win').textContent = `(${settings.avgWindow} min)`;
  $('#nv-cog-avg').textContent = fmtDeg(avg.cog);
  $('#nv-sog-avg').textContent = fmtKn(avg.sog);
  $('#nv-sog-max').textContent = nav.trip.maxSog ? fmtKn(nav.trip.maxSog) : '—';
  $('#nv-trip').textContent = fmtDist(nav.trip.distance);
  $('#nv-trip-since').textContent = t('nv.since', { d: fmtDate(nav.trip.since) });
  $('#avg-note').textContent = t('avg.note', { ref: refLabel() });
  for (const b of $$('#nv-window button')) b.classList.toggle('on', +b.dataset.win === settings.avgWindow);
  if (settings.boatType !== 'motor') { // gîte : voilier seulement
    const h = heelFresh() ? nav.heel - settings.heelOffset : null;
    drawHeelGauge($('#heel-gauge'), h);
    $('#nv-heel-port').textContent = heelFresh() || nav.maxPort ? `${Math.round(nav.maxPort)}°` : '—';
    $('#nv-heel-stbd').textContent = heelFresh() || nav.maxStbd ? `${Math.round(nav.maxStbd)}°` : '—';
  }
  renderWpCard();
  renderNavRoute();
  renderLogbookCard();
}

// ───────────────────────────── Mémo ─────────────────────────────

let memoIndex = null;
function renderMemoGrid() {
  $('#memo-grid').innerHTML = MEMO.map((p, i) => `<button class="memo-tile" data-memo="${i}">
    <span class="ic" aria-hidden="true">${p.icon}</span><b>${p.title}</b><span>${p.sub}</span></button>`).join('');
}
function openMemo(i, renderOnly = false) {
  const p = MEMO[i];
  const same = renderOnly || (screen === 'memo-page' && memoIndex === i);
  memoIndex = i;
  $('#memo-title').textContent = p.title;
  // Fiche VHF : l'identité du bateau en tête, prête à être dictée
  $('#memo-body').innerHTML = (p.id === 'vhf' && boatIdHTML() ? `<div class="boat-id">${boatIdHTML()}</div>` : '') + p.html();
  const prev = MEMO[i - 1], next = MEMO[i + 1];
  Object.assign($('#memo-prev'), { textContent: prev ? `‹ ${prev.title}` : '' }).dataset.i = i - 1;
  Object.assign($('#memo-next'), { textContent: next ? `${next.title} ›` : '' }).dataset.i = i + 1;
  if (!same) go('memo-page', false); // même fiche (changement de langue) : on garde la position de lecture
}

// ───────────────────────────── Carnet de bord ─────────────────────────────
// Une entrée à heure fixe (créneaux alignés sur l'horloge : 10:00, 10:30…). Une page web ne tourne
// que si elle est ouverte : un créneau manqué (app masquée) est rattrapé à la réouverture et marqué.

const logbook = { entries: store.get('aw.logbook', []), nextDue: store.get('aw.lbNext', null) };
const lbNote = (e) => (e.kind === 'late' ? `${t('lb.k.late')}, ${t('lb.due', { t: fmtTime(e.due) })}`
  : ['start', 'manual', 'mob'].includes(e.kind) ? t('lb.k.' + e.kind)
  : ['wpt', 'route'].includes(e.kind) ? t('lb.k.' + e.kind, { n: e.note ?? '' }) : '');
const fmtTime = (ts) => new Date(ts).toLocaleTimeString(i18n.locale, { hour: '2-digit', minute: '2-digit' });

function nextSlot(after) {
  const step = settings.logbookInterval * 60000, d = new Date(after);
  const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return midnight + (Math.floor((after - midnight) / step) + 1) * step;
}
function setNextDue(t) { logbook.nextDue = t; store.set('aw.lbNext', t); }

function addLogbookEntry(kind, due, note) {
  const L = gps.last, fresh = L && Date.now() - L.timestamp < 30000;
  const e = {
    t: Date.now(), kind,
    lat: fresh ? +L.latitude.toFixed(6) : null, lon: fresh ? +L.longitude.toFixed(6) : null,
    acc: fresh ? Math.round(L.accuracy) : null,
    heading: compass.fresh ? Math.round(shownHeading()) % 360 : null,
    cog: fresh && nav.cog != null ? Math.round(nav.cog) % 360 : null,
    sog: fresh && nav.sog != null ? +(nav.sog * KN).toFixed(1) : null,
    dist: +(nav.trip.distance / NM).toFixed(2),
    heel: heelFresh() ? Math.round(nav.heel - settings.heelOffset) : null,
  };
  if (due) e.due = due;
  if (note) e.note = note;
  logbook.entries.push(e);
  if (logbook.entries.length > 5000) logbook.entries.shift();
  store.set('aw.logbook', logbook.entries);
  if (screen === 'logbook') renderLogbookList();
  renderLogbookCard();
  return e;
}

function logbookTick() {
  if (!settings.logbookOn) return;
  const now = Date.now();
  if (logbook.nextDue == null) setNextDue(nextSlot(now));
  if (now < logbook.nextDue) return;
  const late = now - logbook.nextDue > 2 * 60000;
  addLogbookEntry(late ? 'late' : 'auto', late ? logbook.nextDue : undefined);
  if (late) toast(t('lb.lateToast', { t: fmtTime(logbook.nextDue) }), 5000);
  setNextDue(nextSlot(now));
}

function renderLogbookCard() {
  $('#lb-on').checked = settings.logbookOn;
  for (const b of $$('#lb-interval button')) b.classList.toggle('on', +b.dataset.min === settings.logbookInterval);
  const n = logbook.entries.length;
  const c = tn('lb.count', n);
  $('#lb-next').innerHTML = settings.logbookOn
    ? t('lb.next', { t: fmtTime(logbook.nextDue ?? nextSlot(Date.now())), c })
    : t('lb.off', { c });
  $('#lb-open').textContent = t('lb.openN', { n });
}

// Le carnet stocke la SOG en nœuds et la distance en milles : conversion à l'affichage.
const lbSog = (e) => (e.sog == null ? '—' : fmtSpeed(e.sog / KN));
const lbDist = (e) => (e.dist == null ? '—' : fmtDist(e.dist * NM));
function renderLogbookList() {
  const el = $('#lb-list'), list = [...logbook.entries].reverse();
  if (!list.length) { el.innerHTML = `<p class="muted center">${t('lb.empty')}</p>`; return; }
  let day = '', html = '';
  list.forEach((e) => {
    const d = new Date(e.t).toLocaleDateString(i18n.locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    if (d !== day) { day = d; html += `<div class="lb-day">${d}</div>`; }
    const note = lbNote(e);
    html += `<div class="lb-entry">
      <span class="time">${fmtTime(e.t)}</span>
      <div class="vals small">
        <span>${t('lb.heading')} <b>${e.heading == null ? '—' : fmtDeg(e.heading)}</b></span>
        <span>COG <b>${e.cog == null ? '—' : fmtDeg(e.cog)}</b></span>
        <span>SOG <b>${lbSog(e)}</b></span>
        ${settings.boatType === 'motor' ? '' : `<span>${t('heel')} <b>${e.heel == null ? '—' : fmtHeel(e.heel)}</b></span>`}
        <span>${t('lb.dist')} <b>${lbDist(e)}</b></span>
      </div>
      <button data-lb-del="${e.t}" aria-label="${t('lb.delEntry')}">✕</button>
      <div class="pos small muted mono">${e.lat == null ? t('lb.noPos') : `${fmtCoord({ latitude: e.lat, longitude: e.lon })} ${fmtAcc(e.acc)}`}${note ? ` · <i>${note}</i>` : ''}</div>
    </div>`;
  });
  el.innerHTML = html;
}

/** Tableur : virgule décimale et « ; » si la langue l'utilise, sinon point et « , ». */
function exportLogbookCSV() {
  const comma = (1.5).toLocaleString(i18n.locale).includes(',');
  const num = (x, d) => (x == null ? '' : (d == null ? String(x) : x.toFixed(d)).replace('.', comma ? ',' : '.'));
  const sk = SPEED[settings.uSpeed][0] / KN, dk = NM / (settings.uDist === 'km' ? 1000 : 1852);
  const head = [t('csv.date'), t('csv.time'), t('csv.lat'), t('csv.lon'), t('csv.pos'), t('csv.acc', { u: lenU() }),
    t('csv.heading'), t('csv.cog'), t('csv.sog', { u: speedU() }), t('csv.dist', { u: distU() }), t('csv.heel'), t('csv.note')];
  const rows = logbook.entries.map((e) => [
    new Date(e.t).toLocaleDateString(i18n.locale), new Date(e.t).toLocaleTimeString(i18n.locale),
    num(e.lat), num(e.lon), e.lat == null ? '' : fmtCoord({ latitude: e.lat, longitude: e.lon }),
    e.acc == null ? '' : Math.round(e.acc * lenK()),
    e.heading ?? '', e.cog ?? '', e.sog == null ? '' : num(e.sog * sk, 1), e.dist == null ? '' : num(e.dist * dk, 2), e.heel ?? '',
    lbNote(e),
  ]);
  const csv = '﻿' + [head, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(comma ? ';' : ',')).join('\r\n');
  shareFile(`${t('lb.file')}-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
}

const xml = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
function exportLogbookGPX() {
  const pts = logbook.entries.filter((e) => e.lat != null);
  const desc = (e) => `${t('lb.heading')} ${e.heading == null ? '—' : fmtDeg(e.heading)} · COG ${e.cog == null ? '—' : fmtDeg(e.cog)} · SOG ${lbSog(e)} · ${t('heel')} ${e.heel == null ? '—' : fmtHeel(e.heel)} · ${lbDist(e)}`;
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Vigie" xmlns="http://www.topografix.com/GPX/1/1">
${pts.map((e) => `  <wpt lat="${e.lat}" lon="${e.lon}"><time>${new Date(e.t).toISOString()}</time><name>${xml(fmtTime(e.t))}</name><desc>${xml(desc(e))}</desc></wpt>`).join('\n')}
  <trk><name>${xml(t('lb.title') + (boat.name ? ` — ${boat.name}` : ''))}</name><trkseg>
${pts.map((e) => `    <trkpt lat="${e.lat}" lon="${e.lon}"><time>${new Date(e.t).toISOString()}</time></trkpt>`).join('\n')}
  </trkseg></trk>
</gpx>`;
  shareFile(`${t('lb.file')}-${new Date().toISOString().slice(0, 10)}.gpx`, gpx, 'application/gpx+xml');
}

// ───────────────────────────── Points GPS ─────────────────────────────
// Points enregistrés d'un toucher (coin de pêche, mouillage, danger…), avec guidage par flèche.

const WP_ICON = { fish: '🎣', anchor: '⚓', danger: '⚠️', other: '📍', mob: '🆘' };
const wpts = store.get('aw.wpts', []);
const saveWpts = () => store.set('aw.wpts', wpts);
const wpPos = (w) => ({ latitude: w.lat, longitude: w.lon });
/** Dernière position GPS si elle a moins de `age` ms. */
const freshFix = (age = 15000) => (gps.last && Date.now() - gps.last.timestamp < age ? gps.last : null);
/** Distance courte en m/ft, longue en NM/km. */
const fmtRange = (m) => (m == null ? '—' : m < 1000 ? fmtM(m) : fmtDist(m));
/** Relèvement vrai → affiché selon la référence choisie (magnétique ou vrai). */
const shownBearing = (b) => (settings.headingRef === 'true' ? b : (b - settings.declination + 360) % 360);

function rangeTo(p) {
  const f = freshFix();
  if (!f || !p) return null;
  return { d: G.distance(f, p), b: G.normalizeDegrees(G.initialBearing(f, p)), acc: f.accuracy };
}

function addWaypoint(cat) {
  const p = bestRecentPosition() || freshFix(30000);
  if (!p) { toast(t('wp.noFix')); return null; }
  const n = wpts.filter((w) => w.cat === cat).length + 1;
  const w = { id: Date.now(), cat, name: `${t('wp.cat.' + cat)} ${n}`,
    lat: +p.latitude.toFixed(6), lon: +p.longitude.toFixed(6), acc: Math.round(p.accuracy), t: Date.now() };
  wpts.push(w); saveWpts();
  navigator.vibrate?.(60);
  toast(t('wp.saved', { n: w.name }), 2500);
  renderWpCard();
  return w;
}

function renderWpCard() {
  $('#wp-open').textContent = t('wp.open', { n: wpts.length });
  let best = null;
  for (const w of wpts) { const r = rangeTo(wpPos(w)); if (r && (!best || r.d < best.r.d)) best = { w, r }; }
  $('#wp-nearest').textContent = best ? t('wp.nearest', { n: best.w.name, d: fmtRange(best.r.d) }) : '';
}

function renderWpList() {
  const el = $('#wp-list');
  if (!wpts.length) { el.innerHTML = `<p class="muted center">${t('wp.empty')}</p>`; return; }
  el.innerHTML = [...wpts].reverse().map((w) => {
    const r = rangeTo(wpPos(w));
    return `<div class="wp-item">
      <span class="ic" aria-hidden="true">${WP_ICON[w.cat] ?? '📍'}</span>
      <span class="nm">${xml(w.name)}</span>
      <span class="go">
        <button class="primary" data-wp-go="${w.id}" aria-label="${t('wp.guide')}">➜</button>
        <button data-wp-ren="${w.id}" aria-label="${t('wp.rename')}">✏️</button>
        <button data-wp-del="${w.id}" aria-label="🗑">🗑</button>
      </span>
      <span class="small muted"><span class="dist">${r ? `<b>${fmtRange(r.d)}</b> · ${fmtDeg(shownBearing(r.b))}` : ''}</span>
        <span class="mono">${fmtCoord(wpPos(w))}</span> · ${fmtDate(w.t)}</span>
    </div>`;
  }).join('');
}

function exportWaypointsGPX() {
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Vigie" xmlns="http://www.topografix.com/GPX/1/1">
${wpts.map((w) => `  <wpt lat="${w.lat}" lon="${w.lon}"><time>${new Date(w.t).toISOString()}</time><name>${xml(w.name)}</name><desc>${xml(t('wp.cat.' + w.cat))} ±${w.acc} m</desc><type>${w.cat}</type></wpt>`).join('\n')}
</gpx>`;
  shareFile(`${t('wp.file')}-${new Date().toISOString().slice(0, 10)}.gpx`, gpx, 'application/gpx+xml');
}

// ───────────────────────────── Mon bateau ─────────────────────────────

const mmsiOK = (m) => /^\d{9}$/.test(m);
const spacedMMSI = (m) => m.replace(/(\d{3})(?=\d)/g, '$1 '); // 227 123 456 : plus facile à dicter
const boatModel = () => [boat.brand, boat.model].filter(Boolean).join(' ');

/** Identité du bateau (nom, MMSI, indicatif, immatriculation), ou '' si rien n'est saisi. */
function boatIdHTML() {
  if (!boat.name && !boat.mmsi && !boat.callsign) return '';
  const rows = [
    boat.name && `<b>${xml(boat.name)}</b>${boatModel() ? ` <span class="muted">· ${xml(boatModel())}</span>` : ''}`,
    boat.mmsi && `MMSI <b class="mono">${spacedMMSI(xml(boat.mmsi))}</b>`,
    boat.callsign && `${t('bt.call')} <b class="mono">${xml(boat.callsign)}</b>`,
    boat.reg && `${t('bt.reg')} <b>${xml(boat.reg)}</b>`,
  ].filter(Boolean);
  return `<span class="muted small">${t('bt.yours')}</span><br>${rows.join('<br>')}`;
}

function renderBoatIdentity() {
  const home = $('#home-boat');
  home.classList.toggle('hidden', !boat.name);
  home.textContent = boat.name ? `${settings.boatType === 'motor' ? '🚤' : '⛵'} ${boat.name}${boatModel() ? ` · ${boatModel()}` : ''}${boat.mmsi ? ` · MMSI ${boat.mmsi}` : ''}` : '';
  // Message de détresse prérempli pour l'écran MOB
  const call = $('#mob-call');
  const has = boat.name || boat.mmsi;
  call.classList.toggle('hidden', !has || guide.kind !== 'mob');
  if (has) {
    const name = boat.name ? xml(boat.name) : '…';
    call.innerHTML = `<span class="muted small">📻 ${t('bt.callTitle')}</span><br>MAYDAY MAYDAY MAYDAY, ${t('bt.thisIs')} <b>${name} ×3</b>`
      + (boat.callsign ? `, ${t('bt.call')} <b class="mono">${xml(boat.callsign)}</b>` : '')
      + (boat.mmsi ? `, MMSI <b class="mono">${spacedMMSI(xml(boat.mmsi))}</b>` : '');
  }
}

function fillModelSelect() {
  const list = BOATS[boat.brand] ?? [];
  $('#bt-model').innerHTML = `<option value="">${t('bt.pick')}</option>`
    + list.map(([m, ty]) => `<option value="${xml(m)}">${ty === 'm' ? '🚤' : ty === 'c' ? '⛵⛵' : '⛵'} ${xml(m)}</option>`).join('');
  $('#bt-model').value = list.some(([m]) => m === boat.model) ? boat.model : '';
  $('#bt-model').disabled = !list.length;
}

function renderBoat() {
  for (const el of $$('[data-boat]')) if (document.activeElement !== el) el.value = boat[el.dataset.boat] ?? '';
  for (const el of $$('[data-boat-len]')) if (document.activeElement !== el) {
    const v = boat[el.dataset.boatLen];
    el.value = v > 0 ? +(v * lenK()).toFixed(2) : '';
  }
  if (document.activeElement !== $('#bt-disp')) $('#bt-disp').value = boat.disp > 0 ? boat.disp : '';
  $$('.len-u').forEach((el) => { el.textContent = lenU(); });
  $('#bt-brand').innerHTML = `<option value="">${t('bt.brand')}</option>`
    + Object.keys(BOATS).map((b) => `<option value="${b}">${b}</option>`).join('');
  $('#bt-brand').value = boat.brand in BOATS ? boat.brand : '';
  fillModelSelect();
  $('#bt-mmsi-err').classList.toggle('hidden', !boat.mmsi || mmsiOK(boat.mmsi));
}

function bindBoat() {
  for (const el of $$('[data-boat]')) el.addEventListener('input', () => {
    if (el.dataset.boat === 'mmsi') el.value = el.value.replace(/\D/g, '').slice(0, 9);
    boat[el.dataset.boat] = el.value.trim(); saveBoat();
    $('#bt-mmsi-err').classList.toggle('hidden', !boat.mmsi || mmsiOK(boat.mmsi));
    renderBoatIdentity();
  });
  for (const el of $$('[data-boat-len]')) el.addEventListener('change', () => {
    const v = parseFloat(el.value.replace(',', '.'));
    boat[el.dataset.boatLen] = v > 0 ? +(v / lenK()).toFixed(3) : null; saveBoat();
  });
  $('#bt-disp').addEventListener('change', (e) => { const v = parseInt(e.target.value, 10); boat.disp = v > 0 ? v : null; saveBoat(); });
  $('#bt-brand').addEventListener('change', (e) => { boat.brand = e.target.value; boat.model = ''; saveBoat(); fillModelSelect(); renderBoatIdentity(); });
  $('#bt-model').addEventListener('change', (e) => {
    const row = (BOATS[boat.brand] ?? []).find(([m]) => m === e.target.value);
    boat.model = e.target.value;
    if (row) {
      const [, ty, loa, beam, dr, disp] = row;
      Object.assign(boat, { loa, beam, draft: dr, disp });
      settings.boatType = ty === 'm' ? 'motor' : 'sail'; saveSettings(); applyLook();
      toast(t('bt.applied', { m: boatModel() }), 2500);
    }
    saveBoat(); renderBoat(); renderSettings(); renderBoatIdentity();
  });
}

// ───────────────────────────── Guidage et homme à la mer ─────────────────────────────
// La flèche indique la direction de la cible par rapport à l'avant du bateau : d'après la
// boussole (haut du téléphone vers l'avant), sinon d'après la route GPS, sinon par rapport au nord.

const mob = { active: false, ...store.get('aw.mob', {}) };
const guide = { kind: null, id: null };

function openGuide(kind, id = null) { guide.kind = kind; guide.id = id; go('guide'); }
function guideTarget() {
  if (guide.kind === 'mob') return mob.active && mob.lat != null ? { latitude: mob.lat, longitude: mob.lon } : null;
  const w = guide.kind === 'route' ? routeTargetWp() : wpts.find((x) => x.id === guide.id);
  return w ? wpPos(w) : null;
}
function guideRef() {
  if (compass.fresh) return { h: trueHeading(), k: 'gd.refCompass' };
  if (nav.cog != null && nav.sog >= 0.5 && freshFix(10000)) return { h: nav.cog, k: 'gd.refCog' };
  return { h: null, k: 'gd.refNorth' };
}

function drawGuideArrow(canvas, rel, north, color, arrived) {
  const dpr = devicePixelRatio, S = Math.round((canvas.clientWidth || 300) * dpr);
  if (canvas.width !== S) canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d'), c = S / 2, R = S / 2 - 8 * dpr;
  const css = getComputedStyle(document.body), col = (v) => css.getPropertyValue(v).trim();
  ctx.clearRect(0, 0, S, S);
  ctx.fillStyle = col('--card'); ctx.beginPath(); ctx.arc(c, c, R, 0, 2 * Math.PI); ctx.fill();
  // Couronne graduée, tournée pour que N indique le nord
  ctx.save(); ctx.translate(c, c); ctx.rotate((-north * Math.PI) / 180);
  for (let d = 0; d < 360; d += 10) {
    const a = (d * Math.PI) / 180, big = d % 90 === 0, r0 = R - (big ? 16 : 8) * dpr;
    ctx.strokeStyle = col(big ? '--text' : '--muted'); ctx.lineWidth = (big ? 2.5 : 1) * dpr;
    ctx.beginPath(); ctx.moveTo(r0 * Math.sin(a), -r0 * Math.cos(a)); ctx.lineTo(R * Math.sin(a), -R * Math.cos(a)); ctx.stroke();
  }
  ctx.fillStyle = col('--danger'); ctx.font = `800 ${16 * dpr}px -apple-system, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(t('card8').split(',')[0], 0, -R + 28 * dpr);
  ctx.restore();
  // Repère de l'avant du bateau
  ctx.fillStyle = col('--muted'); ctx.beginPath();
  ctx.moveTo(c, 2 * dpr); ctx.lineTo(c - 9 * dpr, 18 * dpr); ctx.lineTo(c + 9 * dpr, 18 * dpr); ctx.fill();
  if (rel == null) {
    ctx.fillStyle = col('--muted'); ctx.font = `700 ${40 * dpr}px -apple-system, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('?', c, c);
    return;
  }
  if (arrived) {
    ctx.strokeStyle = color; ctx.lineWidth = 6 * dpr;
    ctx.beginPath(); ctx.arc(c, c, R * 0.35, 0, 2 * Math.PI); ctx.stroke();
    ctx.beginPath(); ctx.arc(c, c, R * 0.12, 0, 2 * Math.PI); ctx.fillStyle = color; ctx.fill();
    return;
  }
  // Grosse flèche
  ctx.save(); ctx.translate(c, c); ctx.rotate((rel * Math.PI) / 180);
  const L = R * 0.72, W = R * 0.3;
  ctx.fillStyle = color; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 * dpr; ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -L); ctx.lineTo(W, -L + W * 1.2); ctx.lineTo(W * 0.38, -L + W * 1.2); ctx.lineTo(W * 0.38, L * 0.6);
  ctx.lineTo(-W * 0.38, L * 0.6); ctx.lineTo(-W * 0.38, -L + W * 1.2); ctx.lineTo(-W, -L + W * 1.2); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.restore();
}

function renderGuide() {
  if (screen !== 'guide') return;
  const isMob = guide.kind === 'mob';
  const w = isMob ? null : guide.kind === 'route' ? routeTargetWp() : wpts.find((x) => x.id === guide.id);
  if (!isMob && !w) { back(); return; }
  $('#guide-title').textContent = isMob ? 'MOB' : `${WP_ICON[w.cat] ?? '📍'} ${w.name}`;
  for (const id of ['#mob-banner', '#mob-tips', '#mob-end']) $(id).classList.toggle('hidden', !isMob);
  renderBoatIdentity(); // message MAYDAY prérempli (MOB seulement)
  const target = guideTarget(), r = rangeTo(target), ref = guideRef();
  const arrived = r && r.d <= Math.max(10, r.acc);
  const rel = r ? (ref.h == null ? r.b : r.b - ref.h) : null;
  drawGuideArrow($('#guide-arrow'), rel, ref.h ?? 0, isMob ? '#e0221b' : getComputedStyle(document.body).getPropertyValue('--primary').trim(), arrived);
  $('#gd-dist').textContent = r ? fmtRange(r.d) : '—';
  $('#gd-bearing').textContent = r ? fmtHeading(shownBearing(r.b)) : '—';
  let note = !target ? t(isMob ? 'mob.noFix' : 'wp.noFix') : !r ? t('noFix2') : arrived ? t('gd.arrived') : t(ref.k);
  // Arrivée estimée : vitesse de rapprochement (composante de la SOG vers la cible)
  if (r && !arrived && nav.cog != null && nav.sog > 0.3) {
    const closing = nav.sog * Math.cos(((nav.cog - r.b) * Math.PI) / 180);
    if (closing > 0.2) note += ` · ${t('gd.eta', { d: fmtDur(r.d / closing) })}`;
  }
  $('#gd-ref').textContent = note;
  $('#gd-pos-label').textContent = isMob ? t('mob.pos') : t('csv.pos');
  $('#gd-pos').textContent = target ? fmtCoord(target) : '—';
  const at = isMob ? mob.t : w.t;
  $('#gd-time').textContent = `${fmtDate(at)}${(isMob ? mob.acc : w.acc) != null ? ` · ±${Math.round((isMob ? mob.acc : w.acc) * lenK())} ${lenU()}` : ''}`;
  if (isMob) $('#mob-since').textContent = t('mob.since', { d: fmtDur((Date.now() - mob.t) / 1000) });
}

function renderMobBtn() {
  document.body.classList.toggle('mob-on', mob.active);
  const r = mob.active ? rangeTo(mob.lat != null ? { latitude: mob.lat, longitude: mob.lon } : null) : null;
  $('#mob-btn-dist').textContent = r ? fmtRange(r.d) : '';
}

function triggerMOB() {
  const p = gps.last; // position la plus récente, même imprécise : chaque seconde compte
  Object.assign(mob, { active: true, t: Date.now(), lat: p ? +p.latitude.toFixed(6) : null, lon: p ? +p.longitude.toFixed(6) : null,
    acc: p ? Math.round(p.accuracy) : null });
  store.set('aw.mob', mob);
  if (p) {
    wpts.push({ id: mob.t, cat: 'mob', name: `MOB ${fmtTime(mob.t)}`, lat: mob.lat, lon: mob.lon, acc: mob.acc, t: mob.t });
    saveWpts();
  }
  addLogbookEntry('mob');
  if (!p || Date.now() - p.timestamp > 30000) toast(t('mob.noFix'), 8000);
  navigator.vibrate?.([400, 150, 400, 150, 400]);
  sound.beep();
  renderMobBtn(); updateWakeLock();
  navStack.length = 0;
  openGuide('mob');
}

function endMOB() {
  if (!confirm(t('mob.endConfirm'))) return;
  mob.active = false; store.del('aw.mob');
  renderMobBtn(); updateWakeLock();
  navStack.length = 0;
  go(watch.active ? 'watch' : 'nav', false);
}

/** Bouton MOB : appui maintenu 1 s (évite un déclenchement accidentel), simple toucher si déjà actif. */
function bindMobButton() {
  const b = $('#mob-btn');
  let start = 0, raf = 0;
  const reset = () => { cancelAnimationFrame(raf); start = 0; b.style.setProperty('--hold', '0%'); };
  const step = () => {
    const p = (performance.now() - start) / 1000;
    b.style.setProperty('--hold', `${Math.min(100, p * 100)}%`);
    if (p >= 1) { reset(); triggerMOB(); return; }
    raf = requestAnimationFrame(step);
  };
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    sound.unlock(); // geste : autorise le bip sur iOS
    if (mob.active) { openGuide('mob'); return; }
    start = performance.now(); raf = requestAnimationFrame(step);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => {
    if (start && performance.now() - start < 1000) toast(t('mob.hold'), 2000);
    reset();
  });
  b.addEventListener('contextmenu', (e) => e.preventDefault());
}

// ───────────────────────────── Trace, routes et alarmes de navigation ─────────────────────────────

WP_ICON.route = '🧭';
const RAD = Math.PI / 180, EARTH_R = 6371008.8;

// Trace du bateau : un point tous les 15 m environ (en route seulement), 5000 points au plus.
const track = store.get('aw.track', []); // [lat, lon, t]
let trackSavedAt = 0;
const saveTrack = () => { trackSavedAt = Date.now(); store.set('aw.track', track); };
function trackIngest(s) {
  if (s.accuracy > settings.maxAccuracy || nav.sog == null || nav.sog < 0.5) return;
  const last = track[track.length - 1];
  if (last && G.haversineDistance({ latitude: last[0], longitude: last[1] }, s) < Math.max(15, s.accuracy)) return;
  track.push([+s.latitude.toFixed(6), +s.longitude.toFixed(6), s.timestamp]);
  if (track.length > 5000) track.splice(0, track.length - 5000);
  if (Date.now() - trackSavedAt > 30000) saveTrack();
}
function exportTrackGPX() {
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Vigie" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>${xml(boat.name || APP)}</name><trkseg>
${track.map((p) => `    <trkpt lat="${p[0]}" lon="${p[1]}"><time>${new Date(p[2]).toISOString()}</time></trkpt>`).join('\n')}
  </trkseg></trk>
</gpx>`;
  shareFile(`${t('rt.track')}-${new Date().toISOString().slice(0, 10)}.gpx`, gpx, 'application/gpx+xml');
}

// Routes : suites de points. La route active (rnav) garde sa propre copie des points.
const routes = store.get('aw.routes', []); // { id, name, pts: [{ lat, lon, name }] }
const saveRoutes = () => store.set('aw.routes', routes);
let rnav = store.get('aw.rnav', null); // { id, name, pts, i: point visé, from: début du tronçon, t }
const saveRnav = () => (rnav ? store.set('aw.rnav', rnav) : store.del('aw.rnav'));
const ptPos = (p) => ({ latitude: p.lat, longitude: p.lon });
const legDist = (a, b) => G.distance(ptPos(a), ptPos(b));
const legBearing = (a, b) => G.normalizeDegrees(G.initialBearing(ptPos(a), ptPos(b)));
const routeLength = (pts) => pts.reduce((s, p, i) => (i ? s + legDist(pts[i - 1], p) : 0), 0);
const posPt = (p) => ({ lat: +p.latitude.toFixed(6), lon: +p.longitude.toFixed(6) });

/** Point visé par la route active, sous la forme d'un point GPS (pour l'écran de guidage). */
function routeTargetWp() {
  if (!rnav) return null;
  const p = rnav.pts[rnav.i];
  return { id: 'route', cat: 'route', name: `${p.name} (${rnav.i + 1}/${rnav.pts.length})`, lat: p.lat, lon: p.lon, t: rnav.t, acc: null };
}

const hasPlan = (pts) => pts.some((p) => p.t);
function startRoute(r, reverse = false) {
  if (!r.pts.length) return;
  // À l'envers, les heures d'un routage n'ont plus de sens : on les retire.
  const pts = (reverse ? [...r.pts].reverse() : r.pts).map((p) => { const q = { ...p }; if (reverse) delete q.t; return q; });
  const f = freshFix(30000);
  rnav = { id: r.id, name: r.name, pts, i: 0, from: f ? posPt(f) : null, t: Date.now(), shift: 0 };
  // Routage calculé pour une autre heure de départ : proposer de recaler les heures sur maintenant.
  const t0 = pts.find((p) => p.t)?.t;
  if (t0 && Math.abs(Date.now() - t0) > 1800000 && confirm(t('imp.shiftQ', { t: fmtDate(t0) }))) rnav.shift = Date.now() - t0;
  saveRnav(); sound.unlock(); navAlarm.reset();
  if (settings.logbookOn) addLogbookEntry('route', null, r.name);
  toast(t('rt.started', { n: r.name }), 2500);
  updateWakeLock(); routeTick(); renderChartPanel(); requestRender();
}
function stopRoute(ask = true) {
  if (ask && !confirm(t('rt.stopConfirm'))) return;
  rnav = null; saveRnav(); navAlarm.reset();
  updateWakeLock(); renderChartPanel(); renderNavRoute(); requestRender();
  if (screen === 'guide' && guide.kind === 'route') back();
}
/** Choix manuel du point visé (précédent / suivant). */
function setLeg(i) {
  if (!rnav) return;
  i = Math.max(0, Math.min(rnav.pts.length - 1, i));
  const f = freshFix(30000);
  rnav.from = i ? { lat: rnav.pts[i - 1].lat, lon: rnav.pts[i - 1].lon } : f ? posPt(f) : null;
  rnav.i = i; saveRnav(); navAlarm.xteSince = null;
  routeTick(); requestRender();
}

/** Tronçon en cours : distance et relèvement du point, écart de route, VMG. */
function legInfo() {
  if (!rnav) return null;
  const p = rnav.pts[rnav.i], to = ptPos(p);
  const from = rnav.from ? ptPos(rnav.from) : rnav.i ? ptPos(rnav.pts[rnav.i - 1]) : null;
  let rest = 0;
  for (let k = rnav.i + 1; k < rnav.pts.length; k++) rest += legDist(rnav.pts[k - 1], rnav.pts[k]);
  const L = { name: p.name, to, from, rest, last: rnav.i === rnav.pts.length - 1 };
  const f = freshFix();
  if (!f) return L;
  L.d = G.distance(f, to); L.b = G.normalizeDegrees(G.initialBearing(f, to)); L.acc = f.accuracy;
  if (from) {
    L.legLen = G.distance(from, to);
    if (L.legLen > 1) { // écart de route sur l'orthodromie (> 0 : bateau à tribord de la route)
      const d13 = G.distance(from, f) / EARTH_R;
      const dt = (G.initialBearing(from, f) - G.initialBearing(from, to)) * RAD;
      const x = Math.asin(Math.sin(d13) * Math.sin(dt));
      L.xte = x * EARTH_R;
      L.along = Math.acos(Math.max(-1, Math.min(1, Math.cos(d13) / Math.cos(x)))) * EARTH_R * Math.sign(Math.cos(dt));
    }
  }
  if (nav.cog != null && nav.sog != null) L.vmg = nav.sog * Math.cos((nav.cog - L.b) * RAD);
  return L;
}

/** À chaque position : passage des points, alarmes, affichage. */
function routeTick() {
  if (rnav) {
    const L = legInfo();
    if (L.d != null) {
      // Arrivé dans le rayon, ou ligne d'arrivée (perpendiculaire au tronçon) franchie.
      const passed = L.legLen > settings.arriveRadius * 2 && L.along != null && L.along >= L.legLen;
      if (L.d <= Math.max(settings.arriveRadius, L.acc) || passed) reachWaypoint();
    }
  }
  checkNavAlarms();
  if (screen === 'chart') renderRouteBar();
  if (screen === 'nav') renderNavRoute();
}
function reachWaypoint() {
  const p = rnav.pts[rnav.i];
  navigator.vibrate?.([200, 100, 200]); sound.beep();
  if (settings.logbookOn) addLogbookEntry('wpt', null, p.name);
  if (rnav.i >= rnav.pts.length - 1) { toast(t('rt.done', { n: rnav.name }), 8000); stopRoute(false); return; }
  rnav.from = { lat: p.lat, lon: p.lon }; rnav.i++; saveRnav();
  navAlarm.xteSince = null;
  toast(t('rt.reached', { n: p.name, next: rnav.pts[rnav.i].name }), 6000);
}

// Alarmes de navigation : écart de route (route active) et approche d'un point ⚠️.
const navAlarm = {
  kind: null, xteSince: null, snooze: {}, timer: null,
  reset() { this.kind = null; this.xteSince = null; this.snooze = {}; stopNavAlarmSound(); renderNavAlarm(); },
};
function checkNavAlarms() {
  const now = Date.now(), f = freshFix();
  let kind = null, text = '';
  if (rnav && settings.xteLimit && f) {
    const L = legInfo();
    if (L.xte != null && Math.abs(L.xte) > settings.xteLimit) {
      navAlarm.xteSince ??= now;
      // 10 s de dépassement avant l'alarme : évite les fausses alertes d'un écart passager.
      if (now - navAlarm.xteSince > 10000 && !(navAlarm.snooze.xte > now)) {
        kind = 'xte'; text = t('na.xte', { d: fmtRange(Math.abs(L.xte)), side: t(L.xte > 0 ? 'rt.steerPort' : 'rt.steerStbd') });
      }
    } else if (L.xte == null || Math.abs(L.xte) < settings.xteLimit * 0.8) navAlarm.xteSince = null;
  } else navAlarm.xteSince = null;
  if (!kind && settings.dangerRadius && f) {
    for (const w of wpts) {
      if (w.cat !== 'danger') continue;
      const d = G.haversineDistance(f, wpPos(w));
      if (d < settings.dangerRadius && !(navAlarm.snooze['w' + w.id] > now)) { kind = 'w' + w.id; text = t('na.danger', { n: w.name, d: fmtRange(d) }); break; }
    }
  }
  navAlarm.kind = kind; navAlarm.text = text;
  if (kind) startNavAlarmSound(); else stopNavAlarmSound();
  renderNavAlarm();
}
function startNavAlarmSound() {
  if (navAlarm.timer) return;
  const ring = () => { sound.beep(); if (settings.vibrate) navigator.vibrate?.([300, 150, 300]); };
  ring(); navAlarm.timer = setInterval(ring, 4000);
}
function stopNavAlarmSound() { clearInterval(navAlarm.timer); navAlarm.timer = null; }
function renderNavAlarm() {
  $('#nav-alarm').classList.toggle('hidden', !navAlarm.kind);
  if (navAlarm.kind) $('#nav-alarm-text').textContent = navAlarm.text;
}
function ackNavAlarm() {
  if (!navAlarm.kind) return;
  // Sourdine : 2 min pour l'écart de route, 10 min pour un danger déjà signalé.
  navAlarm.snooze[navAlarm.kind] = Date.now() + (navAlarm.kind === 'xte' ? 120000 : 600000);
  checkNavAlarms();
}

/**
 * Écart avec le routage (ms, > 0 : en retard), si la route a des heures prévues.
 * Heure prévue à la position actuelle, interpolée sur le tronçon ; à défaut, ETA au point visé.
 */
function planDelta(L) {
  if (!rnav || !L || L.d == null) return null;
  const sh = rnav.shift ?? 0, p = rnav.pts[rnav.i], prev = rnav.pts[rnav.i - 1];
  if (!p.t) return null;
  if (prev?.t && L.along != null && L.legLen > 1) {
    const u = Math.max(0, Math.min(1, L.along / L.legLen));
    return Date.now() - (prev.t + sh + (p.t - prev.t) * u);
  }
  return L.vmg > 0.2 ? Date.now() + (L.d / L.vmg) * 1000 - (p.t + sh) : null;
}
function fmtPlanDelta(ms) {
  if (ms == null) return null;
  if (Math.abs(ms) < 60000) return t('imp.onTime');
  return t(ms > 0 ? 'imp.late' : 'imp.early', { d: fmtDur(Math.abs(ms) / 1000) });
}

/** Valeur d'un choix de distance : en milles si l'unité est NM, sinon m/km. */
const fmtChoiceDist = (v) => (!v ? t('rt.off') : settings.uDist === 'nm' ? `${+(v / 1852).toFixed(3)}` : fmtRange(v));
const fmtXte = (x) => (x == null ? '—' : Math.abs(x) < 5 ? `0 ${lenU()}` : `${fmtRange(Math.abs(x))} ${x > 0 ? '◀' : '▶'}`);

function renderRouteBar() {
  $('#rt-bar').classList.toggle('hidden', !rnav);
  if (!rnav) return;
  const L = legInfo();
  $('#rt-next').textContent = `${rnav.i + 1}/${rnav.pts.length} · ${L.name}`;
  $('#rt-dtw').textContent = fmtRange(L.d);
  $('#rt-btw').textContent = L.b == null ? '—' : fmtDeg(shownBearing(L.b));
  const xe = $('#rt-xte');
  xe.textContent = fmtXte(L.xte);
  xe.classList.toggle('bad', !!(settings.xteLimit && L.xte != null && Math.abs(L.xte) > settings.xteLimit));
  const legEta = L.vmg > 0.2 ? L.d / L.vmg : null, avg = navAverages().sog;
  const total = (L.d ?? 0) + L.rest, totEta = avg > 0.3 && L.d != null ? total / avg : null;
  $('#rt-eta').textContent = legEta == null ? '—' : fmtTime(Date.now() + legEta * 1000);
  const pd = fmtPlanDelta(planDelta(L));
  $('#rt-sub').textContent = [
    pd ? `⏱ ${pd}` : null,
    L.vmg != null ? `${t('rt.vmg')} ${fmtSpeed(L.vmg)}` : null,
    legEta != null ? `${t('rt.ttg')} ${fmtDur(legEta)}` : null,
    !L.last ? t('rt.end', { d: fmtRange(total), t: totEta ? fmtTime(Date.now() + totEta * 1000) : '—' }) : null,
  ].filter(Boolean).join(' · ');
}
/** Rappel de la route active sur l'onglet Navigation. */
function renderNavRoute() {
  const el = $('#nv-route');
  el.classList.toggle('hidden', !rnav);
  if (!rnav) return;
  const L = legInfo();
  el.innerHTML = `<div class="row between"><b>🧭 ${xml(rnav.name)}</b><button class="small-btn" data-open-chart>🗺️ ${t('tab.chart')}</button></div>
    <div><span class="muted small">${t('rt.next')}</span> <b>${xml(L.name)}</b> <span class="muted small">(${rnav.i + 1}/${rnav.pts.length})</span></div>
    <div class="rt-grid"><div><span>${t('rt.dtw')}</span><b>${fmtRange(L.d)}</b></div><div><span>${t('rt.btw')}</span><b>${L.b == null ? '—' : fmtDeg(shownBearing(L.b))}</b></div>
    <div><span>${t('rt.xte')}</span><b class="${settings.xteLimit && L.xte != null && Math.abs(L.xte) > settings.xteLimit ? 'bad' : ''}">${fmtXte(L.xte)}</b></div>
    <div><span>${t('rt.vmg')}</span><b>${L.vmg != null ? fmtSpeed(L.vmg) : '—'}</b></div></div>
    ${hasPlan(rnav.pts) ? `<div class="small">⏱ ${t('imp.plan')} : <b>${fmtPlanDelta(planDelta(L)) ?? '—'}</b></div>` : ''}`;
}

// ───────────────────────────── Carte de navigation ─────────────────────────────
// Projection Web Mercator (celle des tuiles), nord en haut. Échelle : mètres par pixel CSS.

const chart = { canvas: $('#chart'), follow: true, center: null, mpp: settings.chartMpp, edit: null, ptrs: new Map(), gesture: null };
const MERC_R = 6378137;
const merc = (p) => ({ x: MERC_R * p.longitude * RAD, y: MERC_R * Math.log(Math.tan(Math.PI / 4 + (p.latitude * RAD) / 2)) });
const unmerc = (m) => ({ latitude: (2 * Math.atan(Math.exp(m.y / MERC_R)) - Math.PI / 2) / RAD, longitude: m.x / MERC_R / RAD });

function resizeChart() {
  const c = chart.canvas;
  if (!c.clientWidth) return;
  c.width = Math.round(c.clientWidth * devicePixelRatio); c.height = Math.round(c.clientHeight * devicePixelRatio);
}
function setChartMpp(v) { chart.mpp = Math.min(4000, Math.max(0.3, v)); requestRender(); }
function saveChartZoom() { settings.chartMpp = chart.mpp; saveSettings(); }
function updateChartCenter() {
  const f = freshFix(120000);
  if (chart.follow && f) { chart.center = { latitude: f.latitude, longitude: f.longitude }; return; }
  if (chart.center) return;
  const last = track[track.length - 1] ?? (wpts.length ? [wpts[wpts.length - 1].lat, wpts[wpts.length - 1].lon] : null);
  if (last) chart.center = { latitude: last[0], longitude: last[1] };
  else { chart.center = { latitude: 46.5, longitude: -2.5 }; chart.mpp = Math.max(chart.mpp, 800); } // golfe de Gascogne
}
function chartProj() {
  const c = chart.canvas, W = c.width, H = c.height, dpr = devicePixelRatio, center = chart.center;
  const mc = merc(center), scale = dpr / chart.mpp, k = scale * Math.cos(center.latitude * RAD);
  return { W, H, dpr, scale, center,
    xy: (p) => { const m = merc(p); return [W / 2 + (m.x - mc.x) * k, H / 2 - (m.y - mc.y) * k]; },
    ll: (X, Y) => unmerc({ x: mc.x + (X - W / 2) / k, y: mc.y - (Y - H / 2) / k }) };
}
/** Cadre la carte sur une liste de points. */
function fitChart(points) {
  if (!points.length) return;
  const ms = points.map(merc), xs = ms.map((m) => m.x), ys = ms.map((m) => m.y);
  const c = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  chart.center = unmerc(c); chart.follow = false;
  const cosl = Math.cos(chart.center.latitude * RAD), w = chart.canvas.clientWidth || 340, h = chart.canvas.clientHeight || 400;
  const span = Math.max((Math.max(...xs) - Math.min(...xs)) / (w * 0.8), (Math.max(...ys) - Math.min(...ys)) / (h * 0.8));
  setChartMpp(Math.max(2, span * cosl));
  renderFollowBtn();
}
function renderFollowBtn() { $('#ch-follow').classList.toggle('on', chart.follow); }

function drawChart() {
  if (screen !== 'chart') return;
  const c = chart.canvas;
  if (c.width !== Math.round(c.clientWidth * devicePixelRatio) || c.height !== Math.round(c.clientHeight * devicePixelRatio)) resizeChart();
  if (!c.width) return;
  updateChartCenter();
  const P = chartProj(), { W, H, dpr } = P, ctx = c.getContext('2d');
  const css = getComputedStyle(document.body), col = (v) => css.getPropertyValue(v).trim();
  const night = document.body.classList.contains('night');
  ctx.clearRect(0, 0, W, H);
  const attribution = drawMap(ctx, P.center, P.scale, W, night, H, 0.1);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const line = (pts, color, width, dash) => {
    if (pts.length < 2) return;
    ctx.strokeStyle = color; ctx.lineWidth = width * dpr; ctx.setLineDash(dash ? dash.map((d) => d * dpr) : []);
    ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); ctx.setLineDash([]);
  };
  const label = (text, x, y, align = 'left', color = '#fff') => {
    ctx.font = `600 ${12 * dpr}px -apple-system, sans-serif`; ctx.textAlign = align; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3.5 * dpr; ctx.strokeStyle = night ? '#000' : 'rgba(7,18,32,.85)'; ctx.strokeText(text, x, y);
    ctx.fillStyle = night ? col('--text') : color; ctx.fillText(text, x, y);
  };
  const dot = (x, y, n, color, big) => {
    const r = (big ? 11 : 9) * dpr;
    ctx.fillStyle = color; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * dpr;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#000'; ctx.font = `800 ${(big ? 12 : 11) * dpr}px -apple-system, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(n), x, y + 0.5 * dpr);
  };

  // Trace
  if (track.length) {
    const pts = track.map((p) => P.xy({ latitude: p[0], longitude: p[1] }));
    const f = freshFix(); if (f) pts.push(P.xy(f));
    line(pts, night ? 'rgba(255,90,60,.75)' : 'rgba(0,170,255,.9)', 2.5);
  }
  // Zones de danger
  if (settings.dangerRadius) for (const w of wpts) {
    if (w.cat !== 'danger') continue;
    const [x, y] = P.xy(wpPos(w));
    ctx.fillStyle = 'rgba(224,34,27,.16)'; ctx.strokeStyle = 'rgba(224,34,27,.8)'; ctx.lineWidth = 1.5 * dpr; ctx.setLineDash([5 * dpr, 4 * dpr]);
    ctx.beginPath(); ctx.arc(x, y, Math.max(settings.dangerRadius * P.scale, 4 * dpr), 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
  }
  // Route active
  if (rnav) {
    const pts = rnav.pts.map((p) => P.xy(ptPos(p)));
    const from = rnav.from ? P.xy(ptPos(rnav.from)) : rnav.i ? pts[rnav.i - 1] : null;
    line(pts.slice(0, rnav.i), 'rgba(150,160,175,.8)', 2, [6, 6]); // tronçons faits
    line(pts.slice(rnav.i), col('--primary'), 3, [10, 7]); // à venir
    if (from) {
      const corridor = (2 * settings.xteLimit * P.scale) / dpr;
      if (settings.xteLimit && corridor > 8) { ctx.globalAlpha = 0.18; line([from, pts[rnav.i]], col('--accent'), corridor); ctx.globalAlpha = 1; }
      line([from, pts[rnav.i]], col('--accent'), 4);
    }
    rnav.pts.forEach((p, k) => {
      const [x, y] = pts[k];
      dot(x, y, k + 1, k === rnav.i ? col('--accent') : k < rnav.i ? '#9aa5b4' : '#fff', k === rnav.i);
      label(p.name, x + 14 * dpr, y - 12 * dpr);
    });
  }
  // Route en cours de tracé
  if (chart.edit) {
    const pts = chart.edit.pts.map((p) => P.xy(ptPos(p)));
    line(pts, col('--accent'), 3, [10, 6]);
    pts.forEach(([x, y], k) => dot(x, y, k + 1, col('--accent'), false));
  }
  // Points GPS (nom affiché s'il n'y en a pas trop à l'écran)
  const vis = wpts.map((w) => ({ w, xy: P.xy(wpPos(w)) })).filter(({ xy: [x, y] }) => x > -30 && y > -30 && x < W + 30 && y < H + 30);
  for (const { w, xy: [x, y] } of vis) {
    ctx.font = `${20 * dpr}px -apple-system, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(WP_ICON[w.cat] ?? '📍', x, y);
  }
  if (vis.length <= 25) for (const { w, xy: [x, y] } of vis) label(w.name, x + 14 * dpr, y);
  // Bateau : précision, vecteur route fond (position dans 6 min), coque orientée
  const f = freshFix(60000);
  if (f) {
    const [bx, by] = P.xy(f);
    ctx.fillStyle = night ? 'rgba(255,60,40,.15)' : 'rgba(47,128,237,.2)';
    ctx.beginPath(); ctx.arc(bx, by, Math.max(4 * dpr, f.accuracy * P.scale), 0, 2 * Math.PI); ctx.fill();
    if (nav.cog != null && nav.sog > 0.3) {
      const L = Math.max(30 * dpr, nav.sog * 360 * P.scale), h = nav.cog * RAD;
      line([[bx, by], [bx + L * Math.sin(h), by - L * Math.cos(h)]], night ? col('--text') : '#fff', 2, [6, 4]);
    }
    drawBoatIcon(ctx, bx, by, compass.fresh ? trueHeading() : nav.cog, col, night);
  }
  // Échelle, nord, vitesse, attribution
  const tag = (text, x, y, align) => {
    ctx.font = `600 ${11 * dpr}px -apple-system, sans-serif`; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
    const w = ctx.measureText(text).width, p = 4 * dpr, x0 = align === 'right' ? x - w - p : x - p;
    ctx.fillStyle = night ? 'rgba(0,0,0,.75)' : 'rgba(7,18,32,.75)'; ctx.fillRect(x0, y - 13 * dpr, w + 2 * p, 17 * dpr);
    ctx.fillStyle = night ? col('--text') : '#fff'; ctx.fillText(text, x, y);
  };
  const want = 90 * chart.mpp; // ~90 px
  let barM, barTxt;
  if (want < 800) { const u = niceStep(want * lenK() * 3); barM = u / lenK(); barTxt = `${+u.toPrecision(3)} ${lenU()}`; }
  else { const u = niceStep(distV(want) * 3); barM = u * (settings.uDist === 'km' ? 1000 : 1852); barTxt = `${+u.toPrecision(3)} ${distU()}`; }
  const bl = barM * P.scale, by0 = H - 10 * dpr, bx0 = 10 * dpr;
  ctx.strokeStyle = night ? col('--text') : '#fff'; ctx.lineWidth = 2.5 * dpr; ctx.lineCap = 'butt';
  ctx.beginPath(); ctx.moveTo(bx0, by0 - 6 * dpr); ctx.lineTo(bx0, by0); ctx.lineTo(bx0 + bl, by0); ctx.lineTo(bx0 + bl, by0 - 6 * dpr); ctx.stroke();
  tag(barTxt, bx0 + 4 * dpr, by0 - 9 * dpr, 'left');
  tag(`${t('card8').split(',')[0]} ▲`, W - 8 * dpr, 20 * dpr, 'right');
  const fresh = freshFix();
  if (fresh) tag(`${fmtSpeed(nav.sog)} · ${fmtDeg(nav.cog != null ? shownBearing(nav.cog) : null)}`, W - 8 * dpr, 40 * dpr, 'right');
  if (attribution) tag(attribution, W - 8 * dpr, H - 8 * dpr, 'right');
}

function chartTap(e) {
  const r = chart.canvas.getBoundingClientRect(), P = chartProj();
  const X = (e.clientX - r.left) * P.dpr, Y = (e.clientY - r.top) * P.dpr;
  let hit = null, best = 26 * P.dpr; // point GPS le plus proche du doigt
  for (const w of wpts) { const [x, y] = P.xy(wpPos(w)); const d = Math.hypot(x - X, y - Y); if (d < best) { best = d; hit = w; } }
  if (chart.edit) {
    const p = hit ? { lat: hit.lat, lon: hit.lon, name: hit.name } : { ...posPt(P.ll(X, Y)), name: `${t('rt.pt')}${chart.edit.pts.length + 1}` };
    chart.edit.pts.push(p); navigator.vibrate?.(25);
    renderRouteEdit(); requestRender();
    return;
  }
  if (hit) {
    const rr = rangeTo(wpPos(hit));
    toast(`${WP_ICON[hit.cat] ?? '📍'} ${hit.name}${rr ? ` · ${fmtRange(rr.d)} · ${fmtDeg(shownBearing(rr.b))}` : ''}`, 3000);
  }
}

function bindChart() {
  const c = chart.canvas;
  c.addEventListener('pointerdown', (e) => {
    c.setPointerCapture(e.pointerId);
    chart.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!chart.center) return;
    if (chart.ptrs.size === 1) {
      chart.gesture = { kind: 'pan', x: e.clientX, y: e.clientY, mc: merc(chart.center), mpc: chart.mpp / Math.cos(chart.center.latitude * RAD), moved: false };
    } else if (chart.ptrs.size === 2) {
      const [a, b] = [...chart.ptrs.values()];
      chart.gesture = { kind: 'pinch', d: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), mpp: chart.mpp };
    }
  });
  c.addEventListener('pointermove', (e) => {
    if (!chart.ptrs.has(e.pointerId)) return;
    chart.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = chart.gesture;
    if (!g) return;
    if (g.kind === 'pinch' && chart.ptrs.size === 2) {
      const [a, b] = [...chart.ptrs.values()];
      setChartMpp((g.mpp * g.d) / Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)));
    } else if (g.kind === 'pan') {
      const dx = e.clientX - g.x, dy = e.clientY - g.y;
      if (!g.moved && Math.hypot(dx, dy) < 8) return;
      if (!g.moved) { g.moved = true; chart.follow = false; renderFollowBtn(); }
      chart.center = unmerc({ x: g.mc.x - dx * g.mpc, y: g.mc.y + dy * g.mpc });
      requestRender();
    }
  });
  const end = (e) => {
    const g = chart.gesture;
    chart.ptrs.delete(e.pointerId);
    if (g?.kind === 'pan' && !g.moved && e.type === 'pointerup') chartTap(e);
    if (g?.kind === 'pinch') saveChartZoom();
    chart.gesture = null; // après un pincement, il faut reposer le doigt pour déplacer la carte
  };
  for (const ev of ['pointerup', 'pointercancel']) c.addEventListener(ev, end);
  c.addEventListener('wheel', (e) => { e.preventDefault(); setChartMpp(chart.mpp * (e.deltaY > 0 ? 1.25 : 0.8)); saveChartZoom(); }, { passive: false });
  $('#ch-zin').addEventListener('click', () => { setChartMpp(chart.mpp / 2); saveChartZoom(); });
  $('#ch-zout').addEventListener('click', () => { setChartMpp(chart.mpp * 2); saveChartZoom(); });
  $('#ch-layer').addEventListener('click', () => {
    settings.mapLayer = MAP_CYCLE[(MAP_CYCLE.indexOf(settings.mapLayer) + 1) % MAP_CYCLE.length]; saveSettings();
    toast(settings.mapLayer === 'none' ? t('map.hidden') : t('map.now', { n: t(settings.mapLayer === 'sat' ? 'map.satellite' : 'map.plan') }), 1500);
    requestRender();
  });
  $('#ch-follow').addEventListener('click', () => {
    chart.follow = true; renderFollowBtn();
    if (!freshFix(120000)) toast(t('noFix2'));
    requestRender();
  });

  // Routes
  $('#rt-new').addEventListener('click', () => openRouteEditor({ id: null, name: `${t('rt.route')} ${routes.length + 1}`, pts: [] }));
  $('#rt-import').addEventListener('click', () => $('#rt-file').click());
  $('#rt-file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importRoutes(f); });
  $('#rt-list').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-rt]');
    if (!b) return;
    const r = routes.find((x) => x.id === +b.dataset.id);
    if (!r) return;
    const act = b.dataset.rt;
    if (act === 'go' || act === 'rev') {
      if (rnav && !confirm(t('rt.replaceConfirm'))) return;
      startRoute(r, act === 'rev');
    }
    if (act === 'edit') openRouteEditor({ id: r.id, name: r.name, pts: r.pts.map((p) => ({ ...p })) });
    if (act === 'del' && confirm(t('rt.delConfirm'))) { routes.splice(routes.indexOf(r), 1); saveRoutes(); renderRouteList(); }
  });
  $('#rt-edit-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rt-rm]');
    if (!b || !chart.edit) return;
    chart.edit.pts.splice(+b.dataset.rtRm, 1); renderRouteEdit(); requestRender();
  });
  $('#rt-name').addEventListener('input', (e) => { if (chart.edit) chart.edit.name = e.target.value; });
  $('#rt-undo').addEventListener('click', () => { chart.edit?.pts.pop(); renderRouteEdit(); requestRender(); });
  $('#rt-here').addEventListener('click', () => {
    const p = bestRecentPosition() || freshFix(30000);
    if (!p) return toast(t('noFix2'));
    chart.edit.pts.push({ ...posPt(p), name: `${t('rt.pt')}${chart.edit.pts.length + 1}` }); renderRouteEdit(); requestRender();
  });
  $('#rt-gpx').addEventListener('click', () => (chart.edit.pts.length ? exportRouteGPX(chart.edit) : toast(t('rt.needPts'))));
  $('#rt-cancel').addEventListener('click', () => {
    if (chart.edit.pts.length && !confirm(t('rt.cancelConfirm'))) return;
    chart.edit = null; renderChartPanel(); requestRender();
  });
  $('#rt-save').addEventListener('click', saveRouteEdit);
  // Route active
  $('#rt-prev').addEventListener('click', () => setLeg(rnav.i - 1));
  $('#rt-skip').addEventListener('click', () => setLeg(rnav.i + 1));
  $('#rt-guide').addEventListener('click', () => { startCompass(true); openGuide('route'); });
  $('#rt-stop').addEventListener('click', () => stopRoute(true));
  $('#nv-route').addEventListener('click', (e) => { if (e.target.closest('[data-open-chart]')) { navStack.length = 0; go('chart', false); } });
  $('#nav-alarm-ok').addEventListener('click', ackNavAlarm);
  // Trace
  $('#trk-gpx').addEventListener('click', () => (track.length > 1 ? exportTrackGPX() : toast(t('rt.trackEmpty'))));
  $('#trk-clear').addEventListener('click', () => {
    if (!track.length || !confirm(t('rt.trackConfirm'))) return;
    track.length = 0; saveTrack(); renderChartPanel(); requestRender();
  });
}

function openRouteEditor(e) {
  chart.edit = e;
  $('#rt-name').value = e.name;
  if (e.pts.length) fitChart(e.pts.map(ptPos));
  renderChartPanel(); requestRender();
  window.scrollTo(0, 0);
}
function saveRouteEdit() {
  const e = chart.edit;
  if (!e.pts.length) return toast(t('rt.needPts'));
  e.name = $('#rt-name').value.trim().slice(0, 40) || e.name;
  const r = routes.find((x) => x.id === e.id);
  if (r) { r.name = e.name; r.pts = e.pts; } else routes.push({ id: Date.now(), name: e.name, pts: e.pts });
  saveRoutes();
  chart.edit = null; renderChartPanel(); requestRender();
  toast(t('rt.saved'), 1500);
}
function exportRouteGPX(r) {
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Vigie" xmlns="http://www.topografix.com/GPX/1/1">
  <rte><name>${xml(r.name)}</name>
${r.pts.map((p) => `    <rtept lat="${p.lat}" lon="${p.lon}">${p.t ? `<time>${new Date(p.t).toISOString()}</time>` : ''}<name>${xml(p.name)}</name></rtept>`).join('\n')}
  </rte>
</gpx>`;
  shareFile(`${(r.name || 'route').replace(/[\\/:*?"<>|]+/g, '_')}.gpx`, gpx, 'application/gpx+xml');
}

/** Import d'un fichier de route (GPX, KML/KMZ, RTZ) : chaque route devient une route de l'app. */
async function importRoutes(file) {
  let found;
  try { found = await readRouteFile(file); } catch { found = []; }
  if (!found.length) return toast(t('imp.none'), 5000);
  const base = file.name.replace(/\.[^.]+$/, '');
  const added = [];
  for (const [k, r] of found.entries()) {
    let pts = r.pts;
    if (pts.length > 30) {
      const s = simplifyRoute(pts);
      if (s.length < pts.length && confirm(t('imp.simplifyQ', { n: r.name || base, a: pts.length, b: s.length }))) pts = s;
    }
    pts = pts.map((p, i) => ({ ...p, name: p.name?.slice(0, 40) || `${t('rt.pt')}${i + 1}` }));
    const name = (r.name || (found.length > 1 ? `${base} ${k + 1}` : base)).slice(0, 40);
    const route = { id: Date.now() + k, name, pts };
    routes.push(route); added.push(route);
  }
  saveRoutes();
  fitChart(added.flatMap((r) => r.pts.map(ptPos)));
  renderChartPanel(); requestRender();
  toast(added.length === 1 ? t('imp.done1', { n: added[0].name, p: added[0].pts.length }) : t('imp.doneN', { n: added.length }), 5000);
}
/** Fichier partagé depuis une autre app (Android, app installée) : déposé en cache par le service worker. */
async function takeSharedFile() {
  if (!new URLSearchParams(location.search).has('share')) return;
  history.replaceState(null, '', location.pathname);
  try {
    const c = await caches.open('vigie-share');
    const r = await c.match('./shared-file');
    if (!r) return;
    await c.delete('./shared-file');
    const file = new File([await r.blob()], decodeURIComponent(r.headers.get('x-name') || 'route.gpx'));
    navStack.length = 0; go('chart', false);
    await importRoutes(file);
  } catch { toast(t('imp.none'), 5000); }
}

function renderRouteEdit() {
  const e = chart.edit;
  if (!e) return;
  $('#rt-edit-total').textContent = e.pts.length ? `${t('rt.pts', { n: e.pts.length })} · ${fmtRange(routeLength(e.pts))}` : '';
  $('#rt-edit-list').innerHTML = e.pts.length ? e.pts.map((p, k) => {
    const prev = e.pts[k - 1];
    const leg = (prev ? `${fmtRange(legDist(prev, p))} · ${fmtDeg(shownBearing(legBearing(prev, p)))}` : t('rt.first')) + (p.t ? ` · ⏱ ${fmtDate(p.t)}` : '');
    return `<li><span class="n">${k + 1}</span><span><b>${xml(p.name)}</b><br><span class="muted small">${leg}</span></span><button data-rt-rm="${k}" aria-label="✕">✕</button></li>`;
  }).join('') : `<li class="muted small">${t('rt.empty')}</li>`;
}
function renderRouteList() {
  $('#rt-list').innerHTML = routes.length ? routes.map((r) => `<div class="wp-item">
      <span class="ic" aria-hidden="true">🧭</span><span class="nm">${xml(r.name)}${rnav?.id === r.id ? ' ▶' : ''}</span>
      <span class="go">
        <button class="primary" data-rt="go" data-id="${r.id}" aria-label="${t('rt.go')}">▶</button>
        <button data-rt="rev" data-id="${r.id}" aria-label="${t('rt.reverse')}">⇄</button>
        <button data-rt="edit" data-id="${r.id}" aria-label="${t('rt.edit')}">✏️</button>
        <button data-rt="del" data-id="${r.id}" aria-label="🗑">🗑</button>
      </span>
      <span class="small muted">${t('rt.pts', { n: r.pts.length })} · ${fmtRange(routeLength(r.pts))}${hasPlan(r.pts) ? ` · ⏱ ${t('imp.plan')} ${fmtDate(r.pts.find((p) => p.t).t)}` : ''}</span>
    </div>`).join('') : `<p class="muted small" style="margin:0">${t('rt.none')}</p>`;
}
function renderChartPanel() {
  const editing = !!chart.edit;
  $('#rt-edit').classList.toggle('hidden', !editing);
  $('#rt-card').classList.toggle('hidden', editing);
  if (editing) renderRouteEdit(); else renderRouteList();
  renderRouteBar(); renderFollowBtn(); renderChoices();
  $$('#rt-alarms button[data-dist]').forEach((b) => { b.textContent = fmtChoiceDist(+b.dataset.v); });
  $$('#rt-alarms .dist-u').forEach((el) => { el.textContent = settings.uDist === 'nm' ? `(${t('u.nm')})` : ''; });
  $('#trk-info').textContent = track.length > 1 ? `${track.length} pts · ${fmtDate(track[0][2])}` : '';
}

// ───────────────────────────── Navigation ─────────────────────────────

let screen = 'home';
const navStack = [];
function go(name, push = true) {
  if (push && screen !== name) navStack.push(screen);
  screen = name;
  for (const s of ['home', 'drop', 'watch', 'nav', 'chart', 'memo', 'memo-page', 'logbook', 'log', 'settings', 'wpts', 'guide']) $(`#screen-${s}`).classList.toggle('hidden', s !== name);
  document.body.classList.toggle('on-guide', name === 'guide');
  if (name === 'logbook') renderLogbookList();
  if (name === 'wpts') renderWpList();
  if (name === 'guide') renderGuide();
  // Barre d'onglets sur les écrans principaux
  const tab = { home: 'anchor', watch: 'anchor', nav: 'nav', chart: 'chart', memo: 'memo', 'memo-page': 'memo' }[name];
  document.body.classList.toggle('has-tabbar', !!tab);
  for (const b of $$('#tabbar button')) b.classList.toggle('on', b.dataset.tab === tab);
  // Écran allumé en navigation ; hors surveillance, on le libère en quittant l'onglet.
  updateWakeLock();
  if (name === 'home') renderCompass();
  if (name === 'nav') renderNav();
  if (name === 'chart') { resizeChart(); renderChartPanel(); drawChart(); }
  if (name === 'log') renderLog();
  if (name === 'settings') renderSettings();
  if (name === 'drop') { resizeRadar(radarDrop); renderDrop(); }
  if (name === 'watch') { resizeRadar(radarWatch); renderWatch(); }
  window.scrollTo(0, 0);
}
function back() { const prev = navStack.pop() ?? (watch.active ? 'watch' : 'home'); go(watch.active && prev === 'home' ? 'watch' : prev, false); }

// ───────────────────────────── Steppers ─────────────────────────────

function decimals(step) { return String(step).includes('.') ? String(step).split('.')[1].length : 0; }
// Pas en pieds correspondant à un pas en mètres.
const FT_STEP = { 0.1: 0.5, 0.5: 1, 1: 2, 5: 10 };
function buildStepper(el, get, set) {
  const mStep = +el.dataset.step, mMin = +el.dataset.min, mMax = +el.dataset.max;
  el.innerHTML = `<button type="button" aria-label="${t('minus')}">−</button><output></output><button type="button" aria-label="${t('plus')}">+</button>`;
  const out = el.querySelector('output');
  // Longueurs : la valeur reste stockée en mètres, l'affichage et le pas suivent l'unité choisie.
  const conv = () => {
    const ft = el.dataset.unit === 'm' && settings.uLen === 'ft';
    return ft ? { k: FT, step: FT_STEP[mStep] ?? Math.round(mStep * FT), unit: 'ft' } : { k: 1, step: mStep, unit: el.dataset.unit };
  };
  const show = () => {
    const { k, step, unit } = conv();
    out.textContent = `${(+get() * k).toFixed(decimals(step))}${unit ? (unit === '°' ? '' : ' ') + unit : ''}`;
  };
  const change = (dir) => {
    const { k, step } = conv(), d = decimals(step);
    const v = Math.round((+get() * k + dir * step) / step) * step;
    const shown = Math.min(mMax * k, Math.max(mMin * k, +v.toFixed(d)));
    set(k === 1 ? shown : +(shown / k).toFixed(4)); show();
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
function drawTileLayer(ctx, layer, center, scale, W, H = W) {
  const dpr = devicePixelRatio, lat = center.latitude, cosl = Math.cos((lat * Math.PI) / 180);
  // Zoom tel qu'un pixel de tuile ≈ un pixel CSS.
  let z = Math.round(Math.log2((156543.03392 * cosl * scale) / dpr));
  z = Math.max(2, Math.min(layer.max, z));
  const n = 2 ** z, k = (scale * 156543.03392 * cosl) / n; // px canvas par px de tuile
  const wx = ((center.longitude + 180) / 360) * n * 256;
  const sl = Math.sin((lat * Math.PI) / 180);
  const wy = (0.5 - Math.log((1 + sl) / (1 - sl)) / (4 * Math.PI)) * n * 256;
  const halfX = W / 2 / k, halfY = H / 2 / k;
  const x0 = Math.floor((wx - halfX) / 256), x1 = Math.floor((wx + halfX) / 256);
  const y0 = Math.max(0, Math.floor((wy - halfY) / 256)), y1 = Math.min(n - 1, Math.floor((wy + halfY) / 256));
  const size = 256 * k + 0.5; // +0.5 : évite les fines lignes entre tuiles
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const x = ((tx % n) + n) % n;
      const dx = W / 2 + (tx * 256 - wx) * k, dy = H / 2 + (ty * 256 - wy) * k;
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
function drawMap(ctx, center, scale, W, night, H = W, veil = 0.35) {
  const base = MAP_LAYERS[settings.mapLayer];
  if (!base && !settings.seamarks) return null;
  ctx.save();
  if (base) drawTileLayer(ctx, base, center, scale, W, H);
  if (base) {
    if (night) { // carte en rouge sombre : préserve la vision nocturne
      ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = '#ff2000'; ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, 0, W, H);
    } else {
      ctx.fillStyle = `rgba(7,18,32,${settings.mapLayer === 'sat' ? veil * 0.43 : veil})`; ctx.fillRect(0, 0, W, H);
    }
  }
  if (settings.seamarks) drawTileLayer(ctx, SEAMARKS, center, scale, W, H);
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

/** Bateau vu de dessus, pointé vers `heading` (degrés vrais) ; simple rond si le cap est inconnu. */
function drawBoatIcon(ctx, x, y, heading, col, night) {
  const dpr = devicePixelRatio;
  ctx.fillStyle = night ? col('--text') : '#fff'; ctx.strokeStyle = col('--primary'); ctx.lineWidth = 3 * dpr;
  if (heading == null) { ctx.beginPath(); ctx.arc(x, y, 7 * dpr, 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); return; }
  ctx.save(); ctx.translate(x, y); ctx.rotate((heading * Math.PI) / 180);
  ctx.beginPath();
  if (settings.boatType === 'motor') { // coque de vedette : étrave pointue, tableau arrière droit
    ctx.moveTo(0, -14 * dpr); ctx.quadraticCurveTo(7 * dpr, -6 * dpr, 7 * dpr, 2 * dpr); ctx.lineTo(7 * dpr, 10 * dpr);
    ctx.lineTo(-7 * dpr, 10 * dpr); ctx.lineTo(-7 * dpr, 2 * dpr); ctx.quadraticCurveTo(-7 * dpr, -6 * dpr, 0, -14 * dpr);
  } else { ctx.moveTo(0, -13 * dpr); ctx.lineTo(8 * dpr, 9 * dpr); ctx.lineTo(0, 5 * dpr); ctx.lineTo(-8 * dpr, 9 * dpr); }
  ctx.closePath();
  ctx.lineJoin = 'round'; ctx.stroke(); ctx.fill(); ctx.restore();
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

  // Grille (pas « rond » dans l'unité choisie)
  const stepU = niceStep(range * lenK()), step = stepU / lenK();
  ctx.strokeStyle = night ? 'rgba(255,60,40,.18)' : attribution ? 'rgba(220,235,250,.22)' : 'rgba(150,180,210,.15)';
  ctx.lineWidth = dpr;
  for (let d = step; d <= range * 1.5; d += step) {
    ctx.beginPath(); ctx.arc(X(aOff.east), Y(aOff.north), d * r.scale, 0, 2 * Math.PI); ctx.stroke();
  }
  tag(t('grid', { s: `${+stepU.toPrecision(6)} ${lenU()}` }), 8 * dpr, W - 8 * dpr);
  tag(`${t('card8').split(',')[0]} ▲`, W - 8 * dpr, 20 * dpr, 'right');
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
    // bateau orienté selon la boussole (cap vrai : la carte est au nord vrai)
    drawBoatIcon(ctx, bx, by, compass.fresh ? trueHeading() : null, col, night);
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
    ? G.bowPosition(draft.devicePos, toTrue(draft.heading), settings.bowForward)
    : { ...draft.devicePos };
}

function startDrop() {
  const p = bestRecentPosition();
  if (!p) { toast(t(gps.error ?? 'noFix')); return; }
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
  $('#bow-note').textContent = t('drop.bowOff', { d: fmtM(settings.bowForward) });
  $('#drop-pos').textContent = fmtCoord(draft.anchor) + (draft.manualAnchor ? t('drop.moved') : '');
  for (const b of $$('#radius-mode button')) b.classList.toggle('on', b.dataset.mode === settings.radiusMode);
  $('#computed-fields').classList.toggle('hidden', settings.radiusMode !== 'computed');
  $('#manual-fields').classList.toggle('hidden', settings.radiusMode !== 'manual');
  const { radius, result } = draftRadius();
  $('#drop-radius').textContent = fmtM(radius);
  // Données du bateau : eau sous la quille et cercle balayé par la poupe (pour les voisins)
  const bd = [];
  if (boat.draft > 0 && settings.depth > 0) {
    const c = settings.depth - boat.draft;
    bd.push(`${c < 0.5 ? '⚠️ ' : ''}${t('bt.keel', { d: fmtM(boat.draft), c: fmtM(c) })}`);
  }
  if (result && boat.loa > 0) bd.push(t('bt.sweep', { r: fmtM(result.horizontalReach + boat.loa) }));
  $('#boat-detail').textContent = bd.join(' · ');
  if (result) {
    $('#radius-detail').textContent = t('r.detail', { v: fmtM(result.verticalHeight), h: fmtM(result.horizontalReach) }) +
      (Number.isFinite(result.scopeRatio) ? t('r.scope', { s: result.scopeRatio.toFixed(1) }) : '');
    $('#radius-warnings').innerHTML = result.warnings.map((w) => `<li>${t('w.' + w.kind, {
      v: w.value != null ? fmtM(w.value) : '', s: w.value != null ? w.value.toFixed(1) : '' })}</li>`).join('');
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

const reasonTitle = (r) => t('rs.' + r.kind);
const reasonDetail = (r) => (r.kind === 'dragging' ? t('rd.dragging', { d: fmtM(r.distance), r: fmtM(r.radius) })
  : r.kind === 'poorAccuracy' ? t('rd.poorAccuracy', { a: fmtAcc(r.accuracy).slice(1), t: fmtDur(r.duration) })
  : r.kind === 'signalLost' ? t('rd.signalLost', { t: fmtDur(r.duration) }) : '');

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
  addEvent(t('ev.dropped', { r: fmtM(radius), c: fmtM(settings.rodeLength) }));
  persistActive(true);
  navStack.length = 0;
  go('watch', false);
  startWatchLoop();
  if (gps.last) watchIngest(gps.last);
}

function startWatchLoop() {
  clearInterval(watch.tickTimer);
  watch.tickTimer = setInterval(() => { if (watch.active) handleAssessment(watch.evaluator.tick(Date.now())); }, 1000);
  updateWakeLock();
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
      case 'enteredWarning': addEvent(t('ev.warn'), 'warning'); break;
      case 'leftWarning': addEvent(t('ev.back')); break;
      case 'alarmTriggered': s.alarmCount += 1; addEvent(t('ev.alarm', { t: reasonTitle(e.reason), d: reasonDetail(e.reason) }), 'alarm'); persistActive(true); break;
      case 'alarmSnoozed': addEvent(t('ev.snoozed')); break;
      case 'alarmResumed': addEvent(t('ev.resumed', { t: reasonTitle(e.reason) }), 'alarm'); break;
      case 'alarmCleared': addEvent(t('ev.cleared')); break;
      case 'fixRecovered': addEvent(t('ev.fix')); break;
    }
  }
  if (a.shouldSoundAlarm) { sound.startAlarm(); startVibration(); }
  else { sound.stopAlarm(); stopVibration(); }
  if (a.shouldSoundWarning) { sound.beep(); if (settings.vibrate) navigator.vibrate?.([200, 100, 200]); }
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
  addEvent(t('ev.restored'), 'warning');
  return true;
}

function acknowledge() {
  handleAssessment(watch.evaluator.acknowledge(Date.now(), settings.snoozeSeconds));
}

function raiseAnchor() {
  if (!confirm(t('raise.confirm'))) return;
  const s = watch.session;
  s.raisedAt = Date.now();
  addEvent(t('ev.raised'));
  // Journal : trace allégée pour tenir dans le stockage local.
  const log = store.get('aw.log', []);
  const step = Math.ceil(s.track.length / 2000) || 1;
  log.unshift({ ...s, track: s.track.filter((_, i) => i % step === 0 || i === s.track.length - 1) });
  while (log.length > 30) log.pop();
  store.set('aw.log', log);
  store.del('aw.active');
  watch.active = false; watch.session = null; watch.evaluator = null; watch.assessment = null;
  clearInterval(watch.tickTimer);
  sound.stopAlarm(); stopVibration(); sound.stopKeepAlive();
  renderAlarm();
  navStack.length = 0;
  go('home', false);
  toast(t('raise.done'));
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
  let text = t('ws.waiting'), cls = '';
  if (a?.latchedReason) { text = a.snoozedUntil ? `🔕 ${reasonTitle(a.latchedReason)} ${t('ws.snoozed')}` : `🚨 ${reasonTitle(a.latchedReason)}`; cls = 'alarm'; }
  else if (a?.zone === 'inside') { text = t('ws.inside'); cls = 'inside'; }
  else if (a?.zone === 'warning') { text = t('ws.warning'); cls = 'warning'; }
  else if (a?.zone === 'outside') { text = t('ws.outside'); cls = 'outside'; }
  if (watch.editing) { text = t('ws.editing'); cls = ''; }
  banner.textContent = text; banner.className = `status-banner ${cls}`;

  $('#st-distance').textContent = fmtM(a?.distance);
  $('#st-radius').textContent = fmtM(s.radius);
  $('#st-accuracy').textContent = a?.lastAccuracy != null ? fmtAcc(a.lastAccuracy) : '—';
  $('#st-age').textContent = a?.lastGoodFixDate ? t('ago', { d: fmtDur((now - a.lastGoodFixDate) / 1000) }) : '—';
  $('#st-max').textContent = fmtM(s.maxDistance);
  const v = watch.drift.radialSpeed, eta = watch.drift.timeToCross(s.radius);
  $('#st-drift').textContent = v == null ? '—' : Math.abs(v) < 0.005 ? t('drift.stable')
    : `${v > 0 ? '↗' : '↙'} ${(Math.abs(v) * 60 * lenK()).toFixed(1)} ${lenU()}/min${eta != null && eta < 1800 ? ` · ${t('drift.limit', { d: fmtDur(eta) })}` : ''}`;
  const L = gps.last;
  $('#st-sog').textContent = L?.speed != null ? `${fmtSpeed(L.speed)}${L.course != null && L.speed > 0.3 ? ` · ${Math.round(L.course)}°` : ''}` : '—';
  $('#st-elapsed').textContent = fmtDur((now - s.droppedAt) / 1000);
  $('#st-heading').textContent = compass.fresh ? fmtHeading(shownHeading()) : compass.active ? '—' : t('tapActivate');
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
  $('#alarm-title').textContent = reasonTitle(a.latchedReason);
  $('#alarm-detail').textContent = reasonDetail(a.latchedReason);
  $('#al-distance').textContent = fmtM(a.distance);
  $('#al-radius').textContent = fmtM(watch.session.radius);
  $('#alarm-snooze').textContent = a.snoozedUntil
    ? t('al.snoozeLeft', { d: fmtDur((a.snoozedUntil - Date.now()) / 1000) })
    : !sound.ready ? t('al.tap') : '';
  $('#btn-ack').textContent = a.snoozedUntil ? t('al.snoozeOn') : a.activeCondition ? t('al.snoozeFor', { d: fmtDur(settings.snoozeSeconds) }) : t('al.ackOnly');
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
  const labels = { anchorage: t('gpx.anchorage'), anchor: t('gpx.anchor'), swing: t('gpx.swing'),
    desc: t('gpx.desc', { r: fmtM(session.radius), c: session.rodeLength == null ? '?' : fmtM(session.rodeLength) }) };
  shareFile(G.suggestedFileName(session, fmt), fn(session, labels), mime);
}

function chooseExport(session) {
  const f = prompt(t('exp.prompt'), 'gpx');
  if (!f) return;
  const k = f.trim().toLowerCase();
  if (!['gpx', 'csv', 'json'].includes(k)) { toast(t('exp.unknown')); return; }
  exportSession(session, k);
}

function renderLog() {
  const log = store.get('aw.log', []), el = $('#log-list');
  if (!log.length) { el.innerHTML = `<p class="muted center">${t('log.empty')}</p>`; return; }
  el.innerHTML = log.map((s, i) => `
    <div class="log-item">
      <div class="row between"><b>${fmtDate(s.droppedAt)}</b><span class="muted small">${fmtDur(((s.raisedAt ?? Date.now()) - s.droppedAt) / 1000)}</span></div>
      <div class="small muted">${t('log.line', { r: fmtM(s.radius), m: fmtM(s.maxDistance), c: fmtM(s.rodeLength), a: s.alarmCount || 0, p: s.track.length })}</div>
      <div class="small mono">${fmtCoord(s.anchor)}</div>
      <details class="small"><summary>${t('log.events', { n: s.events.length })}</summary>
        ${s.events.map((e) => `<div>${new Date(e.t).toLocaleTimeString(i18n.locale)} — ${e.text}</div>`).join('')}</details>
      <div class="row gap">
        <button class="btn" data-exp="${i}:gpx">GPX</button><button class="btn" data-exp="${i}:csv">CSV</button>
        <button class="btn" data-exp="${i}:json">JSON</button><button class="btn danger-outline" data-del="${i}">🗑</button>
      </div>
    </div>`).join('');
}

// ───────────────────────────── Réglages ─────────────────────────────

function renderChoices() {
  $$('[data-choice]').forEach((box) => box.querySelectorAll('button').forEach((b) =>
    b.classList.toggle('on', String(settings[box.dataset.choice]) === b.dataset.v)));
}
function renderSettings() {
  $$('[data-check]').forEach((el) => { el.checked = !!settings[el.dataset.check]; });
  renderChoices();
  $('#set-map').value = settings.mapLayer;
  for (const id of ['#set-lang', '#disc-lang']) $(id).value = settings.lang;
  $('#about').textContent = t('set.about', { v: VERSION });
  $$('[data-setting]').forEach((el) => el._show?.());
  renderBoat();
}

/** Thème, couleur, taille du texte, mode nuit. */
function applyLook() {
  const root = document.documentElement;
  root.dataset.theme = settings.theme; root.dataset.color = settings.color;
  root.style.setProperty('--fs', settings.fontScale);
  document.body.classList.toggle('night', settings.nightMode);
  // Style voilier ou moteur : icônes, carte de gîte masquée en moteur
  const motor = settings.boatType === 'motor';
  document.body.classList.toggle('motor', motor);
  $$('.boat-ic').forEach((el) => { el.textContent = motor ? '🚤' : '⛵'; });
  const light = !settings.nightMode && (settings.theme === 'light' || (settings.theme === 'auto' && matchMedia('(prefers-color-scheme: light)').matches));
  const meta = $('meta[name=theme-color]');
  if (meta) meta.content =settings.nightMode ? '#000000' : light ? '#eef2f7' : '#0b1726';
}

/** Tout ce qui affiche du texte ou des unités : à refaire après un changement de langue ou d'unité. */
function refreshAll() {
  applyI18n();
  renderMemoGrid();
  $$('.stepper').forEach((el) => el._show?.());
  $$('#screen-drop .stepper, #edit-radius, [data-setting]').forEach((el) => {
    el.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-label', t(i ? 'plus' : 'minus')));
  });
  renderGPS(); renderCompass(); renderLogbookCard(); renderWpCard(); renderMobBtn(); renderBoatIdentity();
  checkNavAlarms();
  if (screen === 'chart') { renderChartPanel(); requestRender(); }
  if (screen === 'wpts') renderWpList();
  if (screen === 'guide') renderGuide();
  if (memoIndex != null) openMemo(memoIndex, true); // fiche ouverte, même cachée sous les réglages
  if (screen === 'settings') renderSettings();
  else if (screen === 'drop') renderDrop();
  else if (screen === 'watch') renderWatch();
  else if (screen === 'nav') renderNav();
  else if (screen === 'log') renderLog();
  else if (screen === 'logbook') renderLogbookList();
  renderAlarm();
}

async function setLanguage(code) {
  settings.lang = code; saveSettings();
  try { await loadLang(code === 'auto' ? detectLang() : code); } catch { toast('⚠️ offline'); }
  refreshAll();
  if (screen === 'settings') renderSettings();
}

// ───────────── Installation sur l'écran d'accueil ─────────────
// iOS : pas d'installation par script, on explique Partager › Sur l'écran d'accueil.
// Android (Chrome, Edge, Samsung Internet) : le navigateur propose beforeinstallprompt → bouton « Installer ».
const ua = navigator.userAgent;
const isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /android/i.test(ua);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); installEvt = e;
  $('#in-native').classList.remove('hidden');
});
window.addEventListener('appinstalled', () => {
  installEvt = null; settings.installDismissed = true; saveSettings();
  $('#install').classList.add('hidden'); toast(t('in.installed'), 4000);
});
function setInstallOS(os) {
  $('#in-ios').classList.toggle('hidden', os !== 'ios');
  $('#in-android').classList.toggle('hidden', os !== 'android');
  $$('#in-os button').forEach((b) => b.classList.toggle('on', b.dataset.os === os));
}
function openInstall() {
  setInstallOS(isAndroid ? 'android' : 'ios');
  $('#in-native').classList.toggle('hidden', !installEvt);
  $('#in-never').checked = false;
  $('#install').classList.remove('hidden');
}
/** À l'ouverture, sur téléphone, si l'app n'est pas encore installée : au plus une fois par jour. */
function maybeShowInstall() {
  if (isStandalone() || settings.installDismissed || !(isIOS || isAndroid)) return;
  if (Date.now() - (settings.installShownAt ?? 0) < 86400000) return;
  settings.installShownAt = Date.now(); saveSettings();
  openInstall();
}
function bindInstall() {
  $('#in-os').addEventListener('click', (e) => { const b = e.target.closest('[data-os]'); if (b) setInstallOS(b.dataset.os); });
  $('#in-native').addEventListener('click', async () => {
    if (!installEvt) return;
    installEvt.prompt();
    try { await installEvt.userChoice; } catch {}
    installEvt = null; $('#in-native').classList.add('hidden');
  });
  $('#in-close').addEventListener('click', () => {
    if ($('#in-never').checked) { settings.installDismissed = true; saveSettings(); }
    $('#install').classList.add('hidden');
  });
  $('#btn-install').addEventListener('click', () => {
    if (isStandalone()) return toast(t('in.already'), 3000);
    openInstall();
  });
}

// Sauvegarde complète : toutes les clés aw.* du stockage local.
function exportBackup() {
  const data = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k.startsWith('aw.')) data[k] = JSON.parse(localStorage.getItem(k));
  }
  const name = `Vigie-backup-${new Date().toISOString().slice(0, 10)}.json`;
  shareFile(name, JSON.stringify({ app: APP, format: 1, savedAt: new Date().toISOString(), data }, null, 1), 'application/json');
}
async function importBackup(file) {
  try {
    const o = JSON.parse(await file.text());
    if (!['Vigie', 'AnchorWatch'].includes(o?.app) || typeof o.data !== 'object') throw new Error('format');
    if (!confirm(t('data.importConfirm'))) return;
    for (const [k, v] of Object.entries(o.data)) if (k.startsWith('aw.')) localStorage.setItem(k, JSON.stringify(v));
    toast(t('data.imported'));
    setTimeout(() => location.reload(), 800);
  } catch { toast(t('data.bad')); }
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
  applyLook();
  matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', applyLook);
  $$('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
  $$('[data-back]').forEach((b) => b.addEventListener('click', back));

  $('#btn-drop').addEventListener('click', startDrop);
  $('#drop-cancel').addEventListener('click', () => { navStack.length = 0; go('home', false); });
  $('#drop-recapture').addEventListener('click', () => {
    const p = bestRecentPosition();
    if (!p) return toast(t('noFix2'));
    draft.devicePos = p; draft.manualAnchor = false; recomputeDraftAnchor(); renderDrop();
  });
  $('#drop-heading').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    draft.heading = Number.isFinite(v) ? G.normalizeDegrees(v) : null; recomputeDraftAnchor(); renderDrop();
  });
  $('#btn-compass').addEventListener('click', async () => {
    toast(t('compass.point'), 2500);
    const h = await compassHeadingNow();
    if (h == null) return toast(t('compass.typeIt'));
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
    if (!draft.anchor) return toast(t('noAnchor'));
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
    addEvent(t('ev.edited', { r: fmtM(watch.session.radius), p: fmtCoord(watch.session.anchor) }));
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
    if (del && confirm(t('log.del'))) { log.splice(+del.dataset.del, 1); store.set('aw.log', log); renderLog(); }
  });

  // Réglages
  // Cases à cocher : data-check="clé du réglage"
  $$('[data-check]').forEach((el) => el.addEventListener('change', () => {
    settings[el.dataset.check] = el.checked; settingsChanged();
    if (el.dataset.check === 'nightMode') applyLook();
    if (el.dataset.check === 'keepAwake') updateWakeLock();
  }));
  // Choix segmentés : data-choice="clé", boutons data-v
  $$('[data-choice]').forEach((box) => box.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    const key = box.dataset.choice;
    settings[key] = 'num' in box.dataset ? +b.dataset.v : b.dataset.v;
    settingsChanged(); renderSettings();
    if (['theme', 'color', 'fontScale'].includes(key)) { applyLook(); requestRender(); }
    if (['uLen', 'uSpeed', 'uDist', 'coordFmt', 'headingRef'].includes(key)) refreshAll();
    if (key === 'alarmTone') { sound.init(); }
    if (key === 'boatType') { applyLook(); refreshAll(); }
    if (['xteLimit', 'dangerRadius', 'arriveRadius'].includes(key)) { navAlarm.xteSince = null; checkNavAlarms(); renderRouteBar(); requestRender(); }
  }));
  // Langue (réglages et fenêtre de premier lancement)
  const langOptions = `<option value="auto">${'🌐'} Auto</option>` + LANGS.map(([c, n]) => `<option value="${c}">${n}</option>`).join('');
  for (const id of ['#set-lang', '#disc-lang']) {
    $(id).innerHTML = langOptions;
    $(id).addEventListener('change', (e) => setLanguage(e.target.value));
  }
  // Données
  $('#data-export').addEventListener('click', exportBackup);
  $('#data-import').addEventListener('click', () => $('#data-file').click());
  $('#data-file').addEventListener('change', (e) => { const f = e.target.files?.[0]; if (f) importBackup(f); e.target.value = ''; });
  $('#data-reset').addEventListener('click', () => {
    if (!confirm(t('data.resetConfirm'))) return;
    const keep = { disclaimerAccepted: true, compassGranted: settings.compassGranted, lang: settings.lang };
    Object.assign(settings, DEFAULT_SETTINGS, keep); saveSettings();
    applyLook(); sound.init(); refreshAll(); renderSettings(); toast(t('data.resetDone'));
  });
  // Carte
  $('#set-map').addEventListener('change', (e) => { settings.mapLayer = e.target.value; saveSettings(); });
  $$('.radar-tools[data-radar]').forEach((box) => {
    const radar = box.dataset.radar === 'drop' ? radarDrop : radarWatch;
    box.querySelectorAll('[data-zoom]').forEach((b) => b.addEventListener('click', () => {
      radar.zoom = Math.min(64, Math.max(0.125, radar.zoom * (+b.dataset.zoom > 0 ? 2 : 0.5)));
      requestRender();
    }));
    box.querySelector('[data-map]').addEventListener('click', () => {
      settings.mapLayer = MAP_CYCLE[(MAP_CYCLE.indexOf(settings.mapLayer) + 1) % MAP_CYCLE.length];
      saveSettings();
      toast(settings.mapLayer === 'none' ? t('map.hidden') : t('map.now', { n: t(settings.mapLayer === 'sat' ? 'map.satellite' : 'map.plan') }), 1500);
      requestRender();
    });
  });

  // Onglets
  $$('#tabbar button').forEach((b) => b.addEventListener('click', () => {
    navStack.length = 0;
    const t = b.dataset.tab;
    go(['nav', 'chart', 'memo'].includes(t) ? t : watch.active ? 'watch' : 'home', false);
  }));
  bindChart();

  // Mémo : une tuile par fiche, fiches feuilletables (précédente / suivante)
  renderMemoGrid();
  $('#memo-grid').addEventListener('click', (e) => { const t = e.target.closest('[data-memo]'); if (t) openMemo(+t.dataset.memo); });
  $('#memo-back').addEventListener('click', () => { navStack.length = 0; go('memo', false); });
  $('#memo-prev').addEventListener('click', (e) => openMemo(+e.currentTarget.dataset.i));
  $('#memo-next').addEventListener('click', (e) => openMemo(+e.currentTarget.dataset.i));

  // Navigation
  $('#nv-sensors-on').addEventListener('click', () => startCompass(true));
  // Points GPS : un toucher sur une catégorie enregistre la position
  $('#wp-cats').addEventListener('click', (e) => { const b = e.target.closest('[data-cat]'); if (b) addWaypoint(b.dataset.cat); });
  $('#wp-open').addEventListener('click', () => go('wpts'));
  $('#wp-export').addEventListener('click', () => (wpts.length ? exportWaypointsGPX() : toast(t('wp.empty'))));
  $('#wp-list').addEventListener('click', (e) => {
    const g = e.target.closest('[data-wp-go]'), r = e.target.closest('[data-wp-ren]'), d = e.target.closest('[data-wp-del]');
    const w = wpts.find((x) => x.id === +(g ?? r ?? d)?.dataset[g ? 'wpGo' : r ? 'wpRen' : 'wpDel']);
    if (!w) return;
    if (g) { startCompass(true); openGuide('wp', w.id); }
    if (r) { const n = prompt(t('wp.rename'), w.name); if (n?.trim()) { w.name = n.trim().slice(0, 60); saveWpts(); renderWpList(); } }
    if (d && confirm(t('wp.del'))) { wpts.splice(wpts.indexOf(w), 1); saveWpts(); renderWpList(); renderWpCard(); }
  });
  // Mon bateau
  bindBoat();
  renderBoatIdentity();
  // Guidage et MOB
  bindMobButton();
  $('#guide-back').addEventListener('click', back);
  $('#mob-end').addEventListener('click', endMOB);
  $('#guide-arrow').addEventListener('click', () => startCompass(true));
  // Carnet de bord
  $('#lb-on').addEventListener('change', (e) => {
    settings.logbookOn = e.target.checked; saveSettings();
    if (settings.logbookOn) { addLogbookEntry('start'); setNextDue(nextSlot(Date.now())); toast(t('lb.on'), 2000); }
    updateWakeLock();
    renderLogbookCard();
  });
  $$('#lb-interval button').forEach((b) => b.addEventListener('click', () => {
    settings.logbookInterval = +b.dataset.min; saveSettings(); setNextDue(nextSlot(Date.now())); renderLogbookCard();
  }));
  $('#lb-now').addEventListener('click', () => { addLogbookEntry('manual'); toast(t('lb.added'), 1500); });
  $('#lb-open').addEventListener('click', () => go('logbook'));
  $('#lb-export-csv').addEventListener('click', () => (logbook.entries.length ? exportLogbookCSV() : toast(t('lb.emptyShort'))));
  $('#lb-export-gpx').addEventListener('click', () => (logbook.entries.length ? exportLogbookGPX() : toast(t('lb.emptyShort'))));
  $('#lb-clear').addEventListener('click', () => {
    if (!logbook.entries.length || !confirm(t('lb.clearConfirm'))) return;
    logbook.entries = []; store.set('aw.logbook', []); renderLogbookList(); renderLogbookCard();
  });
  $('#lb-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lb-del]');
    if (!b || !confirm(t('lb.delConfirm'))) return;
    logbook.entries = logbook.entries.filter((x) => x.t !== +b.dataset.lbDel);
    store.set('aw.logbook', logbook.entries); renderLogbookList(); renderLogbookCard();
  });

  $('#nv-trip-reset').addEventListener('click', () => {
    if (!confirm(t('nv.resetConfirm'))) return;
    nav.trip = { distance: 0, since: Date.now(), maxSog: 0, ref: nav.last ? { latitude: nav.last.latitude, longitude: nav.last.longitude } : null };
    saveTrip(true); renderNav();
  });
  $('#nv-heel-zero').addEventListener('click', () => {
    if (!heelFresh()) return toast(t('heel.none'));
    settings.heelOffset = nav.heel; saveSettings();
    nav.maxPort = nav.maxStbd = 0; renderNav(); toast(t('heel.zeroed'), 1500);
  });
  $('#nv-heel-max-reset').addEventListener('click', () => { nav.maxPort = nav.maxStbd = 0; renderNav(); });
  $$('#nv-window button').forEach((b) => b.addEventListener('click', () => { settings.avgWindow = +b.dataset.win; saveSettings(); renderNav(); }));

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
  $('#btn-accept').addEventListener('click', () => { settings.disclaimerAccepted = true; saveSettings(); $('#disclaimer').classList.add('hidden'); maybeShowInstall(); });
  bindInstall();

  // Arrière-plan : iOS suspend la page (et le GPS). On le signale au retour.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      watch.hiddenAt = Date.now(); persistActive(true); saveTrip(true); saveTrack();
    } else {
      wakeLock = null; updateWakeLock(); // le verrou est perdu quand la page est masquée
      setTimeout(logbookTick, 3000);
      if (watch.active) {
        const gap = watch.hiddenAt ? (Date.now() - watch.hiddenAt) / 1000 : 0;
        if (gap > 5) { addEvent(t('ev.hidden', { d: fmtDur(gap) }), 'warning'); toast(t('hidden.toast', { d: fmtDur(gap) }), 6000); }
        restartGPS();
        handleAssessment(watch.evaluator.tick(Date.now()));
      }
      watch.hiddenAt = null;
    }
  });
  window.addEventListener('pagehide', () => { persistActive(true); saveTrip(true); saveTrack(); });
  window.addEventListener('resize', () => { resizeRadar(radarDrop); resizeRadar(radarWatch); resizeChart(); if (screen === 'drop') renderDrop(); if (screen === 'watch') renderWatch(); if (screen === 'nav') renderNav(); if (screen === 'chart') drawChart(); });
  setInterval(() => {
    renderGPS(); renderMobBtn();
    checkNavAlarms(); // coupe l'alarme si le GPS est perdu, reprend après la sourdine
    if (screen === 'drop') renderDrop(); if (screen === 'nav') renderNav(); if (screen === 'guide') renderGuide();
    if (screen === 'chart') { renderRouteBar(); requestRender(); }
  }, 2000);
}

async function init() {
  try { await loadLang(settings.lang === 'auto' ? detectLang() : settings.lang); } catch { await loadLang('fr').catch(() => {}); }
  applyI18n();
  bind();
  // Rappel discret sur l'accueil (iPhone non installé) ; la fenêtre d'installation fait le reste.
  $('#install-hint').classList.toggle('hidden', !(isIOS && !isStandalone()));
  if (!settings.disclaimerAccepted) $('#disclaimer').classList.remove('hidden');
  else if (!mob.active && !store.get('aw.active', null)) maybeShowInstall(); // pas pendant une surveillance ou un MOB
  startGPS();
  // Boussole : directe sur Android ; sur iOS, au premier toucher si déjà autorisée une fois.
  if (!compass.needsPermission) startCompass(false);
  else if (settings.compassGranted) document.addEventListener('pointerdown', () => startCompass(true), { once: true });
  setInterval(renderCompass, 1000); // état « indisponible » / perte du signal boussole
  setInterval(logbookTick, 5000);
  setTimeout(logbookTick, 3000); // rattrapage d'un créneau manqué, une fois le GPS revenu
  if (restoreActive()) {
    go('watch', false);
    startWatchLoop();
    handleAssessment(watch.evaluator.tick(Date.now()));
    toast(t('restored.toast'), 6000);
    document.addEventListener('pointerdown', () => sound.unlock(), { once: true });
  } else go({ nav: 'nav', chart: 'chart', memo: 'memo' }[settings.startTab] ?? 'home', false);
  if (rnav) document.addEventListener('pointerdown', () => sound.unlock(), { once: true }); // bips de route après rechargement
  renderMobBtn();
  if (mob.active) openGuide('mob'); // MOB en cours au rechargement : on y retourne directement
  else if (!watch.active) takeSharedFile();
  renderSettings(); // valeurs des sélecteurs de langue (aussi dans la fenêtre de premier lancement)
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

init();
