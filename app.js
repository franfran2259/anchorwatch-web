// AnchorWatch Web — interface, GPS, alarme sonore, persistance.
import * as G from './core.js';
import { MEMO } from './memo.js';

const VERSION = '1.4.0';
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
  heelOffset: 0, avgWindow: 5,
  logbookOn: false, logbookInterval: 30,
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
  navIngest(s);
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
    // Les deux demandes partent dans le même geste (iOS exige un toucher pour chacune).
    const motionAsk = typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function'
      ? DeviceMotionEvent.requestPermission().catch(() => 'denied') : Promise.resolve('granted');
    try {
      if (await DeviceOrientationEvent.requestPermission() !== 'granted') throw new Error('refus');
    } catch { compass.denied = true; renderCompass(); toast('Boussole non autorisée.'); return false; }
    if (await motionAsk !== 'granted') toast('Capteur de mouvement refusé : la gîte ne sera pas mesurée.');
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
  $('#nv-sensors-on').classList.toggle('hidden', compass.active || !compass.needsPermission);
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
    else if (screen === 'nav') renderNav();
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
const fmtHeel = (h) => (Math.round(Math.abs(h)) === 0 ? '0°' : `${Math.round(Math.abs(h))}° ${h > 0 ? 'Td' : 'Bd'}`);
const fmtKn = (v) => (v == null ? '—' : `${(v * KN).toFixed(1)} nd`);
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
  ctx.fillStyle = col('--danger'); ctx.fillText('Bd', cx - R * 0.82, cy - R * 0.28);
  ctx.fillStyle = col('--ok'); ctx.fillText('Td', cx + R * 0.82, cy - R * 0.28);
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
  $('#nv-heading').textContent = compass.fresh ? fmtDeg(compass.heading) : '—';
  const avg = navAverages();
  $('#nv-avg-win').textContent = `(${settings.avgWindow} min)`;
  $('#nv-cog-avg').textContent = fmtDeg(avg.cog);
  $('#nv-sog-avg').textContent = fmtKn(avg.sog);
  $('#nv-sog-max').textContent = nav.trip.maxSog ? fmtKn(nav.trip.maxSog) : '—';
  const nm = nav.trip.distance / NM;
  $('#nv-trip').textContent = `${nm < 10 ? nm.toFixed(2) : nm.toFixed(1)} NM`;
  $('#nv-trip-since').textContent = `depuis le ${fmtDate(nav.trip.since)}`;
  for (const b of $$('#nv-window button')) b.classList.toggle('on', +b.dataset.win === settings.avgWindow);
  const h = heelFresh() ? nav.heel - settings.heelOffset : null;
  drawHeelGauge($('#heel-gauge'), h);
  $('#nv-heel-port').textContent = heelFresh() || nav.maxPort ? `${Math.round(nav.maxPort)}°` : '—';
  $('#nv-heel-stbd').textContent = heelFresh() || nav.maxStbd ? `${Math.round(nav.maxStbd)}°` : '—';
  renderLogbookCard();
}

// ───────────────────────────── Mémo ─────────────────────────────

function openMemo(i) {
  const p = MEMO[i];
  $('#memo-title').textContent = p.title;
  $('#memo-body').innerHTML = p.html();
  const prev = MEMO[i - 1], next = MEMO[i + 1];
  Object.assign($('#memo-prev'), { textContent: prev ? `‹ ${prev.title}` : '' }).dataset.i = i - 1;
  Object.assign($('#memo-next'), { textContent: next ? `${next.title} ›` : '' }).dataset.i = i + 1;
  go('memo-page', false);
}

// ───────────────────────────── Carnet de bord ─────────────────────────────
// Une entrée à heure fixe (créneaux alignés sur l'horloge : 10:00, 10:30…). Une page web ne tourne
// que si elle est ouverte : un créneau manqué (app masquée) est rattrapé à la réouverture et marqué.

const logbook = { entries: store.get('aw.logbook', []), nextDue: store.get('aw.lbNext', null) };
const LB_KINDS = { start: 'Début du carnet', manual: 'Entrée manuelle', late: 'Créneau manqué (app fermée ou masquée)' };
const fmtTime = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

