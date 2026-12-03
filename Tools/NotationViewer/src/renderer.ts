import {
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
    return Math.max(
        360,
        240 +
        measure.notes.length * 36 +
        graceNoteCount * 18 +
        measure.tuplets.length * 12
    );
}

function renderMeasure(
    measure: NotatedMeasure,
    output: HTMLDivElement,
    measureNumber: number,
    showClef: boolean,
    showTimeSignature: boolean
): void {
    const measureElement = document.createElement('div');
    measureElement.className = 'measure';

    measureElement.dataset.startTick = String(measure.startTick);
    measureElement.dataset.endTick = String(measure.endTick);
    measureElement.dataset.measureIndex = String(measureNumber - 1);

    const label = document.createElement('div');
    label.className = 'measure-number';
    label.textContent = `Measure ${measureNumber}`;

    const notationContainer = document.createElement('div');
    notationContainer.className = 'measure-notation';

    const width = getMeasureWidth(measure);

    measureElement.style.width = `${width}px`;

    measureElement.append(label, notationContainer);
    output.append(measureElement);

    const renderer = new Renderer(
        notationContainer,
        Renderer.Backends.SVG
    );

    renderer.resize(width, 240);

    const context = renderer.getContext();

    const stave = new Stave(20, 50, width - 40);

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

    // Keep the same horizontal margin used by the original renderer.
    new Formatter()
        .joinVoices([voice])
        .format([voice], width - 200);

    voice.draw(context, stave);

    beams.forEach(beam => {
        beam.setContext(context).draw();
    });

    tuplets.forEach(tuplet => {
        tuplet.setContext(context).draw();
    });

    drawAccents(context, stave, measure.notes, staveNotes);
}

export function renderScore(measures: NotatedMeasure[]): void {
    const output = document.querySelector<HTMLDivElement>('#output');

    if (!output) {
        throw new Error('Could not find notation output element.');
    }

    // Clear the previous song before drawing the new one.
    output.replaceChildren();

    let previousTimeSignature = '';

    measures.forEach((measure, index) => {
        const currentTimeSignature =
            `${measure.numerator}/${measure.denominator}`;

        const showClef = index === 0;

        const showTimeSignature =
            index === 0 ||
            currentTimeSignature !== previousTimeSignature;

        renderMeasure(
            measure,
            output,
            index + 1,
            showClef,
            showTimeSignature
        );

        previousTimeSignature = currentTimeSignature;
    });
}