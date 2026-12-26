import { forgeFailure, unavailable } from './failures.js';
import { changeRequestUrl, isRecord, latestVersion } from './mapping.js';
import { buildPatch } from './patch.js';
const PAGE_SIZE = 100;
function text(value) {
    return typeof value === 'string' && value !== '' ? value : undefined;
}
function count(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}
function unexpected(message) {
    return { ok: false, failure: unavailable(message) };
}
function currentVersion(value) {
    if (!isRecord(value) || !isRecord(value.merge_request))
        return undefined;
    return isRecord(value.version) ? value.version : latestVersion(value.merge_request);
}
function isFailure(value) {
    return !Array.isArray(value);
}
/** Read an MR's commits by its recorded merge base and head, then verify the MR did not move while paging. */
export async function readCommits(cli, ref, version, signal, limit = 250) {
    if (!Number.isSafeInteger(limit) || limit <= 0)
        throw new Error('codebase-mr-review: the commit limit must be positive');
    const pages = new Map();
    const positions = [];
    const seen = new Set();
    const readPage = async (page) => {
        const cached = pages.get(page);
        if (cached !== undefined)
            return cached;
        const result = await cli.json([
            'codebase', 'commit', 'list', '--repo-id', version.repositoryId,
            '--base', version.baseSha, '--target', version.headSha,
            '--page', String(page), '--page-size', String(PAGE_SIZE),
        ], signal);
        if (!result.ok)
            return forgeFailure(result.failure);
        if (!isRecord(result.value) || !Array.isArray(result.value.commits)
            || count(result.value.page_number) !== page || count(result.value.page_size) !== PAGE_SIZE) {
            return { code: 'unavailable', message: 'Codebase returned an inconsistent commit page' };
        }
        const commits = [];
        for (const raw of result.value.commits) {
            if (!isRecord(raw))
                return { code: 'unavailable', message: 'Codebase returned an invalid commit' };
            const sha = text(raw.Id);
            const title = text(raw.Title);
            const authoredAt = isRecord(raw.Author) ? text(raw.Author.Date) : undefined;
            if (sha === undefined || title === undefined || authoredAt === undefined || !Array.isArray(raw.Parents)
                || raw.Parents.some(parent => text(parent) === undefined)) {
                return { code: 'unavailable', message: 'Codebase returned incomplete commit metadata' };
            }
            if (seen.has(sha))
                return { code: 'unavailable', message: 'Codebase commit pagination returned a duplicate commit' };
            seen.add(sha);
            commits.push({
                sha, title, parent: text(raw.Parents[0]) ?? null, authoredAt,
                author: isRecord(raw.Author) ? text(raw.Author.Name) ?? text(raw.Author.Email) ?? null : null,
            });
        }
        pages.set(page, commits);
        return commits;
    };
    const first = await readPage(1);
    if (isFailure(first))
        return first;
    if (first.length > 0 && first[0].sha.toLowerCase() !== version.headSha.toLowerCase()) {
        return { code: 'stale', message: 'The merge request head differs from the commit range' };
    }
    let total = version.expectedCommits;
    if (total !== undefined && total !== first.length && first.length < PAGE_SIZE) {
        return { code: 'unavailable', message: 'The merge request commit count does not match its versions' };
    }
    if (total !== undefined && total > 0 && first.length === 0)
        return { code: 'unavailable', message: 'Codebase returned no MR commits' };
    if (total === undefined) {
        let page = 2;
        let current = first;
        while (current.length === PAGE_SIZE) {
            current = await readPage(page);
            if (isFailure(current))
                return current;
            page += 1;
        }
        total = [...pages.values()].reduce((sum, entries) => sum + entries.length, 0);
    }
    else {
        for (let page = 1; (page - 1) * PAGE_SIZE < total; page += 1) {
            const entries = await readPage(page);
            if (isFailure(entries))
                return entries;
            if (entries.length !== Math.min(PAGE_SIZE, total - (page - 1) * PAGE_SIZE)) {
                return { code: 'unavailable', message: 'Codebase commit pagination stopped before the reported total' };
            }
        }
    }
    for (const [page, entries] of pages) {
        entries.forEach((commit, index) => positions.push({ position: (page - 1) * PAGE_SIZE + index, commit }));
    }
    positions.sort((left, right) => left.position - right.position);
    if (positions.length !== total)
        return { code: 'unavailable', message: 'Codebase changed the MR commits while they were read' };
    const oldest = positions.slice(-Math.min(limit, total)).map(entry => entry.commit).reverse();
    const current = await cli.json(['codebase', 'mr', 'get', changeRequestUrl(ref)], signal);
    if (!current.ok)
        return forgeFailure(current.failure);
    if (!isRecord(current.value) || !isRecord(current.value.merge_request))
        return { code: 'unavailable', message: 'Codebase returned no merge request after listing commits' };
    const mr = current.value.merge_request;
    const latest = currentVersion(current.value);
    const currentCount = count(mr.CommitsCount);
    if (text(latest?.SourceCommitId)?.toLowerCase() !== version.headSha.toLowerCase()
        || text(latest?.BaseCommitId)?.toLowerCase() !== version.baseSha.toLowerCase()
        || (text(mr.TargetRepoId) !== undefined && text(mr.TargetRepoId) !== version.repositoryId)
        || (currentCount !== undefined && currentCount !== total)) {
        return { code: 'stale', message: 'The merge request version changed while its commits were read' };
    }
    return { headSha: version.headSha, commits: oldest, truncated: total > oldest.length };
}
/** Read an exact two-commit patch through the raw content endpoint; the statistics-only compare command is not enough. */
export async function compareCommits(cli, repositoryId, baseSha, headSha, signal) {
    const result = await cli.raw([
        'ListDiffFileContents', '-f', `RepoId=${repositoryId}`,
        '-F', `FromCommit=${baseSha}`, '-F', `ToCommit=${headSha}`,
        '-F', 'IsStraight=true', '-F', 'Context=3',
    ], signal);
    if (!result.ok)
        return forgeFailure(result.failure);
    const response = isRecord(result.value) ? result.value.Result : undefined;
    if (!isRecord(response) || !Array.isArray(response.Files))
        return { code: 'unavailable', message: 'Codebase returned no comparison files' };
    for (const file of response.Files) {
        if (!isRecord(file) || text(file.FromCommit)?.toLowerCase() !== baseSha.toLowerCase()
            || text(file.ToCommit)?.toLowerCase() !== headSha.toLowerCase()) {
            return { code: 'unavailable', message: 'Codebase returned a comparison for different commits' };
        }
        if (file.TooLarge === true || file.Truncated === true)
            return { code: 'too-large', message: 'Codebase truncated the comparison' };
        if (file.IsBinary !== true && typeof file.RawPatch !== 'string')
            return { code: 'unavailable', message: 'Codebase omitted a file patch from the comparison' };
    }
    const built = buildPatch({ files: response.Files });
    return built.kind === 'patch' ? built.patch : {
        code: built.reason === 'too-large' ? 'too-large' : 'unavailable', message: built.message,
    };
}
