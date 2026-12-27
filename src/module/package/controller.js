import {
    createPackageInDB,
    getPackagesByManagerFromDB,
    getPackageByIdFromDB,
    getOwnPackageFromDB,
    updatePackageInDB,
    updatePackageAvailabilityInDB,
    deletePackageInDB,
    countBookingsByPackageIdFromDB,
    getManagerIdsFromDB,
    getManagerPublicInfoFromDB,
    getPublicPackagesFromDB,
    countPublicPackagesFromDB,
    getFeaturedPackagesFromDB,
    getAdminPackagesFromDB,
    countAdminPackagesFromDB,
    updatePackageByIdInDB,
    deletePackageByIdFromDB,
} from "./model.js";
import {
    getCategoryByIdFromDB,
    getActiveCategoriesFromDB,
    getCategoriesByIdsFromDB,
} from "../category/model.js";
import { getUsersPublicInfoFromDB } from "../booking/model.js";

function isValidPackageId(id) {
    return /^[0-9a-fA-F]{24}$/.test(id);
}

const FOOD_CATEGORIES = ["Main Course", "Appetizer", "Dessert", "Beverage"];

// The manager identity always comes from the verified JWT payload —
// a managerId sent by the client is ignored (never trusted).
function managerIdOf(req) {
    return req.user.sub || req.user.id;
}

function parseMenuItems(menuItems) {
    if (!Array.isArray(menuItems) || menuItems.length === 0) {
        return { error: "At least one menu item is required" };
    }

    const parsed = [];
    for (const item of menuItems) {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
            return { error: "Each menu item must be an object" };
        }
        if (typeof item.name !== "string" || !item.name.trim()) {
            return { error: "Each menu item needs a name" };
        }
        if (typeof item.description !== "string" || !item.description.trim()) {
            return { error: `Menu item "${item.name}" needs a description` };
        }
        if (!FOOD_CATEGORIES.includes(item.foodCategory)) {
            return { error: `Menu item "${item.name}" has an invalid food category` };
        }
        if (item.image !== undefined && item.image !== null && typeof item.image !== "string") {
            return { error: `Menu item "${item.name}" image must be a URL` };
        }
        parsed.push({
            name: item.name.trim(),
            image: typeof item.image === "string" ? item.image.trim() : "",
            description: item.description.trim(),
            foodCategory: item.foodCategory,
        });
    }
    return { data: parsed };
}

// Whitelist + validate package fields; never spread the raw request body.
async function parsePackageData(body) {
    if (typeof body.name !== "string" || !body.name.trim()) {
        return { error: "Package name is required" };
    }
    if (typeof body.description !== "string" || !body.description.trim()) {
        return { error: "Package description is required" };
    }
    if (typeof body.categoryId !== "string" || !isValidPackageId(body.categoryId)) {
        return { error: "A valid category is required" };
    }
    if (typeof body.image !== "string" || !/^https?:\/\/.+/i.test(body.image.trim())) {
        return { error: "A valid package image URL is required" };
    }

    const pricePerPerson = Number(body.pricePerPerson);
    if (!Number.isFinite(pricePerPerson) || pricePerPerson <= 0) {
        return { error: "Price per person must be greater than 0" };
    }

    const minGuestCount = Number(body.minGuestCount);
    if (!Number.isInteger(minGuestCount) || minGuestCount < 1) {
        return { error: "Minimum guest count must be at least 1" };
    }

    const { data: menuItems, error: menuError } = parseMenuItems(body.menuItems);
    if (menuError) return { error: menuError };

    if (body.additionalInfo !== undefined && typeof body.additionalInfo !== "string") {
        return { error: "Additional information must be text" };
    }
    if (body.isAvailable !== undefined && typeof body.isAvailable !== "boolean") {
        return { error: "isAvailable must be true or false" };
    }

    // Category must exist and be active before a package may reference it.
    const category = await getCategoryByIdFromDB(body.categoryId);
    if (!category || !category.isActive) {
        return { error: "Selected category is not available" };
    }

    return {
        data: {
            name: body.name.trim(),
            description: body.description.trim(),
            categoryId: body.categoryId,
            image: body.image.trim(),
            pricePerPerson,
            minGuestCount,
            menuItems,
            additionalInfo: typeof body.additionalInfo === "string" ? body.additionalInfo.trim() : "",
            isAvailable: body.isAvailable !== undefined ? body.isAvailable : true,
        },
    };
}

