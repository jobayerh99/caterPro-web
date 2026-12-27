import express from "express";
import {
    createCheckoutSession,
    verifyCheckoutSession,
    getBookingPaymentStatus,
    syncBookingPayment,
    getMyPayments,
    getManagerPayments,
    getAdminTransactions,
    getAdminTransactionById,
} from "./controller.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import { verifyCustomer } from "../../middleware/verifyCustomer.js";
import { verifyManager } from "../../middleware/verifyManager.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";

const router = express.Router();

// Customer & Manager payment workflows (Phase 9) — no Stripe webhooks.
router.post("/checkout-session", verifyToken, verifyCustomer, createCheckoutSession);
router.post("/checkout-verify", verifyToken, verifyCustomer, verifyCheckoutSession);
router.get("/booking/:bookingId/status", verifyToken, getBookingPaymentStatus);
// Explicit state-changing reconciliation (expired-session cleanup / paid
// finalization). The GET above is read-only and kept for compatibility.
router.post("/booking/:bookingId/sync", verifyToken, syncBookingPayment);
router.get("/my", verifyToken, verifyCustomer, getMyPayments);
router.get("/manager", verifyToken, verifyManager, getManagerPayments);

// Admin read-only transaction ledger (Phase 8, preserved at /transactions).
export const transactionRouter = express.Router();
transactionRouter.get("/", verifyToken, verifyAdmin, getAdminTransactions);
transactionRouter.get("/:id", verifyToken, verifyAdmin, getAdminTransactionById);

export default router;
