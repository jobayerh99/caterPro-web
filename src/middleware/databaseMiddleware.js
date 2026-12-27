import { connectDB } from "../config/db.js";
import { ensureBookingIndexes } from "../module/booking/model.js";

export async function databaseMiddleware(req, res, next) {
    try {
        await connectDB();
        // Idempotent index creation for the bookings collection.
        await ensureBookingIndexes();
        next();
    } catch (error) {
        console.error("MongoDB connection error:", error);
        res.status(500).json({
            message: "Database connection failed",
        });
    }
}
