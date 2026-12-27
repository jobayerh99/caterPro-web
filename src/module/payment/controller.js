import {
    getPaymentsFromDB,
    countPaymentsFromDB,
    getPaymentByIdFromDB,
} from "./model.js";
import { getUsersPublicInfoFromDB } from "../booking/model.js";

const PAYMENT_STATUSES = ["pending", "paid", "failed", "refunded"];

// Read-only transaction listing for Admins (Phase 8). Creation and
// verification of payment records belong exclusively to Phase 9 — this
// module never writes payments and never marks anything paid.
export async function getAdminTransactions(req, res) {
    try {
        const page = req.query.page === undefined ? 1 : Number(req.query.page);
        let limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
        if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1) {
            return res.status(400).json({ message: "page and limit must be positive integers" });
        }
        limit = Math.min(limit, 50);

        const { paymentStatus, search = "" } = req.query;
        if (paymentStatus !== undefined && !PAYMENT_STATUSES.includes(paymentStatus)) {
            return res.status(400).json({ message: "Invalid payment status filter" });
        }

        const filter = {};
        if (paymentStatus) filter.paymentStatus = paymentStatus;
        if (search) {
            const pattern = new RegExp(String(search).trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
            filter.$or = [
                { bookingId: pattern },
                { customerId: pattern },
                { managerId: pattern },
                { stripePaymentIntentId: pattern },
                { stripeCheckoutSessionId: pattern },
            ];
        }

        const [total, payments] = await Promise.all([
            countPaymentsFromDB(filter),
            getPaymentsFromDB(filter, (page - 1) * limit, limit),
        ]);

        const personIds = [...new Set(payments.flatMap((p) => [p.customerId, p.managerId].filter(Boolean)))];
        const people = await getUsersPublicInfoFromDB(personIds);
        const byId = new Map(people.map((p) => [String(p._id), p]));

        const data = payments.map((payment) => ({
            ...payment,
            customer: byId.get(String(payment.customerId))
                ? { name: byId.get(String(payment.customerId)).name, email: byId.get(String(payment.customerId)).email }
                : null,
            manager: byId.get(String(payment.managerId))
                ? { name: byId.get(String(payment.managerId)).name }
                : null,
        }));

        res.status(200).json({
            data,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit) || 0,
            },
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch transactions", error: error.message });
    }
}

export async function getAdminTransactionById(req, res) {
    try {
        const { id } = req.params;
        if (!/^[0-9a-fA-F]{24}$/.test(id)) {
            return res.status(404).json({ message: "Transaction not found" });
        }
        const payment = await getPaymentByIdFromDB(id);
        if (!payment) {
            return res.status(404).json({ message: "Transaction not found" });
        }
        res.status(200).json(payment);
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch transaction", error: error.message });
    }
}
