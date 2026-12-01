import cds from '@sap/cds'
import { audit, round2, today, nextNumber, daysBetween } from './lib/common.js'
import { applyReceipt } from './lib/receipts.js'

const OPEN_ORDER = ['CREATED', 'CONFIRMED']

/**
 * OWNER: Developer 1. The published handbook shows US-01/03/04/05 as excerpts; this file adds
 * only the module wrapper and the three shared seams used by Developer 2:
 * updateDeliveryStatus, the five MCP read functions, and proposal confirm/dismiss.
 */
export default class ProcurementService extends cds.ApplicationService {
  async init() {
    const db = cds.entities('smartprocure')
    const {
      PurchaseRequests, PurchaseRequestItems, PurchaseApprovals, PurchaseOrders,
      PurchaseOrderItems, GoodsReceipts, Employees, Materials, AIRecommendations
    } = db

    // ---------- US-01: create a purchase request ----------
    this.before('CREATE', PurchaseRequests, async req => {
      const r = req.data
      const me = await SELECT.one.from(Employees).where({ userId: req.user.id })
      if (!me) return req.reject(400, `No employee record for user ${req.user.id}`)
      if (!r.items?.length) return req.reject(400, 'A purchase request needs at least one item')

      let total = 0
      for (const [i, it] of r.items.entries()) {
        const m = it.material_ID && await SELECT.one.from(Materials, it.material_ID)
        if (it.material_ID && !m) return req.reject(400, `Item ${i + 1}: unknown material`)
        if (!(Number(it.quantity) > 0)) return req.reject(400, `Item ${i + 1}: quantity must be greater than 0`)
        if (!m && !it.description) return req.reject(400, `Item ${i + 1}: enter a material or a description`)
        it.itemNo = (i + 1) * 10
        it.description ??= m.description
        it.unit ??= m?.baseUnit ?? 'EA'
        it.estimatedPrice ??= m?.standardPrice ?? 0
        it.netAmount = round2(it.quantity * it.estimatedPrice)
        total += it.netAmount
      }

      const open = await SELECT.from(PurchaseRequests).columns('requestNo', 'title').where({ requester_ID: me.ID, status: 'SUBMITTED' })
      const dup = open.find(o => o.title.trim().toLowerCase() === (r.title ?? '').trim().toLowerCase())
      if (dup) return req.reject(409, `Duplicate request: ${dup.requestNo} already has the title "${dup.title}"`)

      const all = await SELECT.from(PurchaseRequests).columns('requestNo')
      r.requestNo = nextNumber(`PR-${new Date().getFullYear()}-`, 4, all.map(x => x.requestNo))
      Object.assign(r, {
        requester_ID: me.ID, department_ID: me.department_ID, approver_ID: me.manager_ID,
        status: 'SUBMITTED', currency_code: 'INR', totalAmount: round2(total)
      })
    })
    this.after('CREATE', PurchaseRequests, (_, req) => audit(req, 'CREATE', 'PurchaseRequest', req.data.requestNo, `total ${req.data.totalAmount}`))

    // ---------- US-03: approve / reject ----------
    const decideRequest = async (req, ID, decision, comment) => {
      if (decision === 'REJECTED' && !comment) return req.reject(400, 'A comment is mandatory when rejecting a request')
      const pr = await SELECT.one.from(PurchaseRequests, ID)
      if (!pr) return req.reject(404, 'Purchase request not found')
      if (pr.status !== 'SUBMITTED') return req.reject(409, `Request is ${pr.status}; only SUBMITTED requests can be decided`)
      const [approver, requester] = await Promise.all([
        SELECT.one.from(Employees, pr.approver_ID), SELECT.one.from(Employees, pr.requester_ID)
      ])
      if (approver?.userId !== req.user.id) return req.reject(403, 'Only the assigned approver may decide this request')
      if (requester?.userId === req.user.id) return req.reject(403, 'You cannot decide your own request')
      if (decision === 'APPROVED' && Number(pr.totalAmount) > Number(approver.approvalLimit))
        return req.reject(400, `Amount ${pr.totalAmount} exceeds your approval limit ${approver.approvalLimit}`)

      await UPDATE(PurchaseRequests, ID).with({ status: decision })
      await INSERT.into(PurchaseApprovals).entries({
        request_ID: ID, approver_ID: approver.ID, decision, comment, decidedAt: new Date().toISOString()
      })
      await audit(req, decision, 'PurchaseRequest', pr.requestNo, comment ?? '')
      return SELECT.one.from(PurchaseRequests, ID)
    }
    const decide = decision => req => decideRequest(req, req.params[0].ID, decision, req.data.comment?.trim())
    this.on('approveRequest', PurchaseRequests, decide('APPROVED'))
    this.on('rejectRequest', PurchaseRequests, decide('REJECTED'))

    // ---------- US-04: purchase order from an approved request + chosen quotation ----------
    this.on('createPurchaseOrder', PurchaseRequests, async req => {
      const { ID } = req.params[0]
      const pr = await SELECT.one.from(PurchaseRequests, ID)
      if (!pr) return req.reject(404, 'Purchase request not found')
      if (pr.status !== 'APPROVED') return req.reject(409, `Request is ${pr.status}; only APPROVED requests can become orders`)
      const q = await SELECT.one.from(db.SupplierQuotations, req.data.quotation)
      if (!q || q.request_ID !== ID) return req.reject(400, 'The quotation does not belong to this request')
      if (q.validUntil && q.validUntil < today()) return req.reject(400, `Quotation ${q.quotationNo} expired on ${q.validUntil}`)
      const sup = await SELECT.one.from(db.Suppliers, q.supplier_ID)
      if (sup.state !== 'ACTIVE') return req.reject(400, `Supplier ${sup.name} is ${sup.state}`)

      const qItems = await SELECT.from(db.SupplierQuotationItems).where({ quotation_ID: q.ID })
      const all = await SELECT.from(PurchaseOrders).columns('poNumber')
      const poNumber = String(Math.max(4500000000, ...all.map(a => Number(a.poNumber))) + 1)
      const po = {
        ID: cds.utils.uuid(), poNumber, request_ID: ID, supplier_ID: q.supplier_ID, status: 'CREATED', orderDate: today(),
        promisedDate: new Date(Date.now() + (q.deliveryDays ?? 14) * 864e5).toISOString().slice(0, 10),
        currency_code: q.currency_code, totalAmount: q.totalAmount,
        items: qItems.map((x, i) => ({
          itemNo: (i + 1) * 10, material_ID: x.material_ID, quantity: x.quantity, unitPrice: x.unitPrice, netAmount: x.netAmount
        }))
      }
      await INSERT.into(PurchaseOrders).entries(po)
      await UPDATE(PurchaseRequests, ID).with({ status: 'ORDERED' })
      await audit(req, 'CREATE_PO', 'PurchaseOrder', poNumber, `from ${pr.requestNo} / ${q.quotationNo}`)
      return SELECT.one.from(PurchaseOrders, po.ID)
    })

    // ---------- US-05: goods receipts ----------
    this.before('CREATE', GoodsReceipts, async req => {
      const g = req.data
      const [item, order] = await Promise.all([
        SELECT.one.from(PurchaseOrderItems, g.item_ID), SELECT.one.from(PurchaseOrders, g.order_ID)
      ])
      if (!item || !order) return req.reject(400, 'Unknown purchase order or item')
      if (item.order_ID !== order.ID) return req.reject(400, 'The item does not belong to this purchase order')
      if (!OPEN_ORDER.includes(order.status)) return req.reject(409, `Order ${order.poNumber} is ${order.status}; no more receipts possible`)
      if (Number(item.receivedQty) + Number(g.quantity) > Number(item.quantity))
        return req.reject(409, `Over-delivery: ordered ${item.quantity}, already received ${item.receivedQty}`)
      const all = await SELECT.from(GoodsReceipts).columns('grNumber')
      g.grNumber = nextNumber(`GR-${new Date().getFullYear()}-`, 4, all.map(x => x.grNumber))
      g.receivedOn ??= today()
      g.receivedBy = req.user.id
      g.source = 'LOCAL'
    })
    this.after('CREATE', GoodsReceipts, async (_, req) => {
      const g = req.data
      await applyReceipt(g.order_ID, g.item_ID, g.quantity)
      await audit(req, 'GOODS_RECEIPT', 'GoodsReceipt', g.grNumber, `qty ${g.quantity}`)
    })

    // ---------- Contract seam 1: portal delivery status (D2 calls this, never writes POs itself) ----------
    this.on('updateDeliveryStatus', async req => {
      const { poNumber, deliveryStatus, promisedDate } = req.data
      const po = await SELECT.one.from(PurchaseOrders).where({ poNumber })
      if (!po) return req.reject(404, `Purchase order ${poNumber} not found`)
      await UPDATE(PurchaseOrders, po.ID).with({ deliveryStatus, promisedDate: promisedDate ?? po.promisedDate })
      await audit(req, 'UPDATE_DELIVERY', 'PurchaseOrder', poNumber, deliveryStatus)
      return `${poNumber}: ${deliveryStatus}`
    })

    // ---------- Contract seam 2: read functions behind the MCP tools ----------
    const employeeView = req => req.user.is('Employee') && !req.user.is('Manager')

    this.on('requestStatus', async req => {
      const { requestNo } = req.data
      let where = { requestNo }
      if (employeeView(req)) where.requester_ID = (await SELECT.one.from(Employees).where({ userId: req.user.id }))?.ID ?? 'none'
      const pr = await SELECT.one.from(PurchaseRequests).where(where)
      if (!pr) return req.reject(404, `Purchase request ${requestNo} not found`)
      const approver = pr.approver_ID && await SELECT.one.from(Employees, pr.approver_ID)
      const requester = pr.requester_ID && await SELECT.one.from(Employees, pr.requester_ID)
      const last = (await SELECT.from(PurchaseApprovals).where({ request_ID: pr.ID }).orderBy('decidedAt desc'))[0]
      return {
        requestNo: pr.requestNo, title: pr.title, status: pr.status, totalAmount: pr.totalAmount,
        requester: requester?.userId ?? '', approver: approver?.userId ?? '',
        decision: last?.decision ?? '', comment: last?.comment ?? ''
      }
    })

    this.on('pendingApprovals', async req => {
      const me = await SELECT.one.from(Employees).where({ userId: req.user.id })
      if (!me) return []
      const rows = await SELECT.from(PurchaseRequests).where({ status: 'SUBMITTED', approver_ID: me.ID })
      const requesters = await SELECT.from(Employees).columns('ID', 'userId')
      const byId = new Map(requesters.map(e => [e.ID, e.userId]))
      return rows.map(r => ({
        requestNo: r.requestNo, title: r.title, totalAmount: r.totalAmount, neededBy: r.neededBy,
        requester: byId.get(r.requester_ID) ?? ''
      }))
    })

    const orderStatusRow = async o => {
      const supplier = o.supplier_ID && await SELECT.one.from(db.Suppliers, o.supplier_ID)
      const items = await SELECT.from(PurchaseOrderItems).where({ order_ID: o.ID })
      const ordered = items.reduce((s, i) => s + Number(i.quantity), 0)
      const received = items.reduce((s, i) => s + Number(i.receivedQty), 0)
      const delayed = o.promisedDate && o.promisedDate < today() && o.status !== 'DELIVERED'
      return {
        poNumber: o.poNumber, supplier: supplier?.name ?? '', status: o.status,
        deliveryStatus: o.deliveryStatus ?? '', promisedDate: o.promisedDate, totalAmount: o.totalAmount,
        receivedPercent: ordered ? Math.round(100 * received / ordered) : 0,
        delayed: !!delayed, delayDays: delayed ? daysBetween(o.promisedDate, today()) : 0
      }
    }

    this.on('orderStatus', async req => {
      const po = await SELECT.one.from(PurchaseOrders).where({ poNumber: req.data.poNumber })
      if (!po) return req.reject(404, `Purchase order ${req.data.poNumber} not found`)
      return orderStatusRow(po)
    })

    this.on('delayedOrders', async () => {
      const orders = await SELECT.from(PurchaseOrders).where({ promisedDate: { '<': today() } })
      const rows = await Promise.all(orders.map(orderStatusRow))
      return rows.filter(r => r.delayed).sort((a, b) => b.delayDays - a.delayDays)
    })

    this.on('summary', async () => {
      const requests = await SELECT.from(PurchaseRequests).columns('status', 'totalAmount')
      const count = s => requests.filter(r => r.status === s).length
      const orders = await SELECT.from(PurchaseOrders)
      const delayed = (await Promise.all(orders.map(orderStatusRow))).filter(r => r.delayed).length
      const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)
      const receipts = await SELECT.from(GoodsReceipts).where({ receivedOn: { '>=': since } })
      return {
        requestsSubmitted: count('SUBMITTED'), requestsApproved: count('APPROVED'),
        requestsRejected: count('REJECTED'), requestsOrdered: count('ORDERED'),
        pendingValue: round2(requests.filter(r => r.status === 'SUBMITTED').reduce((s, r) => s + Number(r.totalAmount), 0)),
        openOrders: orders.filter(o => OPEN_ORDER.includes(o.status)).length,
        delayedOrders: delayed, receiptsLast30Days: receipts.length
      }
    })

