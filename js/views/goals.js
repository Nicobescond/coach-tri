import { kv } from '../db.js';
import { metricSuggestions, resolveSuggestion, cssReminder } from '../metrics.js';
import { suggestionsHTML, bindSuggestions } from './common.js';
import { RACE_TYPES, planOverview, defaultDays } from '../plan.js';
import { esc, fmtDate, fmtPace, parsePace, today, daysBetween, fmtHours, fmtDuration, DAY_NAMES } from '../util.js';

const PHASES = ['Foncier', 'Développement', 'Spécifique', 'Affûtage', 'Course', 'Récupération', 'Maintien'];
const DURATIONS = [30, 45, 60, 75, 90, 120, 150, 180, 240, 300];

export async function render(el, s, app) {
  const p = s.profile;
  const availDays = Array.isArray(p.days) && p.days.length === 7 ? p.days : defaultDays();
  const goals = s.goals.slice().sort((a, b) => a.date.localeCompare(b.date));
  const overview = planOverview(s.planCtx, today());
  const maxH = Math.max(1, ...overview.map((w) => w.hours));

  el.innerHTML = `
    <h1>Objectifs</h1>
    <p class="sub">Vos courses 2027 et vos repères. Le plan se construit à rebours depuis chaque course <b>A</b>.</p>

    <section class="card">
      <div class="card-head"><h2>Mes courses</h2><button class="btn small primary" id="add">Ajouter une course</button></div>
      ${goals.length ? goals.map((g) => `<div class="goal">
          <div class="prio ${g.priority}">${g.priority}</div>
          <div class="info">
            <div><b>${esc(g.name)}</b></div>
            <div class="small muted">${esc(fmtDate(g.date, { day: 'numeric', month: 'long', year: 'numeric' }))} · ${esc(RACE_TYPES[g.type]?.label || g.type)}${g.target ? ` · objectif ${esc(g.target)}` : ''}
              ${g.date >= today() ? ` · J-${daysBetween(today(), g.date)}` : ' · passée'}</div>
          </div>
          <button class="btn small" data-edit="${g.id}">Modifier</button>
        </div>`).join('') : '<p class="muted">Aucune course. Ajoutez votre objectif principal 2027 en priorité A, et les courses de préparation en B ou C.</p>'}
      <p class="hint">A = objectif principal (plan construit autour) · B = course importante (affûtage court) · C = course d'entraînement.</p>
    </section>

    ${overview.length ? `<section class="card">
      <div class="card-head"><h2>Le plan jusqu'à la course</h2><span class="small muted">${overview.length} semaines</span></div>
      <div class="timeline" role="img" aria-label="Volume hebdomadaire prévu par phase">
        ${overview.map((w) => `<div class="wk ph-${w.phase}" style="height:${Math.max(6, (w.hours / maxH) * 100)}%"
          title="Semaine du ${fmtDate(w.monday, { day: 'numeric', month: 'short' })} : ${w.phase}${w.recovery ? ' (allégée)' : ''}, ${fmtHours(w.hours)}${w.races.length ? ' — ' + esc(w.races.map((r) => r.name).join(', ')) : ''}"></div>`).join('')}
      </div>
      <div class="legend">${PHASES.filter((ph) => overview.some((w) => w.phase === ph)).map((ph) => `<span><i class="ph-${ph}"></i>${ph}</span>`).join('')}</div>
      <p class="hint">Chaque barre est une semaine ; sa hauteur est le volume prévu. Les creux réguliers sont les semaines allégées.</p>
    </section>` : ''}

    ${suggestionsHTML(metricSuggestions(p, s.garminMetrics))}

    <section class="card">
      <h2>Mes repères</h2>
      ${cssReminder(p) ? `<p class="notes small" style="margin:0 0 12px">${esc(cssReminder(p))}</p>` : ''}
      <form id="profile">
        <div class="grid2">
          <div class="field"><label for="hours">Heures disponibles / semaine</label>
            <input id="hours" name="hoursPerWeek" type="number" min="2" max="30" step="0.5" value="${p.hoursPerWeek ?? 8}">
            <div class="hint">Volume des grosses semaines.</div></div>
          <div class="field"><label for="mainSport">Sport principal (sans course saisie)</label>
            <select id="mainSport" name="mainSport">
              ${[['tri', 'Triathlon'], ['run', 'Course à pied'], ['bike', 'Vélo']].map(([v, l]) => `<option value="${v}" ${p.mainSport === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select></div>
          <div class="field"><label for="ftp">FTP vélo (W)</label>
            <input id="ftp" name="ftp" type="number" min="50" max="600" value="${p.ftp ?? ''}" placeholder="ex. 240"></div>
          <div class="field"><label for="thr">Allure seuil course (min/km)</label>
            <input id="thr" name="runThrPace" inputmode="numeric" value="${p.runThrPace ? fmtPace(p.runThrPace) : ''}" placeholder="ex. 4:30">
            <div class="hint">≈ allure tenue 1 h à fond (10 km–semi).</div></div>
          <div class="field"><label for="css">CSS natation (min/100 m)</label>
            <input id="css" name="css" inputmode="numeric" value="${p.css ? fmtPace(p.css) : ''}" placeholder="ex. 1:45">
            <div class="hint">Ou saisissez un test ci-contre : la CSS est calculée.</div></div>
          <div class="field"><label for="t400">Test natation : 400 m / 200 m</label>
            <div class="row" style="flex-wrap:nowrap"><input id="t400" name="t400" inputmode="numeric" placeholder="400 m ex. 7:40"><input name="t200" inputmode="numeric" placeholder="200 m ex. 3:30" aria-label="Temps 200 m"></div>
            <div class="hint">400 m à fond, récupération, puis 200 m à fond.</div></div>
          <div class="field"><label for="hrMax">FC max</label>
            <input id="hrMax" name="hrMax" type="number" min="120" max="230" value="${p.hrMax ?? ''}" placeholder="ex. 185"></div>
          <div class="field"><label for="lthr">FC au seuil (facultatif)</label>
            <input id="lthr" name="lthr" type="number" min="100" max="220" value="${p.lthr ?? ''}" placeholder="sinon 89 % FC max"></div>
        </div>
        <div class="field"><label for="notes">À savoir pour le coach</label>
          <textarea id="notes" name="notes" placeholder="Blessures, contraintes de planning, matériel (home trainer, piscine le mardi)…">${esc(p.notes || '')}</textarea></div>
        <button class="btn primary" type="submit">Enregistrer</button>
      </form>
    </section>

    <section class="card">
      <h2>Mes disponibilités</h2>
      <p class="small muted">Le plan ne place des séances que les jours cochés, dans la durée indiquée et pour les sports possibles ce jour-là.</p>
      <form id="avail">
        ${availDays.map((d, i) => `<div class="avail-day ${d.on ? '' : 'off'}" data-i="${i}">
          <div class="avail-head">
            <label class="check"><input type="checkbox" name="on${i}" ${d.on ? 'checked' : ''}> <b>${DAY_NAMES[i]}</b></label>
            <select name="max${i}" aria-label="Durée maximale le ${DAY_NAMES[i]}">
              ${DURATIONS.map((m) => `<option value="${m}" ${Number(d.max) === m ? 'selected' : ''}>${m < 60 ? `${m} min` : fmtDuration(m)}</option>`).join('')}
            </select>
          </div>
          <div class="chips">
            ${[['swim', 'Natation'], ['bike', 'Vélo'], ['run', 'Course']].map(([k, l]) => `<label class="chip"><input type="checkbox" name="${k}${i}" ${d[k] !== false ? 'checked' : ''}><span>${l}</span></label>`).join('')}
            <label class="chip"><input type="checkbox" name="easy${i}" ${d.easy ? 'checked' : ''}><span>Facile seulement</span></label>
            <select name="fixed${i}" class="chip-select" aria-label="Créneau fixe le ${DAY_NAMES[i]}">
              <option value="">Pas de créneau fixe</option>
              ${[['swim', 'Créneau fixe : natation'], ['bike', 'Créneau fixe : vélo'], ['run', 'Créneau fixe : course']].map(([k, l]) => `<option value="${k}" ${d.fixed === k ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </div>
        </div>`).join('')}
        <p class="hint">« Facile seulement » : pas de fractionné ce jour-là. « Créneau fixe » : séance habituelle (club, cours) toujours au planning, à la durée indiquée.
          Plusieurs sports le même jour = matin et soir, par exemple.</p>
        <div class="row spread"><span class="small muted" id="availTotal"></span><button class="btn primary" type="submit">Enregistrer mes disponibilités</button></div>
      </form>
    </section>

    <dialog id="dlg"><form method="dialog" id="goalForm">
      <h2 id="dlgTitle">Course</h2>
      <div class="field"><label for="g-name">Nom</label><input id="g-name" name="name" required placeholder="ex. Ironman Nice"></div>
      <div class="grid2">
        <div class="field"><label for="g-date">Date</label><input id="g-date" name="date" type="date" required></div>
        <div class="field"><label for="g-type">Type</label><select id="g-type" name="type">
          ${Object.entries(RACE_TYPES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></div>
        <div class="field"><label for="g-prio">Priorité</label><select id="g-prio" name="priority">
          <option value="A">A — objectif principal</option><option value="B">B — importante</option><option value="C">C — préparation</option></select></div>
        <div class="field"><label for="g-target">Objectif (facultatif)</label><input id="g-target" name="target" placeholder="ex. moins de 11 h"></div>
      </div>
      <div class="row spread" style="margin-top:6px">
        <button class="btn danger" type="button" id="g-del">Supprimer</button>
        <div class="row"><button class="btn" value="cancel" formnovalidate>Annuler</button><button class="btn primary" value="ok">Enregistrer</button></div>
      </div>
    </form></dialog>`;

  bindSuggestions(el, s, app, kv, resolveSuggestion);

  // --- Disponibilités
  const availForm = el.querySelector('#avail');
  const readAvail = () => {
    const f = new FormData(availForm);
    return Array.from({ length: 7 }, (_, i) => ({
      on: f.has(`on${i}`), max: Number(f.get(`max${i}`)) || 60,
      swim: f.has(`swim${i}`), bike: f.has(`bike${i}`), run: f.has(`run${i}`),
      easy: f.has(`easy${i}`), fixed: f.get(`fixed${i}`) || '',
    }));
  };
  const showTotal = () => {
    const days = readAvail();
    for (const row of availForm.querySelectorAll('.avail-day')) row.classList.toggle('off', !days[row.dataset.i].on);
    const total = days.filter((d) => d.on).reduce((t, d) => t + d.max, 0);
    const want = Number(p.hoursPerWeek) || 8;
    el.querySelector('#availTotal').textContent = `Total disponible : ${fmtDuration(total)}`
      + (total < want * 60 ? ` (moins que vos ${want} h visées)` : '');
  };
  availForm.addEventListener('change', showTotal);
  showTotal();
  availForm.onsubmit = async (e) => {
    e.preventDefault();
    await kv.set('profile', { ...p, days: readAvail() });
    app.toast('Disponibilités enregistrées. Le plan est recalculé.');
    await app.refresh();
  };

  // --- Profil
  el.querySelector('#profile').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const num = (k) => (f.get(k) ? Number(f.get(k)) : null);
    const t400 = parsePace(f.get('t400')), t200 = parsePace(f.get('t200'));
    let css = parsePace(f.get('css'));
    if (t400 && t200 && t400 > t200) css = Math.round((t400 - t200) / 2);
    const next = {
      ...p, hoursPerWeek: num('hoursPerWeek') || 8, mainSport: f.get('mainSport'), ftp: num('ftp'),
      runThrPace: parsePace(f.get('runThrPace')), css, cssAt: css && css !== p.css ? today() : p.cssAt, hrMax: num('hrMax'), lthr: num('lthr'),
      notes: String(f.get('notes') || '').trim(),
    };
    await kv.set('profile', next);
    app.toast('Repères enregistrés. Le plan est recalculé.');
    await app.refresh();
  };

  // --- Courses
  const dlg = el.querySelector('#dlg');
  const form = el.querySelector('#goalForm');
  const F = form.elements;
  let editing = null;
  const openDlg = (g) => {
    editing = g;
    el.querySelector('#dlgTitle').textContent = g ? 'Modifier la course' : 'Nouvelle course';
    F.name.value = g?.name || ''; F.date.value = g?.date || '';
    F.type.value = g?.type || 'tri-xl'; F.priority.value = g?.priority || (s.goals.some((x) => x.priority === 'A') ? 'B' : 'A');
    F.target.value = g?.target || '';
    el.querySelector('#g-del').hidden = !g;
    dlg.showModal();
  };
  el.querySelector('#add').onclick = () => openDlg(null);
  for (const b of el.querySelectorAll('[data-edit]')) b.onclick = () => openDlg(s.goals.find((g) => g.id === b.dataset.edit));

  dlg.addEventListener('close', async () => {
    if (dlg.returnValue !== 'ok') return;
    const g = {
      id: editing?.id || (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())),
      name: F.name.value.trim(), date: F.date.value, type: F.type.value,
      priority: F.priority.value, target: F.target.value.trim(),
    };
    const list = s.goals.filter((x) => x.id !== g.id).concat(g);
    await kv.set('goals', list);
    await app.refresh();
  });
  el.querySelector('#g-del').onclick = async () => {
    if (!editing || !confirm(`Supprimer « ${editing.name} » ?`)) return;
    await kv.set('goals', s.goals.filter((x) => x.id !== editing.id));
    dlg.close('cancel');
    await app.refresh();
  };
}
