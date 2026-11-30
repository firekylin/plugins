'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {ResourceCache} = require('./resource-cache');
const {UrlPolicy} = require('./urls');
const {transformHtml, transformCss, transformXml} = require('./transform');

async function preparePageUpdate({previousCheckpoint, checkpointDirectory, config, urls}) {
  const policy = new UrlPolicy(config);
  const targets = new Set(urls.map(value => policy.resolve(value).href));
  if (!targets.size || [...targets].some(value => !policy.allowed(new URL(value)))) {
    throw new Error('Page update requires public source URLs');
  }
  const previous = new ResourceCache(previousCheckpoint);
  const next = new ResourceCache(checkpointDirectory);
  const records = [];
  for (const filename of await fs.readdir(previousCheckpoint)) {
    if (!/^[a-f0-9]{64}\.json$/.test(filename)) continue;
    const metadata = JSON.parse(await fs.readFile(path.join(previousCheckpoint, filename), 'utf8'));
    const record = await previous.read(metadata.requestedUrl);
    if (record) records.push(record);
  }
  const dependencies = new Map();
  for (const record of records) {
    const links = new Set();
    const collect = (value, asset, base = record.url) => {
      try {
        links.add(policy.resolve(value, base).href);
      } catch {}
      return value;
    };
    if (/text\/html/i.test(record.contentType)) {
      transformHtml(record.body.toString(), {url: record.url, rewrite: collect});
    } else if (/text\/css/i.test(record.contentType)) {
      transformCss(record.body.toString(), collect);
    } else if (/xml|rss|atom/i.test(record.contentType)) {
      transformXml(record.body.toString(), collect);
    }
    dependencies.set(record.requestedUrl, links);
  }
  const invalidated = new Set(targets);
  // Re-fetch public index/feeds so new content, removed links and pagination
  // changes are discovered even if the previous snapshot did not link to it.
  invalidated.add(policy.source.href);
  for (const record of records) {
    const links = dependencies.get(record.requestedUrl);
    if ([...targets].some(url => links.has(url)) || !/text\/html/i.test(record.contentType)) {
      invalidated.add(record.requestedUrl);
    }
  }
  let reused = 0;
  for (const record of records) {
    if (invalidated.has(record.requestedUrl) || invalidated.has(record.url)) continue;
    await next.write(record);
    reused++;
  }
  return {invalidated: [...invalidated], reused};
}

module.exports = {preparePageUpdate};
