/**
 * Width and height of a PNG or JPEG read from its header only. Nothing is decoded, so a hostile
 * "decompression bomb" is rejected on its declared size before any library touches the pixels.
 */
export interface ImageInfo {
  mime: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
}

const PNG_SIGNATURE = '89504e470d0a1a0a';

export function readImageInfo(buf: Buffer): ImageInfo | null {
  if (buf.length > 33 && buf.subarray(0, 8).toString('hex') === PNG_SIGNATURE) {
    // IHDR must be the first chunk: length 13, then "IHDR", then width and height
    if (buf.readUInt32BE(8) !== 13 || buf.subarray(12, 16).toString('latin1') !== 'IHDR') {
      return null;
    }
    return { mime: 'image/png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = buf[i + 1]!;
      if (marker === 0xff) {
        i += 1;
        continue;
      }
      // Start-of-frame markers carry the size (not DHT 0xC4, JPG 0xC8 or DAC 0xCC)
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return {
          mime: 'image/jpeg',
          height: buf.readUInt16BE(i + 5),
          width: buf.readUInt16BE(i + 7),
        };
      }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        i += 2;
        continue;
      }
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return null;
}
