
using Ceffy;
using UnityEngine;
using YARG.Core;
using YARG.Gameplay;
using YARG.Gameplay.Player;
using System.Globalization;
using System.Collections.Generic;
using YARG.Core.Chart;
using YARG.Core.Engine.Drums;

namespace YARG.Gameplay.Notation
{
    public class DrumNotationBehaviour : GameplayBehaviour
    {
        private const float CHART_ACK_TIMEOUT_SECONDS = 10f;
        private const float CHART_PROGRESS_TIMEOUT_SECONDS = 30f;
        private const float VIEWER_READY_TIMEOUT_SECONDS = 30f;
        private const int MAX_CHART_SEND_ATTEMPTS = 3;

        [SerializeField]
        private CeffyInstance _ceffyInstance;

        private bool _chartReceived;
        private bool _viewerReady;
        private bool _hasChartState;
        private bool _chartRetryLimitLogged;
        private bool _chartProcessing;
        private bool _playbackPauseOverrideActive;
        private long _chartId;
        private int _chartSendAttempts;
        private float _lastChartProgressTime;
        private float _lastSentNoteSpeed = float.NaN;
        private string _currentChartJson;
        private DrumsEngine _subscribedDrumsEngine;
        private DrumsPlayer _drumsPlayer;
        private readonly Dictionary<string, string> _noteResults = new();

        protected override void GameplayAwake()
        {
            if (_ceffyInstance == null)
            {
                _ceffyInstance = FindAnyObjectByType<CeffyInstance>();
            }

            if (_ceffyInstance == null)
            {
                Debug.LogError("[Drum Notation] No CeffyInstance found!");
                return;
            }

            _ceffyInstance.OnMessageFromCeffy += HandleCeffyMessage;
        }

        private void Update()
        {
            // Practice mode replaces the section note track and engine. Keep the
            // full-song chart rendered, but follow judgments from the new engine.
            if (_drumsPlayer != null && _drumsPlayer.Engine != _subscribedDrumsEngine)
            {
                SubscribeToDrumEvents(_drumsPlayer);

                if (GameManager.IsPractice)
                {
                    _noteResults.Clear();
                    _ceffyInstance?.SendToCeffy("clear-note-results");
                }
            }

            RetryChartIfAcknowledgementTimedOut();

            // Keep notation spacing synchronized with the active highway speed.
            if (_drumsPlayer != null && _ceffyInstance != null)
            {
                float noteSpeed = _drumsPlayer.NoteSpeed;

                if (float.IsNaN(_lastSentNoteSpeed) ||
                    !Mathf.Approximately(noteSpeed, _lastSentNoteSpeed))
                {
                    SendCurrentNoteSpeed();
                }
            }

            if (!_chartReceived || _ceffyInstance == null)
            {
                return;
            }

            string time = GameManager.VisualTime.ToString("R", CultureInfo.InvariantCulture);
            _ceffyInstance.ExecuteJS($"window.yargSetPlaybackTime({time});");
        }

        protected override void GameplayDestroy()
        {
            if (_ceffyInstance != null)
            {
                _ceffyInstance.OnMessageFromCeffy -= HandleCeffyMessage;
            }

            UnsubscribeFromDrumEvents();
            _drumsPlayer = null;

            if (GameManager != null)
            {
                ReleasePlaybackPauseOverride();
            }
        }

        private void SubscribeToDrumEvents(DrumsPlayer drumsPlayer)
        {
            DrumsEngine engine = drumsPlayer.Engine;

            if (engine == _subscribedDrumsEngine)
            {
                return;
            }

            UnsubscribeFromDrumEvents();

            if (engine == null)
            {
                return;
            }

            _subscribedDrumsEngine = engine;

            _subscribedDrumsEngine.OnNoteHit += HandleNoteHit;
            _subscribedDrumsEngine.OnNoteMissed += HandleNoteMissed;
        }

        private void UnsubscribeFromDrumEvents()
        {
            if (_subscribedDrumsEngine == null)
            {
                return;
            }

            _subscribedDrumsEngine.OnNoteHit -= HandleNoteHit;
            _subscribedDrumsEngine.OnNoteMissed -= HandleNoteMissed;

            _subscribedDrumsEngine = null;
        }

        private void HandleNoteHit(int noteIndex, DrumNote note)
        {
            QueueNoteResult("note-hit", note);
        }

        private void HandleNoteMissed(int noteIndex, DrumNote note)
        {
            QueueNoteResult("note-miss", note);
        }

        private void QueueNoteResult(string result, DrumNote note)
        {
            string noteId = YargDrumNotationAdapter.GetNoteId(note);
            string message = $"{result}:{noteId}";
            _noteResults[noteId] = message;

            if (_chartReceived && _ceffyInstance != null)
            {
                _ceffyInstance.SendToCeffy(message);
            }
        }

        private void SendPendingNoteResults()
        {
            if (!_chartReceived || _ceffyInstance == null)
            {
                return;
            }

            foreach (string message in _noteResults.Values)
            {
                _ceffyInstance.SendToCeffy(message);
            }
        }

        private void SendCurrentNoteSpeed()
        {
            if (_drumsPlayer == null || _ceffyInstance == null)
            {
                return;
            }

            float noteSpeed = _drumsPlayer.NoteSpeed;
            _lastSentNoteSpeed = noteSpeed;

            string speed = noteSpeed.ToString(
                "R",
                CultureInfo.InvariantCulture
            );

            _ceffyInstance.SendToCeffy($"note-speed:{speed}");
        }

