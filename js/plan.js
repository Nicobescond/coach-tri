// Plan d'entraînement : périodisation à rebours depuis la course A, semaines types, adaptation.
import { addDays, mondayOf, daysBetween, dayIndex, round5, fmtPace, today } from './util.js';
import { thresholdHR } from './load.js';

export const RACE_TYPES = {
  'tri-s':   { label: 'Triathlon S (sprint)',        family: 'tri',  taper: 1, bike: [0.90, 1.00], run: [0.97, 1.00] },
  'tri-m':   { label: 'Triathlon M (olympique)',     family: 'tri',  taper: 1, bike: [0.85, 0.92], run: [1.00, 1.04] },
  'tri-l':   { label: 'Triathlon L (70.3)',          family: 'tri',  taper: 2, bike: [0.76, 0.82], run: [1.07, 1.12] },
  'tri-xl':  { label: 'Triathlon XL (Ironman)',      family: 'tri',  taper: 2, bike: [0.68, 0.74], run: [1.15, 1.22] },
  'swimrun': { label: 'Swimrun',                     family: 'tri',  taper: 1, bike: [0.70, 0.80], run: [1.05, 1.12] },
  'run-10k': { label: 'Course 10 km',                family: 'run',  taper: 1, bike: [0.70, 0.80], run: [0.96, 0.99] },
  'run-21k': { label: 'Semi-marathon',               family: 'run',  taper: 1, bike: [0.70, 0.80], run: [1.02, 1.05] },
  'run-42k': { label: 'Marathon',                    family: 'run',  taper: 2, bike: [0.70, 0.80], run: [1.07, 1.11] },
  'trail':   { label: 'Trail',                       family: 'run',  taper: 1, bike: [0.70, 0.80], run: [1.10, 1.25] },
  'bike':    { label: 'Cyclosportive',               family: 'bike', taper: 1, bike: [0.72, 0.82], run: [1.10, 1.20] },
  'other':   { label: 'Autre',                       family: 'tri',  taper: 1, bike: [0.75, 0.85], run: [1.05, 1.10] },
};

const SPLIT = {
  tri:  { swim: 0.18, bike: 0.50, run: 0.32 },
  run:  { swim: 0,    bike: 0.15, run: 0.85 },
  bike: { swim: 0,    bike: 0.85, run: 0.15 },
};

// Semaine type : [jour (0 = lundi), sport, nature, part du volume hebdo de ce sport]
const TEMPLATES = {
  tri: [
    [1, 'bike', 'quality', 0.25], [1, 'swim', 'technique', 0.35],
    [2, 'run', 'quality', 0.25],
    [3, 'swim', 'endurance', 0.35], [3, 'bike', 'endurance', 0.20],
    [4, 'run', 'easy', 0.20],
    [5, 'bike', 'long', 0.55], [5, 'run', 'brick', 0.10],
    [6, 'run', 'long', 0.45], [6, 'swim', 'long', 0.30],
  ],
  run: [
    [1, 'run', 'quality', 0.20],
    [2, 'run', 'easy', 0.17], [2, 'bike', 'endurance', 0.50],
    [3, 'run', 'tempo', 0.18],
    [5, 'run', 'easy', 0.15], [5, 'bike', 'endurance', 0.50],
    [6, 'run', 'long', 0.30],
  ],
  bike: [
    [1, 'bike', 'quality', 0.20],
    [2, 'run', 'easy', 0.50],
    [3, 'bike', 'tempo', 0.20],
    [4, 'bike', 'easy', 0.10],
    [5, 'bike', 'long', 0.35],
    [6, 'bike', 'endurance', 0.15], [6, 'run', 'easy', 0.50],
  ],
};

const KEY_KINDS = new Set(['quality', 'tempo', 'long', 'brick', 'race']);

const PHASE_HELP = {
  'Foncier': "Construire l'endurance : beaucoup de zone 2, un peu d'intensité contrôlée.",
  'Développement': 'Monter le seuil et la puissance : séances au seuil, volume stable.',
  'Spécifique': "S'habituer à l'allure de course, enchaînements, nutrition.",
  'Affûtage': 'Baisser le volume, garder des rappels d’intensité, arriver frais.',
  'Course': 'Semaine de course : peu de volume, du repos, des rappels courts.',
  'Récupération': 'Récupérer de la course : uniquement du facile.',
  'Maintien': "Aucune course à venir : entretenir la forme. Ajoutez vos objectifs 2027.",
};
export const phaseHelp = (phase) => PHASE_HELP[phase] || '';

