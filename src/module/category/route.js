import express from "express";
import {
    createCategory,
    getActiveCategories,
    getAllCategories,
    updateCategory,
    updateCategoryStatus,
    deleteCategory,
} from "./controller.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";

const router = express.Router();

router.post("/", verifyToken, verifyAdmin, createCategory);
router.get("/", getActiveCategories);
router.get("/all", verifyToken, verifyAdmin, getAllCategories);
router.put("/:id", verifyToken, verifyAdmin, updateCategory);
router.patch("/:id/status", verifyToken, verifyAdmin, updateCategoryStatus);
router.delete("/:id", verifyToken, verifyAdmin, deleteCategory);

export default router;
