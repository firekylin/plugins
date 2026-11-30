'use strict';

const cheerio = require('cheerio');

function integrateHtml(html, {pageUrl, searchUrl, forms = [], searchSelectors = [], commentServerUrl, commentScriptUrl}) {
  const $ = cheerio.load(html);
  const warnings = [];
  for (const selector of searchSelectors) {
    $(selector).each((index, element) => {
      const form = $(element);
      if (element.tagName !== 'form') throw new Error('Search selector must identify forms');
      form.attr('action', searchUrl).attr('method', 'get');
      const input = form.find('input[type="search"], input[name="keyword"], input[name="q"]').first();
      if (!input.length) throw new Error('Search form has no supported query input');
      input.attr('name', 'q');
      form.attr('data-static-integrated', 'search');
    });
  }
  for (const mapping of forms) {
    const endpoint = new URL(mapping.endpoint);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
      throw new Error('Form endpoints must use HTTPS without embedded credentials');
    }
    $(mapping.selector).each((index, element) => {
      if (element.tagName !== 'form') throw new Error('Form selector must identify forms');
      const form = $(element);
      form.attr('action', endpoint.href).attr('method', 'post');
      form.removeAttr('onsubmit');
      form.find('input[name="_csrf"], input[name="csrf"], input[name="csrfToken"]').remove();
      form.attr('data-static-integrated', 'external');
    });
  }
  if (commentServerUrl) {
    const endpoint = new URL(commentServerUrl);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
      throw new Error('Comment server must use HTTPS without credentials');
    }
    $('.fk-comment-container[data-comment-config]').each((index, element) => {
      const container = $(element);
      const config = JSON.parse(container.attr('data-comment-config'));
      config.serverURL = endpoint.href.replace(/\/$/, '');
      config.path = new URL(pageUrl).pathname;
      container.attr('data-comment-config', JSON.stringify(config));
      const initializer = container.next('script');
      if (initializer.length) initializer.remove();
    });
    if ($('.fk-comment-container[data-comment-config]').length) {
      $('<script></script>').attr('src', commentScriptUrl).attr('defer', '').appendTo('body');
    }
  } else if ($('.fk-comment-container[data-comment-config]').length) {
    warnings.push({type: 'dynamic-comments', pageUrl,
      message: 'Configure an external Waline server or allow static-origin requests on the original comment service.'});
  }
  $('form').each((index, element) => {
    const form = $(element);
    if (!form.attr('data-static-integrated')) {
      warnings.push({type: 'dynamic-form', pageUrl, action: form.attr('action') || '',
        message: 'This form has no static integration; verify its external service before publishing.'});
    }
    form.removeAttr('data-static-integrated');
  });
  return {html: $.html(), warnings};
}

module.exports = {integrateHtml};
