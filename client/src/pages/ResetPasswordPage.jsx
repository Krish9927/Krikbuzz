import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { passwordError, PASSWORD_MIN } from '../auth/validation.js';
import { AuthStage } from '../components/AuthStage.jsx';
import { FormField } from '../components/FormField.jsx';
import { useAuthForm, fieldErrorsFrom } from './useAuthForm.js';

const FIELDS = ['password'];

/** Opened from the reset email: /reset-password#token=… */
export function ResetPasswordPage() {
  const navigate = useNavigate();
  const { hash } = useLocation();
  const token = new URLSearchParams(hash.slice(1)).get('token');
  const form = useAuthForm({ password: '' }, FIELDS);
  const [badLink, setBadLink] = useState(!token);

  async function onSubmit(e) {
    e.preventDefault();
    form.setFormError(null);
    const { password } = form.values;
    const error = passwordError(password);
    if (error) return form.showErrors({ password: error });

    form.setSubmitting(true);
    try {
      await api('/api/auth/reset-password', { method: 'POST', body: { token, password } });
      navigate('/login', {
        replace: true,
        state: { notice: 'Your password is changed. Log in with the new one.' },
      });
    } catch (err) {
      form.setSubmitting(false);
      if (err.code === 'INVALID_RESET_TOKEN') setBadLink(true);
      else if (err.status === 400) form.showErrors(fieldErrorsFrom(err.details));
      else form.setFormError(err.message || 'Something went wrong. Please try again.');
    }
  }

  return (
    <AuthStage
      title="Choose a new password"
      lead="You'll use it the next time you log in."
      slogan="Second innings"
      submitting={form.submitting}
    >
      {badLink ? (
        <p className="form-error" role="alert">
          This reset link has expired or was already used.{' '}
          <Link to="/forgot-password">Get a new link</Link>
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
          <FormField
            label="New password"
            type="password"
            autoComplete="new-password"
            hint={`At least ${PASSWORD_MIN} characters.`}
            {...form.bind('password')}
          />
          <button type="submit" className="button button-block" disabled={form.submitting}>
            {form.submitting ? 'Saving…' : 'Save new password'}
          </button>
        </form>
      )}
      <p className="form-footer">
        <Link to="/login">Back to log in</Link>
      </p>
    </AuthStage>
  );
}
