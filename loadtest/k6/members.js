// PLAT-04: scripted members doing what real members do at the same time.
//
// Every virtual user is one seeded member (loadtest/seed-members.mjs) and never
// shares it, so a member's workout is never driven by two users at once. Each
// sends its own `X-Real-IP`, as each real member arrives from its own address:
// the throttler keys on it (`clientIp`), and off Railway nothing overwrites it.
//
// Roles (ROLE; PROFILE picks their sizes, see PROFILES), each its own k6
// process, so each numbers its users 1..n. k6 hands user ids out across the
// scenarios of one process in no fixed order (measured: a members scenario
// beside a streams one got ids 6 and 10-16), and a member's identity is its
// user's id.
//   members  a visit: the dashboard's reads, then training (start, every set
//            with rest between, finish, recap), the social pages (activity,
//            notifications, search) or the progress pages
//   streams  held realtime streams (SSE), STREAMS_PER_MEMBER per member
//   signin   a few fresh sign-ins: Supabase's password grant, then the API's
//            verify (only the verify is the API's time)
//
// Requests are tagged `kind`: `api` (the API's own reads and writes, what the
// thresholds judge), `stream` (held for minutes on purpose) and `auth`
// (Supabase, not this service). `name` groups a route's ids together.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import { Counter, Trend } from 'k6/metrics';
import exec from 'k6/execution';

const API = __ENV.API_URL || 'http://localhost:4000/api';
const PROFILE = __ENV.PROFILE || 'smoke';
const ROLE = __ENV.ROLE || 'members';
if (!['members', 'streams', 'signin'].includes(ROLE)) throw new Error(`Unknown ROLE ${ROLE}`);
const SB = __ENV.SB_API_URL || '';
const SB_ANON = __ENV.SB_ANON_KEY || '';
// The breakpoint run holds five streams per member, the server's cap per
// member, as five open tabs would.
const STREAMS_PER_MEMBER = Number(__ENV.STREAMS_PER_MEMBER || (PROFILE === 'breakpoint' ? 5 : 1));
// Seconds between two sets. Real rest is 1-3 minutes; the default compresses
// it so a member logs about three sets a minute.
// The smoke run is too short for that, so it rests 4-8 s and still finishes
// workouts.
const SHORT_REST = ['local', 'smoke'].includes(PROFILE);
const REST_MIN = Number(__ENV.REST_MIN || (SHORT_REST ? 4 : 15));
const REST_MAX = Number(__ENV.REST_MAX || (SHORT_REST ? 8 : 25));

const members = new SharedArray('members', () =>
  JSON.parse(open(__ENV.MEMBERS_FILE || '../members.json')),
);

const PROFILES = {
  // One member, a minute: checks the script itself against a local API.
  local: { vus: 1, ramp: '5s', hold: '1m', stages: null },
  // Daily in CI: short, small, with thresholds that fail the run.
  smoke: { vus: 20, ramp: '30s', hold: '2m', stages: null },
  // The stated target: 100 members at once.
  target: { vus: 100, ramp: '2m', hold: '10m', stages: null },
  // Up from the target until something gives.
  stress: {
    vus: null,
    ramp: null,
    hold: null,
    stages: [
      { duration: '2m', target: 100 },
      { duration: '3m', target: 100 },
      { duration: '2m', target: 200 },
      { duration: '3m', target: 200 },
      { duration: '2m', target: 300 },
      { duration: '3m', target: 300 },
      { duration: '2m', target: 400 },
      { duration: '3m', target: 400 },
      { duration: '1m', target: 0 },
    ],
  },
  // The target held long enough to show a leak.
  soak: { vus: 100, ramp: '2m', hold: '45m', stages: null },
  // No pauses: members act back to back at a rising number of actions a
  // second (stage targets are actions/s) until latency or errors cross the
  // line and k6 stops the run. Finds the ceiling, not a day's traffic.
  breakpoint: {
    arrival: true,
    vus: 400,
    stages: [
      { duration: '1m', target: 20 },
      { duration: '3m', target: 100 },
      { duration: '3m', target: 200 },
      { duration: '3m', target: 300 },
      { duration: '3m', target: 400 },
      { duration: '3m', target: 600 },
    ],
  },
};

