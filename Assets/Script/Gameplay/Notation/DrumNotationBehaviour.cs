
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
        [SerializeField]
        private CeffyInstance _ceffyInstance;

        private bool _chartReceived;
        private bool _viewerReady;
        private string _pendingChartJson;
        private DrumsEngine _subscribedDrumsEngine;
        private DrumsPlayer _drumsPlayer;
        private readonly Queue<string> _pendingNoteResults = new();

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
            // Practice mode can replace the drum engine when selecting a section.
            // If that happens, move our event subscriptions to the new engine.
            if (_drumsPlayer != null && _drumsPlayer.Engine != _subscribedDrumsEngine)
            {
                SubscribeToDrumEvents(_drumsPlayer);
            }

            if (!_chartReceived || _ceffyInstance == null) return;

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
        }

        private void SubscribeToDrumEvents(DrumsPlayer drumsPlayer)
        {
            UnsubscribeFromDrumEvents();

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
            string message =
                $"{result}:{YargDrumNotationAdapter.GetNoteId(note)}";

            if (!_chartReceived)
            {
                _pendingNoteResults.Enqueue(message);
                return;
            }

            if (_ceffyInstance != null)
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

            while (_pendingNoteResults.Count > 0)
            {
                _ceffyInstance.SendToCeffy(
                    _pendingNoteResults.Dequeue()
                );
            }
        }

        private void HandleCeffyMessage(string message)
        {
            if (message == "viewer-ready")
            {
                _viewerReady = true;
                _chartReceived = false;
                _pendingNoteResults.Clear();

                SendPendingChart();
            }
            else if (message == "chart-received")
            {
                _chartReceived = true;
                SendPendingNoteResults();
            }
        }

        private void SendPendingChart()
        {
            if (!_viewerReady ||
                string.IsNullOrEmpty(_pendingChartJson) ||
                _ceffyInstance == null)
            {
                return;
            }

            _ceffyInstance.SendToCeffy(_pendingChartJson);
            _pendingChartJson = null;
        }

        protected override void OnSongStarted()
        {
            _drumsPlayer = null;
            UnsubscribeFromDrumEvents();

            foreach (var player in GameManager.Players)
            {
                if (player is not DrumsPlayer drumsPlayer) continue;
                if (drumsPlayer.Player.Profile.CurrentInstrument != Instrument.ProDrums) continue;

                _drumsPlayer = drumsPlayer;
                SubscribeToDrumEvents(drumsPlayer);

                var data = YargDrumNotationAdapter.Convert(
                    drumsPlayer.NoteTrack,
                    GameManager.Chart.SyncTrack
                );

                _pendingChartJson = JsonUtility.ToJson(data);
                SendPendingChart();
                return;
            }

            Debug.LogWarning("[Drum Notation] No Pro Drums player found.");
        }
    }
}