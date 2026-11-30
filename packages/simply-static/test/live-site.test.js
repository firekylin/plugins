'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {setTimeout: delay} = require('node:timers/promises');
const net = require('node:net');
const {createSite, seedVisibility} = require('./fixtures/create-site');
const {exportSite} = require('../lib/exporter');
const core = process.env.FIREKYLIN_CORE_PATH;

test('exports a real SQLite-backed Firekylin site with its default theme', {
  skip: !core || !process.env.STATIC_LIVE_TEST, timeout: 60000
}, async() => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'static-live-test-'));
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  let child;
  try {
    const site = path.join(root, 'site');
    await createSite(core, site, port);
    await seedVisibility(core, site);
    const runner = path.join(root, 'server.cjs');
    await fs.writeFile(runner, "'use strict';\n" +
      `process.chdir(${JSON.stringify(site)});\n` +
      `process.env.FIREKYLIN_PROJECT_PATH = ${JSON.stringify(site)};\n` +
      `require(${JSON.stringify(path.join(core, 'lib/start'))})().catch(error => {\n` +
      '  console.error(error.message);\n  process.exit(1);\n});\n');
    child = spawn(process.execPath, [runner], {detached: true, stdio: ['ignore', 'pipe', 'pipe']});
    let serverLog = '';
    child.stdout.on('data', chunk => { serverLog += chunk; });
    child.stderr.on('data', chunk => { serverLog += chunk; });
    const sourceUrl = `http://127.0.0.1:${port}/`;
    let ready = false;
    for (let attempt = 0; attempt < 300; attempt++) {
      if (child.exitCode !== null) throw new Error('Fixture server exited before readiness');
      try {
        const response = await fetch(sourceUrl, {signal: AbortSignal.timeout(1000)});
        await response.body?.cancel();
        if (response.ok) {
          ready = true;
          break;
        }
      } catch {}
      await delay(100);
    }
    assert.ok(ready, 'Fixture server should become ready: ' + serverLog.slice(-5000));
    const directory = path.join(root, 'export');
    const manifest = await exportSite({sourceUrl, destinationUrl: 'https://static.example/'}, {
      directory, seeds: ['/sitemap.xml', '/rss.xml']
    });
    assert.ok(manifest.resources.some(item => item.file === 'post/hello-world-via-firekylin.html'));
    assert.ok(manifest.resources.some(item => item.file.endsWith('/res/css/article.css')));
    assert.match(await fs.readFile(path.join(directory, 'index.html'), 'utf8'), /https:\/\/static.example\//);
    assert.ok((await fs.stat(directory + '.zip')).size > 0);
    const textFiles = manifest.resources.filter(item => /\.(html|xml|json)$/.test(item.file));
    const allText = (await Promise.all(textFiles.map(item =>
      fs.readFile(path.join(directory, item.file), 'utf8')))).join('\n') +
      await fs.readFile(path.join(directory, 'static-search.json'), 'utf8');
    assert.match(allText, /PUBLIC_FIXTURE_TEXT/);
    for (const marker of ['PRIVATE_SECRET_MARKER', 'DRAFT_SECRET_MARKER', 'FUTURE_SECRET_MARKER', 'PASSWORD_SECRET_MARKER']) {
      assert.ok(!allText.includes(marker), `Export must not contain ${marker}`);
    }

  } finally {
    if (child?.pid) {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
      await delay(300);
    }
    await fs.rm(root, {recursive: true, force: true});
  }
});
