import cds from '@sap/cds';
import { audit, nextNumber, round2, today } from './lib/common.js';
import { applyReceipt, OPEN_ORDER } from './lib/receipts.js';
import { syncFromS4 as runS4Sync } from './integrations/s4-sync.js';

const db = cds.entities('smartprocure');
const { PurchaseRequests, GoodsReceipts } = cds.entities('ProcurementService');
const { SELECT } = cds.ql;

const DAY = 864e5;
const PRIVILEGED = ['Manager', 'ProcurementOfficer', 'Administrator'];

const daysBetween = (from, to = today()) =>
    Math.max(0, Math.floor((new Date(to) - new Date(from)) / DAY));

const isPrivileged = req => PRIVILEGED.some(r => req.user.is(r));

const parseJson = text => {
    try { return JSON.parse(text ?? '{}'); } catch { return null; }
};

async function employeeFor(req) {
    return SELECT.one.from(db.Employees).where({ userId: req.user.id });
}

/** US-03 rulebook, reused by the bound actions and by confirmProposal. */
async function decideRequest(req, ID, decision, comment) {
    if (!['APPROVED', 'REJECTED'].includes(decision))
        return req.reject(400, 'Decision must be APPROVED or REJECTED');
    if (decision === 'REJECTED' && !comment)
        return req.reject(400, 'A comment is mandatory when rejecting a request');

    const pr = await SELECT.one.from(db.PurchaseRequests, ID);
    if (!pr) return req.reject(404, 'Purchase request not found');
    if (pr.status !== 'SUBMITTED')
        return req.reject(409, `Request is ${pr.status}; only SUBMITTED requests can be decided`);

    const [approver, requester] = await Promise.all([
        SELECT.one.from(db.Employees, pr.approver_ID),
        SELECT.one.from(db.Employees, pr.requester_ID)
    ]);
    if (approver?.userId !== req.user.id)
        return req.reject(403, 'Only the assigned approver may decide this request');
    if (requester?.userId === req.user.id)
        return req.reject(403, 'You cannot decide your own request');
    if (decision === 'APPROVED' && Number(pr.totalAmount) > Number(approver.approvalLimit))
        return req.reject(400, `Amount ${pr.totalAmount} exceeds your approval limit ${approver.approvalLimit}`);

    const changed = await UPDATE(db.PurchaseRequests).set({ status: decision }).where({ ID, status: 'SUBMITTED' });
    if (!changed) return req.reject(409, 'The request was decided by someone else');

    await INSERT.into(db.PurchaseApprovals).entries({
        request_ID: ID,
        approver_ID: approver.ID,
        decision,
        comment: comment ?? null,
        decidedAt: new Date().toISOString()
    });
    await audit(req, decision, 'PurchaseRequest', pr.requestNo, comment ?? '');
    return SELECT.one.from(db.PurchaseRequests, ID);
}

async function supplierName(supplierId) {
    if (!supplierId) return null;
    const s = await SELECT.one.from(db.Suppliers, supplierId);
    return s?.name ?? null;
}

async function buildOrderStatus(po) {
    const [supplier, items] = await Promise.all([
        supplierName(po.supplier_ID),
        SELECT.from(db.PurchaseOrderItems).where({ order_ID: po.ID })
    ]);
    const ordered = items.reduce((s, i) => s + Number(i.quantity || 0), 0);
    const received = items.reduce((s, i) => s + Number(i.receivedQty || 0), 0);
    const open = OPEN_ORDER.includes(po.status);
    const late = open && po.promisedDate && String(po.promisedDate).slice(0, 10) < today();
    return {
        poNumber: po.poNumber,
        supplier,
        status: po.status,
        deliveryStatus: po.deliveryStatus,
        promisedDate: po.promisedDate,
        totalAmount: po.totalAmount,
        receivedPercent: ordered ? round2((received / ordered) * 100) : 0,
        delayed: !!late,
        delayDays: late ? daysBetween(po.promisedDate) : 0
    };
}

