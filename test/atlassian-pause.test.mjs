import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readProjectResponse, pauseEndAfter, parsePauseEnd, formatPauseEnd, pausedStateText, failedDuringPauseText, pauseIndicatorText, pauseIndicatorTitle } from '../public/atlassian-pause.js';

const response = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

test('a successful response gives its data', async () => {
    assert.deepEqual(await readProjectResponse(response(200, { dataHash: 'abc' })), { data: { dataHash: 'abc' } });
    assert.deepEqual(await readProjectResponse(response(200, { dataHash: 'abc', rateLimitedUntil: null })), { data: { dataHash: 'abc', rateLimitedUntil: null } });
});

test('cached data served during a pause comes with the end of the pause', async () => {
    const body = { dataHash: 'abc', rateLimitedUntil: '2026-10-11T10:10:00.000Z' };
    assert.deepEqual(await readProjectResponse(response(200, body)), { data: body, pausedUntil: Date.parse('2026-10-11T10:10:00.000Z') });
});

test('a 503 with the end of the pause gives that end as epoch ms', async () => {
    const result = await readProjectResponse(response(503, { error: 'paused', rateLimitedUntil: '2026-10-11T10:10:00.000Z' }));
    assert.deepEqual(result, { pausedUntil: Date.parse('2026-10-11T10:10:00.000Z') });
});

test('a 503 without a readable end, or that is not JSON, is an ordinary failure', async () => {
    assert.deepEqual(await readProjectResponse(response(503, { error: 'paused' })), {});
    // The pause ended while the build was waiting
    assert.deepEqual(await readProjectResponse(response(503, { error: 'paused', rateLimitedUntil: null })), {});
    assert.deepEqual(await readProjectResponse(response(503, { rateLimitedUntil: 'soon' })), {});
    assert.deepEqual(await readProjectResponse(response(503, 'Service Unavailable')), {});
});

test('any other failure gives neither data nor a pause', async () => {
    assert.deepEqual(await readProjectResponse(response(500, 'Internal Server Error')), {});
    assert.deepEqual(await readProjectResponse(response(404, { error: 'Project not found', rateLimitedUntil: '2026-10-11T10:10:00.000Z' })), {});
});

test('the pause after an answer: its end, none after data without one, the same after a failure', () => {
    const end = Date.parse('2026-10-11T10:10:00.000Z');
    const later = Date.parse('2026-10-11T10:20:00.000Z');
    // A 503, or cached data served during the pause, sets the end it carries
    assert.equal(pauseEndAfter(0, { pausedUntil: end }), end);
    assert.equal(pauseEndAfter(end, { pausedUntil: later }), later);
    assert.equal(pauseEndAfter(end, { data: {}, pausedUntil: later }), later);
    // Data without an end: the server is not paused
    assert.equal(pauseEndAfter(end, { data: {} }), 0);
    // An ordinary failure says nothing about the pause: the one known is kept
    assert.equal(pauseEndAfter(end, {}), end);
    assert.equal(pauseEndAfter(0, {}), 0);
});

test('the end of a pause is read as epoch ms, 0 when there is none', () => {
    assert.equal(parsePauseEnd('2026-10-11T10:10:00.000Z'), Date.parse('2026-10-11T10:10:00.000Z'));
    assert.equal(parsePauseEnd(null), 0);
    assert.equal(parsePauseEnd(undefined), 0);
    assert.equal(parsePauseEnd('soon'), 0);
});

test('the end of the pause is shown as HH:MM, rounded up to the minute', () => {
    assert.equal(formatPauseEnd(new Date(2026, 9, 11, 14, 32, 1).getTime()), '14:33');
    assert.equal(formatPauseEnd(new Date(2026, 9, 11, 14, 32, 59, 999).getTime()), '14:33');
    assert.equal(formatPauseEnd(new Date(2026, 9, 11, 9, 5, 0).getTime()), '09:05');
    assert.equal(formatPauseEnd(new Date(2026, 9, 11, 23, 59, 30).getTime()), '00:00');
});

test('the texts name the end of the pause', () => {
    const until = new Date(2026, 9, 11, 14, 32, 10).getTime();
    assert.equal(pausedStateText('SECOLLAB', until), 'Atlassian requests are paused until 14:33 after a rate limit (HTTP 429). SECOLLAB will load then.');
    assert.equal(failedDuringPauseText('OSLC', until), 'Could not load OSLC. The next check is at 14:33, at the end of the Atlassian pause.');
    assert.equal(pauseIndicatorText(until), 'Paused until 14:33');
    assert.equal(pauseIndicatorTitle(until), 'Atlassian rate limit reached (HTTP 429): requests are paused until 14:33, for every selection. The selection shown is checked again then.');
});
