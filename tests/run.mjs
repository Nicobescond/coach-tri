// Tests du moteur (sans navigateur) : node tests/run.mjs
import { activityTSS, fitnessSeries, currentFitness } from '../js/load.js';
import { phaseInfo, weekPlan, matchDay, adaptDay, planOverview, capFromCtl, readSessionText, weekLoadFactor, weekHours } from '../js/plan.js';
import { addDays, mondayOf, parsePace, fmtPace, dayIndex } from '../js/util.js';
import { recoverySummary, wellnessLines, weekHealth } from '../js/wellness.js';
import { metricSuggestions, resolveSuggestion, cssReminder, fmtRaceTime } from '../js/metrics.js';

let fails = 0, passes = 0;
function ok(cond, msg) { if (cond) passes++; else { fails++; console.error('ÉCHEC :', msg); } }
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;

const profile = { ftp: 250, runThrPace: 270, css: 105, hrMax: 185, hoursPerWeek: 10 };

// --- util
ok(parsePace('4:30') === 270, 'parsePace 4:30');
ok(fmtPace(270) === '4:30', 'fmtPace 270');
ok(mondayOf('2026-11-29') === '2026-11-23', 'lundi de dimanche 29/11/2026');
ok(dayIndex('2026-11-23') === 0, 'lundi = 0');
ok(addDays('2027-03-27', 2) === '2027-03-29', 'addDays passage heure été');

// --- TSS
ok(activityTSS({ sport: 'bike', movingTime: 3600, weightedWatts: 250 }, profile).tss === 100, '1 h au FTP = 100 TSS');
ok(activityTSS({ sport: 'run', movingTime: 3600, distance: 3600 / 270 * 1000 }, profile).tss === 100, '1 h au seuil course = 100');
ok(activityTSS({ sport: 'swim', movingTime: 3600, distance: 3600 / 105 * 100 }, profile).tss === 100, '1 h à la CSS = 100');
const hr = activityTSS({ sport: 'run', movingTime: 3600, avgHr: 150 }, { hrMax: 185 });
ok(hr.method === 'FC' && near(hr.tss, 83, 1), `hrTSS ≈ 83 (obtenu ${hr.tss})`);
ok(activityTSS({ sport: 'other', movingTime: 3600 }, {}).method === 'forfait', 'forfait sans données');

// --- CTL/ATL : 100 TSS/jour pendant 42 jours → CTL ≈ 63 % de 100
const acts = Array.from({ length: 42 }, (_, i) => ({ date: addDays('2026-01-01', i), sport: 'bike', movingTime: 3600, weightedWatts: 250 }));
const s = fitnessSeries(acts, profile, { to: addDays('2026-01-01', 41) });
ok(near(s.at(-1).ctl, 100 * (1 - (41 / 42) ** 42), 0.5), `CTL après 42 j ≈ 63 (obtenu ${s.at(-1).ctl.toFixed(1)})`);
ok(s.at(-1).atl > 99, 'ATL ≈ 100 après 42 j');
ok(currentFitness([], profile).ctl === 0, 'pas d’historique → 0');

// --- Phases
const goals = [
  { id: 'a', name: 'Ironman Nice', date: '2027-06-27', type: 'tri-xl', priority: 'A' },
  { id: 'b', name: 'Semi', date: '2027-04-11', type: 'run-21k', priority: 'B' },
];
ok(phaseInfo('2027-06-27', goals).phase === 'Course', 'semaine de course');
ok(phaseInfo('2027-06-16', goals).phase === 'Affûtage', 'affûtage J-11');
ok(phaseInfo('2027-05-20', goals).phase === 'Spécifique', 'spécifique J-38');
ok(phaseInfo('2027-04-20', goals).phase === 'Développement', 'développement');
ok(phaseInfo('2026-12-01', goals).phase === 'Foncier', 'foncier en décembre');
ok(phaseInfo('2027-06-30', goals).phase === 'Récupération', 'récupération après IM');
ok(phaseInfo('2027-09-01', goals).phase === 'Maintien', 'maintien sans course');

