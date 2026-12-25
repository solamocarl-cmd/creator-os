// Edits Quick Post made that wait for you to watch them (project.quickDraft), newest first.
// On its own so the Today screen can list them without loading the whole editing engine.

import { all } from './db.js';

export async function waitingDrafts() {
  return (await all('projects')).filter((p) => p.quickDraft && !p.deletedAt).sort((a, b) => String(b.quickDraft.createdAt).localeCompare(String(a.quickDraft.createdAt)));
}
