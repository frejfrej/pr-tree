import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readStorage, writeStorage, removeStorage, storageKeys, readSessionStorage, writeSessionStorage, takeSessionStorage } from '../public/local-storage.js';

function withLocalStorage(t, storage) {
    const previous = globalThis.localStorage;
    t.after(() => { globalThis.localStorage = previous; });
    globalThis.localStorage = storage;
}

test('readStorage, writeStorage and removeStorage go to localStorage', t => {
    const map = new Map();
    withLocalStorage(t, { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key) });
    assert.equal(readStorage('prTree.theme'), null);
    writeStorage('prTree.theme', 'dark');
    assert.equal(readStorage('prTree.theme'), 'dark');
    removeStorage('prTree.theme');
    assert.equal(readStorage('prTree.theme'), null);
});

test('a storage that throws (private window, blocked site data, quota) reads as nothing and fails nothing', t => {
    const blocked = () => { throw new Error('SecurityError'); };
    withLocalStorage(t, { getItem: blocked, setItem: blocked, removeItem: blocked });
    assert.equal(readStorage('prTree.theme'), null);
    assert.doesNotThrow(() => writeStorage('prTree.theme', 'dark'));
    assert.doesNotThrow(() => removeStorage('prTree.theme'));
});

test('no localStorage at all (node, a sandboxed frame): the same', t => {
    withLocalStorage(t, undefined);
    delete globalThis.localStorage;
    assert.equal(readStorage('prTree.theme'), null);
    assert.doesNotThrow(() => writeStorage('prTree.theme', 'dark'));
    assert.doesNotThrow(() => removeStorage('prTree.theme'));
});

test('storageKeys lists the keys with a prefix, none when the storage throws', t => {
    const store = new Map([['prTree.collapsed.SECOLLAB', '{}'], ['prTree.collapsed.OSLC', '{}'], ['prTree.theme', 'dark']]);
    withLocalStorage(t, { get length() { return store.size; }, key: index => [...store.keys()][index] ?? null });
    assert.deepEqual(storageKeys('prTree.collapsed.').sort(), ['prTree.collapsed.OSLC', 'prTree.collapsed.SECOLLAB']);
    globalThis.localStorage = { get length() { throw new Error('blocked'); } };
    assert.deepEqual(storageKeys('prTree.collapsed.'), []);
});

test('readSessionStorage and writeSessionStorage go to the tab\'s sessionStorage, and never throw (#160)', t => {
    const previous = globalThis.sessionStorage;
    t.after(() => { globalThis.sessionStorage = previous; });
    const map = new Map();
    globalThis.sessionStorage = { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)) };
    assert.equal(readSessionStorage('prTree.dashboardView'), null);
    writeSessionStorage('prTree.dashboardView', 'http://localhost:3000/?repository=products.oslc');
    assert.equal(readSessionStorage('prTree.dashboardView'), 'http://localhost:3000/?repository=products.oslc');
    const blocked = () => { throw new Error('SecurityError'); };
    globalThis.sessionStorage = { getItem: blocked, setItem: blocked };
    assert.equal(readSessionStorage('prTree.dashboardView'), null);
    assert.doesNotThrow(() => writeSessionStorage('prTree.dashboardView', 'x'));
    delete globalThis.sessionStorage;
    assert.equal(readSessionStorage('prTree.dashboardView'), null);
});

test('takeSessionStorage reads an entry once: the value, then null; null and no throw when storage is blocked or absent (#164)', t => {
    const previous = globalThis.sessionStorage;
    t.after(() => { globalThis.sessionStorage = previous; });
    const map = new Map([['prTree.savedNotice', 'Saved at 14:32']]);
    globalThis.sessionStorage = { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key) };
    assert.equal(takeSessionStorage('prTree.savedNotice'), 'Saved at 14:32');
    assert.equal(takeSessionStorage('prTree.savedNotice'), null);
    const blocked = () => { throw new Error('SecurityError'); };
    globalThis.sessionStorage = { getItem: blocked, setItem: blocked, removeItem: blocked };
    assert.equal(takeSessionStorage('prTree.savedNotice'), null);
    delete globalThis.sessionStorage;
    assert.equal(takeSessionStorage('prTree.savedNotice'), null);
});
