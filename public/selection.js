/**
 * The selection of the view: which tracked repositories and Jira projects the
 * page fetches and shows, as `{ repositories, jiraProjects }` (sorted, tracked
 * names only). `tracked` is the body of /api/tracked: its
 * `repositories[].jiraProjects` is the mapping of each repository to the
 * tracked Jira projects it names.
 *
 * It holds the URL forms of the selection (spec 6.5): bare (neither
 * `repository` nor `jira`) is everything tracked, and a selection equal to
 * everything is written bare; explicit (either present) lists each kind, an
 * absent kind meaning none of it; nothing selected is `?repository=`. It holds
 * the linked ticks (the owner's choice): ticking a repository ticks the Jira
 * projects its mapping names, unticking it unticks those no other ticked
 * repository maps to; ticking a Jira project ticks every repository whose
 * mapping names it ("vice versa", one step: those repositories tick no further
 * Jira project); unticking a Jira project unticks nothing else. And it holds
 * the names of a selection: the tab title, the phrase of the messages, the
 * text of the banner button (an empty tracked set reads "Nothing tracked"),
 * and the columns of the panel.
 *
 * Pure: no DOM, no storage, no fetch. The other parameters of the URL (the
 * filters, `selected`) are app-url.js's.
 */

const selectionParams = ['repository', 'jira', 'project'];

const sorted = names => [...names].sort();

/** The names of a URL parameter that are tracked, once each, sorted; dropped says whether a name was left out */
function trackedNames(params, param, trackedNames) {
    const known = new Set(trackedNames);
    const kept = new Set();
    let dropped = false;
    for (const name of params.getAll(param)) {
        if (name === '') continue;
        if (known.has(name) && !kept.has(name)) {
            kept.add(name);
        } else {
            dropped = true;
        }
    }
    return { names: sorted(kept), dropped };
}

const trackedRepositoryNames = tracked => tracked.repositories.map(repository => repository.name);

function everythingTracked(tracked) {
    return { repositories: sorted(trackedRepositoryNames(tracked)), jiraProjects: sorted(tracked.jiraProjects) };
}

function isEverything(selection, tracked) {
    return selection.repositories.length === tracked.repositories.length && selection.jiraProjects.length === tracked.jiraProjects.length;
}

/** The tracked Jira projects a repository's mapping names */
function mappingOf(name, tracked) {
    const known = new Set(tracked.jiraProjects);
    const repository = tracked.repositories.find(candidate => candidate.name === name);
    return (repository?.jiraProjects ?? []).filter(key => known.has(key));
}

// ------------------------------------------------------------------- URL

/**
 * The selection a query string describes. Bare is everything tracked; with a
 * `repository` or a `jira` parameter each kind is listed, an absent kind
 * meaning none of it, and `?repository=` alone is nothing. Names no longer
 * tracked (and repeated names) are dropped, and an old `project` parameter is
 * ignored: both ask for a rewrite of the URL.
 * @param {string} search - window.location.search, with or without the leading "?"
 * @param {object} tracked - the body of /api/tracked
 * @returns {{ selection: { repositories: string[], jiraProjects: string[] }, rewrite: boolean }}
 */
export function selectionFromUrl(search, tracked) {
    const params = new URLSearchParams(search);
    const rewriteForProject = params.has('project');
    if (!params.has('repository') && !params.has('jira')) {
        return { selection: everythingTracked(tracked), rewrite: rewriteForProject };
    }
    const repositories = trackedNames(params, 'repository', trackedRepositoryNames(tracked));
    const jiraProjects = trackedNames(params, 'jira', tracked.jiraProjects);
    return {
        selection: { repositories: repositories.names, jiraProjects: jiraProjects.names },
        rewrite: repositories.dropped || jiraProjects.dropped || rewriteForProject
    };
}

/**
 * A copy of a URL carrying the selection first, then its other parameters in
 * order (the filters, `selected`); `project` is dropped.
 * @param {URL} url - left untouched
 * @param {{ repositories: string[], jiraProjects: string[] }} selection
 * @param {object} tracked - the body of /api/tracked
 * @returns {URL}
 */
export function urlWithViewSelection(url, selection, tracked) {
    const result = new URL(url);
    const params = new URLSearchParams();
    if (!isEverything(selection, tracked)) {
        if (isEmptySelection(selection)) {
            params.append('repository', '');
        } else {
            sorted(selection.repositories).forEach(name => params.append('repository', name));
            sorted(selection.jiraProjects).forEach(key => params.append('jira', key));
        }
    }
    for (const [name, value] of url.searchParams) {
        if (!selectionParams.includes(name)) params.append(name, value);
    }
    result.search = params.toString();
    return result;
}

/** A string naming a selection, to compare two of them */
export function selectionKey({ repositories, jiraProjects }) {
    return `${repositories.join(',')}|${jiraProjects.join(',')}`;
}

export function isEmptySelection({ repositories, jiraProjects }) {
    return repositories.length === 0 && jiraProjects.length === 0;
}

/**
 * The query of a request for a selection: its repositories and, unless
 * `jira` is false, its Jira projects (/api/sync-statuses takes no Jira project).
 */
export function selectionQuery({ repositories, jiraProjects }, { jira = true } = {}) {
    const params = new URLSearchParams();
    repositories.forEach(name => params.append('repository', name));
    if (jira) jiraProjects.forEach(key => params.append('jira', key));
    return params.toString();
}

// ----------------------------------------------------------------- ticks

