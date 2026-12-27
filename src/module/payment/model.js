import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";

// Payment records are created by the Phase 9 Stripe workflow. Until then
// this collection simply does not exist and list queries return empty.
function paymentCollection() {
    return getDB().collection("payments");
}

export function getPaymentsFromDB(filter, skip, limit) {
    return paymentCollection().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray();
}

export function countPaymentsFromDB(filter) {
    return paymentCollection().countDocuments(filter);
}

export function getPaymentByIdFromDB(id) {
    return paymentCollection().findOne({ _id: new ObjectId(id) });
}
