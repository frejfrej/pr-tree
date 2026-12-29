import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryDocument } from '../durable-file.mjs';
import { createSetup, setupRefusal } from '../setup.mjs';
import { defaultSetup } from '../public/setup-rules.mjs';

const setupWith = changes => ({ ...defaultSetup, ...changes });

function logs() {
    const lines = { access: [], error: [] };
    return { lines, log: { access: message => lines.access.push(message), error: message => lines.error.push(message) } };
}

test('without a file the setup is the defaults, nothing logged and nothing written until a Save', async () => {
    const document = memoryDocument('setup.json');
    const { lines, log } = logs();
    const setup = await createSetup({ document, log });
    assert.deepEqual(setup.body(), defaultSetup);
    assert.equal(await document.read(), undefined);
    assert.deepEqual(lines, { access: [], error: [] });
    await setup.save(setupWith({ git: 'sourcetree' }));
    assert.deepEqual(setup.body(), setupWith({ git: 'sourcetree' }));
    assert.deepEqual(JSON.parse(await document.read()), setupWith({ git: 'sourcetree' }));
    assert.deepEqual(lines, { access: ['setup.json saved'], error: [] });
    assert.deepEqual((await createSetup({ document, log })).body(), setupWith({ git: 'sourcetree' }));
});

test('a setup.json that cannot be read or holds no setup never stops the start: the defaults, logged, the file left as it is (ruling 11)', async () => {
    for (const [content, line] of [
        ['{ "git": ', /^setup\.json: not JSON \(.+\): the defaults are used$/],
        // the parser quotes the file, line breaks included: the log keeps one line
        ['{\n  "git": cli\n}\n', /^setup\.json: not JSON \([^\n]+\): the defaults are used$/],
        ['null', /^setup\.json: not an object: the defaults are used$/],
        ['[]', /^setup\.json: not an object: the defaults are used$/],
        ['{ "git": "svn" }', /^setup\.json: git must be "cli" or "sourcetree": its default is used$/],
        ['{ "git": ["cli"] }', /^setup\.json: git must be "cli" or "sourcetree": its default is used$/]
    ]) {
        const document = memoryDocument('setup.json', content);
        const { lines, log } = logs();
        assert.deepEqual((await createSetup({ document, log })).body(), defaultSetup, content);
        assert.equal(lines.error.length, 1, content);
        assert.match(lines.error[0], line);
        assert.equal(await document.read(), content);
    }
    const { lines, log } = logs();
    const unreadable = { name: 'setup.json', read: async () => { throw new Error('setup.json: cannot be read (denied)'); }, write: async () => {} };
    assert.deepEqual((await createSetup({ document: unreadable, log })).body(), defaultSetup);
    assert.deepEqual(lines.error, ['setup.json: cannot be read (denied): the defaults are used']);
});

test('a field missing from the file gets its default without a word, an unknown one is ignored and logged, and goes at the next Save', async () => {
    const quiet = logs();
    assert.deepEqual((await createSetup({ document: memoryDocument('setup.json', '{}'), log: quiet.log })).body(), defaultSetup);
    // PR 1's file: what it lacks gets the default
    assert.deepEqual((await createSetup({ document: memoryDocument('setup.json', '{ "git": "sourcetree" }'), log: quiet.log })).body(), setupWith({ git: 'sourcetree' }));
    assert.deepEqual(quiet.lines.error, []);
    const document = memoryDocument('setup.json', '{ "git": "sourcetree", "editor": "vim", "__proto__": 1 }');
    const { lines, log } = logs();
    const setup = await createSetup({ document, log });
    assert.deepEqual(setup.body(), setupWith({ git: 'sourcetree' }));
    assert.deepEqual(lines.error, ['setup.json: unknown field "editor", ignored', 'setup.json: unknown field "__proto__", ignored']);
    await setup.save(defaultSetup);
    assert.deepEqual(JSON.parse(await document.read()), defaultSetup);
});

test('setupRefusal names what is wrong: not an object, an unknown field, a missing one, a value outside its list', () => {
    assert.equal(setupRefusal(defaultSetup), null);
    assert.equal(setupRefusal(setupWith({ git: 'sourcetree' })), null);
    for (const body of [undefined, null, [], 'cli', 1]) assert.deepEqual(setupRefusal(body), { error: 'The setup must be an object' });
    assert.deepEqual(setupRefusal({ git: 'cli', editor: 'vim' }), { error: 'Unknown field', field: 'editor' });
    assert.deepEqual(setupRefusal(JSON.parse('{ "git": "cli", "__proto__": {} }')), { error: 'Unknown field', field: '__proto__' });
    assert.deepEqual(setupRefusal({ git: 'cli', constructor: 1 }), { error: 'Unknown field', field: 'constructor' });
    assert.deepEqual(setupRefusal({}), { error: 'Missing field', field: 'git' });
    assert.deepEqual(setupRefusal({ git: 'cli' }), { error: 'Missing field', field: 'claude' });
    for (const git of ['svn', '', null, ['cli'], 'CLI']) assert.deepEqual(setupRefusal(setupWith({ git })), { error: 'git must be "cli" or "sourcetree"', field: 'git' });
});

