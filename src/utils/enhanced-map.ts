export class EnhancedMap<Key, Value> implements Map<Key, Value> {
  private cache: Map<Key, Value>;

  constructor(initial?: Array<[Key, Value]>) {
    this.cache = new Map(initial);
  }

  [Symbol.iterator]() {
    return this.cache.entries();
  }

  get [Symbol.toStringTag]() {
    return String(this.cache);
  }

  clear(): void {
    this.cache.clear();
  }

  delete(key: Key): boolean {
    return this.cache.delete(key);
  }

  entries(): MapIterator<[Key, Value]> {
    return this.cache.entries();
  }

  forEach(
    callback: (value: Value, key: Key, map: Map<Key, Value>) => void,
    thisArg?: any,
  ): void {
    return this.cache.forEach(callback, thisArg);
  }

  get(key: Key): Value {
    const value = this.cache.get(key);
    if (value === undefined) {
      throw new RangeError(`"EnhancedMap" does not have key ${key}`);
    }
    return value;
  }

  getOrInsert(key: Key, defaultValue: Value): Value {
    return this.cache.getOrInsert(key, defaultValue);
  }

  getOrInsertComputed(key: Key, callback: (key: Key) => Value): Value {
    return this.cache.getOrInsertComputed(key, callback);
  }

  has(key: Key): boolean {
    return this.cache.has(key);
  }

  keys(): MapIterator<Key> {
    return this.cache.keys();
  }

  set(key: Key, value: Value): this {
    this.cache.set(key, value);
    return this;
  }

  get size(): number {
    return this.cache.size;
  }

  values(): MapIterator<Value> {
    return this.cache.values();
  }
}
