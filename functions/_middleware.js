const encoder = new TextEncoder();
let cachedKeys = null;
let cachedAt = 0;

function base64UrlToBytes(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, function (char) { return char.charCodeAt(0); });
}

function decodePart(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
  return JSON.parse(atob(padded));
}

async function getKeys(teamDomain) {
  if (cachedKeys && Date.now() - cachedAt < 300000) return cachedKeys;
  const response = await fetch(teamDomain + '/cdn-cgi/access/certs', { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('Unable to fetch Access signing keys');
  const body = await response.json();
  cachedKeys = body.keys || [];
  cachedAt = Date.now();
  return cachedKeys;
}

async function verifyAccessToken(token, teamDomain, audience) {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const header = decodePart(parts[0]);
  const claims = decodePart(parts[1]);
  if (header.alg !== 'RS256' || !header.kid) return false;
  if (claims.iss !== teamDomain || !Array.isArray(claims.aud) || !claims.aud.includes(audience)) return false;
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || claims.exp <= now) return false;
  if (typeof claims.nbf === 'number' && claims.nbf > now) return false;
  const jwk = (await getKeys(teamDomain)).find(function (item) { return item.kid === header.kid; });
  if (!jwk) return false;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const signature = base64UrlToBytes(parts[2]);
  const data = encoder.encode(parts[0] + '.' + parts[1]);
  return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, data);
}

export async function onRequest(context) {
  const env = context.env;
  const hostname = new URL(context.request.url).hostname;
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') return context.next();
  const teamDomain = String(env.CF_ACCESS_TEAM_DOMAIN || '').replace(/\/$/, '');
  const audience = String(env.CF_ACCESS_AUD || '');
  if (!teamDomain || !audience || !/^https:\/\/[a-z0-9.-]+\.cloudflareaccess\.com$/i.test(teamDomain)) {
    return new Response('Cloudflare Access is not configured for this application.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }
  const token = context.request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) return new Response('Cloudflare Access authentication is required.', {
    status: 401,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
  });
  try {
    if (!(await verifyAccessToken(token, teamDomain, audience))) throw new Error('Invalid Access token');
  } catch (error) {
    return new Response('Cloudflare Access authentication could not be verified.', {
      status: 401,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }
  return context.next();
}
