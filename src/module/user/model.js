import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";

function userCollection() {
    return getDB().collection("user");
}

export function getUsersFilteredFromDB(filter, skip, limit) {
    return userCollection().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray();
}

export function countUsersFromDB(filter) {
    return userCollection().countDocuments(filter);
}

export function countActiveAdminsFromDB() {
    return userCollection().countDocuments({ role: "admin", isActive: { $ne: false } });
}

export function updateUserStatusInDB(id, isActive) {
    return userCollection().updateOne(
        { _id: new ObjectId(id) },
        { $set: { isActive, updatedAt: new Date() } }
    );
}

export function getAllUsersFromDB() {
    return userCollection().find().sort({ createdAt: -1 }).toArray();
}

export function getUserByIdFromDB(id) {
    return userCollection().findOne({ _id: new ObjectId(id) });
}

export function updateUserProfileInDB(id, updateData) {
    return userCollection().updateOne(
        { _id: new ObjectId(id) },
        { $set: updateData }
    );
}

export function updateUserRoleInDB(id, role) {
    return userCollection().updateOne(
        { _id: new ObjectId(id) },
        { $set: { role, updatedAt: new Date() } }
    );
}
