'use strict';

const fs = require('node:fs');
const promises = require('node:fs/promises');
const path = require('node:path');
const {JobStore, atomicJson} = require('./lib/jobs');
const {UrlPolicy} = require('./lib/urls');
const {ExportAutomation} = require('./lib/automation');
const {validateDeployment} = require('./lib/deploy');
const {lines, integrationSettings} = require('./lib/settings');

let automation;

module.exports = {
  register(ctx) {
    const project = process.env.FIREKYLIN_PROJECT_PATH || process.cwd();
    const root = path.join(project, '.firekylin', 'simply-static');
    const store = new JobStore(path.join(root, 'jobs'));
    const settingsFile = path.join(root, 'settings.json');
    const settings = async() => {
      try {
        return JSON.parse(await promises.readFile(settingsFile, 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return {sourceUrl: '', destinationUrl: '', relative: false, additionalUrls: '', exclude: ''};
      }
    };
    const enqueue = async() => {
      const values = await settings();
      const config = {...values, ...integrationSettings(values), exclude: lines(values.exclude), assetOrigins: lines(values.assetOrigins)};
      new UrlPolicy(config);
      return store.enqueue(config, [
        new URL('sitemap.xml', config.sourceUrl.endsWith('/') ? config.sourceUrl : config.sourceUrl + '/').href,
        new URL('rss.xml', config.sourceUrl.endsWith('/') ? config.sourceUrl : config.sourceUrl + '/').href,
        ...lines(values.additionalUrls)
      ]);
    };
    automation = new ExportAutomation({enqueue, logger: ctx.logger});
    ctx.events.on('app.ready', async() => {
      const values = await settings();
      automation.configure({...values, timezone: values.timezone || 'UTC'});
    });
    for (const event of ['post.created', 'post.updated', 'post.deleted', 'page.created', 'page.updated', 'page.deleted']) {
      ctx.events.on(event, () => automation.changed());
    }
    ctx.admin.registerPanel({id: 'simply-static', title: '静态发布', icon: 'download', order: 86});
    ctx.admin.registerPage({
      id: 'exports', panel: 'simply-static', title: '静态网站导出',
      description: '将公开网站导出为独立 HTML、资源文件和 ZIP。',
      load: async() => {
        const jobs = (await store.list()).slice(0, 20);
        return {sections: [
          {type: 'form', id: 'settings'},
          {type: 'form', id: 'update-page'},
          {type: 'actions', ids: ['generate']},
          {type: 'markdown', title: '任务执行', content:
            '导出由独立工作进程执行。请按插件文档启动工作进程；任务状态可刷新查看。'},
          ...jobs.map(job => ({type: 'description', title: job.createdAt, items: [
            {label: '任务', value: job.id},
            {label: '状态', value: job.status},
            {label: '进度', value: `${job.progress?.completed || 0} / ${job.progress?.discovered || 0}`},
            {label: '错误', value: job.error || ''}
          ]})),
          {type: 'links', title: '请求日志', items: jobs.filter(job => job.status !== 'queued').map(job => ({
            label: job.createdAt, href: `/api/plugins/simply-static/logs/${job.id}`, description: '逐资源请求记录'
          }))},
          {type: 'links', title: '下载已完成的导出', items: jobs.filter(job => job.status === 'completed').map(job => ({
            label: job.createdAt, href: `/api/plugins/simply-static/download/${job.id}`, description: 'ZIP 静态网站'
          }))}
        ]};
      }
    });
    ctx.admin.registerForm({
      id: 'settings', page: 'exports', title: '导出设置', submitLabel: '保存设置',
      fields: [
        {name: 'sourceUrl', type: 'text', label: '源站地址', required: true},
        {name: 'destinationUrl', type: 'text', label: '静态网站地址', required: true},
        {name: 'errorPageUrl', type: 'text', label: '404 页面源地址（可选）'},
        {name: 'relative', type: 'switch', label: '使用相对链接'},
        {name: 'optimizeImages', type: 'switch', label: '优化 PNG、JPEG 和 WebP 图片'},
        {name: 'minify', type: 'switch', label: '压缩 HTML、CSS 和 JavaScript'},
        {name: 'incremental', type: 'switch', label: '使用条件请求复用未变化资源'},
        {name: 'localDestination', type: 'text', label: '本地发布路径',
          description: '留空则仅生成下载文件；目标须不存在或为插件管理的发布链接。'},
        {name: 'gitRepository', type: 'text', label: 'Git 发布仓库',
          description: '使用工作进程的 Git 凭据，不要在地址中填写密码。'},
        {name: 'sftpHost', type: 'text', label: 'SFTP 主机'},
        {name: 'sftpPort', type: 'number', label: 'SFTP 端口', placeholder: '22'},
        {name: 'sftpUsername', type: 'text', label: 'SFTP 用户名'},
        {name: 'sftpDestination', type: 'text', label: 'SFTP 专用发布目录'},
        {name: 'sftpFingerprint', type: 'text', label: 'SFTP 主机 SHA-256 指纹（十六进制）'},
        {name: 'bunnyZone', type: 'text', label: 'Bunny Storage 区域名称'},
        {name: 'bunnyPrefix', type: 'text', label: 'Bunny 专用发布目录'},
        {name: 'bunnyHostname', type: 'text', label: 'Bunny 存储主机', placeholder: 'storage.bunnycdn.com'},
        {name: 's3Destination', type: 'text', label: 'S3 发布位置', placeholder: 's3://bucket/site/'},
        {name: 's3Endpoint', type: 'text', label: 'S3 兼容服务地址（可选）'},
        {name: 'cloudflareProject', type: 'text', label: 'Cloudflare Pages 项目名'},
        {name: 'cloudflareBranch', type: 'text', label: 'Cloudflare 发布分支',
          description: '应与 Pages 项目配置的生产分支一致，或填写预览分支。'},
        {name: 'netlifySiteId', type: 'text', label: 'Netlify 站点 ID',
          description: '需在工作进程环境设置 NETLIFY_AUTH_TOKEN。'},
        {name: 'gitBranch', type: 'text', label: 'Git 发布分支', placeholder: 'gh-pages'},
        {name: 'autoPublish', type: 'switch', label: '内容变更后自动生成'},
        {name: 'schedule', type: 'text', label: '定时生成 Cron 表达式'},
        {name: 'timezone', type: 'text', label: '定时时区', placeholder: 'UTC'},
        {name: 'commentServerUrl', type: 'text', label: '独立 Waline 评论服务地址（HTTPS）'},
        {name: 'forms', type: 'textarea', label: '外部表单映射（JSON 数组）',
          description: '每项包含 selector 和 HTTPS endpoint，详细示例见插件文档。'},
        {name: 'searchSelectors', type: 'textarea', label: '搜索表单选择器（每行一项）'},
        {name: 'additionalFiles', type: 'textarea', label: '额外文件（JSON 数组）',
          description: '每项包含本地 source 路径和导出 target 路径。仅指定可公开资料。'},
        {name: 'additionalUrls', type: 'textarea', label: '额外页面地址（每行一项）'},
        {name: 'exclude', type: 'textarea', label: '排除路径前缀（每行一项）'},
        {name: 'assetOrigins', type: 'textarea', label: '允许下载的外部资源源站（每行一项）'}
      ],
      load: settings,
      submit: async values => {
        integrationSettings(values);
        new UrlPolicy({...values, exclude: lines(values.exclude), assetOrigins: lines(values.assetOrigins)});
        const saved = {};
        for (const key of ['sourceUrl', 'destinationUrl', 'errorPageUrl', 'relative', 'additionalUrls', 'exclude', 'assetOrigins', 'autoPublish', 'schedule', 'timezone',
          'optimizeImages', 'minify', 'incremental', 'localDestination', 'gitRepository', 'gitBranch', 'netlifySiteId', 'cloudflareProject', 'cloudflareBranch', 's3Destination', 's3Endpoint', 'bunnyZone', 'bunnyPrefix', 'bunnyHostname', 'sftpHost', 'sftpPort', 'sftpUsername',
          'sftpDestination', 'sftpFingerprint', 'commentServerUrl', 'forms', 'searchSelectors', 'additionalFiles']) {
          saved[key] = values[key] ?? (key === 'relative' ? false : '');
        }
        validateDeployment(saved);
        if (saved.gitRepository && /^https?:\/\//.test(saved.gitRepository)) {
          const remote = new URL(saved.gitRepository);
          if (remote.username || remote.password) throw new Error('Git 仓库地址不能包含凭据。');
        }
        if (!saved.gitBranch) saved.gitBranch = 'gh-pages';
        automation.configure({...saved, timezone: saved.timezone || 'UTC'});
        await promises.mkdir(root, {recursive: true, mode: 0o700});
        await atomicJson(settingsFile, saved);
        return {message: '静态导出设置已保存。'};
      }
    });
    ctx.admin.registerForm({
      id: 'update-page', page: 'exports', title: '更新单页', submitLabel: '排队更新',
      fields: [
        {name: 'baseId', type: 'text', label: '已完成的基线任务 ID', required: true},
        {name: 'url', type: 'text', label: '需要更新的页面地址', required: true}
      ],
      load: async() => ({baseId: '', url: ''}),
      submit: async values => {
        const baseline = await store.read(values.baseId);
        if (baseline.status !== 'completed') throw new Error('请选择已完成的导出任务作为基线。');
        const policy = new UrlPolicy(baseline.config);
        const url = policy.resolve(values.url);
        if (!policy.allowed(url)) throw new Error('页面地址不在公开源站范围内。');
        const config = {...baseline.config, pageUpdate: {baseId: baseline.id, urls: [url.href]}};
        const job = await store.enqueue(config, baseline.seeds);
        return {message: '单页更新已排队。', result: {id: job.id}};
      }
    });
    ctx.admin.registerAction({
      id: 'generate', page: 'exports', label: '生成静态网站', type: 'primary',
      handler: async() => {
        const job = await enqueue();
        return {message: '导出任务已排队。', result: {id: job.id}};
      }
    });
    ctx.routes.register({
      method: 'GET', path: '/jobs', auth: 'admin', csrf: false,
      handler: async() => (await store.list()).map(({id, status, progress, error, createdAt}) =>
        ({id, status, progress, error, createdAt}))
    });
    ctx.routes.register({
      method: 'POST', path: '/cancel/:id', auth: 'admin', csrf: true,
      handler: async({params}) => {
        await store.cancel(params.id);
        return {cancelled: true};
      }
    });
    ctx.routes.register({
      method: 'GET', path: '/logs/:id', auth: 'admin', csrf: false,
      handler: async({params, ctx: request}) => {
        await store.read(params.id);
        const file = path.join(store.location(params.id), 'requests.jsonl');
        try {
          await promises.access(file);
        } catch (error) {
          if (error.code === 'ENOENT') return request.throw(404, 'No export logs yet');
          throw error;
        }
        request.type = 'application/x-ndjson';
        request.set('Content-Disposition', `attachment; filename="static-${params.id}.jsonl"`);
        request.body = fs.createReadStream(file);
      }
    });
    ctx.routes.register({
      method: 'GET', path: '/download/:id', auth: 'admin', csrf: false,
      handler: async({params, ctx: request}) => {
        const job = await store.read(params.id);
        if (job.status !== 'completed') return request.throw(409, 'Export is not complete');
        request.type = 'application/zip';
        request.set('Content-Disposition', `attachment; filename="static-${job.id}.zip"`);
        request.body = fs.createReadStream(path.join(store.location(job.id), 'output.zip'));
      }
    });
  },
  deactivate() {
    automation?.stop();
  }
};
