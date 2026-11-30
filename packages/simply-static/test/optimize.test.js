'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {optimize} = require('../lib/optimize');

test('optional optimization preserves HTML whitespace and script behavior', async() => {
  const html = Buffer.from('<pre>  a\n b</pre><!-- internal note -->');
  assert.equal(await optimize(html, 'text/html'), html);
  const optimized = await optimize(html, 'text/html', true);
  assert.match(optimized.toString(), /<pre>  a\n b<\/pre>/);
  assert.ok(!optimized.toString().includes('internal note'));
  const script = Buffer.from('function add(a, b) {\n  return a + b;\n}\nglobalThis.answer = add(2, 3);');
  const result = await optimize(script, 'application/javascript', true);
  const context = {};
  vm.runInNewContext(result.toString(), context);
  assert.equal(context.answer, 5);
  assert.ok(result.length < script.length);
});

test('CSS optimization retains relative resource paths and binary assets remain unchanged', async() => {
  const result = await optimize(Buffer.from('body {\n  background: url(../image.png);\n  color: red;\n}'), 'text/css', true);
  assert.match(result.toString(), /\.\.\/image.png/);
  const png = Buffer.from([0, 255, 3]);
  assert.equal(await optimize(png, 'image/png', true), png);
});