function nextSlot(after) {
  const step = settings.logbookInterval * 60000, d = new Date(after);
  const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return midnight + (Math.floor((after - midnight) / step) + 1) * step;
}
function setNextDue(t) { logbook.nextDue = t; store.set('aw.lbNext', t); }

function addLogbookEntry(kind, due) {
  const L = gps.last, fresh = L && Date.now() - L.timestamp < 30000;
  const e = {
    t: Date.now(), kind,
    lat: fresh ? +L.latitude.toFixed(6) : null, lon: fresh ? +L.longitude.toFixed(6) : null,
    acc: fresh ? Math.round(L.accuracy) : null,
    heading: compass.fresh ? Math.round(compass.heading) % 360 : null,
    cog: fresh && nav.cog != null ? Math.round(nav.cog) % 360 : null,
    sog: fresh && nav.sog != null ? +(nav.sog * KN).toFixed(1) : null,
    dist: +(nav.trip.distance / NM).toFixed(2),
    heel: heelFresh() ? Math.round(nav.heel - settings.heelOffset) : null,
  };
  if (due) e.due = due;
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
  if (late) toast(`Carnet : entrée de ${fmtTime(logbook.nextDue)} faite en retard (app masquée).`, 5000);
  setNextDue(nextSlot(now));
}

function renderLogbookCard() {
  $('#lb-on').checked = settings.logbookOn;
  for (const b of $$('#lb-interval button')) b.classList.toggle('on', +b.dataset.min === settings.logbookInterval);
  const n = logbook.entries.length;
  $('#lb-next').innerHTML = settings.logbookOn
    ? `Prochaine entrée à <b>${fmtTime(logbook.nextDue ?? nextSlot(Date.now()))}</b> · ${n} entrée${n > 1 ? 's' : ''}. Gardez l'app ouverte, écran allumé.`
    : `Désactivé · ${n} entrée${n > 1 ? 's' : ''} enregistrée${n > 1 ? 's' : ''}.`;
  $('#lb-open').textContent = `Voir le carnet (${n})`;
}

