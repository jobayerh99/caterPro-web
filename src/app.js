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

const app = express();

app.use(cors());
// 15mb leaves room for a base64 image (10 MB max, validated in the upload controller).
app.use(express.json({ limit: "15mb" }));

app.get("/", (req, res) => {
    res.send("Hello World from PH.. Modular Server");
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

export default app;