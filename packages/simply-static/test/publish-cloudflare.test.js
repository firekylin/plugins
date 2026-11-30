'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {publishCloudflare} = require('../lib/publish-cloudflare');

test('invokes Wrangler with isolated working directory and explicit branch', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-cf-test-'));
  try {
    await fs.writeFile(path.join(root, 'index.html'), 'site');
    let calls = 0;
    const options = {project: 'example', branch: 'main',
      environment: {CLOUDFLARE_API_TOKEN: 'fixture', CLOUDFLARE_ACCOUNT_ID: 'account'},
      runner: async(command, args, settings) => {
        calls++;
        assert.equal(command, 'wrangler');
        assert.ok(args.includes('--branch'));
        assert.ok(args.includes('main'));
        assert.notEqual(settings.cwd, root);
        assert.equal(settings.env.CI, 'true');
        assert.ok(!args.includes('fixture'));
      }
    };
    assert.equal((await publishCloudflare(root, options)).state, 'command-completed');
    await fs.writeFile(path.join(root, '_worker.js'), 'unsafe');
    await assert.rejects(publishCloudflare(root, options));
    assert.equal(calls, 1);
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});
