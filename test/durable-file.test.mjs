import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeFileDurably, fileDocument, memoryDocument } from '../durable-file.mjs';

function directory(t) {
    const created = mkdtempSync(path.join(tmpdir(), 'pr-tree-durable-'));
    t.after(() => rmSync(created, { recursive: true, force: true }));
    return created;
}

test('writeFileDurably replaces the file and leaves no temporary file', async t => {
    const folder = directory(t);
    const filePath = path.join(folder, 'state.json');
    writeFileSync(filePath, 'old');
    await writeFileDurably(filePath, 'new');
    assert.equal(readFileSync(filePath, 'utf8'), 'new');
    assert.deepEqual(readdirSync(folder), ['state.json']);
});

test('a failed rename keeps the old file, removes the temporary file and rejects', async t => {
    const folder = directory(t);
    const filePath = path.join(folder, 'state.json');
    writeFileSync(filePath, 'old');
    const fileSystem = { ...fsPromises, rename: async () => { throw new Error('disk full'); } };
    await assert.rejects(writeFileDurably(filePath, 'new', { fileSystem }), /disk full/);
    assert.equal(readFileSync(filePath, 'utf8'), 'old');
    assert.deepEqual(readdirSync(folder), ['state.json']);
});

test('fileDocument reads and writes a file: missing it is undefined, unreadable it throws the caller\'s error, and what a stopped process left is removed', async t => {
    const folder = directory(t);
    const filePath = path.join(folder, 'state.json');
    // 2 ** 30: above every pid the systems give
    writeFileSync(`${filePath}.${2 ** 30}.tmp`, 'left by a stopped process');
    const document = fileDocument(filePath);
    assert.deepEqual(readdirSync(folder), []);
    assert.equal(document.name, 'state.json');
    assert.equal(await document.read(), undefined);
    await document.write('content');
    assert.equal(await document.read(), 'content');
    const fileSystem = { ...fsPromises, readFile: async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); } };
    await assert.rejects(fileDocument(filePath, { fileSystem }).read(), { name: 'Error', message: 'state.json: cannot be read (denied)' });
    await assert.rejects(fileDocument(filePath, { fileSystem, readError: message => new RangeError(message) }).read(), RangeError);
});

test('memoryDocument holds its text, undefined until a write', async () => {
    const document = memoryDocument('the fixture setup');
    assert.deepEqual([document.name, await document.read()], ['the fixture setup', undefined]);
    await document.write('content');
    assert.equal(await document.read(), 'content');
    assert.equal(await memoryDocument('other', 'initial').read(), 'initial');
});
