
import { notateChart } from './notation/chartAdapter';
import type { IncomingDrumNotationChart } from './notation/chartAdapter';
import {
    renderScore,
    updatePlayhead,
    updateNoteResult
} from './renderer';

let activeChart: IncomingDrumNotationChart | null = null;

function setStatus(message: string, isError = false): void {
    const status = document.getElementById('status');

    if (!status) {
        return;
    }

    status.textContent = message;
    status.style.color = isError ? '#dc2626' : '#287c45';
}

function showChartSummary(
    chart: IncomingDrumNotationChart,
    measures: ReturnType<typeof notateChart>
): void {
    const output = document.querySelector<HTMLPreElement>(
        '#conversion-output'
    );

    if (!output) {
        return;
    }

    const writtenEvents = measures.reduce(
        (total, measure) =>
            total + measure.notes.filter(note => !note.isRest).length,
        0
    );

    const rests = measures.reduce(
        (total, measure) =>
            total + measure.notes.filter(note => note.isRest).length,
        0
    );

    const tuplets = measures.reduce(
        (total, measure) => total + measure.tuplets.length,
        0
    );

    output.textContent = [
        `PPQ: ${chart.Ppq}`,
        `Raw noteheads: ${chart.Notes.length}`,
        `Measures: ${measures.length}`,
        `Written note events: ${writtenEvents}`,
        `Rests generated: ${rests}`,
        `Tuplet groups: ${tuplets}`
    ].join('\n');
}

function secondsToTick(
    seconds: number,
    chart: IncomingDrumNotationChart
): number {
    const tempos = [...chart.Tempos]
        .filter(tempo =>
            Number.isFinite(tempo.Tick) &&
            Number.isFinite(tempo.TimeSeconds) &&
            Number.isFinite(tempo.Bpm) &&
            tempo.Bpm > 0
        )
        .sort((a, b) => a.TimeSeconds - b.TimeSeconds);

    // Defensive fallback. YARG normally supplies a tempo at tick zero.
    if (tempos.length === 0) {
        return seconds * chart.Ppq * 2;
    }

    // Find the tempo event that applies at this time.
    let activeTempo = tempos[0];

    for (const tempo of tempos) {
        if (tempo.TimeSeconds > seconds) {
            break;
        }

        activeTempo = tempo;
    }

    const ticksPerSecond =
        chart.Ppq * activeTempo.Bpm / 60;

    return activeTempo.Tick +
        (seconds - activeTempo.TimeSeconds) * ticksPerSecond;
}

function handleChartMessage(
    message: string,
    ceffy: CeffyApi
): void {
    try {
        const chart =
            JSON.parse(message) as IncomingDrumNotationChart;

        if (
            typeof chart.Ppq !== 'number' ||
            !Array.isArray(chart.Notes) ||
            !Array.isArray(chart.TimeSignatures) ||
            !Array.isArray(chart.Tempos)
        ) {
            throw new Error('Invalid chart structure.');
        }

        const measures = notateChart(chart);

        renderScore(measures);
        activeChart = chart;

        showChartSummary(chart, measures);

        if (measures.length > 0) {
            setStatus(
                `Successfully notated ${measures.length} measures. ` +
                'Scroll horizontally to follow the song.'
            );
        } else {
            setStatus('The chart contains no drum notes.');
        }

        ceffy.SendToUnity('chart-received');
    } catch (error) {
        console.error('[Notation Viewer] Chart processing failed:', error);

        setStatus(
            error instanceof Error ? error.message : String(error),
            true
        );
    }
}

function handleMessageFromUnity(
    message: string,
    ceffy: CeffyApi
): void {
    const hitPrefix = 'note-hit:';
    const missPrefix = 'note-miss:';

    if (message.startsWith(hitPrefix)) {
        const noteId = message.substring(hitPrefix.length);

        updateNoteResult(noteId, 'hit');
        return;
    }

    if (message.startsWith(missPrefix)) {
        const noteId = message.substring(missPrefix.length);

        updateNoteResult(noteId, 'miss');
        return;
    }

    // Anything else is treated as chart data.
    handleChartMessage(message, ceffy);
}

interface CeffyApi {
    SendToUnity: (message: string) => void;
    onMessageFromUnity: ((message: string) => void) | null;
}

declare global {
    interface Window {
        ceffy?: CeffyApi;

        yargSetPlaybackTime?: (seconds: number) => void;
    }
}

let connectionAttempts = 0;

function connectToCeffy(): void {
    const ceffy = window.ceffy;

    if (!ceffy) {
        connectionAttempts++;

        if (connectionAttempts < 50) {
            window.setTimeout(connectToCeffy, 100);
        } else {
            setStatus('Could not connect to Ceffy.', true);
            console.error('[Notation Viewer] Ceffy API not found.');
        }

        return;
    }

    ceffy.onMessageFromUnity = (message: string) => {
        handleMessageFromUnity(message, ceffy);
    };

    window.yargSetPlaybackTime = (seconds: number) => {
        if (!activeChart || !Number.isFinite(seconds)) {
            return;
        }

        const tick = secondsToTick(seconds, activeChart);

        updatePlayhead(tick);
    };

    // Tell Unity that the chart receiver is ready.
    ceffy.SendToUnity('viewer-ready');

    setStatus('Connected. Waiting for a YARG chart...');
}

connectToCeffy();