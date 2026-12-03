
using System;
using System.Collections.Generic;
using UnityEngine;
using YARG.Core;
using YARG.Core.Chart;

namespace YARG.Gameplay.Notation
{
    public static class YargDrumNotationAdapter
    {
        /// <summary>
        /// Converts an active YARG Pro Drums difficulty into
        /// data that our TypeScript notation viewer understands.
        /// </summary>
        public static DrumNotationChartData Convert(
            InstrumentDifficulty<DrumNote> noteTrack,
            SyncTrack syncTrack)
        {
            if (noteTrack == null)
                throw new ArgumentNullException(nameof(noteTrack));

            if (syncTrack == null)
                throw new ArgumentNullException(nameof(syncTrack));

            if (noteTrack.Instrument != Instrument.ProDrums)
            {
                throw new NotSupportedException(
                    $"Unsupported drum instrument: {noteTrack.Instrument}. " +
                    "The notation adapter currently supports Pro Drums."
                );
            }

            var noteHeads = new List<DrumNotationNoteHeadData>();

            // Each entry in Notes represents a note or chord.
            // AllNotes includes the parent note and its child notes.
            foreach (DrumNote chord in noteTrack.Notes)
            {
                foreach (DrumNote note in chord.AllNotes)
                {
                    if (!TryMapPad(note, out string key))
                    {
                        Debug.LogWarning(
                            $"[Drum Notation] Unsupported drum pad: {note.Pad}"
                        );

                        continue;
                    }

                    noteHeads.Add(new DrumNotationNoteHeadData
                    {
                        Tick = note.Tick,
                        Id = GetNoteId(note),
                        Key = key,

                        Accent = note.IsAccent,
                        Ghost = note.IsGhost,
                        Flam = note.IsFlam
                    });
                }
            }

            // Ensure deterministic chronological ordering.
            noteHeads.Sort((a, b) =>
            {
                int tickComparison = a.Tick.CompareTo(b.Tick);

                if (tickComparison != 0)
                    return tickComparison;

                return string.CompareOrdinal(a.Id, b.Id);
            });

            return new DrumNotationChartData
            {
                Ppq = syncTrack.Resolution,
                Notes = noteHeads.ToArray(),

                TimeSignatures = BuildTimeSignatures(syncTrack),
                Tempos = BuildTempos(syncTrack)
            };
        }

        /// <summary>
        /// Creates a stable identifier for a YARG drum note.
        /// This same method will be used when receiving hit/miss events.
        /// </summary>
        public static string GetNoteId(DrumNote note)
        {
            if (note == null)
                throw new ArgumentNullException(nameof(note));

            return $"{note.Tick}:{note.Pad}:{note.Stem}:" +
                   $"{(note.IsDoubleKick ? "double" : "normal")}";
        }

        /// <summary>
        /// Maps YARG's Pro Drums pads to the Music Charts Tools
        /// percussion staff positions.
        /// </summary>
        private static bool TryMapPad(DrumNote note, out string key)
        {
            // Double kicks use a separate staff position.
            if (note.IsDoubleKick)
            {
                key = "e/4";
                return true;
            }

            switch ((FourLaneDrumPad)note.Pad)
            {
                case FourLaneDrumPad.Kick:
                    key = "f/4";
                    return true;

                case FourLaneDrumPad.RedDrum:
                    key = "c/5";
                    return true;

                case FourLaneDrumPad.YellowDrum:
                    key = "e/5";
                    return true;

                case FourLaneDrumPad.BlueDrum:
                    key = "d/5";
                    return true;

                case FourLaneDrumPad.GreenDrum:
                    key = "a/4";
                    return true;

                case FourLaneDrumPad.YellowCymbal:
                    key = "g/5/x2";
                    return true;

                case FourLaneDrumPad.BlueCymbal:
                    key = "f/5/x2";
                    return true;

                case FourLaneDrumPad.GreenCymbal:
                    key = "a/5/x2";
                    return true;

                default:
                    key = null;
                    return false;
            }
        }

        private static DrumNotationTimeSignatureData[] BuildTimeSignatures(
            SyncTrack syncTrack)
        {
            var result = new List<DrumNotationTimeSignatureData>();

            foreach (var timeSignature in syncTrack.TimeSignatures)
            {
                result.Add(new DrumNotationTimeSignatureData
                {
                    Tick = timeSignature.Tick,
                    Numerator = (int)timeSignature.Numerator,
                    Denominator = (int)timeSignature.Denominator
                });
            }

            // Defensive fallback.
            if (result.Count == 0)
            {
                result.Add(new DrumNotationTimeSignatureData
                {
                    Tick = 0,
                    Numerator = 4,
                    Denominator = 4
                });
            }

            return result.ToArray();
        }

        private static DrumNotationTempoData[] BuildTempos(
            SyncTrack syncTrack)
        {
            var result = new List<DrumNotationTempoData>();

            foreach (var tempo in syncTrack.Tempos)
            {
                result.Add(new DrumNotationTempoData
                {
                    Tick = tempo.Tick,
                    TimeSeconds = tempo.Time,
                    Bpm = tempo.BeatsPerMinute
                });
            }

            // Defensive fallback.
            if (result.Count == 0)
            {
                result.Add(new DrumNotationTempoData
                {
                    Tick = 0,
                    TimeSeconds = 0,
                    Bpm = 120
                });
            }

            return result.ToArray();
        }
    }
}