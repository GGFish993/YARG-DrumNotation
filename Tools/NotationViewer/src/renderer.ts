import {
    BarlineType,
    Beam,
    Dot,
    Flow,
    Formatter,
    Glyph,
    GraceNote,
    GraceNoteGroup,
    ModifierPosition,
    Parenthesis,
    Renderer,
    Stave,
    StaveNote,
    Tuplet,
    Voice
} from 'vexflow';

import type { RenderContext } from 'vexflow';
import type { Note } from './notation/types';
import type { NotatedMeasure } from './notation/chartAdapter';

interface PlaybackAnchor {
    tick: number;
    x: number;
}

interface RenderedMeasure {
    startTick: number;
    endTick: number;
    element: HTMLDivElement;
    playhead: HTMLDivElement;
    anchors: PlaybackAnchor[];
}

let renderedMeasures: RenderedMeasure[] = [];
let scoreOutput: HTMLDivElement | null = null;
let activeMeasureIndex = -1;
let notationSpeedScale = 1;

const noteResultMarkers = new Map<string, HTMLDivElement>();
const noteHeadElements = new Map<string, SVGElement>();

export function setNotationSpeed(noteSpeed: number): void {
    if (!Number.isFinite(noteSpeed) || noteSpeed < 0) {
        return;
    }

    // YARG's default Note Speed is 6.
    // Keep a minimum width so notation remains readable at very low speeds.
    notationSpeedScale = Math.max(0.4, noteSpeed / 6);
}

function drawAccentGlyph(
    context: RenderContext,
    x: number,
    y: number,
    originX: number,
    originY: number,
    scale: number
): void {
    const glyph = new Glyph('articAccentAbove', scale);

    glyph.setOrigin(originX, originY);

    context.openGroup('accent');
    context.setFillStyle('#000');
    context.setStrokeStyle('#000');

    glyph.render(context, x, y);

    context.closeGroup();
}

function drawAccents(
    context: RenderContext,
    stave: Stave,
    notes: Note[],
    staveNotes: StaveNote[]
): void {
    const gap = stave.getSpacingBetweenLines();
    const topLineY = stave.getYForLine(0);

    context.save();

    staveNotes.forEach((staveNote, index) => {
        const note = notes[index];
        const accents = note.accents ?? [];

        if (accents.length === 0) {
            return;
        }

        const ys = staveNote.getYs();

        const wholeChord = note.notes.every(key =>
            accents.includes(key)
        );

        if (wholeChord) {
            const { x } = staveNote.getModifierStartXY(
                ModifierPosition.ABOVE,
                0
            );

            drawAccentGlyph(
                context,
                x,
                Math.min(...ys, topLineY) - gap,
                0.5,
                1,
                Flow.NOTATION_FONT_SCALE
            );

            return;
        }

        accents.forEach(key => {
            const keyIndex = note.notes.indexOf(key);

            if (keyIndex < 0) {
                return;
            }

            const { x } = staveNote.getModifierStartXY(
                ModifierPosition.RIGHT,
                keyIndex
            );

            drawAccentGlyph(
                context,
                x + gap / 2,
                ys[keyIndex],
                0.2,
                0.5,
                Flow.NOTATION_FONT_SCALE * 0.8
            );
        });
    });

    context.restore();
}

function getMeasureWidth(measure: NotatedMeasure): number {
    const graceNoteCount = measure.notes.reduce(
        (total, note) => total + (note.graceNotes?.length ?? 0),
        0
    );

    // Give measures with more events more room.
    const baseWidth = Math.max(
        360,
        240 +
        measure.notes.length * 36 +
        graceNoteCount * 18 +
        measure.tuplets.length * 12
    );

    return Math.max(
        160,
        Math.round(baseWidth * notationSpeedScale)
    );
}

