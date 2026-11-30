'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {exportSite} = require('../lib/exporter');

test('resumes persisted crawl results and discovers the remaining resources', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-resume-'));
  const config = {sourceUrl: 'https://example.com/', destinationUrl: 'https://static.example/'};
  const directory = path.join(root, 'output');
  const checkpointDirectory = path.join(root, 'checkpoint');
  try {
    await assert.rejects(exportSite(config, {
      directory, checkpointDirectory,
      fetcher: async url => new URL(url).pathname === '/' ?
        new Response('<a href="/remaining">Next</a>', {headers: {'content-type': 'text/html'}}) :
        new Response('missing', {status: 404})
    }), /HTTP 404/);
    const requests = [];
    const logs = [];
    const manifest = await exportSite(config, {
      directory, checkpointDirectory, onLog: async record => logs.push(record),
      fetcher: async url => {
        requests.push(new URL(url).pathname);
        return new Response('<main>Recovered</main>', {headers: {'content-type': 'text/html'}});
      }
    });
    assert.deepEqual(requests, ['/remaining']);
    assert.equal(manifest.resources.length, 2);
    assert.equal(logs[0].resumed, true);
    assert.match(await fs.readFile(path.join(directory, 'remaining/index.html'), 'utf8'), /Recovered/);
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});
