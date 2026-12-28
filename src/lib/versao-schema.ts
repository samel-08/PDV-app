/**
 * Versão lógica do schema operacional, a mesma para SQLite e PostgreSQL.
 * Gravada em _PdvSchema pelos instaladores (scripts/db) e conferida pelo
 * readiness check (/api/health/ready).
 */
export const SCHEMA_VERSION = 6;
