// Connexions PostgreSQL du serveur (lib/server/db) : une connexion inactive que le serveur ferme (base mise en veille par
// l'hébergeur, redémarrage, base supprimée) ne fait pas tomber le processus ; le pool la retire et en ouvre une neuve à la
// requête suivante. Avec TEST_DATABASE_URL (PostgreSQL, la CI) seulement : PGlite n'a pas de connexion à couper.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { Client, type Pool } from "pg";

const server = process.env.TEST_DATABASE_URL;
const realWarn = console.warn;
after(() => { console.warn = realWarn; });

test("connexion inactive coupée par le serveur : le processus continue, une connexion neuve sert la requête suivante", { skip: !server && "TEST_DATABASE_URL non définie (PostgreSQL)" }, async () => {
  process.env.DATABASE_URL = server;
  const { getDb } = await import("../lib/server/db");
  const pool = (await getDb()).$client as Pool;
  const warned: string[] = [];
  console.warn = (...args: unknown[]) => { warned.push(args.join(" ")); };
  try {
    const first = await pool.query<{ pid: number }>("select pg_backend_pid() as pid");
    const pid = first.rows[0].pid;
    assert.equal(pool.idleCount, 1, "connexion rendue au pool, inactive");

    const admin = new Client({ connectionString: server });
    await admin.connect();
    try {
      const killed = await admin.query<{ ok: boolean }>("select pg_terminate_backend($1) as ok", [pid]);
      assert.equal(killed.rows[0].ok, true);
    } finally {
      await admin.end();
    }
    for (let i = 0; i < 100 && pool.totalCount > 0; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(pool.totalCount, 0, "connexion coupée retirée du pool");
    assert.match(warned.join("\n"), /terminating connection due to administrator command/);

    const next = await pool.query<{ pid: number }>("select pg_backend_pid() as pid");
    assert.notEqual(next.rows[0].pid, pid, "requête suivante servie par une connexion neuve");
  } finally {
    await pool.end();
  }
});
