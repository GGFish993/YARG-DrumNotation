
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
            // Find Ceffy automatically if it wasn't assigned in the Inspector.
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
            if (message == "viewer-ready")
            {
                Debug.Log("[Drum Notation] Ceffy viewer is ready.");

                _viewerReady = true;
                SendPendingChart();
            }
            else if (message == "chart-received")
            {
                Debug.Log("[Drum Notation] Ceffy successfully received the chart!");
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

            Debug.Log("[Drum Notation] Sent chart JSON to Ceffy.");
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

                Debug.Log(
                    $"[Drum Notation] Chart converted! " +
                    $"Notes: {data.Notes.Length}, " +
                    $"JSON size: {_pendingChartJson.Length} characters."
                );

                // Send immediately if the browser is already ready.
                // Otherwise, SendPendingChart will send it when it becomes ready.
                SendPendingChart();

                return;
            }

            Debug.LogWarning(
                "[Drum Notation] No Pro Drums player found."
            );
        }
    }
}