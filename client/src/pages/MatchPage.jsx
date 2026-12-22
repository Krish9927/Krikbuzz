import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { useMatchSocket } from '../hooks/useMatchSocket.js';
import { useMatchActivity } from '../hooks/useMatchActivity.js';
import { ErrorState, SkeletonList } from '../components/States.jsx';
import { BallFeed, MatchCentre } from '../match/MatchCentre.jsx';
import { Tabs } from '../match/Tabs.jsx';
import { PredictPanel, ResultToast } from '../match/PredictPanel.jsx';
import { LeaderboardPanel } from '../match/LeaderboardPanel.jsx';
import { ChatPanel } from '../match/ChatPanel.jsx';
import { AskPanel } from '../match/AskPanel.jsx';
import { SquadPanel } from '../match/SquadPanel.jsx';
import { ConditionsPanel } from '../match/ConditionsPanel.jsx';
import { useSquad } from '../hooks/useSquad.js';
import { SimulatorControls } from '../match/SimulatorControls.jsx';
import { InningsSummaries } from '../match/InningsSummaryCard.jsx';
import { PreviousMatches } from '../match/PreviousMatches.jsx';
import { AwardsCard } from '../match/AwardsCard.jsx';
import { nextOverToPredict, overInProgress } from '../match/score.js';
import { loadScorecard, saveScorecard } from '../offline/scorecardCache.js';
import { useOnlineStatus } from '../offline/useOnlineStatus.js';
import { OfflineBanner } from '../offline/OfflineBanner.jsx';
import { useMatchAlerts } from '../notify/useMatchAlerts.js';
import { AlertToast, MatchAlertSettings } from '../notify/MatchAlerts.jsx';

/** How many recent balls to load when opening a match. */
const HISTORY = 60;

export function MatchPage() {
  const { id } = useParams();
  const { token, user } = useAuth();
  const [since, setSince] = useState(null);
  const [loadError, setLoadError] = useState(null); // { message, network }
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState('commentary');

  useEffect(() => {
    const controller = new AbortController();
    api('/api/matches', { signal: controller.signal })
      .then(({ matches }) => {
        const match = matches.find((m) => m.id === id);
        if (!match) setLoadError({ message: 'This match does not exist.' });
        else setSince(Math.max(0, match.lastSeq - HISTORY));
      })
      .catch(
        (err) =>
          err.name !== 'AbortError' &&
          setLoadError({ message: err.message, network: err.status === 0 }),
      );
    return () => controller.abort();
  }, [id, attempt]);

  // Opened offline with nothing cached by the service worker: try again once the network is back.
  useEffect(() => {
    if (!loadError?.network) return undefined;
    const onOnline = () => {
      setLoadError(null);
      setAttempt((n) => n + 1);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [loadError]);

  const activity = useMatchActivity(id, token);
  const alerts = useMatchAlerts();
  const online = useOnlineStatus();
  const feed = useMatchSocket(since === null ? null : id, {
    initialSince: since ?? 0,
    onMessage: (msg) => {
      activity.onMessage(msg);
      alerts.onMessage(msg);
    },
  });

  // Squads and conditions load only while one of their tabs is open.
  const squad = useSquad(id, feed.match?.lastSeq ?? null, tab === 'squad' || tab === 'conditions');

  // Keep the latest scorecard on this device, so the page can open without a network.
  useEffect(() => {
    if (feed.match) saveScorecard(id, { match: feed.match, balls: feed.balls });
  }, [id, feed.match, feed.balls]);

  // A small localStorage read; reading it each render keeps "last updated" exact.
  const saved = loadScorecard(id);
  // No live feed yet but a saved scorecard and no network (offline, unreachable, or retrying).
  const showSaved =
    !feed.match &&
    saved !== null &&
    (!online || Boolean(loadError?.network) || feed.status === 'reconnecting');
  const shown = feed.match
    ? feed
    : showSaved
      ? { status: 'offline', match: saved.match, balls: saved.balls, caughtUp: null }
      : null;

  const retry = () => {
    setLoadError(null);
    setAttempt((n) => n + 1);
  };

  const tabs = shown && [
    { id: 'commentary', label: 'Commentary', panel: <BallFeed balls={shown.balls} matchId={id} /> },
    { id: 'conditions', label: 'Conditions', panel: <ConditionsPanel squad={squad} /> },
    { id: 'squad', label: 'Squad', panel: <SquadPanel squad={squad} /> },
    {
      id: 'predict',
      label: 'Predict',
      panel: (
        <PredictPanel
          next={nextOverToPredict(shown.match, shown.balls)}
          inProgress={overInProgress(shown.match, shown.balls)}
          picks={activity.picks}
          onPredict={activity.predict}
          user={user}
        />
      ),
    },
    {
      id: 'board',
      label: 'Board',
      panel: (
        <LeaderboardPanel
          rows={activity.board}
          error={activity.boardError}
          onRetry={activity.reloadBoard}
          userId={user?.id}
        />
      ),
    },
    {
      id: 'chat',
      label: 'Chat',
      panel: (
        <ChatPanel
          messages={activity.chat}
          loadError={activity.chatError}
          onRetry={activity.reloadChat}
          onSend={activity.sendChat}
          user={user}
        />
      ),
    },
    { id: 'ask', label: 'Ask', panel: <AskPanel matchId={id} token={token} user={user} /> },
  ];

  return (
    <main className="page page-wide">
      <p className="back">
        <Link to="/">← All matches</Link>
      </p>
      {loadError && !showSaved ? (
        <ErrorState message={`Couldn't open the match. ${loadError.message}`} onRetry={retry} />
      ) : feed.status === 'error' ? (
        <ErrorState message={feed.error ?? 'Lost the live feed.'} onRetry={retry} />
      ) : !shown ? (
        <SkeletonList count={3} label="Loading match" />
      ) : (
        <MatchCentre
          feed={shown}
          notices={
            <>
              {(showSaved || !online) && <OfflineBanner savedAt={saved?.savedAt} />}
              <MatchAlertSettings
                permission={alerts.permission}
                prefs={alerts.prefs}
                onToggle={alerts.toggle}
                onEvent={alerts.setEvent}
                onAllow={alerts.allow}
                onTest={alerts.sendTest}
                testResult={alerts.testResult}
              />
              <AlertToast toast={alerts.toast} onDismiss={alerts.dismissToast} />
              <ResultToast toast={activity.toast} onDismiss={activity.dismissToast} />
              {user?.role === 'admin' && <SimulatorControls matchId={id} token={token} />}
            </>
          }
          aside={<Tabs label="Match" tabs={tabs} selected={tab} onSelect={setTab} />}
          below={
            <>
              <AwardsCard awards={activity.awards} userId={user?.id} />
              <InningsSummaries summaries={activity.summaries} />
              <PreviousMatches archives={activity.archives} />
            </>
          }
        />
      )}
    </main>
  );
}
