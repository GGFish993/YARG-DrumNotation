
import {
    Beam,
    Dot,
    Formatter,
    Renderer,
    Stave,
    StaveNote,
    Tuplet,
    Voice
} from 'vexflow';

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
                createHead('f/4', '0:kick:p'),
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
                createHead('c/5', '480:red:p'),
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
