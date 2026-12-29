/**
 * The admin page's pure parts (#160, the owner's mockup 1A, 2A, 3A, 6A): the
 * catalogue's answer as selection.js's linked ticks read it (`adminUniverse`),
 * the tracked set saved and its draft, the groups and rows the page draws, the
 * scan's candidates and texts, the unsaved summary, the ages, the Save's
 * waiting reason, the import's ticks and message, the export's file name and
 * message (#164), and which of the page's two tabs a hash or a key names (#171).
 *
 * No DOM, no storage, no fetch: admin.js draws and sends. Names from Atlassian
 * are data: nothing here builds an object by assignment from a name.
 */

const dayMs = 86400000;
const recentDays = 90;
const recentLimit = 100;

const sorted = names => [...names].sort();
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const twoDigits = number => String(number).padStart(2, '0');
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const repositoriesPhrase = count => plural(count, 'repository', 'repositories');
const jiraProjectsPhrase = count => plural(count, 'Jira project', 'Jira projects');

/** The catalogue as selection.js's tick functions read it */
export function adminUniverse(catalogue) {
    const keys = catalogue.jiraProjects.map(project => project.key);
    const known = new Set(keys);
    return {
        repositories: catalogue.repositories.map(repository => ({
            name: repository.name,
            jiraProjects: sorted(repository.mapping ? repository.mapping.jiraProjects.filter(key => known.has(key)) : [])
        })),
        jiraProjects: keys
    };
}

/** The server's tracked set (the catalogue's tracked names plus the missing) and the draft (without the missing) */
export function trackedSets(catalogue) {
    const repositories = catalogue.repositories.filter(repository => repository.tracked).map(repository => repository.name);
    const jiraProjects = catalogue.jiraProjects.filter(project => project.tracked).map(project => project.key);
    return {
        saved: { repositories: sorted([...repositories, ...catalogue.missing.repositories]), jiraProjects: sorted([...jiraProjects, ...catalogue.missing.jiraProjects]) },
        draft: { repositories: sorted(repositories), jiraProjects: sorted(jiraProjects) }
    };
}

/** The note naming the tracked names the catalogue lacks; null with none */
export function missingNote(catalogue) {
    const names = [...catalogue.missing.repositories, ...catalogue.missing.jiraProjects];
    if (names.length === 0) return null;
    return `Not found in Bitbucket or Jira, so unticked: ${names.join(', ')}. Save to stop tracking them.`;
}

/** How long ago, in minutes, hours or days; a future time reads "just now" */
export function ageText(iso, now) {
    const seconds = Math.floor((now - Date.parse(iso)) / 1000);
    if (seconds < 60) return 'just now';
    if (seconds < 3600) return `${plural(Math.floor(seconds / 60), 'minute', 'minutes')} ago`;
    if (seconds < 86400) return `${plural(Math.floor(seconds / 3600), 'hour', 'hours')} ago`;
    return `${plural(Math.floor(seconds / 86400), 'day', 'days')} ago`;
}

export function catalogueAgeText(readAt, now) {
    return `Catalogue read ${ageText(readAt, now)}`;
}

/** The keys of a repository's mapping and where the mapping comes from */
export function mappingHint(mapping, now) {
    if (!mapping) return { keys: '', origin: 'not scanned' };
    return {
        keys: mapping.jiraProjects.length > 0 ? mapping.jiraProjects.join(', ') : 'no Jira key',
        origin: mapping.updatedAt ? `scanned ${ageText(mapping.updatedAt, now)}` : 'from the dashboard\'s loads'
    };
}

/**
 * The repositories grouped by Bitbucket project. `opened` (a Map) holds the
 * user's own choices and wins over the search and the ticked/changed rule.
 */
