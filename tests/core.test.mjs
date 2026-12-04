// node --test WebApp/tests
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../core.js';

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} ${a} ≠ ${b} (±${eps})`);
const flinders = { latitude: -37.95103342, longitude: 144.42486789 };
const buninyong = { latitude: -37.65282114, longitude: 143.92649554 };

test('Vincenty inverse : cas de référence Flinders Peak → Buninyong', () => {
  const r = C.vincentyInverse(flinders, buninyong);
  near(r.distance, 54972.271, 0.01);
  near(r.initialBearing, 306.868158, 1e-4);
  near(r.finalBearing, 307.173631, 1e-4);
});

test('Vincenty direct : cas de référence', () => {
  const p = C.destination(flinders, 54972.271, 306.868158);
  near(p.latitude, buninyong.latitude, 1e-7);
  near(p.longitude, buninyong.longitude, 1e-7);
});

test('aller-retour destination / distance / azimut', () => {
  for (const o of [{ latitude: 0, longitude: 0 }, { latitude: 43.29, longitude: 5.37 }, { latitude: 64.1, longitude: -21.9 }]) {
    for (let b = 0; b < 360; b += 45) {
      for (const d of [1, 10, 50, 200]) {
        const p = C.destination(o, d, b);
        near(C.distance(o, p), d, 1e-4);
        near(Math.abs(C.angularDifference(b, C.initialBearing(o, p))), 0, Math.max(1e-5, (0.001 / d) * 180 / Math.PI));
      }
    }
  }
});

test('Haversine proche de Vincenty à l’échelle du mouillage', () => {
  const a = { latitude: 47.3, longitude: -2.5 };
  for (const d of [5, 30, 80, 250]) near(C.haversineDistance(a, C.destination(a, d, 37)), d, d * 0.005);
});

test('décalage local et antiméridien', () => {
  const o = { latitude: 48.38, longitude: -4.49 };
  const { east, north } = C.localOffset(o, C.offset(o, 12, -30));
  near(east, 12, 1e-3); near(north, -30, 1e-3);
  const p = C.destination({ latitude: -17, longitude: 179.9999 }, 100, 90);
  assert.ok(p.longitude < -179.99);
});

test('normalisations', () => {
  assert.equal(C.normalizeDegrees(-90), 270);
  assert.equal(C.normalizeDegrees(720), 0);
  near(C.normalizeLongitude(190), -170, 1e-12);
  near(C.angularDifference(350, 10), 20, 1e-12);
  near(C.angularDifference(10, 350), -20, 1e-12);
});

test('position de l’étrave', () => {
  const dev = { latitude: 45, longitude: -3 };
  const bow = C.bowPosition(dev, 90, 8);
  near(C.distance(dev, bow), 8, 1e-3);
  near(C.initialBearing(dev, bow), 90, 1e-3);
});

test('rayon d’évitage calculé', () => {
  const r = C.computeSwingRadius({ rodeLength: 40, soundedDepth: 6, bowHeight: 1, safetyMarginFraction: 0.15, fixedMargin: 5 });
  // √(40² − 7²) = 39,38 ; ×1,15 + 5 = 50,29 → 51
  assert.equal(r.radius, 51);
  assert.equal(r.warnings.length, 0);
  const short = C.computeSwingRadius({ rodeLength: 15, soundedDepth: 6, bowHeight: 1 });
  assert.ok(short.warnings.some((w) => w.kind === 'shortScope'));
  const none = C.computeSwingRadius({ rodeLength: 5, soundedDepth: 6, bowHeight: 1 });
  assert.ok(none.warnings.some((w) => w.kind === 'insufficientRode'));
});

// ── Surveillance ──
const anchor = { latitude: 47.0, longitude: -3.0 };
const T0 = 1_700_000_000_000;
const at = (d, bearing = 90, acc = 5, t = T0) => ({ ...C.destination(anchor, d, bearing), accuracy: acc, timestamp: t });
const mk = (o = {}) => new C.AnchorAlarmEvaluator(C.makeConfig(anchor, 40, o), T0);

test('dans le cercle puis pré-alarme avec hystérésis', () => {
  const e = mk();
  assert.equal(e.ingest(at(10), T0).zone, 'inside');
  const w = e.ingest(at(35, 90, 5, T0 + 1000), T0 + 1000);
  assert.equal(w.zone, 'warning');
  assert.ok(w.shouldSoundWarning);
  // 33 m > seuil de sortie (40 × 0,82 = 32,8) : reste en pré-alarme, sans nouveau bip
  const s = e.ingest(at(33, 90, 5, T0 + 2000), T0 + 2000);
  assert.equal(s.zone, 'warning');
  assert.ok(!s.shouldSoundWarning);
  assert.equal(e.ingest(at(30, 90, 5, T0 + 3000), T0 + 3000).zone, 'inside');
});

test('sortie confirmée après 2 positions (précision 10 m)', () => {
  const e = mk();
  const a1 = e.ingest(at(45, 90, 10), T0);
  assert.equal(a1.zone, 'warning');
  assert.ok(!a1.shouldSoundAlarm);
  const a2 = e.ingest(at(46, 90, 10, T0 + 1000), T0 + 1000);
  assert.equal(a2.zone, 'outside');
  assert.ok(a2.shouldSoundAlarm);
  assert.equal(a2.latchedReason.kind, 'dragging');
});

test('sortie certaine : alarme immédiate', () => {
  const e = mk();
  const a = e.ingest(at(60, 90, 5), T0);
  assert.equal(a.zone, 'outside');
  assert.ok(a.shouldSoundAlarm);
});

test('un saut GPS isolé ne déclenche pas l’alarme', () => {
  const e = mk();
  e.ingest(at(20), T0);
  assert.ok(!e.ingest(at(44, 90, 10, T0 + 1000), T0 + 1000).shouldSoundAlarm);
  assert.ok(!e.ingest(at(20, 90, 5, T0 + 2000), T0 + 2000).shouldSoundAlarm);
});

test('perte de signal après le délai', () => {
  const e = mk();
  e.ingest(at(10), T0);
  assert.ok(!e.tick(T0 + 59_000).shouldSoundAlarm);
  const a = e.tick(T0 + 61_000);
  assert.ok(a.shouldSoundAlarm);
  assert.equal(a.latchedReason.kind, 'signalLost');
});

test('précision dégradée prolongée', () => {
  const e = mk();
  e.ingest(at(10), T0);
  for (let s = 1; s <= 62; s++) e.ingest(at(10, 90, 80, T0 + s * 1000), T0 + s * 1000);
  const a = e.tick(T0 + 62_000);
  assert.equal(a.latchedReason.kind, 'poorAccuracy');
});

test('positions trop anciennes ignorées', () => {
  const e = mk();
  const a = e.ingest(at(60, 90, 5, T0 - 20_000), T0);
  assert.equal(a.zone, 'unknown');
  assert.equal(a.distance, null);
});

test('alarme verrouillée, sourdine puis reprise, puis levée', () => {
  const e = mk();
  e.ingest(at(60), T0);
  // retour dans le cercle : l'alarme reste verrouillée
  const back = e.ingest(at(10, 90, 5, T0 + 1000), T0 + 1000);
  assert.ok(back.shouldSoundAlarm);
  // acquittement sans condition : levée
  const ack = e.acknowledge(T0 + 2000, 120);
  assert.ok(!ack.shouldSoundAlarm);
  assert.equal(ack.latchedReason, null);

  // nouvelle sortie, acquittement pendant la condition : sourdine
  e.ingest(at(60, 90, 5, T0 + 3000), T0 + 3000);
  const sn = e.acknowledge(T0 + 4000, 60);
  assert.ok(!sn.shouldSoundAlarm);
  assert.ok(sn.snoozedUntil);
  e.ingest(at(61, 90, 5, T0 + 30_000), T0 + 30_000);
  const resumed = e.tick(T0 + 64_001);
  assert.ok(resumed.shouldSoundAlarm);
  assert.ok(resumed.events.some((x) => x.type === 'alarmResumed'));
});

test('sérialisation de l’évaluateur', () => {
  const e = mk();
  e.ingest(at(35), T0);
  const r = C.AnchorAlarmEvaluator.fromJSON(JSON.parse(JSON.stringify(e)));
  assert.equal(r.zone, 'warning');
  assert.equal(r.ingest(at(60, 90, 5, T0 + 1000), T0 + 1000).zone, 'outside');
});

test('analyse de dérive', () => {
  const d = new C.DriftAnalyzer(180, 5);
  for (let s = 0; s <= 60; s += 5) d.add(10 + 0.1 * s, T0 + s * 1000);
  near(d.radialSpeed, 0.1, 1e-9);
  near(d.timeToCross(40), (40 - 16) / 0.1, 1e-6);
});

test('exports GPX et CSV', () => {
  const session = { anchor, radius: 40, rodeLength: 30, droppedAt: T0, track: [at(10), at(12, 90, 5, T0 + 5000)] };
  const gpx = C.exportGPX(session);
  assert.match(gpx, /<wpt lat="47.0000000" lon="-3.0000000">/);
  assert.equal((gpx.match(/<trkpt /g) || []).length, 2);
  const csv = C.exportCSV(session).trim().split('\n');
  assert.equal(csv.length, 3);
  assert.match(csv[1], /,10\.0$/);
  assert.match(C.suggestedFileName(session, 'gpx'), /^AnchorWatch_\d{4}-\d{2}-\d{2}_\d{4}\.gpx$/);
});
