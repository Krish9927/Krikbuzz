import { useRef, useState } from 'react';

/**
 * Shared form state for Login and Signup: values, field errors, a form-level error, and
 * focus on the first invalid field after a failed submit.
 */
export function useAuthForm(initial, fieldOrder) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const refs = useRef({});

  const bind = (field) => ({
    id: field,
    value: values[field],
    error: errors[field],
    inputRef: (el) => {
      refs.current[field] = el;
    },
    onChange: (e) => {
      const { value } = e.target;
      setValues((v) => ({ ...v, [field]: value }));
      if (errors[field]) {
        setErrors((current) => {
          const next = { ...current };
          delete next[field];
          return next;
        });
      }
    },
  });

  const showErrors = (next) => {
    setErrors(next);
    const first = fieldOrder.find((f) => next[f]);
    if (first) refs.current[first]?.focus();
  };

  return { values, errors, formError, setFormError, submitting, setSubmitting, bind, showErrors };
}

/** Field errors from a 400 response's details ([{ path, message }]). */
export function fieldErrorsFrom(details) {
  const out = {};
  for (const d of details ?? []) if (d.path && !out[d.path]) out[d.path] = d.message;
  return out;
}
