
import { iterateNotatedMeasures } from './notation/chartAdapter';
import type {
    IncomingDrumNotationChart,
    NotatedMeasure
} from './notation/chartAdapter';
import {
    clearNoteResults,
    renderScore,
    renderScoreProgressively,
    setNotationSpeed,
    updatePlayhead,
    updateNoteResult
} from './renderer';

let activeChart: IncomingDrumNotationChart | null = null;
let chartRequestId = 0;
let activeMeasures: NotatedMeasure[] = [];
let currentPlaybackSeconds = 0;
const noteResults = new Map<string, 'hit' | 'miss'>();
let layoutRequestId = 0;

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
    measures: NotatedMeasure[]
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

async function rerenderActiveScore(): Promise<void> {
    if (!activeChart || activeMeasures.length === 0) {
        return;
    }

    const requestId = ++layoutRequestId;
    const chart = activeChart;
    const measures = activeMeasures;

    const rendered = await renderScoreProgressively(
        measures,
        () => requestId !== layoutRequestId,
        () => {}
    );

    if (!rendered || requestId !== layoutRequestId) {
        return;
    }

    // Restore the hit/miss feedback after the score is redrawn.
    noteResults.forEach((result, noteId) => {
        updateNoteResult(noteId, result);
    });

    // Restore the playhead at the current musical position.
    updatePlayhead(
        secondsToTick(currentPlaybackSeconds, chart)
    );
}

async function handleChartMessage(
    message: string,
    expectedChartId: number,
    ceffy: CeffyApi
): Promise<void> {
    const requestId = ++chartRequestId;
    layoutRequestId++;
    activeMeasures = [];
    noteResults.clear();

    try {
        activeChart = null;
        renderScore([]);
        setStatus('Preparing drum notation...');
        await new Promise<void>(resolve =>
            window.setTimeout(resolve, 0)
        );

        if (requestId !== chartRequestId) {
            return;
        }

        const chart =
            JSON.parse(message) as IncomingDrumNotationChart;

        if (
            !Number.isSafeInteger(chart.ChartId) ||
            chart.ChartId !== expectedChartId ||
            typeof chart.Ppq !== 'number' ||
            !Array.isArray(chart.Notes) ||
            !Array.isArray(chart.TimeSignatures) ||
            !Array.isArray(chart.Tempos)
        ) {
            throw new Error('Invalid chart structure.');
        }

        const measures: NotatedMeasure[] = [];

        for (const measure of iterateNotatedMeasures(chart)) {
            if (requestId !== chartRequestId) {
                return;
            }

            measures.push(measure);

            if (measures.length % 8 === 0) {
                setStatus(
                    `Preparing notation (${measures.length} measures)...`
                );
                ceffy.SendToUnity(`chart-progress:${expectedChartId}`);
                await new Promise<void>(resolve =>
                    window.setTimeout(resolve, 0)
                );
            }
        }

        const rendered = await renderScoreProgressively(
            measures,
            () => requestId !== chartRequestId,
            renderedMeasures => {
                setStatus(
                    `Rendering notation (${renderedMeasures}/` +
                    `${measures.length} measures)...`
                );
                ceffy.SendToUnity(`chart-progress:${expectedChartId}`);
            }
        );

        if (!rendered || requestId !== chartRequestId) {
            return;
        }

        activeChart = chart;
        activeMeasures = measures;
        noteResults.clear();
        showChartSummary(chart, measures);

        if (measures.length > 0) {
            setStatus(
                `Successfully notated ${measures.length} measures. ` +
                'Scroll horizontally to follow the song.'
            );
        } else {
            setStatus('The chart contains no drum notes.');
        }

        ceffy.SendToUnity(`chart-received:${expectedChartId}`);
    } catch (error) {
        if (requestId !== chartRequestId) {
            return;
        }

        console.error('[Notation Viewer] Chart processing failed:', error);
        activeChart = null;
        renderScore([]);

        setStatus(
            error instanceof Error ? error.message : String(error),
            true
        );
        ceffy.SendToUnity(`chart-error:${expectedChartId}`);
    }
}

function handleMessageFromUnity(
    message: string,
    ceffy: CeffyApi
): void {
    const hitPrefix = 'note-hit:';
    const missPrefix = 'note-miss:';
    const chartPrefix = 'chart:';
    const speedPrefix = 'note-speed:';

    if (message === 'clear-chart') {
        chartRequestId++;
        renderScore([]);
        activeChart = null;
        activeMeasures = [];
        noteResults.clear();
        layoutRequestId++;

        const summary = document.querySelector<HTMLPreElement>(
            '#conversion-output'
        );

        if (summary) {
            summary.textContent = '';
        }

        setStatus('No Pro Drums chart is available.');
        return;
    }

    if (message.startsWith(speedPrefix)) {
        const noteSpeed = Number(
            message.substring(speedPrefix.length)
        );

        if (Number.isFinite(noteSpeed) && noteSpeed >= 0) {
            setNotationSpeed(noteSpeed);
            void rerenderActiveScore();
        }

        return;
    }

    if (message === 'clear-note-results') {
        noteResults.clear();
        clearNoteResults();
        return;
    }

    if (message.startsWith(hitPrefix)) {
        const noteId = message.substring(hitPrefix.length);

        noteResults.set(noteId, 'hit');
        updateNoteResult(noteId, 'hit');
        return;
    }

    if (message.startsWith(missPrefix)) {
        const noteId = message.substring(missPrefix.length);

        noteResults.set(noteId, 'miss');
        updateNoteResult(noteId, 'miss');
        return;
    }

    if (message.startsWith(chartPrefix)) {
        const idEnd = message.indexOf(':', chartPrefix.length);
        const chartId = Number(
            message.substring(chartPrefix.length, idEnd)
        );

        if (
            idEnd < 0 ||
            !Number.isSafeInteger(chartId)
        ) {
            setStatus('Received an invalid chart message.', true);
            return;
        }

        ceffy.SendToUnity(`chart-processing:${chartId}`);
        void handleChartMessage(
            message.substring(idEnd + 1),
            chartId,
            ceffy
        );
        return;
    }

    console.warn('[Notation Viewer] Ignoring unknown Unity message.');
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

        currentPlaybackSeconds = seconds;

        const tick = secondsToTick(seconds, activeChart);

        updatePlayhead(tick);
    };

    setStatus('Connected. Waiting for a YARG chart...');

    // Tell Unity that the chart receiver is ready.
    ceffy.SendToUnity('viewer-ready');
}

connectToCeffy();