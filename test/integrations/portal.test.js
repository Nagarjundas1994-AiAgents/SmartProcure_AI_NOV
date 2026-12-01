import cds from '@sap/cds'
import { describe, it, after } from 'node:test'
import assert from 'node:assert/strict'
import { createPortalMock } from '../../mocks/supplier-portal-mock.js'

process.env.CDS_REQUIRES_LLM_KIND ??= 'llm-mock'
const portal = createPortalMock().listen(0)
cds.env.requires.SupplierPortal.credentials = { url: `http://127.0.0.1:${portal.address().port}` }   // point the remote service at the mock
const { GET, POST } = cds.test(import.meta.dirname + '/../..', '--with-mocks')
const as = n => ({ auth: { username: n, password: n } })
const S = '/odata/v4/supplier'

describe('US-11 supplier portal (REST mock)', () => {
  it('only procurement officers may synchronise', async () => {
    await assert.rejects(POST(`${S}/syncFromPortal`, {}, as('bob')), /403/)
  })

  it('creates the new supplier, updates known ones, imports quotations and pushes delivery status', async () => {
    const { data } = await POST(`${S}/syncFromPortal`, {}, as('carol'))
    assert.deepEqual(data, { '@odata.context': data['@odata.context'], suppliers: 3, certifications: 3, quotations: 1, deliveries: 2 })
    const { data: s } = await GET(`${S}/Suppliers?$filter=portalId eq 'P-9010'&$select=supplierNo,name,state`, as('carol'))
    assert.equal(s.value[0].name, 'Quantum Valves Ltd')
    assert.equal(s.value[0].state, 'PENDING')                       // new suppliers are never active automatically
    const po = await cds.run(SELECT.one.from('smartprocure.PurchaseOrders').where({ poNumber: '4500000002' }))
    assert.equal(po.deliveryStatus, 'DELAYED')
    assert.equal(po.promisedDate, '2026-11-30')
    const [log] = await cds.run(SELECT.from('smartprocure.IntegrationLogs').where({ system: 'PORTAL' }))
    assert.equal(log.status, 'PARTIAL')                              // unknown supplier P-9999, unknown PO 9999999999
  })

  it('does not import the same quotation twice', async () => {
    const { data } = await POST(`${S}/syncFromPortal`, {}, as('carol'))
    assert.equal(data.quotations, 0)
  })

  it('reports a portal outage as 502', async () => {
    portal.close()
    await assert.rejects(POST(`${S}/syncFromPortal`, {}, as('carol')), /502/)
  })
})
after(() => portal.close())