const profile = PROFILES[PROFILE];
if (!profile) throw new Error(`Unknown PROFILE ${PROFILE}`);
const stages =
  profile.stages ?? [
    { duration: profile.ramp, target: profile.vus },
    { duration: profile.hold, target: profile.vus },
    { duration: '20s', target: 0 },
  ];
const peakVus = profile.arrival ? profile.vus : Math.max(...stages.map((s) => s.target));
const totalSeconds = stages.reduce((sum, s) => sum + seconds(s.duration), 0);
const streamVus = peakVus * STREAMS_PER_MEMBER;
const SIGNIN = Boolean(SB && SB_ANON);
const SIGNIN_MAX_VUS = SIGNIN ? 10 : 0;
// A member user is numbered 1..peakVus (the members process runs nothing
// else; memberFor refuses otherwise), so peakVus members keep every workout
// to one user. Streams and sign-ins reuse those members.
const needed = peakVus;
if (needed > members.length) {
  throw new Error(`PROFILE ${PROFILE} needs ${needed} members, seeded ${members.length}`);
}

function seconds(d) {
  const m = /^(\d+)(s|m|h)$/.exec(d);
  return Number(m[1]) * { s: 1, m: 60, h: 3600 }[m[2]];
}

const ROUTES = [
  'profile',
  'notifications',
  'conversations-unread',
  'routines',
  'sessions-active',
  'sessions-today',
  'schedule-overrides',
  'stats',
  'billing',
  'time-zone',
  'start',
  'finish',
  'recap',
  'activity-feed',
  'search',
  'progress',
  'progress-timeline',
  'progress-volume',
  'progress-muscles',
];

const membersScenario = profile.arrival
  ? {
      executor: 'ramping-arrival-rate',
      exec: 'memberAction',
      startRate: 10,
      timeUnit: '1s',
      stages,
      preAllocatedVUs: peakVus,
      maxVUs: peakVus,
      gracefulStop: '10s',
    }
  : {
      executor: 'ramping-vus',
      exec: 'memberVisit',
      startVUs: 0,
      stages,
      gracefulRampDown: '30s',
      gracefulStop: '30s',
    };

// The streams and sign-ins run for the members' whole run; when a breakpoint
// run stops early, the job stops them too.
const SCENARIOS = {
  members: { members: membersScenario },
  streams: {
    streams: {
      executor: 'constant-vus',
      exec: 'holdStream',
      vus: streamVus,
      duration: `${totalSeconds}s`,
      gracefulStop: '5s',
    },
  },
  signin: {
    signin: {
      executor: 'constant-arrival-rate',
      exec: 'signIn',
      rate: Math.max(1, Math.round(peakVus / 20)),
      timeUnit: '1m',
      duration: `${totalSeconds}s`,
      preAllocatedVUs: 2,
      maxVUs: SIGNIN_MAX_VUS,
    },
  },
};
if (ROLE === 'signin' && !SIGNIN) throw new Error('ROLE signin needs SB_API_URL and SB_ANON_KEY');

const MEMBER_THRESHOLDS = {
  ...(profile.arrival
    ? {
        // Cumulative, so they cross some time after the moment it broke;
        // report.html's time series shows that moment.
        'http_req_failed{kind:api}': [{ threshold: 'rate<0.05', abortOnFail: true, delayAbortEval: '30s' }],
        'http_req_duration{kind:api}': [{ threshold: 'p(95)<1000', abortOnFail: true, delayAbortEval: '30s' }],
      }
    : {
        'http_req_failed{kind:api}': ['rate<0.01'],
        'http_req_duration{kind:api}': ['p(95)<500', 'p(99)<1500'],
      }),
  'http_req_duration{kind:api,group:dashboard}': ['p(95)<500'],
  'http_req_duration{kind:api,name:set-log}': ['p(95)<300'],
  'http_req_duration{kind:api,name:finish}': ['p(95)<1500'],
  checks: ['rate>0.99'],
  // k6 keeps a per-route series only for a tag named in a threshold; these
  // always pass and exist so the summary has every route's latency.
  ...Object.fromEntries(
    ROUTES.map((name) => [`http_req_duration{kind:api,name:${name}}`, ['max>=0']]),
  ),
};

