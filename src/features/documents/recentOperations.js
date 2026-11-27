export async function refreshRecent(session) {
  try {
    const result = await session.platform.listRecentDocuments?.();
    session.recent = result?.documents ?? [];
    session.recentWarning = result?.warning ?? null;
  } catch (error) { session.recentWarning = error?.detail ?? error?.message ?? String(error); }
  session.publish();
}

export async function openRecent(session, recentId) {
  const file = await session.platform.openRecentDocument(recentId);
  const errors = await session.acceptFiles([file]);
  if (errors.length) throw errors[0];
}

export async function clearRecent(session) {
  const result = await session.platform.clearRecentDocuments();
  session.recent = result.documents;
  session.recentWarning = result.warning;
  session.publish();
}
