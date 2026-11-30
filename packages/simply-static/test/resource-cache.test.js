'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {exportSite} = require('../lib/exporter');

test('incremental crawl revalidates and reuses responses while discovering new links', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-cache-'));
  let round = 1;
  const requests = [];
  const fetcher = async(url, options) => {
    const pathname = new URL(url).pathname;
    requests.push({round, pathname, etag: options.headers['if-none-match']});
    if (round === 2 && pathname === '/old') return new Response(null, {status: 304});
    const html = pathname === '/' ? '<a href="/old">Old</a>' +
      (round === 2 ? '<a href="/new">New</a>' : '') : `<main>${pathname}</main>`;
    return new Response(html, {headers: {'content-type': 'text/html', etag: `"${pathname}-${round}"`}});
  };
  try {
    const config = {sourceUrl: 'https://example.com/', destinationUrl: 'https://static.example/'};
    const common = {fetcher, cacheDirectory: path.join(root, 'cache')};
    await exportSite(config, {...common, directory: path.join(root, 'first')});
    round = 2;
    await exportSite(config, {...common, directory: path.join(root, 'second')});
    assert.ok(requests.some(item => item.round === 2 && item.pathname === '/old' && item.etag === '"/old-1"'));
    assert.match(await fs.readFile(path.join(root, 'second/old/index.html'), 'utf8'), /old/);
    assert.match(await fs.readFile(path.join(root, 'second/new/index.html'), 'utf8'), /new/);
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});
