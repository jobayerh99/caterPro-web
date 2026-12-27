import { getDB } from "../../config/db.js";

function bookingCollection() {
    return getDB().collection("bookings");
}

function packageCollection() {
    return getDB().collection("packages");
}

// Ownership is applied as the first $match stage in every pipeline, so
// statistics are always computed inside MongoDB for one account only.
export function getCustomerBookingStatsFromDB(customerId) {
    return bookingCollection().aggregate([
        { $match: { customerId } },
        {
            $facet: {
                byStatus: [
                    { $group: { _id: "$status", count: { $sum: 1 } } },
                ],
                totals: [
                    {
                        $group: {
                            _id: null,
                            totalBookings: { $sum: 1 },
                            completedEvents: {
                                $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] },
                            },
                            totalAmountPaid: {
                                $sum: {
                                    $cond: [
                                        { $eq: ["$paymentStatus", "paid"] },
                                        "$totalAmount",
                                        0,
                                    ],
                                },
                            },
                        },
                    },
                ],
            },
        },
    ]).toArray();
}

export function getManagerBookingStatsFromDB(managerId) {
    return bookingCollection().aggregate([
        { $match: { managerId } },
        {
            $facet: {
                byStatus: [
                    { $group: { _id: "$status", count: { $sum: 1 } } },
                ],
                totals: [
                    {
                        $group: {
                            _id: null,
                            totalBookings: { $sum: 1 },
                            completedEvents: {
                                $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] },
                            },
                            // Revenue is only money actually received (paid).
                            totalRevenueReceived: {
                                $sum: {
                                    $cond: [
                                        { $eq: ["$paymentStatus", "paid"] },
                                        "$totalAmount",
                                        0,
                                    ],
                                },
                            },
                            paidBookings: {
                                $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] },
                            },
                            // Completed but not yet paid (Phase 9 collects these).
                            completedAwaitingPayment: {
                                $sum: {
                                    $cond: [
                                        {
                                            $and: [
                                                { $eq: ["$status", "completed"] },
                                                { $ne: ["$paymentStatus", "paid"] },
                                            ],
                                        },
                                        1,
                                        0,
                                    ],
                                },
                            },
                            pendingPaymentAmount: {
                                $sum: {
                                    $cond: [
                                        {
                                            $and: [
                                                { $eq: ["$status", "completed"] },
                                                { $ne: ["$paymentStatus", "paid"] },
                                            ],
                                        },
                                        "$totalAmount",
                                        0,
                                    ],
                                },
                            },
                        },
                    },
                ],
            },
        },
    ]).toArray();
}

// --- Platform-wide admin analytics (Phase 8) ---

export function getUserRoleCountsFromDB() {
    return getDB().collection("user").aggregate([
        { $group: { _id: "$role", count: { $sum: 1 } } },
    ]).toArray();
}

export function getAdminBookingAnalyticsFromDB() {
    return bookingCollection().aggregate([
        {
            $facet: {
                byStatus: [
                    { $group: { _id: "$status", count: { $sum: 1 } } },
                ],
                totals: [
                    {
                        $group: {
                            _id: null,
                            totalBookings: { $sum: 1 },
                            completedEvents: {
                                $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] },
                            },
                            totalRevenueReceived: {
                                $sum: {
                                    $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0],
                                },
                            },
                            completedAwaitingPayment: {
                                $sum: {
                                    $cond: [
                                        {
                                            $and: [
                                                { $eq: ["$status", "completed"] },
                                                { $ne: ["$paymentStatus", "paid"] },
                                            ],
                                        },
                                        1,
                                        0,
                                    ],
                                },
                            },
                        },
                    },
                ],
                monthlyBookings: [
                    {
                        $group: {
                            _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
                            count: { $sum: 1 },
                        },
                    },
                    { $sort: { _id: 1 } },
                ],
                monthlyRevenue: [
                    { $match: { paymentStatus: "paid" } },
                    {
                        $group: {
                            _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
                            amount: { $sum: "$totalAmount" },
                        },
                    },
                    { $sort: { _id: 1 } },
                ],
            },
        },
    ]).toArray();
}

export function getPopularCategoriesFromDB() {
    return packageCollection().aggregate([
        { $group: { _id: "$categoryId", packageCount: { $sum: 1 } } },
        { $sort: { packageCount: -1, _id: 1 } },
        { $limit: 5 },
    ]).toArray();
}

export function countAllPackagesFromDB() {
    return packageCollection().countDocuments({});
}

export function countPackagesByManagerFromDB(managerId) {
    return packageCollection().countDocuments({ managerId });
}

export function getRecentBookingsByCustomerFromDB(customerId, limit = 5) {
    return bookingCollection()
        .find({ customerId })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
}
