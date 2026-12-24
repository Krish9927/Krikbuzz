import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { validateLogin } from '../auth/validation.js';
import { AuthStage } from '../components/AuthStage.jsx';
import { FormField } from '../components/FormField.jsx';
import { useAuthForm, fieldErrorsFrom } from './useAuthForm.js';

const FIELDS = ['email', 'password'];

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const form = useAuthForm({ email: '', password: '' }, FIELDS);

  async function onSubmit(e) {
    e.preventDefault();
    form.setFormError(null);
    const errors = validateLogin(form.values);
    if (Object.keys(errors).length) return form.showErrors(errors);

    form.setSubmitting(true);
    try {
      await login(form.values.email.trim(), form.values.password);
      navigate(location.state?.from ?? '/', { replace: true });
    } catch (err) {
      form.setSubmitting(false);
      if (err.status === 401) form.setFormError('Email or password is incorrect.');
      else if (err.status === 400) form.showErrors(fieldErrorsFrom(err.details));
      else form.setFormError(err.message || 'Something went wrong. Please try again.');
    }
  }

  return (
    <AuthStage
      title="Log in"
      lead="Get back to your predictions and the match chat."
      slogan="Take your guard"
      submitting={form.submitting}
    >
      <form
        onSubmit={onSubmit}
        noValidate
        aria-describedby={form.formError ? 'form-error' : undefined}
      >
        {location.state?.notice && !form.formError && (
          <p className="form-notice" role="status">
            {location.state.notice}
          </p>
        )}
        {form.formError && (
          <p id="form-error" className="form-error" role="alert">
            {form.formError}
          </p>
        )}
        <FormField label="Email" type="email" autoComplete="email" {...form.bind('email')} />
        <FormField
          label="Password"
          type="password"
          autoComplete="current-password"
          {...form.bind('password')}
        />
        <button type="submit" className="button button-block" disabled={form.submitting}>
          {form.submitting ? 'Logging in…' : 'Log in'}
        </button>
      </form>
      <p className="form-footer">
        <Link to="/forgot-password">Forgot password?</Link>
      </p>
      <p className="form-footer">
        New here? <Link to="/signup">Create an account</Link>
      </p>
    </AuthStage>
  );
}
