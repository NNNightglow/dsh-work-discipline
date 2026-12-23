/**
 * @local/dsh-work-discipline — Host-enforced work discipline.
 *
 * Four working commitments as runtime enforcement:
 *   1. Before acting: state 1-3 falsifiable hypotheses ordered by evidence
 *      cost, plus the acceptance standard (system prompt text).
 *   2. Sync every `checkpointEveryCalls` tool calls or `checkpointEveryMinutes`
 *      minutes without user-visible output: tool calls are paused until the
 *      model writes visible assistant text, then the task resumes.
 *   3. `rootCauseStopMinutes` after the task starts: hard stop; the model must
 *      report status and options to the user.
 *   4. Once the root cause is confirmed, stop reading and fix first; verify
 *      against the acceptance standard (system prompt text).
 *   - Optional total `toolBudget` per user task (0 = disabled).
 *
 * The guard is a synchronous monotonic check (`ctx.tools.guard`) evaluated
 * after pre-execute policy and before the tool body, so listener ordering
 * cannot turn a denial into permission.
 */

import { DEFAULT_CONFIG, createState, guardReason, observeEvent } from './logic.mjs'

export const name = 'work-discipline'

export const inject = ['tools', 'systemPrompt']

const SECTION_NAME = 'work-discipline:protocol'

const PROTOCOL_TEXT = `# Work discipline (host-enforced)

These four commitments are enforced by a runtime guard. A denied tool call is not a tool failure; it is the budget asking you to report to the user.

1. **Before acting, list 1-3 falsifiable hypotheses ordered by evidence cost** (cheapest evidence first: inspect the data, then grep the decision logic, then look at UI/plugins). State the acceptance standard (the observable result that proves the task done) before changing anything.
2. **Sync with the user every ~10 tool calls or ~5 minutes**: what is confirmed, what is excluded, and what happens next. Only an assistant message with visible text counts as a sync; reasoning and tool calls do not. When the tool-call or time budget runs out without a sync, tool calls are paused until you write that progress message; after the message, resume the task — the checkpoint only gates tool calls until the report is written, it does not end the task.
3. **Root-cause stop line: 25 minutes.** If the root cause is still not narrowed after that, stop digging and report the current status and options to the user instead of continuing to call tools.
4. **Once the root cause is confirmed, stop expanding the investigation**: fix first, then verify against the acceptance standard. Do not keep reading unrelated packages.

Report in the user's language. Respond to a guard denial by reporting, never by working around it.`

export function apply(ctx, config) {
  const cfg = { ...DEFAULT_CONFIG, ...(config ?? {}) }
  const enabled = cfg.enabled?.get?.() ?? cfg.enabled
  if (enabled === false) return

  /** @type {Map<string, ReturnType<typeof createState>>} */
  const states = new Map()

  /** Only ordinary top-level sessions answer to the user; subagents/side/rewind are exempt. */
  const isTopLevel = (session) => {
    const header = session?.header
    if (header === undefined) return false
    return header.origin === undefined && (header.delegationDepth ?? 0) === 0
  }

  /** Lazily create the state so agents that already existed before this plugin loaded are covered too. */
  const stateFor = (agent, now) => {
    let state = states.get(agent.id)
    if (state === undefined) {
      state = createState(now)
      states.set(agent.id, state)
    }
    return state
  }

  ctx.effect(() => {
    // Global guard: synchronous, monotonic, evaluated before any tool body runs.
    const disposeGuard = ctx.tools.guard((exec) => {
      const agent = exec.agent
      if (agent === undefined) return undefined
      if (!isTopLevel(agent.session)) return undefined
      const state = stateFor(agent, Date.now())
      return guardReason(state, cfg, Date.now())
    })

    // Protocol text in every agent's system prompt.
    const disposeSection = ctx.systemPrompt.section({
      name: SECTION_NAME,
      order: ctx.systemPrompt.getSectionOrder('TEAM_POLICY'),
      text: PROTOCOL_TEXT,
    })

    const disposeCreated = ctx.on('agent/created', ({ agent }) => {
      if (isTopLevel(agent.session)) stateFor(agent, Date.now())
    })

    const disposeDisposed = ctx.on('agent/disposed', ({ agent }) => {
      states.delete(agent.id)
    })

    const disposeEvent = ctx.on('session/event', (session, event) => {
      if (!isTopLevel(session)) return
      let state = states.get(session.id)
      if (state === undefined) {
        state = createState(Date.now())
        states.set(session.id, state)
      }
      observeEvent(state, event, Date.now())
    })

    return () => {
      disposeCreated()
      disposeDisposed()
      disposeEvent()
      disposeGuard()
      disposeSection()
      states.clear()
    }
  }, 'work-discipline: guard, protocol and progress tracking')
}

export default { name, inject, DEFAULT_CONFIG, apply }
