import {
    getCustomerBookingStatsFromDB,
    getManagerBookingStatsFromDB,
    countPackagesByManagerFromDB,
    getRecentBookingsByCustomerFromDB,
    getUserRoleCountsFromDB,
    getAdminBookingAnalyticsFromDB,
    getPopularCategoriesFromDB,
    countAllPackagesFromDB,
} from "./model.js";
import { getCategoriesByIdsFromDB } from "../category/model.js";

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

export async function getAdminDashboard(req, res) {
    try {
        const [roleCounts, facetsList, totalPackages, popular] = await Promise.all([
            getUserRoleCountsFromDB(),
            getAdminBookingAnalyticsFromDB(),
            countAllPackagesFromDB(),
            getPopularCategoriesFromDB(),
        ]);

        const roles = {};
        let totalUsers = 0;
        for (const row of roleCounts) {
            roles[row._id || "customer"] = row.count;
            totalUsers += row.count;
        }

        const facets = facetsList[0] || { byStatus: [], totals: [], monthlyBookings: [], monthlyRevenue: [] };
        const totals = facets.totals[0] || {};

        // Resolve category names for popularity rows in one batch query.
        const categories = await getCategoriesByIdsFromDB(popular.map((p) => p._id));
        const categoryById = new Map(categories.map((c) => [String(c._id), c]));

        res.status(200).json({
            totalUsers,
            totalCustomers: roles.customer || 0,
            totalManagers: roles.manager || 0,
            totalAdmins: roles.admin || 0,
            totalPackages,
            totalBookings: totals.totalBookings || 0,
            pendingBookingRequests: statusCounts(facets).pending || 0,
            completedEvents: totals.completedEvents || 0,
            totalRevenueReceived: roundAmount(totals.totalRevenueReceived),
            completedAwaitingPayment: totals.completedAwaitingPayment || 0,
            bookingStatusDistribution: statusCounts(facets),
            monthlyBookings: (facets.monthlyBookings || []).map((row) => ({ month: row._id, count: row.count })),
            monthlyRevenue: (facets.monthlyRevenue || []).map((row) => ({
                month: row._id,
                amount: roundAmount(row.amount),
            })),
            popularCategories: popular.map((row) => ({
                categoryId: row._id,
                name: categoryById.get(String(row._id))?.name || "Unknown category",
                packageCount: row.packageCount,
            })),
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch admin dashboard", error: error.message });
    }
}
