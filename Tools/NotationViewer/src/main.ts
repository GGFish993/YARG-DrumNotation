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

import { makeMeter, notateMeasure } from './notation/engine';
import type { Onset } from './notation/engine';
import type { Head, Note } from './notation/types';

function setStatus(message: string, isError = false): void {
    const status = document.getElementById('status');

    if (!status) {
        return;
    }

    status.textContent = message;
    status.style.color = isError ? '#dc2626' : '#287c45';
}

function createHead(
    key: string,
    id: string,
    accent = false,
    ghost = false
): Head {
    return { key, id, accent, ghost };
}

function createOnset(tick: number, ...heads: Head[]): Onset {
    return { tick, heads };
}

function describeNote(note: Note): string {
    if (note.isRest) {
        return `Rest (${note.duration})`;
    }

    const instruments = note.notes.map(key => {
        switch (key) {
            case 'f/4': return 'Kick';
            case 'c/5': return 'Snare';
            case 'g/5/x2': return 'Hi-hat';
            case 'f/5/x2': return 'Ride';
            case 'a/5/x2': return 'Crash';
            case 'e/5': return 'High tom';
            case 'd/5': return 'Mid tom';
            case 'a/4': return 'Floor tom';
            default: return key;
        }
    });

    const dots = '.'.repeat(note.dots);
    const tuplet = note.tupletId !== undefined
        ? ` (tuplet ${note.tupletId})`
        : '';

    return `${instruments.join(' + ')} (${note.duration}${dots})${tuplet}`;
}

