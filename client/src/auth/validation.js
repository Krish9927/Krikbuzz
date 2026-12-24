const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const PASSWORD_MIN = 8;

function emailError(email) {
  if (!email.trim()) return 'Enter your email.';
  if (!EMAIL.test(email.trim())) return 'Enter a valid email, like name@example.com.';
  return null;
}

/** Why a new password isn't acceptable, or null. */
export function passwordError(password) {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (password.length > 100) return 'Use 100 characters or fewer.';
  return null;
}

/** Returns { field: message } for every invalid field; empty when valid. */
export function validateLogin({ email, password }) {
  const errors = {};
  const e = emailError(email);
  if (e) errors.email = e;
  if (!password) errors.password = 'Enter your password.';
  return errors;
}

export function validateEmail({ email }) {
  const error = emailError(email);
  return error ? { email: error } : {};
}

export function validateSignup({ name, email, password }) {
  const errors = {};
  if (!name.trim()) errors.name = 'Enter your name.';
  else if (name.trim().length > 50) errors.name = 'Use 50 characters or fewer.';
  const e = emailError(email);
  if (e) errors.email = e;
  const p = passwordError(password);
  if (p) errors.password = p;
  return errors;
}