test('two Saves at once are written one after the other; one that fails rejects, changes nothing and does not hold the next', async () => {
    const written = [];
    let running = 0;
    const document = {
        name: 'setup.json',
        read: async () => undefined,
        write: async text => {
            assert.equal(++running, 1, 'one write at a time');
            await new Promise(resolve => setImmediate(resolve));
            running--;
            written.push(JSON.parse(text).git);
            if (written.length === 1 || written.length === 4) throw new Error('disk full');
        }
    };
    const { lines, log } = logs();
    const setup = await createSetup({ document, log });
    const first = setup.save(setupWith({ git: 'sourcetree' }));
    const second = setup.save(defaultSetup);
    await assert.rejects(first, /disk full/);
    await second;
    assert.deepEqual(written, ['sourcetree', 'cli']);
    await setup.save(setupWith({ git: 'sourcetree' }));
    setup.body().git = 'changed by the caller';
    assert.deepEqual(setup.body(), setupWith({ git: 'sourcetree' }));
    await assert.rejects(setup.save(defaultSetup), /disk full/);
    assert.deepEqual(setup.body(), setupWith({ git: 'sourcetree' }), 'what the file still holds');
    assert.deepEqual(lines.access, ['setup.json saved', 'setup.json saved']);
});

const pathRule = 'an absolute path, not a network path, without ".." nor invisible characters';

test('setupRefusal, field by field: Claude, the prompt, the clones (#172)', () => {
    for (const changes of [
        { claude: 'desktop' }, { claude: 'cli' }, { prompt: 'x'.repeat(4000) }, { prompt: '😀' }, { clonesFolder: 'C:\\dev' }, { clonesFolder: '/' },
        { clonePaths: { 'products.web.oslc': '/dev/oslc', constructor: 'D:\\x' } }, { clonePaths: JSON.parse('{ "__proto__": "/x" }') }
    ]) assert.equal(setupRefusal(setupWith(changes)), null, JSON.stringify(changes).slice(0, 80));
    const refused = (field, values, expected) => {
        for (const value of values) {
            assert.deepEqual(setupRefusal(setupWith({ [field]: value })), { error: `${field} must be ${expected}`, field }, JSON.stringify(value)?.slice(0, 80));
        }
    };
    refused('claude', ['code', '', null, ['cli']], '"none", "desktop" or "cli"');
    // half a surrogate pair: encodeURIComponent throws on it
    refused('prompt', ['', ' \n\t', 'x'.repeat(4001), 'a\ud800b', null, 1], 'a text of 4,000 characters at most, not blank');
    refused('clonesFolder', ['dev', '\\\\server\\share', '/a/../b', ' ', null], `"" or ${pathRule}`);
    refused('clonePaths', [null, [], '/dev', { 'a/b': '/x' }, { '..': '/x' }, { repo: '' }, { repo: 'dev' }, { repo: null }, JSON.parse('{ "__proto__": "dev" }')],
        `a path by repository name, each ${pathRule}`);
});

test('a setup.json with invalid clones keeps the valid ones: each entry left out is logged, a clonePaths that is no object gets the default (#172)', async () => {
    const content = '{ "claude": "cli", "clonesFolder": "dev", "clonePaths": { "good": "/dev/good", "bad": "dev", "a/b": "/x", "__proto__": "/dev/proto" } }';
    const { lines, log } = logs();
    const setup = await createSetup({ document: memoryDocument('setup.json', content), log });
    assert.deepEqual(setup.body(), setupWith({ claude: 'cli', clonePaths: JSON.parse('{ "good": "/dev/good", "__proto__": "/dev/proto" }') }));
    assert.deepEqual(Object.keys(setup.body().clonePaths), ['good', '__proto__']);
    assert.deepEqual(lines.error, [
        `setup.json: clonesFolder must be "" or ${pathRule}: its default is used`,
        'setup.json: clonePaths: "bad" left out: its name or its path is not valid',
        'setup.json: clonePaths: "a/b" left out: its name or its path is not valid'
    ]);
    const list = logs();
    assert.deepEqual((await createSetup({ document: memoryDocument('setup.json', '{ "clonePaths": [] }'), log: list.log })).body(), defaultSetup);
    assert.deepEqual(list.lines.error, [`setup.json: clonePaths must be a path by repository name, each ${pathRule}: its default is used`]);
});

test('the setup given out is a copy, its clone paths included; a repository named __proto__ survives a Save (#172)', async () => {
    const document = memoryDocument('setup.json');
    const setup = await createSetup({ document, log: logs().log });
    setup.body().clonePaths.repo = '/changed/by/the/caller';
    assert.deepEqual(setup.body(), defaultSetup);
    assert.deepEqual(defaultSetup.clonePaths, {});
    await setup.save(setupWith({ clonePaths: JSON.parse('{ "__proto__": "/dev/proto" }') }));
    assert.deepEqual(Object.entries(setup.body().clonePaths), [['__proto__', '/dev/proto']]);
    assert.deepEqual(Object.entries(JSON.parse(await document.read()).clonePaths), [['__proto__', '/dev/proto']]);
});