function addNoteResultMarker(
    container: HTMLDivElement,
    noteHead: {
        getAbsoluteX(): number;
        getY(): number;
        getWidth(): number;
        getSVGElement(): SVGElement | undefined;
    },
    noteId: string | null | undefined,
    staffSpace: number
): void {
    if (!noteId) {
        return;
    }

    const marker = document.createElement('div');
    marker.className = 'notation-note-result';
    marker.dataset.noteId = noteId;

    const width = noteHead.getWidth() + 10;
    const height = staffSpace + 8;

    marker.style.left = `${noteHead.getAbsoluteX() - 5}px`;
    marker.style.top = `${noteHead.getY() - height / 2}px`;
    marker.style.width = `${width}px`;
    marker.style.height = `${height}px`;

    container.append(marker);
    noteResultMarkers.set(noteId, marker);

    const noteHeadElement = noteHead.getSVGElement();

    if (noteHeadElement) {
        noteHeadElements.set(noteId, noteHeadElement);
    }
}

function renderMeasure(
    measure: NotatedMeasure,
    output: HTMLDivElement,
    measureNumber: number,
    showClef: boolean,
    showTimeSignature: boolean
): RenderedMeasure {
    const measureElement = document.createElement('div');
    measureElement.className = 'measure';

    measureElement.dataset.startTick = String(measure.startTick);
    measureElement.dataset.endTick = String(measure.endTick);
    measureElement.dataset.measureIndex = String(measureNumber - 1);

    const notationContainer = document.createElement('div');
    notationContainer.className = 'measure-notation';

    const width = getMeasureWidth(measure);

    // The stave has 20px margins on each side.
    // Overlap adjacent measure containers by those 40px.
    measureElement.style.width = `${width - 40}px`;

    measureElement.append(notationContainer);
    output.append(measureElement);

    const renderer = new Renderer(
        notationContainer,
        Renderer.Backends.SVG
    );

    renderer.resize(width, 240);

    const context = renderer.getContext();

    const stave = new Stave(20, 50, width - 40);

    // Only the first measure has a beginning barline.
    // Every later measure uses the previous measure's ending barline.
    if (!showClef) {
        stave.setBegBarType(BarlineType.NONE);
    }

    if (showClef) {
        stave.addClef('percussion');
    }

    if (showTimeSignature) {
        stave.addTimeSignature(
            `${measure.numerator}/${measure.denominator}`
        );
    }

    stave.setContext(context).draw();

    const tupletGroups = new Map<number, StaveNote[]>();
    const graceNotesByNote: GraceNote[][] = [];

    const staveNotes = measure.notes.map(note => {
        const isMeasureRest =
            note.isRest && measure.notes.length === 1;

        const staveNote = new StaveNote({
            keys: note.notes,

            duration:
                `${note.duration}${'d'.repeat(note.dots)}` +
                `${note.isRest ? 'r' : ''}`,

            align_center: isMeasureRest,
            stem_direction: -1
        });

        let graceNotesForNote: GraceNote[] = [];

        // Flam grace notes.
        if (note.graceNotes?.length) {
            const graceNotes = note.graceNotes.map(keys =>
                new GraceNote({
                    keys,
                    duration: '8',
                    slash: true,
                    stem_direction: -1
                })
            );

            const graceGroup = new GraceNoteGroup(graceNotes, false);
            graceNotesForNote = graceNotes;

            if (graceNotes.length > 1) {
                graceGroup.beamNotes();
            }

            staveNote.addModifier(graceGroup, 0);
        }

        // Ghost notes.
        if (!note.isRest && note.ghosts?.length) {
            staveNote.keys.forEach((key, keyIndex) => {
                if (note.ghosts?.includes(key)) {
                    staveNote.addModifier(
                        new Parenthesis(ModifierPosition.LEFT),
                        keyIndex
                    );

                    staveNote.addModifier(
                        new Parenthesis(ModifierPosition.RIGHT),
                        keyIndex
                    );
                }
            });
        }

        // Dotted notes.
        if (note.dots > 0) {
            Dot.buildAndAttach([staveNote], {
                all: true
            });
        }

        // Tuplet groups.
        if (note.tupletId !== undefined) {
            const group = tupletGroups.get(note.tupletId) ?? [];

            group.push(staveNote);
            tupletGroups.set(note.tupletId, group);
        }

        graceNotesByNote.push(graceNotesForNote);

        return staveNote;
    });

    const voice = new Voice({
        num_beats: measure.numerator,
        beat_value: measure.denominator
    })
        .setStrict(false)
        .addTickables(staveNotes);

    const tuplets = measure.tuplets
        .filter(meta => (tupletGroups.get(meta.id)?.length ?? 0) > 1)
        .map(meta =>
            new Tuplet(
                tupletGroups.get(meta.id) as StaveNote[],
                {
                    num_notes: meta.numNotes,
                    notes_occupied: meta.notesOccupied,
                    ratioed: false,
                    location: -1
                }
            )
        );

    const beams = Beam.generateBeams(staveNotes, {
        flat_beams: true,
        stem_direction: -1
    });

    // Format the notes across the actual available stave width.
    const noteStartX = stave.getNoteStartX();
    const noteEndX = stave.getNoteEndX();

    new Formatter()
        .joinVoices([voice])
        .format([voice], noteEndX - noteStartX);

    voice.draw(context, stave);

    beams.forEach(beam => {
        beam.setContext(context).draw();
    });

    tuplets.forEach(tuplet => {
        tuplet.setContext(context).draw();
    });

    drawAccents(context, stave, measure.notes, staveNotes);

    // Create a result marker for every individual notehead.
    const staffSpace = stave.getSpacingBetweenLines();

    measure.notes.forEach((note, noteIndex) => {
        const staveNote = staveNotes[noteIndex];

        // Main noteheads.
        staveNote.noteHeads.forEach((noteHead, headIndex) => {
            addNoteResultMarker(
                notationContainer,
                noteHead,
                note.noteIds[headIndex],
                staffSpace
            );
        });

        // Flam grace noteheads.
        const graceNotes = graceNotesByNote[noteIndex];

        graceNotes.forEach((graceNote, graceIndex) => {
            const graceIds = note.graceNoteIds?.[graceIndex] ?? [];

            graceNote.noteHeads.forEach((noteHead, headIndex) => {
                addNoteResultMarker(
                    notationContainer,
                    noteHead,
                    graceIds[headIndex],
                    staffSpace
                );
            });
        });
    });

    // Collect the horizontal positions of the written events.
    const anchors: PlaybackAnchor[] = staveNotes.map(
        (staveNote, index) => ({
            tick:
                measure.notes[index].sourceTick ??
                measure.notes[index].tick,

            x: staveNote.getAbsoluteX()
        })
    );

    anchors.sort((a, b) => a.tick - b.tick);

    // Include measure boundaries when they don't already have an event.
    if (!anchors.some(anchor => anchor.tick === measure.startTick)) {
        anchors.unshift({
            tick: measure.startTick,
            x: stave.getNoteStartX()
        });
    }

    if (!anchors.some(anchor => anchor.tick === measure.endTick)) {
        anchors.push({
            tick: measure.endTick,
            x: stave.getNoteEndX()
        });
    }

    const playhead = document.createElement('div');
    playhead.className = 'notation-playhead';
    playhead.style.display = 'none';

    notationContainer.append(playhead);

    return {
        startTick: measure.startTick,
        endTick: measure.endTick,
        element: measureElement,
        playhead,
        anchors
    };
}

