'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {integrationSettings} = require('../lib/settings');

test('normalizes admin JSON mappings and line-separated search selectors', () => {
  const result = integrationSettings({forms: '[{"selector":"#contact","endpoint":"https://forms.example/"}]',
    additionalFiles: '[{"source":"public","target":"downloads"}]', searchSelectors: '#search\n\nform.search'});
  assert.equal(result.forms[0].selector, '#contact');
  assert.equal(result.additionalFiles[0].target, 'downloads');
  assert.deepEqual(result.searchSelectors, ['#search', 'form.search']);
  assert.deepEqual(integrationSettings({}), {forms: [], additionalFiles: [], searchSelectors: []});
});

test('rejects malformed or insecure mappings before saving configuration', () => {
  for (const values of [{forms: '{'}, {forms: '{}'}, {forms: '[{}]'},
    {forms: '[{"selector":"form","endpoint":"javascript:alert(1)"}]'},
    {additionalFiles: '[{"source":"x"}]'}]) {
    assert.throws(() => integrationSettings(values));
  }
});
