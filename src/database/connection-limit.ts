/**
 * The Prisma pool's size when the URL does not name one.
 *
 * Prisma's own default is `num_cpus * 2 + 1`, sized from the CPUs the process
 * sees: 17 connections on the 4-vCPU load-test runner, more on Railway. The
 * load test (PLAT-04, docs/load-testing.md) never saw more than one of them
 * active, up to 400 members and through the breakpoint; every idle one still
 * costs the database a backend process and its memory.
 */
export const DEFAULT_CONNECTION_LIMIT = 5;

/**
 * Adds `connection_limit` to a Postgres URL that does not carry one. A URL
 * that already names it wins, so the pool can still be resized from the
 * environment without a deploy.
 */
export function withConnectionLimit(
  url: string | undefined,
  limit: number = DEFAULT_CONNECTION_LIMIT,
): string | undefined {
  if (!url) return url;
  if (/[?&]connection_limit=/.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}connection_limit=${limit}`;
}
