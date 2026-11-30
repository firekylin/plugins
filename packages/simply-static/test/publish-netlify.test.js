'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {publishNetlify} = require('../lib/publish-netlify');

test('uploads ZIP once and waits for confirmed ready state', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'netlify-export-'));
  try {
    const archive = path.join(root, 'site.zip');
    await fs.writeFile(archive, 'zip fixture');
    const calls = [];
    const result = await publishNetlify(archive, {
      siteId: 'site', token: 'fixture-token', pollInterval: 0,
      fetcher: async(url, options) => {
        calls.push({url, options});
        return Response.json(calls.length === 1 ? {id: 'deploy', state: 'processing'} :
          {id: 'deploy', state: 'ready', ssl_url: 'https://site.example'});
      }
    });
    assert.equal(result.state, 'ready');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].options.method, 'POST');
    assert.equal(calls[0].options.body.toString(), 'zip fixture');
    assert.equal(calls[1].url, 'https://api.netlify.com/api/v1/deploys/deploy');
    await assert.rejects(publishNetlify(archive, {
      siteId: 'site', token: 'fixture-token',
      fetcher: async() => new Response('secret details', {status: 401})
    }), /HTTP 401/);
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});
