import {
    createPackageInDB,
    getPackagesByManagerFromDB,
    getPackageByIdFromDB,
    getOwnPackageFromDB,
    updatePackageInDB,
    updatePackageAvailabilityInDB,
    deletePackageInDB,
    countBookingsByPackageIdFromDB,
} from "./model.js";
import { getCategoryByIdFromDB } from "../category/model.js";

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
