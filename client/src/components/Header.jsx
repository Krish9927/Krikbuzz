import { Link, NavLink } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { Badge } from './Badge.jsx';

export function Header() {
  const { user, isAuthenticated, logout } = useAuth();
  return (
    <header className="header">
      <Link to="/" className="brand">
        Krikbuzz <span>Live</span>
      </Link>
      <nav aria-label="Account">
        {isAuthenticated ? (
          <>
            <span className="who">
              {user?.name || user?.email}
              {user?.badge && (
                <>
                  {' '}
                  <Badge badge={user.badge} />
                </>
              )}
            </span>
            <button type="button" className="link-button" onClick={logout}>
              Log out
            </button>
          </>
        ) : (
          <>
            <NavLink to="/login">Log in</NavLink>
            <NavLink to="/signup" className="button button-small">
              Sign up
            </NavLink>
          </>
        )}
      </nav>
    </header>
  );
}
