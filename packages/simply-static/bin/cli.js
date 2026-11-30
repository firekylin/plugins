#!/usr/bin/env node
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const {JobStore} = require('../lib/jobs');
const {exportSite} = require('../lib/exporter');
const {deploy, validateDeployment} = require('../lib/deploy');
const {preparePageUpdate} = require('../lib/invalidation');

async function main(args = process.argv.slice(2)) {
  const [command, ...rest] = args;
  const options = {};
  for (let index = 0; index < rest.length; index++) {
    const key = rest[index];
    if (!key.startsWith('--')) throw new Error(`Unexpected argument: ${key}`);
    if (key === '--once') options.once = true;
    else {
      const value = rest[++index];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${key}`);
      options[key.slice(2)] = value;
    }
  }
  const store = new JobStore(options.store || path.join(process.cwd(), '.firekylin', 'static-jobs'));
  if (command === 'enqueue' || command === 'export') {
    if (!options.config) throw new Error('--config is required');
    const config = JSON.parse(await fs.readFile(options.config, 'utf8'));
    const job = await store.create(config, config.additionalUrls || []);
    if (command === 'enqueue') {
      process.stdout.write(JSON.stringify({id: job.id, status: job.status}) + '\n');
      return;
    }
    const result = await run(store, job.id);
    process.stdout.write(JSON.stringify(result) + '\n');
    if (!result || result.status !== 'completed') process.exitCode = 1;
    return;
  }
  if (command === 'update-page') {
    if (!options.id || !options.url) throw new Error('--id and --url are required');
    const previous = await store.read(options.id);
    if (previous.status !== 'completed') throw new Error('Page updates require a completed baseline export');
    const config = {...previous.config, pageUpdate: {baseId: previous.id, urls: [options.url]}};
    const job = await store.enqueue(config, previous.seeds);
    process.stdout.write(JSON.stringify({id: job.id, status: job.status}) + '\n');
    return;
  }
  if (command === 'status') {
    process.stdout.write(JSON.stringify(options.id ? await store.read(options.id) : await store.list(), null, 2) + '\n');
    return;
  }
  if (command === 'recover') {
    if (!options.id) throw new Error('--id is required');
    await store.recover(options.id);
    return;
  }
  if (command === 'cancel') {
    if (!options.id) throw new Error('--id is required');
    await store.cancel(options.id);
    return;
  }
  if (command === 'worker') {
    let stopping = false;
    const stop = () => { stopping = true; };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
    try {
      do {
        const jobs = (await store.list()).reverse();
        for (const job of jobs) {
          if (stopping) break;
          if (job.status === 'queued') await run(store, job.id);
        }
        if (!options.once && !stopping) await delay(1000);
      } while (!options.once && !stopping);
    } finally {
      process.removeListener('SIGTERM', stop);
      process.removeListener('SIGINT', stop);
    }
    return;
  }
  throw new Error('Usage: firekylin-static export|enqueue --config FILE [--store DIR]; worker [--once]; status|cancel|recover --id ID; update-page --id BASELINE --url URL');
}

async function run(store, id) {
  return store.run(id, async(job, context) => {
    validateDeployment(job.config);
    if (job.config.pageUpdate) {
      const {baseId, urls} = job.config.pageUpdate;
      const baseline = await store.read(baseId);
      if (baseline.status !== 'completed') throw new Error('Page update baseline is not complete');
      const stripUpdate = value => {
        const copy = {...value};
        delete copy.pageUpdate;
        return JSON.stringify(copy);
      };
      if (stripUpdate(baseline.config) !== stripUpdate(job.config)) {
        throw new Error('Page update settings differ from baseline; run a full export');
      }
      await preparePageUpdate({
        previousCheckpoint: path.join(store.location(baseId), 'checkpoint'),
        checkpointDirectory: path.join(store.location(job.id), 'checkpoint'),
        config: job.config, urls
      });
    }
    await fs.rm(context.directory, {recursive: true, force: true});
    const manifest = await exportSite(job.config, {
      ...context, seeds: [...job.seeds, ...(job.config.pageUpdate?.urls || [])],
      checkpointDirectory: path.join(store.location(job.id), 'checkpoint'),
      cacheDirectory: job.config.incremental ? path.join(store.root, '.resource-cache') : undefined
    });
    await context.onPhase('deploying');
    const deployment = await deploy(context.directory, job.config, {
      signal: context.signal, onProgress: context.onProgress
    });
    return {resources: manifest.resources.length, directory: context.directory,
      archive: context.directory + '.zip', deployment};
  });
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  });
}

module.exports = {main, run};
