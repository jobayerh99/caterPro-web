import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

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

        // Backend authorization is authoritative: confirm the account still
        // exists and is active, and refresh identity fields (role/email)
        // from the database rather than trusting a possibly stale token.
        const subjectId = payload.sub || payload.id;
        if (!subjectId || !/^[0-9a-fA-F]{24}$/.test(String(subjectId))) {
            return res.status(401).json({ message: "Invalid or expired token" });
        }
        const account = await getDB().collection("user").findOne(
            { _id: new ObjectId(String(subjectId)) },
            { projection: { role: 1, email: 1, name: 1, isActive: 1 } }
        );
        if (!account) {
            return res.status(401).json({ message: "Invalid or expired token" });
        }
        if (account.isActive === false) {
            return res.status(403).json({ message: "This account has been deactivated" });
        }

        req.user = {
            ...payload,
            role: account.role || payload.role,
            email: account.email || payload.email,
            name: account.name || payload.name,
        };
        next();
    } catch (error) {
        console.error("JWT verification failed:", error.message);
        return res.status(401).json({ message: "Invalid or expired token" });
    }
}