function testNotationEngine(): ReturnType<typeof notateMeasure> {
    const ppq = 480;
    const meter = makeMeter(4, 4, ppq);

    let tupletId = 0;

    // Each inner array represents one beat.
    const beatOnsets: Onset[][] = [
        // Beat 1: Kick + hi-hat, followed by hi-hat.
        [
            createOnset(
                0,
                createHead('f/4', '0:kick:p', true),
                createHead('g/5/x2', '0:yellow:c')
            ),
            createOnset(
                240,
                createHead('g/5/x2', '240:yellow:c')
            )
        ],

        // Beat 2: Snare + hi-hat, followed by hi-hat.
        [
            createOnset(
                480,
                createHead('c/5', '480:red:p', false, true),
                createHead('g/5/x2', '480:yellow:c')
            ),
            createOnset(
                720,
                createHead('g/5/x2', '720:yellow:c')
            )
        ],

        // Beat 3: Silence.
        [],

        // Beat 4: Kick + hi-hat, followed by snare + hi-hat.
        [
            createOnset(
                1440,
                createHead('f/4', '1440:kick:p'),
                createHead('g/5/x2', '1440:yellow:c')
            ),

            // Second kick is very close to the first, creating a flam.
            createOnset(
                1450,
                createHead('f/4', '1450:kick:p')
            ),
            createOnset(
                1680,
                createHead('c/5', '1680:red:p'),
                createHead('g/5/x2', '1680:yellow:c')
            )
        ]
    ];

    const result = notateMeasure(
        0,
        meter,
        beatOnsets,
        () => tupletId++
    );

    const output = document.getElementById('conversion-output');

    if (!output) {
        throw new Error('Could not find conversion output element.');
    }

    const lines = result.notes.map((note, index) => {
        return `${index + 1}. ${describeNote(note)} — tick ${note.tick}`;
    });

    output.textContent = [
        'Time signature: 4/4',
        `PPQ: ${ppq}`,
        '',
        ...lines,
        '',
        `Tuplet groups: ${result.tuplets.length}`
    ].join('\n');

    console.log('Notation engine result:', result);
    return result;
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

        // If every notehead is accented, draw one accent above the chord.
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

        // Otherwise, draw an accent beside each individually accented head.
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

function renderVexFlowTest(
    result: ReturnType<typeof notateMeasure>
): void {
    const output = document.querySelector<HTMLDivElement>('#output');

    if (!output) {
        throw new Error('Could not find notation output element.');
    }

    output.replaceChildren();

    // Create the SVG renderer.
    const renderer = new Renderer(
        output,
        Renderer.Backends.SVG
    );

    renderer.resize(960, 240);

    const context = renderer.getContext();

    // Create the percussion staff.
    const stave = new Stave(20, 50, 900);

    stave
        .addClef('percussion')
        .addTimeSignature('4/4');

    stave.setContext(context).draw();

    // Keep track of notes belonging to each tuplet.
    const tupletGroups = new Map<number, StaveNote[]>();

    // Convert the notation engine's notes into VexFlow notes.
    const staveNotes = result.notes.map(note => {
        const isMeasureRest =
            note.isRest && result.notes.length === 1;

        const staveNote = new StaveNote({
            keys: note.notes,

            duration:
                `${note.duration}${'d'.repeat(note.dots)}` +
                `${note.isRest ? 'r' : ''}`,

            align_center: isMeasureRest,
            stem_direction: -1
        });

        
    // Add grace notes for flams.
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

    // Add parentheses around ghost notes.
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


        // Add dots when required.
        if (note.dots > 0) {
            Dot.buildAndAttach([staveNote], {
                all: true
            });
        }

        // Collect notes belonging to tuplets.
        if (note.tupletId !== undefined) {
            const group = tupletGroups.get(note.tupletId) ?? [];

            group.push(staveNote);

            tupletGroups.set(note.tupletId, group);
        }

        return staveNote;
    });

    // Create the voice.
    const voice = new Voice({
        num_beats: 4,
        beat_value: 4
    })
        .setStrict(false)
        .addTickables(staveNotes);

    // Create the tuplet symbols.
    const tuplets = result.tuplets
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

    // Automatically group suitable notes with beams.
    const beams = Beam.generateBeams(staveNotes, {
        flat_beams: true,
        stem_direction: -1
    });

    // Position the notes.
    new Formatter()
        .joinVoices([voice])
        .format([voice], 760);

    // Draw the notes.
    voice.draw(context, stave);

    // Draw beams.
    beams.forEach(beam => {
        beam.setContext(context).draw();
    });

    // Draw tuplets.
    tuplets.forEach(tuplet => {
        tuplet.setContext(context).draw();
    });

    // Draw accents.
    drawAccents(context, stave, result.notes, staveNotes);
}

try {
    const result = testNotationEngine();

    renderVexFlowTest(result);

    setStatus('Notation engine and VexFlow both working!');
} 
    catch (error) {
    console.error(error);

    setStatus(
        error instanceof Error ? error.message : String(error),
        true
    );
}

interface IncomingDrumNotationChart {
    SchemaVersion: number;
    Ppq: number;
    Notes: unknown[];
    TimeSignatures: unknown[];
    Tempos: unknown[];
}

interface CeffyApi {
    SendToUnity: (message: string) => void;
    onMessageFromUnity: ((message: string) => void) | null;
}

declare global {
    interface Window {
        ceffy?: CeffyApi;
    }
}

let ceffyConnectionAttempts = 0;

function connectToCeffy(): void {
    const ceffy = window.ceffy;

    // Ceffy's JavaScript API might not have been injected yet.
    if (!ceffy) {
        ceffyConnectionAttempts++;

        if (ceffyConnectionAttempts < 50) {
            window.setTimeout(connectToCeffy, 100);
        } else {
            console.error("[Notation Viewer] Ceffy was not found.");
        }

        return;
    }

    // Receive messages from Unity.
    ceffy.onMessageFromUnity = (message: string) => {
        let chart: IncomingDrumNotationChart;

        try {
            chart = JSON.parse(message) as IncomingDrumNotationChart;
        } catch (error) {
            console.error("[Notation Viewer] Invalid chart JSON:", error);
            return;
        }

        if (
            typeof chart.Ppq !== "number" ||
            !Array.isArray(chart.Notes) ||
            !Array.isArray(chart.TimeSignatures) ||
            !Array.isArray(chart.Tempos)
        ) {
            console.error("[Notation Viewer] Received invalid chart data.");
            return;
        }

        console.log("[Notation Viewer] Received YARG chart:", chart);

        const output = document.querySelector<HTMLPreElement>(
            "#conversion-output"
        );

        if (output) {
            output.textContent =
                `Received real YARG chart!\n\n` +
                `PPQ: ${chart.Ppq}\n` +
                `Note heads: ${chart.Notes.length}\n` +
                `Time signatures: ${chart.TimeSignatures.length}\n` +
                `Tempo changes: ${chart.Tempos.length}`;
        }

        // Tell Unity that the chart arrived successfully.
        ceffy.SendToUnity("chart-received");
    };

    // Tell Unity that the receiver is ready.
    ceffy.SendToUnity("viewer-ready");

    console.log("[Notation Viewer] Connected to Ceffy.");
}

connectToCeffy();