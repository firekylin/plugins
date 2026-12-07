'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const test = require('node:test');
const plugin = require('../plugin');
const {createMediaClient, downloadFeishuResource, MAX_BYTES} = require('../lib/media');
const {renderSayPage} = require('../lib/render');
const {normalize, SayService} = require('../lib/say-service');

const video = readFileSync(join(__dirname, 'fixtures/video.mp4'));

test('accepts real MP4 bytes, rejects truncated or mismarked media and enforces size', async() => {
  const uploads = [];
  const client = createMediaClient({upload: async input => {
    uploads.push(input);
    return {url: '/uploads/clip.mp4'};
  }});
  const attrs = {filename: 'clip.any', mime: 'application/octet-stream', expectedMime: 'video/mp4', userId: 7};
  assert.equal(await client.uploadBuffer(video, attrs), '/uploads/clip.mp4');
  assert.equal(uploads[0].filename, 'clip.mp4');
  assert.equal(uploads[0].mime, 'video/mp4');
  for (const value of [video.subarray(0, 14), video.subarray(0, -1), Buffer.from('89504e470d0a1a0a', 'hex')]) {
    await assert.rejects(client.uploadBuffer(value, attrs), {code: 'MEDIA_TYPE_MISMATCH'});
  }
  const audioOnlyTrack = Buffer.from(video);
  audioOnlyTrack.write('soun', audioOnlyTrack.indexOf('hdlr') + 12);
  await assert.rejects(client.uploadBuffer(audioOnlyTrack, attrs), {code: 'MEDIA_TYPE_MISMATCH'});
  await assert.rejects(client.uploadBuffer(Buffer.alloc(MAX_BYTES + 1), attrs), {code: 'MEDIA_SIZE_INVALID'});
  assert.equal(uploads.length, 1);
});

test('cancels an oversized Feishu download without buffering an entire unknown-length stream', async() => {
  let canceled = false;
  let chunks = 0;
  const bytes = new Uint8Array(1024 * 1024);
  const stream = new ReadableStream({
    pull(controller) {
      chunks++;
      controller.enqueue(bytes);
      if (chunks === 80) controller.close();
    },
    cancel() { canceled = true }
  }, {highWaterMark: 0});
  await assert.rejects(downloadFeishuResource('om_limited', 'file_large', 'file',
    {feishuAppId: 'size-test', feishuAppSecret: 'test'}, async url =>
      new URL(url).pathname.includes('/auth/') ? Response.json({tenant_access_token: 'test', expire: 7200})
        : new Response(stream, {headers: {'content-type': 'video/mp4'}})), {code: 'MEDIA_SIZE_INVALID'});
  assert.equal(canceled, true);
  assert.equal(chunks, 21);
});

test('normalizes site-relative and absolute video URLs, and plays them on built-in list and detail', () => {
  for (const src of ['/uploads/a.mp4', 'https://storage.test/a.mp4?p=1&q=2']) {
    const item = {...normalize({kind: 'video', text: 'caption <b>', mediaUrl: src}), id: 1};
    for (const view of ['list', 'detail']) {
      const html = renderSayPage({items: [item], page: 1, pageSize: 1, total: 1}, {view});
      assert.match(html, /<video class="say-video" controls playsinline preload="none"/);
      assert.ok(html.includes(`src="${src.replace('&', '&amp;')}"`));
      assert.match(html, /caption &lt;b&gt;/);
      assert.doesNotMatch(html, /<video[^>]*autoplay/);
    }
  }
  for (const mediaUrl of ['', '//untrusted.test/v.mp4', '/\\untrusted.test/v.mp4', 'javascript:bad()', 'https://user:pass@storage.test/v.mp4']) {
    assert.throws(() => normalize({kind: 'video', mediaUrl}), {status: 400});
  }
});

test('external publishing API uploads MP4 and preserves legacy text publishing', async t => {
  const routes = [];
  const stored = [];
  const uploads = [];
  const noop = () => {};
  t.mock.method(SayService.prototype, 'settings', async() => ({enabled: true, apiKey: 'key', authorId: 7}));
  t.mock.method(SayService.prototype, 'create', async(body, authorId) => {
    const item = {id: 1, ...normalize(body)};
    stored.push({item, authorId});
    return item;
  });
  plugin.register({
    media: {upload: async input => { uploads.push(input); return {url: '/uploads/clip.mp4'} }},
    logger: {info: noop, error: noop}, widgets: {Widget: class {}, register: noop}, events: {on: noop},
    routes: {register: route => routes.push(route)}, templates: {registerFunction: noop},
    admin: {registerPanel: noop, registerPage: noop, registerForm: noop, registerAction: noop}
  });
  const route = routes.find(route => route.path === '/publish' && route.method === 'POST');
  const ctx = {set: noop, get: () => 'key'};
  const result = await route.handler({ctx, body: {kind: 'video', text: 'sample', mediaBase64: video.toString('base64')}});
  assert.equal(result.success, true);
  assert.equal(uploads[0].ownerId, 7);
  assert.equal(uploads[0].mime, 'video/mp4');
  assert.equal(stored[0].item.mediaUrl, '/uploads/clip.mp4');
  const wrong = await route.handler({ctx, body: {kind: 'video', mediaBase64: 'data:image/png;base64,iVBORw0KGgo='}});
  assert.equal(ctx.status, 400);
  assert.equal(wrong.success, false);
  assert.equal(uploads.length, 1);
  assert.equal(stored.length, 1);
  const legacy = await route.handler({ctx, body: {text: 'existing text client'}});
  assert.equal(legacy.kind, 'text');
});
