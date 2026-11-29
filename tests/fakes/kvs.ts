import { site } from './site';

/** Values are cloned on the way in and out, as the real store serialises them. */
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export const WhereConditions = {
  beginsWith: (value: string) => ({ condition: 'BEGINS_WITH' as const, values: [value] }),
};

/** Prefix query over the fake store, paged two at a time so the cursor path is exercised. */
function query() {
  let prefix = '';
  let from = 0;
  const builder = {
    where(_property: 'key', clause: { values: string[] }) {
      prefix = clause.values[0];
      return builder;
    },
    limit(_n: number) {
      return builder;
    },
    cursor(c: string) {
      from = Number(c);
      return builder;
    },
    async getMany<T>() {
      const all = [...site.kv.entries()].filter(([k]) => k.startsWith(prefix)).sort();
      const page = all.slice(from, from + 2);
      return {
        results: page.map(([key, value]) => ({ key, value: clone(value) as T })),
        nextCursor: from + 2 < all.length ? String(from + 2) : undefined,
      };
    },
  };
  return builder;
}

export const kvs = {
  query,
  async get<T>(key: string): Promise<T | undefined> {
    return clone(site.kv.get(key)) as T | undefined;
  },
  async set(key: string, value: unknown, options?: { keyPolicy?: string }): Promise<void> {
    if (options?.keyPolicy === 'FAIL_IF_EXISTS' && site.kv.has(key)) {
      throw new Error('KEY_ALREADY_EXISTS');
    }
    site.kv.set(key, clone(value));
  },
  async delete(key: string): Promise<void> {
    site.kv.delete(key);
  },
};
