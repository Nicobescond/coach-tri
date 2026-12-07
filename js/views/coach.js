// Onglet « Coach » : discussion avec le coach IA ; ses propositions s'appliquent au plan d'un clic.
import { chatMessages, chatWithCoach, applyChatProposal, clearChat } from '../coach.js';
import { esc, fmtDate } from '../util.js';
import { busy } from './common.js';

const ACTIONS = { repos: 'Repos', alleger: 'Alléger', remplacer: 'Remplacer' };
const SUGGESTIONS = [
  'Pourquoi cette semaine est-elle plus légère ?',
  'Je suis en déplacement la semaine prochaine, à l’hôtel : on adapte ?',
  'Je me sens en forme, je peux charger un peu cette semaine ?',
];

function proposalHTML(m, p, i) {
  const what = p.type === 'semaine'
    ? `Semaine du ${esc(fmtDate(p.lundi, { day: 'numeric', month: 'long' }))} : volume ${p.pourcentage > 0 ? '+' : ''}${p.pourcentage} %`
    : `${esc(fmtDate(p.date, { weekday: 'long', day: 'numeric', month: 'short' }))} — ${ACTIONS[p.action]}${p.seance ? ` : ${esc(p.seance)}` : ''}`;
  const done = m.applied?.includes(i);
  return `<div class="proposal">
    <div><b>${what}</b>${p.raison ? `<div class="small muted">${esc(p.raison)}</div>` : ''}</div>
    ${done ? '<span class="status done">appliqué</span>' : `<button class="btn small" data-apply="${esc(m.id)}:${i}">Appliquer</button>`}
  </div>`;
}

function messageHTML(m) {
  const paras = esc(m.text).split(/\n{2,}/).map((x) => `<p>${x.replace(/\n/g, '<br>')}</p>`).join('');
  return `<div class="bubble ${m.role === 'assistant' ? 'coach' : 'me'}">
    ${paras}
    ${m.proposals?.length ? `<div class="proposals">${m.proposals.map((p, i) => proposalHTML(m, p, i)).join('')}</div>` : ''}
  </div>`;
}

export async function render(el, s, app) {
  const messages = chatMessages(s.chat);
  const disabled = s.demo || !s.settings?.appToken;
  el.innerHTML = `
    <h1>Coach</h1>
    <p class="sub">Posez vos questions sur le plan, annoncez un déplacement, une fatigue, une envie de charger.
      Les changements proposés ne s'appliquent que si vous appuyez sur « Appliquer ».</p>
    ${disabled ? `<div class="card"><p class="muted">${s.demo
      ? 'La discussion avec le coach n’est pas disponible dans la démo.'
      : 'Saisissez d’abord le code d’accès dans Réglages : le coach passe par le Worker.'}</p></div>` : ''}
    <section class="chat" id="chat">
      ${messages.length ? messages.map(messageHTML).join('') : `<div class="bubble coach"><p>Bonjour ! Je connais ton plan, tes séances
        et ta récupération Garmin. Que veux-tu savoir ou changer ?</p></div>`}
    </section>
    ${!disabled && !messages.length ? `<div class="chips">${SUGGESTIONS.map((q) => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>` : ''}
    <form class="chat-form" id="ask">
      <textarea id="q" rows="2" placeholder="Votre message…" ${disabled ? 'disabled' : ''}></textarea>
      <div class="row spread">
        ${messages.length ? '<button type="button" class="linkbtn small" id="clear">Nouvelle conversation</button>' : '<span></span>'}
        <button class="btn primary" id="send" ${disabled ? 'disabled' : ''}>Envoyer</button>
      </div>
      <p class="hint">Chaque message coûte environ 1 à 3 centimes (clé Claude du Worker).</p>
    </form>`;

  const chatEl = el.querySelector('#chat');
  chatEl.lastElementChild?.scrollIntoView?.({ block: 'end' });

  const q = el.querySelector('#q');
  const send = async (text) => {
    const btn = el.querySelector('#send');
    // Affiche tout de suite la question et une bulle d'attente.
    chatEl.insertAdjacentHTML('beforeend', `<div class="bubble me"><p>${esc(text)}</p></div>
      <div class="bubble coach muted"><p>Le coach réfléchit…</p></div>`);
    chatEl.lastElementChild.scrollIntoView?.({ block: 'end' });
    el.querySelector('.chips')?.remove();
    await busy(btn, 'Le coach réfléchit…', async () => {
      try {
        await chatWithCoach(app.state, text);
        q.value = '';
        await app.refresh();
        app.pullPush();
      } catch (e) { app.toast(`Coach : ${e.message}`, true); await app.refresh(); }
    });
  };
  el.querySelector('#ask').onsubmit = (e) => {
    e.preventDefault();
    if (q.value.trim()) send(q.value);
  };
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && q.value.trim()) { e.preventDefault(); send(q.value); }
  });
  for (const c of el.querySelectorAll('[data-q]')) c.onclick = () => send(c.dataset.q);
  for (const b of el.querySelectorAll('[data-apply]')) {
    b.onclick = () => busy(b, '…', async () => {
      const [id, i] = b.dataset.apply.split(':');
      try {
        await applyChatProposal(app.state, id, Number(i));
        app.toast('Plan mis à jour : voir l’onglet Semaine.');
        await app.refresh();
      } catch (e) { app.toast(e.message, true); }
    });
  }
  el.querySelector('#clear')?.addEventListener('click', async () => {
    if (!confirm('Effacer la conversation ? Les changements déjà appliqués au plan sont conservés.')) return;
    await clearChat();
    await app.refresh();
  });
}
