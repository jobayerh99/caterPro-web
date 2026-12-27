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

export function countPackagesByCategoryIdFromDB(categoryId) {
    return packageCollection().countDocuments({ categoryId });
}

// Bookings arrive in Phase 6. Checking the (possibly empty) collection now
// keeps deletion safe later: referenced packages are never hard-deleted.
export function countBookingsByPackageIdFromDB(packageId) {
    return getDB().collection("bookings").countDocuments({ packageId });
}
