// Aide-mémoire du navigateur : balisage (AISM région A — Europe, Afrique, Asie sauf Japon/Corée/Philippines),
// feux et marques des navires, signaux sonores, règles de barre (RIPAM / COLREG), mouillage, VHF.
// Schémas en SVG intégré : tout fonctionne hors ligne. Textes : lang/*.js (clés m.*, lat.*, car.*…).
import { t as T, i18n } from './i18n.js';

const C = { R: '#e02b2b', G: '#22a447', Y: '#f5c518', B: '#151515', W: '#ffffff', Bu: '#2463eb' };

// ───────────── Bouées ─────────────

function topmark(kind, x, y) {
  const ol = 'stroke="#e6edf5" stroke-width="1.3"'; // contour clair : voyants noirs lisibles sur fond sombre
  const t = (pts, fill) => `<polygon points="${pts}" fill="${fill}" ${ol}/>`;
  const up = (cy, f = C.B) => t(`${x - 11},${cy + 9} ${x + 11},${cy + 9} ${x},${cy - 9}`, f);
  const down = (cy, f = C.B) => t(`${x - 11},${cy - 9} ${x + 11},${cy - 9} ${x},${cy + 9}`, f);
  switch (kind) {
    case 'cyl-R': return `<rect x="${x - 10}" y="${y - 10}" width="20" height="20" fill="${C.R}"/>`;
    case 'cone-G': return up(y, C.G);
    case 'N': return up(y - 10) + up(y + 12);
    case 'S': return down(y - 10) + down(y + 12);
    case 'E': return up(y - 10) + down(y + 10);   // bases opposées : losange
    case 'W': return down(y - 10) + up(y + 12);   // pointes réunies : sablier
    case '2balls': return `<circle cx="${x}" cy="${y - 10}" r="9" fill="${C.B}" ${ol}/><circle cx="${x}" cy="${y + 11}" r="9" fill="${C.B}" ${ol}/>`;
    case 'ball-R': return `<circle cx="${x}" cy="${y}" r="10" fill="${C.R}"/>`;
    case 'X': return `<path d="M${x - 10} ${y - 10}L${x + 10} ${y + 10}M${x + 10} ${y - 10}L${x - 10} ${y + 10}" stroke="${C.Y}" stroke-width="6"/>`;
    case '+': return `<path d="M${x} ${y - 12}V${y + 12}M${x - 12} ${y}H${x + 12}" stroke="${C.Y}" stroke-width="6"/>`;
    default: return '';
  }
}

/** Bouée charpente. bands : couleurs de haut en bas ; vbands : bandes verticales. */
function buoy({ bands = [], vbands = null, top, light, label }) {
  const id = 'b' + Math.random().toString(36).slice(2, 8);
  const body = 'M38 62 L62 62 L70 140 L30 140 Z';
  let fill = '';
  if (vbands) {
    const w = 40 / vbands.length;
    fill = vbands.map((c, i) => `<rect x="${30 + i * w}" y="60" width="${w + 0.5}" height="82" fill="${c}"/>`).join('');
  } else {
    const h = 78 / bands.length;
    fill = bands.map((c, i) => `<rect x="25" y="${62 + i * h}" width="50" height="${h + 0.5}" fill="${c}"/>`).join('');
  }
  const glow = light ? `<circle cx="50" cy="57" r="5" fill="${light.c}" filter="url(#${id}g)"/><circle cx="50" cy="57" r="2.5" fill="${light.c}"/>` : '';
  return `<figure class="fig buoy"><svg viewBox="0 0 100 168" width="100" height="168" aria-hidden="true">
    <defs><clipPath id="${id}"><path d="${body}"/></clipPath>
      <filter id="${id}g" x="-150%" y="-150%" width="400%" height="400%"><feGaussianBlur stdDeviation="3"/></filter></defs>
    <line x1="50" y1="12" x2="50" y2="62" stroke="#888" stroke-width="3"/>
    ${topmark(top, 50, 30)}
    ${glow}
    <g clip-path="url(#${id})">${fill}</g>
    <path d="${body}" fill="none" stroke="#000" stroke-opacity=".5" stroke-width="1.5"/>
    <path d="M14 146 Q32 138 50 146 T86 146" fill="none" stroke="#4aa3df" stroke-width="3"/>
  </svg>${label ? `<figcaption>${label}</figcaption>` : ''}</figure>`;
}

