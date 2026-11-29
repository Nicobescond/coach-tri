// Outils communs : dates locales (YYYY-MM-DD, semaines du lundi), formats, échappement HTML.

export const DAY_MS = 86400000;

export function pad(n) { return String(n).padStart(2, '0'); }

export function toISO(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseISO(s) {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d, 12); // midi : évite les décalages d'heure d'été
}

export function today() { return toISO(new Date()); }

export function addDays(iso, n) {
  const d = parseISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

export function daysBetween(a, b) {
  return Math.round((parseISO(b) - parseISO(a)) / DAY_MS);
}

/** Lundi de la semaine contenant la date. */
export function mondayOf(iso) {
  const d = parseISO(iso);
  const dow = (d.getDay() + 6) % 7; // lundi = 0
  d.setDate(d.getDate() - dow);
  return toISO(d);
}

export function dayIndex(iso) { return (parseISO(iso).getDay() + 6) % 7; }

export const DAY_NAMES = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
export const DAY_SHORT = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

export function fmtDate(iso, opts = { weekday: 'long', day: 'numeric', month: 'long' }) {
  return parseISO(iso).toLocaleDateString('fr-FR', opts);
}

export function fmtDuration(minutes) {
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${pad(r)}` : `${h} h`;
}

/** Allure en secondes → "4:35". */
export function fmtPace(sec) {
  if (!sec || !isFinite(sec)) return '–';
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

/** "4:35" → 275 secondes. Accepte aussi un nombre. */
export function parsePace(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  const m = String(v).trim().match(/^(\d+)[:'](\d{1,2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const n = Number(String(v).replace(',', '.'));
  return isFinite(n) && n > 0 ? n : null;
}

export function round5(x) { return Math.max(5, Math.round(x / 5) * 5); }

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const SPORTS = {
  swim: { label: 'Natation', short: 'Nat.' },
  bike: { label: 'Vélo', short: 'Vélo' },
  run: { label: 'Course', short: 'CAP' },
  other: { label: 'Autre', short: 'Autre' },
  rest: { label: 'Repos', short: 'Repos' },
};

/** 8.8 → "8,8 h" */
export function fmtHours(h) { return `${(Math.round(h * 10) / 10).toLocaleString('fr-FR')} h`; }
