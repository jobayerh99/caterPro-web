import { connectDB } from "../config/db.js";
import { ensureBookingIndexes } from "../module/booking/model.js";
import { ensurePaymentIndexes } from "../module/payment/model.js";
import { ensureDefaultCategoriesInDB } from "../module/category/model.js";
import { ensureReviewIndexes } from "../module/review/model.js";

// Indexes are ensured once per server instance (module-level promise), not on
// every request — important for serverless invocations where app.js and the
// MongoClient are reused across requests but per-request DDL would be wasteful.
let indexesPromise;

export async function databaseMiddleware(req, res, next) {
    try {
        await connectDB();
        if (!indexesPromise) {
            indexesPromise = Promise.all([
                ensureBookingIndexes(),
                ensurePaymentIndexes(),
                // System default categories (idempotent) — runs before any
                // module route, so listing/creation always see them.
                ensureDefaultCategoriesInDB(),
                ensureReviewIndexes(),
            ]).catch((error) => {
                // Allow a later request to retry instead of caching a failure forever.
                indexesPromise = undefined;
                throw error;
            });
        }
        await indexesPromise;
        next();
    } catch (error) {
        console.error("MongoDB connection error:", error);
        res.status(500).json({
            message: "Database connection failed",
        });
    }
}
