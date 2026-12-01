import { weekPlan, matchDay, adaptDay, phaseHelp } from '../plan.js';
import { tsbLabel } from '../load.js';
import { commentActivity } from '../coach.js';
import { addDays, mondayOf, today, fmtDate, esc, daysBetween, fmtHours, fmtDuration } from '../util.js';
import { sessionHTML, activityHTML, busy, suggestionsHTML, bindSuggestions, loadHTML } from './common.js';
import { metricSuggestions, resolveSuggestion } from '../metrics.js';
import { kv } from '../db.js';
import { recoverySummary, fmtH } from '../wellness.js';

/** Cadre « Récupération » (données Garmin de la nuit). */
function recoveryHTML(r) {
  if (!r) return '';
  const x = r.rec;
  const tone = (bad, warn) => (bad ? 'bad' : warn ? 'warn' : 'good');
  const tiles = [];
  if (Number.isFinite(x.sleepH)) tiles.push(['Sommeil', fmtH(x.sleepH), Number.isFinite(x.sleepScore) ? `score ${x.sleepScore}` : '', tone(x.sleepH < 6, x.sleepH < 7)]);
  if (Number.isFinite(x.hrv)) tiles.push(['VFC (HRV)', `${Math.round(x.hrv)} ms`, r.avg.hrv ? `moy. 7 j : ${Math.round(r.avg.hrv)}` : (x.hrvStatus || ''), tone(Number.isFinite(x.hrvLow) && x.hrv < x.hrvLow, r.avg.hrv && x.hrv < r.avg.hrv * 0.95)]);
  if (Number.isFinite(x.rhr)) tiles.push(['FC au repos', `${x.rhr}`, r.avg.rhr ? `moy. 7 j : ${Math.round(r.avg.rhr)}` : '', tone(r.avg.rhr && x.rhr >= r.avg.rhr + 5, r.avg.rhr && x.rhr >= r.avg.rhr + 3)]);
  if (Number.isFinite(x.bbHigh)) tiles.push(['Body Battery', `${x.bbHigh}`, 'maximum du jour', tone(x.bbHigh < 30, x.bbHigh < 60)]);
  if (Number.isFinite(x.readiness)) tiles.push(['Disponibilité', `${x.readiness}`, 'Garmin', tone(x.readiness < 25, x.readiness < 50)]);
  if (Number.isFinite(x.stress)) tiles.push(['Stress', `${x.stress}`, 'moyenne', tone(x.stress > 50, x.stress > 35)]);
  if (!tiles.length) return '';
  const msg = r.level === 'ok'
    ? (r.fresh ? 'Bonne récupération : séance prévue maintenue.' : 'Données de la nuit pas encore arrivées : affichage de la veille.')
    : `À surveiller : ${r.reasons.join(', ')}.`;
  return `<section class="card">
    <div class="card-head"><h2>Récupération</h2><span class="small muted">Garmin · nuit du ${esc(fmtDate(r.date, { day: 'numeric', month: 'short' }))}</span></div>
    <div class="tiles">${tiles.map(([label, value, sub, t]) => `<div class="tile"><div class="label">${label}</div>
      <div class="value num tone-${t}">${esc(value)}</div><div class="small muted">${esc(sub)}</div></div>`).join('')}</div>
    <p class="small tone-${r.level === 'ok' ? 'good' : r.level === 'low' ? 'warn' : 'bad'}" style="margin:10px 0 0">${esc(msg)}</p>
  </section>`;
}

const TRIATHLON_SPORTS = [
  ['swim', 'Natation'], ['bike', 'Vélo'], ['run', 'Course à pied'],
];

function dayOf(date, ctx) { return weekPlan(mondayOf(date), ctx).days.find((d) => d.date === date); }

function onboarding(s) {
  const steps = [
    [s.settings.appToken, 'Saisir le code d’accès dans Réglages', '#/reglages'],
    [s.connected, 'Connecter Strava', '#/reglages'],
    [s.goals.length, 'Saisir vos objectifs 2027', '#/objectifs'],
    [s.profile.ftp || s.profile.runThrPace || s.profile.hrMax, 'Renseigner vos repères (FTP, allure seuil, FC max)', '#/objectifs'],
  ];
  if (steps.every(([done]) => done)) return '';
  return `<div class="card">
    <h2>Pour démarrer</h2>
    <ol class="steps">${steps.map(([done, label, href]) => `<li>${done ? `<s class="muted">${label}</s>` : `<a href="${href}">${label}</a>`}</li>`).join('')}</ol>
  </div>`;
}

