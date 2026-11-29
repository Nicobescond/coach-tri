// Charge d'entraînement : TSS par séance, puis Forme (CTL 42 j), Fatigue (ATL 7 j), Fraîcheur (TSB).
import { addDays, today } from './util.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** Seuil cardiaque : LTHR saisi, sinon 89 % de la FC max, sinon null. */
export function thresholdHR(p) {
  if (p?.lthr) return p.lthr;
  if (p?.hrMax) return Math.round(p.hrMax * 0.89);
  return null;
}

/**
 * TSS estimé d'une activité.
 * Ordre de préférence : puissance (vélo) → allure (course, natation) → fréquence cardiaque → forfait.
 * Retourne { tss, method }.
 */
export function activityTSS(a, p = {}) {
  const h = (a.movingTime || 0) / 3600;
  if (h <= 0) return { tss: 0, method: 'aucune' };

  if (a.sport === 'bike' && p.ftp && (a.weightedWatts || a.avgWatts)) {
    const np = a.weightedWatts || a.avgWatts;
    const IF = clamp(np / p.ftp, 0.3, 1.3);
    return { tss: Math.round(h * IF * IF * 100), method: 'puissance' };
  }
  if (a.sport === 'run' && p.runThrPace && a.distance > 0) {
    const speed = a.distance / a.movingTime;            // m/s
    const thrSpeed = 1000 / p.runThrPace;               // m/s
    const IF = clamp(speed / thrSpeed, 0.4, 1.2);
    return { tss: Math.round(h * IF * IF * 100), method: 'allure' };
  }
  if (a.sport === 'swim' && p.css && a.distance > 0) {
    const speed = a.distance / a.movingTime;
    const cssSpeed = 100 / p.css;
    const IF = clamp(speed / cssSpeed, 0.4, 1.2);
    return { tss: Math.round(h * IF ** 3 * 100), method: 'allure' };
  }
  const lthr = thresholdHR(p);
  if (lthr && a.avgHr) {
    const IF = clamp(a.avgHr / lthr, 0.4, 1.15);
    return { tss: Math.round(h * IF * IF * 100), method: 'FC' };
  }
  const perHour = { swim: 50, bike: 55, run: 65, other: 40 }[a.sport] ?? 40;
  return { tss: Math.round(h * perHour), method: 'forfait' };
}

/**
 * Série quotidienne de forme du premier jour d'activité (ou `from`) jusqu'à `to`.
 * TSB du jour = CTL − ATL de la veille (fraîcheur au réveil).
 */
export function fitnessSeries(activities, profile, { from, to = today() } = {}) {
  const byDay = new Map();
  let first = from;
  for (const a of activities) {
    const t = activityTSS(a, profile).tss;
    byDay.set(a.date, (byDay.get(a.date) || 0) + t);
    if (!first || a.date < first) first = a.date;
  }
  if (!first) return [];
  const out = [];
  let ctl = 0, atl = 0;
  for (let d = first; d <= to; d = addDays(d, 1)) {
    const tss = byDay.get(d) || 0;
    const tsb = ctl - atl;
    ctl += (tss - ctl) / 42;
    atl += (tss - atl) / 7;
    out.push({ date: d, tss, ctl, atl, tsb });
  }
  return out;
}

/** État du jour : { ctl, atl, tsb } arrondis (0 si aucun historique). */
export function currentFitness(activities, profile, date = today()) {
  const s = fitnessSeries(activities, profile, { to: date });
  const last = s[s.length - 1];
  if (!last) return { ctl: 0, atl: 0, tsb: 0 };
  return { ctl: Math.round(last.ctl), atl: Math.round(last.atl), tsb: Math.round(last.tsb) };
}

/** Lecture en clair de la fraîcheur. */
export function tsbLabel(tsb) {
  if (tsb > 15) return { text: 'Très frais — idéal pour une course, mais la forme baisse', tone: 'info' };
  if (tsb > 5) return { text: 'Frais', tone: 'good' };
  if (tsb >= -10) return { text: 'Équilibré', tone: 'good' };
  if (tsb >= -30) return { text: 'En charge — zone de progression', tone: 'warn' };
  return { text: 'Fatigue élevée — prudence', tone: 'bad' };
}
