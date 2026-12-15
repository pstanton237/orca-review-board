// Background worker for local.review-board:
// - Persists review states in orca.storage (`storage:own`)
// - Reconciles live Orca sessions on agent/workspace events and light background polling
// - Updates the Orca status bar badge and optionally sends desktop notifications
// - Answers panel RPC requests for complete, reopen, open workspace, reply detail, and quick reply
import type { OrcaWorkerApi } from 'orca/worker'
import type {
  ActionResult,
  BoardSettingsView,
  BoardSnapshot,
  LiveSession,
  WorkspaceScopeSetting
} from './protocol'
import { createOrcaCliAdapter, type OrcaCliAdapter } from './orcaCli'
import { applyTurnSignal, readTurnSignal } from './turnSignal'
import {
  buildCards,
  isWorkspaceHidden,
  markCardDone,
  markCardWorking,
  normalizeStore,
  parseHiddenWorkspaces,
  reconcileSessions,
  reopenCardToReview,
  type PersistedReviewStore
} from './state'

const STORE_KEY = 'review-store-v1'
const POLL_INTERVAL_MS = 15_000
const DEBOUNCE_MS = 400

let injectedAdapter: OrcaCliAdapter | null = null
let turnSignalReader: typeof readTurnSignal = readTurnSignal
let activeStop: (() => void) | null = null

/** Test/check hook: inject a mock Orca CLI adapter so tests and `plugin check` never spawn real CLI processes. */
export function __setCliAdapterForTests(adapter: OrcaCliAdapter | null): void {
  injectedAdapter = adapter
}

/** Test hook: replace the Pi turn-signal reader so tests never read the real home directory. */
export function __setTurnSignalReaderForTests(reader: typeof readTurnSignal | null): void {
  turnSignalReader = reader ?? readTurnSignal
}

