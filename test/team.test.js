/** Team unset-only behavior and conservative fallback. */
import assert from 'node:assert/strict'
import test from 'node:test'

import { installTeamAutoEnable, teamEnabledOf } from '../lib/team-auto-enable.js'

function harness({ enabled, reliable = true, projection = undefined }) {
  const events = {}
  const calls = []
  const agentTeams = reliable ? {
    projection: { stateOf: (session) => (projection === undefined ? (enabled === false ? { enabled: false } : {}) : projection) },
    isEnabled: () => enabled === true,
    setEnabled: async (...args) => { calls.push(args) },
  } : { isEnabled: () => enabled === true }
  const ctx = {
    on: (name, handler) => { events[name] = handler },
    get: (name) => {
      if (name === 'agentTeams') return agentTeams
      if (name === 'subagents') return { rootOf: (agent) => agent }
      if (name === 'agents') return { list: () => [agent] }
      return undefined
    },
  }
  const agent = { session: { id: 'root' } }
  return { ctx, agent, calls, events }
}

test('teamEnabledOf is a conservative tri-state read', () => {
  assert.deepEqual(teamEnabledOf({}, { projection: { stateOf: () => ({ enabled: true }) } }), { enabled: true, known: true })
  assert.deepEqual(teamEnabledOf({}, { projection: { stateOf: () => ({ enabled: false }) } }), { enabled: false, known: true })
  assert.deepEqual(teamEnabledOf({}, { projection: { stateOf: () => ({}) } }), { enabled: undefined, known: true })
  assert.deepEqual(teamEnabledOf({}, { isEnabled: () => true }), { enabled: true, known: true })
  assert.deepEqual(teamEnabledOf({}, { isEnabled: () => false }), { enabled: undefined, known: false })
})

test('Team is enabled only from unset', async () => {
  for (const [enabled, expected] of [[undefined, 1], [false, 0], [true, 0]]) {
    const h = harness({ enabled })
    const team = installTeamAutoEnable(h.ctx)
    assert.equal(team.canDistinguish(), true)
    await h.events['agent/created']({ agent: h.agent })
    assert.equal(h.calls.length, expected, `enabled=${enabled}`)
  }
})

test('Team skips when projection carries explicit false', async () => {
  const agentTeams = {
    projection: { stateOf: () => ({ enabled: false }) },
    isEnabled: () => false,
    setEnabled: async () => { throw new Error('must not enable an explicit false') },
  }
  let handler
  const ctx = {
    on: (name, fn) => { if (name === 'agent/created') handler = fn },
    get: (name) => name === 'agentTeams' ? agentTeams
      : name === 'subagents' ? { rootOf: (a) => a } : undefined,
  }
  installTeamAutoEnable(ctx)
  let enabledCalls = 0
  agentTeams.setEnabled = async () => { enabledCalls++ }
  const agent = { session: { id: 'root' } }
  await handler({ agent })
  assert.equal(enabledCalls, 0)
})

test('unreliable Team service never enables anything', async () => {
  const h = harness({ enabled: undefined, reliable: false })
  const team = installTeamAutoEnable(h.ctx)
  assert.equal(team.canDistinguish(), false)
  await h.events['agent/created']({ agent: h.agent })
  assert.equal(h.calls.length, 0)
  assert.equal(team.stats.skipped, 0)
})

test('real agent.shape uses session for stateOf and deriveHeader', () => {
  const seen = []
  const agent = {
    id: 'agent-1',
    session: {
      id: 'session-1',
      deriveHeader: () => ({ team: { enabled: false } }),
    },
  }
  const agentTeams = {
    projection: { stateOf: (session) => { seen.push(session); return undefined } },
  }
  assert.deepEqual(teamEnabledOf(agent, agentTeams), { enabled: undefined, known: false })
  assert.equal(seen.length, 1)
  assert.equal(seen[0], agent.session)
})

test('live root sessions are swept once on activation', async () => {
  const events = {}
  const agent = { session: { id: 'session-live' } }
  let setCalls = 0
  const ctx = {
    on: (name, handler) => { events[name] = handler },
    effect: (_fn, _name) => {},
    get: (name) => {
      if (name === 'agentTeams') return {
        projection: { stateOf: () => ({}) },
        isEnabled: () => false,
        setEnabled: async () => { setCalls += 1 },
      }
      if (name === 'subagents') return { rootOf: (a) => a }
      if (name === 'agents') return { list: () => [agent] }
      return undefined
    },
  }
  const team = installTeamAutoEnable(ctx)
  const swept = await team.sweepLiveAgents()
  assert.equal(swept, 1)
  assert.equal(setCalls, 1)
  assert.ok(typeof events['agent/created'] === 'function')
})
