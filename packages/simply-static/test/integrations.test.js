'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const cheerio = require('cheerio');
const {integrateHtml} = require('../lib/integrations');

test('maps external forms, removes old CSRF input and converts search query names', () => {
  const result = integrateHtml('<form id="contact" onsubmit="old()"><input name="csrfToken" value="secret">' +
    '<input name="email"></form><form id="search"><input name="keyword"></form>' +
    '<form action="/dynamic"></form>', {
    pageUrl: 'https://source.example/', searchUrl: '../static-search.html',
    forms: [{selector: '#contact', endpoint: 'https://forms.example/submit'}], searchSelectors: ['#search']
  });
  const $ = cheerio.load(result.html);
  assert.equal($('#contact').attr('action'), 'https://forms.example/submit');
  assert.equal($('#contact').attr('method'), 'post');
  assert.equal($('#contact').attr('onsubmit'), undefined);
  assert.equal($('input[name="csrfToken"]').length, 0);
  assert.equal($('#search').attr('action'), '../static-search.html');
  assert.equal($('#search input').attr('name'), 'q');
  assert.equal(result.warnings.length, 1);
  assert.equal(result.warnings[0].action, '/dynamic');
});

test('rejects insecure form endpoints and invalid selector targets', () => {
  assert.throws(() => integrateHtml('<form></form>', {
    forms: [{selector: 'form', endpoint: 'http://forms.example/'}]
  }), /HTTPS/);
  assert.throws(() => integrateHtml('<div></div>', {
    forms: [{selector: 'div', endpoint: 'https://forms.example/'}]
  }), /identify forms/);
});

test('external comments keep original page identity across static subdirectory moves', () => {
  const result = integrateHtml('<div class="fk-comment-container" data-comment-config="{}"></div><script>oldInitializer()</script>', {
    pageUrl: 'https://source.example/post.html', commentServerUrl: 'https://comments.example/',
    commentScriptUrl: '../static-comments.js'
  });
  const $ = cheerio.load(result.html);
  const config = JSON.parse($('.fk-comment-container').attr('data-comment-config'));
  assert.equal(config.serverURL, 'https://comments.example');
  assert.equal(config.path, '/post.html');
  assert.equal($('script').attr('src'), '../static-comments.js');
  assert.ok(!result.html.includes('oldInitializer'));
});