        private void HandleCeffyMessage(string message)
        {
            if (message == "viewer-ready")
            {
                if (!string.IsNullOrEmpty(_currentChartJson))
                {
                    HoldPlaybackForChart();
                }

                _viewerReady = true;
                _chartReceived = false;
                SendCurrentChart(resetRetryCount: true);
            }
            else if ((message.StartsWith("chart-processing:") ||
                      message.StartsWith("chart-progress:")) &&
                     TryGetCurrentChartId(
                         message,
                         message.StartsWith("chart-processing:")
                             ? "chart-processing:"
                             : "chart-progress:"))
            {
                _chartProcessing = true;
                _lastChartProgressTime = Time.unscaledTime;
            }
            else if (message.StartsWith("chart-received:") &&
                     TryGetCurrentChartId(message, "chart-received:"))
            {
                _chartReceived = true;
                _chartSendAttempts = 0;
                _chartRetryLimitLogged = false;
                _chartProcessing = false;
                SendCurrentNoteSpeed();
                SendPendingNoteResults();
                ReleasePlaybackPauseOverride();
            }
            else if (message.StartsWith("chart-error:") &&
                     TryGetCurrentChartId(message, "chart-error:"))
            {
                FailChartLoad($"Viewer failed to process chart {_chartId}.");
            }
        }

        private void SendCurrentChart(bool resetRetryCount = false)
        {
            if (!_viewerReady ||
                !_hasChartState ||
                _ceffyInstance == null)
            {
                return;
            }

            _chartReceived = false;

            if (resetRetryCount)
            {
                _chartSendAttempts = 0;
                _chartRetryLimitLogged = false;
                _chartProcessing = false;
            }

            if (string.IsNullOrEmpty(_currentChartJson))
            {
                _ceffyInstance.SendToCeffy("clear-chart");
                return;
            }

            _chartSendAttempts++;
            _lastChartProgressTime = Time.unscaledTime;
            _ceffyInstance.SendToCeffy(
                $"chart:{_chartId}:{_currentChartJson}"
            );
        }

        private void RetryChartIfAcknowledgementTimedOut()
        {
            if (!_hasChartState ||
                _chartReceived ||
                _chartRetryLimitLogged ||
                string.IsNullOrEmpty(_currentChartJson))
            {
                return;
            }

            if (!_viewerReady)
            {
                if (_playbackPauseOverrideActive &&
                    Time.unscaledTime - _lastChartProgressTime >= VIEWER_READY_TIMEOUT_SECONDS)
                {
                    FailChartLoad("Notation viewer did not become ready.");
                }

                return;
            }

            if (_chartSendAttempts == 0)
            {
                return;
            }

            float timeout = _chartProcessing
                ? CHART_PROGRESS_TIMEOUT_SECONDS
                : CHART_ACK_TIMEOUT_SECONDS;

            if (Time.unscaledTime - _lastChartProgressTime < timeout)
            {
                return;
            }

            if (_chartProcessing)
            {
                FailChartLoad($"Viewer stopped processing chart {_chartId}.");
                return;
            }

            if (_chartSendAttempts < MAX_CHART_SEND_ATTEMPTS)
            {
                SendCurrentChart();
                return;
            }

            FailChartLoad(
                $"Viewer did not acknowledge chart {_chartId} after " +
                $"{_chartSendAttempts} attempts."
            );
        }

        private void FailChartLoad(string reason)
        {
            if (_chartRetryLimitLogged)
            {
                return;
            }

            _chartRetryLimitLogged = true;
            _chartProcessing = false;
            Debug.LogError($"[Drum Notation] {reason}");
            ReleasePlaybackPauseOverride();
        }

        private void HoldPlaybackForChart()
        {
            if (_playbackPauseOverrideActive || _ceffyInstance == null)
            {
                return;
            }

            GameManager.OverridePause();
            _playbackPauseOverrideActive = true;
            _lastChartProgressTime = Time.unscaledTime;
        }

        private void ReleasePlaybackPauseOverride()
        {
            if (!_playbackPauseOverrideActive)
            {
                return;
            }

            _playbackPauseOverrideActive = false;
            GameManager.OverrideResume();
        }

        private bool TryGetCurrentChartId(string message, string prefix)
        {
            string chartIdText = message.Substring(prefix.Length);

            return long.TryParse(
                       chartIdText,
                       NumberStyles.None,
                       CultureInfo.InvariantCulture,
                       out long receivedChartId
                   ) &&
                   receivedChartId == _chartId &&
                   _hasChartState &&
                   !string.IsNullOrEmpty(_currentChartJson);
        }

        protected override void OnSongStarted()
        {
            _drumsPlayer = null;
            UnsubscribeFromDrumEvents();

            _chartId++;
            _chartReceived = false;
            _hasChartState = true;
            _chartSendAttempts = 0;
            _chartRetryLimitLogged = false;
            _chartProcessing = false;
            _currentChartJson = null;
            _noteResults.Clear();

            foreach (var player in GameManager.Players)
            {
                if (player is not DrumsPlayer drumsPlayer) continue;
                if (drumsPlayer.Player.Profile.CurrentInstrument != Instrument.ProDrums) continue;

                HoldPlaybackForChart();
                _drumsPlayer = drumsPlayer;
                SubscribeToDrumEvents(drumsPlayer);

                // Practice entry can replace NoteTrack before SongStarted fires.
                var data = YargDrumNotationAdapter.Convert(
                    drumsPlayer.FullNoteTrack,
                    GameManager.Chart.SyncTrack
                );

                data.ChartId = _chartId;
                _currentChartJson = JsonUtility.ToJson(data);
                _lastChartProgressTime = Time.unscaledTime;
                SendCurrentChart(resetRetryCount: true);
                return;
            }

            Debug.LogWarning("[Drum Notation] No Pro Drums player found.");
            SendCurrentChart(resetRetryCount: true);
        }
    }
}