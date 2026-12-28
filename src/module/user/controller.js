import {
    getAllUsersFromDB,
    updateUserRoleInDB,
    getUserByIdFromDB,
    updateUserProfileInDB,
    getUsersFilteredFromDB,
    countUsersFromDB,
    countActiveAdminsFromDB,
    updateUserStatusInDB,
} from "./model.js";

const VALID_ROLES = ["customer", "manager", "admin"];

function isValidUserId(id) {
    return /^[0-9a-fA-F]{24}$/.test(id);
}

function toSafeUser(user) {
    // Never expose password hashes or adapter internals over the API.
    const safeUser = { ...user };
    delete safeUser.password;
    safeUser.isActive = user.isActive !== false;
    return safeUser;
}

export async function getAllUsers(req, res) {
    try {
        const { role, search = "", page, limit, status } = req.query;
        const paginated = page !== undefined || limit !== undefined || search || role || status;

        // Legacy plain-array response when no admin-list params are given.
        if (!paginated) {
            const users = await getAllUsersFromDB();
            return res.status(200).json(users.map(toSafeUser));
        }

        if (role !== undefined && !VALID_ROLES.includes(role)) {
            return res.status(400).json({ message: "Invalid role filter" });
        }
        if (status !== undefined && status !== "active" && status !== "inactive") {
            return res.status(400).json({ message: "status must be active or inactive" });
        }
        const pageNumber = page === undefined ? 1 : Number(page);
        let pageSize = limit === undefined ? 20 : Number(limit);
        if (!Number.isInteger(pageNumber) || pageNumber < 1 || !Number.isInteger(pageSize) || pageSize < 1) {
            return res.status(400).json({ message: "page and limit must be positive integers" });
        }
        pageSize = Math.min(pageSize, 50);

        const filter = {};
        if (role) filter.role = role;
        if (status === "active") filter.isActive = { $ne: false };
        if (status === "inactive") filter.isActive = false;
        if (search) {
            const pattern = new RegExp(String(search).trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
            filter.$or = [{ name: pattern }, { email: pattern }];
        }

        const [total, users] = await Promise.all([
            countUsersFromDB(filter),
            getUsersFilteredFromDB(filter, (pageNumber - 1) * pageSize, pageSize),
        ]);

        res.status(200).json({
            data: users.map(toSafeUser),
            pagination: {
                page: pageNumber,
                limit: pageSize,
                total,
                totalPages: Math.ceil(total / pageSize) || 0,
            },
        });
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

        const target = await getUserByIdFromDB(id);
        if (!target) {
            return res.status(404).json({ message: "User not found" });
        }

        const actorId = req.user.sub || req.user.id;
        if (actorId === id && role !== "admin") {
            return res.status(409).json({ message: "Admins cannot change their own role" });
        }
        // The platform must always keep at least one active Admin.
        if (target.role === "admin" && role !== "admin" && target.isActive !== false) {
            const activeAdmins = await countActiveAdminsFromDB();
            if (activeAdmins <= 1) {
                return res.status(409).json({ message: "Cannot demote the last active Admin" });
            }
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
        googleImage: user.googleImage || "",
        isActive: user.isActive !== false,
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

        // Avatar precedence: `image` is the single effective-avatar field.
        // When a custom image replaces a Google OAuth picture, preserve the
        // Google URL in `googleImage`; clearing the custom image restores it
        // as the fallback. Editing other fields never touches `image` unless
        // the client explicitly sends it.
        if (body.image !== undefined && typeof body.image === "string") {
            const userId = req.user.sub || req.user.id;
            const currentUser = await getUserByIdFromDB(userId);
            if (!currentUser) {
                return res.status(404).json({ message: "User not found" });
            }
            const newImage = body.image.trim();
            const isGoogleImage = (url) => {
                try { return new URL(url).hostname.endsWith("googleusercontent.com"); } catch { return false; }
            };
            if (newImage === "" && currentUser.googleImage) {
                updateData.image = currentUser.googleImage;
                updateData.googleImage = "";
            } else if (newImage !== "" && newImage !== currentUser.image && isGoogleImage(currentUser.image || "")) {
                updateData.googleImage = currentUser.image;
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

// ---------------- Admin account status (Phase 8) ----------------

export async function updateUserStatus(req, res) {
    try {
        const { id } = req.params;
        if (!isValidUserId(id)) {
            return res.status(400).json({ message: "Invalid User ID" });
        }

        const { isActive } = req.body || {};
        if (typeof isActive !== "boolean") {
            return res.status(400).json({ message: "isActive (true/false) is required" });
        }

        const target = await getUserByIdFromDB(id);
        if (!target) {
            return res.status(404).json({ message: "User not found" });
        }

        const actorId = req.user.sub || req.user.id;
        if (!isActive && actorId === id) {
            return res.status(409).json({ message: "Admins cannot deactivate their own account" });
        }
        if (!isActive && target.role === "admin" && target.isActive !== false) {
            const activeAdmins = await countActiveAdminsFromDB();
            if (activeAdmins <= 1) {
                return res.status(409).json({ message: "Cannot deactivate the last active Admin" });
            }
        }

        const result = await updateUserStatusInDB(id, isActive);
        if (result.matchedCount === 0) {
            return res.status(404).json({ message: "User not found" });
        }

        res.status(200).json({
            success: true,
            message: isActive ? "Account activated successfully" : "Account deactivated successfully",
            modifiedCount: result.modifiedCount,
        });
    } catch (error) {
        res.status(500).json({ message: "Failed to update account status", error: error.message });
    }
}
