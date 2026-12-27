import {
    getAllUsersFromDB,
    updateUserRoleInDB,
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
