// Test du Worker avec Strava et Claude simulés : node tests/worker.mjs
import worker from '../worker/worker.js';

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.error('ÉCHEC :', m); } };
const env = { STRAVA_CLIENT_ID: '1', STRAVA_CLIENT_SECRET: 's', APP_TOKEN: 'tok', ALLOWED_ORIGIN: 'https://moi.github.io', ANTHROPIC_API_KEY: 'k' };
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), init });
  if (String(url).includes('/oauth/token')) return new Response(JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at: 1 }), { status: 200 });
  if (String(url).includes('/api/v3/')) return new Response('[]', { status: 200 });
  if (String(url).includes('anthropic')) {
    const body = JSON.parse(init.body);
    if (body.fallbacks) return new Response(JSON.stringify({ error: { message: 'fallbacks not supported' } }), { status: 400 });
    return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"ok":true}' }], stop_reason: 'end_turn' }), { status: 200 });
  }
  return new Response('?', { status: 500 });
};
const req = (path, { method = 'GET', body, token = 'tok', headers = {} } = {}) => new Request(`https://w.dev${path}`, {
  method, body: body ? JSON.stringify(body) : undefined,
  headers: { 'X-App-Token': token, Origin: 'https://moi.github.io', ...headers },
});

let r = await worker.fetch(req('/', { token: 'mauvais' }), env);
ok(r.status === 401, 'code d’accès refusé');
r = await worker.fetch(new Request('https://w.dev/coach', { method: 'OPTIONS', headers: { Origin: 'https://moi.github.io' } }), env);
ok(r.status === 204 && r.headers.get('Access-Control-Allow-Origin') === 'https://moi.github.io', 'CORS preflight');

r = await worker.fetch(req('/strava/token', { method: 'POST', body: { code: 'c' } }), env);
const tokBody = JSON.parse(calls.at(-1).init.body);
ok(r.status === 200 && tokBody.client_secret === 's' && tokBody.grant_type === 'authorization_code', 'échange du code Strava');

r = await worker.fetch(req('/strava/api/athlete/activities?per_page=200', { headers: { Authorization: 'Bearer a' } }), env);
ok(r.status === 200 && calls.at(-1).url === 'https://www.strava.com/api/v3/athlete/activities?per_page=200', 'proxy API Strava');
r = await worker.fetch(req('/strava/api/..%2Fevil'), env);
ok(r.status === 400, 'chemin Strava invalide refusé');

calls.length = 0;
r = await worker.fetch(req('/coach', { method: 'POST', body: { system: 'x', messages: [{ role: 'user', content: 'y' }], schema: { type: 'object' }, effort: 'low' } }), env);
const data = await r.json();
ok(r.status === 200 && data.content[0].text === '{"ok":true}', 'réponse du coach');
ok(calls.length === 2, 'nouvel essai sans option de repli après un 400');
const sent = JSON.parse(calls[1].init.body);
ok(sent.model === 'claude-sonnet-5-5' && sent.output_config.format.type === 'json_schema' && sent.output_config.effort === 'low', 'requête Claude correcte');
ok(calls[1].init.headers['anthropic-version'] === '2026-10-21', 'version API');

r = await worker.fetch(req('/coach', { method: 'POST', body: {} }), { ...env, ANTHROPIC_API_KEY: '' });
ok(r.status === 501, 'coach non configuré');

// --- Connexion Strava partagée et synchro (KV simulé)
const store = new Map();
const DATA = {
  get: async (k, type) => (store.has(k) ? (type === 'json' ? JSON.parse(store.get(k)) : store.get(k)) : null),
  put: async (k, v) => { store.set(k, v); },
  delete: async (k) => { store.delete(k); },
};
const kvEnv = { ...env, DATA };
r = await worker.fetch(req('/strava/status'), kvEnv);
let st = await r.json();
ok(st.shared && !st.connected && st.client_id === '1', 'statut : partage possible, pas encore connecté');
r = await worker.fetch(req('/strava/api/athlete/activities'), kvEnv);
ok(r.status === 401, 'API sans connexion partagée → 401');
await worker.fetch(req('/strava/adopt', { method: 'POST', body: { refresh_token: 'r' } }), kvEnv);
st = await (await worker.fetch(req('/strava/status'), kvEnv)).json();
ok(st.connected, 'connexion confiée au Worker');
// jeton expiré (expires_at = 1) → le Worker doit rafraîchir puis appeler Strava
calls.length = 0;
r = await worker.fetch(req('/strava/api/athlete/activities'), kvEnv);
ok(r.status === 200 && calls[0].url.includes('/oauth/token') && calls[1].init.headers.Authorization === 'Bearer a', 'API via connexion partagée (avec rafraîchissement)');

