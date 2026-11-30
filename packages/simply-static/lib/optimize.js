'use strict';

const {minify: minifyHtml} = require('html-minifier-terser');
const CleanCSS = require('clean-css');
const {minify: minifyJs} = require('terser');

async function optimize(body, contentType, enabled = false) {
  if (!enabled) return body;
  const source = body.toString('utf8');
  if (/\btext\/html\b/i.test(contentType)) {
    return Buffer.from(await minifyHtml(source, {
      removeComments: true,
      collapseWhitespace: false,
      minifyCSS: false,
      minifyJS: false,
      removeAttributeQuotes: false
    }));
  }
  if (/\btext\/css\b/i.test(contentType)) {
    const result = new CleanCSS({rebase: false, level: 1}).minify(source);
    if (result.errors.length) throw new Error('CSS optimization failed: ' + result.errors.join('; '));
    return Buffer.from(result.styles);
  }
  if (/(?:javascript|ecmascript)/i.test(contentType)) {
    const result = await minifyJs(source, {
      compress: false,
      mangle: false,
      format: {comments: /^!|@license|@preserve/}
    });
    return Buffer.from(result.code);
  }
  return body;
}

module.exports = {optimize};
