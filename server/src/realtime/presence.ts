/** Live connection count per user. In memory: swap for Redis when running several instances. */
const connections = new Map<string, number>();

export function addConnection(userId: string): boolean {
  const n = (connections.get(userId) ?? 0) + 1;
  connections.set(userId, n);
  return n === 1; // first tab: user just came online
}
export function removeConnection(userId: string): boolean {
  const n = (connections.get(userId) ?? 1) - 1;
  if (n > 0) connections.set(userId, n);
  else connections.delete(userId);
  return n <= 0;
}
/** "invisible" users are reported as offline to everyone. */
export const presenceOf = (userId: string, status: string) =>
  !connections.has(userId) || status === 'invisible' ? 'offline' : status;
