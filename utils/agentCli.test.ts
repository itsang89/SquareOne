// @vitest-environment node
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const token = `sqo_${'a'.repeat(64)}`;
let server: Server;
let url: string;
let last: { operation: string; payload: Record<string, unknown> };

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      last = JSON.parse(body);
      res.setHeader('Content-Type', 'application/json');
      res.end('{"items":[]}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

/** Run the real CLI against a stub API and return what it would have sent. */
async function cli(...args: string[]) {
  await run('node', ['cli/squareone.mjs', ...args], { env: { PATH: process.env.PATH, SQUAREONE_AGENT_TOKEN: token, SQUAREONE_URL: url } });
  return last;
}
const fails = (...args: string[]) => cli(...args).then(() => 'ok', (e: { stderr: string }) => e.stderr);

describe('agent CLI trips and multi-currency', () => {
  it('maps trips add / edit / archive / list / stats', async () => {
    let sent = await cli('trips', 'add', '--name', 'Exeter', '--icon', '🎓', '--start-date', '2027-01-07', '--end-date', '2027-06-05',
      '--currency', 'GBP', '--budget', '50000', '--request-id', 'r1');
    expect(sent.operation).toBe('trips.add');
    expect(sent.payload).toEqual({ name: 'Exeter', icon: '🎓', start_date: '2027-01-07', end_date: '2027-06-05',
      default_currency: 'GBP', budget_hkd: '50000', request_id: 'r1' });

    sent = await cli('trips', 'edit', '--id', 'Exeter', '--clear-budget', '--clear-end-date', '--request-id', 'r2');
    expect(sent.payload).toEqual({ id: 'Exeter', clear_budget: true, clear_end_date: true, request_id: 'r2' });
    expect(await fails('trips', 'edit', '--id', 'Exeter')).toContain('at least one field');

    sent = await cli('trips', 'archive', '--id', 'Exeter', '--unarchive', '--request-id', 'r3');
    expect(sent.payload).toMatchObject({ id: 'Exeter', archived: false });
    sent = await cli('trips', 'archive', '--id', 'Exeter', '--request-id', 'r4');
    expect(sent.payload).toMatchObject({ archived: true });

    sent = await cli('trips', 'list', '--all');
    expect(sent.payload).toEqual({ all: true });
    sent = await cli('trips', 'stats', '--id', 'Exeter', '--tz', 'Asia/Hong_Kong');
    expect(sent).toEqual({ operation: 'trips.stats', payload: { id: 'Exeter', tz: 'Asia/Hong_Kong' } });
    expect(await fails('trips', 'add', '--name', 'X', '--start-date', '2027-02-30')).toContain('not a real date');
  });

  it('sends trip, account-amount and to-amount on entries', async () => {
    let sent = await cli('entries', 'add', '--amount', '12.50', '--currency', 'GBP', '--account', 'Mox', '--account-amount', '125.31',
      '--trip', 'Exeter', '--request-id', 'r5');
    expect(sent.payload).toMatchObject({ amount: '12.50', currency: 'GBP', account: 'Mox', account_amount: '125.31', trip: 'Exeter' });
    sent = await cli('entries', 'add', '--kind', 'transfer', '--amount', '1000', '--account', 'Mox', '--to-account', 'Wise',
      '--to-amount', '98.50', '--dry-run');
    expect(sent.payload).toMatchObject({ kind: 'transfer', to_amount: '98.50', dry_run: true });
    sent = await cli('entries', 'edit', '--id', 'abc', '--clear-trip', '--request-id', 'r6');
    expect(sent.payload).toEqual({ id: 'abc', clear_trip: true, request_id: 'r6' });
  });

  it('filters entries and stats by trip or scope', async () => {
    expect((await cli('entries', 'list', '--trip', 'Exeter')).payload).toEqual({ trip: 'Exeter' });
    expect((await cli('entries', 'list', '--scope', 'normal')).payload).toEqual({ scope: 'normal' });
    expect((await cli('stats', '--month', '2026-12', '--scope', 'trips'))).toEqual({
      operation: 'stats.get', payload: { month: '2026-12', scope: 'trips' } });
  });

  it('leaves a subscription currency to the server unless given, and documents the rule', async () => {
    const sent = await cli('subscriptions', 'add', '--title', 'SIM', '--amount', '10', '--cadence', 'monthly', '--next-date', '2027-01-07',
      '--account', 'Monzo', '--request-id', 'r7');
    expect(sent.payload).toEqual({ title: 'SIM', amount: '10', cadence: 'monthly', next_date: '2027-01-07', account: 'Monzo', request_id: 'r7' });
    const { stdout } = await run('node', ['cli/squareone.mjs', '--help']);
    expect(stdout).toContain("currency = the account's");
    expect(stdout).toContain('--fx-rate');
  });

  it('documents the new commands in --help', async () => {
    const { stdout } = await run('node', ['cli/squareone.mjs', '--help']);
    for (const text of ['trips add', 'trips stats', '--account-amount', '--to-amount', '--clear-trip', '--scope normal|all|trips|T']) {
      expect(stdout).toContain(text);
    }
  });
});

describe('agent CLI connect', () => {
  /** Run `connect` against a stub app whose polls answer in order: 'drop' cuts the connection, a number is an HTTP error. */
  async function connect(polls: ('drop' | number | object)[]) {
    let polled = 0;
    let lastPayload: unknown;
    const app = createServer((req, res) => {
      const origin = `http://${req.headers.host}`;
      if (req.method === 'GET') return void res.end(`<meta name="squareone-api" content="${origin}" />`);
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (JSON.parse(body).operation === 'connect.start') {
          return void res.end(JSON.stringify({ user_code: 'ABCDEF123456', device_code: 'sqd_x', interval: 0, expires_in: 10 }));
        }
        lastPayload = JSON.parse(body).payload;
        const answer = polls[polled++] ?? 401; // out of script: end the CLI instead of letting it retry
        if (answer === 'drop') return void req.socket.destroy();
        if (typeof answer === 'number') res.statusCode = answer;
        res.end(JSON.stringify(typeof answer === 'number' ? { error: `HTTP ${answer}` } : answer));
      });
    });
    await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
    const dir = await mkdtemp(join(tmpdir(), 'squareone-cli-'));
    try {
      const result = await run('node', ['cli/squareone.mjs', 'connect', '--url', `http://127.0.0.1:${(app.address() as AddressInfo).port}`, '--name', 'Bot'],
        { env: { PATH: process.env.PATH, SQUAREONE_CONFIG_DIR: dir } }).catch((e: { stdout: string; stderr: string }) => e);
      const saved = await readFile(join(dir, 'connection.json'), 'utf8').then(JSON.parse, () => null);
      return { ...result, saved, polled, lastPayload };
    } finally {
      await rm(dir, { recursive: true, force: true });
      await new Promise((resolve) => app.close(resolve));
    }
  }
  const connected = { status: 'connected', access_token: 'sqo_x', label: 'Bot' };

  it('keeps waiting for approval after a dropped connection or server error', async () => {
    const result = await connect([{ status: 'pending', interval: 0 }, 'drop', 502, connected]);
    expect(result.stderr).not.toContain('"error"');
    expect(result.saved).toMatchObject(connected);
    expect(result.polled).toBe(5); // the last one confirms the saved session
    expect(result.lastPayload).toEqual({ saved: true });
  });

  it('stays connected when the server rejects or drops the confirmation', async () => {
    for (const reply of [401, 'drop'] as const) {
      const result = await connect([connected, reply]);
      expect(result.stderr).not.toContain('"error"');
      expect(result.saved).toMatchObject(connected);
    }
  });

  it('stops at once when the request is declined or expired', async () => {
    const result = await connect([401, connected]);
    expect(result.stderr).toContain('HTTP 401');
    expect(result.saved).toBeNull();
    expect(result.polled).toBe(1);
  });
});
