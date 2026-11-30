'use strict';

const path = require('node:path');
const {createHash} = require('node:crypto');

function httpUrl(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Expected an HTTP(S) URL without credentials');
  }
  return url;
}

function safeSegments(pathname) {
  return pathname.split('/').filter(Boolean).map(segment => {
    const decoded = decodeURIComponent(segment);
    if (decoded === '.' || decoded === '..' || /[\\/\x00-\x1f\x7f]/.test(decoded)) {
      throw new Error('Unsafe URL path');
    }
    // Keep encoded names portable, including Windows reserved characters.
    return decoded.replace(/[<>:"|?*%]/g, character =>
      '%' + character.charCodeAt(0).toString(16).toUpperCase());
  });
}

class UrlPolicy {
  constructor({sourceUrl, destinationUrl, relative = false, exclude = [], assetOrigins = []}) {
    this.source = httpUrl(sourceUrl);
    this.destination = httpUrl(destinationUrl);
    for (const url of [this.source, this.destination]) {
      if (url.search || url.hash) throw new Error('Site URLs cannot contain queries or fragments');
      if (!url.pathname.endsWith('/')) url.pathname += '/';
    }
    this.relative = relative;
    this.exclude = exclude;
    this.assetOrigins = new Set(assetOrigins.map(value => httpUrl(value).origin));
  }

  resolve(value, base = this.source) {
    const url = httpUrl(new URL(value, base).href);
    safeSegments(url.pathname);
    url.hash = '';
    return url;
  }

  isSite(url) {
    return url.origin === this.source.origin && url.pathname.startsWith(this.source.pathname);
  }

  allowed(url, asset = false) {
    if (!this.isSite(url)) return asset && this.assetOrigins.has(url.origin);
    const relative = decodeURIComponent(url.pathname.slice(this.source.pathname.length));
    if (/^(admin|api|mcp)(\/|$)/i.test(relative)) return false;
    if ([...url.searchParams.keys()].some(key => /^(preview|token|password|secret|authorization)$/i.test(key))) {
      return false;
    }
    return !this.exclude.some(prefix => url.pathname.startsWith(prefix));
  }

  file(url, html = false) {
    const external = !this.isSite(url);
    const pathname = external ? url.pathname : url.pathname.slice(this.source.pathname.length);
    let parts = safeSegments(pathname);
    if (external) {
      const origin = createHash('sha256').update(url.origin).digest('hex').slice(0, 16);
      parts = ['_external', origin, ...parts];
    }
    let filename = parts.join('/');
    if (!filename || url.pathname.endsWith('/') || (html && !path.posix.extname(filename))) {
      filename = path.posix.join(filename, 'index.html');
    }
    if (url.search) {
      const extension = path.posix.extname(filename);
      const digest = createHash('sha256').update(url.search).digest('hex').slice(0, 16);
      filename = filename.slice(0, filename.length - extension.length) + '.' + digest + extension;
    }
    return filename;
  }

  link(filename, fromFile, fragment = '') {
    if (this.relative) {
      const relative = path.posix.relative(path.posix.dirname(fromFile), filename);
      const encoded = relative.split('/').map(encodeURIComponent).join('/');
      return (encoded || encodeURIComponent(path.posix.basename(filename))) + fragment;
    }
    return new URL(filename.split('/').map(encodeURIComponent).join('/'), this.destination).href + fragment;
  }
}

module.exports = {UrlPolicy, httpUrl, safeSegments};
