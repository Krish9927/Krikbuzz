import { useCallback, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { Badge } from './Badge.jsx';
import { Brand, HeaderShow, useCollision } from './Brand.jsx';
import { SoundButton } from './SoundButton.jsx';
import { LogoutCatch, showsLogoutCatch } from './LogoutCatch.jsx';

export function Header() {
  const { user, isAuthenticated, logout } = useAuth();
  const [run, play] = useCollision();
  const [farewell, setFarewell] = useState(null); // { name } while the log-out video plays
  const endFarewell = useCallback(() => setFarewell(null), []);
  const onLogout = () => {
    if (showsLogoutCatch()) setFarewell({ name: user?.name });
    logout();
  };
  return (
    <>
      <header className="header">
        <Brand onPlay={play} />
        <NavLink to="/" end className="header-matches">
          Matches
        </NavLink>
        <HeaderShow run={run} onPlay={play} />
        {/* The match page puts its alerts bell here (notify/MatchAlerts.jsx). */}
        <div id="header-slot" className="header-slot" />
        <SoundButton />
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
              <button type="button" className="link-button" onClick={onLogout}>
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
      {/* Outside the header, whose z-index would keep it under other layers. */}
      {farewell && <LogoutCatch name={farewell.name} onDone={endFarewell} />}
    </>
  );
}
