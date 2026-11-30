'use strict';

const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {validateTree} = require('./publish-local');
const execute = promisify(execFile);

async function publishS3(directory, {destination, endpoint, signal, runner = execute}) {
  const match = /^s3:\/\/([a-z0-9][a-z0-9.-]+)\/(.+)$/.exec(destination || '');
  if (!match || match[2].replace(/\/$/, '').split('/').some(part => !part || part === '..' || part === '.') ||
      /[\\\x00-\x20?#]/.test(match[2])) {
    throw new Error('S3 destination must specify a dedicated bucket prefix');
  }
  const args = ['s3', 'sync', path.resolve(directory), destination, '--delete', '--no-follow-symlinks',
    '--only-show-errors', '--no-progress'];
  if (endpoint) {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('S3 endpoint must be HTTPS without credentials or query parameters');
    }
    args.push('--endpoint-url', url.href);
  }
  await validateTree(directory);
  try {
    await runner('aws', args, {
      signal, timeout: 600000, maxBuffer: 4 * 1024 * 1024,
      env: {...process.env, AWS_PAGER: '', AWS_CLI_AUTO_PROMPT: 'off'}
    });
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Install AWS CLI in the worker PATH before publishing');
    throw new Error(`S3 publication failed (${error.code || error.name}); destination may be partially updated`);
  }
  return {type: 's3', destination, state: 'synced', atomic: false};
}

module.exports = {publishS3};
