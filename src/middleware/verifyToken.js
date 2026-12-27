import { createRemoteJWKSet, jwtVerify } from "jose";

let JWKS;

function getClientURL() {
    if (!process.env.CLIENT_URL) {
        throw new Error("CLIENT_URL is not configured");
    }

    return process.env.CLIENT_URL.replace(/\/+$/, "");
}

function getJWKS() {
    if (JWKS) return JWKS;

    JWKS = createRemoteJWKSet(new URL(`${getClientURL()}/api/auth/jwks`));
    return JWKS;
}

export async function verifyToken(req, res, next) {
    const authHeader = req.headers.authorization;

    if (!authHeader) {
        return res.status(401).json({ message: "Authorization token is required" });
    }

    const [scheme, token] = authHeader.split(" ");

    if (scheme !== "Bearer" || !token) {
        return res.status(401).json({ message: "Use: Bearer <token>" });
    }

    try {
        // Verify signature via the Better Auth JWKS endpoint and pin the
        // expected issuer/audience (both are the frontend origin, matching
        // the JWT plugin configuration in caterPro-app/lib/auth.ts).
        // Only this verified payload is trusted downstream as req.user.
        const clientURL = getClientURL();
        const { payload } = await jwtVerify(token, getJWKS(), {
            issuer: clientURL,
            audience: clientURL,
        });
        req.user = payload;
        next();
    } catch (error) {
        console.error("JWT verification failed:", error.message);
        return res.status(401).json({ message: "Invalid or expired token" });
    }
}
