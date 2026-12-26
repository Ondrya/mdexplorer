import { describe, expect, it } from 'vitest';
import { findAnchor } from '../../src/markdown/anchors';
import type { OutlineItem } from '../../src/shared/protocol';

const outline: OutlineItem[] = [
  { id: 'введение', text: 'Введение', level: 1 },
  { id: 'setup', text: 'Setup', level: 2 },
  { id: 'setup-1', text: 'Setup', level: 2 },
];

describe('findAnchor', () => {
  it('prefers an exact match', () => {
    expect(findAnchor(outline, 'setup')).toBe('setup');
    expect(findAnchor(outline, 'setup-1')).toBe('setup-1');
  });

  it('falls back to a case-insensitive match', () => {
    expect(findAnchor(outline, 'SETUP')).toBe('setup');
    expect(findAnchor(outline, 'Введение')).toBe('введение');
  });

  it('returns undefined for empty or unknown anchors', () => {
    expect(findAnchor(outline, undefined)).toBeUndefined();
    expect(findAnchor(outline, '')).toBeUndefined();
    expect(findAnchor(outline, 'missing')).toBeUndefined();
  });
});
