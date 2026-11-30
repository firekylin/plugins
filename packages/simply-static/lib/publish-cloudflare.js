'use strict';

const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {validateTree} = require('./publish-local');
const execute = promisify(execFile);

async function publishCloudflare(directory, {project, branch, signal, runner = execute,
  environment = process.env}) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(project || '')) throw new Error('Invalid Cloudflare Pages project');
  if (!environment.CLOUDFLARE_API_TOKEN || !environment.CLOUDFLARE_ACCOUNT_ID) {
    throw new Error('CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required');
  }
  if (!branch || branch.startsWith('-') || /[\x00-\x1f]/.test(branch)) {
    throw new Error('An explicit Cloudflare deployment branch is required');
  }
  await validateTree(directory);
  // Run outside the source project so unrelated Wrangler configurations and
  // Pages Functions cannot be picked up during a static-only deployment.
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'static-cloudflare-'));
  try {
    for (const reserved of ['_worker.js', 'functions']) {
      try {
        await fs.access(path.join(directory, reserved));
        throw new Error('Static export contains Cloudflare executable resources');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    await runner('wrangler', ['pages', 'deploy', path.resolve(directory),
      '--project-name', project, '--branch', branch, '--commit-dirty=true'], {
      cwd, signal, timeout: 600000, maxBuffer: 4 * 1024 * 1024,
      env: {...environment, CI: 'true', WRANGLER_SEND_METRICS: 'false'}
    });
    return {type: 'cloudflare', project, branch, state: 'command-completed'};
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Install Wrangler in the worker PATH before publishing');
    throw new Error(`Cloudflare deployment failed (${error.code || error.name})`);
  } finally {
    await fs.rm(cwd, {recursive: true, force: true});
  }
}

module.exports = {publishCloudflare};
