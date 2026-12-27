import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";

function bookingCollection() {
    return getDB().collection("bookings");
}

// Indexes are created idempotently; called from databaseMiddleware after
// the connection is ready so both local and serverless runs benefit.
export async function ensureBookingIndexes() {
    const collection = bookingCollection();
    await Promise.all([
        collection.createIndex({ customerId: 1 }),
        collection.createIndex({ managerId: 1 }),
        collection.createIndex({ packageId: 1 }),
        collection.createIndex({ status: 1 }),
        collection.createIndex({ eventDate: 1 }),
    ]);
}

export function createBookingInDB(bookingData) {
    return bookingCollection().insertOne(bookingData);
}

export function getBookingsByCustomerFromDB(customerId, status, skip, limit) {
    const filter = { customerId };
    if (status) filter.status = status;
    return bookingCollection()
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray();
}

export function countBookingsByCustomerFromDB(customerId, status) {
    const filter = { customerId };
    if (status) filter.status = status;
    return bookingCollection().countDocuments(filter);
}

export function getBookingsByManagerFromDB(managerId, status, skip, limit) {
    const filter = { managerId };
    if (status) filter.status = status;
    return bookingCollection()
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray();
}

export function countBookingsByManagerFromDB(managerId, status) {
    const filter = { managerId };
    if (status) filter.status = status;
    return bookingCollection().countDocuments(filter);
}

export function getAdminBookingsFromDB(filter, skip, limit) {
    return bookingCollection()
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray();
}

export function countAdminBookingsFromDB(filter) {
    return bookingCollection().countDocuments(filter);
}

export function getBookingByIdFromDB(id) {
    return bookingCollection().findOne({ _id: new ObjectId(id) });
}

export function getDuplicatePendingBookingFromDB(customerId, packageId, eventDate) {
    return bookingCollection().findOne({
        customerId,
        packageId,
        eventDate,
        status: "pending",
    });
}

// Atomic conditional transitions: the expected current status is part of
// the filter, so concurrent conflicting updates can only match once.
export function updateBookingStatusForCustomerFromDB(id, customerId, fromStatus, updateData) {
    return bookingCollection().updateOne(
        { _id: new ObjectId(id), customerId, status: fromStatus },
        { $set: updateData }
    );
}

export function updateBookingStatusForManagerFromDB(id, managerId, fromStatus, updateData) {
    return bookingCollection().updateOne(
        { _id: new ObjectId(id), managerId, status: fromStatus },
        { $set: updateData }
    );
}

// Batch-fetch public profile fields for a set of user ids (no N+1 queries).
export function getUsersPublicInfoFromDB(ids) {
    if (!ids.length) return Promise.resolve([]);
    return getDB().collection("user")
        .find(
            { _id: { $in: ids.map((id) => new ObjectId(id)) } },
            { projection: { name: 1, email: 1, image: 1 } }
        )
        .toArray();
}
