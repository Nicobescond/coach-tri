// Cloudflare Worker de Coach Tri : garde les secrets (Strava, Claude) hors de l'application publique.
//
// Variables à définir dans Cloudflare (Settings → Variables and Secrets) :
//   STRAVA_CLIENT_ID      (texte)   identifiant de l'appli Strava
//   STRAVA_CLIENT_SECRET  (secret)  secret de l'appli Strava
//   APP_TOKEN             (secret)  code d'accès que vous choisissez ; à recopier dans Réglages de l'app
//   ALLOWED_ORIGIN        (texte)   ex. https://monpseudo.github.io  (ou * pour tester)
//   ANTHROPIC_API_KEY     (secret)  facultatif : active le coach IA
//   CLAUDE_MODEL          (texte)   facultatif : défaut claude-sonnet-5-5

const STRAVA = 'https://www.strava.com';
const ANTHROPIC = 'https://api.anthropic.com/v1/messages';

function cors(env, req) {
  const allowed = env.ALLOWED_ORIGIN || '*';
  const origin = req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': allowed === '*' ? '*' : (origin === allowed || origin.startsWith('http://localhost') ? origin : allowed),
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-App-Token, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
}

async function stravaToken(env, params) {
  const res = await fetch(`${STRAVA}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: env.STRAVA_CLIENT_ID, client_secret: env.STRAVA_CLIENT_SECRET, ...params }),
  });
  return { status: res.status, data: await res.json() };
}

async function coach(env, body) {
  if (!env.ANTHROPIC_API_KEY) return { status: 501, data: { error: 'Coach IA non configuré (ANTHROPIC_API_KEY absente du Worker).' } };
  const payload = {
    model: env.CLAUDE_MODEL || 'claude-sonnet-5-5',
    max_tokens: 4000,
    system: String(body.system || '').slice(0, 8000),
    messages: (body.messages || []).slice(-4),
    output_config: { effort: ['low', 'medium', 'high'].includes(body.effort) ? body.effort : 'medium' },
  };
  if (body.schema) payload.output_config.format = { type: 'json_schema', schema: body.schema };

  const call = (withFallback) => fetch(ANTHROPIC, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2026-10-21',
      ...(withFallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
    },
    body: JSON.stringify(withFallback ? { ...payload, fallbacks: 'default' } : payload),
  });

  let res = await call(true);
  if (res.status === 400) res = await call(false); // option de repli non acceptée : on réessaie sans
  const data = await res.json();
  if (!res.ok) return { status: res.status, data: { error: data?.error?.message || 'Erreur du coach IA' } };
  return { status: 200, data };
}

export default {
  async fetch(req, env) {
    const h = cors(env, req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (!env.APP_TOKEN || req.headers.get('X-App-Token') !== env.APP_TOKEN) {
      return json({ error: 'Code d’accès invalide (Réglages → code d’accès).' }, 401, h);
    }
    const url = new URL(req.url);
    try {
      if (url.pathname === '/strava/token' && req.method === 'POST') {
        const { code } = await req.json();
        const r = await stravaToken(env, { code, grant_type: 'authorization_code' });
        return json(r.data, r.status, h);
      }
      if (url.pathname === '/strava/refresh' && req.method === 'POST') {
        const { refresh_token } = await req.json();
        const r = await stravaToken(env, { refresh_token, grant_type: 'refresh_token' });
        return json(r.data, r.status, h);
      }
      if (url.pathname.startsWith('/strava/api/') && req.method === 'GET') {
        const path = url.pathname.slice('/strava/api/'.length);
        if (!/^[a-z_/0-9]+$/i.test(path)) return json({ error: 'Chemin invalide' }, 400, h);
        const res = await fetch(`${STRAVA}/api/v3/${path}${url.search}`, {
          headers: { Authorization: req.headers.get('Authorization') || '' },
        });
        return new Response(res.body, { status: res.status, headers: { ...h, 'Content-Type': 'application/json' } });
      }
      if (url.pathname === '/coach' && req.method === 'POST') {
        const r = await coach(env, await req.json());
        return json(r.data, r.status, h);
      }
      if (url.pathname === '/' ) return json({ ok: true, coach: !!env.ANTHROPIC_API_KEY }, 200, h);
      return json({ error: 'Introuvable' }, 404, h);
    } catch (e) {
      return json({ error: String(e.message || e) }, 500, h);
    }
  },
};
