'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {atomicJson} = require('./jobs');

class ResourceCache {
  constructor(root) {
    this.root = root;
  }

  file(url) {
    return path.join(this.root, createHash('sha256').update(url).digest('hex') + '.json');
  }

  async read(url) {
    try {
      const record = JSON.parse(await fs.readFile(this.file(url), 'utf8'));
      if (record.requestedUrl !== url || typeof record.body !== 'string') return null;
      const body = Buffer.from(record.body, 'base64');
      if (createHash('sha256').update(body).digest('hex') !== record.hash) return null;
      return {...record, body};
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
      throw error;
    }
  }

  async write(record) {
    await fs.mkdir(this.root, {recursive: true, mode: 0o700});
    await atomicJson(this.file(record.requestedUrl), {
      ...record, body: record.body.toString('base64'),
      hash: createHash('sha256').update(record.body).digest('hex')
    });
  }
}

module.exports = {ResourceCache};
