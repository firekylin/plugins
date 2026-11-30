'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {publishLocal} = require('../lib/publish-local');

test('publishes complete releases and keeps old content on copy failure', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-publish-'));
  try {
    const source = path.join(root, 'build');
    const target = path.join(root, 'public');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'index.html'), 'old');
    const first = await publishLocal(source, target);
    assert.equal(await fs.readFile(path.join(target, 'index.html'), 'utf8'), 'old');
    await fs.writeFile(path.join(source, 'index.html'), 'new');
    await assert.rejects(publishLocal(source, target, {
      copy: async() => { throw new Error('Disk full'); }
    }), /Disk full/);
    assert.equal(await fs.readFile(path.join(target, 'index.html'), 'utf8'), 'old');
    const second = await publishLocal(source, target);
    assert.equal(second.previous, first.release);
    assert.equal(await fs.readFile(path.join(target, 'index.html'), 'utf8'), 'new');
    assert.equal(await fs.readFile(path.join(first.release, 'index.html'), 'utf8'), 'old');
    await assert.rejects(publishLocal(source, source), /inside/);
    await fs.symlink('/etc/passwd', path.join(source, 'unsafe'));
    await assert.rejects(publishLocal(source, target), /regular files/);
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});
