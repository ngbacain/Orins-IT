import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { initialITMembers, type ITOrganization, type ITMember } from './model.ts';

export class Organization {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS ops_it_organization (
      id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, members TEXT NOT NULL
    ) STRICT`);
    this.db.prepare('INSERT OR IGNORE INTO ops_it_organization VALUES (1, 0, ?)').run(JSON.stringify(initialITMembers));
  }

  read(): ITOrganization {
    const row = this.db.prepare('SELECT revision, members FROM ops_it_organization WHERE id=1').get()!;
    return { revision: Number(row.revision), members: JSON.parse(String(row.members)) };
  }

  save(body: Record<string, unknown>) {
    const { id, revision, name, roles, manager } = body;
    const error = (message: string, status = 400) => ({ status, body: { error: message } });
    if ((id !== undefined && typeof id !== 'string') || !Number.isSafeInteger(revision) ||
        typeof name !== 'string' || !name.trim() || name.trim().length > 120 ||
        !Array.isArray(roles) || !roles.length || roles.length > 8 ||
        roles.some(role => typeof role !== 'string' || !role.trim() || role.trim().length > 120) ||
        typeof manager !== 'string') return error('Enter a name, one or more job titles, and a valid reporting line.');

    const current = this.read();
    const stale = () => error('The team changed. Reopen the editor to use the latest version.', 409);
    if (revision !== current.revision) return stale();
    const byId = new Map(current.members.map(member => [member.id, member]));
    if (id !== undefined && !byId.has(id)) return error('This member could not be found.', 404);
    if (manager && !byId.has(manager)) return error('Choose a manager from IT Organization.');
    for (let lead = manager; lead; lead = byId.get(lead)?.manager ?? '') {
      if (lead === id) return error('A member cannot report to themselves or one of their direct or indirect reports.');
    }

    const member: ITMember = { id: id ?? randomUUID(), name: name.trim(), roles: [...new Set(roles.map(role => role.trim()))], manager: manager || undefined };
    const members = id === undefined ? [...current.members, member] : current.members.map(person => person.id === id ? member : person);
    const saved = this.db.prepare('UPDATE ops_it_organization SET revision=revision+1, members=? WHERE id=1 AND revision=?')
      .run(JSON.stringify(members), current.revision);
    if (!saved.changes) return stale();
    return { status: 200, body: { revision: current.revision + 1, members } };
  }
}
