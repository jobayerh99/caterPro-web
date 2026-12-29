import { MongoClient } from "mongodb";

const DATABASE_NAME = "caterProdb";
let client;
let database;
let connectionPromise;

export async function connectDB() {
    if (database) return database;

    if (!process.env.MONGODB_URI) {
        throw new Error("MONGODB_URI is not configured");
    }

    if (!connectionPromise) {
        // Fail fast on server selection (recoverable, promise resets below)
        // instead of hanging 30s and risking a permanently closed topology
        // on frozen serverless instances.
        client = new MongoClient(process.env.MONGODB_URI, {
            serverSelectionTimeoutMS: 5000,
            connectTimeoutMS: 5000,
            socketTimeoutMS: 15000,
            maxPoolSize: 10,
        });

        connectionPromise = client
            .connect()
            .then(() => {
                database = client.db(DATABASE_NAME);
                console.log("Successfully connected to MongoDB");
                return database;
            })
            .catch((error) => {
                client = undefined;
                connectionPromise = undefined;
                throw error;
            });
    }

    return connectionPromise;
}

export function getDB() {
    if (!database) {
        throw new Error("Database is not connected. Call connectDB() first.");
    }

    return database;
}

export function getMongoClient() {
    return client;
}