const THRESHOLDS = {
  members: MEMBER_THRESHOLDS,
  // Every stream a member asks for within the server's cap is opened.
  streams: { streams_refused: ['count==0'] },
  signin: {
    checks: ['rate>0.99'],
    'http_req_failed{kind:api}': ['rate<0.01'],
    'http_req_duration{kind:api,name:verify}': ['p(95)<500'],
  },
};

export const options = {
  scenarios: SCENARIOS[ROLE],
  thresholds: THRESHOLDS[ROLE],
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'],
  // Stream bodies are discarded; nothing else needs a response body kept
  // except where a request asks for one.
  discardResponseBodies: true,
};

const setsLogged = new Counter('sets_logged');
const workoutsFinished = new Counter('workouts_finished');
const streamsOpened = new Counter('streams_opened');
const streamsRefused = new Counter('streams_refused');
const workoutSeconds = new Trend('workout_seconds');

function memberFor(vuIdInTest) {
  if (vuIdInTest > peakVus) {
    // A throw only fails the iteration, and the user loops on it; stop the run.
    exec.test.abort(`User ${vuIdInTest} is past the ${peakVus} member users: two would share a member`);
  }
  return members[vuIdInTest - 1];
}

function params(member, name, group, extra = {}) {
  return {
    headers: {
      Authorization: `Bearer ${member.token}`,
      'X-Real-IP': member.ip,
      'Content-Type': 'application/json',
    },
    tags: { kind: 'api', name, group },
    ...extra,
  };
}

