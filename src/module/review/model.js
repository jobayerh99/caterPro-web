import { getDB } from "../../config/db.js";

function reviewCollection() {
    return getDB().collection("reviews");
}

// One review per booking is enforced by a unique index on bookingId (the
// controller also pre-checks; the index makes concurrent duplicates safe).
export async function ensureReviewIndexes() {
    const collection = reviewCollection();
    await Promise.all([
        collection.createIndex({ bookingId: 1 }, { unique: true }),
        collection.createIndex({ packageId: 1, createdAt: -1 }),
    ]);
}

export function createReviewInDB(reviewData) {
    return reviewCollection().insertOne(reviewData);
}

export function getReviewByBookingIdFromDB(bookingId) {
    return reviewCollection().findOne({ bookingId });
}

export function getReviewsByPackageIdFromDB(packageId, limit = 20) {
    return reviewCollection()
        .find({ packageId })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
}

// Average rating + count for a package, computed in MongoDB.
export function getPackageRatingSummaryFromDB(packageId) {
    return reviewCollection()
        .aggregate([
            { $match: { packageId } },
            {
                $group: {
                    _id: null,
                    averageRating: { $avg: "$rating" },
                    reviewCount: { $sum: 1 },
                },
            },
        ])
        .toArray()
        .then((rows) => rows[0] || { averageRating: null, reviewCount: 0 });
}
