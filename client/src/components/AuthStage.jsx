import { CricketBall } from './CricketBall.jsx';

/**
 * Login and signup scene: the floodlit ground behind a card made of two parts, a leather panel
 * where a ball bowls the stumps, and the form (`children`). A stitched seam joins them.
 */
export function AuthStage({ title, lead, slogan, submitting, children }) {
  return (
    <main className="auth" style={{ '--ground': 'url(/clips/stadium.jpg)' }}>
      <div className={submitting ? 'auth-card is-submitting' : 'auth-card'}>
        <div className="auth-leather" aria-hidden="true">
          <p className="auth-slogan">{slogan}</p>
          <div className="auth-wicket">
            <svg viewBox="0 0 120 130">
              <ellipse cx="60" cy="122" rx="56" ry="6" fill="#000" opacity="0.3" />
              <g fill="#f3d9a4" stroke="#8a5a24" strokeWidth="1">
                <rect
                  className="auth-stump auth-stump-off"
                  x="32"
                  y="22"
                  width="9"
                  height="100"
                  rx="3"
                />
                <rect
                  className="auth-stump auth-stump-middle"
                  x="55.5"
                  y="22"
                  width="9"
                  height="100"
                  rx="3"
                />
                <rect
                  className="auth-stump auth-stump-leg"
                  x="79"
                  y="22"
                  width="9"
                  height="100"
                  rx="3"
                />
                <rect
                  className="auth-bail auth-bail-off"
                  x="34"
                  y="16"
                  width="25"
                  height="6"
                  rx="3"
                />
                <rect
                  className="auth-bail auth-bail-leg"
                  x="61"
                  y="16"
                  width="25"
                  height="6"
                  rx="3"
                />
              </g>
            </svg>
            <CricketBall colour="white" className="auth-ball" />
          </div>
        </div>
        <div className="auth-form">
          <h1>{title}</h1>
          <p className="auth-lead">{lead}</p>
          {children}
        </div>
      </div>
    </main>
  );
}
