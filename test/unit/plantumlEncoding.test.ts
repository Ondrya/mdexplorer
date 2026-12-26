import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { encodePlantUml, isPublicPlantUmlHost } from '../../src/diagrams/plantumlEncoding';

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';

function decodePlantUml(payload: string): string {
  expect(payload.startsWith('~1')).toBe(true);
  const encoded = payload.slice(2);
  const bytes: number[] = [];
  for (let index = 0; index < encoded.length; index += 4) {
    const c1 = ALPHABET.indexOf(encoded[index]);
    const c2 = ALPHABET.indexOf(encoded[index + 1]);
    const c3 = ALPHABET.indexOf(encoded[index + 2]);
    const c4 = ALPHABET.indexOf(encoded[index + 3]);
    bytes.push((c1 << 2) | (c2 >> 4));
    bytes.push(((c2 & 0x0f) << 4) | (c3 >> 2));
    bytes.push(((c3 & 0x03) << 6) | c4);
  }
  return inflateSync(Buffer.from(bytes)).toString('utf8');
}

describe('encodePlantUml', () => {
  const samples = [
    '@startuml\nAlice -> Bob: hello\n@enduml',
    '@startuml\nactor Читатель\nparticipant "Repo Viewer" as Viewer\nЧитатель -> Viewer: открыть документ\n@enduml',
    'Bob -> Alice : hello',
  ];

  for (const sample of samples) {
    it(`produces a PlantUML-decodable payload for ${JSON.stringify(sample.slice(0, 24))}`, () => {
      const encoded = encodePlantUml(sample);
      expect(encoded).toMatch(/^~1[0-9A-Za-z_-]+$/);
      expect((encoded.length - 2) % 4).toBe(0);
      expect(decodePlantUml(encoded)).toBe(sample);
    });
  }

  it('encodes different documents differently', () => {
    expect(encodePlantUml('A -> B')).not.toBe(encodePlantUml('A -> C'));
  });
});

describe('isPublicPlantUmlHost', () => {
  it('recognizes only the public plantuml.com hosts', () => {
    expect(isPublicPlantUmlHost('www.plantuml.com')).toBe(true);
    expect(isPublicPlantUmlHost('PLANTUML.com')).toBe(true);
    expect(isPublicPlantUmlHost('plantuml.example.com')).toBe(false);
    expect(isPublicPlantUmlHost('evil-plantuml.com')).toBe(false);
    expect(isPublicPlantUmlHost('127.0.0.1')).toBe(false);
  });
});
