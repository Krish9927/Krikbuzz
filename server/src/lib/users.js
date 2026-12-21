/** The name shown to other fans. Never the email. */
export function displayName(user) {
  return user?.name || `Fan ${String(user?._id ?? '').slice(-4)}`;
}
