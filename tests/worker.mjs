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

console.log(fails ? `${fails} échec(s)` : 'Worker : tous les tests réussis');
process.exit(fails ? 1 : 0);
