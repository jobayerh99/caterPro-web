import express from "express";
import {
    createPackage,
    getOwnPackages,
    getOwnPackageById,
    updateOwnPackage,
    updateOwnPackageAvailability,
    deleteOwnPackage,
} from "./controller.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import { verifyManager } from "../../middleware/verifyManager.js";

const router = express.Router();

// Manager-only package management. managerId is always derived from the
// verified JWT on the server — never from the request body.
// Public discovery (GET /packages, GET /packages/:id) arrives in Phase 5.
router.post("/", verifyToken, verifyManager, createPackage);
router.get("/manager", verifyToken, verifyManager, getOwnPackages);
router.get("/manager/:id", verifyToken, verifyManager, getOwnPackageById);
router.put("/:id", verifyToken, verifyManager, updateOwnPackage);
router.patch("/:id/availability", verifyToken, verifyManager, updateOwnPackageAvailability);
router.delete("/:id", verifyToken, verifyManager, deleteOwnPackage);

export default router;
