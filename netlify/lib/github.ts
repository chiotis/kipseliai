// Reads and writes repository files through the GitHub REST API.
// Every write is one commit on CONTENT_BRANCH (default: main); Netlify deploys it.

export interface Author { name: string; email: string }
export interface FileChange { path: string; content: string | Uint8Array }

export interface Repo {
  /** Text of a file at the branch head, or null when it does not exist. */
  read(path: string): Promise<string | null>;
  exists(path: string): Promise<boolean>;
  /** File names in a folder at the branch head. */
  list(dir: string): Promise<string[]>;
  /**
   * Runs `build` against the current head and commits what it returns.
   * If someone else committed in between, it re-reads and runs `build` again.
   */
  transact(message: string, author: Author, build: (read: (p: string) => Promise<string | null>) => Promise<FileChange[]>): Promise<{ sha: string; url: string }>;
  recent(limit: number): Promise<{ sha: string; message: string; author: string; date: string; url: string }[]>;
}

const API = 'https://api.github.com';

export function githubRepo(opts: { token: string; repo: string; branch: string; fetch?: typeof fetch }): Repo {
  const f = opts.fetch ?? fetch;
  const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');

  async function gh(method: string, path: string, body?: unknown): Promise<any> {
    const res = await f(`${API}/repos/${opts.repo}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${opts.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'kipseli-mcp',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const text = await res.text();
      const err: any = new Error(`GitHub ${method} ${path}: ${res.status} ${text.slice(0, 300)}`);
      err.status = res.status;
      throw err;
    }
    return res.status === 204 ? null : res.json();
  }

  async function readAt(ref: string, path: string): Promise<string | null> {
    const r = await gh('GET', `/contents/${enc(path)}?ref=${encodeURIComponent(ref)}`);
    if (!r || Array.isArray(r)) return null;
    if (r.content) return Buffer.from(r.content, 'base64').toString('utf8');
    // Files over 1 MB come without content: fetch the blob.
    const b = await gh('GET', `/git/blobs/${r.sha}`);
    return Buffer.from(b.content, 'base64').toString('utf8');
  }

  const head = async () => (await gh('GET', `/git/ref/heads/${encodeURIComponent(opts.branch)}`)).object.sha as string;

  return {
    read: (p) => readAt(opts.branch, p),
    async exists(p) {
      const r = await gh('GET', `/contents/${enc(p)}?ref=${encodeURIComponent(opts.branch)}`);
      return !!r;
    },
    async list(dir) {
      const r = await gh('GET', `/contents/${enc(dir)}?ref=${encodeURIComponent(opts.branch)}`);
      return Array.isArray(r) ? r.filter((x: any) => x.type === 'file').map((x: any) => x.name) : [];
    },
    async transact(message, author, build) {
      for (let attempt = 0; ; attempt++) {
        const base = await head();
        const changes = await build((p) => readAt(base, p));
        if (!changes.length) throw new Error('Nothing to change.');
        const baseCommit = await gh('GET', `/git/commits/${base}`);
        const tree = [];
        for (const c of changes) {
          const bytes = typeof c.content === 'string' ? Buffer.from(c.content, 'utf8') : Buffer.from(c.content);
          const blob = await gh('POST', '/git/blobs', { content: bytes.toString('base64'), encoding: 'base64' });
          tree.push({ path: c.path, mode: '100644', type: 'blob', sha: blob.sha });
        }
        const newTree = await gh('POST', '/git/trees', { base_tree: baseCommit.tree.sha, tree });
        const date = new Date().toISOString();
        const commit = await gh('POST', '/git/commits', {
          message, tree: newTree.sha, parents: [base], author: { ...author, date },
        });
        try {
          await gh('PATCH', `/git/refs/heads/${encodeURIComponent(opts.branch)}`, { sha: commit.sha, force: false });
          return { sha: commit.sha, url: `https://github.com/${opts.repo}/commit/${commit.sha}` };
        } catch (e: any) {
          if (e.status === 422 && attempt < 3) continue; // branch moved: redo on the new head
          throw e;
        }
      }
    },
    async recent(limit) {
      const list = (await gh('GET', `/commits?sha=${encodeURIComponent(opts.branch)}&per_page=${Math.min(limit, 50)}`)) || [];
      return list.map((c: any) => ({
        sha: c.sha.slice(0, 7),
        message: c.commit.message.split('\n')[0],
        author: c.commit.author.name,
        date: c.commit.author.date,
        url: c.html_url,
      }));
    },
  };
}
