import { createLocalDb } from "../backend/database.js";
import { seedDatabase } from "../backend/seed.js";
try {
  process.loadEnvFile();
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
if (process.env.NODE_ENV === "production" || process.env.DEMO_MODE !== "true")
  throw new Error(
    "Demo seeding requires DEMO_MODE=true outside production. Real user data must never be seeded.",
  );
const database = await createLocalDb();
try {
  await seedDatabase(database);
  console.log("Demonstration data is ready.");
} finally {
  await database.close();
}
