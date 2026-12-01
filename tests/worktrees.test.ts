// Worktrees against real git repositories in a temp directory.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseWorktrees, samePath } from '../src/main/git/parsers'
import { Repository, resolveRepoRoot } from '../src/main/git/repository'
import { runGit } from '../src/main/git/runner'
import { RepoWatcher } from '../src/main/watcher'

describe('parseWorktrees', () => {
  it('reads branches, detached and bare entries, locks and missing folders', () => {
    const out = [
      'worktree /src/app',
      'HEAD 1111111111111111111111111111111111111111',
      'branch refs/heads/main',
      '',
      'worktree /src/app-worktrees/feature-x',
      'HEAD 2222222222222222222222222222222222222222',
      'branch refs/heads/feature/x',
      'locked',
      '',
      'worktree /src/app-worktrees/old',
      'HEAD 3333333333333333333333333333333333333333',
      'detached',
      'locked on a USB stick',
      'prunable gitdir file points to non-existent location',
      ''
    ].join('\n')
    expect(parseWorktrees(out, '/src/app-worktrees/feature-x/')).toEqual([
      { path: '/src/app', branch: 'main', head: '1'.repeat(40), main: true, current: false, bare: false, locked: null, prunable: false },
      { path: '/src/app-worktrees/feature-x', branch: 'feature/x', head: '2'.repeat(40), main: false, current: true, bare: false, locked: '', prunable: false },
      { path: '/src/app-worktrees/old', branch: null, head: '3'.repeat(40), main: false, current: false, bare: false, locked: 'on a USB stick', prunable: true }
    ])
    expect(parseWorktrees('worktree /src/app.git\nbare\n', '/x')[0]).toMatchObject({ bare: true, head: null, branch: null })
  })

  it('maps paths and compares them like the file system', () => {
    expect(parseWorktrees('worktree /home/ada/app\nHEAD abc\nbranch refs/heads/main\n', 'X:\\app', () => 'X:\\app')[0].current).toBe(true)
    expect(samePath('C:/Users/Ada/app', 'c:\\users\\ada\\app\\')).toBe(true)
    expect(samePath('/Users/Ada/app', '/users/ada/app')).toBe(false)
    expect(samePath('/', '/')).toBe(true)
  })
})

describe('worktrees', () => {
  let base: string
  let main: string
  let repo: Repository
  const git = (cwd: string, ...args: string[]) => runGit(cwd, args)

  beforeEach(async () => {
    // Not resolved on purpose: on macOS the temp folder is behind a symlink (/var → /private/var).
    base = mkdtempSync(join(tmpdir(), 'gitlane-wt-'))
    main = join(base, 'app')
    await runGit(base, ['init', '-q', '-b', 'main', 'app'])
    await git(main, 'config', 'user.name', 'Test')
    await git(main, 'config', 'user.email', 'test@example.com')
    await git(main, 'config', 'commit.gpgsign', 'false')
    writeFileSync(join(main, 'a.txt'), 'one\n')
    await git(main, 'add', '-A')
    await git(main, 'commit', '-q', '-m', 'first')
    await git(main, 'branch', 'dev')
    repo = new Repository(await resolveRepoRoot(main))
  })

  afterEach(() => rmSync(base, { recursive: true, force: true }))

  const open = async (path: string) => new Repository(await resolveRepoRoot(path))

  it('creates worktrees for new and existing branches and for commits, and knows which one is open', async () => {
    const wtNew = join(base, 'app-worktrees', 'feature-x')
    expect(await repo.addWorktree(wtNew, { kind: 'new', branch: 'feature/x', startPoint: 'main' })).toBe(wtNew)
    await repo.addWorktree(join(base, 'app-worktrees', 'dev'), { kind: 'branch', branch: 'dev' })
    await repo.addWorktree(join(base, 'app-worktrees', 'detached'), { kind: 'detach', rev: 'main' })

    // The main worktree comes first; git lists the others by name.
    const list = (await repo.snapshot(10)).worktrees
    expect(list.map((w) => [w.path.split(/[\\/]/).pop(), w.branch, w.main, w.current])).toEqual([
      ['app', 'main', true, true],
      ['detached', null, false, false],
      ['dev', 'dev', false, false],
      ['feature-x', 'feature/x', false, false]
    ])

    // Opened the way the app opens it (through the path you typed), the linked worktree is the current one.
    const linked = await open(wtNew)
    const seen = (await linked.snapshot(10)).worktrees
    expect(seen.filter((w) => w.current).map((w) => w.branch)).toEqual(['feature/x'])
    expect((await linked.status()).branch).toBe('feature/x')

    // A branch can only be checked out once.
    await expect(repo.addWorktree(join(base, 'again'), { kind: 'branch', branch: 'dev' })).rejects.toThrow(/dev/)
  })

  it('tracks a remote branch in a new worktree', async () => {
    await git(main, 'remote', 'add', 'origin', 'https://example.invalid/app.git')
    await git(main, 'update-ref', 'refs/remotes/origin/review', 'HEAD')
    const path = join(base, 'review')
    await repo.addWorktree(path, { kind: 'new', branch: 'review', startPoint: 'origin/review', track: true })
    expect((await git(main, 'rev-parse', '--abbrev-ref', 'review@{upstream}')).trim()).toBe('origin/review')
  })

  it('locks, removes (forcing when there are changes) and prunes worktrees', async () => {
    const clean = join(base, 'clean')
    const dirty = join(base, 'dirty')
    const gone = join(base, 'gone')
    await repo.addWorktree(clean, { kind: 'detach', rev: 'main' })
    await repo.addWorktree(dirty, { kind: 'branch', branch: 'dev' })
    await repo.addWorktree(gone, { kind: 'detach', rev: 'main' })
    const byName = async (name: string) => (await repo.snapshot(10)).worktrees.find((w) => w.path.endsWith(name))!

    await repo.lockWorktree(clean, true)
    expect((await byName('clean')).locked).toBe('')
    await expect(repo.removeWorktree(clean, false)).rejects.toThrow(/locked/)
    await repo.lockWorktree(clean, false)
    await repo.removeWorktree(clean, false)
    expect(existsSync(clean)).toBe(false)

    writeFileSync(join(dirty, 'new.txt'), 'untracked\n')
    await expect(repo.removeWorktree(dirty, false)).rejects.toThrow(/modified or untracked|--force/)
    await repo.removeWorktree(dirty, true)
    expect(existsSync(dirty)).toBe(false)

    rmSync(gone, { recursive: true, force: true })
    expect((await byName('gone')).prunable).toBe(true)
    await repo.pruneWorktrees()
    expect((await repo.snapshot(10)).worktrees.map((w) => w.main)).toEqual([true])
  })

  it('notices commits made in another worktree while a linked one is open', async () => {
    const path = join(base, 'linked')
    await repo.addWorktree(path, { kind: 'branch', branch: 'dev' })
    const root = await resolveRepoRoot(path)
    const gitDir = (await runGit(root, ['rev-parse', '--absolute-git-dir'])).trim()
    const commonDir = (await runGit(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim()
    expect(gitDir).not.toBe(commonDir)

    let changed = 0
    const watcher = new RepoWatcher(root, gitDir, (kind) => kind === 'all' && changed++, commonDir)
    watcher.start()
    try {
      await new Promise((r) => setTimeout(r, 300))
      // A new branch in the main worktree only touches the shared refs.
      await git(main, 'branch', 'from-main')
      const deadline = Date.now() + 5000
      while (!changed && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100))
      expect(changed).toBeGreaterThan(0)
    } finally {
      watcher.dispose()
    }
  })
})