// Attach the current category name for display without storing a stale copy.
async function withCategoryName(pkg) {
    if (!pkg) return pkg;
    const category = await getCategoryByIdFromDB(pkg.categoryId);
    return { ...pkg, categoryName: category ? category.name : null };
}

export async function createPackage(req, res) {
    try {
        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
            return res.status(400).json({ message: "Package data is required" });
        }

        const { data, error } = await parsePackageData(req.body);
        if (error) return res.status(400).json({ message: error });

        const packageData = {
            ...data,
            managerId: managerIdOf(req),
            managerEmail: req.user.email || "",
            createdAt: new Date(),
        };

        const result = await createPackageInDB(packageData);

        res.status(201).json({
            success: true,
            message: "Package created successfully",
            insertedId: result.insertedId,
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to create package", error: error.message });
    }
}

export async function getOwnPackages(req, res) {
    try {
        const packages = await getPackagesByManagerFromDB(managerIdOf(req));
        const enriched = await Promise.all(packages.map(withCategoryName));
        res.status(200).json(enriched);
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch packages", error: error.message });
    }
}

export async function getOwnPackageById(req, res) {
    try {
        const { id } = req.params;

        if (!isValidPackageId(id)) {
            return res.status(400).json({ message: "Invalid Package ID" });
        }

        const pkg = await getOwnPackageFromDB(id, managerIdOf(req));
        if (!pkg) {
            return res.status(404).json({ message: "Package not found" });
        }

        res.status(200).json(await withCategoryName(pkg));
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch package", error: error.message });
    }
}

export async function updateOwnPackage(req, res) {
    try {
        const { id } = req.params;

        if (!isValidPackageId(id)) {
            return res.status(400).json({ message: "Invalid Package ID" });
        }

        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
            return res.status(400).json({ message: "Valid update data is required" });
        }

        const { data, error } = await parsePackageData(req.body);
        if (error) return res.status(400).json({ message: error });

        data.updatedAt = new Date();

        const result = await updatePackageInDB(id, managerIdOf(req), data);

        if (result.matchedCount === 0) {
            return res.status(404).json({ message: "Package not found" });
        }

        res.status(200).json({
            success: true,
            message: "Package updated successfully",
            modifiedCount: result.modifiedCount,
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to update package", error: error.message });
    }
}

export async function updateOwnPackageAvailability(req, res) {
    try {
        const { id } = req.params;

        if (!isValidPackageId(id)) {
            return res.status(400).json({ message: "Invalid Package ID" });
        }

        const { isAvailable } = req.body || {};
        if (typeof isAvailable !== "boolean") {
            return res.status(400).json({ message: "isAvailable (true/false) is required" });
        }

        const result = await updatePackageAvailabilityInDB(id, managerIdOf(req), isAvailable);

        if (result.matchedCount === 0) {
            return res.status(404).json({ message: "Package not found" });
        }

        res.status(200).json({
            success: true,
            message: isAvailable ? "Package made available" : "Package marked unavailable",
            modifiedCount: result.modifiedCount,
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to update package availability", error: error.message });
    }
}

export async function deleteOwnPackage(req, res) {
    try {
        const { id } = req.params;

        if (!isValidPackageId(id)) {
            return res.status(400).json({ message: "Invalid Package ID" });
        }

        const pkg = await getPackageByIdFromDB(id);
        if (!pkg) {
            return res.status(404).json({ message: "Package not found" });
        }

        // Deletion-safe strategy: packages referenced by bookings are kept
        // (historical booking snapshots must survive package changes).
        const bookingCount = await countBookingsByPackageIdFromDB(id);
        if (bookingCount > 0) {
            return res.status(409).json({
                message: "Package cannot be deleted because bookings reference it",
            });
        }

        // Manager-scoped delete: another manager's package matches 0 rows.
        const result = await deletePackageInDB(id, managerIdOf(req));
        if (result.deletedCount === 0) {
            return res.status(404).json({ message: "Package not found" });
        }

        res.status(200).json({
            success: true,
            message: "Package deleted successfully",
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to delete package", error: error.message });
    }
}

// ---------------- Public discovery (Phase 5, no auth required) ----------------

const MAX_PAGE_SIZE = 24;
const DEFAULT_PAGE_SIZE = 9;

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Build the shared public-visibility filter: available packages whose
// manager is still an authorized manager and whose category is active.
// Two small lookup queries feed the sets — no per-package queries (no N+1).
async function buildPublicVisibility() {
    const [managerIds, activeCategories] = await Promise.all([
        getManagerIdsFromDB(),
        getActiveCategoriesFromDB(),
    ]);

    return {
        managerIds,
        activeCategoryIds: activeCategories.map((c) => String(c._id)),
        categoryById: new Map(activeCategories.map((c) => [String(c._id), c])),
    };
}

function toPublicPackage(pkg, categoryById) {
    // Never leak internal ownership fields in public responses.
    const publicPackage = { ...pkg };
    delete publicPackage.managerId;
    delete publicPackage.managerEmail;
    const category = categoryById.get(String(pkg.categoryId));
    return { ...publicPackage, categoryName: category ? category.name : null };
}

function parseListQuery(query) {
    const { search = "", category, minPrice, maxPrice, sort = "newest", page = "1", limit } = query;

    let pageNumber = Number(page);
    if (!Number.isInteger(pageNumber) || pageNumber < 1) {
        return { error: "page must be a positive integer" };
    }

    let pageSize = limit === undefined ? DEFAULT_PAGE_SIZE : Number(limit);
    if (!Number.isInteger(pageSize) || pageSize < 1) {
        return { error: "limit must be a positive integer" };
    }
    pageSize = Math.min(pageSize, MAX_PAGE_SIZE);

    let min = null;
    let max = null;
    if (minPrice !== undefined) {
        min = Number(minPrice);
        if (!Number.isFinite(min) || min < 0) return { error: "minPrice must be a non-negative number" };
    }
    if (maxPrice !== undefined) {
        max = Number(maxPrice);
        if (!Number.isFinite(max) || max < 0) return { error: "maxPrice must be a non-negative number" };
    }
    if (min !== null && max !== null && min > max) {
        return { error: "minPrice cannot be greater than maxPrice" };
    }

    if (category !== undefined && !isValidPackageId(category)) {
        return { error: "category must be a valid category ID" };
    }

    const sorts = {
        "price-asc": { pricePerPerson: 1, _id: 1 },
        "price-desc": { pricePerPerson: -1, _id: 1 },
        newest: { createdAt: -1, _id: -1 },
    };
    if (!sorts[sort]) {
        return { error: "sort must be price-asc, price-desc, or newest" };
    }

    return {
        data: {
            search: typeof search === "string" ? search.trim().slice(0, 100) : "",
            category: category || null,
            min,
            max,
            sort: sorts[sort],
            page: pageNumber,
            limit: pageSize,
        },
    };
}

export async function getPublicPackages(req, res) {
    try {
        const { data: params, error } = parseListQuery(req.query);
        if (error) return res.status(400).json({ message: error });

        const { managerIds, activeCategoryIds, categoryById } = await buildPublicVisibility();

        const filter = {
            isAvailable: true,
            managerId: { $in: managerIds },
            categoryId: { $in: activeCategoryIds },
        };
        if (params.search) {
            filter.name = new RegExp(escapeRegExp(params.search), "i");
        }
        if (params.category) {
            filter.categoryId = params.category;
        }
        if (params.min !== null || params.max !== null) {
            filter.pricePerPerson = {};
            if (params.min !== null) filter.pricePerPerson.$gte = params.min;
            if (params.max !== null) filter.pricePerPerson.$lte = params.max;
        }

        const skip = (params.page - 1) * params.limit;
        const [total, packages] = await Promise.all([
            countPublicPackagesFromDB(filter),
            getPublicPackagesFromDB(filter, params.sort, skip, params.limit),
        ]);

        res.status(200).json({
            data: packages.map((pkg) => toPublicPackage(pkg, categoryById)),
            pagination: {
                page: params.page,
                limit: params.limit,
                total,
                totalPages: Math.ceil(total / params.limit) || 0,
            },
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch packages", error: error.message });
    }
}

export async function getFeaturedPackages(req, res) {
    try {
        const { managerIds, activeCategoryIds, categoryById } = await buildPublicVisibility();

        const filter = {
            isAvailable: true,
            managerId: { $in: managerIds },
            categoryId: { $in: activeCategoryIds },
        };

        const packages = await getFeaturedPackagesFromDB(filter, 8);

        res.status(200).json(packages.map((pkg) => toPublicPackage(pkg, categoryById)));
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch featured packages", error: error.message });
    }
}

export async function getPublicPackageById(req, res) {
    try {
        const { id } = req.params;

        if (!isValidPackageId(id)) {
            return res.status(404).json({ message: "Package not found" });
        }

        const pkg = await getPackageByIdFromDB(id);

        // Unavailable, missing, or wrongly-owned packages are all uniformly
        // "not found" publicly — existence is never leaked.
        if (!pkg || !pkg.isAvailable) {
            return res.status(404).json({ message: "Package not found" });
        }

        const category = await getCategoryByIdFromDB(pkg.categoryId);
        if (!category || !category.isActive) {
            return res.status(404).json({ message: "Package not found" });
        }

        // Only public manager profile fields are exposed.
        const manager = await getManagerPublicInfoFromDB(pkg.managerId);
        if (!manager) {
            return res.status(404).json({ message: "Package not found" });
        }

        const publicPackage = { ...pkg };
        delete publicPackage.managerId;
        delete publicPackage.managerEmail;

        res.status(200).json({
            ...publicPackage,
            categoryName: category.name,
            manager: { name: manager.name, image: manager.image || "" },
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch package", error: error.message });
    }
}

// ---------------- Admin moderation (Phase 8) ----------------

function parseAdminPaging(query) {
    const page = query.page === undefined ? 1 : Number(query.page);
    let limit = query.limit === undefined ? 20 : Number(query.limit);
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1) {
        return { error: "page and limit must be positive integers" };
    }
    limit = Math.min(limit, 50);
    return { data: { page, limit, skip: (page - 1) * limit } };
}

export async function getAdminPackages(req, res) {
    try {
        const { data: paging, error } = parseAdminPaging(req.query);
        if (error) return res.status(400).json({ message: error });

        const { search = "", category, manager, availability } = req.query;
        const filter = {};
        if (search) filter.name = new RegExp(escapeRegExp(String(search).trim().slice(0, 100)), "i");
        if (category) {
            if (!isValidPackageId(category)) return res.status(400).json({ message: "Invalid category filter" });
            filter.categoryId = category;
        }
        if (manager) {
            if (!isValidPackageId(manager)) return res.status(400).json({ message: "Invalid manager filter" });
            filter.managerId = manager;
        }
        if (availability !== undefined) {
            if (availability !== "available" && availability !== "unavailable") {
                return res.status(400).json({ message: "availability must be available or unavailable" });
            }
            filter.isAvailable = availability === "available";
        }

        const [total, packages] = await Promise.all([
            countAdminPackagesFromDB(filter),
            getAdminPackagesFromDB(filter, paging.skip, paging.limit),
        ]);

        // Attach category + manager display info in batch (no N+1).
        const [categories, managers] = await Promise.all([
            getCategoriesByIdsFromDB([...new Set(packages.map((p) => p.categoryId))]),
            getUsersPublicInfoFromDB([...new Set(packages.map((p) => p.managerId))]),
        ]);
        const categoryById = new Map(categories.map((c) => [String(c._id), c]));
        const managerById = new Map(managers.map((m) => [String(m._id), m]));

        res.status(200).json({
            data: packages.map((pkg) => {
                const safePkg = { ...pkg };
                delete safePkg.managerEmail;
                return {
                    ...safePkg,
                    categoryName: categoryById.get(String(pkg.categoryId))?.name || null,
                    manager: managerById.get(String(pkg.managerId))
                        ? { name: managerById.get(String(pkg.managerId)).name, image: managerById.get(String(pkg.managerId)).image || "" }
                        : null,
                };
            }),
            pagination: {
                page: paging.page,
                limit: paging.limit,
                total,
                totalPages: Math.ceil(total / paging.limit) || 0,
            },
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch packages", error: error.message });
    }
}

export async function getAdminPackageById(req, res) {
    try {
        const { id } = req.params;
        if (!isValidPackageId(id)) {
            return res.status(404).json({ message: "Package not found" });
        }

        const pkg = await getPackageByIdFromDB(id);
        if (!pkg) {
            return res.status(404).json({ message: "Package not found" });
        }

        const [category, managers] = await Promise.all([
            getCategoryByIdFromDB(pkg.categoryId),
            getUsersPublicInfoFromDB([pkg.managerId]),
        ]);
        const safePkg = { ...pkg };
        delete safePkg.managerEmail;
        const manager = managers[0];

        res.status(200).json({
            ...safePkg,
            categoryName: category ? category.name : null,
            manager: manager ? { name: manager.name, image: manager.image || "" } : null,
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch package", error: error.message });
    }
}

export async function updateAdminPackage(req, res) {
    try {
        const { id } = req.params;
        if (!isValidPackageId(id)) {
            return res.status(400).json({ message: "Invalid Package ID" });
        }
        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
            return res.status(400).json({ message: "Valid update data is required" });
        }

        const { data, error } = await parsePackageData(req.body);
        if (error) return res.status(400).json({ message: error });

        data.updatedAt = new Date();
        const result = await updatePackageByIdInDB(id, data);
        if (result.matchedCount === 0) {
            return res.status(404).json({ message: "Package not found" });
        }

        res.status(200).json({
            success: true,
            message: "Package updated successfully",
            modifiedCount: result.modifiedCount,
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to update package", error: error.message });
    }
}

export async function updateAdminPackageAvailability(req, res) {
    try {
        const { id } = req.params;
        if (!isValidPackageId(id)) {
            return res.status(400).json({ message: "Invalid Package ID" });
        }
        const { isAvailable } = req.body || {};
        if (typeof isAvailable !== "boolean") {
            return res.status(400).json({ message: "isAvailable (true/false) is required" });
        }

        const result = await updatePackageByIdInDB(id, { isAvailable, updatedAt: new Date() });
        if (result.matchedCount === 0) {
            return res.status(404).json({ message: "Package not found" });
        }

        res.status(200).json({
            success: true,
            message: isAvailable ? "Package made available" : "Package marked unavailable",
            modifiedCount: result.modifiedCount,
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to update package availability", error: error.message });
    }
}

export async function deleteAdminPackage(req, res) {
    try {
        const { id } = req.params;
        if (!isValidPackageId(id)) {
            return res.status(400).json({ message: "Invalid Package ID" });
        }

        const pkg = await getPackageByIdFromDB(id);
        if (!pkg) {
            return res.status(404).json({ message: "Package not found" });
        }

        // Same deletion-safe rule as manager delete: booking snapshots and
        // references are preserved; referenced packages cannot be removed.
        const bookingCount = await countBookingsByPackageIdFromDB(id);
        if (bookingCount > 0) {
            return res.status(409).json({
                message: "Package cannot be deleted because bookings reference it",
            });
        }

        await deletePackageByIdFromDB(id);
        res.status(200).json({ success: true, message: "Package deleted successfully" });
    } catch (error) {
        res.status(500).json({ message: "Failed to delete package", error: error.message });
    }
}
