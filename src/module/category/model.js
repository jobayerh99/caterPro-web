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

// --- System default categories ---
// Managers must never depend on an Admin creating categories before they can
// create packages. These defaults are seeded idempotently by
// databaseMiddleware (once per server instance, before any module route runs,
// so category listing and package creation always see them — including on
// Vercel, where no startup event can be relied on). Upserts key on `name`
// (the existing identity used by the Admin APIs) with $setOnInsert, so
// existing categories — including ones an Admin later edits or deactivates —
// are never overwritten or duplicated.

export const DEFAULT_CATEGORIES = [
    { name: "Wedding Catering", slug: "wedding-catering", description: "Elegant catering for weddings, receptions and Nikah celebrations." },
    { name: "Corporate Catering", slug: "corporate-catering", description: "Office lunches, conferences, seminars and company events." },
    { name: "Birthday Catering", slug: "birthday-catering", description: "Birthday parties for kids and adults with fun, crowd-pleasing menus." },
    { name: "Anniversary Catering", slug: "anniversary-catering", description: "Anniversary dinners and intimate celebrations with loved ones." },
    { name: "Engagement Catering", slug: "engagement-catering", description: "Engagement parties and pre-wedding gatherings." },
    { name: "Family Gathering", slug: "family-gathering", description: "Relaxed family get-togethers, reunions and home-style feasts." },
    { name: "Outdoor & Picnic Catering", slug: "outdoor-picnic-catering", description: "Picnics, garden parties and open-air events." },
    { name: "Cultural & Festival Catering", slug: "cultural-festival-catering", description: "Eid, Pohela Boishakh and other cultural and festival celebrations." },
];

export async function ensureDefaultCategoriesInDB() {
    const collection = categoryCollection();

    // Unique name index makes concurrent upserts across server instances
    // safe. If pre-existing duplicate names prevent the index, log loudly
    // and continue (upserts by exact name still avoid new duplicates).
    try {
        await collection.createIndex({ name: 1 }, { unique: true });
    } catch (error) {
        console.error("ensureDefaultCategories: could not create unique name index, continuing:", error.message);
    }

    for (const category of DEFAULT_CATEGORIES) {
        try {
            await collection.updateOne(
                { name: category.name },
                {
                    $setOnInsert: {
                        name: category.name,
                        slug: category.slug,
                        description: category.description,
                        image: "",
                        isActive: true,
                        createdAt: new Date(),
                    },
                },
                { upsert: true }
            );
        } catch (error) {
            // Concurrent instance inserted the same name first (E11000) — the
            // category now exists, which is all callers require.
            if (error.code !== 11000) throw error;
        }
    }
}
