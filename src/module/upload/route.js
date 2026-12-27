import express from "express";
import { uploadImage } from "./controller.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import { verifyManager } from "../../middleware/verifyManager.js";

const router = express.Router();

router.post("/image", verifyToken, verifyManager, uploadImage);

export default router;
