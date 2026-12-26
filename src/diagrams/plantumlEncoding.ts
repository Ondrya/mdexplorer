import { deflateSync } from 'node:zlib';

const PLANTUML_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';

/**
 * Public plantuml.com sits behind a CDN that currently answers POST /svg with a redirect to
 * a cached, unrelated diagram. Its supported GET endpoint takes the diagram compressed with
 * zlib deflate and encoded with PlantUML's URL-safe 6-bit alphabet.
 */
export function isPublicPlantUmlHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'plantuml.com' || host === 'www.plantuml.com';
}

/**
 * Encodes PlantUML source for `GET <server>/svg/<encoded>` (the format used by plantuml.com).
 * The `~1` prefix tells the server to inflate a raw deflate stream instead of its legacy
 * Huffman format; without it the server renders a "bad URL" error diagram.
 */
export function encodePlantUml(text: string): string {
  const data = deflateSync(Buffer.from(text, 'utf8'), { level: 9 });
  let encoded = '~1';

  for (let index = 0; index < data.length; index += 3) {
    const b1 = data[index];
    const b2 = index + 1 < data.length ? data[index + 1] : 0;
    const b3 = index + 2 < data.length ? data[index + 2] : 0;
    encoded += PLANTUML_ALPHABET[b1 >> 2];
    encoded += PLANTUML_ALPHABET[((b1 & 0x03) << 4) | (b2 >> 4)];
    encoded += PLANTUML_ALPHABET[((b2 & 0x0f) << 2) | (b3 >> 6)];
    encoded += PLANTUML_ALPHABET[b3 & 0x3f];
  }

  return encoded;
}
