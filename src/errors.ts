/** Every user-facing error says: what is wrong -> why -> how to fix it. */
export class DemoError extends Error {
  constructor(
    public readonly problem: string,
    public readonly reason: string,
    public readonly fix: string,
    public readonly exitCode = 1,
  ) {
    super(problem);
    this.name = 'DemoError';
  }

  format(): string {
    return `✗ ${this.problem}\n  Why: ${this.reason}\n  Fix: ${this.fix}`;
  }
}

export function formatPath(path: ReadonlyArray<PropertyKey>): string {
  let out = '';
  for (const p of path) {
    out += typeof p === 'number' ? `[${p}]` : out ? `.${String(p)}` : String(p);
  }
  return out || '(root)';
}
