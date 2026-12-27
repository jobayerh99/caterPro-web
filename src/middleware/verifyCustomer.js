export function verifyCustomer(req, res, next) {
    if (!req.user) {
        return res.status(401).json({ message: "Please log in first" });
    }

    if (req.user.role !== "customer") {
        return res.status(403).json({ message: "Customer access is required" });
    }

    next();
}
