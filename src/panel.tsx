// Orca right-sidebar Review Board panel (Chinese, high information scent).
// Primary view shows ONLY"Needs review" and "In progress".
// "Done" is hidden by default and only shown when enabled in plugin settings.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Collapsible,
  EmptyState,
  Heading,
  IconButton,
  Input,
  Markdown,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  Separator,
  set,
  Spinner,
  Stack,
  Text,
  update,
  type PanelContext
} from 'orca'
import type { BoardSnapshot, ReviewCard, WorkspaceScopeSetting } from './protocol'

const ALL_WORKSPACES = '__all__'
const FOCUSED_WORKSPACE = '__focused__'

const board = atom<BoardSnapshot | null>(null)
const loading = atom<boolean>(true)
const workspaceFilter = atom<string>('workspaceFilter', ALL_WORKSPACES, { persist: 'plugin' })
const lastSettingsScope = atom<WorkspaceScopeSetting | null>('lastSettingsScope', null, { persist: 'plugin' })
const notice = atom<{ tone: 'success' | 'warning' | 'danger' | 'neutral'; text: string } | null>(null)
const replyingId = atom<string | null>(null)
const replyDraft = atom<string>('')
const busyIds = atom<Record<string, boolean>>({})
const expandedId = atom<string | null>(null)
const expandedUpdatedAt = atom<number>(0)
const expandedText = atom<string>('')
const loadingDetail = atom<boolean>(false)

let detailSeq = 0

function setBusy(id: string, flag: boolean): void {
  update(busyIds, (prev) => {
    const next = { ...prev }
    if (flag) next[id] = true
    else delete next[id]
    return next
  })
}

function agentLabel(agent: string): string {
  const map: Record<string, string> = {
    antigravity: 'Antigravity',
    codex: 'Codex',
    claude: 'Claude',
    opencode: 'OpenCode',
    cursor: 'Cursor'
  }
  return map[agent.toLowerCase()] || agent
}

function syncScopeSetting(snap: BoardSnapshot): void {
  const nextScope = snap.settings.workspaceScope
  const prevScope = read(lastSettingsScope)
  if (prevScope === nextScope) return
  set(lastSettingsScope, nextScope)
  const current = read(workspaceFilter)
  if (current === ALL_WORKSPACES || current === FOCUSED_WORKSPACE) {
    set(workspaceFilter, nextScope === 'focused' ? FOCUSED_WORKSPACE : ALL_WORKSPACES)
  }
}

function reconcileTransientUi(snap: BoardSnapshot): void {
  const repId = read(replyingId)
  if (repId) {
    const card = snap.cards.find((c) => c.id === repId)
    // Only discard an unsent reply draft if the card is gone or explicitly completed (preserve draft during transient flickers).
    if (!card || card.bucket === 'done') {
      set(replyingId, null)
      set(replyDraft, '')
    }
  }
  const expId = read(expandedId)
  if (expId) {
    const card = snap.cards.find((c) => c.id === expId)
    if (!card || card.bucket !== 'review' || (card.updatedAt > 0 && card.updatedAt !== read(expandedUpdatedAt))) {
      set(expandedId, null)
      set(expandedUpdatedAt, 0)
      set(expandedText, '')
      set(loadingDetail, false)
    }
  }
}

function applySnapshot(snap: BoardSnapshot): void {
  set(board, snap)
  syncScopeSetting(snap)
  reconcileTransientUi(snap)
  set(loading, false)
}

async function fetchBoard(refresh: boolean): Promise<void> {
  if (!read(board)) set(loading, true)
  try {
    const snap = await plugin.request('board.get', { refresh })
    applySnapshot(snap)
    if (refresh) set(notice, null)
  } catch (err) {
    set(notice, { tone: 'danger', text: `Refresh failed: ${(err as Error).message}` })
    set(loading, false)
  }
}

async function handleComplete(id: string): Promise<void> {
  setBusy(id, true)
  try {
    const res = await plugin.request('card.complete', { id })
    if (res.snapshot) applySnapshot(res.snapshot)
    if (res.ok) {
      set(notice, null)
    } else {
      set(notice, { tone: 'danger', text: res.message || 'Mark done failed' })
    }
  } catch (err) {
    set(notice, { tone: 'danger', text: `Mark done failed: ${(err as Error).message}` })
  } finally {
    setBusy(id, false)
  }
}

async function handleReopen(id: string): Promise<void> {
  setBusy(id, true)
  try {
    const res = await plugin.request('card.reopen', { id })
    if (res.snapshot) applySnapshot(res.snapshot)
    if (res.ok) {
      set(notice, null)
    } else {
      set(notice, { tone: 'danger', text: res.message || 'Move back to review failed' })
    }
  } catch (err) {
    set(notice, { tone: 'danger', text: `Move back to review failed: ${(err as Error).message}` })
  } finally {
    setBusy(id, false)
  }
}

