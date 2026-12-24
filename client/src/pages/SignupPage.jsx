import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { validateSignup, PASSWORD_MIN } from '../auth/validation.js';
import { AuthStage } from '../components/AuthStage.jsx';
import { FormField } from '../components/FormField.jsx';
import { useAuthForm, fieldErrorsFrom } from './useAuthForm.js';

const FIELDS = ['name', 'email', 'password'];

export function SignupPage() {
  const { signup } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const form = useAuthForm({ name: '', email: '', password: '' }, FIELDS);

  async function onSubmit(e) {
    e.preventDefault();
    form.setFormError(null);
    const errors = validateSignup(form.values);
    if (Object.keys(errors).length) return form.showErrors(errors);

    form.setSubmitting(true);
    try {
      await signup({ ...form.values, email: form.values.email.trim() });
      navigate(location.state?.from ?? '/', { replace: true });
    } catch (err) {
      form.setSubmitting(false);
      if (err.status === 409) form.showErrors({ email: 'This email is already registered.' });
      else if (err.status === 400) form.showErrors(fieldErrorsFrom(err.details));
      else form.setFormError(err.message || 'Something went wrong. Please try again.');
    }
  }

  return (
    <AuthStage
      title="Create your account"
      lead="Predict overs, chat with fans and climb the leaderboard."
      slogan="Join the team"
      submitting={form.submitting}
    >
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
          label="Name (optional)"
          type="text"
          autoComplete="nickname"
          hint="Shown to other fans in chat and on the leaderboard."
          {...form.bind('name')}
        />
        <FormField label="Email" type="email" autoComplete="email" {...form.bind('email')} />
        <FormField
          label="Password"
          type="password"
          autoComplete="new-password"
          hint={`At least ${PASSWORD_MIN} characters.`}
          {...form.bind('password')}
        />
        <button type="submit" className="button button-block" disabled={form.submitting}>
          {form.submitting ? 'Creating account…' : 'Sign up'}
        </button>
      </form>
      <p className="form-footer">
        Already have an account? <Link to="/login">Log in</Link>
      </p>
    </AuthStage>
  );
}
