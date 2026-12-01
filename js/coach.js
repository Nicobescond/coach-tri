// Coach IA : Claude, appelé via le Worker (la clé API n'est jamais dans l'application).
import { kv } from './db.js';
import { workerFetch } from './strava.js';
import { activityTSS } from './load.js';
import { phaseInfo, weekPlan, RACE_TYPES, readSessionText } from './plan.js';
import { addDays, mondayOf, today, fmtDuration, fmtPace, SPORTS, fmtDate } from './util.js';
import { wellnessLines } from './wellness.js';
import { fmtRaceTime } from './metrics.js';

function recoveryBlock(state) {
  const w = wellnessLines(state.wellness, today());
  const m = state.garminMetrics;
  const pred = m?.predictions ? Object.entries(m.predictions).map(([k, v]) => `${k} ${fmtRaceTime(v)}`).join(', ') : '';
  const extra = [m?.weight && `poids ${m.weight} kg`, pred && `prédictions Garmin : ${pred}`].filter(Boolean).join(' ; ');
  return (w ? `\n\n## Récupération (Garmin, 7 dernières nuits)\n${w}` : '') + (extra ? `\n\n## Repères Garmin\n${extra}` : '');
}

const SYSTEM = `Tu es l'entraîneur personnel d'un athlète d'endurance (triathlon, course, vélo).
Tu tutoies l'athlète, tu écris en français, de façon directe, concrète et bienveillante.
Tu t'appuies uniquement sur les données fournies (séances, charge, plan, objectifs) ; si une donnée manque, dis-le simplement.
Tes conseils sont prudents : en cas de douleur, de maladie ou de signe inquiétant, tu recommandes le repos et l'avis d'un médecin.
Pas de jargon inutile : CTL = forme, ATL = fatigue, TSB = fraîcheur.`;

function describeActivity(a, profile) {
  const { tss, method } = activityTSS(a, profile);
  const parts = [`${a.date} — ${SPORTS[a.sport]?.label || a.type} « ${a.name} »`, `durée ${fmtDuration(a.movingTime / 60)}`];
  if (a.distance) parts.push(`${(a.distance / 1000).toFixed(1)} km`);
  if (a.sport === 'run' && a.distance) parts.push(`allure ${fmtPace(a.movingTime / (a.distance / 1000))}/km`);
  if (a.sport === 'swim' && a.distance) parts.push(`allure ${fmtPace(a.movingTime / (a.distance / 100))}/100 m`);
  if (a.weightedWatts) parts.push(`NP ${a.weightedWatts} W`); else if (a.avgWatts) parts.push(`moy. ${Math.round(a.avgWatts)} W`);
  if (a.avgHr) parts.push(`FC moy. ${Math.round(a.avgHr)}${a.maxHr ? ` / max ${a.maxHr}` : ''}`);
  if (a.elevation) parts.push(`D+ ${Math.round(a.elevation)} m`);
  parts.push(`TSS ${tss} (${method})`);
  return parts.join(', ');
}

function profileText(p) {
  return [
    p.ftp && `FTP ${p.ftp} W`, p.runThrPace && `seuil course ${fmtPace(p.runThrPace)}/km`,
    p.css && `CSS ${fmtPace(p.css)}/100 m`, p.hrMax && `FC max ${p.hrMax}`, p.lthr && `FC seuil ${p.lthr}`,
    `${p.hoursPerWeek || 8} h disponibles par semaine`, p.notes && `Notes : ${p.notes}`,
  ].filter(Boolean).join(' ; ');
}

function goalsText(goals) {
  if (!goals.length) return 'Aucun objectif saisi.';
  return goals.slice().sort((a, b) => a.date.localeCompare(b.date)).map((g) =>
    `- ${g.date} : ${g.name} (${RACE_TYPES[g.type]?.label || g.type}, priorité ${g.priority}${g.target ? `, objectif ${g.target}` : ''})`).join('\n');
}

