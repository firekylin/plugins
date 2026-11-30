'use strict';

const fs = require('node:fs/promises');
const {setTimeout: delay} = require('node:timers/promises');

async function publishNetlify(archive, {siteId, token = process.env.NETLIFY_AUTH_TOKEN,
  fetcher = fetch, signal, pollInterval = 2000, attempts = 150, onProgress = async() => {}}) {
  if (!siteId || !token) throw new Error('Netlify site ID and NETLIFY_AUTH_TOKEN are required');
  const request = async(endpoint, options = {}) => {
    const timeout = AbortSignal.timeout(120000);
    const response = await fetcher('https://api.netlify.com/api/v1' + endpoint, {
      ...options, redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: {Authorization: `Bearer ${token}`, ...options.headers}
    });
    if (!response.ok) throw new Error(`Netlify API HTTP ${response.status}`);
    return response.json();
  };
  let deploy = await request(`/sites/${encodeURIComponent(siteId)}/deploys`, {
    method: 'POST', headers: {'Content-Type': 'application/zip'}, body: await fs.readFile(archive)
  });
  if (typeof deploy.id !== 'string' || !deploy.id) throw new Error('Netlify returned no deployment ID');
  const id = deploy.id;
  for (let attempt = 0; attempt < attempts; attempt++) {
    await onProgress({provider: 'netlify', id, state: deploy.state});
    if (deploy.state === 'ready') {
      return {type: 'netlify', id, state: 'ready', url: deploy.ssl_url || deploy.url};
    }
    if (['error', 'rejected'].includes(deploy.state)) throw new Error(`Netlify deployment ${id} failed`);
    await delay(pollInterval, undefined, {signal});
    deploy = await request(`/deploys/${encodeURIComponent(id)}`);
  }
  throw new Error(`Netlify deployment ${id} is still processing; check its status before retrying`);
}

module.exports = {publishNetlify};
