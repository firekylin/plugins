'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {transformHtml, transformCss} = require('../lib/transform');

test('discovers HTML assets, responsive images, metadata and base-relative pages', () => {
  const seen = [];
  const result = transformHtml('<base href="/nested/"><title>Example</title><main>Hello</main>' +
    '<a href="article">Read</a><img src="a.png" srcset="a.png 1x, b.png 2x">' +
    '<meta property="og:image" content="cover.png"><style>a{background:url(bg.png)}</style>', {
    url: 'https://example.com/',
    rewrite(value, asset, base) {
      seen.push({value, asset, base});
      return '/export/' + value;
    }
  });
  assert.equal(result.title, 'Example');
  assert.equal(result.text, 'Hello');
  assert.ok(!result.html.includes('<base'));
  assert.ok(seen.some(item => item.value === 'article' && !item.asset && item.base === 'https://example.com/nested/'));
  for (const name of ['a.png', 'b.png', 'cover.png', 'bg.png']) {
    assert.ok(seen.some(item => item.value === name && item.asset), name);
  }
  assert.match(result.html, /\/export\/b.png 2x/);
});

test('rewrites CSS imports and font URLs while retaining media conditions', () => {
  const output = transformCss('@import "theme.css" screen; @font-face{src:url(font.woff2)}',
    value => '/assets/' + value);
  assert.match(output, /"\/assets\/theme.css" screen/);
  assert.match(output, /url\("\/assets\/font.woff2"\)/);
});

test('XML rewriting discovers sitemap entries and preserves opaque feed identifiers', () => {
  const {transformXml} = require('../lib/transform');
  const discovered = [];
  const output = transformXml('<root><loc>https://example.com/unlinked</loc>' +
    '<guid isPermaLink="false">https://example.com/id</guid>' +
    '<enclosure url="https://example.com/audio.mp3"/></root>', (url, asset) => {
    discovered.push({url, asset});
    return url.replace('example.com', 'static.example');
  });
  assert.deepEqual(discovered, [
    {url: 'https://example.com/unlinked', asset: false},
    {url: 'https://example.com/audio.mp3', asset: true}
  ]);
  assert.match(output, /https:\/\/static.example\/unlinked/);
  assert.match(output, /https:\/\/example.com\/id/);
});
