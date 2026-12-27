export const programs = [
  ['claude', 'Claude Code', 'Run /usage in Claude Code'],
  ['codex', 'Codex', 'Run /status in Codex'],
  ['copilot', 'Copilot', 'Run /usage in Copilot'],
  ['pi', 'Pi', 'Check usage with your model provider'],
  ['ollama', 'Ollama', 'Local server not reachable'],
];

export async function usageRows(exec, on, windows = false, readUsage = null, ollama = false) {
  const run = (command, args) => exec(command, args, { on, timeout: 8000 }).catch(() => null);
  const enabled = programs.filter(([key]) => key !== 'ollama' || ollama);
  const names = enabled.map(([key]) => key);
  const found = await run(windows ? 'where.exe' : 'which', names);
  const installed = new Set((found?.stdout ?? '').split(/\r?\n/).map(line => line.trim().split(/[/\\]/).pop().toLowerCase().replace(/\.(exe|cmd|bat)$/i, '')));
  return Promise.all(enabled.filter(([key]) => installed.has(key)).map(async ([key, name, detail]) => {
    if (!on && readUsage && key !== 'pi') {
      const reading = await readUsage(key);
      if (reading) return { key, name, ...reading };
    }
    if (key === 'ollama') {
      const result = await run(key, ['ps']);
      if (result?.code === 0 && /^NAME\s+ID\s/m.test(result.stdout)) {
        const count = result.stdout.trim().split(/\r?\n/).length - 1;
        return { key, name, count, detail: `${count} model${count === 1 ? '' : 's'} loaded` };
      }
    }
    return { key, name, detail };
  }));
}

export function primaryWindow(row, now = Date.now() / 1000) {
  const active = row.windows?.filter(w => w.resets == null || w.resets > now);
  return active?.find(w => ['Weekly', '7d', 'AIC', 'Premium'].includes(w.label) && w.value !== 'Not included')
    ?? active?.find(w => Number.isFinite(w.used)) ?? active?.[0];
}

export function usageSummary(row, now) {
  const window = primaryWindow(row, now);
  if (Number.isFinite(window?.used)) return `${window.used}%`;
  return window?.value ?? (row.count != null ? String(row.count) : '');
}

export function usagePositions(viewport, zoom, count) {
  const width = Math.min(326, (viewport.width / zoom - 28) / 2);
  const height = Math.min(270, viewport.height / zoom - 40);
  const listHeight = Math.min(height, 44 + 40 * Math.max(1, count));
  const x = viewport.width - (width + 10) * zoom;
  const bottom = viewport.height - 28 * zoom;
  return { width, height, listHeight, list: {x, y: bottom - listHeight * zoom},
    detail: {x: x - (width + 8) * zoom, y: bottom - height * zoom} };
}