async function handleOpen(id: string): Promise<void> {
  setBusy(id, true)
  try {
    const res = await plugin.request('card.open', { id })
    if (res.message) {
      set(notice, { tone: res.ok ? 'neutral' : 'warning', text: res.message })
    } else if (res.ok) {
      set(notice, null)
    }
  } catch (err) {
    set(notice, { tone: 'danger', text: `Open workspace failed: ${(err as Error).message}` })
  } finally {
    setBusy(id, false)
  }
}

async function handleToggleDetail(card: ReviewCard): Promise<void> {
  if (read(expandedId) === card.id) {
    detailSeq += 1
    set(expandedId, null)
    set(expandedUpdatedAt, 0)
    set(expandedText, '')
    set(loadingDetail, false)
    return
  }
  const reqId = ++detailSeq
  set(expandedId, card.id)
  set(expandedUpdatedAt, card.updatedAt)
  set(expandedText, card.replyPreview)
  set(loadingDetail, true)
  try {
    const res = await plugin.request('card.detail', { id: card.id })
    if (detailSeq === reqId && read(expandedId) === card.id) {
      set(expandedText, res.ok ? res.text : res.error || card.replyPreview || 'Read failed')
    }
  } catch (err) {
    if (detailSeq === reqId && read(expandedId) === card.id) {
      set(expandedText, `Read failed: ${(err as Error).message}`)
    }
  } finally {
    if (detailSeq === reqId) {
      set(loadingDetail, false)
    }
  }
}

async function handleSendReply(id: string): Promise<void> {
  const text = read(replyDraft).trim()
  if (!text) return
  setBusy(id, true)
  try {
    const res = await plugin.request('card.reply', { id, text })
    if (res.snapshot) applySnapshot(res.snapshot)
    if (res.ok) {
      set(replyingId, null)
      set(replyDraft, '')
      set(notice, null)
    } else {
      set(notice, { tone: 'danger', text: res.message || 'Send reply failed' })
    }
  } catch (err) {
    set(notice, { tone: 'danger', text: `Send reply failed: ${(err as Error).message}` })
  } finally {
    setBusy(id, false)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('board.changed', (snap) => {
      applySnapshot(snap)
    })
  )
  void fetchBoard(true)
}

function ReviewCardView({
  card,
  showLastReply
}: {
  card: ReviewCard
  showLastReply: boolean
}) {
  const isBusy = Boolean(read(busyIds)[card.id])
  const isReplying = read(replyingId) === card.id
  const isExpanded = read(expandedId) === card.id
  const detail = read(expandedText)
  const detailLoading = read(loadingDetail)
  const draft = read(replyDraft)
  const displayTime = card.reviewSinceAt ?? card.updatedAt

  return (
    <Box
      direction="column"
      gap="xs"
      padding="sm"
      border={card.needsDecision ? 'danger' : 'warning'}
      radius="md"
      background="card"
    >
      <Row justify="between" align="center" gap="xs">
        <Text weight="semibold" truncate>
          {card.title}
        </Text>
        <Badge tone={card.needsDecision ? 'danger' : 'warning'}>
          {card.needsDecision ? 'Needs decision' : 'Needs review'}
        </Badge>
      </Row>

      <Row justify="between" align="center" gap="xs" wrap>
        <Text size="xs" muted>
          {card.workspace} / {agentLabel(card.agent)}
        </Text>
        {displayTime > 0 ? (
          <Text size="xs" muted>
            <RelativeTime at={displayTime} muted />
          </Text>
        ) : null}
      </Row>

      {showLastReply && (isExpanded || card.replyPreview) ? (
        isExpanded ? (
          <Box direction="column" gap="xs" padding="xs" background="muted" radius="sm" maxHeight={260} scroll="y">
            {detailLoading ? <Spinner label="Loading full reply" /> : <Markdown content={detail} />}
          </Box>
        ) : (
          <Text size="xs" muted>
            {card.replyPreview}
          </Text>
        )
      ) : null}

      <Row gap="xs" wrap align="center">
        {!card.needsDecision ? (
          <Button
            size="xs"
            tone="success"
            variant="solid"
            icon="check"
            disabled={isBusy}
            onPress={() => handleComplete(card.id)}
          >
            Mark done
          </Button>
        ) : null}
        <Button
          size="xs"
          tone={card.needsDecision ? 'danger' : undefined}
          variant={card.needsDecision ? 'solid' : 'outline'}
          icon="open-external"
          disabled={isBusy}
          onPress={() => handleOpen(card.id)}
        >
          {card.needsDecision ? 'Handle' : 'Go to chat'}
        </Button>
        {card.kind === 'chat' ? (
          <Button
            size="xs"
            variant="ghost"
            icon="edit"
            disabled={isBusy}
            onPress={() => {
              if (isReplying) {
                set(replyingId, null)
                set(replyDraft, '')
              } else {
                set(replyingId, card.id)
                set(replyDraft, '')
              }
            }}
          >
            {isReplying ? 'Hide' : 'Reply'}
          </Button>
        ) : null}
        {showLastReply ? (
          <Button size="xs" variant="ghost" disabled={isBusy} onPress={() => handleToggleDetail(card)}>
            {isExpanded ? 'Collapse' : 'Full text'}
          </Button>
        ) : null}
      </Row>

      {isReplying ? (
        <Row gap="xs" align="center">
          <Box grow>
            <Input
              label="Quick reply"
              labelHidden
              placeholder="Type a reply, Enter to send"
              value={draft}
              disabled={isBusy}
              onChange={(val) => set(replyDraft, val)}
              onSubmit={() => handleSendReply(card.id)}
            />
          </Box>
          <Button
            size="xs"
            tone="accent"
            variant="solid"
            disabled={isBusy || !draft.trim()}
            onPress={() => handleSendReply(card.id)}
          >
            Send
          </Button>
        </Row>
      ) : null}
    </Box>
  )
}