function byDate(a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }

/** Phase d'entraînement de la semaine qui contient `dateIso`. */
export function phaseInfo(dateIso, goals = []) {
  const sorted = goals.filter((g) => g.date).slice().sort(byDate);
  const monday = mondayOf(dateIso);

  // Récupération après une course A ou B récente
  const recent = sorted.filter((g) => g.priority !== 'C' && g.date < monday
    && daysBetween(g.date, monday) <= (['tri-xl', 'run-42k'].includes(g.type) ? 13 : 6));
  if (recent.length) {
    const race = recent[recent.length - 1];
    return { phase: 'Récupération', race, weeksToRace: null, recovery: false, factor: 0.45, family: family(race) };
  }

  const target = sorted.find((g) => g.priority === 'A' && g.date >= monday) || sorted.find((g) => g.date >= monday);
  if (!target) return { phase: 'Maintien', race: null, weeksToRace: null, recovery: false, factor: 0.7, family: null };

  const w = Math.round(daysBetween(monday, mondayOf(target.date)) / 7);
  const taper = RACE_TYPES[target.type]?.taper ?? 1;
  let phase, factor, recovery = false;
  if (w === 0) { phase = 'Course'; factor = 0.4; }
  else if (w <= taper) { phase = 'Affûtage'; factor = taper === 2 ? (w === 2 ? 0.75 : 0.55) : 0.6; }
  else {
    const k = w - taper; // semaines avant l'affûtage
    if (k <= 4) { phase = 'Spécifique'; factor = 1.0; }
    else if (k <= 12) { phase = 'Développement'; factor = 0.95; }
    else { phase = 'Foncier'; factor = 0.8; }
    recovery = k >= 5 && (k - 5) % 4 === 0;
    if (recovery) factor *= 0.65;
  }
  return { phase, race: target, weeksToRace: w, recovery, factor, family: family(target) };
}

function family(goal) { return RACE_TYPES[goal?.type]?.family || 'tri'; }

/** Heures prévues pour la semaine. `cap` = plafond lié à la forme actuelle (semaines proches). */
export function weekHours(info, profile, cap) {
  let h = (Number(profile?.hoursPerWeek) || 8) * info.factor;
  if (cap) h = Math.min(h, cap);
  return Math.round(h * 10) / 10;
}

/** Plafond hebdo raisonnable d'après la forme (CTL) : on ne double pas la charge du jour au lendemain. */
export function capFromCtl(ctl) { return Math.max(4, (7 * (ctl + 6)) / 55); }

/**
 * Séances prévues pour une semaine (lundi → dimanche).
 * ctx = { profile, goals, caps: { [lundi]: heures }, overrides: { [date]: [séances] } }
 * Retourne { monday, info, hours, days: [{ date, sessions }] }.
 */
