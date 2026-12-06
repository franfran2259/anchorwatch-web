// Traductions : un fichier par langue dans lang/ (chargé à la demande, mis en cache hors ligne).
// Le français est la référence : toute clé absente d'une langue retombe sur le français.

export const LANGS = [
  ['fr', 'Français'], ['en', 'English'], ['es', 'Español'], ['pt', 'Português'], ['nl', 'Nederlands'],
  ['it', 'Italiano'], ['da', 'Dansk'], ['fi', 'Suomi'], ['sv', 'Svenska'], ['ja', '日本語'], ['zh', '中文'],
];
const LOCALES = { fr: 'fr-FR', en: 'en-GB', es: 'es-ES', pt: 'pt-PT', nl: 'nl-NL', it: 'it-IT', da: 'da-DK', fi: 'fi-FI', sv: 'sv-SE', ja: 'ja-JP', zh: 'zh-CN' };

let dict = {}, base = {};
export const i18n = { lang: 'fr', locale: 'fr-FR' };

/** Langue du téléphone si elle est disponible, sinon anglais. */
export function detectLang() {
  for (const l of navigator.languages?.length ? navigator.languages : [navigator.language]) {
    const c = String(l || '').slice(0, 2).toLowerCase();
    if (LOCALES[c]) return c;
  }
  return 'en';
}

export async function loadLang(code) {
  if (!LOCALES[code]) code = 'en';
  const [m, f] = await Promise.all([
    import(`./lang/${code}.js`),
    code === 'fr' ? null : import('./lang/fr.js'),
  ]);
  dict = m.default; base = f ? f.default : dict;
  i18n.lang = code; i18n.locale = LOCALES[code];
  document.documentElement.lang = code;
}

export function t(key, vars) {
  let s = dict[key] ?? base[key] ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  return s;
}

/** Pluriel simple : clé.one / clé.other (le français met 0 au singulier). */
export function tn(key, n, vars) {
  const one = n === 1 || (i18n.lang === 'fr' && n === 0);
  return t(`${key}.${one ? 'one' : 'other'}`, { n, ...vars });
}

/** Textes de la page : data-i18n (texte), data-i18n-html (avec balises), data-i18n-aria (libellé d'accessibilité). */
export function applyI18n(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml); });
  root.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
}
