// Worktrees: extra folders with their own checkout of the repository, so two branches can be open at once.
import type { Ref, Worktree, WorktreeTarget } from '../../shared/types'
import { app } from './api'
import { ask, confirm, loadRecent, openPr, openRepo, run, toast, useStore } from './store'
import { errorMessage, repoName, shortSha } from './util'

const state = () => useStore.getState()
const worktrees = () => state().snap?.worktrees ?? []

export const worktreeName = (w: Worktree) => repoName(w.path)

/** The worktree other than the open one where `branch` is checked out. */
export const worktreeWith = (branch: string) => worktrees().find((w) => w.branch === branch && !w.current && !w.prunable)

export const canOpenWorktree = (w: Worktree) => !w.current && !w.bare && !w.prunable

/** How the default folder reads in a hint: "shop-worktrees/<branch>". */
const defaultHint = () => {
  const parts = defaultWorktreePath('BRANCH').split(/[\\/]/)
  return `Leave empty for ${parts.slice(-2).join('/').replace('BRANCH', '<branch>')}, next to the repository`
}

/** Where a new worktree goes by default: next to the repository, in "<repo>-worktrees/<branch>". */
export function defaultWorktreePath(branch: string): string {
  const main = worktrees()[0]?.path ?? state().repoPath ?? ''
  const sep = main.includes('\\') && !main.includes('/') ? '\\' : '/'
  const trimmed = main.replace(/[\\/]+$/, '')
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  const parent = trimmed.slice(0, cut)
  const name = trimmed.slice(cut + 1).replace(/\.git$/, '')
  const slug = branch.replace(/[^\w.-]+/g, '-').replace(/^[-.]+|-+$/g, '') || 'worktree'
  return `${parent}${sep}${name}-worktrees${sep}${slug}`
}

export async function openWorktree(w: Worktree | string, note?: string) {
  const path = typeof w === 'string' ? w : w.path
  await openRepo(path)
  if (note && state().repoPath) toast('info', note)
}

/** Open the worktree where `branch` is checked out, if it isn't this one. Returns whether it did. */
export async function openWorktreeOf(branch: string): Promise<boolean> {
  const w = worktreeWith(branch)
  if (!w) return false
  await openWorktree(w, `${branch} is checked out in the worktree “${worktreeName(w)}”, so Gitlane switched to it.`)
  return true
}

/** Ask for the folder (and whether to open it), create the worktree, then open it. */
async function create(title: string, message: string, branch: string, target: WorktreeTarget) {
  const res = await ask({
    title,
    message,
    fields: [{ key: 'path', label: 'Folder', initial: defaultWorktreePath(branch) }],
    checkbox: { label: 'Open it now', initial: true },
    confirmLabel: 'Create worktree'
  })
  const path = res?.values.path.trim()
  if (!res || !path) return
  await finish(path, target, res.checked)
}

async function finish(path: string, target: WorktreeTarget, open: boolean) {
  const label = target.kind === 'detach' ? shortSha(target.rev) : target.branch
  const ok = await run(`Creating worktree for ${label}`, (api) => api.addWorktree(path, target), {
    success: open ? undefined : `Created the worktree “${repoName(path)}”`
  })
  if (ok && open) await openWorktree(path)
}

/** The "New worktree" dialog: a new or existing branch, its starting point and the folder. */
export async function newWorktreeDialog(startPoint?: string) {
  const snap = state().snap
  if (!snap) return
  const current = snap.status.branch ?? 'HEAD'
  const starts = [
    current,
    ...snap.refs.filter((r) => r.type === 'head' && r.short !== current).map((r) => r.short),
    ...snap.refs.filter((r) => r.type === 'remote' && !r.short.endsWith('/HEAD')).map((r) => r.short)
  ]
  const initialStart = startPoint && starts.includes(startPoint) ? startPoint : current
  const res = await ask({
    title: 'New worktree',
    message: 'A worktree is another folder with its own checkout of this repository, so you can work on two branches at once.',
    fields: [
      { key: 'branch', label: 'Branch (new, or an existing one)', placeholder: 'feature/my-change' },
      { key: 'start', label: 'New branch starts from', options: starts, initial: initialStart },
      { key: 'path', label: 'Folder', placeholder: defaultHint() }
    ],
    checkbox: { label: 'Open it now', initial: true },
    confirmLabel: 'Create worktree'
  })
  if (!res) return
  const branch = res.values.branch.trim().replace(/\s+/g, '-')
  if (!branch) {
    toast('error', 'Name the branch for the new worktree.')
    return
  }
  const path = res.values.path.trim() || defaultWorktreePath(branch)
  const existing = snap.refs.find((r) => r.type === 'head' && r.short === branch)
  if (existing) {
    if (existing.current || worktreeWith(branch)) {
      if (!(await openWorktreeOf(branch))) toast('info', `${branch} is the branch open here. A branch can only be checked out in one worktree.`)
      return
    }
    await finish(path, { kind: 'branch', branch }, res.checked)
  } else {
    await finish(path, { kind: 'new', branch, startPoint: res.values.start }, res.checked)
  }
}

