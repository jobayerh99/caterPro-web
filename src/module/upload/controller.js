// Backend-only ImgBB image upload.
// The API key lives in the server .env as IMGBB_API_KEY and is never
// exposed to the client. The browser sends a base64 data URL; we validate
// type/size server-side, forward it to ImgBB, and return only the hosted
// URL — a package is saved by the client only after this succeeds.

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

// Signup photos are uploaded BEFORE authentication, so that route is public
// and needs its own tighter limits: 5 MB, JPEG/PNG/WebP only, and a simple
// per-IP hourly cap (in-memory per server instance — abuse backstop, not a
// distributed quota). The authenticated /image route is unchanged.
const SIGNUP_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const SIGNUP_ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"];
const SIGNUP_RATE_LIMIT_PER_HOUR = 10;
const signupUploadLog = new Map(); // ip -> timestamps[]

function signupRateLimited(ip) {
    const now = Date.now();
    const windowStart = now - 60 * 60 * 1000;
    const stamps = (signupUploadLog.get(ip) || []).filter((t) => t > windowStart);
    if (stamps.length >= SIGNUP_RATE_LIMIT_PER_HOUR) {
        signupUploadLog.set(ip, stamps);
        return true;
    }
    stamps.push(now);
    signupUploadLog.set(ip, stamps);
    return false;
}

export async function uploadImage(req, res) {
    return handleImageUpload(req, res, {
        maxBytes: MAX_IMAGE_BYTES,
        allowedMimeTypes: ALLOWED_MIME_TYPES,
        tooLargeMessage: "Image must be 10 MB or smaller",
    });
}

export async function uploadSignupImage(req, res) {
    const ip = req.ip || req.socket?.remoteAddress || "unknown";
    if (signupRateLimited(ip)) {
        return res.status(429).json({ message: "Too many signup photo uploads. Please try again later." });
    }
    return handleImageUpload(req, res, {
        maxBytes: SIGNUP_MAX_IMAGE_BYTES,
        allowedMimeTypes: SIGNUP_ALLOWED_MIME_TYPES,
        tooLargeMessage: "Image must be 5 MB or smaller",
        typeMessage: "Only JPEG, PNG, or WebP images are allowed",
    });
}

async function handleImageUpload(req, res, { maxBytes, allowedMimeTypes, tooLargeMessage, typeMessage }) {
    try {
        const apiKey = process.env.IMGBB_API_KEY;
        if (!apiKey) {
            return res.status(500).json({ message: "Image upload is not configured on the server" });
        }

        const { image } = req.body || {};
        if (typeof image !== "string" || !image.startsWith("data:")) {
            return res.status(400).json({ message: "Image data is required" });
        }

        const match = image.match(/^data:([^;]+);base64,(.*)$/s);
        if (!match) {
            return res.status(400).json({ message: "Image must be a base64 data URL" });
        }

        const [, mimeType, base64] = match;
        if (!allowedMimeTypes.includes(mimeType)) {
            return res.status(400).json({ message: typeMessage || "Only JPEG, PNG, WebP, or GIF images are allowed" });
        }

        // Approximate decoded size to reject oversized files before upload.
        const estimatedBytes = Math.floor((base64.length * 3) / 4);
        if (estimatedBytes > maxBytes) {
            return res.status(400).json({ message: tooLargeMessage });
        }

        const formData = new FormData();
        formData.append("image", base64);
        if (typeof req.body.name === "string" && req.body.name.trim()) {
            formData.append("name", req.body.name.trim().slice(0, 100));
        }

        const response = await fetch(`https://api.imgbb.com/1/upload?key=${apiKey}`, {
            method: "POST",
            body: formData,
        });
        const result = await response.json().catch(() => null);

        if (!response.ok || !result?.success || !result?.data?.url) {
            return res.status(502).json({ message: "Image upload failed. Please try again." });
        }

        res.status(200).json({ success: true, url: result.data.url });
    } catch (error) {
        res.status(500).json({ message: "Failed to upload image", error: error.message });
    }
}
