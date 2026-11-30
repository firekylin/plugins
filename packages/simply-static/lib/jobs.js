'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {randomUUID, createHash} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');

async function atomicJson(file, value) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  await fs.writeFile(temporary, JSON.stringify(value, null, 2), {mode: 0o600});
  await fs.rename(temporary, file);
}

class JobStore {
  constructor(root) {
    this.root = path.resolve(root);
  }

  location(id) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid export job ID');
    return path.join(this.root, id);
  }

  async create(config, seeds = []) {
    await fs.mkdir(this.root, {recursive: true, mode: 0o700});
    const id = randomUUID();
    const directory = this.location(id);
    await fs.mkdir(directory, {mode: 0o700});
    const job = {id, status: 'queued', createdAt: new Date().toISOString(), config, seeds};
    await atomicJson(path.join(directory, 'job.json'), job);
    return job;
  }

  async enqueue(config, seeds = []) {
    await fs.mkdir(this.root, {recursive: true, mode: 0o700});
    const signature = createHash('sha256').update(JSON.stringify({config, seeds})).digest('hex');
    const lockPath = path.join(this.root, '.enqueue-lock');
    let lock;
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        lock = await fs.open(lockPath, 'wx', 0o600);
        break;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        await delay(20);
      }
    }
    if (!lock) throw new Error('Export queue is busy; retry shortly');
    try {
      const queued = (await this.list()).find(job => job.status === 'queued' && job.signature === signature);
      if (queued) {
        try {
          await fs.access(path.join(this.location(queued.id), 'cancel'));
        } catch (error) {
          if (error.code === 'ENOENT') return queued;
          throw error;
        }
      }
      const job = await this.create(config, seeds);
      job.signature = signature;
      await atomicJson(path.join(this.location(job.id), 'job.json'), job);
      return job;
    } finally {
      await lock.close();
      await fs.unlink(lockPath);
    }
  }

  async read(id) {
    return JSON.parse(await fs.readFile(path.join(this.location(id), 'job.json'), 'utf8'));
  }

  async list() {
    await fs.mkdir(this.root, {recursive: true, mode: 0o700});
    const entries = await fs.readdir(this.root, {withFileTypes: true});
    const jobs = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^[a-f0-9-]{36}$/.test(entry.name)) continue;
      try {
        jobs.push(await this.read(entry.name));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    return jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async recover(id, {hostname = os.hostname(), isAlive = pid => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      if (error.code === 'ESRCH') return false;
      return true;
    }
  }} = {}) {
    const directory = this.location(id);
    const recoveryPath = path.join(directory, 'recovery-lock');
    const recovery = await fs.open(recoveryPath, 'wx', 0o600);
    try {
      const job = await this.read(id);
      if (!['running', 'queued'].includes(job.status)) throw new Error('Only interrupted running or queued jobs can be recovered');
      let workerOwner;
      const workerPath = path.join(this.root, '.worker-lock');
      try {
        workerOwner = JSON.parse(await fs.readFile(workerPath, 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (workerOwner && (workerOwner.id !== id || workerOwner.hostname !== hostname ||
          !Number.isSafeInteger(workerOwner.pid) || workerOwner.pid <= 0 || isAlive(workerOwner.pid))) {
        throw new Error('Another worker owns this queue or is still active');
      }
      let owner;
      try {
        owner = JSON.parse(await fs.readFile(path.join(directory, 'lock'), 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (owner) {
        if (owner.hostname !== hostname) throw new Error('Recover this job on its original worker host');
        if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0 || isAlive(owner.pid)) {
          throw new Error('Export worker is still active or its ownership cannot be verified');
        }
      }
      // A deployment may already have reached its provider. Never automatically
      // republish such a task without checking the remote deployment first.
      if (job.progress?.provider || job.phase === 'deploying') {
        throw new Error('Check the interrupted remote publication before retrying');
      }
      job.status = 'queued';
      job.recoveredAt = new Date().toISOString();
      job.recoveries = (job.recoveries || 0) + 1;
      delete job.error;
      await atomicJson(path.join(directory, 'job.json'), job);
      await fs.rm(path.join(directory, 'lock'), {force: true});
      if (workerOwner) await fs.unlink(workerPath);
      return job;
    } finally {
      await recovery.close();
      await fs.unlink(recoveryPath);
    }
  }

  async cancel(id) {
    await this.read(id);
    await fs.writeFile(path.join(this.location(id), 'cancel'), '', {mode: 0o600});
  }

  async run(id, execute) {
    const workerPath = path.join(this.root, '.worker-lock');
    let worker;
    try {
      worker = await fs.open(workerPath, 'wx', 0o600);
    } catch (error) {
      if (error.code === 'EEXIST') return null;
      throw error;
    }
    try {
      await worker.writeFile(JSON.stringify({id, pid: process.pid, hostname: os.hostname()}));
      return await this.runExclusive(id, execute);
    } finally {
      await worker.close();
      await fs.unlink(workerPath);
    }
  }

  async runExclusive(id, execute) {
    const directory = this.location(id);
    let lock;
    try {
      lock = await fs.open(path.join(directory, 'lock'), 'wx', 0o600);
    } catch (error) {
      if (error.code === 'EEXIST') return null;
      throw error;
    }
    const controller = new AbortController();
    let timer;
    try {
      await lock.writeFile(JSON.stringify({pid: process.pid, hostname: os.hostname(), startedAt: new Date().toISOString()}));
      const job = await this.read(id);
      if (job.status !== 'queued') return null;
      const checkCancellation = async() => {
        try {
          await fs.access(path.join(directory, 'cancel'));
          controller.abort(new Error('Export cancelled'));
        } catch (error) {
          if (error.code !== 'ENOENT') controller.abort(error);
        }
      };
      await checkCancellation();
      timer = setInterval(() => void checkCancellation(), 250);
      timer.unref();
      const update = async changes => {
        Object.assign(job, changes, {updatedAt: new Date().toISOString()});
        await atomicJson(path.join(directory, 'job.json'), job);
      };
      await update({status: 'running'});
      try {
        controller.signal.throwIfAborted();
        const result = await execute(job, {
          directory: path.join(directory, 'output'), signal: controller.signal,
          onProgress: progress => update({progress}),
          onPhase: phase => update({phase}),
          onLog: async entry => {
            const record = {...entry, timestamp: new Date().toISOString()};
            await fs.appendFile(path.join(directory, 'requests.jsonl'), JSON.stringify(record) + '\n', {mode: 0o600});
          }
        });
        await update({status: 'completed', result});
      } catch (error) {
        await update({status: controller.signal.aborted ? 'cancelled' : 'failed', error: error.message});
      }
      return job;
    } finally {
      clearInterval(timer);
      await lock.close();
      await fs.unlink(path.join(directory, 'lock'));
    }
  }
}

module.exports = {JobStore, atomicJson};
