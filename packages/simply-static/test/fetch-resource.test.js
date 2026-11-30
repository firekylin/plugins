'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {UrlPolicy} = require('../lib/urls');
const {fetchResource} = require('../lib/fetch-resource');
const policy = new UrlPolicy({sourceUrl: 'https://source.example/', destinationUrl: 'https://static.example/'});

function download(fetcher, options = {}) {
  return fetchResource('https://source.example/', {policy, fetcher, retryDelay: 0, ...options});
}

test('follows allowed redirects anonymously and returns final URL', async() => {
  let calls = 0;
  const result = await download(async(url, options) => {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers.cookie, undefined);
    assert.equal(options.redirect, 'manual');
    calls++;
    return calls === 1 ? new Response(null, {status: 302, headers: {location: '/article'}}) :
      new Response('article', {headers: {'content-type': 'text/html'}});
  });
  assert.equal(result.url, 'https://source.example/article');
  assert.equal(result.body.toString(), 'article');
  assert.equal(calls, 2);
});

test('does not follow redirects to admin or unapproved origins', async() => {
  for (const location of ['/admin', 'https://other.example/']) {
    let calls = 0;
    await assert.rejects(download(async() => {
      calls++;
      return new Response(null, {status: 302, headers: {location}});
    }), /allowed scope/);
    assert.equal(calls, 1);
  }
});

test('retries temporary failures but not missing or private content', async() => {
  let calls = 0;
  const result = await download(async() => ++calls === 1 ?
    new Response('busy', {status: 503}) : new Response('ok'));
  assert.equal(calls, 2);
  assert.equal(result.body.toString(), 'ok');
  for (const response of [() => new Response('missing', {status: 404}),
    () => new Response('secret', {headers: {'cache-control': 'private'}})]) {
    calls = 0;
    await assert.rejects(download(async() => {
      calls++;
      return response();
    }));
    assert.equal(calls, 1);
  }
});

test('enforces streamed size limits and honors cancellation before requesting', async() => {
  await assert.rejects(download(async() => new Response('oversized'), {maxBytes: 3}), /size limit/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(download(async() => assert.fail('must not request'), {
    signal: controller.signal
  }), {name: 'AbortError'});
});