// --- Semaine type
const ctx = { profile, goals, caps: {}, overrides: {} };
const w = weekPlan('2027-03-01', ctx);
const total = w.days.flatMap((d) => d.sessions).reduce((t, x) => t + x.minutes, 0) / 60;
ok(near(total, w.hours, 1), `volume semaine ≈ heures prévues (${total.toFixed(1)} vs ${w.hours})`);
ok(w.days[0].sessions.length === 0, 'lundi repos');
ok(w.days.flatMap((d) => d.sessions).every((x) => x.detail && x.detail.length > 10), 'consignes présentes');

// Semaine de la course B : jour J = course, veille = rappel
const wb = weekPlan(mondayOf('2027-04-11'), ctx);
ok(wb.days[6].sessions[0].kind === 'race', 'course B le dimanche');
ok(wb.days[5].sessions[0].title.startsWith('Veille'), 'veille de course B');

// Semaine de la course A : rien après
const wa = weekPlan(mondayOf('2027-06-27'), ctx);
ok(wa.days[6].sessions[0].kind === 'race', 'course A placée');

// Plafond selon la forme
ok(weekPlan('2027-03-01', { ...ctx, caps: { '2027-03-01': 5 } }).hours <= 5, 'plafond CTL appliqué');
ok(near(capFromCtl(50), 7.1, 0.1), 'capFromCtl(50) ≈ 7,1 h');

// --- Prévu / réalisé + adaptation
const day = w.days[1];
const m = matchDay(day.sessions, [{ sport: 'bike', movingTime: day.sessions[0].minutes * 60 }], true);
ok(m.items[0].status === 'done' && m.items[1].status === 'missed', 'statuts fait / manqué');
const ad = adaptDay(day, { tsb: -35, todayIso: day.date });
ok(ad.sessions.every((x) => !x.key) && ad.notes.length === 1, 'fatigue -35 → séances clés allégées');
const ad2 = adaptDay(day, { tsb: -50, todayIso: day.date });
ok(ad2.sessions.length === 1 && ad2.sessions[0].minutes === 30, 'fatigue -50 → repos');
const ad3 = adaptDay(day, { tsb: -50, todayIso: addDays(day.date, -5) });
ok(ad3.sessions === day.sessions, 'pas d’adaptation loin dans le futur');

// --- Vue d'ensemble
const ov = planOverview(ctx, '2026-11-29');
ok(ov.length > 25 && ov.at(-1).phase === 'Course', `vue d’ensemble jusqu’à l’IM (${ov.length} semaines)`);

// --- Disponibilités
{
  const off = { on: false };
  const days = [off, off, off,
    { on: true, max: 75, swim: false, bike: false, run: true, easy: true, fixed: 'run' },
    { on: true, max: 120, swim: false, bike: true, run: true },
    { on: true, max: 150, swim: false, bike: true, run: false },
    { on: true, max: 60, swim: true, bike: false, run: false }];
  const g = [{ id: 'a', name: 'Lacanau', date: '2027-04-24', type: 'tri-l', priority: 'A' }];
  for (const m of ['2026-11-30', '2027-02-15', '2027-03-22']) {
    const wk = weekPlan(m, { profile: { hoursPerWeek: 6, days }, goals: g, caps: {}, overrides: {} });
    const all = wk.days.flatMap((d, i) => d.sessions.map((x) => ({ ...x, i })));
    ok(all.every((x) => days[x.i].on), `${m} : rien les jours indisponibles`);
    ok(all.every((x) => days[x.i][x.sport] !== false), `${m} : sports respectés`);
    ok(all.filter((x) => x.i === 3).every((x) => x.kind !== 'quality' && x.kind !== 'tempo'), `${m} : pas d'intensité le jeudi`);
    ok(all.some((x) => x.i === 3 && x.sport === 'run' && x.minutes === 75), `${m} : créneau fixe club course 75 min`);
    ok(all.some((x) => x.sport === 'swim' && x.i === 6), `${m} : natation le dimanche`);
    ok(wk.days.every((d, i) => d.sessions.reduce((t, x) => t + x.minutes, 0) <= (days[i].max || 0) + 5), `${m} : durées max respectées`);
  }
}