function ok(res, label) {
  return check(res, { [`${label} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
}

function between(min, max) {
  return min + Math.random() * (max - min);
}

// Day bounds the way the dashboard sends them (the member's local day).
function todayRange() {
  const now = new Date();
  const from = new Date(now);
  from.setUTCHours(0, 0, 0, 0);
  const to = new Date(from.getTime() + 86_400_000 - 1);
  const weekStart = new Date(from.getTime() - ((from.getUTCDay() + 6) % 7) * 86_400_000);
  const weekEnd = new Date(weekStart.getTime() + 7 * 86_400_000);
  const day = from.toISOString().slice(0, 10);
  return { from, to, weekStart, weekEnd, day };
}

/** The dashboard's first reads, issued together as the browser does. */
function openDashboard(member) {
  const r = todayRange();
  const q = encodeURIComponent;
  const reqs = [
    ['GET', '/users/profile', 'profile'],
    ['GET', '/notifications', 'notifications'],
    ['GET', '/conversations/unread', 'conversations-unread'],
    ['GET', '/routines', 'routines'],
    ['GET', '/workouts/sessions/active', 'sessions-active'],
    [
      'GET',
      `/workouts/sessions?status=COMPLETED&from=${q(r.from.toISOString())}&to=${q(r.to.toISOString())}&limit=50&sort=${q('finishedAt:desc')}`,
      'sessions-today',
    ],
    ['GET', `/schedule/overrides?from=${r.day}&to=${r.day}`, 'schedule-overrides'],
    [
      'GET',
      `/workouts/stats?weekStart=${q(r.weekStart.toISOString())}&weekEnd=${q(r.weekEnd.toISOString())}&timeZone=UTC`,
      'stats',
    ],
    ['GET', '/billing/me', 'billing'],
    ['GET', '/users/time-zone', 'time-zone'],
  ];
  const res = http.batch(
    reqs.map(([method, path, name]) => [method, `${API}${path}`, null, params(member, name, 'dashboard')]),
  );
  res.forEach((r, i) => ok(r, reqs[i][2]));
}

function train(member) {
  const t0 = Date.now();
  const start = http.post(
    `${API}/workouts/sessions/start`,
    JSON.stringify({ routineId: member.routineId, routineDayId: member.dayId }),
    params(member, 'start', 'training', { responseType: 'text' }),
  );
  if (!ok(start, 'start')) return;
  const sessionId = start.json('id');

  for (const ex of member.exercises) {
    for (const set of ex.sets) {
      sleep(between(REST_MIN, REST_MAX));
      const res = http.put(
        `${API}/workouts/sessions/${sessionId}/set-logs`,
        JSON.stringify({
          routineExerciseId: ex.routineExerciseId,
          exerciseId: ex.exerciseId,
          setNumber: set.setNumber,
          reps: 8 + Math.floor(Math.random() * 5),
          weight: set.weight ?? 20,
          rpe: 8,
          isCompleted: true,
        }),
        params(member, 'set-log', 'training'),
      );
      if (ok(res, 'set-log')) setsLogged.add(1);
    }
  }

  sleep(between(2, 5));
  const finish = http.patch(
    `${API}/workouts/sessions/${sessionId}/finish`,
    JSON.stringify({ status: 'COMPLETED' }),
    params(member, 'finish', 'training'),
  );
  if (ok(finish, 'finish')) {
    workoutsFinished.add(1);
    workoutSeconds.add((Date.now() - t0) / 1000);
  }
  ok(http.get(`${API}/workouts/sessions/${sessionId}/recap`, params(member, 'recap', 'training')), 'recap');
}

const SEARCH_TERMS = ['bench', 'squat', 'load', 'press', 'row', 'dead'];

function social(member) {
  ok(http.get(`${API}/activity/feed`, params(member, 'activity-feed', 'social')), 'activity-feed');
  sleep(between(3, 8));
  // The notifications page: its first page marks what it shows as seen.
  ok(http.get(`${API}/notifications`, params(member, 'notifications', 'social')), 'notifications');
  sleep(between(3, 8));
  const term = SEARCH_TERMS[Math.floor(Math.random() * SEARCH_TERMS.length)];
  ok(http.get(`${API}/search?q=${term}`, params(member, 'search', 'social')), 'search');
}

// Progress answers 503 while the member's analytics projection is still
// building: the documented state, so not a failed request.
const PROGRESS_EXPECTED = http.expectedStatuses({ min: 200, max: 299 }, 503);

function progress(member) {
  const reqs = [
    ['/workouts/progress?timeZone=UTC', 'progress'],
    ['/workouts/progress/timeline', 'progress-timeline'],
    ['/workouts/progress/volume?timeZone=UTC', 'progress-volume'],
    ['/workouts/progress/muscles?timeZone=UTC', 'progress-muscles'],
  ];
  const res = http.batch(
    reqs.map(([path, name]) => [
      'GET',
      `${API}${path}`,
      null,
      params(member, name, 'progress', { responseCallback: PROGRESS_EXPECTED }),
    ]),
  );
  // Progress answers 503 while the member's analytics projection is still
  // building; that is the documented state, not a failure.
  res.forEach((r, i) =>
    check(r, { [`${reqs[i][1]} 2xx or building`]: (x) => (x.status >= 200 && x.status < 300) || x.status === 503 }),
  );
}

export function memberVisit() {
  const member = memberFor(exec.vu.idInTest);
  openDashboard(member);
  sleep(between(3, 10));
  const roll = Math.random();
  if (roll < 0.6) train(member);
  else if (roll < 0.8) social(member);
  else progress(member);
  sleep(between(5, 15));
}

// A breakpoint user's own workout, carried across its iterations.
let pressureSession = null;
let pressureSet = 0;

/**
 * One action, no pause: the dashboard's reads, the next set of the member's
 * workout (starting it first, finishing it after the last set), or one of
 * the social and progress reads.
 */
export function memberAction() {
  const member = memberFor(exec.vu.idInTest);
  const roll = Math.random();
  if (roll < 0.4) {
    openDashboard(member);
    return;
  }
  if (roll < 0.85) {
    const sets = member.exercises.flatMap((ex) => ex.sets.map((set) => ({ ex, set })));
    if (!pressureSession) {
      const start = http.post(
        `${API}/workouts/sessions/start`,
        JSON.stringify({ routineId: member.routineId, routineDayId: member.dayId }),
        params(member, 'start', 'training', { responseType: 'text' }),
      );
      if (!ok(start, 'start')) return;
      pressureSession = start.json('id');
      pressureSet = 0;
    }
    if (pressureSet < sets.length) {
      const { ex, set } = sets[pressureSet++];
      const res = http.put(
        `${API}/workouts/sessions/${pressureSession}/set-logs`,
        JSON.stringify({
          routineExerciseId: ex.routineExerciseId,
          exerciseId: ex.exerciseId,
          setNumber: set.setNumber,
          reps: 8 + Math.floor(Math.random() * 5),
          weight: set.weight ?? 20,
          rpe: 8,
          isCompleted: true,
        }),
        params(member, 'set-log', 'training'),
      );
      if (ok(res, 'set-log')) setsLogged.add(1);
      return;
    }
    const finish = http.patch(
      `${API}/workouts/sessions/${pressureSession}/finish`,
      JSON.stringify({ status: 'COMPLETED' }),
      params(member, 'finish', 'training'),
    );
    if (ok(finish, 'finish')) workoutsFinished.add(1);
    pressureSession = null;
    return;
  }
  const reads = [
    ['/activity/feed', 'activity-feed', null],
    ['/notifications', 'notifications', null],
    [`/search?q=${SEARCH_TERMS[Math.floor(Math.random() * SEARCH_TERMS.length)]}`, 'search', null],
    ['/workouts/progress?timeZone=UTC', 'progress', PROGRESS_EXPECTED],
  ];
  const [path, name, expected] = reads[Math.floor(Math.random() * reads.length)];
  const res = http.get(
    `${API}${path}`,
    params(member, name, 'social', expected ? { responseCallback: expected } : {}),
  );
  check(res, { [`${name} ok`]: (r) => (r.status >= 200 && r.status < 300) || (expected && r.status === 503) });
}

/**
 * One held stream. k6 waits for the body to end, so the request itself is the
 * held connection; the server ends it at its lifetime and this opens the next.
 */
export function holdStream() {
  // The streams process runs nothing else, so its users are 1..streamVus: the
  // k-th lands on the k-th member, wrapping every peakVus when a member holds
  // several, as several open tabs do.
  const member = members[(exec.vu.idInTest - 1) % peakVus];
  const res = http.get(`${API}/realtime/stream`, {
    headers: { Authorization: `Bearer ${member.token}`, 'X-Real-IP': member.ip },
    tags: { kind: 'stream', name: 'stream' },
    timeout: '16m',
  });
  if (res.status === 200) streamsOpened.add(1);
  else {
    streamsRefused.add(1);
    sleep(5);
  }
}

/** The whole summary as JSON, for loadtest/report.mjs. */
export function handleSummary(data) {
  const dir = __ENV.RESULTS_DIR || 'results';
  const file = ROLE === 'members' ? 'summary.json' : `summary-${ROLE}.json`;
  return { [`${dir}/${file}`]: JSON.stringify(data, null, 2) };
}

export function signIn() {
  const member = members[Math.floor(Math.random() * members.length)];
  const res = http.post(
    `${SB}/auth/v1/token?grant_type=password`,
    JSON.stringify({ email: member.email, password: member.password }),
    {
      headers: { apikey: SB_ANON, 'Content-Type': 'application/json' },
      tags: { kind: 'auth', name: 'supabase-password' },
      responseType: 'text',
    },
  );
  if (!check(res, { 'supabase sign-in 200': (r) => r.status === 200 })) return;
  const verify = http.post(
    `${API}/auth/supabase/verify`,
    JSON.stringify({ token: res.json('access_token') }),
    {
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': member.ip },
      tags: { kind: 'api', name: 'verify', group: 'signin' },
    },
  );
  ok(verify, 'verify');
}
