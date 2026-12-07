'use strict';

// This checks the bounded ISO BMFF container, not whether a specific browser can decode its codecs.
function boxes(buffer, start, end) {
  const result = new Map();
  let count = 0;
  for (let offset = start; offset < end;) {
    if (++count > 16384 || end - offset < 8) return null;
    let size = buffer.readUInt32BE(offset);
    let header = 8;
    if (size === 1) {
      if (end - offset < 16 || buffer.readUInt32BE(offset + 8) !== 0) return null;
      size = buffer.readUInt32BE(offset + 12);
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header || size > end - offset) return null;
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    if (['ftyp', 'mdat', 'moov', 'trak', 'mdia', 'hdlr'].includes(type)) {
      const ranges = result.get(type) || [];
      ranges.push([offset + header, offset + size]);
      result.set(type, ranges);
    }
    offset += size;
  }
  return result;
}

function isMp4Video(buffer) {
  if (buffer.length < 24 || buffer.toString('latin1', 4, 8) !== 'ftyp') return false;
  const root = boxes(buffer, 0, buffer.length);
  const brand = root?.get('ftyp')?.[0];
  if (!brand || !root.get('mdat')?.some(([a, b]) => a < b)) return false;
  const [start, end] = brand;
  if (end - start < 8 || (end - start) % 4 !== 0) return false;
  const isMp4Brand = offset => /^(isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|dash)$/
    .test(buffer.toString('latin1', offset, offset + 4));
  let compatible = isMp4Brand(start);
  for (let offset = start + 8; !compatible && offset < end; offset += 4) compatible = isMp4Brand(offset);
  if (!compatible) return false;
  for (const movie of root.get('moov') || []) {
    for (const track of boxes(buffer, ...movie)?.get('trak') || []) {
      for (const media of boxes(buffer, ...track)?.get('mdia') || []) {
        if (boxes(buffer, ...media)?.get('hdlr')?.some(([a, b]) =>
          b - a >= 12 && buffer.toString('latin1', a + 8, a + 12) === 'vide')) return true;
      }
    }
  }
  return false;
}

module.exports = {isMp4Video};
