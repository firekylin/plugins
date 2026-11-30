'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {publishS3} = require('../lib/publish-s3');

test('syncs only a dedicated prefix and supports HTTPS compatible endpoints', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-s3-'));
  try {
    await fs.writeFile(path.join(root, 'index.html'), 'site');
    const result = await publishS3(root, {
      destination: 's3://example/site/', endpoint: 'https://s3.example.com',
      runner: async(command, args) => {
        assert.equal(command, 'aws');
        assert.ok(args.includes('--delete'));
        assert.ok(args.includes('--no-follow-symlinks'));
        assert.ok(args.includes('s3://example/site/'));
        assert.ok(args.includes('https://s3.example.com/'));
      }
    });
    assert.equal(result.atomic, false);
    for (const destination of ['s3://example/', 's3://example//', 's3://example/site//', 's3://example/site/../other', 's3://example/site?secret']) {
      await assert.rejects(publishS3(root, {destination}), /dedicated/);
    }
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});
