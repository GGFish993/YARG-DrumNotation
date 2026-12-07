
import { makeMeter, notateMeasure } from './engine';
import type { Meter, Onset } from './engine';
import type { Head, Note, TupletMeta } from './types';

export interface DrumNotationNoteHead {
    Tick: number;
    Id: string;
    Key: string;
    Accent: boolean;
    Ghost: boolean;
    Flam: boolean;
}

export interface DrumNotationTimeSignature {
    Tick: number;
    Numerator: number;
    Denominator: number;
}

export interface DrumNotationTempo {
    Tick: number;
    TimeSeconds: number;
    Bpm: number;
}

export interface IncomingDrumNotationChart {
    SchemaVersion: number;
    ChartId: number;
    Ppq: number;
    Notes: DrumNotationNoteHead[];
    TimeSignatures: DrumNotationTimeSignature[];
    Tempos: DrumNotationTempo[];
}

export interface NotatedMeasure {
    startTick: number;
    endTick: number;
    numerator: number;
    denominator: number;
    meter: Meter;
    notes: Note[];
    tuplets: TupletMeta[];
}

export function* iterateNotatedMeasures(
    chart: IncomingDrumNotationChart
): Generator<NotatedMeasure, void, undefined> {
    if (!Number.isFinite(chart.Ppq) || chart.Ppq <= 0) {
        throw new Error(`Invalid chart PPQ: ${chart.Ppq}`);
    }

    const sortedNotes = [...chart.Notes].sort(
        (a, b) => a.Tick - b.Tick
    );

    for (const note of sortedNotes) {
        if (
            !Number.isFinite(note.Tick) ||
            typeof note.Key !== 'string' ||
            typeof note.Id !== 'string'
        ) {
            throw new Error('Chart contains an invalid note.');
        }
    }

    // Sort time signatures chronologically.
    const signatures = [...chart.TimeSignatures].sort(
        (a, b) => a.Tick - b.Tick
    );

    // Assume 4/4 before the first time-signature event, if necessary.
    if (
        signatures.length === 0 ||
        signatures[0].Tick > 0
    ) {
        signatures.unshift({
            Tick: 0,
            Numerator: 4,
            Denominator: 4
        });
    }

    for (const signature of signatures) {
        if (
            !Number.isFinite(signature.Tick) ||
            signature.Numerator <= 0 ||
            signature.Denominator <= 0
        ) {
            throw new Error('Chart contains an invalid time signature.');
        }
    }

    if (sortedNotes.length === 0) {
        return;
    }

    const lastNoteTick = sortedNotes[sortedNotes.length - 1].Tick;

    let measureStartTick = 0;
    let signatureIndex = 0;
    let noteIndex = 0;
    let nextTupletId = 0;
    let measureCount = 0;

    // Process the chart one measure at a time.
    while (measureStartTick <= lastNoteTick) {
        // Apply any time signatures that begin at this measure.
        while (
            signatureIndex + 1 < signatures.length &&
            signatures[signatureIndex + 1].Tick <= measureStartTick
        ) {
            signatureIndex++;
        }

        const signature = signatures[signatureIndex];

        const baseMeter = makeMeter(
            signature.Numerator,
            signature.Denominator,
            chart.Ppq
        );

        let meter = baseMeter;

        let measureEndTick =
            measureStartTick +
            baseMeter.beatsPerMeasure * baseMeter.beatTicks;

        // Handle a time signature change occurring before the current
        // measure would normally finish.
        const nextSignature = signatures[signatureIndex + 1];

        if (
            nextSignature &&
            nextSignature.Tick > measureStartTick &&
            nextSignature.Tick < measureEndTick
        ) {
            const partialBeats =
                (nextSignature.Tick - measureStartTick) /
                baseMeter.beatTicks;

            if (
                !Number.isInteger(partialBeats) ||
                partialBeats < 1
            ) {
                throw new Error(
                    `Time signature change at tick ${nextSignature.Tick} ` +
                    'does not align with a beat.'
                );
            }

            meter = {
                ...baseMeter,
                beatsPerMeasure: partialBeats
            };

            measureEndTick = nextSignature.Tick;
        }

        // One map per beat. The inner map groups all noteheads
        // occurring at the exact same tick into a chord.
        const beatGroups: Map<number, Head[]>[] =
            Array.from(
                { length: meter.beatsPerMeasure },
                () => new Map<number, Head[]>()
            );

        // Skip any notes preceding this measure.
        while (
            noteIndex < sortedNotes.length &&
            sortedNotes[noteIndex].Tick < measureStartTick
        ) {
            noteIndex++;
        }

        let currentNoteIndex = noteIndex;

        // Collect the notes belonging to this measure.
        while (
            currentNoteIndex < sortedNotes.length &&
            sortedNotes[currentNoteIndex].Tick < measureEndTick
        ) {
            const source = sortedNotes[currentNoteIndex];

            const beatIndex = Math.floor(
                (source.Tick - measureStartTick) /
                meter.beatTicks
            );

            if (
                beatIndex >= 0 &&
                beatIndex < beatGroups.length
            ) {
                const group = beatGroups[beatIndex];

                const heads = group.get(source.Tick) ?? [];

                heads.push({
                    key: source.Key,
                    id: source.Id,
                    accent: source.Accent,
                    ghost: source.Ghost
                });

                group.set(source.Tick, heads);
            }

            currentNoteIndex++;
        }

        noteIndex = currentNoteIndex;

        // Convert the beat maps into the Onset[][] format
        // expected by the notation engine.
        const beatOnsets: Onset[][] = beatGroups.map(group =>
            [...group.entries()]
                .sort(([tickA], [tickB]) => tickA - tickB)
                .map(([tick, heads]) => ({
                    tick,
                    heads
                }))
        );

        const result = notateMeasure(
            measureStartTick,
            meter,
            beatOnsets,
            () => nextTupletId++
        );

        if (measureEndTick <= measureStartTick) {
            throw new Error('Invalid measure length.');
        }

        measureCount++;

        if (measureCount > 10000) {
            throw new Error('Chart contains too many measures.');
        }

        yield {
            startTick: measureStartTick,
            endTick: measureEndTick,
            numerator: signature.Numerator,
            denominator: signature.Denominator,
            meter,
            notes: result.notes,
            tuplets: result.tuplets
        };

        measureStartTick = measureEndTick;
    }
}

export function notateChart(
    chart: IncomingDrumNotationChart
): NotatedMeasure[] {
    return [...iterateNotatedMeasures(chart)];
}