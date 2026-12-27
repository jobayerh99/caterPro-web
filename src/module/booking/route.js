import express from "express";
import {
    createBooking,
    getMyBookings,
    getManagerBookings,
    getBookingById,
    cancelBooking,
    updateBookingDecision,
    updateBookingEventStatus,
} from "./controller.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import { verifyCustomer } from "../../middleware/verifyCustomer.js";
import { verifyManager } from "../../middleware/verifyManager.js";

const router = express.Router();

// Specific routes are registered before the dynamic /:id routes.
router.post("/", verifyToken, verifyCustomer, createBooking);
router.get("/my", verifyToken, verifyCustomer, getMyBookings);
router.get("/manager", verifyToken, verifyManager, getManagerBookings);
router.get("/:id", verifyToken, getBookingById);
router.patch("/:id/cancel", verifyToken, verifyCustomer, cancelBooking);
router.patch("/:id/decision", verifyToken, verifyManager, updateBookingDecision);
router.patch("/:id/status", verifyToken, verifyManager, updateBookingEventStatus);

export default router;