function weeklyHistory(acts, profile, weeks = 4) {
  const lines = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const m = addDays(mondayOf(today()), -7 * i);
    const end = addDays(m, 6);
    const w = acts.filter((a) => a.date >= m && a.date <= end);
    const by = {};
    let tss = 0;
    for (const a of w) { by[a.sport] = (by[a.sport] || 0) + a.movingTime / 60; tss += activityTSS(a, profile).tss; }
    const detail = Object.entries(by).map(([s, min]) => `${SPORTS[s].label} ${fmtDuration(min)}`).join(', ') || 'rien';
    lines.push(`- semaine du ${m} : ${detail} ; TSS ${tss}`);
  }
  return lines.join('\n');
}

function planText(state, from, days) {
  const out = [];
  for (let d = from, n = 0; n < days; d = addDays(d, 1), n++) {
    const wk = weekPlan(mondayOf(d), state.planCtx);
    const day = wk.days.find((x) => x.date === d);
    const s = day.sessions.map((x) => `${x.title}${x.minutes ? ` ${fmtDuration(x.minutes)}` : ''}`).join(' + ') || 'repos';
    out.push(`- ${d} (${fmtDate(d, { weekday: 'long' })}) : ${s}`);
  }
  return out.join('\n');
}

/** Coefficients de charge déjà appliqués au plan (réalisé + tendance santé), pour que le coach ne les double pas. */
function loadText(state) {
  const lines = Object.entries(state.loadAdjust || {}).filter(([, a]) => a.reasons.length)
    .map(([m, a]) => `Charge de la semaine du ${m} déjà ajustée à ${Math.round(a.factor * 100)} % : ${a.reasons.join(', ')}.`);
  return lines.length ? `${lines.join('\n')}\n` : '';
}

function context(state) {
  const info = phaseInfo(today(), state.goals);
  const f = state.fitness;
  return `## Profil\n${profileText(state.profile)}

## Objectifs\n${goalsText(state.goals)}

## Situation\nAujourd'hui : ${today()}. Phase : ${info.phase}${info.recovery ? ' (semaine allégée)' : ''}${info.race ? `, course cible ${info.race.name} dans ${info.weeksToRace} semaine(s)` : ''}.
Forme (CTL) ${f.ctl}, fatigue (ATL) ${f.atl}, fraîcheur (TSB) ${f.tsb}.
${loadText(state)}
## 4 dernières semaines\n${weeklyHistory(state.acts, state.profile)}${recoveryBlock(state)}`;
}

function extractJson(resp) {
  if (resp.stop_reason === 'refusal') throw new Error('Le coach n’a pas pu répondre à cette demande.');
  const text = (resp.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  try { return JSON.parse(text); } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error('Réponse du coach illisible.');
  }
}

async function ask(user, schema, effort = 'medium') {
  const resp = await workerFetch('/coach', {
    method: 'POST',
    body: { system: SYSTEM, messages: [{ role: 'user', content: user }], schema, effort },
  });
  return extractJson(resp);
}

const ACTIVITY_SCHEMA = {
  type: 'object',
  properties: {
    commentaire: { type: 'string', description: '3 à 5 phrases : comment la séance s’est passée par rapport au plan et à l’objectif.' },
    points_cles: { type: 'array', items: { type: 'string' }, description: '2 ou 3 points courts à retenir.' },
    alerte: { type: 'string', description: 'Point de vigilance (fatigue, intensité trop haute…) ou chaîne vide.' },
  },
  required: ['commentaire', 'points_cles', 'alerte'],
  additionalProperties: false,
};

