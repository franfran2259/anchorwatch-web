// AnchorWatch Web — moteur pur (sans DOM), portage fidèle de Packages/AnchorWatchCore (Swift).
// Testé par tests/core.test.mjs (node --test).

// ───────────────────────────── Géodésie (WGS84) ─────────────────────────────

const A = 6378137.0;
const F = 1 / 298.257223563;
const B = A * (1 - F);
const R_MEAN = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

export const normalizeDegrees = (d) => {
  const r = d % 360;
  return r < 0 ? r + 360 : r === 360 ? 0 : r + 0; // +0 évite -0
};

export const normalizeLongitude = (lon) => {
  let r = ((lon + 180) % 360 + 360) % 360 - 180;
  if (r === -180 && lon > 0) r = 180;
  return r;
};

/** Différence signée b − a dans ]-180, 180]. */
export const angularDifference = (a, b) => {
  let d = ((b - a) % 360 + 540) % 360 - 180;
  return d === -180 ? 180 : d;
};

export const isValidCoordinate = (c) =>
  c != null && Number.isFinite(c.latitude) && Number.isFinite(c.longitude) &&
  Math.abs(c.latitude) <= 90 && Math.abs(c.longitude) <= 180;

export function haversineDistance(p, q) {
  const dLat = rad(q.latitude - p.latitude);
  const dLon = rad(q.longitude - p.longitude);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(p.latitude)) * Math.cos(rad(q.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_MEAN * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function sphericalBearing(p, q) {
  const φ1 = rad(p.latitude), φ2 = rad(q.latitude), Δλ = rad(q.longitude - p.longitude);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return normalizeDegrees(deg(Math.atan2(y, x)));
}

/** Vincenty inverse. Renvoie null si non convergent (points quasi antipodaux). */
export function vincentyInverse(p, q) {
  if (p.latitude === q.latitude && p.longitude === q.longitude) {
    return { distance: 0, initialBearing: 0, finalBearing: 0 };
  }
  const L = rad(angularDifference(p.longitude, q.longitude));
  const U1 = Math.atan((1 - F) * Math.tan(rad(p.latitude)));
  const U2 = Math.atan((1 - F) * Math.tan(rad(q.latitude)));
  const sinU1 = Math.sin(U1), cosU1 = Math.cos(U1), sinU2 = Math.sin(U2), cosU2 = Math.cos(U2);
  let λ = L, prev, iter = 0;
  let sinσ, cosσ, σ, sinα, cos2α, cos2σm, sinλ, cosλ;
  do {
    sinλ = Math.sin(λ); cosλ = Math.cos(λ);
    sinσ = Math.sqrt((cosU2 * sinλ) ** 2 + (cosU1 * sinU2 - sinU1 * cosU2 * cosλ) ** 2);
    if (sinσ === 0) return { distance: 0, initialBearing: 0, finalBearing: 0 };
    cosσ = sinU1 * sinU2 + cosU1 * cosU2 * cosλ;
    σ = Math.atan2(sinσ, cosσ);
    sinα = (cosU1 * cosU2 * sinλ) / sinσ;
    cos2α = 1 - sinα * sinα;
    cos2σm = cos2α !== 0 ? cosσ - (2 * sinU1 * sinU2) / cos2α : 0;
    const C = (F / 16) * cos2α * (4 + F * (4 - 3 * cos2α));
    prev = λ;
    λ = L + (1 - C) * F * sinα * (σ + C * sinσ * (cos2σm + C * cosσ * (-1 + 2 * cos2σm * cos2σm)));
  } while (Math.abs(λ - prev) > 1e-12 && ++iter < 200);
  if (iter >= 200) return null;

  const u2 = (cos2α * (A * A - B * B)) / (B * B);
  const Acoef = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
  const Bcoef = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  const Δσ = Bcoef * sinσ * (cos2σm + (Bcoef / 4) * (cosσ * (-1 + 2 * cos2σm * cos2σm) -
    (Bcoef / 6) * cos2σm * (-3 + 4 * sinσ * sinσ) * (-3 + 4 * cos2σm * cos2σm)));
  const distance = B * Acoef * (σ - Δσ);
  const α1 = Math.atan2(cosU2 * sinλ, cosU1 * sinU2 - sinU1 * cosU2 * cosλ);
  const α2 = Math.atan2(cosU1 * sinλ, -sinU1 * cosU2 + cosU1 * sinU2 * cosλ);
  return { distance, initialBearing: normalizeDegrees(deg(α1)), finalBearing: normalizeDegrees(deg(α2)) };
}

export function distance(p, q) {
  const r = vincentyInverse(p, q);
  return r ? r.distance : haversineDistance(p, q);
}

export function initialBearing(p, q) {
  const r = vincentyInverse(p, q);
  return r ? r.initialBearing : sphericalBearing(p, q);
}

/** Vincenty direct : point à `dist` mètres dans l'azimut `bearing` (degrés vrais). */
export function destination(from, dist, bearing) {
  if (!(dist > 0)) return { latitude: from.latitude, longitude: from.longitude };
  const α1 = rad(bearing);
  const sinα1 = Math.sin(α1), cosα1 = Math.cos(α1);
  const tanU1 = (1 - F) * Math.tan(rad(from.latitude));
  const cosU1 = 1 / Math.sqrt(1 + tanU1 * tanU1), sinU1 = tanU1 * cosU1;
  const σ1 = Math.atan2(tanU1, cosα1);
  const sinα = cosU1 * sinα1;
  const cos2α = 1 - sinα * sinα;
  const u2 = (cos2α * (A * A - B * B)) / (B * B);
  const Acoef = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
  const Bcoef = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  let σ = dist / (B * Acoef), prev, iter = 0, cos2σm, sinσ, cosσ;
  do {
    cos2σm = Math.cos(2 * σ1 + σ);
    sinσ = Math.sin(σ); cosσ = Math.cos(σ);
    const Δσ = Bcoef * sinσ * (cos2σm + (Bcoef / 4) * (cosσ * (-1 + 2 * cos2σm * cos2σm) -
      (Bcoef / 6) * cos2σm * (-3 + 4 * sinσ * sinσ) * (-3 + 4 * cos2σm * cos2σm)));
    prev = σ;
    σ = dist / (B * Acoef) + Δσ;
  } while (Math.abs(σ - prev) > 1e-12 && ++iter < 200);
  sinσ = Math.sin(σ); cosσ = Math.cos(σ); cos2σm = Math.cos(2 * σ1 + σ);
  const x = sinU1 * sinσ - cosU1 * cosσ * cosα1;
  const φ2 = Math.atan2(sinU1 * cosσ + cosU1 * sinσ * cosα1, (1 - F) * Math.sqrt(sinα * sinα + x * x));
  const λ = Math.atan2(sinσ * sinα1, cosU1 * cosσ - sinU1 * sinσ * cosα1);
  const C = (F / 16) * cos2α * (4 + F * (4 - 3 * cos2α));
  const L = λ - (1 - C) * F * sinα * (σ + C * sinσ * (cos2σm + C * cosσ * (-1 + 2 * cos2σm * cos2σm)));
  return { latitude: deg(φ2), longitude: normalizeLongitude(from.longitude + deg(L)) };
}

/** Décalage local (m) : est/nord de `to` par rapport à `from`. */
export function localOffset(from, to) {
  const r = vincentyInverse(from, to);
  const d = r ? r.distance : haversineDistance(from, to);
  const b = rad(r ? r.initialBearing : sphericalBearing(from, to));
  return { east: d * Math.sin(b), north: d * Math.cos(b) };
}

export function offset(from, east, north) {
  const d = Math.hypot(east, north);
  if (d === 0) return { ...from };
  return destination(from, d, normalizeDegrees(deg(Math.atan2(east, north))));
}

export function circle(center, radius, segments = 72) {
  const pts = [];
  for (let i = 0; i < segments; i++) pts.push(destination(center, radius, (360 * i) / segments));
  pts.push(pts[0]);
  return pts;
}

/** Position de l'étrave depuis celle du téléphone (décalage avant/tribord dans l'axe du bateau). */
export function bowPosition(device, heading, forward, starboard = 0) {
  if (!Number.isFinite(heading) || (!forward && !starboard)) return { ...device };
  const h = rad(heading);
  const east = forward * Math.sin(h) + starboard * Math.cos(h);
  const north = forward * Math.cos(h) - starboard * Math.sin(h);
  return offset(device, east, north);
}

// ───────────────────────────── Rayon d'évitage ─────────────────────────────

export const RECOMMENDED_MIN_SCOPE = 3;

export function computeSwingRadius(input) {
  const warnings = [];
  const s = (v) => {
    if (!Number.isFinite(v) || v < 0) {
      if (!warnings.some((w) => w.kind === 'invalidInput')) {
        warnings.push({ kind: 'invalidInput', message: 'Certaines valeurs saisies étaient invalides et ont été ramenées à 0.' });
      }
      return 0;
    }
    return v;
  };
  const rode = s(input.rodeLength);
  const depth = s(input.soundedDepth) + s(input.sounderOffset ?? 0);
  const vertical = depth + s(input.bowHeight ?? 1) + s(input.expectedTideRise ?? 0);
  const deviceToBow = s(input.deviceToBowDistance ?? 0);
  const marginFraction = s(input.safetyMarginFraction ?? 0.15);
  const fixedMargin = s(input.fixedMargin ?? 5);

  let horizontal = 0;
  if (rode > vertical) horizontal = Math.sqrt(rode * rode - vertical * vertical);
  else warnings.push({ kind: 'insufficientRode', value: vertical, message: `Chaîne insuffisante : la hauteur davier → fond est de ${vertical.toFixed(1)} m.` });

  const scope = vertical > 0 ? rode / vertical : Infinity;
  if (rode > vertical && scope < RECOMMENDED_MIN_SCOPE) {
    warnings.push({ kind: 'shortScope', value: scope, message: `Touage faible (${scope.toFixed(1)}:1). Recommandé : 3:1 minimum en chaîne, 5:1 par vent fort.` });
  }
  const raw = (horizontal + deviceToBow) * (1 + marginFraction) + fixedMargin;
  return { verticalHeight: vertical, horizontalReach: horizontal, scopeRatio: scope, radius: Math.max(Math.ceil(raw - 1e-9), 1), warnings };
}

// ───────────────────────────── Surveillance ─────────────────────────────

export const DEFAULT_CONFIG = Object.freeze({
  warningFraction: 0.85,
  warningHysteresis: 0.03,
  maxHorizontalAccuracy: 30,
  fixLossTimeout: 60,
  requiredConsecutiveOutside: 2,
  maxSampleAge: 15,
});

export function makeConfig(anchor, radius, overrides = {}) {
  return { ...DEFAULT_CONFIG, ...overrides, anchor: { ...anchor }, radius };
}

const clamp01 = (v) => Math.min(Math.max(v, 0), 1);
export const warningEnterDistance = (c) => (c.warningFraction == null ? null : c.radius * clamp01(c.warningFraction));
export const warningExitDistance = (c) =>
  c.warningFraction == null ? null : c.radius * Math.max(0, clamp01(c.warningFraction) - Math.max(c.warningHysteresis, 0));

export function reasonTitle(r) {
  return { dragging: "DÉRAPAGE DE L'ANCRE", poorAccuracy: 'PRÉCISION GPS DÉGRADÉE', signalLost: 'SIGNAL GPS PERDU' }[r.kind];
}

export function reasonDetail(r) {
  switch (r.kind) {
    case 'dragging': return `Distance à l'ancre ${r.distance.toFixed(0)} m (rayon ${r.radius.toFixed(0)} m).`;
    case 'poorAccuracy': return `Précision ±${r.accuracy.toFixed(0)} m depuis ${r.duration.toFixed(0)} s : surveillance non fiable.`;
    case 'signalLost': return `Aucune position depuis ${r.duration.toFixed(0)} s.`;
    default: return '';
  }
}

/** Échantillon : { latitude, longitude, accuracy, timestamp (ms), speed?, course? } */
export const isValidSample = (s) =>
  s != null && isValidCoordinate(s) && Number.isFinite(s.accuracy) && s.accuracy >= 0 && Number.isFinite(s.timestamp);

/**
 * Machine à états (temps en millisecondes, durées de configuration en secondes).
 * 1. Fix invalide, trop ancien ou trop imprécis : jamais utilisé pour la distance.
 * 2. Sortie confirmée après N fix hors cercle, ou immédiate si distance − précision > rayon.
 * 3. Pas de fix exploitable pendant fixLossTimeout → alarme précision / perte de signal.
 * 4. Alarme verrouillée jusqu'à acquittement (sourdine si la condition persiste).
 */
export class AnchorAlarmEvaluator {
  constructor(configuration, armedAt) {
    this.configuration = configuration;
    this.armedAt = armedAt;
    this.zone = 'unknown';
    this.lastDistance = null;
    this.lastBearing = null;
    this.lastAccuracy = null;
    this.lastGoodFixDate = null;
    this.maxDistance = 0;
    this.latchedReason = null;
    this.snoozedUntil = null;
    this.alarmCount = 0;
    this.consecutiveOutside = 0;
    this.poorAccuracySince = null;
    this.lastPoorAccuracy = null;
    this.wasInFixLoss = false;
  }

  ingest(sample, now) {
    const events = [];
    const c = this.configuration;
    if (!isValidSample(sample) || (now - sample.timestamp) / 1000 > c.maxSampleAge) {
      return this.#evaluate(now, events);
    }
    if (sample.accuracy > c.maxHorizontalAccuracy) {
      if (this.poorAccuracySince == null) this.poorAccuracySince = sample.timestamp;
      this.lastPoorAccuracy = sample.accuracy;
      this.lastAccuracy = sample.accuracy;
      return this.#evaluate(now, events);
    }

    if (this.wasInFixLoss) events.push({ type: 'fixRecovered' });
    this.wasInFixLoss = false;
    this.poorAccuracySince = null;
    this.lastPoorAccuracy = null;
    this.lastGoodFixDate = Math.max(this.lastGoodFixDate ?? sample.timestamp, sample.timestamp);
    this.lastAccuracy = sample.accuracy;

    const inv = vincentyInverse(c.anchor, sample);
    const d = inv ? inv.distance : haversineDistance(c.anchor, sample);
    this.lastDistance = d;
    this.lastBearing = d > 0.01 ? (inv ? inv.initialBearing : sphericalBearing(c.anchor, sample)) : null;
    this.maxDistance = Math.max(this.maxDistance, d);

    if (d > c.radius) this.consecutiveOutside += 1; else this.consecutiveOutside = 0;
    const certainlyOutside = d - sample.accuracy > c.radius;
    const confirmed = certainlyOutside || this.consecutiveOutside >= Math.max(1, c.requiredConsecutiveOutside);

    let newZone;
    const enter = warningEnterDistance(c), exit = warningExitDistance(c);
    if (confirmed) newZone = 'outside';
    else if (d > c.radius) newZone = 'warning';
    else if (enter != null && exit != null) {
      const already = this.zone === 'warning' || this.zone === 'outside';
      newZone = d > (already ? exit : enter) ? 'warning' : 'inside';
    } else newZone = 'inside';

    if (newZone === 'warning' && (this.zone === 'inside' || this.zone === 'unknown')) events.push({ type: 'enteredWarning' });
    if (newZone === 'inside' && (this.zone === 'warning' || this.zone === 'outside')) events.push({ type: 'leftWarning' });
    this.zone = newZone;
    return this.#evaluate(now, events);
  }

  tick(now) { return this.#evaluate(now, []); }

  acknowledge(now, snoozeSeconds) {
    const events = [];
    if (this.latchedReason) {
      if (this.#currentCondition(now) == null) {
        this.latchedReason = null;
        this.snoozedUntil = null;
        events.push({ type: 'alarmCleared' });
      } else {
        this.snoozedUntil = now + Math.max(1, snoozeSeconds) * 1000;
        events.push({ type: 'alarmSnoozed', until: this.snoozedUntil });
      }
    }
    return this.#evaluate(now, events);
  }

  updateConfiguration(cfg) {
    this.configuration = cfg;
    this.consecutiveOutside = 0;
    if (this.zone === 'outside' || this.zone === 'warning') this.zone = 'unknown';
    this.maxDistance = 0;
  }

  #currentCondition(now) {
    const c = this.configuration;
    if (this.zone === 'outside' && this.lastDistance != null) {
      return { kind: 'dragging', distance: this.lastDistance, radius: c.radius };
    }
    if (c.fixLossTimeout == null) return null;
    const elapsed = (now - (this.lastGoodFixDate ?? this.armedAt)) / 1000;
    if (!(elapsed > c.fixLossTimeout)) return null;
    if (this.lastPoorAccuracy != null && this.poorAccuracySince != null) {
      return { kind: 'poorAccuracy', accuracy: this.lastPoorAccuracy, duration: (now - this.poorAccuracySince) / 1000 };
    }
    return { kind: 'signalLost', duration: elapsed };
  }

  #evaluate(now, events) {
    const condition = this.#currentCondition(now);
    if (condition && condition.kind !== 'dragging') this.wasInFixLoss = true;

    if (condition) {
      if (!this.latchedReason) {
        this.alarmCount += 1;
        events.push({ type: 'alarmTriggered', reason: condition });
      }
      this.latchedReason = condition;
    }
    if (this.snoozedUntil != null && now >= this.snoozedUntil) {
      this.snoozedUntil = null;
      if (condition) events.push({ type: 'alarmResumed', reason: condition });
      else if (this.latchedReason) {
        this.latchedReason = null;
        events.push({ type: 'alarmCleared' });
      }
    }
    const sounding = this.latchedReason != null && this.snoozedUntil == null;
    return {
      timestamp: now,
      zone: this.zone,
      distance: this.lastDistance,
      bearingFromAnchor: this.lastBearing,
      lastAccuracy: this.lastAccuracy,
      lastGoodFixDate: this.lastGoodFixDate,
      maxDistance: this.maxDistance,
      activeCondition: condition,
      latchedReason: this.latchedReason,
      snoozedUntil: this.snoozedUntil,
      shouldSoundAlarm: sounding,
      shouldSoundWarning: this.configuration.warningFraction != null && !sounding && events.some((e) => e.type === 'enteredWarning'),
      events,
    };
  }

  /** État sérialisable (reprise après rechargement de la page). */
  toJSON() {
    const { configuration, armedAt, zone, lastDistance, lastBearing, lastAccuracy, lastGoodFixDate, maxDistance,
      latchedReason, snoozedUntil, alarmCount, consecutiveOutside, poorAccuracySince, lastPoorAccuracy, wasInFixLoss } = this;
    return { configuration, armedAt, zone, lastDistance, lastBearing, lastAccuracy, lastGoodFixDate, maxDistance,
      latchedReason, snoozedUntil, alarmCount, consecutiveOutside, poorAccuracySince, lastPoorAccuracy, wasInFixLoss };
  }

  static fromJSON(o) {
    const e = new AnchorAlarmEvaluator(o.configuration, o.armedAt);
    for (const k of Object.keys(o)) if (k !== 'configuration' && k !== 'armedAt') e[k] = o[k];
    return e;
  }
}

// ───────────────────────────── Dérive ─────────────────────────────

/** Vitesse radiale (m/s, > 0 = s'éloigne de l'ancre) par régression linéaire sur une fenêtre glissante. */
export class DriftAnalyzer {
  constructor(windowSeconds = 180, minPoints = 5) {
    this.window = windowSeconds * 1000;
    this.minPoints = minPoints;
    this.points = [];
  }
  add(dist, t) {
    this.points.push({ d: dist, t });
    const cut = t - this.window;
    while (this.points.length && this.points[0].t < cut) this.points.shift();
  }
  reset() { this.points = []; }
  get radialSpeed() {
    const n = this.points.length;
    if (n < this.minPoints) return null;
    const t0 = this.points[0].t;
    const span = (this.points[n - 1].t - t0) / 1000;
    if (span < 20) return null;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const p of this.points) { const x = (p.t - t0) / 1000; sx += x; sy += p.d; sxx += x * x; sxy += x * p.d; }
    const den = n * sxx - sx * sx;
    return den === 0 ? null : (n * sxy - sx * sy) / den;
  }
  /** Temps estimé (s) avant franchissement du rayon, si le bateau s'éloigne. */
  timeToCross(radius) {
    const v = this.radialSpeed;
    const last = this.points[this.points.length - 1];
    if (v == null || v <= 0.01 || !last || last.d >= radius) return null;
    return (radius - last.d) / v;
  }
}

