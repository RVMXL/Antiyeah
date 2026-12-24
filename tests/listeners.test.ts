import { describe, expect, it } from 'vitest';
import { ListenerSet } from '../src/net/listeners';

describe('ListenerSet', () => {
  it('fires every registered handler, not only the last one', () => {
    const set = new ListenerSet<(n: number) => void>();
    const seen: string[] = [];
    set.add((n) => seen.push(`a${n}`));
    set.add((n) => seen.push(`b${n}`));
    set.fire(1);
    const c = (n: number): void => {
      seen.push(`c${n}`);
    };
    set.add(c);
    set.add(c); // the same function is registered once
    set.fire(2);
    expect(seen).toEqual(['a1', 'b1', 'a2', 'b2', 'c2']);
  });
});
