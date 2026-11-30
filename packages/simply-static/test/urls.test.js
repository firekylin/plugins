'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {UrlPolicy, safeSegments} = require('../lib/urls');

const config = {sourceUrl: 'https://source.example/blog/', destinationUrl: 'https://public.example/site/'};

test('maps public pages and query variants without merging their output', () => {
  const policy = new UrlPolicy(config);
  assert.equal(policy.file(policy.resolve('/blog/article'), true), 'article/index.html');
  assert.equal(policy.file(policy.resolve('/blog/page.html'), true), 'page.html');
  assert.notEqual(policy.file(policy.resolve('/blog/?page=2'), true), 'index.html');
  assert.notEqual(policy.file(policy.resolve('/blog/?page=2'), true),
    policy.file(policy.resolve('/blog/?page=3'), true));
  assert.equal(policy.link('article/index.html', 'index.html', '#heading'),
    'https://public.example/site/article/index.html#heading');
});

test('excludes control routes, authenticated URLs and other origins', () => {
  const policy = new UrlPolicy({...config, exclude: ['/blog/hidden']});
  for (const value of ['/blog/admin', '/blog/api/private', '/blog/mcp', '/blog/%61dmin/',
    '/blog/?preview=1', '/blog/hidden/page', '/outside', 'https://other.example/']) {
    assert.equal(policy.allowed(policy.resolve(value)), false, value);
  }
  assert.equal(policy.allowed(policy.resolve('/blog/article')), true);
});

test('rejects ambiguous separators and control characters', () => {
  for (const value of ['/a%2fb', '/a%5cb', '/%00', '/%2e%2e']) {
    assert.throws(() => safeSegments(value), /Unsafe/);
  }
  assert.throws(() => new UrlPolicy({...config, sourceUrl: 'https://user:password@example.com'}));
});

test('supports relative links and explicit external asset origins', () => {
  const policy = new UrlPolicy({...config, relative: true, assetOrigins: ['https://cdn.example']});
  const asset = policy.resolve('https://cdn.example/image.png');
  assert.equal(policy.allowed(asset), false);
  assert.equal(policy.allowed(asset, true), true);
  assert.match(policy.file(asset), /^_external\/[a-f0-9]{16}\/image.png$/);
  assert.equal(policy.link('res/main.css', 'posts/example/index.html'), '../../res/main.css');
});

test('Unicode output names round-trip through a static HTTP server URL decoder', () => {
  for (const relative of [false, true]) {
    const policy = new UrlPolicy({...config, relative});
    const filename = policy.file(policy.resolve('/blog/中文.html'), true);
    const link = policy.link(filename, 'index.html');
    const decoded = decodeURIComponent(new URL(link, policy.destination).pathname);
    assert.equal(decoded, '/site/' + filename);
  }
});
