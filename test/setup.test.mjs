import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryDocument } from '../durable-file.mjs';
import { createSetup, setupRefusal } from '../setup.mjs';

function logs() {
    const lines = { access: [], error: [] };
    return { lines, log: { access: message => lines.access.push(message), error: message => lines.error.push(message) } };
}

test('without a file the setup is the defaults, nothing logged and nothing written until a Save', async () => {
    const document = memoryDocument('setup.json');
    const { lines, log } = logs();
    const setup = await createSetup({ document, log });
    assert.deepEqual(setup.body(), { git: 'cli' });
    assert.equal(await document.read(), undefined);
    assert.deepEqual(lines, { access: [], error: [] });
    await setup.save({ git: 'sourcetree' });
    assert.deepEqual(setup.body(), { git: 'sourcetree' });
    assert.equal(await document.read(), '{\n  "git": "sourcetree"\n}\n');
    assert.deepEqual(lines, { access: ['setup.json saved'], error: [] });
    assert.deepEqual((await createSetup({ document, log })).body(), { git: 'sourcetree' });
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
        assert.deepEqual((await createSetup({ document, log })).body(), { git: 'cli' }, content);
        assert.equal(lines.error.length, 1, content);
        assert.match(lines.error[0], line);
        assert.equal(await document.read(), content);
    }
    const { lines, log } = logs();
    const unreadable = { name: 'setup.json', read: async () => { throw new Error('setup.json: cannot be read (denied)'); }, write: async () => {} };
    assert.deepEqual((await createSetup({ document: unreadable, log })).body(), { git: 'cli' });
    assert.deepEqual(lines.error, ['setup.json: cannot be read (denied): the defaults are used']);
});

test('a field missing from the file gets its default without a word, an unknown one is ignored and logged, and goes at the next Save', async () => {
    const quiet = logs();
    assert.deepEqual((await createSetup({ document: memoryDocument('setup.json', '{}'), log: quiet.log })).body(), { git: 'cli' });
    assert.deepEqual(quiet.lines.error, []);
    const document = memoryDocument('setup.json', '{ "git": "sourcetree", "editor": "vim", "__proto__": 1 }');
    const { lines, log } = logs();
    const setup = await createSetup({ document, log });
    assert.deepEqual(setup.body(), { git: 'sourcetree' });
    assert.deepEqual(lines.error, ['setup.json: unknown field "editor", ignored', 'setup.json: unknown field "__proto__", ignored']);
    await setup.save({ git: 'cli' });
    assert.deepEqual(JSON.parse(await document.read()), { git: 'cli' });
});

test('setupRefusal names what is wrong: not an object, an unknown field, a missing one, a value outside its list', () => {
    assert.equal(setupRefusal({ git: 'cli' }), null);
    assert.equal(setupRefusal({ git: 'sourcetree' }), null);
    for (const body of [undefined, null, [], 'cli', 1]) assert.deepEqual(setupRefusal(body), { error: 'The setup must be an object' });
    assert.deepEqual(setupRefusal({ git: 'cli', editor: 'vim' }), { error: 'Unknown field', field: 'editor' });
    assert.deepEqual(setupRefusal(JSON.parse('{ "git": "cli", "__proto__": {} }')), { error: 'Unknown field', field: '__proto__' });
    assert.deepEqual(setupRefusal({ git: 'cli', constructor: 1 }), { error: 'Unknown field', field: 'constructor' });
    assert.deepEqual(setupRefusal({}), { error: 'Missing field', field: 'git' });
    for (const git of ['svn', '', null, ['cli'], 'CLI']) assert.deepEqual(setupRefusal({ git }), { error: 'git must be "cli" or "sourcetree"', field: 'git' });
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
    const first = setup.save({ git: 'sourcetree' });
    const second = setup.save({ git: 'cli' });
    await assert.rejects(first, /disk full/);
    await second;
    assert.deepEqual(written, ['sourcetree', 'cli']);
    await setup.save({ git: 'sourcetree' });
    setup.body().git = 'changed by the caller';
    assert.deepEqual(setup.body(), { git: 'sourcetree' });
    await assert.rejects(setup.save({ git: 'cli' }), /disk full/);
    assert.deepEqual(setup.body(), { git: 'sourcetree' }, 'what the file still holds');
    assert.deepEqual(lines.access, ['setup.json saved', 'setup.json saved']);
});
