'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {ResourceCache} = require('../lib/resource-cache');
const {preparePageUpdate} = require('../lib/invalidation');

test('invalidates changed page, referrers and feeds while reusing unrelated content', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-invalidation-'));
  try {
    const previousCheckpoint = path.join(root, 'previous');
    const checkpointDirectory = path.join(root, 'next');
    const cache = new ResourceCache(previousCheckpoint);
    for (const [pathname, html] of [['/', '<a href="/post">Post</a>'],
      ['/category', '<a href="/post">Post</a>'], ['/post', '<p>old</p>'], ['/unrelated', '<p>unrelated</p>']]) {
      const url = 'https://example.com' + pathname;
      await cache.write({requestedUrl: url, url, body: Buffer.from(html), contentType: 'text/html', status: 200});
    }
    const result = await preparePageUpdate({previousCheckpoint, checkpointDirectory,
      config: {sourceUrl: 'https://example.com/', destinationUrl: 'https://static.example/'}, urls: ['/post']});
    assert.equal(result.reused, 1);
    assert.ok(result.invalidated.includes('https://example.com/category'));
    assert.equal(await new ResourceCache(checkpointDirectory).read('https://example.com/post'), null);
    assert.ok(await new ResourceCache(checkpointDirectory).read('https://example.com/unrelated'));
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});
