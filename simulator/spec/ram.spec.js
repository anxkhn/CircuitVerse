/**
 * @jest-environment jsdom
 */

import CodeMirror from 'codemirror';
import { setup } from '../src/setup';
import * as engine from '../src/engine';
import Scope, { newCircuit, switchCircuit } from '../src/circuit';
import { backUp, scheduleBackup } from '../src/data/backupCircuit';
import load, { loadScope } from '../src/data/load';
import { generateSaveData } from '../src/data/save';
import undo from '../src/data/undo';
import redo from '../src/data/redo';
import { copy, paste } from '../src/events';
import simulationArea from '../src/simulationArea';
import SubCircuit from '../src/subcircuit';
import RAM, { restoreRAMData } from '../src/sequential/RAM';
import EEPROM from '../src/sequential/EEPROM';
import Input from '../src/modules/Input';
import Output from '../src/modules/Output';
import NotGate from '../src/modules/NotGate';

jest.mock('codemirror');

const {
    play, update, errorDetectedSet, updateSimulationSet,
} = engine;

describe('RAM', () => {
    CodeMirror.fromTextArea.mockReturnValueOnce({ setValue: () => {} });
    setup();

    beforeEach(() => {
        newCircuit('RAM test');
        // Earlier rejected loads report an error, which pauses the simulation.
        errorDetectedSet(false);
    });

    const memories = [['RAM', RAM], ['EEPROM', EEPROM]];

    function loadData(ram, text) {
        jest.spyOn(window, 'prompt').mockReturnValueOnce(text);
        ram.promptData();
    }

    function ramCircuit(Memory = RAM, bitWidth = 8, x = 100) {
        const address = new Input(x - 100, 0, globalScope, 'RIGHT', 2);
        const ram = new Memory(x, 0, globalScope, 'RIGHT', bitWidth, 2);
        const output = new Output(x + 100, 0, globalScope, 'LEFT', bitWidth);
        address.output1.connect(ram.address);
        ram.dataOut.connect(output.inp1);
        play();
        return { address, ram, output };
    }

    test.each(memories)('%s loads full range values at 32 bits', (_, Memory) => {
        const ram = new Memory(0, 0, globalScope, 'RIGHT', 32, 2);
        loadData(ram, '0xFFFFFFFF 0x80000000 7');
        expect(ram.data.slice(0, 3)).toEqual([4294967295, 2147483648, 7]);
    });

    test.each(memories)('%s loads full range values at 31 bits', (_, Memory) => {
        const ram = new Memory(0, 0, globalScope, 'RIGHT', 31, 2);
        loadData(ram, '0 2147483647');
        expect(ram.data.slice(0, 2)).toEqual([0, 2147483647]);
    });

    test.each([
        [8, '255 256'],
        [31, '2147483647 2147483648'],
        [32, '4294967295 4294967296'],
    ])('rejects values that do not fit in %i bits', (bitWidth, text) => {
        const ram = new RAM(0, 0, globalScope, 'RIGHT', bitWidth, 2);
        ram.data[0] = 1;
        loadData(ram, text);
        expect(ram.data.slice(0, 2)).toEqual([1, undefined]);
    });

    test.each(memories)('%s output shows loaded data on the next update', (_, Memory) => {
        const { ram, output } = ramCircuit(Memory, 32);
        expect(output.inp1.value).toBe(0);
        updateSimulationSet(false);
        loadData(ram, '0xFFFFFFFF 1');
        update();
        expect(output.inp1.value).toBe(4294967295);
        updateSimulationSet(false);
        ram.resetData();
        update();
        expect(output.inp1.value).toBe(0);
    });

    test('double-click Load Data shows the data on the output', () => {
        const { ram, output } = ramCircuit(RAM, 32);
        updateSimulationSet(false);
        simulationArea.lastSelected = ram;
        const prompt = jest.spyOn(window, 'prompt').mockReturnValue('0xFFFFFFFF');
        document.getElementById('simulationArea').dispatchEvent(new MouseEvent('dblclick'));
        prompt.mockRestore();
        expect(output.inp1.value).toBe(4294967295);
    });

    test('does not refresh the output before it has an address', () => {
        const ram = new RAM(0, 0, globalScope, 'RIGHT', 8, 2);
        loadData(ram, '5');
        play();
        expect(ram.dataOut.value).toBeUndefined();
    });

    // WRITE is still high when the data is loaded and goes low on the next run.
    test.each(memories)('%s loaded data is not overwritten by a stale write', (_, Memory) => {
        const address = new Input(0, 0, globalScope, 'RIGHT', 2);
        const dataIn = new Input(0, 100, globalScope, 'RIGHT', 8);
        const control = new Input(0, 200, globalScope, 'RIGHT', 1);
        dataIn.state = 3;
        const inverter = new NotGate(120, 200, globalScope);
        inverter.propagationDelay = 30;
        const memory = new Memory(300, 100, globalScope, 'RIGHT', 8, 2);
        address.output1.connect(memory.address);
        dataIn.output1.connect(memory.dataIn);
        control.output1.connect(inverter.inp1);
        inverter.output1.connect(memory.write);
        play(globalScope, true);
        expect(memory.write.value).toBe(1);
        expect(memory.data[0]).toBe(3);

        loadData(memory, '7');
        control.state = 1;
        play();
        expect(memory.write.value).toBe(0);
        expect(memory.data[0]).toBe(7);
        expect(memory.dataOut.value).toBe(7);
    });

    test('keeps its data across undo and redo', () => {
        const { address, ram } = ramCircuit();
        loadData(ram, '5 6');
        scheduleBackup();
        address.x += 10;
        scheduleBackup();
        undo();
        const undone = globalScope.RAM[0];
        expect(undone).not.toBe(ram);
        expect(undone.data.slice(0, 2)).toEqual([5, 6]);
        redo();
        expect(globalScope.RAM[0]).not.toBe(undone);
        expect(globalScope.RAM[0].data.slice(0, 2)).toEqual([5, 6]);
    });

    test('keeps the data of each RAM when undoing a swap', () => {
        const a = new RAM(100, 0, globalScope, 'RIGHT', 8, 2);
        const b = new RAM(300, 0, globalScope, 'RIGHT', 8, 2);
        a.data[0] = 7;
        b.data[0] = 9;
        scheduleBackup();
        a.x = 300;
        b.x = 100;
        scheduleBackup();
        undo();
        expect(globalScope.RAM.map((ram) => [ram.x, ram.data[0]])).toEqual([[100, 7], [300, 9]]);
    });

    test('RAMs brought back by undo or redo come back empty', () => {
        const a = new RAM(100, 0, globalScope, 'RIGHT', 8, 2);
        const b = new RAM(300, 0, globalScope, 'RIGHT', 8, 2);
        a.data[0] = 7;
        b.data[0] = 9;
        scheduleBackup();
        a.delete();
        scheduleBackup();
        const added = new RAM(500, 0, globalScope, 'RIGHT', 8, 2);
        added.data[0] = 5;
        scheduleBackup();
        const contents = () => globalScope.RAM.map((ram) => [ram.x, ram.data[0]]);
        undo();
        expect(contents()).toEqual([[300, 9]]);
        undo();
        expect(contents()).toEqual([[100, undefined], [300, 9]]);
        redo();
        redo();
        // History does not store RAM contents, only the RAMs that stayed keep theirs.
        expect(contents()).toEqual([[300, 9], [500, undefined]]);
    });

    test('keeps its data across copy and cut', () => {
        const { address, ram } = ramCircuit();
        loadData(ram, '5 6');
        copy([address]);
        const copied = globalScope.RAM[0];
        expect(copied).not.toBe(ram);
        expect(copied.data.slice(0, 2)).toEqual([5, 6]);
        // Cutting goes through copy, like the cut event handler.
        copy([globalScope.Input[0]], true);
        expect(globalScope.Input).toHaveLength(0);
        expect(globalScope.RAM[0]).not.toBe(copied);
        expect(globalScope.RAM[0].data.slice(0, 2)).toEqual([5, 6]);
    });

    describe('inside subcircuits', () => {
        let memory;
        let first;
        let second;

        beforeEach(() => {
            newCircuit('Memory');
            memory = globalScope;
            const { address } = ramCircuit();
            address.label = 'A';
            scheduleBackup(memory);
            newCircuit('Main');
            first = new SubCircuit(0, 0, globalScope, memory.id);
            second = new SubCircuit(200, 0, globalScope, memory.id);
            first.localScope.RAM[0].data[0] = 7;
            second.localScope.RAM[0].data[0] = 9;
        });

        const contents = () => globalScope.SubCircuit.map((sub) => sub.localScope.RAM[0].data[0]);

        test('each instance keeps its data across copy and undo of a swap', () => {
            copy([first]);
            expect(contents()).toEqual([7, 9]);
            scheduleBackup();
            [globalScope.SubCircuit[0].x, globalScope.SubCircuit[1].x] = [200, 0];
            scheduleBackup();
            undo();
            expect(globalScope.SubCircuit.map((sub) => sub.x)).toEqual([0, 200]);
            expect(contents()).toEqual([7, 9]);
        });

        test('keeps its data when the subcircuit is rebuilt', () => {
            memory.Input[0].x -= 10;
            scheduleBackup(memory);
            first.reBuildCircuit();
            expect(first.localScope.RAM[0].data[0]).toBe(7);
            expect(first.localScope.name).toBe(memory.name);
        });

        test('a RAM replaced at the same place in the subcircuit starts empty', () => {
            const { x, y } = memory.RAM[0];
            memory.RAM[0].delete();
            const replacement = new RAM(x, y, memory, 'RIGHT', 8, 2);
            scheduleBackup(memory);
            first.reBuildCircuit();
            expect(first.localScope.RAM[0].runtimeKey).toBe(replacement.runtimeKey);
            expect(first.localScope.RAM[0].data[0]).toBeUndefined();
        });

        test('a RAM moved in the subcircuit keeps its data', () => {
            memory.RAM[0].x += 50;
            scheduleBackup(memory);
            first.reBuildCircuit();
            expect(first.localScope.RAM[0].data[0]).toBe(7);
        });

        test('a pasted instance gets its own key and starts empty', () => {
            const clipboard = copy([first]);
            expect(clipboard).not.toContain('runtimeKey');
            paste(clipboard);
            const keys = globalScope.SubCircuit.map((sub) => sub.runtimeKey);
            expect(new Set(keys).size).toBe(3);
            expect(contents()).toEqual([7, 9, undefined]);
        });

        test('a pasted instance ignores a key in the clipboard', () => {
            const clipboard = { ...backUp(), logixClipBoardData: true, scopes: [] };
            clipboard.SubCircuit = clipboard.SubCircuit.slice(0, 1);
            expect(clipboard.SubCircuit[0].runtimeKey).toBe(first.runtimeKey);
            scheduleBackup();
            simulationArea.mouseX = 600;
            paste(JSON.stringify(clipboard));
            const pasted = globalScope.SubCircuit[2];
            expect(pasted.runtimeKey).not.toBe(first.runtimeKey);
            pasted.localScope.RAM[0].data[0] = 5;
            scheduleBackup();
            undo();
            expect(contents()).toEqual([7, 9]);
        });
    });

    test('a deleted RAM does not drive its old output', () => {
        const { ram, output } = ramCircuit();
        loadData(ram, '42');
        ram.delete();
        play();
        expect(output.inp1.value).not.toBe(42);
        play(globalScope, true);
        expect(output.inp1.value).toBeUndefined();
    });

    test('playing another circuit leaves an edited RAM alone', () => {
        const { ram, output } = ramCircuit();
        const scope = globalScope;
        loadData(ram, '42');
        play(new Scope('other'));
        expect(ram.dataOut.value).toBe(0);
        expect(output.inp1.value).toBe(0);
        play(scope);
        expect(output.inp1.value).toBe(42);
    });

    test('switching circuits leaves an edited RAM alone until its circuit runs', () => {
        const other = newCircuit('other');
        newCircuit('RAM');
        const { ram, output } = ramCircuit();
        const scope = globalScope;
        loadData(ram, '42');
        switchCircuit(other.id);
        play();
        expect(output.inp1.value).toBe(0);
        switchCircuit(scope.id);
        play();
        expect(output.inp1.value).toBe(42);
    });

    test('undo with a pending refresh does not write into the restored RAMs', () => {
        const address = new Input(0, 0, globalScope, 'RIGHT', 2);
        const write = new Input(0, 100, globalScope, 'RIGHT', 1);
        const source = new RAM(100, 0, globalScope, 'RIGHT', 8, 2);
        const sink = new RAM(300, 0, globalScope, 'RIGHT', 8, 2);
        address.output1.connect(source.address);
        address.output1.connect(sink.address);
        source.dataOut.connect(sink.dataIn);
        write.output1.connect(sink.write);
        play(globalScope, true);
        scheduleBackup();
        write.state = 1;
        play();
        scheduleBackup();
        expect(sink.data[0]).toBe(0);
        loadData(source, '77');
        undo();
        expect(globalScope.Input[1].state).toBe(0);
        play();
        expect(globalScope.RAM.map((ram) => ram.data[0])).toEqual([77, 0]);
        expect(globalScope.RAM[0].dataOut.value).toBe(77);
    });

    test('cut, paste and undo keep the data of the RAM that stayed', () => {
        const a = new RAM(300, 0, globalScope, 'RIGHT', 8, 2);
        const b = new RAM(600, 0, globalScope, 'RIGHT', 8, 2);
        a.data[0] = 7;
        b.data[0] = 9;
        scheduleBackup();
        const clipboard = copy([a], true);
        scheduleBackup();
        simulationArea.mouseX = 900;
        simulationArea.mouseY = 0;
        paste(clipboard);
        scheduleBackup();
        const contents = () => globalScope.RAM.map((ram) => [ram.x, ram.data[0]]);
        expect(contents()).toEqual([[600, 9], [900, undefined]]);
        // One undo step for the paste, one for the cut
        undo();
        expect(contents()).toEqual([[600, 9]]);
        undo();
        expect(contents()).toEqual([[300, undefined], [600, 9]]);
    });

    test('a pasted RAM gets its own key', () => {
        const { ram } = ramCircuit();
        const clipboard = copy([ram]);
        expect(clipboard).not.toContain('runtimeKey');
        paste(clipboard);
        expect(globalScope.RAM).toHaveLength(2);
        expect(globalScope.RAM[1].runtimeKey).not.toBe(globalScope.RAM[0].runtimeKey);
    });

    test('a pasted RAM ignores a key in the clipboard', () => {
        const ram = new RAM(300, 0, globalScope, 'RIGHT', 8, 2);
        const clipboard = { ...backUp(), logixClipBoardData: true, scopes: [] };
        expect(clipboard.RAM[0].customData.values.runtimeKey).toBe(ram.runtimeKey);
        scheduleBackup();
        ram.data[0] = 7;
        simulationArea.mouseX = 600;
        paste(JSON.stringify(clipboard));
        expect(globalScope.RAM[1].runtimeKey).not.toBe(ram.runtimeKey);
        globalScope.RAM[1].data[0] = 9;
        scheduleBackup();
        undo();
        expect(globalScope.RAM.map((r) => [r.x, r.data[0]])).toEqual([[300, 7]]);
    });

    test('a loaded project ignores keys in its data', () => {
        new RAM(300, 0, globalScope, 'RIGHT', 8, 2);
        new RAM(600, 0, globalScope, 'RIGHT', 8, 2);
        const saved = backUp();
        const key = saved.RAM[0].customData.values.runtimeKey;
        saved.RAM[1].customData.values.runtimeKey = key;
        load({ name: 'Keyed', scopes: [saved] });
        const [first, second] = globalScope.RAM;
        expect(first.runtimeKey).not.toBe(key);
        expect(second.runtimeKey).not.toBe(key);
        expect(first.runtimeKey).not.toBe(second.runtimeKey);
        first.data[0] = 7;
        second.data[0] = 9;
        first.x += 20;
        scheduleBackup();
        undo();
        expect(globalScope.RAM.map((r) => [r.x, r.data[0]])).toEqual([[300, 7], [600, 9]]);
    });

    test('a RAM record filed under another list still gets a fresh key', () => {
        const original = new RAM(300, 0, globalScope, 'RIGHT', 8, 2);
        const saved = backUp();
        saved.Input = saved.RAM;
        delete saved.RAM;
        const scope = new Scope('Misfiled');
        loadScope(scope, saved);
        expect(scope.RAM).toHaveLength(1);
        expect(scope.RAM[0].runtimeKey).not.toBe(original.runtimeKey);
    });

    test('another element filed under the RAM list keeps its saved values', () => {
        const input = new Input(300, 0, globalScope, 'RIGHT', 2);
        input.state = 3;
        const saved = backUp();
        saved.RAM = saved.Input;
        delete saved.Input;
        const scope = new Scope('Misfiled input');
        loadScope(scope, saved);
        expect(scope.Input).toHaveLength(1);
        expect(scope.Input[0].state).toBe(3);
    });

    test('a loaded project with array-like RAM records still ignores their keys', () => {
        new RAM(300, 0, globalScope, 'RIGHT', 8, 2);
        new RAM(600, 0, globalScope, 'RIGHT', 8, 2);
        const saved = backUp();
        saved.RAM[1].customData.values.runtimeKey = saved.RAM[0].customData.values.runtimeKey;
        saved.RAM = { ...saved.RAM, length: saved.RAM.length };
        load(JSON.parse(JSON.stringify({ name: 'Array-like', scopes: [saved] })));
        const [first, second] = globalScope.RAM;
        first.data[0] = 7;
        second.data[0] = 9;
        first.x += 20;
        scheduleBackup();
        undo();
        expect(globalScope.RAM.map((r) => [r.x, r.data[0]])).toEqual([[300, 7], [600, 9]]);
    });

    test('keys do not add undo steps', () => {
        ramCircuit();
        scheduleBackup();
        globalScope.Input[0].x += 10;
        scheduleBackup();
        const steps = globalScope.backups.length;
        scheduleBackup();
        expect(globalScope.backups).toHaveLength(steps);
        undo();
        scheduleBackup();
        expect(globalScope.backups).toHaveLength(steps - 1);
        copy([globalScope.Input[0]]);
        scheduleBackup();
        expect(globalScope.backups).toHaveLength(steps - 1);
    });

    test('saved projects do not contain keys', () => {
        const memory = newCircuit('Memory');
        ramCircuit();
        newCircuit('Main');
        ramCircuit();
        new SubCircuit(300, 300, globalScope, memory.id);
        new EEPROM(500, 300, globalScope, 'RIGHT', 8, 2);
        window.projectId = undefined;
        const saved = generateSaveData('Test');
        expect(saved).not.toContain('runtimeKey');
        const main = JSON.parse(saved).scopes.find((scope) => scope.id === globalScope.id);
        expect(Object.keys(main.RAM[0].customData)).toEqual(['constructorParamaters', 'nodes']);
        expect(Object.keys(main.EEPROM[0].customData)).toEqual(['constructorParamaters', 'nodes']);
        expect(Object.keys(main.SubCircuit[0])).toEqual(
            ['x', 'y', 'id', 'label', 'labelDirection', 'inputNodes', 'outputNodes', 'version'],
        );
    });

    test('Load Data asks for a redraw', () => {
        const ram = new RAM(0, 0, globalScope, 'RIGHT', 8, 2);
        const redraw = jest.spyOn(engine, 'updateCanvasSet');
        loadData(ram, '1');
        expect(redraw).toHaveBeenCalledWith(true);
        redraw.mockRestore();
    });

    test('restoreRAMData pairs RAMs and subcircuits by key only', () => {
        const ram = (runtimeKey, data = [], bitWidth = 8) => ({
            runtimeKey, bitWidth, addressWidth: 2, data,
        });
        const oldScope = {
            RAM: [ram('a', ['A']), ram('b', ['B']), ram('d', ['D'])],
            SubCircuit: [{ runtimeKey: 's', localScope: { RAM: [ram('r', ['R'])], SubCircuit: [] } }],
        };
        const newScope = {
            RAM: [ram('b'), ram('a'), ram('c'), ram('d', [], 4)],
            SubCircuit: [
                { runtimeKey: 't', localScope: { RAM: [ram('r')], SubCircuit: [] } },
                { runtimeKey: 's', localScope: { RAM: [ram('r')], SubCircuit: [] } },
            ],
        };
        restoreRAMData(oldScope, newScope);
        expect(newScope.RAM.map((r) => r.data[0])).toEqual(['B', 'A', undefined, undefined]);
        expect(newScope.SubCircuit.map((sub) => sub.localScope.RAM[0].data[0])).toEqual([undefined, 'R']);
    });

    test('restoreRAMData skips keys held by more than one element', () => {
        const ram = (runtimeKey, data = []) => ({
            runtimeKey, bitWidth: 8, addressWidth: 2, data,
        });
        const sub = (runtimeKey, data) => ({ runtimeKey, localScope: { RAM: [ram('r', data)], SubCircuit: [] } });
        const oldScope = {
            RAM: [ram('a', ['A1']), ram('a', ['A2']), ram('b', ['B']), ram('c', ['C'])],
            SubCircuit: [sub('s', ['S1']), sub('s', ['S2']), sub('t', ['T'])],
        };
        const newScope = {
            RAM: [ram('a'), ram('b'), ram('b'), ram('c')],
            SubCircuit: [sub('s'), sub('t'), sub('t')],
        };
        restoreRAMData(oldScope, newScope);
        expect(newScope.RAM.map((r) => r.data[0])).toEqual([undefined, undefined, undefined, 'C']);
        expect(newScope.SubCircuit.map((s) => s.localScope.RAM[0].data[0])).toEqual([undefined, undefined, undefined]);
    });
});
