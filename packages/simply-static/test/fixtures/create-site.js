'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

async function createSite(core, target, port) {
  const {scaffold, projectConfig} = require(path.join(core, 'lib/cli'));
  const {initialize} = require(path.join(core, 'lib/installer'));
  const options = {dbType: 'sqlite', dbPath: 'data/firekylin.sqlite', dbPrefix: 'fk_',
    skipInstall: true, siteTitle: 'Static export fixture', siteUrl: `http://127.0.0.1:${port}`};
  scaffold(target, options);
  const config = projectConfig(options);
  config.server = {host: '127.0.0.1', port, proxy: false};
  await fs.writeFile(path.join(target, 'firekylin.config.js'),
    "'use strict';\nmodule.exports = " + JSON.stringify(config, null, 2) + ';\n');
  await initialize(target, config, {title: options.siteTitle, siteUrl: options.siteUrl,
    username: 'fixture-admin', password: 'local-test-only-password', email: 'fixture@example.invalid'});
  return {target, config};
}

module.exports = {createSite};

async function seedVisibility(core, target) {
  const {createRequire} = require('node:module');
  const coreRequire = createRequire(path.join(core, 'package.json'));
  const adapterRequire = createRequire(coreRequire.resolve('think-model-sqlite'));
  const Database = adapterRequire('better-sqlite3');
  const worker = await fs.readFile(path.join(core, 'src/bootstrap/worker.js'), 'utf8');
  const constants = Object.fromEntries([...worker.matchAll(/\b(POST_[A-Z_]+):\s*(\d+)/g)]
    .map(match => [match[1], Number(match[2])]));
  const db = new Database(path.join(target, 'data/firekylin.sqlite'));
  try {
    const insert = db.prepare('INSERT INTO fk_post (user_id,type,status,title,pathname,summary,markdown_content,content,allow_comment,create_time,update_time,is_public,comment_num,options) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    const rows = [
      {slug: 'public-fixture', secret: 'PUBLIC_FIXTURE_TEXT'},
      {slug: 'private-fixture', secret: 'PRIVATE_SECRET_MARKER', private: true},
      {slug: 'draft-fixture', secret: 'DRAFT_SECRET_MARKER', draft: true},
      {slug: 'future-fixture', secret: 'FUTURE_SECRET_MARKER', future: true},
      {slug: 'protected-fixture', secret: 'PASSWORD_SECRET_MARKER', protected: true}
    ];
    for (const row of rows) {
      insert.run(1, constants.POST_ARTICLE, row.draft ? constants.POST_DRAFT : constants.POST_PUBLISH,
        row.slug, row.slug, row.secret, row.secret, `<p>${row.secret}</p>`, 0,
        row.future ? '2099-01-01 00:00:00' : '2020-01-01 00:00:00', '2020-01-01 00:00:00',
        row.private ? 0 : constants.POST_PUBLIC, 0,
        row.protected ? JSON.stringify({postPasswordHash: 'fixture-protected-hash'}) : '{}');
    }
  } finally {
    db.close();
  }
}

module.exports.seedVisibility = seedVisibility;
