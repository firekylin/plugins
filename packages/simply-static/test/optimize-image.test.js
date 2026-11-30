'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {optimizeImage} = require('../lib/optimize-image');
let sharp;
try {
  sharp = require('sharp');
} catch {
  sharp = null;
}

test('image optimization keeps format, dimensions and PNG pixels while reducing size', {skip: !sharp}, async() => {
  const source = await sharp({create: {width: 64, height: 64, channels: 4, background: '#f04c7a'}})
    .png({compressionLevel: 0}).toBuffer();
  const output = await optimizeImage(source, 'image/png', true);
  assert.ok(output.length < source.length);
  const metadata = await sharp(output).metadata();
  assert.equal(metadata.width, 64);
  assert.equal(metadata.height, 64);
  assert.equal(metadata.format, 'png');
  assert.deepEqual(await sharp(output).raw().toBuffer(), await sharp(source).raw().toBuffer());
  assert.equal(await optimizeImage(source, 'image/png', false), source);
  assert.equal(await optimizeImage(source, 'image/gif', true), source);
});
