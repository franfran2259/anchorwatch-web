// Aide-mémoire du navigateur : balisage (AISM région A — Europe, Afrique, Asie sauf Japon/Corée/Philippines),
// feux et marques des navires, signaux sonores, règles de barre (RIPAM / COLREG), mouillage, VHF.
// Schémas en SVG intégré : tout fonctionne hors ligne.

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
    ${mast && !tricolor ? lbl(cx, 12, 'feu de mât 225°') : ''}
    ${lbl(cx + 74, cy - 6, 'vert 112,5°', '#6fe08f')}${lbl(cx - 74, cy - 6, 'rouge 112,5°', '#ff7b7b')}
    ${lbl(cx, 204, 'feu de poupe 135°')}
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
const windArrow = (x) => `<g><line x1="${x}" y1="8" x2="${x}" y2="40" stroke="#9fd3ff" stroke-width="3" marker-end="url(#arr)"/><text x="${x + 8}" y="22" fill="#9fd3ff" font-size="11">vent</text></g>`;

// ───────────── Pages ─────────────

export const MEMO = [
  {
    id: 'lateral', icon: '🔴🟢', title: 'Balisage latéral', sub: 'Rouge à bâbord en entrant',
    html: () => `
      <p class="lead">Région A (France, Europe) : <b>en venant du large</b> (en rentrant au port), on laisse le <b>rouge à bâbord</b> (gauche) et le <b>vert à tribord</b> (droite).</p>
      <div class="figs">
        ${buoy({ bands: [C.R], top: 'cyl-R', light: { c: C.R }, label: '<b>Bâbord</b><br>rouge, cylindre<br>feu rouge<br>n° pairs' })}
        ${buoy({ bands: [C.G], top: 'cone-G', light: { c: C.G }, label: '<b>Tribord</b><br>vert, cône pointe en haut<br>feu vert<br>n° impairs' })}
      </div>
      ${scene(`
        <rect x="120" y="10" width="60" height="16" rx="3" fill="#6b5a3e"/><text x="150" y="22" fill="#fff" font-size="10" text-anchor="middle">PORT</text>
        ${[0, 1, 2].map((i) => `<rect x="${92 - i * 4}" y="${44 + i * 46}" width="10" height="16" fill="${C.R}"/><polygon points="${198 + i * 4},${60 + i * 46} ${212 + i * 4},${60 + i * 46} ${205 + i * 4},${44 + i * 46}" fill="${C.G}"/>`).join('')}
        ${boat(150, 160, 0, '#2f80ed', 'en entrant')}
      `, 200)}
      <div class="tip">Moyen mnémotechnique : <b>« Rouge à gauche en rentrant à la maison »</b>. En sortant du port, c'est l'inverse.</div>
      <h3>Chenal préféré (bifurcation)</h3>
      <div class="figs">
        ${buoy({ bands: [C.R, C.G, C.R], top: 'cyl-R', light: { c: C.R }, label: 'Chenal principal <b>à tribord</b><br>Fl(2+1) R' })}
        ${buoy({ bands: [C.G, C.R, C.G], top: 'cone-G', light: { c: C.G }, label: 'Chenal principal <b>à bâbord</b><br>Fl(2+1) G' })}
      </div>
      <p class="small muted">La couleur dominante indique comment traiter la bouée en suivant le chenal principal.</p>`,
  },
  {
    id: 'cardinal', icon: '🧭', title: 'Marques cardinales', sub: 'On passe du côté indiqué',
    html: () => `
      <p class="lead">Une cardinale <b>Nord</b> se passe <b>au nord</b> d'elle, une <b>Est à l'est</b>, etc. Le danger est du côté opposé.</p>
      <div class="figs four">
        ${buoy({ bands: [C.B, C.Y], top: 'N', light: { c: '#fff', y: 54 }, label: '<b>Nord</b><br>▲▲ pointes en haut<br>noir / jaune' })}
        ${buoy({ bands: [C.B, C.Y, C.B], top: 'E', light: { c: '#fff', y: 54 }, label: '<b>Est</b><br>◆ bases opposées<br>noir-jaune-noir' })}
        ${buoy({ bands: [C.Y, C.B], top: 'S', light: { c: '#fff', y: 54 }, label: '<b>Sud</b><br>▼▼ pointes en bas<br>jaune / noir' })}
        ${buoy({ bands: [C.Y, C.B, C.Y], top: 'W', light: { c: '#fff', y: 54 }, label: '<b>Ouest</b><br>⧗ pointes réunies<br>jaune-noir-jaune' })}
      </div>
      <div class="tip">Le <b>noir</b> est du côté où pointent les cônes : en haut (N), en bas (S), haut et bas (E), au milieu (O).</div>
      <h3>Feux blancs scintillants : comme une horloge</h3>
      <table class="tbl">
        <tr><th>Nord</th><td>scintillement continu</td><td>Q ou VQ</td></tr>
        <tr><th>Est (3 h)</th><td>3 scintillements</td><td>Q(3) 10s · VQ(3) 5s</td></tr>
        <tr><th>Sud (6 h)</th><td>6 scint. + 1 éclat long</td><td>Q(6)+LFl 15s · VQ(6)+LFl 10s</td></tr>
        <tr><th>Ouest (9 h)</th><td>9 scintillements</td><td>Q(9) 15s · VQ(9) 10s</td></tr>
      </table>
      <div class="rh"><span>N</span>${rhythm([0.5, 0.5], '#fff', 15)}</div>
      <div class="rh"><span>E</span>${rhythm([0.5, 0.5, 0.5, 0.5, 0.5, 7.5], '#fff', 15)}</div>
      <div class="rh"><span>S</span>${rhythm([0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 2, 7], '#fff', 15)}</div>
      <div class="rh"><span>O</span>${rhythm([0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 6.5], '#fff', 15)}</div>
      <p class="small muted">Échelle : 15 secondes. Le long éclat du Sud évite de le confondre avec l'Est ou l'Ouest.</p>`,
  },
  {
    id: 'other-marks', icon: '⚠️', title: 'Autres marques', sub: 'Danger isolé, eaux saines, spéciale…',
    html: () => `
      <div class="figs">
        ${buoy({ bands: [C.B, C.R, C.B], top: '2balls', light: { c: '#fff', y: 54 }, label: '<b>Danger isolé</b><br>2 boules noires<br>feu blanc Fl(2)<br>danger sous la bouée, eaux navigables autour' })}
        ${buoy({ vbands: [C.R, C.W, C.R, C.W], top: 'ball-R', light: { c: '#fff', y: 54 }, label: '<b>Eaux saines</b><br>boule rouge<br>feu blanc Iso, Oc, LFl 10s ou Mo(A)<br>atterrissage, milieu de chenal' })}
      </div>
      <div class="figs">
        ${buoy({ bands: [C.Y], top: 'X', light: { c: C.Y }, label: '<b>Marque spéciale</b><br>croix jaune en X<br>feu jaune<br>zone réglementée, baignade, câbles…' })}
        ${buoy({ vbands: [C.Bu, C.Y, C.Bu, C.Y, C.Bu, C.Y], top: '+', light: { c: C.Bu }, label: '<b>Nouveau danger</b><br>croix jaune droite<br>feu alterné bleu/jaune<br>épave récente, non cartographiée' })}
      </div>
      <div class="tip"><b>2 boules = 2 éclats</b> (danger isolé). <b>1 boule rouge</b> = eaux saines : on peut passer de tous les côtés.</div>`,
  },
  {
    id: 'rhythms', icon: '💡', title: 'Rythmes des feux', sub: 'Fl, Oc, Iso, Q… sur la carte',
    html: () => `
      <p class="lead">Sur la carte : <b>rythme · couleur · période · portée</b>. Exemple : <b>Fl(3) G 12s 9M</b> = 3 éclats verts toutes les 12 s, visibles à 9 milles.</p>
      ${[
        ['F', 'Fixe', 'lumière continue', [10, 0], C.Y],
        ['Fl', 'Éclats', 'lumière plus courte que l’obscurité', [0.6, 4.4], C.Y],
        ['Fl(3)', 'Éclats groupés', 'groupe de 3 éclats', [0.5, 0.7, 0.5, 0.7, 0.5, 7.1], C.Y],
        ['LFl', 'Éclat long', 'éclat d’au moins 2 s', [2, 8], C.Y],
        ['Oc', 'Occultations', 'lumière plus longue que l’obscurité', [3, 1], C.Y],
        ['Iso', 'Isophase', 'lumière = obscurité', [2, 2], C.Y],
        ['Q', 'Scintillant', '50 à 80 éclats/min', [0.5, 0.5], C.Y],
        ['VQ', 'Scintillant rapide', '80 à 160 éclats/min', [0.25, 0.25], C.Y],
        ['Mo(A)', 'Morse « A »', '· —', [0.5, 0.5, 1.5, 5.5], C.Y],
        ['Fl(2+1)', 'Groupe composé', '2 éclats puis 1', [0.5, 0.6, 0.5, 1.5, 0.5, 6.4], C.Y],
      ].map(([abbr, name, desc, seg, c]) => `<div class="rhrow"><div><b>${abbr}</b> ${name}<br><span class="small muted">${desc}</span></div>${rhythm(seg, c, 10)}</div>`).join('')}
      <p class="small muted">Échelle : 10 secondes. Couleurs : W blanc (souvent omis), R rouge, G vert, Y jaune, Bu bleu. Al = alternatif (change de couleur).</p>
      <div class="tip">Pour identifier un feu : comptez les éclats et chronométrez la période complète, du début d'un groupe au début du suivant.</div>`,
  },
  {
    id: 'ship-lights', icon: '🚢', title: 'Feux des navires', sub: 'Moteur, voilier, au mouillage',
    html: () => `
      <p class="lead">De nuit, ce qu'on voit indique <b>le type de navire et sa direction</b> : vert seul = il montre son flanc tribord ; rouge et vert = il vient droit sur vous.</p>
      <div class="figs">
        ${topView({ mast: true, caption: '<b>Navire à moteur</b> &lt; 50 m<br>feu de mât + feux de côté + poupe<br>(&gt; 50 m : 2 feux de mât, l’arrière plus haut)' })}
        ${topView({ mast: false, caption: '<b>Voilier</b> sous voiles<br>feux de côté + poupe, pas de feu de mât' })}
      </div>
      <div class="figs">
        ${topView({ mast: false, tricolor: true, caption: '<b>Voilier &lt; 20 m</b> : feu tricolore en tête de mât possible (jamais au moteur)' })}
        ${lights(['W'], '<b>Au mouillage</b><br>1 feu blanc tout horizon (&gt; 50 m : 2)')}
      </div>
      <div class="tip"><b>Voilier au moteur = navire à moteur</b> : feu de mât allumé, et de jour un <b>cône pointe en bas</b>.</div>
      <table class="tbl">
        <tr><th>Vous voyez</th><th>Il est…</th></tr>
        <tr><td>🟢 vert seul</td><td>il vous montre son tribord : il va de votre gauche vers votre droite</td></tr>
        <tr><td>🔴 rouge seul</td><td>il vous montre son bâbord : il va de votre droite vers votre gauche. S'il est sur votre tribord, <b>c'est à vous de manœuvrer</b></td></tr>
        <tr><td>🔴🟢 rouge + vert</td><td>droit devant, il vient vers vous</td></tr>
        <tr><td>⚪ blanc seul</td><td>vous voyez son arrière (ou un navire au mouillage)</td></tr>
        <tr><td>⚪ au-dessus de ⚪</td><td>navire à moteur &gt; 50 m : l'écart entre les deux blancs montre son cap</td></tr>
      </table>
      <div class="figs">
        ${shapes(['ball'], '<b>De jour, au mouillage</b> : 1 boule noire à l’avant')}
        ${shapes(['coneDown'], '<b>Voilier au moteur</b> : cône pointe en bas')}
      </div>`,
  },
  {
    id: 'special-lights', icon: '🎣', title: 'Feux et marques particuliers', sub: 'Pêche, non maître, échoué…',
    html: () => `
      <p class="lead">Feux <b>tout horizon</b> superposés (la nuit) et <b>marques noires</b> (le jour). S'ils font route, ils montrent aussi feux de côté et de poupe.</p>
      ${[
        [['G', 'W'], [], ['coneDown', 'coneUp'], 'Chalutier', 'vert sur blanc · de jour 2 cônes pointes réunies (sablier)', 'Moyen mnémo : « <b>vert sur blanc, chalut traînant</b> »'],
        [['R', 'W'], [], ['coneDown', 'coneUp'], 'Pêche (filets, lignes…)', 'rouge sur blanc · de jour sablier', '« <b>rouge sur blanc, pêcheur dedans</b> »'],
        [['R', 'R'], [], ['ball', 'ball'], 'Non maître de sa manœuvre', '2 rouges · de jour 2 boules', 'Panne de barre, d’hélice… <b>s’écarter</b>'],
        [['R', 'W', 'R'], [], ['ball', 'diamond', 'ball'], 'Capacité de manœuvre restreinte', 'rouge-blanc-rouge · de jour boule-losange-boule', 'Dragage, travaux sous-marins, ravitaillement'],
        [['R', 'R', 'R'], [], ['cyl'], 'Handicapé par son tirant d’eau', '3 rouges · de jour 1 cylindre', 'Ne peut pas quitter le chenal : ne pas le gêner'],
        [['W', 'R'], [], [], 'Pilote en service', 'blanc sur rouge', '« <b>blanc sur rouge, pilote à bord</b> »'],
        [['W', 'W'], [], ['diamond'], 'Remorqueur', '2 feux de mât (3 si remorque > 200 m) + feu jaune au-dessus du feu de poupe', 'De jour : losange si la remorque dépasse 200 m'],
        [['R', 'R', 'W'], [], ['ball', 'ball', 'ball'], 'Échoué', '2 rouges + feu(x) de mouillage · de jour 3 boules', ''],
      ].map(([l, , s, t, d, tip]) => `<div class="pair">
          ${lights(l)}${s.length ? shapes(s) : '<div class="fig-empty"></div>'}
          <div><b>${t}</b><br><span class="small">${d}</span>${tip ? `<br><span class="small muted">${tip}</span>` : ''}</div></div>`).join('')}`,
  },
  {
    id: 'sounds', icon: '🔊', title: 'Signaux sonores', sub: 'Manœuvres et brume',
    html: () => `
      <p class="lead">${snd('s')} bref ≈ 1 s · ${snd('l')} long ≈ 4 à 6 s</p>
      <h3>Navires en vue l'un de l'autre</h3>
      <table class="tbl">
        <tr><td>${snd('s')}</td><td>Je viens sur <b>tribord</b></td></tr>
        <tr><td>${snd('ss')}</td><td>Je viens sur <b>bâbord</b></td></tr>
        <tr><td>${snd('sss')}</td><td>Je <b>bats en arrière</b></td></tr>
        <tr><td>${snd('sssss')}</td><td><b>Doute</b> sur vos intentions / danger (5 brefs au moins)</td></tr>
        <tr><td>${snd('l')}</td><td>Approche d'un coude ou d'un obstacle masquant</td></tr>
        <tr><td>${snd('lls')}</td><td>Chenal étroit : je vous rattrape par <b>tribord</b></td></tr>
        <tr><td>${snd('llss')}</td><td>Chenal étroit : je vous rattrape par <b>bâbord</b></td></tr>
        <tr><td>${snd('lsls')}</td><td>Accord du navire rattrapé</td></tr>
      </table>
      <h3>Visibilité réduite (brume)</h3>
      <table class="tbl">
        <tr><td>${snd('l')}</td><td>Navire à moteur faisant route — toutes les 2 min max</td></tr>
        <tr><td>${snd('ll')}</td><td>Navire à moteur stoppé (sans erre) — toutes les 2 min</td></tr>
        <tr><td>${snd('lss')}</td><td><b>Voilier</b>, pêche, non maître, capacité restreinte, tirant d'eau, remorqueur — toutes les 2 min</td></tr>
        <tr><td>${snd('lsss')}</td><td>Navire remorqué</td></tr>
        <tr><td>🔔 5 s</td><td><b>Au mouillage</b> : cloche rapide 5 s chaque minute (+ possible ${snd('sls')} pour avertir)</td></tr>
        <tr><td>🔔 3+5+3</td><td>Échoué : 3 coups distincts, cloche 5 s, 3 coups</td></tr>
      </table>
      <div class="tip">Bateau de moins de 12 m : pas obligé d'avoir ces signaux, mais il doit pouvoir émettre <b>un signal sonore efficace</b> au moins toutes les 2 minutes (corne de brume).</div>`,
  },
  {
    id: 'rules', icon: '↔️', title: 'Règles de barre', sub: 'Qui s’écarte ?',
    html: () => `
      <h3>Priorités (règle 18)</h3>
      <ol class="prio">
        <li><b>Non maître de sa manœuvre</b> · capacité restreinte</li>
        <li><b>Handicapé par son tirant d'eau</b> (ne pas le gêner)</li>
        <li><b>Pêche</b> (engins en action)</li>
        <li><b>Voilier</b> sous voiles seules</li>
        <li><b>Navire à moteur</b></li>
      </ol>
      <p class="small">Chacun s'écarte de ceux qui sont <b>au-dessus</b> de lui dans la liste. Le navire qui <b>rattrape</b> s'écarte toujours, quel qu'il soit.</p>
      <h3>Deux navires à moteur</h3>
      ${scene(`${boat(90, 150, 0, C.R, 'je m’écarte')}${boat(210, 80, -90, C.G, 'privilégié')}
        <text x="150" y="20" fill="#dfe7f0" font-size="12" text-anchor="middle">Croisement : celui qui voit l'autre</text>
        <text x="150" y="36" fill="#dfe7f0" font-size="12" text-anchor="middle">sur son <tspan fill="#6fe08f">tribord</tspan> s'écarte</text>`)}
      ${scene(`${boat(150, 160, 0, C.R, '')}${boat(150, 50, 180, C.R, '')}
        <text x="150" y="105" fill="#dfe7f0" font-size="12" text-anchor="middle">Face à face : chacun vient sur tribord</text>`, 200)}
      <div class="tip">De nuit : si vous voyez le <b>feu rouge</b> de l'autre (il est sur votre tribord), <b>c'est vous qui manœuvrez</b>.</div>
      <h3>Deux voiliers</h3>
      ${scene(`${windArrow(150)}
        ${sailboat(95, 120, 50, 'bd', C.R, 'bâbord amures : s’écarte')}${sailboat(215, 120, -50, 'td', C.G, 'tribord amures')}`)}
      ${scene(`${windArrow(40)}
        ${sailboat(125, 62, 100, 'bd', C.R, 'au vent : s’écarte')}${sailboat(175, 128, 100, 'bd', C.G, 'sous le vent')}`)}
      <ul class="small">
        <li><b>Amures différentes</b> : bâbord amures (vent reçu à gauche) s'écarte.</li>
        <li><b>Mêmes amures</b> : celui qui est au vent s'écarte.</li>
        <li>Bâbord amures, vous ne savez pas les amures de l'autre au vent : écartez-vous.</li>
      </ul>
      <div class="tip">Manœuvrez <b>tôt et franchement</b> (grand changement de cap visible), jamais en coupant la route devant l'autre. En chenal étroit, un voilier ou un bateau &lt; 20 m ne doit pas gêner les navires qui ne peuvent naviguer que dans le chenal.</div>`,
  },
  {
    id: 'anchoring', icon: '⚓', title: 'Mouillage', sub: 'Longueur de chaîne, signaux',
    html: () => `
      <h3>Quelle longueur filer ?</h3>
      <p>Hauteur d'eau à prendre en compte = <b>sonde + marée montante à venir + hauteur du davier</b>.</p>
      <table class="tbl">
        <tr><th>Tout chaîne</th><td>au moins <b>3 ×</b> la hauteur (5 × par vent fort)</td></tr>
        <tr><th>Câblot + chaîne</th><td>au moins <b>5 ×</b> la hauteur (7 × par vent fort)</td></tr>
      </table>
      <figure class="fig wide"><svg viewBox="0 0 300 150" width="300" height="150" aria-hidden="true">
        <rect width="300" height="150" rx="10" fill="#0d2a44"/><rect y="40" width="300" height="110" fill="#123d61"/>
        <path d="M0 132 Q150 126 300 136 V150 H0Z" fill="#7b6b4f"/>
        <path d="M250 32 L290 32 L284 44 L254 44Z" fill="#ddd"/><line x1="262" y1="32" x2="262" y2="8" stroke="#ddd" stroke-width="2"/>
        <path d="M254 40 Q200 128 120 128 L40 130" fill="none" stroke="#c9ced6" stroke-width="2.5" stroke-dasharray="4 2"/>
        <text x="30" y="124" font-size="16">⚓</text>
        <line x1="272" y1="44" x2="272" y2="130" stroke="#f5a524" stroke-width="1.5" marker-end="url(#a2)" marker-start="url(#a2)"/>
        <defs><marker id="a2" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10z" fill="#f5a524"/></marker></defs>
        <text x="266" y="90" fill="#f5a524" font-size="11" text-anchor="end">hauteur</text>
        <text x="150" y="146" fill="#fff" font-size="11" text-anchor="middle">la chaîne doit tirer à l’horizontale sur l’ancre</text>
      </svg></figure>
      <h3>Cercle d'évitage</h3>
      <p class="small">Le bateau tourne autour de l'ancre : rayon ≈ longueur filée + longueur du bateau. Laissez autant d'espace aux voisins, qui n'ont pas forcément la même longueur filée. L'outil <b>Mouiller l'ancre</b> le calcule pour vous.</p>
      <h3>Signaux au mouillage</h3>
      <div class="figs">${shapes(['ball'], 'Jour : boule noire')}${lights(['W'], 'Nuit : feu blanc tout horizon')}</div>
      <div class="tip"><b>Vérifier la tenue</b> : quelques minutes en arrière au moteur, puis des alignements à terre (deux amers l'un derrière l'autre) : s'ils se décalent, l'ancre chasse.</div>
      <ul class="small">
        <li>Évitez chenaux, zones de câbles et de mouillage interdit (marques jaunes, carte).</li>
        <li>Vérifiez la météo : une bascule de vent peut vous mettre à la côte.</li>
        <li>Préparez un plan de départ de nuit (feu de mouillage, lampe, moteur prêt).</li>
      </ul>`,
  },
  {
    id: 'vhf', icon: '📻', title: 'VHF et urgence', sub: 'MAYDAY, PAN PAN, CROSS',
    html: () => `
      <div class="sos">
        <div><b>Canal 16</b><span>veille, détresse, appel</span></div>
        <div><b>196</b><span>CROSS depuis un téléphone (France)</span></div>
        <div><b>112</b><span>urgence européenne</span></div>
      </div>
      <h3>🔴 MAYDAY — détresse</h3>
      <p class="small">Danger grave et imminent pour le navire ou les personnes (voie d'eau, incendie, homme à la mer…). Si votre VHF a l'ASN : <b>bouton rouge DISTRESS 5 s</b>, puis message vocal sur le 16.</p>
      <ol class="script">
        <li><b>MAYDAY, MAYDAY, MAYDAY</b></li>
        <li>Ici <i>[nom du bateau ×3]</i> (indicatif, MMSI)</li>
        <li><b>MAYDAY</b> <i>[nom du bateau]</i></li>
        <li><b>Position</b> (lat/long ou relèvement et distance d'un point connu)</li>
        <li><b>Nature</b> de la détresse</li>
        <li><b>Assistance</b> demandée</li>
        <li><b>Nombre de personnes</b> à bord</li>
        <li>Autres infos (radeau, balise, bateau : longueur, couleur)</li>
        <li><b>À vous</b></li>
      </ol>
      <h3>🟠 PAN PAN — urgence</h3>
      <p class="small">Problème sérieux sans danger immédiat (avarie de moteur près des cailloux, blessé…). Même déroulé : « <b>PAN PAN</b> ×3, à tous, ici… ».</p>
      <h3>🟡 SÉCURITÉ</h3>
      <p class="small">Avis aux navigateurs : objet dérivant, avis météo… « <b>SÉCURITÉ</b> ×3 ».</p>
      <div class="tip">Parlez lentement, épelez le nom si besoin, et <b>gardez la position à portée</b> : elle est affichée sur l'écran d'accueil de l'app (GPS).</div>
      <h3>Alphabet</h3>
      <p class="small alpha">Alfa · Bravo · Charlie · Delta · Echo · Foxtrot · Golf · Hotel · India · Juliett · Kilo · Lima · Mike · November · Oscar · Papa · Quebec · Romeo · Sierra · Tango · Uniform · Victor · Whiskey · X-ray · Yankee · Zulu</p>`,
  },
];
