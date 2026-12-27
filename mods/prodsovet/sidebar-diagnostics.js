export class SidebarDiagnostics {
  constructor(role, send) {
    this.role = role;
    this.send = send;
    this.tick = Date.now();
    this.seen = new Map();
  }
  render(state, draw) {
    if (this.pending) this.previous ??= this.pending;
    this.pending = { at: Date.now(), active: state?.active, visible: state?.visible };
    try {
      const view = draw();
      this.pending = null;
      return view;
    } catch (error) {
      try {
        this.pending.type = ['TypeError', 'RangeError', 'ReferenceError', 'SyntaxError'].includes(error?.name)
          ? error.name : /interrupted/i.test(error?.message) ? 'Interrupted' : 'RenderError';
        this.pending.frames = String(error?.stack ?? '').replace(/\?v=\d+(?=:)/g, '').match(/\b[a-z-]+\.js:\d+(?::\d+)?/g)?.slice(0, 10) ?? [];
      } catch {}
      throw error;
    }
  }
  flush(now = Date.now()) {
    const gap = now - this.tick;
    this.tick = now;
    if (gap > 10000) this.gap = { at: now, ms: gap };
    const event = this.previous ?? this.pending;
    this.previous = this.pending = null;
    if (!event) return;
    event.type ??= 'UnfinishedRender';
    const key = `${event.type}:${event.frames?.[0] ?? ''}`;
    for (const [id, at] of this.seen) if (now - at >= 60000) this.seen.delete(id);
    if (this.seen.has(key) || this.seen.size >= 10) return;
    this.seen.set(key, now);
    if (this.gap && now - this.gap.at < 60000) event.gapMs = this.gap.ms;
    this.send({ ...event, role: this.role });
  }
}
