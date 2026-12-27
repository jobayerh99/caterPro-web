import {
    getAllUsersFromDB,
    updateUserRoleInDB,
    getUserByIdFromDB,
    updateUserProfileInDB,
} from "./model.js";

const VALID_ROLES = ["customer", "manager", "admin"];

function isValidUserId(id) {
    return /^[0-9a-fA-F]{24}$/.test(id);
}

export async function getAllUsers(req, res) {
    try {
        const users = await getAllUsersFromDB();

        // Never expose password hashes or adapter internals over the API.
        const safeUsers = users.map((user) => {
            const safeUser = { ...user };
            delete safeUser.password;
            return safeUser;
        });

        res.status(200).json(safeUsers);
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch users", error: error.message });
    }
}

export async function updateUserRole(req, res) {
    try {
        const { id } = req.params;

        if (!isValidUserId(id)) {
            return res.status(400).json({ message: "Invalid User ID" });
        }

        const { role } = req.body || {};

        // Roles are assigned only through this Admin-protected endpoint;
        // the public sign-up flow always defaults to "customer".
        if (!VALID_ROLES.includes(role)) {
            return res.status(400).json({ message: "Valid role is required (customer, manager, admin)" });
        }

        const result = await updateUserRoleInDB(id, role);

        if (result.matchedCount === 0) {
            return res.status(404).json({ message: "User not found" });
        }

        res.status(200).json({
            success: true,
            message: "User role updated successfully",
            modifiedCount: result.modifiedCount,
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to update user role", error: error.message });
    }
}

// ---------------- Own profile (Phase 7) ----------------
// Identity comes from the verified JWT. Only whitelisted fields may be
// updated — email, role and verification flags are never accepted here.

const PROFILE_TEXT_LIMITS = {
    name: 100,
    phoneNumber: 25,
    address: 300,
    businessName: 120,
    businessDescription: 1000,
    businessAddress: 300,
};

function isValidImageUrl(value) {
    return value === "" || /^https?:\/\/.+/i.test(value);
}

function toPublicProfile(user) {
    return {
        _id: user._id,
        name: user.name,
        email: user.email,
        image: user.image || "",
        emailVerified: user.emailVerified,
        role: user.role || "customer",
        phoneNumber: user.phoneNumber || "",
        address: user.address || "",
        businessName: user.businessName || "",
        businessDescription: user.businessDescription || "",
        businessAddress: user.businessAddress || "",
        businessImage: user.businessImage || "",
        createdAt: user.createdAt,
    };
}

export async function getMyProfile(req, res) {
    try {
        const user = await getUserByIdFromDB(req.user.sub || req.user.id);
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }
        res.status(200).json(toPublicProfile(user));
    } catch (error) {
        res.status(500).json({ message: "Failed to fetch profile", error: error.message });
    }
}

export async function updateMyProfile(req, res) {
    try {
        const body = req.body || {};
        if (typeof body !== "object" || Array.isArray(body)) {
            return res.status(400).json({ message: "Profile data is required" });
        }

        const updateData = {};
        const isManager = req.user.role === "manager";

        const textFields = isManager
            ? ["phoneNumber", "address", "businessName", "businessDescription", "businessAddress"]
            : ["phoneNumber", "address"];

        for (const field of textFields) {
            if (body[field] !== undefined) {
                if (typeof body[field] !== "string") {
                    return res.status(400).json({ message: `${field} must be text` });
                }
                if (body[field].length > PROFILE_TEXT_LIMITS[field]) {
                    return res.status(400).json({ message: `${field} is too long` });
                }
                updateData[field] = body[field].trim();
            }
        }

        if (body.name !== undefined) {
            if (typeof body.name !== "string" || !body.name.trim() || body.name.length > PROFILE_TEXT_LIMITS.name) {
                return res.status(400).json({ message: "A valid name is required" });
            }
            updateData.name = body.name.trim();
        }

        const imageFields = isManager ? ["image", "businessImage"] : ["image"];
        for (const field of imageFields) {
            if (body[field] !== undefined) {
                if (typeof body[field] !== "string" || !isValidImageUrl(body[field].trim())) {
                    return res.status(400).json({ message: `${field} must be a valid image URL` });
                }
                updateData[field] = body[field].trim();
            }
        }

        if (Object.keys(updateData).length === 0) {
            return res.status(400).json({ message: "No updatable profile fields were provided" });
        }

        updateData.updatedAt = new Date();
        const userId = req.user.sub || req.user.id;
        const result = await updateUserProfileInDB(userId, updateData);
        if (result.matchedCount === 0) {
            return res.status(404).json({ message: "User not found" });
        }

        const user = await getUserByIdFromDB(userId);
        res.status(200).json(toPublicProfile(user));
    } catch (error) {
        res.status(500).json({ message: "Failed to update profile", error: error.message });
    }
}
