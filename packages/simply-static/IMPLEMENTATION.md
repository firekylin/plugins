# Feature mapping and validation

Independent Firekylin implementation of the publishing capabilities described by
[Simply Static](https://wordpress.org/plugins/simply-static/), including the public
Pro feature categories. No Firekylin core files are changed. WordPress-specific
page builders, WP-CLI, form plugins and language plugins are replaced by the
Firekylin rendered-page crawler, CLI and explicit integration settings. Commercial
support and hosted Studio are services, not features provided by this package.

| Capability | Implementation / boundary |
| --- | --- |
| Full site / theme export | Anonymous HTML, linked pages, pagination, CSS imports, scripts, images, srcset, fonts; additional URL seeds for unlinked/plugin/language routes |
| ZIP / directory / URLs | Complete snapshot and ZIP; absolute or relative links; Unicode filenames, canonical/meta URL rewriting |
| Sitemap / feeds / robots / errors | XML link rewriting; robots Sitemap rewrite; explicit error-page URL produces 404.html |
| Incremental / single page | ETag response reuse; baseline checkpoints refresh selected pages and direct referrers; full snapshots still published |
| Admin / CLI | Settings, enqueue, progress, request logs, ZIP download, single-page form; standalone worker/status/cancel/recover commands |
| Automation | Debounced content events and Cron while the web process runs; durable filesystem queue with serialized execution |
| Destinations | Local managed symlink, Git/GitHub branch, Netlify ZIP API, Cloudflare Wrangler, S3-compatible AWS CLI, Bunny Storage API, SFTP |
| Search | Local JSON index and browser search UI; built-in search routes/forms adapted; no Algolia account required |
| Forms | CSS-selector mappings to HTTPS POST services; arbitrary AJAX form handlers require theme-specific adaptation |
| Comments | Existing external scripts retained; Firekylin Waline containers can target an external Waline server while preserving original page identity |
| Multilingual | Crawl linked language routes, preserve hreflang links; explicitly seed unlinked language entry points |
| Optimization | Optional HTML/CSS/JS minification and optional sharp PNG/JPEG/WebP optimization |
| Recovery | Per-resource checksummed checkpoints, same-host dead-worker recovery; uncertain remote publication is not automatically repeated |

## Publication semantics

Local publication switches a managed symlink after staging. Git makes a snapshot
commit without force pushes. Netlify waits for the deployment to become ready;
Cloudflare reports the official command result. S3 and Bunny sync individual
objects and are not atomic. SFTP stages a directory and performs two renames with
rollback on switch failure, leaving a brief gap. Credentials come from the worker
environment, SSH keys or provider tooling, not generated pages.

## Validation

- Unit/integration tests cover crawler boundaries, private responses, redirects,
  size limits, XML/CSS/HTML transforms, jobs, recovery, scheduling, deployment
  failures, forms/comments mapping and browser search execution in jsdom.
- CLI tests use a real local HTTP server and separate worker process, including
  single-page updates. Local and Git adapters use real directories and a local
  bare Git remote.
- Optional real-core tests register the admin declarations and export an isolated
  SQLite-backed Firekylin website with the default theme. Private, draft, future
  and password-protected content must not occur in the generated pages/index.
- Remote hosting adapters use mocked transports/commands; real account deployments
  and browser visual comparison are not claimed.

## Operational boundaries

A persistent shared filesystem and separate worker are required for admin jobs.
Serverless/ephemeral web deployments should execute exports in a persistent CI or
worker environment. Search, forms and comments do not turn authentication,
payments, arbitrary JavaScript APIs or server-side business logic into static HTML.
JavaScript runtime imports/requests are not recursively interpreted by the crawler.
Full export is required after global theme/navigation/visibility changes. Export
memory, provider-specific non-atomic publication and cleanup are documented in README.
