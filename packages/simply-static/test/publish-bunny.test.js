'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {publishBunny} = require('../lib/publish-bunny');

test('uploads with checksums then removes only stale files under the configured prefix', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-bunny-'));
  try {
    await fs.writeFile(path.join(root, 'index.html'), 'site');
    const calls = [];
    const options = {zone: 'example', prefix: 'site', token: 'fixture', fetcher: async(url, init) => {
      calls.push({url, init});
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers.AccessKey, 'fixture');
      if (init.method === 'PUT') {
        assert.match(init.headers.Checksum, /^[A-F0-9]{64}$/);
        return new Response('', {status: 201});
      }
      if (init.method === 'GET') return Response.json([
        {ObjectName: 'index.html', IsDirectory: false}, {ObjectName: 'old.html', IsDirectory: false}
      ]);
      return new Response('', {status: 200});
    }};
    const result = await publishBunny(root, options);
    assert.equal(result.files, 1);
    assert.deepEqual(calls.map(call => call.init.method), ['PUT', 'GET', 'DELETE']);
    assert.equal(calls[2].url, 'https://storage.bunnycdn.com/example/site/old.html');
    let failedCalls = 0;
    await assert.rejects(publishBunny(root, {...options, fetcher: async() => {
      failedCalls++;
      return new Response('', {status: 500});
    }}), /HTTP 500/);
    assert.equal(failedCalls, 1);
    await assert.rejects(publishBunny(root, {...options, prefix: '../other'}), /prefix/);
    await assert.rejects(publishBunny(root, {...options, fetcher: async(url, init) =>
      init.method === 'GET' ? Response.json([{ObjectName: '../other', IsDirectory: false}]) :
        new Response('', {status: 201})}), /remote filename/);
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});