export function repositoryGroups({ catalogue, draft, changed, search, trackedOnly, opened, now }) {
    const needle = search.trim().toLowerCase();
    const ticked = new Set(draft.repositories);
    const groups = new Map();
    for (const repository of catalogue.repositories) {
        const key = repository.project ? repository.project.key : '';
        if (!groups.has(key)) groups.set(key, { key, name: repository.project ? repository.project.name : 'No Bitbucket project', members: [] });
        groups.get(key).members.push(repository);
    }
    const result = [];
    for (const group of [...groups.values()].sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : byName(a.key, b.key)))) {
        const members = group.members.sort((a, b) => byName(a.name, b.name));
        const rows = [];
        for (const repository of members) {
            const checked = ticked.has(repository.name);
            const isChanged = changed.repositories.has(repository.name);
            if (!repository.name.toLowerCase().includes(needle)) continue;
            if (trackedOnly && !checked && !isChanged) continue;
            rows.push({
                name: repository.name,
                checked,
                changed: isChanged,
                ...mappingHint(repository.mapping, now),
                neverScanned: !repository.mapping?.updatedAt,
                unknown: repository.mapping === null
            });
        }
        if (rows.length === 0) continue;
        const tickedCount = members.filter(repository => ticked.has(repository.name)).length;
        const changedCount = members.filter(repository => changed.repositories.has(repository.name)).length;
        let open;
        if (opened.has(group.key)) open = opened.get(group.key);
        else if (needle !== '') open = true;
        else open = tickedCount + changedCount > 0;
        result.push({
            key: group.key,
            name: group.name,
            total: members.length,
            ticked: tickedCount,
            changedCount,
            open,
            scan: members.filter(repository => !repository.mapping?.updatedAt).map(repository => repository.name),
            repositories: rows
        });
    }
    return result;
}

/** The Jira project rows, with how many repositories of the catalogue name each */
export function jiraRows({ catalogue, universe, draft, changed, search, trackedOnly }) {
    const needle = search.trim().toLowerCase();
    const ticked = new Set(draft.jiraProjects);
    const rows = [];
    for (const project of catalogue.jiraProjects) {
        const checked = ticked.has(project.key);
        const isChanged = changed.jiraProjects.has(project.key);
        if (!project.key.toLowerCase().includes(needle) && !project.name.toLowerCase().includes(needle)) continue;
        if (trackedOnly && !checked && !isChanged) continue;
        const count = universe.repositories.filter(repository => repository.jiraProjects.includes(project.key)).length;
        rows.push({ key: project.key, name: project.name, checked, changed: isChanged, hint: count === 0 ? 'none known' : repositoriesPhrase(count) });
    }
    return rows;
}

/** The repositories never scanned and updated in the last 90 days, the most recent first, 100 at most */
export function recentScan(catalogue, now) {
    const candidates = catalogue.repositories
        .filter(repository => !repository.mapping?.updatedAt && now - Date.parse(repository.updatedOn) <= recentDays * dayMs)
        .sort((a, b) => Date.parse(b.updatedOn) - Date.parse(a.updatedOn) || byName(a.name, b.name));
    return { names: candidates.slice(0, recentLimit).map(repository => repository.name), total: candidates.length };
}

export function recentScanText({ names, total }) {
    if (total === 0) return '';
    const requests = plural(names.length, 'request', 'requests');
    if (total === 1) return `Scan the repository updated in the last ${recentDays} days and never scanned · ${requests}`;
    if (total <= recentLimit) return `Scan the ${total} repositories updated in the last ${recentDays} days and never scanned · ${requests}`;
    return `Scan ${names.length} of the ${total} repositories updated in the last ${recentDays} days and never scanned · ${requests}`;
}

export function groupScanText(count) {
    return `Scan ${count} · ${plural(count, 'request', 'requests')}`;
}

const phrase = (repositories, jiraProjects) => [
    repositories > 0 ? repositoriesPhrase(repositories) : null,
    jiraProjects > 0 ? jiraProjectsPhrase(jiraProjects) : null
].filter(Boolean).join(' and ');

const noUnsavedChange = 'No unsaved change';

const difference = (from, without) => {
    const excluded = new Set(without);
    return from.filter(name => !excluded.has(name));
};

