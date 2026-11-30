import type { Server } from 'node:http';

/**
 * Railway's edge closes an idle HTTP/1.1 connection after 60 seconds
 * (docs.railway.com, Networking > Specs & Limits). Node's default
 * `keepAliveTimeout` is 5 seconds, so Node closed first, and a request the
 * edge sent down a connection Node was closing at that moment was reset and
 * answered 502. The load test's breakpoint run lost 4 of 70 sign-ins that way
 * (PLAT-04, docs/load-testing.md). The side that waits longer must be the
 * server, so the client is always the one to close.
 */
export const KEEP_ALIVE_TIMEOUT_MS = 65_000;

/** Must outlast `keepAliveTimeout`, or Node can drop a connection mid-headers. */
export const HEADERS_TIMEOUT_MS = KEEP_ALIVE_TIMEOUT_MS + 1_000;

export function applyHttpTimeouts(server: Server): void {
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
}
