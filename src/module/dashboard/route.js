import express from "express";
import {
    getCustomerDashboard,
    getManagerDashboard,
} from "./controller.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import { verifyCustomer } from "../../middleware/verifyCustomer.js";
import { verifyManager } from "../../middleware/verifyManager.js";

const router = express.Router();

router.get("/customer", verifyToken, verifyCustomer, getCustomerDashboard);
router.get("/manager", verifyToken, verifyManager, getManagerDashboard);

export default router;
