'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {additionalFiles} = require('../lib/additional-files');

test('collects explicit files and directories while rejecting unsafe output paths', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-extra-'));
  try {
    await fs.mkdir(path.join(root, 'docs'));
    await fs.writeFile(path.join(root, 'docs/manual.txt'), 'manual');
    const files = await additionalFiles([{source: 'docs', target: 'downloads'}], {baseDirectory: root});
    assert.equal(files.get('downloads/manual.txt').toString(), 'manual');
    await assert.rejects(additionalFiles([{source: root, target: '../outside'}]), /Invalid/);
    await assert.rejects(additionalFiles([{source: 'docs', target: 'downloads'}], {
      baseDirectory: root, maxBytes: 1
    }), /size limit/);
    await fs.writeFile(path.join(root, 'docs/.env'), 'secret');
    await assert.rejects(additionalFiles([{source: 'docs', target: 'downloads'}], {
      baseDirectory: root
    }), /Hidden/);
    await fs.symlink(path.join(root, 'docs/manual.txt'), path.join(root, 'link'));
    await assert.rejects(additionalFiles([{source: 'link', target: 'manual.txt'}], {
      baseDirectory: root
    }), /symlinks/);
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});
