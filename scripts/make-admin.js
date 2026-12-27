// Secure development Admin bootstrap.
// Promotes an EXISTING registered user to the "admin" role directly in
// MongoDB. No credentials are stored in code and there is no public Admin
// registration route — run this manually once, from a trusted terminal:
//
//   node scripts/make-admin.js user@example.com
//
// Requires MONGODB_URI in caterPro-web/.env (same database the app uses).
import "dotenv/config";
import { MongoClient } from "mongodb";

const email = process.argv[2]?.toLowerCase();
if (!email) {
    console.error("Usage: node scripts/make-admin.js <existing-user-email>");
    process.exit(1);
}
if (!process.env.MONGODB_URI) {
    console.error("MONGODB_URI is not configured");
    process.exit(1);
}

const client = new MongoClient(process.env.MONGODB_URI);
try {
    await client.connect();
    const users = client.db("caterProdb").collection("user");
    const result = await users.updateOne(
        { email },
        { $set: { role: "admin", updatedAt: new Date() } }
    );
    if (result.matchedCount === 0) {
        console.error(`No user found with email ${email}. Register the account first.`);
        process.exit(1);
    }
    console.log(`${email} is now an Admin.`);
} finally {
    await client.close();
}
