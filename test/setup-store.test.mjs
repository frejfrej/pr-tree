/**
 * The setup kept by the browser (public/setup-store.js), on a fake localStorage.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SETUP_STORAGE_KEY, readSetup, saveSetup } from '../public/setup-store.js';
import { defaultSetup } from '../public/setup-rules.js';

function withLocalStorage(t, storage) {
    const previous = globalThis.localStorage;
    t.after(() => { globalThis.localStorage = previous; });
    globalThis.localStorage = storage;
}

const storageOf = map => ({ getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)) });

test('each browser keeps its own setup: the defaults until a Save, then what was saved, whole', t => {
    const [mine, theirs] = [new Map(), new Map()];
    withLocalStorage(t, storageOf(mine));
    assert.deepEqual(readSetup(), defaultSetup);
    assert.equal(mine.size, 0, 'reading writes nothing');
    const setup = { git: 'sourcetree', claude: 'cli', prompt: 'Review {pullRequest}', clonesFolder: 'C:\\dev', clonePaths: JSON.parse('{ "repo": "/dev/repo", "__proto__": "/dev/proto" }') };
    assert.equal(saveSetup(setup), null);
    assert.deepEqual([...mine.keys()], [SETUP_STORAGE_KEY]);
    assert.deepEqual(readSetup(), setup);
    assert.deepEqual(Object.keys(readSetup().clonePaths), ['repo', '__proto__']);
    globalThis.localStorage = storageOf(theirs);
    assert.deepEqual(readSetup(), defaultSetup);
});

test('a setup not valid is refused and what was kept stays', t => {
    const map = new Map();
    withLocalStorage(t, storageOf(map));
    saveSetup({ ...defaultSetup, git: 'sourcetree' });
    const kept = map.get(SETUP_STORAGE_KEY);
    assert.match(saveSetup({ ...defaultSetup, clonesFolder: 'dev' }), /^clonesFolder must be "" or an absolute path/);
    assert.equal(map.get(SETUP_STORAGE_KEY), kept);
});

test('a storage that is blocked or full: the defaults or what was kept are read, and a Save says it was not kept', t => {
    const blocked = () => { throw new Error('SecurityError'); };
    withLocalStorage(t, { getItem: blocked, setItem: blocked });
    assert.deepEqual(readSetup(), defaultSetup);
    assert.match(saveSetup(defaultSetup), /^this browser does not let the dashboard keep data/);
    const text = JSON.stringify({ ...defaultSetup, git: 'sourcetree' });
    globalThis.localStorage = { getItem: () => text, setItem: blocked };
    assert.match(saveSetup(defaultSetup), /^this browser does not let/);
    assert.equal(readSetup().git, 'sourcetree');
});
