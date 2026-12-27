import {
    createBookingInDB,
    getBookingsByCustomerFromDB,
    countBookingsByCustomerFromDB,
    getBookingsByManagerFromDB,
    countBookingsByManagerFromDB,
    getBookingByIdFromDB,
    getDuplicatePendingBookingFromDB,
    updateBookingStatusForCustomerFromDB,
    updateBookingStatusForManagerFromDB,
    getUsersPublicInfoFromDB,
    getAdminBookingsFromDB,
    countAdminBookingsFromDB,
} from "./model.js";
import { getPackageByIdFromDB, getManagerPublicInfoFromDB } from "../package/model.js";
import { getCategoryByIdFromDB } from "../category/model.js";
import { getDB } from "../../config/db.js";

const BOOKING_STATUSES = [
    "pending",
    "confirmed",
    "rejected",
    "cancelled",
    "preparation",
    "in_progress",
    "completed",
];

// Only forward progression is allowed for event progress (Phase 6 §10).
const NEXT_EVENT_STATUS = {
    confirmed: "preparation",
    preparation: "in_progress",
    in_progress: "completed",
};

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;

function isValidId(id) {
    return /^[0-9a-fA-F]{24}$/.test(id);
}

// Identity always comes from the verified JWT payload.
function userIdOf(req) {
    return req.user.sub || req.user.id;
}

function parsePagination(query) {
    const page = query.page === undefined ? 1 : Number(query.page);
    let limit = query.limit === undefined ? DEFAULT_PAGE_SIZE : Number(query.limit);
    if (!Number.isInteger(page) || page < 1) return { error: "page must be a positive integer" };
    if (!Number.isInteger(limit) || limit < 1) return { error: "limit must be a positive integer" };
    limit = Math.min(limit, MAX_PAGE_SIZE);
    return { data: { page, limit, skip: (page - 1) * limit } };
}

function paginationResponse(total, page, limit) {
    return {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 0,
    };
}

// Attach public person info in one batch query (customer view gets the
// manager, manager view gets the customer). Private fields never leave.
async function enrichBookings(bookings, kind) {
    if (!bookings.length) return bookings;
    const key = kind === "customer" ? "manager" : "customer";
    const field = kind === "customer" ? "managerId" : "customerId";
    const ids = [...new Set(bookings.map((b) => String(b[field])))];
    const users = await getUsersPublicInfoFromDB(ids);
    const byId = new Map(users.map((u) => [String(u._id), u]));

    return bookings.map((booking) => {
        const person = byId.get(String(booking[field]));
        return {
            ...booking,
            [key]: person
                ? { name: person.name, email: kind === "manager" ? person.email : undefined, image: person.image || "" }
                : { name: "Unknown", image: "" },
        };
    });
}

function isPastDay(date) {
    const now = new Date();
    const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const eventDay = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
    return eventDay < todayStart;
}

