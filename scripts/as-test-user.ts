/**
 * Calls the local API as the local test account, so an agent can check a
 * guarded route against the real stack without anyone signing in.
 *
 *   npm run api:as-test -- GET users/profile
 *   npm run api:as-test -- PUT users/preferences/rank-title-style '{"rankTitleStyle":"FEMININE"}'
 *
 * The account is `e2e-sweep@sunnsteel.test` (see CLAUDE.md, "Local accounts are
 * test data"). Its credentials live only in the frontend's gitignored
 * `.env.e2e.local` (E2E_EMAIL, E2E_PASSWORD), or in this process's environment;
 * this script never prints them or the token. It signs in with Supabase's
 * password grant, keeps the access token in the OS temp folder until a minute
 * before it expires, and prints the response's status and body.
 *
 * `API_URL` overrides the base (default http://localhost:4000/api). It refuses
 * any host but localhost: the test account is for the local stack only.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const API_URL = (process.env.API_URL ?? 'http://localhost:4000/api').replace(
  /\/$/,
  '',
)
const CREDENTIALS_FILE = join(
  __dirname,
  '..',
  '..',
  'sunnsteel-frontend',
  '.env.e2e.local',
)
const TOKEN_CACHE = join(tmpdir(), 'sunnsteel-test-user-token.json')

function credentials(): { email: string; password: string } {
  const values: Record<string, string> = {}
  if (existsSync(CREDENTIALS_FILE)) {
    for (const line of readFileSync(CREDENTIALS_FILE, 'utf8').split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (match) values[match[1]] = match[2];
    }
  }
  const email = process.env.E2E_EMAIL ?? values.E2E_EMAIL;
  const password = process.env.E2E_PASSWORD ?? values.E2E_PASSWORD;
  if (!email || !password) {
    throw new Error(
      `No test account credentials: set E2E_EMAIL and E2E_PASSWORD or create ${CREDENTIALS_FILE}.`,
    );
  }
  return { email, password };
}

async function accessToken(): Promise<string> {
  const { email, password } = credentials();
  if (existsSync(TOKEN_CACHE)) {
    try {
      const cached = JSON.parse(readFileSync(TOKEN_CACHE, 'utf8')) as {
        email: string;
        token: string;
        expiresAt: number;
      };
      if (cached.email === email && cached.expiresAt - 60 > Date.now() / 1000) {
        return cached.token;
      }
    } catch {
      // A broken cache is a reason to sign in again, nothing more.
    }
  }
  const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const apiKey =
    process.env.SUPABASE_ANON_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !apiKey) {
    throw new Error('SUPABASE_URL and a Supabase key are needed (backend .env).');
  }
  const response = await fetch(
    `${supabaseUrl}/auth/v1/token?grant_type=password`,
    {
      method: 'POST',
      headers: { apikey: apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    },
  );
  const body = (await response.json()) as {
    access_token?: string;
    expires_at?: number;
    error_description?: string;
    msg?: string;
  };
  if (!response.ok || !body.access_token) {
    throw new Error(
      `Sign-in failed (${response.status}): ${body.error_description ?? body.msg ?? 'no token'}`,
    );
  }
  writeFileSync(
    TOKEN_CACHE,
    JSON.stringify({
      email,
      token: body.access_token,
      expiresAt: body.expires_at ?? Math.floor(Date.now() / 1000) + 3000,
    }),
  );
  return body.access_token;
}

async function main() {
  const [method = 'GET', given, body] = process.argv.slice(2);
  // Git Bash rewrites a leading-slash argument into a Windows path, so a path
  // may also be given without its slash.
  if (!given || /^[A-Za-z]:[\\/]/.test(given)) {
    throw new Error(
      'Usage: npm run api:as-test -- METHOD users/profile [jsonBody] (no leading slash under Git Bash)',
    );
  }
  const path = given.startsWith('/') ? given : `/${given}`;
  const host = new URL(API_URL).hostname;
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error(`Refusing ${host}: the test account is for the local stack.`);
  }
  const response = await fetch(`${API_URL}${path}`, {
    method: method.toUpperCase(),
    headers: {
      Authorization: `Bearer ${await accessToken()}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body,
  });
  const text = await response.text();
  let shown = text;
  try {
    shown = JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    // Not JSON: print it as it came.
  }
  console.log(`${response.status} ${response.statusText}`);
  console.log(shown);
  if (!response.ok) process.exitCode = 1;
}

main().catch((error: Error & { cause?: { code?: string; message?: string } }) => {
  // A failed fetch hides its reason in `cause` (refused, reset, DNS...).
  const cause = error.cause?.code ?? error.cause?.message;
  console.error(cause ? `${error.message}: ${cause}` : error.message);
  process.exitCode = 1;
});
