// SPDX-License-Identifier: Apache-2.0
// One project tree for PA-Advanced. Spaces remain independent native workspaces.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { isRecord, listOr } from "./storage.js";
import { spaces, machines, shared, setShared, exec, run, openOverlay, closeOverlay, props, theme, home, appHome, readTextFile, window, setAgentOrder } from "herdr";
import { spaceWorkspace, spaceLabel, join, within, native, isAbsolute, samePath, thisComputer, shortcut } from "./filesystem.js";
import { appearance, fontSize, labelFont, radius } from "./appearance.js";
import { px, current, hovered, glitchy, typed } from "./agency.js";
import { mono, projectTile, spaceColors } from "./project-ui.js";
import { openProjectDialog, openSessionMenu, preferredSpace } from "./project-context.js";
import { pathKey, leaf, inspectCheckout, projectGroups, editProjectGroups } from "./project-model.js";

const CACHE = "projects.checkouts.v1";
const FOLDS = "projects.folded.v1";
const GROUPS = "projects.virtual-groups.v1";
// Which sidebar tab PA-Advanced shows: "projects" (the tree) or "sessions" (one flat list).
export const VIEW = "projects.view.v1";
// Hand order, shared by both tabs: project keys, and agent addresses (the
// Projects tab applies it inside each checkout). The Sessions tab follows the
// agent order only after a drag there, until "by urgency" is chosen again.
const PROJECT_ORDER = "projects.order.v1";
const SESSION_ORDER = "projects.sessionOrder.v1";
const SESSIONS_MANUAL = "projects.sessionsManual.v1";

// Stable sort by a stored order; unknown items keep their place after known ones.
function byOrder(items, key, order) {
  if (items.length < 2 || !order.length) return items;
  const at = new Map(order.map((k, i) => [k, i]));
  return items.map((x, i) => [x, at.get(key(x)) ?? Infinity, i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(x => x[0]);
}
// `list` with `from` moved onto `to`: after it when moving down, before it when moving up.
export function moved(list, from, to) {
  const a = list.indexOf(from), b = list.indexOf(to);
  if (a < 0 || b < 0 || a === b) return list;
  const out = list.filter(x => x !== from);
  out.splice(out.indexOf(to) + (a < b ? 1 : 0), 0, from);
  return out;
}
const ranks = { blocked: 4, done: 3, working: 2, idle: 1 };
const SECTION = () => ({ 4: "NEED YOU", 3: "DONE", 2: "WORKING", 1: "RESTING" });
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

export class ProjectGroupMenu {
  init(_p, cx) {
    this.target = props();
    this.handle = cx.focus_handle();
    const { action, group } = this.target;
    if (!action) { this.handle.focus(); return; }
    const value = action === "rename" ? group : "";
    this.input = InputState.new({ value, placeholder: "Group name" });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.input.focus();
  }

  submit(cx) {
    const { action, group, folder } = this.target;
    this.save({ type: action, name: this.input.value(), previous: group, folder }, cx);
  }

  save(change, cx) {
    const { machine, groups, overlay } = this.target;
    const current = shared(GROUPS) ?? groups;
    const next = editProjectGroups(current, machine, change);
    if (next === current) {
      this.error = "Enter a unique group name (1–64 characters).";
      cx.notify();
      return;
    }
    setShared(GROUPS, next);
    closeOverlay(overlay);
  }

  render(cx) {
    const { machine, folder, group, groups, overlay } = this.target;
    const t = theme();
    const close = () => closeOverlay(overlay);
    const row = (id, label, action) => div().id(id).h(32).flex_none().px(9).flex().items_center()
      .cursor_pointer().rounded(radius(5)).hover(s => s.bg(t.selected)).on_click((_e, cx) => action(cx)).child(div().truncate().child(label));
    const dialog = action => {
      close();
      openOverlay({ mod: "prodsovet", kind: "dialog", width: 360, height: 170,
        props: { role: "project-group-menu", machine, groups, folder, group, action } });
    };
    const options = v_flex().flex_1().min_h(0).overflow_y_scrollbar();
    if (this.input) {
      options.child(div().h(32).px(8).border_1().border_color(t.border).child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(h_flex().gap(6).child(row("group-save", this.target.action === "rename" ? "Rename" : "Create group", cx => this.submit(cx)))
          .child(row("group-cancel", "Cancel", close)))
        .when(Boolean(this.error), el => el.child(div().px(8).text_size(11).text_color(t.blocked).child(this.error)));
    } else if (folder) {
      const available = (shared(GROUPS) ?? groups).filter(g => g.machine === machine && g.name);
      options.children(available.map(g => row(`group-move-${g.name}`, `Move to ${g.name}`, cx => this.save({ type: "move", name: g.name, folder }, cx))))
        .child(row("group-ungroup", "Ungroup", cx => this.save({ type: "move", name: "", folder }, cx)))
        .child(row("group-create", "New group…", () => dialog("create")));
    } else {
      options.child(row("group-rename", "Rename group…", () => dialog("rename")))
        .child(row("group-remove", "Remove group", cx => this.save({ type: "remove", name: group }, cx)));
    }
    return v_flex().id("project-group-menu").track_focus(this.handle).w_full().min_h(0).max_h(400).p(5).bg(t.popover)
      .text_size(fontSize("newMenu.body")).text_color(t.foreground)
      .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); close(); } })
      .child(div().px(9).py(7).text_size(11).text_color(t.dim).truncate().child(this.input ? (group ? "Rename group" : "New group") : folder ? leaf(folder) : group))
      .child(options);
  }
}

