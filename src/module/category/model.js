import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";

function categoryCollection() {
    return getDB().collection("categories");
}

export function createCategoryInDB(categoryData) {
    return categoryCollection().insertOne(categoryData);
}

export function getActiveCategoriesFromDB() {
    return categoryCollection().find({ isActive: true }).sort({ name: 1 }).toArray();
}

export function getAllCategoriesFromDB() {
    return categoryCollection().find().sort({ createdAt: -1 }).toArray();
}

export function getCategoriesByIdsFromDB(ids) {
    if (!ids.length) return Promise.resolve([]);
    return categoryCollection()
        .find({ _id: { $in: ids.map((id) => new ObjectId(id)) } })
        .toArray();
}

export function getCategoryByIdFromDB(id) {
    return categoryCollection().findOne({ _id: new ObjectId(id) });
}

export function getCategoryByNameFromDB(name, excludeId = null) {
    const filter = { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") };
    if (excludeId) {
        filter._id = { $ne: new ObjectId(excludeId) };
    }
    return categoryCollection().findOne(filter);
}

export function updateCategoryInDB(id, updateData) {
    return categoryCollection().updateOne(
        { _id: new ObjectId(id) },
        { $set: updateData }
    );
}

export function deleteCategoryFromDB(id) {
    return categoryCollection().deleteOne({ _id: new ObjectId(id) });
}
