// PLAT-04: creates the load test's synthetic members and writes them to a
// JSON file for k6. Each member is created on the run's own local Supabase
// through its admin API (a generated password, never printed), signed in, made
// known to the API through `POST /auth/supabase/verify`, given one routine and
// a few finished workouts, and made to follow a handful of the others so the
// activity feed and notifications have something to read.
//
// It only ever talks to a local stack: it refuses any Supabase or API host but
// 127.0.0.1 / localhost, so it cannot create an account on a real project or
// write to a deployed backend.
//
//   SB_API_URL, SB_ANON_KEY, SB_SERVICE_ROLE_KEY  the local Supabase
//   API_URL        default http://localhost:4000/api
//   MEMBERS        how many members (default 100)
//   HISTORY        finished workouts per member before the run (default 2)
//   FOLLOWS        members each one follows (default 5)
//   OUT            output file (default loadtest/members.json)
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const SB = process.env.SB_API_URL;
const ANON = process.env.SB_ANON_KEY;
const SERVICE = process.env.SB_SERVICE_ROLE_KEY;
const API = process.env.API_URL ?? 'http://localhost:4000/api';
const MEMBERS = Number(process.env.MEMBERS ?? 100);
const HISTORY = Number(process.env.HISTORY ?? 2);
const FOLLOWS = Number(process.env.FOLLOWS ?? 5);
const OUT = process.env.OUT ?? 'loadtest/members.json';
const CONCURRENCY = 8;

if (!SB || !ANON || !SERVICE) {
  throw new Error('SB_API_URL, SB_ANON_KEY and SB_SERVICE_ROLE_KEY are required');
}
for (const url of [SB, API]) {
  const host = new URL(url).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error(`Refusing ${host}: the load test seeds a local stack only`);
  }
}

/** The address k6 sends as X-Real-IP for member `i`, one bucket each. */
export function memberIp(i) {
  return `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;
}

async function call(method, path, { token, ip, body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(ip ? { 'X-Real-IP': ip } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
  }
  return text ? JSON.parse(text) : null;
}

async function createIdentity(email, password) {
  const created = await fetch(`${SB}/auth/v1/admin/users`, {
    method: 'POST',
    headers: {
      apikey: SERVICE,
      Authorization: `Bearer ${SERVICE}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  if (!created.ok) {
    throw new Error(`Creating ${email}: ${created.status} ${await created.text()}`);
  }
  const res = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    throw new Error(`Signing ${email} in: ${res.status} ${await res.text()}`);
  }
  const session = await res.json();
  return { token: session.access_token, refreshToken: session.refresh_token };
}

async function pool(items, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i], i);
      }
    }),
  );
  return results;
}

/** One day of four exercises, three fixed sets each: a plain full-body day. */
function routineBody(exerciseIds, i) {
  return {
    name: `Load test routine ${i}`,
    isPeriodized: false,
    // A rotation: its day has no weekday, so it is trained whenever.
    scheduleMode: 'ROTATION',
    days: [
      {
        dayOfWeek: null,
        name: 'Full body',
        order: 0,
        exercises: exerciseIds.map((exerciseId, order) => ({
          exerciseId,
          order,
          restSeconds: 90,
          progressionScheme: 'DOUBLE_PROGRESSION',
          minWeightIncrement: 2.5,
          sets: [1, 2, 3].map((setNumber) => ({
            setNumber,
            repType: 'RANGE',
            minReps: 8,
            maxReps: 12,
            weight: 20 + order * 10,
          })),
        })),
      },
    ],
  };
}

/** Starts a workout of the member's day, logs every set and finishes it. */
export async function trainOnce(member) {
  const started = await call('POST', '/workouts/sessions/start', {
    token: member.token,
    ip: member.ip,
    body: { routineId: member.routineId, routineDayId: member.dayId },
  });
  const sessionId = started.id;
  for (const ex of member.exercises) {
    for (const set of ex.sets) {
      await call('PUT', `/workouts/sessions/${sessionId}/set-logs`, {
        token: member.token,
        ip: member.ip,
        body: {
          routineExerciseId: ex.routineExerciseId,
          exerciseId: ex.exerciseId,
          setNumber: set.setNumber,
          reps: 10,
          weight: set.weight ?? 20,
          isCompleted: true,
        },
      });
    }
  }
  await call('PATCH', `/workouts/sessions/${sessionId}/finish`, {
    token: member.token,
    ip: member.ip,
    body: { status: 'COMPLETED' },
  });
}

async function main() {
  const t0 = Date.now();
  const run = randomBytes(3).toString('hex');
  const indexes = Array.from({ length: MEMBERS }, (_, i) => i);

  const members = await pool(indexes, async (i) => {
    const email = `load-${run}-${i}@sunnsteel.test`;
    const password = randomBytes(24).toString('base64url');
    const { token, refreshToken } = await createIdentity(email, password);
    const ip = memberIp(i + 1);
    const verified = await call('POST', '/auth/supabase/verify', {
      ip,
      body: { token },
    });
    // The app registers the browser's zone on first load; that is what
    // starts the member's analytics projection, which progress reads.
    await call('PUT', '/users/time-zone', {
      token,
      ip,
      body: { timeZone: 'UTC', onlyIfUnset: true },
    });
    return { i, email, password, token, refreshToken, ip, userId: verified.user.id };
  });
  console.log(`Created ${members.length} members in ${Date.now() - t0} ms`);

  // Four catalog exercises every member trains, read as the first member.
  const catalog = await call('GET', '/exercises', {
    token: members[0].token,
    ip: members[0].ip,
  });
  const list = Array.isArray(catalog) ? catalog : (catalog.items ?? catalog.exercises ?? []);
  const exerciseIds = list.slice(0, 4).map((e) => e.id);
  if (exerciseIds.length < 4) throw new Error('The exercise catalog is not seeded');

  await pool(members, async (m) => {
    const routine = await call('POST', '/routines', {
      token: m.token,
      ip: m.ip,
      body: routineBody(exerciseIds, m.i),
    });
    const day = routine.days[0];
    m.routineId = routine.id;
    m.dayId = day.id;
    m.exercises = day.exercises.map((ex) => ({
      routineExerciseId: ex.id,
      exerciseId: ex.exerciseId ?? ex.exercise?.id,
      sets: ex.sets.map((s) => ({ setNumber: s.setNumber, weight: s.weight })),
    }));
  });
  console.log(`Created routines in ${Date.now() - t0} ms`);

  await pool(members, async (m) => {
    for (let k = 1; k <= Math.min(FOLLOWS, members.length - 1); k++) {
      const other = members[(m.i + k) % members.length];
      await call('POST', `/users/${other.userId}/follow`, { token: m.token, ip: m.ip });
    }
  });
  console.log(`Created follows in ${Date.now() - t0} ms`);

  for (let h = 0; h < HISTORY; h++) {
    await pool(members, (m) => trainOnce(m));
  }
  console.log(`Trained ${HISTORY} workouts each in ${Date.now() - t0} ms`);

  writeFileSync(OUT, JSON.stringify(members.map(({ i, ...m }) => m)));
  console.log(`Wrote ${members.length} members to ${OUT}`);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('seed-members.mjs')) {
  await main();
}
