'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {zipSync} = require('fflate');
const {UrlPolicy} = require('./urls');
const {fetchResource} = require('./fetch-resource');
const {ResourceCache} = require('./resource-cache');
const {integrateHtml} = require('./integrations');
const {optimize} = require('./optimize');
const {optimizeImage} = require('./optimize-image');
const {additionalFiles} = require('./additional-files');
const {transformHtml, transformCss, transformXml, transformRobots} = require('./transform');

async function exportSite(config, {directory, seeds = [], fetcher = fetch, signal,
  cacheDirectory, checkpointDirectory, onLog = async() => {}, onProgress = async() => {}} = {}) {
  const policy = new UrlPolicy(config);
  const cache = cacheDirectory ? new ResourceCache(cacheDirectory) : null;
  const checkpoint = checkpointDirectory ? new ResourceCache(checkpointDirectory) : null;
  const queue = new Map();
  const records = new Map();
  const removed = new Set();
  const updateTargets = new Set((config.pageUpdate?.urls || []).map(value => policy.resolve(value).href));
  const files = new Map();
  const maxPages = config.maxPages || 10000;
  const maxTotalBytes = config.maxTotalBytes || 512 * 1024 * 1024;
  let totalBytes = 0;
  function discover(value, asset = false, base = policy.source) {
    const url = policy.resolve(value, base);
    if (!policy.allowed(url, asset)) return null;
    if (!queue.has(url.href)) {
      if (queue.size >= maxPages) throw new Error('Export resource count limit exceeded');
      queue.set(url.href, {url, asset});
    }
    return url;
  }
  const errorPage = config.errorPageUrl ? policy.resolve(config.errorPageUrl).href : null;
  if (errorPage) discover(errorPage);
  discover(policy.source.href);
  for (const seed of seeds) discover(seed);
  const references = (base, collect) => (value, asset, relativeBase = base) => {
    if (!value || /^(#|data:|mailto:|tel:|javascript:|blob:)/i.test(value.trim())) return value;
    let resolved;
    try {
      resolved = policy.resolve(value, relativeBase);
    } catch {
      return value;
    }
    if (!policy.allowed(resolved, asset)) return value;
    const relativePath = resolved.pathname.slice(policy.source.pathname.length);
    if (!asset && config.staticSearch !== false && /^search(?:\.html)?\/?$/.test(relativePath)) {
      if (collect) return value;
      const query = resolved.searchParams.get('keyword') || resolved.searchParams.get('q');
      const searchLink = policy.link('static-search.html', records.get(base).file);
      return searchLink + (query ? '?q=' + encodeURIComponent(query) : '');
    }

    if (collect) {
      discover(resolved.href, asset);
      return value;
    }
    const target = records.get(resolved.href);
    if (!target && removed.has(resolved.href)) {
      return new URL(resolved.pathname.slice(policy.source.pathname.length), policy.destination).href;
    }
    if (!target) throw new Error(`Unresolved exported reference: ${resolved.pathname}`);
    const fragment = new URL(value, relativeBase).hash;
    return policy.link(target.file, records.get(base).file, fragment);
  };
  // Map iteration visits newly discovered resources in insertion order.
  for (const [key, entry] of queue) {
    signal?.throwIfAborted();
    let response;
    const attempts = [];
    try {
      response = await checkpoint?.read(key);
      if (response) {
        const resumedUrl = policy.resolve(response.url);
        if (!policy.allowed(resumedUrl, entry.asset)) throw new Error('Checkpoint URL is outside export scope');
        if (response.body.length > (config.maxResourceBytes || 32 * 1024 * 1024)) {
          throw new Error('Checkpoint resource exceeds size limit');
        }
        response = {...response, resumed: true};
      } else {
        response = await fetchResource(key, {
          policy, asset: entry.asset, fetcher, signal, acceptedStatuses: key === errorPage ? [404] : [], cached: await cache?.read(key),
          timeout: config.timeout || 60000, maxBytes: config.maxResourceBytes || 32 * 1024 * 1024,
          onAttempt: attempt => attempts.push(attempt)
        });
        await checkpoint?.write(response);
      }
      await onLog({stage: 'fetch', url: key, status: response.status,
        reused: response.reused === true, resumed: response.resumed === true, bytes: response.body.length, attempts: attempts.length});
    } catch (error) {
      await onLog({stage: 'fetch', url: key, status: error.status || null,
        error: error.message, attempts: attempts.length});
      if ([404, 410].includes(error.status) && updateTargets.has(key)) {
        removed.add(key);
        continue;
      }
      throw error;
    }
    await cache?.write(response);
    totalBytes += response.body.length;
    if (totalBytes > maxTotalBytes) throw new Error('Export total download size limit exceeded');
    const html = /\btext\/html\b/i.test(response.contentType);
    const css = /\btext\/css\b/i.test(response.contentType);
    const xml = /(?:xml|rss|atom)/i.test(response.contentType);
    const finalUrl = policy.resolve(response.url);
    const robots = finalUrl.pathname.endsWith('/robots.txt');
    const filename = key === errorPage ? '404.html' : policy.file(finalUrl, html);
    if (files.has(filename) && files.get(filename) !== response.url) {
      const existing = records.get(files.get(filename));
      if (existing.contentType === response.contentType && existing.body.equals(response.body)) {
        records.set(key, existing);
        records.set(response.url, existing);
        continue;
      }
      throw new Error(`Output path collision: ${filename}`);
    }
    files.set(filename, response.url);
    const record = {...response, file: filename, html, css, xml, robots};
    records.set(key, record);
    records.set(response.url, record);
    const rewrite = references(response.url, true);
    if (html) transformHtml(response.body.toString('utf8'), {url: response.url, rewrite});
    if (css) transformCss(response.body.toString('utf8'), rewrite);
    if (robots) transformRobots(response.body.toString('utf8'), rewrite);
    if (xml) transformXml(response.body.toString('utf8'), rewrite);
    await onProgress({completed: files.size, discovered: queue.size, bytes: totalBytes, url: key});
  }
  await fs.mkdir(directory, {recursive: true});
  const archive = {};
  const manifest = {schemaVersion: 1, createdAt: new Date().toISOString(), resources: [], warnings: [], removed: [...removed]};
  const search = [];
  for (const record of new Set(records.values())) {
    signal?.throwIfAborted();
    let body = record.body;
    const rewrite = references(record.url, false);
    if (record.html) {
      const transformed = transformHtml(body.toString('utf8'), {url: record.url, rewrite});
      const integrated = integrateHtml(transformed.html, {
        pageUrl: record.url, commentServerUrl: config.commentServerUrl,
        commentScriptUrl: policy.link('static-comments.js', record.file), searchUrl: policy.link('static-search.html', record.file),
        forms: config.forms || [], searchSelectors: [
          ...(config.staticSearch !== false ? ['form[action="/search.html"]', 'form[action="/search"]'] : []),
          ...(config.searchSelectors || [])
        ]
      });
      manifest.warnings.push(...integrated.warnings);
      body = Buffer.from(integrated.html);
      if (record.url !== errorPage) search.push({url: policy.link(record.file, 'index.html'), title: transformed.title, text: transformed.text});
    } else if (record.robots) {
      body = Buffer.from(transformRobots(body.toString('utf8'), rewrite));
    } else if (record.xml) {
      body = Buffer.from(transformXml(body.toString('utf8'), rewrite));
    } else if (record.css) {
      body = Buffer.from(transformCss(body.toString('utf8'), rewrite));
    }
    body = await optimize(body, record.contentType, config.minify);
    body = await optimizeImage(body, record.contentType, config.optimizeImages);
    const output = path.join(directory, record.file);
    await fs.mkdir(path.dirname(output), {recursive: true});
    await fs.writeFile(output, body);
    archive[record.file] = body;
    manifest.resources.push({url: record.url, file: record.file, bytes: body.length,
      hash: createHash('sha256').update(body).digest('hex')});
  }
  for (const [source, filename] of Object.entries({
    'comments.js': 'static-comments.js', 'search.html': 'static-search.html', 'search.js': 'static-search.js', 'search.css': 'static-search.css'
  })) {
    if (files.has(filename)) throw new Error(`Reserved export path collision: ${filename}`);
    archive[filename] = await fs.readFile(path.join(__dirname, '../assets', source));
    await fs.writeFile(path.join(directory, filename), archive[filename]);
  }
  if (files.has('static-search.json') || files.has('export-manifest.json')) {
    throw new Error('Reserved export metadata path collision');
  }
  archive['static-search.json'] = Buffer.from(JSON.stringify(search));
  await fs.writeFile(path.join(directory, 'static-search.json'), archive['static-search.json']);
  const extras = await additionalFiles(config.additionalFiles || []);
  for (const [filename, body] of extras) {
    if (Object.hasOwn(archive, filename) || filename === 'export-manifest.json') {
      throw new Error(`Additional file conflicts with generated output: ${filename}`);
    }
    const output = path.join(directory, filename);
    await fs.mkdir(path.dirname(output), {recursive: true});
    await fs.writeFile(output, body);
    archive[filename] = body;
    manifest.resources.push({file: filename, bytes: body.length,
      hash: createHash('sha256').update(body).digest('hex'), source: 'additional-file'});
  }
  await fs.writeFile(path.join(directory, 'export-manifest.json'), JSON.stringify(manifest, null, 2));
  signal?.throwIfAborted();
  await fs.writeFile(directory + '.zip', zipSync(archive));
  return manifest;
}

module.exports = {exportSite};
