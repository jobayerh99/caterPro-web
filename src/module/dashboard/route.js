import express from "express";
import {
    getCustomerDashboard,
    getManagerDashboard,
    getAdminDashboard,
} from "./controller.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import { verifyCustomer } from "../../middleware/verifyCustomer.js";
import { verifyManager } from "../../middleware/verifyManager.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";

const router = express.Router();

router.get("/customer", verifyToken, verifyCustomer, getCustomerDashboard);
router.get("/manager", verifyToken, verifyManager, getManagerDashboard);
router.get("/admin", verifyToken, verifyAdmin, getAdminDashboard);

export default router;