export async function createBooking(req, res) {
    try {
        const body = req.body || {};
        const { packageId, eventType, eventDate, eventLocation, guestCount, specialInstructions } = body;

        if (typeof packageId !== "string" || !isValidId(packageId)) {
            return res.status(400).json({ message: "A valid package is required" });
        }
        if (typeof eventType !== "string" || !eventType.trim() || eventType.trim().length > 100) {
            return res.status(400).json({ message: "Event type is required" });
        }
        if (typeof eventLocation !== "string" || !eventLocation.trim() || eventLocation.trim().length > 200) {
            return res.status(400).json({ message: "Event location is required" });
        }

        const parsedDate = new Date(eventDate);
        if (!eventDate || Number.isNaN(parsedDate.getTime())) {
            return res.status(400).json({ message: "A valid event date is required" });
        }
        if (isPastDay(parsedDate)) {
            return res.status(400).json({ message: "Event date cannot be in the past" });
        }

        const guests = Number(guestCount);
        if (!Number.isInteger(guests) || guests < 1) {
            return res.status(400).json({ message: "Guest count must be at least 1" });
        }

        if (specialInstructions !== undefined && typeof specialInstructions !== "string") {
            return res.status(400).json({ message: "Special instructions must be text" });
        }
        if (typeof specialInstructions === "string" && specialInstructions.length > 1000) {
            return res.status(400).json({ message: "Special instructions are too long" });
        }

        // Package visibility mirrors the public rules (Phase 5): available,
        // active category, and an active authorized (role=manager) manager.
        const pkg = await getPackageByIdFromDB(packageId);
        if (!pkg || !pkg.isAvailable) {
            return res.status(404).json({ message: "Package not found" });
        }
        const category = await getCategoryByIdFromDB(pkg.categoryId);
        if (!category || !category.isActive) {
            return res.status(404).json({ message: "Package not found" });
        }
        const eligibleManager = await getManagerPublicInfoFromDB(pkg.managerId);
        if (!eligibleManager) {
            return res.status(404).json({ message: "Package not found" });
        }

        if (guests < pkg.minGuestCount) {
            return res.status(400).json({
                message: `This package requires a minimum of ${pkg.minGuestCount} guests`,
            });
        }

        const customerId = userIdOf(req);
        const eventDateISO = parsedDate.toISOString();

        // Guard against accidental double-submits of the same request.
        const duplicate = await getDuplicatePendingBookingFromDB(customerId, packageId, eventDateISO);
        if (duplicate) {
            return res.status(409).json({ message: "A pending booking for this package and date already exists" });
        }

        // The amount is calculated only from the saved package price.
        // Any price/total/status fields sent by the client are ignored.
        const totalAmount = Math.round(pkg.pricePerPerson * guests * 100) / 100;

        const bookingData = {
            customerId,
            managerId: pkg.managerId,
            packageId,
            // Authoritative snapshot: later package edits/deletes never
            // rewrite what the customer booked.
            packageSnapshot: {
                name: pkg.name,
                description: pkg.description,
                image: pkg.image,
                categoryId: pkg.categoryId,
                categoryName: category.name,
                pricePerPerson: pkg.pricePerPerson,
                minGuestCount: pkg.minGuestCount,
                menuItems: pkg.menuItems,
            },
            eventType: eventType.trim(),
            eventDate: eventDateISO,
            eventLocation: eventLocation.trim(),
            guestCount: guests,
            specialInstructions: typeof specialInstructions === "string" ? specialInstructions.trim() : "",
            pricePerPerson: pkg.pricePerPerson,
            totalAmount,
            currency: "USD",
            status: "pending",
            paymentStatus: "pending",
            createdAt: new Date(),
        };

        const result = await createBookingInDB(bookingData);

        res.status(201).json({
            success: true,
            message: "Booking request created successfully",
            insertedId: result.insertedId,
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to create booking", error: error.message });
    }
}

export async function getMyBookings(req, res) {
    try {
        const { data: paging, error } = parsePagination(req.query);
        if (error) return res.status(400).json({ message: error });

        const { status } = req.query;
        if (status !== undefined && !BOOKING_STATUSES.includes(status)) {
            return res.status(400).json({ message: "Invalid booking status filter" });
        }

        const customerId = userIdOf(req);
        const [total, bookings] = await Promise.all([
            countBookingsByCustomerFromDB(customerId, status),
            getBookingsByCustomerFromDB(customerId, status, paging.skip, paging.limit),
        ]);

        res.status(200).json({
            data: await enrichBookings(bookings, "customer"),
            pagination: paginationResponse(total, paging.page, paging.limit),
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch bookings", error: error.message });
    }
}

export async function getManagerBookings(req, res) {
    try {
        const { data: paging, error } = parsePagination(req.query);
        if (error) return res.status(400).json({ message: error });

        const { status } = req.query;
        if (status !== undefined && !BOOKING_STATUSES.includes(status)) {
            return res.status(400).json({ message: "Invalid booking status filter" });
        }

        const managerId = userIdOf(req);
        const [total, bookings] = await Promise.all([
            countBookingsByManagerFromDB(managerId, status),
            getBookingsByManagerFromDB(managerId, status, paging.skip, paging.limit),
        ]);

        res.status(200).json({
            data: await enrichBookings(bookings, "manager"),
            pagination: paginationResponse(total, paging.page, paging.limit),
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch bookings", error: error.message });
    }
}

// Shared ownership resolution: returns the booking only when the caller
// owns it (customer/manager) or is admin; otherwise null → uniform 404.
async function findOwnedBooking(req, id) {
    const booking = await getBookingByIdFromDB(id);
    if (!booking) return null;

    const userId = userIdOf(req);
    const role = req.user.role;
    if (role === "admin") return booking;
    if (role === "customer" && booking.customerId === userId) return booking;
    if (role === "manager" && booking.managerId === userId) return booking;
    return null;
}

export async function getBookingById(req, res) {
    try {
        const { id } = req.params;
        if (!isValidId(id)) {
            return res.status(404).json({ message: "Booking not found" });
        }

        const booking = await findOwnedBooking(req, id);
        if (!booking) {
            return res.status(404).json({ message: "Booking not found" });
        }

        const role = req.user.role;
        const enriched = await enrichBookings([booking], role === "manager" ? "manager" : "customer");

        res.status(200).json(enriched[0]);
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch booking", error: error.message });
    }
}

export async function cancelBooking(req, res) {
    try {
        const { id } = req.params;
        if (!isValidId(id)) {
            return res.status(404).json({ message: "Booking not found" });
        }

        const customerId = userIdOf(req);
        const booking = await getBookingByIdFromDB(id);
        // Other customers' bookings are indistinguishable from missing ones.
        if (!booking || booking.customerId !== customerId) {
            return res.status(404).json({ message: "Booking not found" });
        }
        if (booking.status !== "pending") {
            return res.status(409).json({ message: "Only pending booking requests can be cancelled" });
        }

        // Atomic: only applies while still pending (no concurrent races).
        const result = await updateBookingStatusForCustomerFromDB(id, customerId, "pending", {
            status: "cancelled",
            updatedAt: new Date(),
        });
        if (result.matchedCount === 0) {
            return res.status(409).json({ message: "Booking can no longer be cancelled" });
        }

        res.status(200).json({ success: true, message: "Booking cancelled successfully" });
    } catch (error) {
        res.status(500).json({ message: "Failed to cancel booking", error: error.message });
    }
}

export async function updateBookingDecision(req, res) {
    try {
        const { id } = req.params;
        if (!isValidId(id)) {
            return res.status(404).json({ message: "Booking not found" });
        }

        const { decision } = req.body || {};
        if (decision !== "accept" && decision !== "reject") {
            return res.status(400).json({ message: "decision must be accept or reject" });
        }

        const managerId = userIdOf(req);
        const booking = await getBookingByIdFromDB(id);
        if (!booking || booking.managerId !== managerId) {
            return res.status(404).json({ message: "Booking not found" });
        }
        if (booking.status !== "pending") {
            return res.status(409).json({ message: "This booking request has already been processed" });
        }

        const nextStatus = decision === "accept" ? "confirmed" : "rejected";
        // Amounts/guests are never part of a manager update — only status.
        const result = await updateBookingStatusForManagerFromDB(id, managerId, "pending", {
            status: nextStatus,
            updatedAt: new Date(),
        });
        if (result.matchedCount === 0) {
            return res.status(409).json({ message: "This booking request has already been processed" });
        }

        res.status(200).json({
            success: true,
            message: decision === "accept" ? "Booking confirmed" : "Booking rejected",
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to update booking decision", error: error.message });
    }
}

export async function updateBookingEventStatus(req, res) {
    try {
        const { id } = req.params;
        if (!isValidId(id)) {
            return res.status(404).json({ message: "Booking not found" });
        }

        const { status } = req.body || {};
        if (!BOOKING_STATUSES.includes(status)) {
            return res.status(400).json({ message: "Invalid booking status" });
        }

        const managerId = userIdOf(req);
        const booking = await getBookingByIdFromDB(id);
        if (!booking || booking.managerId !== managerId) {
            return res.status(404).json({ message: "Booking not found" });
        }

        // Only confirmed → preparation → in_progress → completed is valid.
        // paymentStatus is deliberately never touched here (Phase 9 owns it);
        // completing an event leaves paymentStatus as pending.
        if (NEXT_EVENT_STATUS[booking.status] !== status) {
            return res.status(409).json({
                message: `Invalid transition from ${booking.status} to ${status}`,
            });
        }

        const result = await updateBookingStatusForManagerFromDB(id, managerId, booking.status, {
            status,
            updatedAt: new Date(),
        });
        if (result.matchedCount === 0) {
            return res.status(409).json({ message: "Booking status was already changed" });
        }

        res.status(200).json({ success: true, message: "Booking status updated successfully" });
    } catch (error) {
        res.status(500).json({ message: "Failed to update booking status", error: error.message });
    }
}

// ---------------- Admin booking monitoring (Phase 8) ----------------

const PAYMENT_STATUSES = ["pending", "paid", "failed", "refunded"];

export async function getAdminBookings(req, res) {
    try {
        const { data: paging, error } = parsePagination(req.query);
        if (error) return res.status(400).json({ message: error });

        const { search = "", manager, customer, status, paymentStatus, dateFrom, dateTo } = req.query;
        const filter = {};

        if (status !== undefined) {
            if (!BOOKING_STATUSES.includes(status)) return res.status(400).json({ message: "Invalid status filter" });
            filter.status = status;
        }
        if (paymentStatus !== undefined) {
            if (!PAYMENT_STATUSES.includes(paymentStatus)) return res.status(400).json({ message: "Invalid payment status filter" });
            filter.paymentStatus = paymentStatus;
        }
        if (manager) {
            if (!isValidId(manager)) return res.status(400).json({ message: "Invalid manager filter" });
            filter.managerId = manager;
        }
        if (customer) {
            if (!isValidId(customer)) return res.status(400).json({ message: "Invalid customer filter" });
            filter.customerId = customer;
        }
        if (dateFrom || dateTo) {
            filter.eventDate = {};
            if (dateFrom) {
                const from = new Date(dateFrom);
                if (Number.isNaN(from.getTime())) return res.status(400).json({ message: "Invalid dateFrom" });
                filter.eventDate.$gte = from.toISOString();
            }
            if (dateTo) {
                const to = new Date(dateTo);
                if (Number.isNaN(to.getTime())) return res.status(400).json({ message: "Invalid dateTo" });
                // Include the whole to-day.
                to.setUTCHours(23, 59, 59, 999);
                filter.eventDate.$lte = to.toISOString();
            }
        }
        if (search && !customer) {
            // Customer-name search resolves matching customer ids first
            // (one indexed-friendly query), then filters bookings by them.
            const pattern = new RegExp(String(search).trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
            const customers = await getDB().collection("user")
                .find({ role: "customer", name: pattern }, { projection: { _id: 1 } })
                .toArray();
            filter.customerId = { $in: customers.map((c) => String(c._id)) };
        }

        const [total, bookings] = await Promise.all([
            countAdminBookingsFromDB(filter),
            getAdminBookingsFromDB(filter, paging.skip, paging.limit),
        ]);

        // Attach both parties' public info in one batch query.
        const personIds = [...new Set(bookings.flatMap((b) => [b.customerId, b.managerId]))];
        const people = await getUsersPublicInfoFromDB(personIds);
        const byId = new Map(people.map((p) => [String(p._id), p]));

        const data = bookings.map((booking) => ({
            ...booking,
            customer: byId.get(String(booking.customerId))
                ? { name: byId.get(String(booking.customerId)).name, email: byId.get(String(booking.customerId)).email, image: byId.get(String(booking.customerId)).image || "" }
                : null,
            manager: byId.get(String(booking.managerId))
                ? { name: byId.get(String(booking.managerId)).name, image: byId.get(String(booking.managerId)).image || "" }
                : null,
        }));

        res.status(200).json({
            data,
            pagination: paginationResponse(total, paging.page, paging.limit),
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch bookings", error: error.message });
    }
}
