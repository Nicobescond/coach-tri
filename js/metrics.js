// Repères estimés par Garmin (seuil lactique, allure seuil, FTP vélo) : propositions de mise à jour du profil.
import { fmtPace, daysBetween, today } from './util.js';

const RULES = [
  { key: 'lthr', from: 'lthr', label: 'FC au seuil', min: 2, fmt: (v) => `${v} bpm`, date: 'lthrDate' },
  { key: 'runThrPace', from: 'thrPace', label: 'Allure seuil course', min: 3, fmt: (v) => `${fmtPace(v)} /km`, date: 'lthrDate' },
  { key: 'ftp', from: 'ftp', label: 'FTP vélo', min: 5, fmt: (v) => `${v} W`, date: 'ftpDate', skip: (m) => m.ftpStale },
];

/**
 * Propositions : la valeur Garmin diffère nettement du profil et n'a pas déjà été ignorée.
 * Retourne [{ key, label, current, proposed, text, date }].
 */
export function metricSuggestions(profile = {}, m) {
  if (!m) return [];
  const ignored = profile.ignoredMetrics || {};
  const out = [];
  for (const r of RULES) {
    const v = m[r.from];
    if (!Number.isFinite(v) || r.skip?.(m) || ignored[r.key] === v) continue;
    const cur = profile[r.key];
    if (Number.isFinite(cur) && Math.abs(v - cur) < r.min) continue;
    out.push({
      key: r.key, label: r.label, current: cur, proposed: v, date: m[r.date] || null,
      text: `${r.label} : ${Number.isFinite(cur) ? `${r.fmt(cur)} → ` : ''}${r.fmt(v)}`,
    });
  }
  return out;
}

/** Applique (accept = true) ou ignore une proposition ; retourne le nouveau profil. */
export function resolveSuggestion(profile, key, value, accept) {
  if (accept) return { ...profile, [key]: value };
  return { ...profile, ignoredMetrics: { ...(profile.ignoredMetrics || {}), [key]: value } };
}

export function fmtRaceTime(sec) {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.round(sec % 60);
  return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** Rappel du test natation (CSS) : jamais fait ou plus de 90 jours. */
export function cssReminder(profile = {}) {
  if (!profile.cssAt) return 'Faites un test natation (400 m puis 200 m à fond) pour caler vos allures de piscine.';
  const d = daysBetween(profile.cssAt, today());
  return d > 90 ? `Dernier test natation il y a ${Math.round(d / 30)} mois : refaites un 400 m + 200 m pour mettre à jour votre CSS.` : '';
}
