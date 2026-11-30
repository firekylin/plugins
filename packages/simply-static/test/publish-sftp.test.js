'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {publishSftp} = require('../lib/publish-sftp');

test('verifies host key, stages upload and restores old directory on switch failure', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-sftp-'));
  const calls = [];
  try {
    const client = {
      connect: async config => {
        assert.equal(config.hostVerifier('a'.repeat(64)), true);
        assert.equal(config.hostVerifier('b'.repeat(64)), false);
      },
      exists: async() => 'd',
      uploadDir: async(source, target) => calls.push(['upload', target]),
      rename: async(from, to) => {
        calls.push(['rename', from, to]);
        if (from.includes('.staging-')) throw new Error('switch failed');
      },
      end: async() => calls.push(['end'])
    };
    await assert.rejects(publishSftp(root, {host: 'example.com', username: 'user',
      destination: '/www/site', fingerprint: 'a'.repeat(64), environment: {}, client}), /switch failed/);
    assert.equal(calls[0][0], 'upload');
    assert.equal(calls[1][1], '/www/site');
    assert.match(calls[3][1], /\.previous-/);
    assert.equal(calls[3][2], '/www/site');
    assert.equal(calls.at(-1)[0], 'end');
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});