const item = (height, draw) => ({ height, draw });
const extent = rows => rows.reduce((sum, row) => sum + row.height, 0);
const branch = (rows, padding, wrap) => item(extent(rows) + padding, (start, end) => wrap(visible(rows, start, end)));

function visible(rows, start, end) {
  const result = [];
  let y = 0, skip = 0;
  const space = () => {
    if (skip) result.push(div().h(skip).flex_none());
    skip = 0;
  };
  for (const row of rows) {
    if (y + row.height <= start || y >= end) skip += row.height;
    else {
      space();
      result.push(row.draw(start - y, end - y));
    }
    y += row.height;
  }
  space();
  return result;
}

export class ProjectTree {
  viewport(cx) {
    const height = this.scroll.viewport_size().height;
    if (!height) return;
    const y = this.scroll.offset().y;
    if (this.height === height && Math.abs(y - this.y) < 48) return;
    this.height = height;
    this.y = y;
    cx.notify();
  }

  init(cx) {
    this.scroll = ScrollHandle.new();
    this.y = 0;
    const cache = shared(CACHE);
    this.cache = isRecord(cache) ? cache : {};
    this.folded = new Set(listOr(shared(FOLDS)));
    this.pending = new Set();
    this.queue = new Map();
    this.workers = 0;
    this.checked = new Map();
    this.pressed = null; // { kind, id, scope, moved } while a row is being dragged
    this.over = null;
    this.groups = [];
    this.opening = new Map();
    cx.spawn(async cx => {
      const config = await readTextFile(`${appHome()}/project-folders.json`).catch(() => null);
      try {
        const { groups, localLabel } = JSON.parse(config || "{}") ?? {};
        this.localLabel = typeof localLabel === "string" && localLabel.trim() ? localLabel : null;
        this.groups = listOr(groups).filter(g => g && typeof g.name === "string" && (g.machine === null || typeof g.machine === "string"))
          .map(g => ({ machine: g.machine, name: g.name, repos: listOr(g.repos).filter(isAbsolute) }));
      } catch { this.groups = []; }
      cx.notify();
    });
    if (window()?.active) this.sync(cx);
    cx.timer.every(15000, cx => { if (window()?.active) this.sync(cx); });
  }

  entries(list = spaces(), currentPanes) {
    const roots = shared("files.workspace-roots") ?? {};
    return list.map(space => {
      const cwd = spaceWorkspace(space, roots, currentPanes).cwd || space.folder;
      return { space, cwd, label: spaceLabel(space, cwd), meta: this.cache[pathKey(space.machine, cwd)], members: [] };
    });
  }

  sync(cx, entries = this.entries()) {
    for (const e of entries) {
      const on = e.space.machine ?? null, key = pathKey(on, e.cwd);
      if (!e.cwd || this.pending.has(key) || Date.now() - (this.checked.get(key) ?? 0) < 60000) continue;
      this.queue.set(key, { cwd: e.cwd, on });
    }
    while (this.queue.size && this.workers < 6) {
      this.workers++;
      cx.spawn(async cx => {
        try {
          while (this.queue.size) {
            const [key, { cwd, on }] = this.queue.entries().next().value;
            this.queue.delete(key);
            this.pending.add(key);
            try {
              const next = await inspectCheckout(exec, cwd, on, this.cache[key]);
              this.cache[key] = next;
              const saved = shared(CACHE) ?? {};
              if (JSON.stringify(saved[key]) !== JSON.stringify(next)) setShared(CACHE, { ...saved, [key]: next });
            } finally {
              this.checked.set(key, Date.now());
              this.pending.delete(key);
            }
          }
        } finally { this.workers--; }
      });
    }
  }

  toggle(key, cx) {
    this.folded.has(key) ? this.folded.delete(key) : this.folded.add(key);
    setShared(FOLDS, [...this.folded]);
    cx.notify();
  }

