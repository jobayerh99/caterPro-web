import { connectDB } from "../config/db.js";
import { ensureBookingIndexes } from "../module/booking/model.js";
import { ensurePaymentIndexes } from "../module/payment/model.js";

export async function databaseMiddleware(req, res, next) {
    try {
        await connectDB();
        // Idempotent index creation for bookings and payments collections.
        await Promise.all([ensureBookingIndexes(), ensurePaymentIndexes()]);
        next();
    } catch (error) {
        console.error("MongoDB connection error:", error);
        res.status(500).json({
            message: "Database connection failed",
        });
    }
}
