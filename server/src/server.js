import "dotenv/config";

import { env } from "./config/env.js";
import { checkDatabaseConnection } from "./config/database.js";
import { connectRedis } from "./config/redis.js";
import { createApp } from "./app.js";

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
    });
  } catch (error) {
    console.error("❌ Failed to start server");
    console.error(error);

    process.exit(1);
  }
}

startServer();