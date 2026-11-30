'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {deploy, validateDeployment} = require('../lib/deploy');

test('dispatches one configured provider without passing configuration secrets', async() => {
  const calls = [];
  const adapters = Object.fromEntries(['publishLocal', 'publishGit', 'publishNetlify', 'publishCloudflare', 'publishS3', 'publishBunny', 'publishSftp'].map(name => [name,
    async(...args) => { calls.push({name, args}); return {type: name}; }
  ]));
  await deploy('/output', {netlifySiteId: 'site'}, {adapters});
  assert.equal(calls[0].name, 'publishNetlify');
  assert.equal(calls[0].args[0], '/output.zip');
  assert.equal(calls[0].args[1].token, undefined);
  await deploy('/output', {gitRepository: 'git@example.com:site.git'}, {adapters});
  assert.equal(calls[1].args[1].branch, 'gh-pages');
  await deploy('/output', {cloudflareProject: 'site', cloudflareBranch: 'main'}, {adapters});
  assert.equal(calls[2].name, 'publishCloudflare');
  assert.equal(calls[2].args[1].branch, 'main');
  await deploy('/output', {s3Destination: 's3://example/site/'}, {adapters});
  assert.equal(calls[3].name, 'publishS3');
  await deploy('/output', {bunnyZone: 'example', bunnyPrefix: 'site'}, {adapters});
  assert.equal(calls[4].name, 'publishBunny');
  await deploy('/output', {sftpHost: 'example.com', sftpPort: '2222'}, {adapters});
  assert.equal(calls[5].name, 'publishSftp');
  assert.equal(calls[5].args[1].port, 2222);
  assert.equal(await deploy('/output', {}, {adapters}), null);
  assert.throws(() => validateDeployment({netlifySiteId: 'site', localDestination: '/public'}), /only one/);
  assert.throws(() => validateDeployment({netlifySiteId: '../site'}), /Invalid/);
});