  menu(space) {
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 300, props: { tab: "space", target: { id: space.id } } });
  }

  add(space) {
    openSessionMenu(space);
  }

  // Inner buttons stop their click, so the row under them never sees the
  // release: they end the press here, or hovering later would draw a drop line.
  release() { this.pressed = null; this.over = null; }

  // Press, move onto another row of the same kind and scope, release: `drop(from, to)`.
  // A plain click never moves (the row's own on_click still runs).
  drag(el, t, kind, id, scope, list, drop, accepts = () => true, inside = () => false, source = true) {
    const p = this.pressed, mine = p && p.kind === kind && p.scope === scope;
    const over = mine && p.moved && this.over === id && p.id !== id && accepts(p.id);
    const order = over ? (typeof list === "function" ? list() : list) : [];
    const from = over ? order.indexOf(p.id) : -1, at = over ? order.indexOf(id) : -1;
    return el.relative()
      .when(Boolean(mine && p.moved && p.id === id), e => e.opacity(0.45))
      .when(Boolean(over && inside(p.id)), e => e.bg(t.selected))
      .when(Boolean(over && !inside(p.id)), e => e.child(div().absolute().left(0).right(0).h(2).bg(t.accent)
        .when(from >= 0 && at >= 0 && from < at, l => l.bottom(0)).when(at < 0 || from < 0 || from > at, l => l.top(0))))
      .when(source, e => e.on_mouse_down("left", () => { this.pressed = { kind, id, scope, moved: false }; this.over = id; }))
      .on_mouse_move((_e, cx) => {
        const q = this.pressed;
        if (!q || q.kind !== kind || q.scope !== scope || this.over === id) return;
        this.over = id; q.moved = q.moved || q.id !== id; cx.notify();
      })
      .on_mouse_up("left", (_e, cx) => {
        const q = this.pressed;
        this.pressed = null; this.over = null;
        if (q && q.moved && q.kind === kind && q.scope === scope && q.id !== id && accepts(q.id)) { cx.stop_propagation(); drop(q.id, id); }
        cx.notify();
      });
  }

  render(cx, owner, entries, withKids, collapsed, t, all, currentPanes) {
    if (window()?.active) this.sync(cx, entries);
    // Recover only Herdr's managed path convention, with one unambiguous local
    // repository. Cached Git identity takes precedence; never match arbitrary basenames.
    for (const e of entries) {
      if (e.space.machine || !e.meta?.unavailable || e.meta.repo) continue;
      const managed = join(join(home(), ".herdr"), "worktrees");
      if (!within(e.cwd, managed) || within(managed, e.cwd)) continue;
      const parts = native(e.cwd).slice(native(managed).length + 1).split(/[/\\]/);
      if (parts.length !== 2) continue;
      const candidates = new Map(entries.filter(x => !x.space.machine && x.meta?.repo && !x.meta.linked && leaf(x.meta.main) === parts[0]).map(x => [x.meta.repo, x.meta]));
      if (candidates.size === 1) {
        const main = [...candidates.values()][0];
        e.meta = { ...e.meta, repo: main.repo, main: main.main, root: e.cwd, linked: true, inferred: true };
        const key = pathKey(null, e.cwd);
        this.cache[key] = e.meta;
        setShared(CACHE, { ...(shared(CACHE) ?? {}), [key]: e.meta });
      }
    }
    const orderedIds = listOr(shared(PROJECT_ORDER));
    const projects = byOrder(projectGroups(entries), p => p.key, orderedIds);
    const sessionOrder = listOr(shared(SESSION_ORDER));
    for (const p of projects) for (const c of p.checkouts) c.members = byOrder(c.members, a => a.address, sessionOrder);
    // Agents that are on screen, in their shown order, with the drag applied.
    this.reorderAgents = (shown, from, to) => {
      const next = moved(shown, from, to);
      setShared(SESSION_ORDER, [...next, ...sessionOrder.filter(x => !next.includes(x) && all.some(k => k.address === x))]);
    };
    owner.dragCard = null;
    owner.dragEnd = () => this.release();
    owner.rail = false;
    this.colors = spaceColors(entries.map(e => e.space));
    const view = shared(VIEW) === "sessions" ? "sessions" : "projects";
    owner.caption = null;
    owner.rail = view === "projects" && !collapsed;
    if (view === "sessions") return this.sessions(cx, owner, projects, entries, withKids, collapsed, t, currentPanes);
    const ordered = projects.flatMap(p => p.checkouts.flatMap(c => c.members));
    if (!collapsed) {
      const checkoutOf = new Map(projects.flatMap(p => p.checkouts.flatMap(c => c.members.map(a => [a.address, c]))));
      const shownAll = ordered.map(a => a.address);
      owner.dragCard = (el, a) => {
        const c = checkoutOf.get(a.address);
        if (!c) return el;
        return this.drag(el, t, "agent", a.address, c.key, c.members.map(m => m.address), (from, to) => this.reorderAgents(shownAll, from, to));
      };
    }
    // Hidden descendants stay in navigation after their parent, once each.
    const addresses = ordered.flatMap(a => [a.address, ...owner.trees.get(a.address).map(s => s.t.address)]);
    setAgentOrder([...new Set(addresses)]);
    const index = new Map(ordered.map((a, i) => [a.address, i]));
    const top = members => members.flatMap(a => [a.status, ...owner.trees.get(a.address).map(s => s.t.status)])
      .reduce((best, s) => (ranks[s] ?? 0) > (ranks[best] ?? 0) ? s : best, null);
    const button = (id, icon, hint, act, size = 14) => div().id(id).size(22).flex_none().flex().items_center().justify_center()
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(hint)
      .on_click((_e, cx) => { cx.stop_propagation(); this.release(); act(cx); }).child(svg(px(icon)).size(size));
    // Only an informative branch: the usual trunk names say nothing new.
    const TRUNK = new Set(["main", "master", "trunk", "develop", "dev"]);
    const branchMark = branch => h_flex().flex_none().max_w(96).gap(3).items_center().text_color(t.dim)
      .child(svg(px("branch")).size(12).flex_none())
      .child(div().min_w(0).truncate().font_family(mono()).text_size(10).child(branch));
    const head = (id, name, members, active, space, nested, hint, detail) => {
      // Expanded, the agent cards below already show each status; folded, the
      // header carries the loudest one. Idle never adds a mark.
      const folded = this.folded.has(id), loud = folded && top(members), status = loud && loud !== "idle" ? loud : null;
      return h_flex().id(id).h(nested ? 28 : 34).flex_none().gap(6).pl(2).pr(3).items_center()
        // No fill for the active project: the current session card is the one
        // selection. The active project only reads brighter; others are muted.
        .when(true, el => hovered(el, t))
        .on_click(() => { if (space) run("space.select", { id: space.id }); })
        .when(Boolean(space), el => el.on_mouse_down("right", () => this.menu(space)))
        .child(button(`${id}-fold`, `fold-${folded ? "right" : "down"}`, folded ? "Expand" : "Collapse", cx => this.toggle(id, cx), 16))
        .child(nested ? svg(px("branch")).size(14).flex_none().text_color(active ? t.foreground : t.dim) : projectTile(t, space, name, 18, this.colors).opacity(active ? 1 : 0.55))
        .child(div().flex_1().min_w(0).truncate().text_size(nested ? 12 : fontSize("agents.body"))
          .when(nested, el => el.font_family(mono()))
          .when(!nested, el => el.font_weight(appearance().weights.semibold)).text_color(active ? t.foreground : t.muted).tooltip(hint || name).child(name))
        // A worktree says what it is in words, not only with the branch icon.
        .when(nested, el => el.child(div().flex_none().h(15).px(4).flex().items_center().border_1().border_color(t.border)
          .font_family(mono()).text_size(9).text_color(t.dim).tooltip(hint).child("WORKTREE")))
        .when(Boolean(detail) && !TRUNK.has(detail), el => el.child(branchMark(detail)))
        .when(Boolean(status), el => el.child(owner.status(t, { status }, true)))
        .when(members.length > 0, el => el.child(div().min_w(16).h(16).px(3).flex().items_center().justify_center().border_1().border_color(t.border)
          .font_family(mono()).text_size(10).text_color(t.dim).tooltip(`Agents: ${members.length}`).child(String(members.length))))
        .when(Boolean(space), el => el.child(button(`${id}-add`, "plus", "New session / worktree", () => this.add(space))));
    };
    // The rail is a line drawn first, so a card's selection bar can cover it.
    const rail = el => el.relative().pl(5).child(div().absolute().left(0).top(0).bottom(0).w(1).bg(t.border));
    const groups = shared(GROUPS) ?? this.groups;
    const openGroups = (machine, target) => {
      const create = !target.folder && !target.group;
      openOverlay({ mod: "prodsovet", kind: create ? "dialog" : "popup", width: create ? 360 : 272,
        height: create ? 170 : target.group ? 104 : 410,
        props: { role: "project-group-menu", machine, groups, ...target, action: create ? "create" : undefined } });
    };
    const rows = [];
    const machineStates = new Map(machines().map(m => [m.name, m.layout]));
    const machineNames = [...new Set([...projects.map(p => p.machine), ...machineStates.keys()])]
      .sort((a, b) => Number(b === null) - Number(a === null));
    // One section per computer once any remote machine is known: this Mac first.
    const showMachines = machineNames.some(Boolean);
    machineNames.forEach((machine, at) => {
      const heading = `projects-machine-${machine ?? "local"}`;
      const foldKey = `machine:${JSON.stringify(machine)}`;
      const folded = this.folded.has(foldKey);
      const state = machine ? machineStates.get(machine) : "ready";
      if (!collapsed || showMachines || folded) {
        const label = machine ? machine.toUpperCase() : (this.localLabel || thisComputer()).toUpperCase();
        const away = state !== "ready";
        const toggle = cx => this.toggle(foldKey, cx);
        rows.push(item(at > 0 ? 38 : 30, () => h_flex().id(heading).h(28).mt(at > 0 ? 10 : 2).px(8).gap(7).items_center().flex_none()
          .font_family(mono()).text_size(fontSize("agents.meta")).text_color(t.muted).cursor_pointer().tooltip(label)
          .on_click((_e, cx) => toggle(cx))
          .on_mouse_down("right", () => openGroups(machine, {}))
          .child(svg(px(machine ? "server" : "monitor")).size(13).flex_none().text_color(away ? t.blocked : t.dim))
          .when(!collapsed, el => el.child(div().flex_none().max_w(180).truncate().font_weight(appearance().weights.semibold).child(label))
            .child(div().flex_1().h(1).bg(t.border))
            .when(away, el => el.child(div().text_size(10).text_color(t.blocked).child(state === "loading" ? "connecting" : "offline"))))
          .when(collapsed, el => el.child(div().flex_1()))
          .child(button(`${heading}-fold`, `${folded ? "plus" : "minus"}-square`, `${folded ? "Expand" : "Collapse"} ${label}`, toggle, 16))));
      }
      if (folded) return;
      const folders = groups.filter(g => g.machine === machine);
      const mine = projects.filter(p => p.machine === machine);
      if (!collapsed && !mine.length && !folders.length) rows.push(item(22, () => div().h(22).flex_none().px(28).pb(4).text_size(11).text_color(t.dim).child("No open projects")));
      const groupId = name => `project-folder-${pathKey(machine, name)}`;
      const repoIdFor = folder => `project-folder-repo-${pathKey(machine, folder)}`;
      const scope = JSON.stringify(machine);
      const byPath = new Map();
      for (const project of mine) for (const path of new Set([project.main, ...project.checkouts.map(c => c.root)])) {
        const key = pathKey(machine, path);
        if (!byPath.has(key)) byPath.set(key, []);
        byPath.get(key).push(project);
      }
      const grouped = new Set();
      const claimed = folders.map(group => [group, group.repos.map(folder => {
        const project = byPath.get(pathKey(machine, folder))?.find(p => !grouped.has(p.key));
        if (project) grouped.add(project.key);
        return { folder, project };
      })]);
      const rootRows = new Map(), repoPaths = new Map(), groupNames = new Map();
      const pathOf = project => project.checkouts.find(c => !c.meta.linked)?.root || project.main || project.checkouts[0].root;
      for (const project of mine) repoPaths.set(repoIdFor(pathOf(project)), pathOf(project));
      const nested = new Map();
      for (const [group, repos] of claimed) {
        if (group.name) groupNames.set(groupId(group.name), group.name);
        for (const { folder } of repos) {
          const id = repoIdFor(folder);
          repoPaths.set(id, folder);
          if (group.name) nested.set(id, group.name);
        }
      }
      const order = ids => byOrder(ids, id => id, orderedIds);
      const rootIds = order([...groupNames.keys(), ...[...repoPaths.keys()].filter(id => !nested.has(id))]);
      const siblings = name => name ? order([...nested.keys()].filter(id => nested.get(id) === name)) : rootIds;
      const changeGroup = (id, name) => {
        if ((nested.get(id) ?? "") === name) return;
        const source = shared(GROUPS) ?? groups;
        setShared(GROUPS, editProjectGroups(source, machine, { type: "move", name, folder: repoPaths.get(id) }));
      };
      const saveOrder = (before, after) => setShared(PROJECT_ORDER, [...after, ...orderedIds.filter(id => !before.includes(id) && !after.includes(id))]);
      const reorder = (ids, from, to) => {
        const next = ids.includes(from) ? moved(ids, from, to) : ids.flatMap(id => id === to ? [from, id] : [id]);
        saveOrder(ids, next);
      };
      const treeDrag = (el, id, name = "", isGroup = false) => this.drag(el, t, "project", id, scope, () => siblings(name), (from, to) => {
        if (isGroup && repoPaths.has(from)) changeGroup(from, groupNames.get(to));
        else {
          if (repoPaths.has(from)) changeGroup(from, name);
          reorder(siblings(name), from, to);
        }
      }, from => isGroup || repoPaths.has(from) || (!name && groupNames.has(from)), from => isGroup && repoPaths.has(from));
      const drawProject = (project, name = "", folder = pathOf(project), draggable = true) => {
        const rows = [];
        const id = `project-${project.key}`, members = project.checkouts.flatMap(c => c.members);
        const main = project.checkouts.find(c => !c.meta.linked);
        const target = preferredSpace(main?.spaces ?? project.checkouts[0].spaces, currentPanes);
        const active = project.checkouts.some(c => c.spaces.some(s => s.active));
        if (collapsed) {
          rows.push(item(34, () => h_flex().id(id).h(34).flex_none().items_center().justify_center()
            .when(active, el => current(el, t)).when(!active, el => hovered(el, t)).tooltip(machine ? `${project.name} · ${machine}` : project.name)
            .on_click(() => run("space.select", { id: target.id })).child(projectTile(t, target, project.name, 20, this.colors))));
          rows.push(...members.flatMap(a => withKids(a, index.get(a.address))));
          return rows;
        }
        const tip = [main?.root || project.main, main?.meta.branch && `Branch: ${main.meta.branch}`].filter(Boolean).join("\n");
        rows.push(item(34, () => {
          const header = head(id, project.name, members, active, target, false, tip, main?.meta.branch)
            .child(button(`group-actions-${id}`, "more", "Move to group", () => openGroups(machine, { folder })));
          return draggable ? treeDrag(header, repoIdFor(folder), name) : header;
        }));
        if (this.folded.has(id)) return rows;
        // Everything a project owns hangs on one rail under its fold arrow: the
        // main checkout's sessions first, then each worktree in its own box.
        const inside = [];
        for (const c of project.checkouts) {
          const cid = `checkout-${c.key}`, nested = Boolean(c.meta.linked);
          const expanded = !nested || !this.folded.has(cid);
          if (nested) inside.push(item(30, () => h_flex().id(`checkout-box-${c.key}`).h(28).mt(2).flex_none().min_w(0).items_center()
            .child(div().w(7).h(1).ml(-5).flex_none().bg(t.border))
            .child(div().flex_1().min_w(0).child(head(cid, c.meta.branch || leaf(c.root), c.members, c.spaces.some(s => s.active), preferredSpace(c.spaces, currentPanes), true, `${c.root}\nGit worktree of this project`, null)))));
          if (!expanded || !c.members.length) continue;
          const cards = c.members.flatMap(a => withKids(a, index.get(a.address)));
          if (nested) inside.push(branch(cards, 0, children => rail(v_flex().flex_none().min_w(0).ml(13)).children(children)));
          else inside.push(...cards);
        }
        rows.push(branch(inside, 4, children => rail(v_flex().id(`project-content-${project.key}`).flex_none().min_w(0).ml(12).pb(4)).children(children)));
        return rows;
      };
      if (!collapsed) for (const [group, repos] of claimed) {
        const id = groupId(group.name), folded = group.name && this.folded.has(id);
        const children = [];
        const toggle = cx => this.toggle(id, cx);
        if (group.name) children.push(item(32, () => treeDrag(h_flex().id(id).h(32).flex_none().gap(6).items_center().text_color(t.foreground)
          .on_click((_e, cx) => toggle(cx))
          .on_mouse_down("right", () => openGroups(machine, { group: group.name }))
          .child(button(`${id}-fold`, `fold-${folded ? "right" : "down"}`, folded ? "Expand" : "Collapse", toggle, 16))
          .child(svg(px("folder")).size(15).flex_none()).child(div().truncate().child(group.name))
          .child(div().text_size(10).text_color(t.dim).child(String(repos.length)))
          .child(div().flex_1()).child(button(`${id}-groups`, "more", "Edit group", () => openGroups(machine, { group: group.name }))), id, "", true)));
        const checkoutRows = ({ folder, project }) => {
          if (project && !project.checkouts.every(c => c.meta.linked)) return drawProject(project, group.name, folder);
          const key = pathKey(machine, folder), repoId = `project-folder-repo-${key}`;
          const offline = state !== "ready";
          return [item(32, () => treeDrag(h_flex().id(repoId).h(32).flex_none().gap(6).px(6).items_center().text_color(t.muted)
            .when(!offline, el => hovered(el, t)).tooltip(folder)
            .on_click(() => {
              if (offline || Date.now() - (this.opening.get(key) ?? 0) < 1500) return;
              const existing = spaces().find(s => (s.machine ?? null) === machine && samePath(s.folder, folder));
              if (existing) run("space.select", { id: existing.id });
              else {
                this.opening.set(key, Date.now());
                run("space.new", { name: leaf(folder), folder, machine: machine ?? "", tab: "Terminal" });
              }
            }).child(svg(px("folder")).size(14).flex_none()).child(div().flex_1().truncate().child(leaf(folder)))
              .child(button(`${repoId}-groups`, "more", "Move to group", () => openGroups(machine, { folder }))), repoId, group.name)),
            ...(project ? drawProject(project, group.name, folder, false) : [])];
        };
        if (group.name) {
          if (!folded) children.push(branch(byOrder(repos, r => repoIdFor(r.folder), orderedIds).flatMap(checkoutRows), 4, body => rail(v_flex().flex_none().min_w(0).ml(12).pb(4)).children(body)));
          rootRows.set(id, children);
        } else for (const repo of repos) rootRows.set(repoIdFor(repo.folder), checkoutRows(repo));
      }
      for (const project of mine) {
        if (collapsed) rows.push(...drawProject(project));
        else if (!grouped.has(project.key)) rootRows.set(repoIdFor(pathOf(project)), drawProject(project));
      }
      const boundary = (id, before) => item(8, () => this.drag(div().id(id).h(8).flex_none(), t, "project", id, scope, [], from => {
        changeGroup(from, "");
        const next = rootIds.filter(item => item !== from);
        next.splice(before ? next.indexOf(before) : next.length, 0, from);
        saveOrder(rootIds, next);
      }, from => repoPaths.has(from), () => false, false));
      for (const id of rootIds) {
        if (!collapsed && groupNames.has(id)) rows.push(boundary(`group-before-${id}`, id));
        rows.push(...(rootRows.get(id) ?? []));
      }
      if (!collapsed && groupNames.size) rows.push(boundary(`group-root-end-${scope}`));
    });
    return this.frame(rows, collapsed, t, view);
  }

  // Sessions tab: every agent in one list, most urgent and most recent first;
  // each card says which project (and worktree branch) it works in.
  sessions(cx, owner, projects, entries, withKids, collapsed, t, currentPanes) {
    const home = new Map();
    for (const p of projects) {
      const main = p.checkouts.find(c => !c.meta.linked);
      const tile = preferredSpace(main?.spaces ?? p.checkouts[0].spaces, currentPanes);
      for (const c of p.checkouts) for (const s of c.spaces) home.set(s.id, { p, c, tile });
    }
    const cwdOf = new Map(entries.map(e => [e.space.id, e.cwd]));
    const urgency = a => Math.max(ranks[a.status] ?? 0, ...owner.trees.get(a.address).map(s => ranks[owner.listed?.get(s.t.address) ?? s.t.status] ?? 0));
    const manual = shared(SESSIONS_MANUAL) === true, order = listOr(shared(SESSION_ORDER));
    const all2 = projects.flatMap(p => p.checkouts.flatMap(c => c.members));
    const byUrgency = list => [...list].sort((x, y) => urgency(y) - urgency(x) || owner.since(y) - owner.since(x));
    // By hand: new sessions (not placed yet) come first, by urgency, then the placed ones.
    const flat = manual ? [...byUrgency(all2.filter(a => !order.includes(a.address))), ...byOrder(all2.filter(a => order.includes(a.address)), a => a.address, order)] : byUrgency(all2);
    if (!collapsed) {
      const shown = flat.map(a => a.address);
      owner.dragCard = (el, a) => this.drag(el, t, "agent", a.address, "sessions", shown, (from, to) => { this.reorderAgents(shown, from, to); setShared(SESSIONS_MANUAL, true); });
    }
    setAgentOrder([...new Set(flat.flatMap(a => [a.address, ...owner.trees.get(a.address).map(s => s.t.address)]))]);
    owner.caption = a => {
      const where = home.get(a.space);
      const name = where?.p.name ?? leaf(cwdOf.get(a.space) ?? "");
      const branch = where?.c.meta.linked ? where.c.meta.branch || leaf(where.c.root) : null;
      return h_flex().min_w(0).gap(5).items_center().tooltip(where?.c.root || cwdOf.get(a.space) || name)
        .child(projectTile(t, where?.tile, name, 13, this.colors))
        .child(div().min_w(0).truncate().text_color(t.muted).child(name))
        .when(Boolean(branch), el => el.child(svg(px("branch")).size(11).flex_none()).child(div().min_w(0).max_w(90).truncate().font_family(mono()).text_size(10).child(branch)));
    };
    // By status: the same sections as the Workshop (need you, done, working,
    // resting); each header folds its section. By hand: one flat list.
    const rows = [];
    let last = null;
    flat.forEach((a, i) => {
      const r = urgency(a) || ranks.idle, id = `sessions-sec-${r}`;
      if (!manual && !collapsed && last !== r) {
        last = r;
        rows.push(item(26, () => this.section(cx, owner, t, id, r, flat.filter(x => (urgency(x) || ranks.idle) === r).length)));
      }
      if (manual || collapsed || !owner.folded.has(id)) rows.push(...withKids(a, i));
    });
    if (!flat.length && !collapsed) rows.push(item(60, () => v_flex().px(10).pt(10).gap(6)
      .child(div().font_family(appearance().fonts.mono).text_size(fontSize("agents.secondary")).text_color(t.foreground).frames(typed("> start an agent"), 110))
      .child(div().text_size(fontSize("agents.meta")).text_color(t.dim).child("Agent sessions from every project show up here."))));
    return this.frame(rows, collapsed, t, "sessions", manual);
  }

  // A status section header in SESSIONS: colored mark, label, count, fold.
  section(cx, owner, t, id, r, count) {
    const open = !owner.folded.has(id), status = SECTION_STATUS[r];
    return h_flex().id(id).h(26).px(8).pt(6).flex_none().gap(6).items_center().cursor_pointer()
      .font_family(mono()).text_size(fontSize("agents.meta")).font_weight(appearance().weights.medium)
      .hover(s => s.text_color(t.foreground))
      .on_click((_e, cx) => { open ? owner.folded.add(id) : owner.folded.delete(id); cx.notify(); })
      .when(Boolean(status), el => el.child(div().size(6).flex_none().bg(t[status])))
      .child(div().truncate().text_color(t[status] ?? t.dim).child(SECTION()[r]))
      .child(div().text_color(t.dim).child(String(count)))
      .child(div().flex_1())
      .when(!open, el => el.child(svg(px("fold-right")).size(14).flex_none().text_color(t.dim)));
  }

  // The column: PROJECTS | SESSIONS tabs, the open button and the scrolling list.
  frame(rows, collapsed, t, view, manual = false) {
    const height = this.height || 1200;
    const y = Math.min(this.y, Math.max(0, extent(rows) + 12 - height));
    const label = () => div().font_family(labelFont() ?? appearance().fonts.ui).text_size(fontSize("files.body"));
    const tab = (id, text) => {
      const on = view === id;
      return div().id(`projects-view-${id}`).h_full().flex_none().flex().items_center().border_b(2).border_color(on ? t.foreground : t.chrome)
        .when(!on, el => el.cursor_pointer().hover(s => s.text_color(t.muted)).on_click((_e, cx) => { setShared(VIEW, id); cx.notify(); }))
        .child(on ? glitchy(label, text, t, { color: t.foreground, at: 40, length: 230 }) : label().text_color(t.dim).child(text));
    };
    return v_flex().size_full().min_h(0).bg(t.chrome)
      .child(h_flex().h(36).px(collapsed ? 4 : 12).flex_none().items_center().gap(14)
        .when(!collapsed, el => el.child(tab("projects", "PROJECTS")).child(tab("sessions", "SESSIONS")))
        .child(div().flex_1())
        // SESSIONS sorts like the Workshop did: by status, or in your own order.
        .when(view === "sessions" && !collapsed, el => el.child(h_flex().flex_none().gap(2).items_center().children([
          ["sessions-sort-status", "clock", "By status: need you, done, working, resting", false],
          ["sessions-sort-manual", "order", "Your order (drag to arrange)", true],
        ].map(([id, icon, hint, hand]) => {
          const on = manual === hand;
          return div().id(id).size(22).flex_none().flex().items_center().justify_center().tooltip(hint)
            .when(on, e => e.bg(t.raised).text_color(t.foreground))
            .when(!on, e => e.cursor_pointer().text_color(t.dim).hover(h => h.text_color(t.foreground))
              .on_click((_e, cx) => { cx.stop_propagation(); setShared(SESSIONS_MANUAL, hand); cx.notify(); }))
            .child(svg(px(icon)).size(14));
        }))))
        // Open project: a bare Finder-style folder icon at its native 16px.
        .child(div().id("project-new").size(26).flex_none().flex().items_center().justify_center().rounded(radius(5))
          .text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip(`Open project… (${shortcut("⌘N", "Ctrl+Shift+N")})`)
          .on_click((_e, cx) => { cx.stop_propagation(); openProjectDialog(); })
          .child(svg(px("project-open")).size(16).flex_none())))
      .child(v_flex().id("project-list").flex_1().min_h(0).px(collapsed ? 0 : 6).pb(12).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        .on_size_change((_size, cx) => this.viewport(cx))
        .on_scroll_wheel((_e, cx) => this.viewport(cx))
        // A release or exit anywhere else ends a drag without moving anything.
        .on_mouse_up("left", (_e, cx) => { if (this.pressed) { this.pressed = null; this.over = null; cx.notify(); } })
        .on_hover((on, cx) => { if (!on && this.pressed) { this.pressed = null; this.over = null; cx.notify(); } })
        .children(visible(rows, y - 128, y + height + 128)));
  }
}