export default class ProcurementService extends cds.ApplicationService {
    async init() {

        // ---------- US-01: create a purchase request ----------
        this.before('CREATE', PurchaseRequests, async req => {
            const r = req.data;
            const me = await employeeFor(req);
            if (!me) return req.reject(400, `No employee record for user ${req.user.id}`);
            if (!r.items?.length) return req.reject(400, 'A purchase request needs at least one item');

            let total = 0;
            for (const [i, it] of r.items.entries()) {
                const m = it.material_ID && await SELECT.one.from(db.Materials, it.material_ID);
                if (it.material_ID && !m) return req.reject(400, `Item ${i + 1}: unknown material`);

                const qty = Number(it.quantity);
                if (!Number.isFinite(qty) || qty <= 0)
                    return req.reject(400, `Item ${i + 1}: quantity must be greater than 0`);
                if (!m && !it.description)
                    return req.reject(400, `Item ${i + 1}: enter a material or a description`);

                it.itemNo = (i + 1) * 10;
                if (!it.description && m) it.description = m.description;
                it.unit ??= m?.baseUnit ?? 'EA';
                it.estimatedPrice ??= m?.standardPrice ?? 0;

                const price = Number(it.estimatedPrice);
                if (!Number.isFinite(price) || price < 0)
                    return req.reject(400, `Item ${i + 1}: estimated price must not be negative`);

                it.netAmount = round2(qty * price);
                total += it.netAmount;
            }

            // duplicate detection: the same person submitting the same title twice
            const open = await SELECT.from(db.PurchaseRequests)
                .columns('requestNo', 'title')
                .where({ requester_ID: me.ID, status: 'SUBMITTED' });
            const dup = open.find(o => o.title.trim().toLowerCase() === (r.title ?? '').trim().toLowerCase());
            if (dup) return req.reject(409, `Duplicate request: ${dup.requestNo} already has the title "${dup.title}"`);

            const all = await SELECT.from(db.PurchaseRequests).columns('requestNo');
            r.requestNo = nextNumber(`PR-${new Date().getFullYear()}-`, 4, all.map(x => x.requestNo));
            Object.assign(r, {
                requester_ID: me.ID,
                department_ID: me.department_ID,
                approver_ID: me.manager_ID,
                status: 'SUBMITTED',
                currency_code: 'INR',
                totalAmount: round2(total)
            });
        });
        this.after('CREATE', PurchaseRequests, (_, req) =>
            audit(req, 'CREATE', 'PurchaseRequest', req.data.requestNo, `total ${req.data.totalAmount}`));

        // ---------- US-03: approve / reject ----------
        const decide = decision => req =>
            decideRequest(req, req.params[0].ID, decision, req.data.comment?.trim());
        this.on('approveRequest', PurchaseRequests, decide('APPROVED'));
        this.on('rejectRequest', PurchaseRequests, decide('REJECTED'));

        // ---------- US-04: purchase order from an approved request + chosen quotation ----------
        this.on('createPurchaseOrder', PurchaseRequests, async req => {
            const { ID } = req.params[0];
            const quotationId = req.data.quotation;
            if (!quotationId) return req.reject(400, 'A quotation is required');

            const pr = await SELECT.one.from(db.PurchaseRequests, ID);
            if (!pr) return req.reject(404, 'Purchase request not found');
            if (pr.status !== 'APPROVED')
                return req.reject(409, `Request is ${pr.status}; only APPROVED requests can become orders`);

            const q = await SELECT.one.from(db.SupplierQuotations, quotationId);
            if (!q || q.request_ID !== ID)
                return req.reject(400, 'The quotation does not belong to this request');
            if (q.validUntil && String(q.validUntil).slice(0, 10) < today())
                return req.reject(400, `Quotation ${q.quotationNo} expired on ${q.validUntil}`);

            const sup = q.supplier_ID && await SELECT.one.from(db.Suppliers, q.supplier_ID);
            if (!sup) return req.reject(400, 'The quotation has no supplier');
            if (sup.state !== 'ACTIVE')
                return req.reject(400, `Supplier ${sup.name} is ${sup.state}`);

            const qItems = await SELECT.from(db.SupplierQuotationItems).where({ quotation_ID: q.ID });
            if (!qItems.length) return req.reject(400, `Quotation ${q.quotationNo} has no items`);

            const all = await SELECT.from(db.PurchaseOrders).columns('poNumber');
            const highest = all.reduce((m, x) => Math.max(m, Number(x.poNumber) || 0), 4500000000);
            const poNumber = String(highest + 1);
            const promised = new Date(Date.now() + (Number(q.deliveryDays) || 14) * DAY).toISOString().slice(0, 10);

            const po = {
                poNumber,
                request_ID: ID,
                supplier_ID: q.supplier_ID,
                status: 'CREATED',
                orderDate: today(),
                promisedDate: promised,
                currency_code: q.currency_code ?? 'INR',
                totalAmount: q.totalAmount ?? round2(qItems.reduce((s, x) => s + Number(x.netAmount || 0), 0)),
                items: qItems.map((x, i) => ({
                    itemNo: (i + 1) * 10,
                    material_ID: x.material_ID,
                    quantity: x.quantity,
                    unitPrice: x.unitPrice,
                    netAmount: x.netAmount ?? round2(Number(x.quantity) * Number(x.unitPrice))
                }))
            };

            await INSERT.into(db.PurchaseOrders).entries(po);
            await UPDATE(db.PurchaseRequests, ID).set({ status: 'ORDERED' });
            await audit(req, 'CREATE_PO', 'PurchaseOrder', poNumber, `from ${pr.requestNo} / ${q.quotationNo}`);
            return SELECT.one.from(db.PurchaseOrders, po.ID);
        });

        // ---------- US-05: goods receipts ----------
        this.before('CREATE', GoodsReceipts, async req => {
            const g = req.data;
            const qty = Number(g.quantity);
            if (!Number.isFinite(qty) || qty <= 0) return req.reject(400, 'Quantity must be greater than 0');

            const [item, order] = await Promise.all([
                SELECT.one.from(db.PurchaseOrderItems, g.item_ID),
                SELECT.one.from(db.PurchaseOrders, g.order_ID)
            ]);
            if (!item || !order) return req.reject(400, 'Unknown purchase order or item');
            if (item.order_ID !== order.ID) return req.reject(400, 'The item does not belong to this purchase order');
            if (!OPEN_ORDER.includes(order.status))
                return req.reject(409, `Order ${order.poNumber} is ${order.status}; no more receipts possible`);
            if (Number(item.receivedQty) + qty > Number(item.quantity))
                return req.reject(409, `Over-delivery: ordered ${item.quantity}, already received ${item.receivedQty}`);

            const all = await SELECT.from(db.GoodsReceipts).columns('grNumber');
            g.grNumber = nextNumber(`GR-${new Date().getFullYear()}-`, 4, all.map(x => x.grNumber));
            g.receivedOn ??= today();
            g.receivedBy = req.user.id;
            g.source = 'LOCAL';
        });
        this.after('CREATE', GoodsReceipts, async (_, req) => {
            const g = req.data; // includes the fields the before handler added
            await applyReceipt(g.order_ID, g.item_ID, g.quantity);
            await audit(req, 'GOODS_RECEIPT', 'GoodsReceipt', g.grNumber, `qty ${g.quantity}`);
        });

        // ---------- US-06: S/4HANA synchronisation ----------
        this.on('syncFromS4', req => runS4Sync(req));

        // ---------- seam for the supplier portal ----------
        this.on('updateDeliveryStatus', async req => {
            const { poNumber, deliveryStatus, promisedDate } = req.data;
            if (!poNumber || !deliveryStatus)
                return req.reject(400, 'poNumber and deliveryStatus are required');

            const po = await SELECT.one.from(db.PurchaseOrders).where({ poNumber });
            if (!po) return req.reject(404, `Purchase order ${poNumber} not found`);

            const data = { deliveryStatus };
            if (promisedDate) data.promisedDate = promisedDate;
            await UPDATE(db.PurchaseOrders, po.ID).with(data);
            await audit(req, 'UPDATE_DELIVERY', 'PurchaseOrder', po.poNumber, `${po.deliveryStatus ?? ''} -> ${deliveryStatus}`);
            return `${po.poNumber}: ${deliveryStatus}`;
        });

        // ---------- agent seam: a person confirms or dismisses a proposal ----------
        this.on('confirmProposal', async req => {
            const { proposalId } = req.data;
            const proposal = await SELECT.one.from(db.AIRecommendations, proposalId);
            if (!proposal || proposal.kind !== 'ACTION_PROPOSAL')
                return req.reject(404, 'Action proposal not found');
            if (proposal.status !== 'PENDING')
                return req.reject(409, `Proposal is already ${proposal.status}`);

            const payload = parseJson(proposal.payload);
            if (!payload) return req.reject(400, 'Proposal payload is not valid JSON');
            if (!['APPROVED', 'REJECTED'].includes(payload.decision))
                return req.reject(400, 'Proposal decision must be APPROVED or REJECTED');
            if (!proposal.request_ID) return req.reject(400, 'Proposal has no purchase request');

            await decideRequest(req, proposal.request_ID, payload.decision, payload.comment);
            await UPDATE(db.AIRecommendations, proposalId).with({ status: 'CONFIRMED' });
            await audit(req, 'CONFIRM_PROPOSAL', 'AIRecommendation', proposalId, payload.decision);
            return SELECT.one.from(db.PurchaseRequests, proposal.request_ID);
        });

        this.on('dismissProposal', async req => {
            const { proposalId } = req.data;
            const proposal = await SELECT.one.from(db.AIRecommendations, proposalId);
            if (!proposal || proposal.kind !== 'ACTION_PROPOSAL')
                return req.reject(404, 'Action proposal not found');
            if (proposal.status !== 'PENDING')
                return req.reject(409, `Proposal is already ${proposal.status}`);

            await UPDATE(db.AIRecommendations, proposalId).with({ status: 'DISMISSED' });
            await audit(req, 'DISMISS_PROPOSAL', 'AIRecommendation', proposalId);
            return 'dismissed';
        });

        // ---------- read functions used by the dashboard and the MCP tools ----------
        this.on('requestStatus', async req => {
            const requestNo = String(req.data.requestNo ?? '').trim();
            if (!requestNo) return req.reject(400, 'requestNo is required');

            const pr = await SELECT.one.from(db.PurchaseRequests).where({ requestNo });
            if (!pr) return req.reject(404, `Purchase request ${requestNo} not found`);

            if (!isPrivileged(req)) {
                const me = await employeeFor(req);
                if (me?.ID !== pr.requester_ID)
                    return req.reject(404, `Purchase request ${requestNo} not found`);
            }

            const [requester, department, approval] = await Promise.all([
                pr.requester_ID && SELECT.one.from(db.Employees, pr.requester_ID),
                pr.department_ID && SELECT.one.from(db.Departments, pr.department_ID),
                SELECT.one.from(db.PurchaseApprovals)
                    .where({ request_ID: pr.ID })
                    .orderBy({ decidedAt: 'desc' })
            ]);
            const decider = approval?.approver_ID && await SELECT.one.from(db.Employees, approval.approver_ID);

            return {
                requestNo: pr.requestNo,
                title: pr.title,
                status: pr.status,
                requester: requester?.name ?? null,
                department: department?.name ?? null,
                totalAmount: pr.totalAmount,
                latestDecision: approval?.decision ?? null,
                latestComment: approval?.comment ?? null,
                decidedBy: decider?.name ?? null,
                decidedAt: approval?.decidedAt ?? null
            };
        });

        this.on('pendingApprovals', async req => {
            const me = await employeeFor(req);
            if (!me) return req.reject(404, `No employee record for user ${req.user.id}`);

            const rows = await SELECT.from(db.PurchaseRequests)
                .where({ approver_ID: me.ID, status: 'SUBMITTED' })
                .orderBy('createdAt');

            const ids = [...new Set(rows.map(r => r.requester_ID).filter(Boolean))];
            const people = ids.length
                ? await SELECT.from(db.Employees).where({ ID: { in: ids } })
                : [];
            const names = new Map(people.map(p => [p.ID, p.name]));

            return rows.map(r => ({
                ID: r.ID,
                requestNo: r.requestNo,
                title: r.title,
                requester: names.get(r.requester_ID) ?? null,
                totalAmount: r.totalAmount,
                neededBy: r.neededBy,
                ageDays: r.createdAt ? daysBetween(r.createdAt) : 0
            }));
        });

        this.on('orderStatus', async req => {
            const poNumber = String(req.data.poNumber ?? '').trim();
            if (!poNumber) return req.reject(400, 'poNumber is required');

            const po = await SELECT.one.from(db.PurchaseOrders).where({ poNumber });
            if (!po) return req.reject(404, `Purchase order ${poNumber} not found`);
            return buildOrderStatus(po);
        });

        this.on('delayedOrders', async () => {
            const orders = await SELECT.from(db.PurchaseOrders)
                .where({ status: { in: OPEN_ORDER } });
            const late = orders.filter(o => o.promisedDate && String(o.promisedDate).slice(0, 10) < today());
            const result = await Promise.all(late.map(buildOrderStatus));
            return result.sort((a, b) => b.delayDays - a.delayDays);
        });

        this.on('summary', async () => {
            const requests = await SELECT.from(db.PurchaseRequests).columns('status', 'totalAmount');
            const orders = await SELECT.from(db.PurchaseOrders).columns('status', 'promisedDate');
            const open = orders.filter(o => OPEN_ORDER.includes(o.status));
            const delayed = open.filter(o => o.promisedDate && String(o.promisedDate).slice(0, 10) < today());
            const since = new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10);
            const receipts = await SELECT.from(db.GoodsReceipts)
                .where({ receivedOn: { '>=': since } })
                .columns('ID');

            const byStatus = status => requests.filter(r => r.status === status);
            return {
                requestsSubmitted: byStatus('SUBMITTED').length,
                requestsApproved: byStatus('APPROVED').length,
                requestsRejected: byStatus('REJECTED').length,
                requestsOrdered: byStatus('ORDERED').length,
                pendingValue: round2(byStatus('SUBMITTED').reduce((s, r) => s + Number(r.totalAmount || 0), 0)),
                openOrders: open.length,
                delayedOrders: delayed.length,
                receiptsLast30Days: receipts.length
            };
        });

        return super.init();
    }
}
