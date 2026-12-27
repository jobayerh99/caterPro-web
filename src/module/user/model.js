import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";

function userCollection() {
    return getDB().collection("user");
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
