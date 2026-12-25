// A stand-in for a Supabase project on this PC, for trying the app without the internet:
//   npm run server:offline     and in a second terminal     npm run dev:offline
// It runs the real migration, keeps data in memory only, and listens on this PC only.
import http from 'node:http';
import { createServer } from 'vite';

const USERS = [
  { id: '00000000-0000-0000-0000-00000000000a', email: 'test1@example.com', password: 'local-test-1' },
  { id: '00000000-0000-0000-0000-00000000000b', email: 'test2@example.com', password: 'local-test-2' },
];
const vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'error' });
const { startDb, emptyDb, queryAs } = await vite.ssrLoadModule('/supabase/tests/local.ts');
const db = await startDb();
await emptyDb(db);

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function session(user) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return {
    access_token: `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: user.id, exp, role: 'authenticated' })}.x`,
    token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: `refresh-${user.id}`,
    user: { id: user.id, email: user.email, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
  };
}
function userOf(req) {
  try {
    const { sub } = JSON.parse(Buffer.from(req.headers.authorization.split('.')[1], 'base64url').toString());
    return USERS.find((u) => u.id === sub)?.id ?? null;
  } catch { return null; }
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (status, body) => {
    res.writeHead(status, {
      'content-type': 'application/json', 'access-control-allow-origin': '*',
      'access-control-allow-headers': req.headers['access-control-request-headers'] ?? '*', 'access-control-allow-methods': '*',
    });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  if (req.method === 'OPTIONS') return send(200);
  let text = '';
  for await (const chunk of req) text += chunk;
  const body = text ? JSON.parse(text) : {};
  try {
    if (url.pathname === '/auth/v1/token') {
      const user = url.searchParams.get('grant_type') === 'password'
        ? USERS.find((u) => u.email === body.email && u.password === body.password)
        : USERS.find((u) => `refresh-${u.id}` === body.refresh_token);
      return user ? send(200, session(user)) : send(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    }
    if (url.pathname === '/auth/v1/logout') return send(204);
    if (url.pathname === '/rest/v1/rpc/sync_push') {
      const [row] = await queryAs(db, userOf(req), 'select public.sync_push($1::jsonb) as r', [JSON.stringify(body.changes)]);
      return send(200, row.r);
    }
    if (url.pathname === '/rest/v1/records') {
      const after = url.searchParams.get('rev').replace('gt.', '');
      return send(200, await queryAs(db, userOf(req),
        'select kind, id, data, updated_at, deleted_at, rev from public.records where rev > $1 order by rev limit $2',
        [after, url.searchParams.get('limit')]));
    }
    return send(404, { message: 'Not found' });
  } catch (e) {
    return send(400, { message: e.message });
  }
}).listen(4390, '127.0.0.1', () => console.log('Local Supabase stand-in on http://127.0.0.1:4390 (test1@example.com / local-test-1)'));
