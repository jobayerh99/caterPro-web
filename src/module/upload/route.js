import express from "express";
import { uploadImage, uploadSignupImage } from "./controller.js";
import { verifyToken } from "../../middleware/verifyToken.js";

const router = express.Router();

// Any authenticated user may upload (package images are further guarded
// by the manager-only package APIs; profile images by profile ownership).
router.post("/image", verifyToken, uploadImage);

// Narrow public exception for the pre-authentication signup photo: stricter
// 5 MB / JPEG-PNG-WebP-only validation and per-IP rate limiting live in the
// controller. Protected upload behavior above is unchanged.
router.post("/signup-image", uploadSignupImage);

export default router;
