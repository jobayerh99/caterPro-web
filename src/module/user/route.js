import express from "express";
import {
    getAllUsers,
    updateUserRole,
    getMyProfile,
    updateMyProfile,
} from "./controller.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";

const router = express.Router();

// Own-profile endpoints (any authenticated role; ownership is implicit).
router.get("/me", verifyToken, getMyProfile);
router.patch("/me/profile", verifyToken, updateMyProfile);
router.get("/", verifyToken, verifyAdmin, getAllUsers);
router.patch("/:id/role", verifyToken, verifyAdmin, updateUserRole);

export default router;
