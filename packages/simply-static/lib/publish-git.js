'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {validateTree} = require('./publish-local');
const execute = promisify(execFile);

async function publishGit(source, {repository, branch = 'gh-pages',
  authorName = 'Firekylin Static', authorEmail = 'static@localhost', signal}) {
  if (typeof repository !== 'string' || !repository || repository.startsWith('-')) {
    throw new Error('Invalid Git repository');
  }
  if (/^https?:\/\//.test(repository)) {
    const url = new URL(repository);
    if (url.username || url.password) throw new Error('Use Git credential helpers instead of credentials in URLs');
  }
  const git = async(args, cwd) => {
    try {
      return await execute('git', args, {
        cwd, signal, timeout: 120000, maxBuffer: 2 * 1024 * 1024,
        env: {...process.env, GIT_TERMINAL_PROMPT: '0'}
      });
    } catch (cause) {
      // Do not expose remote stderr, which can contain credential-bearing URLs.
      throw new Error(`Git ${args[0]} failed (${cause.code || cause.name})`);
    }
  };
  await validateTree(source);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'firekylin-static-git-'));
  try {
    await git(['check-ref-format', '--branch', branch], root);
    await git(['init', '--quiet'], root);
    await git(['remote', 'add', 'origin', repository], root);
    const remote = await git(['ls-remote', '--heads', 'origin', `refs/heads/${branch}`], root);
    if (remote.stdout.trim()) {
      await git(['fetch', '--depth=1', 'origin', `refs/heads/${branch}`], root);
      await git(['checkout', '-B', branch, 'FETCH_HEAD'], root);
    } else {
      await git(['checkout', '--orphan', branch], root);
    }
    for (const entry of await fs.readdir(root)) {
      if (entry !== '.git') await fs.rm(path.join(root, entry), {recursive: true, force: true});
    }
    for (const entry of await fs.readdir(source)) {
      if (entry === '.git') throw new Error('Export contains reserved Git metadata');
      await fs.cp(path.join(source, entry), path.join(root, entry), {recursive: true});
    }
    await fs.writeFile(path.join(root, '.nojekyll'), '');
    await git(['add', '--all'], root);
    const status = await git(['status', '--porcelain'], root);
    if (!status.stdout.trim()) return {type: 'git', branch, changed: false};
    await git(['-c', `user.name=${authorName}`, '-c', `user.email=${authorEmail}`,
      'commit', '--quiet', '-m', 'chore: publish static website'], root);
    await git(['push', 'origin', `HEAD:refs/heads/${branch}`], root);
    const commit = await git(['rev-parse', 'HEAD'], root);
    return {type: 'git', branch, changed: true, commit: commit.stdout.trim()};
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
}

module.exports = {publishGit};
