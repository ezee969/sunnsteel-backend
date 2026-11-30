import 'reflect-metadata';
import { OPTIONAL_DEPS_METADATA } from '@nestjs/common/constants';
import * as assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { describe, it } from 'node:test';
import {
  applyHttpTimeouts,
  HEADERS_TIMEOUT_MS,
  KEEP_ALIVE_TIMEOUT_MS,
} from '../src/common/http-timeouts';
import {
  DEFAULT_CONNECTION_LIMIT,
  withConnectionLimit,
} from '../src/database/connection-limit';
import { DatabaseService } from '../src/database/database.service';

/** PLAT-04: the two limits the load test found worth changing. */
describe('Prisma pool size', () => {
  it('limits a URL that names no pool size', () => {
    assert.equal(
      withConnectionLimit('postgresql://u:p@db:5432/app'),
      `postgresql://u:p@db:5432/app?connection_limit=${DEFAULT_CONNECTION_LIMIT}`,
    );
  });

  it('keeps the URL’s other parameters', () => {
    assert.equal(
      withConnectionLimit('postgresql://u:p@db:5432/app?schema=public&sslmode=require', 3),
      'postgresql://u:p@db:5432/app?schema=public&sslmode=require&connection_limit=3',
    );
  });

  it('leaves a pool size the environment chose', () => {
    const url = 'postgresql://u:p@db:5432/app?schema=public&connection_limit=12';
    assert.equal(withConnectionLimit(url), url);
    assert.equal(
      withConnectionLimit('postgresql://u:p@db:5432/app?connection_limit=1'),
      'postgresql://u:p@db:5432/app?connection_limit=1',
    );
  });

  it('passes a missing URL through, so Prisma reports it as before', () => {
    assert.equal(withConnectionLimit(undefined), undefined);
    assert.equal(withConnectionLimit(''), '');
  });

  it('lets Nest build the service with nothing to inject', () => {
    // Without @Optional() Nest looks for a provider of the options and the app does not boot.
    assert.deepEqual(Reflect.getMetadata(OPTIONAL_DEPS_METADATA, DatabaseService), [0]);
  });
});

describe('HTTP keep-alive behind Railway', () => {
  it('outlasts the edge’s 60-second idle close, headers outlast keep-alive', () => {
    const server = createServer();
    applyHttpTimeouts(server);
    assert.equal(server.keepAliveTimeout, KEEP_ALIVE_TIMEOUT_MS);
    assert.ok(server.keepAliveTimeout > 60_000);
    assert.equal(server.headersTimeout, HEADERS_TIMEOUT_MS);
    assert.ok(server.headersTimeout > server.keepAliveTimeout);
  });
});
