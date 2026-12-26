export interface HistoryEntry {
  path: string;
  anchor?: string;
  scrollTop?: number;
}

export interface HistorySnapshot {
  entries: HistoryEntry[];
  index: number;
}

function cloneEntry(entry: HistoryEntry): HistoryEntry {
  const copy: HistoryEntry = { path: entry.path };
  if (entry.anchor !== undefined) {
    copy.anchor = entry.anchor;
  }
  if (entry.scrollTop !== undefined) {
    copy.scrollTop = entry.scrollTop;
  }
  return copy;
}

function normalizeScroll(scrollTop: number): number | undefined {
  return Number.isFinite(scrollTop) ? Math.max(0, scrollTop) : undefined;
}

/**
 * Navigation history for the viewer. The current entry doubles as the reading-position
 * record: before any move its scrollTop is updated from the webview.
 */
export class NavigationHistory {
  private entries: HistoryEntry[] = [];
  private index = -1;

  get current(): HistoryEntry | undefined {
    return this.index >= 0 ? this.entries[this.index] : undefined;
  }

  get canGoBack(): boolean {
    return this.index > 0;
  }

  get canGoForward(): boolean {
    return this.index >= 0 && this.index < this.entries.length - 1;
  }

  get length(): number {
    return this.entries.length;
  }

  push(entry: HistoryEntry): HistoryEntry {
    const next = cloneEntry(entry);
    next.scrollTop = normalizeScroll(entry.scrollTop ?? Number.NaN);
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push(next);
    this.index = this.entries.length - 1;
    return next;
  }

  updateScroll(scrollTop: number): void {
    const normalized = normalizeScroll(scrollTop);
    const current = this.current;
    if (current && normalized !== undefined) {
      current.scrollTop = normalized;
    }
  }

  goBack(scrollTop: number): HistoryEntry | undefined {
    if (!this.canGoBack) {
      return undefined;
    }
    this.updateScroll(scrollTop);
    this.index -= 1;
    return this.current;
  }

  goForward(scrollTop: number): HistoryEntry | undefined {
    if (!this.canGoForward) {
      return undefined;
    }
    this.updateScroll(scrollTop);
    this.index += 1;
    return this.current;
  }

  snapshot(): HistorySnapshot {
    return this.entries.map(cloneEntry).reduce<HistorySnapshot>(
      (acc, entry) => {
        acc.entries.push(entry);
        return acc;
      },
      { entries: [], index: this.index },
    );
  }

  restore(snapshot: HistorySnapshot): void {
    const entries = Array.isArray(snapshot.entries)
      ? snapshot.entries.filter((entry) => typeof entry?.path === 'string' && entry.path.length > 0).map(cloneEntry)
      : [];
    this.entries = entries;
    const maxIndex = entries.length - 1;
    this.index = Math.min(Math.max(Number.isInteger(snapshot.index) ? snapshot.index : -1, -1), maxIndex);
    if (entries.length === 0) {
      this.index = -1;
    }
  }
}