export default function activate(orca: OrcaWorkerApi): void {
  // Defensive cleanup in case Orca re-activates without calling deactivate().
  activeStop?.()
  activeStop = null

  const cli = injectedAdapter ?? createOrcaCliAdapter()
  const isTestAdapter = injectedAdapter !== null

  let liveSessions: LiveSession[] = []
  let focusedWorkspace: string | null = null
  let lastError: string | null = null
  let refreshedAt = 0
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let refreshInFlight = false
  let refreshPending = false
  let disposed = false

  // Serialize all read-modify-write mutations to storage.
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn)
    queue = run.catch(() => undefined)
    return run
  }

  async function readSettings(): Promise<BoardSettingsView & { seedExistingDoneOnFirstRun: boolean }> {
    try {
      const all = await orca.settings.get()
      const scope: WorkspaceScopeSetting = all.workspaceScope === 'focused' ? 'focused' : 'all'
      return {
        workspaceScope: scope,
        showCompleted: all.showCompleted === true,
        showLastReply: all.showLastReply !== false,
        notifyOnReviewReady: all.notifyOnReviewReady === true,
        seedExistingDoneOnFirstRun: all.seedExistingDoneOnFirstRun !== false,
        hiddenWorkspaces: parseHiddenWorkspaces(all.hiddenWorkspaces)
      }
    } catch {
      return {
        workspaceScope: 'all',
        showCompleted: false,
        showLastReply: true,
        notifyOnReviewReady: false,
        seedExistingDoneOnFirstRun: true,
        hiddenWorkspaces: []
      }
    }
  }

  async function loadStore(): Promise<PersistedReviewStore> {
    return normalizeStore(await orca.storage.get(STORE_KEY))
  }

  async function readFocusedWorkspace(): Promise<string | null> {
    try {
      const ctx = await orca.host.call('workspace.readContext')
      return ctx?.displayName || null
    } catch {
      return null
    }
  }

  async function updateStatusBar(counts: { review: number; working: number }): Promise<void> {
    try {
      if (counts.review > 0) {
        const suffix = counts.working > 0 ? ` / In progress ${counts.working}` : ''
        await orca.host.call('statusBar.update', {
          id: 'review-badge',
          text: `Review ${counts.review}${suffix}`,
          icon: 'bell',
          tone: 'warning',
          tooltip: `${counts.review} conversations need your review. Click to open the Review Board`,
          visible: true
        })
      } else if (counts.working > 0) {
        await orca.host.call('statusBar.update', {
          id: 'review-badge',
          text: `In progress ${counts.working}`,
          icon: 'activity',
          tone: 'accent',
          tooltip: `${counts.working} conversations running. Click to open the Review Board`,
          visible: true
        })
      } else {
        await orca.host.call('statusBar.update', {
          id: 'review-badge',
          text: 'Review Board',
          icon: 'check',
          tone: 'success',
          tooltip: 'Nothing to review. Click to open the Review Board',
          visible: true
        })
      }
    } catch {
      // Ignore status bar update errors in headless or test environments.
    }
  }

  async function buildSnapshot(store: PersistedReviewStore): Promise<BoardSnapshot> {
    const fullSettings = await readSettings()
    const { cards, workspaces, counts } = buildCards(store, liveSessions, fullSettings.hiddenWorkspaces)
    return {
      cards,
      workspaces,
      focusedWorkspace,
      settings: {
        workspaceScope: fullSettings.workspaceScope,
        showCompleted: fullSettings.showCompleted,
        showLastReply: fullSettings.showLastReply,
        notifyOnReviewReady: fullSettings.notifyOnReviewReady,
        hiddenWorkspaces: fullSettings.hiddenWorkspaces
      },
      counts,
      refreshedAt,
      error: lastError
    }
  }

  async function publish(store: PersistedReviewStore): Promise<BoardSnapshot> {
    const snapshot = await buildSnapshot(store)
    await updateStatusBar(snapshot.counts)
    orca.panels.post('board.changed', snapshot)
    return snapshot
  }

  async function refreshInternal(push = true): Promise<BoardSnapshot> {
    const fullSettings = await readSettings()
    focusedWorkspace = await readFocusedWorkspace()
    let fetchFailed = false
    try {
      liveSessions = (await cli.listSessions()).map((s) => applyTurnSignal(s, turnSignalReader(s.paneKey)))
      lastError = null
    } catch (err) {
      fetchFailed = true
      lastError = (err as Error).message || 'Failed to read Orca session list'
      orca.log(`listSessions failed: ${lastError}`)
    }

    const prevStore = await loadStore()
    if (fetchFailed) {
      // Do not reconcile, mutate storage, or bump refreshedAt when CLI listing fails.
      const snapshot = await buildSnapshot(prevStore)
      if (push) orca.panels.post('board.changed', snapshot)
      return snapshot
    }

    const now = Date.now()
    const { store: nextStore, newlyInReview } = reconcileSessions(prevStore, liveSessions, {
      now,
      seedExistingDoneOnFirstRun: fullSettings.seedExistingDoneOnFirstRun
    })
    refreshedAt = now
    await orca.storage.set(STORE_KEY, nextStore as unknown as Record<string, never>)

    if (fullSettings.notifyOnReviewReady && newlyInReview.length > 0) {
      const visibleNew = newlyInReview.filter((s) => !isWorkspaceHidden(s.workspace, fullSettings.hiddenWorkspaces))
      if (visibleNew.length === 1) {
        const one = visibleNew[0]
        void orca.host
          .call('notifications.show', {
            title: `Needs your review: ${one.title}`,
            body: `Workspace "${one.workspace}" replied and is waiting for you.`
          })
          .catch(() => undefined)
      } else if (visibleNew.length > 1) {
        void orca.host
          .call('notifications.show', {
            title: `${visibleNew.length} new replies need your review`,
            body: visibleNew
              .slice(0, 3)
              .map((s) => s.title)
              .join(', ')
          })
          .catch(() => undefined)
      }
    }

    const snapshot = await buildSnapshot(nextStore)
    await updateStatusBar(snapshot.counts)
    if (push) orca.panels.post('board.changed', snapshot)
    return snapshot
  }

  // A rejected promise nobody awaits makes Orca's plugin host kill the worker,
  // so background work logs its failure instead of letting it escape.
  function logBackgroundFailure(what: string): (err: unknown) => void {
    return (err) => orca.log(`${what} failed: ${(err as Error)?.message ?? String(err)}`)
  }

  function enqueueCoalescedRefresh(): void {
    if (disposed) return
    if (refreshInFlight) {
      refreshPending = true
      return
    }
    refreshInFlight = true
    void serial(() => refreshInternal(true))
      .catch(logBackgroundFailure('refresh'))
      .finally(() => {
        refreshInFlight = false
        if (refreshPending && !disposed) {
          refreshPending = false
          enqueueCoalescedRefresh()
        }
      })
  }

  function scheduleRefresh(): void {
    if (disposed) return
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      enqueueCoalescedRefresh()
    }, DEBOUNCE_MS)
  }

  orca.panels.handle('board.get', (input) =>
    serial(async () => {
      if (input?.refresh || refreshedAt === 0) {
        return refreshInternal(false)
      }
      focusedWorkspace = await readFocusedWorkspace()
      const store = await loadStore()
      const snapshot = await buildSnapshot(store)
      await updateStatusBar(snapshot.counts)
      return snapshot
    })
  )

  orca.panels.handle('card.complete', ({ id }): Promise<ActionResult> =>
    serial(async () => {
      if (refreshedAt === 0) await refreshInternal(false)
      const session = liveSessions.find((s) => s.id === id)
      if (!session) return { ok: false, message: 'This conversation is closed or no longer exists' }
      if (session.rawState === 'blocked' || session.rawState === 'waiting') {
        return { ok: false, message: 'This conversation is waiting for your decision. Click "Go to chat" to reply or approve first' }
      }
      const nextStore = markCardDone(await loadStore(), session, Date.now())
      await orca.storage.set(STORE_KEY, nextStore as unknown as Record<string, never>)
      const snapshot = await publish(nextStore)
      return { ok: true, message: 'Marked done', snapshot }
    })
  )

  orca.panels.handle('card.reopen', ({ id }): Promise<ActionResult> =>
    serial(async () => {
      if (refreshedAt === 0) await refreshInternal(false)
      const session = liveSessions.find((s) => s.id === id)
      if (!session) return { ok: false, message: 'This conversation is closed or no longer exists' }
      const nextStore = reopenCardToReview(await loadStore(), session, Date.now())
      await orca.storage.set(STORE_KEY, nextStore as unknown as Record<string, never>)
      const snapshot = await publish(nextStore)
      return { ok: true, message: 'Moved back to Needs review', snapshot }
    })
  )

  // Keep `card.open` outside `serial()` so slow UI tab focus never blocks complete/reply/refresh actions.
  orca.panels.handle('card.open', async ({ id }): Promise<ActionResult> => {
    if (refreshedAt === 0) await serial(() => refreshInternal(false))
    const session = liveSessions.find((s) => s.id === id)
    if (!session) return { ok: false, message: 'This conversation is closed or no longer exists' }
    // Never auto-complete on open: card stays in Review until user replies or confirms done.
    if (session.botName) {
      const botFocused = await cli.focusBotChat(session.botName, session.id)
      if (botFocused.ok) {
        return { ok: true }
      }
      orca.log(`focusBotChat fallback (${session.botName}/${session.id}): ${botFocused.error || 'failed'}`)
    }
    if (session.kind === 'terminal') {
      const focused = await cli.focusSession(session)
      if (focused.ok) return focused
    }
    let openedWorkspace = false
    try {
      const listed = await orca.host.call('workspace.list')
      const target =
        listed.workspaces.find((w) => w.id === session.worktreeId || w.id === `folder:${session.worktreeId}`) ??
        listed.workspaces.find(
          (w) => w.name === session.workspace && Boolean(session.repo) && w.project === session.repo
        ) ??
        listed.workspaces.find((w) => w.name === session.workspace)
      if (target) {
        await orca.host.call('workspace.open', { workspaceId: target.id })
        openedWorkspace = true
      }
    } catch (err) {
      orca.log(`workspace.open failed: ${(err as Error).message}`)
    }

    if (session.kind === 'chat') {
      const candidateTitles = [session.title, session.activityTitle].filter(
        (t, i, arr): t is string => Boolean(t && t.trim()) && arr.indexOf(t) === i
      )
      for (let i = 0; i < candidateTitles.length; i += 1) {
        const candidate = candidateTitles[i]
        // Give Orca's renderer a brief settle delay after switching workspaces so the new tab bar mounts before snapshot.
        const tabFocus = await cli.focusNativeChatTab(
          candidate,
          openedWorkspace && i === 0 ? { initialDelayMs: 180 } : undefined
        )
        if (tabFocus.ok) {
          return { ok: true }
        }
        orca.log(`focusNativeChatTab fallback (${candidate}): ${tabFocus.error || 'not found'}`)
      }
    }

    if (openedWorkspace) {
      return {
        ok: true,
        message: `Switched to workspace "${session.workspace}". Click "${session.title}" to continue`
      }
    }
    return cli.focusSession(session)
  })

  orca.panels.handle('card.reply', ({ id, text }): Promise<ActionResult> =>
    serial(async () => {
      if (refreshedAt === 0) await refreshInternal(false)
      const original = liveSessions.find((s) => s.id === id)
      if (!original) return { ok: false, message: 'This conversation is closed or no longer exists' }
      const sent = await cli.sendReply(original, text)
      if (!sent.ok) return sent
      const now = Date.now()
      // Pass ORIGINAL session to markCardWorking so pre-reply updatedAt and replyHash are preserved.
      const nextStore = markCardWorking(await loadStore(), original, now)
      liveSessions = liveSessions.map((s) =>
        s.id === id
          ? {
              ...s,
              rawState: 'working',
              updatedAt: now,
              stateStartedAt: now,
              prompt: text.trim(),
              promptMailType: undefined,
              isAgentLaunchedDelegation: undefined,
              delegatedLaunchTargetSessionId: undefined,
              delegatedReviewerName: undefined
            }
          : s
      )
      await orca.storage.set(STORE_KEY, nextStore as unknown as Record<string, never>)
      const snapshot = await publish(nextStore)
      return { ok: true, message: sent.message, snapshot }
    })
  )

  orca.panels.handle('card.detail', async ({ id }) => {
    return cli.readLatestReply(id)
  })

  orca.commands.register('refresh', async () => {
    const snap = await serial(() => refreshInternal(true))
    return `Review ${snap.counts.review}, in progress ${snap.counts.working}`
  })

  const subAgent = orca.events.on('agent.status.changed', () => {
    scheduleRefresh()
  })

  const subWs = orca.events.on('workspace.changed', (ev) => {
    focusedWorkspace = ev.context?.displayName || null
    // Publish immediately so "Follow current workspace" updates without waiting for CLI refresh.
    if (refreshedAt > 0) {
      void serial(async () => publish(await loadStore())).catch(logBackgroundFailure('publish'))
    }
    scheduleRefresh()
  })

  const subSettings = orca.settings.onDidChange(() => {
    void serial(async () => publish(await loadStore())).catch(logBackgroundFailure('publish'))
  })

  if (!isTestAdapter) {
    enqueueCoalescedRefresh()
    pollTimer = setInterval(() => {
      enqueueCoalescedRefresh()
    }, POLL_INTERVAL_MS)
  }

  activeStop = () => {
    disposed = true
    if (debounceTimer) clearTimeout(debounceTimer)
    if (pollTimer) clearInterval(pollTimer)
    subAgent.dispose()
    subWs.dispose()
    subSettings.dispose()
  }
}

export function deactivate(): void {
  activeStop?.()
  activeStop = null
}
