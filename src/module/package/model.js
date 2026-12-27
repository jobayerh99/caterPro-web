import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";

function packageCollection() {
    return getDB().collection("packages");
}

export function createPackageInDB(packageData) {
    return packageCollection().insertOne(packageData);
}

export function getPackagesByManagerFromDB(managerId) {
    return packageCollection().find({ managerId }).sort({ createdAt: -1 }).toArray();
}

export function getPackageByIdFromDB(id) {
    return packageCollection().findOne({ _id: new ObjectId(id) });
}

// Ownership is enforced in the query itself: a package that belongs to a
// different manager simply does not match, so it cannot be read or changed.
export function getOwnPackageFromDB(id, managerId) {
    return packageCollection().findOne({ _id: new ObjectId(id), managerId });
}

export function updatePackageInDB(id, managerId, updateData) {
    return packageCollection().updateOne(
        { _id: new ObjectId(id), managerId },
        { $set: updateData }
    );
}

export function updatePackageAvailabilityInDB(id, managerId, isAvailable) {
    return packageCollection().updateOne(
        { _id: new ObjectId(id), managerId },
        { $set: { isAvailable, updatedAt: new Date() } }
    );
}

export function deletePackageInDB(id, managerId) {
    return packageCollection().deleteOne({ _id: new ObjectId(id), managerId });
}

// --- Public discovery (Phase 5) ---
// Visibility is enforced in the MongoDB filter passed by the controller:
// isAvailable + managerId in authorized-manager set + categoryId in
// active-category set. Filtering/sorting/pagination all happen in MongoDB.

export function getManagerIdsFromDB() {
    return getDB().collection("user")
        .find({ role: "manager", isActive: { $ne: false } }, { projection: { _id: 1 } })
        .toArray()
        .then((users) => users.map((u) => String(u._id)));
}

export function getManagerPublicInfoFromDB(managerId) {
    return getDB().collection("user").findOne(
        { _id: new ObjectId(managerId), role: "manager", isActive: { $ne: false } },
        { projection: { name: 1, image: 1 } }
    );
}

export function getPublicPackagesFromDB(filter, sort, skip, limit) {
    return packageCollection().find(filter).sort(sort).skip(skip).limit(limit).toArray();
}

export function countPublicPackagesFromDB(filter) {
    return packageCollection().countDocuments(filter);
}

export function getFeaturedPackagesFromDB(filter, limit = 8) {
    // Deterministic rule: newest publicly available packages first
    // (createdAt desc, _id desc as a stable tie-breaker). No fabricated
    // "featured" flag or statistics are involved.
    return packageCollection().find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit).toArray();
}

// --- Admin moderation (Phase 8) ---

export function getAdminPackagesFromDB(filter, skip, limit) {
    return packageCollection().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray();
}

export function countAdminPackagesFromDB(filter) {
    return packageCollection().countDocuments(filter);
}

export function updatePackageByIdInDB(id, updateData) {
    return packageCollection().updateOne(
        { _id: new ObjectId(id) },
        { $set: updateData }
    );
}

export function deletePackageByIdFromDB(id) {
    return packageCollection().deleteOne({ _id: new ObjectId(id) });
}

export function countPackagesByCategoryIdFromDB(categoryId) {
    return packageCollection().countDocuments({ categoryId });
}

export function getPackageCountsByCategoryFromDB() {
    return packageCollection()
        .aggregate([{ $group: { _id: "$categoryId", count: { $sum: 1 } } }])
        .toArray();
}

// Bookings arrive in Phase 6. Checking the (possibly empty) collection now
// keeps deletion safe later: referenced packages are never hard-deleted.
export function countBookingsByPackageIdFromDB(packageId) {
    return getDB().collection("bookings").countDocuments({ packageId });
}
