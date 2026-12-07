using System.Collections.Generic;
using System.Globalization;
using Ceffy;
using UnityEngine;
using YARG.Core;
using YARG.Core.Chart;
using YARG.Core.Engine.Drums;
using YARG.Gameplay.Player;

namespace YARG.Gameplay.Notation
{
    /// <summary>
    /// Bridges YARG's Pro Drums gameplay to the Ceffy-hosted notation viewer.
    ///
    /// Rebuilt from the version in the last transcript. What's different:
    ///  - The chart is rebuilt whenever drumsPlayer.NoteTrack changes (practice
    ///    section, difficulty change), not just once in OnSongStarted.
    ///  - The engine re-subscribe check and the player re-attach live in Update().
    ///  - The last chart JSON is never discarded, so a viewer reload can be answered.
    ///  - Every hand-off logs a "[Drum Notation]" line so a blank viewer can be traced.
    /// </summary>
    public class DrumNotationBehaviour : GameplayBehaviour
    {
        [SerializeField]
        private CeffyInstance _ceffyInstance;

        // Viewer state
        private bool _viewerReady;
        private bool _chartReceived;

        // Chart state (the JSON is kept so it can be re-sent at any time)
        private string _chartJson;
        private int _chartNoteCount;
        private InstrumentDifficulty<DrumNote> _builtFromTrack;
        private float _lastRebuildTime;

        // Player / engine state
        private bool _songStarted;
        private DrumsPlayer _drumsPlayer;
        private DrumsEngine _subscribedDrumsEngine;
        private float _lastAttachAttempt;

        private readonly Queue<string> _pendingNoteResults = new();
        private const int MaxPendingNoteResults = 10000;

        // ---------------------------------------------------------------
        // Lifecycle
        // ---------------------------------------------------------------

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

        protected override void GameplayDestroy()
        {
            if (_ceffyInstance != null)
            {
                _ceffyInstance.OnMessageFromCeffy -= HandleCeffyMessage;
            }

            UnsubscribeFromDrumEvents();
            _drumsPlayer = null;
            _builtFromTrack = null;
        }

        protected override void OnSongStarted()
        {
            _songStarted = true;

            UnsubscribeFromDrumEvents();
            _drumsPlayer = null;
            _builtFromTrack = null;

            Debug.Log("[Drum Notation] OnSongStarted");

            if (!TryAttachToDrumsPlayer())
            {
                Debug.LogWarning("[Drum Notation] No Pro Drums player found.");
            }
        }

        private void Update()
        {
            if (_songStarted)
            {
                if (_drumsPlayer == null)
                {
                    // The player was destroyed/recreated (or never found): look again, throttled.
                    if (Time.unscaledTime - _lastAttachAttempt > 0.5f)
                    {
                        _lastAttachAttempt = Time.unscaledTime;
                        TryAttachToDrumsPlayer();
                    }
                }
                else
                {
                    // Practice mode replaces the engine when a section is selected.
                    if (_drumsPlayer.Engine != _subscribedDrumsEngine)
                    {
                        Debug.Log("[Drum Notation] Drum engine was replaced, re-subscribing.");
                        SubscribeToDrumEvents(_drumsPlayer);
                    }

                    // Practice mode / difficulty changes can replace the note track.
                    // The cooldown protects against a property that hands out a new object every call.
                    if (!ReferenceEquals(_drumsPlayer.NoteTrack, _builtFromTrack) &&
                        Time.unscaledTime - _lastRebuildTime > 0.25f)
                    {
                        Debug.Log("[Drum Notation] NoteTrack changed, rebuilding chart.");
                        RebuildChart();
                    }
                }
            }

            if (!_chartReceived || _ceffyInstance == null)
            {
                return;
            }

            // VisualTime is in seconds and includes YARG's video calibration.
            double visualTime = GameManager.VisualTime;
            if (!double.IsFinite(visualTime))
            {
                return;
            }

            string time = visualTime.ToString("R", CultureInfo.InvariantCulture);
            _ceffyInstance.ExecuteJS($"window.yargSetPlaybackTime({time});");
        }

