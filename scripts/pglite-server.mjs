// Local test-only PostgreSQL (PGlite WASM) exposed over a TCP socket so
// Prisma migrate/seed and the Next.js server talk to it exactly like a
// real PostgreSQL via DATABASE_URL. Not used in production.
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const dataDir = process.argv[2] ?? ".test-pgdata";
const port = Number(process.argv[3] ?? 55432);

const db = await PGlite.create(dataDir);
const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1", maxConnections: 10 });
await server.start();
console.log(`PGLITE_READY ${port}`);

const shutdown = async () => {
  try { await server.stop(); } catch {}
  try { await db.close(); } catch {}
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
