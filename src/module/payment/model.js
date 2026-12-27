import { ObjectId } from "mongodb";
import { getDB, getMongoClient } from "../../config/db.js";

function paymentCollection() {
    return getDB().collection("payments");
}

function bookingCollection() {
    return getDB().collection("bookings");
}

let indexesEnsured = false;

/**
 * Idempotent indexes on payments:
 * - At most one `paid` payment per bookingId (prevents duplicate charges/verifications).
 * - At most one active `pending` payment per bookingId (prevents concurrent checkout races).
 * - Unique stripeCheckoutSessionId when present.
 */
async function hasDuplicatePaymentKeys(collection, match, groupField) {
    const duplicates = await collection
        .aggregate([
            { $match: match },
            { $group: { _id: `$${groupField}`, n: { $sum: 1 } } },
            { $match: { _id: { $ne: null }, n: { $gt: 1 } } },
            { $group: { _id: null, duplicateGroups: { $sum: 1 } } },
        ])
        .toArray();
    return (duplicates[0]?.duplicateGroups || 0) > 0;
}

export async function ensurePaymentIndexes() {
    if (indexesEnsured) return;
    const collection = paymentCollection();

    // Pre-flight duplicate check: on a database that already contains records
    // violating a partial-unique rule, createIndex would throw and (via
    // databaseMiddleware) fail every request. Detect that first, skip only the
    // offending unique index, log loudly, and keep serving traffic. The
    // controller's atomic conditional updates still prevent duplicates.
    const [paidDuplicates, pendingDuplicates, sessionDuplicates] = await Promise.all([
        hasDuplicatePaymentKeys(collection, { paymentStatus: "paid" }, "bookingId"),
        hasDuplicatePaymentKeys(collection, { paymentStatus: "pending" }, "bookingId"),
        hasDuplicatePaymentKeys(collection, { stripeCheckoutSessionId: { $type: "string" } }, "stripeCheckoutSessionId"),
    ]);

    const indexSpecs = [
        {
            keys: { bookingId: 1 },
            options: {
                unique: true,
                name: "uniq_paid_booking",
                partialFilterExpression: { paymentStatus: "paid" },
            },
            skip: paidDuplicates,
            label: "uniq_paid_booking (duplicate paid payments exist)",
        },
        {
            keys: { bookingId: 1 },
            options: {
                unique: true,
                name: "uniq_pending_booking",
                partialFilterExpression: { paymentStatus: "pending" },
            },
            skip: pendingDuplicates,
            label: "uniq_pending_booking (duplicate pending payments exist)",
        },
        {
            keys: { stripeCheckoutSessionId: 1 },
            options: {
                unique: true,
                name: "uniq_stripe_session",
                partialFilterExpression: { stripeCheckoutSessionId: { $type: "string" } },
            },
            skip: sessionDuplicates,
            label: "uniq_stripe_session (duplicate checkout session ids exist)",
        },
        { keys: { customerId: 1, createdAt: -1 }, options: {} },
        { keys: { managerId: 1, createdAt: -1 }, options: {} },
        { keys: { paymentStatus: 1, createdAt: -1 }, options: {} },
    ];

    for (const spec of indexSpecs) {
        if (spec.skip) {
            console.error(
                `Payment index skipped: ${spec.label}. Resolve duplicates manually; creating it would fail.`
            );
            continue;
        }
        try {
            await collection.createIndex(spec.keys, spec.options);
        } catch (error) {
            // Tolerate a duplicate-key race between the pre-check and creation;
            // any other failure is a real initialization error.
            if (error?.code === 11000 && spec.options?.unique) {
                console.error(`Payment index skipped after race: ${spec.label}.`, error.message);
                continue;
            }
            throw error;
        }
    }
    indexesEnsured = true;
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

export function getPaymentBySessionIdFromDB(stripeCheckoutSessionId) {
    return paymentCollection().findOne({ stripeCheckoutSessionId });
}

export function getPaidPaymentByBookingIdFromDB(bookingId) {
    return paymentCollection().findOne({ bookingId, paymentStatus: "paid" });
}

export function getPendingPaymentByBookingIdFromDB(bookingId) {
    return paymentCollection().findOne({ bookingId, paymentStatus: "pending" });
}

export function getLatestPaymentByBookingIdFromDB(bookingId) {
    return paymentCollection().findOne({ bookingId }, { sort: { createdAt: -1 } });
}

export function insertPendingPaymentInDB(paymentData) {
    return paymentCollection().insertOne(paymentData);
}

export function attachCheckoutSessionToPaymentInDB(paymentId, stripeCheckoutSessionId) {
    return paymentCollection().updateOne(
        { _id: new ObjectId(paymentId), paymentStatus: "pending" },
        { $set: { stripeCheckoutSessionId, updatedAt: new Date() } }
    );
}

export function markPendingPaymentFailedInDB(paymentId, stripePaymentStatus, failureReason) {
    return paymentCollection().updateOne(
        { _id: new ObjectId(paymentId), paymentStatus: "pending" },
        {
            $set: {
                paymentStatus: "failed",
                ...(stripePaymentStatus ? { stripePaymentStatus } : {}),
                ...(failureReason ? { failureReason } : {}),
                updatedAt: new Date(),
            },
        }
    );
}

export function getBookingsInfoByIdsFromDB(ids) {
    if (!ids.length) return Promise.resolve([]);
    const validIds = ids.filter((id) => /^[0-9a-fA-F]{24}$/.test(String(id)));
    if (!validIds.length) return Promise.resolve([]);
    return bookingCollection()
        .find(
            { _id: { $in: validIds.map((id) => new ObjectId(id)) } },
            {
                projection: {
                    packageSnapshot: 1,
                    eventDate: 1,
                    eventType: 1,
                    guestCount: 1,
                    status: 1,
                    paymentStatus: 1,
                    totalAmount: 1,
                    currency: 1,
                },
            }
        )
        .toArray();
}

/**
 * Atomically marks a pending Payment as `paid` and its completed Booking's
 * `paymentStatus` as `paid` (preserving booking.status === "completed").
 * Uses a MongoDB multi-document transaction when supported by the deployment;
 * falls back to conditional atomic updates + rollback on standalone servers.
 */
export async function markPaymentAndBookingPaidInDB({
    paymentId,
    bookingId,
    stripePaymentStatus,
    stripePaymentIntentId,
    paymentMethod,
    customerEmail,
    paidAt,
}) {
    const payments = paymentCollection();
    const bookings = bookingCollection();
    const paymentFilter = { _id: new ObjectId(paymentId), paymentStatus: "pending" };
    const paymentUpdate = {
        $set: {
            paymentStatus: "paid",
            stripePaymentStatus,
            stripePaymentIntentId,
            paymentMethod,
            customerEmail,
            paidAt,
            updatedAt: paidAt,
        },
    };
    const bookingFilter = {
        _id: new ObjectId(bookingId),
        status: "completed",
        paymentStatus: { $ne: "paid" },
    };
    const bookingUpdate = {
        $set: {
            paymentStatus: "paid",
            updatedAt: paidAt,
        },
    };

    const client = getMongoClient();
    if (client) {
        const session = client.startSession();
        try {
            let outcome = null;
            await session.withTransaction(async () => {
                const pRes = await payments.updateOne(paymentFilter, paymentUpdate, { session });
                if (pRes.matchedCount === 0) {
                    outcome = { conflict: "payment_not_pending" };
                    return;
                }
                const bRes = await bookings.updateOne(bookingFilter, bookingUpdate, { session });
                if (bRes.matchedCount === 0) {
                    const err = new Error("Booking is no longer eligible for payment");
                    err.code = "BOOKING_NOT_ELIGIBLE";
                    throw err;
                }
                outcome = { updated: true };
            });
            return outcome;
        } catch (err) {
            // Standalone MongoDB instances (without replica set) reject transactions
            // with code 20 / IllegalOperation; fall back to conditional atomic updates.
            const msg = err?.message || "";
            const isUnsupportedTx =
                err?.code === 20 ||
                msg.includes("Transaction numbers are only allowed on a replica set") ||
                msg.includes("sessions are not supported");
            if (!isUnsupportedTx) {
                throw err;
            }
        } finally {
            await session.endSession();
        }
    }

    // Fallback conditional atomic updates with explicit compensation if booking update fails.
    const pRes = await payments.updateOne(paymentFilter, paymentUpdate);
    if (pRes.matchedCount === 0) {
        return { conflict: "payment_not_pending" };
    }
    try {
        const bRes = await bookings.updateOne(bookingFilter, bookingUpdate);
        if (bRes.matchedCount === 0) {
            await payments.updateOne(
                { _id: new ObjectId(paymentId), paymentStatus: "paid" },
                { $set: { paymentStatus: "pending", updatedAt: new Date() }, $unset: { paidAt: "" } }
            );
            const err = new Error("Booking is no longer eligible for payment");
            err.code = "BOOKING_NOT_ELIGIBLE";
            throw err;
        }
        return { updated: true };
    } catch (err) {
        if (err?.code !== "BOOKING_NOT_ELIGIBLE") {
            await payments.updateOne(
                { _id: new ObjectId(paymentId), paymentStatus: "paid" },
                { $set: { paymentStatus: "pending", updatedAt: new Date() }, $unset: { paidAt: "" } }
            ).catch(() => {});
        }
        throw err;
    }
}
