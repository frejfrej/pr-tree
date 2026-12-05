import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { getCachedProjects, getCachedProjectData, getCachedSelectionData, getCachedRepository, getCachedSyncStatuses, syncStatusesKeep, raiseAllCacheTtls, getCacheStats } from '../cache.mjs';
import { RateLimitError } from '../atlassian-fetch.mjs';

// The cache belongs to the module: every test uses project names of its own

test('two concurrent loads of one project compute once and both get the data', async () => {
    let computations = 0;
    let finish;
    const finished = new Promise(resolve => { finish = resolve; });
    const fetchSyncStatuses = async () => {
        computations++;
        await finished;
        return { data: { statuses: { 'repo/a..b': { conflicts: false } } }, ttl: 60 };
    };
    const first = getCachedSyncStatuses('CONCURRENT', fetchSyncStatuses);
    const second = getCachedSyncStatuses('CONCURRENT', fetchSyncStatuses);
    finish();
    const [firstData, secondData] = await Promise.all([first, second]);
    assert.equal(computations, 1);
    assert.deepEqual(firstData, { statuses: { 'repo/a..b': { conflicts: false } } });
    assert.equal(secondData, firstData);
});

test('a later load returns the cached data without computing', async () => {
    const data = { statuses: {} };
    assert.equal(await getCachedSyncStatuses('CACHED', async () => ({ data, ttl: 60 })), data);
    let computations = 0;
    const again = await getCachedSyncStatuses('CACHED', async () => {
        computations++;
        return { data: { statuses: { other: {} } }, ttl: 60 };
    });
    assert.equal(again, data);
    assert.equal(computations, 0);
});

test('a failed computation is not cached: the loads sharing it fail, the next load computes again', async () => {
    let computations = 0;
    const failing = async () => {
        computations++;
        throw new Error('Bitbucket unreachable');
    };
    const results = await Promise.allSettled([
        getCachedSyncStatuses('FAILING', failing),
        getCachedSyncStatuses('FAILING', failing)
    ]);
    assert.equal(computations, 1);
    assert.deepEqual(results.map(result => result.status), ['rejected', 'rejected']);
    assert.equal(results[0].reason.message, 'Bitbucket unreachable');
    const data = { statuses: {} };
    assert.equal(await getCachedSyncStatuses('FAILING', async () => ({ data, ttl: 60 })), data);
});

test('two concurrent project-data requests share one build: a second tab or the SYNC load during a page load', async () => {
    let builds = 0;
    let finish;
    const finished = new Promise(resolve => { finish = resolve; });
    const build = async () => {
        builds++;
        await finished;
        return { pullRequests: [] };
    };
    const first = getCachedProjectData('SHARED', build);
    const second = getCachedProjectData('SHARED', build);
    finish();
    const [firstData, secondData] = await Promise.all([first, second]);
    assert.equal(builds, 1);
    assert.equal(secondData, firstData);
    assert.equal(await getCachedProjectData('SHARED', build), firstData); // then cached
    assert.equal(builds, 1);
});

test('a rate-limit pause in a shared project build reaches every request sharing it and is not cached', async () => {
    let builds = 0;
    const paused = async () => {
        builds++;
        throw new RateLimitError();
    };
    const results = await Promise.allSettled([getCachedProjectData('PAUSED', paused), getCachedProjectData('PAUSED', paused)]);
    assert.equal(builds, 1);
    assert.ok(results.every(result => result.status === 'rejected' && result.reason instanceof RateLimitError));
    const data = { pullRequests: [] };
    assert.equal(await getCachedProjectData('PAUSED', async () => data), data);
});

test('the project data is kept 120 seconds, the projects list 300', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        // The projects list has one key for the module: this is the only test that sets it
        await getCachedProjects(async () => ['first']);
        await getCachedProjectData('TTL', async () => 'first');
        mock.timers.tick(150 * 1000);
        assert.deepEqual(await getCachedProjects(async () => ['again']), ['first']);
        assert.equal(await getCachedProjectData('TTL', async () => 'again'), 'again');
        mock.timers.tick(200 * 1000);
        assert.deepEqual(await getCachedProjects(async () => ['again']), ['again']);
    } finally {
        mock.timers.reset();
    }
});