export async function commentActivity(state, a) {
  const planned = weekPlan(mondayOf(a.date), state.planCtx).days.find((d) => d.date === a.date);
  const prevu = planned?.sessions.map((s) => `${s.title} ${fmtDuration(s.minutes)} : ${s.detail}`).join('\n') || 'repos';
  const sameDay = state.acts.filter((x) => x.date === a.date && x.id !== a.id).map((x) => describeActivity(x, state.profile));
  const user = `${context(state)}

## Séance prévue ce jour-là\n${prevu}

## Séance réalisée à commenter\n${describeActivity(a, state.profile)}${sameDay.length ? `\nAutres activités le même jour :\n${sameDay.join('\n')}` : ''}

Commente cette séance pour l'athlète.`;
  const r = await ask(user, ACTIVITY_SCHEMA, 'low');
  const comments = await kv.get('comments', {});
  comments[a.id] = { ...r, at: new Date().toISOString() };
  await kv.set('comments', comments);
  return comments[a.id];
}

const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    bilan: { type: 'string', description: 'Bilan de la semaine écoulée en 4 à 6 phrases.' },
    fatigue: { type: 'string', enum: ['faible', 'modérée', 'élevée'] },
    ajustements: {
      type: 'array',
      description: 'Ajustements proposés pour les 7 prochains jours (0 à 4). Uniquement si nécessaire.',
      items: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'Date AAAA-MM-JJ, dans les 7 prochains jours.' },
          action: { type: 'string', enum: ['repos', 'alleger', 'remplacer'] },
          seance: { type: 'string', description: 'Pour « remplacer » : la séance proposée avec sa durée. Sinon chaîne vide.' },
          raison: { type: 'string' },
        },
        required: ['date', 'action', 'seance', 'raison'],
        additionalProperties: false,
      },
    },
  },
  required: ['bilan', 'fatigue', 'ajustements'],
  additionalProperties: false,
};

export async function weeklyReview(state) {
  const from = addDays(today(), -7);
  const last7 = state.acts.filter((a) => a.date >= from).map((a) => describeActivity(a, state.profile));
  const user = `${context(state)}

## Plan des 7 derniers jours\n${planText(state, from, 7)}

## Réalisé sur les 7 derniers jours\n${last7.join('\n') || 'aucune activité'}

## Plan des 7 prochains jours\n${planText(state, today(), 7)}

Fais le bilan de la semaine et propose, seulement si c'est utile, des ajustements pour les 7 prochains jours.`;
  const r = await ask(user, REVIEW_SCHEMA, 'medium');
  r.ajustements = (r.ajustements || []).filter((x) => x.date >= today() && x.date <= addDays(today(), 7));
  const reviews = await kv.get('reviews', {});
  reviews[today()] = { ...r, at: new Date().toISOString(), applied: [] };
  await kv.set('reviews', reviews);
  return reviews[today()];
}

/** Applique un ajustement proposé par le coach au plan (remplace les séances de la date). */
export async function applyAdjustment(state, reviewDate, idx) {
  const reviews = await kv.get('reviews', {});
  const rev = reviews[reviewDate];
  const adj = rev.ajustements[idx];
  const day = weekPlan(mondayOf(adj.date), state.planCtx).days.find((d) => d.date === adj.date);
  const total = day.sessions.reduce((t, s) => t + s.minutes, 0);
  let sessions;
  if (adj.action === 'repos') sessions = [];
  else if (adj.action === 'alleger') {
    sessions = day.sessions.map((s) => ({ ...s, kind: 'easy', key: false, minutes: Math.max(20, Math.round(s.minutes * 0.6 / 5) * 5),
      title: `${s.title} → allégée`, detail: `Allégée par le coach : ${adj.raison}`, adapted: true }));
  } else {
    // Durée et sport de la séance proposée (et non ceux de la séance remplacée).
    const r = readSessionText(adj.seance);
    sessions = [{ id: `${adj.date}-coach`, date: adj.date, sport: r.sport || day.sessions[0]?.sport || 'other', kind: 'custom',
      minutes: r.minutes || total || 45, key: false, title: adj.seance || 'Séance du coach', detail: adj.raison, adapted: true }];
  }
  const overrides = await kv.get('overrides', {});
  overrides[adj.date] = sessions;
  await kv.set('overrides', overrides);
  rev.applied = [...new Set([...(rev.applied || []), idx])];
  await kv.set('reviews', reviews);
}
