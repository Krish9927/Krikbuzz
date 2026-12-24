import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { validateEmail } from '../auth/validation.js';
import { AuthStage } from '../components/AuthStage.jsx';
import { FormField } from '../components/FormField.jsx';
import { useAuthForm, fieldErrorsFrom } from './useAuthForm.js';

const FIELDS = ['email'];

export function ForgotPasswordPage() {
  const form = useAuthForm({ email: '' }, FIELDS);
  const [sentTo, setSentTo] = useState(null);

  async function onSubmit(e) {
    e.preventDefault();
    form.setFormError(null);
    const email = form.values.email.trim();
    const errors = validateEmail({ email });
    if (Object.keys(errors).length) return form.showErrors(errors);

    form.setSubmitting(true);
    try {
      await api('/api/auth/forgot-password', { method: 'POST', body: { email } });
      setSentTo(email);
    } catch (err) {
      if (err.status === 400) form.showErrors(fieldErrorsFrom(err.details));
      else form.setFormError(err.message || 'Something went wrong. Please try again.');
    }
    form.setSubmitting(false);
  }

  return (
    <AuthStage
      title="Forgot your password?"
      lead="Enter your email and we'll send you a link to choose a new one."
      slogan="Second innings"
      submitting={form.submitting}
    >
      {sentTo ? (
        <p className="form-notice" role="status">
          If {sentTo} has an account, a reset link is on its way. It works for 30 minutes. Check
          your spam folder too.
        </p>
      ) : (
        <form
          onSubmit={onSubmit}
          noValidate
          aria-describedby={form.formError ? 'form-error' : undefined}
        >
          {form.formError && (
            <p id="form-error" className="form-error" role="alert">
              {form.formError}
            </p>
          )}
          <FormField label="Email" type="email" autoComplete="email" {...form.bind('email')} />
          <button type="submit" className="button button-block" disabled={form.submitting}>
            {form.submitting ? 'Sending…' : 'Send reset link'}
          </button>
        </form>
      )}
      <p className="form-footer">
        <Link to="/login">Back to log in</Link>
      </p>
    </AuthStage>
  );
}
