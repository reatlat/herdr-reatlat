// SPDX-License-Identifier: Apache-2.0
// ProdAdvice for Herdr: customized interface and behavior, 2026. See NOTICE.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list } from "gpui-base";
import { exec, theme, layout, window } from "herdr";
import { appearance, metric, labelFont } from "./appearance.js";
import { copyText } from "./filesystem.js";
import { Changes, diffRows, location } from "./changes.js";
import { changesShown } from "./commit-suggestion.js";

const PAGE = 30;
const shown = () => changesShown(layout(), null, "github");
const git = (place, args) => exec("git", ["--no-pager", "--no-optional-locks", ...args], { cwd: place.cwd, on: place.on, timeout: 15000 });

export class History {
  init(_props, cx) {
    this.commits = [];
    this.page = 0;
    this.ticket = 0;
    this.handles = new Map(["history-refresh", "history-copy", "history-back", "history-prev", "history-next"].map(id => [id, cx.focus_handle()]));
    for (let i = 0; i < PAGE; i++) this.handles.set(i, cx.focus_handle());
    cx.timer.every(30000, cx => {
      if (window()?.active && shown() && !this.loading && !this.selected && !this.page) this.load(cx);
    });
  }

  load(cx, page = 0, selected = null) {
    const place = location(), key = JSON.stringify(place), ticket = ++this.ticket;
    if (key !== this.key || page !== this.page) {
      this.commits = [];
      this.more = false;
    }
    this.key = key;
    this.page = page;
    this.selected = selected;
    this.width = 300;
    this.rows = [];
    this.error = null;
    this.loading = Boolean(place.cwd);
    if (!place.cwd) { this.error = "No folder"; return; }
    cx.spawn(async cx => {
      try {
        const result = await git(place, selected
          ? ["show", "--no-color", "--no-ext-diff", "--no-textconv", "--format=%b", "--stat", "--patch", "--diff-merges=first-parent", selected.sha, "--"]
          : ["log", "--no-color", "--no-show-signature", "--format=%H%x00%an%x00%ar%x00%s", `--skip=${page * PAGE}`, `-n${PAGE + 1}`, "--"]);
        if (ticket !== this.ticket) return;
        if (result.code !== 0) {
          this.error = /does not have any commits|bad default revision/i.test(result.stderr) ? "No commits yet"
            : /not a git repository/i.test(result.stderr) ? "Not a Git repository" : selected ? "Cannot load this commit" : "Cannot read Git history";
        } else if (selected) {
          const lines = result.stdout.trimEnd().split("\n");
          const preview = lines.slice(0, 10000).map(line => line.length > 2000 ? line.slice(0, 2000) + "…" : line);
          let inHunk = false;
          this.rows = diffRows(preview).map((row, i) => {
            if (preview[i].startsWith("diff --git ")) inHunk = false;
            if (row.kind === "@") inHunk = true;
            return inHunk ? row : { kind: preview[i].startsWith("diff --git ") ? "@" : "", text: preview[i] };
          });
          if (lines.length > 10000) this.error = "Showing the first 10,000 lines";
          this.width = Math.max(300, ...this.rows.map(r => r.text.length * 7 + 60));
        } else {
          const commits = result.stdout.split("\n").filter(Boolean).map(line => {
            const [sha, author, age, subject] = line.split("\0");
            if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha) || subject == null) throw Error();
            return { sha, author, age, subject: subject || "(no subject)" };
          });
          this.commits = commits.slice(0, PAGE);
          this.more = commits.length > PAGE;
        }
      } catch {
        if (ticket === this.ticket) this.error = selected ? "Cannot preview this commit" : "Git history unavailable";
      } finally {
        if (ticket === this.ticket) { this.loading = false; cx.notify(); }
      }
    });
  }

  render(cx) {
    const active = shown();
    if (!active) { this.active = false; return div(); }
    if (this.key !== JSON.stringify(location())) this.load(cx);
    else if (!this.active && !this.selected && !this.loading) this.load(cx, this.page);
    this.active = true;
    const t = theme(), current = this.selected, mono = appearance().fonts.mono;
    const button = (id, label, action, content, slot = id) => {
      const handle = this.handles.get(slot);
      return h_flex().id(id).role("button").accessibility_label(label).track_focus(handle).tab_stop(true)
        .items_center().cursor_pointer().hover(s => s.bg(t.hover)).when(handle.is_focused(), el => el.bg(t.selected))
        .on_click((_e, cx) => { action(cx); cx.notify(); })
        .on_key_down((e, cx) => {
          if (!["enter", "return", "space"].includes(e.key)) return;
          cx.stop_propagation(); action(cx); cx.notify();
        }).child(content);
    };
    const back = () => { ++this.ticket; this.selected = null; this.loading = false; this.rows = []; this.error = null; };
    const row = c => v_flex().flex_1().min_w(0).gap(4)
      .child(div().truncate().text_size(13).child(c.subject))
      .child(h_flex().min_w(0).items_center().gap(6).text_size(11).text_color(t.muted)
        .child(h_flex().size(14).flex_none().items_center().justify_center().rounded(7).bg(t.selected).text_color(t.foreground).text_size(10).child(Array.from(c.author)[0] || "?"))
        .child(div().truncate().min_w(0).child(c.author))
        .child(div().flex_none().child(`·  ${c.age}  ·`))
        .child(div().flex_none().font_family(mono).child(c.sha.slice(0, 7))));
    const message = this.error || (!this.commits.length ? this.loading ? "Loading history…" : "No commits yet" : "");
    const panel = v_flex().id("github").size_full().min_h(0).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(12)
      .child(h_flex().h(metric("files.toolbar")).flex_none().items_center().gap(6).px(8).border_b(1).border_color(t.border)
        .when(Boolean(current), el => el.child(button("history-back", "Back to history", back, "‹  History").px(5).h(26)))
        .when(!current, el => el.child(div().font_weight(appearance().weights.semibold).when(Boolean(labelFont()), d => d.font_family(labelFont())).child(labelFont() ? "HISTORY" : "History")))
        .child(div().flex_1())
        .when(Boolean(current), el => el.child(button("history-copy", "Copy commit SHA", cx => cx.spawn(async cx => {
          try { await copyText(current.sha); } catch { if (this.selected === current) { this.error = "Cannot copy SHA"; cx.notify(); } }
        }), svg("mods/prodsovet/art/px/copy.svg").size(14)).size(24).justify_center().tooltip("Copy commit SHA")))
        .when(!current && this.page > 0, el => el.child(button("history-prev", "Newer commits", cx => this.load(cx, this.page - 1), "Newer").h(26).px(4)))
        .when(!current && this.more, el => el.child(button("history-next", "Older commits", cx => this.load(cx, this.page + 1), "Older").h(26).px(4)))
        .child(button("history-refresh", "Refresh history", cx => this.load(cx, this.page, current), svg("mods/prodsovet/art/px/refresh.svg").size(15).when(this.loading, i => i.spin(650))).size(24).justify_center().tooltip("Refresh history")))
      .when(Boolean(message), el => el.child(div().p(10).text_color(t.muted).child(message)));
    if (!current) return panel.child(div().flex_1().min_h(0).relative()
      .child(v_flex().id(`history-${this.page}`).absolute().inset_0().overflow_y_scroll().children(this.commits.map((c, i) =>
        button(`commit-${c.sha}`, `${c.subject}, ${c.author}`, cx => this.load(cx, this.page, c), row(c), i).h(54).flex_none().px(10).tooltip(c.subject))))
      .child(Scrollbar.vertical(`history-${this.page}`).absolute().inset_0()));
    const id = `patch-${current.sha}`;
    return panel.child(h_flex().h(56).flex_none().px(10).items_center().bg(t.selected).tooltip(current.subject).child(row(current)))
      .child(div().flex_1().min_h(0).relative().font_family(mono).text_size(11)
        .child(div().id(`${id}-x`).size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(this.width || 300).h_full().child(v_virtual_list(id, this.rows.length, 20, i => String(i),
            range => this.rows.slice(range.start, range.end).map(r => Changes.diffRow(r, t))).size_full())))
        .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0()));
  }
}