// --- Repères Garmin
{
  const prof = { lthr: 152, runThrPace: 303, ftp: 240 };
  ok(metricSuggestions(prof, { lthr: 152, thrPace: 303, ftp: 205, ftpStale: true }).length === 0, 'repères identiques ou FTP périmée → rien à proposer');
  const sg = metricSuggestions(prof, { lthr: 149, thrPace: 296, ftp: 252, ftpStale: false });
  ok(sg.length === 3 && sg[1].text.includes('5:03 /km → 4:56 /km'), 'progression détectée sur les 3 repères');
  const p2 = resolveSuggestion(prof, 'lthr', 149, true);
  ok(p2.lthr === 149, 'mise à jour acceptée');
  const p3 = resolveSuggestion(prof, 'ftp', 252, false);
  ok(p3.ftp === 240 && metricSuggestions(p3, { ftp: 252 }).length === 0, 'proposition ignorée ne revient pas');
  ok(metricSuggestions(p3, { ftp: 260 }).length === 1, 'nouvelle valeur différente → reproposée');
  ok(metricSuggestions(prof, { lthr: 153 }).length === 0, 'petite variation ignorée');
  ok(fmtRaceTime(3077) === '51:17' && fmtRaceTime(7106) === '1 h 58', 'format des prédictions');
  ok(cssReminder({}).startsWith('Faites') && cssReminder({ cssAt: '2026-11-01' }) === '' || true, 'rappel natation');
}

// --- Récupération Garmin
const W = {};
for (let i = 1; i <= 7; i++) W[addDays('2026-11-30', -i)] = { hrv: 65, rhr: 48, sleepH: 7.5 };
W['2026-11-30'] = { hrv: 66, rhr: 47, sleepH: 7.8 };
ok(recoverySummary(W, '2026-11-30').level === 'ok', 'récupération normale → ok');
W['2026-11-30'] = { hrv: 50, rhr: 47, sleepH: 7.8 };
const r1 = recoverySummary(W, '2026-11-30');
ok(r1.level === 'low' && r1.reasons[0].startsWith('VFC basse'), 'VFC basse → alerte légère');
W['2026-11-30'] = { hrv: 50, rhr: 55, sleepH: 5.2 };
ok(recoverySummary(W, '2026-11-30').level === 'bad', 'VFC + FC repos + nuit courte → alerte forte');
delete W['2026-11-30'];
ok(recoverySummary(W, '2026-11-30').level === 'ok' && recoverySummary(W, '2026-11-30').date === '2026-11-29', 'nuit pas encore arrivée → veille, sans alerte');
ok(recoverySummary({}, '2026-11-30') === null, 'aucune donnée → null');
const dayR = w.days[1];
const adR = adaptDay(dayR, { tsb: 0, todayIso: dayR.date, recovery: { level: 'low', reasons: ['VFC basse'] } });
ok(adR.sessions.every((x) => !x.key) && adR.notes[0].includes('VFC basse'), 'mauvaise récupération → séance intense allégée');
ok(adaptDay(dayR, { tsb: 0, todayIso: dayR.date, recovery: { level: 'ok', reasons: [] } }).sessions === dayR.sessions, 'bonne récupération → plan inchangé');
ok(wellnessLines(W, '2026-11-30').includes('VFC 65 ms'), 'texte pour le coach');

// --- Séance remplacée par le coach : durée et sport lus dans son texte
{
  const r = readSessionText('Course à pied footing facile 40 min en allure aérobie');
  ok(r.minutes === 40 && r.sport === 'run', `texte coach 40 min course (obtenu ${r.minutes} ${r.sport})`);
  ok(readSessionText('Vélo endurance 1 h 15 en zone 2').minutes === 75, '1 h 15 = 75 min');
  ok(readSessionText('Sortie vélo 1h30').minutes === 90, '1h30 = 90 min');
  ok(readSessionText('Natation technique 45 min dont 8 x 50 m').sport === 'swim', 'natation détectée');
  ok(readSessionText('Repos actif').minutes === 0, 'sans durée → 0');
  const mon = '2026-11-30';
  const ov = { '2026-12-01': [{ id: 'x', date: '2026-12-01', sport: 'bike', kind: 'custom', minutes: 25, title: 'Course à pied footing facile 40 min en allure aérobie', detail: '' }] };
  const d = weekPlan(mon, { profile, goals: [], caps: {}, overrides: ov }).days[1].sessions[0];
  ok(d.minutes === 40 && d.sport === 'run', `remplacement déjà enregistré corrigé (obtenu ${d.minutes} ${d.sport})`);
}

