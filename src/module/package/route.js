import express from "express";
import {
    createPackage,
    getOwnPackages,
    getOwnPackageById,
    updateOwnPackage,
    updateOwnPackageAvailability,
    deleteOwnPackage,
    getPublicPackages,
    getFeaturedPackages,
    getPublicPackageById,
    getAdminPackages,
    getAdminPackageById,
    updateAdminPackage,
    updateAdminPackageAvailability,
    deleteAdminPackage,
} from "./controller.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import { verifyManager } from "../../middleware/verifyManager.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";

const router = express.Router();

// Manager-only package management. managerId is always derived from the
// verified JWT on the server — never from the request body.
// Public discovery (Phase 5) — specific routes are registered before /:id.
router.get("/", getPublicPackages);
router.get("/featured", getFeaturedPackages);
router.get("/admin", verifyToken, verifyAdmin, getAdminPackages);
router.get("/admin/:id", verifyToken, verifyAdmin, getAdminPackageById);
router.put("/admin/:id", verifyToken, verifyAdmin, updateAdminPackage);
router.patch("/admin/:id/availability", verifyToken, verifyAdmin, updateAdminPackageAvailability);
router.delete("/admin/:id", verifyToken, verifyAdmin, deleteAdminPackage);
router.get("/manager", verifyToken, verifyManager, getOwnPackages);
router.get("/manager/:id", verifyToken, verifyManager, getOwnPackageById);
router.get("/:id", getPublicPackageById);
router.post("/", verifyToken, verifyManager, createPackage);
router.put("/:id", verifyToken, verifyManager, updateOwnPackage);
router.patch("/:id/availability", verifyToken, verifyManager, updateOwnPackageAvailability);
router.delete("/:id", verifyToken, verifyManager, deleteOwnPackage);

export default router;
