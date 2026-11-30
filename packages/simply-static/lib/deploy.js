'use strict';

const {publishLocal} = require('./publish-local');
const {publishGit} = require('./publish-git');
const {publishNetlify} = require('./publish-netlify');
const {publishCloudflare} = require('./publish-cloudflare');
const {publishS3} = require('./publish-s3');
const {publishBunny} = require('./publish-bunny');
const {publishSftp} = require('./publish-sftp');

function validateDeployment(config) {
  const targets = [config.localDestination, config.gitRepository, config.netlifySiteId, config.cloudflareProject, config.s3Destination, config.bunnyZone, config.sftpHost].filter(Boolean);
  if (targets.length > 1) throw new Error('Configure only one publication destination per export');
  if (config.netlifySiteId && !/^[a-z0-9][a-z0-9.-]*$/i.test(config.netlifySiteId)) {
    throw new Error('Invalid Netlify site ID');
  }
}

async function deploy(directory, config, {signal, onProgress, adapters = {publishLocal, publishGit, publishNetlify, publishCloudflare, publishS3, publishBunny, publishSftp}} = {}) {
  validateDeployment(config);
  signal?.throwIfAborted();
  if (config.sftpHost) {
    return adapters.publishSftp(directory, {host: config.sftpHost, username: config.sftpUsername,
      destination: config.sftpDestination, fingerprint: config.sftpFingerprint,
      port: Number(config.sftpPort) || 22, signal});
  }
  if (config.bunnyZone) {
    return adapters.publishBunny(directory, {
      zone: config.bunnyZone, prefix: config.bunnyPrefix, hostname: config.bunnyHostname || undefined, signal
    });
  }
  if (config.s3Destination) {
    return adapters.publishS3(directory, {destination: config.s3Destination, endpoint: config.s3Endpoint, signal});
  }
  if (config.cloudflareProject) {
    return adapters.publishCloudflare(directory, {
      project: config.cloudflareProject, branch: config.cloudflareBranch, signal
    });
  }
  if (config.netlifySiteId) {
    return adapters.publishNetlify(directory + '.zip', {
      siteId: config.netlifySiteId, signal, onProgress
    });
  }
  if (config.gitRepository) {
    return adapters.publishGit(directory, {
      repository: config.gitRepository, branch: config.gitBranch || 'gh-pages', signal
    });
  }
  if (config.localDestination) return adapters.publishLocal(directory, config.localDestination);
  return null;
}

module.exports = {deploy, validateDeployment};
