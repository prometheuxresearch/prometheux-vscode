// Read-your-own-writes over VS Code's global storage. No `vscode` import: the unit tests bundle
// this file.
//
// VS Code echoes every write to an extension's global state back to the extension host and
// replaces the whole stored object with the echoed one. An echo of an earlier write that arrives
// after a later update briefly reverts that update, so a read right after writing can see the
// old accounts or the old active account. This wrapper answers with its own last write until
// storage agrees with it, or until `settleMs` passes (another window may legitimately have
// written since).

/** The part of `vscode.Memento` the accounts use. */
export interface MementoLike {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export class SettledMemento implements MementoLike {
  private readonly written = new Map<string, { value: unknown; until: number }>();

  constructor(
    private readonly storage: MementoLike,
    private readonly settleMs = 5_000,
    private readonly now: () => number = Date.now,
  ) {}

  get<T>(key: string): T | undefined;
  get<T>(key: string, defaultValue: T): T;
  get<T>(key: string, defaultValue?: T): T | undefined {
    const stored = this.storage.get<T>(key);
    const own = this.written.get(key);
    if (own && !same(stored, own.value) && this.now() < own.until) return (own.value as T | undefined) ?? defaultValue;
    this.written.delete(key);
    return stored ?? defaultValue;
  }

  async update(key: string, value: unknown): Promise<void> {
    this.written.set(key, { value, until: this.now() + this.settleMs });
    await this.storage.update(key, value);
  }
}