const sync = async (items) => (await worker.fetch(req('/sync', { method: 'POST', body: { items } }), kvEnv)).json();
let s1 = await sync({ goals: { value: [{ id: 'pc' }], at: 100 }, comments: { value: { 1: 'a' }, at: 100 } });
ok(s1.items.goals.value[0].id === 'pc', 'synchro : première écriture');
let s2 = await sync({ goals: { value: [{ id: 'old' }], at: 50 }, comments: { value: { 2: 'b' }, at: 200 } });
ok(s2.items.goals.value[0].id === 'pc', 'synchro : la version la plus récente gagne');
ok(s2.items.comments.value[1] === 'a' && s2.items.comments.value[2] === 'b', 'synchro : commentaires fusionnés');
let s3 = await sync({ goals: { value: [{ id: 'iphone' }], at: 300 } });
ok(s3.items.goals.value[0].id === 'iphone' && s3.items.comments.value[2] === 'b', 'synchro : modif iPhone remonte');
r = await worker.fetch(req('/sync', { method: 'POST', body: {} }), env);
ok(r.status === 501, 'synchro sans KV → 501');
// --- Garmin : clé de connexion + données de récupération
r = await worker.fetch(req('/garmin/tokens'), kvEnv);
ok((await r.json()).tokens === null, 'Garmin : pas de clé au départ');
await worker.fetch(req('/garmin/tokens', { method: 'POST', body: { tokens: '{"di_token":"x"}' } }), kvEnv);
ok((await (await worker.fetch(req('/garmin/tokens'), kvEnv)).json()).tokens === '{"di_token":"x"}', 'Garmin : clé enregistrée et relue');
r = await worker.fetch(req('/wellness', { method: 'POST', body: { days: { '2026-11-29': { hrv: 60 }, 'mauvaise-date': { hrv: 1 } } } }), kvEnv);
ok((await r.json()).days === 1, 'récupération : dates invalides ignorées');
await worker.fetch(req('/wellness', { method: 'POST', body: { days: { '2026-11-30': { hrv: 62 } } } }), kvEnv);
const sw = await sync({});
ok(sw.items.wellness.value['2026-11-29'].hrv === 60 && sw.items.wellness.value['2026-11-30'].hrv === 62, 'récupération : jours fusionnés et transmis aux appareils');
ok((await (await worker.fetch(req('/garmin/status'), kvEnv)).json()).connected, 'Garmin : statut connecté');
await worker.fetch(req('/wellness', { method: 'POST', body: { days: {}, metrics: { lthr: 150, thrPace: 300 } } }), kvEnv);
ok((await sync({})).items.garminMetrics.value.lthr === 150, 'repères Garmin transmis aux appareils');
r = await worker.fetch(req('/garmin/tokens'), env);
ok(r.status === 501, 'Garmin sans KV → 501');

await worker.fetch(req('/strava/logout', { method: 'POST' }), kvEnv);
ok(!(await (await worker.fetch(req('/strava/status'), kvEnv)).json()).connected, 'déconnexion partagée');

// --- Relance Garmin via GitHub (route et déclencheur programmé)
{
  const ghEnv = { ...kvEnv, GITHUB_TOKEN: 'gh', GITHUB_REPO: 'moi/coach-tri' };
  const prevFetch = globalThis.fetch;
  const gh = [];
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://api.github.com/')) { gh.push({ url: String(url), init }); return new Response(null, { status: 204 }); }
    return prevFetch(url, init);
  };
  store.delete('garmin_dispatch');
  let x = await (await worker.fetch(req('/garmin/refresh', { method: 'POST' }), kvEnv)).json();
  ok(x.reason === 'not-configured' && !gh.length, 'relance sans jeton GitHub → non configurée');
  await worker.fetch(req('/garmin/tokens', { method: 'POST', body: { tokens: 'g' } }), ghEnv);
  x = await (await worker.fetch(req('/garmin/refresh', { method: 'POST' }), ghEnv)).json();
  ok(x.dispatched && gh.length === 1 && gh[0].url.endsWith('/repos/moi/coach-tri/actions/workflows/garmin.yml/dispatches')
    && gh[0].init.headers['User-Agent'], `nuit manquante → relance GitHub (${JSON.stringify(x)})`);
  x = await (await worker.fetch(req('/garmin/refresh', { method: 'POST' }), ghEnv)).json();
  ok(!x.dispatched && x.reason === 'recent' && gh.length === 1, 'pas de seconde relance dans les 30 min');
  store.delete('garmin_dispatch');
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  await worker.fetch(req('/wellness', { method: 'POST', body: { days: { [day]: { sleepH: 7.5 } } } }), ghEnv);
  const waits = [];
  await worker.scheduled({}, ghEnv, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  ok(gh.length === 1, 'nuit du jour présente → pas de relance programmée');
  x = await (await worker.fetch(req('/garmin/refresh', { method: 'POST', body: { force: true } }), ghEnv)).json();
  ok(x.dispatched && gh.length === 2, 'bouton « Récupérer maintenant » → relance forcée');
  globalThis.fetch = prevFetch;
}

// --- Coach : historique long transmis, conversation et volumes synchronisés
{
  calls.length = 0;
  const messages = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));
  await worker.fetch(req('/coach', { method: 'POST', body: { system: 'x', messages } }), env);
  const sent = JSON.parse(calls.at(-1).init.body).messages;
  ok(sent.length === 24 && sent.at(-1).content === 'm29', `24 derniers messages transmis (${sent.length})`);
  const a = await (await worker.fetch(req('/sync', { method: 'POST', body: { items: { chat: { value: { x: { role: 'user', text: 'salut', at: '1' } }, at: 10 }, weekPlans: { value: { '2026-12-14': { pct: 15, factor: 1.15 } }, at: 10 } } } }), kvEnv)).json();
  ok(a.items.chat?.value?.x && a.items.weekPlans?.value?.['2026-12-14'], 'conversation et volumes synchronisés');
  const b = await (await worker.fetch(req('/sync', { method: 'POST', body: { items: { chat: { value: {}, at: 20 } } } }), kvEnv)).json();
  ok(!Object.keys(b.items.chat.value).length, 'nouvelle conversation effacée partout');
}

console.log(fails ? `${fails} échec(s)` : 'Worker : tous les tests réussis');
process.exit(fails ? 1 : 0);
