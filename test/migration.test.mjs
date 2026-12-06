/**
 * The export of the server's state for a migration and the reading of an
 * import against the catalogue's names (migration.mjs, #164): nothing unknown
 * kept, the file's dates as the server keeps them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildExport, isExportEnvelope, readImport } from '../migration.mjs';

const now = Date.parse('2026-12-06T12:00:00.000Z');
const known = { repositories: new Set(['products.oslc', 'products.web.oslc']), jiraProjects: new Set(['PRDOSLC', 'WEBCMN']), ruleVersion: 2, now };
const envelope = (fields = {}) => ({ format: 'pr-tree-export', version: 1, exportedAt: '2026-12-06T10:00:00.000Z', tracked: {}, ...fields });

test('buildExport: the tracked sets, the mappings and the SYNC results of the rule version, nothing else', () => {
    assert.deepEqual(buildExport({
        tracked: { repositories: ['products.oslc'], jiraProjects: ['PRDOSLC'], mappings: new Map([['products.oslc', { jiraProjects: ['PRDOSLC'], updatedAt: '2026-12-05T20:51:29.256Z' }], ['products.web.oslc', { jiraProjects: [] }]]) },
        syncResults: { 'products.oslc/8e28849851c5..9ada47928d0e': { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z' } },
        ruleVersion: 2,
        now: new Date('2026-12-06T10:00:00.000Z')
    }), {
        format: 'pr-tree-export', version: 1, exportedAt: '2026-12-06T10:00:00.000Z',
        tracked: { repositories: ['products.oslc'], jiraProjects: ['PRDOSLC'], mappings: { 'products.oslc': { jiraProjects: ['PRDOSLC'], updatedAt: '2026-12-05T20:51:29.256Z' }, 'products.web.oslc': { jiraProjects: [] } } },
        syncResults: { conflictRuleVersion: 2, entries: { 'products.oslc/8e28849851c5..9ada47928d0e': { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z' } } }
    });
});

test('isExportEnvelope: an export, its optional parts absent; not a tracked.json, a sync-cache.json, a list, another format or version', () => {
    assert.equal(isExportEnvelope(envelope()), true);
    assert.equal(isExportEnvelope(envelope({ tracked: { repositories: [], jiraProjects: [], mappings: {} }, syncResults: { conflictRuleVersion: 2, entries: {} } })), true);
    for (const body of [
        null, [], 'x', {},
        { version: 1, repositories: [], jiraProjects: [], mappings: {} },
        { version: 1, entries: {} },
        envelope({ format: 'other' }), envelope({ version: 2 }), envelope({ tracked: [] }), envelope({ tracked: null }),
        envelope({ tracked: { repositories: 'products.oslc' } }), envelope({ tracked: { mappings: [] } }),
        envelope({ syncResults: { entries: {} } }), envelope({ syncResults: { conflictRuleVersion: '2', entries: {} } }), envelope({ syncResults: { conflictRuleVersion: 2, entries: [] } })
    ]) {
        assert.equal(isExportEnvelope(body), false, JSON.stringify(body));
    }
});

test('readImport keeps the names the catalogue lists and drops the rest: tracked names, mappings and their keys, hostile names included (#105)', () => {
    const body = JSON.parse(JSON.stringify(envelope({ tracked: {
        repositories: ['products.web.oslc', 'products.oslc', 'products.gone', 'constructor', '__proto__', '../products.oslc', 7, 'products.oslc'],
        jiraProjects: ['WEBCMN', 'GONE', 'toString', null],
        mappings: {
            'products.oslc': { jiraProjects: ['PRDOSLC', 'NOPE', 'constructor'], updatedAt: '2026-12-01T00:00:00.000Z' },
            'products.web.oslc': { jiraProjects: ['WEBCMN'], updatedAt: 'not a date' },
            'products.gone': { jiraProjects: ['PRDOSLC'] },
            'toString': { jiraProjects: [] },
            'products.oslc.x': 'not an object'
        }
    } })).replace('"toString":{', '"__proto__":{"jiraProjects":[]},"toString":{'));
    const read = readImport(body, known);
    assert.deepEqual(read.tracked, { repositories: ['products.oslc', 'products.web.oslc'], jiraProjects: ['WEBCMN'] });
    assert.deepEqual(read.unknown, { repositories: ['../products.oslc', '__proto__', 'constructor', 'products.gone'], jiraProjects: ['GONE', 'toString'] });
    assert.deepEqual([...read.mappings], [
        ['products.oslc', { jiraProjects: ['PRDOSLC'], updatedAt: '2026-12-01T00:00:00.000Z' }],
        ['products.web.oslc', { jiraProjects: ['WEBCMN'] }]
    ]);
    assert.equal(read.mappingsDropped, 4);
});

test('readImport keeps the SYNC results of the rule version, of a known repository, of either stored shape, within 90 days, and only their known fields', () => {
    const entries = {
        'products.oslc/aaaaaaa..bbbbbbb': { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z', extra: 'dropped field' },
        'products.oslc/ccccccc..ddddddd': { conflicts: true, files: ['a.js'], reason: 'too many files to check (300)', computedAt: '2026-12-01T00:00:00.000Z' },
        'products.web.oslc/eeeeeee..fffffff': { error: true, reason: 'too many files to check (300)', computedAt: '2026-12-01T00:00:00.000Z' },
        'products.gone/aaaaaaa..bbbbbbb': { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z' },
        'constructor/aaaaaaa..bbbbbbb': { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z' },
        'products.oslc/xyz..bbbbbbb': { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z' },
        'products.oslc/1111111..2222222': { conflicts: 'no', computedAt: '2026-12-01T00:00:00.000Z' },
        'products.oslc/3333333..4444444': { conflicts: false, files: [7], computedAt: '2026-12-01T00:00:00.000Z' },
        'products.oslc/5555555..6666666': { error: true, computedAt: '2026-12-01T00:00:00.000Z' },
        'products.oslc/7777777..8888888': { conflicts: false, computedAt: '2026-08-01T00:00:00.000Z' },
        'products.oslc/9999999..aaaaaaa': { conflicts: false },
        'products.oslc/bbbbbbb..ccccccc': 'not an object'
    };
    const read = readImport(envelope({ syncResults: { conflictRuleVersion: 2, entries } }), known);
    assert.deepEqual([...read.syncEntries], [
        ['products.oslc/aaaaaaa..bbbbbbb', { conflicts: false, computedAt: '2026-12-01T00:00:00.000Z' }],
        ['products.oslc/ccccccc..ddddddd', { conflicts: true, files: ['a.js'], reason: 'too many files to check (300)', computedAt: '2026-12-01T00:00:00.000Z' }],
        ['products.web.oslc/eeeeeee..fffffff', { error: true, reason: 'too many files to check (300)', computedAt: '2026-12-01T00:00:00.000Z' }]
    ]);
    assert.equal(read.syncDropped, 9);
    const older = readImport(envelope({ syncResults: { conflictRuleVersion: 1, entries } }), known);
    assert.deepEqual([older.syncEntries.size, older.syncDropped], [0, 12], 'another rule version: every result dropped');
    const bare = readImport(envelope(), known);
    assert.deepEqual([bare.syncEntries.size, bare.syncDropped, bare.mappings.size, bare.mappingsDropped], [0, 0, 0, 0], 'the optional parts absent');
});

test('readImport writes the file\'s dates as ISO 8601, a date after now as now, then applies the 90 days; a date that does not parse leaves a mapping undated and drops a SYNC result (#164)', () => {
    const read = readImport(envelope({
        tracked: { mappings: {
            'products.oslc': { jiraProjects: ['PRDOSLC'], updatedAt: '2026-12-01' },
            'products.web.oslc': { jiraProjects: ['WEBCMN'], updatedAt: '2030-01-01T00:00:00.000Z' }
        } },
        syncResults: { conflictRuleVersion: 2, entries: {
            'products.oslc/aaaaaaa..bbbbbbb': { conflicts: false, computedAt: '2026-12-01T10:00:00+02:00' },
            'products.oslc/ccccccc..ddddddd': { conflicts: false, computedAt: '2031-05-05T00:00:00.000Z' },
            'products.oslc/eeeeeee..fffffff': { conflicts: false, computedAt: 'yesterday' },
            'products.oslc/1111111..2222222': { conflicts: false, computedAt: 1764979200000 }
        } }
    }), known);
    assert.deepEqual([...read.mappings], [
        ['products.oslc', { jiraProjects: ['PRDOSLC'], updatedAt: '2026-12-01T00:00:00.000Z' }],
        ['products.web.oslc', { jiraProjects: ['WEBCMN'], updatedAt: '2026-12-06T12:00:00.000Z' }]
    ]);
    assert.deepEqual([...read.syncEntries], [
        ['products.oslc/aaaaaaa..bbbbbbb', { conflicts: false, computedAt: '2026-12-01T08:00:00.000Z' }],
        ['products.oslc/ccccccc..ddddddd', { conflicts: false, computedAt: '2026-12-06T12:00:00.000Z' }]
    ]);
    assert.equal(read.syncDropped, 2);
});
