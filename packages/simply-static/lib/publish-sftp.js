'use strict';

const fs = require('node:fs/promises');
const {randomUUID} = require('node:crypto');
const Client = require('ssh2-sftp-client');
const {validateTree} = require('./publish-local');

async function publishSftp(directory, {host, username, destination, fingerprint, port = 22,
  signal, client = new Client(), environment = process.env}) {
  if (!host || !username || !/^\/[a-z0-9_./-]+$/i.test(destination || '') ||
      destination === '/' || destination.endsWith('/') || destination.split('/').includes('..')) {
    throw new Error('SFTP requires host, username and an absolute dedicated destination');
  }
  if (!/^[a-f0-9]{64}$/i.test(fingerprint || '')) throw new Error('SFTP SHA-256 host fingerprint is required');
  await validateTree(directory);
  signal?.throwIfAborted();
  const id = randomUUID();
  const staging = destination + '.staging-' + id;
  const backup = destination + '.previous-' + id;
  let moved = false;
  const abort = () => { void client.end().catch(() => {}); };
  signal?.addEventListener('abort', abort, {once: true});
  try {
    const privateKey = environment.STATIC_SFTP_KEY_FILE ? await fs.readFile(environment.STATIC_SFTP_KEY_FILE) : undefined;
    await client.connect({host, port, username, privateKey,
      password: environment.STATIC_SFTP_PASSWORD,
      passphrase: environment.STATIC_SFTP_KEY_PASSPHRASE,
      hostHash: 'sha256', hostVerifier: hash => hash.toLowerCase() === fingerprint.toLowerCase(),
      readyTimeout: 20000});
    const existing = await client.exists(destination);
    if (existing && existing !== 'd') throw new Error('SFTP destination must be a directory');
    await client.uploadDir(directory, staging, {useFastput: false});
    signal?.throwIfAborted();
    if (existing) {
      await client.rename(destination, backup);
      moved = true;
    }
    try {
      await client.rename(staging, destination);
    } catch (error) {
      if (moved) {
        try {
          await client.rename(backup, destination);
        } catch {
          throw new Error(`SFTP publication needs recovery from ${backup}`);
        }
      }
      throw error;
    }
    return {type: 'sftp', destination, previous: moved ? backup : null, atomic: false};
  } finally {
    signal?.removeEventListener('abort', abort);
    await client.end();
  }
}

module.exports = {publishSftp};
