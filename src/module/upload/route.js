import express from "express";
import { uploadImage } from "./controller.js";
import { verifyToken } from "../../middleware/verifyToken.js";

const router = express.Router();

// Any authenticated user may upload (package images are further guarded
// by the manager-only package APIs; profile images by profile ownership).
router.post("/image", verifyToken, uploadImage);

export default router;
