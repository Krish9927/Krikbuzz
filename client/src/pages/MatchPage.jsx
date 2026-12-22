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
import { SimulatorControls } from '../match/SimulatorControls.jsx';
import { InningsSummaries } from '../match/InningsSummaryCard.jsx';
import { nextOverToPredict, overInProgress } from '../match/score.js';

/** How many recent balls to load when opening a match. */
const HISTORY = 60;

export function MatchPage() {
  const { id } = useParams();
  const { token, user } = useAuth();
  const [since, setSince] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState('commentary');

  useEffect(() => {
    const controller = new AbortController();
    api('/api/matches', { signal: controller.signal })
      .then(({ matches }) => {
        const match = matches.find((m) => m.id === id);
        if (!match) setLoadError('This match does not exist.');
        else setSince(Math.max(0, match.lastSeq - HISTORY));
      })
      .catch((err) => err.name !== 'AbortError' && setLoadError(err.message));
    return () => controller.abort();
  }, [id, attempt]);

  const activity = useMatchActivity(id, token);
  const feed = useMatchSocket(since === null ? null : id, {
    initialSince: since ?? 0,
    onMessage: activity.onMessage,
  });

  const retry = () => {
    setLoadError(null);
    setAttempt((n) => n + 1);
  };

  const tabs = feed.match && [
    { id: 'commentary', label: 'Commentary', panel: <BallFeed balls={feed.balls} /> },
    {
      id: 'predict',
      label: 'Predict',
      panel: (
        <PredictPanel
          next={nextOverToPredict(feed.match, feed.balls)}
          inProgress={overInProgress(feed.match, feed.balls)}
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
      {loadError ? (
        <ErrorState message={`Couldn't open the match. ${loadError}`} onRetry={retry} />
      ) : feed.status === 'error' ? (
        <ErrorState message={feed.error ?? 'Lost the live feed.'} onRetry={retry} />
      ) : !feed.match ? (
        <SkeletonList count={3} label="Loading match" />
      ) : (
        <MatchCentre
          feed={feed}
          notices={
            <>
              <ResultToast toast={activity.toast} onDismiss={activity.dismissToast} />
              {user?.role === 'admin' && <SimulatorControls matchId={id} token={token} />}
            </>
          }
          aside={<Tabs label="Match" tabs={tabs} selected={tab} onSelect={setTab} />}
          below={<InningsSummaries summaries={activity.summaries} />}
        />
      )}
    </main>
  );
}
