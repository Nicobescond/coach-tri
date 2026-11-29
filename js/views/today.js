import { weekPlan, matchDay, adaptDay, phaseHelp } from '../plan.js';
import { tsbLabel } from '../load.js';
import { commentActivity } from '../coach.js';
import { addDays, mondayOf, today, fmtDate, esc, daysBetween, fmtHours } from '../util.js';
import { sessionHTML, activityHTML, busy } from './common.js';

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
  const todayAdapted = adaptDay(dayOf(t, ctx), { tsb: s.fitness.tsb, todayIso: t, yesterday });
  const m = matchDay(todayAdapted.sessions, s.actsByDate.get(t) || [], false);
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
    ${onboarding(s)}
    <div class="row" style="margin-bottom:12px">
      <span class="badge accent">${esc(info.phase)}${info.recovery ? ' · semaine allégée' : ''}</span>
      ${raceLine ? `<span class="badge">${raceLine}</span>` : ''}
      <span class="badge num">${fmtHours(week.hours)} prévues cette semaine</span>
    </div>
    <p class="muted small">${esc(phaseHelp(info.phase))}</p>

    ${todayAdapted.notes.length ? `<div class="notes">${todayAdapted.notes.map((n) => `<p>${esc(n)}</p>`).join('')}</div>` : ''}

    <section class="card">
      <div class="card-head"><h2>Séance du jour</h2></div>
      ${m.items.length ? m.items.map((it) => sessionHTML(it.session, it)).join('') : '<p class="muted">Repos. Profitez-en pour bien dormir et vous étirer.</p>'}
      ${m.extras.length ? `<p class="small muted" style="margin-top:8px">Aussi fait aujourd'hui : ${m.extras.map((a) => esc(a.name)).join(', ')}</p>` : ''}
    </section>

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
      ${last ? activityHTML(last, s.profile, s.comments[last.id]) : '<p class="muted">Aucune activité importée pour l’instant.</p>'}
    </section>

    <div class="row spread">
      <span class="small muted">${syncText}</span>
      <button class="btn primary" id="sync" ${s.connected ? '' : 'disabled'}>Synchroniser Strava</button>
    </div>`;

  el.querySelector('#sync').onclick = () => app.sync();
  for (const b of el.querySelectorAll('[data-coach]')) {
    b.onclick = () => busy(b, 'Le coach réfléchit…', async () => {
      const a = s.acts.find((x) => String(x.id) === b.dataset.coach);
      try { await commentActivity(s, a); await app.refresh(); } catch (e) { app.toast(e.message, true); }
    });
  }
}
