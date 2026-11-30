'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const core = process.env.FIREKYLIN_CORE_PATH;

test('registers with real Firekylin admin API and queues configured exports', {skip: !core}, async() => {
  const AdminRegistry = require(path.join(core, 'src/plugin/admin'));
  const registry = new AdminRegistry();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-plugin-'));
  const previous = process.env.FIREKYLIN_PROJECT_PATH;
  process.env.FIREKYLIN_PROJECT_PATH = root;
  try {
    const routes = [];
    const admin = {};
    for (const method of ['registerPanel', 'registerPage', 'registerForm', 'registerAction']) {
      admin[method] = definition => registry[method](definition, 'simply-static');
    }
    require('../plugin').register({admin, events: {on() {}}, routes: {register: route => routes.push(route)}});
    await registry.loadPage('simply-static', 'exports', {});
    await registry.submitForm('simply-static', 'settings', {
      sourceUrl: 'https://source.example/', destinationUrl: 'https://static.example/',
      relative: true, additionalUrls: '/unlinked', exclude: '/private', assetOrigins: ''
    }, {});
    const queued = await registry.runAction('simply-static', 'generate', {}, {});
    assert.ok(queued.result.id);
    const listing = routes.find(route => route.path === '/jobs');
    assert.equal(listing.auth, 'admin');
    const jobs = await listing.handler();
    assert.equal(jobs[0].status, 'queued');
    assert.equal(jobs[0].config, undefined);
    const cancel = routes.find(route => route.path === '/cancel/:id');
    assert.equal(cancel.auth, 'admin');
    assert.equal(cancel.csrf, true);
    const download = routes.find(route => route.path === '/download/:id');
    assert.equal(download.auth, 'admin');
    let status;
    await download.handler({params: {id: queued.result.id}, ctx: {throw(code) { status = code; }}});
    assert.equal(status, 409);
    await registry.loadPage('simply-static', 'exports', {});
  } finally {
    require('../plugin').deactivate();
    if (previous === undefined) delete process.env.FIREKYLIN_PROJECT_PATH;
    else process.env.FIREKYLIN_PROJECT_PATH = previous;
    await fs.rm(root, {recursive: true, force: true});
  }
});