/** What the draft adds to and removes from the saved set, in words */
export function unsavedSummary(saved, draft) {
    const added = phrase(difference(draft.repositories, saved.repositories).length, difference(draft.jiraProjects, saved.jiraProjects).length);
    const removed = phrase(difference(saved.repositories, draft.repositories).length, difference(saved.jiraProjects, draft.jiraProjects).length);
    const parts = [added && `${added} added`, removed && `${removed} removed`].filter(Boolean);
    return parts.length === 0 ? noUnsavedChange : `Unsaved: ${parts.join(', ')}`;
}

export function isUnsaved(saved, draft) {
    return unsavedSummary(saved, draft) !== noUnsavedChange;
}

/** The unsaved summary, with why Save waits while a scan runs */
export function footerText(saved, draft, { waitingForScan }) {
    const summary = unsavedSummary(saved, draft);
    return summary !== noUnsavedChange && waitingForScan ? `${summary} · Save after the scan` : summary;
}

/**
 * The import's known names joined to the draft (each once, sorted), and the
 * ones the draft lacked.
 */
export function addImported(draft, tracked) {
    const union = (have, names) => sorted(new Set([...have, ...names]));
    return {
        draft: { repositories: union(draft.repositories, tracked.repositories), jiraProjects: union(draft.jiraProjects, tracked.jiraProjects) },
        added: { repositories: sorted(difference(tracked.repositories, draft.repositories)), jiraProjects: sorted(difference(tracked.jiraProjects, draft.jiraProjects)) }
    };
}

/** What the page says after an import: `answer` is the server's, `added` what addImported ticked */
export function importedText(answer, added) {
    const ticked = phrase(added.repositories.length, added.jiraProjects.length);
    const merged = [
        answer.mappings.merged > 0 ? plural(answer.mappings.merged, 'mapping', 'mappings') : null,
        answer.syncResults.added > 0 ? plural(answer.syncResults.added, 'SYNC result', 'SYNC results') : null
    ].filter(Boolean).join(' and ');
    const parts = [ticked && `${ticked} ticked (Save to track them)`, merged && `${merged} merged`].filter(Boolean);
    const unknown = [...answer.unknown.repositories, ...answer.unknown.jiraProjects];
    const head = parts.length === 0 ? 'Imported: nothing new.' : `Imported: ${parts.join(', ')}.`;
    return unknown.length === 0 ? head : `${head} Not found here, so not imported: ${unknown.join(', ')}.`;
}

/** The export's file name: the local date */
export function exportFileName(date) {
    return `pr-tree-export-${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}.json`;
}

export function exportedText(fileName, unsaved) {
    return `Exported to ${fileName}.${unsaved ? ' Unsaved changes are not in it: save first to include them.' : ''}`;
}

/** What the page says after a Save: `body` is the tracked body the server answered, `date` the local time */
export function savedText(body, date) {
    return `Saved at ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}: ${repositoriesPhrase(body.repositories.length)} and ${jiraProjectsPhrase(body.jiraProjects.length)} tracked. Open dashboard tabs follow at their next check.`;
}

/** The link back to the dashboard: the URL the gear stored when it is the dashboard's own, else the bare dashboard */
export function dashboardHref(stored, origin) {
    try {
        const url = new URL(stored);
        if (url.origin === origin && (url.pathname === '/' || url.pathname === '/index.html')) return stored;
    } catch {
        // not a URL
    }
    return './';
}

export function scanBatches(names, size = 5) {
    const batches = [];
    for (let index = 0; index < names.length; index += size) batches.push(names.slice(index, index + size));
    return batches;
}

/** A new catalogue whose scanned repositories carry the mapping the scan read; the other entries are the same objects */
export function applyScan(catalogue, scanned) {
    return {
        ...catalogue,
        repositories: catalogue.repositories.map(repository => (Object.hasOwn(scanned, repository.name) ? { ...repository, mapping: scanned[repository.name] } : repository))
    };
}

/** The tab a URL's hash names: `#setup` the setup's, anything else the tracked set's */
export const tabOfHash = hash => (hash === '#setup' ? 'setup' : 'tracked');

/** The tab a key on the tabs goes to: ← and → the other one; null with a modifier (Alt+← is the browser's Back) or for another key */
export function tabForKey(event, current) {
    if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
    return current === 'setup' ? 'tracked' : 'setup';
}
