/**
 * @jest-environment jsdom
 */

import fs from 'fs';
import path from 'path';
import CodeMirror from 'codemirror';
import { setup } from '../src/setup';
import load from '../src/data/load';
import { scopeList } from '../src/circuit';
import simulationArea from '../src/simulationArea';
import SubCircuit from '../src/subcircuit';
import { runAll, runTestBench, updateTestbenchUI } from '../src/testbench';
import circuitData from './circuits/subCircuit-circuitdata.json';
import testData from './testData/subCircuit-testdata.json';

const HALF_ADDER_ID = 98622262167;
const MAIN_ID = 69980799589;

const halfAdderTest = {
    type: 'comb',
    title: 'halfAdder',
    groups: [{
        label: 'Group 1',
        inputs: [
            { label: 'inp1', bitWidth: 1, values: ['0', '0', '1', '1'] },
            { label: 'inp2', bitWidth: 1, values: ['0', '1', '0', '1'] },
        ],
        outputs: [
            { label: 'sum', bitWidth: 1, values: ['0', '1', '1', '0'] },
            { label: 'carry', bitWidth: 1, values: ['0', '0', '0', '1'] },
        ],
        n: 4,
    }],
};

function projectWithTests(tests) {
    const data = JSON.parse(JSON.stringify(circuitData));
    data.scopes = data.scopes.map((scope) => (tests[scope.id]
        ? { ...scope, testbenchData: { testData: JSON.parse(JSON.stringify(tests[scope.id])), currentGroup: 0, currentCase: 0 } }
        : scope));
    return data;
}

jest.mock('codemirror');
describe('Testbench data stays with its own circuit', () => {
    CodeMirror.fromTextArea.mockReturnValueOnce({ setValue: () => {} });
    setup();

    test('a test attached to a subcircuit does not leak into the parent on load', () => {
        load(projectWithTests({ [HALF_ADDER_ID]: halfAdderTest }));

        expect(globalScope.id).toBe(MAIN_ID);
        expect(globalScope.testbenchData).toBeUndefined();
        expect(scopeList[HALF_ADDER_ID].testbenchData.testData.title).toBe('halfAdder');
    });

    test('inserting a subcircuit keeps the parent test', () => {
        load(projectWithTests({ [HALF_ADDER_ID]: halfAdderTest, [MAIN_ID]: testData.subCircuit }));
        expect(globalScope.testbenchData.testData.title).toBe('fullAdder');

        const halfAdder = new SubCircuit(500, 500, globalScope, HALF_ADDER_ID);
        expect(globalScope.SubCircuit).toContain(halfAdder);

        expect(globalScope.testbenchData.testData.title).toBe('fullAdder');
        expect(scopeList[HALF_ADDER_ID].testbenchData.testData.title).toBe('halfAdder');
    });

    test('each circuit runs its own test after load', () => {
        load(projectWithTests({ [HALF_ADDER_ID]: halfAdderTest, [MAIN_ID]: testData.subCircuit }));

        const main = scopeList[MAIN_ID];
        const halfAdder = scopeList[HALF_ADDER_ID];
        expect(runAll(main.testbenchData.testData, main).summary).toEqual({ passed: 8, total: 8 });
        expect(runAll(halfAdder.testbenchData.testData, halfAdder).summary).toEqual({ passed: 4, total: 4 });
    });

    test('Run All leaves a paused clock paused', () => {
        load(projectWithTests({ [HALF_ADDER_ID]: halfAdderTest }));
        const halfAdder = scopeList[HALF_ADDER_ID];
        simulationArea.clockEnabled = false;
        try {
            runAll(halfAdder.testbenchData.testData, halfAdder);
            expect(simulationArea.clockEnabled).toBe(false);
        } finally {
            simulationArea.clockEnabled = true;
        }
    });
});

describe('Testbench creator pop-up URL', () => {
    const creatorUrls = {};

    test('Edit passes test data with URL special characters intact', () => {
        load(projectWithTests({ [MAIN_ID]: testData.subCircuit }));
        const test = JSON.parse(JSON.stringify(testData.subCircuit));
        test.title = 'Lab #3: x & y = 100% + carry?';
        runTestBench(test);
        updateTestbenchUI();

        const open = jest.spyOn(window, 'open').mockReturnValue(null);
        $.fn.dialog = $.fn.dialog || jest.fn();
        $('.tb-dialog-button#edit-test-btn').trigger('click');

        [[creatorUrls.edit]] = open.mock.calls;
        const url = new URL(creatorUrls.edit, 'http://localhost');
        expect(JSON.parse(url.searchParams.get('data'))).toEqual(test);
        creatorUrls.editData = test;
        open.mockRestore();
    });

    test('Run All result passes results with URL special characters intact', () => {
        load(projectWithTests({ [MAIN_ID]: testData.subCircuit }));
        const test = JSON.parse(JSON.stringify(testData.subCircuit));
        test.title = 'Lab #3: x & y = 100% + carry?';
        test.groups[0].label = 'G&1 #+%';
        runTestBench(test);
        updateTestbenchUI();

        const open = jest.spyOn(window, 'open').mockReturnValue(null);
        $('.tb-dialog-button#runall-btn').trigger('click');
        $('#runall-detailed-link').trigger('click');

        [[creatorUrls.result]] = open.mock.calls;
        const url = new URL(creatorUrls.result, 'http://localhost');
        const result = JSON.parse(url.searchParams.get('result'));
        expect(result.title).toBe(test.title);
        expect(result.groups[0].label).toBe('G&1 #+%');
        expect(result.groups[0].outputs[0].results).toEqual(test.groups[0].outputs[0].values);
        creatorUrls.resultData = result;
        open.mockRestore();
    });

    test('the creator page reads back what the simulator sent', () => {
        const html = fs.readFileSync(path.resolve(__dirname, '../../app/views/testbench/creator.html.erb'), 'utf8');
        const openCreatorPage = (url) => {
            document.body.innerHTML = html;
            window.history.replaceState({}, '', url);
            $.fn.sortable = jest.fn();
            jest.isolateModules(() => {
                // eslint-disable-next-line global-require
                require('../src/testCreator');
            });
            window.onload();
        };

        openCreatorPage(creatorUrls.edit);
        expect(window.parse()).toEqual(creatorUrls.editData);

        openCreatorPage(creatorUrls.result);
        expect($('#test-title-label').text()).toBe(creatorUrls.resultData.title);
        expect($('#data-group-title-1').text()).toBe('G&1 #+%');
        const firstRow = $('#data-table-1 tr').eq(0).find('td').slice(1)
            .map((i, cell) => $(cell).text())
            .get();
        // 3 inputs, then expected and actual value for each of the 2 outputs
        expect(firstRow).toEqual(['0', '0', '0', '0', '0', '0', '0']);
    });
});
