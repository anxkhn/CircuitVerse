/**
 * @jest-environment jsdom
 */

import CodeMirror from 'codemirror';
import { setup } from '../src/setup';
import load from '../src/data/load';
import gatesCircuitData from './circuits/gates-circuitdata.json';
import decoderCircuitData from './circuits/Decoders-plexers-circuitdata.json';
import subCircuitData from './circuits/subCircuit-circuitdata.json';
import { checkIfBackup, scheduleBackup } from '../src/data/backupCircuit';
import undo from '../src/data/undo';
import redo from '../src/data/redo';
import save from '../src/data/save';
import {
    clearProject,
    newProject,
    recoverProject,
    saveOffline,
    openOffline,
    projectSavedSet,
} from '../src/data/project';
import Node from '../src/node';
import { layoutModeSet } from '../src/layoutMode';
import { TestbenchData } from '../src/testbench';
import createSaveAsImgPrompt from '../src/data/saveImage';

jest.mock('codemirror');

describe('Data dir Testing', () => {
    CodeMirror.fromTextArea.mockReturnValueOnce({ setValue: (text) => {} });
    window.confirm = jest.fn(() => true);
    setup();

    test('load gates_circuitData without throwing error', () => {
        expect(() => load(gatesCircuitData)).not.toThrow();
    });

    test('should load another circuit data decoder_circuitData', () => {
        expect(() => load(decoderCircuitData)).not.toThrow();
    });

    test('schedule backup working', () => {
        // toggle states of inputs a dn then run schedule backup
        globalScope.Input.forEach((input) => {
            input.state = input.state === 1 ? 0 : 1;
            expect(() => scheduleBackup()).not.toThrow();
        });
    });

    test('check if backup performed', () => {
        expect(() => checkIfBackup(globalScope)).toBeTruthy();
    });

    test('undo working', () => {
        const beforeUndo = {
            backups: globalScope.backups.length,
            history: globalScope.history.length,
        };
        for (let i = 1; i < beforeUndo.backups; i++) {
            undo();
            const afterUndo = {
                backups: globalScope.backups.length + i,
                history: globalScope.history.length - i,
            };
            expect(afterUndo).toEqual(beforeUndo);
        }
    });

    test('redo working', () => {
        const beforeRedo = {
            backups: globalScope.backups.length,
            history: globalScope.history.length,
        };
        for (let i = 1; i < beforeRedo.history; i++) {
            redo();
            const afterRedo = {
                backups: globalScope.backups.length - i,
                history: globalScope.history.length + i,
            };
            expect(afterRedo).toEqual(beforeRedo);
        }
    });

    test('undo reverts only the latest edit made since the last backup', () => {
        load(decoderCircuitData);
        const [first, second] = globalScope.Input;
        const firstState = first.state;
        const secondState = second.state;
        first.state = firstState === 1 ? 0 : 1;
        // Backup taken by the mousedown that starts the next edit
        scheduleBackup();
        second.state = secondState === 1 ? 0 : 1;

        undo();
        expect(globalScope.Input[0].state).not.toBe(firstState);
        expect(globalScope.Input[1].state).toBe(secondState);

        redo();
        expect(globalScope.Input[0].state).not.toBe(firstState);
        expect(globalScope.Input[1].state).not.toBe(secondState);
        expect(globalScope.history).toHaveLength(0);
    });

    test('redo does not discard an edit made after undo', () => {
        load(decoderCircuitData);
        globalScope.Input[0].state = globalScope.Input[0].state === 1 ? 0 : 1;
        scheduleBackup();
        undo();
        expect(globalScope.history).toHaveLength(1);
        const edited = globalScope.Input[1].state === 1 ? 0 : 1;
        globalScope.Input[1].state = edited;

        redo();
        expect(globalScope.Input[1].state).toBe(edited);
        expect(globalScope.history).toHaveLength(0);
    });

    test('a restored state is not recorded again as a new edit', () => {
        load(decoderCircuitData);
        // Wires drawn by hand can list connections in a different order than load restores them
        globalScope.allNodes.find((node) => node.connections.length > 2).connections.reverse();
        scheduleBackup();
        globalScope.Input[0].state = globalScope.Input[0].state === 1 ? 0 : 1;
        scheduleBackup();

        undo();
        const backups = globalScope.backups.length;
        scheduleBackup();
        expect(globalScope.backups).toHaveLength(backups);
        expect(globalScope.history).toHaveLength(1);

        redo();
        scheduleBackup();
        expect(globalScope.backups).toHaveLength(backups + 1);
        expect(globalScope.history).toHaveLength(0);
        undo();
        expect(globalScope.history).toHaveLength(1);
    });

    test.each([false, true])('renaming a circuit does not take an undo step (canvas clicked: %s)', (clicked) => {
        load(decoderCircuitData);
        const { label } = globalScope.Input[0];
        globalScope.Input[0].label = 'Changed input';
        scheduleBackup();
        globalScope.name = 'Renamed';
        if (clicked) scheduleBackup();

        undo();
        expect(globalScope.name).toBe('Renamed');
        expect(globalScope.Input[0].label).toBe(label);

        globalScope.name = 'Renamed again';
        redo();
        expect(globalScope.name).toBe('Renamed again');
        expect(globalScope.Input[0].label).toBe('Changed input');
    });

    test('moving only the testbench case cursor does not clear redo', () => {
        load(decoderCircuitData);
        globalScope.testbenchData = new TestbenchData({ groups: [{ inputs: [{ values: [0, 1] }] }] });
        scheduleBackup();
        globalScope.Input[0].label = 'Changed input';
        scheduleBackup();
        undo();
        globalScope.testbenchData.caseNext();

        redo();
        expect(globalScope.Input[0].label).toBe('Changed input');
        globalScope.testbenchData = undefined;
    });

    test('a successful undo or redo marks the project unsaved', () => {
        load(decoderCircuitData);
        const alert = jest.spyOn(window, 'alert').mockImplementation(() => {});
        try {
            projectSavedSet(true);
            undo();
            window.onbeforeunload();
            expect(alert).not.toHaveBeenCalled();

            globalScope.Input[0].label = 'Changed input';
            scheduleBackup();
            undo();
            projectSavedSet(true);
            redo();
            expect(globalScope.Input[0].label).toBe('Changed input');
            window.onbeforeunload();
            expect(alert).toHaveBeenCalledTimes(1);

            projectSavedSet(true);
            redo();
            window.onbeforeunload();
            expect(alert).toHaveBeenCalledTimes(1);
        } finally {
            alert.mockRestore();
        }
    });

    test('drawn and deleted wires undo and redo one step at a time', () => {
        load(subCircuitData);
        expect(globalScope.SubCircuit).toHaveLength(2);
        const counts = [globalScope.wires.length];
        scheduleBackup();
        const pin = globalScope.Input[0].output1;
        pin.connect(new Node(pin.absX() + 40, pin.absY() + 40, 2, globalScope.root));
        counts.push(globalScope.wires.length);
        scheduleBackup();
        globalScope.wires[0].delete();
        counts.push(globalScope.wires.length);
        expect(counts).toEqual([counts[0], counts[0] + 1, counts[0]]);

        undo();
        expect(globalScope.wires).toHaveLength(counts[1]);
        undo();
        expect(globalScope.wires).toHaveLength(counts[0]);
        redo();
        expect(globalScope.wires).toHaveLength(counts[1]);
        redo();
        expect(globalScope.wires).toHaveLength(counts[2]);
        expect(globalScope.SubCircuit).toHaveLength(2);
        expect(globalScope.history).toHaveLength(0);
    });

    test.each(['undo', 'redo'])('%s keeps history when the restored circuit cannot be saved', (action) => {
        load(decoderCircuitData);
        globalScope.Input[0].label = 'Changed input';
        scheduleBackup();
        if (action === 'redo') undo();
        const originalScope = globalScope;
        const backups = [...originalScope.backups];
        const history = [...originalScope.history];
        originalScope.ox = 11;
        originalScope.oy = 22;
        const { saveObject } = Node.prototype;
        const failRestore = jest.spyOn(Node.prototype, 'saveObject').mockImplementation(function saveOrFail() {
            if (this.scope !== originalScope) throw new Error('save failed');
            return saveObject.call(this);
        });
        try {
            expect(() => (action === 'undo' ? undo() : redo())).toThrow('save failed');
            expect(globalScope).toBe(originalScope);
            expect(originalScope.backups).toEqual(backups);
            expect(originalScope.history).toEqual(history);
            expect([window.loading, originalScope.ox, originalScope.oy]).toEqual([false, 11, 22]);
        } finally {
            failRestore.mockRestore();
            window.loading = false;
        }
    });

    test('undo and redo do nothing in layout mode', () => {
        load(decoderCircuitData);
        globalScope.Input[0].label = 'Changed input';
        scheduleBackup();
        undo();
        globalScope.Input[0].label = 'Edited in layout mode';
        const backups = [...globalScope.backups];
        const history = [...globalScope.history];
        layoutModeSet(true);
        try {
            undo();
            redo();
        } finally {
            layoutModeSet(false);
        }
        expect(globalScope.Input[0].label).toBe('Edited in layout mode');
        expect(globalScope.backups).toEqual(backups);
        expect(globalScope.history).toEqual(history);
    });

    test('save updated circuit_data', () => {
        // save project
        window.__logix_project_id = decoderCircuitData.projectId;
        expect(() => save()).not.toThrow();
    });

    test('project working', () => {
        // create new project
        expect(() => newProject(true)).not.toThrow();
    });

    test('clear Project working', () => {
        // clear project
        expect(() => clearProject()).not.toThrow();
    });

    test('recover Project working', () => {
        // recover project from localstorage
        localStorage.setItem('recover', JSON.stringify(gatesCircuitData));
        expect(() => recoverProject()).not.toThrow();
    });

    test('SaveOffline working', () => {
        // save offline gate project
        expect(() => saveOffline()).not.toThrow();
    });

    test('OpenOffline working', () => {
        // open dialog
        openOffline();
        // click on first input
        $('#openProjectDialog input')[0].click();
        // click on open button
        $('#Open_offline_btn')[0].click();
        // it should load the offline saved project
        expect(globalScope.id).toBe(11597572508);
    });

    test('saveImage working', () => {
        expect(() => createSaveAsImgPrompt()).not.toThrow();
    });
});
