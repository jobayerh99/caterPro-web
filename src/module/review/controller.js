import {
    createReviewInDB,
    getReviewByBookingIdFromDB,
    getReviewsByPackageIdFromDB,
    getPackageRatingSummaryFromDB,
} from "./model.js";
import { getBookingByIdFromDB, getUsersPublicInfoFromDB } from "../booking/model.js";

// Customer reviews (assignment requirement): only the owner of a COMPLETED
// booking may review it, rating integer 1–5, at most one review per booking.
// Identity/ownership come from the verified JWT + booking record — never
// from client-supplied customer/manager/package fields.

function isValidId(id) {
    return typeof id === "string" && /^[0-9a-fA-F]{24}$/.test(id);
}

function userIdOf(req) {
    return req.user.sub || req.user.id;
}

function toPublicReview(review, customerById) {
    const customer = customerById.get(String(review.customerId));
    return {
        _id: review._id,
        bookingId: review.bookingId,
        packageId: review.packageId,
        rating: review.rating,
        comment: review.comment || "",
        customerName: customer?.name || "Customer",
        createdAt: review.createdAt,
    };
}

export async function createReview(req, res) {
    try {
        const body = req.body || {};
        if (typeof body !== "object" || Array.isArray(body)) {
            return res.status(400).json({ message: "Review data is required" });
        }
        const { bookingId, rating, comment } = body;

        if (!isValidId(bookingId)) {
            return res.status(400).json({ message: "A valid bookingId is required" });
        }
        if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
            return res.status(400).json({ message: "Rating must be an integer between 1 and 5" });
        }
        if (comment !== undefined && (typeof comment !== "string" || comment.length > 500)) {
            return res.status(400).json({ message: "Comment must be text up to 500 characters" });
        }

        const booking = await getBookingByIdFromDB(bookingId);
        // Uniform 404 for missing or not-owned bookings (existence is never leaked).
        if (!booking || booking.customerId !== userIdOf(req)) {
            return res.status(404).json({ message: "Booking not found" });
        }
        if (booking.status !== "completed") {
            return res.status(409).json({ message: "Only completed bookings can be reviewed" });
        }

        const existing = await getReviewByBookingIdFromDB(bookingId);
        if (existing) {
            return res.status(409).json({ message: "This booking has already been reviewed" });
        }

        const reviewData = {
            bookingId,
            packageId: booking.packageId,
            customerId: booking.customerId,
            managerId: booking.managerId,
            rating,
            comment: typeof comment === "string" ? comment.trim() : "",
            createdAt: new Date(),
        };

        const result = await createReviewInDB(reviewData);
        const review = { _id: result.insertedId, ...reviewData };
        const customers = await getUsersPublicInfoFromDB([booking.customerId]);
        const customerById = new Map(customers.map((u) => [String(u._id), u]));

        res.status(201).json({
            success: true,
            message: "Review submitted successfully",
            review: toPublicReview(review, customerById),
        });
    } catch (error) {
        // Unique-index race: concurrent duplicate submission.
        if (error.code === 11000) {
            return res.status(409).json({ message: "This booking has already been reviewed" });
        }
        res.status(500).json({ message: "Failed to submit review", error: error.message });
    }
}

export async function getMyReviewForBooking(req, res) {
    try {
        const { bookingId } = req.params;
        if (!isValidId(bookingId)) {
            return res.status(404).json({ message: "Review not found" });
        }
        const booking = await getBookingByIdFromDB(bookingId);
        if (!booking || booking.customerId !== userIdOf(req)) {
            return res.status(404).json({ message: "Booking not found" });
        }
        const review = await getReviewByBookingIdFromDB(bookingId);
        if (!review) {
            return res.status(404).json({ message: "Review not found" });
        }
        const customers = await getUsersPublicInfoFromDB([review.customerId]);
        const customerById = new Map(customers.map((u) => [String(u._id), u]));
        res.status(200).json(toPublicReview(review, customerById));
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch review", error: error.message });
    }
}

export async function getPackageReviews(req, res) {
    try {
        const { packageId } = req.params;
        if (!isValidId(packageId)) {
            return res.status(404).json({ message: "Package not found" });
        }
        const [reviews, summary] = await Promise.all([
            getReviewsByPackageIdFromDB(packageId),
            getPackageRatingSummaryFromDB(packageId),
        ]);
        const customers = await getUsersPublicInfoFromDB([...new Set(reviews.map((r) => r.customerId))]);
        const customerById = new Map(customers.map((u) => [String(u._id), u]));
        res.status(200).json({
            data: reviews.map((review) => toPublicReview(review, customerById)),
            summary: {
                averageRating: summary.averageRating === null ? null : Math.round(summary.averageRating * 10) / 10,
                reviewCount: summary.reviewCount,
            },
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch reviews", error: error.message });
    }
}
