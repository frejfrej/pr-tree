import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeFileDurably } from '../durable-file.mjs';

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
