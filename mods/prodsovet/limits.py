#!/usr/bin/env python3
"""Claude Code, Codex, and Antigravity usage limits for the ProdAdvice status bar, as one JSON line.

Claude: the OAuth usage endpoint with Claude Code's own token from the macOS Keychain.
Codex: the latest `rate_limits` that Codex writes into its session logs.
Antigravity: the installed `agy` CLI (`agy -p /usage --output-format json`).
Each window: {"used": percent, "resets": unix seconds, "minutes": window length}.

The Claude source is macOS-only and is not ported to Windows: it would read
Claude Code's subscription token outside Claude Code, which Anthropic's
Claude Code terms do not allow for other tools. Codex supports app-server and local logs,
and Antigravity invokes its own CLI directly.
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import glob
import http.client
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from threading import Timer
import urllib.request

HOME = os.path.expanduser("~")


def parse_iso_timestamp(value):
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    return datetime.fromisoformat(text).timestamp()


def claude_credits(data):
    def money(obj):
        if not isinstance(obj, dict) or (obj.get('currency') or 'USD') != 'USD':
            return None
        value, exponent = obj.get('amount_minor'), obj.get('exponent', 2)
        if type(value) in (float, int) and 0 <= value < float('inf') and type(exponent) is int and 0 <= exponent <= 6:
            return value / 10 ** exponent

    spend = data.get('spend') or {}
    used = money(spend.get('used'))
    limit = money(spend.get('limit') or (spend.get('cap') or {}).get('money'))
    if used is None or limit is None:
        extra = data.get('extra_usage') or {}
        if not extra.get('is_enabled'):
            return None
        units = {'currency': extra.get('currency'), 'exponent': extra.get('decimal_places', 2)}
        used = money(dict(units, amount_minor=extra.get('used_credits')))
        limit = money(dict(units, amount_minor=extra.get('monthly_limit')))
    if used is not None and limit:
        return {'label': f'${used:.2f} / ${limit:.2f}', 'used': round(100 * used / limit)}


def claude():
    if sys.platform != 'darwin':
        raise NotImplementedError('Claude limits are macOS-only')
    raw = subprocess.run(["security", "find-generic-password", "-s", "Claude Code-credentials", "-w"],
                         capture_output=True, text=True, timeout=10).stdout
    token = json.loads(raw)["claudeAiOauth"]["accessToken"]
    req = urllib.request.Request("https://api.anthropic.com/api/oauth/usage", headers={
        "Authorization": f"Bearer {token}", "anthropic-beta": "oauth-2025-04-20"})
    data = json.load(urllib.request.urlopen(req, timeout=15))
    out = {'credits': claude_credits(data)}
    for key, name, minutes in (("five_hour", "5h", 300), ("seven_day", "7d", 10080)):
        w = data.get(key)
        if w and w.get("utilization") is not None:
            resets = w.get("resets_at")
            out[name] = {"used": w["utilization"], "minutes": minutes,
                         "resets": parse_iso_timestamp(resets)}
    return out


def codex():
    files = sorted(glob.glob(str(Path(os.environ.get("CODEX_HOME") or Path(HOME) / ".codex") / "sessions/*/*/*/*.jsonl")), key=os.path.getmtime, reverse=True)
    for path in files[:15]:
        last = None
        with open(path, encoding="utf-8", errors="ignore") as f:
            for line in f:
                if '"rate_limits"' in line:
                    last = line
        if not last:
            continue
        rl = json.loads(last).get("payload", {}).get("rate_limits") or {}
        out = {}
        for key in ("primary", "secondary"):
            w = rl.get(key)
            if not w:
                continue
            minutes = w.get("window_minutes") or 0
            name = "5h" if minutes <= 300 else "7d" if minutes >= 10000 else f"{minutes // 60}h"
            used = w.get("used_percent")
            if type(used) not in (int, float):
                continue
            if w.get("resets_at") and w["resets_at"] < time.time():
                used = 0  # the window has rolled over since Codex last reported
            out[name] = {"used": used, "minutes": minutes, "resets": w.get("resets_at")}
        if out:
            return out
    return {}


def agy_command():
    found = shutil.which("agy")
    if found:
        return found
    names = ("agy.exe", "agy.cmd", "agy") if sys.platform == "win32" else ("agy",)
    dirs = [
        Path(HOME) / ".gemini" / "antigravity-cli" / "bin",
        Path(HOME) / ".local" / "bin",
        Path(HOME) / ".antigravity" / "antigravity" / "bin",
    ]
    if sys.platform == "darwin":
        dirs.extend([Path("/opt/homebrew/bin"), Path("/usr/local/bin")])
    elif sys.platform == "win32" and os.environ.get("LOCALAPPDATA"):
        dirs.append(Path(os.environ["LOCALAPPDATA"]) / "Programs" / "antigravity-cli")
    for directory in dirs:
        for name in names:
            candidate = directory / name
            if candidate.is_file():
                return str(candidate)
    return "agy"


def parse_antigravity_usage(payload, now=None):
    if not isinstance(payload, dict):
        raise ValueError("Invalid Antigravity usage payload")
    if payload.get("status") not in (None, "SUCCESS"):
        raise ValueError(f"Antigravity status: {payload.get('status')}")
    command = payload.get("command")
    data = command.get("data") if isinstance(command, dict) else None
    groups = data.get("groups") if isinstance(data, dict) else None
    if not isinstance(groups, list):
        raise ValueError("Missing Antigravity quota groups")

    buckets = {}
    for group in groups:
        if not isinstance(group, dict):
            continue
        for bucket in group.get("buckets") or ():
            if isinstance(bucket, dict) and bucket.get("id"):
                buckets[bucket["id"]] = bucket

    picked = {}
    for bucket_id, name, minutes in (("gemini-5h", "5h", 300), ("gemini-weekly", "7d", 10080)):
        bucket = buckets.get(bucket_id)
        if bucket and not bucket.get("disabled") and bucket.get("remaining_fraction") is not None:
            picked[name] = (bucket, minutes)

    if not picked:
        primary = next(
            (
                group for group in groups
                if isinstance(group, dict)
                and "gemini" in (group.get("name") or "").lower()
                and "argon" not in (group.get("name") or "").lower()
            ),
            next((group for group in groups if isinstance(group, dict)), None),
        )
        for bucket in (primary or {}).get("buckets") or ():
            if not isinstance(bucket, dict) or bucket.get("disabled") or bucket.get("remaining_fraction") is None:
                continue
            window = (bucket.get("window") or "").lower()
            if window == "5h" and "5h" not in picked:
                picked["5h"] = (bucket, 300)
            elif window in ("weekly", "7d") and "7d" not in picked:
                picked["7d"] = (bucket, 10080)

    current = time.time() if now is None else now
    out = {}
    for name, (bucket, minutes) in picked.items():
        resets = parse_iso_timestamp(bucket.get("reset_time"))
        used = max(0.0, min(100.0, (1.0 - float(bucket["remaining_fraction"])) * 100.0))
        if resets is not None and resets < current:
            used = 0.0
        out[name] = {"used": used, "minutes": minutes, "resets": resets}
    if not out:
        raise ValueError("No Antigravity usage windows")
    return out


def antigravity():
    env = {k: v for k, v in os.environ.items() if not k.startswith(("HERDR_", "HC_"))}
    kwargs = {"creationflags": subprocess.CREATE_NO_WINDOW} if sys.platform == "win32" and hasattr(subprocess, "CREATE_NO_WINDOW") else {}
    with tempfile.TemporaryDirectory(prefix="herdr-agy-limits-") as folder:
        res = subprocess.run(
            [agy_command(), "-p", "/usage", "--output-format", "json"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            cwd=folder,
            env=env,
            timeout=25,
            **kwargs,
        )
    if res.returncode != 0:
        raise RuntimeError(f"agy exited with {res.returncode}")
    raw = res.stdout.strip()
    try:
        payload = json.loads(raw)
    except ValueError:
        payload = None
        for line in reversed(raw.splitlines()):
            line = line.strip()
            if line.startswith("{"):
                payload = json.loads(line)
                break
        if payload is None:
            raise
    return parse_antigravity_usage(payload)


def ollama_usage(balance, totals):
    included = balance.get('included') or {}
    windows = []
    for key, label in [('session', 'Session'), ('weekly', 'Weekly')]:
        window = included.get(key) or {}
        remaining = window.get('remaining_percent')
        if type(remaining) in (int, float) and 0 <= remaining <= 100:
            windows.append({'label': label, 'used': round(100 - remaining, 1),
                            'resets': parse_iso_timestamp(window.get('resets_at'))})
    amount, limit = included.get('balance_usd'), included.get('allowance_usd')
    detail = 'Ollama Cloud'
    if type(amount) in (int, float) and type(limit) in (int, float) and 0 <= amount <= limit and limit > 0:
        windows.append({'label': 'Included', 'used': round(100 * (1 - amount / limit), 1),
                        'resets': parse_iso_timestamp(included.get('resets_at'))})
        detail = f'${amount:.2f} of ${limit:.2f} left'
    count = totals.get('request_count')
    if type(count) is int and count >= 0:
        detail += f' · {count:,} requests (30d)'
    return {'windows': windows, 'detail': detail, 'plan': 'Cloud', 'updated': int(time.time() * 1000)}


def quota(label, used, reset):
    if type(used) not in (int, float) or not 0 <= used <= 100:
        return []
    if reset is not None and (type(reset) not in (int, float) or reset <= time.time()):
        return []
    return [{'label': label, 'used': round(used, 1), 'resets': reset}]


def codex_usage():
    try:
        with tempfile.TemporaryDirectory() as cwd, subprocess.Popen(
            ['codex', 'app-server', '-c', 'cli_auth_credentials_store="file"'], cwd=cwd,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
        ) as process:
            timer = Timer(7, process.kill)
            timer.start()

            def request(number, method, params):
                print(json.dumps({'id': number, 'method': method, 'params': params}), file=process.stdin, flush=True)
                for line in process.stdout:
                    response = json.loads(line)
                    if response.get('id') == number:
                        return response.get('result') or {}
                raise OSError('Codex stopped')

            try:
                request(1, 'initialize', {'clientInfo': {'name': 'herdr', 'version': '1.0'}})
                print('{"method":"initialized","params":{}}', file=process.stdin, flush=True)
                limits = request(2, 'account/rateLimits/read', {}).get('rateLimits') or {}
                account = request(3, 'account/read', {'refreshToken': False}).get('account') or {}
            finally:
                timer.cancel()
                if process.poll() is None:
                    process.terminate()
        windows = []
        for field in ('primary', 'secondary'):
            w = limits.get(field) or {}
            minutes = w.get('windowDurationMins')
            label = {300: '5h', 10080: 'Weekly'}.get(minutes, f'{minutes}m' if minutes else field.title())
            windows += quota(label, w.get('usedPercent'), w.get('resetsAt'))
        if windows:
            return {'windows': windows, 'plan': limits.get('planType'), 'detail': account.get('email'),
                    'updated': int(time.time() * 1000)}
    except (OSError, ValueError, AttributeError):
        pass
    windows = []
    for label, w in codex().items():
        if w.get('resets'):
            windows += quota(label, w.get('used'), w['resets'])
    return {'windows': windows, 'detail': 'Last reported by Codex'} if windows else None


def status_path():
    return Path(HOME) / '.cache' / 'herdr' / 'claude-usage.json'


def save_claude_status(data):
    limits = data.get('rate_limits') or {}
    windows = []
    for field, label in [('five_hour', '5h'), ('seven_day', 'Weekly')]:
        w = limits.get(field) or {}
        windows += quota(label, w.get('used_percentage'), w.get('resets_at'))
    spend = limits.get('spend_limit') or {}
    used, limit = spend.get('used_usd'), spend.get('limit_usd')
    if type(used) in (int, float) and type(limit) in (int, float) and 0 <= used < float('inf') and 0 < limit < float('inf'):
        windows += quota('Spend limit', min(100, 100 * used / limit), spend.get('resets_at'))
        if windows and windows[-1]['label'] == 'Spend limit':
            windows[-1]['comparison'] = f'${used:.2f} / ${limit:.2f}'
    if not windows:
        return
    path = status_path()
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with tempfile.NamedTemporaryFile('w', dir=path.parent, delete=False) as f:
        json.dump({'windows': windows, 'updated': int(time.time() * 1000)}, f)
    os.replace(f.name, path)


def claude_status():
    path = status_path()
    if not path.is_file():
        return None
    data = json.loads(path.read_text())
    if not data['windows']:
        return {'detail': 'No limits reported. Check /usage in Claude Code.'}
    if data['updated'] > (time.time() - 86400) * 1000 and any(not w['resets'] or w['resets'] > time.time() for w in data['windows']):
        return data


def copilot_usage():
    token = os.environ.get('COPILOT_GITHUB_TOKEN')
    if token:
        data = fetch_json('api.github.com', '/copilot_internal/user', token)
    else:
        try:
            data = json.loads(subprocess.check_output(
                ['gh', 'api', '--hostname', 'github.com', '/copilot_internal/user'],
                env={**os.environ, 'GH_PROMPT_DISABLED': '1'}, stderr=subprocess.DEVNULL, timeout=7))
        except (OSError, subprocess.SubprocessError):
            return {'detail': 'Sign in with gh auth login to see usage.'}
    reset = parse_iso_timestamp(data.get('quota_reset_date_utc') or data.get('quota_reset_date'))
    buckets = data.get('quota_snapshots') or {}
    metered = data.get('token_based_billing') or (buckets.get('premium_interactions') or {}).get('token_based_billing') or 'ai_credits' in buckets
    labels = {'ai_credits': 'AIC', 'premium_interactions': 'AIC' if metered and 'ai_credits' not in buckets else 'Premium',
              'chat': 'Chat', 'completions': 'Completions'}
    windows = []
    for name in dict.fromkeys([*labels, *buckets]):
        bucket = buckets.get(name)
        if not isinstance(bucket, dict):
            continue
        label = labels.get(name, name.replace('_', ' ').title())
        remaining = bucket.get('percent_remaining')
        credits = bucket.get('credits_used')
        limit = bucket.get('entitlement')
        at = parse_iso_timestamp(bucket.get('quota_reset_at') or None) or reset
        if at and at <= time.time():
            continue
        item = {'label': label, 'resets': at}
        if label == 'AIC' and type(credits) in (float, int) and 0 <= credits < float('inf'):
            item['value'] = f'{credits:,} AIC'
            if not bucket.get('unlimited') and type(limit) in (float, int) and 0 < limit < float('inf'):
                item['comparison'] = f'${credits / 100:,.2f} used of ${limit / 100:,.2f}'
        if bucket.get('has_quota') is False:
            item['value'] = 'Not included' if limit == 0 and not bucket.get('unlimited') else 'Blocked'
        elif bucket.get('unlimited'):
            if label == 'AIC':
                item.setdefault('value', 'Usage unavailable')
                item['comparison'] = 'Unlimited (GitHub) · Org limits may apply'
            else:
                item['value'] = 'No separate cap' if metered and label == 'Chat' else 'Unlimited'
                item['resets'] = None
        elif limit == 0:
            item.setdefault('value', 'Not included')
        elif type(remaining) in (float, int) and 0 <= remaining <= 100:
            item['used'] = round(100 - remaining, 1)
        else:
            item.setdefault('value', 'Unavailable')
        windows.append(item)
    if windows:
        return {'plan': data.get('copilot_plan'), 'windows': windows, 'detail': data.get('login'),
                'updated': int(time.time() * 1000)}


def fetch_json(host, path, key):
    connection = http.client.HTTPSConnection(host, timeout=4)
    try:
        connection.request('GET', path, headers={'User-Agent': 'Herdr', 'Authorization': 'Bearer ' + key})
        response = connection.getresponse()
        if response.status != 200:
            raise OSError(f'HTTP {response.status}')
        return json.load(response)
    finally:
        connection.close()

def ollama_cloud():
    key = os.environ.get('OLLAMA_API_KEY', '').strip()
    if not key:
        return None

    balance = fetch_json('ollama.com', '/api/balance', key)
    try:
        totals = fetch_json('ollama.com', '/api/usage?range=30d', key).get('totals') or {}
    except (OSError, ValueError, http.client.HTTPException):
        totals = {}
    return ollama_usage(balance, totals)


def main():
    if sys.argv[1:] in (['--claude-statusline'], ['--claude-forward']):
        raw = sys.stdin.read()
        if sys.argv[1] == '--claude-forward':
            sys.stdout.write(raw)
        save_claude_status(json.loads(raw))
        return
    sources = {'--codex': codex_usage, '--claude': claude_status, '--copilot': copilot_usage, '--ollama': ollama_cloud}
    if len(sys.argv) == 2 and sys.argv[1] in sources:
        try:
            print(json.dumps(sources[sys.argv[1]](), allow_nan=False))
        except (OSError, ValueError, TypeError, AttributeError, KeyError, http.client.HTTPException):
            print(json.dumps({'detail': 'Usage unavailable. Refresh to retry.'}))
        return
    config_path = Path(__file__).with_name("limits.local.json")
    try:
        config = json.loads(config_path.read_text(encoding="utf-8"))
        if not isinstance(config, dict):
            config = {}
    except (OSError, ValueError):
        config = {}
    sources = (("claude", claude), ("codex", codex), ("antigravity", antigravity))
    enabled = [(name, fn) for name, fn in sources if config.get(name) is True]
    result = {"at": time.time()}
    if len(enabled) == 1:
        name, fn = enabled[0]
        try:
            result[name] = fn()
        except Exception as error:
            result[name] = {"error": type(error).__name__}
    elif len(enabled) > 1:
        def run_one(fn):
            try:
                return fn()
            except Exception as error:
                return {"error": type(error).__name__}

        with ThreadPoolExecutor(max_workers=len(enabled)) as pool:
            futures = [(name, pool.submit(run_one, fn)) for name, fn in enabled]
            for name, future in futures:
                result[name] = future.result()
    print(json.dumps(result))


if __name__ == "__main__":
    main()