const fmtVal = (x, unit = '') => (x == null ? '—' : `${unit.includes('nd') ? x.toFixed(1) : x}${unit}`);
function renderLogbookList() {
  const el = $('#lb-list'), list = [...logbook.entries].reverse();
  if (!list.length) { el.innerHTML = '<p class="muted center">Carnet vide. Activez-le dans l’onglet Navigation.</p>'; return; }
  let day = '', html = '';
  list.forEach((e) => {
    const d = new Date(e.t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    if (d !== day) { day = d; html += `<div class="lb-day">${d}</div>`; }
    const note = e.kind === 'late' ? `${LB_KINDS.late}, prévue à ${fmtTime(e.due)}` : LB_KINDS[e.kind] ?? '';
    html += `<div class="lb-entry">
      <span class="time">${fmtTime(e.t)}</span>
      <div class="vals small">
        <span>Cap <b>${e.heading == null ? '—' : fmtDeg(e.heading)}</b></span>
        <span>COG <b>${e.cog == null ? '—' : fmtDeg(e.cog)}</b></span>
        <span>SOG <b>${fmtVal(e.sog, ' nd')}</b></span>
        <span>Gîte <b>${e.heel == null ? '—' : fmtHeel(e.heel)}</b></span>
        <span>Parcouru <b>${fmtVal(e.dist, ' NM')}</b></span>
      </div>
      <button data-lb-del="${e.t}" aria-label="Supprimer l’entrée">✕</button>
      <div class="pos small muted mono">${e.lat == null ? 'Pas de position GPS' : `${fmtCoord({ latitude: e.lat, longitude: e.lon })} ±${e.acc} m`}${note ? ` · <i>${note}</i>` : ''}</div>
    </div>`;
  });
  el.innerHTML = html;
}

const csvNum = (x) => (x == null ? '' : String(x).replace('.', ',')); // tableur français
function exportLogbookCSV() {
  const head = ['Date', 'Heure', 'Latitude', 'Longitude', 'Position', 'Précision (m)', 'Cap (°)', 'COG (°)', 'SOG (nd)', 'Distance parcourue (NM)', 'Gîte (°, + = tribord)', 'Remarque'];
  const rows = logbook.entries.map((e) => [
    new Date(e.t).toLocaleDateString('fr-FR'), new Date(e.t).toLocaleTimeString('fr-FR'),
    csvNum(e.lat), csvNum(e.lon), e.lat == null ? '' : fmtCoord({ latitude: e.lat, longitude: e.lon }), e.acc ?? '',
    e.heading ?? '', e.cog ?? '', csvNum(e.sog), csvNum(e.dist), e.heel ?? '',
    e.kind === 'late' ? `${LB_KINDS.late}, prévue à ${fmtTime(e.due)}` : LB_KINDS[e.kind] ?? '',
  ]);
  const csv = '﻿' + [head, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  shareFile(`carnet-de-bord-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
}

const xml = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
function exportLogbookGPX() {
  const pts = logbook.entries.filter((e) => e.lat != null);
  const desc = (e) => `Cap ${fmtVal(e.heading, '°')} · COG ${fmtVal(e.cog, '°')} · SOG ${fmtVal(e.sog, ' nd')} · Gîte ${e.heel == null ? '—' : fmtHeel(e.heel)} · ${fmtVal(e.dist, ' NM')}`;
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="AnchorWatch Web" xmlns="http://www.topografix.com/GPX/1/1">
${pts.map((e) => `  <wpt lat="${e.lat}" lon="${e.lon}"><time>${new Date(e.t).toISOString()}</time><name>${xml(fmtTime(e.t))}</name><desc>${xml(desc(e))}</desc></wpt>`).join('\n')}
  <trk><name>Carnet de bord</name><trkseg>
${pts.map((e) => `    <trkpt lat="${e.lat}" lon="${e.lon}"><time>${new Date(e.t).toISOString()}</time></trkpt>`).join('\n')}
  </trkseg></trk>
</gpx>`;
  shareFile(`carnet-de-bord-${new Date().toISOString().slice(0, 10)}.gpx`, gpx, 'application/gpx+xml');
}

// ───────────────────────────── Navigation ─────────────────────────────

let screen = 'home';
const navStack = [];
function go(name, push = true) {
  if (push && screen !== name) navStack.push(screen);
  screen = name;
  for (const s of ['home', 'drop', 'watch', 'nav', 'memo', 'memo-page', 'logbook', 'log', 'settings']) $(`#screen-${s}`).classList.toggle('hidden', s !== name);
  if (name === 'logbook') renderLogbookList();
  // Barre d'onglets sur les écrans principaux
  const tab = { home: 'anchor', watch: 'anchor', nav: 'nav', memo: 'memo', 'memo-page': 'memo' }[name];
  document.body.classList.toggle('has-tabbar', !!tab);
  for (const b of $$('#tabbar button')) b.classList.toggle('on', b.dataset.tab === tab);
  // Écran allumé en navigation ; hors surveillance, on le libère en quittant l'onglet.
  if (name === 'nav') requestWakeLock();
  else if (!watch.active && !settings.logbookOn) releaseWakeLock();
  if (name === 'home') renderCompass();
  if (name === 'nav') renderNav();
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

  // Onglets
  $$('#tabbar button').forEach((b) => b.addEventListener('click', () => {
    navStack.length = 0;
    const t = b.dataset.tab;
    go(t === 'nav' ? 'nav' : t === 'memo' ? 'memo' : watch.active ? 'watch' : 'home', false);
  }));

  // Mémo : une tuile par fiche, fiches feuilletables (précédente / suivante)
  $('#memo-grid').innerHTML = MEMO.map((p, i) => `<button class="memo-tile" data-memo="${i}">
    <span class="ic" aria-hidden="true">${p.icon}</span><b>${p.title}</b><span>${p.sub}</span></button>`).join('');
  $('#memo-grid').addEventListener('click', (e) => { const t = e.target.closest('[data-memo]'); if (t) openMemo(+t.dataset.memo); });
  $('#memo-back').addEventListener('click', () => { navStack.length = 0; go('memo', false); });
  $('#memo-prev').addEventListener('click', (e) => openMemo(+e.currentTarget.dataset.i));
  $('#memo-next').addEventListener('click', (e) => openMemo(+e.currentTarget.dataset.i));

  // Navigation
  $('#nv-sensors-on').addEventListener('click', () => startCompass(true));
  // Carnet de bord
  $('#lb-on').addEventListener('change', (e) => {
    settings.logbookOn = e.target.checked; saveSettings();
    if (settings.logbookOn) { addLogbookEntry('start'); setNextDue(nextSlot(Date.now())); requestWakeLock(); toast('Carnet de bord activé.', 2000); }
    renderLogbookCard();
  });
  $$('#lb-interval button').forEach((b) => b.addEventListener('click', () => {
    settings.logbookInterval = +b.dataset.min; saveSettings(); setNextDue(nextSlot(Date.now())); renderLogbookCard();
  }));
  $('#lb-now').addEventListener('click', () => { addLogbookEntry('manual'); toast('Entrée ajoutée au carnet.', 1500); });
  $('#lb-open').addEventListener('click', () => go('logbook'));
  $('#lb-export-csv').addEventListener('click', () => (logbook.entries.length ? exportLogbookCSV() : toast('Carnet vide.')));
  $('#lb-export-gpx').addEventListener('click', () => (logbook.entries.length ? exportLogbookGPX() : toast('Carnet vide.')));
  $('#lb-clear').addEventListener('click', () => {
    if (!logbook.entries.length || !confirm('Effacer tout le carnet de bord ? Pensez à l’exporter avant.')) return;
    logbook.entries = []; store.set('aw.logbook', []); renderLogbookList(); renderLogbookCard();
  });
  $('#lb-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lb-del]');
    if (!b || !confirm('Supprimer cette entrée ?')) return;
    logbook.entries = logbook.entries.filter((x) => x.t !== +b.dataset.lbDel);
    store.set('aw.logbook', logbook.entries); renderLogbookList(); renderLogbookCard();
  });

  $('#nv-trip-reset').addEventListener('click', () => {
    if (!confirm('Remettre la distance parcourue et la vitesse max à zéro ?')) return;
    nav.trip = { distance: 0, since: Date.now(), maxSog: 0, ref: nav.last ? { latitude: nav.last.latitude, longitude: nav.last.longitude } : null };
    saveTrip(true); renderNav();
  });
  $('#nv-heel-zero').addEventListener('click', () => {
    if (!heelFresh()) return toast('Pas de mesure de gîte : activez les capteurs.');
    settings.heelOffset = nav.heel; saveSettings();
    nav.maxPort = nav.maxStbd = 0; renderNav(); toast('Gîte remise à zéro.', 1500);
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
  $('#btn-accept').addEventListener('click', () => { settings.disclaimerAccepted = true; saveSettings(); $('#disclaimer').classList.add('hidden'); });

  // Arrière-plan : iOS suspend la page (et le GPS). On le signale au retour.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      watch.hiddenAt = Date.now(); persistActive(true); saveTrip(true);
    } else {
      if (screen === 'nav' || settings.logbookOn) requestWakeLock();
      setTimeout(logbookTick, 3000);
      if (watch.active) {
        const gap = watch.hiddenAt ? (Date.now() - watch.hiddenAt) / 1000 : 0;
        if (gap > 5) { addEvent(`App en arrière-plan ${fmtDur(gap)} : surveillance interrompue.`, 'warning'); toast(`Surveillance interrompue ${fmtDur(gap)} pendant que l’app était masquée.`, 6000); }
        requestWakeLock(); restartGPS();
        handleAssessment(watch.evaluator.tick(Date.now()));
      }
      watch.hiddenAt = null;
    }
  });
  window.addEventListener('pagehide', () => { persistActive(true); saveTrip(true); });
  window.addEventListener('resize', () => { resizeRadar(radarDrop); resizeRadar(radarWatch); if (screen === 'drop') renderDrop(); if (screen === 'watch') renderWatch(); if (screen === 'nav') renderNav(); });
  setInterval(() => { renderGPS(); if (screen === 'drop') renderDrop(); if (screen === 'nav') renderNav(); }, 2000);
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
  setInterval(logbookTick, 5000);
  if (settings.logbookOn) requestWakeLock();
  setTimeout(logbookTick, 3000); // rattrapage d'un créneau manqué, une fois le GPS revenu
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
