import assert from 'node:assert/strict'
import { createState, observeEvent, guardReason, hasVisibleText, DEFAULT_CONFIG } from './logic.mjs'

const cfg = { ...DEFAULT_CONFIG, checkpointEveryCalls: 3, checkpointEveryMinutes: 5, toolBudget: 100, rootCauseStopMinutes: 25 }
const t = 1_000_000

function toolCall(s, at) { observeEvent(s, { type: 'tool/call' }, at) }
function assistantText(s, at, text = 'progress') {
  observeEvent(s, { type: 'assistant/message', data: { message: { content: [{ type: 'reasoning', text: 'r' }, { type: 'text', text }] } } }, at)
}

// --- visible-text predicate ---
assert.equal(hasVisibleText([{ type: 'reasoning', text: 'x' }]), false)
assert.equal(hasVisibleText([{ type: 'text', text: '   ' }]), false)
assert.equal(hasVisibleText([{ type: 'text', text: 'progress' }]), true)
assert.equal(hasVisibleText(undefined), false)

// --- call-based checkpoint ---
{
  const s = createState(t)
  assert.equal(guardReason(s, cfg, t), undefined)
  toolCall(s, t); assert.equal(guardReason(s, cfg, t), undefined)
  toolCall(s, t); assert.equal(guardReason(s, cfg, t), undefined)
  toolCall(s, t) // 3rd call reaches the limit
  const d1 = guardReason(s, cfg, t)
  assert.match(d1, /CHECKPOINT REQUIRED/)
  assert.match(d1, /3 tool calls/)
  assert.equal(s.deniedCheckpoints, 1)
  // repeated denials while no sync
  assert.match(guardReason(s, cfg, t), /CHECKPOINT REQUIRED/)
  assert.equal(s.deniedCheckpoints, 2)
  // a visible assistant message clears the checkpoint
  assistantText(s, t)
  assert.equal(guardReason(s, cfg, t), undefined)
  // reasoning-only message does NOT clear
  for (let i = 0; i < 3; i++) toolCall(s, t)
  observeEvent(s, { type: 'assistant/message', data: { message: { content: [{ type: 'reasoning', text: 'r' }] } } }, t)
  assert.match(guardReason(s, cfg, t), /CHECKPOINT REQUIRED/)
}

// --- time-based checkpoint (fresh state, few calls) ---
{
  const s = createState(t)
  toolCall(s, t)
  assert.equal(guardReason(s, cfg, t + 4 * 60_000), undefined)
  assert.match(guardReason(s, cfg, t + 5 * 60_000), /CHECKPOINT REQUIRED/)
  assert.match(guardReason(s, cfg, t + 5 * 60_000), /minutes since your last progress message/)
  assistantText(s, t + 5 * 60_000)
  assert.equal(guardReason(s, cfg, t + 5 * 60_000), undefined)
  assert.equal(guardReason(s, cfg, t + 9 * 60_000), undefined)
  assert.match(guardReason(s, cfg, t + 10 * 60_000), /CHECKPOINT REQUIRED/)
}

// --- hard stop at 25 minutes even after a fresh sync ---
{
  const s = createState(t)
  toolCall(s, t)
  assistantText(s, t + 20 * 60_000)
  assert.equal(guardReason(s, cfg, t + 24 * 60_000), undefined)
  const stop = guardReason(s, cfg, t + 25 * 60_000)
  assert.match(stop, /HARD STOP/)
  assert.equal(s.stopped, true)
  assert.match(guardReason(s, cfg, t + 26 * 60_000), /HARD STOP/)
  // new human prompt resets the task window
  observeEvent(s, { type: 'user/message', data: { source: { kind: 'user' } } }, t + 26 * 60_000)
  assert.equal(s.stopped, false)
  assert.equal(s.calls, 0)
  assert.equal(guardReason(s, cfg, t + 26 * 60_000), undefined)
}

// --- non-human user/message does not reset ---
{
  const s = createState(t)
  toolCall(s, t); toolCall(s, t)
  observeEvent(s, { type: 'user/message', data: { source: { kind: 'runtime-context' } } }, t)
  assert.equal(s.calls, 2)
}

// --- tool budget ---
{
  const bcfg = { ...cfg, toolBudget: 6 }
  const s = createState(t)
  for (let i = 0; i < 3; i++) toolCall(s, t)
  assistantText(s, t) // sync at 3 calls
  for (let i = 0; i < 3; i++) toolCall(s, t) // 6 calls total
  assistantText(s, t) // sync at 6
  assert.match(guardReason(s, bcfg, t), /TOOL BUDGET REACHED/)
  // a new human prompt resets the budget
  observeEvent(s, { type: 'user/message', data: { source: { kind: 'user' } } }, t)
  assert.equal(guardReason(s, bcfg, t), undefined)
}

console.log('all work-discipline logic tests passed')
