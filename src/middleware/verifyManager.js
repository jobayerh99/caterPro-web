export function verifyManager(req, res, next) {
    if (!req.user) {
        return res.status(401).json({ message: "Please log in first" });
    }

    if (req.user.role !== "manager") {
        return res.status(403).json({ message: "Catering Manager access is required" });
    }

    next();
}
