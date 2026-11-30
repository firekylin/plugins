'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {JSDOM} = require('jsdom');

async function fixture(fetcher) {
  const html = await fs.readFile(path.join(__dirname, '../assets/search.html'), 'utf8');
  const script = await fs.readFile(path.join(__dirname, '../assets/search.js'), 'utf8');
  const dom = new JSDOM(html, {
    url: 'https://static.example/blog/static-search.html?q=' + encodeURIComponent('中文'),
    runScripts: 'outside-only'
  });
  dom.window.fetch = fetcher;
  await dom.window.eval(script);
  return dom;
}

test('search UI supports Chinese, prioritizes titles and renders results as text', async() => {
  const dom = await fixture(async url => {
    assert.equal(String(url), 'https://static.example/blog/static-search.json');
    return {ok: true, json: async() => [
      {title: 'Other', text: '中文正文', url: 'other/index.html'},
      {title: '中文 <img src=x onerror=alert(1)>', text: '正文', url: 'post/index.html'},
      {title: 'Unrelated', text: 'Nothing', url: 'unrelated.html'}
    ]};
  });
  try {
    const document = dom.window.document;
    assert.match(document.querySelector('[data-search-status]').textContent, /2/);
    const links = [...document.querySelectorAll('[data-search-results] a')];
    assert.equal(links.length, 2);
    assert.match(links[0].textContent, /^中文/);
    assert.equal(links[0].href, 'https://static.example/blog/post/index.html');
    assert.equal(document.querySelectorAll('[data-search-results] img').length, 0);
    const input = document.querySelector('input');
    input.value = 'missing';
    input.dispatchEvent(new dom.window.Event('input'));
    assert.equal(document.querySelectorAll('[data-search-results] a').length, 0);
    assert.match(document.querySelector('[data-search-status]').textContent, /0/);
  } finally {
    dom.window.close();
  }
});

test('search UI shows an actionable error when index download fails', async() => {
  const dom = await fixture(async() => ({ok: false}));
  try {
    assert.match(dom.window.document.querySelector('[data-search-status]').textContent, /加载失败/);
  } finally {
    dom.window.close();
  }
});
