/**
 * Which QuickBooks connection an entity should use.
 *
 * A connection that has been disconnected or replaced still sits in the database, and an entity's imported accounts
 * can still point at it. Using such a dead connection makes QuickBooks answer "not authorized" (error 3100) for that
 * entity only, while other entities, which use the live shared connection, work. So only live connections are
 * considered, and where several qualify the newest wins.
 *
 * Order of preference:
 *   1. a live connection made for this entity;
 *   2. the live connection its imported accounts came from;
 *   3. a live connection shared by the whole organization.
 */
export interface ConnectionCandidate {
  id: string;
  realm_id: string;
  entity_id: string | null;
  status?: string | null;
  created_at?: string | null;
}

const isLive = (c: ConnectionCandidate) => c.status === undefined || c.status === null || c.status === "active";

export function chooseConnection<T extends ConnectionCandidate>(items: T[], entityId: string, boundItemId?: string | null): T | null {
  const live = items.filter(isLive).sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  const own = live.find((i) => i.entity_id === entityId);
  if (own) return own;
  const bound = boundItemId ? live.find((i) => i.id === boundItemId) : undefined;
  if (bound) return bound;
  return live.find((i) => i.entity_id === null) ?? null;
}
