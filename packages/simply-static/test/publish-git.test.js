'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const execute = promisify(execFile);
const {publishGit} = require('../lib/publish-git');

test('publishes snapshots to a real Git remote, removes stale files and skips unchanged commits', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-git-test-'));
  try {
    const repository = path.join(root, 'remote.git');
    const source = path.join(root, 'output');
    await execute('git', ['init', '--bare', repository]);
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'index.html'), 'first');
    await fs.writeFile(path.join(source, 'old.html'), 'obsolete');
    assert.equal((await publishGit(source, {repository})).changed, true);
    assert.equal((await publishGit(source, {repository})).changed, false);
    await fs.unlink(path.join(source, 'old.html'));
    await fs.writeFile(path.join(source, 'index.html'), 'second');
    await publishGit(source, {repository});
    const content = await execute('git', ['--git-dir', repository, 'show', 'gh-pages:index.html']);
    assert.equal(content.stdout, 'second');
    const tree = await execute('git', ['--git-dir', repository, 'ls-tree', '--name-only', 'gh-pages']);
    assert.ok(!tree.stdout.includes('old.html'));
    await assert.rejects(publishGit(source, {repository, branch: '-invalid'}));
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});
