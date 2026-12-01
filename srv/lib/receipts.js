import cds from '@sap/cds';

const db = cds.entities('smartprocure');

/** Orders in these states still accept goods receipts. */
export const OPEN_ORDER = ['CREATED', 'CONFIRMED'];

/**
 * Add a received quantity to a PO item; close the delivery when every item is complete.
 * Used by local and S/4 receipts, so the "complete -> DELIVERED" rule exists once.
 */
export async function applyReceipt(orderId, itemId, qty) {
    await UPDATE(db.PurchaseOrderItems, itemId).with({ receivedQty: { '+=': Number(qty) } });
    const items = await SELECT.from(db.PurchaseOrderItems).where({ order_ID: orderId });
    if (items.length && items.every(i => Number(i.receivedQty) >= Number(i.quantity)))
        await UPDATE(db.PurchaseOrders, orderId).with({ status: 'DELIVERED', deliveryStatus: 'DELIVERED' });
}
