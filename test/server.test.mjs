import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { connect } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { multiSelectMarkup } from '../public/multi-select.js';
import { multiSelectFilters } from '../public/filter-registry.js';
import { pullRequestKey } from '../public/pull-request-key.mjs';
import { contentSecurityPolicy } from '../security-headers.mjs';
import { pageBuildHeader, pageBuildOf } from '../page-build.mjs';
import { conflictRuleVersion } from '../conflicts.mjs';
import { defaultSetup } from '../public/setup-rules.mjs';

/**
 * Runs the server in fixture mode on an ephemeral port and checks what it
 * serves: the app, the API, README.md for the help modal, and nothing else
 * from the project directory (config.js holds the credentials). The server
 * is started from another directory, which has a public/ folder of its own:
 * nothing it serves depends on the working directory (#107). That directory
 * also holds decoys of the project files that must not be served, so a static
 * middleware mounted on the working directory is caught as well as one
 * mounted on the project directory.
 */

const root = path.resolve(import.meta.dirname, '..');
// The project files that must never be served (config.js holds the credentials)
const privateFiles = ['config.js', 'config.js.default', 'index.mjs', 'cache.mjs', 'package.json',
    'access.log', 'CLAUDE.md', 'fixtures/generate.mjs', 'sync-cache.json', 'tracked.json', 'setup.json', 'projects.js'];
const secollab = 'repository=products.secollab&repository=products.secollab.client&repository=products.secollab.packaging&repository=products.web.oslc&jira=PRDOSLC&jira=SECOLLAB&jira=WEBCMN';
const oslc = 'repository=products.oslc&repository=products.web.common&repository=products.web.oslc&jira=PRDOSLC&jira=WEBCMN';
let workingDirectory;
let server;
let baseUrl;
let trackedBefore;
let setupBefore;

// A file of the checkout as it is: false when there is none
const mtimeOf = name => {
    const file = path.join(root, name);
    return existsSync(file) && statSync(file).mtimeMs;
};

