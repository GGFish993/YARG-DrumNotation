
using Ceffy;
using UnityEngine;
using YARG.Core;
using YARG.Gameplay;
using YARG.Gameplay.Player;
using System.Globalization;

namespace YARG.Gameplay.Notation
{
    public class DrumNotationBehaviour : GameplayBehaviour
    {
        [SerializeField]
        private CeffyInstance _ceffyInstance;

        private bool _chartReceived;
        private bool _viewerReady;
        private string _pendingChartJson;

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
            if (!_chartReceived || _ceffyInstance == null)
            {
                return;
            }

            // VisualTime is in seconds and includes YARG's video calibration.
            string time = GameManager.VisualTime.ToString(
                "R",
                CultureInfo.InvariantCulture
            );

            _ceffyInstance.ExecuteJS(
                $"window.yargSetPlaybackTime({time});"
            );
        }

        protected override void GameplayDestroy()
        {
            if (_ceffyInstance != null)
            {
                _ceffyInstance.OnMessageFromCeffy -= HandleCeffyMessage;
            }
        }

        private void HandleCeffyMessage(string message)
        {
            if (message == "viewer-ready")
            {
                _viewerReady = true;
                _chartReceived = false;

                SendPendingChart();
            }
            else if (message == "chart-received")
            {
                _chartReceived = true;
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

                var data = YargDrumNotationAdapter.Convert(
                    drumsPlayer.NoteTrack,
                    GameManager.Chart.SyncTrack
                );

                _pendingChartJson = JsonUtility.ToJson(data);

                SendPendingChart();

                return;
            }

            Debug.LogWarning(
                "[Drum Notation] No Pro Drums player found."
            );
        }
    }
}