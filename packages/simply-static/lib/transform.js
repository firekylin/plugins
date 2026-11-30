'use strict';

const cheerio = require('cheerio');
const postcss = require('postcss');
const values = require('postcss-value-parser');
const parseSrcset = require('parse-srcset');

function cssValue(value, rewrite) {
  const tree = values(value);
  tree.walk(node => {
    if (node.type !== 'function' || node.value.toLowerCase() !== 'url') return;
    const original = values.stringify(node.nodes).trim().replace(/^(['"])(.*)\1$/, '$2');
    const replacement = rewrite(original, true);
    node.nodes = [{type: 'string', quote: '"', value: replacement}];
    return false;
  });
  return tree.toString();
}

function transformCss(source, rewrite) {
  const root = postcss.parse(source);
  root.walkDecls(declaration => {
    declaration.value = cssValue(declaration.value, rewrite);
  });
  root.walkAtRules('import', rule => {
    const parsed = values(rule.params);
    const first = parsed.nodes.find(node => node.type !== 'space' && node.type !== 'comment');
    if (first?.type === 'string') {
      first.value = rewrite(first.value, true);
      rule.params = parsed.toString();
    } else {
      rule.params = cssValue(rule.params, rewrite);
    }
  });
  return root.toString();
}

function transformHtml(source, {url, rewrite}) {
  const $ = cheerio.load(source);
  let base = url;
  const baseHref = $('base[href]').first().attr('href');
  if (baseHref) base = new URL(baseHref, url).href;
  $('base').remove();
  const replace = (value, asset) => rewrite(value, asset, base);
  $('*').each((index, element) => {
    const node = $(element);
    const tag = element.tagName;
    for (const attribute of ['src', 'poster', 'data-src']) {
      const value = node.attr(attribute);
      if (value) node.attr(attribute, replace(value, true));
    }
    if (node.attr('href')) {
      const asset = tag === 'link' && /stylesheet|icon|preload|modulepreload/i.test(node.attr('rel') || '');
      node.attr('href', replace(node.attr('href'), asset));
    }
    for (const attribute of ['srcset', 'data-srcset']) {
      const value = node.attr(attribute);
      if (!value) continue;
      node.attr(attribute, parseSrcset(value).map(candidate => {
        const descriptor = candidate.w ? ` ${candidate.w}w` : candidate.d ? ` ${candidate.d}x` : '';
        return replace(candidate.url, true) + descriptor;
      }).join(', '));
    }
    if (node.attr('style')) {
      const wrapped = transformCss(`a{${node.attr('style')}}`, replace);
      node.attr('style', wrapped.slice(wrapped.indexOf('{') + 1, wrapped.lastIndexOf('}')));
    }
    if (tag === 'style') node.text(transformCss(node.text(), replace));
    if (tag === 'meta') {
      const property = node.attr('property') || node.attr('name') || '';
      if (/^(og:url|og:image|twitter:image)$/.test(property) && node.attr('content')) {
        node.attr('content', replace(node.attr('content'), property !== 'og:url'));
      }
    }
  });
  const title = $('title').text();
  const text = $('main, article').first().text() || $('body').text();
  return {html: $.html(), title, text: text.replace(/\s+/g, ' ').trim()};
}

module.exports = {transformHtml, transformCss};

function transformXml(source, rewrite) {
  const $ = cheerio.load(source, {xmlMode: true});
  $('loc, link, guid, enclosure').each((index, element) => {
    const node = $(element);
    if (element.tagName === 'guid' && node.attr('isPermaLink') === 'false') return;
    for (const attribute of ['href', 'url']) {
      if (node.attr(attribute)) {
        node.attr(attribute, rewrite(node.attr(attribute), element.tagName === 'enclosure'));
        return;
      }
    }
    const value = node.text().trim();
    if (/^https?:\/\//i.test(value)) node.text(rewrite(value, false));
  });
  return $.xml();
}

module.exports.transformXml = transformXml;

function transformRobots(source, rewrite) {
  return source.replace(/^(Sitemap:\s*)(https?:\/\/\S+)/gim, (line, prefix, url) => prefix + rewrite(url, false));
}

module.exports.transformRobots = transformRobots;
