import Stripe from "stripe";

let cachedKey;
let cachedClient;

/**
 * Returns a configured Stripe SDK instance using only the server-side
 * STRIPE_SECRET_KEY. Never logs or exposes the key.
 */
export function getStripeClient() {
    const key = (process.env.STRIPE_SECRET_KEY || "").trim().replace(/^['"]|['"]$/g, "");
    if (!key || key.includes("replace-me")) {
        const err = new Error("Stripe payment gateway is not configured on the server");
        err.statusCode = 503;
        throw err;
    }
    if (!key.startsWith("sk_test_") && !key.startsWith("sk_live_")) {
        const err = new Error("Stripe secret key configuration is invalid");
        err.statusCode = 500;
        throw err;
    }

    if (!cachedClient || cachedKey !== key) {
        cachedClient = new Stripe(key);
        cachedKey = key;
    }
    return cachedClient;
}

export function getTrustedClientURL() {
    const url = (process.env.CLIENT_URL || "").trim().replace(/\/+$/, "");
    if (!url) {
        const err = new Error("CLIENT_URL is not configured on the server");
        err.statusCode = 500;
        throw err;
    }
    return url;
}