export function weekPlan(monday, ctx) {
  const { profile = {}, goals = [], caps = {}, overrides = {} } = ctx;
  const info = phaseInfo(monday, goals);
  const fam = info.family || profile.mainSport || 'tri';
  const hours = weekHours(info, profile, caps[monday]);
  const split = SPLIT[fam];
  const days = Array.from({ length: 7 }, (_, i) => ({ date: addDays(monday, i), sessions: [] }));

  for (const [day, sport, kind0, share] of TEMPLATES[fam]) {
    let kind = kind0;
    if (info.phase === 'Récupération') kind = kind === 'technique' ? 'technique' : 'easy';
    if (info.phase === 'Foncier' && kind === 'brick') kind = 'easy';
    if (info.phase === 'Maintien' && (kind === 'brick')) kind = 'easy';
    const minutes = hours * 60 * split[sport] * share;
    if (minutes < 20) continue;
    days[day].sessions.push(makeSession(days[day].date, sport, kind, round5(minutes), info, profile));
  }

  // Courses dans la semaine (cible ou course B/C) : jour J = course, veille = rappel, lendemain(s) = repos
  const racesThisWeek = goals.filter((g) => g.date >= monday && g.date <= addDays(monday, 6));
  for (const race of racesThisWeek) {
    const idx = daysBetween(monday, race.date);
    const fRace = family(race);
    days[idx].sessions = [{
      id: `${race.date}-race`, date: race.date, sport: fRace === 'tri' ? 'other' : fRace, kind: 'race',
      minutes: 0, key: true, title: `Course : ${race.name || RACE_TYPES[race.type]?.label}`,
      detail: `Objectif : ${race.target || 'à définir'}. Échauffement court, partir prudemment, nutrition selon le plan.`,
    }];
    if (idx > 0) {
      const veille = days[idx - 1];
      veille.sessions = [{
        id: `${veille.date}-openers`, date: veille.date, sport: fRace === 'bike' ? 'bike' : 'run', kind: 'easy',
        minutes: 20, key: false, title: 'Veille de course — rappel',
        detail: '20 min facile avec 3 accélérations de 20 s. Préparer le matériel, bien manger, dormir.',
      }];
    }
    if (race.priority !== 'C' && race === info.race) {
      for (let j = idx + 1; j < 7; j++) days[j].sessions = [];
    } else if (idx + 1 < 7) {
      days[idx + 1].sessions = days[idx + 1].sessions.map((s) => ({ ...s, kind: 'easy', minutes: Math.min(s.minutes, 45),
        title: titleFor(s.sport, 'easy'), detail: 'Récupération active après la course.' }));
    }
  }

  for (const d of days) if (overrides[d.date]) d.sessions = overrides[d.date];
  return { monday, info, hours, days };
}

function titleFor(sport, kind) {
  const s = { swim: 'Natation', bike: 'Vélo', run: 'Course à pied', other: 'Séance' }[sport];
  const k = { quality: 'qualité', tempo: 'tempo', long: 'longue', endurance: 'endurance', easy: 'facile',
    technique: 'technique', brick: 'enchaînement', race: 'course' }[kind] || kind;
  return `${s} — ${k}`;
}

export function makeSession(date, sport, kind, minutes, info, p = {}) {
  return {
    id: `${date}-${sport}-${kind}`, date, sport, kind, minutes,
    key: KEY_KINDS.has(kind), title: titleFor(sport, kind),
    detail: describe(sport, kind, minutes, info, p),
  };
}

