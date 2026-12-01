import cds from '@sap/cds'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

process.env.CDS_REQUIRES_LLM_KIND ??= 'llm-mock'                     // no real LLM in tests: we test tools, rules and wiring
const { POST, GET } = cds.test(import.meta.dirname + '/../..', '--with-mocks')

const as = n => ({ auth: { username: n, password: n } })
const asUser = (id, roles) => new cds.User({ id, roles })
const rejects = (p, re) => assert.rejects(p, e => re.test(`${e.code} ${e.message} ${JSON.stringify(e.response?.data ?? '')}`))
const P = '/odata/v4/procurement'
const PR1 = 'b1000000-0000-4000-8000-000000000001'

describe('US-13 / US-14 AI agent: tools', () => {
  it('gets the MCP tools and its own proposal action - and nothing that can approve or order', async () => {
    const agent = await cds.connect.to('ProcurementAssistant')
    const names = (await cds.tx({ user: asUser('bob', ['Manager']) }, () => agent.send('buildTools'))).map(t => t.name)
    assert.ok(names.includes('smartprocuremcpservice_getPurchaseRequestStatus'), `no MCP tools in ${names}`)
    assert.ok(names.includes('proposeDecision'), `no proposeDecision in ${names}`)
    assert.ok(!names.some(n => /approve|reject|createPurchaseOrder|confirm/i.test(n)), `dangerous tool in ${names}`)
  })

  it('the agent endpoint itself is protected: employees cannot use it', async () => {
    const agent = await cds.connect.to('ProcurementAssistant')
    await assert.rejects(cds.tx({ user: asUser('alice', ['Employee']) }, () => agent.send('proposeDecision', { requestNo: 'PR-2026-0001', decision: 'APPROVED' })), e => e.code == 403)
  })
})

describe('human-in-the-loop: the agent proposes, a person decides', () => {
  let proposalId
  it('proposeDecision only stores a proposal; the request stays SUBMITTED', async () => {
    const agent = await cds.connect.to('ProcurementAssistant')
    const r = await cds.tx({ user: asUser('bob', ['Employee', 'Manager']) }, () => agent.send('proposeDecision', { requestNo: 'PR-2026-0001', decision: 'APPROVED' }))
    assert.equal(r.status, 'PENDING'); proposalId = r.proposalId
    const { data } = await GET(`${P}/PurchaseRequests(${PR1})`, as('bob'))
    assert.equal(data.status, 'SUBMITTED')
  })
  it('validates the proposal (bad decision, missing rejection comment, unknown request)', async () => {
    const agent = await cds.connect.to('ProcurementAssistant')
    const run = args => cds.tx({ user: asUser('bob', ['Manager']) }, () => agent.send('proposeDecision', args))
    await assert.rejects(run({ requestNo: 'PR-2026-0001', decision: 'MAYBE' }), /APPROVED or REJECTED/)
    await assert.rejects(run({ requestNo: 'PR-2026-0001', decision: 'REJECTED' }), /comment is mandatory/)
    await assert.rejects(run({ requestNo: 'PR-0000-0000', decision: 'APPROVED' }), /not found/)
  })
  it('the wrong manager cannot confirm it (server-side authorization, not UI)', async () => {
    await rejects(POST(`${P}/confirmProposal`, { proposalId }, as('frank')), /assigned approver/)
    await rejects(POST(`${P}/confirmProposal`, { proposalId }, as('alice')), /403/)
  })
  it('the assigned manager confirms; the approval runs with the human identity', async () => {
    const { data } = await POST(`${P}/confirmProposal`, { proposalId }, as('bob'))
    assert.equal(data.status, 'APPROVED')
    const log = await cds.run(SELECT.from('smartprocure.AuditLogs').where({ action: 'APPROVED', entityKey: 'PR-2026-0001' }))
    assert.equal(log[0].actor, 'bob')                                                    // not "agent"
  })
  it('a proposal can be confirmed only once and dismissed instead', async () => {
    await rejects(POST(`${P}/confirmProposal`, { proposalId }, as('bob')), /already CONFIRMED/)
    const agent = await cds.connect.to('ProcurementAssistant')
    const r = await cds.tx({ user: asUser('frank', ['Employee', 'Manager']) }, () => agent.send('proposeDecision', { requestNo: 'PR-2026-0003', decision: 'REJECTED', comment: 'Budget' }))
    assert.equal((await POST(`${P}/dismissProposal`, { proposalId: r.proposalId }, as('frank'))).data.value, 'dismissed')
    await rejects(POST(`${P}/confirmProposal`, { proposalId: r.proposalId }, as('frank')), /already DISMISSED/)
  })
})