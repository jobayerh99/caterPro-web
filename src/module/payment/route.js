import express from "express";
import {
    getAdminTransactions,
    getAdminTransactionById,
} from "./controller.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";

const router = express.Router();

// Admin-only read access. Checkout/verify endpoints arrive in Phase 9.
router.get("/", verifyToken, verifyAdmin, getAdminTransactions);
router.get("/:id", verifyToken, verifyAdmin, getAdminTransactionById);

export default router;
