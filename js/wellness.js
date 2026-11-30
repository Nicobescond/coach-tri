// Récupération (données Garmin) : comparaison de la nuit aux 7 jours précédents, signaux d'alerte.
import { addDays } from './util.js';

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * Résumé de récupération pour une date.
 * Retourne { rec, date, avg: { hrv, rhr, sleepH }, reasons: [texte], level: 'ok' | 'low' | 'bad' } ou null sans données.
 * Si la nuit du jour n'est pas encore arrivée, on prend la veille (sans en tirer d'alerte).
 */
export function recoverySummary(wellness, date) {
  if (!wellness) return null;
  let d = date, rec = wellness[date], fresh = true;
  if (!rec) { d = addDays(date, -1); rec = wellness[d]; fresh = false; }
  if (!rec) return null;

  const past = [];
  for (let i = 1; i <= 7; i++) { const r = wellness[addDays(d, -i)]; if (r) past.push(r); }
  const avg = {
    hrv: mean(past.map((r) => r.hrv).filter(Number.isFinite)),
    rhr: mean(past.map((r) => r.rhr).filter(Number.isFinite)),
    sleepH: mean(past.map((r) => r.sleepH).filter(Number.isFinite)),
  };
  const enough = (k) => past.filter((r) => Number.isFinite(r[k])).length >= 3;

  const reasons = [];
  if (Number.isFinite(rec.hrv)) {
    const lowStatus = ['LOW', 'POOR', 'UNBALANCED'].includes(String(rec.hrvStatus || '').toUpperCase());
    const belowBase = Number.isFinite(rec.hrvLow) && rec.hrv < rec.hrvLow;
    const belowAvg = enough('hrv') && rec.hrv < avg.hrv * 0.88;
    if (belowBase || belowAvg || (lowStatus && rec.hrv < (avg.hrv ?? Infinity))) {
      reasons.push(`VFC basse (${Math.round(rec.hrv)} ms${avg.hrv ? ` contre ${Math.round(avg.hrv)} habituellement` : ''})`);
    }
  }
  if (Number.isFinite(rec.rhr) && enough('rhr') && rec.rhr >= avg.rhr + 5) {
    reasons.push(`FC au repos élevée (${rec.rhr} contre ${Math.round(avg.rhr)})`);
  }
  if (Number.isFinite(rec.sleepH) && rec.sleepH < 6) {
    reasons.push(`nuit courte (${fmtH(rec.sleepH)})`);
  } else if (Number.isFinite(rec.sleepScore) && rec.sleepScore < 50) {
    reasons.push(`sommeil de mauvaise qualité (score ${rec.sleepScore})`);
  }
  if (Number.isFinite(rec.readiness) && rec.readiness < 25) reasons.push(`disponibilité Garmin faible (${rec.readiness})`);

  const level = !fresh ? 'ok' : reasons.length >= 2 ? 'bad' : reasons.length === 1 ? 'low' : 'ok';
  return { rec, date: d, fresh, avg, reasons: fresh ? reasons : [], level };
}

export function fmtH(h) {
  const m = Math.round(h * 60);
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

/** Lignes texte des 7 dernières nuits, pour le coach IA. */
export function wellnessLines(wellness, today, n = 7) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = addDays(today, -i);
    const r = wellness?.[d];
    if (!r) continue;
    const parts = [
      Number.isFinite(r.sleepH) && `sommeil ${fmtH(r.sleepH)}${Number.isFinite(r.sleepScore) ? ` (score ${r.sleepScore})` : ''}`,
      Number.isFinite(r.hrv) && `VFC ${Math.round(r.hrv)} ms${r.hrvStatus ? ` (${r.hrvStatus})` : ''}`,
      Number.isFinite(r.rhr) && `FC repos ${r.rhr}`,
      Number.isFinite(r.bbHigh) && `Body Battery max ${r.bbHigh}`,
      Number.isFinite(r.stress) && `stress moyen ${r.stress}`,
      Number.isFinite(r.readiness) && `disponibilité ${r.readiness}`,
    ].filter(Boolean);
    out.push(`- ${d} : ${parts.join(', ')}`);
  }
  return out.join('\n');
}
