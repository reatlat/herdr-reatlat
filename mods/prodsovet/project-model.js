// SPDX-License-Identifier: Apache-2.0
// Stable checkout identities, independent of terminal cwd, names and agent status.
import { isWindowsPath, native, onWindows, samePath } from "./filesystem.js";

export function editProjectGroups(groups, machine, { type, name, folder, previous }) {
  name = name.trim();
  const rest = groups.filter(g => g.machine !== machine);
  const own = groups.filter(g => g.machine === machine).map(g => ({ ...g, repos: [...g.repos] }));
  const get = name => own.find(g => g.name === name);
  const ensure = name => get(name) ?? (own.push({ machine, name, repos: [] }), own.at(-1));
  if (type === "create" || type === "rename") {
    if (!name || name.length > 64 || own.some(g => g.name.toLowerCase() === name.toLowerCase() && g.name !== previous)) return groups;
    if (type === "rename") {
      const group = get(previous);
      if (!group || !previous) return groups;
      group.name = name;
    } else ensure(name);
  }
  if (type === "remove") {
    const group = get(name);
    if (!group || !name) return groups;
    if (group.repos.length) ensure("").repos.push(...group.repos);
    own.splice(own.indexOf(group), 1);
  }
  if ((type === "move" || type === "create") && folder && (!name || get(name))) {
    for (const group of own) group.repos = group.repos.filter(path => !samePath(path, folder));
    ensure(name).repos.push(folder);
  }
  return [...rest, ...own.filter(g => g.name || g.repos.length)];
}

// Keep display paths intact; only identity keys fold Windows case/separators.
export const pathKey = (on, path) => JSON.stringify([on ?? null, isWindowsPath(path) ? native(path).toLowerCase() : path]);
export const leaf = path => path?.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || "/";
// Git prints Windows folders as C:/x/y; Herdr reports them as C:\x\y. Use one form.
const gitPath = path => native(path);

export async function inspectCheckout(exec, cwd, on, previous) {
  const options = { cwd, on, timeout: 8000 };
  const git = args => exec("git", args, options);
  const plain = { cwd, on, kind: "folder" };
  const fallback = async () => {
    const { unavailable, ...known } = previous ?? {};
    const reachable = previous?.repo ? { ...known, cwd, on } : plain;
    const windows = onWindows(on);
    try {
      const folder = windows ? await exec("cmd.exe", ["/d", "/c", "cd"], options) : await exec("pwd", ["-P"], options);
      if (folder.code === 0) return reachable;
    } catch {}
    if (on && !windows) {
      try {
        const probe = await exec("sh", ["-c", 'if CDPATH= cd -P "$1" 2>/dev/null; then printf reachable; else printf unreachable; fi', "sh", cwd], { on, timeout: options.timeout });
        if (probe.code === 0 && probe.stdout === "reachable") return reachable;
        if (probe.code === 0 && probe.stdout === "unreachable") return { ...known, cwd, on, unavailable: true };
      } catch {}
      return { ...known, cwd, on };
    }
    return { ...known, cwd, on, unavailable: true };
  };
  try {
    const [top, common, branch] = await Promise.all([
      git(["rev-parse", "--path-format=absolute", "--show-toplevel"]),
      git(["rev-parse", "--path-format=absolute", "--git-common-dir"]),
      git(["symbolic-ref", "--quiet", "--short", "HEAD"]),
    ]);
    if (top.code || common.code) {
      if ([top, common].some(r => r.code && /not a git repository/i.test(`${r.stderr ?? ""} ${r.stdout ?? ""}`))) return plain;
      return fallback();
    }
    const root = gitPath(top.stdout.trimEnd()), repo = gitPath(common.stdout.trimEnd());
    const sep = isWindowsPath(root) ? "\\" : "/";
    const main = (isWindowsPath(repo) ? repo.toLowerCase() : repo).endsWith(`${sep}.git`) ? repo.slice(0, -5) : repo;
    const own = root.endsWith(sep) ? `${root}.git` : `${root}${sep}.git`;
    return { cwd, on, root, repo, main, kind: "git", linked: !samePath(repo, own), branch: branch.code ? "(detached)" : branch.stdout.trim() };
  } catch {
    return fallback();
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
