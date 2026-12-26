import type { OutlineItem } from '../shared/protocol';

/**
 * Finds a heading id for a link fragment. Exact match wins; GitHub-style fragments are
 * commonly percent-encoded or differ in case, so a case-insensitive fallback is applied.
 */
export function findAnchor(outline: OutlineItem[], anchor: string | undefined): string | undefined {
  if (!anchor) {
    return undefined;
  }
  const trimmed = anchor.trim();
  if (trimmed === '') {
    return undefined;
  }
  const exact = outline.find((item) => item.id === trimmed);
  if (exact) {
    return exact.id;
  }
  const lower = trimmed.toLowerCase();
  return outline.find((item) => item.id.toLowerCase() === lower)?.id;
}