export async function render(el, s, app) {
  const t = today();
  const ctx = s.planCtx;
  const week = weekPlan(mondayOf(t), ctx);
  const info = week.info;

  const yDay = dayOf(addDays(t, -1), ctx);
  const yesterday = matchDay(yDay.sessions, s.actsByDate.get(yDay.date) || [], true);
  const recovery = recoverySummary(s.wellness, t);
  const todayAdapted = adaptDay(dayOf(t, ctx), { tsb: s.fitness.tsb, todayIso: t, yesterday, recovery });
  const m = matchDay(todayAdapted.sessions, s.actsByDate.get(t) || [], false);
  for (const it of m.items) {
    if (it.status === 'partial') {
      todayAdapted.notes.push(`Séance faite en partie (${fmtDuration(it.actualMin)} sur ${fmtDuration(it.session.minutes)}) : on ne rattrape pas, la charge de la semaine prochaine en tiendra compte.`);
    }
  }
  const tomorrow = adaptDay(dayOf(addDays(t, 1), ctx), { tsb: s.fitness.tsb, todayIso: t });

  const f = s.fitness;
  const lab = tsbLabel(f.tsb);
  const last = s.acts[s.acts.length - 1];
  const raceLine = info.race && info.phase !== 'Récupération'
    ? `${esc(info.race.name)} dans ${daysBetween(t, info.race.date)} jours` : '';
  const syncText = s.lastSync ? `Dernière synchro : ${new Date(s.lastSync).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}` : 'Jamais synchronisé';

  el.innerHTML = `
    <h1>Aujourd'hui</h1>
    <p class="sub">${esc(fmtDate(t))}</p>
    <section class="sport-gallery" aria-label="Les disciplines du triathlon">
      ${TRIATHLON_SPORTS.map(([sport, label]) => `
        <figure class="sport-photo ${sport}">
          <img src="images/${sport}.webp" alt="" width="720" height="480">
          <figcaption><span class="dot ${sport}"></span>${label}</figcaption>
        </figure>`).join('')}
    </section>
    ${s.demo ? '' : onboarding(s)}
    <div class="row" style="margin-bottom:12px">
      <span class="badge accent">${esc(info.phase)}${info.recovery ? ' · semaine allégée' : ''}</span>
      ${raceLine ? `<span class="badge">${raceLine}</span>` : ''}
      <span class="badge num">${fmtHours(week.hours)} prévues cette semaine</span>
    </div>
    <p class="muted small">${esc(phaseHelp(info.phase))}</p>
    ${loadHTML(s.loadAdjust?.[week.monday], 'Charge de la semaine')}

    ${suggestionsHTML(metricSuggestions(s.profile, s.garminMetrics))}

    ${todayAdapted.notes.length ? `<div class="notes">${todayAdapted.notes.map((n) => `<p>${esc(n)}</p>`).join('')}</div>` : ''}

    <section class="card">
      <div class="card-head"><h2>Séance du jour</h2></div>
      ${m.items.length ? m.items.map((it) => sessionHTML(it.session, it)).join('') : '<p class="muted">Repos. Profitez-en pour bien dormir et vous étirer.</p>'}
      ${m.extras.length ? `<p class="small muted" style="margin-top:8px">Aussi fait aujourd'hui : ${m.extras.map((a) => esc(a.name)).join(', ')}</p>` : ''}
    </section>

    ${recoveryHTML(recovery)}

    <section class="card">
      <div class="card-head"><h2>Votre forme</h2><a class="small" href="#/analyse">Voir l'évolution</a></div>
      <div class="tiles">
        <div class="tile"><div class="label">Forme (CTL)</div><div class="value num">${f.ctl}</div></div>
        <div class="tile"><div class="label">Fatigue (ATL)</div><div class="value num">${f.atl}</div></div>
        <div class="tile"><div class="label">Fraîcheur (TSB)</div><div class="value num tone-${lab.tone}">${f.tsb > 0 ? '+' : ''}${f.tsb}</div></div>
      </div>
      <p class="small tone-${lab.tone}" style="margin:10px 0 0">${esc(lab.text)}</p>
    </section>

    <section class="card">
      <div class="card-head"><h2>Demain</h2></div>
      ${tomorrow.sessions.length ? tomorrow.sessions.map((x) => sessionHTML(x)).join('') : '<p class="muted">Repos.</p>'}
    </section>

    <section class="card">
      <div class="card-head"><h2>Dernière activité</h2><a class="small" href="#/semaine">Toute la semaine</a></div>
      ${last ? activityHTML(last, s.profile, s.comments[last.id], { withCoachButton: !s.demo }) : '<p class="muted">Aucune activité importée pour l’instant.</p>'}
    </section>

    ${s.demo ? '' : `<div class="row spread">
      <span class="small muted">${syncText}</span>
      <button class="btn primary" id="sync" ${s.connected ? '' : 'disabled'}>Synchroniser Strava</button>
    </div>`}`;

  el.querySelector('#sync')?.addEventListener('click', () => app.sync());
  bindSuggestions(el, s, app, kv, resolveSuggestion);
  for (const b of el.querySelectorAll('[data-coach]')) {
    b.onclick = () => busy(b, 'Le coach réfléchit…', async () => {
      const a = s.acts.find((x) => String(x.id) === b.dataset.coach);
      try { await commentActivity(s, a); await app.refresh(); } catch (e) { app.toast(e.message, true); }
    });
  }
}
