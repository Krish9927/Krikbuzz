import { Link, useLocation } from 'react-router-dom';

/** "Log in to <action>" with a link back to this page after logging in. */
export function LoginPrompt({ action }) {
  const location = useLocation();
  return (
    <p className="login-prompt">
      <Link to="/login" state={{ from: location.pathname }}>
        Log in
      </Link>{' '}
      to {action}.
    </p>
  );
}
