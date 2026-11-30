'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {validateTree} = require('./publish-local');

async function publishBunny(directory, {zone, prefix, hostname = 'storage.bunnycdn.com',
  token = process.env.BUNNY_STORAGE_PASSWORD, fetcher = fetch, signal}) {
  if (!/^[a-z0-9-]+$/i.test(zone || '') || !token || !prefix ||
      prefix.split('/').some(part => !part || part === '.' || part === '..') || /[\\\x00-\x1f]/.test(prefix)) {
    throw new Error('Bunny storage zone, password and dedicated prefix are required');
  }
  if (!/^(?:[a-z0-9-]+\.)?storage\.bunnycdn\.com$/.test(hostname)) throw new Error('Invalid Bunny storage host');
  await validateTree(directory);
  const encode = value => value.split('/').map(encodeURIComponent).join('/');
  const request = async(file, method, body) => {
    const timeout = AbortSignal.timeout(60000);
    const response = await fetcher(`https://${hostname}/${encode(zone + '/' + prefix + '/' + file)}`, {
      method, body, redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: {AccessKey: token, ...(body ? {'Content-Type': 'application/octet-stream',
        Checksum: createHash('sha256').update(body).digest('hex').toUpperCase()} : {})}
    });
    if (method === 'GET' && response.status === 404) return [];
    if (!response.ok) throw new Error(`Bunny storage HTTP ${response.status}`);
    if (method === 'GET') return response.json();
    await response.body?.cancel();
  };
  const uploaded = new Set();
  async function upload(relative = '') {
    for (const entry of await fs.readdir(path.join(directory, relative), {withFileTypes: true})) {
      const name = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) await upload(name);
      else {
        await request(name, 'PUT', await fs.readFile(path.join(directory, name)));
        uploaded.add(name);
      }
    }
  }
  async function clean(relative = '', depth = 0) {
    if (depth > 50) throw new Error('Bunny directory depth limit exceeded');
    const entries = await request(relative ? relative + '/' : '', 'GET');
    if (!Array.isArray(entries)) throw new Error('Invalid Bunny directory response');
    for (const entry of entries) {
      if (typeof entry.ObjectName !== 'string' || !entry.ObjectName ||
          /[\\/\x00-\x1f]/.test(entry.ObjectName) || ['.', '..'].includes(entry.ObjectName)) {
        throw new Error('Invalid Bunny remote filename');
      }
      const name = path.posix.join(relative, entry.ObjectName);
      if (entry.IsDirectory) await clean(name, depth + 1);
      else if (!uploaded.has(name)) await request(name, 'DELETE');
    }
  }
  await upload();
  await clean();
  return {type: 'bunny', zone, prefix, files: uploaded.size, state: 'synced', atomic: false};
}

module.exports = {publishBunny};
