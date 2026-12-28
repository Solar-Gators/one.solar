/**
 * Were these exact files tested already? A pull request that was up to date with main is merged as exactly what its tests
 * ran on, so the deploy needn't run them again. Any doubt, or no answer from GitHub: no, and every test runs.
 *
 *   node tools/already-tested.mjs name     the name of the note CI leaves when a pull request's tests all passed
 *   node tools/already-tested.mjs check    is there such a note for this merge? Writes tested=true/false for deploy.yml
 *
 * The note is an empty artifact. Its name holds the fingerprint of every file (git's tree) and the commit on main it was
 * tested on top of. It counts only if it comes from a run that is finished and passed, of our own ci.yml, for a branch of
 * this repository, and for the very commit this merge brought in. GitHub deletes it after 3 days.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const WAIT_MS = 10_000, TRIES = 12;   // merging by itself starts the deploy while the pull request's run is still closing

export const noteName = ({ tree, base }) => `tested-${tree}-${base}`;

/** This run may vouch for the merge: finished, passed, our CI, our own branch, the commit that was merged. */
export const trusted = (run, { repo, head }) => run.event === 'pull_request' && run.path === '.github/workflows/ci.yml'
  && run.status === 'completed' && run.conclusion === 'success' && run.head_sha === head
  && run.repository?.full_name === repo && run.head_repository?.full_name === repo;

/**
 * { tested, why }. `merge`: { tree, parents } of the commit being published. `get(path)`: GitHub's answer about this
 * repository. Tested means a trusted run left the note with exactly these files on exactly this main.
 */
export async function alreadyTested(merge, repo, get, wait = (ms) => new Promise((ok) => setTimeout(ok, ms))) {
  const [base, head, ...more] = merge.parents;
  if (!head || more.length) return { tested: false, why: 'this is not the merge of one pull request' };
  for (let i = 0; ; i++) {
    const { workflow_runs: runs } = await get(`actions/runs?event=pull_request&head_sha=${head}&per_page=50`);
    for (const run of runs.filter((r) => trusted(r, { repo, head }))) {
      const { artifacts } = await get(`actions/runs/${run.id}/artifacts?per_page=100`);
      if (artifacts.some((a) => a.name === noteName({ tree: merge.tree, base }) && !a.expired)) return { tested: true, why: `run ${run.id} tested exactly these files` };
    }
    if (!runs.some((r) => r.status !== 'completed')) return { tested: false, why: 'no passed run tested exactly these files on this main' };
    if (i + 1 >= TRIES) return { tested: false, why: "the pull request's run is still going" };
    await wait(WAIT_MS);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const here = () => {
    const [tree, parents] = git('show', '-s', '--format=%T%n%P', 'HEAD').split('\n');
    return { tree, parents: (parents || '').split(' ').filter(Boolean) };
  };
  if (process.argv[2] === 'name') {
    const { tree, parents } = here();
    console.log(noteName({ tree, base: parents[0] }));
  } else if (process.argv[2] === 'check') {
    const { GITHUB_REPOSITORY: repo, GITHUB_TOKEN: token, GITHUB_OUTPUT: output } = process.env;
    const get = async (path) => {
      const ask = (headers) => fetch(`https://api.github.com/repos/${repo}/${path}`, { headers, signal: AbortSignal.timeout(20_000) });
      let res = await ask(token ? { authorization: `Bearer ${token}` } : {});
      // This repository is public, so anyone may read its runs, also when the workflow's own token may not.
      if (token && [401, 403, 404].includes(res.status)) res = await ask({});
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      return res.json();
    };
    const { tested, why } = await alreadyTested(here(), repo, get).catch((err) => ({ tested: false, why: err.message }));
    console.log(tested ? `Tested already: ${why}. Publishing without running the tests again.` : `Running every test: ${why}.`);
    if (output) appendFileSync(output, `tested=${tested}\n`);
  } else {
    console.error('Say "name" or "check".');
    process.exit(1);
  }
}