/** "Check out in a new worktree…" for a local or remote branch. */
export async function checkoutInWorktree(ref: Ref) {
  const local = ref.type === 'remote' ? ref.short.slice((ref.remote?.length ?? 0) + 1) : ref.short
  if (await openWorktreeOf(local)) return
  const hasLocal = state().snap?.refs.some((r) => r.type === 'head' && r.short === local)
  if (hasLocal || ref.type === 'head') {
    await create(`Check out ${local} in a new worktree`, `The worktree gets its own folder with ${local} checked out.`, local, { kind: 'branch', branch: local })
  } else {
    await create(`Check out ${ref.short} in a new worktree`, `Creates the local branch ${local}, tracking ${ref.short}, in its own folder.`, local, {
      kind: 'new',
      branch: local,
      startPoint: ref.short,
      track: true
    })
  }
}

/** "Create worktree here…" for a commit or tag: a new branch there, or none (detached). */
export async function worktreeAt(rev: string, description: string) {
  const res = await ask({
    title: 'Create worktree',
    message: `A new folder with ${description} checked out.`,
    fields: [
      { key: 'branch', label: 'New branch (leave empty to check out the commit without one)', placeholder: 'feature/my-change' },
      { key: 'path', label: 'Folder', placeholder: defaultHint() }
    ],
    checkbox: { label: 'Open it now', initial: true },
    confirmLabel: 'Create worktree'
  })
  if (!res) return
  const branch = res.values.branch.trim().replace(/\s+/g, '-')
  const path = res.values.path.trim() || defaultWorktreePath(branch || description)
  await finish(path, branch ? { kind: 'new', branch, startPoint: rev } : { kind: 'detach', rev }, res.checked)
}

export async function removeWorktree(w: Worktree) {
  if (w.main) return
  const name = worktreeName(w)
  const ok = await confirm({
    title: `Remove the worktree “${name}”?`,
    message: `Its folder (${w.path}) is deleted.${w.branch ? ` The branch ${w.branch} and its commits stay in the repository.` : ''}`,
    confirmLabel: 'Remove',
    danger: true
  })
  if (!ok) return
  if (w.current) {
    // Step out of it first: open the main worktree.
    const main = worktrees().find((x) => x.main && !x.bare) ?? worktrees().find((x) => !x.current && canOpenWorktree(x))
    if (!main) {
      toast('error', 'Open another worktree before removing this one.')
      return
    }
    await openRepo(main.path)
    if (state().repoPath === w.path) return
  }
  const removed = await run(`Removing ${name}`, (api) => api.removeWorktree(w.path, false), {
    onError: async (message) => {
      if (!/modified or untracked|--force/i.test(message)) return false
      const force = await confirm({
        title: `“${name}” has uncommitted changes`,
        message: 'Removing the worktree deletes them, and its untracked files. Remove it anyway?',
        confirmLabel: 'Remove anyway',
        danger: true
      })
      if (force && (await run(`Removing ${name}`, (api) => api.removeWorktree(w.path, true)))) await forget(w.path)
      return true
    }
  })
  if (removed) await forget(w.path)
}

async function forget(path: string) {
  try {
    await app.forgetRepo(path)
    await loadRecent()
  } catch (e) {
    toast('error', errorMessage(e))
  }
}

export async function lockWorktree(w: Worktree, locked: boolean) {
  await run(locked ? 'Locking worktree' : 'Unlocking worktree', (api) => api.lockWorktree(w.path, locked))
}

export async function pruneWorktrees() {
  await run('Pruning worktrees', (api) => api.pruneWorktrees(), { success: 'Forgot the worktrees whose folders are gone' })
}

/** Check a pull request out in its own worktree, to review or change it without leaving your branch. */
export async function checkoutPrInWorktree(pr: { number: number; headRef: string; headRepo: string | null }) {
  const remotes = Object.values(state().github?.info?.remotes ?? {})
  const known = !!pr.headRepo && remotes.some((r) => r.toLowerCase() === pr.headRepo!.toLowerCase())
  // Branches of a remote we know keep their name; branches from forks are checked out as pr/<number>.
  const branch = known ? pr.headRef : `pr/${pr.number}`
  if (state().snap?.status.branch === branch) {
    toast('info', `#${pr.number} (${branch}) is already checked out here.`)
    return
  }
  if (await openWorktreeOf(branch)) return
  const res = await ask({
    title: `Check out #${pr.number} in a new worktree`,
    message: `${branch} gets its own folder, so your current branch and changes stay as they are.`,
    fields: [{ key: 'path', label: 'Folder', initial: defaultWorktreePath(branch) }],
    checkbox: { label: 'Open it now', initial: true },
    confirmLabel: 'Check out'
  })
  const path = res?.values.path.trim()
  if (!res || !path) return
  const reopenPr = state().prView?.number === pr.number
  const out: { result?: { path: string; branch: string; existing: boolean } } = {}
  const ok = await run(`Checking out #${pr.number}`, async (api) => {
    out.result = await api.checkoutPullRequestInWorktree(pr.number, pr.headRef, pr.headRepo, path)
  })
  const result = out.result
  if (!ok || !result) return
  if (result.existing) await openWorktree(result.path, `${result.branch} was already checked out in “${repoName(result.path)}”, so Gitlane switched to it.`)
  else if (res.checked) await openWorktree(result.path)
  else {
    toast('success', `Checked out #${pr.number} in “${repoName(result.path)}”`)
    return
  }
  // Keep the pull request on screen in the worktree it now lives in.
  if (reopenPr && state().repoPath === result.path) openPr(pr.number, state().prView?.tab)
}
