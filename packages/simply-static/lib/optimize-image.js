'use strict';

async function optimizeImage(body, contentType, enabled = false) {
  if (!enabled || !/^image\/(png|jpeg|webp)(?:;|$)/i.test(contentType)) return body;
  let sharp;
  try {
    sharp = require('sharp');
  } catch {
    throw new Error('Image optimization requires the optional sharp dependency');
  }
  const image = sharp(body, {limitInputPixels: 40000000});
  const metadata = await image.metadata();
  // Keep animations, orientation metadata and colour profiles untouched.
  if (metadata.pages > 1 || metadata.orientation || metadata.icc) return body;
  let pipeline;
  if (metadata.format === 'png') pipeline = image.png({compressionLevel: 9, adaptiveFiltering: true});
  else if (metadata.format === 'jpeg') pipeline = image.jpeg({quality: 85, mozjpeg: true});
  else if (metadata.format === 'webp') pipeline = image.webp({quality: 85, effort: 5});
  else return body;
  const optimized = await pipeline.toBuffer();
  return optimized.length < body.length ? optimized : body;
}

module.exports = {optimizeImage};
