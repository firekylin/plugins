'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const plugin = require('../plugin');
const {SayService} = require('../lib/say-service');
const {encrypt, decrypt, signature, xmlValue} = require('../lib/wecom');

const video = readFileSync(path.join(__dirname, 'fixtures/video.mp4'));
const key = Buffer.alloc(32, 7).toString('base64').slice(0, -1);
const settings = {enabled: true, authorId: 7, wecomCorpId: 'test-corp', wecomCorpSecret: 'test-corp-secret',
  wecomToken: 'test-token', wecomEncodingAESKey: key, wechatAppId: 'test-app', wechatAppSecret: 'test-app-secret',
  wechatToken: 'test-token', wechatEncodingAESKey: key, wechatAllowedOpenIds: 'allowed'};

for (const [platform, type, sender, mime] of [
  ['wecom', 'video', 'allowed', 'video/mp4'],
  ['wechat', 'video', 'allowed', 'application/octet-stream'],
  ['wechat', 'shortvideo', 'allowed', 'video/mp4'],
  ['wechat', 'video', 'not-allowed', 'video/mp4'],
  ['wecom', 'video', 'allowed', 'image/png'],
  ['wechat', 'video', 'allowed', 'redirect']
]) {
  test(`${platform} ${type} callback (${sender}, ${mime})`, async t => {
    const wecom = platform === 'wecom';
    const allowed = sender === 'allowed';
    const valid = allowed && !['image/png', 'redirect'].includes(mime);
    const receiver = wecom ? settings.wecomCorpId : settings.wechatAppId;
    const hostname = wecom ? 'qyapi.weixin.qq.com' : 'api.weixin.qq.com';
    const uploads = [];
    const published = [];
    let downloads = 0;
    t.mock.method(SayService.prototype, 'settings', async() => settings);
    t.mock.method(SayService.prototype, 'create', async(item, userId) => {
      published.push({item, userId});
      return {...item, id: 42};
    });
    t.mock.method(globalThis, 'fetch', async(url, options) => {
      assert.equal(url.protocol, 'https:');
      assert.equal(url.hostname, hostname);
      if (url.pathname === (wecom ? '/cgi-bin/gettoken' : '/cgi-bin/token')) {
        return Response.json({access_token: 'test-access-token', expires_in: 7200});
      }
      assert.equal(url.pathname, '/cgi-bin/media/get');
      assert.equal(url.searchParams.get('access_token'), 'test-access-token');
      assert.equal(url.searchParams.get('media_id'), 'video-media');
      assert.equal(options.redirect, 'error');
      downloads++;
      if (mime === 'redirect') return Response.redirect('http://api.weixin.qq.com/example');
      const data = mime === 'image/png' ? Buffer.from('89504e470d0a1a0a', 'hex') : video;
      return new Response(data, {headers: {'content-type': mime}});
    });
    const routes = [];
    const noop = () => {};
    plugin.register({media: {upload: async options => { uploads.push(options); return {url: '/uploads/video.mp4'} }},
      logger: {info: noop, error: noop}, widgets: {Widget: class {}, register: noop}, events: {on: noop},
      templates: {registerFunction: noop}, routes: {register: route => routes.push(route)},
      admin: {registerPanel: noop, registerPage: noop, registerForm: noop, registerAction: noop}});
    const route = routes.find(item => item.path === `/${platform}`);
    const message = `<xml><ToUserName>${receiver}</ToUserName><FromUserName>${sender}</FromUserName>` +
      `<MsgType>${type}</MsgType><MediaId>video-media</MediaId></xml>`;
    const encrypted = encrypt(message, key, receiver);
    const token = wecom ? settings.wecomToken : settings.wechatToken;
    const query = {timestamp: '1', nonce: 'nonce', msg_signature: signature(token, '1', 'nonce', encrypted)};
    const reply = await route.handler({query, body: `<xml><Encrypt>${encrypted}</Encrypt></xml>`,
      ctx: {method: 'POST', request: {}, throw: (status, error) => { throw Object.assign(new Error(error), {status}) }}});
    const answer = xmlValue(decrypt(xmlValue(reply, 'Encrypt'), key, receiver), 'Content');
    assert.equal(downloads, allowed ? 1 : 0);
    assert.equal(uploads.length, valid ? 1 : 0);
    assert.equal(published.length, valid ? 1 : 0);
    if (!valid) {
      assert.match(answer, !allowed ? /没有发布碎语的权限/ : mime === 'redirect' ? /下载附件失败/ : /上传/);
      return;
    }
    assert.match(answer, /发布成功.*#42/);
    assert.equal(uploads[0].mime, 'video/mp4');
    assert.equal(uploads[0].ownerId, 7);
    assert.deepEqual(uploads[0].data, video);
    assert.deepEqual(published[0], {item: {kind: 'video', mediaUrl: '/uploads/video.mp4', status: 'public',
      source: wecom ? '企业微信' : '微信公众号'}, userId: 7});
  });
}
