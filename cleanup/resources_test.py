import importlib.machinery
import importlib.util
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch


loader = importlib.machinery.SourceFileLoader('cleanup', str(Path(__file__).with_name('resources.py')))
spec = importlib.util.spec_from_loader(loader.name, loader)
c = importlib.util.module_from_spec(spec)
loader.exec_module(c)


class TaskFixture(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        self.task = self.home / '.task/tasks/a'
        self.cwd = self.home / 'development/worktrees/r/a'
        self.cwd.mkdir(parents=True)
        self.art = self.task / 'artifacts'
        self.art.mkdir(parents=True)
        (self.task / 'scratch').mkdir()
        (self.task / 'round').mkdir()
        (self.task / 'round/worktree').write_text(str(self.cwd))
        self.trash = self.home / ('.Trash' if c.sys.platform == 'darwin' else '.local/share/Trash/files')
        self.trash.mkdir(parents=True, mode=0o700)
        self.patch('HOME', self.home)
        self.patch('TASKS', self.task.parent)
        self.patch('TREES', self.cwd.parent.parent)
        self.patch('GUEST', False)

    def patch(self, key, value):
        p = patch.object(c, key, value)
        self.addCleanup(p.stop)
        return p.start()

    def inventory(self, items):
        self.items = items

    def plan(self):
        for item in self.items:
            c.validate(item)
        self.plan_data = [c.HANDLERS[i['kind']](self.task, self.cwd, i, False) for i in self.items]

    def apply(self):
        for item, plan in zip(self.items, self.plan_data):
            c.HANDLERS[item['kind']](self.task, self.cwd, item, plan)


class Cleanup(TaskFixture):
    def test_exact_task_binding(self):
        self.assertEqual(self.task, c.task_at(self.cwd))
        (self.task.parent / 'other/round').mkdir(parents=True)
        (self.task.parent / 'other/round/worktree').write_text(str(self.cwd))
        with self.assertRaises(c.Refused):
            c.task_at(self.cwd)

    def test_recoverable_move_and_drift(self):
        self.patch('unused', lambda p: None)
        f = self.task / 'scratch/finished'
        f.write_text('old')
        self.inventory([{'kind': 'scratch', 'path': str(f)}])
        self.plan()
        self.assertTrue(f.exists())
        f.write_text('changed')
        with self.assertRaises(c.Refused):
            self.apply()
        self.assertTrue(f.exists())
        self.plan()
        self.apply()
        self.assertFalse(f.exists())
        self.assertEqual(next(self.trash.glob('*/finished')).read_text(), 'changed')

    def test_file_boundaries(self):
        p = self.task / 'scratch/f'
        target = self.art / 'evidence'
        target.touch()
        p.symlink_to(target)
        for path in (target, p, self.task / 'scratch'):
            with self.subTest(path=path), self.assertRaises(c.Refused):
                c.files(self.task, self.cwd, {'kind': 'scratch', 'path': str(path)}, False)
        p.unlink()
        os.link(target, p)
        with self.assertRaises(c.Refused):
            c.own_file(p)

    def test_inventory_cannot_choose_command(self):
        for i in ({'kind': 'shell', 'cmd': 'anything'}, {'kind': 'job', 'args': []}):
            self.inventory([i])
            with self.assertRaises(c.Refused):
                self.plan()

    def test_shared_tunnel(self):
        with self.assertRaises(c.Refused):
            c.tunnel(self.task, self.cwd, {'config': 'prod-shop-readonly'}, False)

    def test_container_requires_id_labels_and_no_mounts(self):
        ident = 'a' * 64
        token = c.identity(self.task)
        calls = []
        state = ['running', '0']
        def docker(args):
            calls.append(args)
            return SimpleNamespace(stdout=' '.join([ident, token, 'true', 'no', *state]))
        self.patch('invoke', docker)
        item = {'id': ident}
        eligible = c.docker_container(self.task, self.cwd, item, False)
        state[1] = '1'
        with self.assertRaises(c.Refused):
            c.docker_container(self.task, self.cwd, item, eligible)
        self.assertTrue(all('inspect' in args for args in calls))
        state[1] = '0'
        c.docker_container(self.task, self.cwd, item, eligible)
        self.assertEqual(calls[-2][-2:], ['stop', ident])
        self.assertEqual(calls[-1][-2:], ['rm', ident])

    def test_network_with_an_endpoint_is_retained(self):
        ident = 'b' * 64
        fields = [ident, c.identity(self.task), 'true', 'local', 'bridge', 'false', '1', 'private-net']
        self.patch('invoke', lambda args: SimpleNamespace(stdout=' '.join(fields)))
        with self.assertRaises(c.Refused):
            c.docker_network(self.task, self.cwd, {'id': ident}, False)
        fields[6] = '0'
        self.assertEqual(c.docker_network(self.task, self.cwd, {'id': ident}, False), fields)

    def test_job_preconditions_and_retention(self):
        owner = c.identity(self.task)
        uid = 'aabbccdd-1111-2222-3333-aabbccddeeff'
        name = 'pc-' + owner + '-job'
        item = dict(kind='job', context=sorted(c.CONTEXTS)[0], namespace='shop', name=name, uid=uid)
        terminal = ['standalone idle Complete']
        deletes = []
        def kubectl(args, **kw):
            if 'delete' in args:
                deletes.append((args, json.loads(kw['data'])))
                return SimpleNamespace(stdout=None)
            return SimpleNamespace(stdout=terminal[0] if '.status.active' in args[-1] else f'{uid} 55 {owner} true live')
        self.patch('invoke', kubectl)
        eligible = c.kubernetes(self.task, self.cwd, item, False)
        with self.assertRaises(c.Refused):
            c.kubernetes(self.task, self.cwd, {**item, 'context': 'other'}, eligible)
        terminal[0] = 'controlled idle Complete'
        with self.assertRaises(c.Refused):
            c.kubernetes(self.task, self.cwd, item, eligible)
        terminal[0] = 'standalone active Complete'
        with self.assertRaises(c.Refused):
            c.kubernetes(self.task, self.cwd, item, eligible)
        self.assertFalse(deletes)
        terminal[0] = 'standalone idle Complete'
        c.kubernetes(self.task, self.cwd, item, eligible)
        self.assertEqual(deletes[0][1]['preconditions'], {'uid': uid, 'resourceVersion': '55'})
        self.assertEqual(deletes[0][1]['propagationPolicy'], 'Orphan')
        self.assertIn('/apis/batch/v1/namespaces/shop/jobs/' + name, deletes[0][0])

    def test_configmap_requires_finished_owner_and_no_external_consumer(self):
        token = c.identity(self.task)
        uid = '77777777-1111-2222-3333-444444444444'
        job_uid = '22222222-1111-2222-3333-444444444444'
        prefix = 'pc-' + token + '-'
        item = dict(kind='configmap', context=sorted(c.CONTEXTS)[0], namespace='shop', name=prefix + 'script', uid=uid, job=prefix + 'job', job_uid=job_uid)
        owner = [f'true batch/v1 Job {item["job"]} {job_uid}']
        consumer = ['']
        def kubectl(args):
            if '.status.active' in args[-1]:
                out = 'standalone idle Complete'
            elif '.immutable' in args[-1]:
                out = owner[0]
            elif '.metadata.resourceVersion' in args[-1]:
                out = f'{job_uid if "job" in args else uid} 1 {token} true live'
            else:
                out = consumer[0]
            return SimpleNamespace(stdout=out)
        self.patch('invoke', kubectl)
        self.assertTrue(c.kubernetes(self.task, self.cwd, item, False))
        consumer[0] = item['name']
        with self.assertRaises(c.Refused):
            c.kubernetes(self.task, self.cwd, item, False)
        consumer[0], owner[0] = '', 'false'
        with self.assertRaises(c.Refused):
            c.kubernetes(self.task, self.cwd, item, False)

    def test_current_checkout_never_trashed(self):
        self.patch('inspect_tree', lambda *args: (self.cwd, self.home, self.art))
        self.patch('merged', lambda *args: None)
        with self.assertRaisesRegex(c.Refused, 'current checkout'):
            c.git_cleanup(self.task, self.cwd, {'kind': 'worktree', 'tree': str(self.cwd), 'tip': 'a' * 40}, False)


class SecondaryCheckout(TaskFixture):
    def setUp(self):
        super().setUp()
        self.repo = self.home / 'development/repos/org/r'
        self.repo.mkdir(parents=True)
        self.patch('REPOS', self.repo.parent.parent)
        self.git('init', '-b', 'develop')
        self.git('config', 'user.name', 'Cleanup')
        self.git('config', 'user.email', 'cleanup@example.org')
        self.git('commit', '--allow-empty', '-m', 'base')
        self.git('worktree', 'add', '-b', 'feat/primary', str(self.cwd))
        self.tree = self.cwd.parent / 'secondary'
        self.branch = 'feat/second'
        session = self.task.parent.parent / 'sessions/creator/record.json'
        session.parent.mkdir(parents=True)
        c.write_json(session, dict(id='creator', task='a', state='ended', run=dict(worktree=str(self.cwd))))
        c.checkout(self.task, 'creator', str(self.repo), 'secondary', self.branch, self.git('rev-parse', 'HEAD'))
        (self.tree / 'change').write_text('shipped')
        self.git('-C', str(self.tree), 'add', 'change')
        self.git('-C', str(self.tree), 'commit', '-m', 'change')
        self.git('merge', '--squash', self.branch)
        self.git('commit', '-m', 'squash')
        self.squash = self.git('rev-parse', 'HEAD')
        (self.repo / 'later').touch()
        self.git('add', 'later')
        self.git('commit', '-m', 'later')
        self.git('update-ref', 'refs/remotes/origin/develop', 'HEAD')
        self.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop')
        self.claim = c.log_claim(self.tree)
        self.claim.parent.mkdir()
        self.claim.write_text(self.task.name)
        (self.task.parent.parent / 'parked').mkdir()
        self.item = dict(kind='worktree-branch', tree=str(self.tree), branch=self.branch,
                         tip=self.git('rev-parse', self.branch), squash=self.squash)
        self.inventory([self.item])
        self.patch('unused', lambda p, directory: None)

    def git(self, *args):
        return subprocess.check_output(['git', *args], cwd=self.repo, text=True).strip()

    def test_pinned_squash_after_default_advances(self):
        self.plan()
        (self.tree / 'unsaved').touch()
        with self.assertRaisesRegex(c.Refused, 'untracked'):
            self.apply()
        (self.tree / 'unsaved').unlink()
        self.apply()
        self.assertFalse(self.tree.exists())
        self.assertFalse(self.git('branch', '--list', self.branch))
        self.assertTrue(next(self.trash.glob('*/registration.gitdir')).is_dir())
        self.assertEqual(next(self.trash.glob('*/secondary/change')).read_text(), 'shipped')

    def test_wrong_or_missing_squash(self):
        for squash in (None, self.git('rev-parse', 'HEAD'), self.item['tip'], 'HEAD'):
            item = dict(self.item)
            if squash is None:
                del item['squash']
            else:
                item['squash'] = squash
            self.inventory([item])
            with self.subTest(squash=squash), self.assertRaises(c.Refused):
                self.plan()

    def test_mismatched_or_stale_claim(self):
        self.claim.write_text('other')
        with self.assertRaisesRegex(c.Refused, 'different task'):
            self.plan()
        self.claim.write_text(self.task.name)
        c.receipt(self.task, self.tree).unlink()
        with self.assertRaisesRegex(c.Refused, 'missing checkout receipt'):
            self.plan()

    def test_another_primary_checkout(self):
        other = self.task.parent / 'other/round'
        other.mkdir(parents=True)
        (other / 'worktree').write_text(str(self.tree))
        with self.assertRaisesRegex(c.Refused, 'primary checkout'):
            self.plan()

    def test_branch_switch(self):
        self.git('-C', str(self.tree), 'switch', '--detach')
        self.git('-C', str(self.tree), 'switch', self.branch)
        with self.assertRaisesRegex(c.Refused, 'changed branches'):
            self.plan()



class Lifecycle(TaskFixture):
    def setUp(self):
        super().setUp()
        root = self.task.parent.parent
        self.record = root / 'sessions/live/record.json'
        self.record.parent.mkdir(parents=True)
        (root / 'parked').mkdir()
        (self.task / 'log').mkdir()
        (self.task / 'log/SUMMARY.md').write_text('# Log\n')
        self.patch('MACHINE', 'local')
        self.patch('unused', lambda p, directory=False: None)
        self.state('live')

    def state(self, state, started=1):
        c.write_json(self.record, dict(id='live', task='a', state=state, run=dict(worktree=str(self.cwd), startedAt=started)))

    def allocate(self, name):
        return Path(json.loads(c.register('live', ['scratch', name]))['resource']['path'])

    def queue(self):
        self.state('archived')
        p = c.ticket(self.task)
        p.parent.mkdir(exist_ok=True)
        c.write_json(p, dict(task='a', machine='local', now=2000000000000))

    def outcomes(self):
        return [r['state'] for r in c.json_file(c.storage(self.task) / 'local.json')['items']]

    def test_mixed_batch_and_recovery(self):
        first = self.allocate('first')
        second = self.allocate('second')
        second.write_text('done')
        first.rename(first.with_name('before'))
        first.write_text('replacement')
        self.queue()
        c.finish('a')
        self.assertEqual(self.outcomes(), ['retained', 'verified'])
        self.assertEqual(first.read_text(), 'replacement')
        self.assertFalse(second.exists())
        self.assertEqual(next(self.trash.glob('*/second')).read_text(), 'done')
        self.assertFalse(c.ticket(self.task).exists())

    def test_busy_and_changed_task(self):
        f = self.allocate('busy')
        self.queue()
        self.state('live')
        c.finish('a')
        self.assertEqual(self.outcomes(), ['registered'])
        self.state('archived', 2000000000001)
        c.finish('a')
        self.assertTrue(f.exists())
        self.state('archived')
        with patch.object(c, 'unused', side_effect=c.Refused('open files or incomplete open-file inspection')):
            c.finish('a')
        self.assertEqual(self.outcomes(), ['waiting'])
        self.assertTrue(f.exists())
        c.finish('a')
        self.assertEqual(self.outcomes(), ['verified'])

    def test_parked_and_preserved(self):
        f = self.allocate('keep')
        key = json.loads(c.register('live', ['list']))[0]['id']
        c.register('live', ['keep', key])
        self.queue()
        c.finish('a')
        self.assertEqual(self.outcomes(), ['kept'])
        self.assertTrue(f.exists())

    def test_interrupted_apply_is_not_replayed(self):
        a = self.allocate('a')
        b = self.allocate('b')
        self.queue()
        with patch.object(c, 'verify', side_effect=KeyboardInterrupt), self.assertRaises(KeyboardInterrupt):
            c.finish('a')
        self.assertFalse(a.exists())
        self.assertTrue(b.exists())
        self.assertEqual(self.outcomes(), ['applying', 'registered'])
        c.finish('a')
        self.assertEqual(self.outcomes(), ['verified', 'verified'])

    def cross_repository_checkout(self):
        repo = self.home / 'development/repos/org/other'
        repo.mkdir(parents=True)
        self.patch('REPOS', repo.parent.parent)
        def git(*args):
            return subprocess.check_output(['git', *args], cwd=repo, text=True).strip()
        git('init', '-b', 'main')
        git('config', 'user.name', 'Cleanup')
        git('config', 'user.email', 'cleanup@example.org')
        git('commit', '--allow-empty', '-m', 'base')
        base = git('rev-parse', 'HEAD')
        git('update-ref', 'refs/remotes/origin/main', base)
        git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
        created = json.loads(c.register('live', ['checkout', str(repo), 'extra', 'feat/extra', base]))
        tree = Path(created['resource']['tree'])
        c.register('live', ['pin', created['id'], base])
        self.queue()
        return tree

    def test_unsaved_cross_repository_checkout(self):
        tree = self.cross_repository_checkout()
        (tree / 'unsaved').touch()
        c.finish('a')
        self.assertEqual(self.outcomes(), ['retained'])
        self.assertTrue((tree / 'unsaved').exists())

    def test_clean_cross_repository_checkout(self):
        tree = self.cross_repository_checkout()
        c.finish('a')
        self.assertEqual(self.outcomes(), ['verified'])
        self.assertFalse(tree.exists())

    def test_parked_record_blocks_disposal(self):
        f = self.allocate('waiting')
        self.queue()
        c.write_json(self.task.parent.parent / 'parked/a.json', dict(task='a', cwd=str(self.cwd)))
        c.finish('a')
        self.assertTrue(f.exists())
        self.assertTrue(c.ticket(self.task).exists())

    def test_numeric_pad_uses_environment_record(self):
        self.patch('HOST', self.home)
        pad = self.home / 's/1234/scratchpad'
        transcript = self.home / '.claude/projects/name/session.jsonl'
        transcript.parent.mkdir(parents=True)
        record = self.task / 'conversations/claude/session.json'
        record.parent.mkdir(parents=True)
        c.write_json(record, dict(taskId='a', sessionId='session', transcripts=[str(transcript)]))
        event = dict(type='user', sessionId='session', attachment=dict(type='environment', snapshot=dict(scratchpadDirectory=str(pad))))
        transcript.write_text(json.dumps(event) + '\n')
        self.assertFalse(c.numeric_pad(self.task, pad))
        event['type'] = 'attachment'
        transcript.write_text(json.dumps(event) + '\n')
        self.assertTrue(c.numeric_pad(self.task, pad))
        self.assertFalse(c.numeric_pad(self.task, self.home / 's/4567/scratchpad'))

    def test_no_legacy_adoption(self):
        self.inventory([{'kind': 'scratch', 'path': str(self.art / 'evidence')}])
        with self.assertRaises(c.Refused):
            c.register('live', ['scratch', '../evidence'])
        with self.assertRaises(c.Refused):
            c.register('live', ['register', '{"kind":"shell"}'])


if __name__ == '__main__':
    unittest.main()
