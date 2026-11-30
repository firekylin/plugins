'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

async function additionalFiles(entries = [], {baseDirectory = process.cwd(), maxBytes = 64 * 1024 * 1024} = {}) {
  const output = new Map();
  let size = 0;
  async function collect(source, target) {
    const stat = await fs.lstat(source);
    if (stat.isSymbolicLink()) throw new Error('Additional files cannot be symlinks');
    if (stat.isDirectory()) {
      for (const child of await fs.readdir(source)) {
        await collect(path.join(source, child), path.posix.join(target, child));
      }
      return;
    }
    if (!stat.isFile()) throw new Error('Additional files must be regular files');
    if (target.split('/').some(part => part.startsWith('.'))) {
      throw new Error('Hidden files cannot be added to a public export');
    }
    if (output.has(target)) throw new Error(`Duplicate additional file: ${target}`);
    size += stat.size;
    if (size > maxBytes) throw new Error('Additional files exceed size limit');
    output.set(target, await fs.readFile(source));
  }
  for (const entry of entries) {
    if (!entry || typeof entry.source !== 'string' || typeof entry.target !== 'string' ||
        !entry.target || entry.target.startsWith('/') || /[\\\x00-\x1f]/.test(entry.target) ||
        entry.target.split('/').some(part => !part || part === '..' || part === '.')) {
      throw new Error('Invalid additional file mapping');
    }
    await collect(path.resolve(baseDirectory, entry.source), entry.target);
  }
  return output;
}

module.exports = {additionalFiles};
