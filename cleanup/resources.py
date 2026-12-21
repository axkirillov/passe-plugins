import fcntl
import uuid
from contextlib import contextmanager
import hashlib
import json
import os
import pwd
import re
import signal
import shlex
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path


HOME = Path(pwd.getpwuid(os.getuid()).pw_dir)
SHARED_HOME = Path('/Users/aleksandr.kirillov')
GUEST = sys.platform == 'linux' and HOME == Path('/home/aleksandr_kirillov') and any((SHARED_HOME / folder / 'tasks').is_dir() for folder in ('.passe', '.task'))
HOST = SHARED_HOME if GUEST else HOME
PASSE = HOST / '.passe'
TASKS = ((PASSE if PASSE.exists() else HOST / '.task') / 'tasks').resolve()
TREES = HOME / 'development/worktrees'
REPOS = HOME / 'development/repos'
PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
CONTEXTS = {'jn-production-dev-production-shop-eks-blue-primary', 'jn-staging-dev-staging-shop-eks-blue-primary'}
OWNER = 'cleanup.passe.dev/task'
DISPOSABLE = 'cleanup.passe.dev/disposable'
UID = r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
DNS = r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
SCHEMAS = {'scratch': 'path', 'cache': 'path', 'branch': 'tree branch tip', 'worktree': 'tree tip', 'worktree-branch': 'tree tip branch', 'container': 'id', 'network': 'id', 'tunnel': 'config pid started_at', 'port-forward': 'pid started_at port', 'job': 'context namespace name uid', 'configmap': 'context namespace name uid job job_uid'}
CACHES = {'.phpcs-cache', 'app/.phpcs-cache', '.phpunit.result.cache', 'app/.phpunit.result.cache', '.php-cs-fixer.cache', 'app/.php-cs-fixer.cache'}


class Refused(Exception):
    pass


def require(ok, reason):
    if not ok:
        raise Refused(reason)


def match(pattern, value):
    require(isinstance(value, str) and re.fullmatch(pattern, value), 'invalid identifier')
    return value


def invoke(argv, data=None, codes=(0,), cwd='/', timeout=45, discard=False):
    env = {'HOME': str(HOME), 'PATH': PATH, 'LC_ALL': 'C', 'TZ': 'UTC', 'GIT_TERMINAL_PROMPT': '0', 'GIT_NO_REPLACE_OBJECTS': '1', 'GIT_OPTIONAL_LOCKS': '0'}
    if argv[0] == 'kubectl':
        configs = sorted((HOME / '.kube').glob('*.allin.yaml'))
        require(configs, 'no installed allin kubeconfig')
        env['KUBECONFIG'] = os.pathsep.join(map(str, configs))
    if argv[0] == 'lsof':
        argv = [lsof_binary(), *argv[1:]]
    result = subprocess.run(argv, cwd=cwd, input=data or '', env=env, stdout=subprocess.DEVNULL if discard else subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=timeout)
    require(result.returncode in codes, f'{argv[0]} check failed (exit {result.returncode}); no fallback')
    return result


