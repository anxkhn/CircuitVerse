/**
 * @jest-environment jsdom
 */

import CodeMirror from 'codemirror';
import { setup } from '../src/setup';
import load from '../src/data/load';
import circuitData from './circuits/misc-circuitdata.json';
import testData from './testData/misc-testdata.json';
import { runAll } from '../src/testbench';
import Scope from '../src/circuit';
import simulationArea from '../src/simulationArea';
import { errorDetectedSet, play } from '../src/engine';
import Input from '../src/modules/Input';
import Output from '../src/modules/Output';
import Counter from '../src/modules/Counter';
import XorGate from '../src/modules/XorGate';
import ALU from '../src/modules/ALU';
import TestBenchInput from '../src/testbench/testbenchInput';
import TestBenchOutput from '../src/testbench/testbenchOutput';

jest.mock('codemirror');

describe('Simulator Misc-Elements Testing', () => {
    CodeMirror.fromTextArea.mockReturnValueOnce({ setValue: (text) => {} });
    setup();

    test('load circuitData', () => {
        expect(() => load(circuitData)).not.toThrow();
    });

    test('ALU working', () => {
        const result = runAll(testData.ALU);
        expect(result.summary.passed).toBe(28);
    });

    test('Adder working', () => {
        const result = runAll(testData.Adder);
        expect(result.summary.passed).toBe(8);
    });

    test('Buffer working', () => {
        const result = runAll(testData.buffer);
        expect(result.summary.passed).toBe(2);
    });

    test('TriState Buffer working', () => {
        const result = runAll(testData.Tristate);
        expect(result.summary.passed).toBe(4);
    });

    test('Tunnel working', () => {
        const result = runAll(testData.Tunnel);
        expect(result.summary.passed).toBe(2);
    });

    test("2's Compliment working", () => {
        const result = runAll(testData.comp);
        expect(result.summary.passed).toBe(8);
    });

    test('Controlled Inverter working', () => {
        const result = runAll(testData.ControlledInverter);
        expect(result.summary.passed).toBe(3);
    });

    test('Equal Splitter working', () => {
        const result = runAll(testData.SplitterEqual);
        expect(result.summary.passed).toBe(8);
    });

    test('UnEqual Splitter working', () => {
        const result = runAll(testData.SplitterUnEqual);
        expect(result.summary.passed).toBe(8);
    });

    test('Force Gate working', () => {
        const result = runAll(testData.ForceGate);
        expect(result.summary.passed).toBe(2);
    });

    describe('values wider than the bit width', () => {
        let scope;

        const drawnText = (element) => {
            const spy = jest.spyOn(simulationArea.context, 'fillText');
            try {
                element.customDraw();
                return spy.mock.calls.map(([text]) => text).join('');
            } finally {
                spy.mockRestore();
            }
        };

        beforeEach(() => {
            scope = new Scope('WideValues');
            errorDetectedSet(false);
        });

        afterEach(() => {
            simulationArea.simulationQueue.reset();
            errorDetectedSet(false);
        });

        test('Output shows x after shrinking and the driven value after restoring', () => {
            const input = new Input(0, 0, scope, 'RIGHT', 4);
            const output = new Output(100, 0, scope, 'LEFT', 4);
            input.output1.connect(output.inp1);
            input.state = 15;
            play(scope);
            expect(drawnText(output)).toBe('1111');

            output.newBitWidth(1);
            expect(drawnText(output)).toBe('x');
            expect(output.inp1.value).toBe(15);

            output.newBitWidth(4);
            expect(drawnText(output)).toBe('1111');
        });

        test('Output keeps a steady Counter value when its width is set unchanged', () => {
            const counter = new Counter(0, 0, scope, 4);
            const output = new Output(100, 0, scope, 'LEFT', 4);
            counter.output.connect(output.inp1);
            counter.value = 9;
            play(scope);
            expect(output.inp1.value).toBe(9);

            output.newBitWidth(4);
            play(scope);
            expect(output.inp1.value).toBe(9);
            expect(drawnText(output)).toBe('1001');
        });

        test('Input shows x for a saved state wider than its width', () => {
            const input = new Input(0, 0, scope, 'RIGHT', 4);
            input.state = 31;
            expect(drawnText(input)).toBe('xxxx');
        });

        test('Output shows x for a negative value', () => {
            const output = new Output(100, 0, scope, 'LEFT', 32);
            output.inp1.value = -(2 ** 31);
            expect(drawnText(output)).toBe('x'.repeat(32));
        });

        test('TB_Output shows x for a live value wider than its width', () => {
            const tbInput = new TestBenchInput(0, 0, scope, 'RIGHT', 'Wide', {
                inputs: [],
                outputs: [{ label: 'y', bitWidth: 4, values: ['1111'] }],
                n: 1,
            });
            const tbOutput = new TestBenchOutput(200, 0, scope, 'RIGHT', 'Wide');
            tbInput.running = true;
            tbInput.iteration = 1;
            tbOutput.inputs[0].value = 15;

            tbOutput.newBitWidth(1);

            expect(drawnText(tbOutput)).toContain('x');
        });

        test('testbench reports X for an output value wider than its width', () => {
            const input = new Input(0, 0, scope, 'RIGHT', 4);
            const output = new Output(100, 0, scope, 'LEFT', 4);
            input.label = 'a';
            output.label = 'y';
            input.output1.connect(output.inp1);
            input.state = 15;
            play(scope);
            // What the testbench validation auto fix does for a 1-bit test output
            output.newBitWidth(1);

            const result = runAll({
                type: 'comb',
                title: 'Wide',
                groups: [{
                    label: 'g',
                    n: 1,
                    inputs: [{ label: 'a', bitWidth: 4, values: ['1111'] }],
                    outputs: [{ label: 'y', bitWidth: 1, values: ['1'] }],
                }],
            }, scope);

            expect(result.detailed.groups[0].outputs[0].results).toEqual(['X']);
        });

        test('32-bit XOR drives an unsigned value that the Output draws', () => {
            const a = new Input(0, 0, scope, 'RIGHT', 32);
            const b = new Input(0, 100, scope, 'RIGHT', 32);
            const xor = new XorGate(200, 50, scope, 'RIGHT', 2, 32);
            const output = new Output(400, 50, scope, 'LEFT', 32);
            a.output1.connect(xor.inp[0]);
            b.output1.connect(xor.inp[1]);
            xor.output1.connect(output.inp1);
            a.state = 2 ** 31;
            b.state = 0;
            play(scope);

            expect(output.inp1.value).toBe(2 ** 31);
            expect(drawnText(output)).toBe(`1${'0'.repeat(31)}`);
        });

        test('32-bit ALU logic operations drive unsigned values', () => {
            const a = new Input(0, 0, scope, 'RIGHT', 32);
            const b = new Input(0, 100, scope, 'RIGHT', 32);
            const ctrl = new Input(0, 200, scope, 'RIGHT', 3);
            const alu = new ALU(200, 50, scope, 'RIGHT', 32);
            const output = new Output(400, 50, scope, 'LEFT', 32);
            a.output1.connect(alu.inp1);
            b.output1.connect(alu.inp2);
            ctrl.output1.connect(alu.controlSignalInput);
            alu.output.connect(output.inp1);
            const high = 2 ** 31;
            const cases = [
                [0, high, high, high],
                [1, high, 0, high],
                [4, high, 0, high],
                [5, 0, 0, 2 ** 32 - 1],
            ];
            cases.forEach(([op, aValue, bValue, expected]) => {
                ctrl.state = op;
                a.state = aValue;
                b.state = bValue;
                play(scope);

                expect(output.inp1.value).toBe(expected);
                expect(drawnText(output)).toBe(expected.toString(2).padStart(32, '0'));
            });
        });
    });
});
