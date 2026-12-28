import { getDB } from "../../config/db.js";

function packageCollection() {
    return getDB().collection("packages");
}

// Bounded candidate retrieval for the assistant. The projection deliberately
// lists only public package fields — managerId/managerEmail and other internal
// data never leave MongoDB for this query. Visibility (available package +
// active category + eligible manager) is enforced by the caller's filter,
// built from the same sets the public package APIs use.
export function getCandidatePackagesFromDB(filter, limit, sort = { createdAt: -1, _id: -1 }) {
    return packageCollection()
        .find(filter, {
            projection: {
                _id: 1,
                name: 1,
                description: 1,
                image: 1,
                categoryId: 1,
                pricePerPerson: 1,
                minGuestCount: 1,
                menuItems: 1,
                additionalInfo: 1,
            },
        })
        .sort(sort)
        .limit(limit)
        .toArray();
}
