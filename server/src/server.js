import "dotenv/config";

import { env } from "./config/env.js";
import { checkDatabaseConnection } from "./config/database.js";
import { connectRedis } from "./config/redis.js";
import { createApp } from "./app.js";
import { checkAndProcessYearEndRollover } from "./modules/leave/leave.carryForward.service.js";

async function startServer() {
  try {
    console.log("🔄 Database connecting...");
    await checkDatabaseConnection();
    console.log("✅ Database connected");

    await connectRedis();

    const app = createApp();

    app.listen(env.PORT, env.HOST, () => {
      console.log("");
      console.log("======================================");
      console.log("   LEAVE MANAGEMENT API");
      console.log("======================================");
      console.log(`Environment : ${env.NODE_ENV}`);
      console.log(`Server      : http://${env.HOST}:${env.PORT}`);
      console.log(`Frontend    : ${env.FRONTEND_URL}`);
      console.log("Database    : connected");
      console.log("Redis       : connected");
      console.log("======================================");
      console.log("");

      // Check year-end carry-forward rollover on startup and every 6 hours
      checkAndProcessYearEndRollover().catch((err) => {
        console.warn("⚠️ Year-end carry-forward check skipped:", err.message);
      });
      setInterval(() => {
        checkAndProcessYearEndRollover().catch((err) => {
          console.warn("⚠️ Periodic year-end carry-forward check failed:", err.message);
        });
      }, 6 * 60 * 60 * 1000).unref();
    });
  } catch (error) {
    console.error("❌ Failed to start server");
    console.error(error);

    process.exit(1);
  }
}

startServer();