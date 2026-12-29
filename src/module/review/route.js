import express from "express";
import { createReview, getMyReviewForBooking, getPackageReviews } from "./controller.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import { verifyCustomer } from "../../middleware/verifyCustomer.js";

const router = express.Router();

// Customer reviews: submit + own-review lookup are customer-authenticated
// (ownership re-verified against the booking in the controller); the
// per-package list/average is public read-only data.
router.post("/", verifyToken, verifyCustomer, createReview);
router.get("/booking/:bookingId", verifyToken, verifyCustomer, getMyReviewForBooking);
router.get("/package/:packageId", getPackageReviews);

export default router;
