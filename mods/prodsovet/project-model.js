// SPDX-License-Identifier: Apache-2.0
// Stable checkout identities, independent of terminal cwd, names and agent status.
import { isWindowsPath, join, native, samePath } from "./filesystem.js";

export async function discoverProjectFolders(exec, folders) {
  const roots = new Map();
  for (const { machine = null, folder, name } of folders.filter(x => x && typeof x === "object")) {
    if ((machine !== null && typeof machine !== "string") || typeof folder !== "string" || !folder.startsWith("/")) continue;
    const root = folder.replace(/\/+$/, "") || "/", key = pathKey(machine, root);
    roots.set(key, { key, machine, folder: root, name: typeof name === "string" && name.trim() ? name : leaf(root) });
  }
  return Promise.all([...roots.values()].map(async group => {
    const { folder, machine } = group;
    const result = await exec("find", [".", "-mindepth", "2", "-maxdepth", "2", "-name", ".git", "-print0"], { cwd: folder, on: machine, timeout: 8000 }).catch(() => null);
    const repos = (result?.code === 0 ? result.stdout : "").split("\0")
      .map(path => /^\.\/([^/]+)\/\.git$/.exec(path)?.[1]).filter(Boolean).map(name => join(folder, name)).sort();
    return { ...group, repos };
  }));
}
// Keep display paths intact; only identity keys fold Windows case/separators.
export const pathKey = (on, path) => JSON.stringify([on ?? null, isWindowsPath(path) ? native(path).toLowerCase() : path]);
export const leaf = path => path?.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || "/";
// Git prints Windows folders as C:/x/y; Herdr reports them as C:\x\y. Use one form.
const gitPath = path => native(path);

export async function inspectCheckout(exec, cwd, on, previous) {
  const git = args => exec("git", args, { cwd, on, timeout: 8000 });
  try {
    const [top, common, branch] = await Promise.all([
      git(["rev-parse", "--path-format=absolute", "--show-toplevel"]),
      git(["rev-parse", "--path-format=absolute", "--git-common-dir"]),
      git(["symbolic-ref", "--quiet", "--short", "HEAD"]),
    ]);
    if (top.code || common.code) {
      if (/not a git repository/i.test(top.stderr || common.stderr)) return { cwd, on, kind: "folder" };
      return { ...previous, cwd, on, unavailable: true };
    }
    const root = gitPath(top.stdout.trimEnd()), repo = gitPath(common.stdout.trimEnd());
    const sep = isWindowsPath(root) ? "\\" : "/";
    const main = (isWindowsPath(repo) ? repo.toLowerCase() : repo).endsWith(`${sep}.git`) ? repo.slice(0, -5) : repo;
    const own = root.endsWith(sep) ? `${root}.git` : `${root}${sep}.git`;
    return { cwd, on, root, repo, main, kind: "git", linked: !samePath(repo, own), branch: branch.code ? "(detached)" : branch.stdout.trim() };
  } catch {
    return { ...previous, cwd, on, unavailable: true };
  }
}

export function projectGroups(entries) {
  const projects = new Map();
  for (const e of entries) {
    const m = e.meta ?? {}, machine = e.space.machine ?? null;
    const key = pathKey(machine, m.repo || e.cwd);
    let group = projects.get(key);
    if (!group) {
      group = { key, machine, name: m.repo ? leaf(m.main) : e.label, main: m.main, checkouts: [] };
      projects.set(key, group);
    }
    const root = m.root || e.cwd;
    let checkout = group.checkouts.find(c => samePath(c.root, root));
    if (!checkout) {
      checkout = { key: pathKey(machine, root), root, meta: m, spaces: [], members: [] };
      group.checkouts.push(checkout);
    }
    checkout.spaces.push(e.space);
    checkout.members.push(...e.members);
  }
  for (const p of projects.values()) {
    p.checkouts.sort((a, b) => Number(Boolean(a.meta.linked)) - Number(Boolean(b.meta.linked)));
    for (const c of p.checkouts) c.members.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }
  return [...projects.values()];
}
