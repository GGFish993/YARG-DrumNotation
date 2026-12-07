
using System;

namespace YARG.Gameplay.Notation
{
    [Serializable]
    public class DrumNotationChartData
    {
        public int SchemaVersion = 1;

        public long ChartId;

        public long Ppq;

        public DrumNotationNoteHeadData[] Notes =
            Array.Empty<DrumNotationNoteHeadData>();

        public DrumNotationTimeSignatureData[] TimeSignatures =
            Array.Empty<DrumNotationTimeSignatureData>();

        public DrumNotationTempoData[] Tempos =
            Array.Empty<DrumNotationTempoData>();
    }

    [Serializable]
    public class DrumNotationNoteHeadData
    {
        public long Tick;
        public string Id;
        public string Key;

        public bool Accent;
        public bool Ghost;
        public bool Flam;
    }

    [Serializable]
    public class DrumNotationTimeSignatureData
    {
        public long Tick;
        public int Numerator;
        public int Denominator;
    }

    [Serializable]
    public class DrumNotationTempoData
    {
        public long Tick;
        public double TimeSeconds;
        public double Bpm;
    }
}