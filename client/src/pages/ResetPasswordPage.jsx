import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { passwordError, PASSWORD_MIN } from '../auth/validation.js';
import { AuthStage } from '../components/AuthStage.jsx';
import { FormField } from '../components/FormField.jsx';
import { useAuthForm, fieldErrorsFrom } from './useAuthForm.js';

const FIELDS = ['code', 'password'];

/** Second step of a reset, after ForgotPasswordPage has asked for the code. */
export function ResetPasswordPage() {
  const navigate = useNavigate();
  const { email, printed } = useLocation().state ?? {};
  const form = useAuthForm({ code: '', password: '' }, FIELDS);
  if (!email) return <Navigate to="/forgot-password" replace />;

  async function onSubmit(e) {
    e.preventDefault();
    form.setFormError(null);
    const { password } = form.values;
    const code = form.values.code.replace(/\s/g, '');
    const errors = {};
    if (!/^\d{6}$/.test(code)) errors.code = 'Enter the 6 digits from the email.';
    const weak = passwordError(password);
    if (weak) errors.password = weak;
    if (Object.keys(errors).length) return form.showErrors(errors);

    form.setSubmitting(true);
    try {
      await api('/api/auth/reset-password', { method: 'POST', body: { email, code, password } });
      navigate('/login', {
        replace: true,
        state: { notice: 'Your password is changed. Log in with the new one.' },
      });
    } catch (err) {
      form.setSubmitting(false);
      if (err.code === 'INVALID_RESET_CODE') {
        form.showErrors({
          code: 'That code is wrong or has expired. After 5 tries, get a new one.',
        });
      } else if (err.status === 400) form.showErrors(fieldErrorsFrom(err.details));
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
      <p className="form-notice" role="status">
        {printed
          ? 'Email is not set up on this server. If the account exists, the code is in the server terminal.'
          : `If ${email} has an account, a code is on its way. It works for 10 minutes. Check your spam folder too.`}
      </p>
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
          label="6-digit code"
          inputMode="numeric"
          autoComplete="one-time-code"
          {...form.bind('code')}
        />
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
      <p className="form-footer">
        <Link to="/forgot-password">Send a new code</Link> · <Link to="/login">Back to log in</Link>
      </p>
    </AuthStage>
  );
}