test('project data with gaps is kept 30 seconds, so the next request after that retries the failed part', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        await getCachedProjectData('PARTIAL', async () => ({ incomplete: ['parents'] }));
        await getCachedProjectData('COMPLETE', async () => ({ incomplete: [] }));
        mock.timers.tick(20 * 1000);
        assert.deepEqual(await getCachedProjectData('PARTIAL', async () => ({ incomplete: [] })), { incomplete: ['parents'] });
        mock.timers.tick(20 * 1000);
        assert.deepEqual(await getCachedProjectData('PARTIAL', async () => ({ incomplete: [] })), { incomplete: [] }); // built again at 40 s
        assert.deepEqual(await getCachedProjectData('COMPLETE', async () => ({ incomplete: ['sprints'] })), { incomplete: [] });
    } finally {
        mock.timers.reset();
    }
});

test('raiseAllCacheTtls keeps the entries expiring before the delay, and leaves the later and the never-expiring ones as they are', async () => {
    // node-cache reads Date.now() for its expiries: the clock is moved instead of waited for
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        await getCachedSyncStatuses('SOON', async () => ({ data: 'soon', ttl: 10 }));
        await getCachedSyncStatuses('LATER', async () => ({ data: 'later', ttl: 1000 }));
        await getCachedSyncStatuses('NEVER', async () => ({ data: 'never', ttl: 0 })); // never expires
        raiseAllCacheTtls(600);
        const served = name => getCachedSyncStatuses(name, async () => ({ data: 'computed again', ttl: 1 }));
        mock.timers.tick(500 * 1000);
        assert.equal(await served('SOON'), 'soon'); // expired at 10 s without the raise
        mock.timers.tick(200 * 1000);
        // At 700 s the raised entry is gone; the two others would be too had they been set to 600 s
        assert.equal(await served('SOON'), 'computed again');
        assert.equal(await served('LATER'), 'later');
        assert.equal(await served('NEVER'), 'never');
    } finally {
        mock.timers.reset();
    }
});

test('getCacheStats counts the keys, the hits and the misses', async () => {
    const before = { ...getCacheStats() }; // node-cache hands out its live counters: copied before they move
    await getCachedSyncStatuses('STATS', async () => ({ data: 'first', ttl: 60 })); // a miss, then stored
    await getCachedSyncStatuses('STATS', async () => ({ data: 'second', ttl: 60 })); // a hit
    const after = getCacheStats();
    assert.deepEqual(Object.keys(after).sort(), ['entries', 'hits', 'keys', 'ksize', 'misses', 'vsize']);
    assert.equal(after.keys, before.keys + 1);
    assert.equal(after.misses, before.misses + 1);
    assert.equal(after.hits, before.hits + 1);
});

test('keep: false caches nothing: the loads sharing the build get it, the next load computes again', async () => {
    let computations = 0;
    let finish;
    const finished = new Promise(resolve => { finish = resolve; });
    const stopped = { stopped: 'SYNC load stopped after 8 Bitbucket failures in a row', statuses: {} };
    const build = async () => {
        computations++;
        await finished;
        return { data: stopped, keep: false };
    };
    const shared = [getCachedSyncStatuses('STOPPED', build), getCachedSyncStatuses('STOPPED', build)];
    finish();
    assert.deepEqual(await Promise.all(shared), [stopped, stopped]);
    assert.equal(computations, 1);
    const data = { stopped: null, statuses: {} };
    assert.equal(await getCachedSyncStatuses('STOPPED', async () => ({ data, ttl: 60 })), data);
});

test('a SYNC response is kept until the end of the pause it was built in, and not at all outside one (#49)', async () => {
    assert.deepEqual(syncStatusesKeep({ rateLimited: false, remainingMs: 0 }), { keep: false });
    assert.deepEqual(syncStatusesKeep({ rateLimited: true, remainingMs: 599001 }), { ttl: 600 });
    assert.deepEqual(syncStatusesKeep({ rateLimited: true, remainingMs: 0 }), { ttl: 1 }); // 0 would be "forever" to node-cache

    let computations = 0;
    const build = pause => async () => {
        computations++;
        return { data: { computation: computations }, ...syncStatusesKeep(pause) };
    };
    const outside = { rateLimited: false, remainingMs: 0 };
    assert.deepEqual(await getCachedSyncStatuses('EACH_CLICK', build(outside)), { computation: 1 });
    assert.deepEqual(await getCachedSyncStatuses('EACH_CLICK', build(outside)), { computation: 2 });
    const during = { rateLimited: true, remainingMs: 60000 };
    assert.deepEqual(await getCachedSyncStatuses('EACH_CLICK', build(during)), { computation: 3 });
    assert.deepEqual(await getCachedSyncStatuses('EACH_CLICK', build(during)), { computation: 3 });
    assert.equal(computations, 3);
});

