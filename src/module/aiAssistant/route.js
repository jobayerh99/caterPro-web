import express from "express";
import { chatWithAssistant } from "./controller.js";
import { verifyToken } from "../../middleware/verifyToken.js";

const router = express.Router();

// Preserve the previous chatbot's optional-authentication behavior:
// CHATBOT_REQUIRE_AUTH=true requires a valid Better Auth JWT (same as the old
// Next.js /api/chat route); otherwise the assistant is public, and a signed-in
// user's token (attached by the frontend API client) is simply not required.
const requireAuth = process.env.CHATBOT_REQUIRE_AUTH === "true";

if (requireAuth) {
    router.post("/chat", verifyToken, chatWithAssistant);
} else {
    router.post("/chat", chatWithAssistant);
}

export default router;
