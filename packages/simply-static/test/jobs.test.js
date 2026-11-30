'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {JobStore} = require('../lib/jobs');

async function fixture(fn) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'export-jobs-'));
  try {
    await fn(new JobStore(root));
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
}

test('persists queue, progress and completion across store instances', () => fixture(async store => {
  const job = await store.create({sourceUrl: 'https://example.com'}, ['/page']);
  const second = new JobStore(store.root);
  assert.equal((await second.list())[0].id, job.id);
  const finished = await second.run(job.id, async(value, context) => {
    assert.deepEqual(value.seeds, ['/page']);
    await context.onProgress({completed: 2});
    return {pages: 2};
  });
  assert.equal(finished.status, 'completed');
  assert.deepEqual((await store.read(job.id)).progress, {completed: 2});
  assert.equal(await store.run(job.id, () => assert.fail('must not run twice')), null);
}));

test('only one worker claims a job', () => fixture(async store => {
  const job = await store.create({});
  let release;
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const first = store.run(job.id, async() => {
    started();
    await new Promise(resolve => { release = resolve; });
  });
  await ready;
  assert.equal(await store.run(job.id, () => assert.fail('duplicate worker')), null);
  release();
  await first;
}));

test('records failures and honors queued cancellation', () => fixture(async store => {
  const failed = await store.create({});
  await store.run(failed.id, async() => { throw new Error('Download unavailable'); });
  assert.equal((await store.read(failed.id)).status, 'failed');
  const cancelled = await store.create({});
  await store.cancel(cancelled.id);
  await store.run(cancelled.id, () => assert.fail('cancelled job executed'));
  assert.equal((await store.read(cancelled.id)).status, 'cancelled');
  assert.throws(() => store.location('../secret'), /Invalid/);
}));

test('deduplicates queued exports across stores and retains one follow-up while running', () => fixture(async store => {
  const second = new JobStore(store.root);
  const config = {sourceUrl: 'https://example.com'};
  const jobs = await Promise.all([store.enqueue(config), second.enqueue(config), store.enqueue(config)]);
  assert.equal(new Set(jobs.map(job => job.id)).size, 1);
  let release;
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const running = store.run(jobs[0].id, async() => {
    started();
    await new Promise(resolve => { release = resolve; });
  });
  await ready;
  try {
    const next = await second.enqueue(config);
    assert.notEqual(next.id, jobs[0].id);
    assert.equal((await store.enqueue(config)).id, next.id);
    await store.cancel(next.id);
    assert.notEqual((await second.enqueue(config)).id, next.id);
  } finally {
    release();
    await running;
  }
}));

test('recovers only stopped local workers and refuses ambiguous publication retries', () => fixture(async store => {
  const {atomicJson} = require('../lib/jobs');
  const job = await store.create({});
  const directory = store.location(job.id);
  await atomicJson(path.join(directory, 'job.json'), {...job, status: 'running'});
  await fs.writeFile(path.join(directory, 'lock'), JSON.stringify({pid: 123, hostname: 'worker'}));
  await assert.rejects(store.recover(job.id, {hostname: 'other', isAlive: () => false}), /original worker/);
  await assert.rejects(store.recover(job.id, {hostname: 'worker', isAlive: () => true}), /still active/);
  const recovered = await store.recover(job.id, {hostname: 'worker', isAlive: () => false});
  assert.equal(recovered.status, 'queued');
  assert.equal(recovered.recoveries, 1);
  await store.run(job.id, async() => ({ok: true}));
  assert.equal((await store.read(job.id)).status, 'completed');
  await atomicJson(path.join(directory, 'job.json'), {...job, status: 'running', phase: 'deploying'});
  await assert.rejects(store.recover(job.id), /publication/);
}));

test('persists structured request logs alongside task state', () => fixture(async store => {
  const job = await store.create({});
  await store.run(job.id, async(value, context) => {
    await context.onLog({stage: 'fetch', url: 'https://example.com/', status: 200});
    await context.onLog({stage: 'fetch', url: 'https://example.com/missing', status: 404});
    throw new Error('HTTP 404');
  });
  const records = (await fs.readFile(path.join(store.location(job.id), 'requests.jsonl'), 'utf8'))
    .trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(records.map(record => record.status), [200, 404]);
  assert.ok(records.every(record => record.timestamp));
  assert.equal((await store.read(job.id)).status, 'failed');
}));

test('serializes distinct jobs so older snapshots cannot overwrite newer publications', () => fixture(async store => {
  const first = await store.create({});
  const second = await store.create({});
  let release;
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const running = store.run(first.id, async() => {
    started();
    await new Promise(resolve => { release = resolve; });
  });
  await ready;
  assert.equal(await store.run(second.id, () => assert.fail('concurrent publication')), null);
  release();
  await running;
  assert.equal((await store.run(second.id, async() => ({}))).status, 'completed');
}));