test('a repository entry is shared: two projects reading one repository within its 120 s list it once, two at once too', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        let listings = 0;
        const list = async () => { listings++; return [{ id: listings }]; };
        const build = name => getCachedProjectData(name, async entries => ({ pullRequests: await entries.repository('SHARED_REPO', list) }));
        const first = await build('READS_A');
        const second = await build('READS_B');
        assert.equal(listings, 1);
        assert.equal(second.pullRequests, first.pullRequests); // the entry itself, never a copy
        mock.timers.tick(121 * 1000);
        await Promise.all([build('READS_C'), build('READS_D')]);
        assert.equal(listings, 2);
    } finally {
        mock.timers.reset();
    }
});

test('a project entry expires with the first of the repository entries it read to expire, never under 30 s, even when that entry expired during the build', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        let builds = 0;
        const reading = (...repositories) => async entries => {
            builds++;
            for (const repository of repositories) await entries.repository(repository, async () => []);
            return { incomplete: [] };
        };
        await getCachedProjectData('CAP_FIRST', reading('CAP_R1')); // t=0: CAP_R1 until 120 s
        mock.timers.tick(50 * 1000);
        await getCachedProjectData('CAP_SECOND', reading('CAP_R2', 'CAP_R1')); // t=50: kept until CAP_R1 expires, 70 s
        mock.timers.tick(50 * 1000);
        await getCachedProjectData('CAP_FLOOR', reading('CAP_R1')); // t=100: CAP_R1 has 20 s left, kept 30 s
        assert.equal(builds, 3);
        mock.timers.tick(19 * 1000); // t=119
        await getCachedProjectData('CAP_SECOND', reading());
        assert.equal(builds, 3);
        mock.timers.tick(2 * 1000); // t=121
        await getCachedProjectData('CAP_SECOND', reading());
        assert.equal(builds, 4);
        mock.timers.tick(8 * 1000); // t=129
        await getCachedProjectData('CAP_FLOOR', reading());
        assert.equal(builds, 4);
        mock.timers.tick(2 * 1000); // t=131
        await getCachedProjectData('CAP_FLOOR', reading());
        assert.equal(builds, 5);

        // A build longer than its repository entry (the first SECOLLAB build): kept 30 s all the same
        await getCachedProjectData('CAP_DURING', async entries => {
            builds++;
            await entries.repository('CAP_R3', async () => []);
            mock.timers.tick(125 * 1000);
            return { incomplete: [] };
        });
        mock.timers.tick(29 * 1000);
        await getCachedProjectData('CAP_DURING', reading());
        assert.equal(builds, 6);
        mock.timers.tick(2 * 1000);
        await getCachedProjectData('CAP_DURING', reading());
        assert.equal(builds, 7);
    } finally {
        mock.timers.reset();
    }
});

test('a selection entry expires with the first of the repository entries it read to expire, with no 30 s floor; one whose repository entry expired during its build is not kept', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        let builds = 0;
        const reading = (...repositories) => async entries => {
            builds++;
            for (const repository of repositories) await entries.repository(repository, async () => []);
            return { incomplete: [] };
        };
        await getCachedSelectionData('SEL_FIRST', reading('SEL_R1')); // t=0: SEL_R1 until 120 s
        mock.timers.tick(50 * 1000);
        await getCachedSelectionData('SEL_SECOND', reading('SEL_R2', 'SEL_R1')); // t=50: kept until SEL_R1 expires, 70 s
        mock.timers.tick(50 * 1000);
        await getCachedSelectionData('SEL_SHORT', reading('SEL_R1')); // t=100: SEL_R1 has 20 s left, kept 20 s
        assert.equal(builds, 3);
        mock.timers.tick(19 * 1000); // t=119
        await getCachedSelectionData('SEL_SHORT', reading());
        await getCachedSelectionData('SEL_SECOND', reading());
        assert.equal(builds, 3);
        mock.timers.tick(2 * 1000); // t=121
        await getCachedSelectionData('SEL_SHORT', reading());
        await getCachedSelectionData('SEL_SECOND', reading());
        assert.equal(builds, 5);

        // A build longer than its repository entry (the first products.secollab build): shared, not kept
        const longBuild = async entries => {
            builds++;
            await entries.repository('SEL_R3', async () => []);
            mock.timers.tick(125 * 1000);
            return { incomplete: [] };
        };
        const [first, second] = await Promise.all([getCachedSelectionData('SEL_DURING', longBuild), getCachedSelectionData('SEL_DURING', longBuild)]);
        assert.equal(first, second);
        assert.equal(builds, 6);
        await getCachedSelectionData('SEL_DURING', reading());
        assert.equal(builds, 7);
    } finally {
        mock.timers.reset();
    }
});

