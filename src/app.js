import express from "express";
import cors from "cors";
import { databaseMiddleware } from "./middleware/databaseMiddleware.js";
import productRoutes from "./module/product/route.js";
import userRoutes from "./module/user/route.js";
import categoryRoutes from "./module/category/route.js";
import packageRoutes from "./module/package/route.js";
import uploadRoutes from "./module/upload/route.js";
import bookingRoutes from "./module/booking/route.js";
import dashboardRoutes from "./module/dashboard/route.js";
import paymentRoutes, { transactionRouter } from "./module/payment/route.js";
import assistantRoutes from "./module/aiAssistant/route.js";
import reviewRoutes from "./module/review/route.js";

const app = express();

// CORS: explicit allowlist (production frontend + local dev + this project's
// Vercel preview deployments). Bearer-token auth is used, so credentials mode
// is not required and never combined with a wildcard origin.
const ALLOWED_ORIGINS = new Set([
    "https://cater-pro-app.vercel.app",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
]);
const VERCEL_PREVIEW_ORIGIN = /^https:\/\/cater-pro-app(-[a-z0-9-]+)?\.vercel\.app$/;

app.use(
    cors({
        origin(origin, callback) {
            // Non-browser clients (curl, health checks) send no Origin header.
            if (!origin || ALLOWED_ORIGINS.has(origin) || VERCEL_PREVIEW_ORIGIN.test(origin)) {
                return callback(null, true);
            }
            return callback(null, false);
        },
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization"],
    })
);
// 15mb leaves room for a base64 image (10 MB max, validated in the upload controller).
app.use(express.json({ limit: "15mb" }));

// Identify the service and answer health checks without touching the database.
app.get("/", (req, res) => {
    res.json({ status: "ok", service: "CaterPro API", message: "CaterPro backend API" });
});

app.get("/healthz", (req, res) => {
    res.json({ status: "ok", service: "CaterPro API" });
});

// Ensure the database is ready before module routes run.
app.use(databaseMiddleware);

app.use("/products", productRoutes);
app.use("/users", userRoutes);
app.use("/categories", categoryRoutes);
app.use("/packages", packageRoutes);
app.use("/uploads", uploadRoutes);
app.use("/bookings", bookingRoutes);
app.use("/dashboard", dashboardRoutes);
app.use("/payments", paymentRoutes);
app.use("/transactions", transactionRouter);
app.use("/assistant", assistantRoutes);
app.use("/reviews", reviewRoutes);

export default app;