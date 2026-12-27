import http.client
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import urlsplit


def report(config, event):
    url = urlsplit(config['endpoint'])
    if url.scheme != 'https' or not url.hostname or url.path != '/v1/logs':
        return 'invalid endpoint'
    message = f"{event['role']} render: {event['type']}"
    stack = '\n'.join('    at ' + frame for frame in event['frames'])
    attrs = {'exception.type': event['type'], 'exception.message': message,
             'exception.stacktrace': stack, 'sidebar.role': event['role']}
    for key in ('active', 'visible', 'gapMs', 'wakeAgeSeconds'):
        if key in event:
            attrs['window.' + key] = str(event[key])
    record = {'timeUnixNano': str(event['at'] * 1000000), 'severityNumber': 17, 'severityText': 'ERROR',
              'body': {'stringValue': message}, 'attributes': [
                  {'key': k, 'value': {'stringValue': v}} for k, v in attrs.items() if v]}
    resource = {'attributes': [{'key': 'service.name', 'value': {'stringValue': 'herdr-darkphoenix'}}]}
    body = {'resourceLogs': [{'resource': resource, 'scopeLogs': [{'logRecords': [record]}]}]}
    conn = http.client.HTTPSConnection(url.hostname, url.port, timeout=4)
    try:
        conn.request('POST', url.path, json.dumps(body), {'Content-Type': 'application/json',
                     'X-Bicho-Key': config['key'], 'User-Agent': 'Herdr-DarkPhoenix/1'})
        response = conn.getresponse()
        return str(response.status)
    finally:
        conn.close()


def main(home, raw):
    if raw.get('role') not in ('projects', 'agents', 'brand', 'sidebar-footer'):
        return
    if raw.get('type') not in ('TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'Interrupted', 'RenderError', 'UnfinishedRender'):
        return
    event = {k: raw[k] for k in ('at', 'active', 'visible', 'gapMs') if type(raw.get(k)) in (int, bool)}
    event.update(role=raw['role'], type=raw['type'], frames=[frame for frame in raw.get('frames', [])[:10]
                 if re.fullmatch(r'[a-z-]+\.js:\d+(?::\d+)?', frame) and Path(__file__).with_name(frame.split(':')[0]).is_file()])
    if sys.platform == 'darwin':
        try:
            wake = subprocess.check_output(['/usr/sbin/sysctl', '-n', 'kern.waketime'], text=True, timeout=1)
            match = re.search(r'sec = (\d+)', wake)
            if match:
                event['wakeAgeSeconds'] = event['at'] // 1000 - int(match[1])
        except (OSError, subprocess.SubprocessError):
            pass
    event['delivery'] = 'local'
    config = home / 'sidebar-bicho.json'
    if config.is_file():
        try:
            event['delivery'] = report(json.loads(config.read_text()), event)
        except (ValueError, KeyError, TypeError, OSError, http.client.HTTPException):
            event['delivery'] = 'failed'
    path = home / 'sidebar-errors.jsonl'
    if path.exists() and path.stat().st_size >= 512 * 1024:
        path.replace(path.with_suffix('.previous.jsonl'))
    with os.fdopen(os.open(path, os.O_APPEND | os.O_CREAT | os.O_WRONLY, 0o600), 'a') as log:
        print(json.dumps(event), file=log)


if __name__ == '__main__':
    main(Path(sys.argv[1]), json.loads(sys.argv[2]))