def git(tree, *args, codes=(0,)):
    return invoke(['git', '--no-pager', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-C', str(tree), *args], codes=codes)


def clean_path(p):
    require(p.is_absolute() and p == p.resolve(strict=True), 'missing path, alias or symlink')
    return p


def json_file(p):
    clean_path(p)
    require(p.is_file() and p.stat().st_size <= 1024 * 1024, 'invalid metadata file')
    return json.loads(p.read_bytes())


def write_json(p, obj):
    with tempfile.NamedTemporaryFile(dir=p.parent, delete=False, mode='w') as f:
        json.dump(obj, f)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, p)


def identity(task):
    return hashlib.sha256(task.name.encode()).hexdigest()[:20]


def recorded(p):
    return str(HOST / 'OrbStack/passe-linux' / str(p).lstrip('/')) if GUEST else str(p)


def task_at(cwd):
    require(TREES in cwd.parents and cwd.parent.parent == TREES, 'run from the task worktree root on its owning machine')
    matches = [f.parent.parent for f in TASKS.glob('*/round/worktree') if not f.is_symlink() and f.read_text().strip() == recorded(cwd)]
    require(len(matches) == 1, 'no unique local Passe task binding for this worktree')
    return clean_path(matches[0])


def conversations(task):
    for path in (task / 'conversations').glob('*/*.json'):
        obj = json_file(path)
        require(obj.get('taskId') == task.name and obj.get('sessionId') == path.stem, 'inconsistent conversation record')
        yield obj


def own_file(p):
    clean_path(p)
    s = p.stat()
    require(stat.S_ISREG(s.st_mode) and s.st_uid == os.getuid() and s.st_nlink == 1, 'not a private regular file')
    return [s.st_dev, s.st_ino, s.st_mtime_ns, s.st_size]


def lsof_binary():
    if not GUEST or shutil.which('lsof', path=PATH):
        return 'lsof'
    executable = (HOME / '.nix-profile/bin/lsof').resolve(strict=True)
    require(re.fullmatch(r'/nix/store/[a-z0-9]+-lsof-[\w.-]+/bin/lsof', str(executable)), 'unexpected lsof store path')
    require(executable.stat().st_uid == 0 and not executable.stat().st_mode & 0o022, 'untrusted lsof owner or permissions')
    return str(executable)


def unused(p, directory=False):
    binary = 'lsof'
    result = invoke([binary, '-nP', '-Fp', *(['+D', str(p)] if directory else ['--', str(p)])], codes=(0, 1))
    require(result.returncode == 1 and not result.stdout and not result.stderr, 'open files or incomplete open-file inspection')


def trash(p, fallback=None):
    root = HOME / ('.Trash' if sys.platform == 'darwin' else '.local/share/Trash/files')
    if not root.exists() and sys.platform == 'linux':
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
    if fallback and (not root.is_dir() or root.stat().st_dev != p.stat().st_dev):
        root = fallback / '.Trash'
        if not root.exists():
            root.mkdir(mode=0o700)
    clean_path(root)
    require(root.is_dir() and root.stat().st_uid == os.getuid() and root.stat().st_dev == p.stat().st_dev and not (root.stat().st_mode & 0o022), 'no private same-volume Trash')
    bundle = Path(tempfile.mkdtemp(prefix='passe-cleanup-', dir=root))
    target = bundle / p.name
    record_target(target)
    os.rename(p, target)
    return target


def numeric_pad(task, pad):
    if pad.parent.parent.name != 's' or not re.fullmatch(r'[0-9]+', pad.parent.name):
        return False
    for conversation in conversations(task):
        sid = conversation['sessionId']
        for name in conversation.get('transcripts', []):
            path = Path(name)
            if path.name != sid + '.jsonl' or HOST / '.claude/projects' not in path.parents or not path.is_file():
                continue
            with clean_path(path).open('rb') as transcript:
                for _ in range(64):
                    line = transcript.readline(1048576)
                    if not line or not line.endswith(b'\n'):
                        break
                    if b'scratchpadDirectory' not in line:
                        continue
                    event = json.loads(line)
                    attachment = event.get('attachment') or {}
                    if (event.get('type') == 'attachment' and event.get('sessionId') == sid and
                            not event.get('isSidechain') and attachment.get('type') == 'environment' and
                            attachment.get('snapshot', {}).get('scratchpadDirectory') == str(pad)):
                        return True
    return False


def scratch_root(task, p):
    pad = next((d for d in p.parents if d.name == 'scratchpad'), None)
    require(pad and len(pad.parents) >= 3, 'missing scratchpad')
    base = pad.parents[2]
    roots = {Path('/tmp').resolve(), Path('/tmp/passe-linux').resolve()}
    if GUEST:
        roots.add(Path('/private/tmp/passe-linux'))
    require(base.parent in roots and re.fullmatch(r'claude-[0-9]+', base.name) and base.stat().st_uid == os.getuid()
            and not (base.stat().st_mode & 0o077), 'not a private Claude scratch root')
    require((p.parent == pad and any(r['sessionId'] == pad.parent.name for r in conversations(task))) or
            numeric_pad(task, pad), 'scratchpad is not registered to this task')
    return base


def files(task, cwd, item, apply):
    p = Path(item['path'])
    stamp = own_file(p)
    fallback = None
    if item['kind'] == 'scratch':
        if p.parent not in (task / 'scratch', scratch_dir(task)):
            fallback = scratch_root(task, p)
    else:
        require(p.is_relative_to(cwd) and str(p.relative_to(cwd)) in CACHES, 'not a disposable cache in this worktree')
        rel = str(p.relative_to(cwd))
        require(not git(cwd, 'ls-files', '--', rel).stdout and git(cwd, 'check-ignore', '--', rel, codes=(0, 1)).returncode == 0, 'cache is tracked or not ignored')
    if not fallback and item['kind'] == 'scratch':
        fallback = p.parent
    unused(p)
    if apply:
        before_change()
        unused(p)
        require(stamp == apply and own_file(p) == apply, 'file changed since plan')
        return str(trash(p, fallback))
    return stamp


def log_claim(tree):
    short = re.sub('[^A-Za-z0-9]+', '-', '/'.join(tree.parts[-2:])).strip('-') or 'task'
    suffix = hashlib.sha256(recorded(tree).encode()).hexdigest()[:6]
    return TASKS.parent / 'at' / f'{short}-{suffix}'


def creation_history(tree, name):
    rows = git(tree, 'reflog', 'show', '--date=unix', '--format=%gD%x09%H%x09%gs', name).stdout.splitlines()
    require(rows, 'missing creation history')
    return rows


def inspect_tree(task, cwd, name, branch=None):
    tree = clean_path(Path(name))
    require(tree.parent.parent == TREES, 'outside managed worktrees')
    if tree != cwd:
        require(branch and registered_checkout(task, tree, branch), 'missing checkout receipt')
    require(git(tree, 'rev-parse', '--show-toplevel').stdout.strip() == str(tree), 'not a checkout root')
    common = clean_path(Path(git(tree, 'rev-parse', '--path-format=absolute', '--git-common-dir').stdout.strip()))
    repo = common.parent
    require(common.name == '.git' and repo.parent.parent == REPOS and repo.name == tree.parent.name, 'not a managed linked worktree')
    admin = clean_path(Path(git(tree, 'rev-parse', '--absolute-git-dir').stdout.strip()))
    require(admin.parent == common / 'worktrees' and (admin / 'gitdir').read_text().strip() == str(tree / '.git'), 'worktree registration changed')
    return tree, repo, admin


def merged(repo, tip, squash=None):
    match(r'(?:[0-9a-f]{40}|[0-9a-f]{64})', tip)
    default = git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD').stdout.strip()
    require(default in {'refs/remotes/origin/main', 'refs/remotes/origin/master', 'refs/remotes/origin/develop'}, 'unknown default integration branch')
    if squash is not None:
        match(r'(?:[0-9a-f]{40}|[0-9a-f]{64})', squash)
        require(len(tip) == len(squash), 'inconsistent object IDs')
        require(git(repo, 'merge-base', '--is-ancestor', squash, default, codes=(0, 1)).returncode == 0, 'squash outside default branch')
        parents = git(repo, 'rev-list', '--parents', '-1', squash).stdout.split()[1:]
        require(len(parents) == 1 and git(repo, 'merge-base', '--is-ancestor', parents[0], tip, codes=(0, 1)).returncode == 0, 'squash has a different base')
        require(git(repo, 'rev-parse', tip + '^{tree}').stdout == git(repo, 'rev-parse', squash + '^{tree}').stdout, 'squash tree differs from tip')
        return
    require(git(repo, 'merge-base', '--is-ancestor', tip, default, codes=(0, 1)).returncode == 0 or git(repo, 'rev-parse', tip + '^{tree}').stdout == git(repo, 'rev-parse', default + '^{tree}').stdout, 'tip is not merged or tree-identical to the default branch')


def inactive(tree):
    root = clean_path(TASKS.parent / 'sessions')
    for f in root.glob('*/record.json'):
        s = json_file(f)
        if s['run']['worktree'] == recorded(tree):
            require(s['state'] in {'ended', 'archived'}, 'session still bound to checkout')
    for f in clean_path(TASKS.parent / 'parked').glob('*.json'):
        require(json_file(f).get('cwd') != recorded(tree), 'parked checkout')
    unused(tree, directory=True)


def local_ref(branch):
    return 'refs/heads/' + match(r'(?:feat|feature|fix|bugfix|chore|docs|refactor|test)/[a-zA-Z0-9][a-zA-Z0-9._/-]*', branch)


def unchecked(repo, ref):
    records = git(repo, 'worktree', 'list', '--porcelain', '-z').stdout.split('\0')
    require('branch ' + ref not in records, 'branch checked out')
    require(not git(repo, 'symbolic-ref', '-q', ref, codes=(0, 1)).stdout, 'symbolic branch')


def git_cleanup(task, cwd, item, apply):
    branch = item['branch'] if item['kind'] == 'worktree-branch' else None
    tree, repo, admin = inspect_tree(task, cwd, item['tree'], branch)
    tip = item['tip']
    merged(repo, tip, item.get('squash'))
    if item['kind'] == 'branch':
        branch = item['branch']
        ref = local_ref(branch)
        require(git(repo, 'show-ref', '--verify', '--hash', ref).stdout.strip() == tip, 'branch tip changed')
        unchecked(repo, ref)
        moves = git(tree, 'reflog', 'show', '--format=%gs', 'HEAD').stdout.splitlines()
        require(any(line.startswith('checkout: moving from ' + branch + ' to ') for line in moves), 'no checkout history tying this branch to the task worktree')
        if apply:
            before_change()
            git(repo, 'update-ref', '--no-deref', '-d', ref, tip)
            return f'removed {ref} at {tip}'
        return [ref, tip]
    require(tree != cwd and git(tree, 'rev-parse', 'HEAD').stdout.strip() == tip, 'current checkout or changed tip')
    require(not any((admin / f).exists() for f in ('locked', 'index.lock', 'rebase-apply', 'rebase-merge', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'BISECT_LOG', 'sequencer')), 'locked or unfinished Git operation')
    require(not any(line.startswith('160000 ') for line in git(tree, 'ls-files', '--stage').stdout.splitlines()), 'contains submodules')
    paths = git(tree, 'ls-files', '-z').stdout
    attrs = invoke(['git', '-C', str(tree), 'check-attr', '-z', '--stdin', 'filter'], data=paths).stdout.split('\0')
    require(all(v in {'unspecified', 'unset'} for v in attrs[2::3]), 'checkout uses content filters')
    require(all(line.startswith('H ') for line in git(tree, 'ls-files', '-v').stdout.splitlines()), 'index contains hidden or exceptional entries')
    require(not git(tree, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored=matching', '--ignore-submodules=none').stdout, 'tracked, untracked or ignored changes')
    ref = local_ref(item['branch']) if item['kind'] == 'worktree-branch' else None
    if ref:
        require(git(tree, 'symbolic-ref', 'HEAD').stdout.strip() == ref, 'checkout branch changed')
    inactive(tree)
    if apply:
        require(apply == [str(admin), tree.stat().st_ino, tip], 'worktree identity changed')
        before_change()
        require(inode(tree)[1] == apply[1] and git(tree, 'rev-parse', 'HEAD').stdout.strip() == tip, 'checkout changed before move')
        require(not git(tree, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored=matching', '--ignore-submodules=none').stdout, 'checkout changed before move')
        unused(tree, directory=True)
        target = trash(tree)
        os.rename(admin, target.parent / 'registration.gitdir')
        if ref:
            unchecked(repo, ref)
            before_change()
            git(repo, 'update-ref', '--no-deref', '-d', ref, tip)
        return str(target.parent)
    return [str(admin), tree.stat().st_ino, tip]


def docker_container(task, cwd, item, apply):
    ident = match(r'[a-f0-9]{64}', item['id'])
    docker = ['docker', '--host', 'unix:///var/run/docker.sock']
    template = '{{.Id}} {{index .Config.Labels "' + OWNER + '"}} {{index .Config.Labels "' + DISPOSABLE + '"}} {{.HostConfig.RestartPolicy.Name}} {{.State.Status}} {{len .Mounts}}'
    fields = invoke(docker + ['container', 'inspect', '--format', template, ident]).stdout.strip().split()
    require(len(fields) == 6 and fields[:4] == [ident, identity(task), 'true', 'no'] and fields[5] == '0', 'not an exclusively disposable local container, or it has mounts')
    require(fields[4] in {'running', 'exited', 'created'}, 'container in transition')
    if apply:
        require(fields == apply, 'container state changed since plan')
        before_change()
        require(invoke(docker + ['container', 'inspect', '--format', template, ident]).stdout.strip().split() == fields, 'container changed before stop')
        if fields[4] == 'running':
            invoke(docker + ['container', 'stop', ident])
        invoke(docker + ['container', 'rm', ident])
        return 'removed local container ' + ident
    return fields


def docker_network(task, cwd, item, apply):
    ident = match(r'[a-f0-9]{64}', item['id'])
    docker = ['docker', '--host', 'unix:///var/run/docker.sock', 'network']
    template = '{{.Id}} {{index .Labels "' + OWNER + '"}} {{index .Labels "' + DISPOSABLE + '"}} {{.Scope}} {{.Driver}} {{.Ingress}} {{len .Containers}} {{.Name}}'
    fields = invoke(docker + ['inspect', '--format', template, ident]).stdout.strip().split()
    require(len(fields) == 8 and fields[:7] == [ident, identity(task), 'true', 'local', 'bridge', 'false', '0'] and fields[7] not in {'bridge', 'host', 'none'}, 'not an empty disposable local bridge network')
    if apply:
        require(fields == apply, 'network changed since plan')
        before_change()
        invoke(docker + ['rm', ident])
        return 'removed local network ' + ident
    return fields


def no_clients(port):
    require(type(port) is int and 0 < port < 65536, 'invalid local port')
    result = invoke(['lsof', '-nP', '-iTCP:' + str(port), '-sTCP:ESTABLISHED', '-Fp'], codes=(0, 1))
    require(result.returncode == 1 and not result.stdout and not result.stderr, 'tunnel has clients or usage unknown')


def port_forward(task, cwd, item, apply):
    pid, port = item['pid'], item['port']
    require(type(pid) is int and pid > 1, 'invalid tunnel PID')
    def field(name):
        return invoke(['ps', '-p', str(pid), '-o', name + '=']).stdout.strip()
    require(field('lstart') == item['started_at'] and int(field('uid')) == os.getuid(), 'forward process changed')
    args = shlex.split(field('command'))
    require(len(args) >= 4 and Path(args[0]).name == 'kubectl' and 'port-forward' in args and any(re.fullmatch(str(port) + ':[0-9]+', a) for a in args), 'not the expected port-forward')
    require(sum(bool(re.fullmatch(r'[0-9]+:[0-9]+', a)) for a in args) == 1, 'multiple forward ports')
    fields = invoke(['lsof', '-a', '-p', str(pid), '-d', 'cwd', '-Fn']).stdout.splitlines()
    require('n' + str(cwd) in fields, 'forward did not originate in this task checkout')
    listens = invoke(['lsof', '-nP', '-a', '-p', str(pid), '-iTCP', '-sTCP:LISTEN', '-Fn']).stdout.splitlines()
    sockets = [v[1:] for v in listens if v.startswith('n')]
    require(sockets and all(s in {'127.0.0.1:' + str(port), '[::1]:' + str(port)} for s in sockets), 'not a private single-port listener')
    no_clients(port)
    if apply:
        before_change()
        require(field('lstart') == item['started_at'], 'forward was replaced')
        no_clients(port)
        os.kill(pid, signal.SIGTERM)
        for _ in range(40):
            if invoke(['ps', '-p', str(pid), '-o', 'lstart='], codes=(0, 1)).stdout.strip() != item['started_at']:
                return 'stopped task port-forward ' + str(pid)
            time.sleep(0.1)
        raise Refused('termination requested but forward remains; not escalating')
    return [pid, port, item['started_at']]


def tunnel(task, cwd, item, apply):
    name = match(r'cleanup-' + identity(task) + r'-[a-z0-9-]{1,40}', item['config'])
    require(type(item['pid']) is int and item['pid'] > 1, 'invalid tunnel PID')
    root = clean_path(HOME / '.local/share/db-mcp-server/tunnels')
    lock = clean_path(root / (name + '.lock'))
    with lock.open('rb') as guard:
        fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
        state = json_file(root / (name + '.json'))
        pid = item['pid']
        port = state['local_port']
        require(state['config'] == name and state['pid'] == pid and state['started_at'] == item['started_at'] and type(port) is int and 0 < port < 65536, 'tunnel identity changed')
        def process(field):
            return invoke(['ps', '-p', str(pid), '-o', field + '=']).stdout.strip()
        require(process('lstart') == state['proc_start'] and int(process('uid')) == os.getuid() and os.getpgid(pid) == pid, 'process identity changed')
        fields = invoke(['lsof', '-a', '-p', str(pid), '-d', 'cwd', '-Fn']).stdout.splitlines()
        require('n' + str(cwd) in fields, 'tunnel did not start in this task checkout')
        command = process('command')
        require('kubectl' in command and state['rds_host'] in command and str(port) in command, 'not the recorded kubectl tunnel')
        no_clients(port)
        if apply:
            before_change()
            require(process('lstart') == state['proc_start'] and os.getpgid(pid) == pid, 'tunnel changed')
            no_clients(port)
            os.killpg(pid, signal.SIGTERM)
            for _ in range(40):
                try:
                    os.killpg(pid, 0)
                except ProcessLookupError:
                    return 'stopped task-dedicated tunnel ' + name
                time.sleep(0.1)
            raise Refused('termination requested but group still present; not escalating')
        return [name, pid, state['started_at']]


def kubernetes(task, cwd, item, apply):
    context = item['context']
    require(context in CONTEXTS, 'cluster outside cleanup scope')
    ns = match(DNS, item['namespace'])
    require(not ns.startswith('kube-'), 'system namespace')
    token = identity(task)
    name = match(DNS, item['name'])
    require(name.startswith('pc-' + token + '-'), 'not a task-generated resource name')
    uid = match(UID, item['uid'])
    k = ['kubectl', '--context=' + context, '--namespace=' + ns, '--request-timeout=12s']
    def get(kind, n, template):
        return invoke(k + ['get', kind, n, '-o', 'go-template=' + template]).stdout
    meta = '{{.metadata.uid}} {{.metadata.resourceVersion}} {{index .metadata.labels "' + OWNER + '"}} {{index .metadata.labels "' + DISPOSABLE + '"}} {{if .metadata.deletionTimestamp}}deleting{{else}}live{{end}}'
    def inspect(kind, n, expected):
        fields = get(kind, n, meta).split()
        require(len(fields) == 5 and fields[0] == expected and fields[2:] == [token, 'true', 'live'], 'resource identity, labels or state changed')
        return match(r'[0-9]+', fields[1])
    kind = item['kind']
    version = inspect(kind, name, uid)
    job = name if kind == 'job' else match(DNS, item['job'])
    job_uid = uid if kind == 'job' else match(UID, item['job_uid'])
    require(job.startswith('pc-' + token + '-'), 'not a task Job')
    job_version = inspect('job', job, job_uid)
    status = get('job', job, '{{if .metadata.ownerReferences}}controlled{{else}}standalone{{end}} {{if .status.active}}active{{else}}idle{{end}} {{range .status.conditions}}{{if eq .status "True"}}{{.type}} {{end}}{{end}}').split()
    require(status[:2] == ['standalone', 'idle'] and ('Complete' in status[2:] or 'Failed' in status[2:]), 'Job is controlled, active or not terminal')
    if kind == 'configmap':
        owner = get(kind, name, '{{.immutable}} {{range .metadata.ownerReferences}}{{.apiVersion}} {{.kind}} {{.name}} {{.uid}} {{end}}').split()
        require(owner == ['true', 'batch/v1', 'Job', job, job_uid], 'not an immutable script ConfigMap owned solely by this Job')
        used = workload_uses(k, name, job_uid)
        require(not used, 'ConfigMap has a consumer outside the finished Job')
    endpoint = '/apis/batch/v1/namespaces/' + ns + '/jobs/' if kind == 'job' else '/api/v1/namespaces/' + ns + '/configmaps/'
    stamp = [context, ns, name, uid, version, job_uid, job_version]
    if apply:
        require(stamp == apply and inspect('job', job, job_uid) == job_version, 'resource changed since plan')
        body = json.dumps({'apiVersion': 'v1', 'kind': 'DeleteOptions', 'propagationPolicy': 'Orphan', 'preconditions': {'uid': uid, 'resourceVersion': version}})
        before_change()
        invoke(k + ['delete', '--raw', endpoint + name, '-f', '-'], data=body, discard=True)
        return f'deletion accepted: {context}/{ns}/{kind}/{name} ({uid})'
    return stamp


def workload_uses(k, name, owner):
    refs = '{{range .volumes}}{{with .configMap}}{{println .name}}{{end}}{{with .projected}}{{range .sources}}{{with .configMap}}{{println .name}}{{end}}{{end}}{{end}}{{end}}'
    each = '{{range .env}}{{with .valueFrom}}{{with .configMapKeyRef}}{{println .name}}{{end}}{{end}}{{end}}{{range .envFrom}}{{with .configMapRef}}{{println .name}}{{end}}{{end}}'
    refs += ''.join('{{range .' + field + '}}' + each + '{{end}}' for field in ('containers', 'initContainers', 'ephemeralContainers'))
    for types, spec in [('pods', '.spec'), ('deployments,replicasets,statefulsets,daemonsets,jobs,replicationcontrollers', '.spec.template.spec'), ('cronjobs', '.spec.jobTemplate.spec.template.spec')]:
        cond = 'ne .metadata.uid "' + owner + '"'
        if types == 'pods':
            cond = 'not (and (or (eq .status.phase "Succeeded") (eq .status.phase "Failed")) .metadata.ownerReferences (eq (len .metadata.ownerReferences) 1) (eq (index .metadata.ownerReferences 0).uid "' + owner + '"))'
        template = '{{range .items}}{{if ' + cond + '}}{{with ' + spec + '}}' + refs + '{{end}}{{end}}{{end}}'
        if name in invoke(k + ['get', types, '-o', 'go-template=' + template]).stdout.splitlines():
            return True
    return False


HANDLERS = {'scratch': files, 'cache': files, 'branch': git_cleanup, 'worktree': git_cleanup, 'worktree-branch': git_cleanup, 'container': docker_container, 'network': docker_network, 'tunnel': tunnel, 'port-forward': port_forward, 'job': kubernetes, 'configmap': kubernetes}


MACHINE = 'passe-linux' if GUEST else 'local'
IDENTIFIER = r'[a-zA-Z0-9][a-zA-Z0-9._-]{0,180}'
OID = r'(?:[0-9a-f]{40}|[0-9a-f]{64})'
FINAL = {'ended', 'archived'}
review = None


def private(p):
    p.mkdir(mode=0o700, exist_ok=True)
    st = clean_path(p).stat()
    require(st.st_uid == os.getuid() and not st.st_mode & 0o077, 'unsafe resource directory')
    return p


def scratch_dir(task):
    return HOME / '.passe-scratch' / identity(task)


def session(name):
    record = json_file(TASKS.parent / 'sessions' / match(IDENTIFIER, name) / 'record.json')
    require(record['id'] == name, 'session identity changed')
    return record


def primary(task):
    path = Path(clean_path(task / 'round/worktree').read_text().strip())
    if GUEST:
        path = Path('/') / path.relative_to(HOST / 'OrbStack/passe-linux')
    require(path.parent.parent == TREES and '..' not in path.parts, 'outside primary worktree root')
    return path


def storage(task):
    return private(private(TASKS.parent / 'cleanup') / task.name)


def ticket(task):
    return TASKS.parent / 'cleanup/pending' / (task.name + '.' + MACHINE)


@contextmanager
def locked(task):
    root = storage(task)
    fd = os.open(root / (MACHINE + '.lock'), os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        ledger = root / (MACHINE + '.json')
        data = json_file(ledger) if ledger.exists() else dict(task=task.name, machine=MACHINE, items=[])
        require(data['task'] == task.name and data['machine'] == MACHINE, 'ledger mismatch')
        yield data, lambda: write_json(ledger, data)
    finally:
        os.close(fd)


def validate(item):
    require(isinstance(item, dict) and isinstance(item.get('kind'), str) and item['kind'] in SCHEMAS, 'unsupported item kind')
    kind = item['kind']
    fields = {'kind', *SCHEMAS[kind].split()}
    if kind in {'worktree-branch', 'worktree', 'branch'}:
        match(OID, item.get('tip'))
        if 'squash' in item:
            match(OID, item['squash'])
            fields.add('squash')
    require(set(item) == fields, 'unexpected or missing fields')
    for key, value in item.items():
        if key in {'pid', 'port'}:
            require(type(value) is int and value > 0, 'invalid process or port')
        else:
            require(isinstance(value, str) and len(value) <= 1024 and value.isprintable(), 'invalid resource value')


def inode(path):
    s = clean_path(path).stat()
    return [s.st_dev, s.st_ino]


def receipt(task, tree):
    return storage(task) / (hashlib.sha256(recorded(tree).encode()).hexdigest() + '.json')


def registered_checkout(task, tree, branch):
    file = receipt(task, tree)
    if not file.exists():
        return False
    r = json_file(file)
    require(r['task'] == task.name and r['machine'] == MACHINE and r['tree'] == str(tree) and
            r['branch'] == branch and r['inode'] == inode(tree), 'checkout identity changed')
    require(session(r['session'])['task'] == task.name, 'different creating task')
    require(not any(f.read_text().strip() == recorded(tree) for f in TASKS.glob('*/round/worktree')), 'primary checkout of another task')
    claim = log_claim(tree)
    require(not claim.exists() or clean_path(claim).read_text().strip() == task.name, 'different task log')
    require(git(tree, 'rev-parse', '--path-format=absolute', '--git-common-dir').stdout.strip() == r['common'], 'repository changed')
    require(git(tree, 'symbolic-ref', 'HEAD').stdout.strip() == local_ref(branch), 'checkout branch changed')
    head = creation_history(tree, 'HEAD')
    require(head[-1] == r['head'] and not any('\tcheckout: ' in row for row in head), 'secondary checkout changed branches')
    require(creation_history(tree, local_ref(branch))[-1] == r['origin'], 'branch was replaced')
    return True


def checkout(task, sid, repo_name, name, branch, base):
    repo = clean_path(Path(repo_name))
    require(repo.parent.parent == REPOS and (repo / '.git').is_dir(), 'expected a managed repository')
    require(clean_path(repo / '.git') == repo / '.git', 'invalid repository')
    match(OID, base)
    local_ref(branch)
    parent = TREES / repo.name
    parent.mkdir(exist_ok=True)
    tree = clean_path(parent) / match(IDENTIFIER, name)
    require(not tree.exists() and not tree.is_symlink() and not receipt(task, tree).exists(), 'checkout name already used')
    require(not any(f.read_text().strip() == recorded(tree) for f in TASKS.glob('*/round/worktree')), 'reserved checkout')
    git(repo, 'worktree', 'add', '-b', branch, str(tree), base)
    write_json(receipt(task, tree), dict(task=task.name, session=sid, machine=MACHINE, tree=str(tree),
               inode=inode(tree), branch=branch, common=str(repo / '.git'),
               head=creation_history(tree, 'HEAD')[-1], origin=creation_history(tree, local_ref(branch))[-1]))
    return dict(kind='worktree-branch', branch=branch, tree=str(tree), tip=base)


def enroll(task, cwd, sid, args, data):
    require(0 < len(args) <= 5, 'expected owner, scratch, checkout, register, pin, keep or list')
    op, *values = args
    items = data['items']
    if op == 'owner' and not values:
        return identity(task)
    if op == 'list' and not values:
        return json.dumps([dict(id=e['id'], state=e['state'], resource=e['item']) for e in items])
    if op in {'keep', 'pin'} and values:
        entry = next((e for e in items if e['id'] == values[0] and e['state'] == 'registered'), None)
        require(entry is not None, 'no open registration')
        if op == 'keep' and len(values) == 1:
            entry['state'] = 'kept'
        else:
            require(op == 'pin' and len(values) in {2, 3} and entry.get('created'), 'expected checkout id and merged head')
            item = entry['item']
            tip = match(OID, values[1])
            require(git(Path(item['tree']), 'rev-parse', 'HEAD').stdout.strip() == tip, 'checkout tip changed')
            item['tip'] = tip
            item.pop('squash', None)
            if len(values) == 3:
                item['squash'] = match(OID, values[2])
            entry['pinned'] = True
        return entry['id']
    require(len(items) < 128, 'task registry full')
    entry = dict(id=uuid.uuid4().hex, state='registered', session=sid, registered=int(time.time()*1000))
    if op == 'scratch' and len(values) == 1:
        private(scratch_dir(task).parent)
        path = private(scratch_dir(task)) / match(IDENTIFIER, values[0])
        path.touch(mode=0o600, exist_ok=False)
        item = dict(kind='scratch', path=str(path))
        entry['allocated'] = True
    elif op == 'checkout' and len(values) == 4:
        item = checkout(task, sid, *values)
        entry['created'] = True
    else:
        require(op == 'register' and len(values) == 1 and len(values[0]) <= 4096, 'invalid registration')
        item = json.loads(values[0])
        validate(item)
        require(item['kind'] not in {'worktree', 'worktree-branch'}, 'use checkout at creation')
    validate(item)
    if item['kind'] in {'scratch', 'cache'}:
        path = Path(item['path'])
        entry['stamp'] = own_file(path)
        if entry.get('allocated'):
            entry['stamp'] = entry['stamp'][:2]
        else:
            files(task, cwd, item, False)
    if item['kind'] == 'branch':
        require(item['tree'] == str(cwd), 'only branches from this primary checkout')
        git_cleanup(task, cwd, item, False)
        repo = inspect_tree(task, cwd, item['tree'])[1]
        entry['repo'] = str(repo)
        entry['repoId'] = inode(repo / '.git')
        entry['refStart'] = creation_history(repo, local_ref(item['branch']))[-1]
    require(not any(e['item'] == item for e in items), 'already registered')
    entry['item'] = item
    items.append(entry)
    return json.dumps(dict(id=entry['id'], resource=item))


def register(sid, args):
    s = session(sid)
    task = clean_path(TASKS / match(IDENTIFIER, s['task']))
    cwd = primary(task)
    require(s['state'] == 'live' and s['run'].get('machine', 'local') == MACHINE and
            s['run']['worktree'] == recorded(cwd) and task_at(cwd) == task, 'not a live primary session')
    with locked(task) as (data, save):
        require(not ticket(task).exists(), 'completion pending')
        result = enroll(task, cwd, sid, args, data)
        save()
        return result

def released(task, event):
    require(json_file(ticket(task)) == event, 'completion changed')
    primary_path = recorded(primary(task))
    found = False
    sessions = clean_path(TASKS.parent / 'sessions')
    epoch = sessions.stat().st_mtime_ns
    for folder in sessions.iterdir():
        if not folder.is_dir() or folder.name.startswith('.'):
            continue
        file = folder / 'record.json'
        if not file.is_file():
            if folder.name[:8].isdigit():
                return False
            continue
        r = json_file(file)
        if r.get('task') != task.name and r['run'].get('worktree') != primary_path:
            continue
        if r.get('task') == task.name:
            found = True
        if r['state'] not in FINAL | {'parked'} or r['run']['startedAt'] > event['now']:
            return False
    for path in clean_path(TASKS.parent / 'parked').glob('*.json'):
        parked = json_file(path)
        if parked.get('task') == task.name or parked.get('cwd') == primary_path:
            return False
    return found and sessions.stat().st_mtime_ns == epoch and json_file(ticket(task)) == event


def before_change():
    if review is not None:
        task, event, entry, save = review
        require(released(task, event), 'task no longer released')


def record_target(target):
    if review is not None:
        task, event, entry, save = review
        entry['recovery'] = str(target)
        save()


def prepared(task, cwd, entry):
    item = entry['item']
    validate(item)
    require(session(entry['session'])['task'] == task.name, 'unrelated registration')
    if item['kind'] in {'scratch', 'cache'}:
        stamp = own_file(Path(item['path']))
        require(entry['stamp'] == (stamp[:2] if entry.get('allocated') else stamp), 'registered file replaced or changed')
    if item['kind'] in {'worktree', 'worktree-branch'}:
        require(entry.get('created') and registered_checkout(task, Path(item['tree']), item['branch']), 'missing checkout receipt')
        if not entry.get('pinned'):
            item['tip'] = git(Path(item['tree']), 'rev-parse', 'HEAD').stdout.strip()
            require(git(Path(item['tree']), 'merge-base', '--is-ancestor', item['tip'], 'refs/remotes/origin/HEAD', codes=(0, 1)).returncode == 0,
                    'unmerged tip without a pinned merge')
    if item['kind'] == 'branch':
        require(item['tree'] == str(cwd), 'primary checkout changed')
        repo = clean_path(Path(entry['repo']))
        require(repo.parent.parent == REPOS and inode(repo / '.git') == entry['repoId'], 'repository changed')
        require(creation_history(repo, local_ref(item['branch']))[-1] == entry['refStart'], 'different branch history')
    return item


def check(task, cwd, entry, expected=False):
    item = entry['item']
    if item['kind'] == 'branch' and not cwd.exists():
        repo = Path(entry['repo'])
        ref = local_ref(item['branch'])
        tip = item['tip']
        require(inode(repo / '.git') == entry['repoId'] and creation_history(repo, ref)[-1] == entry['refStart'], 'repository or branch changed')
        merged(repo, tip, item.get('squash'))
        unchecked(repo, ref)
        require(git(repo, 'show-ref', '--verify', '--hash', ref).stdout.strip() == tip, 'branch tip changed')
        if expected:
            require(expected == [ref, tip], 'branch plan changed')
            before_change()
            git(repo, 'update-ref', '--no-deref', '-d', ref, tip)
            return f'removed {ref} at {tip}'
        return [ref, tip]
    return HANDLERS[item['kind']](task, cwd, item, expected)


def verify(entry):
    item = entry['item']
    kind = item['kind']
    if kind in {'scratch', 'cache', 'worktree-branch'}:
        old = Path(item['tree'] if kind == 'worktree-branch' else item['path'])
        target = Path(entry['recovery'])
        require(not os.path.lexists(old) and target.exists(), 'move unverified')
        if kind == 'worktree-branch':
            require((target.parent / 'registration.gitdir').is_dir() and target.stat().st_ino == entry['plan'][1], 'registration move unverified')
            repo = Path(entry['plan'][0]).parents[2]
        else:
            require(own_file(target) == entry['plan'], 'recovery file changed')
    if kind in {'branch', 'worktree-branch'}:
        if kind == 'branch':
            repo = Path(entry['repo'])
        require(git(repo, 'show-ref', '--verify', '--quiet', local_ref(item['branch']), codes=(0, 1)).returncode == 1, 'branch removal unverified')
    if kind in {'job', 'configmap'}:
        args = ['kubectl', '--context=' + item['context'], '--namespace=' + item['namespace'], '--request-timeout=12s',
                'get', kind, item['name'], '--ignore-not-found', '-o', 'name']
        require(not invoke(args).stdout.strip(), 'deletion accepted but absence unverified')
    if kind in {'network', 'container'}:
        args = ['docker', '--host', 'unix:///var/run/docker.sock', kind, 'ls', '--no-trunc', '--quiet', '--filter', 'id=' + item['id']]
        if kind == 'container':
            args.append('--all')
        require(not invoke(args).stdout.strip(), 'Docker removal unverified')
    if kind in {'port-forward', 'tunnel'}:
        require(not invoke(['ps', '-p', str(item['pid']), '-o', 'pid='], codes=(0, 1)).stdout.strip(), 'process exit unverified')


def write_log(task, data):
    log = clean_path(task / 'log')
    name = 'cleanup-' + MACHINE + '.md'
    lines = ['# Resource history on ' + MACHINE, '']
    for entry in data['items']:
        item = entry['item']
        label = item.get('path') or item.get('branch') or item.get('name') or item.get('id') or item.get('pid')
        detail = entry.get('reason') or entry.get('result', '')
        lines.append(f"- {item['kind']} {str(label).replace(chr(96), '')} ({entry['id']}) — {entry['state']} {detail}")
        if entry.get('recovery'):
            lines.append('  - Recovery location ' + entry['recovery'])
        if 'tip' in item:
            lines.append('  - Original tip ' + item['tip'])
        if item['kind'] == 'worktree-branch' and entry.get('plan'):
            lines.append('  - Original Git administration directory ' + entry['plan'][0])
    path = log / name
    require(not path.is_symlink(), 'unsafe log file')
    with tempfile.NamedTemporaryFile(dir=log, delete=False, mode='w') as f:
        f.write('\n'.join(lines) + '\n')
    os.replace(f.name, path)
    summary = clean_path(log / 'SUMMARY.md')
    if name not in summary.read_text():
        with summary.open('a') as f:
            f.write(f'\n- [Resource history on {MACHINE}]({name})\n')


def failure(error):
    if isinstance(error, Refused):
        return str(error)
    if isinstance(error, FileNotFoundError) and error.filename in ('git', 'lsof', 'docker', 'kubectl', 'ps'):
        return 'missing executable ' + error.filename
    return 'incomplete check (' + type(error).__name__ + ')'


def process(task, event, data, save):
    global review
    cwd = primary(task)
    order = {'configmap': 0, 'network': 2, 'job': 2, 'worktree-branch': 3}
    for entry in sorted(data['items'], key=lambda e: order.get(e['item']['kind'], 1)):
        if entry['state'] not in {'registered', 'planned', 'applying', 'waiting'}:
            continue
        if not released(task, event):
            return False
        review = task, event, entry, save
        try:
            if entry['state'] != 'applying':
                require(entry['registered'] <= event['now'], 'newer registration')
                prepared(task, cwd, entry)
                if entry['state'] != 'planned':
                    entry['plan'] = check(task, cwd, entry)
                    entry['state'] = 'planned'
                    save()
                entry['state'] = 'applying'
                entry.pop('reason', None)
                save()
                entry['result'] = check(task, cwd, entry, entry['plan'])
            elif entry['item']['kind'] in {'port-forward', 'tunnel'} and 'result' not in entry:
                raise Refused('interrupted process shutdown, no replay')
            verify(entry)
            entry['state'] = 'verified'
        except Exception as error:
            reason = failure(error)
            busy = reason in {'open files or incomplete open-file inspection', 'tunnel has clients or usage unknown', 'session still bound to checkout', 'parked checkout'}
            if busy and entry['state'] in {'registered', 'waiting'} and entry.get('waits', 0) < 3:
                entry['waits'] = entry.get('waits', 0) + 1
                entry['state'] = 'waiting'
            else:
                entry['state'] = 'unverified' if entry['state'] == 'applying' else 'retained'
            entry['reason'] = reason
        finally:
            review = None
        save()
    if data['items']:
        write_log(task, data)
    return not any(e['state'] == 'waiting' for e in data['items'])


def finish(name):
    task = clean_path(TASKS / match(IDENTIFIER, name))
    with locked(task) as (data, save):
        path = ticket(task)
        event = json_file(path)
        require(event['task'] == name and event['machine'] == MACHINE and type(event['now']) is int, 'invalid completion')
        if process(task, event, data, save) and json_file(path) == event:
            path.unlink()


if __name__ == '__main__':
    request = json.load(sys.stdin)
    if set(request) == {'finished'}:
        finish(request['finished'])
    elif set(request) == {'session', 'args'}:
        try:
            print(json.dumps(dict(value=register(request['session'], request['args']))))
        except Exception as error:
            print(json.dumps(dict(error=failure(error))))
    else:
        sys.exit(1)
