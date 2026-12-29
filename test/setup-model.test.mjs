/**
 * The setup's pure parts (public/setup-model.js): the unsaved summary of the
 * "Your setup" tab and what a Save says (#171).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupUnsavedSummary, isSetupUnsaved, setupSavedText } from '../public/setup-model.js';
import { defaultSetup } from '../public/setup-rules.mjs';

test('the unsaved summary names what changed, and what a Save says (#171)', () => {
    const saved = { ...defaultSetup };
    const sourcetree = { ...defaultSetup, git: 'sourcetree' };
    assert.deepEqual([setupUnsavedSummary(saved, { ...saved }), isSetupUnsaved(saved, { ...saved })], ['No unsaved change', false]);
    assert.deepEqual([setupUnsavedSummary(saved, sourcetree), isSetupUnsaved(saved, sourcetree)], ['1 unsaved change: the Git tool', true]);
    assert.equal(setupSavedText(new Date(2026, 11, 29, 9, 5)), 'Saved at 09:05: your setup. Dashboard tabs already open follow once reloaded.');
});