    // ---------- Contract seam 3: proposals are executed by a person, with their identity ----------
    const proposalOf = async req => {
      const p = await SELECT.one.from(AIRecommendations, req.data.proposalId)
      if (!p || p.kind !== 'ACTION_PROPOSAL') return req.reject(404, 'Proposal not found')
      const pr = await SELECT.one.from(PurchaseRequests, p.request_ID)
      if (!pr) return req.reject(404, 'Purchase request not found')
      const approver = pr.approver_ID && await SELECT.one.from(Employees, pr.approver_ID)
      if (approver?.userId !== req.user.id) return req.reject(403, 'Only the assigned approver may decide this request')
      return { p, pr }
    }

    this.on('confirmProposal', async req => {
      const { p, pr } = await proposalOf(req)
      if (p.status === 'CONFIRMED') return req.reject(409, 'Proposal is already CONFIRMED')
      if (p.status === 'DISMISSED') return req.reject(409, 'Proposal is already DISMISSED')
      const payload = JSON.parse(p.payload ?? '{}')
      const result = await decideRequest(req, pr.ID, payload.decision, payload.comment)
      await UPDATE(AIRecommendations, p.ID).with({ status: 'CONFIRMED' })
      await audit(req, 'CONFIRM_PROPOSAL', 'AIRecommendation', p.ID, payload.decision)
      return result
    })

    this.on('dismissProposal', async req => {
      const { p } = await proposalOf(req)
      if (p.status === 'DISMISSED') return req.reject(409, 'Proposal is already DISMISSED')
      await UPDATE(AIRecommendations, p.ID).with({ status: 'DISMISSED' })
      await audit(req, 'DISMISS_PROPOSAL', 'AIRecommendation', p.ID)
      return 'dismissed'
    })

    return super.init()
  }
}
