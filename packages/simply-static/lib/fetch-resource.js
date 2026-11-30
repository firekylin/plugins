'use strict';

const {setTimeout: delay} = require('node:timers/promises');

class ExportFetchError extends Error {
  constructor(message, {status, retryable = false, cause} = {}) {
    super(message, {cause});
    this.status = status;
    this.retryable = retryable;
  }
}

async function fetchResource(value, {policy, asset = false, fetcher = fetch,
  signal, cached, timeout = 60000, maxBytes = 32 * 1024 * 1024, retries = 2,
  retryDelay = 500, acceptedStatuses = [], onAttempt = () => {}}) {
  const initial = policy.resolve(value);
  for (let attempt = 0; attempt <= retries; attempt++) {
    signal?.throwIfAborted();
    const timeoutSignal = AbortSignal.timeout(timeout);
    const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    let current = initial;
    try {
      for (let redirects = 0; redirects <= 5; redirects++) {
        if (!policy.allowed(current, asset)) {
          throw new ExportFetchError('Export URL is outside the allowed scope');
        }
        onAttempt({url: current.href, attempt});
        const response = await fetcher(current, {
          redirect: 'manual', signal: requestSignal, credentials: 'omit',
          headers: {
            'user-agent': 'Firekylin-Simply-Static/1', accept: '*/*',
            ...(cached?.url === current.href && cached.etag ? {'if-none-match': cached.etag} : {})
          }
        });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const location = response.headers.get('location');
          await response.body?.cancel();
          if (!location) throw new ExportFetchError('Redirect has no location');
          current = policy.resolve(location, current);
          continue;
        }
        if (response.status === 304 && cached?.url === current.href && cached.etag) {
          await response.body?.cancel();
          if (cached.body.length > maxBytes) throw new ExportFetchError('Cached resource exceeds size limit');
          return {...cached, reused: true};
        }
        if (!response.ok && !acceptedStatuses.includes(response.status)) {
          await response.body?.cancel();
          throw new ExportFetchError(`HTTP ${response.status}`, {
            status: response.status,
            retryable: [408, 429, 500, 502, 503, 504].includes(response.status)
          });
        }
        if (/\bprivate\b|\bno-store\b/i.test(response.headers.get('cache-control') || '')) {
          await response.body?.cancel();
          throw new ExportFetchError('Response is marked private or no-store');
        }
        if (Number(response.headers.get('content-length')) > maxBytes) {
          await response.body?.cancel();
          throw new ExportFetchError('Resource exceeds the download size limit');
        }
        const chunks = [];
        let size = 0;
        if (response.body) {
          const reader = response.body.getReader();
          try {
            while (true) {
              requestSignal.throwIfAborted();
              const {done, value: chunk} = await reader.read();
              if (done) break;
              size += chunk.byteLength;
              if (size > maxBytes) {
                await reader.cancel();
                throw new ExportFetchError('Resource exceeds the download size limit');
              }
              chunks.push(Buffer.from(chunk));
            }
          } finally {
            reader.releaseLock();
          }
        }
        return {
          url: current.href, requestedUrl: initial.href, status: response.status,
          contentType: response.headers.get('content-type') || 'application/octet-stream',
          etag: response.headers.get('etag'), body: Buffer.concat(chunks)
        };
      }
      throw new ExportFetchError('Too many redirects');
    } catch (cause) {
      signal?.throwIfAborted();
      const error = cause instanceof ExportFetchError ? cause : new ExportFetchError(
        `Download failed: ${cause.cause?.code || cause.code || cause.name}`, {cause, retryable: true}
      );
      if (!error.retryable || attempt === retries) throw error;
      await delay(retryDelay * (2 ** attempt), undefined, {signal});
    }
  }
}

module.exports = {fetchResource, ExportFetchError};
