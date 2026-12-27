import {
    getCustomerBookingStatsFromDB,
    getManagerBookingStatsFromDB,
    countPackagesByManagerFromDB,
    getRecentBookingsByCustomerFromDB,
} from "./model.js";

function userIdOf(req) {
    return req.user.sub || req.user.id;
}

function statusCounts(facets) {
    const counts = {};
    for (const row of facets?.byStatus || []) {
        counts[row._id] = row.count;
    }
    return counts;
}

function roundAmount(value) {
    return Math.round((value || 0) * 100) / 100;
}

export async function getCustomerDashboard(req, res) {
    try {
        const customerId = userIdOf(req);
        const [facetsList, recentBookings] = await Promise.all([
            getCustomerBookingStatsFromDB(customerId),
            getRecentBookingsByCustomerFromDB(customerId, 5),
        ]);

        const facets = facetsList[0] || { byStatus: [], totals: [] };
        const counts = statusCounts(facets);
        const totals = facets.totals[0] || {};

        res.status(200).json({
            totalBookings: totals.totalBookings || 0,
            pendingRequests: counts.pending || 0,
            confirmedBookings: counts.confirmed || 0,
            upcomingBookings:
                (counts.confirmed || 0) + (counts.preparation || 0) + (counts.in_progress || 0),
            completedEvents: totals.completedEvents || 0,
            totalAmountPaid: roundAmount(totals.totalAmountPaid),
            recentBookings,
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch dashboard", error: error.message });
    }
}

export async function getManagerDashboard(req, res) {
    try {
        const managerId = userIdOf(req);
        const [facetsList, totalPackages] = await Promise.all([
            getManagerBookingStatsFromDB(managerId),
            countPackagesByManagerFromDB(managerId),
        ]);

        const facets = facetsList[0] || { byStatus: [], totals: [] };
        const counts = statusCounts(facets);
        const totals = facets.totals[0] || {};

        res.status(200).json({
            totalPackages,
            totalBookingRequests: totals.totalBookings || 0,
            confirmedBookings: counts.confirmed || 0,
            completedEvents: totals.completedEvents || 0,
            totalRevenueReceived: roundAmount(totals.totalRevenueReceived),
            paidBookings: totals.paidBookings || 0,
            completedAwaitingPayment: totals.completedAwaitingPayment || 0,
            pendingPaymentAmount: roundAmount(totals.pendingPaymentAmount),
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch dashboard", error: error.message });
    }
}