before(async () => {
    trackedBefore = mtimeOf('tracked.json');
    setupBefore = mtimeOf('setup.json');
    workingDirectory = mkdtempSync(path.join(tmpdir(), 'pr-tree-cwd-'));
    for (const file of ['public/index.html', ...privateFiles]) {
        mkdirSync(path.join(workingDirectory, path.dirname(file)), { recursive: true });
        writeFileSync(path.join(workingDirectory, file), 'a decoy in the working directory');
    }
    server = spawn(process.execPath, [path.join(root, 'index.mjs'), '--fixtures'], {
        cwd: workingDirectory,
        // The default address and names: a PR_TREE_HOST of the environment would change them
        env: { ...process.env, PORT: '0', PR_TREE_HOST: '', PR_TREE_ALLOWED_HOSTS: '' },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    baseUrl = await new Promise((resolve, reject) => {
        let output = '';
        server.stdout.on('data', chunk => {
            output += chunk;
            const match = output.match(/Server is running at (http:\/\/localhost:\d+)/);
            if (match) resolve(match[1]);
        });
        server.stderr.on('data', chunk => { output += chunk; });
        server.on('error', reject);
        server.on('exit', code => reject(new Error(`server exited with code ${code}\n${output}`)));
        setTimeout(() => reject(new Error(`server did not start\n${output}`)), 10000).unref();
    });
});

after(async () => {
    // Wait for the exit: the server writes its coverage on the way out (npm run test:coverage)
    if (server && server.exitCode === null && server.signalCode === null) {
        const exited = once(server, 'exit');
        server.kill();
        await exited;
    }
    if (workingDirectory) rmSync(workingDirectory, { recursive: true, force: true });
});

test('the page comes from the public/ folder of the dashboard, whatever the working directory', async () => {
    const response = await fetch(`${baseUrl}/`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), readFileSync(path.join(root, 'public', 'index.html'), 'utf8'));
});

test('README.md is served for the help modal', async () => {
    const response = await fetch(`${baseUrl}/README.md`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/markdown/);
    assert.equal(await response.text(), readFileSync(path.join(root, 'README.md'), 'utf8'));
});

test('no other file of the project directory, nor of the working directory, is served', async () => {
    // A literal `..` is normalised away by fetch itself, so only the encoded forms reach the server
    const files = [...privateFiles, '..%2fconfig.js', 'README.md%2f..%2fconfig.js'];
    for (const file of files) {
        const response = await fetch(`${baseUrl}/${file}`);
        assert.equal(response.status, 404, `${file} must not be served`);
    }
});

// Absolute (`https:`) or protocol-relative (`//host`) URLs; `data:` URLs load nothing
const otherOrigin = url => /^(?:[a-z][a-z\d+.-]*:|\/\/|\\\\)/i.test(url.trim()) && !/^data:/i.test(url.trim());

test('the page loads nothing from another origin: its scripts, links, module imports and CSS urls are all local', async () => {
    // The dashboard and the admin page (#160)
    for (const page of ['/', '/admin.html']) {
        const html = await (await fetch(`${baseUrl}${page}`)).text();
        const tags = [...html.matchAll(/<(?:script|link)\b[^>]*>/gi)].map(([tag]) => tag);
        const urls = tags.flatMap(tag => [...tag.matchAll(/\b(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)]
            .map(match => ({ tag, url: match[1] ?? match[2] ?? match[3] })));
        assert.ok(urls.some(({ url }) => url === 'vendor/fontawesome/css/all.min.css'), `${page} links Font Awesome`);
        for (const { tag, url } of urls) assert.ok(!otherOrigin(url), `${page}: ${tag} loads from another origin`);
    }

    const publicDir = path.join(root, 'public');
    for (const file of readdirSync(publicDir).filter(name => /\.m?js$/.test(name))) {
        const source = readFileSync(path.join(publicDir, file), 'utf8');
        for (const [, specifier] of source.matchAll(/\b(?:from|import)\s*\(?\s*['"`]([^'"`]+)['"`]/g)) {
            assert.ok(!otherOrigin(specifier), `${file} imports ${specifier}`);
        }
    }
    for (const file of ['styles.css', 'vendor/fontawesome/css/all.min.css']) {
        const css = readFileSync(path.join(publicDir, file), 'utf8');
        for (const [, url] of css.matchAll(/url\(\s*['"]?([^'")]+)/g)) assert.ok(!otherOrigin(url), `${file} loads ${url}`);
    }
});

test('the vendored libraries are served: Marked for the help modal, the Font Awesome stylesheet and every font it names', async () => {
    const marked = await fetch(`${baseUrl}/vendor/marked/marked.esm.js`);
    assert.equal(marked.status, 200);
    assert.match(marked.headers.get('content-type'), /^(?:text|application)\/javascript/);
    assert.match(await marked.text(), /export\s*\{[^}]*\bas marked\b/);

    const css = await fetch(`${baseUrl}/vendor/fontawesome/css/all.min.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /^text\/css/);
    const fonts = [...(await css.text()).matchAll(/url\((\.\.\/webfonts\/[^)]+\.woff2)\)/g)].map(([, url]) => url);
    assert.equal(fonts.length, 3);
    for (const font of fonts) {
        const response = await fetch(new URL(font, `${baseUrl}/vendor/fontawesome/css/`));
        assert.equal(response.status, 200, `${font} must be served`);
        assert.match(response.headers.get('content-type'), /^font\/woff2/);
    }
});

test('the app and the API still answer', async () => {
    const page = await fetch(`${baseUrl}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /^text\/html/);
    const version = await (await fetch(`${baseUrl}/api/version`)).json();
    const packageJson = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(version.version, packageJson.version);
});

// A comment is not markup: the checks below read the page without them
const withoutComments = html => html.replace(/<!--[\s\S]*?-->/g, '');

// The attributes of an opening tag, up to its `>`: an attribute value may hold a `>`
const tagAttributes = `(?:[^>"']|"[^"]*"|'[^']*')*`;

// The opening tags of an element in a page
function openingTags(html, element) {
    return html.match(new RegExp(`<${element}\\b${tagAttributes}>`, 'g')) ?? [];
}

function attribute(tag, name) {
    return tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
}

// The element with this id has text of its own before any child element
function hasTextById(html, id) {
    return new RegExp(`\\sid="${id}"${tagAttributes}>\\s*[^<\\s]`).test(html);
}

// The label for this id has text of its own before any child element
function hasLabelText(html, id) {
    return new RegExp(`<label\\b${tagAttributes}\\sfor="${id}"${tagAttributes}>\\s*[^<\\s]`).test(html);
}

test('every select and multi-select of the app has an accessible name (#62)', async () => {
    const html = withoutComments(await (await fetch(`${baseUrl}/`)).text());

    // The page holds every select of the app: no script makes one
    const scripts = readdirSync(path.join(root, 'public')).filter(file => /\.m?js$/.test(file));
    for (const script of scripts) {
        const source = readFileSync(path.join(root, 'public', script), 'utf8');
        assert.doesNotMatch(source, /<select\b|createElement\(\s*['"`]select/i, `${script} makes a select this test does not see`);
    }

    // A select is named by a <label for> with text, or by an aria-label when nothing visible names it
    const selects = openingTags(html, 'select');
    assert.ok(selects.length >= 2, 'the Work and SYNC selects');
    const labelled = new Set(openingTags(html, 'label').map(label => attribute(label, 'for')));
    for (const select of selects) {
        const id = attribute(select, 'id');
        const named = Boolean(attribute(select, 'aria-label')?.trim()) ||
            (labelled.has(id) && hasLabelText(html, id));
        assert.ok(named, select);
    }

    // A multi-select trigger is a button named by the visible label of its filter, then by its
    // selection; the page holds one per filter of the registry and the Links setting, and no other
    const classes = div => (attribute(div, 'class') ?? '').split(/\s+/);
    const multiSelects = openingTags(html, 'div').filter(div => classes(div).includes('multi-select'));
    const multiSelectIds = [...multiSelectFilters.map(filter => filter.elementId), 'issueLinkSelect'];
    assert.deepEqual(multiSelects.map(div => attribute(div, 'id')).sort(), [...multiSelectIds].sort());
    assert.match(html, /<span id="issueLinkSelectLabel">Links<\/span>/);
    for (const id of multiSelectIds) {
        assert.ok(hasTextById(html, `${id}Label`), `the visible label ${id}Label`);
        const markup = multiSelectMarkup(id);
        const [trigger] = openingTags(markup, 'div').filter(div => attribute(div, 'class') === 'multi-select-trigger');
        assert.equal(attribute(trigger, 'role'), 'button');
        assert.equal(attribute(trigger, 'aria-expanded'), 'false');
        assert.equal(attribute(trigger, 'aria-labelledby'), `${id}Label ${id}Display`);
        assert.equal(attribute(trigger, 'aria-controls'), `${id}Dropdown`, 'the trigger points at what it opens (#109)');
        const [dropdown] = openingTags(markup, 'div').filter(div => attribute(div, 'class') === 'multi-select-dropdown');
        assert.equal(attribute(dropdown, 'id'), `${id}Dropdown`);
        assert.equal(attribute(dropdown, 'role'), 'group');
        assert.equal(attribute(dropdown, 'aria-labelledby'), `${id}Label`, 'the dropdown is named by the label');
        assert.ok(hasTextById(markup, `${id}Display`), `the selection ${id}Display`);
        const [search] = openingTags(markup, 'input');
        assert.equal(attribute(search, 'aria-labelledby'), `${id}Label`, 'the search box is named by the label');
    }

    // A checkbox is named by the label wrapping it, which has text of its own
    const checkboxes = openingTags(html, 'input').filter(input => attribute(input, 'type') === 'checkbox');
    assert.deepEqual(checkboxes.map(input => attribute(input, 'id')), ['hideDraftsCheckbox']);
    assert.match(html, /<label\b[^>]*\sfor="hideDraftsCheckbox"[^>]*>\s*<input\b[^>]*>\s*Hide drafts\s*<\/label>/);

    // The SYNC load button says what it loads, its visible text first
    const [loadButton] = openingTags(html, 'button').filter(button => attribute(button, 'id') === 'loadSyncButton');
    assert.equal(attribute(loadButton, 'aria-label'), 'Load SYNC status');
});

test('every button and link of the page has a name of its own, and the icons inside them are hidden (#109)', async () => {
    const html = withoutComments(await (await fetch(`${baseUrl}/`)).text());
    const elements = [...html.matchAll(new RegExp(`(<(button|a)\\b${tagAttributes}>)([\\s\\S]*?)</\\2>`, 'g'))];
    assert.ok(elements.length >= 10, 'the banner, sidebar, toolbar and help buttons');
    for (const [, tag, , content] of elements) {
        // An icon is no name: the sidebar toggle's badge number was its whole name with filters active
        const text = content.replace(/<i\b[^>]*><\/i>/g, '').replace(/<span\b[^>]*class="header-badge"[^>]*><\/span>/g, '')
            .replace(/<[^>]+>/g, '').trim();
        assert.ok(text || attribute(tag, 'aria-label')?.trim(), `${tag} has a name`);
        for (const icon of openingTags(content, 'i')) assert.equal(attribute(icon, 'aria-hidden'), 'true', `${icon} in ${tag}`);
    }
    for (const id of ['sidebarToggle', 'themeToggle', 'helpButton']) {
        const [button] = openingTags(html, 'button').filter(tag => attribute(tag, 'id') === id);
        assert.ok(attribute(button, 'aria-label'), `${id} is named by its aria-label, not by its tooltip alone`);
    }
});

test('the banner holds the selection panel in place of the project select: one button named by its text, nothing else to name yet (#159)', async () => {
    const html = withoutComments(await (await fetch(`${baseUrl}/`)).text());
    assert.doesNotMatch(html, /projectSelect|project-select/);
    assert.match(html, /<header class="app-header">[\s\S]*<div id="selectionPanel" class="selection-panel"><\/div>[\s\S]*<\/header>/);
    const source = readFileSync(path.join(root, 'public', 'selection-panel.js'), 'utf8');
    assert.match(source, /role="dialog"/);
    assert.match(source, /aria-label="Repositories and Jira projects"/);
    assert.match(source, /aria-controls="selectionDropdown"/);
    assert.match(source, /aria-label="Search repositories and Jira projects"/);
    assert.match(source, /<legend>Repositories<\/legend>[\s\S]*<legend>Jira projects<\/legend>/);
    assert.doesNotMatch(source, /Select all/);
});

test('the admin page has two tabs, each named, tied to its panel, Tracked shown first (#171)', async () => {
    const html = withoutComments(await (await fetch(`${baseUrl}/admin.html`)).text());
    assert.match(html, /<title>Administration · Bitbucket Pull-Requests Tree<\/title>/);
    assert.match(html, /<h1 class="app-brand"><span class="app-name">Administration<\/span><\/h1>/);
    assert.match(html, /<div class="admin-tabs" role="tablist" aria-label="Administration">\s*<button type="button" role="tab" id="trackedTab" class="admin-tab" aria-selected="true" aria-controls="trackedPanel">Tracked<\/button>\s*<button type="button" role="tab" id="setupTab" class="admin-tab" aria-selected="false" aria-controls="setupPanel" tabindex="-1">Your setup<\/button>\s*<\/div>/);
    assert.match(html, /<div id="trackedPanel" class="admin-panel" role="tabpanel" aria-labelledby="trackedTab">[\s\S]*id="adminSearch"[\s\S]*id="saveButton"[\s\S]*<div id="setupPanel" class="admin-panel" role="tabpanel" aria-labelledby="setupTab" hidden>/);
    assert.match(html, /<div id="setupMessage" class="admin-message" role="status" hidden><\/div>\s*<div id="setupForm" class="admin-setup" hidden>\s*<fieldset class="admin-fieldset">\s*<legend>Git<\/legend>/);
    assert.match(html, /<label class="admin-choice"><input type="radio" name="git" value="cli"> Git command line <span class="admin-hint">\(copies the command that fetches, switches and pulls\)<\/span><\/label>/);
    assert.match(html, /<label class="admin-choice"><input type="radio" name="git" value="sourcetree"> Sourcetree <span class="admin-hint">\(shows the "Check out in Sourcetree" link\)<\/span><\/label>/);
    assert.match(html, /<fieldset class="admin-fieldset">\s*<legend>Claude<\/legend>\s*<label class="admin-choice"><input type="radio" name="claude" value="none"> None<\/label>\s*<label class="admin-choice"><input type="radio" name="claude" value="desktop"> Claude Desktop<\/label>\s*<label class="admin-choice"><input type="radio" name="claude" value="cli"> Claude Code <span class="admin-hint">\(opens in Windows Terminal on Windows\)<\/span><\/label>/);
    assert.match(html, /<label class="admin-label" for="setupPrompt">Prompt <span class="admin-hint">\(\{branch\} and \{pullRequest\} are filled in\)<\/span><\/label>\s*<textarea id="setupPrompt" class="admin-text" rows="5" autocomplete="off" spellcheck="false"><\/textarea>\s*<\/fieldset>/);
    assert.match(html, /<legend>Clones<\/legend>\s*<label class="admin-label" for="clonesFolder">Folder of my clones <span class="admin-hint">\(each clone named after its repository\)<\/span><\/label>\s*<input type="text" id="clonesFolder" class="admin-text" autocomplete="off" spellcheck="false">/);
    assert.match(html, /<h2 id="cloneLinesHeading" class="admin-label">Tracked repositories <span class="admin-hint">\(a path of its own replaces the folder's\)<\/span><\/h2>\s*<div id="cloneLinesMessage" class="admin-message" role="status" hidden><\/div>\s*<div id="cloneLines" class="admin-clones" role="group" aria-labelledby="cloneLinesHeading"><\/div>\s*<\/fieldset>/);
    assert.match(html, /<span id="setupUnsaved" class="admin-unsaved" aria-live="polite">No unsaved change<\/span>\s*<span class="admin-footer-spacer"><\/span>\s*<button type="button" id="setupDiscard" class="button" disabled>Discard<\/button>\s*<button type="button" id="setupSave" class="button button-primary" disabled>Save<\/button>/);
});

test('the banner links to the admin page with a gear named for screen readers, before the theme toggle (#160)', async () => {
    const html = withoutComments(await (await fetch(`${baseUrl}/`)).text());
    assert.match(html, /<a href="admin\.html" id="adminLink" class="icon-button" aria-label="Administration" title="Administration">\s*<i class="fas fa-cog" aria-hidden="true"><\/i>\s*<\/a>\s*<button type="button" id="themeToggle"/);
});

test('the dashboard has the bar a Save\'s confirmation shows in: a status region above the tree, an icon hidden from screen readers, a named close button (#164)', async () => {
    const html = withoutComments(await (await fetch(`${baseUrl}/`)).text());
    assert.match(html, /<main id="main" class="main-pane">\s*<div id="savedNotice" class="saved-notice" role="status" hidden>\s*<i class="fas fa-check-circle" aria-hidden="true"><\/i>\s*<span id="savedNoticeText"><\/span>\s*<button type="button" id="savedNoticeClose" class="icon-button" aria-label="Close the confirmation" title="Close the confirmation">\s*<i class="fas fa-times" aria-hidden="true"><\/i>\s*<\/button>\s*<\/div>\s*<div id="treeToolbar"/);
});

test('the admin page is served from public/, loads local files only, names every control, has nothing the policy would block, and writes the names it gets as text (#160)', async () => {
    const response = await fetch(`${baseUrl}/admin.html`);
    assert.equal(response.status, 200);
    const html = withoutComments(await response.text());
    assert.match(html, /<script src="theme-bootstrap\.js"><\/script>[\s\S]*<script type="module" src="admin\.js"><\/script>/);
    for (const [, attributes, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
        assert.match(attributes, /\bsrc=/, 'every script is a file');
        assert.equal(body.trim(), '', 'no inline script');
    }
    assert.doesNotMatch(html, /<[a-z][^<>]*\son[a-z]+\s*=|<style\b|javascript:|\sstyle\s*=/i);
    for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
        for (const [, url] of tag.matchAll(/\b(?:src|href)="([^"]*)"/g)) assert.ok(!otherOrigin(url), `${tag} loads from another origin`);
    }
    const elements = [...html.matchAll(new RegExp(`(<(button|a)\\b${tagAttributes}>)([\\s\\S]*?)</\\2>`, 'g'))];
    assert.ok(elements.length >= 8, 'the banner, the toolbar, the scan, the footer, the help');
    for (const [, tag, , content] of elements) {
        const text = content.replace(/<i\b[^>]*><\/i>/g, '').replace(/<[^>]+>/g, '').trim();
        assert.ok(text || attribute(tag, 'aria-label')?.trim(), `${tag} has a name`);
        for (const icon of openingTags(content, 'i')) assert.equal(attribute(icon, 'aria-hidden'), 'true', `${icon} in ${tag}`);
    }
    assert.match(html, /<input type="search" id="adminSearch"[^>]*aria-label="Search repositories and Jira projects"/);
    assert.match(html, /<label class="admin-tracked-only"><input type="checkbox" id="trackedOnly"> Tracked only<\/label>/);
    assert.match(html, /<progress id="scanProgressBar"[^>]*aria-label="Scan progress"/);
    assert.match(html, /<button type="button" id="catalogueRefresh" class="link-button">[\s\S]*?<\/button> · <button type="button" id="exportButton" class="link-button"><i class="fas fa-file-export" aria-hidden="true"><\/i> Export<\/button> · <button type="button" id="importButton" class="link-button" disabled><i class="fas fa-file-import" aria-hidden="true"><\/i> Import<\/button><input type="file" id="importFile" accept="\.json,application\/json" aria-label="Import file" hidden>/);
    assert.match(html, /<h2 id="repositoriesHeading">Repositories<\/h2>[\s\S]*<h2 id="jiraProjectsHeading">Jira projects<\/h2>/);
    for (const file of ['admin.js', 'admin-setup.js', 'admin-parts.js']) {
        const source = readFileSync(path.join(root, 'public', file), 'utf8');
        assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML/, `${file}: names from Atlassian through textContent only (NFR-SEC7)`);
        assert.doesNotMatch(source, /(?<![A-Za-z])fetch\(/, `${file}: every request through apiFetch (pitfall 9)`);
    }
});

test('the copy buttons of the tree report to screen readers through one status region, outside the tree pane a render replaces', async () => {
    const html = withoutComments(await (await fetch(`${baseUrl}/`)).text());
    const [region] = openingTags(html, 'span').filter(span => attribute(span, 'id') === 'copyStatus');
    assert.ok(region, 'the copyStatus region');
    assert.equal(attribute(region, 'role'), 'status');
    assert.equal(attribute(region, 'class'), 'visually-hidden');
    assert.ok(html.indexOf('id="copyStatus"') < html.indexOf('id="pull-requests"'));
    const css = await (await fetch(`${baseUrl}/styles.css`)).text();
    assert.match(css, /\.visually-hidden\s*\{[^}]*position:\s*absolute/);
});

test('the help is a dialog the browser makes modal: focus moved in, page behind inert, Escape (#109)', async () => {
    const html = withoutComments(await (await fetch(`${baseUrl}/`)).text());
    const [dialog] = openingTags(html, 'dialog');
    assert.equal(attribute(dialog, 'id'), 'helpModal');
    assert.ok(attribute(dialog, 'aria-label'));
    assert.doesNotMatch(dialog, /\shidden\b/, 'a closed dialog is hidden by the browser');
    const shell = readFileSync(path.join(root, 'public', 'app-shell.js'), 'utf8');
    assert.match(shell, /\.showModal\(\)/);
});

test('every /api answer names the build of the page served, a 404 included; the page files do not (#125)', async () => {
    const build = pageBuildOf(path.join(root, 'public'));
    for (const route of ['version', 'tracked', 'setup', 'catalogue', 'cache/stats', 'export', `pull-requests?${secollab}`, 'sync-statuses?repository=products.oslc', 'pull-requests?repository=NO_SUCH_REPOSITORY']) {
        const response = await fetch(`${baseUrl}/api/${route}`);
        await response.arrayBuffer();
        assert.equal(response.headers.get(pageBuildHeader), build, route);
    }
    for (const file of ['', 'app.js']) {
        const response = await fetch(`${baseUrl}/${file}`);
        await response.arrayBuffer();
        assert.equal(response.headers.get(pageBuildHeader), null, file);
    }
});

test('the per-pull-request conflicts endpoint is gone, the sync statuses endpoint stays', async () => {
    const conflicts = await fetch(`${baseUrl}/api/pull-request-conflicts/some-repository/abc..def`);
    assert.equal(conflicts.status, 404);
    const statuses = await fetch(`${baseUrl}/api/sync-statuses?${oslc}`);
    assert.equal(statuses.status, 200);
    const body = await statuses.json();
    assert.equal(typeof body.statuses, 'object');
    assert.equal(body.stopped, null, 'a load that ran to its end says so');
});

test('each SYNC load computes again: the response is not cached outside a rate-limit pause (#49)', async () => {
    const load = async () => (await (await fetch(`${baseUrl}/api/sync-statuses?${oslc}`)).json()).lastRefreshTime;
    const first = await load();
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.notEqual(await load(), first);
});

test('the sync statuses of the fixtures have the documented shapes', async () => {
    for (const selection of [oslc, secollab]) {
        const { statuses } = await (await fetch(`${baseUrl}/api/sync-statuses?${selection}`)).json();
        const values = Object.values(statuses);
        assert.ok(values.length > 0, selection);
        for (const status of values) {
            if (status.error) {
                assert.equal(typeof status.reason, 'string');
            } else if (status.conflicts) {
                assert.ok(Array.isArray(status.files) && status.files.length > 0);
                if (status.reason !== undefined) assert.equal(typeof status.reason, 'string');
            } else {
                assert.deepEqual(status, { conflicts: false });
            }
        }
    }
});

test('the pull requests of a selection have the documented shape, the tracked set of /api/tracked, and the same dataHash on a second call', async () => {
    const response = await fetch(`${baseUrl}/api/pull-requests?${secollab}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^application\/json/);
    const data = await response.json();
    assert.deepEqual(Object.keys(data).sort(), ['dataHash', 'incomplete', 'jiraIssuesDetails', 'jiraIssuesMap', 'jiraSiteName', 'lastRefreshTime', 'orphanedIssues', 'pullRequests', 'rateLimitedUntil', 'sprintIssues', 'sprints', 'tracked']);
    assert.ok(!Number.isNaN(Date.parse(data.lastRefreshTime)), 'lastRefreshTime is a date');
    assert.equal(data.rateLimitedUntil, null, 'no pause in fixture mode');
    assert.deepEqual(data.incomplete, [], 'the fixtures have no gap');
    assert.ok(Array.isArray(data.pullRequests) && data.pullRequests.length > 0);
    assert.ok(Array.isArray(data.jiraIssuesDetails) && Array.isArray(data.sprints) && Array.isArray(data.orphanedIssues));
    for (const pullRequest of data.pullRequests) {
        // The commit counts come with the data; the issue keys of every pull request are in the map,
        // under the key the page computes, repository/id (#99)
        assert.ok('commitsAhead' in pullRequest && 'commitsBehind' in pullRequest, `pull request ${pullRequest.id}`);
        assert.ok(Array.isArray(data.jiraIssuesMap[pullRequestKey(pullRequest)]), `pull request ${pullRequestKey(pullRequest)} in jiraIssuesMap`);
    }
    for (const sprint of data.sprints) assert.ok(Array.isArray(data.sprintIssues[sprint.id]), `issues of sprint ${sprint.id}`);
    assert.match(data.dataHash, /^[0-9a-f]{32}$/);
    // Cached for two minutes: the second call is the same data
    const again = await (await fetch(`${baseUrl}/api/pull-requests?${secollab}`)).json();
    assert.equal(again.dataHash, data.dataHash);
    assert.deepEqual(data.tracked, await (await fetch(`${baseUrl}/api/tracked`)).json());
});

test('the fixture server serves the issue links of the SECOLLAB issues', async () => {
    const body = await (await fetch(`${baseUrl}/api/pull-requests?${secollab}`)).json();
    assert.ok(body.jiraIssuesDetails.some(issue => issue.fields.issueLinks?.length > 0));
    assert.ok(body.orphanedIssues.every(issue => Array.isArray(issue.fields.issueLinks)));
});

test('a selection names tracked repositories and Jira projects only: 404 for any other name, 400 for none (#105, #159)', async () => {
    for (const name of ['NO_SUCH_REPOSITORY', 'constructor', '__proto__', 'toString', '../products.oslc']) {
        for (const route of ['pull-requests', 'sync-statuses']) {
            const response = await fetch(`${baseUrl}/api/${route}?repository=${encodeURIComponent(name)}`);
            assert.equal(response.status, 404, `${route} ${name}`);
            assert.deepEqual(await response.json(), { error: 'Not tracked', name }, `${route} ${name}`);
        }
    }
    const jira = await fetch(`${baseUrl}/api/pull-requests?jira=constructor`);
    assert.deepEqual([jira.status, await jira.json()], [404, { error: 'Not tracked', name: 'constructor' }]);
    for (const [route, error] of [['pull-requests?repository=', 'No repository or Jira project'], ['sync-statuses?jira=SECOLLAB', 'No repository']]) {
        const response = await fetch(`${baseUrl}/api/${route}`);
        assert.deepEqual([response.status, await response.json()], [400, { error }], route);
    }
});

test('/api/tracked answers the tracked repositories with the Jira projects their pull requests mention, and the tracked Jira projects', async () => {
    const body = await (await fetch(`${baseUrl}/api/tracked`)).json();
    assert.deepEqual(body.jiraProjects, ['PRDOSLC', 'SECOLLAB', 'WEBCMN']);
    assert.deepEqual(body.repositories.map(repository => repository.name), ['products.oslc', 'products.secollab', 'products.secollab.client', 'products.secollab.packaging', 'products.web.common', 'products.web.oslc']);
    assert.deepEqual(body.repositories.find(repository => repository.name === 'products.web.oslc').jiraProjects, ['PRDOSLC', 'WEBCMN']);
});

test('a selection of Jira projects only answers their sprints and orphaned issues; the project routes are gone', async () => {
    const data = await (await fetch(`${baseUrl}/api/pull-requests?jira=SECOLLAB`)).json();
    assert.deepEqual(data.pullRequests, []);
    assert.equal(data.orphanedIssues.length, 13);
    for (const route of ['projects', 'pull-requests/SECOLLAB', 'sync-statuses/SECOLLAB']) {
        const response = await fetch(`${baseUrl}/api/${route}`);
        await response.arrayBuffer();
        assert.equal(response.status, 404, route);
    }
});

test('the catalogue of fixture mode: the tracked repositories and three more in two Bitbucket projects, five Jira projects, each with its tracked state and mapping; kept, read again on demand (#160)', async () => {
    const body = await (await fetch(`${baseUrl}/api/catalogue`)).json();
    assert.deepEqual(Object.keys(body).sort(), ['jiraProjects', 'missing', 'readAt', 'repositories']);
    assert.deepEqual(body.repositories.filter(repository => !repository.tracked).map(repository => repository.name), ['products.oslc.samples', 'products.secollab.docs', 'products.secollab.server']);
    assert.deepEqual([...new Set(body.repositories.map(repository => repository.project.key))].sort(), ['SEC_CORE', 'SEC_EILD_OSLC']);
    assert.deepEqual(body.jiraProjects.map(project => [project.key, project.tracked]), [['DOCS', false], ['PRDOSLC', true], ['SECOLLAB', true], ['WEBCMN', true], ['WEBOSLC', false]]);
    assert.deepEqual(body.repositories.find(repository => repository.name === 'products.web.oslc').mapping, { jiraProjects: ['PRDOSLC', 'WEBCMN'] });
    assert.equal(body.repositories.find(repository => repository.name === 'products.secollab.docs').mapping, null);
    assert.deepEqual(body.missing, { repositories: [], jiraProjects: [] });
    assert.equal((await (await fetch(`${baseUrl}/api/catalogue`)).json()).readAt, body.readAt, 'kept');
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok((await (await fetch(`${baseUrl}/api/catalogue?refresh=1`)).json()).readAt > body.readAt, 'read again');
});

test('a scan reads the Jira projects of each repository given and dates its mapping; a name outside the catalogue, none or over 100 is refused (#160)', async () => {
    const response = await writeJson('POST', 'scan', { repositories: ['products.oslc.samples', 'products.secollab.docs', 'products.oslc.samples'] });
    assert.equal(response.status, 200);
    const { scanned, failed } = await response.json();
    assert.deepEqual(failed, []);
    assert.deepEqual(Object.keys(scanned).sort(), ['products.oslc.samples', 'products.secollab.docs']);
    assert.deepEqual([scanned['products.oslc.samples'].jiraProjects, scanned['products.secollab.docs'].jiraProjects], [['PRDOSLC', 'WEBOSLC'], []]);
    assert.ok(!Number.isNaN(Date.parse(scanned['products.oslc.samples'].updatedAt)));
    const catalogue = await (await fetch(`${baseUrl}/api/catalogue`)).json();
    assert.deepEqual(catalogue.repositories.find(repository => repository.name === 'products.oslc.samples').mapping, scanned['products.oslc.samples']);
    const mappingsOf = async () => (await (await fetch(`${baseUrl}/api/catalogue`)).json()).repositories.map(repository => [repository.name, repository.mapping]);
    const mappingsBefore = await mappingsOf();
    for (const [body, error] of [
        [{ repositories: ['products.gone'] }, { error: 'Not in the catalogue', name: 'products.gone' }],
        [{ repositories: ['constructor'] }, { error: 'Not in the catalogue', name: 'constructor' }],
        [{ repositories: ['toString'] }, { error: 'Not in the catalogue', name: 'toString' }],
        [{ repositories: ['../products.oslc'] }, { error: 'Not in the catalogue', name: '../products.oslc' }],
        [{ repositories: ['products.oslc?x'] }, { error: 'Not in the catalogue', name: 'products.oslc?x' }],
        [{ repositories: [] }, { error: 'From 1 to 100 repository names' }],
        [{ repositories: Array.from({ length: 101 }, () => 'products.oslc') }, { error: 'From 1 to 100 repository names' }],
        [{ repositories: 'products.oslc' }, { error: 'From 1 to 100 repository names' }],
        [{ repositories: [7] }, { error: 'From 1 to 100 repository names' }],
        [[], { error: 'From 1 to 100 repository names' }]
    ]) {
        const refused = await writeJson('POST', 'scan', body);
        assert.deepEqual([refused.status, await refused.json()], [400, error], JSON.stringify(body).slice(0, 60));
    }
    assert.deepEqual(await mappingsOf(), mappingsBefore);
});

test('the write routes take JSON only, from a page of the build served, 100 kB at most, names of the catalogue only; each refusal is JSON and writes nothing (#160)', async () => {
    const before = await (await fetch(`${baseUrl}/api/tracked`)).json();
    const save = JSON.stringify({ repositories: ['products.oslc'], jiraProjects: ['PRDOSLC'] });
    const json = { 'Content-Type': 'application/json' };
    for (const [method, route] of [['PUT', '/api/tracked'], ['POST', '/api/scan']]) {
        for (const type of [undefined, 'text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
            const response = await rawRequest(method, route, type ? { 'Content-Type': type } : {}, save);
            assert.deepEqual([response.status, JSON.parse(response.body)], [415, { error: 'JSON only' }], `${method} ${type}`);
        }
        const stale = await rawRequest(method, route, { ...json, [pageBuildHeader]: '0000000000000000' }, save);
        assert.deepEqual([stale.status, JSON.parse(stale.body)], [409, { error: 'Page build' }], method);
        assert.equal(stale.headers[pageBuildHeader.toLowerCase()], pageBuildOf(path.join(root, 'public')));
        const broken = await rawRequest(method, route, json, '{ "repositories": [');
        assert.deepEqual([broken.status, JSON.parse(broken.body)], [400, { error: 'Body is not JSON' }], method);
        const large = await rawRequest(method, route, json, JSON.stringify({ repositories: ['x'.repeat(101 * 1024)] }));
        assert.deepEqual([large.status, JSON.parse(large.body)], [413, { error: 'Body over 100 kB' }], method);
        assert.equal((await rawRequest(method, route, { ...json, 'Sec-Fetch-Site': 'cross-site' }, save)).status, 403, method);
    }
    for (const [body, error] of [
        [{ repositories: 'products.oslc', jiraProjects: [] }, { error: 'repositories and jiraProjects must be lists of names' }],
        [{ repositories: ['products.oslc', 7], jiraProjects: [] }, { error: 'repositories and jiraProjects must be lists of names' }],
        [[], { error: 'repositories and jiraProjects must be lists of names' }],
        [{ repositories: ['constructor'], jiraProjects: [] }, { error: 'Not in the catalogue', name: 'constructor' }],
        [{ repositories: ['products.gone'], jiraProjects: [] }, { error: 'Not in the catalogue', name: 'products.gone' }],
        [{ repositories: ['toString'], jiraProjects: [] }, { error: 'Not in the catalogue', name: 'toString' }],
        [{ repositories: [], jiraProjects: ['__proto__'] }, { error: 'Not in the catalogue', name: '__proto__' }]
    ]) {
        const refused = await writeJson('PUT', 'tracked', body);
        assert.deepEqual([refused.status, await refused.json()], [400, error], JSON.stringify(body));
    }
    assert.deepEqual(await (await fetch(`${baseUrl}/api/tracked`)).json(), before);
});

test('a save changes the tracked set at once: the next build reads the keys of the Jira projects tracked now, a name no longer tracked gets a 404, each answer carries the tracked set (#160)', async () => {
    const before = await (await fetch(`${baseUrl}/api/tracked`)).json();
    const keysOf = data => Object.values(data.jiraIssuesMap).flat();
    const common = await (await fetch(`${baseUrl}/api/pull-requests?repository=products.web.common`)).json();
    assert.ok(keysOf(common).some(key => key.startsWith('WEBCMN-')));
    try {
        const saved = await writeJson('PUT', 'tracked', { repositories: before.repositories.map(repository => repository.name), jiraProjects: ['PRDOSLC', 'SECOLLAB'] });
        assert.equal(saved.status, 200);
        const body = await saved.json();
        assert.deepEqual(body, await (await fetch(`${baseUrl}/api/tracked`)).json());
        assert.deepEqual(body.jiraProjects, ['PRDOSLC', 'SECOLLAB']);
        const after = await (await fetch(`${baseUrl}/api/pull-requests?repository=products.web.common`)).json();
        assert.deepEqual(keysOf(after).filter(key => key.startsWith('WEBCMN-')), [], 'not the answer cached before the save');
        assert.notEqual(after.dataHash, common.dataHash);
        assert.deepEqual(after.tracked, body);
        const gone = await fetch(`${baseUrl}/api/pull-requests?repository=products.web.common&jira=WEBCMN`);
        assert.deepEqual([gone.status, await gone.json()], [404, { error: 'Not tracked', name: 'WEBCMN' }]);
        const fewer = await writeJson('PUT', 'tracked', { repositories: ['products.oslc', 'products.oslc.samples'], jiraProjects: ['PRDOSLC', 'WEBOSLC'] });
        assert.deepEqual((await fewer.json()).repositories.map(repository => repository.name), ['products.oslc', 'products.oslc.samples']);
        assert.equal((await fetch(`${baseUrl}/api/pull-requests?repository=products.web.common`)).status, 404);
        const added = await (await fetch(`${baseUrl}/api/pull-requests?repository=products.oslc.samples&jira=WEBOSLC`)).json();
        assert.deepEqual(added.pullRequests, [], 'the fixtures generate no pull request for a repository they do not track at start');
    } finally {
        const restored = await writeJson('PUT', 'tracked', { repositories: before.repositories.map(repository => repository.name), jiraProjects: before.jiraProjects });
        assert.equal(restored.status, 200);
    }
    assert.deepEqual(await (await fetch(`${baseUrl}/api/tracked`)).json(), before);
});

test('the export holds the tracked set, the mappings and no SYNC result in fixture mode, and no credential (#164)', async () => {
    const response = await fetch(`${baseUrl}/api/export`);
    assert.equal(response.status, 200);
    const text = await response.text();
    const body = JSON.parse(text);
    const tracked = await (await fetch(`${baseUrl}/api/tracked`)).json();
    assert.deepEqual(Object.keys(body).sort(), ['exportedAt', 'format', 'syncResults', 'tracked', 'version']);
    assert.deepEqual([body.format, body.version], ['pr-tree-export', 1]);
    assert.ok(Math.abs(Date.parse(body.exportedAt) - Date.now()) < 60000, 'the server\'s clock');
    assert.deepEqual([body.tracked.repositories, body.tracked.jiraProjects], [tracked.repositories.map(repository => repository.name), tracked.jiraProjects]);
    assert.deepEqual(body.tracked.mappings['products.web.oslc'], { jiraProjects: ['PRDOSLC', 'WEBCMN'] });
    assert.deepEqual(body.syncResults, { conflictRuleVersion, entries: {} });
    assert.doesNotMatch(text, /password|apiKey|username|bbAuth|jiraAuth/);
});

test('an import merges what the catalogue knows and drops the rest; it never changes the tracked set, and an export imported back changes nothing (#164)', async () => {
    const before = await (await fetch(`${baseUrl}/api/tracked`)).json();
    const syncCacheFile = path.join(root, 'sync-cache.json');
    const syncCacheBefore = existsSync(syncCacheFile) ? readFileSync(syncCacheFile, 'utf8') : null;
    const response = await writeJson('POST', 'import', {
        format: 'pr-tree-export', version: 1, exportedAt: new Date().toISOString(),
        tracked: {
            repositories: ['products.oslc.samples', 'products.gone', 'constructor', 7],
            jiraProjects: ['WEBOSLC', 'GONE', '__proto__'],
            mappings: { 'products.secollab.server': { jiraProjects: ['DOCS', 'NOPE'], updatedAt: '2026-12-01T00:00:00.000Z' }, 'products.gone': { jiraProjects: ['DOCS'] } }
        },
        syncResults: { conflictRuleVersion, entries: { 'products.oslc/aaaaaaa..bbbbbbb': { conflicts: false, computedAt: new Date().toISOString() } } }
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
        tracked: { repositories: ['products.oslc.samples'], jiraProjects: ['WEBOSLC'] },
        mappings: { merged: 1, kept: 0, dropped: 1 },
        syncResults: { added: 0, kept: 0, dropped: 1 },
        unknown: { repositories: ['constructor', 'products.gone'], jiraProjects: ['GONE', '__proto__'] }
    });
    const catalogue = await (await fetch(`${baseUrl}/api/catalogue`)).json();
    assert.deepEqual(catalogue.repositories.find(repository => repository.name === 'products.secollab.server').mapping, { jiraProjects: ['DOCS'], updatedAt: '2026-12-01T00:00:00.000Z' }, 'never scanned by an earlier test: taken');
    assert.deepEqual(await (await fetch(`${baseUrl}/api/tracked`)).json(), before, 'the tracked set unchanged: the page ticks, the user saves');
    assert.equal(existsSync(syncCacheFile) ? readFileSync(syncCacheFile, 'utf8') : null, syncCacheBefore, 'fixture mode writes no sync-cache.json');
    const exported = await (await fetch(`${baseUrl}/api/export`)).json();
    const again = await (await writeJson('POST', 'import', exported)).json();
    assert.deepEqual(again, {
        tracked: { repositories: before.repositories.map(repository => repository.name), jiraProjects: before.jiraProjects },
        mappings: { merged: 0, kept: Object.keys(exported.tracked.mappings).length, dropped: 0 },
        syncResults: { added: 0, kept: 0, dropped: 0 },
        unknown: { repositories: [], jiraProjects: [] }
    }, 'imported back: every mapping kept');
    assert.deepEqual((await (await fetch(`${baseUrl}/api/export`)).json()).tracked, exported.tracked, 'imported back: nothing changed');
});

test('the import takes JSON only, from a page of the build served, 2 MB at most, an export only; each refusal is JSON and writes nothing (#164)', async () => {
    const before = await (await fetch(`${baseUrl}/api/export`)).json();
    const json = { 'Content-Type': 'application/json' };
    const file = JSON.stringify({ format: 'pr-tree-export', version: 1, tracked: { mappings: { 'products.oslc': { jiraProjects: ['DOCS'], updatedAt: '2030-01-01T00:00:00.000Z' } } } });
    for (const type of [undefined, 'text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
        const response = await rawRequest('POST', '/api/import', type ? { 'Content-Type': type } : {}, file);
        assert.deepEqual([response.status, JSON.parse(response.body)], [415, { error: 'JSON only' }], String(type));
    }
    assert.equal((await rawRequest('POST', '/api/import', { ...json, 'Sec-Fetch-Site': 'cross-site' }, file)).status, 403);
    const stale = await rawRequest('POST', '/api/import', { ...json, [pageBuildHeader]: '0000000000000000' }, file);
    assert.deepEqual([stale.status, JSON.parse(stale.body)], [409, { error: 'Page build' }]);
    const broken = await rawRequest('POST', '/api/import', json, '{ "format": ');
    assert.deepEqual([broken.status, JSON.parse(broken.body)], [400, { error: 'Body is not JSON' }]);
    const large = await rawRequest('POST', '/api/import', json, JSON.stringify({ format: 'pr-tree-export', version: 1, tracked: { repositories: ['x'.repeat(2.1 * 1024 * 1024)] } }));
    assert.deepEqual([large.status, JSON.parse(large.body)], [413, { error: 'Body over 2 MB' }]);
    const middle = await writeJson('POST', 'import', { format: 'pr-tree-export', version: 1, tracked: { repositories: ['x'.repeat(150 * 1024)] } });
    assert.equal(middle.status, 200, 'over the other write routes\' 100 kB, under 2 MB');
    for (const body of [{ version: 1, repositories: [], jiraProjects: [], mappings: {} }, { version: 1, entries: {} }, [], { format: 'pr-tree-export', version: 2, tracked: {} }]) {
        const refused = await writeJson('POST', 'import', body);
        assert.deepEqual([refused.status, await refused.json()], [400, { error: 'Not a pr-tree export' }], JSON.stringify(body));
    }
    assert.deepEqual((await (await fetch(`${baseUrl}/api/export`)).json()).tracked, before.tracked);
});

test('/api/setup answers the setup, the page\'s defaults until a Save; a Save replaces it (#171)', async () => {
    const read = async () => (await fetch(`${baseUrl}/api/setup`)).json();
    assert.deepEqual(await read(), defaultSetup);
    const sourcetree = { ...defaultSetup, git: 'sourcetree' };
    const saved = await writeJson('PUT', 'setup', sourcetree);
    assert.deepEqual([saved.status, await saved.json()], [200, sourcetree]);
    assert.deepEqual(await read(), sourcetree);
    assert.equal((await writeJson('PUT', 'setup', defaultSetup)).status, 200);
    assert.doesNotMatch(await (await fetch(`${baseUrl}/api/export`)).text(), /sourcetree|"git"|clonesFolder/, 'the export leaves the setup out (§5.6)');
});

test('a Save of the setup takes JSON only, from a page of the build served, 100 kB at most, the fields known only; each refusal is JSON and writes nothing (#171)', async () => {
    const send = (headers, body) => fetch(`${baseUrl}/api/setup`, { method: 'PUT', headers, body });
    const json = { 'Content-Type': 'application/json' };
    for (const [headers, body, status, answer] of [
        [{ 'Content-Type': 'text/plain' }, '{"git":"sourcetree"}', 415, { error: 'JSON only' }],
        [{ ...json, [pageBuildHeader]: 'another' }, '{"git":"sourcetree"}', 409, { error: 'Page build' }],
        [json, JSON.stringify({ git: 'x'.repeat(100 * 1024) }), 413, { error: 'Body over 100 kB' }],
        [json, '{"git":', 400, { error: 'Body is not JSON' }],
        [json, '[]', 400, { error: 'The setup must be an object' }],
        [json, '{}', 400, { error: 'Missing field', field: 'git' }],
        [json, '{"git":"sourcetree"}', 400, { error: 'Missing field', field: 'claude' }],
        [json, '{"git":"sourcetree","editor":"vim"}', 400, { error: 'Unknown field', field: 'editor' }],
        [json, '{"git":"svn"}', 400, { error: 'git must be "cli" or "sourcetree"', field: 'git' }],
        [json, JSON.stringify({ ...defaultSetup, clonesFolder: '//server/share' }), 400, { error: 'clonesFolder must be "" or an absolute path, not a network path, without ".." nor invisible characters', field: 'clonesFolder' }]
    ]) {
        const refused = await send(headers, body);
        assert.deepEqual([refused.status, await refused.json()], [status, answer], body.slice(0, 60));
    }
    assert.deepEqual(await (await fetch(`${baseUrl}/api/setup`)).json(), defaultSetup);
});

test('fixture mode neither reads nor writes tracked.json nor setup.json', () => {
    for (const [name, before_] of [['tracked.json', trackedBefore], ['setup.json', setupBefore]]) {
        assert.equal(mtimeOf(name), before_, name);
    }
});

test('the cache statistics answer the five counters of node-cache and each entry with its expiry', async () => {
    const response = await fetch(`${baseUrl}/api/cache/stats`);
    assert.equal(response.status, 200);
    const stats = await response.json();
    assert.deepEqual(Object.keys(stats).sort(), ['entries', 'hits', 'keys', 'ksize', 'misses', 'vsize']);
    for (const [key, value] of Object.entries(stats)) if (key !== 'entries') assert.equal(typeof value, 'number', key);
    // The tests above filled the cache: selection data at least
    // (sync statuses are kept during a rate-limit pause only, #49)
    assert.ok(stats.keys >= 2, `${stats.keys} keys`);
    assert.ok(stats.hits > 0 && stats.misses > 0);
    assert.equal(stats.entries.length, stats.keys);
    const keys = stats.entries.map(entry => entry.key);
    assert.ok(keys.some(key => key.startsWith('selection_')), keys.join(', '));
    for (const entry of stats.entries) assert.ok(entry.expiresAt === null || !Number.isNaN(Date.parse(entry.expiresAt)), entry.key);
});

// fetch cannot set the Host header: a raw request to 127.0.0.1 with the given headers
function rawGet(urlPath, headers) {
    return new Promise((resolve, reject) => {
        const request_ = request({ host: '127.0.0.1', port: new URL(baseUrl).port, path: urlPath, headers }, response => {
            let body = '';
            response.on('data', chunk => { body += chunk; });
            response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
        });
        request_.on('error', reject);
        request_.end();
    });
}

// A request with a method, headers and a body of our choosing (fetch adds a Content-Type of its own to a string body)
function rawRequest(method, urlPath, headers = {}, body = undefined) {
    return new Promise((resolve, reject) => {
        const port = new URL(baseUrl).port;
        const request_ = request({ host: '127.0.0.1', port, method, path: urlPath, headers: { Host: `localhost:${port}`, ...headers } }, response => {
            let text = '';
            response.on('data', chunk => { text += chunk; });
            response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: text }));
        });
        request_.on('error', reject);
        request_.end(body);
    });
}
const writeJson = (method, route, body) => fetch(`${baseUrl}/api/${route}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('a request addressed to another host name gets a 403 on every route: a DNS-rebinding page reads nothing (#98)', async () => {
    const port = new URL(baseUrl).port;
    for (const urlPath of [`/api/pull-requests?${secollab}`, '/api/version', '/', '/README.md']) {
        const response = await rawGet(urlPath, { Host: `evil.example:${port}` });
        assert.equal(response.status, 403, urlPath);
        assert.match(JSON.parse(response.body).error, /PR_TREE_ALLOWED_HOSTS/);
    }
    for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]) {
        assert.equal((await rawGet('/api/version', { Host: host })).status, 200, host);
    }
});

test('an /api request a browser sends from another site gets a 403, a link from another site still opens the page (#98)', async () => {
    const crossSite = { 'Sec-Fetch-Site': 'cross-site' };
    const sync = await fetch(`${baseUrl}/api/sync-statuses?${oslc}`, { headers: crossSite });
    assert.equal(sync.status, 403);
    assert.deepEqual(await sync.json(), { error: 'Cross-site request refused' });
    assert.equal((await fetch(`${baseUrl}/api/version`, { headers: { 'Sec-Fetch-Site': 'same-site' } })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/version`, { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status, 200);
    assert.equal((await fetch(`${baseUrl}/`, { headers: { ...crossSite, 'Sec-Fetch-Mode': 'navigate' } })).status, 200);
});

test('the server listens on the loopback interface only by default: the other addresses of the machine are refused (#98)', async t => {
    const addresses = Object.values(networkInterfaces()).flat().filter(({ family, internal }) => family === 'IPv4' && !internal);
    if (addresses.length === 0) {
        t.skip('no network interface besides the loopback one');
        return;
    }
    const error = await new Promise(resolve => {
        const socket = connect({ host: addresses[0].address, port: Number(new URL(baseUrl).port) });
        socket.on('connect', () => { socket.destroy(); resolve(null); });
        socket.on('error', resolve);
        // An interface that drops packets (a VPN, a firewall) never answers: unreachable as well
        socket.setTimeout(2000, () => { socket.destroy(); resolve({ code: 'ETIMEDOUT' }); });
    });
    assert.ok(['ECONNREFUSED', 'ETIMEDOUT'].includes(error?.code), `${addresses[0].address} must not be reachable`);
});

test('the IPv6 loopback answers too, on the same port: localhost may resolve to ::1 alone (#98)', async t => {
    if (!Object.values(networkInterfaces()).flat().some(({ address, internal }) => internal && address === '::1')) {
        t.skip('no IPv6 loopback');
        return;
    }
    const response = await fetch(`http://[::1]:${new URL(baseUrl).port}/api/version`);
    assert.equal(response.status, 200);
});

test('every answer of the app carries the Content-Security-Policy and the security headers, a refusal included; Express does not announce itself (#110)', async () => {
    const port = new URL(baseUrl).port;
    const responses = [
        await fetch(`${baseUrl}/`), await fetch(`${baseUrl}/app.js`), await fetch(`${baseUrl}/README.md`),
        await fetch(`${baseUrl}/api/version`), await fetch(`${baseUrl}/api/pull-requests?repository=NO_SUCH_REPOSITORY`)
    ].map(response => name => response.headers.get(name));
    const refused = await rawGet('/', { Host: `evil.example:${port}` });
    assert.equal(refused.status, 403);
    for (const get of [...responses, name => refused.headers[name] ?? null]) {
        assert.equal(get('content-security-policy'), contentSecurityPolicy);
        assert.equal(get('x-content-type-options'), 'nosniff');
        assert.equal(get('referrer-policy'), 'no-referrer');
        assert.equal(get('x-powered-by'), null);
    }
    // The policy itself: the page's own origin only, no inline script, no eval; style attributes only (Bitbucket's tables)
    const directives = contentSecurityPolicy.split('; ');
    for (const directive of ["default-src 'self'", "script-src 'self'", "style-src 'self'", "style-src-attr 'unsafe-inline'", "font-src 'self'",
        "img-src 'self' https: data:", "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"]) {
        assert.ok(directives.includes(directive), directive);
    }
    assert.deepEqual(directives.filter(directive => /unsafe/.test(directive)), ["style-src-attr 'unsafe-inline'"]);
    // Express's own pages (a static file not found) keep its stricter policy
    assert.equal((await fetch(`${baseUrl}/no-such-file.js`)).headers.get('content-security-policy'), "default-src 'none'");
});

test('the page has nothing the policy would block: no inline script, no inline event handler, no <style>, no javascript: URL (#110)', async () => {
    const html = withoutComments(await (await fetch(`${baseUrl}/`)).text());
    for (const [, attributes, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
        assert.match(attributes, /\bsrc=/, 'every script is a file');
        assert.equal(body.trim(), '', 'no inline script');
    }
    // The page and the markup the scripts build or set: an attribute inside a tag, or set by setAttribute
    const publicDir = path.join(root, 'public');
    const sources = { 'index.html': html, 'admin.html': withoutComments(await (await fetch(`${baseUrl}/admin.html`)).text()), ...Object.fromEntries(readdirSync(publicDir).filter(name => /\.m?js$/.test(name))
        .map(name => [name, readFileSync(path.join(publicDir, name), 'utf8')])) };
    const blocked = {
        'an inline event handler': /<[a-z][^<>]*\son[a-z]+\s*=/i,
        'a handler set as an attribute': /setAttribute\(\s*['"`]on[a-z]+['"`]/i,
        'a <style> element': /<style\b/i,
        'a javascript: URL': /javascript:/i
    };
    for (const [name, source] of Object.entries(sources)) {
        for (const [what, pattern] of Object.entries(blocked)) assert.doesNotMatch(source, pattern, `${name} has ${what}`);
    }
});