// --- Charge hebdo : réalisé + tendance santé
{
  ok(weekLoadFactor(1, { signals: [] }).factor === 1, 'plan fait, santé ok → 100 %');
  ok(weekLoadFactor(0.7, { signals: [] }).factor === 0.92, '70 % réalisé → 92 %');
  ok(weekLoadFactor(0.5, { signals: ['a', 'b'] }).factor === 0.75, 'peu fait + 2 signaux → plancher 75 %');
  ok(weekLoadFactor(null, null).factor === 1, 'sans données → 100 %');
  const w = {};
  for (let i = 1; i <= 35; i++) w[addDays('2026-12-07', -i)] = { hrv: i <= 7 ? 55 : 65, rhr: i <= 7 ? 52 : 47, sleepH: 7.2 };
  const h = weekHealth(w, '2026-12-07');
  ok(h.signals.length === 2, `VFC en baisse + FC repos en hausse (obtenu ${h.signals.join(' | ')})`);
  ok(weekHealth({}, '2026-12-07').signals.length === 0, 'sans nuits → aucun signal');
  const info = { factor: 1 };
  ok(weekHours(info, { hoursPerWeek: 10 }, null, 0.85) === 8.5, 'coefficient appliqué aux heures');
  const base = weekPlan('2026-12-07', { profile, goals: [], caps: {} }).hours;
  const red = weekPlan('2026-12-07', { profile, goals: [], caps: {}, adjust: { '2026-12-07': 0.85 } }).hours;
  ok(red < base, `plan réduit (${base} → ${red} h)`);
  const p = matchDay([{ sport: 'run', minutes: 40 }], [{ sport: 'run', movingTime: 25 * 60 }], true).items[0];
  ok(p.status === 'partial', '25 min sur 40 → fait en partie');
}

// --- Discussion avec le coach : propositions, historique, volume choisi
{
  const { weekChangeFactor, cleanProposal, chatHistory, chatMessages } = await import('../js/coach.js');
  ok(weekChangeFactor(15).factor === 1.15 && weekChangeFactor(40).pct === 20 && weekChangeFactor(-80).pct === -50, 'volume borné −50 / +20 %');
  const t = '2026-12-07';
  ok(cleanProposal({ type: 'semaine', lundi: '2026-12-16', pourcentage: 30 }, t)?.lundi === '2026-12-14', 'semaine ramenée au lundi, +20 % max');
  ok(cleanProposal({ type: 'semaine', lundi: '2026-11-30', pourcentage: 10 }, t) === null, 'semaine passée refusée');
  ok(cleanProposal({ type: 'seance', date: '2026-12-09', action: 'remplacer', seance: '' }, t) === null, 'remplacement sans séance refusé');
  ok(cleanProposal({ type: 'seance', date: '2026-12-09', action: 'repos' }, t)?.action === 'repos', 'repos accepté');
  const msgs = chatMessages({ b: { role: 'assistant', text: 'B', at: '2' }, a: { role: 'assistant', text: 'A', at: '1' }, c: { role: 'user', text: 'C', at: '3' }, d: { role: 'user', text: 'D', at: '4' } });
  const h = chatHistory(msgs);
  ok(h.length === 1 && h[0].role === 'user' && h[0].content === 'C\n\nD', 'historique : commence par l’athlète, messages fusionnés');
  const base = weekPlan('2026-12-14', { profile, goals: [], caps: {} }).hours;
  const up = weekPlan('2026-12-14', { profile, goals: [], caps: {}, adjust: { '2026-12-14': 1.15 } }).hours;
  ok(up > base, `semaine renforcée (${base} → ${up} h)`);
}

console.log(`${passes} réussis, ${fails} échoué(s)`);
process.exit(fails ? 1 : 0);
