import "dotenv/config";
import app from "./src/app.js";
import { connectDB } from "./src/config/db.js";

const PORT = process.env.PORT || 5000;

// Local development: connect to MongoDB before starting the HTTP server.
// On Vercel, the platform invokes the exported Express app per request and
// databaseMiddleware lazily connects via the cached connectDB() promise —
// no import-time connection is attempted, so a cold start never fails at load.
if (!process.env.VERCEL) {
  connectDB()
    .then(() => {
      app.listen(PORT, () => {
        console.log(`Server is running on port ${PORT}`);
      });
    })
    .catch((error) => {
      console.error("Failed to start server:", error);
      process.exit(1);
    });
}

export default app;