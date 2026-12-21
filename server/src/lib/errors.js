/** Sends the standard error body: { error: { code, message, details? } }. */
export function sendError(res, status, code, message, details) {
  const error = { code, message };
  if (details) error.details = details;
  return res.status(status).json({ error });
}
