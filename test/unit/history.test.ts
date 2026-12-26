import { describe, expect, it } from 'vitest';
import { NavigationHistory } from '../../src/viewer/history';

function makeHistory(paths: string[]): NavigationHistory {
  const history = new NavigationHistory();
  for (const path of paths) {
    history.push({ path });
  }
  return history;
}

describe('NavigationHistory', () => {
  it('tracks back/forward availability and positions', () => {
    const history = makeHistory(['a.md', 'b.md', 'c.md']);
    expect(history.current?.path).toBe('c.md');
    expect(history.canGoBack).toBe(true);
    expect(history.canGoForward).toBe(false);

    expect(history.goBack(50)?.path).toBe('b.md');
    expect(history.goForward(10)?.path).toBe('c.md');
    expect(history.goForward(10)).toBeUndefined();
    expect(history.goBack(0)?.path).toBe('b.md');
    expect(history.goBack(0)?.path).toBe('a.md');
    expect(history.goBack(0)).toBeUndefined();
  });

  it('saves the reading position when leaving and restores it when returning', () => {
    const history = makeHistory(['a.md', 'b.md']);
    history.updateScroll(300);
    history.goBack(120); // saves b.md at 120, moves to a.md (top)
    expect(history.current?.path).toBe('a.md');
    expect(history.current?.scrollTop).toBeUndefined();

    history.updateScroll(25);
    history.goForward(40); // saves a.md at 40, moves to b.md
    expect(history.current).toMatchObject({ path: 'b.md', scrollTop: 120 });

    history.goBack(0); // saves b.md at 0, moves to a.md
    expect(history.current).toMatchObject({ path: 'a.md', scrollTop: 40 });
  });

  it('drops forward entries when a new document is opened', () => {
    const history = makeHistory(['a.md', 'b.md', 'c.md']);
    history.goBack(0);
    history.goBack(0);
    history.push({ path: 'd.md' });
    expect(history.canGoBack).toBe(true);
    expect(history.canGoForward).toBe(false);
    expect(history.snapshot()).toEqual({
      entries: [{ path: 'a.md' }, { path: 'd.md' }],
      index: 1,
    });
  });

  it('keeps anchors on entries and trims the forward stack after an anchor jump', () => {
    const history = makeHistory(['a.md', 'b.md']);
    history.goBack(100);
    history.push({ path: 'a.md', anchor: 'setup' });
    expect(history.current).toEqual({ path: 'a.md', anchor: 'setup' });
    expect(history.snapshot().entries).toEqual([{ path: 'a.md' }, { path: 'a.md', anchor: 'setup' }]);
    expect(history.goForward(0)).toBeUndefined();
  });

  it('normalizes scroll values', () => {
    const history = new NavigationHistory();
    history.push({ path: 'a.md', scrollTop: -10 });
    history.updateScroll(Number.NaN);
    expect(history.current?.scrollTop).toBe(0);
    history.updateScroll(Number.POSITIVE_INFINITY);
    expect(history.current?.scrollTop).toBe(0);
    history.updateScroll(12.5);
    expect(history.current?.scrollTop).toBe(12.5);
  });

  it('restores snapshots defensively', () => {
    const history = new NavigationHistory();
    history.restore({
      entries: [
        { path: 'a.md', scrollTop: 10 },
        { path: 'b.md', anchor: 'x' },
      ],
      index: 5,
    });
    expect(history.current).toEqual({ path: 'b.md', anchor: 'x' });
    expect(history.canGoForward).toBe(false);

    history.restore({ entries: [{ path: 'bad' } as never, { path: '' }], index: 0 });
    expect(history.length).toBe(1);
    expect(history.current?.path).toBe('bad');

    history.restore({ entries: [], index: 3 });
    expect(history.current).toBeUndefined();
    expect(history.canGoBack).toBe(false);
    expect(history.canGoForward).toBe(false);
  });
});
