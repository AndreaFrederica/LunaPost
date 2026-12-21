"""Publish one fixed GAV from a trusted local Maven repository. Dry run by default."""
import argparse
import hashlib
from pathlib import Path
import re
import subprocess
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('repository', type=Path)
parser.add_argument('coordinate', help='group:artifact:version')
parser.add_argument('--publish', action='store_true')
parser.add_argument('--bucket', default='lunapost-files')
parser.add_argument('--origin', default='https://lunapost.sirrus.cc')
args = parser.parse_args()
group, artifact, version = args.coordinate.split(':')
parts = [*group.split('.'), artifact, version]
if not all(re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9_.+-]{0,179}', x) for x in parts) or version.endswith('-SNAPSHOT'):
    parser.error('Expected a fixed Maven release coordinate')
base = '/'.join(parts)
folder = args.repository.resolve() / base
stem = artifact + '-' + version
pom = folder / (stem + '.pom')
tree = ET.parse(pom)
if [tree.findtext('{*}' + key) for key in ('groupId', 'artifactId', 'version')] != [group, artifact, version]:
    parser.error('POM does not match coordinate')
pattern = re.compile(re.escape(stem) + r'(?:-[\w.+-]+)?\.(jar|pom|module|zip|aar)(?:\.asc)?(?:\.(sha1|sha256|sha512|md5))?', re.ASCII)
files = []
for f in folder.iterdir():
    m = pattern.fullmatch(f.name)
    if not m:
        continue
    if not f.is_file() or f.is_symlink() or not f.stat().st_size or len(f.name) > 180:
        parser.error('Invalid file ' + f.name)
    if m[2]:
        with f.with_suffix('').open('rb') as data:
            if hashlib.file_digest(data, m[2]).hexdigest() != f.read_text().strip().lower():
                parser.error('Checksum mismatch ' + f.name)
    files.append(f)
if pom not in files:
    parser.error('No matching POM')
api = Path(__file__).resolve().parents[1] / 'apps/api'
print(base, len(files), 'files', sum(f.stat().st_size for f in files), 'bytes', flush=True)
if not args.publish:
    raise SystemExit('Dry run only. Add --publish to upload.')

def remote_digest(f):
    url = args.origin.rstrip('/') + '/api/maven/releases/' + base + '/' + f.name
    with subprocess.Popen(['curl', '-sS', '--max-time', '180', '--write-out', '%{stderr}%{http_code}', url],
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE) as proc:
        digest = hashlib.file_digest(proc.stdout, 'sha256').hexdigest()
        status = proc.stderr.read().strip()
        if proc.wait() or status not in (b'200', b'404'):
            raise RuntimeError('Read failed: ' + f.name + ' ' + str(status[:80]))
        return digest if status == b'200' else None

def publish(f):
    with f.open('rb') as data:
        expected = hashlib.file_digest(data, 'sha256').hexdigest()
    current = remote_digest(f)
    if current == expected:
        return
    if current is not None:
        raise RuntimeError('Refusing to replace ' + f.name)
    subprocess.run(['node', 'node_modules/wrangler/bin/wrangler.js', 'r2', 'object', 'put',
                    args.bucket + '/maven/releases/' + base + '/' + f.name, '--file', str(f),
                    '--remote', '--config', 'wrangler.cloudflare.toml'], cwd=api, check=True)
    if remote_digest(f) != expected:
        raise RuntimeError('Remote verification failed: ' + f.name)
    print('Verified', f.name, flush=True)

# Serialize jobs for a given coordinate in CI. The POM is the catalog entry.
with ThreadPoolExecutor(max_workers=3) as pool:
    list(pool.map(publish, [f for f in files if f != pom]))
publish(pom)
print('Verified', args.coordinate)
