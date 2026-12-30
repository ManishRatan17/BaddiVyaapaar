// Minimal strict ambient declarations for Node 24 built-in test modules
// so `tsc --noEmit` can typecheck `src/**/__tests__/*.test.ts` without installing @types/node.

declare module 'node:test' {
  export function describe(name: string, fn: () => void | Promise<void>): void;
  export function it(name: string, fn: () => void | Promise<void>): void;
}

declare module 'node:assert/strict' {
  interface AssertStrict {
    equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    deepEqual<T>(actual: unknown, expected: T, message?: string): void;
    ok(value: unknown, message?: string): asserts value;
    match(value: string, regexp: RegExp, message?: string): void;
    throws(fn: () => unknown, error?: RegExp | Error | ((err: unknown) => boolean), message?: string): void;
    doesNotThrow(fn: () => unknown, message?: string): void;
    rejects(
      fn: (() => Promise<unknown>) | Promise<unknown>,
      error?: RegExp | Error | ((err: unknown) => boolean),
      message?: string
    ): Promise<void>;
  }
  const assert: AssertStrict;
  export default assert;
}

declare module 'node:sqlite' {
  export interface PreparedStatement {
    run(...params: ReadonlyArray<string | number | bigint | null>): { changes: number };
    all(...params: ReadonlyArray<string | number | bigint | null>): unknown[];
    get(...params: ReadonlyArray<string | number | bigint | null>): unknown;
  }

  export class DatabaseSync {
    constructor(location: string);
    exec(sql: string): void;
    prepare(sql: string): PreparedStatement;
    close(): void;
  }
}