function beginScoreRender(): HTMLDivElement {
    const output = document.querySelector<HTMLDivElement>('#output');

    if (!output) {
        throw new Error('Could not find notation output element.');
    }

    renderedMeasures = [];
    scoreOutput = output;
    activeMeasureIndex = -1;
    noteResultMarkers.clear();
        noteHeadElements.clear();

    // Clear the previous song before drawing the new one.
    output.replaceChildren();

    return output;
}

function renderMeasureAt(
    measures: NotatedMeasure[],
    output: HTMLDivElement,
    index: number,
    previousTimeSignature: string
): string {
    const measure = measures[index];
    const currentTimeSignature =
        `${measure.numerator}/${measure.denominator}`;

    const showClef = index === 0;

    const showTimeSignature =
        index === 0 ||
        currentTimeSignature !== previousTimeSignature;

    renderedMeasures.push(
        renderMeasure(
            measure,
            output,
            index + 1,
            showClef,
            showTimeSignature
        )
    );

    return currentTimeSignature;
}

export function renderScore(measures: NotatedMeasure[]): void {
    const output = beginScoreRender();
    let previousTimeSignature = '';

    measures.forEach((_, index) => {
        previousTimeSignature = renderMeasureAt(
            measures,
            output,
            index,
            previousTimeSignature
        );
    });
}