test('the SYNC route reads the repository entry the selections read: no listing within its 120 s', async () => {
    let listings = 0;
    const list = async () => { listings++; return [{ id: 1 }]; };
    const data = await getCachedSelectionData('SYNC_SHARE', async entries => ({ pullRequests: await entries.repository('SYNC_REPO', list) }));
    assert.equal(await getCachedRepository('SYNC_REPO', list), data.pullRequests);
    assert.equal(listings, 1);
});

test('a failed repository listing fails every build sharing it and is not kept: the next build lists it again', async () => {
    let listings = 0;
    let finish;
    const finished = new Promise(resolve => { finish = resolve; });
    const failing = async () => {
        listings++;
        await finished;
        throw new Error('Request failed with status code 500');
    };
    const build = name => getCachedProjectData(name, async entries => ({ pullRequests: await entries.repository('FAILING_REPO', failing) }));
    const results = Promise.allSettled([build('FAILS_A'), build('FAILS_B')]);
    finish();
    assert.deepEqual((await results).map(result => result.status), ['rejected', 'rejected']);
    assert.equal(listings, 1);
    const listed = await getCachedProjectData('FAILS_C', async entries => ({
        pullRequests: await entries.repository('FAILING_REPO', async () => { listings++; return []; })
    }));
    assert.deepEqual(listed, { pullRequests: [] });
    assert.equal(listings, 2);
});

test('the boards of a Jira project are kept one hour; a failed boards request is not kept', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        let requests = 0;
        const boards = async () => { requests++; return [{ id: 1, name: 'Board 1' }]; };
        const build = name => getCachedProjectData(name, entries => entries.boards('BOARDS_JP', boards));
        assert.deepEqual(await build('BOARDS_A'), [{ id: 1, name: 'Board 1' }]);
        mock.timers.tick(3599 * 1000);
        await build('BOARDS_B');
        assert.equal(requests, 1);
        mock.timers.tick(2 * 1000);
        await build('BOARDS_C');
        assert.equal(requests, 2);
        const failing = async () => { requests++; throw new Error('Jira unreachable'); };
        await assert.rejects(getCachedProjectData('BOARDS_D', entries => entries.boards('BOARDS_FAILING', failing)), /Jira unreachable/);
        await assert.rejects(getCachedProjectData('BOARDS_E', entries => entries.boards('BOARDS_FAILING', failing)), /Jira unreachable/);
        assert.equal(requests, 4);
    } finally {
        mock.timers.reset();
    }
});

test('getCacheStats lists each entry with its expiry, sorted by key, an expired one left out', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        await getCachedSyncStatuses('ENTRIES_B', async () => ({ data: 'b', ttl: 60 }));
        await getCachedSyncStatuses('ENTRIES_A', async () => ({ data: 'a', ttl: 0 })); // never expires
        await getCachedSyncStatuses('ENTRIES_GONE', async () => ({ data: 'gone', ttl: 1 }));
        mock.timers.tick(2 * 1000); // ENTRIES_GONE expired, not purged yet by node-cache
        const stats = getCacheStats();
        assert.deepEqual(stats.entries.filter(entry => entry.key.startsWith('sync_statuses_ENTRIES_')), [
            { key: 'sync_statuses_ENTRIES_A', expiresAt: null },
            { key: 'sync_statuses_ENTRIES_B', expiresAt: new Date(Date.now() + 58 * 1000).toISOString() }
        ]);
        const keys = stats.entries.map(entry => entry.key);
        assert.deepEqual(keys, [...keys].sort());
        assert.equal(stats.keys, stats.entries.length);
    } finally {
        mock.timers.reset();
    }
});
