'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

async function validateTree(directory) {
  for (const entry of await fs.readdir(directory, {withFileTypes: true})) {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) {
      throw new Error('Export artifacts must contain only regular files and directories');
    }
    if (entry.isDirectory()) await validateTree(file);
  }
}

async function publishLocal(source, destination, {copy = fs.cp} = {}) {
  const input = await fs.realpath(source);
  let target = path.resolve(destination);
  if (target === path.parse(target).root) throw new Error('Cannot publish to filesystem root');
  if (target === input || target.startsWith(input + path.sep)) {
    throw new Error('Publish destination cannot be inside export artifacts');
  }
  await validateTree(input);
  await fs.mkdir(path.dirname(target), {recursive: true});
  const parent = await fs.realpath(path.dirname(target));
  target = path.join(parent, path.basename(target));
  if (target === input || target.startsWith(input + path.sep)) {
    throw new Error('Publish destination cannot be inside export artifacts');
  }
  const releases = path.join(parent, '.' + path.basename(target) + '-releases');
  await fs.mkdir(releases, {recursive: true});
  const lockPath = path.join(releases, '.publish-lock');
  const lock = await fs.open(lockPath, 'wx', 0o600);
  const id = randomUUID();
  const release = path.join(releases, id);
  const pointer = path.join(parent, '.' + path.basename(target) + '-' + id);
  try {
    let previous;
    try {
      const stat = await fs.lstat(target);
      if (!stat.isSymbolicLink()) {
        throw new Error('Publish destination must be absent or a managed release symlink');
      }
      previous = path.resolve(parent, await fs.readlink(target));
      if (path.dirname(previous) !== releases) throw new Error('Destination is not a managed release');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await copy(input, release, {recursive: true, errorOnExist: true, force: false});
    await validateTree(release);
    await fs.symlink(path.relative(parent, release), pointer, 'dir');
    await fs.rename(pointer, target);
    return {type: 'local', destination: target, release, previous: previous || null};
  } catch (error) {
    await fs.rm(pointer, {force: true});
    await fs.rm(release, {recursive: true, force: true});
    throw error;
  } finally {
    await lock.close();
    await fs.unlink(lockPath);
  }
}

module.exports = {publishLocal, validateTree};