/** Ticks a repository and the Jira projects its mapping names */
export function tickRepository(selection, name, tracked) {
    if (!trackedRepositoryNames(tracked).includes(name)) return selection;
    return {
        repositories: sorted(new Set([...selection.repositories, name])),
        jiraProjects: sorted(new Set([...selection.jiraProjects, ...mappingOf(name, tracked)]))
    };
}

/** Unticks a repository and the Jira projects of its mapping that no other ticked repository maps to */
export function untickRepository(selection, name, tracked) {
    const repositories = selection.repositories.filter(ticked => ticked !== name);
    const stillMapped = new Set(repositories.flatMap(ticked => mappingOf(ticked, tracked)));
    const own = new Set(mappingOf(name, tracked));
    return {
        repositories,
        jiraProjects: selection.jiraProjects.filter(key => !own.has(key) || stillMapped.has(key))
    };
}

/** Ticks a Jira project and the repositories whose mapping names it, and nothing further */
export function tickJiraProject(selection, key, tracked) {
    if (!tracked.jiraProjects.includes(key)) return selection;
    const mapped = tracked.repositories.filter(repository => repository.jiraProjects.includes(key)).map(repository => repository.name);
    return {
        repositories: sorted(new Set([...selection.repositories, ...mapped])),
        jiraProjects: sorted(new Set([...selection.jiraProjects, key]))
    };
}

/** Unticks a Jira project, and nothing else */
export function untickJiraProject(selection, key) {
    return { repositories: selection.repositories, jiraProjects: selection.jiraProjects.filter(ticked => ticked !== key) };
}

// ----------------------------------------------------------------- names

/**
 * The name of the view for the tab title: the repository's name when one is
 * ticked, "All repositories" when every one is, else "N repositories"; with no
 * repository, the Jira project's key or "N Jira projects"; null when nothing
 * is ticked.
 * @returns {string | null}
 */
export function selectionTitle({ repositories, jiraProjects }, tracked) {
    if (repositories.length === 1) return repositories[0];
    if (repositories.length > 0) return repositories.length === tracked.repositories.length ? 'All repositories' : `${repositories.length} repositories`;
    if (jiraProjects.length === 1) return jiraProjects[0];
    if (jiraProjects.length > 0) return `${jiraProjects.length} Jira projects`;
    return null;
}

/** The title inside a sentence of the messages ("all repositories"); '' when nothing is ticked */
export function selectionPhrase(selection, tracked) {
    const title = selectionTitle(selection, tracked);
    if (title === null) return '';
    return title === 'All repositories' ? 'all repositories' : title;
}

/** The text of the banner button: what is shown, the repositories then the Jira projects */
export function selectionButtonText(selection, tracked) {
    const { repositories, jiraProjects } = selection;
    if (tracked.repositories.length === 0 && tracked.jiraProjects.length === 0) return 'Nothing tracked';
    if (isEmptySelection(selection)) return 'Nothing selected';
    const repositoryCount = tracked.repositories.length;
    let repositoryPart;
    if (repositories.length === 0) {
        repositoryPart = 'No repository';
    } else if (repositories.length === 1) {
        repositoryPart = repositories[0];
    } else if (repositories.length === repositoryCount) {
        repositoryPart = `All ${repositoryCount} repositories`;
    } else {
        repositoryPart = `${repositories.length} of ${repositoryCount} repositories`;
    }
    const jiraCount = tracked.jiraProjects.length;
    let jiraPart;
    if (jiraProjects.length === 0) {
        jiraPart = 'no Jira project';
    } else if (jiraProjects.length === jiraCount && jiraCount >= 2) {
        jiraPart = `All ${jiraCount} Jira projects`;
    } else if (jiraProjects.length === 1 || repositories.length === 1) {
        jiraPart = jiraProjects.join(', ');
    } else {
        jiraPart = `${jiraProjects.length} of ${jiraCount} Jira projects`;
    }
    return `${repositoryPart} · ${jiraPart}`;
}

// ----------------------------------------------------------------- panel

/**
 * The two lists of the panel, in tracked order: each item with its name, its
 * hint (a repository's mapping; '' for a Jira project), whether the draft
 * ticks it, and whether a tick changed it. The search (trimmed, any case) is
 * over the names only; the items it hides are left out.
 * @param {{ tracked: object, draft: { repositories: string[], jiraProjects: string[] }, search: string, changed: { repositories: Set<string>, jiraProjects: Set<string> } }} state
 * @returns {{ repositories: object[], jiraProjects: object[] }}
 */
export function panelColumns({ tracked, draft, search, changed }) {
    const needle = search.trim().toLowerCase();
    const shown = name => name.toLowerCase().includes(needle);
    const ticked = { repositories: new Set(draft.repositories), jiraProjects: new Set(draft.jiraProjects) };
    return {
        repositories: tracked.repositories.filter(({ name }) => shown(name)).map(({ name, jiraProjects }) =>
            ({ name, hint: jiraProjects.join(', '), checked: ticked.repositories.has(name), changed: changed.repositories.has(name) })),
        jiraProjects: tracked.jiraProjects.filter(shown).map(name =>
            ({ name, hint: '', checked: ticked.jiraProjects.has(name), changed: changed.jiraProjects.has(name) }))
    };
}

/** Whether two lists hold the same values in the same order */
export const sameList = (a, b) => a.length === b.length && a.every((value, index) => value === b[index]);

/** Whether the tracked repository names or Jira projects differ (the mappings do not count); `before` null counts as changed */
export function trackedNamesChanged(before, after) {
    if (!before) return true;
    return !sameList(before.repositories.map(repository => repository.name), after.repositories.map(repository => repository.name))
        || !sameList(before.jiraProjects, after.jiraProjects);
}