function WorkingCardView({ card }: { card: ReviewCard }) {
  const isBusy = Boolean(read(busyIds)[card.id])
  const reviewerTag = card.delegatedReviewerName
    ? card.delegatedReviewerName.length <= 8
      ? `${card.delegatedReviewerName} reviews`
      : 'Upstream coordinator reviews'
    : null
  const statusLabel =
    card.activeChildCount > 0 && card.rawState !== 'working'
      ? `Waiting on ${card.activeChildCount} child tasks`
      : card.waitingForChildren && card.rawState !== 'working'
        ? 'Child tasks finishing'
        : card.activeChildCount > 0
          ? `In progress / ${card.activeChildCount} child tasks`
          : reviewerTag ?? 'In progress'
  return (
    <Box direction="column" gap="xs" padding="sm" border radius="md" background="muted">
      <Row justify="between" align="center" gap="xs">
        <Text weight="medium" truncate>
          {card.title}
        </Text>
        <Badge tone="accent">{statusLabel}</Badge>
      </Row>
      <Row justify="between" align="center" gap="xs" wrap>
        <Text size="xs" muted>
          {card.workspace} / {agentLabel(card.agent)}
          {card.updatedAt > 0 ? ' / ' : ''}
          {card.updatedAt > 0 ? <RelativeTime at={card.updatedAt} muted /> : null}
        </Text>
        <Button size="xs" variant="ghost" icon="open-external" disabled={isBusy} onPress={() => handleOpen(card.id)}>
          Go to chat
        </Button>
      </Row>
    </Box>
  )
}

