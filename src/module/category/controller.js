import {
    createCategoryInDB,
    getActiveCategoriesFromDB,
    getAllCategoriesFromDB,
    getCategoryByIdFromDB,
    getCategoryByNameFromDB,
    updateCategoryInDB,
    deleteCategoryFromDB,
} from "./model.js";
import { countPackagesByCategoryIdFromDB, getPackageCountsByCategoryFromDB } from "../package/model.js";

function isValidCategoryId(id) {
    return /^[0-9a-fA-F]{24}$/.test(id);
}

// Whitelist + validate category fields; never spread the raw request body.
function parseCategoryData(body, { requireName = true } = {}) {
    const data = {};

    if (body.name !== undefined || requireName) {
        if (typeof body.name !== "string" || !body.name.trim()) {
            return { error: "Category name is required" };
        }
        data.name = body.name.trim();
    }
    if (body.description !== undefined) {
        if (typeof body.description !== "string") return { error: "Description must be text" };
        data.description = body.description.trim();
    }
    if (body.image !== undefined) {
        if (typeof body.image !== "string") return { error: "Image must be a URL" };
        data.image = body.image.trim();
    }
    if (body.isActive !== undefined) {
        if (typeof body.isActive !== "boolean") return { error: "isActive must be true or false" };
        data.isActive = body.isActive;
    }

    return { data };
}

export async function createCategory(req, res) {
    try {
        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
            return res.status(400).json({ message: "Category data is required" });
        }

        const { data, error } = parseCategoryData(req.body);
        if (error) return res.status(400).json({ message: error });

        const existing = await getCategoryByNameFromDB(data.name);
        if (existing) {
            return res.status(409).json({ message: "A category with this name already exists" });
        }

        const categoryData = {
            description: "",
            image: "",
            isActive: true,
            ...data,
            createdAt: new Date(),
        };

        const result = await createCategoryInDB(categoryData);

        res.status(201).json({
            success: true,
            message: "Category created successfully",
            insertedId: result.insertedId,
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to create category", error: error.message });
    }
}

export async function getActiveCategories(req, res) {
    try {
        const categories = await getActiveCategoriesFromDB();
        res.status(200).json(categories);
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch categories", error: error.message });
    }
}

export async function getAllCategories(req, res) {
    try {
        const [categories, counts] = await Promise.all([
            getAllCategoriesFromDB(),
            getPackageCountsByCategoryFromDB(),
        ]);
        const countByCategoryId = new Map(counts.map((row) => [String(row._id), row.count]));
        res.status(200).json(
            categories.map((category) => ({
                ...category,
                packageCount: countByCategoryId.get(String(category._id)) || 0,
            }))
        );
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch categories", error: error.message });
    }
}

export async function updateCategory(req, res) {
    try {
        const { id } = req.params;

        if (!isValidCategoryId(id)) {
            return res.status(400).json({ message: "Invalid Category ID" });
        }

        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
            return res.status(400).json({ message: "Valid update data is required" });
        }

        const { data, error } = parseCategoryData(req.body, { requireName: false });
        if (error) return res.status(400).json({ message: error });

        if (Object.keys(data).length === 0) {
            return res.status(400).json({ message: "At least one field is required to update" });
        }

        if (data.name) {
            const existing = await getCategoryByNameFromDB(data.name, id);
            if (existing) {
                return res.status(409).json({ message: "A category with this name already exists" });
            }
        }

        data.updatedAt = new Date();

        const result = await updateCategoryInDB(id, data);

        if (result.matchedCount === 0) {
            return res.status(404).json({ message: "Category not found" });
        }

        res.status(200).json({
            success: true,
            message: "Category updated successfully",
            modifiedCount: result.modifiedCount,
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to update category", error: error.message });
    }
}

export async function updateCategoryStatus(req, res) {
    try {
        const { id } = req.params;

        if (!isValidCategoryId(id)) {
            return res.status(400).json({ message: "Invalid Category ID" });
        }

        const { isActive } = req.body || {};
        if (typeof isActive !== "boolean") {
            return res.status(400).json({ message: "isActive (true/false) is required" });
        }

        const result = await updateCategoryInDB(id, { isActive, updatedAt: new Date() });

        if (result.matchedCount === 0) {
            return res.status(404).json({ message: "Category not found" });
        }

        res.status(200).json({
            success: true,
            message: isActive ? "Category activated successfully" : "Category deactivated successfully",
            modifiedCount: result.modifiedCount,
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to update category status", error: error.message });
    }
}

export async function deleteCategory(req, res) {
    try {
        const { id } = req.params;

        if (!isValidCategoryId(id)) {
            return res.status(400).json({ message: "Invalid Category ID" });
        }

        const category = await getCategoryByIdFromDB(id);
        if (!category) {
            return res.status(404).json({ message: "Category not found" });
        }

        // Safe deletion: never orphan packages that still reference it.
        const referencedCount = await countPackagesByCategoryIdFromDB(id);
        if (referencedCount > 0) {
            return res.status(409).json({
                message: "Category cannot be deleted because packages still reference it",
            });
        }

        await deleteCategoryFromDB(id);

        res.status(200).json({
            success: true,
            message: "Category deleted successfully",
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to delete category", error: error.message });
    }
}
