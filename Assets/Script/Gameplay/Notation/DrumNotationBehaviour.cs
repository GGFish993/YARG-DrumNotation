
using Ceffy;
using UnityEngine;
using YARG.Core;
using YARG.Gameplay;
using YARG.Gameplay.Player;

namespace YARG.Gameplay.Notation
{
    public class DrumNotationBehaviour : GameplayBehaviour
    {
        [SerializeField]
        private CeffyInstance _ceffyInstance;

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

        protected override void GameplayDestroy()
        {
            if (_ceffyInstance != null)
            {
                _ceffyInstance.OnMessageFromCeffy -= HandleCeffyMessage;
            }
        }

        private void HandleCeffyMessage(string message)
        {
            if (message != "viewer-ready")
            {
                return;
            }

            _viewerReady = true;
            SendPendingChart();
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