export default function Panel() {
  const snap = read(board)
  const isLoading = read(loading)
  const selectedWs = read(workspaceFilter)
  const msg = read(notice)

  if (isLoading && !snap) {
    return (
      <Stack gap="md">
        <Row gap="sm" align="center">
          <Spinner label="Loading Review Board" />
          <Text muted>Syncing conversations across workspaces...</Text>
        </Row>
      </Stack>
    )
  }

  const data: BoardSnapshot = snap ?? {
    cards: [],
    workspaces: [],
    focusedWorkspace: null,
    settings: {
      workspaceScope: 'all',
      showCompleted: false,
      showLastReply: true,
      notifyOnReviewReady: false,
      hiddenWorkspaces: []
    },
    counts: { review: 0, working: 0, done: 0 },
    refreshedAt: 0,
    error: null
  }

  const wsOptions = [
    { value: ALL_WORKSPACES, label: `All workspaces (review ${data.counts.review} / running ${data.counts.working})` },
    {
      value: FOCUSED_WORKSPACE,
      label: data.focusedWorkspace ? `Follow current workspace: ${data.focusedWorkspace}` : 'Follow current workspace'
    },
    ...data.workspaces.map((w) => {
      const stats: string[] = []
      if (w.reviewCount > 0) stats.push(`review ${w.reviewCount}`)
      if (w.workingCount > 0) stats.push(`running ${w.workingCount}`)
      const suffix = stats.length > 0 ? ` (${stats.join(' / ')})` : ''
      return { value: w.name, label: `${w.name}${suffix}` }
    })
  ]

  // Derive effectiveWorkspace strictly from validFilter so dropdown and list never disagree.
  const validFilter = wsOptions.some((o) => o.value === selectedWs) ? selectedWs : ALL_WORKSPACES
  const effectiveWorkspace =
    validFilter === FOCUSED_WORKSPACE
      ? data.focusedWorkspace
      : validFilter === ALL_WORKSPACES
        ? null
        : validFilter

  const visibleCards = effectiveWorkspace
    ? data.cards.filter((c) => c.workspace === effectiveWorkspace)
    : data.cards

  const reviewCards = visibleCards.filter((c) => c.bucket === 'review')
  const workingCards = visibleCards.filter((c) => c.bucket === 'working')
  const doneCards = visibleCards.filter((c) => c.bucket === 'done')

  return (
    <Stack gap="md">
      <Row justify="between" align="center" gap="xs">
        <Row gap="xs" align="center" wrap>
          <Heading level={2}>Review Board</Heading>
          <Badge tone={reviewCards.length > 0 ? 'warning' : 'success'}>Review {reviewCards.length}</Badge>
          {workingCards.length > 0 ? <Badge tone="accent">In progress {workingCards.length}</Badge> : null}
        </Row>
        <IconButton
          icon="refresh"
          label="Refresh board"
          tooltip="Resync conversation status now"
          size="xs"
          variant="ghost"
          onPress={() => fetchBoard(true)}
        />
      </Row>

      <Select
        label="Filter workspace"
        labelHidden
        value={validFilter}
        options={wsOptions}
        onChange={(val) => {
          set(workspaceFilter, val)
          set(notice, null)
        }}
      />

      {data.error ? (
        <Callout tone="danger" title="Sync blocked" icon="error">
          <Text size="xs">{data.error}</Text>
        </Callout>
      ) : null}

      {msg ? (
        <Callout tone={msg.tone} icon={msg.tone === 'danger' ? 'error' : msg.tone === 'success' ? 'check' : 'info'}>
          <Row justify="between" align="center" gap="xs">
            <Text size="xs">{msg.text}</Text>
            <IconButton icon="close" label="Dismiss" size="xs" variant="ghost" onPress={() => set(notice, null)} />
          </Row>
        </Callout>
      ) : null}

      <Stack gap="sm">
        <Row justify="between" align="center">
          <Heading level={3}>Needs review</Heading>
          <Text size="xs" muted>
            {reviewCards.length}
          </Text>
        </Row>

        {reviewCards.length === 0 ? (
          <EmptyState
            icon="check"
            title={effectiveWorkspace ? `"${effectiveWorkspace}" has nothing to review` : 'Nothing to review'}
            description={
              effectiveWorkspace && data.counts.review > 0
                ? `${data.counts.review} conversations need review in other workspaces.`
                : 'Conversations land here after the assistant replies, until you reply or click "Mark done".'
            }
          >
            {effectiveWorkspace && data.counts.review > 0 ? (
              <Button size="xs" variant="outline" onPress={() => set(workspaceFilter, ALL_WORKSPACES)}>
                {`View all workspaces (${data.counts.review})`}
              </Button>
            ) : null}
          </EmptyState>
        ) : (
          <Stack gap="xs">
            {reviewCards.map((card) => (
              <ReviewCardView key={card.id} card={card} showLastReply={data.settings.showLastReply} />
            ))}
          </Stack>
        )}
      </Stack>

      <Separator />

      <Stack gap="sm">
        <Row justify="between" align="center">
          <Heading level={3}>In progress</Heading>
          <Text size="xs" muted>
            {workingCards.length}
          </Text>
        </Row>

        {workingCards.length === 0 ? (
          <Text size="xs" muted>
            No conversations are running.
          </Text>
        ) : (
          <Stack gap="xs">
            {workingCards.map((card) => (
              <WorkingCardView key={card.id} card={card} />
            ))}
          </Stack>
        )}
      </Stack>

      {data.settings.showCompleted ? (
        <Stack gap="xs">
          <Separator />
          <Collapsible title={`Done (${doneCards.length})`} defaultOpen={false}>
            {doneCards.length === 0 ? (
              <Text size="xs" muted>
                No conversations marked done yet.
              </Text>
            ) : (
              <Stack gap="xs">
                {doneCards.map((card) => {
                  const isBusy = Boolean(read(busyIds)[card.id])
                  return (
                    <Row key={card.id} justify="between" align="center" gap="xs">
                      <Stack gap="none">
                        <Text size="xs" truncate>
                          {card.title}
                        </Text>
                        <Text size="xs" muted>
                          {card.workspace} / {agentLabel(card.agent)}
                        </Text>
                      </Stack>
                      <Button size="xs" variant="ghost" disabled={isBusy} onPress={() => handleReopen(card.id)}>
                        Move back to review
                      </Button>
                    </Row>
                  )
                })}
              </Stack>
            )}
          </Collapsible>
        </Stack>
      ) : null}
    </Stack>
  )
}
