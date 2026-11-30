'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const execute = promisify(execFile);
const cli = path.join(__dirname, '../bin/cli.js');

test('CLI queues work then exports an actual anonymous HTTP site in a separate process', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-cli-'));
  const server = http.createServer((request, response) => {
    assert.equal(request.headers.cookie, undefined);
    response.setHeader('Content-Type', 'text/html');
    response.end('<title>Live fixture</title><main>Public content</main>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const configFile = path.join(root, 'config.json');
    await fs.writeFile(configFile, JSON.stringify({
      sourceUrl: `http://127.0.0.1:${server.address().port}/`, destinationUrl: 'https://static.example/'
    }));
    const store = path.join(root, 'jobs');
    const queued = await execute(process.execPath, [cli, 'enqueue', '--config', configFile, '--store', store]);
    const {id} = JSON.parse(queued.stdout);
    await execute(process.execPath, [cli, 'worker', '--once', '--store', store]);
    const status = await execute(process.execPath, [cli, 'status', '--id', id, '--store', store]);
    const job = JSON.parse(status.stdout);
    assert.equal(job.status, 'completed');
    assert.match(await fs.readFile(path.join(job.result.directory, 'index.html'), 'utf8'), /Public content/);
    assert.ok((await fs.stat(job.result.archive)).size > 0);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await fs.rm(root, {recursive: true, force: true});
  }
});

test('single-page update publishes a complete snapshot and refreshes referencing pages', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-page-update-'));
  let version = 'old';
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push(request.url);
    response.setHeader('Content-Type', 'text/html');
    const html = request.url === '/' ? `<a href="/post">${version}</a><a href="/other">Other</a>` :
      request.url === '/post' ? `<main>${version}</main>` : '<main>Unrelated</main>';
    response.end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const config = path.join(root, 'config.json');
    const store = path.join(root, 'jobs');
    await fs.writeFile(config, JSON.stringify({sourceUrl: `http://127.0.0.1:${server.address().port}/`,
      destinationUrl: 'https://static.example/'}));
    const first = JSON.parse((await execute(process.execPath, [cli, 'export', '--config', config, '--store', store])).stdout);
    version = 'new';
    requests.length = 0;
    const next = JSON.parse((await execute(process.execPath, [cli, 'update-page', '--id', first.id,
      '--url', '/post', '--store', store])).stdout);
    await execute(process.execPath, [cli, 'worker', '--once', '--store', store]);
    const updated = JSON.parse((await execute(process.execPath, [cli, 'status', '--id', next.id, '--store', store])).stdout);
    assert.equal(updated.status, 'completed');
    assert.deepEqual(requests.sort(), ['/', '/post']);
    assert.match(await fs.readFile(path.join(updated.result.directory, 'index.html'), 'utf8'), />new</);
    assert.match(await fs.readFile(path.join(updated.result.directory, 'post/index.html'), 'utf8'), /new/);
    assert.match(await fs.readFile(path.join(updated.result.directory, 'other/index.html'), 'utf8'), /Unrelated/);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await fs.rm(root, {recursive: true, force: true});
  }
});
