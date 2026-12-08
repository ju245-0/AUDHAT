// AUDIT spike (throwaway): addNote exclusion as ONE conditional INSERT + conditional audit row, in one batch.
export default {
  async fetch(req, env) {
    const db = env.DB; const u = new URL(req.url); const type = u.searchParams.get('type'); const ref = u.searchParams.get('ref');
    const latest = `(SELECT entryType FROM counselor_notes WHERE subjectId = 1 AND recordRef = ?1 AND entryType IN ('exclusion','exclusion_revoked') ORDER BY id DESC LIMIT 1)`;
    const cond = type === 'exclusion' ? `${latest} IS NOT 'exclusion'` : `${latest} IS 'exclusion'`;
    const res = await db.batch([
      db.prepare(`INSERT INTO counselor_notes(subjectId, counselorId, text, entryType, recordRef, reason)
                  SELECT 1, 5, 'why', ?2, ?1, 'why' WHERE EXISTS (SELECT 1 FROM records WHERE subjectId = 1 AND clientRecordId = ?1 AND json_extract(raw,'$.kind') = 'session') AND ${cond}`).bind(ref, type),
      db.prepare(`INSERT INTO audit_log(actor, action, target) SELECT 'C-1', ?1, 'S-1' WHERE changes() > 0`).bind('exclusion.' + type),
    ]);
    return Response.json({ noteChanges: res[0].meta.changes, auditChanges: res[1].meta.changes });
  },
};
