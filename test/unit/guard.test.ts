import { describe, expect, it } from 'vitest';
import {
  PLANTUML_MAX_SOURCE_CHARS,
  PlantUmlSourceError,
  toPlantUmlDocument,
  validatePlantUmlSource,
} from '../../src/diagrams/guard';

describe('validatePlantUmlSource', () => {
  const blockedSamples = [
    '!include common.puml\nAlice -> Bob',
    '  !includeurl https://example.com/a.puml\nAlice -> Bob',
    '!import ./secret.puml',
    '!import_many x',
    '!$secret = %getenv("HOME")',
    '!$dir = %dirpath()',
    '!$name = %filename()',
    '!$secret = %GETENV("TOKEN")',
  ];

  for (const sample of blockedSamples) {
    it(`rejects preprocessor access: ${JSON.stringify(sample)}`, () => {
      expect(() => validatePlantUmlSource(sample)).toThrow(PlantUmlSourceError);
    });
  }

  it('accepts ordinary diagrams and harmless directives', () => {
    expect(() =>
      validatePlantUmlSource('@startuml\n!theme plain\nAlice -> Bob: hello\n@enduml'),
    ).not.toThrow();
    expect(() => validatePlantUmlSource('actor User\nUser -> System: login')).not.toThrow();
  });

  it('rejects empty and oversized diagrams', () => {
    expect(() => validatePlantUmlSource('   \n')).toThrow(PlantUmlSourceError);
    expect(() => validatePlantUmlSource('a'.repeat(PLANTUML_MAX_SOURCE_CHARS + 1))).toThrow(/слишком большая/);
  });
});

describe('toPlantUmlDocument', () => {
  it('wraps bare snippets', () => {
    expect(toPlantUmlDocument('Alice -> Bob')).toBe('@startuml\nAlice -> Bob\n@enduml');
  });

  it('keeps complete documents and normalizes line endings', () => {
    expect(toPlantUmlDocument('@startuml\r\nAlice -> Bob\r\n@enduml\r\n')).toBe('@startuml\nAlice -> Bob\n@enduml');
    expect(toPlantUmlDocument('  @STARTUML\nA -> B\n@enduml  ')).toBe('@STARTUML\nA -> B\n@enduml');
  });
});
