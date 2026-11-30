'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {unzipSync} = require('fflate');
const {exportSite} = require('../lib/exporter');

const config = {sourceUrl: 'https://source.example/', destinationUrl: 'https://static.example/'};

test('exports linked pages and recursive resources into usable HTML and ZIP', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-export-'));
  const directory = path.join(root, 'release');
  const fixtures = {
    '/': ['text/html', '<title>Home</title><link rel="stylesheet" href="/main.css"><a href="/post">Post</a>'],
    '/post': ['text/html', '<title>Post</title><main>Article text<img src="/photo.png"></main><a href="/">Home</a>'],
    '/main.css': ['text/css', '@import "extra.css";body{background:url(photo.png)}'],
    '/extra.css': ['text/css', 'body{color:red}'],
    '/photo.png': ['image/png', Buffer.from([1, 2, 3])]
  };
  try {
    const manifest = await exportSite(config, {directory, fetcher: async url => {
      const fixture = fixtures[new URL(url).pathname];
      assert.ok(fixture, String(url));
      return new Response(fixture[1], {headers: {'content-type': fixture[0]}});
    }});
    assert.equal(manifest.resources.length, 5);
    const html = await fs.readFile(path.join(directory, 'index.html'), 'utf8');
    assert.match(html, /https:\/\/static.example\/post\/index.html/);
    const zip = unzipSync(await fs.readFile(directory + '.zip'));
    assert.deepEqual(Buffer.from(zip['photo.png']), Buffer.from([1, 2, 3]));
    assert.ok(zip['post/index.html']);
    assert.ok(zip['static-search.html']);
    assert.ok(zip['static-search.js']);
    assert.ok(zip['static-search.css']);
    const search = JSON.parse(Buffer.from(zip['static-search.json']).toString());
    assert.ok(search.some(item => item.title === 'Post' && item.text.includes('Article text')));
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});

test('merges identical slash aliases but rejects different pages sharing a file', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-alias-'));
  try {
    const fetcher = async url => new Response(new URL(url).pathname === '/' ?
      '<a href="/about">About</a><a href="/about/">Also about</a>' : '<main>About</main>',
    {headers: {'content-type': 'text/html'}});
    const manifest = await exportSite(config, {directory: path.join(root, 'good'), fetcher});
    assert.equal(manifest.resources.filter(item => item.file === 'about/index.html').length, 1);
    await assert.rejects(exportSite(config, {
      directory: path.join(root, 'bad'), fetcher: async url => new URL(url).pathname === '/about/' ?
        new Response('Different', {headers: {'content-type': 'text/html'}}) : fetcher(url)
    }), /collision/);
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});

test('routes built-in search and hot-word links to the static search UI without crawling queries', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-search-links-'));
  try {
    const requests = [];
    await exportSite(config, {directory: root, fetcher: async url => {
      requests.push(String(url));
      return new Response('<a href="/search.html">Search</a>' +
        '<a href="/search.html?keyword=%E4%B8%AD%E6%96%87">中文</a>' +
        '<form action="/search.html"><input name="keyword" type="search"></form>',
      {headers: {'content-type': 'text/html'}});
    }});
    assert.equal(requests.length, 1);
    const html = await fs.readFile(path.join(root, 'index.html'), 'utf8');
    assert.match(html, /static-search.html\?q=%E4%B8%AD%E6%96%87/);
    assert.match(html, /action="https:\/\/static.example\/static-search.html"/);
    assert.match(html, /name="q"/);
  } finally {
    await fs.rm(root, {recursive: true, force: true});
    await fs.rm(root + '.zip', {force: true});
  }
});

test('removes explicitly updated deleted pages but does not suppress unrelated 404s', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-delete-'));
  try {
    const fetcher = async url => new URL(url).pathname === '/' ?
      new Response('<main>Home without deleted article</main>', {headers: {'content-type': 'text/html'}}) :
      new Response('Gone', {status: 404});
    const manifest = await exportSite({...config, pageUpdate: {urls: ['/deleted']}}, {
      directory: path.join(root, 'updated'), seeds: ['/deleted'], fetcher
    });
    assert.deepEqual(manifest.removed, ['https://source.example/deleted']);
    assert.equal(manifest.resources.length, 1);
    const search = await fs.readFile(path.join(root, 'updated/static-search.json'), 'utf8');
    assert.ok(!search.includes('https://static.example/deleted'));
    await assert.rejects(exportSite(config, {directory: path.join(root, 'failed'), seeds: ['/deleted'], fetcher}), /404/);
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});

test('exports explicit error pages and robots sitemap references without indexing errors', async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-errors-'));
  try {
    const routes = {
      '/': ['<a href="/zh/文章.html">中文</a><a href="/en/page/2">Next</a>', 'text/html', 200],
      '/zh/文章.html': ['<main>中文文章</main>', 'text/html', 200],
      '/en/page/2': ['<main>Page two</main>', 'text/html', 200],
      '/missing': ['<main>Not found</main>', 'text/html', 404],
      '/robots.txt': ['User-agent: *\nSitemap: https://source.example/sitemap.xml', 'text/plain', 200],
      '/sitemap.xml': ['<urlset><url><loc>https://source.example/</loc></url></urlset>', 'application/xml', 200]
    };
    await exportSite({...config, errorPageUrl: '/missing'}, {
      directory: root, seeds: ['/robots.txt'], fetcher: async url => {
        const [body, type, status] = routes[decodeURIComponent(new URL(url).pathname)];
        return new Response(body, {status, headers: {'content-type': type}});
      }
    });
    assert.match(await fs.readFile(path.join(root, '404.html'), 'utf8'), /Not found/);
    assert.match(await fs.readFile(path.join(root, 'robots.txt'), 'utf8'), /https:\/\/static.example\/sitemap.xml/);
    assert.match(await fs.readFile(path.join(root, 'zh/文章.html'), 'utf8'), /中文文章/);
    assert.match(await fs.readFile(path.join(root, 'en/page/2/index.html'), 'utf8'), /Page two/);
    assert.ok(!(await fs.readFile(path.join(root, 'static-search.json'), 'utf8')).includes('Not found'));
  } finally {
    await fs.rm(root, {recursive: true, force: true});
    await fs.rm(root + '.zip', {force: true});
  }
});
