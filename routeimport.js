// Vigie — lecture des routes exportées par d'autres logiciels (Weather4D, TimeZero, Navionics, OpenCPN…).
// Formats : GPX (route, trace ou points), KML / KMZ (Google Earth), RTZ (IEC 61174, ECDIS).
// Résultat : [{ name, pts: [{ lat, lon, name?, t? }] }], t = heure prévue (ms) quand le fichier la donne.

const kids = (el, tag) => [...el.children].filter((c) => c.localName === tag);
const kid = (el, tag) => kids(el, tag)[0] ?? null;
const txt = (el, tag) => kid(el, tag)?.textContent.trim() || '';
const all = (root, tag) => [...root.getElementsByTagNameNS('*', tag)];
const time = (s) => { const v = Date.parse(s); return Number.isFinite(v) ? v : undefined; };
const okPt = (p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && (p.lat || p.lon);

function gpxPt(el) {
  const p = { lat: +el.getAttribute('lat'), lon: +el.getAttribute('lon') };
  const n = txt(el, 'name'); if (n) p.name = n;
  const t = time(txt(el, 'time')); if (t) p.t = t;
  return p;
}
function parseGPX(doc) {
  const out = [];
  for (const r of all(doc, 'rte')) out.push({ name: txt(r, 'name'), pts: kids(r, 'rtept').map(gpxPt) });
  if (!out.length) {
    for (const tr of all(doc, 'trk')) out.push({ name: txt(tr, 'name'), pts: kids(tr, 'trkseg').flatMap((s) => kids(s, 'trkpt').map(gpxPt)) });
  }
  if (!out.length) {
    const w = kids(doc.documentElement, 'wpt').map(gpxPt);
    if (w.length) out.push({ name: txt(doc.documentElement, 'name') || txt(kid(doc.documentElement, 'metadata') ?? doc.documentElement, 'name'), pts: w });
  }
  return out;
}

const kmlCoords = (s) => s.trim().split(/\s+/).map((c) => { const [lon, lat] = c.split(',').map(Number); return { lat, lon }; });
function parseKML(doc) {
  const docName = txt(all(doc, 'Document')[0] ?? doc.documentElement, 'name');
  const marks = all(doc, 'Placemark');
  // Points horodatés (un point par heure d'un routage) : ils donnent l'heure de passage, on les préfère.
  const points = [];
  for (const m of marks) {
    const pt = all(m, 'Point')[0];
    if (!pt) continue;
    const [p] = kmlCoords(txt(pt, 'coordinates'));
    if (!p) continue;
    const n = txt(m, 'name'); if (n) p.name = n;
    const ts = all(m, 'TimeStamp')[0];
    const t = ts && time(txt(ts, 'when')); if (t) p.t = t;
    points.push(p);
  }
  const timed = points.filter((p) => p.t);
  if (timed.length >= 2) return [{ name: docName, pts: timed.sort((a, b) => a.t - b.t) }];
  const out = [];
  for (const m of marks) {
    for (const ls of all(m, 'LineString')) out.push({ name: txt(m, 'name') || docName, pts: kmlCoords(txt(ls, 'coordinates')) });
    for (const tr of all(m, 'Track')) { // gx:Track : <when> et <gx:coord> « lon lat alt »
      const whens = kids(tr, 'when').map((w) => time(w.textContent.trim()));
      const pts = kids(tr, 'coord').map((c, k) => { const [lon, lat] = c.textContent.trim().split(/\s+/).map(Number); return whens[k] ? { lat, lon, t: whens[k] } : { lat, lon }; });
      out.push({ name: txt(m, 'name') || docName, pts });
    }
  }
  if (!out.length && points.length >= 2) out.push({ name: docName, pts: points });
  return out;
}

function parseRTZ(doc) {
  const info = all(doc, 'routeInfo')[0];
  const sched = new Map();
  // Horaire « calculé » de préférence, sinon le premier horaire manuel.
  const sch = all(doc, 'calculated')[0] ?? all(doc, 'manual')[0];
  if (sch) for (const e of kids(sch, 'scheduleElement')) sched.set(e.getAttribute('waypointId'), time(e.getAttribute('eta') || e.getAttribute('etd') || ''));
  const pts = all(doc, 'waypoint').map((w) => {
    const pos = kid(w, 'position');
    const p = { lat: +pos?.getAttribute('lat'), lon: +pos?.getAttribute('lon') };
    const n = w.getAttribute('name'); if (n) p.name = n;
    const t = sched.get(w.getAttribute('id')); if (t) p.t = t;
    return p;
  });
  return [{ name: info?.getAttribute('routeName') || '', pts }];
}

/** Premier fichier .kml d'une archive KMZ (zip), décompressé par le navigateur. */
async function unzipKml(buf) {
  const v = new DataView(buf);
  let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('zip');
  let o = v.getUint32(e + 16, true);
  const n = v.getUint16(e + 10, true);
  for (let k = 0; k < n; k++) {
    const method = v.getUint16(o + 10, true), size = v.getUint32(o + 20, true);
    const nl = v.getUint16(o + 28, true), xl = v.getUint16(o + 30, true), cl = v.getUint16(o + 32, true);
    const lho = v.getUint32(o + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, o + 46, nl));
    o += 46 + nl + xl + cl;
    if (!/\.kml$/i.test(name)) continue;
    const start = lho + 30 + v.getUint16(lho + 26, true) + v.getUint16(lho + 28, true);
    const data = new Uint8Array(buf, start, size);
    if (method === 0) return new TextDecoder().decode(data);
    if (method !== 8) throw new Error('zip');
    const s = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(s).text();
  }
  throw new Error('kmz');
}

/** Lit un fichier et renvoie ses routes (points valides seulement, au moins 2 par route). */
export async function readRouteFile(file) {
  let text;
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (head[0] === 0x50 && head[1] === 0x4b) text = await unzipKml(await file.arrayBuffer()); // « PK » : KMZ
  else text = await file.text();
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('xml');
  const root = doc.documentElement.localName.toLowerCase();
  const routes = root === 'gpx' ? parseGPX(doc) : root === 'kml' ? parseKML(doc) : root === 'route' ? parseRTZ(doc) : [];
  return routes
    .map((r) => ({ name: r.name, pts: r.pts.filter(okPt).map((p) => ({ ...p, lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6) })) }))
    .filter((r) => r.pts.length >= 2);
}

/**
 * Simplifie une route (Douglas-Peucker) : garde les changements de cap, retire les points
 * alignés à moins de `tol` mètres de la route simplifiée. Tolérance doublée jusqu'à `max` points.
 */
export function simplifyRoute(pts, tol = 200, max = 60) {
  if (pts.length <= 2) return pts;
  const lat0 = (pts.reduce((s, p) => s + p.lat, 0) / pts.length) * Math.PI / 180;
  const xy = pts.map((p) => [p.lon * 111320 * Math.cos(lat0), p.lat * 110540]);
  const segDist = (p, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const u = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    return Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy);
  };
  const run = (eps) => {
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      let dmax = 0, idx = -1;
      for (let i = a + 1; i < b; i++) { const d = segDist(xy[i], xy[a], xy[b]); if (d > dmax) { dmax = d; idx = i; } }
      if (dmax > eps) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
    }
    return pts.filter((_, i) => keep[i]);
  };
  let out = run(tol);
  while (out.length > max) { tol *= 2; out = run(tol); }
  return out;
}
