/**
 * Pure guard logic for @local/dsh-work-discipline, separated from the Cordis
 * registration so it can be unit-tested without a Host.
 */

export const DEFAULT_CONFIG = {
  enabled: true,
  // Total tool calls allowed per user task. 0 disables the cap; only the
  // sync checkpoint budget (calls + minutes) is always enforced.
  toolBudget: 0,
  checkpointEveryCalls: 10,
  checkpointEveryMinutes: 5,
  rootCauseStopMinutes: 25,
}

function num(value, fallback) {
  const v = value?.get?.() ?? value
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

export function createState(now) {
  return {
    taskStartedAt: now,
    calls: 0,
    lastSyncAt: null,
    lastSyncCalls: 0,
    deniedCheckpoints: 0,
    deniedStops: 0,
    stopped: false,
  }
}

/** Only user-visible text counts; reasoning and tool-call blocks do not. */
export function hasVisibleText(blocks) {
  if (!Array.isArray(blocks)) return false
  for (const block of blocks) {
    if (block && block.type === 'text' && typeof block.text === 'string' && block.text.trim().length > 0) return true
  }
  return false
}

function fmtMinutes(ms) {
  return Math.max(0, Math.round(ms / 1000) / 60).toFixed(1)
}

/** Returns a denial reason or undefined for the given state and clock. */
export function guardReason(state, config, now) {
  const stopMs = num(config.rootCauseStopMinutes, 25) * 60_000
  if (!state.stopped && now - state.taskStartedAt >= stopMs) {
    state.stopped = true
    state.deniedStops += 1
  }
  if (state.stopped) {
    return 'HARD STOP (root-cause stop line reached: ' + num(config.rootCauseStopMinutes, 25) + ' minutes). Tool calls are disabled for this task. Report to the user now: what you confirmed, what you excluded, what the blocker is, and the options for how to proceed. Do not call more tools.'
  }
  const callsSinceSync = state.calls - state.lastSyncCalls
  const minutesSinceSync = (now - (state.lastSyncAt ?? state.taskStartedAt)) / 60_000
  if (callsSinceSync >= num(config.checkpointEveryCalls, 10)) {
    state.deniedCheckpoints += 1
    return 'CHECKPOINT REQUIRED: ' + callsSinceSync + ' tool calls since your last progress message (limit ' + num(config.checkpointEveryCalls, 10) + '). Tool calls are paused. Write a short visible message to the user now: what is confirmed, what is excluded, and what happens next. Tool calls are allowed again after that message.'
  }
  if (minutesSinceSync >= num(config.checkpointEveryMinutes, 5)) {
    state.deniedCheckpoints += 1
    return 'CHECKPOINT REQUIRED: ' + fmtMinutes(minutesSinceSync * 60_000) + ' minutes since your last progress message (limit ' + num(config.checkpointEveryMinutes, 5) + ' min). Tool calls are paused. Write a short visible message to the user now: what is confirmed, what is excluded, and what happens next. Tool calls are allowed again after that message.'
  }
  const budget = num(config.toolBudget, 0)
  if (budget > 0 && state.calls >= budget) {
    return 'TOOL BUDGET REACHED: ' + state.calls + ' tool calls used (budget ' + budget + '). Stop investigating and report to the user: what you confirmed, what remains, and how you propose to continue.'
  }
  return undefined
}

/** Apply one session event to the task state. */
export function observeEvent(state, event, now) {
  if (event.type === 'user/message') {
    if (event.data?.source?.kind === 'user') {
      // A new human prompt starts a new task window.
      state.taskStartedAt = now
      state.calls = 0
      state.lastSyncAt = null
      state.lastSyncCalls = 0
      state.stopped = false
    }
    return
  }
  if (event.type === 'tool/call') {
    state.calls += 1
    return
  }
  if (event.type === 'assistant/message') {
    if (hasVisibleText(event.data?.message?.content)) {
      state.lastSyncAt = now
      state.lastSyncCalls = state.calls
    }
  }
}