// ───────────── Rythmes des feux ─────────────

/** Bande temporelle : segments [allumé, éteint, allumé…] en secondes, répétés sur `total` s. */
function rhythm(segments, color, total) {
  const period = segments.reduce((a, b) => a + b, 0), W = 300, k = W / total;
  let x = 0, out = '', on = true;
  while (x < total - 1e-6) {
    for (const s of segments) {
      if (x >= total) break;
      const w = Math.min(s, total - x);
      if (on && w > 0) out += `<rect x="${x * k}" y="4" width="${Math.max(2, w * k)}" height="16" rx="2" fill="${color}"/>`;
      x += s; on = !on;
    }
    if (segments.length % 2) on = true;
  }
  const ticks = Array.from({ length: Math.floor(total) + 1 }, (_, i) => `<line x1="${i * k}" y1="22" x2="${i * k}" y2="${i % 5 ? 25 : 28}" stroke="#7d8da1"/>`).join('');
  return `<svg class="rhythm" viewBox="0 0 ${W} 30" preserveAspectRatio="none" aria-hidden="true">
    <rect width="${W}" height="24" rx="4" fill="#05080d"/>${out}${ticks}</svg>`;
}

// ───────────── Feux de navigation (vue de dessus) ─────────────

function sector(cx, cy, r, fromDeg, toDeg, color) {
  const p = (d) => [cx + r * Math.sin((d * Math.PI) / 180), cy - r * Math.cos((d * Math.PI) / 180)];
  const [x1, y1] = p(fromDeg), [x2, y2] = p(toDeg);
  const large = ((toDeg - fromDeg + 360) % 360) > 180 ? 1 : 0;
  return `<path d="M${cx} ${cy} L${x1} ${y1} A${r} ${r} 0 ${large} 1 ${x2} ${y2} Z" fill="${color}" fill-opacity=".28" stroke="${color}" stroke-opacity=".7"/>`;
}
function topView({ mast = true, tricolor = false, caption }) {
  const cx = 110, cy = 105;
  let s = '';
  if (mast && !tricolor) s += sector(cx, cy, 92, -112.5, 112.5, '#fff');
  s += sector(cx, cy, tricolor ? 82 : 70, 0, 112.5, C.G) + sector(cx, cy, tricolor ? 82 : 70, -112.5, 0, C.R) + sector(cx, cy, tricolor ? 82 : 70, 112.5, 247.5, '#fff');
  const hull = `<path d="M${cx} ${cy - 34} C${cx + 16} ${cy - 14} ${cx + 13} ${cy + 18} ${cx + 10} ${cy + 26} L${cx - 10} ${cy + 26} C${cx - 13} ${cy + 18} ${cx - 16} ${cy - 14} ${cx} ${cy - 34}Z" fill="#3a4a5e" stroke="#cfd8e3"/>`;
  const lbl = (x, y, t, c = '#dfe7f0') => `<text x="${x}" y="${y}" fill="${c}" font-size="11" text-anchor="middle">${t}</text>`;
  return `<figure class="fig"><svg viewBox="0 0 220 210" width="220" height="210" aria-hidden="true">
    <rect width="220" height="210" rx="10" fill="#05080d"/>${s}${hull}
    ${mast && !tricolor ? lbl(cx, 12, T('tv.mast')) : ''}
    ${lbl(cx + 70, cy - 6, T('tv.green'), '#6fe08f')}${lbl(cx - 70, cy - 6, T('tv.red'), '#ff7b7b')}
    ${lbl(cx, 204, T('tv.stern'))}
  </svg>${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
}

/** Feux tout horizon superposés, vus de nuit. */
function lights(list, caption) {
  const h = 26 + list.length * 26;
  const dots = list.map((c, i) => `<circle cx="40" cy="${22 + i * 26}" r="8" fill="${C[c] ?? c}"/><circle cx="40" cy="${22 + i * 26}" r="13" fill="${C[c] ?? c}" opacity=".25"/>`).join('');
  return `<figure class="fig"><svg viewBox="0 0 80 ${h}" width="80" height="${h}" aria-hidden="true">
    <rect width="80" height="${h}" rx="10" fill="#05080d"/><line x1="40" y1="8" x2="40" y2="${h - 8}" stroke="#334" stroke-width="2"/>${dots}</svg>
    ${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
}

/** Marques de jour (noires) superposées. */
function shapes(list, caption) {
  const h = 20 + list.length * 30;
  const draw = (k, y) => ({
    ball: `<circle cx="40" cy="${y}" r="11" fill="${C.B}"/>`,
    cyl: `<rect x="30" y="${y - 12}" width="20" height="24" fill="${C.B}"/>`,
    diamond: `<polygon points="40,${y - 13} 52,${y} 40,${y + 13} 28,${y}" fill="${C.B}"/>`,
    coneDown: `<polygon points="28,${y - 11} 52,${y - 11} 40,${y + 11}" fill="${C.B}"/>`,
    coneUp: `<polygon points="28,${y + 11} 52,${y + 11} 40,${y - 11}" fill="${C.B}"/>`,
  }[k]);
  return `<figure class="fig"><svg viewBox="0 0 80 ${h}" width="80" height="${h}" aria-hidden="true">
    <rect width="80" height="${h}" rx="10" fill="#cfe3f3"/><line x1="40" y1="4" x2="40" y2="${h - 4}" stroke="#667" stroke-width="2"/>
    ${list.map((k, i) => draw(k, 22 + i * 30)).join('')}</svg>${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
}

// ───────────── Signaux sonores ─────────────
const snd = (code) => `<span class="snd">${[...code].map((c) => `<i class="${c === 'l' ? 'l' : 's'}"></i>`).join('')}</span>`;

// ───────────── Règles de barre ─────────────
function boat(x, y, hdg, color, label) {
  return `<g transform="translate(${x} ${y}) rotate(${hdg})">
    <path d="M0 -16 C7 -8 7 8 5 13 L-5 13 C-7 8 -7 -8 0 -16Z" fill="${color}" stroke="#fff" stroke-width="1"/>
    <line x1="0" y1="-18" x2="0" y2="-40" stroke="${color}" stroke-width="2.5" marker-end="url(#arr)"/></g>
    ${label ? `<text x="${x}" y="${y + 32}" fill="#dfe7f0" font-size="11" text-anchor="middle">${label}</text>` : ''}`;
}
function sailboat(x, y, hdg, tackSide, color, label) {
  // tackSide : 'bd' = vent reçu à bâbord (bâbord amures) → bôme à tribord
  const boom = tackSide === 'bd' ? 'M0 -4 L10 12' : 'M0 -4 L-10 12';
  return `<g transform="translate(${x} ${y}) rotate(${hdg}) scale(1.5)">
    <path d="M0 -16 C7 -8 7 8 5 13 L-5 13 C-7 8 -7 -8 0 -16Z" fill="${color}" stroke="#fff" stroke-width="1"/>
    <circle cx="0" cy="-4" r="1.8" fill="#fff"/><path d="${boom}" stroke="#fff" stroke-width="2.5"/></g>
    ${label ? `<text x="${x}" y="${y + 38}" fill="#dfe7f0" font-size="11" text-anchor="middle">${label}</text>` : ''}`;
}
const scene = (inner, h = 190) => `<figure class="fig wide"><svg viewBox="0 0 300 ${h}" width="300" height="${h}" aria-hidden="true">
  <defs><marker id="arr" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10z" fill="#dfe7f0"/></marker></defs>
  <rect width="300" height="${h}" rx="10" fill="#0d2a44"/>${inner}</svg></figure>`;
const windArrow = (x) => `<g><line x1="${x}" y1="8" x2="${x}" y2="40" stroke="#9fd3ff" stroke-width="3" marker-end="url(#arr)"/><text x="${x + 8}" y="22" fill="#9fd3ff" font-size="11">${T('ru.wind')}</text></g>`;

// ───────────── Pages ─────────────

const page = (id, icon, html) => ({ id, icon, html, get title() { return T(`m.${id}.t`); }, get sub() { return T(`m.${id}.s`); } });
const card4 = () => T('card8').split(',').filter((_, i) => i % 2 === 0); // N, E, S, O dans la langue

// Tailles minimales de capture, pêche de loisir (France) : arrêté du 26 octobre 2012, annexe I,
// version consolidée du 14 janvier 2026. [clé, nom latin, Atlantique-Manche-mer du Nord, Méditerranée]
// Valeur en cm ; [valeur, clé de note] pour une précision ; null = pas de taille pour cette façade.
const SIZES = {
  fish: [
    ['bar', 'Dicentrarchus labrax', 42, 30], ['daurade', 'Sparus aurata', 23, 23],
    ['lieu', 'Pollachius pollachius', 42, null], ['cabillaud', 'Gadus morhua', 42, null],
    ['maquereau', 'Scomber spp.', [20, 'fs.mdn30'], 18], ['sole', 'Solea spp.', 25, 24],
    ['merlu', 'Merluccius merluccius', 27, 20], ['merlan', 'Merlangius merlangus', 27, null],
    ['turbot', 'Scophthalmus maximus', 30, null], ['barbue', 'Scophthalmus rhombus', 30, null],
    ['plie', 'Pleuronectes platessa', 27, null], ['sar', 'Diplodus sargus', 25, 23],
    ['pageot', 'Pagellus bogaraveo', 40, 33], ['rouget', 'Mullus spp.', 15, 15],
    ['chinchard', 'Trachurus spp.', 15, 15], ['mulet', 'Mugil spp.', 30, null],
    ['congre', 'Conger conger', 60, 60], ['thon', 'Thunnus thynnus', ['fs.tuna', 'fs.tunaNote'], ['fs.tuna', 'fs.tunaNote']],
  ],
  crus: [
    ['homard', 'Homarus gammarus', '9 LC', '30 LT'], ['langouste', 'Palinurus spp.', '11 LC', '9 LC'],
    ['langoustine', 'Nephrops norvegicus', '9 LT', '7 LT'], ['tourteau', 'Cancer pagurus', 15, null],
    ['araignee', 'Maja spp.', 12, null], ['etrille', 'Necora puber', 6.5, null], ['bouquet', 'Palaemon serratus', 5, null],
  ],
  shell: [
    ['stjacques', 'Pecten spp.', 11, 10], ['huitre', 'Magallana gigas', 5, 6], ['moule', 'Mytilus edulis', 4, null],
    ['palourde', 'Ruditapes decussatus', [4, 'fs.jap'], 3.5], ['coque', 'Cerastoderma edule', [2.7, 'fs.baule'], 2.7],
    ['praire', 'Venus verrucosa', 4.3, 2.5], ['ormeau', 'Haliotis spp.', 9, null],
    ['oursin', 'Paracentrotus lividus', [4, 'fs.bzh'], [5, 'fs.etang']], ['petoncle', 'Chlamys spp.', 4, null],
    ['poulpe', 'Octopus vulgaris', '750 g', null],
  ],
};
const sizeCell = (v) => {
  if (v == null) return '<td class="muted">—</td>';
  const [val, note] = Array.isArray(v) ? v : [v, null];
  const txt = typeof val === 'number' ? val.toLocaleString(i18n.locale) : String(val).startsWith('fs.') ? T(val) : val;
  return `<td><b>${txt}</b>${note ? `<br><span class="small muted">${T(note)}</span>` : ''}</td>`;
};
const sizeTable = (rows) => `<table class="tbl sizes">
  <tr><th></th><th>${T('fs.atl')}</th><th>${T('fs.med')}</th></tr>
  ${rows.map(([k, latin, a, m]) => `<tr><td>${T('fs.s.' + k)}<br><i class="small muted">${latin}</i></td>${sizeCell(a)}${sizeCell(m)}</tr>`).join('')}
</table>`;

export const MEMO = [
  page('lateral', '🔴🟢', () => `
      <p class="lead">${T('lat.lead')}</p>
      <div class="figs">
        ${buoy({ bands: [C.R], top: 'cyl-R', light: { c: C.R }, label: T('lat.port') })}
        ${buoy({ bands: [C.G], top: 'cone-G', light: { c: C.G }, label: T('lat.stbd') })}
      </div>
      ${scene(`
        <rect x="110" y="10" width="80" height="16" rx="3" fill="#6b5a3e"/><text x="150" y="22" fill="#fff" font-size="10" text-anchor="middle">${T('lat.harbour')}</text>
        ${[0, 1, 2].map((i) => `<rect x="${92 - i * 4}" y="${44 + i * 46}" width="10" height="16" fill="${C.R}"/><polygon points="${198 + i * 4},${60 + i * 46} ${212 + i * 4},${60 + i * 46} ${205 + i * 4},${44 + i * 46}" fill="${C.G}"/>`).join('')}
        ${boat(150, 160, 0, '#2f80ed', T('lat.entering'))}
      `, 200)}
      <div class="tip">${T('lat.tip')}</div>
      <h3>${T('lat.pref')}</h3>
      <div class="figs">
        ${buoy({ bands: [C.R, C.G, C.R], top: 'cyl-R', light: { c: C.R }, label: T('lat.prefS') })}
        ${buoy({ bands: [C.G, C.R, C.G], top: 'cone-G', light: { c: C.G }, label: T('lat.prefP') })}
      </div>
      <p class="small muted">${T('lat.prefNote')}</p>
      <div class="tip">${T('lat.regionB')}</div>`),

  page('cardinal', '🧭', () => {
    const [n, e, s, w] = card4();
    return `
      <p class="lead">${T('car.lead')}</p>
      <div class="figs four">
        ${buoy({ bands: [C.B, C.Y], top: 'N', light: { c: '#fff' }, label: T('car.N') })}
        ${buoy({ bands: [C.B, C.Y, C.B], top: 'E', light: { c: '#fff' }, label: T('car.E') })}
        ${buoy({ bands: [C.Y, C.B], top: 'S', light: { c: '#fff' }, label: T('car.S') })}
        ${buoy({ bands: [C.Y, C.B, C.Y], top: 'W', light: { c: '#fff' }, label: T('car.W') })}
      </div>
      <div class="tip">${T('car.tip')}</div>
      <h3>${T('car.lightsH')}</h3>
      <table class="tbl">
        <tr><th>${T('car.nN')}</th><td>${T('car.dN')}</td><td>Q · VQ</td></tr>
        <tr><th>${T('car.nE')}</th><td>${T('car.dE')}</td><td>Q(3) 10s · VQ(3) 5s</td></tr>
        <tr><th>${T('car.nS')}</th><td>${T('car.dS')}</td><td>Q(6)+LFl 15s · VQ(6)+LFl 10s</td></tr>
        <tr><th>${T('car.nW')}</th><td>${T('car.dW')}</td><td>Q(9) 15s · VQ(9) 10s</td></tr>
      </table>
      <div class="rh"><span>${n}</span>${rhythm([0.5, 0.5], '#fff', 15)}</div>
      <div class="rh"><span>${e}</span>${rhythm([0.5, 0.5, 0.5, 0.5, 0.5, 7.5], '#fff', 15)}</div>
      <div class="rh"><span>${s}</span>${rhythm([0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 2, 7], '#fff', 15)}</div>
      <div class="rh"><span>${w}</span>${rhythm([0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 6.5], '#fff', 15)}</div>
      <p class="small muted">${T('car.scale')}</p>`;
  }),

  page('other', '⚠️', () => `
      <div class="figs">
        ${buoy({ bands: [C.B, C.R, C.B], top: '2balls', light: { c: '#fff' }, label: T('om.isol') })}
        ${buoy({ vbands: [C.R, C.W, C.R, C.W], top: 'ball-R', light: { c: '#fff' }, label: T('om.safe') })}
      </div>
      <div class="figs">
        ${buoy({ bands: [C.Y], top: 'X', light: { c: C.Y }, label: T('om.special') })}
        ${buoy({ vbands: [C.Bu, C.Y, C.Bu, C.Y, C.Bu, C.Y], top: '+', light: { c: C.Bu }, label: T('om.new') })}
      </div>
      <div class="tip">${T('om.tip')}</div>`),

  page('rhythms', '💡', () => `
      <p class="lead">${T('rh.lead')}</p>
      ${[
        ['F', 'rh.F', 'rh.Fd', [10, 0]],
        ['Fl', 'rh.Fl', 'rh.Fld', [0.6, 4.4]],
        ['Fl(3)', 'rh.Fl3', 'rh.Fl3d', [0.5, 0.7, 0.5, 0.7, 0.5, 7.1]],
        ['LFl', 'rh.LFl', 'rh.LFld', [2, 8]],
        ['Oc', 'rh.Oc', 'rh.Ocd', [3, 1]],
        ['Iso', 'rh.Iso', 'rh.Isod', [2, 2]],
        ['Q', 'rh.Q', 'rh.Qd', [0.5, 0.5]],
        ['VQ', 'rh.VQ', 'rh.VQd', [0.25, 0.25]],
        ['Mo(A)', 'rh.Mo', null, [0.5, 0.5, 1.5, 5.5]],
        ['Fl(2+1)', 'rh.Fl21', 'rh.Fl21d', [0.5, 0.6, 0.5, 1.5, 0.5, 6.4]],
      ].map(([abbr, name, desc, seg]) => `<div class="rhrow"><div><b>${abbr}</b> ${T(name)}<br><span class="small muted">${desc ? T(desc) : '· —'}</span></div>${rhythm(seg, C.Y, 10)}</div>`).join('')}
      <p class="small muted">${T('rh.scale')}</p>
      <div class="tip">${T('rh.tip')}</div>`),

  page('ships', '🚢', () => `
      <p class="lead">${T('sl.lead')}</p>
      <div class="figs">
        ${topView({ mast: true, caption: T('sl.power') })}
        ${topView({ mast: false, caption: T('sl.sail') })}
      </div>
      <div class="figs">
        ${topView({ mast: false, tricolor: true, caption: T('sl.tri') })}
        ${lights(['W'], T('sl.anch'))}
      </div>
      <div class="tip">${T('sl.tip')}</div>
      <table class="tbl">
        <tr><th>${T('sl.see')}</th><th>${T('sl.is')}</th></tr>
        ${['g', 'r', 'rg', 'w', 'ww'].map((k) => `<tr><td>${T('sl.' + k)}</td><td>${T('sl.' + k + 'd')}</td></tr>`).join('')}
      </table>
      <div class="figs">
        ${shapes(['ball'], T('sl.dayAnch'))}
        ${shapes(['coneDown'], T('sl.motorSail'))}
      </div>`),

  page('special', '🎣', () => `
      <p class="lead">${T('sp.lead')}</p>
      ${[
        [['G', 'W'], ['coneDown', 'coneUp'], 'trawl'],
        [['R', 'W'], ['coneDown', 'coneUp'], 'fish'],
        [['R', 'R'], ['ball', 'ball'], 'nuc'],
        [['R', 'W', 'R'], ['ball', 'diamond', 'ball'], 'ram'],
        [['R', 'R', 'R'], ['cyl'], 'cbd'],
        [['W', 'R'], [], 'pilot'],
        [['W', 'W'], ['diamond'], 'tow'],
        [['R', 'R', 'W'], ['ball', 'ball', 'ball'], 'aground'],
      ].map(([l, s, k]) => {
        const tip = T(`sp.${k}T`) === `sp.${k}T` ? '' : T(`sp.${k}T`);
        return `<div class="pair">
          ${lights(l)}${s.length ? shapes(s) : '<div class="fig-empty"></div>'}
          <div><b>${T('sp.' + k)}</b><br><span class="small">${T(`sp.${k}D`)}</span>${tip ? `<br><span class="small muted">${tip}</span>` : ''}</div></div>`;
      }).join('')}`),

  page('sounds', '🔊', () => `
      <p class="lead">${snd('s')} ${T('so.short')} · ${snd('l')} ${T('so.long')}</p>
      <h3>${T('so.h1')}</h3>
      <table class="tbl">
        ${['s', 'ss', 'sss', 'sssss', 'l', 'lls', 'llss', 'lsls'].map((c) => `<tr><td>${snd(c)}</td><td>${T('so.' + c)}</td></tr>`).join('')}
      </table>
      <h3>${T('so.h2')}</h3>
      <table class="tbl">
        ${['l', 'll', 'lss', 'lsss'].map((c) => `<tr><td>${snd(c)}</td><td>${T('so.f' + c)}</td></tr>`).join('')}
        <tr><td>🔔 5 s</td><td>${T('so.bell', { s: snd('sls') })}</td></tr>
        <tr><td>🔔 3+5+3</td><td>${T('so.aground')}</td></tr>
      </table>
      <div class="tip">${T('so.tip')}</div>`),

  page('rules', '↔️', () => `
      <h3>${T('ru.h1')}</h3>
      <ol class="prio">${[1, 2, 3, 4, 5].map((i) => `<li>${T('ru.p' + i)}</li>`).join('')}</ol>
      <p class="small">${T('ru.p')}</p>
      <h3>${T('ru.h2')}</h3>
      ${scene(`${boat(90, 150, 0, C.R, T('ru.giveway'))}${boat(210, 80, -90, C.G, T('ru.standon'))}
        <text x="150" y="20" fill="#dfe7f0" font-size="12" text-anchor="middle">${T('ru.cross1')}</text>
        <text x="150" y="36" fill="#dfe7f0" font-size="12" text-anchor="middle">${T('ru.cross2')}</text>`)}
      ${scene(`${boat(150, 160, 0, C.R, '')}${boat(150, 50, 180, C.R, '')}
        <text x="150" y="105" fill="#dfe7f0" font-size="12" text-anchor="middle">${T('ru.head')}</text>`, 200)}
      <div class="tip">${T('ru.tip')}</div>
      <h3>${T('ru.h3')}</h3>
      ${scene(`${windArrow(150)}
        ${sailboat(85, 120, 50, 'bd', C.R, T('ru.portTack'))}${sailboat(220, 120, -50, 'td', C.G, T('ru.stbdTack'))}`)}
      ${scene(`${windArrow(40)}
        ${sailboat(125, 62, 100, 'bd', C.R, T('ru.windward'))}${sailboat(175, 128, 100, 'bd', C.G, T('ru.leeward'))}`)}
      <ul class="small">${[1, 2, 3].map((i) => `<li>${T('ru.l' + i)}</li>`).join('')}</ul>
      <div class="tip">${T('ru.tip2')}</div>`),

  page('anchoring', '⚓', () => `
      <h3>${T('an.h1')}</h3>
      <p>${T('an.p')}</p>
      <table class="tbl">
        <tr><th>${T('an.chain')}</th><td>${T('an.chainV')}</td></tr>
        <tr><th>${T('an.rope')}</th><td>${T('an.ropeV')}</td></tr>
      </table>
      <figure class="fig wide"><svg viewBox="0 0 300 150" width="300" height="150" aria-hidden="true">
        <rect width="300" height="150" rx="10" fill="#0d2a44"/><rect y="40" width="300" height="110" fill="#123d61"/>
        <path d="M0 132 Q150 126 300 136 V150 H0Z" fill="#7b6b4f"/>
        <path d="M250 32 L290 32 L284 44 L254 44Z" fill="#ddd"/><line x1="262" y1="32" x2="262" y2="8" stroke="#ddd" stroke-width="2"/>
        <path d="M254 40 Q200 128 120 128 L40 130" fill="none" stroke="#c9ced6" stroke-width="2.5" stroke-dasharray="4 2"/>
        <text x="30" y="124" font-size="16">⚓</text>
        <line x1="272" y1="44" x2="272" y2="130" stroke="#f5a524" stroke-width="1.5" marker-end="url(#a2)" marker-start="url(#a2)"/>
        <defs><marker id="a2" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10z" fill="#f5a524"/></marker></defs>
        <text x="266" y="90" fill="#f5a524" font-size="11" text-anchor="end">${T('an.height')}</text>
        <text x="150" y="146" fill="#fff" font-size="11" text-anchor="middle">${T('an.pull')}</text>
      </svg></figure>
      <h3>${T('an.h2')}</h3>
      <p class="small">${T('an.p2')}</p>
      <h3>${T('an.h3')}</h3>
      <div class="figs">${shapes(['ball'], T('an.day'))}${lights(['W'], T('an.night'))}</div>
      <div class="tip">${T('an.tip')}</div>
      <ul class="small">${[1, 2, 3].map((i) => `<li>${T('an.l' + i)}</li>`).join('')}</ul>`),

  page('vhf', '📻', () => `
      <div class="sos">
        <div><b>VHF 16</b><span>${T('v.16')}</span></div>
        <div><b>196</b><span>${T('v.196')}</span></div>
        <div><b>112</b><span>${T('v.112')}</span></div>
      </div>
      <h3>${T('v.mH')}</h3>
      <p class="small">${T('v.mP')}</p>
      <ol class="script">
        <li><b>MAYDAY, MAYDAY, MAYDAY</b></li>
        ${[2, 3, 4, 5, 6, 7, 8, 9].map((i) => `<li>${T('v.s' + i)}</li>`).join('')}
      </ol>
      <h3>${T('v.pH')}</h3>
      <p class="small">${T('v.pP')}</p>
      <h3>${T('v.sH')}</h3>
      <p class="small">${T('v.sP')}</p>
      <div class="tip">${T('v.tip')}</div>
      <h3>${T('v.alpha')}</h3>
      <p class="small alpha">Alfa · Bravo · Charlie · Delta · Echo · Foxtrot · Golf · Hotel · India · Juliett · Kilo · Lima · Mike · November · Oscar · Papa · Quebec · Romeo · Sierra · Tango · Uniform · Victor · Whiskey · X-ray · Yankee · Zulu</p>`),

  page('sizes', '📏', () => `
      <p class="lead">${T('fs.lead')}</p>
      <h3>🐟 ${T('fs.fish')} <span class="small muted">(${T('fs.cm')})</span></h3>
      ${sizeTable(SIZES.fish)}
      <h3>🦞 ${T('fs.crus')} <span class="small muted">(${T('fs.cm')})</span></h3>
      ${sizeTable(SIZES.crus)}
      <h3>🐚 ${T('fs.shell')} <span class="small muted">(${T('fs.cm')})</span></h3>
      ${sizeTable(SIZES.shell)}
      <p class="small muted">${T('fs.dash')}</p>
      <h3>${T('fs.measH')}</h3>
      <ul class="small">${[1, 2, 3].map((i) => `<li>${T('fs.m' + i)}</li>`).join('')}</ul>
      <div class="tip">${T('fs.tip')}</div>
      <p class="small muted">${T('fs.src')}</p>`),
];