/** Garde un point si ≥ minInterval s ou ≥ minDistance m depuis le dernier retenu. */
export function shouldKeepTrackPoint(last, p, minIntervalS = 5, minDistanceM = 2) {
  if (!last) return true;
  return (p.timestamp - last.timestamp) / 1000 >= minIntervalS || haversineDistance(last, p) >= minDistanceM;
}

// ───────────────────────────── Export ─────────────────────────────

const xml = (s) => String(s).replace(/[<>&'"]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[ch]));
const iso = (t) => new Date(t).toISOString();

/** L : libellés traduits facultatifs { anchorage, anchor, desc, swing }. */
export function exportGPX(session, L = {}) {
  const a = session.anchor;
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="AnchorWatch Web" xmlns="http://www.topografix.com/GPX/1/1">',
    `  <metadata><name>${xml(session.name ?? L.anchorage ?? 'Mouillage')}</name><time>${iso(session.droppedAt)}</time></metadata>`,
    `  <wpt lat="${a.latitude.toFixed(7)}" lon="${a.longitude.toFixed(7)}"><time>${iso(session.droppedAt)}</time><name>${xml(L.anchor ?? 'Ancre')}</name>` +
      `<desc>${xml(L.desc ?? `Rayon ${session.radius} m, chaîne ${session.rodeLength ?? '?'} m`)}</desc></wpt>`,
    `  <trk><name>${xml(L.swing ?? 'Évitage')}</name><trkseg>`,
  ];
  for (const p of session.track ?? []) {
    lines.push(`    <trkpt lat="${p.latitude.toFixed(7)}" lon="${p.longitude.toFixed(7)}"><time>${iso(p.timestamp)}</time>` +
      `<hdop>${(p.accuracy / 5).toFixed(1)}</hdop></trkpt>`);
  }
  lines.push('  </trkseg></trk>', '</gpx>', '');
  return lines.join('\n');
}

export function exportCSV(session) {
  const rows = ['timestamp,latitude,longitude,accuracy_m,distance_m'];
  for (const p of session.track ?? []) {
    rows.push([iso(p.timestamp), p.latitude.toFixed(7), p.longitude.toFixed(7), p.accuracy.toFixed(1),
      (p.distance ?? distance(session.anchor, p)).toFixed(1)].join(','));
  }
  return rows.join('\n') + '\n';
}

export const exportJSON = (session) => JSON.stringify(session, null, 2);

export function suggestedFileName(session, ext) {
  const d = new Date(session.droppedAt);
  const pad = (n) => String(n).padStart(2, '0');
  return `AnchorWatch_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}.${ext}`;
}