function describe(sport, kind, minutes, info, p) {
  const phase = info.phase;
  const rt = RACE_TYPES[info.race?.type] || RACE_TYPES.other;
  const lthr = thresholdHR(p);
  const W = (lo, hi) => (p.ftp ? ` (${Math.round(p.ftp * lo)}–${Math.round(p.ftp * hi)} W)` : '');
  const P = (lo, hi) => (p.runThrPace ? ` (${fmtPace(p.runThrPace * lo)}–${fmtPace(p.runThrPace * hi)} /km)` : '');
  const C = (lo, hi) => (p.css ? ` (${fmtPace(p.css * lo)}–${fmtPace(p.css * hi)} /100 m)` : '');
  const H = (lo, hi) => (lthr ? `, FC ${Math.round(lthr * lo)}–${Math.round(lthr * hi)}` : '');
  const late = phase === 'Affûtage' || phase === 'Course';
  const light = info.recovery ? ' Semaine allégée : rester facile entre les efforts.' : '';

  if (sport === 'bike') {
    if (kind === 'easy') return `Tourner les jambes en zone 1–2${W(0.5, 0.65)}, cadence souple.`;
    if (kind === 'endurance') return `Endurance zone 2${W(0.56, 0.75)}${H(0.81, 0.89)}. Cadence 85–95.`;
    if (kind === 'long') {
      let t = `Sortie longue zone 2${W(0.56, 0.75)}.`;
      if (phase === 'Spécifique') t += ` Dont 2 × 30 min à allure course${W(...rt.bike)}.`;
      if (minutes >= 120) t += ' Boire et manger toutes les 20 min (60–90 g de glucides par heure).';
      return t + light;
    }
    if (kind === 'quality' || kind === 'tempo') {
      if (late) return `Échauffement 15 min, 4 × 3 min allure course${W(...rt.bike)}, récup 3 min. Rester frais.`;
      if (phase === 'Spécifique') return `Échauffement 15 min, 3 × 15 min allure course${W(...rt.bike)}, récup 5 min.` + light;
      if (phase === 'Développement' && kind === 'quality') return `Échauffement 15 min, 4 × 8 min au seuil${W(0.95, 1.02)}, récup 4 min.` + light;
      return `Échauffement 15 min, 3 × 10 min tempo${W(0.76, 0.88)}, récup 5 min.` + light;
    }
  }
  if (sport === 'run') {
    const z2 = `${P(1.2, 1.3)}${H(0.85, 0.89)}`;
    if (kind === 'easy') return `Footing facile${z2}, en aisance respiratoire.`;
    if (kind === 'endurance') return `Endurance${z2}. Finir par 4 lignes droites de 20 s.`;
    if (kind === 'brick') return `Enchaîner directement après le vélo : ${minutes} min à allure course${P(...rt.run)}. Travailler la transition.`;
    if (kind === 'long') {
      let t = `Sortie longue zone 2${z2}.`;
      if (phase === 'Spécifique' && info.family === 'run') t += ` Dernier tiers à allure course${P(...rt.run)}.`;
      else if (phase === 'Spécifique') t += ' Rester très régulier, tester la nutrition de course.';
      return t + light;
    }
    if (kind === 'tempo') {
      if (late) return `Échauffement 15 min, 3 × 3 min allure course${P(...rt.run)}, récup 2 min.`;
      return `Échauffement 15 min, 20–30 min tempo${P(1.03, 1.08)}, retour au calme.` + light;
    }
    if (kind === 'quality') {
      if (late) return `Échauffement 15 min, 4 × 3 min allure course${P(...rt.run)}, récup 2 min.`;
      if (phase === 'Spécifique') return `Échauffement 20 min, 3 × 10 min allure course${P(...rt.run)}, récup 3 min.` + light;
      if (phase === 'Développement') return `Échauffement 20 min, 5 × 1000 m au seuil${P(0.98, 1.02)}, récup 2 min.` + light;
      return 'Footing 20 min puis 8 × 30 s en côte, récup en descente trottinée.' + light;
    }
  }
  if (sport === 'swim') {
    if (kind === 'technique') return `Échauffement 300 m, éducatifs 4 × 50 m, 10 × 100 m${C(1.05, 1.1)} récup 15 s, 200 m souple.`;
    if (kind === 'easy') return `Nage souple et technique${C(1.1, 1.2)}.`;
    if (kind === 'long') return `Endurance longue${C(1.08, 1.15)}. En eau libre si possible : visée, départ groupé.`;
    if (late) return 'Séance courte : 400 m souple, 8 × 50 m vite récup 20 s, 200 m souple.';
    if (phase === 'Foncier' || phase === 'Maintien') return `Nage continue, 3 × 400 m${C(1.08, 1.15)}, pull-buoy sur le dernier.`;
    return `Échauffement 400 m, 5 × 300 m à la CSS${C(1.0, 1.04)} récup 20 s, 200 m souple.` + light;
  }
  return `${minutes} min.`;
}

// ---------- Prévu vs réalisé ----------

/** Associe les activités d'un jour aux séances prévues (par sport). */
export function matchDay(sessions, acts, isPast) {
  const pool = acts.slice();
  const items = sessions.map((s) => {
    const i = pool.findIndex((a) => a.sport === s.sport || (s.kind === 'race'));
    let actualMin = 0, status = isPast ? 'missed' : 'todo';
    if (i >= 0) {
      const a = pool.splice(i, 1)[0];
      actualMin = a.movingTime / 60;
      status = !s.minutes || actualMin >= s.minutes * 0.7 ? 'done' : 'partial';
      return { session: s, activity: a, actualMin, status };
    }
    return { session: s, activity: null, actualMin, status };
  });
  return { items, extras: pool };
}