        // ---------------------------------------------------------------
        // Player + chart
        // ---------------------------------------------------------------

        private bool TryAttachToDrumsPlayer()
        {
            foreach (var player in GameManager.Players)
            {
                if (player is not DrumsPlayer drumsPlayer)
                {
                    continue;
                }

                if (drumsPlayer.Player.Profile.CurrentInstrument != Instrument.ProDrums)
                {
                    continue;
                }

                // Not initialised yet; try again on a later frame.
                if (drumsPlayer.Engine == null || drumsPlayer.NoteTrack == null)
                {
                    continue;
                }

                _drumsPlayer = drumsPlayer;
                SubscribeToDrumEvents(drumsPlayer);
                RebuildChart();
                return true;
            }

            return false;
        }

        private void RebuildChart()
        {
            if (_drumsPlayer == null)
            {
                return;
            }

            var track = _drumsPlayer.NoteTrack;
            if (track == null)
            {
                return;
            }

            // Mark as handled first so a failure doesn't retry every frame.
            _builtFromTrack = track;
            _lastRebuildTime = Time.unscaledTime;

            try
            {
                var data = YargDrumNotationAdapter.Convert(track, GameManager.Chart.SyncTrack);
                string json = JsonUtility.ToJson(data);

                _chartNoteCount = data.Notes.Length;

                if (json == _chartJson)
                {
                    Debug.Log("[Drum Notation] Rebuilt chart is identical to the one already sent.");
                    return;
                }

                _chartJson = json;
                SendChart();
            }
            catch (System.Exception ex)
            {
                Debug.LogException(ex);
            }
        }

        private void SendChart()
        {
            if (!_viewerReady || string.IsNullOrEmpty(_chartJson) || _ceffyInstance == null)
            {
                Debug.Log(
                    $"[Drum Notation] Chart not sent yet (viewerReady={_viewerReady}, " +
                    $"haveChart={!string.IsNullOrEmpty(_chartJson)}).");
                return;
            }

            // A new render is about to happen; hold time updates and results until it acks.
            _chartReceived = false;
            _ceffyInstance.SendToCeffy(_chartJson);

            Debug.Log($"[Drum Notation] Sent chart to viewer: {_chartNoteCount} noteheads, {_chartJson.Length} chars.");
        }

        // ---------------------------------------------------------------
        // Viewer messages
        // ---------------------------------------------------------------

        private void HandleCeffyMessage(string message)
        {
            if (string.IsNullOrEmpty(message))
            {
                return;
            }

            if (message == "viewer-ready")
            {
                Debug.Log("[Drum Notation] viewer-ready received.");
                _viewerReady = true;
                _pendingNoteResults.Clear();
                SendChart();
            }
            else if (message == "chart-received")
            {
                Debug.Log("[Drum Notation] chart-received ack.");
                _chartReceived = true;
                FlushPendingNoteResults();
            }
            else if (message.StartsWith("log:", System.StringComparison.Ordinal))
            {
                Debug.Log("[Drum Notation/JS] " + message.Substring(4));
            }
        }

        // ---------------------------------------------------------------
        // Hit / miss feedback
        // ---------------------------------------------------------------

        private void SubscribeToDrumEvents(DrumsPlayer drumsPlayer)
        {
            UnsubscribeFromDrumEvents();

            if (drumsPlayer.Engine == null)
            {
                return;
            }

            _subscribedDrumsEngine = drumsPlayer.Engine;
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
            string message = $"{result}:{YargDrumNotationAdapter.GetNoteId(note)}";

            if (!_chartReceived || _ceffyInstance == null)
            {
                if (_pendingNoteResults.Count >= MaxPendingNoteResults)
                {
                    _pendingNoteResults.Dequeue();
                }

                _pendingNoteResults.Enqueue(message);
                return;
            }

            _ceffyInstance.SendToCeffy(message);
        }

        private void FlushPendingNoteResults()
        {
            if (_ceffyInstance == null)
            {
                return;
            }

            while (_pendingNoteResults.Count > 0)
            {
                _ceffyInstance.SendToCeffy(_pendingNoteResults.Dequeue());
            }
        }
    }
}