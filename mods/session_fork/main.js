import { appearance, fontSize, metric } from "./appearance.js";
// SPDX-License-Identifier: Apache-2.0
// ProdAdvice for Herdr: customized interface and behavior, 2026. See NOTICE.
import { View, div } from "gpui-kit";
import { focused, spaces, props, appHome, readTextFile, exec, run, closeOverlay, theme } from "herdr";
import { python } from "./filesystem.js";

export default class SessionFork extends View {
  init(_props, cx) {
    this.message = "Finding the current conversation…";
    this.error = false;
    const f = focused();
    const source = f ? { ...f } : null;
    const space = spaces().find((s) => s.id === source?.space);
    this.overlay = props()?.overlay;
    // herdr-app check renders without an overlay; never launch during validation.
    if (!this.overlay) return;
    cx.spawn(async (cx) => {
      try {
        if (!source?.terminal || !space) throw new Error("Select a Codex or Claude Code pane.");
        const machine = space.machine;
        const terminal = source.shown || source.terminal;
        const address = machine && terminal.startsWith(machine + "/")
          ? terminal.slice(machine.length + 1) : terminal;
        const script = await readTextFile(appHome() + "/mods/session_fork/resolve.py");
        if (!script) throw new Error("session_fork/resolve.py not found.");
        // python3 there; on this Windows PC the py launcher (see filesystem.js).
        const result = await python(["-c", script, address], { on: machine, timeout: 20000 });
        let plan;
        try { plan = JSON.parse(result.stdout); }
        catch { throw new Error("Could not identify the session: " + (result.stderr || "no answer")); }
        if (result.code || plan.error) throw new Error(plan.error || "Could not identify the session.");
        // Source space is captured before any asynchronous work; focus changes cannot redirect it.
        if (!spaces().some((s) => s.id === source.space)) throw new Error("The source space is already closed.");
        run("tab.new", {
          space: source.space,
          folder: plan.cwd,
          name: plan.agent + " fork",
          argv: plan.argv,
        });
        closeOverlay(this.overlay);
      } catch (error) {
        this.message = String(error.message || error);
        this.error = true;
        cx.notify();
      }
    });
  }

  render() {
    const t = theme();
    return div().p(18).flex().flex_col().gap(12).text_color(t.foreground)
      .child(div().text_size(fontSize("fork.title")).font_weight(appearance().weights.semibold).child("Fork conversation"))
      .child(div().text_size(fontSize("fork.body")).child(this.message))
      .child(div().text_size(fontSize("fork.hint")).text_color(t.muted).child(this.error ? "Esc - close" : "A new tab opens in the same space."));
  }
}