/** Taux de réalisation d'une semaine passée ou en cours (minutes faites / minutes prévues jusqu'à hier). */
export function weekCompliance(week, actsByDate, upTo = today()) {
  let planned = 0, done = 0;
  for (const d of week.days) {
    if (d.date >= upTo) continue;
    for (const s of d.sessions) planned += s.minutes;
    for (const a of actsByDate.get(d.date) || []) done += a.movingTime / 60;
  }
  return planned ? Math.min(1.5, done / planned) : null;
}

/**
 * Adaptation automatique des séances d'aujourd'hui et de demain selon la fraîcheur,
 * et signalement d'une séance clé manquée hier.
 */
export function adaptDay(day, { tsb, todayIso = today(), yesterday, recovery }) {
  const notes = [];
  const offset = daysBetween(todayIso, day.date);
  if (offset < 0 || offset > 1) return { sessions: day.sessions, notes };
  let sessions = day.sessions;
  const hasRace = sessions.some((s) => s.kind === 'race');

  if (!hasRace && tsb < -45) {
    sessions = sessions.length ? [{
      ...sessions[0], kind: 'easy', minutes: 30, key: false, title: 'Repos ou 30 min très facile',
      detail: `Fatigue très élevée (fraîcheur ${tsb}). Priorité au sommeil et à la récupération.`, adapted: true,
    }] : sessions;
    notes.push(`Fatigue très élevée (fraîcheur ${tsb}) : séance remplacée par du repos.`);
  } else if (!hasRace && tsb < -30) {
    sessions = sessions.map((s) => (KEY_KINDS.has(s.kind) ? {
      ...s, kind: 'endurance', key: false, minutes: round5(s.minutes * 0.7), adapted: true,
      title: `${s.title} → allégée`,
      detail: `Fatigue élevée (fraîcheur ${tsb}) : faire la même durée réduite, tout en zone 2, sans intensité.`,
    } : s));
    if (sessions.some((s) => s.adapted)) notes.push(`Fatigue élevée (fraîcheur ${tsb}) : les séances intenses sont allégées.`);
  }

  // Données Garmin de la nuit (VFC, FC au repos, sommeil) : allège l'intensité du jour si la récupération est mauvaise
  if (!hasRace && offset === 0 && recovery && recovery.level !== 'ok' && !sessions.some((s) => s.adapted)) {
    const why = recovery.reasons.join(', ');
    sessions = sessions.map((s) => (KEY_KINDS.has(s.kind) ? {
      ...s, kind: 'endurance', key: false, adapted: true,
      minutes: round5(s.minutes * (recovery.level === 'bad' ? 0.6 : 0.75)),
      title: `${s.title} → allégée`,
      detail: `Récupération insuffisante (${why}) : même séance raccourcie, tout en zone 2, sans intensité.`,
    } : s));
    const touched = sessions.some((s) => s.adapted);
    notes.push(`Récupération insuffisante : ${why}. ${touched ? 'Les séances intenses du jour sont allégées.' : 'Restez à une intensité facile.'}`
      + (recovery.level === 'bad' ? ' Si vous vous sentez mal, prenez plutôt une journée de repos.' : ''));
  }

  if (offset === 0 && yesterday) {
    const missedKey = yesterday.items.filter((it) => it.status === 'missed' && it.session.key);
    if (missedKey.length) {
      notes.push(`Séance clé manquée hier (${missedKey.map((m) => m.session.title).join(', ')}) : on ne rattrape pas, on reprend le plan normalement.`);
    }
  }
  return { sessions, notes };
}

/** Vue d'ensemble semaine par semaine jusqu'à la dernière course saisie (max 70 semaines). */
export function planOverview(ctx, fromIso = today()) {
  const last = (ctx.goals || []).map((g) => g.date).filter(Boolean).sort().pop();
  if (!last) return [];
  const out = [];
  for (let m = mondayOf(fromIso), n = 0; m <= mondayOf(last) && n < 70; m = addDays(m, 7), n++) {
    const info = phaseInfo(m, ctx.goals);
    const races = ctx.goals.filter((g) => g.date >= m && g.date <= addDays(m, 6));
    out.push({ monday: m, phase: info.phase, recovery: info.recovery, hours: weekHours(info, ctx.profile, ctx.caps?.[m]), races });
  }
  return out;
}

export { dayIndex };
