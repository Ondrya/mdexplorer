export const PLANTUML_MAX_SOURCE_CHARS = 100_000;

export class PlantUmlSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlantUmlSourceError';
  }
}

const BLOCKED_DIRECTIVE_RE = /^[ \t]*![ \t]*(?:include\w*|import\w*)\b/im;
const BLOCKED_FUNCTION_RE = /%[ \t]*(?:getenv\w*|dirpath|filename)[ \t]*\(/i;

/**
 * Rejects PlantUML preprocessor features that read local files, environment variables or
 * remote resources. Remote PlantUML servers cannot see the local workspace anyway, so these
 * directives are never needed for normal documentation diagrams.
 */
export function validatePlantUmlSource(code: string): void {
  if (code.trim().length === 0) {
    throw new PlantUmlSourceError('Пустой блок PlantUML.');
  }
  if (code.length > PLANTUML_MAX_SOURCE_CHARS) {
    throw new PlantUmlSourceError(`Диаграмма PlantUML слишком большая (${code.length} символов, максимум ${PLANTUML_MAX_SOURCE_CHARS}).`);
  }
  if (BLOCKED_DIRECTIVE_RE.test(code)) {
    throw new PlantUmlSourceError('Директивы !include и !import отключены: PlantUML-диаграмма не должна подключать другие файлы.');
  }
  if (BLOCKED_FUNCTION_RE.test(code)) {
    throw new PlantUmlSourceError('Функции %getenv, %dirpath и %filename отключены в PlantUML-диаграммах.');
  }
}

/** Wraps a PlantUML snippet into a complete document; existing @startuml blocks are kept. */
export function toPlantUmlDocument(code: string): string {
  const normalized = code.replace(/\r\n/g, '\n').trim();
  if (/^@startuml\b/i.test(normalized)) {
    return normalized;
  }
  return `@startuml\n${normalized}\n@enduml`;
}