export async function renderScoreProgressively(
    measures: NotatedMeasure[],
    isCancelled: () => boolean,
    onProgress: (renderedMeasures: number) => void
): Promise<boolean> {
    const output = beginScoreRender();
    let previousTimeSignature = '';

    for (let index = 0; index < measures.length; index++) {
        if (isCancelled()) {
            return false;
        }

        previousTimeSignature = renderMeasureAt(
            measures,
            output,
            index,
            previousTimeSignature
        );

        if ((index + 1) % 8 === 0) {
            onProgress(index + 1);
            await new Promise<void>(resolve =>
                window.setTimeout(resolve, 0)
            );
        }
    }

    if (measures.length % 8 !== 0) {
        onProgress(measures.length);
    }

    return !isCancelled();
}

function getXForTick(
    anchors: PlaybackAnchor[],
    tick: number
): number {
    if (anchors.length === 0) {
        return 0;
    }

    if (tick <= anchors[0].tick) {
        return anchors[0].x;
    }

    const last = anchors[anchors.length - 1];

    if (tick >= last.tick) {
        return last.x;
    }

    for (let i = 1; i < anchors.length; i++) {
        const left = anchors[i - 1];
        const right = anchors[i];

        if (tick > right.tick) {
            continue;
        }

        const tickRange = right.tick - left.tick;

        if (tickRange <= 0) {
            return right.x;
        }

        const progress =
            (tick - left.tick) / tickRange;

        return left.x + (right.x - left.x) * progress;
    }

    return last.x;
}

export function updatePlayhead(tick: number): void {
    if (
        !scoreOutput ||
        renderedMeasures.length === 0 ||
        !Number.isFinite(tick)
    ) {
        return;
    }

    let measureIndex = renderedMeasures.findIndex(
        measure =>
            tick >= measure.startTick &&
            tick < measure.endTick
    );

    // Clamp playback outside the score to its nearest measure.
    if (measureIndex < 0) {
        measureIndex =
            tick < renderedMeasures[0].startTick
                ? 0
                : renderedMeasures.length - 1;
    }

    const measure = renderedMeasures[measureIndex];

    if (activeMeasureIndex !== measureIndex) {
        if (activeMeasureIndex >= 0) {
            renderedMeasures[
                activeMeasureIndex
            ].playhead.style.display = 'none';
        }

        measure.playhead.style.display = 'block';
        activeMeasureIndex = measureIndex;
    }

    const x = getXForTick(measure.anchors, tick);

    measure.playhead.style.left = `${x}px`;

    // Automatically scroll to keep the playhead visible.
    // Keep the opening measure fully visible so its time signature
    // and percussion clef aren't scrolled out of view.
    if (measureIndex === 0) {
        scoreOutput.scrollLeft = 0;
        return;
    }

    const outputRect = scoreOutput.getBoundingClientRect();
    const measureRect = measure.element.getBoundingClientRect();

    const contentX =
        measureRect.left -
        outputRect.left +
        scoreOutput.scrollLeft +
        x;

    // Keep later measures near the left side of the viewport.
    const leftOffset = 72;

    scoreOutput.scrollLeft = Math.max(
        0,
        contentX - leftOffset
    );
}

export function updateNoteResult(
    noteId: string,
    result: 'hit' | 'miss'
): void {
    const marker = noteResultMarkers.get(noteId);

    if (!marker) {
        return;
    }

    marker.classList.remove('hit', 'miss');

    if (result === 'hit') {
        const noteHeadElement = noteHeadElements.get(noteId);

        if (noteHeadElement) {
            noteHeadElement.style.visibility = 'hidden';
        }

        marker.style.display = 'none';
        return;
    }

    marker.style.display = '';
    marker.classList.add('miss');
}

export function clearNoteResults(): void {
    noteResultMarkers.forEach(marker => {
        marker.classList.remove('hit', 'miss');
        marker.style.display = '';
    });

    noteHeadElements.forEach(noteHeadElement => {
        noteHeadElement.style.visibility = '';
    });
}